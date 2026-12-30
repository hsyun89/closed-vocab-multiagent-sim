// 런 플레이를 수비와 함께 실행한다: 핸드오프까지는 볼캐리어가 정해진 길(handoff.ts)로 공을 받으러 가고, 그 뒤는 run.ts의 규칙으로 움직인다.
import type { AnchoredPoint, CarryTask, FieldSetup, Play, Vec } from "./types.ts";
import { NFL_FIELD, resolveAlignments } from "./field.ts";
import { opponentCodes } from "./defense.ts";
import { POSITION_GROUP, type Frame, type PlayerTrace, type SimOptions, type SimResult } from "./sim.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { DEFAULT_RUN_RULE, simulateRun, type BlockRole, type CarrierPolicy, type DefClass, type RunInput, type RunOutcome, type RunRule, type SchemeRule } from "./run.ts";
import { rng } from "./protection.ts";
import { DEFAULT_HANDOFF, DEFAULT_HANDOFF_SPREAD, handoffScript, handoffScriptN21, playDirOf, type SpreadKind } from "./handoff.ts";

export const defClass = (position: string): DefClass => { const g = POSITION_GROUP[position]; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
/** 2026-12-15까지의 스크립트(아래 legacyHandoffScript)가 쓰던 핸드오프의 시각. 지금의 스크립트는 handoff.ts가 백필드의 종류에 따라 정한다. */
export const HANDOFF_TIME = 1.3;
/** 2026-12-15까지의 스크립트가 쓰던 가속 계수 (운동 한계의 a0에 곱한다). 이 값으로 볼캐리어는 핸드오프 때 2.9 yd/s로 2.0야드를 가 있었다.
 *  실제 런의 중앙값은 4.5 yd/s, 3.1야드다 (연구 그래프의 N20). 예전 숫자를 다시 내려면 handoffAccel에 이 값을 준다. */
export const HANDOFF_ACCEL = 0.35;
/** 2026-12-15까지의 스크립트: 제자리에서 출발해 겨냥점으로 HANDOFF_TIME 동안 달린다. N19와 N20의 숫자는 이 스크립트(accel 0.35)에서 나왔다. */
export function legacyHandoffScript(start: Vec, aim: Vec, cl: SimOptions["limits"][string], rule: RunRule, accel: number): Vec[] {
  let pos = { ...start }, vel = { x: 0, y: 0 }; const script = [{ ...pos }];
  for (let k = 0; k < Math.round(HANDOFF_TIME / 0.1); k++) {
    for (let j = 0; j < 5; j++) { const dx = aim.x - pos.x, dy = aim.y - pos.y, d = Math.hypot(dx, dy) || 1e-9, sp = cl.vMax * rule.carrierSpeed; ({ pos, vel } = stepTowardVelocity(pos, vel, { x: (dx / d) * sp, y: (dy / d) * sp }, cl, accel, 0.02)); }
    script.push({ ...pos });
  }
  return script;
}

/** schemeBlocking이 false면 블록의 스킴을 읽지 않는다: 블록 임무를 받은 모두가 가장 가까운 수비수를 막는다 (스킴 블로킹을 넣기 전의 엔진과 비교할 때 쓴다). */
export interface RunPlayOptions extends SimOptions { runRule?: RunRule; schemeRule?: SchemeRule; schemeBlocking?: boolean; seed?: number; carrierPolicy?: CarrierPolicy; /** 주면 2026-12-15까지의 스크립트를 그 가속 계수로 쓴다 (0.35가 예전의 기록된 값). 없으면 handoff.ts의 스크립트 */ handoffAccel?: number;
  /** "n21"이면 N21의 스크립트를 쓴다 (그때의 숫자를 다시 내는 데만) */ handoff?: "n21"; /** true면 엔진의 볼캐리어에게 겨냥점을 주지 않는다 (N21까지의 엔진) */ noAim?: boolean; /** 받는 상태를 시드마다 퍼지게 한다 (N30. 기본은 좌우만 "lateral", 끄려면 "none". seed가 없으면 중앙값 그대로) */ handoffSpread?: SpreadKind;
  /** 스냅 때 22명이 그린 자리에서 흔들려 서는 표준편차(야드, 좌우와 앞뒤. N31의 후보 A). 시드마다 뽑고, 없거나 seed가 없으면 그린 자리 그대로 */ snapSpread?: SnapSpread;
  /** N36의 대조군 U: 스냅 때 깊이 3야드 안에 선 수비수 가운데 겨냥점과 좌우로 가장 가까운 한 명을 아무도 맡지 못하게 한다 */ leaveAim?: boolean }
/** 명령줄에서: --snap-spread=0.133 (좌우와 앞뒤 같은 표준편차. N31의 후보 A). 없으면 undefined. */
export const snapArg = (argv: string[] = process.argv): SnapSpread | undefined => { const v = argv.find((a) => a.startsWith("--snap-spread="))?.slice(14); if (v === undefined) return undefined; if (!(+v >= 0)) throw new Error(`--snap-spread는 0 이상의 야드: ${v}`); return { x: +v, y: +v }; };
export interface SnapSpread { x: number; y: number }
/** 스냅의 자리의 흔들림: 선수마다 좌우와 앞뒤로 정규분포(2 표준편차에서 자름). 난수는 엔진, 받는 자리(handoff.ts), cells.ts의 흔들기와 다른 줄기다. 부르는 차례(공격 11명, 수비 11명)가 값을 정한다. */
export function snapJitter(spread: SnapSpread, seed: number): () => Vec {
  const r = rng((seed * 2654435761 + 98765) >>> 0), z = () => { for (;;) { const v = Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); if (Math.abs(v) <= 2) return v; } };
  return () => ({ x: spread.x * z(), y: spread.y * z() });
}

const ZONE = new Set(["inside_zone", "outside_zone"]), GAP = new Set(["power", "counter"]);
/**
 * 작전의 block 임무를 블로커의 역할로 바꾼다. 스킴 규칙은 스크리미지 라인에 선 OL과 TE에게만 적용하고, 나머지는 가장 가까운 수비수를 막는다(man).
 * 자리(slot)는 센터를 2로 두고 플레이 방향으로 센다: 0 백사이드 태클, 1 백사이드 가드, 3 플레이사이드 가드, 4 플레이사이드 태클과 그 바깥.
 * power와 counter에서는 백사이드 가드가 풀한다. counter에서는 백사이드 태클이 두 번째 풀러로 가드를 따라 돈다.
 */
export function blockRoles(play: Play, align: Map<string, Vec>, setup: FieldSetup, schemeBlocking = true): Map<string, BlockRole> {
  if (!schemeBlocking) return new Map(play.assignments.filter((a) => a.task.kind === "block").map((a) => [a.slot, { scheme: "man", dir: 1 } as BlockRole]));
  const out = new Map<string, BlockRole>(), line: { slot: string; x: number; scheme: string; dir: number; guard: boolean }[] = [];
  for (const a of play.assignments) {
    if (a.task.kind !== "block") continue;
    const p = play.formation.players.find((q) => q.slot === a.slot)!, pos = align.get(a.slot)!, g = POSITION_GROUP[p.position];
    const dir = a.task.direction === "left" ? -1 : a.task.direction === "right" ? 1 : 0, onLine = (g === "OL" || g === "TE") && Math.abs(pos.y - setup.losY) <= 1.5;
    if (a.task.scheme === "lead") { const carry = play.assignments.find((c) => c.task.kind === "carry"); out.set(a.slot, { scheme: "man", dir: dir || 1, kind: "lead", aimX: carry ? resolvePoint((carry.task as CarryTask).aimPoint, align, setup).x : pos.x }); continue; } // 리드: 볼캐리어의 겨냥점으로 먼저 들어간다
    if (dir !== 0 && onLine && (ZONE.has(a.task.scheme) || GAP.has(a.task.scheme))) line.push({ slot: a.slot, x: pos.x, scheme: a.task.scheme, dir, guard: g === "OL" });
    else out.set(a.slot, { scheme: "man", dir: 1, noFront: g === "WR" }); // 와이드 리시버는 수비 라인을 맡지 않는다
  }
  if (!line.length) return out;
  const dir = line[0].dir; line.sort((a, b) => (a.x - b.x) * dir);
  const center = line.reduce((m, p, i) => (Math.abs(p.x - setup.ballX) < Math.abs(line[m].x - setup.ballX) ? i : m), 0);
  line.forEach((p, i) => { const slot = Math.max(0, Math.min(4, 2 + i - center));
    out.set(p.slot, ZONE.has(p.scheme) ? { scheme: "zone", dir, wide: p.scheme === "outside_zone", slot } : p.scheme === "counter" && i === center - 2 && p.guard ? { scheme: "gap", dir, slot, pull: true, kind: "pull2" } : { scheme: "gap", dir, slot, pull: i === center - 1 && p.guard }); });
  return out;
}
export interface RunPlayResult extends SimResult {
  defenders: PlayerTrace[]; carrier: string; handoffTime: number;
  gain: number; endTime: number; ended: RunOutcome["ended"]; contactTime?: number; contactGain?: number;
}

function resolvePoint(a: AnchoredPoint | undefined, align: Map<string, Vec>, setup: FieldSetup): Vec {
  if (!a) return { x: setup.ballX, y: setup.losY };
  if (a.anchor === "slot") { const b = align.get(a.anchorSlot ?? ""); if (!b) throw new Error(`겨냥점의 기준 선수 "${a.anchorSlot}"이(가) 없음`); return { x: b.x + a.dx, y: b.y + a.dy }; }
  const x0: Record<string, number> = { ball: setup.ballX, hash_left: NFL_FIELD.hashLeft, hash_right: NFL_FIELD.hashRight, numbers_left: NFL_FIELD.numbersLeft, numbers_right: NFL_FIELD.numbersRight, sideline_left: 0, sideline_right: NFL_FIELD.width };
  if (!(a.anchor in x0)) throw new Error(`겨냥점에 쓸 수 없는 기준: ${a.anchor}`);
  return { x: x0[a.anchor] + a.dx, y: setup.losY + a.dy };
}

/** 앞줄(스냅 때 깊이 3야드 안)에서 좌우로 x에 가장 가까운 수비수의 번호. 없으면 -1. */
export const nearestToAim = (ds: Vec[], x: number): number => ds.reduce((b, d, j) => (d.y <= 3 && (b < 0 || Math.abs(d.x - x) < Math.abs(ds[b].x - x)) ? j : b), -1);

/** 작전 둘을 run.ts의 입력(스크리미지 라인 기준 좌표)으로 바꾼다. blockers는 block 임무를 받은 선수, idle은 다른 임무를 받았거나 임무가 없는 선수(제자리에 서 있는다). */
export function runInputOf(play: Play, defense: Play, opt: RunPlayOptions) {
  const rule = opt.runRule ?? DEFAULT_RUN_RULE, setup = opt.setup, L = setup.losY;
  const carry = play.assignments.find((a) => a.task.kind === "carry");
  if (!carry) throw new Error(`${play.name}: carry 임무를 가진 선수가 없음`);
  if (defense.side !== "defense") throw new Error(`수비 작전이 아님: ${defense.name}`);
  const align = resolveAlignments(play, setup);
  const codes = opponentCodes(play, align, setup), opp = new Map<string, Vec>();
  for (const p of defense.formation.players) if (p.align.anchor === "opponent") {
    const s = codes.get(p.align.opponent!);
    if (!s) throw new Error(`${defense.name}의 ${p.slot}: 상대 공격에 ${p.align.opponent}이(가) 없음`);
    opp.set(p.align.opponent!, align.get(s)!);
  }
  const dAlign = resolveAlignments(defense, setup, undefined, opp);
  const lim = (position: string) => { const g = POSITION_GROUP[position]; if (!g || !opt.limits[g]) throw new Error(`운동 파라미터가 없는 포지션: ${position}`); return opt.limits[g]; };
  const rel = (p: Vec): Vec => ({ x: p.x, y: p.y - L });
  // 그린 자리(역할, 겨냥점, 샷건인가를 정한다)와 실제로 선 자리(움직임과 배정이 시작한다)를 나눈다 (N31)
  const jit = opt.snapSpread && opt.seed !== undefined ? snapJitter(opt.snapSpread, opt.seed) : undefined;
  const stand = (al: Map<string, Vec>, p: Play): Map<string, Vec> => (jit ? new Map(p.formation.players.map((q) => { const a = al.get(q.slot)!, d = jit(); return [q.slot, { x: a.x + d.x, y: a.y + d.y }]; })) : al);
  const oStand = stand(align, play), dStand = stand(dAlign, defense);
  const cp = play.formation.players.find((p) => p.slot === carry.slot)!, cl = lim(cp.position);
  // 핸드오프까지: 공을 받으러 가는 길 (handoff.ts. handoffAccel을 주면 예전의 스크립트)
  const aim = rel(resolvePoint((carry.task as CarryTask).aimPoint, align, setup)), start = rel(oStand.get(cp.slot)!);
  // 쿼터백이 센터 밑에 있는가: 쿼터백이 없는 작전은 볼캐리어의 깊이로 본다 (N21까지의 가르는 선)
  const qb = play.formation.players.find((p) => p.position === "QB" && p.slot !== cp.slot), shotgun = qb ? rel(align.get(qb.slot)!).y < -DEFAULT_HANDOFF.qbUnderCenter : start.y > -6;
  const script = opt.handoffAccel !== undefined ? legacyHandoffScript(start, aim, cl, rule, opt.handoffAccel) : opt.handoff === "n21" ? handoffScriptN21(start, aim, setup.ballX) : handoffScript(start, aim, setup.ballX, { shotgun, lim: cl, spread: opt.handoffSpread ?? DEFAULT_HANDOFF_SPREAD, seed: opt.seed });
  // block 임무를 받은 선수만 막는다. 다른 임무를 받았거나 임무가 없는 선수는 제자리에 서 있는다
  const roles = blockRoles(play, align, setup, opt.schemeBlocking ?? true), blockers = play.formation.players.filter((p) => roles.has(p.slot)), idle = play.formation.players.filter((p) => p.slot !== cp.slot && !roles.has(p.slot));
  const input: RunInput = { carrierScript: script, carrierLim: cl,
    blockers: blockers.map((p) => ({ pos: rel(oStand.get(p.slot)!), lim: lim(p.position), role: roles.get(p.slot) })), schemeRule: opt.schemeRule,
    defenders: defense.formation.players.map((p) => ({ pos: rel(dStand.get(p.slot)!), lim: lim(p.position), cls: defClass(p.position) })),
    ...(opt.leaveAim ? { leave: nearestToAim(defense.formation.players.map((p) => rel(dStand.get(p.slot)!)), aim.x) } : {}),
    xMin: 0, xMax: NFL_FIELD.width, lane: { dir: playDirOf(start, aim, setup.ballX), ballX: setup.ballX, cutback: (carry.task as CarryTask).allowCutback ?? true, seed: opt.seed }, carrierPolicy: opt.carrierPolicy, ...(opt.noAim || opt.handoffAccel !== undefined ? {} : { aim }) }; // 예전 스크립트(handoffAccel)는 겨냥점을 모르는 볼캐리어와 함께 쓴다: 그때의 숫자가 같은 명령으로 다시 나오게
  return { input, carrier: cp, blockers, idle, idlePos: idle.map((p) => rel(oStand.get(p.slot)!)) };
}

/** carry 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 태클까지 실행한다. seed가 없으면 결정론적이다. */
export function simulateRunPlay(play: Play, defense: Play, opt: RunPlayOptions): RunPlayResult {
  const rule = opt.runRule ?? DEFAULT_RUN_RULE, setup = opt.setup, L = setup.losY, abs = (p: Vec): Vec => ({ x: p.x, y: p.y + L });
  const { input, carrier: cp, blockers, idle, idlePos } = runInputOf(play, defense, opt);
  const out = simulateRun(input, rule, opt.duration, opt.seed === undefined ? undefined : rng(opt.seed));
  const frames = (path: Vec[]): Frame[] => path.map((p, i) => ({ t: +(i * 0.1).toFixed(1), pos: abs(p), speed: i === 0 ? 0 : Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) / 0.1 }));
  const n = out.carrier.length;
  const players: PlayerTrace[] = [{ slot: cp.slot, position: cp.position, label: "carry", frames: frames(out.carrier) },
    ...blockers.map((p, i) => ({ slot: p.slot, position: p.position, frames: frames(out.blockers[i]) })),
    ...idle.map((p, i) => ({ slot: p.slot, position: p.position, frames: frames(Array.from({ length: n }, () => idlePos[i])) }))];
  return { setup, dt: 0.1, players, defenders: defense.formation.players.map((p, i) => ({ slot: p.slot, position: p.position, frames: frames(out.defenders[i]) })),
    carrier: cp.slot, handoffTime: (input.carrierScript.length - 1) * 0.1, gain: out.gain, endTime: out.endTime, ended: out.ended, contactTime: out.contactTime, contactGain: out.contactY };
}
