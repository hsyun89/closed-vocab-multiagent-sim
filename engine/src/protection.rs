//! 패스 러시와 패스 프로텍션(L1) (protection.ts). 값은 params/pass_rush.json과 같아야 한다. rng는 js::Rng.
use crate::{coverage::step_toward_velocity, js, js::{hyp, Rng}, kinematics::MotionLimits, types::*};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RushClass { Edge, Interior, Other }
/// Record<RushClass, number>
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ByRush { pub edge: f64, pub interior: f64, pub other: f64 }
impl ByRush { pub fn of(&self, c: RushClass) -> f64 { match c { RushClass::Edge => self.edge, RushClass::Interior => self.interior, RushClass::Other => self.other } } }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RushRule { pub standoff: f64, pub contact: f64, pub gain: f64, pub rush_accel: f64, pub set_speed: ByRush, pub hold_distance: ByRush, pub push_speed: f64, pub double_team_factor: f64, pub shed_rate: ByRush, pub pressure_radius: f64, pub sack_radius: f64 }
pub const DEFAULT_RUSH_RULE: RushRule = RushRule { standoff: 0.8, contact: 1.3, gain: 2.0, rush_accel: 0.9, set_speed: ByRush { edge: 2.75, interior: 2.0, other: 2.75 }, hold_distance: ByRush { edge: 4.75, interior: 4.75, other: 4.75 }, push_speed: 0.8, double_team_factor: 1.0, shed_rate: ByRush { edge: 0.08, interior: 0.04, other: 0.08 }, pressure_radius: 2.0, sack_radius: 0.9 };

/// shed_after: 블로커와 붙어 있은 시간이 이만큼 쌓이면 벗겨 내고 자유로워진다(초). 없으면 끝까지 막힌다.
#[derive(Clone, Debug)]
pub struct Rusher { pub pos: Vec2, pub vel: Vec2, pub cls: RushClass, pub lim: MotionLimits, pub blockers: Vec<usize>, pub engaged: bool, pub shed_after: Option<f64>, pub engaged_time: f64, pub free: bool }
#[derive(Clone, Debug)]
pub struct Blocker { pub pos: Vec2, pub vel: Vec2, pub lim: MotionLimits }

/// 러셔와 블로커 전원을 dt만큼 움직인다. qb는 지금 QB의 위치다.
pub fn step_rush(rushers: &mut [Rusher], blockers: &mut [Blocker], qb: Vec2, rule: &RushRule, dt: f64) {
    for r in rushers {
        let (dx, dy) = (qb.x - r.pos.x, qb.y - r.pos.y);
        let l = hyp(dx, dy);
        if l < 0.3 { r.vel = v2(0.0, 0.0); continue; }
        let u = v2(dx / l, dy / l);
        // 붙어 있는 블로커: 가깝고, 러셔보다 QB 쪽에 있는 블로커
        let holding = if r.free { 0 } else { r.blockers.iter().filter(|&&i| { let b = &blockers[i]; let (wx, wy) = (b.pos.x - r.pos.x, b.pos.y - r.pos.y); hyp(wx, wy) <= rule.contact && wx * u.x + wy * u.y > 0.0 }).count() };
        r.engaged = holding > 0;
        if r.engaged {
            r.engaged_time += dt * if holding >= 2 { 0.5 } else { 1.0 };
            if r.shed_after.is_some_and(|s| r.engaged_time >= s) { r.free = true; r.engaged = false; }
        }
        if r.engaged {
            let v = (if l > rule.hold_distance.of(r.cls) { rule.set_speed.of(r.cls) } else { rule.push_speed }) * if holding >= 2 { rule.double_team_factor } else { 1.0 };
            r.vel = v2(u.x * v, u.y * v);
            r.pos = v2(r.pos.x + r.vel.x * dt, r.pos.y + r.vel.y * dt);
        } else {
            (r.pos, r.vel) = step_toward_velocity(r.pos, r.vel, v2(u.x * r.lim.v_max, u.y * r.lim.v_max), &r.lim, rule.rush_accel, dt);
        }
        // 블로커는 러셔와 QB 사이, 러셔 앞 standoff 지점을 지킨다. 두 명이면 좌우로 나눠 선다
        let across = |i: usize| (blockers[i].pos.x - r.pos.x) * -u.y + (blockers[i].pos.y - r.pos.y) * u.x;
        let two = r.blockers.len() >= 2;
        let first_is_left = two && across(r.blockers[0]) <= across(r.blockers[1]);
        if !r.free {
            for (k, &i) in r.blockers.iter().enumerate() {
                let b = &mut blockers[i];
                let side = if two { if (k == 0) == first_is_left { -0.4 } else { 0.4 } } else { 0.0 };
                let spot = v2(r.pos.x + u.x * rule.standoff - u.y * side, r.pos.y + u.y * rule.standoff + u.x * side);
                let mut want = v2(r.vel.x + rule.gain * (spot.x - b.pos.x), r.vel.y + rule.gain * (spot.y - b.pos.y));
                let w = hyp(want.x, want.y);
                if w > b.lim.v_max { want = v2((want.x * b.lim.v_max) / w, (want.y * b.lim.v_max) / w); }
                (b.pos, b.vel) = step_toward_velocity(b.pos, b.vel, want, &b.lim, 1.0, dt);
            }
        }
    }
}

/// pass_pro_man 배정: 러셔마다 좌우로 가장 가까운 블로커를 붙이고, 남는 블로커는 가장 가까운 러셔를 같이 막는다.
pub fn assign_blockers(rushers: &[Vec2], blockers: &[Vec2]) -> Vec<Vec<usize>> {
    let mut out: Vec<Vec<usize>> = vec![vec![]; rushers.len()];
    let mut free: Vec<usize> = (0..blockers.len()).collect();
    let center = js::sum(blockers.iter().map(|b| b.x)) / js::max(1.0, blockers.len() as f64);
    let mut order: Vec<usize> = (0..rushers.len()).collect();
    order.sort_by(|&a, &b| js::cmp((rushers[a].x - center).abs(), (rushers[b].x - center).abs()));
    for r in order {
        let (mut best, mut bd) = (None, f64::INFINITY);
        for &i in &free { let d = (blockers[i].x - rushers[r].x).abs() + 0.3 * (blockers[i].y - rushers[r].y).abs(); if d < bd { bd = d; best = Some(i); } }
        if let Some(b) = best { out[r].push(b); free.retain(|&i| i != b); }
    }
    for i in free {
        let (mut best, mut bd) = (None, f64::INFINITY);
        for (r, p) in rushers.iter().enumerate() { let d = hyp(p.x - blockers[i].x, p.y - blockers[i].y); if d < bd && out[r].len() < 2 { bd = d; best = Some(r); } }
        if let Some(b) = best && bd < 4.0 { out[b].push(i); }
    }
    out
}
/// 러셔가 블로커를 벗겨 내기까지 붙어 있어야 하는 시간을 뽑는다 (지수 분포). 비율이 0이면 뽑지 않는다.
pub fn draw_shed_after(cls: RushClass, rule: &RushRule, random: &mut Rng) -> f64 {
    let rate = rule.shed_rate.of(cls);
    if rate > 0.0 { -js::log(1.0 - random.next()) / rate } else { f64::INFINITY }
}
