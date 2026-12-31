//! passplay와 aftercatch가 TypeScript와 비트까지 같은가. 답은 golden/passplay.mjs가 만든다 (GOLDEN_DIR/passplay.json).
use football_engine::{aftercatch::*, dropkinds::*, js::Rng, kinematics::Limits, passplay::*, run::{DefClass, Mover}, sim::{Frame, PlayerTrace}, types::*};
use rayon::prelude::*;
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap};

fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
/// 처음 다른 곳. 없는 이름은 null과 같고(JSON에는 무한대도 null) -0은 0과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ => if match (got.as_f64(), want.as_f64()) { (Some(x), Some(y)) => x == y, _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
/// golden/passplay.mjs의 hash.
fn hash(xs: impl IntoIterator<Item = f64>) -> String {
    let (mut a, mut b) = (2166136261u32, 5381u32);
    for x in xs { let u = (x + 0.0).to_bits(); for w in [u as u32, (u >> 32) as u32] { a = (a ^ w).wrapping_mul(16777619); b = b.wrapping_mul(33).wrapping_add(w) ^ (b >> 15); } }
    format!("{a:08x}{b:08x}")
}
fn path_hash(p: &[Vec2]) -> String { hash(p.iter().flat_map(|q| [q.x, q.y])) }
fn numbers(f: &[Frame]) -> impl Iterator<Item = f64> { f.iter().flat_map(|q| [q.t, q.pos.x, q.pos.y, q.speed]) }
fn frames(f: &[Frame], full: bool) -> Value { let mut o = json!({ "n": f.len(), "hash": hash(numbers(f)) }); if full { o["frames"] = numbers(f).collect(); } o }
fn trace(p: &PlayerTrace, full: bool) -> Value {
    let mut o = frames(&p.frames, full);
    o["who"] = json!(format!("{} {} {}", p.slot, p.position, p.label.as_deref().unwrap_or("-")));
    o["route"] = json!(p.route.as_ref().map(|r| format!("{} {} {}", r.stop_at_end, r.open_end, path_hash(&r.points))));
    o
}
fn traces(ps: &[PlayerTrace], full: bool) -> Value { ps.iter().map(|p| trace(p, full)).collect() }

/// TypeScript의 PassPlayOptions의 규칙 쪽: 없으면 기본값, false면 끔.
fn rules(v: &Value) -> PassRules {
    let d = PassRules::default();
    fn or<T: DeserializeOwned>(v: &Value, k: &str, base: T) -> T { v.get(k).map_or(base, get) }
    fn off<T: DeserializeOwned>(v: &Value, k: &str, base: Option<T>) -> Option<T> { match v.get(k) { None => base, Some(Value::Bool(false)) => None, Some(x) => Some(get(x)) } }
    PassRules {
        rule: or(v, "rule", d.rule), man_rule: or(v, "manRule", d.man_rule), zone_rule: or(v, "zoneRule", d.zone_rule), ball_rule: or(v, "ballRule", d.ball_rule), qb_rule: or(v, "qbRule", d.qb_rule), rush_rule: or(v, "rushRule", d.rush_rule),
        after_catch_rule: off(v, "afterCatchRule", d.after_catch_rule), in_bounds: off(v, "inBounds", d.in_bounds), drop_kinds: off::<DropKinds>(v, "dropKinds", d.drop_kinds), fake_rule: or(v, "fakeRule", d.fake_rule),
    }
}
struct Book { offense: HashMap<String, Play>, defense: HashMap<String, Play>, rules: HashMap<String, PassRules>, limits: Vec<Limits> }
#[derive(Deserialize)]
struct File { offense: HashMap<String, Play>, defense: HashMap<String, Play>, rules: HashMap<String, Value>, limits: Vec<Limits>, cases: Vec<Value> }
fn load() -> Option<(Book, Vec<Value>)> {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR이 없어 건너뜀"); return None };
    let x: File = serde_json::from_str(&std::fs::read_to_string(std::path::Path::new(&dir).join("passplay.json")).unwrap()).unwrap();
    Some((Book { offense: x.offense, defense: x.defense, rules: x.rules.iter().map(|(k, v)| (k.clone(), rules(v))).collect(), limits: x.limits }, x.cases))
}
fn num(v: &Value, k: &str) -> Option<f64> { v.get(k).and_then(Value::as_f64) }
fn run(book: &Book, a: &Value) -> Res<PassPlayResult> {
    let s = |k: &str| a[k].as_str().unwrap();
    let opt = PassPlayOptions { setup: FieldSetup { ball_x: f(&a["setup"]["ballX"]), los_y: f(&a["setup"]["losY"]) }, duration: f(&a["duration"]), limits: &book.limits[a["lim"].as_u64().unwrap() as usize], rules: &book.rules[s("rule")], seed: num(a, "seed"), goal_y: num(a, "goalY") };
    simulate_pass_play(&book.offense[s("o")], &book.defense[s("d")], &opt)
}
fn after_json(r: &AfterCatchOutcome) -> Value {
    json!({ "yards": r.yards, "endTime": r.end_time, "ended": r.ended, "n": r.carrier.len(), "hash": std::iter::once(&r.carrier).chain(&r.mates).chain(&r.defenders).map(|p| path_hash(p)).collect::<Vec<_>>() })
}
fn play(book: &Book, a: &Value, full: bool) -> Value {
    let r = match run(book, a) { Ok(r) => r, Err(e) => return json!({ "error": e }) };
    let after = r.after_catch.as_ref().map(|c| { let mut o = after_json(&c.run); o["gain"] = json!(c.gain); o });
    json!({ "setup": { "ballX": r.setup.ball_x, "losY": r.setup.los_y }, "dt": r.dt, "setTime": r.set_time, "pass": r.pass, "reads": r.reads, "pressureTime": r.pressure_time, "sack": r.sack, "beaten": r.beaten,
        "players": traces(&r.players, full), "defenders": traces(&r.defenders, full), "rushers": traces(&r.rushers, full), "ball": frames(&r.ball, full), "afterCatch": after })
}
fn after(a: &Value) -> Value {
    let s = &a["scene"];
    let body = |v: &Value| Mover { pos: get(&v["pos"]), vel: get(&v["vel"]), lim: get(&v["lim"]) };
    let all = |k: &str| s[k].as_array().unwrap().iter();
    let scene = CatchScene { carrier: body(&s["carrier"]), mates: all("mates").map(body).collect(), defenders: all("defenders").map(|d| (body(d), get::<DefClass>(&d["cls"]))).collect(), x_min: num(s, "xMin"), x_max: num(s, "xMax"), goal_y: num(s, "goalY") };
    after_json(&simulate_after_catch(&scene, &get(&a["rule"]), num(a, "seed").map(Rng::of).as_mut(), f(&a["duration"]), f(&a["dt"])))
}

#[test]
fn golden() {
    let Some((book, cases)) = load() else { return };
    let results: Vec<(String, Option<String>)> = cases.par_iter().map(|c| {
        let (name, a, want) = (c["fn"].as_str().unwrap(), &c["args"], &c["out"]);
        let got = match name {
            "play" => play(&book, a, want.pointer("/ball/frames").is_some()),
            "after" => after(a),
            "const" => json!({ "DEFAULT_AFTER_CATCH": DEFAULT_AFTER_CATCH, "RUN_VALUES": RUN_VALUES, "TURN_SPEED": TURN_SPEED }),
            x => panic!("모르는 이름: {x}"),
        };
        (name.to_string(), diff(&got, want, name).map(|b| format!("{b}\n{}", a.to_string().chars().take(1500).collect::<String>())))
    }).collect();
    let mut count = BTreeMap::<&str, (usize, usize)>::new();
    for (name, bad) in &results { let e = count.entry(name).or_default(); e.0 += 1; e.1 += bad.is_some() as usize; }
    println!("이름: (모두, 다름) {count:?}");
    for (_, bad) in results.iter().filter(|r| r.1.is_some()).take(5) { println!("{}\n", bad.as_ref().unwrap()); }
    assert!(count.values().all(|c| c.1 == 0) && count["play"].0 > 1000);
}

/// 빠르기: GOLDEN_DIR을 주고 --ignored --nocapture로 부른다. 한 스레드.
#[test]
#[ignore]
fn speed() {
    let Some((book, cases)) = load() else { return };
    let plays: Vec<&Value> = cases.iter().filter(|c| c["fn"] == "play" && c["args"]["rule"] == "default" && c["out"].get("error").is_none()).map(|c| &c["args"]).collect();
    let start = std::time::Instant::now();
    let thrown = plays.iter().filter(|a| run(&book, a).unwrap().pass.is_some()).count();
    println!("{}번 (던짐 {thrown}), {:?}", plays.len(), start.elapsed());
}
