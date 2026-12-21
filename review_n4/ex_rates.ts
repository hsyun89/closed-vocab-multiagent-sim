// 예제 런 3개 x 수비 3개: 시드 N개로 평균 야드와 0야드 이하 비율 (원본 sim/src 코드 그대로)
// 사용법 (sim/에서): node ../review_scripts/ex_rates.ts [N=2000] [--carry=x] [--mirror] [--rule=run_play.json 경로]
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { loadLimits } from "../sim/src/sim.ts";
import { simulateRunPlay } from "../sim/src/runplay.ts";
import { loadPlay } from "../sim/src/validate.ts";
import { DEFAULT_RUN_RULE } from "../sim/src/run.ts";
import { mirrorPlay } from "../sim/src/intent.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root));
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json"));
const N = Number(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : 2000);
const carry = process.argv.find((a) => a.startsWith("--carry="));
const rulePath = process.argv.find((a) => a.startsWith("--rule="));
const base = rulePath ? { ...DEFAULT_RUN_RULE, ...JSON.parse(readFileSync(rulePath.slice(7), "utf8")).rule } : DEFAULT_RUN_RULE;
const rule = carry ? { ...base, blockCarry: +carry.slice(8) } : base;
const mirror = process.argv.includes("--mirror");
for (const o of ["inside_zone", "outside_zone", "power"]) for (const d of ["defense_cover3", "defense_cover2", "defense_man_free"]) {
  let P = loadPlay(file(`examples/${o}.json`)), D = loadPlay(file(`examples/${d}.json`));
  if (mirror) { P = mirrorPlay(P); D = mirrorPlay(D); }
  const g: number[] = [], ends: Record<string, number> = {}; let bf = 0;
  for (let k = 0; k < N; k++) { const r = simulateRunPlay(P, D, { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k, runRule: rule }); g.push(r.gain); ends[r.ended] = (ends[r.ended] ?? 0) + 1; if (r.contactGain !== undefined && r.contactGain < 0) bf++; }
  const m = g.reduce((a, b) => a + b, 0) / N, s = [...g].sort((a, b) => a - b);
  console.log(`${o.padEnd(13)} ${d.replace("defense_", "").padEnd(9)} mean ${m.toFixed(2)}  loss<=0 ${(100 * g.filter((x) => x <= 0).length / N).toFixed(1)}%  10+ ${(100 * g.filter((x) => x >= 10).length / N).toFixed(1)}%  median ${s[N >> 1].toFixed(1)}  first contact behind LOS ${(100 * bf / N).toFixed(0)}%  ${JSON.stringify(ends)}`);
}
