// 부품의 지표가 22명의 결과를 가리키는가 (연구 그래프의 N29). data/derived/run_samples.json이 있어야 한다.
//   P: 수비수만 엔진으로 움직인 자리의 오차 (run_lab.ts의 simDefenders. edge_check.ts --real과 같은 값)
//   Y: 실제 스냅에서 22명을 모두 돌린 L0(aim_check.ts와 같은 런, 같은 시드)의 |평균 야드 − 실제| / 0.2 + |0야드 이하 − 실제| / 0.02
//   Q: 같은 시뮬레이션에서 자리의 오차 (front, lb, back, 볼캐리어. checks.ts의 trajectoryErrors와 같은 정의: 실제 첫 접촉까지, 먼저 끝나면 끝난 자리)
// "지금"은 N28까지의 기본값이다 (N29가 W를, N58이 라인 앞에서 꺾는 백을 기본값으로 넣은 뒤에도 같은 숫자를 내려고 NO_EDGE를 걸고 lane을 끈다)
// 재기:   node src/parts_vs_full.ts [--shard=0/3] [--seeds=4] [--only=이름,이름] --out=파일          (맞추는 절반)
//         --held-half: 남긴 절반에서 지금의 규칙과 W만 (고른 뒤에 한 번만)
//         --now --only=지금,명령줄: 명령줄의 규칙(run.ts의 ruleOverrides: --contact, --seven 등)을 지금의 기본값과 견준다 (N36)
//         --now --only=지금,"N32 C": 지금의 기본값(N29 뒤)과 N32의 후보 C
// 합치기: node src/parts_vs_full.ts --merge=파일,파일,…   순위 상관(J1), 짝지은 표준오차와 조건 ①′(J2)을 낸다. 표준오차는 경기 단위 부트스트랩 1,000번 (시드 20261222)
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, NO_EDGE, ruleOverrides, simulateRun, type DefClass, type RunRule } from "./run.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const NOW = process.argv.includes("--now"); // N32: N29 뒤의 기본값에서 견준다
const B: RunRule = Object.fromEntries(Object.entries({ ...DEFAULT_RUN_RULE, ...(NOW ? {} : { ...NO_EDGE, lane: undefined }) }).filter(([, v]) => v !== undefined)) as unknown as RunRule, mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const W: Partial<RunRule> = { edgeStandoff: 3.83, edgeOne: true, edgeGo: 1.7 };
export const VARIANTS: { name: string; kind: "base" | "cand" | "shake"; over: Partial<RunRule> }[] = [
  { name: "지금", kind: "base", over: {} },
  ...(NOW ? [{ name: "N32 C", kind: "cand" as const, over: { chip: 2.315, shedRate: 0.1212 } }, { name: "명령줄", kind: "cand" as const, over: ruleOverrides() }] : []),
  ...([["N23 B", { frontHold: 0.24 }], ["N24 C", { edgeContain: 2.94 }], ["N24 D", { edgeStandoff: 3.83 }], ["N25 C1", { edgeContain: 2.94, edgeOne: true }], ["N25 D1", { edgeStandoff: 3.83, edgeOne: true }], ["W", W],
    ["N26 S", { edgeStandoff: 3.83, edgeOne: true, edgeStandoffQ: [0.44, 2.2, 2.47, 2.87, 3.37, 3.83, 4.2, 4.7, 5.48, 6.57, 12.95] }], ["N27 K1", { ...W, edgeFollow: true }], ["N27 K2", { ...W, edgeSpeed: 0.358 }], ["N28 F1", { engagedSpeed: 0.384 }], ["N28 P1", { ...W, engagedSpeed: 0.384 }]] as [string, Partial<RunRule>][]).map(([name, over]) => ({ name, kind: "cand" as const, over })),
  ...([["readDelay", 0.1], ["leadGain", 0.2], ["pursuitSpeed", 0.1]] as const).flatMap(([k, d]) => (["front", "lb", "back"] as DefClass[]).flatMap((c) => [1, -1].map((sg) => ({ name: `${k}.${c} ${sg > 0 ? "+" : "−"}`, kind: "shake" as const, over: { [k]: { ...B[k], [c]: +(B[k][c] + sg * d).toFixed(3) } } as Partial<RunRule> })))),
  ...([["chaseSpeed", 0.1], ["chaseSpeed", -0.1], ["contact", 0.2], ["contact", -0.2], ["engagedSpeed", 0.5], ["blockCarry", -0.25]] as const).map(([k, d]) => ({ name: `${k} ${d > 0 ? "+" : "−"}`, kind: "shake" as const, over: { [k]: +(B[k] + d).toFixed(3) } as Partial<RunRule> })),
];
type Grp = DefClass | "carrier"; const GRPS: Grp[] = ["front", "lb", "back", "carrier"];
interface Row { name: string; kind: string; half: string; seeds: number; runs: number; P: Record<string, number>; gain: number; loss: number; real_gain: number; real_loss: number; Y: number; Q: Record<string, number>; byGame: Record<string, Record<Grp, [number, number]>> }

if (arg("merge")) {
  const rows = arg("merge")!.split(",").flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Row[]).sort((a, b) => VARIANTS.findIndex((v) => v.name === a.name) - VARIANTS.findIndex((v) => v.name === b.name)), base = rows.find((r) => r.kind === "base")!, rest = rows.filter((r) => r !== base);
  const rank = (a: number[]) => a.map((x) => a.filter((y) => y < x).length + (a.filter((y) => y === x).length + 1) / 2);
  const corr = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); return a.reduce((s, x, i) => s + (x - ma) * (b[i] - mb), 0) / Math.sqrt(a.reduce((s, x) => s + (x - ma) ** 2, 0) * b.reduce((s, x) => s + (x - mb) ** 2, 0)); }, rho = (a: number[], b: number[]) => +corr(rank(a), rank(b)).toFixed(3);
  let z = 20261222; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), games = Object.keys(base.byGame);
  const se = (r: Row, g: Grp) => { const f = (gs: string[]) => { let a = 0, b = 0, n = 0, m = 0; for (const x of gs) { a += r.byGame[x][g][0]; n += r.byGame[x][g][1]; b += base.byGame[x][g][0]; m += base.byGame[x][g][1]; } return a / n - b / m; }; const xs = Array.from({ length: 1000 }, () => f(games.map(() => games[Math.floor(rnd() * games.length)]))), mu = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - mu) ** 2, 0) / 999); };
  const sg = (x: number, k = 3) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(k)}`;
  console.log(`${base.half === "held" ? "남긴" : "맞추는"} 절반 ${base.runs}런 (${games.length}경기), 시드 ${base.seeds}. 실제 ${base.real_gain.toFixed(2)}야드, 0야드 이하 ${(100 * base.real_loss).toFixed(1)}%`);
  console.log(`지금: P front ${base.P.front.toFixed(4)}, lb ${base.P.lb.toFixed(4)}, back ${base.P.back.toFixed(4)}, 모두 ${base.P.all.toFixed(4)}. L0 ${base.gain.toFixed(3)}야드, ${(100 * base.loss).toFixed(2)}%, Y ${base.Y.toFixed(3)}. Q ${GRPS.map((g) => `${g} ${base.Q[g].toFixed(3)}`).join(", ")}, 수비수 모두 ${base.Q.all.toFixed(3)}`);
  console.log("| 변형 | P의 차 front / lb / back / 모두 | L0 야드, 0야드 이하 | Y의 차 | Q의 차 front / lb / back / 볼캐리어 (± 표준오차) | ①′ |\n|---|---|---|---|---|---|");
  const out: any = { base: { ...base, byGame: undefined }, rows: [] };
  for (const r of rest) { const q = GRPS.map((g) => ({ d: r.Q[g] - base.Q[g], se: se(r, g) })), ok = q.every((x) => x.d + 1.645 * x.se <= 0.05);
    out.rows.push({ ...r, byGame: undefined, q: Object.fromEntries(GRPS.map((g, i) => [g, { diff: +q[i].d.toFixed(5), se: +q[i].se.toFixed(5), upper: +(q[i].d + 1.645 * q[i].se).toFixed(5) }])), pass: ok });
    console.log(`| ${r.name} | ${["front", "lb", "back", "all"].map((k) => sg(r.P[k] - base.P[k])).join(" / ")} | ${r.gain.toFixed(2)}, ${(100 * r.loss).toFixed(1)}% | ${sg(r.Y - base.Y, 2)} | ${q.map((x) => `${sg(x.d)} ± ${x.se.toFixed(3)}`).join(" / ")} | ${ok ? "채움" : "못 채움"} |`); }
  if (rest.length > 5) { out.rho = {};
    for (const [name, set] of [["모두", rest], ["흔들기", rest.filter((r) => r.kind === "shake")], ["후보", rest.filter((r) => r.kind === "cand")]] as [string, Row[]][]) {
      const d = (f: (r: Row) => number) => set.map((r) => f(r) - f(base)); // 순위 상관은 차로 내도 값으로 내도 같다
      const o = { n: set.length, P_Y: rho(d((r) => r.P.all), d((r) => r.Y)), Pfront_Y: rho(d((r) => r.P.front), d((r) => r.Y)), Q_Y: rho(d((r) => r.Q.all), d((r) => r.Y)), Qcarrier_Y: rho(d((r) => r.Q.carrier), d((r) => r.Y)), P_Q_front: rho(d((r) => r.P.front), d((r) => r.Q.front)), P_Q_lb: rho(d((r) => r.P.lb), d((r) => r.Q.lb)), P_Q_back: rho(d((r) => r.P.back), d((r) => r.Q.back)) };
      out.rho[name] = o; console.log(`순위 상관 (${name} ${o.n}개): P(모두)와 Y ${o.P_Y}, P(front)와 Y ${o.Pfront_Y}, Q(수비수 모두)와 Y ${o.Q_Y}, Q(볼캐리어)와 Y ${o.Qcarrier_Y}; 무리마다 P와 Q: front ${o.P_Q_front}, lb ${o.P_Q_lb}, back ${o.P_Q_back}`); } }
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1));
} else {
  const { dist, errPaths, loadRunPlays, simDefenders, wideZoneFlow } = await import("./run_lab.ts"), { inputOf, VARIANTS: GV } = await import("./gap.ts"), { rng } = await import("./protection.ts");
  const HELD = process.argv.includes("--held-half"), all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), half = all.filter((p) => p.heldOut === HELD), l3 = GV.find((v) => v.name.startsWith("L3"))!;
  const runs = half.map((pl, i) => ({ pl, i })).filter(({ pl }) => inputOf(pl, l3, wide)), inputs = runs.map(({ pl }) => inputOf(pl, GV[0], wide)!), nSeed = +(arg("seeds") ?? 4);
  const [si, sn] = (arg("shard") ?? "0/1").split("/").map(Number), only = arg("only")?.split(",");
  const list = HELD ? VARIANTS.filter((v) => v.kind === "base" || (NOW ? (only ?? ["N32 C"]).includes(v.name) : v.name === "W")) : VARIANTS.filter((v, k) => (only ? only.includes(v.name) : k % sn === si));
  const err = (sim: Vec[], real: Vec[], from: number, to: number) => { let s = 0; for (let k = from; k <= to; k++) s += dist(sim[Math.min(k, sim.length - 1)], real[k]); return s / (to - from + 1); };
  const real_gain = mean(runs.map(({ pl }) => pl.s.gain)), real_loss = mean(runs.map(({ pl }) => (pl.s.gain <= 0 ? 1 : 0))), rows: Row[] = [];
  for (const v of list) {
    const rule: RunRule = { ...B, ...v.over }, p: Record<string, number[]> = { front: [], lb: [], back: [], all: [] };
    for (const pl of half) simDefenders(pl, rule).forEach((path, i) => { const e = errPaths(path, pl.def[i].p); p[pl.def[i].cls].push(e); p.all.push(e); });
    const byGame: Row["byGame"] = {}, gains: number[] = [];
    runs.forEach(({ pl, i }, n) => { const g = (byGame[pl.s.g] ??= { front: [0, 0], lb: [0, 0], back: [0, 0], carrier: [0, 0] }), add = (k: Grp, e: number) => { g[k][0] += e; g[k][1]++; };
      for (let sd = 1; sd <= nSeed; sd++) { const r = simulateRun(inputs[n], rule, 12, rng(sd * 100003 + i)); gains.push(r.gain); pl.def.forEach((d, j) => add(d.cls, err(r.defenders[j], d.p, 0, pl.stop))); if (pl.stop > pl.s.handoff) add("carrier", err(r.carrier, pl.car, pl.s.handoff, pl.stop)); } });
    const G = Object.values(byGame), q = (ks: Grp[]) => G.reduce((s, g) => s + ks.reduce((t, k) => t + g[k][0], 0), 0) / G.reduce((s, g) => s + ks.reduce((t, k) => t + g[k][1], 0), 0), gain = mean(gains), loss = mean(gains.map((x) => (x <= 0 ? 1 : 0)));
    rows.push({ name: v.name, kind: v.kind, half: HELD ? "held" : "fit", seeds: nSeed, runs: runs.length, P: Object.fromEntries(Object.entries(p).map(([k, a]) => [k, mean(a)])), gain, loss, real_gain, real_loss, Y: Math.abs(gain - real_gain) / 0.2 + Math.abs(loss - real_loss) / 0.02, Q: { ...Object.fromEntries(GRPS.map((k) => [k, q([k])])), all: q(["front", "lb", "back"]) }, byGame });
    console.log(v.name, rows[rows.length - 1].P.front.toFixed(4), gain.toFixed(3), loss.toFixed(4));
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(rows));
  }
}
