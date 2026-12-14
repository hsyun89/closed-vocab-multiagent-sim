// 증가 곡선의 표 (research_graph.md N14b): 블록의 종류를 하나씩 더한 단계마다, 두 구조의 칸의 표에서 실패한 칸, 덮는 줄, 덧셈 모형이 설명하지 못한 변동을 낸다.
// 입력은 cells.ts --step=5로 만든 두 파일(차례로 고르는 구조, 함께 푸는 구조). 수비(m)와 대형(f)의 범위는 같은 표의 부분으로 본다.
// 사용법: node src/growth.ts --s0=파일 --s1=파일 [--out=파일]
import { readFileSync, writeFileSync } from "node:fs";
import { CONCEPTS } from "./bundle.ts";
import { summarize, type Cell } from "./cells.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
let seeds = 300; // 칸마다 합친 시드의 수 (파일의 meta에서 읽는다. 옛 파일은 300)
const read = (f: string): Cell[] => { const j = JSON.parse(readFileSync(f, "utf8")); if (j.meta) seeds = j.meta.seeds * j.meta.seed_bases.length; return j.cells; };
const stepOf = new Map(CONCEPTS.map((c) => [c.name, c.step])), files = { S0: read(arg("s0")!), S1: read(arg("s1")!) };
const M: Record<number, string[]> = { 3: ["D1", "D2", "D3"], 5: ["D1", "D2", "D3", "D4", "D5"], 7: ["D1", "D2", "D3", "D4", "D5", "D6", "D7"] }, F: Record<number, string[]> = { 1: ["gun_2x2"], 3: ["gun_2x2", "singleback_te", "i_form"] };
const out: any[] = [];
console.log(`| 구조 | 종류 n | 수비 m | 대형 f | 칸 | 실패 | 비율 | 이미 있던 칸의 실패 | 새 칸의 실패 | 덮는 줄 | 덧셈 모형 밖 | 몫의 표준편차 %p (종류 / 수비 / 대형 / 칸마다 따로) | 0야드 이하 평균 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
for (const [name, cells] of Object.entries(files)) for (const n of [1, 2, 3, 4, 5]) for (const m of [3, 5, 7]) for (const f of [1, 3]) {
  if (!(m === 7 && f === 3) && !(n === 5 || n === 3)) continue; // 전 범위는 단계마다, 수비와 대형의 부분 범위는 n = 3과 5에서만
  const sub = cells.filter((c) => stepOf.get(c.concept)! <= n && M[m].includes(c.defense) && F[f].includes(c.formation)); if (!sub.length) continue;
  if (n > 1 && !sub.some((c) => stepOf.get(c.concept) === n)) continue; // 이 범위에는 이 단계의 새 칸이 없다 (Iso는 I 대형에서만): 앞 단계와 같은 표이므로 줄을 내지 않는다
  const s = summarize(sub, seeds), old = sub.filter((c) => stepOf.get(c.concept)! < n), fresh = sub.filter((c) => stepOf.get(c.concept) === n), bad = (a: Cell[]) => `${a.filter((c) => !c.pass).length}/${a.length}`;
  out.push({ structure: name, n, m, f, ...s, old_fail: bad(old), new_fail: bad(fresh) });
  console.log(`| ${name} | ${n} | ${m} | ${f} | ${s.n_cells} | ${s.n_fail} | ${(100 * s.fail_share).toFixed(0)}% | ${bad(old)} | ${bad(fresh)} | ${s.cover_size} | ${(100 * s.interaction_share).toFixed(0)}% | ${[s.parts.concept_sd, s.parts.defense_sd, s.parts.formation_sd, s.parts.interaction_sd].map((x) => (100 * x).toFixed(0)).join(" / ")} | ${(100 * s.mean_loss).toFixed(0)}% |`);
}
// 런의 종류마다의 실패 (전 범위)
console.log(`\n| 구조 | ${CONCEPTS.map((c) => c.name).join(" | ")} |\n|---|${CONCEPTS.map(() => "---").join("|")}|`);
for (const [name, cells] of Object.entries(files)) console.log(`| ${name} | ${CONCEPTS.map((c) => { const a = cells.filter((x) => x.concept === c.name); return `${a.filter((x) => !x.pass).length}/${a.length}`; }).join(" | ")} |`);
// 두 구조가 갈리는 칸
const key = (c: Cell) => `${c.formation}/${c.concept}/${c.defense}`, s1 = new Map(files.S1.map((c) => [key(c), c]));
const only0 = files.S0.filter((c) => !c.pass && s1.get(key(c))?.pass).length, only1 = files.S0.filter((c) => c.pass && s1.get(key(c)) && !s1.get(key(c))!.pass).length, both = files.S0.filter((c) => !c.pass && s1.get(key(c)) && !s1.get(key(c))!.pass).length;
console.log(`\n두 구조 모두 실패 ${both}칸, 차례로 고르는 구조만 실패 ${only0}칸, 함께 푸는 구조만 실패 ${only1}칸`);
if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ rows: out, both_fail: both, only_s0_fail: only0, only_s1_fail: only1 }, null, 1) + "\n");
