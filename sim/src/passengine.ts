// 패스 쪽의 후보 엔진의 이름 (N40, N41, N43). pass_judge.ts의 --engine과 intent.ts의 --pass가 함께 쓴다.
import { ruleEngine, type Engine } from "./engine.ts";
import { N39_QB_RULE, qbCandidate, type QbRule } from "./qb.ts";
import { DEFAULT_ZONE_RULE } from "./zone.ts";

/** N43의 후보. e1:오차,문턱 (예상 거리에 오차), e2:문턱 (수비수의 반응을 모름), e3:오차,문턱 (둘 다). 아니면 undefined. */
export function sightRule(name: string): QbRule | undefined {
  const m = /^(e[123]):([\d.,]+)$/.exec(name);
  if (!m) return undefined;
  const v = m[2].split(",").map(Number), [readNoise, openSeparation] = m[1] === "e2" ? [undefined, v[0]] : v;
  if (![openSeparation, readNoise ?? 0].every(Number.isFinite) || v.length !== (m[1] === "e2" ? 1 : 2)) throw new Error(`엔진의 이름을 읽을 수 없습니다: ${name}`);
  return { ...qbCandidate(readNoise === undefined ? {} : { readNoise }), openSeparation: openSeparation!, ...(m[1] === "e1" ? {} : { foresee: "drift" as const }) };
}
/** n39: N39의 엔진. q0: N40의 표와 경기장. r: 거기에 경기장 안의 루트. e1, e2, e3: r 위의 N43의 후보. 그 밖에는 지역 수비의 값(JSON)을 r 위에 얹는다. */
export function engineOf(name: string): Engine {
  if (name === "n39") return ruleEngine({ qbRule: N39_QB_RULE });
  if (name === "q0") return ruleEngine({ qbRule: qbCandidate() });
  const sight = sightRule(name);
  if (sight) return ruleEngine({ qbRule: sight, inBounds: 1 });
  return ruleEngine({ qbRule: qbCandidate(), inBounds: 1, ...(name === "r" ? {} : { zoneRule: { ...DEFAULT_ZONE_RULE, ...JSON.parse(name) } }) });
}
