// 실제 루트 재현 검증.
// 실제 궤적을 꺾은선으로 줄인 것(코치가 그린 선에 해당)만 시뮬레이터에 주고,
// 시뮬레이터가 뛴 궤적을 실제 궤적과 같은 시각끼리 비교한다.
// 템포 규칙을 맞출 때 쓰지 않은 절반(홀수 번째 루트)만 쓴다.
// 사용법: node src/replay.ts
import { writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_EFFORT } from "./sim.ts";
import { Path, type Effort } from "./kinematics.ts";
import { DEFAULT_RULE, effortFor } from "./tempo.ts";
import { explicitDelay, loadRealRoutes, mean, quantile, root, simPositions, type RealItem } from "./realroutes.ts";

const items = loadRealRoutes().filter((x) => x.heldOut);

/** 등속으로 선을 따라가는 단순 애니메이션 (비교 기준) */
function naive(item: RealItem, speed: number): Vec[] {
  const path = new Path(item.route.points);
  return item.real.map((_, i) => path.at(Math.min(i * 0.1 * speed, item.route.stopAtEnd ? path.length : Infinity)));
}
const posErr = (a: Vec[], b: Vec[]) => mean(a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));

interface Row { label: string; fixed: number; rule: number; ruleDelay: number; cross: number; along: number; naive: number; delayed: boolean }
const rows: Row[] = items.map((x) => {
  const eRule = effortFor(x.route, DEFAULT_RULE), d = explicitDelay(x);
  const eDelay: Effort = effortFor(x.route, DEFAULT_RULE, { delay: d });
  const sim = simPositions(x, eDelay);
  const realPath = new Path(x.real);
  const cross: number[] = [], along: number[] = [];
  sim.forEach((p, i) => {
    const s = realPath.project(p, 0, Infinity), on = realPath.at(s);
    cross.push(Math.hypot(p.x - on.x, p.y - on.y));
    along.push(s - realPath.cum[i]);
  });
  return { label: x.label, fixed: posErr(simPositions(x, DEFAULT_EFFORT), x.real), rule: posErr(simPositions(x, eRule), x.real),
    ruleDelay: posErr(sim, x.real), cross: mean(cross), along: mean(along), naive: posErr(naive(x, DEFAULT_EFFORT.cruiseSpeed), x.real), delayed: d > 0 };
});

const names = [...new Set(rows.map((r) => r.label))].sort();
console.log(`replayed ${rows.length} held-out real routes. errors in yards (same-time position error unless noted)`);
console.log("fixed = one effort for all routes (before); rule = tempo rule; rule+delay = tempo rule with late starts marked");
console.log("route      n  late%   fixed    rule  rule+delay (mean / p50 / p90)   shape  timing   constant-speed");
const f = (v: number, w = 6) => v.toFixed(2).padStart(w);
const summary: Record<string, unknown> = {};
for (const name of [...names, "ALL"]) {
  const rs = name === "ALL" ? rows : rows.filter((r) => r.label === name);
  const e = rs.map((r) => r.ruleDelay);
  const line = { n: rs.length, late_share: mean(rs.map((r) => +r.delayed)), fixed_pos_mean: mean(rs.map((r) => r.fixed)), rule_pos_mean: mean(rs.map((r) => r.rule)),
    rule_delay_pos_mean: mean(e), rule_delay_pos_p50: quantile(e, 0.5), rule_delay_pos_p90: quantile(e, 0.9),
    shape_mean: mean(rs.map((r) => r.cross)), timing_mean: mean(rs.map((r) => r.along)), constant_speed_pos_mean: mean(rs.map((r) => r.naive)) };
  console.log(`${name.padEnd(8)} ${String(line.n).padStart(4)}  ${(100 * line.late_share).toFixed(0).padStart(4)}  ${f(line.fixed_pos_mean)}  ${f(line.rule_pos_mean)}  ${f(line.rule_delay_pos_mean)} /${f(line.rule_delay_pos_p50)} /${f(line.rule_delay_pos_p90)}        ${f(line.shape_mean)}  ${(line.timing_mean >= 0 ? "+" : "") + line.timing_mean.toFixed(2)}   ${f(line.constant_speed_pos_mean)}`);
  summary[name] = Object.fromEntries(Object.entries(line).map(([k, v]) => [k, +(+v).toFixed(3)]));
}
writeFileSync(new URL("params/replay_validation.json", root), JSON.stringify({
  note: "실제 루트를 꺾은선(RDP 0.75야드)으로 줄여 시뮬레이터에 주고 실제 궤적과 비교한 결과. 템포 규칙을 맞출 때 쓰지 않은 절반만 썼다. 단위는 야드. shape와 timing은 rule+delay 기준.",
  fixed_effort: DEFAULT_EFFORT, rule: DEFAULT_RULE, by_route: summary }, null, 2) + "\n");
console.log("wrote params/replay_validation.json");
