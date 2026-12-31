// 손으로 그린 칸에서 야드가 줄어드는 까닭의 진단 (연구 그래프의 N20).
// 같은 엔진이 실제 스냅과 실제에서 읽은 임무를 넣으면 평균 3.9야드, 손으로 그린 칸에서는 1.3야드를 낸다 (N19).
// 실제 런의 입력에서 출발해, 입력의 조각을 하나씩 "칸이 만드는 방식"으로 바꿔 끼우며 야드가 어디서 줄어드는지 잰다.
//   carrier: 핸드오프까지의 볼캐리어. real은 실제로 간 길, script는 칸의 방식(제자리에서 출발해 겨냥점으로 1.3초. runplay.ts의 runInputOf와 같은 식)
//   roles:   블로커의 역할. label은 실제 궤적에서 읽은 표시(run_lab.ts의 rolesOf), concept은 칸의 방식(런의 종류가 라인과 붙은 타이트엔드에게 주는 역할. runplay.ts의 blockRoles와 같은 규칙)
//   defense: 수비의 자리. real은 실제 스냅, rule은 다시 짠 묶음(bundle.ts)에서 인원이 같은 수비를 그 공격 대형에 맞춰 세운 것
//   offense: 공격의 자리. real은 실제 스냅, template은 칸의 대형 셋 중 맞는 것 (맞는 대형이 있는 런만)
// 런의 종류는 표시에서 고른다: 좁은 존 → Inside Zone, 넓은 존 → Outside Zone, 갭 → Power, 그 밖 → Base. 방향은 표시의 방향(없으면 핸드오프까지 볼캐리어가 간 쪽).
// 수비는 인원으로 고른다: 4-2와 2-4 → E1(깊은 세이프티가 둘이면 E2), 4-3 → E3(박스가 8 이상이면 E4), 3-4 → E5, 3-3 → E7. 그 밖의 인원은 뺀다. 검증용 수비(E10~E12)는 쓰지 않는다.
// 사용법: node src/gap.ts [--seeds=4] [--carrier] [--v2] [--fit-half] [--out=파일] [--cells=칸의 표의 결과 파일] [--cells-v2=고친 스크립트의 칸의 표]
//   --v2: 고친 스크립트(handoff.ts, N21)로 바꿔 끼운 것(An, L3n, L4n)도 함께 잰다. --fit-half: 검증용 절반 대신 맞추는 쪽 절반의 런으로 잰다
//   --carrier: 결과를 본 뒤에 더한 진단도 함께 잰다. 볼캐리어의 조각을 길과 빠르기로 나눈 것(A1, A2)과 스크립트의 가속을 실제 속도에 맞춘 것(A3, L3f, L4f)   (data/derived/run_samples.json이 있어야 한다)
import { readFileSync, writeFileSync } from "node:fs";
import type { Play, Vec } from "./types.ts";
import { clsOf, GROUP, groupOf, limOf, lineOf, loadRunPlays, rolesOf, wideZoneFlow, type LabPlay } from "./run_lab.ts";
import { laneArg } from "./lane.ts";
import { DEFAULT_RUN_RULE, NO_EDGE, simulateRun, type BlockRole, type RunInput, type RunRule } from "./run.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { HANDOFF_ACCEL, legacyHandoffScript } from "./runplay.ts";
import { handoffScript, handoffScriptN21, type SpreadKind } from "./handoff.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, formationPlayers, type DefenseSpec, type FormationName, type RunConcept } from "./bundle.ts";
import { resolveAlignments } from "./field.ts";
import { matchupOf } from "./matchup.ts";

export interface Spot { pos: string; p: Vec } // 공 기준 좌표 (x 오른쪽 +, y 공격 방향 +)
export interface Scene { off: Spot[]; carrier: Vec; ballX: number; shotgun: boolean } // 볼캐리어와 쿼터백을 뺀 공격수, 볼캐리어의 출발점, 왼쪽 사이드라인에서 공까지, 쿼터백이 샷건(피스톨도)에 섰는가
const POS = (p: string) => (p === "OT" ? "T" : p === "OG" ? "G" : p), isOl = (s: Spot) => GROUP[s.pos] === "OL";
const conceptBy = (name: string) => CONCEPTS.find((c) => c.name === name)!;

/** 표시에서 고른 런의 종류와 방향. 라인맨이 다섯이 아닌 런(표시가 없음)은 null. */
export function conceptOf(pl: LabPlay, wide: number): { concept: RunConcept; dir: number } | null {
  if (!pl.lab.scheme) return null;
  const g = groupOf(pl, wide), h = pl.s.handoff;
  const dir = g === "other" ? Math.sign(pl.car[h].x - pl.car[0].x) || 1 : Math.sign(pl.lab.direction!) || 1;
  return { concept: conceptBy(g === "zone_narrow" ? "Inside Zone" : g === "zone_wide" ? "Outside Zone" : g === "gap" ? "Power" : "Base"), dir };
}
/** 실제 런의 쿼터백의 자리는 자료의 대형 표시에서 읽는다 (자료에 쿼터백의 궤적이 없다). */
export const isShotgun = (pl: LabPlay) => pl.s.formation === "SHOTGUN" || pl.s.formation === "PISTOL";
export const realScene = (pl: LabPlay): Scene => ({ off: pl.off.map((o) => ({ pos: o.pos, p: o.p[0] })), carrier: pl.car[0], ballX: -pl.s.left, shotgun: isShotgun(pl) });

/** 칸의 대형 셋 중 이 런의 대형에 맞는 것. 강한 쪽은 타이트엔드가 붙은 쪽(샷건은 러닝백이 선 쪽의 반대: 칸의 틀이 러닝백을 플레이의 반대쪽에 세운다. N20의 L4는 2026-12-15까지의 틀, 곧 러닝백이 선 쪽으로 쟀다). 맞는 것이 없으면 null. */
export function templateOf(pl: LabPlay): { name: FormationName; strong: number } | null {
  const line = lineOf(pl).map((i) => pl.off[i].p[0].x), lo = Math.min(...line), hi = Math.max(...line), rest = pl.off.filter((o) => !o.ol);
  const att = (sg: number) => rest.filter((o) => { const d = sg > 0 ? o.p[0].x - hi : lo - o.p[0].x; return d > 0.3 && d <= 2.2 && o.p[0].y >= -2.5; }).length;
  const R = att(1), L = att(-1), backs = rest.filter((o) => o.p[0].x >= lo && o.p[0].x <= hi && o.p[0].y <= -2.5).length, deep = pl.car[0].y <= -6;
  if (R + L === 0 && backs === 0 && !deep && rest.filter((o) => o.p[0].x > hi + 2.2).length === 2 && rest.filter((o) => o.p[0].x < lo - 2.2).length === 2) return { name: "gun_2x2", strong: -Math.sign(pl.car[0].x) || 1 };
  if (R + L === 1 && deep && backs <= 1) return { name: backs === 1 ? "i_form" : "singleback_te", strong: R ? 1 : -1 };
  return null;
}
export function templateScene(t: { name: FormationName; strong: number }, ballX: number): Scene {
  const ps = formationPlayers(t.name, t.strong), setup = { ballX, losY: 30 }, al = resolveAlignments({ formation: { players: ps } } as Play, setup), rel = (slot: string): Vec => ({ x: al.get(slot)!.x - ballX, y: al.get(slot)!.y - 30 });
  return { off: ps.filter((p) => p.slot !== "QB" && p.slot !== "F").map((p) => ({ pos: p.position, p: rel(p.slot) })), carrier: rel("F"), ballX, shotgun: t.name === "gun_2x2" };
}

/** 런의 겨냥점 (플레이 쪽 가드나 태클에서 잰다. runInputOf가 작전의 aimPoint에서 얻는 점과 같다). */
export function aimOf(sc: Scene, c: RunConcept, dir: number): Vec {
  const line = sc.off.filter(isOl).sort((a, b) => (a.p.x - b.p.x) * dir), anchor = c.aim.anchorSlot.endsWith("T") ? line[line.length - 1] : line[line.length - 2];
  return { x: anchor.p.x + c.aim.dx * dir, y: anchor.p.y };
}
/** 2026-12-15까지의 칸의 방식의 볼캐리어: 제자리에서 출발해 겨냥점으로 HANDOFF_TIME 동안 달린다 (runplay.ts의 legacyHandoffScript. N20의 숫자는 이것으로 쟀다). */
const RULE: RunRule = { ...DEFAULT_RUN_RULE, ...(process.argv.includes("--no-edge") ? NO_EDGE : {}), ...laneArg() }; // --no-edge: N28까지의 규칙으로, --no-lane: N57까지의 규칙으로
export const scriptCarrier = (sc: Scene, c: RunConcept, dir: number, rule: RunRule = DEFAULT_RUN_RULE, accel = HANDOFF_ACCEL): Vec[] => legacyHandoffScript(sc.carrier, aimOf(sc, c, dir), limits.S, rule, accel);
/** N21의 칸의 방식의 볼캐리어 (handoff.ts의 handoffScriptN21). */
export const scriptCarrierV2 = (sc: Scene, c: RunConcept, dir: number): Vec[] => handoffScriptN21(sc.carrier, aimOf(sc, c, dir), 0);
/** 지금의 칸의 방식의 볼캐리어 (handoff.ts. N22). */
export const scriptCarrierV3 = (sc: Scene, c: RunConcept, dir: number, spread?: SpreadKind, seed?: number): Vec[] => handoffScript(sc.carrier, aimOf(sc, c, dir), 0, { shotgun: sc.shotgun, lim: limits.S, spread, seed });
/** 실제 핸드오프 때의 속도(중앙값 4.54 yd/s)를 내는 가속 계수. 실제 런의 속도에서만 골랐다 (그때 간 거리는 3.2야드, 실제 3.1). */
export const REAL_SPEED_ACCEL = 0.61;
const arcOf = (path: Vec[]) => path.reduce<number[]>((s, p, i) => (i ? [...s, s[i - 1] + Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y)] : [0]), []);
/** 꺾은선 path를 따라 d만큼 간 점. 끝을 넘으면 마지막 방향으로 곧게 잇는다. */
function along(path: Vec[], s: number[], d: number): Vec {
  for (let i = 1; i < path.length; i++) if (s[i] >= d) { const f = (d - s[i - 1]) / (s[i] - s[i - 1] || 1e-9); return { x: path[i - 1].x + (path[i].x - path[i - 1].x) * f, y: path[i - 1].y + (path[i].y - path[i - 1].y) * f }; }
  const n = path.length - 1; let j = n - 1; while (j > 0 && s[n] - s[j] < 0.3) j--;
  const L = s[n] - s[j] || 1e-9, e = d - s[n]; return { x: path[n].x + ((path[n].x - path[j].x) / L) * e, y: path[n].y + ((path[n].y - path[j].y) / L) * e };
}
/** 볼캐리어의 길과 빠르기를 따로 바꾼 것 (결과를 본 뒤에 더한 진단).
 *  path_real_speed_script: 실제로 간 길 위를 칸의 스크립트의 빠르기로 (1.3초에 핸드오프). path_script_speed_real: 실제 출발점에서 겨냥점으로 곧게, 실제의 빠르기로 (실제 시각에 핸드오프). */
export function hybridCarrier(pl: LabPlay, sc: Scene, c: RunConcept, dir: number, kind: "path_real_speed_script" | "path_script_speed_real"): Vec[] {
  const real = pl.car.slice(0, pl.s.handoff + 1), ra = arcOf(real), scr = scriptCarrier(sc, c, dir), sa = arcOf(scr);
  if (kind === "path_real_speed_script") return sa.map((d) => along(real, ra, d));
  const line = [scr[0], scr[scr.length - 1]], d0 = Math.hypot(line[1].x - line[0].x, line[1].y - line[0].y); // 스크립트는 겨냥점으로 곧게 가므로 처음과 끝이 그 직선을 준다
  return ra.map((d) => along(line, [0, d0], d));
}
/** 칸의 방식의 역할 (runplay.ts의 blockRoles와 같은 규칙): 라인맨과 스크리미지 라인에서 1.5야드 안의 타이트엔드가 스킴의 역할을 받고, 나머지는 가까운 수비수를 막는다. 파워는 백사이드 가드가 풀한다. */
export function conceptRoles(sc: Scene, c: RunConcept, dir: number): BlockRole[] {
  const out: BlockRole[] = sc.off.map((s) => ({ scheme: "man", dir: 1, noFront: GROUP[s.pos] === "WR" }));
  if (c.scheme === "man") return out;
  const line = sc.off.map((s, i) => ({ s, i })).filter((x) => (isOl(x.s) || GROUP[x.s.pos] === "TE") && Math.abs(x.s.p.y) <= 1.5).sort((a, b) => (a.s.p.x - b.s.p.x) * dir);
  const center = line.reduce((m, x, k) => (Math.abs(x.s.p.x) < Math.abs(line[m].s.p.x) ? k : m), 0);
  line.forEach((x, k) => { const slot = Math.max(0, Math.min(4, 2 + k - center));
    out[x.i] = c.scheme === "power" ? { scheme: "gap", dir, slot, pull: k === center - 1 && isOl(x.s) } : { scheme: "zone", dir, wide: c.scheme === "outside_zone", slot }; });
  return out;
}
/** 실제 수비의 인원에 맞는 묶음의 수비. */
export function specOf(pl: LabPlay): DefenseSpec | null {
  const n = (ps: string[]) => pl.def.filter((d) => ps.includes(d.pos)).length, dl = n(["DE", "DT", "NT"]), lb = n(["OLB", "ILB", "MLB", "LB"]), by = (id: string) => DEFENSE_BUNDLE_V2.find((d) => d.id === id)!;
  const deep = pl.def.filter((d) => d.cls === "back" && d.p[0].y >= 10).length;
  const box = matchupOf(pl.off.map((o) => ({ x: o.p[0].x, y: o.p[0].y, ol: o.ol })), pl.def.map((d) => ({ x: d.p[0].x, y: d.p[0].y })))?.box ?? 0;
  if ((dl === 4 && lb === 2) || (dl === 2 && lb === 4)) return by(deep >= 2 ? "E2" : "E1");
  if (dl === 4 && lb === 3) return by(box >= 8 ? "E4" : "E3");
  if (dl === 3 && lb === 4) return by("E5");
  if (dl === 3 && lb === 3) return by("E7");
  return null;
}
/** 묶음의 수비를 이 공격의 자리에 맞춰 세운다 (공 기준 좌표). 깊이는 공이 아니라 라인의 앞줄(다섯 라인맨 중 가장 앞)에서 잰다:
 *  추적 자료의 공은 라인맨보다 뒤에 찍히는 런이 있어(실제 라인맨의 깊이 p90이 +0.3야드), 공에서 재면 수비 라인이 스냅 때 이미 접촉 거리 안에 선다. 칸의 대형은 앞줄이 0이라 달라지지 않는다. */
export function ruleDefense(spec: DefenseSpec, sc: Scene): { pos: Vec; position: string }[] {
  const y0 = Math.max(...sc.off.filter(isOl).map((s) => s.p.y));
  const players = [...sc.off.map((s, i) => ({ slot: `o${i}`, position: POS(s.pos), align: { anchor: "ball", dx: s.p.x, dy: s.p.y - y0 } })), { slot: "F", position: "RB", align: { anchor: "ball", dx: sc.carrier.x, dy: sc.carrier.y - y0 } }];
  const def = buildDefense(spec, { formation: { players } } as unknown as Play, { ballX: sc.ballX, losY: 30 });
  return def.formation.players.map((p) => ({ pos: { x: p.align.dx, y: p.align.dy + y0 }, position: p.position }));
}

/** aim: 엔진의 볼캐리어에게 틀의 겨냥점을 주는가 (N22). */
export interface Variant { name: string; carrier: "real" | "script" | "script_fast" | "script_v2" | "script_v3" | "path_real_speed_script" | "path_script_speed_real"; roles: "label" | "concept"; defense: "real" | "rule"; offense: "real" | "template"; aim?: boolean; spread?: SpreadKind }
export const VARIANTS: Variant[] = [
  { name: "L0 실제 그대로", carrier: "real", roles: "label", defense: "real", offense: "real" },
  { name: "A 볼캐리어만 칸의 방식", carrier: "script", roles: "label", defense: "real", offense: "real" },
  { name: "B 역할만 칸의 방식", carrier: "real", roles: "concept", defense: "real", offense: "real" },
  { name: "C 수비만 묶음의 수비", carrier: "real", roles: "label", defense: "rule", offense: "real" },
  { name: "L1 볼캐리어", carrier: "script", roles: "label", defense: "real", offense: "real" },
  { name: "L2 + 역할", carrier: "script", roles: "concept", defense: "real", offense: "real" },
  { name: "L3 + 수비", carrier: "script", roles: "concept", defense: "rule", offense: "real" },
  { name: "L4 + 공격 대형", carrier: "script", roles: "concept", defense: "rule", offense: "template" },
];
/** 결과를 본 뒤에 더한 것: 볼캐리어의 조각을 길과 빠르기로 나누고, 칸의 스크립트를 실제 속도에 맞춰 본다. */
export const CARRIER_VARIANTS: Variant[] = [
  { name: "A1 길은 실제, 빠르기는 칸", carrier: "path_real_speed_script", roles: "label", defense: "real", offense: "real" },
  { name: "A2 길은 칸, 빠르기는 실제", carrier: "path_script_speed_real", roles: "label", defense: "real", offense: "real" },
  { name: "A3 칸의 방식, 가속을 실제 속도에 맞춤", carrier: "script_fast", roles: "label", defense: "real", offense: "real" },
  { name: "L3f 칸의 방식 셋(가속을 실제 속도에 맞춤)", carrier: "script_fast", roles: "concept", defense: "rule", offense: "real" },
  { name: "L4f 칸의 방식 넷(가속을 실제 속도에 맞춤)", carrier: "script_fast", roles: "concept", defense: "rule", offense: "template" },
];
/** 고친 스크립트(handoff.ts, N21)로 바꿔 끼운 것. */
export const V2_VARIANTS: Variant[] = [
  { name: "An 볼캐리어만 고친 스크립트", carrier: "script_v2", roles: "label", defense: "real", offense: "real" },
  { name: "L3n 볼캐리어(고친 스크립트), 역할, 수비", carrier: "script_v2", roles: "concept", defense: "rule", offense: "real" },
  { name: "L4n 넷 모두 (고친 스크립트)", carrier: "script_v2", roles: "concept", defense: "rule", offense: "template" },
];
/** 고친 스크립트(N22)와 겨냥점을 아는 볼캐리어로 바꿔 끼운 것. */
export const V3_VARIANTS: Variant[] = [
  { name: "L0a 실제 그대로 + 겨냥점", carrier: "real", roles: "label", defense: "real", offense: "real", aim: true },
  { name: "Bn 볼캐리어만 고친 스크립트 + 겨냥점", carrier: "script_v3", roles: "label", defense: "real", offense: "real", aim: true },
  { name: "Bn0 볼캐리어만 고친 스크립트 (겨냥점 없음)", carrier: "script_v3", roles: "label", defense: "real", offense: "real" },
  { name: "L3b 볼캐리어(고친 스크립트 + 겨냥점), 역할, 수비", carrier: "script_v3", roles: "concept", defense: "rule", offense: "real", aim: true },
  { name: "L4b 넷 모두 (고친 스크립트 + 겨냥점)", carrier: "script_v3", roles: "concept", defense: "rule", offense: "template", aim: true },
  { name: "Bs 볼캐리어만 지금의 스크립트(받는 좌우의 퍼짐) + 겨냥점", carrier: "script_v3", roles: "label", defense: "real", offense: "real", aim: true, spread: "lateral" }, // N30
];
/** 이 런을 이 방식으로 바꿔 끼운 입력. seed는 spread가 있는 방식에서만 쓴다 (받는 자리를 시드마다 뽑음). 만들 수 없으면(표시가 없음, 맞는 수비나 대형이 없음) null. */
export function inputOf(pl: LabPlay, v: Variant, wide: number, seed?: number): RunInput | null {
  const k = conceptOf(pl, wide); if (!k) return null;
  const tpl = v.offense === "template" ? templateOf(pl) : null; if (v.offense === "template" && !tpl) return null;
  const sc = tpl ? templateScene(tpl, -pl.s.left) : realScene(pl);
  const spec = v.defense === "rule" ? specOf(pl) : null; if (v.defense === "rule" && !spec) return null;
  const roles = v.roles === "concept" ? conceptRoles(sc, k.concept, k.dir) : rolesOf(pl, { scheme: true, wide });
  const carrierScript = v.carrier === "real" ? pl.car.slice(0, pl.s.handoff + 1) : v.carrier === "script" ? scriptCarrier(sc, k.concept, k.dir) : v.carrier === "script_fast" ? scriptCarrier(sc, k.concept, k.dir, DEFAULT_RUN_RULE, REAL_SPEED_ACCEL) : v.carrier === "script_v2" ? scriptCarrierV2(sc, k.concept, k.dir) : v.carrier === "script_v3" ? scriptCarrierV3(sc, k.concept, k.dir, v.spread, seed) : hybridCarrier(pl, sc, k.concept, k.dir, v.carrier);
  return { carrierScript, carrierLim: limits.S,
    blockers: sc.off.map((s, i) => ({ pos: s.p, lim: limOf(s.pos), role: roles[i] })),
    defenders: spec ? ruleDefense(spec, sc).map((d) => ({ pos: d.pos, lim: limOf(d.position), cls: clsOf(d.position) })) : pl.def.map((d) => ({ pos: d.p[0], lim: d.lim, cls: d.cls })),
    goalY: pl.s.to_goal, xMin: pl.s.left, xMax: pl.s.right, ...(v.aim ? { aim: aimOf(sc, k.concept, k.dir), lane: { dir: k.dir, ballX: 0, cutback: k.concept.cutback, seed } } : {}) };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/gap.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), held = all.filter((p) => (process.argv.includes("--fit-half") ? !p.heldOut : p.heldOut)), seeds = Array.from({ length: +(arg("seeds") ?? 4) }, (_, i) => i + 1);
  const v2Too = process.argv.includes("--v2"); // 고친 스크립트(N21)도 함께
  const carrierToo = process.argv.includes("--carrier"); // 결과를 본 뒤에 더한 볼캐리어의 진단도 함께
  const last = VARIANTS[VARIANTS.length - 1], l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!;
  // 견주는 묶음 셋: 모든 검증용 런(L0만), 표시와 수비가 있는 런(L0~L3), 그 가운데 대형까지 맞는 런(모두)
  const idx = held.map((_, k) => k), inL3 = idx.filter((k) => inputOf(held[k], l3, wide)), inL4 = inL3.filter((k) => inputOf(held[k], last, wide));
  const run = (v: Variant, ks: number[]) => { const rs = seeds.flatMap((sd) => ks.map((k) => { const pl = held[k], inp = inputOf(pl, v, wide)!, r = simulateRun(inp, RULE, 12, rng(sd * 100003 + k)), hand = inp.carrierScript.length - 1;
      let cross = NaN; for (let i = 1; i < r.carrier.length; i++) if (r.carrier[i].y >= 0) { cross = i / 10; break; }
      const m = matchupOf(inp.blockers.map((b, i) => ({ x: b.pos.x, y: b.pos.y, ol: GROUP[(v.offense === "template" ? templateScene(templateOf(pl)!, -pl.s.left) : realScene(pl)).off[i].pos] === "OL" })), inp.defenders.map((d) => ({ x: d.pos.x, y: d.pos.y })))?.m ?? NaN;
      return { k, gain: r.gain, cross, contactY: r.contactY, contactT: r.contactTime, handY: inp.carrierScript[hand].y, hand: hand / 10, handV: Math.hypot(inp.carrierScript[hand].x - inp.carrierScript[hand - 1].x, inp.carrierScript[hand].y - inp.carrierScript[hand - 1].y) / 0.1, handD: arcOf(inp.carrierScript)[hand], m, concept: conceptOf(pl, wide)!.concept.name, gun: pl.car[0].y > -6, spec: specOf(pl)?.id ?? "", formation: templateOf(pl)?.name ?? "", strongSide: v.offense === "template" ? conceptOf(pl, wide)!.dir === templateOf(pl)!.strong : undefined }; }));
    const g = rs.map((r) => r.gain), sh = (f: (x: number) => boolean) => +(g.filter(f).length / g.length).toFixed(3), fin = (a: (number | undefined)[]) => a.filter((x): x is number => x !== undefined && !Number.isNaN(x));
    const part = (f: (r: (typeof rs)[number]) => boolean) => { const q = rs.filter(f); return q.length ? { n: q.length / seeds.length, mean: +mean(q.map((r) => r.gain)).toFixed(2), loss: +(q.filter((r) => r.gain <= 0).length / q.length).toFixed(3) } : undefined; };
    const perPlay = (f: (r: (typeof rs)[number]) => number) => { const acc = new Map<number, number>(); for (const r of rs) acc.set(r.k, (acc.get(r.k) ?? 0) + f(r) / seeds.length); return ks.map((k) => acc.get(k)!); };
    return { play_gain: perPlay((r) => r.gain), play_loss: perPlay((r) => (r.gain <= 0 ? 1 : 0)), name: v.name, n_plays: ks.length, gain_mean: +mean(g).toFixed(2), loss_or_zero: sh((x) => x <= 0), ten_plus: sh((x) => x >= 10), gain_median: +quantile(g, 0.5).toFixed(2),
      never_crossed: +(rs.filter((r) => Number.isNaN(r.cross)).length / rs.length).toFixed(3), cross_time_median: +quantile(fin(rs.map((r) => r.cross)), 0.5).toFixed(2), contact_time_median: +quantile(fin(rs.map((r) => r.contactT)), 0.5).toFixed(2), contact_depth_median: +quantile(fin(rs.map((r) => r.contactY)), 0.5).toFixed(2),
      handoff_depth_median: +quantile(rs.map((r) => r.handY), 0.5).toFixed(2), handoff_speed_median: +quantile(rs.map((r) => r.handV), 0.5).toFixed(2), handoff_dist_median: +quantile(rs.map((r) => r.handD), 0.5).toFixed(2), handoff_time_median: +quantile(rs.map((r) => r.hand), 0.5).toFixed(1), matchup_mean: +mean(fin(rs.map((r) => r.m))).toFixed(2),
      by_concept: Object.fromEntries(["Base", "Inside Zone", "Outside Zone", "Power"].map((c) => [c, part((r) => r.concept === c)])),
      by_backfield: { shotgun: part((r) => r.gun), under_center: part((r) => !r.gun) },
      by_defense: Object.fromEntries(["E1", "E2", "E3", "E4", "E5", "E7"].map((d) => [d, part((r) => r.spec === d)])),
      ...(v.offense === "template" ? { by_formation: Object.fromEntries(["gun_2x2", "singleback_te", "i_form"].map((f) => [f, part((r) => r.formation === f)])), to_strong_side: part((r) => r.strongSide === true), to_weak_side: part((r) => r.strongSide === false),
        strong_side_mix: Object.entries(rs.filter((r) => r.strongSide).reduce((mm: Record<string, number>, r) => { const key = `${r.concept}|${r.spec}|${r.formation}`; mm[key] = (mm[key] ?? 0) + 1 / seeds.length; return mm; }, {})) } : {}) }; };
  const real = (ks: number[]) => ({ n_plays: ks.length, gain_mean: +mean(ks.map((k) => held[k].s.gain)).toFixed(2), loss_or_zero: +(ks.filter((k) => held[k].s.gain <= 0).length / ks.length).toFixed(3) });
  const sets = [{ name: "모든 검증용 런", ks: idx, vs: VARIANTS.slice(0, 1).map((v) => ({ ...v, name: "L0 실제 그대로 (표시가 없는 런은 모두 가까운 수비수를 막음)" })) }, { name: "표시와 수비가 있는 런", ks: inL3, vs: [...VARIANTS.slice(0, 7), ...(carrierToo ? CARRIER_VARIANTS.slice(0, 4) : []), ...(v2Too ? V2_VARIANTS.slice(0, 2) : [])] }, { name: "대형까지 맞는 런", ks: inL4, vs: [...VARIANTS, ...(carrierToo ? CARRIER_VARIANTS : []), ...(v2Too ? V2_VARIANTS : [])] }];
  const out: any = { wide, seeds, sets: [] };
  for (const s of sets) {
    console.log(`\n${s.name}: 런 ${s.ks.length}개. 실제 평균 ${real(s.ks).gain_mean}야드, 0야드 이하 ${(100 * real(s.ks).loss_or_zero).toFixed(1)}%`);
    console.log("| 방식 | 평균 야드 | 0야드 이하 | 10야드 이상 | 스크리미지 라인을 넘는 시각(중앙값) | 못 넘음 | 첫 접촉의 깊이 | 핸드오프 때 깊이, 속도, 간 거리 | 매치업 평균 | L0와의 차 (± 표준오차) | 사다리의 앞 단과의 차 |\n|---|---|---|---|---|---|---|---|---|---|---|");
    const rows: any[] = s.vs.map((v) => (s.name === "모든 검증용 런" ? (() => { // 표시가 없는 런도 넣어 measure.ts의 값과 견준다
      const rs = seeds.flatMap((sd) => s.ks.map((k) => { const pl = held[k], roles = rolesOf(pl, { scheme: true, wide }); return simulateRun({ carrierScript: pl.car.slice(0, pl.s.handoff + 1), carrierLim: limits.S, blockers: pl.off.map((o, i) => ({ pos: o.p[0], lim: o.lim, role: roles[i] })), defenders: pl.def.map((d) => ({ pos: d.p[0], lim: d.lim, cls: d.cls })), goalY: pl.s.to_goal, xMin: pl.s.left, xMax: pl.s.right }, RULE, 12, rng(sd * 100003 + k)).gain; }));
      return { name: v.name, n_plays: s.ks.length, gain_mean: +mean(rs).toFixed(2), loss_or_zero: +(rs.filter((x) => x <= 0).length / rs.length).toFixed(3), ten_plus: +(rs.filter((x) => x >= 10).length / rs.length).toFixed(3) } as any; })() : run(v, s.ks)));
    // L0와의 짝지은 차 (같은 런, 같은 시드)와 그 표준오차 (런 사이의 흩어짐에서)
    const paired = (a: number[], b: number[]) => { const d = a.map((x, i) => x - b[i]), mu = mean(d), sd = Math.sqrt(mean(d.map((x) => (x - mu) ** 2))); return { diff: +mu.toFixed(4), se: +(sd / Math.sqrt(d.length)).toFixed(4) }; };
    for (const r of rows) if (r.play_gain) { r.vs_L0 = { gain: paired(r.play_gain, rows[0].play_gain), loss: paired(r.play_loss, rows[0].play_loss) }; }
    for (const re of [/^L\d /, /^L\df /, /^L\dn /]) { const chain = rows.filter((r) => r.play_gain && re.test(r.name)); // 사다리의 앞 단과의 차 (L0~L4끼리, L3f와 L4f끼리)
      chain.forEach((r, i) => { if (i > 0) r.vs_prev = { gain: paired(r.play_gain, chain[i - 1].play_gain), loss: paired(r.play_loss, chain[i - 1].play_loss) }; }); }
    for (const r of rows) { delete r.play_gain; delete r.play_loss; }
    const fmt = (d?: { gain: { diff: number; se: number }; loss: { diff: number; se: number } }) => (d ? `${d.gain.diff.toFixed(2)} ± ${d.gain.se.toFixed(2)}야드, ${(100 * d.loss.diff).toFixed(1)} ± ${(100 * d.loss.se).toFixed(1)}%p` : "");
    for (const r of rows) console.log(`| ${r.name} | ${r.gain_mean} | ${(100 * r.loss_or_zero).toFixed(1)}% | ${(100 * r.ten_plus).toFixed(1)}% | ${r.cross_time_median ?? ""} | ${r.never_crossed !== undefined ? (100 * r.never_crossed).toFixed(1) + "%" : ""} | ${r.contact_depth_median ?? ""} | ${r.handoff_depth_median !== undefined ? `${r.handoff_depth_median}, ${r.handoff_speed_median} yd/s, ${r.handoff_dist_median}야드` : ""} | ${r.matchup_mean ?? ""} | ${fmt(r.vs_L0)} | ${fmt(r.vs_prev)} |`);
    out.sets.push({ name: s.name, real: real(s.ks), rows });
  }
  const tail = out.sets[2].rows.find((r: any) => r.name.startsWith("L4 "));
  console.log(`\nL4의 런별: ${Object.entries(tail.by_concept).map(([c, p]: any) => (p ? `${c} ${p.mean}야드, ${(100 * p.loss).toFixed(0)}% (${p.n})` : "")).join(" / ")}`);
  console.log(`L4의 방향별: 강한 쪽으로 ${JSON.stringify(tail.to_strong_side)}, 약한 쪽으로 ${JSON.stringify(tail.to_weak_side)}`);
  // 사다리의 끝이 칸의 표와 만나는가: 강한 쪽으로 가는 L4의 런과 같은 (런, 수비, 대형)의 칸을 같은 비율로 섞은 값 (칸은 강한 쪽으로 가는 런만 잰다)
  if (arg("cells")) { const cells: { concept: string; defense: string; formation: string; mean: number; loss: number }[] = JSON.parse(readFileSync(arg("cells")!, "utf8")).cells; let n = 0, g = 0, l = 0;
    for (const [key, w] of tail.strong_side_mix as [string, number][]) { const [c, d, f] = key.split("|"), cell = cells.find((x) => x.concept === c && x.defense === d && x.formation === f); if (!cell) continue; n += w; g += w * cell.mean; l += w * cell.loss; }
    out.cells_same_mix = { n_plays: +n.toFixed(0), gain_mean: +(g / n).toFixed(2), loss_or_zero: +(l / n).toFixed(3) };
    console.log(`칸의 표에서 같은 조합을 같은 비율로: ${JSON.stringify(out.cells_same_mix)}`); }
  if (arg("cells-v2")) { const t2 = out.sets[2].rows.find((r: any) => r.name.startsWith("L4n ")), cells: { concept: string; defense: string; formation: string; mean: number; loss: number }[] = JSON.parse(readFileSync(arg("cells-v2")!, "utf8")).cells; let n = 0, g = 0, l = 0;
    for (const [key, w] of (t2?.strong_side_mix ?? []) as [string, number][]) { const [c, d, f] = key.split("|"), cell = cells.find((x) => x.concept === c && x.defense === d && x.formation === f); if (!cell) continue; n += w; g += w * cell.mean; l += w * cell.loss; }
    out.cells_same_mix_v2 = { n_plays: +n.toFixed(0), gain_mean: +(g / n).toFixed(2), loss_or_zero: +(l / n).toFixed(3), l4n_strong_side: t2?.to_strong_side };
    console.log(`고친 스크립트의 칸의 표에서 같은 조합을 같은 비율로: ${JSON.stringify(out.cells_same_mix_v2)}`); }
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
}
