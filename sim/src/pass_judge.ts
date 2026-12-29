// 여러 엔진을 같은 드롭백에서 돌려 실제와의 차를 견준다 (N41의 판정). T1, T3~T7, T9의 차를 문턱으로 나눈 값의 평균과, 야드의 차의 부트스트랩.
// 사용법: node src/pass_judge.ts --data=<data/derived의 파일 이름들, 쉼표로> --engine=n39|q0|r|'{"readDelay":...}' [--seeds=1,2,3,4] [--fit21] [--step=1] --out=<저장소 밖의 파일>
//         node src/pass_judge.ts --compare=<파일들>     위의 결과 파일을 견준다 (첫 파일이 기준선)
import { readFileSync, writeFileSync } from "node:fs";
import { ruleEngine, type Engine } from "./engine.ts";
import { check, judge, loadDropbacks, type PlayRow, type Run } from "./pass_check.ts";
import { N39_QB_RULE, qbCandidate } from "./qb.ts";
import { DEFAULT_ZONE_RULE } from "./zone.ts";
import { mean } from "./realroutes.ts";
import { rng } from "./protection.ts";

/** n39: N39의 엔진. q0: N40의 표와 경기장. r: 거기에 경기장 안의 루트. 그 밖에는 지역 수비의 값(JSON)을 r 위에 얹는다. */
export function engineOf(name: string): Engine {
  if (name === "n39") return ruleEngine({ qbRule: N39_QB_RULE });
  if (name === "q0") return ruleEngine({ qbRule: qbCandidate() });
  return ruleEngine({ qbRule: qbCandidate(), inBounds: 1, ...(name === "r" ? {} : { zoneRule: { ...DEFAULT_ZONE_RULE, ...JSON.parse(name) } }) });
}
const TOL = { T1: 0.03, T2: 0.02, T3: 0.01, T4: 0.5, T5: 1.5, T6: 0.02, T7: 0.3, T8: 0.05, T9: 0.5 } as const;
/** 검사마다 실제와의 차 ÷ 문턱. 분위수가 여럿이면 가장 큰 것. */
export function scaled(run: Pick<Run, "real" | "sim">): Record<keyof typeof TOL, number> {
  const g = { sim: 0, still: 1, n: 1 }, { real: R, sim: S } = judge({ ...run, err: { qb: g, route: g, block: g, rush: g, man: g, zone: g }, order: "break", seeds: 0 }), far = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
  const d = { T1: Math.abs(S.completion - R.completion), T2: Math.abs(S.sack - R.sack), T3: Math.abs(S.interception - R.interception), T4: Math.abs(S.yards - R.yards), T5: far(S.gainQ, R.gainQ), T6: Math.abs(S.twenty - R.twenty), T7: far(S.throwQ, R.throwQ), T8: Math.abs(S.pressure - R.pressure), T9: far(S.openQ, R.openQ) };
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v / TOL[k as keyof typeof TOL]])) as Record<keyof typeof TOL, number>;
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
  } else {
    const seeds = (arg("seeds") ?? "1,2,3,4").split(",").map(Number), step = +(arg("step") ?? 1), name = arg("engine")!;
    const cases = arg("data")!.split(",").flatMap((f) => { const a = loadDropbacks(0, `data/derived/${f}.json`); return a.cases.filter((_, i) => !process.argv.includes("--fit21") || !a.held[i]); }).filter((_, i) => i % step === 0);
    const r = check(cases, seeds, "break", engineOf(name));
    writeFileSync(arg("out")!, JSON.stringify({ name, seeds, real: r.real, sim: r.sim, err: r.err, plays: cases.map((c) => ({ g: c.real.g, p: c.real.p, type: c.real.type, cov: c.real.cov })) } satisfies Saved));
  }
}
