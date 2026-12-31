// 지역 수비(L1): 수비수가 자기 구역의 자리로 내려가면서 구역에 들어온 리시버에 맞춰 움직인다. 결정론적이다.
// 자리(landmark)는 실제 Cover 2, Cover 3에서 스냅 2.5초 뒤 위치의 중앙값이다 (params/zone_coverage_stats.json, 좌우는 평균해서 대칭으로 만들었다).
// 나머지 값은 zone_fit.ts가 실제 궤적에 맞춘 것이고 params/zone_coverage.json과 같아야 한다.
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity, type Observed } from "./coverage.ts";
import type { FakeStep } from "./dropkinds.ts";

/** x는 공 기준 좌우(공격이 볼 때 오른쪽 +), depth는 스크리미지 라인에서 수비 쪽(야드). */
export interface ZoneSpot { x: number; depth: number }
/** top: 깊은 자리의 종류. 여유(halfCushion 등)를 자리마다 따로 둘 때 쓴다 (N48) */
export interface ZoneRole { deep: boolean; start: ZoneSpot; landmark: ZoneSpot; top?: "half" | "third" | "middle" }

const mirror = (name: string, deep: boolean, start: ZoneSpot, landmark: ZoneSpot, top?: ZoneRole["top"]): Record<string, ZoneRole> => ({
  [`${name}_left`]: { deep, start: { x: -start.x, depth: start.depth }, landmark: { x: -landmark.x, depth: landmark.depth }, ...(top ? { top } : {}) },
  [`${name}_right`]: { deep, start, landmark, ...(top ? { top } : {}) },
});
export const ZONE_ROLES: Record<string, Record<string, ZoneRole>> = {
  "cover2": {
    ...mirror("deep_half", true, { x: 7.2, depth: 14.05 }, { x: 9.5, depth: 20.15 }, "half"),
    ...mirror("flat", false, { x: 13.6, depth: 3.85 }, { x: 15.95, depth: 7.6 }),
    ...mirror("hook", false, { x: 5.1, depth: 4.35 }, { x: 6.95, depth: 7.65 }),
    hook_middle: { deep: false, start: { x: 0, depth: 5.1 }, landmark: { x: 0, depth: 10.2 } },
  },
  "cover3": {
    ...mirror("deep_third", true, { x: 11.65, depth: 7.4 }, { x: 12.05, depth: 13.65 }, "third"),
    deep_third_middle: { deep: true, start: { x: 0, depth: 14.45 }, landmark: { x: 0, depth: 19.95 }, top: "middle" },
    ...mirror("curl_flat", false, { x: 8.3, depth: 4.3 }, { x: 11.6, depth: 7.1 }),
    ...mirror("hook", false, { x: 2.6, depth: 4.7 }, { x: 4.35, depth: 6.95 }),
  },
};

export interface ZoneRule {
  readDelay: number;        // 스냅 뒤 움직이기 시작할 때까지(초). 그동안 플레이를 읽는다
  perceptionDelay: number;  // 리시버의 움직임을 이만큼 늦게 본다(초)
  gain: number;             // 목표와의 차이를 속도로 바꾸는 비율(1/초)
  dropSpeed: number;        // 내려가는 속도의 상한(yd/s)
  anchorToStart: number;    // 0이면 자리를 공 기준으로, 1이면 자기 정렬 위치 기준(정렬 위치 + 평균 이동)으로 잡는다
  matchRadius: number;      // 언더니스 수비수가 자리에서 이 거리 안의 리시버에 반응한다(야드)
  matchWeight: number;      // 그 리시버 쪽으로 자리를 옮기는 비율 (0~1)
  deepWidth: number;        // 딥 수비수가 좌우 이 거리 안의 리시버를 자기 구역의 위협으로 본다(야드)
  deepCushion: number;      // 딥 수비수는 구역 안 가장 깊은 리시버보다 이만큼 더 깊이 선다(야드)
  deepWeight: number;       // 딥 수비수가 그 리시버 쪽으로 좌우를 옮기는 비율 (0~1)
  // 자리마다의 여유 (N48의 D). 없으면 deepCushion과 gain
  halfCushion?: number;     // Cover 2의 반쪽
  thirdCushion?: number;    // Cover 3의 바깥
  middleCushion?: number;   // Cover 3의 가운데
  deepGain?: number;        // 깊은 수비수만의 gain
  // 가라앉기 (N41의 Z2). sinkWeight가 없으면 쓰지 않는다
  sinkWidth?: number;       // 언더니스 수비수가 좌우 이 거리 안에서 자기 자리보다 깊이 간 리시버를 본다(야드)
  sinkWeight?: number;      // 자리의 깊이를 그 리시버 쪽으로 옮기는 비율 (0~1)
  sinkMax?: number;         // 여기까지만 내려간다 (스크리미지 라인에서의 깊이, 야드)
  // 짝짓기 (N41의 Z3). matchRate가 없으면 쓰지 않는다
  matchFrom?: number;       // 스냅 뒤 이때부터 가까운 리시버를 한 명씩 겹치지 않게 맡는다(초)
  matchRate?: number;       // 맡은 리시버 쪽으로 자리를 옮기는 비율이 1초마다 자라는 양
  matchTop?: number;        // 그 비율의 끝 (0~1)
}

/** N45까지의 값 (예전 숫자를 다시 낼 때) */
export const N39_ZONE_RULE: ZoneRule = { readDelay: 0.6, perceptionDelay: 0.15, gain: 1.5, dropSpeed: 8, anchorToStart: 0.75, matchRadius: 7, matchWeight: 0.4, deepWidth: 6, deepCushion: 6.5, deepWeight: 0.3 };
/** 기본값 (N47의 판정으로 바뀜): N45까지의 값과 N41의 Z2(언더니스 수비수가 가라앉음)의 가운데 (N46의 λ 0.5). halfCushion은 N63의 값 (사람이 받아들이고 N77에서 판정). 그 앞의 값은 halfCushion 5.25 */
export const DEFAULT_ZONE_RULE: ZoneRule = { readDelay: 0.7, perceptionDelay: 0.15, gain: 1.5, dropSpeed: 8.5, anchorToStart: 0.875, matchRadius: 7, matchWeight: 0.45, deepWidth: 7, deepCushion: 5.25, halfCushion: 10.5, deepWeight: 0.65, sinkWidth: 4, sinkWeight: 0.5, sinkMax: 24 };

/** 깊은 수비수가 리시버 위로 두는 여유 */
export const cushionOf = (role: ZoneRole, rule: ZoneRule): number => (role.top === "half" ? rule.halfCushion : role.top === "third" ? rule.thirdCushion : role.top === "middle" ? rule.middleCushion : undefined) ?? rule.deepCushion;
export interface ZoneDefender { pos: Vec; vel: Vec; role: ZoneRole; home: Vec; losY: number; /** 플레이 액션에 끌려 올라옴 (N54): until초까지 이 자리를 겨냥한다 */ fake?: { spot: Vec; until: number } }
/** 같은 편 지역 수비수들의 자리. 짝짓기에서 누가 누구를 맡는지 모두가 같은 답을 내도록 함께 본다. */
export interface ZoneTeam { homes: { home: Vec; deep: boolean }[]; me: number }

/** 자리에서 가까운 짝부터 차례로 한 명씩. 앞뒤의 거리는 반만 센다 (깊이 가는 리시버를 놓지 않게). 돌려주는 값은 me가 맡은 리시버. */
function matched(team: ZoneTeam, recs: Vec[], rule: ZoneRule): Vec | undefined {
  const pairs = team.homes.flatMap((h, i) => recs.map((r, k) => ({ i, k, c: Math.hypot(r.x - h.home.x, (r.y - h.home.y) / 2), ok: h.deep ? Math.abs(r.x - h.home.x) <= rule.deepWidth && r.y > h.home.y - 10 : true }))).filter((p) => p.ok && (team.homes[p.i].deep || p.c <= rule.matchRadius)).sort((a, b) => a.c - b.c || a.i - b.i || a.k - b.k);
  const def = new Set<number>(), rec = new Set<number>();
  for (const p of pairs) { if (def.has(p.i) || rec.has(p.k)) continue; if (p.i === team.me) return recs[p.k]; def.add(p.i); rec.add(p.k); }
  return undefined;
}

/** origin은 스냅 때 공의 위치(x)와 스크리미지 라인(y)이다. */
export function initZoneDefender(start: Vec, role: ZoneRole, origin: Vec, rule: ZoneRule = DEFAULT_ZONE_RULE, fake?: FakeStep): ZoneDefender {
  const abs = { x: origin.x + role.landmark.x, y: origin.y + role.landmark.depth };
  const rel = { x: start.x + (role.landmark.x - role.start.x), y: start.y + (role.landmark.depth - role.start.depth) };
  const a = rule.anchorToStart;
  return { pos: { ...start }, vel: { x: 0, y: 0 }, role, home: { x: a * rel.x + (1 - a) * abs.x, y: a * rel.y + (1 - a) * abs.y }, losY: origin.y, ...(fake ? { fake: { spot: { x: start.x, y: start.y - fake.step }, until: fake.until } } : {}) };
}

/** 지역 수비수를 dt만큼 움직인다. seen은 perceptionDelay 전의 리시버들이다. */
export function stepZoneDefender(d: ZoneDefender, t: number, seen: Observed[], lim: MotionLimits, rule: ZoneRule, dt: number, team?: ZoneTeam): void {
  if (t < rule.readDelay) return;
  const T = rule.perceptionDelay;
  const recs = seen.map((r) => ({ x: r.pos.x + r.vel.x * T, y: r.pos.y + r.vel.y * T }));
  let target = { ...d.home };
  if (d.role.deep) {
    // 구역 안에서 가장 깊은 리시버보다 깊이 선다
    const mine = recs.filter((r) => Math.abs(r.x - d.home.x) <= rule.deepWidth).sort((a, b) => b.y - a.y)[0];
    if (mine) target = { x: d.home.x + rule.deepWeight * (mine.x - d.home.x), y: Math.max(d.home.y, mine.y + cushionOf(d.role, rule)) };
  } else {
    const near = recs.map((r) => ({ r, s: Math.hypot(r.x - d.home.x, r.y - d.home.y) })).filter((o) => o.s <= rule.matchRadius).sort((a, b) => a.s - b.s)[0];
    if (near) target = { x: d.home.x + rule.matchWeight * (near.r.x - d.home.x), y: d.home.y + rule.matchWeight * (near.r.y - d.home.y) };
  }
  if (!d.role.deep && rule.sinkWeight) {
    const under = recs.filter((r) => Math.abs(r.x - d.home.x) <= rule.sinkWidth! && r.y > d.home.y).sort((a, b) => b.y - a.y)[0];
    if (under) target.y = Math.max(target.y, d.home.y + rule.sinkWeight * (Math.min(under.y, d.losY + rule.sinkMax!) - d.home.y));
  }
  if (rule.matchRate && team && t >= rule.matchFrom!) {
    const r = matched(team, recs, rule), base = d.role.deep ? rule.deepWeight : rule.matchWeight, w = Math.max(base, Math.min(rule.matchTop!, base + rule.matchRate * (t - rule.matchFrom!)));
    if (r && d.role.deep) target = { x: d.home.x + w * (r.x - d.home.x), y: Math.max(d.home.y, r.y + cushionOf(d.role, rule) * (1 - (base < 1 ? (w - base) / (1 - base) : 0))) };
    else if (r) target = { x: d.home.x + w * (r.x - d.home.x), y: d.home.y + w * (r.y - d.home.y) };
    else target = { ...d.home };
  }
  if (d.fake && t < d.fake.until) target = { ...d.fake.spot };
  const gain = d.role.deep ? rule.deepGain ?? rule.gain : rule.gain;
  let want = { x: gain * (target.x - d.pos.x), y: gain * (target.y - d.pos.y) };
  const w = Math.hypot(want.x, want.y), cap = Math.min(rule.dropSpeed, lim.vMax);
  if (w > cap) want = { x: (want.x * cap) / w, y: (want.y * cap) / w };
  const next = stepTowardVelocity(d.pos, d.vel, want, lim, 1, dt);
  d.pos = next.pos; d.vel = next.vel;
}

/** 리시버들의 궤적(0.1초 간격)이 주어졌을 때 지역 수비수 한 명의 궤적을 같은 간격으로 만든다. */
export function playZone(receivers: Vec[][], start: Vec, role: ZoneRole, origin: Vec, lim: MotionLimits, rule: ZoneRule = DEFAULT_ZONE_RULE, dt = 0.02, team?: ZoneTeam, fake?: FakeStep): Vec[] {
  const n = receivers[0].length, sub = Math.round(0.1 / dt);
  const at = (rec: Vec[], t: number): Observed => {
    const u = Math.min(Math.max(t / 0.1, 0), n - 1), i = Math.min(Math.floor(u), n - 2), f = u - i;
    const a = rec[i], b = rec[i + 1], p = rec[Math.max(0, i - 1)];
    return { pos: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, vel: t <= 0 || i === 0 ? { x: 0, y: 0 } : { x: (a.x - p.x) / 0.1, y: (a.y - p.y) / 0.1 } };
  };
  const d = initZoneDefender(start, role, origin, rule, fake);
  const out: Vec[] = [{ ...d.pos }];
  for (let k = 1; k < n; k++) {
    for (let j = 0; j < sub; j++) {
      const t = (k - 1) * 0.1 + j * dt;
      stepZoneDefender(d, t, receivers.map((r) => at(r, t - rule.perceptionDelay)), lim, rule, dt, team);
    }
    out.push({ ...d.pos });
  }
  return out;
}

/** 지역 수비수 모두의 궤적. 짝짓기(matchRate)를 쓰는 규칙은 서로의 자리를 함께 본다. */
export function playZoneTeam(receivers: Vec[][], defenders: { start: Vec; role: ZoneRole; lim: MotionLimits; fake?: FakeStep }[], origin: Vec, rule: ZoneRule = DEFAULT_ZONE_RULE): Vec[][] {
  const homes = defenders.map((d) => ({ home: initZoneDefender(d.start, d.role, origin, rule).home, deep: d.role.deep }));
  return defenders.map((d, me) => playZone(receivers, d.start, d.role, origin, d.lim, rule, 0.02, { homes, me }, d.fake));
}
