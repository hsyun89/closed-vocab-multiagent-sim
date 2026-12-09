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
- [schema/play.schema.json](schema/play.schema.json): 플레이북 DSL 스키마 초안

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
- [examples/smash.json](examples/smash.json): 스키마로 쓴 작전 예시

`data/` 폴더는 저장소에 올리지 않습니다. 데이터 출처는 nflverse 공개 릴리스와 NFL Big Data Bowl(Kaggle)입니다.

## 시뮬레이션 코어

- [sim/](sim/): 플레이북 DSL을 실행하는 헤드리스 시뮬레이터 (TypeScript, Node 24 이상, 외부 패키지 없음)
- [docs/sim_prototype.md](docs/sim_prototype.md): 구조, 보정 결과, 한계
- [docs/replay_validation.md](docs/replay_validation.md): 실제 루트 재현 검증 (위치 오차 평균 0.85야드)
- [docs/tempo_rule.md](docs/tempo_rule.md): 루트 깊이로 속도를 정하는 규칙과 지연 출발
