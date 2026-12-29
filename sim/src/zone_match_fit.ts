// 지역 수비의 후보 셋(N41의 Z1, Z2, Z3)을 맞춘다. 손실은 리시버의 깊이마다의 거리의 분포와 자리의 오차를 함께 본다 (docs/nodes/N41.md).
// 자료: 2021과 2018 시즌의 맞추는 절반의 지역 수비. 리시버는 실제 궤적 그대로.
// 사용법: node src/zone_match_fit.ts --cand=Z1|Z2|Z3|now
import { loadDropbacks, LOS } from "./pass_check.ts";
import { mean, quantile } from "./realroutes.ts";
import { BINS, zoneScene } from "./zone_diag.ts";
import type { Vec } from "./types.ts";
import { DEFAULT_ZONE_RULE, playZoneTeam, type ZoneRule } from "./zone.ts";

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], WEIGHT = [0.4, 0.4, 0.2];
type Scene = ReturnType<typeof zoneScene>;
export function zoneLoss(set: Scene[], rule: ZoneRule, base: number): { L: number; gap: number; pos: number; bins: number[][] } {
  const real = [0, 1].map(() => BINS.map((): number[] => [])), sim = [0, 1].map(() => BINS.map((): number[] => [])), err: number[] = [];
  for (const z of set) {
    const paths = playZoneTeam(z.recs, z.defs, z.origin, rule), T = z.recs[0].length - 1;
    paths.forEach((p, i) => err.push(mean(p.slice(1).map((q, k) => dist(q, z.defs[i].path[k + 1])))));
    [T, T - 5].forEach((k, m) => { if (k > 0) for (const r of z.recs) { const b = BINS.findIndex(([, lo, hi]) => r[k].y - LOS >= lo && r[k].y - LOS < hi); if (b < 0) continue; real[m][b].push(Math.min(...z.defs.map((d) => dist(d.path[k], r[k])))); sim[m][b].push(Math.min(...paths.map((p) => dist(p[k], r[k])))); } });
  }
  const bins = [0, 1].map((m) => BINS.map((_, b) => mean(Q5.map((q) => Math.abs(quantile(real[m][b], q) - quantile(sim[m][b], q)))))), gap = mean(bins.map((v) => v.reduce((s, x, b) => s + WEIGHT[b] * x, 0))), pos = mean(err);
  return { L: gap / 0.5 + pos / base, gap, pos, bins };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/zone_match_fit.ts")) {
  const cand = process.argv.find((a) => a.startsWith("--cand="))?.slice(7) ?? "now", a21 = loadDropbacks(0), a18 = loadDropbacks(0, "data/derived/pass_dropbacks_2018_fit.json");
  const all = [...a21.cases.filter((_, i) => !a21.held[i]), ...a18.cases].filter((c) => c.real.type === "Zone").map(zoneScene), quick = all.filter((_, i) => i % 4 === 0);
  const baseQ = zoneLoss(quick, DEFAULT_ZONE_RULE, 1).pos, baseA = zoneLoss(all, DEFAULT_ZONE_RULE, 1).pos;
  const say = (n: string, l: ReturnType<typeof zoneLoss>) => console.log(`${n} L ${l.L.toFixed(3)}  거리의 차 ${l.gap.toFixed(3)} (던질 때 ${l.bins[0].map((x) => x.toFixed(2)).join("/")}, 0.5초 전 ${l.bins[1].map((x) => x.toFixed(2)).join("/")})  자리의 오차 ${l.pos.toFixed(3)}`);
  const grid = (lo: number, hi: number, step: number) => Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => +(lo + i * step).toFixed(3));
  const grids: Partial<Record<keyof ZoneRule, number[]>> = { gain: grid(0.5, 4, 0.5), readDelay: grid(0, 1.2, 0.2), dropSpeed: grid(3, 9, 1), anchorToStart: grid(0, 1, 0.25), matchRadius: grid(3, 13, 2), matchWeight: grid(0, 1, 0.1), deepWidth: grid(2, 14, 2), deepCushion: grid(0, 8, 1), deepWeight: grid(0, 1, 0.1) };
  let rule: ZoneRule = { ...DEFAULT_ZONE_RULE };
  if (cand === "Z2") { Object.assign(rule, { sinkWidth: 6, sinkWeight: 0.4, sinkMax: 14 }); Object.assign(grids, { sinkWidth: grid(2, 12, 2), sinkWeight: grid(0, 1, 0.1), sinkMax: grid(8, 24, 2) }); }
  if (cand === "Z3") { Object.assign(rule, { matchFrom: 1.2, matchRate: 0.4, matchTop: 0.8 }); Object.assign(grids, { matchFrom: grid(0.4, 2.4, 0.4), matchRate: [0, 0.1, 0.2, 0.3, 0.4, 0.6, 0.8, 1.2, 2], matchTop: grid(0.4, 1, 0.1) }); }
  if (cand === "now") say("지금", zoneLoss(all, DEFAULT_ZONE_RULE, baseA));
  else {
    let best = zoneLoss(quick, rule, baseQ).L;
    for (let sweep = 1; sweep <= 2; sweep++) {
      for (const k of Object.keys(grids) as (keyof ZoneRule)[]) for (const x of grids[k]!) { const c = { ...rule, [k]: x }, l = zoneLoss(quick, c, baseQ).L; if (l < best - 1e-6) { best = l; rule = c; } }
      console.log(`훑기 ${sweep}: ${best.toFixed(3)} ${JSON.stringify(rule)}`);
    }
    say(cand, zoneLoss(all, rule, baseA)); console.log(JSON.stringify(rule));
  }
}
