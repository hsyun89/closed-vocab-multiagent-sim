//! 평균과 분위수 (realroutes.ts의 mean, quantile).
use crate::js;

/// 비면 NaN.
pub fn mean(v: &[f64]) -> f64 { js::sum(v.iter().copied()) / v.len() as f64 }
/// 차례로 세운 뒤 floor(p·n)번째 (보간하지 않는다). 비면 NaN (TypeScript는 undefined).
pub fn quantile(v: &[f64], p: f64) -> f64 {
    let mut s = v.to_vec();
    s.sort_by(|a, b| js::cmp(*a, *b));
    let i = js::min(s.len() as f64 - 1.0, (p * s.len() as f64).floor());
    if i >= 0.0 { s[i as usize] } else { f64::NAN }
}
