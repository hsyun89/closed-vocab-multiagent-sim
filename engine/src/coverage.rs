//! 대인 수비(L1)와 모두가 쓰는 한 걸음 stepTowardVelocity (coverage.ts). 값은 params/man_coverage.json과 같아야 한다.
use crate::{js, js::hyp, kinematics::MotionLimits, types::*};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManRule {
    pub perception_delay: f64, pub gain: f64, pub backpedal_speed: f64, pub break_cushion: f64, pub trail_depth: f64, pub accel_scale: f64,
    /// 꺾은 뒤에 붙기 (N47의 M). 없으면 gain 그대로
    #[serde(default, skip_serializing_if = "Option::is_none")] pub close_gain: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub close_depth: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub break_slow: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub break_turn: Option<f64>,
    /// 남은 쿠션으로 물러나기와 나란히 달리기를 잇기 (N76). 있으면 backpedalSpeed와 breakCushion의 문턱을 쓰지 않는다. 값의 뜻은 coverage.ts
    #[serde(default, skip_serializing_if = "Option::is_none")] pub cushion_time: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub come_down: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub wide_share: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub hip_read: Option<f64>,
}
/// 방향이 틀어졌는지를 견주는 시간(초).
pub const BREAK_LOOK: f64 = 0.5;
/// 앞속도의 바뀜을 견주는 시간(초)과 필드의 너비의 절반(야드) (N76)
pub const HIP_LOOK: f64 = 0.2;
pub const HALF_WIDTH: f64 = 80.0 / 3.0;
pub const DEFAULT_MAN_RULE: ManRule = ManRule { perception_delay: 0.15, gain: 0.25, backpedal_speed: 2.0, break_cushion: 4.75, trail_depth: 0.5, accel_scale: 1.0, close_gain: None, close_depth: None, break_slow: None, break_turn: None, cushion_time: None, come_down: None, wide_share: None, hip_read: None };

#[derive(Clone, Copy, Debug)]
pub struct DefenderState { pub pos: Vec2, pub vel: Vec2, pub trailing: bool, pub leverage: f64, pub peak: f64, pub broke: bool, /** 스냅 때 맡은 리시버가 공에서 옆으로 떨어진 정도 (0~1, N76) */ pub wide: f64 }
/// 리시버의 관측값. pos와 vel은 perceptionDelay 전의 값이어야 한다. past는 그보다 BREAK_LOOK초 앞의 속도
#[derive(Clone, Copy, Debug)]
pub struct Observed { pub pos: Vec2, pub vel: Vec2, pub past: Option<Vec2> }
/// 본 리시버가 꺾거나 늦췄는가 (N47)
pub fn saw_break(seen: &Observed, peak: f64, rule: &ManRule) -> bool {
    let s = hyp(seen.vel.x, seen.vel.y);
    if peak > 4.0 && s < rule.break_slow.unwrap_or(0.0) * peak { return true; }
    let Some(p) = seen.past else { return false };
    let q = hyp(p.x, p.y);
    rule.break_turn.is_some_and(|turn| s > 3.0 && q > 3.0 && (seen.vel.x * p.x + seen.vel.y * p.y) / (s * q) < js::cos((turn * PI) / 180.0))
}
pub fn init_defender(pos: Vec2, receiver: Vec2, ball_x: f64) -> DefenderState { DefenderState { pos, vel: v2(0.0, 0.0), trailing: false, leverage: pos.x - receiver.x, peak: 0.0, broke: false, wide: js::min(1.0, (receiver.x - ball_x).abs() / HALF_WIDTH) } }

/// 진단용 (N31, STEER.noOvershoot): 켜면 옆 속도의 목표를 지금 낼 수 있는 빠르기에 맞춰 줄인다. 기본은 끔.
pub static STEER_NO_OVERSHOOT: AtomicBool = AtomicBool::new(false);
/// 원하는 속도 want를 향해 운동 한계 안에서 dt만큼 움직인다. (새 자리, 새 속도)
#[inline]
pub fn step_toward_velocity(pos: Vec2, vel: Vec2, want: Vec2, lim: &MotionLimits, accel_scale: f64, dt: f64) -> (Vec2, Vec2) {
    let speed = hyp(vel.x, vel.y);
    let a_fwd = js::max(0.0, lim.a0 * accel_scale * (1.0 - speed / lim.v0));
    let (ax, ay);
    if speed < 0.5 {
        let (dx, dy) = ((want.x - vel.x) / dt, (want.y - vel.y) / dt);
        let (a, cap) = (hyp(dx, dy), lim.a0 * accel_scale);
        let k = if a > cap { cap / a } else { 1.0 };
        ax = dx * k; ay = dy * k;
    } else {
        let h = v2(vel.x / speed, vel.y / speed);
        let (dvx, dvy) = ((want.x - vel.x) / dt, (want.y - vel.y) / dt);
        let at = js::min(js::max(dvx * h.x + dvy * h.y, -lim.d_max), a_fwd);
        let (mut anx, mut any) = (dvx - (dvx * h.x + dvy * h.y) * h.x, dvy - (dvx * h.x + dvy * h.y) * h.y);
        if STEER_NO_OVERSHOOT.load(Relaxed) {
            let (w, s1) = (hyp(want.x, want.y), js::max(0.0, speed + at * dt));
            if w > s1 { let k = s1 / w; anx *= k; any *= k; }
        }
        let an = hyp(anx, any);
        if an > lim.a_lat { anx *= lim.a_lat / an; any *= lim.a_lat / an; }
        ax = at * h.x + anx; ay = at * h.y + any;
    }
    let mut v = v2(vel.x + ax * dt, vel.y + ay * dt);
    let s = hyp(v.x, v.y);
    if s > lim.v_max { v = v2((v.x * lim.v_max) / s, (v.y * lim.v_max) / s); }
    (v2(pos.x + v.x * dt, pos.y + v.y * dt), v)
}

/// 대인 수비수를 dt만큼 움직인다.
pub fn step_man_defender(d: &DefenderState, seen: &Observed, lim: &MotionLimits, rule: &ManRule, dt: f64) -> DefenderState {
    let t = rule.perception_delay;
    let pred = v2(seen.pos.x + seen.vel.x * t, seen.pos.y + seen.vel.y * t);
    let peak = js::max(d.peak, hyp(seen.vel.x, seen.vel.y));
    if let Some(time) = rule.cushion_time {
        let up = seen.vel.y + (rule.hip_read.unwrap_or(0.0) * (seen.vel.y - seen.past.unwrap_or(seen.vel).y)) / HIP_LOOK;
        let gap = d.pos.y - pred.y - rule.trail_depth;
        let s = ((1.0 - rule.wide_share.unwrap_or(0.0) * d.wide) * gap) / (gap.abs() + time * peak + 0.02);
        let want = v2(seen.vel.x + rule.gain * (pred.x - d.pos.x), (1.0 - s) * up - s * rule.come_down.unwrap_or(0.0) * peak);
        let (pos, vel) = step_toward_velocity(d.pos, d.vel, want, lim, rule.accel_scale, dt);
        return DefenderState { pos, vel, peak, ..*d };
    }
    let broke = rule.close_gain.is_some() && (d.broke || saw_break(seen, peak, rule));
    let trailing = broke || d.trailing || d.pos.y - pred.y <= rule.break_cushion;
    let gain = if broke { rule.close_gain.unwrap() } else { rule.gain };
    let deep = if broke { rule.close_depth.unwrap_or(rule.trail_depth) } else { rule.trail_depth };
    let (mut want, cap);
    if !trailing {
        want = v2(seen.vel.x + rule.gain * (pred.x + d.leverage - d.pos.x), js::min(rule.backpedal_speed, js::max(0.0, seen.vel.y)));
        cap = rule.backpedal_speed;
    } else {
        want = v2(seen.vel.x + gain * (pred.x - d.pos.x), seen.vel.y + gain * (pred.y + deep - d.pos.y));
        cap = lim.v_max;
    }
    let w = hyp(want.x, want.y);
    if w > cap { want = v2((want.x * cap) / w, (want.y * cap) / w); }
    let (pos, vel) = step_toward_velocity(d.pos, d.vel, want, lim, rule.accel_scale, dt);
    DefenderState { pos, vel, trailing, leverage: d.leverage, peak, broke, wide: d.wide }
}

/// 리시버의 궤적(0.1초 간격)이 주어졌을 때 대인 수비수의 궤적을 같은 간격으로 만든다 (dt 0.02). ball_x는 공의 옆자리 (N76의 wide_share만 쓴다)
pub fn cover_receiver(receiver: &[Vec2], start: Vec2, lim: &MotionLimits, rule: &ManRule, ball_x: f64) -> Vec<Vec2> {
    let (dt, sub) = (0.02, 5);
    let n = receiver.len();
    let at = |t: f64| -> Observed {
        let u = js::min(js::max(t / 0.1, 0.0), n as f64 - 1.0);
        let i = js::min(u.floor(), n as f64 - 2.0);
        let f = u - i;
        let i = i as usize;
        let (a, b) = (receiver[i], receiver[i + 1]);
        let p = receiver[i.saturating_sub(1)];
        let vel = if t <= 0.0 || i == 0 { v2(0.0, 0.0) } else { v2((a.x - p.x) / 0.1, (a.y - p.y) / 0.1) };
        Observed { pos: v2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f), vel, past: None }
    };
    let past = if rule.cushion_time.is_some() { HIP_LOOK } else { BREAK_LOOK };
    let look = |t: f64| if rule.close_gain.is_none() && rule.cushion_time.is_none() { at(t) } else { Observed { past: Some(at(t - past).vel), ..at(t) } };
    let mut d = init_defender(start, receiver[0], ball_x);
    let mut out = vec![d.pos];
    for k in 1..n {
        for j in 0..sub { d = step_man_defender(&d, &look((k as f64 - 1.0) * 0.1 + j as f64 * dt - rule.perception_delay), lim, rule, dt); }
        out.push(d.pos);
    }
    out
}
