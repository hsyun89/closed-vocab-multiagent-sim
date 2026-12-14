"""검수: 좌우 부호, 맞추는 절반/검증용 절반의 숫자, 표본 선택. 저장소 루트에서 실행한다 (pandas 없이)."""
import json, re, sys
import numpy as np
import pyarrow.csv as pc
ALL = json.load(open("data/derived/run_samples.json"))
S = [s for s in ALL if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] >= 8]
L = json.load(open("data/derived/run_schemes.json"))
assert len(S) == len(L) and all(s["g"] == l["g"] and s["p"] == l["p"] for s, l in zip(S, L))
held = [i % 2 == 1 for i in range(len(S))]
print("samples: all", len(ALL), " after carrier/0.8s filter", len(S), " with five linemen", sum(1 for l in L if l["scheme"]))
# 1. 좌우 부호: 플레이 설명의 left/right와 볼캐리어가 넘은 쪽
def cross(s):
    car = s["carrier"]["path"]
    return next((car[k][1] for k in range(s["handoff"], len(car)) if car[k][0] >= 0), car[-1][1])
for lab in ["left end", "left tackle", "left guard", "up the middle", "right guard", "right tackle", "right end"]:
    c = [cross(s) for s, l in zip(S, L) if l.get("label") == lab]
    print(f"  description '{lab}': n={len(c)}  median crossing y {np.median(c):+.1f}  share y<0 {np.mean(np.array(c) < 0):.2f}")
# 2. 맞추는 절반과 검증용 절반: 문서가 "맞추는 절반에서"라고 한 숫자
side = lambda lab: 0 if lab is None or lab == "up the middle" else (-1 if lab.startswith("left") else 1)
for name, hs in (("fit half", False), ("held-out half", True)):
    idx = [i for i, l in enumerate(L) if l["scheme"] and held[i] == hs]
    pulls = [i for i in idx if L[i]["pulls"]]
    ok = [np.sign(L[i]["pulls"][0][1]) == side(L[i]["label"]) for i in pulls if side(L[i]["label"]) != 0]
    dirok = [np.sign(L[i]["direction"]) == side(L[i]["label"]) for i in idx if side(L[i]["label"]) != 0]
    zone = [i for i in idx if L[i]["scheme"] == "zone"]
    print(f"  {name}: n={len(idx)}  zone {len(zone)/len(idx):.3f} gap {len(pulls)/len(idx):.3f} other {np.mean([L[i]['scheme']=='other' for i in idx]):.3f}  pull side agreement {np.mean(ok):.3f} (n={len(ok)})  direction agreement {np.mean(dirok):.3f}  zone |flow| median {np.median([abs(L[i]['flow']) for i in zone]):.2f}  loss<=0 {np.mean([S[i]['gain']<=0 for i in idx]):.3f}  mean gain {np.mean([S[i]['gain'] for i in idx]):.2f}")
# 같은 경기의 플레이가 양쪽 절반에 번갈아 들어간다
games = {}
for i, s in enumerate(S): games.setdefault(s["g"], set()).add(held[i])
print("  games:", len(games), " games with plays in both halves:", sum(1 for v in games.values() if len(v) == 2))
# 3. 표본 선택: 0야드 이하의 비율
rate = lambda xs: (len(xs), round(float(np.mean([s["gain"] <= 0 for s in xs])), 3), round(float(np.mean([s["gain"] for s in xs])), 2))
print("loss-or-zero share (n, share, mean gain):")
print("  all samples from run_plays.py:", rate(ALL))
print("  dropped by the carrier-position filter:", rate([s for s in ALL if s["carrier"]["pos"] not in ("RB", "HB", "FB")]))
print("  dropped by end - handoff < 0.8s (carrier RB/HB/FB):", rate([s for s in ALL if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] < 8]))
print("  fit sample (after both filters):", rate(S), " held-out half:", rate([s for s, h in zip(S, held) if h]))
print("  five linemen:", rate([s for s, l in zip(S, L) if l["scheme"]]), " not five:", rate([s for s, l in zip(S, L) if not l["scheme"]]))
for g in ("zone", "gap", "other"): print(f"  {g}:", rate([s for s, l in zip(S, L) if l["scheme"] == g]))
for f in sorted({s["formation"] or "?" for s in S}): print(f"  formation {f}:", rate([s for s in S if (s["formation"] or "?") == f]))
for b in range(5, 10): print(f"  box {b}:", rate([s for s in S if s["box"] == b]))
ex = [s for s, l in zip(S, L) if s["formation"] == "SHOTGUN" and s["box"] == 6 and l["scheme"] and sum(1 for o in s["offense"] if o["pos"] == "WR") == 4]
print("  like the examples (SHOTGUN, box 6, five linemen, four WR):", rate(ex))
ex2 = [s for s, l in zip(S, L) if s["formation"] == "SHOTGUN" and s["box"] == 6]
print("  SHOTGUN and box 6:", rate(ex2))
# 모집단: plays.csv에서 플레이 설명에 런 방향이 적힌, 페널티와 스페셜 팀이 아닌 플레이
plays = pc.read_csv("data/bdb2019/plays.csv", convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True))
PAT = re.compile(r"(left end|left tackle|left guard|up the middle|right guard|right tackle|right end)")
rows = [(d, r) for d, r, pen, st in zip(plays["playDescription"].to_pylist(), plays["PlayResult"].to_pylist(), plays["isPenalty"].to_pylist(), plays["isSTPlay"].to_pylist()) if not pen and not st and d and PAT.search(d) and "pass" not in d and "sacked" not in d and "scrambles" not in d and "kneels" not in d]
res = np.array([r or 0 for _, r in rows])
print(f"  plays.csv, described as a run with a direction (no penalty, no ST, no scramble/kneel): n={len(res)}  loss<=0 {np.mean(res <= 0):.3f}  mean {np.mean(res):.2f}")
# 4. 블로커 구성: 라인맨이 아닌 블로커
te = [sum(1 for o in s["offense"] if o["pos"] == "TE") for s, l in zip(S, L) if l["scheme"]]
print("five-linemen plays by number of TE:", {k: te.count(k) for k in sorted(set(te))}, " with FB:", sum(1 for s, l in zip(S, L) if l["scheme"] and any(o["pos"] == "FB" for o in s["offense"])))
print("two pullers:", sum(1 for l in L if l["scheme"] and len(l["pulls"]) > 1), " two pullers going opposite ways:", sum(1 for l in L if l["scheme"] and len(l["pulls"]) > 1 and len({p[1] for p in l["pulls"]}) > 1))
who = {}
for l in L:
    if l["scheme"] == "gap":
        for p in l["pulls"]:
            i, sg = p[0], np.sign(l["direction"])
            slot = i if sg > 0 else 4 - i
            who[slot] = who.get(slot, 0) + 1
print("pullers by slot in play-direction order (0 backside tackle .. 4 playside tackle):", dict(sorted(who.items())))
