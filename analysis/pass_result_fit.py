"""던진 패스의 성공과 인터셉트의 확률을 도착 때의 거리와 던진 거리로 맞춘다 (연구 그래프의 N40의 B).

입력: data/derived/pass_results.json (2018 시즌, analysis/pass_results.py). 맞추는 절반의 경기에 맞추고 남긴 절반에서 기준 B1~B3을 잰다.
꼴: 로지스틱. 도착 때의 거리와 던진 거리마다 꺾은선, 그리고 곱 하나. 출력: params/pass_result.json (sim/src/qb.ts의 DEFAULT_RESULT_MODEL과 같아야 한다).
"""
import json
import numpy as np

SEP_K, DIST_K = [0.5, 1, 1.5, 2, 3, 5], [10, 15, 20, 30, 40]
SEP_RANGE, DIST_RANGE = [0.2, 9], [5, 50]
RIDGE = 1.0  # 꺾이는 정도에만 거는 벌점 (칸의 수가 적은 끝에서 튀지 않게)


def features(sep, dist):
    s, d = np.clip(sep, *SEP_RANGE), np.clip(dist, *DIST_RANGE)
    return np.c_[np.ones(len(s)), s, d / 10, s * d / 10, *[np.maximum(0, s - k) for k in SEP_K], *[np.maximum(0, d - k) / 10 for k in DIST_K]]


def fit(X, y):
    w, L = np.zeros(X.shape[1]), np.diag([0, 0, 0, 0] + [RIDGE] * (X.shape[1] - 4))
    for _ in range(50):
        p = 1 / (1 + np.exp(-X @ w)); g = X.T @ (p - y) + L @ w
        step = np.linalg.solve((X * (p * (1 - p))[:, None]).T @ X + L + 1e-6 * np.eye(len(w)), g); w -= step
        if abs(step).max() < 1e-9: break
    return w


R = json.load(open("data/derived/pass_results.json"))
gs = sorted({r["g"] for r in R}); held = {g for i, g in enumerate(gs) if i % 2 == 1}
A, B = [r for r in R if r["g"] not in held and "sep" in r and not r["out"]], [r for r in R if r["g"] in held and "sep" in r and not r["out"]]
col = lambda rows, k: np.array([r[k] for r in rows]); win = lambda rows, v: np.array([r["res"] == v for r in rows], float)
wc, wi = (fit(features(col(A, "sep"), col(A, "dist")), win(A, v)) for v in ("C", "IN"))
prob = lambda rows, w: 1 / (1 + np.exp(-features(col(rows, "sep"), col(rows, "dist")) @ w))
p, y, sep, dist = prob(B, wc), win(B, "C"), col(B, "sep"), col(B, "dist")
se, de, cells = [0, .5, 1, 1.5, 2, 3, 5, 99], [0, 10, 15, 20, 30, 40, 99], []
print("남긴 절반: 실제 / 맞춘 것 % (수). 행은 도착 때의 거리, 열은 던진 거리")
for a, b in zip(se, se[1:]):
    row = []
    for c, d in zip(de, de[1:]):
        m = (sep >= a) & (sep < b) & (dist >= c) & (dist < d)
        if m.sum() > 100: cells.append(abs(y[m].mean() - p[m].mean()))
        row.append(f"{100 * y[m].mean():3.0f}/{100 * p[m].mean():3.0f}({m.sum():3d})" if m.sum() >= 20 else "      -     ")
    print(f"  {a:3}", "  ".join(row))
old = json.load(open("params/ball_reaction_stats.json"))["result_by_separation_at_arrival"]
po = np.interp(sep, [0.5, 1.5, 2.5, 4, 7], [0.427, 0.694, 0.816, 0.891, 0.93])  # N39까지의 표 (qb.ts의 completionBySeparation)
fa, ya = col(A, "sep"), win(A, "C")
ps = np.zeros(len(B))
for a, b in zip(se, se[1:]): ps[(sep >= a) & (sep < b)] = ya[(fa >= a) & (fa < b)].mean()
ll = lambda q: float(-(y * np.log(q) + (1 - y) * np.log(1 - q)).mean())
allB = [r for r in R if r["g"] in held]; pi = prob(B, wi)
print(f"B1 전체의 성공률 실제 {y.mean():.4f} 맞춘 것 {p.mean():.4f} (타깃을 못 찾은 것과 밖의 도착까지 넣은 실제 {win(allB, 'C').mean():.4f}). 차 {100 * (p.mean() - y.mean()):.2f}%p")
print(f"B2 100개 넘는 칸 {len(cells)}개의 차의 평균 {100 * np.mean(cells):.2f}%p, 가장 큰 것 {100 * max(cells):.1f}%p")
print(f"B3 로그 손실: 맞춘 것 {ll(p):.4f}, 거리만 보는 표 {ll(ps):.4f}, 예전 표 {ll(po):.4f}")
print(f"인터셉트 실제 {win(B, 'IN').mean():.4f} 맞춘 것 {pi.mean():.4f}")
G = np.linspace(0.2, 9, 60)
print("거리가 멀수록 성공률이 오르는가 (던진 거리 5~50):", all((np.diff(1 / (1 + np.exp(-features(G, np.full(60, d)) @ wc))) > -2e-3).all() for d in range(5, 51, 5)))
r6 = lambda v: [round(float(x), 6) for x in v]
q = lambda rows, k: [round(float(v), 2) for v in np.percentile(col(rows, k), [10, 25, 50, 75, 90])]
T = [r for r in R if r["g"] not in held and "sep" in r]
json.dump({"note": "던진 패스의 성공과 인터셉트의 확률 (로지스틱). 2018 시즌 일반 드롭백의 던진 패스 모두 (analysis/pass_results.py, 연구 그래프의 N40). 맞추는 절반의 경기에 맞추고 남긴 절반에서 쟀다. 특징의 차례: 1, 거리 s, 던진 거리 d/10, s*d/10, max(0, s-매듭)…, max(0, d-매듭)/10…. sim/src/qb.ts의 DEFAULT_RESULT_MODEL과 같아야 한다.",
           "model": {"sepKnots": SEP_K, "distKnots": DIST_K, "sepRange": SEP_RANGE, "distRange": DIST_RANGE, "complete": r6(wc), "intercept": r6(wi)}, "n_fit": len(A), "n_held_out": len(B),
           "held_out": {"completion_real": round(float(y.mean()), 4), "completion_model": round(float(p.mean()), 4), "cells_mean_abs_diff": round(float(np.mean(cells)), 4), "log_loss": round(ll(p), 4), "log_loss_separation_only": round(ll(ps), 4), "log_loss_old_table": round(ll(po), 4)},
           "fit_half_targets_p10_p25_p50_p75_p90": {"depth_at_arrival": q(T, "depth"), "separation_at_arrival": q(T, "sep"), "throw_time": q(T, "throw")}}, open("params/pass_result.json", "w"), ensure_ascii=False, indent=1)
