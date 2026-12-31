//! 작전의 "컷백 허용"을 읽는 방법 (lane.ts, N56~N58). 기본값은 inside:0.5.
use crate::{js, js::{hyp, Rng}, run::number, types::*};
use serde::{Deserialize, Serialize};

/// 작전에서 읽는 것: 플레이의 방향, 공의 좌우, 컷백을 허용하는가. seed: 구멍을 뽑는 난수의 줄기 (없으면 점수가 가장 높은 구멍).
#[derive(Clone, Copy, Debug)]
pub struct LanePlay { pub dir: f64, pub ball_x: f64, pub cutback: bool, pub seed: Option<f64> }
/// 항의 차례: in, out, back, ball, free, blocked, mates.
pub const LANE_TERMS: [&str; 7] = ["in", "out", "back", "ball", "free", "blocked", "mates"];
pub type LaneWeights = [f64; 7];
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum LaneRule {
    Off,
    Inside { #[serde(default, skip_serializing_if = "Option::is_none")] turn: Option<f64>, #[serde(default, skip_serializing_if = "std::ops::Not::not")] blind: bool },
    Pick { w: LaneWeights },
}
const COUNT: usize = 27;
const FROM: f64 = -7.0;
const SCALE: f64 = 1.5;
const DEPTH: f64 = 0.5;
const LEAD: f64 = 0.3;
const BLOCKED: f64 = 1.2;
const MIN_FORWARD: f64 = 3.0;
const SIDE: f64 = 1.0;
fn lane(i: usize) -> f64 { FROM + i as f64 }

/// 구멍마다 항의 값. aim_x는 작전의 겨냥점의 좌우(뒤집지 않은 좌표). c와 defenders는 (자리, 속도).
pub fn lane_terms(c: (Vec2, Vec2), defenders: &[(Vec2, Vec2)], blockers: &[Vec2], aim_x: f64, p: &LanePlay) -> [Vec<f64>; 7] {
    let nx = |x: f64| p.dir * (x - p.ball_x);
    let aim = nx(aim_x);
    let ball = nx(c.0.x) + (p.dir * c.1.x * js::max(0.0, -c.0.y)) / js::max(c.1.y, MIN_FORWARD);
    let ds: Vec<(Vec2, bool)> = defenders.iter().map(|(q, v)| (v2(nx(q.x + LEAD * v.x), q.y + LEAD * v.y), blockers.iter().any(|b| hyp(b.x - q.x, b.y - q.y) < BLOCKED))).collect();
    let near = |q: &mut dyn Iterator<Item = Vec2>, x: f64| q.fold(0.0, |a, o| a + js::exp(-hyp(o.x - x, o.y - DEPTH) / SCALE));
    let all = |f: &dyn Fn(f64) -> f64| (0..COUNT).map(|i| f(lane(i))).collect::<Vec<f64>>();
    [all(&|x| js::max(0.0, aim - x)), all(&|x| js::max(0.0, x - aim)), all(&|x| if x < 0.0 { 1.0 } else { 0.0 }), all(&|x| (x - ball).abs()),
        all(&|x| near(&mut ds.iter().filter(|d| !d.1).map(|d| d.0), x)), all(&|x| near(&mut ds.iter().filter(|d| d.1).map(|d| d.0), x)), all(&|x| near(&mut blockers.iter().map(|b| v2(nx(b.x), b.y)), x))]
}
/// 구멍마다의 확률 (점수의 지수에 비례). ok가 false인 구멍은 0.
pub fn lane_probs(t: &[Vec<f64>; 7], w: &LaneWeights, ok: &dyn Fn(usize) -> bool) -> Vec<f64> {
    let u: Vec<f64> = (0..COUNT).map(|j| if ok(j) { (0..7).fold(0.0, |a, k| a + w[k] * t[k][j]) } else { f64::NEG_INFINITY }).collect();
    let m = js::max_of(u.iter().copied());
    let e: Vec<f64> = u.iter().map(|x| js::exp(x - m)).collect();
    let s = js::sum(e.iter().copied());
    e.iter().map(|x| x / s).collect()
}
/// 넘을 자리의 좌우 (뒤집지 않은 좌표). seed가 없으면 가장 높은 구멍의 가운데.
pub fn pick_lane(c: (Vec2, Vec2), defenders: &[(Vec2, Vec2)], blockers: &[Vec2], aim_x: f64, p: &LanePlay, w: &LaneWeights, x_min: f64, x_max: f64) -> f64 {
    let at = |x: f64| p.ball_x + p.dir * x;
    let ok = |i: usize| at(lane(i)) >= x_min + SIDE && at(lane(i)) <= x_max - SIDE;
    let pr = lane_probs(&lane_terms(c, defenders, blockers, aim_x, p), w, &ok);
    let Some(seed) = p.seed else { let m = js::max_of(pr.iter().copied()); return pr.iter().position(|&x| x == m).map_or(f64::NAN, |i| at(lane(i))); }; // 고를 구멍이 없거나 점수가 NaN이면 자바스크립트처럼 NaN
    let mut r = Rng::of(seed * 2654435761.0 + 97531.0);
    let (u, v) = (r.next(), r.next());
    let (mut s, mut i) = (0.0, 0);
    while i < pr.len() - 1 { s += pr[i]; if u < s { break; } i += 1; }
    while !ok(i) { i -= 1; }
    at(lane(i) + v - 0.5)
}
/// 명령줄: --lane=off, inside, inside:0.5[:blind], pick:무게 일곱, --no-lane. None이면 기본값 그대로, Some(None)이면 끔.
pub fn lane_arg(argv: &[String]) -> Res<Option<Option<LaneRule>>> {
    if argv.iter().any(|a| a == "--no-lane") { return Ok(Some(None)); }
    let Some(v) = argv.iter().find_map(|a| a.strip_prefix("--lane=")) else { return Ok(None) };
    Ok(Some(Some(match v {
        "off" => LaneRule::Off,
        "inside" => LaneRule::Inside { turn: None, blind: false },
        _ => if let Some(r) = v.strip_prefix("inside:") {
            let mut parts = r.split(':'); // 셋째부터는 TypeScript처럼 보지 않는다
            let (f, b) = (parts.next().unwrap_or(""), parts.next());
            let turn = Some(number(f)).filter(|t| !f.is_empty() && *t >= 0.0 && t.is_finite());
            if turn.is_none() || b.is_some_and(|b| b != "blind") { return Err(format!("--lane=inside:f[:blind]의 f는 0 이상: {v}")); }
            LaneRule::Inside { turn, blind: b.is_some() }
        } else {
            let w: Vec<f64> = v.strip_prefix("pick:").map(|s| s.split(',').map(number).collect()).unwrap_or_default();
            LaneRule::Pick { w: w.try_into().ok().filter(|w: &LaneWeights| w.iter().all(|x| x.is_finite())).ok_or_else(|| format!("--lane은 off, inside, pick:{} 가운데 하나: {v}", LANE_TERMS.join(",")))? }
        },
    })))
}
