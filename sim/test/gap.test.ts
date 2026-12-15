// 진단 도구(gap.ts)가 "칸의 방식"이라고 부르는 것이 칸의 표가 실제로 만드는 입력과 같은가
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "../src/bundle.ts";
import { runInputOf } from "../src/runplay.ts";
import { loadLimits } from "../src/sim.ts";
import { clsOf, limOf } from "../src/run_lab.ts";
import { limits } from "../src/realroutes.ts";
import { conceptRoles, ruleDefense, scriptCarrier, scriptCarrierV2, templateScene } from "../src/gap.ts";
import { DEFAULT_HANDOFF, handoffKindOf, handoffScript, MIN_HANDOFF_DEPTH } from "../src/handoff.ts";
import { readFileSync } from "node:fs";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
const near = (a: number, b: number, what: string, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a} != ${b}`);
// 볼캐리어의 길만은 0.02야드까지 봐준다: 칸의 표는 좌우를 경기장 좌표로, 진단 도구는 공 기준으로 계산해 반올림이 다른데,
// stepTowardVelocity가 옆 방향의 속도를 한 걸음에 고치려 해서, 바라는 속도(6.1 yd/s)가 지금 속도의 두 배를 넘는 동안은 고친 것이 지나쳐 좌우로 번갈아 커진다
// (걸음마다 부호가 바뀌며 다섯 배쯤. 옆 가속의 한도에 닿으면 멈춘다). 반올림의 차 1e-14야드가 핸드오프 때 0.014야드가 된다 (N20의 검수가 찾음).
const PATH_TOL = 0.02;

test("칸의 방식으로 만든 입력은 칸의 표의 입력과 같다 (개발용 수비 × 대형 × 런 넷, 오른쪽)", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.filter((x) => ["Base", "Inside Zone", "Outside Zone", "Power"].includes(x.name))) {
    const play = runPlayOf(c, f, 1), sc = templateScene({ name: f, strong: 1 }, SETUP.ballX), script = scriptCarrier(sc, c, 1), v2 = scriptCarrierV2(sc, c, 1), roles = conceptRoles(sc, c, 1);
    for (const d of DEFENSE_BUNDLE_V2.filter((x) => !x.heldOut)) {
      const dp = buildDefense(d, play, SETUP), cell = runInputOf(play, dp, { setup: SETUP, limits: LIMITS }).input, old = runInputOf(play, dp, { setup: SETUP, limits: LIMITS, handoffAccel: 0.35 }).input, def = ruleDefense(d, sc), tag = `${c.name} ${f} ${d.id}`;
      assert.equal(cell.carrierScript.length, v2.length, tag); assert.deepEqual(cell.carrierLim, limits.S, tag);
      cell.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, v2[i].x, `${tag} 볼캐리어(고친 스크립트) x ${i}`); near(p.y, v2[i].y, `${tag} 볼캐리어(고친 스크립트) y ${i}`); });
      assert.equal(old.carrierScript.length, script.length, tag);
      old.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, script[i].x, `${tag} 볼캐리어 x ${i}`, PATH_TOL); near(p.y, script[i].y, `${tag} 볼캐리어 y ${i}`, PATH_TOL); });
      assert.equal(cell.blockers.length, sc.off.length, tag);
      cell.blockers.forEach((b, i) => { near(b.pos.x - SETUP.ballX, sc.off[i].p.x, `${tag} 블로커 ${i}`); near(b.pos.y, sc.off[i].p.y, `${tag} 블로커 ${i}`); assert.deepEqual(b.lim, limOf(sc.off[i].pos), `${tag} 블로커 ${i}`); assert.deepEqual({ ...b.role }, { ...roles[i] }, `${tag} 블로커 ${i} 역할`); });
      assert.equal(cell.defenders.length, def.length, tag);
      cell.defenders.forEach((q, i) => { near(q.pos.x - SETUP.ballX, def[i].pos.x, `${tag} 수비 ${i}`); near(q.pos.y, def[i].pos.y, `${tag} 수비 ${i}`); assert.deepEqual(q.lim, limOf(def[i].position), `${tag} 수비 ${i}`); assert.equal(q.cls, clsOf(def[i].position), `${tag} 수비 ${i}`); });
    }
  }
});

test("핸드오프의 스크립트: 기본값은 params/run_handoff.json과 같고, 공을 받을 때의 시각, 자리, 속도가 그 값이다", () => {
  const P = JSON.parse(readFileSync(fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url)), "utf8"));
  assert.equal(DEFAULT_HANDOFF.depthSplit, P.depth_split); assert.equal(DEFAULT_HANDOFF.sideSplit, P.side_split);
  for (const [mine, theirs] of [[DEFAULT_HANDOFF.underCenter, P.under_center], [DEFAULT_HANDOFF.shotgunAcross, P.shotgun_across], [DEFAULT_HANDOFF.shotgunCenter, P.shotgun_center], [DEFAULT_HANDOFF.shotgunPlaySide, P.shotgun_play_side]] as const) for (const k of ["time", "forward", "lateralShare", "lateralShift", "speed"] as const) assert.equal(mine[k], theirs[k], k);
  // [출발, 겨냥점, 종류]: 공은 x = 0. 센터 밑, 건너가는 백(오른쪽 플레이와 왼쪽 플레이), 가운데 백, 플레이 쪽 백(오른쪽과 왼쪽)
  const cases = [[{ x: 0, y: -7 }, { x: 2.25, y: 0 }, "underCenter"], [{ x: -2.5, y: -5 }, { x: 2.25, y: 0 }, "shotgunAcross"], [{ x: 2.5, y: -5 }, { x: -5, y: -0.5 }, "shotgunAcross"], [{ x: 0, y: -5.5 }, { x: 2.25, y: 0 }, "shotgunCenter"],
    [{ x: 1.5, y: -5 }, { x: 2.25, y: 0 }, "shotgunPlaySide"], [{ x: -2.5, y: -5 }, { x: -2.25, y: 0 }, "shotgunPlaySide"]] as const;
  for (const [start, aim, kind] of cases) for (const ballX of [0, 26.67]) {
    const S = { x: start.x + ballX, y: start.y }, A = { x: aim.x + ballX, y: aim.y }, st = DEFAULT_HANDOFF[kind], dir = Math.sign(aim.x);
    assert.equal(handoffKindOf(S, A, ballX), kind);
    const s = handoffScript(S, A, ballX), h = s.length - 1, H = s[h], v = { x: (H.x - s[h - 1].x) / 0.1, y: (H.y - s[h - 1].y) / 0.1 };
    near(h * 0.1, st.time, "시각"); near(s[0].x, S.x, "출발"); near(s[0].y, S.y, "출발");
    near(H.y - S.y, st.forward, "앞으로 간 거리"); near(H.x - S.x, st.lateralShare * (A.x - S.x) + st.lateralShift * dir, "옆으로 간 거리"); near(Math.hypot(v.x, v.y), st.speed, "물려주는 속도");
    near(v.x * (A.y - H.y) - v.y * (A.x - H.x), 0, "속도의 방향은 겨냥점 쪽"); assert.ok(v.y > 0);
    for (let i = 1; i <= h; i++) { assert.ok(s[i].y >= s[i - 1].y - 1e-9, "뒤로 가지 않는다"); assert.ok(Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y) / 0.1 <= st.speed * 1.05, `속도가 물려주는 속도를 넘지 않는다 (${kind} ${i})`); }
  }
  // 겨냥점이 공과 같은 줄이면 볼캐리어가 선 쪽의 반대가 플레이의 방향이다 (건너가는 백)
  assert.equal(handoffKindOf({ x: 2, y: -5 }, { x: 0, y: 0 }, 0), "shotgunAcross");
  // 출발이 아주 얕으면 공을 받는 자리가 스크리미지 라인을 넘지 않게 줄인다
  const sneak = handoffScript({ x: 0, y: -1.5 }, { x: 0.5, y: 0 }, 0); near(sneak[sneak.length - 1].y, -MIN_HANDOFF_DEPTH, "얕은 출발");
});

test("칸의 방식의 입력은 좌우를 뒤집으면 거울상이다", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.slice(0, 4)) {
    const R = templateScene({ name: f, strong: 1 }, SETUP.ballX), L = templateScene({ name: f, strong: -1 }, SETUP.ballX), a = scriptCarrier(R, c, 1), b = scriptCarrier(L, c, -1);
    a.forEach((p, i) => { near(p.x, -b[i].x, `${c.name} ${f} ${i}`); near(p.y, b[i].y, `${c.name} ${f} ${i}`); });
    const a2 = scriptCarrierV2(R, c, 1), b2 = scriptCarrierV2(L, c, -1); a2.forEach((p, i) => { near(p.x, -b2[i].x, `${c.name} ${f} 고친 스크립트 ${i}`); near(p.y, b2[i].y, `${c.name} ${f} 고친 스크립트 ${i}`); });
    const key = (s: { pos: string; p: { x: number; y: number } }, r: any, sg: number) => `${s.pos} ${(sg * s.p.x).toFixed(3)} ${s.p.y.toFixed(3)} ${r.scheme} ${r.slot ?? ""} ${r.pull ?? ""} ${r.wide ?? ""}`;
    const ra = conceptRoles(R, c, 1), rb = conceptRoles(L, c, -1);
    assert.deepEqual(R.off.map((s, i) => key(s, ra[i], 1)).sort(), L.off.map((s, i) => key(s, rb[i], -1)).sort(), `${c.name} ${f}`);
  }
});
