//! run과 handoff가 TypeScript와 비트까지 같은가. 답은 golden/run.mjs가 만든다 (GOLDEN_DIR/run.json, 한 줄에 하나).
use football_engine::{args::over, handoff::*, js::Rng, kinematics::MotionLimits, lane::{LANE_TERMS, LanePlay, pick_lane}, run::*, types::*};
use rayon::prelude::*;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn num(v: &Value) -> Option<f64> { v.as_f64() }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn list(v: &Value) -> &[Value] { v.as_array().map_or(&[], |a| a) }
/// -1과 없음은 None.
fn index(v: &Value) -> Option<usize> { v.as_i64().and_then(|i| usize::try_from(i).ok()) }
fn no(i: Option<usize>) -> i64 { i.map_or(-1, |i| i as i64) }
fn res(r: Res<Value>) -> Value { r.unwrap_or_else(|e| json!({ "error": e })) }
/// 처음 다른 곳. 없는 이름은 null과 같고 -0은 0과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ => if match (num(got), num(want)) { (Some(x), Some(y)) => x == y, _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
fn argv(a: &Value) -> Vec<String> { get(&a["argv"]) }
fn rule(a: &Value) -> RunRule { over(&over(&DEFAULT_RUN_RULE, &rule_overrides(&argv(a)).unwrap()).unwrap(), &a["extra"]).unwrap() }
fn role(v: &Value) -> Option<BlockRole> {
    let on = |k: &str| v[k] == true;
    v.is_object().then(|| BlockRole { scheme: get(&v["scheme"]), dir: f(&v["dir"]), wide: on("wide"), slot: get(&v.get("slot").cloned().unwrap_or_default()), pull: on("pull"), no_front: on("noFront"), kind: get(&v.get("kind").cloned().unwrap_or_default()), aim_x: v.get("aimX").and_then(num) })
}
fn mover(v: &Value) -> Mover { Mover { pos: get(&v["pos"]), vel: get(&v["vel"]), lim: get(&v["lim"]) } }
fn defender(v: &Value) -> RunDefender {
    let o = |k: &str| v.get(k).and_then(num);
    let vel = v.get("vel").map_or(v2(0.0, 0.0), get);
    RunDefender { vel, engaged: v["engaged"] == true, edge: v["edge"] == true, standoff: o("standoff"), lb_depth: o("lbDepth"), reach: o("reach"), box_weight: o("box"), shed_after: o("shedAfter"), ..RunDefender::at(get(&v["pos"]), get(&v["lim"]), get(&v["cls"])) }
}

fn assign(a: &Value) -> Value {
    set_shared(get(&a["shared"]));
    let b: Vec<(Vec2, BlockRole)> = list(&a["blockers"]).iter().map(|x| (get(&x["pos"]), role(&x["role"]).unwrap())).collect();
    let d: Vec<(Vec2, DefClass)> = list(&a["defenders"]).iter().map(|x| (get(&x["pos"]), get(&x["cls"]))).collect();
    let (bp, dp): (Vec<Vec2>, Vec<Vec2>) = (b.iter().map(|x| x.0).collect(), d.iter().map(|x| x.0).collect());
    let sr = over(&DEFAULT_SCHEME_RULE, &a["scheme"]).unwrap();
    let plan: Vec<Value> = assign_scheme_blocks(&b, &d, &sr, f(&a["maxReach"]), index(&a["leave"])).iter().map(|s| json!({ "home": s.home, "target": no(s.target), "reserved": no(s.reserved), "pullTo": s.pull_to, "meetFrom": s.meet_from, "climb": s.climb, "boxed": s.boxed })).collect();
    let ([left, right], span) = (line_edges(&bp, &dp), line_span(&bp));
    let boxes: Vec<Vec<f64>> = [BOX_BACK, BOX_BACK_DEPTH].iter().map(|bb| dp.iter().map(|p| box_weight(*p, span, bb)).collect()).collect();
    json!({ "plan": plan, "run": assign_run_blocks(&bp, &dp, f(&a["maxReach"])).into_iter().map(no).collect::<Vec<_>>(), "edges": { "left": no(left), "right": no(right) }, "span": span, "box": boxes })
}
fn steps(a: &Value) -> Value {
    let (rule, mut d, mut c, mut bm) = (rule(a), defender(&a["d"]), mover(&a["c"]), mover(&a["bm"]));
    let ds: Vec<RunDefender> = list(&a["ds"]).iter().map(defender).collect();
    let (bl, bv, bounds): (Vec<Vec2>, Option<Vec<Vec2>>, Option<[f64; 2]>) = (get(&a["bl"]), get(&a["bv"]), get(&a["bounds"]));
    let [x0, x1] = bounds.unwrap_or([f64::NEG_INFINITY, f64::INFINITY]);
    (0..40).map(|k| {
        let dir = (k % 10 == 9).then(|| turned(&c, 0.2));
        step_carrier(&mut c, &ds, &rule, 0.02, x0, x1, f(&a["drag"]), dir, get(&a["aim"]), f(&a["aimSide"]));
        step_run_defender(&mut d, f(&a["t0"]) + k as f64 * 0.02, &c, &bl, &rule, 0.02, bv.as_deref(), f(&a["shedPace"]), f(&a["slow"]));
        let (standoff, gain) = if k % 2 == 1 { (rule.standoff, rule.block_gain) } else { (0.7, 3.0) };
        step_run_blocker(&mut bm, d.pos, c.pos, 0.02, standoff, gain);
        json!([c.pos.x, c.pos.y, c.vel.x, c.vel.y, d.pos.x, d.pos.y, d.vel.x, d.vel.y, d.engaged_time, d.engaged as u8, d.free as u8, bm.pos.x, bm.pos.y, bm.vel.x, bm.vel.y, d.why])
    }).collect()
}
fn handoff(a: &Value) -> Value {
    let (start, aim, ball): (Vec2, Vec2, f64) = (get(&a["start"]), get(&a["aim"]), 80.0 / 3.0);
    let opt = HandoffOptions { shotgun: a["shotgun"] == true, lim: get(&a["lim"]), spread: get(&a["spread"]), seed: num(&a["seed"]) };
    let st = handoff_state_of(start, aim, ball, opt.shotgun, &DEFAULT_HANDOFF);
    json!({ "script": handoff_script(start, aim, ball, &opt, &DEFAULT_HANDOFF), "n21": handoff_script_n21(start, aim, ball, &N21_HANDOFF), "dir": play_dir_of(start, aim, ball), "state": st, "spot": handoff_spot(start, aim, &st), "kind": handoff_kind_of(start, aim, ball, &N21_HANDOFF) })
}
fn profile(a: &Value) -> Value {
    let (l, t, v, lim): (f64, f64, f64, MotionLimits) = (f(&a["L"]), f(&a["T"]), f(&a["v"]), get(&a["lim"]));
    let p = speed_profile(l, t, v, &lim);
    let at = [0.0, 0.1, 0.5, 0.9, 1.3, 2.0, 2.6].map(|x| p.at(x));
    json!({ "f": p.f, "wait": p.wait, "speed": p.speed, "capped": p.capped, "cruise": p.cruise, "at": at, "path": straight_script(get(&a["start"]), get(&a["aim"]), t, v, &lim) })
}
/// golden/run.mjs의 hash.
fn hash(o: &RunOutcome) -> [u32; 2] {
    let (mut a, mut b) = (2166136261u32, 5381u32);
    for p in o.carrier.iter().chain(o.blockers.iter().flatten()).chain(o.defenders.iter().flatten()) {
        for x in [p.x, p.y] { let u = (x + 0.0).to_bits(); for w in [u as u32, (u >> 32) as u32] { a = (a ^ w).wrapping_mul(16777619); b = b.wrapping_mul(33).wrapping_add(w) ^ (b >> 15); } }
    }
    [a, b]
}
fn input<'a>(i: &Value, scheme: &Value, policy: Option<CarrierPolicy<'a>>) -> RunInput<'a> {
    let o = |k: &str| i.get(k).and_then(num);
    let targets = |v: &Value| list(v).iter().map(index).collect::<Vec<_>>();
    let mut inp = RunInput::new(get(&i["carrierScript"]), get(&i["carrierLim"]),
        list(&i["blockers"]).iter().map(|b| RunBlockerIn { pos: get(&b["pos"]), lim: get(&b["lim"]), role: b.get("role").and_then(role) }).collect(),
        list(&i["defenders"]).iter().map(|d| RunDefenderIn { pos: get(&d["pos"]), lim: get(&d["lim"]), cls: get(&d["cls"]) }).collect());
    (inp.x_min, inp.x_max, inp.goal_y) = (o("xMin"), o("xMax"), o("goalY"));
    inp.scheme_rule = scheme.is_object().then(|| over(&DEFAULT_SCHEME_RULE, scheme).unwrap());
    inp.aim = i.get("aim").map(get);
    inp.lane = i.get("lane").map(|l| LanePlay { dir: f(&l["dir"]), ball_x: f(&l["ballX"]), cutback: l["cutback"] == true, seed: l.get("seed").and_then(num) });
    inp.carrier_policy = policy;
    inp.plan_from = i.get("planFrom").map(|p| PlanFrom { blockers: get(&p["blockers"]), defenders: get(&p["defenders"]) });
    inp.plan_schedule = i.get("planSchedule").map(|s| list(s).iter().map(targets).collect());
    inp.plan_targets = i.get("planTargets").map(targets);
    inp.ghosts = i.get("ghosts").map(get).unwrap_or_default();
    inp.leave = i.get("leave").and_then(index);
    inp.fixed_targets = i.get("fixedTargets").map(targets);
    inp
}
fn play(a: &Value, want: &Value) -> Value {
    let policy = |c: &Mover, ds: &[RunDefender], bs: &[Vec2], x0: f64, x1: f64| 0.4 * libm::sin(c.pos.x + ds[0].pos.y - bs[0].x) + (if ds[1].engaged { 0.1 } else { 0.0 }) + (if x1 < 100.0 { 0.001 * (x1 + x0) } else { 0.0 });
    let inp = input(&a["inp"], &a["scheme"], if a["policy"] == true { Some(&policy) } else { None });
    let mut random = num(&a["seed"]).map(Rng::of);
    let r = simulate_run(&inp, &rule(a), f(&a["duration"]), random.as_mut(), f(&a["dt"]));
    let mut out = json!({ "contactTime": r.contact_time, "contactY": r.contact_y, "endTime": r.end_time, "gain": r.gain, "ended": r.ended, "laneX": r.lane_x, "engaged": r.engaged.map(|e| json!({ "mine": e.mine, "brush": e.brush })), "frames": r.carrier.len(), "hash": hash(&r) });
    if want.get("paths").is_some() { out["paths"] = std::iter::once(&r.carrier).chain(&r.blockers).chain(&r.defenders).map(|q| q.iter().flat_map(|p| [p.x, p.y]).collect::<Vec<f64>>()).collect(); }
    out
}
fn answer(a: &Value) -> Value {
    match a["fn"].as_str().unwrap() {
        "rule_args" => { // 항의 무게는 TypeScript에서는 이름마다, 여기서는 차례대로 든다
            let mut o = res(rule_overrides(&argv(a)));
            if let Some(w) = o.pointer_mut("/lane/w") { *w = LANE_TERMS.iter().zip(list(w)).map(|(k, x)| (k.to_string(), x.clone())).collect::<Map<_, _>>().into(); }
            o
        }
        "scheme_args" => scheme_overrides(&argv(a)).map_or_else(|e| json!({ "error": e }), |v| v),
        "spread_arg" => res(spread_arg(&argv(a)).map(|k| json!(k))),
        "pick_lane" => {
            let (body, p) = (|v: &Value| (get::<Vec2>(&v["pos"]), get::<Vec2>(&v["vel"])), &a["p"]);
            let play = LanePlay { dir: f(&p["dir"]), ball_x: f(&p["ballX"]), cutback: true, seed: num(&p["seed"]) };
            json!(pick_lane(body(&a["c"]), &list(&a["ds"]).iter().map(body).collect::<Vec<_>>(), &get::<Vec<Vec2>>(&a["bl"]), f(&a["aimX"]), &play, &get(&a["w"]), 0.0, 160.0 / 3.0))
        }
        "assign" => assign(a),
        "quantile" => json!(quantile_draw(&get::<Vec<f64>>(&a["q"]), f(&a["u"]))),
        "quantile_at" => json!(quantile_at(&SPREAD_P, &get::<Vec<f64>>(&a["q"]), f(&a["u"]))),
        "steps" => steps(a),
        "handoff" => handoff(a),
        "profile" => profile(a),
        "run" => play(a, &a["out"]),
        x => panic!("모르는 이름: {x}"),
    }
}
/// 이름, 다른 곳 (없으면 None).
fn check(line: &str) -> (String, Option<String>) {
    let a: Value = serde_json::from_str(line).unwrap();
    let name = a["fn"].as_str().unwrap().to_string();
    let got = answer(&a);
    // 기록에 남는 이름의 차례도 같아야 한다
    let keys = |v: &Value| v.as_object().map(|o| o.iter().filter(|x| !x.1.is_null()).map(|x| x.0.clone()).collect::<Vec<_>>());
    let order = |a: &Value| (keys(&got) != keys(&a["out"])).then(|| format!("이름의 차례: Rust {:?}, TypeScript {:?}", keys(&got), keys(&a["out"])));
    let bad = diff(&got, &a["out"], &name).or_else(|| if name.ends_with("_args") { order(&a) } else { None });
    let input = || { let mut o: Map<String, Value> = a.as_object().unwrap().clone(); o.remove("out"); let s = Value::Object(o).to_string(); s.chars().take(1500).collect::<String>() };
    let bad = bad.map(|b| format!("{b}\n{}", input()));
    (name, bad)
}

#[test]
fn golden() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR이 없어 건너뜀"); return };
    let text = std::fs::read_to_string(std::path::Path::new(&dir).join("run.json")).unwrap();
    let lines: Vec<&str> = text.lines().filter(|l| l.starts_with("{\"fn\"")).map(|l| l.trim_end_matches(',')).collect();
    assert!(!lines.is_empty());
    // assign은 모두가 함께 쓰는 벌점 상수를 바꾸므로 따로 차례로 돌린다
    let (one, many): (Vec<&str>, Vec<&str>) = lines.iter().partition(|l| l.starts_with("{\"fn\":\"assign\""));
    let mut results: Vec<(String, Option<String>)> = one.into_iter().map(check).collect();
    set_shared(DEFAULT_SHARED);
    results.par_extend(many.into_par_iter().map(check));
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
    let text = std::fs::read_to_string(std::path::Path::new(&dir).join("run.json")).unwrap();
    let cases: Vec<Value> = text.lines().filter(|l| l.starts_with("{\"fn\":\"run\"")).take(4000).map(|l| serde_json::from_str(l.trim_end_matches(',')).unwrap()).filter(|a: &Value| a["dt"] == 0.02).collect();
    let inputs: Vec<(RunInput, f64)> = cases.iter().map(|a| (input(&a["inp"], &a["scheme"], None), f(&a["duration"]))).collect();
    let (start, mut steps) = (std::time::Instant::now(), 0);
    for (i, (inp, duration)) in inputs.iter().enumerate() { steps += simulate_run(inp, &DEFAULT_RUN_RULE, *duration, Some(&mut Rng::new(i as u32)), DT).carrier.len(); }
    println!("{}개, 기록 {steps}번, {:?}", inputs.len(), start.elapsed());
}
