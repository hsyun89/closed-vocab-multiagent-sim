"""run_samples.json의 좌우를 뒤집은 사본을 만든다 (모든 궤적의 y 부호, left/right). 사용법: python mirror_samples.py <in> <out>"""
import json, sys
S = json.load(open(sys.argv[1]))
fl = lambda path: [[p[0], -p[1]] for p in path]
for s in S:
    s["carrier"]["path"] = fl(s["carrier"]["path"])
    if s.get("qb"): s["qb"] = fl(s["qb"])
    for o in s["offense"]: o["path"] = fl(o["path"])
    for d in s["defense"]: d["path"] = fl(d["path"])
    s["left"], s["right"] = -s["right"], -s["left"]
json.dump(S, open(sys.argv[2], "w"))
