// 핸드오프까지의 볼캐리어: 손으로 그린 런에서 볼캐리어가 공을 받을 때의 상태(시각, 자리, 속도)를 실제 런의 중앙값에 맞춘다 (연구 그래프의 N21).
// 엔진은 스크립트의 마지막 0.1초 구간에서 속도를 읽어 볼캐리어에게 물려주고 그 뒤에는 약하게만 가속시키므로, 이 속도가 런의 야드를 크게 정한다 (N20).
//   백필드의 종류 넷: 볼캐리어의 출발 깊이가 depthSplit보다 깊으면 센터 밑 쪽(쿼터백 뒤). 얕으면 샷건 쪽이고, 공에서 잰 좌우 자리를 플레이의 방향으로 보아
//   sideSplit보다 더 반대쪽이면 "건너가는 백"(실제 샷건 런의 80%), 더 플레이 쪽이면 "플레이 쪽 백"(9%), 그 사이면 "가운데 백"(11%)이다.
//   플레이의 방향은 겨냥점이 공의 어느 쪽인가로 정한다 (겨냥점이 공과 같은 줄이면 볼캐리어가 선 쪽의 반대).
//   공을 받는 시각 time, 그때까지 앞으로 간 거리 forward, 플레이 쪽으로 옆으로 간 거리 = lateralShare × (겨냥점과 출발점의 좌우 거리) + lateralShift,
//   그때의 속도 speed (방향은 공을 받는 자리에서 겨냥점 쪽).
//   길은 제자리에서 출발해 그 자리에 그 속도로 닿는 매끈한 곡선이다 (마지막 0.1초는 그 속도로 곧게). 좌우와 앞뒤를 따로 만든다:
//   끝 속도가 평균 속도의 세 배 이하면 3차 곡선, 넘으면 s^k 꼴(k = 끝 속도 ÷ 평균 속도)로 늦게 출발한다. 어느 쪽도 뒤로 가지 않는다.
// 값은 맞추는 쪽 절반의 실제 런에서 잰 중앙값이고 엔진을 돌려 고르지 않았다: node src/handoff_fit.ts (params/run_handoff.json).
import type { Vec } from "./types.ts";

export interface HandoffState { time: number; forward: number; lateralShare: number; lateralShift: number; speed: number }
export interface HandoffRule { depthSplit: number; sideSplit: number; underCenter: HandoffState; shotgunAcross: HandoffState; shotgunCenter: HandoffState; shotgunPlaySide: HandoffState }
/** params/run_handoff.json과 같은 값 (테스트가 묶어 둠). */
export const DEFAULT_HANDOFF: HandoffRule = { depthSplit: -6, sideSplit: 1,
  underCenter: { time: 1.3, forward: 2.5, lateralShare: 0.6, lateralShift: 0, speed: 4.69 },
  shotgunAcross: { time: 1.1, forward: 1.11, lateralShare: 0.36, lateralShift: 0, speed: 4.24 },
  shotgunCenter: { time: 1.0, forward: 2.17, lateralShare: 0.39, lateralShift: 0, speed: 4.68 },
  shotgunPlaySide: { time: 1.2, forward: 0.48, lateralShare: 0, lateralShift: -0.78, speed: 2.94 } };
/** 공을 받는 자리가 스크리미지 라인에서 적어도 이만큼 뒤에 있게 한다 (출발이 아주 얕은 볼캐리어). */
export const MIN_HANDOFF_DEPTH = 1;

export type HandoffKind = "underCenter" | "shotgunAcross" | "shotgunCenter" | "shotgunPlaySide";
/** 플레이의 방향(+1 오른쪽): 겨냥점이 공의 어느 쪽인가. 같은 줄이면 볼캐리어가 선 쪽의 반대, 그것도 없으면 오른쪽. */
export const playDirOf = (start: Vec, aim: Vec, ballX: number): number => Math.sign(aim.x - ballX) || -Math.sign(start.x - ballX) || 1;
export function handoffKindOf(start: Vec, aim: Vec, ballX: number, rule: HandoffRule = DEFAULT_HANDOFF): HandoffKind {
  if (start.y <= rule.depthSplit) return "underCenter";
  const x0 = playDirOf(start, aim, ballX) * (start.x - ballX);
  return x0 < -rule.sideSplit ? "shotgunAcross" : x0 > rule.sideSplit ? "shotgunPlaySide" : "shotgunCenter";
}
/** 스냅에서 핸드오프까지 0.1초 간격의 볼캐리어의 자리. start와 aim은 y가 스크리미지 라인 기준(공격 쪽이 −)인 좌표, ballX는 같은 좌표에서 공의 좌우 자리. 첫 점이 스냅, 마지막 점이 공을 받는 자리다. */
export function handoffScript(start: Vec, aim: Vec, ballX: number, rule: HandoffRule = DEFAULT_HANDOFF): Vec[] {
  const st = rule[handoffKindOf(start, aim, ballX, rule)], dir = playDirOf(start, aim, ballX), n = Math.round(st.time / 0.1), T = (n - 1) * 0.1;
  const H = { x: start.x + st.lateralShare * (aim.x - start.x) + st.lateralShift * dir, y: start.y + Math.min(st.forward, Math.max(0, -start.y - MIN_HANDOFF_DEPTH)) };
  const ax = aim.x - H.x, ay = aim.y - H.y, d = Math.hypot(ax, ay), u = d > 1e-6 ? { x: ax / d, y: ay / d } : { x: 0, y: 1 }, V = { x: u.x * st.speed, y: u.y * st.speed };
  const P = { x: H.x - V.x * 0.1, y: H.y - V.y * 0.1 }, D = { x: P.x - start.x, y: P.y - start.y }, out: Vec[] = []; // P: 마지막 구간의 앞 점. 거기까지는 곡선, 거기서부터는 속도 V로 곧게
  // 한 축의 자리: 0에서 d까지 T초에, 처음 속도 0, 끝 속도 v. d와 v의 방향이 다르거나 d가 거의 0이면 고르게 간다
  const axis = (d: number, v: number, s: number) => { const r = Math.abs(d) > 1e-9 ? (v * T) / d : 0; return r <= 0 ? d * s : r <= 3 ? d * (3 * s * s - 2 * s * s * s) + v * T * (s * s * s - s * s) : d * Math.pow(s, r); };
  for (let k = 0; k < n; k++) { const s = n > 1 ? k / (n - 1) : 1; out.push({ x: start.x + axis(D.x, V.x, s), y: start.y + axis(D.y, V.y, s) }); }
  out.push(H);
  return out;
}
