//! 엔진의 결과를 본 적 없는 코치들이 적은 작전과 시험을 돌린다 (docs/nodes/N71.md, N72.md).
//! 사용법: blind --pick=first|second [--file=engine/blind/passes_2026-12-31.json] [--engines='A=default;B=k@{…}'] [--seed-base=49000000] [--n=400] [--show]
//!   first는 코치마다 첫째, 셋째, 다섯째 작전, second는 나머지. --show는 시험마다의 값도 찍는다.
//!   옮기는 법: 코치에게 준 글대로 스템의 깊이는 선수가 선 자리에서 잰다. F의 늦은 체크다운(1초, 스템 3, 180도 멈춤)만 예제의 그림(스크리미지에서 3야드) 그대로 쓴다.
use football_engine::{args::*, engine::*, intent::*, passengine::engine_of, sim::*, types::*};
use rayon::prelude::*;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Deserialize)] struct Cut { direction: f64, #[serde(default)] length: Option<f64>, settle: bool }
#[derive(Deserialize)] struct Line { slot: String, delay: f64, stem: f64, breaks: Vec<Cut> }
#[derive(Deserialize)] struct Check { kind: String, defense: String, #[serde(default)] defense_b: Option<String>, slots: Vec<String>, #[serde(default)] slots_b: Option<Vec<String>>, value: f64 }
#[derive(Deserialize)] struct Drawn { coach: String, name: String, routes: Vec<Line>, drop: String, progression: Vec<String>, tests: Vec<Check> }
#[derive(Deserialize)] struct Book { plays: Vec<Drawn> }

fn build(d: &Drawn) -> Res<Play> {
    let mut play = example("smash", false)?;
    for r in &d.routes {
        let a = play.assignments.iter_mut().find(|a| a.slot == r.slot).ok_or_else(|| format!("{}이 없음", r.slot))?;
        let Task::Route(t) = &mut a.task else { return Err(format!("{}은 루트를 뛰지 않는다", r.slot)) };
        let checkdown = r.slot == "F" && r.delay == 1.0 && r.stem == 3.0 && r.breaks.len() == 1 && r.breaks[0].direction.abs() == 180.0 && r.breaks[0].settle;
        t.label = None;
        t.depth_reference = (!checkdown).then_some(DepthReference::Alignment);
        t.delay = (r.delay > 0.0).then_some(r.delay);
        t.shape.stem.depth = r.stem;
        t.shape.breaks = (!r.breaks.is_empty()).then(|| r.breaks.iter().map(|b| RouteBreak { direction_deg: b.direction, length: b.length, settle: b.settle.then_some(true) }).collect());
    }
    for a in &mut play.assignments { if let Task::Pass(t) = &mut a.task { t.progression = d.progression.clone(); t.drop = d.drop.clone(); t.hot_read = None; } }
    Ok(play)
}
/// 던진 것마다 받는 사람과 도착점의 깊이. 던지지 못한 것은 뺀다.
type Thrown = Vec<(String, f64)>;
fn part(t: &Thrown, slots: &[String]) -> f64 { if t.is_empty() { 0.0 } else { t.iter().filter(|x| slots.contains(&x.0)).count() as f64 / t.len() as f64 } }
fn run(a: &[String]) -> Res<()> {
    let num = |k: &str, d: f64| arg(a, k).map_or(Ok(d), |x| x.parse::<f64>().map_err(|_| format!("--{k}는 수: {x}")));
    let odd = match arg(a, "pick") { Some("first") => 0, Some("second") => 1, _ => return Err("--pick=first|second".into()) };
    let file = arg(a, "file").map_or_else(|| root().join("engine/blind/passes_2026-12-31.json"), Into::into);
    let book: Book = serde_json::from_str(&std::fs::read_to_string(&file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let engines = arg(a, "engines").unwrap_or("default").split(';').map(|s| { let (n, v) = s.split_once('=').unwrap_or((s, s)); Ok((n.to_string(), engine_of(v)?)) }).collect::<Res<Vec<_>>>()?;
    let defenses = ["cover2", "cover3", "man_free"].into_iter().map(|d| Ok((d.to_string(), example(&format!("defense_{d}"), false)?))).collect::<Res<BTreeMap<_, _>>>()?;
    let (limits, n, base) = (load_limits(), num("n", 400.0)? as usize, num("seed-base", 49_000_000.0)?);
    let ctx = PlayContext::new(SETUP, &limits);
    let mut nth: BTreeMap<&str, usize> = BTreeMap::new();
    let chosen: Vec<&Drawn> = book.plays.iter().filter(|p| { let k = nth.entry(&p.coach).or_default(); *k += 1; (*k - 1) % 2 == odd }).collect();
    let total: usize = chosen.iter().map(|p| p.tests.len()).sum();
    for (name, e) in &engines {
        let (mut passed, mut marks) = (0, String::new());
        for d in &chosen {
            let play = build(d)?;
            let throws = |def: &str| -> Res<Thrown> {
                let def = defenses.get(def).ok_or_else(|| format!("모르는 수비: {def}"))?;
                Ok((0..n).into_par_iter().map(|k| Ok(e.pass_play(&play, def, &ctx, Some(base + k as f64))?.pass.map(|p| (p.target, p.aim.y - SETUP.los_y)))).collect::<Res<Vec<_>>>()?.into_iter().flatten().collect())
            };
            for (i, t) in d.tests.iter().enumerate() {
                let v = throws(&t.defense)?;
                let x = part(&v, &t.slots);
                let (gap, text) = match t.kind.as_str() {
                    "at_least" => (x - t.value, format!("{:.0}%", 100.0 * x)),
                    "at_most" => (t.value - x, format!("{:.0}%", 100.0 * x)),
                    "more_vs" => { let y = part(&throws(t.defense_b.as_deref().ok_or("defense_b가 없음")?)?, &t.slots); (x - y - t.value, format!("{:.0} 대 {:.0}%", 100.0 * x, 100.0 * y)) }
                    "more_than" => { let y = part(&v, t.slots_b.as_deref().ok_or("slots_b가 없음")?); (x - y - t.value, format!("{:.0} 대 {:.0}%", 100.0 * x, 100.0 * y)) }
                    // 그 사람에게 던진 것의 절반 이상이 그 깊이 너머. 10번도 던지지 않으면 통과가 아니다
                    "deep_enough" => { let deep: Vec<f64> = v.iter().filter(|q| t.slots.contains(&q.0)).map(|q| q.1).collect(); let y = deep.iter().filter(|y| **y >= t.value).count() as f64 / deep.len().max(1) as f64; (if deep.len() < 10 { -1.0 } else { y - 0.5 }, format!("{}번 가운데 {:.0}%", deep.len(), 100.0 * y)) }
                    k => return Err(format!("모르는 시험: {k}")),
                };
                let ok = gap >= -1e-9;
                passed += ok as usize; marks.push(if ok { 'O' } else { 'x' });
                if has(a, "--show") { println!("{name} {} {} {i} {} {} {:?} {}: {text} (기준 {})", if ok { "PASS" } else { "FAIL" }, d.name, t.kind, t.defense, t.slots, t.defense_b.as_deref().unwrap_or(""), t.value); }
            }
            marks.push(' ');
        }
        println!("{name}: 통과 {passed} / {total}  {marks}");
    }
    Ok(())
}
fn main() { if let Err(e) = run(&argv()) { eprintln!("{e}"); std::process::exit(1); } }
