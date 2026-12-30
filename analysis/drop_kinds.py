"""롤아웃, 플레이 액션, 맡을 사람이 없는 블리츠에서 쿼터백과 수비수가 어떻게 움직이는지 잰다 (연구 그래프의 N54).

출처: data/bdb2023 (2021 시즌 1~8주 패스 플레이, 22명과 공의 궤적, PFF의 역할, 커버리지, 플레이 액션 표시).
나눔: 경기 번호를 차례로 세워 짝수 번째는 맞추는 절반(fit), 홀수 번째는 남긴 절반(held).
좌표: depth는 스크리미지 라인에서(쿼터백은 뒤로 +, 수비수는 수비 쪽 +), 옆은 스냅 때 자리에서 (왼쪽 롤아웃은 뒤집어 부른 쪽이 +).
사용법: python analysis/drop_kinds.py [자료 폴더의 부모, 기본 .] [--half=fit|held|all] [--out=파일]
"""
import json, sys
import numpy as np
import pyarrow.csv as pc

args = [a for a in sys.argv[1:] if not a.startswith("--")]
opt = dict(a[2:].split("=", 1) for a in sys.argv[1:] if a.startswith("--"))
HALF, SRC = opt.get("half", "fit"), f"{args[0] if args else '.'}/data/bdb2023"
opts = pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True)
plays = pc.read_csv(f"{SRC}/plays.csv", convert_options=opts)
keys = ["gameId", "playId", "offenseFormation", "dropBackType", "pff_playAction", "pff_passCoverage", "pff_passCoverageType"]
P = {(r[0], r[1]): r[2:] for r in zip(*(plays[k].to_pylist() for k in keys))}
games = sorted({g for g, _ in P})
mine = {g for i, g in enumerate(games) if HALF == "all" or (i % 2 == 0) == (HALF == "fit")}
pff = pc.read_csv(f"{SRC}/pffScoutingData.csv", convert_options=opts)
role = {}
for g, p, n, r in zip(*(pff[k].to_pylist() for k in ["gameId", "playId", "nflId", "pff_role"])):
    role.setdefault((g, p), {})[n] = r
ROLES = {"Cover-2": (2, ["flat_left", "hook_left", "hook_middle", "hook_right", "flat_right"]), "Cover-3": (3, ["curl_flat_left", "hook_left", "hook_right", "curl_flat_right"])}
SHOT, UNDER = ("SHOTGUN", "EMPTY", "PISTOL"), ("SINGLEBACK", "I_FORM", "JUMBO")

qbs, zones, blitz = [], [], []
for week in range(1, 9):
    t = pc.read_csv(f"{SRC}/week{week}.csv", convert_options=pc.ConvertOptions(null_values=["NA", ""], strings_can_be_null=True, include_columns=["gameId", "playId", "nflId", "frameId", "playDirection", "x", "y", "event"]))
    g, p, fr = (t[k].to_numpy() for k in ("gameId", "playId", "frameId"))
    nid = np.nan_to_num(t["nflId"].to_numpy(zero_copy_only=False), nan=-1).astype(np.int64)
    left = np.array(t["playDirection"].to_pylist()) == "left"
    x = np.where(left, 120 - t["x"].to_numpy(), t["x"].to_numpy())
    y = np.where(left, 160 / 3 - t["y"].to_numpy(), t["y"].to_numpy())
    ev = np.array(t["event"].to_pylist(), dtype=object)
    order = np.lexsort((fr, nid, p, g))
    g, p, fr, nid, x, y, ev = (a[order] for a in (g, p, fr, nid, x, y, ev))
    pk = g * 100000 + p
    b = np.r_[0, np.flatnonzero(np.diff(pk)) + 1, len(pk)]
    for s, e in zip(b[:-1], b[1:]):
        G, Pl = int(g[s]), int(p[s])
        if G not in mine or (G, Pl) not in P: continue
        form, dtype, pa, cov, covt = P[(G, Pl)]
        frs, evs, ids, xs, ys = fr[s:e], ev[s:e], nid[s:e], x[s:e], y[s:e]
        snap = frs[evs == "ball_snap"]; pas = frs[(evs == "pass_forward") | (evs == "autoevent_passforward")]
        sacked = np.isin(evs, ["qb_sack", "qb_strip_sack"]).any()
        if len(snap) == 0 or (len(pas) == 0 and not sacked): continue
        f0 = int(snap[0]); thrown = len(pas) > 0
        f1 = int(pas[0]) if thrown else int(frs[np.isin(evs, ["qb_sack", "qb_strip_sack"])][0])
        if not 5 <= f1 - f0 <= 80: continue
        b0 = (ids == -1) & (frs == f0)
        if b0.sum() != 1: continue
        bx, by, n = xs[b0][0], ys[b0][0], f1 - f0 + 1
        rl = role.get((G, Pl), {}); tr = {}
        for i in np.unique(ids):
            m = (ids == i) & (frs >= f0) & (frs <= f1)
            if i >= 0 and m.sum() == n: tr[int(i)] = np.c_[xs[m] - bx, -(ys[m] - by)]  # (앞으로, 오른쪽 +)
        qb = [i for i in tr if rl.get(i) == "Pass"]
        if len(qb) != 1: continue
        q, roles = tr[qb[0]], list(rl.values())
        rushers, blockers = [i for i in tr if rl.get(i) == "Pass Rush"], roles.count("Pass Block")
        press = None
        for i in rushers:
            k = np.flatnonzero(np.hypot(*(tr[i] - q).T) < 2)
            if len(k): press = min(press, int(k[0])) if press is not None else int(k[0])
        st = "shotgun" if form in SHOT else "underCenter" if form in UNDER else None
        kind = {"DESIGNED_ROLLOUT_RIGHT": "rollout", "DESIGNED_ROLLOUT_LEFT": "rollout", "TRADITIONAL": "play_action" if pa == 1 else "drop"}.get(dtype)
        if st and kind:
            sg = -1 if dtype == "DESIGNED_ROLLOUT_LEFT" else 1
            qbs.append({"kind": kind, "pa": pa, "style": st, "q": np.c_[-q[:, 0], sg * (q[:, 1] - q[0, 1])], "t": (n - 1) / 10, "thrown": thrown, "press": press is not None})
        if thrown and dtype == "TRADITIONAL" and st: blitz.append((roles.count("Pass Rush"), blockers, (n - 1) / 10, min([np.hypot(*(tr[i][-1] - q[-1])) for i in rushers], default=np.nan)))
        if thrown and dtype == "TRADITIONAL" and covt == "Zone" and cov in ROLES and 20 <= n - 1 <= 60:
            D = [i for i in tr if rl.get(i) == "Coverage"]
            if len(D) == 7:
                k, names = ROLES[cov]; by_depth = sorted(D, key=lambda i: -tr[i][20, 0])
                for i in by_depth[:k]: zones.append((pa, "deep", tr[i][:, 0], st))
                for nm, i in zip(names, sorted(by_depth[k:], key=lambda i: tr[i][20, 1])): zones.append((pa, "hook" if nm.startswith("hook") else "flat", tr[i][:, 0], st))

r2 = lambda v: round(float(v), 2)
q5 = lambda v: [r2(a) for a in np.percentile(v, [10, 25, 50, 75, 90])]
out = {"note": "2021 시즌 1~8주 패스 플레이에서 잰 모은 통계 (analysis/drop_kinds.py, 연구 그래프의 N54). 단위는 초, 야드. 분위수는 10/25/50/75/90%. path의 줄은 [시각, 스크리미지 라인 뒤의 깊이의 중앙값, 스냅 때 자리에서 옆으로 간 거리의 중앙값, 남은 드롭백의 수].", "half": HALF, "games": len(mine), "qb": {}, "zone_depth": {}, "zone_depth_shotgun": {}, "blitz": {}}
for kind in ("rollout", "play_action", "drop"):
    out["qb"][kind] = {}
    for st in ("shotgun", "underCenter"):
        d = [a for a in qbs if a["kind"] == kind and a["style"] == st]; th = [a for a in d if a["thrown"]]
        if len(d) < 20: out["qb"][kind][st] = {"n": len(d)}; continue
        path = [[k / 10, r2(np.median([a["q"][k, 0] for a in d if len(a["q"]) > k])), r2(np.median([a["q"][k, 1] for a in d if len(a["q"]) > k])), sum(len(a["q"]) > k for a in d)] for k in range(0, 46)]
        out["qb"][kind][st] = {"n": len(d), "throw_time": q5([a["t"] for a in th]), "side_at_throw": q5([a["q"][-1, 1] for a in th]), "depth_at_throw": q5([a["q"][-1, 0] for a in th]), "pressure_share": r2(np.mean([a["press"] for a in d])), "sack_share": r2(np.mean([not a["thrown"] for a in d])), "play_action_share": r2(np.mean([a["pa"] == 1 for a in d])), "path": [r for r in path if r[3] >= 30]}
for cls, key, styles in [(c, k, s) for c in ("hook", "flat", "deep") for k, s in (("zone_depth", None), ("zone_depth_shotgun", "shotgun"))]:
    rows = []
    for k in range(0, 31):
        a, c = ([v[k] for q, m, v, s in zones if q == w and m == cls and len(v) > k and styles in (None, s)] for w in (1, 0))
        if len(a) >= 50: rows.append([k / 10, r2(np.median(a)), r2(np.median(c)), r2(np.median(a) - np.median(c)), len(a), len(c)])
    out[key][cls] = rows
for nm, ok in (("unaccounted", lambda r, b: r > b), ("accounted", lambda r, b: r <= b), ("six_vs_five", lambda r, b: r == 6 and b == 5), ("five_vs_five", lambda r, b: r == 5 and b == 5), ("four_vs_five", lambda r, b: r == 4 and b == 5)):
    v = [t for r, b, t, near in blitz if ok(r, b)]; w = [near for r, b, t, near in blitz if ok(r, b) and near == near]; out["blitz"][nm] = {"n": len(v), "throw_time": q5(v), "rusher_at_throw": q5(w)} if len(v) >= 20 else {"n": len(v)}
if "out" in opt: json.dump(out, open(opt["out"], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
for kind, d in out["qb"].items():
    for st, v in d.items(): print(kind, st, {k: x for k, x in v.items() if k != "path"}); print("   ", [r for r in v.get("path", []) if round(r[0] * 10) % 5 == 0])
for cls, rows in [(f"{c} {k[11:]}", r) for k in ("zone_depth", "zone_depth_shotgun") for c, r in out[k].items()]: print(cls, [r for r in rows if round(r[0] * 10) % 5 == 0])
for k, v in out["blitz"].items(): print(k, v)
