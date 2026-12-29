"""2018 시즌의 드롭백을 22명 검사(sim/src/pass_check.ts)의 꼴로 뽑는다 (연구 그래프의 N41의 판정 자료).

data/bdb2021에는 공격 라인 다섯과 수비 라인(DE, DT, NT)의 궤적이 없다. 그래서
  1. 있는 수비수 가운데 커버리지는 11 − numberOfPassRushers명이다. 누가 커버리지인지는 pass_labels.py가 배운 법의 확률이 높은 순서로 정한다.
     있는 수비수가 그보다 적으면 (라인이 물러난 플레이) 뺀다.
  2. 빠진 라인은 2021 시즌의 맞추는 절반에서 고른 다른 플레이(기증)의 스냅 자리로 채운다. 빠진 수비 라인의 수가 같은 것 가운데 QB의 깊이와 있는 러셔의 좌우 자리가 가장 가까운 것.
     채운 선수는 궤적이 없으므로 (제자리로 적는다) 이 자료로는 압박(T8), 색(T2), 블록과 러시의 자리(T10의 둘)를 실제와 견줄 수 없다.
커버리지의 종류도 pass_labels.py의 법으로 붙인다 (2021 시즌의 맞추는 절반에서 배움).
  python3 -I analysis/pass_2018.py fill    라인을 채우는 법의 확인용: 2021 시즌의 맞추는 절반에서 라인을 지우고 채움 → data/derived/pass_dropbacks_2021_filled.json
  python3 -I analysis/pass_2018.py write   2018 시즌 → data/derived/pass_dropbacks_2018_fit.json, pass_dropbacks_2018_held.json (경기 번호의 차례로 짝수 번째가 맞추는 절반, pass_result_fit.py와 같음)
출력은 저장소에 넣지 않는다.
"""
import collections, importlib.util, json, re, sys
import numpy as np

spec = importlib.util.spec_from_file_location("pass_labels", "analysis/pass_labels.py")
L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)
FRONT = {"DE", "DT", "NT", "DL"}
lat = lambda ps: sorted(p["path"][0][1] for p in ps)


def donors_of(plays):
    """기증 플레이: 공격 라인 다섯과, 모두 러시하는 수비 라인의 스냅 자리."""
    out = []
    for d in plays:
        ol = [p for p in d["offense"] if p["pos"] in L.OL]; dl = [p for p in d["defense"] if p["pos"] in FRONT]
        if len(ol) != 5 or any(p["role"] != "Pass Rush" for p in dl): continue
        out.append({"g": d["g"], "qb": d["qb"]["path"][0][0], "ol": ol, "dl": dl, "rush": lat([p for p in d["defense"] if p["role"] == "Pass Rush" and p["pos"] not in FRONT])})
    return out


def fill(d, donors):
    """d에 라인을 채운다. d의 defense에는 라인이 아닌 수비수만, offense에는 라인이 아닌 공격수만 있어야 한다."""
    need, rush = 11 - len(d["defense"]), lat([p for p in d["defense"] if p["role"] == "Pass Rush"])
    pool = [q for q in donors if q["g"] != d["g"] and len(q["dl"]) == need and len(q["rush"]) == len(rush)]
    if not pool: return False
    q0 = d["qb"]["path"][0][0]
    best = min(pool, key=lambda q: abs(q["qb"] - q0) + (np.mean(np.abs(np.array(q["rush"]) - np.array(rush))) if rush else 0))
    n = len(d["qb"]["path"])
    still = lambda p, i, role: {"id": -100 - i, "pos": p["pos"], "lined": "", "role": role, "path": [p["path"][0]] * n}
    d["offense"] += [still(p, i, "Pass Block") for i, p in enumerate(best["ol"])]
    d["defense"] += [still(p, 10 + i, "Pass Rush") for i, p in enumerate(best["dl"])]
    return True


def one_week(week):
    import pyarrow.csv as pc
    SRC, WIDTH = "data/bdb2021", 160 / 3
    OPTS = dict(null_values=["NA", ""], strings_can_be_null=True)
    ply = pc.read_csv(f"{SRC}/plays.csv", convert_options=pc.ConvertOptions(**OPTS)); gm = pc.read_csv(f"{SRC}/games.csv", convert_options=pc.ConvertOptions(**OPTS))
    home = dict(zip(gm["gameId"].to_pylist(), gm["homeTeamAbbr"].to_pylist()))
    cols = ["gameId", "playId", "possessionTeam", "passResult", "typeDropback", "playDescription", "penaltyCodes", "offensePlayResult", "numberOfPassRushers"]
    P = {(r[0], r[1]): r[2:] for r in zip(*(ply[c].to_pylist() for c in cols)) if r[4] == "TRADITIONAL" and r[3] in ("C", "I", "IN", "S") and r[6] is None and r[8]}
    NAME = re.compile(r"(?: to |intended for )([A-Z][a-zA-Z]*)\.\s?([A-Z][\w'\-]+)")
    out, skip = [], collections.Counter()
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(**OPTS, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event", "team", "position", "displayName"]))
    g, p, fr = (t[c].to_numpy() for c in ("gameId", "playId", "frameId"))
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x, y = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy()), np.where(left, WIDTH - t["y"].to_numpy(), t["y"].to_numpy())
    obj = [np.array(t[c].to_pylist(), dtype=object) for c in ("event", "team", "position", "displayName")]
    o = np.lexsort((fr, nid, p, g)); g, p, fr, nid, x, y, ev, tm, posn, name = (a[o] for a in (g, p, fr, nid, x, y, *obj))
    k = g * 100000 + p; b = np.r_[0, np.flatnonzero(np.diff(k)) + 1, len(k)]
    MAP = {"HB": "RB", "S": "FS", "DB": "CB", "LB": "ILB"}
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        if (G, Pl) not in P: continue
        poss, res, _, desc, _, yards, nr = P[(G, Pl)]
        F, E, I, X, Y, T, S, N = (a[s:e] for a in (fr, ev, nid, x, y, tm, posn, name))
        first = lambda names, lo=0: min((int(v) for v in F[np.isin(E, names) & (F > lo)]), default=None)
        f0 = first(["ball_snap"]); f1 = first(["pass_forward", "qb_sack", "qb_strip_sack"], f0 or 0)
        if f0 is None or f1 is None: skip["이벤트 없음"] += 1; continue
        if not 10 <= f1 - f0 <= 80: skip["1초보다 빠르거나 8초보다 늦음"] += 1; continue
        fa, f2 = first(["pass_arrived", "pass_outcome_caught", "pass_outcome_incomplete", "pass_outcome_interception", "pass_outcome_touchdown"], f1), int(F.max())
        tr = {}
        for i in np.unique(I):
            m = (I == i) & (F >= f0) & (F <= f2)
            if m.sum() == f2 - f0 + 1 and not np.isnan(X[m]).any(): tr[int(i)] = np.c_[X[m], Y[m]]
        seen = {int(i) for i in np.unique(I) if i >= 0}
        if -1 not in tr or seen - set(tr): skip["궤적이 끊김"] += 1; continue
        info = {i: (T[I == i][0], MAP.get(S[I == i][0], S[I == i][0]), N[I == i][0]) for i in seen}
        me = "home" if home[G] == poss else "away"
        qb = [i for i in seen if info[i][0] == me and info[i][1] == "QB"]; O = [i for i in seen if info[i][0] == me and i not in qb]; De = [i for i in seen if info[i][0] != me and info[i][1] not in FRONT]
        if len(qb) != 1 or len(O) != 5 or any(info[i][1] not in ("WR", "TE", "RB", "FB") for i in O): skip["공격이 QB와 다섯이 아님"] += 1; continue
        z = tr[-1][0]; norm = lambda a: np.round((a - z) * [1, -1], 2).tolist()  # x는 이미 공격 방향, y는 왼쪽이 +이므로 뒤집어 오른쪽을 +로
        man = lambda i: {"id": i, "pos": info[i][1], "lined": "", "role": "", "path": norm(tr[i])}
        d = {"g": G, "p": Pl, "res": res, "yards": yards or 0, "pa": 0, "to_goal": round(float(110 - z[0]), 2), "left": round(float(z[1] - WIDTH), 2), "right": round(float(z[1]), 2), "throw": f1 - f0,
             "arrive": None if fa is None or res == "S" else fa - f0, "qb": man(qb[0]), "offense": [man(i) for i in O], "defense": [man(i) for i in De], "nr": int(nr)}
        d["qb"]["role"] = "Pass"
        if np.abs(np.array(d["qb"]["path"])[: f1 - f0 + 1, 1]).max() > 6: skip["QB가 포켓을 벗어남"] += 1; continue
        m = NAME.search(desc or ""); hit = [i for i in O if m and info[i][2][0] == m[1][0] and m[2].lower() in info[i][2].lower()]
        d["target"] = hit[0] if len(hit) == 1 else None
        d["air"] = round(float(tr[hit[0]][d["arrive"], 0] - z[0]), 2) if d["target"] and d["arrive"] is not None else None
        # 잡은 선수가 플레이가 끝난 이벤트 때 있던 자리 (N43. 엔진의 야드와 같은 셈: 몸의 자리, 골라인까지)
        fe = first(["tackle", "out_of_bounds", "touchdown", "fumble"], fa) if fa is not None else None
        d["gain"] = min(d["to_goal"], round(float(tr[d["target"]][fe - f0, 0] - z[0]), 2)) if res == "C" and d["target"] and fe is not None else None
        out.append(d)
    return out, skip, len(P)


if __name__ == "__main__":
    D = json.load(open("data/derived/pass_dropbacks.json")); gs = sorted({d["g"] for d in D}); fit = [d for d in D if gs.index(d["g"]) % 2 == 0]
    donors = donors_of(fit)
    if "fill" in sys.argv:
        out, lost = [], collections.Counter()
        for d in fit:
            if sum(p["pos"] in L.OL for p in d["offense"]) != 5: lost["라인이 다섯이 아님"] += 1; continue
            if any(p["pos"] in FRONT and p["role"] != "Pass Rush" for p in d["defense"]): lost["라인이 물러남"] += 1; continue
            e = json.loads(json.dumps(d)); e["offense"] = [p for p in e["offense"] if p["pos"] not in L.OL]; e["defense"] = [p for p in e["defense"] if p["pos"] not in FRONT]
            if fill(e, donors): out.append(e)
            else: lost["기증 없음"] += 1
        json.dump(out, open("data/derived/pass_dropbacks_2021_filled.json", "w")); print("2021 맞추는 절반:", len(fit), "채움", len(out), dict(lost))
    if "write" in sys.argv:
        from multiprocessing import Pool
        with Pool(3) as pool: parts = pool.map(one_week, range(1, 18), chunksize=1)
        rows, skip = [d for o, *_ in parts for d in o], sum((s for _, s, _ in parts), collections.Counter())
        print("2018 시즌: 일반 드롭백", parts[0][2], "뽑은 것", len(rows), dict(skip))
        keep, lost, rs = [], collections.Counter(), []
        roles, coverage, prob = L.learn(fit, True)
        for d in rows:
            nc, K = 11 - d["nr"], min(20, d["throw"])
            if len(d["defense"]) < nc or len(d["defense"]) > 11 or nc < 4: lost["커버리지의 수가 맞지 않음"] += 1; continue
            pr = prob(d); order = sorted(range(len(d["defense"])), key=lambda i: -pr[i]); cov = {d["defense"][i]["id"] for i in order[:nc]}
            for p in d["defense"]: p["role"] = "Coverage" if p["id"] in cov else "Pass Rush"
            routes, _ = roles(d); ids = {p["id"] for p in routes}
            for p in d["offense"]: p["role"] = "Pass Route" if p["id"] in ids else "Pass Block"
            keep.append(d); rs.append((routes, [p for p in d["defense"] if p["role"] == "Coverage"]))
        pr = coverage(keep, rs); k = L.decide(pr, [len(c) for _, c in rs]); final = []
        for d, k_, q in zip(keep, k, pr):
            d["type"], d["cov"] = L.CLASSES[k_].split(" ") if k_ else ("Other", "Other"); d["p_cov"] = round(float(q.max()), 3)
            if k_ and not fill(d, donors): lost["기증 없음"] += 1; d["type"], d["cov"] = "Other", "Other"
            final.append(d)
        G = {g: i % 2 for i, g in enumerate(sorted({r["g"] for r in json.load(open("data/derived/pass_results.json"))}))}
        for h, name in ((0, "fit"), (1, "held")):
            v = [d for d in final if G.get(d["g"]) == h and d["type"] != "Other"]
            json.dump(v, open(f"data/derived/pass_dropbacks_2018_{name}.json", "w"))
            print(name, "경기", len({d["g"] for d in v}), "드롭백", len(v), dict(collections.Counter(d["res"] for d in v)), dict(collections.Counter(f"{d['type']} {d['cov']}" for d in v)))
        print(dict(lost))
