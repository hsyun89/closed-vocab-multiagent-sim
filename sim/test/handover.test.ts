import { test } from "node:test";
import assert from "node:assert/strict";
import type { Vec } from "../src/types.ts";
import { count, refill, revealed, schedule, touches } from "../src/handover.ts";
import { DEFAULT_RUN_RULE, assignSchemeBlocks, simulateRun, type RunInput } from "../src/run.ts";
import { limits } from "../src/realroutes.ts";
import { rng } from "../src/protection.ts";

const still = (x: number, y: number, n = 21): Vec[] => Array.from({ length: n }, () => ({ x, y }));
/** 5눈금마다 다음 점으로 옮겨 가 머무는 길. */
const hops = (xs: number[], each = 7): Vec[] => xs.flatMap((x) => Array.from({ length: each }, () => ({ x, y: 0 })));

test("넘겨받기의 자(N37): 다른 수비수와 붙었다가 옮겨 온 블로커와, 처음부터 붙든 블로커를 가른다", () => {
  const defenders = [still(0, 0), still(10, 0)], moved = [hops([0, 10, 10]), still(30, 0)]; // 블로커 0은 수비수 0을 맡았고, 블로커 1은 수비수 1을 맡았지만 닿지 못한다
  assert.deepEqual(touches(moved, defenders[1], 20, 0.9).map((t) => [t.i, t.from, t.to]), [[0, 7, 20]]);
  const a = count(moved, defenders, [0, 1], 20, 0.9, () => false);
  assert.equal(a["못 닿음"], 1); assert.equal(a["붙들림"], 1); assert.equal(a["옮겨 옴"], 1);
  const b = count([still(10, 0), still(30, 0)], defenders, [0, 1], 20, 0.9, (q) => q === 0);
  assert.equal(b["붙들림"], 1); assert.equal(b["옮겨 옴"], 0);
});
test("넘겨받기의 자(N37): 바뀜은 처음 붙든 블로커가 떠난 뒤 다른 블로커가 0.5초 이상 붙든 것", () => {
  const d = [still(0, 0)], c = count([hops([0, 20, 20]), hops([20, 0, 0])], d, [0, -1], 20, 0.9, () => false);
  assert.equal(c["바뀜"], 1); assert.equal(count([hops([0, 0, 0]), hops([20, 0, 0])], d, [0, -1], 20, 0.9, () => false)["바뀜"], 0);
});
test("드러난 배정(N37): 처음 붙든 수비수를 읽고, 시간에 따라 바뀌며, 빈 수비수를 되돌린다", () => {
  const defenders = [still(0, 0), still(10, 0)], blockers = [hops([0, 10, 10]), still(30, 0)];
  assert.deepEqual(revealed(blockers, defenders, [1, 1], 20, 0.9), [0, 1]);
  const s = schedule(blockers, defenders, [0, 1], 20, 0.9); assert.deepEqual([s[0][0], s[6][0], s[7][0]], [0, 0, 1]);
  assert.deepEqual(refill([0, 0], [0, 1]), [0, 1]);
});
test("planTargets(N37): 규칙의 배정을 그대로 주면 아무것도 달라지지 않는다", () => {
  const inp: RunInput = { carrierScript: Array.from({ length: 11 }, (_, i) => ({ x: 0, y: -6 + 0.3 * i })), carrierLim: limits.S,
    blockers: [-3, -1.5, 0, 1.5, 3].map((x) => ({ pos: { x, y: -0.5 }, lim: limits.OL })), defenders: [[-2, 1, "front"], [1, 1, "front"], [-1, 4.5, "lb"], [3, 4.5, "lb"]].map(([x, y, cls]) => ({ pos: { x, y }, lim: limits.LB, cls })) as RunInput["defenders"] };
  const plan = assignSchemeBlocks(inp.blockers.map((b) => ({ pos: b.pos, role: { scheme: "man", dir: 1 } })), inp.defenders).map((s) => s.target);
  assert.deepEqual(simulateRun({ ...inp, planTargets: plan }, DEFAULT_RUN_RULE, 12, rng(1)), simulateRun(inp, DEFAULT_RUN_RULE, 12, rng(1)));
  assert.notDeepEqual(simulateRun({ ...inp, planTargets: plan.map(() => -1) }, DEFAULT_RUN_RULE, 12, rng(1)).blockers, simulateRun(inp, DEFAULT_RUN_RULE, 12, rng(1)).blockers);
});
