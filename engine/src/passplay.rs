//! 패스 플레이 한 번을 스냅부터 공 도착까지, 성공한 패스는 잡은 뒤의 끝까지 (passplay.ts). 공격 작전과 수비 작전을 받는다.
//! seed가 없으면 결정론적이고, 있으면 블로커가 뚫리는 일과 패스의 결과가 그 시드대로 정해진다.
use crate::{aftercatch::*, ballreact::*, coverage::*, defense::*, dropkinds::*, field::NFL_FIELD, js, js::{hyp, Rng}, kinematics::*, protection::*, qb::*, route::CompiledRoute, run::{DT as STEP, DefClass, Mover}, sim::*, tempo::TempoRule, types::*, zone::*};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, f64::consts::PI};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PassReason { Open, LastRead, Pressure }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PassEnd { Complete, Incomplete, Intercepted }
/// predicted_separation: QB가 던질 때 예상한 도착 순간의 거리. result는 seed가 있을 때만 정해진다.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PassOutcome {
    pub target: String, pub reason: PassReason, pub throw_time: f64, pub arrive_time: f64, pub aim: Vec2, pub air_yards: f64,
    pub separation_at_throw: f64, pub separation_at_arrival: f64, pub predicted_separation: f64,
    pub interception_probability: f64, #[serde(skip_serializing_if = "Option::is_none")] pub result: Option<PassEnd>, pub catchable: bool, pub completion_probability: f64,
}
/// 던지기 전에 러셔 by가 QB에 닿은 시각
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Sack { pub t: f64, pub by: String }
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Read { pub t: f64, pub looking: String }
/// 잡은 뒤 (N39). run.yards는 도착한 자리부터의 전진, gain은 스크리미지 라인부터 얻은 야드. 좌표는 스크리미지 라인이 y = 0.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AfterCatch { #[serde(flatten)] pub run: AfterCatchOutcome, pub gain: f64 }
/// players, defenders, rushers의 궤적은 도착 뒤에도 6초까지 이어지고, 잡은 뒤의 궤적은 after_catch에만 있다.
#[derive(Clone, Debug)]
pub struct PassPlayResult {
    pub setup: FieldSetup, pub dt: f64, pub players: Vec<PlayerTrace>,
    pub defenders: Vec<PlayerTrace>, pub rushers: Vec<PlayerTrace>, pub ball: Vec<Frame>, pub set_time: f64, pub pass: Option<PassOutcome>, pub reads: Vec<Read>,
    /// 러셔가 처음 압박 거리 안으로 들어온 시각
    pub pressure_time: Option<f64>,
    pub sack: Option<Sack>,
    /// 블로커를 벗겨 낸 러셔
    pub beaten: Vec<String>,
    /// 성공한 패스의 잡은 뒤. seed가 있을 때만
    pub after_catch: Option<AfterCatch>,
}

/// 엔진의 규칙들. Default가 지금의 엔진이다 (TypeScript에서 옵션을 주지 않은 것). None은 TypeScript의 false.
#[derive(Clone, Debug, PartialEq)]
pub struct PassRules {
    /// 루트의 템포 (TypeScript의 SimOptions.rule)
    pub rule: TempoRule,
    pub man_rule: ManRule, pub zone_rule: ZoneRule, pub ball_rule: BallRule, pub qb_rule: QbRule, pub rush_rule: RushRule,
    /// None이면 잡은 뒤를 돌리지 않는다
    pub after_catch_rule: Option<AfterCatchRule>,
    /// 루트를 뛰는 선수를 사이드라인과 엔드라인에서 이만큼 안쪽에 둔다 (야드. N41). None이면 밖으로도 나간다 (N45까지의 엔진)
    pub in_bounds: Option<f64>,
    /// 롤아웃과 플레이 액션과 핫 리드 (N54). None이면 N53까지처럼 읽지 않는다 (모두 5step, 핫 리드 없음)
    pub drop_kinds: Option<DropKinds>,
    /// 플레이 액션에 끌려 올라오는 정도
    pub fake_rule: FakeRule,
}
pub const DEFAULT_IN_BOUNDS: f64 = 1.0;
impl Default for PassRules {
    fn default() -> Self {
        PassRules { rule: TempoRule::default(), man_rule: DEFAULT_MAN_RULE, zone_rule: DEFAULT_ZONE_RULE, ball_rule: DEFAULT_BALL_RULE, qb_rule: DEFAULT_QB_RULE.clone(), rush_rule: DEFAULT_RUSH_RULE, after_catch_rule: Some(DEFAULT_AFTER_CATCH), in_bounds: Some(DEFAULT_IN_BOUNDS), drop_kinds: Some(DEFAULT_DROP_KINDS.clone()), fake_rule: DEFAULT_FAKE_RULE }
    }
}
/// 한 번을 돌리는 데 드는 것. goal_y: 골라인 (필드 좌표). 없으면 터치다운이 없다. seed가 없으면 블로커가 끝까지 버틴다.
#[derive(Clone, Copy, Debug)]
pub struct PassPlayOptions<'a> { pub setup: FieldSetup, pub duration: f64, pub limits: &'a Limits, pub rules: &'a PassRules, pub seed: Option<f64>, pub goal_y: Option<f64> }

/// 기록 간격(초)
const DT: f64 = 0.1;
/// 난수의 줄기를 따로 쓰는 자리마다 시드에 섞는 수: 읽는 거리의 오차, 수비수의 겨눔, 잡은 뒤
const READ_STREAM: u32 = 0x9e3779b9;
const REACT_STREAM: u32 = 0x3c6ef372;
const CATCH_STREAM: u32 = 0x5bd1e995;

/// 0과 NaN은 없는 것으로 본다 (자바스크립트의 참과 거짓).
fn truthy(x: Option<f64>) -> Option<f64> { x.filter(|x| *x != 0.0 && !x.is_nan()) }
fn time_of(i: usize) -> f64 { js::fix(i as f64 * DT, 3) }
fn index_of(players: &[PlayerTrace], slot: &str) -> Res<usize> { players.iter().position(|p| p.slot == slot).ok_or_else(|| format!("작전에 없는 선수: {slot}")) }
fn positions(p: &PlayerTrace) -> Vec<Vec2> { p.frames.iter().map(|f| f.pos).collect() }
/// i번째 프레임까지의 0.1초 동안의 속도 (0번째는 멈춰 있음)
fn velocity(f: &[Frame], i: usize) -> Vec2 { let (p, q) = (f[i].pos, f[i.saturating_sub(1)].pos); v2((p.x - q.x) / DT, (p.y - q.y) / DT) }
fn to_trace(slot: &str, position: &str, label: String, pos: &[Vec2]) -> PlayerTrace {
    let frames = pos.iter().enumerate().map(|(i, &p)| Frame { t: time_of(i), pos: p, speed: if i > 0 { dist(p, pos[i - 1]) / DT } else { 0.0 } }).collect();
    PlayerTrace { slot: slot.into(), position: position.into(), label: Some(label), route: None, frames }
}
fn rush_class(position: &str) -> RushClass { match position_group(position) { Some("DL") => RushClass::Interior, Some("EDGE") => RushClass::Edge, _ => RushClass::Other } }
fn def_class(position: &str) -> DefClass { match position_group(position) { Some("DL" | "EDGE") => DefClass::Front, Some("LB") => DefClass::Lb, _ => DefClass::Back } }

/// 루트를 뛰는 선수를 경기장 안에 둔다 (N41).
fn keep_in_bounds(p: &mut PlayerTrace, margin: f64, goal_y: Option<f64>) {
    let top = goal_y.map_or(f64::INFINITY, |g| g + 10.0 - margin);
    let mut prev: Option<Vec2> = None;
    for f in &mut p.frames {
        let pos = v2(js::min(NFL_FIELD.width - margin, js::max(margin, f.pos.x)), js::min(top, f.pos.y));
        if pos != f.pos { *f = Frame { t: f.t, pos, speed: prev.map_or(f.speed, |q| dist(pos, q) / DT) }; }
        prev = Some(pos);
    }
}

/// QB가 읽는 리시버: 던질 수 있게 되는 시각과, 예상 거리의 오차 (플레이 동안 같은 값)
struct Target<'a> { slot: &'a str, rec: &'a [Frame], ready: f64, misread: f64 }
/// 지금 던진다면: 도착 프레임, 도착점, 경기장 밖인가, 도착 순간의 거리, 가장 가까운 수비수가 지역 수비인데 리시버가 달려 올라가는가, 대인 수비인가
struct Throw { j: usize, aim: Vec2, out: bool, separation: f64, run_up: bool, man: bool }
/// 던지는 판단이 읽는 것. defenders는 대인 수비수 n_man명이 먼저, 그다음이 지역 수비수이고, lims는 그 차례의 운동 한계.
struct Scene<'a> { opt: &'a PassPlayOptions<'a>, n: usize, qb: &'a [Frame], n_man: usize, lims: Vec<MotionLimits> }
impl Scene<'_> {
    fn separation(&self, defenders: &[PlayerTrace], rec: &[Frame], i: usize) -> f64 { js::min_of(defenders.iter().map(|d| dist(d.frames[i].pos, rec[i].pos))) }
    /// 공이 i번째 프레임에 떠서 j번째에 aim에 닿을 때 수비수 m의 궤적
    fn react(&self, m: usize, d: &PlayerTrace, aim: Vec2, target: Vec2, i: usize, j: usize, rule: &BallRule) -> Vec<Vec2> {
        let f = &d.frames;
        break_on_ball(f[i].pos, velocity(f, i), aim, target, j - i, &self.lims[m], &rule.of(m < self.n_man), Some(&|k| f[(i + k).min(self.n - 1)].pos))
    }
    fn throw(&self, defenders: &[PlayerTrace], rec: &[Frame], i: usize) -> Throw {
        let (rules, last, from) = (self.opt.rules, self.n - 1, self.qb[i].pos);
        let mut j = (i + 1).min(last);
        for _ in 0..5 { j = (i + js::max(1.0, js::round(air_time(dist(from, rec[j].pos), &rules.qb_rule) / DT)) as usize).min(last); }
        let aim = rec[j].pos;
        let (mut separation, mut near) = (f64::INFINITY, None);
        for (m, d) in defenders.iter().enumerate() {
            let guess = if rules.qb_rule.foresee == Some(Foresee::Drift) {
                let (p, q, k) = (d.frames[i].pos, d.frames[i.saturating_sub(1)].pos, (j - i) as f64);
                v2(p.x + (p.x - q.x) * k, p.y + (p.y - q.y) * k)
            } else { *self.react(m, d, aim, rec[i].pos, i, j, &rules.ball_rule).last().unwrap() };
            let s = dist(guess, aim);
            if s.is_nan() { (separation, near) = (s, None); break; } // 자바스크립트의 Math.min은 하나라도 NaN이면 NaN이고, indexOf는 NaN을 찾지 못한다
            if s < separation { separation = s; near = Some(m); }
        }
        let man = near.is_some_and(|m| m < self.n_man);
        let out = rules.qb_rule.field_check == Some(true) && (aim.x <= 0.0 || aim.x >= NFL_FIELD.width || self.opt.goal_y.is_some_and(|g| aim.y >= g + 10.0));
        Throw { j, aim, out, separation, run_up: near.is_some() && !man && (aim.y - rec[j - 1].pos.y) / DT > RUN_UP[0], man }
    }
    /// 지금 던진다면 QB가 예상하는 거리와 성공률. 도착점이 경기장 밖이면 열리지 않은 것(-1, 0)이다.
    fn view<'b>(&self, defenders: &[PlayerTrace], target: &Target<'b>, i: usize) -> ReadView<'b> {
        let rule = &self.opt.rules.qb_rule;
        let base = ReadView { slot: target.slot, ready_time: Some(target.ready), ..Default::default() };
        let to = (rule.anticipate || rule.field_check == Some(true) || rule.p_open.is_some()).then(|| self.throw(defenders, target.rec, i));
        if to.as_ref().is_some_and(|t| t.out) { return ReadView { separation: -1.0, p_complete: Some(0.0), ..base }; }
        let separation = match &to { Some(t) if rule.anticipate => t.separation, _ => self.separation(defenders, target.rec, i) } + target.misread;
        let Some(to) = to else { return ReadView { separation, ..base } };
        ReadView { separation, depth: Some(to.aim.y - self.opt.setup.los_y), run_up: to.run_up, man: to.man, p_complete: rule.p_open.map(|_| completion_probability(js::max(0.0, separation), rule, dist(self.qb[i].pos, to.aim))), ..base }
    }
    /// 공이 뜬 뒤 수비수 모두의 궤적. scatter가 있으면 수비수의 반응이 QB가 내다본 것과 달라진다 (react_scatter).
    fn reactions(&self, defenders: &[PlayerTrace], aim: Vec2, target: Vec2, i: usize, j: usize, scatter: Option<(f64, u32)>) -> Vec<Vec<Vec2>> {
        let rule = &self.opt.rules.ball_rule;
        let mut noise = scatter.map(|(s, seed)| (s * (j - i) as f64 * DT, Rng::new(seed ^ REACT_STREAM)));
        defenders.iter().enumerate().map(|(m, d)| {
            if let Some((s, u)) = &mut noise {
                let r = *s * (-2.0 * js::log(1.0 - u.next())).sqrt();
                let a = 2.0 * PI * u.next();
                let far = dist(d.frames[i].pos, aim) > rule.break_range; // NaN은 멀지 않은 것이다 (자바스크립트와 같게)
                if !far { return self.react(m, d, v2(aim.x + r * js::cos(a), aim.y + r * js::sin(a)), target, i, j, &BallRule { break_range: f64::INFINITY, ..*rule }); }
            }
            self.react(m, d, aim, target, i, j, rule)
        }).collect()
    }
    /// 공이 뜨면 수비수는 잠깐 뒤 도착점으로 달리고(path), 공이 도착한 뒤에는 리시버를 쫓는다.
    fn chase(&self, m: usize, d: &mut PlayerTrace, path: &[Vec2], rec: &[Frame], i: usize, j: usize) {
        let (lim, rule) = (&self.lims[m], &self.opt.rules.ball_rule);
        for k in 1..=j - i { d.frames[i + k].pos = path[k]; d.frames[i + k].speed = dist(path[k], path[k - 1]) / DT; }
        let (mut p, q) = (path[j - i], path[(j - i).saturating_sub(1)]);
        let mut v = v2((p.x - q.x) / DT, (p.y - q.y) / DT);
        for f in j + 1..self.n {
            for _ in 0..5 {
                let (dx, dy) = (rec[f].pos.x - p.x, rec[f].pos.y - p.y);
                let dd = hyp(dx, dy);
                let sp = js::min(lim.v_max, rule.gain * dd);
                (p, v) = step_toward_velocity(p, v, if dd > 1e-6 { v2((dx / dd) * sp, (dy / dd) * sp) } else { v2(0.0, 0.0) }, lim, rule.accel_scale, STEP);
            }
            d.frames[f].pos = p; d.frames[f].speed = hyp(v.x, v.y);
        }
    }
}

pub fn simulate_pass_play(play: &Play, defense: &Play, opt: &PassPlayOptions) -> Res<PassPlayResult> {
    let (rules, qb_rule, los_y) = (opt.rules, &opt.rules.qb_rule, opt.setup.los_y);
    let seed = opt.seed.map(js::to_u32);
    let SimResult { setup, dt, mut players } = simulate(play, opt.setup, opt.duration, opt.limits, Some(&rules.rule))?;
    let n = players.first().map_or(0, |p| p.frames.len());
    let slots_of = |f: fn(&Task) -> bool| play.assignments.iter().filter(|a| f(&a.task)).map(|a| a.slot.as_str()).collect::<Vec<&str>>();
    let (routes, block_slots) = (slots_of(|t| matches!(t, Task::Route(_))), slots_of(|t| matches!(t, Task::Block(_))));
    if let Some(m) = rules.in_bounds { for p in &mut players { if routes.contains(&p.slot.as_str()) { keep_in_bounds(p, m, opt.goal_y); } } }

    // QB 드롭백: 곧장 뒤로 물러나 멈춘다
    let (qb_slot, task) = play.assignments.iter().find_map(|a| match &a.task { Task::Pass(t) => Some((a.slot.as_str(), t)), _ => None }).ok_or("패스 임무(kind: pass)가 있는 선수가 없다")?;
    let qb_at = index_of(&players, qb_slot)?;
    let q0 = players[qb_at].frames[0].pos;
    let start_depth = los_y - q0.y;
    let style = if start_depth >= qb_rule.shotgun_min_depth { SnapStyle::Shotgun } else { SnapStyle::UnderCenter };
    // 이 공격 대형에 맞춰 푼 수비 (누가 누구를 맡고 어디에 서는지)
    let snap: Spots = players.iter().map(|p| (p.slot.clone(), p.frames[0].pos)).collect();
    let ResolvedDefense { man, zone, rushers: specs } = resolve_defense(defense, play, &snap, opt.setup)?;
    let kinds = rules.drop_kinds.as_ref();
    let curve = drop_kind(&task.drop).and_then(|(name, side)| Some((kinds?.curve(name, style)?, side)));
    // 핫 리드 (N54): 맡을 사람이 없는 러셔가 있으면 퀵 드롭을 하고 핫 리드만 본다
    let hot_read = kinds.and(task.hot_read.as_ref());
    // 빈 이름("")은 스키마를 통과한다. 자바스크립트처럼 핫 리드가 없는 것으로 치되, 압박을 받으면 그 이름을 보느라 던지지 못한다
    let hot_name = kinds.and_then(|_| hot_target(task, specs.len(), block_slots.len()));
    let hot = hot_name.filter(|s| !s.is_empty());
    let hot_pressure = hot_read.filter(|h| h.trigger == Some(HotTrigger::PressureTime)).and_then(|h| h.target.as_deref());
    if let Some(target) = hot_read.and_then(|h| h.target.as_deref()) && !target.is_empty() && !matches!(play.task(target), Some(Task::Route(_))) { return Err(format!("핫 리드 {target}에게 루트가 없다")); }
    let set_time;
    let qb = &mut players[qb_at];
    qb.label = Some(format!("{} drop", task.drop));
    if let (Some((curve, side)), None) = (curve, hot) { // 플레이 액션과 롤아웃: 실제에서 잰 길 (N54)
        qb.frames = drop_frames(curve, side, q0, opt.duration, DT, true);
        qb.route = Some(CompiledRoute { points: vec![q0, qb.frames[qb.frames.len() - 1].pos], stop_at_end: true, open_end: false });
        set_time = curve.read_from;
    } else {
        // 드롭의 종류를 모르는 이름과, 읽지 않기로 한 롤아웃과 플레이 액션은 5step으로 본다
        let kind = if hot.is_some() { DropKind::Quick } else { DropKind::parse(&task.drop).unwrap_or(DropKind::Step5) };
        let depth = js::max(start_depth + 0.5, qb_rule.drop_depth.of(style).of(kind));
        let route = CompiledRoute { points: vec![q0, v2(q0.x, los_y - depth)], stop_at_end: true, open_end: false };
        qb.frames = follow_path(&route, &group_limits(opt.limits, &qb.position)?, qb_rule.drop_effort.of(style), opt.duration);
        qb.route = Some(route);
        let moved = qb.frames.iter().position(|f| f.speed > 0.5);
        set_time = moved.and_then(|m| qb.frames[m + 1..].iter().find(|f| f.speed == 0.0)).map_or(opt.duration, |f| f.t);
    }
    let qb = players[qb_at].frames.clone();

    let mut defenders: Vec<PlayerTrace> = Vec::with_capacity(man.len() + zone.len());
    // 대인 수비수: 맡은 선수의 궤적을 따라간다
    for d in &man { defenders.push(to_trace(&d.slot, &d.position, format!("man on {}", d.covers), &cover_receiver(&positions(&players[index_of(&players, &d.covers)?]), d.start, &group_limits(opt.limits, &d.position)?, &rules.man_rule, opt.setup.ball_x))); }
    // 지역 수비수: 자기 구역으로 내려가며 구역에 들어온 리시버에 반응한다
    let recs = routes.iter().map(|s| Ok(positions(&players[index_of(&players, s)?]))).collect::<Res<Vec<_>>>()?;
    let fooled = task.drop == "play_action" && kinds.is_some() && hot.is_none();
    let zones = zone.iter().map(|d| {
        let role = *zone_role(&d.coverage, &d.role).ok_or_else(|| format!("{}에 없는 구역: {}", d.coverage, d.role))?;
        Ok(ZoneStart { start: d.start, role, lim: group_limits(opt.limits, &d.position)?, fake: if fooled { fake_class(&d.role).map(|c| rules.fake_rule.of(c)) } else { None } })
    }).collect::<Res<Vec<_>>>()?;
    for (d, path) in zone.iter().zip(play_zone_team(&recs, &zones, v2(opt.setup.ball_x, los_y), &rules.zone_rule)) { defenders.push(to_trace(&d.slot, &d.position, d.role.clone(), &path)); }

    // 패스 러시와 프로텍션: 블록 임무(pass_pro)를 받은 선수가 러셔를 한 명씩 맡는다
    let blockers = block_slots.iter().map(|s| index_of(&players, s)).collect::<Res<Vec<_>>>()?;
    let plan = assign_blockers(&specs.iter().map(|r| r.start).collect::<Vec<_>>(), &blockers.iter().map(|&b| players[b].frames[0].pos).collect::<Vec<_>>());
    let mut random = seed.map(Rng::new);
    let mut active = vec![false; blockers.len()];
    for &b in plan.iter().flatten() { active[b] = true; }
    let mut rs = specs.iter().zip(plan).map(|(r, blockers)| {
        let (cls, lim) = (rush_class(&r.position), group_limits(opt.limits, &r.position)?);
        Ok(Rusher { pos: r.start, vel: v2(0.0, 0.0), cls, lim, blockers, engaged: false, shed_after: random.as_mut().map(|u| draw_shed_after(cls, &rules.rush_rule, u)), engaged_time: 0.0, free: false })
    }).collect::<Res<Vec<_>>>()?;
    let mut bs = blockers.iter().map(|&b| Ok(Blocker { pos: players[b].frames[0].pos, vel: v2(0.0, 0.0), lim: group_limits(opt.limits, &players[b].position)? })).collect::<Res<Vec<_>>>()?;
    let mut rushers: Vec<PlayerTrace> = specs.iter().map(|r| to_trace(&r.slot, &r.position, "pass rush".into(), &[r.start])).collect();
    for (&b, _) in blockers.iter().zip(&active).filter(|x| *x.1) { players[b].frames.truncate(1); }
    for i in 1..n {
        let (a, b, t) = (qb[i - 1].pos, qb[i].pos, time_of(i));
        for j in 1..=5 { let j = j as f64; step_rush(&mut rs, &mut bs, v2(a.x + ((b.x - a.x) * j) / 5.0, a.y + ((b.y - a.y) * j) / 5.0), &rules.rush_rule, STEP); }
        for (tr, r) in rushers.iter_mut().zip(&rs) { tr.frames.push(Frame { t, pos: r.pos, speed: hyp(r.vel.x, r.vel.y) }); }
        for (k, b) in bs.iter().enumerate() { if active[k] { players[blockers[k]].frames.push(Frame { t, pos: b.pos, speed: hyp(b.vel.x, b.vel.y) }); } }
    }
    let beaten = rs.iter().zip(&specs).filter(|(r, _)| r.free).map(|(_, s)| s.slot.clone()).collect();

    // 읽기와 패스
    let mut misread: HashMap<&str, f64> = HashMap::new();
    if let (Some(s), Some(seed)) = (truthy(qb_rule.read_noise), seed) {
        let mut u = Rng::new(seed ^ READ_STREAM);
        for slot in &task.progression { let r = s * (-2.0 * js::log(1.0 - u.next())).sqrt(); misread.insert(slot, r * js::cos(2.0 * PI * u.next())); }
    }
    // 던질 수 있게 되는 시각: 꺾기 시작한 뒤 release_after_break. 꺾임이 없는 루트는 처음부터 가능
    let target = |slot| -> Res<Target> {
        let p = &players[index_of(&players, slot)?];
        Ok(Target { slot, rec: &p.frames, ready: break_time(&positions(p)).map_or(0.0, |b| b + qb_rule.release_after_break), misread: misread.get(slot).copied().unwrap_or(0.0) })
    };
    let targets = task.progression.iter().map(|s| target(s)).collect::<Res<Vec<_>>>()?;
    let hot = hot.map(target).transpose()?;
    let lims = defenders.iter().map(|d| group_limits(opt.limits, &d.position)).collect::<Res<Vec<_>>>()?;
    let scene = Scene { opt, n, qb: &qb, n_man: man.len(), lims };
    let (mut pressure_time, mut sack, mut pass): (Option<f64>, Option<Sack>, Option<PassOutcome>) = (None, None, None);
    let mut passed = Passed::new(); // run_skip으로 지나친 리시버
    let mut reads: Vec<Read> = vec![];
    let mut ball: Vec<Frame> = Vec::with_capacity(n);
    let at = |t: f64| js::round(t / DT) as usize;
    for i in 0..n {
        let t = time_of(i);
        if pass.is_none() && sack.is_none() {
            let (near, by) = rushers.iter().fold((f64::INFINITY, ""), |m, r| { let d = dist(r.frames[i].pos, qb[i].pos); if d < m.0 { (d, &r.slot) } else { m } });
            if near < rules.rush_rule.pressure_radius && pressure_time.is_none() { pressure_time = Some(t); }
            if near < rules.rush_rule.sack_radius { sack = Some(Sack { t, by: by.into() }); }
            if sack.is_none() {
                let pressed = pressure_time.is_some_and(|p| t >= p + qb_rule.pressure_release - 1e-9);
                let mut views = vec![];
                let (mut to, mut looking, mut reason);
                if let Some(h) = &hot {
                    // 핫 리드만 본다: 퀵 드롭을 마쳤고, 그 리시버가 던질 수 있게 되었거나 러셔가 HOT_RUSHER 안에 들었으면, 열렸는지 묻지 않고 던진다 (경기장 밖이면 기다린다)
                    let go = t >= set_time - 1e-9 && (t >= h.ready - 1e-9 || near <= HOT_RUSHER) && !scene.throw(&defenders, h.rec, i).out;
                    (to, looking, reason) = (go.then_some(h.slot), h.slot, PassReason::Open);
                } else {
                    if t >= set_time || pressed { views = targets.iter().map(|x| scene.view(&defenders, x, i)).collect(); } // 그 전에는 아무도 보지 않는다
                    let d = decide_read(t, set_time, &task.progression, &views, qb_rule, &mut passed);
                    (to, looking, reason) = (d.throw_to.filter(|s| !s.is_empty()), d.looking, if d.reason == ReadReason::LastRead { PassReason::LastRead } else { PassReason::Open });
                }
                // 압박을 받으면 읽기를 멈추고, pressure_release 뒤에 그때 가장 열린 리시버에게 던진다
                if to.is_none() && pressed {
                    looking = hot.as_ref().map(|h| h.slot).or(hot_name).or(hot_pressure).unwrap_or_else(|| {
                        let key = |v: &ReadView| if qb_rule.p_open.is_some() { v.p_complete.unwrap() } else { v.separation };
                        let mut left = unpassed(&views, &passed);
                        left.sort_by(|a, b| js::cmp(key(b), key(a)));
                        left[0].slot
                    });
                    (to, reason) = (Some(looking).filter(|s| !s.is_empty()), PassReason::Pressure);
                }
                if t >= set_time && reads.last().is_none_or(|r| r.looking != looking) { reads.push(Read { t, looking: looking.into() }); }
                if let Some(slot) = to {
                    // QB는 루트를 알고 있으므로, 공이 도착할 때 리시버가 있을 곳으로 던진다
                    let rec = &players[index_of(&players, slot)?].frames;
                    let separation_at_throw = scene.separation(&defenders, rec, i);
                    let Throw { j, aim, out, separation: predicted_separation, .. } = scene.throw(&defenders, rec, i);
                    let paths = scene.reactions(&defenders, aim, rec[i].pos, i, j, truthy(qb_rule.react_scatter).zip(seed));
                    for (m, d) in defenders.iter_mut().enumerate() { scene.chase(m, d, &paths[m], rec, i, j); }
                    let (sep, air) = (scene.separation(&defenders, rec, j), dist(qb[i].pos, aim));
                    let catchable = !out && (j < n - 1 || dist(rec[j].pos, aim) <= qb_rule.catch_radius);
                    let completion = if catchable { completion_probability(sep, qb_rule, air) } else { 0.0 };
                    let interception = if out { 0.0 } else { interception_probability(sep, qb_rule, air) };
                    let result = random.as_mut().map(|r| { let u = r.next(); if u < interception { PassEnd::Intercepted } else if u < interception + completion { PassEnd::Complete } else { PassEnd::Incomplete } });
                    pass = Some(PassOutcome { target: slot.into(), reason, throw_time: t, arrive_time: time_of(j), aim, air_yards: air, separation_at_throw, separation_at_arrival: sep, predicted_separation, interception_probability: interception, result, catchable, completion_probability: completion });
                }
            }
        }
        let mut pos = qb[sack.as_ref().map_or(i, |s| at(s.t))].pos;
        if let Some(p) = &pass && t > p.throw_time {
            let (from, u) = (qb[at(p.throw_time)].pos, js::min(1.0, (t - p.throw_time) / (p.arrive_time - p.throw_time)));
            pos = if t >= p.arrive_time { players[index_of(&players, &p.target)?].frames[i].pos } else { v2(from.x + (p.aim.x - from.x) * u, from.y + (p.aim.y - from.y) * u) };
        }
        let speed = ball.last().map_or(0.0, |b| dist(pos, b.pos) / DT);
        ball.push(Frame { t, pos, speed });
    }

    let mut after_catch = None;
    if let (Some(p), Some(rule), Some(seed)) = (&pass, &rules.after_catch_rule, seed) && p.result == Some(PassEnd::Complete) {
        let (j, goal_y) = (at(p.arrive_time), opt.goal_y.map(|g| g - los_y));
        let body = |p: &PlayerTrace| -> Res<Mover> { let b = p.frames[j].pos; Ok(Mover { pos: v2(b.x, b.y - los_y), vel: velocity(&p.frames, j), lim: group_limits(opt.limits, &p.position)? }) };
        let carrier = body(&players[index_of(&players, &p.target)?])?;
        let scene = CatchScene {
            carrier, mates: players.iter().filter(|q| q.slot != p.target && q.slot != qb_slot).map(body).collect::<Res<_>>()?,
            defenders: defenders.iter().chain(&rushers).map(|q| Ok((body(q)?, def_class(&q.position)))).collect::<Res<_>>()?, x_min: Some(0.0), x_max: Some(NFL_FIELD.width), goal_y,
        };
        let run = simulate_after_catch(&scene, rule, Some(&mut Rng::new(seed ^ CATCH_STREAM)), CATCH_DURATION, STEP);
        after_catch = Some(AfterCatch { gain: js::min(goal_y.unwrap_or(f64::INFINITY), carrier.pos.y + run.yards), run });
    }
    Ok(PassPlayResult { setup, dt, players, defenders, rushers, ball, set_time, pass, reads, pressure_time, sack, beaten, after_catch })
}
