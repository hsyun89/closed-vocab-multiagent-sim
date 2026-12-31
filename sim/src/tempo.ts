// 템포 규칙: 그린 루트의 깊이로 실행 방식(Effort)을 정한다.
// 값은 tempo_fit.ts가 실제 루트에 맞춘 것이고 params/tempo_rule.json과 같아야 한다.
import type { CompiledRoute } from "./route.ts";
import type { Effort } from "./kinematics.ts";

export interface TempoRule {
  reactionDelay: number;    // 스냅 뒤 출발까지의 기본 시간(초)
  accelScale: number;
  cornerTolerance: number;
  depthKnots: number[];     // 설계 깊이(야드)
  cruiseAtKnot: number[];   // 그 깊이에서의 루트 속도(yd/s). 사이는 직선으로 잇는다
  deepDepth: number;        // 끝이 열린 채 다운필드로 가는 루트에 주는 깊이
  deepAngle: [number, number]; // 마지막 구간 방향(다운필드 기준, 도). 앞 값 이하면 깊은 루트, 뒤 값 이상이면 아니다
  controlledFactor: number; // tempo "controlled"일 때 속도에 곱하는 값 (가정)
  stopTime?: number;        // 꺾은 뒤 멈추는 루트에서 속도를 줄이는 데 쓰는 시간(초). 없으면 예전처럼 감속 한계의 0.9배로 선다 (N79)
  settleLength?: number;    // 길이를 적지 않은 "멈춤"에서 돌아오는 길이(야드). 없으면 1.5 (N79)
}

export const DEFAULT_RULE: TempoRule = {
  reactionDelay: 0.3, accelScale: 0.9, cornerTolerance: 0.2,
  depthKnots: [0, 5, 10, 15, 20], cruiseAtKnot: [3.25, 5.75, 7.25, 7.75, 7.75],
  deepDepth: 20, deepAngle: [25, 45], controlledFactor: 0.85,
};

/**
 * 설계 깊이: 루트가 "얼마나 깊은 곳을 노리는가"를 그린 선만 보고 정한다.
 * - 끝에서 멈추는 루트: 선이 닿는 가장 깊은 곳.
 * - 끝이 열린 루트: 마지막으로 꺾는 지점의 깊이. 마지막 구간이 다운필드를 향할수록 deepDepth에 가까워진다.
 */
export function designedDepth(route: CompiledRoute, rule: TempoRule = DEFAULT_RULE): number {
  const p = route.points, y0 = p[0].y;
  if (!route.openEnd) return Math.max(...p.map((q) => q.y - y0));
  const a = p[p.length - 2], b = p[p.length - 1];
  const angle = (Math.atan2(Math.abs(b.x - a.x), b.y - a.y) * 180) / Math.PI;
  const breakDepth = Math.max(0, a.y - y0);
  const [lo, hi] = rule.deepAngle;
  const w = Math.min(1, Math.max(0, (hi - angle) / (hi - lo)));
  return breakDepth + w * Math.max(0, rule.deepDepth - breakDepth);
}

export function cruiseForDepth(depth: number, rule: TempoRule = DEFAULT_RULE): number {
  const k = rule.depthKnots, c = rule.cruiseAtKnot;
  const d = Math.min(Math.max(depth, k[0]), k[k.length - 1]);
  let i = 1;
  while (i < k.length - 1 && k[i] < d) i++;
  return c[i - 1] + ((c[i] - c[i - 1]) * (d - k[i - 1])) / (k[i] - k[i - 1]);
}

export interface TempoOptions { tempo?: "auto" | "full" | "controlled"; delay?: number }

/** 루트 하나의 실행 방식. delay는 코치가 지정한 지연 출발(초)이고 기본 반응 시간에 더한다. */
export function effortFor(route: CompiledRoute, rule: TempoRule = DEFAULT_RULE, opt: TempoOptions = {}): Effort {
  const auto = cruiseForDepth(designedDepth(route, rule), rule);
  const cruise = opt.tempo === "full" ? Math.max(...rule.cruiseAtKnot)
    : opt.tempo === "controlled" ? auto * rule.controlledFactor : auto;
  return { reactionDelay: rule.reactionDelay + (opt.delay ?? 0), accelScale: rule.accelScale, cruiseSpeed: cruise, cornerTolerance: rule.cornerTolerance, ...(rule.stopTime == null ? {} : { stopTime: rule.stopTime }) };
}
