// 새로 넣은 블록의 종류(Counter의 두 번째 풀러, Iso의 리드)의 의도 시험 C1, L1 (research_graph.md N14b). 원래의 27개와 따로 센다.
// 기준은 종류를 만들기 전에 고정했다. 사용법: node src/kind_tests.ts [--shared] [--rule=파일] [--scheme=파일]
import { fileURLToPath } from "node:url";
import { loadLimits } from "./sim.ts";
import { simulateRun, type RunRule, type SchemeRule } from "./run.ts";
import { runInputOf } from "./runplay.ts";
import { rng } from "./protection.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE, runPlayOf, type FormationName } from "./bundle.ts";
import { loadRule, loadScheme } from "./measure.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
export interface KindTest { id: string; title: string; pass: boolean; text: string }
/** 종류 하나의 런을 수비 D1~D3에 시드 seeds개씩 돌려, 플레이마다 본 것(see)의 비율을 낸다. */
function shares(concept: string, formation: FormationName, runRule: RunRule, schemeRule: SchemeRule, seeds: number, see: (o: ReturnType<typeof simulateRun>, slots: string[], hand: number, cls: string[]) => boolean[]): number[] {
  const c = CONCEPTS.find((x) => x.name === concept)!, play = runPlayOf(c, formation); let n = 0; const hit: number[] = [];
  for (const d of DEFENSE_BUNDLE.slice(0, 3)) {
    const def = buildDefense(d, play, SETUP), { input, blockers } = runInputOf(play, def, { setup: SETUP, limits: LIMITS, runRule, schemeRule, duration: 12, mode: "fixed" } as any);
    for (let s = 0; s < seeds; s++) { const o = simulateRun(input, runRule, 12, rng(7919 + s)); see(o, blockers.map((p) => p.slot), input.carrierScript.length - 1, input.defenders.map((q) => q.cls)).forEach((b, k) => { hit[k] = (hit[k] ?? 0) + (b ? 1 : 0); }); n++; }
  }
  return hit.map((h) => h / n);
}
const at = <T>(a: T[], k: number) => a[Math.min(k, a.length - 1)];
export function kindTests(runRule: RunRule, schemeRule: SchemeRule, seeds = 100): KindTest[] {
  const out: KindTest[] = [];
  if (CONCEPTS.some((c) => c.name === "Counter")) {
    // 오른쪽으로 가는 플레이: 백사이드 가드는 LG, 백사이드 태클은 LT. 2.0초의 자리(공 기준)
    const [both, g, t, short, strict] = shares("Counter", "gun_2x2", runRule, schemeRule, seeds, (o, slots) => { const G = at(o.blockers[slots.indexOf("LG")], 20).x - SETUP.ballX, T = at(o.blockers[slots.indexOf("LT")], 20).x - SETUP.ballX, short = o.carrier.length - 1 < 20; return [G >= 2 && T >= 0.5, G >= 2, T >= 0.5, short, !short && G >= 2 && T >= 0.5]; });
    // 2.0초 전에 끝난 플레이는 마지막 순간의 자리로 본다. 기준을 적을 때 이 경우를 정하지 않았으므로(검수에서 나옴) 다른 두 셈도 함께 적는다
    out.push({ id: "C1", title: "Counter에서 반대쪽 가드와 태클이 함께 풀한다", pass: both >= 0.8, text: `2.0초에 가드가 공보다 2야드 이상, 태클이 0.5야드 이상 플레이 쪽인 비율 ${(100 * both).toFixed(0)}% (가드만 ${(100 * g).toFixed(0)}%, 태클만 ${(100 * t).toFixed(0)}%). 2.0초 전에 끝난 플레이 ${(100 * short).toFixed(0)}%: 그것을 실패로 세면 ${(100 * strict).toFixed(0)}%, 빼고 세면 ${(100 * strict / (1 - short)).toFixed(0)}%` });
  }
  if (CONCEPTS.some((c) => c.name === "Iso")) {
    const [ahead, met] = shares("Iso", "i_form", runRule, schemeRule, seeds, (o, slots, hand, cls) => {
      const fb = o.blockers[slots.indexOf("FB")], until = o.contactTime === undefined ? o.carrier.length - 1 : Math.min(o.carrier.length - 1, Math.round(o.contactTime * 10));
      let near = false; for (let k = 0; k <= until && !near; k++) near = o.defenders.some((p, j) => cls[j] === "lb" && Math.hypot(at(p, k).x - at(fb, k).x, at(p, k).y - at(fb, k).y) <= 1);
      return [at(fb, hand).y > at(o.carrier, hand).y, near]; });
    out.push({ id: "L1", title: "Iso에서 풀백이 먼저 들어가 라인배커를 막는다", pass: ahead >= 0.9 && met >= 0.6, text: `핸드오프 때 풀백이 볼캐리어보다 앞인 비율 ${(100 * ahead).toFixed(0)}%, 첫 접촉 전에 라인배커의 1야드 안에 들어간 비율 ${(100 * met).toFixed(0)}%` });
  }
  return out;
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/kind_tests.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  for (const t of kindTests(loadRule(arg("rule")), { ...loadScheme(arg("scheme")).rule, shared: process.argv.includes("--shared") })) console.log(`${t.pass ? "PASS" : "FAIL"}  ${t.id}  ${t.title}: ${t.text}`);
}
