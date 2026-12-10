import type { Frame, PlayerTrace, SimResult } from "./sim.ts";

export interface SvgExtras { rushers?: PlayerTrace[]; defenders?: PlayerTrace[]; ball?: Frame[]; throwTime?: number; arriveTime?: number; note?: string; highlight?: string }
import { NFL_FIELD } from "./field.ts";

/** 시뮬레이션 결과를 위에서 본 그림으로 그린다. 점선은 그린 루트, 실선은 실제로 뛴 궤적, 점은 1초 간격. */
export function renderSvg(r: SimResult, title: string, extra: SvgExtras = {}): string {
  const S = 14, back = 9, ahead = 20, W = NFL_FIELD.width;
  const X = (x: number) => (x * S).toFixed(1);
  const Y = (y: number) => ((r.setup.losY + ahead - y) * S).toFixed(1);
  const o: string[] = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${(W * S).toFixed(0)}" height="${(back + ahead) * S + 30}" viewBox="0 0 ${(W * S).toFixed(0)} ${(back + ahead) * S + 30}" font-family="sans-serif">`);
  o.push(`<rect width="100%" height="100%" fill="#2e7d4f"/>`);
  for (let d = -5; d <= ahead; d += 5) {
    const y = Y(r.setup.losY + d);
    o.push(`<line x1="0" x2="${X(W)}" y1="${y}" y2="${y}" stroke="${d === 0 ? "#ffd54f" : "#ffffff"}" stroke-opacity="${d === 0 ? 0.9 : 0.35}" stroke-width="${d === 0 ? 2 : 1}"/>`);
    if (d > 0) o.push(`<text x="4" y="${(+y - 3).toFixed(1)}" fill="#fff" fill-opacity="0.6" font-size="10">+${d}</text>`);
  }
  for (const hx of [NFL_FIELD.hashLeft, NFL_FIELD.hashRight])
    for (let d = -back; d <= ahead; d++) o.push(`<line x1="${X(hx - 0.3)}" x2="${X(hx + 0.3)}" y1="${Y(r.setup.losY + d)}" y2="${Y(r.setup.losY + d)}" stroke="#fff" stroke-opacity="0.35"/>`);
  for (const p of r.players) {
    if (p.route) {
      o.push(`<polyline points="${p.route.points.map((q) => `${X(q.x)},${Y(q.y)}`).join(" ")}" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="5 4"/>`);
      o.push(`<polyline points="${p.frames.map((f) => `${X(f.pos.x)},${Y(f.pos.y)}`).join(" ")}" fill="none" stroke="#ffeb3b" stroke-width="2.5"/>`);
      for (const f of p.frames) if (f.t > 0 && Math.abs(f.t - Math.round(f.t)) < 1e-6) o.push(`<circle cx="${X(f.pos.x)}" cy="${Y(f.pos.y)}" r="3" fill="#ff7043"/>`);
    }
    if (!p.route && p.frames.length > 1) o.push(`<polyline points="${p.frames.map((f) => `${X(f.pos.x)},${Y(f.pos.y)}`).join(" ")}" fill="none" stroke="${p.slot === extra.highlight ? "#ffeb3b" : "#90caf9"}" stroke-width="${p.slot === extra.highlight ? 3.5 : 2}"/>`);
    const s = p.frames[0].pos;
    o.push(`<circle cx="${X(s.x)}" cy="${Y(s.y)}" r="7" fill="#1a237e" stroke="#fff" stroke-width="1.5"/>`);
    o.push(`<text x="${X(s.x)}" y="${(+Y(s.y) + 3.5).toFixed(1)}" fill="#fff" font-size="9" text-anchor="middle">${p.slot}</text>`);
  }
  for (const d of [...(extra.defenders ?? []), ...(extra.rushers ?? [])]) {
    o.push(`<polyline points="${d.frames.map((f) => `${X(f.pos.x)},${Y(f.pos.y)}`).join(" ")}" fill="none" stroke="#ef5350" stroke-width="2"/>`);
    for (const f of d.frames) if (f.t > 0 && Math.abs(f.t - Math.round(f.t)) < 1e-6) o.push(`<circle cx="${X(f.pos.x)}" cy="${Y(f.pos.y)}" r="2.5" fill="#b71c1c"/>`);
    const s = d.frames[0].pos;
    o.push(`<rect x="${(+X(s.x) - 7).toFixed(1)}" y="${(+Y(s.y) - 7).toFixed(1)}" width="14" height="14" fill="#b71c1c" stroke="#fff" stroke-width="1.5"/>`);
    o.push(`<text x="${X(s.x)}" y="${(+Y(s.y) + 3.5).toFixed(1)}" fill="#fff" font-size="8" text-anchor="middle">${d.slot}</text>`);
  }
  if (extra.ball && extra.throwTime !== undefined && extra.arriveTime !== undefined) {
    const fl = extra.ball.filter((f) => f.t >= extra.throwTime! - 1e-9 && f.t <= extra.arriveTime! + 1e-9);
    if (fl.length >= 2) {
      o.push(`<polyline points="${fl.map((f) => `${X(f.pos.x)},${Y(f.pos.y)}`).join(" ")}" fill="none" stroke="#8d6e63" stroke-width="2" stroke-dasharray="2 3"/>`);
      const e = fl[fl.length - 1].pos;
      o.push(`<ellipse cx="${X(e.x)}" cy="${Y(e.y)}" rx="6" ry="4" fill="#6d4c41" stroke="#fff" stroke-width="1"/>`);
    }
  }
  const by = (back + ahead) * S;
  o.push(`<rect x="0" y="${by}" width="100%" height="30" fill="#1b1b1b"/>`);
  o.push(`<text x="8" y="${by + 19}" fill="#fff" font-size="12">${title}  |  ${extra.note ?? "dashed: drawn route, solid: simulated path, dots: every 1s"}</text>`);
  o.push(`</svg>`);
  return o.join("\n");
}
