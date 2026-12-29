import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCase, inVocabulary, matchPairs, readOrder, simRow } from "../src/pass_check.ts";
import { DEFAULT_ENGINE } from "../src/engine.ts";
import { limits } from "../src/realroutes.ts";
import { playErrors } from "../src/validate.ts";

// 만든 드롭백 (실제 자료가 아니다). path는 [다운필드, 오른쪽], 0.1초 간격
const N = 30, still = (d: number, r: number): [number, number][] => Array.from({ length: N + 5 }, () => [d, r]);
const go = (d: number, r: number, v = 7): [number, number][] => Array.from({ length: N + 5 }, (_, i) => [d + v * 0.1 * i, r]);
/** 6야드에서 바깥으로 90도 꺾는 루트 */
const out = (d: number, r: number, side: number): [number, number][] => Array.from({ length: N + 5 }, (_, i) => { const s = 0.6 * i; return [d + Math.min(6, s), r + side * Math.max(0, s - 6)]; });
let id = 0;
const pl = (pos: string, role: string, path: [number, number][]) => ({ id: ++id, pos, lined: "", role, path });
const make = (type: string, cov: string): any => ({
  g: 1, p: 1, res: "C", yards: 8, pa: 0, cov, type, to_goal: 60, left: -26, right: 160 / 3 - 26, throw: N,
  qb: pl("QB", "Pass", Array.from({ length: N + 5 }, (_, i) => [-5 - Math.min(3, i * 0.2), 0])),
  offense: [...[-3, -1.5, 0, 1.5, 3].map((x) => pl("T", "Pass Block", still(-1, x))), pl("WR", "Pass Route", go(-0.5, -20)), pl("WR", "Pass Route", out(-0.5, 20, 1)), pl("TE", "Pass Route", out(-0.5, -6, -1)), pl("WR", "Pass Route", go(-0.5, 10)), pl("RB", "Pass Route", out(-5, 1.5, 1))],
  defense: [...[-5, -1.5, 1.5, 5].map((x) => pl("DE", "Pass Rush", still(1, x))), pl("CB", "Coverage", go(6, -20, 5)), pl("CB", "Coverage", out(6, 20, 1)), pl("ILB", "Coverage", out(5, -6, -1)), pl("DB", "Coverage", go(6, 10, 5)), pl("ILB", "Coverage", still(5, 1.5)), pl("FS", "Coverage", still(18, -7)), pl("SS", "Coverage", still(19, 7))],
});

test("패스의 22명 검사: 어휘에 드는 드롭백만 넣는다", () => {
  assert.ok(inVocabulary(make("Zone", "Cover-3"))); assert.ok(inVocabulary(make("Man", "2-Man")));
  assert.ok(!inVocabulary(make("Zone", "Quarters"))); assert.ok(!inVocabulary({ ...make("Zone", "Cover-3"), pa: 1 }));
});
test("패스의 22명 검사: 짝짓기는 합이 가장 작고, 한 명이 한 명만 맡고, 남는 행은 -1", () => {
  assert.deepEqual(matchPairs([[1, 2], [1, 9]]), [1, 0]);
  assert.deepEqual(matchPairs([[5, 5], [1, 9], [9, 1]]), [-1, 0, 1]);
  assert.equal(matchPairs([[3, 1, 2]])[0], 1);
});
test("패스의 22명 검사: 읽은 작전이 스키마에 맞고, 스냅의 자리가 실제와 같고, 임무가 궤적과 맞는다", () => {
  for (const [type, cov] of [["Zone", "Cover-2"], ["Zone", "Cover-3"], ["Man", "Cover-1"], ["Man", "Cover-0"], ["Man", "2-Man"]]) {
    const c = buildCase(make(type, cov));
    assert.deepEqual(playErrors(c.offense), []);
    // 맡을 상대가 없는 수비수는 모두 가운데 훅이라 (미리 적은 규칙), 둘 이상 남으면 "두 명이 맡음" 하나만 걸린다
    assert.deepEqual(playErrors(c.defense), cov === "Cover-0" ? ["구역 hook_middle을(를) 두 명이 맡음"] : []);
    const run = () => DEFAULT_ENGINE.passPlay(c.offense, c.defense, { setup: { ballX: c.ballX, losY: 50 }, limits, goalY: c.goalY }, 3), r = run(), row = simRow(c, r);
    assert.deepEqual(run(), r);
    for (const [slot, w] of c.who) assert.ok(Math.hypot(row.path(slot)[0].x - w.path[0].x, row.path(slot)[0].y - w.path[0].y) < 1e-9, slot);
    assert.equal([...c.who.values()].filter((w) => w.group === "rush").length, 4); assert.equal(c.who.size, 22);
  }
  const man = buildCase(make("Man", "2-Man")), covers = new Map(man.defense.assignments.map((a) => [a.slot, (a.task as any).target ?? (a.task as any).zone]));
  assert.deepEqual(["D5", "D6", "D7", "D8", "D9", "D10", "D11"].map((s) => covers.get(s)), ["L1", "R1", "L2", "R2", "B1", "deep_half_left", "deep_half_right"]);
  // 바깥으로 꺾는 루트는 왼쪽과 오른쪽에서 같은 말(바깥 +)이 되고, 꺾는 루트가 곧은 루트보다, 백은 마지막에 읽힌다
  const br = (s: string) => (man.offense.assignments.find((a) => a.slot === s)!.task as any).shape.breaks;
  assert.deepEqual(br("O7").map((b: any) => Math.round(b.directionDeg) + 0), [0, 90]); assert.deepEqual(br("O8").map((b: any) => Math.round(b.directionDeg) + 0), [0, 90]);
  const order = readOrder(man, "break", 1); assert.equal(order[4], "O10"); assert.deepEqual(order.slice(0, 2).sort(), ["O7", "O8"]);
});
test("패스의 22명 검사: 루트를 도착까지 읽으면(--route-to=arrive) 던진 뒤에 꺾는 루트가 꺾인 채로 들어간다 (N42)", () => {
  // 던질 때(2초)까지는 곧장 달리고 그 뒤에 멈추는 컴백. 도착은 3초
  const T = 20, d = make("Zone", "Cover-3"), stop = Array.from({ length: N + 5 }, (_, i) => [0.7 * Math.min(i, T + 1), 20]);
  const c = { ...d, throw: T, arrive: N, offense: d.offense.map((p: any, k: number) => (k === 6 ? { ...p, path: stop } : p)) };
  const end = (e: 0 | "arrive", x = c) => { const r = DEFAULT_ENGINE, k = buildCase(x, e), f = r.passPlay(k.offense, k.defense, { setup: { ballX: k.ballX, losY: 30 }, limits }, 3).players.find((p) => p.slot === "O7")!.frames; return f[45].pos.y - 30; };
  assert.ok(end(0) > 25, `던질 때까지만 읽으면 끝없이 달린다 (${end(0)})`);
  assert.ok(end("arrive") < 18, `도착까지 읽으면 멈춘다 (${end("arrive")})`);
});
