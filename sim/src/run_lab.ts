// 런 쪽의 실제 데이터와, 그것으로 재는 지표를 한곳에 모은 것. run_fit.ts, scheme_fit.ts, regress.ts, entangle.ts가 함께 쓴다.
// 부품별 지표: 다른 선수는 실제 궤적 그대로 두고 한 부품만 시뮬레이션해서 잰 위치 오차 (스냅부터 첫 접촉까지).
// 전체 지표: 스냅 때의 실제 위치에서 22명을 모두 시뮬레이션해서 얻은 야드 등의 분포.
// 절반 나누기는 두 가지다. "alternate"는 플레이를 번갈아 나누고(2026-12-11까지의 기록이 쓴 방식), "game"은 경기 단위로 나눈다.
import { existsSync, readFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { assignRunBlocks, assignSchemeBlocks, claimedBy, lineEdges, markBox, quantileDraw, simulateRun, stepCarrier, stepRunBlocker, stepRunDefender, stepSchemeBlocker, turned,
  type BlockRole, type CarrierPolicy, type DefClass, type Mover, type RunDefender, type RunInput, type RunOutcome, type RunRule, type SchemeRule } from "./run.ts";
import { rng } from "./protection.ts";
import { limits, localPath, mean, quantile } from "./realroutes.ts";

export interface Raw { g: number; p: number; formation: string; box: number | null; handoff: number; contact: number | null; end: number; gain: number; to_goal: number; left: number; right: number; // 골라인까지, 양쪽 사이드라인까지(공 기준)
  carrier: { pos: string; path: [number, number][] }; offense: { pos: string; path: [number, number][] }[]; defense: { pos: string; path: [number, number][] }[] }
/** analysis/run_schemes.py가 라인의 첫 움직임에서 읽은 값. 라인맨이 5명이 아니면 scheme이 null이다. */
export interface Label { scheme: "zone" | "gap" | "other" | null; direction?: number; flow?: number; pulls?: [number, number, number][] }
export type Split = "alternate" | "game";
export const v = (p: [number, number]): Vec => ({ x: p[1], y: p[0] }); // 데이터(x 공격 방향, y 오른쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
export const GROUP: Record<string, string> = { C: "OL", G: "OL", T: "OL", OT: "OL", OG: "OL", TE: "TE", WR: "WR", RB: "S", HB: "S", FB: "LB", QB: "TE",
  DE: "EDGE", DT: "DL", NT: "DL", OLB: "LB", ILB: "LB", MLB: "LB", LB: "LB", CB: "CB", DB: "CB", FS: "S", SS: "S", S: "S" };
export const limOf = (pos: string): MotionLimits => limits[GROUP[pos] ?? "LB"];
export const clsOf = (pos: string): DefClass => { const g = GROUP[pos] ?? "LB"; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };

export interface LabPlay { i: number; s: Raw; lab: Label; heldOut: boolean; car: Vec[]; stop: number;
  off: { pos: string; ol: boolean; wr: boolean; lim: MotionLimits; p: Vec[] }[]; def: { pos: string; lim: MotionLimits; cls: DefClass; p: Vec[] }[] }
// RUN_SAMPLES, RUN_LABELS: 다른 표본을 읽는다 (쌍둥이 실험 twin.ts가 엔진으로 만든 자료)
const SAMPLES = process.env.RUN_SAMPLES ?? localPath("data/derived/run_samples.json"), LABELS = process.env.RUN_LABELS ?? localPath("data/derived/run_schemes.json");
export const hasRunData = () => existsSync(SAMPLES);
/**
 * 맞추기와 검증에 쓰는 런 표본. 볼캐리어가 RB, HB, FB이고 핸드오프 뒤 0.8초 넘게 이어진 플레이만 쓴다.
 * split "alternate": 짝수 번째는 맞추는 절반, 홀수 번째는 검증용. "game": 경기를 날짜순으로 세어 홀수 번째 경기 전체가 검증용.
 */
export function loadRunPlays(split: Split = "alternate"): LabPlay[] {
  const raw = (JSON.parse(readFileSync(SAMPLES, "utf8")) as Raw[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
  const labels: Label[] = existsSync(LABELS) ? JSON.parse(readFileSync(LABELS, "utf8")) : [];
  if (labels.length && labels.length !== raw.length) throw new Error("run_schemes.json과 run_samples.json의 플레이 수가 다름. analysis/run_schemes.py를 다시 돌릴 것");
  const games = [...new Set(raw.map((s) => s.g))].sort((a, b) => a - b), heldGame = new Set(games.filter((_, k) => k % 2 === 1));
  return raw.map((s, i) => ({ i, s, lab: labels[i] ?? { scheme: null }, heldOut: split === "game" ? heldGame.has(s.g) : i % 2 === 1, car: s.carrier.path.map(v),
    off: s.offense.map((o) => ({ pos: o.pos, ol: GROUP[o.pos] === "OL", wr: GROUP[o.pos] === "WR", lim: limOf(o.pos), p: o.path.map(v) })),
    def: s.defense.map((d) => ({ pos: d.pos, lim: limOf(d.pos), cls: clsOf(d.pos), p: d.path.map(v) })), stop: Math.min(s.contact ?? s.end, s.end) }));
}

export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const velAt = (p: Vec[], k: number) => (k === 0 ? { x: 0, y: 0 } : { x: (p[k].x - p[k - 1].x) / 0.1, y: (p[k].y - p[k - 1].y) / 0.1 });
export const lerp = (p: Vec[], k: number, f: number): Vec => { const a = p[k], b = p[Math.min(k + 1, p.length - 1)]; return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; };
const DT = 0.02, SUB = 5;

// ---- 스킴 표시를 블로커의 역할로 ----
/** 존을 좁게 가는 것과 넓게 가는 것으로 나누는 기준: 주어진 플레이들(맞추는 절반)에서 존 플레이의 흐름 크기의 중앙값. */
export const wideZoneFlow = (fitSet: LabPlay[]) => +quantile(fitSet.filter((p) => p.lab.scheme === "zone").map((p) => Math.abs(p.lab.flow!)), 0.5).toFixed(2);
export type SchemeGroup = "zone_wide" | "zone_narrow" | "gap" | "other";
export const groupOf = (pl: LabPlay, wide: number): SchemeGroup => (pl.lab.scheme === "zone" ? (Math.abs(pl.lab.flow!) >= wide ? "zone_wide" : "zone_narrow") : (pl.lab.scheme ?? "other")) as SchemeGroup;
/** 라인맨의 번호를 왼쪽부터. */
export const lineOf = (pl: LabPlay) => pl.off.map((o, i) => ({ o, i })).filter((x) => x.o.ol).sort((a, b) => a.o.p[0].x - b.o.p[0].x).map((x) => x.i);
/**
 * 코치의 작전이 주는 것만 블로커에게 준다: 스킴, 방향, 넓게 가는지, 누가 풀하는지.
 * scheme이 false면 모두 가장 가까운 수비수를 막는다(이전 규칙). noFront는 "리시버는 수비 라인을 맡지 않는다"를 켜는가이다.
 */
export function rolesOf(pl: LabPlay, opt: { scheme: boolean; wide: number; noFront?: boolean }): BlockRole[] {
  const noFront = opt.noFront ?? opt.scheme;
  const out: BlockRole[] = pl.off.map((o) => ({ scheme: "man", dir: 1, noFront: noFront && o.wr }));
  if (!opt.scheme || !pl.lab.scheme || pl.lab.scheme === "other") return out;
  const dir = Math.sign(pl.lab.direction!) || 1, g = groupOf(pl, opt.wide);
  lineOf(pl).forEach((i, k) => { out[i] = { scheme: g === "gap" ? "gap" : "zone", dir, wide: g === "zone_wide", slot: dir > 0 ? k : 4 - k, pull: g === "gap" && pl.lab.pulls!.some((p) => p[0] === k) }; });
  return out;
}

// ---- 부품 하나만 시뮬레이션 (나머지는 실제 궤적) ----
/** 수비수만. 실제 볼캐리어와 실제 블로커를 둔다. */
/** N26 후보 S: 실제 스냅에서 끝마다 뽑는 결정적인 u (경기, 플레이, 수비수의 번호로 정함). */
const edgeU = (g: number, p: number, j: number) => { let h = (Math.imul(g, 2654435761) ^ Math.imul(p + 1, 40503) ^ Math.imul(j + 7, 2246822519)) >>> 0; h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0; return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32; };
/** tap: 0.1초 걸음마다 (걸음의 번호, 수비수들)을 받는 진단용 자리 (N28). */
export function simDefenders(pl: LabPlay, rule: RunRule, to = pl.stop, tap?: (k: number, ds: RunDefender[]) => void): Vec[][] {
  const ds: RunDefender[] = pl.def.map((d) => ({ pos: { ...d.p[0] }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls }));
  if (rule.edgeOne) { const e = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])); for (const j of [e.left, e.right]) if (j >= 0) { ds[j].edge = true; if (rule.edgeStandoffQ) ds[j].standoff = quantileDraw(rule.edgeStandoffQ, edgeU(pl.s.g, pl.s.p, j)); } } // N25, N26 S
  markBox(ds, pl.off.map((o) => o.p[0]), rule); // N55
  if (rule.lbHoldQ) ds.forEach((d, j) => { if (d.cls === "lb") d.lbDepth = quantileDraw(rule.lbHoldQ!, edgeU(pl.s.g, pl.s.p, j)); }); // N38 Q
  if (rule.contactQ) ds.forEach((d, j) => { d.reach = quantileDraw(rule.contactQ!, edgeU(pl.s.g, pl.s.p, j + 100)); }); // N50 B
  const out = ds.map((d) => [{ ...d.pos }]);
  for (let k = 0; k < to; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, c: Mover = { pos: lerp(pl.car, k, f), vel: velAt(pl.car, k + 1), lim: limits.S }, bl = pl.off.map((o) => lerp(o.p, k, f)), bv = pl.off.map((o) => velAt(o.p, Math.min(k + 1, o.p.length - 1)));
      for (const d of ds) stepRunDefender(d, k * 0.1 + (j + 1) * DT, c, bl, rule, DT, bv);
    }
    ds.forEach((d, i) => out[i].push({ ...d.pos }));
    tap?.(k + 1, ds);
  }
  return out;
}
/** 블로커만, 이전 규칙(가까운 수비수를 막는다)으로. 배정은 스냅 때 위치로 한다. */
export function simBlockersMan(pl: LabPlay, rule: RunRule): { paths: Vec[][]; plan: number[] } {
  const bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim }));
  const plan = assignRunBlocks(bs.map((b) => b.pos), pl.def.map((d) => d.p[0]));
  const out = bs.map((b) => [{ ...b.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) { const f = (j + 1) / SUB, c = lerp(pl.car, k, f); bs.forEach((b, i) => { if (plan[i] >= 0) stepRunBlocker(b, lerp(pl.def[plan[i]].p, k, f), c, rule, DT); }); }
    bs.forEach((b, i) => out[i].push({ ...b.pos }));
  }
  return { paths: out, plan };
}
/** 블로커만, 역할(스킴)대로. 실제 수비수와 실제 볼캐리어를 둔다. */
export function simBlockers(pl: LabPlay, rule: RunRule, sr: SchemeRule, roles: BlockRole[]): Vec[][] {
  const bs: Mover[] = pl.off.map((o) => ({ pos: { ...o.p[0] }, vel: { x: 0, y: 0 }, lim: o.lim }));
  const st = assignSchemeBlocks(bs.map((b, i) => ({ pos: b.pos, role: roles[i] })), pl.def.map((d) => ({ pos: d.p[0], cls: d.cls })), sr);
  const out = bs.map((b) => [{ ...b.pos }]);
  for (let k = 0; k < pl.stop; k++) {
    for (let j = 0; j < SUB; j++) {
      const f = (j + 1) / SUB, c = lerp(pl.car, k, f), dp = pl.def.map((d) => lerp(d.p, k, f)), t = k * 0.1 + (j + 1) * DT;
      bs.forEach((b, i) => stepSchemeBlocker(b, st[i], t, dp, claimedBy(st, i), c, rule, sr, DT));
    }
    bs.forEach((b, i) => out[i].push({ ...b.pos }));
  }
  return out;
}
/** 볼캐리어만, 핸드오프부터. 실제 수비수와 실제 블로커를 둔다. */
export function simCarrier(pl: LabPlay, rule: RunRule): Vec[] {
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
/** 볼캐리어만, 방향 고르기를 바꿔 끼워서 (N15). 다른 21명은 실제 궤적이고, 0.1초마다 그 프레임의 장면을 보고 방향을 고른다. */
export function simCarrierPolicy(pl: LabPlay, rule: RunRule, policy: CarrierPolicy): Vec[] {
  const h = pl.s.handoff, c: Mover = { pos: { ...pl.car[h] }, vel: velAt(pl.car, h), lim: limits.S };
  const out = [{ ...c.pos }], at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
  for (let k = h; k < pl.stop; k++) {
    const bl = pl.off.map((o) => at(o.p, k));
    const ds: RunDefender[] = pl.def.map((d) => { const pos = at(d.p, k); return { pos, vel: velAt(d.p, Math.min(k, d.p.length - 1)), lim: d.lim, cls: d.cls, engaged: bl.some((b) => dist(b, pos) < rule.contact) }; });
    const dir = turned(c, policy(c, ds, bl, pl.s.left, pl.s.right));
    for (let j = 0; j < SUB; j++) stepCarrier(c, ds, rule, DT, undefined, undefined, 1, dir);
    out.push({ ...c.pos });
  }
  return out;
}
// ---- 접촉, 태클, 블록 벗기, 넘은 뒤의 추격: 각자의 관측량 (전체 시뮬레이션 없이 실제 궤적에서 바로 잰다) ----
/** 프레임 k에 블로커와 붙어 있는 수비수인가: 실제 블로커가 contact 안에 있다 (엔진의 정의와 같되 이력은 보지 않는다). */
const engagedReal = (pl: LabPlay, d: number, k: number, contact: number) => { const q = pl.def[d].p[Math.min(k, pl.def[d].p.length - 1)]; return pl.off.some((o) => dist(o.p[Math.min(k, o.p.length - 1)], q) < contact); };
/** 프레임 k에 볼캐리어와 접촉 중인 수비수의 수: 붙어 있지 않고 radius 안. */
export const touchingReal = (pl: LabPlay, k: number, radius: number, contact: number) => pl.def.filter((d, i) => dist(d.p[Math.min(k, d.p.length - 1)], pl.car[Math.min(k, pl.car.length - 1)]) <= radius && !engagedReal(pl, i, k, contact)).length;
/**
 * 접촉과 태클의 값을 자기 관측량에서 낸다.
 *  tackleRadius: 실제 첫 접촉의 순간, 볼캐리어에게 가장 가까운 수비수까지의 거리의 중앙값.
 *  tackleRate:   일정한 위험률의 최대 가능도 추정 = (플레이 수) / (핸드오프부터 끝까지, 접촉 중인 수비수의 수를 시간으로 더한 것).
 *  contactDrag:  접촉 중인 프레임의 볼캐리어 속력의 중앙값 / 접촉이 없는 프레임(핸드오프 0.5초 뒤부터)의 속력의 중앙값.
 */
export function ownContact(set: LabPlay[], contact: number) {
  const first = set.filter((pl) => pl.s.contact).map((pl) => Math.min(...pl.def.map((d) => dist(d.p[Math.min(pl.s.contact!, d.p.length - 1)], pl.car[pl.s.contact!]))));
  const tackleRadius = +quantile(first, 0.5).toFixed(2);
  let exposure = 0, n = 0; const sTouch: number[] = [], sFree: number[] = [];
  for (const pl of set) {
    n++;
    for (let k = pl.s.handoff + 1; k <= pl.s.end && k < pl.car.length; k++) {
      const t = touchingReal(pl, k, tackleRadius, contact), v = velAt(pl.car, k), sp = Math.hypot(v.x, v.y);
      exposure += t * 0.1;
      if (t > 0) sTouch.push(sp); else if (k >= pl.s.handoff + 5) sFree.push(sp);
    }
  }
  return { tackleRadius, tackleRate: +(n / exposure).toFixed(2), contactDrag: +(quantile(sTouch, 0.5) / quantile(sFree, 0.5)).toFixed(2), first_contact_distance_quantiles: qs(first) };
}
/**
 * 블록을 벗겨 내는 비율: 붙어 있던 수비수가 플레이가 끝나기 0.3초보다 전에 마지막으로 떨어진 횟수 / 붙어 있던 시간의 합 (1/초).
 * 블로커가 먼저 떠난 경우도 벗겨 낸 것으로 세므로 위쪽으로 치우친 값이다.
 */
export function ownShedRate(set: LabPlay[], contact: number): number {
  let time = 0, sheds = 0;
  for (const pl of set) pl.def.forEach((_, i) => {
    let last = -1, eng = 0, on = false;
    for (let k = 0; k <= pl.s.end; k++) { const near = Math.min(...pl.off.map((o) => dist(o.p[Math.min(k, o.p.length - 1)], pl.def[i].p[Math.min(k, pl.def[i].p.length - 1)]))); on = near < (on ? 1.5 * contact : contact); if (on) { eng++; last = k; } }
    time += eng * 0.1; if (eng > 0 && last < pl.s.end - 3) sheds++;
  });
  return +(sheds / time).toFixed(3);
}
/** 볼캐리어가 스크리미지 라인을 넘은 뒤 플레이가 끝날 때까지, 수비수만 시뮬레이션한 위치 오차 (chaseSpeed의 자기 관측량). */
export function lossDefLate(r: RunRule, set: LabPlay[]): number {
  const e: number[] = [];
  for (const pl of set) {
    const cross = pl.car.findIndex((q, k) => k > pl.s.handoff && q.y > 0); if (cross < 0 || cross >= pl.s.end) continue;
    const to = Math.min(pl.s.end, pl.car.length - 1), P = simDefenders(pl, r, to);
    pl.def.forEach((d, i) => { let s = 0, n = 0; for (let k = cross; k <= to && k < d.p.length; k++) { s += dist(P[i][k], d.p[k]); n++; } if (n) e.push(s / n); });
  }
  return mean(e);
}
export const errPaths = (sim: Vec[], real: Vec[], from = 0) => mean(sim.map((p, i) => dist(p, real[from + i])));
export const lossDef = (r: RunRule, set: LabPlay[], only?: DefClass) => mean(set.flatMap((pl) => simDefenders(pl, r).map((p, i) => ({ c: pl.def[i].cls, e: errPaths(p, pl.def[i].p) })).filter((o) => !only || o.c === only).map((o) => o.e)));
export const lossBlk = (r: RunRule, set: LabPlay[]) => mean(set.flatMap((pl) => { const { paths, plan } = simBlockersMan(pl, r); return paths.filter((_, i) => plan[i] >= 0).map((p, i2, arr) => errPaths(p, pl.off[paths.indexOf(arr[i2])].p)); }));
export const lossCar = (r: RunRule, set: LabPlay[], policy?: CarrierPolicy) => mean(set.map((pl) => errPaths(policy ? simCarrierPolicy(pl, r, policy) : simCarrier(pl, r), pl.car, pl.s.handoff)));
/** 라인맨의 위치 오차 (선수별 오차의 평균). paths는 플레이의 모든 블로커의 궤적을 준다. */
export const olError = (set: LabPlay[], paths: (pl: LabPlay) => Vec[][]) => mean(set.flatMap((pl) => { const P = paths(pl); return lineOf(pl).map((i) => errPaths(P[i], pl.off[i].p)); }));
export const stillPaths = (pl: LabPlay) => pl.off.map((o) => Array.from({ length: pl.stop + 1 }, () => o.p[0]));
export const stillError = (set: LabPlay[], pick: (pl: LabPlay) => { p: Vec[] }[]) => mean(set.flatMap((pl) => pick(pl).map((o) => mean(o.p.slice(0, pl.stop + 1).map((q) => dist(q, o.p[0]))))));
export const straightCarrierError = (set: LabPlay[]) => mean(set.map((pl) => { const h = pl.s.handoff, v0 = velAt(pl.car, h); return mean(pl.car.slice(h, pl.stop + 1).map((q, i) => dist(q, { x: pl.car[h].x + v0.x * i * 0.1, y: pl.car[h].y + v0.y * i * 0.1 }))); }));

// ---- 전체: 실제 스냅 위치에서 22명을 모두 ----
/** 실제 플레이 하나를 엔진의 입력으로: 스냅 때의 위치(s), 핸드오프까지의 볼캐리어 길과 블로커의 역할(A). */
export const runInput = (pl: LabPlay, roles: (BlockRole | undefined)[], schemeRule?: SchemeRule): RunInput => ({ carrierScript: pl.car.slice(0, pl.s.handoff + 1), carrierLim: limits.S,
  blockers: pl.off.map((o, i) => ({ pos: o.p[0], lim: o.lim, role: roles[i] })), schemeRule, defenders: pl.def.map((d) => ({ pos: d.p[0], lim: d.lim, cls: d.cls })), goalY: pl.s.to_goal, xMin: pl.s.left, xMax: pl.s.right });
export type RunFromSnap = (pl: LabPlay, seed?: number) => RunOutcome;
export const ruleRunFromSnap = (rule: RunRule, roles: (pl: LabPlay) => (BlockRole | undefined)[], schemeRule?: SchemeRule): RunFromSnap =>
  (pl, seed) => simulateRun(runInput(pl, roles(pl), schemeRule), rule, 12, seed === undefined ? undefined : rng(seed));

const QS = [0.1, 0.25, 0.5, 0.75, 0.9];
export const qs = (a: number[]) => QS.map((q) => +quantile(a, q).toFixed(2));
export const corr = (a: number[], b: number[]) => { const ma = mean(a), mb = mean(b); let n = 0, da = 0, db = 0; a.forEach((x, i) => { n += (x - ma) * (b[i] - mb); da += (x - ma) ** 2; db += (b[i] - mb) ** 2; }); return +(n / Math.sqrt(da * db)).toFixed(3); };
const share = (a: number[], f: (x: number) => boolean) => +(a.filter(f).length / a.length).toFixed(3);
/** 넘는 지점: 볼캐리어가 핸드오프 뒤 스크리미지 라인을 넘는 순간의 좌우 위치(공 기준, 오른쪽 +). 못 넘으면 플레이가 끝난 곳. */
export const crossAt = (path: Vec[], h: number): number => { for (let k = Math.max(1, h); k < path.length; k++) if (path[k].y >= 0) { const a = path[k - 1], b = path[k], u = b.y === a.y ? 1 : -a.y / (b.y - a.y); return a.x + (b.x - a.x) * Math.min(1, Math.max(0, u)); } return path[path.length - 1].x; };

/** 최종 결과에 맞출 때의 손실: 야드, 첫 접촉 지점과 시각, 플레이 길이의 분위수 차와 긴 런의 비율 차를 더한 것. (run_fit.ts의 full 단계) */
export function lossFull(sim: RunFromSnap, set: LabPlay[], reps = 1): number {
  // reps: 플레이마다 돌리는 시드의 수. 1이면 기록된 절차 그대로다. 시드 하나로는 같은 값에서도 손실이 표준편차 0.4쯤 흔들린다 (N12의 검수)
  const sims = Array.from({ length: reps }, (_, r) => set.map((pl, k) => sim(pl, 1000 + 7919 * r + k))).flat(), rc = set.filter((pl) => pl.s.contact), sc = sims.filter((x) => x.contactTime !== undefined);
  if (sc.length < 10) return 99;
  const d = (a: number[], b: number[]) => mean(qs(a).map((x, i) => Math.abs(x - qs(b)[i])));
  return d(sims.map((x) => x.gain), set.map((pl) => pl.s.gain)) + d(sc.map((x) => x.contactY!), rc.map((pl) => pl.car[pl.s.contact!].y)) + 3 * d(sc.map((x) => x.contactTime!), rc.map((pl) => pl.s.contact! / 10)) + 3 * d(sims.map((x) => x.endTime), set.map((pl) => pl.s.end / 10))
    + 20 * Math.abs(sims.filter((x) => x.gain >= 10).length / sims.length - set.filter((pl) => pl.s.gain >= 10).length / set.length) + 40 * Math.abs(sims.filter((x) => x.gain >= 20).length / sims.length - set.filter((pl) => pl.s.gain >= 20).length / set.length);
}

/** 엔진이 만든 플레이를 표본의 꼴로 (실제 궤적용 추정기를 엔진의 출력에 그대로 돌리려고). 핸드오프 뒤 0.8초가 안 되는 플레이는 실제 표본처럼 뺀다. */
export function simAsPlay(pl: LabPlay, o: RunOutcome): LabPlay | undefined {
  const end = o.carrier.length - 1; if (end - pl.s.handoff < 8) return undefined;
  const contact = o.contactTime === undefined ? null : Math.min(end, Math.round(o.contactTime * 10));
  return { ...pl, s: { ...pl.s, contact, end, gain: o.gain }, car: o.carrier, off: pl.off.map((x, k) => ({ ...x, p: o.blockers[k] })), def: pl.def.map((x, k) => ({ ...x, p: o.defenders[k] })), stop: Math.min(contact ?? end, end) };
}
/** 접촉, 태클, 블록 벗기의 네 통계 (ownContact, ownShedRate). 실제 자료에도 엔진의 출력에도 같은 코드로 낸다. */
export function ownStats(set: LabPlay[], contact: number) { const c = ownContact(set, contact); return { tackleRadius: c.tackleRadius, tackleRate: c.tackleRate, contactDrag: c.contactDrag, shedRate: ownShedRate(set, contact) }; }
export type OwnStats = ReturnType<typeof ownStats>;
/** 부품의 통계를 닫힌 고리로 맞출 때의 손실 (N12b의 A′): 엔진이 만든 플레이의 네 통계와 자료의 네 통계의 상대 차의 제곱의 합. 최종 야드는 보지 않는다. */
export function lossOwnSim(sim: RunFromSnap, set: LabPlay[], target: OwnStats, contact: number, reps = 2): { loss: number; stats: OwnStats } {
  const made = Array.from({ length: reps }, (_, r) => set.map((pl, k) => simAsPlay(pl, sim(pl, 1000 + 7919 * r + k)))).flat().filter((x): x is LabPlay => !!x);
  const stats = ownStats(made, contact);
  return { loss: (Object.keys(target) as (keyof OwnStats)[]).reduce((s, k) => s + ((stats[k] - target[k]) / target[k]) ** 2, 0), stats };
}

export const SEEDS12 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]; // 플레이별 상관은 시드 평균으로 잰다. 같은 플레이의 야드는 시드끼리의 상관이 0.3쯤이라 시드가 적으면 낮게 나온다
/** 전체 플레이의 지표. 시드 sd의 k번째 플레이는 sd * 100003 + k로 돌린다. */
export function fullMetrics(sim: RunFromSnap, test: LabPlay[], SEEDS: number[] = SEEDS12) {
  // 블로커와 수비수의 궤적은 여기서 쓰지 않으므로 버린다 (플레이가 길게 이어지는 값에서는 메모리가 수 GB가 된다)
  const sims = SEEDS.flatMap((sd) => test.map((pl, k) => { const r = sim(pl, sd * 100003 + k); return { gain: r.gain, contactTime: r.contactTime, contactY: r.contactY, endTime: r.endTime, carrier: r.carrier }; }));
  const realGain = test.map((pl) => pl.s.gain), simGain = sims.map((r) => r.gain);
  const rc = test.filter((pl) => pl.s.contact), sc = sims.filter((r) => r.contactTime !== undefined);
  return {
    gain_quantiles: { real: qs(realGain), sim: qs(simGain) }, gain_mean: { real: +mean(realGain).toFixed(2), sim: +mean(simGain).toFixed(2) },
    loss_or_zero: { real: share(realGain, (x) => x <= 0), sim: share(simGain, (x) => x <= 0) }, ten_plus: { real: share(realGain, (x) => x >= 10), sim: share(simGain, (x) => x >= 10) }, twenty_plus: { real: share(realGain, (x) => x >= 20), sim: share(simGain, (x) => x >= 20) },
    first_contact_time: { real: qs(rc.map((pl) => pl.s.contact! / 10)), sim: qs(sc.map((r) => r.contactTime!)) },
    first_contact_depth: { real: qs(rc.map((pl) => pl.car[pl.s.contact!].y)), sim: qs(sc.map((r) => r.contactY!)) },
    play_duration: { real: qs(test.map((pl) => pl.s.end / 10)), sim: qs(sims.map((r) => r.endTime)) },
    crossing_point: (() => {
      const real = test.map((pl) => crossAt(pl.car, pl.s.handoff)), sim = test.map((pl, k) => SEEDS.map((_, s) => crossAt(sims[s * test.length + k].carrier, pl.s.handoff)));
      // 기준선: 핸드오프 때의 속도로 직진해서 스크리미지 라인에 닿는 곳, 그리고 모든 런이 공 자리로 넘는다고 찍기
      const straight = test.map((pl) => { const h = pl.s.handoff, p = pl.car[h], v0 = velAt(pl.car, h); return Math.max(-26, Math.min(26, v0.y > 0.5 && p.y < 0 ? p.x + (v0.x * -p.y) / v0.y : p.x)); });
      const err = (est: number[]) => +mean(est.map((x, i) => Math.abs(x - real[i]))).toFixed(2);
      return { real_abs_quantiles: qs(real.map(Math.abs)), error: { sim: +mean(sim.map((xs, i) => mean(xs.map((x) => Math.abs(x - real[i]))))).toFixed(2), straight_from_handoff: err(straight), always_at_ball: err(real.map(() => 0)) },
        corr: { sim: +mean(SEEDS.map((_, s) => corr(sim.map((xs) => xs[s]), real))).toFixed(3), straight_from_handoff: corr(straight, real) } /* 오차와 같이 시드 하나씩 잰 값의 평균 */, same_side: { sim: share(sim.flatMap((xs, i) => xs.map((x) => (Math.abs(real[i]) < 1 ? NaN : x * real[i]))).filter((x) => !Number.isNaN(x)), (x) => x > 0), straight_from_handoff: share(straight.map((x, i) => (Math.abs(real[i]) < 1 ? NaN : x * real[i])).filter((x) => !Number.isNaN(x)), (x) => x > 0) } };
    })(),
    per_play_gain_corr: corr(test.map((_, k) => mean(SEEDS.map((_, s) => sims[s * test.length + k].gain))), realGain),
    // 비교 기준은 params/run_predictability.json의 스냅 전 정보로 한 선형 회귀: 상관 0.08, 15야드에서 자르면 0.14, 순위 상관 0.11 (시뮬레이션도 스냅 때의 위치만 받는다)
    per_play_gain_corr_capped_at_15: corr(test.map((_, k) => mean(SEEDS.map((_, s) => Math.min(15, sims[s * test.length + k].gain)))), realGain.map((x) => Math.min(15, x))),
    per_play_gain_rank_corr: (() => { const rank = (a: number[]) => { const o = a.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = new Array<number>(a.length); o.forEach(([, i], k) => { r[i] = k; }); return r; }; return corr(rank(test.map((_, k) => mean(SEEDS.map((_, s) => sims[s * test.length + k].gain)))), rank(realGain)); })(),
  };
}
export type FullMetrics = ReturnType<typeof fullMetrics>;
