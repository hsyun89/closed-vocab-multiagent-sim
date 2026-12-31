//! run_lab, gap, aim_check가 TypeScript와 비트까지 같은가. 답은 golden/lab.mjs가 만든다: 지어낸 런의 GOLDEN_DIR/lab.json과, 있으면 실제 자료의 맞추는 절반의 lab_real.json (한 줄에 하나).
use football_engine::{aim_check::crossing_x, args::over, bundle::*, gap::*, js::Rng, lane::LaneRule, run::*, run_lab::*, stats::mean, types::*};
use rayon::prelude::*;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::Path, process::Command};

fn get<T: DeserializeOwned>(v: &Value) -> T { T::deserialize(v).unwrap_or_else(|e| panic!("{e}: {v}")) }
fn f(v: &Value) -> f64 { v.as_f64().unwrap_or_else(|| panic!("수가 아님: {v}")) }
fn n(v: &Value) -> usize { v.as_u64().unwrap() as usize }
fn s(v: &Value) -> &str { v.as_str().unwrap_or_else(|| panic!("글이 아님: {v}")) }
/// 처음 다른 곳. 없는 이름은 null과 같고 -0은 0과 같다.
fn diff(got: &Value, want: &Value, at: &str) -> Option<String> {
    match (got, want) {
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a.iter().zip(b).enumerate().find_map(|(i, (x, y))| diff(x, y, &format!("{at}[{i}]"))),
        (Value::Object(a), Value::Object(b)) => a.keys().chain(b.keys()).find_map(|k| diff(got.get(k).unwrap_or(&Value::Null), want.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))),
        _ => if match (got.as_f64(), want.as_f64()) { (Some(x), Some(y)) => x == y, _ => got == want } { None } else { Some(format!("{at}: Rust {got}, TypeScript {want}")) },
    }
}
/// golden/lab.mjs의 hash.
fn hash<'a>(paths: impl IntoIterator<Item = &'a Vec<Vec2>>) -> [u32; 2] {
    let (mut a, mut b) = (2166136261u32, 5381u32);
    for q in paths.into_iter().flatten() { for x in [q.x, q.y] { let u = (x + 0.0).to_bits(); for w in [u as u32, (u >> 32) as u32] { a = (a ^ w).wrapping_mul(16777619); b = b.wrapping_mul(33).wrapping_add(w) ^ (b >> 15); } } }
    [a, b]
}
fn lab_play(p: &LabPlay) -> Value {
    let r = &p.s;
    let head = vec![v2(r.g as f64, r.p as f64), v2(r.handoff as f64, r.contact.map_or(-1.0, |c| c as f64)), v2(r.end as f64, r.gain), v2(r.to_goal, r.left), v2(r.right, r.in_box.unwrap_or(-1.0))];
    json!({ "i": p.i, "formation": r.formation, "s": hash([&head]), "heldOut": p.held_out, "stop": p.stop, "off": p.off.iter().map(|o| json!([o.pos, o.ol, o.wr, o.lim.v_max])).collect::<Vec<_>>(), "def": p.def.iter().map(|d| json!([d.pos, d.cls, d.lim.v_max])).collect::<Vec<_>>(),
        "hash": hash([&p.car].into_iter().chain(p.off.iter().map(|o| &o.p)).chain(p.def.iter().map(|d| &d.p))) })
}
fn rule(a: &Value) -> RunRule { over(&DEFAULT_RUN_RULE, &rule_overrides(&get::<Vec<String>>(&a["argv"])).unwrap()).unwrap() }
fn scheme(a: &Value) -> SchemeRule { over(&SchemeRule { shared: Some(a["shared"] == true), ..DEFAULT_SCHEME_RULE }, &scheme_overrides(&get::<Vec<String>>(&a["argv"])).unwrap()).unwrap() }
fn policy(c: &Mover, ds: &[RunDefender], bs: &[Vec2], x0: f64, x1: f64) -> f64 { 0.4 * libm::sin(c.pos.x + ds[0].pos.y - bs[0].x) + (if ds[1].engaged { 0.1 } else { 0.0 }) + 0.001 * (x1 + x0) }
fn role(r: &BlockRole) -> Value { json!({ "scheme": r.scheme, "dir": r.dir, "wide": r.wide, "slot": r.slot, "pull": r.pull, "noFront": r.no_front, "kind": r.kind, "aimX": r.aim_x }) }
fn roles(r: &[BlockRole]) -> Value { r.iter().map(role).collect() }
fn input(i: &RunInput) -> Value {
    json!({ "script": i.carrier_script, "lim": i.carrier_lim, "blockers": i.blockers.iter().map(|b| json!({ "pos": b.pos, "lim": b.lim, "role": b.role.as_ref().map(role) })).collect::<Vec<_>>(), "defenders": i.defenders.iter().map(|d| json!({ "pos": d.pos, "lim": d.lim, "cls": d.cls })).collect::<Vec<_>>(),
        "goalY": i.goal_y, "xMin": i.x_min, "xMax": i.x_max, "aim": i.aim, "lane": i.lane.map(|l| json!({ "dir": l.dir, "ballX": l.ball_x, "cutback": l.cutback, "seed": l.seed })), "hasScheme": i.scheme_rule.is_some() })
}
fn outcome(o: &RunOutcome) -> Value {
    json!({ "gain": o.gain, "endTime": o.end_time, "ended": o.ended, "contactTime": o.contact_time, "contactY": o.contact_y, "cross": crossing_x(&o.carrier), "hash": hash([&o.carrier].into_iter().chain(&o.blockers).chain(&o.defenders)) })
}
fn variants() -> Vec<Variant> { VARIANTS.iter().chain(&CARRIER_VARIANTS).chain(&V2_VARIANTS).chain(&V3_VARIANTS).copied().collect() }
fn or_error(r: Res<Value>, want: &Value) -> Value { r.unwrap_or_else(|e| if want["crash"] == true { json!({ "crash": true }) } else { json!({ "error": e }) }) }

struct Data { samples: String, labels: String, game: Vec<LabPlay>, alternate: Vec<LabPlay> }
impl Data {
    fn set(&self, ids: &Value) -> Vec<LabPlay> { get::<Vec<usize>>(ids).into_iter().map(|i| self.game[i].clone()).collect() }
    fn play(&self, a: &Value) -> Value {
        let (pl, wide) = (&self.game[n(&a["i"])], f(&a["wide"]));
        let (sc, t) = (real_scene(pl), template_of(pl));
        let tsc = t.map(|t| template_scene(&t, -pl.s.left).unwrap());
        let scene = |s: &Scene| json!({ "off": s.off.iter().map(|o| json!([o.pos, o.p])).collect::<Vec<_>>(), "carrier": s.carrier, "ballX": s.ball_x, "shotgun": s.shotgun });
        let scenes = || std::iter::once(&sc).chain(&tsc);
        let concepts: Vec<Vec<Value>> = if a["out"]["concepts"].as_array().unwrap().is_empty() { vec![] } else {
            CONCEPTS.iter().flat_map(|c| [(c, 1.0), (c, -1.0)]).map(|(c, d)| scenes().map(|s| json!({ "aim": (s.off.iter().filter(|o| group(&o.pos) == Some("OL")).count() >= 2).then(|| aim_of(s, c, d)), "roles": roles(&concept_roles(s, c, d)) })).collect()).collect()
        };
        let all_roles = [(true, None), (false, None), (true, Some(false)), (false, Some(true))].map(|(s, nf)| roles(&roles_of(pl, s, wide, nf)));
        json!({ "group": group_of(pl, wide), "line": line_of(pl), "roles": all_roles, "concept": concept_of(pl, wide).map(|c| json!([c.concept.name, c.dir])), "shotgun": is_shotgun(pl),
            "template": t.map(|t| json!({ "name": t.name, "strong": t.strong })), "spec": spec_of(pl).map(|d| d.id), "crossingX": crossing_x(&pl.car), "crossAt": cross_at(&pl.car, pl.s.handoff), "scene": scene(&sc), "templateScene": tsc.as_ref().map(scene), "concepts": concepts })
    }
    fn input(&self, a: &Value) -> Value {
        let seed = a["seed"].as_f64();
        let inp = input_of(&self.game[n(&a["i"])], &variants()[n(&a["v"])], f(&a["wide"]), seed);
        let run = match (&inp, a.get("run")) { (Ok(Some(i)), Some(r)) => { let i = RunInput { scheme_rule: Some(scheme(&r["scheme"])), ..i.clone() }; Some(outcome(&simulate_run(&i, &rule(r), 12.0, seed.map(Rng::of).as_mut(), DT))) } _ => None };
        json!({ "input": or_error(inp.map(|i| i.as_ref().map_or(Value::Null, input)), &a["out"]["input"]), "run": run })
    }
    fn part(&self, a: &Value) -> Value {
        let (pl, r) = (&self.game[n(&a["i"])], rule(a));
        match s(&a["part"]) {
            "defenders" => {
                let mut tap = vec![];
                let p = sim_defenders(pl, &r, pl.stop, Some(&mut |k, ds: &[RunDefender]| tap.push(json!([k, ds.iter().filter(|d| d.engaged).count(), ds.iter().filter(|d| d.edge).count(), ds.iter().fold(0.0, |s, d| s + (d.standoff.unwrap_or(0.0) + d.lb_depth.unwrap_or(0.0) + d.reach.unwrap_or(0.0) + d.box_weight.unwrap_or(0.0)))]))));
                json!({ "hash": hash(&p), "n": p.iter().map(Vec::len).collect::<Vec<_>>(), "tap": tap, "err": p.iter().zip(&pl.def).map(|(q, d)| err_paths(q, &d.p, 0)).collect::<Vec<_>>() })
            }
            "defenders_late" => { let p = sim_defenders(pl, &r, pl.s.end, None); json!({ "hash": hash(&p), "n": p.iter().map(Vec::len).collect::<Vec<_>>() }) }
            "man" => { let (p, plan) = sim_blockers_man(pl, &r); json!({ "hash": hash(&p), "plan": plan }) }
            "blockers" => { let p = sim_blockers(pl, &r, &scheme(&a["scheme"]), &roles_of(pl, true, f(&a["wide"]), None)); json!({ "hash": hash(&p), "last": p.iter().map(|q| q[q.len() - 1]).collect::<Vec<_>>() }) }
            "carrier" => json!({ "path": sim_carrier(pl, &r) }),
            "policy" => json!({ "path": sim_carrier_policy(pl, &r, &policy) }),
            x => panic!("모르는 부품: {x}"),
        }
    }
    fn as_play(&self, a: &Value) -> Value {
        let (pl, r, wide) = (&self.game[n(&a["i"])], rule(a), f(&a["wide"]));
        let o = rule_run_from_snap(&r, |q| if a["withRoles"] == true { roles_of(q, true, wide, None) } else { vec![] }, Some(scheme(&a["scheme"])))(pl, a["seed"].as_f64());
        json!({ "run": outcome(&o), "play": sim_as_play(pl, o).as_ref().map(lab_play) })
    }
    fn on_set(&self, a: &Value) -> Value {
        let (set, r, sr, wide, contact) = (self.set(&a["ids"]), rule(a), scheme(&a["scheme"]), f(&a["wide"]), f(&a["contact"]));
        let def = [None, Some(DefClass::Front), Some(DefClass::Lb), Some(DefClass::Back)].map(|c| loss_def(&r, &set, c));
        json!({ "def": def, "late": loss_def_late(&r, &set), "blk": loss_blk(&r, &set), "car": [loss_car(&r, &set, None), loss_car(&r, &set, Some(&policy))],
            "ol": [ol_error(&set, |pl| sim_blockers(pl, &r, &sr, &roles_of(pl, true, wide, None))), ol_error(&set, still_paths)], "still": [still_error(&set, |pl| pl.off.iter().map(|o| &o.p[..]).collect()), still_error(&set, |pl| pl.def.iter().map(|d| &d.p[..]).collect())],
            "straight": straight_carrier_error(&set), "own": own_contact(&set, contact), "shed": own_shed_rate(&set, contact), "stats": own_stats(&set, contact) })
    }
    fn full(&self, a: &Value) -> Value {
        let (set, r, wide, reps) = (self.set(&a["ids"]), rule(a), f(&a["wide"]), n(&a["reps"]));
        let sim = rule_run_from_snap(&r, |pl| roles_of(pl, true, wide, None), Some(scheme(&a["scheme"])));
        let (loss, stats) = loss_own_sim(&sim, &set, &get(&a["target"]), f(&a["contact"]), reps);
        json!({ "full": loss_full(&sim, &set, reps), "few": loss_full(&sim, &set[..set.len().min(5)], 1), "own": { "loss": loss, "stats": stats }, "metrics": full_metrics(&sim, &set, &get::<Vec<f64>>(&a["seeds"])) })
    }
    /// 명령줄: 다른 프로세스로 돌려 화면의 글과 --out의 파일을 글자까지 견준다.
    fn cli(&self, a: &Value, id: usize) -> Value {
        let file = std::env::temp_dir().join(format!("golden_lab_{}_{id}.json", std::process::id()));
        let q = Command::new(env!("CARGO_BIN_EXE_aim_check")).args(get::<Vec<String>>(&a["argv"])).arg(format!("--out={}", file.display())).env("RUN_SAMPLES", &self.samples).env("RUN_LABELS", a["labels"].as_str().unwrap_or(&self.labels)).output().unwrap();
        if !q.status.success() { return json!({ "error": String::from_utf8(q.stderr).unwrap().trim_end() }); }
        let json = std::fs::read_to_string(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        json!({ "text": String::from_utf8(q.stdout).unwrap(), "json": json })
    }
    fn answer(&self, a: &Value, id: usize) -> Value {
        match s(&a["fn"]) {
            "load" => { let all = if a["split"] == "game" { &self.game } else { &self.alternate }; json!({ "n": all.len(), "plays": get::<Vec<usize>>(&a["ids"]).into_iter().map(|i| lab_play(&all[i])).collect::<Vec<_>>() }) }
            "wide" => json!(wide_zone_flow(&self.set(&a["ids"]))),
            "variants" => variants().iter().map(|v| json!({ "name": v.name, "carrier": match v.carrier { CarrierFrom::Real => "real", CarrierFrom::Script => "script", CarrierFrom::ScriptFast => "script_fast", CarrierFrom::ScriptV2 => "script_v2", CarrierFrom::ScriptV3 => "script_v3", CarrierFrom::PathRealSpeedScript => "path_real_speed_script", CarrierFrom::PathScriptSpeedReal => "path_script_speed_real" },
                "roles": if v.roles == RolesFrom::Label { "label" } else { "concept" }, "defense": if v.defense == DefenseFrom::Real { "real" } else { "rule" }, "offense": if v.offense == OffenseFrom::Real { "real" } else { "template" }, "aim": v.aim, "spread": v.spread.map(|k| k.name()) })).collect(),
            "play" => self.play(a),
            "rule_defense" => {
                let (pl, spec) = (&self.game[n(&a["i"])], DEFENSE_BUNDLE_V2.iter().find(|d| d.id == a["spec"]).unwrap());
                let sc = if a["template"] == true { template_scene(&template_of(pl).unwrap(), -pl.s.left).unwrap() } else { real_scene(pl) };
                or_error(rule_defense(spec, &sc).map(|d| d.iter().map(|p| json!({ "pos": p.p, "position": p.pos })).collect()), &a["out"])
            }
            "input" => self.input(a),
            "part" => self.part(a),
            "as_play" => self.as_play(a),
            "set" => self.on_set(a),
            "full" => self.full(a),
            "pos" => json!([group(s(&a["pos"])), lim_of(s(&a["pos"])), cls_of(s(&a["pos"]))]),
            "const" => json!([SEEDS12, REAL_SPEED_ACCEL]),
            "small" => {
                let (x, y, p, h, k): (Vec<f64>, Vec<f64>, Vec<Vec2>, _, _) = (get(&a["a"]), get(&a["b"]), get(&a["p"]), n(&a["h"]), n(&a["k"]));
                json!({ "qs": qs(&x), "corr": corr(&x, &y), "crossAt": cross_at(&p, h), "crossingX": crossing_x(&p), "vel": vel_at(&p, k), "lerp": lerp(&p, k, f(&a["f"])), "err": err_paths(&p[h..], &p, if k <= h { k } else { 0 }), "dist": dist(p[0], p[1]), "mean": mean(&x), "v": v([p[0].x, p[0].y]) })
            }
            "cli" => self.cli(a, id),
            x => panic!("모르는 이름: {x}"),
        }
    }
}

fn compare(file: &Path) {
    let text = std::fs::read_to_string(file).unwrap();
    let files: Value = serde_json::from_str(text.lines().nth(1).unwrap().trim_end_matches(',')).unwrap();
    let (samples, labels) = (s(&files["samples"]).to_string(), s(&files["labels"]).to_string());
    let load = |split| load_run_plays_from(Path::new(&samples), Path::new(&labels), split).unwrap();
    let data = Data { game: load(Split::Game), alternate: load(Split::Alternate), samples: samples.clone(), labels: labels.clone() };
    let lines: Vec<&str> = text.lines().filter(|l| l.starts_with("{\"fn\"")).map(|l| l.trim_end_matches(',')).collect();
    assert!(!lines.is_empty());
    let results: Vec<(String, Option<String>)> = lines.into_par_iter().enumerate().map(|(id, l)| {
        let mut a: Value = serde_json::from_str(l).unwrap();
        let name = s(&a["fn"]).to_string();
        let bad = diff(&data.answer(&a, id), &a["out"], &name);
        (name, bad.map(|b| { a.as_object_mut().unwrap().remove("out"); format!("{}\n{}", b.chars().take(3000).collect::<String>(), a.to_string().chars().take(800).collect::<String>()) }))
    }).collect();
    let mut count = BTreeMap::<&str, (usize, usize)>::new();
    for (name, bad) in &results { let e = count.entry(name).or_default(); e.0 += 1; e.1 += bad.is_some() as usize; }
    println!("{}\n이름: (모두, 다름) {count:?}", file.display());
    let mut seen = std::collections::HashSet::new();
    for (name, bad) in &results { if let Some(b) = bad && seen.insert(name) { println!("{b}\n"); } }
    assert!(count.values().all(|c| c.1 == 0));
}
#[test]
fn golden() {
    let Some(dir) = std::env::var_os("GOLDEN_DIR") else { eprintln!("GOLDEN_DIR이 없어 건너뜀"); return };
    compare(&Path::new(&dir).join("lab.json"));
    let real = Path::new(&dir).join("lab_real.json");
    if real.exists() { compare(&real); } else { println!("실제 자료의 답(lab_real.json)은 없어 건너뜀"); }
}
/// 기록에 적는 꼴: 없는 값은 빼고 무게에는 이름을 붙인다.
#[test]
fn recorded_rule() {
    let at = |a: &str| football_engine::aim_check::recorded(&rule_overrides(&[a.to_string()]).unwrap());
    assert_eq!(at("--no-lane"), json!({}));
    assert_eq!(at("--no-edge"), json!({}));
    assert_eq!(at("--lane=pick:1,2,3,4,5,6,7")["lane"]["w"]["mates"], 7.0);
    assert!(matches!(DEFAULT_RUN_RULE.lane, Some(LaneRule::Inside { .. })));
}
