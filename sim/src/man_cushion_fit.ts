// N76의 대인 규칙(cushionTime, comeDown, wideShare, hipRead)의 값을 2018 시즌의 맞추는 절반에서 맞춘다. 자는 man_rule_fit.ts의 손실. 난수가 없다. 모은 값만 찍는다.
// 사용법: node src/man_cushion_fit.ts                  경기를 번갈아 둘로 나눠 한쪽에서 맞추고 다른 쪽에서 재기 (두 방향), 그리고 전체에서 맞추기
//         node src/man_cushion_fit.ts --check21='{…}'  그 값을 2021 시즌의 맞추는 절반에서 (고른 뒤에 한 번만)
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { allPairs, halves, m47Cover, nowCover, report, ruleLoss, type Cover, type Pair } from "./man_rule_fit.ts";

const KEYS = ["cushionTime", "comeDown", "wideShare", "hipRead"] as const, LOW = [0.02, 0, 0, 0], TOP = [2, 1.5, 1, 1], STEP = [0.08, 0.1, 0.15, 0.1];
type Values = Pick<ManRule, (typeof KEYS)[number]>;
const values = (x: number[]) => Object.fromEntries(KEYS.map((k, i) => [k, x[i]])) as Values, coverOf = (v: Values): Cover => (r, s, l, b) => coverReceiver(r, s, l, { ...DEFAULT_MAN_RULE, ...v }, b);
/** 넬더-미드. turn은 첫 걸음의 크기와 쪽 */
function simplex(f: (x: number[]) => number, x0: number[], turn: number, max: number): { x: number[]; l: number } {
  const n = x0.length; let count = 0;
  const at = (x: number[]) => { const c = x.map((v, i) => Math.min(TOP[i], Math.max(LOW[i], v))); count++; return { x: c, l: f(c) }; };
  let v = [at(x0), ...x0.map((_, i) => at(x0.map((u, j) => (j === i ? u + turn * STEP[i] : u))))];
  while (count < max) {
    v.sort((a, b) => a.l - b.l); if (v[n].l - v[0].l < 3e-5) break;
    const mid = x0.map((_, j) => v.slice(0, n).reduce((s, p) => s + p.x[j], 0) / n), go = (t: number) => at(mid.map((m, j) => m + t * (v[n].x[j] - m))), r = go(-1);
    if (r.l < v[0].l) { const e = go(-2); v[n] = e.l < r.l ? e : r; }
    else if (r.l < v[n - 1].l) v[n] = r;
    else { const k = go(r.l < v[n].l ? -0.5 : 0.5); if (k.l < Math.min(r.l, v[n].l)) v[n] = k; else v = [v[0], ...v.slice(1).map((p) => at(p.x.map((u, j) => (u + v[0].x[j]) / 2)))]; }
  }
  return v.sort((a, b) => a.l - b.l)[0];
}
/** 서로 먼 네 출발점에서 짝의 셋 중 하나로 거칠게, 가장 좋은 것을 짝 전체에서 걸음을 바꿔 세 번 곱게 */
export function fit(pairs: Pair[]): Values {
  const loss = (v: Pair[]) => (x: number[]) => ruleLoss(v, coverOf(values(x))).L, rough = loss(pairs.filter((_, i) => i % 3 === 0)), full = loss(pairs);
  let best = [[0.2, 0.3, 0.5, 0.3], [0.6, 0.8, 0.2, 0.1], [0.1, 0.1, 0.8, 0.5], [1, 0.5, 0.05, 0.05]].map((x) => simplex(rough, x, 1, 80)).sort((a, b) => a.l - b.l)[0];
  best = { ...best, l: Infinity };
  for (const turn of [0.7, -0.7, 0.4]) { const next = simplex(full, best.x, turn, 60); if (next.l < best.l) best = next; }
  return values(best.x.map((v) => +v.toFixed(3)));
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/man_cushion_fit.ts")) {
  const check = process.argv.find((a) => a.startsWith("--check21="))?.slice(10);
  if (check) { const v = allPairs("pass_dropbacks", (h) => !h); report("지금", v, nowCover); report("N47의 M", v, m47Cover); report(check, v, coverOf(JSON.parse(check)), true); }
  else {
    const all = allPairs(), [A, B] = halves(all);
    for (const [name, from, to] of [["A에서 맞춰 B에서", A, B], ["B에서 맞춰 A에서", B, A]] as const) { const v = fit(from); console.log(`${name}: ${JSON.stringify(v)}`); report("  지금", to, nowCover); report("  M", to, m47Cover); report("  이 규칙", to, coverOf(v)); }
    const v = fit(all); console.log(`전체: ${JSON.stringify(v)}`); report("  이 규칙", all, coverOf(v), true);
  }
}
