import { test } from "node:test";
import assert from "node:assert/strict";
import { split, table, type Throw } from "../src/remains.ts";
import { engineOf } from "../src/passengine.ts";
import { ruleEngine } from "../src/engine.ts";
import { N39_ZONE_RULE, playZone, playZoneTeam, ZONE_ROLES } from "../src/zone.ts";
import { fileURLToPath } from "node:url";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const root = new URL("../../", import.meta.url), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));
const limits = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root)));
/** 공을 사이드라인 가까이 두어 코너 루트가 경기장 밖으로 나가는 Smash 대 Cover 3 */
const run = (e: ReturnType<typeof engineOf>) => e.passPlay(ex("smash"), ex("defense_cover3"), { setup: { ballX: 45, losY: 30 }, limits }, 5);

const T = (band: number, ok: boolean, depth = 0, yac = 0, yards = ok ? depth + yac : 0): Throw => ({ band, ok, depth, yac, yards });
test("초과를 나눈 몫의 합은 초과와 같다", () => {
  const real = [T(1, true, 5, 2), T(1, false), T(2, true, 14, 1), T(2, false), T(-1, false, 0, 0, -6)], sim = [T(1, true, 6, 4), T(1, true, 4, 3), T(2, true, 15, 6), T(3, false), T(-1, false, 0, 0, -8)];
  const m = (v: Throw[]) => v.reduce((s, t) => s + t.yards, 0) / v.length, s = split(table(real), table(sim));
  assert.ok(Math.abs(s.total - (m(sim) - m(real))) < 1e-9);
  assert.ok(Math.abs(s.share + s.ok + s.depth + s.yac + s.rest - s.total) < 1e-9);
});
test("한 가지만 다르면 그 몫이 초과의 전부다", () => {
  const s = split(table([T(1, true, 5, 2), T(1, false)]), table([T(1, true, 5, 6), T(1, false)]));
  assert.ok(Math.abs(s.yac - 2) < 1e-9 && Math.abs(s.share) + Math.abs(s.ok) + Math.abs(s.depth) < 1e-9);
});
test("경기장 안의 루트: 사이드라인 밖으로 달리는 루트를 1야드 안에 두는 것이 기본값이고, false면(N45까지) 밖으로 나간다", () => {
  const wide = run(ruleEngine({ inBounds: false })), kept = run(ruleEngine()), x = (r: ReturnType<typeof run>) => r.players.flatMap((p) => p.frames.map((f) => f.pos.x));
  assert.ok(Math.max(...x(wide)) > 160 / 3, "시험의 루트가 밖으로 나가야 한다");
  assert.ok(Math.max(...x(kept)) <= 160 / 3 - 1 + 1e-9);
  assert.deepEqual(x(run(engineOf("n39"))), x(wide));
});
test("지역 수비의 새 선택지는 예전 값(N39)에 없고, 켜면 언더니스가 더 깊이 간다", () => {
  for (const k of ["sinkWidth", "sinkWeight", "sinkMax", "matchFrom", "matchRate", "matchTop"]) assert.equal((N39_ZONE_RULE as unknown as Record<string, unknown>)[k], undefined);
  // 훅의 자리 위로 곧장 깊이 달리는 리시버 하나. 4초 뒤의 자리
  const hook = Object.values(ZONE_ROLES.cover3).find((r) => !r.deep)!, origin = { x: 160 / 6, y: 30 }, start = { x: origin.x + hook.start.x, y: origin.y + hook.start.depth };
  const x = origin.x + hook.landmark.x, rec = Array.from({ length: 41 }, (_, i) => ({ x, y: 30 + Math.min(20, 0.7 * i) })), at = (rule: object) => playZoneTeam([rec], [{ start, role: hook, lim: limits.LB }], origin, { ...N39_ZONE_RULE, ...rule })[0][40].y;
  assert.deepEqual(at({}), playZone([rec], start, hook, origin, limits.LB, N39_ZONE_RULE)[40].y);
  assert.ok(at({ sinkWidth: 8, sinkWeight: 1, sinkMax: 24 }) > at({}) + 3);
  assert.ok(at({ matchFrom: 1, matchRate: 1, matchTop: 0.8 }) > at({}) + 3);
});
