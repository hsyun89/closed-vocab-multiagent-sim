// 패스 쪽의 후보 엔진의 이름 (N40, N41, N43). pass_judge.ts의 --engine과 intent.ts의 --pass가 함께 쓴다.
import { ruleEngine, type Engine, type RuleEngineOptions } from "./engine.ts";
import { DEFAULT_QB_RULE, N39_QB_RULE, qbCandidate, type QbRule } from "./qb.ts";
import { DEFAULT_ZONE_RULE, N39_ZONE_RULE, type ZoneRule } from "./zone.ts";
import { DEFAULT_AFTER_CATCH, type AfterCatchRule } from "./aftercatch.ts";
import { DEFAULT_BALL_RULE, type BallRule } from "./ballreact.ts";
import { DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";

/** N45까지의 기본값 (N39의 엔진). 예전 숫자를 다시 낼 때 이 위에 바꿀 것만 얹는다. */
export const N39_PASS = { qbRule: N39_QB_RULE, zoneRule: N39_ZONE_RULE, inBounds: false } as const satisfies RuleEngineOptions;
/** N43과 N44의 후보. e1:오차,문턱 (예상 거리에 오차), e2:문턱 (수비수의 반응을 모름), e3:오차,문턱 (둘 다). 아니면 undefined. */
export function sightRule(name: string): QbRule | undefined {
  // N44: f1:문턱,깊은 곳의 문턱  f2:빗나감  f3:문턱,깊은 곳의 문턱,빗나감
  const f = /^f([123]):([\d.,]+)$/.exec(name);
  if (f) {
    const v = f[2].split(",").map(Number), k = +f[1];
    if (v.length !== [2, 1, 3][k - 1] || !v.every(Number.isFinite)) throw new Error(`엔진의 이름을 읽을 수 없습니다: ${name}`);
    return { ...qbCandidate(), ...(k === 2 ? {} : { openSeparation: v[0], openDeep: v[1] }), ...(k === 1 ? {} : { reactScatter: v[v.length - 1] }) };
  }
  // N45: g:문턱,깊은 곳의 문턱,오차
  if (name.startsWith("g:")) {
    const v = name.slice(2).split(",").map(Number);
    if (v.length !== 3 || !v.every(Number.isFinite)) throw new Error(`엔진의 이름을 읽을 수 없습니다: ${name}`);
    return { ...qbCandidate(v[2] ? { readNoise: v[2] } : {}), openSeparation: v[0], openDeep: v[1] };
  }
  const m = /^(e[123]):([\d.,]+)$/.exec(name);
  if (!m) return undefined;
  const v = m[2].split(",").map(Number), [readNoise, openSeparation] = m[1] === "e2" ? [undefined, v[0]] : v;
  if (![openSeparation, readNoise ?? 0].every(Number.isFinite) || v.length !== (m[1] === "e2" ? 1 : 2)) throw new Error(`엔진의 이름을 읽을 수 없습니다: ${name}`);
  return { ...qbCandidate(readNoise === undefined ? {} : { readNoise }), openSeparation: openSeparation!, ...(m[1] === "e1" ? {} : { foresee: "drift" as const }) };
}
/** default: 지금의 기본값. n39: N39의 엔진 (N45까지의 기본값). q0: N40의 표와 경기장. r: 거기에 경기장 안의 루트. e1~e3, f1~f3, g: r 위의 N43~N45의 후보. 그 밖에는 지역 수비의 값(JSON)을 r 위에 얹는다. */
export function engineOf(name: string): Engine {
  // N46: <위의 이름>@{"zone":{...},"after":{...},"ball":{...},"qb":{...},"man":{...}}  앞의 엔진(r 또는 g:...) 위에 부품마다의 값을 얹는다
  const at = name.indexOf("@");
  if (at > 0) {
    const base = name.slice(0, at), over = JSON.parse(name.slice(at + 1)) as { zone?: Partial<ZoneRule>; after?: Partial<AfterCatchRule>; ball?: Partial<BallRule>; qb?: Partial<QbRule>; man?: Partial<ManRule> }, known = ["zone", "after", "ball", "qb", "man"];
    if (base === "k" && Object.keys(over).every((k) => k === "zone" || k === "qb")) return ruleEngine({ qbRule: { ...DEFAULT_QB_RULE, ...over.qb }, zoneRule: { ...DEFAULT_ZONE_RULE, ...over.zone } });
    const qbRule = base === "r" ? qbCandidate() : sightRule(base);
    if (!qbRule || Object.keys(over).some((k) => !known.includes(k))) throw new Error(`엔진의 이름을 읽을 수 없습니다: ${name}`);
    return ruleEngine({ ...N39_PASS, qbRule: { ...qbRule, ...over.qb }, inBounds: 1, ...(over.zone ? { zoneRule: { ...N39_ZONE_RULE, ...over.zone } } : {}), ...(over.after ? { afterCatchRule: { ...DEFAULT_AFTER_CATCH, ...over.after } } : {}), ...(over.man ? { manRule: { ...DEFAULT_MAN_RULE, ...over.man } } : {}), ...(over.ball ? { ballRule: { ...DEFAULT_BALL_RULE, ...over.ball } } : {}) });
  }
  // N48: k@{"zone":{...},"qb":{...}}  지금의 기본값 위에 얹는다 (위에서 읽음)
  if (name === "default") return ruleEngine();
  if (name === "n39") return ruleEngine(N39_PASS);
  if (name === "q0") return ruleEngine({ ...N39_PASS, qbRule: qbCandidate() });
  const sight = sightRule(name);
  if (sight) return ruleEngine({ ...N39_PASS, qbRule: sight, inBounds: 1 });
  return ruleEngine({ ...N39_PASS, qbRule: qbCandidate(), inBounds: 1, ...(name === "r" ? {} : { zoneRule: { ...N39_ZONE_RULE, ...JSON.parse(name) } }) });
}
