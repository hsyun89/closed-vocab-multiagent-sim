"""run_schemes.py를 다시 돌린 결과가 저장된 것과 같은가, 좌우를 뒤집은 표본에서 거울상이 나오는가. 사용법: python compare_labels.py <repro root> <mirror root>"""
import json, sys
A = json.load(open("data/derived/run_schemes.json")); B = json.load(open(sys.argv[1] + "/data/derived/run_schemes.json")); M = json.load(open(sys.argv[2] + "/data/derived/run_schemes.json"))
print("re-run equals saved run_schemes.json:", A == B, " n =", len(A))
sa = json.load(open("params/run_scheme_stats.json")); sb = json.load(open(sys.argv[1] + "/params/run_scheme_stats.json"))
print("re-run equals saved run_scheme_stats.json:", sa == sb)
bad = {"scheme": 0, "direction": 0, "flow": 0, "pulls": 0}; n = 0
for a, m in zip(A, M):
    if not a["scheme"]: assert not m["scheme"]; continue
    n += 1
    if a["scheme"] != m["scheme"]: bad["scheme"] += 1
    if a["direction"] != -m["direction"]: bad["direction"] += 1
    if abs(a["flow"] + m["flow"]) > 0.011: bad["flow"] += 1
    if sorted([4 - p[0], -p[1], p[2]] for p in m["pulls"]) != sorted([p[0], p[1], p[2]] for p in a["pulls"]): bad["pulls"] += 1
print("mirrored samples: plays", n, " mismatches (scheme same, direction and flow negated, puller index 4-i and side negated):", bad)
ex = [(a, m) for a, m in zip(A, M) if a["scheme"] and (a["direction"] != -m["direction"] or a["scheme"] != m["scheme"])][:5]
for a, m in ex: print("   ", a, m)
