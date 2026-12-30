// N48의 선택지: 깊은 지역 수비수의 자리마다의 여유, 20야드 너머의 문턱(runFar), 대인 수비의 깊은 곳의 문턱(manDeep). 모두 없으면 지금과 같다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { engineOf } from "../src/passengine.ts";
import { decideRead, DEFAULT_QB_RULE, manEase, runExtra } from "../src/qb.ts";
import { cushionOf, DEFAULT_ZONE_RULE, playZone, ZONE_ROLES } from "../src/zone.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url), limits = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));

test("여유: 자리마다의 값이 없으면 deepCushion이고, 있으면 그 자리에만 걸린다. 여유가 크면 리시버 위로 더 높이 선다", () => {
  const half = ZONE_ROLES.cover2.deep_half_left, third = ZONE_ROLES.cover3.deep_third_right, mid = ZONE_ROLES.cover3.deep_third_middle, R = { ...DEFAULT_ZONE_RULE, halfCushion: 12 };
  for (const r of [half, third, mid]) assert.equal(cushionOf(r, DEFAULT_ZONE_RULE), DEFAULT_ZONE_RULE.deepCushion);
  assert.equal(cushionOf(half, R), 12); assert.equal(cushionOf(third, R), DEFAULT_ZONE_RULE.deepCushion); assert.equal(cushionOf(mid, { ...R, middleCushion: 3 }), 3);
  const rec = [Array.from({ length: 36 }, (_, k) => ({ x: -9, y: Math.max(0, k * 0.8 - 1) }))], go = (rule: typeof R) => playZone(rec, { x: -7.2, y: 14 }, half, { x: 0, y: 0 }, limits.S, rule)[35].y;
  assert.ok(go(R) > go(DEFAULT_ZONE_RULE) + 1);
});
test("runFar와 manDeep: 없으면 0과 manNeed 그대로, 있으면 20야드 너머에만, 깊을수록 걸린다", () => {
  assert.equal(runExtra(DEFAULT_QB_RULE, 25), 0); assert.equal(runExtra(DEFAULT_QB_RULE, 15), DEFAULT_QB_RULE.runNeed); assert.equal(runExtra({ ...DEFAULT_QB_RULE, runFar: 2 }, 25), 2);
  assert.equal(manEase(DEFAULT_QB_RULE, 30), DEFAULT_QB_RULE.manNeed); assert.equal(manEase({ ...DEFAULT_QB_RULE, manDeep: 1 }, 5), DEFAULT_QB_RULE.manNeed); assert.equal(manEase({ ...DEFAULT_QB_RULE, manDeep: 1 }, 30), 1);
  const go = (runFar: number | undefined) => decideRead(2, 1, ["X"], [{ slot: "X", separation: 1.5, depth: 25, readyTime: 1.8, runUp: true }], { ...DEFAULT_QB_RULE, runFar }).throwTo;
  assert.equal(go(undefined), "X"); assert.equal(go(1), undefined);
});
test("이름 k@{}는 지금의 기본값과 같은 엔진이다", () => {
  const ctx = { setup: { ballX: 160 / 6, losY: 30 }, limits }, A = engineOf("default"), B = engineOf("k@{}");
  for (const d of ["defense_cover2", "defense_cover3"]) for (let s = 1; s <= 5; s++) assert.deepEqual(B.passPlay(ex("smash"), ex(d), ctx, s), A.passPlay(ex("smash"), ex(d), ctx, s));
});
