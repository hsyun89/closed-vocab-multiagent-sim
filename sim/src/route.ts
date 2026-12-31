import type { FieldSetup, RouteTask, Vec } from "./types.ts";
import { NFL_FIELD } from "./field.ts";

export interface CompiledRoute {
  points: Vec[];        // 꺾은선. points[0]은 정렬 위치
  stopAtEnd: boolean;   // 마지막 점에서 멈추는가 (settle)
  openEnd: boolean;     // 마지막 구간이 길이 없이 계속 달리는 구간인가
}

const OPEN_END = 40;      // 길이가 없는 마지막 구간은 이만큼 이어서 달린다
const SETTLE_LENGTH = 1.5;
const SIDELINE_MARGIN = 1;

/** 루트 모양을 필드 좌표의 꺾은선으로 바꾼다. 바깥(+)은 볼에서 멀어지는 쪽이다. */
export function compileRoute(task: RouteTask, start: Vec, setup: FieldSetup, field = NFL_FIELD, settleLength = SETTLE_LENGTH): CompiledRoute {
  const outSign = start.x >= setup.ballX ? 1 : -1;
  const dir = (deg: number): Vec => {
    const r = (deg * Math.PI) / 180;
    return { x: Math.sin(r) * outSign, y: Math.cos(r) };
  };
  const pts: Vec[] = [{ ...start }];
  const push = (d: Vec, len: number) => {
    const last = pts[pts.length - 1];
    // 사이드라인을 넘지 않도록 구간을 자른다
    let L = len;
    if (d.x > 1e-9) L = Math.min(L, (field.width - SIDELINE_MARGIN - last.x) / d.x);
    if (d.x < -1e-9) L = Math.min(L, (SIDELINE_MARGIN - last.x) / d.x);
    if (L > 1e-6) pts.push({ x: last.x + d.x * L, y: last.y + d.y * L });
  };

  const breaks = task.shape.breaks ?? [];
  const stemDir = dir(task.shape.stem.directionDeg ?? 0);
  const targetY = (task.depthReference ?? "los") === "los" ? setup.losY + task.shape.stem.depth : start.y + task.shape.stem.depth;
  const stemLen = breaks.length === 0 ? OPEN_END : Math.max(0, (targetY - start.y) / stemDir.y);
  push(stemDir, stemLen);

  let stopAtEnd = false;
  let openEnd = breaks.length === 0;
  breaks.forEach((b, i) => {
    const isLast = i === breaks.length - 1;
    const len = b.length ?? (b.settle ? settleLength : OPEN_END);
    push(dir(b.directionDeg), len);
    if (isLast && b.settle) stopAtEnd = true;
    if (isLast) openEnd = b.length === undefined && !b.settle;
  });
  return { points: pts, stopAtEnd, openEnd };
}
