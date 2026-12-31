// 후보 하나(런 규칙의 값 한 벌)를 같은 자로 잰다. 얽힘 지도(entangle.ts)와 핵심 실험이 함께 쓴다.
//   parts:   부품별 자기 지표 (나머지는 실제 궤적). 구현의 안쪽을 부르므로 규칙 후보에만 쓴다.
//   realism: 실제 스냅에서 22명을 모두 돌린 사실성 검사 S1~S9 (공통 인터페이스).
//   tests:   의도 시험과 사후 추가 시험 (공통 인터페이스). runOnly면 런 시험(R, X)만.
// 사용법: node src/measure.ts --name=이름 [--rule=파일] [--scheme=파일] [--no-scheme] [--shared] [--engage-assigned] [--split=game] [--set=held|fit] [--seeds=4] [--seed-base=7919] [--what=parts,realism,tests] [--carrier=배운 볼캐리어 모델] [--out=파일]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { ruleEngine } from "./engine.ts";
import { laneArg } from "./lane.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, NO_EDGE, type CarrierPolicy, type RunRule, type SchemeRule } from "./run.ts";
import { spreadArg } from "./handoff.ts";
import { policyOf } from "./carrier_learn.ts";
import { root } from "./realroutes.ts";
import { loadRunPlays, lossBlk, lossCar, lossDef, lossDefLate, olError, ownContact, ownShedRate, rolesOf, simBlockers, wideZoneFlow, type LabPlay, type Split } from "./run_lab.ts";
import { realismChecks, runRealism, testChecks, type Check } from "./checks.ts";

export interface Candidate { name: string; runRule: RunRule; schemeRule: SchemeRule; schemeBlocking: boolean; carrierPolicy?: CarrierPolicy; carrier?: string } // carrier: 볼캐리어 모델의 파일 이름 (결과 파일에 남기려고. 함수인 carrierPolicy는 JSON에 남지 않는다)
export interface MeasureOptions { what: string[]; plays?: LabPlay[]; wide?: number; seeds?: number[]; seedBase?: number; runOnly?: boolean; every?: number }
export interface Measured { name: string; parts?: Record<string, number>; checks: Check[]; realism?: unknown }
const r3 = (x: number) => +x.toFixed(3);

/** 부품별 자기 지표 (야드). 값이 작을수록 실제에 가깝다. */
export function partMetrics(c: Candidate, plays: LabPlay[], wide: number): Record<string, number> {
  const R = c.runRule, five = plays.filter((p) => p.lab.scheme);
  return { def_front: r3(lossDef(R, plays, "front")), def_lb: r3(lossDef(R, plays, "lb")), def_back: r3(lossDef(R, plays, "back")), def_after_crossing: r3(lossDefLate(R, plays)),
    blockers_nearest: r3(lossBlk(R, plays)), line: r3(olError(five, (pl) => simBlockers(pl, R, c.schemeRule, rolesOf(pl, { scheme: c.schemeBlocking, wide })))), carrier: r3(lossCar(R, plays, c.carrierPolicy)),
    // 접촉과 태클, 블록 벗기는 위치 오차가 아니라 실제 궤적에서 바로 낸 추정값이 자기 관측량이다. 붙었다고 보는 거리(contact)가 바뀌면 이 값들이 움직인다
    tackle_rate_estimate: ownContact(plays, R.contact).tackleRate, contact_drag_estimate: ownContact(plays, R.contact).contactDrag, shed_rate_estimate: ownShedRate(plays, R.contact) };
}
export function measure(c: Candidate, opt: MeasureOptions): Measured {
  const engine = ruleEngine({ name: c.name, runRule: c.runRule, schemeRule: c.schemeRule, schemeBlocking: c.schemeBlocking, carrierPolicy: c.carrierPolicy, handoffSpread: spreadArg() }), out: Measured = { name: c.name, checks: [] };
  const plays = opt.every && opt.plays ? opt.plays.filter((_, i) => i % opt.every! === 0) : opt.plays;
  if (opt.what.includes("parts") && plays) out.parts = partMetrics(c, plays, opt.wide ?? 0);
  if (opt.what.includes("realism") && plays) { const m = runRealism(engine, plays, { wide: opt.wide ?? 0, seeds: opt.seeds ?? [1, 2, 3, 4] }); out.realism = m; out.checks.push(...realismChecks(m)); }
  if (opt.what.includes("tests")) out.checks.push(...testChecks(engine, opt.seedBase ?? 7919, opt.runOnly ? (id) => /^[RX]/.test(id) : undefined));
  return out;
}
export const loadRule = (file?: string): RunRule => ({ ...DEFAULT_RUN_RULE, ...(file ? JSON.parse(readFileSync(file, "utf8")).rule : {}), ...(process.argv.includes("--no-edge") ? NO_EDGE : {}), ...laneArg() });
export const loadScheme = (file?: string): { rule: SchemeRule; wide?: number } => { if (!file) return { rule: DEFAULT_SCHEME_RULE }; const j = JSON.parse(readFileSync(file, "utf8")); return { rule: { ...DEFAULT_SCHEME_RULE, ...j.rule }, wide: j.wide_zone_flow_at_1s }; };

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/measure.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const split = (arg("split") ?? "alternate") as Split, all = loadRunPlays(split), fit = all.filter((p) => !p.heldOut), set = arg("set") === "fit" ? fit : all.filter((p) => p.heldOut);
  const sch = loadScheme(arg("scheme")), saved = new URL("params/run_scheme.json", root);
  const wide = split === "alternate" && !arg("scheme") && existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")).wide_zone_flow_at_1s : wideZoneFlow(fit);
  const c: Candidate = { name: arg("name") ?? "candidate", runRule: { ...loadRule(arg("rule")), ...(process.argv.includes("--engage-assigned") ? { engageAssignedOnly: true } : {}) }, schemeRule: { ...sch.rule, shared: process.argv.includes("--shared") || undefined }, schemeBlocking: !process.argv.includes("--no-scheme"),
    carrier: arg("carrier") };
  if (arg("carrier")) { // 배운 볼캐리어: 경기 단위 나눔에서만 배웠으므로 다른 나눔으로 재면 검증용 절반에 배운 플레이가 섞인다
    if (split !== "game") throw new Error("--carrier는 --split=game과 함께만 쓴다 (배운 모델은 경기 단위 나눔의 맞추는 절반에서 배웠다)");
    const m = (await import("./carrier_fit.ts")).loadCarrierModel(arg("carrier")!);
    if (m.contact !== undefined && m.contact !== c.runRule.contact) throw new Error(`배울 때의 contact(${m.contact})와 잴 때의 contact(${c.runRule.contact})가 다름`);
    c.carrierPolicy = policyOf(m, c.runRule);
  }
  const n = +(arg("seeds") ?? 4), m = measure(c, { what: (arg("what") ?? "parts,realism,tests").split(","), plays: set, wide, seeds: Array.from({ length: n }, (_, i) => i + 1 + +(arg("seed-offset") ?? 0)), seedBase: +(arg("seed-base") ?? 7919), runOnly: process.argv.includes("--run-only") });
  if (m.parts) console.log(`${c.name}  parts: ${JSON.stringify(m.parts)}`);
  for (const k of m.checks) console.log(`${k.pass ? "PASS" : "FAIL"}  ${k.id.padEnd(4)} ${k.text}`);
  console.log(`${c.name}: ${["realism", "intent", "post_hoc"].map((g) => `${g} ${m.checks.filter((k) => k.group === g && k.pass).length}/${m.checks.filter((k) => k.group === g).length}`).join("  ")}`);
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ candidate: c, split, set: arg("set") ?? "held", n_plays: set.length, ...m }, null, 1) + "\n");
}
