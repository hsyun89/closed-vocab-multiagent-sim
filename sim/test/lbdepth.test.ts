import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RUN_RULE, ruleOverrides, stepRunDefender, type RunDefender, type RunRule } from "../src/run.ts";
import { limits } from "../src/realroutes.ts";

const lim = limits.LB, DT = 0.02;
/** 볼캐리어는 라인 뒤 4야드에서 가만히 있고(cy로 바꿈) 블로커는 없다. until초 뒤의 수비수의 자리. */
const run = (rule: RunRule, until: number, d0: Partial<RunDefender> = {}, cy = -4) => {
  const d: RunDefender = { pos: { x: 3, y: 4.5 }, vel: { x: 0, y: 0 }, lim, cls: "lb", ...d0 }, c = { pos: { x: 0, y: cy }, vel: { x: 0, y: 0 }, lim };
  for (let t = DT; t <= until + 1e-9; t += DT) stepRunDefender(d, t, c, [], rule, DT);
  return d.pos;
};
const D = { ...DEFAULT_RUN_RULE, ...ruleOverrides(["--lb-hold=2.72"]) };

test("라인배커가 버티는 깊이(N38의 D): 볼캐리어가 라인 뒤에 있는 동안 그 깊이에 서고, 넘으면 쫓는다", () => {
  assert.ok(run(DEFAULT_RUN_RULE, 3).y < 0, "지금의 규칙은 쳐들어간다");
  const p = run(D, 3); assert.ok(Math.abs(p.y - 2.72) < 0.05 && Math.abs(p.x) < 0.2, `깊이 ${p.y}, 좌우 ${p.x}`);
  assert.deepEqual(run(D, 1.5, {}, 1), run(DEFAULT_RUN_RULE, 1.5, {}, 1), "볼캐리어가 라인을 넘었으면 지금의 규칙과 같다");
});
test("라인배커가 버티는 깊이(N38): 라인에 선 수비수, 라인의 끝, 다른 종류에는 걸리지 않는다", () => {
  for (const d0 of [{ pos: { x: 3, y: 2 } }, { edge: true }, { cls: "back" as const }, { cls: "front" as const }]) assert.deepEqual(run(D, 2.5, structuredClone(d0)), run(DEFAULT_RUN_RULE, 2.5, structuredClone(d0)), JSON.stringify(d0));
});
test("라인배커가 버티는 깊이(N38의 R): 정한 시각까지 거리를 두고 그 뒤에 들어간다", () => {
  const R = { ...DEFAULT_RUN_RULE, ...ruleOverrides(["--lb-gap=6.13", "--lb-go=1.6"]) }, gap = (p: { x: number; y: number }) => Math.hypot(p.x, p.y + 4);
  assert.ok(gap(run(R, 1.6)) > 5.9); assert.ok(gap(run(R, 2.6)) < 4);
});
