//! QB 드롭백, 공의 비행, 읽기 순서에 따른 패스 판단 (qb.ts). 값의 근거와 노드의 번호는 그쪽의 주석에 있다. 기본값은 params/pass_engine.json과 같다.
use crate::{dropkinds::ByStyle, js, js::hyp, kinematics::Effort, types::*};
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, borrow::Cow::Borrowed, collections::HashMap, f64::consts::PI};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum DropKind { #[serde(rename = "quick")] Quick, #[serde(rename = "3step")] Step3, #[serde(rename = "5step")] Step5, #[serde(rename = "7step")] Step7 }
impl DropKind { pub fn parse(s: &str) -> Option<Self> { Some(match s { "quick" => Self::Quick, "3step" => Self::Step3, "5step" => Self::Step5, "7step" => Self::Step7, _ => return None }) } }
/// Record<DropKind, number>
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ByDrop { pub quick: f64, #[serde(rename = "3step")] pub step3: f64, #[serde(rename = "5step")] pub step5: f64, #[serde(rename = "7step")] pub step7: f64 }
impl ByDrop { pub fn of(&self, k: DropKind) -> f64 { match k { DropKind::Quick => self.quick, DropKind::Step3 => self.step3, DropKind::Step5 => self.step5, DropKind::Step7 => self.step7 } } }
/// 체공 시간 = a + b*d + c*d^2 (d는 QB에서 도착점까지 야드)
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct AirTime { pub a: f64, pub b: f64, pub c: f64 }
/// "drift": QB가 수비수가 지금의 속도 그대로 간다고 본다
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Foresee { Drift }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QbRule {
    pub shotgun_min_depth: f64, pub drop_effort: ByStyle<Effort>, pub drop_depth: ByStyle<ByDrop>,
    pub read_dwell: f64, pub release_after_break: f64,
    /// 공이 도착할 때 가장 가까운 수비수가 이보다 멀 것으로 예상되면 열렸다고 본다(야드)
    pub open_separation: f64,
    pub anticipate: bool,
    /// 공 도착 순간 수비수와의 거리 → 비율
    pub interception_by_separation: Cow<'static, [[f64; 2]]>, pub air_time: AirTime, pub completion_by_separation: Cow<'static, [[f64; 2]]>,
    pub catch_radius: f64,
    /// 결과의 표 (N40의 B). 있으면 위의 두 표 대신 쓴다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub result_model: Option<PassResultModel>,
    /// 경기장 밖의 도착은 실패 (N40의 C)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub field_check: Option<bool>,
    /// 있으면 거리 대신 예상 성공률이 이 값 이상일 때 열렸다고 본다 (N40의 Q1)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub p_open: Option<f64>,
    /// 예상 거리의 오차의 표준편차 (N40의 Q2). 시드가 있을 때만
    #[serde(default, skip_serializing_if = "Option::is_none")] pub read_noise: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub foresee: Option<Foresee>,
    /// 깊은 곳(OPEN_DEPTHS[1])의 문턱 (N44의 F1)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub open_deep: Option<f64>,
    /// 공을 보고 달리는 수비수의 겨눔의 오차 (N44의 F2). 시드가 있을 때만
    #[serde(default, skip_serializing_if = "Option::is_none")] pub react_scatter: Option<f64>,
    /// 지역 수비 사이로 달려 올라가는 리시버의 문턱에 더하는 양 (N46의 A)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub run_need: Option<f64>,
    /// 대인 수비의 문턱에서 빼는 양 (N47의 B)과 깊은 곳의 양 (N48의 G)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub man_need: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub man_deep: Option<f64>,
    /// RUN_UP[1]야드 너머의 run_need (N48의 F)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub run_far: Option<f64>,
    /// run_need 때문에만 막힌 리시버를 바로 지나친다 (N49의 W)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub run_skip: Option<bool>,
    pub pressure_release: f64,
}
/// 성공과 인터셉트의 로지스틱. 계수의 차례는 params/pass_result.json의 설명과 같다.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PassResultModel { pub sep_knots: Cow<'static, [f64]>, pub dist_knots: Cow<'static, [f64]>, pub sep_range: [f64; 2], pub dist_range: [f64; 2], pub complete: Cow<'static, [f64]>, pub intercept: Cow<'static, [f64]> }
const RESULT_MODEL: PassResultModel = PassResultModel {
    sep_knots: Borrowed(&[0.5, 1.0, 1.5, 2.0, 3.0, 5.0]), dist_knots: Borrowed(&[10.0, 15.0, 20.0, 30.0, 40.0]), sep_range: [0.2, 9.0], dist_range: [5.0, 50.0],
    complete: Borrowed(&[-1.996466, 0.636356, 1.16269, -0.012356, 0.408267, 0.03801, -0.36912, -0.191929, -0.427265, 0.033876, -0.600639, -0.80269, -0.492572, 0.080418, 0.469693]),
    intercept: Borrowed(&[-2.669099, 0.445101, -0.836999, 0.10139, -0.35276, -0.581761, -0.378906, 0.049883, 0.195325, 0.446941, 0.37103, 1.163295, -0.658712, -0.290256, 0.68703]),
};
/// 2018 시즌의 던진 패스 모두에 맞춘 값 (params/pass_result.json).
pub static DEFAULT_RESULT_MODEL: PassResultModel = RESULT_MODEL;
/// N39의 값에, 그 뒤에 더한 것들을 얹은 규칙
const fn qb_rule(result_model: Option<PassResultModel>, field_check: Option<bool>, open_deep: Option<f64>, read_noise: Option<f64>, run_need: Option<f64>, man_need: Option<f64>) -> QbRule {
    QbRule {
        shotgun_min_depth: 3.0,
        drop_effort: ByStyle { shotgun: Effort { reaction_delay: 0.2, accel_scale: 0.4, cruise_speed: 2.0, corner_tolerance: 0.2, stop_time: None }, under_center: Effort { reaction_delay: 0.2, accel_scale: 1.0, cruise_speed: 3.75, corner_tolerance: 0.2, stop_time: None } },
        drop_depth: ByStyle { shotgun: ByDrop { quick: 5.5, step3: 6.5, step5: 8.0, step7: 9.5 }, under_center: ByDrop { quick: 3.0, step3: 5.0, step5: 8.3, step7: 10.0 } },
        read_dwell: 0.5, release_after_break: 0.3, open_separation: 1.5, anticipate: true,
        interception_by_separation: Borrowed(&[[0.42, 0.037], [0.75, 0.049], [1.23, 0.052], [1.76, 0.027], [2.48, 0.02], [3.91, 0.007], [7.06, 0.001]]), air_time: AirTime { a: 0.282, b: 0.022, c: 0.000486 },
        completion_by_separation: Borrowed(&[[0.5, 0.427], [1.5, 0.694], [2.5, 0.816], [4.0, 0.891], [7.0, 0.93]]),
        catch_radius: 1.0, pressure_release: 0.1,
        result_model, field_check, open_deep, read_noise, run_need, man_need, p_open: None, foresee: None, react_scatter: None, man_deep: None, run_far: None, run_skip: None,
    }
}
/// N39까지의 규칙 (예전 숫자를 다시 낼 때). 표는 빌린 것이라 clone에 힙을 쓰지 않는다.
pub static N39_QB_RULE: QbRule = qb_rule(None, None, None, None, None, None);
/// 기본값 (N47의 판정으로 바뀜)
pub static DEFAULT_QB_RULE: QbRule = qb_rule(Some(RESULT_MODEL), Some(true), Some(1.0), Some(0.5), Some(99.0), Some(0.5));
#[derive(Clone, Copy, Debug, Default)]
pub struct QbCandidate { pub p_open: Option<f64>, pub read_dwell: Option<f64>, pub read_noise: Option<f64> }
/// N40의 후보. 값이 없으면 Q0 (결과의 표와 경기장만), p_open이 있으면 Q1, read_noise까지 있으면 Q2.
pub fn qb_candidate(c: QbCandidate) -> QbRule {
    let mut r = qb_rule(Some(RESULT_MODEL), Some(true), None, c.read_noise, None, None);
    r.p_open = c.p_open;
    if let Some(d) = c.read_dwell { r.read_dwell = d; }
    r
}
/// 명령줄의 --qb=n39 | base | pOpen,readDwell[,readNoise]. 없으면 None (엔진의 기본값).
pub fn qb_arg(argv: &[String]) -> Res<Option<QbRule>> {
    let Some(s) = argv.iter().find_map(|a| a.strip_prefix("--qb=")) else { return Ok(None) };
    if s == "n39" { return Ok(Some(N39_QB_RULE.clone())); }
    if s == "base" { return Ok(Some(qb_candidate(QbCandidate::default()))); }
    let v: Vec<f64> = s.split(',').map(crate::run::number).collect();
    let finite = |i: usize| v.get(i).copied().filter(|x| x.is_finite());
    let (Some(p_open), Some(read_dwell)) = (finite(0), finite(1)) else { return Err(format!("--qb를 읽을 수 없습니다: {s}")) };
    Ok(Some(qb_candidate(QbCandidate { p_open: Some(p_open), read_dwell: Some(read_dwell), read_noise: v.get(2).copied().filter(|x| *x != 0.0 && !x.is_nan()) })))
}

pub fn air_time(dist: f64, rule: &QbRule) -> f64 { rule.air_time.a + rule.air_time.b * dist + rule.air_time.c * dist * dist }

fn lookup(t: &[[f64; 2]], separation: f64) -> f64 {
    if separation <= t[0][0] { return t[0][1]; }
    for w in t.windows(2) { let (a, b) = (w[0], w[1]); if separation <= b[0] { return a[1] + ((b[1] - a[1]) * (separation - a[0])) / (b[0] - a[0]); } }
    t[t.len() - 1][1]
}
fn clamp(x: f64, [lo, hi]: [f64; 2]) -> f64 { js::min(hi, js::max(lo, x)) }
fn logistic(m: &PassResultModel, w: &[f64], separation: f64, distance: f64) -> f64 {
    let (s, d) = (clamp(separation, m.sep_range), clamp(distance, m.dist_range));
    let x = [1.0, s, d / 10.0, (s * d) / 10.0].into_iter().chain(m.sep_knots.iter().map(|k| js::max(0.0, s - k))).chain(m.dist_knots.iter().map(|k| js::max(0.0, d - k) / 10.0));
    1.0 / (1.0 + js::exp(-x.enumerate().fold(0.0, |t, (i, v)| t + v * w[i])))
}
/// separation은 도착 때 가장 가까운 수비수와의 거리, distance는 QB에서 도착점까지(야드. TypeScript의 기본은 15). result_model이 없으면 distance는 쓰지 않는다.
pub fn completion_probability(separation: f64, rule: &QbRule, distance: f64) -> f64 { match &rule.result_model { Some(m) => logistic(m, &m.complete, separation, distance), None => lookup(&rule.completion_by_separation, separation) } }
pub fn interception_probability(separation: f64, rule: &QbRule, distance: f64) -> f64 { match &rule.result_model { Some(m) => logistic(m, &m.intercept, separation, distance), None => lookup(&rule.interception_by_separation, separation) } }

/// 움직이는 리시버를 향해 던질 지점과 체공 시간. 공이 날아가는 동안 리시버가 지금 속도로 간다고 본다.
pub fn lead_point(qb: Vec2, receiver: Vec2, receiver_vel: Vec2, rule: &QbRule) -> (Vec2, f64) {
    let (mut aim, mut time) = (receiver, 0.0);
    for _ in 0..4 {
        time = air_time(hyp(aim.x - qb.x, aim.y - qb.y), rule);
        aim = v2(receiver.x + receiver_vel.x * time, receiver.y + receiver_vel.y * time);
    }
    (aim, time)
}

const BREAK_ANGLE: f64 = (25.0 * PI) / 180.0;
/// 리시버가 처음 꺾거나 멈추는 시각(초). 0.4초 떨어진 앞뒤 0.3초 구간의 방향이 크게 다르거나, 속도가 그때까지의 최고의 절반 아래로 떨어지는 첫 순간. 없으면 None.
pub fn break_time(path: &[Vec2]) -> Option<f64> {
    let vel = |a: usize, b: usize| { let s = (b - a) as f64 * 0.1; v2((path[b].x - path[a].x) / s, (path[b].y - path[a].y) / s) };
    let mut peak = 0.0;
    for i in 8..path.len().saturating_sub(5) {
        let (a, b) = (vel(i - 5, i - 2), vel(i + 2, i + 5));
        let (sa, sb) = (hyp(a.x, a.y), hyp(b.x, b.y));
        peak = js::max(peak, sa);
        if peak > 4.0 && sb < 0.5 * peak { return Some(i as f64 / 10.0); }
        if sa > 3.0 && sb > 3.0 && js::acos(js::max(-1.0, js::min(1.0, (a.x * b.x + a.y * b.y) / (sa * sb)))) > BREAK_ANGLE { return Some(i as f64 / 10.0); }
    }
    None
}

pub const OPEN_DEPTHS: [f64; 2] = [5.0, 20.0];
pub const RUN_UP: [f64; 2] = [4.0, 20.0];
/// OPEN_DEPTHS 사이에서 0부터 1까지
fn deepness(depth: f64) -> f64 { js::min(1.0, js::max(0.0, (depth - OPEN_DEPTHS[0]) / (OPEN_DEPTHS[1] - OPEN_DEPTHS[0]))) }
/// 이 깊이에서 열렸다고 보는 거리 (깊이를 모르면 0)
pub fn open_need(rule: &QbRule, depth: f64) -> f64 { match rule.open_deep { None => rule.open_separation, Some(deep) => rule.open_separation + (deep - rule.open_separation) * deepness(depth) } }
/// 대인 수비수가 가장 가까울 때 문턱에서 빼는 양
pub fn man_ease(rule: &QbRule, depth: f64) -> f64 { let a = rule.man_need.unwrap_or(0.0); match rule.man_deep { None => a, Some(deep) => a + (deep - a) * deepness(depth) } }
/// 지역 수비 사이로 달려 올라가는 리시버에게 더하는 양
pub fn run_extra(rule: &QbRule, depth: f64) -> f64 { if depth < RUN_UP[1] { rule.run_need } else { rule.run_far }.unwrap_or(0.0) }

/// QB가 보는 리시버 하나. ready_time: 이 시각 전에는 던지지 않는다. p_complete: 예상 성공률 (rule.p_open이 있을 때 separation 대신). run_up: 지역 수비 사이로 달려 올라감. man: 도착점에서 가장 가까운 수비수가 대인 수비.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ReadView<'a> { pub slot: &'a str, pub separation: f64, pub depth: Option<f64>, pub ready_time: Option<f64>, pub p_complete: Option<f64>, pub run_up: bool, pub man: bool }
/// run_skip으로 지나친 리시버와 그 시각
pub type Passed<'a> = HashMap<&'a str, f64>;
/// 지나친 리시버를 뺀 것. 모두 지나쳤으면 모두
pub fn unpassed<'a>(views: &[ReadView<'a>], passed: &Passed) -> Vec<ReadView<'a>> {
    let v: Vec<ReadView> = views.iter().filter(|x| !passed.contains_key(x.slot)).copied().collect();
    if v.is_empty() { views.to_vec() } else { v }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadReason { Open, LastRead, Waiting }
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadDecision<'a> { #[serde(skip_serializing_if = "Option::is_none")] pub throw_to: Option<&'a str>, pub looking: &'a str, pub reason: ReadReason }

fn is_open(v: &ReadView, rule: &QbRule) -> bool {
    if let Some(p) = rule.p_open { return v.p_complete.unwrap_or(0.0) >= p; }
    let depth = v.depth.unwrap_or(0.0);
    let ease = if v.man { man_ease(rule, depth) } else { 0.0 };
    let floor = if ease != 0.0 && !ease.is_nan() { 0.0 } else { f64::NEG_INFINITY };
    v.separation >= js::max(floor, open_need(rule, depth) + (if v.run_up { run_extra(rule, depth) } else { 0.0 }) - ease)
}
/// 읽기 순서 판단. set_time(드롭백을 마친 시각)부터 순서대로, 한 리시버를 ready_time부터 read_dwell 동안 본다. 열렸으면 던지고, 마지막까지 열리지 않으면 가장 열린 리시버에게 던진다.
/// passed는 run_skip으로 지나친 리시버들이다 (부르는 쪽이 플레이마다 하나를 두고 넘긴다).
pub fn decide_read<'a>(t: f64, set_time: f64, progression: &'a [String], views: &[ReadView<'a>], rule: &QbRule, passed: &mut Passed<'a>) -> ReadDecision<'a> {
    if t < set_time { return ReadDecision { throw_to: None, looking: progression.first().map_or("", |s| s), reason: ReadReason::Waiting }; }
    let held = |v: &ReadView| rule.run_skip == Some(true) && rule.p_open.is_none() && v.run_up && v.depth.unwrap_or(0.0) < RUN_UP[1] && !is_open(v, rule) && is_open(&ReadView { run_up: false, ..*v }, rule);
    let mut start = set_time;
    for slot in progression {
        let slot = slot.as_str();
        let view = views.iter().find(|v| v.slot == slot);
        let from = js::max(start, view.and_then(|v| v.ready_time).unwrap_or(0.0));
        let end = from + rule.read_dwell;
        if let Some(v) = view && t >= from - 1e-9 && t < end - 1e-9 && !passed.contains_key(slot) && held(v) { passed.insert(slot, t); }
        if let Some(&at) = passed.get(slot) { start = js::max(from, at); continue; } // 다음 리시버의 시간은 지나친 때부터 센다
        if t < end - 1e-9 {
            let open = view.is_some_and(|v| t >= from - 1e-9 && is_open(v, rule));
            return ReadDecision { throw_to: open.then_some(slot), looking: slot, reason: if open { ReadReason::Open } else { ReadReason::Waiting } };
        }
        start = end;
    }
    let read: Vec<ReadView> = views.iter().filter(|v| progression.iter().any(|p| p == v.slot)).copied().collect();
    let mut left = unpassed(&read, passed);
    left.sort_by(|a, b| if rule.p_open.is_some() { js::cmp(b.p_complete.unwrap_or(0.0), a.p_complete.unwrap_or(0.0)) } else { js::cmp(b.separation, a.separation) });
    ReadDecision { throw_to: Some(left[0].slot), looking: left[0].slot, reason: ReadReason::LastRead }
}
