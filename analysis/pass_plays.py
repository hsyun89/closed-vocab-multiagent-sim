"""패스 플레이의 22명 궤적을 뽑는다 (연구 그래프의 N39).

두 자료를 따로 뽑는다. 하나로는 스냅부터 플레이가 끝날 때까지를 다 볼 수 없기 때문이다.
  dropback: data/bdb2023 (2021 시즌 1~8주). 커버리지와 임무의 표시가 있지만 궤적이 패스를 던지고 0.5초 뒤에 끝난다. 결과(성공, 야드)는 plays.csv에만 있다.
  catch:    data/bdb2019 (2017 시즌 91경기). 표시는 없지만 궤적이 플레이가 끝날 때까지 있다. 성공한 패스의 공 도착부터 끝까지만 쓴다.
출력: data/derived/pass_dropbacks.json, data/derived/pass_catches.json (저장소에 넣지 않는다), 걸러 낸 수는 화면에만 낸다.
좌표는 run_plays.py와 같다: x는 공격 방향(야드, 스냅 때 공이 0), y는 좌우(스냅 때 공이 0, 공격이 볼 때 오른쪽이 +). 0.1초 간격.
사용법: python analysis/pass_plays.py [dropback] [catch]
"""
import collections, glob, json, os, sys
import numpy as np
import pyarrow.csv as pc

OPTS = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
WIDTH = 160 / 3
which = set(sys.argv[1:]) or {"dropback", "catch"}
os.makedirs("data/derived", exist_ok=True)


def by_play(t, frame):
    """추적 표를 (플레이, 선수, 프레임) 순으로 줄 세워 플레이마다 잘라 준다."""
    p, fr = t["playId"].to_numpy(), t[frame].to_numpy()
    g = t["gameId"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    x, y = t["x"].to_numpy(zero_copy_only=False), t["y"].to_numpy(zero_copy_only=False)
    ev, tm = np.array(t["event"].to_pylist(), dtype=object), np.array(t["team"].to_pylist(), dtype=object)
    o = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev, tm = (a[o] for a in (g, p, fr, nid, x, y, ev, tm))
    k = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(k)) + 1, len(k)]
    for s, e in zip(b[:-1], b[1:]):
        yield int(g[s]), int(p[s]), fr[s:e], nid[s:e], x[s:e], y[s:e], ev[s:e], tm[s:e]


def first(fr, ev, names):
    m = np.isin(ev, list(names))
    return int(fr[m].min()) if m.any() else None


def tracks(fr, nid, x, y, f0, f1):
    """f0~f1이 빠짐없이 있는 선수(공은 -1)의 자리."""
    out = {}
    for i in np.unique(nid):
        m = (nid == i) & (fr >= f0) & (fr <= f1)
        if m.sum() == f1 - f0 + 1 and not np.isnan(x[m]).any():
            out[int(i)] = np.c_[x[m], y[m]]
    return out


if "dropback" in which:
    SRC = "data/bdb2023"
    pl = pc.read_csv(f"{SRC}/plays.csv", convert_options=OPTS)
    cols = ["passResult", "prePenaltyPlayResult", "foulName1", "dropBackType", "pff_playAction", "pff_passCoverage", "pff_passCoverageType", "offenseFormation", "absoluteYardlineNumber", "down", "yardsToGo"]
    P = {(g, p): dict(zip(cols, r)) for g, p, *r in zip(*(pl[k].to_pylist() for k in ["gameId", "playId"] + cols))}
    pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=OPTS)
    S = {(g, p, n): (r, pos, bl) for g, p, n, r, pos, bl in zip(*(pff[k].to_pylist() for k in ["gameId", "playId", "nflId", "pff_role", "pff_positionLinedUp", "pff_nflIdBlockedPlayer"]))}
    ply = pc.read_csv(f"{SRC}/players.csv", convert_options=OPTS)
    POS = dict(zip(ply["nflId"].to_pylist(), ply["officialPosition"].to_pylist()))
    out, skip = [], collections.Counter()
    for week in range(1, 9):
        t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True,
                        include_columns=["gameId", "playId", "nflId", "frameId", "team", "x", "y", "event"]))
        for g, p, fr, nid, x, y, ev, tm in by_play(t, "frameId"):
            q = P[(g, p)]
            if q["foulName1"] is not None: skip["페널티"] += 1; continue
            if q["dropBackType"] != "TRADITIONAL": skip["일반 드롭백이 아님"] += 1; continue
            if q["passResult"] == "R": skip["스크램블"] += 1; continue
            f0, f1 = first(fr, ev, {"ball_snap"}), first(fr, ev, {"pass_forward", "qb_sack", "qb_strip_sack"})
            if f0 is None or f1 is None: skip["이벤트 없음"] += 1; continue
            if not 10 <= f1 - f0 <= 80: skip["1초보다 빠르거나 8초보다 늦음"] += 1; continue
            f2 = int(fr.max())
            tr = tracks(fr, nid, x, y, f0, f2)
            info = {i: S.get((g, p, i)) for i in tr if i >= 0}
            if -1 not in tr or len(info) != 22 or any(v is None or v[0] is None for v in info.values()): skip["22명이 없음"] += 1; continue
            off = [i for i, v in info.items() if v[0] in ("Pass", "Pass Route", "Pass Block")]
            de = [i for i, v in info.items() if v[0] in ("Pass Rush", "Coverage")]
            qb = [i for i in off if info[i][0] == "Pass"]
            if len(off) != 11 or len(de) != 11 or len(qb) != 1: skip["역할의 표시가 11 대 11이 아님"] += 1; continue
            sign = 1.0 if np.mean([tr[i][0, 0] for i in de]) > np.mean([tr[i][0, 0] for i in off]) else -1.0
            o = tr[-1][0]
            norm = lambda a: np.round((a - o) * [sign, -sign], 2).tolist()
            sides = sorted([(0 - o[1]) * -sign, (WIDTH - o[1]) * -sign])
            man = lambda i: {"id": i, "pos": POS.get(i), "lined": info[i][1], "role": info[i][0], "path": norm(tr[i])}
            out.append({"g": g, "p": p, "res": q["passResult"], "yards": q["prePenaltyPlayResult"], "pa": q["pff_playAction"], "cov": q["pff_passCoverage"], "type": q["pff_passCoverageType"],
                        "formation": q["offenseFormation"], "to_goal": round(float((110 - o[0]) if sign > 0 else (o[0] - 10)), 2), "left": round(float(sides[0]), 2), "right": round(float(sides[1]), 2),
                        "throw": f1 - f0, "qb": man(qb[0]), "offense": [dict(man(i), blocks=info[i][2]) for i in off if i != qb[0]], "defense": [man(i) for i in de]})
        print(f"week {week}: {len(out)} dropbacks", flush=True)
    json.dump(out, open("data/derived/pass_dropbacks.json", "w"))
    print("dropbacks:", len(out), dict(skip))
    print(collections.Counter((s["type"], s["cov"], sum(d["role"] == "Coverage" for d in s["defense"])) for s in out).most_common(40))
    print("play action:", collections.Counter(s["pa"] for s in out), "results:", collections.Counter(s["res"] for s in out))

if "catch" in which:
    SRC = "data/bdb2019"
    pl = pc.read_csv(f"{SRC}/plays.csv", convert_options=OPTS)
    P = {(g, p): (res, yac, L, form) for g, p, pen, st, res, yac, L, form in zip(*(pl[k].to_pylist() for k in ["gameId", "playId", "isPenalty", "isSTPlay", "PassResult", "YardsAfterCatch", "PassLength", "offenseFormation"])) if not pen and not st}
    ply = pc.read_csv(f"{SRC}/players.csv", convert_options=OPTS)
    POS = dict(zip(ply["nflId"].to_pylist(), ply["PositionAbbr"].to_pylist()))
    out, skip = [], collections.Counter()
    for f in sorted(glob.glob(f"{SRC}/tracking_gameId_*.csv")):
        t = pc.read_csv(f, convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True, include_columns=["x", "y", "event", "nflId", "team", "frame.id", "gameId", "playId"]))
        for g, p, fr, nid, x, y, ev, tm in by_play(t, "frame.id"):
            if P.get((g, p), (None,))[0] != "C": continue
            res, yac, L, form = P[(g, p)]
            f0, fa, fc = first(fr, ev, {"ball_snap"}), first(fr, ev, {"pass_arrived"}), first(fr, ev, {"pass_outcome_caught"})
            td = first(fr, ev, {"pass_outcome_touchdown"})
            if f0 is None or fa is None: skip["스냅이나 도착의 이벤트 없음"] += 1; continue
            if any(first(fr, ev, {k}) is not None for k in ("fumble", "lateral", "fumble_offense_recovered", "fumble_defense_recovered")): skip["펌블이나 래터럴"] += 1; continue
            if fc is None and td is None: skip["잡은 이벤트 없음"] += 1; continue
            ends = {k: first(fr, ev, {k}) for k in ("tackle", "out_of_bounds", "touchdown")}
            ends = {k: v for k, v in ends.items() if v is not None and v >= fa}
            if td is not None: ends = {"touchdown": td}
            if not ends: skip["끝의 이벤트 없음"] += 1; continue
            how = min(ends, key=ends.get); fe = ends[how]
            if fc is not None and not (0 <= fc - fa <= 10 and fc <= fe): skip["도착과 잡음의 시각이 맞지 않음"] += 1; continue
            if fa - f0 < 5 or fe - fa > 150: skip["시각이 맞지 않음"] += 1; continue
            tr = tracks(fr, nid, x, y, f0, fe)
            side = {i: tm[nid == i][0] for i in tr if i >= 0}
            if -1 not in tr or sum(v == "home" for v in side.values()) != 11 or sum(v == "away" for v in side.values()) != 11: skip["22명이 없음"] += 1; continue
            qb = [i for i in side if POS.get(i) == "QB"]
            # 공격팀: 스냅 때 공에 가장 가까운 QB의 팀
            if not qb: skip["QB 없음"] += 1; continue
            off = side[min(qb, key=lambda i: np.hypot(*(tr[i][0] - tr[-1][0])))]
            O, D = [i for i in side if side[i] == off], [i for i in side if side[i] != off]
            k = (fc if fc is not None else td) - f0
            who = min((i for i in O if POS.get(i) != "QB"), key=lambda i: np.hypot(*(tr[i][k] - tr[-1][k])))
            if np.hypot(*(tr[who][k] - tr[-1][k])) > 3: skip["공 곁에 공격 선수가 없음"] += 1; continue
            sign = 1.0 if np.mean([tr[i][0, 0] for i in D]) > np.mean([tr[i][0, 0] for i in O]) else -1.0
            o = tr[-1][0]
            a = fa - f0
            norm = lambda v: np.round((v[a - 1:] - o) * [sign, -sign], 2).tolist()
            sides = sorted([(0 - o[1]) * -sign, (WIDTH - o[1]) * -sign])
            man = lambda i: {"pos": POS.get(i), "path": norm(tr[i])}
            # path의 첫 점은 도착 0.1초 전(속도를 재려고), 둘째 점이 도착한 순간이다
            out.append({"g": g, "p": p, "how": how, "yac": yac, "air": L, "formation": form, "arrive": a, "caught": None if fc is None else fc - fa,
                        "to_goal": round(float((110 - o[0]) if sign > 0 else (o[0] - 10)), 2), "left": round(float(sides[0]), 2), "right": round(float(sides[1]), 2),
                        "catcher": man(who), "offense": [man(i) for i in O if i != who], "defense": [man(i) for i in D]})
        print(f"{f[-14:-4]}: {len(out)}", end="\r", flush=True)
    json.dump(out, open("data/derived/pass_catches.json", "w"))
    print("\ncatches:", len(out), dict(skip), collections.Counter(s["how"] for s in out))
    gain = np.array([s["catcher"]["path"][-1][0] - s["catcher"]["path"][1][0] for s in out]); yac = np.array([np.nan if s["yac"] is None else s["yac"] for s in out], float)
    print("도착부터 끝까지의 전진 10/25/50/75/90:", np.percentile(gain, [10, 25, 50, 75, 90]).round(2), "평균", gain.mean().round(2), " 기록된 YAC 평균", np.nanmean(yac).round(2), " 둘의 차의 중앙값", np.nanmedian(gain - yac).round(2))
