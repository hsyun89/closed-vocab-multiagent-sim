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

// ---- 다시 짠 수비 묶음과 매치업별 통과 범위 (2026-12-15) ----
import { DEFENSE_BUNDLE_V2 } from "../src/bundle.ts";
import { matchupOfPlays } from "../src/cells.ts";
import { bandOf, FLAT_HI, FLAT_LO, loadMatchup, matchupOf } from "../src/matchup.ts";
const SETUP2 = { ballX: 160 / 6, losY: 30 };
test("다시 짠 묶음: 모든 대형과 양쪽 방향에서 11명이 경기장 안, 수비 쪽에 서고 가장 가까운 공격수와 1야드 이상 떨어진다", async () => {
  const { resolveAlignments } = await import("../src/field.ts");
  for (const f of FORMATIONS) for (const d of DEFENSE_BUNDLE_V2) for (const dir of [1, -1]) { const play = runPlayOf(CONCEPTS[1], f, dir), def = buildDefense(d, play, SETUP2), a = resolveAlignments(play, SETUP2), b = resolveAlignments(def, SETUP2);
    assert.equal(def.formation.players.length, 11); assert.equal(new Set(def.formation.players.map((p) => p.slot)).size, 11); assert.ok(SIDELINE_OK(def, SETUP2), `${d.id} ${f}`); assert.ok(def.formation.players.every((p) => p.align.dy >= 1), `${d.id} ${f}`);
    for (const p of a.values()) for (const q of b.values()) assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= 1 - 1e-9, `${d.id} ${f} ${dir}`); }
});
test("다시 짠 묶음: 박스의 수가 명세 6-1절과 같고, 좌우로 뒤집으면 수비도 뒤집힌다", () => {
  const box = (d: (typeof DEFENSE_BUNDLE_V2)[number], f: (typeof FORMATIONS)[number], dir = 1) => { const play = runPlayOf(CONCEPTS[1], f, dir); return matchupOfPlays(play, buildDefense(d, play, SETUP2)); };
  assert.deepEqual(DEFENSE_BUNDLE_V2.map((d) => box(d, "gun_2x2").box), [6, 6, 7, 8, 7, 6, 6, 7, 7, 8, 8, 5]);
  assert.deepEqual(FORMATIONS.map((f) => box(DEFENSE_BUNDLE_V2[0], f).blockers), [5, 6, 7]);
  for (const d of DEFENSE_BUNDLE_V2) for (const f of FORMATIONS) { assert.deepEqual(box(d, f, -1), box(d, f, 1), `${d.id} ${f}`);
    const R = buildDefense(d, runPlayOf(CONCEPTS[1], f, 1), SETUP2).formation.players, L = buildDefense(d, runPlayOf(CONCEPTS[1], f, -1), SETUP2).formation.players;
    const key = (ps: typeof R, sg: number) => ps.map((p) => `${(sg * p.align.dx).toFixed(1)},${p.align.dy}`).sort(); // 코너백의 이름은 쪽에 붙어 있어 자리의 모음으로 견준다
    if (f !== "gun_2x2") assert.deepEqual(key(L, -1).map((x) => x.replace("-0.0", "0.0")), key(R, 1).map((x) => x.replace("-0.0", "0.0")), `${d.id} ${f}`); } // 2x2는 좌우가 같아 강한 쪽이 늘 오른쪽이다
});
test("다시 짠 묶음의 정렬 규칙: 끝의 수비수는 타이트엔드가 붙으면 바깥으로 옮기고, 내려온 세이프티는 박스 안에 선다. 이전 묶음의 자리는 그대로다", () => {
  const at = (B: typeof DEFENSE_BUNDLE_V2, i: number, f: (typeof FORMATIONS)[number], slot: string) => buildDefense(B[i], runPlayOf(CONCEPTS[1], f), SETUP2).formation.players.find((p) => p.slot === slot)!.align;
  assert.equal(at(DEFENSE_BUNDLE_V2, 0, "gun_2x2", "SDE").dx, 5.1); assert.equal(at(DEFENSE_BUNDLE_V2, 0, "singleback_te", "SDE").dx, 5.8); assert.equal(at(DEFENSE_BUNDLE_V2, 0, "singleback_te", "WDE").dx, -5.1);
  assert.deepEqual([at(DEFENSE_BUNDLE_V2, 0, "gun_2x2", "DT1").dx, at(DEFENSE_BUNDLE_V2, 0, "gun_2x2", "DT2").dx], [1.9, -0.5]); // 오버: 강한 쪽 3테크닉, 약한 쪽 1테크닉
  const ss = at(DEFENSE_BUNDLE_V2, 3, "singleback_te", "SS"); assert.ok(ss.dy <= 6 && ss.dx <= 4.5 + 3);
  assert.equal(at(DEFENSE_BUNDLE, 0, "gun_2x2", "SDE").dx, 5.2); assert.equal(at(DEFENSE_BUNDLE, 0, "singleback_te", "SDE").dx, 5.2); assert.equal(at(DEFENSE_BUNDLE, 3, "gun_2x2", "SS").dy, 4.3);
});
test("매치업: 박스와 블로커를 같은 규칙으로 세고, 통과 범위는 매치업이 클수록 위로 옮겨 간다", () => {
  const ol = [-3, -1.5, 0, 1.5, 3].map((x) => ({ x, y: 0, ol: true }));
  const k = matchupOf([...ol, { x: 4.5, y: 0 }, { x: 0, y: -4.5 }, { x: 9, y: -1 }, { x: -20, y: 0 }], [{ x: 0, y: 1 }, { x: 7.4, y: 5.9 }, { x: 7.6, y: 3 }, { x: -6.1, y: 1 }, { x: 2, y: 6.1 }, { x: -6, y: 4 }])!;
  assert.deepEqual(k, { box: 3, blockers: 7, m: -4 }); // 붙은 타이트엔드까지가 코어, 풀백은 블로커, 바깥의 리시버 둘은 아니다
  const P = loadMatchup(), m0 = (Math.log(P.base_share / (1 - P.base_share)) - P.fit.a) / P.fit.b, b0 = bandOf(m0);
  assert.ok(Math.abs(b0.lo - FLAT_LO) < 1e-9 && Math.abs(b0.hi - FLAT_HI) < 1e-9); // 전체 비율과 만나는 매치업에서는 예전의 5~30%
  const r = (x: number) => +(100 * x).toFixed(1);
  assert.deepEqual([-1, 0, 1, 2, 3].map((m) => [r(bandOf(m).lo), r(bandOf(m).hi)]), [[4, 25.6], [4.8, 29.1], [5.7, 32.9], [6.7, 37], [7.9, 41.3]]); // 칸의 표를 재기 전에 적어 둔 범위 (그래프의 N19)
  assert.deepEqual([-3, -2, 2, 3].map((m) => bandOf(m).supported), [false, true, true, false]);
});
