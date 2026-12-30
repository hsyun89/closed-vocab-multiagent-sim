// 엔진의 풀러는 실제의 풀러보다 늦게 끝의 수비수에게 닿는가 (연구 그래프의 N52, 1단계). data/derived/run_samples.json이 있어야 한다. 맞추는 절반만.
// 갭 표시와 풀러가 있고 플레이 쪽 끝의 수비수(edge_check.ts의 edgeOf)가 있는 런에서, 같은 스냅을 여러 팔로 돌려 같은 자로 잰다:
//   real 실제, part 블로커만 엔진(simBlockers와 같음), car 블로커와 볼캐리어, def 블로커와 수비수, full 22명 모두(simulateRun)
//   D1 풀러가 끝의 1.2야드(와 0.9야드) 안에 든 누적 비율 F(t) (실제의 첫 접촉까지), D2 둘 다 닿은 런의 때의 차, D3 끝 쪽으로 다가가는 속도의 짝지은 차, D4 옆걸음, D5 배정, D6 볼캐리어와 끝
// 시각은 0.1초 자리 사이를 곧게 이어 구한다 (모든 팔에 같은 코드). 구간은 경기 단위 부트스트랩 1,000번
// 사용법: node src/puller.ts [--seeds=4] [--pull-gain= --pull-meet= 등 run.ts의 ruleOverrides의 인자] [--out=파일(저장소 밖)]
//         node src/puller.ts --cells=28,32,34,43 [--drawings=40 --seeds=25] [--no-aim]   칸의 풀러(LG)와 엔드(SDE)를 같은 자로
//         node src/puller.ts --fit   2단계: 부품에서 G(gain)와 M(gain × meet)을 고르고 5겹 교차 검증 (끝을 다른 블로커가 맡지 않은 런)
//         node src/puller.ts --yards [--seeds=4] [규칙의 인자]   갭과 풀러의 런만의 야드와 0야드 이하 (parts_vs_full.ts와 같은 런, 같은 시드), 지금과 명령줄의 규칙
import { writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, assignSchemeBlocks, claimedBy, lineEdges, ruleOverrides, simulateRun, stepCarrier, stepRunDefender, stepSchemeBlocker, type BlockRole, type Mover, type RunDefender, type RunRule } from "./run.ts";
import { dist, lerp, lineOf, rolesOf, runInput, velAt, type LabPlay } from "./run_lab.ts";
import { limits } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { edgeOf } from "./edge_check.ts";

export const TS = [1.3, 1.5, 1.7, 1.9, 2.1], BINS: [number, number][] = [[1.2, 1.6], [1.6, 2], [2, 2.5], [2.5, 3]], NEAR: [number, number] = [0.9, 1.2], REACH = 1.2, TOUCH = 0.9;
export type ArmName = "real" | "part" | "car" | "def" | "full";
export interface PullRun { pl: LabPlay; dir: number; puller: number; edge: number; claimed: boolean; roles: BlockRole[]; shotgun: boolean }
/** 진단에 쓰는 런. 풀러가 둘이면 이웃을 가장 먼저 지나친 이. claimed: 엔진의 스냅 때의 배정이 끝을 다른 블로커에게 주었는가 (풀러의 값에 따라 바뀌지 않는다). */
export function pullRuns(set: LabPlay[], wide: number): PullRun[] {
  const out: PullRun[] = [];
  for (const pl of set) { if (pl.lab.scheme !== "gap" || !pl.lab.pulls?.length) continue;
    const dir = Math.sign(pl.lab.direction!) || 1, line = lineOf(pl), mine = pl.lab.pulls.filter((p) => Math.sign(p[1]) === dir), pk = [...(mine.length ? mine : pl.lab.pulls)].sort((a, b) => a[2] - b[2])[0];
    const edge = edgeOf(pl.def.map((d) => ({ x: dir * d.p[0].x, y: d.p[0].y })), Math.max(...line.map((i) => dir * pl.off[i].p[0].x))); if (edge < 0) continue;
    const roles = rolesOf(pl, { scheme: true, wide }), plan = assignSchemeBlocks(pl.off.map((o, i) => ({ pos: o.p[0], role: roles[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })));
    out.push({ pl, dir, puller: line[pk[0]], edge, claimed: plan.some((s) => s.target === edge), roles, shotgun: pl.s.formation === "SHOTGUN" || pl.s.formation === "PISTOL" }); }
  return out;
}
/** 풀러, 끝, 볼캐리어의 0.1초 자리와, 풀러가 마지막에 맡은 수비수, 끝난 프레임. */
export interface Trace { p: Vec[]; e: Vec[]; c: Vec[]; target: number; end: number }
const DT = 0.02, SUB = 5;
/** 블로커는 엔진. car, def가 참이면 볼캐리어(핸드오프 뒤), 수비수도 엔진. 태클은 없다 (첫 접촉까지의 자리만 본다). to 프레임까지. */
export function hybrid(r: PullRun, rule: RunRule, car: boolean, def: boolean, to: number, seed = 1): Trace {
  const { pl } = r, sr = DEFAULT_SCHEME_RULE, h = pl.s.handoff, random = rng(seed), at = (p: Vec[], k: number, f: number) => lerp(p, Math.min(k, p.length - 1), f);
  const bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim })), c: Mover = { pos: { ...pl.car[0] }, vel: { x: 0, y: 0 }, lim: limits.S };
  const ds: RunDefender[] = pl.def.map((d) => ({ pos: { ...d.p[0] }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls, shedAfter: def && rule.shedRate > 0 ? -Math.log(1 - random()) / rule.shedRate : undefined }));
  if (rule.edgeOne) { const e = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])); for (const j of [e.left, e.right]) if (j >= 0) ds[j].edge = true; }
  const st = assignSchemeBlocks(bs.map((b, i) => ({ pos: b.pos, role: r.roles[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })), sr), claimed = st.map((_, i) => claimedBy(st, i));
  const out: Trace = { p: [{ ...bs[r.puller].pos }], e: [{ ...ds[r.edge].pos }], c: [{ ...c.pos }], target: -1, end: to };
  for (let k = 0; k < to; k++) {
    for (let j = 0; j < SUB; j++) { const f = (j + 1) / SUB, t = k * 0.1 + (j + 1) * DT;
      if (car && k >= h) stepCarrier(c, def ? ds : ds.map((d) => ({ ...d, engaged: bs.some((b) => dist(b.pos, d.pos) < rule.contact) })), rule, DT, pl.s.left, pl.s.right); else { c.pos = at(pl.car, k, f); c.vel = velAt(pl.car, Math.min(k + 1, pl.car.length - 1)); }
      if (def) { const bp = bs.map((b) => b.pos), bv = bs.map((b) => b.vel); for (const d of ds) stepRunDefender(d, t, c, bp, rule, DT, bv); }
      else ds.forEach((d, i) => { d.pos = at(pl.def[i].p, k, f); d.vel = velAt(pl.def[i].p, Math.min(k + 1, pl.def[i].p.length - 1)); });
      const dp = ds.map((d) => d.pos); bs.forEach((b, i) => stepSchemeBlocker(b, st[i], t, dp, claimed[i], c.pos, rule, sr, DT)); }
    out.p.push({ ...bs[r.puller].pos }); out.e.push({ ...ds[r.edge].pos }); out.c.push({ ...c.pos }); }
  out.target = st[r.puller].target; return out;
}
export const realTrace = (r: PullRun): Trace => ({ p: r.pl.off[r.puller].p, e: r.pl.def[r.edge].p, c: r.pl.car, target: -1, end: r.pl.s.end });
export const fullTrace = (r: PullRun, rule: RunRule, seed: number): Trace => { const o = simulateRun(runInput(r.pl, r.roles), rule, 12, rng(seed)); return { p: o.blockers[r.puller], e: o.defenders[r.edge], c: o.carrier, target: -1, end: o.carrier.length - 1 }; };
/** a와 b가 처음 r야드 안에 든 시각 (초). 0.1초 자리 사이는 곧게 잇는다. to 프레임까지 들지 않으면 Infinity. */
export function reachTime(a: Vec[], b: Vec[], r: number, to: number): number {
  const n = Math.min(to, a.length - 1, b.length - 1);
  for (let k = 0; k <= n; k++) { const x = a[k].x - b[k].x, y = a[k].y - b[k].y; if (Math.hypot(x, y) < r) return k / 10; if (k === n) break;
    const dx = a[k + 1].x - b[k + 1].x - x, dy = a[k + 1].y - b[k + 1].y - y, A = dx * dx + dy * dy, B = x * dx + y * dy, C = x * x + y * y - r * r, D = B * B - A * C; if (A > 1e-12 && D >= 0) { const s = (-B - Math.sqrt(D)) / A; if (s >= 0 && s <= 1) return (k + s) / 10; } }
  return Infinity;
}
/** 처음 REACH(가까운 칸은 TOUCH) 안에 들기 전까지, 거리의 칸마다 풀러의 속도의 끝 쪽 성분의 평균. 지나지 않은 칸은 NaN. */
export function closing(tr: Trace, to: number): number[] {
  const n = Math.min(to, tr.p.length - 1, tr.e.length - 1), bins = [NEAR, ...BINS], s = bins.map(() => 0), m = bins.map(() => 0), t1 = reachTime(tr.p, tr.e, REACH, n) * 10, t0 = reachTime(tr.p, tr.e, TOUCH, n) * 10;
  for (let k = 0; k < n; k++) { const v = { x: (tr.p[k + 1].x - tr.p[k].x) / 0.1, y: (tr.p[k + 1].y - tr.p[k].y) / 0.1 };
    for (let j = 0; j < SUB; j++) { const f = (j + 0.5) / SUB, p = lerp(tr.p, k, f), e = lerp(tr.e, k, f), d = dist(p, e), b = bins.findIndex(([lo, hi]) => d >= lo && d < hi); if (b < 0 || k + f > (b === 0 ? t0 : t1)) continue; s[b] += (v.x * (e.x - p.x) + v.y * (e.y - p.y)) / d; m[b]++; } }
  return s.map((x, i) => (m[i] ? x / m[i] : NaN));
}
/** 런 하나, 팔 하나의 값 (시드 여럿이면 시드마다). to: 실제의 첫 접촉. */
export interface Rec { t12: number; t09: number; v: number[]; side: number[]; car: number; carAny: number; gap: number[]; target: number }
export const measure = (r: { dir: number }, tr: Trace, to: number): Rec => { const n = Math.min(to, tr.end), look = (k: number) => (k <= n ? k : -1);
  return { t12: reachTime(tr.p, tr.e, REACH, n), t09: reachTime(tr.p, tr.e, TOUCH, n), v: closing(tr, n), side: [5, 10, 15].map((k) => (look(k) < 0 ? NaN : r.dir * (tr.p[k].x - tr.p[0].x))), car: reachTime(tr.c, tr.e, REACH, n + 1), carAny: reachTime(tr.c, tr.e, REACH, 21), gap: [13, 15, 18].map((k) => (k < tr.c.length && k < tr.e.length ? dist(tr.c[k], tr.e[k]) : NaN)), target: tr.target }; };
export const med = (a: number[]) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
export const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
/** F(t): 시각 t까지 닿은 비율. rows는 런마다 시드마다의 값 (런이 같은 무게). */
export const cum = (rows: Rec[][], key: "t12" | "t09" | "car" | "carAny", ts = TS) => ts.map((t) => avg(rows.map((r) => r.filter((x) => x[key] <= t).length / r.length)));
/** 경기 단위 부트스트랩의 구간. f는 런의 번호들을 받아 값을 낸다. */
export function boot(games: number[], f: (ix: number[]) => number, lo = 0.025, hi = 0.975, B = 1000): [number, number] {
  const by = new Map<number, number[]>(); games.forEach((g, i) => { if (!by.has(g)) by.set(g, []); by.get(g)!.push(i); }); const list = [...by.values()]; let z = 20261230; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const xs = Array.from({ length: B }, () => f(list.map(() => list[Math.floor(rnd() * list.length)]).flat())).filter(Number.isFinite).sort((a, b) => a - b); return [xs[Math.floor(lo * xs.length)], xs[Math.min(xs.length - 1, Math.floor(hi * xs.length))]];
}
export const meanF = (rows: Rec[][], key: "t12" | "t09" = "t12") => avg(cum(rows, key));
export const pairedTime = (real: Rec[][], eng: Rec[][]) => med(real.flatMap((r, i) => eng[i].filter((x) => Number.isFinite(x.t12) && Number.isFinite(r[0].t12)).map((x) => x.t12 - r[0].t12)));
export const pairedV = (real: Rec[][], eng: Rec[][], b: number) => real.flatMap((r, i) => eng[i].filter((x) => Number.isFinite(x.v[b]) && Number.isFinite(r[0].v[b])).map((x) => x.v[b] - r[0].v[b]));

/** 2단계의 손실 L의 두 항. bins: D3에서 쓰는 칸 (지금의 값에서 짝이 30런 이상인 것). */
export const lossParts = (real: Rec[][], eng: Rec[][], bins: number[]) => { const a = cum(real, "t12"), b = cum(eng, "t12"); return { F: avg(a.map((x, i) => Math.abs(x - b[i]))) / 0.05, v: bins.length ? avg(bins.map((k) => Math.abs(med(pairedV(real, eng, k)) || 0))) / 0.5 : 0 }; };
export const lossL = (real: Rec[][], eng: Rec[][], bins: number[]) => { const l = lossParts(real, eng, bins); return l.F + l.v; };
export const GAINS = [2, 3, 4, 6, 8, 12], MEETS = [1.5, 2, 2.5, 3, 3.5, 4, 5];
export interface Cand { gain: number; meet: number; recs: Rec[][] }
const change = (c: Cand) => Math.abs(Math.log2(c.gain / 2)) + Math.abs(c.meet - 2.5);
/** 손실이 가장 작은 것에서 1 표준오차(경기 단위, 짝지은 차) 안에 있는 것 가운데 지금에서 가장 적게 바뀐 것. */
export function choose(real: Rec[][], cands: Cand[], games: number[], ix: number[], bins: number[], B = 1000): { pick: Cand; best: Cand; L: number[] } {
  const at = (r: Rec[][], js: number[]) => js.map((j) => r[j]), L = cands.map((c) => lossL(at(real, ix), at(c.recs, ix), bins)), best = cands[L.indexOf(Math.min(...L))], by = new Map<number, number[]>(); ix.forEach((i) => { if (!by.has(games[i])) by.set(games[i], []); by.get(games[i])!.push(i); });
  const list = [...by.values()]; let z = 20261231; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), draws = Array.from({ length: B }, () => list.map(() => list[Math.floor(rnd() * list.length)]).flat()), l0 = draws.map((js) => lossL(at(real, js), at(best.recs, js), bins));
  const ok = cands.filter((c, k) => { if (c === best) return true; const d = draws.map((js, b) => lossL(at(real, js), at(c.recs, js), bins) - l0[b]), m = avg(d), se = Math.sqrt(avg(d.map((x) => (x - m) ** 2))); return L[k] - Math.min(...L) <= se; });
  return { pick: ok.reduce((a, b) => (change(b) < change(a) - 1e-9 ? b : a)), best, L };
}

const pct = (x: number) => (100 * x).toFixed(0), f2 = (x: number) => x.toFixed(2);
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/puller.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), rule: RunRule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() };
  if (arg("cells")) {
    const { cellsOf } = await import("./run_trace.ts"), { redrawn } = await import("./redraw.ts"), { runInputOf } = await import("./runplay.ts"), G = +(arg("drawings") ?? 40), S = +(arg("seeds") ?? 25);
    console.log("| 칸 | F(1.2야드) 첫 접촉까지 " + TS.join(", ") + "초 | F(0.9) | 볼캐리어가 끝의 1.2야드 안 " + TS.join(", ") + "초 (첫 접촉까지 모두) | 볼캐리어와 끝의 거리 1.3, 1.5, 1.8초 | 풀러의 옆걸음 0.5, 1.0, 1.5초 | 첫 접촉의 중앙값 |\n|---|---|---|---|---|---|---|");
    for (const c of cellsOf().filter((x) => arg("cells")!.split(",").includes(String(x.cell)))) { const opt = { setup: { ballX: 160 / 6, losY: 30 }, limits, runRule: rule, schemeRule: { ...DEFAULT_SCHEME_RULE, shared: false } }, rows: Rec[][] = [], ct: number[] = [];
      const ref = runInputOf(c.play, c.defense, opt), q = c.defense.formation.players.findIndex((p) => p.slot === "SDE"), b = ref.blockers.findIndex((p) => p.slot === "LG");
      for (let g = 0; g < G; g++) { const r = rng((((c.cell + 1) * 1000003 + g) * 2654435761 + 31) >>> 0), o = redrawn(c.play, 0.1, r), d = redrawn(c.defense, 0.1, r);
        for (let k = 0; k < S; k++) { const seed = 1_000_000 + g * 300 + k, { input } = runInputOf(o, d, { ...opt, seed }), inp = process.argv.includes("--no-aim") ? { ...input, aim: undefined } : input, s = simulateRun(inp, rule, 12, rng(seed)), t = s.contactTime ?? s.endTime; ct.push(t);
          rows.push([measure({ dir: 1 }, { p: s.blockers[b], e: s.defenders[q], c: s.carrier, target: -1, end: s.carrier.length - 1 }, Math.ceil(t * 10))]); } }
      const all = avg(rows.map((r) => (Number.isFinite(r[0].car) ? 1 : 0)));
      console.log(`| ${c.cell} ${c.concept} × ${c.def} | ${cum(rows, "t12").map(pct).join(" / ")} | ${cum(rows, "t09").map(pct).join(" / ")} | ${cum(rows, "carAny").map(pct).join(" / ")} (${pct(all)}) | ${[0, 1, 2].map((i) => f2(med(rows.map((r) => r[0].gap[i])))).join(" / ")} | ${[0, 1, 2].map((i) => f2(med(rows.map((r) => r[0].side[i])))).join(" / ")} | ${f2(med(ct))} |`); }
  } else if (process.argv.includes("--yards")) {
    const { loadRunPlays, wideZoneFlow } = await import("./run_lab.ts"), { inputOf, VARIANTS } = await import("./gap.ts"), half = loadRunPlays("game").filter((p) => !p.heldOut), wide = wideZoneFlow(half), l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, S = +(arg("seeds") ?? 4);
    const runs = half.map((pl, i) => ({ pl, i })).filter(({ pl }) => pl.lab.scheme === "gap" && pl.lab.pulls?.length && inputOf(pl, l3, wide)).map(({ pl, i }) => ({ pl, i, inp: inputOf(pl, VARIANTS[0], wide)! })), of = (r: RunRule) => runs.map((x) => Array.from({ length: S }, (_, k) => simulateRun(x.inp, r, 12, rng((k + 1) * 100003 + x.i)).gain));
    const a = of(DEFAULT_RUN_RULE), b = of(rule), games = runs.map((r) => r.pl.s.g), all = runs.map((_, i) => i), show = (name: string, ix: number[]) => { const m = (g: number[][], js: number[]) => avg(js.map((j) => avg(g[j]))), l = (g: number[][], js: number[]) => avg(js.map((j) => avg(g[j].map((x) => (x <= 0 ? 1 : 0))))), real = runs.map((r) => [r.pl.s.gain]), gs = ix.map((i) => games[i]), at = (js: number[]) => js.map((j) => ix[j]);
      console.log(`${name} ${ix.length}런: 실제 ${f2(m(real, ix))}야드 ${(100 * l(real, ix)).toFixed(1)}%; 지금 ${f2(m(a, ix))}, ${(100 * l(a, ix)).toFixed(1)}%; 이 규칙 ${f2(m(b, ix))}, ${(100 * l(b, ix)).toFixed(1)}%. 이 규칙 − 지금: 야드 ${boot(gs, (js) => m(b, at(js)) - m(a, at(js))).map(f2).join("~")}, 0야드 이하 ${boot(gs, (js) => l(b, at(js)) - l(a, at(js))).map((x) => (100 * x).toFixed(1)).join("~")}%p`); };
    show("갭과 풀러의 모든 런", all); show("샷건", all.filter((i) => ["SHOTGUN", "PISTOL"].includes(runs[i].pl.s.formation))); show("그 밖", all.filter((i) => !["SHOTGUN", "PISTOL"].includes(runs[i].pl.s.formation)));
  } else if (process.argv.includes("--fit")) {
    const { loadRunPlays, wideZoneFlow } = await import("./run_lab.ts"), fit = loadRunPlays("game").filter((p) => !p.heldOut), runs = pullRuns(fit, wideZoneFlow(fit)).filter((r) => !r.claimed), games = runs.map((r) => r.pl.s.g), real = runs.map((r) => [measure(r, realTrace(r), r.pl.stop)]), ix = runs.map((_, i) => i);
    const cands: Cand[] = GAINS.flatMap((gain) => MEETS.map((meet) => ({ gain, meet, recs: runs.map((r) => [measure(r, hybrid(r, { ...rule, pullGain: gain, pullMeet: meet }, false, false, r.pl.stop), r.pl.stop)]) }))), now = cands.find((c) => c.gain === 2 && c.meet === 2.5)!;
    const n = BINS.map((_, k) => pairedV(real, now.recs, k + 1).length), bins = n.map((x, k) => (x >= 30 ? k + 1 : -1)).filter((k) => k > 0); console.log(`${runs.length}런, ${new Set(games).size}경기. D3의 칸마다의 짝 (지금의 값) ${n.join(", ")} → L에 쓰는 칸 ${bins.map((k) => BINS[k - 1].join("~")).join(", ")}`);
    for (const [name, use] of [["미리 적은 L", bins], ["민감도: 네 칸을 모두 씀", [1, 2, 3, 4]]] as [string, number[]][]) { console.log(`\n== ${name}\n| gain \\ meet | ${MEETS.join(" | ")} |\n|---|${MEETS.map(() => "---|").join("")}`); for (const g of GAINS) console.log(`| ${g} | ${MEETS.map((m) => { const c = cands.find((x) => x.gain === g && x.meet === m)!, l = lossParts(real, c.recs, use); return `${f2(l.F + l.v)} (${f2(l.F)} + ${f2(l.v)})`; }).join(" | ")} |`);
      for (const [fam, cs] of [["G", cands.filter((c) => c.meet === 2.5)], ["M", cands]] as [string, Cand[]][]) { const all = choose(real, cs, games, ix, use), gs = [...new Set(games)].sort((a, b) => a - b), oof: Rec[][] = [], picks: string[] = [];
        for (let k = 0; k < 5; k++) { const test = new Set(gs.filter((_, i) => i % 5 === k)), p = choose(real, cs, games, ix.filter((i) => !test.has(games[i])), use).pick; picks.push(`${p.gain}/${p.meet}`); ix.forEach((i) => { if (test.has(games[i])) oof[i] = p.recs[i]; }); }
        const d = (js: number[]) => lossL(js.map((j) => real[j]), js.map((j) => oof[j]), use) - lossL(js.map((j) => real[j]), js.map((j) => now.recs[j]), use), ci = boot(games, d);
        console.log(`${fam}: 가장 작은 L gain ${all.best.gain}, meet ${all.best.meet} (${f2(Math.min(...all.L))}); 고른 값 gain ${all.pick.gain}, meet ${all.pick.meet} (L ${f2(all.L[cs.indexOf(all.pick)])}, 지금 ${f2(lossL(real, now.recs, use))}). F: 실제 ${cum(real, "t12").map(pct).join("/")}, 지금 ${cum(now.recs, "t12").map(pct).join("/")}, 고른 값 ${cum(all.pick.recs, "t12").map(pct).join("/")}. 5겹 (고른 값 ${picks.join(", ")}): L의 차 ${f2(d(ix))} (95% ${ci.map(f2).join("~")})`); } }
  } else {
    const { loadRunPlays, wideZoneFlow } = await import("./run_lab.ts"), fit = loadRunPlays("game").filter((p) => !p.heldOut), runs = pullRuns(fit, wideZoneFlow(fit)), S = +(arg("seeds") ?? 4), seeds = Array.from({ length: S }, (_, s) => s + 1);
    const arms: Record<ArmName, Rec[][]> = { real: [], part: [], car: [], def: [], full: [] }, same: { real: number; eng: number }[] = [];
    runs.forEach((r, i) => { const to = r.pl.stop, far = Math.max(to + 1, 21);
      const part = hybrid(r, rule, false, false, Math.min(far, r.pl.s.end)); arms.real.push([measure(r, realTrace(r), to)]); arms.part.push([measure(r, part, to)]); arms.car.push([measure(r, hybrid(r, rule, true, false, far), to)]);
      arms.def.push(seeds.map((s) => measure(r, hybrid(r, rule, false, true, far, s * 100003 + i), to))); arms.full.push(seeds.map((s) => measure(r, fullTrace(r, rule, s * 100003 + i), to)));
      let met = -1; for (let k = 0; k <= to && met < 0; k++) { if (r.dir * (r.pl.off[r.puller].p[k].x - r.pl.off[r.puller].p[0].x) <= 1) continue; const js = r.pl.def.map((d, j) => ({ j, s: dist(d.p[k], r.pl.off[r.puller].p[k]) })).filter((x) => x.s < TOUCH && r.pl.off.every((o, q) => q === r.puller || dist(o.p[Math.min(k, o.p.length - 1)], r.pl.def[x.j].p[k]) >= x.s)).sort((a, b) => a.s - b.s); if (js.length) met = js[0].j; }
      same.push({ real: met, eng: hybrid(r, rule, false, false, to).target }); });
    const sets: [string, number[]][] = [["주된 값 (끝을 다른 블로커가 맡지 않은 런)", runs.map((_, i) => i).filter((i) => !runs[i].claimed)], ["모든 런", runs.map((_, i) => i)], ["주된 값 가운데 샷건", runs.map((_, i) => i).filter((i) => !runs[i].claimed && runs[i].shotgun)]], out: any = { rule_overrides: ruleOverrides(), n: runs.length, claimed: runs.filter((r) => r.claimed).length, sets: {} };
    console.log(`풀러와 끝이 있는 런 ${runs.length} (${new Set(runs.map((r) => r.pl.s.g)).size}경기). D5: 끝을 스냅 때 다른 블로커가 맡은 런 ${runs.filter((r) => r.claimed).length} (${pct(runs.filter((r) => r.claimed).length / runs.length)}%)`);
    for (const [name, ix] of sets) { const pick = (a: ArmName, js = ix) => js.map((i) => arms[a][i]), g = ix.map((i) => runs[i].pl.s.g), B = (f: (js: number[]) => number, lo = 0.025, hi = 0.975) => boot(g, (js) => f(js.map((j) => ix[j])), lo, hi), o: any = (out.sets[name] = { n: ix.length });
      console.log(`\n== ${name}: ${ix.length}런. 첫 접촉의 중앙값 ${f2(med(ix.map((i) => runs[i].pl.stop / 10)))}초. 실제의 풀러가 처음 만난 수비수가 있는 런 ${ix.filter((i) => same[i].real >= 0).length}, 그 가운데 끝 ${ix.filter((i) => same[i].real === runs[i].edge).length}, 엔진(부품)의 풀러가 같은 수비수를 맡음 ${ix.filter((i) => same[i].real >= 0 && same[i].real === same[i].eng).length}. 엔진의 풀러가 끝을 맡은 런 ${ix.filter((i) => same[i].eng === runs[i].edge).length}`);
      console.log("| 팔 | D1 F(1.2야드) " + TS.join(", ") + "초 | 첫 접촉까지 | F(0.9야드) | 첫 접촉까지 | D4 옆걸음 0.5, 1.0, 1.5초 | D6 볼캐리어가 끝의 1.2야드 안 " + TS.join(", ") + "초 (첫 접촉까지) | 볼캐리어와 끝의 거리 1.3, 1.5, 1.8초 |\n|---|---|---|---|---|---|---|---|");
      for (const a of ["real", "part", "car", "def", "full"] as ArmName[]) { const R = pick(a), end = (key: "t12" | "t09" | "car") => cum(R, key, [99])[0]; o[a] = { F12: cum(R, "t12"), F09: cum(R, "t09"), end12: end("t12"), end09: end("t09"), side: [0, 1, 2].map((i) => med(R.flat().map((x) => x.side[i]))), car: cum(R, "carAny"), carEnd: end("car"), gap: [0, 1, 2].map((i) => med(R.flat().map((x) => x.gap[i]))) };
        console.log(`| ${a} | ${o[a].F12.map(pct).join(" / ")} | ${pct(o[a].end12)} | ${o[a].F09.map(pct).join(" / ")} | ${pct(o[a].end09)} | ${o[a].side.map(f2).join(" / ")} | ${o[a].car.map(pct).join(" / ")} (${pct(o[a].carEnd)}) | ${o[a].gap.map(f2).join(" / ")} |`); }
      for (const a of ["part", "full"] as ArmName[]) { const dF = (js: number[]) => meanF(pick(a, js)) - meanF(pick("real", js)), dT = (js: number[]) => pairedTime(pick("real", js), pick(a, js)), v = [NEAR, ...BINS].map((b, k) => ({ b, d: pairedV(pick("real"), pick(a), k), ci: B((js) => med(pairedV(pick("real", js), pick(a, js), k))), real: med(pick("real").map((r) => r[0].v[k])), eng: med(pick(a).flat().map((x) => x.v[k])) }));
        const both = ix.filter((i) => Number.isFinite(arms.real[i][0].t12) && arms[a][i].some((x) => Number.isFinite(x.t12))).length, cF = B(dF, 0.0125, 0.9875), cT = B(dT, 0.0125, 0.9875); o[`${a}_gate`] = { dF: dF(ix), cF, dT: dT(ix), cT, both, v: v.map((x) => ({ bin: x.b, n: x.d.length, d: med(x.d), ci: x.ci, real: x.real, eng: x.eng })) };
        console.log(`${a}: (가) F의 평균의 차 ${(100 * dF(ix)).toFixed(1)}%p (97.5% ${cF.map((x) => (100 * x).toFixed(1)).join("~")}); (나) D2 ${dT(ix).toFixed(3)}초 (97.5% ${cT.map((x) => x.toFixed(3)).join("~")}, 둘 다 닿은 런 ${both})`);
        console.log(`   D3 엔진 − 실제 (야드/초): ${v.map((x) => `${x.b.join("~")}야드 ${med(x.d).toFixed(2)} (${x.ci.map(f2).join("~")}; 실제 ${f2(x.real)}, 엔진 ${f2(x.eng)}, 짝 ${x.d.length})`).join("; ")}`); } }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1));
  }
}
