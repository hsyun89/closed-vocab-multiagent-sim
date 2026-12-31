# closed-vocab-multiagent-sim

**닫힌 어휘로 임무를 받는 다중 행위자 시뮬레이터의 구성: 미식축구 사례**

코치가 플레이북 그림처럼 작전을 그리면 22명이 그 작전대로 움직여 실행하는 앱을 만들려고 합니다. 이 저장소는 그 엔진을 어떻게 만들어야 하는지를 연구합니다.

## 연구의 물음

22명이 서로 영향을 주는 닫힌 계에서는 하나를 고치면 다른 곳이 바뀌고, 고칠 범위가 끝없이 늘어납니다. 물음은 둘입니다.

1. **최적의 미식축구 엔진이란 무엇인가.** 엔진이 가져야 할 성질(실제처럼 움직인다, 코치가 그린 대로 움직인다, 처음 보는 조합에서도 그렇다)을 잴 수 있는 명세로 정합니다.
2. **그런 엔진의 얽힘을 얼마나 낮게 가둘 수 있고, 어떤 구조가 그렇게 하는가.** 블록이 바뀌면 런이 바뀌는 것은 풋볼 자체의 얽힘이고 남겨야 합니다. 블로킹을 고쳤더니 무관한 곳이 무너지는 것은 만든 방식에서 온 얽힘이고, 줄이려는 것은 이쪽입니다.

일반형으로 적으면 "닫힌 어휘로 임무를 받는 여러 행위자의 시뮬레이터를, 부품 사이의 얽힘을 가장 낮게 가두어 구성하라"는 문제이고, 풋볼은 그 한 사례입니다.

연구의 틀, 순서, 운영 방식은 [prompts/research_orchestrator.md](prompts/research_orchestrator.md)에, 지금 어디까지 했는지는 [docs/research_graph.md](docs/research_graph.md)의 "지금 상태"에, 관련 연구는 [docs/references.md](docs/references.md)에 있습니다.

**두 물음에 대한 지금의 답**은 [docs/engine_spec.md](docs/engine_spec.md) (명세 2판)와 [docs/design_recommendation.md](docs/design_recommendation.md) (설계 권고)에 있습니다. 한 줄로 줄이면: 런 쪽은 마지막 비교까지 마쳤고, 만드는 방식을 바꾼 후보 가운데 지금의 구조보다 낫다고 나온 것은 없습니다. 종류를 더해도 이미 되던 것은 깨지지 않지만, 지금의 엔진은 아직 명세를 만족하지 못하고(의도 시험 27개 중 19개, 그림의 민감도 실패), 패스 쪽은 22명을 모두 돌린 성공률이 70% (실제 66), 드롭백마다의 야드가 7.9 (실제 7.0)입니다 (2026-12-30에 새 기본값, N47. 그 전에는 84%와 10.7야드였습니다). 던지는 깊이의 분포는 아직 실제와 다릅니다.

아래의 구현은 이 물음에 대한 답이 아니라 **후보 하나**입니다 (코치가 읽을 수 있는 규칙에 데이터로 값을 맞춘 시뮬레이션).

## 지금의 후보: 접근

1. **플레이북 메이커 = 컴파일러**
   그림이 아니라 의미가 정해진 DSL로 저장합니다. 해석이 애매한 부분은 게임 중이 아니라 작전을 만들 때 코치에게 확인받습니다.
2. **게임 AI = 계층 구조**
   무엇을 할지는 플레이북이 정하고, 어떻게 할지는 규칙과 최적화가 정합니다. 학습은 어떻게 할지를 다듬는 데만 씁니다.
3. **의도 충실도 = 측정 가능한 지표**
   "작전이 실패한 경우"와 "AI가 그린 대로 안 움직인 경우"를 분리해서 측정합니다.

```
L3  팀 코디네이터  (커버리지 매칭, 프로텍션 배정)       ← 중앙 계획
L2  선수 전술 결정 (QB 읽기, 옵션 분기, 경로 계획)      ← 개인 판단
L1  임무 실행     (DSL → 행동 트리 / 계층형 FSM)       ← 플레이북 충실
L0  운동 모델 + 경합 판정 (가속, 방향 전환, 확률 판정)   ← 물리와 능력치
```

## 문서

- [docs/research.md](docs/research.md): 연구 노트 (수학 모델, 알고리즘, 검증 방법)
- [schema/play.schema.json](schema/play.schema.json): 플레이북 DSL 스키마 초안 (공격과 수비 공통)

## 지금 하는 일

- [docs/research_graph.md](docs/research_graph.md): 작업 그래프. 질문 단위의 노드, 통과 기준, 상태, 다음에 할 일
- [docs/intent_tests.md](docs/intent_tests.md): 의도 시험. 작전을 바꾸면 결과가 코치의 예상대로 바뀌는지 보는 시험 모음과 통과율
- [docs/engine_spec.md](docs/engine_spec.md): 엔진 명세 1.1판. 좋은 엔진의 성질과 검사
- [docs/entanglement.md](docs/entanglement.md): 얽힘을 재는 법
- [docs/design_recommendation.md](docs/design_recommendation.md): 설계 권고. 결정마다 고른 선택지와 근거, 권하는 구조, 새 종류를 넣는 절차, 후보의 비교표

## 순서

| 단계 | 하는 일 |
|---|---|
| 0. 닫기 | 진행 중이던 두 노드(스킴 읽기, 스킴 블로킹)를 검수받고 기록 |
| 1. 명세 1판 | 성질의 정의와 지표, 코치가 고르는 어휘의 초안, 상대할 수비 묶음의 초안 |
| 2. 얽힘 지도 | 지금 엔진의 부품을 하나씩 흔들어 다른 부품과 시험이 얼마나 움직이는지 잼 |
| 3. 핵심 실험 | 부품마다 따로 맞춘 엔진과 최종 결과에 함께 맞춘 엔진에 같은 변경을 가해 무너지는 범위를 비교 |
| 4. 증가 곡선 | 어휘를 하나씩 늘려 가며 얽힘이 어떻게 늘어나는지 잼 |
| 5. 다른 후보 | 규칙으로 명세에 닿지 못한 부품에 한해 학습하는 방식과 겨룸 |

다섯 단계를 모두 한 번씩 쟀습니다 (2026-12-14). 단계마다의 결과와 한계는 [docs/research_graph.md](docs/research_graph.md)의 노드 목록과 노드별 파일([docs/nodes/](docs/nodes/))의 N3~N22에, 결정마다의 권고는 [docs/design_recommendation.md](docs/design_recommendation.md)에 있습니다. 구조의 후보는 런 쪽에서만 겨뤘습니다. 패스 쪽은 기록의 재현과 값을 흔드는 지도까지만 쟀고, 22명을 돌린 패스의 사실성 검사는 2026-12-28에 만들었습니다 (N39). 2026-12-15에 제품의 결정 셋(어휘, 수비 묶음, 칸의 통과 범위)에 답을 받아 수비 묶음을 다시 짜고 손으로 그린 칸의 표를 다시 쟀습니다 (N19). 같은 날, 손으로 그린 칸에서 야드가 실제의 3분의 1인 까닭을 쟀습니다 (N20): 손으로 그린 런의 볼캐리어가 핸드오프까지 실제보다 느렸고, 그 값을 실제 속도에 맞추면 칸의 실패가 139칸 중 116칸에서 49칸으로 줄어듭니다. 이어서 볼캐리어의 출발을 실제의 핸드오프 상태에 맞춰 고치고 기준을 다시 쟀습니다 (N21. 엔진과 규칙의 값은 그대로): 칸의 실패는 28칸으로 줄었고, 의도 시험은 17 / 27에서 13 / 27로 내려갔습니다 (샷건의 예제에서 볼캐리어가 겨냥점으로 가지 않습니다).

## 연구 결과

- [docs/l0_calibration.md](docs/l0_calibration.md): 포지션별 운동 파라미터 보정
- [docs/route_templates.md](docs/route_templates.md): 루트 템플릿과 선 인식 방식 검증
- [params/](params/): 시뮬레이터가 읽을 수치 (운동 파라미터, 루트 기본 모양)
- [examples/](examples/): 스키마로 쓴 작전 예시. 패스 4개(Smash, Slant-Flat, Curl-Flat, Four Verticals), 런 5개(Inside Zone, Outside Zone, Power, Counter, Iso), 수비 3개(Cover 2, Cover 3, 대인)

`data/` 폴더는 저장소에 올리지 않습니다. 데이터 출처는 nflverse 공개 릴리스와 NFL Big Data Bowl(Kaggle)입니다.

| 폴더 | 출처 | 내용 | 쓰는 곳 |
|---|---|---|---|
| `data/bdb` | Big Data Bowl 2026 | 드래프트된 선수의 경기 궤적, 컴바인 궤적 | 운동 한계, 루트, 템포 규칙 |
| `data/bdb2023` | Big Data Bowl 2023 | 2021 시즌 1~8주 패스 플레이, 22명 궤적, PFF 역할과 블로킹 기록 | 대인 수비, QB, 패스 프로텍션 |
| `data/bdb2021` | Big Data Bowl 2021 | 2018 시즌 패스 플레이, QB와 리시버와 커버리지 수비수 궤적, 루트 이름 | 커버리지 |
| `data/bdb2022` | Big Data Bowl 2022 | 2018~2020 시즌 펀트와 킥오프, 22명 궤적 | 오픈필드 볼캐리어와 추격 |
| `data/bdb2020` | Big Data Bowl 2020 | 2017~2019 시즌 런 플레이의 핸드오프 순간 한 장면과 결과 야드 | 런 결과 분포 |
| `data/bdb2019` | Big Data Bowl 2019 | 2017 시즌 91경기의 모든 플레이, 22명 궤적 (핸드오프 4,281개) | 런 블로킹 |

Big Data Bowl 2024와 2025의 데이터는 Kaggle에서 내려갔습니다 (2026년 12월 확인). 2019 데이터는 NFL 공식 저장소에 1경기만 남아 있고, 나머지 90경기는 그 저장소의 포크에서 받았습니다. 연구 검증용으로만 씁니다.

## 시뮬레이션 코어

- [sim/](sim/): 플레이북 DSL을 실행하는 헤드리스 시뮬레이터 (TypeScript, Node 24 이상, 외부 패키지 없음)
- [engine/](engine/): 같은 엔진을 Rust로 옮긴 것. 같은 시드에 비트까지 같은 결과를 내고 약 50배 빠름. 앞으로의 연구는 여기서 함
- [docs/sim_prototype.md](docs/sim_prototype.md): 구조, 보정 결과, 한계
- [docs/replay_validation.md](docs/replay_validation.md): 실제 루트 재현 검증 (위치 오차 평균 0.85야드)
- [docs/tempo_rule.md](docs/tempo_rule.md): 루트 깊이로 속도를 정하는 규칙과 지연 출발
- [docs/man_coverage.md](docs/man_coverage.md): 대인 수비수 규칙과 실제 쌍 5,495개 검증
- [docs/pass_play.md](docs/pass_play.md): QB 드롭백, 읽기, 공의 비행. Smash가 스냅부터 공 도착까지 이어짐
- [docs/pass_rush.md](docs/pass_rush.md): 패스 러시와 프로텍션. 압박 시점 분포가 실제와 맞음
- [docs/zone_coverage.md](docs/zone_coverage.md): 지역 수비(Cover 2, Cover 3)
- [docs/run_play.md](docs/run_play.md): 런 플레이. 블로킹, 볼캐리어, 추격, 태클을 실제 핸드오프 런 3,859개에 맞춤. 야드 분포는 맞고 개별 플레이는 못 맞힘
- [docs/qb_read.md](docs/qb_read.md): QB의 타이밍과 선택을 실제 패스 11,770개와 비교. 꺾은 뒤 0.3초부터 던지는 규칙
- [docs/defense_dsl.md](docs/defense_dsl.md): 수비 작전의 스키마, 검사기, 공격 4개 × 수비 3개 조합 결과
- [docs/ball_reaction.md](docs/ball_reaction.md): 공에 반응하는 수비수, QB의 예측 판단, 인터셉트. 같은 Smash가 Cover 2에는 코너 루트, Cover 3에는 체크다운으로 감
