// 배정의 천장 (N14a): 칸의 표에서 실패하는 칸은 "누가 누구를 막는가"만 바꿔서 통과시킬 수 있는가?
// 칸마다 세 가지를 같은 시드 300개로 잰다.
//   scheme: 지금의 엔진 (스킴의 배정과 스킴의 움직임)
//   start:  지금의 배정을 그대로 두고, 모두가 맡은 수비수만 따라가 막는다 (스킴의 움직임을 끔. 풀러는 아무도 맡지 않는다)
//   best:   start에서 시작해 블로커를 한 명씩 다른 수비수(8야드 안, 또는 아무도 맡지 않음)로 바꿔 보는 탐색이 찾은 배정
// 탐색은 따로 둔 시드 40개로 "0야드 이하의 비율이 17.5%에서 떨어진 정도"를 줄인다. 두 바퀴.
// 탐색이 모든 배정을 보지 않으므로 best는 천장의 아래쪽 추정이다.
// 사용법: node src/ceiling.ts [--rule=파일] [--scheme=파일] [--engage-assigned] [--formations=gun_2x2,...] [--out=파일]
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { loadLimits } from "./sim.ts";
import { assignSchemeBlocks, simulateRun, type RunInput, type RunRule } from "./run.ts";
import { runInputOf } from "./runplay.ts";
import { rng } from "./protection.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE, FORMATIONS, runPlayOf, type FormationName } from "./bundle.ts";
import { LOSS_MAX, LOSS_MIN } from "./cells.ts";
import { loadRule, loadScheme } from "./measure.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
const SEARCH_SEEDS = 40, SEARCH_BASE = 500000, EVAL_SEEDS = 300, EVAL_BASE = 7919, REACH = 8, TARGET = (LOSS_MIN + LOSS_MAX) / 2, SWEEPS = 2;
const lossOf = (inp: RunInput, rule: RunRule, n: number, base: number) => { let loss = 0; for (let k = 0; k < n; k++) if (simulateRun(inp, rule, 12, rng(base + k)).gain <= 0) loss++; return loss / n; };
const ok = (loss: number) => loss >= LOSS_MIN && loss <= LOSS_MAX;

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const rule = { ...loadRule(arg("rule")), ...(process.argv.includes("--engage-assigned") ? { engageAssignedOnly: true } : {}) }, schemeRule = loadScheme(arg("scheme")).rule, forms = (arg("formations")?.split(",") ?? FORMATIONS) as FormationName[];
const defs = DEFENSE_BUNDLE.filter((d) => !d.heldOut), rows: { formation: string; concept: string; defense: string; scheme: number; start: number; best: number; evals: number; assign: number[] }[] = [];
for (const f of forms) for (const c of CONCEPTS.filter((x) => x.step === 2 || x.step === 3)) { // 기준을 적을 때 정한 세 런 (Inside Zone, Outside Zone, Power)
  const play = runPlayOf(c, f);
  for (const d of defs) {
    const { input } = runInputOf(play, buildDefense(d, play, SETUP), { setup: SETUP, limits: LIMITS, runRule: rule, schemeRule, schemeBlocking: true, ...(arg("handoff") === "n21" ? { handoff: "n21" as const } : {}), noAim: process.argv.includes("--no-aim") });
    const start = assignSchemeBlocks(input.blockers.map((b) => ({ pos: b.pos, role: b.role ?? { scheme: "man", dir: 1 } })), input.defenders.map((q) => ({ pos: q.pos, cls: q.cls })), schemeRule).map((s) => s.target);
    const fixed = (a: number[]): RunInput => ({ ...input, fixedTargets: a }), score = (a: number[]) => Math.abs(lossOf(fixed(a), rule, SEARCH_SEEDS, SEARCH_BASE) - TARGET);
    let best = [...start], bs = score(best), evals = 1;
    for (let sweep = 0; sweep < SWEEPS; sweep++) for (let i = 0; i < best.length; i++) {
      const cand = [-1, ...input.defenders.map((_, j) => j).filter((j) => Math.hypot(input.defenders[j].pos.x - input.blockers[i].pos.x, input.defenders[j].pos.y - input.blockers[i].pos.y) <= REACH)];
      for (const j of cand) { if (j === best[i]) continue; const a = [...best]; a[i] = j; const s = score(a); evals++; if (s < bs) { bs = s; best = a; } }
    }
    const r3 = (x: number) => +x.toFixed(3);
    rows.push({ formation: f, concept: c.name, defense: d.id, scheme: r3(lossOf(input, rule, EVAL_SEEDS, EVAL_BASE)), start: r3(lossOf(fixed(start), rule, EVAL_SEEDS, EVAL_BASE)), best: r3(lossOf(fixed(best), rule, EVAL_SEEDS, EVAL_BASE)), evals, assign: best });
    const r = rows[rows.length - 1];
    console.log(`${f.padEnd(14)} ${c.name.padEnd(13)} ${d.id.padEnd(4)} 지금 ${(100 * r.scheme).toFixed(0).padStart(3)}%  배정만 ${(100 * r.start).toFixed(0).padStart(3)}%  가장 좋은 배정 ${(100 * r.best).toFixed(0).padStart(3)}%  ${ok(r.best) ? "통과" : "실패"}`);
  }
}
const n = rows.length, fail = (k: "scheme" | "start" | "best") => rows.filter((r) => !ok(r[k])).length;
console.log(`\n칸 ${n}개. 실패한 칸: 지금의 엔진 ${fail("scheme")}, 지금의 배정에 따라가 막기만 ${fail("start")}, 가장 좋은 배정 ${fail("best")}`);
console.log(`가장 좋은 배정에서도 실패한 칸: ${rows.filter((r) => !ok(r.best)).map((r) => `${r.formation}/${r.concept}/${r.defense} ${(100 * r.best).toFixed(0)}%`).join(", ") || "없음"}`);
if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ note: "배정의 천장 (N14a). loss는 0야드 이하로 끝난 런의 비율. best는 탐색이 찾은 배정이라 천장의 아래쪽 추정이다.", search: { seeds: SEARCH_SEEDS, sweeps: SWEEPS, reach: REACH, target: TARGET }, eval_seeds: EVAL_SEEDS, n_cells: n, fail: { scheme: fail("scheme"), start: fail("start"), best: fail("best") }, rows }, null, 1) + "\n");
