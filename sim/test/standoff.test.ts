import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, stepSchemeBlocker, type BlockRole, type BlockState, type RunRule } from "../src/run.ts";
import { limits } from "../src/realroutes.ts";

/** 서 있는 수비수를 맡은 블로커가 4초 뒤에 선 거리. */
const stands = (rule: RunRule, role: BlockRole) => { const b = { pos: { x: -3, y: -1 }, vel: { x: 0, y: 0 }, lim: limits.OL }, st: BlockState = { role, home: { x: -3, y: -1 }, target: 0 }, d = { x: 2, y: 1 };
  for (let k = 1; k <= 200; k++) stepSchemeBlocker(b, st, k * 0.02, [d], () => false, { x: 0, y: -4 }, rule, DEFAULT_SCHEME_RULE, 0.02); return Math.hypot(b.pos.x - d.x, b.pos.y - d.y); };
const PULL: BlockRole = { scheme: "gap", dir: 1, slot: 1, pull: true }, MAN: BlockRole = { scheme: "man", dir: 1 }, near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.02, `${a} 대신 ${b}`);

test("블로커가 서는 자리(N51): 지금은 붙는 거리 바깥, P는 풀러와 리드만, S는 모두 안쪽", () => {
  const P = { ...DEFAULT_RUN_RULE, ...ruleOverrides(["--pull-standoff=0.778"]) }, S = { ...DEFAULT_RUN_RULE, ...ruleOverrides(["--standoff=0.778"]) };
  assert.equal(DEFAULT_RUN_RULE.pullStandoff, undefined);
  near(stands(DEFAULT_RUN_RULE, PULL), 1); near(stands(P, PULL), 0.778); near(stands(P, { ...MAN, kind: "lead" }), 0.778); near(stands(P, MAN), 1); near(stands(S, MAN), 0.778); near(stands(S, PULL), 0.778);
});
