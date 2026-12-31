// N48의 선택지: 깊은 지역 수비수의 자리마다의 여유, 20야드 너머의 문턱(runFar), 대인 수비의 깊은 곳의 문턱(manDeep). 모두 없으면 지금과 같다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { engineOf, V_PASS } from "../src/passengine.ts";
import { decideRead, DEFAULT_QB_RULE, manEase, runExtra } from "../src/qb.ts";
import { cushionOf, DEFAULT_ZONE_RULE, playZone, ZONE_ROLES } from "../src/zone.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url), limits = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));

test("여유: 자리마다의 값이 없으면 deepCushion이고, 있으면 그 자리에만 걸린다. 여유가 크면 리시버 위로 더 높이 선다", () => {
  const half = ZONE_ROLES.cover2.deep_half_left, third = ZONE_ROLES.cover3.deep_third_right, mid = ZONE_ROLES.cover3.deep_third_middle, R = { ...DEFAULT_ZONE_RULE, halfCushion: 14 };
  for (const r of [half, third, mid]) assert.equal(cushionOf(r, { ...DEFAULT_ZONE_RULE, halfCushion: undefined }), DEFAULT_ZONE_RULE.deepCushion);
  assert.equal(cushionOf(half, DEFAULT_ZONE_RULE), 10.5); // N77
  assert.equal(cushionOf(half, R), 14); assert.equal(cushionOf(third, R), DEFAULT_ZONE_RULE.deepCushion); assert.equal(cushionOf(mid, { ...R, middleCushion: 3 }), 3);
  const rec = [Array.from({ length: 36 }, (_, k) => ({ x: -9, y: Math.max(0, k * 0.8 - 1) }))], go = (rule: typeof R) => playZone(rec, { x: -7.2, y: 14 }, half, { x: 0, y: 0 }, limits.S, rule)[35].y;
  assert.ok(go(R) > go({ ...DEFAULT_ZONE_RULE, halfCushion: 5.25 }) + 1);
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
test("runSkip: runNeed 때문에만 막힌 리시버는 지나치고 돌아오지 않는다. 덜 열린 리시버는 기다린다", () => {
  const R = { ...DEFAULT_QB_RULE, runSkip: true }, v = (separation: number, depth: number) => [{ slot: "X", separation, depth, readyTime: 0, runUp: true }, { slot: "Y", separation: 0.2, depth: 5, readyTime: 0 }], passed = new Map<string, number>();
  assert.equal(decideRead(1.1, 1, ["X", "Y"], v(4, 15), DEFAULT_QB_RULE).looking, "X");
  assert.equal(decideRead(1.1, 1, ["X", "Y"], v(4, 15), R, passed).looking, "Y"); assert.ok(passed.has("X"));
  assert.equal(decideRead(1.2, 1, ["X", "Y"], v(4, 21), R, passed).looking, "Y"); assert.equal(decideRead(1.2, 1, ["X", "Y"], v(4, 21), R).throwTo, "X");
  assert.equal(decideRead(1.1, 1, ["X", "Y"], v(0.3, 15), R).looking, "X");
  // 늦게 지나쳐도 다음 리시버를 readDwell만큼 보고, 마지막에도 지나친 리시버로 돌아오지 않는다
  const late = new Map<string, number>(); decideRead(1.4, 1, ["X", "Y"], v(4, 15), R, late);
  assert.equal(decideRead(1.8, 1, ["X", "Y"], v(4, 15), R, late).reason, "waiting"); assert.equal(decideRead(1.95, 1, ["X", "Y"], v(4, 21), R, late).throwTo, "Y");
});
test("이름 v는 N49의 값을 k@로 얹은 것과 같고, 기본값과는 다르다", () => {
  const ctx = { setup: { ballX: 160 / 6, losY: 30 }, limits }, A = engineOf("v"), B = engineOf(`k@${JSON.stringify(V_PASS)}`), K = engineOf("default"); let other = 0;
  for (let s = 1; s <= 8; s++) { const a = A.passPlay(ex("four_verticals"), ex("defense_cover2"), ctx, s); assert.deepEqual(B.passPlay(ex("four_verticals"), ex("defense_cover2"), ctx, s), a); other += +(JSON.stringify(a.pass) !== JSON.stringify(K.passPlay(ex("four_verticals"), ex("defense_cover2"), ctx, s).pass)); }
  assert.ok(other > 0);
});
