"""선수는 같은 자리에 얼마나 흔들려 서는가 (연구 그래프의 N31, K3): 가드와 태클의 스냅 때 자리의 퍼짐.

입력: data/derived/run_samples.json, data/bdb2019/plays.csv. 출력: params/run_snap_spread.json (모은 통계만)
대상: 맞추는 절반(sim/src/run_lab.ts의 "game" 나눔)의 런 가운데 라인맨이 다섯이고 센터가 가운데인 것.
묶음: 경기 × 팀 × 자리(왼쪽부터 태클, 가드, 가드, 태클) × 백필드(센터 밑, 샷건과 피스톨). 런이 10개 넘는 묶음만.
값: 센터 기준의 좌우와 앞뒤에서 묶음의 중앙값을 뺀 나머지의 IQR / 1.349. 일부러 바꾼 간격과 추적의 오차가 들어 있어 넓은 쪽의 어림이다.
"""
import json
from collections import defaultdict
import numpy as np
import pyarrow.csv as pc

S = [s for s in json.load(open("data/derived/run_samples.json")) if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] >= 8]
games = sorted({s["g"] for s in S}); fit = {g for k, g in enumerate(games) if k % 2 == 0}
plays = pc.read_csv("data/bdb2019/plays.csv", convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True))
TEAM = {(g, p): t for g, p, t in zip(plays["gameId"].to_pylist(), plays["playId"].to_pylist(), plays["possessionTeam"].to_pylist())}
OL = {"C", "G", "T", "OT", "OG"}
groups, used = defaultdict(list), 0
for s in S:
    if s["g"] not in fit: continue
    line = sorted((o for o in s["offense"] if o["pos"] in OL), key=lambda o: o["path"][0][1])
    if len(line) != 5 or line[2]["pos"] != "C": continue
    used += 1; c = line[2]["path"][0]; gun = s["formation"] in ("SHOTGUN", "PISTOL")
    for k in (0, 1, 3, 4): groups[(s["g"], TEAM[(s["g"], s["p"])], k, gun)].append((line[k]["path"][0][1] - c[1], line[k]["path"][0][0] - c[0]))
big = {k: np.array(v) for k, v in groups.items() if len(v) > 10}
rob = lambda a: float((np.percentile(a, 75) - np.percentile(a, 25)) / 1.349)
res = lambda f: np.concatenate([v - np.median(v, axis=0) for k, v in big.items() if f(k)])
all_ = res(lambda k: True)
out = {"note": "가드와 태클의 스냅 때 자리(센터 기준)에서 경기 x 팀 x 자리 x 백필드의 중앙값을 뺀 나머지의 퍼짐 (야드). analysis/snap_stance.py. 맞추는 절반. 일부러 바꾼 간격과 추적의 오차가 들어 있어 넓은 쪽의 어림",
  "runs": used, "groups": len(big), "players": len(all_), "sigma": {"x": round(rob(all_[:, 0]), 3), "y": round(rob(all_[:, 1]), 3)},
  "sd": {"x": round(float(all_[:, 0].std()), 3), "y": round(float(all_[:, 1].std()), 3)},
  "guard": {a: round(rob(res(lambda k: k[2] in (1, 3))[:, i]), 3) for i, a in enumerate("xy")}, "tackle": {a: round(rob(res(lambda k: k[2] in (0, 4))[:, i]), 3) for i, a in enumerate("xy")}}
json.dump(out, open("params/run_snap_spread.json", "w"), ensure_ascii=False, indent=1); open("params/run_snap_spread.json", "a").write("\n")
print(json.dumps(out, ensure_ascii=False))
