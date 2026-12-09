"""data/bdb의 CSV를 parquet로 변환한다 (스트리밍, pyarrow만 사용)."""
import glob, os, time
import pyarrow as pa
import pyarrow.csv as pv
import pyarrow.parquet as pq

SRC, DST = "data/bdb", "data/bdb_parquet"
os.makedirs(DST, exist_ok=True)
for f in sorted(glob.glob(f"{SRC}/*.csv")):
    out = f"{DST}/{os.path.basename(f)[:-4]}.parquet"
    if os.path.exists(out):
        continue
    t0 = time.time()
    types = {"time": pa.string(), "event": pa.string()} if "tracking" in f else None
    reader = pv.open_csv(f, convert_options=pv.ConvertOptions(
        null_values=["NA", ""], strings_can_be_null=True, column_types=types),
        read_options=pv.ReadOptions(block_size=64 << 20))
    writer, n = None, 0
    for batch in reader:
        writer = writer or pq.ParquetWriter(out + ".tmp", batch.schema, compression="zstd")
        writer.write_batch(batch)
        n += batch.num_rows
    writer.close()
    os.replace(out + ".tmp", out)
    print(f"{os.path.basename(out)}: {n:,} rows, {os.path.getsize(out) / 1e6:.0f} MB, {time.time() - t0:.0f}s")
