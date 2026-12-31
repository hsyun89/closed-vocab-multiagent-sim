// N47의 선택지: 대인 수비수가 리시버가 꺾은 뒤에 붙기(closeGain)와, 대인 수비수가 가장 가까울 때의 문턱(manNeed). N76의 선택지: 남은 쿠션으로 물러나기와 나란히 달리기를 잇기(cushionTime).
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

const C76: ManRule = { ...DEFAULT_MAN_RULE, cushionTime: 0.24, comeDown: 0.33, wideShare: 0.58, hipRead: 0.41 };
test("cushionTime: 떨어져 선 수비수는 멈춘 리시버에게 내려오고, 끝까지 가는 리시버와는 나란히 달린다. 기본값에는 없다", () => {
  assert.ok(gapAt(hitch, C76, 35) < gapAt(hitch, DEFAULT_MAN_RULE, 35) - 1);
  assert.ok(gapAt(go, C76, 35) < 2);
  for (const k of ["cushionTime", "comeDown", "wideShare", "hipRead"] as const) assert.equal(DEFAULT_MAN_RULE[k], undefined);
});
test("cushionTime: 처음 쿠션을 조금 바꿔도 뛰지 않고, 플레이를 옆으로 옮기거나 뒤집어도 같다", () => {
  const run = (c: number, r = C76) => coverReceiver(hitch, { x: 11, y: c }, lim, r, 20), jump = (r: ManRule) => { let top = 0; for (let c = 1; c < 9; c += 0.005) { const a = run(c, r), b = run(c + 0.005, r); a.forEach((p, k) => { top = Math.max(top, Math.hypot(p.x - b[k].x, p.y - b[k].y)); }); } return top; };
  assert.ok(jump(C76) < 0.03); assert.ok(jump(DEFAULT_MAN_RULE) > 0.2); // 지금의 규칙은 쿠션 4.75야드의 문턱에서 뛴다
  const a = run(6), moved = coverReceiver(hitch.map((p) => ({ x: p.x + 7, y: p.y })), { x: 18, y: 6 }, lim, C76, 27), flip = coverReceiver(hitch.map((p) => ({ x: 40 - p.x, y: p.y })), { x: 29, y: 6 }, lim, C76, 20);
  a.forEach((p, k) => { assert.ok(Math.abs(moved[k].x - 7 - p.x) + Math.abs(moved[k].y - p.y) < 1e-9); assert.ok(Math.abs(40 - flip[k].x - p.x) + Math.abs(flip[k].y - p.y) < 1e-9); });
});
test("cushionTime: 리시버의 앞날을 보지 않는다", () => {
  const a = coverReceiver(go, { x: 11, y: 6 }, lim, C76), b = coverReceiver(go.map((p, k) => (k < 20 ? p : { x: p.x + 3, y: p.y - 4 })), { x: 11, y: 6 }, lim, C76);
  for (let k = 0; k <= 20; k++) assert.deepEqual(a[k], b[k]);
});
