//! engine, passengine, intent, cells와 두 명령줄이 TypeScript와 비트까지 같은가. 답은 golden/eval.mjs가 만든다 (GOLDEN_DIR/eval.json, 한 줄에 하나).
use football_engine::{args::over, bundle::*, cells::*, dropkinds::drop_arg, engine::*, handoff::SpreadKind, intent::*, js::Rng, kinematics::Limits, passengine::*, passplay::*, qb::DEFAULT_QB_RULE, redraw::Drawing, run::*, runplay::*, sim::*, types::*, validate::load_play, zone::DEFAULT_ZONE_RULE};
use rayon::prelude::*;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::PathBuf, process::Command, sync::{Arc, LazyLock}};

static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
static PLAYS: LazyLock<BTreeMap<String, Play>> = LazyLock::new(|| std::fs::read_dir(root().join("examples")).unwrap().map(|f| { let p = f.unwrap().path(); (p.file_stem().unwrap().to_str().unwrap().to_string(), load_play(&p).unwrap()) }).collect());
fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn num(v: &Value) -> Option<f64> { v.as_f64() }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn n(v: &Value) -> usize { v.as_u64().unwrap() as usize }
fn s(v: &Value) -> &str { v.as_str().unwrap() }
fn argv(v: &Value) -> Vec<String> { if v.is_null() { vec![] } else { get(v) } }
/// 처음 다른 곳. 없는 이름은 null과 같고 -0은 0과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ => if match (num(got), num(want)) { (Some(x), Some(y)) => x == y, _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
/// 자바스크립트가 스스로 낸 오류(TypeError, SyntaxError)의 자리에는 어떤 오류든 온다.
fn res(r: Res<Value>, want: &Value) -> Value { r.unwrap_or_else(|e| if want["crash"] == true { json!({ "crash": true }) } else { json!({ "error": e }) }) }

fn policy(c: &Mover, ds: &[RunDefender], bs: &[Vec2], x0: f64, x1: f64) -> f64 { 0.4 * libm::sin(c.pos.x + ds[0].pos.y - bs[0].x) + (if ds[1].engaged { 0.1 } else { 0.0 }) + 0.001 * (x1 + x0) }
/// golden/eval.mjs의 engine.
fn engine(e: &Value) -> Res<RuleEngine> {
    if let Some(name) = e["name"].as_str() { return engine_of(name); }
    let p = &e["pass"];
    let mut pass = PassRules::default();
    if p["after"] == false { pass.after_catch_rule = None; }
    match &p["inBounds"] { Value::Bool(false) => pass.in_bounds = None, Value::Number(x) => pass.in_bounds = x.as_f64(), _ => {} }
    if let Some(d) = p["drop"].as_str() { pass.drop_kinds = drop_arg(&[d.into()]).unwrap(); }
    if p["qb"].is_object() { pass.qb_rule = over(&DEFAULT_QB_RULE.clone(), &p["qb"])?; }
    if p["zone"].is_object() { pass.zone_rule = over(&DEFAULT_ZONE_RULE, &p["zone"])?; }
    let shared = e["shared"] == true;
    Ok(rule_engine(RuleEngineOptions {
        run_rule: over(&DEFAULT_RUN_RULE, &rule_overrides(&argv(&e["argv"]))?)?,
        scheme_rule: if e["scheme"].is_array() || shared { over(&SchemeRule { shared: Some(shared), ..DEFAULT_SCHEME_RULE }, &scheme_overrides(&argv(&e["scheme"]))?)? } else { DEFAULT_SCHEME_RULE },
        scheme_blocking: e["schemeBlocking"] != false, carrier_policy: (e["policy"] == true).then(|| Arc::new(policy) as OwnedPolicy), handoff_accel: num(&e["handoffAccel"]), handoff_n21: e["n21"] == true, no_aim: e["noAim"] == true,
        handoff_spread: get::<Option<SpreadKind>>(&e["handoffSpread"]), snap_spread: get(&e["snapSpread"]), leave_aim: e["leaveAim"] == true, pass, ..Default::default()
    }))
}

/// golden/eval.mjs의 hash.
fn hash(points: impl Iterator<Item = Vec2>) -> [u32; 2] {
    let (mut a, mut b) = (2166136261u32, 5381u32);
    for p in points { for x in [p.x, p.y] { let u = (x + 0.0).to_bits(); for w in [u as u32, (u >> 32) as u32] { a = (a ^ w).wrapping_mul(16777619); b = b.wrapping_mul(33).wrapping_add(w) ^ (b >> 15); } } }
    [a, b]
}
fn spots<'a>(traces: impl Iterator<Item = &'a PlayerTrace>) -> impl Iterator<Item = Vec2> { traces.flat_map(|p| p.frames.iter().map(|f| f.pos)) }
fn run_out(q: &RunPlayResult) -> Value { json!({ "gain": q.gain, "endTime": q.end_time, "ended": q.ended.name(), "contactTime": q.contact_time, "contactGain": q.contact_gain, "handoffTime": q.handoff_time, "hash": hash(spots(q.players.iter().chain(&q.defenders))) }) }
fn pass_out(q: &PassPlayResult) -> Value { json!({ "setTime": q.set_time, "pass": q.pass, "sack": q.sack, "pressureTime": q.pressure_time, "beaten": q.beaten, "after": q.after_catch.as_ref().map(|a| json!([a.run.yards, a.gain, a.run.end_time, a.run.ended.name()])), "hash": hash(spots(q.players.iter().chain(&q.defenders).chain(&q.rushers))) }) }
fn play(g: &RuleEngine, a: &Value) -> Res<Value> {
    let (off, def, seed) = (&PLAYS[s(&a["off"])], &PLAYS[s(&a["def"])], num(&a["seed"]));
    let ctx = PlayContext { goal_y: num(&a["goalY"]), ..PlayContext::new(SETUP, &LIMITS) };
    Ok(match s(&a["kind"]) {
        "run" => run_out(&g.run_play(off, def, &ctx, seed)?),
        "pass" => pass_out(&g.pass_play(off, def, &ctx, seed)?),
        _ => {
            let i = run_input_of(off, def, &RunPlayOptions { seed, leave_aim: true, scheme_rule: Some(SchemeRule { kick: Some(0.5), ..DEFAULT_SCHEME_RULE }), ..RunPlayOptions::new(SETUP, 12.0, &LIMITS) })?.input;
            let q = g.run_from_snap(&i, seed);
            json!({ "gain": q.gain, "endTime": q.end_time, "ended": q.ended.name(), "hash": hash(q.carrier.iter().chain(q.blockers.iter().flatten()).chain(q.defenders.iter().flatten()).copied()) })
        }
    })
}
fn engine_case(a: &Value) -> Res<Value> {
    let g = engine(&a["e"])?;
    let plays: Vec<Value> = a["out"]["plays"].as_array().ok_or("TypeScript에서는 오류인 이름")?.iter().map(|p| { let mut q = p.clone(); q["out"] = res(play(&g, p), &p["out"]); q }).collect();
    Ok(json!({ "name": g.name(), "plays": plays }))
}
fn opt(a: &Value) -> IntentOptions { IntentOptions { seed_base: f(&a["base"]), ..Default::default() } }
fn table(a: &Value) -> Res<Value> {
    let (names, ids): (Vec<String>, Vec<String>) = (get(&a["concepts"]), get(&a["defs"]));
    let concepts: Vec<RunConcept> = CONCEPTS.iter().filter(|c| names.iter().any(|x| x == c.name)).copied().collect();
    let defs: Vec<DefenseSpec> = DEFENSE_BUNDLE.iter().chain(&DEFENSE_BUNDLE_V2).filter(|d| ids.iter().any(|x| x == d.id)).copied().collect();
    Ok(json!(cell_table(&engine(&a["e"])?, &concepts, &defs, &get::<Vec<_>>(&a["forms"]), n(&a["seeds"]), f(&a["base"]), f(&a["jitter"]), if a["band"] == "matchup" { Band::Matchup } else { Band::Flat }, GunBack::parse(s(&a["gun"])))?))
}
/// 규칙 파일을 임시로 적고 부른다.
fn with_file(name: String, body: &Value, f: impl FnOnce(Option<&str>) -> Res<Value>) -> Res<Value> {
    if body.is_null() { return f(None); }
    let path = std::env::temp_dir().join(name);
    std::fs::write(&path, body.to_string()).unwrap();
    let out = f(path.to_str());
    std::fs::remove_file(&path).unwrap();
    out
}
/// 명령줄 그대로 부른다. 결과 파일의 경로는 OUT으로 바꾸어 글자까지 견준다.
fn cli(i: usize, a: &Value) -> Value {
    let (args, want) = (argv(&a["args"]), &a["out"]);
    let file: PathBuf = std::env::temp_dir().join(format!("golden_eval_{}_{i}.json", std::process::id()));
    let (path, cells) = (file.to_str().unwrap().replace('\\', "/"), a["bin"] == "cells");
    let mut c = Command::new(if cells { env!("CARGO_BIN_EXE_cells") } else { env!("CARGO_BIN_EXE_intent") });
    c.args(&args).current_dir(root());
    if cells && !args.iter().any(|x| x == "--out=") { c.arg(format!("--out={path}")); }
    let out = c.output().unwrap();
    let body = std::fs::read_to_string(&file).ok().map(|s| s.replace(&path, "OUT"));
    let _ = std::fs::remove_file(&file);
    // 자바스크립트의 JSON.parse가 낸 글은 견주지 않는다
    let error = if want["error"].is_string() { let e = String::from_utf8(out.stderr).unwrap().trim_end().to_string(); assert!(!e.is_empty()); if s(&want["error"]).contains("JSON") { want["error"].clone() } else { json!(e) } } else { Value::Null };
    json!({ "status": out.status.code(), "stdout": String::from_utf8(out.stdout).unwrap(), "error": error, "file": body })
}
fn verdict(v: Verdict) -> Value { json!({ "pass": v.pass, "measured": v.measured }) }
fn answer(i: usize, a: &Value) -> Value {
    let want = &a["out"];
    match s(&a["fn"]) {
        "engine" => res(engine_case(a), want),
        "sightRule" => res(sight_rule(s(&a["name"])).map(|r| json!(r)), want),
        "intent" => { let only: Vec<String> = get(&a["only"]); json!(run_all_tests(&engine(&a["e"]).unwrap(), opt(a), |id| only.iter().any(|x| x == id)).unwrap()) }
        "x4Cell" => json!(x4_cell(&engine(&a["e"]).unwrap(), &opt(a), n(&a["c"])).unwrap()),
        "r10Gains" => json!(r10_gains(&engine(&a["e"]).unwrap(), &opt(a), n(&a["from"]), n(&a["to"])).unwrap()),
        "r10Verdict" => verdict(r10_verdict(&get::<Vec<f64>>(&a["g"]))),
        "x4Verdict" => verdict(x4_verdict(&get::<Vec<Vec<Drawing>>>(&a["cells"]))),
        "mirror" => json!(mirror_play(&get(&a["play"]))),
        "jittered" => json!(jittered(&get(&a["play"]), f(&a["by"]), f(&a["seed"]))),
        "matchup" => json!(matchup_of_plays(&get(&a["off"]), &get(&a["def"])).unwrap()),
        "cellTable" => table(a).unwrap(),
        "cellStats" => { let (cells, seeds): (Vec<Cell>, _) = (get(&a["cells"]), f(&a["seeds"])); json!({ "cover": min_cover(&cells), "share": interaction_share(&cells), "parts": variance_parts(&cells, seeds), "summary": summarize(&cells, seeds), "table": table_text(&cells) }) }
        "loadRule" => res(with_file(format!("golden_eval_{}_{i}.json", std::process::id()), &a["file"], |p| load_rule(p, &argv(&a["argv"])).map(|r| overrides_record(json!(r)))), want),
        "loadScheme" => with_file(format!("golden_eval_{}_{i}.json", std::process::id()), &a["file"], |p| load_scheme(p).map(|(rule, wide)| json!({ "rule": rule, "wide": wide }))).unwrap(),
        "ruleFileRun" => {
            let file = |k: &str| format!("golden_eval_{}_{i}_{k}.json", std::process::id());
            res(with_file(file("rule"), &a["rule"], |rf| with_file(file("scheme"), &a["scheme"], |sf| {
                let g = rule_engine(RuleEngineOptions { run_rule: load_rule(rf, &[])?, scheme_rule: load_scheme(sf)?.0, ..Default::default() });
                Ok(run_out(&g.run_play(&PLAYS[s(&a["off"])], &PLAYS[s(&a["def"])], &PlayContext::new(SETUP, &LIMITS), num(&a["seed"]))?))
            })), want)
        }
        "defaults" => { let g = RuleEngine::default(); want.as_array().unwrap().iter().map(|w| { let ctx = PlayContext::new(SETUP, &LIMITS); let (def, seed) = (&PLAYS[s(&w["def"])], num(&w["seed"])); let mut q = w.clone(); q["out"] = json!([run_out(&g.run_play(&PLAYS[s(&w["off"])], def, &ctx, seed).unwrap()), pass_out(&g.pass_play(&PLAYS[s(&w["pass"])], def, &ctx, seed).unwrap())]); q }).collect() }
        "cli" => cli(i, a),
        other => panic!("모르는 이름: {other}"),
    }
}

#[test]
fn golden() {
    let Ok(dir) = std::env::var("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR가 없어 건너뜀 (golden/eval.mjs의 머리를 보라)"); return };
    let text = std::fs::read_to_string(PathBuf::from(dir).join("eval.json")).unwrap();
    let lines: Vec<&str> = text.lines().filter(|l| l.starts_with("{\"fn\"")).collect();
    assert!(lines.len() > 5000);
    let wrong: Vec<String> = lines.par_iter().enumerate().filter_map(|(i, l)| {
        let mut a: Value = serde_json::from_str(l.trim_end_matches(',')).unwrap();
        let got = answer(i, &a);
        let d = diff(&got, &a["out"], "out")?;
        a["out"] = Value::Null;
        Some(format!("{i}번 {} {}\n  {}", a["fn"], a.to_string().chars().take(400).collect::<String>(), d.chars().take(3000).collect::<String>()))
    }).collect();
    assert!(wrong.is_empty(), "{}개 가운데 {}개가 다름\n{}", lines.len(), wrong.len(), wrong.iter().take(8).cloned().collect::<Vec<_>>().join("\n"));
    eprintln!("{}개 모두 같음", lines.len());
}
/// 검증용 수비는 다른 선택지를 함께 주지 않으면 열리지 않는다. 아무것도 돌리지 않고 오류로 끝나야 한다.
#[test]
fn held_is_refused() {
    let out = Command::new(env!("CARGO_BIN_EXE_cells")).args(["--bundle=v2", "--held"]).output().unwrap();
    assert!(!out.status.success() && out.stdout.is_empty());
}
/// 난수의 줄기: 같은 시드로 흔든 수비는 같은 자리에 선다.
#[test]
fn jitter_repeats() {
    let d = &PLAYS["defense_cover3"];
    assert_eq!(jittered(d, 0.1, 5.0), jittered(d, 0.1, 5.0));
    assert_ne!(jittered(d, 0.1, 5.0), jittered(d, 0.1, 6.0));
    assert_eq!(Rng::of(5.0).next(), Rng::new(5).next());
}
