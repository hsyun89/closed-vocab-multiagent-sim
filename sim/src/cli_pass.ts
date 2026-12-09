// 패스 플레이를 수비와 함께 실행한다. 사용법: node src/cli_pass.ts <play.json> <defense.json> [초]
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
const r = simulatePassPlay(play, defense, { setup: { ballX: 160 / 6, losY: 30 }, duration, limits: loadLimits(join(here, "../../params/l0_kinematics.json")) });

console.log(`${play.name} vs ${defense.name}`);
console.log(`QB set at ${r.setTime.toFixed(1)}s. reads: ${r.reads.map((x) => `${x.looking}@${x.t.toFixed(1)}s`).join(" -> ")}`);
console.log("separation from nearest defender (yd) by time:");
const routeSlots = r.players.filter((p) => p.route).map((p) => p.slot);
const sep = (slot: string, i: number) => Math.min(...r.defenders.map((d) => Math.hypot(d.frames[i].pos.x - r.players.find((p) => p.slot === slot)!.frames[i].pos.x, d.frames[i].pos.y - r.players.find((p) => p.slot === slot)!.frames[i].pos.y)));
const times = [1, 1.5, 2, 2.5, 3, 3.5, 4].filter((t) => t <= duration);
console.log("  slot  " + times.map((t) => `${t.toFixed(1)}s`.padStart(6)).join(""));
for (const s of routeSlots) console.log(`  ${s.padEnd(5)} ` + times.map((t) => sep(s, Math.round(t * 10)).toFixed(1).padStart(6)).join(""));
const p = r.pass;
if (p) console.log(`pass: to ${p.target} (${p.reason}) thrown ${p.throwTime.toFixed(1)}s, arrives ${p.arriveTime.toFixed(1)}s, ${p.airYards.toFixed(1)} yd in the air, separation ${p.separationAtThrow.toFixed(1)} yd at throw and ${p.separationAtArrival.toFixed(1)} yd at arrival, completion probability ${(100 * p.completionProbability).toFixed(0)}%`);
else console.log("no pass thrown within the simulated time");
const outDir = join(here, "../out");
mkdirSync(outDir, { recursive: true });
const stem = `${basename(playFile).replace(/\.json$/, "")}_vs_${basename(defFile).replace(/\.json$/, "")}`;
writeFileSync(join(outDir, `${stem}.trace.json`), JSON.stringify(r));
writeFileSync(join(outDir, `${stem}.svg`), renderSvg(r, `${play.name} vs ${defense.name}`, { defenders: r.defenders, ball: r.ball, throwTime: p?.throwTime, arriveTime: p?.arriveTime,
  note: p ? `pass to ${p.target} at ${p.throwTime.toFixed(1)}s, ${(100 * p.completionProbability).toFixed(0)}% | blue: offense, red: man defenders, brown: ball` : "no pass" }));
console.log(`wrote sim/out/${stem}.svg`);
