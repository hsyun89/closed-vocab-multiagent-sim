// 핵심 실험(research_graph.md N12)의 표: 팔마다 변경 전, 변경 직후, 다시 맞춘 뒤를 measure.ts로 잰 파일을 읽어 뒤집힘과 움직인 검사를 센다.
// 폴더에 있어야 하는 파일: {팔}_pre.json, {팔}_post.json, (있으면) {팔}_refit.json, noise1.json ~ noise4.json (잡음: 기준 팔의 변경 전 엔진을 시드 묶음만 바꿔 잰 것)
// 팔마다의 잡음: {팔}_noise1.json ~ {팔}_noise4.json이 있으면 그 팔의 폭과 문턱 위의 검사는 그 팔의 변경 전 엔진에서 낸다 (N12b. 없으면 기준 팔의 것을 쓰고 표에 *를 붙인다).
// --band=2: 다섯 묶음의 범위의 몇 배를 넘어야 "움직였다"로 세는가 (N12는 1, N12b는 2. 한 번 잰 값을 범위와 비교하면 범위의 1배로는 거짓 양성이 많다).
// 사용법: node src/compare.ts --dir=폴더 [--arms=A,B,C,B2] [--noise-arm=B] [--band=1] [--expected=R3,R4,R5,R6,R7,R8,R11,S9] [--out=파일]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { PARTS } from "./entangle.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const DIR = arg("dir") ?? ".", ARMS = (arg("arms") ?? "A,B,C,B2").split(","), NOISE_ARM = arg("noise-arm") ?? "B";
const S = new Set((arg("expected") ?? "R3,R4,R5,R6,R7,R8,R11,S9").split(","));
// 함께 맞추는 단계가 건드리는 일곱 값과 격자 한 칸 (entangle.ts의 흔드는 폭과 같다)
const JOINT = ["chaseSpeed", "shedRate", "tackleRate", "contactDrag", "carrierSpeed", "tackleRadius", "engagedSpeed"];
const STEP = Object.fromEntries(PARTS.flatMap((p) => p.params)) as Record<string, number>;
interface Chk { id: string; group: string; pass: boolean; nums: number[]; text: string }
interface File { candidate: { runRule: Record<string, any> }; parts?: Record<string, number>; checks: Chk[] }
const read = (name: string): File | undefined => (existsSync(`${DIR}/${name}.json`) ? JSON.parse(readFileSync(`${DIR}/${name}.json`, "utf8")) : undefined);
const by = (f: File, id: string) => f.checks.find((c) => c.id === id)!;

// 잡음의 폭: 숫자마다 다섯 시드 묶음의 최대와 최소의 차. 문턱 위의 검사: 다섯 묶음에서 통과가 갈린 것
const BAND = +(arg("band") ?? 1);
const noiseOf = (files: File[]) => { const band = new Map<string, number[]>(), edge = new Set<string>();
  for (const c of files[0].checks) { const runs = files.map((m) => by(m, c.id));
    band.set(c.id, runs[0].nums.map((_, j) => Math.max(...runs.map((r) => r.nums[j] ?? NaN)) - Math.min(...runs.map((r) => r.nums[j] ?? NaN))));
    if (new Set(runs.map((r) => r.pass)).size > 1) edge.add(c.id); }
  return { band, edge, sets: files.length }; };
const noise = [read(`${NOISE_ARM}_pre`)!, ...[1, 2, 3, 4].map((r) => read(`noise${r}`)!)].filter(Boolean);
const ids = noise[0].checks.map((c) => c.id), GLOBAL = noiseOf(noise);
/** 그 팔의 잡음. 팔의 파일이 없으면 기준 팔의 것 (own: false). */
const noiseFor = (arm: string) => { const own = [1, 2, 3, 4].map((r) => read(`${arm}_noise${r}`)!).filter(Boolean); return own.length && read(`${arm}_pre`) ? { ...noiseOf([read(`${arm}_pre`)!, ...own]), own: true } : { ...GLOBAL, own: false }; };
let { band, edge } = GLOBAL;
const moved = (a: File, b: File) => ids.filter((id) => { const x = by(a, id).nums, y = by(b, id).nums, w = band.get(id)!; return x.some((v, j) => Math.abs((y[j] ?? NaN) - v) > BAND * (w[j] || 0) + 1e-9); });
const flips = (a: File, b: File) => ids.filter((id) => by(a, id).pass !== by(b, id).pass);
const count = (f: File, g: string) => `${f.checks.filter((c) => c.group === g && c.pass).length}/${f.checks.filter((c) => c.group === g).length}`;
const tag = (a: File, b: File, id: string) => `${id}${by(b, id).pass ? "↑" : "↓"}${edge.has(id) ? "?" : ""}`; // ↑ 통과로, ↓ 실패로, ? 문턱 위(잡음만으로도 갈림)
function diff(a: File, b: File) {
  const F = flips(a, b), M = moved(a, b), U = F.filter((id) => !S.has(id)), solid = (xs: string[]) => xs.filter((id) => !edge.has(id));
  return { flipped: F.map((id) => tag(a, b, id)), expected_flipped: F.filter((id) => S.has(id)).map((id) => tag(a, b, id)), unintended: U.map((id) => tag(a, b, id)), unintended_solid: solid(U).length,
    lost: F.filter((id) => !by(b, id).pass).map((id) => tag(a, b, id)), lost_unintended_solid: solid(U).filter((id) => !by(b, id).pass).length,
    moved_expected: M.filter((id) => S.has(id)), moved_outside: M.filter((id) => !S.has(id)), n_outside: ids.length - [...S].filter((id) => ids.includes(id)).length };
}
const theta = (f: File) => Object.fromEntries(JOINT.map((k) => [k, f.candidate.runRule[k] as number]));
const steps = (a: File, b: File) => Object.fromEntries(JOINT.map((k) => [k, +(((b.candidate.runRule[k] as number) - (a.candidate.runRule[k] as number)) / STEP[k]).toFixed(2)]));

const out: Record<string, any> = { expected: [...S], n_checks: ids.length, edge: [...edge], noise_sets: noise.length, arms: {} };
const A = read("A_pre");
console.log(`검사 ${ids.length}개 (명세가 바뀌라고 한 것 ${[...S].join(", ")}). 잡음 묶음 ${noise.length}개. 문턱 위의 검사: ${[...edge].join(", ") || "없음"}`);
console.log(`\n| 팔 | 때 | 사실성 | 의도 | 사후 | 평균 야드 (실제) | 뒤집힘 | 그중 의도하지 않은 것 (문턱 위 빼고) | 실패로 간 것 | S(c) 안에서 움직임 | S(c) 밖에서 움직임 |\n|---|---|---|---|---|---|---|---|---|---|---|`);
for (const arm of ARMS) {
  const pre = read(`${arm}_pre`), post = read(`${arm}_post`), refit = read(`${arm}_refit`); if (!pre) continue;
  const nz = noiseFor(arm); band = nz.band; edge = nz.edge;
  const s1 = (f: File) => by(f, "S1")?.text.replace("평균 야드 ", "") ?? "";
  const row = (when: string, f: File, d?: ReturnType<typeof diff>) => console.log(`| ${arm}${nz.own ? "" : "*"} | ${when} | ${count(f, "realism")} | ${count(f, "intent")} | ${count(f, "post_hoc")} | ${s1(f)} | ${d ? d.flipped.join(" ") || "없음" : ""} | ${d ? `${d.unintended.join(" ") || "없음"} (${d.unintended_solid})` : ""} | ${d ? d.lost.join(" ") || "없음" : ""} | ${d ? `${d.moved_expected.length}/${[...S].length}` : ""} | ${d ? `${d.moved_outside.length}/${d.n_outside}` : ""} |`);
  const a: any = (out.arms[arm] = { own_noise: nz.own, edge: [...nz.edge], mean_gain_band: nz.band.get("S1")?.[0], theta_pre: theta(pre), parts_pre: pre.parts, pass_pre: { realism: count(pre, "realism"), intent: count(pre, "intent"), post_hoc: count(pre, "post_hoc") } });
  row("변경 전", pre);
  if (post) { a.post = diff(pre, post); a.parts_post = post.parts; a.pass_post = { realism: count(post, "realism"), intent: count(post, "intent"), post_hoc: count(post, "post_hoc") }; row("변경 직후", post, a.post); }
  if (refit) { a.refit = diff(pre, refit); a.theta_refit = theta(refit); a.refit_moved_steps = steps(pre, refit); a.parts_refit = refit.parts; a.pass_refit = { realism: count(refit, "realism"), intent: count(refit, "intent"), post_hoc: count(refit, "post_hoc") }; row("다시 맞춘 뒤", refit, a.refit); }
  if (A && arm !== "A") a.pulled_steps = steps(A, pre);
}
console.log(`\n팔마다의 잡음 (*는 기준 팔의 것을 빌려 씀). 평균 야드의 폭과 문턱 위의 검사: ${ARMS.filter((x) => out.arms[x]).map((x) => `${x} ${out.arms[x].mean_gain_band?.toFixed(3)} [${out.arms[x].edge.join(",")}]`).join("  ")}. "움직였다"는 폭의 ${BAND}배를 넘을 때`);
console.log(`\n끌려간 정도: 일곱 값이 A(자기 관측량)에서 벗어난 폭을 격자 칸으로 (변경 전), 그리고 다시 맞출 때 움직인 폭`);
console.log(`| 팔 | ${JOINT.join(" | ")} | 한 칸 넘게 벗어난 값 |\n|---|${JOINT.map(() => "---").join("|")}|---|`);
if (A) console.log(`| A의 값 | ${JOINT.map((k) => A.candidate.runRule[k]).join(" | ")} | |`);
for (const arm of ARMS) { const a = out.arms[arm]; if (!a) continue;
  if (a.pulled_steps) console.log(`| ${arm} 변경 전 − A | ${JOINT.map((k) => `${a.theta_pre[k]} (${a.pulled_steps[k] > 0 ? "+" : ""}${a.pulled_steps[k]})`).join(" | ")} | ${JOINT.filter((k) => Math.abs(a.pulled_steps[k]) > 1).length} |`);
  if (a.refit_moved_steps) console.log(`| ${arm} 다시 맞춤 − 변경 전 | ${JOINT.map((k) => `${a.theta_refit[k]} (${a.refit_moved_steps[k] > 0 ? "+" : ""}${a.refit_moved_steps[k]})`).join(" | ")} | ${JOINT.filter((k) => Math.abs(a.refit_moved_steps[k]) > 1).length} (움직인 값 ${JOINT.filter((k) => a.refit_moved_steps[k] !== 0).length}) |`); }
const metricNames = Object.keys(A?.parts ?? {});
if (metricNames.length) {
  console.log(`\n부품의 자기 지표 (변경 전, 검증용 절반)\n| 팔 | ${metricNames.join(" | ")} |\n|---|${metricNames.map(() => "---").join("|")}|`);
  for (const arm of ARMS) { const a = out.arms[arm]; if (a?.parts_pre) console.log(`| ${arm} | ${metricNames.map((k) => a.parts_pre[k]).join(" | ")} |`); }
}
if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
