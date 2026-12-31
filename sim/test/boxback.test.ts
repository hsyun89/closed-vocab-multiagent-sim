// N55: 박스에 선 세컨더리의 무게와 진단용 ghosts. 기본값은 꺼져 있다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { BOX_BACK, BOX_BACK_DEPTH, boxBackArg, boxWeight, DEFAULT_RUN_RULE, lineEdges, lineSpan, markBox, simulateRun, stepRunDefender, type DefClass, type RunDefender, type RunRule } from "../src/run.ts";
import { runInputOf } from "../src/runplay.ts";
import { rng } from "../src/protection.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";
import { edit } from "../src/intent.ts";

const file = (r: string) => fileURLToPath(new URL(`../../${r}`, import.meta.url)), limits = loadLimits(file("params/l0_kinematics.json"));
const iz = loadPlay(file("examples/inside_zone.json")), c3 = loadPlay(file("examples/defense_cover3.json"));
const down = edit(c3, (p) => { for (const [s, dx] of [["N", -6], ["SS", 6]] as const) p.formation.players.find((x) => x.slot === s)!.align = { anchor: "ball", dx, dy: 3 }; });
const input = (d: typeof c3, seed = 1) => runInputOf(iz, d, { setup: { ballX: 160 / 6, losY: 30 }, limits, seed, duration: 10 }).input, idx = ["N", "SS"].map((s) => down.formation.players.findIndex((p) => p.slot === s));
const P: RunRule = { ...DEFAULT_RUN_RULE, boxBack: BOX_BACK };

test("박스의 무게: 끝에서 3야드와 깊이 6야드까지 1, 5야드와 8야드에서 0, 사이는 곧은 선", () => {
  const w = (x: number, y: number) => boxWeight({ x, y }, [-3, 3], BOX_BACK);
  assert.equal(w(0, 3), 1); assert.equal(w(6, 6), 1); assert.equal(w(-6, 3), 1); assert.equal(w(8, 3), 0); assert.equal(w(0, 8), 0);
  assert.ok(Math.abs(w(7, 3) - 0.5) < 1e-9 && Math.abs(w(0, 7) - 0.5) < 1e-9 && Math.abs(w(-7, 7) - 0.25) < 1e-9);
  assert.equal(boxWeight({ x: 0, y: 3 }, undefined, BOX_BACK), 0); assert.equal(boxWeight({ x: 40, y: 8 }, undefined, BOX_BACK_DEPTH), 0.5);
});
test("R9의 두 명은 무게 1, 그린 그대로의 Cover 3에는 박스의 세컨더리가 없다. 라인배커와 라인은 적지 않는다", () => {
  for (const [d, want] of [[down, 2], [c3, 0]] as const) { const inp = input(d), ds = inp.defenders.map((x) => ({ ...x })) as { pos: { x: number; y: number }; cls: DefClass; box?: number }[]; markBox(ds, inp.blockers.map((b) => b.pos), P); assert.equal(ds.filter((x) => x.box !== undefined).length, want); if (want) for (const i of idx) assert.ok(ds[i].box! > 0.999); }
});
test("기본값은 꺼져 있고, 박스에 세컨더리가 없으면 켜도 비트까지 같다", () => {
  assert.equal(DEFAULT_RUN_RULE.boxBack, undefined);
  assert.deepEqual(simulateRun(input(c3), P, 10, rng(7)), simulateRun(input(c3), DEFAULT_RUN_RULE, 10, rng(7)));
  assert.notDeepEqual(simulateRun(input(down), P, 10, rng(7)).defenders, simulateRun(input(down), DEFAULT_RUN_RULE, 10, rng(7)).defenders);
});
test("무게 1이면 라인배커의 때에 움직이기 시작하고, 읽기를 따로 줄 수 있다", () => {
  const first = (rule: RunRule, box?: number) => { const d: RunDefender = { pos: { x: 0, y: 5 }, vel: { x: 0, y: 0 }, lim: limits.S, cls: "back", box }, c = { pos: { x: 0, y: -5 }, vel: { x: 0, y: 0 }, lim: limits.S }; for (let k = 1; k < 100; k++) { stepRunDefender(d, k * 0.02, c, [], rule, 0.02); if (d.vel.y !== 0) return k * 0.02; } return NaN; };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) <= 0.021, `${a} ${b}`);
  near(first(P), 1.1); near(first(P, 1), 0.5); near(first(P, 0.5), 0.8); near(first({ ...P, boxBack: { ...BOX_BACK, read: 0.3 } }, 1), 0.3);
});
test("명령줄: --box-back의 세 꼴과 끄기", () => {
  assert.deepEqual(boxBackArg([]), {}); assert.deepEqual(boxBackArg(["--box-back"]), { boxBack: BOX_BACK }); assert.deepEqual(boxBackArg(["--box-back=depth"]), { boxBack: BOX_BACK_DEPTH });
  assert.deepEqual(boxBackArg(["--box-back=0.4,0.3"]), { boxBack: { ...BOX_BACK, read: 0.4, speed: 0.3 } }); assert.throws(() => boxBackArg(["--box-back=x"])); assert.ok("boxBack" in boxBackArg(["--no-box-back"]));
});
test("ghosts: 비우면 없는 것과 같고, 넣으면 아무도 맡지 않아 볼캐리어에게 더 가까이 간다", () => {
  const inp = input(down), a = simulateRun(inp, P, 10, rng(3)), b = simulateRun({ ...inp, ghosts: [] }, P, 10, rng(3)); assert.deepEqual(a, b);
  let g0 = 0, g1 = 0; for (let k = 0; k < 200; k++) { const x = input(down, k); g0 += simulateRun(x, P, 10, rng(k)).gain / 200; g1 += simulateRun({ ...x, ghosts: idx }, P, 10, rng(k)).gain / 200; } assert.ok(g1 < g0 - 1, `${g0} ${g1}`); // 받는 자리도 시드마다 (한 자리만 보면 우연에 걸린다)
});
test("라인의 끝은 lineEdges와 같은 무리에서 나온다", () => {
  const b = [-3, -1.5, 0, 1.5, 3, 9].map((x) => ({ x, y: -0.5 })); assert.deepEqual(lineSpan(b), [-3, 3]); assert.equal(lineSpan([{ x: 0, y: -5 }]), undefined);
  assert.deepEqual(lineEdges(b, [{ x: 5, y: 1 }, { x: -5, y: 1 }, { x: 0, y: 1 }]), { left: 1, right: 0 });
});
