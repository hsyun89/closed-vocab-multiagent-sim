// 대인 수비수가 꺾은 뒤에 붙는 값(N47의 M)을 부품에서 맞춘다: 실제 리시버의 궤적을 그대로 주고, 맡은 수비수의 궤적을 실제와 견준다 (docs/nodes/N47.md).
// 손실 = 쿠션의 세 칸 × 꺾고 0.3, 0.6, 0.9, 1.2초마다의 (자리의 오차의 평균 + 거리의 분위수 다섯의 차의 평균)을 짝의 수로 무게를 준 것. 던지는 순간까지만.
// 사용법: node src/man_break_fit.ts                       맞추기 (2018 시즌의 맞추는 절반)
//         node src/man_break_fit.ts --show='{"closeGain":2}' [--check]     값 하나를 칸마다 본다. --check는 이미 연 2021 시즌의 남긴 절반 (PFF의 Man)
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { resolveDefense } from "./defense.ts";
import { loadDropbacks, LOS } from "./pass_check.ts";
import { breakTime } from "./qb.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
import type { MotionLimits } from "./kinematics.ts";
import type { Vec } from "./types.ts";

export interface ManPair { rec: Vec[]; def: Vec[]; lim: MotionLimits; cushion: number; breakAt: number }
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], AFTER = [3, 6, 9, 12];
export const CUSHIONS: [string, number, number][] = [["2야드 안", -99, 2], ["2~5야드", 2, 5], ["5야드 넘게", 5, 99]];
/** 자료의 대인 수비 플레이에서, 맡은 리시버가 던지기 전에 꺾은 짝 */
export function manPairs(file: string, use: (held: boolean) => boolean = () => true): ManPair[] {
  const { cases, held } = loadDropbacks("arrive", `data/derived/${file}.json`);
  return cases.flatMap((c, i) => {
    if (c.real.type !== "Man" || !use(held[i])) return [];
    const T = c.real.throw, who = new Map([...c.who].map(([s, w]) => [s, w.path[0]]));
    return resolveDefense(c.defense, c.offense, who, { ballX: c.ballX, losY: LOS }).man.flatMap((d) => {
      const r = c.who.get(d.covers), q = c.who.get(d.slot);
      if (r?.group !== "route" || !q || !r.path[T] || !q.path[T]) return [];
      const b = breakTime(r.path.filter(Boolean));
      return b === undefined || b * 10 + AFTER[0] > T ? [] : [{ rec: r.path.slice(0, T + 1), def: q.path.slice(0, T + 1), lim: limits[POSITION_GROUP[d.position]], cushion: q.path[0].y - r.path[0].y, breakAt: Math.round(b * 10) }];
    });
  });
}
export function breakLoss(pairs: ManPair[], rule: ManRule) {
  const sim = pairs.map((p) => coverReceiver(p.rec, p.def[0], p.lim, rule)), cells = CUSHIONS.flatMap(([name, lo, hi]) => AFTER.flatMap((k) => {
    const idx = pairs.flatMap((p, i) => (p.cushion >= lo && p.cushion < hi && p.breakAt + k < p.rec.length ? [i] : [])); if (idx.length < 10) return [];
    const at = (i: number) => pairs[i].breakAt + k, real = idx.map((i) => dist(pairs[i].def[at(i)], pairs[i].rec[at(i)])), got = idx.map((i) => dist(sim[i][at(i)], pairs[i].rec[at(i)])), pos = mean(idx.map((i) => dist(sim[i][at(i)], pairs[i].def[at(i)])));
    return [{ name, k, n: idx.length, real, got, pos, sep: mean(Q5.map((q) => Math.abs(quantile(real, q) - quantile(got, q)))) }];
  })), n = cells.reduce((s, c) => s + c.n, 0);
  return { cells, L: cells.reduce((s, c) => s + (c.n * (c.pos + c.sep)) / n, 0) };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/man_break_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), f = (v: number[]) => Q5.map((p) => quantile(v, p).toFixed(1)).join("/");
  const say = (name: string, pairs: ManPair[], rule: ManRule) => { const l = breakLoss(pairs, rule); console.log(`${name} ${JSON.stringify(rule)}\n  짝 ${pairs.length}  손실 ${l.L.toFixed(3)}`); for (const c of l.cells) console.log(`    쿠션 ${c.name.padEnd(8)} 꺾고 ${(c.k / 10).toFixed(1)}초 n${String(c.n).padEnd(5)} 거리 실제 ${f(c.real)} 규칙 ${f(c.got)}  자리의 오차 ${c.pos.toFixed(2)}`); };
  if (arg("show")) { const v = process.argv.includes("--check") ? manPairs("pass_dropbacks", (h) => h) : manPairs("pass_dropbacks_2018_fit"); say("지금", v, DEFAULT_MAN_RULE); say("고친 것", v, { ...DEFAULT_MAN_RULE, ...JSON.parse(arg("show")!) }); }
  else {
    const v = manPairs("pass_dropbacks_2018_fit"), KEYS = ["closeGain", "closeDepth", "breakSlow", "breakTurn"] as const, STEP = { closeGain: 0.25, closeDepth: 0.25, breakSlow: 0.05, breakTurn: 5 }, LOW = { closeGain: 0, closeDepth: -1, breakSlow: 0, breakTurn: 10 }, TOP = { closeGain: 8, closeDepth: 3, breakSlow: 0.95, breakTurn: 90 }, seen = new Map<string, number>();
    const loss = (r: ManRule) => { const k = KEYS.map((x) => r[x]!.toFixed(2)).join(); if (!seen.has(k)) seen.set(k, breakLoss(v, r).L); return seen.get(k)!; };
    const moves = [...KEYS.flatMap((k) => [1, -1].map((s) => [[k, s]] as [(typeof KEYS)[number], number][])), ...KEYS.flatMap((a, i) => KEYS.slice(i + 1).flatMap((b) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([s, u]) => [[a, s], [b, u]] as [(typeof KEYS)[number], number][])))];
    let top: ManRule | undefined, tl = Infinity;
    for (const s of [{ closeGain: 1, closeDepth: 0.5, breakSlow: 0.7, breakTurn: 30 }, { closeGain: 3, closeDepth: 0, breakSlow: 0.85, breakTurn: 20 }, { closeGain: 2, closeDepth: 1, breakSlow: 0.5, breakTurn: 45 }]) {
      let best: ManRule = { ...DEFAULT_MAN_RULE, ...s }, bl = loss(best);
      for (let moved = true; moved;) { moved = false; for (const m of moves) for (;;) { const next = { ...best }; for (const [k, d] of m) next[k] = +(next[k]! + d * STEP[k]).toFixed(2); if (m.some(([k]) => next[k]! < LOW[k] || next[k]! > TOP[k])) break; const l = loss(next); if (l < bl - 1e-6) { best = next; bl = l; moved = true; } else break; } }
      console.log(`출발 ${JSON.stringify(s)}: 손실 ${bl.toFixed(3)} ${JSON.stringify(best)} (${seen.size}번)`); if (bl < tl) { tl = bl; top = best; }
    }
    say("지금", v, DEFAULT_MAN_RULE); say("맞춘 것", v, top!);
  }
}
