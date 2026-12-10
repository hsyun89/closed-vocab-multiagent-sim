// 런 플레이(L1/L2): 볼캐리어의 진로 선택, 런 블로킹, 수비수의 추격, 태클.
// 값은 run_fit.ts가 실제 핸드오프 런(2017 시즌)에 맞춘 것이고 params/run_play.json과 같아야 한다.
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity } from "./coverage.ts";

export type DefClass = "front" | "lb" | "back";
export interface RunRule {
  // 볼캐리어: 후보 방향마다 점수를 매겨 가장 좋은 쪽으로 달린다
  look: number;          // 이만큼 앞의 지점을 놓고 수비수와의 거리를 본다(야드)
  sigma: number;         // 수비수의 위협이 거리에 따라 줄어드는 정도(야드)
  wThreat: number;       // 수비수 위협의 무게 (전진의 무게는 1)
  wInertia: number;      // 지금 달리는 방향을 유지하려는 무게
  wBlocked: number;      // 블로커와 붙어 있는 수비수의 위협에 곱하는 값 (0~1)
  carrierAccel: number;  // 볼캐리어의 가속 한계에 곱하는 값
  carrierSpeed: number;  // 볼캐리어가 내는 속도 (최고 속도에 곱하는 값)
  // 수비수: 읽은 뒤 볼캐리어의 앞길로 달린다. 값은 수비 라인(front), 라인배커(lb), 세컨더리(back)별로 다르다
  readDelay: Record<DefClass, number>;     // 스냅 뒤 움직이기 시작할 때까지(초)
  leadGain: Record<DefClass, number>;      // 볼캐리어의 속도를 얼마나 앞질러 겨냥하는가 (0이면 지금 위치, 1이면 만날 지점)
  pursuitSpeed: Record<DefClass, number>;  // 추격 속도의 상한 (최고 속도에 곱하는 값)
  chaseSpeed: number;    // 볼캐리어가 스크리미지 라인을 넘은 뒤의 추격 속도 (최고 속도에 곱하는 값)
  contact: number;       // 블로커가 이 거리 안에서 앞을 막고 있으면 붙은 것으로 본다(야드)
  engagedSpeed: number;  // 붙어 있는 수비수의 속도 상한(yd/s)
  shedRate: number;      // 붙어 있는 1초마다 블로커를 벗겨 낼 확률 비율(1/초)
  // 블로커: 맡은 수비수와 볼캐리어 사이를 지킨다
  standoff: number;      // 수비수 앞 이만큼에 선다(야드)
  blockGain: number;     // 그 지점과의 차이를 속도로 바꾸는 비율(1/초)
  // 접촉과 태클
  tackleRadius: number;  // 붙어 있지 않은 수비수가 이 안에 들어오면 접촉한 것으로 본다(야드)
  contactDrag: number;   // 접촉 중인 볼캐리어의 속도에 곱하는 값
  tackleRate: number;    // 접촉 중인 수비수 한 명이 1초마다 볼캐리어를 쓰러뜨릴 확률 비율(1/초)
}

export const DEFAULT_RUN_RULE: RunRule = {
  look: 2, sigma: 2.5, wThreat: 2, wInertia: 4.5, wBlocked: 0.4, carrierAccel: 0.2, carrierSpeed: 0.6,
  readDelay: {"front":0.4,"lb":0.5,"back":1.1}, leadGain: {"front":1.6,"lb":1.6,"back":1.6}, pursuitSpeed: {"front":0.5,"lb":0.6,"back":0.4}, chaseSpeed: 0.7,
  contact: 0.9, engagedSpeed: 0, shedRate: 0.15, standoff: 1, blockGain: 2,
  tackleRadius: 1.2, contactDrag: 0.4, tackleRate: 0.7,
};

export interface Mover { pos: Vec; vel: Vec; lim: MotionLimits }
export interface RunDefender extends Mover { cls: DefClass; engaged?: boolean; engagedTime?: number; shedAfter?: number; free?: boolean }
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const TURNS = Array.from({ length: 13 }, (_, i) => ((i - 6) * 10 * Math.PI) / 180); // 지금 달리는 방향 기준 -60도 ~ +60도

/** 볼캐리어가 고를 방향. 지금 달리는 방향에서 좌우 60도 안의 후보마다 "전진 + 방향 유지 - 수비수의 위협"을 매긴다. x는 좌우, y는 공격 방향. */
export function chooseHeading(c: Mover, defenders: RunDefender[], rule: RunRule, xMin = -Infinity, xMax = Infinity): Vec {
  const speed = Math.hypot(c.vel.x, c.vel.y), tau = rule.look / Math.max(speed, 3);
  const h0 = speed > 0.5 ? Math.atan2(c.vel.x, c.vel.y) : 0;
  let best = { x: Math.sin(h0), y: Math.cos(h0) }, bestScore = -Infinity;
  for (const a of TURNS) {
    const dir = { x: Math.sin(h0 + a), y: Math.cos(h0 + a) }, p = { x: c.pos.x + dir.x * rule.look, y: c.pos.y + dir.y * rule.look };
    let score = dir.y + rule.wInertia * Math.cos(a);
    for (const d of defenders) {
      const q = { x: d.pos.x + d.vel.x * tau, y: d.pos.y + d.vel.y * tau };
      score -= rule.wThreat * (d.engaged ? rule.wBlocked : 1) * Math.exp(-dist(p, q) / rule.sigma);
    }
    if (p.x < xMin + 1 || p.x > xMax - 1) score -= 2;
    if (score > bestScore) { bestScore = score; best = dir; }
  }
  return best;
}

export function stepCarrier(c: Mover, defenders: RunDefender[], rule: RunRule, dt: number, xMin?: number, xMax?: number, drag = 1): void {
  const dir = chooseHeading(c, defenders, rule, xMin, xMax), sp = c.lim.vMax * rule.carrierSpeed * drag;
  const next = stepTowardVelocity(c.pos, c.vel, { x: dir.x * sp, y: dir.y * sp }, c.lim, rule.carrierAccel, dt);
  c.pos = next.pos; c.vel = next.vel;
  const s = Math.hypot(c.vel.x, c.vel.y);
  if (drag < 1 && s > sp) c.vel = { x: (c.vel.x * sp) / s, y: (c.vel.y * sp) / s };
}

/** 수비수 한 명을 dt만큼 움직인다. blockers는 공격의 블로커 위치들. 한 번 블로커와 붙으면 벗겨 내거나 블로커가 멀어질 때까지 붙어 있다. */
export function stepRunDefender(d: RunDefender, t: number, carrier: Mover, blockers: Vec[], rule: RunRule, dt: number): void {
  const near = blockers.reduce((m, b) => Math.min(m, dist(b, d.pos)), Infinity);
  d.engaged = !d.free && near < (d.engaged ? 1.5 * rule.contact : rule.contact);
  if (d.engaged) {
    d.engagedTime = (d.engagedTime ?? 0) + dt;
    if (d.shedAfter !== undefined && d.engagedTime >= d.shedAfter) { d.free = true; d.engaged = false; }
  }
  if (t < rule.readDelay[d.cls]) { const n = stepTowardVelocity(d.pos, d.vel, { x: 0, y: 0 }, d.lim, 1, dt); d.pos = n.pos; d.vel = n.vel; return; }
  const gap = dist(d.pos, carrier.pos), T = Math.min(1.5, gap / d.lim.vMax) * rule.leadGain[d.cls];
  const aim = { x: carrier.pos.x + carrier.vel.x * T, y: carrier.pos.y + carrier.vel.y * T };
  const dx = aim.x - d.pos.x, dy = aim.y - d.pos.y, dd = Math.hypot(dx, dy) || 1e-9;
  const cap = d.engaged ? Math.min(rule.engagedSpeed, d.lim.vMax) : d.lim.vMax * (carrier.pos.y > 0 ? Math.max(rule.chaseSpeed, rule.pursuitSpeed[d.cls]) : rule.pursuitSpeed[d.cls]), sp = Math.min(cap, 4 * dd);
  const n = stepTowardVelocity(d.pos, d.vel, { x: (dx / dd) * sp, y: (dy / dd) * sp }, d.lim, 1, dt);
  d.pos = n.pos; d.vel = n.vel;
  const s = Math.hypot(d.vel.x, d.vel.y);
  if (d.engaged && s > cap) d.vel = { x: (d.vel.x * cap) / s, y: (d.vel.y * cap) / s };
}

/** 블로커 한 명을 dt만큼 움직인다: 맡은 수비수와 볼캐리어 사이, 수비수 앞 standoff 지점으로. */
export function stepRunBlocker(b: Mover, target: Vec, carrier: Vec, rule: RunRule, dt: number): void {
  const ux = carrier.x - target.x, uy = carrier.y - target.y, u = Math.hypot(ux, uy) || 1e-9;
  const spot = { x: target.x + (ux / u) * rule.standoff, y: target.y + (uy / u) * rule.standoff };
  let want = { x: rule.blockGain * (spot.x - b.pos.x), y: rule.blockGain * (spot.y - b.pos.y) };
  const w = Math.hypot(want.x, want.y);
  if (w > b.lim.vMax) want = { x: (want.x * b.lim.vMax) / w, y: (want.y * b.lim.vMax) / w };
  const n = stepTowardVelocity(b.pos, b.vel, want, b.lim, 1, dt);
  b.pos = n.pos; b.vel = n.vel;
}

/**
 * 블로커마다 맡을 수비수를 정한다. 가까운 짝부터 맺고, 수비수 한 명에 블로커 한 명이 먼저다. 남는 블로커는 가장 가까운 수비수를 같이 막는다.
 * maxReach보다 먼 수비수는 맡지 않는다 (-1). 돌려주는 값은 블로커별 수비수 번호.
 */
export function assignRunBlocks(blockers: Vec[], defenders: Vec[], maxReach = 12): number[] {
  const pairs = blockers.flatMap((b, i) => defenders.map((d, j) => ({ i, j, s: dist(b, d) }))).filter((p) => p.s <= maxReach).sort((a, b) => a.s - b.s);
  const out = blockers.map(() => -1), taken = new Set<number>();
  for (const p of pairs) if (out[p.i] < 0 && !taken.has(p.j)) { out[p.i] = p.j; taken.add(p.j); }
  for (const p of pairs) if (out[p.i] < 0) out[p.i] = p.j;
  return out;
}

export interface RunInput {
  carrierScript: Vec[];   // 핸드오프까지 볼캐리어가 갈 길 (0.1초 간격, 첫 점이 스냅). 마지막 점 뒤부터 스스로 진로를 고른다
  carrierLim: MotionLimits;
  blockers: { pos: Vec; lim: MotionLimits }[];
  defenders: { pos: Vec; lim: MotionLimits; cls: DefClass }[];
  xMin?: number; xMax?: number; goalY?: number;
}
export interface RunOutcome {
  carrier: Vec[]; blockers: Vec[][]; defenders: Vec[][];   // 0.1초 간격 궤적
  contactTime?: number; contactY?: number;                 // 첫 접촉
  endTime: number; gain: number; ended: "tackle" | "out_of_bounds" | "touchdown" | "time";
}

/** 스냅부터 태클까지 런 플레이를 실행한다. random이 없으면 블로커는 끝까지 버티고, 접촉한 시간이 1/tackleRate초 쌓이면 쓰러진다. */
export function simulateRun(inp: RunInput, rule: RunRule = DEFAULT_RUN_RULE, duration = 10, random?: () => number, dt = 0.02): RunOutcome {
  const sub = Math.round(0.1 / dt), hand = inp.carrierScript.length - 1;
  const c: Mover = { pos: { ...inp.carrierScript[0] }, vel: { x: 0, y: 0 }, lim: inp.carrierLim };
  const bs: Mover[] = inp.blockers.map((b) => ({ pos: { ...b.pos }, vel: { x: 0, y: 0 }, lim: b.lim }));
  const ds: RunDefender[] = inp.defenders.map((d) => ({ pos: { ...d.pos }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls,
    shedAfter: random && rule.shedRate > 0 ? -Math.log(1 - random()) / rule.shedRate : undefined }));
  const plan = assignRunBlocks(bs.map((b) => b.pos), ds.map((d) => d.pos));
  const out: RunOutcome = { carrier: [{ ...c.pos }], blockers: bs.map((b) => [{ ...b.pos }]), defenders: ds.map((d) => [{ ...d.pos }]), endTime: duration, gain: 0, ended: "time" };
  let touching = 0, touched = 0;
  const finish = (t: number, how: RunOutcome["ended"]) => { out.endTime = +t.toFixed(2); out.ended = how; out.gain = c.pos.y; return out; };
  for (let k = 1; k <= Math.round(duration / 0.1); k++) {
    for (let j = 0; j < sub; j++) {
      const t = (k - 1) * 0.1 + (j + 1) * dt;
      if (k <= hand) {
        const a = inp.carrierScript[k - 1], b = inp.carrierScript[k], f = (j + 1) / sub, p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        c.vel = { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }; c.pos = p;
      } else stepCarrier(c, ds, rule, dt, inp.xMin, inp.xMax, touching > 0 ? rule.contactDrag : 1);
      const bpos = bs.map((b) => b.pos);
      for (const d of ds) stepRunDefender(d, t, c, bpos, rule, dt);
      bs.forEach((b, i) => { if (plan[i] >= 0) stepRunBlocker(b, ds[plan[i]].pos, c.pos, rule, dt); });
      if (k > hand) {
        touching = ds.filter((d) => !d.engaged && dist(d.pos, c.pos) <= rule.tackleRadius).length;
        if (touching > 0) {
          if (out.contactTime === undefined) { out.contactTime = +t.toFixed(2); out.contactY = c.pos.y; }
          touched += touching * dt;
          if (random ? random() < 1 - Math.exp(-rule.tackleRate * touching * dt) : touched * rule.tackleRate >= 1) return finish(t, "tackle");
        }
        if (inp.goalY !== undefined && c.pos.y >= inp.goalY) return finish(t, "touchdown");
        if ((inp.xMin !== undefined && c.pos.x <= inp.xMin) || (inp.xMax !== undefined && c.pos.x >= inp.xMax)) return finish(t, "out_of_bounds");
      }
    }
    out.carrier.push({ ...c.pos }); bs.forEach((b, i) => out.blockers[i].push({ ...b.pos })); ds.forEach((d, i) => out.defenders[i].push({ ...d.pos }));
  }
  return finish(duration, "time");
}
