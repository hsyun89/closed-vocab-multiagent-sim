// 볼캐리어의 방향 고르기를 실제 런에서 배우는 후보들 (N15). 바꿔 끼우는 것은 "지금 달리는 방향에서 몇 도 틀지" 하나다.
//   straight: 틀지 않는다 (기준선)   linear: 특징의 선형 결합 (능형 회귀)
//   knn: 가장 비슷한 실제 장면 k개의 평균   mlp: 은닉층 둘인 작은 신경망 (역전파를 손으로 짬)
// 배우는 값은 "지금 달리는 방향과 0.5초 뒤까지 실제로 간 방향의 각도"다. 특징은 볼캐리어가 달리는 방향을 앞으로 둔 좌표로 적는다.
import type { Vec } from "./types.ts";
import { chooseHeading, DEFAULT_RUN_RULE, type CarrierPolicy, type RunRule } from "./run.ts";
import type { LabPlay } from "./run_lab.ts";

export const N_DEF = 6, N_BLK = 4, N_FEAT = 5 + N_DEF * 5 + N_BLK * 2, AHEAD = 5, MAX_TURN = Math.PI / 2;
export interface Scene { pos: Vec; vel: Vec; defenders: { pos: Vec; vel: Vec; engaged: boolean }[]; blockers: Vec[]; xMin: number; xMax: number }
const headingOf = (vel: Vec) => (Math.hypot(vel.x, vel.y) > 0.5 ? Math.atan2(vel.x, vel.y) : 0);

/** 장면 하나의 특징 43개. 앞: 달리는 방향, 옆: 그 오른쪽. */
export function carrierFeatures(s: Scene): Float64Array {
  const out = new Float64Array(N_FEAT), h = headingOf(s.vel), fx = Math.sin(h), fy = Math.cos(h), lx = Math.cos(h), ly = -Math.sin(h);
  const dl = s.pos.x - s.xMin, dr = s.xMax - s.pos.x;
  out[0] = Math.hypot(s.vel.x, s.vel.y); out[1] = Math.sin(h); out[2] = Math.cos(h); out[3] = s.pos.y;
  out[4] = Math.min(dl, dr, 30) * (dr < dl ? 1 : -1); // 가까운 사이드라인까지의 거리. 오른쪽이 가까우면 +, 왼쪽이면 -
  const near = <T,>(xs: T[], p: (x: T) => Vec, n: number) => xs.map((x) => ({ x, d: Math.hypot(p(x).x - s.pos.x, p(x).y - s.pos.y) })).sort((a, b) => a.d - b.d).slice(0, n).map((o) => o.x);
  near(s.defenders, (d) => d.pos, N_DEF).forEach((d, i) => {
    const rx = d.pos.x - s.pos.x, ry = d.pos.y - s.pos.y, vx = d.vel.x - s.vel.x, vy = d.vel.y - s.vel.y, o = 5 + i * 5;
    out[o] = rx * fx + ry * fy; out[o + 1] = rx * lx + ry * ly; out[o + 2] = vx * fx + vy * fy; out[o + 3] = vx * lx + vy * ly; out[o + 4] = d.engaged ? 1 : 0;
  });
  near(s.blockers, (b) => b, N_BLK).forEach((b, i) => { const rx = b.x - s.pos.x, ry = b.y - s.pos.y, o = 5 + N_DEF * 5 + i * 2; out[o] = rx * fx + ry * fy; out[o + 1] = rx * lx + ry * ly; });
  return out;
}
/** 좌우를 뒤집은 장면의 특징: 옆 성분과 방향의 sin, 사이드라인의 부호가 바뀐다. */
export function mirrored(f: Float64Array): Float64Array {
  const out = Float64Array.from(f); out[1] = -f[1]; out[4] = -f[4];
  for (let i = 0; i < N_DEF; i++) { out[5 + i * 5 + 1] = -f[5 + i * 5 + 1]; out[5 + i * 5 + 3] = -f[5 + i * 5 + 3]; }
  for (let i = 0; i < N_BLK; i++) out[5 + N_DEF * 5 + i * 2 + 1] = -f[5 + N_DEF * 5 + i * 2 + 1];
  return out;
}
const velAt = (p: Vec[], k: number): Vec => { const a = Math.min(k, p.length - 1); return a === 0 ? { x: 0, y: 0 } : { x: (p[a].x - p[a - 1].x) / 0.1, y: (p[a].y - p[a - 1].y) / 0.1 }; };
const at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
/** 실제 플레이의 프레임 k에서 다른 21명의 상태. 붙었는지는 엔진의 정의처럼 블로커가 contact 안에 있는가로 본다. */
export function othersAt(pl: LabPlay, k: number, contact: number): Pick<Scene, "defenders" | "blockers" | "xMin" | "xMax"> {
  const blockers = pl.off.map((o) => at(o.p, k));
  return { blockers, xMin: pl.s.left, xMax: pl.s.right, defenders: pl.def.map((d) => { const pos = at(d.p, k); return { pos, vel: velAt(d.p, k), engaged: blockers.some((b) => Math.hypot(b.x - pos.x, b.y - pos.y) < contact) }; }) };
}
/** 배울 장면들: 핸드오프부터 첫 접촉까지, 0.5초 뒤의 자리가 있는 프레임. y는 틀어야 했던 각도(라디안, 오른쪽 +, ±90도에서 자름). */
export function scenesOf(plays: LabPlay[], contact: number): { X: Float64Array[]; y: number[]; play: number[] } {
  const X: Float64Array[] = [], y: number[] = [], play: number[] = [];
  plays.forEach((pl, n) => {
    for (let k = pl.s.handoff; k < pl.stop && k + AHEAD < pl.car.length; k++) {
      const pos = pl.car[k], vel = velAt(pl.car, k), dx = pl.car[k + AHEAD].x - pos.x, dy = pl.car[k + AHEAD].y - pos.y;
      if (Math.hypot(dx, dy) < 0.5) continue; // 거의 서 있던 장면은 방향이 정해지지 않는다
      let a = Math.atan2(dx, dy) - headingOf(vel); while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI;
      X.push(carrierFeatures({ pos, vel, ...othersAt(pl, k, contact) })); y.push(Math.max(-MAX_TURN, Math.min(MAX_TURN, a))); play.push(n);
    }
  });
  return { X, y, play };
}

// ---- 모델 ----
export interface CarrierModel { kind: "straight" | "linear" | "knn" | "mlp" | "rule"; mean?: number[]; std?: number[]; split?: string; contact?: number; // split, contact: 어느 나눔의 맞추는 절반에서, "붙었다"의 거리를 얼마로 두고 배웠는가
  w?: number[]; b?: number;                       // linear
  k?: number; X?: Float32Array; y?: Float32Array; // knn (표준화한 특징의 표. 실제 장면이므로 저장소에 넣지 않는다)
  layers?: { W: number[][]; b: number[] }[] }     // mlp (마지막 층은 선형)
export function standardizer(X: Float64Array[]) {
  const n = X.length, mean = new Array(N_FEAT).fill(0), std = new Array(N_FEAT).fill(0);
  for (const x of X) for (let j = 0; j < N_FEAT; j++) mean[j] += x[j] / n;
  for (const x of X) for (let j = 0; j < N_FEAT; j++) std[j] += (x[j] - mean[j]) ** 2 / n;
  return { mean, std: std.map((s) => (s < 1e-12 ? 1 : Math.sqrt(s))) }; // 값이 하나뿐인 특징은 나누지 않는다 (반올림 때문에 분산이 정확히 0이 되지 않는다)
}
const zOf = (m: CarrierModel, x: Float64Array) => { const z = new Float64Array(N_FEAT); for (let j = 0; j < N_FEAT; j++) z[j] = (x[j] - m.mean![j]) / m.std![j]; return z; };
export function predict(m: CarrierModel, x: Float64Array): number {
  if (m.kind === "straight") return 0;
  const z = zOf(m, x);
  let out = 0;
  if (m.kind === "linear") { out = m.b!; for (let j = 0; j < N_FEAT; j++) out += m.w![j] * z[j]; }
  else if (m.kind === "knn") {
    const k = m.k!, n = m.y!.length, X = m.X!, bestD = new Float64Array(k).fill(Infinity), bestI = new Int32Array(k).fill(-1);
    for (let i = 0; i < n; i++) {
      let d = 0; const o = i * N_FEAT, lim = bestD[k - 1];
      for (let j = 0; j < N_FEAT && d < lim; j++) { const t = X[o + j] - z[j]; d += t * t; }
      if (d < lim) { let p = k - 1; while (p > 0 && bestD[p - 1] > d) { bestD[p] = bestD[p - 1]; bestI[p] = bestI[p - 1]; p--; } bestD[p] = d; bestI[p] = i; }
    }
    let c = 0; for (let p = 0; p < k; p++) if (bestI[p] >= 0) { out += m.y![bestI[p]]; c++; }
    out = c ? out / c : 0;
  } else {
    let a: ArrayLike<number> = z;
    m.layers!.forEach((L, li) => { const nx = new Float64Array(L.b.length); for (let i = 0; i < L.b.length; i++) { let s = L.b[i]; const w = L.W[i]; for (let j = 0; j < w.length; j++) s += w[j] * a[j]; nx[i] = li < m.layers!.length - 1 ? Math.tanh(s) : s; } a = nx; });
    out = a[0];
  }
  return Math.max(-MAX_TURN, Math.min(MAX_TURN, out));
}
/** 엔진에 끼우는 꼴. 붙었는지는 엔진이 주는 값을 쓴다. */
/**
 * 배운 각도를 엔진에 넣을 때 곱하는 값. 배우는 것은 "0.5초 뒤까지 간 방향"의 각도인데 엔진은 받은 방향을 0.1초 한 걸음에 다 돈다.
 * 꾸준히 도는 길에서 그 각도는 0.30 × 각속도(현의 가운데가 0.25초 뒤, 속도는 0.05초 전의 것)이고 한 걸음에 돌아야 하는 각도는 0.1 × 각속도이므로 1/3이다.
 * 자료에 맞춘 값이 아니다. N15의 측정 코드 검수에서 나와, 결과를 재기 전에 넣었다 (곱하지 않으면 배운 대로 정확히 내는 후보가 세 배 빨리 돈다).
 */
export const TURN_GAIN = 1 / 3;
export const policyOf = (m: CarrierModel, rule?: RunRule): CarrierPolicy => m.kind === "rule"
  // 지금의 규칙(K1)을 같은 자리에 끼운 것: 0.1초마다 한 번 묻는다. 엔진의 기본 길(0.02초마다 물음)과 견주려고 둔다
  ? (c, defenders, _b, xMin, xMax) => { const d = chooseHeading(c, defenders, rule ?? DEFAULT_RUN_RULE, xMin, xMax), t = Math.atan2(d.x, d.y) - headingOf(c.vel); return Math.atan2(Math.sin(t), Math.cos(t)); }
  : (c, defenders, blockers, xMin, xMax) => TURN_GAIN * predict(m, carrierFeatures({ pos: c.pos, vel: c.vel, defenders: defenders.map((d) => ({ pos: d.pos, vel: d.vel, engaged: !!d.engaged })), blockers, xMin, xMax }));

// ---- 맞추기 ----
/** 능형 회귀: 표준화한 특징에서 (XᵀX + λI) w = Xᵀ(y - 평균). */
export function fitLinear(X: Float64Array[], y: number[], lambda = 1): CarrierModel {
  const { mean, std } = standardizer(X), n = X.length, p = N_FEAT, b = y.reduce((s, v) => s + v, 0) / n;
  const A = Array.from({ length: p }, (_, i) => { const r = new Array(p + 1).fill(0); r[i] = lambda; return r; });
  for (let r = 0; r < n; r++) { const z = new Float64Array(p); for (let j = 0; j < p; j++) z[j] = (X[r][j] - mean[j]) / std[j]; for (let i = 0; i < p; i++) { const zi = z[i], Ai = A[i]; for (let j = 0; j < p; j++) Ai[j] += zi * z[j]; Ai[p] += zi * (y[r] - b); } }
  for (let i = 0; i < p; i++) { // 가우스 소거 (부분 피벗)
    let piv = i; for (let r = i + 1; r < p; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]];
    for (let r = 0; r < p; r++) if (r !== i) { const f = A[r][i] / A[i][i]; if (f) for (let j = i; j <= p; j++) A[r][j] -= f * A[i][j]; }
  }
  return { kind: "linear", mean, std, w: A.map((r, i) => r[p] / r[i]), b };
}
export function fitKnn(X: Float64Array[], y: number[], k = 20): CarrierModel {
  const { mean, std } = standardizer(X), T = new Float32Array(X.length * N_FEAT);
  X.forEach((x, r) => { for (let j = 0; j < N_FEAT; j++) T[r * N_FEAT + j] = (x[j] - mean[j]) / std[j]; });
  return { kind: "knn", mean, std, k, X: T, y: Float32Array.from(y) };
}
/** 작은 신경망 (43 → 32 → 32 → 1, tanh). Adam, 묶음 256. valid로 일찍 멈춘다(좋아지지 않은 지 8번이면). random은 0~1의 난수. */
export function fitMlp(X: Float64Array[], y: number[], valid: { X: Float64Array[]; y: number[] }, random: () => number, hidden = [32, 32], epochs = 80, lr = 1e-3): { model: CarrierModel; log: { epoch: number; train: number; valid: number }[] } {
  const { mean, std } = standardizer(X), sizes = [N_FEAT, ...hidden, 1], gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const Z = X.map((x) => { const z = new Float64Array(N_FEAT); for (let j = 0; j < N_FEAT; j++) z[j] = (x[j] - mean[j]) / std[j]; return z; });
  let layers = sizes.slice(1).map((n, l) => ({ W: Array.from({ length: n }, () => Array.from({ length: sizes[l] }, () => gauss() / Math.sqrt(sizes[l]))), b: new Array(n).fill(0) }));
  const zeros = () => layers.map((L) => ({ W: L.W.map((r) => r.map(() => 0)), b: L.b.map(() => 0) }));
  const m1 = zeros(), m2 = zeros(); let step = 0;
  const model = (): CarrierModel => ({ kind: "mlp", mean, std, layers: layers.map((L) => ({ W: L.W.map((r) => [...r]), b: [...L.b] })) });
  const mse = (m: CarrierModel, A: Float64Array[], t: number[]) => A.reduce((s, x, i) => s + (predict(m, x) - t[i]) ** 2, 0) / A.length;
  const order = Z.map((_, i) => i), log: { epoch: number; train: number; valid: number }[] = [];
  let best = model(), bestV = Infinity, stale = 0;
  for (let ep = 1; ep <= epochs; ep++) {
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    for (let s = 0; s < order.length; s += 256) {
      const batch = order.slice(s, s + 256), g = zeros();
      for (const r of batch) {
        const acts: Float64Array[] = [Z[r]];
        layers.forEach((L, li) => { const a = acts[li], nx = new Float64Array(L.b.length); for (let i = 0; i < L.b.length; i++) { let t = L.b[i]; const w = L.W[i]; for (let j = 0; j < w.length; j++) t += w[j] * a[j]; nx[i] = li < layers.length - 1 ? Math.tanh(t) : t; } acts.push(nx); });
        let delta = Float64Array.from([2 * (acts[layers.length][0] - y[r]) / batch.length]);
        for (let li = layers.length - 1; li >= 0; li--) {
          const a = acts[li], L = layers[li], prev = new Float64Array(a.length);
          for (let i = 0; i < L.b.length; i++) { const d = delta[i]; g[li].b[i] += d; const gw = g[li].W[i], w = L.W[i]; for (let j = 0; j < a.length; j++) { gw[j] += d * a[j]; prev[j] += d * w[j]; } }
          if (li > 0) for (let j = 0; j < a.length; j++) prev[j] *= 1 - a[j] * a[j];
          delta = prev;
        }
      }
      step++;
      const upd = (w: number, gr: number, a: { v: number }, b: { v: number }) => { a.v = 0.9 * a.v + 0.1 * gr; b.v = 0.999 * b.v + 0.001 * gr * gr; return w - lr * (a.v / (1 - 0.9 ** step)) / (Math.sqrt(b.v / (1 - 0.999 ** step)) + 1e-8); };
      layers.forEach((L, li) => {
        for (let i = 0; i < L.b.length; i++) {
          { const a = { v: m1[li].b[i] }, b = { v: m2[li].b[i] }; L.b[i] = upd(L.b[i], g[li].b[i], a, b); m1[li].b[i] = a.v; m2[li].b[i] = b.v; }
          for (let j = 0; j < L.W[i].length; j++) { const a = { v: m1[li].W[i][j] }, b = { v: m2[li].W[i][j] }; L.W[i][j] = upd(L.W[i][j], g[li].W[i][j], a, b); m1[li].W[i][j] = a.v; m2[li].W[i][j] = b.v; }
        }
      });
    }
    const cur = model(), v = mse(cur, valid.X, valid.y);
    log.push({ epoch: ep, train: +mse(cur, X, y).toFixed(5), valid: +v.toFixed(5) });
    if (v < bestV - 1e-6) { bestV = v; best = cur; stale = 0; } else if (++stale >= 8) break;
  }
  return { model: best, log };
}
