// 지역 수비 규칙을 실제 궤적에 맞추고 검증한다.
// 리시버는 실제 궤적 그대로, 수비수는 실제 시작 위치에서 시뮬레이션한다. 플레이의 절반으로 맞추고 나머지로 잰다.
// 사용법: node src/zone_fit.ts [--eval]
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_ZONE_RULE, playZone, ZONE_ROLES, type ZoneRule } from "./zone.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Sample { coverage: string; receivers: [number, number][][]; defenders: { role: string; lined: string; pos: [number, number][] }[] }
const raw: Sample[] = JSON.parse(readFileSync(localPath("data/derived/zone_samples.json"), "utf8"));
const v = (p: [number, number][]): Vec[] => p.map(([depth, x]) => ({ x, y: depth }));
const key = (c: string) => (c === "Cover-2" ? "cover2" : "cover3");
const limFor = (lined: string) => (/CB/.test(lined) ? limits.CB : /FS|SS/.test(lined) ? limits.S : limits.LB);
const plays = raw.map((s, i) => ({ cov: key(s.coverage), recs: s.receivers.map(v), defs: s.defenders.map((d) => ({ role: d.role, lim: limFor(d.lined), pos: v(d.pos) })), heldOut: i % 2 === 1 }));
type Play = (typeof plays)[number];
const origin = { x: 0, y: 0 };
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const errOf = (real: Vec[], sim: Vec[]) => mean(sim.map((p, i) => dist(p, real[i])));
const simPlay = (p: Play, rule: ZoneRule) => p.defs.map((d) => playZone(p.recs, d.pos[0], ZONE_ROLES[p.cov][d.role], origin, d.lim, rule));
const loss = (rule: ZoneRule, set: Play[]) => mean(set.flatMap((p) => simPlay(p, rule).map((s, i) => errOf(p.defs[i].pos, s))));

let rule: ZoneRule = { ...DEFAULT_ZONE_RULE };
const fitSet = plays.filter((p) => !p.heldOut), test = plays.filter((p) => p.heldOut);
if (!process.argv.includes("--eval")) {
  const quick = fitSet.filter((_, i) => i % 3 === 0);
  const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
  const grids: Partial<Record<keyof ZoneRule, number[]>> = {
    readDelay: grid(0, 1.4, 0.1), gain: grid(0.25, 4, 0.25), dropSpeed: grid(1.5, 8, 0.5), anchorToStart: grid(0, 1, 0.25),
    matchRadius: grid(0, 12, 1), matchWeight: grid(0, 1, 0.1), deepWidth: grid(2, 14, 2), deepCushion: grid(0, 8, 0.5), deepWeight: grid(0, 1, 0.1),
  };
  let best = loss(rule, quick);
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const k of Object.keys(grids) as (keyof ZoneRule)[])
      for (const x of grids[k]!) { const c = { ...rule, [k]: x }; const l = loss(c, quick); if (l < best - 1e-6) { best = l; rule = c; } }
    console.log(`sweep ${sweep + 1}: ${best.toFixed(3)} yd  ${JSON.stringify(rule)}`);
  }
}

const variants: [string, (p: Play) => Vec[][]][] = [
  ["zone rule", (p) => simPlay(p, rule)],
  ["drop to spot only", (p) => simPlay(p, { ...rule, matchWeight: 0, deepWeight: 0, deepCushion: -99 })],
  ["standing still", (p) => p.defs.map((d) => d.pos.map(() => d.pos[0]))],
];
console.log(`\nheld-out: ${test.length} plays (${test.filter((p) => p.cov === "cover2").length} Cover 2, ${test.filter((p) => p.cov === "cover3").length} Cover 3). defender same-time position error (yd)`);
const result: Record<string, unknown> = {};
for (const [name, f] of variants) {
  const rows = test.flatMap((p) => f(p).map((s, i) => ({ cov: p.cov, role: p.defs[i].role, deep: ZONE_ROLES[p.cov][p.defs[i].role].deep, e: errOf(p.defs[i].pos, s), end: dist(s[s.length - 1], p.defs[i].pos[p.defs[i].pos.length - 1]) })));
  const m = (sel: (r: (typeof rows)[number]) => boolean) => +mean(rows.filter(sel).map((r) => r.e)).toFixed(3);
  const o = { all: m(() => true), p90: +quantile(rows.map((r) => r.e), 0.9).toFixed(3), at_throw: +mean(rows.map((r) => r.end)).toFixed(3),
    cover2: m((r) => r.cov === "cover2"), cover3: m((r) => r.cov === "cover3"), deep: m((r) => r.deep), underneath: m((r) => !r.deep) };
  result[name] = o;
  console.log(`${name.padEnd(20)} mean ${o.all.toFixed(2)}  p90 ${o.p90.toFixed(2)}  at the throw ${o.at_throw.toFixed(2)}   Cover 2 ${o.cover2.toFixed(2)}  Cover 3 ${o.cover3.toFixed(2)}   deep ${o.deep.toFixed(2)}  underneath ${o.underneath.toFixed(2)}`);
}
// 리시버가 얼마나 열리는가: 패스 순간 각 리시버와 가장 가까운 수비수의 거리
const sepReal: number[] = [], sepSim: number[] = [];
for (const p of test) {
  const sim = simPlay(p, rule), last = p.recs[0].length - 1;
  for (const r of p.recs) {
    if (r[last].y < 1) continue; // 스크리미지 라인을 넘지 않은 리시버는 뺀다
    sepReal.push(Math.min(...p.defs.map((d) => dist(d.pos[last], r[last]))));
    sepSim.push(Math.min(...sim.map((s) => dist(s[last], r[last]))));
  }
}
const q3 = (a: number[]) => [0.25, 0.5, 0.75].map((p) => quantile(a, p).toFixed(2)).join(" / ");
const corr = (() => { const ma = mean(sepSim), mb = mean(sepReal); let n = 0, da = 0, db = 0; sepSim.forEach((x, i) => { n += (x - ma) * (sepReal[i] - mb); da += (x - ma) ** 2; db += (sepReal[i] - mb) ** 2; }); return n / Math.sqrt(da * db); })();
console.log(`receiver separation from the nearest zone defender at the throw (p25 / p50 / p75): real ${q3(sepReal)}   sim ${q3(sepSim)}   r=${corr.toFixed(2)}  n=${sepReal.length}`);
if (!process.argv.includes("--eval")) {
  writeFileSync(new URL("params/zone_coverage.json", root), JSON.stringify({
    note: "지역 수비 규칙. sim/src/zone_fit.ts가 실제 Cover 2, Cover 3 플레이(2021 시즌)의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 초, 야드, yd/s.",
    rule, n_fit: fitSet.length, n_held_out: test.length, held_out_position_error: result,
    separation_at_throw: { real_p25_p50_p75: [0.25, 0.5, 0.75].map((p) => +quantile(sepReal, p).toFixed(2)), sim_p25_p50_p75: [0.25, 0.5, 0.75].map((p) => +quantile(sepSim, p).toFixed(2)), corr: +corr.toFixed(3) } }, null, 2) + "\n");
  console.log("wrote params/zone_coverage.json");
}
