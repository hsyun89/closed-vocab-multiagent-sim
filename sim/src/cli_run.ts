// 런 플레이를 수비와 함께 실행한다. 사용법: node src/cli_run.ts <play.json> <defense.json> [시드] [반복 횟수]
// 시드의 기본값은 1이다. 반복 횟수를 주면 시드를 바꿔 가며 돌린 결과를 요약한다.
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadLimits } from "./sim.ts";
import { simulateRunPlay } from "./runplay.ts";
import { loadPlay } from "./validate.ts";
import { renderSvg } from "./svg.ts";

const here = dirname(fileURLToPath(import.meta.url));
const [playFile, defFile, seedArg, nArg] = process.argv.slice(2);
if (!playFile || !defFile) { console.error("사용법: node src/cli_run.ts <play.json> <defense.json> [시드] [반복 횟수]"); process.exit(1); }
const play = loadPlay(resolve(playFile)), defense = loadPlay(resolve(defFile));
const seed = seedArg === undefined || seedArg === "-" ? 1 : Number(seedArg);
const base = { setup: { ballX: 160 / 6, losY: 30 }, duration: 12, limits: loadLimits(join(here, "../../params/l0_kinematics.json")) };
const r = simulateRunPlay(play, defense, { ...base, seed });
console.log(`${play.name} vs ${defense.name}`);
console.log(`handoff to ${r.carrier} at ${r.handoffTime.toFixed(1)}s` + (r.contactTime !== undefined ? `, first contact at ${r.contactTime.toFixed(1)}s (${r.contactGain!.toFixed(1)} yd)` : "") + `, ${r.ended} at ${r.endTime.toFixed(1)}s, gain ${r.gain.toFixed(1)} yd`);
const N = Number(nArg ?? 0);
if (N > 0) {
  const g: number[] = [];
  for (let k = 0; k < N; k++) g.push(simulateRunPlay(play, defense, { ...base, seed: seed * 7919 + k }).gain);
  g.sort((a, b) => a - b);
  const q = (p: number) => g[Math.min(N - 1, Math.floor(p * N))].toFixed(1);
  console.log(`${N} seeds: mean ${(g.reduce((a, b) => a + b, 0) / N).toFixed(2)} yd, p10/25/50/75/90 ${[0.1, 0.25, 0.5, 0.75, 0.9].map(q).join(" / ")}, loss or no gain ${(100 * g.filter((x) => x <= 0).length / N).toFixed(0)}%, 10+ ${(100 * g.filter((x) => x >= 10).length / N).toFixed(0)}%`);
}
const outDir = join(here, "../out"), stem = `${basename(playFile, ".json")}_vs_${basename(defFile, ".json").replace(/^defense_/, "")}`;
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, `${stem}.svg`), renderSvg(r, `${play.name} vs ${defense.name}`, { defenders: r.defenders, highlight: r.carrier,
  note: `yellow: ball carrier, blue: blockers, red: defenders, dots: every 1s  |  ${r.ended} at ${r.endTime.toFixed(1)}s, gain ${r.gain.toFixed(1)} yd` }));
console.log(`wrote ${join(outDir, stem + ".svg")}`);
