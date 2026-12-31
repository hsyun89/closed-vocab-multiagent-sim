// 여러 엔진을 같은 드롭백에서 돌려 실제와의 차를 견준다 (N41의 판정). T1, T3~T7, T9의 차를 문턱으로 나눈 값의 평균과, 야드의 차의 부트스트랩.
// 사용법: node src/pass_judge.ts --data=<data/derived의 파일 이름들, 쉼표로> --engine=n39|q0|r|'{"readDelay":...}' [--seeds=1,2,3,4] [--fit21 | --held21] [--route-to=arrive] [--step=1] [--order=break|random|deep] --out=<저장소 밖의 파일>
//         node src/pass_judge.ts --compare=<파일들>     위의 결과 파일을 견준다 (첫 파일이 기준선)
//         node src/pass_judge.ts --depth=<K 꺾는 시각,K 아무렇게나,다른 엔진의 둘,...> --data=… --route-to=arrive     지역과 대인에서 깊이 던지는 몫의 차 (N48의 C)
//         node src/pass_judge.ts --conditions=<N39의 결과,다른 결과들> --data=<그 파일을 만든 자료> --route-to=arrive     N43의 조건 (가)(나)(다)와 경기를 다시 뽑은 1,000번 (N46). --versus=<그 차례의 번호>면 N47의 (라)(마)도
//         node src/pass_judge.ts --delta=<A 꺾는 시각>,<A 아무렇게나>,<B 꺾는 시각>,<B 아무렇게나>     B − A (실제와의 차가 얼마나 달라졌는가). 시드를 나눠 돌린 파일은 +로 잇는다 (N67)
import { readFileSync, writeFileSync } from "node:fs";
import { engineOf } from "./passengine.ts";
import { check, judge, loadDropbacks, routeArg, type PlayRow, type ReadOrder, type Run } from "./pass_check.ts";
import { mean } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { CUTS, inCut, realAims, simAims } from "./qbsight_fit.ts";

const TOL = { T1: 0.03, T2: 0.02, T3: 0.01, T4: 0.5, T5: 1.5, T6: 0.02, T7: 0.3, T8: 0.05, T9: 0.5 } as const;
/** 검사마다 실제와의 차 ÷ 문턱. 분위수가 여럿이면 가장 큰 것. */
export function scaled(run: Pick<Run, "real" | "sim">): Record<keyof typeof TOL, number> {
  const g = { sim: 0, still: 1, n: 1 }, { real: R, sim: S } = judge({ ...run, err: { qb: g, route: g, block: g, rush: g, man: g, zone: g }, order: "break", seeds: 0 }), far = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  const d = { T1: Math.abs(S.completion - R.completion), T2: Math.abs(S.sack - R.sack), T3: Math.abs(S.interception - R.interception), T4: Math.abs(S.yards - R.yards), T5: far(S.gainQ, R.gainQ), T6: Math.abs(S.twenty - R.twenty), T7: far(S.throwQ, R.throwQ), T8: Math.abs(S.pressure - R.pressure), T9: far(S.openQ, R.openQ) };
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v / TOL[k as keyof typeof TOL]])) as Record<keyof typeof TOL, number>;
}
/** scaled의 일곱을 경기마다의 무게로 빨리 다시 낸다 (경기를 다시 뽑기용). 무게가 모두 1이면 scaled와 같다. */
export function weighted(run: Pick<Run, "real" | "sim">, game: number[]): (w: number[]) => { done: number; yards: number; seven: number } {
  const G = Math.max(...game) + 1, side = (rows: { r: PlayRow; g: number }[]) => {
    const total = (f: (r: PlayRow) => number) => { const o = new Float64Array(G); for (const { r, g } of rows) o[g] += f(r); return (w: number[]) => o.reduce((s, x, g) => s + x * w[g], 0); }, line = (v: { x: number; g: number }[]) => { v.sort((a, b) => a.x - b.x); const x = v.map((e) => e.x), g = Int32Array.from(v, (e) => e.g);
      return (w: number[], ps: readonly number[]) => { let n = 0; for (const k of g) n += w[k]; const at = ps.map((p) => Math.min(n - 1, Math.floor(p * n))), out: number[] = []; for (let i = 0, c = 0; i < x.length && out.length < at.length; i++) { c += w[g[i]]; while (out.length < at.length && c > at[out.length]) out.push(x[i]); } return out; }; };
    const att = rows.filter(({ r }) => !r.sack), n = total(() => 1), a = total((r) => +!r.sack), c = total((r) => +(r.result === "C")), i = total((r) => +(r.result === "IN")), y = total((r) => r.yards), t = total((r) => +(r.yards >= 20));
    const gain = line(rows.filter(({ r }) => r.result === "C").map(({ r, g }) => ({ x: r.yards, g }))), time = line(att.map(({ r, g }) => ({ x: r.endFrame / 10, g }))), open = line(att.flatMap(({ r, g }) => r.open.map((o) => ({ x: o.d, g }))));
    return (w: number[]) => ({ done: c(w) / a(w), int: i(w) / a(w), yards: y(w) / n(w), twenty: t(w) / n(w), gain: gain(w, [0.1, 0.25, 0.5, 0.75, 0.9]), time: time(w, [0.1, 0.25, 0.5, 0.75, 0.9]), open: open(w, [0.25, 0.5, 0.75]) });
  };
  const R = side(run.real.map((r, i) => ({ r, g: game[i] }))), S = side(run.sim.flatMap((v, i) => v.map((r) => ({ r, g: game[i] })))), far = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  return (w) => { const a = R(w), b = S(w), done = Math.abs(a.done - b.done), yards = Math.abs(a.yards - b.yards); return { done, yards, seven: mean([done / TOL.T1, Math.abs(a.int - b.int) / TOL.T3, yards / TOL.T4, far(a.gain, b.gain) / TOL.T5, Math.abs(a.twenty - b.twenty) / TOL.T6, far(a.time, b.time) / TOL.T7, far(a.open, b.open) / TOL.T9]) }; };
}
export const SEVEN = ["T1", "T3", "T4", "T5", "T6", "T7", "T9"] as const;
interface Saved { name: string; seeds: number[]; real: PlayRow[]; sim: PlayRow[][]; plays: { g: number; p: number; type: string; cov: string }[]; err: Run["err"] }

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/pass_judge.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), pct = (x: number) => (100 * x).toFixed(1);
  if (arg("compare")) {
    const runs = arg("compare")!.split(",").map((f) => JSON.parse(readFileSync(f, "utf8")) as Saved), key = (p: Saved["plays"][number]) => `${p.g}-${p.p}`, common = runs.map((r) => new Set(r.plays.map(key))).reduce((a, b) => new Set([...a].filter((x) => b.has(x))));
    const cut = (r: Saved, f: (p: Saved["plays"][number]) => boolean = () => true, seeds?: number[]) => { const at = new Map(r.plays.map((p, i) => [key(p), i])), idx = runs[0].plays.filter((p) => common.has(key(p)) && f(p)).map((p) => at.get(key(p))!); return { real: idx.map((i) => r.real[i]), sim: idx.map((i) => (seeds ? seeds.map((s) => r.sim[i][r.seeds.indexOf(s)]) : r.sim[i])) }; };
    console.log(`같은 드롭백 ${common.size}개, 시드 ${runs[0].seeds.join(",")}`);
    const show = (title: string, f?: Parameters<typeof cut>[1], seeds?: number[]) => { console.log(`\n${title}`); for (const r of runs) { const c = cut(r, f, seeds), s = scaled(c), g = { sim: 0, still: 1, n: 1 }, j = judge({ ...c, err: { qb: g, route: g, block: g, rush: g, man: g, zone: g }, order: "break", seeds: 0 }), q = (v: number[]) => v.map((x) => x.toFixed(1)).join("/");
      console.log(`${r.name.slice(0, 40).padEnd(12)} 성공률 ${pct(j.sim.completion)} (${pct(j.real.completion)})  야드 ${j.sim.yards.toFixed(2)} (${j.real.yards.toFixed(2)})  인터셉트 ${pct(j.sim.interception)} (${pct(j.real.interception)})  색 ${pct(j.sim.sack)} (${pct(j.real.sack)})  압박 ${pct(j.sim.pressure)} (${pct(j.real.pressure)})  20야드 ${pct(j.sim.twenty)} (${pct(j.real.twenty)})  얻은 야드 ${q(j.sim.gainQ)} (${q(j.real.gainQ)})  시각 ${q(j.sim.throwQ)} (${q(j.real.throwQ)})  거리 ${q(j.sim.openQ)} (${q(j.real.openQ)})  일곱의 평균 ${mean(SEVEN.map((k) => s[k])).toFixed(3)}`); } };
    show("모두"); show("지역", (p) => p.type === "Zone"); show("대인", (p) => p.type === "Man");
    for (let k = 0; k + 4 <= runs[0].seeds.length && runs[0].seeds.length > 4; k += 4) show(`시드 ${runs[0].seeds.slice(k, k + 4).join(",")}`, undefined, runs[0].seeds.slice(k, k + 4));
    // 야드의 차의 크기를 경기를 다시 뽑아 견준다: 마지막 파일이 나머지보다 작은 비율
    const games = [...new Set(runs[0].plays.filter((p) => common.has(key(p))).map((p) => p.g))], per = runs.map((r) => { const m = new Map(games.map((g) => [g, { d: 0, n: 0 }])); r.plays.forEach((p, i) => { if (common.has(key(p))) { const o = m.get(p.g)!; o.d += mean(r.sim[i].map((x) => x.yards)) - r.real[i].yards; o.n++; } }); return m; }), u = rng(41), wins = runs.map(() => 0);
    for (let b = 0; b < 1000; b++) { const pick = games.map(() => games[Math.floor(u() * games.length)]), e = per.map((m) => { let d = 0, n = 0; for (const g of pick) { d += m.get(g)!.d; n += m.get(g)!.n; } return Math.abs(d / n); }); e.forEach((x, i) => { if (e[e.length - 1] < x) wins[i]++; }); }
    console.log(`\n부트스트랩 1,000번에서 마지막(${runs[runs.length - 1].name.slice(0, 40)})의 야드의 차가 더 작은 비율: ${runs.slice(0, -1).map((r, i) => `${r.name.slice(0, 20)}보다 ${(wins[i] / 10).toFixed(1)}%`).join(", ")}`);
  } else if (arg("depth")) {
    // N48의 C: |(엔진의 지역 − 대인의 20야드 너머의 몫) − (실제의 그것)|을 엔진마다 두 순서에서 평균한 것. 파일은 엔진마다 순서 둘씩 잇달아
    const runs = arg("depth")!.split(",").map((f) => JSON.parse(readFileSync(f, "utf8")) as Saved), base = runs[0], games = [...new Set(base.plays.map((p) => p.g))], game = base.plays.map((p) => games.indexOf(p.g)), by = new Map(arg("data")!.split(",").flatMap((f) => loadDropbacks(routeArg(arg("route-to")), `data/derived/${f}.json`).cases).map((c) => [`${c.real.g}-${c.real.p}`, c]));
    for (const r of runs) if (r.plays.length !== base.plays.length || r.plays.some((p, i) => p.g !== base.plays[i].g || p.p !== base.plays[i].p)) throw new Error("드롭백이 다르다");
    const table = (depths: number[][]) => (["Zone", "Man"] as const).map((t) => { const n = games.map(() => 0), d = games.map(() => 0); depths.forEach((v, i) => { if (base.plays[i].type === t) for (const x of v) { n[game[i]]++; if (x >= CUTS[3][0]) d[game[i]]++; } }); return (w: number[]) => w.reduce((s, x, g) => s + x * d[g], 0) / w.reduce((s, x, g) => s + x * n[g], 0); });
    const R = table(base.plays.map((p) => realAims([by.get(`${p.g}-${p.p}`)!]).map((a) => a.depth))), S = runs.map((r) => table(r.sim.map((v) => simAims({ sim: [v] }).map((a) => a.depth)))), diff = (k: number, w: number[]) => Math.abs(S[k][0](w) - S[k][1](w) - (R[0](w) - R[1](w))), one = games.map(() => 1), C = (e: number, w: number[]) => (diff(2 * e, w) + diff(2 * e + 1, w)) / 2;
    const U = rng(48), picks = Array.from({ length: 1000 }, () => { const w = games.map(() => 0); games.forEach(() => w[Math.floor(U() * games.length)]++); return w; });
    console.log(`실제 20야드 너머: 지역 ${pct(R[0](one))}, 대인 ${pct(R[1](one))}`); for (let e = 0; 2 * e + 1 < runs.length; e++) console.log(`${runs[2 * e].name}\n  지역 / 대인: ${[0, 1].map((k) => `${pct(S[2 * e + k][0](one))} / ${pct(S[2 * e + k][1](one))}`).join(", ")}  C ${pct(C(e, one))}%p${e ? `, 첫 엔진보다 작은 비율 ${pct(mean(picks.map((w) => +(C(e, w) < C(0, w)))))}%` : ""}`);
  } else if (arg("delta")) {
    const join = (names: string): Saved => { const v = names.split("+").map((x) => JSON.parse(readFileSync(x, "utf8")) as Saved); if (v.some((x) => x.name !== v[0].name || x.plays.length !== v[0].plays.length)) throw new Error("다른 엔진이나 자료의 파일을 이음"); return { ...v[0], seeds: v.flatMap((x) => x.seeds), sim: v[0].sim.map((_, i) => v.flatMap((x) => x.sim[i])) }; };
    const runs = arg("delta")!.split(",").map(join), games = [...new Set(runs[0].plays.map((p) => p.g))], game = runs[0].plays.map((p) => games.indexOf(p.g)), of = runs.map((x) => weighted(x, game)), u = rng(67), one = games.map(() => 1);
    const at = (w: number[]) => { const v = of.map((g) => g(w)), d = [0, 1].map((o) => ({ seven: v[2 + o].seven - v[o].seven, done: 100 * (v[2 + o].done - v[o].done), yards: v[2 + o].yards - v[o].yards })); return { v, d: [...d, { seven: mean(d.map((x) => x.seven)), done: mean(d.map((x) => x.done)), yards: mean(d.map((x) => x.yards)) }] }; };
    const O = at(one), B = Array.from({ length: 1000 }, () => { const w = games.map(() => 0); games.forEach(() => w[Math.floor(u() * games.length)]++); return at(w).d; }), q = (v: number[]) => { v.sort((a, b) => a - b); return `평균 ${mean(v).toFixed(3)}, 95% ${v[25].toFixed(3)} ~ ${v[974].toFixed(3)}`; };
    console.log(`A ${runs[0].name}\nB ${runs[2].name}\n시드 ${runs[0].seeds.length}개, 드롭백 ${runs[0].plays.length}개`);
    ["꺾는 시각", "아무렇게나", "둘의 평균"].forEach((name, o) => console.log(`${name}: 일곱의 평균 ${(o < 2 ? [O.v[o].seven, O.v[2 + o].seven] : [mean([O.v[0].seven, O.v[1].seven]), mean([O.v[2].seven, O.v[3].seven])]).map((x) => x.toFixed(3)).join(" -> ")}\n` + (["seven", "done", "yards"] as const).map((k) => `  ${{ seven: "일곱", done: "성공률의 차(%p)", yards: "야드의 차" }[k]} ${O.d[o][k].toFixed(3)} (경기를 다시 뽑은 ${q(B.map((b) => b[o][k]))})`).join("\n")));
  } else if (arg("conditions")) {
    // N43의 조건: (가) 성공률과 야드의 차가 둘 다 N39의 절반보다 작다 (다시 뽑기의 90%) (나) 도착점 10~20야드의 성공률의 차 10%p 밑 (다) 일곱 검사의 평균이 N39보다 작다 (다시 뽑기의 95%)
    const runs = arg("conditions")!.split(",").map((f) => JSON.parse(readFileSync(f, "utf8")) as Saved), base = runs[0], games = [...new Set(base.plays.map((p) => p.g))], game = base.plays.map((p) => games.indexOf(p.g));
    for (const r of runs) if (r.plays.length !== base.plays.length || r.plays.some((p, i) => p.g !== base.plays[i].g || p.p !== base.plays[i].p)) throw new Error("드롭백이 다르다");
    const cases = arg("data")!.split(",").flatMap((f) => loadDropbacks(routeArg(arg("route-to")), `data/derived/${f}.json`).cases), by = new Map(cases.map((c) => [`${c.real.g}-${c.real.p}`, c])), real = realAims(base.plays.map((p) => by.get(`${p.g}-${p.p}`)!)), rate = (v: { depth: number; ok: boolean }[]) => mean(inCut(v, CUTS[2]).map((x) => +x.ok));
    const U = rng(41), picks = Array.from({ length: 1000 }, () => { const w = games.map(() => 0); games.forEach(() => w[Math.floor(U() * games.length)]++); return w; }), of = runs.map((r) => weighted(r, game)), O = of.map((f) => f(games.map(() => 1))), B = of.map((f) => picks.map(f));
    const V = arg("versus"), vs = V === undefined ? undefined : +V, man = runs.map((r) => { const idx = r.plays.flatMap((p, i) => (p.type === "Man" ? [i] : [])); return weighted({ real: idx.map((i) => r.real[i]), sim: idx.map((i) => r.sim[i]) }, idx.map((i) => game[i])); }), one = games.map(() => 1), MB = man.map((f) => picks.map((w) => (vs === undefined ? 0 : f(w).done)));
    runs.forEach((r, k) => { const mid = rate(simAims(r)), half = (a: (typeof O)[0], b: (typeof O)[0]) => a.done < b.done / 2 && a.yards < b.yards / 2, share = (f: (b: number) => boolean) => mean(picks.map((_, b) => +f(b)));
      console.log(`${r.name}\n  (가) 성공률의 차 ${pct(O[k].done)}%p (절반 ${pct(O[0].done / 2)}), 야드의 차 ${O[k].yards.toFixed(2)} (절반 ${(O[0].yards / 2).toFixed(2)}) ${half(O[k], O[0]) ? "채움" : "못 채움"}, 다시 뽑기 둘 다 ${pct(share((b) => half(B[k][b], B[0][b])))}% (성공률 ${pct(share((b) => B[k][b].done < B[0][b].done / 2))}, 야드 ${pct(share((b) => B[k][b].yards < B[0][b].yards / 2))})\n  (나) 10~20야드의 성공률 ${pct(mid)} (실제 ${pct(rate(real))})\n  (다) 일곱의 평균 ${O[k].seven.toFixed(3)} (N39 ${O[0].seven.toFixed(3)}), 다시 뽑기 ${pct(share((b) => B[k][b].seven < B[0][b].seven))}%${vs === undefined || vs === k ? "" : `\n  (라) 대인 수비의 성공률의 차 ${pct(man[k](one).done)}%p (견주는 것 ${pct(man[vs](one).done)}), 다시 뽑기 ${pct(share((b) => MB[k][b] < MB[vs][b]))}%\n  (마) 일곱의 평균 ${O[k].seven.toFixed(3)} (견주는 것 ${O[vs].seven.toFixed(3)}), 다시 뽑기 ${pct(share((b) => B[k][b].seven < B[vs][b].seven))}%`}`); });
  } else {
    const seeds = (arg("seeds") ?? "1,2,3,4").split(",").map(Number), step = +(arg("step") ?? 1), name = arg("engine")!;
    const cases = arg("data")!.split(",").flatMap((f) => { const a = loadDropbacks(routeArg(arg("route-to")), `data/derived/${f}.json`); return a.cases.filter((_, i) => (!process.argv.includes("--fit21") || !a.held[i]) && (!process.argv.includes("--held21") || a.held[i])); }).filter((_, i) => i % step === 0);
    const r = check(cases, seeds, (arg("order") ?? "break") as ReadOrder, engineOf(name)); // --order=random이면 읽기의 순서를 아무렇게나 (N48)
    writeFileSync(arg("out")!, JSON.stringify({ name, seeds, real: r.real, sim: r.sim, err: r.err, plays: cases.map((c) => ({ g: c.real.g, p: c.real.p, type: c.real.type, cov: c.real.cov })) } satisfies Saved));
  }
}
