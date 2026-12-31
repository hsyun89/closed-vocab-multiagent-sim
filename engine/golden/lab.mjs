// run_lab.ts, gap.ts, aim_check.ts의 답을 적는다 (tests/golden_lab.rs가 견준다). 검증용 수비(heldOut)는 쓰지 않는다.
// 부르기: node --import file:///…/engine/golden/same_math.mjs engine/golden/lab.mjs <나올 파일>
//   RUN_SAMPLES가 없으면 지어낸 런 300개를 나올 파일 곁에 적어 쓴다 (lab.json). 있으면 실제 자료를 읽되 맞추는 절반만 쓴다 (lab_real.json. 견준 뒤에 지운다).
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const { fileURLToPath } = await import("node:url");
const at = (p) => new URL(`../../sim/src/${p}`, import.meta.url), OUT = process.argv[2], REAL = !!process.env.RUN_SAMPLES;
const { rng } = await import(at("protection.ts")), { resolveAlignments } = await import(at("field.ts")), { buildDefense, CONCEPTS, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2, FORMATIONS, formationPlayers } = await import(at("bundle.ts"));
const r = rng(20261231), pick = (a) => a[Math.floor(r() * a.length)], has = (p) => r() < p, range = (a, b) => a + (b - a) * r(), int = (a, b) => Math.floor(range(a, b + 1)), r2 = (x) => Math.round(x * 100) / 100;
const cases = [], add = (fn, args, out) => cases.push({ fn, ...args, out }), specs = [...DEFENSE_BUNDLE, ...DEFENSE_BUNDLE_V2].filter((d) => !d.heldOut);
const res = (f) => { try { return f(); } catch (e) { return e.constructor === Error ? { error: e.message } : { crash: true }; } };

// ---- 지어낸 런: 칸의 대형과 묶음의 수비를 흔들어 세우고, 저마다 목표로 달린다 ----
function made(n) {
  const samples = [], labels = [];
  for (let i = 0; i < n; i++) {
    const t = pick(FORMATIONS), strong = pick([1, -1]), players = formationPlayers(t, strong), wreck = has(0.25), setup = { ballX: range(20, 33), losY: 30 };
    const off = { formation: { players } }, def = buildDefense(pick(specs), off, setup), oAl = resolveAlignments(off, setup);
    const rename = (p) => (has(0.06) ? { T: "OT", G: "OG", RB: "HB", CB: "DB", SS: "S", ILB: "LB", TE: pick(["FB", "RB", "QB"]), DT: "NT" }[p] ?? p : p);
    const rel = (q, by) => ({ x: r2(q.x - setup.ballX + range(-by, by)), y: r2(q.y - 30 + range(-by, by)) }), by = wreck ? 0.9 : 0.15;
    const os = players.filter((p) => p.slot !== "QB" && p.slot !== "F").map((p) => ({ pos: rename(p.position), p: rel(oAl.get(p.slot), p.position === "WR" ? 1.5 : by) })), car = rel(oAl.get("F"), 0.4);
    const ds = def.formation.players.map((p) => ({ pos: rename(p.position), p: rel({ x: setup.ballX + p.align.dx, y: 30 + p.align.dy }, 0.5) }));
    if (has(0.06)) os[0].pos = "DT"; if (has(0.06)) ds[10].pos = pick(["DE", "MLB"]); if (has(0.1)) os.length = 9;
    const h = int(8, 15), end = h + (has(0.08) ? int(2, 9) : int(9, 45)), dir = pick([1, -1]), back = has(0.12), side = range(1, 8) * dir, paths = [...os, ...ds].map((q) => [q.p]), cp = [car]; let contact = null;
    const go = (p, to, sp) => { const dx = to.x - p.x, dy = to.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1, s = Math.min(sp * 0.1, d); return { x: r2(p.x + (dx / d) * s + range(-0.03, 0.03)), y: r2(p.y + (dy / d) * s + range(-0.03, 0.03)) }; };
    for (let k = 1; k <= end; k++) {
      const c = go(cp[k - 1], k <= h ? { x: side, y: -2.5 } : { x: side * 1.4, y: back ? -1 : 40 }, Math.min(5.5, 1 + k * 0.4)); cp.push(c);
      paths.forEach((p, j) => { const q = p[k - 1], o = j < os.length, near = o ? ds.map((_, m) => paths[os.length + m][k - 1]).reduce((a, b) => (Math.abs(b.x - q.x) + Math.abs(b.y - q.y) < Math.abs(a.x - q.x) + Math.abs(a.y - q.y) ? b : a)) : c; p.push(o ? go(q, near, 2.5) : k < 6 ? q : go(q, near, 3.2)); });
      if (contact === null && k > h && paths.slice(os.length).some((p) => Math.abs(p[k].x - c.x) + Math.abs(p[k].y - c.y) < 1.4)) contact = k;
    }
    if (has(0.03)) contact = 0;
    const path = (p) => p.map((q) => [q.y, q.x]), pos = has(0.08) ? pick(["QB", "WR"]) : pick(["RB", "RB", "RB", "HB", "FB"]);
    samples.push({ g: 2017090700 + ((i * 7) % 37), p: int(1, 5000), formation: t === "gun_2x2" ? pick(["SHOTGUN", "SHOTGUN", "PISTOL", null]) : pick(["SINGLEBACK", "I_FORM", null, "SHOTGUN"]), box: has(0.1) ? null : int(5, 9), handoff: h, contact, end, gain: r2(cp[end].y), to_goal: r2(range(2, 90)), left: r2(-setup.ballX), right: r2(160 / 3 - setup.ballX), carrier: { pos, path: path(cp) }, qb: null, offense: os.map((o, j) => ({ pos: o.pos, path: path(paths[j]) })), defense: ds.map((o, j) => ({ pos: o.pos, path: path(paths[os.length + j]) })) });
    if (!["RB", "HB", "FB"].includes(pos) || end - h < 8) continue;
    const scheme = has(0.08) ? null : pick(["zone", "zone", "zone", "gap", "gap", "other"]);
    labels.push({ g: samples.at(-1).g, scheme, ...(scheme ? { direction: has(0.05) ? 0 : dir, flow: r2(range(-5, 5)), pulls: has(0.8) ? [[int(0, 4), 0.4, 2.1], ...(has(0.3) ? [[int(0, 4), 0.5, 3]] : [])] : [] } : {}) });
  }
  return [samples, labels];
}
const near = (n) => OUT.replace(/\.json$/, `_${n}.json`);
if (!REAL) { const [s, l] = made(300); writeFileSync(near("samples"), JSON.stringify(s)); writeFileSync(near("labels"), JSON.stringify(l)); process.env.RUN_SAMPLES = near("samples"); process.env.RUN_LABELS = near("labels"); }
const L = await import(at("run_lab.ts")), G = await import(at("gap.ts")), { crossingX } = await import(at("aim_check.ts")), { mean } = await import(at("realroutes.ts"));
const { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides, simulateRun } = await import(at("run.ts"));

// ---- 읽기 ----
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const hash = (paths) => { let a = 2166136261, b = 5381; for (const p of paths) for (const q of p) for (const x of [q.x, q.y]) { f64[0] = x + 0; for (const w of u32) { a = Math.imul(a ^ w, 16777619); b = Math.imul(b, 33) + w ^ (b >>> 15); } } return [a >>> 0, b >>> 0]; };
const labPlay = (p) => ({ i: p.i, formation: p.s.formation, s: hash([[[p.s.g, p.s.p], [p.s.handoff, p.s.contact ?? -1], [p.s.end, p.s.gain], [p.s.to_goal, p.s.left], [p.s.right, p.s.box ?? -1]].map(([x, y]) => ({ x, y }))]), heldOut: p.heldOut, stop: p.stop, off: p.off.map((o) => [o.pos, o.ol, o.wr, o.lim.vMax]), def: p.def.map((d) => [d.pos, d.cls, d.lim.vMax]), hash: hash([p.car, ...p.off.map((o) => o.p), ...p.def.map((d) => d.p)]) });
const all = L.loadRunPlays("game"), fit = REAL ? all.filter((p) => !p.heldOut) : all, wide = L.wideZoneFlow(all.filter((p) => !p.heldOut)), every = (n, from = 0) => fit.filter((_, k) => k % n === from), ids = (set) => set.map((p) => p.i);
add("load", { split: "game", ids: ids(fit) }, { n: all.length, plays: fit.map(labPlay) });
{ const alt = L.loadRunPlays("alternate"), ok = alt.filter((p) => !REAL || !p.heldOut && !all[p.i].heldOut); add("load", { split: "alternate", ids: ids(ok) }, { n: alt.length, plays: ok.map(labPlay) }); }
for (const set of [all.filter((p) => !p.heldOut), every(3), every(7, 2)]) add("wide", { ids: ids(set) }, L.wideZoneFlow(set));

// ---- 규칙 ----
const FLAGS = ["--no-lane", "--lane=off", "--lane=inside", "--lane=inside:0.3:blind", "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,0.4", "--no-edge", "--edge-one", "--edge-follow", "--edge-contain=0.6", "--edge-standoff=3", "--edge-standoff-q=1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6", "--edge-go=1.4", "--box-back", "--box-back=depth", "--box-back=0.3,5.5", "--w-aim=0", "--w-aim=2", "--aim-kind=lane", "--aim-kind=line", "--front-hold=0.5",
  "--contact=mine", "--contact=brush", "--contact=pick", "--chip=2", "--chase-through", "--lb-hold=3.5", "--lb-hold-q=2,2.5,3,3.5,4,4,4.5,5,5,6,7", "--lb-gap=1", "--contact-q=0.5,0.6,0.7,0.8,0.9,1,1.1,1.2,1.3,1.5,2", "--pull-standoff=0.5", "--pull-gain=5", "--seven=5.5,0.4,2,0.5,0.9,1.2,1.5", "--standoff=1.2"];
const KICK = [[], [], ["--kick"], ["--kick=help"], ["--kick=k3"], ["--reach=1,5"], ["--reach=0.8,4.5,2,0.1"], ["--wide-zone=0.7,5"], ["--reach=0.6,3", "--wide-zone=0.5,6", "--kick"], ["--wr-climb"], ["--wr-release"], ["--no-wr-release"], ["--wr-climb=1.5,3", "--kick=k3"]], flags = (p = 0.7) => (has(p) ? Array.from({ length: int(1, 3) }, () => pick(FLAGS)) : []);
const ruleOf = (argv) => ({ ...DEFAULT_RUN_RULE, ...ruleOverrides(argv) }), schemeOf = (s) => ({ ...DEFAULT_SCHEME_RULE, shared: s.shared, ...schemeOverrides(s.argv) }), scheme = () => ({ shared: has(0.3), argv: pick(KICK) });
const policy = (c, ds, bs, x0, x1) => 0.4 * Math.sin(c.pos.x + ds[0].pos.y - bs[0].x) + (ds[1].engaged ? 0.1 : 0) + 0.001 * (x1 + x0);

// ---- 명령줄: 다른 프로세스에서 나란히 돌려 두고 끝에서 받는다 ----
const E = DEFENSE_BUNDLE_V2.filter((d) => !d.heldOut), cellsFile = near("cells"), short = near("short");
const RUNS = REAL ? [] : [["--fit-half", "--seeds=1"], ["--seeds=2", `--cells=${cellsFile}`], ["--fit-half", "--seeds=2", "--shared", "--kick=k3"], ["--seeds=0"], ["--fit-half", "--seeds=1", "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,0.4", "--no-edge", "--box-back=0.3,5.5"], ["--fit-half", "--seeds=1", "--aim-kind=lane", "--w-aim=2.5", "--lane=inside:0.3:blind"], ["--fit-half", "--seeds=1", "--no-lane", "--no-box-back", "--pursuit-speed=0.5,0.7,0.4", "--contact=pick", "--kick"], ["--lane=x"], ["--contact=x"], ["--seven=1"], { labels: short }];
if (!REAL) { writeFileSync(cellsFile, JSON.stringify({ cells: CONCEPTS.flatMap((c) => E.flatMap((d) => FORMATIONS.filter(() => has(0.85)).map((f) => ({ concept: c.name, defense: d.id, formation: f, mean: r2(range(0, 6)), loss: r2(r()) })))) })); writeFileSync(short, JSON.stringify(JSON.parse(readFileSync(near("labels"), "utf8")).slice(1))); }
const cli = RUNS.map((run, k) => new Promise((done) => {
  const argv = run.labels ? [] : run, file = near(`out${k}`), q = spawn(process.execPath, [...process.execArgv, "src/aim_check.ts", ...argv, `--out=${file}`], { cwd: fileURLToPath(new URL("../../sim", import.meta.url)), env: { ...process.env, ...(run.labels ? { RUN_LABELS: run.labels } : {}) } });
  let text = "", err = ""; q.stdout.setEncoding("utf8").on("data", (d) => { text += d; }); q.stderr.setEncoding("utf8").on("data", (d) => { err += d; });
  q.on("close", (code) => done([{ argv, ...(run.labels ? run : {}) }, code === 0 ? { text, json: readFileSync(file, "utf8") } : { error: (err.match(/^Error: (.*)$/m) ?? [, (() => { throw new Error(`aim_check ${argv.join(" ")}: 끝난 값 ${code}\n${err.slice(0, 1500)}`); })()])[1] }]));
}));

// ---- 런마다: 표시, 대형, 역할, 입력 ----
const role = (q) => ({ scheme: q.scheme, dir: q.dir, wide: !!q.wide, slot: q.slot ?? null, pull: !!q.pull, noFront: !!q.noFront, kind: q.kind ?? null, aimX: q.aimX ?? null });
const inputOut = (i) => i && { script: i.carrierScript, lim: i.carrierLim, blockers: i.blockers.map((b) => ({ pos: b.pos, lim: b.lim, role: b.role ? role(b.role) : null })), defenders: i.defenders, goalY: i.goalY, xMin: i.xMin, xMax: i.xMax, aim: i.aim ?? null, lane: i.lane ? { ...i.lane, seed: i.lane.seed ?? null } : null, hasScheme: !!i.schemeRule };
const outcome = (o) => ({ gain: o.gain, endTime: o.endTime, ended: o.ended, contactTime: o.contactTime ?? null, contactY: o.contactY ?? null, cross: crossingX(o.carrier), hash: hash([o.carrier, ...o.blockers, ...o.defenders]) });
const VS = [...G.VARIANTS, ...G.CARRIER_VARIANTS, ...G.V2_VARIANTS, ...G.V3_VARIANTS];
add("variants", {}, VS.map((v) => ({ ...v, aim: !!v.aim, spread: v.spread ?? null })));
for (const [k, pl] of fit.entries()) {
  const c = G.conceptOf(pl, wide), t = G.templateOf(pl), sc = G.realScene(pl), con = k % 4 === 0 ? CONCEPTS.flatMap((x) => [1, -1].map((dir) => ({ c: x, dir }))) : [];
  const five = sc.off.filter((s) => L.GROUP[s.pos] === "OL").length >= 2, tsc = t && G.templateScene(t, -pl.s.left), scene = (s) => ({ ...s, off: s.off.map((o) => [o.pos, o.p]) });
  add("play", { i: pl.i, wide }, { group: L.groupOf(pl, wide), line: L.lineOf(pl), roles: [[true], [false], [true, false], [false, true]].map(([s, nf]) => L.rolesOf(pl, { scheme: s, wide, noFront: nf }).map(role)), concept: c && [c.concept.name, c.dir], shotgun: G.isShotgun(pl), template: t, spec: G.specOf(pl)?.id ?? null, crossingX: crossingX(pl.car), crossAt: L.crossAt(pl.car, pl.s.handoff), scene: scene(sc), templateScene: tsc && scene(tsc),
    concepts: con.map(({ c: x, dir }) => [sc, ...(tsc ? [tsc] : [])].map((s) => ({ aim: five || s === tsc ? G.aimOf(s, x, dir) : null, roles: G.conceptRoles(s, x, dir).map(role) }))) });
  if (k % (REAL ? 12 : 4) === 0) for (const d of E) for (const s of tsc ? [sc, tsc] : [sc]) add("rule_defense", { i: pl.i, spec: d.id, template: s === tsc }, res(() => G.ruleDefense(d, s)));
  if (k % (REAL ? 4 : 1) === 0) for (const [j, v] of VS.entries()) {
    const seed = has(0.8) ? int(0, 1e6) : undefined, run = (k + j) % (REAL ? 5 : 3) === 0 ? { argv: flags(0.5), scheme: scheme() } : undefined, inp = res(() => G.inputOf(pl, v, wide, seed));
    add("input", { i: pl.i, wide, v: j, seed: seed ?? null, run }, { input: inp?.crash || inp?.error ? inp : inputOut(inp), run: run && inp?.carrierScript ? outcome(simulateRun({ ...inp, schemeRule: schemeOf(run.scheme) }, ruleOf(run.argv), 12, seed === undefined ? undefined : rng(seed))) : null });
  }
}

// ---- 부품 하나만 ----
const PARTS = ["defenders", "defenders", "defenders_late", "man", "blockers", "blockers", "carrier", "policy", "as_play"];
for (const [k, pl] of every(REAL ? 3 : 1).entries()) for (let m = 0; m < 3; m++) {
  const part = PARTS[(k + m * 3) % PARTS.length], argv = flags(), sr = scheme(), rule = ruleOf(argv); let out;
  if (part === "defenders") { const tap = []; const p = L.simDefenders(pl, rule, pl.stop, (n, ds) => tap.push([n, ds.filter((d) => d.engaged).length, ds.filter((d) => d.edge).length, ds.reduce((s, d) => s + (d.standoff ?? 0) + (d.lbDepth ?? 0) + (d.reach ?? 0) + (d.box ?? 0), 0)])); out = { hash: hash(p), n: p.map((q) => q.length), tap, err: p.map((q, i) => L.errPaths(q, pl.def[i].p)) }; }
  if (part === "defenders_late") { const p = L.simDefenders(pl, rule, pl.s.end); out = { hash: hash(p), n: p.map((q) => q.length) }; }
  if (part === "man") { const { paths, plan } = L.simBlockersMan(pl, rule); out = { hash: hash(paths), plan: plan.map((q) => (q < 0 ? null : q)) }; }
  if (part === "blockers") { const s0 = L.rolesOf(pl, { scheme: true, wide }), p = L.simBlockers(pl, rule, schemeOf(sr), s0); out = { hash: hash(p), last: p.map((q) => q.at(-1)) }; }
  if (part === "carrier") { const p = L.simCarrier(pl, rule); out = { path: p }; }
  if (part === "policy") { const p = L.simCarrierPolicy(pl, rule, policy); out = { path: p }; }
  if (part === "as_play") {
    const withRoles = has(0.8), seed = has(0.7) ? int(0, 1e6) : undefined, o = L.ruleRunFromSnap(rule, (q) => (withRoles ? L.rolesOf(q, { scheme: true, wide }) : []), schemeOf(sr))(pl, seed), q = L.simAsPlay(pl, o);
    add("as_play", { i: pl.i, wide, argv, scheme: sr, withRoles, seed: seed ?? null }, { run: outcome(o), play: q ? labPlay(q) : null }); continue;
  }
  add("part", { part, i: pl.i, wide, argv, scheme: sr }, out);
}

// ---- 묶음의 지표 ----
const late = (set) => set.filter((p) => p.stop > p.s.handoff), sets = REAL ? [every(12), every(18, 4), every(20, 1)] : [every(2), late(every(3, 1)), late(every(5, 2))]; // 앞의 묶음은 접촉이 0인 런 때문에 straight가 NaN이다
for (const [k, set] of sets.entries()) for (const argv of [[], ...Array.from({ length: 2 }, () => flags(1))]) {
  const rule = ruleOf(argv), sr = scheme(), contact = pick([0.9, 1.2, 1.6]);
  add("set", { ids: ids(set), wide, argv, scheme: sr, contact }, { def: ["", "front", "lb", "back"].map((c) => L.lossDef(rule, set, c || undefined)), late: L.lossDefLate(rule, set), blk: L.lossBlk(rule, set), car: [L.lossCar(rule, set), L.lossCar(rule, set, policy)], ol: [L.olError(set, (pl) => L.simBlockers(pl, rule, schemeOf(sr), L.rolesOf(pl, { scheme: true, wide }))), L.olError(set, L.stillPaths)],
    still: [L.stillError(set, (pl) => pl.off), L.stillError(set, (pl) => pl.def)], straight: L.straightCarrierError(set), own: L.ownContact(set, contact), shed: L.ownShedRate(set, contact), stats: L.ownStats(set, contact) });
  const small = set.filter((_, i) => i % 2 === k % 2).slice(0, 40), sim = L.ruleRunFromSnap(rule, (pl) => L.rolesOf(pl, { scheme: true, wide }), schemeOf(sr)), target = L.ownStats(set, contact), reps = int(1, 2), seeds = pick([[1], [1, 2, 3], [4, 9]]);
  add("full", { ids: ids(small), wide, argv, scheme: sr, contact, reps, seeds, target }, { full: L.lossFull(sim, small, reps), few: L.lossFull(sim, small.slice(0, 5), 1), own: L.lossOwnSim(sim, small, target, contact, reps), metrics: L.fullMetrics(sim, small, seeds) });
}

// ---- 작은 것 ----
for (const pos of ["C", "G", "T", "OT", "OG", "TE", "WR", "RB", "HB", "FB", "QB", "DE", "DT", "NT", "OLB", "ILB", "MLB", "LB", "CB", "DB", "FS", "SS", "S", "K", ""]) add("pos", { pos }, [L.GROUP[pos] ?? null, L.limOf(pos), L.clsOf(pos)]);
add("const", {}, [L.SEEDS12, G.REAL_SPEED_ACCEL]);
for (let i = 0; i < 2000; i++) {
  const n = int(1, 14), a = Array.from({ length: n }, () => (has(0.3) ? int(-3, 9) : range(-5, 20))), b = a.map((x) => x * range(-0.5, 1) + range(-3, 3));
  const p = Array.from({ length: int(2, 12) }, (_, k) => ({ x: r2(range(-9, 9)), y: r2(has(0.1) ? 0 : range(-5, 1) + k * 0.4) })), h = int(0, p.length - 1), k = int(0, p.length - 1), f = r();
  add("small", { a, b, p, h, k, f }, { qs: L.qs(a), corr: L.corr(a, b), crossAt: L.crossAt(p, h), crossingX: crossingX(p), vel: L.velAt(p, k), lerp: L.lerp(p, k, f), err: L.errPaths(p.slice(h), p, k <= h ? k : 0), dist: L.dist(p[0], p[1]), mean: mean(a), v: L.v([p[0].x, p[0].y]) });
}

for (const c of await Promise.all(cli)) add("cli", ...c);

const kinds = {}; for (const c of cases) kinds[c.fn] = (kinds[c.fn] ?? 0) + 1;
console.log(kinds);
writeFileSync(OUT, `{"files":\n${JSON.stringify({ samples: process.env.RUN_SAMPLES, labels: process.env.RUN_LABELS })},\n"cases":[\n${cases.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
