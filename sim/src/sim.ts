import { readFileSync } from "node:fs";
import type { FieldSetup, Play, RouteTask, Vec } from "./types.ts";
import { resolveAlignments } from "./field.ts";
import { compileRoute, type CompiledRoute } from "./route.ts";
import { DEFAULT_RULE, effortFor, type TempoRule } from "./tempo.ts";
import { Path, stepAlongPath, type Effort, type MotionLimits, type MoverState } from "./kinematics.ts";

// 데이터에 없는 포지션(QB, RB, FB)은 가까운 그룹의 값을 빌려 쓴다. 가정이며 보정된 값이 아니다.
export const POSITION_GROUP: Record<string, string> = {
  WR: "WR", TE: "TE", C: "OL", G: "OL", T: "OL", QB: "TE", RB: "S", FB: "LB",
  DT: "DL", NT: "DL", DE: "EDGE", OLB: "LB", ILB: "LB", MLB: "LB", CB: "CB", FS: "S", SS: "S",
};

export function loadLimits(file: string): Record<string, MotionLimits> {
  const raw = JSON.parse(readFileSync(file, "utf8")).groups;
  const out: Record<string, MotionLimits> = {};
  for (const [g, v] of Object.entries<any>(raw)) {
    out[g] = {
      vMax: v.play_max_speed.p99_9,
      a0: v.accel_envelope.a0,
      v0: v.accel_envelope.v0,
      dMax: Math.max(...Object.values<number>(v.decel_p1_by_speed).map((d) => -d)),
      aLat: v.lateral_accel_p99,
    };
  }
  return out;
}

export interface Frame { t: number; pos: Vec; speed: number }
export interface PlayerTrace { slot: string; position: string; label?: string; route?: CompiledRoute; frames: Frame[] }
export interface SimResult { setup: FieldSetup; dt: number; players: PlayerTrace[] }

/** effort를 주면 모든 루트에 그 값을 쓴다(보정용). 없으면 템포 규칙으로 루트마다 정한다. */
export interface SimOptions { setup: FieldSetup; duration: number; effort?: Effort; rule?: TempoRule; limits: Record<string, MotionLimits>; dt?: number; recordEvery?: number }

/** 작전을 스냅부터 duration초까지 실행한다. 결정론적이다(난수 없음). 지금은 루트 임무만 움직인다. */
export function simulate(play: Play, opt: SimOptions): SimResult {
  const dt = opt.dt ?? 0.02, every = opt.recordEvery ?? 5;
  const align = resolveAlignments(play, opt.setup);
  const tasks = new Map(play.assignments.map((a) => [a.slot, a.task]));
  const movers = play.formation.players.map((p) => {
    const start = align.get(p.slot)!;
    const task = tasks.get(p.slot);
    const group = POSITION_GROUP[p.position];
    if (!group || !opt.limits[group]) throw new Error(`운동 파라미터가 없는 포지션: ${p.position}`);
    const route = task?.kind === "route" ? compileRoute(task as RouteTask, start, opt.setup, undefined, opt.rule?.settleLength ?? undefined) : undefined;
    const rt = task?.kind === "route" ? (task as RouteTask) : undefined;
    const effort = opt.effort ?? (route ? effortFor(route, opt.rule ?? DEFAULT_RULE, { tempo: rt?.tempo, delay: rt?.delay }) : undefined);
    return {
      effort, slot: p.slot, position: p.position, label: task?.kind === "route" ? (task as RouteTask).label : undefined,
      route, path: route ? new Path(route.points) : undefined, lim: opt.limits[group],
      state: { pos: { ...start }, vel: { x: 0, y: 0 }, progress: 0 } as MoverState,
      frames: [] as Frame[],
    };
  });
  const steps = Math.round(opt.duration / dt);
  for (let k = 0; k <= steps; k++) {
    const t = k * dt;
    for (const m of movers) {
      if (k % every === 0) m.frames.push({ t: +t.toFixed(3), pos: { ...m.state.pos }, speed: Math.hypot(m.state.vel.x, m.state.vel.y) });
      if (m.route && m.path && m.effort && t >= m.effort.reactionDelay - 1e-9) m.state = stepAlongPath(m.state, m.route, m.path, m.lim, m.effort, dt);
    }
  }
  return { setup: opt.setup, dt: dt * every, players: movers.map(({ slot, position, label, route, frames }) => ({ slot, position, label, route, frames })) };
}

/** 템포 규칙 이전의 고정 실행 방식. calibrate.ts가 GO 루트 중앙값 경로에 맞춘 값이며 비교 기준으로만 남긴다. */
export const DEFAULT_EFFORT: Effort = { reactionDelay: 0.05, accelScale: 0.55, cruiseSpeed: 7.25, cornerTolerance: 0.6 };

/** 꺾은선 하나를 한 선수가 따라 뛴다. 재현 검증과 사용자 정의 루트에 쓴다. */
export function followPath(route: CompiledRoute, lim: MotionLimits, effort: Effort, duration: number, dt = 0.02, recordEvery = 5): Frame[] {
  const path = new Path(route.points);
  let state: MoverState = { pos: { ...route.points[0] }, vel: { x: 0, y: 0 }, progress: 0 };
  const frames: Frame[] = [];
  const steps = Math.round(duration / dt);
  for (let k = 0; k <= steps; k++) {
    const t = k * dt;
    if (k % recordEvery === 0) frames.push({ t: +t.toFixed(3), pos: { ...state.pos }, speed: Math.hypot(state.vel.x, state.vel.y) });
    if (t >= effort.reactionDelay - 1e-9) state = stepAlongPath(state, route, path, lim, effort, dt);
  }
  return frames;
}
