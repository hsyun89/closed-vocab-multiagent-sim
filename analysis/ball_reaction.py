"""공이 떠 있는 동안 수비수가 어떻게 움직이는지, 그리고 공 도착 순간의 거리에 따라 결과(성공, 실패, 인터셉트)가 어떻게 갈리는지 잰다.

출처: data/bdb2021 (2018 시즌 패스 플레이. QB, 리시버, 커버리지 수비수와 공의 궤적).
타깃은 공이 도착한 순간 공에서 가장 가까운 공격 선수(4야드 이내)로 정한다.
출력: params/ball_reaction_stats.json, data/derived/ball_reaction_samples.json
좌표: x는 공격 방향(야드), y는 좌우.
"""
import json, os
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2021"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
games = pc.read_csv(f"{SRC}/games.csv", convert_options=opts)
home = dict(zip(games["gameId"].to_pylist(), games["homeTeamAbbr"].to_pylist()))
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): (pt, r) for g, p, pt, r in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "possessionTeam", "passResult"]))}
OFF = {"WR", "TE", "RB", "HB", "FB"}
samples = []
for week in range(1, 18):
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(
        null_values=["NA", ""], strings_can_be_null=True, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event", "team", "position"]))
    g = t["gameId"].to_numpy(); p = t["playId"].to_numpy(); fr = t["frameId"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy())
    y = np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    ev = np.array(t["event"].to_pylist(), dtype=object)
    team = np.array(t["team"].to_pylist(), dtype=object); posn = np.array(t["position"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev, team, posn = (a[order] for a in (g, p, fr, nid, x, y, ev, team, posn))
    pk = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(pk)) + 1, len(pk)]
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        poss, res = P.get((G, Pl), (None, None))
        if res not in ("C", "I", "IN"): continue
        frs, evs, ids, xs, ys, tm, ps = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e], team[s:e], posn[s:e]
        snap = frs[evs == "ball_snap"]; pas = frs[evs == "pass_forward"]; arr = frs[evs == "pass_arrived"]
        if len(snap) == 0 or len(pas) == 0 or len(arr) == 0: continue
        f0, f1, f2 = int(snap[0]), int(pas[0]), int(arr[0])
        if not (8 <= f1 - f0 <= 80 and 3 <= f2 - f1 <= 45): continue
        off_side = "home" if home.get(G) == poss else "away"
        n = f2 - f1 + 2  # 던지기 한 프레임 전부터 (속도를 구하려고)
        tr = {}
        for i in np.unique(ids):
            m = (ids == i) & (frs >= f1 - 1) & (frs <= f2)
            if m.sum() == n: tr[int(i)] = (np.c_[xs[m], ys[m]], tm[m][0], ps[m][0])
        if -1 not in tr: continue
        aim = tr[-1][0][-1]
        recs = [i for i, v in tr.items() if v[1] == off_side and v[2] in OFF]
        defs = [i for i, v in tr.items() if v[1] not in (off_side, "football") and i >= 0]
        if not recs or not defs: continue
        db = [np.hypot(*(tr[i][0][-1] - aim)) for i in recs]
        if min(db) > 4: continue
        tgt = tr[recs[int(np.argmin(db))]][0]
        near = [i for i in defs if np.hypot(*(tr[i][0][1] - aim)) <= 20]
        if not near: continue
        samples.append({"res": res, "aim": np.round(aim, 2).tolist(), "rec": np.round(tgt, 2).tolist(),
                        "defs": [{"pos": tr[i][2], "path": np.round(tr[i][0], 2).tolist()} for i in near]})
    print(f"week {week}: {len(samples)} passes")

# 공 도착 순간 타깃과 가장 가까운 수비수의 거리에 따른 결과
sep = np.array([min(np.hypot(*(np.array(d["path"][-1]) - np.array(s["rec"][-1]))) for d in s["defs"]) for s in samples])
res = np.array([s["res"] for s in samples])
air = np.array([(len(s["rec"]) - 2) / 10 for s in samples])
edges = [(0, 0.5), (0.5, 1), (1, 1.5), (1.5, 2), (2, 3), (3, 5), (5, 99)]
rows = []
print("\nseparation at arrival -> n, completion, interception")
for lo, hi in edges:
    m = (sep >= lo) & (sep < hi)
    rows.append({"from": lo, "to": hi, "n": int(m.sum()), "sep_median": round(float(np.median(sep[m])), 2), "completion": round(float((res[m] == "C").mean()), 3), "interception": round(float((res[m] == "IN").mean()), 4)})
    print(f"  {lo}-{hi}: {rows[-1]}")
# 공이 떠 있는 동안 가장 가까운 수비수가 도착점까지 좁힌 거리
d0 = np.array([min(np.hypot(*(np.array(d["path"][1]) - np.array(s["aim"]))) for d in s["defs"]) for s in samples])
d1 = np.array([min(np.hypot(*(np.array(d["path"][-1]) - np.array(s["aim"]))) for d in s["defs"]) for s in samples])
close = []
print("\nair time -> n, nearest defender to the landing point at throw (median), at arrival (median)")
for lo, hi in [(0.3, 0.6), (0.6, 0.9), (0.9, 1.2), (1.2, 1.6), (1.6, 2.2), (2.2, 4.6)]:
    m = (air >= lo) & (air < hi)
    close.append({"air_from": lo, "air_to": hi, "n": int(m.sum()), "at_throw_p50": round(float(np.median(d0[m])), 2), "at_arrival_p50": round(float(np.median(d1[m])), 2)})
    print(f"  {lo}-{hi}s: {close[-1]}")
out = {"note": "2018 시즌 패스에서 잰 값. 단위는 초, 야드. 타깃은 공 도착 순간 공에서 가장 가까운 공격 선수로 정했다. 거리는 타깃(또는 도착점)과 가장 가까운 수비수 사이.",
       "n_passes": len(samples), "overall": {"completion": round(float((res == "C").mean()), 3), "interception": round(float((res == "IN").mean()), 4)},
       "result_by_separation_at_arrival": rows, "closing_during_flight": close}
json.dump(out, open("params/ball_reaction_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(samples, open("data/derived/ball_reaction_samples.json", "w"))
