//! 런 플레이(L1/L2): 볼캐리어의 진로 선택, 런 블로킹, 수비수의 추격, 태클 (run.ts). 값은 params/run_play.json, params/run_scheme.json과 같아야 한다.
//! TypeScript에서 "없으면 -1"이던 선수의 번호는 Option<usize>다.
use crate::{args, coverage::step_toward_velocity, js, js::{hyp, Rng}, kinematics::MotionLimits, lane::{lane_arg, pick_lane, LanePlay, LaneRule}, types::*};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::f64::consts::PI;
use std::sync::{LazyLock, RwLock};

/// 수비수의 종류: 수비 라인, 라인배커, 세컨더리.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DefClass { Front, Lb, Back }
/// Record<DefClass, number>
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ByClass { pub front: f64, pub lb: f64, pub back: f64 }
impl ByClass { #[inline] pub fn of(&self, c: DefClass) -> f64 { match c { DefClass::Front => self.front, DefClass::Lb => self.lb, DefClass::Back => self.back } } }
/// N36: 수비수가 어느 블로커와 붙는가.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContactKind { Any, Mine, Brush, Pick }
/// N22: 겨냥점의 항의 꼴. lane 줄로 당기기, miss 빗나갈 거리의 벌점, line 미리 적었다가 버린 식.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AimKind { Lane, Miss, Line }

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRule {
    /// 볼캐리어: 후보 방향마다 이만큼 앞의 지점(야드)을 놓고 점수를 매긴다
    pub look: f64, pub sigma: f64, pub w_threat: f64, pub w_inertia: f64, pub w_blocked: f64, pub carrier_accel: f64, pub carrier_speed: f64,
    /// 수비수: 읽는 시간(초), 앞질러 겨냥하는 정도, 추격 속도의 상한 (최고 속도에 곱하는 값)
    pub read_delay: ByClass, pub lead_gain: ByClass, pub pursuit_speed: ByClass,
    /// 볼캐리어가 라인을 넘은 뒤의 추격 속도, 붙는 거리(야드), 붙은 수비수의 속도 상한(yd/s), 1초마다 벗겨 낼 비율, 블로커에게 끌려가는 정도
    pub chase_speed: f64, pub contact: f64, pub engaged_speed: f64, pub shed_rate: f64, pub block_carry: f64,
    /// 블로커: 수비수 앞 standoff야드, 그 지점과의 차이를 속도로 바꾸는 비율(1/초)
    pub standoff: f64, pub block_gain: f64,
    /// 접촉과 태클: 거리(야드), 볼캐리어의 속도에 곱하는 값, 수비수 한 명이 1초마다 쓰러뜨릴 비율
    pub tackle_radius: f64, pub contact_drag: f64, pub tackle_rate: f64,
    /// N56: 작전의 컷백 허용을 읽는 방법. 없으면 끔
    #[serde(default, skip_serializing_if = "Option::is_none")] pub lane: Option<LaneRule>,
    /// N55: 박스에 선 세컨더리를 라인배커 쪽으로 옮긴다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub box_back: Option<BoxBack>,
    /// N22, N23: 겨냥점의 항의 무게(1), 꼴(miss), 벌점의 상한(2), 구멍의 반폭(0)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub w_aim: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub aim_kind: Option<AimKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub aim_cap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub aim_hole: Option<f64>,
    /// 라인의 끝 (N24~N27): 바깥을 지키는 거리, 볼캐리어와 두는 거리, 양쪽 한 명씩만, 푸는 시각, 거리의 분위, 함께 움직이기, 푼 뒤의 속도, (진단용) 종류
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_contain: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_standoff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_one: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_go: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_standoff_q: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_follow: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_speed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub edge_classes: Option<Vec<DefClass>>,
    /// N28: 목표 속도에 볼캐리어의 속도를 더한다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub chase_through: Option<bool>,
    /// 라인배커 (N38): 버티는 깊이, 그 분위, 볼캐리어와 두는 거리, 푸는 시각
    #[serde(default, skip_serializing_if = "Option::is_none")] pub lb_hold: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub lb_hold_q: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub lb_gap: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub lb_go: Option<f64>,
    /// N50: 붙는 거리의 분위
    #[serde(default, skip_serializing_if = "Option::is_none")] pub contact_q: Option<Vec<f64>>,
    /// 진단용 (N31): 볼캐리어가 고르는 방향의 간격(도). 없으면 10
    #[serde(default, skip_serializing_if = "Option::is_none")] pub turn_step: Option<f64>,
    /// N23: 수비 라인이 라인을 지키는 깊이(야드)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub front_hold: Option<f64>,
    /// 진단용 (N16): 맡은 블로커와만 붙는다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub engage_assigned_only: Option<bool>,
    /// N36: 붙는 규칙, 맡지 않은 블로커 곁의 속도(1)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub contact_kind: Option<ContactKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub brush_slow: Option<f64>,
    /// N32: 스쳐 간 블로커를 벗는 빠르기
    #[serde(default, skip_serializing_if = "Option::is_none")] pub chip: Option<f64>,
    /// N62: 1선 수비수가 읽는 동안 앞의 라인맨의 좌우 속도에 이만큼 곱한 속도로 흐른다. 없으면 서 있다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub front_mirror: Option<f64>,
    /// 풀러 (N51, N52): standoff, 닿기 전의 blockGain, 만나는 거리
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pull_standoff: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pull_gain: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pull_meet: Option<f64>,
}
impl RunRule {
    /// { ...rule, ...NO_EDGE }: 끝의 규칙(N29)을 끈다.
    pub fn no_edge(self) -> Self { RunRule { edge_standoff: None, edge_one: None, edge_go: None, ..self } }
}
impl Default for RunRule { fn default() -> Self { DEFAULT_RUN_RULE } }
pub const DEFAULT_RUN_RULE: RunRule = RunRule {
    look: 2.0, sigma: 2.5, w_threat: 2.0, w_inertia: 4.5, w_blocked: 0.4, carrier_accel: 0.2, carrier_speed: 0.6,
    read_delay: ByClass { front: 0.4, lb: 0.5, back: 1.1 }, lead_gain: ByClass { front: 1.6, lb: 1.6, back: 1.6 }, pursuit_speed: ByClass { front: 0.5, lb: 0.6, back: 0.4 },
    chase_speed: 0.7, contact: 0.9, engaged_speed: 0.0, shed_rate: 0.15, block_carry: 1.0, standoff: 1.0, block_gain: 2.0,
    tackle_radius: 1.2, contact_drag: 0.4, tackle_rate: 0.7,
    lane: Some(LaneRule::Inside { turn: Some(0.5), blind: false }), box_back: None, w_aim: None, aim_kind: None, aim_cap: None, aim_hole: None,
    edge_contain: None, edge_standoff: Some(3.83), edge_one: Some(true), edge_go: Some(1.7), edge_standoff_q: None, edge_follow: None, edge_speed: None, edge_classes: None,
    chase_through: None, lb_hold: None, lb_hold_q: None, lb_gap: None, lb_go: None, contact_q: None, turn_step: None, front_hold: None, engage_assigned_only: None,
    contact_kind: None, brush_slow: None, chip: None, front_mirror: None, pull_standoff: None, pull_gain: None, pull_meet: None,
};
/// NO_EDGE: N28까지의 규칙으로 되돌리는 값 (args::over에 준다. null은 없음). 명령줄에서는 --no-edge.
pub fn no_edge() -> Value { json!({ "edgeStandoff": null, "edgeOne": null, "edgeGo": null }) }
pub const DEFAULT_AIM_WEIGHT: f64 = 1.0;
pub const DEFAULT_AIM_CAP: f64 = 2.0;
pub const DEFAULT_AIM_HOLE: f64 = 0.0;
pub const DEFAULT_AIM_KIND: AimKind = AimKind::Miss;

/// N55: 박스의 무게. 좌우는 라인의 끝에서 바깥으로 side[0]야드까지 1, side[1]에서 0. 깊이도 같다. read, speed를 주면 라인배커의 값 대신 쓴다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct BoxBack {
    #[serde(default, skip_serializing_if = "Option::is_none")] pub side: Option<[f64; 2]>,
    pub depth: [f64; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")] pub read: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub speed: Option<f64>,
}
pub const BOX_BACK: BoxBack = BoxBack { side: Some([3.0, 5.0]), depth: [6.0, 8.0], read: None, speed: None };
pub const BOX_BACK_DEPTH: BoxBack = BoxBack { side: None, depth: [6.0, 10.0], read: None, speed: None };

// ---- 명령줄 ----
/// 자바스크립트의 Number(글).
pub fn number(s: &str) -> f64 {
    let s = s.trim();
    let radix = |r: u32| u64::from_str_radix(&s[2..], r).map_or(f64::NAN, |n| n as f64);
    match s.get(..2).map(str::to_ascii_lowercase).as_deref() { Some("0x") => return radix(16), Some("0o") => return radix(8), Some("0b") => return radix(2), _ => {} }
    match s { "" => 0.0, "Infinity" | "+Infinity" => f64::INFINITY, "-Infinity" => f64::NEG_INFINITY, _ if s.bytes().all(|c| c.is_ascii_digit() || b"+-.eE".contains(&c)) => s.parse().unwrap_or(f64::NAN), _ => f64::NAN }
}
fn numbers(s: &str) -> Vec<f64> { s.split(',').map(number).collect() }
/// --box-back (후보 P), --box-back=읽기,추격 (후보 Q), --box-back=depth (후보 D), --no-box-back (끔). None이면 인자가 없음, Some(None)이면 끔.
pub fn box_back_arg(argv: &[String]) -> Res<Option<Option<BoxBack>>> {
    if args::has(argv, "--no-box-back") { return Ok(Some(None)); }
    let Some(a) = argv.iter().find(|x| *x == "--box-back" || x.starts_with("--box-back=")) else { return Ok(None) };
    let v = a.strip_prefix("--box-back=").unwrap_or("");
    if v.is_empty() { return Ok(Some(Some(BOX_BACK))); }
    if v == "depth" { return Ok(Some(Some(BOX_BACK_DEPTH))); }
    match numbers(v)[..] {
        [read, speed, ..] if read >= 0.0 && speed > 0.0 && (read + speed).is_finite() => Ok(Some(Some(BoxBack { read: Some(read), speed: Some(speed), ..BOX_BACK }))),
        _ => Err(format!("--box-back은 값 없이, depth, 또는 읽기(초),추격: {v}")),
    }
}
/// 경합의 일곱 값. --seven=값,값,…은 이 차례다.
pub const SEVEN: [&str; 7] = ["chaseSpeed", "shedRate", "tackleRate", "contactDrag", "carrierSpeed", "tackleRadius", "engagedSpeed"];
/// TypeScript가 이름을 적는 차례 (기록에 그대로 남는다).
const OVERRIDE_ORDER: [&str; 31] = ["wAim", "aimKind", "aimCap", "aimHole", "frontHold", "edgeContain", "edgeStandoff", "edgeClasses", "edgeOne", "edgeGo", "edgeFollow", "edgeSpeed", "engagedSpeed", "chaseThrough", "chaseSpeed", "chip", "shedRate", "contactKind", "brushSlow",
    "pursuitSpeed", "lbHold", "lbHoldQ", "lbGap", "lbGo", "contactQ", "standoff", "pullStandoff", "pullGain", "pullMeet", "edgeStandoffQ", "frontMirror"];
/// 명령줄에서 바꾸는 런 규칙의 값 (args::over에 준다. null은 없음(undefined)). 수가 아닌 값은 오류다 (TypeScript는 NaN인 채로 돌았다).
pub fn rule_overrides(argv: &[String]) -> Res<Value> {
    let arg = |name: &str| args::arg(argv, name);
    let seven = arg("seven").map(numbers);
    if seven.as_ref().is_some_and(|s| s.len() != SEVEN.len() || s.iter().any(|x| !x.is_finite())) { return Err(format!("--seven은 {}의 차례로 일곱 수: {}", SEVEN.join(", "), arg("seven").unwrap())); }
    let kind = arg("contact");
    if let Some(k) = kind && !["any", "mine", "brush", "pick"].contains(&k) { return Err(format!("--contact는 any, mine, brush, pick 가운데 하나: {k}")); }
    let cq = arg("contact-q").map(numbers);
    if cq.as_ref().is_some_and(|q| q.len() != 11 || q.iter().any(|x| x.is_nan() || *x <= 0.0)) { return Err(format!("--contact-q는 0보다 큰 수 열한 개: {}", arg("contact-q").unwrap())); }
    let mut out = Map::new();
    if args::has(argv, "--no-edge") { out.extend(no_edge().as_object().unwrap().clone()); }
    if let Some(b) = box_back_arg(argv)? { out.insert("boxBack".into(), json!(b)); }
    if let Some(l) = lane_arg(argv)? { out.insert("lane".into(), json!(l)); }
    if let Some(s) = seven { for (k, x) in SEVEN.iter().zip(s) { out.insert((*k).into(), json!(x)); } }
    let mut o = Map::new();
    let finite = |name: &str, x: f64| if x.is_finite() { Ok(x) } else { Err(format!("--{name}은 수: {}", arg(name).unwrap_or(""))) };
    let mut num = |key: &str, name: &str| -> Res<()> { if let Some(v) = arg(name) { o.insert(key.into(), json!(finite(name, number(v))?)); } Ok(()) };
    for (key, name) in [("wAim", "w-aim"), ("aimCap", "aim-cap"), ("aimHole", "aim-hole"), ("frontHold", "front-hold"), ("edgeContain", "edge-contain"), ("edgeStandoff", "edge-standoff"), ("edgeGo", "edge-go"), ("edgeSpeed", "edge-speed"),
        ("engagedSpeed", "engaged-speed"), ("chaseSpeed", "chase-speed"), ("chip", "chip"), ("frontMirror", "front-mirror"), ("shedRate", "shed-rate"), ("brushSlow", "brush-slow"), ("lbHold", "lb-hold"), ("lbGap", "lb-gap"), ("lbGo", "lb-go"),
        ("standoff", "standoff"), ("pullStandoff", "pull-standoff"), ("pullGain", "pull-gain"), ("pullMeet", "pull-meet")] { num(key, name)?; }
    let list = |name: &str, v: Vec<f64>| v.into_iter().map(|x| finite(name, x)).collect::<Res<Vec<f64>>>();
    if let Some(k) = arg("aim-kind") { o.insert("aimKind".into(), json!(k)); }
    if let Some(c) = arg("edge-cls") { o.insert("edgeClasses".into(), json!(c.split(',').collect::<Vec<_>>())); }
    for (key, flag) in [("edgeOne", "--edge-one"), ("edgeFollow", "--edge-follow"), ("chaseThrough", "--chase-through")] { if args::has(argv, flag) { o.insert(key.into(), json!(true)); } }
    if let Some(k) = kind { o.insert("contactKind".into(), json!(k)); }
    if let Some(p) = arg("pursuit-speed").filter(|s| !s.is_empty()) {
        let v = list("pursuit-speed", numbers(p))?;
        if v.len() < 3 { return Err(format!("--pursuit-speed는 front, lb, back의 차례로 세 수: {p}")); }
        o.insert("pursuitSpeed".into(), json!({ "front": v[0], "lb": v[1], "back": v[2] }));
    }
    for (key, name) in [("lbHoldQ", "lb-hold-q"), ("edgeStandoffQ", "edge-standoff-q")] { if let Some(q) = arg(name) { o.insert(key.into(), json!(list(name, numbers(q))?)); } }
    if let Some(q) = cq { o.insert("contactQ".into(), json!(list("contact-q", q)?)); }
    for key in OVERRIDE_ORDER { if let Some(v) = o.remove(key) { out.insert(key.into(), v); } }
    if let Some(k) = o.keys().next() { return Err(format!("OVERRIDE_ORDER에 없는 이름: {k}")); } // 말없이 버리지 않는다
    Ok(Value::Object(out))
}
/// 명령줄로 바꾸는 스킴의 규칙 (N35). --kick: K, --kick=help: K2, --kick=k3: K3.
/// 바깥쪽 존의 첫걸음은 reach_arg.
pub fn scheme_overrides(argv: &[String]) -> Res<Value> {
    let mut out = reach_arg(argv)?;
    if args::has(argv, "--kick=k3") { (out["kick"], out["kickHelp"], out["pull2Past"]) = (json!(-1.0), json!("idle"), json!(true)); }
    else if args::has(argv, "--kick=help") { (out["kick"], out["kickHelp"]) = (json!(0.5), json!("inside")); }
    else if args::has(argv, "--kick") { out["kick"] = json!(0.5); }
    // W2 (N65, N69): --wr-climb[=폭[,오르는 속도]]
    if let Some(a) = argv.iter().find(|x| **x == "--wr-climb" || x.starts_with("--wr-climb=")) {
        let v = a.split_once('=').map_or(vec![], |x| numbers(x.1));
        if a.contains('=') && v.is_empty() || v.len() > 2 || v.iter().any(|x| !(*x >= 0.0)) { return Err(format!("--wr-climb은 0 이상의 수 하나나 둘: {a}")); }
        out["wrClimb"] = json!([v.first().copied().unwrap_or(WR_CLIMB[0]), v.get(1).copied().unwrap_or(WR_CLIMB[1])]);
        out["wrOne"] = json!(null);
    }
    // N78: --wr-release는 놓은 한 사람만 (박스의 양 끝도 봄), --no-wr-release는 끔
    if args::has(argv, "--wr-release") { (out["wrClimb"], out["wrOne"]) = (json!(WR_CLIMB), json!(true)); }
    if args::has(argv, "--no-wr-release") { (out["wrClimb"], out["wrOne"]) = (json!(null), json!(null)); }
    Ok(out)
}
/// W2의 기본값: 박스의 사람이 자기보다 이만큼(야드) 넘게 안쪽에 섰을 때만 놓고, 이 속도(yd/s)로 올라간다. 속도는 실제 런의 맞추는 절반에서 잰 값 (N65).
pub const WR_CLIMB: [f64; 2] = [2.5, 2.2];
/// 떨어져 선 리시버의 안쪽 방향(inside)과 그쪽 라인의 끝(edge)으로 본 "박스의 사람": N55의 무게가 0.5 이상이거나, 라인의 끝보다 안쪽이고 깊이 7야드 안.
#[inline]
pub fn in_box(d: Vec2, inside: f64, edge: f64) -> bool { box_weight(d, Some([edge, edge]), &BOX_BACK) >= 0.5 || (d.x - edge) * inside > 0.0 && d.y <= 7.0 }

/// 바깥쪽 존의 첫걸음 (N59, N60): --reach=until,speed[,accel,delay] (R과 A), --wide-zone=zone_track_wide,zone_flow.wide (W), --no-reach (끔).
pub fn reach_arg(argv: &[String]) -> Res<Value> {
    if args::has(argv, "--no-reach") { return Ok(json!({ "reach": null, "zoneTrackWide": null })); }
    let nums = |n: &str, len: &[usize]| -> Res<Option<Vec<f64>>> {
        let Some(v) = args::arg(argv, n) else { return Ok(None) };
        let q: Vec<f64> = v.split(',').map(number).collect();
        if !len.contains(&q.len()) || q.iter().any(|x| !(*x >= 0.0)) { return Err(format!("--{n}은 0 이상의 수 {}개: {v}", len.iter().map(|n| n.to_string()).collect::<Vec<_>>().join("개나 "))); }
        Ok(Some(q))
    };
    let mut out = json!({});
    if let Some(r) = nums("reach", &[2, 4])? { out["reach"] = if r.len() > 2 { json!({ "until": r[0], "speed": r[1], "accel": r[2], "delay": r[3] }) } else { json!({ "until": r[0], "speed": r[1] }) }; }
    if let Some(p) = nums("reach-past", &[1])? { // N61. 첫걸음에 붙는 값이라 --reach와 함께만
        if out["reach"].is_null() { return Err("--reach-past는 --reach와 함께 준다".into()); }
        out["reach"]["past"] = json!(p[0]);
    }
    if let Some(w) = nums("wide-zone", &[2])? { out["zoneTrackWide"] = json!(w[0]); out["zoneFlow"] = json!({ "narrow": DEFAULT_SCHEME_RULE.zone_flow.narrow, "wide": w[1] }); }
    Ok(out)
}

// ---- 선수의 상태와 스냅의 자리에서 읽는 것 ----
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mover { pub pos: Vec2, pub vel: Vec2, pub lim: MotionLimits }
impl Mover { pub fn at(pos: Vec2, lim: MotionLimits) -> Self { Mover { pos, vel: v2(0.0, 0.0), lim } } }
/// N28: 수비수의 속도를 정한 것. read 읽는 중, engaged 붙음, hold 버팀, accel 목표 속도에 못 미침, lead와 near 남은 거리, cap 상한.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SlowBy { Read, Engaged, Hold, Accel, Lead, Near, Cap }
/// box_weight: N55의 무게(0~1). why: 진단용 (엔진은 읽지 않는다). snap_y: 처음 움직일 때의 깊이.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RunDefender {
    pub pos: Vec2, pub vel: Vec2, pub lim: MotionLimits, pub cls: DefClass, pub engaged: bool, pub brushed: bool, pub engaged_time: f64, pub shed_after: Option<f64>, pub free: bool, pub snap_y: Option<f64>,
    pub edge: bool, pub standoff: Option<f64>, pub lb_depth: Option<f64>, pub reach: Option<f64>, pub box_weight: Option<f64>, pub why: Option<SlowBy>,
    /// N62: 앞의 라인맨의 번호와, 읽는 동안 흐를 좌우 속도 (set_drift)
    pub mirror: Option<usize>, pub drift: f64,
}
impl RunDefender {
    /// 스냅의 자리에 서 있는 수비수.
    pub fn at(pos: Vec2, lim: MotionLimits, cls: DefClass) -> Self {
        RunDefender { pos, vel: v2(0.0, 0.0), lim, cls, engaged: false, brushed: false, engaged_time: 0.0, shed_after: None, free: false, snap_y: None, edge: false, standoff: None, lb_depth: None, reach: None, box_weight: None, why: None, mirror: None, drift: 0.0 }
    }
}
/// N24: 스냅 때 깊이가 이 안이었던 수비수가 "라인의 끝"이 될 수 있다.
pub const EDGE_SNAP_DEPTH: f64 = 2.2;
/// N25: 라인의 무리를 끊는 틈(야드)과 끝의 띠.
pub struct EdgeLine { pub on_line: f64, pub gap: f64, pub inside: f64, pub outside: f64 }
pub const EDGE_LINE: EdgeLine = EdgeLine { on_line: -2.5, gap: 2.5, inside: 1.0, outside: 4.5 };
/// 같은 간격의 분위 q를 선형으로 이은 분포에서 u(0~1)에 맞는 값 (N26).
pub fn quantile_draw(q: &[f64], u: f64) -> f64 {
    if q.len() < 2 { return f64::NAN; }
    let f = js::min(js::max(u, 0.0), 1.0) * (q.len() - 1) as f64;
    let i = (f.floor() as usize).min(q.len() - 2);
    q[i] + (q[i + 1] - q[i]) * (f - i as f64)
}
/// 라인의 양 끝의 바깥에 선 수비수의 번호 (왼쪽, 오른쪽). N25.
pub fn line_edges(blockers: &[Vec2], defenders: &[Vec2]) -> [Option<usize>; 2] {
    let Some([l, r]) = line_span(blockers) else { return [None, None] };
    let pick = |end: f64, sg: f64| {
        let (mut best, mut bx) = (None, f64::NEG_INFINITY);
        for (j, d) in defenders.iter().enumerate() { let u = sg * (d.x - end); if d.y <= EDGE_SNAP_DEPTH && (-EDGE_LINE.inside..=EDGE_LINE.outside).contains(&u) && u > bx { bx = u; best = Some(j); } }
        best
    };
    [pick(l, -1.0), pick(r, 1.0)]
}
/// 라인의 무리의 좌우 끝: 라인에 선 블로커를 틈에서 끊은 무리 가운데 가장 많이 든 것 (같으면 가운데에 가까운 것).
pub fn line_span(blockers: &[Vec2]) -> Option<[f64; 2]> {
    let mut xs: Vec<f64> = blockers.iter().filter(|b| b.y >= EDGE_LINE.on_line).map(|b| b.x).collect();
    xs.sort_by(|a, b| js::cmp(*a, *b));
    let mid = (xs.first()? + xs[xs.len() - 1]) / 2.0;
    let off = |r: &[f64]| ((r[0] + r[r.len() - 1]) / 2.0 - mid).abs();
    let mut runs = xs.chunk_by(|a, b| b - a <= EDGE_LINE.gap);
    let first = runs.next()?;
    let line = runs.fold(first, |a, b| if b.len() > a.len() || (b.len() == a.len() && off(b) < off(a)) { b } else { a });
    Some([line[0], line[line.len() - 1]])
}
/// N55: 스냅의 자리에서 박스에 선 정도(0~1).
pub fn box_weight(d: Vec2, span: Option<[f64; 2]>, b: &BoxBack) -> f64 {
    let fade = |u: f64, [one, zero]: [f64; 2]| js::min(1.0, js::max(0.0, (zero - u) / (zero - one)));
    let Some(side) = b.side else { return fade(d.y, b.depth) };
    span.map_or(0.0, |s| fade(d.y, b.depth) * fade(js::max(s[0] - d.x, d.x - s[1]), side))
}
/// 세컨더리마다 box_weight를 적는다. 규칙이 꺼져 있거나 무게가 0이면 적지 않는다.
pub fn mark_box(ds: &mut [RunDefender], blockers: &[Vec2], rule: &RunRule) {
    let Some(b) = &rule.box_back else { return };
    let span = line_span(blockers);
    for d in ds { if d.cls == DefClass::Back { let w = box_weight(d.pos, span, b); if w > 0.0 { d.box_weight = Some(w); } } }
}

/// N62: 1선 수비수(깊이)와 앞의 라인맨의 좌우 거리.
pub const MIRROR_NEAR: [f64; 2] = [3.0, 1.5];
/// N62: 스냅의 자리에서 1선 수비수마다 앞의 라인맨(이어진 공격 라인에서 좌우로 가장 가까운 한 명)을 정한다.
pub fn mark_mirror(ds: &mut [RunDefender], blockers: &[Vec2], rule: &RunRule) {
    if rule.front_mirror.is_none() { return; }
    let line = box_line(blockers);
    for d in ds.iter_mut().filter(|d| d.pos.y <= MIRROR_NEAR[0]) {
        let mut bd = MIRROR_NEAR[1];
        for (i, b) in blockers.iter().enumerate() { let o = (b.x - d.pos.x).abs(); if b.y.abs() <= 1.5 && b.x >= line[0] && b.x <= line[1] && (o < bd || (o == bd && d.mirror.is_none())) { bd = o; d.mirror = Some(i); } }
    }
}
/// N62: 이번 걸음에 읽는 동안 흐를 속도를 적는다. vel은 블로커의 속도.
#[inline]
pub fn set_drift(ds: &mut [RunDefender], vel: &[Vec2], rule: &RunRule) { if let Some(g) = rule.front_mirror { for d in ds { if let Some(i) = d.mirror { d.drift = g * vel[i].x; } } } }

// ---- 볼캐리어 ----
fn turn_of(i: i32, step: f64) -> f64 { (i as f64 * step * PI) / 180.0 }
/// 지금 달리는 방향 기준 -60도 ~ +60도를 10도 간격으로 (각도, 그 cos).
static TURNS: LazyLock<Vec<(f64, f64)>> = LazyLock::new(|| (-6..=6).map(|i| turn_of(i, 10.0)).map(|a| (a, js::cos(a))).collect());

/// 볼캐리어가 고를 방향: 좌우 60도 안의 후보마다 "전진 + 방향 유지 - 수비수의 위협"을 매긴다.
/// aim(작전의 겨냥점)을 주면 그 깊이에 닿기 전까지 겨냥점의 항을 더한다 (N22). aim_side가 0이 아니면 그쪽으로 빗나가는 것만 센다 (N56).
pub fn choose_heading(c: &Mover, defenders: &[RunDefender], rule: &RunRule, x_min: f64, x_max: f64, aim: Option<Vec2>, aim_side: f64) -> Vec2 {
    let speed = hyp(c.vel.x, c.vel.y);
    let tau = rule.look / js::max(speed, 3.0);
    let h0 = if speed > 0.5 { js::atan2(c.vel.x, c.vel.y) } else { 0.0 };
    let w = rule.w_aim.unwrap_or(DEFAULT_AIM_WEIGHT);
    let kind = aim.filter(|a| c.pos.y < a.y).map(|a| (rule.aim_kind.unwrap_or(DEFAULT_AIM_KIND), a));
    let (cap, hole) = (rule.aim_cap.unwrap_or(DEFAULT_AIM_CAP), rule.aim_hole.unwrap_or(DEFAULT_AIM_HOLE));
    let miss_by = |d: f64| if aim_side != 0.0 { js::max(0.0, aim_side * d) } else { d.abs() };
    let forward = |dir: Vec2| match kind {
        None => dir.y,
        Some((AimKind::Lane, a)) => dir.y + w * dir.x * js::max(-1.0, js::min(1.0, (a.x - c.pos.x) / rule.look)),
        Some((AimKind::Miss, a)) => dir.y - w * js::min(cap, js::max(0.0, miss_by(c.pos.x + (dir.x / js::max(dir.y, 0.2)) * (a.y - c.pos.y) - a.x) - hole) / rule.look),
        Some((AimKind::Line, a)) => { let (ax, ay) = (a.x - c.pos.x, js::max(a.y - c.pos.y, rule.look)); (w * (dir.x * ax + dir.y * ay)) / hyp(ax, ay) }
    };
    let weight = [rule.w_threat * 1.0, rule.w_threat * rule.w_blocked];
    // 후보 하나의 방향과 점수. 위협은 빼기만 하므로 floor보다 낮아지면 그만 센다 (고르는 것은 같다)
    let cut = weight[0] >= 0.0 && weight[1] >= 0.0;
    let score_of = |(a, cos_a): (f64, f64), floor: f64| {
        let dir = v2(js::sin(h0 + a), js::cos(h0 + a));
        let p = v2(c.pos.x + dir.x * rule.look, c.pos.y + dir.y * rule.look);
        let mut score = forward(dir) + rule.w_inertia * cos_a;
        for d in defenders {
            if cut && score < floor { return (dir, score); }
            score -= weight[d.engaged as usize] * js::exp(-dist(p, v2(d.pos.x + d.vel.x * tau, d.pos.y + d.vel.y * tau)) / rule.sigma);
        }
        if p.x < x_min + 1.0 || p.x > x_max - 1.0 { score -= 2.0; }
        (dir, score)
    };
    let stepped: Vec<(f64, f64)>;
    let turns: &[(f64, f64)] = match rule.turn_step {
        None => &TURNS,
        Some(step) => { let n = js::round(60.0 / step) as i32; stepped = (-n..=n).map(|i| turn_of(i, step)).map(|a| (a, js::cos(a))).collect(); &stepped }
    };
    // 곧게 가는 후보(가운데)를 먼저 매겨 바닥으로 삼는다. 같은 점수면 앞의 후보가 이긴다
    let mid = turns.len() / 2;
    let (mut best, mut best_score) = score_of((0.0, 1.0), f64::NEG_INFINITY);
    if best_score.is_nan() { best_score = f64::NEG_INFINITY; }
    let mut straight = best_score > f64::NEG_INFINITY;
    for (i, &turn) in turns.iter().enumerate() {
        if i == mid { continue; }
        let (dir, score) = score_of(turn, best_score);
        if score > best_score || (straight && i < mid && score == best_score) { best_score = score; best = dir; straight = false; }
    }
    best
}
/// 볼캐리어의 "어느 쪽으로 달릴지"를 바꿔 끼우는 자리 (N15): (볼캐리어, 수비수, 블로커, x_min, x_max) → 지금 방향에서 틀 각도(라디안, 오른쪽이 +). 0.1초마다 부른다.
pub type CarrierPolicy<'a> = &'a (dyn Fn(&Mover, &[RunDefender], &[Vec2], f64, f64) -> f64 + Sync);
pub fn turned(c: &Mover, turn: f64) -> Vec2 {
    let h = if hyp(c.vel.x, c.vel.y) > 0.5 { js::atan2(c.vel.x, c.vel.y) } else { 0.0 };
    v2(js::sin(h + turn), js::cos(h + turn))
}
/// 볼캐리어를 dt만큼 움직인다. drag는 접촉 중에 1보다 작다. dir를 주면 방향을 고르지 않고 그쪽으로 달린다. 경계가 없으면 ±INFINITY.
pub fn step_carrier(c: &mut Mover, defenders: &[RunDefender], rule: &RunRule, dt: f64, x_min: f64, x_max: f64, drag: f64, dir: Option<Vec2>, aim: Option<Vec2>, aim_side: f64) {
    let dir = dir.unwrap_or_else(|| choose_heading(c, defenders, rule, x_min, x_max, aim, aim_side));
    let sp = c.lim.v_max * rule.carrier_speed * drag;
    (c.pos, c.vel) = step_toward_velocity(c.pos, c.vel, v2(dir.x * sp, dir.y * sp), &c.lim, rule.carrier_accel, dt);
    let s = hyp(c.vel.x, c.vel.y);
    if drag < 1.0 && s > sp { c.vel = v2((c.vel.x * sp) / s, (c.vel.y * sp) / s); }
}

// ---- 수비수 ----
/// 수비수 한 명을 dt만큼 움직인다. 한 번 블로커와 붙으면 벗겨 내거나 블로커가 멀어질 때까지 붙어 있다. shed_pace: 벗기까지의 시간을 세는 빠르기 (보통 1). slow: 붙어 있지 않을 때 속도의 상한에 곱하는 값 (보통 1).
pub fn step_run_defender(d: &mut RunDefender, t: f64, carrier: &Mover, blockers: &[Vec2], rule: &RunRule, dt: f64, blocker_vel: Option<&[Vec2]>, shed_pace: f64, slow: f64) {
    let snap_y = *d.snap_y.get_or_insert(d.pos.y);
    let reach = d.reach.unwrap_or(rule.contact);
    // 붙는 거리 안에서 가장 가까운 블로커. 거리는 좌우와 앞뒤의 차이보다 작지 않으므로 그것이 이미 크면 재지 않는다
    let (mut near, mut nb) = (if d.engaged { 1.5 * reach } else { reach }, None);
    if !d.free { for (i, b) in blockers.iter().enumerate() { if (b.x - d.pos.x).abs() < near && (b.y - d.pos.y).abs() < near { let s = dist(*b, d.pos); if s < near { near = s; nb = Some(i); } } } }
    d.engaged = nb.is_some();
    if d.engaged {
        d.engaged_time += dt * shed_pace;
        if d.shed_after.is_some_and(|s| d.engaged_time >= s) { d.free = true; d.engaged = false; }
    }
    let by = |r: &ByClass, own: Option<f64>| { let x = r.of(d.cls); match d.box_weight { None => x, Some(w) => x + w * (own.unwrap_or(r.lb) - x) } };
    let pursuit = by(&rule.pursuit_speed, rule.box_back.and_then(|b| b.speed));
    if t < by(&rule.read_delay, rule.box_back.and_then(|b| b.read)) {
        (d.pos, d.vel) = step_toward_velocity(d.pos, d.vel, v2(d.drift, 0.0), &d.lim, 1.0, dt);
        d.why = Some(SlowBy::Read);
        return;
    }
    let gap = dist(d.pos, carrier.pos);
    let lead = js::min(1.5, gap / d.lim.v_max) * by(&rule.lead_gain, None);
    let mut aim = v2(carrier.pos.x + carrier.vel.x * lead, carrier.pos.y + carrier.vel.y * lead);
    let behind = carrier.pos.y < 0.0;
    if let Some(hold) = rule.front_hold && d.cls == DefClass::Front && behind { aim.y = js::max(aim.y, -hold); }
    // 라인배커가 버티는 깊이 (N38). 라인에 선 수비수와 라인의 끝은 뺀다
    let waits = d.cls == DefClass::Lb && snap_y > EDGE_SNAP_DEPTH && !d.edge && !d.engaged && behind;
    if let Some(depth) = d.lb_depth.or(rule.lb_hold) && waits { aim.y = js::max(aim.y, js::min(depth, snap_y)); }
    let (mut hold, mut follow) = (false, false);
    if rule.edge_contain.is_some() || rule.edge_standoff.is_some() {
        // 라인의 끝 (N24): 붙어 있지 않고, 볼캐리어가 라인 뒤에서 이 수비수 쪽으로 움직일 때
        let sg = js::sign(d.pos.x - carrier.pos.x);
        let is_edge = if rule.edge_one == Some(true) { d.edge } else { snap_y <= EDGE_SNAP_DEPTH };
        if is_edge && rule.edge_classes.as_ref().is_none_or(|c| c.contains(&d.cls)) && !d.engaged && behind && sg * carrier.vel.x > 0.0 && rule.edge_go.is_none_or(|go| t < go) {
            if let Some(e) = rule.edge_contain { aim.x = if sg > 0.0 { js::max(aim.x, carrier.pos.x + e) } else { js::min(aim.x, carrier.pos.x - e) }; }
            if let Some(e) = rule.edge_standoff {
                let (ux, uy) = (d.pos.x - carrier.pos.x, d.pos.y - carrier.pos.y);
                let g = js::or(hyp(ux, uy), 1e-9);
                let r = d.standoff.unwrap_or(e);
                if g <= r { if rule.edge_follow == Some(true) { follow = true; } else { hold = true; } } else { aim = v2(carrier.pos.x + (r * ux) / g, carrier.pos.y + (r * uy) / g); }
            }
        }
    }
    if let Some(r) = rule.lb_gap && waits && rule.lb_go.is_none_or(|go| t < go) {
        if gap <= r { hold = true; } else { aim = v2(carrier.pos.x + (r * (d.pos.x - carrier.pos.x)) / gap, carrier.pos.y + (r * (d.pos.y - carrier.pos.y)) / gap); }
    }
    let (dx, dy) = (aim.x - d.pos.x, aim.y - d.pos.y);
    let dd = js::or(hyp(dx, dy), 1e-9);
    let go_speed = rule.edge_speed.filter(|_| d.edge && rule.edge_go.is_some_and(|go| t >= go)); // N27 K2
    let cap = if d.engaged { js::min(rule.engaged_speed, d.lim.v_max) } else { d.lim.v_max * (if carrier.pos.y > 0.0 { js::max(rule.chase_speed, pursuit) } else { go_speed.unwrap_or(pursuit) }) * slow };
    let mut want = if follow { // N27 K1: 볼캐리어의 속도로 (상한은 같음)
        let cs = hyp(carrier.vel.x, carrier.vel.y);
        let fk = if cs > cap { cap / cs } else { 1.0 };
        v2(carrier.vel.x * fk, carrier.vel.y * fk)
    } else {
        let sp = if hold { 0.0 } else { js::min(cap, 4.0 * dd) };
        v2((dx / dd) * sp, (dy / dd) * sp)
    };
    if rule.chase_through == Some(true) && !d.engaged && !hold && !follow && 4.0 * dd < cap { // N28
        want = v2(4.0 * dx + carrier.vel.x, 4.0 * dy + carrier.vel.y);
        let w = hyp(want.x, want.y);
        if w > cap { want = v2((want.x * cap) / w, (want.y * cap) / w); }
    }
    (d.pos, d.vel) = step_toward_velocity(d.pos, d.vel, want, &d.lim, 1.0, dt);
    let s = hyp(d.vel.x, d.vel.y);
    d.why = Some(if d.engaged { SlowBy::Engaged } else if hold || follow { SlowBy::Hold } else if s < hyp(want.x, want.y) - 0.25 { SlowBy::Accel } else if 4.0 * dd < cap { if 4.0 * gap >= cap { SlowBy::Lead } else { SlowBy::Near } } else { SlowBy::Cap });
    if !d.engaged { return; }
    if s > cap { d.vel = v2((d.vel.x * cap) / s, (d.vel.y * cap) / s); }
    // 붙어 있는 수비수는 블로커가 가는 쪽으로 밀린다
    if let (Some(v), Some(i)) = (blocker_vel, nb) && rule.block_carry > 0.0 { d.pos = v2(d.pos.x + v[i].x * rule.block_carry * dt, d.pos.y + v[i].y * rule.block_carry * dt); }
}

// ---- 블로커 ----
/// 블로커 한 명을 dt만큼 움직인다: 맡은 수비수와 볼캐리어 사이, 수비수 앞 standoff 지점으로. 보통 standoff는 rule.standoff, gain은 rule.block_gain.
pub fn step_run_blocker(b: &mut Mover, target: Vec2, carrier: Vec2, dt: f64, standoff: f64, gain: f64) {
    let (ux, uy) = (carrier.x - target.x, carrier.y - target.y);
    let u = js::or(hyp(ux, uy), 1e-9);
    let spot = v2(target.x + (ux / u) * standoff, target.y + (uy / u) * standoff);
    drive(b, v2(gain * (spot.x - b.pos.x), gain * (spot.y - b.pos.y)), b.lim.v_max, dt);
}
/// 원하는 속도를 cap에서 자르고 한 걸음.
#[inline]
fn drive(b: &mut Mover, want: Vec2, cap: f64, dt: f64) { drive_scaled(b, want, cap, dt, 1.0); }
/// accel: 가속 한계에 곱하는 값.
fn drive_scaled(b: &mut Mover, mut want: Vec2, cap: f64, dt: f64, accel: f64) {
    let w = hyp(want.x, want.y);
    if w > cap { want = v2((want.x * cap) / w, (want.y * cap) / w); }
    (b.pos, b.vel) = step_toward_velocity(b.pos, b.vel, want, &b.lim, accel, dt);
}
/// 블로커마다 맡을 수비수를 정한다: 가까운 짝부터 하나씩, 남는 블로커는 가장 가까운 수비수를 같이 막는다. max_reach(보통 12)보다 멀면 맡지 않는다.
pub fn assign_run_blocks(blockers: &[Vec2], defenders: &[Vec2], max_reach: f64) -> Vec<Option<usize>> {
    let mut pairs = pairs_of(0..blockers.len(), |i| blockers[i], defenders.iter().copied(), max_reach, |_, _| true);
    pairs.sort_by(|a, b| js::cmp(a.2, b.2));
    let (mut out, mut taken) = (vec![None; blockers.len()], vec![false; defenders.len()]);
    for &(i, j, _) in &pairs { if out[i].is_none() && !taken[j] { out[i] = Some(j); taken[j] = true; } }
    for &(i, j, _) in &pairs { if out[i].is_none() { out[i] = Some(j); } }
    out
}
fn pairs_of(is: impl Iterator<Item = usize>, b: impl Fn(usize) -> Vec2, ds: impl Iterator<Item = Vec2> + Clone, max_reach: f64, ok: impl Fn(usize, usize) -> bool) -> Vec<(usize, usize, f64)> {
    let mut out = vec![];
    for i in is { for (j, d) in ds.clone().enumerate() { let s = dist(b(i), d); if s <= max_reach && ok(i, j) { out.push((i, j, s)); } } }
    out
}

// ---- 스킴 블로킹 ----
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scheme { Man, Zone, Gap }
/// 함께 푸는 배정에서 쓰는 종류의 이름.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BlockKind { Man, Zone, Gap, Pull, Pull2, Lead }
/// dir: 플레이 방향(오른쪽 +1). slot: 0 백사이드 태클 … 4 플레이사이드 태클. no_front: 수비 라인은 맡지 않는다. kind: 종류의 이름 (없으면 pull, 아니면 scheme). aim_x: 리드가 들어갈 구멍의 x.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BlockRole { pub scheme: Scheme, pub dir: f64, pub wide: bool, pub slot: Option<u8>, pub pull: bool, pub no_front: bool, pub kind: Option<BlockKind>, pub aim_x: Option<f64> }
pub const MAN_ROLE: BlockRole = BlockRole { scheme: Scheme::Man, dir: 1.0, wide: false, slot: None, pull: false, no_front: false, kind: None, aim_x: None };
impl Default for BlockRole { fn default() -> Self { MAN_ROLE } }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ZoneFlow { pub narrow: f64, pub wide: f64 }
/// 넓은 존의 첫걸음 (N59의 R, N60의 A): 스냅 뒤 until초까지 좌우로는 맡은 수비수를 보지 않고 speed(yd/s)로 옆으로 간다. 앞뒤는 그대로.
/// accel은 그동안 가속 한계에 곱하는 값, delay는 떠날 때까지 서 있는 시간(초). 없으면 1과 0.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reach {
    pub until: f64, pub speed: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub accel: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub delay: Option<f64>,
    /// N61: 앞의 수비수(GUARD_SIDE)보다 플레이 쪽으로 이만큼까지만 간다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub past: Option<f64>,
}
pub const NO_REACH: Reach = Reach { until: 0.0, speed: 0.0, accel: None, delay: None, past: None };
/// N61: 스냅 때 플레이 쪽으로 이 안, line_depth 안에 선 가장 가까운 수비수가 라인맨의 "앞의 수비수".
pub const GUARD_SIDE: [f64; 2] = [-0.3, 1.0];
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KickHelp { Inside, Idle }
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemeRule {
    /// 존: 흐르는 속도, 흐르기 시작할 때, 자기 길의 무게, 오르는 속도, 백사이드와 플레이 쪽의 자기 몫(야드)
    pub zone_flow: ZoneFlow, pub zone_step: f64, pub zone_track: f64, pub zone_climb: f64, pub zone_back: f64, pub zone_front: f64,
    /// 1단계로 보는 깊이. 갭: 내려 막는 폭. 풀: 깊이, 지나갈 거리, 속도, 만나는 거리. 백사이드 태클이 닫는 속도
    pub line_depth: f64, pub down_win: f64, pub pull_depth: f64, pub pull_past: f64, pub pull_speed: f64, pub pull_meet: f64, pub hinge_flow: f64,
    /// N35: 풀러가 끝의 수비수를 잡아 두는 폭, 빈 라인맨의 도움, 두 번째 풀러는 센터를 지나서부터 만난다
    #[serde(default, skip_serializing_if = "Option::is_none")] pub kick: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub kick_help: Option<KickHelp>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pull2_past: Option<bool>,
    /// N14b: 모든 종류가 한 배정 문제를 함께 푼다 (assign_shared)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub shared: Option<bool>,
    /// 넓은 존만 따로 두는 zone_track (N59의 W)과 첫걸음 (N59의 R, N60의 A). 없으면 끔
    #[serde(default, skip_serializing_if = "Option::is_none")] pub zone_track_wide: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub reach: Option<Reach>,
    /// 떨어져 선 리시버가 맡은 사람이 박스에 섰으면 놓고 올라간다 (N65의 W2. WR_CLIMB). 뜻은 docs/run_scheme.md 2절. 사람이 정하고 N78에서 켬. 없으면 끔 (--no-wr-release)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub wr_climb: Option<[f64; 2]>,
    /// N78: wr_climb과 함께, 놓은 그 한 사람만 다시 막지 않고, 박스는 라인의 양 끝에서 잰다 (BOX_BACK의 무게가 0.5 이상)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub wr_one: Option<bool>,
}
pub const DEFAULT_SCHEME_RULE: SchemeRule = SchemeRule {
    zone_flow: ZoneFlow { narrow: 2.0, wide: 4.0 }, zone_step: 0.0, zone_track: 0.3, zone_climb: 1.5, zone_back: 0.0, zone_front: 2.0, line_depth: 3.0,
    down_win: 0.5, pull_depth: 0.25, pull_past: 5.0, pull_speed: 0.5, pull_meet: 2.5, hinge_flow: 0.5, kick: None, kick_help: None, pull2_past: None, shared: None, zone_track_wide: None, reach: None, wr_climb: Some(WR_CLIMB), wr_one: Some(true),
};
impl Default for SchemeRule { fn default() -> Self { DEFAULT_SCHEME_RULE } }
/// 두 번째 풀러와 리드의 상수 (N14b. 손으로 정한 값).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KindConst { pub pull2_inside: f64, pub pull2_delay: f64, pub lead_depth: f64, pub lead_meet: f64, pub lead_side: f64 }
pub const KIND_CONST: KindConst = KindConst { pull2_inside: 2.5, pull2_delay: 0.3, lead_depth: 1.0, lead_meet: 2.5, lead_side: 4.0 };
/// target: 막고 있는 수비수. reserved: 풀러나 리드가 가서 만날 수비수. pull_to: 올라갈 자리의 x. guard: 첫걸음에 지나치지 않을 앞의 수비수 (N61), guard_x: 그 수비수의 바로 앞의 x (속도를 잰다).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BlockState { pub role: BlockRole, pub home: Vec2, pub target: Option<usize>, pub pull_to: Option<f64>, pub arrived: bool, pub reserved: Option<usize>, pub meet_from: Option<f64>, pub touched: bool, pub guard: Option<usize>, pub guard_x: Option<f64>,
    /// climb: 맡은 사람을 놓고 올라가는 속도 (W2). boxed: 그때 박스에 섰던 수비수들(비트). 만나도 막지 않는다
    pub climb: Option<f64>, pub boxed: u32 }
impl BlockState { pub fn new(role: BlockRole, home: Vec2, target: Option<usize>) -> Self { BlockState { role, home, target, pull_to: None, arrived: false, reserved: None, meet_from: None, touched: false, guard: None, guard_x: None, climb: None, boxed: 0 } } }
/// 수비수 q를 i가 아닌 다른 블로커가 맡았는가 (또는 맡기로 했는가).
#[inline]
pub fn claimed_by(plan: &[BlockState], i: usize, q: usize) -> bool { plan.iter().enumerate().any(|(m, s)| m != i && (s.target == Some(q) || s.reserved == Some(q))) }

/// 블로커마다 맡을 수비수를 정한다. 스킴이 있는 라인맨이 먼저 규칙대로 고르고, 나머지(man)는 남은 수비수 중 가까운 짝부터 맺는다. max_reach는 보통 12. leave: 아무도 맡지 않을 수비수.
pub fn assign_scheme_blocks(blockers: &[(Vec2, BlockRole)], defenders: &[(Vec2, DefClass)], sr: &SchemeRule, max_reach: f64, leave: Option<usize>) -> Vec<BlockState> {
    let mut st = assign_blocks(blockers, defenders, sr, max_reach, leave);
    if let Some(w) = sr.wr_climb { release_box(&mut st, defenders, w, sr.wr_one == Some(true)); }
    if sr.reach.is_some_and(|q| q.past.is_some()) { for (s, (b, r)) in st.iter_mut().zip(blockers) { if r.scheme == Scheme::Zone && r.wide { s.guard = guard_of(*b, r.dir, defenders.iter().map(|d| d.0), sr.line_depth); } } }
    st
}
/// W2: 떨어져 선 리시버(맨 블록, 수비 라인을 맡지 않음, 라인의 무리 밖)가 맡은 사람이 width보다 안쪽의 박스에 섰으면 놓는다. 다른 사람의 배정은 그대로.
/// one(N78): 놓은 그 한 사람만 다시 막지 않는다. 박스는 라인의 양 끝에서 4야드, 깊이 7야드 안 (라인의 반대쪽 너머는 박스가 아니다).
fn release_box(st: &mut [BlockState], defenders: &[(Vec2, DefClass)], [width, speed]: [f64; 2], one: bool) {
    let Some([lo, hi]) = line_span(&st.iter().map(|s| s.home).collect::<Vec<_>>()) else { return };
    for s in st.iter_mut().filter(|s| s.role.no_front && s.role.scheme == Scheme::Man && s.role.kind.is_none() && (s.home.x < lo || s.home.x > hi)) {
        let (inside, edge) = if s.home.x < lo { (1.0, lo) } else { (-1.0, hi) };
        let Some(j) = s.target else { continue };
        let boxed = |d: Vec2| if one { box_weight(d, Some([lo, hi]), &BOX_BACK) >= 0.5 } else { in_box(d, inside, edge) };
        if !boxed(defenders[j].0) || (defenders[j].0.x - s.home.x) * inside <= width { continue; }
        (s.target, s.climb) = (None, Some(speed));
        s.boxed = if one { 1 << j } else { defenders.iter().enumerate().filter(|(_, d)| boxed(d.0)).fold(0, |b, (q, _)| b | 1 << q) };
    }
}
/// 라인맨 b의 앞의 수비수 (N61): GUARD_SIDE와 depth 안에서 좌우로 가장 가까운 수비수. 같으면 앞의 번호.
pub fn guard_of(b: Vec2, dir: f64, defenders: impl Iterator<Item = Vec2>, depth: f64) -> Option<usize> {
    let (mut best, mut bd) = (None, f64::INFINITY);
    for (j, d) in defenders.enumerate() { let o = (d.x - b.x) * dir; if o >= GUARD_SIDE[0] && o <= GUARD_SIDE[1] && d.y - b.y <= depth && o.abs() < bd { bd = o.abs(); best = Some(j); } }
    best
}
fn assign_blocks(blockers: &[(Vec2, BlockRole)], defenders: &[(Vec2, DefClass)], sr: &SchemeRule, max_reach: f64, leave: Option<usize>) -> Vec<BlockState> {
    if sr.shared == Some(true) { return assign_shared(blockers, defenders, sr, max_reach, leave); }
    let mut st: Vec<BlockState> = blockers.iter().map(|b| BlockState::new(b.1, b.0, None)).collect();
    let mut taken = vec![false; defenders.len()];
    if let Some(l) = leave && l < taken.len() { taken[l] = true; }
    // 아직 아무도 맡지 않은 수비수 가운데 ok(플레이 쪽으로의 거리, 깊이)인 가장 가까운 수비수를 맡는다
    let pick = |st: &mut [BlockState], taken: &mut [bool], i: usize, ok: &dyn Fn(f64, f64) -> bool| {
        let (b, r) = blockers[i];
        let (mut best, mut bd) = (None, f64::INFINITY);
        for (j, &(d, _)) in defenders.iter().enumerate() { if taken[j] { continue; } let s = dist(d, b); if ok((d.x - b.x) * r.dir, d.y - b.y) && s < bd { bd = s; best = Some(j); } }
        if let Some(j) = best { st[i].target = best; taken[j] = true; }
        best.is_some()
    };
    let slot = |i: usize| blockers[i].1.slot.unwrap_or(0);
    let mut line: Vec<usize> = (0..blockers.len()).filter(|&i| blockers[i].1.scheme != Scheme::Man).collect();
    line.sort_by_key(|&i| std::cmp::Reverse(slot(i))); // 플레이 쪽부터
    // 풀하지 않는 라인맨 가운데 맨 끝
    let outer = |dir: f64| js::max_of(line.iter().filter(|&&m| !blockers[m].1.pull).map(|&m| blockers[m].0.x * dir));
    let first = sr.kick.and_then(|_| line.iter().copied().find(|&i| blockers[i].1.pull && blockers[i].1.kind != Some(BlockKind::Pull2)));
    if let (Some(f), Some(kick)) = (first, sr.kick) { // 킥아웃할 끝의 수비수는 풀러의 몫 (N35)
        let dir = blockers[f].1.dir;
        let [left, right] = line_edges(&blockers.iter().map(|b| b.0).collect::<Vec<_>>(), &defenders.iter().map(|d| d.0).collect::<Vec<_>>());
        let e = if dir > 0.0 { right } else { left };
        if let Some(j) = e && e != leave && defenders[j].0.x * dir >= outer(dir) - kick { st[f].reserved = e; taken[j] = true; }
    }
    for &i in &line {
        let (b, r) = blockers[i];
        if r.pull { // 플레이 쪽 맨 끝의 라인맨을 지나서 올라간다
            let edge = js::max(outer(r.dir), b.x * r.dir);
            let second = r.kind == Some(BlockKind::Pull2);
            st[i].pull_to = Some((edge + sr.pull_past - if second { KIND_CONST.pull2_inside } else { 0.0 }) * r.dir);
            if sr.pull2_past == Some(true) && second { st[i].meet_from = Some(blockers[line.iter().copied().find(|&m| blockers[m].1.slot == Some(2)).unwrap_or(i)].0.x); }
        } else if r.scheme == Scheme::Zone {
            pick(&mut st, &mut taken, i, &|o, depth| o >= -sr.zone_back && o <= sr.zone_front && depth <= sr.line_depth);
        } else if r.slot == Some(0) { // 백사이드 태클: 자기 앞과 양옆
            pick(&mut st, &mut taken, i, &|o, depth| (-2.5..=2.5).contains(&o) && depth <= sr.line_depth);
        } else {
            let help = first.filter(|_| sr.kick_help.is_some() && slot(i) >= 3);
            let far = if help.is_some() && sr.kick_help == Some(KickHelp::Inside) { 0.5 } else { 2.0 };
            if pick(&mut st, &mut taken, i, &|o, depth| o >= -sr.down_win && o <= 0.5 && depth <= sr.line_depth) || pick(&mut st, &mut taken, i, &|o, depth| o >= -sr.down_win - 1.0 && o <= far && depth <= 7.0) { continue; }
            let Some(f) = help else { continue };
            let mut bd = f64::INFINITY; // 안쪽을 함께 막는다
            for (j, &(d, _)) in defenders.iter().enumerate() { let s = dist(d, b); if Some(j) != st[f].reserved && Some(j) != leave && d.y <= sr.line_depth && (d.x - b.x) * r.dir <= 0.5 && s < bd { bd = s; st[i].target = Some(j); } }
        }
    }
    // 앞이 빈 존 라인맨은 2단계에서 가장 가까운 수비수
    for &i in &line { if st[i].target.is_none() && blockers[i].1.scheme == Scheme::Zone { pick(&mut st, &mut taken, i, &|o, depth| o >= -1.0 && o <= sr.zone_front + 1.5 && depth <= 7.0); } }
    // 리드는 구멍으로 가서 만난다. 맡을 라인배커를 먼저 잡아 둔다
    for (i, (b, r)) in blockers.iter().enumerate() {
        if r.kind != Some(BlockKind::Lead) { continue; }
        let hx = r.aim_x.unwrap_or(b.x);
        st[i].pull_to = Some(hx);
        let mut bd = f64::INFINITY;
        for (j, &(d, cls)) in defenders.iter().enumerate() { let s = dist(d, v2(hx, KIND_CONST.lead_depth)); if !taken[j] && cls == DefClass::Lb && (d.x - hx).abs() <= KIND_CONST.lead_side && s < bd { bd = s; st[i].reserved = Some(j); } }
        if let Some(j) = st[i].reserved { taken[j] = true; }
    }
    let kicked = first.and_then(|f| st[f].reserved);
    let rest = (0..blockers.len()).filter(|&i| blockers[i].1.scheme == Scheme::Man && blockers[i].1.kind != Some(BlockKind::Lead));
    let mut pairs = pairs_of(rest, |i| blockers[i].0, defenders.iter().map(|d| d.0), max_reach, |i, j| Some(j) != leave && !(blockers[i].1.no_front && defenders[j].1 == DefClass::Front) && Some(j) != kicked);
    pairs.sort_by(|a, b| js::cmp(a.2, b.2));
    for &(i, j, _) in &pairs { if st[i].target.is_none() && !taken[j] { st[i].target = Some(j); taken[j] = true; } }
    for &(i, j, _) in &pairs { if st[i].target.is_none() { st[i].target = Some(j); } }
    st
}

// ---- 함께 푸는 배정 (N14b의 구조 S1) ----
/// 박스(라인의 양 끝에서 box_pad 바깥까지)에서 아무도 맡지 않은 수비수의 벌점.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shared { pub first_level: f64, pub second_level: f64, pub box_pad: f64, pub second_depth: f64 }
pub const DEFAULT_SHARED: Shared = Shared { first_level: 10.0, second_level: 10.0, box_pad: 4.0, second_depth: 7.0 };
static SHARED: RwLock<Shared> = RwLock::new(DEFAULT_SHARED);
/// 지금 쓰는 벌점 상수.
pub fn shared() -> Shared { *SHARED.read().unwrap() }
/// 벌점 상수를 바꾼다 (cells.ts의 --shared-constants). 엔진을 돌리기 전에 한 번 부른다.
pub fn set_shared(s: Shared) { *SHARED.write().unwrap() = s; }
pub fn kind_of(r: &BlockRole) -> BlockKind { r.kind.unwrap_or(if r.pull { BlockKind::Pull } else { match r.scheme { Scheme::Man => BlockKind::Man, Scheme::Zone => BlockKind::Zone, Scheme::Gap => BlockKind::Gap } }) }
impl BlockKind {
    /// 맡은 수비수를 스냅 때부터 쫓지 않고 가서 만난다.
    pub fn later(self) -> bool { matches!(self, BlockKind::Pull | BlockKind::Pull2 | BlockKind::Lead) }
    /// 이 블로커가 이 수비수를 맡기 어려운 정도(야드). 맡을 수 없으면 INFINITY.
    pub fn cost(self, (b, r): &(Vec2, BlockRole), &(d, cls): &(Vec2, DefClass), sr: &SchemeRule, max_reach: f64, sh: &Shared) -> f64 {
        let (o, depth) = ((d.x - b.x) * r.dir, d.y - b.y);
        let (ok, c) = match self {
            BlockKind::Man => { let s = dist(d, *b); (s <= max_reach && !(r.no_front && cls == DefClass::Front), s) }
            BlockKind::Zone => ((depth <= sr.line_depth && o >= -sr.zone_back && o <= sr.zone_front) || (depth <= sh.second_depth && o >= -1.0 && o <= sr.zone_front + 1.5), dist(d, *b)),
            BlockKind::Gap if r.slot == Some(0) => (depth <= sr.line_depth && o.abs() <= 2.5, dist(d, *b)),
            BlockKind::Gap => ((depth <= sr.line_depth && o >= -sr.down_win && o <= 0.5) || (depth <= sh.second_depth && o >= -sr.down_win - 1.0 && o <= 2.0), dist(d, *b)),
            BlockKind::Pull => (o > 1.0 && depth > -3.0 && depth <= sh.second_depth, o - 1.0 + depth.abs()),
            BlockKind::Pull2 => (o > 1.0 && d.y > sr.line_depth - 1.5 && d.y <= sh.second_depth, o - 1.0 + depth.abs()),
            BlockKind::Lead => { let hx = r.aim_x.unwrap_or(b.x); (cls == DefClass::Lb && (d.x - hx).abs() <= KIND_CONST.lead_side && d.y <= sh.second_depth, dist(d, v2(hx, KIND_CONST.lead_depth))) }
        };
        if ok { c } else { f64::INFINITY }
    }
    /// 가서 올라갈 자리의 x.
    fn spot(self, (b, r): &(Vec2, BlockRole), all: &[(Vec2, BlockRole)], sr: &SchemeRule) -> Option<f64> {
        let pull = |inside: f64| (js::max(js::max_of(all.iter().filter(|m| m.1.scheme != Scheme::Man && !m.1.pull).map(|m| m.0.x * r.dir)), b.x * r.dir) + sr.pull_past - inside) * r.dir;
        match self { BlockKind::Pull => Some(pull(0.0)), BlockKind::Pull2 => Some(pull(KIND_CONST.pull2_inside)), BlockKind::Lead => Some(r.aim_x.unwrap_or(b.x)), _ => None }
    }
}
/// 박스의 좌우 끝: 이어진 공격 라인(box_line)에서 box_pad 바깥까지.
fn box_of(blockers: &[(Vec2, BlockRole)], pad: f64) -> [f64; 2] { let [a, b] = box_line(&blockers.iter().map(|b| b.0).collect::<Vec<_>>()); [a - pad, b + pad] }
/// 스크리미지 라인에 선 블로커 중 2.5야드 안으로 이어진 가장 큰 무리의 좌우 끝. 없으면 [INFINITY, -INFINITY].
fn box_line(blockers: &[Vec2]) -> [f64; 2] {
    let mut xs: Vec<f64> = blockers.iter().filter(|b| b.y.abs() <= 1.5).map(|b| b.x).collect();
    xs.sort_by(|a, b| js::cmp(*a, *b));
    let mut best: &[f64] = &[];
    for run in xs.chunk_by(|a, b| b - a <= 2.5) { if run.len() > best.len() { best = run; } }
    if best.is_empty() { [f64::INFINITY, f64::NEG_INFINITY] } else { [best[0], best[best.len() - 1]] }
}
/// 짝의 어려운 정도의 합 + 아무도 맡지 않은 수비수의 벌점의 합이 가장 작은 배정.
pub fn assign_shared(blockers: &[(Vec2, BlockRole)], defenders: &[(Vec2, DefClass)], sr: &SchemeRule, max_reach: f64, leave: Option<usize>) -> Vec<BlockState> {
    let sh = shared();
    let mut st: Vec<BlockState> = blockers.iter().map(|b| BlockState::new(b.1, b.0, None)).collect();
    let (nd, full) = (defenders.len(), 1usize << defenders.len());
    let [x0, x1] = box_of(blockers, sh.box_pad);
    let kinds: Vec<BlockKind> = blockers.iter().map(|b| kind_of(&b.1)).collect();
    let pen: Vec<f64> = defenders.iter().enumerate().map(|(j, &(d, _))| if Some(j) == leave || d.x < x0 || d.x > x1 { 0.0 } else if d.y <= sr.line_depth { sh.first_level } else if d.y <= sh.second_depth { sh.second_level } else { 0.0 }).collect();
    let cost: Vec<Vec<f64>> = blockers.iter().zip(&kinds).map(|(b, k)| defenders.iter().enumerate().map(|(j, d)| if Some(j) == leave { f64::INFINITY } else { k.cost(b, d, sr, max_reach, &sh) }).collect()).collect();
    // 블로커를 차례로 놓으며 "이미 맡긴 수비수의 집합"마다 가장 작은 합을 든다. choice[i][mask]: 블로커 i가 고른 수비수(NOBODY는 아무도)
    const NOBODY: u8 = u8::MAX;
    let mut f = vec![f64::INFINITY; full];
    f[0] = 0.0;
    let mut choice = vec![vec![NOBODY; full]; blockers.len()];
    for (ch, cost) in choice.iter_mut().zip(&cost) {
        let mut g = vec![f64::INFINITY; full];
        for m in 0..full {
            let v = f[m];
            if v == f64::INFINITY { continue; }
            if v < g[m] { g[m] = v; ch[m] = NOBODY; }
            for (j, &c) in cost.iter().enumerate() {
                if m & (1 << j) != 0 || c == f64::INFINITY { continue; }
                let m2 = m | (1 << j);
                if v + c < g[m2] { g[m2] = v + c; ch[m2] = j as u8; }
            }
        }
        f = g;
    }
    let (mut mask, mut best) = (0, f64::INFINITY);
    for m in 0..full {
        if f[m] == f64::INFINITY { continue; }
        let v = (0..nd).filter(|j| m & (1 << j) == 0).fold(f[m], |v, j| v + pen[j]);
        if v < best - 1e-12 { best = v; mask = m; }
    }
    for i in (0..blockers.len()).rev() {
        let j = choice[i][mask];
        if j == NOBODY { continue; }
        *if kinds[i].later() { &mut st[i].reserved } else { &mut st[i].target } = Some(j as usize);
        mask &= !(1 << j);
    }
    for (i, b) in blockers.iter().enumerate() {
        if let Some(x) = kinds[i].spot(b, blockers, sr) { st[i].pull_to = Some(x); }
        if kinds[i] == BlockKind::Man && st[i].target.is_none() { let mut bd = f64::INFINITY; for (j, &c) in cost[i].iter().enumerate() { if c < bd { bd = c; st[i].target = Some(j); } } } // 가장 가까운 수비수를 같이 막는다
    }
    st
}

/// spot으로 간다. cap은 최고 속도에 곱하는 값, lead는 spot이 움직이는 속도.
fn move_to(b: &mut Mover, spot: Vec2, gain: f64, dt: f64, cap: f64, lead: Vec2) { drive(b, v2(lead.x + gain * (spot.x - b.pos.x), lead.y + gain * (spot.y - b.pos.y)), b.lim.v_max * cap, dt); }

/// 스킴이 있는 블로커 한 명을 dt만큼 움직인다. defenders는 지금 위치, claimed는 다른 블로커가 맡은 수비수.
pub fn step_scheme_blocker(b: &mut Mover, st: &mut BlockState, t: f64, defenders: &[Vec2], claimed: impl Fn(usize) -> bool, carrier: Vec2, rule: &RunRule, sr: &SchemeRule, dt: f64) {
    const STILL: Vec2 = v2(0.0, 0.0);
    let (r, skip) = (st.role, st.boxed);
    let lead = r.kind == Some(BlockKind::Lead);
    let standoff = if r.pull || lead { rule.pull_standoff.unwrap_or(rule.standoff) } else { rule.standoff }; // N51
    let first = r.pull && r.kind != Some(BlockKind::Pull2);
    // 맡은 수비수에게 다가간다. 첫 풀러는 닿을 때까지 pull_gain (N52)
    let close = |b: &mut Mover, st: &mut BlockState, d: Vec2| {
        if first && rule.pull_gain.is_some() && dist(d, b.pos) < rule.contact { st.touched = true; }
        step_run_blocker(b, d, carrier, dt, standoff, rule.pull_gain.filter(|_| first && !st.touched).unwrap_or(rule.block_gain));
    };
    let nearest_free = |b: Vec2, reach: f64, ok: &dyn Fn(f64, f64) -> bool| {
        let (mut best, mut bd) = (None, reach);
        for (j, d) in defenders.iter().enumerate() { let s = dist(*d, b); if s < bd && ok((d.x - b.x) * r.dir, d.y - b.y) && skip >> j & 1 == 0 && !claimed(j) { bd = s; best = Some(j); } }
        best
    };
    let within = |b: Vec2, j: usize, reach: f64| (dist(defenders[j], b) < reach).then_some(j);
    if lead && st.target.is_none() { // 리드: 구멍으로 먼저 들어가, 올라오는 수비수를 만나면 막는다
        let hole = v2(st.pull_to.unwrap_or(f64::NAN), KIND_CONST.lead_depth);
        let mut meet = match st.reserved { Some(j) => within(b.pos, j, KIND_CONST.lead_meet), None => nearest_free(b.pos, KIND_CONST.lead_meet, &|_, depth| depth > -0.5) };
        if meet.is_none() {
            if b.pos.y >= hole.y - 0.3 { st.arrived = true; }
            if st.arrived { meet = st.reserved.or_else(|| nearest_free(b.pos, 8.0, &|_, depth| depth > -1.0)); }
        }
        if let Some(j) = meet { st.target = meet; step_run_blocker(b, defenders[j], carrier, dt, standoff, rule.block_gain); }
        else if st.arrived { move_to(b, v2(b.pos.x, b.pos.y + 2.0), rule.block_gain, dt, 1.0, STILL); }
        else { move_to(b, hole, 4.0, dt, 1.0, STILL); }
        return;
    }
    let tgt = st.target.map(|j| defenders[j]);
    if let (None, Some(up)) = (tgt, st.climb) { // W2: 박스의 사람을 놓은 리시버. 곧게 올라가며 앞에서 만나는, 아무도 맡지 않은 수비수를 막는다
        st.target = nearest_free(b.pos, sr.pull_meet, &|_, depth| depth > -0.5);
        if let Some(j) = st.target { close(b, st, defenders[j]); } else { move_to(b, v2(st.home.x, st.home.y + up * t), rule.block_gain, dt, 1.0, v2(0.0, up)); }
        return;
    }
    if r.scheme == Scheme::Man || (tgt.is_some() && r.scheme != Scheme::Zone) { if let Some(d) = tgt { close(b, st, d); } return; }
    if r.pull { // 아직 아무도 만나지 못한 풀러
        if r.kind == Some(BlockKind::Pull2) && t < KIND_CONST.pull2_delay { return; }
        let goal = v2(st.pull_to.unwrap_or(f64::NAN), st.home.y - sr.pull_depth);
        let meet_at = if first { rule.pull_meet.unwrap_or(sr.pull_meet) } else { sr.pull_meet }; // N52
        let mut meet = None;
        if (b.pos.x - st.home.x) * r.dir > 1.0 && st.meet_from.is_none_or(|x| (b.pos.x - x) * r.dir > 0.0) { // 뒤로 뚫고 들어온 수비수도 만나면 막는다
            meet = match st.reserved { Some(j) => within(b.pos, j, meet_at), None => nearest_free(b.pos, meet_at, &|o, depth| o > -0.5 && depth > -3.0) };
        }
        if meet.is_none() {
            if (b.pos.x - goal.x) * r.dir >= -0.3 { st.arrived = true; }
            if st.arrived { meet = st.reserved.or_else(|| nearest_free(b.pos, 8.0, &|_, depth| depth > -3.0)); } // 올라가며 가장 가까운, 아무도 맡지 않은 수비수를 찾는다
        }
        if let Some(j) = meet { st.target = meet; close(b, st, defenders[j]); }
        else if st.arrived { move_to(b, v2(b.pos.x, b.pos.y + 2.0), rule.block_gain, dt, sr.pull_speed, STILL); }
        else { move_to(b, goal, 4.0, dt, sr.pull_speed, STILL); }
        return;
    }
    if r.scheme == Scheme::Zone {
        let along = r.dir * if r.wide { sr.zone_flow.wide } else { sr.zone_flow.narrow };
        let flow = if t > sr.zone_step { along } else { 0.0 };
        let xf = st.home.x + along * js::max(0.0, t - sr.zone_step);
        let show = |b: &Mover| if t > sr.zone_step { nearest_free(b.pos, 3.5, &|o, depth| (-1.0..=3.0).contains(&o) && (-0.5..=3.0).contains(&depth)) } else { None };
        if let Some(reach) = sr.reach.filter(|q| r.wide && t <= q.until) { // 첫걸음 (N59): 좌우는 옆으로 흐르는 길, 앞뒤는 아래의 규칙과 같음
            let delay = reach.delay.unwrap_or(0.0);
            if t <= delay { return; }
            if tgt.is_none() && let Some(j) = show(b) { st.target = Some(j); }
            let (y, vy) = match st.target.map(|j| defenders[j]) {
                Some(g) => (g.y + ((carrier.y - g.y) / js::or(hyp(carrier.x - g.x, carrier.y - g.y), 1e-9)) * rule.standoff, 0.0),
                None => (st.home.y + sr.zone_climb * t, sr.zone_climb),
            };
            let (mut x, mut vx) = (st.home.x + r.dir * reach.speed * (t - delay), r.dir * reach.speed);
            if let (Some(past), Some(j)) = (reach.past, st.guard) { // N61: 앞의 수비수보다 past 넘게 나가지 않는다
                let (g, before) = (defenders[j].x, st.guard_x.replace(defenders[j].x));
                let most = g + r.dir * past;
                if (x - most) * r.dir > 0.0 { (x, vx) = (most, before.map_or(0.0, |q| (g - q) / dt)); } // 목표는 그 수비수와 함께 움직인다
            }
            drive_scaled(b, v2(vx + rule.block_gain * (x - b.pos.x), vy + rule.block_gain * (y - b.pos.y)), b.lim.v_max, dt, reach.accel.unwrap_or(1.0));
            return;
        }
        let track = if r.wide { sr.zone_track_wide.unwrap_or(sr.zone_track) } else { sr.zone_track };
        if let Some(d) = tgt {
            let (ux, uy) = (carrier.x - d.x, carrier.y - d.y);
            let u = js::or(hyp(ux, uy), 1e-9);
            move_to(b, v2((1.0 - track) * (d.x + (ux / u) * rule.standoff) + track * xf, d.y + (uy / u) * rule.standoff), rule.block_gain, dt, 1.0, v2(track * flow, 0.0));
            return;
        }
        if let Some(j) = show(b) { st.target = Some(j); step_run_blocker(b, defenders[j], carrier, dt, standoff, rule.block_gain); return; }
        move_to(b, v2(xf, st.home.y + sr.zone_climb * t), rule.block_gain, dt, 1.0, v2(flow, sr.zone_climb));
        return;
    }
    // 갭에서 맡을 수비수가 없는 라인맨(주로 백사이드 태클): 플레이 쪽으로 닫는다
    move_to(b, v2(st.home.x + r.dir * sr.hinge_flow * t, st.home.y + 0.3 * t), rule.block_gain, dt, 1.0, STILL);
}

// ---- 스냅부터 태클까지 ----
/// role이 없으면 man (가장 가까운 수비수).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RunBlockerIn { pub pos: Vec2, pub lim: MotionLimits, pub role: Option<BlockRole> }
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RunDefenderIn { pub pos: Vec2, pub lim: MotionLimits, pub cls: DefClass }
/// 진단용 (N31): 스냅 때의 결정을 정하는 자리.
#[derive(Clone, Debug, PartialEq)]
pub struct PlanFrom { pub blockers: Vec<Vec2>, pub defenders: Vec<Vec2> }
#[derive(Clone)]
pub struct RunInput<'a> {
    /// 핸드오프까지 볼캐리어가 갈 길 (0.1초 간격, 첫 점이 스냅). 마지막 점 뒤부터 스스로 진로를 고른다
    pub carrier_script: Vec<Vec2>,
    pub carrier_lim: MotionLimits,
    pub blockers: Vec<RunBlockerIn>,
    pub defenders: Vec<RunDefenderIn>,
    pub x_min: Option<f64>, pub x_max: Option<f64>, pub goal_y: Option<f64>,
    pub scheme_rule: Option<SchemeRule>,
    /// 작전의 겨냥점 (스크리미지 라인 기준 좌표, N22). 실제 스냅을 돌리는 길은 주지 않는다
    pub aim: Option<Vec2>,
    /// N56: 구멍을 고를 때 작전에서 읽는 것
    pub lane: Option<LanePlay>,
    pub carrier_policy: Option<CarrierPolicy<'a>>,
    /// 진단용: 스냅 때의 결정을 정하는 자리(N31), 0.1초마다의 배정(N37), 스냅 때의 배정(N37), 아무와도 붙지 않는 수비수(N55), 아무도 맡지 않는 수비수(N36), 스킴 없이 따라갈 수비수
    pub plan_from: Option<PlanFrom>,
    pub plan_schedule: Option<Vec<Vec<Option<usize>>>>,
    pub plan_targets: Option<Vec<Option<usize>>>,
    pub ghosts: Vec<usize>,
    pub leave: Option<usize>,
    pub fixed_targets: Option<Vec<Option<usize>>>,
}
impl RunInput<'_> {
    pub fn new(carrier_script: Vec<Vec2>, carrier_lim: MotionLimits, blockers: Vec<RunBlockerIn>, defenders: Vec<RunDefenderIn>) -> Self {
        RunInput { carrier_script, carrier_lim, blockers, defenders, x_min: None, x_max: None, goal_y: None, scheme_rule: None, aim: None, lane: None, carrier_policy: None, plan_from: None, plan_schedule: None, plan_targets: None, ghosts: vec![], leave: None, fixed_targets: None }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ended { Tackle, OutOfBounds, Touchdown, Time }
impl Ended { pub fn name(self) -> &'static str { match self { Ended::Tackle => "tackle", Ended::OutOfBounds => "out_of_bounds", Ended::Touchdown => "touchdown", Ended::Time => "time" } } }
/// 첫 접촉까지 붙어 있던 시간(초, 수비수의 합): 맡은 블로커가 거리 안에 있던 것과 없던 것 (N32).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EngagedTime { pub mine: f64, pub brush: f64 }
/// 궤적은 0.1초 간격. lane_x는 N56의 pick이 뽑은 구멍의 좌우.
#[derive(Clone, Debug, PartialEq)]
pub struct RunOutcome { pub carrier: Vec<Vec2>, pub blockers: Vec<Vec<Vec2>>, pub defenders: Vec<Vec<Vec2>>, pub contact_time: Option<f64>, pub contact_y: Option<f64>, pub end_time: f64, pub gain: f64, pub ended: Ended, pub lane_x: Option<f64>, pub engaged: Option<EngagedTime> }

/// N36의 pick: 일이 없는 블로커가 붙는 거리 안에 들어온, 아무도 맡지 않은 수비수를 맡는다. 아직 아무도 만나지 못한 풀러와 리드, 이미 벗겨 낸 수비수는 뺀다.
pub fn pick_up(bs: &[Mover], plan: &mut [BlockState], ds: &[RunDefender], contact: f64, leave: Option<usize>) {
    for (q, d) in ds.iter().enumerate() {
        if Some(q) == leave || d.free || plan.iter().any(|st| st.target == Some(q) || st.reserved == Some(q)) { continue; }
        let (mut best, mut bd) = (None, contact);
        for (i, st) in plan.iter().enumerate() {
            let s = dist(bs[i].pos, d.pos);
            if s >= bd { continue; }
            let idle = match st.target { None => !st.role.pull && st.role.kind != Some(BlockKind::Lead), Some(j) => claimed_by(plan, i, j) };
            if idle && !(st.role.no_front && d.cls == DefClass::Front) { bd = s; best = Some(i); }
        }
        if let Some(i) = best { plan[i].target = Some(q); }
    }
}

pub const DURATION: f64 = 10.0;
pub const DT: f64 = 0.02;
/// 스냅부터 태클까지 런 플레이를 실행한다 (보통 duration은 DURATION, dt는 DT). random이 없으면 블로커는 끝까지 버티고, 접촉한 시간이 1/tackle_rate초 쌓이면 쓰러진다.
pub fn simulate_run(inp: &RunInput, rule: &RunRule, duration: f64, mut random: Option<&mut Rng>, dt: f64) -> RunOutcome {
    let (sub, hand, steps) = (js::round(0.1 / dt) as usize, inp.carrier_script.len() - 1, js::round(duration / 0.1) as usize);
    let (x_min, x_max) = (inp.x_min.unwrap_or(f64::NEG_INFINITY), inp.x_max.unwrap_or(f64::INFINITY));
    let mut c = Mover::at(inp.carrier_script[0], inp.carrier_lim);
    let mut bs: Vec<Mover> = inp.blockers.iter().map(|b| Mover::at(b.pos, b.lim)).collect();
    let mut ds: Vec<RunDefender> = inp.defenders.iter().map(|d| RunDefender::at(d.pos, d.lim, d.cls)).collect();
    if let Some(r) = &mut random && rule.shed_rate > 0.0 { for d in &mut ds { d.shed_after = Some(-js::log(1.0 - r.next()) / rule.shed_rate); } }
    let mut bpos: Vec<Vec2> = bs.iter().map(|b| b.pos).collect();
    let mut dpos: Vec<Vec2> = ds.iter().map(|d| d.pos).collect();
    let half = |random: &mut Option<&mut Rng>| random.as_mut().map_or(0.5, |r| r.next());
    if rule.edge_one == Some(true) { // N25, N26 S
        let e = match &inp.plan_from { Some(p) => line_edges(&p.blockers, &p.defenders), None => line_edges(&bpos, &dpos) };
        for j in e.into_iter().flatten() { ds[j].edge = true; if let Some(q) = &rule.edge_standoff_q { ds[j].standoff = Some(quantile_draw(q, half(&mut random))); } }
    }
    mark_box(&mut ds, &bpos, rule); // N55
    mark_mirror(&mut ds, &bpos, rule); // N62
    if let Some(q) = &rule.lb_hold_q { for d in &mut ds { if d.cls == DefClass::Lb { d.lb_depth = Some(quantile_draw(q, half(&mut random))); } } } // N38 Q
    if let (Some(q), Some(r)) = (&rule.contact_q, &mut random) { for d in &mut ds { d.reach = Some(quantile_draw(q, r.next())); } } // N50 B
    let sr = inp.scheme_rule.as_ref().unwrap_or(&DEFAULT_SCHEME_RULE);
    let mut plan: Vec<BlockState> = if let Some(f) = &inp.fixed_targets { f.iter().zip(&bpos).map(|(&target, &home)| BlockState::new(MAN_ROLE, home, target)).collect() } else {
        let from = inp.plan_from.as_ref();
        let b: Vec<(Vec2, BlockRole)> = inp.blockers.iter().enumerate().map(|(i, b)| (from.and_then(|p| p.blockers.get(i)).copied().unwrap_or(b.pos), b.role.unwrap_or(MAN_ROLE))).collect();
        let d: Vec<(Vec2, DefClass)> = inp.defenders.iter().enumerate().map(|(i, d)| (if inp.ghosts.contains(&i) { v2(d.pos.x, 1e6) } else { from.and_then(|p| p.defenders.get(i)).copied().unwrap_or(d.pos) }, d.cls)).collect();
        assign_scheme_blocks(&b, &d, sr, 12.0, inp.leave)
    };
    for &g in &inp.ghosts { ds[g].free = true; }
    if let Some(p) = &inp.plan_targets { for (st, &q) in plan.iter_mut().zip(p) { st.target = q; st.reserved = None; } }
    if inp.plan_from.is_some() { for (st, &home) in plan.iter_mut().zip(&bpos) { st.home = home; } }
    let track = |p: Vec2| { let mut v = Vec::with_capacity(steps + 1); v.push(p); v };
    let mut out = RunOutcome { carrier: track(c.pos), blockers: bpos.iter().map(|&p| track(p)).collect(), defenders: dpos.iter().map(|&p| track(p)).collect(), contact_time: None, contact_y: None, end_time: duration, gain: 0.0, ended: Ended::Time, lane_x: None, engaged: None };
    let finish = |mut out: RunOutcome, c: &Mover, t: f64, how: Ended| { out.end_time = js::fix(t, 2); out.ended = how; out.gain = c.pos.y; out };
    let kind = rule.contact_kind.unwrap_or(ContactKind::Any);
    let mine_only = kind != ContactKind::Any || rule.engage_assigned_only == Some(true);
    let (mut touching, mut touched) = (0usize, 0.0);
    let (mut policy_dir, mut aim, mut aim_side, mut loose) = (None, inp.aim, 0.0, None::<RunRule>);
    let mut bvel = vec![v2(0.0, 0.0); bs.len()];
    let (mut mine_pos, mut mine_vel) = (Vec::with_capacity(bs.len()), Vec::with_capacity(bs.len()));
    for k in 1..=steps {
        if let Some(s) = &inp.plan_schedule { for (st, q) in plan.iter_mut().zip(&s[(k - 1).min(s.len() - 1)]) { if q.is_some() { st.target = *q; st.reserved = None; } } }
        for j in 0..sub {
            let t = (k as f64 - 1.0) * 0.1 + (j as f64 + 1.0) * dt;
            for ((p, v), b) in bpos.iter_mut().zip(&mut bvel).zip(&bs) { *p = b.pos; *v = b.vel; }
            set_drift(&mut ds, &bvel, rule);
            if k <= hand {
                let (a, b, f) = (inp.carrier_script[k - 1], inp.carrier_script[k], (j as f64 + 1.0) / sub as f64);
                c.vel = v2((b.x - a.x) / 0.1, (b.y - a.y) / 0.1);
                c.pos = v2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f);
            } else {
                if k == hand + 1 && j == 0 && let (Some(lane), Some(lp), Some(a)) = (&rule.lane, inp.lane.as_ref().filter(|l| l.cutback), aim) { // N56
                    match lane {
                        LaneRule::Off => aim = None,
                        LaneRule::Inside { turn, blind } => { // N57: 겨냥점의 깊이에 닿기 전까지만
                            aim_side = lp.dir;
                            if turn.is_some() || *blind { loose = Some(RunRule { w_inertia: rule.w_inertia * turn.unwrap_or(1.0), w_threat: if *blind { 0.0 } else { rule.w_threat }, ..rule.clone() }); }
                        }
                        LaneRule::Pick { w } => {
                            let around: Vec<(Vec2, Vec2)> = ds.iter().map(|d| (d.pos, d.vel)).collect();
                            let x = pick_lane((c.pos, c.vel), &around, &bpos, a.x, lp, w, x_min, x_max);
                            aim = Some(v2(x, a.y));
                            out.lane_x = Some(x);
                        }
                    }
                }
                if let Some(policy) = inp.carrier_policy && j == 0 { policy_dir = Some(turned(&c, policy(&c, &ds, &bpos, x_min, x_max))); }
                let r = loose.as_ref().filter(|_| aim.is_some_and(|a| c.pos.y < a.y)).unwrap_or(rule);
                step_carrier(&mut c, &ds, r, dt, x_min, x_max, if touching > 0 { rule.contact_drag } else { 1.0 }, policy_dir, aim, aim_side);
            }
            if mine_only { // N36, N16: 맡은 블로커와만 붙고, (N36의 brush, pick) 맡지 않은 블로커 곁에서는 느려진다
                for (q, d) in ds.iter_mut().enumerate() {
                    mine_pos.clear();
                    mine_vel.clear();
                    for (i, _) in plan.iter().enumerate().filter(|(_, st)| st.target == Some(q)) { mine_pos.push(bpos[i]); mine_vel.push(bvel[i]); }
                    let mut slow = 1.0;
                    if kind != ContactKind::Any {
                        let reach = (if d.brushed { 1.5 } else { 1.0 }) * rule.contact;
                        d.brushed = kind != ContactKind::Mine && plan.iter().zip(&bpos).any(|(st, b)| st.target != Some(q) && dist(*b, d.pos) < reach);
                        if d.brushed { slow = rule.brush_slow.unwrap_or(1.0); }
                    }
                    step_run_defender(d, t, &c, &mine_pos, rule, dt, Some(&mine_vel), 1.0, slow);
                }
            } else if let Some(chip) = rule.chip { // N32
                for (q, d) in ds.iter_mut().enumerate() {
                    let mine = plan.iter().zip(&bpos).any(|(st, b)| st.target == Some(q) && dist(*b, d.pos) < 1.5 * rule.contact);
                    step_run_defender(d, t, &c, &bpos, rule, dt, Some(&bvel), if mine { 1.0 } else { chip }, 1.0);
                    if d.engaged && out.contact_time.is_none() { let e = out.engaged.get_or_insert_default(); *if mine { &mut e.mine } else { &mut e.brush } += dt; }
                }
            } else { for d in &mut ds { step_run_defender(d, t, &c, &bpos, rule, dt, Some(&bvel), 1.0, 1.0); } }
            for (p, d) in dpos.iter_mut().zip(&ds) { *p = d.pos; }
            if kind == ContactKind::Pick { pick_up(&bs, &mut plan, &ds, rule.contact, inp.leave); }
            for (i, b) in bs.iter_mut().enumerate() {
                let mut st = plan[i];
                step_scheme_blocker(b, &mut st, t, &dpos, |q| Some(q) == inp.leave || inp.ghosts.contains(&q) || claimed_by(&plan, i, q), c.pos, rule, sr, dt);
                plan[i] = st;
            }
            if k <= hand { continue; }
            touching = ds.iter().filter(|d| !d.engaged && dist(d.pos, c.pos) <= rule.tackle_radius).count();
            if touching > 0 {
                if out.contact_time.is_none() { out.contact_time = Some(js::fix(t, 2)); out.contact_y = Some(c.pos.y); }
                let n = touching as f64;
                touched += n * dt;
                if match &mut random { Some(r) => r.next() < 1.0 - js::exp(-rule.tackle_rate * n * dt), None => touched * rule.tackle_rate >= 1.0 } { return finish(out, &c, t, Ended::Tackle); }
            }
            if inp.goal_y.is_some_and(|y| c.pos.y >= y) { return finish(out, &c, t, Ended::Touchdown); }
            if inp.x_min.is_some_and(|x| c.pos.x <= x) || inp.x_max.is_some_and(|x| c.pos.x >= x) { return finish(out, &c, t, Ended::OutOfBounds); }
        }
        out.carrier.push(c.pos);
        for (p, b) in out.blockers.iter_mut().zip(&bs) { p.push(b.pos); }
        for (p, d) in out.defenders.iter_mut().zip(&ds) { p.push(d.pos); }
    }
    finish(out, &c, duration, Ended::Time)
}
