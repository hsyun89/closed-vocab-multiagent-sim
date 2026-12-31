//! 의도 시험: 작전을 바꾸면 결과가 코치가 예상하는 방향으로 바뀌는지 본다 (intent.ts). 기대와 통과 기준은 docs/intent_tests.md에 먼저 적혀 있고, 여기서는 그 기준을 그대로 계산한다.
//! 명령줄은 bin/intent.rs에 있다.
use crate::{engine::*, js, js::{hyp, to_fixed, Rng}, kinematics::Limits, passplay::*, redraw::{redrawn, sensitivity, Drawing}, runplay::RunPlayResult, sim::*, stats::mean, types::*, validate::load_play};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::HashMap, rc::Rc, sync::LazyLock};

static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
fn ctx() -> PlayContext<'static> { PlayContext::new(SETUP, &LIMITS) }
pub const N_RUN: usize = 1000;
pub const N_PASS: usize = 400;
pub const R10_DRAWINGS: usize = 400;
const R10_SEEDS: usize = 25;
const X4_DRAWINGS: usize = 20;
const X4_SEEDS: usize = 300;
const OL: [&str; 5] = ["LT", "LG", "C", "RG", "RT"];

/// 시험을 돌리는 조건. seed_base를 바꾸면 같은 시험을 다른 시드 묶음으로 돌린다 (잡음의 크기를 잴 때).
#[derive(Clone, Copy, Debug)]
pub struct IntentOptions {
    pub seed_base: f64,
    /// --gun-back=play_side: 예제 런의 러닝백을 2026-12-15까지의 자리(쿼터백의 플레이 쪽 1.5야드)에 세운다 (N21의 견주는 측정)
    pub old_back: bool,
    /// --r10-one: R10을 2026-12-30까지의 방식(그린 그대로의 그림 한 장 × 시드 1,000)으로 판정한다
    pub r10_one: bool,
    /// --p11-throw: P11의 거리를 공이 닿을 때가 아니라 던지는 순간에 잰다 (N80)
    pub p11_throw: bool,
    /// N63: 패스 시험의 공격과 수비를 모두 ±0.1야드 다시 그린 그림의 번호 (없으면 그린 그대로). 뒤집은 작전을 견주는 시험에는 쓰지 않는다
    pub drawing: Option<u32>,
    /// N63: 패스 시험의 공을 필드 가운데에서 오른쪽으로 옮기는 거리(야드)
    pub ball_dx: f64,
}
impl Default for IntentOptions { fn default() -> Self { IntentOptions { seed_base: 7919.0, old_back: false, r10_one: false, p11_throw: false, drawing: None, ball_dx: 0.0 } } }
/// drawing과 ball_dx를 읽을 수 있는 시험 (타깃의 몫만 보는 것).
pub const DRAWN_TESTS: [&str; 6] = ["P1", "P2", "P3", "P4", "P5", "P6"];

/// examples/의 작전.
pub fn example(name: &str, old_back: bool) -> Res<Play> {
    let mut p = load_play(root().join(format!("examples/{name}.json")))?;
    if old_back { for q in &mut p.formation.players { let a = &mut q.align; if q.slot == "F" && a.anchor == Anchor::Slot && a.anchor_slot.as_deref() == Some("QB") && a.dx == -2.5 { a.dx = 1.5; } } }
    Ok(p)
}

// ---- 작전을 바꾸는 도구 ----
/// 작전을 복사해 고친다.
pub fn edit(play: &Play, f: impl FnOnce(&mut Play)) -> Play { let mut p = play.clone(); f(&mut p); p }
fn task<'a>(p: &'a mut Play, slot: &str) -> &'a mut Task { p.assignments.iter_mut().find(|a| a.slot == slot).map(|a| &mut a.task).unwrap_or_else(|| panic!("임무가 없는 선수: {slot}")) }
fn align<'a>(p: &'a mut Play, slot: &str) -> &'a mut AnchoredPoint { p.formation.players.iter_mut().find(|q| q.slot == slot).map(|q| &mut q.align).unwrap_or_else(|| panic!("대형에 없는 선수: {slot}")) }
fn pass_task<'a>(p: &'a mut Play, slot: &str) -> &'a mut PassTask { match task(p, slot) { Task::Pass(t) => t, _ => panic!("pass 임무가 아님: {slot}") } }
fn at_ball(dx: f64, dy: f64) -> AnchoredPoint { AnchoredPoint { anchor: Anchor::Ball, anchor_slot: None, opponent: None, dx, dy } }

fn swap_lr(s: &str) -> String {
    let (mut out, mut rest) = (String::new(), s);
    while let Some(i) = rest.find("left").into_iter().chain(rest.find("right")).min() {
        out.push_str(&rest[..i]);
        let (from, to) = if rest[i..].starts_with("left") { ("left", "right") } else { ("right", "left") };
        out.push_str(to);
        rest = &rest[i + from.len()..];
    }
    out + rest
}
/// 상대의 번호의 좌우: L1 ↔ R1. B1처럼 좌우가 없는 번호는 그대로.
fn swap_code(s: &str) -> String {
    match s.as_bytes() { [c @ (b'L' | b'R'), d, ..] if d.is_ascii_digit() => format!("{}{}", if *c == b'L' { 'R' } else { 'L' }, &s[1..]), _ => s.into() }
}
fn mirror_point(a: &mut AnchoredPoint) {
    use Anchor::*;
    a.anchor = match a.anchor {
        Opponent => { a.opponent = a.opponent.as_deref().map(swap_code); return; } // dx는 안쪽이 +라서 그대로다
        HashLeft => HashRight, HashRight => HashLeft, NumbersLeft => NumbersRight, NumbersRight => NumbersLeft, SidelineLeft => SidelineRight, SidelineRight => SidelineLeft, same => same,
    };
    a.dx = -a.dx;
}
/// 좌우를 뒤집은 작전. 정렬, 블록 방향, 겨냥점, 맡는 상대의 번호, 구역 이름을 모두 뒤집는다. 루트는 "바깥"이 공에서 먼 쪽이라 저절로 뒤집힌다.
/// 선수 이름(slot)은 그대로다: 뒤집은 작전의 Z는 원래 Z의 거울상이다. 한계는 intent.ts의 mirrorPlay에 적혀 있다.
pub fn mirror_play(play: &Play) -> Play {
    edit(play, |p| {
        for q in &mut p.formation.players { mirror_point(&mut q.align); }
        for a in &mut p.assignments {
            match &mut a.task {
                Task::Block(t) => t.direction = t.direction.as_deref().map(swap_lr),
                Task::Carry(t) => if let Some(q) = &mut t.aim_point { mirror_point(q); },
                Task::Pass(t) => t.drop = swap_lr(&t.drop),
                Task::CoverMan { target } => *target = swap_code(target),
                Task::CoverZone { zone, .. } => *zone = swap_lr(zone),
                Task::Route(_) | Task::Rush {} => {}
            }
        }
    })
}

// ---- 여러 시드로 돌려 재는 것 ----
fn median(a: &[f64]) -> f64 {
    let mut s = a.to_vec();
    s.sort_by(|x, y| js::cmp(*x, *y));
    if s.is_empty() { f64::NAN } else { (s[(s.len() - 1) / 2] + s[s.len() / 2]) / 2.0 }
}
/// f가 참인 비율. 비면 NaN.
fn share<T>(a: impl IntoIterator<Item = T>, f: impl Fn(T) -> bool) -> f64 { let (mut k, mut n) = (0, 0); for x in a { n += 1; k += f(x) as usize; } k as f64 / n as f64 }
fn at(tr: &PlayerTrace, t: f64) -> Vec2 { tr.frames[(tr.frames.len() - 1).min(js::round(t / 0.1) as usize)].pos }
fn trace<'a>(list: &'a [PlayerTrace], slot: &str) -> Res<&'a PlayerTrace> { list.iter().find(|p| p.slot == slot).ok_or_else(|| format!("선수가 없음: {slot}")) }

/// cross_x: 볼캐리어가 스크리미지 라인을 넘는 순간의 좌우 위치(공 기준, 오른쪽 +). 못 넘으면 쓰러진 곳이고 cross_t가 없다.
#[derive(Clone, Debug)]
pub struct RunSample { pub r: RunPlayResult, pub gain: f64, pub cross_x: f64, pub cross_t: Option<f64> }
fn crossing(r: &RunPlayResult) -> Res<(f64, Option<f64>)> {
    let f = &trace(&r.players, &r.carrier)?.frames;
    Ok(match f.iter().enumerate().position(|(i, fr)| i as f64 * 0.1 >= r.handoff_time && fr.pos.y >= SETUP.los_y) {
        None | Some(0) => (f[f.len() - 1].pos.x - SETUP.ball_x, (r.gain > 0.0).then_some(r.end_time)), // 궤적은 0.1초 간격이라 마지막 0.1초 안에 넘은 경우는 끝난 시각으로 친다
        Some(k) => {
            let (a, b) = (f[k - 1].pos, f[k].pos);
            let u = if b.y == a.y { 1.0 } else { (SETUP.los_y - a.y) / (b.y - a.y) };
            (a.x + (b.x - a.x) * u - SETUP.ball_x, Some(js::fix(k as f64 * 0.1, 1)))
        }
    })
}
fn run_sample(mut r: RunPlayResult) -> Res<RunSample> {
    let (cross_x, cross_t) = crossing(&r)?;
    // 시험이 읽는 프레임은 2.5초와 스크리미지 라인을 넘은 시각까지뿐이다. 그 뒤는 버린다 (메모리)
    let keep = js::round(js::max(2.5, cross_t.unwrap_or(2.5)) / 0.1) as usize + 1;
    for p in r.players.iter_mut().chain(&mut r.defenders) { p.frames.truncate(keep); p.frames.shrink_to_fit(); }
    Ok(RunSample { gain: r.gain, cross_x, cross_t, r })
}
fn gains(rs: &[RunSample]) -> Vec<f64> { rs.iter().map(|s| s.gain).collect() }
fn crosses(rs: &[RunSample]) -> f64 { median(&rs.iter().map(|s| s.cross_x).collect::<Vec<_>>()) }
fn thrown(rs: &[PassPlayResult]) -> impl Iterator<Item = (&PassPlayResult, &PassOutcome)> { rs.iter().filter_map(|r| r.pass.as_ref().map(|p| (r, p))) }
fn caught<'a>(rs: &'a [PassPlayResult], slots: &'a [&str]) -> impl Iterator<Item = &'a PassPlayResult> { thrown(rs).filter(|(_, p)| p.result == Some(PassEnd::Complete) && slots.contains(&p.target.as_str())).map(|(r, _)| r) }
fn target_share(rs: &[PassPlayResult], slots: &[&str]) -> f64 { share(thrown(rs), |(_, p)| slots.contains(&p.target.as_str())) }
fn throw_time(rs: &[PassPlayResult]) -> f64 { mean(&thrown(rs).map(|(_, p)| p.throw_time).collect::<Vec<_>>()) }
fn pct(x: f64) -> String { format!("{}%", to_fixed(100.0 * x, 0)) }
fn yd(x: f64) -> String { format!("{}야드", to_fixed(x, 1)) }

/// 시험 하나의 판정과 잰 값.
#[derive(Clone, Debug, PartialEq)]
pub struct Verdict { pub pass: bool, pub measured: String }
fn verdict(pass: bool, measured: String) -> Res<Verdict> { Ok(Verdict { pass, measured }) }

// ---- 오래 걸리는 두 시험(R10, X4)의 조각. 그림마다 난수의 줄기가 따로라 어디서 나누어 돌려도 같은 값이다 ----
/// 그림 하나: 공격과 수비를 ±0.1야드 다시 그린다.
fn redraw_pair(off: &Play, def: &Play, seed: f64) -> Res<(Play, Play)> {
    let mut r = Rng::of(seed);
    let a = redrawn(off, 0.1, &mut r, |_| true, None)?;
    Ok((a, redrawn(def, 0.1, &mut r, |_| true, Some(off))?))
}
/// R10의 그림 from번부터 to번(보통 0, R10_DRAWINGS) 앞까지의 야드.
pub fn r10_gains(engine: &RuleEngine, opt: &IntentOptions, from: usize, to: usize) -> Res<Vec<f64>> {
    let (iz, c1) = (example("inside_zone", opt.old_back)?, example("defense_man_free", opt.old_back)?);
    let g: Vec<Vec<f64>> = (from..to).into_par_iter().map(|i| {
        let (a, b) = redraw_pair(&iz, &c1, (3.0 * 1000003.0 + i as f64) * 2654435761.0 + 31.0)?;
        (0..R10_SEEDS).map(|k| Ok(engine.run_play(&a, &b, &ctx(), Some(opt.seed_base + 1e6 + (i * R10_SEEDS + k) as f64))?.gain)).collect()
    }).collect::<Res<_>>()?;
    Ok(g.concat())
}
fn ordinary_run(g: &[f64], mean_text: impl Fn(f64) -> String) -> Verdict {
    let (m, t) = (mean(g), share(g, |x| *x >= 10.0));
    Verdict { pass: (3.0..=6.0).contains(&m) && t <= 0.15, measured: format!("평균 {}, 10야드 이상 {}", mean_text(m), pct(t)) }
}
pub fn r10_verdict(g: &[f64]) -> Verdict { ordinary_run(g, |m| format!("{}야드 (다시 그린 그림 {R10_DRAWINGS}장)", to_fixed(m, 2))) }
/// X4의 칸 c (런 셋 × 수비 셋의 차례로 0~8)의 그림 20장.
pub fn x4_cell(engine: &RuleEngine, opt: &IntentOptions, c: usize) -> Res<Vec<Drawing>> {
    let (o, d) = (example(["inside_zone", "outside_zone", "power"][c / 3], opt.old_back)?, example(["defense_cover3", "defense_cover2", "defense_man_free"][c % 3], opt.old_back)?);
    (0..X4_DRAWINGS).into_par_iter().map(|g| {
        let (a, b) = redraw_pair(&o, &d, ((c as f64 + 1.0) * 1000003.0 + g as f64) * 2654435761.0 + 31.0)?;
        let y: Vec<f64> = (0..X4_SEEDS).into_par_iter().map(|k| Ok(engine.run_play(&a, &b, &ctx(), Some(opt.seed_base + 1e6 + (g * X4_SEEDS + k) as f64))?.gain)).collect::<Res<_>>()?;
        let m = mean(&y);
        Ok(Drawing { n: X4_SEEDS, mean: m, var: js::sum(y.iter().map(|x| (x - m) * (x - m))) / (X4_SEEDS as f64 - 1.0), loss: share(&y, |x| *x <= 0.0) })
    }).collect()
}
pub fn x4_verdict(cells: &[Vec<Drawing>]) -> Verdict {
    let q = sensitivity(cells);
    Verdict { pass: q.s <= 0.18, measured: format!("그림에 따른 평균 야드의 표준편차 {}야드, 0야드 이하 {}%p", to_fixed(q.s, 2), to_fixed(100.0 * q.sl, 1)) }
}

// ---- 시험 ----
/// 엔진 하나와 예제 작전들, 그리고 이미 돌린 (작전, 수비)의 결과. 시험들이 같은 시뮬레이션을 나눠 쓴다.
struct Bench<'e> {
    engine: &'e RuleEngine, opt: IntentOptions, run_cache: RefCell<HashMap<String, Rc<[RunSample]>>>, pass_cache: RefCell<HashMap<String, Rc<[PassPlayResult]>>>,
    iz: Play, oz: Play, power: Play, smash: Play, curl: Play, slant: Play, verts: Play, c1: Play, c2: Play, c3: Play,
}
fn key(play: &Play, defense: &Play) -> String { serde_json::to_string(&(play, defense)).unwrap() }
impl<'e> Bench<'e> {
    fn new(engine: &'e RuleEngine, opt: IntentOptions) -> Res<Self> {
        let ex = |name| example(name, opt.old_back);
        Ok(Bench { engine, opt, run_cache: RefCell::default(), pass_cache: RefCell::default(), iz: ex("inside_zone")?, oz: ex("outside_zone")?, power: ex("power")?, smash: ex("smash")?, curl: ex("curl_flat")?, slant: ex("slant_flat")?, verts: ex("four_verticals")?,
            c1: ex("defense_man_free")?, c2: ex("defense_cover2")?, c3: ex("defense_cover3")? })
    }
    fn runs(&self, play: &Play, defense: &Play) -> Res<Rc<[RunSample]>> {
        let key = key(play, defense);
        if let Some(r) = self.run_cache.borrow().get(&key) { return Ok(r.clone()); }
        let (engine, base) = (self.engine, self.opt.seed_base);
        let out: Vec<RunSample> = (0..N_RUN).into_par_iter().map(|k| run_sample(engine.run_play(play, defense, &ctx(), Some(base + k as f64))?)).collect::<Res<_>>()?;
        Ok(self.run_cache.borrow_mut().entry(key).or_insert(out.into()).clone())
    }
    fn passes(&self, play: &Play, defense: &Play) -> Res<Rc<[PassPlayResult]>> {
        let key = key(play, defense);
        if let Some(r) = self.pass_cache.borrow().get(&key) { return Ok(r.clone()); }
        let (engine, base) = (self.engine, self.opt.seed_base);
        let drawn = self.opt.drawing.map(|d| redraw_pair(play, defense, (d as f64 + 1.0) * 7368787.0 + 63.0)).transpose()?;
        let (play, defense) = drawn.as_ref().map_or((play, defense), |(a, b)| (a, b));
        let ctx = PlayContext::new(FieldSetup { ball_x: SETUP.ball_x + self.opt.ball_dx, ..SETUP }, &LIMITS);
        let out: Vec<PassPlayResult> = (0..N_PASS).into_par_iter().map(|k| engine.pass_play(play, defense, &ctx, Some(base + k as f64))).collect::<Res<_>>()?;
        Ok(self.pass_cache.borrow_mut().entry(key).or_insert(out.into()).clone())
    }
    /// 라인 다섯 명이 1.0초 뒤까지 오른쪽으로 간 거리의 평균 (LT~RT).
    fn lateral_at_1s(&self, play: &Play) -> Res<Vec<f64>> {
        let rs = self.runs(play, &self.c3)?;
        OL.iter().map(|s| Ok(mean(&rs.iter().map(|q| { let p = trace(&q.r.players, s)?; Ok(at(p, 1.0).x - p.frames[0].pos.x) }).collect::<Res<Vec<_>>>()?))).collect()
    }
    /// X1~X3: 예제 런을 예제 수비 셋에 돌렸을 때 0야드 이하로 끝나는 런이 실제(16~25%)와 같은 자릿수여야 한다.
    fn loss(&self, play: &Play) -> Res<Verdict> {
        let a = [("Cover 3", &self.c3), ("Cover 2", &self.c2), ("Cover 1", &self.c1)].into_iter().map(|(name, def)| Ok((name, share(&*self.runs(play, def)?, |s| s.gain <= 0.0)))).collect::<Res<Vec<_>>>()?;
        verdict(a.iter().all(|o| (0.05..=0.3).contains(&o.1)), format!("0야드 이하: {}", a.iter().map(|o| format!("{} {}", o.0, pct(o.1))).collect::<Vec<_>>().join(", ")))
    }
}

/// 번호, 제목, 재고 판정하는 법.
struct IntentTest { id: &'static str, title: &'static str, run: fn(&Bench) -> Res<Verdict> }
const HOOKS: [&str; 2] = ["W", "M"];
const OUTSIDE: [&str; 2] = ["X", "Z"];
const NO_CATCH_RUN: &str = "잡은 뒤의 전진이 없음 (기능 없음)";
static INTENT: [IntentTest; 27] = [
    IntentTest { id: "R1", title: "Inside Zone을 좌우로 뒤집어도 같은 플레이", run: |b| {
        let (p, q) = (b.runs(&b.iz, &b.c3)?, b.runs(&mirror_play(&b.iz), &mirror_play(&b.c3))?);
        let (dg, dx) = ((mean(&gains(&p)) - mean(&gains(&q))).abs(), (crosses(&p) + crosses(&q)).abs());
        verdict(dg <= 0.5 && dx <= 0.5, format!("평균 야드의 차 {}, 넘는 지점 중앙값의 합 {}", yd(dg), yd(dx)))
    } },
    IntentTest { id: "R2", title: "겨냥점을 3야드 옮기면 구멍이 따라간다", run: |b| {
        let moved = edit(&b.iz, |p| match task(p, "F") { Task::Carry(CarryTask { aim_point: Some(a), .. }) => a.dx += 3.0, _ => panic!("겨냥점이 없음") });
        let d = crosses(&b.runs(&moved, &b.c3)?) - crosses(&b.runs(&b.iz, &b.c3)?);
        verdict(d >= 1.5, format!("넘는 지점 중앙값이 {} 오른쪽으로", yd(d)))
    } },
    IntentTest { id: "R3", title: "Outside Zone에서 라인 다섯 명이 옆걸음한다", run: |b| {
        let (o, i) = (b.lateral_at_1s(&b.oz)?, b.lateral_at_1s(&b.iz)?);
        let d = mean(&o) - mean(&i);
        verdict(o.iter().all(|x| *x >= 0.5) && d >= 0.5, format!("1.0초 뒤 오른쪽 이동: Outside Zone {} (LT~RT), 평균이 Inside Zone보다 {} 큼", o.iter().map(|x| to_fixed(*x, 1)).collect::<Vec<_>>().join(" / "), yd(d)))
    } },
    IntentTest { id: "R4", title: "Outside Zone은 더 바깥으로 달린다", run: |b| {
        let d = crosses(&b.runs(&b.oz, &b.c3)?) - crosses(&b.runs(&b.iz, &b.c3)?);
        verdict(d >= 2.0, format!("넘는 지점 중앙값이 {} 바깥", yd(d)))
    } },
    IntentTest { id: "R5", title: "Inside Zone에는 컷백이 있고 Power에는 드물다", run: |b| {
        let back = |play| Ok::<_, String>(share(b.runs(play, &b.c3)?.iter().filter(|s| s.cross_t.is_some()), |s| s.cross_x < 0.0));
        let (x, y) = (back(&b.iz)?, back(&b.power)?);
        verdict(x >= 0.1 && x - y >= 0.05, format!("스크리미지 라인을 넘은 런 중 센터 반대쪽으로 넘은 비율: Inside Zone {}, Power {}", pct(x), pct(y)))
    } },
    IntentTest { id: "R6", title: "Power에서 반대쪽 가드가 풀한다", run: |b| {
        let rs = b.runs(&b.power, &b.c3)?;
        // 런의 궤적은 플레이가 끝나면 멈춘다. 2.0초까지 이어진 플레이만 본다
        let live = rs.iter().filter(|s| s.r.end_time >= 2.0 - 1e-9).map(|s| Ok(at(trace(&s.r.players, "LG")?, 2.0).x - SETUP.ball_x)).collect::<Res<Vec<_>>>()?;
        let a = share(&live, |x| *x >= 2.0);
        verdict(a >= 0.9, format!("2.0초까지 이어진 플레이 {}개 중 LG가 공보다 2야드 이상 오른쪽인 비율 {}", live.len(), pct(a)))
    } },
    IntentTest { id: "R7", title: "Power에서 풀한 가드가 엔드를 킥아웃한다", run: |b| {
        let near = b.runs(&b.power, &b.c3)?.iter().map(|RunSample { r, cross_t, .. }| {
            let t = js::min(cross_t.unwrap_or(2.5), r.end_time);
            let re = at(trace(&r.defenders, "RE")?, t);
            let mut best = (f64::INFINITY, "");
            for p in r.players.iter().filter(|p| p.slot != r.carrier && p.position != "QB") { let q = at(p, t); let d = hyp(q.x - re.x, q.y - re.y); if d < best.0 { best = (d, &p.slot); } }
            Ok(best.1 == "LG")
        }).collect::<Res<Vec<_>>>()?;
        let a = share(near, |x| x);
        verdict(a >= 0.7, format!("RE에 가장 가까운 블로커가 LG인 시드 {}", pct(a)))
    } },
    IntentTest { id: "R8", title: "Power의 구멍은 다운 블록과 킥아웃 사이", run: |b| {
        let m = crosses(&b.runs(&b.power, &b.c3)?);
        verdict((1.5..=5.0).contains(&m), format!("넘는 지점 중앙값 {}{}", if m >= 0.0 { "+" } else { "" }, yd(m)))
    } },
    IntentTest { id: "R9", title: "박스에 수비수를 더 넣으면 덜 나간다", run: |b| {
        let loaded = edit(&b.c3, |p| { *align(p, "N") = at_ball(-6.0, 3.0); *align(p, "SS") = at_ball(6.0, 3.0); });
        let d = mean(&gains(&b.runs(&b.iz, &b.c3)?)) - mean(&gains(&b.runs(&b.iz, &loaded)?));
        verdict(d >= 0.5, format!("평균 야드가 {} 줄어듦", yd(d)))
    } },
    // 다시 그린 그림(±0.1야드) 여러 장의 평균 (N50). 그림의 번호와 시드는 X4의 같은 칸(Inside Zone 대 Cover 1)과 같은 식
    IntentTest { id: "R10", title: "Inside Zone 대 Cover 1은 보통의 런", run: |b| Ok(if b.opt.r10_one { ordinary_run(&gains(&b.runs(&b.iz, &b.c1)?), yd) } else { r10_verdict(&r10_gains(b.engine, &b.opt, 0, R10_DRAWINGS)?) }) },
    IntentTest { id: "R11", title: "블록 임무를 지운 가드는 막지 않는다", run: |b| {
        let without = edit(&b.iz, |p| p.assignments.retain(|a| a.slot != "RG"));
        let d = mean(&gains(&b.runs(&b.iz, &b.c3)?)) - mean(&gains(&b.runs(&without, &b.c3)?));
        verdict(d >= 0.5, format!("평균 야드가 {} 줄어듦", yd(d)))
    } },
    IntentTest { id: "P1", title: "Smash는 Cover 2에서 코너 루트로 간다", run: |b| {
        let (x, y) = (target_share(&b.passes(&b.smash, &b.c2)?, &["Y", "H"]), target_share(&b.passes(&b.smash, &b.c3)?, &["Y", "H"]));
        verdict(x - y >= 0.3, format!("코너 루트 비율: Cover 2 {}, Cover 3 {}", pct(x), pct(y)))
    } },
    IntentTest { id: "P2", title: "Smash 대 Cover 3은 Hitch로 간다", run: |b| {
        let rs = b.passes(&b.smash, &b.c3)?;
        let (h, f) = (target_share(&rs, &OUTSIDE), target_share(&rs, &["F"]));
        verdict(h > f, format!("Hitch {}, 체크다운 {}", pct(h), pct(f)))
    } },
    IntentTest { id: "P3", title: "Curl-Flat 대 Cover 3은 Curl이나 Out으로 간다", run: |b| {
        let a = target_share(&b.passes(&b.curl, &b.c3)?, &["X", "Z", "H", "Y"]);
        verdict(a >= 0.8, format!("Curl과 Out {}", pct(a)))
    } },
    IntentTest { id: "P4", title: "Four Verticals 대 Cover 3은 Seam으로 간다", run: |b| {
        let a = target_share(&b.passes(&b.verts, &b.c3)?, &["H", "Y"]);
        verdict(a >= 0.5, format!("Seam {}", pct(a)))
    } },
    IntentTest { id: "P5", title: "Four Verticals 대 Cover 2는 수직 루트로 간다", run: |b| {
        let a = target_share(&b.passes(&b.verts, &b.c2)?, &["X", "Z", "H", "Y"]);
        verdict(a >= 0.4, format!("수직 루트 {}", pct(a)))
    } },
    IntentTest { id: "P6", title: "Slant-Flat 대 Cover 2는 Slant로 간다", run: |b| {
        let a = target_share(&b.passes(&b.slant, &b.c2)?, &OUTSIDE);
        verdict(a >= 0.6, format!("Slant {}", pct(a)))
    } },
    IntentTest { id: "P7", title: "Smash를 좌우로 뒤집어도 같은 플레이", run: |b| {
        // 뒤집은 작전에서도 선수 이름은 그대로이므로(뒤집은 Z가 원래 Z의 거울상) 같은 이름끼리 비교한다
        let comp = |rs: &[PassPlayResult]| share(thrown(rs), |(_, p)| p.result == Some(PassEnd::Complete));
        let diff = [&b.c3, &b.c2].into_iter().map(|def| {
            let (p, q) = (b.passes(&b.smash, def)?, b.passes(&mirror_play(&b.smash), &mirror_play(def))?);
            Ok((js::max_of(["X", "Z", "H", "Y", "F"].map(|s| (target_share(&p, &[s]) - target_share(&q, &[s])).abs())), (comp(&p) - comp(&q)).abs()))
        }).collect::<Res<Vec<_>>>()?;
        let (d, dc) = (js::max_of(diff.iter().map(|x| x.0)), js::max_of(diff.iter().map(|x| x.1)));
        verdict(d <= 0.05 && dc <= 0.04, format!("타깃별 비율의 가장 큰 차 {}%p, 성공률의 차 {}%p (Cover 3과 Cover 2 중 큰 쪽)", to_fixed(100.0 * d, 1), to_fixed(100.0 * dc, 1)))
    } },
    IntentTest { id: "P8", title: "읽기 순서를 Hitch 먼저로 바꾸면 Hitch에 던진다", run: |b| {
        let first = edit(&b.smash, |p| pass_task(p, "QB").progression = ["Z", "Y", "F"].map(String::from).to_vec());
        let a = target_share(&b.passes(&first, &b.c3)?, &["Z"]);
        verdict(a >= 0.5, format!("Z(Hitch) {}", pct(a)))
    } },
    IntentTest { id: "P9", title: "Curl을 4야드 깊게 하면 더 늦게 던진다", run: |b| {
        let deep = edit(&b.curl, |p| for s in OUTSIDE { match task(p, s) { Task::Route(t) => t.shape.stem.depth = 16.0, _ => panic!("route 임무가 아님: {s}") } });
        let d = throw_time(&b.passes(&deep, &b.c3)?) - throw_time(&b.passes(&b.curl, &b.c3)?);
        verdict(d >= 0.2, format!("던지는 시각이 {}초 늦어짐", to_fixed(d, 2)))
    } },
    IntentTest { id: "P10", title: "블리츠하면 압박이 늘어난다", run: |b| {
        let blitz = edit(&b.c1, |p| *task(p, "W") = Task::Rush {});
        let pr = |def| Ok::<_, String>(share(&*b.passes(&b.smash, def)?, |r| r.pressure_time.is_some()));
        let d = pr(&blitz)? - pr(&b.c1)?;
        verdict(d >= 0.05, format!("압박 비율(드롭백 대비)이 {}%p 늘어남", to_fixed(100.0 * d, 0)))
    } },
    IntentTest { id: "P11", title: "코너백이 붙으면 Hitch가 덜 열린다", run: |b| {
        let press = edit(&b.c1, |p| for s in ["LC", "RC"] { align(p, s).dy = 1.5; });
        let sep = |rs: &[PassPlayResult]| mean(&thrown(rs).filter(|(_, p)| OUTSIDE.contains(&p.target.as_str())).map(|(_, p)| if b.opt.p11_throw { p.separation_at_throw } else { p.separation_at_arrival }).collect::<Vec<_>>());
        let (p, q) = (b.passes(&b.smash, &b.c1)?, b.passes(&b.smash, &press)?);
        let (ds, dh) = (sep(&p) - sep(&q), target_share(&p, &OUTSIDE) - target_share(&q, &OUTSIDE));
        verdict(ds >= 0.5 || dh >= 0.2, format!("Hitch의 {} 때 거리가 {} 줄고, Hitch 비율이 {}%p 줄어듦", if b.opt.p11_throw { "던질" } else { "도착" }, if ds.is_nan() { "(던진 Hitch 없음)".into() } else { yd(ds) }, to_fixed(100.0 * dh, 0)))
    } },
    IntentTest { id: "Y1", title: "Slant는 Hitch보다 잡은 뒤 더 나간다", run: |b| {
        let yac = |play, def| Ok::<_, String>(caught(&b.passes(play, def)?, &OUTSIDE).map(|r| r.after_catch.as_ref().map(|a| a.run.yards)).collect::<Option<Vec<_>>>().filter(|v| !v.is_empty()));
        let (Some(s), Some(h)) = (yac(&b.slant, &b.c2)?, yac(&b.smash, &b.c1)?) else { return verdict(false, NO_CATCH_RUN.into()) };
        let (x, y) = (mean(&s), mean(&h));
        verdict(x >= 2.0 && x - y >= 1.0, format!("잡은 뒤 전진: Slant {}, Hitch {}", yd(x), yd(y)))
    } },
    IntentTest { id: "Y2", title: "Flat은 얕게 잡아도 야드가 난다", run: |b| {
        let g = caught(&b.passes(&b.slant, &b.c3)?, &["H", "Y"]).map(|r| r.after_catch.as_ref().map(|a| a.gain)).collect::<Option<Vec<_>>>().filter(|v| !v.is_empty());
        let Some(g) = g else { return verdict(false, NO_CATCH_RUN.into()) };
        let a = mean(&g);
        verdict(a >= 3.0, format!("성공한 Flat의 얻은 야드 평균 {}", yd(a)))
    } },
    IntentTest { id: "D1", title: "플레이 액션에 라인배커가 끌려 올라온다", run: |b| {
        let depth = |play| Ok::<_, String>(mean(&b.passes(play, &b.c3)?.iter().flat_map(|r| HOOKS.map(|s| Ok(at(trace(&r.defenders, s)?, 1.5).y - SETUP.los_y))).collect::<Res<Vec<_>>>()?));
        let d = depth(&b.curl)? - depth(&edit(&b.curl, |p| pass_task(p, "QB").drop = "play_action".into()))?;
        verdict(d >= 1.0, format!("1.5초에 훅 수비수의 깊이가 {} 얕아짐", yd(d)))
    } },
    IntentTest { id: "D2", title: "롤아웃하면 QB가 옆으로 나가서 던진다", run: |b| {
        let rs = b.passes(&edit(&b.curl, |p| pass_task(p, "QB").drop = "rollout_right".into()), &b.c3)?;
        let x = mean(&thrown(&rs).map(|(r, p)| Ok(at(trace(&r.players, "QB")?, p.throw_time).x - SETUP.ball_x)).collect::<Res<Vec<_>>>()?);
        verdict(x >= 4.0, format!("던지는 순간 QB는 공보다 {} 오른쪽", yd(x)))
    } },
    IntentTest { id: "D3", title: "맡을 사람이 없는 블리츠에는 핫 리드로 던진다", run: |b| {
        let blitz = edit(&b.c1, |p| for s in ["W", "N"] { *task(p, s) = Task::Rush {}; });
        let rs = b.passes(&b.smash, &blitz)?;
        let (z, t) = (target_share(&rs, &["Z"]), throw_time(&rs));
        verdict(z >= 0.6 && t <= 2.0, format!("Z {}, 던지는 시각 평균 {}초", pct(z), to_fixed(t, 2)))
    } },
];
/// 사후 추가 시험: 결과를 보고 만든 시험이라 원래 27개와 따로 센다 (docs/intent_tests.md).
static POST_HOC: [IntentTest; 4] = [
    IntentTest { id: "X1", title: "Inside Zone: 백필드에서 지나치게 자주 잡히지 않는다", run: |b| b.loss(&b.iz) },
    IntentTest { id: "X2", title: "Outside Zone: 백필드에서 지나치게 자주 잡히지 않는다", run: |b| b.loss(&b.oz) },
    IntentTest { id: "X3", title: "Power: 백필드에서 지나치게 자주 잡히지 않는다", run: |b| b.loss(&b.power) },
    // ±0.1야드 다시 그린 그림의 평균 야드의 표준편차가 0.18야드 안 (두 장의 차가 95%에서 0.5야드 안. N31). 그림 20장 × 시드 300, 런 셋 × 수비 셋
    IntentTest { id: "X4", title: "같은 뜻으로 다시 그린 그림은 비슷한 야드를 낸다", run: |b| Ok(x4_verdict(&(0..9).map(|c| x4_cell(b.engine, &b.opt, c)).collect::<Res<Vec<_>>>()?)) },
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TestResult { pub id: String, pub title: String, pub pass: bool, pub measured: String }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct AllResults { pub intent: Vec<TestResult>, #[serde(rename = "postHoc")] pub post_hoc: Vec<TestResult> }
/// 원래 시험과 사후 추가 시험을 한 번에. only가 참인 번호만 돌린다 (모두면 |_| true). 시험 안의 오류는 실패로 적는다.
pub fn run_all_tests(engine: &RuleEngine, opt: IntentOptions, only: impl Fn(&str) -> bool) -> Res<AllResults> {
    let bench = Bench::new(engine, opt)?;
    let run = |tests: &[IntentTest]| tests.iter().filter(|t| only(t.id)).map(|t| {
        let v = (t.run)(&bench).unwrap_or_else(|e| Verdict { pass: false, measured: format!("실행 실패: {e}") });
        TestResult { id: t.id.into(), title: t.title.into(), pass: v.pass, measured: v.measured }
    }).collect();
    Ok(AllResults { intent: run(&INTENT), post_hoc: run(&POST_HOC) })
}
pub fn n_passed(rows: &[TestResult]) -> usize { rows.iter().filter(|r| r.pass).count() }
/// 기록 params/intent_tests.json의 내용.
pub fn record(r: &AllResults) -> Value {
    json!({ "note": "의도 시험의 결과 (sim/src/intent.ts). 기대와 통과 기준은 docs/intent_tests.md에 있다. post_hoc은 결과를 보고 추가한 시험이라 따로 센다.", "seeds": { "run": N_RUN, "pass": N_PASS }, "passed": n_passed(&r.intent), "total": r.intent.len(), "tests": r.intent,
        "post_hoc": { "passed": n_passed(&r.post_hoc), "total": r.post_hoc.len(), "tests": r.post_hoc } })
}
