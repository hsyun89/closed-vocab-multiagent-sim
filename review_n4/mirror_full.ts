// 런 플레이 규칙을 실제 핸드오프 런에 맞추고 검증한다. 플레이의 절반으로 맞추고 나머지로 잰다.
//  1) 수비수: 실제 볼캐리어와 실제 블로커를 두고 수비수만 시뮬레이션 (스냅부터 첫 접촉까지)
//  2) 블로커: 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션
//  3) 볼캐리어: 실제 수비수와 실제 블로커를 두고, 핸드오프부터 첫 접촉까지 진로 선택만 시뮬레이션
//  4) 전체: 스냅 때의 실제 위치에서 시작해 22명을 모두 시뮬레이션하고 얻은 야드의 분포를 비교
// 4)에서 블로커는 플레이의 스킴(analysis/run_schemes.py가 읽은 값)대로 막는다. --no-scheme이면 모두 가장 가까운 수비수를 막는다.
// 사용법: node src/run_fit.ts [--eval] [--no-scheme] [--stages=def,blk,car,full]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "../sim/src/types.ts";
import { assignRunBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, type BlockRole, type SchemeRule, type DefClass, simulateRun, stepCarrier, stepRunBlocker, stepRunDefender, type Mover, type RunDefender, type RunRule } from "../sim/src/run.ts";
import { rng } from "../sim/src/protection.ts";
import { limits, localPath, mean, quantile, root } from "../sim/src/realroutes.ts";

interface Raw { formation: string; handoff: number; contact: number | null; end: number; gain: number; to_goal: number; left: number; right: number; // 골라인까지, 양쪽 사이드라인까지(공 기준)
  carrier: { pos: string; path: [number, number][] }; offense: { pos: string; path: [number, number][] }[]; defense: { pos: string; path: [number, number][] }[] }
const MIRROR = process.env.MIRROR === "1"; // 검수용: 모든 궤적과 표시의 좌우를 뒤집는다
const v = (p: [number, number]): Vec => ({ x: MIRROR ? -p[1] : p[1], y: p[0] }); // 데이터(x 공격 방향, y 오른쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
const GROUP: Record<string, string> = { C: "OL", G: "OL", T: "OL", OT: "OL", OG: "OL", TE: "TE", WR: "WR", RB: "S", HB: "S", FB: "LB", QB: "TE",
  DE: "EDGE", DT: "DL", NT: "DL", OLB: "LB", ILB: "LB", MLB: "LB", LB: "LB", CB: "CB", DB: "CB", FS: "S", SS: "S", S: "S" };
const lim = (pos: string) => limits[GROUP[pos] ?? "LB"];
const cls = (pos: string): DefClass => { const g = GROUP[pos] ?? "LB"; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
const raw: Raw[] = (JSON.parse(readFileSync(localPath("data/derived/run_samples.json"), "utf8")) as Raw[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
// 플레이의 스킴: 코치의 작전이 주는 것(스킴, 방향, 넓게 가는지, 누가 풀하는지)만 블로커에게 준다
interface Label { scheme: "zone" | "gap" | "other" | null; direction?: number; flow?: number; pulls?: [number, number, number][] }
const SCHEME_FILE = new URL("params/run_scheme.json", root), LABEL_FILE = localPath("data/derived/run_schemes.json");
const USE_SCHEME = !process.argv.includes("--no-scheme") && existsSync(SCHEME_FILE) && existsSync(LABEL_FILE);
const schemeSaved = USE_SCHEME ? JSON.parse(readFileSync(SCHEME_FILE, "utf8")) as { rule: SchemeRule; wide_zone_flow_at_1s: number } : undefined;
const schemeRule: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...schemeSaved?.rule };
const labels: Label[] = USE_SCHEME ? (JSON.parse(readFileSync(LABEL_FILE, "utf8")) as Label[]).map((l) => (MIRROR && l.scheme ? { ...l, direction: -l.direction!, flow: -l.flow!, pulls: l.pulls!.map((q) => [4 - q[0], -q[1], q[2]] as [number, number, number]) } : l)) : [];
function rolesOf(s: Raw, lab?: Label): (BlockRole | undefined)[] {
  const out: (BlockRole | undefined)[] = s.offense.map((o) => (USE_SCHEME ? { scheme: "man", dir: 1, noFront: GROUP[o.pos] === "WR" } : undefined)); // 와이드 리시버는 수비 라인을 맡지 않는다
  if (!lab || !lab.scheme || lab.scheme === "other") return out;
  const dir = Math.sign(lab.direction!) || 1, line = s.offense.map((o, i) => ({ o, i })).filter((x) => GROUP[x.o.pos] === "OL").sort((a, b) => (MIRROR ? -1 : 1) * (a.o.path[0][1] - b.o.path[0][1])).map((x) => x.i);
  line.forEach((i, k) => { out[i] = { scheme: lab.scheme === "gap" ? "gap" : "zone", dir, wide: lab.scheme === "zone" && Math.abs(lab.flow!) >= schemeSaved!.wide_zone_flow_at_1s, slot: dir > 0 ? k : 4 - k, pull: lab.scheme === "gap" && lab.pulls!.some((p) => p[0] === k) }; });
  return out;
}
const plays = raw.map((s, i) => ({ s, heldOut: i % 2 === 1, roles: rolesOf(s, labels[i]), car: s.carrier.path.map(v), off: s.offense.map((o) => ({ lim: lim(o.pos), p: o.path.map(v) })), def: s.defense.map((d) => ({ lim: lim(d.pos), cls: cls(d.pos), p: d.path.map(v) })),
  stop: Math.min(s.contact ?? s.end, s.end) }));
type Play = (typeof plays)[number];
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const velAt = (p: Vec[], k: number) => (k === 0 ? { x: 0, y: 0 } : { x: (p[k].x - p[k - 1].x) / 0.1, y: (p[k].y - p[k - 1].y) / 0.1 });
const lerp = (p: Vec[], k: number, f: number): Vec => { const a = p[k], b = p[Math.min(k + 1, p.length - 1)]; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; };
const DT = 0.02, SUB = 5;

// 1) 수비수만 시뮬레이션
function simDefenders(pl: Play, rule: RunRule): Vec[][] {
  const ds: RunDefender[] = pl.def.map((d) => ({ pos: { ...d.p[0] }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls }));
  const out = ds.map((d) => [{ ...d.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, c: Mover = { pos: lerp(pl.car, k, f), vel: velAt(pl.car, k + 1), lim: limits.S }, bl = pl.off.map((o) => lerp(o.p, k, f)), bv = pl.off.map((o) => velAt(o.p, Math.min(k + 1, o.p.length - 1)));
      for (const d of ds) stepRunDefender(d, k * 0.1 + (j + 1) * DT, c, bl, rule, DT, bv);
    }
    ds.forEach((d, i) => out[i].push({ ...d.pos }));
  }
  return out;
}
// 2) 블로커만 시뮬레이션 (배정은 스냅 때 위치로)
function simBlockers(pl: Play, rule: RunRule): { paths: Vec[][]; plan: number[] } {
  const bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim }));
  const plan = assignRunBlocks(bs.map((b) => b.pos), pl.def.map((d) => d.p[0]));
  const out = bs.map((b) => [{ ...b.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) { const f = (j + 1) / SUB, c = lerp(pl.car, k, f); bs.forEach((b, i) => { if (plan[i] >= 0) stepRunBlocker(b, lerp(pl.def[plan[i]].p, k, f), c, rule, DT); }); }
    bs.forEach((b, i) => out[i].push({ ...b.pos }));
  }
  return { paths: out, plan };
}
// 3) 볼캐리어만 시뮬레이션 (핸드오프부터)
function simCarrier(pl: Play, rule: RunRule): Vec[] {
  const h = pl.s.handoff, c: Mover = { pos: { ...pl.car[h] }, vel: velAt(pl.car, h), lim: limits.S };
  const out = [{ ...c.pos }];
  for (let k = h; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, bl = pl.off.map((o) => lerp(o.p, k, f));
      const ds: RunDefender[] = pl.def.map((d) => { const pos = lerp(d.p, k, f); return { pos, vel: velAt(d.p, k + 1), lim: d.lim, cls: d.cls, engaged: bl.some((b) => dist(b, pos) < rule.contact) }; });
      stepCarrier(c, ds, rule, DT);
    }
    out.push({ ...c.pos });
  }
  return out;
}
const errPaths = (sim: Vec[], real: Vec[], from = 0) => mean(sim.map((p, i) => dist(p, real[from + i])));
const lossDef = (r: RunRule, set: Play[], only?: DefClass) => mean(set.flatMap((pl) => simDefenders(pl, r).map((p, i) => ({ c: pl.def[i].cls, e: errPaths(p, pl.def[i].p) })).filter((o) => !only || o.c === only).map((o) => o.e)));
const lossBlk = (r: RunRule, set: Play[]) => mean(set.flatMap((pl) => { const { paths, plan } = simBlockers(pl, r); return paths.filter((_, i) => plan[i] >= 0).map((p, i2, arr) => errPaths(p, pl.off[paths.indexOf(arr[i2])].p)); }));
const lossCar = (r: RunRule, set: Play[]) => mean(set.map((pl) => errPaths(simCarrier(pl, r), pl.car, pl.s.handoff)));
// 4) 전체
const full = (pl: Play, rule: RunRule, seed?: number) => simulateRun({ carrierScript: pl.car.slice(0, pl.s.handoff + 1), carrierLim: limits.S,
  blockers: pl.off.map((o, i) => ({ pos: o.p[0], lim: o.lim, role: pl.roles[i] })), schemeRule, defenders: pl.def.map((d) => ({ pos: d.p[0], lim: d.lim, cls: d.cls })), goalY: pl.s.to_goal, xMin: MIRROR ? -pl.s.right : pl.s.left, xMax: MIRROR ? -pl.s.left : pl.s.right }, rule, 12, seed === undefined ? undefined : rng(seed));
const QS = [0.1, 0.25, 0.5, 0.75, 0.9];
const qs = (a: number[]) => QS.map((q) => +quantile(a, q).toFixed(2));
const lossFull = (r: RunRule, set: Play[]) => {
  const sims = set.map((pl, k) => full(pl, r, 1000 + k)), rc = set.filter((pl) => pl.s.contact), sc = sims.filter((x) => x.contactTime !== undefined);
  if (sc.length < 10) return 99;
  const d = (a: number[], b: number[]) => mean(qs(a).map((x, i) => Math.abs(x - qs(b)[i])));
  return d(sims.map((x) => x.gain), set.map((pl) => pl.s.gain)) + d(sc.map((x) => x.contactY!), rc.map((pl) => pl.car[pl.s.contact!].y)) + 3 * d(sc.map((x) => x.contactTime!), rc.map((pl) => pl.s.contact! / 10)) + 3 * d(sims.map((x) => x.endTime), set.map((pl) => pl.s.end / 10))
    + 20 * Math.abs(sims.filter((x) => x.gain >= 10).length / sims.length - set.filter((pl) => pl.s.gain >= 10).length / set.length) + 40 * Math.abs(sims.filter((x) => x.gain >= 20).length / sims.length - set.filter((pl) => pl.s.gain >= 20).length / set.length);
};

const SAVED = new URL("params/run_play.json", root);
let rule: RunRule = { ...DEFAULT_RUN_RULE, ...(existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")).rule : {}) };
{ const c = process.argv.find((x) => x.startsWith("--carry=")); if (c) rule = { ...rule, blockCarry: +c.slice(8) }; } // 비교용: 붙은 수비수가 밀리는 정도를 바꿔 본다
const STAGES = (process.argv.find((a) => a.startsWith("--stages=")) ?? "--stages=def,blk,car,full").slice(9).split(",");
const fitSet = plays.filter((p) => !p.heldOut), test = plays.filter((p) => p.heldOut);

// 검증용 절반의 플레이마다 시드 2개로 전체 시뮬레이션: 야드, 끝난 시각, 볼캐리어의 마지막 x를 적는다
const out = test.flatMap((pl, k) => [1, 2].map((sd) => { const r = full(pl, rule, sd * 100003 + k); return [r.gain, r.endTime, r.carrier[r.carrier.length - 1].x, r.ended]; }));
writeFileSync(process.argv[2], JSON.stringify(out));
console.log(`${MIRROR ? "mirrored" : "original"}: ${out.length} runs, mean gain ${mean(out.map((o) => o[0] as number)).toFixed(4)}`);
