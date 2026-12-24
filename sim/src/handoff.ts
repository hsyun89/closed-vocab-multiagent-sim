// 핸드오프까지의 볼캐리어: 손으로 그린 런에서 볼캐리어가 공을 받을 때의 상태(시각, 자리, 속도)를 실제 런의 값에 맞춘다 (연구 그래프의 N21, N22).
// 엔진은 스크립트의 마지막 0.1초 구간에서 속도를 읽어 볼캐리어에게 물려주고 그 뒤에는 약하게만 가속시키므로, 이 속도가 런의 야드를 크게 정한다 (N20).
// 지금의 스크립트 (N22. handoffScript):
//   백필드의 종류: 쿼터백이 센터 밑에 있는가(shotgun이 false)와 볼캐리어의 자리로 정한다.
//     센터 밑: 받는 시각과 앞으로 간 거리가 볼캐리어의 출발 깊이의 직선이다 (깊게 설수록 늦게, 더 앞에서 받는다). 직선은 실제 런이 있는 깊이 안에서만 쓴다.
//     샷건: 세 자리의 값을 볼캐리어의 좌우 자리(공에서 플레이의 방향으로 잰 것)에 따라 곧게 잇는다. 건너가는 백(플레이의 반대쪽), 피스톨(쿼터백의 줄), 플레이 쪽 백.
//       세 자리 사이에는 실제 런이 거의 없어 이은 값은 추정이다. 자리를 조금 옮기면 받는 상태도 조금만 달라지게 하려는 것이다.
//   받는 자리 = 출발점 + (lateralShare × 겨냥점까지의 좌우 거리, forward). 받을 때의 속도는 speed.
//   길: 출발점에서 받는 자리까지 곧게 간다 (실제 런의 핸드오프까지의 길은 거의 곧다: 간 길이 ÷ 곧은 거리의 중앙값 1.01). 그래서 받을 때의 방향은 그 길의 방향이고,
//     겨냥점은 받는 자리를 옮겨서 방향을 정한다 (겨냥점이 바깥이면 더 옆으로 받는다). 실제의 방향도 겨냥점 쪽보다 8~17도 더 옆이다.
//     N21은 끝에서 겨냥점을 향하게 꺾었고, 그러면 넓은 런에서 옆 가속이 러닝백의 한계를 넘는다 (N22에서 고침).
//   길 위의 속도: 엔진의 운동 한계와 같은 꼴 dv/dt = f × a0 × (1 − v / v0), f ≤ 1. 서 있다가 출발하는 시각과 f를
//     "받는 시각에 받는 자리에 닿고, 마지막 0.1초의 평균 속도가 speed"가 되게 푼다. 길이 길어 모자라면 speed에 닿은 뒤 그 속도로 간다.
//     길이 짧아 f가 1을 넘어야 하면 f = 1에서 닿는 속도까지만 낸다 (속도를 내려 한계를 지킨다).
//     길이 길어 speed로는 제때 닿지 못하면 한계까지 가속해 더 빠른 속도로 간다 (받는 시각과 자리를 지키고 속도를 올린다).
//   플레이의 방향은 겨냥점이 공의 어느 쪽인가로 정한다 (겨냥점이 공과 같은 줄이면 볼캐리어가 선 쪽의 반대).
// 값은 맞추는 쪽 절반의 실제 런에서 쟀고 엔진을 돌려 고르지 않았다: node src/handoff_fit.ts (params/run_handoff.json).
// N21의 스크립트(handoffScriptN21)는 그때의 숫자를 다시 내려고 남겼다 (종류 넷을 볼캐리어의 깊이와 좌우로 가르고, 좌우와 앞뒤를 따로 만든 곡선).
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { rng } from "./protection.ts";
import { quantileDraw } from "./run.ts";

/** 공을 받을 때의 상태: 시각(초), 앞으로 간 거리, 겨냥점까지의 좌우 거리 가운데 옆으로 간 비율, 속도. */
export interface HandoffState { time: number; forward: number; lateralShare: number; speed: number }
export interface HandoffRule {
  qbUnderCenter: number;   // 쿼터백이 스크리미지 라인에서 이만큼 안에 있으면 센터 밑 (손으로 그린 작전에서. 실제 자료는 대형 표시)
  /** 센터 밑: depth에서의 값과 깊이 1야드마다의 기울기. 깊이는 depthMin(가장 깊음)과 depthMax 사이로 자른다. */
  underCenter: HandoffState & { depth: number; timePerYard: number; forwardPerYard: number; depthMin: number; depthMax: number };
  /** 샷건: 좌우 자리(side. 플레이의 방향이 +)의 차례로 건너가는 백, 피스톨, 플레이 쪽 백. */
  shotgun: (HandoffState & { side: number })[];
}
/** params/run_handoff.json과 같은 값 (테스트가 묶어 둠). */
export const DEFAULT_HANDOFF: HandoffRule = { qbUnderCenter: 2.5,
  underCenter: { depth: -7, time: 1.31, forward: 2.43, lateralShare: 0.67, speed: 4.69, timePerYard: -0.118, forwardPerYard: -0.206, depthMin: -8.2, depthMax: -5.4 },
  shotgun: [{ side: -2.49, time: 1.1, forward: 1.11, lateralShare: 0.36, speed: 4.25 }, { side: 0, time: 1.2, forward: 1.81, lateralShare: 0.43, speed: 4.7 }, { side: 2.44, time: 1.2, forward: 1.08, lateralShare: 0.22, speed: 2.82 }] };
/** 공을 받는 자리가 스크리미지 라인에서 적어도 이만큼 뒤에 있게 한다 (출발이 아주 얕은 볼캐리어). */
export const MIN_HANDOFF_DEPTH = 1;
/** 플레이의 방향(+1 오른쪽): 겨냥점이 공의 어느 쪽인가. 같은 줄이면 볼캐리어가 선 쪽의 반대, 그것도 없으면 오른쪽. */
export const playDirOf = (start: Vec, aim: Vec, ballX: number): number => Math.sign(aim.x - ballX) || -Math.sign(start.x - ballX) || 1;

/** 이 볼캐리어가 공을 받을 때의 상태 (자르거나 잇기 전의 받는 시각은 0.1초로 반올림하지 않은 값). */
export function handoffStateOf(start: Vec, aim: Vec, ballX: number, shotgun: boolean, rule: HandoffRule = DEFAULT_HANDOFF): HandoffState {
  if (!shotgun) { const u = rule.underCenter, d = Math.min(u.depthMax, Math.max(u.depthMin, start.y)) - u.depth;
    return { time: u.time + u.timePerYard * d, forward: u.forward + u.forwardPerYard * d, lateralShare: u.lateralShare, speed: u.speed }; }
  const g = rule.shotgun, x = playDirOf(start, aim, ballX) * (start.x - ballX);
  if (x <= g[0].side) return g[0];
  for (let i = 1; i < g.length; i++) if (x <= g[i].side) { const a = g[i - 1], b = g[i], f = (x - a.side) / (b.side - a.side), mix = (k: keyof HandoffState) => a[k] + (b[k] - a[k]) * f;
    return { time: mix("time"), forward: mix("forward"), lateralShare: mix("lateralShare"), speed: mix("speed") }; }
  return g[g.length - 1];
}

/** 길 위에서 간 거리: 제자리에서 f × a0 × (1 − v / v0)로 tau초 동안 가속. */
const envDist = (tau: number, f: number, lim: MotionLimits) => { const k = (f * lim.a0) / lim.v0; return tau <= 0 ? 0 : lim.v0 * tau - (lim.v0 / k) * (1 - Math.exp(-k * tau)); };
/** 마지막 0.1초의 평균 속도가 v가 되는 가속 시간 (가속 계수 f). */
const envTime = (v: number, f: number, lim: MotionLimits) => { const k = (f * lim.a0) / lim.v0; return -Math.log(((lim.v0 - v) * 0.1 * k) / (lim.v0 * (Math.exp(0.1 * k) - 1))) / k; };
const bisect = (g: (x: number) => number, lo: number, hi: number) => { for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (g(m) > 0) hi = m; else lo = m; } return (lo + hi) / 2; };
/**
 * 길이 L의 길을 T초에 가서 마지막 0.1초의 평균 속도가 v가 되게 하는 "시각 → 간 거리". 가속은 운동 한계 안(f ≤ 1)이다.
 * capped: 길이 짧아 v에 닿지 못해 속도를 내렸는가. cruise: 길이 길어 v에 닿은 뒤 그 속도로 갔는가.
 */
export function speedProfile(L: number, T: number, v: number, lim: MotionLimits): { at: (t: number) => number; f: number; wait: number; speed: number; capped: boolean; cruise: boolean } {
  const F_MIN = 0.02, distAt = (f: number, vv: number) => envDist(envTime(vv, f, lim), f, lim); // f가 작을수록 오래, 멀리 간다
  if (L < 1e-6) return { at: () => 0, f: 0, wait: T, speed: 0, capped: true, cruise: false };
  if (distAt(1, v) > L) { // 길이 짧다: 한계까지 가속해도 v에 닿기 전에 받는 자리에 온다 → 닿는 속도까지만
    const vv = bisect((x) => distAt(1, x) - L, 0.05, v), tau = envTime(vv, 1, lim), wait = Math.max(0, T - tau);
    return { at: (t) => Math.min(L, envDist(t - wait, 1, lim)), f: 1, wait, speed: vv, capped: true, cruise: false };
  }
  const f = distAt(F_MIN, v) < L ? F_MIN : bisect((x) => L - distAt(x, v), F_MIN, 1), tau = envTime(v, f, lim);
  if (tau <= T) return { at: (t) => Math.min(L, envDist(t - (T - tau), f, lim)), f, wait: T - tau, speed: v, capped: false, cruise: false };
  // 길이 길다: 처음부터 가속해 v에 닿은 뒤 그 속도로 간다. 가속 계수가 클수록 멀리 간다
  const t1 = (g: number) => (-Math.log(1 - v / lim.v0) * lim.v0) / (g * lim.a0), cruiseDist = (g: number) => envDist(Math.min(T, t1(g)), g, lim) + v * Math.max(0, T - t1(g));
  if (cruiseDist(1) >= L) { const g = bisect((x) => cruiseDist(x) - L, f, 1), tc = t1(g), d1 = envDist(tc, g, lim);
    return { at: (t) => Math.min(L, t <= tc ? envDist(t, g, lim) : d1 + v * (t - tc)), f: g, wait: 0, speed: v, capped: false, cruise: true }; }
  // 그래도 모자라다 (받는 자리가 멀다): 한계까지 가속해 v보다 빠른 속도에 닿은 뒤 그 속도로 간다. 받는 시각과 자리를 지키고 속도를 올린다 (실제로도 멀리 가서 받는 런이 더 빠르다)
  const tv = (w: number) => (-Math.log(1 - w / lim.v0) * lim.v0) / lim.a0, fast = (w: number) => envDist(Math.min(T, tv(w)), 1, lim) + w * Math.max(0, T - tv(w)), vTop = lim.v0 * (1 - Math.exp((-lim.a0 * T) / lim.v0));
  if (fast(vTop) < L) { const full = envDist(T, 1, lim); return { at: (t) => (L * envDist(t, 1, lim)) / full, f: L / full, wait: 0, speed: (vTop * L) / full, capped: false, cruise: true }; } // 한계로도 닿지 못하는 자리 (손으로 그린 작전에서는 생기지 않는다): 같은 꼴을 늘린다
  const w = bisect((x) => fast(x) - L, v, vTop), tc = tv(w), d1 = envDist(tc, 1, lim);
  return { at: (t) => Math.min(L, t <= tc ? envDist(t, 1, lim) : d1 + w * (t - tc)), f: 1, wait: 0, speed: w, capped: false, cruise: true };
}

/** 받는 상태의 퍼짐 (N30): 실제 런의 "실제 − 규칙의 값"의 분위 열한 개(0, 10, …, 100%). 시각(초), 플레이의 방향으로 간 좌우 거리, 앞으로 간 거리, 속도. */
export interface HandoffSpread { time: number[]; lateral: number[]; forward: number[]; speed: number[] }
/** 분위의 자리 (N31). 끝의 1%를 따로 이어서, 가장 끝의 런이 드문 만큼만 드물게 나온다. */
export const SPREAD_P = [0, 0.005, 0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99, 0.995, 1];
/** params/run_handoff.json의 state_spread와 같은 값 (테스트가 묶어 둠). 맞추는 쪽 절반의 실제 런에서 쟀고 엔진을 돌려 고르지 않았다. */
export const HANDOFF_SPREAD: { underCenter: HandoffSpread; shotgun: HandoffSpread } = {
  underCenter: { time: [-0.82, -0.58, -0.48, -0.29, -0.2, -0.11, -0.06, -0.03, 0.01, 0.04, 0.07, 0.11, 0.17, 0.22, 0.3, 0.37, 1.21], lateral: [-5.9, -4.39, -3.86, -2.61, -1.99, -1.4, -0.93, -0.58, -0.28, 0.01, 0.31, 0.66, 1.27, 1.92, 2.76, 3.16, 4.47], forward: [-6.74, -2.47, -2.37, -1.72, -1.03, -0.56, -0.3, -0.09, 0.08, 0.26, 0.44, 0.63, 0.9, 1.16, 1.85, 2.07, 2.76], speed: [-3.97, -2.23, -1.98, -1.29, -1.02, -0.67, -0.39, -0.22, 0, 0.18, 0.42, 0.72, 1.03, 1.35, 1.99, 2.19, 3.02] },
  shotgun: { time: [-0.73, -0.57, -0.5, -0.33, -0.21, -0.12, -0.1, -0.02, 0, 0, 0.09, 0.1, 0.2, 0.3, 0.4, 0.45, 1.22], lateral: [-10.83, -2.39, -1.86, -1.47, -1.13, -0.75, -0.44, -0.22, -0.05, 0.1, 0.36, 0.57, 0.87, 1.19, 2.9, 3.91, 5.75], forward: [-1.92, -1.83, -1.66, -1.1, -0.93, -0.7, -0.47, -0.26, -0.07, 0.09, 0.21, 0.43, 0.72, 0.97, 1.51, 1.84, 2.15], speed: [-4.17, -3.68, -3.25, -2.31, -1.53, -0.89, -0.45, -0.2, -0.02, 0.17, 0.39, 0.68, 1.2, 1.57, 2.39, 2.77, 3.22] } };
/** N30의 표: 분위 0, 10, …, 100%. 0%와 100%는 가장 끝의 런이라, 곧게 이으면 양 끝이 실제보다 자주 나온다 (좌우의 표준편차: 센터 밑 실제 1.34, 표 1.76. 샷건 1.04, 2.40야드). N31에서 위의 표로 바꾸었고, 그때의 숫자를 다시 내는 데만 쓴다. */
export const HANDOFF_SPREAD_N30: { underCenter: HandoffSpread; shotgun: HandoffSpread } = {
  underCenter: { time: [-0.82, -0.2, -0.11, -0.06, -0.03, 0.01, 0.04, 0.07, 0.11, 0.17, 1.21], lateral: [-5.9, -1.99, -1.4, -0.93, -0.58, -0.28, 0.01, 0.31, 0.66, 1.27, 4.47], forward: [-6.74, -1.03, -0.56, -0.3, -0.09, 0.08, 0.26, 0.44, 0.63, 0.9, 2.76], speed: [-3.97, -1.02, -0.67, -0.39, -0.22, 0, 0.18, 0.42, 0.72, 1.03, 3.02] },
  shotgun: { time: [-0.73, -0.21, -0.12, -0.1, -0.02, 0, 0, 0.09, 0.1, 0.2, 1.22], lateral: [-10.83, -1.13, -0.75, -0.44, -0.22, -0.05, 0.1, 0.36, 0.57, 0.87, 5.75], forward: [-1.92, -0.93, -0.7, -0.47, -0.26, -0.07, 0.09, 0.21, 0.43, 0.72, 2.15], speed: [-4.17, -1.53, -0.89, -0.45, -0.2, -0.02, 0.17, 0.39, 0.68, 1.2, 3.22] } };
/** 분위의 자리 p와 값 q를 곧게 이은 분포에서 u(0~1)에 맞는 값. p의 바깥은 끝의 값. */
export const quantileAt = (p: number[], q: number[], u: number): number => { if (u <= p[0]) return q[0]; for (let i = 1; i < p.length; i++) if (u <= p[i]) return q[i - 1] + ((q[i] - q[i - 1]) * (u - p[i - 1])) / (p[i] - p[i - 1]); return q[q.length - 1]; };
/** lateral: 좌우만 (기본값. N30에서 넣고 N31에서 표의 끝을 고침). all: 넷 모두 따로 뽑음 (받아들이지 않음). none: 퍼짐 없음 (N22~N29의 숫자). n30, n30_all: N30의 표로 좌우만(그때의 기본값), 넷 모두(P4). */
export type SpreadKind = "lateral" | "all" | "none" | "n30" | "n30_all";
/** 손으로 그린 런의 기본값 (N30). params/run_handoff.json의 state_spread.default와 같다. */
export const DEFAULT_HANDOFF_SPREAD: SpreadKind = "lateral";
/** 명령줄에서: --no-handoff-spread(퍼짐을 끔. N22~N29의 숫자가 다시 나온다), --handoff-spread=lateral|all|none|n30|n30_all (n30: N30의 숫자가 다시 나온다). 없으면 undefined(기본값). */
export const spreadArg = (argv: string[] = process.argv): SpreadKind | undefined => { if (argv.includes("--no-handoff-spread")) return "none"; const v = argv.find((a) => a.startsWith("--handoff-spread="))?.slice(17); if (v !== undefined && !["lateral", "all", "none", "n30", "n30_all"].includes(v)) throw new Error(`--handoff-spread는 lateral, all, none, n30, n30_all: ${v}`); return v as SpreadKind | undefined; };

/** spread와 seed를 함께 주면 받는 상태를 시드마다 퍼지게 한다. 난수는 엔진의 것과 다른 줄기라 같은 시드의 블록과 태클의 주사위는 그대로다. */
export interface HandoffOptions { shotgun: boolean; lim: MotionLimits; spread?: SpreadKind; seed?: number }
/**
 * 스냅에서 핸드오프까지 0.1초 간격의 볼캐리어의 자리. start와 aim은 y가 스크리미지 라인 기준(공격 쪽이 −)인 좌표, ballX는 같은 좌표에서 공의 좌우 자리. 첫 점이 스냅이다.
 * 받는 시각은 0.1초로 반올림하지 않는다: 받는 자리에는 규칙의 시각에 닿고, 그 뒤 다음 0.1초 눈금까지는 받을 때의 속도로 같은 길을 곧게 더 간다 (엔진은 마지막 점에서 넘겨받는다).
 * 백의 깊이나 자리를 조금 옮겨 받는 시각이 눈금을 넘어가도 넘겨받는 자리와 속도가 이어진다 (반올림하면 넘겨받는 때가 0.1초씩 뛰어 결과가 갈렸다. N22).
 */
export function handoffScript(start: Vec, aim: Vec, ballX: number, opt: HandoffOptions, rule: HandoffRule = DEFAULT_HANDOFF): Vec[] {
  const st = handoffStateOf(start, aim, ballX, opt.shotgun, rule);
  const H = handoffSpot(start, aim, st);
  if (!opt.spread || opt.spread === "none" || opt.seed === undefined) return straightScript(start, H, st.time, st.speed, opt.lim);
  const r = rng((opt.seed * 2654435761 + 54321) >>> 0), u = [r(), r(), r(), r()], old = opt.spread === "n30" || opt.spread === "n30_all", T = old ? HANDOFF_SPREAD_N30 : HANDOFF_SPREAD, q = opt.shotgun ? T.shotgun : T.underCenter, all = opt.spread === "all" || opt.spread === "n30_all";
  const draw = (a: number[], v: number) => (old ? quantileDraw(a, v) : quantileAt(SPREAD_P, a, v));
  H.x += playDirOf(start, aim, ballX) * draw(q.lateral, u[0]);
  if (all) H.y = start.y + Math.min(H.y - start.y + draw(q.forward, u[1]), Math.max(0, -start.y - MIN_HANDOFF_DEPTH));
  return straightScript(start, H, all ? Math.max(0.3, st.time + draw(q.time, u[2])) : st.time, all ? Math.min(0.95 * opt.lim.v0, Math.max(0.3, st.speed + draw(q.speed, u[3]))) : st.speed, opt.lim);
}
/** 출발점에서 받는 자리 H까지 곧게, 시각 T에 닿고 마지막 0.1초의 속도가 speed가 되게 간다 (handoffScript의 길. N30의 나눔도 쓴다). */
export function straightScript(start: Vec, H: Vec, T: number, speed: number, lim: MotionLimits): Vec[] {
  const n = Math.max(2, Math.ceil(T / 0.1 - 1e-6)), L = Math.hypot(H.x - start.x, H.y - start.y), prof = speedProfile(L, T, speed, lim), out: Vec[] = [];
  const u = L > 1e-9 ? { x: (H.x - start.x) / L, y: (H.y - start.y) / L } : { x: 0, y: 1 };
  for (let k = 0; k <= n; k++) { const t = k * 0.1, d = t < T ? Math.min(L, prof.at(t)) : L + prof.speed * (t - T); out.push({ x: start.x + u.x * d, y: start.y + u.y * d }); }
  return out;
}
/** 공을 받는 자리 (규칙의 시각에 닿는 곳). */
export function handoffSpot(start: Vec, aim: Vec, st: HandoffState): Vec {
  return { x: start.x + st.lateralShare * (aim.x - start.x), y: start.y + Math.min(st.forward, Math.max(0, -start.y - MIN_HANDOFF_DEPTH)) };
}

// ---- N21의 스크립트 (그때의 숫자를 다시 내는 데만 쓴다) ----

export interface HandoffStateN21 { time: number; forward: number; lateralShare: number; lateralShift: number; speed: number }
export interface HandoffRuleN21 { depthSplit: number; sideSplit: number; underCenter: HandoffStateN21; shotgunAcross: HandoffStateN21; shotgunCenter: HandoffStateN21; shotgunPlaySide: HandoffStateN21 }
/** params/run_handoff.json의 n21과 같은 값 (테스트가 묶어 둠). */
export const N21_HANDOFF: HandoffRuleN21 = { depthSplit: -6, sideSplit: 1,
  underCenter: { time: 1.3, forward: 2.5, lateralShare: 0.6, lateralShift: 0, speed: 4.69 },
  shotgunAcross: { time: 1.1, forward: 1.11, lateralShare: 0.36, lateralShift: 0, speed: 4.24 },
  shotgunCenter: { time: 1.0, forward: 2.17, lateralShare: 0.39, lateralShift: 0, speed: 4.68 },
  shotgunPlaySide: { time: 1.2, forward: 0.48, lateralShare: 0, lateralShift: -0.78, speed: 2.94 } };

export type HandoffKind = "underCenter" | "shotgunAcross" | "shotgunCenter" | "shotgunPlaySide";
export function handoffKindOf(start: Vec, aim: Vec, ballX: number, rule: HandoffRuleN21 = N21_HANDOFF): HandoffKind {
  if (start.y <= rule.depthSplit) return "underCenter";
  const x0 = playDirOf(start, aim, ballX) * (start.x - ballX);
  return x0 < -rule.sideSplit ? "shotgunAcross" : x0 > rule.sideSplit ? "shotgunPlaySide" : "shotgunCenter";
}
/** 스냅에서 핸드오프까지 0.1초 간격의 볼캐리어의 자리. start와 aim은 y가 스크리미지 라인 기준(공격 쪽이 −)인 좌표, ballX는 같은 좌표에서 공의 좌우 자리. 첫 점이 스냅, 마지막 점이 공을 받는 자리다. */
export function handoffScriptN21(start: Vec, aim: Vec, ballX: number, rule: HandoffRuleN21 = N21_HANDOFF): Vec[] {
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
