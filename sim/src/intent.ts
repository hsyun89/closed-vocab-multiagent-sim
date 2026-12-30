// 의도 시험: 작전을 바꾸면 결과가 코치가 예상하는 방향으로 바뀌는지 본다. 기대와 통과 기준은 docs/intent_tests.md에 먼저 적혀 있고, 여기서는 그 기준을 그대로 계산한다.
// 사용법: node src/intent.ts [--md]   (--md를 주면 문서에 붙일 표를 낸다). 결과는 params/intent_tests.json에 기록한다.
import { dropArg } from "./dropkinds.ts";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AnchoredPoint, Play, Task } from "./types.ts";
import { loadLimits, type PlayerTrace } from "./sim.ts";
import type { PassPlayResult } from "./passplay.ts";
import type { RunPlayResult } from "./runplay.ts";
import { DEFAULT_ENGINE, ruleEngine, type Engine } from "./engine.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides } from "./run.ts";
import { spreadArg } from "./handoff.ts";
import { qbArg } from "./qb.ts";
import { engineOf, N39_PASS } from "./passengine.ts";
import { snapArg } from "./runplay.ts";
import { loadPlay } from "./validate.ts";
import { rng } from "./protection.ts";
import { redrawn, sensitivity } from "./redraw.ts";

const root = new URL("../../", import.meta.url);
const file = (rel: string) => fileURLToPath(new URL(rel, root));
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json"));
/** --gun-back=play_side: 예제 런의 러닝백을 2026-12-15까지의 자리(쿼터백의 플레이 쪽 1.5야드)에 세워 본다 (N21의 견주는 측정. 기록은 쓰지 않는다). */
const OLD_BACK = process.argv.includes("--gun-back=play_side");
const ex = (name: string) => { const p = loadPlay(file(`examples/${name}.json`)); if (OLD_BACK) for (const q of p.formation.players) if (q.slot === "F" && q.align.anchor === "slot" && q.align.anchorSlot === "QB" && q.align.dx === -2.5) q.align.dx = 1.5; return p; };
export const N_RUN = 1000, N_PASS = 400;
/** --r10-one: R10을 2026-12-30까지의 방식(그린 그대로의 그림 한 장 × 시드 1,000)으로 판정한다. 기록은 쓰지 않는다. */
const R10_ONE = process.argv.includes("--r10-one"), R10_DRAWINGS = 400, R10_SEEDS = 25;

// ---- 작전을 바꾸는 도구 ----
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
/** 작전을 복사해 고친다. */
export const edit = (play: Play, f: (p: Play) => void): Play => { const p = clone(play); f(p); return p; };
const task = (p: Play, slot: string) => p.assignments.find((a) => a.slot === slot)!.task as any;
const player = (p: Play, slot: string) => p.formation.players.find((x) => x.slot === slot)!;
const swapLR = (s: string) => s.replace(/left|right/g, (m) => (m === "left" ? "right" : "left"));
const swapCode = (s: string) => s.replace(/^[LR](?=\d)/, (m) => (m === "L" ? "R" : "L"));
function mirrorPoint(a: AnchoredPoint): AnchoredPoint {
  if (a.anchor === "opponent") return { ...a, opponent: swapCode(a.opponent!) }; // dx는 안쪽이 +라서 그대로다
  return { ...a, anchor: swapLR(a.anchor) as AnchoredPoint["anchor"], dx: -a.dx };
}
/**
 * 좌우를 뒤집은 작전. 정렬, 블록 방향, 겨냥점, 맡는 상대의 번호, 구역 이름을 모두 뒤집는다. 루트는 "바깥"이 공에서 먼 쪽이라 저절로 뒤집힌다.
 * 선수 이름(slot)은 그대로다: 뒤집은 작전의 Z는 원래 Z의 거울상이다.
 * 한계: 공이 필드 가운데일 때만 맞다. 정확히 공의 x에 선 리시버의 루트와, 공에서 같은 거리에 선 백 두 명의 번호(B1, B2)는 뒤집히지 않는다.
 */
export function mirrorPlay(play: Play): Play {
  return edit(play, (p) => {
    for (const pl of p.formation.players) pl.align = mirrorPoint(pl.align);
    for (const a of p.assignments) {
      const t = a.task as any;
      if (t.direction) t.direction = swapLR(t.direction);
      if (t.aimPoint) t.aimPoint = mirrorPoint(t.aimPoint);
      if (t.target) t.target = swapCode(t.target);
      if (t.zone) t.zone = swapLR(t.zone);
      if (t.drop) t.drop = swapLR(t.drop);
    }
  });
}

// ---- 여러 시드로 돌려 재는 것 ----
const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : NaN; };
const share = <T>(a: T[], f: (x: T) => boolean) => (a.length ? a.filter(f).length / a.length : NaN);
const at = (tr: PlayerTrace, t: number) => tr.frames[Math.min(tr.frames.length - 1, Math.round(t / 0.1))].pos;
/** 런의 궤적은 플레이가 끝나면 멈춘다. 그 뒤의 시각을 물으면 마지막 위치가 나오므로, 끝난 플레이인지 먼저 확인한다. */
const alive = (r: RunPlayResult, t: number) => r.endTime >= t - 1e-9;
const trace = (list: PlayerTrace[], slot: string) => { const p = list.find((x) => x.slot === slot); if (!p) throw new Error(`선수가 없음: ${slot}`); return p; };

export interface RunSample { r: RunPlayResult; gain: number; crossX: number; crossT: number | undefined }
/** 넘는 지점: 볼캐리어가 스크리미지 라인을 넘는 순간의 좌우 위치(공 기준, 오른쪽 +). 못 넘으면 쓰러진 곳. */
function crossing(r: RunPlayResult): { x: number; t: number | undefined } {
  const f = trace(r.players, r.carrier).frames, k = f.findIndex((fr, i) => i * 0.1 >= r.handoffTime && fr.pos.y >= SETUP.losY);
  if (k <= 0) return { x: f[f.length - 1].pos.x - SETUP.ballX, t: r.gain > 0 ? r.endTime : undefined }; // 궤적은 0.1초 간격이라 마지막 0.1초 안에 넘은 경우는 끝난 시각으로 친다
  const a = f[k - 1].pos, b = f[k].pos, u = b.y === a.y ? 1 : (SETUP.losY - a.y) / (b.y - a.y);
  return { x: a.x + (b.x - a.x) * u - SETUP.ballX, t: +(k * 0.1).toFixed(1) };
}
const thrown = (rs: PassPlayResult[]) => rs.filter((r) => r.pass);
const targetShare = (rs: PassPlayResult[], slots: string[]) => share(thrown(rs), (r) => slots.includes(r.pass!.target));
const throwTime = (rs: PassPlayResult[]) => mean(thrown(rs).map((r) => r.pass!.throwTime));
const pct = (x: number) => `${(100 * x).toFixed(0)}%`, yd = (x: number) => `${x.toFixed(1)}야드`;

// ---- 시험 ----
export interface IntentTest { id: string; title: string; run: () => { pass: boolean; measured: string } }
const OL = ["LT", "LG", "C", "RG", "RT"];

// 오래 걸리는 두 시험(R10, X4)의 조각. 그림마다 난수의 줄기가 따로라 어디서 나누어 돌려도 같은 값이다 (intent_parts.ts가 나누어 돌린다)
/** R10의 그림 from번부터 to번 앞까지의 야드. */
export function r10Gains(engine: Engine, seedBase: number, from = 0, to = R10_DRAWINGS): number[] {
  const iz = ex("inside_zone"), c1 = ex("defense_man_free");
  return Array.from({ length: to - from }, (_, q) => {
    const i = from + q, r = rng(((3 * 1000003 + i) * 2654435761 + 31) >>> 0), a = redrawn(iz, 0.1, r), b = redrawn(c1, 0.1, r, undefined, iz);
    return Array.from({ length: R10_SEEDS }, (_, k) => engine.runPlay(a, b, { setup: SETUP, limits: LIMITS }, seedBase + 1_000_000 + i * R10_SEEDS + k).gain);
  }).flat();
}
export const r10Verdict = (g: number[]) => { const m = mean(g), t = share(g, (x) => x >= 10); return { pass: m >= 3 && m <= 6 && t <= 0.15, measured: `평균 ${m.toFixed(2)}야드 (다시 그린 그림 ${R10_DRAWINGS}장), 10야드 이상 ${pct(t)}` }; };
/** X4의 칸 c (런 셋 × 수비 셋의 차례로 0~8)의 그림 20장. */
export function x4Cell(engine: Engine, seedBase: number, c: number): { n: number; mean: number; var: number; loss: number }[] {
  const G = 20, K = 300, o = ex(["inside_zone", "outside_zone", "power"][Math.floor(c / 3)]), d = ex(["defense_cover3", "defense_cover2", "defense_man_free"][c % 3]);
  return Array.from({ length: G }, (_, g) => {
    const r = rng((((c + 1) * 1000003 + g) * 2654435761 + 31) >>> 0), a = redrawn(o, 0.1, r), b = redrawn(d, 0.1, r, undefined, o), y = Array.from({ length: K }, (_, k) => engine.runPlay(a, b, { setup: SETUP, limits: LIMITS }, seedBase + 1_000_000 + g * K + k).gain), m = mean(y);
    return { n: K, mean: m, var: y.reduce((s, x) => s + (x - m) ** 2, 0) / (K - 1), loss: share(y, (x) => x <= 0) };
  });
}
export const x4Verdict = (cells: { n: number; mean: number; var: number; loss: number }[][]) => { const { S, SL } = sensitivity(cells); return { pass: S <= 0.18, measured: `그림에 따른 평균 야드의 표준편차 ${S.toFixed(2)}야드, 0야드 이하 ${(100 * SL).toFixed(1)}%p` }; };

/** 엔진 하나에 대한 시험들. 시험은 엔진을 공통 인터페이스(engine.ts)로만 부른다. seedBase를 바꾸면 같은 시험을 다른 시드 묶음으로 돌린다(잡음의 크기를 잴 때). */
export function buildTests(engine: Engine = DEFAULT_ENGINE, seedBase = 7919): { intent: IntentTest[]; postHoc: IntentTest[] } {
  const CTX = { setup: SETUP, limits: LIMITS };
  const runCache = new Map<string, RunSample[]>();
  const runs = (play: Play, defense: Play): RunSample[] => {
    const key = JSON.stringify([play, defense]);
    if (!runCache.has(key)) runCache.set(key, Array.from({ length: N_RUN }, (_, k) => {
      const r = engine.runPlay(play, defense, CTX, seedBase + k), c = crossing(r);
      // 시험이 읽는 프레임은 2.5초와 스크리미지 라인을 넘은 시각까지뿐이다. 그 뒤는 버린다 (플레이가 길게 이어지는 값에서는 시드 1,000개의 궤적이 수 GB가 된다)
      const keep = Math.round(Math.max(2.5, c.t ?? 2.5) / 0.1) + 1;
      for (const p of [...r.players, ...r.defenders]) if (p.frames.length > keep) p.frames.length = keep;
      return { r, gain: r.gain, crossX: c.x, crossT: c.t };
    }));
    return runCache.get(key)!;
  };
  const passCache = new Map<string, PassPlayResult[]>();
  const passes = (play: Play, defense: Play): PassPlayResult[] => {
    const key = JSON.stringify([play, defense]);
    if (!passCache.has(key)) passCache.set(key, Array.from({ length: N_PASS }, (_, k) => engine.passPlay(play, defense, CTX, seedBase + k)));
    return passCache.get(key)!;
  };
  const iz = ex("inside_zone"), oz = ex("outside_zone"), power = ex("power");
  const smash = ex("smash"), curl = ex("curl_flat"), slant = ex("slant_flat"), verts = ex("four_verticals");
  const c2 = ex("defense_cover2"), c3 = ex("defense_cover3"), c1 = ex("defense_man_free");
  const lateralAt1s = (play: Play) => OL.map((s) => mean(runs(play, c3).map(({ r }) => at(trace(r.players, s), 1.0).x - trace(r.players, s).frames[0].pos.x)));
  const intent: IntentTest[] = [
    { id: "R1", title: "Inside Zone을 좌우로 뒤집어도 같은 플레이", run: () => {
      const a = runs(iz, c3), b = runs(mirrorPlay(iz), mirrorPlay(c3));
      const dg = Math.abs(mean(a.map((s) => s.gain)) - mean(b.map((s) => s.gain))), dx = Math.abs(median(a.map((s) => s.crossX)) + median(b.map((s) => s.crossX)));
      return { pass: dg <= 0.5 && dx <= 0.5, measured: `평균 야드의 차 ${yd(dg)}, 넘는 지점 중앙값의 합 ${yd(dx)}` };
    } },
    { id: "R2", title: "겨냥점을 3야드 옮기면 구멍이 따라간다", run: () => {
      const moved = edit(iz, (p) => { task(p, "F").aimPoint.dx += 3; });
      const d = median(runs(moved, c3).map((s) => s.crossX)) - median(runs(iz, c3).map((s) => s.crossX));
      return { pass: d >= 1.5, measured: `넘는 지점 중앙값이 ${yd(d)} 오른쪽으로` };
    } },
    { id: "R3", title: "Outside Zone에서 라인 다섯 명이 옆걸음한다", run: () => {
      const o = lateralAt1s(oz), i = lateralAt1s(iz), d = mean(o) - mean(i);
      return { pass: o.every((x) => x >= 0.5) && d >= 0.5, measured: `1.0초 뒤 오른쪽 이동: Outside Zone ${o.map((x) => x.toFixed(1)).join(" / ")} (LT~RT), 평균이 Inside Zone보다 ${yd(d)} 큼` };
    } },
    { id: "R4", title: "Outside Zone은 더 바깥으로 달린다", run: () => {
      const d = median(runs(oz, c3).map((s) => s.crossX)) - median(runs(iz, c3).map((s) => s.crossX));
      return { pass: d >= 2, measured: `넘는 지점 중앙값이 ${yd(d)} 바깥` };
    } },
    { id: "R5", title: "Inside Zone에는 컷백이 있고 Power에는 드물다", run: () => {
      const back = (rs: RunSample[]) => share(rs.filter((s) => s.crossT !== undefined), (s) => s.crossX < 0), a = back(runs(iz, c3)), b = back(runs(power, c3));
      return { pass: a >= 0.1 && a - b >= 0.05, measured: `스크리미지 라인을 넘은 런 중 센터 반대쪽으로 넘은 비율: Inside Zone ${pct(a)}, Power ${pct(b)}` };
    } },
    { id: "R6", title: "Power에서 반대쪽 가드가 풀한다", run: () => {
      const live = runs(power, c3).filter(({ r }) => alive(r, 2.0)), a = share(live, ({ r }) => at(trace(r.players, "LG"), 2.0).x - SETUP.ballX >= 2);
      return { pass: a >= 0.9, measured: `2.0초까지 이어진 플레이 ${live.length}개 중 LG가 공보다 2야드 이상 오른쪽인 비율 ${pct(a)}` };
    } },
    { id: "R7", title: "Power에서 풀한 가드가 엔드를 킥아웃한다", run: () => {
      const a = share(runs(power, c3), ({ r, crossT }) => {
        const t = Math.min(crossT ?? 2.5, r.endTime), re = at(trace(r.defenders, "RE"), t);
        const near = r.players.filter((p) => p.slot !== r.carrier && p.position !== "QB").map((p) => ({ slot: p.slot, d: Math.hypot(at(p, t).x - re.x, at(p, t).y - re.y) })).sort((x, y) => x.d - y.d)[0];
        return near.slot === "LG";
      });
      return { pass: a >= 0.7, measured: `RE에 가장 가까운 블로커가 LG인 시드 ${pct(a)}` };
    } },
    { id: "R8", title: "Power의 구멍은 다운 블록과 킥아웃 사이", run: () => {
      const m = median(runs(power, c3).map((s) => s.crossX));
      return { pass: m >= 1.5 && m <= 5, measured: `넘는 지점 중앙값 ${m >= 0 ? "+" : ""}${yd(m)}` };
    } },
    { id: "R9", title: "박스에 수비수를 더 넣으면 덜 나간다", run: () => {
      const loaded = edit(c3, (p) => { player(p, "N").align = { anchor: "ball", dx: -6, dy: 3 }; player(p, "SS").align = { anchor: "ball", dx: 6, dy: 3 }; });
      const d = mean(runs(iz, c3).map((s) => s.gain)) - mean(runs(iz, loaded).map((s) => s.gain));
      return { pass: d >= 0.5, measured: `평균 야드가 ${yd(d)} 줄어듦` };
    } },
    { id: "R10", title: "Inside Zone 대 Cover 1은 보통의 런", run: () => {
      // 다시 그린 그림(±0.1야드) 여러 장의 평균 (N50). 그림의 번호와 시드는 X4의 같은 칸(Inside Zone 대 Cover 1)과 같은 식
      const g = R10_ONE ? runs(iz, c1).map((s) => s.gain) : r10Gains(engine, seedBase), m = mean(g), t = share(g, (x) => x >= 10);
      return { pass: m >= 3 && m <= 6 && t <= 0.15, measured: `평균 ${R10_ONE ? yd(m) : `${m.toFixed(2)}야드 (다시 그린 그림 ${R10_DRAWINGS}장)`}, 10야드 이상 ${pct(t)}` };
    } },
    { id: "R11", title: "블록 임무를 지운 가드는 막지 않는다", run: () => {
      const without = edit(iz, (p) => { p.assignments = p.assignments.filter((a) => a.slot !== "RG"); });
      const d = mean(runs(iz, c3).map((s) => s.gain)) - mean(runs(without, c3).map((s) => s.gain));
      return { pass: d >= 0.5, measured: `평균 야드가 ${yd(d)} 줄어듦` };
    } },
    { id: "P1", title: "Smash는 Cover 2에서 코너 루트로 간다", run: () => {
      const a = targetShare(passes(smash, c2), ["Y", "H"]), b = targetShare(passes(smash, c3), ["Y", "H"]);
      return { pass: a - b >= 0.3, measured: `코너 루트 비율: Cover 2 ${pct(a)}, Cover 3 ${pct(b)}` };
    } },
    { id: "P2", title: "Smash 대 Cover 3은 Hitch로 간다", run: () => {
      const rs = passes(smash, c3), h = targetShare(rs, ["X", "Z"]), f = targetShare(rs, ["F"]);
      return { pass: h > f, measured: `Hitch ${pct(h)}, 체크다운 ${pct(f)}` };
    } },
    { id: "P3", title: "Curl-Flat 대 Cover 3은 Curl이나 Out으로 간다", run: () => {
      const a = targetShare(passes(curl, c3), ["X", "Z", "H", "Y"]);
      return { pass: a >= 0.8, measured: `Curl과 Out ${pct(a)}` };
    } },
    { id: "P4", title: "Four Verticals 대 Cover 3은 Seam으로 간다", run: () => {
      const a = targetShare(passes(verts, c3), ["H", "Y"]);
      return { pass: a >= 0.5, measured: `Seam ${pct(a)}` };
    } },
    { id: "P5", title: "Four Verticals 대 Cover 2는 수직 루트로 간다", run: () => {
      const a = targetShare(passes(verts, c2), ["X", "Z", "H", "Y"]);
      return { pass: a >= 0.4, measured: `수직 루트 ${pct(a)}` };
    } },
    { id: "P6", title: "Slant-Flat 대 Cover 2는 Slant로 간다", run: () => {
      const a = targetShare(passes(slant, c2), ["X", "Z"]);
      return { pass: a >= 0.6, measured: `Slant ${pct(a)}` };
    } },
    { id: "P7", title: "Smash를 좌우로 뒤집어도 같은 플레이", run: () => {
      // 뒤집은 작전에서도 선수 이름은 그대로이므로(뒤집은 Z가 원래 Z의 거울상) 같은 이름끼리 비교한다
      const comp = (rs: PassPlayResult[]) => share(thrown(rs), (r) => r.pass!.result === "complete");
      const diff = [c3, c2].map((def) => { const a = passes(smash, def), b = passes(mirrorPlay(smash), mirrorPlay(def)); return { d: Math.max(...["X", "Z", "H", "Y", "F"].map((s) => Math.abs(targetShare(a, [s]) - targetShare(b, [s])))), dc: Math.abs(comp(a) - comp(b)) }; });
      const d = Math.max(...diff.map((x) => x.d)), dc = Math.max(...diff.map((x) => x.dc));
      return { pass: d <= 0.05 && dc <= 0.04, measured: `타깃별 비율의 가장 큰 차 ${(100 * d).toFixed(1)}%p, 성공률의 차 ${(100 * dc).toFixed(1)}%p (Cover 3과 Cover 2 중 큰 쪽)` };
    } },
    { id: "P8", title: "읽기 순서를 Hitch 먼저로 바꾸면 Hitch에 던진다", run: () => {
      const a = targetShare(passes(edit(smash, (p) => { task(p, "QB").progression = ["Z", "Y", "F"]; }), c3), ["Z"]);
      return { pass: a >= 0.5, measured: `Z(Hitch) ${pct(a)}` };
    } },
    { id: "P9", title: "Curl을 4야드 깊게 하면 더 늦게 던진다", run: () => {
      const deep = edit(curl, (p) => { for (const s of ["X", "Z"]) task(p, s).shape.stem.depth = 16; });
      const d = throwTime(passes(deep, c3)) - throwTime(passes(curl, c3));
      return { pass: d >= 0.2, measured: `던지는 시각이 ${d.toFixed(2)}초 늦어짐` };
    } },
    { id: "P10", title: "블리츠하면 압박이 늘어난다", run: () => {
      const blitz = edit(c1, (p) => { p.assignments.find((a) => a.slot === "W")!.task = { kind: "rush" } as Task; });
      const pr = (rs: PassPlayResult[]) => share(rs, (r) => r.pressureTime !== undefined), d = pr(passes(smash, blitz)) - pr(passes(smash, c1));
      return { pass: d >= 0.05, measured: `압박 비율(드롭백 대비)이 ${(100 * d).toFixed(0)}%p 늘어남` };
    } },
    { id: "P11", title: "코너백이 붙으면 Hitch가 덜 열린다", run: () => {
      const press = edit(c1, (p) => { for (const s of ["LC", "RC"]) player(p, s).align.dy = 1.5; });
      const hit = (rs: PassPlayResult[]) => thrown(rs).filter((r) => ["X", "Z"].includes(r.pass!.target)), sep = (rs: PassPlayResult[]) => mean(hit(rs).map((r) => r.pass!.separationAtArrival));
      const a = passes(smash, c1), b = passes(smash, press), ds = sep(a) - sep(b), dh = targetShare(a, ["X", "Z"]) - targetShare(b, ["X", "Z"]);
      return { pass: ds >= 0.5 || dh >= 0.2, measured: `Hitch의 도착 때 거리가 ${Number.isNaN(ds) ? "(던진 Hitch 없음)" : yd(ds)} 줄고, Hitch 비율이 ${(100 * dh).toFixed(0)}%p 줄어듦` };
    } },
    { id: "Y1", title: "Slant는 Hitch보다 잡은 뒤 더 나간다", run: () => {
      const yac = (rs: PassPlayResult[], slots: string[]) => thrown(rs).filter((r) => r.pass!.result === "complete" && slots.includes(r.pass!.target)).map((r) => (r as any).afterCatch?.yards as number | undefined);
      const s = yac(passes(slant, c2), ["X", "Z"]), h = yac(passes(smash, c1), ["X", "Z"]);
      if (!s.length || !h.length || s.some((x) => x === undefined) || h.some((x) => x === undefined)) return { pass: false, measured: "잡은 뒤의 전진이 없음 (기능 없음)" };
      const a = mean(s as number[]), b = mean(h as number[]);
      return { pass: a >= 2 && a - b >= 1, measured: `잡은 뒤 전진: Slant ${yd(a)}, Hitch ${yd(b)}` };
    } },
    { id: "Y2", title: "Flat은 얕게 잡아도 야드가 난다", run: () => {
      const g = thrown(passes(slant, c3)).filter((r) => r.pass!.result === "complete" && ["H", "Y"].includes(r.pass!.target)).map((r) => (r as any).afterCatch?.gain as number | undefined);
      if (!g.length || g.some((x) => x === undefined)) return { pass: false, measured: "잡은 뒤의 전진이 없음 (기능 없음)" };
      const a = mean(g as number[]);
      return { pass: a >= 3, measured: `성공한 Flat의 얻은 야드 평균 ${yd(a)}` };
    } },
    { id: "D1", title: "플레이 액션에 라인배커가 끌려 올라온다", run: () => {
      const depth = (play: Play) => mean(passes(play, c3).flatMap((r) => ["W", "M"].map((s) => at(trace(r.defenders, s), 1.5).y - SETUP.losY)));
      const d = depth(curl) - depth(edit(curl, (p) => { task(p, "QB").drop = "play_action"; }));
      return { pass: d >= 1, measured: `1.5초에 훅 수비수의 깊이가 ${yd(d)} 얕아짐` };
    } },
    { id: "D2", title: "롤아웃하면 QB가 옆으로 나가서 던진다", run: () => {
      const rs = thrown(passes(edit(curl, (p) => { task(p, "QB").drop = "rollout_right"; }), c3));
      const x = mean(rs.map((r) => at(trace(r.players, "QB"), r.pass!.throwTime).x - SETUP.ballX));
      return { pass: x >= 4, measured: `던지는 순간 QB는 공보다 ${yd(x)} 오른쪽` };
    } },
    { id: "D3", title: "맡을 사람이 없는 블리츠에는 핫 리드로 던진다", run: () => {
      const blitz = edit(c1, (p) => { for (const s of ["W", "N"]) p.assignments.find((a) => a.slot === s)!.task = { kind: "rush" } as Task; });
      const rs = passes(smash, blitz), z = targetShare(rs, ["Z"]), t = throwTime(rs);
      return { pass: z >= 0.6 && t <= 2.0, measured: `Z ${pct(z)}, 던지는 시각 평균 ${t.toFixed(2)}초` };
    } },
  ];
  // ---- 사후 추가 시험 ----
  // 결과를 보고 만든 시험이라 원래 27개와 따로 센다 (docs/intent_tests.md의 "사후 추가 시험").
  // X4: 눈에 띄지 않게(±0.1야드) 다시 그린 그림의 평균 야드의 표준편차가 0.18야드 안 (두 장의 차가 95%에서 0.5야드 안. redraw.ts, N31).
  // X1~X3: 예제 런을 예제 수비 셋에 돌렸을 때 0야드 이하로 끝나는 런이 실제(16~25%)와 같은 자릿수여야 한다.
  const lossShare = (play: Play) => ([["Cover 3", c3], ["Cover 2", c2], ["Cover 1", c1]] as const).map(([name, def]) => ({ name, x: share(runs(play, def), (s) => s.gain <= 0) }));
  const lossTest = (id: string, name: string, play: Play): IntentTest => ({ id, title: `${name}: 백필드에서 지나치게 자주 잡히지 않는다`, run: () => {
    const a = lossShare(play);
    return { pass: a.every((o) => o.x >= 0.05 && o.x <= 0.3), measured: `0야드 이하: ${a.map((o) => `${o.name} ${pct(o.x)}`).join(", ")}` };
  } });
  const postHoc: IntentTest[] = [lossTest("X1", "Inside Zone", iz), lossTest("X2", "Outside Zone", oz), lossTest("X3", "Power", power),
    { id: "X4", title: "같은 뜻으로 다시 그린 그림은 비슷한 야드를 낸다", run: () => { // N31. 22명의 자리를 ±0.1야드 옮긴 그림 20장 × 시드 300, 런 셋 × 수비 셋
      const cells = Array.from({ length: 9 }, (_, c) => x4Cell(engine, seedBase, c));
      return x4Verdict(cells);
    } }];
  return { intent, postHoc };
}
export const intentTests = (engine: Engine = DEFAULT_ENGINE): IntentTest[] => buildTests(engine).intent;

export interface TestResult { id: string; title: string; pass: boolean; measured: string }
const runTest = (t: IntentTest): TestResult => {
  try { return { id: t.id, title: t.title, ...t.run() }; }
  catch (e) { return { id: t.id, title: t.title, pass: false, measured: `실행 실패: ${(e as Error).message}` }; }
};
export function runIntentTests(only?: string[], engine: Engine = DEFAULT_ENGINE): TestResult[] {
  return intentTests(engine).filter((t) => !only || only.includes(t.id)).map(runTest);
}
/** 원래 시험과 사후 추가 시험을 한 번에 (같은 시뮬레이션을 나눠 쓴다). only: 이 번호만. */
export function runAllTests(engine: Engine = DEFAULT_ENGINE, seedBase = 7919, only?: (id: string) => boolean): { intent: TestResult[]; postHoc: TestResult[] } {
  const t = buildTests(engine, seedBase), f = (x: IntentTest) => !only || only(x.id);
  return { intent: t.intent.filter(f).map(runTest), postHoc: t.postHoc.filter(f).map(runTest) };
}

/** 기록 params/intent_tests.json을 쓴다. */
export function writeRecord(res: TestResult[], postHoc: TestResult[]): void {
  const passed = res.filter((r) => r.pass).length, passedX = postHoc.filter((r) => r.pass).length;
  writeFileSync(file("params/intent_tests.json"), JSON.stringify({ note: "의도 시험의 결과 (sim/src/intent.ts). 기대와 통과 기준은 docs/intent_tests.md에 있다. post_hoc은 결과를 보고 추가한 시험이라 따로 센다.", seeds: { run: N_RUN, pass: N_PASS }, passed, total: res.length, tests: res,
    post_hoc: { passed: passedX, total: postHoc.length, tests: postHoc } }, null, 1) + "\n");
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/intent.ts")) {
  // --handoff=n21 --no-aim: N21의 스크립트와 겨냥점을 모르는 볼캐리어로 돌려 본다. --w-aim=2: 겨냥점 쪽 무게를 바꿔 본다 (N22의 견주는 측정. 기록은 쓰지 않는다)
  const DROP = dropArg(), SHARED = process.argv.includes("--shared"), N21 = process.argv.includes("--handoff=n21"), NO_AIM = process.argv.includes("--no-aim"), OVER = ruleOverrides(), KICK = Object.keys(schemeOverrides()).length > 0, QB = qbArg(), ONLY = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(","), PASS = process.argv.includes("--pass-n39") ? "n39" : process.argv.find((a) => a.startsWith("--pass="))?.slice(7), variant = DROP !== undefined || PASS !== undefined || QB !== undefined || ONLY !== undefined || N21 || NO_AIM || spreadArg() !== undefined || snapArg() !== undefined || Object.keys(OVER).length > 0 || SHARED || KICK; // --no-drop-kinds, --no-rollout: 드롭의 종류 (N54, dropkinds.ts의 dropArg). --pass=…: 패스 쪽의 후보 엔진 (passengine.ts, N41), --qb=…: 쿼터백의 규칙 (N40, qb.ts의 qbArg), --only=P,Y,D: 이 글자로 시작하는 번호만. --shared: 한 번에 푸는 배정 (N33). --aim-cap, --aim-hole, --front-hold도 같은 길 (N23)
  const { intent: res, postHoc } = runAllTests(PASS !== undefined ? engineOf(PASS) : variant ? ruleEngine({ dropKinds: DROP, handoff: N21 ? "n21" : undefined, noAim: NO_AIM, ...(QB ? { ...N39_PASS, qbRule: QB } : {}), handoffSpread: spreadArg(), snapSpread: snapArg(), ...(SHARED || KICK ? { schemeRule: { ...DEFAULT_SCHEME_RULE, shared: SHARED, ...schemeOverrides() } } : {}), ...(Object.keys(OVER).length ? { runRule: { ...DEFAULT_RUN_RULE, ...OVER } } : {}) }) : DEFAULT_ENGINE, 7919, ONLY && ((id) => ONLY.some((x) => id === x || (x.length === 1 && id.startsWith(x))))), passed = res.filter((r) => r.pass).length, passedX = postHoc.filter((r) => r.pass).length;
  const table = (rows: TestResult[]) => { console.log("| 번호 | 시험 | 결과 | 잰 값 |\n|---|---|---|---|"); for (const r of rows) console.log(`| ${r.id} | ${r.title} | ${r.pass ? "통과" : "**실패**"} | ${r.measured} |`); };
  const lines = (rows: TestResult[]) => { for (const r of rows) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(4)} ${r.title}  →  ${r.measured}`); };
  const md = process.argv.includes("--md");
  (md ? table : lines)(res);
  console.log(`\n${passed} / ${res.length} 통과 (${(100 * passed / res.length).toFixed(0)}%)`);
  console.log("\n사후 추가 시험 (따로 센다):"); (md ? table : lines)(postHoc);
  console.log(`\n${passedX} / ${postHoc.length} 통과`);
  if (!OLD_BACK && !R10_ONE && !variant) writeRecord(res, postHoc);
}
