// 대인 수비 규칙을 실제 리시버-코너백 쌍에 맞추고 검증한다.
// 리시버는 실제 궤적 그대로 두고 수비수만 시뮬레이션한다. 플레이의 절반으로 맞추고 나머지 절반으로 잰다.
// 사용법: node src/coverage_fit.ts [--eval]   (--eval은 맞추지 않고 지금 기본값으로 검증만 한다)
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Pair { game: number; play: number; coverage: string; rec: [number, number][]; def: [number, number][] }
const raw: Pair[] = JSON.parse(readFileSync(localPath("data/derived/man_pairs.json"), "utf8"));
const toVec = (p: [number, number][]): Vec[] => p.map(([depth, lat]) => ({ x: lat, y: depth }));
const playIds = [...new Set(raw.map((p) => `${p.game}-${p.play}`))];
const held = new Set(playIds.filter((_, i) => i % 2 === 1));
const pairs = raw.map((p) => ({ rec: toVec(p.rec), def: toVec(p.def), heldOut: held.has(`${p.game}-${p.play}`), coverage: p.coverage }));
const lim = limits.CB;
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
type P = (typeof pairs)[number];

const posErr = (p: P, sim: Vec[]) => mean(sim.map((s, i) => dist(s, p.def[i])));
const loss = (rule: ManRule, set: P[]) => mean(set.map((p) => posErr(p, coverReceiver(p.rec, p.def[0], lim, rule))));

let rule = DEFAULT_MAN_RULE;
const fitSet = pairs.filter((p) => !p.heldOut), test = pairs.filter((p) => p.heldOut);
if (!process.argv.includes("--eval")) {
  const quick = fitSet.filter((_, i) => i % 2 === 0);
  const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let v = lo; v <= hi + 1e-9; v += step) o.push(+v.toFixed(3)); return o; };
  const grids: Record<keyof ManRule, number[]> = {
    perceptionDelay: grid(0, 0.6, 0.05), gain: grid(0, 4, 0.25), backpedalSpeed: grid(1, 8, 0.25),
    breakCushion: grid(0, 6, 0.25), trailDepth: grid(-2, 3, 0.25), accelScale: grid(0.4, 1, 0.1),
  };
  let best = loss(rule, quick);
  for (let sweep = 0; sweep < 3; sweep++) {
    for (const key of Object.keys(grids) as (keyof ManRule)[])
      for (const v of grids[key]) {
        const c = { ...rule, [key]: v };
        const l = loss(c, quick);
        if (l < best - 1e-6) { best = l; rule = c; }
      }
    console.log(`sweep ${sweep + 1}: ${best.toFixed(3)} yd  ${JSON.stringify(rule)}`);
  }
}

// 검증 (맞출 때 쓰지 않은 플레이)
const corr = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0; a.forEach((x, i) => { n += (x - ma) * (b[i] - mb); da += (x - ma) ** 2; db += (b[i] - mb) ** 2; }); return n / Math.sqrt(da * db); };
const sims = test.map((p) => coverReceiver(p.rec, p.def[0], lim, rule));
const glue = test.map((p) => p.rec.map((r) => ({ x: r.x + p.def[0].x - p.rec[0].x, y: r.y + p.def[0].y - p.rec[0].y })));
const still = test.map((p) => p.rec.map(() => p.def[0]));
const sepReal = test.map((p) => dist(p.rec[p.rec.length - 1], p.def[p.def.length - 1]));
const sepOf = (tr: Vec[][]) => tr.map((s, i) => dist(test[i].rec[test[i].rec.length - 1], s[s.length - 1]));
const report = (name: string, tr: Vec[][]) => {
  const e = tr.map((s, i) => posErr(test[i], s)), sep = sepOf(tr);
  const row = { pos_mean: mean(e), pos_p50: quantile(e, 0.5), pos_p90: quantile(e, 0.9),
    sep_mean: mean(sep), sep_p25: quantile(sep, 0.25), sep_p50: quantile(sep, 0.5), sep_p75: quantile(sep, 0.75),
    sep_abs_err: mean(sep.map((s, i) => Math.abs(s - sepReal[i]))), sep_corr: corr(sep, sepReal) };
  console.log(`${name.padEnd(22)} pos ${row.pos_mean.toFixed(2)} / ${row.pos_p50.toFixed(2)} / ${row.pos_p90.toFixed(2)}   sep at pass ${row.sep_mean.toFixed(2)} (${row.sep_p25.toFixed(2)} / ${row.sep_p50.toFixed(2)} / ${row.sep_p75.toFixed(2)})   |err| ${row.sep_abs_err.toFixed(2)}  r=${row.sep_corr.toFixed(2)}`);
  return Object.fromEntries(Object.entries(row).map(([k, v]) => [k, +v.toFixed(3)]));
};
console.log(`\nheld-out: ${test.length} pairs. pos = defender same-time position error mean / p50 / p90 (yd); sep = receiver-defender distance at the pass (mean, p25 / p50 / p75)`);
console.log(`${"real".padEnd(22)} ${" ".repeat(26)} sep at pass ${mean(sepReal).toFixed(2)} (${quantile(sepReal, 0.25).toFixed(2)} / ${quantile(sepReal, 0.5).toFixed(2)} / ${quantile(sepReal, 0.75).toFixed(2)})`);
const result = { man_rule: report("man rule", sims), fixed_offset: report("fixed offset (glue)", glue), standing: report("standing still", still) };
// 쿠션별
const byCushion: Record<string, unknown> = {};
for (const [name, lo, hi] of [["press (<2)", -9, 2], ["2-5", 2, 5], ["off (>=5)", 5, 99]] as [string, number, number][]) {
  const idx = test.map((p, i) => i).filter((i) => { const c = test[i].def[0].y - test[i].rec[0].y; return c >= lo && c < hi; });
  const e = idx.map((i) => posErr(test[i], sims[i])), s = sepOf(sims);
  byCushion[name] = { n: idx.length, pos_mean: +mean(e).toFixed(3), sep_sim_p50: +quantile(idx.map((i) => s[i]), 0.5).toFixed(3), sep_real_p50: +quantile(idx.map((i) => sepReal[i]), 0.5).toFixed(3) };
  console.log(`  cushion ${name.padEnd(10)} n=${String(idx.length).padStart(4)}  pos ${mean(e).toFixed(2)}  sep p50 sim ${quantile(idx.map((i) => s[i]), 0.5).toFixed(2)} vs real ${quantile(idx.map((i) => sepReal[i]), 0.5).toFixed(2)}`);
}
if (!process.argv.includes("--eval")) {
  writeFileSync(new URL("params/man_coverage.json", root), JSON.stringify({
    note: "대인 수비 규칙. sim/src/coverage_fit.ts가 실제 리시버-코너백 쌍(2021 시즌, PFF Man 플레이)의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 초, 야드, yd/s.",
    rule, n_fit: fitSet.length, n_held_out: test.length,
    real_sep_at_pass: { mean: +mean(sepReal).toFixed(3), p25: +quantile(sepReal, 0.25).toFixed(3), p50: +quantile(sepReal, 0.5).toFixed(3), p75: +quantile(sepReal, 0.75).toFixed(3) },
    held_out: result, by_cushion: byCushion }, null, 2) + "\n");
  console.log("wrote params/man_coverage.json");
}
