// 런 플레이(L1/L2): 볼캐리어의 진로 선택, 런 블로킹, 수비수의 추격, 태클.
// 값은 run_fit.ts가 실제 핸드오프 런(2017 시즌)에 맞춘 것이고 params/run_play.json과 같아야 한다.
import type { Vec } from "../../sim/src/types.ts";
import type { MotionLimits } from "../../sim/src/kinematics.ts";
import { stepTowardVelocity } from "../../sim/src/coverage.ts";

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
  blockCarry: number;    // 붙어 있는 수비수가 블로커의 움직임에 끌려가는 정도 (0이면 제자리, 1이면 블로커와 같은 속도)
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
  contact: 0.9, engagedSpeed: 0, shedRate: 0.15, blockCarry: 1, standoff: 1, blockGain: 2,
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
export function stepRunDefender(d: RunDefender, t: number, carrier: Mover, blockers: Vec[], rule: RunRule, dt: number, blockerVel?: Vec[]): void {
  let near = Infinity, nb = -1;
  blockers.forEach((b, i) => { const s = dist(b, d.pos); if (s < near) { near = s; nb = i; } });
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
  // 붙어 있는 수비수는 블로커가 가는 쪽으로 밀린다
  if (d.engaged && blockerVel && rule.blockCarry > 0 && nb >= 0) d.pos = { x: d.pos.x + blockerVel[nb].x * rule.blockCarry * dt, y: d.pos.y + blockerVel[nb].y * rule.blockCarry * dt };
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

// ---- 스킴 블로킹 ----
// 코치의 작전은 라인맨에게 "누구를"이 아니라 "어떤 스킴으로, 어느 쪽으로"를 준다. 누구를 막는지는 수비의 정렬을 보고 규칙으로 정한다.
//  zone: 모두 플레이 쪽으로 흐르며, 자기 앞에서 플레이 쪽 틈에 있는 수비수를 막는다. 앞이 비면 2단계(라인배커)로 오른다.
//  gap:  플레이 쪽 라인맨과 센터는 안쪽(백사이드) 수비수를 내려 막고, 백사이드 가드는 뒤로 돌아(풀) 플레이 쪽 끝에서 처음 만나는 수비수를 막는다.
//  man:  가장 가까운 수비수를 막는다 (스킴이 없을 때의 규칙).
export interface BlockRole { scheme: "man" | "zone" | "gap"; dir: number; wide?: boolean; slot?: number; pull?: boolean; noFront?: boolean } // noFront: 수비 라인은 맡지 않는다 (와이드 리시버) // dir: 플레이 방향(오른쪽 +1). slot: 0 백사이드 태클 … 4 플레이사이드 태클
export interface SchemeRule {
  zoneFlow: { narrow: number; wide: number }; // 존에서 플레이 쪽으로 흐르는 속도(yd/s)
  zoneStep: number;      // 흐르기 시작할 때까지(초)
  zoneTrack: number;     // 자기 길(0이면 맡은 수비수만 따라가고 1이면 자기 길만 간다)
  zoneClimb: number;     // 맡은 수비수가 없을 때 올라가는 속도(yd/s)
  zoneBack: number;      // 자기보다 백사이드로 이만큼까지의 수비수는 자기 몫(야드)
  zoneFront: number;     // 자기보다 플레이 쪽으로 이만큼까지의 수비수는 자기 몫(야드)
  lineDepth: number;     // 스크리미지 라인에서 이 깊이까지를 1단계(라인 위)로 본다(야드)
  downWin: number;       // 갭: 내려 막을 수비수를 찾는 폭, 자기보다 백사이드로(야드)
  pullDepth: number;     // 풀: 뒤로 물러나는 깊이(야드)
  pullPast: number;      // 풀: 플레이사이드 태클의 자리에서 이만큼 더 간 곳에서 올라간다(야드)
  pullSpeed: number;     // 풀: 달리는 속도 (최고 속도에 곱하는 값)
  pullMeet: number;      // 풀: 가는 길에 이 거리 안으로 들어온, 아무도 맡지 않은 수비수를 막는다(야드)
  hingeFlow: number;     // 갭: 백사이드 태클이 맡을 수비수가 없을 때 안쪽으로 닫는 속도(yd/s)
}
// 값은 scheme_fit.ts가 실제 런(2017 시즌, 라인맨 5명)의 절반에 맞춘 것이고 params/run_scheme.json과 같아야 한다.
export const DEFAULT_SCHEME_RULE: SchemeRule = {
  zoneFlow: { narrow: 2, wide: 4 }, zoneStep: 0, zoneTrack: 0.3, zoneClimb: 1.5, zoneBack: 0, zoneFront: 2, lineDepth: 3,
  downWin: 0.5, pullDepth: 0.25, pullPast: 5, pullSpeed: 0.5, pullMeet: 2.5, hingeFlow: 0.5,
};
export interface BlockState { role: BlockRole; home: Vec; target: number; pullTo?: number; arrived?: boolean }

/**
 * 블로커마다 맡을 수비수를 정한다. 스킴이 있는 라인맨이 먼저 규칙대로 고르고, 나머지(man)는 남은 수비수 중 가까운 짝부터 맺는다.
 * 모두 man이면 assignRunBlocks와 같다. 풀하는 선수는 여기서 정하지 않고 가면서 만난다.
 */
export function assignSchemeBlocks(blockers: { pos: Vec; role: BlockRole }[], defenders: { pos: Vec; cls: DefClass }[], sr: SchemeRule = DEFAULT_SCHEME_RULE, maxReach = 12): BlockState[] {
  const st: BlockState[] = blockers.map((b) => ({ role: b.role, home: { ...b.pos }, target: -1 }));
  const taken = new Set<number>();
  const pick = (i: number, ok: (o: number, depth: number, j: number) => boolean) => {
    const b = blockers[i]; let best = -1, bd = Infinity;
    defenders.forEach((d, j) => {
      if (taken.has(j)) return;
      const o = (d.pos.x - b.pos.x) * b.role.dir, depth = d.pos.y - b.pos.y, s = dist(d.pos, b.pos);
      if (ok(o, depth, j) && s < bd) { bd = s; best = j; }
    });
    if (best >= 0) { st[i].target = best; taken.add(best); }
    return best >= 0;
  };
  const line = blockers.map((b, i) => i).filter((i) => blockers[i].role.scheme !== "man").sort((a, b) => (blockers[b].role.slot ?? 0) - (blockers[a].role.slot ?? 0)); // 플레이 쪽부터
  for (const i of line) {
    const r = blockers[i].role;
    if (r.pull) { // 플레이 쪽 맨 끝의 라인맨을 지나서 올라간다
      const edge = Math.max(...line.filter((m) => !blockers[m].role.pull).map((m) => blockers[m].pos.x * r.dir), blockers[i].pos.x * r.dir);
      st[i].pullTo = (edge + sr.pullPast) * r.dir; continue;
    }
    if (r.scheme === "zone") pick(i, (o, depth) => o >= -sr.zoneBack && o <= sr.zoneFront && depth <= sr.lineDepth);
    else if (r.slot === 0) pick(i, (o, depth) => o >= -2.5 && o <= 2.5 && depth <= sr.lineDepth); // 백사이드 태클: 자기 앞과 양옆
    else if (DBG.gapTackleReach !== undefined && r.slot === 4 && pick(i, (o, depth) => o >= -sr.downWin && o <= DBG.gapTackleReach! && depth <= sr.lineDepth)) { /* 시험용 */ }
    else pick(i, (o, depth) => o >= -sr.downWin && o <= 0.5 && depth <= sr.lineDepth) || pick(i, (o, depth) => o >= -sr.downWin - 1 && o <= 2 && depth <= 7); // 내려 막을 수비수가 없으면 2단계로 오른다
  }
  // 앞이 빈 존 라인맨은 2단계에서 가장 가까운 수비수
  for (const i of line) if (st[i].target < 0 && blockers[i].role.scheme === "zone") pick(i, (o, depth) => o >= -(DBG.zone2Back ?? 1) && o <= sr.zoneFront + 1.5 && depth <= 7);
  const rest = blockers.map((_, i) => i).filter((i) => blockers[i].role.scheme === "man");
  const pairs = rest.flatMap((i) => defenders.map((d, j) => ({ i, j, s: dist(blockers[i].pos, d.pos) }))).filter((p) => p.s <= maxReach && !(blockers[p.i].role.noFront && defenders[p.j].cls === "front")).sort((a, b) => a.s - b.s);
  for (const p of pairs) if (st[p.i].target < 0 && !taken.has(p.j)) { st[p.i].target = p.j; taken.add(p.j); }
  for (const p of pairs) if (st[p.i].target < 0) st[p.i].target = p.j;
  return st;
}

/** spot으로 간다. lead는 spot이 움직이는 속도: 더해 주지 않으면 움직이는 자리를 항상 뒤에서 쫓게 된다. */
const moveTo = (b: Mover, spot: Vec, gain: number, dt: number, cap = 1, lead: Vec = { x: 0, y: 0 }) => {
  let want = { x: lead.x + gain * (spot.x - b.pos.x), y: lead.y + gain * (spot.y - b.pos.y) };
  const w = Math.hypot(want.x, want.y), vm = b.lim.vMax * cap;
  if (w > vm) want = { x: (want.x * vm) / w, y: (want.y * vm) / w };
  const n = stepTowardVelocity(b.pos, b.vel, want, b.lim, 1, dt);
  b.pos = n.pos; b.vel = n.vel;
};

/** 스킴이 있는 블로커 한 명을 dt만큼 움직인다. defenders는 지금 위치, claimed는 다른 블로커가 맡은 수비수. */
export function stepSchemeBlocker(b: Mover, st: BlockState, t: number, defenders: Vec[], claimed: (j: number) => boolean, carrier: Vec, rule: RunRule, sr: SchemeRule, dt: number): void {
  const r = st.role, tgt = st.target >= 0 ? defenders[st.target] : undefined;
  const nearestFree = (ok: (o: number, depth: number) => boolean, reach: number) => {
    let best = -1, bd = reach;
    defenders.forEach((d, j) => { if (claimed(j)) return; const s = dist(d, b.pos); if (s < bd && ok((d.x - b.pos.x) * r.dir, d.y - b.pos.y)) { bd = s; best = j; } });
    return best;
  };
  if (r.scheme === "man" || (tgt && !(r.scheme === "zone"))) {
    if (tgt) stepRunBlocker(b, tgt, carrier, rule, dt);
    return;
  }
  if (r.pull) { // 아직 아무도 만나지 못한 풀러
    const goal = { x: st.pullTo!, y: st.home.y - sr.pullDepth };
    const near = (b.pos.x - st.home.x) * r.dir > 1 ? nearestFree((o, depth) => o > -0.5 && depth > -3, sr.pullMeet) : -1; // 뒤로 뚫고 들어온 수비수도 만나면 막는다
    if (near >= 0) { st.target = near; stepRunBlocker(b, defenders[near], carrier, rule, dt); return; }
    if ((b.pos.x - goal.x) * r.dir >= -0.3) st.arrived = true;
    if (st.arrived) { // 올라가며 가장 가까운, 아무도 맡지 않은 수비수를 찾는다
      const up = nearestFree((_, depth) => depth > -3, 8);
      if (up >= 0) { st.target = up; stepRunBlocker(b, defenders[up], carrier, rule, dt); return; }
      moveTo(b, { x: b.pos.x, y: b.pos.y + 2 }, rule.blockGain, dt, sr.pullSpeed); return;
    }
    moveTo(b, goal, 4, dt, sr.pullSpeed); return;
  }
  if (r.scheme === "zone") {
    const flow = t > sr.zoneStep ? r.dir * (r.wide ? sr.zoneFlow.wide : sr.zoneFlow.narrow) : 0, xf = st.home.x + r.dir * (r.wide ? sr.zoneFlow.wide : sr.zoneFlow.narrow) * Math.max(0, t - sr.zoneStep);
    if (tgt) {
      const ux = carrier.x - tgt.x, uy = carrier.y - tgt.y, u = Math.hypot(ux, uy) || 1e-9;
      moveTo(b, { x: (1 - sr.zoneTrack) * (tgt.x + (ux / u) * rule.standoff) + sr.zoneTrack * xf, y: tgt.y + (uy / u) * rule.standoff }, rule.blockGain, dt, 1, { x: sr.zoneTrack * flow, y: 0 }); return;
    }
    const show = t > sr.zoneStep ? nearestFree((o, depth) => o >= -1 && o <= 3 && depth >= -0.5 && depth <= 3, 3.5) : -1;
    if (show >= 0) { st.target = show; stepRunBlocker(b, defenders[show], carrier, rule, dt); return; }
    moveTo(b, { x: xf, y: st.home.y + sr.zoneClimb * t }, rule.blockGain, dt, 1, { x: flow, y: sr.zoneClimb }); return;
  }
  // 갭에서 맡을 수비수가 없는 라인맨(주로 백사이드 태클): 플레이 쪽으로 닫는다
  moveTo(b, { x: st.home.x + r.dir * sr.hingeFlow * t, y: st.home.y + 0.3 * t }, rule.blockGain, dt);
}

export interface RunInput {
  carrierScript: Vec[];   // 핸드오프까지 볼캐리어가 갈 길 (0.1초 간격, 첫 점이 스냅). 마지막 점 뒤부터 스스로 진로를 고른다
  carrierLim: MotionLimits;
  blockers: { pos: Vec; lim: MotionLimits; role?: BlockRole }[];   // role이 없으면 man (가장 가까운 수비수)
  defenders: { pos: Vec; lim: MotionLimits; cls: DefClass }[];
  xMin?: number; xMax?: number; goalY?: number;
  schemeRule?: SchemeRule;
}
/** 검수용 스위치. 모두 꺼져 있으면 원본과 같은 결과를 낸다. */
export const DBG: { engageAssignedOnly?: boolean; carryAssignedOnly?: boolean; frontDelay?: number; noLeadBeforeHandoff?: boolean; holdUntilHandoff?: Set<number>; zone2Back?: number; gapTackleReach?: number; engageNeedsFront?: boolean } = {};
export interface RunOutcome {
  dbg?: { planStart: number[]; planEnd: number[]; firstContactBy?: number[]; tackledBy?: number[]; engagedTime: number[]; freed: boolean[]; maxDefStep: number[]; carrierAtContact?: Vec; carriedDist: number[]; engagedOtherTime: number[]; towardCarrier: number[]; maxAccel: number[]; engagedTimeAll: number[]; carriedNet: Vec[] };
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
  const sr = inp.schemeRule ?? DEFAULT_SCHEME_RULE;
  const plan = assignSchemeBlocks(bs.map((b, i) => ({ pos: b.pos, role: inp.blockers[i].role ?? { scheme: "man", dir: 1 } })), ds.map((d) => ({ pos: d.pos, cls: d.cls })), sr);
  const dbg = { planStart: plan.map((s) => s.target), planEnd: [] as number[], firstContactBy: undefined as number[] | undefined, tackledBy: undefined as number[] | undefined, engagedTime: ds.map(() => 0), freed: ds.map(() => false), maxDefStep: ds.map(() => 0), carrierAtContact: undefined as Vec | undefined, carriedDist: ds.map(() => 0), engagedOtherTime: ds.map(() => 0), towardCarrier: ds.map(() => 0), maxAccel: ds.map(() => 0), engagedTimeAll: ds.map(() => 0), carriedNet: ds.map(() => ({ x: 0, y: 0 })) };
  const prevV: Vec[] = ds.map(() => ({ x: 0, y: 0 }));
  const out: RunOutcome = { dbg, carrier: [{ ...c.pos }], blockers: bs.map((b) => [{ ...b.pos }]), defenders: ds.map((d) => [{ ...d.pos }]), endTime: duration, gain: 0, ended: "time" };
  let touching = 0, touched = 0;
  const finish = (t: number, how: RunOutcome["ended"]) => { dbg.planEnd = plan.map((s) => s.target); ds.forEach((d, i) => { dbg.engagedTime[i] = d.engagedTime ?? 0; dbg.freed[i] = !!d.free; }); out.endTime = +t.toFixed(2); out.ended = how; out.gain = c.pos.y; return out; };
  for (let k = 1; k <= Math.round(duration / 0.1); k++) {
    for (let j = 0; j < sub; j++) {
      const t = (k - 1) * 0.1 + (j + 1) * dt;
      if (k <= hand) {
        const a = inp.carrierScript[k - 1], b = inp.carrierScript[k], f = (j + 1) / sub, p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        c.vel = { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }; c.pos = p;
      } else stepCarrier(c, ds, rule, dt, inp.xMin, inp.xMax, touching > 0 ? rule.contactDrag : 1);
      const bpos = bs.map((b) => b.pos);
      const bvel = bs.map((b) => b.vel);
      ds.forEach((d, di) => {
        const before = { ...d.pos };
        const mine = DBG.engageAssignedOnly ? bs.map((_, i) => i).filter((i) => plan[i].target === di) : undefined;
        const r2 = DBG.frontDelay !== undefined && d.cls === "front" ? { ...rule, readDelay: { ...rule.readDelay, front: DBG.frontDelay } } : rule;
        if (DBG.holdUntilHandoff?.has(di) && k <= hand) { /* 서 있는다 */ }
        else if (mine) stepRunDefender(d, t, c, mine.map((i) => bpos[i]), r2, dt, mine.map((i) => bvel[i]));
        else if (DBG.carryAssignedOnly) { // 붙는 판정은 원본대로(가장 가까운 블로커), 밀리는 것은 자기를 맡은 블로커일 때만
          let near = Infinity, nb = -1; bpos.forEach((b, i) => { const s2 = dist(b, d.pos); if (s2 < near) { near = s2; nb = i; } });
          const zero = bvel.map((v, i) => (i === nb && plan[i].target !== di ? { x: 0, y: 0 } : v));
          stepRunDefender(d, t, c, bpos, r2, dt, zero);
        } else stepRunDefender(d, t, c, bpos, r2, dt, bvel);
        const step = dist(before, d.pos) / dt; if (step > dbg.maxDefStep[di]) dbg.maxDefStep[di] = step;
        const ve = { x: (d.pos.x - before.x) / dt, y: (d.pos.y - before.y) / dt }, acc = Math.hypot(ve.x - prevV[di].x, ve.y - prevV[di].y) / dt; prevV[di] = ve;
        if (acc > dbg.maxAccel[di]) dbg.maxAccel[di] = acc;
        if (d.engaged) {
          dbg.carriedDist[di] += dist(before, d.pos); dbg.engagedTimeAll[di] += dt; dbg.carriedNet[di].x += d.pos.x - before.x; dbg.carriedNet[di].y += d.pos.y - before.y;
          const g0 = dist(before, c.pos), g1 = dist(d.pos, c.pos); dbg.towardCarrier[di] += g0 - g1; // 볼캐리어와의 거리가 줄어든 만큼 (볼캐리어의 움직임도 들어간다)
          let near = Infinity, nb = -1; bpos.forEach((b, i) => { const s2 = dist(b, before); if (s2 < near) { near = s2; nb = i; } });
          if (nb >= 0 && plan[nb].target !== di) dbg.engagedOtherTime[di] += dt;
        }
      });
      const dpos = ds.map((d) => d.pos);
      bs.forEach((b, i) => stepSchemeBlocker(b, plan[i], t, dpos, (q) => plan.some((s, m) => m !== i && s.target === q), c.pos, rule, sr, dt));
      if (k > hand) {
        touching = ds.filter((d) => !d.engaged && dist(d.pos, c.pos) <= rule.tackleRadius).length;
        if (touching > 0) {
          const who = ds.map((d, i) => i).filter((i) => !ds[i].engaged && dist(ds[i].pos, c.pos) <= rule.tackleRadius);
          if (out.contactTime === undefined) { out.contactTime = +t.toFixed(2); out.contactY = c.pos.y; dbg.firstContactBy = who; dbg.carrierAtContact = { ...c.pos }; (dbg as any).engagedBeforeContact = ds.map((d) => d.engagedTime ?? 0); }
          dbg.tackledBy = who;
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
