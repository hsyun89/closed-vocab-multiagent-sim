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
  /** 결과의 표 (N40의 B). 있으면 위의 두 표 대신 도착 때의 거리와 던진 거리로 확률을 낸다 */
  resultModel?: PassResultModel;
  /** true면 경기장 밖의 도착은 실패이고, QB는 그런 도착점의 리시버를 열리지 않은 것으로 본다 (N40의 C) */
  fieldCheck?: boolean;
  /** 있으면 openSeparation 대신, 예상 성공률이 이 값 이상일 때 열렸다고 본다. 압박과 마지막 읽기도 예상 성공률이 가장 높은 쪽 (N40의 Q1) */
  pOpen?: number;
  /** QB가 보는 예상 거리가 리시버마다 이 표준편차(야드)만큼 틀린다. 시드가 있을 때만 (N40의 Q2) */
  readNoise?: number;
  /** "drift": QB가 도착 때의 거리를 셀 때 수비수가 지금의 속도 그대로 간다고 본다 (공을 보고 달려들 것을 모름. N43의 E2). 없으면 반응까지 계산한다 */
  foresee?: "drift";
  /** 있으면 열렸다고 보는 거리가 도착점의 깊이에 따라 바뀐다: OPEN_DEPTHS[0]까지 openSeparation, OPEN_DEPTHS[1]부터 openDeep, 사이는 곧은 선 (N44의 F1) */
  openDeep?: number;
  /** 공을 보고 달리는 수비수마다 겨누는 곳이 도착점에서 가로세로 저마다 이 값 × 비행 시간(초)의 표준편차만큼 빗나간다. QB는 모른다. 시드가 있을 때만 (N44의 F2) */
  reactScatter?: number;
  /** 도착할 때 앞으로 RUN_UP[0] yd/s 넘게 달리고 있을 리시버의 도착점이 RUN_UP[1]야드 안쪽이고 거기서 가장 가까운 수비수가 지역 수비를 맡고 있으면, 열렸다고 보는 거리에 이만큼 더한다(야드. N46의 A) */
  runNeed?: number;
  /** 도착점에서 가장 가까운 수비수가 대인 수비를 맡고 있으면 열렸다고 보는 거리에서 이만큼 뺀다(야드. 0보다 작아지지 않음. N47의 B) */
  manNeed?: number;
  /** 있으면 대인 수비의 문턱에서 빼는 양이 OPEN_DEPTHS[0]에서 manNeed, OPEN_DEPTHS[1]부터 manDeep, 사이는 곧은 선 (N48의 G) */
  manDeep?: number;
  /** RUN_UP[1]야드 너머에서도 지역 수비 사이로 달려 올라가는 리시버에게는 열렸다고 보는 거리에 이만큼 더한다(야드. N48의 F) */
  runFar?: number;
  /** true면 거리는 충분한데 runNeed 때문에만 막힌 리시버를 기다리지 않고 바로 지나쳐 다음 리시버로 간다. 지나친 리시버로는 돌아오지 않는다 (N49의 W) */
  runSkip?: boolean;
  pressureRelease: number; // 압박을 느낀 뒤 공을 던지기까지 걸리는 시간(초). sackRadius와 함께, 색 비율이 실제와 비슷해지도록 고른 값
}

/** 성공과 인터셉트의 로지스틱. 계수의 차례는 params/pass_result.json의 설명과 같다. */
export interface PassResultModel { sepKnots: number[]; distKnots: number[]; sepRange: [number, number] | number[]; distRange: [number, number] | number[]; complete: number[]; intercept: number[] }
/** 2018 시즌의 던진 패스 모두에 맞춘 값 (analysis/pass_result_fit.py, params/pass_result.json). 빗나간 패스가 들어 있다. */
export const DEFAULT_RESULT_MODEL: PassResultModel = {sepKnots: [0.5, 1, 1.5, 2, 3, 5], distKnots: [10, 15, 20, 30, 40], sepRange: [0.2, 9], distRange: [5, 50], 
  complete: [-1.996466, 0.636356, 1.16269, -0.012356, 0.408267, 0.03801, -0.36912, -0.191929, -0.427265, 0.033876, -0.600639, -0.80269, -0.492572, 0.080418, 0.469693], 
  intercept: [-2.669099, 0.445101, -0.836999, 0.10139, -0.35276, -0.581761, -0.378906, 0.049883, 0.195325, 0.446941, 0.37103, 1.163295, -0.658712, -0.290256, 0.68703] };

/** N39까지의 규칙 (예전 숫자를 다시 낼 때. --pass-n39, pass_check.ts의 --qb=n39). */
export const N39_QB_RULE: QbRule = {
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

/** 기본값 (N47의 판정으로 바뀜): 빗나간 패스까지 센 결과의 표와 경기장(N40), 깊을수록 덜 열려도 던짐과 오차(N45), 지역 수비 사이로 달려 올라가는 리시버(N46), 대인 수비의 문턱(N47). params/pass_engine.json과 같다. */
export const DEFAULT_QB_RULE: QbRule = { ...N39_QB_RULE, resultModel: DEFAULT_RESULT_MODEL, fieldCheck: true, openSeparation: 1.5, openDeep: 1, readNoise: 0.5, runNeed: 99, manNeed: 0.5 };
/** N40의 후보. 인자가 없으면 Q0 (결과의 표와 경기장만), pOpen이 있으면 Q1, readNoise까지 있으면 Q2. */
export const qbCandidate = (c: { pOpen?: number; readDwell?: number; readNoise?: number } = {}): QbRule => ({ ...N39_QB_RULE, resultModel: DEFAULT_RESULT_MODEL, fieldCheck: true, ...c });
/** 명령줄의 --qb=n39 | base | pOpen,readDwell[,readNoise]. 없으면 undefined (엔진의 기본값). */
export function qbArg(argv: string[] = process.argv): QbRule | undefined {
  const s = argv.find((a) => a.startsWith("--qb="))?.slice(5);
  if (s === undefined) return undefined;
  if (s === "n39") return N39_QB_RULE;
  if (s === "base") return qbCandidate();
  const [pOpen, readDwell, readNoise] = s.split(",").map(Number);
  if (![pOpen, readDwell].every(Number.isFinite)) throw new Error(`--qb를 읽을 수 없습니다: ${s}`);
  return qbCandidate({ pOpen, readDwell, ...(readNoise ? { readNoise } : {}) });
}

export const airTime = (dist: number, rule: QbRule = DEFAULT_QB_RULE) => rule.airTime.a + rule.airTime.b * dist + rule.airTime.c * dist * dist;

const lookup = (t: [number, number][], separation: number): number => {
  if (separation <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++)
    if (separation <= t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (separation - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
  return t[t.length - 1][1];
};
const clamp = (x: number, [lo, hi]: number[]) => Math.min(hi, Math.max(lo, x));
function logistic(m: PassResultModel, w: number[], separation: number, distance: number): number {
  const s = clamp(separation, m.sepRange), d = clamp(distance, m.distRange), x = [1, s, d / 10, (s * d) / 10, ...m.sepKnots.map((k) => Math.max(0, s - k)), ...m.distKnots.map((k) => Math.max(0, d - k) / 10)];
  return 1 / (1 + Math.exp(-x.reduce((t, v, i) => t + v * w[i], 0)));
}
/** separation은 도착 때 가장 가까운 수비수와의 거리, distance는 QB에서 도착점까지(야드). resultModel이 없으면 distance는 쓰지 않는다. */
export const completionProbability = (separation: number, rule: QbRule = DEFAULT_QB_RULE, distance = 15) => (rule.resultModel ? logistic(rule.resultModel, rule.resultModel.complete, separation, distance) : lookup(rule.completionBySeparation, separation));
export const interceptionProbability = (separation: number, rule: QbRule = DEFAULT_QB_RULE, distance = 15) => (rule.resultModel ? logistic(rule.resultModel, rule.resultModel.intercept, separation, distance) : lookup(rule.interceptionBySeparation, separation));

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

export const OPEN_DEPTHS = [5, 20] as const, RUN_UP = [4, 20] as const;
/** 이 깊이에서 열렸다고 보는 거리 */
export const openNeed = (rule: QbRule, depth = 0) => (rule.openDeep === undefined ? rule.openSeparation : rule.openSeparation + (rule.openDeep - rule.openSeparation) * Math.min(1, Math.max(0, (depth - OPEN_DEPTHS[0]) / (OPEN_DEPTHS[1] - OPEN_DEPTHS[0]))));
/** readyTime: 이 시각 전에는 그 리시버에게 던지지 않는다 (꺾은 뒤 releaseAfterBreak). 꺾임이 없는 루트는 0. */
/** pComplete: QB가 예상하는 성공률 (rule.pOpen이 있을 때 separation 대신 쓴다) */
export interface ReadView { slot: string; separation: number; /** 도착점의 깊이 (openDeep이 있을 때 쓴다) */ depth?: number; readyTime?: number; pComplete?: number; /** 지역 수비 사이로 달려 올라가는 리시버 (runNeed) */ runUp?: boolean; /** 도착점에서 가장 가까운 수비수가 대인 수비를 맡음 (manNeed) */ man?: boolean }
/** 지나친 리시버를 뺀 것. 모두 지나쳤으면 모두 */
export const unpassed = <T extends { slot: string }>(views: T[], passed: Map<string, number>): T[] => { const v = views.filter((x) => !passed.has(x.slot)); return v.length ? v : [...views]; };
/** 대인 수비수가 가장 가까울 때 문턱에서 빼는 양 */
export const manEase = (rule: QbRule, depth = 0) => { const a = rule.manNeed ?? 0; return rule.manDeep === undefined ? a : a + (rule.manDeep - a) * Math.min(1, Math.max(0, (depth - OPEN_DEPTHS[0]) / (OPEN_DEPTHS[1] - OPEN_DEPTHS[0]))); };
/** 지역 수비 사이로 달려 올라가는 리시버에게 더하는 양 */
export const runExtra = (rule: QbRule, depth = 0) => (depth < RUN_UP[1] ? rule.runNeed : rule.runFar) ?? 0;
export interface ReadDecision { throwTo?: string; looking: string; reason: "open" | "last_read" | "waiting" }

/**
 * 읽기 순서 판단. setTime(드롭백을 마친 시각)부터 순서대로 본다.
 * 한 리시버를 보는 시간은, 그 리시버에게 던질 수 있게 된 시각(readyTime)부터 readDwell이다. 아직 꺾지 않은 리시버는 꺾을 때까지 기다린다.
 * passed는 runSkip으로 지나친 리시버들과 그 시각이다 (부르는 쪽이 플레이마다 하나를 두고 넘긴다).
 * 보고 있는 리시버가 열렸으면 던진다. 마지막 리시버까지 열리지 않으면, 그 시간이 끝날 때 가장 열린 리시버에게 던진다.
 */
export function decideRead(t: number, setTime: number, progression: string[], views: ReadView[], rule: QbRule = DEFAULT_QB_RULE, passed: Map<string, number> = new Map()): ReadDecision {
  if (t < setTime) return { looking: progression[0], reason: "waiting" };
  const byP = rule.pOpen !== undefined, isOpen = (v: ReadView) => (byP ? (v.pComplete ?? 0) >= rule.pOpen! : v.separation >= Math.max(v.man && manEase(rule, v.depth) ? 0 : -Infinity, openNeed(rule, v.depth) + (v.runUp ? runExtra(rule, v.depth) : 0) - (v.man ? manEase(rule, v.depth) : 0)));
  const held = (v: ReadView) => !!rule.runSkip && !byP && !!v.runUp && (v.depth ?? 0) < RUN_UP[1] && !isOpen(v) && isOpen({ ...v, runUp: false });
  let start = setTime;
  for (const slot of progression) {
    const view = views.find((v) => v.slot === slot), from = Math.max(start, view?.readyTime ?? 0), end = from + rule.readDwell;
    if (view && t >= from - 1e-9 && t < end - 1e-9 && !passed.has(slot) && held(view)) passed.set(slot, t);
    if (passed.has(slot)) { start = Math.max(from, passed.get(slot)!); continue; } // 다음 리시버의 시간은 지나친 때부터 센다
    if (t < end - 1e-9) {
      if (view && t >= from - 1e-9 && isOpen(view)) return { throwTo: slot, looking: slot, reason: "open" };
      return { looking: slot, reason: "waiting" };
    }
    start = end;
  }
  const best = unpassed(views.filter((v) => progression.includes(v.slot)), passed).sort((a, b) => (byP ? (b.pComplete ?? 0) - (a.pComplete ?? 0) : b.separation - a.separation))[0];
  return { throwTo: best.slot, looking: best.slot, reason: "last_read" };
}
