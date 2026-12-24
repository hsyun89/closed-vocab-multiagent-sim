// 접촉의 규칙마다 경합의 일곱 값(run.ts의 SEVEN)을 최종 결과에 함께 맞춘다 (연구 그래프의 N36). data/derived/run_samples.json이 있어야 한다.
// run_fit.ts의 full 단계와 같은 절차(좌표를 하나씩, 실제 스냅에서 22명을 모두)이되: 경기 단위의 맞추는 절반을 모두 쓰고, 플레이마다 시드 둘, 손실에 0야드 이하의 비율의 차 × 20을 더하고, 격자의 낮은 쪽을 넓혔다.
// 맞추기: node src/contact_fit.ts --contact=mine --start=1 --out=파일
//   --from=일곱 값: 출발점 대신 그 값에서 이어 맞춘다 (세 바퀴 안에 멈추지 않은 것을 더 돌릴 때)
// 견주기: node src/contact_fit.ts --compare=파일,파일,… [--reps=8]   맞출 때 쓰지 않은 시드로 손실을 다시 잰다
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_RUN_RULE, SEVEN, ruleOverrides, type RunRule } from "./run.ts";
import { loadRunPlays, lossFull, rolesOf, ruleRunFromSnap, wideZoneFlow, type LabPlay, type RunFromSnap } from "./run_lab.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
type Seven = (typeof SEVEN)[number]; type Values = Record<Seven, number>;
/** 출발점: 지금의 값, N12의 B의 값, 그 사이. 차례는 SEVEN. */
export const STARTS = [[0.7, 0.15, 0.7, 0.4, 0.6, 1.2, 0], [1, 0.3, 1.5, 0.4, 0.9, 1, 0], [0.8, 0.06, 1, 0.6, 0.7, 1.2, 0.5]];
export const GRID: Record<Seven, number[]> = { chaseSpeed: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], shedRate: [0, 0.03, 0.06, 0.1, 0.15, 0.2, 0.3], tackleRate: [0.15, 0.2, 0.3, 0.5, 0.7, 1, 1.5, 2, 3], contactDrag: [0.2, 0.4, 0.6, 0.8, 1],
  carrierSpeed: [0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], tackleRadius: [0.6, 0.8, 1, 1.2, 1.4], engagedSpeed: [0, 0.5, 1, 1.5, 2] };
const REPS = +(arg("reps") ?? (arg("compare") ? 8 : 2)), OFFSET = arg("compare") ? 50000000 : 0; // 견줄 때의 시드는 맞출 때의 시드와 겹치지 않는다
const all = loadRunPlays("game"), fit = all.filter((p) => !p.heldOut), wide = wideZoneFlow(fit), roleOf = new Map(fit.map((pl) => [pl, rolesOf(pl, { scheme: true, wide })]));
const lossShare = (sim: RunFromSnap, set: LabPlay[]) => { // lossFull이 돌리는 플레이의 결과를 곁에서 읽어 0야드 이하의 비율을 낸다 (두 번 돌리지 않게)
  let n = 0, k = 0, sum = 0; const l = lossFull((pl, seed) => { const o = sim(pl, seed! + OFFSET); n++; sum += o.gain; if (o.gain <= 0) k++; return { ...o, carrier: [], blockers: [], defenders: [] }; }, set, REPS);
  return { full: l, share: k / n, gain: sum / n }; };
const realShare = fit.filter((p) => p.s.gain <= 0).length / fit.length, realGain = fit.reduce((s, p) => s + p.s.gain, 0) / fit.length;
export const evaluate = (rule: RunRule) => { const r = lossShare(ruleRunFromSnap(rule, (pl) => roleOf.get(pl)!), fit); return { loss: r.full + 20 * Math.abs(r.share - realShare), ...r }; };

if (arg("compare")) {
  console.log(`실제 ${realGain.toFixed(2)}야드, 0야드 이하 ${(100 * realShare).toFixed(1)}%. 플레이마다 시드 ${REPS}`);
  const rows = arg("compare")!.split(",").map((f) => { const j = JSON.parse(readFileSync(f, "utf8")), e = evaluate({ ...DEFAULT_RUN_RULE, ...j.over, ...j.values }); console.log(`${j.contact} ${j.start}: 손실 ${e.loss.toFixed(3)} (맞출 때 ${j.loss.toFixed(3)}), ${e.gain.toFixed(2)}야드, 0야드 이하 ${(100 * e.share).toFixed(1)}%  --seven=${SEVEN.map((k) => j.values[k]).join(",")}`); return { ...j, check: e }; });
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(rows, null, 1) + "\n");
} else {
  const start = +(arg("start") ?? 1), from = arg("from")?.split(",").map(Number) ?? STARTS[start - 1], over = ruleOverrides(), base: RunRule = { ...DEFAULT_RUN_RULE, ...over }, seen = new Map<string, number>();
  let v = Object.fromEntries(SEVEN.map((k, i) => [k, from[i]])) as Values, evals = 0; const t0 = Date.now();
  const at = (x: Values) => { const key = SEVEN.map((k) => x[k]).join(","); let l = seen.get(key); if (l === undefined) { evals++; seen.set(key, (l = evaluate({ ...base, ...x }).loss)); } return l; };
  let best = at(v); const first = best; const save = (done: boolean) => writeFileSync(arg("out")!, JSON.stringify({ contact: arg("contact") ?? "any", start, over, values: v, loss: best, first, evals, done }, null, 1) + "\n");
  for (let s = 0; s < 3; s++) { const before = SEVEN.map((k) => v[k]).join(",");
    for (const k of SEVEN) for (const x of GRID[k]) { const c = { ...v, [k]: x }, l = at(c); if (l < best - 1e-6) { best = l; v = c; } }
    console.log(`${arg("contact") ?? "any"} ${start} 바퀴 ${s + 1}: ${best.toFixed(3)} ${JSON.stringify(v)} (${evals}번, ${((Date.now() - t0) / 1000).toFixed(0)}초)`); save(false);
    if (SEVEN.map((k) => v[k]).join(",") === before) break; }
  save(true);
}
