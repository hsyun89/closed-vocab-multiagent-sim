//! 그린 루트를 꺾은선으로 (route.ts).
use crate::{field::NFL_FIELD, js, types::*};
use std::f64::consts::PI;

#[derive(Clone, Debug, PartialEq)]
pub struct CompiledRoute {
    /// 꺾은선. points[0]은 정렬 위치
    pub points: Vec<Vec2>,
    /// 마지막 점에서 멈추는가 (settle)
    pub stop_at_end: bool,
    /// 마지막 구간이 길이 없이 계속 달리는 구간인가
    pub open_end: bool,
}
const OPEN_END: f64 = 40.0;
pub const SETTLE_LENGTH: f64 = 1.5;
const SIDELINE_MARGIN: f64 = 1.0;

/// 루트 모양을 필드 좌표의 꺾은선으로 바꾼다. 바깥(+)은 볼에서 멀어지는 쪽이다.
pub fn compile_route(task: &RouteTask, start: Vec2, setup: FieldSetup, settle_length: f64) -> CompiledRoute {
    let out_sign = if start.x >= setup.ball_x { 1.0 } else { -1.0 };
    let dir = |deg: f64| { let r = (deg * PI) / 180.0; v2(js::sin(r) * out_sign, js::cos(r)) };
    let mut pts = vec![start];
    let mut push = |d: Vec2, len: f64| {
        let last = pts[pts.len() - 1];
        let mut l = len; // 사이드라인을 넘지 않도록 구간을 자른다
        if d.x > 1e-9 { l = js::min(l, (NFL_FIELD.width - SIDELINE_MARGIN - last.x) / d.x); }
        if d.x < -1e-9 { l = js::min(l, (SIDELINE_MARGIN - last.x) / d.x); }
        if l > 1e-6 { pts.push(v2(last.x + d.x * l, last.y + d.y * l)); }
    };
    let none = vec![];
    let breaks = task.shape.breaks.as_ref().unwrap_or(&none);
    let stem = &task.shape.stem;
    let stem_dir = dir(stem.direction_deg.unwrap_or(0.0));
    let target_y = if task.depth_reference.unwrap_or(DepthReference::Los) == DepthReference::Los { setup.los_y + stem.depth } else { start.y + stem.depth };
    push(stem_dir, if breaks.is_empty() { OPEN_END } else { js::max(0.0, (target_y - start.y) / stem_dir.y) });
    let (mut stop_at_end, mut open_end) = (false, breaks.is_empty());
    for (i, b) in breaks.iter().enumerate() {
        let (last, settle) = (i == breaks.len() - 1, b.settle.unwrap_or(false));
        push(dir(b.direction_deg), b.length.unwrap_or(if settle { settle_length } else { OPEN_END }));
        if last && settle { stop_at_end = true; }
        if last { open_end = b.length.is_none() && !settle; }
    }
    CompiledRoute { points: pts, stop_at_end, open_end }
}
