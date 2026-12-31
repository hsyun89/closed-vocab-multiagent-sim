import type { Vec } from "./types.ts";
import type { CompiledRoute } from "./route.ts";

/** 포지션 그룹의 운동 한계. 단위는 yd, yd/s, yd/s^2. params/l0_kinematics.json에서 온다. */
export interface MotionLimits {
  vMax: number;   // 속도 상한
  a0: number;     // 정지 상태의 가속 한계
  v0: number;     // 가속 한계 직선 a0*(1 - s/v0)의 속도 절편
  dMax: number;   // 감속 한계 (양수)
  aLat: number;   // 횡가속 한계
}

/** 실행 방식. 한계 안에서 얼마나 쓰는가. */
export interface Effort {
  reactionDelay: number;   // 스냅 뒤 움직이기 시작할 때까지의 시간(초)
  accelScale: number;      // a0에 곱하는 값
  cruiseSpeed: number;     // 루트에서 내는 속도 상한 (vMax 이하)
  cornerTolerance: number; // 꺾는 지점에서 그린 선을 벗어나도 되는 거리(야드)
  stopTime?: number;       // 꺾은 뒤 멈추는 루트에서 속도를 줄이는 데 쓰는 시간(초). 없으면 감속 한계의 0.9배로 선다 (N79)
}

export interface MoverState { pos: Vec; vel: Vec; progress: number; stopping?: boolean }

/** 두 변의 빗변. Math.hypot과 비트까지 같은 값을 내고 여덟 배쯤 빠르다 (유한한 수에서. test/sim.test.ts가 견준다). */
export const hyp = (x: number, y: number): number => { const a = Math.abs(x), b = Math.abs(y), m = a > b ? a : b; if (m === 0) return 0; const p = a / m, q = b / m; return Math.sqrt(p * p + q * q) * m; };
const len = (v: Vec) => hyp(v.x, v.y);

/** 이 속도 아래에서는 진행 방향을 바로 바꿀 수 있다고 본다 (발을 딛는 순간). */
const PLANT_SPEED = 0.5;

/** 꺾은선 위의 진행 거리와 좌표를 서로 바꾸는 도우미 */
export class Path {
  readonly points: Vec[];
  readonly cum: number[];
  constructor(points: Vec[]) {
    this.points = points;
    this.cum = [0];
    for (let i = 1; i < points.length; i++) this.cum.push(this.cum[i - 1] + len({ x: points[i].x - points[i - 1].x, y: points[i].y - points[i - 1].y }));
  }
  get length() { return this.cum[this.cum.length - 1]; }
  at(s: number): Vec {
    const c = Math.min(Math.max(s, 0), this.length);
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < c) i++;
    const seg = this.cum[i] - this.cum[i - 1];
    const t = seg > 1e-9 ? (c - this.cum[i - 1]) / seg : 0;
    const a = this.points[i - 1], b = this.points[i];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  /** fromS 이후 구간에서 p에 가장 가까운 지점의 진행 거리 (뒤로 가지 않는다) */
  project(p: Vec, fromS: number, window = 4): number {
    let best = fromS, bestD = Infinity;
    for (let i = 1; i < this.points.length; i++) {
      if (this.cum[i] < fromS || this.cum[i - 1] > fromS + window) continue;
      const a = this.points[i - 1], b = this.points[i];
      const seg = this.cum[i] - this.cum[i - 1];
      if (seg < 1e-9) continue;
      let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (seg * seg);
      t = Math.min(Math.max(t, 0), 1);
      const s = Math.min(Math.max(this.cum[i - 1] + t * seg, fromS), fromS + window);
      const q = this.at(s);
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }
  /** i번째 꼭짓점에서 꺾는 각도(라디안) */
  turnAt(i: number): number {
    const a = this.points[i - 1], b = this.points[i], c = this.points[i + 1];
    const v1 = { x: b.x - a.x, y: b.y - a.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    return Math.abs(Math.atan2(v1.x * v2.y - v1.y * v2.x, v1.x * v2.x + v1.y * v2.y));
  }
}

/**
 * 꺾는 지점을 통과할 수 있는 속도.
 * 반지름 r인 호로 돌 때 꼭짓점에서 벗어나는 거리는 r*(1/cos(theta/2) - 1)이다.
 * 허용 거리 tol 안에서 돌 수 있는 가장 큰 호의 반지름으로 v = sqrt(aLat * r)를 구한다.
 */
export function cornerSpeed(theta: number, aLat: number, tol: number): number {
  if (theta < 1e-3) return Infinity;
  const r = tol / (1 / Math.cos(theta / 2) - 1);
  return Math.max(PLANT_SPEED, Math.sqrt(aLat * r)); // 완전히 멈추지는 않고 딛는 속도로 지난다
}

/** 한 선수를 dt만큼 전진시킨다. 경로를 따라가되 운동 한계를 지킨다. */
export function stepAlongPath(state: MoverState, route: CompiledRoute, path: Path, lim: MotionLimits, eff: Effort, dt: number): MoverState {
  const speed = len(state.vel);
  if (state.stopping) {
    // 끝점 앞에서 제동 중: 방향은 그대로 두고 감속 한계로 멈춘다
    const s1 = Math.max(0, speed - lim.dMax * dt);
    if (s1 === 0 || speed < 1e-9) return { ...state, vel: { x: 0, y: 0 } };
    const vel = { x: (state.vel.x / speed) * s1, y: (state.vel.y / speed) * s1 };
    return { ...state, pos: { x: state.pos.x + vel.x * dt, y: state.pos.y + vel.y * dt }, vel };
  }
  const progress = path.project(state.pos, state.progress);
  const dEff = lim.dMax * 0.9; // 감속 여유
  // 꺾은 뒤 멈추는 루트의 마지막 꺾는 지점과 끝점 앞에서만 천천히 준다 (N79). 그 앞의 꺾는 지점은 예전 그대로
  const dStop = eff.stopTime !== undefined && route.stopAtEnd && path.points.length > 2 ? Math.min(dEff, eff.cruiseSpeed / eff.stopTime) : dEff;

  // 앞에 있는 꺾는 지점과 끝점이 허용하는 속도
  let vTarget = Math.min(eff.cruiseSpeed, lim.vMax);
  for (let i = 1; i < path.points.length; i++) {
    const isEnd = i === path.points.length - 1;
    let dist = path.cum[i] - progress;
    if (dist < -0.25) continue;
    // 마지막 구간에서는 끝점까지의 실제 거리를 쓴다 (경로에서 벗어나 있어도 끝점에서 멈추도록)
    if (isEnd && progress >= path.cum[i - 1]) dist = Math.hypot(path.points[i].x - state.pos.x, path.points[i].y - state.pos.y);
    const vc = isEnd ? (route.stopAtEnd ? 0 : Infinity) : cornerSpeed(path.turnAt(i), lim.aLat, eff.cornerTolerance);
    if (vc === Infinity) continue;
    vTarget = Math.min(vTarget, Math.sqrt(vc * vc + 2 * (i >= path.points.length - 2 ? dStop : dEff) * Math.max(0, dist)));
  }

  // 조금 앞의 경로 지점을 향한다
  const lookDist = Math.max(0.5, 0.12 * speed + 0.3);
  const look = path.at(progress + lookDist);
  let to = { x: look.x - state.pos.x, y: look.y - state.pos.y };
  const toLen = len(to);
  if (toLen < 1e-6) return { pos: state.pos, vel: { x: 0, y: 0 }, progress };
  to = { x: to.x / toLen, y: to.y / toLen };
  // 멈추는 루트: 남은 거리가 제동 거리와 같아지면 제동을 시작한다
  const endPt = path.points[path.points.length - 1];
  const endDist = Math.hypot(endPt.x - state.pos.x, endPt.y - state.pos.y);
  const onLast = progress >= path.cum[path.cum.length - 2];
  if (route.stopAtEnd && onLast && endDist <= (speed * speed) / (2 * lim.dMax) + 0.05)
    return stepAlongPath({ ...state, progress, stopping: true }, route, path, lim, eff, dt);
  // 가야 할 방향이 뒤쪽(90도 초과)이면 발을 딛고 멈춘 뒤 다시 출발한다 (hitch, comeback).
  // 그보다 작은 방향 차이는 꺾는 지점 속도 제한(cornerSpeed)이 이미 처리한다.
  if (speed > PLANT_SPEED && to.x * state.vel.x + to.y * state.vel.y < 0) vTarget = 0;

  // 접선 방향은 속도 오차로, 횡 방향은 진행 방향 오차로 따로 제어한다.
  // (목표 속도 벡터와의 차이를 그대로 쓰면 방향을 틀 때마다 불필요하게 감속한다.)
  const aFwdMax = Math.max(0, lim.a0 * eff.accelScale * (1 - speed / lim.v0));
  let ax: number, ay: number;
  if (speed < PLANT_SPEED) {
    // 거의 멈춘 상태: 진행 방향이 없으므로 목표 방향으로 바로 가속한다
    const a = Math.min(Math.max((vTarget - speed) / dt, -lim.dMax), lim.a0 * eff.accelScale);
    const h = speed > 1e-6 && a < 0 ? { x: state.vel.x / speed, y: state.vel.y / speed } : to;
    ax = a * h.x; ay = a * h.y;
    if (a >= 0) { ax = (to.x * (speed + a * dt) - state.vel.x) / dt; ay = (to.y * (speed + a * dt) - state.vel.y) / dt; }
  } else {
    const h = { x: state.vel.x / speed, y: state.vel.y / speed };
    const at = Math.min(Math.max((vTarget - speed) / dt, -lim.dMax), aFwdMax);
    const dot = to.x * h.x + to.y * h.y;
    let anx = ((to.x - dot * h.x) * speed) / dt, any = ((to.y - dot * h.y) * speed) / dt;
    const an = Math.hypot(anx, any);
    if (an > lim.aLat) { anx *= lim.aLat / an; any *= lim.aLat / an; }
    ax = at * h.x + anx; ay = at * h.y + any;
  }
  let vel = { x: state.vel.x + ax * dt, y: state.vel.y + ay * dt };
  const s2 = len(vel);
  if (s2 > lim.vMax) vel = { x: (vel.x * lim.vMax) / s2, y: (vel.y * lim.vMax) / s2 };
  return { pos: { x: state.pos.x + vel.x * dt, y: state.pos.y + vel.y * dt }, vel, progress };
}
