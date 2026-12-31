//! 코드의 기본값은 params/의 값과 같다 (CLAUDE.md의 규칙 10). sim/test의 같은 이름의 시험들을 옮긴 것이고, GOLDEN_DIR이 없어도 돈다.
//! 마지막 시험은 기록된 의도 시험(params/intent_tests.json) 가운데 R10과 P8을 다시 돌려 견준다.
use football_engine::{aftercatch, ballreact, coverage, dropkinds, handoff, intent, passengine, passplay, protection, qb, run, sim, tempo, types::Res, zone};
use serde::Serialize;
use serde_json::{Value, json};

fn params(name: &str) -> Value { serde_json::from_str(&std::fs::read_to_string(sim::root().join("params").join(format!("{name}.json"))).unwrap()).unwrap() }
/// null인 이름을 지우고 수를 모두 실수로 (2와 2.0을 같게 본다).
fn norm(v: &Value) -> Value {
    match v {
        Value::Object(o) => Value::Object(o.iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), norm(v))).collect()),
        Value::Array(a) => Value::Array(a.iter().map(norm).collect()),
        Value::Number(n) => json!(n.as_f64().unwrap()),
        _ => v.clone(),
    }
}
#[track_caller]
fn same<T: Serialize>(code: &T, file: &Value) { assert_eq!(norm(&serde_json::to_value(code).unwrap()), norm(file)); }

#[test]
fn defaults_equal_params() {
    same(&tempo::TempoRule::default(), &params("tempo_rule")["rule"]);
    same(&coverage::DEFAULT_MAN_RULE, &params("man_coverage")["rule"]);
    same(&protection::DEFAULT_RUSH_RULE, &params("pass_rush")["rule"]);
    same(&zone::DEFAULT_ZONE_RULE, &params("zone_coverage")["rule"]);
    same(&ballreact::DEFAULT_BALL_RULE, &params("ball_reaction")["rule"]);
    same(&aftercatch::DEFAULT_AFTER_CATCH, &params("after_catch")["rule"]);
    same(&run::DEFAULT_SCHEME_RULE, &params("run_scheme")["rule"]);
    same(&run::DEFAULT_RUN_RULE, &params("run_play")["rule"]);
    let aim = &params("run_play")["aim"];
    same(&run::DEFAULT_AIM_KIND, &aim["kind"]);
    same(&run::DEFAULT_AIM_WEIGHT, &aim["weight"]);
}

#[test]
fn qb_defaults_equal_params() {
    same(&qb::DEFAULT_QB_RULE.release_after_break, &params("qb_read")["rule"]["releaseAfterBreak"]);
    same(&qb::DEFAULT_RESULT_MODEL, &params("pass_result")["model"]);
    // 나머지는 N40의 표를 쓴 N39의 규칙이다
    let p = params("pass_engine");
    let mut want = serde_json::to_value(qb::QbRule { result_model: Some(qb::DEFAULT_RESULT_MODEL.clone()), ..qb::N39_QB_RULE.clone() }).unwrap();
    for (k, v) in p["qb"].as_object().unwrap() { want[k] = v.clone(); }
    same(&qb::DEFAULT_QB_RULE, &want);
    same(&passplay::DEFAULT_IN_BOUNDS, &p["inBounds"]);
}

#[test]
fn drop_kinds_equal_params() {
    let p = params("drop_kinds");
    same(&dropkinds::DEFAULT_DROP_KINDS, &p["engine"]["drops"]);
    same(&dropkinds::DEFAULT_FAKE_RULE, &p["engine"]["fake"]);
    assert!((dropkinds::HOT_RUSHER - p["blitz"]["unaccounted"]["rusher_at_throw"][2].as_f64().unwrap()).abs() < 0.05);
}

#[test]
fn handoff_equals_params() {
    let p = params("run_handoff");
    let (n21, code) = (&p["n21"], serde_json::to_value(handoff::N21_HANDOFF).unwrap());
    assert_eq!((handoff::N21_HANDOFF.depth_split, handoff::N21_HANDOFF.side_split), (n21["depth_split"].as_f64().unwrap(), n21["side_split"].as_f64().unwrap()));
    for (mine, theirs) in [("underCenter", "under_center"), ("shotgunAcross", "shotgun_across"), ("shotgunCenter", "shotgun_center"), ("shotgunPlaySide", "shotgun_play_side")] {
        for k in ["time", "forward", "lateralShare", "lateralShift", "speed"] { assert_eq!(code[mine][k].as_f64(), n21[theirs][k].as_f64(), "{mine} {k}"); }
    }
    let code = serde_json::to_value(handoff::DEFAULT_HANDOFF).unwrap();
    assert_eq!(code["qbUnderCenter"].as_f64(), p["qb_under_center"].as_f64());
    for k in ["depth", "time", "forward", "lateralShare", "speed", "timePerYard", "forwardPerYard", "depthMin", "depthMax"] { assert_eq!(code["underCenter"][k].as_f64(), p["under_center"][k].as_f64(), "{k}"); }
    assert_eq!(p["shotgun"].as_array().unwrap().len(), 3);
    for i in 0..3 { for k in ["side", "time", "forward", "lateralShare", "speed"] { assert_eq!(code["shotgun"][i][k].as_f64(), p["shotgun"][i][k].as_f64(), "{i} {k}"); } }
    let s = &p["state_spread"];
    assert_eq!(handoff::DEFAULT_HANDOFF_SPREAD.name(), s["default"].as_str().unwrap());
    same(&handoff::SPREAD_P, &s["p"]);
    for (t, f) in [(handoff::HANDOFF_SPREAD, s), (handoff::HANDOFF_SPREAD_N30, &s["n30"])] {
        for (mine, theirs) in [(t.under_center, &f["under_center"]), (t.shotgun, &f["shotgun"])] {
            same(&mine.time, &theirs["time"]); same(&mine.lateral, &theirs["lateral"]); same(&mine.forward, &theirs["forward"]); same(&mine.speed, &theirs["speed"]);
        }
    }
}

/// 의도 시험은 27개이고, 기록된 결과가 지금 코드와 같다.
#[test]
fn recorded_intent_tests_are_current() -> Res<()> {
    let rec = params("intent_tests");
    let tests = rec["tests"].as_array().unwrap();
    assert_eq!((rec["total"].as_u64(), tests.len()), (Some(27), 27));
    assert_eq!(rec["passed"].as_u64().unwrap() as usize, tests.iter().filter(|t| t["pass"] == true).count());
    let now = intent::run_all_tests(&passengine::engine_of("default")?, intent::IntentOptions::default(), |id| id == "R10" || id == "P8")?;
    assert_eq!(now.intent.len(), 2);
    for r in &now.intent {
        let was = tests.iter().find(|t| t["id"] == r.id.to_string()).unwrap();
        assert_eq!((was["pass"].as_bool().unwrap(), was["measured"].as_str().unwrap()), (r.pass, r.measured.as_str()), "{}", r.id);
    }
    Ok(())
}
