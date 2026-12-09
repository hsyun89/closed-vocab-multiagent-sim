"""L0 운동 모델 보정: 포지션별 최고 속도, 가속/감속 한계, 횡가속 한계, 방향 전환 시 속도 유지율.

단위: 거리 야드, 속도 yd/s, 가속 yd/s^2. 트래킹은 10Hz.
"""
import glob, json
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

P = "data/bdb_parquet/"
DT = 0.1
GROUP = {"WR": "WR", "SLOT_WR": "WR", "TE": "TE", "G": "OL", "T": "OL", "C": "OL",
         "INTERIOR_LINE": "DL", "EDGE": "EDGE", "OLB": "LB", "MLB": "LB",
         "CB": "CB", "SLOT_CB": "CB", "HIGH_SAFETY": "S", "BOX_SAFETY": "S"}
NAMES = ["WR", "TE", "OL", "DL", "EDGE", "LB", "CB", "S"]


def key(g, p, n):
    assert p.max() < 10000 and n.max() < 100000
    return (g.astype(np.int64) * 10000 + p) * 100000 + n


def wrap(d):
    return (d + 180.0) % 360.0 - 180.0


# 선수-플레이별 포지션 그룹
pp = pq.read_table(P + "player_play.parquet", columns=["game_id", "play_id", "nfl_id", "lined_up_position"])
ppk = key(pp["game_id"].to_numpy(), pp["play_id"].to_numpy(), pp["nfl_id"].to_numpy())
ppg = np.array([NAMES.index(GROUP[v]) if v in GROUP else -1 for v in pp["lined_up_position"].to_pylist()], dtype=np.int8)
o = np.argsort(ppk); ppk, ppg = ppk[o], ppg[o]

ks, ss, ds = [], [], []
for f in sorted(glob.glob(P + "game_tracking_*.parquet")):
    t = pq.read_table(f, columns=["game_id", "play_id", "nfl_id", "time", "s", "dir"])
    k = key(t["game_id"].to_numpy(), t["play_id"].to_numpy(), t["nfl_id"].to_numpy())
    t = pa.table({"k": k, "time": t["time"], "s": t["s"], "dir": t["dir"]}).sort_by(
        [("k", "ascending"), ("time", "ascending")])
    ks.append(t["k"].to_numpy())
    ss.append(t["s"].to_numpy(zero_copy_only=False).astype(np.float32))
    ds.append(t["dir"].to_numpy(zero_copy_only=False).astype(np.float32))
    del t
k, s, d = np.concatenate(ks), np.concatenate(ss), np.concatenate(ds)
del ks, ss, ds
N = len(k)
i = np.clip(np.searchsorted(ppk, k), 0, len(ppk) - 1)
grp = np.where(ppk[i] == k, ppg[i], -1).astype(np.int8)
print(f"frames {N:,}  with position group {np.mean(grp >= 0) * 100:.1f}%")

out = {"units": {"distance": "yard", "speed": "yd/s", "accel": "yd/s^2"}, "groups": {}}

# 1) 플레이별 최고 속도
starts = np.flatnonzero(np.r_[True, k[1:] != k[:-1]])
s_ok = np.where(np.isfinite(s) & (s <= 12.5), s, 0)
pmax = np.maximum.reduceat(s_ok, starts)
pgrp, pid = grp[starts], k[starts] % 100000
print("\n== play max speed (yd/s) ==")
print(f"{'grp':>5} {'plays':>8} {'p50':>6} {'p90':>6} {'p99':>6} {'p99.9':>6}")
for gi, name in enumerate(NAMES):
    v = pmax[pgrp == gi]
    q = np.percentile(v, [50, 90, 99, 99.9])
    print(f"{name:>5} {len(v):>8} " + " ".join(f"{x:>6.2f}" for x in q))
    out["groups"][name] = {"play_max_speed": dict(zip(["p50", "p90", "p99", "p99_9"], map(float, np.round(q, 2))))}

# 2) 접선 가속 (0.4초 중앙 차분), 횡가속 = 속도 x 방향 변화율
W = 2
same = k[2 * W:] == k[:-2 * W]
sc = s[W:-W]
at = (s[2 * W:] - s[:-2 * W]) / (2 * W * DT)
om = np.abs(np.deg2rad(wrap(d[2 * W:] - d[:-2 * W]))) / (2 * W * DT)
alat = sc * om
gc = grp[W:-W]
ok = same & np.isfinite(at) & np.isfinite(alat) & (sc <= 12.5)
bins = np.arange(0, 12)
print("\n== envelopes by speed bin: p99 accel / p1 decel / p99 lateral (yd/s^2) ==")
for gi, name in enumerate(NAMES):
    m = ok & (gc == gi)
    sb, a_, l_ = sc[m], at[m], alat[m]
    b = np.digitize(sb, bins) - 1
    rows = []
    for bi in range(len(bins)):
        sel = b == bi
        if sel.sum() < 3000:
            continue
        rows.append((bi + 0.5, int(sel.sum()), *np.percentile(a_[sel], [99, 1]), np.percentile(l_[sel], 99)))
    r = np.array(rows)
    fit = r[r[:, 0] >= 1.5]
    slope, a0 = np.polyfit(fit[:, 0], fit[:, 2], 1)
    v0 = -a0 / slope
    lat = r[r[:, 0] >= 3.5]
    print(f"\n{name}: accel envelope a_max(s) = {a0:.2f} * (1 - s/{v0:.2f})")
    print("  s_mid " + " ".join(f"{x:>6.1f}" for x in r[:, 0]))
    print("  acc99 " + " ".join(f"{x:>6.2f}" for x in r[:, 2]))
    print("  dec01 " + " ".join(f"{x:>6.2f}" for x in r[:, 3]))
    print("  lat99 " + " ".join(f"{x:>6.2f}" for x in r[:, 4]))
    out["groups"][name].update({
        "accel_envelope": {"a0": round(float(a0), 2), "v0": round(float(v0), 2), "form": "a_max(s)=a0*(1-s/v0)"},
        "decel_p1_by_speed": {f"{x:.1f}": round(float(y), 2) for x, y in zip(r[:, 0], r[:, 3])},
        "lateral_accel_p99": round(float(np.median(lat[:, 4])), 2),
    })

# 3) 방향 전환 시 감속: 1초 창에서 진입 속도 대비 최저 속도
H = 5
c = np.arange(H, N - H, 5)
sel = (k[c - H] == k[c + H]) & (s[c - H] >= 5) & (s[c - H] <= 12.5) & (s[c + H] >= 2)
c = c[sel]
dth = np.abs(wrap(d[c + H] - d[c - H]))
smin = np.min(np.stack([s[c + j] for j in range(-H, H + 1)]), axis=0)
ratio = smin / s[c - H]
cg = grp[c]
edges = [0, 15, 30, 45, 60, 90, 120, 180]
mids = np.array([(edges[j] + edges[j + 1]) / 2 for j in range(len(edges) - 1)])
print("\n== cut speed retention: median(min speed in 1s window / entry speed), entry >= 5 yd/s ==")
print(f"{'grp':>5} " + " ".join(f"{edges[j]:>3}-{edges[j + 1]:<3}" for j in range(len(edges) - 1)))
for name, m in [(n_, cg == gi) for gi, n_ in enumerate(NAMES)] + [("ALL", cg >= 0)]:
    ok2 = m & np.isfinite(dth) & np.isfinite(ratio)
    med, cnt = [], []
    for j in range(len(edges) - 1):
        q = ok2 & (dth >= edges[j]) & (dth < edges[j + 1])
        cnt.append(int(q.sum()))
        med.append(np.median(ratio[q]) if q.sum() >= 300 else np.nan)
    med = np.array(med)
    print(f"{name:>5} " + " ".join(f"{x:>7.2f}" for x in med) + f"   n={cnt}")
    if name in out["groups"]:
        out["groups"][name]["cut_retention_by_angle_deg"] = {
            f"{edges[j]}-{edges[j + 1]}": (None if np.isnan(x) else round(float(x), 3)) for j, x in enumerate(med)}

# 4) 컴바인 기록과 경기 움직임의 관계
cr = pq.read_table(P + "combine_results.parquet", columns=["nfl_id", "forty", "three_cone", "short_shuttle"]).to_pydict()
uid, inv = np.unique(pid, return_inverse=True)
top = np.zeros(len(uid)); np.maximum.at(top, inv, pmax)
nplays = np.bincount(inv)
game_top = {int(u): t for u, t, n_ in zip(uid, top, nplays) if n_ >= 100}
# 선수별 횡가속 p99 (속도 4 yd/s 이상)
m = ok & (sc >= 4)
pl = (k[W:-W] % 100000)[m]; lv = alat[m]
o2 = np.argsort(pl, kind="stable"); pl, lv = pl[o2], lv[o2]
st = np.flatnonzero(np.r_[True, pl[1:] != pl[:-1]]); en = np.r_[st[1:], len(pl)]
game_lat = {int(pl[a]): float(np.percentile(lv[a:b], 99)) for a, b in zip(st, en) if b - a >= 5000}


def corr(xs, ys):
    x, y = np.array(xs, float), np.array(ys, float)
    return (np.corrcoef(x, y)[0, 1], len(x)) if len(x) >= 10 else (np.nan, len(x))


print("\n== combine vs game ==")
pairs = [(f, game_top[n_]) for n_, f in zip(cr["nfl_id"], cr["forty"]) if f and n_ in game_top]
r, n_ = corr(*zip(*pairs)); print(f"forty time vs game top speed: r={r:.2f} (n={n_})")
x, y = np.array(pairs).T
sl, ic = np.polyfit(36.576 / x / 0.9144, y, 1)  # 40yd 평균 속도(yd/s) -> 경기 최고 속도
print(f"  game_top_speed = {sl:.2f} * (40/forty) + {ic:.2f}")
out["combine_link"] = {"top_speed_from_forty": {"slope": round(float(sl), 3), "intercept": round(float(ic), 3),
                                               "form": "v_top = slope*(40/forty_sec) + intercept", "r": round(float(r), 2), "n": n_}}
for col in ("three_cone", "short_shuttle"):
    pr = [(f, game_lat[n_]) for n_, f in zip(cr["nfl_id"], cr[col]) if f and n_ in game_lat]
    r, n_ = corr(*zip(*pr)); print(f"{col} time vs game lateral accel p99: r={r:.2f} (n={n_})")
    out["combine_link"][f"{col}_vs_lateral_accel"] = {"r": None if np.isnan(r) else round(float(r), 2), "n": n_}

json.dump(out, open("params/l0_kinematics.json", "w"), indent=2)
print("\nwrote params/l0_kinematics.json")
