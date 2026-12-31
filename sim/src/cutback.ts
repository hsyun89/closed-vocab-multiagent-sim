// 볼캐리어가 구멍을 고르고 "컷백 허용"을 읽게 하기 (연구 그래프의 N56, 미리 적은 것은 docs/nodes/N56.md).
// 사용법: node src/cutback.ts --fit [--held --lane=…]    무게 맞추기, 다섯 겹, 조건 ⓪과 ② (기본은 맞추는 절반. --held는 남긴 절반에서 --lane으로 준 하나만, 한 번)
//         node src/cutback.ts --draw --lane=…  [--jobs=8] [--drawings=400] [--seeds=25]   다시 그린 그림: R5, 말 뒤집기, 안쪽 수비수 옮기기, 고르기가 실행되는가, R9
//         node src/cutback.ts --word --lane=…  [--jobs=8]   조건 ③: 런의 종류 × 대형 × 수비 셋에서 컷백 허용을 켜고 끈 것
//   결과와 검수를 본 뒤에 더한 읽기 (판정에 쓰지 않음): --fit --why (읽지 않는 뽑기, 최고 점수의 구멍, 수비 자리를 바꾼 맞추기, 1야드 칸의 자, 받을 때의 속도), --draw --defense=cover2|man_free
//   그림과 칸은 모두 오른쪽 플레이라 반대쪽을 x < 0으로 센다.
//   --lane을 여럿 주면 모두 잰다. 실제 자료의 자리는 RUN_SAMPLES, RUN_LABELS. 플레이마다의 값은 내지 않는다.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { edit } from "./intent.ts";
import { rng } from "./protection.ts";
import { redrawn } from "./redraw.ts";
import { loadLimits } from "./sim.ts";
import { loadPlay } from "./validate.ts";
import { runInputOf } from "./runplay.ts";
import { crossingX } from "./aim_check.ts";
import { conceptOf, inputOf, isShotgun, V3_VARIANTS } from "./gap.ts";
import { loadRunPlays, velAt, wideZoneFlow, type LabPlay } from "./run_lab.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "./bundle.ts";
import { jittered } from "./cells.ts";
import { LANES, LANE_TERMS, laneArg, laneProbs, laneTerms, type LaneRule, type LaneTerm, type LaneWeights } from "./lane.ts";
import { DEFAULT_RUN_RULE, simulateRun, type RunRule } from "./run.ts";
import type { Play } from "./types.ts";

const me = fileURLToPath(import.meta.url), root = new URL("../../", import.meta.url), file = (r: string) => fileURLToPath(new URL(r, root));
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), has = (n: string) => process.argv.includes(`--${n}`);
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, share = (a: boolean[]) => (a.length ? a.filter(Boolean).length / a.length : NaN), pc = (x: number) => `${(100 * x).toFixed(1)}%`, f3 = (x: number) => x.toFixed(3);
const sorted = (a: number[]) => [...a].sort((x, y) => x - y), qs = (b: number[], q: number) => { const h = q * (b.length - 1), i = Math.floor(h); return b[i] + (h - i) * ((b[i + 1] ?? b[i]) - b[i]); };
const rule = (lane?: LaneRule): RunRule => ({ ...DEFAULT_RUN_RULE, lane });
const LANE_ARGS = process.argv.filter((a) => a.startsWith("--lane=")), nameOf = (a: string) => (a.includes("pick") ? `pick(${a.slice(12)})` : a.slice(7) === "off" ? "A 겨냥점을 놓음" : a.slice(7) === "inside" ? "B 안쪽을 풀어 줌" : `${a.endsWith(":blind") ? "X" : "D"} ${a.slice(7)}`);
const ARMS: { name: string; lane?: LaneRule }[] = [{ name: "끔 (N57까지의 기본값)" }, ...LANE_ARGS.map((a) => ({ name: nameOf(a), lane: laneArg([a]).lane }))];

// ---- 무게 맞추기와 ⓪, ② ----
type Row = { pl: LabPlay; y: number; t: Record<LaneTerm, number[]>[] };
const Bs = V3_VARIANTS.find((v) => v.name.startsWith("Bs"))!, SEEDS = [1, 2, 3, 4], seedOf = (sd: number, pl: LabPlay) => sd * 100003 + pl.i;
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) { let p = i; for (let r = i; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r; [M[i], M[p]] = [M[p], M[i]]; for (let r = 0; r < n; r++) if (r !== i) { const g = M[r][i] / M[i][i]; for (let c = i; c <= n; c++) M[r][c] -= g * M[i][c]; } }
  return M.map((r, i) => r[n] / r[i]);
}
/** 조건부 로짓 (벌점 0.5, 뉴턴). 시드 넷의 스크립트의 상태는 1/4씩 센다. */
export function fitLane(rows: { y: number; t: Record<LaneTerm, number[]>[] }[], ks: LaneTerm[]): LaneWeights {
  let w = ks.map(() => 0); const obj = (v: number[]) => Object.fromEntries(ks.map((k, i) => [k, v[i]])) as LaneWeights;
  for (let it = 0; it < 40; it++) {
    const g = ks.map((_, i) => -0.5 * w[i]), H = ks.map((_, i) => ks.map((__, j) => (i === j ? 0.5 : 0)));
    for (const r of rows) for (const t of r.t) { const p = laneProbs(t, obj(w)), mu = ks.map((k) => p.reduce((a, q, j) => a + q * t[k][j], 0)), c = 1 / r.t.length;
      ks.forEach((k, i) => { g[i] += c * (t[k][r.y] - mu[i]); ks.forEach((m, j) => { H[i][j] += c * (p.reduce((a, q, l) => a + q * t[k][l] * t[m][l], 0) - mu[i] * mu[j]); }); }); }
    const s = solve(H, g), n = Math.max(...s.map(Math.abs)); w = w.map((x, i) => x + s[i] * Math.min(1, 1 / n)); if (n < 1e-7) break;
  }
  return obj(w);
}
const L0: LaneTerm[] = ["in", "out", "back", "ball"], L: LaneTerm[] = [...LANE_TERMS];
const ll = (r: Row, w: LaneWeights) => mean(r.t.map((t) => Math.log(laneProbs(t, w)[r.y])));
const show = (w: LaneWeights) => LANE_TERMS.map((k) => +(w[k] ?? 0).toFixed(3)).join(",");
/** 경기 단위로 다시 뽑아 stat의 95% 구간. */
export function boot(games: number[], stat: (gs: number[]) => number[], n = 1000): [number, number][] {
  const r = rng(56), out = Array.from({ length: n }, () => stat(games.map(() => games[Math.floor(r() * games.length)])));
  return out[0].map((_, i) => { const s = sorted(out.map((o) => o[i]).filter(Number.isFinite)); return [qs(s, 0.025), qs(s, 0.975)]; });
}
function fit(): void {
  const held = has("held"), all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), zone = all.filter((p) => p.heldOut === held && conceptOf(p, wide)?.concept.cutback);
  if (held && LANE_ARGS.length !== 1) throw new Error("남긴 절반은 고른 하나로만 (--lane 하나)");
  const games = [...new Set(zone.map((p) => p.s.g))].sort((a, b) => a - b), fold = new Map(games.map((g, i) => [g, i % 5])), dir = (pl: LabPlay) => conceptOf(pl, wide)!.dir;
  const arms: { name: string; top?: boolean; laneOf: (pl: LabPlay) => LaneRule | undefined }[] = [{ name: "지금", laneOf: () => undefined }];
  if (held) arms.push({ name: nameOf(LANE_ARGS[0]), laneOf: () => ARMS[1].lane });
  else {
    const rows: Row[] = zone.flatMap((pl) => { const cx = dir(pl) * crossingX(pl.car); if (!Number.isFinite(cx)) return [];
      const h = pl.s.handoff, D = pl.def.map((d) => ({ pos: d.p[h], vel: velAt(d.p, h) })), B = pl.off.map((o) => o.p[h]);
      return [{ pl, y: Math.max(0, Math.min(LANES.length - 1, Math.round(cx) - LANES[0])), t: SEEDS.map((sd) => { const inp = inputOf(pl, Bs, wide, seedOf(sd, pl))!, s = inp.carrierScript; return laneTerms({ pos: s[s.length - 1], vel: velAt(s, s.length - 1) }, D, B, inp.aim!.x, inp.lane!); }) }]; });
    const fits = { L0: SEEDS.length && [0, 1, 2, 3, 4].map((k) => fitLane(rows.filter((r) => fold.get(r.pl.s.g) !== k), L0)), L: [0, 1, 2, 3, 4].map((k) => fitLane(rows.filter((r) => fold.get(r.pl.s.g) !== k), L)) } as Record<"L0" | "L", LaneWeights[]>;
    const lls = rows.map((r) => { const k = fold.get(r.pl.s.g)!; return { g: r.pl.s.g, a: ll(r, fits.L0[k]), b: ll(r, fits.L[k]) }; }), byG = new Map(games.map((g) => [g, lls.filter((x) => x.g === g)]));
    const [ci] = boot(games, (gs) => { const x = gs.flatMap((g) => byG.get(g)!); return [mean(x.map((y) => y.b - y.a))]; });
    console.log(`존 런 ${zone.length} (넘은 런 ${rows.length}), 경기 ${games.length}. 다섯 겹의 로그 우도: L0 ${mean(lls.map((x) => x.a)).toFixed(4)}, L ${mean(lls.map((x) => x.b)).toFixed(4)}, L − L0 ${mean(lls.map((x) => x.b - x.a)).toFixed(4)} (${ci.map((x) => x.toFixed(4)).join("~")}). 고르게 뽑으면 ${(-Math.log(LANES.length)).toFixed(3)}`);
    console.log(`무게 (${LANE_TERMS.join(", ")})\n  L0 모두: ${show(fitLane(rows, L0))}\n  L 모두: ${show(fitLane(rows, L))}\n  L 겹마다: ${fits.L.map(show).join(" / ")}`);
    arms.push({ name: "A 겨냥점을 놓음", laneOf: () => ({ kind: "off" }) }, { name: "B 안쪽을 풀어 줌", laneOf: () => ({ kind: "inside" }) }, ...(["L0", "L"] as const).map((n) => ({ name: n === "L0" ? "L0 구멍을 뽑음" : "L 구멍을 읽고 뽑음", laneOf: (pl: LabPlay): LaneRule => ({ kind: "pick", w: fits[n][fold.get(pl.s.g)!] }) })));
    if (has("why")) {
      const io = [0, 1, 2, 3, 4].map((k) => fitLane(rows.filter((r) => fold.get(r.pl.s.g) !== k), ["in", "out"])), pick = (w: LaneWeights[]) => (pl: LabPlay): LaneRule => ({ kind: "pick", w: w[fold.get(pl.s.g)!] });
      arms.push({ name: "읽지 않는 뽑기 (in, out만)", laneOf: pick(io) }, { name: "고르게 뽑기", laneOf: () => ({ kind: "pick", w: {} }) }, { name: "L0, 최고 점수의 구멍", top: true, laneOf: pick(fits.L0) }, { name: "L, 최고 점수의 구멍", top: true, laneOf: pick(fits.L) });
      const at = (off: (h: number) => number, bl: (h: number) => number, other = false) => rows.map((r, i): Row => { const q = other ? rows[(i + 97) % rows.length].pl : r.pl, k = off(q.s.handoff), b = bl(r.pl.s.handoff), m = other ? dir(r.pl) * dir(q) : 1; // other: 다른 플레이의 수비 (플레이의 방향을 맞춰 뒤집음)
        const D = q.def.map((d) => { const v = velAt(d.p, k); return { pos: { x: m * d.p[k].x, y: d.p[k].y }, vel: { x: m * v.x, y: v.y } }; }), B = r.pl.off.map((o) => o.p[b]);
        return { ...r, t: SEEDS.map((sd) => { const inp = inputOf(r.pl, Bs, wide, seedOf(sd, r.pl))!, s = inp.carrierScript; return laneTerms({ pos: s[s.length - 1], vel: velAt(s, s.length - 1) }, D, B, inp.aim!.x, inp.lane!); }) }; });
      const h = (x: number) => x, h5 = (x: number) => Math.max(1, x - 5), snap = () => 0, cv = (rs: Row[], ks: LaneTerm[]) => { const w = [0, 1, 2, 3, 4].map((k) => fitLane(rs.filter((r) => fold.get(r.pl.s.g) !== k), ks)); return mean(rs.map((r) => ll(r, w[fold.get(r.pl.s.g)!]))); }, base = cv(rows, L0);
      console.log(`\n수비와 블로커의 자리를 바꾼 L (다섯 겹의 로그 우도 − L0, 무게 free / blocked / mates)`);
      for (const [n, rs, ks] of [["핸드오프", rows, L], ["핸드오프, 막히지 않은 수비수만", rows, [...L0, "free"]], ["핸드오프, 블로커만", rows, [...L0, "mates"]], ["수비만 0.5초 앞", at(h5, h), L], ["수비만 스냅", at(snap, h), L], ["다른 플레이의 수비", at(h, h, true), L], ["둘 다 0.5초 앞", at(h5, h5), L], ["둘 다 스냅", at(snap, snap), L]] as [string, Row[], LaneTerm[]][]) { const w = fitLane(rs, ks); console.log(`  ${n}: ${(cv(rs, ks) - base).toFixed(4)}, ${(w.free ?? 0).toFixed(2)} / ${(w.blocked ?? 0).toFixed(2)} / ${(w.mates ?? 0).toFixed(2)}`); }
      const cut = rows.filter((r) => dir(r.pl) * crossingX(r.pl.car) < 0), still = (rs: Row[]) => [share(rs.map((r) => dir(r.pl) * velAt(r.pl.car, r.pl.s.handoff).x <= 0)), share(rs.flatMap((r) => SEEDS.map((sd) => { const s = inputOf(r.pl, Bs, wide, seedOf(sd, r.pl))!.carrierScript; return dir(r.pl) * velAt(s, s.length - 1).x <= 0; })))];
      for (const [n, rs] of [["실제로 반대쪽으로 넘은 존 런", cut], ["그 가운데 센터 밑 Inside Zone", cut.filter((r) => !isShotgun(r.pl) && conceptOf(r.pl, wide)!.concept.name === "Inside Zone")], ["넘은 존 런 모두", rows]] as [string, Row[]][]) { const [a, b] = still(rs); console.log(`받을 때 플레이 쪽 속도가 없는 몫, ${n} (${rs.length}): 실제 ${pc(a)}, 스크립트 ${pc(b)}`); }
      // N57을 시작하며 더함: 백이 받을 때까지 플레이 쪽으로 0.5야드도 가지 않고 반대로 0.5야드 넘게 간 런(against)은 읽고 꺾은 것이 아니라 표시의 방향(라인의 흐름)이 백의 길과 다른 런이다
      const side = (r: Row) => { const h = r.pl.s.handoff, x = r.pl.car.map((p) => dir(r.pl) * p.x), peak = Math.max(...x.slice(0, h + 1)) - x[0]; return peak >= 0.5 ? "toward" : x[h] - x[0] < -0.5 ? "against" : "still"; };
      for (const [n, f] of [["샷건 Inside Zone", (r: Row) => isShotgun(r.pl) && conceptOf(r.pl, wide)!.concept.name === "Inside Zone"], ["센터 밑 Inside Zone", (r: Row) => !isShotgun(r.pl) && conceptOf(r.pl, wide)!.concept.name === "Inside Zone"], ["Outside Zone", (r: Row) => conceptOf(r.pl, wide)!.concept.name === "Outside Zone"], ["모두", () => true]] as [string, (r: Row) => boolean][]) {
        const A = rows.filter(f), C = A.filter((r) => cut.includes(r)), T = C.filter((r) => side(r) === "toward"), turn = sorted(T.map((r) => { const x = r.pl.car.map((p) => dir(r.pl) * p.x), h = r.pl.s.handoff; let b = 0; for (let i = 0; i < x.length && i <= h + 15; i++) if (x[i] > x[b]) b = i; return (b - h) / 10; })), rest = A.filter((r) => side(r) !== "against"), [a, b] = still(T);
        console.log(`${n}: 반대쪽으로 넘은 ${C.length} / ${A.length} (${pc(C.length / A.length)}) 가운데 처음부터 반대로 ${C.filter((r) => side(r) === "against").length}, 옆으로 거의 안 감 ${C.filter((r) => side(r) === "still").length}, 플레이 쪽으로 갔다가 꺾음 ${T.length}. 처음부터 반대로 간 런을 빼면 ${pc(rest.filter((r) => cut.includes(r)).length / rest.length)}. 갔다가 꺾은 런: 받을 때 플레이 쪽 속도가 없는 몫 실제 ${pc(a)}, 스크립트 ${pc(b)}, 꺾은 때 − 받은 때 ${[0.25, 0.5, 0.75].map((p) => qs(turn, p).toFixed(1)).join(" / ")}초`); }
    }
  }
  const cellOf = (pl: LabPlay) => `${isShotgun(pl) ? "샷건" : "센터 밑"} ${conceptOf(pl, wide)!.concept.name}`, CELLS = ["샷건 Inside Zone", "센터 밑 Inside Zone", "샷건 Outside Zone", "센터 밑 Outside Zone"], P = Array.from({ length: 19 }, (_, i) => (i + 1) / 20);
  const data = zone.map((pl) => ({ g: pl.s.g, c: CELLS.indexOf(cellOf(pl)), real: dir(pl) * crossingX(pl.car), gain: pl.s.gain,
    sim: arms.map((a) => SEEDS.map((sd) => { const s = seedOf(sd, pl), inp = inputOf(pl, Bs, wide, s)!, r = simulateRun(a.top ? { ...inp, lane: { ...inp.lane!, seed: undefined } } : inp, rule(a.laneOf(pl)), 12, rng(s)); return { x: dir(pl) * crossingX(r.carrier), gain: r.gain, lane: r.laneX === undefined ? NaN : dir(pl) * r.laneX }; })) }));
  type D = (typeof data)[number]; const fin = (a: number[]) => a.filter(Number.isFinite), byGame = new Map(games.map((g) => [g, data.filter((d) => d.g === g)]));
  const gapOf = (x: number[], y: number[]) => { const a = sorted(x), b = sorted(y); return mean(P.map((p) => Math.abs(qs(a, p) - qs(b, p)))); };
  const cells = (ds: D[]) => CELLS.map((_, c) => { const d = ds.filter((x) => x.c === c), real = fin(d.map((x) => x.real)); return { n: real.length, real, d }; });
  const distances = (ds: D[]) => { const cs = cells(ds).filter((c) => c.n), N = cs.reduce((a, c) => a + c.n, 0); return arms.map((_, i) => cs.reduce((a, c) => a + (c.n / N) * gapOf(fin(c.d.flatMap((x) => x.sim[i].map((s) => s.x))), c.real), 0)); };
  const whole = distances(data), cut = arms.length > 1 ? boot(games, (gs) => { const d = distances(gs.flatMap((g) => byGame.get(g)!)); return [...d.map((x) => x - d[0]), ...d.map((x) => x - d[1]), ...d.map((x) => x - (d[2] ?? NaN))]; }) : [];
  const r0 = rng(77), floor = mean(Array.from({ length: 200 }, () => { const pick = games.map(() => games[Math.floor(r0() * games.length)]), a = cells(pick.flatMap((g) => byGame.get(g)!)), b = cells(data), N = b.reduce((s, c) => s + c.n, 0); return b.reduce((s, c, i) => s + (a[i].n ? (c.n / N) * gapOf(a[i].real, c.real) : 0), 0); }));
  const cis = (x: [number, number]) => `${x[0].toFixed(3)}~${x[1].toFixed(3)}`, real = mean(data.map((d) => d.gain)), realLoss = share(data.map((d) => d.gain <= 0));
  console.log(`\n${held ? "남긴 절반" : "맞추는 절반"}의 존 런 ${data.length}. 실제 ${real.toFixed(2)}야드, 0야드 이하 ${pc(realLoss)}. 실제끼리의 바닥값 ${f3(floor)}`);
  console.log(`| 후보 | ⓪의 거리 | 지금과의 차 (경기 단위 95%) | A와의 차 | B와의 차 | 평균 야드 | 0야드 이하 | 10야드 이상 | 못 넘음 (실제 ${pc(share(data.map((d) => !Number.isFinite(d.real))))}) | 뽑은 구멍의 1.5야드 안 | 반대쪽을 뽑아 반대쪽으로 |\n|---|---|---|---|---|---|---|---|---|---|---|`);
  arms.forEach((a, i) => { const s = data.flatMap((d) => d.sim[i]), k = arms.length, ln = s.filter((x) => Number.isFinite(x.lane) && Number.isFinite(x.x)), bk = ln.filter((x) => x.lane < 0);
    console.log(`| ${a.name} | ${f3(whole[i])} | ${i ? `${(100 * (whole[i] / whole[0] - 1)).toFixed(0)}%, ${f3(whole[i] - whole[0])} (${cis(cut[i])})` : ""} | ${i > 1 ? `${f3(whole[i] - whole[1])} (${cis(cut[k + i])})` : ""} | ${i > 2 || i === 1 ? (k > 2 ? `${f3(whole[i] - whole[2])} (${cis(cut[2 * k + i])})` : "") : ""} | ${mean(s.map((x) => x.gain)).toFixed(2)} | ${pc(share(s.map((x) => x.gain <= 0)))} | ${pc(share(s.map((x) => x.gain >= 10)))} | ${pc(share(s.map((x) => !Number.isFinite(x.x))))} | ${pc(share(ln.map((x) => Math.abs(x.x - x.lane) <= 1.5)))} | ${pc(share(bk.map((x) => x.x < 0)))} |`); });
  console.log(`\n| 칸 (넘은 런) | 실제: 반대쪽, 25/50/75% | ${arms.map((a) => a.name).join(" | ")} |\n|---|---|${arms.map(() => "---|").join("")}`);
  const line = (x: number[]) => { const s = sorted(fin(x)); return `${pc(share(s.map((v) => v < 0)))}, ${[0.25, 0.5, 0.75].map((p) => qs(s, p).toFixed(1)).join("/")}`; };
  if (has("why")) { // 다른 자: 1야드 칸의 비율의 차 (총변동). 읽지 않는 뽑기와의 차도
    const tv = (x: number[], y: number[]) => { const m = new Map<number, number>(); for (const v of x) m.set(Math.floor(v), (m.get(Math.floor(v)) ?? 0) + 1 / x.length); for (const v of y) m.set(Math.floor(v), (m.get(Math.floor(v)) ?? 0) - 1 / y.length); return [...m.values()].reduce((a, v) => a + Math.abs(v), 0) / 2; };
    const by = (g: typeof gapOf) => (ds: D[]) => { const cs = cells(ds).filter((c) => c.n), N = cs.reduce((a, c) => a + c.n, 0); return arms.map((_, i) => cs.reduce((a, c) => a + (c.n / N) * g(fin(c.d.flatMap((x) => x.sim[i].map((s) => s.x))), c.real), 0)); };
    for (const [n, g] of [["5~95% 분위", gapOf], ["1야드 칸", tv]] as [string, typeof gapOf][]) { const f = by(g), w = f(data), c = boot(games, (gs) => { const d = f(gs.flatMap((q) => byGame.get(q)!)); return [...d.map((x) => x - d[0]), ...d.map((x) => x - d[2]), ...d.map((x) => x - d[5])]; }, 400), k = arms.length;
      console.log(`\n자: ${n}\n| 후보 | 거리 | 지금과의 차 | B와의 차 | 읽지 않는 뽑기와의 차 |\n|---|---|---|---|---|`); arms.forEach((a, i) => console.log(`| ${a.name} | ${f3(w[i])} | ${[0, 2, 5].map((b, j) => `${f3(w[i] - w[b])} (${cis(c[j * k + i])})`).join(" | ")} |`)); }
    console.log("");
  }
  cells(data).forEach((c, i) => console.log(`| ${CELLS[i]} (${c.n}) | ${line(c.real)} | ${arms.map((_, j) => line(c.d.flatMap((x) => x.sim[j].map((s) => s.x)))).join(" | ")} |`));
}

// ---- 다시 그린 그림 ----
const G = +(arg("drawings") ?? 400), K = +(arg("seeds") ?? 25), SETUP = { ballX: 160 / 6, losY: 30 }, LIM = loadLimits(file("params/l0_kinematics.json"));
const word = (p: Play, on: boolean) => edit(p, (q) => { (q.assignments.find((a) => a.task.kind === "carry")!.task as { allowCutback?: boolean }).allowCutback = on; });
const go = (o: Play, d: Play, r: RunRule, seed: number) => { const { input } = runInputOf(o, d, { setup: SETUP, limits: LIM, runRule: r, seed, duration: 12 } as any), x = simulateRun(input, r, 12, rng(seed)); return { cross: crossingX(x.carrier) - SETUP.ballX, gain: x.gain }; };
const SCENES = ["Inside Zone", "Inside Zone, 말을 끔", "Power", "Power, 말을 켬", "Inside Zone, 안쪽 라인 둘을 플레이 쪽으로 1야드", "Inside Zone, 두 명을 박스로 (R9)", "Inside Zone, 라인 넷을 플레이 쪽으로 1야드", "Inside Zone, 라인 넷을 반대쪽으로 1야드"];
type Cell = { crossed: number; back: number; gain: number };
function drawShard(s: number, n: number): Cell[][][] { // 그림 × 후보 × 장면
  const ex = (x: string) => loadPlay(file(`examples/${x}.json`)), iz = ex("inside_zone"), pw = ex("power"), c3 = ex(`defense_${arg("defense") ?? "cover3"}`), out: Cell[][][] = [];
  const move = (f: (slot: string, a: any) => void) => edit(c3, (p) => { for (const q of p.formation.players) f(q.slot, q.align); });
  const four = (by: number) => move((slot, a) => { if (["LE", "DT1", "DT2", "RE"].includes(slot)) a.dx += by; }), inner = move((slot, a) => { if (slot === "DT1" || slot === "DT2") a.dx += 1; }), box = edit(c3, (p) => { for (const [slot, dx] of [["N", -6], ["SS", 6]] as const) { const q = p.formation.players.find((x) => x.slot === slot); if (q) q.align = { anchor: "ball", dx, dy: 3 }; } });
  for (let g = s; g < G; g += n) {
    const st = (56 * 1000003 + g) * 2654435761, by = (p: Play, k: number, o?: Play) => redrawn(p, 0.1, rng((st + k) >>> 0), undefined, o); // 장면마다 같은 난수로 옮긴다
    const I = by(iz, 31), W = by(pw, 31), D = by(c3, 57, I), DW = by(c3, 57, W), sc: [Play, Play][] = [[I, D], [word(I, false), D], [W, DW], [word(W, true), DW], [I, by(inner, 57, I)], [I, by(box, 57, I)], [I, by(four(1), 57, I)], [I, by(four(-1), 57, I)]]; // R9의 장면은 N과 SS가 있는 수비(Cover 3)에서만 뜻이 있다
    out.push(ARMS.map((a) => sc.map(([o, d]) => { const rs = Array.from({ length: K }, (_, k) => go(o, d, rule(a.lane), 1_000_000 + g * K + k)), c = rs.filter((r) => Number.isFinite(r.cross)); return { crossed: c.length, back: c.filter((r) => r.cross < 0).length, gain: mean(rs.map((r) => r.gain)) }; })));
  }
  return out;
}
const WORD_DEF = ["E1", "E3", "E5"], N_WORD = +(arg("word-seeds") ?? 300);
const WORD_CELLS = CONCEPTS.flatMap((c) => (c.formations ?? FORMATIONS).flatMap((f) => WORD_DEF.map((d) => ({ c, f, d }))));
function wordShard(s: number, n: number): { i: number; on: number[]; off: number[] }[] {
  return WORD_CELLS.map((x, i) => ({ x, i })).filter(({ i }) => i % n === s).map(({ x, i }) => { const o = runPlayOf(x.c, x.f), d = buildDefense(DEFENSE_BUNDLE_V2.find((q) => q.id === x.d)!, o, SETUP);
    const at = (r: RunRule, on: boolean) => { const p = word(o, on), xs = Array.from({ length: N_WORD }, (_, k) => go(p, jittered(d, 0.1, 7919 + k), r, 7919 + k).cross).filter(Number.isFinite); return share(xs.map((v) => v < 0)); };
    return { i, on: ARMS.map((a) => at(rule(a.lane), true)), off: ARMS.map((a) => at(rule(a.lane), false)) }; });
}
async function spread<T>(kind: string): Promise<T[]> {
  const jobs = +(arg("jobs") ?? 8), keep = process.argv.slice(2).filter((a) => a !== `--${kind}` && !a.startsWith("--jobs="));
  return (await Promise.all(Array.from({ length: jobs }, (_, s) => new Promise<T[]>((ok, no) => execFile(process.execPath, [me, `--${kind}-part=${s},${jobs}`, ...keep], { maxBuffer: 1 << 28 }, (e, o, err) => (e ? no(new Error(err || e.message)) : ok(JSON.parse(o)))))))).flat();
}
const ci = (a: number[]) => { const m = mean(a), se = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); return [m, m - 1.96 * se, m + 1.96 * se]; };
async function draw(): Promise<void> {
  const D = await spread<Cell[][]>("draw"), pool = (a: number, s: number) => D.reduce((t, g) => t + g[a][s].back, 0) / D.reduce((t, g) => t + g[a][s].crossed, 0);
  /** 합친 비율의 차와 그림 단위 95% (비율의 차를 그림마다의 잔차로 편 표준오차). */
  const diff = (a: number, s: number, b: number, t: number) => { const pa = pool(a, s), pb = pool(b, t), na = mean(D.map((g) => g[a][s].crossed)), nb = mean(D.map((g) => g[b][t].crossed)), [, lo, hi] = ci(D.map((g) => (g[a][s].back - pa * g[a][s].crossed) / na - (g[b][t].back - pb * g[b][t].crossed) / nb)); return `${(100 * (pa - pb)).toFixed(1)}%p (${(100 * (pa - pb + lo)).toFixed(1)}~${(100 * (pa - pb + hi)).toFixed(1)})`; };
  console.log(`${arg("defense") ?? "cover3"}, 다시 그린 그림 ${D.length}장 × 시드 ${K}. 센터의 반대쪽으로 넘은 비율 (넘은 런을 합침)`);
  console.log(`| 후보 | ${SCENES.join(" | ")} | R5: Inside Zone − Power | 말 뒤집기: Inside Zone | Power에 말을 켬 | 안쪽 라인을 옮김 | 라인 넷의 폭 | 첫 --lane과의 폭의 차 | R9: 야드의 줄어듦 | Inside Zone 야드 |\n|---|${SCENES.map(() => "---|").join("")}---|---|---|---|---|---|---|---|`);
  const width = (a: number, b?: number) => { const part = (k: number, s: number) => { const p = pool(k, s), n = mean(D.map((g) => g[k][s].crossed)); return D.map((g) => (g[k][s].back - p * g[k][s].crossed) / n); }, w = (k: number) => ({ v: pool(k, 6) - pool(k, 7), r: part(k, 6).map((x, i) => x - part7[k][i]) }), part7 = ARMS.map((_, k) => part(k, 7)), A = w(a), B = b === undefined ? undefined : w(b), v = A.v - (B?.v ?? 0), [, lo, hi] = ci(A.r.map((x, i) => x - (B?.r[i] ?? 0))); return `${(100 * v).toFixed(1)}%p (${(100 * (v + lo)).toFixed(1)}~${(100 * (v + hi)).toFixed(1)})`; };
  ARMS.forEach((a, i) => { const r9 = ci(D.map((g) => g[i][0].gain - g[i][5].gain)); console.log(`| ${a.name} | ${SCENES.map((_, s) => pc(pool(i, s))).join(" | ")} | ${diff(i, 0, i, 2)} | ${diff(i, 0, i, 1)} | ${diff(i, 3, i, 2)} | ${diff(i, 4, i, 0)} | ${width(i)} | ${i > 1 ? width(1, i) : ""} | ${r9[0].toFixed(2)} (${r9[1].toFixed(2)}~${r9[2].toFixed(2)}) | ${mean(D.map((g) => g[i][0].gain)).toFixed(2)} |`); });
}
async function words(): Promise<void> {
  const W = (await spread<ReturnType<typeof wordShard>[number]>("word")).sort((a, b) => a.i - b.i);
  ARMS.forEach((a, i) => { const d = W.map((w) => w.on[i] - w.off[i]); console.log(`${a.name}: 칸 ${W.length}, 말을 켜서 늘어난 칸 ${d.filter((x) => x > 0).length}, 같은 칸 ${d.filter((x) => x === 0).length}, 줄어든 칸 ${d.filter((x) => x < 0).length} (95%로 줄어든 칸 ${W.filter((w) => { const p = (w.on[i] + w.off[i]) / 2; return w.on[i] - w.off[i] < -1.96 * Math.sqrt((2 * p * (1 - p)) / (0.75 * N_WORD)); }).length}), 평균 ${(100 * mean(d)).toFixed(1)}%p`);
    if (a.lane) console.log(CONCEPTS.map((c) => { const k = W.filter((w) => WORD_CELLS[w.i].c === c); return `  ${c.name}: ${pc(mean(k.map((w) => w.off[i])))} → ${pc(mean(k.map((w) => w.on[i])))}`; }).join("\n")); });
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/cutback.ts")) {
  const part = (n: string) => arg(`${n}-part`)?.split(",").map(Number) as [number, number] | undefined;
  if (part("draw")) process.stdout.write(JSON.stringify(drawShard(...part("draw")!))); else if (part("word")) process.stdout.write(JSON.stringify(wordShard(...part("word")!)));
  else if (has("fit")) fit(); else if (has("draw")) await draw(); else if (has("word")) await words(); else console.log("--fit, --draw, --word 가운데 하나");
}
