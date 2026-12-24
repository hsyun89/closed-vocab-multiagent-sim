// 칸의 표: 런의 종류 × 수비 × 대형의 모든 칸에서 같은 성질 시험을 건다 (사후 추가 시험 X1~X3과 같은 기준: 0야드 이하로 끝난 런의 비율이 5~30%).
// 범위(n, m, f)를 늘릴 때 실패하는 칸이 어떻게 느는지, 그 실패가 "종류 하나", "수비 하나", "대형 하나"의 문제로 묶이는지(합), 칸마다 따로인지(곱)를 본다.
//   실패한 칸의 수, 그 칸들을 모두 덮는 데 필요한 줄(종류, 수비, 대형)의 가장 작은 수, 덧셈 모형(종류 + 수비 + 대형)이 설명하지 못한 변동의 비율.
// 2026-12-15부터: --bundle=v2는 다시 짠 수비 묶음(DEFENSE_BUNDLE_V2)을 쓰고, 통과 범위를 매치업(박스의 수비수 − 블로커, matchup.ts)에 따라 달리한다. --band=flat이면 예전의 5~30%.
//   기본(--bundle 없음)은 예전 묶음과 5~30%이고, 그래프에 적힌 예전 명령이 같은 값을 낸다.
// 사용법: node src/cells.ts [--bundle=v2] [--band=flat|matchup] [--rule=파일] [--scheme=파일] [--no-scheme] [--shared] [--kick] [--shared-constants=10,3,2] [--engage-assigned] [--seeds=300] [--seed-bases=7919,100000] [--jitter=0.1] [--held] [--formations=gun_2x2,...] [--step=3] [--concepts=Base,Power] [--handoff-accel=0.61] [--out=파일]
//   --handoff-accel: 2026-12-15까지의 핸드오프 스크립트를 그 가속 계수로 쓴다 (N19와 N20의 숫자는 --handoff-accel=0.35 --gun-back=play_side로 다시 나온다). 주지 않으면 handoff.ts의 스크립트 (N21)
//   --handoff=n21 --no-aim: N21의 핸드오프 스크립트와, 겨냥점을 모르는 볼캐리어 (N21의 숫자는 이 둘을 함께 주면 다시 나온다). --w-aim=2: 겨냥점 쪽 무게를 바꿔 본다 (진단용). --aim-cap, --aim-hole, --front-hold: N23의 후보 (run.ts의 ruleOverrides)
//   --no-handoff-spread: 받는 자리의 퍼짐(N30에서 기본값)을 끈다. N22~N29의 숫자가 다시 나온다. --handoff-spread=n30: N30의 표 (N30의 숫자가 다시 나온다), n30_all: 받아들이지 않은 후보 P4
//   --gun-back=play_side: 샷건의 러닝백을 2026-12-15까지의 틀처럼 플레이 쪽 1.5야드에 세운다 (기본은 반대쪽 2.5야드. bundle.ts)
//   --jitter: 시드마다 수비수의 자리를 좌우와 앞뒤로 그만큼(야드, 고른 분포)까지 흔든다. 손으로 적은 자리가 규칙의 창 끝이나 같은 거리에 정확히 얹혀 칸의 값이 부등호 하나에 갈리는 것을 막는다 (N14 측정 코드의 검수).
//   --contact=any|mine|brush|pick, --brush-slow=b, --seven=일곱 값: 접촉의 규칙과 경합의 값 (N36). --leave=aim: 겨냥점 앞의 수비수 한 명을 아무도 맡지 못하게 한다 (N36의 대조군 U)
//   --seed-bases: 시드 묶음을 여럿 돌려 합친다. 칸의 통과는 합친 비율로 정하고, 묶음마다의 실패 수도 낸다.
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { ruleEngine, type Engine } from "./engine.ts";
import { rng } from "./protection.ts";
import type { Play } from "./types.ts";
import { loadLimits } from "./sim.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf, type DefenseSpec, type GunBack, type FormationName, type RunConcept } from "./bundle.ts";
import { resolveAlignments } from "./field.ts";
import { bandOf, matchupOf } from "./matchup.ts";
import { DEFAULT_AIM_KIND } from "./run.ts";
import { spreadArg } from "./handoff.ts";
import { snapArg } from "./runplay.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
export interface Cell { concept: string; defense: string; formation: string; loss: number; mean: number; out: number; pass: boolean; k?: number; n?: number; // k, n: 0야드 이하로 끝난 수와 돌린 수 (합칠 때 반올림한 비율이 아니라 이 수를 더한다)
  box?: number; blockers?: number; m?: number; lo?: number; hi?: number; supported?: boolean } // 매치업과 그에 따른 통과 범위. supported: 실제 런에 그 매치업이 충분히 있는가
export const LOSS_MIN = 0.05, LOSS_MAX = 0.3;
export type Band = "flat" | "matchup";
/** 스냅 때의 자리로 센 박스의 수비수, 블로커, 그 차 (흔들기 전의 자리). */
export function matchupOfPlays(off: Play, def: Play) {
  const spots = (p: Play, keep: (q: Play["formation"]["players"][number]) => boolean) => { const al = resolveAlignments(p, SETUP); return p.formation.players.filter(keep).map((q) => ({ x: al.get(q.slot)!.x - SETUP.ballX, y: al.get(q.slot)!.y - SETUP.losY, ol: ["C", "G", "T"].includes(q.position) })); };
  return matchupOf(spots(off, (q) => q.position !== "QB" && q.slot !== "F"), spots(def, () => true))!;
}
/** 수비수의 자리를 좌우와 앞뒤로 by야드까지 흔든 사본. 흔들림은 엔진의 난수(태클의 주사위)와 다른 줄기에서 뽑는다: 같은 시드면 두 구조가 같은 자리를 본다. */
export function jittered(def: Play, by: number, seed: number): Play {
  const r = rng((seed * 2654435761 + 12345) >>> 0);
  return { ...def, formation: { ...def.formation, players: def.formation.players.map((p) => ({ ...p, align: { ...p.align, dx: (p.align.dx ?? 0) + by * (2 * r() - 1), dy: (p.align.dy ?? 0) + by * (2 * r() - 1) } })) } } as Play;
}
export function cellTable(engine: Engine, concepts: RunConcept[], defenses: DefenseSpec[], formations: FormationName[], seeds = 300, seedBase = 7919, jitter = 0, band: Band = "flat", gunBack: GunBack = "across"): Cell[] {
  const cells: Cell[] = [];
  for (const f of formations) for (const c of concepts) {
    if (c.formations && !c.formations.includes(f)) continue; // 이 대형에서는 돌릴 수 없는 런 (리드할 풀백이 없음)
    const play = runPlayOf(c, f, 1, gunBack);
    for (const d of defenses) {
      const def = buildDefense(d, play, SETUP); let loss = 0, sum = 0, oob = 0;
      for (let k = 0; k < seeds; k++) { const r = engine.runPlay(play, jitter > 0 ? jittered(def, jitter, seedBase + k) : def, { setup: SETUP, limits: LIMITS }, seedBase + k); if (r.gain <= 0) loss++; sum += r.gain; if (r.ended === "out_of_bounds") oob++; }
      const mu = matchupOfPlays(play, def), b = band === "matchup" ? bandOf(mu.m) : { lo: LOSS_MIN, hi: LOSS_MAX, supported: true };
      cells.push({ concept: c.name, defense: d.id, formation: f, loss: +(loss / seeds).toFixed(3), mean: +(sum / seeds).toFixed(2), out: +(oob / seeds).toFixed(3), pass: loss >= b.lo * seeds && loss <= b.hi * seeds, k: loss, n: seeds, ...mu, lo: +b.lo.toFixed(4), hi: +b.hi.toFixed(4), supported: b.supported });
    }
  }
  return cells;
}
/** 실패한 칸을 모두 덮는 줄(종류, 수비, 대형 중 하나의 값)의 가장 작은 수. 줄이 적어 탐욕 대신 모든 부분집합을 크기순으로 본다. */
export function minCover(cells: Cell[]): { size: number; lines: string[] } {
  const bad = cells.filter((c) => !c.pass); if (!bad.length) return { size: 0, lines: [] };
  const many = (key: (c: Cell) => string) => new Set(cells.map(key)).size > 1; // 값이 하나뿐인 축은 줄로 치지 않는다 (그 줄 하나가 모든 칸을 덮으므로)
  const axes = [many((c) => c.concept), many((c) => c.defense), many((c) => c.formation)];
  const lines = [...new Set(cells.flatMap((c) => [`종류:${c.concept}`, `수비:${c.defense}`, `대형:${c.formation}`].filter((_, i) => axes[i])))], covers = (l: string, c: Cell) => l === `종류:${c.concept}` || l === `수비:${c.defense}` || l === `대형:${c.formation}`;
  for (let size = 1; size <= lines.length; size++) {
    const idx = Array.from({ length: size }, (_, i) => i);
    for (;;) {
      const pick = idx.map((i) => lines[i]);
      if (bad.every((c) => pick.some((l) => covers(l, c)))) return { size, lines: pick };
      let i = size - 1; while (i >= 0 && idx[i] === lines.length - size + i) i--;
      if (i < 0) break; idx[i]++; for (let j = i + 1; j < size; j++) idx[j] = idx[j - 1] + 1;
    }
  }
  return { size: lines.length, lines };
}
/** 덧셈 모형 loss ≈ 전체 평균 + 종류의 몫 + 수비의 몫 + 대형의 몫 (칸이 고르게 차 있으므로 각 줄의 평균으로 낸다)이 설명하지 못한 변동의 비율. */
export function interactionShare(all: Cell[]): number {
  const nForm = new Set(all.map((c) => c.formation)).size, per = new Map<string, Set<string>>(); for (const c of all) per.set(c.concept, (per.get(c.concept) ?? new Set()).add(c.formation));
  const cells = all.filter((c) => per.get(c.concept)!.size === nForm); // 칸이 고르게 찬 부분(모든 대형에서 돌린 런)에서만
  const m = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length, mu = m(cells.map((c) => c.loss));
  const eff = (key: (c: Cell) => string) => { const g = new Map<string, number[]>(); for (const c of cells) g.set(key(c), [...(g.get(key(c)) ?? []), c.loss]); return new Map([...g].map(([k, v]) => [k, m(v) - mu])); };
  const a = eff((c) => c.concept), b = eff((c) => c.defense), f = eff((c) => c.formation);
  const tot = cells.reduce((s, c) => s + (c.loss - mu) ** 2, 0), res = cells.reduce((s, c) => s + (c.loss - mu - a.get(c.concept)! - b.get(c.defense)! - f.get(c.formation)!) ** 2, 0);
  return tot > 0 ? +(res / tot).toFixed(3) : 0;
}
/** (사후에 더한 재는 법) 덧셈 모형의 남은 변동을 남은 자유도로 나눈 것에서 표본의 흔들림 p(1-p)/N을 뺀 "칸마다 따로인 몫"의 표준편차와, 축마다의 몫의 표준편차 (0야드 이하의 비율의 단위).
 *  interactionShare는 표가 클수록 잡음만으로도 커져 크기가 다른 표끼리 견줄 수 없어서 더했다 (N14 측정 코드의 검수). 시드를 칸마다 같이 쓰므로 표본의 흔들림은 조금 크게 뺀 것이다. */
export function varianceParts(all: Cell[], seeds = 300) {
  const nForm = new Set(all.map((c) => c.formation)).size, per = new Map<string, Set<string>>(); for (const c of all) per.set(c.concept, (per.get(c.concept) ?? new Set()).add(c.formation));
  const cells = all.filter((c) => per.get(c.concept)!.size === nForm), m = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length, mu = m(cells.map((c) => c.loss));
  const eff = (key: (c: Cell) => string) => { const g = new Map<string, number[]>(); for (const c of cells) g.set(key(c), [...(g.get(key(c)) ?? []), c.loss]); return new Map([...g].map(([k, v]) => [k, m(v) - mu])); };
  const a = eff((c) => c.concept), b = eff((c) => c.defense), f = eff((c) => c.formation), sd = (e: Map<string, number>) => +Math.sqrt(m([...e.values()].map((v) => v * v))).toFixed(3);
  const res = cells.reduce((s, c) => s + (c.loss - mu - a.get(c.concept)! - b.get(c.defense)! - f.get(c.formation)!) ** 2, 0), dof = cells.length - 1 - (a.size - 1) - (b.size - 1) - (f.size - 1);
  const samp = m(cells.map((c) => (c.loss * (1 - c.loss)) / seeds));
  return { concept_sd: sd(a), defense_sd: sd(b), formation_sd: sd(f), interaction_sd: dof > 0 ? +Math.sqrt(Math.max(0, res / dof - samp)).toFixed(3) : 0, residual_dof: dof };
}
export function summarize(cells: Cell[], seeds = 300) {
  const bad = cells.filter((c) => !c.pass), cover = minCover(cells);
  return { parts: varianceParts(cells, seeds), n_cells: cells.length, n_fail: bad.length, fail_share: +(bad.length / cells.length).toFixed(3), cover_size: cover.size, cover_lines: cover.lines, interaction_share: interactionShare(cells), mean_loss: +(cells.reduce((s, c) => s + c.loss, 0) / cells.length).toFixed(3) };
}
export function printTable(cells: Cell[]) {
  const pct = (x: number) => `${(100 * x).toFixed(0)}%`, defs = [...new Set(cells.map((c) => c.defense))];
  console.log(`| 대형 | 런 | ${defs.join(" | ")} |\n|---|---|${defs.map(() => "---").join("|")}|`);
  for (const f of new Set(cells.map((c) => c.formation))) for (const k of new Set(cells.filter((c) => c.formation === f).map((c) => c.concept)))
    console.log(`| ${f} | ${k} | ${defs.map((d) => { const c = cells.find((x) => x.formation === f && x.concept === k && x.defense === d); return !c ? "" : (c.pass ? pct(c.loss) : `**${pct(c.loss)}**`) + (c.supported === false ? "°" : ""); }).join(" | ")} |`);
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/cells.ts")) {
  const { loadRule, loadScheme } = await import("./measure.ts");
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (arg("shared-constants")) { const [firstLevel, secondLevel, boxPad] = arg("shared-constants")!.split(",").map(Number); Object.assign((await import("./run.ts")).SHARED, { firstLevel, secondLevel, boxPad }); } // 함께 푸는 배정의 벌점 상수 (1단계, 2단계, 박스의 폭). 미리 적은 값은 10,3,2
  const engine = ruleEngine({ runRule: { ...loadRule(arg("rule")), ...(process.argv.includes("--engage-assigned") ? { engageAssignedOnly: true } : {}), ...(await import("./run.ts")).ruleOverrides() }, schemeRule: { ...loadScheme(arg("scheme")).rule, shared: process.argv.includes("--shared"), ...(await import("./run.ts")).schemeOverrides() }, schemeBlocking: !process.argv.includes("--no-scheme"), ...(arg("handoff-accel") ? { handoffAccel: +arg("handoff-accel")! } : {}), ...(arg("handoff") === "n21" ? { handoff: "n21" as const } : {}), noAim: process.argv.includes("--no-aim"), handoffSpread: spreadArg(), snapSpread: snapArg(), leaveAim: process.argv.includes("--leave=aim") });
  const v2 = arg("bundle") === "v2", band = (arg("band") ?? (v2 ? "matchup" : "flat")) as Band;
  const defs = (v2 ? DEFENSE_BUNDLE_V2 : DEFENSE_BUNDLE).filter((d) => !!d.heldOut === process.argv.includes("--held")), forms = (arg("formations")?.split(",") ?? FORMATIONS) as FormationName[];
  const step = +(arg("step") ?? 3), names = arg("concepts")?.split(","); // 기본은 3번째 종류까지(지금의 엔진이 가진 것). --step=5면 새 종류까지
  const seeds = +(arg("seeds") ?? 300), bases = (arg("seed-bases") ?? "7919").split(",").map(Number), jitter = +(arg("jitter") ?? 0);
  const sets = bases.map((b) => cellTable(engine, CONCEPTS.filter((c) => (names ? names.includes(c.name) : c.step <= step)), defs, forms, seeds, b, jitter, band, (arg("gun-back") ?? "across") as GunBack));
  // 시드 묶음을 합친다: 0야드 이하로 끝난 수를 더해 비율을 내고, 통과는 그 비율로 정한다.
  // (처음에는 묶음마다 소수 셋째 자리로 반올림한 비율의 평균으로 정했고, 정확히 30.0%인 칸 하나가 30.03%로 읽혀 실패로 찍혔다. 결과의 검수에서 나옴)
  const cells = sets[0].map((c, i) => { const m = (f: (x: Cell) => number) => sets.reduce((s, t) => s + f(t[i]), 0) / sets.length, k = sets.reduce((s, t) => s + t[i].k!, 0), n = sets.reduce((s, t) => s + t[i].n!, 0);
    return { ...c, loss: +(k / n).toFixed(3), mean: +m((x) => x.mean).toFixed(2), out: +m((x) => x.out).toFixed(3), pass: k >= c.lo! * n && k <= c.hi! * n, k, n }; });
  printTable(cells);
  const s = summarize(cells, seeds * bases.length), perSet = sets.map((t, i) => ({ seed_base: bases[i], n_fail: t.filter((c) => !c.pass).length }));
  if (sets.length > 1) console.log(`\n시드 묶음마다의 실패한 칸: ${perSet.map((p) => `${p.seed_base}부터 ${p.n_fail}`).join(", ")}`);
  console.log(`\n칸 ${s.n_cells}개 중 실패 ${s.n_fail}개 (${(100 * s.fail_share).toFixed(0)}%). 실패한 칸을 모두 덮는 가장 적은 줄: ${s.cover_size}개 (${s.cover_lines.join(", ")}). 덧셈 모형이 설명하지 못한 변동: ${(100 * s.interaction_share).toFixed(0)}%. 몫의 표준편차(%p): 종류 ${(100 * s.parts.concept_sd).toFixed(0)}, 수비 ${(100 * s.parts.defense_sd).toFixed(0)}, 대형 ${(100 * s.parts.formation_sd).toFixed(0)}, 칸마다 따로 ${(100 * s.parts.interaction_sd).toFixed(0)}. 0야드 이하의 평균 ${(100 * s.mean_loss).toFixed(0)}%`);
  let matchup: Record<string, unknown> | undefined;
  if (band === "matchup") {
    // 자료가 있는 매치업의 칸과 자료 밖의 칸을 따로 센다. 예전의 5~30%로 판정이 달라지는 칸, 매치업에 따른 기울기(로짓 눈금)도 낸다
    const inS = cells.filter((c) => c.supported), outS = cells.filter((c) => !c.supported), flatFail = (c: Cell) => !(c.k! >= LOSS_MIN * c.n! && c.k! <= LOSS_MAX * c.n!), lg = (c: Cell) => Math.log((c.k! + 0.5) / (c.n! - c.k! + 0.5));
    const slopeOf = (cs: Cell[]) => { const mx = cs.reduce((s, c) => s + c.m!, 0) / cs.length, my = cs.reduce((s, c) => s + lg(c), 0) / cs.length; return cs.reduce((s, c) => s + (c.m! - mx) * (lg(c) - my), 0) / cs.reduce((s, c) => s + (c.m! - mx) ** 2, 0); };
    const slope = slopeOf(cells), slopeIn = slopeOf(inS); // 매치업은 대형(블로커 5, 6, 7)과 묶여 있어, 이 기울기에는 대형의 차이도 섞여 있다 (N19의 검수)
    const byM = [...new Set(cells.map((c) => c.m!))].sort((a, b) => a - b).map((m) => { const g = cells.filter((c) => c.m === m); return { m, n_cells: g.length, n_fail: g.filter((c) => !c.pass).length, n_low: g.filter((c) => c.k! < c.lo! * c.n!).length, n_high: g.filter((c) => c.k! > c.hi! * c.n!).length, mean_loss: +(g.reduce((s, c) => s + c.loss, 0) / g.length).toFixed(3), lo: g[0].lo, hi: g[0].hi, supported: g[0].supported }; });
    matchup = { supported: { n_cells: inS.length, n_fail: inS.filter((c) => !c.pass).length }, out_of_support: { n_cells: outS.length, n_fail: outS.filter((c) => !c.pass).length }, n_fail_flat_band: cells.filter(flatFail).length, n_verdict_differs_from_flat: cells.filter((c) => flatFail(c) === c.pass).length, logit_slope_per_defender: +slope.toFixed(3), logit_slope_supported_cells: +slopeIn.toFixed(3), by_matchup: byM };
    console.log(`\n매치업별 (박스의 수비수 − 블로커. °는 실제 런에 그 매치업이 거의 없는 칸):`);
    for (const r of byM) console.log(`  m=${r.m}${r.supported ? "" : "°"}: 칸 ${r.n_cells}개, 실패 ${r.n_fail}개 (범위 위 ${r.n_high}, 아래 ${r.n_low}), 0야드 이하의 평균 ${(100 * r.mean_loss).toFixed(0)}%, 범위 ${(100 * r.lo!).toFixed(1)}~${(100 * r.hi!).toFixed(1)}%`);
    console.log(`자료가 있는 매치업의 칸 ${inS.length}개 중 실패 ${inS.filter((c) => !c.pass).length}개, 자료 밖의 칸 ${outS.length}개 중 실패 ${outS.filter((c) => !c.pass).length}개. 예전의 5~30%로는 실패 ${cells.filter(flatFail).length}개 (판정이 달라지는 칸 ${cells.filter((c) => flatFail(c) === c.pass).length}개). 수비수 한 명당 로짓의 기울기 ${slope.toFixed(2)}, 자료가 있는 칸만으로 ${slopeIn.toFixed(2)} (실제 ${(await import("./matchup.ts")).loadMatchup().fit.b})`);
  }
  const { SHARED, KIND_CONST } = await import("./run.ts");
  const meta = { bundle: v2 ? "v2" : "v1", band, handoff_accel: arg("handoff-accel") ? +arg("handoff-accel")! : arg("handoff") === "n21" ? "handoff.ts (N21)" : "handoff.ts", aim_kind: process.argv.includes("--no-aim") ? "none" : arg("aim-kind") ?? DEFAULT_AIM_KIND, aim: process.argv.includes("--no-aim") ? "none" : arg("w-aim") ? +arg("w-aim")! : 1, rule_overrides: (await import("./run.ts")).ruleOverrides(), ...(await import("./run.ts")).schemeOverrides(), ...(spreadArg() ? { handoff_spread: spreadArg() } : {}), ...(snapArg() ? { snap_spread: snapArg() } : {}), gun_back: arg("gun-back") ?? "across", shared: process.argv.includes("--shared"), scheme_blocking: !process.argv.includes("--no-scheme"), rule: arg("rule") ?? "params/run_play.json", scheme: arg("scheme") ?? "params/run_scheme.json", seeds, seed_bases: bases, jitter, held: process.argv.includes("--held"), shared_constants: SHARED, kind_constants: KIND_CONST, argv: process.argv.slice(2) };
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ meta, summary: s, ...(matchup ? { matchup } : {}), per_seed_set: perSet, cells }, null, 1) + "\n");
}
