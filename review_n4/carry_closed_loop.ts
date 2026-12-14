// 스킴 블로킹 규칙을 실제 런에 맞추고 검증한다. 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션한다 (스냅부터 첫 접촉까지).
// 플레이의 스킴과 방향은 analysis/run_schemes.py가 라인의 첫 움직임에서 읽은 값이다 (data/derived/run_schemes.json).
// 절반으로 맞추고 나머지 절반으로 잰다 (run_fit.ts와 같은 표본, 같은 나눔).
// 사용법: node src/scheme_fit.ts [--eval]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "../sim/src/types.ts";
import { stepRunDefender, type RunDefender, assignSchemeBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, stepSchemeBlocker, type BlockRole, type DefClass, type Mover, type RunRule, type SchemeRule } from "../sim/src/run.ts";
import { limits, localPath, mean, quantile, root } from "../sim/src/realroutes.ts";

interface Raw { handoff: number; contact: number | null; end: number; gain: number;
  carrier: { pos: string; path: [number, number][] }; offense: { pos: string; path: [number, number][] }[]; defense: { pos: string; path: [number, number][] }[] }
interface Label { scheme: "zone" | "gap" | "other" | null; direction?: number; flow?: number; pulls?: [number, number, number][] }
const v = (p: [number, number]): Vec => ({ x: p[1], y: p[0] }); // 데이터(x 공격 방향, y 오른쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
const GROUP: Record<string, string> = { C: "OL", G: "OL", T: "OL", OT: "OL", OG: "OL", TE: "TE", WR: "WR", RB: "S", HB: "S", FB: "LB", QB: "TE",
  DE: "EDGE", DT: "DL", NT: "DL", OLB: "LB", ILB: "LB", MLB: "LB", LB: "LB", CB: "CB", DB: "CB", FS: "S", SS: "S", S: "S" };
const lim = (pos: string) => limits[GROUP[pos] ?? "LB"];
const cls = (pos: string): DefClass => { const g = GROUP[pos] ?? "LB"; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
const raw: Raw[] = (JSON.parse(readFileSync(localPath("data/derived/run_samples.json"), "utf8")) as Raw[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
const labels: Label[] = JSON.parse(readFileSync(localPath("data/derived/run_schemes.json"), "utf8"));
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
  if (!withScheme || pl.lab.scheme === "other") return out;
  const dir = Math.sign(pl.lab.direction!) || 1, line = lineOf(pl), g = group(pl);
  line.forEach((i, k) => { out[i] = { scheme: g === "gap" ? "gap" : "zone", dir, wide: g === "zone_wide", slot: dir > 0 ? k : 4 - k, pull: g === "gap" && pl.lab.pulls!.some((p) => p[0] === k) }; });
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

// ---- 검수용: blockCarry의 순환 없는 비교 ----
// run_fit.ts --carry-scan은 실제 블로커의 궤적(속도)을 수비수에게 준다. 여기서는 블로커도 규칙으로 움직인다(실제 볼캐리어만 준다): 블로커와 수비수를 함께 시뮬레이션하고 실제 위치와의 오차를 잰다.
// 사용법 (sim/에서): node ../review_scripts/carry_closed_loop.ts [--held-out] [--man]   (--man: 블로커가 모두 가장 가까운 수비수를 막는다)
const runRule0: RunRule = { ...DEFAULT_RUN_RULE, ...JSON.parse(readFileSync(new URL("params/run_play.json", root), "utf8")).rule };
const sr0: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...JSON.parse(readFileSync(new URL("params/run_scheme.json", root), "utf8")).rule };
const errPath = (sim: Vec[], real: Vec[]) => mean(sim.map((p, i) => dist(p, real[i])));
const velAt = (p: Vec[], k: number) => (k === 0 ? { x: 0, y: 0 } : { x: (p[k].x - p[k - 1].x) / 0.1, y: (p[k].y - p[k - 1].y) / 0.1 });
function both(pl: Play, rule: RunRule, withScheme: boolean, realBlockers: boolean) {
  const rs = roles(pl, withScheme), bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim }));
  const ds: RunDefender[] = pl.def.map((d) => ({ pos: { ...d.p[0] }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls }));
  const st = assignSchemeBlocks(bs.map((b, i) => ({ pos: b.pos, role: rs[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })), sr0);
  const ob = bs.map((b) => [{ ...b.pos }]), od = ds.map((d) => [{ ...d.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, t = k * 0.1 + (j + 1) * DT, c: Mover = { pos: lerp(pl.car, k, f), vel: velAt(pl.car, k + 1), lim: limits.S };
      const bpos = realBlockers ? pl.off.map((o) => lerp(o.p, k, f)) : bs.map((b) => b.pos), bvel = realBlockers ? pl.off.map((o) => velAt(o.p, Math.min(k + 1, o.p.length - 1))) : bs.map((b) => b.vel);
      for (const d of ds) stepRunDefender(d, t, c, bpos, rule, DT, bvel);
      if (!realBlockers) { const dp = ds.map((d) => d.pos); bs.forEach((b, i) => stepSchemeBlocker(b, st[i], t, dp, (q) => st.some((s, m) => m !== i && s.target === q), c.pos, rule, sr0, DT)); }
    }
    bs.forEach((b, i) => ob[i].push({ ...b.pos })); ds.forEach((d, i) => od[i].push({ ...d.pos }));
  }
  return { ob, od };
}
const set = process.argv.includes("--held-out") ? test : fitSet, withScheme = !process.argv.includes("--man");
console.log(`${process.argv.includes("--held-out") ? "held-out" : "fit"} half, ${set.length} plays with five linemen. blockers: ${withScheme ? "scheme rule" : "nearest-defender rule"}. position error (yd), snap to first contact`);
for (const realBlockers of [true, false]) for (const carry of [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5]) {
  if (!realBlockers && carry > 1) continue;
  const rule = { ...runRule0, blockCarry: carry }, e: Record<string, number[]> = { front: [], lb: [], back: [], ol: [] };
  for (const pl of set) { const { ob, od } = both(pl, rule, withScheme, realBlockers); od.forEach((p, i) => e[pl.def[i].cls].push(errPath(p, pl.def[i].p))); if (!realBlockers) lineOf(pl).forEach((i) => e.ol.push(errPath(ob[i], pl.off[i].p))); }
  console.log(`   ${realBlockers ? "real blockers (as in --carry-scan)   " : "simulated blockers (closed loop)   "} blockCarry ${String(carry).padEnd(4)}: defenders front ${mean(e.front).toFixed(3)}  lb ${mean(e.lb).toFixed(3)}  back ${mean(e.back).toFixed(3)}  all ${mean([...e.front, ...e.lb, ...e.back]).toFixed(3)}${realBlockers ? "" : `   offensive line ${mean(e.ol).toFixed(3)}`}`);
}
