// 템포 규칙을 실제 루트에 맞춘다. 표본의 절반(짝수 번째)으로 맞추고, 나머지 절반은 replay.ts가 검증에 쓴다.
// 좌표 하강: 값을 하나씩 격자에서 바꿔 보며 같은 시각 위치 오차의 평균을 줄인다.
// 사용법: node src/tempo_fit.ts   (2~3분 걸린다)
import { writeFileSync } from "node:fs";
import { DEFAULT_RULE, effortFor, type TempoRule } from "./tempo.ts";
import { loadRealRoutes, mean, positionError, root } from "./realroutes.ts";

const all = loadRealRoutes();
const fitSet = all.filter((x) => !x.heldOut);
const quick = fitSet.filter((_, i) => i % 3 === 0); // 탐색은 3분의 1로 하고 마지막에 전체로 잰다
const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let v = lo; v <= hi + 1e-9; v += step) o.push(+v.toFixed(3)); return o; };

const K = DEFAULT_RULE.depthKnots.length;
const toRule = (p: number[]): TempoRule => ({ ...DEFAULT_RULE, reactionDelay: p[0], accelScale: p[1], cornerTolerance: p[2], cruiseAtKnot: p.slice(3) });
const grids = [grid(0, 0.6, 0.05), grid(0.4, 1, 0.1), grid(0.2, 1.6, 0.2), ...Array.from({ length: K }, () => grid(3, 10, 0.25))];
const loss = (p: number[], set = quick) => { const rule = toRule(p); return mean(set.map((x) => positionError(x, effortFor(x.route, rule)))); };

let p = [0.3, 0.9, 0.6, ...Array.from({ length: K }, () => 7)];
let best = loss(p);
for (let sweep = 0; sweep < 3; sweep++) {
  for (let j = 0; j < p.length; j++)
    for (const v of grids[j]) {
      const c = [...p]; c[j] = v;
      const l = loss(c);
      if (l < best - 1e-6) { best = l; p = c; }
    }
  console.log(`sweep ${sweep + 1}: ${best.toFixed(3)} yd  ${JSON.stringify(p)}`);
}
const rule = toRule(p);
const fitErr = loss(p, fitSet), heldErr = loss(p, all.filter((x) => x.heldOut));
console.log(`fit half: ${fitErr.toFixed(3)} yd (n=${fitSet.length})   held-out half: ${heldErr.toFixed(3)} yd`);
writeFileSync(new URL("params/tempo_rule.json", root), JSON.stringify({
  note: "템포 규칙. sim/src/tempo_fit.ts가 실제 루트 표본의 절반에 맞춘 값이다. 단위는 초, 야드, yd/s. controlledFactor와 deepAngle은 맞춘 값이 아니라 정한 값이다.",
  rule, fit_half_pos_error_yd: +fitErr.toFixed(3), held_out_pos_error_yd: +heldErr.toFixed(3), n_fit: fitSet.length,
}, null, 2) + "\n");
console.log("wrote params/tempo_rule.json");
