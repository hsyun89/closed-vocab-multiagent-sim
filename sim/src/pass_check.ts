// 패스 플레이의 22명 검사 (연구 그래프의 N39, 2부). 실제 드롭백(2021 시즌, analysis/pass_plays.py가 뽑은 것)의 스냅 자리와
// 궤적에서 읽은 임무를 작전(Play)으로 적어 엔진에 넣고, 스냅부터 끝까지 돌린 결과를 같은 플레이의 실제와 견준다 (T1~T11).
// 사용법: node src/pass_check.ts [--seeds=4] [--order=break|random|deep] [--route-extra=5 | --route-to=arrive] [--out=저장소 밖의 파일]   맞추는 절반
//         node src/pass_check.ts --held                                                       남긴 절반 (N39에서 한 번 열었음)
//         node src/pass_check.ts --season=2017                                                 2017 시즌 (N40의 판정. 한 번만)
//         --qb=n39 | base | pOpen,readDwell,readNoise    QB 규칙을 바꿔 잰다 (N40의 후보. base는 결과의 표와 경기장만)
import { readFileSync, writeFileSync } from "node:fs";
import type { Play, RouteBreak, Task, Vec } from "./types.ts";
import type { PassPlayResult } from "./passplay.ts";
import { DEFAULT_ENGINE, ruleEngine, type Engine } from "./engine.ts";
import { opponentCodes } from "./defense.ts";
import { simulate } from "./sim.ts";
import { N39_PASS } from "./passengine.ts";
import { breakTime, DEFAULT_QB_RULE, qbArg, type DropKind } from "./qb.ts";
import { rng } from "./protection.ts";
import { rdp } from "./rdp.ts";
import { limits, localPath, mean, quantile, TYPICAL_ONSET } from "./realroutes.ts";
import { spearman } from "./aftercatch_fit.ts";

interface RealPlayer { id: number; pos: string; lined: string; role: string; path: [number, number][] } // path는 [다운필드, 오른쪽], 0.1초 간격
export interface Dropback { g: number; p: number; res: "C" | "I" | "IN" | "S"; yards: number; /** 잡은 선수가 플레이가 끝날 때 있던 자리 (N43. 엔진과 같은 셈). 없으면 공식 기록 yards를 쓴다 */ gain?: number | null; pa: number; cov: string; type: string; arrive?: number | null; target?: number | null; air?: number | null; to_goal: number; left: number; right: number; throw: number; qb: RealPlayer; offense: RealPlayer[]; defense: RealPlayer[] }
export type ReadOrder = "break" | "random" | "deep";
export type Group = "qb" | "route" | "block" | "rush" | "man" | "zone";
const GROUPS: Group[] = ["qb", "route", "block", "rush", "man", "zone"];

export interface PassCase {
  real: Dropback; offense: Play; defense: Play; ballX: number; goalY: number;
  /** 선수마다의 무리와 실제 궤적 (필드 좌표. 스크리미지 라인이 LOS) */
  who: Map<string, { group: Group; path: Vec[] }>;
  routes: { slot: string; back: boolean; breakAt: number; depth: number }[];
}

export const LOS = 50; // 필드 좌표에서 스크리미지 라인을 두는 자리. 골라인은 goalY로 따로 준다
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
/** 엔진의 포지션 표에 없는 표시를 가까운 포지션으로 옮긴다 (가정). */
const DEF_POSITION: Record<string, string> = { DB: "CB", LB: "ILB", S: "FS", RB: "CB", G: "DT" };
const ROUTE_POSITIONS = new Set(["WR", "TE", "RB", "FB"]);
const BLOCK_POSITIONS = new Set(["WR", "TE", "RB", "FB", "C", "G", "T"]);

/** 엔진의 어휘로 적을 수 있는 드롭백인가. */
export function inVocabulary(d: Dropback): boolean {
  if (d.pa) return false;
  if (d.type === "Zone") return (d.cov === "Cover-2" || d.cov === "Cover-3") && d.defense.filter((p) => p.role === "Coverage").length === 7;
  return d.type === "Man" && (d.cov === "Cover-0" || d.cov === "Cover-1" || d.cov === "2-Man");
}

/** 실제 궤적(스냅부터 던질 때까지)을 코치가 그렸을 꺾은선으로 (realroutes.ts와 같은 법). 던진 뒤의 움직임은 공을 보고 달린 것이라 쓰지 않는다. */
function readRoute(path: Vec[], outSign: number): { breaks: RouteBreak[]; delay: number; depth: number } {
  const speed = path.map((q, i) => (i === 0 ? dist(path[1], q) : dist(q, path[i - 1])) / 0.1), last = path.length - 1;
  const pts = rdp(path, 0.75).map((i) => path[i]), breaks: RouteBreak[] = [];
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y, length = Math.hypot(dx, dy);
    if (length > 1e-6) breaks.push({ directionDeg: (Math.atan2(dx * outSign, dy) * 180) / Math.PI, length });
  }
  if (breaks.length === 0) breaks.push({ directionDeg: 0, length: 0.5 });
  if ((speed[last] + speed[last - 1]) / 2 < 2) breaks[breaks.length - 1].settle = true; else delete breaks[breaks.length - 1].length;
  const on = speed.findIndex((s) => s >= 1.5), onset = (on < 0 ? path.length : on) * 0.1;
  return { breaks, delay: onset >= 1 ? Math.round((onset - TYPICAL_ONSET) / 0.25) * 0.25 : 0, depth: Math.max(...path.map((q) => q.y - path[0].y)) };
}

/** 한 명씩 맡는 짝짓기 가운데 거리의 합이 가장 작은 것. 돌려주는 값은 행마다의 열 (행이 더 많으면 남는 행은 -1). */
export function matchPairs(cost: number[][]): number[] {
  const rows = cost.length, cols = cost[0]?.length ?? 0, need = Math.min(rows, cols), memo = new Map<number, { c: number; pick: number[] }>();
  const go = (r: number, used: number, made: number): { c: number; pick: number[] } => {
    if (r === rows) return { c: made === need ? 0 : Infinity, pick: [] };
    const key = r * 2 ** cols + used, hit = memo.get(key);
    if (hit) return hit;
    const skip = go(r + 1, used, made);
    let best = { c: skip.c, pick: [-1, ...skip.pick] };
    for (let k = 0; k < cols; k++) if (!(used & (1 << k))) { const n = go(r + 1, used | (1 << k), made + 1); if (n.c + cost[r][k] < best.c) best = { c: n.c + cost[r][k], pick: [k, ...n.pick] }; }
    memo.set(key, best);
    return best;
  };
  return go(0, 0, 0).pick;
}

/** 루트를 읽는 끝: 던진 뒤 몇 프레임까지 볼지 (0이 N39의 정의), 또는 "arrive"면 공이 도착할 때까지 (색과 도착의 이벤트가 없는 패스는 1초 뒤까지. N42의 자) */
export type RouteEnd = number | "arrive";
export const routeArg = (s: string | undefined): RouteEnd => (s === "arrive" ? s : +(s ?? 0));
export function buildCase(d: Dropback, routeExtra: RouteEnd = 0): PassCase {
  const ballX = -d.left, setup = { ballX, losY: LOS }, field = (p: RealPlayer): Vec[] => p.path.map(([down, right]) => ({ x: ballX + right, y: LOS + down }));
  const who: PassCase["who"] = new Map(), T = d.throw;
  const players = (list: { slot: string; position: string; path: Vec[] }[]) => list.map((p) => ({ slot: p.slot, position: p.position, align: { anchor: "ball" as const, dx: p.path[0].x - ballX, dy: p.path[0].y - LOS } }));
  // 공격
  const qbPath = field(d.qb), start = LOS - qbPath[0].y, deepest = LOS - Math.min(...qbPath.slice(0, T + 1).map((q) => q.y));
  const drops = Object.entries(DEFAULT_QB_RULE.dropDepth[start >= DEFAULT_QB_RULE.shotgunMinDepth ? "shotgun" : "underCenter"]) as [DropKind, number][];
  const drop = drops.sort((a, b) => Math.abs(a[1] - deepest) - Math.abs(b[1] - deepest))[0][0];
  who.set("QB", { group: "qb", path: qbPath });
  const off = d.offense.map((p, i) => { const runs = p.role === "Pass Route", ok = runs ? ROUTE_POSITIONS : BLOCK_POSITIONS; return { slot: `O${i + 1}`, position: ok.has(p.pos) ? p.pos : "TE", runs, path: field(p) }; });
  const tasks: { slot: string; task: Task }[] = [], routes: PassCase["routes"] = [];
  for (const p of off) {
    who.set(p.slot, { group: p.runs ? "route" : "block", path: p.path });
    if (!p.runs) { tasks.push({ slot: p.slot, task: { kind: "block", scheme: "pass_pro_man" } }); continue; }
    const r = readRoute(p.path.slice(0, 1 + (routeExtra === "arrive" ? d.arrive ?? T + 10 : T + routeExtra)), p.path[0].x >= ballX ? 1 : -1);
    tasks.push({ slot: p.slot, task: { kind: "route", depthReference: "alignment", shape: { stem: { depth: 0 }, breaks: r.breaks }, ...(r.delay ? { delay: r.delay } : {}) } });
    routes.push({ slot: p.slot, back: p.position === "RB" || p.position === "FB", breakAt: Infinity, depth: r.depth });
  }
  const id = `${d.g}-${d.p}`;
  const offense: Play = { id: `o${id}`, name: "실제 드롭백에서 읽은 공격", side: "offense", formation: { players: [{ slot: "QB", position: "QB", align: { anchor: "ball", dx: qbPath[0].x - ballX, dy: qbPath[0].y - LOS } }, ...players(off)] }, assignments: [{ slot: "QB", task: { kind: "pass", drop, progression: routes.map((r) => r.slot) } }, ...tasks] };
  // 읽기의 순서에 쓰는 꺾는 시각: 그린 루트를 엔진이 뛴 궤적에서 (QB는 자기 작전의 루트를 안다)
  for (const p of simulate(offense, { setup, duration: 6, limits }).players) { const r = routes.find((q) => q.slot === p.slot); if (r) r.breakAt = breakTime(p.frames.map((f) => f.pos)) ?? Infinity; }
  // 수비
  const def = d.defense.map((p, i) => ({ slot: `D${i + 1}`, position: DEF_POSITION[p.pos] ?? p.pos, rush: p.role === "Pass Rush", path: field(p) }));
  const cover = def.filter((p) => !p.rush), K = Math.min(20, T), byDepth = [...cover].sort((a, b) => b.path[K].y - a.path[K].y), leftToRight = (v: typeof cover) => [...v].sort((a, b) => a.path[K].x - b.path[K].x);
  const zone = new Map<string, [string, string]>(), man = new Map<string, string>();
  const give = (ps: typeof cover, coverage: string, names: string[]) => leftToRight(ps).forEach((p, i) => zone.set(p.slot, [coverage, names[i]]));
  if (d.type === "Zone") {
    const two = d.cov === "Cover-2", n = two ? 2 : 3;
    give(byDepth.slice(0, n), two ? "cover2" : "cover3", two ? ["deep_half_left", "deep_half_right"] : ["deep_third_left", "deep_third_middle", "deep_third_right"]);
    give(byDepth.slice(n), two ? "cover2" : "cover3", two ? ["flat_left", "hook_left", "hook_middle", "hook_right", "flat_right"] : ["curl_flat_left", "hook_left", "hook_right", "curl_flat_right"]);
  } else {
    const n = d.cov === "Cover-1" ? 1 : d.cov === "2-Man" ? 2 : 0;
    if (n === 1) give(byDepth.slice(0, 1), "cover3", ["deep_third_middle"]);
    if (n === 2) give(byDepth.slice(0, 2), "cover2", ["deep_half_left", "deep_half_right"]);
    const rest = byDepth.slice(n), runners = off.filter((p) => p.runs), codes = opponentCodes(offense, new Map([["QB", qbPath[0]], ...off.map((p) => [p.slot, p.path[0]] as const)]), setup), codeOf = new Map([...codes].map(([c, s]) => [s, c]));
    const pick = matchPairs(rest.map((q) => runners.map((r) => mean(q.path.slice(0, T + 1).map((a, i) => dist(a, r.path[i]))))));
    rest.forEach((q, i) => (pick[i] >= 0 ? man.set(q.slot, codeOf.get(runners[pick[i]].slot)!) : zone.set(q.slot, ["cover2", "hook_middle"])));
  }
  const dt = def.map((p) => {
    const z = zone.get(p.slot), m = man.get(p.slot);
    who.set(p.slot, { group: p.rush ? "rush" : m ? "man" : "zone", path: p.path });
    return { slot: p.slot, task: (p.rush ? { kind: "rush" } : m ? { kind: "cover_man", target: m } : { kind: "cover_zone", coverage: z![0], zone: z![1] }) as Task };
  });
  return { real: d, offense, defense: { id: `d${id}`, name: `${d.type} ${d.cov}`, side: "defense", formation: { players: players(def) }, assignments: dt }, ballX, goalY: LOS + d.to_goal, who, routes };
}

/** 읽기의 순서 (자료에 없다). break: 꺾는 시각이 이른 루트부터 꺾지 않는 루트, 백은 끝. deep: 깊은 루트부터. random: 시드마다 무작위. */
export function readOrder(c: PassCase, order: ReadOrder, seed: number): string[] {
  const r = [...c.routes];
  if (order === "deep") r.sort((a, b) => b.depth - a.depth);
  else if (order === "break") r.sort((a, b) => +a.back - +b.back || (a.breakAt === b.breakAt ? b.depth - a.depth : a.breakAt - b.breakAt));
  else { const u = rng((seed ^ 0x2545f491) >>> 0); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(u() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } }
  return r.map((x) => x.slot);
}

export interface PlayRow { sack: boolean; result: "C" | "I" | "IN" | "S"; yards: number; endFrame: number; pressured: boolean; open: { d: number; zone: boolean }[]; sepArrival?: number; prob?: number; reason?: string; air?: number }
/** 던지는(색이 나는) 순간까지의 궤적으로 재는 것. 실제와 엔진에 같은 함수를 쓴다. */
function common(path: (slot: string) => Vec[], c: PassCase, end: number): Pick<PlayRow, "pressured" | "open"> {
  const of = (...g: Group[]) => [...c.who].filter(([, w]) => g.includes(w.group)).map(([s]) => path(s)), qb = path("QB"), cover = of("man", "zone");
  let pressured = false;
  for (const r of of("rush")) for (let i = 0; i <= end && !pressured; i++) pressured = dist(r[i], qb[i]) < 2;
  return { pressured, open: of("route").map((r) => ({ d: Math.min(...cover.map((q) => dist(q[end], r[end]))), zone: c.real.type === "Zone" })) };
}
const realRow = (c: PassCase): PlayRow => {
  const d = c.real;
  return { sack: d.res === "S", result: d.res, yards: d.res === "C" ? d.gain ?? d.yards : d.res === "S" ? d.yards : 0, endFrame: d.throw, ...common((s) => c.who.get(s)!.path, c, d.throw) };
};
export function simRow(c: PassCase, r: PassPlayResult): PlayRow & { path: (slot: string) => Vec[] } {
  const all = new Map([...r.players, ...r.defenders, ...r.rushers].map((p) => [p.slot, p.frames.map((f) => f.pos)])), path = (s: string) => all.get(s)!;
  if (r.sack) { const end = Math.round(r.sack.t / 0.1); return { sack: true, result: "S", yards: path("QB")[end].y - LOS, endFrame: end, ...common(path, c, end), path }; }
  // 6초(엔진이 도는 시간) 안에 던지지도 색이 나지도 않은 플레이는 6초에 버린 공으로 센다 (몇 번인지 함께 낸다)
  if (!r.pass) { const end = path("QB").length - 1; return { sack: false, result: "I", yards: 0, endFrame: end, reason: "never", ...common(path, c, end), path }; }
  const p = r.pass, end = Math.round(p.throwTime / 0.1);
  return { sack: false, result: p.result === "complete" ? "C" : p.result === "intercepted" ? "IN" : "I", yards: r.afterCatch?.gain ?? 0, endFrame: end, ...common(path, c, end), sepArrival: p.separationAtArrival, prob: p.completionProbability, reason: p.reason, air: p.aim.y - LOS, path };
}

const Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], share = <T>(v: T[], f: (x: T) => boolean) => v.filter(f).length / v.length, qs = (v: number[], p: number[]) => p.map((q) => quantile(v, q));
function summary(rows: PlayRow[]) {
  const att = rows.filter((r) => !r.sack), done = rows.filter((r) => r.result === "C").map((r) => r.yards), open = att.flatMap((r) => r.open);
  return { n: rows.length, completion: share(att, (r) => r.result === "C"), sack: share(rows, (r) => r.sack), interception: share(att, (r) => r.result === "IN"), yards: mean(rows.map((r) => r.yards)), gainQ: qs(done, Q5), gainMean: mean(done), twenty: share(rows, (r) => r.yards >= 20),
    throwQ: qs(att.map((r) => r.endFrame / 10), Q5), pressure: share(rows, (r) => r.pressured), openQ: qs(open.map((o) => o.d), [0.25, 0.5, 0.75]) };
}
type Summary = ReturnType<typeof summary>;

export type Run = ReturnType<typeof check>;
export function check(cases: PassCase[], seeds: number[], order: ReadOrder = "break", engine: Engine = DEFAULT_ENGINE) {
  const err = Object.fromEntries(GROUPS.map((g) => [g, { sim: 0, still: 0, n: 0 }])) as Record<Group, { sim: number; still: number; n: number }>;
  const real = cases.map(realRow);
  const sim = cases.map((c, i) => seeds.map((sd) => {
    const seed = (sd * 100003 + i) >>> 0, offense = { ...c.offense, assignments: c.offense.assignments.map((a) => (a.task.kind === "pass" ? { ...a, task: { ...a.task, progression: readOrder(c, order, seed) } } : a)) };
    const { path, ...row } = simRow(c, engine.passPlay(offense, c.defense, { setup: { ballX: c.ballX, losY: LOS }, limits, goalY: c.goalY }, seed)), end = Math.min(row.endFrame, c.real.throw);
    for (const [slot, w] of c.who) { const p = path(slot), e = err[w.group]; for (let k = 1; k <= end; k++) { e.sim += dist(p[k], w.path[k]); e.still += dist(w.path[0], w.path[k]); e.n++; } }
    return row;
  }));
  return { real, sim, err, order, seeds: seeds.length };
}
export function judge(run: Run) {
  const R = summary(run.real), S = summary(run.sim.flat()), within = (a: number[], b: number[], tol: number) => a.every((x, i) => Math.abs(x - b[i]) <= tol + 1e-9);
  const ratio = Object.fromEntries(GROUPS.map((g) => [g, run.err[g].sim / run.err[g].still])) as Record<Group, number>, rank = spearman(run.real.map((r) => r.yards), run.sim.map((rs) => mean(rs.map((r) => r.yards))));
  const pass = { T1: Math.abs(S.completion - R.completion) <= 0.03, T2: Math.abs(S.sack - R.sack) <= 0.02, T3: Math.abs(S.interception - R.interception) <= 0.01, T4: Math.abs(S.yards - R.yards) <= 0.5, T5: within(S.gainQ, R.gainQ, 1.5), T6: Math.abs(S.twenty - R.twenty) <= 0.02, T7: within(S.throwQ, R.throwQ, 0.3), T8: Math.abs(S.pressure - R.pressure) <= 0.05, T9: within(S.openQ, R.openQ, 0.5), T10: GROUPS.every((g) => ratio[g] <= 0.75), T11: rank >= 0.1 };
  return { real: R, sim: S, ratio, rank, pass };
}

const pct = (x: number) => (100 * x).toFixed(1), f2 = (v: number[]) => v.map((x) => x.toFixed(2)).join(" / ");
function print(name: string, run: Run, cases: PassCase[]) {
  const j = judge(run), { real: R, sim: S } = j, line = (t: keyof typeof j.pass, what: string, a: string, b: string) => console.log(`${t.padEnd(4)}${j.pass[t] ? "통과" : "실패"}  ${what}: 실제 ${a}  엔진 ${b}`);
  console.log(`\n== ${name}: 드롭백 ${R.n}, 시드 ${run.seeds}, 읽기의 순서 ${run.order} ==`);
  line("T1", "성공률 %", pct(R.completion), pct(S.completion)); line("T2", "색 %", pct(R.sack), pct(S.sack)); line("T3", "인터셉트 %", pct(R.interception), pct(S.interception)); line("T4", "드롭백마다의 야드", R.yards.toFixed(2), S.yards.toFixed(2));
  line("T5", "성공한 패스의 야드", f2(R.gainQ), f2(S.gainQ)); line("T6", "20야드 이상 %", pct(R.twenty), pct(S.twenty)); line("T7", "던지는 시각", f2(R.throwQ), f2(S.throwQ)); line("T8", "압박 %", pct(R.pressure), pct(S.pressure)); line("T9", "던질 때의 거리", f2(R.openQ), f2(S.openQ));
  console.log(`T10 ${j.pass.T10 ? "통과" : "실패"}  자리의 오차 / 서 있기 기준선: ${GROUPS.map((g) => `${g} ${(run.err[g].sim / run.err[g].n).toFixed(2)}/${(run.err[g].still / run.err[g].n).toFixed(2)}=${j.ratio[g].toFixed(2)}`).join("  ")}`);
  console.log(`T11 ${j.pass.T11 ? "통과" : "실패"}  야드의 순위 상관 ${j.rank.toFixed(3)}   통과 ${Object.values(j.pass).filter(Boolean).length}/11`);
  const flat = run.sim.flat(), thrown = flat.filter((r) => !r.sack), stats = JSON.parse(readFileSync(localPath("params/ball_reaction_stats.json"), "utf8")), ref = stats.result_by_separation_at_arrival as { from: number; to: number; n: number; completion: number }[], N = ref.reduce((s, b) => s + b.n, 0);
  console.log(`  던진 까닭 ${["open", "last_read", "pressure", "never"].map((k) => `${k} ${pct(share(thrown, (r) => r.reason === k))}%`).join(", ")}   표의 성공 확률의 평균 ${pct(mean(thrown.map((r) => r.prob ?? 0)))}%, 2018 시즌의 실제 도착 거리로는 ${pct(ref.reduce((s, b) => s + b.n * b.completion, 0) / N)}%`);
  console.log(`  도착 때의 거리의 분포 (구간의 아래: 2018 실제 / 엔진 %) ${ref.map((b) => `${b.from}: ${pct(b.n / N)}/${pct(share(thrown, (r) => r.sepArrival! >= b.from && r.sepArrival! < b.to))}`).join("  ")}`);
  const press = (rows: PlayRow[], p: boolean) => pct(share(rows.filter((r) => !r.sack && r.pressured === p), (r) => r.result === "C"));
  console.log(`  압박을 받은 패스의 성공률 실제 ${press(run.real, true)} 엔진 ${press(flat, true)}, 아닌 것 실제 ${press(run.real, false)} 엔진 ${press(flat, false)}`);
  console.log(`  던진 곳의 깊이 (엔진) ${f2(qs(thrown.filter((r) => r.air !== undefined).map((r) => r.air!), Q5))}   성공한 패스의 평균 야드 실제 ${R.gainMean.toFixed(2)} 엔진 ${S.gainMean.toFixed(2)}`);
  for (const [k, f] of [["Zone Cover-3", (c) => c.real.cov === "Cover-3"], ["Zone Cover-2", (c) => c.real.cov === "Cover-2"], ["Man Cover-1", (c) => c.real.cov === "Cover-1"], ["Man Cover-0", (c) => c.real.cov === "Cover-0"], ["2-Man", (c) => c.real.cov === "2-Man"], ["지역 모두", (c) => c.real.type === "Zone"], ["대인 모두", (c) => c.real.type === "Man"]] as [string, (c: PassCase) => boolean][]) {
    const idx = cases.map((c, i) => (f(c) ? i : -1)).filter((i) => i >= 0), a: Summary = summary(idx.map((i) => run.real[i])), b = summary(idx.flatMap((i) => run.sim[i]));
    console.log(`  ${k} (${a.n}): 성공률 ${pct(a.completion)}/${pct(b.completion)}  야드 ${a.yards.toFixed(2)}/${b.yards.toFixed(2)}  던지는 시각의 중앙값 ${a.throwQ[2]}/${b.throwQ[2]}  색 ${pct(a.sack)}/${pct(b.sack)}  거리 ${f2(a.openQ)} | ${f2(b.openQ)}`);
  }
}

/** file을 주면 그 자료 모두를 쓴다 (남긴 절반이 없다). */
export function loadDropbacks(routeExtra: RouteEnd = 0, file = "data/derived/pass_dropbacks.json"): { cases: PassCase[]; held: boolean[]; total: number[] } {
  const raw: Dropback[] = JSON.parse(readFileSync(localPath(file), "utf8")), games = [...new Set(raw.map((d) => d.g))].sort((a, b) => a - b), held = new Set(games.filter((_, i) => i % 2 === 1));
  const use = raw.filter(inVocabulary);
  return { cases: use.map((d) => buildCase(d, routeExtra)), held: use.map((d) => held.has(d.g)), total: [raw.filter((d) => !held.has(d.g)).length, raw.filter((d) => held.has(d.g)).length] };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/pass_check.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), wantHeld = process.argv.includes("--held"), t0 = Date.now();
  const season = arg("season"), all = loadDropbacks(routeArg(arg("route-to") ?? arg("route-extra")), season || arg("file") ? arg("file") ?? `data/derived/pass_dropbacks_${season}.json` : undefined), step = +(arg("step") ?? 1), qb = arg("qb"), whole = season !== undefined, cases = all.cases.filter((_, i) => whole || all.held[i] === wantHeld).filter((_, i) => i % step === 0), seeds = Array.from({ length: +(arg("seeds") ?? 4) }, (_, i) => i + 1);
  console.log(`어휘가 덮는 드롭백: ${cases.length}/${whole ? all.total[0] + all.total[1] : all.total[+wantHeld]}`);
  const rule = qbArg(), engine = rule ? ruleEngine({ ...N39_PASS, qbRule: rule }) : process.argv.includes("--pass-n39") ? ruleEngine(N39_PASS) : DEFAULT_ENGINE; // --qb는 N40의 후보 (N45까지의 엔진 위에), --pass-n39는 N45까지의 기본값
  const run = check(cases, seeds, (arg("order") ?? "break") as ReadOrder, engine);
  print(`${whole ? `${season} 시즌` : wantHeld ? "남긴 절반" : "맞추는 절반"}${qb ? `, QB ${qb}` : ""}`, run, cases);
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ real: run.real, sim: run.sim, err: run.err, plays: cases.map((c) => ({ g: c.real.g, p: c.real.p, cov: c.real.cov, type: c.real.type })) }));
  console.log(`${((Date.now() - t0) / 1000).toFixed(0)}초`);
}
