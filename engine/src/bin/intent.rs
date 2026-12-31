//! 의도 시험의 명령줄 (intent.ts). 사용법: intent [--md] [--only=P,Y1] [--write] [--out=파일]와 예전 엔진과 후보를 고르는 선택지.
//!   --md: 문서에 붙일 표. --only: 이 글자로 시작하는 번호나 그 번호만. --write: params/intent_tests.json을 쓴다 (지금의 엔진으로 모두 돌릴 때만). --out: 같은 내용을 다른 파일에 쓴다.
//!   --seed-base=100000: 같은 시험을 다른 시드 묶음으로 (기본 7919).
//!   --drawings=60: 공격과 수비를 ±0.1야드 다시 그린 그림마다 시험을 돌려 통과한 그림의 수. --ball-dx=3.08: 공을 가운데에서 옮김. 둘은 P1~P6에만 (N63).
//!   --pass=이름(passengine.rs), --pass-n39, --qb=…(qb.rs), --no-drop-kinds, --no-rollout, --shared, --kick…, --handoff=n21, --no-aim, --handoff-spread=…, --snap-spread=…, --gun-back=play_side, --r10-one, --p11-throw(P11을 던지는 순간의 거리로. N80)와 run.rs의 rule_overrides가 읽는 것 모두.
use football_engine::{args::*, dropkinds::drop_arg, engine::*, handoff::spread_arg, intent::*, js, passengine::{engine_of, n39_pass}, passplay::PassRules, qb::qb_arg, run::*, runplay::snap_arg, sim::root, types::Res};

/// 명령줄이 고른 엔진. 지금의 엔진 그대로면 None.
fn engine_from(argv: &[String]) -> Res<Option<RuleEngine>> {
    let name = if has(argv, "--pass-n39") { Some("n39") } else { arg(argv, "pass") };
    if let Some(name) = name { return engine_of(name).map(Some); }
    let (drop, qb, over_run, over_scheme, spread, snap) = (drop_arg(argv), qb_arg(argv)?, rule_overrides(argv)?, scheme_overrides(argv)?, spread_arg(argv)?, snap_arg(argv)?);
    let (shared, n21, no_aim) = (has(argv, "--shared"), has(argv, "--handoff=n21"), has(argv, "--no-aim"));
    let kick = over_scheme.as_object().is_some_and(|o| !o.is_empty());
    if drop.is_none() && qb.is_none() && over_run.as_object().is_none_or(|o| o.is_empty()) && !kick && spread.is_none() && snap.is_none() && !shared && !n21 && !no_aim { return Ok(None); }
    let mut pass = match qb { Some(qb_rule) => PassRules { qb_rule, ..n39_pass() }, None => PassRules::default() };
    if let Some(d) = drop { pass.drop_kinds = d; }
    let scheme_rule = if shared || kick { over(&SchemeRule { shared: Some(shared), ..DEFAULT_SCHEME_RULE }, &over_scheme)? } else { DEFAULT_SCHEME_RULE };
    Ok(Some(rule_engine(RuleEngineOptions { run_rule: over(&DEFAULT_RUN_RULE, &over_run)?, scheme_rule, handoff_n21: n21, no_aim, handoff_spread: spread, snap_spread: snap, pass, ..Default::default() })))
}
fn print_rows(rows: &[TestResult], md: bool) {
    if md { println!("| 번호 | 시험 | 결과 | 잰 값 |\n|---|---|---|---|"); }
    for r in rows {
        if md { println!("| {} | {} | {} | {} |", r.id, r.title, if r.pass { "통과" } else { "**실패**" }, r.measured); }
        else { println!("{}  {:<4} {}  →  {}", if r.pass { "PASS" } else { "FAIL" }, r.id, r.title, r.measured); }
    }
}
fn run(argv: &[String]) -> Res<()> {
    let only: Option<Vec<&str>> = arg(argv, "only").map(|s| s.split(',').collect());
    let number = |n: &str| arg(argv, n).map(|s| s.parse::<f64>().map_err(|_| format!("--{n}는 수: {s}"))).transpose();
    let seed_base = number("seed-base")?; // 잡음을 볼 때
    let opt = IntentOptions { old_back: has(argv, "--gun-back=play_side"), r10_one: has(argv, "--r10-one"), p11_throw: has(argv, "--p11-throw"), seed_base: seed_base.unwrap_or(IntentOptions::default().seed_base), ball_dx: number("ball-dx")?.unwrap_or(0.0), drawing: None };
    let drawings = number("drawings")?;
    if (drawings.is_some() || opt.ball_dx != 0.0) && !only.as_ref().is_some_and(|o| o.iter().all(|x| DRAWN_TESTS.contains(x))) { return Err(format!("--drawings와 --ball-dx는 --only={} 가운데서만", DRAWN_TESTS.join(","))); }
    let (engine, write, md) = (engine_from(argv)?, has(argv, "--write"), has(argv, "--md"));
    if write && (engine.is_some() || only.is_some() || opt.old_back || opt.r10_one || opt.p11_throw || seed_base.is_some() || drawings.is_some() || opt.ball_dx != 0.0) { return Err("--write는 다른 선택 없이 지금의 엔진으로 모두 돌릴 때만 쓴다".into()); }
    if let Some(n) = drawings {
        let (engine, only) = (engine.unwrap_or_default(), only.unwrap());
        let all: Vec<Vec<TestResult>> = (0..n as u32).map(|d| Ok(run_all_tests(&engine, IntentOptions { drawing: Some(d), ..opt }, |id| only.contains(&id))?.intent)).collect::<Res<_>>()?;
        for k in 0..only.len() { println!("{} 다시 그린 그림 {n}장 가운데 {}장 통과. 잰 값: {}", all[0][k].id, all.iter().filter(|r| r[k].pass).count(), all.iter().map(|r| r[k].measured.as_str()).collect::<Vec<_>>().join(" | ")); }
        return Ok(());
    }
    let r = run_all_tests(&engine.unwrap_or_default(), opt, |id| only.as_ref().is_none_or(|o| o.iter().any(|x| id == *x || (x.chars().count() == 1 && id.starts_with(x)))))?;
    let (passed, passed_x) = (n_passed(&r.intent), n_passed(&r.post_hoc));
    print_rows(&r.intent, md);
    println!("\n{passed} / {} 통과 ({}%)", r.intent.len(), js::to_fixed(100.0 * passed as f64 / r.intent.len() as f64, 0));
    println!("\n사후 추가 시험 (따로 센다):");
    print_rows(&r.post_hoc, md);
    println!("\n{passed_x} / {} 통과", r.post_hoc.len());
    let save = |path: &std::path::Path| std::fs::write(path, js::stringify(&record(&r), 1) + "\n").map_err(|e| format!("{}: {e}", path.display()));
    if write { save(&root().join("params/intent_tests.json"))?; }
    if let Some(out) = arg(argv, "out").filter(|s| !s.is_empty()) { save(out.as_ref())?; }
    Ok(())
}
fn main() { if let Err(e) = run(&argv()) { eprintln!("{e}"); std::process::exit(1); } }
