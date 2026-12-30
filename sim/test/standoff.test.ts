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

test("풀러의 움직임(N52): 첫 풀러에게만, 처음 붙을 때까지만 듣고, 지금의 값을 주면 예전과 비트까지 같다", () => {
  const over = (...a: string[]) => ({ ...DEFAULT_RUN_RULE, ...ruleOverrides(a) }), now = over(`--pull-gain=${DEFAULT_RUN_RULE.blockGain}`, `--pull-meet=${DEFAULT_SCHEME_RULE.pullMeet}`), fast = over("--pull-gain=8", "--pull-meet=4");
  /** 서 있는 수비수를 만나러 가는 블로커의 자리 (0.02초마다)와 처음 맡은 걸음. target이 -1이면 풀러처럼 가면서 만난다. */
  const path = (rule: RunRule, role: BlockRole, target: number, home = { x: -3, y: -1 }) => { const b = { pos: { ...home }, vel: { x: 0, y: 0 }, lim: limits.OL }, st: BlockState = { role, home: { ...home }, target, pullTo: 8 }, d = { x: 5, y: 0 }, xs: string[] = []; let met = -1;
    for (let k = 1; k <= 250; k++) { stepSchemeBlocker(b, st, k * 0.02, [d], () => false, { x: 0, y: -4 }, rule, DEFAULT_SCHEME_RULE, 0.02); xs.push(`${b.pos.x},${b.pos.y}`); if (met < 0 && st.target === 0) met = k; } return { xs, met, st }; };
  const pull2: BlockRole = { ...PULL, kind: "pull2" }, lead: BlockRole = { ...MAN, kind: "lead" };
  for (const k of ["pullGain", "pullMeet"] as const) assert.equal(DEFAULT_RUN_RULE[k], undefined);
  assert.deepEqual(path(now, PULL, -1).xs, path(DEFAULT_RUN_RULE, PULL, -1).xs);
  assert.deepEqual(path(fast, pull2, -1).xs, path(DEFAULT_RUN_RULE, pull2, -1).xs); for (const r of [MAN, lead]) assert.deepEqual(path(fast, r, 0).xs, path(DEFAULT_RUN_RULE, r, 0).xs);
  assert.ok(path(DEFAULT_RUN_RULE, PULL, -1).met > 0 && path(over("--pull-meet=4"), PULL, -1).met < path(DEFAULT_RUN_RULE, PULL, -1).met);
  assert.notDeepEqual(path(over("--pull-gain=8"), PULL, -1).xs, path(DEFAULT_RUN_RULE, PULL, -1).xs);
  // 이미 닿은 풀러는 gain이 무엇이든 같다
  assert.equal(path(over("--pull-gain=8"), PULL, 0, { x: 4.5, y: -0.5 }).st.touched, true); assert.deepEqual(path(over("--pull-gain=8"), PULL, 0, { x: 4.5, y: -0.5 }).xs, path(DEFAULT_RUN_RULE, PULL, 0, { x: 4.5, y: -0.5 }).xs);
});
