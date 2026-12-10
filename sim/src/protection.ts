// 패스 러시와 패스 프로텍션(L1). 러셔는 QB를 향해 가고, 블로커는 맡은 러셔와 QB 사이를 막는다. 결정론적이다.
// 값은 rush_fit.ts가 실제 궤적에 맞춘 것이고 params/pass_rush.json과 같아야 한다.
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity } from "./coverage.ts";

export type RushClass = "edge" | "interior" | "other";
export interface RushRule {
  standoff: number;       // 블로커가 러셔 앞에 서는 거리(야드). 실제 중앙값 0.7~0.9
  contact: number;        // 러셔와 블로커가 이보다 가까우면 붙은 것으로 본다(야드)
  gain: number;           // 블로커가 막을 자리와의 차이를 속도로 바꾸는 비율(1/초)
  rushAccel: number;      // 러셔가 쓰는 가속 비율
  setSpeed: Record<RushClass, number>;     // 블로커가 물러나며 자리를 잡는 동안, 붙은 러셔가 QB 쪽으로 가는 속도(yd/s)
  holdDistance: Record<RushClass, number>; // 러셔가 QB에 이만큼 다가오면 블로커가 버틴다(야드)
  pushSpeed: number;                       // 블로커가 버티는 동안 러셔가 밀고 들어가는 속도(yd/s)
  doubleTeamFactor: number;                // 두 명이 막으면 위 속도에 곱하는 값
  shedRate: Record<RushClass, number>;     // 붙어 있는 1초마다 러셔가 블로커를 벗겨 낼 확률 비율(1/초). 두 명이 막으면 절반으로 본다(가정)
  pressureRadius: number; // 러셔가 QB에 이만큼 다가오면 압박(야드). 실제 통계의 정의와 같다
  sackRadius: number;     // 던지기 전에 이만큼 다가오면 색(야드). 색 비율이 실제(드롭백의 6.5%)와 비슷해지도록 고른 값
}

export const DEFAULT_RUSH_RULE: RushRule = {
  standoff: 0.8, contact: 1.3, gain: 2, rushAccel: 0.9,
  setSpeed: { edge: 2.75, interior: 2, other: 2.75 }, holdDistance: { edge: 4.75, interior: 4.75, other: 4.75 }, pushSpeed: 0.8, doubleTeamFactor: 1,
  shedRate: { edge: 0.08, interior: 0.04, other: 0.08 },
  pressureRadius: 2, sackRadius: 0.9,
};

/** shedAfter: 블로커와 붙어 있은 시간이 이만큼 쌓이면 벗겨 내고 자유로워진다(초). 없으면 끝까지 막힌다. */
export interface Rusher { pos: Vec; vel: Vec; cls: RushClass; lim: MotionLimits; blockers: number[]; engaged?: boolean; shedAfter?: number; engagedTime?: number; free?: boolean }
export interface Blocker { pos: Vec; vel: Vec; lim: MotionLimits }

/** 러셔와 블로커 전원을 dt만큼 움직인다. qb는 지금 QB의 위치다. */
export function stepRush(rushers: Rusher[], blockers: Blocker[], qb: Vec, rule: RushRule, dt: number): void {
  for (const r of rushers) {
    const dx = qb.x - r.pos.x, dy = qb.y - r.pos.y, L = Math.hypot(dx, dy);
    if (L < 0.3) { r.vel = { x: 0, y: 0 }; continue; }
    const u = { x: dx / L, y: dy / L };
    // 붙어 있는 블로커: 가깝고, 러셔보다 QB 쪽에 있는 블로커
    const holding = r.free ? [] : r.blockers.filter((i) => {
      const b = blockers[i], wx = b.pos.x - r.pos.x, wy = b.pos.y - r.pos.y;
      return Math.hypot(wx, wy) <= rule.contact && wx * u.x + wy * u.y > 0;
    });
    r.engaged = holding.length > 0;
    if (r.engaged) {
      r.engagedTime = (r.engagedTime ?? 0) + dt * (holding.length >= 2 ? 0.5 : 1);
      if (r.shedAfter !== undefined && r.engagedTime >= r.shedAfter) { r.free = true; r.engaged = false; }
    }
    if (r.engaged) {
      const v = (L > rule.holdDistance[r.cls] ? rule.setSpeed[r.cls] : rule.pushSpeed) * (holding.length >= 2 ? rule.doubleTeamFactor : 1);
      r.vel = { x: u.x * v, y: u.y * v };
      r.pos = { x: r.pos.x + r.vel.x * dt, y: r.pos.y + r.vel.y * dt };
    } else {
      const next = stepTowardVelocity(r.pos, r.vel, { x: u.x * r.lim.vMax, y: u.y * r.lim.vMax }, r.lim, rule.rushAccel, dt);
      r.pos = next.pos; r.vel = next.vel;
    }
    // 블로커는 러셔와 QB 사이, 러셔 앞 standoff 지점을 지킨다
    // 두 명이면 좌우로 나눠 선다. 지금 더 왼쪽(러셔가 QB를 볼 때)에 있는 블로커가 왼쪽을 맡아야 좌우를 뒤집은 작전이 똑같이 실행된다
    const across = (i: number) => (blockers[i].pos.x - r.pos.x) * -u.y + (blockers[i].pos.y - r.pos.y) * u.x;
    const firstIsLeft = r.blockers.length >= 2 && across(r.blockers[0]) <= across(r.blockers[1]);
    if (!r.free) r.blockers.forEach((i, k) => {
      const b = blockers[i];
      const side = r.blockers.length >= 2 ? ((k === 0) === firstIsLeft ? -0.4 : 0.4) : 0;
      const spot = { x: r.pos.x + u.x * rule.standoff - u.y * side, y: r.pos.y + u.y * rule.standoff + u.x * side };
      let want = { x: r.vel.x + rule.gain * (spot.x - b.pos.x), y: r.vel.y + rule.gain * (spot.y - b.pos.y) };
      const w = Math.hypot(want.x, want.y);
      if (w > b.lim.vMax) want = { x: (want.x * b.lim.vMax) / w, y: (want.y * b.lim.vMax) / w };
      const next = stepTowardVelocity(b.pos, b.vel, want, b.lim, 1, dt);
      b.pos = next.pos; b.vel = next.vel;
    });
  }
}

/** pass_pro_man 배정: 러셔마다 좌우로 가장 가까운 블로커를 붙이고, 남는 블로커는 가장 가까운 러셔를 같이 막는다. */
export function assignBlockers(rushers: Vec[], blockers: Vec[]): number[][] {
  const out: number[][] = rushers.map(() => []);
  const free = new Set(blockers.map((_, i) => i));
  // 안쪽 러셔부터 배정한다 (가운데가 뚫리는 것이 가장 위험하므로)
  const center = blockers.reduce((s, b) => s + b.x, 0) / Math.max(1, blockers.length);
  const order = rushers.map((_, i) => i).sort((a, b) => Math.abs(rushers[a].x - center) - Math.abs(rushers[b].x - center));
  for (const r of order) {
    let best = -1, bd = Infinity;
    for (const i of free) { const d = Math.abs(blockers[i].x - rushers[r].x) + 0.3 * Math.abs(blockers[i].y - rushers[r].y); if (d < bd) { bd = d; best = i; } }
    if (best >= 0) { out[r].push(best); free.delete(best); }
  }
  for (const i of free) {
    let best = -1, bd = Infinity;
    rushers.forEach((p, r) => { const d = Math.hypot(p.x - blockers[i].x, p.y - blockers[i].y); if (d < bd && out[r].length < 2) { bd = d; best = r; } });
    if (best >= 0 && bd < 4) out[best].push(i);
  }
  return out;
}

/** 시드로 정해지는 난수 (mulberry32). 같은 시드는 같은 결과를 낸다. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** 러셔가 블로커를 벗겨 내기까지 붙어 있어야 하는 시간을 뽑는다 (지수 분포). */
export function drawShedAfter(cls: RushClass, rule: RushRule, random: () => number): number {
  const rate = rule.shedRate[cls];
  return rate > 0 ? -Math.log(1 - random()) / rate : Infinity;
}
