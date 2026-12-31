//! 명령줄과, 값 몇 개만 바꾸는 규칙 ({ ...기본값, ...바꿀 것 }).
use crate::types::Res;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::Value;

pub fn argv() -> Vec<String> { std::env::args().skip(1).collect() }
/// `--name=값`의 값.
pub fn arg<'a>(argv: &'a [String], name: &str) -> Option<&'a str> { argv.iter().find_map(|a| a.strip_prefix("--")?.strip_prefix(name)?.strip_prefix('=')) }
/// 명령줄에 이 글이 통째로 있는가 (예: "--no-lane", "--kick=k3").
pub fn has(argv: &[String], flag: &str) -> bool { argv.iter().any(|a| a == flag) }
/// { ...base, ...over }. over의 이름은 TypeScript의 이름(camelCase)이다. 모르는 이름은 오류. null은 없음(undefined).
pub fn over<T: Serialize + DeserializeOwned>(base: &T, over: &Value) -> Res<T> {
    let mut b = serde_json::to_value(base).map_err(|e| e.to_string())?;
    let o = over.as_object().ok_or("바꿀 값은 객체여야 한다")?;
    for (k, v) in o { b[k] = v.clone(); }
    let out: T = serde_json::from_value(b).map_err(|e| e.to_string())?;
    let back = serde_json::to_value(&out).map_err(|e| e.to_string())?;
    for (k, v) in o { if !v.is_null() && back.get(k).is_none() { return Err(format!("모르는 이름: {k}")); } }
    Ok(out)
}
