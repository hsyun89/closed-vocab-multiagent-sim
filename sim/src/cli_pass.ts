// 패스 플레이를 수비와 함께 실행한다. 사용법: node src/cli_pass.ts <play.json> <defense.json> [초] [시드] [반복 횟수]
// 시드가 없으면 블로커가 끝까지 버틴다. 반복 횟수를 주면 시드를 바꿔 가며 돌린 결과를 요약한다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Play } from "./types.ts";
import { loadLimits } from "./sim.ts";
import { simulatePassPlay, type DefenseCall } from "./passplay.ts";
import { renderSvg } from "./svg.ts";

const here = dirname(fileURLToPath(import.meta.url));
const [playFile, defFile] = process.argv.slice(2);
if (!playFile || !defFile) { console.error("사용법: node src/cli_pass.ts <play.json> <defense.json> [초]"); process.exit(1); }
const duration = Number(process.argv[4] ?? 5);
const play: Play = JSON.parse(readFileSync(resolve(playFile), "utf8"));
const defense: DefenseCall = JSON.parse(readFileSync(resolve(defFile), "utf8"));
const seed = process.argv[5] === undefined ? undefined : Number(process.argv[5]);
const base = { setup: { ballX: 160 / 6, losY: 30 }, duration, limits: loadLimits(join(here, "../../params/l0_kinematics.json")) };
const r = simulatePassPlay(play, defense, { ...base, seed });

console.log(`${play.name} vs ${defense.name}`);
console.log(`QB set at ${r.setTime.toFixed(1)}s. reads: ${r.reads.map((x) => `${x.looking}@${x.t.toFixed(1)}s`).join(" -> ")}`);
console.log("separation from nearest defender (yd) by time:");
const routeSlots = r.players.filter((p) => p.route && play.assignments.some((a) => a.slot === p.slot && a.task.kind === "route")).map((p) => p.slot);
const sep = (slot: string, i: number) => Math.min(...r.defenders.map((d) => Math.hypot(d.frames[i].pos.x - r.players.find((p) => p.slot === slot)!.frames[i].pos.x, d.frames[i].pos.y - r.players.find((p) => p.slot === slot)!.frames[i].pos.y)));
const times = [1, 1.5, 2, 2.5, 3, 3.5, 4].filter((t) => t <= duration);
console.log("  slot  " + times.map((t) => `${t.toFixed(1)}s`.padStart(6)).join(""));
for (const s of routeSlots) console.log(`  ${s.padEnd(5)} ` + times.map((t) => sep(s, Math.round(t * 10)).toFixed(1).padStart(6)).join(""));
const p = r.pass;
if (p) console.log(`pass: to ${p.target} (${p.reason}) thrown ${p.throwTime.toFixed(1)}s, arrives ${p.arriveTime.toFixed(1)}s, ${p.airYards.toFixed(1)} yd in the air, separation ${p.separationAtThrow.toFixed(1)} yd at throw and ${p.separationAtArrival.toFixed(1)} yd at arrival, completion probability ${(100 * p.completionProbability).toFixed(0)}%, interception ${(100 * p.interceptionProbability).toFixed(1)}%`);
else console.log(r.sack ? `sack at ${r.sack.t.toFixed(1)}s by ${r.sack.by}` : "no pass thrown within the simulated time");
if (r.rushers.length) {
  const near = (i: number) => Math.min(...r.rushers.map((x) => Math.hypot(x.frames[i].pos.x - r.players.find((q) => q.slot === "QB")!.frames[i].pos.x, x.frames[i].pos.y - r.players.find((q) => q.slot === "QB")!.frames[i].pos.y)));
  console.log("nearest rusher to QB (yd): " + times.map((t) => `${t.toFixed(1)}s ${near(Math.round(t * 10)).toFixed(1)}`).join("  ") + (r.beaten.length ? `   blocker beaten by: ${r.beaten.join(", ")}` : "") + (r.pressureTime !== undefined ? `   pressure at ${r.pressureTime.toFixed(1)}s` : ""));
}
const N = Number(process.argv[6] ?? 0);
if (N > 0) {
  const tally: Record<string, number> = {}; let sacks = 0, press = 0, prob = 0, ints = 0, comps = 0; const tt: number[] = [];
  for (let k = 0; k < N; k++) {
    const x = simulatePassPlay(play, defense, { ...base, seed: (seed ?? 1) * 7919 + k });
    if (x.sack) sacks++;
    if (x.pressureTime !== undefined) press++;
    if (x.pass) { tally[`${x.pass.target} (${x.pass.reason})`] = (tally[`${x.pass.target} (${x.pass.reason})`] ?? 0) + 1; prob += x.pass.completionProbability; if (x.pass.result === "intercepted") ints++; if (x.pass.result === "complete") comps++; tt.push(x.pass.throwTime); }
  }
  console.log(`\n${N} runs with different seeds: pressure ${(100 * press / N).toFixed(0)}%, sack ${(100 * sacks / N).toFixed(0)}%, completions ${(100 * comps / N).toFixed(0)}% of dropbacks (expected ${(100 * prob / N).toFixed(0)}%), interceptions ${(100 * ints / N).toFixed(1)}%`);
  console.log("  throws: " + Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(100 * v / N).toFixed(0)}%`).join(", "));
}
const outDir = join(here, "../out");
mkdirSync(outDir, { recursive: true });
const stem = `${basename(playFile).replace(/\.json$/, "")}_vs_${basename(defFile).replace(/\.json$/, "")}`;
writeFileSync(join(outDir, `${stem}.trace.json`), JSON.stringify(r));
writeFileSync(join(outDir, `${stem}.svg`), renderSvg(r, `${play.name} vs ${defense.name}`, { defenders: r.defenders, rushers: r.rushers, ball: r.ball, throwTime: p?.throwTime, arriveTime: p?.arriveTime,
  note: p ? `pass to ${p.target} at ${p.throwTime.toFixed(1)}s, ${(100 * p.completionProbability).toFixed(0)}% | blue: offense, red: defense, brown: ball` : r.sack ? `sack at ${r.sack.t.toFixed(1)}s by ${r.sack.by}` : "no pass" }));
console.log(`wrote sim/out/${stem}.svg`);
