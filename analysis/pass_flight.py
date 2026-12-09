"""공의 비행과 타깃의 열림 정도를 잰다.

출처: data/bdb2021 (2018 시즌 패스 플레이. QB, 리시버, 커버리지 수비수와 공의 궤적. 라인맨은 없다).
타깃은 공이 도착한 순간 공에서 가장 가까운 공격 선수(4야드 이내)로 정한다. 데이터에 타깃 표시가 없기 때문이다.
출력: params/pass_flight_stats.json, data/derived/pass_targets.json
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
flights, targets = [], []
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
        if not (8 <= f1 - f0 <= 80 and 2 <= f2 - f1 <= 45): continue
        off_side = "home" if home.get(G) == poss else "away"
        at = {}
        for f in (f0, f1, f2):
            m = frs == f
            at[f] = {int(i): (np.array([a, c]), tt, pp) for i, a, c, tt, pp in zip(ids[m], xs[m], ys[m], tm[m], ps[m])}
        if -1 not in at[f1] or -1 not in at[f2] or -1 not in at[f0]: continue
        los = at[f0][-1][0][0]
        qb = [v[0] for i, v in at[f1].items() if v[2] == "QB" and v[1] == off_side]
        if len(qb) != 1: continue
        ball2 = at[f2][-1][0]
        d = float(np.hypot(*(ball2 - qb[0])))
        if not 1 < d < 70: continue
        recs = [i for i, v in at[f1].items() if v[1] == off_side and v[2] in OFF and i in at[f2]]
        defs = [i for i, v in at[f1].items() if v[1] not in (off_side, "football") and i in at[f2]]
        if not recs or not defs: continue
        db = [np.hypot(*(at[f2][i][0] - ball2)) for i in recs]
        if min(db) > 4: continue
        tgt = recs[int(np.argmin(db))]
        flights.append((d, (f2 - f1) / 10, float(at[f2][tgt][0][0] - los), res))
        for i in recs:
            r1, r2 = at[f1][i][0], at[f2][i][0]
            targets.append({"g": G, "p": Pl, "target": i == tgt, "res": res, "t": (f1 - f0) / 10,
                "sep_throw": round(float(min(np.hypot(*(r1 - at[f1][j][0])) for j in defs)), 2),
                "sep_arrive": round(float(min(np.hypot(*(r2 - at[f2][j][0])) for j in defs)), 2),
                "depth": round(float(r1[0] - los), 2), "dist": round(float(np.hypot(*(r1 - qb[0]))), 2)})
    print(f"week {week}: {len(flights)} passes")

q5 = lambda v: [round(float(a), 2) for a in np.percentile(v, [10, 25, 50, 75, 90])]
out = {"note": "2018 시즌 패스 플레이에서 잰 값. 단위는 초, 야드. 분위수는 10/25/50/75/90%. 타깃은 공 도착 순간 공에서 가장 가까운 공격 선수로 정했다."}
fl = np.array([(d, T) for d, T, _, _ in flights])
# 체공 시간 = a + b*거리 + c*거리^2 (긴 패스는 높이 던져서 야드당 시간이 늘어난다)
A = np.c_[np.ones(len(fl)), fl[:, 0], fl[:, 0] ** 2]
coef = np.linalg.lstsq(A, fl[:, 1], rcond=None)[0]
resid = fl[:, 1] - A @ coef
bins = [(1, 5), (5, 10), (10, 15), (15, 20), (20, 30), (30, 40), (40, 50), (50, 70)]
sel = lambda lo, hi: (fl[:, 0] >= lo) & (fl[:, 0] < hi)
out["ball_flight"] = {"n": len(fl), "distance_qb_to_arrival": q5(fl[:, 0]),
    "air_time_fit": {"a_s": round(float(coef[0]), 3), "b_s_per_yd": round(float(coef[1]), 4), "c_s_per_yd2": round(float(coef[2]), 6), "resid_sd_s": round(float(resid.std()), 3)},
    "by_distance": [{"from": lo, "to": hi, "n": int(sel(lo, hi).sum()), "air_time_p50": round(float(np.median(fl[sel(lo, hi), 1])), 2),
                     "avg_speed_p50": round(float(np.median(fl[sel(lo, hi), 0] / fl[sel(lo, hi), 1])), 1)} for lo, hi in bins if sel(lo, hi).sum() >= 20]}
print("ball flight:", json.dumps(out["ball_flight"], ensure_ascii=False))
T = targets
tg = [r for r in T if r["target"]]
sep_t = np.array([r["sep_throw"] for r in tg]); arr_t = np.array([r["sep_arrive"] for r in tg]); comp = np.array([r["res"] == "C" for r in tg])
sep_o = np.array([r["sep_throw"] for r in T if not r["target"]])
edges = [(0, 1), (1, 2), (2, 3), (3, 5), (5, 99)]
rate = lambda v: [{"from": lo, "to": hi, "n": int(((v >= lo) & (v < hi)).sum()), "completion": round(float(comp[(v >= lo) & (v < hi)].mean()), 3)} for lo, hi in edges]
by_play = {}
for r in T: by_play.setdefault((r["g"], r["p"]), []).append(r)
rank = np.array([sorted(rs, key=lambda r: -r["sep_throw"]).index(next(r for r in rs if r["target"])) for rs in by_play.values() if len(rs) >= 4])
out["target_openness"] = {"n_passes": len(tg), "completion_rate": round(float(comp.mean()), 3),
    "time_to_throw": q5([r["t"] for r in tg]), "target_depth_at_throw": q5([r["depth"] for r in tg]),
    "target_sep_at_throw": q5(sep_t), "non_target_sep_at_throw": q5(sep_o), "target_sep_at_arrival": q5(arr_t),
    "completion_by_sep_at_throw": rate(sep_t), "completion_by_sep_at_arrival": rate(arr_t),
    "target_rank_among_receivers_by_sep": {"n_plays": len(rank), "share_rank_1_to_4": [round(float(np.mean(rank == k)), 3) for k in range(4)]}}
print("target openness:", json.dumps(out["target_openness"], ensure_ascii=False))
json.dump(out, open("params/pass_flight_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(T, open("data/derived/pass_targets.json", "w"))
