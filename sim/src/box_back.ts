// 박스에 내려온 세컨더리를 선 자리로 다루기 (연구 그래프의 N55, 미리 적은 것은 docs/nodes/N55.md).
// 사용법: node src/box_back.ts --r9 [--jobs=8] [--drawings=400] [--seeds=25] [--why]     A와 조건 ①: 의도 시험 R9를 다시 그린 그림들로 나누어 잰다
//         node src/box_back.ts --real [--held]                                   B1~B3, 고르기, 조건 ⓪ (기본은 맞추는 절반. --held는 남긴 절반에서 ⓪만, 한 번)
//         node src/box_back.ts --blocked [--q=0.4,0.3] [--touch=0.9] [--cut]                           결과를 본 뒤에 더한 읽기: 박스의 세컨더리가 블로커에게 막히는 몫, 실제와 22명 모두 엔진 (맞추는 절반)
//   N55의 숫자는 --no-lane을 붙여야 다시 나온다 (N58에서 기본값이 바뀜).
//   실제 자료는 RUN_SAMPLES, RUN_LABELS로, 다운과 남은 거리는 RUN_PLAYS(plays.csv)로 자리를 줄 수 있다. 플레이마다의 값은 내지 않는다.
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { edit } from "./intent.ts";
import { rng } from "./protection.ts";
import { redrawn } from "./redraw.ts";
import { loadLimits } from "./sim.ts";
import { loadPlay } from "./validate.ts";
import { runInputOf } from "./runplay.ts";
import { matchupOf } from "./matchup.ts";
import { laneArg } from "./lane.ts";
import { BOX_BACK, BOX_BACK_DEPTH, boxWeight, DEFAULT_RUN_RULE, lineEdges, lineSpan, simulateRun, type BoxBack, type RunRule } from "./run.ts";
import type { Play, Vec } from "./types.ts";

const me = fileURLToPath(import.meta.url), root = new URL("../../", import.meta.url), file = (r: string) => fileURLToPath(new URL(r, root));
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), has = (n: string) => process.argv.includes(`--${n}`);
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const quant = (a: number[], q: number) => { const b = [...a].sort((x, y) => x - y), h = q * (b.length - 1), i = Math.floor(h); return b[i] + (h - i) * ((b[i + 1] ?? b[i]) - b[i]); };
const OFF: RunRule = { ...DEFAULT_RUN_RULE, boxBack: undefined, ...laneArg() }, on = (b: BoxBack): RunRule => ({ ...OFF, boxBack: b });

// ---- A: R9 ----
const FULL: BoxBack = { side: [3.5, 5], depth: [6, 8] }; // 흔든 그림에서도 두 명의 무게가 꼭 1
/** edit: 공격의 그림을 고친다 (두 수비에 똑같이). ghosts와 noAim도 두 수비에 똑같이 건다 (처음에는 ghosts를 내린 쪽에만 걸었고 검수가 찾음) */
interface Arm { name: string; rule: RunRule; pos?: string; ghosts?: boolean; edit?: (p: Play) => void; noAim?: boolean }
const aimAt = (slot: string, dx: number) => (p: Play) => { (p.assignments.find((a) => a.task.kind === "carry")!.task as any).aimPoint = { anchor: "slot", anchorSlot: slot, dx, dy: 0 }; };
const ARMS: Arm[] = [
  { name: "A0 지금", rule: OFF },
  { name: "A1a 두 명의 읽기와 추격만 lb", rule: on(FULL) },
  { name: "A1b 두 명의 포지션을 OLB로", rule: OFF, pos: "OLB" },
  { name: "A1r 읽기만", rule: on({ ...FULL, speed: DEFAULT_RUN_RULE.pursuitSpeed.back }) },
  { name: "A1s 추격만", rule: on({ ...FULL, read: DEFAULT_RUN_RULE.readDelay.back }) },
  { name: "A2 A1a + 아무도 막지 않음", rule: on(FULL), ghosts: true },
  { name: "A2' A0 + 아무도 막지 않음", rule: OFF, ghosts: true },
  { name: "A3 A1a + 맡은 블로커와만 붙음", rule: { ...on(FULL), contactKind: "mine" } },
  { name: "P 무게 3~5야드", rule: on(BOX_BACK) },
  { name: "P 무게 2~4야드 (읽기)", rule: on({ side: [2, 4], depth: [6, 8] }) },
  { name: "D 깊이만", rule: on(BOX_BACK_DEPTH) },
];
if (has("why")) ARMS.push( // 검수가 찾은 것을 확인하는 줄 (결과를 본 뒤. 판정에 쓰지 않는다)
  ...[0.3, 0.6].flatMap((shedRate) => [{ name: `벗기는 비율 ${shedRate}`, rule: { ...OFF, shedRate } }, { name: `A1a + 벗기는 비율 ${shedRate}`, rule: { ...on(FULL), shedRate } }]),
  { name: "겨냥점을 RT의 2야드 바깥으로", rule: OFF, edit: aimAt("RT", 2) }, { name: "A1a + 겨냥점을 RT의 2야드 바깥으로", rule: on(FULL), edit: aimAt("RT", 2) }, { name: "겨냥점을 왼쪽 가드로", rule: OFF, edit: aimAt("LG", -0.75) }, { name: "겨냥점을 모름", rule: OFF, noAim: true });
if (arg("q")) { const [read, speed] = arg("q")!.split(",").map(Number); ARMS.push({ name: `Q ${read}초, ${speed}`, rule: on({ ...BOX_BACK, read, speed }) }); }
const G = +(arg("drawings") ?? 400), K = +(arg("seeds") ?? 25), CTX = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(file("params/l0_kinematics.json")) };
interface Shard { base: number[][]; load: number[][]; man: Record<string, Record<string, { n: number; block: number[]; by: Record<string, number>; reach: number[]; first: number }>> }
function shard(s: number, n: number): Shard {
  const ex = (x: string) => loadPlay(file(`examples/${x}.json`)), iz = ex("inside_zone"), c3 = ex("defense_cover3");
  const loaded = (pos?: string) => edit(c3, (p) => { for (const [slot, dx] of [["N", -6], ["SS", 6]] as const) { const q = p.formation.players.find((x) => x.slot === slot)!; q.align = { anchor: "ball", dx, dy: 3 }; if (pos) q.position = pos; } });
  const out: Shard = { base: [], load: [], man: {} };
  for (let g = s; g < G; g += n) {
    const r = rng(((55 * 1000003 + g) * 2654435761 + 31) >>> 0), o = redrawn(iz, 0.1, r), state = Math.floor(r() * 2 ** 31); // 두 수비는 같은 난수로 옮긴다: 두 명 말고는 같은 자리
    const d0 = redrawn(c3, 0.1, rng(state)), one = (a: Arm, d: Play, k: number) => {
      const { input } = runInputOf(a.edit ? edit(o, a.edit) : o, d, { ...CTX, runRule: a.rule, noAim: a.noAim, seed: 1_000_000 + g * K + k, duration: 12 } as any), idx = ["N", "SS"].map((w) => d.formation.players.findIndex((p) => p.slot === w));
      return { r: simulateRun({ ...input, ...(a.ghosts ? { ghosts: idx } : {}) }, a.rule, 12, rng(1_000_000 + g * K + k)), idx };
    };
    const b: number[] = [], l: number[] = [];
    for (const a of ARMS) {
      const dl = redrawn(loaded(a.pos), 0.1, rng(state)), blk = o.formation.players.filter((p) => o.assignments.some((q) => q.slot === p.slot && q.task.kind === "block")).map((p) => p.slot);
      b.push(mean(Array.from({ length: K }, (_, k) => one(a, d0, k).r.gain)));
      l.push(mean(Array.from({ length: K }, (_, k) => { const { r: x, idx } = one(a, dl, k);
        ["N", "SS"].forEach((w, q) => { const m = ((out.man[a.name] ??= {})[w] ??= { n: 0, block: [], by: {}, reach: [], first: 0 }), P = x.defenders[idx[q]]; m.n++;
          const near = (t: number) => x.blockers.reduce((best, B, i) => { const u = dist(B[t], P[t]); return u < best.u ? { u, i } : best; }, { u: Infinity, i: -1 });
          const t0 = P.findIndex((_, t) => near(t).u < a.rule.contact); if (t0 >= 0) { m.block.push(t0 / 10); const s0 = blk[near(t0).i]; m.by[s0] = (m.by[s0] ?? 0) + 1; }
          const t1 = P.findIndex((p, t) => dist(p, x.carrier[t]) <= a.rule.tackleRadius && near(t).u >= a.rule.contact); if (t1 >= 0) m.reach.push(t1 / 10);
          if (x.contactTime !== undefined) { const t = Math.min(P.length - 1, Math.round(x.contactTime * 10)), c = x.carrier[t]; if (x.defenders.every((D, j) => j === idx[q] || dist(D[t], c) >= dist(P[t], c))) m.first++; } });
        return x.gain; })));
    }
    out.base.push(b); out.load.push(l);
  }
  return out;
}
async function r9(): Promise<void> {
  const jobs = +(arg("jobs") ?? 8), S = await Promise.all(Array.from({ length: jobs }, (_, s) => new Promise<Shard>((ok, no) => execFile(process.execPath, [me, `--r9-part=${s}/${jobs}`, `--drawings=${G}`, `--seeds=${K}`, ...(arg("q") ? [`--q=${arg("q")}`] : []), ...(has("why") ? ["--why"] : [])], { maxBuffer: 1 << 28 }, (e, o, err) => (e ? no(new Error(`${e.message}\n${err}`)) : ok(JSON.parse(o)))))));
  const base = S.flatMap((s) => s.base), load = S.flatMap((s) => s.load), ci = (a: number[]) => { const m = mean(a), se = Math.sqrt(a.reduce((q, x) => q + (x - m) ** 2, 0) / (a.length - 1) / a.length); return `${m.toFixed(3)} (${(m - 1.96 * se).toFixed(3)}~${(m + 1.96 * se).toFixed(3)})`; };
  console.log(`R9: 그림 ${base.length}장 × 시드 ${K}. 구간은 그림 단위 95%\n| 줄 | Cover 3 | 둘을 내림 | 줄어듦 | 지금보다 커진 양 |\n|---|---|---|---|---|`);
  ARMS.forEach((a, i) => { const d = base.map((b, g) => b[i] - load[g][i]), d0 = base.map((b, g) => b[0] - load[g][0]); console.log(`| ${a.name} | ${mean(base.map((b) => b[i])).toFixed(2)} | ${mean(load.map((b) => b[i])).toFixed(2)} | ${ci(d)} | ${i ? ci(d.map((x, g) => x - d0[g])) : ""} |`); });
  console.log("\n| 줄 | 선수 | 블로커의 0.9야드 안에 듦 | 그 시각의 중앙값 | 누구 | 붙지 않고 볼캐리어의 1.2야드 안 | 그 시각의 중앙값 | 첫 접촉 때 가장 가까움 |\n|---|---|---|---|---|---|---|---|");
  for (const a of ARMS) for (const w of ["N", "SS"]) { const p = S.map((s) => s.man[a.name][w]), n = p.reduce((s, x) => s + x.n, 0), bl = p.flatMap((x) => x.block), re = p.flatMap((x) => x.reach), by: Record<string, number> = {}; for (const x of p) for (const [k, v] of Object.entries(x.by)) by[k] = (by[k] ?? 0) + v;
    const pc = (x: number) => `${(100 * x / n).toFixed(0)}%`; console.log(`| ${a.name} | ${w} | ${pc(bl.length)} | ${quant(bl, 0.5).toFixed(1)} | ${Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${pc(v)}`).join(", ")} | ${pc(re.length)} | ${re.length ? quant(re, 0.5).toFixed(1) : ""} | ${pc(p.reduce((s, x) => s + x.first, 0))} |`); }
}

// ---- B: 실제 ----
async function real(): Promise<void> {
  const L = await import("./run_lab.ts"), HELD = has("held"), all = L.loadRunPlays("game"), set = all.filter((p) => p.heldOut === HELD);
  const games = [...new Set(set.map((p) => p.s.g))].sort((a, b) => a - b), fold = new Map(games.map((g, i) => [g, i % 5]));
  const csv = process.env.RUN_PLAYS ?? file("data/bdb2019/plays.csv"), togo = new Map<string, number>();
  if (existsSync(csv)) { const [h, ...ls] = readFileSync(csv, "utf8").split("\n"), i = h.split(",").indexOf("yardsToGo"); for (const l of ls) { const c = l.split(","); togo.set(`${c[0]}_${c[1]}`, +c[i]); } }
  const boot = (rows: { g: number; v: number }[], stat: (a: { g: number; v: number }[]) => number = (a) => mean(a.map((x) => x.v))) => { // 경기 단위 부트스트랩 2,000번
    const by = new Map<number, { g: number; v: number }[]>(); for (const r of rows) (by.get(r.g) ?? by.set(r.g, []).get(r.g)!).push(r);
    const G = [...by.values()], r = rng(55), v: number[] = []; for (let b = 0; b < 2000; b++) v.push(stat(Array.from({ length: G.length }, () => G[Math.floor(r() * G.length)]).flat())); return { m: stat(rows), lo: quant(v, 0.025), hi: quant(v, 0.975), n: rows.length }; };
  const show = (b: { m: number; lo: number; hi: number; n: number }, d = 3) => `${b.m.toFixed(d)} (${b.lo.toFixed(d)}~${b.hi.toFixed(d)}, ${b.n})`;
  // 수비수마다: 어느 무리인가
  const scene = (pl: (typeof set)[number]) => { const span = lineSpan(pl.off.map((o) => o.p[0])); return pl.def.map((d, j) => { const q = d.p[0], out = span ? Math.max(span[0] - q.x, q.x - span[1]) : Infinity; return { j, d, q, out, w: d.cls === "back" ? boxWeight(q, span, BOX_BACK) : 0 }; }); };
  const inBox = (x: { w: number }) => x.w >= 0.5;
  // 부품의 오차. 재는 수비수와 라인의 끝만 남겨 돌린다 (수비수끼리는 서로 보지 않으므로 값은 같다)
  const errs = (pl: (typeof set)[number], js: number[], rule: RunRule) => { const e = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])), keep = [...new Set([...js, e.left, e.right])].filter((j) => j >= 0).sort((a, b) => a - b), P = L.simDefenders({ ...pl, def: keep.map((j) => pl.def[j]) }, rule); return js.map((j) => L.errPaths(P[keep.indexOf(j)], pl.def[j].p)); };
  const boxOf = set.map((pl) => scene(pl).filter(inBox).map((x) => x.j)), withBox = set.map((_, i) => i).filter((i) => boxOf[i].length);
  const boxErr = (rule: RunRule) => withBox.flatMap((i) => errs(set[i], boxOf[i], rule).map((v) => ({ g: set[i].s.g, v })));
  const diff = (a: { g: number; v: number }[], b: { g: number; v: number }[]) => a.map((x, i) => ({ g: x.g, v: x.v - b[i].v }));
  console.log(`${HELD ? "남긴" : "맞추는"} 절반: 런 ${set.length}, 경기 ${games.length}. 박스에 세컨더리가 있는 런 ${withBox.length}, 박스의 세컨더리 ${boxOf.flat().length}명`);
  const now = boxErr(OFF), P = boxErr(on(BOX_BACK));
  console.log(`\n조건 ⓪의 자 (박스의 세컨더리의 자리의 오차, 야드): 지금 ${show(boot(now))}, P ${show(boot(P))}, P − 지금 ${show(boot(diff(P, now)))}`);
  if (arg("q")) { const [read, speed] = arg("q")!.split(",").map(Number); console.log(`Q(${read}, ${speed}) − 지금 ${show(boot(diff(boxErr(on({ ...BOX_BACK, read, speed })), now)))}`); }
  if (HELD) return;

  // 고르기
  const grid = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1].flatMap((read) => [0.3, 0.4, 0.5, 0.6, 0.7].map((speed) => ({ read, speed, e: boxErr(on({ ...BOX_BACK, read, speed })) })));
  const R = DEFAULT_RUN_RULE, near = (q: { read: number; speed: number }) => Math.abs(q.read - R.readDelay.lb) + Math.abs(q.speed - R.pursuitSpeed.lb);
  const best = (ok: (g: number) => boolean) => { const v = grid.map((q) => ({ q, m: mean(q.e.filter((x) => ok(x.g)).map((x) => x.v)) })), lo = Math.min(...v.map((x) => x.m)); return v.filter((x) => x.m <= lo + 0.001).sort((a, b) => near(a.q) - near(b.q))[0].q; };
  const picks = [0, 1, 2, 3, 4].map((f) => best((g) => fold.get(g) !== f)), last = best(() => true), Q = now.map((x, i) => picks[fold.get(x.g)!].e[i]);
  console.log(`\n고르기. Q의 겹마다의 값 ${picks.map((q) => `${q.read}/${q.speed}`).join(", ")}, 모두에서 ${last.read}/${last.speed}\nQ − P (재는 겹) ${show(boot(diff(Q, P)))}, Q − 지금 ${show(boot(diff(Q, now)))}`);
  console.log(`격자 (행 읽기, 열 추격 0.3~0.7): ${[0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1].map((r) => `\n  ${r}: ${grid.filter((q) => q.read === r).map((q) => mean(q.e.map((x) => x.v)).toFixed(3)).join(" ")}`).join("")}`);
  console.log(`격자 밖 (검수 뒤, 읽기 0.4): ${[0, 0.1, 0.2, 0.25, 0.35].map((sp) => `추격 ${sp} ${mean(boxErr(on({ ...BOX_BACK, read: 0.4, speed: sp })).map((x) => x.v)).toFixed(3)}`).join(", ")}. 스냅의 자리에 서 있기 ${mean(withBox.flatMap((i) => boxOf[i].map((j) => mean(set[i].def[j].p.slice(0, set[i].stop + 1).map((q) => dist(q, set[i].def[j].p[0])))))).toFixed(3)}`);
  // 모든 세컨더리: 지금, P, D와 구간
  const rows = set.flatMap((pl) => { const s = scene(pl).filter((x) => x.d.cls === "back"), js = s.map((x) => x.j), [a, b, c] = [OFF, on(BOX_BACK), on(BOX_BACK_DEPTH)].map((r) => errs(pl, js, r)); return s.map((x, i) => ({ g: pl.s.g, out: x.out, y: x.q.y, w: x.w, a: a[i], b: b[i], c: c[i] })); });
  const col = (f: (r: (typeof rows)[number]) => boolean, k: "b" | "c") => rows.filter(f).map((r) => ({ g: r.g, v: r[k] - r.a }));
  console.log(`D − 지금: 박스의 세컨더리 ${show(boot(col((r) => r.w >= 0.5, "c")))}, 박스 밖 깊이 10야드 안 ${show(boot(col((r) => r.w < 0.5 && r.y <= 10, "c")))}\nD − P, 박스의 세컨더리 ${show(boot(rows.filter((r) => r.w >= 0.5).map((r) => ({ g: r.g, v: r.c - r.b }))))}`);
  console.log("\nB2의 구간 (지금의 오차, D − 지금: 깊이만 보므로 w의 모양을 읽는 데만; 라인배커의 값으로 모두 옮긴 것 − 지금)\n| 끝에서 | 깊이 | n | 지금 | 라인배커의 값 − 지금 |\n|---|---|---|---|---|");
  const LBALL: BoxBack = { depth: [1e3, 1e4] }, full = set.flatMap((pl) => { const js = scene(pl).filter((x) => x.d.cls === "back").map((x) => x.j); return errs(pl, js, on(LBALL)); });
  const oB = [["≤3", -Infinity, 3], ["3~5", 3, 5], [">5", 5, Infinity]] as const, yB = [["≤6", -Infinity, 6], ["6~8", 6, 8], [">8", 8, Infinity]] as const;
  for (const [on1, o0, o1] of oB) for (const [yn, y0, y1] of yB) { const ix = rows.map((r, i) => (r.out > o0 && r.out <= o1 && r.y > y0 && r.y <= y1 ? i : -1)).filter((i) => i >= 0); if (ix.length < 20) { console.log(`| ${on1} | ${yn} | ${ix.length} | | |`); continue; } console.log(`| ${on1} | ${yn} | ${ix.length} | ${mean(ix.map((i) => rows[i].a)).toFixed(2)} | ${show(boot(ix.map((i) => ({ g: rows[i].g, v: full[i] - rows[i].a }))))} |`); }

  // B1
  const start = (pl: (typeof set)[number], j: number, any = false) => { const p = pl.def[j].p, c = pl.car[0], n = dist(c, p[0]) || 1, u = { x: (c.x - p[0].x) / n, y: (c.y - p[0].y) / n }, f = (k: number) => (any ? dist(p[k], p[0]) : (p[k].x - p[0].x) * u.x + (p[k].y - p[0].y) * u.y);
    for (let k = 1; k <= pl.stop && k < p.length; k++) if (f(k) >= 0.5) return { t: (k - 1 + (0.5 - f(k - 1)) / (f(k) - f(k - 1))) / 10, cut: false }; return { t: pl.stop / 10, cut: true }; };
  type S = ReturnType<typeof scene>[number]; const isLb = (x: S) => x.d.cls === "lb" && x.q.y > 2.2 && x.q.y <= 6 && x.out <= 3, shallow = (x: S) => x.d.cls === "back" && !inBox(x) && x.q.y <= 10, deep = (x: S) => x.d.cls === "back" && !inBox(x) && x.q.y > 10;
  const covered = (pl: (typeof set)[number], x: S) => pl.off.some((o) => (L.GROUP[o.pos] === "WR" || o.pos === "TE") && Math.abs(o.p[0].x - x.q.x) <= 1.5), blitz = (x: S) => x.d.p[0].y - x.d.p[Math.min(5, x.d.p.length - 1)].y > 1;
  const cuts: [string, (pl: (typeof set)[number], x: S) => boolean][] = [["모두", () => true], ["(가) 짧은 거리와 골라인을 뺌", (pl) => (togo.get(`${pl.s.g}_${pl.s.p}`) ?? 0) > 2 && pl.s.to_goal > 10], ["(나) 앞에 리시버가 있음", covered], ["(나) 앞에 리시버가 없음", (pl, x) => !covered(pl, x)], ["(다) 블리츠의 대리를 뺌", (_, x) => !blitz(x)], ["어느 쪽으로든 0.5야드 (검수 뒤)", () => true]];
  console.log("\nB1. 볼캐리어 쪽으로 다가가기 시작하는 때(초)의 중앙값 [접촉에서 잘린 몫, 수]. 짝지은 차는 같은 런 안의 무리의 평균의 차 (경기 단위 95%, 런의 수)\n| | 박스의 세컨더리 | 박스의 라인배커 | 박스 밖 10야드 안 | 10야드 너머 | 박스 − 라인배커 | 박스 − 밖 10야드 안 |\n|---|---|---|---|---|---|---|");
  for (const [name, ok] of cuts) { const T = set.map((pl) => { const s = scene(pl).filter((x) => ok(pl, x)); return { g: pl.s.g, k: [inBox, isLb, shallow, deep].map((f) => s.filter((x) => f(x as S)).map((x) => start(pl, x.j, name.startsWith("어느")))) }; });
    const med = (i: number) => { const a = T.flatMap((t) => t.k[i]); return a.length ? `${quant(a.map((x) => x.t), 0.5).toFixed(2)} [${(100 * mean(a.map((x) => +x.cut))).toFixed(0)}%, ${a.length}]` : "-"; }, pair = (i: number) => { const a = T.filter((t) => t.k[0].length && t.k[i].length).map((t) => ({ g: t.g, v: mean(t.k[0].map((x) => x.t)) - mean(t.k[i].map((x) => x.t)) })); return a.length > 20 ? show(boot(a), 2) : `${a.length}`; };
    console.log(`| ${name} | ${[0, 1, 2, 3].map(med).join(" | ")} | ${pair(1)} | ${pair(2)} |`); }

  // B3와 정의의 어긋남, 빠진 런
  const mu = set.map((pl) => matchupOf(pl.off.filter((o) => o.pos !== "QB").map((o) => ({ ...o.p[0], ol: o.ol })), pl.def.map((d) => d.p[0]))), B3 = set.flatMap((pl, i) => (mu[i] && pl.s.to_goal > 20 && (togo.get(`${pl.s.g}_${pl.s.p}`) ?? 0) >= 5 ? [{ g: pl.s.g, v: pl.s.gain, m: mu[i]!.m }] : []));
  const slope = (a: any[]) => { const mx = mean(a.map((x) => x.m)), my = mean(a.map((x) => x.v)); return a.reduce((s, x) => s + (x.m - mx) * (x.v - my), 0) / a.reduce((s, x) => s + (x.m - mx) ** 2, 0); };
  console.log(`\nB3. 매치업 1마다의 야드 ${show(boot(B3, slope))}. ${[-2, -1, 0, 1, 2, 3].map((m) => { const a = B3.filter((x) => x.m === m).map((x) => x.v); return `${m}: ${a.length ? mean(a).toFixed(2) : "-"} (${a.length})`; }).join(", ")}`);
  let both = 0, only1 = 0, only2 = 0; set.forEach((pl) => { const ol = pl.off.filter((o) => o.ol).map((o) => o.p[0].x); if (ol.length < 4) return; const rest = pl.off.filter((o) => !o.ol && o.pos !== "QB").map((o) => o.p[0]); let a = Math.min(...ol), b = Math.max(...ol); for (let it = 0; it < 3; it++) for (const o of rest) { if (o.x < a && o.x >= a - 2 && o.y >= -2.5) a = o.x; if (o.x > b && o.x <= b + 2 && o.y >= -2.5) b = o.x; }
    for (const x of scene(pl)) if (x.d.cls === "back") { const m = boxWeight(x.q, [a, b], BOX_BACK) >= 0.5, e = inBox(x); if (m && e) both++; else if (m) only1++; else if (e) only2++; } });
  console.log(`라인의 끝의 두 정의: 둘 다 박스 ${both}, matchup.ts만 ${only1}, lineSpan만 ${only2}`);
  const fitG = new Set(games), raw = (JSON.parse(readFileSync(process.env.RUN_SAMPLES ?? file("data/derived/run_samples.json"), "utf8")) as any[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && fitG.has(s.g)), tab: Record<string, [number, number]> = { 있음: [0, 0], 없음: [0, 0] };
  for (const s of raw) { const span = lineSpan(s.offense.map((o: any) => L.v(o.path[0]))), k = s.defense.some((d: any) => L.clsOf(d.pos) === "back" && boxWeight(L.v(d.path[0]), span, BOX_BACK) >= 0.5) ? "있음" : "없음"; tab[k][1]++; if (s.end - s.handoff < 8) tab[k][0]++; }
  console.log(`거르기에서 빠진 런 (핸드오프 뒤 0.8초 안에 끝남): 박스에 세컨더리가 ${Object.entries(tab).map(([k, [a, b]]) => `${k} ${a}/${b} (${(100 * a / b).toFixed(1)}%)`).join(", ")}`);
}

// ---- 사후 (①에서 떨어진 것을 본 뒤): 누가 누구를 막는가 ----
/** 스냅 때의 배정 (그린 그대로의 그림 한 장). */
async function plan(): Promise<void> {
  const { assignSchemeBlocks } = await import("./run.ts"), ex = (x: string) => loadPlay(file(`examples/${x}.json`)), iz = ex("inside_zone"), c3 = ex("defense_cover3");
  const dn = edit(c3, (p) => { for (const [slot, dx] of [["N", -6], ["SS", 6]] as const) p.formation.players.find((x) => x.slot === slot)!.align = { anchor: "ball", dx, dy: 3 }; });
  for (const [n, d] of [["Cover 3", c3], ["둘을 내림", dn]] as const) { const { input, blockers } = runInputOf(iz, d, CTX as any), st = assignSchemeBlocks(input.blockers.map((b) => ({ pos: b.pos, role: b.role! })), input.defenders); const free = d.formation.players.filter((_, j) => !st.some((s) => s.target === j)).map((p) => p.slot);
    console.log(`${n}: ${blockers.map((b, i) => `${b.slot}→${st[i].target < 0 ? "-" : d.formation.players[st[i].target].slot}`).join(", ")}. 맡은 사람이 없는 수비수 ${free.join(", ")}`); }
}
async function blocked(): Promise<void> {
  await plan(); const TOUCH = +(arg("touch") ?? 0.9), CUT = has("cut"); // CUT: 실제와 엔진 가운데 먼저 끝나는 때까지만 (검수 뒤)
  const L = await import("./run_lab.ts"), { inputOf, VARIANTS } = await import("./gap.ts"), all = L.loadRunPlays("game"), set = all.filter((p) => !p.heldOut), wide = L.wideZoneFlow(set), kind = (pos: string) => (L.GROUP[pos] === "OL" ? "OL" : L.GROUP[pos] === "WR" ? "WR" : pos === "TE" ? "TE" : "그 밖");
  const rules: [string, RunRule | undefined][] = [["실제", undefined], ["엔진, 지금", OFF], ...(arg("q") ? [[`엔진, Q ${arg("q")}`, on({ ...BOX_BACK, read: +arg("q")!.split(",")[0], speed: +arg("q")!.split(",")[1] })] as [string, RunRule]] : [])];
  console.log(`\n첫 접촉까지. 붙음: 블로커의 ${TOUCH}야드 안. 오래: 그 안에 이어서 0.5초 넘게\n| | 박스의 | 수 | 붙은 몫 | 처음 붙은 블로커 OL / TE / WR / 그 밖 | 0.5초 넘게 | 붙어 있던 시간의 몫 OL / TE / WR (처음 붙은 뒤) | 첫 접촉 때 볼캐리어의 1.5야드 안 |\n|---|---|---|---|---|---|---|---|`);
  for (const [name, rule] of rules) {
    const acc: Record<string, { n: number; on: number; long: number; at: number; by: Record<string, number>; stay: Record<string, [number, number]> }> = {};
    for (const [i, pl] of set.entries()) {
      const span = lineSpan(pl.off.map((o) => o.p[0])), who = pl.def.map((d, j) => ({ j, g: d.cls === "back" && boxWeight(d.p[0], span, BOX_BACK) >= 0.5 ? "세컨더리" : d.cls === "lb" && d.p[0].y > 2.2 && d.p[0].y <= 6 && span && Math.max(span[0] - d.p[0].x, d.p[0].x - span[1]) <= 3 ? "라인배커" : "" })).filter((x) => x.g); if (!who.length) continue;
      const inp = rule ? inputOf(pl, VARIANTS[0], wide) : null; const ref = inputOf(pl, VARIANTS[0], wide); if (!ref) continue; // 같은 런만 견준다
      for (const sd of rule ? [1, 2] : [1]) { const r = rule ? simulateRun(inp!, rule, 12, rng(sd * 100003 + i)) : undefined, C = r?.carrier ?? pl.car, B = r?.blockers ?? pl.off.map((o) => o.p), D = r?.defenders ?? pl.def.map((d) => d.p), ref2 = CUT && !r ? (() => { const e = simulateRun(ref, OFF, 12, rng(100003 + i)); return e.contactTime ?? e.endTime; })() : 0, own = r ? Math.min(C.length - 1, Math.round((r.contactTime ?? r.endTime) * 10)) : pl.stop, end = CUT ? Math.min(pl.stop, r ? own : Math.round(ref2 * 10)) : own;
        for (const { j, g } of who) { const a = (acc[g] ??= { n: 0, on: 0, long: 0, at: 0, by: {}, stay: {} }), near = (k: number) => B.reduce((b, p, q) => { const u = dist(p[Math.min(k, p.length - 1)], D[j][Math.min(k, D[j].length - 1)]); return u < b.u ? { u, q } : b; }, { u: Infinity, q: -1 }); a.n++;
          let t0 = -1, run = 0, long = false, stay = 0; for (let k = 0; k <= end; k++) { if (near(k).u < TOUCH) { if (t0 < 0) t0 = k; run++; if (run > 5) long = true; stay++; } else run = 0; }
          if (t0 >= 0) { a.on++; const b = kind(pl.off[near(t0).q].pos); a.by[b] = (a.by[b] ?? 0) + 1; const s = (a.stay[b] ??= [0, 0]); s[0] += stay; s[1] += end - t0 + 1; } if (long) a.long++;
          if (dist(D[j][Math.min(end, D[j].length - 1)], C[Math.min(end, C.length - 1)]) <= 1.5) a.at++; } }
    }
    for (const [g, a] of Object.entries(acc).sort()) { const pc = (x: number, n = a.n) => `${(100 * x / n).toFixed(0)}%`; console.log(`| ${name} | ${g} | ${a.n} | ${pc(a.on)} | ${["OL", "TE", "WR", "그 밖"].map((k) => pc(a.by[k] ?? 0)).join(" / ")} | ${pc(a.long)} | ${["OL", "TE", "WR"].map((k) => (a.stay[k] ? pc(a.stay[k][0], a.stay[k][1]) : "-")).join(" / ")} | ${pc(a.at)} |`); }
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/box_back.ts")) {
  if (arg("r9-part")) { const [s, n] = arg("r9-part")!.split("/").map(Number); process.stdout.write(JSON.stringify(shard(s, n))); }
  else if (has("r9")) await r9();
  else if (has("real")) await real();
  else if (has("blocked")) await blocked();
  else console.log("--r9 또는 --real");
}
