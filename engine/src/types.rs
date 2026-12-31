//! 플레이북 DSL의 꼴 (schema/play.schema.json, sim/src/types.ts).
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// 오류는 문장 하나로 돌려준다 (TypeScript의 throw new Error).
pub type Res<T> = Result<T, String>;

/// 필드 좌표: x는 왼쪽 사이드라인에서 오른쪽으로(야드), y는 공격 방향으로(야드).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Vec2 { pub x: f64, pub y: f64 }
#[inline] pub const fn v2(x: f64, y: f64) -> Vec2 { Vec2 { x, y } }
#[inline] pub fn dist(a: Vec2, b: Vec2) -> f64 { crate::js::hyp(a.x - b.x, a.y - b.y) }

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FieldSetup { pub ball_x: f64, pub los_y: f64 }
/// 시험과 칸의 표가 쓰는 자리: 경기장 가운데, 스크리미지 라인 30야드.
pub const SETUP: FieldSetup = FieldSetup { ball_x: 160.0 / 6.0, los_y: 30.0 };

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Anchor { Ball, HashLeft, HashRight, NumbersLeft, NumbersRight, SidelineLeft, SidelineRight, Slot, Opponent }

/// anchor가 Opponent이면 opponent에 상대 공격 선수의 번호(L1, R2, B1 등)를 적는다. 이때 dx는 공 쪽(안쪽)이 +.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AnchoredPoint {
    pub anchor: Anchor,
    #[serde(rename = "anchorSlot", default, skip_serializing_if = "Option::is_none")] pub anchor_slot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub opponent: Option<String>,
    #[serde(default)] pub dx: f64,
    #[serde(default)] pub dy: f64,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RouteBreak { #[serde(rename = "directionDeg")] pub direction_deg: f64, #[serde(default, skip_serializing_if = "Option::is_none")] pub length: Option<f64>, #[serde(default, skip_serializing_if = "Option::is_none")] pub settle: Option<bool> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Stem { pub depth: f64, #[serde(rename = "directionDeg", default, skip_serializing_if = "Option::is_none")] pub direction_deg: Option<f64> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RouteShape { pub stem: Stem, #[serde(default, skip_serializing_if = "Option::is_none")] pub breaks: Option<Vec<RouteBreak>> }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DepthReference { Los, Alignment }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Tempo { Auto, Full, Controlled }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RouteTask {
    #[serde(default, skip_serializing_if = "Option::is_none")] pub label: Option<String>,
    #[serde(rename = "depthReference", default, skip_serializing_if = "Option::is_none")] pub depth_reference: Option<DepthReference>,
    pub shape: RouteShape,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub tempo: Option<Tempo>,
    /// 스냅 뒤 출발을 늦추는 시간(초)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub delay: Option<f64>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BlockTask { pub scheme: String, #[serde(default, skip_serializing_if = "Option::is_none")] pub direction: Option<String> }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HotTrigger { BlitzUnaccounted, PressureTime }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
/// 스키마는 둘 다 없어도 받는다. 없으면 핫 리드가 없는 것과 같다.
pub struct HotRead { #[serde(default, skip_serializing_if = "Option::is_none")] pub trigger: Option<HotTrigger>, #[serde(default, skip_serializing_if = "Option::is_none")] pub target: Option<String> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PassTask { pub drop: String, pub progression: Vec<String>, #[serde(rename = "hotRead", default, skip_serializing_if = "Option::is_none")] pub hot_read: Option<HotRead> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CarryTask { #[serde(rename = "aimPoint", default, skip_serializing_if = "Option::is_none")] pub aim_point: Option<AnchoredPoint>, #[serde(rename = "allowCutback", default, skip_serializing_if = "Option::is_none")] pub allow_cutback: Option<bool> }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Task {
    Route(RouteTask), Block(BlockTask), Pass(PassTask), Carry(CarryTask),
    /// 대인 수비. target은 상대 공격 선수의 번호.
    CoverMan { target: String },
    /// 지역 수비. zone은 그 커버리지의 역할 이름.
    CoverZone { coverage: String, zone: String },
    Rush {},
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side { #[default] Offense, Defense }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Player { pub slot: String, pub position: String, pub align: AnchoredPoint }
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Formation { #[serde(default, skip_serializing_if = "Option::is_none")] pub name: Option<String>, pub players: Vec<Player> }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Assignment { pub slot: String, pub task: Task }
/// format과 coaching_points는 작전 파일에 있지만 엔진은 읽지 않는다. 일부만 채울 때는 ..Default::default().
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Play {
    pub id: String, pub name: String, pub side: Side,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub format: Option<String>,
    pub formation: Formation, pub assignments: Vec<Assignment>,
    #[serde(rename = "coachingPoints", default, skip_serializing_if = "Option::is_none")] pub coaching_points: Option<Vec<String>>,
}
impl Play {
    pub fn task(&self, slot: &str) -> Option<&Task> { self.assignments.iter().find(|a| a.slot == slot).map(|a| &a.task) }
    pub fn player(&self, slot: &str) -> Option<&Player> { self.formation.players.iter().find(|p| p.slot == slot) }
}
/// 선수 이름 → 자리. 차례가 필요한 곳은 play.formation.players의 차례로 돈다.
pub type Spots = HashMap<String, Vec2>;
