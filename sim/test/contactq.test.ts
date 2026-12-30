import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RUN_RULE, ruleOverrides, simulateRun, stepRunDefender, type RunDefender, type RunInput } from "../src/run.ts";
import { rng } from "../src/protection.ts";
import { limits } from "../src/realroutes.ts";

const Q = "--contact-q=0.3,0.5,0.6,0.7,0.8,0.9,1,1.1,1.2,1.4,2";
const inp: RunInput = { carrierScript: Array.from({ length: 14 }, (_, k) => ({ x: 0, y: -6 + 0.2 * k })), carrierLim: limits.S,
  blockers: [-3, -1.5, 0, 1.5, 3].map((x) => ({ pos: { x, y: -0.5 }, lim: limits.OL })),
  defenders: [-3.5, -1, 1, 3.5].map((x) => ({ pos: { x, y: 1 }, lim: limits.DL, cls: "front" as const })) };

test("붙는 거리의 퍼짐(N50의 B): 뽑은 거리로 붙고 그 1.5배에서 떨어진다", () => {
  const on = (reach: number | undefined, gap: number, engaged = false) => { const d: RunDefender = { pos: { x: 0, y: 1 }, vel: { x: 0, y: 0 }, lim: limits.DL, cls: "front", engaged, reach };
    stepRunDefender(d, 0.02, { pos: { x: 0, y: -5 }, vel: { x: 0, y: 0 }, lim: limits.S }, [{ x: gap, y: 1 }], DEFAULT_RUN_RULE, 0.02); return d.engaged; };
  assert.equal(on(undefined, 0.89), true); assert.equal(on(undefined, 0.91), false);
  assert.equal(on(1.2, 1.1), true); assert.equal(on(0.6, 0.7), false);
  assert.equal(on(0.6, 0.85, true), true); assert.equal(on(0.6, 0.95, true), false);
});
test("붙는 거리의 퍼짐(N50의 B): 시드가 없으면 지금의 엔진과 같고, 같은 시드는 같은 결과, 기본값은 꺼짐", () => {
  const B = { ...DEFAULT_RUN_RULE, ...ruleOverrides([Q]) };
  assert.equal(DEFAULT_RUN_RULE.contactQ, undefined);
  assert.deepEqual(simulateRun(inp, B, 6), simulateRun(inp, DEFAULT_RUN_RULE, 6));
  assert.deepEqual(simulateRun(inp, B, 6, rng(5)), simulateRun(inp, B, 6, rng(5)));
  assert.ok([1, 2, 3, 4, 5, 6].some((s) => simulateRun(inp, B, 6, rng(s)).gain !== simulateRun(inp, DEFAULT_RUN_RULE, 6, rng(s)).gain));
  assert.throws(() => ruleOverrides(["--contact-q=1,2"]));
});
