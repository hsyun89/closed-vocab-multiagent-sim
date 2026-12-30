// 드롭의 종류 (연구 그래프의 N54): 롤아웃과 플레이 액션의 쿼터백의 길, 플레이 액션에 끌려 올라오는 언더니스 수비수, 핫 리드를 켜는 조건.
// 길은 2021 시즌의 맞추는 절반에서 잰 중앙값이고 params/drop_kinds.json과 같아야 한다 (analysis/drop_kinds.py, 테스트가 묶어 둠).
import type { PassTask, Vec } from "./types.ts";
import { NFL_FIELD } from "./field.ts";
import type { Frame } from "./sim.ts";

export type SnapStyle = "shotgun" | "underCenter";
/** readFrom: 읽기를 시작하는 시각(초. 실제로 던진 때의 10% 분위). path: 0.1초마다 [스크리미지 라인 뒤의 깊이, 부른 쪽으로 간 거리] */
export interface DropCurve { readFrom: number; path: [number, number][] }
export interface DropKinds { rollout: Record<SnapStyle, DropCurve>; play_action: Record<SnapStyle, DropCurve> }
export const DROP_KINDS: DropKinds = {
  rollout: {
    shotgun: { readFrom: 2.0, path: [[4.61, 0.0], [4.61, 0.0], [4.61, 0.0], [4.61, 0.01], [4.63, 0.03], [4.67, 0.04], [4.74, 0.06], [4.82, 0.1], [4.92, 0.14], [5.05, 0.23], [5.18, 0.35], [5.34, 0.47], [5.53, 0.62], [5.73, 0.81], [5.98, 1.08], [6.21, 1.38], [6.47, 1.72], [6.66, 2.07], [6.83, 2.5], [6.98, 2.98], [7.17, 3.5], [7.34, 4.05], [7.51, 4.37], [7.57, 4.94], [7.51, 5.45], [7.54, 6.0], [7.57, 6.32]] },
    underCenter: { readFrom: 2.4, path: [[1.43, 0.0], [1.46, -0.01], [1.51, -0.02], [1.59, -0.05], [1.7, -0.1], [1.87, -0.17], [2.07, -0.27], [2.34, -0.4], [2.63, -0.52], [2.93, -0.68], [3.26, -0.83], [3.65, -0.98], [4.03, -1.12], [4.48, -1.22], [4.91, -1.29], [5.35, -1.25], [5.78, -1.25], [6.23, -1.19], [6.64, -1.0], [7.07, -0.76], [7.44, -0.48], [7.83, -0.16], [8.14, 0.13], [8.44, 0.48], [8.69, 0.72], [8.91, 1.15], [9.09, 1.41], [9.23, 1.92], [9.39, 2.44], [9.52, 2.91], [9.64, 3.24], [9.68, 3.77], [9.65, 4.44]] },
  },
  play_action: {
    shotgun: { readFrom: 2.1, path: [[4.61, 0], [4.62, 0], [4.63, 0], [4.63, 0], [4.64, 0], [4.66, 0], [4.7, 0], [4.73, 0], [4.79, 0], [4.87, 0], [4.94, 0], [5.06, 0], [5.18, 0], [5.34, 0], [5.51, 0], [5.69, 0], [5.87, 0], [6.09, 0], [6.31, 0], [6.51, 0], [6.73, 0], [6.94, 0], [7.12, 0], [7.34, 0], [7.52, 0], [7.65, 0], [7.77, 0], [7.86, 0], [7.91, 0], [7.91, 0], [7.82, 0], [7.78, 0], [7.82, 0]] },
    underCenter: { readFrom: 2.4, path: [[1.39, 0], [1.42, 0], [1.48, 0], [1.54, 0], [1.65, 0], [1.78, 0], [1.99, 0], [2.24, 0], [2.55, 0], [2.89, 0], [3.25, 0], [3.65, 0], [4.08, 0], [4.48, 0], [4.89, 0], [5.3, 0], [5.7, 0], [6.09, 0], [6.48, 0], [6.83, 0], [7.17, 0], [7.46, 0], [7.71, 0], [7.93, 0], [8.11, 0], [8.26, 0], [8.34, 0], [8.41, 0], [8.46, 0], [8.48, 0], [8.42, 0], [8.39, 0], [8.3, 0]] },
  },
};

export type FakeClass = "hook" | "flat";
/** 플레이 액션에 언더니스 지역 수비수가 하는 일: until초까지 스냅의 자리보다 step야드 얕은 곳을 겨냥하고, 그 뒤에 평소대로 내려간다. */
export interface FakeStep { step: number; until: number }
export type FakeRule = Record<FakeClass, FakeStep>;
export const DEFAULT_FAKE_RULE: FakeRule = { hook: { step: 0.5, until: 1.9 }, flat: { step: 1.5, until: 1.0 } };
export const fakeClass = (role: string): FakeClass | undefined => (role.startsWith("hook") ? "hook" : /flat/.test(role) ? "flat" : undefined);

/** 드롭의 이름에서 종류와 쪽(오른쪽 +1). 다른 드롭이면 undefined. */
export const dropKind = (drop: string): { kind: keyof DropKinds; side: number } | undefined =>
  drop === "rollout_right" ? { kind: "rollout", side: 1 } : drop === "rollout_left" ? { kind: "rollout", side: -1 } : drop === "play_action" ? { kind: "play_action", side: 0 } : undefined;

/** 사이드라인에서 이만큼 안쪽에서 선다 (야드) */
export const ROLL_MARGIN = 3;
/** 쿼터백의 궤적. 잰 길을 스냅의 자리에서부터 옮겨 걷고, 길이 끝나면 롤아웃은 마지막 0.5초의 속도로 계속 가고 플레이 액션은 선다. */
export function dropFrames(curve: DropCurve, side: number, start: Vec, duration: number, dt = 0.1): Frame[] {
  const p = curve.path, last = p.length - 1, v = side ? [(p[last][0] - p[last - 5][0]) / 5, (p[last][1] - p[last - 5][1]) / 5] : [0, 0], out: Frame[] = [];
  for (let k = 0; k <= Math.round(duration / dt); k++) {
    const a = p[Math.min(k, last)], over = Math.max(0, k - last), depth = a[0] + over * v[0] - p[0][0], across = side * (a[1] + over * v[1] - p[0][1]);
    const pos = { x: Math.min(NFL_FIELD.width - ROLL_MARGIN, Math.max(ROLL_MARGIN, start.x + across)), y: start.y - depth }, prev = out[k - 1]?.pos;
    if (prev && (prev.x === ROLL_MARGIN || prev.x === NFL_FIELD.width - ROLL_MARGIN) && over > 0) pos.y = prev.y; // 사이드라인에 닿으면 선다
    out.push({ t: +(k * dt).toFixed(3), pos, speed: prev ? Math.hypot(pos.x - prev.x, pos.y - prev.y) / dt : 0 });
  }
  return out;
}

/** 핫 리드를 켜는가: 러셔가 블로커보다 많음. 러셔의 수가 같거나 적으면 모두 맡을 사람이 있다. */
export const hotTarget = (task: PassTask, rushers: number, blockers: number): string | undefined => (task.hotRead?.trigger === "blitz_unaccounted" && rushers > blockers ? task.hotRead.target : undefined);
/** 핫 리드를 켠 쿼터백은 가장 가까운 러셔가 이 안(야드)에 들면 리시버가 꺾기를 기다리지 않고 던진다. 실제에서 맡을 사람이 없는 러셔가 있을 때 던지는 순간의 중앙값 (params/drop_kinds.json의 blitz.unaccounted.rusher_at_throw). */
export const HOT_RUSHER = 3;
