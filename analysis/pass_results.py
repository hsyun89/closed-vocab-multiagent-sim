"""던진 패스 모두의 결과를 도착 때의 거리와 던진 거리로 잰다 (연구 그래프의 N40).

ball_reaction.py의 표는 pass_arrived 이벤트가 있고 공에서 4야드 안에 공격 선수가 있던 패스만 세어, 빗나간 패스가 빠졌다.
여기서는 일반 드롭백에서 던진 패스(C, I, IN)를 모두 넣는다.
  타깃: plays.csv의 설명문에 적힌 이름("to C.Ridley", "intended for C.Ridley")을 그 플레이의 선수와 맞춘다. 못 맞추면 도착한 순간 공에서 가장 가까운 공격 선수. 둘 다 안 되면 타깃 없음(버린 공)으로 따로 센다.
  도착: pass_arrived, 없으면 던진 뒤 처음 나오는 결과의 이벤트.
출처: data/bdb2021 (2018 시즌. 라인맨과 러셔는 없다). 출력: data/derived/pass_results.json (저장소에 넣지 않는다).
좌표: x는 공격 방향(야드, 스냅 때 공이 0), y는 좌우(공격이 볼 때 오른쪽이 +).
"""
import collections, json, re, sys
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2021"
OPTS = dict(null_values=["NA", ""], strings_can_be_null=True)
games = pc.read_csv(f"{SRC}/games.csv", convert_options=pc.ConvertOptions(**OPTS))
home = dict(zip(games["gameId"].to_pylist(), games["homeTeamAbbr"].to_pylist()))
cols = ["gameId", "playId", "possessionTeam", "passResult", "typeDropback", "playDescription", "penaltyCodes", "offensePlayResult"]
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=pc.ConvertOptions(**OPTS))
P = {(r[0], r[1]): r[2:] for r in zip(*(plays[c].to_pylist() for c in cols)) if r[4] == "TRADITIONAL" and r[3] in ("C", "I", "IN") and r[6] is None}
OFF = {"WR", "TE", "RB", "HB", "FB"}
NAME = re.compile(r"(?: to |intended for )([A-Z][a-zA-Z]*)\.\s?([A-Z][\w'\-]+(?: [IVJS][\w.]*)?)")
END = ["pass_outcome_caught", "pass_outcome_incomplete", "pass_outcome_interception", "pass_outcome_touchdown", "pass_tipped"]


def one_week(week):
    out, skip = [], collections.Counter()
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(**OPTS, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event", "team", "position", "displayName"]))
    g, p, fr = (t[c].to_numpy() for c in ("gameId", "playId", "frameId"))
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x, y = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy()), np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    obj = [np.array(t[c].to_pylist(), dtype=object) for c in ("event", "team", "position", "displayName")]
    o = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev, team, posn, name = (a[o] for a in (g, p, fr, nid, x, y, *obj))
    k = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(k)) + 1, len(k)]
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        if (G, Pl) not in P: continue
        poss, res, _, desc, _, yards = P[(G, Pl)]
        F, E, I, X, Y, T, S, N = (a[s:e] for a in (fr, ev, nid, x, y, team, posn, name))
        at = lambda names: min((int(f) for f in F[np.isin(E, names)]), default=None)
        f0, f1 = at(["ball_snap"]), at(["pass_forward"])
        if f0 is None or f1 is None: skip["스냅이나 던짐의 이벤트 없음"] += 1; continue
        later = F > f1
        arr = min((int(f) for f in F[later & (E == "pass_arrived")]), default=None)
        f2 = arr if arr is not None else min((int(f) for f in F[later & np.isin(E, END)]), default=None)
        if f2 is None: skip["도착의 이벤트 없음"] += 1; continue
        if not (10 <= f1 - f0 <= 80 and f2 - f1 <= 45): skip["시각이 맞지 않음"] += 1; continue
        here = {}
        for f in (f0, f1, f2):
            m = F == f
            here[f] = {int(i): (float(a), float(c)) for i, a, c in zip(I[m], X[m], Y[m])}
        info = {int(i): (tm, ps, nm) for i, tm, ps, nm in zip(I, T, S, N)}
        side = "home" if home.get(G) == poss else "away"
        recs = [i for i, v in info.items() if i >= 0 and v[0] == side and v[1] in OFF and i in here[f1] and i in here[f2]]
        defs = [i for i, v in info.items() if i >= 0 and v[0] not in (side, "football") and i in here[f1] and i in here[f2]]
        qb = [i for i, v in info.items() if v[1] == "QB" and v[0] == side and i in here[f1]]
        if -1 not in here[f0] or -1 not in here[f2] or not recs or len(defs) < 4 or len(qb) != 1: skip["선수나 공이 없음"] += 1; continue
        ball, d = np.array(here[f2][-1]), lambda a, c: float(np.hypot(a[0] - c[0], a[1] - c[1]))
        m, tgt, how = NAME.search(desc or ""), None, "none"
        if m:
            hit = [i for i in recs if info[i][2] and info[i][2][0] == m[1][0] and m[2].split(" ")[0].lower() in info[i][2].lower()]
            if len(hit) == 1: tgt, how = hit[0], "name"
        if tgt is None and not (desc and "thrown away" in desc.lower()):
            near = min(recs, key=lambda i: d(here[f2][i], ball))
            if d(here[f2][near], ball) <= 4: tgt, how = near, "near"
        o0, q = here[f0][-1], here[f1][qb[0]]
        row = {"g": G, "p": Pl, "res": res, "how": how, "arrived": arr is not None, "throw": (f1 - f0) / 10, "air": (f2 - f1) / 10, "yards": yards, "named": bool(m)}
        if tgt is not None:
            r1, r2 = here[f1][tgt], here[f2][tgt]
            row |= {"sep_throw": round(min(d(here[f1][i], r1) for i in defs), 2), "sep": round(min(d(here[f2][i], r2) for i in defs), 2), "dist": round(d(q, r2), 2), "depth": round(r2[0] - o0[0], 2), "depth_throw": round(r1[0] - o0[0], 2),
                    "miss": round(d(ball, r2), 2), "out": bool(r2[1] <= 0 or r2[1] >= 160 / 3 or r2[0] >= 120), "side": round(min(r2[1], 160 / 3 - r2[1]), 2)}
        out.append(row)
    return out, skip


if __name__ == "__main__":
    from multiprocessing import Pool
    with Pool(3) as pool: parts = pool.map(one_week, range(1, 18), chunksize=1)
    rows, skip = [r for o, _ in parts for r in o], sum((s for _, s in parts), collections.Counter())
    json.dump(rows, open("data/derived/pass_results.json", "w"))
    print(len(P), len(rows), dict(skip)); print(collections.Counter((r["how"], r["res"]) for r in rows), collections.Counter((r["arrived"], r["res"]) for r in rows))
