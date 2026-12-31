//! 잡은 뒤의 달리기 (aftercatch.ts, N39): 공이 도착한 순간의 자리와 속도에서 이어, 태클이나 아웃이나 터치다운까지.
//! 움직임은 모두 런의 규칙(run.rs)을 그대로 부른다. 값은 params/after_catch.json과 같아야 한다.
use crate::{coverage::step_toward_velocity, js, js::{hyp, Rng}, run::*, types::*};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AfterCatchRule {
    /// 도착 뒤 이만큼은 하던 속도로 간다(초). 그동안에는 태클되지 않는다
    pub catch_delay: f64,
    /// 볼캐리어와 쫓는 수비수의 속도 (최고 속도에 곱하는 값)
    pub carrier_speed: f64, pub chase_speed: f64,
    /// 접촉 중인 수비수 한 명이 1초마다 쓰러뜨릴 확률 비율(1/초)
    pub tackle_rate: f64,
    /// 돌아서기 (N46의 Y): 앞으로의 속도가 TURN_SPEED보다 느리게 잡으면 catch_delay 뒤에도 많아야 이 시간만큼 하던 속도로 간다(초). 그동안 태클은 된다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub turn_delay: Option<f64>,
    /// 볼캐리어의 속도의 상한을 도착할 때의 속도 × 이 값보다 낮추지 않는다 (N46의 Y)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub keep_speed: Option<f64>,
}
/// A0(RUN_VALUES): 런의 값 그대로인 carrier_speed, chase_speed, tackle_rate.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunValues { pub carrier_speed: f64, pub chase_speed: f64, pub tackle_rate: f64 }
pub const RUN_VALUES: RunValues = RunValues { carrier_speed: DEFAULT_RUN_RULE.carrier_speed, chase_speed: DEFAULT_RUN_RULE.chase_speed, tackle_rate: DEFAULT_RUN_RULE.tackle_rate };
/// A1: 맞추는 절반에서 다시 맞춘 값 (N39).
pub const DEFAULT_AFTER_CATCH: AfterCatchRule = AfterCatchRule { catch_delay: 0.2, carrier_speed: 0.7, chase_speed: 0.85, tackle_rate: 1.1, turn_delay: None, keep_speed: None };
impl Default for AfterCatchRule { fn default() -> Self { DEFAULT_AFTER_CATCH } }

pub const TURN_SPEED: f64 = 2.0;
/// 공이 도착한 순간의 선수는 run::Mover (TypeScript의 Body). 좌표는 스크리미지 라인이 y = 0 (공격 방향 +). x_min, x_max는 사이드라인, goal_y는 골라인.
#[derive(Clone, Debug, PartialEq)]
pub struct CatchScene { pub carrier: Mover, pub mates: Vec<Mover>, pub defenders: Vec<(Mover, DefClass)>, pub x_min: Option<f64>, pub x_max: Option<f64>, pub goal_y: Option<f64> }
/// 궤적은 0.1초 간격. yards는 도착한 자리에서 끝난 자리까지의 전진.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AfterCatchOutcome { pub carrier: Vec<Vec2>, pub mates: Vec<Vec<Vec2>>, pub defenders: Vec<Vec<Vec2>>, pub yards: f64, pub end_time: f64, pub ended: Ended }

/// base는 보통 DEFAULT_RUN_RULE.
pub fn after_catch_run_rule(r: &AfterCatchRule, base: RunRule) -> RunRule {
    let c = r.chase_speed;
    RunRule { read_delay: ByClass { front: 0.0, lb: 0.0, back: 0.0 }, pursuit_speed: ByClass { front: c, lb: c, back: c }, chase_speed: c, carrier_speed: r.carrier_speed, tackle_rate: r.tackle_rate, ..base.no_edge() }
}

pub const CATCH_DURATION: f64 = 12.0;
/// 도착부터 끝까지 (duration은 보통 CATCH_DURATION, dt는 run::DT). random이 없으면 접촉한 시간이 1/tackle_rate초 쌓일 때 쓰러진다.
pub fn simulate_after_catch(s: &CatchScene, rule: &AfterCatchRule, mut random: Option<&mut Rng>, duration: f64, dt: f64) -> AfterCatchOutcome {
    let v0 = s.carrier.vel;
    let own = match rule.keep_speed { Some(k) if k != 0.0 && !k.is_nan() => js::min(1.0, (k * hyp(v0.x, v0.y)) / s.carrier.lim.v_max), _ => 0.0 };
    let turned = rule.catch_delay + rule.turn_delay.unwrap_or(0.0) * js::min(1.0, js::max(0.0, (TURN_SPEED - v0.y) / TURN_SPEED));
    let rr = after_catch_run_rule(&AfterCatchRule { carrier_speed: if own > rule.carrier_speed { own } else { rule.carrier_speed }, ..*rule }, DEFAULT_RUN_RULE);
    let (sub, steps) = (js::round(0.1 / dt) as usize, js::round(duration / 0.1) as usize);
    let (mut c, mut ms) = (s.carrier, s.mates.clone());
    let y0 = c.pos.y;
    let mut ds: Vec<RunDefender> = s.defenders.iter().map(|(b, cls)| {
        let shed_after = match &mut random { Some(u) if rr.shed_rate > 0.0 => Some(-js::log(1.0 - u.next()) / rr.shed_rate), _ => None };
        RunDefender { vel: b.vel, shed_after, ..RunDefender::at(b.pos, b.lim, *cls) }
    }).collect();
    let (mut mp, mut mv): (Vec<Vec2>, Vec<Vec2>) = ms.iter().map(|m| (m.pos, m.vel)).unzip();
    let plan = assign_run_blocks(&mp, &ds.iter().map(|d| d.pos).collect::<Vec<_>>(), 12.0);
    let (x_min, x_max) = (s.x_min.unwrap_or(f64::NEG_INFINITY), s.x_max.unwrap_or(f64::INFINITY));
    let mut out = AfterCatchOutcome { carrier: vec![c.pos], mates: ms.iter().map(|m| vec![m.pos]).collect(), defenders: ds.iter().map(|d| vec![d.pos]).collect(), yards: 0.0, end_time: duration, ended: Ended::Time };
    let (mut touching, mut touched) = (0usize, 0.0);
    let (end, ended) = 'play: {
        for k in 1..=steps {
            for j in 0..sub {
                let t = (k as f64 - 1.0) * 0.1 + (j as f64 + 1.0) * dt;
                if t > turned + 1e-9 { step_carrier(&mut c, &ds, &rr, dt, x_min, x_max, if touching > 0 { rr.contact_drag } else { 1.0 }, None, None, 0.0); }
                else { (c.pos, c.vel) = step_toward_velocity(c.pos, c.vel, c.vel, &c.lim, 1.0, dt); }
                for (i, m) in ms.iter().enumerate() { mp[i] = m.pos; mv[i] = m.vel; }
                for d in &mut ds { step_run_defender(d, t, &c, &mp, &rr, dt, Some(&mv), 1.0, 1.0); }
                for (m, p) in ms.iter_mut().zip(&plan) { if let Some(p) = *p { step_run_blocker(m, ds[p].pos, c.pos, dt, rr.standoff, rr.block_gain); } }
                if s.goal_y.is_some_and(|g| c.pos.y >= g) { break 'play (t, Ended::Touchdown); }
                if s.x_min.is_some_and(|x| c.pos.x <= x) || s.x_max.is_some_and(|x| c.pos.x >= x) { break 'play (t, Ended::OutOfBounds); }
                if t <= rule.catch_delay + 1e-9 { continue; } // 아직 잡는 중
                touching = ds.iter().filter(|d| !d.engaged && dist(d.pos, c.pos) <= rr.tackle_radius).count();
                if touching > 0 {
                    let n = touching as f64;
                    touched += n * dt;
                    if match &mut random { Some(u) => u.next() < 1.0 - js::exp(-rr.tackle_rate * n * dt), None => touched * rr.tackle_rate >= 1.0 } { break 'play (t, Ended::Tackle); }
                }
            }
            out.carrier.push(c.pos);
            for (o, m) in out.mates.iter_mut().zip(&ms) { o.push(m.pos); }
            for (o, d) in out.defenders.iter_mut().zip(&ds) { o.push(d.pos); }
        }
        (duration, Ended::Time)
    };
    AfterCatchOutcome { yards: c.pos.y - y0, end_time: js::fix(end, 2), ended, ..out }
}
