// 의도 시험 R7(풀한 가드가 엔드를 킥아웃한다)이 재는 것과 실제로 일어나는 일: Power 대 Cover 3에서 RE가 첫 접촉을 내기 전에 누구와든 붙은 적이 있는가.
import { fileURLToPath } from "node:url";
import { loadLimits } from "../sim/src/sim.ts";
import { simulateRunPlay } from "./lib/runplay.ts";
import { loadPlay } from "../sim/src/validate.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root)), SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json"));
const P = loadPlay(file("examples/power.json")), D = loadPlay(file("examples/defense_cover3.json")), re = D.formation.players.findIndex((p) => p.slot === "RE"), N = 1000;
let reFirst = 0, reFirstUnblocked = 0, reEverEngagedByLG = 0, lgTargetRE = 0, contactBefore2 = 0;
for (let k = 0; k < N; k++) { const r = simulateRunPlay(P, D, { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k }), g = r.dbg! as any;
  if (g.firstContactBy?.includes(re)) { reFirst++; if (g.engagedBeforeContact[re] === 0) reFirstUnblocked++; }
  if (r.contactTime !== undefined && r.contactTime < 2.0) contactBefore2++;
  if (g.planEnd[r.blockerSlots!.indexOf("LG")] === re) lgTargetRE++; if (g.engagedTime[re] > 0) reEverEngagedByLG++; }
console.log(`Power vs Cover 3, ${N} seeds: RE makes the first contact in ${(100 * reFirst / N).toFixed(0)}%; in ${(100 * reFirstUnblocked / Math.max(1, reFirst)).toFixed(0)}% of those he had never been engaged with any blocker before that contact. first contact before 2.0s in ${(100 * contactBefore2 / N).toFixed(0)}%. LG ends the play with RE as his target in ${(100 * lgTargetRE / N).toFixed(0)}%; RE is engaged at some time in the play in ${(100 * reEverEngagedByLG / N).toFixed(0)}%`);
