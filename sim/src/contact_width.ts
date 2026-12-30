// 실제의 붙는 거리의 폭 (연구 그래프의 N50, M1). data/derived/run_samples.json이 있어야 한다. 맞추는 절반만 쓴다.
// 수비수의 0.1초마다(그 무리의 readDelay부터 첫 접촉까지) 가장 가까운 블로커까지의 거리 d와 엔진의 겨냥점 쪽 속도(brush.ts의 speeds와 같은 식)를 낸다.
// 속도 ÷ (같은 갈래(front, lb, back × 볼캐리어가 라인 뒤, 넘은 뒤)의 d ≥ 2.5야드의 평균). φ(d) = 1 − 그 비: 0.2야드 칸마다, 갈래는 그 칸에 든 시간으로 무게를 준다.
// φ를 d가 커질수록 줄기만 하게 고르고(isotonic, 무게는 칸의 시간), 0보다 작으면 0으로 자르고, 가장 큰 값으로 나눈다. d ≥ 2.5는 나누는 기준이라 φ = 0으로 둔다 (2.4~2.6의 칸은 잰 값 그대로).
//   그 너머의 칸도 잰 값으로 고르면(--far-raw) 기준의 평균이 0이라 고른 값이 0에 아주 가까운 양수로 남아 100%만 27.1야드가 된다 (실제). 이 읽기는 처음 돌린 뒤에 정했고 0~90%는 어느 쪽이든 같다. 둘 다 찍는다.
// φ(d) = P(붙는 거리 > d)로 읽는다. 분위 p는 φ가 1 − p인 d (칸의 가운데 사이는 곧은 선). 0%는 φ가 1인 평평한 곳의 마지막 칸의 가운데, 100%는 φ가 처음 0이 되는 칸의 가운데.
// 사용법: node src/contact_width.ts [--engine] [--seed=1] [--boot=1000] [--all-bins] [--far-raw] [--out=파일]
//   --engine: 지금의 엔진을 같은 런의 실제 스냅에서 시드 하나로 돌린 궤적을 같은 자로 (자의 시험: 0.9 가까이의 계단이 보여야 한다). run.ts의 ruleOverrides의 인자도 받는다 (N50의 검수: --contact-q의 넓은 분포를 넣어도 폭 0.1쯤으로 읽혀, 이 자는 붙는 거리의 분포를 되찾지 못한다)
//   --all-bins: 6야드 너머의 칸도 찍는다. 경기 단위 부트스트랩의 시드는 20261224
import { writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, ruleOverrides, type DefClass, type RunRule } from "./run.ts";
import { dist, loadRunPlays, rolesOf, ruleRunFromSnap, simAsPlay, velAt, wideZoneFlow, type LabPlay } from "./run_lab.ts";

export const BIN = 0.2, FAR = 2.5, CENTRE = 0.9, FLOOR = 0.3, NB = 400;
const CLS: DefClass[] = ["front", "lb", "back"], NK = 6;
/** 경기 하나(또는 여럿)의 합. sum, n: 갈래 × 칸의 속도의 합과 눈금의 수. far: 갈래마다 d ≥ FAR의 [합, 수]. */
export interface Tally { sum: Float64Array; n: Float64Array; far: Float64Array }
export const none = (): Tally => ({ sum: new Float64Array(NK * NB), n: new Float64Array(NK * NB), far: new Float64Array(NK * 2) });
export function tally(pl: LabPlay, rule: RunRule, o: Tally): void {
  const at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
  for (const d of pl.def) for (let k = Math.round(rule.readDelay[d.cls] * 10); k < pl.stop; k++) {
    const q = at(d.p, k), near = Math.min(...pl.off.map((b) => dist(at(b.p, k), q)));
    const c = at(pl.car, k), cv = velAt(pl.car, Math.min(k + 1, pl.car.length - 1)), v = velAt(d.p, Math.min(k + 1, d.p.length - 1)), T = Math.min(1.5, dist(q, c) / d.lim.vMax) * rule.leadGain[d.cls];
    const ax = c.x + cv.x * T - q.x, ay = c.y + cv.y * T - q.y, s = (v.x * ax + v.y * ay) / (Math.hypot(ax, ay) || 1e-9), g = CLS.indexOf(d.cls) * 2 + (c.y > 0 ? 1 : 0), b = g * NB + Math.min(NB - 1, Math.floor(near / BIN + 1e-9));
    o.sum[b] += s; o.n[b]++; if (near >= FAR) { o.far[2 * g] += s; o.far[2 * g + 1]++; }
  }
}
export function pool(ts: Tally[]): Tally { const o = none(); for (const t of ts) for (const k of ["sum", "n", "far"] as const) for (let i = 0; i < o[k].length; i++) o[k][i] += t[k][i]; return o; }
export const centre = (b: number) => (b + 0.5) * BIN;
/** 무게를 준, 줄기만 하는 고르기 (PAV). */
export function isoDown(y: number[], w: number[]): number[] {
  const st: { s: number; w: number; k: number }[] = [];
  y.forEach((v, i) => { st.push({ s: v * w[i], w: w[i], k: 1 }); while (st.length > 1 && st[st.length - 1].s / st[st.length - 1].w > st[st.length - 2].s / st[st.length - 2].w) { const b = st.pop()!, a = st[st.length - 1]; a.s += b.s; a.w += b.w; a.k += b.k; } });
  return st.flatMap((x) => Array.from({ length: x.k }, () => x.s / x.w));
}
export interface Curve { d: number[]; n: number[]; raw: number[]; iso: number[]; phi: number[] }
/** farRaw: d ≥ FAR의 칸도 0으로 두지 않고 잰 값으로 고르는 다른 읽기. */
export function curve(t: Tally, farRaw = false): Curve {
  const free = Array.from({ length: NK }, (_, g) => t.far[2 * g] / t.far[2 * g + 1]), d: number[] = [], n: number[] = [], raw: number[] = [];
  for (let b = 0; b < NB; b++) { let s = 0, m = 0; for (let g = 0; g < NK; g++) { const i = g * NB + b; if (t.n[i]) { s += t.n[i] - t.sum[i] / free[g]; m += t.n[i]; } } if (m) { d.push(centre(b)); n.push(m); raw.push(s / m); } }
  const iso = isoDown(raw.map((x, i) => (!farRaw && d[i] - BIN / 2 >= FAR ? 0 : x)), n), top = Math.max(iso[0], 1e-9);
  return { d, n, raw, iso, phi: iso.map((x) => Math.max(0, x) / top) };
}
/** φ가 1 − p인 d. */
export function quant(c: Curve, p: number): number {
  const y = 1 - p, e = 1e-12; if (p <= 0) { let i = 0; while (i + 1 < c.phi.length && c.phi[i + 1] >= 1 - e) i++; return c.d[i]; }
  const i = c.phi.findIndex((x) => x <= y + e); if (i < 0) return c.d[c.d.length - 1]; if (i === 0) return c.d[0];
  return c.d[i - 1] + ((c.phi[i - 1] - y) / (c.phi[i - 1] - c.phi[i])) * (c.d[i] - c.d[i - 1]);
}
export const PS = Array.from({ length: 11 }, (_, i) => i / 10);
export const recentre = (q: number[]) => q.map((x) => Math.max(FLOOR, x - q[5] + CENTRE));

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/contact_width.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), ENG = process.argv.includes("--engine"), rule: RunRule = { ...DEFAULT_RUN_RULE, ...(ENG ? ruleOverrides() : {}) };
  const fit = loadRunPlays("game").filter((p) => !p.heldOut), wide = wideZoneFlow(fit), sim = ruleRunFromSnap(rule, (pl) => rolesOf(pl, { scheme: true, wide })), sd = +(arg("seed") ?? 1), games = new Map<number, Tally>(); let used = 0;
  fit.forEach((pl, i) => { const x = ENG ? simAsPlay(pl, sim(pl, sd * 100003 + i)) : pl; if (!x) return; used++; let g = games.get(pl.s.g); if (!g) games.set(pl.s.g, (g = none())); tally(x, rule, g); });
  const list = [...games.values()], T = pool(list), FR = process.argv.includes("--far-raw"), c = curve(T, FR), q = PS.map((p) => quant(c, p)), tot = c.n.reduce((a, b) => a + b, 0), f3 = (a: number[]) => a.map((x) => x.toFixed(3)).join(", ");
  console.log(`${ENG ? `지금의 엔진 (시드 ${sd})` : "실제"}, 맞추는 절반 ${used}런 (${fit.length}런 가운데), ${list.length}경기, 수비수의 시간 ${(tot / 10).toFixed(0)}초`);
  console.log(`d ≥ ${FAR}의 평균 속도 (yd/s, 시간): ${Array.from({ length: NK }, (_, g) => `${CLS[g >> 1]} ${g % 2 ? "넘은 뒤" : "라인 뒤"} ${(T.far[2 * g] / T.far[2 * g + 1]).toFixed(2)} (${(T.far[2 * g + 1] / 10).toFixed(0)}초)`).join(", ")}`);
  console.log("| d (야드) | 시간 (초) | 몫 | φ 그대로 | isotonic | 나눈 것 |\n|---|---|---|---|---|---|");
  c.d.forEach((d, i) => { if (d < 6 || process.argv.includes("--all-bins")) console.log(`| ${(d - BIN / 2).toFixed(1)}~${(d + BIN / 2).toFixed(1)} | ${(c.n[i] / 10).toFixed(1)} | ${(100 * c.n[i] / tot).toFixed(2)}% | ${c.raw[i].toFixed(3)} | ${c.iso[i].toFixed(4)} | ${c.phi[i].toFixed(3)} |`); });
  const R = recentre(q), alt = PS.map((p) => quant(curve(T, !FR), p));
  console.log(`분위 0~100%: ${f3(q)}\n가운데를 ${CENTRE}로, ${FLOOR}에서 자름: ${f3(R)}\n25%, 50%, 75%: ${f3([0.25, 0.5, 0.75].map((p) => quant(c, p)))}, 폭 ${(quant(c, 0.75) - quant(c, 0.25)).toFixed(3)}`);
  console.log(`다른 읽기 (d ≥ ${FAR}를 ${FR ? "φ = 0으로" : "잰 값으로"}): ${f3(alt)}\n  가운데를 옮긴 것: ${f3(recentre(alt))}`);
  let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), B = +(arg("boot") ?? 1000);
  const bs = Array.from({ length: B }, () => { const x = curve(pool(list.map(() => list[Math.floor(rnd() * list.length)])), FR), a = quant(x, 0.25), b = quant(x, 0.5), e = quant(x, 0.75); return [a, b, e, e - a, a - b + CENTRE, e - b + CENTRE]; });
  const ci = (k: number) => { const s = bs.map((x) => x[k]).sort((a, b) => a - b); return [s[Math.floor(0.025 * B)], s[Math.ceil(0.975 * B) - 1]]; };
  if (B) ["25%", "50%", "75%", "75% − 25%", "25% (옮긴 것)", "75% (옮긴 것)"].forEach((n, k) => console.log(`${n}: 95% ${ci(k).map((x) => x.toFixed(3)).join("~")}`));
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ engine: ENG, runs: used, games: list.length, curve: c, quantiles: q, recentred: R, other_reading: alt }, null, 1) + "\n");
}
