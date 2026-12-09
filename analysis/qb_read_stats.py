"""QB 읽기 기초 통계: FTN 차팅과 nflverse play-by-play를 결합한다 (pyarrow만 사용)."""
import glob
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

PBP_COLS = ["game_id", "play_id", "play_type", "pass_attempt", "sack", "qb_scramble",
            "complete_pass", "interception", "epa", "air_yards", "yards_after_catch",
            "two_point_attempt"]
FTN_COLS = ["nflverse_game_id", "nflverse_play_id", "read_thrown", "n_blitzers",
            "n_pass_rushers", "is_play_action", "is_qb_out_of_pocket", "is_throw_away",
            "is_interception_worthy", "is_catchable_ball", "is_contested_ball"]

pbp = pa.concat_tables([pq.read_table(f, columns=PBP_COLS)
                        for f in sorted(glob.glob("data/nflverse/play_by_play_*.parquet"))])
ftn = pa.concat_tables([pq.read_table(f, columns=FTN_COLS)
                        for f in sorted(glob.glob("data/nflverse/ftn_charting_*.parquet"))],
                       promote_options="permissive")
ftn = ftn.rename_columns(["game_id", "play_id"] + FTN_COLS[2:])
ftn = ftn.set_column(1, "play_id", pc.cast(ftn["play_id"], pbp["play_id"].type))
t = pbp.join(ftn, keys=["game_id", "play_id"], join_type="inner")

# 실제로 공을 던진 플레이만: 색, 스크램블, 2점 시도 제외
mask = pc.and_(pc.equal(t["pass_attempt"], 1), pc.equal(pc.fill_null(t["sack"], 0), 0))
mask = pc.and_(mask, pc.equal(pc.fill_null(t["two_point_attempt"], 0), 0))
t = t.filter(mask)
print(f"joined pass attempts: {t.num_rows}")


def table(by, min_n=200):
    g = t.group_by(by).aggregate([
        ("epa", "count"), ("complete_pass", "mean"), ("interception", "mean"),
        ("epa", "mean"), ("air_yards", "mean"), ("is_interception_worthy", "mean"),
    ]).sort_by(by)
    total = sum(g["epa_count"].to_pylist())
    print(f"\n== by {by} ==")
    print(f"{by:>16} {'n':>7} {'share':>6} {'comp%':>6} {'int%':>5} {'intW%':>6} {'EPA':>6} {'air':>5}")
    for r in g.to_pylist():
        if r["epa_count"] < min_n:
            continue
        f = lambda v, s=1, d=1: "  n/a" if v is None else f"{v * s:.{d}f}"
        print(f"{str(r[by]):>16} {r['epa_count']:>7} {r['epa_count'] / total * 100:>5.1f}% "
              f"{f(r['complete_pass_mean'], 100):>6} {f(r['interception_mean'], 100):>5} "
              f"{f(r['is_interception_worthy_mean'], 100):>6} {f(r['epa_mean'], 1, 3):>6} "
              f"{f(r['air_yards_mean']):>5}")


for col in ["read_thrown", "n_blitzers", "n_pass_rushers", "is_play_action", "is_qb_out_of_pocket"]:
    table(col)
