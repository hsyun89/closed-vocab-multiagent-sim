// 공이 뜬 뒤 수비수의 반응(L1): 잠깐 하던 대로 움직이다가 공이 떨어질 곳으로 달린다. 결정론적이다.
// 값은 ballreact_fit.ts가 실제 패스(2018 시즌)에 맞춘 것이고 params/ball_reaction.json과 같아야 한다.
import type { Vec } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity } from "./coverage.ts";

export interface BallRule {
  reactionDelay: number;  // 공이 뜬 뒤 이만큼은 하던 대로 움직인다(초)
  accelScale: number;     // 도착점으로 달릴 때 가속 한계에 곱하는 값
  gain: number;           // 도착점까지 남은 거리를 속도로 바꾸는 비율(1/초). 가까워지면 속도를 줄인다
  breakRange: number;     // 던지는 순간 도착점에서 이보다 먼 수비수는 반응하지 않고 하던 대로 움직인다(야드)
  arrive?: number;        // 공과 함께 도착한다. 값은 도착점에서 떨어져 서는 거리(야드): 던질 때 리시버에 대해 서 있던 쪽으로 (N71). 없으면 gain으로 달린다
  keep?: number;          // arrive가 있을 때, 떨어져 서는 거리가 던질 때 리시버와의 거리의 이 몫을 넘지 않는다. 없으면 1 (N74)
  arriveMan?: number;     // 대인을 맡은 수비수의 arrive. 없으면 arrive (N74)
  keepMan?: number;       // 대인을 맡은 수비수의 keep. 없으면 keep (N74)
}
/** 대인을 맡은 수비수(man)와 지역을 맡은 수비수가 따로 가지는 값을 고른다 (N74) */
export const ballRuleFor = (rule: BallRule, man: boolean): BallRule => (man && (rule.arriveMan != null || rule.keepMan != null) ? { ...rule, arrive: rule.arriveMan ?? rule.arrive, keep: rule.keepMan ?? rule.keep } : rule);
export const DEFAULT_BALL_RULE: BallRule = { reactionDelay: 0.2, accelScale: 1, gain: 2.5, breakRange: 20 };

/**
 * 던지는 순간(pos, vel)부터 공이 도착할 때까지 수비수 한 명의 궤적을 0.1초 간격으로 만든다 (frames+1개, 첫 점이 던지는 순간).
 * target은 던지는 순간의 리시버의 자리이고 arrive가 있을 때만 쓴다.
 * before(k)는 반응하기 전까지 따라갈 원래 궤적의 k번째 점이다. 없으면 던질 때의 속도로 계속 간다.
 */
export function breakOnBall(pos: Vec, vel: Vec, aim: Vec, frames: number, lim: MotionLimits, rule: BallRule = DEFAULT_BALL_RULE, before?: (k: number) => Vec, dt = 0.02, target: Vec = aim): Vec[] {
  const out: Vec[] = [{ ...pos }], sub = Math.round(0.1 / dt);
  const reacts = Math.hypot(aim.x - pos.x, aim.y - pos.y) <= rule.breakRange;
  let p = { ...pos }, v = { ...vel }, goal = aim;
  if (rule.arrive != null) { const dx = pos.x - target.x, dy = pos.y - target.y, d = Math.hypot(dx, dy), m = Math.min(rule.arrive, (rule.keep ?? 1) * d); if (d > 1e-6) goal = { x: aim.x + (dx / d) * m, y: aim.y + (dy / d) * m }; }
  for (let k = 1; k <= frames; k++) {
    if (!reacts || k * 0.1 <= rule.reactionDelay + 1e-9) {
      const next = before ? before(k) : { x: p.x + v.x * 0.1, y: p.y + v.y * 0.1 };
      if (before) v = { x: (next.x - p.x) / 0.1, y: (next.y - p.y) / 0.1 };
      p = { ...next };
    } else {
      for (let j = 0; j < sub; j++) {
        const dx = goal.x - p.x, dy = goal.y - p.y, d = Math.hypot(dx, dy);
        const sp = Math.min(lim.vMax, rule.arrive != null ? d / ((frames - k + 1) * 0.1 - j * dt) : rule.gain * d);
        const next = stepTowardVelocity(p, v, d > 1e-6 ? { x: (dx / d) * sp, y: (dy / d) * sp } : { x: 0, y: 0 }, lim, rule.accelScale, dt);
        p = next.pos; v = next.vel;
      }
    }
    out.push({ ...p });
  }
  return out;
}
