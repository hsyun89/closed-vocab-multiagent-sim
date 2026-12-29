// QB가 무엇을 보고 던지는가(N43의 E1, E2, E3)를 실제의 분포에 맞춘다. 성공률과 야드는 손실에 넣지 않는다.
// 손실 L = 도착점 0~10, 10~20, 20야드 너머마다 도착 때의 거리의 분위수 다섯의 차의 평균(세 칸의 평균) ÷ 0.5야드
//        + 도착점의 네 칸의 몫의 차의 평균 ÷ 5%p + 던지는 시각의 분위수 다섯의 차의 평균 ÷ 0.3초. 같은 플레이의 실제와 견준다.
// 사용법: node src/qbsight_fit.ts --part=0/3        격자의 3분의 1 (플레이의 4분의 1, 시드 하나)
//         node src/qbsight_fit.ts --full="r;e1:1.5,1.5"   고른 것을 모두와 시드 1~4로
import { check, judge, loadDropbacks, LOS, type PassCase, type Run } from "./pass_check.ts";
import { engineOf } from "./passengine.ts";
import { mean, quantile } from "./realroutes.ts";
import type { Vec } from "./types.ts";

export interface Aim { depth: number; sep: number }
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), Q5 = [0.1, 0.25, 0.5, 0.75, 0.9];
/** 실제의 던진 패스의 도착점의 깊이와, 가장 가까운 커버리지 수비수까지의 거리 */
export const realAims = (cases: PassCase[]): (Aim & { ok: boolean })[] => cases.flatMap((c) => {
  const d = c.real, A = d.arrive, rec = d.target == null ? undefined : c.who.get(`O${d.offense.findIndex((p) => p.id === d.target) + 1}`)?.path;
  if (d.res === "S" || A == null || !rec?.[A]) return [];
  const cover = [...c.who.values()].filter((w) => (w.group === "man" || w.group === "zone") && w.path[A]);
  return [{ depth: rec[A].y - LOS, sep: Math.min(...cover.map((w) => dist(w.path[A], rec[A]))), ok: d.res === "C" }];
});
export const simAims = (run: Pick<Run, "sim">): (Aim & { ok: boolean })[] => run.sim.flat().flatMap((r) => (!r.sack && r.air !== undefined ? [{ depth: r.air, sep: r.sepArrival!, ok: r.result === "C" }] : []));
export const CUTS = [[-99, 0], [0, 10], [10, 20], [20, 99]] as const;
export const inCut = <T extends { depth: number }>(v: T[], [lo, hi]: readonly [number, number]) => v.filter((x) => x.depth >= lo && x.depth < hi);
const gap = (a: number[], b: number[]) => mean(Q5.map((p) => Math.abs(quantile(a, p) - quantile(b, p))));
export function sightLoss(real: Aim[], sim: Aim[], realT: number[], simT: number[]) {
  const sep = mean(CUTS.slice(1).map((c) => gap(inCut(real, c).map((x) => x.sep), inCut(sim, c).map((x) => x.sep)))), share = mean(CUTS.map((c) => Math.abs(inCut(real, c).length / real.length - inCut(sim, c).length / sim.length))), time = gap(realT, simT);
  return { L: sep / 0.5 + share / 0.05 + time / 0.3, sep, share, time };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/qbsight_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), file = arg("data") ?? "pass_dropbacks_2018_fit";
  if (file.includes("held")) throw new Error("남긴 절반은 pass_judge.ts로만 연다");
  const all = loadDropbacks("arrive", `data/derived/${file}.json`).cases, times = (r: Pick<Run, "real" | "sim">) => [r.real, r.sim.flat()].map((v) => v.filter((x) => !x.sack).map((x) => x.endFrame / 10));
  const one = (cases: PassCase[], name: string, seeds: number[]) => { const r = check(cases, seeds, "break", engineOf(name)), [a, b] = times(r); return { r, l: sightLoss(realAims(cases), simAims(r), a, b) }; };
  const text = (l: ReturnType<typeof sightLoss>) => `거리 ${l.sep.toFixed(2)} 몫 ${(100 * l.share).toFixed(1)}%p 시각 ${l.time.toFixed(2)}`;
  if (arg("full")) for (const name of arg("full")!.split(";")) {
    const { r, l } = one(all, name, [1, 2, 3, 4]), j = judge(r), R = realAims(all), S = simAims(r), pct = (x: number) => (100 * x).toFixed(1), q = (v: Aim[]) => Q5.map((p) => quantile(v.map((x) => x.sep), p).toFixed(1)).join("/");
    console.log(`${name.padEnd(12)} L ${l.L.toFixed(3)} (${text(l)})  성공률 ${pct(j.sim.completion)} (${pct(j.real.completion)})  야드 ${j.sim.yards.toFixed(2)} (${j.real.yards.toFixed(2)})  인터셉트 ${pct(j.sim.interception)} (${pct(j.real.interception)})  색 ${pct(j.sim.sack)} (${pct(j.real.sack)})  압박 ${pct(j.sim.pressure)} (${pct(j.real.pressure)})`);
    CUTS.forEach((c) => { const a = inCut(R, c), b = inCut(S, c); console.log(`    ${c[0]}~${c[1]}: 몫 ${pct(a.length / R.length)} / ${pct(b.length / S.length)}  성공률 ${pct(mean(a.map((x) => +x.ok)))} / ${pct(mean(b.map((x) => +x.ok)))}  거리 ${q(a)} / ${q(b)}`); });
  } else {
    const [k, m] = (arg("part") ?? "0/1").split("/").map(Number), quick = all.filter((_, i) => i % 4 === 0), grid = ["r"];
    for (const o of [1, 1.5, 2, 2.5]) for (const s of [0.5, 1, 1.5, 2, 3]) grid.push(`e1:${s},${o}`);
    for (const o of [1, 1.5, 2, 2.5, 3, 3.5]) grid.push(`e2:${o}`);
    for (const o of [1.5, 2, 2.5, 3]) for (const s of [0.5, 1, 1.5, 2]) grid.push(`e3:${s},${o}`);
    grid.forEach((name, i) => { if (i % m !== k) return; const { l } = one(quick, name, [101]); console.log(`${l.L.toFixed(3)}\t${name}\t${text(l)}`); });
  }
}
