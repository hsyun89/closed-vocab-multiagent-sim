// 실제 루트 재현 검증.
// 실제 궤적을 꺾은선으로 줄인 것(코치가 그린 선에 해당)만 시뮬레이터에 주고,
// 시뮬레이터가 뛴 궤적을 실제 궤적과 같은 시각끼리 비교한다.
// 사용법: node src/replay.ts [../data/derived/routes_sample.json]
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_EFFORT, followPath, loadLimits } from "./sim.ts";
import { Path, type Effort } from "./kinematics.ts";
import { rdp } from "./rdp.ts";

interface RealRoute { route: string; group: string; pts: [number, number][]; speed: number[] }
const root = new URL("../../", import.meta.url);
const file = process.argv[2] ?? new URL("data/derived/routes_sample.json", root);
const routes: RealRoute[] = JSON.parse(readFileSync(file, "utf8"));
const limits = loadLimits(new URL("params/l0_kinematics.json", root).pathname.replace(/^\/(\w:)/, "$1"));
const EPS = 0.75, STOP_SPEED = 2.0, EXTEND = 15;

function drawnLine(real: Vec[], finalSpeed: number) {
  const idx = rdp(real, EPS);
  const points = idx.map((i) => ({ ...real[i] }));
  const stopAtEnd = finalSpeed < STOP_SPEED;
  if (!stopAtEnd && points.length >= 2) {
    // 계속 달리는 루트는 마지막 방향으로 선을 늘려 둔다 (관측이 끝난 뒤에도 달리므로)
    const a = points[points.length - 2], b = points[points.length - 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    points[points.length - 1] = { x: b.x + ((b.x - a.x) / L) * EXTEND, y: b.y + ((b.y - a.y) / L) * EXTEND };
  }
  return { route: { points, stopAtEnd }, vertices: idx.length };
}

/** 등속으로 선을 따라가는 단순 애니메이션 (비교 기준) */
function naive(points: Vec[], stopAtEnd: boolean, speed: number, n: number): Vec[] {
  const path = new Path(points);
  return Array.from({ length: n }, (_, i) => path.at(Math.min(i * 0.1 * speed, stopAtEnd ? path.length : Infinity)));
}

const q = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

interface Row { route: string; err: number; endErr: number; cross: number; along: number; naiveErr: number; vertices: number }
function evaluate(effort: Effort): Row[] {
  const rows: Row[] = [];
  for (const r of routes) {
    const real = r.pts.map(([depth, out]) => ({ x: out, y: depth }));
    const { route, vertices } = drawnLine(real, r.speed[r.speed.length - 1]);
    if (route.points.length < 2 || new Path(route.points).length < 1) continue;
    const sim = followPath(route, limits[r.group], effort, (real.length - 1) * 0.1).map((f) => f.pos);
    const nv = naive(route.points, route.stopAtEnd, effort.cruiseSpeed, real.length);
    const realPath = new Path(real);
    const errs: number[] = [], nerrs: number[] = [], cross: number[] = [], along: number[] = [];
    let realS = 0;
    for (let i = 0; i < real.length; i++) {
      errs.push(Math.hypot(sim[i].x - real[i].x, sim[i].y - real[i].y));
      nerrs.push(Math.hypot(nv[i].x - real[i].x, nv[i].y - real[i].y));
      const s = realPath.project(sim[i], 0, Infinity), on = realPath.at(s);
      cross.push(Math.hypot(sim[i].x - on.x, sim[i].y - on.y));
      realS = realPath.cum[i];
      along.push(s - realS);
    }
    rows.push({ route: r.route, err: mean(errs), endErr: errs[errs.length - 1], cross: mean(cross), along: mean(along), naiveErr: mean(nerrs), vertices });
  }
  return rows;
}

const rows = evaluate(DEFAULT_EFFORT);
const names = [...new Set(rows.map((r) => r.route))].sort();
console.log(`replayed ${rows.length} real routes (effort: ${JSON.stringify(DEFAULT_EFFORT)})`);
console.log("errors in yards. pos = same-time position error; shape = distance from the real path; timing = along-path lead(+)/lag(-)");
console.log("route      n   pos mean  pos p50  pos p90   end p50   shape   timing   naive pos");
const summary: Record<string, unknown> = {};
for (const name of [...names, "ALL"]) {
  const rs = name === "ALL" ? rows : rows.filter((r) => r.route === name);
  const e = rs.map((r) => r.err);
  const line = { n: rs.length, pos_mean: mean(e), pos_p50: q(e, 0.5), pos_p90: q(e, 0.9), end_p50: q(rs.map((r) => r.endErr), 0.5),
    shape_mean: mean(rs.map((r) => r.cross)), timing_mean: mean(rs.map((r) => r.along)), naive_pos_mean: mean(rs.map((r) => r.naiveErr)) };
  console.log(`${name.padEnd(8)} ${String(line.n).padStart(4)}  ${line.pos_mean.toFixed(2).padStart(7)}  ${line.pos_p50.toFixed(2).padStart(7)}  ${line.pos_p90.toFixed(2).padStart(7)}  ${line.end_p50.toFixed(2).padStart(8)}  ${line.shape_mean.toFixed(2).padStart(6)}  ${(line.timing_mean >= 0 ? "+" : "") + line.timing_mean.toFixed(2)}`.padEnd(66) + `  ${line.naive_pos_mean.toFixed(2).padStart(8)}`);
  summary[name] = Object.fromEntries(Object.entries(line).map(([k, v]) => [k, +(+v).toFixed(3)]));
}
writeFileSync(new URL("params/replay_validation.json", root), JSON.stringify({
  note: "실제 루트를 꺾은선(RDP 0.75야드)으로 줄여 시뮬레이터에 주고 실제 궤적과 비교한 결과. 단위는 야드.",
  effort: DEFAULT_EFFORT, by_route: summary }, null, 2) + "\n");
console.log("wrote params/replay_validation.json");
