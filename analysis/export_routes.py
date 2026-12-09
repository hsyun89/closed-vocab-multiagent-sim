"""시뮬레이터 재현 검증용으로 실제 루트 표본을 내보낸다 (data/derived/routes_sample.json).

조건: 스냅 때 거의 정지(0.1초 뒤 속도 1 yd/s 미만), 1.5초 이상 관측, 정렬 위치가 WR 또는 TE.
루트 종류마다 최대 PER_TYPE개를 무작위로 뽑는다.
"""
import json, os
import numpy as np
from route_data import load_routes

PER_TYPE = 800
GROUP = {"WR": "WR", "SLOT_WR": "WR", "TE": "TE"}
rng = np.random.default_rng(0)
by = {}
for route, align, pts, sp in load_routes():
    if align in GROUP and len(pts) >= 16 and sp[1] < 1.0 and np.isfinite(sp).all():
        by.setdefault(route, []).append((GROUP[align], pts, sp))
out = []
for route in sorted(by):
    rs = by[route]
    if len(rs) < 200:
        continue
    for i in rng.permutation(len(rs))[:PER_TYPE]:
        g, pts, sp = rs[i]
        out.append({"route": route, "group": g, "pts": np.round(pts, 2).tolist(), "speed": np.round(sp, 2).tolist()})
    print(f"{route:>7}: {min(len(rs), PER_TYPE)} of {len(rs)}")
os.makedirs("data/derived", exist_ok=True)
json.dump(out, open("data/derived/routes_sample.json", "w"))
print(f"wrote {len(out)} routes")
