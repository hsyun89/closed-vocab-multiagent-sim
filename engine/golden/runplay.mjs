// runplay.ts와 redraw.ts의 답을 적는다 (tests/golden_runplay.rs가 견준다). 검증용 수비(heldOut)는 쓰지 않는다.
// 부르기: node --import file:///…/engine/golden/same_math.mjs engine/golden/runplay.mjs <나올 파일>
import { readFileSync, writeFileSync } from "node:fs";
const at = (p) => new URL(`../../sim/src/${p}`, import.meta.url), file = (p) => new URL(`../../${p}`, import.meta.url);
const { fileURLToPath } = await import("node:url");
const { rng } = await import(at("protection.ts")), { loadLimits, POSITION_GROUP } = await import(at("sim.ts")), { STEER } = await import(at("coverage.ts"));
const { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides, simulateRun } = await import(at("run.ts"));
const { defClass, legacyHandoffScript, HANDOFF_TIME, HANDOFF_ACCEL, snapArg, snapJitter, nearestToAim, runInputOf, simulateRunPlay, blockRoles } = await import(at("runplay.ts"));
const { redrawn, drawingsOf, cellS2, sensitivity } = await import(at("redraw.ts")), { resolveAlignments } = await import(at("field.ts"));
const { buildDefense, CONCEPTS, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } = await import(at("bundle.ts"));

const LIMITS = loadLimits(fileURLToPath(file("params/l0_kinematics.json"))), SETUP = { ballX: 160 / 6, losY: 30 };
const SETUPS = [SETUP, SETUP, SETUP, { ballX: 70.75 / 3, losY: 55.3 }, { ballX: 29.75, losY: 10 }, { ballX: 25.1, losY: 97.4 }, { ballX: 6, losY: 40 }];
const r = rng(20261231), pick = (a) => a[Math.floor(r() * a.length)], has = (p) => r() < p, range = (a, b) => a + (b - a) * r(), int = (a, b) => Math.floor(range(a, b + 1));
const cases = [], add = (fn, args, out) => cases.push({ fn, ...args, out });
/** 답이나 오류의 글. 자바스크립트가 스스로 낸 오류(TypeError)는 글을 견주지 않는다. */
const res = (f) => { try { return f(); } catch (e) { return e.constructor === Error ? { error: e.message } : { crash: true }; } };

// ---- 작전 ----
const plays = {}, off = [], ex = [], def = [];
for (const f of ["inside_zone", "outside_zone", "power", "counter", "iso"]) { plays[f] = JSON.parse(readFileSync(file(`examples/${f}.json`), "utf8")); ex.push(f); }
for (const f of ["slant_flat", "four_verticals"]) plays[f] = JSON.parse(readFileSync(file(`examples/${f}.json`), "utf8"));
const exDef = ["defense_cover2", "defense_cover3", "defense_man_free"]; for (const f of exDef) plays[f] = JSON.parse(readFileSync(file(`examples/${f}.json`), "utf8"));
for (const f of FORMATIONS) for (const c of CONCEPTS) if (!c.formations || c.formations.includes(f)) for (const dir of [1, -1]) for (const gun of f === "gun_2x2" ? ["across", "play_side"] : ["across"]) { const k = `${c.name}/${f}/${dir}/${gun}`; plays[k] = runPlayOf(c, f, dir, gun); off.push(k); }
const specs = [...DEFENSE_BUNDLE, ...DEFENSE_BUNDLE_V2].filter((d) => !d.heldOut);
/** 상대에 맞춰 세운 묶음의 수비, 또는 예제의 수비 (상대에 그 번호가 없으면 오류가 난다. 그것도 견준다). */
const defFor = (o, d) => { if (typeof d === "string") return d; const k = `${d.id}|${o}`; plays[k] ??= buildDefense(d, plays[o], SETUP); return k; };

// ---- 선택 ----
const FLAGS = ["--no-lane", "--lane=off", "--lane=inside", "--lane=inside:1", "--lane=inside:0.3:blind", "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,0.4", "--no-edge", "--edge-one", "--edge-follow", "--edge-contain=0.6", "--edge-standoff=3", "--edge-standoff-q=1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6", "--edge-go=1.4", "--box-back", "--no-box-back", "--box-back=depth", "--box-back=0.3,5.5",
  "--w-aim=0", "--w-aim=2", "--aim-kind=lane", "--aim-kind=line", "--aim-cap=4", "--aim-hole=1", "--front-hold=0.5", "--contact=mine", "--contact=brush", "--contact=pick", "--brush-slow=0.6", "--chip=2", "--chase-through", "--lb-hold=3.5", "--lb-hold-q=2,2.5,3,3.5,4,4,4.5,5,5,6,7", "--lb-gap=1", "--lb-go=1.2", "--contact-q=0.5,0.6,0.7,0.8,0.9,1,1.1,1.2,1.3,1.5,2",
  "--pull-standoff=0.5", "--pull-gain=5", "--pull-meet=3", "--seven=5.5,0.4,2,0.5,0.9,1.2,1.5", "--shed-rate=0", "--standoff=1.2"];
const KICK = [[], [], [], ["--kick"], ["--kick=help"], ["--kick=k3"], ["--reach=1,5"], ["--reach=0.8,4.5,2,0.1"], ["--wide-zone=0.7,5"], ["--reach=0.6,3", "--wide-zone=0.5,6", "--kick"], ["--wr-climb"], ["--wr-release"], ["--no-wr-release"], ["--wr-climb=1.5,3", "--kick=k3"]];
const SPREADS = ["lateral", "all", "none", "n30", "n30_all"], N31 = { x: 0.133, y: 0.133 };
const policy = (c, ds, bs, x0, x1) => 0.4 * Math.sin(c.pos.x + ds[0].pos.y - bs[0].x) + (ds[1].engaged ? 0.1 : 0) + 0.001 * (x1 + x0);
/** o: JSON으로 적는 선택. 이름은 RunPlayOptions와 같고, argv와 extra는 규칙, scheme은 스킴의 규칙. */
const randomOptions = () => ({ setup: pick(SETUPS), duration: has(0.85) ? 12 : pick([2, 5, 8]), ...(has(0.9) ? { seed: has(0.95) ? int(0, 3000000) : 4294967295 + int(1, 1e6) } : {}),
  ...(has(0.4) ? { argv: Array.from({ length: int(1, 3) }, () => pick(FLAGS)) } : {}), ...(has(0.05) ? { extra: { turnStep: pick([2.5, 5]) } } : {}), ...(has(0.05) ? { extra: { engageAssignedOnly: true } } : {}),
  ...(has(0.5) ? { scheme: { shared: has(0.5), argv: pick(KICK) } } : {}), ...(has(0.12) ? { schemeBlocking: has(0.1) } : {}), ...(has(0.12) ? { handoffAccel: pick([HANDOFF_ACCEL, 0.5, 1, 0]) } : {}), ...(has(0.12) ? { handoff: "n21" } : {}), ...(has(0.12) ? { noAim: has(0.9) } : {}),
  ...(has(0.4) ? { handoffSpread: pick(SPREADS) } : {}), ...(has(0.3) ? { snapSpread: pick([N31, { x: 0.5, y: 0.1 }, { x: 0, y: 1 }, { x: 0, y: 0 }]) } : {}), ...(has(0.15) ? { leaveAim: has(0.95) } : {}), ...(has(0.05) ? { policy: true } : {}) });
const ruleOf = (o) => ({ ...DEFAULT_RUN_RULE, ...ruleOverrides(o.argv ?? []), ...(o.extra ?? {}) }), schemeOf = (s) => ({ ...DEFAULT_SCHEME_RULE, shared: s.shared, ...schemeOverrides(s.argv) });
const optOf = (o) => { const { argv, extra, scheme, policy: p, steer, goalY, ...rest } = o; return { ...rest, limits: LIMITS, ...(argv || extra ? { runRule: ruleOf(o) } : {}), ...(scheme ? { schemeRule: schemeOf(scheme) } : {}), ...(p ? { carrierPolicy: policy } : {}) }; };

// ---- 플레이 전체 ----
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const hash = (traces) => { let a = 2166136261, b = 5381; const eat = (x) => { f64[0] = x + 0; for (const w of u32) { a = Math.imul(a ^ w, 16777619); b = Math.imul(b, 33) + w ^ (b >>> 15); } }; for (const p of traces) for (const f of p.frames) { eat(f.t); eat(f.pos.x); eat(f.pos.y); eat(f.speed); } return [a >>> 0, b >>> 0]; };
const summary = (q, full) => { const all = [...q.players, ...q.defenders]; return { setup: q.setup, dt: q.dt, carrier: q.carrier, handoffTime: q.handoffTime, gain: q.gain, endTime: q.endTime, ended: q.ended, contactTime: q.contactTime ?? null, contactGain: q.contactGain ?? null, names: [q.players, q.defenders].map((a) => a.map((p) => [p.slot, p.position, p.label ?? null])), frames: all.map((p) => p.frames.length), hash: hash(all), ...(full ? { full: all.map((p) => p.frames.map((f) => [f.t, f.pos.x, f.pos.y, f.speed])) } : {}) }; };
const redraw = (o, d, x) => { const g = rng(x.seed); return [redrawn(o, x.by, g), redrawn(d, x.by, g, undefined, o)]; };
let count = 0; const tally = {};
const play = (o, d, opt, move) => { const full = count++ % 40 === 0; STEER.noOvershoot = !!opt.steer;
  const out = res(() => { const [a, b] = move ? redraw(plays[o], plays[d], move) : [plays[o], plays[d]]; return summary(simulateRunPlay(a, b, optOf(opt)), full); });
  STEER.noOvershoot = false; tally[out.ended ?? "error"] = (tally[out.ended ?? "error"] ?? 0) + 1; add("play", { off: o, def: d, opt, ...(move ? { move } : {}) }, out); };
const moves = () => has(0.4) ? { seed: int(0, 1e9), by: pick([0.1, 0.1, 0.5, 2]) } : undefined;
for (const o of [...off, ...ex]) for (const d of [...specs, ...exDef]) {
  const k = defFor(o, d); play(o, k, { setup: SETUP, duration: 12, seed: int(0, 1e6) }); play(o, k, { setup: SETUP, duration: 12 });
  for (let i = 0; i < 2; i++) play(o, k, randomOptions(), moves());
}
// 선택을 하나씩만 켠 것
const ONE = [{ handoff: "n21" }, { noAim: true }, { handoff: "n21", noAim: true }, { handoffAccel: 0.35 }, { handoffAccel: 1 }, ...SPREADS.map((s) => ({ handoffSpread: s })), { snapSpread: N31 }, { leaveAim: true }, { schemeBlocking: false }, { scheme: { shared: true, argv: [] } }, ...KICK.slice(3).map((argv) => ({ scheme: { shared: false, argv } })), ...FLAGS.map((f) => ({ argv: [f] })), { extra: { turnStep: 2.5 } }, { policy: true }, { steer: true }, { steer: true, handoffAccel: 0.35 }];
for (const one of ONE) for (let i = 0; i < 16; i++) { const o = pick([...off, ...ex]); play(o, defFor(o, pick(specs)), { setup: SETUP, duration: 12, seed: int(0, 1e6), ...one }); }
play("slant_flat", "defense_cover2", { setup: SETUP, duration: 12 }); play("power", "inside_zone", { setup: SETUP, duration: 12 });

// ---- run.ts의 입력. 작전을 여러 모양으로 망가뜨려 본다 ----
const roleOut = (q) => ({ scheme: q.scheme, dir: q.dir, wide: !!q.wide, slot: q.slot ?? null, pull: !!q.pull, noFront: !!q.noFront, kind: q.kind ?? null, aimX: q.aimX ?? null });
const inputOut = (s, o) => { const i = s.input, rule = ruleOf(o), q = simulateRun(o.goalY === undefined ? i : { ...i, goalY: o.goalY }, rule, 12, o.seed === undefined ? undefined : rng(o.seed));
  return { script: i.carrierScript, lim: i.carrierLim, blockers: i.blockers.map((b) => ({ pos: b.pos, lim: b.lim, role: roleOut(b.role) })), defenders: i.defenders, xMin: i.xMin, xMax: i.xMax, aim: i.aim ?? null, leave: i.leave === undefined || i.leave < 0 ? null : i.leave, lane: { ...i.lane, seed: i.lane.seed ?? null }, hasScheme: !!i.schemeRule, carrier: s.carrier.slot, blockerNames: s.blockers.map((p) => p.slot), idle: s.idle.map((p) => p.slot), idlePos: s.idlePos, run: [q.gain, q.endTime, q.ended] }; };
const ANCHORS = ["ball", "hash_left", "hash_right", "numbers_left", "numbers_right", "sideline_left", "sideline_right"], POSITIONS = [...Object.keys(POSITION_GROUP)];
const TASKS = () => pick([{ kind: "block", scheme: pick(["man", "inside_zone", "outside_zone", "power", "counter", "lead", "pass"]), ...(has(0.85) ? { direction: pick(["left", "right", "right", "none"]) } : {}) }, { kind: "route", label: "go", shape: { stem: { depth: 10 } } }, { kind: "rush" }]);
function wreck(o, d) {
  const carry = () => o.assignments.find((a) => a.task.kind === "carry"), p = () => pick(o.formation.players), q = () => pick(d.formation.players);
  const HOW = [() => { p().position = pick(POSITIONS); }, () => { q().position = pick(POSITIONS); }, () => { pick(o.assignments).task = TASKS(); }, () => { pick(o.assignments).task = TASKS(); }, () => { o.assignments.push({ slot: p().slot, task: TASKS() }); }, () => { o.assignments.splice(int(0, o.assignments.length - 1), 1); },
    () => { o.formation.players = o.formation.players.filter((x) => x.position !== "QB"); }, () => { const a = p().align; a.dx += range(-1, 1); a.dy += range(-3, 1); }, () => { const a = q().align; a.dx += range(-3, 3); a.dy += range(-3, 3); }, () => { const c = carry(); if (c) { if (has(0.5)) delete c.task.allowCutback; else c.task.allowCutback = has(0.5); } },
    () => { const c = carry(); if (c) c.task.aimPoint = { anchor: pick(ANCHORS), dx: range(-5, 5), dy: range(-2, 3) }; }, () => { const c = carry(); if (c) c.task.aimPoint = { anchor: "slot", anchorSlot: p().slot, dx: range(-3, 3), dy: range(-1, 1) }; }, () => { const c = carry(); if (c) delete c.task.aimPoint; },
    () => { for (const a of o.assignments) if (a.task.kind === "block" && has(0.5)) a.task.direction = pick(["left", "right"]); }, () => { const s = pick(["inside_zone", "outside_zone", "power", "counter"]), dir = pick(["left", "right"]); for (const a of o.assignments) if (a.task.kind === "block") { a.task.scheme = s; a.task.direction = dir; } }, () => { const c = carry(); if (c) c.slot = p().slot; }];
  const BAD = [() => { p().position = "K"; }, () => { q().position = "LS"; }, () => { d.side = "offense"; }, () => { const c = carry(); if (c) c.slot = "없음"; }, () => { o.assignments.push({ slot: "없음", task: TASKS() }); }, () => { const c = carry(); if (c) c.task.aimPoint = pick([{ anchor: "opponent", opponent: "R1", dx: 0, dy: 0 }, { anchor: "slot", dx: 0, dy: 0 }, { anchor: "slot", anchorSlot: "없음", dx: 0, dy: 0 }]); },
    () => { q().align = { anchor: "opponent", opponent: pick(["R1", "L1", "B1", "R9"]), dx: 1, dy: 5 }; }, () => { q().align = { anchor: "opponent", dx: 1, dy: 5 }; }, () => { p().align = { anchor: "slot", anchorSlot: p().slot, dx: 0, dy: -1 }; }, () => { p().align = { anchor: "slot", dx: 0, dy: -1 }; }, () => { q().align = { anchor: "slot", anchorSlot: "없음", dx: 0, dy: -1 }; }];
  for (let i = int(0, 4); i > 0; i--) pick(HOW)(); if (has(0.25)) pick(BAD)();
}
const errors = {};
for (let i = 0; i < 3500; i++) {
  const o = pick([...off, ...ex]), a = structuredClone(plays[o]), b = structuredClone(plays[has(0.3) ? pick(exDef) : defFor(o, pick(specs))]); wreck(a, b);
  const opt = { ...randomOptions(), ...(has(0.4) ? { leaveAim: true } : {}), ...(has(0.3) ? { goalY: pick([0.5, 2, 5, 12]) } : {}) }; delete opt.policy;
  const out = res(() => inputOut(runInputOf(a, b, optOf(opt)), opt)), kind = out.crash ? "crash" : out.error?.replace(/^.*?(정렬|상대|운동|겨냥점|수비 작전|carry|anchor)/, "$1").slice(0, 8) ?? "ok"; errors[kind] = (errors[kind] ?? 0) + 1;
  add("input", { off: a, def: b, opt }, out);
  add("roles", { play: a, setup: opt.setup, schemeBlocking: i % 7 > 0 }, res(() => { const m = blockRoles(a, resolveAlignments(a, opt.setup), opt.setup, i % 7 > 0); return Object.fromEntries([...m].map(([k, v]) => [k, roleOut(v)])); }));
}

// ---- 다시 그린 그림 ----
for (let i = 0; i < 4000; i++) {
  const o = pick([...off, ...ex]), d = has(0.4) ? pick(exDef) : defFor(o, pick(specs)), seed = int(0, 1e9), by = pick([0, 0.1, 0.1, 0.5, 3]), moved = pick([null, null, [], ["F"], ["F", "C", "FS"]]), offense = has(0.85), g = rng(seed), pickSlot = moved ? (s) => moved.includes(s) : undefined;
  add("redrawn", { off: o, def: d, seed, by, moved, offense }, res(() => { const a = redrawn(plays[o], by, g, pickSlot), b = redrawn(plays[d], by, g, pickSlot, offense ? plays[o] : undefined); return [a, b, g()]; }));
}
const cells = [], ARMS = ["base", "no_spread", "frozen", "fine", "steer", "back", "offense", "defense"], argv0 = process.argv;
for (let i = 0; i < 48; i++) {
  const o = pick(off), d = defFor(o, pick(specs.filter((s) => s.id[0] === "E"))), arm = ARMS[i % 8], cell = int(0, 200), drawings = int(2, 4), seeds = int(2, 8), by = pick([0.1, 0.1, 0.4]), snap = has(0.3) ? N31 : undefined, over = has(0.3) ? [pick(FLAGS)] : [], shared = has(0.4), scheme = pick(KICK);
  process.argv = [...argv0, ...scheme]; const ds = drawingsOf(plays[o], plays[d], cell, drawings, seeds, arm, by, snap, ruleOverrides(over), shared); process.argv = argv0; STEER.noOvershoot = false; cells.push(ds);
  add("drawings", { off: o, def: d, cell, drawings, seeds, arm, by, snap: snap ?? null, over, shared, scheme }, { ds, s2: cellS2(ds) });
}
add("sensitivity", { cells }, sensitivity(cells));
for (let i = 0; i < 2000; i++) { const cs = Array.from({ length: int(0, 6) }, () => Array.from({ length: int(1, 12) }, () => ({ n: int(1, 300), mean: range(-2, 9), var: range(0, 60), loss: r() }))); add("sensitivity", { cells: cs }, { ...sensitivity(cs), s2: cs.map(cellS2) }); }

// ---- 작은 것 ----
for (const p of [...POSITIONS, "K", ""]) add("def_class", { position: p }, defClass(p));
add("const", {}, [HANDOFF_TIME, HANDOFF_ACCEL]);
for (const a of [[], ["--snap-spread=0.133"], ["--snap-spread="], ["--snap-spread= .5 "], ["--snap-spread=1e-1"], ["--snap-spread=-1"], ["--snap-spread=abc"], ["--snap-spread=nan"], ["--snap-spread=inf"], ["--snap-spread=0x10"], ["--snap-spread=0x"], ["--snap-spread=-0"], ["--snap-spread=1.2.3"], ["--snap-spread=0"], ["--snap-spread"], ["x", "--snap-spread=2", "--snap-spread=3"]]) add("snap_arg", { argv: a }, res(() => snapArg(a) ?? null));
for (let i = 0; i < 400; i++) { const spread = { x: range(0, 1), y: range(0, 1) }, seed = has(0.1) ? 4294967295 + i : int(0, 1e7), j = snapJitter(spread, seed); add("snap_jitter", { spread, seed }, Array.from({ length: 44 }, j)); }
for (let i = 0; i < 1500; i++) { const start = { x: range(5, 48), y: range(-9, -1) }, aim = has(0.03) ? { ...start } : { x: start.x + range(-12, 12), y: range(-1, 2) }, lim = LIMITS[pick(Object.keys(LIMITS))], accel = range(0, 1.2), argv = has(0.3) ? ["--seven=5.5,0.4,2,0.5,0.8,1.2,1.5"] : []; add("legacy", { start, aim, lim, accel, argv }, legacyHandoffScript(start, aim, lim, ruleOf({ argv }), accel)); }
for (let i = 0; i < 1000; i++) { const ds = Array.from({ length: int(0, 11) }, () => ({ x: int(10, 40) / 2, y: int(0, 12) / 2 })), x = int(20, 80) / 4, j = nearestToAim(ds, x); add("nearest", { ds, x }, j < 0 ? null : j); }

const kinds = {}; for (const c of cases) kinds[c.fn] = (kinds[c.fn] ?? 0) + 1;
console.log(kinds, tally, errors);
writeFileSync(process.argv[2], `{"plays":\n${JSON.stringify(plays)},\n"cases":[\n${cases.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
