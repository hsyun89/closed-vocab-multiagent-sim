import type { Vec } from "./types.ts";
import type { PlayerTrace } from "./sim.ts";

function distToSegment(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 > 1e-12 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export interface RouteFidelity {
  slot: string; label?: string;
  maxDeviation: number;        // 그린 선에서 가장 멀리 벗어난 거리(야드)
  breakTimes: number[];        // 각 꺾는 지점에 가장 가까워진 시각(초)
  breakMiss: number[];         // 그때 꺾는 지점과의 거리(야드)
  topSpeed: number;
}

/** 의도 충실도: 시뮬레이션 궤적이 그린 루트를 얼마나 따랐는가 */
export function routeFidelity(p: PlayerTrace): RouteFidelity | null {
  if (!p.route) return null;
  const pts = p.route.points;
  let maxDev = 0;
  for (const f of p.frames) {
    let d = Infinity;
    for (let i = 1; i < pts.length; i++) d = Math.min(d, distToSegment(f.pos, pts[i - 1], pts[i]));
    maxDev = Math.max(maxDev, d);
  }
  const breakTimes: number[] = [], breakMiss: number[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    let best = p.frames[0], bd = Infinity;
    for (const f of p.frames) { const d = Math.hypot(f.pos.x - pts[i].x, f.pos.y - pts[i].y); if (d < bd) { bd = d; best = f; } }
    breakTimes.push(best.t); breakMiss.push(bd);
  }
  return { slot: p.slot, label: p.label, maxDeviation: maxDev, breakTimes, breakMiss, topSpeed: Math.max(...p.frames.map((f) => f.speed)) };
}
