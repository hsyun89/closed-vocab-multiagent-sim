// 패스 쪽 얽힘 지도 (연구 그래프의 N18): 패스 쪽 값 하나를 한 칸 흔들고, 패스 쪽 의도 시험 16개와 예제 12칸(공격 넷 × 수비 셋)을 다시 잰다.
// 엔진은 공통 인터페이스(engine.ts)로만 부른다. 흔들기는 기준과 같은 시드를 쓴다.
//   node src/entangle_pass.ts --dir=폴더 --job=k/n   k번째 몫의 흔들기를 재서 폴더에 쓴다 (0번 몫은 기준과 잡음도 잰다)
//   node src/entangle_pass.ts --dir=폴더 --report    폴더의 결과를 모아 표를 낸다
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ruleEngine, type Engine } from "./engine.ts";
import { simulatePassPlay } from "./passplay.ts";
import { loadLimits } from "./sim.ts";
import { loadPlay } from "./validate.ts";
import { testChecks } from "./checks.ts";
import { DEFAULT_MAN_RULE } from "./coverage.ts";
import { N39_ZONE_RULE } from "./zone.ts";
import { DEFAULT_BALL_RULE } from "./ballreact.ts";
import { N39_QB_RULE } from "./qb.ts";
import { DEFAULT_RUSH_RULE } from "./protection.ts";
import { DEFAULT_RULE as DEFAULT_TEMPO_RULE } from "./tempo.ts";
import { PASS_PARTS, structureOf } from "./structure.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const DIR = arg("dir") ?? "entangle_pass_out";
const root = new URL("../../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root));

/** 패스 쪽 규칙의 값 한 벌. */
export interface PassRules { tempo: typeof DEFAULT_TEMPO_RULE; man: typeof DEFAULT_MAN_RULE; zone: typeof N39_ZONE_RULE; ball: typeof DEFAULT_BALL_RULE; qb: typeof N39_QB_RULE; rush: typeof DEFAULT_RUSH_RULE }
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
export const baseRules = (): PassRules => clone({ tempo: DEFAULT_TEMPO_RULE, man: DEFAULT_MAN_RULE, zone: N39_ZONE_RULE, ball: DEFAULT_BALL_RULE, qb: N39_QB_RULE, rush: DEFAULT_RUSH_RULE });
export function passEngine(r: PassRules, name = "rules"): Engine {
  return { ...ruleEngine({ name, manRule: r.man, zoneRule: r.zone, ballRule: r.ball, qbRule: r.qb, rushRule: r.rush, inBounds: false }),
    passPlay: (offense, defense, ctx, seed) => simulatePassPlay(offense, defense, { ...ctx, duration: 6, rule: r.tempo, manRule: r.man, zoneRule: r.zone, ballRule: r.ball, qbRule: r.qb, rushRule: r.rush, inBounds: false, seed }) };
}

// 부품, 값의 자리(여럿이면 함께 움직인다), 흔드는 폭. 자리는 "규칙.이름.이름"
export const PASS_SHAKES: { part: string; params: [string, string[], number][] }[] = [
  { part: "루트 달리기", params: [["reactionDelay", ["tempo.reactionDelay"], 0.05], ["accelScale", ["tempo.accelScale"], 0.1], ["cornerTolerance", ["tempo.cornerTolerance"], 0.2],
    ...[0, 1, 2, 3, 4].map((i): [string, string[], number] => [`cruiseAtKnot[${i}]`, [`tempo.cruiseAtKnot.${i}`], 0.25]), ["controlledFactor", ["tempo.controlledFactor"], 0.05]] },
  { part: "QB 드롭", params: [["dropEffort.shotgun.accelScale", ["qb.dropEffort.shotgun.accelScale"], 0.1], ["dropEffort.shotgun.cruiseSpeed", ["qb.dropEffort.shotgun.cruiseSpeed"], 0.25],
    ["dropDepth.shotgun.5step", ["qb.dropDepth.shotgun.5step"], 0.5], ["dropDepth.shotgun.3step", ["qb.dropDepth.shotgun.3step"], 0.5]] },
  { part: "대인 커버", params: [["perceptionDelay", ["man.perceptionDelay"], 0.05], ["gain", ["man.gain"], 0.25], ["backpedalSpeed", ["man.backpedalSpeed"], 0.25], ["breakCushion", ["man.breakCushion"], 0.25], ["trailDepth", ["man.trailDepth"], 0.25], ["accelScale", ["man.accelScale"], 0.1]] },
  { part: "지역 커버", params: [["readDelay", ["zone.readDelay"], 0.1], ["perceptionDelay", ["zone.perceptionDelay"], 0.05], ["gain", ["zone.gain"], 0.25], ["dropSpeed", ["zone.dropSpeed"], 0.5], ["anchorToStart", ["zone.anchorToStart"], 0.25],
    ["matchRadius", ["zone.matchRadius"], 1], ["matchWeight", ["zone.matchWeight"], 0.1], ["deepWidth", ["zone.deepWidth"], 2], ["deepCushion", ["zone.deepCushion"], 0.5], ["deepWeight", ["zone.deepWeight"], 0.1]] },
  { part: "러시와 프로텍션", params: [["standoff", ["rush.standoff"], 0.1], ["contact", ["rush.contact"], 0.1], ["gain", ["rush.gain"], 1], ["rushAccel", ["rush.rushAccel"], 0.1],
    ["setSpeed.edge", ["rush.setSpeed.edge", "rush.setSpeed.other"], 0.25], ["setSpeed.interior", ["rush.setSpeed.interior"], 0.25], ["holdDistance.edge", ["rush.holdDistance.edge", "rush.holdDistance.other"], 0.25], ["holdDistance.interior", ["rush.holdDistance.interior"], 0.25],
    ["pushSpeed", ["rush.pushSpeed"], 0.1], ["doubleTeamFactor", ["rush.doubleTeamFactor"], 0.1], ["shedRate.edge", ["rush.shedRate.edge", "rush.shedRate.other"], 0.02], ["shedRate.interior", ["rush.shedRate.interior"], 0.02], ["sackRadius", ["rush.sackRadius"], 0.1]] },
  { part: "QB의 읽기", params: [["readDwell", ["qb.readDwell"], 0.1], ["releaseAfterBreak", ["qb.releaseAfterBreak"], 0.1], ["openSeparation", ["qb.openSeparation"], 0.25], ["pressureRelease", ["qb.pressureRelease"], 0.1]] },
  { part: "공에 대한 반응", params: [["reactionDelay", ["ball.reactionDelay"], 0.05], ["accelScale", ["ball.accelScale"], 0.1], ["gain", ["ball.gain"], 0.5], ["breakRange", ["ball.breakRange"], 2]] },
  { part: "패스의 결과", params: [["catchRadius", ["qb.catchRadius"], 0.25]] },
  // 기준을 고정한 뒤에 더한 것: 예제가 쓰는 드롭은 5step과 quick인데 처음 목록에 quick이 빠져 있었다. 앞의 흔들기의 번호가 바뀌지 않게 끝에 둔다
  { part: "QB 드롭", params: [["dropDepth.shotgun.quick", ["qb.dropDepth.shotgun.quick"], 0.5]] },
];
const get = (o: any, path: string) => path.split(".").reduce((x, k) => x[k], o);
const setIn = (o: any, path: string, x: number) => { const ks = path.split("."), last = ks.pop()!; ks.reduce((y, k) => y[k], o)[last] = x; };
export interface PassShake { part: string; param: string; paths: string[]; dir: 1 | -1; from: number; to: number }
export function passShakes(base: PassRules): PassShake[] {
  const out: PassShake[] = [];
  for (const p of PASS_SHAKES) for (const [name, paths, step] of p.params) for (const dir of [1, -1] as const) {
    const from = get(base, paths[0]) as number, to = +(from + dir * step).toFixed(3);
    if (to < 0) continue; // 0 아래로는 뜻이 없는 값들이다
    out.push({ part: p.part, param: `${p.part}: ${name}`, paths, dir, from, to });
  }
  return out;
}
export const applyShake = (base: PassRules, s: PassShake): PassRules => { const r = clone(base); for (const p of s.paths) setIn(r, p, s.to); return r; };

// ---- 재는 것 ----
const N_CELL = 400, SETUP = { ballX: 160 / 6, losY: 30 };
export interface PassCell { id: string; nums: number[] } // 던지는 시각 평균, 도착 때 거리 평균, 성공, 인터셉트, 압박, 색 (드롭백 대비 비율), 가장 많이 던진 타깃의 몫
export const CELL_NUMS = ["던지는 시각", "도착 때 거리", "성공", "인터셉트", "압박", "색", "첫 타깃의 몫"];
export function measurePass(rules: PassRules, seedBase = 7919) {
  const engine = passEngine(rules), ctx = { setup: SETUP, limits: loadLimits(file("params/l0_kinematics.json")) };
  const checks = testChecks(engine, seedBase, (id) => /^[PYD]/.test(id)).map((c) => ({ id: c.id, pass: c.pass, nums: c.nums, text: c.text }));
  const ex = (n: string) => loadPlay(file(`examples/${n}.json`));
  const offense = ["smash", "curl_flat", "slant_flat", "four_verticals"], defense = ["defense_cover2", "defense_cover3", "defense_man_free"];
  const cells: PassCell[] = [];
  for (const o of offense) for (const d of defense) {
    const O = ex(o), D = ex(d), t: Record<string, number> = {}; let press = 0, sack = 0, comp = 0, int = 0, thrown = 0, tt = 0, sep = 0;
    for (let k = 0; k < N_CELL; k++) {
      const r = engine.passPlay(O, D, ctx, seedBase + k);
      if (r.pressureTime !== undefined) press++;
      if (r.sack) sack++;
      if (r.pass) { thrown++; tt += r.pass.throwTime; sep += r.pass.separationAtArrival; t[r.pass.target] = (t[r.pass.target] ?? 0) + 1; if (r.pass.result === "complete") comp++; if (r.pass.result === "intercepted") int++; }
    }
    cells.push({ id: `${o} × ${d.replace("defense_", "")}`, nums: [thrown ? tt / thrown : 0, thrown ? sep / thrown : 0, comp / N_CELL, int / N_CELL, press / N_CELL, sack / N_CELL, Math.max(0, ...Object.values(t)) / N_CELL].map((x) => +x.toFixed(4)) });
  }
  return { checks, cells };
}

const isMain = process.argv[1]?.replace(/\\/g, "/").endsWith("src/entangle_pass.ts");
if (isMain && !process.argv.includes("--report")) {
  mkdirSync(DIR, { recursive: true });
  const [k, n] = (arg("job") ?? "0/1").split("/").map(Number), base = baseRules();
  const save = (name: string, m: ReturnType<typeof measurePass>, extra: object = {}) => writeFileSync(`${DIR}/${name}.json`, JSON.stringify({ ...extra, ...m }) + "\n");
  if (k === 0) {
    if (!existsSync(`${DIR}/base.json`)) save("base", measurePass(base));
    for (let r = 1; r <= 4; r++) if (!existsSync(`${DIR}/noise${r}.json`)) save(`noise${r}`, measurePass(base, 7919 + 10000 * r)); // 잡음: 시드 묶음만 바꿔 네 번 더
  }
  const all = passShakes(base);
  all.forEach((s, i) => {
    if (i % n !== k) return;
    const name = `shake_${String(i).padStart(3, "0")}`;
    if (existsSync(`${DIR}/${name}.json`)) return;
    save(name, measurePass(applyShake(base, s)), { shake: s });
    console.log(`${i + 1}/${all.length} ${s.param} ${s.from} -> ${s.to}`);
  });
}

if (isMain && process.argv.includes("--report")) {
  type M = { checks: { id: string; pass: boolean; nums: number[] }[]; cells: PassCell[]; shake?: PassShake };
  const read = (f: string): M => JSON.parse(readFileSync(`${DIR}/${f}`, "utf8"));
  const runs = [read("base.json"), ...[1, 2, 3, 4].map((r) => read(`noise${r}.json`))], base = runs[0];
  const items = (m: M) => [...m.checks.map((c) => ({ id: c.id, kind: "test" as const, nums: c.nums, pass: c.pass as boolean | undefined })), ...m.cells.map((c) => ({ id: c.id, kind: "cell" as const, nums: c.nums, pass: undefined as boolean | undefined }))];
  const ids = items(base).map((x) => x.id), kindOf = new Map(items(base).map((x) => [x.id, x.kind])), numsOf = (m: M, id: string) => items(m).find((x) => x.id === id)!.nums, passOf = (m: M, id: string) => items(m).find((x) => x.id === id)!.pass;
  const range = (ms: M[], id: string) => numsOf(ms[0], id).map((_, j) => Math.max(...ms.map((m) => numsOf(m, id)[j] ?? NaN)) - Math.min(...ms.map((m) => numsOf(m, id)[j] ?? NaN)));
  const differs = (a: number[], b: number[], w?: number[]) => a.length !== b.length || a.some((x, j) => Math.abs(b[j] - x) > (w ? w[j] : 0) + 1e-9);
  const band = new Map(ids.map((id) => [id, range(runs, id)])), edge = new Set(ids.filter((id) => kindOf.get(id) === "test" && new Set(runs.map((m) => passOf(m, id))).size > 1));
  // 잡음의 바닥: 다섯 묶음 중 하나를 흔들기로, 다른 하나를 기준으로, 흔들기로 삼은 것을 뺀 넷의 범위를 폭으로
  const nullMoved: number[] = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) if (i !== j) { const rest = runs.filter((_, q) => q !== i); nullMoved.push(ids.filter((id) => differs(numsOf(runs[j], id), numsOf(runs[i], id), range(rest, id))).length); }
  const nullMax = Math.max(...nullMoved);
  const files = readdirSync(DIR).filter((f) => f.startsWith("shake_")).sort();
  const rows = files.map((f) => { const m = read(f), s = m.shake!;
    const reached = ids.filter((id) => differs(numsOf(base, id), numsOf(m, id))), moved = ids.filter((id) => differs(numsOf(base, id), numsOf(m, id), band.get(id)));
    const flipped = ids.filter((id) => kindOf.get(id) === "test" && !edge.has(id) && passOf(base, id) !== passOf(m, id));
    return { ...s, reached, moved, flipped, aboveNoise: moved.length > nullMax }; });
  const tests = ids.filter((id) => kindOf.get(id) === "test"), cells = ids.filter((id) => kindOf.get(id) === "cell");
  const everReached = new Set(rows.flatMap((r) => r.reached)), dead = tests.filter((id) => !everReached.has(id));
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0; };
  const st = structureOf(PASS_PARTS);
  console.log(`흔들기 ${rows.length}개, 시험 ${tests.length}개와 칸 ${cells.length}개. 구조: 부품 ${PASS_PARTS.length}개, 전파 비용 ${st.propagationCost}, 가장 큰 순환 묶음 ${st.core.length}개`);
  console.log(`시드 묶음에서 통과가 갈린 시험: ${[...edge].join(", ") || "없음"}. 어느 흔들기에도 숫자가 달라지지 않은 시험: ${dead.join(", ") || "없음"}`);
  console.log(`잡음의 바닥: 시드만 바꾼 20쌍의 "움직인 수" ${Math.min(...nullMoved)}~${nullMax} (평균 ${(nullMoved.reduce((a, b) => a + b, 0) / nullMoved.length).toFixed(2)}). 이보다 많이 움직인 흔들기를 "잡음 위"로 센다`);
  console.log(`\n| 흔든 부품 | 흔들기 | 닿은 시험 (중앙값, ${tests.length}개 중) | 닿은 칸 (중앙값, ${cells.length}칸 중) | 잡음 위의 흔들기 | 시험을 뒤집은 흔들기 | 뒤집힌 시험 |\n|---|---|---|---|---|---|---|`);
  for (const part of [...new Set(PASS_SHAKES.map((p) => p.part))]) { const rs = rows.filter((r) => r.part === part); if (!rs.length) continue;
    console.log(`| ${part} | ${rs.length} | ${med(rs.map((r) => r.reached.filter((id) => kindOf.get(id) === "test").length))} | ${med(rs.map((r) => r.reached.filter((id) => kindOf.get(id) === "cell").length))} | ${rs.filter((r) => r.aboveNoise).length} | ${rs.filter((r) => r.flipped.length).length} | ${[...new Set(rs.flatMap((r) => r.flipped))].join(", ") || "없음"} |`); }
  console.log(`| 모두 | ${rows.length} | ${med(rows.map((r) => r.reached.filter((id) => kindOf.get(id) === "test").length))} | ${med(rows.map((r) => r.reached.filter((id) => kindOf.get(id) === "cell").length))} | ${rows.filter((r) => r.aboveNoise).length} | ${rows.filter((r) => r.flipped.length).length} | |`);
  // 예측 1: 대인 커버의 값은 대인 수비수가 없는 수비를 상대하는 시험(P1~P9)과 칸(cover2, cover3)에 닿지 않는다
  const zoneOnly = ids.filter((id) => /^P[1-9]$/.test(id) || / × cover[23]$/.test(id)), manRows = rows.filter((r) => r.part === "대인 커버"), zoneRows = rows.filter((r) => r.part === "지역 커버");
  const viol = manRows.flatMap((r) => r.reached.filter((id) => zoneOnly.includes(id)).map((id) => `${r.param}${r.dir > 0 ? "+" : "-"} → ${id}`));
  console.log(`\n대인 커버의 흔들기가 지역 수비만 상대하는 시험과 칸(${zoneOnly.length}개)에 닿은 쌍: ${viol.length}개${viol.length ? ` (${viol.slice(0, 10).join("; ")})` : ""}`);
  console.log(`지역 커버의 흔들기가 그 ${zoneOnly.length}개 중 닿은 수: ${zoneRows.map((r) => r.reached.filter((id) => zoneOnly.includes(id)).length).join(", ")}`);
  console.log(`\n값마다 (닿은 시험 / 닿은 칸 / 잡음을 넘은 것 / 뒤집힘):`);
  for (const r of rows) console.log(`  ${(r.param + (r.dir > 0 ? " +" : " -")).padEnd(46)} ${String(r.from).padStart(5)} → ${String(r.to).padEnd(6)} ${String(r.reached.filter((id) => kindOf.get(id) === "test").length).padStart(2)} / ${String(r.reached.filter((id) => kindOf.get(id) === "cell").length).padStart(2)} / ${String(r.moved.length).padStart(2)}${r.aboveNoise ? "*" : " "} / ${r.flipped.join(",") || "-"}`);
  writeFileSync(`${DIR}/report.json`, JSON.stringify({ n_shakes: rows.length, tests, cells, edge: [...edge], never_reached_tests: dead, null_moved: nullMoved, null_max: nullMax, noise_band: Object.fromEntries(band), rows }, null, 1) + "\n");
}
