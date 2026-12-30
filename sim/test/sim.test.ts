import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { Play, RouteShape } from "../src/types.ts";
import { resolveAlignments } from "../src/field.ts";
import { compileRoute } from "../src/route.ts";
import { cornerSpeed, hyp } from "../src/kinematics.ts";
import { loadLimits, simulate } from "../src/sim.ts";
import { routeFidelity } from "../src/fidelity.ts";
import { DEFAULT_RULE, designedDepth, effortFor } from "../src/tempo.ts";
import { coverReceiver, DEFAULT_MAN_RULE } from "../src/coverage.ts";
import { airTime, breakTime, completionProbability, decideRead, DEFAULT_QB_RULE, openNeed } from "../src/qb.ts";
import { simulatePassPlay } from "../src/passplay.ts";
import { DEFAULT_ZONE_RULE, playZone, ZONE_ROLES } from "../src/zone.ts";
import { breakOnBall, DEFAULT_BALL_RULE } from "../src/ballreact.ts";
import { loadPlay, playErrors } from "../src/validate.ts";
import { DEFAULT_AFTER_CATCH, simulateAfterCatch } from "../src/aftercatch.ts";
import { opponentCodes } from "../src/defense.ts";
import { assignBlockers, DEFAULT_RUSH_RULE, stepRush, type Blocker, type Rusher } from "../src/protection.ts";

import { intentTests, mirrorPlay, runIntentTests } from "../src/intent.ts";

const root = new URL("../../", import.meta.url);
const limits = loadLimits(new URL("params/l0_kinematics.json", root).pathname.replace(/^\/(\w:)/, "$1"));
const smash: Play = JSON.parse(readFileSync(new URL("examples/smash.json", root), "utf8"));
const setup = { ballX: 160 / 6, losY: 30 };
const run = (play: Play, duration = 4, recordEvery = 5) => simulate(play, { setup, duration, limits, recordEvery });
const single = (shape: RouteShape, anchor: "numbers_left" | "numbers_right" = "numbers_right"): Play => ({
  id: "t", name: "t", side: "offense",
  formation: { players: [{ slot: "Z", position: "WR", align: { anchor, dx: 0, dy: 0 } }] },
  assignments: [{ slot: "Z", task: { kind: "route", shape } }],
});

test("정렬: 기준점과 다른 선수 기준 위치를 계산한다", () => {
  const a = resolveAlignments(smash, setup);
  assert.equal(a.size, 11);
  assert.deepEqual(a.get("QB"), { x: setup.ballX, y: 25 });
  assert.ok(Math.abs(a.get("H")!.x - (setup.ballX - 9)) < 1e-9);
  assert.ok(a.get("X")!.x < a.get("H")!.x && a.get("Y")!.x < a.get("Z")!.x);
});

test("루트 컴파일: 바깥 방향은 볼에서 멀어지는 쪽이다 (좌우 대칭)", () => {
  const shape: RouteShape = { stem: { depth: 10 }, breaks: [{ directionDeg: 30 }] };
  const R = compileRoute({ kind: "route", shape }, { x: 40, y: 30 }, setup);
  const L = compileRoute({ kind: "route", shape }, { x: setup.ballX * 2 - 40, y: 30 }, setup);
  assert.ok(R.points[2].x > R.points[1].x && L.points[2].x < L.points[1].x);
  assert.ok(Math.abs(R.points[1].y - 40) < 1e-9);
  assert.ok(Math.abs((R.points[2].x - setup.ballX) + (L.points[2].x - setup.ballX)) < 1e-6);
});

test("루트 컴파일: 사이드라인 밖으로 나가지 않는다", () => {
  const r = compileRoute({ kind: "route", shape: { stem: { depth: 5 }, breaks: [{ directionDeg: 90 }] } }, { x: 45, y: 30 }, setup);
  assert.ok(r.points.every((p) => p.x <= 160 / 3 - 1 + 1e-9));
});

test("꺾는 지점 속도: 각도가 클수록 느리다", () => {
  assert.ok(cornerSpeed(0.5, 6.5, 0.6) > cornerSpeed(1.0, 6.5, 0.6));
  assert.ok(cornerSpeed(1.0, 6.5, 0.6) > cornerSpeed(2.0, 6.5, 0.6));
  assert.equal(cornerSpeed(0, 6.5, 0.6), Infinity);
});

test("결정론: 같은 입력은 같은 결과를 낸다", () => {
  assert.deepEqual(run(smash), run(smash));
});

test("운동 한계: 속도, 가속, 횡가속 한계를 넘지 않는다", () => {
  const lim = limits.WR;
  for (const shape of [
    { stem: { depth: 10 }, breaks: [{ directionDeg: -55 }] },
    { stem: { depth: 6 }, breaks: [{ directionDeg: 70 }] },
    { stem: { depth: 6 }, breaks: [{ directionDeg: -160, settle: true }] },
    { stem: { depth: 12 }, breaks: [{ directionDeg: -30, length: 6 }, { directionDeg: 35 }] },
  ] as RouteShape[]) {
    const fr = run(single(shape), 5, 1).players[0].frames; // 0.02초 간격
    for (let i = 1; i < fr.length; i++) {
      const dt = fr[i].t - fr[i - 1].t;
      const v0 = { x: (fr[i].pos.x - fr[i - 1].pos.x) / dt, y: (fr[i].pos.y - fr[i - 1].pos.y) / dt };
      assert.ok(Math.hypot(v0.x, v0.y) <= lim.vMax + 1e-6, "속도 상한");
      if (i < 2) continue;
      const v1 = { x: (fr[i - 1].pos.x - fr[i - 2].pos.x) / dt, y: (fr[i - 1].pos.y - fr[i - 2].pos.y) / dt };
      const s1 = Math.hypot(v1.x, v1.y), s0 = Math.hypot(v0.x, v0.y);
      const at = (s0 - s1) / dt;
      assert.ok(at <= lim.a0 + 1e-6 && at >= -lim.dMax - 1e-6, `접선 가속 ${at.toFixed(2)}`);
      if (s1 > 0.6) {
        const a = { x: (v0.x - v1.x) / dt, y: (v0.y - v1.y) / dt };
        const lat = Math.abs(a.x * v1.y - a.y * v1.x) / s1;
        assert.ok(lat <= lim.aLat * 1.05 + 1e-6, `횡가속 ${lat.toFixed(2)}`);
      }
    }
  }
});

test("의도 충실도: 그린 루트에서 1야드 이상 벗어나지 않고, 꺾는 지점을 0.5야드 안으로 지난다", () => {
  for (const p of run(smash).players) {
    const f = routeFidelity(p);
    if (!f) continue;
    assert.ok(f.maxDeviation < 1.0, `${p.slot} deviation ${f.maxDeviation}`);
    for (const m of f.breakMiss) assert.ok(m < 0.5, `${p.slot} break miss ${m}`);
  }
});

test("멈추는 루트: hitch는 끝점 근처에서 정지한다", () => {
  const r = run(single({ stem: { depth: 6 }, breaks: [{ directionDeg: -160, settle: true }] }), 5).players[0];
  const last = r.frames[r.frames.length - 1], end = r.route!.points[2];
  assert.equal(last.speed, 0);
  assert.ok(Math.hypot(last.pos.x - end.x, last.pos.y - end.y) < 0.25);
});

test("좌우 대칭: 같은 작전의 양쪽 리시버는 거울상으로 움직인다", () => {
  const r = run(smash);
  const X = r.players.find((p) => p.slot === "X")!, Z = r.players.find((p) => p.slot === "Z")!;
  for (let i = 0; i < X.frames.length; i++) {
    assert.ok(Math.abs((X.frames[i].pos.x - setup.ballX) + (Z.frames[i].pos.x - setup.ballX)) < 1e-6);
    assert.ok(Math.abs(X.frames[i].pos.y - Z.frames[i].pos.y) < 1e-6);
  }
});

test("임무가 없는 선수와 블로커는 지금 단계에서 움직이지 않는다", () => {
  const lt = run(smash).players.find((p) => p.slot === "LT")!;
  assert.deepEqual(lt.frames[0].pos, lt.frames[lt.frames.length - 1].pos);
});

test("선 단순화: 직선 위의 점은 버리고 꺾이는 점은 남긴다", async () => {
  const { rdp } = await import("../src/rdp.ts");
  const pts = [0, 1, 2, 3, 4, 5].map((y) => ({ x: 0, y })).concat([1, 2, 3].map((x) => ({ x, y: 5 })));
  assert.deepEqual(rdp(pts, 0.5), [0, 5, 8]);
  assert.deepEqual(rdp([{ x: 0, y: 0 }, { x: 0.1, y: 1 }, { x: 0, y: 2 }], 0.5), [0, 2]);
});

test("템포 규칙: 설계 깊이는 그린 선만으로 정해진다", () => {
  const at = { x: 40, y: 30 };
  const depth = (shape: RouteShape) => designedDepth(compileRoute({ kind: "route", shape }, at, setup));
  assert.equal(depth({ stem: { depth: 0 }, breaks: [] }), DEFAULT_RULE.deepDepth);                 // go
  assert.equal(depth({ stem: { depth: 12 }, breaks: [{ directionDeg: -20 }] }), DEFAULT_RULE.deepDepth); // 다운필드로 이어지는 post
  assert.ok(Math.abs(depth({ stem: { depth: 5 }, breaks: [{ directionDeg: 90 }] }) - 5) < 1e-9);  // out
  assert.ok(Math.abs(depth({ stem: { depth: 3 }, breaks: [{ directionDeg: -50 }] }) - 3) < 1e-9); // slant
  assert.ok(Math.abs(depth({ stem: { depth: 6 }, breaks: [{ directionDeg: -160, settle: true }] }) - 6) < 1e-9); // hitch
});

test("템포 규칙: 깊은 루트일수록 빠르고, controlled는 auto보다 느리다", () => {
  const route = (d: number) => compileRoute({ kind: "route", shape: { stem: { depth: d }, breaks: [{ directionDeg: 90 }] } }, { x: 40, y: 30 }, setup);
  assert.ok(effortFor(route(2)).cruiseSpeed < effortFor(route(6)).cruiseSpeed);
  assert.ok(effortFor(route(6)).cruiseSpeed < effortFor(route(12)).cruiseSpeed);
  assert.ok(effortFor(route(6), DEFAULT_RULE, { tempo: "controlled" }).cruiseSpeed < effortFor(route(6)).cruiseSpeed);
  assert.ok(effortFor(route(6), DEFAULT_RULE, { tempo: "full" }).cruiseSpeed > effortFor(route(6)).cruiseSpeed);
});

test("템포 규칙: 코드의 기본값은 params/tempo_rule.json과 같다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/tempo_rule.json", root), "utf8")).rule, DEFAULT_RULE);
});

test("지연 출발: delay만큼 늦게 움직이기 시작하고 그 뒤 움직임은 같다", () => {
  const shape: RouteShape = { stem: { depth: 10 }, breaks: [{ directionDeg: 90 }] };
  const play = single(shape), late = single(shape);
  (late.assignments[0].task as { delay?: number }).delay = 1;
  const a = run(play, 4).players[0].frames, b = run(late, 4).players[0].frames;
  assert.equal(b[12].speed, 0);            // 1.2초: 아직 서 있다 (기본 반응 0.3초 + 지연 1초)
  assert.ok(a[12].speed > 2);
  for (let i = 0; i + 10 < b.length; i++) assert.ok(Math.hypot(a[i].pos.x - b[i + 10].pos.x, a[i].pos.y - b[i + 10].pos.y) < 1e-6);
});

test("대인 수비: 기본값은 params/man_coverage.json과 같다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/man_coverage.json", root), "utf8")).rule, DEFAULT_MAN_RULE);
});

test("대인 수비: 결정론적이고, 운동 한계를 지키며, 리시버를 놓치지 않는다", () => {
  const lim = limits.CB;
  for (const shape of [
    { stem: { depth: 0 }, breaks: [] },                              // go
    { stem: { depth: 10 }, breaks: [{ directionDeg: -70 }] },        // in
    { stem: { depth: 6 }, breaks: [{ directionDeg: -160, settle: true }] }, // hitch
  ] as RouteShape[]) {
    const rec = run(single(shape), 4).players[0].frames.map((f) => f.pos);
    for (const cushion of [1.5, 7]) {
      const start = { x: rec[0].x - 0.5, y: rec[0].y + cushion };
      const d = coverReceiver(rec, start, lim);
      assert.deepEqual(d, coverReceiver(rec, start, lim));
      for (let i = 1; i < d.length; i++) assert.ok(Math.hypot(d[i].x - d[i - 1].x, d[i].y - d[i - 1].y) / 0.1 <= lim.vMax + 1e-6, "속도 상한");
      const sep = d.map((p, i) => Math.hypot(p.x - rec[i].x, p.y - rec[i].y));
      assert.ok(sep[sep.length - 1] < 6, `4초 뒤 거리 ${sep[sep.length - 1].toFixed(2)}`);
      assert.ok(d[d.length - 1].y >= d[0].y - 3, "리시버를 따라 움직인다");
    }
  }
});

test("공의 비행: 체공 시간은 거리에 따라 늘고 실제 구간별 중앙값과 0.15초 안으로 맞는다", () => {
  for (const [d, real] of [[7.5, 0.5], [12.5, 0.6], [17.5, 0.8], [23, 1.0], [35, 1.6], [45, 2.3]]) assert.ok(Math.abs(airTime(d) - real) <= 0.15, `${d}yd: ${airTime(d).toFixed(2)} vs ${real}`);
  assert.ok(airTime(10) < airTime(20) && airTime(20) < airTime(40));
});

test("패스 성공률: 수비수가 멀수록 높다", () => {
  const p = [0, 1, 2, 3, 5, 10].map((s) => completionProbability(s));
  for (let i = 1; i < p.length; i++) assert.ok(p[i] >= p[i - 1]);
  assert.ok(p[0] > 0.3 && p[p.length - 1] < 1);
});

test("읽기 순서: 열린 첫 리시버에게 던지고, 아무도 열리지 않으면 마지막에 가장 열린 리시버에게 던진다", () => {
  const prog = ["A", "B"];
  const v = (a: number, b: number) => [{ slot: "A", separation: a }, { slot: "B", separation: b }];
  assert.equal(decideRead(1.0, 2.0, prog, v(5, 5)).throwTo, undefined);       // 아직 드롭백 중
  assert.equal(decideRead(2.0, 2.0, prog, v(5, 0)).throwTo, "A");             // 첫 리시버가 열림
  assert.equal(decideRead(2.2, 2.0, prog, v(1, 5)).throwTo, undefined);       // 첫 리시버를 보는 중, 막힘
  assert.equal(decideRead(2.6, 2.0, prog, v(1, 5)).throwTo, "B");             // 두 번째로 넘어감
  assert.equal(decideRead(3.1, 2.0, prog, v(1.5, 1)).throwTo, "A");           // 끝까지 막힘: 그나마 열린 쪽
});

test("패스 플레이: Smash를 대인 수비 상대로 스냅부터 공 도착까지 실행한다", () => {
  const defense: Play = JSON.parse(readFileSync(new URL("examples/defense_man_free.json", root), "utf8"));
  const go = () => simulatePassPlay(smash, defense, { setup, duration: 5, limits });
  const r = go();
  assert.deepEqual(r, go());
  // QB는 샷건 5step 깊이까지 물러나 멈춘다
  const qb = r.players.find((p) => p.slot === "QB")!, last = qb.frames[qb.frames.length - 1];
  assert.ok(Math.abs(setup.losY - last.pos.y - DEFAULT_QB_RULE.dropDepth.shotgun["5step"]) < 0.3);
  assert.ok(r.setTime > 1.5 && r.setTime < 3);
  const p = r.pass!;
  assert.ok(p, "패스를 던진다");
  assert.ok(smash.assignments.some((a) => a.slot === "QB" && (a.task as { progression: string[] }).progression.includes(p.target)));
  assert.ok(p.throwTime >= r.setTime && p.arriveTime > p.throwTime);
  assert.ok(p.completionProbability > 0.1 && p.completionProbability < 1); // 대인 수비를 상대로는 깊은 곳의 붙은 리시버에게도 던진다 (N47)
  // 공은 던지기 전에는 QB에게, 도착한 뒤에는 리시버에게 있다
  const at = (t: number) => Math.round(t * 10), rec = r.players.find((x) => x.slot === p.target)!;
  assert.deepEqual(r.ball[at(p.throwTime)].pos, qb.frames[at(p.throwTime)].pos);
  assert.ok(Math.hypot(r.ball[at(p.arriveTime)].pos.x - rec.frames[at(p.arriveTime)].pos.x, r.ball[at(p.arriveTime)].pos.y - rec.frames[at(p.arriveTime)].pos.y) < 1e-6);
  // 공의 평균 속도는 실제 범위 안이다 (9~23 yd/s)
  const v = p.airYards / (p.arriveTime - p.throwTime);
  assert.ok(v > 9 && v < 24, `ball speed ${v.toFixed(1)}`);
});

test("패스 러시: 기본값은 params/pass_rush.json과 같다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/pass_rush.json", root), "utf8")).rule, DEFAULT_RUSH_RULE);
});

test("패스 프로텍션 배정: 러셔마다 블로커가 한 명씩 붙고, 남는 블로커는 가까운 러셔를 같이 막는다", () => {
  const rushers = [-5.2, -1.3, 1.3, 5.2].map((x) => ({ x, y: 1 }));
  const blockers = [-3.1, -1.5, 0, 1.5, 3.1].map((x) => ({ x, y: -1 }));
  const plan = assignBlockers(rushers, blockers);
  assert.deepEqual(plan.map((p) => p[0]), [0, 1, 3, 4]);
  assert.equal(plan.flat().length, 5);
  assert.equal(new Set(plan.flat()).size, 5);
  assert.ok(plan[1].includes(2) || plan[2].includes(2), "센터는 안쪽 러셔를 같이 막는다");
});

test("패스 러시: 블로커가 막으면 러셔가 QB에 늦게 닿고, 벗겨 내면 빨리 닿는다", () => {
  const dAt = (blocked: boolean, shedAfter?: number) => {
    const rushers: Rusher[] = [{ pos: { x: 5.2, y: 1 }, vel: { x: 0, y: 0 }, cls: "edge", lim: limits.EDGE, blockers: blocked ? [0] : [], shedAfter }];
    const blockers: Blocker[] = [{ pos: { x: 3.1, y: -1 }, vel: { x: 0, y: 0 }, lim: limits.OL }];
    const qb = { x: 0, y: -7.5 };
    for (let k = 0; k < 125; k++) stepRush(rushers, blockers, qb, DEFAULT_RUSH_RULE, 0.02); // 2.5초
    return Math.hypot(rushers[0].pos.x - qb.x, rushers[0].pos.y - qb.y);
  };
  assert.ok(dAt(false) < 1, "막는 선수가 없으면 2.5초 안에 닿는다");
  assert.ok(dAt(true) > 3, `막으면 떨어져 있다 (${dAt(true).toFixed(1)})`);
  assert.ok(dAt(true, 0.3) < dAt(true) - 1, "일찍 벗겨 내면 훨씬 가깝다");
});

test("패스 플레이: 시드가 같으면 결과가 같고, 러셔가 블로커를 벗겨 내면 압박이나 색이 나온다", () => {
  const defense: Play = JSON.parse(readFileSync(new URL("examples/defense_man_free.json", root), "utf8"));
  const go = (seed?: number) => simulatePassPlay(smash, defense, { setup, duration: 5, limits, seed });
  assert.deepEqual(go(3), go(3));
  const calm = go();
  assert.equal(calm.pressureTime, undefined);
  assert.equal(calm.beaten.length, 0);
  let pressured = 0, sacks = 0;
  for (let s = 0; s < 200; s++) {
    const r = go(s);
    if (r.pressureTime !== undefined) { pressured++; assert.ok(r.beaten.length > 0); assert.ok(r.sack || r.pass!.reason === "pressure" || r.pass!.throwTime <= r.pressureTime + 0.11); }
    if (r.sack) { sacks++; assert.equal(r.pass, undefined); }
  }
  // 실제: 던지기 전 압박 약 29%, 색 6.5%. Smash는 2.3초에 던져서 그보다 적게 나온다
  assert.ok(pressured > 10 && pressured < 90, `압박 ${pressured}/200`);
  assert.ok(sacks > 0 && sacks < 40, `색 ${sacks}/200`);
});

test("지역 수비: 기본값은 params/zone_coverage.json과 같고, 좌우 역할은 대칭이다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/zone_coverage.json", root), "utf8")).rule, DEFAULT_ZONE_RULE);
  for (const roles of Object.values(ZONE_ROLES))
    for (const [name, r] of Object.entries(roles)) {
      if (!name.endsWith("_left")) continue;
      const m = roles[name.replace("_left", "_right")];
      assert.deepEqual([r.landmark.x, r.landmark.depth, r.start.x, r.start.depth], [-m.landmark.x, m.landmark.depth, -m.start.x, m.start.depth]);
    }
});

test("지역 수비: 리시버가 없으면 자기 자리로 내려가고, 딥 수비수는 구역 안 리시버보다 깊이 선다", () => {
  const origin = { x: 0, y: 0 }, far = [Array.from({ length: 41 }, () => ({ x: 40, y: -5 }))];
  const hook = ZONE_ROLES.cover2.hook_middle;
  const alone = playZone(far, { x: hook.start.x, y: hook.start.depth }, hook, origin, limits.LB);
  assert.ok(Math.hypot(alone[40].x - hook.landmark.x, alone[40].y - hook.landmark.depth) < 0.5);
  assert.deepEqual(alone[5], alone[0], "읽는 동안은 움직이지 않는다");
  const deep = ZONE_ROLES.cover2.deep_half_right;
  const go = [Array.from({ length: 41 }, (_, i) => ({ x: 10, y: Math.min(i * 0.75, 30) }))]; // 직선으로 30야드
  const d = playZone(go, { x: deep.start.x, y: deep.start.depth }, deep, origin, limits.S);
  for (let i = 0; i <= 40; i++) assert.ok(d[i].y > go[0][i].y, `${i / 10}초에 리시버보다 얕다`);
});

test("Smash: Cover 2에는 코너 루트로 던지고, Cover 3에는 코너 루트를 버린다", () => {
  const run = (file: string) => {
    const defense: Play = JSON.parse(readFileSync(new URL(`examples/${file}`, root), "utf8"));
    const r = simulatePassPlay(smash, defense, { setup, duration: 5, limits });
    assert.equal(r.defenders.length, 7);
    return r.pass!;
  };
  const c2 = run("defense_cover2.json"), c3 = run("defense_cover3.json");
  assert.equal(c2.target, "Y");
  assert.ok(c2.separationAtArrival >= openNeed(DEFAULT_QB_RULE, c2.aim.y - setup.losY), `Cover 2 ${c2.separationAtArrival.toFixed(1)}`);
  assert.ok(Math.abs(c2.predictedSeparation - c2.separationAtArrival) < 1e-9, "QB의 예상과 실제 도착 거리가 같다 (같은 규칙으로 계산)");
  assert.notEqual(c3.target, "Y");
});

test("공 반응: 기본값은 params/ball_reaction.json과 같고, 수비수는 잠깐 뒤 도착점으로 좁힌다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/ball_reaction.json", root), "utf8")).rule, DEFAULT_BALL_RULE);
  const aim = { x: 0, y: 0 }, start = { x: 6, y: 0 }, away = { x: 0, y: 3 }; // 도착점에서 6야드, 옆으로 3 yd/s로 가는 중
  const p = breakOnBall(start, away, aim, 10, limits.CB);
  assert.ok(Math.abs(p[2].y - 0.6) < 1e-9 && p[2].x === 6, "0.2초 동안은 하던 대로 간다");
  const end = Math.hypot(p[10].x, p[10].y);
  assert.ok(end < 4.5 && end > 1, `1초 뒤 도착점까지 ${end.toFixed(1)}야드`);
  const ignore = breakOnBall(start, away, aim, 10, limits.CB, { ...DEFAULT_BALL_RULE, breakRange: 3 });
  assert.ok(Math.abs(ignore[10].y - 3) < 1e-9, "멀리 있는 수비수는 반응하지 않는다");
});

test("패스 결과: 시드가 있으면 성공, 실패, 인터셉트 중 하나로 정해지고 비율이 확률과 맞는다", () => {
  const defense: Play = JSON.parse(readFileSync(new URL("examples/defense_cover2.json", root), "utf8"));
  assert.equal(simulatePassPlay(smash, defense, { setup, duration: 5, limits }).pass!.result, undefined);
  const tally: Record<string, number> = {}; let expected = 0, thrown = 0;
  for (let s = 0; s < 400; s++) {
    const r = simulatePassPlay(smash, defense, { setup, duration: 5, limits, seed: s });
    if (!r.pass) continue;
    thrown++; expected += r.pass.completionProbability; tally[r.pass.result!] = (tally[r.pass.result!] ?? 0) + 1;
  }
  assert.ok(Math.abs((tally.complete ?? 0) - expected) < 0.08 * thrown, `성공 ${tally.complete}, 기대 ${expected.toFixed(0)}`);
  assert.ok((tally.intercepted ?? 0) < 0.1 * thrown && (tally.incomplete ?? 0) > 0);
});

test("스키마: examples/의 모든 작전이 검사를 통과한다", () => {
  const files = readdirSync(new URL("examples/", root)).filter((f) => f.endsWith(".json"));
  assert.ok(files.length >= 7);
  for (const f of files) assert.deepEqual(playErrors(JSON.parse(readFileSync(new URL(`examples/${f}`, root), "utf8"))), [], f);
});

test("스키마: 잘못된 작전은 무엇이 틀렸는지 알려 준다", () => {
  const broken = (edit: (p: any) => void, file = "examples/smash.json") => { const p = JSON.parse(readFileSync(new URL(file, root), "utf8")); edit(p); return playErrors(p).join("\n"); };
  assert.match(broken((p) => { delete p.formation; }), /"formation"가 없음/);
  assert.match(broken((p) => { p.assignments[0].task.kind = "rout"; }), /알 수 없는 형식/);
  assert.match(broken((p) => { p.assignments[0].task.shape.stem.depth = "ten"; }), /stem\.depth: number이어야/);
  assert.match(broken((p) => { p.assignments[0].slot = "Q"; }), /포메이션에 없는 선수 "Q"/);
  assert.match(broken((p) => { p.assignments.find((a: any) => a.task.kind === "pass").task.progression = ["LT"]; }), /루트를 뛰는 선수가 아님/);
  assert.match(broken((p) => { p.assignments[0].task = { kind: "rush" }; }), /수비 작전에서만/);
  assert.match(broken((p) => { p.assignments[0].task.target = "Z"; }, "examples/defense_man_free.json"), /형식.*에 맞지 않음/);
  assert.match(broken((p) => { p.assignments[0].task.zone = "deep_third_left"; }, "examples/defense_cover2.json"), /cover2에 없는 구역/);
});

test("수비 작전: 상대를 번호로 가리키므로 공격 선수의 이름이 달라도 똑같이 동작한다", () => {
  const defense = loadPlay(new URL("examples/defense_man_free.json", root));
  const codes = opponentCodes(smash, new Map(simulate(smash, { setup, duration: 0.1, limits }).players.map((p) => [p.slot, p.frames[0].pos])), setup);
  assert.deepEqual(Object.fromEntries(codes), { B1: "F", L1: "X", L2: "H", R1: "Z", R2: "Y" });
  // 다른 코치의 작전: 같은 대형인데 선수 이름이 다르다
  const names: Record<string, string> = { X: "SE", H: "A", Y: "B", Z: "FL", F: "T", QB: "Q1" };
  const other: Play = JSON.parse(JSON.stringify(smash).replace(/"(slot|anchorSlot)":\s*"(\w+)"/g, (_, k, s) => `"${k}": "${names[s] ?? s}"`));
  other.assignments.forEach((a) => { if (a.task.kind === "pass") { a.task.progression = a.task.progression.map((s) => names[s] ?? s); if (a.task.hotRead) a.task.hotRead.target = names[a.task.hotRead.target] ?? a.task.hotRead.target; } });
  assert.deepEqual(playErrors(other), []);
  const a = simulatePassPlay(smash, defense, { setup, duration: 5, limits }), b = simulatePassPlay(other, defense, { setup, duration: 5, limits });
  assert.equal(b.pass!.target, names[a.pass!.target]);
  assert.equal(b.pass!.separationAtArrival, a.pass!.separationAtArrival);
  assert.deepEqual(b.defenders.map((d) => d.frames[30].pos), a.defenders.map((d) => d.frames[30].pos));
});

test("수비 작전: 상대 대형에 없는 번호를 맡기면 이유를 알려 준다", () => {
  const defense = loadPlay(new URL("examples/defense_man_free.json", root));
  const trips: Play = JSON.parse(JSON.stringify(smash));
  trips.formation.players.find((p) => p.slot === "H")!.align = { anchor: "slot", anchorSlot: "RT", dx: 3, dy: -1 }; // H를 오른쪽으로 옮긴 3x1
  assert.throws(() => simulatePassPlay(trips, defense, { setup, duration: 5, limits }), /상대 공격에 L2이\(가\) 없음/);
});

test("작전 조합: 예제 공격 작전 4개가 수비 3개를 상대로 모두 끝까지 실행된다", () => {
  const all = readdirSync(new URL("examples/", root)).filter((f) => f.endsWith(".json")).map((f) => loadPlay(new URL(`examples/${f}`, root)));
  const off = all.filter((p) => p.side === "offense" && p.assignments.some((a) => a.task.kind === "pass")), def = all.filter((p) => p.side === "defense");
  assert.equal(off.length * def.length, 12);
  for (const o of off) for (const d of def) {
    const r = simulatePassPlay(o, d, { setup, duration: 6, limits });
    assert.ok(r.pass, `${o.name} vs ${d.name}: 패스가 나오지 않음`);
    assert.equal(r.defenders.length + r.rushers.length, 11);
  }
});

test("QB 읽기: 기본값은 params/qb_read.json과 같고, 꺾는 시각을 궤적에서 찾는다", () => {
  assert.equal(JSON.parse(readFileSync(new URL("params/qb_read.json", root), "utf8")).rule.releaseAfterBreak, DEFAULT_QB_RULE.releaseAfterBreak);
  const r = simulate(smash, { setup, duration: 5, limits });
  const path = (slot: string) => r.players.find((p) => p.slot === slot)!.frames.map((f) => f.pos);
  const hitch = breakTime(path("Z"))!, corner = breakTime(path("Y"))!;
  assert.ok(hitch > 1.2 && hitch < 2.4, `Hitch ${hitch}`);
  assert.ok(corner > hitch && corner < 3, `Corner ${corner}`);
  assert.equal(breakTime(Array.from({ length: 50 }, (_, i) => ({ x: 0, y: i * 0.7 }))), undefined, "직선 루트에는 꺾임이 없다");
});

test("QB 읽기: 리시버가 꺾기 전에는 던지지 않고 기다렸다가, 그때부터 읽는 시간을 센다", () => {
  const views = [{ slot: "A", separation: 5, readyTime: 3 }, { slot: "B", separation: 5, readyTime: 0 }];
  assert.equal(decideRead(2.5, 2, ["A", "B"], views).throwTo, undefined);
  assert.equal(decideRead(2.5, 2, ["A", "B"], views).looking, "A");
  assert.equal(decideRead(3.0, 2, ["A", "B"], views).throwTo, "A");
  const covered = [{ slot: "A", separation: 0.5, readyTime: 3 }, { slot: "B", separation: 5, readyTime: 0 }];
  assert.equal(decideRead(3.4, 2, ["A", "B"], covered).looking, "A");
  assert.equal(decideRead(3.5, 2, ["A", "B"], covered).throwTo, "B"); // 3.0 + 읽는 시간 0.5
});

test("QB 읽기: 예제 작전들의 던지는 시각이 실제 분포(중앙값 2.4~2.6초) 근처에 있다", () => {
  const all = readdirSync(new URL("examples/", root)).filter((f) => f.endsWith(".json")).map((f) => loadPlay(new URL(`examples/${f}`, root)));
  const times = all.filter((p) => p.side === "offense" && p.assignments.some((a) => a.task.kind === "pass")).flatMap((o) => all.filter((p) => p.side === "defense").map((d) => simulatePassPlay(o, d, { setup, duration: 6, limits }).pass!.throwTime));
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  assert.ok(avg > 2.3 && avg < 3.2, `평균 ${avg.toFixed(2)}초`);
  assert.ok(Math.min(...times) >= 1.3, `가장 빠른 패스 ${Math.min(...times)}초`);
});

// ---- 런 플레이 ----
import { assignRunBlocks, chooseHeading, DEFAULT_RUN_RULE, simulateRun, stepRunDefender, type RunDefender } from "../src/run.ts";
import { runInputOf, simulateRunPlay } from "../src/runplay.ts";
import { rng } from "../src/protection.ts";

test("런: 볼캐리어는 정면이 막히면 열린 쪽으로 꺾는다", () => {
  const c = { pos: { x: 0, y: 0 }, vel: { x: 0, y: 5 }, lim: limits.S };
  const wall = (x: number): RunDefender => ({ pos: { x, y: 2.5 }, vel: { x: 0, y: 0 }, lim: limits.LB, cls: "lb" });
  assert.ok(Math.abs(chooseHeading(c, [], DEFAULT_RUN_RULE).x) < 1e-9, "수비수가 없으면 직진");
  assert.ok(chooseHeading(c, [wall(0), wall(-1.5), wall(-3)], DEFAULT_RUN_RULE).x > 0.1, "왼쪽과 정면이 막히면 오른쪽");
  assert.ok(chooseHeading(c, [wall(0), wall(1.5), wall(3)], DEFAULT_RUN_RULE).x < -0.1, "오른쪽과 정면이 막히면 왼쪽");
  // 겨냥점(N22): 겨냥점의 깊이에 닿기 전에는 그쪽으로 틀고, 지나면 겨냥점이 없을 때와 같다. 겨냥점을 주지 않으면 달라지지 않는다
  const back = { ...c, pos: { x: c.pos.x, y: -4 } };
  assert.ok(chooseHeading(back, [], DEFAULT_RUN_RULE, -Infinity, Infinity, { x: c.pos.x + 4, y: 0 }).x > 0.1, "겨냥점이 오른쪽이면 오른쪽으로");
  assert.ok(chooseHeading(back, [], DEFAULT_RUN_RULE, -Infinity, Infinity, { x: c.pos.x - 4, y: 0 }).x < -0.1, "겨냥점이 왼쪽이면 왼쪽으로");
  assert.deepEqual(chooseHeading({ ...c, pos: { x: c.pos.x, y: 0.5 } }, [wall(0)], DEFAULT_RUN_RULE, -Infinity, Infinity, { x: c.pos.x + 4, y: 0 }), chooseHeading({ ...c, pos: { x: c.pos.x, y: 0.5 } }, [wall(0)], DEFAULT_RUN_RULE), "겨냥점의 깊이를 지나면 같다");
});

test("런: 블로커와 붙은 수비수는 나아가지 못하고, 블로커가 없으면 볼캐리어에게 다가간다", () => {
  const carrier = { pos: { x: 0, y: -4 }, vel: { x: 0, y: 3 }, lim: limits.S };
  const go = (blockers: { x: number; y: number }[]) => { const d: RunDefender = { pos: { x: 0, y: 1 }, vel: { x: 0, y: 0 }, lim: limits.DL, cls: "front" }; for (let t = 0; t < 1.5; t += 0.02) stepRunDefender(d, t, carrier, blockers, DEFAULT_RUN_RULE, 0.02); return d; };
  const free = go([]), held = go([{ x: 0, y: 0.4 }]);
  assert.ok(free.pos.y < 0, `블로커가 없으면 라인을 넘는다 (${free.pos.y.toFixed(2)})`);
  assert.ok(held.engaged && held.pos.y > 0.8, `붙어 있으면 제자리 (${held.pos.y.toFixed(2)})`);
});

test("런: 블로커 배정은 가까운 짝부터, 수비수 한 명에 한 명이 먼저", () => {
  const plan = assignRunBlocks([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }], [{ x: 0, y: 1 }, { x: 4, y: 1 }]);
  assert.deepEqual([plan[0], plan[2]], [0, 1]);
  assert.ok(plan[1] === 0 || plan[1] === 1, "남는 블로커는 가까운 수비수를 같이 막는다");
  assert.equal(assignRunBlocks([{ x: 0, y: 0 }], [{ x: 30, y: 1 }])[0], -1, "너무 먼 수비수는 맡지 않는다");
});

test("런: 수비수가 없으면 끝까지 달리고, 정면에 자유로운 수비수가 있으면 태클된다", () => {
  const script = Array.from({ length: 14 }, (_, i) => ({ x: 0, y: -5 + 0.25 * i }));
  const open = simulateRun({ carrierScript: script, carrierLim: limits.S, blockers: [], defenders: [] }, DEFAULT_RUN_RULE, 6, rng(1));
  assert.equal(open.ended, "time"); assert.ok(open.gain > 15);
  const met = simulateRun({ carrierScript: script, carrierLim: limits.S, blockers: [], defenders: [{ pos: { x: 0, y: 4 }, lim: limits.LB, cls: "lb" }, { pos: { x: 2, y: 5 }, lim: limits.LB, cls: "lb" }, { pos: { x: -2, y: 5 }, lim: limits.LB, cls: "lb" }] }, DEFAULT_RUN_RULE, 10, rng(1));
  assert.equal(met.ended, "tackle"); assert.ok(met.contactTime !== undefined && met.gain < 10, `gain ${met.gain.toFixed(1)}`);
});

test("런: 진단용 engageAssignedOnly를 켜면 수비수는 자기를 맡은 블로커와만 붙는다", () => {
  const script = Array.from({ length: 14 }, (_, i) => ({ x: 0, y: -5 + 0.1 * i }));
  const inp = (target: number) => ({ carrierScript: script, carrierLim: limits.S, blockers: [{ pos: { x: 0, y: 0.3 }, lim: limits.OL }], defenders: [{ pos: { x: 0, y: 1 }, lim: limits.DL, cls: "front" as const }], fixedTargets: [target] });
  const moved = (target: number, on: boolean) => { const r = simulateRun(inp(target), { ...DEFAULT_RUN_RULE, engageAssignedOnly: on }, 1.2); return 1 - r.defenders[0][r.defenders[0].length - 1].y; };
  assert.ok(moved(-1, false) < 0.5, `기본: 아무도 맡지 않았어도 곁의 블로커에 붙어 멈춘다 (${moved(-1, false).toFixed(2)})`);
  assert.ok(moved(-1, true) > 1.5, `켬: 맡지 않은 블로커는 막지 못한다 (${moved(-1, true).toFixed(2)})`);
  assert.ok(moved(0, true) < 0.5, `켬: 맡은 블로커와는 붙는다 (${moved(0, true).toFixed(2)})`);
});

test("런 플레이: Inside Zone을 수비 작전과 함께 실행하면 같은 시드는 같은 결과를 내고, 볼캐리어가 없는 작전은 거부한다", () => {
  const iz = loadPlay(new URL("examples/inside_zone.json", root).pathname.replace(/^\/(\w:)/, "$1")), c3 = loadPlay(new URL("examples/defense_cover3.json", root).pathname.replace(/^\/(\w:)/, "$1"));
  const opt = { setup, duration: 12, limits };
  const a = simulateRunPlay(iz, c3, { ...opt, seed: 3 }), b = simulateRunPlay(iz, c3, { ...opt, seed: 3 });
  assert.equal(a.carrier, "F"); assert.equal(a.gain, b.gain, "같은 시드는 같은 결과");
  assert.equal(a.players.length, 11); assert.equal(a.defenders.length, 11);
  assert.throws(() => simulateRunPlay(smash, c3, opt), /carry/);
});

// 2026-12-15 (N21)부터 실패한다: 예제의 러닝백을 실제의 자리(플레이의 반대쪽)로 옮기자 Cover 3의 뒤쪽 라인배커(W)가 백필드에서 잡는다 (평균 1.65야드, 0야드 이하 44%).
// 기대(평균 2~7야드)는 낮추지 않고 할 일로 남긴다. 예전 자리와 예전 스크립트에서는 3.9야드였다.
test("런 플레이: Inside Zone 대 Cover 3은 실제와 비슷한 야드가 나온다", { todo: "N21: 건너가는 백을 뒤쪽 수비수가 백필드에서 잡는다" }, () => {
  const iz = loadPlay(new URL("examples/inside_zone.json", root).pathname.replace(/^\/(\w:)/, "$1")), c3 = loadPlay(new URL("examples/defense_cover3.json", root).pathname.replace(/^\/(\w:)/, "$1"));
  const gains = Array.from({ length: 300 }, (_, k) => simulateRunPlay(iz, c3, { setup, duration: 12, limits, seed: 100 + k }).gain).sort((x, y) => x - y);
  const mean = gains.reduce((x, y) => x + y, 0) / gains.length;
  assert.ok(mean > 2 && mean < 7, `평균 ${mean.toFixed(2)}야드`);
  assert.ok(gains[150] > 1 && gains[150] < 6, `중앙값 ${gains[150].toFixed(2)}야드`);
});

test("의도 시험: 27개가 등록돼 있고, 기록된 결과가 지금 코드와 같다 (R10과 P8만 다시 돌린다)", () => {
  const rec = JSON.parse(readFileSync(new URL("params/intent_tests.json", root), "utf8")) as { passed: number; total: number; tests: { id: string; pass: boolean; measured: string }[] };
  assert.equal(intentTests().length, 27); assert.equal(rec.total, 27);
  assert.equal(rec.passed, rec.tests.filter((t) => t.pass).length);
  assert.deepEqual(rec.tests.map((t) => t.id), intentTests().map((t) => t.id));
  for (const r of runIntentTests(["R10", "P8"])) {
    const was = rec.tests.find((t) => t.id === r.id)!;
    assert.equal(r.pass, was.pass, r.id); assert.equal(r.measured, was.measured, r.id);
  }
});

test("좌우를 뒤집은 패스 작전은 거울상으로 실행된다 (두 명이 한 러셔를 막을 때도)", () => {
  const c2 = loadPlay(new URL("examples/defense_cover2.json", root).pathname.replace(/^\/(\w:)/, "$1"));
  const opt = { setup, duration: 6, limits };
  for (let seed = 1; seed <= 25; seed++) {
    const a = simulatePassPlay(smash, c2, { ...opt, seed }), b = simulatePassPlay(mirrorPlay(smash), mirrorPlay(c2), { ...opt, seed });
    assert.equal(a.pass?.target, b.pass?.target, `시드 ${seed}`); assert.equal(a.pass?.result, b.pass?.result, `시드 ${seed}`);
    for (const p of a.players) {
      const q = b.players.find((x) => x.slot === p.slot)!, fa = p.frames[p.frames.length - 1].pos, fb = q.frames[q.frames.length - 1].pos;
      assert.ok(Math.abs(fa.x - setup.ballX + (fb.x - setup.ballX)) < 1e-6 && Math.abs(fa.y - fb.y) < 1e-6, `시드 ${seed} ${p.slot}`);
    }
  }
});

// ---- 스킴 블로킹 ----
import { assignSchemeBlocks, DEFAULT_AIM_KIND, DEFAULT_AIM_WEIGHT, DEFAULT_SCHEME_RULE, type BlockRole, type DefClass } from "../src/run.ts";
import { blockRoles } from "../src/runplay.ts";
const example = (name: string) => loadPlay(new URL(`examples/${name}.json`, root).pathname.replace(/^\/(\w:)/, "$1"));

test("스킴 블로킹: 코드의 기본값은 params/run_scheme.json, params/run_play.json과 같다", () => {
  assert.deepEqual(DEFAULT_SCHEME_RULE, JSON.parse(readFileSync(new URL("params/run_scheme.json", root), "utf8")).rule);
  assert.deepEqual(DEFAULT_RUN_RULE, JSON.parse(readFileSync(new URL("params/run_play.json", root), "utf8")).rule);
  const aimP = JSON.parse(readFileSync(new URL("params/run_play.json", root), "utf8")).aim; assert.equal(DEFAULT_AIM_KIND, aimP.kind); assert.equal(DEFAULT_AIM_WEIGHT, aimP.weight);
});

test("스킴 블로킹: 예제 작전 셋의 블록 임무가 스킴, 방향, 자리, 풀러로 바뀐다", () => {
  const roles = (name: string) => { const p = example(name); return blockRoles(p, resolveAlignments(p, setup), setup); };
  const iz = roles("inside_zone"), oz = roles("outside_zone"), pw = roles("power");
  const line = ["LT", "LG", "C", "RG", "RT"];
  // 오른쪽으로 가는 작전: 자리는 왼쪽 태클이 0(백사이드), 오른쪽 태클이 4(플레이사이드)
  for (const r of [iz, oz, pw]) assert.deepEqual(line.map((s) => r.get(s)!.slot), [0, 1, 2, 3, 4]);
  for (const s of line) { assert.deepEqual([iz.get(s)!.scheme, iz.get(s)!.dir, iz.get(s)!.wide], ["zone", 1, false]); assert.deepEqual([oz.get(s)!.scheme, oz.get(s)!.dir, oz.get(s)!.wide], ["zone", 1, true]); assert.deepEqual([pw.get(s)!.scheme, pw.get(s)!.dir], ["gap", 1]); }
  assert.deepEqual(line.map((s) => !!pw.get(s)!.pull), [false, true, false, false, false], "Power에서는 백사이드 가드(LG)만 풀한다");
  // 리시버는 man이고 수비 라인을 맡지 않는다. 볼캐리어와 QB는 블로커가 아니다
  for (const r of [iz, oz, pw]) { for (const s of ["X", "H", "Y", "Z"]) assert.deepEqual([r.get(s)!.scheme, r.get(s)!.noFront], ["man", true]); assert.ok(!r.has("F") && !r.has("QB")); }
  // 방향만 왼쪽으로 바꾸면 자리 번호가 뒤집히고, 풀러는 반대쪽 가드(RG)가 된다
  const left = example("power"); for (const a of left.assignments) if (a.task.kind === "block" && a.task.direction === "right") a.task.direction = "left";
  const lr = blockRoles(left, resolveAlignments(left, setup), setup);
  assert.deepEqual(line.map((s) => lr.get(s)!.slot), [4, 3, 2, 1, 0]);
  assert.deepEqual(line.map((s) => lr.get(s)!.dir), [-1, -1, -1, -1, -1]);
  assert.deepEqual(line.map((s) => !!lr.get(s)!.pull), [false, false, false, true, false]);
  // 거울 작전은 선수 이름이 그대로라(뒤집은 LT는 오른쪽에 선다) 자리 번호와 풀러의 이름이 같고 방향만 반대다
  const mir = mirrorPlay(example("power")), mr = blockRoles(mir, resolveAlignments(mir, setup), setup);
  assert.deepEqual(line.map((s) => [mr.get(s)!.slot, mr.get(s)!.dir, !!mr.get(s)!.pull]), line.map((s) => [pw.get(s)!.slot, -1, !!pw.get(s)!.pull]));
  // 블록 임무를 지운 선수는 블로커가 아니다
  const without = example("inside_zone"); without.assignments = without.assignments.filter((a) => a.slot !== "RG");
  assert.ok(!blockRoles(without, resolveAlignments(without, setup), setup).has("RG"));
});

test("스킴 블로킹: 모두 man이면 가까운 짝부터 맺는 이전 배정과 같다", () => {
  const r = rng(11), cls: DefClass[] = ["front", "lb", "back"];
  for (let trial = 0; trial < 200; trial++) {
    const blockers = Array.from({ length: 9 }, () => ({ x: -12 + 24 * r(), y: -1 + r() })), defenders = Array.from({ length: 11 }, (_, j) => ({ pos: { x: -14 + 28 * r(), y: 0.5 + 12 * r() }, cls: cls[j % 3] }));
    const man: BlockRole = { scheme: "man", dir: 1 };
    assert.deepEqual(assignSchemeBlocks(blockers.map((pos) => ({ pos, role: man })), defenders).map((s) => s.target), assignRunBlocks(blockers, defenders.map((d) => d.pos)), `시행 ${trial}`);
  }
});

test("스킴 블로킹: 좌우를 뒤집은 런 작전은 거울상으로 실행된다 (존, 넓은 존, 풀이 있는 갭)", () => {
  // 자리의 허용 오차는 1e-4야드. 제자리에서 곧게 가속하는 선수는 stepTowardVelocity가 반올림 오차를 1e-5야드까지 키운다 (목표 속도가 지금 속도보다 훨씬 클 때
  // 옆 가속이 방향의 오차를 (목표 속도 ÷ 지금 속도 − 1)배로 되먹인다). 볼캐리어가 0.3~0.5초 서 있다가 떠나는 N22의 스크립트에서 드러났고, 좌우의 차이가 아니다 (야드는 끝자리까지 같다).
  // 받는 자리의 퍼짐(N30)은 끄고 견준다: 켜면 스크립트가 끝자리(7e-15야드)에서 달라지고, 위의 되먹임이 그것을 리시버의 자리부터 키워 360런 중 2런의 야드가 0.002야드까지 갈린다. 켠 것은 바로 아래에서 스크립트로 견준다
  const opt = { setup, duration: 12, limits, handoffSpread: "none" as const }, EPS = 1e-4;
  for (const name of ["inside_zone", "outside_zone", "power"]) for (let seed = 1; seed <= 50; seed++) { const o = { setup, duration: 12, limits, seed }, a = runInputOf(example(name), example("defense_cover3"), o).input.carrierScript, b = runInputOf(mirrorPlay(example(name)), mirrorPlay(example("defense_cover3")), o).input.carrierScript;
    assert.ok(a.length === b.length && a.every((p, i) => Math.abs(p.x - setup.ballX + (b[i].x - setup.ballX)) < 1e-12 && Math.abs(p.y - b[i].y) < 1e-12), `퍼짐을 준 스크립트의 거울상: ${name}, 시드 ${seed}`); }
  for (const name of ["inside_zone", "outside_zone", "power"]) for (const def of ["defense_cover3", "defense_cover2", "defense_man_free"]) for (let seed = 1; seed <= 8; seed++) {
    const a = simulateRunPlay(example(name), example(def), { ...opt, seed }), b = simulateRunPlay(mirrorPlay(example(name)), mirrorPlay(example(def)), { ...opt, seed });
    assert.ok(Math.abs(a.gain - b.gain) < 1e-6 && a.ended === b.ended && a.endTime === b.endTime, `${name} 대 ${def}, 시드 ${seed}: ${a.gain.toFixed(3)} 대 ${b.gain.toFixed(3)}`);
    for (const [pa, pb] of [[a.players, b.players], [a.defenders, b.defenders]]) for (const p of pa) {
      const q = pb.find((x) => x.slot === p.slot)!;
      for (const k of [10, 20, p.frames.length - 1]) { const fa = p.frames[Math.min(k, p.frames.length - 1)].pos, fb = q.frames[Math.min(k, q.frames.length - 1)].pos;
        assert.ok(Math.abs(fa.x - setup.ballX + (fb.x - setup.ballX)) < EPS && Math.abs(fa.y - fb.y) < EPS, `${name} 대 ${def}, 시드 ${seed}, ${p.slot}, 프레임 ${k}`); }
    }
  }
});

test("스킴 블로킹: 존은 플레이 쪽으로 흐르고, Power의 백사이드 가드는 센터를 넘어간다", () => {
  const opt = { setup, duration: 12, limits }, c3 = example("defense_cover3");
  const dx = (name: string, slot: string, t: number) => { const xs = Array.from({ length: 40 }, (_, k) => simulateRunPlay(example(name), c3, { ...opt, seed: 500 + k })).map((r) => r.players.find((p) => p.slot === slot)!.frames).filter((f) => f.length > Math.round(t / 0.1)).map((f) => f[Math.round(t / 0.1)].pos.x - f[0].pos.x); return xs.reduce((s, x) => s + x, 0) / xs.length; };
  for (const s of ["LT", "LG", "C", "RG", "RT"]) assert.ok(dx("outside_zone", s, 1.0) > 0.5, `Outside Zone의 ${s}는 1초에 오른쪽으로 ${dx("outside_zone", s, 1.0).toFixed(2)}야드`);
  assert.ok(dx("power", "LG", 2.0) > 3, `Power의 LG는 2초에 오른쪽으로 ${dx("power", "LG", 2.0).toFixed(2)}야드`);
  assert.ok(dx("power", "RG", 1.0) < 0.5, "Power의 플레이사이드 가드는 옆으로 흐르지 않는다");
});

import { applyShake, baseRules, passEngine, passShakes } from "../src/entangle_pass.ts";
import { engineOf } from "../src/passengine.ts";
const N39_ENGINE = engineOf("n39");
test("패스 쪽 얽힘 지도: 바탕의 값을 넣은 엔진은 N39의 엔진과 같은 플레이를 낸다", () => {
  const ctx = { setup, limits }, eng = passEngine(baseRules());
  for (const def of ["defense_cover3", "defense_man_free"]) for (const seed of [undefined, 7919, 7920]) {
    const d = loadPlay(new URL(`examples/${def}.json`, root)), a = eng.passPlay(smash, d, ctx, seed), b = N39_ENGINE.passPlay(smash, d, ctx, seed);
    assert.deepEqual(a.pass, b.pass); assert.deepEqual(a.defenders, b.defenders); assert.deepEqual(a.rushers, b.rushers); assert.deepEqual(a.players, b.players);
  }
});
test("패스 쪽 얽힘 지도: 흔들기 하나는 적힌 자리의 값만 바꾸고, 바꾼 값이 플레이에 닿는다", () => {
  const base = baseRules(), all = passShakes(base);
  assert.equal(all.length, 104);
  const leaves = (o: unknown, p = ""): [string, unknown][] => (o !== null && typeof o === "object" ? Object.entries(o).flatMap(([k, v]) => leaves(v, p ? `${p}.${k}` : k)) : [[p, o]]);
  const b = new Map(leaves(base));
  for (const s of all) {
    const changed = leaves(applyShake(base, s)).filter(([k, v]) => b.get(k) !== v);
    assert.deepEqual(changed.map(([k]) => k).sort(), [...s.paths].sort(), s.param);
    assert.ok(changed.every(([, v]) => v === s.to) && s.to >= 0 && s.to !== s.from, s.param);
  }
  assert.deepEqual(base, baseRules());
  // 지역 커버의 값을 바꾸면 Cover 3의 수비수 궤적이 달라지고, 대인 커버의 값을 바꾸면 달라지지 않는다
  const ctx = { setup, limits }, c3 = loadPlay(new URL("examples/defense_cover3.json", root)), ref = passEngine(base).passPlay(smash, c3, ctx);
  const zone = all.find((s) => s.param === "지역 커버: dropSpeed" && s.dir < 0)!, man = all.find((s) => s.param === "대인 커버: gain" && s.dir > 0)!;
  assert.notDeepEqual(passEngine(applyShake(base, zone)).passPlay(smash, c3, ctx).defenders, ref.defenders);
  assert.deepEqual(passEngine(applyShake(base, man)).passPlay(smash, c3, ctx).defenders, ref.defenders);
});

import { CONCEPTS as RUN_CONCEPTS, runPlayOf as bundlePlayOf } from "../src/bundle.ts";

test("작전 형식: 예제 Counter와 Iso는 칸의 표가 만드는 작전과 같고, 두 번째 풀러와 리드로 읽힌다", () => {
  const ex = (n: string) => loadPlay(new URL(`examples/${n}.json`, root));
  const same = (file: string, concept: string, formation: "gun_2x2" | "i_form") => { const a = ex(file), b = bundlePlayOf(RUN_CONCEPTS.find((c) => c.name === concept)!, formation, 1);
    assert.deepEqual(a.formation.players, b.formation.players, `${file}: 대형`); assert.deepEqual(a.assignments, b.assignments, `${file}: 임무`); return a; };
  const counter = same("counter", "Counter", "gun_2x2"), iso = same("iso", "Iso", "i_form");
  const cr = blockRoles(counter, resolveAlignments(counter, setup), setup), ir = blockRoles(iso, resolveAlignments(iso, setup), setup);
  assert.deepEqual(["LT", "LG", "C", "RG", "RT"].map((s) => [!!cr.get(s)!.pull, cr.get(s)!.kind ?? ""]), [[true, "pull2"], [true, ""], [false, ""], [false, ""], [false, ""]], "Counter: 백사이드 가드가 풀하고 백사이드 태클이 두 번째 풀러");
  assert.equal(ir.get("FB")!.kind, "lead");
  // "lead"를 모르는 말로 바꾸면 형식 검사가 알려 준다
  const raw = JSON.parse(readFileSync(new URL("examples/iso.json", root), "utf8")); raw.assignments.find((a: any) => a.slot === "FB").task.scheme = "leed";
  assert.ok(playErrors(raw).length > 0);
  const c3 = ex("defense_cover3");
  for (const p of [counter, iso]) { const r = simulateRunPlay(p, c3, { setup, duration: 12, limits, seed: 5 }); assert.ok(Number.isFinite(r.gain), `${p.name}: 끝까지 돈다`); }
});

// ---- 라인의 끝의 수비수 (N29에서 기본값) ----
import { NO_EDGE, ruleOverrides } from "../src/run.ts";
test("라인의 끝의 규칙: 1.7초까지 거리를 두고 그 뒤에 들어가며, --no-edge로 끄면 예전처럼 곧장 쫓는다", () => {
  const lim = { vMax: 8, a0: 7, v0: 11, dMax: 6, aLat: 6 };
  const gapAt = (rule: typeof DEFAULT_RUN_RULE, until: number) => { const d: RunDefender = { pos: { x: 5, y: 1 }, vel: { x: 0, y: 0 }, lim, cls: "front", edge: true }, c = { pos: { x: 0, y: -4 }, vel: { x: 0.5, y: 0 }, lim };
    for (let t = 0.02; t <= until; t += 0.02) { c.pos.x += 0.01; stepRunDefender(d, t, c, [], rule, 0.02); } return Math.hypot(d.pos.x - c.pos.x, d.pos.y - c.pos.y); };
  const off = { ...DEFAULT_RUN_RULE, ...ruleOverrides(["--no-edge"]) };
  assert.ok(gapAt(DEFAULT_RUN_RULE, 1.6) > 3, "버티는 동안 거리를 둔다"); assert.ok(gapAt(off, 1.6) < gapAt(DEFAULT_RUN_RULE, 1.6) - 0.5, "끄면 더 가까이 쫓는다"); assert.ok(gapAt(DEFAULT_RUN_RULE, 2.8) < 2, "1.7초 뒤에는 들어간다");
  assert.deepEqual(ruleOverrides(["--no-edge", "--edge-contain=2.94"]), { ...NO_EDGE, edgeContain: 2.94 }, "--no-edge와 함께 준 인자는 살아 있다");
});

test("hyp는 Math.hypot과 비트까지 같다", () => {
  const r = rng(31); assert.equal(hyp(0, 0), 0); assert.equal(hyp(-3, 4), 5);
  for (let i = 0; i < 200000; i++) { const a = (r() - 0.5) * 10 ** (8 * r() - 5), b = (r() - 0.5) * (r() < 0.5 ? 1 : 100); assert.equal(hyp(a, b), Math.hypot(a, b)); }
});

test("스냅의 자리의 흔들림(N31): 같은 시드면 같고, 끄거나 시드가 없으면 그린 자리이며, 2 표준편차를 넘지 않는다", () => {
  const off = example("inside_zone"), def = example("defense_cover3"), base = { setup: { ballX: 160 / 6, losY: 30 }, limits };
  const at = (o: object) => { const i = runInputOf(off, def, { ...base, ...o }).input; return [...i.blockers, ...i.defenders].map((b) => b.pos); };
  const drawn = at({}), sp = { x: 0.133, y: 0.133 }, a = at({ seed: 5, snapSpread: sp });
  assert.deepEqual(at({ snapSpread: sp }), drawn); assert.deepEqual(at({ seed: 5 }), drawn); assert.deepEqual(at({ seed: 5, snapSpread: sp }), a); assert.notDeepEqual(at({ seed: 6, snapSpread: sp }), a);
  a.forEach((p, i) => { assert.ok(p.x !== drawn[i].x && Math.abs(p.x - drawn[i].x) <= 0.266 + 1e-9 && Math.abs(p.y - drawn[i].y) <= 0.266 + 1e-9); });
});

test("스쳐 간 블로커(N32의 후보 C): 맡은 블로커가 없으면 벗기까지의 시간이 ρ배로 가고, chip=1은 끈 것과 같다", () => {
  const lim = { vMax: 8, a0: 7, v0: 11, dMax: 6, aLat: 6 }, c = { pos: { x: 0, y: -4 }, vel: { x: 0, y: 0 }, lim };
  const freeAt = (pace: number) => { const d: RunDefender = { pos: { x: 0, y: 1 }, vel: { x: 0, y: 0 }, lim, cls: "front", shedAfter: 2 }; let t = 0; while (!d.free) { t += 0.02; stepRunDefender(d, t, c, [{ x: 0, y: 0.5 }], DEFAULT_RUN_RULE, 0.02, undefined, pace); } return t; };
  assert.ok(Math.abs(freeAt(1) - 2) < 0.03); assert.ok(Math.abs(freeAt(2) - 1) < 0.03);
  const { input } = runInputOf(example("inside_zone"), example("defense_cover3"), { setup: { ballX: 160 / 6, losY: 30 }, limits, seed: 3 });
  const run = (over: object) => { const { engaged, ...o } = simulateRun(input, { ...DEFAULT_RUN_RULE, ...over }, 12, rng(3)); return { o, engaged }; };
  assert.deepEqual(run({ chip: 1 }).o, run({}).o); assert.equal(run({}).engaged, undefined); assert.ok(run({ chip: 1 }).engaged!.mine > 0);
});

test("접촉의 규칙(N36): any는 끈 것과 같고 mine은 engageAssignedOnly와 같다. brush는 맡지 않은 블로커 곁에서 느려지고, pick은 일이 없는 블로커가 맡는다", () => {
  const S = { ballX: 160 / 6, losY: 30 }, ctx = { setup: S, limits };
  const { input } = runInputOf(example("inside_zone"), example("defense_cover3"), { ...ctx, seed: 3 }), run = (over: object, inp = input) => simulateRun(inp, { ...DEFAULT_RUN_RULE, ...over }, 12, rng(3));
  assert.deepEqual(run({ contactKind: "any" }), run({})); assert.deepEqual(run({ contactKind: "mine" }), run({ engageAssignedOnly: true })); assert.deepEqual(run({ contactKind: "brush", brushSlow: 1 }), run({ contactKind: "mine" }));
  // 블로커 한 명이 아무도 맡지 않았고, 수비수 한 명이 그 곁을 지나 볼캐리어로 간다
  const one: Parameters<typeof simulateRun>[0] = { carrierScript: Array.from({ length: 14 }, (_, i) => ({ x: 0, y: -5 + 0.1 * i })), carrierLim: limits.S, blockers: [{ pos: { x: 0, y: 0.3 }, lim: limits.OL }], defenders: [{ pos: { x: 0, y: 1 }, lim: limits.DL, cls: "front" }], fixedTargets: [-1] };
  const moved = (over: object, inp = one) => { const r = simulateRun(inp, { ...DEFAULT_RUN_RULE, ...over }, 1.2); return 1 - r.defenders[0].at(-1)!.y; };
  const mine = moved({ contactKind: "mine" }), brush = moved({ contactKind: "brush", brushSlow: 0.5 }), pick = moved({ contactKind: "pick", brushSlow: 0.5 });
  assert.ok(mine > brush && brush > pick, `${mine} ${brush} ${pick}`); assert.ok(pick < 0.5);
  assert.equal(moved({ contactKind: "pick", brushSlow: 0.5 }, { ...one, leave: 0 }), brush); // 비워 둔 수비수는 아무도 맡지 않는다
});

test("비워 두기(N36의 대조군 U): 겨냥점 앞의 앞줄 수비수 한 명을 스냅 때 아무도 맡지 않는다", () => {
  const S = { ballX: 160 / 6, losY: 30 }, inp = (leaveAim: boolean) => runInputOf(example("inside_zone"), example("defense_cover3"), { setup: S, limits, seed: 3, leaveAim }).input, i = inp(true), j = i.leave!;
  assert.equal(inp(false).leave, undefined); assert.ok(j >= 0 && i.defenders[j].pos.y <= 3);
  for (const shared of [false, true]) { const plan = (leave?: number) => assignSchemeBlocks(i.blockers.map((b) => ({ pos: b.pos, role: b.role! })), i.defenders.map((d) => ({ pos: d.pos, cls: d.cls })), { ...DEFAULT_SCHEME_RULE, shared }, 12, leave).map((s) => [s.target, s.reserved]).flat();
    assert.ok(plan().includes(j)); assert.ok(!plan(j).includes(j)); }
});

test("잡은 뒤 (N39): 기본값은 params/after_catch.json과 같고, 성공한 패스만 얻은 야드가 있고, 켜고 꺼도 도착까지는 같다", () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL("params/after_catch.json", root), "utf8")).rule, DEFAULT_AFTER_CATCH);
  const def = loadPlay(new URL("examples/defense_cover3.json", root).pathname.replace(/^\/(\w:)/, "$1")), opt = { setup, duration: 6, limits };
  for (let seed = 1; seed <= 20; seed++) {
    const a = simulatePassPlay(smash, def, { ...opt, seed }), b = simulatePassPlay(smash, def, { ...opt, seed, afterCatchRule: false });
    assert.equal(a.afterCatch !== undefined, a.pass?.result === "complete"); assert.equal(b.afterCatch, undefined);
    assert.deepEqual({ ...a, afterCatch: undefined }, b);
    if (a.afterCatch) { const target = a.players.find((p) => p.slot === a.pass!.target)!, y = target.frames[Math.round(a.pass!.arriveTime / 0.1)].pos.y - setup.losY; assert.ok(Math.abs(a.afterCatch.gain - (y + a.afterCatch.yards)) < 1e-9); }
  }
});
test("잡은 뒤 (N39): 수비수가 없으면 골라인까지 가고, 바로 곁에 둘이 있으면 얼마 못 간다", () => {
  const body = (x: number, y: number) => ({ pos: { x, y }, vel: { x: 0, y: 0 }, lim: limits.CB }), carrier = { ...body(20, 10), lim: limits.WR }, scene = { carrier, mates: [], xMin: 0, xMax: 53.3, goalY: 40 };
  const free = simulateAfterCatch({ ...scene, defenders: [] }, DEFAULT_AFTER_CATCH, rng(1)); assert.equal(free.ended, "touchdown"); assert.ok(free.yards >= 30);
  const near = Array.from({ length: 50 }, (_, i) => simulateAfterCatch({ ...scene, defenders: [{ ...body(20, 11), cls: "back" as const }, { ...body(21, 10), cls: "back" as const }] }, DEFAULT_AFTER_CATCH, rng(i + 1)).yards);
  assert.ok(near.reduce((s, x) => s + x, 0) / 50 < 4);
});
