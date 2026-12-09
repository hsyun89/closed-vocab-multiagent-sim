// 실행 방식(Effort)을 실제 루트의 중앙값 경로에 맞춘다.
// 1) GO 루트의 시간별 깊이로 반응 지연, 가속 비율, 루트 속도를 맞춘다.
// 2) 꺾는 루트의 속도 유지율로 꺾는 지점 허용 거리를 맞춘다.
// 3) 맞춘 값으로 루트별 시뮬레이션 경로와 실제 중앙값 경로를 비교한다.
import { readFileSync, writeFileSync } from "node:fs";
import type { Play, RouteShape } from "./types.ts";
import { loadLimits, simulate, type Frame } from "./sim.ts";
import type { Effort } from "./kinematics.ts";

const root = new URL("../../", import.meta.url);
const limits = loadLimits(new URL("params/l0_kinematics.json", root).pathname.replace(/^\/(\w:)/, "$1"));
const real = JSON.parse(readFileSync(new URL("params/route_templates.json", root), "utf8")).routes;
const setup = { ballX: 160 / 6, losY: 30 };

function runRoute(shape: RouteShape, effort: Effort, duration = 4): Frame[] {
  const play: Play = {
    id: "cal", name: "cal", side: "offense",
    formation: { players: [{ slot: "Z", position: "WR", align: { anchor: "numbers_right", dx: 0, dy: 0 } }] },
    assignments: [{ slot: "Z", task: { kind: "route", depthReference: "alignment", shape } }],
  };
  return simulate(play, { setup, duration, effort, limits, dt: 0.02, recordEvery: 5 }).players[0].frames;
}
const at = (fr: Frame[], t: number) => fr[Math.round(t / 0.1)];
const depth = (f: Frame) => f.pos.y - setup.losY;
const out = (f: Frame) => f.pos.x - 160 / 3 + 12;

// 1) GO 루트
const goReal: [number, number, number][] = real.GO.median_path_t_depth_out;
let best = { loss: Infinity, e: null as Effort | null };
for (let delay = 0; delay <= 0.6001; delay += 0.05)
  for (let scale = 0.3; scale <= 1.0001; scale += 0.05)
    for (let cruise = 6; cruise <= 10.0001; cruise += 0.25) {
      const e: Effort = { reactionDelay: delay, accelScale: scale, cruiseSpeed: cruise, cornerTolerance: 0.75 };
      const fr = runRoute({ stem: { depth: 0 }, breaks: [] }, e);
      const loss = goReal.reduce((s, [t, d]) => s + (depth(at(fr, t)) - d) ** 2, 0);
      if (loss < best.loss) best = { loss, e };
    }
const eff = { ...best.e!, accelScale: +best.e!.accelScale.toFixed(2), reactionDelay: +best.e!.reactionDelay.toFixed(2) };
console.log(`GO fit: reactionDelay=${eff.reactionDelay.toFixed(2)}s accelScale=${eff.accelScale.toFixed(2)} cruiseSpeed=${eff.cruiseSpeed.toFixed(2)} yd/s  rmse=${Math.sqrt(best.loss / goReal.length).toFixed(2)} yd`);
{
  const fr = runRoute({ stem: { depth: 0 }, breaks: [] }, eff);
  console.log("  t(s)   " + goReal.map(([t]) => t.toFixed(1).padStart(5)).join(" "));
  console.log("  real   " + goReal.map(([, d]) => d.toFixed(1).padStart(5)).join(" "));
  console.log("  sim    " + goReal.map(([t]) => depth(at(fr, t)).toFixed(1).padStart(5)).join(" "));
}

// 2) 꺾는 지점 허용 거리
const CUT = ["IN", "OUT", "POST", "CORNER", "SLANT", "CROSS"];
const shapeOf = (name: string): RouteShape => ({
  stem: { depth: real[name].break_depth.p50 },
  breaks: [{ directionDeg: real[name].exit_direction_deg }],
});
function retention(name: string, e: Effort): number {
  const fr = runRoute(shapeOf(name), e);
  // 실제 데이터와 같은 정의: 꺾는 순간 앞뒤 0.4초의 최저 속도 / 0.5초 전 속도
  const sd = real[name].break_depth.p50;
  const i = fr.findIndex((f) => depth(f) >= sd - 0.3);
  const lo = Math.min(...fr.slice(Math.max(0, i - 4), i + 5).map((f) => f.speed));
  return lo / fr[Math.max(0, i - 5)].speed;
}
let bestTol = { loss: Infinity, tol: 0.75 };
for (let tol = 0.2; tol <= 3.0001; tol += 0.05) {
  const e = { ...eff, cornerTolerance: tol };
  const loss = CUT.reduce((s, n) => s + (Math.min(1, retention(n, e)) - Math.min(1, real[n].speed_retention_at_break)) ** 2, 0);
  if (loss < bestTol.loss) bestTol = { loss, tol };
}
eff.cornerTolerance = +bestTol.tol.toFixed(2);
console.log(`\ncorner fit: cornerTolerance=${eff.cornerTolerance} yd`);
console.log("  route   angle  real  sim");
for (const n of CUT) console.log(`  ${n.padEnd(7)} ${String(Math.abs(Math.round(real[n].exit_direction_deg))).padStart(4)}°  ${real[n].speed_retention_at_break.toFixed(2)}  ${retention(n, eff).toFixed(2)}`);

// 3) 루트별 경로 비교
console.log("\npath check (depth / out in yards, real median vs sim)");
console.log("  route      t=1.0s          t=2.0s          t=3.0s");
const rows: Record<string, unknown> = {};
for (const n of ["GO", ...CUT, "HITCH"]) {
  const shape: RouteShape = n === "GO" ? { stem: { depth: 0 }, breaks: [] }
    : n === "HITCH" ? { stem: { depth: real.HITCH.break_depth.p50 }, breaks: [{ directionDeg: -160, settle: true }] } : shapeOf(n);
  const fr = runRoute(shape, eff);
  const path: [number, number, number][] = real[n].median_path_t_depth_out;
  const cells = [1, 2, 3].map((t) => {
    const r = path.find((p) => Math.abs(p[0] - t) < 1e-6);
    const s = at(fr, t);
    return r ? `${r[1].toFixed(1)}/${r[2].toFixed(1)} vs ${depth(s).toFixed(1)}/${out(s).toFixed(1)}`.padEnd(22) : "n/a".padEnd(22);
  });
  console.log(`  ${n.padEnd(7)} ${cells.join("")}`);
  rows[n] = [1, 2, 3].map((t) => ({ t, sim: [+depth(at(fr, t)).toFixed(2), +out(at(fr, t)).toFixed(2)] }));
}
writeFileSync(new URL("params/effort_typical.json", root), JSON.stringify({
  note: "보통의 루트 실행 방식. sim/src/calibrate.ts가 실제 루트 중앙값 경로에 맞춘 값이다 (WR 기준).",
  effort: eff, go_fit_rmse_yd: +Math.sqrt(best.loss / goReal.length).toFixed(3),
}, null, 2) + "\n");
console.log("\nwrote params/effort_typical.json");
