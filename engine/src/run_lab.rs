//! 런 쪽의 실제 데이터와, 그것으로 재는 지표 (run_lab.ts).
//! 부품별 지표: 다른 선수는 실제 궤적 그대로 두고 한 부품만 시뮬레이션해서 잰 위치 오차 (스냅부터 첫 접촉까지).
//! 전체 지표: 스냅 때의 실제 위치에서 22명을 모두 시뮬레이션해서 얻은 야드 등의 분포.
use crate::{js, js::{Rng, hyp}, kinematics::{Limits, MotionLimits}, run::*, sim::{load_limits, root}, stats::{mean, quantile}, types::*};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::{Path, PathBuf}, sync::LazyLock};

/// 플레이 하나의 머리글. 자리와 시각은 0.1초 걸음의 번호. to_goal은 골라인까지, left와 right는 양쪽 사이드라인까지(공 기준).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Raw { pub g: i64, pub p: i64, #[serde(default)] pub formation: Option<String>, #[serde(rename = "box", default)] pub in_box: Option<f64>, pub handoff: usize, pub contact: Option<usize>, pub end: usize, pub gain: f64, pub to_goal: f64, pub left: f64, pub right: f64 }
impl Raw {
    /// 첫 접촉. TypeScript의 `if (s.contact)`처럼 0은 없는 것으로 본다.
    fn touched(&self) -> Option<usize> { self.contact.filter(|&k| k > 0) }
}
#[derive(Deserialize)]
struct Track { pos: String, path: Vec<[f64; 2]> }
#[derive(Deserialize)]
struct Sample { #[serde(flatten)] s: Raw, carrier: Track, offense: Vec<Track>, defense: Vec<Track> }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LabelScheme { Zone, Gap, Other }
/// analysis/run_schemes.py가 라인의 첫 움직임에서 읽은 값. 라인맨이 5명이 아니면 scheme이 없다. pulls의 첫 수는 라인의 왼쪽부터 센 번호.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Label { #[serde(default)] pub scheme: Option<LabelScheme>, #[serde(default)] pub direction: Option<f64>, #[serde(default)] pub flow: Option<f64>, #[serde(default)] pub pulls: Option<Vec<[f64; 3]>> }
/// alternate는 플레이를 번갈아 나누고(짝수 번째가 맞추는 절반), game은 경기를 날짜순으로 세어 홀수 번째 경기 전체가 검증용.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Split { #[default] Alternate, Game }
/// 데이터(x 공격 방향, y 오른쪽 +) → 시뮬레이터(x 오른쪽 +, y 공격 방향)
pub fn v(p: [f64; 2]) -> Vec2 { v2(p[1], p[0]) }
pub fn group(pos: &str) -> Option<&'static str> {
    Some(match pos { "C" | "G" | "T" | "OT" | "OG" => "OL", "TE" | "QB" => "TE", "WR" => "WR", "RB" | "HB" | "FS" | "SS" | "S" => "S", "FB" | "OLB" | "ILB" | "MLB" | "LB" => "LB", "DE" => "EDGE", "DT" | "NT" => "DL", "CB" | "DB" => "CB", _ => return None })
}
static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
static CARRIER: LazyLock<MotionLimits> = LazyLock::new(|| LIMITS["S"]);
/// 볼캐리어의 운동 한계 (limits.S).
pub fn carrier_lim() -> MotionLimits { *CARRIER }
pub fn lim_of(pos: &str) -> MotionLimits { LIMITS[group(pos).unwrap_or("LB")] }
pub fn cls_of(pos: &str) -> DefClass { match group(pos).unwrap_or("LB") { "DL" | "EDGE" => DefClass::Front, "LB" => DefClass::Lb, _ => DefClass::Back } }

#[derive(Clone, Debug, PartialEq)]
pub struct LabBlocker { pub pos: String, pub ol: bool, pub wr: bool, pub lim: MotionLimits, pub p: Vec<Vec2> }
#[derive(Clone, Debug, PartialEq)]
pub struct LabDefender { pub pos: String, pub lim: MotionLimits, pub cls: DefClass, pub p: Vec<Vec2> }
/// stop: 첫 접촉(없으면 끝)의 걸음. car, off, def는 0.1초 간격의 궤적.
#[derive(Clone, Debug, PartialEq)]
pub struct LabPlay { pub i: usize, pub s: Raw, pub lab: Label, pub held_out: bool, pub car: Vec<Vec2>, pub stop: usize, pub off: Vec<LabBlocker>, pub def: Vec<LabDefender> }
impl LabPlay {
    fn off_snap(&self) -> Vec<Vec2> { self.off.iter().map(|o| o.p[0]).collect() }
    fn def_snap(&self) -> Vec<Vec2> { self.def.iter().map(|d| d.p[0]).collect() }
    fn movers(&self) -> Vec<Mover> { self.off.iter().map(|o| Mover::at(o.p[0], o.lim)).collect() }
}
/// RUN_SAMPLES, RUN_LABELS: 다른 표본을 읽는다 (쌍둥이 실험 twin.ts가 엔진으로 만든 자료)
fn data_path(var: &str, rel: &str) -> PathBuf { std::env::var_os(var).map_or_else(|| root().join(rel), Into::into) }
fn samples() -> PathBuf { data_path("RUN_SAMPLES", "data/derived/run_samples.json") }
pub fn has_run_data() -> bool { samples().exists() }
/// 맞추기와 검증에 쓰는 런 표본. 볼캐리어가 RB, HB, FB이고 핸드오프 뒤 0.8초 넘게 이어진 플레이만 쓴다.
pub fn load_run_plays(split: Split) -> Res<Vec<LabPlay>> { load_run_plays_from(&samples(), &data_path("RUN_LABELS", "data/derived/run_schemes.json"), split) }
pub fn load_run_plays_from(samples: &Path, labels: &Path, split: Split) -> Res<Vec<LabPlay>> {
    fn read<T: serde::de::DeserializeOwned>(p: &Path) -> Res<T> { serde_json::from_str(&std::fs::read_to_string(p).map_err(|e| format!("{}: {e}", p.display()))?).map_err(|e| format!("{}: {e}", p.display())) }
    let mut raw: Vec<Sample> = read(samples)?;
    raw.retain(|r| ["RB", "HB", "FB"].contains(&r.carrier.pos.as_str()) && r.s.end as i64 - r.s.handoff as i64 >= 8);
    let mut labels: Vec<Label> = if labels.exists() { read(labels)? } else { vec![] };
    if !labels.is_empty() && labels.len() != raw.len() { return Err("run_schemes.json과 run_samples.json의 플레이 수가 다름. analysis/run_schemes.py를 다시 돌릴 것".into()); }
    labels.resize_with(raw.len(), Label::default);
    let mut games: Vec<i64> = raw.iter().map(|r| r.s.g).collect();
    games.sort_unstable();
    games.dedup();
    let held: HashSet<i64> = games.into_iter().skip(1).step_by(2).collect();
    let path = |t: &Track| t.path.iter().copied().map(v).collect::<Vec<_>>();
    Ok(raw.into_iter().zip(labels).enumerate().map(|(i, (r, lab))| LabPlay {
        i, lab, held_out: if split == Split::Game { held.contains(&r.s.g) } else { i % 2 == 1 }, car: path(&r.carrier), stop: r.s.contact.unwrap_or(r.s.end).min(r.s.end),
        off: r.offense.into_iter().map(|o| LabBlocker { ol: group(&o.pos) == Some("OL"), wr: group(&o.pos) == Some("WR"), lim: lim_of(&o.pos), p: path(&o), pos: o.pos }).collect(),
        def: r.defense.into_iter().map(|d| LabDefender { lim: lim_of(&d.pos), cls: cls_of(&d.pos), p: path(&d), pos: d.pos }).collect(), s: r.s,
    }).collect())
}

pub fn vel_at(p: &[Vec2], k: usize) -> Vec2 { if k == 0 { v2(0.0, 0.0) } else { v2((p[k].x - p[k - 1].x) / 0.1, (p[k].y - p[k - 1].y) / 0.1) } }
pub fn lerp(p: &[Vec2], k: usize, f: f64) -> Vec2 { let (a, b) = (p[k], p[(k + 1).min(p.len() - 1)]); v2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f) }
/// k번째 점. 끝을 넘으면 마지막 점.
fn at(p: &[Vec2], k: usize) -> Vec2 { p[k.min(p.len() - 1)] }
const SUB: usize = 5;
/// 걸음 안에서 j번째 작은 걸음의 몫과 시각.
fn part(k: usize, j: usize) -> (f64, f64) { let n = j as f64 + 1.0; (n / SUB as f64, k as f64 * 0.1 + n * DT) }

// ---- 스킴 표시를 블로커의 역할로 ----
/// 존을 좁게 가는 것과 넓게 가는 것으로 나누는 기준: 주어진 플레이들(맞추는 절반)에서 존 플레이의 흐름 크기의 중앙값.
pub fn wide_zone_flow<'a>(fit_set: impl IntoIterator<Item = &'a LabPlay>) -> f64 {
    js::fix(quantile(&fit_set.into_iter().filter(|p| p.lab.scheme == Some(LabelScheme::Zone)).map(|p| p.lab.flow.unwrap_or(f64::NAN).abs()).collect::<Vec<_>>(), 0.5), 2)
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SchemeGroup { ZoneWide, ZoneNarrow, Gap, Other }
pub fn group_of(pl: &LabPlay, wide: f64) -> SchemeGroup {
    match pl.lab.scheme { Some(LabelScheme::Zone) => if pl.lab.flow.unwrap_or(f64::NAN).abs() >= wide { SchemeGroup::ZoneWide } else { SchemeGroup::ZoneNarrow }, Some(LabelScheme::Gap) => SchemeGroup::Gap, _ => SchemeGroup::Other }
}
/// 라인맨의 번호를 왼쪽부터.
pub fn line_of(pl: &LabPlay) -> Vec<usize> {
    let mut out: Vec<usize> = (0..pl.off.len()).filter(|&i| pl.off[i].ol).collect();
    out.sort_by(|&a, &b| js::cmp(pl.off[a].p[0].x, pl.off[b].p[0].x));
    out
}
/// 표시의 방향 (없거나 0이면 오른쪽).
pub fn label_dir(pl: &LabPlay) -> f64 { js::or(js::sign(pl.lab.direction.unwrap_or(f64::NAN)), 1.0) }
/// 코치의 작전이 주는 것만 블로커에게 준다: 스킴, 방향, 넓게 가는지, 누가 풀하는지. scheme이 false면 모두 가장 가까운 수비수를 막는다(이전 규칙).
/// no_front는 "리시버는 수비 라인을 맡지 않는다"를 켜는가이다 (없으면 scheme과 같다).
pub fn roles_of(pl: &LabPlay, scheme: bool, wide: f64, no_front: Option<bool>) -> Vec<BlockRole> {
    let no_front = no_front.unwrap_or(scheme);
    let mut out: Vec<BlockRole> = pl.off.iter().map(|o| BlockRole { no_front: no_front && o.wr, ..MAN_ROLE }).collect();
    if !scheme || matches!(pl.lab.scheme, None | Some(LabelScheme::Other)) { return out; }
    let (dir, g) = (label_dir(pl), group_of(pl, wide));
    let gap = g == SchemeGroup::Gap;
    for (k, i) in line_of(pl).into_iter().enumerate() {
        let pulls = || pl.lab.pulls.iter().flatten().any(|p| p[0] == k as f64);
        out[i] = BlockRole { scheme: if gap { Scheme::Gap } else { Scheme::Zone }, dir, wide: g == SchemeGroup::ZoneWide, slot: Some(if dir > 0.0 { k } else { 4 - k } as u8), pull: gap && pulls(), ..MAN_ROLE };
    }
    out
}

// ---- 부품 하나만 시뮬레이션 (나머지는 실제 궤적) ----
/// N26 후보 S: 실제 스냅에서 끝마다 뽑는 결정적인 u (경기, 플레이, 수비수의 번호로 정함).
fn edge_u(g: i64, p: i64, j: usize) -> f64 {
    let mut h = (g as u32).wrapping_mul(2654435761) ^ ((p + 1) as u32).wrapping_mul(40503) ^ (j as u32 + 7).wrapping_mul(2246822519);
    h = (h ^ (h >> 15)).wrapping_mul(2246822519);
    h = (h ^ (h >> 13)).wrapping_mul(3266489917);
    (h ^ (h >> 16)) as f64 / 4294967296.0
}
/// 수비수만. 실제 볼캐리어와 실제 블로커를 둔다. to는 보통 pl.stop. tap: 0.1초 걸음마다 (걸음의 번호, 수비수들)을 받는 진단용 자리 (N28).
pub fn sim_defenders(pl: &LabPlay, rule: &RunRule, to: usize, mut tap: Option<&mut dyn FnMut(usize, &[RunDefender])>) -> Vec<Vec<Vec2>> {
    let mut ds: Vec<RunDefender> = pl.def.iter().map(|d| RunDefender::at(d.p[0], d.lim, d.cls)).collect();
    let snap = pl.off_snap();
    let u = |j: usize| edge_u(pl.s.g, pl.s.p, j);
    if rule.edge_one == Some(true) { for j in line_edges(&snap, &pl.def_snap()).into_iter().flatten() { ds[j].edge = true; if let Some(q) = &rule.edge_standoff_q { ds[j].standoff = Some(quantile_draw(q, u(j))); } } } // N25, N26 S
    mark_box(&mut ds, &snap, rule); // N55
    mark_mirror(&mut ds, &snap, rule); // N62
    if let Some(q) = &rule.lb_hold_q { for (j, d) in ds.iter_mut().enumerate() { if d.cls == DefClass::Lb { d.lb_depth = Some(quantile_draw(q, u(j))); } } } // N38 Q
    if let Some(q) = &rule.contact_q { for (j, d) in ds.iter_mut().enumerate() { d.reach = Some(quantile_draw(q, u(j + 100))); } } // N50 B
    let mut out: Vec<Vec<Vec2>> = ds.iter().map(|d| { let mut p = Vec::with_capacity(to + 1); p.push(d.pos); p }).collect();
    let mut bl = snap;
    for k in 0..to {
        let (vel, bv) = (vel_at(&pl.car, k + 1), pl.off.iter().map(|o| vel_at(&o.p, (k + 1).min(o.p.len() - 1))).collect::<Vec<_>>());
        for j in 0..SUB {
            let (f, t) = part(k, j);
            let c = Mover { pos: lerp(&pl.car, k, f), vel, lim: carrier_lim() };
            for (b, o) in bl.iter_mut().zip(&pl.off) { *b = lerp(&o.p, k, f); }
            set_drift(&mut ds, &bv, rule);
            for d in &mut ds { step_run_defender(d, t, &c, &bl, rule, DT, Some(&bv), 1.0, 1.0); }
        }
        for (p, d) in out.iter_mut().zip(&ds) { p.push(d.pos); }
        if let Some(tap) = &mut tap { tap(k + 1, &ds); }
    }
    out
}
/// 블로커만, 이전 규칙(가까운 수비수를 막는다)으로. 배정은 스냅 때 위치로 한다. (궤적, 배정)을 낸다.
pub fn sim_blockers_man(pl: &LabPlay, rule: &RunRule) -> (Vec<Vec<Vec2>>, Vec<Option<usize>>) {
    let mut bs = pl.movers();
    let plan = assign_run_blocks(&pl.off_snap(), &pl.def_snap(), 12.0);
    let mut out: Vec<Vec<Vec2>> = bs.iter().map(|b| vec![b.pos]).collect();
    for k in 0..pl.stop {
        for j in 0..SUB {
            let (f, _) = part(k, j);
            let c = lerp(&pl.car, k, f);
            for (b, q) in bs.iter_mut().zip(&plan) { if let Some(q) = *q { step_run_blocker(b, lerp(&pl.def[q].p, k, f), c, DT, rule.standoff, rule.block_gain); } }
        }
        for (p, b) in out.iter_mut().zip(&bs) { p.push(b.pos); }
    }
    (out, plan)
}
/// 블로커만, 역할(스킴)대로. 실제 수비수와 실제 볼캐리어를 둔다.
pub fn sim_blockers(pl: &LabPlay, rule: &RunRule, sr: &SchemeRule, roles: &[BlockRole]) -> Vec<Vec<Vec2>> {
    let mut bs = pl.movers();
    let mut plan = assign_scheme_blocks(&bs.iter().zip(roles).map(|(b, r)| (b.pos, *r)).collect::<Vec<_>>(), &pl.def.iter().map(|d| (d.p[0], d.cls)).collect::<Vec<_>>(), sr, 12.0, None);
    let mut out: Vec<Vec<Vec2>> = bs.iter().map(|b| vec![b.pos]).collect();
    let mut dp = pl.def_snap();
    for k in 0..pl.stop {
        for j in 0..SUB {
            let (f, t) = part(k, j);
            let c = lerp(&pl.car, k, f);
            for (p, d) in dp.iter_mut().zip(&pl.def) { *p = lerp(&d.p, k, f); }
            for (i, b) in bs.iter_mut().enumerate() { let mut st = plan[i]; step_scheme_blocker(b, &mut st, t, &dp, |q| claimed_by(&plan, i, q), c, rule, sr, DT); plan[i] = st; }
        }
        for (p, b) in out.iter_mut().zip(&bs) { p.push(b.pos); }
    }
    out
}
/// 핸드오프의 볼캐리어.
fn at_handoff(pl: &LabPlay) -> Mover { let h = pl.s.handoff; Mover { pos: pl.car[h], vel: vel_at(&pl.car, h), lim: carrier_lim() } }
/// 볼캐리어만, 핸드오프부터. 실제 수비수와 실제 블로커를 둔다.
pub fn sim_carrier(pl: &LabPlay, rule: &RunRule) -> Vec<Vec2> {
    let mut c = at_handoff(pl);
    let mut out = vec![c.pos];
    let (mut bl, mut ds) = (pl.off_snap(), pl.def.iter().map(|d| RunDefender::at(d.p[0], d.lim, d.cls)).collect::<Vec<_>>());
    for k in pl.s.handoff..pl.stop {
        for (r, d) in ds.iter_mut().zip(&pl.def) { r.vel = vel_at(&d.p, k + 1); }
        for j in 0..SUB {
            let (f, _) = part(k, j);
            for (b, o) in bl.iter_mut().zip(&pl.off) { *b = lerp(&o.p, k, f); }
            for (r, d) in ds.iter_mut().zip(&pl.def) { r.pos = lerp(&d.p, k, f); r.engaged = bl.iter().any(|b| dist(*b, r.pos) < rule.contact); }
            step_carrier(&mut c, &ds, rule, DT, f64::NEG_INFINITY, f64::INFINITY, 1.0, None, None, 0.0);
        }
        out.push(c.pos);
    }
    out
}
/// 볼캐리어만, 방향 고르기를 바꿔 끼워서 (N15). 다른 21명은 실제 궤적이고, 0.1초마다 그 프레임의 장면을 보고 방향을 고른다.
pub fn sim_carrier_policy(pl: &LabPlay, rule: &RunRule, policy: CarrierPolicy) -> Vec<Vec2> {
    let mut c = at_handoff(pl);
    let mut out = vec![c.pos];
    for k in pl.s.handoff..pl.stop {
        let bl: Vec<Vec2> = pl.off.iter().map(|o| at(&o.p, k)).collect();
        let ds: Vec<RunDefender> = pl.def.iter().map(|d| { let pos = at(&d.p, k); RunDefender { vel: vel_at(&d.p, k.min(d.p.len() - 1)), engaged: bl.iter().any(|b| dist(*b, pos) < rule.contact), ..RunDefender::at(pos, d.lim, d.cls) } }).collect();
        let dir = turned(&c, policy(&c, &ds, &bl, pl.s.left, pl.s.right));
        for _ in 0..SUB { step_carrier(&mut c, &ds, rule, DT, f64::NEG_INFINITY, f64::INFINITY, 1.0, Some(dir), None, 0.0); }
        out.push(c.pos);
    }
    out
}

// ---- 접촉, 태클, 블록 벗기, 넘은 뒤의 추격: 각자의 관측량 (전체 시뮬레이션 없이 실제 궤적에서 바로 잰다) ----
/// 걸음 k에 볼캐리어와 접촉 중인 수비수의 수: radius 안이고, 블로커와 붙어 있지 않다 (실제 블로커가 contact 안에 없다. 엔진의 정의와 같되 이력은 보지 않는다).
pub fn touching_real(pl: &LabPlay, k: usize, radius: f64, contact: f64) -> usize {
    let c = at(&pl.car, k);
    pl.def.iter().map(|d| at(&d.p, k)).filter(|q| dist(*q, c) <= radius && !pl.off.iter().any(|o| dist(at(&o.p, k), *q) < contact)).count()
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnContact { pub tackle_radius: f64, pub tackle_rate: f64, pub contact_drag: f64, #[serde(rename = "first_contact_distance_quantiles")] pub first_contact_distance_quantiles: [f64; 5] }
/// 접촉과 태클의 값을 자기 관측량에서 낸다.
///  tackle_radius: 실제 첫 접촉의 순간, 볼캐리어에게 가장 가까운 수비수까지의 거리의 중앙값.
///  tackle_rate:   일정한 위험률의 최대 가능도 추정 = (플레이 수) / (핸드오프부터 끝까지, 접촉 중인 수비수의 수를 시간으로 더한 것).
///  contact_drag:  접촉 중인 걸음의 볼캐리어 속력의 중앙값 / 접촉이 없는 걸음(핸드오프 0.5초 뒤부터)의 속력의 중앙값.
pub fn own_contact(set: &[LabPlay], contact: f64) -> OwnContact {
    let first: Vec<f64> = set.iter().filter_map(|pl| pl.s.touched().map(|k| js::min_of(pl.def.iter().map(|d| dist(at(&d.p, k), pl.car[k]))))).collect();
    let tackle_radius = js::fix(quantile(&first, 0.5), 2);
    let (mut exposure, mut touch, mut free) = (0.0, vec![], vec![]);
    for pl in set {
        for k in pl.s.handoff + 1..(pl.s.end + 1).min(pl.car.len()) {
            let (t, v) = (touching_real(pl, k, tackle_radius, contact), vel_at(&pl.car, k));
            let sp = hyp(v.x, v.y);
            exposure += t as f64 * 0.1;
            if t > 0 { touch.push(sp); } else if k >= pl.s.handoff + 5 { free.push(sp); }
        }
    }
    OwnContact { tackle_radius, tackle_rate: js::fix(set.len() as f64 / exposure, 2), contact_drag: js::fix(quantile(&touch, 0.5) / quantile(&free, 0.5), 2), first_contact_distance_quantiles: qs(&first) }
}
/// 블록을 벗겨 내는 비율: 붙어 있던 수비수가 플레이가 끝나기 0.3초보다 전에 마지막으로 떨어진 횟수 / 붙어 있던 시간의 합 (1/초).
/// 블로커가 먼저 떠난 경우도 벗겨 낸 것으로 세므로 위쪽으로 치우친 값이다.
pub fn own_shed_rate(set: &[LabPlay], contact: f64) -> f64 {
    let (mut time, mut sheds) = (0.0, 0);
    for pl in set {
        for d in &pl.def {
            let (mut last, mut eng, mut on) = (0, 0, false);
            for k in 0..=pl.s.end {
                let q = at(&d.p, k);
                on = js::min_of(pl.off.iter().map(|o| dist(at(&o.p, k), q))) < if on { 1.5 * contact } else { contact };
                if on { eng += 1; last = k; }
            }
            time += eng as f64 * 0.1;
            if eng > 0 && last + 3 < pl.s.end { sheds += 1; }
        }
    }
    js::fix(sheds as f64 / time, 3)
}

/// 플레이마다 f를 나란히 돌려 차례대로 이은 것의 평균.
fn mean_over<I: IntoIterator<Item = f64>>(set: &[LabPlay], f: impl Fn(&LabPlay) -> I + Sync) -> f64 {
    let parts: Vec<Vec<f64>> = set.par_iter().map(|pl| f(pl).into_iter().collect()).collect();
    mean(&parts.concat())
}
/// 볼캐리어가 스크리미지 라인을 넘은 뒤 플레이가 끝날 때까지, 수비수만 시뮬레이션한 위치 오차 (chase_speed의 자기 관측량).
pub fn loss_def_late(r: &RunRule, set: &[LabPlay]) -> f64 {
    mean_over(set, |pl| {
        let Some(cross) = (pl.s.handoff + 1..pl.car.len()).find(|&k| pl.car[k].y > 0.0).filter(|&k| k < pl.s.end) else { return vec![] };
        let to = pl.s.end.min(pl.car.len() - 1);
        let sim = sim_defenders(pl, r, to, None);
        pl.def.iter().zip(&sim).filter_map(|(d, p)| { let n = (to + 1).min(d.p.len()).saturating_sub(cross); (n > 0).then(|| js::sum((cross..cross + n).map(|k| dist(p[k], d.p[k]))) / n as f64) }).collect()
    })
}
/// 시뮬레이션의 i번째 점과 실제의 from + i번째 점의 거리의 평균.
pub fn err_paths(sim: &[Vec2], real: &[Vec2], from: usize) -> f64 { js::sum(sim.iter().enumerate().map(|(i, p)| dist(*p, real[from + i]))) / sim.len() as f64 }
pub fn loss_def(r: &RunRule, set: &[LabPlay], only: Option<DefClass>) -> f64 {
    mean_over(set, |pl| sim_defenders(pl, r, pl.stop, None).iter().zip(&pl.def).filter(|(_, d)| only.is_none_or(|c| d.cls == c)).map(|(p, d)| err_paths(p, &d.p, 0)).collect::<Vec<_>>())
}
pub fn loss_blk(r: &RunRule, set: &[LabPlay]) -> f64 {
    mean_over(set, |pl| { let (paths, plan) = sim_blockers_man(pl, r); (0..plan.len()).filter(|&i| plan[i].is_some()).map(|i| err_paths(&paths[i], &pl.off[i].p, 0)).collect::<Vec<_>>() })
}
pub fn loss_car(r: &RunRule, set: &[LabPlay], policy: Option<CarrierPolicy>) -> f64 {
    mean_over(set, |pl| [err_paths(&match policy { Some(p) => sim_carrier_policy(pl, r, p), None => sim_carrier(pl, r) }, &pl.car, pl.s.handoff)])
}
/// 라인맨의 위치 오차 (선수별 오차의 평균). paths는 플레이의 모든 블로커의 궤적을 준다.
pub fn ol_error(set: &[LabPlay], paths: impl Fn(&LabPlay) -> Vec<Vec<Vec2>> + Sync) -> f64 {
    mean_over(set, |pl| { let p = paths(pl); line_of(pl).into_iter().map(|i| err_paths(&p[i], &pl.off[i].p, 0)).collect::<Vec<_>>() })
}
pub fn still_paths(pl: &LabPlay) -> Vec<Vec<Vec2>> { pl.off.iter().map(|o| vec![o.p[0]; pl.stop + 1]).collect() }
/// 제자리에 서 있을 때의 위치 오차. pick은 잴 선수들의 실제 궤적을 고른다.
pub fn still_error(set: &[LabPlay], pick: impl Fn(&LabPlay) -> Vec<&[Vec2]> + Sync) -> f64 {
    mean_over(set, |pl| pick(pl).into_iter().map(|p| mean(&p.iter().take(pl.stop + 1).map(|q| dist(*q, p[0])).collect::<Vec<_>>())).collect::<Vec<_>>())
}
pub fn straight_carrier_error(set: &[LabPlay]) -> f64 {
    mean_over(set, |pl| {
        let Mover { pos: a, vel: v0, .. } = at_handoff(pl);
        [mean(&pl.car.iter().take(pl.stop + 1).skip(pl.s.handoff).enumerate().map(|(i, q)| dist(*q, v2(a.x + v0.x * i as f64 * 0.1, a.y + v0.y * i as f64 * 0.1))).collect::<Vec<_>>())]
    })
}

// ---- 전체: 실제 스냅 위치에서 22명을 모두 ----
/// 실제 플레이 하나를 엔진의 입력으로: 스냅 때의 위치(s), 핸드오프까지의 볼캐리어 길과 블로커의 역할(A). roles가 짧으면 나머지는 역할이 없다.
pub fn run_input(pl: &LabPlay, roles: &[BlockRole], scheme_rule: Option<SchemeRule>) -> RunInput<'static> {
    let blockers = pl.off.iter().enumerate().map(|(i, o)| RunBlockerIn { pos: o.p[0], lim: o.lim, role: roles.get(i).copied() }).collect();
    let mut inp = RunInput::new(real_script(pl), carrier_lim(), blockers, real_defenders(pl));
    inp.scheme_rule = scheme_rule;
    set_edges(&mut inp, pl);
    inp
}
/// 핸드오프까지 실제로 간 길.
pub(crate) fn real_script(pl: &LabPlay) -> Vec<Vec2> { pl.car[..(pl.s.handoff + 1).min(pl.car.len())].to_vec() }
pub(crate) fn real_defenders(pl: &LabPlay) -> Vec<RunDefenderIn> { pl.def.iter().map(|d| RunDefenderIn { pos: d.p[0], lim: d.lim, cls: d.cls }).collect() }
/// 골라인과 양쪽 사이드라인.
pub(crate) fn set_edges(inp: &mut RunInput, pl: &LabPlay) { (inp.goal_y, inp.x_min, inp.x_max) = (Some(pl.s.to_goal), Some(pl.s.left), Some(pl.s.right)); }
/// 스냅에서 플레이 하나를 돌리는 것 (플레이, 시드). TypeScript의 RunFromSnap.
pub trait RunFromSnap: Fn(&LabPlay, Option<f64>) -> RunOutcome + Sync {}
impl<F: Fn(&LabPlay, Option<f64>) -> RunOutcome + Sync> RunFromSnap for F {}
pub fn rule_run_from_snap<'a>(rule: &'a RunRule, roles: impl Fn(&LabPlay) -> Vec<BlockRole> + Sync + 'a, scheme_rule: Option<SchemeRule>) -> impl RunFromSnap + 'a {
    move |pl: &LabPlay, seed: Option<f64>| simulate_run(&run_input(pl, &roles(pl), scheme_rule), rule, 12.0, seed.map(Rng::of).as_mut(), DT)
}
/// 플레이마다, 묶음(시드) r마다 seed(r, k)로 돌려 f로 줄인 것. 차례는 묶음이 먼저다.
fn run_all<T: Send>(sim: &impl RunFromSnap, set: &[LabPlay], reps: usize, seed: impl Fn(usize, usize) -> f64 + Sync, f: impl Fn(&LabPlay, RunOutcome) -> T + Sync) -> Vec<T> {
    (0..reps * set.len()).into_par_iter().map(|i| { let (r, k) = (i / set.len(), i % set.len()); f(&set[k], sim(&set[k], Some(seed(r, k)))) }).collect()
}

const QS: [f64; 5] = [0.1, 0.25, 0.5, 0.75, 0.9];
/// 10, 25, 50, 75, 90%의 분위수 (소수 둘째 자리까지).
pub fn qs(a: &[f64]) -> [f64; 5] { QS.map(|q| js::fix(quantile(a, q), 2)) }
/// 상관계수 (소수 셋째 자리까지).
pub fn corr(a: &[f64], b: &[f64]) -> f64 {
    let (ma, mb) = (mean(a), mean(b));
    let (mut n, mut da, mut db) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) { n += (x - ma) * (y - mb); da += (x - ma) * (x - ma); db += (y - mb) * (y - mb); }
    js::fix(n / (da * db).sqrt(), 3)
}
fn rate(a: &[f64], f: impl Fn(f64) -> bool) -> f64 { a.iter().filter(|x| f(**x)).count() as f64 / a.len() as f64 }
fn share(a: &[f64], f: impl Fn(f64) -> bool) -> f64 { js::fix(rate(a, f), 3) }
/// 넘는 지점: 볼캐리어가 핸드오프 뒤 스크리미지 라인을 넘는 순간의 좌우 위치(공 기준, 오른쪽 +). 못 넘으면 플레이가 끝난 곳.
pub fn cross_at(path: &[Vec2], h: usize) -> f64 {
    for k in h.max(1)..path.len() {
        if path[k].y >= 0.0 { let (a, b) = (path[k - 1], path[k]); let u = if b.y == a.y { 1.0 } else { -a.y / (b.y - a.y) }; return a.x + (b.x - a.x) * js::min(1.0, js::max(0.0, u)); }
    }
    path[path.len() - 1].x
}

/// 최종 결과에 맞출 때의 손실: 야드, 첫 접촉 지점과 시각, 플레이 길이의 분위수 차와 긴 런의 비율 차를 더한 것. reps: 플레이마다 돌리는 시드의 수 (보통 1).
pub fn loss_full(sim: &impl RunFromSnap, set: &[LabPlay], reps: usize) -> f64 {
    let sims = run_all(sim, set, reps, |r, k| (1000 + 7919 * r + k) as f64, |_, o| (o.gain, o.contact_time.zip(o.contact_y), o.end_time));
    let rc: Vec<(&LabPlay, usize)> = set.iter().filter_map(|pl| Some((pl, pl.s.touched()?))).collect();
    let sc: Vec<(f64, f64)> = sims.iter().filter_map(|x| x.1).collect();
    if sc.len() < 10 { return 99.0; }
    let d = |a: Vec<f64>, b: Vec<f64>| { let (a, b) = (qs(&a), qs(&b)); mean(&[0, 1, 2, 3, 4].map(|i| (a[i] - b[i]).abs())) };
    let (gain, real): (Vec<f64>, Vec<f64>) = (sims.iter().map(|x| x.0).collect(), set.iter().map(|pl| pl.s.gain).collect());
    let long = |y: f64| (rate(&gain, |x| x >= y) - rate(&real, |x| x >= y)).abs();
    d(gain.clone(), real.clone()) + d(sc.iter().map(|x| x.1).collect(), rc.iter().map(|(pl, k)| pl.car[*k].y).collect()) + 3.0 * d(sc.iter().map(|x| x.0).collect(), rc.iter().map(|(_, k)| *k as f64 / 10.0).collect())
        + 3.0 * d(sims.iter().map(|x| x.2).collect(), set.iter().map(|pl| pl.s.end as f64 / 10.0).collect()) + 20.0 * long(10.0) + 40.0 * long(20.0)
}

/// 엔진이 만든 플레이를 표본의 꼴로 (실제 궤적용 추정기를 엔진의 출력에 그대로 돌리려고). 핸드오프 뒤 0.8초가 안 되는 플레이는 실제 표본처럼 뺀다.
pub fn sim_as_play(pl: &LabPlay, o: RunOutcome) -> Option<LabPlay> {
    let end = o.carrier.len() - 1;
    if end < pl.s.handoff + 8 { return None; }
    let contact = o.contact_time.map(|t| end.min(js::round(t * 10.0) as usize));
    Some(LabPlay {
        i: pl.i, lab: pl.lab.clone(), held_out: pl.held_out, s: Raw { contact, end, gain: o.gain, ..pl.s.clone() }, car: o.carrier, stop: contact.unwrap_or(end),
        off: pl.off.iter().zip(o.blockers).map(|(x, p)| LabBlocker { pos: x.pos.clone(), p, ..*x }).collect(), def: pl.def.iter().zip(o.defenders).map(|(x, p)| LabDefender { pos: x.pos.clone(), p, ..*x }).collect(),
    })
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnStats { pub tackle_radius: f64, pub tackle_rate: f64, pub contact_drag: f64, pub shed_rate: f64 }
/// 접촉, 태클, 블록 벗기의 네 통계 (own_contact, own_shed_rate). 실제 자료에도 엔진의 출력에도 같은 코드로 낸다.
pub fn own_stats(set: &[LabPlay], contact: f64) -> OwnStats { let c = own_contact(set, contact); OwnStats { tackle_radius: c.tackle_radius, tackle_rate: c.tackle_rate, contact_drag: c.contact_drag, shed_rate: own_shed_rate(set, contact) } }
/// 부품의 통계를 닫힌 고리로 맞출 때의 손실 (N12b의 A′): 엔진이 만든 플레이의 네 통계와 자료의 네 통계의 상대 차의 제곱의 합. reps는 보통 2.
pub fn loss_own_sim(sim: &impl RunFromSnap, set: &[LabPlay], target: &OwnStats, contact: f64, reps: usize) -> (f64, OwnStats) {
    let made: Vec<LabPlay> = run_all(sim, set, reps, |r, k| (1000 + 7919 * r + k) as f64, sim_as_play).into_iter().flatten().collect();
    let stats = own_stats(&made, contact);
    let four = |s: &OwnStats| [s.tackle_radius, s.tackle_rate, s.contact_drag, s.shed_rate];
    (js::sum(four(&stats).iter().zip(four(target)).map(|(s, t)| { let d = (s - t) / t; d * d })), stats)
}

/// 플레이별 상관은 시드 평균으로 잰다. 같은 플레이의 야드는 시드끼리의 상관이 0.3쯤이라 시드가 적으면 낮게 나온다.
pub const SEEDS12: [f64; 12] = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0];
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct RealSim<T> { pub real: T, pub sim: T }
/// 엔진과 기준선: 핸드오프 때의 속도로 직진해서 스크리미지 라인에 닿는 곳, 모든 런이 공 자리로 넘는다고 찍기.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CrossError { pub sim: f64, pub straight_from_handoff: f64, pub always_at_ball: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CrossSame { pub sim: f64, pub straight_from_handoff: f64 }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CrossingPoint { pub real_abs_quantiles: [f64; 5], pub error: CrossError, pub corr: CrossSame, pub same_side: CrossSame }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FullMetrics {
    pub gain_quantiles: RealSim<[f64; 5]>, pub gain_mean: RealSim<f64>, pub loss_or_zero: RealSim<f64>, pub ten_plus: RealSim<f64>, pub twenty_plus: RealSim<f64>,
    pub first_contact_time: RealSim<[f64; 5]>, pub first_contact_depth: RealSim<[f64; 5]>, pub play_duration: RealSim<[f64; 5]>, pub crossing_point: CrossingPoint,
    pub per_play_gain_corr: f64, pub per_play_gain_corr_capped_at_15: f64, pub per_play_gain_rank_corr: f64,
}
/// 전체 플레이의 지표. 시드 sd의 k번째 플레이는 sd * 100003 + k로 돌린다 (보통 seeds는 SEEDS12).
pub fn full_metrics(sim: &impl RunFromSnap, test: &[LabPlay], seeds: &[f64]) -> FullMetrics {
    struct One { gain: f64, contact: Option<(f64, f64)>, end: f64, cross: f64 }
    let sims = run_all(sim, test, seeds.len(), |r, k| seeds[r] * 100003.0 + k as f64, |pl, o| One { gain: o.gain, contact: o.contact_time.zip(o.contact_y), end: o.end_time, cross: cross_at(&o.carrier, pl.s.handoff) });
    let n = test.len();
    let of = |f: &dyn Fn(&LabPlay) -> f64| test.iter().map(f).collect::<Vec<f64>>();
    let (real_gain, sim_gain) = (of(&|pl| pl.s.gain), sims.iter().map(|r| r.gain).collect::<Vec<_>>());
    let rc: Vec<(&LabPlay, usize)> = test.iter().filter_map(|pl| Some((pl, pl.s.touched()?))).collect();
    let sc: Vec<(f64, f64)> = sims.iter().filter_map(|r| r.contact).collect();
    let both = |f: &dyn Fn(f64) -> bool| RealSim { real: share(&real_gain, f), sim: share(&sim_gain, f) };
    let crossing_point = {
        let real = of(&|pl| cross_at(&pl.car, pl.s.handoff));
        let straight = of(&|pl| { let Mover { pos: p, vel: v0, .. } = at_handoff(pl); js::max(-26.0, js::min(26.0, if v0.y > 0.5 && p.y < 0.0 { p.x + (v0.x * -p.y) / v0.y } else { p.x })) });
        let err = |est: &dyn Fn(usize) -> f64| js::fix(mean(&(0..n).map(|i| (est(i) - real[i]).abs()).collect::<Vec<_>>()), 2);
        let one_seed = |s: usize| sims[s * n..(s + 1) * n].iter().map(|r| r.cross).collect::<Vec<_>>();
        let per_play = |k: usize| (0..seeds.len()).map(move |s| (s, k));
        // 실제로 1야드 안에서 넘은 런은 세지 않는다
        let same = |xs: Vec<(usize, f64)>| share(&xs.into_iter().filter(|(i, _)| real[*i].abs() >= 1.0).map(|(i, x)| x * real[i]).filter(|x| !x.is_nan()).collect::<Vec<_>>(), |x| x > 0.0);
        CrossingPoint {
            real_abs_quantiles: qs(&real.iter().map(|x| x.abs()).collect::<Vec<_>>()),
            error: CrossError { sim: js::fix(mean(&(0..n).map(|k| mean(&per_play(k).map(|(s, k)| (sims[s * n + k].cross - real[k]).abs()).collect::<Vec<_>>())).collect::<Vec<_>>()), 2), straight_from_handoff: err(&|i| straight[i]), always_at_ball: err(&|_| 0.0) },
            corr: CrossSame { sim: js::fix(mean(&(0..seeds.len()).map(|s| corr(&one_seed(s), &real)).collect::<Vec<_>>()), 3), straight_from_handoff: corr(&straight, &real) }, // 오차와 같이 시드 하나씩 잰 값의 평균
            same_side: CrossSame { sim: same((0..n).flat_map(per_play).map(|(s, k)| (k, sims[s * n + k].cross)).collect()), straight_from_handoff: same(straight.iter().copied().enumerate().collect()) },
        }
    };
    let per_play = |f: &dyn Fn(f64) -> f64| (0..n).map(|k| mean(&(0..seeds.len()).map(|s| f(sims[s * n + k].gain)).collect::<Vec<_>>())).collect::<Vec<f64>>();
    let rank = |a: &[f64]| { let mut o: Vec<usize> = (0..a.len()).collect(); o.sort_by(|&p, &q| js::cmp(a[p], a[q])); let mut r = vec![0.0; a.len()]; for (k, i) in o.into_iter().enumerate() { r[i] = k as f64; } r };
    let cap = |x: f64| js::min(15.0, x);
    let raw = per_play(&|x| x);
    FullMetrics {
        gain_quantiles: RealSim { real: qs(&real_gain), sim: qs(&sim_gain) }, gain_mean: RealSim { real: js::fix(mean(&real_gain), 2), sim: js::fix(mean(&sim_gain), 2) },
        loss_or_zero: both(&|x| x <= 0.0), ten_plus: both(&|x| x >= 10.0), twenty_plus: both(&|x| x >= 20.0),
        first_contact_time: RealSim { real: qs(&rc.iter().map(|(_, k)| *k as f64 / 10.0).collect::<Vec<_>>()), sim: qs(&sc.iter().map(|x| x.0).collect::<Vec<_>>()) },
        first_contact_depth: RealSim { real: qs(&rc.iter().map(|(pl, k)| pl.car[*k].y).collect::<Vec<_>>()), sim: qs(&sc.iter().map(|x| x.1).collect::<Vec<_>>()) },
        play_duration: RealSim { real: qs(&of(&|pl| pl.s.end as f64 / 10.0)), sim: qs(&sims.iter().map(|r| r.end).collect::<Vec<_>>()) },
        crossing_point,
        per_play_gain_corr: corr(&raw, &real_gain),
        // 비교 기준은 params/run_predictability.json의 스냅 전 정보로 한 선형 회귀: 상관 0.08, 15야드에서 자르면 0.14, 순위 상관 0.11
        per_play_gain_corr_capped_at_15: corr(&per_play(&cap), &real_gain.iter().map(|x| cap(*x)).collect::<Vec<_>>()),
        per_play_gain_rank_corr: corr(&rank(&raw), &rank(&real_gain)),
    }
}
