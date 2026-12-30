// QB의 고르는 규칙(N40의 Q0, Q1, Q2)을 실제의 분포에 맞춘다. 야드와 성공률은 손실에 넣지 않는다 (그 둘은 판정에 쓴다).
// 손실 L = 던진 곳의 깊이 ÷ 1.5야드 + 도착 때의 거리 ÷ 0.5야드 + 던지는 시각 ÷ 0.3초 (저마다 분위수 다섯의 차의 절댓값의 평균).
// 앞의 둘은 2018 시즌의 맞추는 절반(params/pass_result.json), 셋째는 같은 플레이의 실제와 견준다. 플레이는 2021 시즌의 맞추는 절반 (pass_check.ts).
// 사용법: node src/qbchoice_fit.ts --part=0/3   격자의 3분의 1 (플레이의 4분의 1, 시드 하나)
//         node src/qbchoice_fit.ts --full="0.6,0.4,1;0.6,0.4"   고른 것을 플레이 모두와 시드 넷으로
import { readFileSync } from "node:fs";
import { ruleEngine } from "./engine.ts";
import { check, judge, loadDropbacks, type PassCase } from "./pass_check.ts";
import { N39_PASS } from "./passengine.ts";
import { qbCandidate } from "./qb.ts";
import { localPath, mean, quantile } from "./realroutes.ts";

type Cand = { pOpen?: number; readDwell?: number; readNoise?: number };
const Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], T = JSON.parse(readFileSync(localPath("params/pass_result.json"), "utf8")).fit_half_targets_p10_p25_p50_p75_p90 as { depth_at_arrival: number[]; separation_at_arrival: number[] };
export function choiceLoss(run: ReturnType<typeof check>) {
  const thrown = run.sim.flat().filter((r) => !r.sack && r.air !== undefined), real = run.real.filter((r) => !r.sack), gap = (v: number[], t: number[]) => mean(Q5.map((p, i) => Math.abs(quantile(v, p) - t[i])));
  const depth = gap(thrown.map((r) => r.air!), T.depth_at_arrival), sep = gap(thrown.map((r) => r.sepArrival!), T.separation_at_arrival), time = gap(run.sim.flat().filter((r) => !r.sack).map((r) => r.endFrame / 10), Q5.map((p) => quantile(real.map((r) => r.endFrame / 10), p)));
  return { L: depth / 1.5 + sep / 0.5 + time / 0.3, depth, sep, time };
}
const name = (c: Cand) => (c.pOpen === undefined ? "Q0" : `${c.readNoise ? "Q2" : "Q1"} ${[c.pOpen, c.readDwell, c.readNoise].filter((x) => x !== undefined).join(",")}`);
const run = (cases: PassCase[], c: Cand, seeds: number[]) => check(cases, seeds, "break", ruleEngine({ ...N39_PASS, qbRule: qbCandidate(c) }));

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/qbchoice_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), all = loadDropbacks(), fit = all.cases.filter((_, i) => !all.held[i]);
  const full = arg("full");
  if (full !== undefined) for (const s of full.split(";")) {
    const [pOpen, readDwell, readNoise] = s === "Q0" ? [] : s.split(",").map(Number), c = { ...(pOpen === undefined ? {} : { pOpen, readDwell }), ...(readNoise ? { readNoise } : {}) }, r = run(fit, c, [1, 2, 3, 4]), l = choiceLoss(r), j = judge(r);
    console.log(`${name(c).padEnd(18)} L ${l.L.toFixed(3)} (깊이 ${l.depth.toFixed(2)}, 거리 ${l.sep.toFixed(2)}, 시각 ${l.time.toFixed(2)})  성공률 ${(100 * j.sim.completion).toFixed(1)}/${(100 * j.real.completion).toFixed(1)}  야드 ${j.sim.yards.toFixed(2)}/${j.real.yards.toFixed(2)}  통과 ${Object.entries(j.pass).filter(([, v]) => v).map(([k]) => k).join(" ")}`);
  } else {
    const [k, m] = (arg("part") ?? "0/1").split("/").map(Number), quick = fit.filter((_, i) => i % 4 === 0), grid: Cand[] = [{}];
    for (let p = 45; p <= 80; p += 5) for (const readDwell of [0.3, 0.4, 0.5]) for (const readNoise of [undefined, 0.5, 1, 1.5, 2]) grid.push({ pOpen: p / 100, readDwell, ...(readNoise ? { readNoise } : {}) });
    grid.forEach((c, i) => { if (i % m !== k) return; const l = choiceLoss(run(quick, c, [101])); console.log(`${l.L.toFixed(3)}\t${name(c)}\t깊이 ${l.depth.toFixed(2)} 거리 ${l.sep.toFixed(2)} 시각 ${l.time.toFixed(2)}`); });
  }
}
