// 명세의 시험을 한 엔진에 돌려 "검사 값"의 목록으로 낸다. regress.ts(회귀 검사)와 entangle.ts(얽힘의 결과 측정)가 함께 쓴다.
// 여기 있는 것은 모두 엔진을 공통 인터페이스(engine.ts)로만 부른다. 부품별 지표(run_lab.ts의 lossDef 등)는 구현의 안쪽을 부르므로 여기에 없다.
import type { Vec } from "./types.ts";
import type { Engine } from "./engine.ts";
import { runAllTests } from "./intent.ts";
import { mean } from "./realroutes.ts";
import { dist, fullMetrics, lineOf, rolesOf, runInput, velAt, type LabPlay } from "./run_lab.ts";

export interface Check { id: string; group: "intent" | "post_hoc" | "realism"; pass: boolean; nums: number[]; text: string }
/** 잰 값의 문장에서 숫자를 모두 뽑는다 (시험마다 문장의 꼴이 고정이라 같은 자리의 숫자끼리 비교할 수 있다). */
export const numsOf = (text: string) => (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

/** 의도 시험 27개와 사후 추가 시험. */
export function testChecks(engine: Engine, seedBase = 7919, only?: (id: string) => boolean): Check[] {
  const r = runAllTests(engine, seedBase, only);
  return [...r.intent.map((t) => ({ ...t, group: "intent" as const })), ...r.postHoc.map((t) => ({ ...t, group: "post_hoc" as const }))].map((t) => ({ id: t.id, group: t.group, pass: t.pass, nums: numsOf(t.measured), text: t.measured }));
}

// ---- 사실성: 실제 런의 스냅 위치와 실제 플레이에서 읽은 임무를 넣고 22명을 모두 돌린다 ----
/** 22명을 모두 시뮬레이션했을 때 각 무리의 위치 오차(야드). 스냅부터 실제 첫 접촉까지, 시뮬레이션이 먼저 끝나면 끝난 자리에 둔다. 기준선은 서 있기(볼캐리어는 핸드오프 때의 속도로 직진). */
export function trajectoryErrors(engine: Engine, plays: LabPlay[], wide: number, seeds: number[]) {
  const acc: Record<string, number[]> = { line: [], other_blockers: [], front: [], lb: [], back: [], carrier: [] }, base: Record<string, number[]> = { line: [], other_blockers: [], front: [], lb: [], back: [], carrier: [] };
  const err = (sim: Vec[], real: Vec[], from: number, to: number) => { let s = 0; for (let k = from; k <= to; k++) s += dist(sim[Math.min(k, sim.length - 1)], real[k]); return s / (to - from + 1); };
  plays.forEach((pl, k) => {
    const line = new Set(lineOf(pl)), h = pl.s.handoff, v0 = velAt(pl.car, h);
    pl.off.forEach((o, i) => base[line.has(i) ? "line" : "other_blockers"].push(err([o.p[0]], o.p, 0, pl.stop)));
    pl.def.forEach((d) => base[d.cls].push(err([d.p[0]], d.p, 0, pl.stop)));
    if (pl.stop > h) base.carrier.push(mean(pl.car.slice(h, pl.stop + 1).map((q, i) => dist(q, { x: pl.car[h].x + v0.x * i * 0.1, y: pl.car[h].y + v0.y * i * 0.1 }))));
    for (const sd of seeds) {
      const r = engine.runFromSnap(runInput(pl, rolesOf(pl, { scheme: true, wide })), sd * 100003 + k);
      pl.off.forEach((o, i) => acc[line.has(i) ? "line" : "other_blockers"].push(err(r.blockers[i], o.p, 0, pl.stop)));
      pl.def.forEach((d, i) => acc[d.cls].push(err(r.defenders[i], d.p, 0, pl.stop)));
      if (pl.stop > h) acc.carrier.push(err(r.carrier, pl.car, h, pl.stop));
    }
  });
  return Object.fromEntries(Object.keys(acc).map((g) => [g, { sim: +mean(acc[g]).toFixed(3), baseline: +mean(base[g]).toFixed(3) }])) as Record<string, { sim: number; baseline: number }>;
}

export interface RealismOptions { wide: number; seeds: number[] }
/** 런 쪽 사실성의 잰 값 전부. 기준은 docs/engine_spec.md의 S1~S9와 같다. */
export function runRealism(engine: Engine, plays: LabPlay[], opt: RealismOptions) {
  const full = fullMetrics((pl, seed) => engine.runFromSnap(runInput(pl, rolesOf(pl, { scheme: true, wide: opt.wide })), seed), plays, opt.seeds);
  return { full, trajectories: trajectoryErrors(engine, plays, opt.wide, opt.seeds.slice(0, 2)) };
}
export type RunRealism = ReturnType<typeof runRealism>;
/** 사실성의 검사 값. 통과 기준은 명세 1판(docs/engine_spec.md 3절)에 적힌 숫자다. */
export function realismChecks(m: RunRealism): Check[] {
  const f = m.full, t = m.trajectories, d = (o: { real: number; sim: number }) => Math.abs(o.sim - o.real), dq = (o: { real: number[]; sim: number[] }) => Math.max(...o.sim.map((x, i) => Math.abs(x - o.real[i])));
  const c = (id: string, pass: boolean, nums: number[], text: string): Check => ({ id, group: "realism", pass, nums, text });
  const ratio = (g: string) => t[g].sim / t[g].baseline;
  return [
    c("S1", d(f.gain_mean) <= 0.3, [f.gain_mean.sim], `평균 야드 ${f.gain_mean.sim} (실제 ${f.gain_mean.real})`),
    c("S2", dq(f.gain_quantiles) <= 1, f.gain_quantiles.sim, `야드 분위수 ${f.gain_quantiles.sim.join(" / ")} (실제 ${f.gain_quantiles.real.join(" / ")})`),
    c("S3", d(f.loss_or_zero) <= 0.05, [f.loss_or_zero.sim], `0야드 이하 ${f.loss_or_zero.sim} (실제 ${f.loss_or_zero.real})`),
    c("S4", d(f.ten_plus) <= 0.03, [f.ten_plus.sim], `10야드 이상 ${f.ten_plus.sim} (실제 ${f.ten_plus.real})`),
    c("S5", dq(f.first_contact_time) <= 0.5 && dq(f.first_contact_depth) <= 1.5, [...f.first_contact_time.sim, ...f.first_contact_depth.sim], `첫 접촉 시각 ${f.first_contact_time.sim.join(" / ")} (실제 ${f.first_contact_time.real.join(" / ")}), 깊이 ${f.first_contact_depth.sim.join(" / ")} (실제 ${f.first_contact_depth.real.join(" / ")})`),
    c("S6", dq(f.play_duration) <= 0.5, f.play_duration.sim, `플레이 길이 ${f.play_duration.sim.join(" / ")} (실제 ${f.play_duration.real.join(" / ")})`),
    c("S7", f.crossing_point.error.sim <= 0.9 * f.crossing_point.error.straight_from_handoff, [f.crossing_point.error.sim], `넘는 지점의 오차 ${f.crossing_point.error.sim} (핸드오프 때 방향으로 직진 ${f.crossing_point.error.straight_from_handoff})`),
    c("S8", f.per_play_gain_corr_capped_at_15 >= 0.15 || f.per_play_gain_rank_corr >= 0.15, [f.per_play_gain_corr_capped_at_15, f.per_play_gain_rank_corr], `플레이별 야드의 상관: 15야드에서 자르면 ${f.per_play_gain_corr_capped_at_15}, 순위 ${f.per_play_gain_rank_corr}`),
    c("S9", ["line", "other_blockers", "front", "lb", "back"].every((g) => ratio(g) <= 0.75) && ratio("carrier") <= 0.9, Object.values(t).map((o) => o.sim),
      `22명을 모두 돌린 위치 오차(기준선): ${Object.entries(t).map(([g, o]) => `${g} ${o.sim} (${o.baseline})`).join(", ")}`),
  ];
}
