# 수비 작전을 스키마에 넣기

수비 작전도 공격 작전과 같은 형식(`schema/play.schema.json`)으로 적습니다. 수비수는 상대 공격 선수를 이름이 아니라 번호로 가리키므로, 수비 작전 하나를 어떤 코치의 공격 작전에도 붙일 수 있습니다.

![Curl-Flat vs Cover 3](img/curl_flat_vs_cover3.png)

새로 넣은 Curl-Flat을 Cover 3에 붙인 결과입니다. 컬-플랫 수비수(SS)가 Out을 따라 바깥으로 나가자 QB가 그 뒤의 Curl(Z)로 던졌습니다.

## 수비 작전의 형식

```json
{
  "id": "example-defense-man-2x2", "name": "Cover 1 (man free) vs 2x2", "side": "defense",
  "formation": { "players": [
    { "slot": "LC", "position": "CB", "align": { "anchor": "opponent", "opponent": "R1", "dx": 0.5, "dy": 6 } },
    { "slot": "FS", "position": "FS", "align": { "anchor": "ball", "dx": 0, "dy": 14.45 } },
    { "slot": "LE", "position": "DE", "align": { "anchor": "ball", "dx": -5.2, "dy": 1 } }
  ] },
  "assignments": [
    { "slot": "LC", "task": { "kind": "cover_man", "target": "R1" } },
    { "slot": "FS", "task": { "kind": "cover_zone", "coverage": "cover3", "zone": "deep_third_middle" } },
    { "slot": "LE", "task": { "kind": "rush" } }
  ]
}
```

**새 임무 세 가지:**

| 임무 | 뜻 | 실행하는 규칙 |
|---|---|---|
| `cover_man` | `target` 번호의 공격 선수를 대인으로 맡습니다 | [man_coverage.md](man_coverage.md) |
| `cover_zone` | `coverage`(cover2, cover3)의 `zone` 구역을 맡습니다 | [zone_coverage.md](zone_coverage.md) |
| `rush` | QB를 향해 갑니다 | [pass_rush.md](pass_rush.md) |

**상대 선수의 번호:**

| 번호 | 뜻 |
|---|---|
| `L1`, `L2`, `L3` | 공의 왼쪽 리시버. 바깥에서 안쪽 순서 |
| `R1`, `R2`, `R3` | 공의 오른쪽 리시버. 바깥에서 안쪽 순서 |
| `B1`, `B2` | 백필드의 선수 (스크리미지 라인 2야드 뒤, 공에서 좌우 4야드 안). 공에 가까운 순서 |

좌우는 공격이 바라보는 방향입니다. 코치들이 쓰는 "#1, #2 리시버"와 같은 세는 법입니다.

**새 정렬 기준 `opponent`:** 상대 선수를 기준으로 섭니다. 이때 `dx`는 공 쪽(안쪽)이 +이고 `dy`는 스크리미지 라인에서의 깊이입니다. 위 예의 LC는 오른쪽 가장 바깥 리시버의 0.5야드 안쪽, 6야드 깊이에 섭니다. 좌우 어느 쪽 리시버든 같은 숫자로 "안쪽 레버리지"를 적을 수 있습니다.

## 검사기

`sim/src/validate.ts`가 작전 파일을 읽을 때 두 가지를 검사하고, 틀린 곳을 문장으로 알려 줍니다.

1. **스키마와 맞는가.** 빠진 항목, 틀린 값, 모르는 임무 종류.
2. **스키마로 표현할 수 없는 규칙.** 포메이션에 없는 선수에게 준 임무, 루트가 없는 선수를 읽기 순서에 넣은 경우, 공격 작전에 쓴 수비 임무, 그 커버리지에 없는 구역, 한 구역을 두 명이 맡은 경우 등.

```
작전 파일에 문제가 있음 (examples/defense_cover2.json):
  FS: cover2에 없는 구역 "deep_third_left". 가능한 값: deep_half_left, deep_half_right, flat_left, ...
```

외부 라이브러리를 쓸 수 없는 환경이라 이 스키마가 쓰는 JSON Schema 기능만 직접 구현했습니다.

## 공격 작전 4개 × 수비 3개

공격 작전 3개(Slant-Flat, Curl-Flat, Four Verticals)를 추가했습니다. 모두 같은 2x2 샷건 대형입니다. `cd sim && npm run matrix`로 모든 조합을 시드 500개씩 돌립니다. 결과는 `params/play_matrix.json`에 있습니다.

| 공격 | 수비 | 주로 던진 곳 | 던진 시각 | 도착 때 거리 | 성공 | 인터셉트 | 압박 | 색 |
|---|---|---|---|---|---|---|---|---|
| Smash | Cover 2 | Y (Corner) 75% | 2.8초 | 3.0야드 | 67% | 2.4% | 30% | 6% |
| Smash | Cover 3 | F (체크다운) 93% | 3.4초 | 4.4야드 | 78% | 0.8% | 40% | 7% |
| Smash | 대인 | Z (Hitch) 68% | 3.1초 | 2.6야드 | 68% | 2.0% | 33% | 7% |
| Curl-Flat | Cover 2 | Y (Out) 70% | 2.9초 | 4.4야드 | 78% | 1.0% | 32% | 7% |
| Curl-Flat | Cover 3 | Z (Curl) 84% | 2.5초 | 3.2야드 | 76% | 1.4% | 22% | 4% |
| Curl-Flat | 대인 | Z (Curl) 77% | 2.7초 | 2.3야드 | 68% | 2.2% | 28% | 5% |
| Four Verticals | Cover 2 | F (체크다운) 93% | 3.1초 | 7.2야드 | 85% | 0.4% | 33% | 7% |
| Four Verticals | Cover 3 | H (Seam) 72% | 2.9초 | 3.0야드 | 69% | 2.0% | 32% | 6% |
| Four Verticals | 대인 | H (Seam) 70% | 2.9초 | 2.4야드 | 67% | 2.2% | 32% | 7% |
| Slant-Flat | Cover 2 | Z (Slant) 98% | 1.5초 | 2.4야드 | 75% | 2.2% | 3% | 1% |
| Slant-Flat | Cover 3 | Y (Flat) 93% | 2.0초 | 3.5야드 | 80% | 1.2% | 11% | 2% |
| Slant-Flat | 대인 | Y (Flat) 93% | 2.0초 | 2.8야드 | 77% | 2.0% | 11% | 2% |

성공, 인터셉트, 압박, 색은 드롭백 대비 비율입니다. 대인 수비는 처음에 9명이었고 지금은 11명입니다. 표의 숫자는 11명으로 다시 돌린 값인데 9명일 때와 같습니다 ([pass_play.md](pass_play.md)의 한계).

**코칭 상식과 맞는 것:** Smash는 Cover 2에 코너 루트, Curl-Flat은 Cover 3에 Curl, Four Verticals는 Cover 3에 Seam, Slant-Flat은 Cover 2에 Slant로 갑니다. 각 작전이 겨냥하는 수비와 일치합니다.

**12개 조합 전체와 실제 리그 평균:**

| | 시뮬레이션 | 실제 (대략) |
|---|---|---|
| 던진 시각 | 2.65초 | 2.4~2.7초 |
| 성공 (시도 대비) | 78% | 65% |
| 인터셉트 (시도 대비) | 1.7% | 2.3% |
| 압박 | 26% | 31% |
| 색 | 5% | 6.5% |

이 표는 검증이 아닙니다. 제가 고른 작전 4개가 실제 리그의 작전 분포를 대표하지 않기 때문입니다. 이 문서를 처음 썼을 때는 QB가 평균 2.2초에 던져서 압박 17%, 색 3%였습니다. 그 뒤 QB의 타이밍 규칙을 실제 데이터에 맞춰([qb_read.md](qb_read.md)) 지금 숫자가 됐습니다. 성공률은 여전히 13%p쯤 높습니다.

## 한계

- **수비가 공격 대형에 맞춰 조정하지 않습니다.** 예제 대인 수비는 2x2 대형용이라, 3x1 대형에 붙이면 "상대 공격에 L2가 없음"이라고 알려 주고 멈춥니다. 실제 수비는 대형을 보고 체크(조정 콜)를 합니다. 이건 코디네이터 층(L3)에서 다룰 일입니다.
- **지역 수비수의 위치는 공 기준 고정입니다.** 리시버가 넓게 서든 좁게 서든 같은 자리에 섭니다.
- **`quick` 드롭의 깊이(샷건 5.5야드)는 가정값입니다.** Slant-Flat에서 QB는 0.9초에 드롭을 마치고 Slant가 꺾이기를 기다렸다가 1.5초에 던집니다. 실제 Slant의 중앙값은 1.9초입니다.
- **Four Verticals 대 Cover 2가 체크다운으로 끝납니다.** 실제로는 가운데가 비는 조합인데, 가운데로 가는 루트가 없는 2x2라서 그렇기도 하고 QB가 딥 수비수를 한쪽으로 끌어내는 눈속임을 하지 못해서이기도 합니다.
- **색 거리(0.9야드)는 여전히 예전 Smash 한 조합에 맞춘 값입니다.** 12개 조합 전체로는 색 5%, 압박 26%로 실제(6.5%, 31%)보다 조금 낮습니다. 다시 맞추지는 않았습니다.
- **스키마의 일부 항목은 아직 실행되지 않습니다.** `motions`, 루트의 `options`와 `release`, `hotRead`, `play_action`과 `rollout`은 스키마에만 있습니다. `carry`는 실행되지만([run_play.md](run_play.md)) 런 블로킹의 `scheme`과 `direction`은 읽기만 하고 쓰지 않습니다.
- **검사기는 오타 난 항목 이름을 잡지 못합니다.** 스키마가 모르는 항목을 허용하기 때문입니다.
