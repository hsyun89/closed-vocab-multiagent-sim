//! 핸드오프까지의 볼캐리어: 공을 받을 때의 상태(시각, 자리, 속도)를 실제 런의 값에 맞춘 길 (handoff.ts). 값은 params/run_handoff.json과 같아야 한다.
use crate::{args, js, js::{hyp, Rng}, kinematics::MotionLimits, run::quantile_draw, types::*};
use serde::{Deserialize, Serialize};

/// 공을 받을 때의 상태: 시각(초), 앞으로 간 거리, 겨냥점까지의 좌우 거리 가운데 옆으로 간 비율, 속도.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffState { pub time: f64, pub forward: f64, pub lateral_share: f64, pub speed: f64 }
/// 센터 밑: depth에서의 값과 깊이 1야드마다의 기울기. 깊이는 depth_min과 depth_max 사이로 자른다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnderCenter { #[serde(flatten)] pub state: HandoffState, pub depth: f64, pub time_per_yard: f64, pub forward_per_yard: f64, pub depth_min: f64, pub depth_max: f64 }
/// 샷건: side는 공에서 플레이의 방향으로 잰 좌우 자리.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ShotgunSpot { pub side: f64, #[serde(flatten)] pub state: HandoffState }
/// qb_under_center: 쿼터백이 라인에서 이만큼 안에 있으면 센터 밑. shotgun: 건너가는 백, 피스톨, 플레이 쪽 백.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffRule { pub qb_under_center: f64, pub under_center: UnderCenter, pub shotgun: [ShotgunSpot; 3] }
const fn state(time: f64, forward: f64, lateral_share: f64, speed: f64) -> HandoffState { HandoffState { time, forward, lateral_share, speed } }
pub const DEFAULT_HANDOFF: HandoffRule = HandoffRule {
    qb_under_center: 2.5,
    under_center: UnderCenter { state: state(1.31, 2.43, 0.67, 4.69), depth: -7.0, time_per_yard: -0.118, forward_per_yard: -0.206, depth_min: -8.2, depth_max: -5.4 },
    shotgun: [ShotgunSpot { side: -2.49, state: state(1.1, 1.11, 0.36, 4.25) }, ShotgunSpot { side: 0.0, state: state(1.2, 1.81, 0.43, 4.7) }, ShotgunSpot { side: 2.44, state: state(1.2, 1.08, 0.22, 2.82) }],
};
/// 공을 받는 자리가 스크리미지 라인에서 적어도 이만큼 뒤에 있게 한다.
pub const MIN_HANDOFF_DEPTH: f64 = 1.0;
/// 플레이의 방향(+1 오른쪽): 겨냥점이 공의 어느 쪽인가. 같은 줄이면 볼캐리어가 선 쪽의 반대, 그것도 없으면 오른쪽.
pub fn play_dir_of(start: Vec2, aim: Vec2, ball_x: f64) -> f64 { js::or(js::or(js::sign(aim.x - ball_x), -js::sign(start.x - ball_x)), 1.0) }

/// 이 볼캐리어가 공을 받을 때의 상태.
pub fn handoff_state_of(start: Vec2, aim: Vec2, ball_x: f64, shotgun: bool, rule: &HandoffRule) -> HandoffState {
    if !shotgun {
        let u = &rule.under_center;
        let d = js::min(u.depth_max, js::max(u.depth_min, start.y)) - u.depth;
        return HandoffState { time: u.state.time + u.time_per_yard * d, forward: u.state.forward + u.forward_per_yard * d, ..u.state };
    }
    let g = &rule.shotgun;
    let x = play_dir_of(start, aim, ball_x) * (start.x - ball_x);
    if x <= g[0].side { return g[0].state; }
    for w in g.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        if x <= b.side {
            let f = (x - a.side) / (b.side - a.side);
            let mix = |p: f64, q: f64| p + (q - p) * f;
            return state(mix(a.state.time, b.state.time), mix(a.state.forward, b.state.forward), mix(a.state.lateral_share, b.state.lateral_share), mix(a.state.speed, b.state.speed));
        }
    }
    g[g.len() - 1].state
}

/// 길 위에서 간 거리: 제자리에서 f × a0 × (1 − v / v0)로 tau초 동안 가속.
fn env_dist(tau: f64, f: f64, lim: &MotionLimits) -> f64 { let k = (f * lim.a0) / lim.v0; if tau <= 0.0 { 0.0 } else { lim.v0 * tau - (lim.v0 / k) * (1.0 - js::exp(-k * tau)) } }
/// 마지막 0.1초의 평균 속도가 v가 되는 가속 시간 (가속 계수 f).
fn env_time(v: f64, f: f64, lim: &MotionLimits) -> f64 { let k = (f * lim.a0) / lim.v0; -js::log(((lim.v0 - v) * 0.1 * k) / (lim.v0 * (js::exp(0.1 * k) - 1.0))) / k }
fn bisect(g: impl Fn(f64) -> f64, mut lo: f64, mut hi: f64) -> f64 { for _ in 0..60 { let m = (lo + hi) / 2.0; if g(m) > 0.0 { hi = m; } else { lo = m; } } (lo + hi) / 2.0 }
/// 시각 → 간 거리의 꼴.
#[derive(Clone, Copy, Debug)]
enum Curve { Still, Ramp { wait: f64, f: f64 }, Cruise { f: f64, tc: f64, d1: f64, v: f64 }, Stretch { full: f64 } }
/// f: 가속 계수. capped: 길이 짧아 속도를 내렸는가. cruise: 길이 길어 speed에 닿은 뒤 그 속도로 갔는가.
#[derive(Clone, Copy, Debug)]
pub struct SpeedProfile { pub f: f64, pub wait: f64, pub speed: f64, pub capped: bool, pub cruise: bool, length: f64, lim: MotionLimits, curve: Curve }
impl SpeedProfile {
    /// 시각 t까지 간 거리.
    pub fn at(&self, t: f64) -> f64 {
        let (l, lim) = (self.length, &self.lim);
        match self.curve {
            Curve::Still => 0.0,
            Curve::Ramp { wait, f } => js::min(l, env_dist(t - wait, f, lim)),
            Curve::Cruise { f, tc, d1, v } => js::min(l, if t <= tc { env_dist(t, f, lim) } else { d1 + v * (t - tc) }),
            Curve::Stretch { full } => (l * env_dist(t, 1.0, lim)) / full,
        }
    }
}
/// 길이 l의 길을 t초에 가서 마지막 0.1초의 평균 속도가 v가 되게 한다. 가속은 운동 한계 안이다.
pub fn speed_profile(l: f64, t: f64, v: f64, lim: &MotionLimits) -> SpeedProfile {
    const F_MIN: f64 = 0.02;
    let dist_at = |f: f64, vv: f64| env_dist(env_time(vv, f, lim), f, lim); // f가 작을수록 오래, 멀리 간다
    let make = |f: f64, wait: f64, speed: f64, capped: bool, cruise: bool, curve: Curve| SpeedProfile { f, wait, speed, capped, cruise, length: l, lim: *lim, curve };
    if l < 1e-6 { return make(0.0, t, 0.0, true, false, Curve::Still); }
    if dist_at(1.0, v) > l { // 길이 짧다: 한계까지 가속해 닿는 속도까지만
        let vv = bisect(|x| dist_at(1.0, x) - l, 0.05, v);
        let wait = js::max(0.0, t - env_time(vv, 1.0, lim));
        return make(1.0, wait, vv, true, false, Curve::Ramp { wait, f: 1.0 });
    }
    let f = if dist_at(F_MIN, v) < l { F_MIN } else { bisect(|x| l - dist_at(x, v), F_MIN, 1.0) };
    let tau = env_time(v, f, lim);
    if tau <= t { return make(f, t - tau, v, false, false, Curve::Ramp { wait: t - tau, f }); }
    // 길이 길다: 처음부터 가속해 v에 닿은 뒤 그 속도로 간다
    let t1 = |g: f64| (-js::log(1.0 - v / lim.v0) * lim.v0) / (g * lim.a0);
    let cruise_dist = |g: f64| env_dist(js::min(t, t1(g)), g, lim) + v * js::max(0.0, t - t1(g));
    if cruise_dist(1.0) >= l {
        let g = bisect(|x| cruise_dist(x) - l, f, 1.0);
        let tc = t1(g);
        return make(g, 0.0, v, false, true, Curve::Cruise { f: g, tc, d1: env_dist(tc, g, lim), v });
    }
    // 그래도 모자라다: 한계까지 가속해 v보다 빠른 속도에 닿은 뒤 그 속도로 간다
    let tv = |w: f64| (-js::log(1.0 - w / lim.v0) * lim.v0) / lim.a0;
    let fast = |w: f64| env_dist(js::min(t, tv(w)), 1.0, lim) + w * js::max(0.0, t - tv(w));
    let v_top = lim.v0 * (1.0 - js::exp((-lim.a0 * t) / lim.v0));
    if fast(v_top) < l { let full = env_dist(t, 1.0, lim); return make(l / full, 0.0, (v_top * l) / full, false, true, Curve::Stretch { full }); } // 한계로도 닿지 못하는 자리: 같은 꼴을 늘린다
    let w = bisect(|x| fast(x) - l, v, v_top);
    let tc = tv(w);
    make(1.0, 0.0, w, false, true, Curve::Cruise { f: 1.0, tc, d1: env_dist(tc, 1.0, lim), v: w })
}

/// 받는 상태의 퍼짐 (N30): "실제 − 규칙의 값"의 분위.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HandoffSpread { pub time: &'static [f64], pub lateral: &'static [f64], pub forward: &'static [f64], pub speed: &'static [f64] }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpreadTable { pub under_center: HandoffSpread, pub shotgun: HandoffSpread }
/// 분위의 자리 (N31).
pub const SPREAD_P: [f64; 17] = [0.0, 0.005, 0.01, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99, 0.995, 1.0];
/// params/run_handoff.json의 state_spread와 같은 값.
pub const HANDOFF_SPREAD: SpreadTable = SpreadTable {
    under_center: HandoffSpread {
        time: &[-0.82, -0.58, -0.48, -0.29, -0.2, -0.11, -0.06, -0.03, 0.01, 0.04, 0.07, 0.11, 0.17, 0.22, 0.3, 0.37, 1.21],
        lateral: &[-5.9, -4.39, -3.86, -2.61, -1.99, -1.4, -0.93, -0.58, -0.28, 0.01, 0.31, 0.66, 1.27, 1.92, 2.76, 3.16, 4.47],
        forward: &[-6.74, -2.47, -2.37, -1.72, -1.03, -0.56, -0.3, -0.09, 0.08, 0.26, 0.44, 0.63, 0.9, 1.16, 1.85, 2.07, 2.76],
        speed: &[-3.97, -2.23, -1.98, -1.29, -1.02, -0.67, -0.39, -0.22, 0.0, 0.18, 0.42, 0.72, 1.03, 1.35, 1.99, 2.19, 3.02],
    },
    shotgun: HandoffSpread {
        time: &[-0.73, -0.57, -0.5, -0.33, -0.21, -0.12, -0.1, -0.02, 0.0, 0.0, 0.09, 0.1, 0.2, 0.3, 0.4, 0.45, 1.22],
        lateral: &[-10.83, -2.39, -1.86, -1.47, -1.13, -0.75, -0.44, -0.22, -0.05, 0.1, 0.36, 0.57, 0.87, 1.19, 2.9, 3.91, 5.75],
        forward: &[-1.92, -1.83, -1.66, -1.1, -0.93, -0.7, -0.47, -0.26, -0.07, 0.09, 0.21, 0.43, 0.72, 0.97, 1.51, 1.84, 2.15],
        speed: &[-4.17, -3.68, -3.25, -2.31, -1.53, -0.89, -0.45, -0.2, -0.02, 0.17, 0.39, 0.68, 1.2, 1.57, 2.39, 2.77, 3.22],
    },
};
/// N30의 표: 분위 0, 10, …, 100%. 그때의 숫자를 다시 내는 데만 쓴다.
pub const HANDOFF_SPREAD_N30: SpreadTable = SpreadTable {
    under_center: HandoffSpread {
        time: &[-0.82, -0.2, -0.11, -0.06, -0.03, 0.01, 0.04, 0.07, 0.11, 0.17, 1.21],
        lateral: &[-5.9, -1.99, -1.4, -0.93, -0.58, -0.28, 0.01, 0.31, 0.66, 1.27, 4.47],
        forward: &[-6.74, -1.03, -0.56, -0.3, -0.09, 0.08, 0.26, 0.44, 0.63, 0.9, 2.76],
        speed: &[-3.97, -1.02, -0.67, -0.39, -0.22, 0.0, 0.18, 0.42, 0.72, 1.03, 3.02],
    },
    shotgun: HandoffSpread {
        time: &[-0.73, -0.21, -0.12, -0.1, -0.02, 0.0, 0.0, 0.09, 0.1, 0.2, 1.22],
        lateral: &[-10.83, -1.13, -0.75, -0.44, -0.22, -0.05, 0.1, 0.36, 0.57, 0.87, 5.75],
        forward: &[-1.92, -0.93, -0.7, -0.47, -0.26, -0.07, 0.09, 0.21, 0.43, 0.72, 2.15],
        speed: &[-4.17, -1.53, -0.89, -0.45, -0.2, -0.02, 0.17, 0.39, 0.68, 1.2, 3.22],
    },
};
/// 분위의 자리 p와 값 q를 곧게 이은 분포에서 u(0~1)에 맞는 값. p의 바깥은 끝의 값.
pub fn quantile_at(p: &[f64], q: &[f64], u: f64) -> f64 {
    if u <= p[0] { return q[0]; }
    for i in 1..p.len() { if u <= p[i] { return q[i - 1] + ((q[i] - q[i - 1]) * (u - p[i - 1])) / (p[i] - p[i - 1]); } }
    q[q.len() - 1]
}
/// lateral: 좌우만 (기본값). all: 넷 모두. none: 퍼짐 없음 (N22~N29). n30, n30_all: N30의 표로 좌우만, 넷 모두.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SpreadKind { Lateral, All, None, N30, N30All }
impl SpreadKind { pub fn name(self) -> &'static str { match self { SpreadKind::Lateral => "lateral", SpreadKind::All => "all", SpreadKind::None => "none", SpreadKind::N30 => "n30", SpreadKind::N30All => "n30_all" } } }
pub const DEFAULT_HANDOFF_SPREAD: SpreadKind = SpreadKind::Lateral;
/// 명령줄에서: --no-handoff-spread, --handoff-spread=lateral|all|none|n30|n30_all. 없으면 None(기본값).
pub fn spread_arg(argv: &[String]) -> Res<Option<SpreadKind>> {
    if args::has(argv, "--no-handoff-spread") { return Ok(Some(SpreadKind::None)); }
    let Some(v) = args::arg(argv, "handoff-spread") else { return Ok(None) };
    [SpreadKind::Lateral, SpreadKind::All, SpreadKind::None, SpreadKind::N30, SpreadKind::N30All].into_iter().find(|k| k.name() == v).map(Some).ok_or_else(|| format!("--handoff-spread는 lateral, all, none, n30, n30_all: {v}"))
}

/// spread와 seed를 함께 주면 받는 상태를 시드마다 퍼지게 한다. 난수는 엔진의 것과 다른 줄기다.
#[derive(Clone, Copy, Debug)]
pub struct HandoffOptions { pub shotgun: bool, pub lim: MotionLimits, pub spread: Option<SpreadKind>, pub seed: Option<f64> }
/// 스냅에서 핸드오프까지 0.1초 간격의 볼캐리어의 자리. start와 aim은 y가 스크리미지 라인 기준인 좌표. 받는 시각 뒤 다음 0.1초 눈금까지는 받을 때의 속도로 같은 길을 더 간다.
pub fn handoff_script(start: Vec2, aim: Vec2, ball_x: f64, opt: &HandoffOptions, rule: &HandoffRule) -> Vec<Vec2> {
    let st = handoff_state_of(start, aim, ball_x, opt.shotgun, rule);
    let mut h = handoff_spot(start, aim, &st);
    let (Some(kind), Some(seed)) = (opt.spread.filter(|k| *k != SpreadKind::None), opt.seed) else { return straight_script(start, h, st.time, st.speed, &opt.lim) };
    let mut r = Rng::of(seed * 2654435761.0 + 54321.0);
    let u = [r.next(), r.next(), r.next(), r.next()];
    let old = matches!(kind, SpreadKind::N30 | SpreadKind::N30All);
    let table = if old { &HANDOFF_SPREAD_N30 } else { &HANDOFF_SPREAD };
    let q = if opt.shotgun { &table.shotgun } else { &table.under_center };
    let draw = |a: &[f64], v: f64| if old { quantile_draw(a, v) } else { quantile_at(&SPREAD_P, a, v) };
    h.x += play_dir_of(start, aim, ball_x) * draw(q.lateral, u[0]);
    if !matches!(kind, SpreadKind::All | SpreadKind::N30All) { return straight_script(start, h, st.time, st.speed, &opt.lim); }
    h.y = start.y + js::min(h.y - start.y + draw(q.forward, u[1]), js::max(0.0, -start.y - MIN_HANDOFF_DEPTH));
    straight_script(start, h, js::max(0.3, st.time + draw(q.time, u[2])), js::min(0.95 * opt.lim.v0, js::max(0.3, st.speed + draw(q.speed, u[3]))), &opt.lim)
}
/// 출발점에서 받는 자리 h까지 곧게, 시각 t에 닿고 마지막 0.1초의 속도가 speed가 되게 간다.
pub fn straight_script(start: Vec2, h: Vec2, t: f64, speed: f64, lim: &MotionLimits) -> Vec<Vec2> {
    let n = js::max(2.0, (t / 0.1 - 1e-6).ceil()) as usize;
    let l = hyp(h.x - start.x, h.y - start.y);
    let prof = speed_profile(l, t, speed, lim);
    let u = if l > 1e-9 { v2((h.x - start.x) / l, (h.y - start.y) / l) } else { v2(0.0, 1.0) };
    (0..=n).map(|k| { let s = k as f64 * 0.1; let d = if s < t { js::min(l, prof.at(s)) } else { l + prof.speed * (s - t) }; v2(start.x + u.x * d, start.y + u.y * d) }).collect()
}
/// 앞으로 갈 수 있는 만큼(MIN_HANDOFF_DEPTH까지)만.
fn ahead(start: Vec2, forward: f64) -> f64 { start.y + js::min(forward, js::max(0.0, -start.y - MIN_HANDOFF_DEPTH)) }
/// 공을 받는 자리 (규칙의 시각에 닿는 곳).
pub fn handoff_spot(start: Vec2, aim: Vec2, st: &HandoffState) -> Vec2 { v2(start.x + st.lateral_share * (aim.x - start.x), ahead(start, st.forward)) }

// ---- N21의 스크립트 (그때의 숫자를 다시 내는 데만 쓴다) ----
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffStateN21 { pub time: f64, pub forward: f64, pub lateral_share: f64, pub lateral_shift: f64, pub speed: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffRuleN21 { pub depth_split: f64, pub side_split: f64, pub under_center: HandoffStateN21, pub shotgun_across: HandoffStateN21, pub shotgun_center: HandoffStateN21, pub shotgun_play_side: HandoffStateN21 }
/// params/run_handoff.json의 n21과 같은 값.
pub const N21_HANDOFF: HandoffRuleN21 = HandoffRuleN21 {
    depth_split: -6.0, side_split: 1.0,
    under_center: HandoffStateN21 { time: 1.3, forward: 2.5, lateral_share: 0.6, lateral_shift: 0.0, speed: 4.69 },
    shotgun_across: HandoffStateN21 { time: 1.1, forward: 1.11, lateral_share: 0.36, lateral_shift: 0.0, speed: 4.24 },
    shotgun_center: HandoffStateN21 { time: 1.0, forward: 2.17, lateral_share: 0.39, lateral_shift: 0.0, speed: 4.68 },
    shotgun_play_side: HandoffStateN21 { time: 1.2, forward: 0.48, lateral_share: 0.0, lateral_shift: -0.78, speed: 2.94 },
};
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HandoffKind { UnderCenter, ShotgunAcross, ShotgunCenter, ShotgunPlaySide }
pub fn handoff_kind_of(start: Vec2, aim: Vec2, ball_x: f64, rule: &HandoffRuleN21) -> HandoffKind {
    if start.y <= rule.depth_split { return HandoffKind::UnderCenter; }
    let x0 = play_dir_of(start, aim, ball_x) * (start.x - ball_x);
    if x0 < -rule.side_split { HandoffKind::ShotgunAcross } else if x0 > rule.side_split { HandoffKind::ShotgunPlaySide } else { HandoffKind::ShotgunCenter }
}
/// 스냅에서 핸드오프까지 0.1초 간격의 볼캐리어의 자리. 마지막 점이 공을 받는 자리다.
pub fn handoff_script_n21(start: Vec2, aim: Vec2, ball_x: f64, rule: &HandoffRuleN21) -> Vec<Vec2> {
    let st = match handoff_kind_of(start, aim, ball_x, rule) { HandoffKind::UnderCenter => &rule.under_center, HandoffKind::ShotgunAcross => &rule.shotgun_across, HandoffKind::ShotgunCenter => &rule.shotgun_center, HandoffKind::ShotgunPlaySide => &rule.shotgun_play_side };
    let n = js::round(st.time / 0.1) as usize;
    let t = (n as f64 - 1.0) * 0.1;
    let h = v2(start.x + st.lateral_share * (aim.x - start.x) + st.lateral_shift * play_dir_of(start, aim, ball_x), ahead(start, st.forward));
    let (ax, ay) = (aim.x - h.x, aim.y - h.y);
    let d = hyp(ax, ay);
    let u = if d > 1e-6 { v2(ax / d, ay / d) } else { v2(0.0, 1.0) };
    let v = v2(u.x * st.speed, u.y * st.speed);
    let p = v2(h.x - v.x * 0.1, h.y - v.y * 0.1); // 마지막 구간의 앞 점. 거기까지는 곡선, 거기서부터는 속도 v로 곧게
    // 한 축의 자리: 0에서 d까지 t초에, 처음 속도 0, 끝 속도 v
    let axis = |d: f64, v: f64, s: f64| {
        let r = if d.abs() > 1e-9 { (v * t) / d } else { 0.0 };
        if r <= 0.0 { d * s } else if r <= 3.0 { d * (3.0 * s * s - 2.0 * s * s * s) + v * t * (s * s * s - s * s) } else { d * js::pow(s, r) }
    };
    let mut out: Vec<Vec2> = (0..n).map(|k| { let s = if n > 1 { k as f64 / (n as f64 - 1.0) } else { 1.0 }; v2(start.x + axis(p.x - start.x, v.x, s), start.y + axis(p.y - start.y, v.y, s)) }).collect();
    out.push(h);
    out
}
