// N47의 선택지: 대인 수비수가 리시버가 꺾은 뒤에 붙기(closeGain)와, 대인 수비수가 가장 가까울 때의 문턱(manNeed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "../src/coverage.ts";
import { engineOf } from "../src/passengine.ts";
import { decideRead, qbCandidate } from "../src/qb.ts";
import { loadLimits, POSITION_GROUP } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const root = new URL("../../", import.meta.url), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));
const limits = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))), lim = limits[POSITION_GROUP.CB], ctx = { setup: { ballX: 160 / 6, losY: 30 }, limits }, G = "g:1.5,1,0.5";
const M: ManRule = { ...DEFAULT_MAN_RULE, closeGain: 2, closeDepth: 0.25, breakSlow: 0.95, breakTurn: 10 };
/** 1.5초에 멈추는 리시버(Hitch)와 끝까지 곧게 가는 리시버 */
const hitch = Array.from({ length: 36 }, (_, k) => ({ x: 10, y: Math.min(9, 0.6 * k) })), go = Array.from({ length: 36 }, (_, k) => ({ x: 10, y: 0.8 * k }));
const gapAt = (rec: { x: number; y: number }[], r: ManRule, k: number, cushion = 7) => { const d = coverReceiver(rec, { x: 11, y: cushion }, lim, r)[k]; return Math.hypot(d.x - rec[k].x, d.y - rec[k].y); };

test("쿠션을 두고 선 대인 수비수: closeGain이 있으면 멈춘 리시버에게 내려오고, 없으면 떨어져 있다", () => {
  assert.ok(gapAt(hitch, DEFAULT_MAN_RULE, 35) > 3.5);
  assert.ok(gapAt(hitch, M, 35) < gapAt(hitch, DEFAULT_MAN_RULE, 35) - 2);
});
test("리시버가 꺾거나 늦추지 않으면 closeGain은 아무것도 바꾸지 않는다", () => {
  assert.deepEqual(coverReceiver(go, { x: 11, y: 7 }, lim, M), coverReceiver(go, { x: 11, y: 7 }, lim, DEFAULT_MAN_RULE));
  for (const k of ["closeGain", "closeDepth", "breakSlow", "breakTurn"] as const) assert.equal(DEFAULT_MAN_RULE[k], undefined);
});
test("manNeed: 대인 수비수가 가장 가까운 리시버에게만 덜 열려도 던진다. 0보다 작은 거리(경기장 밖)에는 던지지 않는다", () => {
  const q = { ...qbCandidate(), manNeed: 1.5 }, to = (separation: number, man: boolean) => decideRead(2, 1, ["X"], [{ slot: "X", separation, depth: 5, readyTime: 1.8, man }], q).throwTo;
  assert.equal(to(0.4, true), "X"); assert.equal(to(0.4, false), undefined); assert.equal(to(-1, true), undefined);
});
test("manNeed는 지역 수비만 있는 플레이를 바꾸지 않는다", () => {
  const a = engineOf(G), b = engineOf(`${G}@{"qb":{"manNeed":1.5}}`);
  for (let s = 1; s <= 10; s++) assert.deepEqual(a.passPlay(ex("smash"), ex("defense_cover3"), ctx, s).pass, b.passPlay(ex("smash"), ex("defense_cover3"), ctx, s).pass);
});
