"""패스 러시와 패스 프로텍션을 잰다.

출처: data/bdb2023 (2021 시즌 1~8주 패스 플레이, 22명 궤적, PFF의 블록 상대와 압박 기록).
대상: 일반 드롭백(TRADITIONAL), 스냅부터 패스(또는 색)까지.
출력: params/pass_rush_stats.json (요약), data/derived/rush_samples.json (시뮬레이터 보정용 표본)
좌표: depth는 스크리미지 라인 기준 공격 방향(야드), lat은 스냅 때 공 기준 좌우.
"""
import json, os
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2023"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): (d, r) for g, p, d, r in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "dropBackType", "passResult"]))}
pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=opts)
cols = ["gameId", "playId", "nflId", "pff_role", "pff_positionLinedUp", "pff_hit", "pff_hurry", "pff_sack", "pff_beatenByDefender", "pff_nflIdBlockedPlayer", "pff_blockType"]
S = {(g, p, n): dict(role=r, pos=pos, hit=h, hurry=hu, sack=sk, beaten=bt, blocks=bl, btype=ty) for g, p, n, r, pos, h, hu, sk, bt, bl, ty in zip(*(pff[k].to_pylist() for k in cols))}
EDGE = {"LE", "RE", "LEO", "REO", "LOLB", "ROLB"}
INTERIOR = {"DLT", "DRT", "NT", "NLT", "NRT"}
cls = lambda pos: "edge" if pos in EDGE else "interior" if pos in INTERIOR else "other"

rows, samples, play_rows = [], [], []
geo = []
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
        dtype, res = P.get((G, Pl), (None, None))
        if dtype != "TRADITIONAL": continue
        frs, evs, ids, xs, ys = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e]
        snap = frs[evs == "ball_snap"]
        end = frs[np.isin(evs, ["pass_forward", "qb_sack", "qb_strip_sack"])]
        if len(snap) == 0 or len(end) == 0: continue
        f0, f1 = int(snap[0]), int(end.min())
        sacked = bool(np.isin(evs[frs == f1], ["qb_sack", "qb_strip_sack"]).any())
        if not 10 <= f1 - f0 <= 80: continue
        b0 = (ids == -1) & (frs == f0)
        if b0.sum() != 1: continue
        bx, by = xs[b0][0], ys[b0][0]
        n = f1 - f0 + 1
        tr = {}
        for i in np.unique(ids):
            if i < 0: continue
            m = (ids == i) & (frs >= f0) & (frs <= f1)
            if m.sum() == n: tr[int(i)] = np.c_[xs[m] - bx, ys[m] - by]
        info = {i: S.get((G, Pl, i)) for i in tr}
        qb = [i for i in tr if info[i] and info[i]["role"] == "Pass"]
        if len(qb) != 1: continue
        Q = tr[qb[0]]
        rushers = [i for i in tr if info[i] and info[i]["role"] == "Pass Rush"]
        blockers = [i for i in tr if info[i] and info[i]["role"] == "Pass Block"]
        if not rushers: continue
        blocked_by = {}
        for bl in blockers:
            tgt = info[bl]["blocks"]
            if tgt is not None and int(tgt) in tr: blocked_by.setdefault(int(tgt), []).append(bl)
        dmin = np.full(n, 99.0)
        for r in rushers:
            d = np.hypot(*(tr[r] - Q).T)
            dmin = np.minimum(dmin, d)
            c = cls(info[r]["pos"])
            rows.append(dict(cls=c, blocked=len(blocked_by.get(r, [])), d=d, start=tr[r][0], hit=info[r]["hit"] or 0, hurry=info[r]["hurry"] or 0, sack=info[r]["sack"] or 0))
            for bl in blocked_by.get(r, [])[:1]:
                for k in (5, 10, 15, 20, 25):
                    if k < n:
                        R, B, q = tr[r][k], tr[bl][k], Q[k]
                        u = q - R; L = np.hypot(*u)
                        if L > 0.5:
                            u = u / L; w = B - R
                            geo.append((k / 10, float(w @ u), float(abs(w[0] * u[1] - w[1] * u[0])), float(L), c))
        under = np.flatnonzero(dmin < 2.0)
        play_rows.append(dict(T=(n - 1) / 10, sacked=sacked, tp=(under[0] / 10 if len(under) else None), dmin_end=float(dmin[-1]), nr=len(rushers), nb=len(blockers),
                              beaten=sum((info[b_]["beaten"] or 0) for b_ in blockers)))
        if len(samples) < 2500 and (G * 31 + Pl) % 3 == 0:
            samples.append({"qb": np.round(Q, 2).tolist(), "sacked": sacked,
                "rushers": [{"cls": cls(info[r]["pos"]), "pos": np.round(tr[r], 2).tolist(), "blockers": [blockers.index(b_) for b_ in blocked_by.get(r, [])]} for r in rushers],
                "blockers": [{"pos": np.round(tr[b_], 2).tolist(), "lined": info[b_]["pos"]} for b_ in blockers]})
    print(f"week {week}: {len(play_rows)} plays, {len(rows)} rusher rows")

r3 = lambda v: round(float(v), 3)
out = {"note": "2021 시즌 1~8주 일반 드롭백. 단위는 초, 야드. 거리는 러셔와 QB 사이."}
# 러셔의 QB까지 거리: 시간별 중앙값 (그 시각까지 플레이가 이어진 경우만)
curves = {}
for name, sel in [("edge_blocked", lambda r: r["cls"] == "edge" and r["blocked"] > 0), ("interior_blocked", lambda r: r["cls"] == "interior" and r["blocked"] > 0),
                  ("interior_double", lambda r: r["cls"] == "interior" and r["blocked"] >= 2), ("unblocked", lambda r: r["blocked"] == 0)]:
    rs = [r for r in rows if sel(r)]
    c = []
    for k in range(0, 41, 5):
        v = [r["d"][k] for r in rs if len(r["d"]) > k]
        if len(v) >= 100: c.append({"t": k / 10, "n": len(v), "p25": r3(np.percentile(v, 25)), "p50": r3(np.median(v)), "p75": r3(np.percentile(v, 75))})
    curves[name] = {"n": len(rs), "start_depth_p50": r3(np.median([r["start"][0] for r in rs])), "start_lat_abs_p50": r3(np.median([abs(r["start"][1]) for r in rs])),
                    "hurry_rate": r3(np.mean([r["hurry"] for r in rs])), "hit_rate": r3(np.mean([r["hit"] for r in rs])), "sack_rate": r3(np.mean([r["sack"] for r in rs])), "dist_to_qb": c}
    print(name, curves[name]["n"], [(x["t"], x["p50"]) for x in c])
out["rusher_distance_to_qb"] = curves
# 압박까지 시간: 가장 가까운 러셔가 2야드 안으로 들어온 첫 시각. 그 전에 던지면 중도절단 (Kaplan-Meier)
T = np.array([r["T"] for r in play_rows]); tp = np.array([r["tp"] if r["tp"] is not None else np.inf for r in play_rows])
surv, s_ = [], 1.0
for k in range(5, 46):
    t_ = k / 10
    at_risk = ((np.minimum(T, tp) >= t_ - 1e-9)).sum()
    events = (np.abs(tp - t_) < 1e-9).sum()
    if at_risk > 0: s_ *= 1 - events / at_risk
    if k % 5 == 0: surv.append({"t": t_, "at_risk": int(at_risk), "no_pressure_yet": r3(s_)})
out["pressure"] = {"definition": "가장 가까운 러셔가 QB 2야드 안으로 들어온 첫 시각", "n_plays": len(play_rows), "survival": surv,
    "share_of_plays_with_pressure_before_throw": r3(np.mean(np.isfinite(tp))), "sack_rate": r3(np.mean([r["sacked"] for r in play_rows])),
    "nearest_rusher_at_throw": [r3(a) for a in np.percentile([r["dmin_end"] for r in play_rows if not r["sacked"]], [10, 25, 50, 75, 90])],
    "rushers_per_play": {str(k): r3(np.mean([r["nr"] == k for r in play_rows])) for k in range(3, 8)},
    "blockers_per_play": {str(k): r3(np.mean([r["nb"] == k for r in play_rows])) for k in range(4, 9)},
    "blocker_beaten_per_play": r3(np.mean([r["beaten"] > 0 for r in play_rows]))}
print("pressure:", json.dumps(out["pressure"], ensure_ascii=False)[:900])
# 블로커의 위치: 러셔에서 QB로 가는 선 위에서 얼마나 앞(along), 옆으로 얼마나(lateral)
G_ = np.array([(a, b_, c_, d_) for a, b_, c_, d_, _ in geo])
out["blocker_geometry"] = [{"t": t_, "n": int((G_[:, 0] == t_).sum()), "along_from_rusher_p50": r3(np.median(G_[G_[:, 0] == t_, 1])), "lateral_p50": r3(np.median(G_[G_[:, 0] == t_, 2])),
                            "lateral_p90": r3(np.percentile(G_[G_[:, 0] == t_, 2], 90)), "rusher_to_qb_p50": r3(np.median(G_[G_[:, 0] == t_, 3]))} for t_ in (0.5, 1.0, 1.5, 2.0, 2.5)]
print("blocker geometry:", out["blocker_geometry"])
json.dump(out, open("params/pass_rush_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(samples, open("data/derived/rush_samples.json", "w"))
print("samples:", len(samples))
