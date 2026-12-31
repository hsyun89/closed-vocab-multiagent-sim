// node --import <이 파일> 로 불러 Node의 초월함수를 Rust 엔진과 같은 것(libm)으로 바꾼다. 두 엔진을 비트까지 견줄 때만 쓴다.
// 만들기: engine/mathwasm에서 cargo build --release --target wasm32-unknown-unknown, 나온 파일을 여기 math.wasm으로 옮긴다.
import { readFileSync } from "node:fs";
const { instance } = await WebAssembly.instantiate(readFileSync(new URL("./math.wasm", import.meta.url)));
for (const f of ["sin", "cos", "acos", "atan2", "exp", "log", "tanh", "pow"]) Math[f] = instance.exports[f];
