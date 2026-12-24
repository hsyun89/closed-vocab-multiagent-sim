// 진단 도구(gap.ts)가 "칸의 방식"이라고 부르는 것이 칸의 표가 실제로 만드는 입력과 같은가
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "../src/bundle.ts";
import { runInputOf } from "../src/runplay.ts";
import { loadLimits } from "../src/sim.ts";
import { clsOf, limOf } from "../src/run_lab.ts";
import { limits } from "../src/realroutes.ts";
import { aimOf, conceptRoles, ruleDefense, scriptCarrier, scriptCarrierV2, scriptCarrierV3, templateScene } from "../src/gap.ts";
import { DEFAULT_HANDOFF, DEFAULT_HANDOFF_SPREAD, HANDOFF_SPREAD, handoffKindOf, handoffScript, handoffScriptN21, handoffSpot, handoffStateOf, MIN_HANDOFF_DEPTH, N21_HANDOFF, speedProfile } from "../src/handoff.ts";
import { readFileSync } from "node:fs";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
const near = (a: number, b: number, what: string, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${what}: ${a} != ${b}`);
// 볼캐리어의 길만은 0.02야드까지 봐준다: 칸의 표는 좌우를 경기장 좌표로, 진단 도구는 공 기준으로 계산해 반올림이 다른데,
// stepTowardVelocity가 옆 방향의 속도를 한 걸음에 고치려 해서, 바라는 속도(6.1 yd/s)가 지금 속도의 두 배를 넘는 동안은 고친 것이 지나쳐 좌우로 번갈아 커진다
// (걸음마다 부호가 바뀌며 다섯 배쯤. 옆 가속의 한도에 닿으면 멈춘다). 반올림의 차 1e-14야드가 핸드오프 때 0.014야드가 된다 (N20의 검수가 찾음).
const PATH_TOL = 0.02;

test("칸의 방식으로 만든 입력은 칸의 표의 입력과 같다 (개발용 수비 × 대형 × 런 넷, 오른쪽)", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.filter((x) => ["Base", "Inside Zone", "Outside Zone", "Power"].includes(x.name))) {
    const play = runPlayOf(c, f, 1), sc = templateScene({ name: f, strong: 1 }, SETUP.ballX), script = scriptCarrier(sc, c, 1), v2 = scriptCarrierV2(sc, c, 1), v3 = scriptCarrierV3(sc, c, 1), aim = aimOf(sc, c, 1), roles = conceptRoles(sc, c, 1);
    for (const d of DEFENSE_BUNDLE_V2.filter((x) => !x.heldOut)) {
      const dp = buildDefense(d, play, SETUP), cell = runInputOf(play, dp, { setup: SETUP, limits: LIMITS }).input, n21 = runInputOf(play, dp, { setup: SETUP, limits: LIMITS, handoff: "n21", noAim: true }).input, old = runInputOf(play, dp, { setup: SETUP, limits: LIMITS, handoffAccel: 0.35 }).input, def = ruleDefense(d, sc), tag = `${c.name} ${f} ${d.id}`;
      assert.equal(cell.carrierScript.length, v3.length, tag); assert.deepEqual(cell.carrierLim, limits.S, tag);
      cell.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, v3[i].x, `${tag} 볼캐리어(지금의 스크립트) x ${i}`); near(p.y, v3[i].y, `${tag} 볼캐리어(지금의 스크립트) y ${i}`); });
      near(cell.aim!.x - SETUP.ballX, aim.x, `${tag} 겨냥점`); near(cell.aim!.y, aim.y, `${tag} 겨냥점`); assert.equal(n21.aim, undefined, tag); assert.equal(old.aim, undefined, tag);
      assert.equal(n21.carrierScript.length, v2.length, tag);
      n21.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, v2[i].x, `${tag} 볼캐리어(N21의 스크립트) x ${i}`); near(p.y, v2[i].y, `${tag} 볼캐리어(N21의 스크립트) y ${i}`); });
      assert.equal(old.carrierScript.length, script.length, tag);
      old.carrierScript.forEach((p, i) => { near(p.x - SETUP.ballX, script[i].x, `${tag} 볼캐리어 x ${i}`, PATH_TOL); near(p.y, script[i].y, `${tag} 볼캐리어 y ${i}`, PATH_TOL); });
      assert.equal(cell.blockers.length, sc.off.length, tag);
      cell.blockers.forEach((b, i) => { near(b.pos.x - SETUP.ballX, sc.off[i].p.x, `${tag} 블로커 ${i}`); near(b.pos.y, sc.off[i].p.y, `${tag} 블로커 ${i}`); assert.deepEqual(b.lim, limOf(sc.off[i].pos), `${tag} 블로커 ${i}`); assert.deepEqual({ ...b.role }, { ...roles[i] }, `${tag} 블로커 ${i} 역할`); });
      assert.equal(cell.defenders.length, def.length, tag);
      cell.defenders.forEach((q, i) => { near(q.pos.x - SETUP.ballX, def[i].pos.x, `${tag} 수비 ${i}`); near(q.pos.y, def[i].pos.y, `${tag} 수비 ${i}`); assert.deepEqual(q.lim, limOf(def[i].position), `${tag} 수비 ${i}`); assert.equal(q.cls, clsOf(def[i].position), `${tag} 수비 ${i}`); });
    }
  }
});

test("N21의 핸드오프 스크립트: 값은 params/run_handoff.json의 n21과 같고, 공을 받을 때의 시각, 자리, 속도가 그 값이다", () => {
  const P = JSON.parse(readFileSync(fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url)), "utf8")).n21;
  assert.equal(N21_HANDOFF.depthSplit, P.depth_split); assert.equal(N21_HANDOFF.sideSplit, P.side_split);
  for (const [mine, theirs] of [[N21_HANDOFF.underCenter, P.under_center], [N21_HANDOFF.shotgunAcross, P.shotgun_across], [N21_HANDOFF.shotgunCenter, P.shotgun_center], [N21_HANDOFF.shotgunPlaySide, P.shotgun_play_side]] as const) for (const k of ["time", "forward", "lateralShare", "lateralShift", "speed"] as const) assert.equal(mine[k], theirs[k], k);
  // [출발, 겨냥점, 종류]: 공은 x = 0. 센터 밑, 건너가는 백(오른쪽 플레이와 왼쪽 플레이), 가운데 백, 플레이 쪽 백(오른쪽과 왼쪽)
  const cases = [[{ x: 0, y: -7 }, { x: 2.25, y: 0 }, "underCenter"], [{ x: -2.5, y: -5 }, { x: 2.25, y: 0 }, "shotgunAcross"], [{ x: 2.5, y: -5 }, { x: -5, y: -0.5 }, "shotgunAcross"], [{ x: 0, y: -5.5 }, { x: 2.25, y: 0 }, "shotgunCenter"],
    [{ x: 1.5, y: -5 }, { x: 2.25, y: 0 }, "shotgunPlaySide"], [{ x: -2.5, y: -5 }, { x: -2.25, y: 0 }, "shotgunPlaySide"]] as const;
  for (const [start, aim, kind] of cases) for (const ballX of [0, 26.67]) {
    const S = { x: start.x + ballX, y: start.y }, A = { x: aim.x + ballX, y: aim.y }, st = N21_HANDOFF[kind], dir = Math.sign(aim.x);
    assert.equal(handoffKindOf(S, A, ballX), kind);
    const s = handoffScriptN21(S, A, ballX), h = s.length - 1, H = s[h], v = { x: (H.x - s[h - 1].x) / 0.1, y: (H.y - s[h - 1].y) / 0.1 };
    near(h * 0.1, st.time, "시각"); near(s[0].x, S.x, "출발"); near(s[0].y, S.y, "출발");
    near(H.y - S.y, st.forward, "앞으로 간 거리"); near(H.x - S.x, st.lateralShare * (A.x - S.x) + st.lateralShift * dir, "옆으로 간 거리"); near(Math.hypot(v.x, v.y), st.speed, "물려주는 속도");
    near(v.x * (A.y - H.y) - v.y * (A.x - H.x), 0, "속도의 방향은 겨냥점 쪽"); assert.ok(v.y > 0);
  }
  assert.equal(handoffKindOf({ x: 2, y: -5 }, { x: 0, y: 0 }, 0), "shotgunAcross");
});

test("핸드오프의 스크립트 (N22): 기본값은 params/run_handoff.json과 같고, 받는 시각과 자리가 그 값이며, 가속이 러닝백의 운동 한계 안이다", () => {
  const P = JSON.parse(readFileSync(fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url)), "utf8")), lim = limits.S, opt = (shotgun: boolean) => ({ shotgun, lim });
  assert.equal(DEFAULT_HANDOFF.qbUnderCenter, P.qb_under_center);
  for (const k of ["depth", "time", "forward", "lateralShare", "speed", "timePerYard", "forwardPerYard", "depthMin", "depthMax"] as const) assert.equal(DEFAULT_HANDOFF.underCenter[k], P.under_center[k], k);
  assert.equal(DEFAULT_HANDOFF.shotgun.length, P.shotgun.length);
  DEFAULT_HANDOFF.shotgun.forEach((g, i) => { for (const k of ["side", "time", "forward", "lateralShare", "speed"] as const) assert.equal(g[k], P.shotgun[i][k], `${P.shotgun[i].name} ${k}`); });
  // [출발, 겨냥점, 샷건인가]: 공은 x = 0
  const cases: [{ x: number; y: number }, { x: number; y: number }, boolean][] = [[{ x: 0, y: -7 }, { x: 2.25, y: 0 }, false], [{ x: 0, y: -7 }, { x: 5.5, y: 0 }, false], [{ x: 0, y: -8 }, { x: -2.25, y: 0 }, false], [{ x: 0, y: -5 }, { x: 0.5, y: 0 }, false], [{ x: 0, y: -4 }, { x: 1, y: 0 }, false],
    [{ x: -2.5, y: -5 }, { x: 2.25, y: 0 }, true], [{ x: 2.5, y: -5 }, { x: -5.5, y: -0.5 }, true], [{ x: -1, y: -5 }, { x: 2.25, y: 0 }, true], [{ x: 0, y: -7 }, { x: 2.25, y: 0 }, true], [{ x: 1.5, y: -5 }, { x: 2.25, y: 0 }, true], [{ x: -2.5, y: -5 }, { x: -5.5, y: 0 }, true]];
  for (const [start, aim, gun] of cases) for (const ballX of [0, 26.67]) {
    const S = { x: start.x + ballX, y: start.y }, A = { x: aim.x + ballX, y: aim.y }, st = handoffStateOf(S, A, ballX, gun), tag = JSON.stringify([start, aim, gun]);
    const s = handoffScript(S, A, ballX, opt(gun)), h = s.length - 1, H = handoffSpot(S, A, st), sp = s.slice(1).map((p, i) => Math.hypot(p.x - s[i].x, p.y - s[i].y) / 0.1);
    near(h, Math.max(2, Math.ceil(st.time / 0.1 - 1e-6)), `넘겨받는 눈금 ${tag}`); near(s[0].x, S.x, "출발"); near(s[0].y, S.y, "출발");
    near(H.y - S.y, st.forward, `앞으로 간 거리 ${tag}`); near(H.x - S.x, st.lateralShare * (A.x - S.x), `옆으로 간 거리 ${tag}`);
    // 길은 곧다: 모든 점이 출발점과 받는 자리를 잇는 선 위에 있고 뒤로 가지 않는다
    for (let i = 1; i <= h; i++) { near((s[i].x - S.x) * (H.y - S.y) - (s[i].y - S.y) * (H.x - S.x), 0, `곧은 길 ${tag} ${i}`, 1e-6); assert.ok(sp[i - 1] >= -1e-9); assert.ok(s[i].y >= s[i - 1].y - 1e-9, "뒤로 가지 않는다"); }
    // 가속은 한계 안: 0.1초 구간의 평균 속도의 차가 그 사이 속도에서의 한계를 넘지 않는다 (격자의 오차로 0.15 yd/s²까지 봐준다)
    for (let i = 1; i < sp.length; i++) assert.ok((sp[i] - sp[i - 1]) / 0.1 <= lim.a0 * (1 - Math.min(sp[i], sp[i - 1]) / lim.v0) + 0.15, `가속의 한계 ${tag} ${i}: ${((sp[i] - sp[i - 1]) / 0.1).toFixed(2)}`);
    // 받는 자리에는 규칙의 시각에 닿고, 그 뒤 눈금까지는 받을 때의 속도로 곧게 더 간다. 물려주는 속도: 길이 짧으면 내리고 길면 올린다. 그 밖에는 실제의 속도 그대로
    const L = Math.hypot(H.x - S.x, H.y - S.y), prof = speedProfile(L, st.time, st.speed, lim);
    near(Math.hypot(s[h].x - S.x, s[h].y - S.y), L + prof.speed * (h * 0.1 - st.time), `넘겨받는 자리 ${tag}`, 1e-6);
    near(sp[h - 1], prof.speed, `물려주는 속도 ${tag}`, 0.15); assert.ok(prof.f <= 1 + 1e-9, `가속 계수 ${tag}`);
    if (!prof.capped && !prof.cruise) near(sp[h - 1], st.speed, `실제의 속도 ${tag}`, 0.15);
    assert.ok(prof.capped ? prof.speed < st.speed : prof.speed >= st.speed - 1e-9, tag);
  }
  // 틀과 예제에 쓰는 자리에서는 속도가 실제의 값에서 크게 벗어나지 않는다
  const speedOf = (S: { x: number; y: number }, A: { x: number; y: number }, gun: boolean) => { const s = handoffScript(S, A, 0, opt(gun)), h = s.length - 1; return Math.hypot(s[h].x - s[h - 1].x, s[h].y - s[h - 1].y) / 0.1; };
  near(speedOf({ x: 0, y: -7 }, { x: 2.25, y: 0 }, false), DEFAULT_HANDOFF.underCenter.speed, "센터 밑", 0.02); near(speedOf({ x: -2.5, y: -5 }, { x: 2.25, y: 0 }, true), DEFAULT_HANDOFF.shotgun[0].speed, "건너가는 백", 0.02);
  // 경계가 절벽이 아니다: 볼캐리어를 0.2야드 옮기면 같은 시각의 자리와 물려주는 속도가 조금만 달라진다 (넘겨받는 눈금은 한 칸 달라질 수 있고, 그때도 함께 있는 눈금의 자리는 이어진다)
  for (const gun of [true, false]) for (let x = -3.4; x <= 3.4; x += 0.2) for (const y of gun ? [-5] : [-8.4, -7.8, -7.4, -7, -6.6, -6.2, -5.6, -5]) {
    const a = { x: 2.25, y: 0 }, p = handoffScript({ x, y }, a, 0, opt(gun)), q = gun ? handoffScript({ x: x + 0.2, y }, a, 0, opt(gun)) : handoffScript({ x, y: y + 0.2 }, a, 0, opt(gun)), P1 = p[p.length - 1], Q1 = q[q.length - 1];
    assert.ok(Math.abs(p.length - q.length) <= 1, `넘겨받는 눈금 ${gun} ${x.toFixed(1)} ${y}`);
    for (let k = 0; k < Math.min(p.length, q.length); k++) assert.ok(Math.hypot(p[k].x - q[k].x, p[k].y - q[k].y) < 0.35, `같은 시각의 자리 ${gun} ${x.toFixed(1)} ${y} ${k}: ${Math.hypot(p[k].x - q[k].x, p[k].y - q[k].y).toFixed(2)}`);
    const vp = Math.hypot(P1.x - p[p.length - 2].x, P1.y - p[p.length - 2].y) / 0.1, vq = Math.hypot(Q1.x - q[q.length - 2].x, Q1.y - q[q.length - 2].y) / 0.1;
    // 속도는 대개 0.3 yd/s 안에서 달라진다. 제때 닿으려면 한계까지 가속해야 하는 자리(센터 밑인데 백이 반대쪽으로 2야드 넘게 치우치고 얕음)에서만 가파르다 (0.2야드에 0.8 yd/s까지)
    assert.ok(Math.abs(vp - vq) < (!gun && x < -1.9 ? 0.9 : 0.3), `속도 ${gun} ${x.toFixed(1)} ${y}: ${vp.toFixed(2)} ${vq.toFixed(2)}`);
  }
  // 출발이 아주 얕으면 공을 받는 자리가 스크리미지 라인을 넘지 않게 줄인다
  const sneak = handoffScript({ x: 0, y: -1.5 }, { x: 0.5, y: 0 }, 0, opt(false)), sst = handoffStateOf({ x: 0, y: -1.5 }, { x: 0.5, y: 0 }, 0, false); near(handoffSpot({ x: 0, y: -1.5 }, { x: 0.5, y: 0 }, sst).y, -MIN_HANDOFF_DEPTH, "얕은 출발"); assert.ok(sneak[sneak.length - 1].y < 0, "얕은 출발: 넘겨받기 전에 스크리미지 라인을 넘지 않는다");
});

test("칸의 방식의 입력은 좌우를 뒤집으면 거울상이다", () => {
  for (const f of FORMATIONS) for (const c of CONCEPTS.slice(0, 4)) {
    const R = templateScene({ name: f, strong: 1 }, SETUP.ballX), L = templateScene({ name: f, strong: -1 }, SETUP.ballX), a = scriptCarrier(R, c, 1), b = scriptCarrier(L, c, -1);
    a.forEach((p, i) => { near(p.x, -b[i].x, `${c.name} ${f} ${i}`); near(p.y, b[i].y, `${c.name} ${f} ${i}`); });
    const a2 = scriptCarrierV2(R, c, 1), b2 = scriptCarrierV2(L, c, -1); a2.forEach((p, i) => { near(p.x, -b2[i].x, `${c.name} ${f} N21의 스크립트 ${i}`); near(p.y, b2[i].y, `${c.name} ${f} N21의 스크립트 ${i}`); });
    const a3 = scriptCarrierV3(R, c, 1), b3 = scriptCarrierV3(L, c, -1); a3.forEach((p, i) => { near(p.x, -b3[i].x, `${c.name} ${f} 지금의 스크립트 ${i}`); near(p.y, b3[i].y, `${c.name} ${f} 지금의 스크립트 ${i}`); });
    const key = (s: { pos: string; p: { x: number; y: number } }, r: any, sg: number) => `${s.pos} ${(sg * s.p.x).toFixed(3)} ${s.p.y.toFixed(3)} ${r.scheme} ${r.slot ?? ""} ${r.pull ?? ""} ${r.wide ?? ""}`;
    const ra = conceptRoles(R, c, 1), rb = conceptRoles(L, c, -1);
    assert.deepEqual(R.off.map((s, i) => key(s, ra[i], 1)).sort(), L.off.map((s, i) => key(s, rb[i], -1)).sort(), `${c.name} ${f}`);
  }
});

test("받는 상태의 퍼짐 (N30): 값은 params/run_handoff.json과 같고, 시드가 없으면 중앙값 그대로이며, 같은 시드는 같은 길, 좌우만의 후보는 시각과 깊이를 바꾸지 않는다", () => {
  const P = JSON.parse(readFileSync(fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url)), "utf8")).state_spread, pick = (o: any) => ({ time: o.time, lateral: o.lateral, forward: o.forward, speed: o.speed });
  assert.equal(DEFAULT_HANDOFF_SPREAD, P.default);
  const play = runPlayOf(CONCEPTS[1], "singleback_te", 1), dp = buildDefense(DEFENSE_BUNDLE_V2[0], play, SETUP), hand = (seed?: number, handoffSpread?: "none") => { const c = runInputOf(play, dp, { setup: SETUP, limits: LIMITS, seed, handoffSpread } as any).input.carrierScript; return c[c.length - 1].x; };
  assert.equal(hand(3, "none"), hand()); assert.notEqual(hand(3), hand()); assert.equal(hand(3), hand(3)); // 손으로 그린 런의 기본값이고, 끄면 중앙값
  assert.deepEqual(HANDOFF_SPREAD, { underCenter: pick(P.under_center), shotgun: pick(P.shotgun) });
  for (const [S, gun] of [[{ x: 0, y: -7 }, false], [{ x: -2.5, y: -5 }, true]] as const) {
    const A = { x: 2.4, y: 0 }, base = { shotgun: gun, lim: limits.S }, plain = handoffScript(S, A, 0, base), at = (spread: "lateral" | "all", seed?: number) => handoffScript(S, A, 0, { ...base, spread, seed });
    assert.deepEqual(at("all"), plain); assert.deepEqual(at("all", 7), at("all", 7));
    let moved = 0;
    for (let seed = 1; seed <= 200; seed++) { const p = at("lateral", seed), q = at("all", seed), H = p[p.length - 1];
      assert.equal(p.length, plain.length); if (Math.abs(H.x - plain[plain.length - 1].x) > 0.1) moved++;
      for (const s of [p, q]) assert.ok(s.every((o) => Number.isFinite(o.x) && Number.isFinite(o.y) && o.y < 0), JSON.stringify([gun, seed])); }
    assert.ok(moved > 100);
  }
});
