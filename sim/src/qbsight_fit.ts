// QB가 무엇을 보고 던지는가(N43의 E1, E2, E3)를 실제의 분포에 맞춘다. 성공률과 야드는 손실에 넣지 않는다.
// 손실 L = 도착점 0~10, 10~20, 20야드 너머마다 도착 때의 거리의 분위수 다섯의 차의 평균(세 칸의 평균) ÷ 0.5야드
//        + 도착점의 네 칸의 몫의 차의 평균 ÷ 5%p + 던지는 시각의 분위수 다섯의 차의 평균 ÷ 0.3초. 같은 플레이의 실제와 견준다.
// 사용법: node src/qbsight_fit.ts --part=0/3        격자의 3분의 1 (플레이의 4분의 1, 시드 하나). N44의 격자는 --grid=n44 --scatter=<값>
//         node src/qbsight_fit.ts --scatter-fit      reactScatter를 부품에서 정한다 (N44)
//         node src/qbsight_fit.ts --l2=<pass_judge.ts의 결과 파일들, 쉼표로>   L과, 지역과 대인에서 따로 내어 평균한 L2 (N46)
//         node src/qbsight_fit.ts --full="r;e1:1.5,1.5"   고른 것을 모두와 시드 1~4로
import { readFileSync } from "node:fs";
import { breakOnBall, DEFAULT_BALL_RULE } from "./ballreact.ts";
import { check, judge, loadDropbacks, LOS, type PassCase, type PlayRow, type Run } from "./pass_check.ts";
import { engineOf } from "./passengine.ts";
import { rng } from "./protection.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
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
  if (arg("l2")) {
    const by = new Map(all.map((c) => [`${c.real.g}-${c.real.p}`, c])), pct = (x: number) => (100 * x).toFixed(1);
    const out = arg("l2")!.split(",").map((f) => {
      const run = JSON.parse(readFileSync(f, "utf8")) as { name: string; real: PlayRow[]; sim: PlayRow[][]; plays: { g: number; p: number; type: string }[] };
      const part = (t?: string) => { const idx = run.plays.flatMap((p, i) => (!t || p.type === t ? [i] : [])), cut = { real: idx.map((i) => run.real[i]), sim: idx.map((i) => run.sim[i]) }, [a, b] = times(cut), cs = idx.map((i) => by.get(`${run.plays[i].g}-${run.plays[i].p}`)!), R = realAims(cs), S = simAims(cut), band = (v: typeof R) => inCut(v, CUTS[2]);
        return { l: sightLoss(R, S, a, b), done: [mean(cut.real.filter((x) => !x.sack).map((x) => +(x.result === "C"))), mean(cut.sim.flat().filter((x) => !x.sack).map((x) => +(x.result === "C")))], yards: [mean(cut.real.map((x) => x.yards)), mean(cut.sim.flat().map((x) => x.yards))], share: [band(R).length / R.length, band(S).length / S.length], mid: [mean(band(R).map((x) => +x.ok)), mean(band(S).map((x) => +x.ok))], sack: [mean(cut.real.map((x) => +x.sack)), mean(cut.sim.flat().map((x) => +x.sack))] }; };
      return { name: run.name, all: part(), zone: part("Zone"), man: part("Man") }; }).map((o) => ({ ...o, L2: (o.zone.l.L + o.man.l.L) / 2 })).sort((a, b) => a.L2 - b.L2);
    for (const o of out) { console.log(`L2 ${o.L2.toFixed(3)}  L ${o.all.l.L.toFixed(3)}  ${o.name}`); for (const [n, x] of [["모두", o.all], ["지역", o.zone], ["대인", o.man]] as const) console.log(`    ${n} ${x.l.L.toFixed(3)} (${text(x.l)})  성공률 ${pct(x.done[1])} (${pct(x.done[0])})  야드 ${x.yards[1].toFixed(2)} (${x.yards[0].toFixed(2)})  10~20: 몫 ${pct(x.share[1])} (${pct(x.share[0])}) 성공률 ${pct(x.mid[1])} (${pct(x.mid[0])})  색 ${pct(x.sack[1])} (${pct(x.sack[0])})`); }
  } else if (process.argv.includes("--scatter-fit")) {
    // reactScatter를 부품에서 정한다 (N44): 실제의 던지는 순간에서 이어, 타깃의 도착 때의 거리가 빗나감 없는 계산과 얼마나 다른가
    const rows = all.flatMap((c, i) => { const d = c.real, T = d.throw, A = d.arrive, rec = d.target == null ? undefined : c.who.get(`O${d.offense.findIndex((p) => p.id === d.target) + 1}`)?.path; if (d.res === "S" || A == null || A <= T || !rec?.[A]) return [];
      const aim = rec[A], cov = [...c.who].filter(([, w]) => (w.group === "man" || w.group === "zone") && w.path[A]).map(([s, w]) => ({ path: w.path, lim: limits[POSITION_GROUP[d.defense[+s.slice(1) - 1].pos]] }));
      const go = (s: number, u: () => number) => Math.min(...cov.map(({ path, lim }) => { const p = path[T], q = path[T - 1], r = s * Math.sqrt(-2 * Math.log(1 - u())), a = 2 * Math.PI * u(), far = dist(p, aim) > DEFAULT_BALL_RULE.breakRange;
        const e = breakOnBall(p, { x: (p.x - q.x) / 0.1, y: (p.y - q.y) / 0.1 }, far ? aim : { x: aim.x + r * Math.cos(a), y: aim.y + r * Math.sin(a) }, A - T, lim, { ...DEFAULT_BALL_RULE, breakRange: far ? DEFAULT_BALL_RULE.breakRange : Infinity }); return dist(e[e.length - 1], aim); }));
      const base = go(0, () => 0); return [{ depth: aim.y - LOS, real: Math.min(...cov.map((w) => dist(w.path[A], aim))) - base, sim: (x: number) => [1, 2, 3, 4].map((sd) => go(x * (A - T) * 0.1, rng((sd * 100003 + i) >>> 0)) - base) }]; });
    const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(mean(v.map((x) => (x - m) ** 2))); }, cut = CUTS.slice(1).map((c) => inCut(rows, c)), real = cut.map((v) => sd(v.map((r) => r.real)));
    console.log(`실제 − 계산의 표준편차 (0~10, 10~20, 20~): ${real.map((x) => x.toFixed(2)).join(" / ")}, 평균 ${cut.map((v) => mean(v.map((r) => r.real)).toFixed(2)).join(" / ")}`);
    for (let x = 0.2; x < 2.05; x += 0.2) { const o = cut.map((v) => v.flatMap((r) => r.sim(x))), s = o.map(sd); console.log(`${x.toFixed(1)}  ${s.map((y) => y.toFixed(2)).join(" / ")}  평균 ${o.map((v) => mean(v).toFixed(2)).join(" / ")}  차 ${(Math.abs(s[0] - real[0]) + Math.abs(s[1] - real[1])).toFixed(3)}`); }
  } else if (arg("full")) for (const name of arg("full")!.split(";")) {
    const { r, l } = one(all, name, [1, 2, 3, 4]), j = judge(r), R = realAims(all), S = simAims(r), pct = (x: number) => (100 * x).toFixed(1), q = (v: Aim[]) => Q5.map((p) => quantile(v.map((x) => x.sep), p).toFixed(1)).join("/");
    console.log(`${name.padEnd(12)} L ${l.L.toFixed(3)} (${text(l)})  성공률 ${pct(j.sim.completion)} (${pct(j.real.completion)})  야드 ${j.sim.yards.toFixed(2)} (${j.real.yards.toFixed(2)})  인터셉트 ${pct(j.sim.interception)} (${pct(j.real.interception)})  색 ${pct(j.sim.sack)} (${pct(j.real.sack)})  압박 ${pct(j.sim.pressure)} (${pct(j.real.pressure)})`);
    CUTS.forEach((c) => { const a = inCut(R, c), b = inCut(S, c); console.log(`    ${c[0]}~${c[1]}: 몫 ${pct(a.length / R.length)} / ${pct(b.length / S.length)}  성공률 ${pct(mean(a.map((x) => +x.ok)))} / ${pct(mean(b.map((x) => +x.ok)))}  거리 ${q(a)} / ${q(b)}`); });
  } else {
    const [k, m] = (arg("part") ?? "0/1").split("/").map(Number), quick = all.filter((_, i) => i % 4 === 0), grid = ["r"];
    for (const o of [1, 1.5, 2, 2.5]) for (const s of [0.5, 1, 1.5, 2, 3]) grid.push(`e1:${s},${o}`);
    for (const o of [1, 1.5, 2, 2.5, 3, 3.5]) grid.push(`e2:${o}`);
    for (const o of [1.5, 2, 2.5, 3]) for (const s of [0.5, 1, 1.5, 2]) grid.push(`e3:${s},${o}`);
    if (arg("grid")?.includes(":")) grid.splice(0, grid.length, ...arg("grid")!.split(";"));
    if (arg("grid") === "n44") { const x = +arg("scatter")!; grid.length = 0; grid.push("r", `f2:${x}`); for (const o of [1.5, 2, 2.5, 3]) for (const d of [0.4, 0.7, 1, 1.3]) grid.push(`f1:${o},${d}`, `f3:${o},${d},${x}`); }
    grid.forEach((name, i) => { if (i % m !== k) return; const { l } = one(quick, name, [101]); console.log(`${l.L.toFixed(3)}\t${name}\t${text(l)}`); });
  }
}
