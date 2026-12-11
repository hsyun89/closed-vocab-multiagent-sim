"""오펜시브 라인의 첫 움직임으로 런의 스킴을 읽는다: 흐름의 방향, 풀, 존과 갭의 구분.

데이터에 스킴 표시가 없어서 궤적에서 읽는다. 비교할 정답은 플레이 설명에 적힌 런의 방향 7가지(left end ~ right end)인데,
이것은 설계가 아니라 볼캐리어가 실제로 지나간 구멍이다 (컷백하면 설계와 반대가 된다).
입력: data/derived/run_samples.json, data/bdb2019/plays.csv. 출력: params/run_scheme_stats.json, data/derived/run_schemes.json (플레이별 읽은 값)
좌표: x는 공격 방향(스크리미지 라인이 0), y는 좌우(오른쪽 +).
"""
import json, re
import numpy as np
import pyarrow.csv as pc

S = [s for s in json.load(open("data/derived/run_samples.json")) if s["carrier"]["pos"] in ("RB", "HB", "FB") and s["end"] - s["handoff"] >= 8]  # sim/src/run_fit.ts와 같은 표본
held = [i % 2 == 1 for i in range(len(S))]                                                                                                   # run_fit.ts와 같은 나눔
plays = pc.read_csv("data/bdb2019/plays.csv", convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True))
DESC = {(g, p): d for g, p, d in zip(plays["gameId"].to_pylist(), plays["playId"].to_pylist(), plays["playDescription"].to_pylist())}
PAT = re.compile(r"(left end|left tackle|left guard|up the middle|right guard|right tackle|right end)")
OLP = {"C", "G", "T", "OT", "OG"}
PULL_PASS, PULL_BEHIND, PULL_LATERAL, PULL_BY = 0.5, 0.5, 3.0, 15
# 풀: 1.5초 안에 (1) 옆 라인맨을 0.5야드 넘게 지나쳐 좌우 순서가 바뀌고, (2) 지나치는 순간 그 라인맨보다 0.5야드 넘게 뒤에 있고, (3) 1.5초까지 그 방향으로 3야드 넘게 간다.
# 규칙을 정한 과정 (모두 맞추는 절반에서):
#  1차 "1.5초 안에 옆으로 3야드": 아웃사이드 존의 옆걸음까지 잡아 플레이의 58%가 풀로 나왔다 (그중 3분의 2는 두 명 이상).
#  2차 "2.0초 안에 좌우 순서가 바뀜": 2단계로 오르며 엇갈리는 것까지 잡아, 풀의 방향이 실제 구멍의 방향과 57%만 맞았다.
#  3차 (지금): 순서가 바뀌고, 뒤로 돌고, 3야드 넘게 간다. 맞추는 절반에서 방향 일치 94%.

def read(s):
    """플레이 하나에서 읽는 값. 오펜시브 라인이 5명이 아니면 None."""
    ol = sorted([o for o in s["offense"] if o["pos"] in OLP], key=lambda o: o["path"][0][1])  # 왼쪽부터
    if len(ol) != 5: return None
    P = np.array([o["path"] for o in ol]); n = P.shape[1]; at = lambda k: P[:, min(k, n - 1), :]
    d10 = at(10)[:, 1] - at(0)[:, 1]                         # 1.0초 뒤의 좌우 이동
    pulls = []
    for i in range(5):
        for sg in (-1, 1):
            j = i + sg
            if not 0 <= j < 5: continue
            ks = [k for k in range(1, min(PULL_BY, n - 1) + 1) if (P[i, k, 1] - P[j, k, 1]) * sg > PULL_PASS]
            if ks and P[j, ks[0], 0] - P[i, ks[0], 0] >= PULL_BEHIND and (at(PULL_BY)[i, 1] - P[i, 0, 1]) * sg >= PULL_LATERAL: pulls.append((i, float(sg), ks[0] / 10)); break
    rest = [i for i in range(5) if i not in [p[0] for p in pulls]]
    flow = float(np.mean(d10[rest])) if rest else 0.0        # 풀하지 않은 라인맨들의 흐름
    car = np.array(s["carrier"]["path"]); h = s["handoff"]; v = (car[h] - car[h - 2]) / 0.2; vat = lambda k: float((car[min(k, len(car) - 1)] - car[min(k, len(car) - 1) - 2])[1] / 0.2)
    cross = next((float(car[k][1]) for k in range(h, len(car)) if car[k][0] >= 0), float(car[-1][1]))
    m = PAT.search(DESC.get((s["g"], s["p"]), "") or "")
    return {"flow": flow, "d10": d10.tolist(), "same_way": int(np.sum(np.sign(d10) == np.sign(np.mean(d10)))), "pulls": pulls,
            "carrier_vy_at_handoff": float(v[1]), "carrier_vy_at_1s": vat(10), "carrier_vy_at_1_5s": vat(15), "carrier_dy_to_handoff": float(car[h][1] - car[0][1]), "cross": cross, "label": m.group(1) if m else None, "gain": s["gain"]}

R = [read(s) for s in S]
ok = [i for i, r in enumerate(R) if r]
side = lambda lab: 0 if lab is None or lab == "up the middle" else (-1 if lab.startswith("left") else 1)
fit = [i for i in ok if not held[i]]; test = [i for i in ok if held[i]]
acc = lambda idx, est: round(float(np.mean([np.sign(est(R[i])) == side(R[i]["label"]) for i in idx if side(R[i]["label"]) != 0])), 3)

# (a) 방향: 라인의 움직임으로 정한 좌우가 플레이 설명의 좌우와 맞는 비율. 풀이 있으면 풀의 방향, 없으면 흐름의 방향
def direction(r): return r["pulls"][0][1] if r["pulls"] else r["flow"]
by_label = lambda idx, est: {lab: round(float(np.mean([np.sign(est(R[i])) == side(lab) for i in idx if R[i]["label"] == lab])), 3) for lab in ["left end", "left tackle", "left guard", "right guard", "right tackle", "right end"]}
# (b) 풀
pull_plays = [i for i in test if R[i]["pulls"]]
pull_ok = [np.sign(R[i]["pulls"][0][1]) == side(R[i]["label"]) for i in pull_plays if side(R[i]["label"]) != 0]
# 누가 풀했나. 여기서 백사이드와 플레이사이드는 플레이 설명의 방향이 아니라 풀러 자신이 가는 방향 기준이다: 가는 쪽의 반대편에 있던 라인맨이면 백사이드 (센터를 넘어간다).
# 바깥으로 가는 태클은 지나칠 옆 라인맨이 없어 이 규칙으로는 잡히지 않는다. 풀러가 둘이면 pulls[0]은 더 왼쪽에 있던 선수다.
def who(p): i, sg = p[0], p[1]; return "center" if i == 2 else ("backside_" if (i - 2) * sg < 0 else "playside_") + ("guard" if i in (1, 3) else "tackle")
# (c) 분류: 풀이 있으면 갭. 다섯 명이 모두 흐름과 같은 쪽으로 움직였고 흐름(풀하지 않은 라인맨의 1.0초 이동 평균)이 0.5야드 이상이면 존. 나머지는 그 밖.
#     다섯 명 각자가 0.5야드를 넘어야 하는 것은 아니다 (그렇게 하면 존은 58%가 아니라 45%가 된다).
def scheme(r):
    if r["pulls"]: return "gap"
    d = np.array(r["d10"])
    if np.all(np.sign(d) == np.sign(r["flow"])) and abs(r["flow"]) >= 0.5: return "zone"
    return "other"
groups = {}
for name in ("zone", "gap", "other"):
    idx = [i for i in test if scheme(R[i]) == name]
    toward = lambda i: np.array(R[i]["d10"]) * np.sign(direction(R[i]) or 1)   # 플레이 방향이 +가 되게. 백사이드 태클부터 플레이사이드 태클 순서
    d = np.array([toward(i) if direction(R[i]) >= 0 else toward(i)[::-1] for i in idx])
    cr = np.array([R[i]["cross"] * np.sign(direction(R[i]) or 1) for i in idx])
    groups[name] = {"n": len(idx), "share": round(len(idx) / len(test), 3), "lateral_move_at_1s_backside_to_playside": np.round(np.median(d, 0), 2).tolist(),
                    "crossing_toward_play_side_quantiles": [round(float(q), 1) for q in np.percentile(cr, [10, 25, 50, 75, 90])], "crossed_on_back_side": round(float(np.mean(cr < 0)), 3),
                    "mean_gain": round(float(np.mean([R[i]["gain"] for i in idx])), 2)}
zone = [i for i in test if scheme(R[i]) == "zone"]
# 참고: 플레이 설명의 방향 라벨별 중앙값으로 넘는 지점을 찍으면 (맞추는 절반의 중앙값, 검증용 절반의 오차. 라인맨 수와 관계없이 모든 플레이). 라벨은 결과를 보고 적은 것이라 기준선이 아니다
def cross_at(s):
    car = s["carrier"]["path"]
    for k in range(max(1, s["handoff"]), len(car)):
        if car[k][0] >= 0:
            a, b = car[k - 1], car[k]; u = 1 if b[0] == a[0] else min(1, max(0, -a[0] / (b[0] - a[0]))); return a[1] + (b[1] - a[1]) * u
    return car[-1][1]   # 스크리미지 라인을 넘지 못했으면 쓰러진 곳
LAB = [(lambda m: m.group(1) if m else None)(PAT.search(DESC.get((s["g"], s["p"]), "") or "")) for s in S]; CR = [cross_at(s) for s in S]
med = {l: float(np.median([c for l2, c, h in zip(LAB, CR, held) if l2 == l and not h])) for l in set(LAB)}
est = np.array([med[l] for l, h in zip(LAB, held) if h]); real = np.array([c for c, h in zip(CR, held) if h])
out = {"note": "오펜시브 라인의 첫 움직임으로 읽은 런의 스킴. 2017 시즌 핸드오프 런 중 오펜시브 라인이 5명인 플레이. 정답으로 쓴 플레이 설명의 방향은 설계가 아니라 볼캐리어가 실제로 지나간 구멍이다. 숫자는 검증용 절반의 값.",
  "n": len(ok), "n_held_out": len(test), "pull_rule": {"passes_neighbor_by_yards": PULL_PASS, "behind_him_by_yards": PULL_BEHIND, "lateral_yards": PULL_LATERAL, "within_seconds": PULL_BY / 10},
  "side_agreement_with_description": {"line_movement": acc(test, direction), "baseline_carrier_lateral_velocity_at_handoff": acc(test, lambda r: r["carrier_vy_at_handoff"]), "baseline_carrier_lateral_move_to_handoff": acc(test, lambda r: r["carrier_dy_to_handoff"]),
                                      "line_movement_agrees_with_carrier_velocity_at_handoff": round(float(np.mean([np.sign(direction(R[i])) == np.sign(R[i]["carrier_vy_at_handoff"]) for i in test])), 3),
                                      "line_movement_by_scheme": {g: acc([i for i in test if scheme(R[i]) == g], direction) for g in ("zone", "gap", "other")}, "carrier_velocity_by_scheme": {g: acc([i for i in test if scheme(R[i]) == g], lambda r: r["carrier_vy_at_handoff"]) for g in ("zone", "gap", "other")},
                                      "at_the_same_time": {"note": "라인은 1.0초의 흐름과 1.5초까지의 풀로 읽고 볼캐리어는 핸드오프(중앙값 1.3초) 때로 읽어 시각이 다르다. 같은 시각의 볼캐리어 좌우 속도와 비교한 값", "carrier_velocity_at_1s": acc(test, lambda r: r["carrier_vy_at_1s"]), "carrier_velocity_at_1_5s": acc(test, lambda r: r["carrier_vy_at_1_5s"]), "line_flow_only_at_1s": acc(test, lambda r: r["flow"])},
                                      "excluded_up_the_middle": int(sum(1 for i in test if R[i]["label"] == "up the middle")),
                                      "line_movement_by_label": by_label(test, direction), "carrier_velocity_by_label": by_label(test, lambda r: r["carrier_vy_at_handoff"])},
  "pull": {"share_of_plays": round(len(pull_plays) / len(test), 3), "side_agreement_with_description": round(float(np.mean(pull_ok)), 3), "n_with_side": len(pull_ok),
           "who": {k: int(sum(1 for i in pull_plays if who(R[i]["pulls"][0]) == k)) for k in ("backside_guard", "backside_tackle", "playside_guard", "center")}, "two_pullers": int(sum(1 for i in pull_plays if len(R[i]["pulls"]) > 1)),
           "time_of_passing_quantiles": [round(float(q), 1) for q in np.percentile([R[i]["pulls"][0][2] for i in pull_plays], [10, 25, 50, 75, 90])],
           "others_move_against_the_pull": round(float(np.mean([R[i]["flow"] * R[i]["pulls"][0][1] < 0 for i in pull_plays])), 3),
           "others_flow_toward_pull_quantiles": [round(float(q), 2) for q in np.percentile([R[i]["flow"] * R[i]["pulls"][0][1] for i in pull_plays], [10, 25, 50, 75, 90])]},
  "scheme_groups": groups,
  "crossing_point_from_description_label": {"n": int(len(real)), "error": round(float(np.mean(np.abs(est - real))), 2), "corr": round(float(np.corrcoef(est, real)[0, 1]), 3), "share_never_crossing": round(float(np.mean([not any(p[0] >= 0 for p in s["carrier"]["path"][s["handoff"]:]) for s, h in zip(S, held) if h])), 3)},
  "zone_flow_vs_crossing": {"corr_flow_and_crossing_width": round(float(np.corrcoef([abs(R[i]["flow"]) for i in zone], [abs(R[i]["cross"]) for i in zone])[0, 1]), 3),
                            "flow_abs_quantiles": [round(float(q), 2) for q in np.percentile([abs(R[i]["flow"]) for i in zone], [10, 25, 50, 75, 90])]}}
for k, v in out.items(): print(k, json.dumps(v, ensure_ascii=True) if not isinstance(v, str) else "...")
json.dump(out, open("params/run_scheme_stats.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
json.dump([{"g": s["g"], "p": s["p"], **({"scheme": scheme(r), "direction": float(np.sign(direction(r))), "flow": round(r["flow"], 2), "pulls": r["pulls"], "label": r["label"]} if r else {"scheme": None})} for s, r in zip(S, R)], open("data/derived/run_schemes.json", "w"))
