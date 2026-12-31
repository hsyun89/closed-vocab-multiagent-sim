//! 박스로 들어간 수비수를 놓아주는 리시버 (N78. 뜻은 docs/run_scheme.md 2절).
use football_engine::{args::over, kinematics::*, run::*, types::*};

fn rule(argv: &[&str]) -> SchemeRule { over(&DEFAULT_SCHEME_RULE, &scheme_overrides(&argv.iter().map(|s| s.to_string()).collect::<Vec<_>>()).unwrap()).unwrap() }
fn man(no_front: bool) -> BlockRole { BlockRole { scheme: Scheme::Man, dir: 1.0, no_front, ..Default::default() } }
/// 라인맨 다섯(좌우 3야드까지)과 왼쪽 9야드의 리시버 (마지막 번호).
fn line() -> Vec<(Vec2, BlockRole)> { [-3.0, -1.5, 0.0, 1.5, 3.0].iter().map(|x| (v2(*x, -0.5), man(false))).chain([(v2(-9.0, -0.5), man(true))]).collect() }
fn plan(spot: Vec2, argv: &[&str]) -> BlockState {
    // 라인맨 다섯에게는 저마다 앞의 수비수가 있고, 남은 한 명(spot)이 리시버의 몫
    let d: Vec<(Vec2, DefClass)> = [-3.0, -1.5, 0.0, 1.5, 3.0].iter().map(|x| (v2(*x, 0.6), DefClass::Front)).chain([(spot, DefClass::Back)]).collect();
    assign_scheme_blocks(&line(), &d, &rule(argv), 30.0, None).pop().unwrap()
}

#[test]
fn releases_only_the_man_in_the_box() {
    let s = plan(v2(-5.0, 4.0), &["--wr-release"]);
    assert_eq!((s.target, s.climb.is_some(), s.boxed), (None, true, 1 << 5), "박스의 그 한 사람만 놓는다");
    for (spot, why) in [(v2(-7.0, 4.0), "2.5야드 안쪽이 아니면 그대로 막는다"), (v2(-5.0, 8.0), "깊으면 박스가 아니다"), (v2(9.0, 4.0), "라인의 반대쪽 너머는 박스가 아니다")] {
        let s = plan(spot, &["--wr-release"]);
        assert_eq!((s.target, s.climb), (Some(5), None), "{why}");
    }
    assert_eq!(plan(v2(9.0, 4.0), &["--wr-climb"]).target, None, "옛 W2는 반대쪽 너머도 놓았다");
    assert_eq!(plan(v2(-5.0, 4.0), &["--no-wr-release"]).target, Some(5), "끄면 따라간다");
}
#[test]
fn a_released_receiver_blocks_another_defender_he_meets() {
    let met = |argv: &[&str]| {
        let sr = rule(argv);
        let (mut b, rr) = (Mover { pos: v2(-9.0, -0.5), vel: v2(0.0, 0.0), lim: MotionLimits { v_max: 10.1, a0: 7.1, v0: 12.23, d_max: 5.9, a_lat: 6.13 } }, DEFAULT_RUN_RULE);
        // 스냅 때 박스에 둘: 5번은 놓은 사람, 6번은 밖으로 나와 리시버의 앞에 선다
        let d: Vec<(Vec2, DefClass)> = [-3.0, -1.5, 0.0, 1.5, 3.0].iter().map(|x| (v2(*x, 0.6), DefClass::Front)).chain([(v2(-5.0, 4.0), DefClass::Back), (v2(-2.0, 4.0), DefClass::Lb)]).collect();
        let mut blockers = line(); blockers.push((v2(-1.0, -4.0), man(false)));
        let mut st = assign_scheme_blocks(&blockers, &d, &sr, 30.0, None).remove(5);
        assert_eq!(st.target, None);
        let now: Vec<Vec2> = d.iter().enumerate().map(|(j, q)| match j { 5 => v2(-9.0, 1.5), 6 => v2(-9.2, 2.5), _ => q.0 }).collect();
        for k in 1..=25 { step_scheme_blocker(&mut b, &mut st, k as f64 * 0.02, &now, |_| false, v2(0.0, -4.0), &rr, &sr, 0.02); }
        st.target
    };
    assert_eq!(met(&["--wr-release"]), Some(6), "놓은 사람은 지나치고, 만난 다른 수비수를 막는다");
    assert_eq!(met(&["--wr-climb"]), None, "옛 W2는 박스에 있던 아무도 막지 않았다");
}
