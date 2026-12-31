// 통과하지 못한 런의 의도 시험 넷(R3, R5, R9, R11)의 까닭: 하나씩만 바꿔 같은 자로 다시 잰다 (연구 그래프의 N54, A1~A4). 고르는 도구가 아니다.
// 사용법: node src/intent_why.ts [--seed-base=7919] [--no-lane: N54의 숫자]
import { fileURLToPath } from "node:url";
import type { Play } from "./types.ts";
import { edit, N_RUN } from "./intent.ts";
import { ruleEngine, type Engine } from "./engine.ts";
import { laneArg } from "./lane.ts";
import { DEFAULT_RUN_RULE, type RunRule } from "./run.ts";
import { loadLimits, type PlayerTrace } from "./sim.ts";
import { loadPlay } from "./validate.ts";

const root = new URL("../../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root)), ex = (n: string) => loadPlay(file(`examples/${n}.json`));
const CTX = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(file("params/l0_kinematics.json")) }, BASE = +(process.argv.find((a) => a.startsWith("--seed-base="))?.slice(12) ?? 7919);
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, se = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
const eng = (o: Partial<RunRule> = {}, noAim = false): Engine => ruleEngine({ runRule: { ...DEFAULT_RUN_RULE, ...laneArg(), ...o }, noAim });
const tr = (l: PlayerTrace[], s: string) => l.find((p) => p.slot === s)!.frames;
interface One { gain: number; cross?: number; side: number[] }
const OL = ["LT", "LG", "C", "RG", "RT"];
const runs = (e: Engine, o: Play, d: Play): One[] => Array.from({ length: N_RUN }, (_, k) => {
  const r = e.runPlay(o, d, CTX, BASE + k), f = tr(r.players, r.carrier), i = f.findIndex((fr, j) => j * 0.1 >= r.handoffTime && fr.pos.y >= CTX.setup.losY);
  const cross = i > 0 ? (() => { const a = f[i - 1].pos, b = f[i].pos, u = b.y === a.y ? 1 : (CTX.setup.losY - a.y) / (b.y - a.y); return a.x + (b.x - a.x) * u - CTX.setup.ballX; })() : r.gain > 0 ? f[f.length - 1].pos.x - CTX.setup.ballX : undefined;
  return { gain: r.gain, cross, side: OL.map((s) => { const g = tr(r.players, s); return g[Math.min(10, g.length - 1)].pos.x - g[0].pos.x; }) };
});
const iz = ex("inside_zone"), oz = ex("outside_zone"), power = ex("power"), c3 = ex("defense_cover3");
const drop = (e: Engine, a: [Play, Play], b: [Play, Play]) => { const x = runs(e, ...a).map((r) => r.gain), y = runs(e, ...b).map((r) => r.gain); return `${mean(x).toFixed(2)} → ${mean(y).toFixed(2)}야드, 줄어듦 ${(mean(x) - mean(y)).toFixed(2)} ± ${Math.hypot(se(x), se(y)).toFixed(2)}`; };

const box = (pos?: string) => edit(c3, (p) => { for (const [s, dx] of [["N", -6], ["SS", 6]] as const) { const q = p.formation.players.find((x) => x.slot === s)!; q.align = { anchor: "ball", dx, dy: 3 }; if (pos) q.position = pos; } });
console.log("A1 (R9) 박스에 둘을 내림. 기준 0.5야드");
console.log("  지금 (N은 CB, SS)        ", drop(eng(), [iz, c3], [iz, box()]));
console.log("  내린 둘을 라인배커로     ", drop(eng(), [iz, c3], [iz, box("OLB")]));
const early = { ...DEFAULT_RUN_RULE.readDelay, back: DEFAULT_RUN_RULE.readDelay.lb }, fast = { ...DEFAULT_RUN_RULE.pursuitSpeed, back: DEFAULT_RUN_RULE.pursuitSpeed.lb };
console.log("  세컨더리 모두 일찍 읽음  ", drop(eng({ readDelay: early }), [iz, c3], [iz, box()]));
console.log("  세컨더리 모두 빨리 쫓음  ", drop(eng({ pursuitSpeed: fast }), [iz, c3], [iz, box()]));

const noRG = edit(iz, (p) => { p.assignments = p.assignments.filter((a) => a.slot !== "RG"); });
console.log("A2 (R11) 오른쪽 가드의 임무를 지움. 기준 0.5야드");
for (const [n, o] of [["지금 (아무 블로커 곁)", {}], ["맡은 블로커와만", { contactKind: "mine" }], ["맡지 않은 곁은 느려짐만 (0.5배)", { contactKind: "brush", brushSlow: 0.5 }]] as const) console.log(`  ${n.padEnd(22)}`, drop(eng(o as Partial<RunRule>), [iz, c3], [noRG, c3]));

console.log("A3 (R5) 스크리미지 라인을 넘은 런 중 센터의 반대쪽. 기준 Inside Zone 10%, Power보다 5%p");
const back = (rs: One[]) => { const c = rs.filter((r) => r.cross !== undefined); return 100 * c.filter((r) => r.cross! < 0).length / c.length; }, half = { wInertia: DEFAULT_RUN_RULE.wInertia / 2 };
for (const [n, e] of [["지금", eng()], ["겨냥점 없음", eng({}, true)], ["방향 유지 절반", eng(half)], ["둘 다", eng(half, true)]] as const) { const a = runs(e, iz, c3), b = runs(e, power, c3); console.log(`  ${n.padEnd(10)} Inside Zone ${back(a).toFixed(1)}%, Power ${back(b).toFixed(1)}%, 야드 ${mean(a.map((r) => r.gain)).toFixed(2)} / ${mean(b.map((r) => r.gain)).toFixed(2)}`); }

console.log("A4 (R3) 1.0초의 오른쪽 이동. 기준 다섯의 평균의 차 0.5야드");
{ const a = runs(eng(), oz, c3), b = runs(eng(), iz, c3), d = OL.map((_, i) => mean(a.map((r) => r.side[i])) - mean(b.map((r) => r.side[i])));
  const ma = a.map((r) => mean(r.side)), mb = b.map((r) => mean(r.side));
  console.log(`  선수마다의 차 ${d.map((x) => x.toFixed(2)).join(" / ")} (LT~RT), 평균 ${(mean(ma) - mean(mb)).toFixed(3)} ± ${Math.hypot(se(ma), se(mb)).toFixed(3)}`);
  for (const [n, p] of [["Outside", a], ["Inside", b]] as const) console.log(`  ${n}: ${OL.map((_, i) => mean(p.map((r) => r.side[i])).toFixed(2)).join(" / ")}`); }
