import type { Vec } from "./types.ts";

/** Ramer-Douglas-Peucker 선 단순화. 그린 선이나 궤적을 꺾은선으로 줄인다. 남는 점의 인덱스를 돌려준다. */
export function rdp(pts: Vec[], eps: number): number[] {
  const keep = new Set([0, pts.length - 1]);
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const sx = pts[b].x - pts[a].x, sy = pts[b].y - pts[a].y, L = Math.hypot(sx, sy);
    let best = -1, bd = eps;
    for (let i = a + 1; i < b; i++) {
      const rx = pts[i].x - pts[a].x, ry = pts[i].y - pts[a].y;
      const d = L > 1e-9 ? Math.abs(sx * ry - sy * rx) / L : Math.hypot(rx, ry);
      if (d > bd) { bd = d; best = i; }
    }
    if (best >= 0) { keep.add(best); stack.push([a, best], [best, b]); }
  }
  return [...keep].sort((x, y) => x - y);
}
