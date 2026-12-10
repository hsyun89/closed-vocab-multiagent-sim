"""QB가 언제, 누구에게 던지는지 잰다.

출처: data/bdb2021 (2018 시즌 패스 플레이. QB, 리시버, 커버리지 수비수와 공의 궤적. 라인맨과 러셔는 없다).
대상: 일반 드롭백(TRADITIONAL), 스냅 뒤 1.0~4.5초에 던진 패스. 타깃은 공 도착 순간 공에서 가장 가까운 공격 선수(4야드 이내).
출력: data/derived/qb_decision_samples.json (플레이별 QB와 리시버 궤적, 던지는 순간의 수비수), 통계는 sim/src/qbread_fit.ts가 낸다.
좌표: x는 공격 방향(야드, 스크리미지 라인이 0), y는 좌우(스냅 때 공이 0).
"""
import json, os
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2021"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
games = pc.read_csv(f"{SRC}/games.csv", convert_options=opts)
home = dict(zip(games["gameId"].to_pylist(), games["homeTeamAbbr"].to_pylist()))
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): (pt, r, f) for g, p, pt, r, td, f in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "possessionTeam", "passResult", "typeDropback", "offenseFormation"])) if td == "TRADITIONAL"}
OFF = {"WR", "TE", "RB", "HB", "FB"}
samples = []
for week in range(1, 18):
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(
        null_values=["NA", ""], strings_can_be_null=True, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event", "team", "position", "route"]))
    g = t["gameId"].to_numpy(); p = t["playId"].to_numpy(); fr = t["frameId"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy())
    y = np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    ev = np.array(t["event"].to_pylist(), dtype=object)
    team = np.array(t["team"].to_pylist(), dtype=object); posn = np.array(t["position"].to_pylist(), dtype=object); route = np.array(t["route"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev, team, posn, route = (a[order] for a in (g, p, fr, nid, x, y, ev, team, posn, route))
    pk = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(pk)) + 1, len(pk)]
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        if (G, Pl) not in P: continue
        poss, res, form = P[(G, Pl)]
        if res not in ("C", "I", "IN"): continue
        frs, evs, ids, xs, ys, tm, ps, rt = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e], team[s:e], posn[s:e], route[s:e]
        snap = frs[evs == "ball_snap"]; pas = frs[evs == "pass_forward"]; arr = frs[evs == "pass_arrived"]
        if len(snap) == 0 or len(pas) == 0 or len(arr) == 0: continue
        f0, f1, f2 = int(snap[0]), int(pas[0]), int(arr[0])
        if not (10 <= f1 - f0 <= 45 and 3 <= f2 - f1 <= 45): continue
        off_side = "home" if home.get(G) == poss else "away"
        fend = min(int(frs.max()), f1 + 30)
        n = fend - f0 + 1
        tr = {}
        for i in np.unique(ids):
            m = (ids == i) & (frs >= f0) & (frs <= fend)
            if m.sum() == n: tr[int(i)] = (np.c_[xs[m], ys[m]], tm[m][0], ps[m][0], rt[m][0])
        if -1 not in tr or f2 > fend: continue
        ball0 = tr[-1][0][0]
        qbs = [i for i, v in tr.items() if v[2] == "QB" and v[1] == off_side]
        recs = [i for i, v in tr.items() if v[1] == off_side and v[2] in OFF]
        defs = [i for i, v in tr.items() if v[1] not in (off_side, "football") and i >= 0]
        if len(qbs) != 1 or len(recs) < 3 or len(defs) < 4: continue
        aim = tr[-1][0][f2 - f0]
        db = [np.hypot(*(tr[i][0][f2 - f0] - aim)) for i in recs]
        if min(db) > 4: continue
        tgt = recs[int(np.argmin(db))]
        k = f1 - f0
        norm = lambda a: np.round(a - ball0, 2).tolist()
        samples.append({"res": res, "formation": form, "throw": k, "arrive": f2 - f0, "qb": norm(tr[qbs[0]][0][:k + 1]),
            "recs": [{"target": i == tgt, "pos": tr[i][2], "route": tr[i][3], "path": norm(tr[i][0])} for i in recs],
            "defs": [{"pos": tr[i][2], "path": norm(tr[i][0][k - 1:k + 1])} for i in defs]})
    print(f"week {week}: {len(samples)} passes")
os.makedirs("data/derived", exist_ok=True)
json.dump(samples, open("data/derived/qb_decision_samples.json", "w"))
tt = np.array([s["throw"] / 10 for s in samples])
print("time to throw p10/25/50/75/90:", np.percentile(tt, [10, 25, 50, 75, 90]))
