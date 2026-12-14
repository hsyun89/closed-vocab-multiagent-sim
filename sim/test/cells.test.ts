// 칸의 표를 재는 도구의 단위 시험: 덮는 줄, 덧셈 모형, 수비 묶음의 자리, 자리 흔들기.
import { test } from "node:test";
import assert from "node:assert/strict";
import { interactionShare, jittered, minCover, varianceParts, type Cell } from "../src/cells.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE, FORMATIONS, runPlayOf, SIDELINE_OK } from "../src/bundle.ts";

const cell = (concept: string, defense: string, formation: string, loss: number): Cell => ({ concept, defense, formation, loss, mean: 0, out: 0, pass: loss >= 0.05 && loss <= 0.3 });
const grid = (f: (i: number, j: number, k: number) => number) => [0, 1, 2, 3].flatMap((i) => [0, 1, 2, 3, 4].flatMap((j) => [0, 1, 2].map((k) => cell(`c${i}`, `d${j}`, `f${k}`, f(i, j, k)))));

test("minCover: 한 줄의 실패는 줄 하나, 대각선의 실패는 줄 셋", () => {
  assert.equal(minCover(grid(() => 0.1)).size, 0);
  assert.deepEqual(minCover(grid((i) => (i === 2 ? 0.5 : 0.1))), { size: 1, lines: ["종류:c2"] });
  assert.equal(minCover(grid((i, j, k) => (i === j && j === k ? 0.5 : 0.1))).size, 3);
  assert.equal(minCover(grid(() => 0.5)).size, 3); // 모든 칸이 실패여도 대형 셋이면 덮인다: 이 재는 법은 가장 작은 축의 크기에서 멈춘다
});
test("interactionShare와 varianceParts: 덧셈인 표는 0, 칸마다 따로인 표는 크다", () => {
  const add = grid((i, j, k) => 0.1 + 0.05 * i + 0.03 * j + 0.02 * k), mul = grid((i, j, k) => ((i * 7 + j * 3 + k * 5) % 4 === 0 ? 0.6 : 0.1));
  assert.equal(interactionShare(add), 0); assert.equal(varianceParts(add, 1e9).interaction_sd, 0);
  assert.ok(interactionShare(mul) > 0.5); assert.ok(varianceParts(mul).interaction_sd > 0.1);
  assert.ok(Math.abs(varianceParts(add, 1e9).concept_sd - 0.05 * Math.sqrt(1.25)) < 1e-3); // 0, 1, 2, 3의 표준편차는 sqrt(1.25)
});
test("수비 묶음: 모든 대형에서 11명이 경기장 안, 스크리미지 라인의 수비 쪽에 선다", () => {
  const setup = { ballX: 160 / 6, losY: 30 };
  for (const f of FORMATIONS) for (const d of DEFENSE_BUNDLE) { const play = runPlayOf(CONCEPTS[0], f), def = buildDefense(d, play, setup);
    assert.equal(def.formation.players.length, 11); assert.ok(SIDELINE_OK(def, setup), `${d.id} ${f}`); assert.ok(def.formation.players.every((p) => p.align.dy >= 1), `${d.id} ${f}`); }
});
test("jittered: 같은 시드면 같은 자리, 흔들림은 정한 폭 안", () => {
  const setup = { ballX: 160 / 6, losY: 30 }, def = buildDefense(DEFENSE_BUNDLE[0], runPlayOf(CONCEPTS[0], "gun_2x2"), setup), a = jittered(def, 0.1, 5), b = jittered(def, 0.1, 5), c = jittered(def, 0.1, 6);
  assert.deepEqual(a, b); assert.notDeepEqual(a, c);
  a.formation.players.forEach((p, i) => { assert.ok(Math.abs(p.align.dx - def.formation.players[i].align.dx) <= 0.1 && Math.abs(p.align.dy - def.formation.players[i].align.dy) <= 0.1); });
});
