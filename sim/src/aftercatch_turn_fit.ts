// 잡은 뒤의 돌아서기와 하던 속도(N46의 Y)를 맞춘다: 2017 시즌의 성공한 패스의 맞추는 절반에서, 여섯 칸마다의 손실로 (docs/nodes/N46.md).
// 사용법: node src/aftercatch_turn_fit.ts --start=0|1|2|3                         맞추기 (출발점 넷 가운데 하나. 넷의 끝에서 전체의 손실이 가장 작은 것을 쓴다)
//         node src/aftercatch_turn_fit.ts --show='{"turnDelay":0.5}' [--held]     값 하나를 칸마다 본다. --held는 이미 연(N39) 남긴 절반
import { DEFAULT_AFTER_CATCH, simulateAfterCatch, type AfterCatchRule } from "./aftercatch.ts";
import { loadCatches, measure, passes, type CatchPlay } from "./aftercatch_fit.ts";
import { rng } from "./protection.ts";
import { mean, quantile } from "./realroutes.ts";

const Q5 = [0.1, 0.25, 0.5, 0.75, 0.9];
/** 앞으로의 속도 1 밑, 1~4, 4 넘게 × 가까운 수비수 3야드 안팎 */
export const CELLS: [string, (p: CatchPlay) => boolean][] = ([["멈춤", -99, 1], ["느림", 1, 4], ["달림", 4, 99]] as [string, number, number][]).flatMap(([n, a, b]) => ([["3야드 안", 0, 3], ["밖", 3, 999]] as [string, number, number][]).map(([m, c, d]): [string, (p: CatchPlay) => boolean] => [`${n}, ${m}`, (p) => p.scene.carrier.vel.y >= a && p.scene.carrier.vel.y < b && p.nearest >= c && p.nearest < d]));
export function cellLoss(plays: CatchPlay[], rule: AfterCatchRule, seeds: number[]) {
  const sim = plays.map((p, i) => seeds.map((sd) => simulateAfterCatch(p.scene, rule, rng((sd * 100003 + i) >>> 0)).yards));
  const cells = CELLS.map(([name, f]) => { const idx = plays.flatMap((p, i) => (f(p) ? [i] : [])), r = idx.map((i) => plays[i].real), s = idx.flatMap((i) => sim[i]); return { name, n: idx.length, real: mean(r), sim: mean(s), loss: mean(Q5.map((q) => Math.abs(quantile(r, q) - quantile(s, q)))) + Math.abs(mean(s) - mean(r)) }; });
  return { cells, L: cells.reduce((t, c) => t + (c.loss * c.n) / plays.length, 0) };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/aftercatch_turn_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), all = loadCatches(), fit = all.filter((p) => !p.heldOut), SEEDS = [1, 2, 3, 4];
  const say = (name: string, plays: CatchPlay[], rule: AfterCatchRule) => { const l = cellLoss(plays, rule, SEEDS), m = measure(plays, rule, SEEDS); console.log(`${name} ${JSON.stringify(rule)}\n  손실 ${l.L.toFixed(3)}  평균 ${m.sim.mean.toFixed(2)} (${m.real.mean.toFixed(2)})  순위 상관 ${m.Q2.toFixed(3)}  Q1 ${m.Q1.toFixed(2)}  20야드 ${(100 * m.Q4).toFixed(1)}%p  ${JSON.stringify(passes(m))}`); for (const c of l.cells) console.log(`    ${c.name.padEnd(10)} n${c.n} 실제 ${c.real.toFixed(2)} 엔진 ${c.sim.toFixed(2)} 손실 ${c.loss.toFixed(2)}`); };
  if (arg("show")) { const v = process.argv.includes("--held") ? all.filter((p) => p.heldOut) : fit; say("지금", v, DEFAULT_AFTER_CATCH); say("고친 것", v, { ...DEFAULT_AFTER_CATCH, ...JSON.parse(arg("show")!) }); }
  else {
    const seen = new Map<string, number>(), KEYS = ["turnDelay", "keepSpeed", "carrierSpeed", "chaseSpeed", "tackleRate"] as const, STEP = { turnDelay: 0.1, keepSpeed: 0.1, carrierSpeed: 0.05, chaseSpeed: 0.05, tackleRate: 0.2 }, TOP = { turnDelay: 1.5, keepSpeed: 1, carrierSpeed: 1, chaseSpeed: 1, tackleRate: 5 };
    const loss = (r: AfterCatchRule) => { const k = KEYS.map((x) => r[x]!.toFixed(2)).join(); if (!seen.has(k)) seen.set(k, cellLoss(fit, r, [101, 102]).L); return seen.get(k)!; };
    let best: AfterCatchRule = [{ ...DEFAULT_AFTER_CATCH, turnDelay: 0, keepSpeed: 0 }, { ...DEFAULT_AFTER_CATCH, turnDelay: 0.5, keepSpeed: 1, tackleRate: 1.5 }, { ...DEFAULT_AFTER_CATCH, turnDelay: 0.3, keepSpeed: 1, chaseSpeed: 0.8, tackleRate: 0.9 }, { ...DEFAULT_AFTER_CATCH, turnDelay: 0.2, keepSpeed: 0.8, carrierSpeed: 0.6, tackleRate: 1.5 }][+(arg("start") ?? 0)], bl = loss(best);
    // 하나씩, 그리고 둘씩 함께 한 걸음 (서로 물린 값이 많다)
    const moves = [...KEYS.flatMap((k) => [1, -1].map((s) => [[k, s]] as [(typeof KEYS)[number], number][])), ...KEYS.flatMap((a, i) => KEYS.slice(i + 1).flatMap((b) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([s, u]) => [[a, s], [b, u]] as [(typeof KEYS)[number], number][])))];
    for (let moved = true; moved;) { moved = false; for (const m of moves) for (;;) { const next = { ...best }; for (const [k, s] of m) next[k] = +(next[k]! + s * STEP[k]).toFixed(2); if (m.some(([k]) => next[k]! < 0 || next[k]! > TOP[k]) || next.tackleRate <= 0) break; const l = loss(next); if (l < bl - 1e-6) { best = next; bl = l; moved = true; } else break; } }
    console.log(`출발 ${arg("start") ?? 0}: 손실 ${bl.toFixed(3)} (${seen.size}번)`); say("지금", fit, DEFAULT_AFTER_CATCH); say("맞춘 것", fit, best);
  }
}
