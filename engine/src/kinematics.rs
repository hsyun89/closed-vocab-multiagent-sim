//! 한 선수의 운동 (kinematics.ts).
use crate::{js, js::hyp, route::CompiledRoute, types::*};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 포지션 그룹의 운동 한계. 단위는 yd, yd/s, yd/s^2. params/l0_kinematics.json에서 온다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionLimits { pub v_max: f64, pub a0: f64, pub v0: f64, pub d_max: f64, pub a_lat: f64 }
/// 포지션 그룹의 이름 → 운동 한계.
pub type Limits = HashMap<String, MotionLimits>;

/// 실행 방식. 한계 안에서 얼마나 쓰는가.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Effort { pub reaction_delay: f64, pub accel_scale: f64, pub cruise_speed: f64, pub corner_tolerance: f64,
    /// 꺾은 뒤 멈추는 루트에서 속도를 줄이는 데 쓰는 시간(초). 없으면 감속 한계의 0.9배로 선다 (N79)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub stop_time: Option<f64> }

#[derive(Clone, Copy, Debug)]
pub struct MoverState { pub pos: Vec2, pub vel: Vec2, pub progress: f64, pub stopping: bool }
impl MoverState { pub fn at(pos: Vec2) -> Self { MoverState { pos, vel: v2(0.0, 0.0), progress: 0.0, stopping: false } } }

/// 이 속도 아래에서는 진행 방향을 바로 바꿀 수 있다고 본다 (발을 딛는 순간).
const PLANT_SPEED: f64 = 0.5;

/// 꺾은선 위의 진행 거리와 좌표를 서로 바꾸는 도우미
#[derive(Clone, Debug)]
pub struct Path { pub points: Vec<Vec2>, pub cum: Vec<f64> }
impl Path {
    pub fn new(points: Vec<Vec2>) -> Self {
        let mut cum = vec![0.0];
        for i in 1..points.len() { cum.push(cum[i - 1] + hyp(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)); }
        Path { points, cum }
    }
    pub fn length(&self) -> f64 { self.cum[self.cum.len() - 1] }
    pub fn at(&self, s: f64) -> Vec2 {
        let c = js::min(js::max(s, 0.0), self.length());
        let mut i = 1;
        while i < self.cum.len() - 1 && self.cum[i] < c { i += 1; }
        let seg = self.cum[i] - self.cum[i - 1];
        let t = if seg > 1e-9 { (c - self.cum[i - 1]) / seg } else { 0.0 };
        let (a, b) = (self.points[i - 1], self.points[i]);
        v2(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
    }
    /// from_s 이후 구간에서 p에 가장 가까운 지점의 진행 거리 (뒤로 가지 않는다). window의 기본은 4
    pub fn project(&self, p: Vec2, from_s: f64, window: f64) -> f64 {
        let (mut best, mut best_d) = (from_s, f64::INFINITY);
        for i in 1..self.points.len() {
            if self.cum[i] < from_s || self.cum[i - 1] > from_s + window { continue; }
            let (a, b) = (self.points[i - 1], self.points[i]);
            let seg = self.cum[i] - self.cum[i - 1];
            if seg < 1e-9 { continue; }
            let t = js::min(js::max(((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (seg * seg), 0.0), 1.0);
            let s = js::min(js::max(self.cum[i - 1] + t * seg, from_s), from_s + window);
            let q = self.at(s);
            let d = hyp(p.x - q.x, p.y - q.y);
            if d < best_d { best_d = d; best = s; }
        }
        best
    }
    /// i번째 꼭짓점에서 꺾는 각도(라디안)
    pub fn turn_at(&self, i: usize) -> f64 {
        let (a, b, c) = (self.points[i - 1], self.points[i], self.points[i + 1]);
        let (v1, v2) = (v2(b.x - a.x, b.y - a.y), v2(c.x - b.x, c.y - b.y));
        js::atan2(v1.x * v2.y - v1.y * v2.x, v1.x * v2.x + v1.y * v2.y).abs()
    }
}

/// 꺾는 지점을 통과할 수 있는 속도 (허용 거리 tol 안에서 돌 수 있는 가장 큰 호).
pub fn corner_speed(theta: f64, a_lat: f64, tol: f64) -> f64 {
    if theta < 1e-3 { return f64::INFINITY; }
    let r = tol / (1.0 / js::cos(theta / 2.0) - 1.0);
    js::max(PLANT_SPEED, (a_lat * r).sqrt())
}

/// 한 선수를 dt만큼 전진시킨다. 경로를 따라가되 운동 한계를 지킨다.
pub fn step_along_path(state: MoverState, route: &CompiledRoute, path: &Path, lim: &MotionLimits, eff: &Effort, dt: f64) -> MoverState {
    let speed = hyp(state.vel.x, state.vel.y);
    if state.stopping {
        let s1 = js::max(0.0, speed - lim.d_max * dt);
        if s1 == 0.0 || speed < 1e-9 { return MoverState { vel: v2(0.0, 0.0), ..state }; }
        let vel = v2((state.vel.x / speed) * s1, (state.vel.y / speed) * s1);
        return MoverState { pos: v2(state.pos.x + vel.x * dt, state.pos.y + vel.y * dt), vel, ..state };
    }
    let progress = path.project(state.pos, state.progress, 4.0);
    let last = path.points.len() - 1;
    let d_eff = lim.d_max * 0.9; // 감속 여유
    // 꺾은 뒤 멈추는 루트의 마지막 꺾는 지점과 끝점 앞에서만 천천히 준다 (N79). 그 앞의 꺾는 지점은 예전 그대로
    let d_stop = match eff.stop_time { Some(t) if route.stop_at_end && last > 1 => js::min(d_eff, eff.cruise_speed / t), _ => d_eff };
    // 앞에 있는 꺾는 지점과 끝점이 허용하는 속도
    let mut v_target = js::min(eff.cruise_speed, lim.v_max);
    for i in 1..path.points.len() {
        let is_end = i == last;
        let mut dist = path.cum[i] - progress;
        if dist < -0.25 { continue; }
        if is_end && progress >= path.cum[i - 1] { dist = hyp(path.points[i].x - state.pos.x, path.points[i].y - state.pos.y); }
        let vc = if is_end { if route.stop_at_end { 0.0 } else { f64::INFINITY } } else { corner_speed(path.turn_at(i), lim.a_lat, eff.corner_tolerance) };
        if vc == f64::INFINITY { continue; }
        v_target = js::min(v_target, (vc * vc + 2.0 * (if i + 1 >= last { d_stop } else { d_eff }) * js::max(0.0, dist)).sqrt());
    }
    // 조금 앞의 경로 지점을 향한다
    let look = path.at(progress + js::max(0.5, 0.12 * speed + 0.3));
    let to = v2(look.x - state.pos.x, look.y - state.pos.y);
    let to_len = hyp(to.x, to.y);
    if to_len < 1e-6 { return MoverState { pos: state.pos, vel: v2(0.0, 0.0), progress, stopping: false }; }
    let to = v2(to.x / to_len, to.y / to_len);
    // 멈추는 루트: 남은 거리가 제동 거리와 같아지면 제동을 시작한다
    let end_pt = path.points[last];
    let end_dist = hyp(end_pt.x - state.pos.x, end_pt.y - state.pos.y);
    let on_last = progress >= path.cum[path.cum.len() - 2];
    if route.stop_at_end && on_last && end_dist <= (speed * speed) / (2.0 * lim.d_max) + 0.05 { return step_along_path(MoverState { progress, stopping: true, ..state }, route, path, lim, eff, dt); }
    // 가야 할 방향이 뒤쪽(90도 초과)이면 발을 딛고 멈춘 뒤 다시 출발한다 (hitch, comeback)
    if speed > PLANT_SPEED && to.x * state.vel.x + to.y * state.vel.y < 0.0 { v_target = 0.0; }
    // 접선 방향은 속도 오차로, 횡 방향은 진행 방향 오차로 따로 제어한다
    let a_fwd_max = js::max(0.0, lim.a0 * eff.accel_scale * (1.0 - speed / lim.v0));
    let (mut ax, mut ay);
    if speed < PLANT_SPEED {
        let a = js::min(js::max((v_target - speed) / dt, -lim.d_max), lim.a0 * eff.accel_scale);
        let h = if speed > 1e-6 && a < 0.0 { v2(state.vel.x / speed, state.vel.y / speed) } else { to };
        ax = a * h.x; ay = a * h.y;
        if a >= 0.0 { ax = (to.x * (speed + a * dt) - state.vel.x) / dt; ay = (to.y * (speed + a * dt) - state.vel.y) / dt; }
    } else {
        let h = v2(state.vel.x / speed, state.vel.y / speed);
        let at = js::min(js::max((v_target - speed) / dt, -lim.d_max), a_fwd_max);
        let dot = to.x * h.x + to.y * h.y;
        let (mut anx, mut any) = (((to.x - dot * h.x) * speed) / dt, ((to.y - dot * h.y) * speed) / dt);
        let an = hyp(anx, any);
        if an > lim.a_lat { anx *= lim.a_lat / an; any *= lim.a_lat / an; }
        ax = at * h.x + anx; ay = at * h.y + any;
    }
    let mut vel = v2(state.vel.x + ax * dt, state.vel.y + ay * dt);
    let s2 = hyp(vel.x, vel.y);
    if s2 > lim.v_max { vel = v2((vel.x * lim.v_max) / s2, (vel.y * lim.v_max) / s2); }
    MoverState { pos: v2(state.pos.x + vel.x * dt, state.pos.y + vel.y * dt), vel, progress, stopping: false }
}
