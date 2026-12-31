//! 공이 뜬 뒤 수비수의 반응(L1) (ballreact.ts). 값은 params/ball_reaction.json과 같아야 한다.
use crate::{coverage::step_toward_velocity, js, js::hyp, kinematics::MotionLimits, types::*};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BallRule {
    pub reaction_delay: f64, pub accel_scale: f64, pub gain: f64, pub break_range: f64,
    /// 공보다 먼저 닿지 않고 공과 함께 도착한다. 값은 도착점에서 떨어져 서는 거리(야드): 던질 때 리시버에 대해 서 있던 쪽으로 (N71의 F3). 없으면 gain으로 달린다.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub arrive: Option<f64>,
    /// arrive가 있을 때, 떨어져 서는 거리가 던질 때 리시버와의 거리의 이 몫을 넘지 않는다. 없으면 1 (N74).
    #[serde(default, skip_serializing_if = "Option::is_none")] pub keep: Option<f64>,
    /// 대인을 맡은 수비수의 arrive와 keep. 없으면 위의 값 (N74).
    #[serde(default, skip_serializing_if = "Option::is_none")] pub arrive_man: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub keep_man: Option<f64>,
}
impl BallRule {
    /// 대인을 맡은 수비수(man)와 지역을 맡은 수비수가 따로 가지는 값을 고른다.
    pub fn of(&self, man: bool) -> BallRule { if man { BallRule { arrive: self.arrive_man.or(self.arrive), keep: self.keep_man.or(self.keep), ..*self } } else { *self } }
}
pub const DEFAULT_BALL_RULE: BallRule = BallRule { reaction_delay: 0.2, accel_scale: 1.0, gain: 2.5, break_range: 20.0, arrive: None, keep: None, arrive_man: None, keep_man: None };

/// 던지는 순간부터 공이 도착할 때까지 수비수 한 명의 궤적 (0.1초 간격, frames+1개). before(k)는 반응하기 전까지 따라갈 원래 궤적의 k번째 점, 없으면 던질 때의 속도로 계속 간다. target은 던지는 순간의 리시버의 자리 (arrive가 있을 때만 쓴다).
pub fn break_on_ball(pos: Vec2, vel: Vec2, aim: Vec2, target: Vec2, frames: usize, lim: &MotionLimits, rule: &BallRule, before: Option<&dyn Fn(usize) -> Vec2>) -> Vec<Vec2> {
    let dt = 0.02;
    let mut out = vec![pos];
    let reacts = hyp(aim.x - pos.x, aim.y - pos.y) <= rule.break_range;
    let (mut p, mut v) = (pos, vel);
    let goal = match rule.arrive {
        Some(c) => { let (dx, dy) = (pos.x - target.x, pos.y - target.y); let d = hyp(dx, dy); let m = js::min(c, rule.keep.unwrap_or(1.0) * d); if d > 1e-6 { v2(aim.x + dx / d * m, aim.y + dy / d * m) } else { aim } }
        None => aim,
    };
    for k in 1..=frames {
        if !reacts || k as f64 * 0.1 <= rule.reaction_delay + 1e-9 {
            let next = match before { Some(f) => f(k), None => v2(p.x + v.x * 0.1, p.y + v.y * 0.1) };
            if before.is_some() { v = v2((next.x - p.x) / 0.1, (next.y - p.y) / 0.1); }
            p = next;
        } else {
            for q in 0..5 {
                let (dx, dy) = (goal.x - p.x, goal.y - p.y);
                let d = hyp(dx, dy);
                let sp = js::min(lim.v_max, if rule.arrive.is_some() { d / ((frames - k + 1) as f64 * 0.1 - q as f64 * dt) } else { rule.gain * d });
                (p, v) = step_toward_velocity(p, v, if d > 1e-6 { v2((dx / d) * sp, (dy / d) * sp) } else { v2(0.0, 0.0) }, lim, rule.accel_scale, dt);
            }
        }
        out.push(p);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    /// 공과 함께 도착하는 규칙이 맞추는 도구(sim/src/ballflight_fit.ts의 F3, c=0.3)와 같은 궤적을 낸다.
    #[test]
    fn arrive_matches_the_fitting_tool() {
        let lim = MotionLimits { v_max: 10.1, a0: 7.1, v0: 12.23, d_max: 5.9, a_lat: 6.13 };
        let rule = BallRule { arrive: Some(0.3), ..DEFAULT_BALL_RULE };
        let path = break_on_ball(v2(20.0, 30.0), v2(1.0, 5.0), v2(22.0, 45.0), v2(19.0, 29.0), 20, &lim, &rule, None);
        for (k, x, y) in [(5, 20.444589241743735, 32.70146315147835), (12, 21.164188191284037, 37.79478490583652), (20, 22.17958582840455, 44.9817699697722)] {
            assert!((path[k].x - x).abs() < 1e-12 && (path[k].y - y).abs() < 1e-12, "{k}: {:?}", path[k]);
        }
    }
}
