import test from "node:test";
import assert from "node:assert/strict";
import { carrierFeatures, fitKnn, fitLinear, fitMlp, mirrored, N_FEAT, predict, type Scene } from "../src/carrier_learn.ts";
import { rng } from "../src/protection.ts";
import { simulateRun, type RunInput } from "../src/run.ts";

const scene = (r: () => number): Scene => ({ pos: { x: 10 * r() - 5, y: 4 * r() - 3 }, vel: { x: 4 * r() - 2, y: 2 + 4 * r() }, xMin: -20, xMax: 30,
  defenders: Array.from({ length: 11 }, () => ({ pos: { x: 30 * r() - 15, y: 12 * r() - 2 }, vel: { x: 4 * r() - 2, y: 4 * r() - 2 }, engaged: r() < 0.3 })),
  blockers: Array.from({ length: 6 }, () => ({ x: 20 * r() - 10, y: 4 * r() - 1 })) });
const flip = (s: Scene): Scene => ({ pos: { x: -s.pos.x, y: s.pos.y }, vel: { x: -s.vel.x, y: s.vel.y }, xMin: -s.xMax, xMax: -s.xMin,
  defenders: s.defenders.map((d) => ({ pos: { x: -d.pos.x, y: d.pos.y }, vel: { x: -d.vel.x, y: d.vel.y }, engaged: d.engaged })), blockers: s.blockers.map((b) => ({ x: -b.x, y: b.y })) });

test("배우는 볼캐리어: 좌우를 뒤집은 장면의 특징은 특징을 뒤집은 것과 같다", () => {
  const r = rng(1);
  for (let i = 0; i < 50; i++) { const s = scene(r), a = carrierFeatures(flip(s)), b = mirrored(carrierFeatures(s)); for (let j = 0; j < N_FEAT; j++) assert.ok(Math.abs(a[j] - b[j]) < 1e-9, `특징 ${j}`); }
});
test("배우는 볼캐리어: 가장 가까운 수비수가 바로 앞 2야드에 있으면 앞 2, 옆 0", () => {
  const f = carrierFeatures({ pos: { x: 0, y: 0 }, vel: { x: 3, y: 0 }, xMin: -20, xMax: 20, defenders: [{ pos: { x: 2, y: 0 }, vel: { x: 3, y: 0 }, engaged: true }, { pos: { x: 0, y: 9 }, vel: { x: 0, y: 0 }, engaged: false }], blockers: [{ x: 0, y: -1 }] });
  assert.ok(Math.abs(f[5] - 2) < 1e-9 && Math.abs(f[6]) < 1e-9 && Math.abs(f[7]) < 1e-9 && f[9] === 1);
  assert.ok(Math.abs(f[11] + 9) < 1e-9, "왼쪽(위쪽)의 수비수는 옆 -9"); // 오른쪽으로 달릴 때 위쪽은 왼쪽이다
});
test("배우는 볼캐리어: 선형 모델과 신경망이 만든 관계를 되찾는다", () => {
  const r = rng(2), X = Array.from({ length: 3000 }, () => carrierFeatures(scene(r))), lin = (x: Float64Array) => 0.05 * x[6] - 0.03 * x[1], y = X.map(lin);
  const m = fitLinear(X, y, 1e-6), e = Math.sqrt(X.reduce((s, x, i) => s + (predict(m, x) - y[i]) ** 2, 0) / X.length);
  assert.ok(e < 1e-3, `선형 오차 ${e}`);
  const y2 = X.map((x) => 0.4 * Math.tanh(x[6] / 5)), base = Math.sqrt(y2.reduce((s, v) => s + v * v, 0) / y2.length);
  const { model } = fitMlp(X.slice(0, 2500), y2.slice(0, 2500), { X: X.slice(2500), y: y2.slice(2500) }, rng(3), [16, 16], 40, 3e-3);
  const e2 = Math.sqrt(X.slice(2500).reduce((s, x, i) => s + (predict(model, x) - y2[2500 + i]) ** 2, 0) / 500);
  assert.ok(e2 < 0.5 * base, `신경망 오차 ${e2} (기준 ${base})`);
  const k = fitKnn(X, y2, 1); assert.ok(Math.abs(predict(k, X[7]) - y2[7]) < 1e-6);
});
test("볼캐리어의 방향을 바꿔 끼워도 다른 것은 그대로: 오른쪽으로 트는 후보는 오른쪽으로, 틀지 않는 후보는 곧게 간다", () => {
  const lim = { vMax: 9, a0: 8, v0: 12, dMax: 6, aLat: 6 }, inp: RunInput = { carrierScript: [{ x: 0, y: -5 }, { x: 0, y: -4.6 }, { x: 0, y: -4.2 }], carrierLim: lim, blockers: [], defenders: [{ pos: { x: 0, y: 30 }, lim, cls: "back" }] };
  const end = (o: { carrier: { x: number; y: number }[] }) => o.carrier[o.carrier.length - 1];
  const b = simulateRun({ ...inp, carrierPolicy: (c) => (Math.atan2(c.vel.x, c.vel.y) < 0.5 ? 0.3 : 0) }, undefined, 1.5), c = simulateRun({ ...inp, carrierPolicy: () => 0 }, undefined, 1.5);
  assert.ok(end(b).x > 1, `오른쪽으로 ${end(b).x}`);
  assert.ok(Math.abs(end(c).x) < 1e-6 && end(c).y > 0);
});
