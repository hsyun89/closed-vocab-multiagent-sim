// 잡은 뒤의 달리기 (N39): 공이 도착한 순간의 자리와 속도에서 이어, 태클이나 아웃이나 터치다운까지.
// 움직임은 모두 런의 규칙(run.ts)을 그대로 부른다. 다른 것은 값뿐이다: 읽는 시간이 없고(이미 공으로 달리는 중), 라인 뒤에서도 chaseSpeed로 쫓고, 라인의 끝의 규칙(N29)을 쓰지 않는다.
// 값은 aftercatch_fit.ts가 2017 시즌의 성공한 패스에 맞춘 것이고 params/after_catch.json과 같아야 한다.
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { assignRunBlocks, DEFAULT_RUN_RULE, NO_EDGE, stepCarrier, stepRunBlocker, stepRunDefender, type DefClass, type Mover, type RunDefender, type RunRule } from "./run.ts";

export interface AfterCatchRule {
  catchDelay: number;    // 도착 뒤 이만큼은 하던 속도로 간다(초). 잡는 동작. 그동안에는 태클되지 않는다. 실제의 도착부터 잡음까지의 중앙값 (맞춘 값이 아님)
  carrierSpeed: number;  // 볼캐리어가 내는 속도 (최고 속도에 곱하는 값)
  chaseSpeed: number;    // 쫓는 수비수의 속도 (최고 속도에 곱하는 값)
  tackleRate: number;    // 접촉 중인 수비수 한 명이 1초마다 쓰러뜨릴 확률 비율(1/초)
  /** 돌아서기 (N46의 Y). 앞으로의 속도가 TURN_SPEED보다 느리게 잡으면 catchDelay 뒤에도 이 시간 × (TURN_SPEED − 앞으로의 속도)/TURN_SPEED (많아야 이 시간)만큼 하던 속도로 간다(초). 그동안 태클은 된다 */
  turnDelay?: number;
  /** 볼캐리어의 속도의 상한을 도착할 때의 속도 × 이 값보다 낮추지 않는다 (N46의 Y) */
  keepSpeed?: number;
}
/** A0: 런의 값 그대로. */
export const RUN_VALUES = { carrierSpeed: DEFAULT_RUN_RULE.carrierSpeed, chaseSpeed: DEFAULT_RUN_RULE.chaseSpeed, tackleRate: DEFAULT_RUN_RULE.tackleRate };

/** A1: 맞추는 절반에서 다시 맞춘 값 (N39). 런 쪽의 값은 바꾸지 않는다. */
export const DEFAULT_AFTER_CATCH: AfterCatchRule = { catchDelay: 0.2, carrierSpeed: 0.7, chaseSpeed: 0.85, tackleRate: 1.1 };

export const TURN_SPEED = 2;
export interface Body { pos: Vec; vel: Vec; lim: MotionLimits }
/** 공이 도착한 순간. 좌표는 스크리미지 라인이 y = 0 (공격 방향 +). xMin, xMax는 사이드라인, goalY는 골라인. */
export interface CatchScene { carrier: Body; mates: Body[]; defenders: (Body & { cls: DefClass })[]; xMin?: number; xMax?: number; goalY?: number }
export interface AfterCatchOutcome { carrier: Vec[]; mates: Vec[][]; defenders: Vec[][]; yards: number; endTime: number; ended: "tackle" | "out_of_bounds" | "touchdown" | "time" }

export const afterCatchRunRule = (r: AfterCatchRule, base: RunRule = DEFAULT_RUN_RULE): RunRule =>
  ({ ...base, ...NO_EDGE, readDelay: { front: 0, lb: 0, back: 0 }, pursuitSpeed: { front: r.chaseSpeed, lb: r.chaseSpeed, back: r.chaseSpeed }, chaseSpeed: r.chaseSpeed, carrierSpeed: r.carrierSpeed, tackleRate: r.tackleRate });

/** 도착부터 끝까지. yards는 도착한 자리에서 끝난 자리까지의 전진. random이 없으면 접촉한 시간이 1/tackleRate초 쌓일 때 쓰러진다. */
export function simulateAfterCatch(s: CatchScene, rule: AfterCatchRule, random?: () => number, duration = 12, dt = 0.02): AfterCatchOutcome {
  const v0 = s.carrier.vel, own = rule.keepSpeed ? Math.min(1, (rule.keepSpeed * Math.hypot(v0.x, v0.y)) / s.carrier.lim.vMax) : 0, turned = rule.catchDelay + (rule.turnDelay ?? 0) * Math.min(1, Math.max(0, (TURN_SPEED - v0.y) / TURN_SPEED));
  const rr = afterCatchRunRule(own > rule.carrierSpeed ? { ...rule, carrierSpeed: own } : rule), sub = Math.round(0.1 / dt), body = (b: Body): Mover => ({ pos: { ...b.pos }, vel: { ...b.vel }, lim: b.lim });
  const c = body(s.carrier), ms = s.mates.map(body), y0 = c.pos.y;
  const ds: RunDefender[] = s.defenders.map((d) => ({ ...body(d), cls: d.cls, shedAfter: random && rr.shedRate > 0 ? -Math.log(1 - random()) / rr.shedRate : undefined }));
  const plan = assignRunBlocks(ms.map((m) => m.pos), ds.map((d) => d.pos));
  const out: AfterCatchOutcome = { carrier: [{ ...c.pos }], mates: ms.map((m) => [{ ...m.pos }]), defenders: ds.map((d) => [{ ...d.pos }]), yards: 0, endTime: duration, ended: "time" };
  let touching = 0, touched = 0;
  const finish = (t: number, ended: AfterCatchOutcome["ended"]) => { out.endTime = +t.toFixed(2); out.ended = ended; out.yards = c.pos.y - y0; return out; };
  for (let k = 1; k <= Math.round(duration / 0.1); k++) {
    for (let j = 0; j < sub; j++) {
      const t = (k - 1) * 0.1 + (j + 1) * dt, caught = t > rule.catchDelay + 1e-9;
      if (t > turned + 1e-9) stepCarrier(c, ds, rr, dt, s.xMin, s.xMax, touching > 0 ? rr.contactDrag : 1);
      else { const n = stepTowardVelocity(c.pos, c.vel, c.vel, c.lim, 1, dt); c.pos = n.pos; c.vel = n.vel; }
      const mp = ms.map((m) => m.pos), mv = ms.map((m) => m.vel);
      for (const d of ds) stepRunDefender(d, t, c, mp, rr, dt, mv);
      ms.forEach((m, i) => { if (plan[i] >= 0) stepRunBlocker(m, ds[plan[i]].pos, c.pos, rr, dt); });
      if (s.goalY !== undefined && c.pos.y >= s.goalY) return finish(t, "touchdown");
      if ((s.xMin !== undefined && c.pos.x <= s.xMin) || (s.xMax !== undefined && c.pos.x >= s.xMax)) return finish(t, "out_of_bounds");
      if (!caught) continue;
      touching = ds.filter((d) => !d.engaged && Math.hypot(d.pos.x - c.pos.x, d.pos.y - c.pos.y) <= rr.tackleRadius).length;
      if (touching > 0) {
        touched += touching * dt;
        if (random ? random() < 1 - Math.exp(-rr.tackleRate * touching * dt) : touched * rr.tackleRate >= 1) return finish(t, "tackle");
      }
    }
    out.carrier.push({ ...c.pos }); ms.forEach((m, i) => out.mates[i].push({ ...m.pos })); ds.forEach((d, i) => out.defenders[i].push({ ...d.pos }));
  }
  return finish(duration, "time");
}
