// 막고 있는 블로커는 수비수와 얼마나 떨어져 있는가 (연구 그래프의 N51, H1). data/derived/run_samples.json이 있어야 한다. 맞추는 절반만.
// 엔진의 붙음의 정의(contact 안에서 시작, 1.5 × contact 밖에서 끝)로 붙어 있고, 스냅 때의 배정(brush.ts와 같은 셈)에서 이 수비수를 맡은 블로커가 1.5 × contact 안에 있는 0.1초마다, 맡은 블로커 가운데 가장 가까운 이까지의 거리.
// 그 무리의 readDelay 뒤부터 첫 접촉까지. 중앙값이 standoff의 새 값 s. 95%는 경기 단위 부트스트랩 1,000번
// 사용법: node src/block_gap.ts [--start=0.9 --end=1.35] [--engine [run.ts의 ruleOverrides의 인자]]   --engine: 엔진을 같은 스냅에서 시드 하나로 돌린 궤적을 같은 자로
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, assignSchemeBlocks, ruleOverrides } from "./run.ts";
import { dist, loadRunPlays, rolesOf, ruleRunFromSnap, simAsPlay, wideZoneFlow } from "./run_lab.ts";
import { inputOf, VARIANTS } from "./gap.ts";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), ENG = process.argv.includes("--engine");
const C = +(arg("start") ?? DEFAULT_RUN_RULE.contact), E = +(arg("end") ?? 1.5 * C), fit = loadRunPlays("game").filter((p) => !p.heldOut), wide = wideZoneFlow(fit), games = new Map<number, number[]>(), at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)], cls: Record<string, number[]> = { front: [], lb: [], back: [] };
const sim = ruleRunFromSnap({ ...DEFAULT_RUN_RULE, ...ruleOverrides() }, (pl) => rolesOf(pl, { scheme: true, wide }));
let runs = 0;
for (const [i, real] of fit.entries()) { const inp = inputOf(real, VARIANTS[0], wide), pl = ENG ? simAsPlay(real, sim(real, 100003 + i)) : real; if (!inp || !pl) continue; runs++;
  const target = assignSchemeBlocks(inp.blockers.map((x) => ({ pos: x.pos, role: x.role ?? { scheme: "man", dir: 1 } })), inp.defenders.map((d) => ({ pos: d.pos, cls: d.cls }))).map((x) => x.target), g = games.get(pl.s.g) ?? []; games.set(pl.s.g, g);
  pl.def.forEach((d, j) => { let on = false;
    for (let k = 0; k < pl.stop; k++) { const ds = pl.off.map((b) => dist(at(b.p, k), at(d.p, k))); on = Math.min(...ds) < (on ? E : C);
      if (!on || k < Math.round(DEFAULT_RUN_RULE.readDelay[d.cls] * 10)) continue;
      const mine = Math.min(...ds.filter((_, i) => target[i] === j)); if (mine < E) { g.push(mine); cls[d.cls].push(mine); } } }); }
const q = (a: number[], p: number) => { const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }, all = [...games.values()].flat(), list = [...games.values()];
let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), bs = Array.from({ length: 1000 }, () => q(list.map(() => list[Math.floor(rnd() * list.length)]).flat(), 0.5)).sort((a, b) => a - b);
console.log(`${ENG ? "엔진" : "실제"}, 맞추는 절반 ${runs}런, ${list.length}경기, ${(all.length / 10).toFixed(0)}초. 맡은 블로커까지의 거리: 중앙값 ${q(all, 0.5).toFixed(3)} (95% ${bs[25].toFixed(3)}~${bs[974].toFixed(3)}), 10, 25, 75, 90%: ${[0.1, 0.25, 0.75, 0.9].map((p) => q(all, p).toFixed(3)).join(", ")}`);
for (const k of Object.keys(cls)) console.log(`${k}: 중앙값 ${q(cls[k], 0.5).toFixed(3)} (${(cls[k].length / 10).toFixed(0)}초)`);
