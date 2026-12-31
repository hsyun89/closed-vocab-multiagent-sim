//! 박스에 수비수를 더 넣으면 덜 나가는가를 그림 여러 장에서 잰다 (의도 시험 R9의 뜻. docs/nodes/N69.md).
//! 사용법: load [--def=defense_cover3] [--off=inside_zone] [--pictures=300] [--n=1500] [--salt=6161] [--seed-base=81000000] [--spots] [run.rs의 scheme_overrides, 예: --wr-climb]
//!   그림마다 공격과 수비를 ±0.1야드 다시 그리고, 슬롯 수비수 둘(N, SS)을 박스로 내린 것과 견준다. 내린 자리는 좌우 6야드, 깊이 3야드에서 ±0.1야드.
//!   --spots[=시작,폭[,깊이의 시작,깊이의 폭]]: 둘을 따로따로 좌우 3.5~6.4야드(또는 시작에서 폭만큼), 깊이 2.5~6야드(또는 그 시작에서 그 폭만큼)의 아무 자리에. --off-too: 같은 그림을 선택지 없는 엔진으로도.
use football_engine::{args::*, engine::*, intent::example, js, js::Rng, kinematics::*, redraw::redrawn, run::*, sim::*, stats::mean, types::*};
use rayon::prelude::*;

fn put(p: &mut Play, slot: &str, x: f64, y: f64) -> Res<()> {
    let q = p.formation.players.iter_mut().find(|q| q.slot == slot).ok_or_else(|| format!("{}: {slot}이 없음", p.name))?;
    q.align = AnchoredPoint { anchor: Anchor::Ball, anchor_slot: None, opponent: None, dx: x, dy: y };
    Ok(())
}
fn run(a: &[String]) -> Res<()> {
    let num = |k: &str, d: f64| arg(a, k).map_or(Ok(d), |x| x.parse::<f64>().map_err(|_| format!("--{k}는 수: {x}")));
    let (pictures, n, salt, base, spots) = (num("pictures", 300.0)? as usize, num("n", 1500.0)? as usize, num("salt", 6161.0)?, num("seed-base", 81_000_000.0)?, has(a, "--spots").then_some([3.5, 2.9, 2.5, 3.5]));
    let spots = match arg(a, "spots") { Some(v) => { let w = v.split(',').map(|x| x.parse::<f64>().map_err(|_| format!("--spots는 수 둘이나 넷: {v}"))).collect::<Res<Vec<_>>>()?; match w[..] { [x, dx] => Some([x, dx, 2.5, 3.5]), [x, dx, y, dy] => Some([x, dx, y, dy]), _ => return Err(format!("--spots는 수 둘이나 넷: {v}")) } } None => spots };
    let limits: Limits = load_limits();
    let (off, def) = (example(arg(a, "off").unwrap_or("inside_zone"), false)?, example(arg(a, "def").unwrap_or("defense_cover3"), false)?);
    let with = |over_scheme: &serde_json::Value| -> Res<RuleEngine> { Ok(rule_engine(RuleEngineOptions { scheme_rule: over(&DEFAULT_SCHEME_RULE, over_scheme)?, ..Default::default() })) };
    let mut engines = vec![("준 선택지", with(&scheme_overrides(a)?)?)];
    if has(a, "--off-too") { engines.insert(0, ("지금", with(&serde_json::json!({}))?)); }
    let drawn: Vec<(Play, Play, Play)> = (0..pictures).map(|g| {
        let mut r = Rng::of((salt * 1000003.0 + g as f64) * 2654435761.0 + 31.0);
        let (o, d) = (redrawn(&off, 0.1, &mut r, |_| true, None)?, redrawn(&def, 0.1, &mut r, |_| true, Some(&off))?);
        let mut l = d.clone();
        for (slot, side) in [("N", -1.0), ("SS", 1.0)] {
            let (u, v) = (r.next(), r.next());
            let (x, y) = if let Some([x, dx, y, dy]) = spots { (x + dx * u, y + dy * v) } else { (6.0 + 0.2 * u - 0.1, 3.0 + 0.2 * v - 0.1) };
            put(&mut l, slot, side * x, y)?;
        }
        Ok((o, d, l))
    }).collect::<Res<_>>()?;
    for (name, e) in &engines {
        let cut: Vec<(f64, f64)> = drawn.par_iter().enumerate().map(|(g, (o, d, l))| {
            let y = |def: &Play| -> Res<f64> { Ok(mean(&(0..n).map(|k| Ok(e.run_play(o, def, &PlayContext::new(SETUP, &limits), Some(base + (g * n + k) as f64))?.gain)).collect::<Res<Vec<_>>>()?)) };
            Ok((y(d)?, y(l)?))
        }).collect::<Res<_>>()?;
        let d: Vec<f64> = cut.iter().map(|c| c.0 - c.1).collect();
        let (m, k) = (mean(&d), d.len() as f64);
        let half = 1.96 * (js::sum(d.iter().map(|x| (x - m) * (x - m))) / (k - 1.0) / k).sqrt();
        println!("{name}: 그림 {pictures}장 × 시드 {n}. 그린 그대로 {:.2}야드, 박스를 채우면 {:.2}야드. 줄어든 야드 {m:.3} (95% {:.3} ~ {:.3}). 늘어난 그림 {:.1}%, 0.5야드 넘게 준 그림 {:.1}%",
            mean(&cut.iter().map(|c| c.0).collect::<Vec<_>>()), mean(&cut.iter().map(|c| c.1).collect::<Vec<_>>()), m - half, m + half, 100.0 * d.iter().filter(|x| **x < 0.0).count() as f64 / k, 100.0 * d.iter().filter(|x| **x >= 0.5).count() as f64 / k);
    }
    Ok(())
}
fn main() { if let Err(e) = run(&argv()) { eprintln!("{e}"); std::process::exit(1); } }
