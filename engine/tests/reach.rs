//! 바깥쪽 존의 첫걸음 (N59~N61)의 선택지: 앞의 수비수를 고르는 것, 다른 작전은 그대로인 것, 지나치지 않는 것.
use football_engine::{args::over, engine::*, intent::example, run::*, sim::load_limits, types::*};

fn rule(argv: &[&str]) -> Res<SchemeRule> { over(&DEFAULT_SCHEME_RULE, &reach_arg(&argv.iter().map(|s| s.to_string()).collect::<Vec<_>>())?) }

#[test]
fn guard() {
    let b = v2(3.0, -1.0);
    let ds = [v2(2.6, 0.5), v2(3.9, 0.5), v2(3.4, 0.5), v2(3.1, 4.5)]; // 백사이드, 플레이 쪽 0.9, 플레이 쪽 0.4, 2선
    assert_eq!(guard_of(b, 1.0, ds.iter().copied(), 3.0), Some(2));
    assert_eq!(guard_of(b, -1.0, ds.iter().copied(), 3.0), Some(0));
    assert_eq!(guard_of(b, 1.0, ds[3..].iter().copied(), 3.0), None);
}
#[test]
fn argument() {
    assert_eq!(rule(&[]).unwrap(), DEFAULT_SCHEME_RULE);
    assert_eq!(rule(&["--reach=1,5", "--reach-past=0.5"]).unwrap().reach, Some(Reach { until: 1.0, speed: 5.0, past: Some(0.5), ..NO_REACH }));
    assert!(rule(&["--reach-past=0.5"]).is_err());
}
#[test]
fn only_outside_zone() {
    let limits = load_limits();
    let on = rule_engine(RuleEngineOptions { scheme_rule: rule(&["--reach=1,5", "--reach-past=0.5"]).unwrap(), ..Default::default() });
    let run = |e: &RuleEngine, name: &str| { let (o, d) = (example(name, false).unwrap(), example("defense_cover3", false).unwrap()); e.run_play(&o, &d, &PlayContext::new(SETUP, &limits), Some(7919.0)).unwrap() };
    let paths = |r: &football_engine::runplay::RunPlayResult| r.players.iter().map(|p| p.frames.iter().map(|f| (f.pos.x.to_bits(), f.pos.y.to_bits())).collect::<Vec<_>>()).collect::<Vec<_>>();
    let base = RuleEngine::default();
    for name in ["inside_zone", "power"] { assert_eq!(paths(&run(&base, name)), paths(&run(&on, name)), "{name}"); }
    assert_ne!(paths(&run(&base, "outside_zone")), paths(&run(&on, "outside_zone")));
}
#[test]
fn front_mirror() { // N62: 선택지가 엔진까지 닿고, 읽는 동안(0.4초. 0.3초까지 봄) 1선 수비수가 앞의 라인맨을 따라 흐른다
    let limits = load_limits();
    let rule: RunRule = over(&DEFAULT_RUN_RULE, &rule_overrides(&["--front-mirror=0.66".to_string()]).unwrap()).unwrap();
    assert_eq!(rule.front_mirror, Some(0.66));
    let on = rule_engine(RuleEngineOptions { run_rule: rule, ..Default::default() });
    let (o, d) = (example("outside_zone", false).unwrap(), example("defense_cover3", false).unwrap());
    let flow = |e: &RuleEngine| {
        let r = e.run_play(&o, &d, &PlayContext::new(SETUP, &limits), Some(7919.0)).unwrap();
        r.defenders.iter().filter(|p| ["DT1", "DT2"].contains(&p.slot.as_str())).map(|p| p.frames[3].pos.x - p.frames[0].pos.x).collect::<Vec<_>>()
    };
    let (off, with) = (flow(&RuleEngine::default()), flow(&on));
    assert_eq!(off.len(), 2);
    assert!(off.iter().all(|x| *x == 0.0), "{off:?}");
    assert!(with.iter().all(|x| *x > 0.02), "{with:?}");
}
#[test]
fn held_half_is_locked() { // 자료를 읽지 않고 잠금만 본다
    use football_engine::reach::chosen_half;
    assert!(chosen_half(true, false).is_err());
    assert_eq!((chosen_half(true, true), chosen_half(false, false)), (Ok(true), Ok(false)));
}
