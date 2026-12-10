// 공이 뜬 뒤 수비수의 반응 규칙을 실제 패스에 맞추고 검증한다.
// 던지는 순간의 실제 위치와 속도에서 시작해 공이 도착할 때까지 시뮬레이션한다. 패스의 절반으로 맞추고 나머지로 잰다.
// 사용법: node src/ballreact_fit.ts [--eval]
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { breakOnBall, DEFAULT_BALL_RULE, type BallRule } from "./ballreact.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Sample { res: string; aim: [number, number]; rec: [number, number][]; defs: { pos: string; path: [number, number][] }[] }
const raw: Sample[] = JSON.parse(readFileSync(localPath("data/derived/ball_reaction_samples.json"), "utf8"));
const v = (p: [number, number]): Vec => ({ x: p[0], y: p[1] });
const limFor = (pos: string) => (pos === "CB" ? limits.CB : /S|DB/.test(pos) ? limits.S : limits.LB);
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
// path[0]은 던지기 한 프레임 전, path[1]이 던지는 순간
const sim = (s: Sample, rule: BallRule) => s.defs.map((d) => {
  const p0 = v(d.path[0]), p1 = v(d.path[1]);
  return breakOnBall(p1, { x: (p1.x - p0.x) / 0.1, y: (p1.y - p0.y) / 0.1 }, v(s.aim), d.path.length - 2, limFor(d.pos), rule);
});
// 손실: 수비수 위치 오차 + 타깃과 가장 가까운 수비수 사이 거리의 오차 (뒤쪽이 패스 결과를 정하므로 같이 본다)
const last = <T,>(a: T[]) => a[a.length - 1];
const loss = (rule: BallRule, set: Sample[]) => mean(set.map((s) => {
  const paths = sim(s, rule), rec = v(last(s.rec));
  const pe = mean(paths.map((p, i) => dist(last(p), v(last(s.defs[i].path)))));
  return pe + Math.abs(Math.min(...paths.map((p) => dist(last(p), rec))) - Math.min(...s.defs.map((d) => dist(v(last(d.path)), rec))));
}));

let rule: BallRule = { ...DEFAULT_BALL_RULE };
const fitSet = raw.filter((_, i) => i % 2 === 0), test = raw.filter((_, i) => i % 2 === 1);
if (!process.argv.includes("--eval")) {
  const quick = fitSet.filter((_, i) => i % 4 === 0);
  const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
  const grids: Partial<Record<keyof BallRule, number[]>> = { reactionDelay: grid(0, 0.8, 0.05), accelScale: grid(0.3, 1.2, 0.1), gain: grid(0.5, 6, 0.5), breakRange: grid(4, 20, 2) };
  let best = loss(rule, quick);
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const k of Object.keys(grids) as (keyof BallRule)[])
      for (const x of grids[k]!) { const c = { ...rule, [k]: x }; const l = loss(c, quick); if (l < best - 1e-6) { best = l; rule = c; } }
    console.log(`sweep ${sweep + 1}: ${best.toFixed(3)} yd  ${JSON.stringify(rule)}`);
  }
}
const real = (s: Sample) => s.defs.map((d) => d.path.slice(1).map(v));
const variants: [string, (s: Sample) => Vec[][]][] = [
  ["ball reaction rule", (s) => sim(s, rule)],
  ["keeps going as before", (s) => sim(s, { ...rule, breakRange: -1 })],
  ["runs to the ball at once", (s) => sim(s, { ...rule, reactionDelay: 0, breakRange: 99 })],
];
console.log(`\nheld-out: ${test.length} passes, ${test.reduce((a, s) => a + s.defs.length, 0)} defenders`);
const result: Record<string, unknown> = {};
const q3 = (a: number[]) => [0.25, 0.5, 0.75].map((p) => +quantile(a, p).toFixed(2));
const sepOf = (s: Sample, paths: Vec[][]) => Math.min(...paths.map((p) => dist(p[p.length - 1], v(s.rec[s.rec.length - 1]))));
const sepReal = test.map((s) => sepOf(s, real(s)));
for (const [name, f] of variants) {
  const end: number[] = [], sep: number[] = [];
  for (const s of test) { const paths = f(s), r = real(s); paths.forEach((p, i) => end.push(dist(p[p.length - 1], r[i][r[i].length - 1]))); sep.push(sepOf(s, paths)); }
  const ma = mean(sep), mb = mean(sepReal); let nn = 0, da = 0, db = 0;
  sep.forEach((x, i) => { nn += (x - ma) * (sepReal[i] - mb); da += (x - ma) ** 2; db += (sepReal[i] - mb) ** 2; });
  const o = { position_error_at_arrival: +mean(end).toFixed(3), separation_at_arrival_p25_p50_p75: q3(sep), separation_abs_error: +mean(sep.map((x, i) => Math.abs(x - sepReal[i]))).toFixed(3), corr: +(nn / Math.sqrt(da * db)).toFixed(3) };
  result[name] = o;
  console.log(`${name.padEnd(26)} defender position error at arrival ${o.position_error_at_arrival.toFixed(2)} yd   separation at arrival ${o.separation_at_arrival_p25_p50_p75.join(" / ")}  abs error ${o.separation_abs_error.toFixed(2)}  r=${o.corr.toFixed(2)}`);
}
console.log(`${"real".padEnd(26)} ${" ".repeat(46)}separation at arrival ${q3(sepReal).join(" / ")}`);
if (!process.argv.includes("--eval")) {
  writeFileSync(new URL("params/ball_reaction.json", root), JSON.stringify({
    note: "공이 뜬 뒤 수비수의 반응 규칙. sim/src/ballreact_fit.ts가 2018 시즌 패스의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 초, 야드.",
    rule, n_fit: fitSet.length, n_held_out: test.length, held_out: { real_separation_at_arrival_p25_p50_p75: q3(sepReal), ...result } }, null, 2) + "\n");
  console.log("wrote params/ball_reaction.json");
}
