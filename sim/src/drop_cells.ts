// 드롭의 종류와 핫 리드를 짜 보지 않은 조합에서 (연구 그래프의 N54의 K1~K6). 문턱은 docs/nodes/N54.md에 돌리기 전에 적었다.
// 사용법: node src/drop_cells.ts [--n=200] [--only=K1,K4] [--seed-base=7919]
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import type { PassTask, Play, Task } from "./types.ts";
import type { PassPlayResult } from "./passplay.ts";
import { edit, mirrorPlay } from "./intent.ts";
import { DEFAULT_ENGINE, ruleEngine } from "./engine.ts";
import { DROP_KINDS } from "./dropkinds.ts";
import { loadLimits } from "./sim.ts";
import { loadPlay } from "./validate.ts";

const root = new URL("../../", import.meta.url), file = (r: string) => fileURLToPath(new URL(r, root)), arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const CTX = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(file("params/l0_kinematics.json")) }, N = +(arg("n") ?? 200), BASE = +(arg("seed-base") ?? 7919), ONLY = arg("only")?.split(",");
const ex = (n: string) => loadPlay(file(`examples/${n}.json`)), O = { Smash: ex("smash"), Curl: ex("curl_flat"), Slant: ex("slant_flat"), Verts: ex("four_verticals") }, D = { C2: ex("defense_cover2"), C3: ex("defense_cover3"), C1: ex("defense_man_free") };
const ROLL = ruleEngine({ dropKinds: DROP_KINDS }); // 롤아웃은 기본에서 꺼져 있어 켜고 잰다 (K1, K2)
const run = (o: Play, d: Play): PassPlayResult[] => Array.from({ length: N }, (_, k) => (qb(o).drop.startsWith("rollout") ? ROLL : DEFAULT_ENGINE).passPlay(o, d, CTX, BASE + k));
const qb = (p: Play) => p.assignments.find((a) => a.task.kind === "pass")!.task as PassTask, withQb = (p: Play, f: (t: PassTask) => void) => edit(p, (q) => f(qb(q)));
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)], thrown = (r: PassPlayResult[]) => r.filter((x) => x.pass), share = <T>(a: T[], f: (x: T) => boolean) => (a.length ? a.filter(f).length / a.length : 0);
const group = (id: string, title: string, f: () => [string, boolean, string][]) => { if (ONLY && !ONLY.includes(id)) return; const r = f(); console.log(`\n${id} ${title}: ${r.filter((x) => x[1]).length} / ${r.length}`); for (const [n, ok, m] of r) console.log(`  ${ok ? "통과" : "실패"} ${n.padEnd(26)} ${m}`); };
const pairs = Object.entries(O).flatMap(([on, o]) => Object.entries(D).map(([dn, d]) => ({ n: `${on} × ${dn}`, on, dn, o, d })));
const side = (r: PassPlayResult) => { const f = r.players.find((p) => p.position === "QB")!.frames; return f[Math.round(r.pass!.throwTime / 0.1)].pos.x - f[0].pos.x; };

group("K1", "롤아웃: 던질 때 부른 쪽으로 평균 4야드 이상", () => pairs.flatMap((c) => (["rollout_left", "rollout_right"] as const).map((drop): [string, boolean, string] => {
  const r = run(withQb(c.o, (t) => { t.drop = drop; }), c.d), s = drop === "rollout_right" ? 1 : -1, th = thrown(r), x = mean(th.map((q) => s * side(q)));
  return [`${c.n} ${drop === "rollout_right" ? "오른쪽" : "왼쪽"}`, x >= 4, `${x.toFixed(1)}야드, 던지는 때 ${med(th.map((q) => q.pass!.throwTime)).toFixed(1)}초, 압박 ${(100 * share(r, (q) => q.pressureTime !== undefined)).toFixed(0)}%, 색 ${(100 * share(r, (q) => !!q.sack)).toFixed(0)}%, 성공 ${(100 * share(th, (q) => q.pass!.result === "complete")).toFixed(0)}%`];
})));
group("K2", "롤아웃을 좌우로 뒤집어도 같은 플레이", () => pairs.map((c): [string, boolean, string] => {
  const p = withQb(c.o, (t) => { t.drop = "rollout_right"; }), a = thrown(run(p, c.d)), b = thrown(run(mirrorPlay(p), mirrorPlay(c.d)));
  const d = Math.max(...["X", "Z", "H", "Y", "F"].map((s) => Math.abs(share(a, (r) => r.pass!.target === s) - share(b, (r) => r.pass!.target === s)))), dc = Math.abs(share(a, (r) => r.pass!.result === "complete") - share(b, (r) => r.pass!.result === "complete"));
  return [c.n, d <= 0.05 && dc <= 0.04, `타깃 ${(100 * d).toFixed(1)}%p, 성공률 ${(100 * dc).toFixed(1)}%p`];
}));
group("K3", "플레이 액션: 1.5초에 훅 수비수가 1야드 이상 얕음", () => pairs.map((c): [string, boolean, string] => {
  const hooks = c.d.assignments.filter((a) => a.task.kind === "cover_zone" && (a.task as { zone: string }).zone.startsWith("hook")).map((a) => a.slot), depth = (drop: string) => mean(run(withQb(c.o, (t) => { t.drop = drop; }), c.d).flatMap((r) => hooks.map((s) => r.defenders.find((p) => p.slot === s)!.frames[15].pos.y - CTX.setup.losY)));
  const a = depth("5step"), b = depth("play_action");
  return [c.n, a - b >= 1, `${a.toFixed(1)} → ${b.toFixed(1)}야드`];
}));
const BLITZ = { "C1 W+N": [D.C1, ["W", "N"]], "C1 W+SS": [D.C1, ["W", "SS"]], "C3 W+M": [D.C3, ["W", "M"]] } as const;
const send = (d: Play, who: readonly string[]) => edit(d, (p) => { for (const s of who) p.assignments.find((a) => a.slot === s)!.task = { kind: "rush" } as Task; });
const hot = (p: Play, target?: string) => withQb(p, (t) => { if (target) t.hotRead = { trigger: "blitz_unaccounted", target }; else delete t.hotRead; });
const hotCells = (blitz: Record<string, readonly [Play, readonly string[]]>, targets: string[], sacks: boolean) => () => Object.entries(O).flatMap(([on, o]) => Object.entries(blitz).flatMap(([bn, [d, who]]) => {
  const b = send(d, who), without = run(hot(o), b), none = thrown(without), t0 = mean(none.map((r) => r.pass!.throwTime)), k0 = share(without, (q) => !!q.sack);
  return targets.map((z): [string, boolean, string] => { const all = run(hot(o, z), b), r = thrown(all), s = share(r, (q) => q.pass!.target === z), t = mean(r.map((q) => q.pass!.throwTime)), k = share(all, (q) => !!q.sack);
    return [`${on} ${z} × ${bn}`, s >= 0.6 && t < t0 && (!sacks || k <= k0), `${z} ${(100 * s).toFixed(0)}% (없으면 ${(100 * share(none, (q) => q.pass!.target === z)).toFixed(0)}%), 던지는 때 ${t0.toFixed(2)} → ${t.toFixed(2)}초, 색 ${(100 * k0).toFixed(0)} → ${(100 * k).toFixed(0)}%`]; });
}));
group("K4", "핫 리드: 러셔 여섯이면 60% 이상 핫 리드로, 없을 때보다 일찍", hotCells(BLITZ, ["Z", "H"], false));
const hooks2 = D.C2.assignments.filter((a) => a.task.kind === "cover_zone" && /^hook_(left|right)$/.test((a.task as { zone: string }).zone)).map((a) => a.slot);
group("K6", "핫 리드 H2의 새 칸: K4의 기준에 색이 늘지 않음", hotCells({ "C1 N+SS": [D.C1, ["N", "SS"]], "C3 N+SS": [D.C3, ["N", "SS"]], "C2 훅 둘": [D.C2, hooks2] }, ["X", "Y"], true));
group("K5", "맡을 사람이 다 있으면 핫 리드가 없는 것과 같음", () => Object.entries(O).flatMap(([on, o]) => {
  const same = (p: Play, d: Play) => { try { assert.deepEqual(run(hot(p, "Z"), d), run(hot(p), d)); return true; } catch { return false; } }, six = edit(o, (p) => { p.assignments.find((a) => a.slot === "F")!.task = { kind: "block", scheme: "pass_pro_man", direction: "none" } as Task; qb(p).progression = qb(p).progression.filter((s) => s !== "F"); });
  return [[`${on} × C1 W (다섯)`, same(o, send(D.C1, ["W"])), ""], [`${on} + 백이 막음 × C3 W+M`, same(six, send(D.C3, ["W", "M"])), ""]] as [string, boolean, string][];
}));
