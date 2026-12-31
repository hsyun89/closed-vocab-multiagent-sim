// 손으로 그린 런이 실제보다 덜 잡히는 까닭을 나눈다 (연구 그래프의 N30). data/derived/run_samples.json이 있어야 한다.
// aim_check.ts의 "표시와 수비가 있는 런"에서 볼캐리어의 출발만 바꿔 끼운다 (역할, 수비, 대형은 실제. 같은 런, 같은 시드).
//   받는 상태 넷: 시각(t), 좌우(x. 플레이의 방향으로 간 거리), 깊이(y. 앞으로 간 거리), 속도(v). 스크립트는 이 넷으로 곧은 길을 만든다 (handoff.ts의 straightScript)
//   넷마다 값의 출처: rule 규칙의 중앙값(Bn과 같음), own 그 런의 실제 값, mix 같은 백필드 × 같은 종류의 다른 런의 어긋남(실제 − 규칙)을 시드마다 섞어 준 것
// 재기:   node src/handoff_parts.ts [--shard=0/3] [--seeds=4] [--only=이름,이름] --out=파일     (맞추는 절반. --held-half: 남긴 절반, 고른 뒤에 한 번만)
// 합치기: node src/handoff_parts.ts --merge=파일,파일,… [--out=파일]   표와 짝지은 차(경기 단위 부트스트랩 1,000번, 시드 20261224)
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import type { SpreadKind } from "./handoff.ts";

type Src = "rule" | "own" | "mix";
interface Part { name: string; aim: boolean; real?: boolean; spread?: SpreadKind; t: Src; x: Src; y: Src; v: Src }
const part = (name: string, code: string, aim = true): Part => { const s = (i: number): Src => (code[i] === "o" ? "own" : code[i] === "m" ? "mix" : "rule"); return { name, aim, t: s(0), x: s(1), y: s(2), v: s(3) }; };
const REAL = (name: string, aim: boolean): Part => ({ name, aim, real: true, t: "own", x: "own", y: "own", v: "own" });
/** 코드의 글자는 시각, 좌우, 깊이, 속도의 차례. r 규칙, o 자기 값, m 섞은 것. */
export const PARTS: Part[] = [REAL("L0", false), REAL("L0a", true), part("Bn", "rrrr"),
  part("시각만", "orrr"), part("좌우만", "rorr"), part("깊이만", "rror"), part("속도만", "rrro"), part("자리만", "roor"), part("넷 모두", "oooo"),
  part("시각 빼기", "rooo"), part("좌우 빼기", "oroo"), part("깊이 빼기", "ooro"), part("속도 빼기", "ooor"),
  part("좌우 섞음", "rmrr"), part("자리 섞음", "rmmr"), part("넷 섞음", "mmmm"),
  part("Bn (겨냥점 없음)", "rrrr", false), part("자리만 (겨냥점 없음)", "roor", false), part("넷 모두 (겨냥점 없음)", "oooo", false),
  { ...part("P1", "rrrr"), spread: "n30" }, { ...part("P4", "rrrr"), spread: "n30_all" }, { ...part("T", "rrrr"), spread: "lateral" }]; // P1과 P4는 N30의 표, T는 N31에서 끝을 고친 표 (지금의 기본값)
// // 후보: handoff.ts의 분포에서 시드마다 뽑음
interface Row { name: string; seeds: number; g: number[]; fam: string[]; concept: string[]; real: number[]; gain: number[][]; late: boolean[][] } // 런마다, 시드마다. late: 핸드오프 뒤 0.8초 넘게 이어졌는가 (실제 표본의 조건)
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;

if (arg("merge")) {
  const rows = arg("merge")!.split(",").flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Row[]).sort((a, b) => PARTS.findIndex((p) => p.name === a.name) - PARTS.findIndex((p) => p.name === b.name));
  const R = rows[0], n = R.g.length, games = [...new Set(R.g)], ixOf = new Map(games.map((g) => [g, R.g.flatMap((x, i) => (x === g ? [i] : []))])), get = (name: string) => rows.find((r) => r.name === name);
  let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), boots = Array.from({ length: 1000 }, () => games.flatMap(() => ixOf.get(games[Math.floor(rnd() * games.length)])!));
  const lossOf = (r: Row) => r.gain.map((a) => mean(a.map((x) => (x <= 0 ? 1 : 0)))), gainOf = (r: Row) => r.gain.map(mean), at = (a: number[], ix: number[]) => ix.reduce((s, i) => s + a[i], 0) / ix.length, all = Array.from({ length: n }, (_, i) => i);
  const realLoss = R.real.map((x) => (x <= 0 ? 1 : 0)), se = (d: number[]) => { const b = boots.map((ix) => at(d, ix)), m = mean(b); return Math.sqrt(b.reduce((s, x) => s + (x - m) ** 2, 0) / 999); };
  const Y = (r: Row, ix: number[]) => Math.abs(at(gainOf(r), ix) - at(R.real, ix)) / 0.2 + Math.abs(at(lossOf(r), ix) - at(realLoss, ix)) / 0.02;
  const diff = (a: Row, b: Row) => { const l = lossOf(a).map((x, i) => x - lossOf(b)[i]), g = gainOf(a).map((x, i) => x - gainOf(b)[i]); return { loss: mean(l), loss_se: se(l), gain: mean(g), gain_se: se(g) }; };
  const pm = (d: ReturnType<typeof diff>) => `${(100 * d.loss).toFixed(1)} ± ${(100 * d.loss_se).toFixed(1)}%p, ${d.gain.toFixed(2)} ± ${d.gain_se.toFixed(2)}야드`, sub = (r: Row, f: (i: number) => boolean) => { const ix = all.filter(f); return `${at(gainOf(r), ix).toFixed(2)}, ${(100 * at(lossOf(r), ix)).toFixed(1)}%`; };
  const out: any = { n, games: games.length, seeds: R.seeds, real: { gain: mean(R.real), loss: mean(realLoss) }, rows: [] }, bn = get("Bn")!;
  console.log(`런 ${n}개 (${games.length}경기), 시드 ${R.seeds}. 실제 ${mean(R.real).toFixed(2)}야드, ${(100 * mean(realLoss)).toFixed(1)}% (센터 밑 ${(100 * at(realLoss, all.filter((i) => R.fam[i] === "센터 밑"))).toFixed(1)}%, 샷건 ${(100 * at(realLoss, all.filter((i) => R.fam[i] !== "센터 밑"))).toFixed(1)}%)`);
  console.log("| 방식 | 평균 야드 | 0야드 이하 | Y | Bn과의 차 | 센터 밑 | 샷건 | 0.8초 안에 끝난 런 | 그것을 버린 0야드 이하 | Bn보다 실제에 가까운 비율 (부트스트랩) |\n|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows) { const flat = r.gain.flatMap((a, i) => a.map((x, s) => ({ x, late: r.late[i][s] }))), kept = flat.filter((q) => q.late), d = diff(r, bn);
    const o = { name: r.name, gain: mean(gainOf(r)), loss: mean(lossOf(r)), Y: Y(r, all), vs_Bn: d, early: 1 - kept.length / flat.length, loss_kept: mean(kept.map((q) => (q.x <= 0 ? 1 : 0))), gain_kept: mean(kept.map((q) => q.x)), closer_than_Bn: mean(boots.map((ix) => (Y(r, ix) < Y(bn, ix) ? 1 : 0))) }; out.rows.push(o);
    console.log(`| ${r.name} | ${o.gain.toFixed(2)} | ${(100 * o.loss).toFixed(1)}% | ${o.Y.toFixed(2)} | ${r === bn ? "" : pm(d)} | ${sub(r, (i) => r.fam[i] === "센터 밑")} | ${sub(r, (i) => r.fam[i] !== "센터 밑")} | ${(100 * o.early).toFixed(1)}% | ${(100 * o.loss_kept).toFixed(1)}% | ${(100 * o.closer_than_Bn).toFixed(1)}% |`); }
  for (const [title, a, b] of [["좌우: 퍼짐의 몫", "좌우 섞음", "Bn"], ["좌우: 사정의 몫", "좌우만", "좌우 섞음"], ["자리: 퍼짐의 몫", "자리 섞음", "Bn"], ["자리: 사정의 몫", "자리만", "자리 섞음"], ["넷: 퍼짐의 몫", "넷 섞음", "Bn"], ["넷: 사정의 몫", "넷 모두", "넷 섞음"], ["길의 몫", "L0a", "넷 모두"], ["겨냥점의 몫 (실제의 길)", "L0a", "L0"],
    ["시각 (빼기)", "넷 모두", "시각 빼기"], ["좌우 (빼기)", "넷 모두", "좌우 빼기"], ["깊이 (빼기)", "넷 모두", "깊이 빼기"], ["속도 (빼기)", "넷 모두", "속도 빼기"], ["겨냥점 없이: 자리", "자리만 (겨냥점 없음)", "Bn (겨냥점 없음)"], ["겨냥점 없이: 넷", "넷 모두 (겨냥점 없음)", "Bn (겨냥점 없음)"]]) { const A = get(a), B = get(b); if (A && B) { const d = diff(A, B); (out.shares ??= []).push({ title, a, b, ...d }); console.log(`${title} (${a} − ${b}): ${pm(d)}`); } }
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
} else if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/handoff_parts.ts")) {
  const { loadRunPlays, velAt, wideZoneFlow } = await import("./run_lab.ts"), { aimOf, conceptOf, inputOf, isShotgun, realScene, VARIANTS } = await import("./gap.ts"), { rng } = await import("./protection.ts"), { limits } = await import("./realroutes.ts");
  const { DEFAULT_RUN_RULE, simulateRun } = await import("./run.ts"), { laneArg } = await import("./lane.ts"), { handoffScript, handoffStateOf, handoffSpot, MIN_HANDOFF_DEPTH, straightScript } = await import("./handoff.ts"), lim = limits.S;
  const all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), HELD = process.argv.includes("--held-half"), half = all.filter((p) => p.heldOut === HELD), l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, nSeed = +(arg("seeds") ?? 4);
  const runs = half.map((pl, i) => ({ pl, i })).filter(({ pl }) => inputOf(pl, l3, wide)).map(({ pl, i }) => {
    const k = conceptOf(pl, wide)!, sc = realScene(pl), aim = aimOf(sc, k.concept, k.dir), start = pl.car[0], h = pl.s.handoff, H = pl.car[h], v = velAt(pl.car, h), st = handoffStateOf(start, aim, 0, sc.shotgun), S = handoffSpot(start, aim, st), side = k.dir * start.x;
    const rule = { t: st.time, x: k.dir * (S.x - start.x), y: S.y - start.y, v: st.speed }, own = { t: h / 10, x: k.dir * (H.x - start.x), y: H.y - start.y, v: Math.hypot(v.x, v.y) };
    const back = !isShotgun(pl) ? "센터 밑" : pl.s.formation === "PISTOL" ? "피스톨" : side < 0 ? "건너가는 백" : "플레이 쪽 백";
    return { pl, i, dir: k.dir, concept: k.concept.name, aim, start, rule, own, back, base: inputOf(pl, VARIANTS[0], wide)! };
  });
  // 섞기: 같은 백필드 × 종류 안에서 차례를 섞어 고리로 잇는다 (자기 자신은 받지 않는다). 하나뿐인 묶음은 백필드 안의 다른 런에서 받는다
  const donors = Array.from({ length: nSeed }, (_, s) => { const r = rng(20261224 + 7919 * s), out = new Array<number>(runs.length), groups = new Map<string, number[]>(); runs.forEach((q, i) => { const key = `${q.back} ${q.concept}`; groups.set(key, [...(groups.get(key) ?? []), i]); });
    for (const g of groups.values()) { if (g.length === 1) { const pool = runs.flatMap((q, i) => (i !== g[0] && q.back === runs[g[0]].back ? [i] : [])); out[g[0]] = pool[Math.floor(r() * pool.length)]; continue; } const o = [...g]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } o.forEach((a, i) => { out[a] = o[(i + 1) % o.length]; }); }
    return out; });
  const script = (p: Part, n: number, s: number): Vec[] => { const q = runs[n]; if (p.real) return q.pl.car.slice(0, q.pl.s.handoff + 1);
    if (p.spread) return handoffScript(q.start, q.aim, 0, { shotgun: isShotgun(q.pl), lim, spread: p.spread, seed: (s + 1) * 100003 + q.i });
    const D = runs[donors[s][n]], val = (k: "t" | "x" | "y" | "v") => (p[k] === "own" ? q.own[k] : p[k] === "mix" ? q.rule[k] + D.own[k] - D.rule[k] : q.rule[k]);
    const T = Math.max(0.3, val("t")), sp = Math.min(0.95 * lim.v0, Math.max(0.3, val("v"))), y = p.y === "mix" ? Math.min(val("y"), Math.max(0, -q.start.y - MIN_HANDOFF_DEPTH)) : val("y");
    return straightScript(q.start, { x: q.start.x + q.dir * val("x"), y: q.start.y + y }, T, sp, lim); };
  const [si, sn] = (arg("shard") ?? "0/1").split("/").map(Number), only = arg("only")?.split(","), rows: Row[] = [];
  for (const p of PARTS.filter((p, k) => (only ? only.includes(p.name) : k % sn === si))) {
    const row: Row = { name: p.name, seeds: nSeed, g: runs.map((q) => q.pl.s.g), fam: runs.map((q) => q.back), concept: runs.map((q) => q.concept), real: runs.map((q) => q.pl.s.gain), gain: [], late: [] };
    runs.forEach((q, n) => { const g: number[] = [], l: boolean[] = []; for (let s = 0; s < nSeed; s++) { const cs = script(p, n, s), r = simulateRun({ ...q.base, carrierScript: cs, ...(p.aim ? { aim: q.aim } : {}) }, { ...DEFAULT_RUN_RULE, ...laneArg() }, 12, rng((s + 1) * 100003 + q.i)); g.push(+r.gain.toFixed(4)); l.push(r.carrier.length - 1 - (cs.length - 1) >= 8); } row.gain.push(g); row.late.push(l); });
    rows.push(row); console.log(p.name, mean(row.gain.flat()).toFixed(3), mean(row.gain.flat().map((x) => (x <= 0 ? 1 : 0))).toFixed(4)); if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(rows));
  }
}
