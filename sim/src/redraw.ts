// 한 장의 그림의 민감도 (연구 그래프의 N31): 같은 뜻으로 다시 그린 그림들(선수들의 자리를 ±0.1야드 옮김)이 엔진에서 얼마나 다른 값을 내는가.
//   그림마다 시드 여럿으로 돌린 평균의 분산에서 시드의 몫을 뺀 것(칸마다, 음수도 그대로)을 칸에 걸쳐 평균하고 제곱근을 낸다: S (평균 야드), S_L (0야드 이하의 비율).
// 재기:   node src/redraw.ts --arm=base --drawings=12 --seeds=200 [--shard=0/4] [--sx=0.1 --sy=0.1] --out=파일
//   --arm: base 지금의 엔진, no_spread 받는 자리의 퍼짐을 끔(N29), frozen 스냅의 결정을 옮기기 전의 그림으로, fine 방향의 간격 2.5도, steer 방향을 고칠 때 지나치지 않음 (coverage.ts의 STEER), back 백만 옮김, offense 백을 뺀 공격수만, defense 수비수만
//   --sx, --sy: 후보 A(스냅의 자리의 흔들림)의 표준편차. --move=0.1: 옮기는 폭. run.ts의 ruleOverrides의 인자(--chip 등)와 --snap-spread, --shared(한 번에 푸는 배정)도 받는다
// 합치기: node src/redraw.ts --merge=파일,파일,… [--out=파일]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Play, Vec } from "./types.ts";
import { opponentCodes } from "./defense.ts";
import { rng } from "./protection.ts";
import { resolveAlignments } from "./field.ts";
import { loadLimits } from "./sim.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides, simulateRun, type RunRule } from "./run.ts";
import { runInputOf, snapArg, type RunPlayOptions, type SnapSpread } from "./runplay.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "./bundle.ts";
import { STEER } from "./coverage.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
export type Arm = "base" | "no_spread" | "frozen" | "fine" | "steer" | "back" | "offense" | "defense";
/** 자리를 모두 공 기준의 좌표로 바꾸고, moves가 고른 선수를 좌우와 앞뒤로 ±by야드까지 옮긴다. 난수는 옮기지 않는 선수에게도 써서, 무엇을 옮기든 같은 그림 번호면 같은 선수는 같은 만큼 옮겨진다. */
export function redrawn(play: Play, by: number, r: () => number, moves: (slot: string) => boolean = () => true, offense?: Play): Play {
  let opp: Map<string, Vec> | undefined;
  if (offense) { const oal = resolveAlignments(offense, SETUP); opp = new Map([...opponentCodes(offense, oal, SETUP)].map(([code, slot]) => [code, oal.get(slot)!])); } // 상대를 보고 서는 수비 (예제의 수비)
  const al = resolveAlignments(play, SETUP, undefined, opp);
  return { ...play, formation: { ...play.formation, players: play.formation.players.map((p) => { const a = al.get(p.slot)!, dx = by * (2 * r() - 1), dy = by * (2 * r() - 1), m = moves(p.slot) ? 1 : 0;
    return { ...p, align: { anchor: "ball", dx: a.x - SETUP.ballX + m * dx, dy: a.y - SETUP.losY + m * dy } }; }) } } as Play;
}
export interface Drawing { n: number; mean: number; var: number; loss: number } // var: 그림 안(시드에 걸친) 표본 분산, loss: 0야드 이하의 비율
/** 한 칸: 다시 그린 그림 drawings장 × 시드 seeds. 그림마다 시드는 겹치지 않는다. */
export function drawingsOf(play: Play, def: Play, cell: number, drawings: number, seeds: number, arm: Arm = "base", by = 0.1, snap?: SnapSpread, over: Partial<RunRule> = {}, shared = false): Drawing[] {
  const carrier = play.assignments.find((a) => a.task.kind === "carry")!.slot, rule = { ...DEFAULT_RUN_RULE, ...over, ...(arm === "fine" ? { turnStep: 2.5 } : {}) };
  STEER.noOvershoot = arm === "steer";
  const opt: RunPlayOptions = { setup: SETUP, limits: LIMITS, runRule: rule, schemeRule: { ...DEFAULT_SCHEME_RULE, shared, ...schemeOverrides() }, ...(arm === "no_spread" ? { handoffSpread: "none" as const } : {}), ...(snap ? { snapSpread: snap } : {}) };
  const ref = arm === "frozen" ? runInputOf(play, def, opt).input : undefined, planFrom = ref && { blockers: ref.blockers.map((b) => b.pos), defenders: ref.defenders.map((d) => d.pos) };
  return Array.from({ length: drawings }, (_, g) => {
    const r = rng((((cell + 1) * 1000003 + g) * 2654435761 + 31) >>> 0);
    const o = redrawn(play, by, r, (s) => arm === "defense" ? false : arm === "back" ? s === carrier : arm === "offense" ? s !== carrier : true), d = redrawn(def, by, r, () => arm !== "back" && arm !== "offense");
    let sum = 0, sq = 0, loss = 0;
    for (let k = 0; k < seeds; k++) {
      const seed = 1_000_000 + g * seeds + k, { input } = runInputOf(o, d, { ...opt, seed }), y = simulateRun(planFrom ? { ...input, planFrom } : input, rule, 12, rng(seed)).gain;
      sum += y; sq += y * y; if (y <= 0) loss++;
    }
    const m = sum / seeds; return { n: seeds, mean: m, var: (sq - seeds * m * m) / (seeds - 1), loss: loss / seeds };
  });
}
const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, variance = (a: number[]) => { const m = avg(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1); };
/** 칸 하나의 민감도의 제곱 (시드의 몫을 뺀 것. 음수일 수 있다). */
export const cellS2 = (ds: Drawing[]) => ({ y: variance(ds.map((d) => d.mean)) - avg(ds.map((d) => d.var / d.n)), l: variance(ds.map((d) => d.loss)) - avg(ds.map((d) => (d.loss * (1 - d.loss)) / (d.n - 1))) });
const root = (x: number) => Math.sign(x) * Math.sqrt(Math.abs(x));
export const sensitivity = (cells: Drawing[][]) => { const s = cells.map(cellS2); return { S: root(avg(s.map((x) => x.y))), SL: root(avg(s.map((x) => x.l))) }; };
interface Row { cell: number; formation: string; concept: string; defense: string; supported: boolean; ds: Drawing[] }
interface File { arm: Arm; drawings: number; seeds: number; by: number; snap?: SnapSpread; over?: Partial<RunRule>; shared?: boolean; rows: Row[] }

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/redraw.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (arg("merge")) {
    const files = arg("merge")!.split(",").map((f) => JSON.parse(readFileSync(f, "utf8")) as File), key = (f: File) => JSON.stringify([f.arm, f.drawings, f.seeds, f.by, f.snap ?? null, f.over ?? {}, !!f.shared]), out: unknown[] = [];
    console.log("| 것 | 그림 × 시드 | S (야드) | S_L (%p) | 칸마다의 √ 의 중앙값, 90% | 칸 사이의 참 표준편차 (자료가 있는 칸) | 평균 야드 | 0야드 이하 |\n|---|---|---|---|---|---|---|---|");
    for (const k of new Set(files.map(key))) {
      const fs = files.filter((f) => key(f) === k), f0 = fs[0], rows = fs.flatMap((f) => f.rows).sort((a, b) => a.cell - b.cell); if (new Set(rows.map((r) => r.cell)).size !== rows.length) throw new Error("칸이 겹침");
      const s2 = rows.map((r) => cellS2(r.ds)); let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32);
      const boots = Array.from({ length: 1000 }, () => { const ix = rows.map(() => Math.floor(rnd() * rows.length)); return { y: root(avg(ix.map((i) => s2[i].y))), l: root(avg(ix.map((i) => s2[i].l))), y2: avg(ix.map((i) => s2[i].y)) }; }), q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
      const G = f0.drawings, del = Array.from({ length: G }, (_, g) => avg(rows.map((r) => cellS2(r.ds.filter((_, i) => i !== g)).y))), md = avg(del), jse = Math.sqrt(((G - 1) / G) * del.reduce((a, x) => a + (x - md) ** 2, 0)), S2 = avg(s2.map((x) => x.y)); // 모든 칸이 그림 번호마다 같은 시드를 쓰므로 그림을 하나씩 빼며 잰 오차 (N31의 검수)
      const sup = rows.filter((r) => r.supported), between = root(variance(sup.map((r) => avg(r.ds.map((d) => d.mean)))) - avg(sup.map((r) => variance(r.ds.map((d) => d.mean)) / r.ds.length)));
      const o = { arm: f0.arm, snap: f0.snap, over: f0.over, shared: f0.shared, drawings: f0.drawings, seeds: f0.seeds, by: f0.by, n_cells: rows.length, S: root(avg(s2.map((x) => x.y))), S_ci: [q(boots.map((b) => b.y), 0.025), q(boots.map((b) => b.y), 0.975)], S_ci_drawings: [root(S2 - 1.96 * jse), root(S2 + 1.96 * jse)], S2, S2_se_drawings: jse, S2_se: Math.sqrt(variance(boots.map((b) => b.y2))), SL: root(avg(s2.map((x) => x.l))), SL_ci: [q(boots.map((b) => b.l), 0.025), q(boots.map((b) => b.l), 0.975)],
        cell_median: q(s2.map((x) => root(x.y)), 0.5), cell_p90: q(s2.map((x) => root(x.y)), 0.9), between, mean: avg(rows.map((r) => avg(r.ds.map((d) => d.mean)))), loss: avg(rows.map((r) => avg(r.ds.map((d) => d.loss)))) };
      out.push(o);
      console.log(`| ${o.arm}${o.shared ? " 한 번에" : ""}${o.snap ? ` A(${o.snap.x}, ${o.snap.y})` : ""}${Object.keys(o.over ?? {}).length ? ` ${JSON.stringify(o.over)}` : ""} (칸 ${o.n_cells}) | ${o.drawings} × ${o.seeds} | **${o.S.toFixed(2)}** (${o.S_ci.map((x) => x.toFixed(2)).join("~")}; 그림으로 ${o.S_ci_drawings.map((x) => x.toFixed(2)).join("~")}) | ${(100 * o.SL).toFixed(1)} (${o.SL_ci.map((x) => (100 * x).toFixed(1)).join("~")}) | ${o.cell_median.toFixed(2)}, ${o.cell_p90.toFixed(2)} | ${o.between.toFixed(2)} | ${o.mean.toFixed(2)} | ${(100 * o.loss).toFixed(1)}% |`);
    }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
  } else {
    const { matchupOfPlays } = await import("./cells.ts"), { bandOf } = await import("./matchup.ts"); // 위에서 부르면 cells.ts → measure.ts → intent.ts → 이 파일로 돌아와 멈춘다
    const [s, n] = (arg("shard") ?? "0/1").split("/").map(Number), arm = (arg("arm") ?? "base") as Arm, drawings = +(arg("drawings") ?? 12), seeds = +(arg("seeds") ?? 200), by = +(arg("move") ?? 0.1), snap = arg("sx") ? { x: +arg("sx")!, y: +arg("sy")! } : snapArg(), over = ruleOverrides(), shared = process.argv.includes("--shared") || undefined;
    const rows: Row[] = []; let cell = -1;
    for (const f of FORMATIONS) for (const c of CONCEPTS) { if (c.formations && !c.formations.includes(f)) continue;
      const play = runPlayOf(c, f);
      for (const d of DEFENSE_BUNDLE_V2.filter((x) => !x.heldOut)) { cell++; if (cell % n !== s) continue; // 검증용 수비는 돌리지 않는다
        const def = buildDefense(d, play, SETUP); rows.push({ cell, formation: f, concept: c.name, defense: d.id, supported: bandOf(matchupOfPlays(play, def).m).supported, ds: drawingsOf(play, def, cell, drawings, seeds, arm, by, snap, over, shared) }); } }
    writeFileSync(arg("out")!, JSON.stringify({ arm, drawings, seeds, by, snap, over, shared, rows } satisfies File) + "\n");
  }
}
