// QB 드롭백, 공의 비행, 읽기 순서에 따른 패스 판단.
// 숫자의 근거: params/qb_dropback_stats.json, params/pass_flight_stats.json. "가정"이라고 적은 값은 데이터로 맞춘 값이 아니다.
import type { Vec } from "./types.ts";
import type { Effort } from "./kinematics.ts";

export type DropKind = "quick" | "3step" | "5step" | "7step";
export interface QbRule {
  shotgunMinDepth: number;                    // 스냅 때 이보다 깊이 서 있으면 샷건으로 본다(야드)
  dropEffort: { shotgun: Effort; underCenter: Effort }; // qb_fit.ts가 실제 드롭백 중앙값 곡선에 맞춘 값
  dropDepth: { shotgun: Record<DropKind, number>; underCenter: Record<DropKind, number> }; // 스크리미지 라인 뒤 깊이(야드). 5step만 실제 중앙값, 나머지는 가정
  readDwell: number;       // 한 리시버를 보는 시간(초). 가정
  releaseAfterBreak: number; // 리시버가 꺾기 시작한 뒤 이만큼 지나야 그 리시버에게 던진다(초). 실제 패스의 하위 25% (params/qb_read.json)
  openSeparation: number;  // 공이 도착할 때 가장 가까운 수비수가 이보다 멀 것으로 예상되면 열렸다고 본다(야드). 실제 타깃의 81%가 이 기준을 넘는다 (params/qb_read.json)
  anticipate: boolean;     // true면 던지는 순간이 아니라 공이 도착할 때의 거리를 예상해서 판단한다 (수비수가 공에 반응하는 것까지 계산)
  interceptionBySeparation: [number, number][]; // 공 도착 순간 수비수와의 거리 → 실제 인터셉트 비율 (params/ball_reaction_stats.json)
  airTime: { a: number; b: number; c: number }; // 체공 시간 = a + b*d + c*d^2 (d는 QB에서 도착점까지 야드)
  completionBySeparation: [number, number][];   // 공 도착 순간 수비수와의 거리 → 실제 성공률
  catchRadius: number;     // 공 도착 순간 리시버가 이 안에 있어야 잡는다(야드). 가정
  pressureRelease: number; // 압박을 느낀 뒤 공을 던지기까지 걸리는 시간(초). sackRadius와 함께, 색 비율이 실제와 비슷해지도록 고른 값
}

export const DEFAULT_QB_RULE: QbRule = {
  shotgunMinDepth: 3,
  dropEffort: {
    shotgun: { reactionDelay: 0.2, accelScale: 0.4, cruiseSpeed: 2, cornerTolerance: 0.2 },
    underCenter: { reactionDelay: 0.2, accelScale: 1, cruiseSpeed: 3.75, cornerTolerance: 0.2 },
  },
  dropDepth: {
    shotgun: { quick: 5.5, "3step": 6.5, "5step": 8, "7step": 9.5 },
    underCenter: { quick: 3, "3step": 5, "5step": 8.3, "7step": 10 },
  },
  readDwell: 0.5, releaseAfterBreak: 0.3, openSeparation: 1.5, anticipate: true,
  interceptionBySeparation: [[0.42, 0.037], [0.75, 0.049], [1.23, 0.052], [1.76, 0.027], [2.48, 0.02], [3.91, 0.007], [7.06, 0.001]], airTime: { a: 0.282, b: 0.022, c: 0.000486 },
  completionBySeparation: [[0.5, 0.427], [1.5, 0.694], [2.5, 0.816], [4, 0.891], [7, 0.93]],
  catchRadius: 1, pressureRelease: 0.1,
};

export const airTime = (dist: number, rule: QbRule = DEFAULT_QB_RULE) => rule.airTime.a + rule.airTime.b * dist + rule.airTime.c * dist * dist;

const lookup = (t: [number, number][], separation: number): number => {
  if (separation <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (separation <= t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (separation - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
  return t[t.length - 1][1];
};
export const completionProbability = (separation: number, rule: QbRule = DEFAULT_QB_RULE) => lookup(rule.completionBySeparation, separation);
export const interceptionProbability = (separation: number, rule: QbRule = DEFAULT_QB_RULE) => lookup(rule.interceptionBySeparation, separation);

/** 움직이는 리시버를 향해 던질 지점. 공이 날아가는 동안 리시버가 지금 속도로 간다고 본다. */
export function leadPoint(qb: Vec, receiver: Vec, receiverVel: Vec, rule: QbRule = DEFAULT_QB_RULE): { aim: Vec; time: number } {
  let aim = { ...receiver }, time = 0;
  for (let i = 0; i < 4; i++) {
    time = airTime(Math.hypot(aim.x - qb.x, aim.y - qb.y), rule);
    aim = { x: receiver.x + receiverVel.x * time, y: receiver.y + receiverVel.y * time };
  }
  return { aim, time };
}

const BREAK_ANGLE = (25 * Math.PI) / 180;
/**
 * 리시버가 처음 꺾거나 멈추는 시각(초). 실제 선수는 0.5~1초에 걸쳐 둥글게 꺾으므로, 0.4초 떨어진 앞뒤 0.3초 구간의 방향이 45도 넘게 다른 첫 순간을 꺾임의 한가운데로 본다.
 * 속도가 그때까지 최고 속도의 절반 아래로 떨어지는 것도 꺾임(멈춤)으로 본다. 없으면 undefined.
 */
export function breakTime(path: Vec[]): number | undefined {
  const vel = (a: number, b: number) => ({ x: (path[b].x - path[a].x) / ((b - a) * 0.1), y: (path[b].y - path[a].y) / ((b - a) * 0.1) });
  let peak = 0;
  for (let i = 8; i + 5 < path.length; i++) {
    const a = vel(i - 5, i - 2), b = vel(i + 2, i + 5), sa = Math.hypot(a.x, a.y), sb = Math.hypot(b.x, b.y);
    peak = Math.max(peak, sa);
    if (peak > 4 && sb < 0.5 * peak) return i / 10;
    if (sa > 3 && sb > 3 && Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (sa * sb)))) > BREAK_ANGLE) return i / 10;
  }
  return undefined;
}

/** readyTime: 이 시각 전에는 그 리시버에게 던지지 않는다 (꺾은 뒤 releaseAfterBreak). 꺾임이 없는 루트는 0. */
export interface ReadView { slot: string; separation: number; readyTime?: number }
export interface ReadDecision { throwTo?: string; looking: string; reason: "open" | "last_read" | "waiting" }

/**
 * 읽기 순서 판단. setTime(드롭백을 마친 시각)부터 순서대로 본다.
 * 한 리시버를 보는 시간은, 그 리시버에게 던질 수 있게 된 시각(readyTime)부터 readDwell이다. 아직 꺾지 않은 리시버는 꺾을 때까지 기다린다.
 * 보고 있는 리시버가 열렸으면 던진다. 마지막 리시버까지 열리지 않으면, 그 시간이 끝날 때 가장 열린 리시버에게 던진다.
 */
export function decideRead(t: number, setTime: number, progression: string[], views: ReadView[], rule: QbRule = DEFAULT_QB_RULE): ReadDecision {
  if (t < setTime) return { looking: progression[0], reason: "waiting" };
  let start = setTime;
  for (const slot of progression) {
    const view = views.find((v) => v.slot === slot), from = Math.max(start, view?.readyTime ?? 0), end = from + rule.readDwell;
    if (t < end - 1e-9) {
      if (view && t >= from - 1e-9 && view.separation >= rule.openSeparation) return { throwTo: slot, looking: slot, reason: "open" };
      return { looking: slot, reason: "waiting" };
    }
    start = end;
  }
  const best = [...views].filter((v) => progression.includes(v.slot)).sort((a, b) => b.separation - a.separation)[0];
  return { throwTo: best.slot, looking: best.slot, reason: "last_read" };
}
