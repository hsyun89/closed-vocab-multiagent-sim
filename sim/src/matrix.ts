// examples/의 모든 공격 작전을 모든 수비 작전에 붙여 여러 시드로 돌리고 표로 낸다.
// 사용법: node src/matrix.ts [시드 개수=500]
import { readdirSync, writeFileSync } from "node:fs";
import { loadLimits } from "./sim.ts";
import { simulatePassPlay } from "./passplay.ts";
import { loadPlay } from "./validate.ts";

const root = new URL("../../", import.meta.url);
const N = Number(process.argv[2] ?? 500);
const all = readdirSync(new URL("examples/", root)).filter((f) => f.endsWith(".json")).sort().map((f) => ({ file: f, play: loadPlay(new URL(`examples/${f}`, root)) }));
const offense = all.filter((p) => p.play.side === "offense" && p.play.assignments.some((a) => a.task.kind === "pass")), defense = all.filter((p) => p.play.side === "defense");
const base = { setup: { ballX: 160 / 6, losY: 30 }, duration: 6, limits: loadLimits(new URL("params/l0_kinematics.json", root).pathname.replace(/^\/([A-Za-z]:)/, "$1")) };
const pct = (x: number) => `${(100 * x).toFixed(0)}%`.padStart(4);
const rows: Record<string, unknown>[] = [];
const total = { n: 0, pressure: 0, sack: 0, complete: 0, intercepted: 0, thrown: 0, throwTime: 0 };
console.log(`${N} seeds per pairing.  target share | throw time | separation at arrival | complete / intercepted (of dropbacks) | pressure / sack`);
for (const o of offense) for (const d of defense) {
  const calm = simulatePassPlay(o.play, d.play, base);
  const t: Record<string, number> = {}; let press = 0, sack = 0, comp = 0, int = 0, thrown = 0, tt = 0, sep = 0;
  for (let k = 0; k < N; k++) {
    const r = simulatePassPlay(o.play, d.play, { ...base, seed: 7919 + k });
    if (r.pressureTime !== undefined) press++;
    if (r.sack) sack++;
    if (r.pass) { thrown++; tt += r.pass.throwTime; sep += r.pass.separationAtArrival; t[r.pass.target] = (t[r.pass.target] ?? 0) + 1; if (r.pass.result === "complete") comp++; if (r.pass.result === "intercepted") int++; }
  }
  const targets = Object.entries(t).sort((a, b) => b[1] - a[1]).map(([s, c]) => `${s} ${pct(c / N).trim()}`).join(", ");
  rows.push({ offense: o.play.name, defense: d.play.name, without_pressure: calm.pass ? { target: calm.pass.target, throw_time: calm.pass.throwTime, separation_at_arrival: +calm.pass.separationAtArrival.toFixed(2), completion_probability: +calm.pass.completionProbability.toFixed(3) } : null,
    seeds: N, targets: t, mean_throw_time: +(tt / thrown).toFixed(2), mean_separation_at_arrival: +(sep / thrown).toFixed(2), complete: +(comp / N).toFixed(3), intercepted: +(int / N).toFixed(4), pressure: +(press / N).toFixed(3), sack: +(sack / N).toFixed(3) });
  total.n += N; total.pressure += press; total.sack += sack; total.complete += comp; total.intercepted += int; total.thrown += thrown; total.throwTime += tt;
  console.log(`${o.play.name.replace(" (2x2, Shotgun)", "").padEnd(15)} vs ${d.play.name.replace(" vs 2x2", "").padEnd(18)} ${targets.padEnd(22)} ${(tt / thrown).toFixed(1)}s  ${(sep / thrown).toFixed(1)} yd   ${pct(comp / N)} / ${(100 * int / N).toFixed(1).padStart(4)}%   ${pct(press / N)} / ${pct(sack / N)}`);
}
const overall = { dropbacks: total.n, mean_throw_time: +(total.throwTime / total.thrown).toFixed(2), completion_per_attempt: +(total.complete / total.thrown).toFixed(3), interception_per_attempt: +(total.intercepted / total.thrown).toFixed(4), pressure: +(total.pressure / total.n).toFixed(3), sack: +(total.sack / total.n).toFixed(3) };
console.log(`\nall pairings: throw at ${overall.mean_throw_time}s, completion ${pct(overall.completion_per_attempt)} of attempts, interception ${(100 * overall.interception_per_attempt).toFixed(1)}%, pressure ${pct(overall.pressure)}, sack ${pct(overall.sack)}`);
writeFileSync(new URL("params/play_matrix.json", root), JSON.stringify({ note: "examples/의 공격 작전과 수비 작전을 모두 짝지어 돌린 결과 (sim/src/matrix.ts). 검증 자료가 아니라 현재 동작의 기록이다.", overall, pairings: rows }, null, 1) + "\n");
