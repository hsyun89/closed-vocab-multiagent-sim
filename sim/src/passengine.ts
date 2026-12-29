// 패스 쪽의 후보 엔진의 이름 (N40, N41). pass_judge.ts의 --engine과 intent.ts의 --pass가 함께 쓴다.
import { ruleEngine, type Engine } from "./engine.ts";
import { N39_QB_RULE, qbCandidate } from "./qb.ts";
import { DEFAULT_ZONE_RULE } from "./zone.ts";

/** n39: N39의 엔진. q0: N40의 표와 경기장. r: 거기에 경기장 안의 루트. 그 밖에는 지역 수비의 값(JSON)을 r 위에 얹는다. */
export function engineOf(name: string): Engine {
  if (name === "n39") return ruleEngine({ qbRule: N39_QB_RULE });
  if (name === "q0") return ruleEngine({ qbRule: qbCandidate() });
  return ruleEngine({ qbRule: qbCandidate(), inBounds: 1, ...(name === "r" ? {} : { zoneRule: { ...DEFAULT_ZONE_RULE, ...JSON.parse(name) } }) });
}
