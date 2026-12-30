// N46의 선택지: 지역 수비 사이로 달려 올라가는 리시버(runNeed), 잡은 뒤의 돌아서기와 하던 속도(turnDelay, keepSpeed), 엔진의 이름에 부품의 값을 얹기.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { DEFAULT_AFTER_CATCH, simulateAfterCatch, TURN_SPEED, type AfterCatchRule } from "../src/aftercatch.ts";
import { engineOf } from "../src/passengine.ts";
import type { PlayRow } from "../src/pass_check.ts";
import { scaled, SEVEN, weighted } from "../src/pass_judge.ts";
import { rng } from "../src/protection.ts";
import { decideRead, qbCandidate, RUN_UP } from "../src/qb.ts";
import { mean } from "../src/realroutes.ts";
import { loadLimits, POSITION_GROUP } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const root = new URL("../../", import.meta.url), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));
const limits = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))), ctx = { setup: { ballX: 160 / 6, losY: 30 }, limits }, G = "g:1.5,1,0.5";

test("runNeed: 지역 수비 사이로 달려 올라가는 리시버에게만 더 열려야 던진다", () => {
  const q = { ...qbCandidate(), openDeep: 1, runNeed: 2 }, go = (separation: number, runUp: boolean) => decideRead(2, 1, ["X"], [{ slot: "X", separation, depth: 19.9, readyTime: 1.8, runUp }], q).throwTo;
  assert.equal(go(1.2, false), "X"); assert.equal(go(1.2, true), undefined); assert.equal(go(3.1, true), "X");
  assert.equal(decideRead(2, 1, ["X"], [{ slot: "X", separation: 1.2, depth: 19.9, readyTime: 1.8, runUp: true }], { ...q, runNeed: undefined }).throwTo, "X");
});
test("runNeed를 크게 하면 지역 수비 사이의 20야드 안쪽으로 달려 올라가는 리시버에게 열렸다고 보고 던지는 일이 없다. 대인 수비에서는 그대로다", () => {
  const E = engineOf(`${G}@{"qb":{"runNeed":99}}`), base = engineOf(G);
  for (const o of ["four_verticals", "slant_flat", "smash"]) for (const d of ["defense_cover2", "defense_cover3"]) for (let s = 1; s <= 25; s++) {
    const r = E.passPlay(ex(o), ex(d), ctx, s), p = r.pass; if (!p || p.reason !== "open") continue;
    const f = r.players.find((x) => x.slot === p.target)!.frames, j = Math.round(p.arriveTime * 10), up = (f[j].pos.y - f[j - 1].pos.y) * 10;
    const far = r.defenders.map((x) => Math.hypot(x.frames[j].pos.x - f[j].pos.x, x.frames[j].pos.y - f[j].pos.y)), man = r.defenders[far.indexOf(Math.min(...far))].label.startsWith("man on");
    assert.ok(man || up <= RUN_UP[0] + 1e-9 || p.aim.y - 30 >= RUN_UP[1] - 1e-9, `${o} ${d} ${s}`);
  }
  const free = ex("defense_man_free"); let same = 0;
  for (let s = 1; s <= 25; s++) same += +(E.passPlay(ex("slant_flat"), free, ctx, s).pass?.throwTime === base.passPlay(ex("slant_flat"), free, ctx, s).pass?.throwTime);
  assert.ok(same >= 20);
});
test("돌아서기: 멈춰서 잡으면 늦게 출발하고, 앞으로 달리며 잡으면 늦지 않는다. 하던 속도: 달리며 잡으면 느려지지 않는다", () => {
  const lim = limits[POSITION_GROUP.WR], run = (vy: number, r: Partial<AfterCatchRule>) => simulateAfterCatch({ carrier: { pos: { x: 26, y: 5 }, vel: { x: 0, y: vy }, lim }, mates: [], defenders: [], xMin: 0, xMax: 53, goalY: 60 }, { ...DEFAULT_AFTER_CATCH, ...r }, rng(1));
  assert.ok(run(0, { turnDelay: 0.5 }).carrier[15].y < run(0, {}).carrier[15].y - 0.5);
  assert.deepEqual(run(TURN_SPEED, { turnDelay: 0.5 }).carrier, run(TURN_SPEED, {}).carrier);
  assert.ok(run(7.5, { keepSpeed: 1 }).endTime < run(7.5, {}).endTime - 0.3);
  assert.deepEqual(run(3, { keepSpeed: 1 }).carrier, run(3, {}).carrier);
});
test("엔진의 이름에 부품의 값을 얹는다", () => {
  assert.deepEqual(engineOf(`${G}@{}`).passPlay(ex("smash"), ex("defense_cover3"), ctx, 3).pass, engineOf(G).passPlay(ex("smash"), ex("defense_cover3"), ctx, 3).pass);
  assert.throws(() => engineOf(`${G}@{"zon":{}}`)); assert.throws(() => engineOf("n39@{}"));
});
test("경기를 다시 뽑는 빠른 셈(weighted)은 무게가 1이면 scaled와 같고, 무게는 그 경기를 되풀이한 것과 같다", () => {
  const u = rng(5), row = (): PlayRow => { const x = u(), sack = x < 0.1, result = sack ? "S" : x < 0.7 ? "C" : x < 0.95 ? "I" : "IN"; return { sack, result, yards: result === "C" ? 30 * u() - 3 : sack ? -6 : 0, endFrame: 15 + Math.floor(20 * u()), pressured: u() < 0.3, open: [{ d: 8 * u(), zone: true }, { d: 8 * u(), zone: true }] }; };
  const game = Array.from({ length: 120 }, (_, i) => i % 7), run = { real: game.map(row), sim: game.map(() => [row(), row()]) }, w = [0, 2, 1, 3, 0, 1, 1], f = weighted(run, game), seven = (r: typeof run) => { const s = scaled(r); return mean(SEVEN.map((k) => s[k])); };
  assert.ok(Math.abs(f(w.map(() => 1)).seven - seven(run)) < 1e-9);
  const idx = game.flatMap((g, i) => Array<number>(w[g]).fill(i)); assert.ok(Math.abs(f(w).seven - seven({ real: idx.map((i) => run.real[i]), sim: idx.map((i) => run.sim[i]) })) < 1e-9);
});
