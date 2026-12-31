// N56: 작전의 "컷백 허용"(allowCutback)을 엔진이 읽는 네 가지 방법. 허용하지 않은 작전은 건드리지 않는다. 기본값은 inside:0.5 (N58, DEFAULT_RUN_RULE.lane). 읽지 않던 때의 숫자는 --no-lane.
//   off(A): 공을 받은 뒤 겨냥점의 항을 끈다. inside(B): 겨냥점의 바깥으로 빗나가는 것만 벌한다.
//     inside:f(N57의 D): 거기에 더해, 겨냥점의 깊이에 닿기 전까지 방향을 바꾸는 것을 아끼는 무게(wInertia)에 f를 곱한다. inside:f:blind(대조 X)는 그동안 수비수의 항도 끈다.
//   pick(L0, L): 공을 받는 순간 라인을 넘을 구멍을 뽑아 겨냥점의 좌우를 그리로 옮긴다. 달리는 식(run.ts의 chooseHeading)은 그대로다.
// 구멍마다의 점수는 항의 합이고, 무게는 실제 존 런의 맞추는 절반에서 조건부 로짓으로 맞춘다 (cutback.ts).
// 좌표는 플레이의 방향이 +가 되게 뒤집고 공(센터)을 0으로 한다. 이 파일은 엔진과 맞추기가 함께 쓴다.
import type { Vec } from "./types.ts";
import { rng } from "./protection.ts";

/** 작전에서 읽는 것: 플레이의 방향, 공의 좌우, 컷백을 허용하는가. seed: 구멍을 뽑는 난수의 줄기 (블록과 태클의 난수와 따로다. 없으면 점수가 가장 높은 구멍). */
export interface LanePlay { dir: number; ballX: number; cutback: boolean; seed?: number }
export const LANE_TERMS = ["in", "out", "back", "ball", "free", "blocked", "mates"] as const;
export type LaneTerm = (typeof LANE_TERMS)[number];
export type LaneRule = { kind: "off" } | { kind: "inside"; turn?: number; blind?: boolean } | { kind: "pick"; w: LaneWeights };
export type LaneWeights = Partial<Record<LaneTerm, number>>;
export const LANE = { from: -7, count: 27, scale: 1.5, depth: 0.5, lead: 0.3, blocked: 1.2, minForward: 3, side: 1 }; // 돌리기 전에 고정한 값 (맞추지 않음)
export const LANES = Array.from({ length: LANE.count }, (_, i) => LANE.from + i);

interface Body { pos: Vec; vel: Vec }
/** 구멍마다 항의 값. aimX는 작전의 겨냥점의 좌우(뒤집지 않은 좌표). */
export function laneTerms(c: Body, defenders: Body[], blockers: Vec[], aimX: number, p: LanePlay): Record<LaneTerm, number[]> {
  const nx = (x: number) => p.dir * (x - p.ballX), aim = nx(aimX), ball = nx(c.pos.x) + (p.dir * c.vel.x * Math.max(0, -c.pos.y)) / Math.max(c.vel.y, LANE.minForward);
  const D = defenders.map((d) => ({ x: nx(d.pos.x + LANE.lead * d.vel.x), y: d.pos.y + LANE.lead * d.vel.y, b: blockers.some((b) => Math.hypot(b.x - d.pos.x, b.y - d.pos.y) < LANE.blocked) })), B = blockers.map((b) => ({ x: nx(b.x), y: b.y }));
  const near = (q: { x: number; y: number }[], x: number) => q.reduce((a, o) => a + Math.exp(-Math.hypot(o.x - x, o.y - LANE.depth) / LANE.scale), 0), free = D.filter((d) => !d.b), held = D.filter((d) => d.b);
  return { in: LANES.map((x) => Math.max(0, aim - x)), out: LANES.map((x) => Math.max(0, x - aim)), back: LANES.map((x) => (x < 0 ? 1 : 0)), ball: LANES.map((x) => Math.abs(x - ball)),
    free: LANES.map((x) => near(free, x)), blocked: LANES.map((x) => near(held, x)), mates: LANES.map((x) => near(B, x)) };
}
/** 구멍마다의 확률 (점수의 지수에 비례). ok가 false인 구멍은 0. */
export function laneProbs(t: Record<LaneTerm, number[]>, w: LaneWeights, ok: (i: number) => boolean = () => true): number[] {
  const u = LANES.map((_, j) => (ok(j) ? LANE_TERMS.reduce((a, k) => a + (w[k] ?? 0) * t[k][j], 0) : -Infinity)), m = Math.max(...u), e = u.map((x) => Math.exp(x - m)), s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
}
/** 넘을 자리의 좌우 (뒤집지 않은 좌표). seed가 없으면 가장 높은 구멍의 가운데. */
export function pickLane(c: Body, defenders: Body[], blockers: Vec[], aimX: number, p: LanePlay, w: LaneWeights, xMin = -Infinity, xMax = Infinity): number {
  const at = (x: number) => p.ballX + p.dir * x, ok = (i: number) => at(LANES[i]) >= xMin + LANE.side && at(LANES[i]) <= xMax - LANE.side;
  const pr = laneProbs(laneTerms(c, defenders, blockers, aimX, p), w, ok);
  if (p.seed === undefined) return at(LANES[pr.indexOf(Math.max(...pr))]);
  const r = rng((p.seed * 2654435761 + 97531) >>> 0), u = r(), v = r();
  let s = 0, i = 0; for (; i < pr.length - 1; i++) { s += pr[i]; if (u < s) break; } while (!ok(i)) i--;
  return at(LANES[i] + v - 0.5);
}
/** 명령줄: --lane=off (A), --lane=inside (B), --lane=inside:0.5 (N57의 D), --lane=pick:무게 일곱 (LANE_TERMS의 차례. L0은 뒤의 셋이 0), --no-lane (끔. N57까지의 기본값). 없으면 기본값 그대로. */
export function laneArg(argv: string[] = process.argv): { lane?: LaneRule } {
  if (argv.includes("--no-lane")) return { lane: undefined };
  const v = argv.find((a) => a.startsWith("--lane="))?.slice(7); if (v === undefined) return {};
  if (v === "off" || v === "inside") return { lane: { kind: v } };
  if (v.startsWith("inside:")) { const [f, b] = v.slice(7).split(":"), turn = +f; if (!f || !(turn >= 0) || (b !== undefined && b !== "blind")) throw new Error(`--lane=inside:f[:blind]의 f는 0 이상: ${v}`); return { lane: { kind: "inside", turn, ...(b ? { blind: true } : {}) } }; }
  const w = v.startsWith("pick:") ? v.slice(5).split(",").map(Number) : [];
  if (w.length !== LANE_TERMS.length || w.some((x) => !Number.isFinite(x))) throw new Error(`--lane은 off, inside, pick:${LANE_TERMS.join(",")} 가운데 하나: ${v}`);
  return { lane: { kind: "pick", w: Object.fromEntries(LANE_TERMS.map((k, i) => [k, w[i]])) } };
}
