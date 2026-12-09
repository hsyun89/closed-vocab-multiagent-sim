"""지역 수비(Cover 2, Cover 3)에서 수비수가 어디로 가는지 잰다.

출처: data/bdb2023 (2021 시즌 1~8주 패스 플레이, 22명 궤적, PFF 커버리지 표시).
대상: PFF가 Zone으로 표시한 Cover-2와 Cover-3, 커버리지 수비수가 정확히 7명(4인 러시), 스냅부터 패스까지 2초 이상.
역할은 데이터에 없어서 스냅 2초 뒤의 위치로 정한다: 가장 깊은 2명(Cover-2) 또는 3명(Cover-3)이 딥, 나머지가 언더니스이고 좌우 순서로 이름을 붙인다.
출력: params/zone_coverage_stats.json, data/derived/zone_samples.json
좌표: depth는 스크리미지 라인에서 수비 쪽으로(야드), x는 스냅 때 공 기준 좌우(공격이 볼 때 오른쪽이 +).
"""
import json, os
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2023"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): c for g, p, c, t in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "pff_passCoverage", "pff_passCoverageType"])) if t == "Zone" and c in ("Cover-2", "Cover-3")}
pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=opts)
role = {(g, p, n): (r, pos) for g, p, n, r, pos in zip(*(pff[k].to_pylist() for k in ["gameId", "playId", "nflId", "pff_role", "pff_positionLinedUp"]))}
ROLES = {"Cover-2": (["deep_half_left", "deep_half_right"], ["flat_left", "hook_left", "hook_middle", "hook_right", "flat_right"]),
         "Cover-3": (["deep_third_left", "deep_third_middle", "deep_third_right"], ["curl_flat_left", "hook_left", "hook_right", "curl_flat_right"])}
K = 20  # 역할을 정하는 시각 (프레임, 2.0초)
samples, n_seen = [], {"Cover-2": 0, "Cover-3": 0}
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
        cov = P.get((G, Pl))
        if not cov: continue
        frs, evs, ids, xs, ys = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e]
        snap = frs[evs == "ball_snap"]; pas = frs[evs == "pass_forward"]
        if len(snap) == 0 or len(pas) == 0: continue
        f0, f1 = int(snap[0]), int(pas[0])
        if not K <= f1 - f0 <= 60: continue
        b0 = (ids == -1) & (frs == f0)
        if b0.sum() != 1: continue
        bx, by = xs[b0][0], ys[b0][0]
        n = f1 - f0 + 1
        tr = {}
        for i in np.unique(ids):
            if i < 0: continue
            m = (ids == i) & (frs >= f0) & (frs <= f1)
            if m.sum() == n: tr[int(i)] = np.c_[xs[m] - bx, -(ys[m] - by)]  # (depth, x 오른쪽 +)
        D = [i for i in tr if role.get((G, Pl, i), ("", ""))[0] == "Coverage"]
        R = [i for i in tr if role.get((G, Pl, i), ("", ""))[0] == "Pass Route"]
        if len(D) != 7 or len(R) < 3: continue
        deep_names, under_names = ROLES[cov]
        by_depth = sorted(D, key=lambda i: -tr[i][K, 0])
        deep = sorted(by_depth[:len(deep_names)], key=lambda i: tr[i][K, 1])
        under = sorted(by_depth[len(deep_names):], key=lambda i: tr[i][K, 1])
        n_seen[cov] += 1
        samples.append({"coverage": cov, "ball_x_field": round(float(160 / 3 - by), 2),
            "receivers": [np.round(tr[i], 2).tolist() for i in R],
            "defenders": [{"role": nm, "lined": role[(G, Pl, i)][1], "pos": np.round(tr[i], 2).tolist()} for nm, i in list(zip(deep_names, deep)) + list(zip(under_names, under))]})
    print(f"week {week}: {n_seen}")

r2 = lambda v: round(float(v), 2)
out = {"note": "2021 시즌 1~8주, PFF Zone 표시 플레이 중 커버리지 수비수가 7명인 경우. 단위는 야드. depth는 스크리미지 라인에서 수비 쪽, x는 공 기준 좌우(공격이 볼 때 오른쪽 +). 역할은 스냅 2초 뒤 위치로 붙인 이름이다.",
       "roles": {}}
for cov in ROLES:
    ss = [s for s in samples if s["coverage"] == cov]
    out["roles"][cov] = {"n_plays": len(ss), "by_role": {}}
    print(f"\n{cov}: {len(ss)} plays.  role: (depth, x) median at 0s -> 1s -> 2s -> 3s   [IQR of depth, x at 2s]   common alignments")
    for nm in ROLES[cov][0] + ROLES[cov][1]:
        tr = [np.array(d["pos"]) for s in ss for d in s["defenders"] if d["role"] == nm]
        lined = {}
        for s in ss:
            for d in s["defenders"]:
                if d["role"] == nm: lined[d["lined"]] = lined.get(d["lined"], 0) + 1
        path = []
        for k in (0, 5, 10, 15, 20, 25, 30):
            v = np.array([a[k] for a in tr if len(a) > k])
            if len(v) >= 50: path.append({"t": k / 10, "n": len(v), "depth": r2(np.median(v[:, 0])), "x": r2(np.median(v[:, 1])),
                                          "depth_iqr": r2(np.subtract(*np.percentile(v[:, 0], [75, 25]))), "x_iqr": r2(np.subtract(*np.percentile(v[:, 1], [75, 25])))})
        top = sorted(lined.items(), key=lambda kv: -kv[1])[:3]
        out["roles"][cov]["by_role"][nm] = {"path": path, "lined_up": [[k, r2(v / len(tr))] for k, v in top]}
        at = {q["t"]: q for q in path}
        print(f"  {nm:18s} " + " -> ".join(f"({at[t]['depth']:5.1f},{at[t]['x']:6.1f})" for t in (0, 1, 2, 3) if t in at) + f"   [{at[2]['depth_iqr']:.1f}, {at[2]['x_iqr']:.1f}]   " + ", ".join(f"{k} {v:.0%}" for k, v in out['roles'][cov]['by_role'][nm]['lined_up']))
json.dump(out, open("params/zone_coverage_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(samples, open("data/derived/zone_samples.json", "w"))
print("\nsamples:", len(samples))
