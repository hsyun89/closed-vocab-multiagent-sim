"""루트 템플릿 추출과 모양 기반 분류 검증.

좌표: depth = 스냅 때 자기 위치에서 공격 방향으로 나간 거리(야드),
      out   = 사이드라인 쪽(바깥)이 +, 필드 중앙 쪽(안쪽)이 -.
루트 구간: ball_snap부터 패스 도착/플레이 종료 이벤트 또는 4.0초 중 빠른 쪽까지.
"""
import glob, json
from collections import defaultdict
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

P = "data/bdb_parquet/"
DT, HORIZON, MID_Y = 0.1, 40, 53.3 / 2
END = {"pass_arrived", "pass_outcome_caught", "pass_outcome_incomplete", "pass_outcome_interception",
       "pass_outcome_touchdown", "qb_sack", "qb_strip_sack", "tackle", "out_of_bounds", "fumble", "touchdown"}
rng = np.random.default_rng(0)


def key(g, p, n):
    return (g.astype(np.int64) * 10000 + p) * 100000 + n


def rdp(pts, eps):
    """Ramer-Douglas-Peucker. 남는 점의 인덱스를 돌려준다."""
    keep = [0, len(pts) - 1]
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        seg = pts[b] - pts[a]
        L = np.hypot(*seg)
        rel = pts[a + 1:b] - pts[a]
        dist = np.abs(seg[0] * rel[:, 1] - seg[1] * rel[:, 0]) / L if L > 1e-9 else np.hypot(rel[:, 0], rel[:, 1])
        i = int(np.argmax(dist))
        if dist[i] > eps:
            m = a + 1 + i
            keep.append(m); stack += [(a, m), (m, b)]
    return sorted(keep)


def resample(pts, n=20):
    seg = np.hypot(*np.diff(pts, axis=0).T)
    cum = np.r_[0, np.cumsum(seg)]
    if cum[-1] < 1e-6:
        return np.repeat(pts[:1], n, axis=0)
    u = np.linspace(0, cum[-1], n)
    return np.c_[np.interp(u, cum, pts[:, 0]), np.interp(u, cum, pts[:, 1])]


pp = pq.read_table(P + "player_play.parquet",
                   columns=["game_id", "play_id", "nfl_id", "route_ran", "play_direction", "lined_up_position"])
pp = pp.filter(pc.is_valid(pp["route_ran"]))
rk = key(pp["game_id"].to_numpy(), pp["play_id"].to_numpy(), pp["nfl_id"].to_numpy())
meta = {int(k): (r, d, a) for k, r, d, a in zip(rk, pp["route_ran"].to_pylist(),
                                                pp["play_direction"].to_pylist(), pp["lined_up_position"].to_pylist())}

routes = []  # (route, align, pts[depth,out], speed)
skipped = defaultdict(int)
for f in sorted(glob.glob(P + "game_tracking_*.parquet")):
    t = pq.read_table(f, columns=["game_id", "play_id", "nfl_id", "time", "x", "y", "s", "event"])
    k = key(t["game_id"].to_numpy(), t["play_id"].to_numpy(), t["nfl_id"].to_numpy())
    m = np.isin(k, rk)
    t = pa.table({"k": k[m], "time": t["time"].filter(pa.array(m)), "x": t["x"].filter(pa.array(m)),
                  "y": t["y"].filter(pa.array(m)), "s": t["s"].filter(pa.array(m)),
                  "event": t["event"].filter(pa.array(m))}).sort_by([("k", "ascending"), ("time", "ascending")])
    k = t["k"].to_numpy(); x = t["x"].to_numpy(zero_copy_only=False); y = t["y"].to_numpy(zero_copy_only=False)
    s = t["s"].to_numpy(zero_copy_only=False); ev = t["event"].to_pylist()
    st = np.flatnonzero(np.r_[True, k[1:] != k[:-1]]); en = np.r_[st[1:], len(k)]
    for a, b in zip(st, en):
        route, direction, align = meta[int(k[a])]
        e = ev[a:b]
        if "ball_snap" not in e:
            skipped["no_snap"] += 1; continue
        i0 = e.index("ball_snap")
        i1 = next((j for j in range(i0 + 1, len(e)) if e[j] in END), len(e) - 1)
        i1 = min(i1, i0 + HORIZON)
        if i1 - i0 < 10:
            skipped["short"] += 1; continue
        xs, ys = x[a + i0:a + i1 + 1], y[a + i0:a + i1 + 1]
        if direction == "left":
            xs, ys = 120 - xs, 53.3 - ys
        elif direction != "right":
            skipped["no_direction"] += 1; continue
        side = ys[0] - MID_Y
        if abs(side) < 4:  # 볼 위치를 모르므로 해시 안쪽 정렬은 안/밖을 정할 수 없다
            skipped["ambiguous_side"] += 1; continue
        pts = np.c_[xs - xs[0], (ys - ys[0]) * np.sign(side)]
        if not np.isfinite(pts).all():
            skipped["nan"] += 1; continue
        routes.append((route, align, pts, s[a + i0:a + i1 + 1]))
    del t
print(f"routes kept {len(routes):,}; skipped {dict(skipped)}")

# ---- 1) 루트별 통계 ----
by = defaultdict(list)
for r in routes:
    by[r[0]].append(r)
order = sorted(by, key=lambda r: -len(by[r]))
out = {"coords": "depth=downfield from own snap position (yd), out=+toward sideline (yd)", "routes": {}}
print(f"\n{'route':>7} {'n':>6} {'brk%':>5} {'brk depth [p25-p75]':>20} {'brk t':>6} {'exit dir':>9} {'spd keep':>8} "
      f"{'d@1s':>5} {'d@2s':>5} {'d@3s':>5} {'o@3s':>6}")
for name in order:
    rs = by[name]
    if len(rs) < 50:
        continue
    bd, bt, bdir, bsp, bout = [], [], [], [], []
    for _, _, pts, sp in rs:
        idx = rdp(pts, 0.75)
        best = None
        for j in range(1, len(idx) - 1):
            p0, p1, p2 = pts[idx[j - 1]], pts[idx[j]], pts[idx[j + 1]]
            v1, v2 = p1 - p0, p2 - p1
            if np.hypot(*p1) < 2 or np.hypot(*v2) < 1.5:
                continue
            turn = abs(np.degrees(np.arctan2(v1[0] * v2[1] - v1[1] * v2[0], v1 @ v2)))
            if turn >= 25 and (best is None or turn > best[0]):
                best = (turn, idx[j], np.degrees(np.arctan2(v2[1], v2[0])))
        if best:
            _, i, direction = best
            bd.append(pts[i, 0]); bout.append(pts[i, 1]); bt.append(i * DT); bdir.append(direction)
            if i >= 5 and sp[i - 5] > 1:
                bsp.append(np.min(sp[max(0, i - 4):i + 5]) / sp[i - 5])
    at = lambda fr, c: float(np.median([p[fr, c] for _, _, p, _ in rs if len(p) > fr])) if sum(len(p) > fr for _, _, p, _ in rs) >= 30 else None
    path = []
    for fr in range(0, HORIZON + 1, 5):
        alive = [p[fr] for _, _, p, _ in rs if len(p) > fr]
        if len(alive) >= max(30, 0.1 * len(rs)):
            path.append([round(fr * DT, 1), *np.round(np.median(alive, axis=0), 2).tolist()])
    q = lambda v, p: float(np.percentile(v, p)) if len(v) >= 20 else float("nan")
    # 꺾은 뒤 방향: 각도는 원형이므로 벡터 평균을 쓴다
    ang = np.radians(bdir); mdir = float(np.degrees(np.arctan2(np.sin(ang).mean(), np.cos(ang).mean()))) if len(bdir) >= 20 else float("nan")
    f = lambda v: "  n/a" if v is None or np.isnan(v) else f"{v:.1f}"
    print(f"{name:>7} {len(rs):>6} {len(bd) / len(rs) * 100:>5.0f} "
          f"{f(q(bd, 50)):>7} [{f(q(bd, 25))}-{f(q(bd, 75))}]".ljust(42) +
          f" {f(q(bt, 50)):>6} {mdir:>8.0f}° {q(bsp, 50):>8.2f} "
          f"{f(at(10, 0)):>5} {f(at(20, 0)):>5} {f(at(30, 0)):>5} {f(at(30, 1)):>6}")
    out["routes"][name] = {
        "n": len(rs), "break_share": round(len(bd) / len(rs), 3),
        "break_depth": {"p25": round(q(bd, 25), 2), "p50": round(q(bd, 50), 2), "p75": round(q(bd, 75), 2)},
        "break_time_s": round(q(bt, 50), 2), "break_out": round(q(bout, 50), 2),
        "exit_direction_deg": round(mdir, 1), "speed_retention_at_break": round(q(bsp, 50), 3),
        "median_path_t_depth_out": path}

# ---- 2) 모양만으로 루트 종류를 맞힐 수 있는가 (플레이북 메이커의 선 인식 검증) ----
def classify(min_frames, label):
    X, Y = [], []
    names = [n for n in order if len(by[n]) >= 300]
    for ci, n in enumerate(names):
        for _, _, pts, _ in by[n]:
            if len(pts) > min_frames:
                X.append(resample(pts).ravel()); Y.append(ci)
    X, Y = np.array(X), np.array(Y)
    perm = rng.permutation(len(X)); cut = int(0.7 * len(X))
    tr, te = perm[:cut], perm[cut:]
    cent = np.array([X[tr][Y[tr] == c].mean(axis=0) for c in range(len(names))])
    d = ((X[te][:, None, :] - cent[None]) ** 2).sum(axis=2)
    rank = np.argsort(d, axis=1)
    top1, top2 = (rank[:, 0] == Y[te]).mean(), ((rank[:, 0] == Y[te]) | (rank[:, 1] == Y[te])).mean()
    print(f"\n== shape-only nearest-template classification ({label}) ==")
    print(f"test routes {len(te):,}  top-1 {top1 * 100:.1f}%  top-2 {top2 * 100:.1f}%  (chance {100 / len(names):.0f}%)")
    per = {}
    for c, n in enumerate(names):
        m = Y[te] == c
        conf = np.bincount(rank[m, 0], minlength=len(names))
        wrong = [(names[j], conf[j] / m.sum()) for j in np.argsort(-conf) if j != c][:2]
        per[n] = round(float(conf[c] / m.sum()), 3)
        print(f"  {n:>7} recall {conf[c] / m.sum() * 100:>5.1f}%  n={m.sum():>5}  confused with: " +
              ", ".join(f"{w} {p * 100:.0f}%" for w, p in wrong))
    return {"top1": round(float(top1), 3), "top2": round(float(top2), 3), "recall": per, "n_test": int(len(te))}

out["shape_classification"] = {"all_routes_1s_plus": classify(10, "all routes >= 1.0s"),
                               "long_routes_3s_plus": classify(30, "routes observed >= 3.0s")}
# ---- 3) 꺾임 특징 기반 분류 (k-NN): 깊이와 방향 특징을 쓰면 얼마나 나아지는가 ----
def features(pts, sp):
    n = len(pts); i = int(np.argmax(pts[:, 0])); mid = pts[n // 2]
    last = pts[-1] - pts[max(0, n - 6)]; first = pts[min(10, n - 1)]
    return [pts[-1, 0], pts[-1, 1], pts[i, 0], pts[i, 1], i / n, pts[i, 0] - pts[-1, 0],
            last[0], last[1], first[0], first[1], mid[0], mid[1], n * DT,
            float(np.min(sp[10:]) / max(np.max(sp), 0.1)) if n > 10 else 1.0]


def knn(min_frames, label, kk=25):
    names = [n for n in order if len(by[n]) >= 300]
    X, Y = [], []
    for ci, n in enumerate(names):
        for _, _, pts, sp in by[n]:
            if len(pts) > min_frames:
                X.append(features(pts, sp)); Y.append(ci)
    X, Y = np.array(X, dtype=np.float32), np.array(Y)
    perm = rng.permutation(len(X)); cut = int(0.7 * len(X)); tr, te = perm[:cut], perm[cut:]
    mu, sd = X[tr].mean(0), X[tr].std(0) + 1e-6
    A, B = (X[tr] - mu) / sd, (X[te] - mu) / sd
    pred = np.empty(len(te), dtype=int)
    for a in range(0, len(B), 1000):
        d = ((B[a:a + 1000, None, :] - A[None]) ** 2).sum(axis=2)
        nn = np.argpartition(d, kk, axis=1)[:, :kk]
        votes = Y[tr][nn]
        pred[a:a + 1000] = [np.bincount(v, minlength=len(names)).argmax() for v in votes]
    acc = (pred == Y[te]).mean()
    print(f"\n== feature k-NN classification ({label}) ==  top-1 {acc * 100:.1f}%")
    per = {}
    for c, n in enumerate(names):
        m = Y[te] == c
        conf = np.bincount(pred[m], minlength=len(names))
        wrong = [(names[j], conf[j] / m.sum()) for j in np.argsort(-conf) if j != c][:2]
        per[n] = round(float(conf[c] / m.sum()), 3)
        print(f"  {n:>7} recall {conf[c] / m.sum() * 100:>5.1f}%  confused with: " + ", ".join(f"{w} {p * 100:.0f}%" for w, p in wrong))
    return {"top1": round(float(acc), 3), "recall": per}


out["feature_knn_classification"] = {"all_routes_1s_plus": knn(10, "all routes >= 1.0s"),
                                     "long_routes_3s_plus": knn(30, "routes observed >= 3.0s")}
json.dump(out, open("params/route_templates.json", "w"), indent=2)
print("\nwrote params/route_templates.json")
