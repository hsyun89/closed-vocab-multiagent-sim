// 스킴 블로킹 규칙을 실제 런에 맞추고 검증한다. 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션한다 (스냅부터 첫 접촉까지).
// 플레이의 스킴과 방향은 analysis/run_schemes.py가 라인의 첫 움직임에서 읽은 값이다 (data/derived/run_schemes.json).
// 절반으로 맞추고 나머지 절반으로 잰다 (run_fit.ts와 같은 표본, 같은 나눔).
// 사용법: node src/scheme_fit.ts [--eval]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "../sim/src/types.ts";
import { assignSchemeBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, stepSchemeBlocker, type BlockRole, type DefClass, type Mover, type RunRule, type SchemeRule } from "../sim/src/run.ts";
import { limits, localPath, mean, quantile, root } from "../sim/src/realroutes.ts";

interface Raw { handoff: number; contact: number | null; end: number; gain: number;
  carrier: { pos: string; path: [number, number][] }; offense: { pos: string; path: [number, number][] }[]; defense: { pos: string; path: [number, number][] }[] }
interface Label { scheme: "zone" | "gap" | "other" | null; direction?: number; flow?: number; pulls?: [number, number, number][] }
// 검수용 변형. 맞추지 않고(항상 --eval처럼) 저장된 값으로 잰다. 파일을 쓰지 않는다.
//   --mirror-data        모든 궤적의 좌우를 뒤집고 표시(방향, 흐름, 풀러 번호와 방향)도 뒤집는다. 오차가 그대로여야 한다
//   --mirror-data-only   궤적만 뒤집고 표시는 그대로 (방향이 틀린 입력. 오차가 커져야 한다)
//   --labels=flipdir | nopull | nowide | allwide | carrierdir | carrierdir-zone | zone-all
//        carrierdir: 스킴은 그대로, 방향만 핸드오프 때 볼캐리어의 좌우 속도로.  carrierdir-zone: 모든 플레이를 좁은 존으로, 방향은 볼캐리어로 (라인맨 궤적에서 온 정보가 없음)
//        zone-all: 모든 플레이를 좁은 존으로, 방향은 표시대로
const MIRROR = process.argv.includes("--mirror-data") || process.argv.includes("--mirror-data-only"), MIRROR_LABELS = process.argv.includes("--mirror-data");
const LABELS = (process.argv.find((a) => a.startsWith("--labels=")) ?? "--labels=saved").slice(9);
const v = (p: [number, number]): Vec => ({ x: MIRROR ? -p[1] : p[1], y: p[0] }); // 데이터(x 공격 방향, y 오른쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
const GROUP: Record<string, string> = { C: "OL", G: "OL", T: "OL", OT: "OL", OG: "OL", TE: "TE", WR: "WR", RB: "S", HB: "S", FB: "LB", QB: "TE",
  DE: "EDGE", DT: "DL", NT: "DL", OLB: "LB", ILB: "LB", MLB: "LB", LB: "LB", CB: "CB", DB: "CB", FS: "S", SS: "S", S: "S" };
const lim = (pos: string) => limits[GROUP[pos] ?? "LB"];
const cls = (pos: string): DefClass => { const g = GROUP[pos] ?? "LB"; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
const raw: Raw[] = (JSON.parse(readFileSync(localPath("data/derived/run_samples.json"), "utf8")) as Raw[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
const labels: Label[] = (JSON.parse(readFileSync(localPath("data/derived/run_schemes.json"), "utf8")) as Label[]).map((l) => (MIRROR_LABELS && l.scheme ? { ...l, direction: -l.direction!, flow: -l.flow!, pulls: l.pulls!.map((q) => [4 - q[0], -q[1], q[2]] as [number, number, number]) } : l));
if (labels.length !== raw.length) throw new Error("run_schemes.json과 run_samples.json의 플레이 수가 다름. analysis/run_schemes.py를 다시 돌릴 것");
const all = raw.map((s, i) => ({ s, i, heldOut: i % 2 === 1, lab: labels[i], car: s.carrier.path.map(v),
  off: s.offense.map((o) => ({ ol: GROUP[o.pos] === "OL", wr: GROUP[o.pos] === "WR", lim: lim(o.pos), p: o.path.map(v) })), def: s.defense.map((d) => ({ lim: lim(d.pos), cls: cls(d.pos), p: d.path.map(v) })),
  stop: Math.min(s.contact ?? s.end, s.end) })).filter((pl) => pl.lab.scheme);
type Play = (typeof all)[number];
const fitSet = all.filter((p) => !p.heldOut), test = all.filter((p) => p.heldOut);
// 존을 좁게 가는 것과 넓게 가는 것으로 나누는 기준: 맞추는 절반에서 흐름 크기의 중앙값
const WIDE = +quantile(fitSet.filter((p) => p.lab.scheme === "zone").map((p) => Math.abs(p.lab.flow!)), 0.5).toFixed(2);
const group = (pl: Play) => (pl.lab.scheme === "zone" ? (Math.abs(pl.lab.flow!) >= WIDE ? "zone_wide" : "zone_narrow") : pl.lab.scheme!) as "zone_wide" | "zone_narrow" | "gap" | "other";
/** 라인맨 5명의 번호를 왼쪽부터. */
const lineOf = (pl: Play) => pl.off.map((o, i) => ({ o, i })).filter((x) => x.o.ol).sort((a, b) => a.o.p[0].x - b.o.p[0].x).map((x) => x.i);
/** 코치의 작전이 주는 것만: 스킴, 방향, 넓게 가는지, 누가 풀하는지. */
function roles(pl: Play, withScheme: boolean): BlockRole[] {
  const out: BlockRole[] = pl.off.map((o) => ({ scheme: "man", dir: 1, noFront: withScheme && o.wr && !process.argv.includes("--wr-any") })); // 리시버는 수비 라인을 맡지 않는다
  if (!withScheme || (pl.lab.scheme === "other" && !(LABELS === "carrierdir-zone" || LABELS === "zone-all"))) return out;
  let dir = Math.sign(pl.lab.direction!) || 1; const line = lineOf(pl), g = group(pl);
  const h = pl.s.handoff, cdir = Math.sign(pl.car[h].x - pl.car[h - 2].x) || 1;
  if (LABELS === "flipdir") dir = -dir;
  if (LABELS === "carrierdir" || LABELS === "carrierdir-zone") dir = cdir;
  const allZone = LABELS === "carrierdir-zone" || LABELS === "zone-all";
  line.forEach((i, k) => { out[i] = { scheme: g === "gap" && !allZone ? "gap" : "zone", dir, wide: allZone || LABELS === "nowide" ? false : LABELS === "allwide" ? true : g === "zone_wide", slot: dir > 0 ? k : 4 - k, pull: g === "gap" && !allZone && LABELS !== "nopull" && pl.lab.pulls!.some((p) => p[0] === k) }; });
  return out;
}
const lerp = (p: Vec[], k: number, f: number): Vec => { const a = p[k], b = p[Math.min(k + 1, p.length - 1)]; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; };
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const DT = 0.02, SUB = 5;

function simBlockers(pl: Play, rule: RunRule, sr: SchemeRule, withScheme: boolean): Vec[][] {
  const rs = roles(pl, withScheme), bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim }));
  const st = assignSchemeBlocks(bs.map((b, i) => ({ pos: b.pos, role: rs[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })), sr);
  const out = bs.map((b) => [{ ...b.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, c = lerp(pl.car, k, f), dp = pl.def.map((d) => lerp(d.p, k, f)), t = k * 0.1 + (j + 1) * DT;
      bs.forEach((b, i) => stepSchemeBlocker(b, st[i], t, dp, (q) => st.some((s, m) => m !== i && s.target === q), c, rule, sr, DT));
    }
    bs.forEach((b, i) => out[i].push({ ...b.pos }));
  }
  return out;
}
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

const SAVED = new URL("params/run_scheme.json", root);
const runRule: RunRule = { ...DEFAULT_RUN_RULE, ...JSON.parse(readFileSync(new URL("params/run_play.json", root), "utf8")).rule };
let sr: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...(existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")).rule : {}) };
const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
const loss = (r: SchemeRule, set: Play[], only: string[]) => mean(set.filter((pl) => only.includes(group(pl))).flatMap((pl) => { const P = simBlockers(pl, runRule, r, true); return lineOf(pl).map((i) => errPath(P[i], pl.off[i].p)); }));
function descend(name: string, only: string[], grids: [string, number[]][], sweeps = 2) {
  const set = (r: SchemeRule, key: string, x: number): SchemeRule => { const [a, b] = key.split("."); return b ? { ...r, [a]: { ...(r as any)[a], [b]: x } } : { ...r, [a]: x }; };
  let best = loss(sr, fitSet, only);
  for (let s = 0; s < sweeps; s++) for (const [key, xs] of grids) for (const x of xs) { const c = set(sr, key, x), l = loss(c, fitSet, only); if (l < best - 1e-6) { best = l; sr = c; } }
  console.log(`${name}: ${best.toFixed(3)} yd  ${JSON.stringify(sr)}`);
}
if (false) {
  descend("zone (fit half)", ["zone_narrow", "zone_wide"], [["zoneFlow.narrow", grid(0, 3, 0.25)], ["zoneFlow.wide", grid(1, 8, 0.5)], ["zoneStep", grid(0, 0.6, 0.1)], ["zoneTrack", grid(0, 1, 0.1)], ["zoneClimb", grid(0, 2, 0.25)],
    ["zoneBack", grid(0, 1.5, 0.25)], ["zoneFront", grid(1, 4, 0.5)], ["lineDepth", grid(1.5, 4, 0.5)]]);
  descend("gap (fit half)", ["gap"], [["downWin", grid(0, 4, 0.5)], ["pullDepth", grid(0, 1.5, 0.25)], ["pullPast", grid(-1, 6, 0.5)], ["pullSpeed", grid(0.4, 1, 0.1)], ["pullMeet", grid(0.5, 5, 0.5)], ["hingeFlow", grid(0, 2, 0.25)]]);
}
const GROUPS = ["zone_narrow", "zone_wide", "gap", "other"] as const;
// 시간 구간별 오차: 표시를 읽은 구간(스냅~1.0초)과 그 뒤. 그리고 1.5초의 위치를 뺀 이동의 오차(1.5초 뒤에 새로 움직인 것만)
{
  const methods: [string, (pl: Play) => Vec[][]][] = [["standing", still], ["nearest", (pl) => simBlockers(pl, runRule, sr, false)], ["template", template], ["scheme", (pl) => simBlockers(pl, runRule, sr, true)]];
  const win = (name: string, f: (sim: Vec[], real: Vec[]) => number[], only?: string) => console.log(`   ${name.padEnd(44)} ${only ?? "all"}: ` + methods.map(([m, paths]) => `${m} ${mean(test.filter((pl) => !only || group(pl) === only).flatMap((pl) => { const P = paths(pl); return lineOf(pl).flatMap((i) => f(P[i], pl.off[i].p)); })).toFixed(3)}`).join("  "));
  const frames = (lo: number, hi: number) => (sim: Vec[], real: Vec[]) => sim.map((p, i) => (i >= lo && i <= hi ? dist(p, real[i]) : NaN)).filter((x) => !Number.isNaN(x));
  const after = (k0: number) => (sim: Vec[], real: Vec[]) => (sim.length <= k0 + 1 ? [] : sim.slice(k0 + 1).map((p, j) => { const i = k0 + 1 + j; return Math.hypot((p.x - sim[k0].x) - (real[i].x - real[k0].x), (p.y - sim[k0].y) - (real[i].y - real[k0].y)); }));
  console.log(`time windows (held-out, per-frame mean error, labels=${LABELS}${MIRROR ? ", mirrored" : ""}):`);
  for (const g of [undefined, "zone_narrow", "zone_wide", "gap"]) { win("frames 0.0-1.0s (labels were read here)", frames(0, 10), g); win("frames 1.6s-contact", frames(16, 999), g); win("displacement after 1.5s (1.5s position removed)", after(15), g); }
}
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
if (false) {
  writeFileSync(SAVED, JSON.stringify({ note: "스킴 블로킹 규칙. sim/src/scheme_fit.ts가 2017 시즌 핸드오프 런(라인맨 5명)의 절반에 맞추고 나머지 절반으로 잰 값이다. 스킴과 방향은 analysis/run_schemes.py가 읽은 값. 단위는 초, 야드, yd/s.",
    rule: sr, wide_zone_flow_at_1s: WIDE, n_fit: fitSet.length, n_held_out: test.length, held_out: { offensive_line_position_error: res, other_blockers_position_error: resOthers, improvement_over_nearest_defender_rule: +(1 - res.all.scheme_rule / res.all.nearest_defender_rule).toFixed(3), lateral_move_median: moves } }, null, 1) + "\n");
  console.log("wrote params/run_scheme.json");
}
