# football-ai-research

코치가 만든 플레이북을 그대로 실행하는 미식축구 시뮬레이션과 게임 AI를 연구하는 저장소입니다.
목표는 선수와 코치가 함께 학습하는 앱입니다.

## 핵심 문제

외부 코치가 어떤 플레이북을 올릴지 알 수 없습니다. 올린 작전대로 선수가 움직이지 않으면 앱은 쓸모가 없습니다.
그래서 이 문제는 AI 문제이기 전에 **명세(specification) 문제**로 봅니다.

## 접근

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

## 로드맵

1. DSL과 플레이북 에디터 (선 인식, 확인 칩, 정적 분석)
2. L0~L1과 2D 재생: "그린 대로 뛴다"를 먼저 완성
3. L2 (QB 읽기, 볼 캐리어, Hungarian 배정)와 확률적 경합 판정
4. 몬테카를로 검증과 골든 테스트 스위트
5. 트래킹 데이터 보정과 잔차 학습: "실제 선수 같은 느낌" 강화

## 연구 결과

- [docs/l0_calibration.md](docs/l0_calibration.md): 포지션별 운동 파라미터 보정
- [docs/route_templates.md](docs/route_templates.md): 루트 템플릿과 선 인식 방식 검증
- [params/](params/): 시뮬레이터가 읽을 수치 (운동 파라미터, 루트 기본 모양)
- [examples/](examples/): 스키마로 쓴 작전 예시. 패스 4개(Smash, Slant-Flat, Curl-Flat, Four Verticals), 런 3개(Inside Zone, Outside Zone, Power), 수비 3개(Cover 2, Cover 3, 대인)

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
