"""QB 드롭백과 패스 시점을 잰다. (공의 비행과 타깃은 pass_flight.py)

출처: data/bdb2023 (2021 시즌 1~8주 패스 플레이, 22명과 공의 궤적, PFF 역할).
출력: params/qb_dropback_stats.json (요약), data/derived/dropbacks.json (QB 궤적 표본).
좌표: depth는 스크리미지 라인 기준 공격 방향(야드), lat은 스냅 때 공 기준 좌우.
"""
import json, os
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2023"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): (f, d, r) for g, p, f, d, r in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "offenseFormation", "dropBackType", "passResult"]))}
pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=opts)
role = {(g, p, n): r for g, p, n, r in zip(*(pff[k].to_pylist() for k in ["gameId", "playId", "nflId", "pff_role"]))}

drops = []
for week in range(1, 9):
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(
        null_values=["NA", ""], strings_can_be_null=True, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event"]))
    g = t["gameId"].to_numpy(); p = t["playId"].to_numpy(); fr = t["frameId"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy())
    y = np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    ev = np.array(t["event"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev = (a[order] for a in (g, p, fr, nid, x, y, ev))
    pk = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(pk)) + 1, len(pk)]
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        form, dtype, res = P.get((G, Pl), (None, None, None))
        frs, evs, ids, xs, ys = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e]
        snap = frs[evs == "ball_snap"]; pas = frs[evs == "pass_forward"]
        if len(snap) == 0 or len(pas) == 0: continue
        f0, f1 = int(snap[0]), int(pas[0])
        if not 8 <= f1 - f0 <= 80: continue
        b0 = (ids == -1) & (frs == f0)
        if b0.sum() != 1: continue
        bx, by = xs[b0][0], ys[b0][0]
        pos = {}
        for i in np.unique(ids):
            m = ids == i
            pos[int(i)] = dict(zip(frs[m].tolist(), np.c_[xs[m] - bx, ys[m] - by]))
        qb = [i for i in pos if role.get((G, Pl, i)) == "Pass"]
        if len(qb) != 1 or any(f not in pos[qb[0]] for f in range(f0, f1 + 1)): continue
        q = np.array([pos[qb[0]][f] for f in range(f0, f1 + 1)])
        if dtype == "TRADITIONAL":
            drops.append({"formation": form, "qb": np.round(q, 2).tolist()})
    print(f"week {week}: {len(drops)} dropbacks")

q5 = lambda v: [round(float(a), 2) for a in np.percentile(v, [10, 25, 50, 75, 90])]
out = {"note": "2021 시즌 1~8주 패스 플레이에서 잰 값. 단위는 초, 야드, yd/s. 분위수는 10/25/50/75/90%."}
# 드롭백: 대형별 시간-깊이 중앙값
drop = {}
for name, cond in [("SHOTGUN", lambda f: f in ("SHOTGUN", "EMPTY", "PISTOL")), ("UNDER_CENTER", lambda f: f in ("SINGLEBACK", "I_FORM", "JUMBO"))]:
    ds = [np.array(d["qb"]) for d in drops if cond(d["formation"])]
    curve = []
    for k in range(0, 41, 2):
        v = [-d[k, 0] for d in ds if len(d) > k]
        if len(v) >= 100: curve.append([k / 10, round(float(np.median(v)), 2), len(v)])
    drop[name] = {"n": len(ds), "start_depth": q5([-d[0, 0] for d in ds]), "depth_at_throw": q5([-d[-1, 0] for d in ds]),
                  "max_depth": q5([-d[:, 0].min() for d in ds]), "time_to_throw": q5([(len(d) - 1) / 10 for d in ds]),
                  "lateral_at_throw_abs": q5([abs(d[-1, 1] - d[0, 1]) for d in ds]), "t_depth_n": curve}
    print(name, {k: v for k, v in drop[name].items() if k != "t_depth_n"})
    print("   t/depth:", [(c[0], c[1]) for c in drop[name]["t_depth_n"]])
out["dropback_traditional"] = drop
json.dump(out, open("params/qb_dropback_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(drops, open("data/derived/dropbacks.json", "w"))
