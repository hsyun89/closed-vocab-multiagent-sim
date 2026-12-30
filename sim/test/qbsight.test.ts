// N43~N45의 선택지 (QB가 보는 것과 던지는 문턱). 기본값은 그대로이다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { DEFAULT_ENGINE, ruleEngine } from "../src/engine.ts";
import { engineOf, sightRule } from "../src/passengine.ts";
import { N39_QB_RULE, openNeed, qbCandidate, type QbRule } from "../src/qb.ts";
import { sightLoss } from "../src/qbsight_fit.ts";
import { DEFAULT_ZONE_RULE } from "../src/zone.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const root = new URL("../../", import.meta.url), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));
const ctx = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))) };
const smash = ex("smash"), c2 = ex("defense_cover2"), c3 = ex("defense_cover3");
const passes = (q: QbRule, d = c3) => Array.from({ length: 30 }, (_, k) => ruleEngine({ qbRule: q, inBounds: 1 }).passPlay(smash, d, ctx, 500 + k)).flatMap((r) => (r.pass ? [r.pass] : []));

test("QB가 보는 것의 선택지는 예전 규칙(N39)에 없고, 이름 default는 기본 엔진이다", () => {
  for (const k of ["foresee", "openDeep", "reactScatter", "readNoise"] as const) assert.equal(N39_QB_RULE[k], undefined);
  assert.deepEqual(DEFAULT_ENGINE.passPlay(smash, c3, ctx, 9).pass, engineOf("default").passPlay(smash, c3, ctx, 9).pass);
  assert.deepEqual(DEFAULT_ENGINE.passPlay(smash, c3, ctx, 9), engineOf(`g:1.5,1,0.5@{"qb":{"runNeed":99,"manNeed":0.5},"zone":${JSON.stringify(DEFAULT_ZONE_RULE)}}`).passPlay(smash, c3, ctx, 9));
});
test("깊이의 문턱: 5야드까지 openSeparation, 20야드부터 openDeep, 사이는 곧은 선. openDeep이 없으면 깊이와 상관없다", () => {
  const q = { ...qbCandidate(), openSeparation: 2, openDeep: 1 };
  assert.deepEqual([-3, 5, 12.5, 20, 40].map((d) => openNeed(q, d)), [2, 2, 1.5, 1, 1]);
  assert.deepEqual([0, 40].map((d) => openNeed(qbCandidate(), d)), [1.5, 1.5]);
});
test("수비수의 반응을 모르는 QB는 도착 때 더 붙은 리시버에게 던진다", () => {
  const low = (q: QbRule) => Math.min(...[c2, c3].flatMap((d) => passes(q, d)).filter((p) => p.reason === "open").map((p) => p.separationAtArrival));
  assert.ok(low(qbCandidate()) >= 1.5 - 1e-9);
  assert.ok(low({ ...qbCandidate(), foresee: "drift", openSeparation: 3 }) < 1);
});
test("들쭉날쭉한 반응은 QB의 예상을 바꾸지 않고 도착 때의 거리만 바꾸며, 시드가 없으면 쓰지 않는다", () => {
  const a = passes(qbCandidate()), b = passes({ ...qbCandidate(), reactScatter: 1.8 });
  assert.deepEqual(a.map((p) => [p.target, p.throwTime, p.predictedSeparation]), b.map((p) => [p.target, p.throwTime, p.predictedSeparation]));
  assert.ok(a.some((p, i) => p.separationAtArrival !== b[i].separationAtArrival));
  const one = (q: QbRule) => ruleEngine({ qbRule: q }).passPlay(smash, c3, ctx, undefined as unknown as number).pass;
  assert.deepEqual(one({ ...qbCandidate(), reactScatter: 1.8 }), one(qbCandidate()));
});
test("엔진의 이름을 읽는다", () => {
  assert.equal(sightRule("r"), undefined);
  const g = sightRule("g:1.5,1,0.5")!; assert.deepEqual([g.openSeparation, g.openDeep, g.readNoise, g.foresee], [1.5, 1, 0.5, undefined]);
  const e = sightRule("e3:1,2")!; assert.deepEqual([e.readNoise, e.openSeparation, e.foresee], [1, 2, "drift"]);
  const f = sightRule("f3:2,0.7,1.8")!; assert.deepEqual([f.openSeparation, f.openDeep, f.reactScatter], [2, 0.7, 1.8]);
  assert.throws(() => sightRule("g:1,2")); assert.throws(() => sightRule("f2:1,2"));
});
test("맞추는 손실은 같은 분포에서 0이고, 붙은 리시버를 피하면 커진다", () => {
  const v = Array.from({ length: 200 }, (_, i) => ({ depth: (i * 7) % 40 - 5, sep: (i % 10) / 2 })), t = v.map((_, i) => 2 + (i % 5) / 5);
  assert.equal(sightLoss(v, v, t, t).L, 0);
  assert.ok(sightLoss(v, v.filter((x) => x.sep >= 1.5), t, t).L > 0.5);
});
