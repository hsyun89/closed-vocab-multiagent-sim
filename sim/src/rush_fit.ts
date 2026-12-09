// 패스 러시 규칙을 실제 궤적에 맞추고 검증한다.
// QB는 실제 궤적 그대로 두고, 러셔와 블로커를 실제 시작 위치와 실제 블록 배정으로 시뮬레이션한다.
// 사용법: node src/rush_fit.ts [--eval]
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUSH_RULE, drawShedAfter, rng, stepRush, type Blocker, type RushClass, type RushRule, type Rusher } from "./protection.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Sample { qb: [number, number][]; sacked: boolean; rushers: { cls: RushClass; pos: [number, number][]; blockers: number[] }[]; blockers: { pos: [number, number][]; lined: string }[] }
const raw: Sample[] = JSON.parse(readFileSync(localPath("data/derived/rush_samples.json"), "utf8"));
const v = ([depth, lat]: [number, number]): Vec => ({ x: lat, y: depth });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const limOf = (c: RushClass) => (c === "interior" ? limits.DL : c === "edge" ? limits.EDGE : limits.LB);

/** 한 플레이를 돌려 러셔별 QB까지 거리(0.1초 간격)를 낸다. */
function run(s: Sample, rule: RushRule, block = true, seed?: number): { d: number[][]; pos: Vec[][] } {
  const random = seed === undefined ? undefined : rng(seed);
  const rushers: Rusher[] = s.rushers.map((r) => ({ pos: v(r.pos[0]), vel: { x: 0, y: 0 }, cls: r.cls, lim: limOf(r.cls), blockers: block ? r.blockers : [], shedAfter: random ? drawShedAfter(r.cls, rule, random) : undefined }));
  const blockers: Blocker[] = s.blockers.map((b) => ({ pos: v(b.pos[0]), vel: { x: 0, y: 0 }, lim: limits.OL }));
  const d = rushers.map((r) => [dist(r.pos, v(s.qb[0]))]), pos = rushers.map((r) => [{ ...r.pos }]);
  for (let k = 1; k < s.qb.length; k++) {
    for (let j = 0; j < 5; j++) {
      const a = v(s.qb[k - 1]), b = v(s.qb[k]), f = (j + 1) / 5;
      stepRush(rushers, blockers, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, rule, 0.02);
    }
    rushers.forEach((r, i) => { d[i].push(dist(r.pos, v(s.qb[k]))); pos[i].push({ ...r.pos }); });
  }
  return { d, pos };
}
const realD = (s: Sample) => s.rushers.map((r) => r.pos.map((p, k) => dist(v(p), v(s.qb[k]))));
const fitSet = raw.filter((_, i) => i % 2 === 0), test = raw.filter((_, i) => i % 2 === 1);

/** 블록된 러셔의 QB까지 거리 오차(시간 평균)의 평균 */
function loss(rule: RushRule, set: Sample[]): number {
  const e: number[] = [];
  for (const s of set) {
    const sim = run(s, rule).d, real = realD(s);
    s.rushers.forEach((r, i) => { if (r.blockers.length && r.cls !== "other") e.push(mean(sim[i].map((x, k) => Math.abs(x - real[i][k])))); });
  }
  return mean(e);
}

let rule: RushRule = JSON.parse(JSON.stringify(DEFAULT_RUSH_RULE));
if (!process.argv.includes("--eval")) {
  const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
  const quick = fitSet.filter((_, i) => i % 2 === 0);
  const knobs: [string, number[], (r: RushRule, x: number) => void][] = [
    ["set edge", grid(0.5, 4, 0.25), (r, x) => { r.setSpeed.edge = x; r.setSpeed.other = x; }],
    ["set interior", grid(0.5, 4, 0.25), (r, x) => { r.setSpeed.interior = x; }],
    ["hold edge", grid(2, 7, 0.25), (r, x) => { r.holdDistance.edge = x; r.holdDistance.other = x; }],
    ["hold interior", grid(2, 7, 0.25), (r, x) => { r.holdDistance.interior = x; }],
    ["push", grid(0, 1.5, 0.1), (r, x) => { r.pushSpeed = x; }],
    ["double team", grid(0.1, 1, 0.1), (r, x) => { r.doubleTeamFactor = x; }],
    ["contact", grid(0.8, 2, 0.1), (r, x) => { r.contact = x; }],
    ["gain", grid(1, 8, 1), (r, x) => { r.gain = x; }],
  ];
  let best = loss(rule, quick);
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const [, g, set] of knobs)
      for (const x of g) { const c: RushRule = JSON.parse(JSON.stringify(rule)); set(c, x); const l = loss(c, quick); if (l < best - 1e-6) { best = l; rule = c; } }
    console.log(`sweep ${sweep + 1}: ${best.toFixed(3)} yd  ${JSON.stringify(rule)}`);
  }
}

// 벗겨 내는 비율: 블록된 러셔가 패스 전에 QB 2야드 안으로 들어간 비율을 실제와 맞춘다 (포지션별)
const pressRate = (set: Sample[], cls: RushClass, dOf: (s: Sample, k: number) => number[][]) => {
  let n = 0, hit = 0;
  set.forEach((s, k) => { const d = dOf(s, k); s.rushers.forEach((r, i) => { if (r.blockers.length && r.cls === cls) { n++; if (Math.min(...d[i]) < rule.pressureRadius) hit++; } }); });
  return hit / n;
};
const SEEDS = [1, 2, 3];
const simRate = (set: Sample[], cls: RushClass, r: RushRule) => mean(SEEDS.map((sd) => pressRate(set, cls, (s, k) => run(s, r, true, sd * 100003 + k).d)));
const realRate = { edge: pressRate(raw, "edge", (s) => realD(s)), interior: pressRate(raw, "interior", (s) => realD(s)) };
if (!process.argv.includes("--eval")) {
  for (const cls of ["edge", "interior"] as const) {
    const target = pressRate(fitSet, cls, (s) => realD(s));
    let best = { rate: 0, err: Infinity };
    for (let rate = 0; rate <= 0.6001; rate += 0.02) {
      const c: RushRule = JSON.parse(JSON.stringify(rule)); c.shedRate[cls] = rate;
      const err = Math.abs(simRate(fitSet, cls, c) - target);
      if (err < best.err) best = { rate: +rate.toFixed(2), err };
    }
    rule.shedRate[cls] = best.rate;
    if (cls === "edge") rule.shedRate.other = best.rate;
    console.log(`shed rate ${cls}: ${best.rate}/s  (real pressure rate per blocked rusher ${(100 * target).toFixed(1)}%)`);
  }
}

// 검증
const free = (s: Sample) => run(s, rule, false).d;
const report = (name: string, simOf: (s: Sample, k: number) => number[][]) => {
  const e: number[] = [], byCls: Record<string, { sim: number[][]; real: number[][] }> = { edge: { sim: [], real: [] }, interior: { sim: [], real: [] } };
  let simPress = 0, simPressBlocked = 0;
  test.forEach((s, k) => {
    const sim = simOf(s, k), real = realD(s);
    s.rushers.forEach((r, i) => {
      if (!r.blockers.length || r.cls === "other") return;
      e.push(mean(sim[i].map((x, k) => Math.abs(x - real[i][k]))));
      byCls[r.cls].sim.push(sim[i]); byCls[r.cls].real.push(real[i]);
    });
    if (Math.min(...sim.map((d) => Math.min(...d))) < rule.pressureRadius) simPress++;
    if (Math.min(99, ...sim.filter((_, i) => s.rushers[i].blockers.length).map((d) => Math.min(...d))) < rule.pressureRadius) simPressBlocked++;
  });
  const curve = (c: string) => [0, 5, 10, 15, 20, 25, 30].map((k) => {
    const a = byCls[c].sim.filter((d) => d.length > k).map((d) => d[k]), b = byCls[c].real.filter((d) => d.length > k).map((d) => d[k]);
    return { t: k / 10, sim: +quantile(a, 0.5).toFixed(2), real: +quantile(b, 0.5).toFixed(2) };
  });
  const out = { dist_abs_err_mean: +mean(e).toFixed(3), pressure_share: +(simPress / test.length).toFixed(3), pressure_share_blocked_rushers: +(simPressBlocked / test.length).toFixed(3), edge: curve("edge"), interior: curve("interior") };
  console.log(`${name.padEnd(16)} rusher-to-QB distance error ${out.dist_abs_err_mean.toFixed(2)} yd   plays with pressure before the throw ${(100 * out.pressure_share).toFixed(0)}% (from blocked rushers only ${(100 * out.pressure_share_blocked_rushers).toFixed(0)}%)`);
  for (const c of ["edge", "interior"] as const) console.log(`   ${c.padEnd(8)} median distance  ` + out[c].map((p) => `${p.t.toFixed(1)}s ${p.sim.toFixed(1)}/${p.real.toFixed(1)}`).join("  "));
  return out;
};
const realPressBlocked = test.filter((s) => Math.min(99, ...realD(s).filter((_, i) => s.rushers[i].blockers.length).map((d) => Math.min(...d))) < rule.pressureRadius).length / test.length;
const realPress = test.filter((s) => Math.min(...realD(s).map((d) => Math.min(...d))) < rule.pressureRadius).length / test.length;
console.log(`\nheld-out: ${test.length} plays. median distance shown as sim/real. real plays with pressure before the throw: ${(100 * realPress).toFixed(0)}% (from blocked rushers only ${(100 * realPressBlocked).toFixed(0)}%)`);
const km = (dOf: (s: Sample, k: number) => number[][]) => {
  // 압박 없이 버틴 비율 (Kaplan-Meier). 패스를 던지면 중도절단. 블록된 러셔만 센다 (실제 데이터의 블록되지 않은 러셔는 대부분 늦게 들어오는 선수라 비교가 안 된다).
  const T = test.map((s) => (s.qb.length - 1) / 10);
  const tp = test.map((s, k) => { const d = dOf(s, k); for (let f = 0; f < s.qb.length; f++) if (Math.min(99, ...d.filter((_, i) => s.rushers[i].blockers.length).map((x) => x[f])) < rule.pressureRadius) return f / 10; return Infinity; });
  let surv = 1; const out: Record<string, number> = {};
  for (let f = 5; f <= 40; f++) {
    const t = f / 10, risk = T.filter((x, i) => Math.min(x, tp[i]) >= t - 1e-9).length, ev = tp.filter((x) => Math.abs(x - t) < 1e-9).length;
    if (risk) surv *= 1 - ev / risk;
    if (f % 5 === 0 && f >= 20) out[t.toFixed(1)] = +surv.toFixed(3);
  }
  return out;
};
const withShed = (s: Sample, k: number) => run(s, rule, true, 7 * 100003 + k).d;
const survival = { real: km((s) => realD(s)), rule_with_shedding: km(withShed), rule_without_shedding: km((s) => run(s, rule).d) };
console.log("no pressure yet (share of plays) at 2.0/2.5/3.0/3.5/4.0s:");
for (const [k, o] of Object.entries(survival)) console.log(`   ${k.padEnd(24)} ${Object.values(o).map((x) => (100 * x).toFixed(0).padStart(4) + "%").join(" ")}`);
console.log(`pressure rate per blocked rusher, held-out: edge sim ${(100 * simRate(test, "edge", rule)).toFixed(1)}% vs real ${(100 * pressRate(test, "edge", (s) => realD(s))).toFixed(1)}%, interior sim ${(100 * simRate(test, "interior", rule)).toFixed(1)}% vs real ${(100 * pressRate(test, "interior", (s) => realD(s))).toFixed(1)}%`);
const result = { survival_no_pressure_yet: survival, with_shedding: report("rule + shedding", withShed), rule_based: report("rush rule", (s) => run(s, rule).d), no_blocking: report("no blocking", free), standing: report("standing still", (s) => s.rushers.map((r) => s.qb.map((q) => dist(v(r.pos[0]), v(q))))) };
if (!process.argv.includes("--eval")) {
  writeFileSync(new URL("params/pass_rush.json", root), JSON.stringify({
    note: "패스 러시와 패스 프로텍션 규칙. sim/src/rush_fit.ts가 실제 플레이(2021 시즌 일반 드롭백)의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 야드, yd/s.",
    rule, n_fit: fitSet.length, n_held_out: test.length, real_pressure_share: +realPress.toFixed(3), real_pressure_share_blocked_rushers: +realPressBlocked.toFixed(3), held_out: result }, null, 2) + "\n");
  console.log("wrote params/pass_rush.json");
}
