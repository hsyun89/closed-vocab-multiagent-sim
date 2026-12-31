// 멈추는 루트의 부품의 자 (N79): 실제 리시버가 멈춘 깊이 하나만 주고 엔진의 리시버를 그 깊이의 Hitch로 뛰게 해, 깊이와 앞속도를 실제와 견준다. 수비, 쿼터백, 의도 시험은 쓰지 않는다. 모은 값만 찍는다.
// 손실 = 칸(깊이 셋 × 멈춘 때부터의 시각)마다의 (깊이의 오차의 평균 + 0.3초 × 앞속도의 분위수 다섯의 차의 평균)을 사람 수로 무게를 준 평균
// 사용법: node src/stop_fit.ts                 2018 시즌의 맞추는 절반에서 stopTime과 settleLength를 정하고, 경기를 번갈아 둘로 나눠 두 방향으로 잰다
//         node src/stop_fit.ts --check21='{"stopTime":…,"settleLength":…}'   그 값을 2021 시즌의 맞추는 절반에서 (고른 뒤에 한 번만)
import type { MotionLimits } from "./kinematics.ts";
import { loadDropbacks } from "./pass_check.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import type { CompiledRoute } from "./route.ts";
import { followPath, POSITION_GROUP } from "./sim.ts";
import { DEFAULT_RULE, effortFor } from "./tempo.ts";
import type { Vec } from "./types.ts";

export interface StopValues { stopTime?: number; settleLength?: number }
export interface Stop { peak: number; from: number; at: number; depth: number; side: number } // 시각은 0.1초의 칸 (소수)
/** 앞속도(앞뒤 0.1초의 차분)가 최고(3.5yd/s 넘게) 뒤에 최고의 15% 밑으로 처음 떨어지는 때(at)와, 그 앞에서 85%를 마지막으로 넘긴 때(from) */
export function stopOf(p: Vec[]): Stop | undefined {
  const n = p.length - 1, v = p.map((_, k) => { const a = Math.max(0, k - 1), b = Math.min(n, k + 1); return (p[b].y - p[a].y) / ((b - a) * 0.1); });
  let peak = 0, top = 0;
  for (let k = 1; k < n; k++) {
    if (v[k] > peak) { peak = v[k]; top = k; }
    if (peak <= 3.5 || k === top || v[k] >= 0.15 * peak) continue;
    let j = k; while (j > top && v[j] < 0.85 * peak) j--;
    const at = k - 1 + (v[k - 1] - 0.15 * peak) / (v[k - 1] - v[k]), i = Math.round(at);
    return { peak, from: j + (v[j] - 0.85 * peak) / (v[j] - v[j + 1]), at, depth: p[i].y - p[0].y, side: Math.abs(p[Math.min(n, i + 5)].x - p[Math.max(0, i - 5)].x) };
  }
}
export interface Runner { g: number; y: number[]; vy: number[]; stop: Stop; lim: MotionLimits }
const slope = (y: number[]) => y.map((_, k) => { const a = Math.max(0, k - 1), b = Math.min(y.length - 1, k + 1); return (y[b] - y[a]) / ((b - a) * 0.1); });
/** 백을 뺀 리시버 가운데 던지기 전에 줄기 시작해 닿기 전에 멈춘 사람 */
export function stoppers(file = "pass_dropbacks_2018_fit", use: (held: boolean) => boolean = () => true): Runner[] {
  const { cases, held } = loadDropbacks("arrive", `data/derived/${file}.json`);
  return cases.flatMap((c, i) => use(held[i]) ? [...c.who].flatMap(([slot, w]) => {
    const position = c.offense.formation.players.find((p) => p.slot === slot)?.position;
    if (w.group !== "route" || !position || position === "RB" || position === "FB") return [];
    const T = c.real.throw, end = Math.min(w.path.length - 1, c.real.arrive ?? T), path = w.path.slice(0, end + 1);
    if (end < T || path.some((p) => !p)) return [];
    const stop = stopOf(path);
    if (!stop || stop.side >= 2.5 || stop.depth < 3.5 || stop.depth >= 15 || stop.from > T) return [];
    const y = path.map((p) => p.y - path[0].y);
    return [{ g: c.real.g, y, vy: slope(y), stop, lim: limits[POSITION_GROUP[position]] }];
  }) : []);
}
/** 그 깊이의 Hitch를 뛰는 엔진의 리시버 (깊이는 0.25야드로 맞춤) */
function hitch(cache: Map<string, { y: number[]; vy: number[] }>, depth: number, lim: MotionLimits, v: StopValues) {
  const d = Math.round(depth * 4) / 4, key = `${d}|${lim.a0}|${lim.dMax}`; let r = cache.get(key);
  if (!r) {
    const a = (160 * Math.PI) / 180, L = v.settleLength ?? 1.5, route: CompiledRoute = { points: [{ x: 0, y: 0 }, { x: 0, y: d }, { x: Math.sin(a) * L, y: d + Math.cos(a) * L }], stopAtEnd: true, openEnd: false };
    const y = followPath(route, lim, effortFor(route, { ...DEFAULT_RULE, ...v }), 12).map((f) => f.pos.y);
    cache.set(key, r = { y, vy: slope(y) });
  }
  return r;
}
export const BANDS: [number, number][] = [[3.5, 6.5], [6.5, 9], [9, 15]], BEFORE = [-12, -9, -6, -3, 0], AFTER = [0, 3, 6, 9], Q5 = [0.1, 0.25, 0.5, 0.75, 0.9];
export function stopLoss(all: Runner[], v: StopValues, times: number[]) {
  const cache = new Map<string, { y: number[]; vy: number[] }>(), sim = all.map((r) => hitch(cache, r.stop.depth, r.lim, v));
  const cells = BANDS.flatMap(([lo, hi]) => times.flatMap((t) => {
    const idx = all.flatMap((r, i) => (r.stop.depth >= lo && r.stop.depth < hi && Math.round(r.stop.at) + t >= 1 && Math.round(r.stop.at) + t < r.y.length ? [i] : []));
    if (idx.length < 10) return [];
    const at = (i: number) => Math.round(all[i].stop.at) + t, off = mean(idx.map((i) => sim[i].y[at(i)] - all[i].y[at(i)])), place = mean(idx.map((i) => Math.abs(sim[i].y[at(i)] - all[i].y[at(i)])));
    const real = idx.map((i) => all[i].vy[at(i)]), got = idx.map((i) => sim[i].vy[at(i)]), speed = mean(Q5.map((q) => Math.abs(quantile(real, q) - quantile(got, q))));
    return [{ lo, hi, t, n: idx.length, off, place, real: quantile(real, 0.5), got: quantile(got, 0.5), L: place + 0.3 * speed }];
  })), of = (c: typeof cells) => c.reduce((s, x) => s + x.n * x.L, 0) / c.reduce((s, x) => s + x.n, 0);
  return { L: of(cells), bands: BANDS.map(([lo]) => of(cells.filter((c) => c.lo === lo))), cells };
}
const grid = (a: number, b: number, s: number) => Array.from({ length: Math.round((b - a) / s) + 1 }, (_, i) => +(a + i * s).toFixed(2));
/** stopTime을 먼저, 그 위에서 settleLength. 1% 안이면 지금에 가까운 쪽 */
export function fit(v: Runner[]): Required<StopValues> {
  const pick = (xs: number[], loss: (x: number) => number) => { const L = xs.map(loss), low = Math.min(...L); return xs[L.findIndex((l) => l <= low * 1.01)]; };
  const stopTime = pick(grid(0.8, 2.4, 0.05), (x) => stopLoss(v, { stopTime: x }, BEFORE).L);
  return { stopTime, settleLength: pick(grid(0.1, 1.5, 0.1).reverse(), (x) => stopLoss(v, { stopTime, settleLength: x }, AFTER).L) };
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/stop_fit.ts")) {
  const check = process.argv.find((a) => a.startsWith("--check21="))?.slice(10), f = (x: number) => x.toFixed(3);
  const say = (name: string, v: Runner[], x: StopValues, cells = false) => { const b = stopLoss(v, x, BEFORE), a = stopLoss(v, x, AFTER); console.log(`${name}: 앞 ${f(b.L)} (깊이 ${b.bands.map(f).join(" / ")}) 뒤 ${f(a.L)}`); if (cells) for (const c of [...b.cells, ...a.cells.filter((c) => c.t > 0)]) console.log(`    깊이 ${c.lo}~${c.hi} ${(c.t / 10).toFixed(1)}초 n${c.n} 깊이의 차 ${c.off.toFixed(2)} |${c.place.toFixed(2)}| 앞속도 실제 ${c.real.toFixed(1)} 엔진 ${c.got.toFixed(1)}`); };
  if (check) { const v = stoppers("pass_dropbacks", (h) => !h); console.log(`2021 시즌의 맞추는 절반 ${v.length}명`); say("지금", v, {}, true); say(check, v, JSON.parse(check), true); }
  else {
    const v = stoppers(), games = [...new Set(v.map((r) => r.g))].sort((a, b) => a - b), odd = new Set(games.filter((_, i) => i % 2)), A = v.filter((r) => !odd.has(r.g)), B = v.filter((r) => odd.has(r.g));
    console.log(`2018 시즌의 맞추는 절반 ${v.length}명, 경기 ${games.length} (둘로 ${A.length} / ${B.length})`);
    for (const [name, from, to] of [["A에서 맞춰 B에서", A, B], ["B에서 맞춰 A에서", B, A]] as const) { const x = fit(from); say(`${name} 지금`, to, {}); say(`${name} ${JSON.stringify(x)}`, to, x); }
    const x = fit(v); say("전체 지금", v, {}, true); say(`전체 ${JSON.stringify(x)}`, v, x, true);
    console.log("stopTime마다의 앞 손실:", grid(1, 2.4, 0.1).map((t) => `${t} ${f(stopLoss(v, { stopTime: t }, BEFORE).L)}`).join(", "));
    console.log("settleLength마다의 뒤 손실:", grid(0.1, 1.5, 0.2).map((s) => `${s} ${f(stopLoss(v, { ...x, settleLength: s }, AFTER).L)}`).join(", "));
  }
}
