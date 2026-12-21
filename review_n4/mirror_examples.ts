// 좌우 뒤집기 시험 (예제 작전): 9개 조합 모두에서 거울 작전 대 거울 수비가 같은 결과를 내는가.
// 필드 가운데(ballX = 26.67)를 기준으로 뒤집으면 부동소수 오차가 생겨 시드별로 완전히 같지는 않을 수 있으므로, 시드별 차이와 분포의 차이를 둘 다 본다.
import { fileURLToPath } from "node:url";
import { loadLimits } from "../sim/src/sim.ts";
import { simulateRunPlay } from "../sim/src/runplay.ts";
import { loadPlay } from "../sim/src/validate.ts";
import { mirrorPlay } from "../sim/src/intent.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root));
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json")), N = Number(process.argv[2] ?? 500);
for (const o of ["inside_zone", "outside_zone", "power"]) for (const d of ["defense_cover3", "defense_cover2", "defense_man_free"]) {
  const P = loadPlay(file(`examples/${o}.json`)), D = loadPlay(file(`examples/${d}.json`)), Pm = mirrorPlay(P), Dm = mirrorPlay(D);
  let same = 0, maxTrace = 0, ga = 0, gb = 0, la = 0, lb = 0;
  for (let k = 0; k < N; k++) {
    const a = simulateRunPlay(P, D, { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k }), b = simulateRunPlay(Pm, Dm, { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k });
    if (Math.abs(a.gain - b.gain) < 1e-6 && a.endTime === b.endTime) same++;
    ga += a.gain; gb += b.gain; la += a.gain <= 0 ? 1 : 0; lb += b.gain <= 0 ? 1 : 0;
    if (k === 0) for (const list of ["players", "defenders"] as const) for (const pa of a[list]) { const pb = b[list].find((x) => x.slot === pa.slot)!; const n = Math.min(pa.frames.length, pb.frames.length);
      for (let f = 0; f < n; f++) maxTrace = Math.max(maxTrace, Math.abs((pa.frames[f].pos.x - SETUP.ballX) + (pb.frames[f].pos.x - SETUP.ballX)), Math.abs(pa.frames[f].pos.y - pb.frames[f].pos.y)); }
  }
  console.log(`${o.padEnd(13)} ${d.replace("defense_", "").padEnd(9)} same gain and end time in ${same}/${N} seeds;  mean ${(ga / N).toFixed(2)} vs mirrored ${(gb / N).toFixed(2)};  loss ${(100 * la / N).toFixed(1)}% vs ${(100 * lb / N).toFixed(1)}%;  seed 0 largest trace mismatch ${maxTrace.toExponential(1)} yd`);
}
