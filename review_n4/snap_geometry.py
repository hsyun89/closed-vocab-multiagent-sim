"""검수: 스냅 때 수비 라인(DE, DT, NT)이 가장 가까운 블로커에서 얼마나 떨어져 있는가. 예제 작전의 정렬(엔드는 태클에서 2.66야드)이 실제 데이터에서 얼마나 드문가."""
import json
import numpy as np
S = [s for s in json.load(open("data/derived/run_samples.json")) if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] >= 8]
OLP = {"C", "G", "T", "OT", "OG"}
q = lambda v: [round(float(a), 2) for a in np.percentile(v, [10, 25, 50, 75, 90])]
def stats(name, plays):
    dn, de_out, tack, lbn = [], [], [], []
    for s in plays:
        off = np.array([o["path"][0] for o in s["offense"]])            # 볼캐리어와 QB를 뺀 공격 (시뮬레이션의 블로커들)
        line = np.array([o["path"][0] for o in s["offense"] if o["pos"] in OLP | {"TE"} and abs(o["path"][0][0]) <= 1.5])
        ol = np.array([o["path"][0] for o in s["offense"] if o["pos"] in OLP])
        if len(ol) == 5: tack.append(np.max(np.abs(ol[:, 1])))
        fr = [np.array(d["path"][0]) for d in s["defense"] if d["pos"] in ("DE", "DT", "NT")]
        for d in fr: dn.append(np.min(np.hypot(*(off - d).T)))
        for d in [np.array(d["path"][0]) for d in s["defense"] if d["pos"] in ("OLB", "ILB", "MLB", "LB")]: lbn.append(np.min(np.hypot(*(off - d).T)))
        if len(fr) and len(line):
            for sg in (-1, 1):
                e = max(fr, key=lambda d: d[1] * sg)                    # 그 쪽 맨 바깥의 수비 라인
                de_out.append(np.min(np.hypot(*(off - e).T)))
    dn = np.array(dn); de_out = np.array(de_out)
    print(f"{name}: n={len(plays)}  outer tackle |y| {q(tack) if tack else '-'}")
    print(f"   front defender to nearest blocker at snap {q(dn)}  share > 2.0 yd {np.mean(dn > 2.0):.3f}  share > 2.5 yd {np.mean(dn > 2.5):.3f}")
    print(f"   edge-most front defender on each side to nearest blocker {q(de_out)}  share > 2.0 yd {np.mean(de_out > 2.0):.3f}  share > 2.5 yd {np.mean(de_out > 2.5):.3f}")
    print(f"   linebacker to nearest blocker {q(lbn)}")
stats("all runs", S)
stats("SHOTGUN", [s for s in S if s["formation"] == "SHOTGUN"])
stats("no TE and no FB", [s for s in S if not any(o["pos"] in ("TE", "FB") for o in s["offense"])])
# 핸드오프의 위치: 실제와 예제(핸드오프 1.3초에 볼캐리어는 (공 기준 x 2.4~2.7, 깊이 -3.0~-3.4))
h = np.array([s["carrier"]["path"][s["handoff"]] for s in S]); h0 = np.array([s["carrier"]["path"][0] for s in S])
print("carrier depth at snap", q(-h0[:, 0]), " at handoff", q(-h[:, 0]), " handoff time", q([s["handoff"] / 10 for s in S]))
sg = [s for s in S if s["formation"] == "SHOTGUN"]
h = np.array([s["carrier"]["path"][s["handoff"]] for s in sg]); h0 = np.array([s["carrier"]["path"][0] for s in sg])
print("SHOTGUN: carrier depth at snap", q(-h0[:, 0]), " at handoff", q(-h[:, 0]), " handoff time", q([s["handoff"] / 10 for s in sg]), " |lateral| at snap", q(np.abs(h0[:, 1])))
