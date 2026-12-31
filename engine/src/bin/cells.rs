//! 칸의 표의 명령줄 (cells.ts). 사용법: cells [--bundle=v2] [--band=flat|matchup] [--rule=파일] [--scheme=파일] [--no-scheme] [--shared] [--kick] [--shared-constants=10,3,2] [--engage-assigned] [--seeds=300] [--seed-bases=7919,100000] [--jitter=0.1]
//!   [--formations=gun_2x2,…] [--step=3] [--concepts=Base,Power] [--handoff-accel=0.61] [--handoff=n21] [--no-aim] [--no-handoff-spread] [--handoff-spread=…] [--snap-spread=…] [--leave=aim] [--gun-back=play_side] [--out=파일]와 run.rs의 rule_overrides가 읽는 것 모두. 뜻은 cells.ts의 머리에 있다.
//!   --held(검증용 수비)는 엔진을 고치는 동안 돌리지 않는 것이라, 여는 줄 알고 있다는 선택지를 함께 주어야 돈다.
use football_engine::{args::{arg, argv, has, over}, bundle::*, cells::*, engine::*, handoff::spread_arg, js, run::*, runplay::snap_arg, types::Res};
use serde_json::{Map, Value, json};

/// 비어 있지 않은 --name=값.
fn given<'a>(argv: &'a [String], name: &str) -> Option<&'a str> { arg(argv, name).filter(|s| !s.is_empty()) }
/// 수 하나. 자바스크립트처럼 빈 글은 0이지만, 수가 아닌 글은 오류다.
fn number(name: &str, s: &str) -> Res<f64> { Some(football_engine::run::number(s)).filter(|x| x.is_finite()).ok_or_else(|| format!("--{name}은 수: {s}")) }
fn run(argv: &[String]) -> Res<()> {
    let (flag, held) = (|name: &str| has(argv, name), has(argv, "--held"));
    if held && !flag("--i-know-this-opens-the-validation-defenses") { return Err("--held는 검증용 수비를 연다. 엔진을 만들고 값을 맞추는 동안에는 돌리지 않는다 (CLAUDE.md의 규칙 3). 정말 열려면 --i-know-this-opens-the-validation-defenses를 함께 준다".into()); }
    let num = |name: &str, default: f64| arg(argv, name).map_or(Ok(default), |s| number(name, s));
    if let Some(s) = given(argv, "shared-constants") { // 함께 푸는 배정의 벌점 상수 (1단계, 2단계, 박스의 폭). 미리 적은 값은 10,3,2
        let v = s.split(',').map(|x| number("shared-constants", x)).collect::<Res<Vec<_>>>()?;
        let [first_level, second_level, box_pad, ..] = v[..] else { return Err(format!("--shared-constants는 수 셋: {s}")) };
        set_shared(Shared { first_level, second_level, box_pad, ..shared() });
    }
    let (rule_over, scheme_over, spread, snap) = (rule_overrides(argv)?, scheme_overrides(argv)?, spread_arg(argv)?, snap_arg(argv)?);
    let mut run_rule = load_rule(given(argv, "rule"), argv)?;
    if flag("--engage-assigned") { run_rule.engage_assigned_only = Some(true); }
    let scheme_rule = SchemeRule { shared: Some(flag("--shared")), ..load_scheme(given(argv, "scheme"))?.0 };
    let accel = given(argv, "handoff-accel").map(|s| number("handoff-accel", s)).transpose()?;
    let (n21, no_aim, scheme_blocking) = (arg(argv, "handoff") == Some("n21"), flag("--no-aim"), !flag("--no-scheme"));
    let engine = rule_engine(RuleEngineOptions { run_rule: over(&run_rule, &rule_over)?, scheme_rule: over(&scheme_rule, &scheme_over)?, scheme_blocking, handoff_accel: accel, handoff_n21: n21, no_aim, handoff_spread: spread, snap_spread: snap, leave_aim: flag("--leave=aim"), ..Default::default() });

    let v2 = arg(argv, "bundle") == Some("v2");
    let band_name = arg(argv, "band").unwrap_or(if v2 { "matchup" } else { "flat" });
    let band = if band_name == "matchup" { Band::Matchup } else { Band::Flat };
    let bundle: &[DefenseSpec] = if v2 { &DEFENSE_BUNDLE_V2 } else { &DEFENSE_BUNDLE };
    let defs: Vec<DefenseSpec> = bundle.iter().filter(|d| d.held_out == held).copied().collect();
    let forms = arg(argv, "formations").map_or(Ok(FORMATIONS.to_vec()), |s| s.split(',').map(|f| FormationName::parse(f).ok_or_else(|| format!("모르는 대형: {f}"))).collect())?;
    let (step, names) = (num("step", 3.0)?, arg(argv, "concepts").map(|s| s.split(',').collect::<Vec<_>>())); // 기본은 3번째 종류까지. --step=5면 새 종류까지
    let concepts: Vec<RunConcept> = CONCEPTS.iter().filter(|c| names.as_ref().map_or(c.step as f64 <= step, |n| n.contains(&c.name))).copied().collect();
    let (seeds, jitter) = (num("seeds", 300.0)?, num("jitter", 0.0)?);
    if seeds < 1.0 || seeds.fract() != 0.0 { return Err(format!("--seeds는 1 이상의 정수: {}", js::num(seeds))); }
    let bases = arg(argv, "seed-bases").unwrap_or("7919").split(',').map(|x| number("seed-bases", x)).collect::<Res<Vec<_>>>()?;
    let gun_back = arg(argv, "gun-back").unwrap_or("across");
    let sets = bases.iter().map(|&b| cell_table(&engine, &concepts, &defs, &forms, seeds as usize, b, jitter, band, GunBack::parse(gun_back))).collect::<Res<Vec<_>>>()?;

    let cells = merge_sets(&sets);
    print!("{}", table_text(&cells));
    let s = summarize(&cells, seeds * bases.len() as f64);
    if sets.len() > 1 { println!("\n시드 묶음마다의 실패한 칸: {}", sets.iter().zip(&bases).map(|(t, b)| format!("{}부터 {}", js::num(*b), n_fail(t))).collect::<Vec<_>>().join(", ")); }
    let pct = |x: f64| percent(x, 0);
    println!("\n칸 {}개 중 실패 {}개 ({}%). 실패한 칸을 모두 덮는 가장 적은 줄: {}개 ({}). 덧셈 모형이 설명하지 못한 변동: {}%. 몫의 표준편차(%p): 종류 {}, 수비 {}, 대형 {}, 칸마다 따로 {}. 0야드 이하의 평균 {}%",
        s.n_cells, s.n_fail, pct(s.fail_share), s.cover_size, s.cover_lines.join(", "), pct(s.interaction_share), pct(s.parts.concept_sd), pct(s.parts.defense_sd), pct(s.parts.formation_sd), pct(s.parts.interaction_sd), pct(s.mean_loss));
    let matchup = (band == Band::Matchup).then(|| matchup_report(&cells));
    if let Some(m) = &matchup { print!("{}", m.text()); }

    let Some(out) = given(argv, "out") else { return Ok(()) };
    let mut meta = Map::new();
    let mut put = |k: &str, v: Value| { meta.insert(k.into(), v); };
    put("bundle", json!(if v2 { "v2" } else { "v1" }));
    put("band", json!(band_name));
    put("handoff_accel", accel.map_or(json!(if n21 { "handoff.ts (N21)" } else { "handoff.ts" }), |a| json!(a)));
    put("aim_kind", if no_aim { json!("none") } else { arg(argv, "aim-kind").map_or(json!(DEFAULT_AIM_KIND), |k| json!(k)) });
    put("aim", if no_aim { json!("none") } else { json!(given(argv, "w-aim").map_or(Ok(1.0), |s| number("w-aim", s))?) });
    put("rule_overrides", overrides_record(rule_over));
    for (k, v) in scheme_over.as_object().unwrap() { put(k, v.clone()); }
    if let Some(s) = spread { put("handoff_spread", json!(s.name())); }
    if let Some(s) = snap { put("snap_spread", json!(s)); }
    put("gun_back", json!(gun_back));
    put("shared", json!(flag("--shared")));
    put("scheme_blocking", json!(scheme_blocking));
    put("rule", json!(arg(argv, "rule").unwrap_or("params/run_play.json")));
    put("scheme", json!(arg(argv, "scheme").unwrap_or("params/run_scheme.json")));
    put("seeds", json!(seeds));
    put("seed_bases", json!(bases));
    put("jitter", json!(jitter));
    put("held", json!(held));
    put("shared_constants", json!(shared()));
    put("kind_constants", json!(KIND_CONST));
    put("argv", json!(argv));
    let mut file = json!({ "meta": meta, "summary": s });
    if let Some(m) = &matchup { file["matchup"] = m.record(); }
    file["per_seed_set"] = sets.iter().zip(&bases).map(|(t, b)| json!({ "seed_base": b, "n_fail": n_fail(t) })).collect();
    file["cells"] = json!(cells);
    std::fs::write(out, js::stringify(&file, 1) + "\n").map_err(|e| format!("{out}: {e}"))
}
fn main() { if let Err(e) = run(&argv()) { eprintln!("{e}"); std::process::exit(1); } }
