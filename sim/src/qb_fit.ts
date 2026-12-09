// QB 드롭백의 실행 방식을 실제 중앙값 곡선(시간-깊이)에 맞춘다.
// 사용법: node src/qb_fit.ts
import { readFileSync } from "node:fs";
import { followPath } from "./sim.ts";
import type { Effort } from "./kinematics.ts";
import { limits, localPath } from "./realroutes.ts";

const stats = JSON.parse(readFileSync(localPath("params/qb_dropback_stats.json"), "utf8")).dropback_traditional;
const lim = limits.TE; // QB의 운동 한계는 데이터에 없어 TE 값을 빌린다 (가정)
for (const [name, key] of [["shotgun", "SHOTGUN"], ["underCenter", "UNDER_CENTER"]] as const) {
  const curve: [number, number, number][] = stats[key].t_depth_n.filter((c: number[]) => c[0] <= 2.8);
  const d0 = curve[0][1], d1 = Math.max(...stats[key].t_depth_n.map((c: number[]) => c[1]));
  let best = { loss: Infinity, e: null as Effort | null };
  for (let delay = 0; delay <= 0.9001; delay += 0.05)
    for (let scale = 0.2; scale <= 1.0001; scale += 0.1)
      for (let cruise = 1.5; cruise <= 7.0001; cruise += 0.25) {
        const e: Effort = { reactionDelay: +delay.toFixed(2), accelScale: +scale.toFixed(1), cruiseSpeed: cruise, cornerTolerance: 0.2 };
        const fr = followPath({ points: [{ x: 0, y: -d0 }, { x: 0, y: -d1 }], stopAtEnd: true, openEnd: false }, lim, e, 3);
        const loss = curve.reduce((s, [t, d]) => s + (-fr[Math.round(t / 0.1)].pos.y - d) ** 2, 0);
        if (loss < best.loss) best = { loss, e };
      }
  const fr = followPath({ points: [{ x: 0, y: -d0 }, { x: 0, y: -d1 }], stopAtEnd: true, openEnd: false }, lim, best.e!, 3);
  console.log(`${name}: start ${d0} -> ${d1} yd  effort ${JSON.stringify(best.e)}  rmse ${Math.sqrt(best.loss / curve.length).toFixed(2)} yd`);
  console.log("  t     " + curve.map((c) => c[0].toFixed(1).padStart(5)).join(""));
  console.log("  real  " + curve.map((c) => c[1].toFixed(1).padStart(5)).join(""));
  console.log("  sim   " + curve.map((c) => (-fr[Math.round(c[0] / 0.1)].pos.y).toFixed(1).padStart(5)).join(""));
}
