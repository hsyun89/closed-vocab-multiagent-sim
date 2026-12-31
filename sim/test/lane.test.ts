// N56: 컷백 허용을 읽는 네 가지 방법. 기본값은 N58의 D 0.5 (사람이 켬)이고 --no-lane으로 끈다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { DEFAULT_RUN_RULE, simulateRun, type RunRule } from "../src/run.ts";
import { LANES, laneArg, laneProbs, laneTerms, pickLane, type LaneRule } from "../src/lane.ts";
import { fitLane } from "../src/cutback.ts";
import { seenOf } from "../src/latecut.ts";
import { runInputOf } from "../src/runplay.ts";
import { rng } from "../src/protection.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";
import { edit } from "../src/intent.ts";

const file = (r: string) => fileURLToPath(new URL(`../../${r}`, import.meta.url)), limits = loadLimits(file("params/l0_kinematics.json"));
const iz = loadPlay(file("examples/inside_zone.json")), pw = loadPlay(file("examples/power.json")), c3 = loadPlay(file("examples/defense_cover3.json"));
const input = (o: typeof iz, seed: number | undefined = 1) => runInputOf(o, c3, { setup: { ballX: 160 / 6, losY: 30 }, limits, seed, duration: 10 }).input;
const W = { in: -0.2, out: -0.2, back: -0.5 }, KINDS: LaneRule[] = [{ kind: "off" }, { kind: "inside" }, { kind: "inside", turn: 0.5 }, { kind: "pick", w: W }], on = (lane?: LaneRule): RunRule => ({ ...DEFAULT_RUN_RULE, lane });

test("기본값은 라인 앞에서 꺾는 백(D 0.5)이고, 컷백을 허용하지 않은 작전은 켜도 꺼도 비트까지 같다", () => {
  assert.deepEqual(DEFAULT_RUN_RULE.lane, { kind: "inside", turn: 0.5 }); assert.equal(({ ...DEFAULT_RUN_RULE, ...laneArg(["--no-lane"]) }).lane, undefined); assert.equal(input(iz).lane!.cutback, true); assert.equal(input(pw).lane!.cutback, false);
  for (const k of KINDS) { assert.deepEqual(simulateRun(input(pw), on(k), 10, rng(7)), simulateRun(input(pw), on(), 10, rng(7))); assert.notDeepEqual(simulateRun(input(iz), on(k), 10, rng(7)).carrier, simulateRun(input(iz), on(), 10, rng(7)).carrier); }
  const bare = edit(iz, (p) => { delete (p.assignments.find((a) => a.task.kind === "carry")!.task as any).allowCutback; }); assert.equal(input(bare).lane!.cutback, true); // 적지 않으면 허용 (스키마의 기본값)
});
test("뽑기는 블록과 태클의 난수를 밀지 않는다", () => {
  let a = 0, b = 0; const count = (f: () => void) => { const r = rng(7); return () => { f(); return r(); }; };
  const inp = { ...input(iz), carrierPolicy: () => 0 }; // 길을 직진으로 묶으면 겨냥점이 달라도 플레이가 같다
  const x = simulateRun(inp, on(), 10, count(() => a++)), y = simulateRun(inp, on({ kind: "pick", w: W }), 10, count(() => b++)); assert.equal(a, b); assert.deepEqual(x.carrier, y.carrier); assert.ok(y.laneX !== undefined);
});
test("뒤집은 장면은 거울상의 구멍을 고르고, 사이드라인 밖은 고르지 않는다", () => {
  const c = { pos: { x: 21, y: -4 }, vel: { x: 1, y: 3 } }, d = [{ pos: { x: 22, y: 1 }, vel: { x: 0, y: -1 } }, { pos: { x: 18, y: 4 }, vel: { x: 1, y: 0 } }], B = [{ x: 22, y: 0 }], w = { ...W, free: -1, blocked: -0.5, mates: 0.3, ball: -0.2 };
  const flip = (q: { pos: { x: number; y: number }; vel: { x: number; y: number } }) => ({ pos: { x: 40 - q.pos.x, y: q.pos.y }, vel: { x: -q.vel.x, y: q.vel.y } });
  for (let seed = 0; seed < 50; seed++) { const p = pickLane(c, d, B, 22, { dir: 1, ballX: 20, cutback: true, seed }, w), q = pickLane(flip(c), d.map(flip), B.map((b) => ({ x: 40 - b.x, y: b.y })), 18, { dir: -1, ballX: 20, cutback: true, seed }, w); assert.ok(Math.abs(p + q - 40) < 1e-9);
    const near = pickLane(c, d, B, 22, { dir: 1, ballX: 20, cutback: true, seed }, {}, 17, 25); assert.ok(near >= 17.5 && near <= 24.5); }
});
test("맞추기는 심어 둔 무게를 되찾는다", () => {
  const r = rng(3), w = { in: -0.3, out: -0.15, back: -0.8, ball: -0.2 }, rows = Array.from({ length: 4000 }, () => { const t = laneTerms({ pos: { x: 4 * r() - 2, y: -4 }, vel: { x: 6 * r() - 3, y: 4 } }, [], [], 2 + 4 * r(), { dir: 1, ballX: 0, cutback: true }), p = laneProbs(t, w); let u = r(), y = 0; while (y < LANES.length - 1 && (u -= p[y]) > 0) y++; return { y, t: [t] }; });
  const got = fitLane(rows, ["in", "out", "back", "ball"]); for (const k of ["in", "out", "back", "ball"] as const) assert.ok(Math.abs(got[k]! - w[k]) < (k === "back" ? 0.2 : 0.06), `${k} ${got[k]}`);
});
test("N57: inside:1은 inside와 비트까지 같다", () => { assert.deepEqual(simulateRun(input(iz), on({ kind: "inside", turn: 1 }), 10, rng(7)), simulateRun(input(iz), on({ kind: "inside" }), 10, rng(7))); });
test("N57: 되꺾음은 받을 때 플레이 쪽으로 가다가 반대쪽으로 가며 넘은 런만 센다", () => {
  const go = (xs: number[]) => xs.map((x, i) => ({ x, y: -4 + i })), t = seenOf(go([-1, 0, 0.3, 0, -0.4, -0.8]), 2, 1), s = seenOf(go([-2, -1, -0.6, -0.5, -0.4, -0.3]), 2, 1);
  assert.ok(t.cut && t.turned && Math.abs(t.turnAt - 0.1) < 1e-9); assert.ok(s.cut && !s.turned); // 똑바로 선 런
  const m = seenOf(go([1, 0, -0.3, 0, 0.4, 0.8]), 2, -1); assert.deepEqual({ ...m }, { ...t }); // 거울상
});
test("명령줄: --lane의 세 꼴과 끄기", () => {
  assert.deepEqual(laneArg(["--lane=inside:0.5"]), { lane: { kind: "inside", turn: 0.5 } }); assert.throws(() => laneArg(["--lane=inside:"])); assert.throws(() => laneArg(["--lane=inside:0.5:x"])); assert.deepEqual(laneArg(["--lane=inside:0.5:blind"]), { lane: { kind: "inside", turn: 0.5, blind: true } });
  assert.deepEqual(laneArg([]), {}); assert.deepEqual(laneArg(["--lane=off"]), { lane: { kind: "off" } }); assert.deepEqual(laneArg(["--lane=pick:1,2,3,4,5,6,7"]), { lane: { kind: "pick", w: { in: 1, out: 2, back: 3, ball: 4, free: 5, blocked: 6, mates: 7 } } });
  assert.throws(() => laneArg(["--lane=pick:1"])); assert.ok("lane" in laneArg(["--no-lane"]));
});
