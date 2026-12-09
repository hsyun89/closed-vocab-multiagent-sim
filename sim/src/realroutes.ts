// 실제 루트 표본을 읽어 "코치가 그린 선"에 해당하는 꺾은선으로 바꾼다. tempo_fit.ts와 replay.ts가 같이 쓴다.
import { readFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import type { CompiledRoute } from "./route.ts";
import { followPath, loadLimits } from "./sim.ts";
import { Path, type Effort } from "./kinematics.ts";
import { rdp } from "./rdp.ts";

export const root = new URL("../../", import.meta.url);
export const localPath = (rel: string) => new URL(rel, root).pathname.replace(/^\/(\w:)/, "$1");
export const limits = loadLimits(localPath("params/l0_kinematics.json"));

const EPS = 0.75, STOP_SPEED = 2.0, EXTEND = 15, ONSET_SPEED = 1.5;
/** 보통 루트에서 속도가 ONSET_SPEED를 넘는 시각의 중앙값(초). 이보다 늦은 만큼을 지연 출발로 본다. */
export const TYPICAL_ONSET = 0.55;

export interface RealItem {
  label: string; group: string; real: Vec[]; route: CompiledRoute; vertices: number;
  duration: number; onset: number; heldOut: boolean;
}

export function loadRealRoutes(file = localPath("data/derived/routes_sample.json")): RealItem[] {
  const raw: { route: string; group: string; pts: [number, number][]; speed: number[] }[] = JSON.parse(readFileSync(file, "utf8"));
  const out: RealItem[] = [];
  raw.forEach((r, k) => {
    const real = r.pts.map(([depth, o]) => ({ x: o, y: depth }));
    const idx = rdp(real, EPS);
    const points = idx.map((i) => ({ ...real[i] }));
    if (points.length < 2 || new Path(points).length < 1) return;
    const stopAtEnd = r.speed[r.speed.length - 1] < STOP_SPEED;
    if (!stopAtEnd) {
      // 계속 달리는 루트는 마지막 방향으로 선을 늘려 둔다 (관측이 끝난 뒤에도 달리므로)
      const a = points[points.length - 2], b = points[points.length - 1];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      points[points.length - 1] = { x: b.x + ((b.x - a.x) / L) * EXTEND, y: b.y + ((b.y - a.y) / L) * EXTEND };
    }
    let on = r.speed.findIndex((s) => s >= ONSET_SPEED);
    if (on < 0) on = r.speed.length;
    out.push({ label: r.route, group: r.group, real, route: { points, stopAtEnd, openEnd: !stopAtEnd }, vertices: idx.length,
      duration: (real.length - 1) * 0.1, onset: on * 0.1, heldOut: k % 2 === 1 });
  });
  return out;
}

/** 코치가 "늦게 출발"로 표시했을 값. 1초 넘게 늦은 루트만, 0.25초 단위로. */
export function explicitDelay(item: RealItem): number {
  return item.onset >= 1.0 ? Math.round((item.onset - TYPICAL_ONSET) / 0.25) * 0.25 : 0;
}

export function simPositions(item: RealItem, effort: Effort): Vec[] {
  return followPath(item.route, limits[item.group], effort, item.duration).map((f) => f.pos);
}

/** 같은 시각 위치 오차의 평균(야드) */
export function positionError(item: RealItem, effort: Effort): number {
  const sim = simPositions(item, effort);
  let s = 0;
  for (let i = 0; i < item.real.length; i++) s += Math.hypot(sim[i].x - item.real[i].x, sim[i].y - item.real[i].y);
  return s / item.real.length;
}

export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export const quantile = (v: number[], p: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
