//! 지역 수비(L1): 수비수가 자기 구역의 자리로 내려가면서 구역에 들어온 리시버에 맞춰 움직인다 (zone.ts). 값은 params/zone_coverage.json과 같아야 한다.
use crate::{coverage::{Observed, step_toward_velocity}, dropkinds::FakeStep, js, js::hyp, kinematics::MotionLimits, types::*};
use serde::{Deserialize, Serialize};

/// x는 공 기준 좌우(공격이 볼 때 오른쪽 +), depth는 스크리미지 라인에서 수비 쪽(야드).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ZoneSpot { pub x: f64, pub depth: f64 }
/// 깊은 자리의 종류 (N48)
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoneTop { Half, Third, Middle }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ZoneRole { pub deep: bool, pub start: ZoneSpot, pub landmark: ZoneSpot, #[serde(default, skip_serializing_if = "Option::is_none")] pub top: Option<ZoneTop> }

const fn role(top: Option<ZoneTop>, start: [f64; 2], landmark: [f64; 2]) -> ZoneRole { ZoneRole { deep: top.is_some(), start: ZoneSpot { x: start[0], depth: start[1] }, landmark: ZoneSpot { x: landmark[0], depth: landmark[1] }, top } }
/// 왼쪽의 같은 역할
const fn left(r: ZoneRole) -> ZoneRole { role(r.top, [-r.start.x, r.start.depth], [-r.landmark.x, r.landmark.depth]) }
const HALF: ZoneRole = role(Some(ZoneTop::Half), [7.2, 14.05], [9.5, 20.15]);
const FLAT: ZoneRole = role(None, [13.6, 3.85], [15.95, 7.6]);
const HOOK2: ZoneRole = role(None, [5.1, 4.35], [6.95, 7.65]);
const THIRD: ZoneRole = role(Some(ZoneTop::Third), [11.65, 7.4], [12.05, 13.65]);
const CURL_FLAT: ZoneRole = role(None, [8.3, 4.3], [11.6, 7.1]);
const HOOK3: ZoneRole = role(None, [2.6, 4.7], [4.35, 6.95]);
/// 커버리지 → 역할의 이름 → 역할 (넣은 차례)
pub static ZONE_ROLES: [(&str, &[(&str, ZoneRole)]); 2] = [
    ("cover2", &[("deep_half_left", left(HALF)), ("deep_half_right", HALF), ("flat_left", left(FLAT)), ("flat_right", FLAT), ("hook_left", left(HOOK2)), ("hook_right", HOOK2), ("hook_middle", role(None, [0.0, 5.1], [0.0, 10.2]))]),
    ("cover3", &[("deep_third_left", left(THIRD)), ("deep_third_right", THIRD), ("deep_third_middle", role(Some(ZoneTop::Middle), [0.0, 14.45], [0.0, 19.95])), ("curl_flat_left", left(CURL_FLAT)), ("curl_flat_right", CURL_FLAT), ("hook_left", left(HOOK3)), ("hook_right", HOOK3)]),
];
/// ZONE_ROLES[coverage]?.[role]
pub fn zone_role(coverage: &str, role: &str) -> Option<&'static ZoneRole> { ZONE_ROLES.iter().find(|c| c.0 == coverage)?.1.iter().find(|r| r.0 == role).map(|r| &r.1) }

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZoneRule {
    /// 스냅 뒤 움직이기 시작할 때까지(초)
    pub read_delay: f64,
    pub perception_delay: f64, pub gain: f64, pub drop_speed: f64,
    /// 0이면 자리를 공 기준으로, 1이면 자기 정렬 위치 기준으로 잡는다
    pub anchor_to_start: f64,
    /// 언더니스 수비수가 자리에서 이 거리 안의 리시버 쪽으로 match_weight만큼 자리를 옮긴다
    pub match_radius: f64, pub match_weight: f64,
    /// 딥 수비수가 좌우 deep_width 안의 가장 깊은 리시버보다 deep_cushion만큼 더 깊이 선다
    pub deep_width: f64, pub deep_cushion: f64, pub deep_weight: f64,
    /// 자리마다의 여유 (N48의 D). 없으면 deep_cushion과 gain
    #[serde(default, skip_serializing_if = "Option::is_none")] pub half_cushion: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub third_cushion: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub middle_cushion: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub deep_gain: Option<f64>,
    /// 가라앉기 (N41의 Z2). sink_weight가 없으면 쓰지 않는다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub sink_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub sink_weight: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub sink_max: Option<f64>,
    /// 짝짓기 (N41의 Z3): match_from초부터 가까운 리시버를 한 명씩 겹치지 않게 맡는다. match_rate가 없으면 쓰지 않는다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub match_from: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub match_rate: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub match_top: Option<f64>,
}
/// N45까지의 값 (예전 숫자를 다시 낼 때)
pub const N39_ZONE_RULE: ZoneRule = ZoneRule { read_delay: 0.6, perception_delay: 0.15, gain: 1.5, drop_speed: 8.0, anchor_to_start: 0.75, match_radius: 7.0, match_weight: 0.4, deep_width: 6.0, deep_cushion: 6.5, deep_weight: 0.3, half_cushion: None, third_cushion: None, middle_cushion: None, deep_gain: None, sink_width: None, sink_weight: None, sink_max: None, match_from: None, match_rate: None, match_top: None };
/// 기본값 (N47의 판정으로 바뀜). half_cushion은 N63의 값 (사람이 받아들이고 N77에서 판정). 그 앞의 값은 5.25
pub const DEFAULT_ZONE_RULE: ZoneRule = ZoneRule { read_delay: 0.7, drop_speed: 8.5, anchor_to_start: 0.875, match_weight: 0.45, deep_width: 7.0, deep_cushion: 5.25, half_cushion: Some(10.5), deep_weight: 0.65, sink_width: Some(4.0), sink_weight: Some(0.5), sink_max: Some(24.0), ..N39_ZONE_RULE };

/// 깊은 수비수가 리시버 위로 두는 여유
pub fn cushion_of(role: &ZoneRole, rule: &ZoneRule) -> f64 { match role.top { Some(ZoneTop::Half) => rule.half_cushion, Some(ZoneTop::Third) => rule.third_cushion, Some(ZoneTop::Middle) => rule.middle_cushion, None => None }.unwrap_or(rule.deep_cushion) }
/// fake: 플레이 액션에 끌려 올라옴 (N54): 둘째 값(초)까지 이 자리를 겨냥한다
#[derive(Clone, Copy, Debug)]
pub struct ZoneDefender { pub pos: Vec2, pub vel: Vec2, pub role: ZoneRole, pub home: Vec2, pub los_y: f64, pub fake: Option<(Vec2, f64)> }
/// 같은 편 지역 수비수들의 (자리, 깊은가). 짝짓기에서 누가 누구를 맡는지 모두가 같은 답을 내도록 함께 본다.
#[derive(Clone, Copy, Debug)]
pub struct ZoneTeam<'a> { pub homes: &'a [(Vec2, bool)], pub me: usize }

/// 자리에서 가까운 짝부터 차례로 한 명씩. 앞뒤의 거리는 반만 센다. 돌려주는 값은 me가 맡은 리시버.
fn matched(team: &ZoneTeam, recs: &[Vec2], rule: &ZoneRule) -> Option<Vec2> {
    let mut pairs: Vec<(f64, usize, usize)> = vec![];
    for (i, (h, deep)) in team.homes.iter().enumerate() {
        for (k, r) in recs.iter().enumerate() {
            let c = hyp(r.x - h.x, (r.y - h.y) / 2.0);
            if if *deep { (r.x - h.x).abs() <= rule.deep_width && r.y > h.y - 10.0 } else { c <= rule.match_radius } { pairs.push((c, i, k)); }
        }
    }
    pairs.sort_by(|a, b| js::cmp(a.0, b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    let (mut def, mut rec) = (vec![false; team.homes.len()], vec![false; recs.len()]);
    for (_, i, k) in pairs {
        if def[i] || rec[k] { continue; }
        if i == team.me { return Some(recs[k]); }
        def[i] = true; rec[k] = true;
    }
    None
}

/// origin은 스냅 때 공의 위치(x)와 스크리미지 라인(y)이다.
pub fn init_zone_defender(start: Vec2, role: &ZoneRole, origin: Vec2, rule: &ZoneRule, fake: Option<FakeStep>) -> ZoneDefender {
    let abs = v2(origin.x + role.landmark.x, origin.y + role.landmark.depth);
    let rel = v2(start.x + (role.landmark.x - role.start.x), start.y + (role.landmark.depth - role.start.depth));
    let a = rule.anchor_to_start;
    ZoneDefender { pos: start, vel: v2(0.0, 0.0), role: *role, home: v2(a * rel.x + (1.0 - a) * abs.x, a * rel.y + (1.0 - a) * abs.y), los_y: origin.y, fake: fake.map(|f| (v2(start.x, start.y - f.step), f.until)) }
}

/// 지역 수비수를 dt만큼 움직인다. seen은 perception_delay 전의 리시버들이다.
pub fn step_zone_defender(d: &mut ZoneDefender, t: f64, seen: &[Observed], lim: &MotionLimits, rule: &ZoneRule, dt: f64, team: Option<&ZoneTeam>) {
    if t < rule.read_delay { return; }
    let recs: Vec<Vec2> = seen.iter().map(|r| ahead(r.pos, r.vel, rule)).collect();
    step(d, t, &recs, lim, rule, dt, team);
}
/// 늦게 본 리시버가 지금 있을 자리
#[inline] fn ahead(pos: Vec2, vel: Vec2, rule: &ZoneRule) -> Vec2 { v2(pos.x + vel.x * rule.perception_delay, pos.y + vel.y * rule.perception_delay) }
/// ok인 리시버 가운데 가장 깊은 쪽 (같으면 앞의 것)
#[inline] fn deepest(recs: &[Vec2], ok: impl Fn(&Vec2) -> bool) -> Option<Vec2> { recs.iter().copied().filter(ok).reduce(|a, b| if b.y > a.y { b } else { a }) }
fn step(d: &mut ZoneDefender, t: f64, recs: &[Vec2], lim: &MotionLimits, rule: &ZoneRule, dt: f64, team: Option<&ZoneTeam>) {
    let (home, deep) = (d.home, d.role.deep);
    let mut target = home;
    if deep {
        // 구역 안에서 가장 깊은 리시버보다 깊이 선다
        if let Some(r) = deepest(recs, |r| (r.x - home.x).abs() <= rule.deep_width) { target = v2(home.x + rule.deep_weight * (r.x - home.x), js::max(home.y, r.y + cushion_of(&d.role, rule))); }
    } else {
        let near = recs.iter().map(|r| (*r, hyp(r.x - home.x, r.y - home.y))).filter(|o| o.1 <= rule.match_radius).reduce(|a, b| if b.1 < a.1 { b } else { a });
        if let Some((r, _)) = near { target = v2(home.x + rule.match_weight * (r.x - home.x), home.y + rule.match_weight * (r.y - home.y)); }
        let sink = js::or(rule.sink_weight.unwrap_or(0.0), 0.0);
        if sink != 0.0 {
            let width = rule.sink_width.unwrap_or(f64::NAN);
            if let Some(u) = deepest(recs, |r| (r.x - home.x).abs() <= width && r.y > home.y) { target.y = js::max(target.y, home.y + sink * (js::min(u.y, d.los_y + rule.sink_max.unwrap_or(f64::NAN)) - home.y)); }
        }
    }
    let rate = js::or(rule.match_rate.unwrap_or(0.0), 0.0);
    if let Some(team) = team && rate != 0.0 && let from = rule.match_from.unwrap_or(f64::NAN) && t >= from {
        let base = if deep { rule.deep_weight } else { rule.match_weight };
        let w = js::max(base, js::min(rule.match_top.unwrap_or(f64::NAN), base + rate * (t - from)));
        target = match matched(team, recs, rule) {
            Some(r) if deep => v2(home.x + w * (r.x - home.x), js::max(home.y, r.y + cushion_of(&d.role, rule) * (1.0 - (if base < 1.0 { (w - base) / (1.0 - base) } else { 0.0 })))),
            Some(r) => v2(home.x + w * (r.x - home.x), home.y + w * (r.y - home.y)),
            None => home,
        };
    }
    if let Some((spot, until)) = d.fake && t < until { target = spot; }
    let gain = if deep { rule.deep_gain.unwrap_or(rule.gain) } else { rule.gain };
    let mut want = v2(gain * (target.x - d.pos.x), gain * (target.y - d.pos.y));
    let (w, cap) = (hyp(want.x, want.y), js::min(rule.drop_speed, lim.v_max));
    if w > cap { want = v2((want.x * cap) / w, (want.y * cap) / w); }
    (d.pos, d.vel) = step_toward_velocity(d.pos, d.vel, want, lim, 1.0, dt);
}

/// 수비수들을 함께 걷게 한다. 서로를 밀지 않으므로 한 명씩 걷는 것과 같고, 리시버를 보는 셈을 한 번만 한다. me0은 첫 수비수가 homes에서 몇 번째인가.
fn walk(receivers: &[Vec<Vec2>], ds: &mut [(ZoneDefender, MotionLimits)], rule: &ZoneRule, dt: f64, homes: Option<&[(Vec2, bool)]>, me0: usize) -> Vec<Vec<Vec2>> {
    if ds.is_empty() { return vec![]; }
    let (n, sub) = (receivers[0].len(), js::round(0.1 / dt) as usize);
    let mut out: Vec<Vec<Vec2>> = ds.iter().map(|d| { let mut p = Vec::with_capacity(n); p.push(d.0.pos); p }).collect();
    let mut recs: Vec<Vec2> = Vec::with_capacity(receivers.len());
    for k in 1..n {
        for j in 0..sub {
            let t = (k as f64 - 1.0) * 0.1 + j as f64 * dt;
            if t < rule.read_delay { continue; }
            let seen = t - rule.perception_delay;
            let u = js::min(js::max(seen / 0.1, 0.0), n as f64 - 1.0);
            let i = js::min(u.floor(), n as f64 - 2.0);
            let f = u - i;
            let i = i as usize;
            recs.clear();
            recs.extend(receivers.iter().map(|rec| {
                let (a, b, p) = (rec[i], rec[i + 1], rec[i.saturating_sub(1)]);
                let vel = if seen <= 0.0 || i == 0 { v2(0.0, 0.0) } else { v2((a.x - p.x) / 0.1, (a.y - p.y) / 0.1) };
                ahead(v2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f), vel, rule)
            }));
            for (m, (d, lim)) in ds.iter_mut().enumerate() { step(d, t, &recs, lim, rule, dt, homes.map(|homes| ZoneTeam { homes, me: me0 + m }).as_ref()); }
        }
        for (p, d) in out.iter_mut().zip(ds.iter()) { p.push(d.0.pos); }
    }
    out
}
/// 리시버들의 궤적(0.1초 간격)이 주어졌을 때 지역 수비수 한 명의 궤적을 같은 간격으로 만든다 (dt 0.02가 기본).
pub fn play_zone(receivers: &[Vec<Vec2>], start: Vec2, role: &ZoneRole, origin: Vec2, lim: &MotionLimits, rule: &ZoneRule, dt: f64, team: Option<&ZoneTeam>, fake: Option<FakeStep>) -> Vec<Vec2> {
    walk(receivers, &mut [(init_zone_defender(start, role, origin, rule, fake), *lim)], rule, dt, team.map(|t| t.homes), team.map_or(0, |t| t.me)).remove(0)
}
#[derive(Clone, Copy, Debug)]
pub struct ZoneStart { pub start: Vec2, pub role: ZoneRole, pub lim: MotionLimits, pub fake: Option<FakeStep> }
/// 지역 수비수 모두의 궤적. 짝짓기(match_rate)를 쓰는 규칙은 서로의 자리를 함께 본다.
pub fn play_zone_team(receivers: &[Vec<Vec2>], defenders: &[ZoneStart], origin: Vec2, rule: &ZoneRule) -> Vec<Vec<Vec2>> {
    let mut ds: Vec<(ZoneDefender, MotionLimits)> = defenders.iter().map(|d| (init_zone_defender(d.start, &d.role, origin, rule, d.fake), d.lim)).collect();
    let homes: Vec<(Vec2, bool)> = ds.iter().map(|d| (d.0.home, d.0.role.deep)).collect();
    walk(receivers, &mut ds, rule, 0.02, Some(&homes), 0)
}
