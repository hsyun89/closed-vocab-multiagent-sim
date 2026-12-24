// 스킴 블로킹 규칙을 실제 런에 맞추고 검증한다. 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션한다 (스냅부터 첫 접촉까지).
// 플레이의 스킴과 방향은 analysis/run_schemes.py가 라인의 첫 움직임에서 읽은 값이다 (data/derived/run_schemes.json).
// 절반으로 맞추고 나머지 절반으로 잰다 (run_fit.ts와 같은 표본, 같은 나눔).
// 사용법: node src/scheme_fit.ts [--eval] [--split=game] [--out=파일]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, NO_EDGE, type RunRule, type SchemeRule } from "./run.ts";
import { mean, quantile, root } from "./realroutes.ts";
import { dist, groupOf, lineOf as lineOfPlay, loadRunPlays, rolesOf, simBlockers as simBlockersWith, wideZoneFlow, type LabPlay, type Split } from "./run_lab.ts";

const SPLIT = (process.argv.find((a) => a.startsWith("--split="))?.slice(8) ?? "alternate") as Split; // --split=game: 경기 단위로 나눈다
const all = loadRunPlays(SPLIT).filter((pl) => pl.lab.scheme);
type Play = LabPlay;
const fitSet = all.filter((p) => !p.heldOut), test = all.filter((p) => p.heldOut);
// 존을 좁게 가는 것과 넓게 가는 것으로 나누는 기준: 맞추는 절반에서 흐름 크기의 중앙값
const WIDE = wideZoneFlow(fitSet);
const group = (pl: Play) => groupOf(pl, WIDE);
const lineOf = lineOfPlay;
/** 코치의 작전이 주는 것만: 스킴, 방향, 넓게 가는지, 누가 풀하는지. */
const roles = (pl: Play, withScheme: boolean) => rolesOf(pl, { scheme: withScheme, wide: WIDE, noFront: withScheme && !process.argv.includes("--wr-any") }); // 리시버는 수비 라인을 맡지 않는다
const simBlockers = (pl: Play, rule: RunRule, sr: SchemeRule, withScheme: boolean): Vec[][] => simBlockersWith(pl, rule, sr, roles(pl, withScheme));
const errPath = (sim: Vec[], real: Vec[]) => mean(sim.map((p, i) => dist(p, real[i])));
/** 라인맨 5명의 위치 오차 (플레이별 평균의 평균이 아니라 선수별 오차의 평균). only: 그 무리의 플레이만. */
const olError = (set: Play[], paths: (pl: Play) => Vec[][], only?: string) => mean(set.filter((pl) => !only || group(pl) === only).flatMap((pl) => { const P = paths(pl); return lineOf(pl).map((i) => errPath(P[i], pl.off[i].p)); }));
// 기준선: 서 있기, 그리고 맞추는 절반에서 (무리, 자리, 풀 여부)별로 낸 평균 궤적을 따라가기
const still = (pl: Play) => pl.off.map((o) => Array.from({ length: pl.stop + 1 }, () => o.p[0]));
const slotKey = (pl: Play, k: number) => { const dir = Math.sign(pl.lab.direction!) || 1, g = group(pl); return `${g}|${dir > 0 ? k : 4 - k}|${g === "gap" && pl.lab.pulls!.some((p) => p[0] === k) ? "pull" : ""}`; };
const TEMPLATE = new Map<string, { n: number[]; x: number[]; y: number[] }>();
for (const pl of fitSet) lineOf(pl).forEach((i, k) => {
  const key = slotKey(pl, k), dir = Math.sign(pl.lab.direction!) || 1, e = TEMPLATE.get(key) ?? { n: [], x: [], y: [] }; TEMPLATE.set(key, e);
  pl.off[i].p.slice(0, pl.stop + 1).forEach((p, f) => { e.n[f] = (e.n[f] ?? 0) + 1; e.x[f] = (e.x[f] ?? 0) + (p.x - pl.off[i].p[0].x) * dir; e.y[f] = (e.y[f] ?? 0) + (p.y - pl.off[i].p[0].y); });
});
const template = (pl: Play) => { const line = lineOf(pl), dir = Math.sign(pl.lab.direction!) || 1; return pl.off.map((o, i) => { const k = line.indexOf(i), e = k >= 0 ? TEMPLATE.get(slotKey(pl, k)) : undefined;
  return Array.from({ length: pl.stop + 1 }, (_, f) => { const g = e ? Math.min(f, e.n.findLastIndex((n) => n >= 20)) : -1; return g >= 0 ? { x: o.p[0].x + (dir * e!.x[g]) / e!.n[g], y: o.p[0].y + e!.y[g] / e!.n[g] } : o.p[0]; }); }); };

const argv = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const fileArg = (name: string, fallback: string) => (argv(name) ? new URL(argv(name)!, `file://${process.cwd()}/`) : new URL(fallback, root));
const SAVED = fileArg("start", "params/run_scheme.json"), OUT = fileArg("out", "params/run_scheme.json"); // --start=파일: 시작 값, --out=파일: 결과를 쓸 곳, --run-rule=파일: 런 규칙(standoff, blockGain)을 읽을 곳
const runRule: RunRule = { ...DEFAULT_RUN_RULE, ...JSON.parse(readFileSync(fileArg("run-rule", "params/run_play.json"), "utf8")).rule, ...(process.argv.includes("--no-edge") ? NO_EDGE : {}) };
let sr: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...(existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")).rule : {}) };
const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
const loss = (r: SchemeRule, set: Play[], only: string[]) => mean(set.filter((pl) => only.includes(group(pl))).flatMap((pl) => { const P = simBlockers(pl, runRule, r, true); return lineOf(pl).map((i) => errPath(P[i], pl.off[i].p)); }));
function descend(name: string, only: string[], grids: [string, number[]][], sweeps = 2) {
  const set = (r: SchemeRule, key: string, x: number): SchemeRule => { const [a, b] = key.split("."); return b ? { ...r, [a]: { ...(r as any)[a], [b]: x } } : { ...r, [a]: x }; };
  let best = loss(sr, fitSet, only);
  for (let s = 0; s < sweeps; s++) for (const [key, xs] of grids) for (const x of xs) { const c = set(sr, key, x), l = loss(c, fitSet, only); if (l < best - 1e-6) { best = l; sr = c; } }
  console.log(`${name}: ${best.toFixed(3)} yd  ${JSON.stringify(sr)}`);
}
if (!process.argv.includes("--eval")) {
  descend("zone (fit half)", ["zone_narrow", "zone_wide"], [["zoneFlow.narrow", grid(0, 3, 0.25)], ["zoneFlow.wide", grid(1, 8, 0.5)], ["zoneStep", grid(0, 0.6, 0.1)], ["zoneTrack", grid(0, 1, 0.1)], ["zoneClimb", grid(0, 2, 0.25)],
    ["zoneBack", grid(0, 1.5, 0.25)], ["zoneFront", grid(1, 4, 0.5)], ["lineDepth", grid(1.5, 4, 0.5)]]);
  descend("gap (fit half)", ["gap"], [["downWin", grid(0, 4, 0.5)], ["pullDepth", grid(0, 1.5, 0.25)], ["pullPast", grid(-1, 6, 0.5)], ["pullSpeed", grid(0.4, 1, 0.1)], ["pullMeet", grid(0.5, 5, 0.5)], ["hingeFlow", grid(0, 2, 0.25)]]);
}
const GROUPS = ["zone_narrow", "zone_wide", "gap", "other"] as const;
const row = (set: Play[], only?: string) => ({ n_plays: set.filter((pl) => !only || group(pl) === only).length, standing_still: +olError(set, still, only).toFixed(3), nearest_defender_rule: +olError(set, (pl) => simBlockers(pl, runRule, sr, false), only).toFixed(3),
  mean_path_of_the_scheme: +olError(set, template, only).toFixed(3), scheme_rule: +olError(set, (pl) => simBlockers(pl, runRule, sr, true), only).toFixed(3) });
if (process.argv.includes("--on-fit")) { for (const g of GROUPS) console.log("fit half", g, JSON.stringify(row(fitSet, g))); process.exit(0); }
const res = { all: row(test), ...Object.fromEntries(GROUPS.map((g) => [g, row(test, g)])) };
// 라인맨이 아닌 블로커(리시버, 타이트엔드, 풀백)의 오차. 이들은 스킴과 관계없이 가까운 수비수를 막는다
const others = (set: Play[], paths: (pl: Play) => Vec[][], wr: boolean) => +mean(set.flatMap((pl) => { const P = paths(pl); return pl.off.map((o, i) => ({ o, i })).filter((x) => !x.o.ol && x.o.wr === wr).map((x) => errPath(P[x.i], x.o.p)); })).toFixed(3);
const resOthers = Object.fromEntries(([["wide_receivers", true], ["tight_ends_and_backs", false]] as const).map(([k, wr]) => [k, { standing_still: others(test, still, wr), rule: others(test, (pl) => simBlockers(pl, runRule, sr, true), wr) }]));
console.log("   other blockers:", JSON.stringify(resOthers));
// 라인맨의 좌우 이동(플레이 방향 +)을 자리별로: 실제와 규칙. 1.0초와 2.0초(그때까지 이어진 플레이만)
const lateral = (set: Play[], g: string, k: number, paths: (pl: Play) => Vec[][]) => { const acc: number[][] = [[], [], [], [], []];
  for (const pl of set) if (group(pl) === g && pl.stop >= k) { const dir = Math.sign(pl.lab.direction!) || 1, line = lineOf(pl), P = paths(pl); line.forEach((i, m) => acc[dir > 0 ? m : 4 - m].push((P[i][k].x - P[i][0].x) * dir)); }
  return acc.map((a) => +quantile(a, 0.5).toFixed(2)); };
const moves = Object.fromEntries(GROUPS.filter((g) => g !== "other").map((g) => [g, Object.fromEntries([10, 20].map((k) => [`${k / 10}s`, { real: lateral(test, g, k, (pl) => pl.off.map((o) => o.p)), rule: lateral(test, g, k, (pl) => simBlockers(pl, runRule, sr, true)) }]))]));
console.log(`\nheld-out: ${test.length} plays with five linemen. offensive line position error (yd), snap to first contact`);
for (const [k, o] of Object.entries(res)) console.log(`   ${k.padEnd(12)} n=${String(o.n_plays).padStart(4)}  standing ${o.standing_still.toFixed(2)}   nearest-defender rule ${o.nearest_defender_rule.toFixed(2)}   mean path of the scheme ${o.mean_path_of_the_scheme.toFixed(2)}   scheme rule ${o.scheme_rule.toFixed(2)}`);
console.log(`   scheme rule vs nearest-defender rule: ${(100 * (1 - res.all.scheme_rule / res.all.nearest_defender_rule)).toFixed(1)}% smaller`);
for (const [g, o] of Object.entries(moves)) for (const [t, m] of Object.entries(o as object)) console.log(`   ${g.padEnd(12)} lateral move by ${t}, backside tackle to playside tackle: real ${JSON.stringify((m as any).real)}   rule ${JSON.stringify((m as any).rule)}`);
if (!process.argv.includes("--eval")) {
  writeFileSync(OUT, JSON.stringify({ note: "스킴 블로킹 규칙. sim/src/scheme_fit.ts가 2017 시즌 핸드오프 런(라인맨 5명)의 절반에 맞추고 나머지 절반으로 잰 값이다. 스킴과 방향은 analysis/run_schemes.py가 읽은 값. 단위는 초, 야드, yd/s.",
    rule: sr, wide_zone_flow_at_1s: WIDE, n_fit: fitSet.length, n_held_out: test.length, held_out: { offensive_line_position_error: res, other_blockers_position_error: resOthers, improvement_over_nearest_defender_rule: +(1 - res.all.scheme_rule / res.all.nearest_defender_rule).toFixed(3), lateral_move_median: moves } }, null, 1) + "\n");
  console.log(`wrote ${OUT.pathname}`);
}
