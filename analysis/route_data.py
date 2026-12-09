"""라벨이 있는 실제 루트를 정규화해서 읽는다. route_templates.py와 export_routes.py가 함께 쓴다.

좌표: depth = 스냅 때 자기 위치에서 공격 방향으로 나간 거리(야드),
      out   = 사이드라인 쪽(바깥)이 +, 필드 중앙 쪽(안쪽)이 -.
루트 구간: ball_snap부터 패스 도착/플레이 종료 이벤트 또는 4.0초 중 빠른 쪽까지.
"""
import glob
from collections import defaultdict
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

P = "data/bdb_parquet/"
DT, HORIZON, MID_Y = 0.1, 40, 53.3 / 2
END = {"pass_arrived", "pass_outcome_caught", "pass_outcome_incomplete", "pass_outcome_interception",
       "pass_outcome_touchdown", "qb_sack", "qb_strip_sack", "tackle", "out_of_bounds", "fumble", "touchdown"}


def key(g, p, n):
    return (g.astype(np.int64) * 10000 + p) * 100000 + n


def load_routes():
    pp = pq.read_table(P + "player_play.parquet",
                       columns=["game_id", "play_id", "nfl_id", "route_ran", "play_direction", "lined_up_position"])
    pp = pp.filter(pc.is_valid(pp["route_ran"]))
    rk = key(pp["game_id"].to_numpy(), pp["play_id"].to_numpy(), pp["nfl_id"].to_numpy())
    meta = {int(k): (r, d, a) for k, r, d, a in zip(rk, pp["route_ran"].to_pylist(),
                                                    pp["play_direction"].to_pylist(), pp["lined_up_position"].to_pylist())}

    routes = []  # (route, align, pts[depth,out], speed)
    skipped = defaultdict(int)
    for f in sorted(glob.glob(P + "game_tracking_*.parquet")):
        t = pq.read_table(f, columns=["game_id", "play_id", "nfl_id", "time", "x", "y", "s", "event"])
        k = key(t["game_id"].to_numpy(), t["play_id"].to_numpy(), t["nfl_id"].to_numpy())
        m = np.isin(k, rk)
        t = pa.table({"k": k[m], "time": t["time"].filter(pa.array(m)), "x": t["x"].filter(pa.array(m)),
                      "y": t["y"].filter(pa.array(m)), "s": t["s"].filter(pa.array(m)),
                      "event": t["event"].filter(pa.array(m))}).sort_by([("k", "ascending"), ("time", "ascending")])
        k = t["k"].to_numpy(); x = t["x"].to_numpy(zero_copy_only=False); y = t["y"].to_numpy(zero_copy_only=False)
        s = t["s"].to_numpy(zero_copy_only=False); ev = t["event"].to_pylist()
        st = np.flatnonzero(np.r_[True, k[1:] != k[:-1]]); en = np.r_[st[1:], len(k)]
        for a, b in zip(st, en):
            route, direction, align = meta[int(k[a])]
            e = ev[a:b]
            if "ball_snap" not in e:
                skipped["no_snap"] += 1; continue
            i0 = e.index("ball_snap")
            i1 = next((j for j in range(i0 + 1, len(e)) if e[j] in END), len(e) - 1)
            i1 = min(i1, i0 + HORIZON)
            if i1 - i0 < 10:
                skipped["short"] += 1; continue
            xs, ys = x[a + i0:a + i1 + 1], y[a + i0:a + i1 + 1]
            if direction == "left":
                xs, ys = 120 - xs, 53.3 - ys
            elif direction != "right":
                skipped["no_direction"] += 1; continue
            side = ys[0] - MID_Y
            if abs(side) < 4:  # 볼 위치를 모르므로 해시 안쪽 정렬은 안/밖을 정할 수 없다
                skipped["ambiguous_side"] += 1; continue
            pts = np.c_[xs - xs[0], (ys - ys[0]) * np.sign(side)]
            if not np.isfinite(pts).all():
                skipped["nan"] += 1; continue
            routes.append((route, align, pts, s[a + i0:a + i1 + 1]))
        del t
    print(f"routes kept {len(routes):,}; skipped {dict(skipped)}")
    return routes
