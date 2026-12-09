// 사용법: node src/cli.ts <play.json> [초]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Play } from "./types.ts";
import { DEFAULT_EFFORT, loadLimits, simulate } from "./sim.ts";
import { routeFidelity } from "./fidelity.ts";
import { renderSvg } from "./svg.ts";

const here = dirname(fileURLToPath(import.meta.url));
const file = process.argv[2];
if (!file) { console.error("사용법: node src/cli.ts <play.json> [초]"); process.exit(1); }
const duration = Number(process.argv[3] ?? 4);
const play: Play = JSON.parse(readFileSync(resolve(file), "utf8"));
const limits = loadLimits(join(here, "../../params/l0_kinematics.json"));
const result = simulate(play, { setup: { ballX: 160 / 6, losY: 30 }, duration, effort: DEFAULT_EFFORT, limits });

console.log(`${play.name}: ${result.players.length} players, ${duration}s`);
console.log("slot  route          max deviation  break time  break miss  top speed");
for (const p of result.players) {
  const f = routeFidelity(p);
  if (!f) continue;
  console.log(`${f.slot.padEnd(5)} ${(f.label ?? "").padEnd(14)} ${f.maxDeviation.toFixed(2).padStart(8)} yd  ${(f.breakTimes.map((t) => t.toFixed(1) + "s").join(",") || "-").padStart(10)}  ${(f.breakMiss.map((d) => d.toFixed(2)).join(",") || "-").padStart(7)} yd  ${f.topSpeed.toFixed(2).padStart(6)} yd/s`);
}
const outDir = join(here, "../out");
mkdirSync(outDir, { recursive: true });
const stem = basename(file).replace(/\.json$/, "");
writeFileSync(join(outDir, `${stem}.trace.json`), JSON.stringify(result));
writeFileSync(join(outDir, `${stem}.svg`), renderSvg(result, play.name));
console.log(`wrote sim/out/${stem}.svg and sim/out/${stem}.trace.json`);
