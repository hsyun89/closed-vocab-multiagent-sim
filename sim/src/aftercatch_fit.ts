// 잡은 뒤의 달리기를 실제의 성공한 패스(2017 시즌)와 견주고, 세 값을 맞춘다 (N39의 1부).
// 사용법: node src/aftercatch_fit.ts            맞추는 절반에서 A0(런의 값)를 재고, 기준을 채우지 못하면 A1을 맞춘다. params/after_catch.json은 쓰지 않고 화면에 낸다
//         node src/aftercatch_fit.ts --held --values=carrierSpeed,chaseSpeed,tackleRate   남긴 절반 (고른 뒤에 한 번만)
import { readFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { clsOf, limOf, v } from "./run_lab.ts";
import { localPath, mean, quantile } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { RUN_VALUES, simulateAfterCatch, type AfterCatchRule, type Body, type CatchScene } from "./aftercatch.ts";

interface RawMan { pos: string; path: [number, number][] }
interface Raw { g: number; p: number; how: string; yac: number | null; air: number | null; arrive: number; caught: number | null; to_goal: number; left: number; right: number; catcher: RawMan; offense: RawMan[]; defense: RawMan[] }
export interface CatchPlay { s: Raw; heldOut: boolean; scene: CatchScene; real: number; nearest: number }
export function loadCatches(): CatchPlay[] {
  const raw = JSON.parse(readFileSync(localPath("data/derived/pass_catches.json"), "utf8")) as Raw[];
  const games = [...new Set(raw.map((s) => s.g))].sort((a, b) => a - b), held = new Set(games.filter((_, k) => k % 2 === 1));
  const body = (m: RawMan): Body => { const a = v(m.path[0]), b = v(m.path[1]); return { pos: b, vel: { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }, lim: limOf(m.pos) }; };
  return raw.map((s) => { const carrier = body(s.catcher), defenders = s.defense.map((d) => ({ ...body(d), cls: clsOf(d.pos) })), end = v(s.catcher.path[s.catcher.path.length - 1]);
    return { s, heldOut: held.has(s.g), real: end.y - carrier.pos.y, nearest: Math.min(...defenders.map((d) => Math.hypot(d.pos.x - carrier.pos.x, d.pos.y - carrier.pos.y))),
      scene: { carrier, mates: s.offense.filter((o) => o.pos !== "QB").map(body), defenders, xMin: s.left, xMax: s.right, goalY: s.to_goal } }; });
}
const QS = [0.1, 0.25, 0.5, 0.75, 0.9];
const ranks = (a: number[]) => { const o = a.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = new Array<number>(a.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2; i = j + 1; } return r; };
export function spearman(a: number[], b: number[]): number { const x = ranks(a), y = ranks(b), mx = mean(x), my = mean(y); let n = 0, u = 0, w = 0; x.forEach((p, i) => { n += (p - mx) * (y[i] - my); u += (p - mx) ** 2; w += (y[i] - my) ** 2; }); return n / Math.sqrt(u * w); }

export function measure(plays: CatchPlay[], rule: AfterCatchRule, seeds: number[]) {
  const by = plays.map((pl, i) => seeds.map((sd) => simulateAfterCatch(pl.scene, rule, rng((sd * 100003 + i) >>> 0)))), sim = by.flat().map((r) => r.yards), real = plays.map((p) => p.real);
  const q = (a: number[]) => QS.map((p) => +quantile(a, p).toFixed(2)), qr = q(real), qs = q(sim), share = (a: number[], n: number) => a.filter((x) => x >= n).length / a.length;
  const Q1 = mean(qr.map((x, i) => Math.abs(x - qs[i]))), ended = by.flat().reduce<Record<string, number>>((o, r) => ({ ...o, [r.ended]: (o[r.ended] ?? 0) + 1 / sim.length }), {});
  return { n: plays.length, real: { mean: mean(real), q: qr, twenty: share(real, 20) }, sim: { mean: mean(sim), q: qs, twenty: share(sim, 20) }, Q1, dMean: mean(sim) - mean(real), Q2: spearman(real, by.map((rs) => mean(rs.map((r) => r.yards)))), base: spearman(real, plays.map((p) => p.nearest)), Q4: share(sim, 20) - share(real, 20), ended, time: { real: quantile(plays.map((p) => (p.s.catcher.path.length - 2) / 10), 0.5), sim: quantile(by.flat().map((r) => r.endTime), 0.5) } };
}
const f2 = (x: number) => x.toFixed(2);
export const passes = (m: ReturnType<typeof measure>) => ({ Q1: m.Q1 <= 0.75, Q2: m.Q2 >= 0.3 && m.Q2 > m.base, Q3: Math.abs(m.dMean) <= 0.5, Q4: Math.abs(m.Q4) <= 0.02 });
const show = (name: string, m: ReturnType<typeof measure>) => console.log(`${name}  n=${m.n}\n  실제  평균 ${f2(m.real.mean)}  분위수 ${m.real.q.join(" / ")}  20+ ${(100 * m.real.twenty).toFixed(1)}%\n  엔진  평균 ${f2(m.sim.mean)}  분위수 ${m.sim.q.join(" / ")}  20+ ${(100 * m.sim.twenty).toFixed(1)}%\n  Q1 ${f2(m.Q1)}  Q2 ${m.Q2.toFixed(3)} (기준선 ${m.base.toFixed(3)})  Q3 ${f2(m.dMean)}  Q4 ${(100 * m.Q4).toFixed(1)}%p  ${JSON.stringify(passes(m))}\n  끝 ${JSON.stringify(Object.fromEntries(Object.entries(m.ended).map(([k, x]) => [k, +x.toFixed(3)])))}  걸린 시간의 중앙값 실제 ${m.time.real} 엔진 ${m.time.sim}`);

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/aftercatch_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), all = loadCatches(), fit = all.filter((p) => !p.heldOut), SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
  const caught = fit.map((p) => p.s.caught).filter((x): x is number => x !== null), catchDelay = quantile(caught, 0.5) / 10;
  console.log(`catchDelay ${catchDelay}초 (맞추는 절반 ${caught.length}개의 중앙값)`);
  if (process.argv.includes("--held")) { const [carrierSpeed, chaseSpeed, tackleRate] = arg("values")!.split(",").map(Number); show("남긴 절반", measure(all.filter((p) => p.heldOut), { catchDelay, carrierSpeed, chaseSpeed, tackleRate }, SEEDS)); process.exit(0); }
  const how = fit.reduce<Record<string, number>>((o, p) => ({ ...o, [p.s.how]: (o[p.s.how] ?? 0) + 1 / fit.length }), {}); console.log("실제의 끝", JSON.stringify(how));
  const a0 = measure(fit, { catchDelay, ...RUN_VALUES }, SEEDS); show("A0 런의 값 (맞추는 절반)", a0);
  if (Object.values(passes(a0)).every(Boolean) || process.argv.includes("--a0")) process.exit(0);
  // A1: 좌표 하강. 맞출 때는 플레이의 반(짝수 번째)과 시드 둘로 고르고, 마지막에 모두로 다시 잰다
  const KEYS = ["carrierSpeed", "chaseSpeed", "tackleRate"] as const, STEP = { carrierSpeed: 0.05, chaseSpeed: 0.05, tackleRate: 0.2 }, quick = fit.filter((_, i) => i % 2 === 0), seen = new Map<string, number>();
  const loss = (r: AfterCatchRule) => { const k = KEYS.map((x) => r[x].toFixed(2)).join(); if (!seen.has(k)) { const m = measure(quick, r, [101, 102]); seen.set(k, m.Q1 + Math.abs(m.dMean)); } return seen.get(k)!; };
  const ends: AfterCatchRule[] = [];
  for (const start of [RUN_VALUES, { carrierSpeed: 0.8, chaseSpeed: 0.9, tackleRate: 1.5 }]) {
    let best: AfterCatchRule = { catchDelay, ...start }, bl = loss(best);
    for (let moved = true, round = 0; moved && round < 12; round++) { moved = false;
      for (const k of KEYS) for (const sg of [1, -1]) for (;;) { const next = { ...best, [k]: +(best[k] + sg * STEP[k]).toFixed(2) }; if (next[k] <= 0 || (k !== "tackleRate" && next[k] > 1)) break; const l = loss(next); if (l < bl - 1e-9) { best = next; bl = l; moved = true; } else break; } }
    console.log(`출발 ${JSON.stringify(start)} → ${JSON.stringify(best)}  손실 ${bl.toFixed(3)} (${seen.size}번)`); ends.push(best);
  }
  for (const r of ends) show(`A1 ${KEYS.map((k) => r[k]).join(", ")} (맞추는 절반)`, measure(fit, r, SEEDS));
}
