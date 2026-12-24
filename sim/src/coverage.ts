// 대인 수비(L1): 수비수 한 명이 맡은 리시버를 따라간다. 결정론적이다.
// 값은 coverage_fit.ts가 실제 리시버-코너백 쌍에 맞춘 것이고 params/man_coverage.json과 같아야 한다.
import type { Vec } from "./types.ts";
import { hyp, type MotionLimits } from "./kinematics.ts";

export interface ManRule {
  perceptionDelay: number; // 리시버의 움직임을 이만큼 늦게 본다(초). 그 사이는 직선으로 이어 간다고 예상한다
  gain: number;            // 목표 위치와의 차이를 속도로 바꾸는 비율(1/초)
  backpedalSpeed: number;  // 쿠션을 지키며 물러날 때의 속도 상한(yd/s)
  breakCushion: number;    // 리시버와의 깊이 차이가 이보다 작아지면 돌아서서 뛴다(야드)
  trailDepth: number;      // 돌아선 뒤 리시버보다 이만큼 깊은 곳을 노린다(야드). 음수면 뒤를 쫓는다
  accelScale: number;      // 가속 한계 중 쓰는 비율
}

export const DEFAULT_MAN_RULE: ManRule = { perceptionDelay: 0.15, gain: 0.25, backpedalSpeed: 2, breakCushion: 4.75, trailDepth: 0.5, accelScale: 1 };

export interface DefenderState { pos: Vec; vel: Vec; trailing: boolean; leverage: number }
/** 리시버의 관측값. pos와 vel은 perceptionDelay 전의 값이어야 한다. */
export interface Observed { pos: Vec; vel: Vec }

export function initDefender(pos: Vec, receiver: Vec): DefenderState {
  return { pos: { ...pos }, vel: { x: 0, y: 0 }, trailing: false, leverage: pos.x - receiver.x };
}

/** 진단용 (N31): 켜면 방향을 고칠 때 바라는 속도의 옆 몫을 지금 낼 수 있는 빠르기에 맞춰 줄인다. 끄면(기본) 바라는 속도가 지금보다 k배 크면 한 걸음에 방향의 어긋남을 k배로 고쳐 지나친다 (N20, N22에서 찾은 것). */
export const STEER = { noOvershoot: false };
/** 원하는 속도 want를 향해 운동 한계 안에서 dt만큼 움직인다. */
export function stepTowardVelocity(pos: Vec, vel: Vec, want: Vec, lim: MotionLimits, accelScale: number, dt: number): { pos: Vec; vel: Vec } {
  const speed = hyp(vel.x, vel.y);
  const aFwd = Math.max(0, lim.a0 * accelScale * (1 - speed / lim.v0));
  let ax: number, ay: number;
  if (speed < 0.5) {
    // 거의 멈춘 상태: 어느 방향으로든 바로 출발할 수 있다
    const dx = (want.x - vel.x) / dt, dy = (want.y - vel.y) / dt, a = hyp(dx, dy), cap = lim.a0 * accelScale;
    const k = a > cap ? cap / a : 1;
    ax = dx * k; ay = dy * k;
  } else {
    const h = { x: vel.x / speed, y: vel.y / speed };
    const dvx = (want.x - vel.x) / dt, dvy = (want.y - vel.y) / dt;
    const at = Math.min(Math.max(dvx * h.x + dvy * h.y, -lim.dMax), aFwd);
    let anx = dvx - (dvx * h.x + dvy * h.y) * h.x, any = dvy - (dvx * h.x + dvy * h.y) * h.y;
    if (STEER.noOvershoot) { const w = hyp(want.x, want.y), s1 = Math.max(0, speed + at * dt); if (w > s1) { // 옆 속도의 목표를 |want| sinθ에서 s1 sinθ로
      const k = s1 / w; anx *= k; any *= k; } }
    const an = hyp(anx, any);
    if (an > lim.aLat) { anx *= lim.aLat / an; any *= lim.aLat / an; }
    ax = at * h.x + anx; ay = at * h.y + any;
  }
  let v = { x: vel.x + ax * dt, y: vel.y + ay * dt };
  const s = hyp(v.x, v.y);
  if (s > lim.vMax) v = { x: (v.x * lim.vMax) / s, y: (v.y * lim.vMax) / s };
  return { pos: { x: pos.x + v.x * dt, y: pos.y + v.y * dt }, vel: v };
}

/**
 * 대인 수비수를 dt만큼 움직인다.
 * 1) 쿠션 단계: 좌우는 리시버를 따라가고, 깊이는 리시버가 다가오는 만큼만 backpedalSpeed 이하로 물러난다.
 * 2) 리시버가 breakCushion 안으로 들어오면 돌아서서 리시버의 예상 위치(조금 깊은 쪽)를 쫓는다.
 */
export function stepManDefender(d: DefenderState, seen: Observed, lim: MotionLimits, rule: ManRule, dt: number): DefenderState {
  const T = rule.perceptionDelay;
  const pred = { x: seen.pos.x + seen.vel.x * T, y: seen.pos.y + seen.vel.y * T };
  const trailing = d.trailing || d.pos.y - pred.y <= rule.breakCushion;
  let want: Vec, cap: number;
  if (!trailing) {
    want = { x: seen.vel.x + rule.gain * (pred.x + d.leverage - d.pos.x), y: Math.min(rule.backpedalSpeed, Math.max(0, seen.vel.y)) };
    cap = rule.backpedalSpeed;
  } else {
    want = { x: seen.vel.x + rule.gain * (pred.x - d.pos.x), y: seen.vel.y + rule.gain * (pred.y + rule.trailDepth - d.pos.y) };
    cap = lim.vMax;
  }
  const w = hyp(want.x, want.y);
  if (w > cap) want = { x: (want.x * cap) / w, y: (want.y * cap) / w };
  const next = stepTowardVelocity(d.pos, d.vel, want, lim, rule.accelScale, dt);
  return { ...next, trailing, leverage: d.leverage };
}

/** 리시버의 궤적(0.1초 간격)이 주어졌을 때 대인 수비수의 궤적을 같은 간격으로 만든다. */
export function coverReceiver(receiver: Vec[], start: Vec, lim: MotionLimits, rule: ManRule = DEFAULT_MAN_RULE, dt = 0.02): Vec[] {
  const sub = Math.round(0.1 / dt);
  const at = (t: number): Observed => {
    const u = Math.min(Math.max(t / 0.1, 0), receiver.length - 1), i = Math.min(Math.floor(u), receiver.length - 2), f = u - i;
    const a = receiver[i], b = receiver[i + 1];
    // 속도는 지난 0.1초의 이동으로 잰다 (미래 위치를 쓰지 않는다)
    const p = receiver[Math.max(0, i - 1)], vel = t <= 0 || i === 0 ? { x: 0, y: 0 } : { x: (a.x - p.x) / 0.1, y: (a.y - p.y) / 0.1 };
    return { pos: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, vel };
  };
  let d = initDefender(start, receiver[0]);
  const out: Vec[] = [{ ...d.pos }];
  for (let k = 1; k < receiver.length; k++) {
    for (let j = 0; j < sub; j++) d = stepManDefender(d, at((k - 1) * 0.1 + j * dt - rule.perceptionDelay), lim, rule, dt);
    out.push({ ...d.pos });
  }
  return out;
}
