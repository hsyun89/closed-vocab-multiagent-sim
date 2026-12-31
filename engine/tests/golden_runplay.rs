//! runplay와 redraw가 TypeScript와 비트까지 같은가. 답은 golden/runplay.mjs가 만든다 (GOLDEN_DIR/runplay.json, 한 줄에 하나).
use football_engine::{args::over, coverage::STEER_NO_OVERSHOOT, field::resolve_alignments, handoff::SpreadKind, js::Rng, kinematics::Limits, redraw::*, run::*, runplay::*, sim::*, types::*};
use rayon::prelude::*;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::{LazyLock, atomic::Ordering::Relaxed};

static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
type Plays = BTreeMap<String, Play>;
fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn num(v: &Value) -> Option<f64> { v.as_f64() }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn n(v: &Value) -> usize { v.as_u64().unwrap() as usize }
fn argv(v: &Value) -> Vec<String> { if v.is_null() { vec![] } else { get(v) } }
/// 처음 다른 곳. 없는 이름은 null과 같고 -0은 0과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ => if match (num(got), num(want)) { (Some(x), Some(y)) => x == y, _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
/// 자바스크립트가 스스로 낸 오류(TypeError)의 자리에는 어떤 오류든 온다.
fn res(r: Res<Value>, want: &Value) -> Value { r.unwrap_or_else(|e| if want["crash"] == true { json!({ "crash": true }) } else { json!({ "error": e }) }) }
fn setup(v: &Value) -> FieldSetup { FieldSetup { ball_x: f(&v["ballX"]), los_y: f(&v["losY"]) } }
fn rule(o: &Value) -> RunRule { let r = over(&DEFAULT_RUN_RULE, &rule_overrides(&argv(&o["argv"])).unwrap()).unwrap(); if o["extra"].is_object() { over(&r, &o["extra"]).unwrap() } else { r } }
/// golden/runplay.mjs의 optOf. 규칙은 바꾼 것이 있을 때만 준다.
fn options<'a>(o: &Value, rule: &'a RunRule, policy: CarrierPolicy<'a>) -> RunPlayOptions<'a> {
    RunPlayOptions {
        run_rule: (o["argv"].is_array() || o["extra"].is_object()).then_some(rule),
        scheme_rule: o["scheme"].is_object().then(|| over(&SchemeRule { shared: Some(o["scheme"]["shared"] == true), ..DEFAULT_SCHEME_RULE }, &scheme_overrides(&argv(&o["scheme"]["argv"])).unwrap()).unwrap()),
        scheme_blocking: o["schemeBlocking"] != false, seed: num(&o["seed"]), carrier_policy: (o["policy"] == true).then_some(policy), handoff_accel: num(&o["handoffAccel"]), handoff_n21: o["handoff"] == "n21",
        no_aim: o["noAim"] == true, handoff_spread: get::<Option<SpreadKind>>(&o["handoffSpread"]), snap_spread: get(&o["snapSpread"]), leave_aim: o["leaveAim"] == true,
        ..RunPlayOptions::new(setup(&o["setup"]), f(&o["duration"]), &LIMITS)
    }
}
fn policy(c: &Mover, ds: &[RunDefender], bs: &[Vec2], x0: f64, x1: f64) -> f64 { 0.4 * libm::sin(c.pos.x + ds[0].pos.y - bs[0].x) + (if ds[1].engaged { 0.1 } else { 0.0 }) + 0.001 * (x1 + x0) }

/// golden/runplay.mjs의 hash.
fn hash<'a>(traces: impl Iterator<Item = &'a PlayerTrace>) -> [u32; 2] {
    let (mut a, mut b) = (2166136261u32, 5381u32);
    for p in traces.flat_map(|p| &p.frames) {
        for x in [p.t, p.pos.x, p.pos.y, p.speed] { let u = (x + 0.0).to_bits(); for w in [u as u32, (u >> 32) as u32] { a = (a ^ w).wrapping_mul(16777619); b = b.wrapping_mul(33).wrapping_add(w) ^ (b >> 15); } }
    }
    [a, b]
}
fn play(a: &Value, plays: &Plays) -> Res<Value> {
    let (o, r) = (&a["opt"], rule(&a["opt"]));
    STEER_NO_OVERSHOOT.store(o["steer"] == true, Relaxed);
    let (mut off, mut def) = (plays[a["off"].as_str().unwrap()].clone(), plays[a["def"].as_str().unwrap()].clone());
    if let Some(m) = a.get("move") {
        let (mut g, by) = (Rng::of(f(&m["seed"])), f(&m["by"]));
        let drawn = redrawn(&off, by, &mut g, |_| true, None)?;
        def = redrawn(&def, by, &mut g, |_| true, Some(&off))?;
        off = drawn;
    }
    let q = simulate_run_play(&off, &def, &options(o, &r, &policy))?;
    let all = || q.players.iter().chain(&q.defenders);
    let names = [&q.players, &q.defenders].map(|a| a.iter().map(|p| json!([p.slot, p.position, p.label])).collect::<Vec<_>>());
    let mut out = json!({ "setup": { "ballX": q.setup.ball_x, "losY": q.setup.los_y }, "dt": q.dt, "carrier": q.carrier, "handoffTime": q.handoff_time, "gain": q.gain, "endTime": q.end_time, "ended": q.ended.name(), "contactTime": q.contact_time, "contactGain": q.contact_gain, "names": names, "frames": all().map(|p| p.frames.len()).collect::<Vec<_>>(), "hash": hash(all()) });
    if a["out"].get("full").is_some() { out["full"] = all().map(|p| p.frames.iter().map(|f| [f.t, f.pos.x, f.pos.y, f.speed]).collect::<Vec<_>>()).collect(); }
    Ok(out)
}
fn role(r: &BlockRole) -> Value { json!({ "scheme": r.scheme, "dir": r.dir, "wide": r.wide, "slot": r.slot, "pull": r.pull, "noFront": r.no_front, "kind": r.kind, "aimX": r.aim_x }) }
fn input(a: &Value) -> Res<Value> {
    let (off, def, o, r): (Play, Play, _, _) = (get(&a["off"]), get(&a["def"]), &a["opt"], rule(&a["opt"]));
    let mut s = run_input_of(&off, &def, &options(o, &r, &policy))?;
    s.input.goal_y = num(&o["goalY"]);
    let (i, slots) = (&s.input, |v: &[&Player]| v.iter().map(|p| p.slot.clone()).collect::<Vec<_>>());
    let q = simulate_run(i, &r, 12.0, num(&o["seed"]).map(Rng::of).as_mut(), DT);
    let lane = i.lane.unwrap();
    Ok(json!({ "script": i.carrier_script, "lim": i.carrier_lim, "blockers": i.blockers.iter().map(|b| json!({ "pos": b.pos, "lim": b.lim, "role": role(&b.role.unwrap()) })).collect::<Vec<_>>(), "defenders": i.defenders.iter().map(|d| json!({ "pos": d.pos, "lim": d.lim, "cls": d.cls })).collect::<Vec<_>>(),
        "xMin": i.x_min, "xMax": i.x_max, "aim": i.aim, "leave": i.leave, "lane": { "dir": lane.dir, "ballX": lane.ball_x, "cutback": lane.cutback, "seed": lane.seed }, "hasScheme": i.scheme_rule.is_some(), "carrier": s.carrier.slot, "blockerNames": slots(&s.blockers), "idle": slots(&s.idle), "idlePos": s.idle_pos, "run": [json!(q.gain), json!(q.end_time), json!(q.ended.name())] }))
}
fn redraw(a: &Value, plays: &Plays) -> Res<Value> {
    let (off, def) = (&plays[a["off"].as_str().unwrap()], &plays[a["def"].as_str().unwrap()]);
    let (by, mut g, moved): (_, _, Option<Vec<String>>) = (f(&a["by"]), Rng::of(f(&a["seed"])), get(&a["moved"]));
    let pick = |s: &str| moved.as_ref().is_none_or(|m| m.iter().any(|x| x == s));
    let o = redrawn(off, by, &mut g, pick, None)?;
    Ok(json!([o, redrawn(def, by, &mut g, pick, (a["offense"] == true).then_some(off))?, g.next()]))
}
fn drawings(a: &Value, plays: &Plays) -> Res<Value> {
    let ds = drawings_of(&plays[a["off"].as_str().unwrap()], &plays[a["def"].as_str().unwrap()], n(&a["cell"]), n(&a["drawings"]), n(&a["seeds"]), get(&a["arm"]), f(&a["by"]), get(&a["snap"]), &rule_overrides(&argv(&a["over"]))?, a["shared"] == true, &scheme_overrides(&argv(&a["scheme"]))?)?;
    STEER_NO_OVERSHOOT.store(false, Relaxed);
    Ok(json!({ "ds": ds, "s2": cell_s2(&ds) }))
}
fn answer(a: &Value, plays: &Plays) -> Value {
    let want = &a["out"];
    match a["fn"].as_str().unwrap() {
        "play" => res(play(a, plays), want),
        "input" => res(input(a), want),
        "roles" => {
            let (p, s): (Play, _) = (get(&a["play"]), setup(&a["setup"]));
            res(resolve_alignments(&p, s, None).and_then(|al| Ok(block_roles(&p, &al, s, a["schemeBlocking"] == true)?.iter().map(|(k, v)| (k.to_string(), role(v))).collect::<Map<_, _>>().into())), want)
        }
        "redrawn" => res(redraw(a, plays), want),
        "drawings" => res(drawings(a, plays), want),
        "sensitivity" => {
            let cells: Vec<Vec<Drawing>> = get(&a["cells"]);
            let mut out = json!(sensitivity(&cells));
            if want.get("s2").is_some() { out["s2"] = cells.iter().map(|c| json!(cell_s2(c))).collect(); }
            out
        }
        "def_class" => json!(def_class(a["position"].as_str().unwrap())),
        "const" => json!([HANDOFF_TIME, HANDOFF_ACCEL]),
        "snap_arg" => res(snap_arg(&argv(&a["argv"])).map(|s| json!(s)), want),
        "snap_jitter" => { let mut j = snap_jitter(get(&a["spread"]), f(&a["seed"])); (0..44).map(|_| json!(j())).collect() }
        "legacy" => json!(legacy_handoff_script(get(&a["start"]), get(&a["aim"]), &get(&a["lim"]), &rule(a), f(&a["accel"]))),
        "nearest" => json!(nearest_to_aim(&get::<Vec<Vec2>>(&a["ds"]), f(&a["x"]))),
        x => panic!("모르는 이름: {x}"),
    }
}
/// 이름, 다른 곳 (없으면 None).
fn check(line: &str, plays: &Plays) -> (String, Option<String>) {
    let mut a: Value = serde_json::from_str(line).unwrap();
    let name = a["fn"].as_str().unwrap().to_string();
    let bad = diff(&answer(&a, plays), &a["out"], &name);
    let bad = bad.map(|b| { a.as_object_mut().unwrap().remove("out"); format!("{b}\n{}", a.to_string().chars().take(1500).collect::<String>()) });
    (name, bad)
}

#[test]
fn golden() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR이 없어 건너뜀"); return };
    let text = std::fs::read_to_string(std::path::Path::new(&dir).join("runplay.json")).unwrap();
    let plays: Plays = serde_json::from_str(text.lines().nth(1).unwrap().trim_end_matches(',')).unwrap();
    let lines: Vec<&str> = text.lines().filter(|l| l.starts_with("{\"fn\"")).map(|l| l.trim_end_matches(',')).collect();
    assert!(!lines.is_empty());
    // steer는 모두가 함께 쓰는 값이므로 그것을 켜는 것은 따로 차례로 돌린다
    let (one, many): (Vec<&str>, Vec<&str>) = lines.iter().partition(|l| l.starts_with("{\"fn\":\"drawings\"") || l.contains("\"steer\":true"));
    let mut results: Vec<(String, Option<String>)> = many.into_par_iter().map(|l| check(l, &plays)).collect();
    results.extend(one.into_iter().map(|l| check(l, &plays)));
    let mut count = BTreeMap::<&str, (usize, usize)>::new();
    for (name, bad) in &results { let e = count.entry(name).or_default(); e.0 += 1; e.1 += bad.is_some() as usize; }
    println!("이름: (모두, 다름) {count:?}");
    let mut seen = std::collections::HashSet::new();
    for (name, bad) in &results { if let Some(b) = bad && seen.insert(name) { println!("{b}\n"); } }
    assert!(count.values().all(|c| c.1 == 0));
}

/// 빠르기: GOLDEN_DIR을 주고 --ignored --nocapture로 부른다. 한 스레드.
#[test]
#[ignore]
fn speed() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { return };
    let text = std::fs::read_to_string(std::path::Path::new(&dir).join("runplay.json")).unwrap();
    let plays: Plays = serde_json::from_str(text.lines().nth(1).unwrap().trim_end_matches(',')).unwrap();
    let cases: Vec<(&Play, &Play, f64)> = text.lines().filter(|l| l.starts_with("{\"fn\":\"play\"")).map(|l| serde_json::from_str::<Value>(l.trim_end_matches(',')).unwrap()).filter(|a| a["out"].get("gain").is_some() && a["opt"]["seed"].is_number()).map(|a| (&plays[a["off"].as_str().unwrap()], &plays[a["def"].as_str().unwrap()], f(&a["opt"]["seed"]))).collect();
    let opt = |seed| RunPlayOptions { seed: Some(seed), ..RunPlayOptions::new(SETUP, 12.0, &LIMITS) };
    let start = std::time::Instant::now();
    for (o, d, seed) in &cases { std::hint::black_box(run_input_of(o, d, &opt(*seed)).unwrap()); }
    let input = start.elapsed();
    for (o, d, seed) in &cases { std::hint::black_box(simulate_run_play(o, d, &opt(*seed)).unwrap()); }
    println!("{}개, 입력만 {input:?}, 모두 {:?}", cases.len(), start.elapsed() - input);
}
