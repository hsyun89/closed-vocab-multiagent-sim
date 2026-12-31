//! 템포 규칙: 그린 루트의 깊이로 실행 방식(Effort)을 정한다 (tempo.ts). 값은 params/tempo_rule.json과 같아야 한다.
use crate::{js, kinematics::Effort, route::CompiledRoute, types::Tempo};
use serde::{Deserialize, Serialize};
use std::f64::consts::PI;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TempoRule { pub reaction_delay: f64, pub accel_scale: f64, pub corner_tolerance: f64, pub depth_knots: Vec<f64>, pub cruise_at_knot: Vec<f64>, pub deep_depth: f64, pub deep_angle: [f64; 2], pub controlled_factor: f64,
    /// 꺾은 뒤 멈추는 루트에서 속도를 줄이는 데 쓰는 시간(초). 없으면 예전처럼 감속 한계의 0.9배로 선다 (N79)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub stop_time: Option<f64>,
    /// 길이를 적지 않은 "멈춤"에서 돌아오는 길이(야드). 없으면 1.5 (N79)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub settle_length: Option<f64> }
impl Default for TempoRule {
    fn default() -> Self { TempoRule { reaction_delay: 0.3, accel_scale: 0.9, corner_tolerance: 0.2, depth_knots: vec![0.0, 5.0, 10.0, 15.0, 20.0], cruise_at_knot: vec![3.25, 5.75, 7.25, 7.75, 7.75], deep_depth: 20.0, deep_angle: [25.0, 45.0], controlled_factor: 0.85, stop_time: None, settle_length: None } }
}

/// 설계 깊이: 루트가 얼마나 깊은 곳을 노리는가를 그린 선만 보고 정한다.
pub fn designed_depth(route: &CompiledRoute, rule: &TempoRule) -> f64 {
    let p = &route.points;
    let y0 = p[0].y;
    if !route.open_end { return js::max_of(p.iter().map(|q| q.y - y0)); }
    let (a, b) = (p[p.len() - 2], p[p.len() - 1]);
    let angle = (js::atan2((b.x - a.x).abs(), b.y - a.y) * 180.0) / PI;
    let break_depth = js::max(0.0, a.y - y0);
    let [lo, hi] = rule.deep_angle;
    let w = js::min(1.0, js::max(0.0, (hi - angle) / (hi - lo)));
    break_depth + w * js::max(0.0, rule.deep_depth - break_depth)
}
pub fn cruise_for_depth(depth: f64, rule: &TempoRule) -> f64 {
    let (k, c) = (&rule.depth_knots, &rule.cruise_at_knot);
    let d = js::min(js::max(depth, k[0]), k[k.len() - 1]);
    let mut i = 1;
    while i < k.len() - 1 && k[i] < d { i += 1; }
    c[i - 1] + ((c[i] - c[i - 1]) * (d - k[i - 1])) / (k[i] - k[i - 1])
}
/// 루트 하나의 실행 방식. delay는 코치가 지정한 지연 출발(초)이고 기본 반응 시간에 더한다.
pub fn effort_for(route: &CompiledRoute, rule: &TempoRule, tempo: Option<Tempo>, delay: Option<f64>) -> Effort {
    let auto = cruise_for_depth(designed_depth(route, rule), rule);
    let cruise_speed = match tempo { Some(Tempo::Full) => js::max_of(rule.cruise_at_knot.iter().copied()), Some(Tempo::Controlled) => auto * rule.controlled_factor, _ => auto };
    Effort { reaction_delay: rule.reaction_delay + delay.unwrap_or(0.0), accel_scale: rule.accel_scale, cruise_speed, corner_tolerance: rule.corner_tolerance, stop_time: rule.stop_time }
}
