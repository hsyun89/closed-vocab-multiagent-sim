//! 패스 쪽의 후보 엔진의 이름 (passengine.ts, N40~N49). intent의 --pass가 쓴다.
use crate::{aftercatch::DEFAULT_AFTER_CATCH, args, ballreact::DEFAULT_BALL_RULE, coverage::DEFAULT_MAN_RULE, engine::*, passplay::PassRules, qb::*, run::number, tempo::TempoRule, types::Res, zone::*};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Value, json};

/// N45까지의 기본값 (N39의 엔진). 예전 숫자를 다시 낼 때 이 위에 바꿀 것만 얹는다.
pub fn n39_pass() -> PassRules { PassRules { qb_rule: N39_QB_RULE.clone(), zone_rule: N39_ZONE_RULE, in_bounds: None, ..Default::default() } }
/// N49에서 고른 V. 의도 시험을 하나 더 통과하지만(P5) 성공률과 야드가 기본값보다 실제에서 멀어 기본값이 아니다 (docs/nodes/N49.md).
pub fn v_pass() -> PassRules {
    PassRules {
        zone_rule: ZoneRule { half_cushion: Some(14.5), third_cushion: Some(6.0), middle_cushion: Some(3.0), deep_gain: Some(3.5), deep_weight: 0.05, deep_width: 9.0, sink_weight: Some(0.75), ..DEFAULT_ZONE_RULE },
        qb_rule: QbRule { run_far: Some(1.0), run_need: Some(2.0), ..DEFAULT_QB_RULE.clone() },
        ..Default::default()
    }
}

fn unreadable(name: &str) -> String { format!("엔진의 이름을 읽을 수 없습니다: {name}") }
/// 쉼표로 나눈 수 want개. 자바스크립트처럼 빈 칸은 0이다.
fn values(s: &str, want: usize) -> Option<Vec<f64>> {
    let v: Vec<f64> = s.split(',').map(number).collect();
    (v.len() == want && v.iter().all(|x| x.is_finite())).then_some(v)
}
/// TypeScript가 ??나 참과 거짓으로만 읽는 값: null이 없는 것과 같다.
const NULL_IS_NONE: [&str; 25] = ["stopTime", "settleLength", "arrive", "keep", "arriveMan", "keepMan", "halfCushion", "thirdCushion", "middleCushion", "deepGain", "sinkWeight", "matchRate", "readNoise", "reactScatter", "runNeed", "runFar", "manNeed", "runSkip", "fieldCheck", "foresee", "resultModel", "closeDepth", "breakSlow", "turnDelay", "keepSpeed"];
/// { ...base, ...v }. 자바스크립트처럼 null은 셈과 크기 견주기에서 0, 참과 거짓에서 거짓이다.
fn over<T: Serialize + DeserializeOwned>(base: &T, v: &Value) -> Res<T> {
    let mut v = v.clone();
    for (k, x) in v.as_object_mut().into_iter().flatten() { if x.is_null() && !NULL_IS_NONE.contains(&k.as_str()) { *x = if k == "anticipate" { json!(false) } else { json!(0) }; } }
    args::over(base, &v)
}
/// N43~N45의 후보. e1:오차,문턱 (예상 거리에 오차), e2:문턱 (수비수의 반응을 모름), e3:오차,문턱 (둘 다),
/// f1:문턱,깊은 곳의 문턱, f2:빗나감, f3:문턱,깊은 곳의 문턱,빗나감, g:문턱,깊은 곳의 문턱,오차. 이 꼴의 이름이 아니면 None.
pub fn sight_rule(name: &str) -> Res<Option<QbRule>> {
    let Some((kind, rest)) = name.split_once(':') else { return Ok(None) };
    let want = match kind { "e2" | "f2" => 1, "e1" | "e3" | "f1" => 2, "f3" | "g" => 3, _ => return Ok(None) };
    if kind != "g" && (rest.is_empty() || !rest.bytes().all(|c| c.is_ascii_digit() || c == b'.' || c == b',')) { return Ok(None); }
    let v = values(rest, want).ok_or_else(|| unreadable(name))?;
    let base = |read_noise| qb_candidate(QbCandidate { read_noise, ..Default::default() });
    let foresee = Some(Foresee::Drift);
    Ok(Some(match kind {
        "e1" => QbRule { open_separation: v[1], ..base(Some(v[0])) },
        "e2" => QbRule { open_separation: v[0], foresee, ..base(None) },
        "e3" => QbRule { open_separation: v[1], foresee, ..base(Some(v[0])) },
        "f1" => QbRule { open_separation: v[0], open_deep: Some(v[1]), ..base(None) },
        "f2" => QbRule { react_scatter: Some(v[0]), ..base(None) },
        "f3" => QbRule { open_separation: v[0], open_deep: Some(v[1]), react_scatter: Some(v[2]), ..base(None) },
        _ => QbRule { open_separation: v[0], open_deep: Some(v[1]), ..base(Some(v[2]).filter(|x| *x != 0.0)) },
    }))
}

/// default: 지금의 기본값. v: N49의 V. n39: N39의 엔진 (N45까지의 기본값). q0: N40의 표와 경기장. r: 거기에 경기장 안의 루트. e1~e3, f1~f3, g: r 위의 후보. 그 밖에는 지역 수비의 값(JSON)을 r 위에 얹는다.
/// 이름@{"zone":{…},"after":{…},"ball":{…},"qb":{…},"man":{…},"tempo":{…}}은 앞의 엔진(r, e1~g) 위에, k@{…}은 지금의 기본값 위에 부품마다의 값을 얹는다 (N46, N48. man과 after는 N76부터, tempo는 N79부터).
pub fn engine_of(name: &str) -> Res<RuleEngine> {
    let engine = |pass: PassRules| Ok(rule_engine(RuleEngineOptions { pass, ..Default::default() }));
    let parse = |s: &str| serde_json::from_str::<Value>(s).map_err(|e| format!("{}: {e}", unreadable(name)));
    let r = |qb_rule: QbRule| PassRules { qb_rule, in_bounds: Some(1.0), ..n39_pass() };
    if let Some((base, json)) = name.split_once('@').filter(|(b, _)| !b.is_empty()) {
        let parts = parse(json)?;
        let parts = parts.as_object().ok_or_else(|| unreadable(name))?;
        let mut p = if base == "k" && parts.keys().all(|k| ["zone", "after", "ball", "qb", "man", "tempo"].contains(&k.as_str())) { PassRules::default() }
            else { r(if base == "r" { qb_candidate(QbCandidate::default()) } else { sight_rule(base)?.ok_or_else(|| unreadable(name))? }) };
        for (k, v) in parts {
            if v.is_null() && ["zone", "after", "ball", "qb", "man", "tempo"].contains(&k.as_str()) { continue; } // 없는 것과 같다
            match k.as_str() {
                "zone" => p.zone_rule = over(&p.zone_rule, v)?,
                "after" => p.after_catch_rule = Some(over(&DEFAULT_AFTER_CATCH, v)?),
                "ball" => p.ball_rule = over(&DEFAULT_BALL_RULE, v)?,
                "qb" => p.qb_rule = over(&p.qb_rule, v)?,
                "man" => p.man_rule = over(&DEFAULT_MAN_RULE, v)?,
                "tempo" => p.rule = over(&TempoRule::default(), v)?,
                _ => return Err(unreadable(name)),
            }
        }
        return engine(p);
    }
    match name {
        "default" => return engine(PassRules::default()),
        "v" => return engine(v_pass()),
        "n39" => return engine(n39_pass()),
        "q0" => return engine(PassRules { qb_rule: qb_candidate(QbCandidate::default()), ..n39_pass() }),
        _ => {}
    }
    if let Some(q) = sight_rule(name)? { return engine(r(q)); }
    let mut p = r(qb_candidate(QbCandidate::default()));
    if name != "r" { p.zone_rule = over(&p.zone_rule, &parse(name)?)?; }
    engine(p)
}
