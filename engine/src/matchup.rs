//! 매치업: 박스의 수비수 수 − 블로커의 수, 그리고 그에 따른 칸의 통과 범위 (matchup.ts).
//!   코어: 라인맨(넷 이상)의 좌우 범위. 바깥으로 2야드 안에 붙어 선 선수(깊이 −2.5야드보다 앞)가 있으면 거기까지 넓힌다.
//!   블로커: 볼캐리어와 쿼터백을 뺀 공격수 중 좌우로 코어 안에 선 선수. 박스의 수비수: 깊이 6야드 이하, 좌우로 코어에서 3야드 안.
use crate::{js, sim::read_json};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

pub const CORE_PAD: f64 = 2.0;
pub const CORE_DEPTH: f64 = -2.5;
pub const BOX_DEPTH: f64 = 6.0;
pub const BOX_PAD: f64 = 3.0;
pub const FLAT_LO: f64 = 0.05;
pub const FLAT_HI: f64 = 0.3;
pub const MIN_N: usize = 50;

/// x는 좌우(야드), y는 깊이(스크리미지 라인이 0, 수비 쪽이 +).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Spot { pub x: f64, pub y: f64, #[serde(default)] pub ol: bool }
/// in_box는 TypeScript의 box (Rust의 예약어라 이름만 다르다).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Matchup { #[serde(rename = "box")] pub in_box: i32, pub blockers: i32, pub m: i32 }

/// offense에는 볼캐리어와 쿼터백을 넣지 않는다. 라인맨이 넷보다 적으면 None.
pub fn matchup_of(offense: &[Spot], defense: &[Spot]) -> Option<Matchup> {
    let ol = || offense.iter().filter(|o| o.ol).map(|o| o.x);
    if ol().count() < 4 { return None; }
    let (mut lo, mut hi) = (js::min_of(ol()), js::max_of(ol()));
    for _ in 0..3 {
        for o in offense.iter().filter(|o| !o.ol) {
            if o.x < lo && o.x >= lo - CORE_PAD && o.y >= CORE_DEPTH { lo = o.x; }
            if o.x > hi && o.x <= hi + CORE_PAD && o.y >= CORE_DEPTH { hi = o.x; }
        }
    }
    let blockers = offense.iter().filter(|o| o.x >= lo - 1e-9 && o.x <= hi + 1e-9).count() as i32;
    let in_box = defense.iter().filter(|d| d.y <= BOX_DEPTH && d.x >= lo - BOX_PAD && d.x <= hi + BOX_PAD).count() as i32;
    Some(Matchup { in_box, blockers, m: in_box - blockers })
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct MatchupFit { pub a: f64, pub b: f64, pub se_b: f64 }
/// params/run_matchup.json에서 쓰는 부분 (이름은 파일 그대로 snake_case).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct MatchupParams { pub fit: MatchupFit, pub base_share: f64, pub support: [f64; 2] }
static PARAMS: LazyLock<MatchupParams> = LazyLock::new(|| serde_json::from_value(read_json("params/run_matchup.json").unwrap()).unwrap());
pub fn load_matchup() -> &'static MatchupParams { &PARAMS }

/// 통과 범위. center는 맞춘 곡선의 값, supported는 실제 런이 MIN_N개 이상인 m인가.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct MatchupBand { pub lo: f64, pub hi: f64, pub center: f64, pub supported: bool }
fn logit(p: f64) -> f64 { js::log(p / (1.0 - p)) }
fn expit(z: f64) -> f64 { 1.0 / (1.0 + js::exp(-z)) }
/// m에서의 통과 범위. 기본값은 p = load_matchup().
pub fn band_of(m: f64, p: &MatchupParams) -> MatchupBand {
    let m0 = (logit(p.base_share) - p.fit.a) / p.fit.b;
    let d = p.fit.b * (m - m0);
    MatchupBand { lo: expit(logit(FLAT_LO) + d), hi: expit(logit(FLAT_HI) + d), center: expit(p.fit.a + p.fit.b * m), supported: m >= p.support[0] && m <= p.support[1] }
}
