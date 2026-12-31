//! 두 엔진을 비트까지 견주려면 초월함수가 같아야 한다. Node(V8)의 sin, cos, log, tanh, pow는 끝자리 하나가 가끔 다르다.
//! 그래서 Rust 엔진이 쓰는 `libm`을 그대로 WebAssembly로 만들어 Node의 `Math`에 끼운다 (../golden/same_math.mjs).
#[unsafe(no_mangle)] pub extern "C" fn sin(x: f64) -> f64 { libm::sin(x) }
#[unsafe(no_mangle)] pub extern "C" fn cos(x: f64) -> f64 { libm::cos(x) }
#[unsafe(no_mangle)] pub extern "C" fn acos(x: f64) -> f64 { libm::acos(x) }
#[unsafe(no_mangle)] pub extern "C" fn atan2(y: f64, x: f64) -> f64 { libm::atan2(y, x) }
#[unsafe(no_mangle)] pub extern "C" fn exp(x: f64) -> f64 { libm::exp(x) }
#[unsafe(no_mangle)] pub extern "C" fn log(x: f64) -> f64 { libm::log(x) }
#[unsafe(no_mangle)] pub extern "C" fn tanh(x: f64) -> f64 { libm::tanh(x) }
#[unsafe(no_mangle)] pub extern "C" fn pow(x: f64, y: f64) -> f64 { libm::pow(x, y) }
