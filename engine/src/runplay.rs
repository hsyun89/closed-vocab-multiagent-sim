//! 런 플레이를 수비와 함께 실행한다 (runplay.ts). 핸드오프까지는 볼캐리어가 정해진 길(handoff.rs)로 공을 받으러 가고, 그 뒤는 run.rs의 규칙으로 움직인다.
use crate::{args, coverage::step_toward_velocity, defense::{code_slot, opponent_codes}, field::{NFL_FIELD, resolve_alignments}, handoff::*, js, js::{Rng, hyp}, kinematics::{Limits, MotionLimits}, lane::LanePlay, run::*, sim::*, types::*};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub fn def_class(position: &str) -> DefClass { match position_group(position) { Some("DL" | "EDGE") => DefClass::Front, Some("LB") => DefClass::Lb, _ => DefClass::Back } }
/// 2026-12-15까지의 스크립트(legacy_handoff_script)가 쓰던 핸드오프의 시각.
pub const HANDOFF_TIME: f64 = 1.3;
/// 2026-12-15까지의 스크립트가 쓰던 가속 계수 (N20). 예전 숫자를 다시 내려면 handoff_accel에 이 값을 준다.
pub const HANDOFF_ACCEL: f64 = 0.35;
/// 2026-12-15까지의 스크립트: 제자리에서 출발해 겨냥점으로 HANDOFF_TIME 동안 달린다. N19와 N20의 숫자는 이 스크립트(accel 0.35)에서 나왔다.
pub fn legacy_handoff_script(start: Vec2, aim: Vec2, cl: &MotionLimits, rule: &RunRule, accel: f64) -> Vec<Vec2> {
    let (mut pos, mut vel, sp) = (start, v2(0.0, 0.0), cl.v_max * rule.carrier_speed);
    let mut script = vec![pos];
    for _ in 0..js::round(HANDOFF_TIME / 0.1) as usize {
        for _ in 0..5 {
            let (dx, dy) = (aim.x - pos.x, aim.y - pos.y);
            let d = js::or(hyp(dx, dy), 1e-9);
            (pos, vel) = step_toward_velocity(pos, vel, v2((dx / d) * sp, (dy / d) * sp), cl, accel, 0.02);
        }
        script.push(pos);
    }
    script
}

/// 스냅의 자리가 흔들리는 표준편차 (야드, 좌우와 앞뒤. N31의 후보 A).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct SnapSpread { pub x: f64, pub y: f64 }
/// 런 플레이 한 번의 조건. RunPlayOptions::new(setup, duration, limits)에서 필요한 것만 바꾼다. 없는 값은 지금의 엔진의 기본값이다.
#[derive(Clone, Copy)]
pub struct RunPlayOptions<'a> {
    pub setup: FieldSetup, pub duration: f64, pub limits: &'a Limits,
    pub run_rule: Option<&'a RunRule>, pub scheme_rule: Option<SchemeRule>,
    /// false면 블록의 스킴을 읽지 않는다: 블록 임무를 받은 모두가 가장 가까운 수비수를 막는다 (스킴 블로킹을 넣기 전의 엔진)
    pub scheme_blocking: bool,
    /// 없으면 결정론적이다
    pub seed: Option<f64>,
    pub carrier_policy: Option<CarrierPolicy<'a>>,
    /// 주면 2026-12-15까지의 스크립트를 그 가속 계수로 쓴다 (0.35가 예전의 기록된 값)
    pub handoff_accel: Option<f64>,
    /// handoff: "n21". N21의 스크립트를 쓴다 (그때의 숫자를 다시 내는 데만)
    pub handoff_n21: bool,
    /// 엔진의 볼캐리어에게 겨냥점을 주지 않는다 (N21까지의 엔진)
    pub no_aim: bool,
    /// 받는 상태를 시드마다 퍼지게 한다 (N30. 없으면 좌우만). seed가 없으면 중앙값 그대로
    pub handoff_spread: Option<SpreadKind>,
    /// 스냅 때 22명이 그린 자리에서 흔들려 선다 (N31의 후보 A). 없거나 seed가 없으면 그린 자리 그대로
    pub snap_spread: Option<SnapSpread>,
    /// N36의 대조군 U: 앞줄에서 겨냥점과 좌우로 가장 가까운 수비수를 아무도 맡지 못하게 한다
    pub leave_aim: bool,
}
impl<'a> RunPlayOptions<'a> {
    pub fn new(setup: FieldSetup, duration: f64, limits: &'a Limits) -> Self {
        RunPlayOptions { setup, duration, limits, run_rule: None, scheme_rule: None, scheme_blocking: true, seed: None, carrier_policy: None, handoff_accel: None, handoff_n21: false, no_aim: false, handoff_spread: None, snap_spread: None, leave_aim: false }
    }
}
/// 명령줄에서: --snap-spread=0.133 (좌우와 앞뒤 같은 표준편차). 없으면 None.
pub fn snap_arg(argv: &[String]) -> Res<Option<SnapSpread>> {
    let Some(v) = args::arg(argv, "snap-spread") else { return Ok(None) };
    Some(number(v)).filter(|x| *x >= 0.0).map(|x| Some(SnapSpread { x, y: x })).ok_or_else(|| format!("--snap-spread는 0 이상의 야드: {v}"))
}
/// 스냅의 자리의 흔들림: 선수마다 좌우와 앞뒤로 정규분포(2 표준편차에서 자름). 다른 난수와 다른 줄기다. 부르는 차례(공격 11명, 수비 11명)가 값을 정한다.
pub fn snap_jitter(spread: SnapSpread, seed: f64) -> impl FnMut() -> Vec2 {
    let mut r = Rng::of(seed * 2654435761.0 + 98765.0);
    let mut z = move || loop {
        let v = (-2.0 * js::log(1.0 - r.next())).sqrt() * js::cos(2.0 * std::f64::consts::PI * r.next());
        if v.abs() <= 2.0 { return v; }
    };
    move || { let x = spread.x * z(); v2(x, spread.y * z()) }
}

/// 작전의 block 임무를 블로커의 역할로 바꾼다. 스킴 규칙은 스크리미지 라인에 선 OL과 TE에게만 적용하고, 나머지는 가장 가까운 수비수를 막는다(man).
/// 자리(slot)는 센터를 2로 두고 플레이 방향으로 센다: 0 백사이드 태클, 1 백사이드 가드, 3 플레이사이드 가드, 4 플레이사이드 태클과 그 바깥.
/// power와 counter에서는 백사이드 가드가 풀한다. counter에서는 백사이드 태클이 두 번째 풀러로 가드를 따라 돈다.
pub fn block_roles<'a>(play: &'a Play, align: &Spots, setup: FieldSetup, scheme_blocking: bool) -> Res<HashMap<&'a str, BlockRole>> {
    struct Lineman<'a> { slot: &'a str, x: f64, scheme: &'a str, dir: f64, guard: bool }
    let blocks = play.assignments.iter().filter_map(|a| match &a.task { Task::Block(b) => Some((a.slot.as_str(), b)), _ => None });
    if !scheme_blocking { return Ok(blocks.map(|(slot, _)| (slot, MAN_ROLE)).collect()); }
    let (mut out, mut line) = (HashMap::new(), Vec::<Lineman>::new());
    for (slot, b) in blocks {
        let (p, pos) = play.player(slot).zip(align.get(slot)).ok_or_else(|| format!("{}: 대형에 없는 선수: {slot}", play.name))?;
        let (g, scheme) = (position_group(&p.position), b.scheme.as_str());
        let dir = match b.direction.as_deref() { Some("left") => -1.0, Some("right") => 1.0, _ => 0.0 };
        let on_line = matches!(g, Some("OL" | "TE")) && (pos.y - setup.los_y).abs() <= 1.5;
        if scheme == "lead" { // 리드: 볼캐리어의 겨냥점으로 먼저 들어간다
            let aim_x = match carry_of(play) { Some((_, c)) => resolve_point(c.aim_point.as_ref(), align, setup)?.x, None => pos.x };
            out.insert(slot, BlockRole { dir: js::or(dir, 1.0), kind: Some(BlockKind::Lead), aim_x: Some(aim_x), ..MAN_ROLE });
        } else if dir != 0.0 && on_line && matches!(scheme, "inside_zone" | "outside_zone" | "power" | "counter") { line.push(Lineman { slot, x: pos.x, scheme, dir, guard: g == Some("OL") }); }
        else { out.insert(slot, BlockRole { no_front: g == Some("WR"), ..MAN_ROLE }); } // 와이드 리시버는 수비 라인을 맡지 않는다
    }
    let Some(dir) = line.first().map(|p| p.dir) else { return Ok(out) };
    line.sort_by(|a, b| js::cmp((a.x - b.x) * dir, 0.0));
    let off = |p: &Lineman| (p.x - setup.ball_x).abs();
    let center = (1..line.len()).fold(0, |m, i| if off(&line[i]) < off(&line[m]) { i } else { m });
    for (i, p) in line.iter().enumerate() {
        let slot = Some((2 + i as i32 - center as i32).clamp(0, 4) as u8);
        out.insert(p.slot, if p.scheme.ends_with("_zone") { BlockRole { scheme: Scheme::Zone, dir, wide: p.scheme == "outside_zone", slot, ..MAN_ROLE } }
            else if p.scheme == "counter" && i + 2 == center && p.guard { BlockRole { scheme: Scheme::Gap, dir, slot, pull: true, kind: Some(BlockKind::Pull2), ..MAN_ROLE } }
            else { BlockRole { scheme: Scheme::Gap, dir, slot, pull: i + 1 == center && p.guard, ..MAN_ROLE } });
    }
    Ok(out)
}
/// carry 임무를 받은 첫 선수와 그 임무.
fn carry_of(play: &Play) -> Option<(&str, &CarryTask)> { play.assignments.iter().find_map(|a| match &a.task { Task::Carry(c) => Some((a.slot.as_str(), c)), _ => None }) }
fn resolve_point(a: Option<&AnchoredPoint>, align: &Spots, setup: FieldSetup) -> Res<Vec2> {
    let Some(a) = a else { return Ok(v2(setup.ball_x, setup.los_y)) };
    let x0 = match a.anchor {
        Anchor::Slot => {
            let b = align.get(a.anchor_slot.as_deref().unwrap_or("")).ok_or_else(|| format!("겨냥점의 기준 선수 \"{}\"이(가) 없음", a.anchor_slot.as_deref().unwrap_or("undefined")))?;
            return Ok(v2(b.x + a.dx, b.y + a.dy));
        }
        Anchor::Opponent => return Err("겨냥점에 쓸 수 없는 기준: opponent".into()),
        Anchor::Ball => setup.ball_x, Anchor::HashLeft => NFL_FIELD.hash_left, Anchor::HashRight => NFL_FIELD.hash_right, Anchor::NumbersLeft => NFL_FIELD.numbers_left, Anchor::NumbersRight => NFL_FIELD.numbers_right, Anchor::SidelineLeft => 0.0, Anchor::SidelineRight => NFL_FIELD.width,
    };
    Ok(v2(x0 + a.dx, setup.los_y + a.dy))
}

/// 앞줄(스냅 때 깊이 3야드 안)에서 좌우로 x에 가장 가까운 수비수의 번호.
pub fn nearest_to_aim(ds: &[Vec2], x: f64) -> Option<usize> {
    ds.iter().enumerate().fold(None, |b: Option<usize>, (j, d)| if d.y <= 3.0 && b.is_none_or(|b| (d.x - x).abs() < (ds[b].x - x).abs()) { Some(j) } else { b })
}

/// run.rs의 입력과 그 차례의 선수들. blockers는 block 임무를 받은 선수, idle은 다른 임무를 받았거나 임무가 없는 선수(제자리에 서 있는다).
#[derive(Clone)]
pub struct RunSetup<'a> { pub input: RunInput<'a>, pub carrier: &'a Player, pub blockers: Vec<&'a Player>, pub idle: Vec<&'a Player>, pub idle_pos: Vec<Vec2> }
/// 작전 둘을 run.rs의 입력(스크리미지 라인 기준 좌표)으로 바꾼다.
pub fn run_input_of<'a>(play: &'a Play, defense: &Play, opt: &RunPlayOptions<'a>) -> Res<RunSetup<'a>> {
    let (setup, los) = (opt.setup, opt.setup.los_y);
    let (carry_slot, carry) = carry_of(play).ok_or_else(|| format!("{}: carry 임무를 가진 선수가 없음", play.name))?;
    if defense.side != Side::Defense { return Err(format!("수비 작전이 아님: {}", defense.name)); }
    let align = resolve_alignments(play, setup, None)?;
    let codes = opponent_codes(play, &align, setup);
    let mut opp = Spots::new();
    for p in defense.formation.players.iter().filter(|p| p.align.anchor == Anchor::Opponent) {
        let code = p.align.opponent.as_deref().unwrap_or("undefined");
        let s = code_slot(&codes, code).ok_or_else(|| format!("{}의 {}: 상대 공격에 {code}이(가) 없음", defense.name, p.slot))?;
        opp.insert(code.to_string(), align[s]);
    }
    let d_align = resolve_alignments(defense, setup, Some(&opp))?;
    let lim = |p: &Player| group_limits(opt.limits, &p.position);
    let rel = |p: Vec2| v2(p.x, p.y - los);
    // 그린 자리(역할, 겨냥점, 샷건인가를 정한다)와 실제로 선 자리(움직임과 배정이 시작한다)를 나눈다 (N31)
    let mut jitter = opt.snap_spread.zip(opt.seed).map(|(s, seed)| snap_jitter(s, seed));
    let mut stand = |al: &Spots, p: &Play| jitter.as_mut().map(|j| p.formation.players.iter().map(|q| { let (a, d) = (al[&q.slot], j()); (q.slot.clone(), v2(a.x + d.x, a.y + d.y)) }).collect::<Spots>());
    let (o_stand, d_stand) = (stand(&align, play), stand(&d_align, defense));
    let (o_stand, d_stand) = (o_stand.as_ref().unwrap_or(&align), d_stand.as_ref().unwrap_or(&d_align));
    let cp = play.player(carry_slot).ok_or_else(|| format!("{}: 대형에 없는 선수: {carry_slot}", play.name))?;
    let cl = lim(cp)?;
    // 핸드오프까지: 공을 받으러 가는 길 (handoff.rs. handoff_accel을 주면 예전의 스크립트)
    let (aim, start) = (rel(resolve_point(carry.aim_point.as_ref(), &align, setup)?), rel(o_stand[&cp.slot]));
    // 쿼터백이 센터 밑에 있는가: 쿼터백이 없는 작전은 볼캐리어의 깊이로 본다 (N21까지의 가르는 선)
    let shotgun = match play.formation.players.iter().find(|p| p.position == "QB" && p.slot != cp.slot) { Some(qb) => rel(align[&qb.slot]).y < -DEFAULT_HANDOFF.qb_under_center, None => start.y > -6.0 };
    let script = if let Some(accel) = opt.handoff_accel { legacy_handoff_script(start, aim, &cl, opt.run_rule.unwrap_or(&DEFAULT_RUN_RULE), accel) }
        else if opt.handoff_n21 { handoff_script_n21(start, aim, setup.ball_x, &N21_HANDOFF) }
        else { handoff_script(start, aim, setup.ball_x, &HandoffOptions { shotgun, lim: cl, spread: Some(opt.handoff_spread.unwrap_or(DEFAULT_HANDOFF_SPREAD)), seed: opt.seed }, &DEFAULT_HANDOFF) };
    // block 임무를 받은 선수만 막는다. 다른 임무를 받았거나 임무가 없는 선수는 제자리에 서 있는다
    let roles = block_roles(play, &align, setup, opt.scheme_blocking)?;
    let has = |p: &Player| roles.contains_key(p.slot.as_str());
    let blockers: Vec<&Player> = play.formation.players.iter().filter(|p| has(p)).collect();
    let idle: Vec<&Player> = play.formation.players.iter().filter(|p| p.slot != cp.slot && !has(p)).collect();
    let mut input = RunInput::new(script, cl,
        blockers.iter().map(|p| Ok(RunBlockerIn { pos: rel(o_stand[&p.slot]), lim: lim(p)?, role: Some(roles[p.slot.as_str()]) })).collect::<Res<_>>()?,
        defense.formation.players.iter().map(|p| Ok(RunDefenderIn { pos: rel(d_stand[&p.slot]), lim: lim(p)?, cls: def_class(&p.position) })).collect::<Res<_>>()?);
    input.scheme_rule = opt.scheme_rule;
    if opt.leave_aim { input.leave = nearest_to_aim(&input.defenders.iter().map(|d| d.pos).collect::<Vec<_>>(), aim.x); }
    (input.x_min, input.x_max) = (Some(0.0), Some(NFL_FIELD.width));
    input.lane = Some(LanePlay { dir: play_dir_of(start, aim, setup.ball_x), ball_x: setup.ball_x, cutback: carry.allow_cutback.unwrap_or(true), seed: opt.seed });
    input.carrier_policy = opt.carrier_policy;
    // 예전 스크립트(handoff_accel)는 겨냥점을 모르는 볼캐리어와 함께 쓴다: 그때의 숫자가 같은 명령으로 다시 나오게
    input.aim = (!opt.no_aim && opt.handoff_accel.is_none()).then_some(aim);
    let idle_pos = idle.iter().map(|p| rel(o_stand[&p.slot])).collect();
    Ok(RunSetup { input, carrier: cp, blockers, idle, idle_pos })
}

/// players: 볼캐리어(label은 carry), 블로커, 서 있는 선수의 차례. 좌표는 필드, gain과 contact_gain은 스크리미지 라인 기준이다. dt는 기록 간격.
#[derive(Clone, Debug)]
pub struct RunPlayResult {
    pub setup: FieldSetup, pub dt: f64, pub players: Vec<PlayerTrace>, pub defenders: Vec<PlayerTrace>, pub carrier: String, pub handoff_time: f64,
    pub gain: f64, pub end_time: f64, pub ended: Ended, pub contact_time: Option<f64>, pub contact_gain: Option<f64>,
}
/// carry 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 태클까지 실행한다. seed가 없으면 결정론적이다.
pub fn simulate_run_play(play: &Play, defense: &Play, opt: &RunPlayOptions) -> Res<RunPlayResult> {
    let (setup, los) = (opt.setup, opt.setup.los_y);
    let RunSetup { input, carrier: cp, blockers, idle, idle_pos } = run_input_of(play, defense, opt)?;
    let out = simulate_run(&input, opt.run_rule.unwrap_or(&DEFAULT_RUN_RULE), opt.duration, opt.seed.map(Rng::of).as_mut(), DT);
    let trace = |p: &Player, label: Option<&str>, path: &[Vec2]| PlayerTrace { slot: p.slot.clone(), position: p.position.clone(), label: label.map(Into::into), route: None, frames: path.iter().enumerate().map(|(i, p)| {
        let speed = if i == 0 { 0.0 } else { hyp(p.x - path[i - 1].x, p.y - path[i - 1].y) / 0.1 };
        Frame { t: js::fix(i as f64 * 0.1, 1), pos: v2(p.x, p.y + los), speed }
    }).collect() };
    let mut players = vec![trace(cp, Some("carry"), &out.carrier)];
    players.extend(blockers.iter().zip(&out.blockers).map(|(p, path)| trace(p, None, path)));
    players.extend(idle.iter().zip(&idle_pos).map(|(p, &pos)| trace(p, None, &vec![pos; out.carrier.len()])));
    let defenders = defense.formation.players.iter().zip(&out.defenders).map(|(p, path)| trace(p, None, path)).collect();
    Ok(RunPlayResult { setup, dt: 0.1, players, defenders, carrier: cp.slot.clone(), handoff_time: (input.carrier_script.len() as f64 - 1.0) * 0.1, gain: out.gain, end_time: out.end_time, ended: out.ended, contact_time: out.contact_time, contact_gain: out.contact_y })
}
