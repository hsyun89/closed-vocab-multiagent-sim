// 런 플레이 규칙을 실제 핸드오프 런에 맞추고 검증한다. 플레이의 절반으로 맞추고 나머지로 잰다.
//  1) 수비수: 실제 볼캐리어와 실제 블로커를 두고 수비수만 시뮬레이션 (스냅부터 첫 접촉까지)
//  2) 블로커: 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션
//  3) 볼캐리어: 실제 수비수와 실제 블로커를 두고, 핸드오프부터 첫 접촉까지 진로 선택만 시뮬레이션
//  4) 전체: 스냅 때의 실제 위치에서 시작해 22명을 모두 시뮬레이션하고 얻은 야드의 분포를 비교
// 사용법: node src/run_fit.ts [--eval]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { assignRunBlocks, DEFAULT_RUN_RULE, type DefClass, simulateRun, stepCarrier, stepRunBlocker, stepRunDefender, type Mover, type RunDefender, type RunRule } from "./run.ts";
import { rng } from "./protection.ts";
import { limits, localPath, mean, quantile, root } from "./realroutes.ts";

interface Raw { formation: string; handoff: number; contact: number | null; end: number; gain: number;
  carrier: { pos: string; path: [number, number][] }; offense: { pos: string; path: [number, number][] }[]; defense: { pos: string; path: [number, number][] }[] }
const v = (p: [number, number]): Vec => ({ x: -p[1], y: p[0] }); // 데이터(x 공격 방향, y 왼쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
const GROUP: Record<string, string> = { C: "OL", G: "OL", T: "OL", OT: "OL", OG: "OL", TE: "TE", WR: "WR", RB: "S", HB: "S", FB: "LB", QB: "TE",
  DE: "EDGE", DT: "DL", NT: "DL", OLB: "LB", ILB: "LB", MLB: "LB", LB: "LB", CB: "CB", DB: "CB", FS: "S", SS: "S", S: "S" };
const lim = (pos: string) => limits[GROUP[pos] ?? "LB"];
const cls = (pos: string): DefClass => { const g = GROUP[pos] ?? "LB"; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
const raw: Raw[] = (JSON.parse(readFileSync(localPath("data/derived/run_samples.json"), "utf8")) as Raw[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
const plays = raw.map((s, i) => ({ s, heldOut: i % 2 === 1, car: s.carrier.path.map(v), off: s.offense.map((o) => ({ lim: lim(o.pos), p: o.path.map(v) })), def: s.defense.map((d) => ({ lim: lim(d.pos), cls: cls(d.pos), p: d.path.map(v) })),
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
      const f = (j + 1) / SUB, c: Mover = { pos: lerp(pl.car, k, f), vel: velAt(pl.car, k + 1), lim: limits.S }, bl = pl.off.map((o) => lerp(o.p, k, f));
      for (const d of ds) stepRunDefender(d, k * 0.1 + (j + 1) * DT, c, bl, rule, DT);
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
  blockers: pl.off.map((o) => ({ pos: o.p[0], lim: o.lim })), defenders: pl.def.map((d) => ({ pos: d.p[0], lim: d.lim, cls: d.cls })) }, rule, 12, seed === undefined ? undefined : rng(seed));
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
const STAGES = (process.argv.find((a) => a.startsWith("--stages=")) ?? "--stages=def,blk,car,full").slice(9).split(",");
const fitSet = plays.filter((p) => !p.heldOut), test = plays.filter((p) => p.heldOut);
const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
type Num = { [K in keyof RunRule]: RunRule[K] extends number ? K : never }[keyof RunRule];
function descend(name: string, loss: (r: RunRule, s: Play[]) => number, grids: Partial<Record<Num, number[]>>, every: number, sweeps = 2) {
  const quick = fitSet.filter((_, i) => i % every === 0);
  let best = loss(rule, quick);
  for (let s = 0; s < sweeps; s++) for (const k of Object.keys(grids) as Num[]) for (const x of grids[k]!) { const c = { ...rule, [k]: x }; const l = loss(c, quick); if (l < best - 1e-6) { best = l; rule = c; } }
  console.log(`${name}: ${best.toFixed(3)}  ${JSON.stringify(Object.fromEntries(Object.keys(grids).map((k) => [k, rule[k as Num]])))}`);
}
function descendClass(c: DefClass, every: number) {
  const quick = fitSet.filter((_, i) => i % every === 0), grids = { readDelay: grid(0, 1.6, 0.1), leadGain: grid(0, 1.6, 0.2), pursuitSpeed: grid(0.3, 1, 0.1) } as const;
  let best = lossDef(rule, quick, c);
  for (let s = 0; s < 2; s++) for (const k of Object.keys(grids) as (keyof typeof grids)[]) for (const x of grids[k]) { const r = { ...rule, [k]: { ...rule[k], [c]: x } }; const l = lossDef(r, quick, c); if (l < best - 1e-6) { best = l; rule = r; } }
  console.log(`defenders, ${c}: ${best.toFixed(3)} yd  readDelay ${rule.readDelay[c]} leadGain ${rule.leadGain[c]} pursuitSpeed ${rule.pursuitSpeed[c]}`);
}
if (!process.argv.includes("--eval")) {
  if (STAGES.includes("def")) for (let s = 0; s < 2; s++) { descend("defenders (yd)", (r, set) => lossDef(r, set), { contact: grid(0.9, 1.7, 0.2), engagedSpeed: grid(0.5, 5, 0.5) }, 8, 1); for (const c of ["front", "lb", "back"] as const) descendClass(c, 8); }
  if (STAGES.includes("blk")) descend("blockers (yd)", lossBlk, { standoff: grid(0.4, 1.4, 0.2), blockGain: grid(1, 6, 1) }, 8);
  if (STAGES.includes("car")) descend("carrier (yd)", lossCar, { look: grid(1, 6, 1), sigma: grid(0.5, 4, 0.5), wThreat: grid(0, 4, 0.5), wInertia: grid(0, 6, 0.5), wBlocked: grid(0, 1, 0.2), carrierAccel: grid(0.2, 1.2, 0.2), carrierSpeed: grid(0.4, 1, 0.1) }, 4);
  if (STAGES.includes("full")) descend("full play (gain, contact depth, contact time, duration)", lossFull, { chaseSpeed: grid(0.5, 1, 0.1), shedRate: [0, 0.03, 0.06, 0.1, 0.15, 0.2, 0.3], tackleRate: [0.3, 0.5, 0.7, 1, 1.5, 2, 3], contactDrag: grid(0.2, 1, 0.2), carrierSpeed: grid(0.4, 1, 0.1), tackleRadius: grid(1, 1.4, 0.2), engagedSpeed: grid(0, 2, 0.5) }, 2, 3);
}

console.log(`\nheld-out: ${test.length} runs`);
const base = (name: string, a: number, b: number, c: number) => console.log(`${name.padEnd(34)} ${a.toFixed(2)} yd (standing still ${b.toFixed(2)}${c ? `, ${c.toFixed(2)} other baseline` : ""})`);
const still = (set: Play[], pick: (pl: Play) => { p: Vec[] }[]) => mean(set.flatMap((pl) => pick(pl).map((o) => mean(o.p.slice(0, pl.stop + 1).map((q) => dist(q, o.p[0]))))));
const eDef = lossDef(rule, test), eBlk = lossBlk(rule, test), eCar = lossCar(rule, test);
const straight = mean(test.map((pl) => { const h = pl.s.handoff, v0 = velAt(pl.car, h); return mean(pl.car.slice(h, pl.stop + 1).map((q, i) => dist(q, { x: pl.car[h].x + v0.x * i * 0.1, y: pl.car[h].y + v0.y * i * 0.1 }))); }));
base("defenders, position error", eDef, still(test, (pl) => pl.def), 0);
for (const c of ["front", "lb", "back"] as const) base(`   ${c}`, lossDef(rule, test, c), still(test, (pl) => pl.def.filter((d) => d.cls === c)), 0);
base("blockers, position error", eBlk, still(test, (pl) => pl.off), 0);
console.log(`${"carrier after the handoff".padEnd(34)} ${eCar.toFixed(2)} yd (keeps the handoff velocity ${straight.toFixed(2)})`);
const SEEDS = [1, 2, 3];
const sims = SEEDS.flatMap((sd) => test.map((pl, k) => full(pl, rule, sd * 100003 + k)));
const realGain = test.map((pl) => pl.s.gain), simGain = sims.map((r) => r.gain);
const share = (a: number[], f: (x: number) => boolean) => +(a.filter(f).length / a.length).toFixed(3);
const rc = test.filter((pl) => pl.s.contact), sc = sims.filter((r) => r.contactTime !== undefined);
const fullRes = {
  gain_quantiles: { real: qs(realGain), sim: qs(simGain) }, gain_mean: { real: +mean(realGain).toFixed(2), sim: +mean(simGain).toFixed(2) },
  loss_or_zero: { real: share(realGain, (x) => x <= 0), sim: share(simGain, (x) => x <= 0) }, ten_plus: { real: share(realGain, (x) => x >= 10), sim: share(simGain, (x) => x >= 10) }, twenty_plus: { real: share(realGain, (x) => x >= 20), sim: share(simGain, (x) => x >= 20) },
  first_contact_time: { real: qs(rc.map((pl) => pl.s.contact! / 10)), sim: qs(sc.map((r) => r.contactTime!)) },
  first_contact_depth: { real: qs(rc.map((pl) => pl.car[pl.s.contact!].y)), sim: qs(sc.map((r) => r.contactY!)) },
  play_duration: { real: qs(test.map((pl) => pl.s.end / 10)), sim: qs(sims.map((r) => r.endTime)) },
  per_play_gain_corr: (() => { const a = test.map((pl, k) => mean(SEEDS.map((_, s) => sims[s * test.length + k].gain))), ma = mean(a), mb = mean(realGain); let n = 0, da = 0, db = 0; a.forEach((x, i) => { n += (x - ma) * (realGain[i] - mb); da += (x - ma) ** 2; db += (realGain[i] - mb) ** 2; }); return +(n / Math.sqrt(da * db)).toFixed(3); })(),
};
console.log("full play from the real snap positions (p10/25/50/75/90):");
for (const [k, o] of Object.entries(fullRes)) console.log(`   ${k.padEnd(22)} ${typeof o === "number" ? o : `real ${JSON.stringify(o.real)}   sim ${JSON.stringify(o.sim)}`}`);
if (!process.argv.includes("--eval")) {
  writeFileSync(new URL("params/run_play.json", root), JSON.stringify({ note: "런 플레이 규칙. sim/src/run_fit.ts가 2017 시즌 핸드오프 런의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 초, 야드, yd/s.",
    rule, n_fit: fitSet.length, n_held_out: test.length,
    held_out: { defenders_position_error: +eDef.toFixed(3), blockers_position_error: +eBlk.toFixed(3), carrier_position_error: +eCar.toFixed(3), carrier_keeps_handoff_velocity: +straight.toFixed(3), full_play: fullRes } }, null, 1) + "\n");
  console.log("wrote params/run_play.json");
}

