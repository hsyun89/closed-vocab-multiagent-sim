// 통과한 검증을 한 번에 다시 돌려 기록된 숫자(params/regress.json)와 비교한다.
//   node src/regress.ts            다시 재고, 기록과 다른 곳을 모두 적는다. 다른 곳이 있으면 종료 코드 1.
//   node src/regress.ts --update   지금 잰 값을 기록으로 쓴다 (이미 통과한 검증을 깨는 변경은 숫자를 문서에 고친 뒤에만).
//   --only=tests,parts,realism,pass  일부만.  --split=game  경기 단위 절반으로 (기록 파일에 적힌 나눔과 다르면 비교하지 않는다).
// 재는 것: (1) 의도 시험 27개와 사후 추가 시험, (2) 런 쪽 부품별 지표, (3) 런 쪽 사실성(실제 스냅에서 22명을 모두), (4) 패스 쪽 부품의 검증 스크립트.
// (2)~(4)는 data/derived/의 파일이 있어야 한다. 없으면 건너뛰고 무엇이 없는지 적는다 (기록의 그 부분은 그대로 둔다).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_ENGINE, ruleEngine } from "./engine.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides } from "./run.ts";
import { spreadArg } from "./handoff.ts";
import { localPath, root } from "./realroutes.ts";
import { hasRunData, loadRunPlays, lossBlk, lossCar, lossDef, olError, rolesOf, SEEDS12, simBlockers, stillError, straightCarrierError, wideZoneFlow, type Split } from "./run_lab.ts";
import { realismChecks, runRealism, testChecks } from "./checks.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const ONLY = (arg("only") ?? "tests,parts,realism,pass").split(","), UPDATE = process.argv.includes("--update");
// run.ts의 ruleOverrides의 인자(--edge-contain 등)를 주면 그 규칙의 엔진으로 잰다 (N24, 후보를 견주는 데만). 기록은 쓰지 않는다
const OVER = ruleOverrides(), SPREAD = spreadArg(), ENGINE = Object.keys(OVER).length || SPREAD ? ruleEngine({ runRule: { ...DEFAULT_RUN_RULE, ...OVER }, handoffSpread: SPREAD }) : DEFAULT_ENGINE, RULE = { ...DEFAULT_RUN_RULE, ...OVER };
if (UPDATE && (Object.keys(OVER).length || SPREAD)) throw new Error("규칙의 진단용 값을 준 채로는 기록을 쓰지 않는다");
const FILE = new URL("params/regress.json", root);
const old: Record<string, any> = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
const SPLIT = (arg("split") ?? old.split ?? "alternate") as Split;
const now: Record<string, any> = { note: "회귀 검사의 기록 (sim/src/regress.ts). 엔진은 결정적이므로 같은 코드와 같은 값이면 모든 숫자가 그대로 나와야 한다.", split: SPLIT };
const skipped: string[] = [];
const r3 = (x: number) => +x.toFixed(3);

if (ONLY.includes("tests")) {
  const c = testChecks(ENGINE);
  now.tests = Object.fromEntries(c.map((t) => [t.id, { pass: t.pass, measured: t.text }]));
  now.tests_passed = { intent: `${c.filter((t) => t.group === "intent" && t.pass).length} / ${c.filter((t) => t.group === "intent").length}`, post_hoc: `${c.filter((t) => t.group === "post_hoc" && t.pass).length} / ${c.filter((t) => t.group === "post_hoc").length}` };
}
if (ONLY.includes("parts") || ONLY.includes("realism")) {
  if (!hasRunData()) skipped.push("런 쪽 부품별 지표와 사실성: data/derived/run_samples.json이 없음 (analysis/run_plays.py와 run_schemes.py가 만든다)");
  else {
    const plays = loadRunPlays(SPLIT), fit = plays.filter((p) => !p.heldOut), test = plays.filter((p) => p.heldOut);
    const saved = JSON.parse(readFileSync(new URL("params/run_scheme.json", root), "utf8")), wide = SPLIT === "alternate" ? saved.wide_zone_flow_at_1s : wideZoneFlow(fit);
    if (ONLY.includes("parts")) {
      const R = RULE, five = test.filter((p) => p.lab.scheme);
      now.parts = { n_held_out: test.length,
        defenders: { rule: r3(lossDef(R, test)), standing_still: r3(stillError(test, (pl) => pl.def)), front: r3(lossDef(R, test, "front")), lb: r3(lossDef(R, test, "lb")), back: r3(lossDef(R, test, "back")) },
        blockers_nearest_defender: { rule: r3(lossBlk(R, test)), standing_still: r3(stillError(test, (pl) => pl.off)) },
        line_by_scheme: { n: five.length, rule: r3(olError(five, (pl) => simBlockers(pl, R, DEFAULT_SCHEME_RULE, rolesOf(pl, { scheme: true, wide })))), nearest_defender: r3(olError(five, (pl) => simBlockers(pl, R, DEFAULT_SCHEME_RULE, rolesOf(pl, { scheme: false, wide })))) },
        carrier: { rule: r3(lossCar(R, test)), keeps_handoff_velocity: r3(straightCarrierError(test)) } };
    }
    if (ONLY.includes("realism")) {
      const m = runRealism(ENGINE, test, { wide, seeds: SEEDS12 });
      now.realism = { n_held_out: test.length, checks: Object.fromEntries(realismChecks(m).map((c) => [c.id, { pass: c.pass, measured: c.text }])), full_play: m.full, trajectories: m.trajectories };
    }
  }
}
if (ONLY.includes("pass")) {
  // 패스 쪽 부품의 검증: 맞추는 스크립트를 --eval로 돌린 출력을 그대로 기록한다. 자료는 Kaggle에서 받은 시즌으로 만든 것이라 없는 곳에서는 건너뛴다.
  const SCRIPTS: [string, string][] = [["coverage_fit", "man_pairs.json"], ["zone_fit", "zone_samples.json"], ["rush_fit", "rush_samples.json"], ["ballreact_fit", "ball_reaction_samples.json"]];
  now.pass_side = {};
  for (const [name, data] of SCRIPTS) {
    if (!existsSync(localPath(`data/derived/${data}`))) { skipped.push(`${name}.ts --eval: data/derived/${data}가 없음`); if (old.pass_side?.[name]) now.pass_side[name] = old.pass_side[name]; continue; }
    now.pass_side[name] = execFileSync(process.execPath, [fileURLToPath(new URL(`sim/src/${name}.ts`, root)), "--eval"], { encoding: "utf8", cwd: fileURLToPath(new URL("sim/", root)) }).trim().split(/\r?\n/);
  }
}

// ---- 비교 ----
const diffs: string[] = [];
function walk(path: string, a: any, b: any) {
  if (a === undefined) { diffs.push(`${path}: (기록 없음) → ${JSON.stringify(b)}`); return; }
  if (typeof b === "object" && b !== null && typeof a === "object" && a !== null && !Array.isArray(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (b[k] !== undefined) walk(`${path}.${k}`, a[k], b[k]); return; }
  if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${path}: ${JSON.stringify(a)} → ${JSON.stringify(b)}`);
}
const comparable = old.split === undefined || old.split === SPLIT;
if (comparable) for (const k of Object.keys(now)) if (k !== "note" && k !== "split") walk(k, old[k], now[k]);
for (const s of skipped) console.log(`건너뜀  ${s}`);
if (!comparable) console.log(`기록은 ${old.split} 나눔이고 지금은 ${SPLIT} 나눔이라 비교하지 않음`);
else if (!diffs.length) console.log("기록과 같음" + (skipped.length ? " (건너뛴 것 제외)" : ""));
else { console.log(`기록과 다른 곳 ${diffs.length}개:`); for (const d of diffs) console.log(`  ${d}`); }
if (now.tests_passed) console.log(`의도 시험 ${now.tests_passed.intent}, 사후 추가 시험 ${now.tests_passed.post_hoc}`);
if (now.realism) console.log(`사실성 ${Object.values(now.realism.checks as Record<string, { pass: boolean }>).filter((c) => c.pass).length} / ${Object.keys(now.realism.checks).length}`);
if (UPDATE) { writeFileSync(FILE, JSON.stringify({ ...old, ...now }, null, 1) + "\n"); console.log(`기록을 고침: ${fileURLToPath(FILE)}`); }
else if (comparable && diffs.length) process.exitCode = 1;
