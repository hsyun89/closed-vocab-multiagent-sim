//! kinematics, route, tempo, sim, coverage, protection, defense, ballreact의 함수를 하나씩, 그리고 아무렇게나 만든 작전의 패스 플레이를 TypeScript의 답(golden/parts.mjs → GOLDEN_DIR/parts.json)과 견준다.
use football_engine::{ballreact::*, coverage::*, defense::*, dropkinds::DropKinds, engine::*, field::resolve_alignments, js, js::Rng, kinematics::*, passengine::engine_of, passplay::*, protection::*, qb::qb_arg, route::*, sim::*, tempo::*, types::*};
use rayon::prelude::*;
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Value, json};
use std::{collections::BTreeMap, panic::{AssertUnwindSafe, catch_unwind}, sync::atomic::Ordering};

fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn opt(v: &Value, k: &str) -> Option<f64> { v.get(k).and_then(Value::as_f64) }
fn setup(v: &Value) -> FieldSetup { FieldSetup { ball_x: f(&v["ballX"]), los_y: f(&v["losY"]) } }
/// JSON에 없는 수는 글로 적는다 (-0도).
fn n(x: f64) -> Value { if x.is_finite() && !(x == 0.0 && x.is_sign_negative()) { json!(x) } else if x == 0.0 { json!("-0") } else { json!(if x.is_nan() { "NaN" } else if x > 0.0 { "Infinity" } else { "-Infinity" }) } }
fn p(q: Vec2) -> Value { json!({ "x": n(q.x), "y": n(q.y) }) }
/// 처음 다른 곳과, 0의 부호만 다른 곳의 수.
fn diff(got: &Value, want: &Value, at: &str, zero: &mut usize) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"), zero)),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"), zero)),
        _ => {
            let num = |v: &Value| if v == "-0" { Some(0.0) } else { v.as_f64() };
            if match (num(got), num(want)) { (Some(x), Some(y)) => { if x == 0.0 && y == 0.0 && (got == "-0") != (want == "-0") { *zero += 1; } x == y } _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) }
        }
    }
}
/// golden/parts.mjs의 hash.
#[derive(Clone)]
struct Hash(u32, u32);
impl Hash {
    fn new() -> Self { Hash(2166136261, 5381) }
    fn eat(&mut self, w: u32) { self.0 = (self.0 ^ w).wrapping_mul(16777619); self.1 = self.1.wrapping_mul(33).wrapping_add(w) ^ (self.1 >> 15); }
    fn num(&mut self, x: f64) { let u = if x.is_nan() { 7e300 } else { x + 0.0 }.to_bits(); self.eat(u as u32); self.eat((u >> 32) as u32); }
    fn text(&mut self, s: &str) { for b in s.bytes() { self.eat(b as u32); } }
    fn frames(&mut self, fr: &[Frame]) { for q in fr { for x in [q.t, q.pos.x, q.pos.y, q.speed] { self.num(x); } } }
    fn path(&mut self, ps: &[Vec2]) { for q in ps { self.num(q.x); self.num(q.y); } }
    fn done(&self) -> String { format!("{:08x}{:08x}", self.0, self.1) }
}
fn who(t: &PlayerTrace) -> String { format!("{} {} {} {}", t.slot, t.position, t.label.as_deref().unwrap_or("-"), t.route.as_ref().map_or("-".into(), |r| format!("{} {}", r.stop_at_end, r.open_end))) }
fn trace(h: &mut Hash, t: &PlayerTrace) { h.text(&who(t)); if let Some(r) = &t.route { h.path(&r.points); } h.frames(&t.frames); }
fn traces(ts: &[PlayerTrace]) -> String { let mut h = Hash::new(); for t in ts { trace(&mut h, t); } h.done() }
fn route_of(v: &Value) -> CompiledRoute { CompiledRoute { points: get(&v["points"]), stop_at_end: v["stopAtEnd"] == true, open_end: v["openEnd"] == true } }
fn route_json(r: &CompiledRoute) -> Value { json!({ "points": r.points.iter().map(|q| p(*q)).collect::<Vec<_>>(), "stopAtEnd": r.stop_at_end, "openEnd": r.open_end }) }
fn frames_json(fr: &[Frame]) -> Value { fr.iter().map(|q| json!({ "t": n(q.t), "pos": p(q.pos), "speed": n(q.speed) })).collect() }
fn observed(v: &Value) -> Observed { Observed { pos: get(&v["pos"]), vel: get(&v["vel"]), past: v.get("past").map(get) } }

/// 수비가 없으면 거리가 무한대고, 규칙의 값이 빠지면 NaN이다. JSON에는 없는 수라 글로 적는다.
fn pass_json(q: &PassOutcome) -> Value {
    let mut o = json!(q);
    for (k, x) in [("separationAtThrow", q.separation_at_throw), ("separationAtArrival", q.separation_at_arrival), ("predictedSeparation", q.predicted_separation), ("completionProbability", q.completion_probability), ("interceptionProbability", q.interception_probability)] { o[k] = n(x); }
    o
}
fn rules(v: &Value) -> PassRules {
    let d = PassRules::default();
    fn or<T: DeserializeOwned>(v: &Value, k: &str, base: T) -> T { v.get(k).map_or(base, get) }
    fn off<T: DeserializeOwned>(v: &Value, k: &str, base: Option<T>) -> Option<T> { match v.get(k) { None => base, Some(Value::Bool(false)) => None, Some(x) => Some(get(x)) } }
    PassRules {
        rule: or(v, "rule", d.rule), man_rule: or(v, "manRule", d.man_rule), zone_rule: or(v, "zoneRule", d.zone_rule), ball_rule: or(v, "ballRule", d.ball_rule), qb_rule: or(v, "qbRule", d.qb_rule), rush_rule: or(v, "rushRule", d.rush_rule),
        after_catch_rule: off(v, "afterCatchRule", d.after_catch_rule), in_bounds: off(v, "inBounds", d.in_bounds), drop_kinds: off::<DropKinds>(v, "dropKinds", d.drop_kinds), fake_rule: or(v, "fakeRule", d.fake_rule),
    }
}

fn run(name: &str, a: &Value, limits: &Limits) -> Value {
    let points = |k: &str| get::<Vec<Vec2>>(&a[k]);
    let lim = || get::<MotionLimits>(&a["lim"]);
    match name {
        "compileRoute" => route_json(&compile_route(&get(&a["task"]), get(&a["start"]), setup(&a["setup"]), a.get("settleLength").map_or(SETTLE_LENGTH, f))),
        "effortFor" => {
            let (r, rule) = (route_of(&a["route"]), get::<TempoRule>(&a["rule"]));
            let e = effort_for(&r, &rule, a.get("tempo").map(get), opt(a, "delay"));
            let mut out = json!({ "depth": n(designed_depth(&r, &rule)), "effort": { "reactionDelay": n(e.reaction_delay), "accelScale": n(e.accel_scale), "cruiseSpeed": n(e.cruise_speed), "cornerTolerance": n(e.corner_tolerance) } });
            if let Some(t) = e.stop_time { out["effort"]["stopTime"] = n(t); }
            out
        }
        "followPath" => frames_json(&follow_path(&route_of(&a["route"]), &lim(), &get(&a["effort"]), f(&a["duration"]))),
        "cruiseForDepth" => n(cruise_for_depth(f(&a["depth"]), &get(&a["rule"]))),
        "path" => {
            let q = Path::new(points("points"));
            let from: Vec<f64> = get(&a["from"]);
            let project = |w: f64| points("p").iter().zip(&from).map(|(x, &s)| n(q.project(*x, s, w))).collect::<Vec<_>>();
            json!({ "cum": q.cum.iter().map(|x| n(*x)).collect::<Vec<_>>(), "length": n(q.length()), "at": get::<Vec<f64>>(&a["s"]).iter().map(|s| p(q.at(*s))).collect::<Vec<_>>(), "project": project(4.0), "project2": project(1.5), "turn": (1..q.points.len() - 1).map(|i| n(q.turn_at(i))).collect::<Vec<_>>() })
        }
        "stepAlongPath" => {
            let (q, stop, st) = (Path::new(points("points")), a["stopAtEnd"] == true, &a["state"]);
            let r = CompiledRoute { points: q.points.clone(), stop_at_end: stop, open_end: !stop };
            let mut s = MoverState { pos: get(&st["pos"]), vel: get(&st["vel"]), progress: f(&st["progress"]), stopping: st["stopping"] == true };
            (0..40).map(|_| { s = step_along_path(s, &r, &q, &lim(), &get(&a["eff"]), f(&a["dt"])); json!({ "pos": p(s.pos), "vel": p(s.vel), "progress": n(s.progress), "stopping": s.stopping }) }).collect()
        }
        "cornerSpeed" => n(corner_speed(f(&a["theta"]), f(&a["aLat"]), f(&a["tol"]))),
        "stepTowardVelocity" => { let (x, v) = step_toward_velocity(get(&a["pos"]), get(&a["vel"]), get(&a["want"]), &lim(), f(&a["accelScale"]), f(&a["dt"])); json!([p(x), p(v)]) }
        "coverReceiver" => cover_receiver(&points("rec"), get(&a["start"]), &lim(), &get(&a["rule"]), f(&a["ballX"])).into_iter().map(p).collect(),
        "stepManDefender" => {
            let d = &a["d"];
            let d = DefenderState { pos: get(&d["pos"]), vel: get(&d["vel"]), trailing: d["trailing"] == true, leverage: f(&d["leverage"]), peak: f(&d["peak"]), broke: d["broke"] == true, wide: f(&d["wide"]) };
            let s = step_man_defender(&d, &observed(&a["seen"]), &lim(), &get(&a["rule"]), 0.02);
            json!({ "pos": p(s.pos), "vel": p(s.vel), "trailing": s.trailing, "leverage": n(s.leverage), "peak": n(s.peak), "broke": s.broke, "wide": n(s.wide) })
        }
        "assignBlockers" => json!(assign_blockers(&points("rush"), &points("block"))),
        "stepRush" => {
            let mut rs: Vec<Rusher> = a["rushers"].as_array().unwrap().iter().map(|r| Rusher { pos: get(&r["pos"]), vel: get(&r["vel"]), cls: get(&r["cls"]), lim: get(&r["lim"]), blockers: get(&r["blockers"]), engaged: false, shed_after: opt(r, "shedAfter"), engaged_time: 0.0, free: false }).collect();
            let mut bs: Vec<Blocker> = a["blockers"].as_array().unwrap().iter().map(|b| Blocker { pos: get(&b["pos"]), vel: get(&b["vel"]), lim: get(&b["lim"]) }).collect();
            let (qb, mv, rule, dt) = (get::<Vec2>(&a["qb"]), get::<Vec2>(&a["move"]), get::<RushRule>(&a["rule"]), f(&a["dt"]));
            let mut out = vec![];
            for k in 0..120 {
                step_rush(&mut rs, &mut bs, v2(qb.x + k as f64 * mv.x, qb.y + k as f64 * mv.y), &rule, dt);
                if k % 10 == 9 { out.push(json!([rs.iter().map(|r| json!([n(r.pos.x), n(r.pos.y), n(r.vel.x), n(r.vel.y), n(r.engaged_time), r.engaged, r.free])).collect::<Vec<_>>(), bs.iter().map(|b| json!([n(b.pos.x), n(b.pos.y), n(b.vel.x), n(b.vel.y)])).collect::<Vec<_>>()])); }
            }
            json!(out)
        }
        "rng" => {
            let (mut r, rule) = (Rng::of(f(&a["seed"])), get::<RushRule>(&a["rule"]));
            let mut o: Vec<Value> = (0..5).map(|_| n(r.next())).collect();
            for c in [RushClass::Edge, RushClass::Interior, RushClass::Other] { o.push(n(draw_shed_after(c, &rule, &mut r))); }
            o.push(n(r.next()));
            json!(o)
        }
        "breakOnBall" => {
            let before: Option<Vec<Vec2>> = a.get("before").map(get);
            let seen = |k: usize| before.as_ref().unwrap()[k];
            break_on_ball(get(&a["pos"]), get(&a["vel"]), get(&a["aim"]), get(&a["aim"]), f(&a["frames"]) as usize, &lim(), &get(&a["rule"]), before.as_ref().map(|_| &seen as &dyn Fn(usize) -> Vec2)).into_iter().map(p).collect()
        }
        "resolveDefense" => {
            let (off, def, at) = (get::<Play>(&a["off"]), get::<Play>(&a["def"]), setup(&a["setup"]));
            let all = || -> Res<Value> {
                let al = resolve_alignments(&off, at, None)?;
                let d = resolve_defense(&def, &off, &al, at)?;
                Ok(json!({ "codes": opponent_codes(&off, &al, at), "D": {
                    "man": d.man.iter().map(|m| json!({ "slot": m.slot, "position": m.position, "covers": m.covers, "start": p(m.start) })).collect::<Vec<_>>(),
                    "zone": d.zone.iter().map(|m| json!({ "slot": m.slot, "position": m.position, "coverage": m.coverage, "role": m.role, "start": p(m.start) })).collect::<Vec<_>>(),
                    "rushers": d.rushers.iter().map(|m| json!({ "slot": m.slot, "position": m.position, "start": p(m.start) })).collect::<Vec<_>>() } }))
            };
            all().unwrap_or_else(|e| json!({ "error": e }))
        }
        "simulate" => match simulate(&get(&a["off"]), setup(&a["setup"]), f(&a["duration"]), limits, a.get("rule").map(get::<TempoRule>).as_ref()) {
            Ok(r) => r.players.iter().map(|t| { let mut h = Hash::new(); trace(&mut h, t); json!([who(t), h.done()]) }).collect(),
            Err(e) => json!({ "error": e }),
        },
        "passPlay" => {
            let r = simulate_pass_play(&get(&a["off"]), &get(&a["def"]), &PassPlayOptions { setup: setup(&a["setup"]), duration: f(&a["duration"]), limits, rules: &rules(&a["opt"]), seed: opt(a, "seed"), goal_y: opt(a, "goalY") });
            let r = match r { Ok(r) => r, Err(e) => return json!({ "error": e }) };
            let mut ball = Hash::new(); ball.frames(&r.ball);
            json!({ "dt": r.dt, "setTime": r.set_time, "pass": r.pass.as_ref().map(pass_json), "reads": r.reads, "pressureTime": r.pressure_time, "sack": r.sack, "beaten": r.beaten, "players": traces(&r.players), "defenders": traces(&r.defenders), "rushers": traces(&r.rushers), "ball": ball.done(),
                "after": r.after_catch.as_ref().map(|c| { let mut h = Hash::new(); for q in std::iter::once(&c.run.carrier).chain(&c.run.mates).chain(&c.run.defenders) { h.path(q); } json!({ "yards": c.run.yards, "gain": c.gain, "endTime": c.run.end_time, "ended": c.run.ended, "paths": h.done() }) }) })
        }
        "engineOf" => {
            let g = match engine_of(a["name"].as_str().unwrap()) { Ok(g) => g, Err(e) => return json!({ "error": e }) };
            let r = g.pass_play(&get(&a["off"]), &get(&a["def"]), &PlayContext { setup: setup(&a["setup"]), limits, goal_y: None }, opt(a, "seed")).unwrap();
            json!({ "name": g.name(), "pass": r.pass.as_ref().map(pass_json), "sack": r.sack, "gain": r.after_catch.as_ref().map(|c| c.gain), "defenders": traces(&r.defenders) })
        }
        "qbArg" => match qb_arg(&get::<Vec<String>>(&a["argv"])) { Ok(q) => { let q = q.unwrap(); let mut o = json!(q); o["readNoise"] = q.read_noise.map_or(json!("없음"), n); o } Err(e) => json!({ "error": e }) },
        "number" => { let (x, d) = (if a["x"] == "-0" { -0.0 } else { f(&a["x"]) }, f(&a["d"]) as usize); json!({ "text": js::num(x), "fixed": js::to_fixed(x, d), "fix": n(js::fix(x, d)), "round": n(js::round(x)), "sign": n(js::sign(x)), "u32": js::to_u32(x) }) }
        x => panic!("모르는 이름: {x}"),
    }
}

#[derive(Deserialize)]
struct File { limits: Limits, cases: Vec<Value> }
#[test]
fn golden() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR이 없어 건너뜀"); return };
    let file: File = serde_json::from_str(&std::fs::read_to_string(std::path::Path::new(&dir).join("parts.json")).unwrap()).unwrap();
    std::panic::set_hook(Box::new(|_| {})); // TypeScript가 멈추는 입력에서는 Rust도 멈춘다
    let one = |c: &Value| -> (String, usize, Option<String>) {
        let (name, a) = (c["fn"].as_str().unwrap(), &c["args"]);
        let got = catch_unwind(AssertUnwindSafe(|| run(name, a, &file.limits))).unwrap_or_else(|e| json!({ "crash": true, "why": e.downcast_ref::<String>().cloned().unwrap_or_default() }));
        let mut zero = 0;
        let bad = if c["out"]["crash"] == true && (got["crash"] == true || got.get("error").is_some()) { None } else { diff(&got, &c["out"], name, &mut zero) };
        (name.to_string(), zero, bad.map(|b| format!("{b}\n{}", a.to_string().chars().take(3000).collect::<String>())))
    };
    // STEER_NO_OVERSHOOT은 모두가 함께 쓰는 스위치라 그것을 켜는 것만 따로 돈다
    let (on, off): (Vec<&Value>, Vec<&Value>) = file.cases.iter().partition(|c| c["args"]["noOvershoot"] == true);
    let mut results: Vec<_> = off.par_iter().map(|c| one(c)).collect();
    STEER_NO_OVERSHOOT.store(true, Ordering::Relaxed);
    results.extend(on.iter().map(|c| one(c)));
    STEER_NO_OVERSHOOT.store(false, Ordering::Relaxed);
    let _ = std::panic::take_hook();
    let mut count = BTreeMap::<&str, (usize, usize, usize)>::new();
    for (name, zero, bad) in &results { let e = count.entry(name).or_default(); e.0 += 1; e.1 += bad.is_some() as usize; e.2 += zero; }
    println!("이름: (모두, 다름, 0의 부호만 다름) {count:?}");
    let mut shown = BTreeMap::<&str, usize>::new();
    for (name, _, bad) in &results { if let Some(b) = bad { let k = shown.entry(name).or_default(); *k += 1; if *k <= 3 { println!("{b}\n"); } } }
    assert!(count.values().all(|c| c.1 == 0 && c.2 == 0) && count["passPlay"].0 > 1000);
}
