// N40의 선택지 (결과의 표, 경기장, 쿼터백의 규칙). 기본값은 N39 그대로이다.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ruleEngine } from "../src/engine.ts";
import { engineOf, N39_PASS } from "../src/passengine.ts";
import { DEFAULT_IN_BOUNDS } from "../src/passplay.ts";
import { N39_ZONE_RULE } from "../src/zone.ts";
import { completionProbability, decideRead, DEFAULT_QB_RULE, DEFAULT_RESULT_MODEL, interceptionProbability, N39_QB_RULE, qbArg, qbCandidate } from "../src/qb.ts";
import { loadLimits } from "../src/sim.ts";
import { loadPlay } from "../src/validate.ts";

const root = new URL("../../", import.meta.url), ex = (n: string) => loadPlay(fileURLToPath(new URL(`examples/${n}.json`, root)));
const setup = (ballX: number) => ({ setup: { ballX, losY: 30 }, limits: loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))) });
const base = qbCandidate();

test("결과의 표의 기본값은 params/pass_result.json과 같다", () => {
  assert.deepEqual(DEFAULT_RESULT_MODEL, JSON.parse(readFileSync(new URL("params/pass_result.json", root), "utf8")).model);
});

test("QB의 기본값은 params/pass_engine.json과 같고, 나머지는 N40의 표를 쓴 N39의 규칙이다", () => {
  const P = JSON.parse(readFileSync(new URL("params/pass_engine.json", root), "utf8"));
  assert.deepEqual(DEFAULT_QB_RULE, { ...base, ...P.qb }); assert.equal(DEFAULT_IN_BOUNDS, P.inBounds);
});
test("예전 규칙(N39)은 새 표를 쓰지 않고, --pass-n39의 엔진이 그대로 낸다", () => {
  assert.equal(N39_QB_RULE.resultModel, undefined);
  assert.equal(completionProbability(2, N39_QB_RULE, 5), completionProbability(2, N39_QB_RULE, 45));
  const smash = ex("smash"), c3 = ex("defense_cover3"), other = ruleEngine({ qbRule: N39_QB_RULE, zoneRule: N39_ZONE_RULE, inBounds: false });
  assert.deepEqual(engineOf("n39").passPlay(smash, c3, setup(160 / 6), 11).pass, other.passPlay(smash, c3, setup(160 / 6), 11).pass);
});

test("새 표에서 멀리 떨어질수록 성공하고 멀리 던질수록 실패한다", () => {
  const p = (s: number, d: number) => completionProbability(s, base, d);
  for (const d of [8, 15, 25, 40]) assert.ok(p(5, d) > p(2, d) && p(2, d) > p(0.5, d), `던진 거리 ${d}`);
  for (const s of [1, 3, 6]) assert.ok(p(s, 45) < p(s, 25) && p(s, 25) < p(s, 12), `거리 ${s}`);
  for (const s of [0, 3, 20]) for (const d of [0, 20, 80]) assert.ok(p(s, d) + interceptionProbability(s, base, d) <= 1);
});

test("사이드라인 밖에 떨어지는 공은 잡지 못한다", () => {
  // 공을 오른쪽 사이드라인 가까이 두면 오른쪽 코너 루트가 경기장 밖에서 끝난다
  const smash = ex("smash"), c3 = ex("defense_cover3"), run = (rule: typeof base) => Array.from({ length: 40 }, (_, k) => ruleEngine({ ...N39_PASS, qbRule: rule }).passPlay(smash, c3, setup(45), 100 + k)).flatMap((r) => (r.pass ? [r.pass] : []));
  const outside = (v: ReturnType<typeof run>) => v.filter((p) => p.aim.x >= 160 / 3);
  assert.ok(outside(run(N39_QB_RULE)).length > 0, "예전 규칙은 밖으로 던진다");
  for (const p of outside(run(base))) assert.equal(p.completionProbability, 0);
  assert.ok(outside(run(base)).length < outside(run(N39_QB_RULE)).length);
});

test("pOpen이 있으면 예상 성공률로 읽는다", () => {
  const rule = qbCandidate({ pOpen: 0.6, readDwell: 0.4 }), views = [{ slot: "A", separation: 5, pComplete: 0.5, readyTime: 0 }, { slot: "B", separation: 1, pComplete: 0.7, readyTime: 0 }];
  assert.equal(decideRead(0, 0, ["A", "B"], views, rule).throwTo, undefined);
  assert.equal(decideRead(0.5, 0, ["A", "B"], views, rule).throwTo, "B");
});

test("읽기의 오차는 시드로 정해지고 0이면 아무것도 바꾸지 않는다", () => {
  const smash = ex("smash"), c3 = ex("defense_cover3"), run = (noise: number | undefined, seed: number) => ruleEngine({ qbRule: qbCandidate({ pOpen: 0.45, readDwell: 0.3, ...(noise === undefined ? {} : { readNoise: noise }) }) }).passPlay(smash, c3, setup(160 / 6), seed).pass;
  assert.deepEqual(run(1.5, 5), run(1.5, 5));
  assert.deepEqual(run(0, 5), run(undefined, 5));
  const targets = new Set(Array.from({ length: 30 }, (_, k) => run(1.5, 200 + k)?.target));
  assert.ok(targets.size > 1, "오차가 있으면 시드마다 고르는 사람이 다르다");
});

test("--qb를 읽는다", () => {
  assert.equal(qbArg([]), undefined);
  assert.equal(qbArg(["--qb=n39"]), N39_QB_RULE);
  assert.equal(qbArg(["--qb=0.5,0.3,1"])!.readNoise, 1);
  assert.throws(() => qbArg(["--qb=0.5"]));
});
