//! 작전을 스냅부터 실행한다. 루트 임무만 움직인다 (sim.ts).
use crate::{field::resolve_alignments, js, js::hyp, kinematics::*, route::*, tempo::*, types::*};
use serde_json::Value;

/// 데이터에 없는 포지션(QB, RB, FB)은 가까운 그룹의 값을 빌려 쓴다. 가정이며 보정된 값이 아니다.
pub fn position_group(position: &str) -> Option<&'static str> {
    Some(match position { "WR" => "WR", "TE" | "QB" => "TE", "C" | "G" | "T" => "OL", "RB" | "FS" | "SS" => "S", "FB" | "OLB" | "ILB" | "MLB" => "LB", "DT" | "NT" => "DL", "DE" => "EDGE", "CB" => "CB", _ => return None })
}
/// 저장소의 뿌리 (params, plays, data가 있는 곳). REPO_ROOT로 바꿀 수 있다.
pub fn root() -> std::path::PathBuf { std::env::var_os("REPO_ROOT").map(Into::into).unwrap_or_else(|| concat!(env!("CARGO_MANIFEST_DIR"), "/..").into()) }
pub fn read_json(rel: &str) -> Res<Value> { let p = root().join(rel); serde_json::from_str(&std::fs::read_to_string(&p).map_err(|e| format!("{}: {e}", p.display()))?).map_err(|e| format!("{}: {e}", p.display())) }
/// params/l0_kinematics.json의 운동 한계.
pub fn load_limits() -> Limits {
    let j = read_json("params/l0_kinematics.json").unwrap();
    j["groups"].as_object().unwrap().iter().map(|(g, v)| {
        let f = |x: &Value| x.as_f64().unwrap();
        (g.clone(), MotionLimits { v_max: f(&v["play_max_speed"]["p99_9"]), a0: f(&v["accel_envelope"]["a0"]), v0: f(&v["accel_envelope"]["v0"]), d_max: js::max_of(v["decel_p1_by_speed"].as_object().unwrap().values().map(|d| -f(d))), a_lat: f(&v["lateral_accel_p99"]) })
    }).collect()
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Frame { pub t: f64, pub pos: Vec2, pub speed: f64 }
#[derive(Clone, Debug)]
pub struct PlayerTrace { pub slot: String, pub position: String, pub label: Option<String>, pub route: Option<CompiledRoute>, pub frames: Vec<Frame> }
/// 엔진의 결과가 함께 싣는 22명의 궤적. dt는 기록 간격(보통 0.1초)
#[derive(Clone, Debug)]
pub struct SimResult { pub setup: FieldSetup, pub dt: f64, pub players: Vec<PlayerTrace> }
impl SimResult { pub fn trace(&self, slot: &str) -> Option<&PlayerTrace> { self.players.iter().find(|p| p.slot == slot) } }

pub fn group_limits(limits: &Limits, position: &str) -> Res<MotionLimits> { position_group(position).and_then(|g| limits.get(g)).copied().ok_or_else(|| format!("운동 파라미터가 없는 포지션: {position}")) }

/// 작전을 스냅부터 duration초까지 실행한다. 결정론적이다(난수 없음). dt 0.02, 0.1초마다 기록. rule이 없으면 기본 템포 규칙.
pub fn simulate(play: &Play, setup: FieldSetup, duration: f64, limits: &Limits, rule: Option<&TempoRule>) -> Res<SimResult> {
    let (dt, every) = (0.02, 5);
    let base = TempoRule::default();
    let rule = rule.unwrap_or(&base);
    let align = resolve_alignments(play, setup, None)?;
    let steps = js::round(duration / dt) as usize;
    let mut players = vec![];
    // 선수끼리는 서로를 보지 않으므로 한 명씩 끝까지 돌린다
    for p in &play.formation.players {
        let start = align[&p.slot];
        let lim = group_limits(limits, &p.position)?;
        // 같은 선수에게 임무가 둘이면 뒤의 것 (new Map과 같다)
        let task = match play.assignments.iter().rev().find(|a| a.slot == p.slot).map(|a| &a.task) { Some(Task::Route(r)) => Some(r), _ => None };
        let route = task.map(|t| compile_route(t, start, setup, rule.settle_length.unwrap_or(SETTLE_LENGTH)));
        let run = route.as_ref().map(|r| (Path::new(r.points.clone()), effort_for(r, rule, task.unwrap().tempo, task.unwrap().delay)));
        let mut state = MoverState::at(start);
        let mut frames = Vec::with_capacity(steps / every + 1);
        for k in 0..=steps {
            let t = k as f64 * dt;
            if k % every == 0 { frames.push(Frame { t: js::fix(t, 3), pos: state.pos, speed: hyp(state.vel.x, state.vel.y) }); }
            if let (Some(r), Some((path, eff))) = (&route, &run) && t >= eff.reaction_delay - 1e-9 { state = step_along_path(state, r, path, &lim, eff, dt); }
        }
        players.push(PlayerTrace { slot: p.slot.clone(), position: p.position.clone(), label: task.and_then(|t| t.label.clone()), route, frames });
    }
    Ok(SimResult { setup, dt: dt * every as f64, players })
}

/// 꺾은선 하나를 한 선수가 따라 뛴다 (dt 0.02, 0.1초마다 기록).
pub fn follow_path(route: &CompiledRoute, lim: &MotionLimits, effort: &Effort, duration: f64) -> Vec<Frame> {
    let dt = 0.02;
    let path = Path::new(route.points.clone());
    let mut state = MoverState::at(route.points[0]);
    let mut frames = vec![];
    for k in 0..=js::round(duration / dt) as usize {
        let t = k as f64 * dt;
        if k % 5 == 0 { frames.push(Frame { t: js::fix(t, 3), pos: state.pos, speed: hyp(state.vel.x, state.vel.y) }); }
        if t >= effort.reaction_delay - 1e-9 { state = step_along_path(state, route, &path, lim, effort, dt); }
    }
    frames
}
