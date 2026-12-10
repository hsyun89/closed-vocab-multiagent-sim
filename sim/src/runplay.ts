// 런 플레이를 수비와 함께 실행한다: 핸드오프까지는 볼캐리어가 겨냥점으로 달리고, 그 뒤는 run.ts의 규칙으로 움직인다.
import type { AnchoredPoint, CarryTask, FieldSetup, Play, Vec } from "./types.ts";
import { NFL_FIELD, resolveAlignments } from "./field.ts";
import { opponentCodes } from "./defense.ts";
import { POSITION_GROUP, type Frame, type PlayerTrace, type SimOptions, type SimResult } from "./sim.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { DEFAULT_RUN_RULE, simulateRun, type DefClass, type RunOutcome, type RunRule } from "./run.ts";
import { rng } from "./protection.ts";

export const defClass = (position: string): DefClass => { const g = POSITION_GROUP[position]; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
/** 스냅에서 핸드오프까지의 시간. 실제 핸드오프 런 3,859개의 중앙값이다 (params/run_play_stats.json). */
export const HANDOFF_TIME = 1.3;

export interface RunPlayOptions extends SimOptions { runRule?: RunRule; seed?: number }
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

/** carry 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 태클까지 실행한다. seed가 없으면 결정론적이다. */
export function simulateRunPlay(play: Play, defense: Play, opt: RunPlayOptions): RunPlayResult {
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
  const rel = (p: Vec): Vec => ({ x: p.x, y: p.y - L }), abs = (p: Vec): Vec => ({ x: p.x, y: p.y + L });
  const cp = play.formation.players.find((p) => p.slot === carry.slot)!, cl = lim(cp.position);
  // 핸드오프까지: 겨냥점을 향해 달린다
  const aim = rel(resolvePoint((carry.task as CarryTask).aimPoint, align, setup));
  let pos = rel(align.get(cp.slot)!), vel = { x: 0, y: 0 };
  const script = [{ ...pos }];
  for (let k = 0; k < Math.round(HANDOFF_TIME / 0.1); k++) {
    for (let j = 0; j < 5; j++) {
      const dx = aim.x - pos.x, dy = aim.y - pos.y, d = Math.hypot(dx, dy) || 1e-9, sp = cl.vMax * rule.carrierSpeed;
      ({ pos, vel } = stepTowardVelocity(pos, vel, { x: (dx / d) * sp, y: (dy / d) * sp }, cl, 0.35, 0.02)); // 0.35: 실제 핸드오프 때의 속도(4.5 yd/s)와 이동 거리(2.4야드)에 맞춘 값
    }
    script.push({ ...pos });
  }
  const blockers = play.formation.players.filter((p) => p.slot !== cp.slot && p.position !== "QB");
  const out = simulateRun({ carrierScript: script, carrierLim: cl,
    blockers: blockers.map((p) => ({ pos: rel(align.get(p.slot)!), lim: lim(p.position) })),
    defenders: defense.formation.players.map((p) => ({ pos: rel(dAlign.get(p.slot)!), lim: lim(p.position), cls: defClass(p.position) })),
    xMin: 0, xMax: NFL_FIELD.width }, rule, opt.duration, opt.seed === undefined ? undefined : rng(opt.seed));
  const frames = (path: Vec[]): Frame[] => path.map((p, i) => ({ t: +(i * 0.1).toFixed(1), pos: abs(p), speed: i === 0 ? 0 : Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y) / 0.1 }));
  const n = out.carrier.length;
  const players: PlayerTrace[] = [{ slot: cp.slot, position: cp.position, label: "carry", frames: frames(out.carrier) },
    ...blockers.map((p, i) => ({ slot: p.slot, position: p.position, frames: frames(out.blockers[i]) })),
    ...play.formation.players.filter((p) => p.position === "QB").map((p) => ({ slot: p.slot, position: p.position, frames: frames(Array.from({ length: n }, () => rel(align.get(p.slot)!))) }))];
  return { setup, dt: 0.1, players, defenders: defense.formation.players.map((p, i) => ({ slot: p.slot, position: p.position, frames: frames(out.defenders[i]) })),
    carrier: cp.slot, handoffTime: HANDOFF_TIME, gain: out.gain, endTime: out.endTime, ended: out.ended, contactTime: out.contactTime, contactGain: out.contactY };
}
