// blockCarry의 부작용을 예제 작전에서 잰다 (lib/의 계측한 사본). 사용법 (sim/에서): node ../review_scripts/carry_side_effects.ts [N=300] [--carry=x]
import { fileURLToPath } from "node:url";
import { loadLimits, POSITION_GROUP } from "../sim/src/sim.ts";
import { simulateRunPlay } from "./lib/runplay.ts";
import { DEFAULT_RUN_RULE } from "./lib/run.ts";
import { loadPlay } from "../sim/src/validate.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root));
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json"));
const N = Number(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : 300);
const carry = process.argv.find((a) => a.startsWith("--carry=")), rule = carry ? { ...DEFAULT_RUN_RULE, blockCarry: +carry.slice(8) } : DEFAULT_RUN_RULE;
console.log(`blockCarry ${rule.blockCarry}, ${N} seeds per matchup. limits (vMax, a0): ` + ["OL", "WR", "DL", "EDGE", "LB", "CB", "S"].map((g) => `${g} ${LIMITS[g].vMax}/${LIMITS[g].a0}`).join("  "));
const tot = { def: 0, overV: 0, maxRatio: 0, eng: 0, engOther: 0, overA: 0, maxA: 0 };
for (const o of ["inside_zone", "outside_zone", "power"]) for (const d of ["cover3", "cover2", "man_free"]) {
  const P = loadPlay(file(`examples/${o}.json`)), D = loadPlay(file(`examples/defense_${d}.json`)), dl = D.formation.players;
  const per = dl.map(() => ({ eng: 0, other: 0, dist: 0, nx: 0, ny: 0, toward: 0, overV: 0, maxRatio: 0, n: 0, dur: 0, overA: 0 }));
  for (let k = 0; k < N; k++) {
    const r = simulateRunPlay(P, D, { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k, runRule: rule }), g = r.dbg!;
    dl.forEach((p, i) => { const lim = LIMITS[POSITION_GROUP[p.position]], e = per[i]; e.n++; e.dur += r.endTime; e.eng += g.engagedTimeAll[i]; e.other += g.engagedOtherTime[i]; e.dist += g.carriedDist[i]; e.nx += g.carriedNet[i].x; e.ny += g.carriedNet[i].y; e.toward += g.towardCarrier[i];
      const ratio = g.maxDefStep[i] / lim.vMax; if (ratio > 1.001) e.overV++; e.maxRatio = Math.max(e.maxRatio, ratio); if (g.maxAccel[i] > 2 * lim.a0) e.overA++; tot.maxA = Math.max(tot.maxA, g.maxAccel[i] / lim.a0); });
  }
  console.log(`${o} vs ${d}`);
  dl.forEach((p, i) => { const e = per[i]; tot.def += e.n; tot.overV += e.overV; tot.maxRatio = Math.max(tot.maxRatio, e.maxRatio); tot.eng += e.eng; tot.engOther += e.other; tot.overA += e.overA;
    if (e.eng / e.n > 0.3) console.log(`   ${p.slot.padEnd(4)} engaged ${(e.eng / e.n).toFixed(2)}s of ${(e.dur / e.n).toFixed(2)}s (with a blocker not assigned to him ${(100 * e.other / Math.max(1e-9, e.eng)).toFixed(0)}%)  moved while engaged ${(e.dist / e.n).toFixed(1)} yd (net x ${(e.nx / e.n).toFixed(1)}, y ${(e.ny / e.n).toFixed(1)}; closer to the carrier by ${(e.toward / e.n).toFixed(1)})  top speed over his vMax in ${(100 * e.overV / e.n).toFixed(0)}% of runs (largest ${e.maxRatio.toFixed(2)}x)  accel over 2x a0 in ${(100 * e.overA / e.n).toFixed(0)}%`); });
}
console.log(`total: defenders ${tot.def}; top speed over vMax ${(100 * tot.overV / tot.def).toFixed(1)}% (largest ${tot.maxRatio.toFixed(2)}x);  accel over 2x a0 ${(100 * tot.overA / tot.def).toFixed(1)}% (largest ${tot.maxA.toFixed(0)}x a0);  engaged time with a blocker not assigned to the defender ${(100 * tot.engOther / tot.eng).toFixed(0)}%`);
