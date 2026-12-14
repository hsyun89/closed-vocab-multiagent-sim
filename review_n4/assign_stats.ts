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

// ---- 검수용: 실제 스냅 위치에서의 배정 (검증용 절반, 라인맨 5명). 스킴 규칙과 이전 규칙에서: 아무도 맡지 않은 수비 라인, 둘이 맡은 수비수, 멀리서 맡은 배정 ----
const sr0: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...JSON.parse(readFileSync(new URL("params/run_scheme.json", root), "utf8")).rule };
for (const withScheme of [false, true]) for (const g of ["zone_narrow", "zone_wide", "gap", "other"]) {
  const set = test.filter((pl) => group(pl) === g); let freeFront = 0, nFront = 0, freeLb = 0, nLb = 0, dbl = 0, nDef = 0, farOL = 0, nOL = 0, noTgtOL = 0, pulls = 0, playsFreeFront = 0, freeEdge = 0;
  for (const pl of set) {
    const rs = roles(pl, withScheme), st = assignSchemeBlocks(pl.off.map((o, i) => ({ pos: o.p[0], role: rs[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })), sr0);
    const count = pl.def.map((_, j) => st.filter((s) => s.target === j).length); let any = false;
    pl.def.forEach((d, j) => { nDef++; if (count[j] > 1) dbl++; if (d.cls === "front") { nFront++; if (!count[j]) { freeFront++; any = true; } } if (d.cls === "lb" && d.p[0].y <= 6) { nLb++; if (!count[j]) freeLb++; } });
    if (any) playsFreeFront++;
    lineOf(pl).forEach((i) => { nOL++; if (rs[i].pull) { pulls++; return; } if (st[i].target < 0) noTgtOL++; else if (dist(pl.off[i].p[0], pl.def[st[i].target].p[0]) > 5) farOL++; });
  }
  console.log(`${withScheme ? "scheme rule " : "nearest rule"} ${g.padEnd(11)} plays ${set.length}: front defenders nobody is assigned to ${(100 * freeFront / nFront).toFixed(1)}% (plays with at least one ${(100 * playsFreeFront / set.length).toFixed(0)}%)  linebackers within 6 yd nobody is assigned to ${(100 * freeLb / nLb).toFixed(1)}%  defenders with two or more blockers ${(100 * dbl / nDef).toFixed(1)}%  linemen: no target ${(100 * noTgtOL / nOL).toFixed(1)}%, puller ${(100 * pulls / nOL).toFixed(1)}%, target more than 5 yd away ${(100 * farOL / nOL).toFixed(1)}%`);
}
