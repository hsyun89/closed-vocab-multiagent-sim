// 얽힘 지도 (docs/entanglement.md 3절의 교차 민감도와 4절의 움직인 검사): 값 하나를 격자 한 칸 흔들고 모든 부품의 자기 지표와 런 쪽 검사를 다시 잰다.
// 진단이므로 맞추는 절반(경기 단위 나눔)에서 잰다. 부품 지표와 사실성은 세 플레이 중 하나만 쓴다.
//   node src/entangle.ts --dir=폴더 --job=k/n [--rule=파일] [--scheme=파일]   k번째 몫의 흔들기를 재서 폴더에 쓴다 (0번 몫은 기준과 잡음도 잰다)
//   node src/entangle.ts --dir=폴더 --report                                  폴더의 결과를 모아 표를 낸다
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { RunRule, SchemeRule } from "./run.ts";
import { loadRunPlays, wideZoneFlow } from "./run_lab.ts";
import { loadRule, loadScheme, measure, type Candidate, type Measured } from "./measure.ts";
import { RUN_PARTS, structureOf } from "./structure.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const DIR = arg("dir") ?? "entangle_out";
// 부품, 그 부품이 맡는 값, 흔드는 폭(맞출 때 쓴 격자의 한 칸). 이름의 "a.b"는 rule.a.b, "scheme:x"는 스킴 규칙의 x
export const PARTS: { part: string; metrics: string[]; params: [string, number][] }[] = [
  { part: "볼캐리어의 길", metrics: ["carrier"], params: [["look", 1], ["sigma", 0.5], ["wThreat", 0.5], ["wInertia", 0.5], ["wBlocked", 0.2], ["carrierAccel", 0.2], ["carrierSpeed", 0.1]] },
  { part: "수비수의 추격", metrics: ["def_front", "def_lb", "def_back", "def_after_crossing"], params: [["readDelay.front", 0.1], ["readDelay.lb", 0.1], ["readDelay.back", 0.1], ["leadGain.front", 0.2], ["leadGain.lb", 0.2], ["leadGain.back", 0.2], ["pursuitSpeed.front", 0.1], ["pursuitSpeed.lb", 0.1], ["pursuitSpeed.back", 0.1], ["chaseSpeed", 0.1]] },
  { part: "블록에 붙기와 벗기", metrics: ["def_front", "def_lb", "def_back", "shed_rate_estimate"], params: [["contact", 0.2], ["engagedSpeed", 0.5], ["blockCarry", 0.25], ["shedRate", 0.05]] },
  { part: "가까운 수비수 막기", metrics: ["blockers_nearest"], params: [["standoff", 0.2], ["blockGain", 1]] },
  { part: "스킴대로 막기", metrics: ["line"], params: [["scheme:zoneFlow.narrow", 0.25], ["scheme:zoneFlow.wide", 0.5], ["scheme:zoneStep", 0.1], ["scheme:zoneTrack", 0.1], ["scheme:zoneClimb", 0.25], ["scheme:zoneBack", 0.25], ["scheme:zoneFront", 0.5], ["scheme:lineDepth", 0.5], ["scheme:downWin", 0.5], ["scheme:pullDepth", 0.25], ["scheme:pullPast", 0.5], ["scheme:pullSpeed", 0.1], ["scheme:pullMeet", 0.5], ["scheme:hingeFlow", 0.25]] },
  { part: "접촉과 태클", metrics: ["tackle_rate_estimate", "contact_drag_estimate"], params: [["tackleRadius", 0.2], ["contactDrag", 0.2], ["tackleRate", 0.3]] },
];
const get = (o: any, path: string) => path.split(".").reduce((x, k) => x[k], o);
const set = <T,>(o: T, path: string, x: number): T => { const [a, b] = path.split("."); return (b ? { ...o, [a]: { ...(o as any)[a], [b]: x } } : { ...o, [a]: x }) as T; };
export interface Shake { part: string; param: string; dir: 1 | -1; from: number; to: number }
export function shakes(rule: RunRule, sr: SchemeRule): Shake[] {
  const out: Shake[] = [];
  for (const p of PARTS) for (const [name, step] of p.params) for (const dir of [1, -1] as const) {
    const isS = name.startsWith("scheme:"), key = isS ? name.slice(7) : name, from = get(isS ? sr : rule, key) as number, to = +(from + dir * step).toFixed(3);
    if (to < 0) continue; // 0 아래로는 뜻이 없는 값들이다
    out.push({ part: p.part, param: name, dir, from, to });
  }
  return out;
}
const apply = (c: Candidate, s: Shake): Candidate => (s.param.startsWith("scheme:") ? { ...c, name: `${s.param}${s.dir > 0 ? "+" : "-"}`, schemeRule: set(c.schemeRule, s.param.slice(7), s.to) } : { ...c, name: `${s.param}${s.dir > 0 ? "+" : "-"}`, runRule: set(c.runRule, s.param, s.to) });

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/entangle.ts") && !process.argv.includes("--report")) {
  mkdirSync(DIR, { recursive: true });
  const [k, n] = (arg("job") ?? "0/1").split("/").map(Number);
  const fit = loadRunPlays("game").filter((p) => !p.heldOut), sch = loadScheme(arg("scheme")), wide = wideZoneFlow(fit);
  const base: Candidate = { name: "base", runRule: loadRule(arg("rule")), schemeRule: sch.rule, schemeBlocking: true };
  const opt = { what: ["parts", "realism", "tests"], plays: fit, every: 3, wide, runOnly: true };
  const save = (name: string, m: Measured, extra: object = {}) => writeFileSync(`${DIR}/${name}.json`, JSON.stringify({ ...extra, parts: m.parts, checks: m.checks.map((c) => ({ id: c.id, pass: c.pass, nums: c.nums })) }) + "\n");
  if (k === 0) {
    if (!existsSync(`${DIR}/base.json`)) save("base", measure(base, opt));
    // 잡음: 시드 묶음만 바꿔 네 번 더 (기준까지 다섯)
    for (let r = 1; r <= 4; r++) if (!existsSync(`${DIR}/noise${r}.json`)) save(`noise${r}`, measure(base, { ...opt, what: ["realism", "tests"], seeds: [1, 2, 3, 4].map((x) => x + 100 * r), seedBase: 7919 + 10000 * r }));
  }
  const all = shakes(base.runRule, base.schemeRule);
  all.forEach((s, i) => {
    if (i % n !== k) return;
    const file = `shake_${String(i).padStart(2, "0")}`;
    if (existsSync(`${DIR}/${file}.json`)) return;
    save(file, measure(apply(base, s), opt), { shake: s });
    console.log(`${i + 1}/${all.length} ${s.param} ${s.from} -> ${s.to}`);
  });
}

if (process.argv.includes("--report")) {
  const read = (f: string) => JSON.parse(readFileSync(`${DIR}/${f}`, "utf8"));
  const base = read("base.json"), noise = [base, ...[1, 2, 3, 4].map((r) => read(`noise${r}.json`))];
  const ids: string[] = base.checks.map((c: any) => c.id);
  // 잡음의 폭: 숫자마다 다섯 묶음의 최대와 최소의 차. 문턱 위의 검사: 다섯 묶음에서 통과가 갈린 것
  const band = new Map<string, number[]>(), edge = new Set<string>();
  for (const id of ids) {
    const runs = noise.map((m) => m.checks.find((c: any) => c.id === id));
    band.set(id, runs[0].nums.map((_: number, j: number) => Math.max(...runs.map((r) => r.nums[j])) - Math.min(...runs.map((r) => r.nums[j]))));
    if (new Set(runs.map((r) => r.pass)).size > 1) edge.add(id);
  }
  const files = readdirSync(DIR).filter((f) => f.startsWith("shake_")).sort(), metricNames = Object.keys(base.parts);
  const rows = files.map((f) => { const m = read(f), s = m.shake as Shake;
    const dPart = Object.fromEntries(metricNames.map((k) => [k, +(m.parts[k] - base.parts[k]).toFixed(3)]));
    const moved = ids.filter((id) => { const a = base.checks.find((c: any) => c.id === id).nums, b = m.checks.find((c: any) => c.id === id).nums, w = band.get(id)!; return a.some((x: number, j: number) => Math.abs(b[j] - x) > w[j] + 1e-9); });
    const flipped = ids.filter((id) => !edge.has(id) && base.checks.find((c: any) => c.id === id).pass !== m.checks.find((c: any) => c.id === id).pass);
    return { ...s, dPart, moved, flipped }; });
  // 부품 × 자기 지표: 그 부품의 값을 흔들었을 때 지표가 가장 크게 움직인 폭
  const st = structureOf(RUN_PARTS), owner = (metric: string) => PARTS.filter((p) => p.metrics.includes(metric)).map((p) => p.part);
  const table = PARTS.map((p) => ({ part: p.part, own: p.metrics, maxMove: Object.fromEntries(metricNames.map((k) => [k, Math.max(0, ...rows.filter((r) => r.part === p.part).map((r) => Math.abs(r.dPart[k])))])),
    movedChecks: [...new Set(rows.filter((r) => r.part === p.part).flatMap((r) => r.moved))], flippedChecks: [...new Set(rows.filter((r) => r.part === p.part).flatMap((r) => r.flipped))] }));
  const pairs = table.flatMap((t) => metricNames.filter((k) => !t.own.includes(k)).map((k) => ({ from: t.part, metric: k, owners: owner(k), move: t.maxMove[k] }))), movedPairs = pairs.filter((x) => x.move > 0.01);
  console.log(`흔들기 ${rows.length}개, 검사 ${ids.length}개 (문턱 위의 검사: ${[...edge].join(", ") || "없음"})`);
  console.log(`\n부품의 값을 한 칸 흔들었을 때 각 자기 지표가 가장 크게 움직인 폭 (자기 것은 [ ])`);
  console.log(`| 흔든 부품 | ${metricNames.join(" | ")} |\n|---|${metricNames.map(() => "---").join("|")}|`);
  for (const t of table) console.log(`| ${t.part} | ${metricNames.map((k) => (t.own.includes(k) ? `[${t.maxMove[k].toFixed(2)}]` : t.maxMove[k] > 0.01 ? `**${t.maxMove[k].toFixed(2)}**` : t.maxMove[k].toFixed(2))).join(" | ")} |`);
  console.log(`\n남의 지표를 움직인 (부품, 지표) 쌍: ${movedPairs.length} / ${pairs.length}. 구조의 표는 런 쪽의 모든 쌍이 움직일 수 있다고 한다 (전파 비용 ${st.propagationCost}).`);
  for (const x of movedPairs) console.log(`  ${x.from} → ${x.metric} (${x.owners.join(", ")}의 지표): ${x.move.toFixed(3)}`);
  console.log(`\n| 흔든 부품 | 흔들기 수 | 잡음을 넘어 움직인 검사 | 뒤집힌 검사 |\n|---|---|---|---|`);
  for (const t of table) console.log(`| ${t.part} | ${rows.filter((r) => r.part === t.part).length} | ${t.movedChecks.length}개: ${t.movedChecks.join(", ")} | ${t.flippedChecks.join(", ") || "없음"} |`);
  console.log(`\n값마다:`); for (const r of rows) console.log(`  ${r.param.padEnd(24)} ${String(r.from).padStart(5)} → ${String(r.to).padEnd(5)} 움직인 검사 ${String(r.moved.length).padStart(2)}  뒤집힘 ${r.flipped.join(",") || "-"}`);
  // 잡음의 바닥 (N11의 검수에서 나온 셈): 다섯 묶음 중 하나를 흔들기로, 다른 하나를 기준으로 삼고, 흔들기로 삼은 묶음을 뺀 넷의 범위를 폭으로 삼은 20쌍의 "움직인 수" 중 가장 큰 값.
  // 그보다 많이 움직인 흔들기를 "잡음 위"로 셉니다. 볼캐리어의 가속을 0으로 내리는 흔들기는 격자 밖이라 세지 않습니다.
  const chk = (m: any, id: string) => m.checks.find((c: any) => c.id === id);
  const nulls: number[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (i !== j) { const rest = noise.filter((_, k) => k !== i);
    nulls.push(ids.filter((id) => chk(noise[j], id).nums.some((x: number, q: number) => { const v = rest.map((m) => chk(m, id).nums[q]); return Math.abs(chk(noise[i], id).nums[q] - x) > Math.max(...v) - Math.min(...v) + 1e-9; })).length); }
  const nullMax = Math.max(...nulls), counted = rows.filter((r) => !(r.param === "carrierAccel" && r.to === 0));
  console.log(`\n시드만 바꾼 20쌍의 움직인 수: ${nulls.join(", ")} (가장 큰 값 ${nullMax}). 그보다 많이 움직인 흔들기 (잡음 위):`);
  const above = PARTS.map((p) => { const rs = counted.filter((r) => r.part === p.part); return { part: p.part, shakes: rs.length, above: rs.filter((r) => r.moved.length > nullMax).length, reached: rs.filter((r) => r.moved.length > 0).length }; });
  for (const a of above) console.log(`  ${a.part}: ${a.shakes}번 중 ${a.above}번 (하나라도 움직인 흔들기 ${a.reached}번)`);
  console.log(`  합계: ${counted.length}번 중 ${above.reduce((s, a) => s + a.above, 0)}번`);
  writeFileSync(`${DIR}/report.json`, JSON.stringify({ n_shakes: rows.length, checks: ids, edge: [...edge], noise_band: Object.fromEntries(band), null_moved: nulls, above_noise: above, parts: table, moved_pairs: movedPairs, n_pairs: pairs.length, rows }, null, 1) + "\n");
}
