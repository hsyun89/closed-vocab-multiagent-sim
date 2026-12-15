// 진단 도구(gap.ts)가 "칸의 방식"이라고 부르는 것이 칸의 표가 실제로 만드는 입력과 같은가
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "../src/bundle.ts";
import { runInputOf } from "../src/runplay.ts";
import { loadLimits } from "../src/sim.ts";
import { clsOf, limOf } from "../src/run_lab.ts";
import { limits } from "../src/realroutes.ts";
import { conceptRoles, ruleDefense, scriptCarrier, templateScene } from "../src/gap.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
const near = (a: number, b: number, what: string, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a} != ${b}`);
// 볼캐리어의 길만은 0.02야드까지 봐준다: 칸의 표는 좌우를 경기장 좌표로, 진단 도구는 공 기준으로 계산해 반올림이 다른데,
// stepTowardVelocity가 옆 방향의 속도를 한 걸음에 고치려 해서, 바라는 속도(6.1 yd/s)가 지금 속도의 두 배를 넘는 동안은 고친 것이 지나쳐 좌우로 번갈아 커진다
// (걸음마다 부호가 바뀌며 다섯 배쯤. 옆 가속의 한도에 닿으면 멈춘다). 반올림의 차 1e-14야드가 핸드오프 때 0.014야드가 된다 (N20의 검수가 찾음).
const PATH_TOL = 0.02;

test("칸의 방식으로 만든 입력은 칸의 표의 입력과 같다 (개발용 수비 × 대형 × 런 넷, 오른쪽)", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.filter((x) => ["Base", "Inside Zone", "Outside Zone", "Power"].includes(x.name))) {
    const play = runPlayOf(c, f, 1), sc = templateScene({ name: f, strong: 1 }, SETUP.ballX), script = scriptCarrier(sc, c, 1), roles = conceptRoles(sc, c, 1);
    for (const d of DEFENSE_BUNDLE_V2.filter((x) => !x.heldOut)) {
      const cell = runInputOf(play, buildDefense(d, play, SETUP), { setup: SETUP, limits: LIMITS }).input, def = ruleDefense(d, sc), tag = `${c.name} ${f} ${d.id}`;
      assert.equal(cell.carrierScript.length, script.length, tag); assert.deepEqual(cell.carrierLim, limits.S, tag);
      cell.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, script[i].x, `${tag} 볼캐리어 x ${i}`, PATH_TOL); near(p.y, script[i].y, `${tag} 볼캐리어 y ${i}`, PATH_TOL); });
      assert.equal(cell.blockers.length, sc.off.length, tag);
      cell.blockers.forEach((b, i) => { near(b.pos.x - SETUP.ballX, sc.off[i].p.x, `${tag} 블로커 ${i}`); near(b.pos.y, sc.off[i].p.y, `${tag} 블로커 ${i}`); assert.deepEqual(b.lim, limOf(sc.off[i].pos), `${tag} 블로커 ${i}`); assert.deepEqual({ ...b.role }, { ...roles[i] }, `${tag} 블로커 ${i} 역할`); });
      assert.equal(cell.defenders.length, def.length, tag);
      cell.defenders.forEach((q, i) => { near(q.pos.x - SETUP.ballX, def[i].pos.x, `${tag} 수비 ${i}`); near(q.pos.y, def[i].pos.y, `${tag} 수비 ${i}`); assert.deepEqual(q.lim, limOf(def[i].position), `${tag} 수비 ${i}`); assert.equal(q.cls, clsOf(def[i].position), `${tag} 수비 ${i}`); });
    }
  }
});

test("칸의 방식의 입력은 좌우를 뒤집으면 거울상이다", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.slice(0, 4)) {
    const R = templateScene({ name: f, strong: 1 }, SETUP.ballX), L = templateScene({ name: f, strong: -1 }, SETUP.ballX), a = scriptCarrier(R, c, 1), b = scriptCarrier(L, c, -1);
    a.forEach((p, i) => { near(p.x, -b[i].x, `${c.name} ${f} ${i}`); near(p.y, b[i].y, `${c.name} ${f} ${i}`); });
    const key = (s: { pos: string; p: { x: number; y: number } }, r: any, sg: number) => `${s.pos} ${(sg * s.p.x).toFixed(3)} ${s.p.y.toFixed(3)} ${r.scheme} ${r.slot ?? ""} ${r.pull ?? ""} ${r.wide ?? ""}`;
    const ra = conceptRoles(R, c, 1), rb = conceptRoles(L, c, -1);
    assert.deepEqual(R.off.map((s, i) => key(s, ra[i], 1)).sort(), L.off.map((s, i) => key(s, rb[i], -1)).sort(), `${c.name} ${f}`);
  }
});
