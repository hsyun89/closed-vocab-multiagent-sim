// N50의 M2: A(스냅의 자리의 흔들림) 위에서 남은 그림의 민감도가 어디서 오는가. 큰 칸 여덟에서 그림마다, 시드마다 무엇이 갈렸는지 적는다.
//   simulateRun은 붙음과 맡음을 돌려주지 않으므로 같은 차례의 고리를 여기 옮겨 적었다 (기본값의 규칙만: contactKind any, chip 없음). 시드마다 simulateRun의 야드와 비트까지 같은지 --check로 본다.
// 재기: node src/run_trace.ts --run --cells=1,2,.. --from=0 --drawings=20 --seeds=300 --arm=base|frozen --snap-spread=0.133 [--check] --out=파일
// 풀러가 끝의 수비수에게 붙는가 (N51): node src/run_trace.ts --touch --cells=28,32,34,43 --drawings=40 --seeds=100 [--snap-spread=0.133 --pull-standoff=0.778 등]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Play, Vec } from "./types.ts";
import { rng } from "./protection.ts";
import { loadLimits } from "./sim.ts";
import { assignSchemeBlocks, claimedBy, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, lineEdges, ruleOverrides, simulateRun, stepCarrier, stepRunDefender, stepSchemeBlocker, type BlockState, type Mover, type RunDefender, type RunInput, type RunRule } from "./run.ts";
import { runInputOf, snapArg, type RunPlayOptions } from "./runplay.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } from "./bundle.ts";
import { redrawn } from "./redraw.ts";

const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
const d2 = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
/** 시드 하나에서 적는 것. 수비수의 모음은 비트마스크. 첫 접촉이 없으면 끝까지를 본다. */
export interface Rec { y: number; cx: number | null; eng: number; brush: number; shed: number; el: number; er: number; tgt: number[]; met: number[]; hit: number[]; touch: number; ct: number | null }
export function traced(inp: RunInput, rule: RunRule, duration: number, random: () => number, dt = 0.02, see?: (t: number, ds: RunDefender[], bpos: Vec[], plan: BlockState[]) => void): Rec {
  if (rule.contactKind || rule.chip !== undefined || rule.engageAssignedOnly || rule.lbHoldQ || rule.edgeStandoffQ || rule.contactQ) throw new Error("기본값의 규칙만");
  const sub = Math.round(0.1 / dt), hand = inp.carrierScript.length - 1;
  const c: Mover = { pos: { ...inp.carrierScript[0] }, vel: { x: 0, y: 0 }, lim: inp.carrierLim };
  const bs: Mover[] = inp.blockers.map((b) => ({ pos: { ...b.pos }, vel: { x: 0, y: 0 }, lim: b.lim }));
  const ds: RunDefender[] = inp.defenders.map((d) => ({ pos: { ...d.pos }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls, shedAfter: rule.shedRate > 0 ? -Math.log(1 - random()) / rule.shedRate : undefined }));
  const e = lineEdges(inp.planFrom?.blockers ?? inp.blockers.map((b) => b.pos), inp.planFrom?.defenders ?? inp.defenders.map((d) => d.pos)); if (rule.edgeOne) for (const j of [e.left, e.right]) if (j >= 0) ds[j].edge = true;
  const sr = inp.schemeRule ?? DEFAULT_SCHEME_RULE;
  const plan: BlockState[] = assignSchemeBlocks(bs.map((b, i) => ({ pos: inp.planFrom?.blockers[i] ?? b.pos, role: inp.blockers[i].role ?? { scheme: "man", dir: 1 } })), ds.map((d, i) => ({ pos: inp.planFrom?.defenders[i] ?? d.pos, cls: d.cls })), sr);
  if (inp.planFrom) plan.forEach((st, i) => { st.home = { ...bs[i].pos }; });
  const claimed = plan.map((_, i) => claimedBy(plan, i)), movers = plan.map((st, i) => (st.role.pull || st.role.kind === "lead" ? i : -1)).filter((i) => i >= 0);
  const r: Rec = { y: 0, cx: null, eng: 0, brush: 0, shed: 0, el: e.left, er: e.right, tgt: plan.map((s) => s.target), met: movers.map(() => -1), hit: movers.map(() => -1), touch: -1, ct: null };
  let touching = 0;
  const finish = () => { r.y = c.pos.y; return r; };
  for (let k = 1; k <= Math.round(duration / 0.1); k++) for (let j = 0; j < sub; j++) {
    const t = (k - 1) * 0.1 + (j + 1) * dt, was = { ...c.pos };
    if (k <= hand) { const a = inp.carrierScript[k - 1], b = inp.carrierScript[k], f = (j + 1) / sub; c.vel = { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }; c.pos = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }; }
    else stepCarrier(c, ds, rule, dt, inp.xMin, inp.xMax, touching > 0 ? rule.contactDrag : 1, undefined, inp.aim);
    if (r.cx === null && was.y < 0 && c.pos.y >= 0) r.cx = was.x + ((c.pos.x - was.x) * -was.y) / (c.pos.y - was.y) - SETUP.ballX;
    const bpos = bs.map((b) => b.pos), bvel = bs.map((b) => b.vel);
    for (const d of ds) stepRunDefender(d, t, c, bpos, rule, dt, bvel);
    if (r.ct === null) ds.forEach((d, q) => { if (d.free) r.shed |= 1 << q; if (!d.engaged) return; r.eng |= 1 << q; if (!plan.some((st, i) => st.target === q && d2(bpos[i], d.pos) < 1.5 * rule.contact)) r.brush |= 1 << q; });
    if (r.ct === null && see) see(t, ds, bpos, plan); // 첫 접촉까지의 0.02초마다 (읽기만 한다)
    const dpos = ds.map((d) => d.pos);
    bs.forEach((b, i) => stepSchemeBlocker(b, plan[i], t, dpos, claimed[i], c.pos, rule, sr, dt));
    if (r.ct === null) movers.forEach((i, m) => { if (r.met[m] < 0) r.met[m] = plan[i].target; if (r.hit[m] < 0) { let bd = rule.contact; ds.forEach((d, q) => { const s = d2(bs[i].pos, d.pos); if (s < bd) { bd = s; r.hit[m] = q; } }); } });
    if (k > hand) {
      const near = ds.map((d, q) => (!d.engaged && d2(d.pos, c.pos) <= rule.tackleRadius ? q : -1)).filter((q) => q >= 0); touching = near.length;
      if (touching > 0) { if (r.ct === null) { r.ct = +t.toFixed(2); r.touch = near.reduce((a, b) => (d2(ds[b].pos, c.pos) < d2(ds[a].pos, c.pos) ? b : a)); } if (random() < 1 - Math.exp(-rule.tackleRate * touching * dt)) return finish(); }
      if ((inp.xMin !== undefined && c.pos.x <= inp.xMin) || (inp.xMax !== undefined && c.pos.x >= inp.xMax)) return finish();
    }
  }
  return finish();
}
/** redraw.ts와 같은 차례의 칸 번호 */
export function cellsOf() { const out: { cell: number; f: string; concept: string; def: string; play: Play; defense: Play }[] = []; let cell = -1;
  for (const f of FORMATIONS) for (const c of CONCEPTS) { if (c.formations && !c.formations.includes(f)) continue; const play = runPlayOf(c, f);
    for (const d of DEFENSE_BUNDLE_V2.filter((x) => !x.heldOut)) { cell++; out.push({ cell, f, concept: c.name, def: d.id, play, defense: buildDefense(d, play, SETUP) }); } }
  return out; }
export interface CellRun { cell: number; f: string; concept: string; def: string; defenders: string[]; cls: string[]; blockers: string[]; movers: string[]; drawings: { g: number; recs: Rec[]; off: Record<string, Vec> }[] }

if (process.argv.includes("--run")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), want = arg("cells")!.split(",").map(Number), from = +(arg("from") ?? 0), G = +(arg("drawings") ?? 20), S = +(arg("seeds") ?? 300), arm = arg("arm") ?? "base", check = process.argv.includes("--check"), rule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() };
  const opt: RunPlayOptions = { setup: SETUP, limits: LIMITS, runRule: rule, schemeRule: { ...DEFAULT_SCHEME_RULE, shared: false }, ...(snapArg() ? { snapSpread: snapArg() } : {}) };
  const out: CellRun[] = []; let bad = 0, n = 0;
  for (const c of cellsOf().filter((x) => want.includes(x.cell))) {
    const ref = runInputOf(c.play, c.defense, opt), planFrom = arm === "frozen" ? { blockers: ref.input.blockers.map((b) => b.pos), defenders: ref.input.defenders.map((d) => d.pos) } : undefined;
    const row: CellRun = { cell: c.cell, f: c.f, concept: c.concept, def: c.def, defenders: c.defense.formation.players.map((p) => p.slot), cls: ref.input.defenders.map((d) => d.cls), blockers: ref.blockers.map((b) => b.slot), movers: ref.blockers.filter((_, i) => { const r = ref.input.blockers[i].role!; return r.pull || r.kind === "lead"; }).map((b) => b.slot), drawings: [] };
    for (let g = from; g < from + G; g++) {
      const r = rng((((c.cell + 1) * 1000003 + g) * 2654435761 + 31) >>> 0), o = redrawn(c.play, 0.1, r), d = redrawn(c.defense, 0.1, r), base = runInputOf(o, d, opt).input, off: Record<string, Vec> = {};
      ref.blockers.forEach((b, i) => { off[b.slot] = { x: base.blockers[i].pos.x - ref.input.blockers[i].pos.x, y: base.blockers[i].pos.y - ref.input.blockers[i].pos.y }; }); row.defenders.forEach((s, i) => { off[s] = { x: base.defenders[i].pos.x - ref.input.defenders[i].pos.x, y: base.defenders[i].pos.y - ref.input.defenders[i].pos.y }; });
      const recs: Rec[] = [];
      for (let k = 0; k < S; k++) { const seed = 1_000_000 + g * S + k, { input } = runInputOf(o, d, { ...opt, seed }), inp = planFrom ? { ...input, planFrom } : input, rec = traced(inp, rule, 12, rng(seed)); n++; if (check && simulateRun(inp, rule, 12, rng(seed)).gain !== rec.y) bad++; recs.push(rec); }
      row.drawings.push({ g, recs, off });
    }
    out.push(row);
  }
  if (check) console.log(`simulateRun과 다른 시드 ${bad} / ${n}`);
  writeFileSync(arg("out")!, JSON.stringify(out));
}

if (process.argv.includes("--touch")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), G = +(arg("drawings") ?? 40), S = +(arg("seeds") ?? 100), rule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() };
  const opt: RunPlayOptions = { setup: SETUP, limits: LIMITS, runRule: rule, schemeRule: { ...DEFAULT_SCHEME_RULE, shared: false }, ...(snapArg() ? { snapSpread: snapArg() } : {}) }, med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  for (const c of cellsOf().filter((x) => arg("cells")!.split(",").includes(String(x.cell)))) {
    const ref = runInputOf(c.play, c.defense, opt), q = c.defense.formation.players.findIndex((p) => p.slot === "SDE"), b = ref.blockers.findIndex((p) => p.slot === "LG"), near: number[] = [], tOn: number[] = [], tHit: number[] = []; // tOn: SDE가 처음 붙은 때, tHit: 붙지 않은 시드에서 볼캐리어가 처음 닿은 때
    let late = 0, sdeHit = 0, on = 0, own = 0, bad = 0, y = 0;
    for (let g = 0; g < G; g++) { const r = rng((((c.cell + 1) * 1000003 + g) * 2654435761 + 31) >>> 0), o = redrawn(c.play, 0.1, r), d = redrawn(c.defense, 0.1, r);
      for (let k = 0; k < S; k++) { const seed = 1_000_000 + g * 300 + k, { input } = runInputOf(o, d, { ...opt, seed }); let m = Infinity, mt = 0, ft = -1, mine = false;
        const rec = traced(input, rule, 12, rng(seed), 0.02, (t, ds, bp, plan) => { const s = d2(bp[b], ds[q].pos); if (s < m) { m = s; mt = t; } if (ft < 0 && ds[q].engaged) ft = t; if (plan[b].target === q) mine = true; });
        near.push(m); y += rec.y; if ((rec.eng >> q) & 1) { on++; tOn.push(ft); } else if (rec.ct !== null) { tHit.push(rec.ct); if (rec.ct - mt < 0.1) late++; if (rec.touch === q) sdeHit++; } if (mine) own++; if (k < 5 && simulateRun(input, rule, 12, rng(seed)).gain !== rec.y) bad++; } }
    const n = G * S; console.log(`칸 ${c.cell} ${c.f} ${c.concept} 대 ${c.def}: LG가 SDE를 맡음 ${(100 * own / n).toFixed(0)}%, SDE가 첫 접촉까지 한 번이라도 붙음 ${(100 * on / n).toFixed(0)}%, LG와 가장 가까운 거리의 중앙값 ${med(near).toFixed(2)}, 평균 ${(y / n).toFixed(2)}야드; 붙은 때의 중앙값 ${med(tOn).toFixed(2)}초, 붙지 않은 시드의 첫 접촉 ${med(tHit).toFixed(2)}초 (SDE가 닿음 ${(100 * sdeHit / tHit.length).toFixed(0)}%, LG가 다가가는 중에 닿음 ${(100 * late / tHit.length).toFixed(0)}%) (simulateRun과 다른 시드 ${bad} / ${5 * G})`);
  }
}
