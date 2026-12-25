// 블로킹을 보는 칸의 시험 (N34): 런의 종류 × 수비 × 대형의 칸마다 "그린 종류대로 막는가"를 본다. cells.ts의 칸의 표는 0야드 이하의 비율만 보아, 블록의 스킴을 뺀 엔진도 모두 통과한다 (N33).
// 조건과 문턱은 docs/nodes/N34.md에 먼저 적었다: Z1, Z2(존의 흐름), G1(풀), G2(킥아웃), G3(다운 블록), C1(두 번째 풀러), L1(리드). 엔진은 공통 인터페이스로만 부르고 궤적만 본다.
// 사용법: node src/blocks.ts [--shared] [--kick] [--no-scheme] [--formations=gun_2x2,...] [--concepts=Power,...] [--blocks=Inside\ Zone] [--seeds=300] [--seed-bases=7919,100000,200000] [--jitter=0.1] [--out=파일]
//   --blocks: 고른 런을 다른 런의 블로킹으로 막게 한다 (겨냥점은 그대로). 시험이 그것을 잡는지 보는 대조군이다
import { fileURLToPath } from "node:url";
import { writeFileSync } from "node:fs";
import { ruleEngine, type Engine } from "./engine.ts";
import { loadLimits, type PlayerTrace } from "./sim.ts";
import type { Vec } from "./types.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf, type DefenseSpec, type FormationName, type RunConcept } from "./bundle.ts";
import { jittered } from "./cells.ts";
import { lineEdges, ruleOverrides, schemeOverrides } from "./run.ts";
import { spreadArg } from "./handoff.ts";
import { defClass, snapArg, type RunPlayResult } from "./runplay.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
/** 라인맨, 백사이드에서 플레이 쪽으로 (오른쪽으로 가는 플레이). */
const LINE = ["LT", "LG", "C", "RG", "RT"], PULLER = "LG", PULLER2 = "LT";
const MIN_ALIVE = 0.1; // 2.0초까지 이어진 플레이가 이보다 적으면 풀의 조건을 잴 수 없는 칸으로 친다
export type Family = "zone" | "gap" | "lead";
export const familyOf = (concept: string): Family => (concept.endsWith("Zone") ? "zone" : concept === "Iso" ? "lead" : "gap");
/** 플레이 한 번에서 본 것. 비율은 이것을 시드로 더해 낸다. */
export interface Seen { move: number[]; alive: boolean; pull: boolean; pull2: boolean; edge: boolean; kick: boolean; ahead: boolean; met: boolean; front: number; missed: number }
const clamp = (p: PlayerTrace, k: number): Vec => p.frames[Math.min(k, p.frames.length - 1)].pos;
const gap = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export function look(r: RunPlayResult): Seen {
  const of = (slot: string) => r.players.find((p) => p.slot === slot), blockers = r.players.filter((p) => p.slot !== r.carrier && p.position !== "QB"), carrier = of(r.carrier)!;
  const end = Math.round(r.endTime / 0.1), hand = Math.round(r.handoffTime / 0.1), rel = (p: Vec): Vec => ({ x: p.x - SETUP.ballX, y: p.y - SETUP.losY });
  const cross = carrier.frames.findIndex((f, k) => k >= hand && f.pos.y >= SETUP.losY), kKick = Math.min(cross >= 0 ? cross : 25, end); // 볼캐리어가 라인을 넘는 순간. 못 넘으면 2.5초, 그 전에 끝나면 끝난 때
  const e = lineEdges(blockers.map((p) => rel(p.frames[0].pos)), r.defenders.map((p) => rel(p.frames[0].pos))).right, fb = of("FB");
  let kick = false;
  if (e >= 0) { const at = clamp(r.defenders[e], kKick), near = blockers.reduce((a, b) => (gap(clamp(b, kKick), at) < gap(clamp(a, kKick), at) ? b : a)); kick = near.slot === PULLER || near.slot === "FB"; }
  const kTouch = Math.min(r.contactTime === undefined ? end : Math.round(r.contactTime / 0.1), end), lbs = r.defenders.filter((p) => defClass(p.position) === "lb");
  let met = false; if (fb) for (let k = 0; k <= kTouch && !met; k++) met = lbs.some((p) => gap(clamp(p, k), clamp(fb, k)) <= 1);
  // 곁들이는 것: 센터의 1야드 백사이드부터 플레이 쪽 끝까지, 깊이 3야드 안에 선 수비수 가운데 첫 접촉 전에 아무도 만나지 않은 수
  const xEdge = e >= 0 ? rel(r.defenders[e].frames[0].pos).x : 5, front = r.defenders.filter((p) => { const s = rel(p.frames[0].pos); return s.y <= 3 && s.x >= -1 && s.x <= xEdge; }), kMiss = Math.min(r.contactTime === undefined ? 25 : kTouch, end);
  const missed = front.filter((p) => { for (let k = 0; k <= kMiss; k++) if (blockers.some((b) => gap(clamp(p, k), clamp(b, k)) <= 1)) return false; return true; }).length;
  return { move: LINE.map((s) => clamp(of(s)!, 10).x - of(s)!.frames[0].pos.x), alive: r.endTime >= 2 - 1e-9, pull: rel(clamp(of(PULLER)!, 20)).x >= 2, pull2: rel(clamp(of(PULLER2)!, 20)).x >= 0.5, edge: e >= 0, kick,
    ahead: !!fb && clamp(fb, hand).y > clamp(carrier, hand).y, met, front: front.length, missed };
}
export interface BlockCell { concept: string; defense: string; formation: string; n: number; alive: number; no_edge: number; move: number[]; pull: number; pull2: number; kick: number; ahead: number; met: number; missed: number; fails: string[]; measurable: boolean }
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
/** 칸 하나의 수. izMove는 같은 칸의 Inside Zone에서 다섯 명의 평균 이동 (Outside Zone의 조건에만 쓴다). */
export function judge(concept: string, seen: Seen[], izMove?: number) {
  const live = seen.filter((s) => s.alive), rate = (a: Seen[], f: (s: Seen) => boolean) => (a.length ? a.filter(f).length / a.length : 0), move = LINE.map((_, i) => mean(seen.map((s) => s.move[i])));
  const v = { n: seen.length, alive: live.length / seen.length, no_edge: rate(seen, (s) => !s.edge), move, pull: rate(live, (s) => s.pull), pull2: rate(live, (s) => s.pull2), kick: rate(seen, (s) => s.kick), ahead: rate(seen, (s) => s.ahead), met: rate(seen, (s) => s.met), missed: seen.reduce((a, s) => a + s.missed, 0) / Math.max(1, seen.reduce((a, s) => a + s.front, 0)) };
  const fails: string[] = [], fam = familyOf(concept), measurable = fam !== "gap" || v.alive >= MIN_ALIVE;
  if (concept === "Inside Zone" && !(mean(move) >= 0.5 && move.every((x) => x >= 0))) fails.push("Z1");
  if (concept === "Outside Zone" && !(move.every((x) => x >= 0.5) && mean(move) - izMove! >= 0.5)) fails.push("Z2");
  if (fam === "gap") { if (v.pull < 0.9) fails.push("G1"); if (v.kick < 0.7) fails.push("G2"); if (mean(move.slice(2)) > 0.5) fails.push("G3"); }
  if (concept === "Counter" && v.pull2 < 0.8) fails.push("C1");
  if (fam === "lead" && !(v.ahead >= 0.9 && v.met >= 0.6)) fails.push("L1");
  return { ...v, fails, measurable };
}
/** 런의 칸들. blocks를 주면 그 런의 블로킹으로 막는다 (겨냥점과 볼캐리어는 그대로). */
export function blockCells(engine: Engine, concepts: RunConcept[], defenses: DefenseSpec[], formations: FormationName[], seeds: number, bases: number[], jitter: number, blocks?: RunConcept): BlockCell[] {
  const out: BlockCell[] = [], iz = CONCEPTS.find((c) => c.name === "Inside Zone")!;
  for (const f of formations) for (const d of defenses) {
    const run = (c: RunConcept) => { const play = runPlayOf(c, f), def = buildDefense(d, play, SETUP); return bases.flatMap((b) => Array.from({ length: seeds }, (_, k) => look(engine.runPlay(play, jitter > 0 ? jittered(def, jitter, b + k) : def, { setup: SETUP, limits: LIMITS }, b + k)))); };
    let izMove: number | undefined; const izMean = () => (izMove ??= mean(run(iz).flatMap((s) => s.move)));
    for (const c of concepts) {
      if (c.formations && !c.formations.includes(f)) continue;
      const seen = run(blocks ? { ...c, scheme: blocks.scheme, kinds: blocks.kinds } : c);
      if (c.name === "Inside Zone" && !blocks) izMove = mean(seen.flatMap((s) => s.move));
      out.push({ concept: c.name, defense: d.id, formation: f, ...judge(c.name, seen, c.name === "Outside Zone" ? izMean() : undefined) });
    }
  }
  return out;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/blocks.ts")) {
  const { loadRule, loadScheme } = await import("./measure.ts");
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), flag = (name: string) => process.argv.includes(`--${name}`);
  const engine = ruleEngine({ runRule: { ...loadRule(arg("rule")), ...ruleOverrides() }, schemeRule: { ...loadScheme(arg("scheme")).rule, shared: flag("shared"), ...schemeOverrides() }, schemeBlocking: !flag("no-scheme"), handoffSpread: spreadArg(), snapSpread: snapArg() });
  const named = (n: string) => { const c = CONCEPTS.find((x) => x.name === n); if (!c) throw new Error(`런의 종류가 없음: ${n}`); return c; };
  const concepts = arg("concepts")?.split(",").map(named) ?? CONCEPTS.filter((c) => c.name !== "Base"), forms = (arg("formations")?.split(",") ?? FORMATIONS) as FormationName[];
  const cells = blockCells(engine, concepts, DEFENSE_BUNDLE_V2.filter((d) => !d.heldOut), forms, +(arg("seeds") ?? 300), (arg("seed-bases") ?? "7919,100000,200000").split(",").map(Number), +(arg("jitter") ?? 0.1), arg("blocks") ? named(arg("blocks")!) : undefined);
  for (const c of cells) console.log(`${!c.measurable ? "잴 수 없음" : c.fails.length ? "실패 " + c.fails.join(",") : "통과"}\t${c.formation}\t${c.concept}\t${c.defense}\t이동 ${c.move.map((x) => x.toFixed(1)).join("/")}\t풀 ${(100 * c.pull).toFixed(0)}\t둘째 풀 ${(100 * c.pull2).toFixed(0)}\t킥아웃 ${(100 * c.kick).toFixed(0)}\t리드 ${(100 * c.ahead).toFixed(0)}/${(100 * c.met).toFixed(0)}\t놓침 ${(100 * c.missed).toFixed(0)}\t2초까지 ${(100 * c.alive).toFixed(0)}`);
  const m = cells.filter((c) => c.measurable); console.log(`\n칸 ${cells.length}개, 잴 수 있는 칸 ${m.length}개 중 실패 ${m.filter((c) => c.fails.length).length}개`);
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ argv: process.argv.slice(2), cells }, null, 1) + "\n");
}
