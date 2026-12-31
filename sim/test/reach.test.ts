// N59, N60: 넓은 존에서 라인의 첫걸음. 기본은 끔이고 --reach로 켠다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, reachArg, simulateRun, type SchemeRule } from "../src/run.ts";
import { onsetOf, shifted } from "../src/reach.ts";
import { runInputOf } from "../src/runplay.ts";
import { rng } from "../src/protection.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const file = (r: string) => fileURLToPath(new URL(`../../${r}`, import.meta.url)), limits = loadLimits(file("params/l0_kinematics.json")), c3 = loadPlay(file("examples/defense_cover3.json"));
const run = (name: string, over: Partial<SchemeRule>) => simulateRun({ ...runInputOf(loadPlay(file(`examples/${name}.json`)), c3, { setup: { ballX: 160 / 6, losY: 30 }, limits, seed: 1, duration: 6 }).input, schemeRule: { ...DEFAULT_SCHEME_RULE, ...over } }, DEFAULT_RUN_RULE, 6, rng(7));
const R = { reach: { until: 1, speed: 5 } };

test("기본은 끔이고, 선택지를 읽는다", () => {
  assert.equal(DEFAULT_SCHEME_RULE.reach, undefined); assert.equal(DEFAULT_SCHEME_RULE.zoneTrackWide, undefined); assert.deepEqual(reachArg([]), {});
  assert.deepEqual(reachArg(["--reach=1,5"]), R); assert.deepEqual(reachArg(["--reach=0.8,5,1.5,0.1"]), { reach: { until: 0.8, speed: 5, accel: 1.5, delay: 0.1 } }); assert.throws(() => reachArg(["--reach=1"])); assert.throws(() => reachArg(["--wide-zone=1,2,3"]));
});
test("넓은 존만 바뀐다: Inside Zone과 Power는 비트까지 같고 Outside Zone은 다르다", () => {
  for (const o of [R, { reach: { until: 1, speed: 5, accel: 2, delay: 0.1 } }, { zoneTrackWide: 0.8 }]) { for (const n of ["inside_zone", "power"]) assert.deepEqual(run(n, o), run(n, {})); assert.notDeepEqual(run("outside_zone", o), run("outside_zone", {})); }
});
test("accel 1, delay 0은 적지 않은 것과 비트까지 같다", () => { assert.deepEqual(run("outside_zone", { reach: { until: 1, speed: 5, accel: 1, delay: 0 } }), run("outside_zone", R)); });
test("출발에 맞추기: 민 만큼 출발과 시각이 함께 움직인다", () => {
  const walk = (o: number) => Array.from({ length: 20 }, (_, k) => ({ x: Math.max(0, 0.1 * k - o) * 4, y: 0 })), p: any = { car: walk(0.5), stop: 15, off: ["T", "G", "C", "G", "T"].map(() => ({ ol: true, p: walk(0.5) })), def: [{ p: walk(0.5) }], s: { handoff: 8, contact: 15, end: 19 } };
  const o = onsetOf(p);
  for (const k of [2, -2]) { const q = shifted(p, k); assert.ok(Math.abs(onsetOf(q) - (o - 0.1 * k)) < 1e-9); assert.equal(q.stop, 15 - k); assert.equal(q.s.handoff, 8 - k); assert.equal(q.s.contact, 15 - k); assert.equal(q.def[0].p[10].x, p.def[0].p[10 + k].x); }
});
