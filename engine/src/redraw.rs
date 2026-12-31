//! 한 장의 그림의 민감도 (redraw.ts, N31): 같은 뜻으로 다시 그린 그림들(선수들의 자리를 ±0.1야드 옮김)이 엔진에서 얼마나 다른 값을 내는가.
//! 그림마다 시드 여럿으로 돌린 평균의 분산에서 시드의 몫을 뺀 것(칸마다, 음수도 그대로)을 칸에 걸쳐 평균하고 제곱근을 낸다: s (평균 야드), sl (0야드 이하의 비율).
use crate::{args, coverage::STEER_NO_OVERSHOOT, defense::opponent_codes, field::resolve_alignments, handoff::SpreadKind, js, js::Rng, kinematics::Limits, run::*, runplay::*, sim::load_limits, types::*};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{LazyLock, atomic::Ordering::Relaxed};

static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
/// base 지금의 엔진, no_spread 받는 자리의 퍼짐을 끔(N29), frozen 스냅의 결정을 옮기기 전의 그림으로, fine 방향의 간격 2.5도, steer 방향을 고칠 때 지나치지 않음, back 백만 옮김, offense 백을 뺀 공격수만, defense 수비수만.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Arm { #[default] Base, NoSpread, Frozen, Fine, Steer, Back, Offense, Defense }

/// 자리를 모두 공 기준의 좌표로 바꾸고, moves가 고른 선수(모두면 |_| true)를 좌우와 앞뒤로 ±by야드까지 옮긴다. 난수는 옮기지 않는 선수에게도 써서, 무엇을 옮기든 같은 그림 번호면 같은 선수는 같은 만큼 옮겨진다.
/// offense: 상대를 보고 서는 수비(예제의 수비)를 옮길 때의 상대.
pub fn redrawn(play: &Play, by: f64, r: &mut Rng, moves: impl Fn(&str) -> bool, offense: Option<&Play>) -> Res<Play> {
    let opp = match offense { Some(o) => { let al = resolve_alignments(o, SETUP, None)?; Some(opponent_codes(o, &al, SETUP).into_iter().map(|(code, slot)| (code, al[&slot])).collect::<Spots>()) } None => None };
    let al = resolve_alignments(play, SETUP, opp.as_ref())?;
    let mut out = play.clone();
    for p in &mut out.formation.players {
        let (a, dx, dy) = (al[&p.slot], by * (2.0 * r.next() - 1.0), by * (2.0 * r.next() - 1.0));
        let m = if moves(&p.slot) { 1.0 } else { 0.0 };
        p.align = AnchoredPoint { anchor: Anchor::Ball, anchor_slot: None, opponent: None, dx: a.x - SETUP.ball_x + m * dx, dy: a.y - SETUP.los_y + m * dy };
    }
    Ok(out)
}

/// 그림 한 장: 시드의 수, 평균 야드, 그림 안(시드에 걸친) 표본 분산, 0야드 이하의 비율.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Drawing { pub n: usize, pub mean: f64, pub var: f64, pub loss: f64 }
/// 한 칸: 다시 그린 그림 drawings장 × 시드 seeds. 그림마다 시드는 겹치지 않는다. over와 scheme은 run.rs의 rule_overrides와 scheme_overrides의 값(없으면 빈 객체), by는 보통 0.1.
/// steer를 켜고 끄는 값은 모두가 함께 쓰므로(coverage.rs), steer 칸은 다른 실행과 나란히 돌리지 않는다.
pub fn drawings_of(play: &Play, def: &Play, cell: usize, drawings: usize, seeds: usize, arm: Arm, by: f64, snap: Option<SnapSpread>, over: &Value, shared: bool, scheme: &Value) -> Res<Vec<Drawing>> {
    let carrier = play.assignments.iter().find(|a| matches!(a.task, Task::Carry(_))).map(|a| a.slot.as_str()).ok_or_else(|| format!("{}: carry 임무를 가진 선수가 없음", play.name))?;
    let mut rule = args::over(&DEFAULT_RUN_RULE, over)?;
    if arm == Arm::Fine { rule.turn_step = Some(2.5); }
    STEER_NO_OVERSHOOT.store(arm == Arm::Steer, Relaxed);
    let opt = RunPlayOptions { run_rule: Some(&rule), scheme_rule: Some(args::over(&SchemeRule { shared: Some(shared), ..DEFAULT_SCHEME_RULE }, scheme)?), handoff_spread: (arm == Arm::NoSpread).then_some(SpreadKind::None), snap_spread: snap, ..RunPlayOptions::new(SETUP, 12.0, &LIMITS) };
    let plan_from = if arm == Arm::Frozen { let i = run_input_of(play, def, &opt)?.input; Some(PlanFrom { blockers: i.blockers.iter().map(|b| b.pos).collect(), defenders: i.defenders.iter().map(|d| d.pos).collect() }) } else { None };
    (0..drawings).into_par_iter().map(|g| {
        let mut r = Rng::of(((cell as f64 + 1.0) * 1000003.0 + g as f64) * 2654435761.0 + 31.0);
        let o = redrawn(play, by, &mut r, |s| match arm { Arm::Defense => false, Arm::Back => s == carrier, Arm::Offense => s != carrier, _ => true }, None)?;
        let d = redrawn(def, by, &mut r, |_| !matches!(arm, Arm::Back | Arm::Offense), None)?;
        let (mut sum, mut sq, mut loss) = (0.0, 0.0, 0);
        for k in 0..seeds {
            let seed = (1_000_000 + g * seeds + k) as f64;
            let mut input = run_input_of(&o, &d, &RunPlayOptions { seed: Some(seed), ..opt })?.input;
            input.plan_from = plan_from.clone();
            let y = simulate_run(&input, &rule, 12.0, Some(&mut Rng::of(seed)), DT).gain;
            sum += y; sq += y * y;
            if y <= 0.0 { loss += 1; }
        }
        let n = seeds as f64;
        let m = sum / n;
        Ok(Drawing { n: seeds, mean: m, var: (sq - n * m * m) / (n - 1.0), loss: loss as f64 / n })
    }).collect()
}

fn avg(a: impl ExactSizeIterator<Item = f64>) -> f64 { let n = a.len() as f64; js::sum(a) / n }
fn variance(a: impl ExactSizeIterator<Item = f64> + Clone) -> f64 { let (n, m) = (a.len() as f64, avg(a.clone())); js::sum(a.map(|x| (x - m) * (x - m))) / (n - 1.0) }
/// 칸 하나의 민감도의 제곱: 평균 야드(y)와 0야드 이하의 비율(l). 시드의 몫을 뺀 것이라 음수일 수 있다.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct CellS2 { pub y: f64, pub l: f64 }
pub fn cell_s2(ds: &[Drawing]) -> CellS2 {
    CellS2 { y: variance(ds.iter().map(|d| d.mean)) - avg(ds.iter().map(|d| d.var / d.n as f64)), l: variance(ds.iter().map(|d| d.loss)) - avg(ds.iter().map(|d| (d.loss * (1.0 - d.loss)) / (d.n as f64 - 1.0))) }
}
fn root(x: f64) -> f64 { js::sign(x) * x.abs().sqrt() }
/// s: 평균 야드의 민감도 (TypeScript의 S), sl: 0야드 이하의 비율의 민감도 (SL).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Sensitivity { #[serde(rename = "S")] pub s: f64, #[serde(rename = "SL")] pub sl: f64 }
pub fn sensitivity<C: AsRef<[Drawing]>>(cells: &[C]) -> Sensitivity {
    let s: Vec<CellS2> = cells.iter().map(|c| cell_s2(c.as_ref())).collect();
    Sensitivity { s: root(avg(s.iter().map(|x| x.y))), sl: root(avg(s.iter().map(|x| x.l))) }
}
