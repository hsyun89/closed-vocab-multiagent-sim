// 받은 뒤 라인 앞에서 꺾기 (연구 그래프의 N57, 미리 적은 것은 docs/nodes/N57.md).
// 사용법: node src/latecut.ts [--held --f=0.5]   맞추는 절반에서 지금, B, D(0.75, 0.5, 0.25), 대조 S의 컷백 비율, 되꺾음, 넘는 자리의 거리, 야드. --held는 남긴 절반에서 지금, B, 고른 D만 (한 번)
//   그림으로 재는 것은 cutback.ts --draw와 --word에 --lane=inside:f, 수비를 보지 않는 대조 X는 --lane=inside:f:blind.
//   실제 자료의 자리는 RUN_SAMPLES, RUN_LABELS. 플레이마다의 값은 내지 않는다.
import { crossingX } from "./aim_check.ts";
import { fitLane, boot } from "./cutback.ts";
import { conceptOf, inputOf, isShotgun, V3_VARIANTS } from "./gap.ts";
import { LANES, laneTerms, type LaneRule } from "./lane.ts";
import { rng } from "./protection.ts";
import { DEFAULT_RUN_RULE, simulateRun } from "./run.ts";
import { loadRunPlays, velAt, wideZoneFlow } from "./run_lab.ts";
import type { Vec } from "./types.ts";

const has = (n: string) => process.argv.includes(`--${n}`), arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, pc = (x: number) => `${(100 * x).toFixed(1)}%`, sorted = (a: number[]) => [...a].sort((x, y) => x - y);
const qs = (b: number[], q: number) => { const h = q * (b.length - 1), i = Math.floor(h); return b[i] + (h - i) * ((b[i + 1] ?? b[i]) - b[i]); };
/** 한 런을 플레이의 방향으로 잰 것. h는 받는 때의 번호. net: 받을 때까지 옆으로 간 거리, cut: 공의 반대쪽으로 넘음, turned: 받을 때 플레이 쪽으로 가다가 반대쪽으로 가며 넘음, turnAt: 좌우 속도가 처음 0 아래가 된 때 − 받은 때(초), v6: 0.6초 뒤의 좌우 속도. */
export interface Seen { net: number; x: number; cut: boolean; turned: boolean; turnAt: number; v6: number }
export function seenOf(p: Vec[], h: number, dir: number): Seen {
  const x = dir * crossingX(p), k = p.findIndex((q, i) => i > 0 && q.y >= 0 && p[i - 1].y < 0), vx = (i: number) => dir * velAt(p, i).x; let t = -1; for (let i = h; i < p.length && (k < 0 || i <= k); i++) if (vx(i) < 0) { t = i; break; }
  const cut = Number.isFinite(x) && x < 0; return { net: dir * (p[h].x - p[0].x), x, cut, turned: cut && vx(h) > 0 && k > 0 && vx(k) < 0, turnAt: t < 0 ? NaN : (t - h) / 10, v6: h + 6 < p.length ? vx(h + 6) : NaN };
}
function main(): void {
  const held = has("held"), all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), Bs = V3_VARIANTS.find((v) => v.name.startsWith("Bs"))!;
  if (held && arg("f") === undefined) throw new Error("남긴 절반은 고른 하나로만 (--f)");
  const zone = all.filter((p) => p.heldOut === held && conceptOf(p, wide)?.concept.cutback), games = [...new Set(zone.map((p) => p.s.g))].sort((a, b) => a - b), fold = new Map(games.map((g, i) => [g, i % 5]));
  const CELLS = ["샷건 Inside Zone", "센터 밑 Inside Zone", "샷건 Outside Zone", "센터 밑 Outside Zone"], base = zone.map((pl) => { const c = conceptOf(pl, wide)!; return { pl, g: pl.s.g, dir: c.dir, c: CELLS.indexOf(`${isShotgun(pl) ? "샷건" : "센터 밑"} ${c.concept.name}`), real: seenOf(pl.car, pl.s.handoff, c.dir) }; });
  const seedOf = (sd: number, i: number) => sd * 100003 + i, SEEDS = Array.from({ length: 16 }, (_, i) => i + 1);
  const arms: { name: string; lane: (g: number) => LaneRule | undefined }[] = [{ name: "지금", lane: () => undefined }, { name: "B", lane: () => ({ kind: "inside" }) }, ...(held ? [+arg("f")!] : [0.75, 0.5, 0.25]).map((turn) => ({ name: `D ${turn}`, lane: (): LaneRule => ({ kind: "inside", turn }) }))];
  if (!held) { // 대조 S: 거른 런에서 in, out의 무게를 경기를 뺀 겹으로
    const rows = base.filter((b) => Number.isFinite(b.real.x) && b.real.net >= -0.5).map((b) => ({ g: b.g, y: Math.max(0, Math.min(LANES.length - 1, Math.round(b.real.x) - LANES[0])), t: [1, 2, 3, 4].map((sd) => { const inp = inputOf(b.pl, Bs, wide, seedOf(sd, b.pl.i))!, s = inp.carrierScript; return laneTerms({ pos: s[s.length - 1], vel: velAt(s, s.length - 1) }, [], [], inp.aim!.x, inp.lane!); }) }));
    const w = [0, 1, 2, 3, 4].map((k) => fitLane(rows.filter((r) => fold.get(r.g) !== k), ["in", "out"])); arms.push({ name: "S 흩뿌리기", lane: (g) => ({ kind: "pick", w: w[fold.get(g)!] }) });
  }
  const data = base.map((b) => ({ ...b, sim: arms.map((a) => SEEDS.map((sd) => { const s = seedOf(sd, b.pl.i), inp = inputOf(b.pl, Bs, wide, s)!, r = simulateRun(inp, { ...DEFAULT_RUN_RULE, lane: a.lane(b.g) }, 12, rng(s)); return { ...seenOf(r.carrier, inp.carrierScript.length - 1, b.dir), gain: r.gain }; })) }));
  type D = (typeof data)[number]; const byGame = new Map(games.map((g) => [g, data.filter((d) => d.g === g)])), of = (gs: number[]) => gs.flatMap((g) => byGame.get(g)!), P = Array.from({ length: 19 }, (_, i) => (i + 1) / 20);
  const crossed = <T extends { x: number }>(a: T[]) => a.filter((s) => Number.isFinite(s.x));
  /** 칸마다 거른 실제와 엔진(시드 1~4). min: 거르는 문턱. */
  const cells = (ds: D[], min: number) => CELLS.map((_, c) => { const k = ds.filter((d) => d.c === c && d.real.net >= min); return { real: crossed(k.map((d) => d.real)), sim: arms.map((_, i) => crossed(k.flatMap((d) => d.sim[i].slice(0, 4).filter((s) => s.net >= min)))) }; });
  const rate = (a: Seen[], f: (s: Seen) => boolean) => (a.length ? a.filter(f).length / a.length : NaN);
  const errorE = (ds: D[], min: number) => { const cs = cells(ds, min).slice(0, 2).filter((c) => c.real.length && c.sim.every((s) => s.length)), N = cs.reduce((a, c) => a + c.real.length, 0); return arms.map((_, i) => cs.reduce((a, c) => a + (c.real.length / N) * Math.abs(rate(c.sim[i], (s) => s.cut) - rate(c.real, (s) => s.cut)), 0)); };
  const gapQ = (ds: D[], min: number) => { const cs = cells(ds, min).filter((c) => c.real.length && c.sim.every((s) => s.length)), N = cs.reduce((a, c) => a + c.real.length, 0); return arms.map((_, i) => cs.reduce((a, c) => { const x = sorted(c.real.map((s) => s.x)), y = sorted(c.sim[i].map((s) => s.x)); return a + (c.real.length / N) * mean(P.map((p) => Math.abs(qs(x, p) - qs(y, p)))); }, 0)); };
  const ci = (x: [number, number], k = 1, d = 3) => `${(k * x[0]).toFixed(d)}~${(k * x[1]).toFixed(d)}`, vs = (v: number[]) => [...v.map((x) => x - v[0]), ...v.map((x) => x - v[1])];
  console.log(`${held ? "남긴 절반" : "맞추는 절반"}의 존 런 ${data.length}, 경기 ${games.length}. 실제에서 거른 런 ${data.filter((d) => d.real.net < -0.5).length}. 엔진의 스크립트에서 거른 몫 ${pc(mean(data.flatMap((d) => d.sim[0].slice(0, 4).map((s) => +(s.net < -0.5)))))}`);
  for (const min of [-0.5, -0.25, -1, -Infinity]) { const e = errorE(data, min), q = gapQ(data, min), c = boot(games, (gs) => { const d = of(gs); return [...vs(errorE(d, min)), ...vs(gapQ(d, min))]; }, min === -0.5 ? 1000 : 400), n = arms.length;
    console.log(`\n거르는 문턱 ${min}${min === -0.5 ? " (판정)" : ""}\n| 후보 | E (%p) | 지금과의 차 | B와의 차 | 분위의 거리 (야드) | 지금과의 차 | B와의 차 |\n|---|---|---|---|---|---|---|`);
    arms.forEach((a, i) => console.log(`| ${a.name} | ${(100 * e[i]).toFixed(1)} | ${(100 * (e[i] - e[0])).toFixed(1)} (${ci(c[i], 100, 1)}) | ${(100 * (e[i] - e[1])).toFixed(1)} (${ci(c[n + i], 100, 1)}) | ${q[i].toFixed(3)} | ${(q[i] - q[0]).toFixed(3)} (${ci(c[2 * n + i])}) | ${(q[i] - q[1]).toFixed(3)} (${ci(c[3 * n + i])}) |`)); }
  const three = (a: number[]) => { const b = sorted(a.filter(Number.isFinite)); return b.length ? [0.25, 0.5, 0.75].map((p) => qs(b, p).toFixed(1)).join("/") : "-"; };
  console.log(`\n칸마다 (문턱 −0.5): 컷백 / 되꺾음, 넘는 자리의 25/50/75%, 되꺾은 런의 꺾은 때 − 받은 때, 플레이 쪽으로 넘은 런의 0.6초 뒤 좌우 속도\n| 칸 | 실제 | ${arms.map((a) => a.name).join(" | ")} |\n|---|---|${arms.map(() => "---|").join("")}`);
  const cell = (a: Seen[]) => `${pc(rate(a, (s) => s.cut))} / ${pc(rate(a, (s) => s.turned))}, ${three(a.map((s) => s.x))}, ${three(a.filter((s) => s.turned).map((s) => s.turnAt))}, ${three(a.filter((s) => !s.cut).map((s) => s.v6))}`;
  cells(data, -0.5).forEach((c, i) => console.log(`| ${CELLS[i]} (${c.real.length}) | ${cell(c.real)} | ${c.sim.map(cell).join(" | ")} |`));
  const g = cells(data, -0.5)[0]; console.log("\n샷건 Inside Zone에서 지금보다 늘어난 컷백 가운데 되꺾음의 몫: " + arms.slice(1).map((a, i) => { const s = g.sim[i + 1], z = g.sim[0]; return `${a.name} ${pc((rate(s, (q) => q.turned) - rate(z, (q) => q.turned)) / (rate(s, (q) => q.cut) - rate(z, (q) => q.cut)))}`; }).join(", "));
  const out = (ds: D[]) => { const re = [mean(ds.map((d) => d.pl.s.gain)), mean(ds.map((d) => +(d.pl.s.gain <= 0)))]; return arms.map((_, i) => { const s = ds.flatMap((d) => d.sim[i]); return [Math.abs(mean(s.map((x) => x.gain)) - re[0]), Math.abs(mean(s.map((x) => +(x.gain <= 0))) - re[1])]; }); }, w = out(data), b = boot(games, (gs) => { const o = out(of(gs)); return [...o.map((x) => x[0] - o[0][0]), ...o.map((x) => x[1] - o[0][1])]; });
  console.log(`\n③ 거르지 않은 존 런 전체, 시드 16개. 실제 ${mean(data.map((d) => d.pl.s.gain)).toFixed(2)}야드, 0야드 이하 ${pc(mean(data.map((d) => +(d.pl.s.gain <= 0))))}\n| 후보 | 야드 | 0야드 이하 | \\|차\\|가 지금보다 커진 양: 야드 | 0야드 이하 (%p) |\n|---|---|---|---|---|`);
  arms.forEach((a, i) => { const s = data.flatMap((d) => d.sim[i]); console.log(`| ${a.name} | ${mean(s.map((x) => x.gain)).toFixed(2)} | ${pc(mean(s.map((x) => +(x.gain <= 0))))} | ${(w[i][0] - w[0][0]).toFixed(2)} (${ci(b[i], 1, 2)}) | ${(100 * (w[i][1] - w[0][1])).toFixed(2)} (${ci(b[arms.length + i], 100, 2)}) |`); });
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/latecut.ts")) main();
