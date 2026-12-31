// 대인 수비수의 규칙을 부품에서 잰다 (N76): 실제 리시버의 궤적을 그대로 주고, 맡은 수비수의 궤적을 실제와 견준다. 던지는 순간까지만. 모은 값만 찍는다.
// N47의 man_break_fit.ts와 다른 점: 꺾지 않은 루트도 넣고, 꺾은 뒤의 모양(멈춤, 옆으로, 위로)을 나누고, 규칙을 바꿔 끼울 수 있다.
// 손실 = 칸(쿠션 셋 × 모양 넷 × 시각)마다의 (자리의 오차의 평균 + 거리의 분위수 다섯의 차의 평균)을 짝의 수로 무게를 준 평균
// 사용법: node src/man_rule_fit.ts [--mod=./파일.ts] [--params='{…}'] [--cells]     규칙 하나를 2018 시즌의 맞추는 절반에서. --mod의 파일은 cover(리시버의 궤적, 출발, 한계, 값)을 내보낸다. 없으면 지금의 규칙(coverReceiver)
//         … --check21     2021 시즌의 맞추는 절반 (고른 뒤에 한 번만)
import { coverReceiver, DEFAULT_MAN_RULE } from "./coverage.ts";
import { resolveDefense } from "./defense.ts";
import type { MotionLimits } from "./kinematics.ts";
import { loadDropbacks, LOS } from "./pass_check.ts";
import { breakTime } from "./qb.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
import type { Vec } from "./types.ts";

export type Cover = (receiver: Vec[], start: Vec, lim: MotionLimits, ballX: number) => Vec[];
export interface Pair { g: number; rec: Vec[]; def: Vec[]; lim: MotionLimits; ballX: number; cushion: number; shape: Shape; from: number }
export const SHAPES = ["멈춤", "옆으로", "위로", "꺾지 않음"] as const;
type Shape = (typeof SHAPES)[number];
export const CUSHION: [string, number, number][] = [["2.5야드 안", -99, 2.5], ["2.5~5야드", 2.5, 5], ["5야드 넘게", 5, 99]];
const D = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], AFTER = [-3, 0, 3, 6, 9, 12], SNAP = [5, 10, 15, 20, 25, 30];

/** 대인 수비 플레이의 (맡은 리시버, 수비수) 짝. 플레이의 던지는 순간까지 둘 다 자리가 있는 것 */
export function allPairs(file = "pass_dropbacks_2018_fit", use: (held: boolean) => boolean = () => true): Pair[] {
  const { cases, held } = loadDropbacks("arrive", `data/derived/${file}.json`);
  return cases.flatMap((c, i) => {
    if (c.real.type !== "Man" || !use(held[i])) return [];
    const T = c.real.throw, who = new Map([...c.who].map(([s, w]) => [s, w.path[0]]));
    return resolveDefense(c.defense, c.offense, who, { ballX: c.ballX, losY: LOS }).man.flatMap((d) => {
      const r = c.who.get(d.covers), q = c.who.get(d.slot);
      if (r?.group !== "route" || !q || !r.path[T] || !q.path[T]) return [];
      const rec = r.path.slice(0, T + 1), def = q.path.slice(0, T + 1);
      if (rec.some((p) => !p) || def.some((p) => !p)) return [];
      const bt = breakTime(r.path.filter(Boolean)), b = bt === undefined ? NaN : Math.round(bt * 10), pair = { g: c.real.g, rec, def, lim: limits[POSITION_GROUP[d.position]], ballX: c.ballX, cushion: def[0].y - rec[0].y };
      if (!(b + 3 <= T)) return [{ ...pair, shape: "꺾지 않음" as const, from: 0 }];
      const k = Math.min(T, b + 6), v0 = D(rec[Math.max(0, b - 1)], rec[Math.max(0, b - 4)]) / 0.3, v = D(rec[k - 3], rec[k]) / 0.3, up = (rec[k].y - rec[k - 3].y) / 0.3;
      return [{ ...pair, shape: v < 0.45 * v0 ? "멈춤" as const : up / v > 0.6 ? "위로" as const : "옆으로" as const, from: b }];
    });
  });
}
export interface Cell { cushion: string; shape: Shape; t: number; n: number; real: number[]; got: number[]; place: number; sep: number }
export function ruleLoss(pairs: Pair[], cover: Cover): { L: number; cells: Cell[]; sim: Vec[][] } {
  const sim = pairs.map((p) => cover(p.rec, p.def[0], p.lim, p.ballX));
  const cells = CUSHION.flatMap(([cushion, lo, hi]) => SHAPES.flatMap((shape) => (shape === "꺾지 않음" ? SNAP : AFTER).flatMap((t) => {
    const idx = pairs.flatMap((p, i) => (p.shape === shape && p.cushion >= lo && p.cushion < hi && p.from + t > 0 && p.from + t < p.rec.length ? [i] : []));
    if (idx.length < 10) return [];
    const at = (i: number) => pairs[i].from + t, real = idx.map((i) => D(pairs[i].def[at(i)], pairs[i].rec[at(i)])), got = idx.map((i) => D(sim[i][at(i)], pairs[i].rec[at(i)]));
    return [{ cushion, shape, t, n: idx.length, real, got, place: mean(idx.map((i) => D(sim[i][at(i)], pairs[i].def[at(i)]))), sep: mean(Q5.map((q) => Math.abs(quantile(real, q) - quantile(got, q)))) }];
  }))), n = cells.reduce((s, c) => s + c.n, 0);
  return { L: cells.reduce((s, c) => s + (c.n * (c.place + c.sep)) / n, 0), cells, sim };
}
/** 경기를 번호의 차례로 번갈아 나눈 둘 */
export function halves(pairs: Pair[]): [Pair[], Pair[]] {
  const games = [...new Set(pairs.map((p) => p.g))].sort((a, b) => a - b), odd = new Set(games.filter((_, i) => i % 2 === 1));
  return [pairs.filter((p) => !odd.has(p.g)), pairs.filter((p) => odd.has(p.g))];
}
export const nowCover: Cover = (rec, start, lim) => coverReceiver(rec, start, lim, DEFAULT_MAN_RULE);
export const m47Cover: Cover = (rec, start, lim) => coverReceiver(rec, start, lim, { ...DEFAULT_MAN_RULE, closeGain: 2, closeDepth: 0.25, breakSlow: 0.95, breakTurn: 10 });
export function report(name: string, pairs: Pair[], cover: Cover, cells = false) {
  const l = ruleLoss(pairs, cover), f = (v: number[]) => [0.25, 0.5, 0.75].map((p) => quantile(v, p).toFixed(1)).join("/"), by = (g: (c: Cell) => boolean) => { const v = l.cells.filter(g), n = v.reduce((s, c) => s + c.n, 0); return (v.reduce((s, c) => s + c.n * (c.place + c.sep), 0) / n).toFixed(2); };
  console.log(`${name}: 짝 ${pairs.length}  손실 ${l.L.toFixed(3)} | 쿠션 ${CUSHION.map(([c]) => by((x) => x.cushion === c)).join(" / ")} | 모양 ${SHAPES.map((s) => `${s} ${by((x) => x.shape === s)}`).join(", ")}`);
  if (cells) for (const c of l.cells) console.log(`    ${c.cushion} ${c.shape} ${(c.t / 10).toFixed(1)}초 n${c.n} 거리 실제 ${f(c.real)} 규칙 ${f(c.got)} 자리의 오차 ${c.place.toFixed(2)}`);
  return l;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/man_rule_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), has = (n: string) => process.argv.includes(`--${n}`), params = JSON.parse(arg("params") ?? "{}");
  const v = has("check21") ? allPairs("pass_dropbacks", (h) => !h) : allPairs(), mod = arg("mod");
  report("지금", v, nowCover); report("N47의 M", v, m47Cover, has("cells") && !mod);
  if (mod) { const { cover } = await import(mod) as { cover: (r: Vec[], s: Vec, l: MotionLimits, p: unknown) => Vec[] }; report(mod, v, (r, s, l) => cover(r, s, l, params), has("cells")); }
}
