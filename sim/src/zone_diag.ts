// 지역 수비의 10야드 너머가 왜 자주 열리는지를 셋으로 나누어 잰다 (N41의 진단). 리시버와 QB는 실제 궤적 그대로, 수비수만 규칙으로.
//   던질 때: 스냅의 실제 자리에서 지역 수비의 규칙으로 던질 때까지. 모든 리시버와 가장 가까운 커버리지 수비수의 거리.
//   공이 뜬 뒤: 던질 때의 실제 자리와 속도에서 공에 반응하는 규칙으로 도착까지. 타깃과 가장 가까운 수비수의 거리.
//   잡은 뒤: 도착 때의 실제 자리와 속도에서 끝까지. 잡은 뒤의 야드. 2018 시즌에는 수비 라인이 없어 짧은 패스에서 엔진이 더 나간다 (2017 시즌으로 본다).
// 사용법: node src/zone_diag.ts [--data=pass_dropbacks_2018_fit] [--fit21] [--rule='{"matchWeight":0.6}'] [--type=Zone|Man]
import { DEFAULT_AFTER_CATCH, simulateAfterCatch } from "./aftercatch.ts";
import { breakOnBall } from "./ballreact.ts";
import { loadDropbacks, LOS, type PassCase } from "./pass_check.ts";
import { rng } from "./protection.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
import type { Task, Vec } from "./types.ts";
import { DEFAULT_ZONE_RULE, playZoneTeam, ZONE_ROLES, type ZoneRule } from "./zone.ts";

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const BINS: [string, number, number][] = [["0~10", 0, 10], ["10~20", 10, 20], ["20~", 20, 99]];
export interface Seen { depth: number; real: number; sim: number; behind: boolean }
/** 던질 때까지 지역 수비수를 규칙으로 움직인다. 리시버마다의 거리와 수비수마다의 자리의 오차. */
export function atThrow(c: PassCase, rule: ZoneRule): { seen: Seen[]; err: number[]; bias: { deep: boolean; dy: number }[] } {
  const z = zoneScene(c), T = c.real.throw, sim = playZoneTeam(z.recs, z.defs, z.origin, rule);
  const near = (d: Vec[], r: Vec) => d.reduce((m, q) => (dist(q, r) < dist(m, r) ? q : m));
  return { err: sim.map((s, i) => mean(s.slice(1).map((p, k) => dist(p, z.defs[i].path[k + 1])))), bias: sim.map((s, i) => ({ deep: z.defs[i].role.deep, dy: s[T].y - z.defs[i].path[T].y })),
    seen: z.recs.map((r) => { const s = near(sim.map((p) => p[T]), r[T]); return { depth: r[T].y - LOS, real: dist(near(z.defs.map((d) => d.path[T]), r[T]), r[T]), sim: dist(s, r[T]), behind: s.y < r[T].y }; }) };
}
/** 던질 때까지의 실제 리시버의 궤적과, 지역 수비수마다의 스냅 자리, 구역, 실제 궤적. */
export function zoneScene(c: PassCase) {
  const T = c.real.throw, recs = c.routes.map((r) => c.who.get(r.slot)!.path.slice(0, T + 1)), pos = new Map(c.defense.formation.players.map((p) => [p.slot, p.position]));
  const defs = c.defense.assignments.flatMap((a) => { const t = a.task as Task; if (t.kind !== "cover_zone") return []; const path = c.who.get(a.slot)!.path; return [{ start: path[0], role: ZONE_ROLES[t.coverage][t.zone], lim: limits[POSITION_GROUP[pos.get(a.slot)!]], path: path.slice(0, T + 1) }]; });
  return { recs, defs, origin: { x: c.ballX, y: LOS } };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/zone_diag.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), type = arg("type") ?? "Zone", file = arg("data") ?? "pass_dropbacks_2018_fit";
  if (file.includes("held")) throw new Error("남긴 절반은 pass_judge.ts로만 연다");
  const all = loadDropbacks(0, `data/derived/${file}.json`), cases = all.cases.filter((c, i) => c.real.type === type && (!process.argv.includes("--fit21") || !all.held[i])), rule = { ...DEFAULT_ZONE_RULE, ...JSON.parse(arg("rule") ?? "{}") };
  const q = (v: number[]) => [0.25, 0.5, 0.75].map((p) => quantile(v, p).toFixed(2)).join(" / ");
  console.log(`${file}, ${type} ${cases.length}개`);
  if (type === "Zone") {
    const r = cases.map((c) => atThrow(c, rule)), seen = r.flatMap((x) => x.seen);
    console.log(`던질 때: 자리의 오차 평균 ${mean(r.flatMap((x) => x.err)).toFixed(2)}, 깊이의 치우침 (엔진 − 실제) 딥 ${mean(r.flatMap((x) => x.bias.filter((b) => b.deep).map((b) => b.dy))).toFixed(2)}, 언더니스 ${mean(r.flatMap((x) => x.bias.filter((b) => !b.deep).map((b) => b.dy))).toFixed(2)}`);
    for (const [n, a, b] of BINS) { const v = seen.filter((s) => s.depth >= a && s.depth < b); console.log(`  리시버의 깊이 ${n} (${v.length}): 거리 실제 ${q(v.map((s) => s.real))}  엔진 ${q(v.map((s) => s.sim))}  3야드 넘게 열린 몫 ${(100 * mean(v.map((s) => +(s.real > 3)))).toFixed(0)} / ${(100 * mean(v.map((s) => +(s.sim > 3)))).toFixed(0)}%`); }
  }
  const flight: { depth: number; real: number; sim: number }[] = [], after: { depth: number; real: number; sim: number; near: number }[] = [];
  cases.forEach((c, i) => {
    const d = c.real, T = d.throw, A = d.arrive; if (A == null || d.target == null || A <= T) return;
    const slot = c.offense.formation.players.find((p, k) => k > 0 && d.offense[k - 1].id === d.target)!.slot, tgt = c.who.get(slot)!.path, pos = new Map([...c.defense.formation.players, ...c.offense.formation.players].map((p) => [p.slot, p.position]));
    if (!tgt[A]) return;
    const cover = [...c.who].filter(([, w]) => w.group === "zone" || w.group === "man"), vel = (p: Vec[], k: number) => ({ x: (p[k].x - p[k - 1].x) / 0.1, y: (p[k].y - p[k - 1].y) / 0.1 }), depth = tgt[A].y - LOS;
    flight.push({ depth, real: Math.min(...cover.map(([, w]) => dist(w.path[A], tgt[A]))), sim: Math.min(...cover.map(([s, w]) => dist(breakOnBall(w.path[T], vel(w.path, T), tgt[A], A - T, limits[POSITION_GROUP[pos.get(s)!]]).at(-1)!, tgt[A]))) });
    if (d.res !== "C") return;
    const body = (s: string, p: Vec[]) => ({ pos: { x: p[A].x, y: p[A].y - LOS }, vel: vel(p, A), lim: limits[POSITION_GROUP[pos.get(s)!]] });
    const chase = [...c.who].filter(([, w]) => w.group === "zone" || w.group === "man" || (w.group === "rush" && dist(w.path[0], w.path[A]) > 0)); // 2018 시즌의 채운 라인(제자리)은 뺀다
    const mates = [...c.who].filter(([s, w]) => w.group === "route" && s !== slot), sims = [1, 2, 3, 4].map((sd) => simulateAfterCatch({ carrier: body(slot, tgt), mates: mates.map(([s, w]) => body(s, w.path)), defenders: chase.map(([s, w]) => { const g = POSITION_GROUP[pos.get(s)!]; return { ...body(s, w.path), cls: g === "DL" || g === "EDGE" ? "front" as const : g === "LB" ? "lb" as const : "back" as const }; }), xMin: 0, xMax: 160 / 3, goalY: c.goalY - LOS }, DEFAULT_AFTER_CATCH, rng(sd * 100003 + i)).yards);
    after.push({ depth, real: d.yards - depth, sim: mean(sims), near: flight.at(-1)!.real });
  });
  for (const [n, a, b] of [["라인 뒤", -20, 0] as [string, number, number], ...BINS]) {
    const f = flight.filter((s) => s.depth >= a && s.depth < b), g = after.filter((s) => s.depth >= a && s.depth < b);
    if (f.length > 20) console.log(`  도착점의 깊이 ${n}: 공이 뜬 뒤 (${f.length}) 도착 때의 거리 실제 ${q(f.map((s) => s.real))}  엔진 ${q(f.map((s) => s.sim))}   잡은 뒤 (${g.length}) 평균 실제 ${mean(g.map((s) => s.real)).toFixed(2)}  엔진 ${mean(g.map((s) => s.sim)).toFixed(2)}`);
  }
}
