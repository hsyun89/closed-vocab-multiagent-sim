"""샷건과 언더 센터 롤아웃의 쿼터백의 길을 2018 시즌에서 잰다 (연구 그래프의 N54에서 샷건 롤아웃을 다시 판정하는 데 씀).

출처: data/bdb2021 (2018 시즌 패스 플레이의 궤적, typeDropback). 좌표와 이벤트의 뜻은 drop_kinds.py와 같다.
사용법: python analysis/rollout_2018.py [자료 폴더의 부모, 기본 .] --out=파일
"""
import json, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import pyarrow.compute as pcm
import pyarrow.csv as pc

args = [a for a in sys.argv[1:] if not a.startswith("--")]
opt = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--"))
SRC = f"{args[0] if args else '.'}/data/bdb2021"
nul = dict(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=pc.ConvertOptions(**nul))
SHOT, UNDER = ("SHOTGUN", "EMPTY", "PISTOL"), ("SINGLEBACK", "I_FORM", "JUMBO")
P = {(g, p): (f, d) for g, p, f, d in zip(*(plays[k].to_pylist() for k in ["gameId", "playId", "offenseFormation", "typeDropback"])) if d in ("DESIGNED_ROLLOUT_LEFT", "DESIGNED_ROLLOUT_RIGHT")}
END, SACK = ("pass_forward", "autoevent_passforward"), ("qb_sack", "qb_strip_sack")

def week(w):
    t = pc.read_csv(f"{SRC}/week{w}.csv", convert_options=pc.ConvertOptions(**nul, include_columns=["gameId", "playId", "frameId", "playDirection", "x", "y", "event", "displayName", "position"]))
    t = t.filter(pcm.or_kleene(pcm.equal(t["displayName"], "Football"), pcm.equal(t["position"], "QB")))
    rows, out, why = {}, [], {"QB나 공이 하나가 아님": 0, "이벤트가 없음": 0, "길이가 벗어남": 0}
    for g, p, fr, d, x, y, ev, nm in zip(*(t[k].to_pylist() for k in ["gameId", "playId", "frameId", "playDirection", "x", "y", "event", "displayName"])):
        if (g, p) not in P: continue
        if d == "left": x, y = 120 - x, 160 / 3 - y
        rows.setdefault((g, p), {}).setdefault(nm, {})[fr] = (x, y, ev)
    for k, r in rows.items():
        ball, qb = r.get("Football"), [v for n, v in r.items() if n != "Football"]
        if ball is None or len(qb) != 1: why["QB나 공이 하나가 아님"] += 1; continue
        qb = qb[0]; at = lambda names: sorted(f for f, v in qb.items() if v[2] in names)
        snap, thr, sk = at(("ball_snap",)), at(END), at(SACK)
        if not snap or not (thr or sk) or snap[0] not in ball: why["이벤트가 없음"] += 1; continue
        f0, f1 = snap[0], (thr or sk)[0]
        if not 5 <= f1 - f0 <= 80 or any(f not in qb for f in range(f0, f1 + 1)): why["길이가 벗어남"] += 1; continue
        form, d = P[k]; st = "shotgun" if form in SHOT else "underCenter" if form in UNDER else None
        if not st: continue
        bx, q0, sg = ball[f0][0], qb[f0], -1 if d.endswith("LEFT") else 1
        out.append((st, bool(thr), np.array([[bx - qb[f][0], sg * (q0[1] - qb[f][1])] for f in range(f0, f1 + 1)])))
    return out, why

with ThreadPoolExecutor(4) as ex: parts = list(ex.map(week, range(1, 18)))
q = [a for o, _ in parts for a in o]
r2 = lambda v: round(float(v), 2)
res = {"note": "2018 시즌 패스 플레이의 롤아웃에서 잰 모은 통계 (analysis/rollout_2018.py). path의 줄은 drop_kinds.json과 같다.", "labelled": len(P), "dropped": {k: sum(w[k] for _, w in parts) for k in parts[0][1]}, "qb": {"rollout": {}}}
for st in ("shotgun", "underCenter"):
    d = [a for s, _, a in q if s == st]; th = [a for s, t, a in q if s == st and t]
    res["qb"]["rollout"][st] = {"n": len(d), "throw_time": [r2(v) for v in np.percentile([(len(a) - 1) / 10 for a in th], [10, 25, 50, 75, 90])], "side_at_throw": [r2(v) for v in np.percentile([a[-1, 1] for a in th], [10, 25, 50, 75, 90])],
        "path": [[k / 10, r2(np.median([a[k, 0] for a in d if len(a) > k])), r2(np.median([a[k, 1] for a in d if len(a) > k])), sum(len(a) > k for a in d)] for k in range(46) if sum(len(a) > k for a in d) >= 30]}
json.dump(res, open(opt["out"], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(res["labelled"], res["dropped"], {k: {a: b for a, b in v.items() if a != "path"} for k, v in res["qb"]["rollout"].items()})
