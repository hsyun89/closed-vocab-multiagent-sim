//! 작전 파일 검사 (validate.ts): (1) schema/play.schema.json과 맞는지, (2) 스키마로 표현할 수 없는 규칙(없는 선수를 가리키는 임무 등).
//! 이 스키마가 쓰는 JSON Schema 기능만 구현했다: type, required, properties, items, enum, const, oneOf, $ref, minimum, maximum, exclusiveMinimum, pattern.
use crate::{js, sim::read_json, types::*, zone::{ZONE_ROLES, zone_role}};
use serde_json::Value;
use std::{collections::HashSet, path::Path, sync::LazyLock};

static PLAY_SCHEMA: LazyLock<Value> = LazyLock::new(|| read_json("schema/play.schema.json").unwrap());
pub fn play_schema() -> &'static Value { &PLAY_SCHEMA }

fn type_of(v: &Value) -> &'static str { match v { Value::Array(_) => "array", Value::Null => "null", Value::Object(_) => "object", Value::String(_) => "string", Value::Number(_) => "number", Value::Bool(_) => "boolean" } }
/// `a === b` (객체와 배열은 늘 다르다).
fn same(a: &Value, b: &Value) -> bool { match (a, b) { (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(), (Value::Array(_) | Value::Object(_), _) => false, _ => a == b } }
/// `${v}` (글이면 따옴표 없이).
fn text(v: &Value) -> String { v.as_str().map_or_else(|| js::stringify(v, 0), str::to_string) }
/// `${v[key]}`의 글. 없으면 undefined.
fn show<'a>(v: &'a Value, key: &str) -> &'a str { v[key].as_str().unwrap_or("undefined") }
fn list(v: &Value) -> &[Value] { v.as_array().map_or(&[], Vec::as_slice) }
/// 정규식 가운데 `^`, 글자와 [글자와 범위], `$`로만 된 것 (스키마는 이것만 쓴다).
fn matches(pattern: &str, s: &str) -> bool {
    let body: Vec<char> = pattern.strip_prefix('^').and_then(|p| p.strip_suffix('$')).filter(|p| !p.contains(['\\', '(', '*', '+', '?', '{', '|', '.'])).unwrap_or_else(|| panic!("지원하지 않는 pattern: {pattern}")).chars().collect();
    let (mut i, mut it) = (0, s.chars());
    while i < body.len() {
        let end = if body[i] == '[' { i + body[i..].iter().position(|&c| c == ']').expect("닫히지 않은 [") } else { i };
        let Some(c) = it.next() else { return false };
        if end == i { if c != body[i] { return false; } } else {
            let (set, mut k, mut ok) = (&body[i + 1..end], 0, false);
            while k < set.len() { if k + 2 < set.len() && set[k + 1] == '-' { ok |= set[k] <= c && c <= set[k + 2]; k += 3; } else { ok |= set[k] == c; k += 1; } }
            if !ok { return false; }
        }
        i = end + 1;
    }
    it.next().is_none()
}

pub fn schema_errors(value: &Value, schema: &Value, root: &Value, path: &str) -> Vec<String> {
    if let Some(r) = schema["$ref"].as_str() {
        return match r.strip_prefix("#/").unwrap_or(r).split('/').try_fold(root, |o, k| o.get(k)) {
            Some(target) => schema_errors(value, target, root, path),
            None => vec![format!("{path}: 스키마에 없는 참조 {r}")],
        };
    }
    let mut errs = vec![];
    if let Some(c) = schema.get("const") && !same(value, c) { errs.push(format!("{path}: \"{}\"이어야 함", text(c))); }
    if let Some(all) = schema["enum"].as_array() && !all.iter().any(|e| same(e, value)) { errs.push(format!("{path}: {}은(는) 쓸 수 없음. 가능한 값: {}", js::stringify(value, 0), all.iter().map(|e| if e.is_null() { String::new() } else { text(e) }).collect::<Vec<_>>().join(", "))); }
    if let Some(want) = schema["type"].as_str() {
        let t = type_of(value);
        if want != t && !(want == "integer" && value.as_f64().is_some_and(|x| x.fract() == 0.0)) { errs.push(format!("{path}: {want}이어야 하는데 {t}임")); return errs; }
    }
    if let Some(x) = value.as_f64() {
        if let Some(m) = schema["minimum"].as_f64() && x < m { errs.push(format!("{path}: {} 이상이어야 함", js::num(m))); }
        if let Some(m) = schema["maximum"].as_f64() && x > m { errs.push(format!("{path}: {} 이하여야 함", js::num(m))); }
        if let Some(m) = schema["exclusiveMinimum"].as_f64() && x <= m { errs.push(format!("{path}: {}보다 커야 함", js::num(m))); }
    }
    if let (Some(s), Some(p)) = (value.as_str(), schema["pattern"].as_str()) && !matches(p, s) { errs.push(format!("{path}: \"{s}\"은(는) 형식({p})에 맞지 않음")); }
    if let Some(o) = value.as_object() {
        for k in list(&schema["required"]).iter().filter_map(Value::as_str) { if !o.contains_key(k) { errs.push(format!("{path}: \"{k}\"가 없음")); } }
        for (k, sub) in schema["properties"].as_object().into_iter().flatten() { if let Some(v) = o.get(k) { errs.extend(schema_errors(v, sub, root, &format!("{path}.{k}"))); } }
    }
    if let (Some(a), Some(items)) = (value.as_array(), schema.get("items")) { for (i, v) in a.iter().enumerate() { errs.extend(schema_errors(v, items, root, &format!("{path}[{i}]"))); } }
    if let Some(each) = schema["oneOf"].as_array() {
        let each: Vec<Vec<String>> = each.iter().map(|s| schema_errors(value, s, root, path)).collect();
        match each.iter().filter(|e| e.is_empty()).count() {
            0 => {
                // kind가 맞는 후보가 있으면 그 후보의 오류를 보여 준다 (오류가 가장 적은 것, 같으면 앞의 것)
                let kind = format!("{path}.kind:");
                match each.into_iter().filter(|e| !e.iter().any(|m| m.starts_with(&kind))).min_by_key(Vec::len) {
                    Some(best) => errs.extend(best),
                    None => errs.push(format!("{path}: 알 수 없는 형식{}", value.as_object().map_or(String::new(), |o| format!(" (kind: {})", o.get("kind").map_or("undefined".into(), |k| js::stringify(k, 0)))))),
                }
            }
            1 => {}
            _ => errs.push(format!("{path}: 여러 형식에 동시에 맞음")),
        }
    }
    errs
}

/// 작전 하나를 검사해 문제를 문장으로 돌려준다. 비면 통과.
pub fn play_errors(play: &Value) -> Vec<String> {
    let mut errs = schema_errors(play, play_schema(), play_schema(), "$");
    if !errs.is_empty() { return errs; }
    // 아래에서 읽는 것은 모두 스키마가 있다고 확인했다
    let (players, jobs, side) = (list(&play["formation"]["players"]), list(&play["assignments"]), show(play, "side"));
    let mut has = HashSet::new();
    for p in players { let s = show(p, "slot"); if !has.insert(s) { errs.push(format!("formation: 선수 이름 \"{s}\"이(가) 두 번 나옴")); } }
    for p in players {
        let (slot, a) = (show(p, "slot"), &p["align"]);
        let given = |k: &str| a[k].as_str().is_some_and(|s| !s.is_empty());
        if a["anchor"] == "slot" && !(given("anchorSlot") && has.contains(show(a, "anchorSlot"))) { errs.push(format!("{slot}: 정렬 기준 선수 \"{}\"이(가) 없음", show(a, "anchorSlot"))); }
        if a["anchor"] == "opponent" {
            if side != "defense" { errs.push(format!("{slot}: anchor \"opponent\"는 수비 작전에서만 쓸 수 있음")); }
            if !given("opponent") { errs.push(format!("{slot}: anchor가 opponent이면 opponent(예: R1)가 필요함")); }
        }
    }
    let mut assigned = HashSet::new();
    for a in jobs {
        let (slot, t) = (show(a, "slot"), &a["task"]);
        let kind = show(t, "kind");
        if !has.contains(slot) { errs.push(format!("assignments: 포메이션에 없는 선수 \"{slot}\"")); }
        if !assigned.insert(slot) { errs.push(format!("assignments: \"{slot}\"에게 임무가 두 개")); }
        let is_def = matches!(kind, "cover_man" | "cover_zone" | "rush");
        if is_def != (side == "defense") { errs.push(format!("{slot}: 임무 {kind}는 {} 작전에서만 쓸 수 있음", if is_def { "수비" } else { "공격" })); }
        if kind == "pass" { for s in list(&t["progression"]).iter().filter_map(Value::as_str) { if !jobs.iter().any(|b| show(b, "slot") == s && b["task"]["kind"] == "route") { errs.push(format!("{slot}: 읽기 순서의 \"{s}\"은(는) 루트를 뛰는 선수가 아님")); } } }
        if kind == "cover_zone" {
            let (coverage, zone) = (show(t, "coverage"), show(t, "zone"));
            if zone_role(coverage, zone).is_none() {
                let names: Vec<&str> = ZONE_ROLES.iter().filter(|c| c.0 == coverage).flat_map(|c| c.1.iter().map(|z| z.0)).collect();
                errs.push(format!("{slot}: {coverage}에 없는 구역 \"{zone}\". 가능한 값: {}", names.join(", ")));
            }
        }
    }
    if side == "offense" && jobs.iter().filter(|a| a["task"]["kind"] == "pass").count() > 1 { errs.push("패스 임무는 한 명만 가질 수 있음".into()); }
    if side == "defense" {
        let mut seen = HashSet::new();
        for t in jobs.iter().map(|a| &a["task"]).filter(|t| t["kind"] == "cover_zone") { if !seen.insert((show(t, "coverage"), show(t, "zone"))) { errs.push(format!("구역 {}을(를) 두 명이 맡음", show(t, "zone"))); } }
    }
    errs
}

/// 작전 파일을 읽어 검사한다. 스키마는 hotRead의 trigger나 target이 빠진 것도 받지만 types.rs의 꼴은 둘 다 있어야 하므로 그때는 오류다 (그런 작전은 없다).
pub fn load_play(file: impl AsRef<Path>) -> Res<Play> {
    let file = file.as_ref();
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", file.display());
    let play: Value = serde_json::from_str(&std::fs::read_to_string(file).map_err(|e| fail(&e))?).map_err(|e| fail(&e))?;
    let errs = play_errors(&play);
    if !errs.is_empty() { return Err(format!("작전 파일에 문제가 있음 ({}):\n  {}", file.display(), errs.join("\n  "))); }
    serde_json::from_value(play).map_err(|e| fail(&e))
}
