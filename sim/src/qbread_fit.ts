// QB가 언제, 누구에게 던지는지를 실제 패스(2018 시즌)에서 재고 규칙의 값을 맞춘다.
// 사용법: node src/qbread_fit.ts
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { breakOnBall } from "./ballreact.ts";
import { airTime, breakTime } from "./qb.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Sample { res: string; formation: string; throw: number; arrive: number; qb: [number, number][];
  recs: { target: boolean; pos: string; route: string | null; path: [number, number][] }[]; defs: { pos: string; path: [number, number][] }[] }
const raw: Sample[] = JSON.parse(readFileSync(localPath("data/derived/qb_decision_samples.json"), "utf8"));
// 데이터 좌표(x: 공격 방향, y: 좌우)를 시뮬레이터 좌표(x: 좌우, y: 공격 방향)로
const v = (p: [number, number]): Vec => ({ x: p[1], y: p[0] });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const limFor = (pos: string) => (pos === "CB" ? limits.CB : /S|DB/.test(pos) ? limits.S : limits.LB);
const q5 = (a: number[]) => [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => +quantile(a, p).toFixed(2));

/** QB가 드롭백을 마친 시각(초): 뒤로 2 yd/s 넘게 움직인 뒤, 뒤로 가는 속도가 1 yd/s 아래로 처음 떨어지는 순간. */
const setTime = (qb: Vec[]) => { let moved = false; for (let i = 1; i < qb.length; i++) { const back = (qb[i - 1].y - qb[i].y) / 0.1; if (back > 2) moved = true; else if (moved && back < 1) return i / 10; } return undefined; };

const plays = raw.map((s, i) => {
  const qb = s.qb.map(v), recs = s.recs.map((r) => ({ ...r, p: r.path.map(v) })), tgt = recs.find((r) => r.target)!;
  return { s, heldOut: i % 2 === 1, qb, recs, tgt, T: s.throw / 10, set: setTime(qb), brk: breakTime(tgt.p.slice(0, s.arrive + 1)) };
});
console.log(`${plays.length} passes. time to throw ${q5(plays.map((p) => p.T))}`);
const withSet = plays.filter((p) => p.set !== undefined);
console.log(`QB set time (${(100 * withSet.length / plays.length).toFixed(0)}% of plays have one before the throw): ${q5(withSet.map((p) => p.set!))}   throw - set: ${q5(withSet.map((p) => p.T - p.set!))}`);
console.log(`QB depth at throw ${q5(plays.map((p) => -p.qb[p.qb.length - 1].y))}  at snap ${q5(plays.map((p) => -p.qb[0].y))}`);
const withBrk = plays.filter((p) => p.brk !== undefined);
console.log(`target has a break in ${(100 * withBrk.length / plays.length).toFixed(0)}% of plays. break time ${q5(withBrk.map((p) => p.brk!))}  throw - break: ${q5(withBrk.map((p) => p.T - p.brk!))}`);
const byRoute: Record<string, typeof plays> = {};
for (const p of plays) (byRoute[p.tgt.route ?? "none"] ??= []).push(p);
console.log("route       n   throw time p25/50/75   has break  throw-break p25/50/75   target depth at throw p25/50/75   arrival depth p50");
for (const [r, ps] of Object.entries(byRoute).sort((a, b) => b[1].length - a[1].length)) {
  const b = ps.filter((p) => p.brk !== undefined), f = (a: number[]) => [0.25, 0.5, 0.75].map((q) => quantile(a, q).toFixed(1).padStart(5)).join(" ");
  console.log(`${r.padEnd(8)} ${String(ps.length).padStart(5)}   ${f(ps.map((p) => p.T))}   ${(100 * b.length / ps.length).toFixed(0).padStart(4)}%   ${b.length > 20 ? f(b.map((p) => p.T - p.brk!)) : "".padStart(17)}   ${f(ps.map((p) => p.tgt.p[p.s.throw].y))}   ${quantile(ps.map((p) => p.tgt.p[Math.min(p.s.arrive, p.tgt.p.length - 1)].y), 0.5).toFixed(1)}`);
}

// ── 1. 던지는 시점: 타깃이 꺾은 뒤 얼마 만에 던지는가 ──────────────────────────
const brkPlays = plays.filter((p) => p.brk !== undefined);
const after = (set: typeof plays) => set.map((p) => p.T - p.brk!);
const fitHalf = brkPlays.filter((p) => !p.heldOut), testHalf = brkPlays.filter((p) => p.heldOut);
console.log(`\nthrow minus target's break, all routes with a break before arrival (n=${brkPlays.length}): ${q5(after(brkPlays))}`);
// 창이 열리는 시점 = 하위 25% (그보다 늦은 패스는 다른 리시버를 먼저 봤거나 기다린 것으로 본다)
const releaseAfterBreak = +quantile(after(fitHalf), 0.25).toFixed(1);
console.log(`releaseAfterBreak (p25 on the fit half) = ${releaseAfterBreak}s.  held-out share thrown before break+${releaseAfterBreak}: ${(100 * testHalf.filter((p) => p.T < p.brk! + releaseAfterBreak - 1e-9).length / testHalf.length).toFixed(0)}%`);
// 타깃을 안다고 할 때 던지는 시각을 얼마나 맞히는가 (held-out, 드롭백 완료 시각이 잡힌 플레이)
const tv = testHalf.filter((p) => p.set !== undefined);
const mae = (f: (p: (typeof plays)[number]) => number) => mean(tv.map((p) => Math.abs(f(p) - p.T)));
const medBias = (f: (p: (typeof plays)[number]) => number) => quantile(tv.map((p) => f(p) - p.T), 0.5);
const timing = {
  n: tv.length,
  at_qb_set: { mean_abs_error: +mae((p) => p.set!).toFixed(3), median_error: +medBias((p) => p.set!).toFixed(2) },
  later_of_set_and_break_window: { mean_abs_error: +mae((p) => Math.max(p.set!, p.brk! + releaseAfterBreak)).toFixed(3), median_error: +medBias((p) => Math.max(p.set!, p.brk! + releaseAfterBreak)).toFixed(2) },
  constant_median_time: { mean_abs_error: +mae(() => quantile(fitHalf.map((p) => p.T), 0.5)).toFixed(3) },
};
console.log(`predicting the throw time when the target is known (held-out, n=${tv.length}):`);
for (const [k, o] of Object.entries(timing)) if (typeof o === "object") console.log(`   ${k.padEnd(32)} mean abs error ${o.mean_abs_error.toFixed(2)}s${"median_error" in o ? `   median error ${o.median_error >= 0 ? "+" : ""}${o.median_error}s` : ""}`);

// ── 2. 누구에게: 던지는 순간, 각 리시버에게 던졌다면 도착 때 수비수와의 거리 (공 반응 규칙으로 예측) ──
const predict = (p: (typeof plays)[number], rec: Vec[]) => {
  const k = p.s.throw, from = p.qb[k];
  let j = k + 1;
  for (let it = 0; it < 5; it++) j = Math.min(rec.length - 1, k + Math.max(1, Math.round(airTime(dist(from, rec[j])) / 0.1)));
  const aim = rec[j];
  return Math.min(...p.s.defs.map((d) => { const a = v(d.path[0]), b = v(d.path[1]); const path = breakOnBall(b, { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }, aim, j - k, limFor(d.pos)); return dist(path[path.length - 1], aim); }));
};
const now = (p: (typeof plays)[number], rec: Vec[]) => Math.min(...p.s.defs.map((d) => dist(v(d.path[1]), rec[p.s.throw])));
const test = plays.filter((p) => p.heldOut);
const predT: number[] = [], predO: number[] = []; let topPred = 0, topNow = 0, chance = 0, downfield = 0, topPredDown = 0;
for (const p of test) {
  const sp = p.recs.map((r) => predict(p, r.p)), sn = p.recs.map((r) => now(p, r.p)), ti = p.recs.findIndex((r) => r.target);
  predT.push(sp[ti]); p.recs.forEach((_, i) => { if (i !== ti) predO.push(sp[i]); });
  if (sp[ti] === Math.max(...sp)) topPred++;
  if (sn[ti] === Math.max(...sn)) topNow++;
  chance += 1 / p.recs.length;
  // 스크리미지 라인 3야드 너머의 리시버만 놓고 보면
  const down = p.recs.map((r, i) => ({ i, d: r.p[p.s.throw].y })).filter((o) => o.d >= 3);
  if (down.length >= 2 && down.some((o) => o.i === ti)) { downfield++; if (sp[ti] === Math.max(...down.map((o) => sp[o.i]))) topPredDown++; }
}
const choice = {
  n: test.length, target_predicted_separation: q5(predT), other_receivers_predicted_separation: q5(predO),
  target_is_most_open_by_prediction: +(topPred / test.length).toFixed(3), target_is_most_open_right_now: +(topNow / test.length).toFixed(3), by_chance: +(chance / test.length).toFixed(3),
  among_downfield_receivers: { n: downfield, target_is_most_open_by_prediction: +(topPredDown / downfield).toFixed(3) },
  share_of_targets_below: [1, 1.5, 2, 3].map((x) => ({ yards: x, share: +(predT.filter((s) => s < x).length / predT.length).toFixed(3) })),
};
console.log(`\nwho gets the ball (held-out, n=${test.length}). predicted separation at arrival p10/25/50/75/90: target ${choice.target_predicted_separation}   other receivers ${choice.other_receivers_predicted_separation}`);
console.log(`   target is the most open receiver: by predicted arrival separation ${(100 * choice.target_is_most_open_by_prediction).toFixed(0)}%, by separation right now ${(100 * choice.target_is_most_open_right_now).toFixed(0)}%, by chance ${(100 * choice.by_chance).toFixed(0)}%`);
console.log(`   among receivers 3+ yd downfield (n=${downfield}): ${(100 * choice.among_downfield_receivers.target_is_most_open_by_prediction).toFixed(0)}%`);
console.log(`   share of real targets with predicted separation below 1 / 1.5 / 2 / 3 yd: ${choice.share_of_targets_below.map((x) => (100 * x.share).toFixed(0) + "%").join(" / ")}`);
const ws = plays.filter((p) => p.set !== undefined);
writeFileSync(new URL("params/qb_read.json", root), JSON.stringify({
  note: "QB가 언제, 누구에게 던지는지를 2018 시즌 일반 드롭백 패스에서 잰 값 (sim/src/qbread_fit.ts). 단위는 초, 야드. 분위수는 10/25/50/75/90%. 러셔가 데이터에 없어서 압박 때문에 던진 패스가 섞여 있다.",
  n_passes: plays.length, time_to_throw: q5(plays.map((p) => p.T)),
  qb_set: { share_with_set_before_throw: +(ws.length / plays.length).toFixed(3), set_time: q5(ws.map((p) => p.set!)), throw_minus_set: q5(ws.map((p) => p.T - p.set!)) },
  throw_minus_break: { n: brkPlays.length, all: q5(after(brkPlays)), by_route: Object.fromEntries(Object.entries(byRoute).filter(([, ps]) => ps.filter((p) => p.brk !== undefined).length >= 100).map(([r, ps]) => [r, { n: ps.filter((p) => p.brk !== undefined).length, share_with_break: +(ps.filter((p) => p.brk !== undefined).length / ps.length).toFixed(2), quantiles: q5(after(ps.filter((p) => p.brk !== undefined))) }])) },
  rule: { releaseAfterBreak }, throw_time_prediction_held_out: timing, target_choice_held_out: choice }, null, 1) + "\n");
console.log("wrote params/qb_read.json");
