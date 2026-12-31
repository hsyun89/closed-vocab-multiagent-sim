# engine: Rust로 옮긴 엔진

`sim/src`(TypeScript)의 엔진을 규칙은 하나도 바꾸지 않고 옮긴 것입니다. 파일 이름은 `sim/src`와 같고, 규칙의 까닭과 연구 노드의 번호는 그쪽의 주석과 [docs/nodes](../docs/nodes/)에 있습니다.

## 쓰는 법

Rust(2024 에디션)가 있어야 합니다. 이 폴더에서:

```
cargo build --release
cargo run --release --bin intent                                  # 의도 시험 (기록은 --write, 다른 파일로는 --out=)
cargo run --release --bin cells -- --bundle=v2 --step=5 --jitter=0.1 --seed-bases=7919,100000,200000 --out=<저장소 밖의 파일>
cargo run --release --bin aim_check -- --fit-half --seeds=1       # 실제 런 (맞추는 절반). 자료의 자리는 RUN_SAMPLES, RUN_LABELS
cargo test --release                                              # 기본값이 params/와 같은지, 기록된 의도 시험이 지금 코드와 같은지
```

선택지의 이름은 TypeScript와 같습니다. 다른 점은 둘입니다: `intent`는 `--write`를 줄 때만 `params/intent_tests.json`을 쓰고, `cells --held`(검증용 수비)는 막혀 있습니다.

## 두 엔진이 같다는 것을 확인하는 법

`golden/*.mjs`가 TypeScript 엔진을 돌려 답을 만들고, `tests/golden_*.rs`가 Rust의 답을 비트까지 견줍니다. 답은 큰 파일이라(약 800MB) 저장소에 넣지 않습니다.

```
node --import ./golden/same_math.mjs golden/run.mjs <폴더>/run.json      # book, eval, lab, parts, pass, passplay, runplay도 같은 꼴
GOLDEN_DIR=<폴더> cargo test --release
```

`same_math.mjs`가 있어야 하는 까닭: `sin`, `cos`, `log`, `tanh`, `pow`는 Node와 Rust의 수학 라이브러리가 마지막 자리에서 가끔 다릅니다. 이 파일은 Rust와 같은 라이브러리(`mathwasm/`에서 만든 `golden/math.wasm`)를 Node에 끼웁니다. 끼우지 않은 Node로 낸 기록(`params/intent_tests.json`)과도 27개의 값이 글자까지 같습니다.

## 옮기지 않은 것

값을 맞추는 도구(`*_fit.ts`), 실제 플레이와 견주는 도구(`replay.ts`, `realroutes.ts` 등), 그림을 그리는 도구는 TypeScript에 그대로 있습니다. 잘못된 입력(모르는 규칙의 이름, 수가 아닌 값)은 TypeScript가 조용히 넘어가는 곳에서도 오류로 멈춥니다.
