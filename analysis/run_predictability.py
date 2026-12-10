"""런의 야드는 스냅 전과 핸드오프 때의 정보로 얼마나 예측되는가.

시뮬레이터의 "플레이별 야드 상관"을 무엇과 비교할지 정하려고 잰다. 단순한 선형 회귀를 절반에 맞추고 나머지 절반에서 상관을 본다.
선형 회귀가 낼 수 있는 상관이므로 진짜 상한은 아니다. 더 좋은 모델은 이보다 높을 수 있다.
입력: data/derived/run_samples.json (analysis/run_plays.py). 출력: params/run_predictability.json
좌표: x는 공격 방향(스크리미지 라인이 0), y는 좌우(오른쪽 +).
"""
import json
import numpy as np

S = [s for s in json.load(open("data/derived/run_samples.json")) if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] >= 8]  # sim/src/run_fit.ts와 같은 표본
held = np.array([i % 2 == 1 for i in range(len(S))])  # run_fit.ts와 같은 나눔
OL = {"C", "G", "T", "OT", "OG"}
FORMS = ["SHOTGUN", "SINGLEBACK", "I_FORM", "PISTOL", "JUMBO"]

def feats(s):
    car = np.array(s["carrier"]["path"]); h = s["handoff"]
    D0 = np.array([d["path"][0] for d in s["defense"]]); Dh = np.array([d["path"][h] for d in s["defense"]]); Oh = np.array([o["path"][h] for o in s["offense"]])
    v = (car[h] - car[h - 2]) / 0.2
    # 핸드오프 때의 방향으로 직진하면 스크리미지 라인에 닿는 곳
    aim = np.array([0.0, car[h][1] + v[1] * (-car[h][0]) / v[0]]) if v[0] > 0.5 and car[h][0] < 0 else np.array([0.0, car[h][1]])
    aim[1] = np.clip(aim[1], -26, 26)
    da = np.hypot(*(Dh - aim).T)
    blocked = np.array([np.min(np.hypot(*(Oh - d).T)) < 1.2 for d in Dh])
    free = da[~blocked] if (~blocked).any() else np.array([30.0])
    pre = [s["box"] if s["box"] is not None else 6.6, float(np.sum((np.abs(D0[:, 1]) < 6) & (D0[:, 0] < 7))), float(np.sort(D0[:, 0])[-2]), -car[0][0], float(sum(o["pos"] in OL for o in s["offense"]))] + [float(s["formation"] == f) for f in FORMS]
    hand = [float(np.hypot(*v)), -car[h][0], abs(aim[1]), float(np.sum(da < 3)), float(np.sum(da < 5)), float(np.sum(da < 8)), float(np.min(free)), float(np.sort(free)[min(1, len(free) - 1)]), float(np.sum(Dh[:, 0] < 0.5)), float(blocked.sum())]
    return pre, hand

F = [feats(s) for s in S]
y = np.array([s["gain"] for s in S])
def fit_corr(X, target):
    X = np.asarray(X, float); mu, sd = X[~held].mean(0), X[~held].std(0) + 1e-9
    Z = np.c_[np.ones(len(X)), (X - mu) / sd]
    w = np.linalg.solve(Z[~held].T @ Z[~held] + 5 * np.eye(Z.shape[1]), Z[~held].T @ target[~held])  # 릿지, 약한 규제
    p = Z @ w
    r = lambda a, b: float(np.corrcoef(a, b)[0, 1])
    rank = lambda a: np.argsort(np.argsort(a)).astype(float)
    return {"fit_half": round(r(p[~held], target[~held]), 3), "held_out": round(r(p[held], target[held]), 3), "held_out_rank": round(r(rank(p[held]), rank(y[held])), 3)}

pre = [a for a, _ in F]; both = [a + b for a, b in F]
out = {"note": "런의 야드를 스냅 전 정보와 핸드오프 때의 정보로 선형 회귀했을 때의 상관. 절반에 맞추고 나머지 절반에서 잰다. 시뮬레이터의 플레이별 야드 상관과 비교할 기준이다. 선형 회귀의 값이므로 진짜 상한은 아니다.",
  "n_fit": int((~held).sum()), "n_held_out": int(held.sum()),
  "features": {"pre_snap": ["박스 인원", "스냅 때 공 좌우 6야드, 깊이 7야드 안의 수비수 수", "두 번째로 깊은 수비수의 깊이", "볼캐리어의 깊이", "오펜시브 라인 인원", "대형 5가지"],
               "at_handoff": ["볼캐리어의 속도와 깊이", "직진하면 스크리미지 라인에 닿는 곳의 좌우 위치와 그 3, 5, 8야드 안의 수비수 수", "그곳에서 가장 가까운(그리고 두 번째로 가까운) 블록되지 않은 수비수의 거리", "스크리미지 라인을 넘어온 수비수 수", "블록된 수비수 수"]},
  "gain": {"pre_snap": fit_corr(pre, y), "pre_snap_and_handoff": fit_corr(both, y)},
  "gain_capped_at_15": {"pre_snap": fit_corr(pre, np.minimum(y, 15)), "pre_snap_and_handoff": fit_corr(both, np.minimum(y, 15))},
  "box_count_alone": {str(b): {"n": int(sum(1 for s in S if s["box"] == b)), "mean_gain": round(float(np.mean([s["gain"] for s in S if s["box"] == b])), 2)} for b in (5, 6, 7, 8, 9)}}
for k, v in out.items(): print(k, v)
json.dump(out, open("params/run_predictability.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
