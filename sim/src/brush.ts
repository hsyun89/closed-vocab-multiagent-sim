// 스쳐 간 블로커와의 붙음은 더 빨리 풀리는가 (연구 그래프의 N32, M1). data/derived/run_samples.json이 있어야 한다.
// 22명의 궤적에 엔진의 붙음의 정의(contact 안에서 시작, 1.5 × contact 밖에서 끝)를 걸고, 그 순간 1.5 × contact 안의 블로커를 스냅 때의 배정으로 가른다:
//   맡음: 그 가운데 하나라도 이 수비수를 맡음. 스침: 모두 다른 수비수를 맡음. 모름: 맡음이 아니고 스냅 때 아무도 맡지 않은 블로커(풀러, 위로 오르는 라인맨)가 있음 (뺀다)
// 풀리는 비율 = 끝난 수 ÷ 붙어 있던 시간. 끝난 것은 끝나기 바로 전의 갈래로 센다. 스냅부터 첫 접촉까지, 맞추는 절반
// 사용법: node src/brush.ts [--engine] [--rho=2.315]   (--engine: 지금의 엔진을 같은 런에 돌린 궤적을 같은 자로 잰 것과, 엔진이 붙었다고 한 시간의 몫. 그 몫과 ρ로 후보 C의 벗기는 비율을 셈한다)
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, assignSchemeBlocks, simulateRun } from "./run.ts";
import { rng } from "./protection.ts";
import { dist, loadRunPlays, wideZoneFlow } from "./run_lab.ts";
import { inputOf, VARIANTS } from "./gap.ts";

type Kind = "mine" | "brush" | "unknown";
interface Tally { time: Record<Kind, number>; ends: Record<Kind, number> }
const none = (): Tally => ({ time: { mine: 0, brush: 0, unknown: 0 }, ends: { mine: 0, brush: 0, unknown: 0 } });
/** 궤적 한 벌(0.1초 간격)에서 붙음의 시간과 끝난 수. stop: 마지막 눈금. */
export function contacts(blockers: Vec[][], defenders: Vec[][], target: number[], stop: number, contact: number, out: Tally = none()): Tally {
  const at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
  defenders.forEach((d, j) => {
    let on = false, kind: Kind = "mine";
    for (let k = 0; k <= stop; k++) {
      const ds = blockers.map((b) => dist(at(b, k), at(d, k))), was = on; on = Math.min(...ds) < (on ? 1.5 * contact : contact);
      if (on) { const near = ds.flatMap((s, i) => (s < 1.5 * contact ? [target[i]] : [])); kind = near.includes(j) ? "mine" : near.includes(-1) ? "unknown" : "brush"; out.time[kind] += 0.1; }
      else if (was) out.ends[kind]++;
    }
  });
  return out;
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/brush.ts")) {
  const all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), fit = all.filter((p) => !p.heldOut), l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, ENG = process.argv.includes("--engine"), C = DEFAULT_RUN_RULE.contact;
  const games = new Map<number, Tally>(), eng = { mine: 0, brush: 0 };
  fit.forEach((pl, i) => { if (!inputOf(pl, l3, wide)) return;
    const inp = inputOf(pl, VARIANTS[0], wide)!, target = assignSchemeBlocks(inp.blockers.map((b) => ({ pos: b.pos, role: b.role ?? { scheme: "man", dir: 1 } })), inp.defenders.map((d) => ({ pos: d.pos, cls: d.cls }))).map((s) => s.target), g = games.get(pl.s.g) ?? none(); games.set(pl.s.g, g);
    if (ENG) for (let s = 1; s <= 2; s++) { const r = simulateRun(inp, { ...DEFAULT_RUN_RULE, chip: 1 }, 12, rng(s * 100003 + i)); eng.mine += r.engaged?.mine ?? 0; eng.brush += r.engaged?.brush ?? 0; contacts(r.blockers, r.defenders, target, r.contactTime !== undefined ? Math.floor(r.contactTime / 0.1) : r.carrier.length - 1, C, g); }
    else contacts(pl.off.map((o) => o.p), pl.def.map((d) => d.p), target, pl.stop, C, g); });
  const list = [...games.values()], sum = (ts: Tally[]) => { const o = none(); for (const t of ts) for (const k of ["mine", "brush", "unknown"] as Kind[]) { o.time[k] += t.time[k]; o.ends[k] += t.ends[k]; } return o; }, rate = (t: Tally, k: Kind) => t.ends[k] / t.time[k], T = sum(list);
  let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), rho = Array.from({ length: 1000 }, () => { const t = sum(list.map(() => list[Math.floor(rnd() * list.length)])); return rate(t, "brush") / rate(t, "mine"); }).sort((a, b) => a - b);
  const tot = T.time.mine + T.time.brush + T.time.unknown;
  for (const k of ["mine", "brush", "unknown"] as Kind[]) console.log(`${{ mine: "맡음", brush: "스침", unknown: "모름" }[k]}: 시간 ${T.time[k].toFixed(0)}초 (${(100 * T.time[k] / tot).toFixed(1)}%), 끝난 수 ${T.ends[k]}, 풀리는 비율 ${rate(T, k).toFixed(3)} /초`);
  console.log(`ρ = ${(rate(T, "brush") / rate(T, "mine")).toFixed(3)} (95% ${rho[25].toFixed(3)}~${rho[974].toFixed(3)}), 모두의 비율 ${((T.ends.mine + T.ends.brush + T.ends.unknown) / tot).toFixed(3)}, ${list.length}경기`);
  if (ENG) { const R = +(process.argv.find((a) => a.startsWith("--rho="))?.slice(6) ?? 2.315), pb = eng.brush / (eng.mine + eng.brush); console.log(`엔진이 붙었다고 한 시간의 몫: 맡음 ${(100 * (1 - pb)).toFixed(1)}%, 스침 ${(100 * pb).toFixed(1)}% → 벗기는 비율 ${DEFAULT_RUN_RULE.shedRate} / (${(1 - pb).toFixed(3)} + ${R} × ${pb.toFixed(3)}) = ${(DEFAULT_RUN_RULE.shedRate / (1 - pb + R * pb)).toFixed(4)}`); }
}
