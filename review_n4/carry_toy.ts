// blockCarry의 최소 시험: 블로커 1명(man), 수비수 1명, 볼캐리어는 대본대로만 움직인다(난수 없음: 블록은 풀리지 않는다).
// 붙은 수비수가 블로커와 같은 속도로 움직이면, 블로커가 겨냥하는 자리(수비수에서 볼캐리어 쪽 standoff 1.0야드)가 블로커와 함께 움직여 둘이 끝없이 흘러가는지 본다.
import { simulateRun, DEFAULT_RUN_RULE } from "../sim/src/run.ts";
import { loadLimits } from "../sim/src/sim.ts";
import { fileURLToPath } from "node:url";
const L = loadLimits(fileURLToPath(new URL("../params/l0_kinematics.json", import.meta.url)));
const T = 60; // 6초
const cases: [string, (k: number) => { x: number; y: number }][] = [
  ["carrier stands still 5 yd behind the blocker", () => ({ x: 0, y: -5 })],
  ["carrier walks to the right at 3 yd/s, 5 yd deep", (k) => ({ x: 0.3 * k, y: -5 })],
];
for (const [name, path] of cases) for (const carry of [0, 1]) for (const engagedSpeed of [0]) {
  const r = simulateRun({ carrierScript: Array.from({ length: T + 1 }, (_, k) => path(k)), carrierLim: L.S, blockers: [{ pos: { x: 0, y: 0 }, lim: L.OL }], defenders: [{ pos: { x: 0.3, y: 1 }, lim: L.DL, cls: "front" }] }, { ...DEFAULT_RUN_RULE, blockCarry: carry, engagedSpeed }, T / 10);
  const at = (p: { x: number; y: number }[], k: number) => `(${p[k].x.toFixed(1)}, ${p[k].y.toFixed(1)})`;
  console.log(`${name}, blockCarry ${carry}:  defender at 0s ${at(r.defenders[0], 0)}  2s ${at(r.defenders[0], 20)}  4s ${at(r.defenders[0], 40)}  6s ${at(r.defenders[0], T)}   blocker at 6s ${at(r.blockers[0], T)}   carrier at 6s ${at(r.carrier, T)}`);
}
