"""표시가 없는 2017 시즌의 드롭백에 역할과 커버리지를 붙인다 (연구 그래프의 N40의 판정 자료).

2021 시즌(data/derived/pass_dropbacks.json)에는 PFF의 역할과 커버리지가 있다. 맞추는 절반의 경기에서 궤적만 보고 이 표시를 맞히는 법을 배우고, 남긴 절반의 표시로 얼마나 맞는지 잰 뒤, 2017 시즌에 붙인다.
엔진은 쓰지 않는다. 궤적은 스냅부터 min(2초, 던진 때)까지만 본다 (결과가 새어 들지 않게).
  python -I analysis/pass_labels.py          2021로 배우고 재기만
  python -I analysis/pass_labels.py cross    2021의 맞추는 절반에 붙인 표시 (data/derived/pass_dropbacks_2021_labels.json. PFF의 표시로 잰 값과 견준다)
  python -I analysis/pass_labels.py write    2017의 드롭백을 뽑아 data/derived/pass_dropbacks_2017.json (저장소에 넣지 않는다)
"""
import collections, glob, json, re, sys
import numpy as np

CLASSES = ["other", "Zone Cover-3", "Zone Cover-2", "Man Cover-1", "Man Cover-0", "Man 2-Man"]
OL = {"C", "G", "T"}
MIN_P = 0.6  # 이보다 확신이 낮으면 어휘 밖으로 둔다
at = lambda p, k: np.array(p["path"][k])


def role_x(p, qb, K):
    """선수 한 명의 특징: 그 순간의 깊이, 옆으로 간 거리, 뒤로 물러난 거리, QB에게 다가간 거리."""
    a, h, b = at(p, 0), at(p, K // 2), at(p, K)
    q0, q1 = np.array(qb["path"][0]), np.array(qb["path"][K])
    d0, d1 = np.hypot(*(a - q0)), np.hypot(*(b - q1))
    return [a[0], abs(a[1]) / 5, h[0], b[0], b[0] - a[0], abs(b[1] - a[1]), abs(b[1]) / 5, d0, d1, d1 - d0]


def play_x(d, off_route, cover, K):
    """플레이 하나의 특징: 깊은 수비수들의 자리, 대인인지(가장 가까운 짝과의 거리), 러셔의 수, 백과 QB의 가까움(플레이 액션)."""
    C = sorted((at(p, K) for p in cover), key=lambda v: -v[0])
    S = sorted((at(p, 0) for p in cover), key=lambda v: -v[0])
    pad = lambda v: (list(v) + [np.zeros(2)] * 4)[:4]
    n = len(cover)
    x = [n, n == 7, n == 6, n < 6]
    for v in pad(C): x += [v[0] / 5, abs(v[1]) / 5]
    for v in pad(S): x += [v[0] / 5, abs(v[1]) / 5]
    c = pad(C)
    x += [abs(c[0][1] - c[1][1]) / 5, max(v[1] for v in c[:3]) / 5 - min(v[1] for v in c[:3]) / 5, (c[0][0] - c[1][0]) / 5, (c[1][0] - c[2][0]) / 5, (c[2][0] - c[3][0]) / 5]
    R = [np.array(p["path"][: K + 1]) for p in off_route]
    D = [np.array(p["path"][: K + 1]) for p in cover]
    if R and D:
        rel = np.array([[np.hypot(*(a[-1] - b[-1])) for a in D] for b in R])
        # 짝을 지키는 정도: 리시버마다, 스냅 1초 뒤부터 가장 잘 따라붙은 수비수와의 평균 거리와 상대 속도
        h = K // 2
        fol = np.array([[np.hypot(*((a[h:] - b[h:]).T)).mean() for a in D] for b in R]).min(1)
        same = np.array([[np.hypot(*(((a[-1] - a[h]) - (b[-1] - b[h])))) for a in D] for b in R])
        x += [np.sort(rel.min(1)).mean(), np.median(rel.min(1)), rel.min(1).max(), fol.mean(), np.median(fol), same[np.arange(len(R)), rel.argmin(1)].mean(), np.median(same[np.arange(len(R)), rel.argmin(1)]), len(R)]
    else: x += [5] * 8
    q = np.array(d["qb"]["path"][: K + 1])
    backs = [np.array(p["path"][: K + 1]) for p in d["offense"] if p["pos"] in ("RB", "FB", "HB")]
    x += [min((np.hypot(*(b - q).T).min() for b in backs), default=8), q[0, 0], q[-1, 0], q[K // 2, 0], abs(q[-1, 1]), K / 20, d["to_goal"] < 20, d["to_goal"] < 10]
    vel = lambda p: at(p, K // 2) - at(p, 0)
    lb = [vel(p)[0] for p in cover if at(p, 0)[0] < 8]
    x += [np.mean(lb) if lb else 0]
    return x


def softmax_fit(X, y, k, l2=3e-3, steps=1500):
    mu, sd = X.mean(0), X.std(0) + 1e-6
    f = lambda A: (lambda Z: np.c_[np.ones(len(Z)), Z, Z ** 2])(np.clip((A - mu) / sd, -4, 4))
    Z, Y, W = f(X), np.eye(k)[y], np.zeros((f(X[:1]).shape[1], k))
    m, v = np.zeros_like(W), np.zeros_like(W)
    for t in range(1, steps + 1):
        P = np.exp(Z @ W - (Z @ W).max(1, keepdims=True)); P /= P.sum(1, keepdims=True)
        G = Z.T @ (P - Y) / len(Z) + l2 * W
        m, v = 0.9 * m + 0.1 * G, 0.999 * v + 0.001 * G * G
        W -= 0.02 * (m / (1 - 0.9 ** t)) / (np.sqrt(v / (1 - 0.999 ** t)) + 1e-8)
    def predict(A):
        Q = np.exp(f(A) @ W - (f(A) @ W).max(1, keepdims=True)); return Q / Q.sum(1, keepdims=True)
    return predict


def label_of(d):
    n = sum(p["role"] == "Coverage" for p in d["defense"])
    c = f"{d['type']} {d['cov']}"
    return CLASSES.index(c) if not d["pa"] and c in CLASSES and (d["type"] == "Man" or n == 7) else 0


def learn(train, with_prob=False):
    X, Y, XD, YD = [], [], [], []
    for d in train:
        K = min(20, d["throw"])
        for p in d["offense"]:
            if p["pos"] not in OL: X.append(role_x(p, d["qb"], K) + [p["pos"] in ("RB", "FB"), p["pos"] == "TE"]); Y.append(int(p["role"] == "Pass Route"))
        for p in d["defense"]: XD.append(role_x(p, d["qb"], K) + [p["pos"] in ("DE", "DT", "NT"), p["pos"] in ("CB", "FS", "SS", "DB")]); YD.append(int(p["role"] == "Coverage"))
    off, de = softmax_fit(np.array(X, float), np.array(Y), 2), softmax_fit(np.array(XD, float), np.array(YD), 2)
    def roles(d):
        K = min(20, d["throw"]); sk = [p for p in d["offense"] if p["pos"] not in OL]
        a = off(np.array([role_x(p, d["qb"], K) + [p["pos"] in ("RB", "FB"), p["pos"] == "TE"] for p in sk], float))[:, 1] > 0.5 if sk else []
        b = de(np.array([role_x(p, d["qb"], K) + [p["pos"] in ("DE", "DT", "NT"), p["pos"] in ("CB", "FS", "SS", "DB")] for p in d["defense"]], float))[:, 1] > 0.5
        return [p for p, r in zip(sk, a) if r], [p for p, r in zip(d["defense"], b) if r]
    XP = [play_x(d, *roles(d), min(20, d["throw"])) for d in train]
    cov = softmax_fit(np.array(XP, float), np.array([label_of(d) for d in train]), len(CLASSES))
    def coverage(ds, rs): return cov(np.array([play_x(d, r, c, min(20, d["throw"])) for d, (r, c) in zip(ds, rs)], float))
    def prob(d):  # 수비수마다 커버리지일 확률 (pass_2018.py가 쓴다)
        K = min(20, d["throw"])
        return de(np.array([role_x(p, d["qb"], K) + [p["pos"] in ("DE", "DT", "NT"), p["pos"] in ("CB", "FS", "SS", "DB")] for p in d["defense"]], float))[:, 1]
    return (roles, coverage, prob) if with_prob else (roles, coverage)


def decide(prob, n_cover):
    """가장 그럴듯한 종류. 확신이 MIN_P보다 낮거나 지역인데 커버리지가 7명이 아니면 어휘 밖(0)."""
    k = prob.argmax(1); k[prob.max(1) < MIN_P] = 0
    k[np.isin(k, (1, 2)) & (np.array(n_cover) != 7)] = 0
    return k


if __name__ == "__main__":
    D = json.load(open("data/derived/pass_dropbacks.json"))
    gs = sorted({d["g"] for d in D}); fit = {g for i, g in enumerate(gs) if i % 2 == 0}
    roles, coverage = learn([d for d in D if d["g"] in fit])
    te = [d for d in D if d["g"] not in fit]; rs = [roles(d) for d in te]
    ok = lambda want, side: np.mean([(p in r) == (p["role"] == want) for d, (a, b) in zip(te, rs) for r in [a if side == "offense" else b] for p in d[side] if p["pos"] not in OL])
    print(f"역할 (2021 남긴 절반의 표시): 루트/블록 {ok('Pass Route', 'offense'):.3f}, 커버리지/러시 {ok('Coverage', 'defense'):.3f}, 한 명도 틀리지 않은 플레이 {np.mean([all((p in a) == (p['role'] == 'Pass Route') for p in d['offense'] if p['pos'] not in OL) and all((p in b) == (p['role'] == 'Coverage') for p in d['defense']) for d, (a, b) in zip(te, rs)]):.3f}")
    y, k = np.array([label_of(d) for d in te]), decide(coverage(te, rs), [len(b) for _, b in rs])
    print("커버리지: 행은 실제, 열은 붙인 것", CLASSES)
    for i, c in enumerate(CLASSES): print(f"  {c:14s}", [int(((y == i) & (k == j)).sum()) for j in range(len(CLASSES))])
    m = k > 0; fam = np.array([0, 1, 1, 2, 2, 2])
    print(f"어휘에 든다고 붙인 것 {m.mean():.3f} (실제 {(y > 0).mean():.3f}). 그 가운데 종류가 맞은 것 {(y[m] == k[m]).mean():.3f}, 지역과 대인이 맞은 것 {(fam[y[m]] == fam[k[m]]).mean():.3f}, 어휘 밖인데 든 것 {(y[m] == 0).mean():.3f}")

    if "cross" in sys.argv:  # 표시를 붙이는 잘못이 엔진의 값을 얼마나 바꾸는지 보려고, 2021의 맞추는 절반을 다시 둘로 나눠 서로 배운 것으로 붙인다
        F = sorted(fit); out = []
        for half in (0, 1):
            r2, c2 = learn([d for d in D if d["g"] in fit and F.index(d["g"]) % 2 != half])
            ds = [d for d in D if d["g"] in fit and F.index(d["g"]) % 2 == half]; rr = [r2(d) for d in ds]; pr = c2(ds, rr)
            for d, (a, c), k_ in zip(ds, rr, decide(pr, [len(c) for _, c in rr])):
                e = json.loads(json.dumps(d)); ra, rc = {v["id"] for v in a}, {v["id"] for v in c}
                for v in e["offense"]: v["role"] = "Pass Route" if v["id"] in ra else "Pass Block"
                for v in e["defense"]: v["role"] = "Coverage" if v["id"] in rc else "Pass Rush"
                e["pa"], (e["type"], e["cov"]) = 0, CLASSES[k_].split(" ") if k_ else ("Other", "Other"); out.append(e)
        json.dump(out, open("data/derived/pass_dropbacks_2021_labels.json", "w")); print("2021의 맞추는 절반에 붙임:", len(out), "어휘에 든 것", sum(d["type"] != "Other" for d in out))

    if "write" in sys.argv:
        import pyarrow.csv as pc
        SRC, WIDTH = "data/bdb2019", 160 / 3
        OPTS = dict(null_values=["NA", ""], strings_can_be_null=True)
        POSMAP = {"OT": "T", "OG": "G", "HB": "RB", "S": "FS", "SAF": "FS", "DB": "CB", "LB": "ILB", "DL": "DT"}
        ply = pc.read_csv(f"{SRC}/players.csv", convert_options=pc.ConvertOptions(**OPTS))
        POS = dict(zip(ply["nflId"].to_pylist(), ply["PositionAbbr"].to_pylist()))
        pl = pc.read_csv(f"{SRC}/plays.csv", convert_options=pc.ConvertOptions(**OPTS))
        P = {(g, p): (res, yds, L, desc) for g, p, pen, st, res, yds, L, desc in zip(*(pl[k].to_pylist() for k in ["gameId", "playId", "isPenalty", "isSTPlay", "PassResult", "PlayResult", "PassLength", "playDescription"])) if not pen and not st and res in ("C", "I", "IN", "S")}
        NAME = re.compile(r"(?: to |intended for )([A-Z][a-zA-Z]*)\.\s?([A-Z][\w'\-]+)")
        out, skip = [], collections.Counter(total=len(P))
        for f in sorted(glob.glob(f"{SRC}/tracking_gameId_*.csv")):
            t = pc.read_csv(f, convert_options=pc.ConvertOptions(**OPTS, include_columns=["x", "y", "event", "nflId", "displayName", "team", "frame.id", "gameId", "playId"]))
            g, p, fr = (t[c].to_numpy() for c in ("gameId", "playId", "frame.id"))
            nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
            x, y = (t[c].to_numpy(zero_copy_only=False) for c in "xy")
            ev, tm, nm = (np.array(t[c].to_pylist(), dtype=object) for c in ("event", "team", "displayName"))
            o = np.lexsort((fr, nid, p)); g, p, fr, nid, x, y, ev, tm, nm = (a[o] for a in (g, p, fr, nid, x, y, ev, tm, nm))
            b = np.r_[0, np.flatnonzero(np.diff(p)) + 1, len(p)]
            for s, e in zip(b[:-1], b[1:]):
                q = P.get((int(g[s]), int(p[s])))
                if q is None: continue
                res, yds, L, desc = q
                F, E, I, X, Y, T, N = (a[s:e] for a in (fr, ev, nid, x, y, tm, nm))
                first = lambda names, lo=0: min((int(v) for v in F[np.isin(E, names) & (F >= lo)]), default=None)
                f0 = first(["ball_snap"]); f1 = first(["pass_forward", "qb_sack", "qb_strip_sack"], f0 or 0)
                if f0 is None or f1 is None: skip["이벤트 없음"] += 1; continue
                if not 10 <= f1 - f0 <= 80: skip["1초보다 빠르거나 8초보다 늦음"] += 1; continue
                fa = first(["pass_arrived", "pass_outcome_caught", "pass_outcome_incomplete", "pass_outcome_interception", "pass_outcome_touchdown"], f1 + 1)
                f2 = int(F.max())
                tr = {}
                for i in np.unique(I):
                    m = (I == i) & (F >= f0) & (F <= f2)
                    if m.sum() == f2 - f0 + 1 and not np.isnan(X[m]).any(): tr[int(i)] = np.c_[X[m], Y[m]]
                side = {i: T[I == i][0] for i in tr if i >= 0}
                if -1 not in tr or sorted(collections.Counter(side.values()).values()) != [11, 11]: skip["22명이 없음"] += 1; continue
                pos = {i: POSMAP.get(POS.get(i), POS.get(i)) for i in side}
                qb = min((i for i in side if pos[i] == "QB"), key=lambda i: np.hypot(*(tr[i][0] - tr[-1][0])), default=None)
                if qb is None: skip["QB 없음"] += 1; continue
                O, De = [i for i in side if side[i] == side[qb] and i != qb], [i for i in side if side[i] != side[qb]]
                if any(pos[i] not in ("C", "G", "T", "WR", "TE", "RB", "FB") for i in O) or sum(pos[i] in OL for i in O) < 5: skip["공격의 포지션이 다름"] += 1; continue
                sign = 1.0 if np.mean([tr[i][0, 0] for i in De]) > np.mean([tr[i][0, 0] for i in O]) else -1.0
                z = tr[-1][0]; norm = lambda a: np.round((a - z) * [sign, -sign], 2).tolist(); sides = sorted([(0 - z[1]) * -sign, (WIDTH - z[1]) * -sign])
                man = lambda i: {"id": i, "pos": pos[i], "lined": "", "role": "", "path": norm(tr[i])}
                qp = np.array(norm(tr[qb]))
                if abs(qp[: f1 - f0 + 1, 1]).max() > 6: skip["QB가 포켓을 벗어남"] += 1; continue
                m = NAME.search(desc or ""); hit = [i for i in O if m and N[I == i][0] and N[I == i][0][0] == m[1][0] and m[2].lower() in N[I == i][0].lower()]
                d = {"g": int(g[s]), "p": int(p[s]), "res": res, "yards": yds, "pa": 0, "to_goal": round(float((110 - z[0]) if sign > 0 else (z[0] - 10)), 2), "left": round(float(sides[0]), 2), "right": round(float(sides[1]), 2),
                     "throw": f1 - f0, "arrive": None if fa is None or res == "S" else fa - f0, "air": L, "target": hit[0] if len(hit) == 1 else None, "qb": man(qb), "offense": [man(i) for i in O], "defense": [man(i) for i in De]}
                d["qb"]["role"] = "Pass"; out.append(d)
        r17 = [roles(d) for d in out]; prob = coverage(out, r17); k17 = decide(prob, [len(c) for _, c in r17])
        for d, (a, c), k_, pr in zip(out, r17, k17, prob):
            for v in d["offense"]: v["role"] = "Pass Route" if v in a else "Pass Block"
            for v in d["defense"]: v["role"] = "Coverage" if v in c else "Pass Rush"
            d["type"], d["cov"] = CLASSES[k_].split(" ") if k_ else ("Other", "Other"); d["p_cov"] = round(float(pr.max()), 3)
        json.dump(out, open("data/derived/pass_dropbacks_2017.json", "w"))
        print("2017:", len(out), dict(skip)); print(collections.Counter(f"{d['type']} {d['cov']}" for d in out)); 
        use = [d for d in out if d["type"] != "Other"]; print("어휘에 든 것", len(use), collections.Counter(d["res"] for d in use), "타깃을 앎", sum(d["target"] is not None for d in use), "루트의 수", collections.Counter(sum(v["role"] == "Pass Route" for v in d["offense"]) for d in use), "러셔", collections.Counter(sum(v["role"] == "Pass Rush" for v in d["defense"]) for d in use))
