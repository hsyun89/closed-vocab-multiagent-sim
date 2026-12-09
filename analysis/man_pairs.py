"""대인 수비 쌍(리시버와 그를 맡은 코너백)을 뽑는다 (data/derived/man_pairs.json).

출처: data/bdb2023 (2021 시즌 1~8주 패스 플레이, 22명 궤적, PFF 라벨).
조건:
- PFF가 Man으로 표시한 플레이.
- 리시버: 역할이 Pass Route이고 WR 자리에 정렬. 수비수: 역할이 Coverage이고 CB 자리에 정렬.
- 스냅 때 서로가 가장 가까운 상대이고 좌우 차이가 3야드 이내.
- 스냅부터 패스까지 1.5~6초.
좌표: depth는 스크리미지 라인 기준 공격 방향(야드), lat은 스냅 때 공 기준 좌우(야드). 0.1초 간격, 스냅부터 패스 순간까지.
"""
import json, os
import numpy as np
import pyarrow.csv as pc
import pyarrow.compute as c

SRC = "data/bdb2023"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
man = {(g, p) for g, p, t in zip(plays["gameId"].to_pylist(), plays["playId"].to_pylist(), plays["pff_passCoverageType"].to_pylist()) if t == "Man"}
cover = {(g, p): v for g, p, v in zip(plays["gameId"].to_pylist(), plays["playId"].to_pylist(), plays["pff_passCoverage"].to_pylist())}
pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=opts)
role = {}
for g, p, n, r, pos in zip(*(pff[k].to_pylist() for k in ["gameId", "playId", "nflId", "pff_role", "pff_positionLinedUp"])):
    if (g, p) in man and pos:
        if r == "Pass Route" and "WR" in pos: role[(g, p, n)] = "R"
        elif r == "Coverage" and "CB" in pos: role[(g, p, n)] = "D"

out, n_plays = [], 0
for week in range(1, 9):
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(
        null_values=["NA", ""], strings_can_be_null=True, include_columns=["gameId", "playId", "nflId", "frameId", "team", "playDirection", "x", "y", "event"]))
    key = c.add(c.multiply(c.cast(t["gameId"], "int64"), 100000), t["playId"]).to_numpy()
    keep = np.isin(key, np.array([g * 100000 + p for g, p in man], dtype=np.int64))
    t = t.filter(keep)
    g = t["gameId"].to_numpy(); p = t["playId"].to_numpy(); fr = t["frameId"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy())
    y = np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    ev = np.array(t["event"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev = (a[order] for a in (g, p, fr, nid, x, y, ev))
    pk = g * 100000 + p
    for s, e in zip(*(lambda b: (b[:-1], b[1:]))(np.r_[0, np.flatnonzero(np.diff(pk)) + 1, len(pk)])):
        G, P = int(g[s]), int(p[s])
        sl = slice(s, e)
        evs = ev[sl]; frs = fr[sl]
        snap = frs[evs == "ball_snap"]; pas = frs[evs == "pass_forward"]
        if len(snap) == 0 or len(pas) == 0: continue
        f0, f1 = int(snap[0]), int(pas[0])
        if not 15 <= f1 - f0 <= 60: continue
        ids = nid[sl]; xs = x[sl]; ys = y[sl]
        ball = ids == -1
        b0 = ball & (frs == f0)
        if b0.sum() != 1: continue
        bx, by = xs[b0][0], ys[b0][0]
        tr = {}
        for i in np.unique(ids):
            r = role.get((G, P, int(i)))
            if not r: continue
            m = (ids == i) & (frs >= f0) & (frs <= f1)
            if m.sum() != f1 - f0 + 1: continue
            tr[int(i)] = (r, np.c_[xs[m] - bx, ys[m] - by])
        R = [i for i, v in tr.items() if v[0] == "R"]; D = [i for i, v in tr.items() if v[0] == "D"]
        if not R or not D: continue
        d0 = np.array([[np.hypot(*(tr[r][1][0] - tr[d][1][0])) for d in D] for r in R])
        used = False
        for ri, r in enumerate(R):
            di = int(d0[ri].argmin())
            if int(d0[:, di].argmin()) != ri: continue
            rp, dp = tr[r][1], tr[D[di]][1]
            if abs(rp[0, 1] - dp[0, 1]) > 3 or dp[0, 0] < 0 or dp[0, 0] > 12 or rp[0, 0] > 0.5: continue
            out.append({"game": G, "play": P, "coverage": cover[(G, P)], "rec": np.round(rp, 2).tolist(), "def": np.round(dp, 2).tolist()})
            used = True
        n_plays += used
    print(f"week {week}: {len(out)} pairs so far")

os.makedirs("data/derived", exist_ok=True)
json.dump(out, open("data/derived/man_pairs.json", "w"))
cush = np.array([o["def"][0][0] - o["rec"][0][0] for o in out])
sep_end = np.array([np.hypot(o["def"][-1][0] - o["rec"][-1][0], o["def"][-1][1] - o["rec"][-1][1]) for o in out])
dur = np.array([(len(o["rec"]) - 1) / 10 for o in out])
# 수비수가 리시버보다 안쪽(공 쪽)에 섰는가
inside = np.array([abs(o["def"][0][1]) < abs(o["rec"][0][1]) for o in out])
q = lambda v: np.percentile(v, [10, 25, 50, 75, 90]).round(2)
print(f"\n{len(out)} pairs from {n_plays} plays ({len(man)} Man plays in data)")
print("coverage:", {k: int(sum(o['coverage'] == k for o in out)) for k in sorted({o['coverage'] for o in out})})
print("cushion at snap (yd) p10..p90:", q(cush), " press(<2yd):", round(float((cush < 2).mean()), 2))
print("lateral offset |def-rec| at snap:", q(np.array([abs(o['def'][0][1] - o['rec'][0][1]) for o in out])), " inside leverage share:", round(float(inside.mean()), 2))
print("time to pass (s):", q(dur))
print("separation at pass (yd):", q(sep_end), " mean", sep_end.mean().round(2))
for name, m in [("press <2", cush < 2), ("2-5", (cush >= 2) & (cush < 5)), ("off >=5", cush >= 5)]:
    print(f"  cushion {name}: n={m.sum()}  separation at pass p25/50/75 = {np.percentile(sep_end[m], [25, 50, 75]).round(2)}")
