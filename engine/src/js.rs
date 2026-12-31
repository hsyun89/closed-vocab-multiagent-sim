//! 자바스크립트의 수와 같은 뜻으로 셈하는 도우미. 두 엔진이 비트까지 같으려면 반올림, 최솟값, 정수 바꿈의 규칙이 같아야 한다.
//! 초월함수는 모두 `libm`으로만 부른다 (std의 sin 등은 운영체제마다 다르다).
use serde_json::Value;

#[inline] pub fn sin(x: f64) -> f64 { libm::sin(x) }
#[inline] pub fn cos(x: f64) -> f64 { libm::cos(x) }
#[inline] pub fn acos(x: f64) -> f64 { libm::acos(x) }
#[inline] pub fn atan2(y: f64, x: f64) -> f64 { libm::atan2(y, x) }
#[inline] pub fn exp(x: f64) -> f64 { libm::exp(x) }
#[inline] pub fn log(x: f64) -> f64 { libm::log(x) }
#[inline] pub fn pow(x: f64, y: f64) -> f64 { libm::pow(x, y) }

/// Math.hypot(x, y)와 비트까지 같다 (kinematics.ts의 hyp).
#[inline]
pub fn hyp(x: f64, y: f64) -> f64 {
    let (a, b) = (x.abs(), y.abs());
    let m = if a > b { a } else { b };
    if m == 0.0 { return 0.0; }
    let (p, q) = (a / m, b / m);
    (p * p + q * q).sqrt() * m
}
/// Math.max(a, b): 하나라도 NaN이면 NaN.
#[inline]
pub fn max(a: f64, b: f64) -> f64 { if a > b { a } else if b > a { b } else if a == b { if a.is_sign_negative() { b } else { a } } else { f64::NAN } }
/// Math.min(a, b): 하나라도 NaN이면 NaN.
#[inline]
pub fn min(a: f64, b: f64) -> f64 { if a < b { a } else if b < a { b } else if a == b { if a.is_sign_negative() { a } else { b } } else { f64::NAN } }
/// Math.max(...a). 비면 -Infinity.
pub fn max_of(a: impl IntoIterator<Item = f64>) -> f64 { a.into_iter().fold(f64::NEG_INFINITY, max) }
/// Math.min(...a). 비면 Infinity.
pub fn min_of(a: impl IntoIterator<Item = f64>) -> f64 { a.into_iter().fold(f64::INFINITY, min) }
/// Math.sign: 0은 0 (f64::signum은 0을 1로 낸다).
#[inline]
pub fn sign(x: f64) -> f64 { if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x } }
/// Math.round: 반은 위로 (-2.5는 -2).
#[inline]
pub fn round(x: f64) -> f64 { let f = x.floor(); (if x - f >= 0.5 { f + 1.0 } else { f }).copysign(x) }
/// `x || y`: x가 0이나 NaN이면 y.
#[inline]
pub fn or(x: f64, y: f64) -> f64 { if x == 0.0 || x.is_nan() { y } else { x } }
/// `x >>> 0`: 2^32로 나눈 나머지. x는 이미 f64로 반올림된 곱이어야 한다 (자바스크립트의 곱셈 그대로).
#[inline]
pub fn to_u32(x: f64) -> u32 { if !x.is_finite() { return 0; } x.trunc().rem_euclid(4294967296.0) as u32 }
/// 배열의 첫 원소부터 0에서 더하기: a.reduce((s, x) => s + x, 0).
pub fn sum(a: impl IntoIterator<Item = f64>) -> f64 { a.into_iter().fold(0.0, |s, x| s + x) }
/// 정렬의 비교 `a - b` (NaN은 같은 것으로 본다).
#[inline]
pub fn cmp(a: f64, b: f64) -> std::cmp::Ordering { a.partial_cmp(&b).unwrap_or(std::cmp::Ordering::Equal) }

/// x.toFixed(d): 정확히 반이면 0에서 먼 쪽 (Rust의 format!은 짝수 쪽).
pub fn to_fixed(x: f64, d: usize) -> String {
    if x.is_nan() { return "NaN".into(); }
    if x.is_infinite() { return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() }; }
    let a = x.abs();
    if a >= 1e21 { return num(x); }
    let mut s = format!("{a:.d$}");
    // f64의 십진 전개는 유한하다. d자리 뒤가 정확히 5로 끝나면(반) 위로 올린다
    let full = format!("{a:.1080}");
    let cut = full.find('.').unwrap() + 1 + d;
    let rest = &full[cut..];
    if rest.starts_with('5') && rest[1..].bytes().all(|c| c == b'0') {
        let mut digits: Vec<u8> = full[..cut].trim_end_matches('.').bytes().collect();
        let mut i = digits.len();
        loop {
            if i == 0 { digits.insert(0, b'1'); break; }
            i -= 1;
            if digits[i] == b'.' { continue; }
            if digits[i] == b'9' { digits[i] = b'0'; } else { digits[i] += 1; break; }
        }
        s = String::from_utf8(digits).unwrap();
    }
    if x < 0.0 { format!("-{s}") } else { s }
}
/// `+x.toFixed(d)`.
pub fn fix(x: f64, d: usize) -> f64 {
    if x == 0.0 { return 0.0; } // (-0).toFixed(d)는 "0"이다
    // 궤적의 시각(0, 0.1, 0.2, …)에 자주 부르므로 빠른 길을 둔다: 반에서 멀면 짧은 십진수를 바로 읽는다
    let p = [1.0, 10.0, 100.0, 1000.0, 10000.0];
    if d < p.len() && x.abs() < 1e9 {
        let y = x * p[d];
        let r = y.round();
        if ((y - y.floor()) - 0.5).abs() > 1e-4 { return if r == 0.0 && x < 0.0 { -0.0 } else { r / p[d] }; }
    }
    to_fixed(x, d).parse().unwrap()
}
/// `${x}`: 자바스크립트가 수를 글로 쓰는 꼴. 1e-6보다 작거나 1e21부터는 지수로 쓴다.
pub fn num(x: f64) -> String {
    let a = x.abs();
    if x == 0.0 { "0".into() } else if x.is_nan() { "NaN".into() } else if x.is_infinite() { if x > 0.0 { "Infinity".into() } else { "-Infinity".into() } } else if a >= 1e21 { format!("{x:e}").replace('e', "e+") } else if a < 1e-6 { format!("{x:e}") } else {
        // 가장 짧은 글이 둘이면(정확히 가운데) 자바스크립트는 짝수 쪽, Rust의 {x}는 위쪽이다. 자릿수를 준 format!은 짝수 쪽이다
        let s = format!("{x}");
        match s.split_once('.') { Some((_, d)) => format!("{x:.*}", d.len()), None => s }
    }
}

/// JSON.stringify(v, null, indent)와 같은 글. 정수인 수는 소수점 없이, NaN과 무한대는 null로.
pub fn stringify(v: &Value, indent: usize) -> String { let mut s = String::new(); write(v, indent, 0, &mut s); s }
fn write(v: &Value, ind: usize, level: usize, out: &mut String) {
    let nl = |out: &mut String, l: usize| if ind > 0 { out.push('\n'); out.extend(std::iter::repeat_n(' ', ind * l)); };
    match v {
        Value::Number(n) => match n.as_f64() { Some(x) if n.is_f64() => out.push_str(&num(x)), _ => out.push_str(&n.to_string()) },
        Value::Array(a) if a.is_empty() => out.push_str("[]"),
        Value::Array(a) => { out.push('['); for (i, x) in a.iter().enumerate() { if i > 0 { out.push(','); } nl(out, level + 1); write(x, ind, level + 1, out); } nl(out, level); out.push(']'); }
        Value::Object(o) if o.is_empty() => out.push_str("{}"),
        Value::Object(o) => { out.push('{'); for (i, (k, x)) in o.iter().enumerate() { if i > 0 { out.push(','); } nl(out, level + 1); out.push_str(&serde_json::to_string(k).unwrap()); out.push(':'); if ind > 0 { out.push(' '); } write(x, ind, level + 1, out); } nl(out, level); out.push('}'); }
        _ => out.push_str(&v.to_string()),
    }
}

/// 시드로 정해지는 난수 (mulberry32). protection.ts의 rng와 같다.
#[derive(Clone, Debug)]
pub struct Rng(u32);
impl Rng {
    pub fn new(seed: u32) -> Self { Rng(seed) }
    /// rng(seed)에 f64를 줄 때: `seed >>> 0`.
    pub fn of(seed: f64) -> Self { Rng(to_u32(seed)) }
    #[inline]
    pub fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed() {
        for (x, d, want) in [(0.125, 2, "0.13"), (-0.125, 2, "-0.13"), (1.005, 2, "1.00"), (2.5, 0, "3"), (9.5, 0, "10"), (-0.001, 2, "-0.00"), (0.30000000000000004, 1, "0.3"), (99.995, 2, "100.00"), (0.0, 3, "0.000")] { assert_eq!(to_fixed(x, d), want, "{x}"); assert_eq!(fix(x, d), want.parse::<f64>().unwrap()); }
        for k in 0..2000 { for d in [1, 2, 3] { let x = k as f64 * 0.02; assert_eq!(fix(x, d).to_bits(), to_fixed(x, d).parse::<f64>().unwrap().to_bits()); } }
    }
    #[test]
    fn rounding() { assert_eq!(round(2.5), 3.0); assert_eq!(round(-2.5), -2.0); assert_eq!(round(0.49999999999999994), 0.0); assert_eq!(to_u32(-1.0), 4294967295); assert_eq!(sign(0.0), 0.0); assert!(max(f64::NAN, 1.0).is_nan()); assert_eq!(max(3.0, 3.0), 3.0); }
}
