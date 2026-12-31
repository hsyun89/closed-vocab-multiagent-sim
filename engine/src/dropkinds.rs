//! 드롭의 종류 (dropkinds.ts, N54): 롤아웃과 플레이 액션의 쿼터백의 길, 플레이 액션에 멈칫하는 언더니스 수비수, 핫 리드를 켜는 조건.
//! 길은 params/drop_kinds.json과 같아야 한다.
use crate::{args::has, field::NFL_FIELD, js, js::hyp, sim::Frame, types::*};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SnapStyle { Shotgun, UnderCenter }
/// Record<SnapStyle, T>
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByStyle<T> { pub shotgun: T, pub under_center: T }
impl<T> ByStyle<T> { pub fn of(&self, s: SnapStyle) -> &T { match s { SnapStyle::Shotgun => &self.shotgun, SnapStyle::UnderCenter => &self.under_center } } }

/// read_from: 읽기를 시작하는 시각(초). path: 0.1초마다 [스크리미지 라인 뒤의 깊이, 부른 쪽으로 간 거리]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropCurve { pub read_from: f64, pub path: Cow<'static, [[f64; 2]]> }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DropName { Rollout, PlayAction }
/// 여기 없는 종류는 읽지 않는다 (5step으로 본다).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct DropKinds { #[serde(default, skip_serializing_if = "Option::is_none")] pub rollout: Option<ByStyle<DropCurve>>, pub play_action: ByStyle<DropCurve> }
impl DropKinds { pub fn curve(&self, name: DropName, style: SnapStyle) -> Option<&DropCurve> { match name { DropName::Rollout => self.rollout.as_ref(), DropName::PlayAction => Some(&self.play_action) }.map(|c| c.of(style)) } }

const ROLLOUT: ByStyle<DropCurve> = ByStyle {
    shotgun: DropCurve { read_from: 2.0, path: Cow::Borrowed(&[[4.59, 0.0], [4.58, 0.0], [4.58, 0.0], [4.59, 0.0], [4.61, 0.0], [4.66, 0.02], [4.73, 0.04], [4.8, 0.05], [4.9, 0.09], [5.02, 0.15], [5.14, 0.25], [5.32, 0.38], [5.52, 0.57], [5.71, 0.78], [5.94, 1.01], [6.15, 1.32], [6.42, 1.62], [6.62, 2.02], [6.82, 2.38], [6.96, 2.74], [7.15, 3.17], [7.27, 3.48], [7.38, 3.86], [7.46, 4.34], [7.51, 4.88], [7.59, 5.5], [7.62, 5.65]]) },
    under_center: DropCurve { read_from: 2.4, path: Cow::Borrowed(&[[1.43, 0.0], [1.46, -0.01], [1.51, -0.02], [1.59, -0.05], [1.7, -0.1], [1.87, -0.17], [2.07, -0.27], [2.34, -0.4], [2.63, -0.52], [2.93, -0.68], [3.26, -0.83], [3.65, -0.98], [4.03, -1.12], [4.48, -1.22], [4.91, -1.29], [5.35, -1.25], [5.78, -1.25], [6.23, -1.19], [6.64, -1.0], [7.07, -0.76], [7.44, -0.48], [7.83, -0.16], [8.14, 0.13], [8.44, 0.48], [8.69, 0.72], [8.91, 1.15], [9.09, 1.41], [9.23, 1.92], [9.39, 2.44], [9.52, 2.91], [9.64, 3.24], [9.68, 3.77], [9.65, 4.44]]) },
};
const PLAY_ACTION: ByStyle<DropCurve> = ByStyle {
    shotgun: DropCurve { read_from: 2.1, path: Cow::Borrowed(&[[4.61, 0.0], [4.62, 0.0], [4.63, 0.0], [4.63, 0.0], [4.64, 0.0], [4.66, 0.0], [4.7, 0.0], [4.73, 0.0], [4.79, 0.0], [4.87, 0.0], [4.94, 0.0], [5.06, 0.0], [5.18, 0.0], [5.34, 0.0], [5.51, 0.0], [5.69, 0.0], [5.87, 0.0], [6.09, 0.0], [6.31, 0.0], [6.51, 0.0], [6.73, 0.0], [6.94, 0.0], [7.12, 0.0], [7.34, 0.0], [7.52, 0.0], [7.65, 0.0], [7.77, 0.0], [7.86, 0.0], [7.91, 0.0], [7.91, 0.0], [7.82, 0.0], [7.78, 0.0], [7.82, 0.0]]) },
    under_center: DropCurve { read_from: 2.4, path: Cow::Borrowed(&[[1.39, 0.0], [1.42, 0.0], [1.48, 0.0], [1.54, 0.0], [1.65, 0.0], [1.78, 0.0], [1.99, 0.0], [2.24, 0.0], [2.55, 0.0], [2.89, 0.0], [3.25, 0.0], [3.65, 0.0], [4.08, 0.0], [4.48, 0.0], [4.89, 0.0], [5.3, 0.0], [5.7, 0.0], [6.09, 0.0], [6.48, 0.0], [6.83, 0.0], [7.17, 0.0], [7.46, 0.0], [7.71, 0.0], [7.93, 0.0], [8.11, 0.0], [8.26, 0.0], [8.34, 0.0], [8.41, 0.0], [8.46, 0.0], [8.48, 0.0], [8.42, 0.0], [8.39, 0.0], [8.3, 0.0]]) },
};
/// 잰 길 모두. 엔진의 기본값이기도 하다 (모두 켬. N54).
pub static DROP_KINDS: DropKinds = DropKinds { rollout: Some(ROLLOUT), play_action: PLAY_ACTION };
pub static DEFAULT_DROP_KINDS: DropKinds = DropKinds { rollout: Some(ROLLOUT), play_action: PLAY_ACTION };
/// 롤아웃만 끈 것 (--no-rollout)
pub static NO_ROLLOUT: DropKinds = DropKinds { rollout: None, play_action: PLAY_ACTION };
/// 명령줄. None이면 기본값 그대로, Some(None)이면 셋 다 읽지 않던 예전 엔진(--no-drop-kinds. TypeScript의 false).
pub fn drop_arg(argv: &[String]) -> Option<Option<DropKinds>> { if has(argv, "--no-drop-kinds") { Some(None) } else if has(argv, "--no-rollout") { Some(Some(NO_ROLLOUT.clone())) } else { None } }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FakeClass { Hook, Flat }
/// 플레이 액션에 언더니스 지역 수비수가 하는 일: until초까지 스냅의 자리보다 step야드 얕은 곳을 겨냥하고, 그 뒤에 평소대로 내려간다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FakeStep { pub step: f64, pub until: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FakeRule { pub hook: FakeStep, pub flat: FakeStep }
impl FakeRule { pub fn of(&self, c: FakeClass) -> FakeStep { match c { FakeClass::Hook => self.hook, FakeClass::Flat => self.flat } } }
pub const DEFAULT_FAKE_RULE: FakeRule = FakeRule { hook: FakeStep { step: 0.0, until: 1.9 }, flat: FakeStep { step: 0.0, until: 1.3 } };
pub fn fake_class(role: &str) -> Option<FakeClass> { if role.starts_with("hook") { Some(FakeClass::Hook) } else if role.contains("flat") { Some(FakeClass::Flat) } else { None } }

/// 드롭의 이름에서 종류와 쪽(오른쪽 +1). 다른 드롭이면 None.
pub fn drop_kind(drop: &str) -> Option<(DropName, f64)> { match drop { "rollout_right" => Some((DropName::Rollout, 1.0)), "rollout_left" => Some((DropName::Rollout, -1.0)), "play_action" => Some((DropName::PlayAction, 0.0)), _ => None } }

/// 사이드라인에서 이만큼 안쪽에서 선다 (야드)
pub const ROLL_MARGIN: f64 = 3.0;
/// 쿼터백의 궤적 (dt 0.1, sideline true가 기본). 잰 길을 스냅의 자리에서부터 옮겨 걷고, 길이 끝나면 롤아웃은 마지막 0.5초의 속도로 계속 가고 플레이 액션은 선다.
pub fn drop_frames(curve: &DropCurve, side: f64, start: Vec2, duration: f64, dt: f64, sideline: bool) -> Vec<Frame> {
    let p = &curve.path;
    let last = p.len() - 1;
    let v = if side != 0.0 { [(p[last][0] - p[last - 5][0]) / 5.0, (p[last][1] - p[last - 5][1]) / 5.0] } else { [0.0, 0.0] };
    let right = NFL_FIELD.width - ROLL_MARGIN;
    let mut out: Vec<Frame> = vec![];
    for k in 0..=js::round(duration / dt) as i64 {
        let k = k as usize;
        let (a, over) = (p[k.min(last)], k.saturating_sub(last) as f64);
        let (depth, across) = (a[0] + over * v[0] - p[0][0], side * (a[1] + over * v[1] - p[0][1]));
        let mut pos = v2(if sideline { js::min(right, js::max(ROLL_MARGIN, start.x + across)) } else { start.x + across }, start.y - depth);
        let prev = out.last().map(|f| f.pos);
        if let Some(q) = prev && (q.x == ROLL_MARGIN || q.x == right) && over > 0.0 { pos.y = q.y; } // 사이드라인에 닿으면 선다
        out.push(Frame { t: js::fix(k as f64 * dt, 3), pos, speed: prev.map_or(0.0, |q| hyp(pos.x - q.x, pos.y - q.y) / dt) });
    }
    out
}

/// 핫 리드를 켜는가: 러셔가 블로커보다 많음.
pub fn hot_target(task: &PassTask, rushers: usize, blockers: usize) -> Option<&str> { task.hot_read.as_ref().filter(|h| h.trigger == Some(HotTrigger::BlitzUnaccounted) && rushers > blockers).and_then(|h| h.target.as_deref()) }
/// 핫 리드를 켠 쿼터백은 가장 가까운 러셔가 이 안(야드)에 들면 리시버가 꺾기를 기다리지 않고 던진다.
pub const HOT_RUSHER: f64 = 3.0;
