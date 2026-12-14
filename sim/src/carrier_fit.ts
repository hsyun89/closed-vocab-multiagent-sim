// 배우는 볼캐리어 후보(N15)를 맞추고 잰다. 맞추는 절반(경기 단위 나눔)에서만 배우고, 검증용 절반은 --eval을 줄 때만 본다.
//   node src/carrier_fit.ts --out=폴더 [--rule=파일]              K2 선형, K3 가장 비슷한 장면, K4 작은 신경망을 맞춰 폴더에 쓴다
//   node src/carrier_fit.ts --eval --models=폴더 [--rule=파일]    검증용 절반에서 한 걸음의 각도 오차와 자기 지표(다른 21명은 실제 궤적)를 잰다
// 모델 파일: linear.json, mlp.json (값만), knn.json + knn.bin (실제 장면의 표라서 저장소에 넣지 않는다).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rng } from "./protection.ts";
import { mean } from "./realroutes.ts";
import { loadRunPlays, lossCar, straightCarrierError } from "./run_lab.ts";
import { fitKnn, fitLinear, fitMlp, mirrored, N_FEAT, policyOf, predict, scenesOf, TURN_GAIN, type CarrierModel } from "./carrier_learn.ts";

export function loadCarrierModel(file: string): CarrierModel {
  if (file === "straight" || file === "rule") return { kind: file };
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
    const tag = { split: "game", contact: rule.contact }; // 어느 절반에서, "붙었다"의 거리를 얼마로 두고 배웠는지 모델에 적어 둔다
    const lin = { ...fitLinear(A.X, A.y, 1), ...tag }; writeFileSync(`${dir}/linear.json`, JSON.stringify(lin) + "\n");
    const knn = fitKnn(A.X, A.y, 20), table = new Float32Array(knn.X!.length + knn.y!.length); table.set(knn.X!); table.set(knn.y!, knn.X!.length);
    writeFileSync(`${dir}/knn.bin`, Buffer.from(table.buffer)); writeFileSync(`${dir}/knn.json`, JSON.stringify({ kind: "knn", ...tag, mean: knn.mean, std: knn.std, k: knn.k, n: knn.y!.length }) + "\n");
    const { model: mlp, log } = fitMlp(T.X, T.y, V, rng(20261214)); Object.assign(mlp, tag); writeFileSync(`${dir}/mlp.json`, JSON.stringify(mlp) + "\n");
    const rmse = (m: CarrierModel, s: { X: Float64Array[]; y: number[] }) => deg(Math.sqrt(mean(s.X.map((x, i) => (predict(m, x) - s.y[i]) ** 2))));
    console.log(`신경망: ${log.length}번 돌고 멈춤. 떼어 둔 10%에서 각도 오차 ${rmse(mlp, V)}도 (틀지 않음 ${rmse({ kind: "straight" }, V)}도, 선형 ${rmse(lin, V)}도. 선형은 그 10%도 보고 맞춘 것)`);
    writeFileSync(`${dir}/fit_log.json`, JSON.stringify({ n_plays: fit.length, n_scenes: A.X.length / 2, mlp_log: log }, null, 1) + "\n");
  } else {
    const dir = arg("models")!, held = all.filter((p) => p.heldOut), H = scenesOf(held, rule.contact), rows: Record<string, unknown>[] = [];
    const names = arg("only")?.split(",") ?? ["straight", "rule", "linear", "knn", "mlp"];
    for (const n of names) if (n !== "straight" && n !== "rule" && !existsSync(`${dir}/${n}.json`)) throw new Error(`모델 파일이 없음: ${dir}/${n}.json`);
    console.log(`검증용 절반 ${held.length}개 플레이, 장면 ${H.X.length}개`);
    console.log(`자기 지표 (볼캐리어만 돌린 위치 오차, 야드): 핸드오프 때의 속도 그대로 직진 ${straightCarrierError(held).toFixed(3)}, 규칙(K1, 엔진의 기본 길: 0.02초마다 물음) ${lossCar(rule, held).toFixed(3)}. 아래 표의 rule은 같은 규칙을 배운 후보와 같은 자리(0.1초마다)에 끼운 것`);
    for (const n of names) {
      const m = loadCarrierModel(n === "straight" || n === "rule" ? n : `${dir}/${n}.json`);
      if (m.contact !== undefined && m.contact !== rule.contact) throw new Error(`${n}: 배울 때의 contact(${m.contact})와 잴 때의 contact(${rule.contact})가 다름`);
      // 한 걸음의 각도 오차는 배운 후보와 직진에서만 뜻이 있다 (규칙은 0.5초 뒤까지의 각도를 내지 않는다)
      const err = n === "rule" ? [] : H.X.map((x, i) => predict(m, x) - H.y[i]);
      const row = { model: n, angle_rmse_deg: err.length ? deg(Math.sqrt(mean(err.map((e) => e * e)))) : null, angle_mae_deg: err.length ? deg(mean(err.map(Math.abs))) : null, own_error_yd: +lossCar(rule, held, policyOf(m, rule)).toFixed(3) };
      rows.push(row); console.log(JSON.stringify(row));
    }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ split: "game", set: "held", rule_file: arg("rule") ?? "params/run_play.json", models: dir, contact: rule.contact, turn_gain: TURN_GAIN, n_plays: held.length, n_scenes: H.X.length, straight_at_handoff_velocity: +straightCarrierError(held).toFixed(3), rule: +lossCar(rule, held).toFixed(3), rows }, null, 1) + "\n");
  }
}
