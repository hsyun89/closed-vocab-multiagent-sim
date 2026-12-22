// 런 플레이 규칙을 실제 핸드오프 런에 맞추고 검증한다. 플레이의 절반으로 맞추고 나머지로 잰다. 지표와 데이터는 run_lab.ts에 있다.
//  1) 수비수: 실제 볼캐리어와 실제 블로커를 두고 수비수만 시뮬레이션 (스냅부터 첫 접촉까지)
//  2) 블로커: 실제 수비수와 실제 볼캐리어를 두고 블로커만 시뮬레이션
//  3) 볼캐리어: 실제 수비수와 실제 블로커를 두고, 핸드오프부터 첫 접촉까지 진로 선택만 시뮬레이션
//  4) 전체: 스냅 때의 실제 위치에서 시작해 22명을 모두 시뮬레이션하고 얻은 야드의 분포를 비교
// 4)에서 블로커는 플레이의 스킴(analysis/run_schemes.py가 읽은 값)대로 막는다. --no-scheme이면 모두 가장 가까운 수비수를 막는다.
//  own) 접촉, 태클, 블록 벗기, 넘은 뒤의 추격을 전체 시뮬레이션 없이 각자의 관측량에서 낸다 (run_lab.ts의 ownContact, ownShedRate, lossDefLate).
//       --stages=def,blk,car,own 이면 어느 값도 최종 야드에 맞추지 않는다. 기본 단계에는 들어 있지 않다.
//  --anchor=λ: full 단계에서, 시작 값에서 벗어난 만큼(격자 폭 대비의 제곱)에 λ를 곱해 손실에 더한다 (따로 맞춘 값 근처에 묶어 두고 함께 맞추기).
//  ownsim) 접촉, 태클, 블록 벗기의 네 값을 닫힌 고리로: 엔진이 만든 플레이에 own의 추정기를 돌린 값이 자료의 값과 같아지게 (own의 추정기는 치우쳐 있다. research_graph.md N12).
// 사용법: node src/run_fit.ts [--eval] [--no-scheme] [--stages=def,blk,car,own,ownsim,full] [--reps=N] [--split=game] [--rule=파일] [--scheme=파일] [--out=파일]
//   --split=game: 경기 단위로 절반을 나눈다 (기본은 플레이를 번갈아 나누는 옛 방식).
//   --rule=파일: 시작 값을 params/run_play.json 대신 그 파일에서 읽는다. --out=파일: 결과를 그 파일에 쓴다 (기본은 params/run_play.json).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, NO_EDGE, type DefClass, type RunRule, type SchemeRule } from "./run.ts";
import { root } from "./realroutes.ts";
import { fullMetrics, loadRunPlays, lossBlk, lossCar, lossDef, lossDefLate, lossFull, lossOwnSim, ownContact, ownShedRate, ownStats, rolesOf, ruleRunFromSnap, stillError, straightCarrierError, wideZoneFlow, type LabPlay, type Split } from "./run_lab.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const SPLIT = (arg("split") ?? "alternate") as Split;
const SCHEME_FILE = arg("scheme") ? new URL(arg("scheme")!, `file://${process.cwd()}/`) : new URL("params/run_scheme.json", root); // --scheme=파일: 스킴 규칙을 읽을 곳
const plays = loadRunPlays(SPLIT);
const USE_SCHEME = !process.argv.includes("--no-scheme") && existsSync(SCHEME_FILE) && plays.some((p) => p.lab.scheme);
const schemeSaved = USE_SCHEME ? JSON.parse(readFileSync(SCHEME_FILE, "utf8")) as { rule: SchemeRule; wide_zone_flow_at_1s: number } : undefined;
const schemeRule: SchemeRule = { ...DEFAULT_SCHEME_RULE, ...schemeSaved?.rule };
type Play = LabPlay;
const fitSet = plays.filter((p) => !p.heldOut), test = plays.filter((p) => p.heldOut);
// 옛 나눔에서는 저장된 기준을 쓰고(기록된 숫자와 같게), 경기 단위 나눔에서는 그 맞추는 절반에서 다시 낸다
const WIDE = SPLIT === "alternate" ? schemeSaved?.wide_zone_flow_at_1s ?? 0 : wideZoneFlow(fitSet);
const roles = (pl: Play) => rolesOf(pl, { scheme: USE_SCHEME, wide: WIDE });
const full = (rule: RunRule) => ruleRunFromSnap(rule, roles, schemeRule);

const SAVED = arg("rule") ? new URL(arg("rule")!, `file://${process.cwd()}/`) : new URL("params/run_play.json", root);
let rule: RunRule = { ...DEFAULT_RUN_RULE, ...(existsSync(SAVED) ? JSON.parse(readFileSync(SAVED, "utf8")).rule : {}), ...(process.argv.includes("--no-edge") ? NO_EDGE : {}) };
{ const c = arg("carry"); if (c) rule = { ...rule, blockCarry: +c }; } // 비교용: 붙은 수비수가 밀리는 정도를 바꿔 본다
const STAGES = (arg("stages") ?? "def,blk,car,full").split(",");
const REPS = +(arg("reps") ?? 0); // --reps=N: full, ownsim 단계에서 플레이마다 돌리는 시드의 수 (기본은 full 1, ownsim 2)
const grid = (lo: number, hi: number, step: number) => { const o: number[] = []; for (let x = lo; x <= hi + 1e-9; x += step) o.push(+x.toFixed(3)); return o; };
type Num = { [K in keyof RunRule]: RunRule[K] extends number ? K : never }[keyof RunRule];
function descend(name: string, loss: (r: RunRule, s: Play[]) => number, grids: Partial<Record<Num, number[]>>, every: number, sweeps = 2) {
  const quick = fitSet.filter((_, i) => i % every === 0);
  let best = loss(rule, quick);
  for (let s = 0; s < sweeps; s++) for (const k of Object.keys(grids) as Num[]) for (const x of grids[k]!) { const c = { ...rule, [k]: x }; const l = loss(c, quick); if (l < best - 1e-6) { best = l; rule = c; } }
  console.log(`${name}: ${best.toFixed(3)}  ${JSON.stringify(Object.fromEntries(Object.keys(grids).map((k) => [k, rule[k as Num]])))}`);
}
function descendClass(c: DefClass, every: number) {
  const quick = fitSet.filter((_, i) => i % every === 0), grids = { readDelay: grid(0, 1.6, 0.1), leadGain: grid(0, 1.6, 0.2), pursuitSpeed: grid(0.3, 1, 0.1) } as const;
  let best = lossDef(rule, quick, c);
  for (let s = 0; s < 2; s++) for (const k of Object.keys(grids) as (keyof typeof grids)[]) for (const x of grids[k]) { const r = { ...rule, [k]: { ...rule[k], [c]: x } }; const l = lossDef(r, quick, c); if (l < best - 1e-6) { best = l; rule = r; } }
  console.log(`defenders, ${c}: ${best.toFixed(3)} yd  readDelay ${rule.readDelay[c]} leadGain ${rule.leadGain[c]} pursuitSpeed ${rule.pursuitSpeed[c]}`);
}
// 가설 시험: 붙은 수비수가 블로커에게 밀려 같이 움직이는가 (--carry-scan). 맞추는 절반에서 수비수만 시뮬레이션한 오차
if (process.argv.includes("--carry-scan")) { for (const c of [0, 0.25, 0.5, 0.75, 1]) { const r = { ...rule, blockCarry: c }; console.log(`blockCarry ${c}: fit-half error front ${lossDef(r, fitSet, "front").toFixed(3)}  lb ${lossDef(r, fitSet, "lb").toFixed(3)}  back ${lossDef(r, fitSet, "back").toFixed(3)}  all ${lossDef(r, fitSet).toFixed(3)}`);  } process.exit(0); }
if (!process.argv.includes("--eval")) {
  if (STAGES.includes("def")) for (let s = 0; s < 2; s++) { descend("defenders (yd)", (r, set) => lossDef(r, set), { contact: grid(0.9, 1.7, 0.2), engagedSpeed: grid(0.5, 5, 0.5) }, 8, 1); for (const c of ["front", "lb", "back"] as const) descendClass(c, 8); }
  if (STAGES.includes("blk")) descend("blockers (yd)", lossBlk, { standoff: grid(0.4, 1.4, 0.2), blockGain: grid(1, 6, 1) }, 8);
  if (STAGES.includes("car")) descend("carrier (yd)", lossCar, { look: grid(1, 6, 1), sigma: grid(0.5, 4, 0.5), wThreat: grid(0, 4, 0.5), wInertia: grid(0, 6, 0.5), wBlocked: grid(0, 1, 0.2), carrierAccel: grid(0.2, 1.2, 0.2), carrierSpeed: grid(0.4, 1, 0.1) }, 4);
  // carrule: 볼캐리어의 방향 규칙의 다섯 값만 (속도와 가속은 그대로 둔다). N15에서 규칙(K1)을 배운 후보와 같은 절반에서 맞추려고 쓴다
  if (STAGES.includes("carrule")) descend("carrier direction rule (yd)", lossCar, { look: grid(1, 6, 1), sigma: grid(0.5, 4, 0.5), wThreat: grid(0, 4, 0.5), wInertia: grid(0, 6, 0.5), wBlocked: grid(0, 1, 0.2) }, 4);
  if (STAGES.includes("own")) {
    const c = ownContact(fitSet, rule.contact); rule = { ...rule, tackleRadius: c.tackleRadius, tackleRate: c.tackleRate, contactDrag: c.contactDrag, shedRate: ownShedRate(fitSet, rule.contact) };
    console.log(`own observables: tackleRadius ${rule.tackleRadius} (distance to the nearest defender at the real first contact, p10/25/50/75/90 ${JSON.stringify(c.first_contact_distance_quantiles)})  tackleRate ${rule.tackleRate}  contactDrag ${rule.contactDrag}  shedRate ${rule.shedRate}`);
    descend("defenders after the carrier crosses the line (yd)", lossDefLate, { chaseSpeed: grid(0.4, 1, 0.1) }, 4, 1);
  }
  // ownsim (N12b의 A′): 접촉, 태클, 블록 벗기의 네 값을, 엔진이 만든 플레이에 같은 추정기를 돌린 값이 자료의 값과 같아지도록 고른다. 최종 야드는 보지 않는다.
  if (STAGES.includes("ownsim")) {
    const target = ownStats(fitSet, rule.contact), contact = rule.contact;
    console.log(`own statistics on the data (contact ${contact}): ${JSON.stringify(target)}`);
    descend("own statistics, closed loop (sum of squared relative differences)", (r, set) => lossOwnSim(full(r), set, target, contact, REPS || 2).loss, { tackleRadius: grid(0.6, 1.6, 0.1), tackleRate: [0.3, 0.5, 0.7, 1, 1.5, 2, 3], contactDrag: grid(0.2, 1, 0.1), shedRate: [0.03, 0.06, 0.1, 0.15, 0.2, 0.3, 0.45] }, 1, 2);
    console.log(`own statistics of the fitted engine: ${JSON.stringify(lossOwnSim(full(rule), fitSet, target, contact, REPS || 2).stats)}`);
  }
  const ANCHOR = +(arg("anchor") ?? 0), start: RunRule = arg("anchor-rule") ? { ...DEFAULT_RUN_RULE, ...JSON.parse(readFileSync(new URL(arg("anchor-rule")!, `file://${process.cwd()}/`), "utf8")).rule } : rule, // --anchor-rule=파일: 묶어 둘 중심 (없으면 시작 값)
   SPAN: Partial<Record<Num, number>> = { chaseSpeed: 0.5, shedRate: 0.3, tackleRate: 2.7, contactDrag: 0.8, carrierSpeed: 0.6, tackleRadius: 0.4, engagedSpeed: 2 };
  const anchor = (r: RunRule) => ANCHOR * (Object.keys(SPAN) as Num[]).reduce((s, k) => s + (((r[k] as number) - (start[k] as number)) / SPAN[k]!) ** 2, 0);
  if (STAGES.includes("full")) descend(`full play (gain, contact depth, contact time, duration)${ANCHOR ? `, anchored with weight ${ANCHOR}` : ""}`, (r, set) => lossFull(full(r), set, REPS || 1) + anchor(r), { chaseSpeed: grid(0.5, 1, 0.1), shedRate: [0, 0.03, 0.06, 0.1, 0.15, 0.2, 0.3], tackleRate: [0.3, 0.5, 0.7, 1, 1.5, 2, 3], contactDrag: grid(0.2, 1, 0.2), carrierSpeed: grid(0.4, 1, 0.1), tackleRadius: grid(1, 1.4, 0.2), engagedSpeed: grid(0, 2, 0.5) }, 2, 3);
}

console.log(`\nheld-out: ${test.length} runs${SPLIT === "game" ? " (split by game)" : ""}. blockers in the full play: ${USE_SCHEME ? "scheme rules" : "nearest-defender rule"}`);
const base = (name: string, a: number, b: number, c: number) => console.log(`${name.padEnd(34)} ${a.toFixed(2)} yd (standing still ${b.toFixed(2)}${c ? `, ${c.toFixed(2)} other baseline` : ""})`);
const eDef = lossDef(rule, test), eBlk = lossBlk(rule, test), eCar = lossCar(rule, test);
const straight = straightCarrierError(test);
base("defenders, position error", eDef, stillError(test, (pl) => pl.def), 0);
for (const c of ["front", "lb", "back"] as const) base(`   ${c}`, lossDef(rule, test, c), stillError(test, (pl) => pl.def.filter((d) => d.cls === c)), 0);
base("blockers, position error", eBlk, stillError(test, (pl) => pl.off), 0);
console.log(`${"carrier after the handoff".padEnd(34)} ${eCar.toFixed(2)} yd (keeps the handoff velocity ${straight.toFixed(2)})`);
const fullRes = fullMetrics(full(rule), test);
console.log("full play from the real snap positions (p10/25/50/75/90):");
for (const [k, o] of Object.entries(fullRes)) console.log(`   ${k.padEnd(22)} ${typeof o === "number" ? o : "real" in o ? `real ${JSON.stringify(o.real)}   sim ${JSON.stringify(o.sim)}` : JSON.stringify(o)}`);
if (!process.argv.includes("--eval")) {
  const OUT = arg("out") ? new URL(arg("out")!, `file://${process.cwd()}/`) : new URL("params/run_play.json", root);
  writeFileSync(OUT, JSON.stringify({ note: `런 플레이 규칙. sim/src/run_fit.ts가 2017 시즌 핸드오프 런의 절반에 맞추고 나머지 절반으로 잰 값이다. 단위는 초, 야드, yd/s.${SPLIT === "game" ? " 절반은 경기 단위로 나눴다." : ""}`,
    rule, n_fit: fitSet.length, n_held_out: test.length,
    held_out: { defenders_position_error: +eDef.toFixed(3), blockers_position_error: +eBlk.toFixed(3), carrier_position_error: +eCar.toFixed(3), carrier_keeps_handoff_velocity: +straight.toFixed(3), full_play: fullRes } }, null, 1) + "\n");
  console.log(`wrote ${OUT.pathname}`);
}
