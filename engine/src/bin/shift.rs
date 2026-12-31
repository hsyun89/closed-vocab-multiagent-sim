//! 공의 자리를 옮기면 던지는 곳이 얼마나 바뀌는가, 그리고 새로 적은 작전에서 뜻한 곳으로 던지는가 (docs/nodes/N67.md).
//! 사용법: shift [--engines='A=default;B=k@{"zone":{"deepWeight":0.3}}'] [--seed-base=7919] [--n=400] [--step=0.5] [--tests | --range] [--check]
//!   --tests: 새 작전의 시험을 공의 자리 셋(−3.08, 0, +3.08)에서. --range: 공을 −3~+3야드로 옮기며 던지는 곳이 가장 많이 바뀐 폭. --check: 도구의 확인 (이미 본 의도 시험 P1만 돌림).
use football_engine::{args::*, engine::*, intent::*, kinematics::*, passengine::engine_of, sim::*, types::*};
use rayon::prelude::*;
use std::collections::BTreeMap;

type Break = (f64, Option<f64>, bool); // 방향(도), 길이, 멈춤
struct Concept { name: &'static str, play: Play }
fn route(p: &mut Play, slots: [&str; 2], stem: f64, breaks: &[Break]) {
    for a in p.assignments.iter_mut().filter(|a| slots.contains(&a.slot.as_str())) {
        if let Task::Route(t) = &mut a.task {
            t.label = None;
            t.shape.stem.depth = stem;
            t.shape.breaks = if breaks.is_empty() { None } else { Some(breaks.iter().map(|b| RouteBreak { direction_deg: b.0, length: b.1, settle: b.2.then_some(true) }).collect()) };
        }
    }
}
/// Smash의 그림에서 루트만 바꾼다. 바깥 둘(X, Z)과 슬롯 둘(H, Y)이 같은 루트를 뛰고, 읽기는 Y, Z, F.
fn concept(name: &'static str, outside: (f64, &[Break]), slot: (f64, &[Break])) -> Res<Concept> {
    let mut play = example("smash", false)?;
    route(&mut play, ["X", "Z"], outside.0, outside.1);
    route(&mut play, ["H", "Y"], slot.0, slot.1);
    for a in &mut play.assignments { if let Task::Pass(t) = &mut a.task { t.progression = ["Y", "Z", "F"].map(String::from).to_vec(); t.drop = "5step".into(); t.hot_read = None; } }
    Ok(Concept { name, play })
}
/// N67의 새 작전 여섯. 기대는 돌리기 전에 적었다.
fn concepts() -> Res<Vec<Concept>> {
    const GO: (f64, &[Break]) = (40.0, &[]);
    Ok(vec![
        concept("slot_post", GO, (14.0, &[(-30.0, None, false)]))?,
        concept("sail", GO, (15.0, &[(90.0, None, false)]))?,
        concept("scissors", (12.0, &[(-30.0, None, false)]), (10.0, &[(30.0, None, false)]))?,
        concept("post_wheel", (14.0, &[(-30.0, None, false)]), (2.0, &[(80.0, Some(5.0), false), (0.0, None, false)]))?,
        concept("go_flat", GO, (2.0, &[(80.0, None, false)]))?,
        concept("deep_smash", (10.0, &[(-160.0, None, true)]), (15.0, &[(30.0, None, false)]))?,
    ])
}
enum Want { AtLeast(&'static str, f64), More(&'static str, &'static str, f64) }
/// 시험: Y로 던진 비율이 그 수비에서 문턱 이상이거나, 한 수비에서 다른 수비에서보다 그만큼 크다.
const TESTS: [(&str, &str, Want); 6] = [
    ("S1", "slot_post", Want::More("cover2", "cover3", 0.15)),
    ("S2", "sail", Want::AtLeast("cover3", 0.4)),
    ("S3", "scissors", Want::AtLeast("cover3", 0.4)),
    ("S4", "post_wheel", Want::More("cover3", "cover2", 0.15)),
    ("S5", "go_flat", Want::More("cover3", "cover2", 0.15)),
    ("S6", "deep_smash", Want::More("cover2", "cover3", 0.15)),
];
type Shares = BTreeMap<String, f64>;
struct Lab { n: usize, base: f64, limits: Limits, defenses: BTreeMap<&'static str, Play> }
impl Lab {
    /// 던진 곳의 몫. 던지지 못한 것은 "sack".
    fn shares(&self, e: &RuleEngine, play: &Play, defense: &str, dx: f64) -> Res<Shares> {
        let ctx = PlayContext::new(FieldSetup { ball_x: SETUP.ball_x + dx, ..SETUP }, &self.limits);
        let rs = (0..self.n).into_par_iter().map(|k| Ok(e.pass_play(play, &self.defenses[defense], &ctx, Some(self.base + k as f64))?.pass.map_or("sack".to_string(), |p| p.target))).collect::<Res<Vec<_>>>()?;
        let mut m = Shares::new();
        for t in rs { *m.entry(t).or_default() += 1.0 / self.n as f64; }
        Ok(m)
    }
}
fn far(a: &Shares, b: &Shares) -> f64 { 0.5 * a.keys().chain(b.keys()).collect::<std::collections::BTreeSet<_>>().into_iter().map(|k| (a.get(k).unwrap_or(&0.0) - b.get(k).unwrap_or(&0.0)).abs()).sum::<f64>() }
/// 던진 것 가운데 그 리시버의 몫 (의도 시험과 같은 셈).
fn part(s: &Shares, slot: &str) -> f64 { let thrown = 1.0 - s.get("sack").unwrap_or(&0.0); if thrown > 0.0 { s.get(slot).unwrap_or(&0.0) / thrown } else { 0.0 } }
fn run(a: &[String]) -> Res<()> {
    let num = |k: &str, d: f64| arg(a, k).map_or(Ok(d), |x| x.parse::<f64>().map_err(|_| format!("--{k}는 수: {x}")));
    let engines = arg(a, "engines").unwrap_or("default").split(';').map(|s| { let (n, v) = s.split_once('=').unwrap_or((s, s)); Ok((n.to_string(), engine_of(v)?)) }).collect::<Res<Vec<_>>>()?;
    let defenses = ["cover2", "cover3"].into_iter().map(|d| Ok((d, example(&format!("defense_{d}"), false)?))).collect::<Res<_>>()?;
    let lab = Lab { n: num("n", 400.0)? as usize, base: num("seed-base", 7919.0)?, limits: load_limits(), defenses };
    if has(a, "--check") {
        let smash = example("smash", false)?;
        for (name, e) in &engines { for dx in [-3.08, 0.0, 3.08] { let s = ["cover2", "cover3"].map(|d| lab.shares(e, &smash, d, dx).map(|s| 100.0 * (part(&s, "Y") + part(&s, "H")))); println!("{name} 공 {dx:+.2} Smash의 코너 루트: Cover 2 {:.0}%, Cover 3 {:.0}%", s[0].clone()?, s[1].clone()?); } }
        return Ok(());
    }
    let all = concepts()?;
    if !has(a, "--range") {
        for (name, e) in &engines {
            let mut passed = 0;
            for (id, c, want) in &TESTS {
                let play = &all.iter().find(|x| x.name == *c).unwrap().play;
                let cols = [-3.08, 0.0, 3.08].map(|dx| -> Res<String> {
                    let y = |d: &str| lab.shares(e, play, d, dx).map(|s| part(&s, "Y"));
                    let (gap, text) = match want { Want::AtLeast(d, m) => { let v = y(d)?; (v - m, format!("{:.0}", 100.0 * v)) } Want::More(p, q, m) => { let (u, v) = (y(p)?, y(q)?); (u - v - m, format!("{:.0} 대 {:.0}", 100.0 * u, 100.0 * v)) } };
                    if gap >= 0.0 { passed += 1; }
                    Ok(format!("{} {text} (여유 {:+.0})", if gap >= 0.0 { "PASS" } else { "FAIL" }, 100.0 * gap))
                });
                println!("{name} {id} {c}: {}", cols.into_iter().collect::<Res<Vec<_>>>()?.join(" | "));
            }
            println!("{name} 통과 {passed} / 18");
        }
    }
    if !has(a, "--tests") {
        let step = num("step", 0.5)?;
        let m = (3.0 / step).round() as i32;
        for d in ["cover3", "cover2"] {
            let mut sum = vec![0.0; engines.len()];
            for c in &all {
                let mut line = format!("{d} {}", c.name);
                for (i, (name, e)) in engines.iter().enumerate() {
                    let s = (-m..=m).map(|k| lab.shares(e, &c.play, d, k as f64 * step)).collect::<Res<Vec<_>>>()?;
                    let w = (0..s.len()).flat_map(|x| (0..x).map(move |y| (x, y))).map(|(x, y)| far(&s[x], &s[y])).fold(0.0, f64::max);
                    sum[i] += w;
                    let mid = s[m as usize].iter().map(|(k, v)| format!("{k} {:.0}", 100.0 * v)).collect::<Vec<_>>().join(", ");
                    line += &format!(" | {name} {:.0} [{mid}]", 100.0 * w);
                }
                println!("{line}");
            }
            println!("{d} 폭의 평균(%p): {}", engines.iter().zip(&sum).map(|((n, _), s)| format!("{n} {:.1}", 100.0 * s / all.len() as f64)).collect::<Vec<_>>().join(", "));
        }
    }
    Ok(())
}
fn main() { if let Err(e) = run(&argv()) { eprintln!("{e}"); std::process::exit(1); } }
