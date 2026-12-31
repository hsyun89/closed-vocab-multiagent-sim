// 바깥쪽 존에서 라인의 첫걸음 (연구 그래프의 N59, N60. 미리 적은 것은 docs/nodes/N59.md, N60.md).
// 자는 N60의 것이다 (런마다 라인의 출발에 시간을 맞춤). N59의 자와 격자는 --n59.
// 사용법: node src/reach.ts --fit                       조건 ⓪: 다섯 겹의 고르기, 자리의 오차, 1.0초의 이동 (맞추는 절반)
//         node src/reach.ts --full --reach=until,speed   조건 ④: 22명 모두 엔진, 넓은 존의 런 (맞추는 절반. W는 --wide-zone=track,flow)
//         node src/reach.ts --held --reach=until,speed   조건 ⑤: 남긴 절반에서 ⓪의 (나), (다)와 ④ (고른 하나만, 한 번)
//         node src/reach.ts --cells --reach=until,speed  조건 ③: Outside Zone 27칸의 라인의 이동
//   실제 자료의 자리는 RUN_SAMPLES, RUN_LABELS. 플레이마다의 값은 내지 않는다.
import { fileURLToPath } from "node:url";
import { crossingX } from "./aim_check.ts";
import { boot } from "./cutback.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "./bundle.ts";
import { conceptOf, inputOf, isShotgun, V3_VARIANTS } from "./gap.ts";
import { rng } from "./protection.ts";
import { ruleEngine } from "./engine.ts";
import { dist, groupOf, lineOf, loadRunPlays, rolesOf, simBlockers, wideZoneFlow, type LabPlay } from "./run_lab.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, reachArg, simulateRun, type SchemeRule } from "./run.ts";
import { loadLimits } from "./sim.ts";

const has = (n: string) => process.argv.includes(`--${n}`), mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, f2 = (x: number) => x.toFixed(2), f3 = (x: number) => x.toFixed(3), ci = (c: [number, number], k = 1) => `${f3(k * c[0])}~${f3(k * c[1])}`;
const NOW: SchemeRule = { ...DEFAULT_SCHEME_RULE, reach: undefined, zoneTrackWide: undefined }, OVER = reachArg(), CAND: SchemeRule = { ...NOW, ...OVER };
const grid = (lo: number, hi: number, s: number) => Array.from({ length: Math.round((hi - lo) / s) + 1 }, (_, i) => +(lo + i * s).toFixed(3));
const W_GRID = grid(0.3, 1, 0.1).flatMap((t) => grid(3, 8, 0.5).map((f) => ({ name: `W ${t},${f}`, sr: { ...NOW, zoneTrackWide: t, zoneFlow: { ...NOW.zoneFlow, wide: f } } as SchemeRule })));
const A_GRID = [0.6, 0.8, 1, 1.2].flatMap((u) => grid(3, 5, 0.5).flatMap((s) => [1, 1.5, 2, 2.5].flatMap((a) => [0, 0.1, 0.2].map((d) => ({ name: `A ${u},${s},${a},${d}`, sr: { ...NOW, reach: { until: u, speed: s, accel: a, delay: d } } as SchemeRule })))));
const R_GRID = [0.4, 0.6, 0.8, 1, 1.2].flatMap((u) => grid(2, 5, 0.5).map((s) => ({ name: `R ${u},${s}`, sr: { ...NOW, reach: { until: u, speed: s } } as SchemeRule })));

/** N60: 라인맨 다섯의 평균 속력이 1 yd/s를 넘는 때(초). 없으면 NaN. */
export function onsetOf(p: LabPlay): number {
  const L = lineOf(p); let prev = 0;
  for (let k = 1; k <= 15 && k < p.off[L[0]].p.length; k++) { const v = mean(L.map((i) => dist(p.off[i].p[k], p.off[i].p[k - 1]) / 0.1)); if (v >= 1) return 0.1 * (k - 0.5) - (0.1 * (v - 1)) / Math.max(v - prev, 1e-6); prev = v; }
  return NaN;
}
/** 모든 선수의 시간을 k걸음(0.1초) 앞으로 민다. k가 음수면 스냅의 자리를 앞에 더한다. */
export function shifted(p: LabPlay, k: number): LabPlay {
  if (!k) return p; const f = <T>(a: T[]): T[] => (k > 0 ? a.slice(k) : [...Array.from({ length: -k }, () => a[0]), ...a]), n = (x: number | null) => (x === null ? null : x - k);
  return { ...p, car: f(p.car), stop: p.stop - k, off: p.off.map((o) => ({ ...o, p: f(o.p) })), def: p.def.map((d) => ({ ...d, p: f(d.p) })), s: { ...p.s, handoff: p.s.handoff - k, contact: n(p.s.contact), end: p.s.end - k } };
}
/** N60의 자: 존 런의 출발을 맞추는 절반의 중앙값에 맞추고(0.3초까지), 맞춘 1.0초의 흐름으로 표시를 다시 단다. 출발이 없는 존 런은 뺀다. */
function aligned(all: LabPlay[]): { plays: LabPlay[]; med: number } {
  const zone = (p: LabPlay) => p.lab.scheme === "zone" && lineOf(p).length === 5, fin = all.filter((p) => !p.heldOut && zone(p)).map(onsetOf).filter(Number.isFinite).sort((a, b) => a - b), med = fin[Math.round((fin.length - 1) / 2)];
  const plays = all.flatMap((p) => { if (!zone(p)) return [p]; const o = onsetOf(p); if (!Number.isFinite(o)) return []; const q = shifted(p, Math.max(-3, Math.min(3, Math.round((o - med) / 0.1)))); if (q.stop < 1 || q.s.handoff < 1) return [];
    return [{ ...q, lab: { ...q.lab, flow: mean(lineOf(q).map((i) => q.off[i].p[Math.min(10, q.off[i].p.length - 1)].x - q.off[i].p[0].x)) } }]; });
  return { plays, med };
}

function real(): void {
  const raw = loadRunPlays("game"), n59 = has("n59"), al = n59 ? undefined : aligned(raw), all = al?.plays ?? raw, wide = wideZoneFlow(all.filter((p) => !p.heldOut)), held = has("held"), half = all.filter((p) => p.heldOut === held && p.lab.scheme && lineOf(p).length === 5), oz = half.filter((p) => groupOf(p, wide) === "zone_wide");
  const dirOf = (p: LabPlay) => Math.sign(p.lab.direction!) || 1, roles = (p: LabPlay) => rolesOf(p, { scheme: true, wide });
  if (al) console.log(`출발의 중앙값 ${f3(al.med)}초, 넓은 존의 문턱 ${wide}야드, 뺀 런 ${raw.length - all.length}`);
  const games = [...new Set(half.map((p) => p.s.g))].sort((a, b) => a - b), fold = new Map(games.map((g, i) => [g, i % 5]));
  /** 런마다: 라인맨의 자리의 오차의 합과 수, 1.0초의 플레이 쪽 이동(다섯의 평균). */
  interface Row { g: number; err: number; n: number; at1: number; real1: number }
  const rowsOf = (sr: SchemeRule, ps = oz): Row[] => ps.map((p) => { const P = simBlockers(p, DEFAULT_RUN_RULE, sr, roles(p)), L = lineOf(p), d = dirOf(p), e = L.map((i) => mean(P[i].map((q, k) => dist(q, p.off[i].p[k]))));
    const m = (q: (i: number) => { x: number }[]) => (p.stop >= 10 ? mean(L.map((i) => d * (q(i)[10].x - q(i)[0].x))) : NaN); return { g: p.s.g, err: e.reduce((a, b) => a + b, 0), n: e.length, at1: m((i) => P[i]), real1: m((i) => p.off[i].p) }; });
  const err = (r: Row[]) => r.reduce((a, x) => a + x.err, 0) / r.reduce((a, x) => a + x.n, 0), pick = (gs: number[], q: Map<number, Row[]>) => gs.flatMap((g) => q.get(g) ?? []), by = (r: Row[]) => { const m = new Map<number, Row[]>(); for (const x of r) m.set(x.g, [...(m.get(x.g) ?? []), x]); return m; };
  const at1 = (r: Row[]) => { const k = r.filter((x) => Number.isFinite(x.at1)); return { sim: mean(k.map((x) => x.at1)), real: mean(k.map((x) => x.real1)) }; };
  const compare = (title: string, a: Row[], b: Row[]) => { const A = by(a), B = by(b), [c, m] = boot(games, (gs) => { const x = pick(gs, A), y = pick(gs, B); return [err(y) - err(x), Math.abs(at1(y).sim - at1(y).real) - Math.abs(at1(x).sim - at1(x).real) / 2]; });
    console.log(`${title}: 런 ${a.length}. 자리의 오차 지금 ${f3(err(a))}, 후보 ${f3(err(b))}, 차 ${f3(err(b) - err(a))} (${ci(c)}). 1.0초의 이동 실제 ${f2(at1(a).real)}, 지금 ${f2(at1(a).sim)}, 후보 ${f2(at1(b).sim)}. |후보 − 실제| − |지금 − 실제| / 2 = ${f3(Math.abs(at1(b).sim - at1(b).real) - Math.abs(at1(a).sim - at1(a).real) / 2)} (${ci(m)})`); };
  if (has("fit")) {
    if (held) throw new Error("고르기는 맞추는 절반에서만");
    if (n59) { // N59의 (가): 한 사람을 빼고 나머지 넷의 1.0초의 이동으로 다시 나눔
    const zone = half.filter((p) => p.lab.scheme === "zone" && p.stop >= 10), S = zone.map((p) => { const P = simBlockers(p, DEFAULT_RUN_RULE, NOW, roles(p)), d = dirOf(p); return { g: p.s.g, real: lineOf(p).map((i) => d * (p.off[i].p[10].x - p.off[i].p[0].x)), wideRole: groupOf(p, wide) === "zone_wide", P, p }; });
    const out = S.flatMap((s) => { const L = lineOf(s.p), d = dirOf(s.p); return [0, 1, 2, 3, 4].map((k) => { const rest = mean(s.real.filter((_, j) => j !== k)), w = rest >= wide, r = roles(s.p).map((x) => (x.scheme === "zone" ? { ...x, wide: w } : x)), P = w === s.wideRole ? s.P : simBlockers(s.p, DEFAULT_RUN_RULE, NOW, r), i = L[k]; return { g: s.g, w, real: s.real[k], sim: d * (P[i][10].x - P[i][0].x) }; }); });
    const G = new Map(games.map((g) => [g, out.filter((o) => o.g === g)])), st = (gs: number[]) => { const o = gs.flatMap((g) => G.get(g)!), w = o.filter((x) => x.w), n = o.filter((x) => !x.w), m = (q: typeof o, k: "real" | "sim") => mean(q.map((x) => x[k])); return [m(w, "real") - m(w, "sim"), m(n, "real") - m(n, "sim"), m(w, "real") - m(n, "real"), m(w, "sim") - m(n, "sim")]; };
    const v = st(games), c = boot(games, st); console.log(`⓪(가) 뺀 사람의 1.0초의 이동 (나머지 넷으로 나눔): 넓은 존의 실제 − 엔진 ${f2(v[0])} (${ci(c[0])}), 좁은 존 ${f2(v[1])} (${ci(c[1])}), 넓은 − 좁은: 실제 ${f2(v[2])} (${ci(c[2])}), 엔진 ${f2(v[3])} (${ci(c[3])})`);
    }
    const now = rowsOf(NOW), [nw, nr] = n59 ? ["W", "R"] : ["R", "A"], W = (n59 ? W_GRID : R_GRID).map((q) => ({ ...q, rows: rowsOf(q.sr) })), R = (n59 ? R_GRID : A_GRID).map((q) => ({ ...q, rows: rowsOf(q.sr) })), best = <T extends { rows: Row[] }>(q: T[], ok: (g: number) => boolean) => q.reduce((a, b) => (err(b.rows.filter((x) => ok(x.g))) < err(a.rows.filter((x) => ok(x.g))) ? b : a));
    const cv = (q: typeof W, name: string) => { const parts = [0, 1, 2, 3, 4].map((k) => { const b = best(q, (g) => fold.get(g) !== k); return { b, rows: b.rows.filter((x) => fold.get(x.g) === k) }; }); console.log(`${name} 겹마다: ${parts.map((p) => p.b.name).join(" / ")}`); return parts.flatMap((p) => p.rows); };
    const cw = cv(W, nw), cr = cv(R, nr); compare(`${nw}, 재는 겹`, now, cw); compare(`${nr}, 재는 겹`, now, cr);
    const A = by(cw), B = by(cr), [d] = boot(games, (gs) => [err(pick(gs, B)) - err(pick(gs, A))]); console.log(`${nr} − ${nw}: ${f3(err(cr) - err(cw))} (${ci(d)}) → ${d[1] < 0 ? nr : nw}`);
    const fw = best(W, () => true), fr = best(R, () => true); console.log(`맞추는 절반 모두: ${fw.name} (${f3(err(fw.rows))}), ${fr.name} (${f3(err(fr.rows))}), 지금 ${f3(err(now))}`); compare("고른 값", now, (d[1] < 0 ? fr : fw).rows); return;
  }
  if (!Object.keys(OVER).length) throw new Error("--reach나 --wide-zone으로 후보 하나를 준다");
  if (held) compare("⑤ 남긴 절반", rowsOf(NOW), rowsOf(CAND));
  // ④ 22명 모두 엔진 (Bs: 실제의 자리와 배역, 지금의 스크립트와 겨냥점)
  const Bs = V3_VARIANTS.find((v) => v.name.startsWith("Bs"))!, runs = oz.filter((p) => conceptOf(p, wide)?.concept.name === "Outside Zone" && inputOf(p, Bs, wide, 1));
  const sim = runs.map((p) => { const d = conceptOf(p, wide)!.dir, one = (sr: SchemeRule) => { const rs = [1, 2, 3, 4].map((sd) => { const s = sd * 100003 + p.i; return simulateRun({ ...inputOf(p, Bs, wide, s)!, schemeRule: sr }, DEFAULT_RUN_RULE, 12, rng(s)); }); return { gain: mean(rs.map((r) => r.gain)), loss: mean(rs.map((r) => (r.gain <= 0 ? 1 : 0))), cross: rs.map((r) => d * crossingX(r.carrier)).filter(Number.isFinite) }; }; return { g: p.s.g, gun: isShotgun(p), real: { gain: p.s.gain, loss: p.s.gain <= 0 ? 1 : 0, cross: [d * crossingX(p.car)].filter(Number.isFinite) }, now: one(NOW), cand: one(CAND) }; });
  type Q = (typeof sim)[number]; const M = new Map(games.map((g) => [g, sim.filter((x) => x.g === g)])), far = (q: number[]) => q.filter((x) => x > 5).length / q.length;
  const show = (title: string, f: (q: Q) => boolean) => { const st = (gs: number[]) => { const q = gs.flatMap((g) => M.get(g)!).filter(f), v = (k: "real" | "now" | "cand", m: "gain" | "loss") => mean(q.map((x) => x[k][m])); return (["gain", "loss"] as const).flatMap((m) => [v("cand", m) - v("now", m), Math.abs(v("cand", m) - v("real", m)) - Math.abs(v("now", m) - v("real", m))]); };
    const q = sim.filter(f), v = st(games), c = boot(games, st), g = (k: "real" | "now" | "cand") => `${f2(mean(q.map((x) => x[k].gain)))}야드, 0야드 이하 ${(100 * mean(q.map((x) => x[k].loss))).toFixed(1)}%, 5야드 넘게 바깥 ${(100 * far(q.flatMap((x) => x[k].cross))).toFixed(1)}%`;
    console.log(`${title} 런 ${q.length}. 실제 ${g("real")} / 지금 ${g("now")} / 후보 ${g("cand")}\n  후보 − 지금 ${f2(v[0])}야드 (${ci(c[0])}), ${(100 * v[2]).toFixed(1)}%p (${ci(c[2], 100)}). 실제와의 차가 커진 양 ${f2(v[1])}야드 (${ci(c[1])}, 문턱 0.2), ${(100 * v[3]).toFixed(1)}%p (${ci(c[3], 100)}, 문턱 2)`); };
  show("④ 넓은 존 모두", () => true); show("  샷건", (q) => q.gun); show("  센터 밑", (q) => !q.gun);
}

/** ③: Outside Zone의 칸마다 R3의 자. 같은 대형과 수비의 Inside Zone과 견준다. 시드 200. */
function cells(): void {
  const limits = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url))), SETUP = { ballX: 160 / 6, losY: 30 }, OL = ["LT", "LG", "C", "RG", "RT"], N = 200, by = (n: string) => CONCEPTS.find((c) => c.name === n)!;
  for (const [name, sr] of [["지금", NOW], ["후보", CAND]] as const) {
    const e = ruleEngine({ schemeRule: sr }), rows = FORMATIONS.flatMap((f) => DEFENSE_BUNDLE_V2.filter((d) => !d.heldOut).map((spec) => {
      const side = (n: string) => { const o = runPlayOf(by(n), f), d = buildDefense(spec, o, SETUP), acc = OL.map(() => 0); for (let k = 0; k < N; k++) { const r = e.runPlay(o, d, { setup: SETUP, limits }, 7919 + k); OL.forEach((s, i) => { const t = r.players.find((p) => p.slot === s)!.frames; acc[i] += (t[Math.min(10, t.length - 1)].pos.x - t[0].pos.x) / N; }); } return acc; };
      const o = side("Outside Zone"), i = side("Inside Zone"), d = mean(o) - mean(i); return { cell: `${f} × ${spec.id}`, min: Math.min(...o), d, ok: o.every((x) => x >= 0.5) && d >= 0.5 }; }));
    console.log(`③ ${name}: ${rows.filter((r) => r.ok).length} / ${rows.length}칸. 차의 평균 ${f2(mean(rows.map((r) => r.d)))}, 가장 작은 차 ${f2(Math.min(...rows.map((r) => r.d)))}, 가장 덜 간 라인맨 ${f2(Math.min(...rows.map((r) => r.min)))}. 못 채운 칸: ${rows.filter((r) => !r.ok).map((r) => r.cell).join(", ") || "없음"}`);
  }
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/reach.ts")) { if (has("cells")) cells(); else real(); }
