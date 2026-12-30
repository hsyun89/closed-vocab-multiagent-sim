import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PassTask, Play, Task } from "../src/types.ts";
import { edit, mirrorPlay } from "../src/intent.ts";
import { DEFAULT_ENGINE, ruleEngine } from "../src/engine.ts";
import { DEFAULT_DROP_KINDS, DEFAULT_FAKE_RULE, DROP_KINDS, dropArg, dropFrames, HOT_RUSHER, hotTarget, NO_ROLLOUT } from "../src/dropkinds.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const file = (r: string) => fileURLToPath(new URL(`../../${r}`, import.meta.url)), ex = (n: string) => loadPlay(file(`examples/${n}.json`));
const CTX = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(file("params/l0_kinematics.json")) }, smash = ex("smash"), c1 = ex("defense_man_free"), c3 = ex("defense_cover3");
const qb = (p: Play, f: (t: PassTask) => void) => edit(p, (q) => f(q.assignments.find((a) => a.task.kind === "pass")!.task as PassTask));
const drop = (d: string) => qb(smash, (t) => { t.drop = d; delete t.hotRead; }), hot = (trigger: "blitz_unaccounted" | "pressure_time", target = "Z") => qb(smash, (t) => { t.hotRead = { trigger, target }; }), cold = qb(smash, (t) => { delete t.hotRead; });
const send = (d: Play, ...who: string[]) => edit(d, (p) => { for (const s of who) p.assignments.find((a) => a.slot === s)!.task = { kind: "rush" } as Task; });
/** 쿼터백의 label은 드롭의 이름이라 빼고 견준다 */
const play = (o: Play, d: Play, e = DEFAULT_ENGINE, n = 8) => Array.from({ length: n }, (_, k) => { const r = e.passPlay(o, d, CTX, 7919 + k); return { ...r, players: r.players.map((p) => (p.position === "QB" ? { ...p, label: "" } : p)) }; }), OLD = ruleEngine({ dropKinds: false }), ROLL = ruleEngine({ dropKinds: DROP_KINDS });

test("드롭의 종류: 코드의 값은 params/drop_kinds.json과 같다", () => {
  const p = JSON.parse(readFileSync(file("params/drop_kinds.json"), "utf8"));
  assert.deepEqual(DROP_KINDS, p.engine.drops); assert.deepEqual(DEFAULT_FAKE_RULE, p.engine.fake);
  assert.ok(Math.abs(HOT_RUSHER - p.blitz.unaccounted.rusher_at_throw[2]) < 0.05);
});
test("드롭의 종류: 기본값은 플레이 액션과 롤아웃을 켜고, --no-rollout은 롤아웃만 끈다", () => {
  assert.equal(DEFAULT_DROP_KINDS, DROP_KINDS); assert.notDeepEqual(play(drop("rollout_right"), c3), play(drop("5step"), c3));
  const off = ruleEngine({ dropKinds: NO_ROLLOUT });
  assert.deepEqual(play(drop("rollout_right"), c3, off), play(drop("5step"), c3, off)); assert.deepEqual(play(drop("play_action"), c3, off), play(drop("play_action"), c3));
  assert.notDeepEqual(play(drop("play_action"), c3), play(drop("5step"), c3));
  assert.equal(dropArg([]), undefined); assert.equal(dropArg(["--no-drop-kinds"]), false); assert.equal(dropArg(["--no-rollout"]), NO_ROLLOUT);
});
test("드롭의 종류: 끄면(--no-drop-kinds) 플레이 액션도 핫 리드도 예전처럼 읽지 않는다", () => {
  const b = send(c1, "W", "N");
  assert.deepEqual(play(drop("play_action"), c3, OLD), play(drop("5step"), c3, OLD));
  assert.deepEqual(play(hot("blitz_unaccounted"), b, OLD), play(cold, b, OLD));
  assert.deepEqual(play(cold, c3, OLD), play(cold, c3)); // 새 말을 쓰지 않은 작전은 켜도 그대로
});
test("롤아웃: 좌우를 뒤집으면 쿼터백의 길도 뒤집히고, 사이드라인 안쪽에서 선다", () => {
  const p = drop("rollout_right"), a = play(p, c3, ROLL, 1)[0], b = play(mirrorPlay(p), mirrorPlay(c3), ROLL, 1)[0], f = (r: typeof a) => r.players.find((q) => q.position === "QB")!.frames;
  f(a).forEach((q, i) => { assert.ok(Math.abs(q.pos.x + f(b)[i].pos.x - 160 / 3) < 1e-6); assert.ok(Math.abs(q.pos.y - f(b)[i].pos.y) < 1e-6); });
  assert.ok(dropFrames(DROP_KINDS.rollout.shotgun, 1, { x: 40, y: 25 }, 12).every((q) => q.pos.x <= 160 / 3 - 3 + 1e-9));
});
test("핫 리드: 러셔가 블로커보다 많을 때만 켜지고, 그때는 그 리시버에게 던진다", () => {
  const t = { kind: "pass", drop: "5step", progression: [], hotRead: { trigger: "blitz_unaccounted", target: "Z" } } as PassTask;
  assert.equal(hotTarget(t, 6, 5), "Z"); assert.equal(hotTarget(t, 5, 5), undefined);
  for (const r of play(hot("blitz_unaccounted"), send(c1, "W", "N"))) assert.equal(r.pass?.target, "Z");
  assert.deepEqual(play(hot("blitz_unaccounted"), send(c1, "W")), play(cold, send(c1, "W")));
  for (const d of [send(c1, "W", "N"), c1]) assert.throws(() => play(hot("blitz_unaccounted", "LT"), d, DEFAULT_ENGINE, 1), /루트가 없다/); // 블리츠가 아니어도 드러난다
  const pa = qb(hot("blitz_unaccounted"), (q) => { q.drop = "play_action"; }), b3 = send(c3, "W", "M"); // 핫 리드가 켜지면 페이크가 없으므로 수비수도 끌려오지 않는다
  assert.deepEqual(play(pa, b3), play(hot("blitz_unaccounted"), b3));
});
test("핫 리드의 pressure_time: 압박을 받아 던질 때만 그 리시버에게 간다", () => {
  const b = send(c1, "W", "SS"), a = play(hot("pressure_time", "H"), b, DEFAULT_ENGINE, 150), z = play(cold, b, DEFAULT_ENGINE, 150);
  let pressed = 0;
  a.forEach((r, i) => { if (z[i].pass?.reason === "pressure") { pressed++; assert.equal(r.pass!.target, "H"); } else assert.deepEqual(r, z[i]); });
  assert.ok(pressed > 0);
});
