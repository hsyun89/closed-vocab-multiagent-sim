// 배우는 볼캐리어 후보(N15)를 맞추고 잰다. 맞추는 절반(경기 단위 나눔)에서만 배우고, 검증용 절반은 --eval을 줄 때만 본다.
//   node src/carrier_fit.ts --out=폴더 [--rule=파일]              K2 선형, K3 가장 비슷한 장면, K4 작은 신경망을 맞춰 폴더에 쓴다
//   node src/carrier_fit.ts --eval --models=폴더 [--rule=파일]    검증용 절반에서 한 걸음의 각도 오차와 자기 지표(다른 21명은 실제 궤적)를 잰다
// 모델 파일: linear.json, mlp.json (값만), knn.json + knn.bin (실제 장면의 표라서 저장소에 넣지 않는다).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rng } from "./protection.ts";
import { mean } from "./realroutes.ts";
import { loadRunPlays, lossCar, straightCarrierError } from "./run_lab.ts";
import { fitKnn, fitLinear, fitMlp, mirrored, N_FEAT, policyOf, predict, scenesOf, type CarrierModel } from "./carrier_learn.ts";

export function loadCarrierModel(file: string): CarrierModel {
  if (file === "straight") return { kind: "straight" };
  const m = JSON.parse(readFileSync(file, "utf8")) as CarrierModel & { table?: string; n?: number };
  if (m.kind === "knn") { const buf = readFileSync(file.replace(/\.json$/, ".bin")), all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4), n = m.n!; m.X = all.subarray(0, n * N_FEAT); m.y = all.subarray(n * N_FEAT); }
  return m;
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/carrier_fit.ts")) {
  const { loadRule } = await import("./measure.ts");
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const rule = loadRule(arg("rule")), all = loadRunPlays("game"), deg = (x: number) => +((x * 180) / Math.PI).toFixed(2);
  if (!process.argv.includes("--eval")) {
    const dir = arg("out")!; mkdirSync(dir, { recursive: true });
    const fit = all.filter((p) => !p.heldOut), tr = fit.filter((_, i) => i % 10 !== 9), va = fit.filter((_, i) => i % 10 === 9);
    const aug = (s: { X: Float64Array[]; y: number[] }) => ({ X: [...s.X, ...s.X.map(mirrored)], y: [...s.y, ...s.y.map((v) => -v)] });
    const A = aug(scenesOf(fit, rule.contact)), T = aug(scenesOf(tr, rule.contact)), V = scenesOf(va, rule.contact);
    console.log(`맞추는 절반 ${fit.length}개 플레이, 장면 ${A.X.length / 2}개 (좌우를 뒤집어 ${A.X.length}개). 틀어야 했던 각도의 표준편차 ${deg(Math.sqrt(mean(A.y.map((v) => v * v))))}도`);
    const lin = fitLinear(A.X, A.y, 1); writeFileSync(`${dir}/linear.json`, JSON.stringify(lin) + "\n");
    const knn = fitKnn(A.X, A.y, 20), table = new Float32Array(knn.X!.length + knn.y!.length); table.set(knn.X!); table.set(knn.y!, knn.X!.length);
    writeFileSync(`${dir}/knn.bin`, Buffer.from(table.buffer)); writeFileSync(`${dir}/knn.json`, JSON.stringify({ kind: "knn", mean: knn.mean, std: knn.std, k: knn.k, n: knn.y!.length }) + "\n");
    const { model: mlp, log } = fitMlp(T.X, T.y, V, rng(20261214)); writeFileSync(`${dir}/mlp.json`, JSON.stringify(mlp) + "\n");
    const rmse = (m: CarrierModel, s: { X: Float64Array[]; y: number[] }) => deg(Math.sqrt(mean(s.X.map((x, i) => (predict(m, x) - s.y[i]) ** 2))));
    console.log(`신경망: ${log.length}번 돌고 멈춤. 떼어 둔 10%에서 각도 오차 ${rmse(mlp, V)}도 (틀지 않음 ${rmse({ kind: "straight" }, V)}도, 선형 ${rmse(lin, V)}도. 선형은 그 10%도 보고 맞춘 것)`);
    writeFileSync(`${dir}/fit_log.json`, JSON.stringify({ n_plays: fit.length, n_scenes: A.X.length / 2, mlp_log: log }, null, 1) + "\n");
  } else {
    const dir = arg("models")!, held = all.filter((p) => p.heldOut), H = scenesOf(held, rule.contact), rows: Record<string, unknown>[] = [];
    const names = (arg("only")?.split(",") ?? ["straight", "linear", "knn", "mlp"]).filter((n) => n === "straight" || existsSync(`${dir}/${n}.json`));
    console.log(`검증용 절반 ${held.length}개 플레이, 장면 ${H.X.length}개`);
    console.log(`자기 지표 (볼캐리어만 돌린 위치 오차, 야드): 핸드오프 때의 속도 그대로 직진 ${straightCarrierError(held).toFixed(3)}, 규칙(K1) ${lossCar(rule, held).toFixed(3)}`);
    for (const n of names) {
      const m = loadCarrierModel(n === "straight" ? n : `${dir}/${n}.json`), err = H.X.map((x, i) => predict(m, x) - H.y[i]);
      const row = { model: n, angle_rmse_deg: deg(Math.sqrt(mean(err.map((e) => e * e)))), angle_mae_deg: deg(mean(err.map(Math.abs))), own_error_yd: +lossCar(rule, held, policyOf(m)).toFixed(3) };
      rows.push(row); console.log(JSON.stringify(row));
    }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ split: "game", set: "held", n_plays: held.length, n_scenes: H.X.length, straight_at_handoff_velocity: +straightCarrierError(held).toFixed(3), rule: +lossCar(rule, held).toFixed(3), rows }, null, 1) + "\n");
  }
}
