//! bundle, validate, matchup, stats를 TypeScript의 정답표(golden/book.mjs)와 견준다. GOLDEN_DIR/book.json이 있어야 돈다.
use football_engine::{bundle::*, field::resolve_alignments, matchup::*, sim::root, stats::*, types::*, validate::*};
use serde::Serialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, sync::LazyLock};

/// 처음으로 다른 곳. 수는 f64로 같아야 한다 (-0은 0과 같다).
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(a.get(k).unwrap_or(&Value::Null), b.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ if got == want => None,
        _ => Some(format!("{at}: Rust {got}, TypeScript {want}")),
    }
}
/// got에 있는 이름만 견준다.
fn lost(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Object(a), Value::Object(b)) => a.iter().find_map(|(k, x)| lost(x, b.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).find_map(|(x, y)| lost(x, y, at)),
        _ => diff(got, want, at),
    }
}
fn val(x: impl Serialize) -> Value { serde_json::to_value(x).unwrap() }
fn attempt(r: Res<impl Serialize>) -> Value { match r { Ok(x) => json!({ "ok": x }), Err(e) => json!({ "err": e }) } }
fn num(x: f64) -> Value { if x.is_finite() { json!(x) } else { json!(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" }) } }
fn f(v: &Value) -> f64 { v.as_f64().unwrap() }
fn s(v: &Value) -> &str { v.as_str().unwrap() }
fn stay(v: &Value) -> &'static str { Box::leak(s(v).to_string().into_boxed_str()) }
fn read<T: serde::de::DeserializeOwned>(v: &Value) -> T { serde_json::from_value(v.clone()).unwrap() }
fn setup(v: &Value) -> FieldSetup { FieldSetup { ball_x: f(&v["ballX"]), los_y: f(&v["losY"]) } }

fn spec_json(d: &DefenseSpec) -> Value {
    let mut o = json!({ "id": d.id, "name": d.name, "front": d.front, "shell": d.shell, "rush": d.rush });
    for (k, on) in [("box8", d.box8), ("heldOut", d.held_out), ("v2", d.v2)] { if on { o[k] = json!(true); } }
    o
}
fn concept_json(c: &RunConcept) -> Value {
    let mut o = json!({ "name": c.name, "scheme": c.scheme, "aim": { "anchorSlot": c.aim.anchor_slot, "dx": c.aim.dx }, "cutback": c.cutback, "step": c.step });
    for (slot, kind) in c.kinds { o["kinds"][*slot] = json!(kind); }
    if let Some(a) = c.formations { o["formations"] = json!(a); }
    o
}
fn spots(p: &Play, at: FieldSetup, keep: impl Fn(&Player) -> bool) -> Vec<Spot> {
    let al = resolve_alignments(p, at, None).unwrap();
    p.formation.players.iter().filter(|q| keep(q)).map(|q| Spot { x: al[&q.slot].x - at.ball_x, y: al[&q.slot].y - at.los_y, ol: matches!(q.position.as_str(), "C" | "G" | "T") }).collect()
}
/// golden/book.mjs의 edit와 같다.
fn edit(play: &mut Value, e: &Value) {
    let at = e["at"].as_array().unwrap();
    let (last, parent) = at.split_last().unwrap();
    let mut o = play;
    for k in parent { o = match (o, k) { (Value::Array(a), Value::Number(_)) => match a.get_mut(k.as_u64().unwrap() as usize) { Some(x) => x, None => return }, (Value::Object(m), Value::String(k)) => match m.get_mut(k) { Some(x) => x, None => return }, _ => return }; }
    match (o, last) {
        (Value::Array(a), Value::Number(k)) => {
            let k = k.as_u64().unwrap() as usize;
            if k >= a.len() { return; }
            if e["dup"] == true { let x = a[k].clone(); a.push(x); } else if let Some(x) = e.get("set") { a[k] = x.clone(); } else { a.remove(k); }
        }
        (Value::Object(m), Value::String(k)) if e["dup"] != true => { if let Some(x) = e.get("set") { m.insert(k.clone(), x.clone()); } else { m.shift_remove(k); } }
        _ => {}
    }
}
static EXAMPLES: LazyLock<BTreeMap<String, Value>> = LazyLock::new(|| std::fs::read_dir(root().join("examples")).unwrap().map(|e| e.unwrap()).map(|e| (e.file_name().into_string().unwrap(), serde_json::from_str(&std::fs::read_to_string(e.path()).unwrap()).unwrap())).collect());
fn edited(a: &Value) -> Value {
    let mut p = EXAMPLES[s(&a["f"])].clone();
    for e in a["edits"].as_array().unwrap() { edit(&mut p, e); }
    p
}
fn play_of(a: &Value) -> Play {
    let c = CONCEPTS.iter().find(|c| c.name == s(&a["c"])).unwrap();
    run_play_of(c, FormationName::parse(s(&a["f"])).unwrap(), f(&a["dir"]), GunBack::parse(s(&a["gunBack"])))
}

fn run(name: &str, a: &Value) -> Value {
    match name {
        "concepts" => CONCEPTS.iter().map(concept_json).collect(),
        "formations" => FORMATIONS.iter().map(|x| json!(x.name())).collect(),
        "defenses" => DEFENSE_BUNDLE.iter().chain(&DEFENSE_BUNDLE_V2).filter(|d| !["E10", "E11", "E12"].contains(&d.id)).map(spec_json).collect(),
        "formationPlayers" => val(formation_players(read(&a["f"]), f(&a["dir"]), read(&a["gunBack"]))),
        "runPlayOf" => val(play_of(a)),
        "cell" => {
            let (play, at, d) = (play_of(a), setup(&a["setup"]), DEFENSE_BUNDLE.iter().chain(&DEFENSE_BUNDLE_V2).find(|d| d.id == s(&a["d"])).unwrap());
            let def = build_defense(d, &play, at, &DefenseOpts { edge_wide: f(&a["edgeWide"]) }).unwrap();
            let m = matchup_of(&spots(&play, at, |q| q.position != "QB" && q.slot != "F"), &spots(&def, at, |_| true)).unwrap();
            json!({ "m": m, "band": band_of(m.m as f64, load_matchup()), "ok": [sideline_ok(&play, at).unwrap(), sideline_ok(&def, at).unwrap()], "def": def })
        }
        "buildDefense" => {
            let d = &a["spec"];
            let spec = DefenseSpec { id: stay(&d["id"]), name: stay(&d["name"]), front: read(&d["front"]), shell: read(&d["shell"]), rush: read(&d["rush"]), box8: read(&d["box8"]), held_out: false, v2: read(&d["v2"]) };
            attempt(build_defense(&spec, &read(&a["play"]), setup(&a["setup"]), &DefenseOpts { edge_wide: f(&a["edgeWide"]) }))
        }
        "sidelineOk" => attempt(sideline_ok(&read(&a["play"]), setup(&a["setup"]))),
        "matchupOf" => val(matchup_of(&read::<Vec<Spot>>(&a["off"]), &read::<Vec<Spot>>(&a["def"]))),
        "loadMatchup" => val(load_matchup()),
        "bandOf" => val(band_of(f(&a["m"]), &a.get("P").map_or(*load_matchup(), read))),
        "stats" => { let v: Vec<f64> = read(&a["v"]); json!([num(mean(&v)), num(quantile(&v, f(&a["p"])))]) }
        "loadPlay" => val(load_play(root().join("examples").join(s(&a["f"]))).unwrap()),
        "playErrors" => {
            let p = edited(a);
            let errs = play_errors(&p);
            // 통과한 작전은 types.rs의 꼴로 빠짐없이 읽힌다. 모르는 이름은 버린다
            if errs.is_empty() { match serde_json::from_value::<Play>(p.clone()) { Ok(q) => if let Some(d) = lost(&val(q), &p, "") { return json!(d); }, Err(e) => return json!(e.to_string()) } }
            val(errs)
        }
        "loadPlayFile" => {
            let file = std::env::temp_dir().join(format!("golden_book_{}.json", std::process::id()));
            std::fs::write(&file, edited(a).to_string()).unwrap();
            let got = load_play(&file).map_err(|e| e.replace(&file.display().to_string(), "<파일>"));
            std::fs::remove_file(&file).unwrap();
            attempt(got)
        }
        "schemaErrors" => val(schema_errors(&a["v"], &a["schema"], &a["schema"], "$")),
        _ => panic!("모르는 함수: {name}"),
    }
}

#[test]
fn golden_book() {
    let Ok(dir) = std::env::var("GOLDEN_DIR") else { println!("GOLDEN_DIR이 없어 건너뜀"); return };
    let all: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/book.json")).unwrap()).unwrap();
    let (mut n, mut bad, mut first) = (BTreeMap::<&str, usize>::new(), BTreeMap::<&str, usize>::new(), vec![]);
    for c in all["cases"].as_array().unwrap() {
        let name = s(&c["fn"]);
        *n.entry(name).or_default() += 1;
        if let Some(d) = diff(&run(name, &c["args"]), &c["out"], "") { *bad.entry(name).or_default() += 1; if first.len() < 5 { first.push(format!("{name}{d}\n  입력 {}", c["args"].to_string().chars().take(600).collect::<String>())); } }
    }
    println!("견준 수 {n:?}");
    assert!(bad.is_empty(), "다른 것 {bad:?}\n{}", first.join("\n"));
}
