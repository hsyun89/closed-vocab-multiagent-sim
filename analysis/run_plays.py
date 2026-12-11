"""런 플레이(핸드오프)를 뽑는다: 스냅부터 플레이가 끝날 때까지 22명의 궤적.

출처: data/bdb2019 (2017 시즌 91경기. 비공식 사본이므로 연구 검증에만 쓰고 재배포하지 않는다).
대상: ball_snap, handoff 이벤트가 있고 tackle, out_of_bounds, touchdown 중 하나로 끝나는 플레이. 페널티와 스페셜 팀은 뺀다.
볼캐리어는 데이터에 표시가 없어서, 핸드오프 0.5초 뒤부터 공에 가장 가까이 있던 선수로 정하고 그 선수의 팀을 공격으로 본다.
  그 선수가 러닝백이 아닌 표본(3,859개 중 128개: 라인맨이나 수비수가 공에 더 가까웠던 플레이)은 맞추는 코드가 버린다.
  태클 직전에 수비수가 공에 더 가까운 플레이가 빠지므로, 0야드 이하로 끝난 런이 실제보다 적게 들어 있다 (표본 20%, 빠진 런 25%).
출력: data/derived/run_samples.json, params/run_play_stats.json
좌표: x는 공격 방향(야드, 스크리미지 라인이 0), y는 좌우(스냅 때 공이 0, 공격이 볼 때 오른쪽이 +).
  to_goal은 스크리미지 라인에서 골라인까지, left와 right는 공에서 양쪽 사이드라인까지의 y(left는 음수).
  원본 좌표는 x가 커지는 쪽을 볼 때 왼쪽이 y+이고, 아래 norm이 그것을 뒤집는다. 플레이 설명의 "left end" 런이 y < 0으로 넘어가는 것으로 확인했다.
"""
import json, os, glob
import numpy as np
import pyarrow.csv as pc

SRC = "data/bdb2019"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
P = {(g, p): (f, res, box) for g, p, pen, st, f, res, box in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "isPenalty", "isSTPlay", "offenseFormation", "PlayResult", "defendersInTheBox"])) if not pen and not st}
players = pc.read_csv(f"{SRC}/players.csv", convert_options=opts)
POS = dict(zip(players["nflId"].to_pylist(), players["PositionAbbr"].to_pylist()))
OL = {"C", "G", "T", "OT", "OG"}
END = {"tackle", "out_of_bounds", "touchdown"}
samples = []
for f in sorted(glob.glob(f"{SRC}/tracking_gameId_*.csv")):
    t = pc.read_csv(f, convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True, include_columns=["x", "y", "event", "nflId", "team", "frame.id", "gameId", "playId"]))
    g = t["gameId"].to_numpy(); p = t["playId"].to_numpy(); fr = t["frame.id"].to_numpy()
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    x = t["x"].to_numpy(zero_copy_only=False); y = t["y"].to_numpy(zero_copy_only=False)
    ev = np.array(t["event"].to_pylist(), dtype=object); team = np.array(t["team"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p)); p, fr, nid, x, y, ev, team = (a[order] for a in (p, fr, nid, x, y, ev, team))
    G = int(g[0])
    b = np.r_[0, np.flatnonzero(np.diff(p)) + 1, len(p)]
    for s, e in zip(b[:-1], b[1:]):
        Pl = int(p[s])
        if (G, Pl) not in P: continue
        frs, evs, ids, xs, ys, tm = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e], team[s:e]
        first = lambda names: (lambda m: int(frs[m].min()) if m.any() else None)(np.isin(evs, list(names)))
        f0, fh, fe, fc = first({"ball_snap"}), first({"handoff"}), first(END), first({"first_contact"})
        if f0 is None or fh is None or fe is None or not (f0 < fh < fe) or fe - f0 > 120 or fh - f0 > 30: continue
        n = fe - f0 + 1
        tr = {}
        for i in np.unique(ids):
            m = (ids == i) & (frs >= f0) & (frs <= fe)
            if m.sum() == n and not np.isnan(xs[m]).any(): tr[int(i)] = (np.c_[xs[m], ys[m]], tm[m][0])
        ball = [v for i, v in tr.items() if v[1] == "ball"]
        if len(ball) != 1: continue
        ball = ball[0][0]
        sides = {sd: [i for i, v in tr.items() if v[1] == sd] for sd in ("home", "away")}
        if len(sides["home"]) != 11 or len(sides["away"]) != 11: continue
        # 공격팀: 핸드오프 0.5초 뒤부터 공에 가장 가까운 선수가 속한 팀
        k0 = min(fh - f0 + 5, n - 1)
        near = min((i for i in tr if tr[i][1] != "ball"), key=lambda i: np.hypot(*(tr[i][0][k0:] - ball[k0:]).T).mean())
        off = tr[near][1]; de = "away" if off == "home" else "home"
        # 공격 방향: 수비가 있는 쪽이 +
        sign = 1.0 if np.mean([tr[i][0][0, 0] for i in sides[de]]) > np.mean([tr[i][0][0, 0] for i in sides[off]]) else -1.0
        o = ball[0]
        norm = lambda a: np.round((a - o) * [sign, -sign], 2).tolist()
        gain = float((tr[near][0][-1, 0] - o[0]) * sign)
        if not -12 < gain < 99 or abs(gain - (P[(G, Pl)][1] or 0)) > 3: continue  # 기록된 결과와 3야드 넘게 다르면 버린다 (펌블, 래터럴 등)
        qb = [i for i in sides[off] if POS.get(i) == "QB"]
        samples.append({"g": G, "p": Pl, "formation": P[(G, Pl)][0], "box": P[(G, Pl)][2], "handoff": fh - f0, "contact": None if fc is None or not f0 < fc <= fe else fc - f0, "end": fe - f0, "gain": round(gain, 2),
            "to_goal": round(float(110 - o[0] if sign > 0 else o[0] - 10), 2), "left": round(float(-(53.33 - o[1]) if sign > 0 else -o[1]), 2), "right": round(float(o[1] if sign > 0 else 53.33 - o[1]), 2),
            "carrier": {"pos": POS.get(near), "path": norm(tr[near][0])}, "qb": norm(tr[qb[0]][0]) if len(qb) == 1 else None,
            "offense": [{"pos": POS.get(i), "path": norm(tr[i][0])} for i in sides[off] if i != near and POS.get(i) != "QB"],
            "defense": [{"pos": POS.get(i), "path": norm(tr[i][0])} for i in sides[de]]})
    print(os.path.basename(f), len(samples), flush=True) if len(samples) % 7 == 0 else None

q5 = lambda v: [round(float(a), 2) for a in np.percentile(v, [10, 25, 50, 75, 90])]
S = samples
car = lambda s, k: np.array(s["carrier"]["path"][min(k, len(s["carrier"]["path"]) - 1)])
sp = lambda s, k: float(np.hypot(*(car(s, k + 2) - car(s, k - 2))) / 0.4)
cross = [next((k for k, pt in enumerate(s["carrier"]["path"]) if pt[0] >= 0 and k > s["handoff"]), None) for s in S]
wc = [s for s in S if s["contact"]]
out = {"note": "2017 시즌 91경기의 핸드오프 런 플레이. 단위는 초, 야드, yd/s. 분위수는 10/25/50/75/90%. x는 스크리미지 라인에서 공격 방향, y는 공 기준 좌우.",
  "n": len(S), "carrier_position": {k: sum(1 for s in S if s["carrier"]["pos"] == k) for k in sorted({s["carrier"]["pos"] or "?" for s in S})},
  "handoff_time": q5([s["handoff"] / 10 for s in S]), "carrier_depth_at_snap": q5([-car(s, 0)[0] for s in S]), "carrier_depth_at_handoff": q5([-car(s, s["handoff"])[0] for s in S]),
  "carrier_lateral_at_handoff_abs": q5([abs(car(s, s["handoff"])[1]) for s in S]), "carrier_speed_at_handoff": q5([sp(s, s["handoff"]) for s in S]),
  "time_to_cross_los": q5([c / 10 for c in cross if c]), "share_crossing_los": round(sum(1 for c in cross if c) / len(S), 3),
  "carrier_lateral_at_los_abs": q5([abs(car(s, c)[1]) for s, c in zip(S, cross) if c]), "carrier_speed_at_los": q5([sp(s, c) for s, c in zip(S, cross) if c and c + 2 < len(s["carrier"]["path"])]),
  "first_contact": {"share_with_event": round(len(wc) / len(S), 3), "time": q5([s["contact"] / 10 for s in wc]), "depth": q5([car(s, s["contact"])[0] for s in wc]),
                    "yards_after_contact": q5([s["gain"] - car(s, s["contact"])[0] for s in wc]), "time_after_contact": q5([(s["end"] - s["contact"]) / 10 for s in wc])},
  "play_duration": q5([s["end"] / 10 for s in S]), "gain": q5([s["gain"] for s in S]), "gain_mean": round(float(np.mean([s["gain"] for s in S])), 2),
  "gain_share": {"loss_or_zero": round(float(np.mean([s["gain"] <= 0 for s in S])), 3), "10_plus": round(float(np.mean([s["gain"] >= 10 for s in S])), 3), "20_plus": round(float(np.mean([s["gain"] >= 20 for s in S])), 3)}}
for k, v in out.items(): print(k, v)
json.dump(out, open("params/run_play_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs("data/derived", exist_ok=True)
json.dump(S, open("data/derived/run_samples.json", "w"))
