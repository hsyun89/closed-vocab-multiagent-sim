//! zone, qb, dropkinds가 TypeScript와 비트까지 같은가. 답은 golden/pass.mjs가 만든다 (GOLDEN_DIR/pass.json).
use football_engine::{coverage::Observed, dropkinds::*, kinematics::MotionLimits, qb::*, types::*, zone::*};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// 유한하지 않은 수는 글로 적혀 있다.
fn num(v: &Value) -> Option<f64> { v.as_f64().or_else(|| match v.as_str()? { "NaN" => Some(f64::NAN), "Infinity" => Some(f64::INFINITY), "-Infinity" => Some(f64::NEG_INFINITY), _ => None }) }
fn f(v: &Value) -> f64 { num(v).unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn n(x: f64) -> Value { if x.is_finite() { json!(x) } else if x.is_nan() { json!("NaN") } else { json!(if x > 0.0 { "Infinity" } else { "-Infinity" }) } }
fn p(q: Vec2) -> Value { json!({ "x": n(q.x), "y": n(q.y) }) }
fn paths(a: &[Vec2]) -> Value { a.iter().map(|q| p(*q)).collect() }
/// 처음 다른 곳. 없는 이름은 null과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(&got[k], &want[k], &format!("{at}.{k}"))),
        _ => if match (num(got), num(want)) { (Some(x), Some(y)) => x == y || (x.is_nan() && y.is_nan()), _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
fn to<T: Serialize>(x: T) -> Value { serde_json::to_value(x).unwrap() }

struct Start { start: Vec2, role: ZoneRole, lim: MotionLimits, fake: Option<FakeStep> }
fn start(a: &Value) -> Start { Start { start: get(&a["start"]), role: get(&a["role"]), lim: get(&a["lim"]), fake: get(&a["fake"]) } }
fn homes(t: &Value) -> Option<(Vec<(Vec2, bool)>, usize)> { Some((t.get("homes")?.as_array()?.iter().map(|h| (get(&h["home"]), get(&h["deep"]))).collect(), get(&t["me"]))) }
fn constant(name: &str) -> Value {
    match name {
        "ZONE_ROLES" => Value::Object(ZONE_ROLES.iter().map(|(c, roles)| (c.to_string(), Value::Object(roles.iter().map(|(r, z)| { assert_eq!(zone_role(c, r), Some(z)); (r.to_string(), to(z)) }).collect()))).collect()),
        "N39_ZONE_RULE" => to(N39_ZONE_RULE), "DEFAULT_ZONE_RULE" => to(DEFAULT_ZONE_RULE), "DEFAULT_RESULT_MODEL" => to(&DEFAULT_RESULT_MODEL), "N39_QB_RULE" => to(&N39_QB_RULE), "DEFAULT_QB_RULE" => to(&DEFAULT_QB_RULE),
        "OPEN_DEPTHS" => to(OPEN_DEPTHS), "RUN_UP" => to(RUN_UP), "DROP_KINDS" => to(&DROP_KINDS), "DEFAULT_DROP_KINDS" => to(&DEFAULT_DROP_KINDS), "NO_ROLLOUT" => to(&NO_ROLLOUT), "DEFAULT_FAKE_RULE" => to(DEFAULT_FAKE_RULE), "ROLL_MARGIN" => to(ROLL_MARGIN), "HOT_RUSHER" => to(HOT_RUSHER),
        _ => panic!("모르는 상수: {name}"),
    }
}
fn view(v: &Value) -> ReadView<'_> { ReadView { slot: v["slot"].as_str().unwrap(), separation: f(&v["separation"]), depth: num(&v["depth"]), ready_time: num(&v["readyTime"]), p_complete: num(&v["pComplete"]), run_up: v["runUp"] == true, man: v["man"] == true } }

fn run(name: &str, a: &Value, rules: &[QbRule]) -> Value {
    let rule = || -> QbRule { match a["rule"].as_u64() { Some(i) => rules[i as usize].clone(), None => get(&a["rule"]) } };
    match name {
        "const" => constant(a["name"].as_str().unwrap()),
        "playZoneTeam" => {
            let ds: Vec<ZoneStart> = a["defenders"].as_array().unwrap().iter().map(|d| { let s = start(d); ZoneStart { start: s.start, role: s.role, lim: s.lim, fake: s.fake } }).collect();
            play_zone_team(&get::<Vec<Vec<Vec2>>>(&a["receivers"]), &ds, get(&a["origin"]), &get(&a["rule"])).iter().map(|q| paths(q)).collect()
        }
        "playZone" => {
            let (s, h) = (start(a), homes(&a["team"]));
            let team = h.as_ref().map(|(homes, me)| ZoneTeam { homes, me: *me });
            paths(&play_zone(&get::<Vec<Vec<Vec2>>>(&a["receivers"]), s.start, &s.role, get(&a["origin"]), &s.lim, &get(&a["rule"]), f(&a["dt"]), team.as_ref(), s.fake))
        }
        "stepZoneDefender" => {
            let (s, h, rule) = (start(a), homes(&a["team"]), get::<ZoneRule>(&a["rule"]));
            let team = h.as_ref().map(|(homes, me)| ZoneTeam { homes, me: *me });
            let mut d = init_zone_defender(s.start, &s.role, get(&a["origin"]), &rule, s.fake);
            let init = json!({ "pos": p(d.pos), "vel": p(d.vel), "role": to(d.role), "home": p(d.home), "losY": d.los_y, "fake": d.fake.map(|(spot, until)| json!({ "spot": p(spot), "until": until })) });
            d.vel = get(&a["vel"]);
            let steps: Vec<Value> = a["steps"].as_array().unwrap().iter().map(|k| {
                let seen: Vec<Observed> = k["seen"].as_array().unwrap().iter().map(|o| Observed { pos: get(&o["pos"]), vel: get(&o["vel"]), past: None }).collect();
                step_zone_defender(&mut d, f(&k["t"]), &seen, &s.lim, &rule, f(&k["dt"]), team.as_ref());
                json!({ "pos": p(d.pos), "vel": p(d.vel) })
            }).collect();
            json!({ "init": init, "cushion": cushion_of(&s.role, &rule), "steps": steps })
        }
        "qbRule" => to(rule()),
        "probability" => { let (r, s, d) = (rule(), f(&a["separation"]), f(&a["distance"])); [completion_probability(s, &r, d), interception_probability(s, &r, d), air_time(d, &r), open_need(&r, d - 10.0), man_ease(&r, d - 10.0), run_extra(&r, d - 10.0)].map(n).into_iter().collect() }
        "needs" => { let (r, d) = (rule(), f(&a["depth"])); [open_need(&r, d), man_ease(&r, d), run_extra(&r, d)].map(n).into_iter().collect() }
        "leadPoint" => { let (aim, time) = lead_point(get(&a["qb"]), get(&a["receiver"]), get(&a["vel"]), &rule()); json!({ "aim": p(aim), "time": n(time) }) }
        "breakTime" => to(break_time(&get::<Vec<Vec2>>(&a["path"]))),
        "decideRead" => {
            let (r, prog, set_time) = (rule(), get::<Vec<String>>(&a["progression"]), f(&a["setTime"]));
            let mut passed = Passed::new();
            let steps: Vec<Value> = a["steps"].as_array().unwrap().iter().map(|k| {
                let views: Vec<ReadView> = k["views"].as_array().unwrap().iter().map(view).collect();
                let out = to(decide_read(f(&k["t"]), set_time, &prog, &views, &r, &mut passed));
                let left: Vec<&str> = unpassed(&views, &passed).iter().map(|v| v.slot).collect();
                json!({ "out": out, "passed": passed.iter().collect::<BTreeMap<_, _>>().into_iter().collect::<Vec<_>>(), "unpassed": left })
            }).collect();
            to(steps)
        }
        "qbArg" => match qb_arg(&get::<Vec<String>>(&a["argv"])) { Ok(r) => to(r), Err(e) => json!({ "error": e }) },
        "qbCandidate" => to(qb_candidate(QbCandidate { p_open: num(&a["pOpen"]), read_dwell: num(&a["readDwell"]), read_noise: num(&a["readNoise"]) })),
        "dropArg" => match drop_arg(&get::<Vec<String>>(&a["argv"])) { None => Value::Null, Some(None) => json!(false), Some(Some(k)) => to(k) },
        "fakeClass" => to(fake_class(a["role"].as_str().unwrap())),
        "dropKind" => to(drop_kind(a["drop"].as_str().unwrap()).map(|(kind, side)| json!({ "kind": kind, "side": side }))),
        "hotTarget" => to(hot_target(&get(&a["task"]), get(&a["rushers"]), get(&a["blockers"]))),
        "dropFrames" => drop_frames(&get(&a["curve"]), f(&a["side"]), get(&a["start"]), f(&a["duration"]), f(&a["dt"]), get(&a["sideline"])).iter().map(|q| json!({ "t": q.t, "pos": p(q.pos), "speed": n(q.speed) })).collect(),
        _ => panic!("모르는 함수: {name}"),
    }
}

#[test]
fn golden_pass() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR가 없어 건너뜀 (golden/pass.mjs로 만든다)"); return };
    let file: Value = serde_json::from_slice(&std::fs::read(std::path::Path::new(&dir).join("pass.json")).unwrap()).unwrap();
    let rules: Vec<QbRule> = get(&file["qbRules"]);
    let mut counts: BTreeMap<&str, (usize, usize)> = BTreeMap::new();
    let mut bad = vec![];
    for (i, c) in file["cases"].as_array().unwrap().iter().enumerate() {
        let name = c["fn"].as_str().unwrap();
        let e = counts.entry(name).or_default();
        e.0 += 1;
        if let Some(d) = diff(&run(name, &c["args"], &rules), &c["out"], "out") { e.1 += 1; if e.1 <= 3 { bad.push(format!("{i}번 {name} {d}")); } }
    }
    println!("(경우, 다름) {counts:?}");
    assert!(bad.is_empty(), "TypeScript와 다름:\n{}", bad.join("\n"));
}
