// passplay.ts와 aftercatch.ts의 정답표. engine/tests/golden_passplay.rs가 읽는다.
// node --import file:///D:/dev/closed-vocab-rust/engine/golden/same_math.mjs passplay.mjs <out.json>
// 작전은 examples/의 패스 넷과 수비 셋, 그것을 고친 것, 번들의 수비(러시만 있음. 검증용 E10~E12는 뺀다). 궤적은 한 줄의 해시로, 60번에 한 번은 그대로 적는다.
import { closeSync, openSync, readdirSync, writeSync } from "node:fs";
import { deepStrictEqual } from "node:assert";
import { fileURLToPath } from "node:url";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
const ts = (f) => import(new URL(`../../sim/src/${f}.ts`, import.meta.url).href), root = new URL("../../", import.meta.url), path = (r) => fileURLToPath(new URL(r, root));
const { simulatePassPlay } = await ts("passplay"), A = await ts("aftercatch"), Q = await ts("qb"), Z = await ts("zone"), E = await ts("passengine"), D = await ts("dropkinds");
const { DEFAULT_MAN_RULE } = await ts("coverage"), { DEFAULT_BALL_RULE } = await ts("ballreact"), { DEFAULT_RUSH_RULE, rng } = await ts("protection"), { DEFAULT_RULE } = await ts("tempo"), { loadLimits } = await ts("sim"), { loadPlay } = await ts("validate"), { buildDefense, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2 } = await ts("bundle");

// ---- 규칙: 이름마다 PassPlayOptions의 규칙 쪽
const over = (name, extra) => { const o = JSON.parse(extra), qb = name === "k" ? Q.DEFAULT_QB_RULE : name === "r" ? Q.qbCandidate() : E.sightRule(name); // engineOf의 "@"
  if (name === "k") return { qbRule: { ...qb, ...o.qb }, zoneRule: { ...Z.DEFAULT_ZONE_RULE, ...o.zone }, ...(o.ball ? { ballRule: { ...DEFAULT_BALL_RULE, ...o.ball } } : {}) };
  return { ...E.N39_PASS, qbRule: { ...qb, ...o.qb }, inBounds: 1, ...(o.zone ? { zoneRule: { ...Z.N39_ZONE_RULE, ...o.zone } } : {}), ...(o.after ? { afterCatchRule: { ...A.DEFAULT_AFTER_CATCH, ...o.after } } : {}), ...(o.man ? { manRule: { ...DEFAULT_MAN_RULE, ...o.man } } : {}), ...(o.ball ? { ballRule: { ...DEFAULT_BALL_RULE, ...o.ball } } : {}) }; };
const NAMED = { // engineOf의 이름. 아래에서 engineOf와 견준다
  default: {}, v: { qbRule: { ...Q.DEFAULT_QB_RULE, ...E.V_PASS.qb }, zoneRule: { ...Z.DEFAULT_ZONE_RULE, ...E.V_PASS.zone } }, n39: E.N39_PASS, q0: { ...E.N39_PASS, qbRule: Q.qbCandidate() }, r: { ...E.N39_PASS, qbRule: Q.qbCandidate(), inBounds: 1 },
  ...Object.fromEntries(["e1:0.5,1.5", "e1:1.25,1", "e2:1.2", "e3:1,1.5", "f1:1.5,0.5", "f2:2", "f3:1.5,1,1.25", "g:1.5,1,0.5", "g:1.25,0.75,0"].map((n) => [n, { ...E.N39_PASS, qbRule: E.sightRule(n), inBounds: 1 }])),
  ...Object.fromEntries(['{"sinkWidth":12,"sinkWeight":0.75,"sinkMax":8}', '{"matchFrom":1.5,"matchRate":2,"matchTop":9}'].map((n) => [n, { ...E.N39_PASS, qbRule: Q.qbCandidate(), inBounds: 1, zoneRule: { ...Z.N39_ZONE_RULE, ...JSON.parse(n) } }])),
  ...Object.fromEntries([["k", '{"zone":{"halfCushion":10,"deepGain":3},"qb":{"runNeed":2,"runFar":1,"manDeep":0.2}}'], ["k", '{"qb":{"runNeed":1.5,"runSkip":true}}'], ["k", '{"ball":{"arrive":0.3}}'], ["k", '{"ball":{"arrive":1,"keep":0.6,"arriveMan":2,"keepMan":0.8}}'], ["k", '{"ball":{"arriveMan":1.5},"qb":{"reactScatter":1.2}}'], ["k", '{"ball":{"arrive":0.8},"qb":{"reactScatter":1.2,"openDeep":0.5}}'], ["r", '{"zone":{"thirdCushion":5},"after":{"turnDelay":0.8,"keepSpeed":0.9}}'], ["r", '{"ball":{"gain":4,"reactionDelay":0.35,"breakRange":12},"man":{"closeGain":1.5,"closeDepth":0.2,"breakSlow":0.6,"breakTurn":30}}'], ["g:1.5,1,0.5", '{"after":{"keepSpeed":1.1},"qb":{"runNeed":99,"manNeed":0.5}}']].map(([b, o]) => [`${b}@${o}`, over(b, o)])),
};
const OTHER = { // 이름이 없는 옵션
  "--qb=n39": { qbRule: Q.qbArg(["--qb=n39"]) }, "--qb=base": { ...E.N39_PASS, qbRule: Q.qbArg(["--qb=base"]) }, "--qb=0.55,0.3": { ...E.N39_PASS, qbRule: Q.qbArg(["--qb=0.55,0.3"]) }, "--qb=0.45,0.3,1.5": { qbRule: Q.qbArg(["--qb=0.45,0.3,1.5"]) },
  "--no-drop-kinds": { dropKinds: D.dropArg(["--no-drop-kinds"]) }, "--no-rollout": { dropKinds: D.dropArg(["--no-rollout"]) }, noAfter: { afterCatchRule: false }, offBounds: { inBounds: false }, inBounds4: { inBounds: 4 },
  fake: { fakeRule: { hook: { step: 3, until: 1.5 }, flat: { step: 1, until: 0.9 } } }, runValues: { afterCatchRule: { catchDelay: 0.4, ...A.RUN_VALUES, turnDelay: 0, keepSpeed: 0 } },
  blind: { ...E.N39_PASS, qbRule: { ...Q.N39_QB_RULE, anticipate: false } }, blindP: { qbRule: { ...Q.DEFAULT_QB_RULE, anticipate: false, fieldCheck: false, pOpen: 0.6, readNoise: 0 } }, blindField: { qbRule: { ...Q.DEFAULT_QB_RULE, anticipate: false, reactScatter: 1.5 } },
  soft: { rushRule: { ...DEFAULT_RUSH_RULE, shedRate: { edge: 1.2, interior: 0.8, other: 1 }, pressureRadius: 3 } }, noShed: { rushRule: { ...DEFAULT_RUSH_RULE, shedRate: { edge: 0, interior: 0, other: 0 } } }, slowRelease: { rushRule: { ...DEFAULT_RUSH_RULE, setSpeed: { edge: 4, interior: 3.5, other: 4 } }, qbRule: { ...Q.DEFAULT_QB_RULE, pressureRelease: 0.6, openSeparation: 6, openDeep: 6 } },
  lastRead: { rushRule: { ...DEFAULT_RUSH_RULE, pressureRadius: 0, sackRadius: 0.5 }, qbRule: { ...Q.DEFAULT_QB_RULE, openSeparation: 9, openDeep: 9 } }, lastReadP: { rushRule: { ...DEFAULT_RUSH_RULE, pressureRadius: 0 }, qbRule: { ...Q.DEFAULT_QB_RULE, pOpen: 0.97, catchRadius: 2 } },
  tempo: { rule: { ...DEFAULT_RULE, reactionDelay: 0.1, cruiseAtKnot: [4, 6, 7, 8, 8.5] } },
  stop: { rule: { ...DEFAULT_RULE, stopTime: 1.6, settleLength: 0.3 } },
};
const rules = { ...NAMED, ...OTHER };

// ---- 작전
const clone = (x) => JSON.parse(JSON.stringify(x)), edit = (p, f) => { const q = clone(p); f(q); return q; }, qb = (p) => p.assignments.find((a) => a.task.kind === "pass").task, give = (p, slot, task) => { p.assignments.find((a) => a.slot === slot).task = task; };
const all = readdirSync(path("examples/")).filter((f) => f.endsWith(".json")).sort().map((f) => [f.slice(0, -5), loadPlay(path(`examples/${f}`))]);
const offense = Object.fromEntries(all.filter(([, p]) => p.assignments.some((a) => a.task.kind === "pass"))), defense = Object.fromEntries(all.filter(([, p]) => p.side === "defense")), BASE = [Object.keys(offense), Object.keys(defense)];
const PASS_PRO = { kind: "block", scheme: "pass_pro_man", direction: "none" }, SETUP = { ballX: 160 / 6, losY: 30 };
for (const name of BASE[0]) {
  const p = offense[name], drop = (d) => edit(p, (q) => { qb(q).drop = d; });
  for (const d of ["quick", "3step", "7step", "rollout_left", "rollout_right", "play_action", "sprint"]) offense[`${name}/${d}`] = drop(d);
  offense[`${name}/pressureX`] = edit(p, (q) => { qb(q).hotRead = { trigger: "pressure_time", target: "X" }; });
  offense[`${name}/hotY_action`] = edit(p, (q) => { qb(q).hotRead = { trigger: "blitz_unaccounted", target: "Y" }; qb(q).drop = "play_action"; });
  offense[`${name}/noHot`] = edit(p, (q) => { delete qb(q).hotRead; qb(q).progression.reverse(); });
  offense[`${name}/six`] = edit(p, (q) => { give(q, "F", PASS_PRO); qb(q).progression = qb(q).progression.filter((s) => s !== "F"); });
  offense[`${name}/under`] = edit(p, (q) => { q.formation.players.find((x) => x.slot === "QB").align.dy = -1; q.formation.players.find((x) => x.slot === "F").align = { anchor: "ball", dx: 0.5, dy: -7 }; });
  offense[`${name}/under_roll`] = edit(offense[`${name}/under`], (q) => { qb(q).drop = "rollout_right"; });
  offense[`${name}/under_action`] = edit(offense[`${name}/under`], (q) => { qb(q).drop = "play_action"; });
  offense[`${name}/shift`] = edit(p, (q) => { for (const [i, a] of q.assignments.filter((a) => a.task.kind === "route").entries()) { a.task.shape.stem.depth += i - 1.5; if (i % 2) a.task.delay = 0.3; a.task.tempo = ["full", "controlled", "auto"][i % 3]; } });
}
const rush = (d, who) => edit(d, (q) => { for (const s of who) give(q, s, { kind: "rush" }); });
defense["free/W+N"] = rush(defense.defense_man_free, ["W", "N"]); defense["free/W+SS"] = rush(defense.defense_man_free, ["W", "SS"]); defense["cover3/W+M"] = rush(defense.defense_cover3, ["W", "M"]); defense["cover3/N+SS"] = rush(defense.defense_cover3, ["N", "SS"]);
defense["cover3/three"] = edit(defense.defense_cover3, (q) => { q.assignments = q.assignments.filter((a) => a.slot !== "DT2"); });
const EXTRA = [Object.keys(offense), Object.keys(defense)]; // 번들의 수비는 커버가 없으므로 따로 센다
for (const s of [...DEFENSE_BUNDLE, ...DEFENSE_BUNDLE_V2].filter((d) => !["E10", "E11", "E12"].includes(d.id))) defense[s.id] = buildDefense(s, offense.smash, SETUP);
const BUNDLE = Object.keys(defense).filter((k) => !EXTRA[1].includes(k));
// 오류: 이름마다 [공격, 수비]
const bad = {
  noPass: [edit(offense.smash, (p) => { p.assignments = p.assignments.filter((a) => a.slot !== "QB"); }), 0], qbGone: [edit(offense.smash, (p) => { p.assignments.find((a) => a.slot === "QB").slot = "QB2"; }), 0], order: [edit(offense.smash, (p) => { qb(p).progression = ["Y", "K"]; }), 0],
  hotBlocks: [edit(offense.smash, (p) => { qb(p).hotRead = { trigger: "pressure_time", target: "LT" }; }), 0], hotGone: [edit(offense.smash, (p) => { qb(p).hotRead.target = "Q"; }), 0], position: [edit(offense.smash, (p) => { p.formation.players[3].position = "K"; }), 0], routeGone: [edit(offense.smash, (p) => { p.assignments[0].slot = "X9"; }), 0], blockGone: [edit(offense.smash, (p) => { p.assignments.find((a) => a.slot === "LG").slot = "LG9"; }), 0],
  wrongSide: [0, offense.smash], role: [0, edit(defense.defense_cover3, (p) => { p.assignments[4].task.zone = "robber"; })], coverage: [0, edit(defense.defense_cover3, (p) => { p.assignments[4].task.coverage = "cover9"; })], manPosition: [0, edit(defense.defense_man_free, (p) => { p.formation.players[0].position = "X"; })], zonePosition: [0, edit(defense.defense_cover3, (p) => { p.formation.players[0].position = "X"; })], rushPosition: [0, edit(defense.defense_cover3, (p) => { p.formation.players.find((q) => q.slot === "RE").position = "X"; })],
  noL4: [0, edit(defense.defense_man_free, (p) => { p.assignments.find((a) => a.task.kind === "cover_man").task.target = "L4"; })],
};
for (const [k, [o, d]] of Object.entries(bad)) { offense[`bad/${k}`] = o || offense.smash; defense[`bad/${k}`] = d || defense.defense_cover3; }
const LIMITS = [loadLimits(path("params/l0_kinematics.json"))]; LIMITS.push(Object.fromEntries(Object.entries(LIMITS[0]).map(([g, l], i) => [g, Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v * (1 + 0.03 * ((i * 3) % 7) - 0.09)]))])));

// ---- 돌릴 것
const jobs = [], job = (o, d, rule, more = {}) => jobs.push({ o, d, rule, setup: SETUP, duration: 6, lim: 0, ...more });
const seedsOf = (r, base = 7919) => [undefined, ...Array.from({ length: r }, (_, k) => base + k)];
for (const o of BASE[0]) for (const d of BASE[1]) for (const rule of Object.keys(rules)) for (const seed of seedsOf(rule === "default" ? 200 : 60)) job(o, d, rule, { seed });
const u = rng(20261231), pick = (a) => a[Math.floor(u() * a.length)], NAMES = Object.keys(rules);
for (const o of EXTRA[0]) for (const d of EXTRA[1]) for (const seed of seedsOf(3, 100)) job(o, d, "default", { seed });
// 자리, 골라인, 길이, 운동 한계, 시드의 꼴을 섞는다
for (let i = 0; i < 9000; i++) {
  const losY = pick([30, 3.5, 60, 88, 95.5, 104]);
  job(pick(EXTRA[0]), u() < 0.9 ? pick(EXTRA[1]) : pick(BUNDLE), pick(NAMES), { seed: u() < 0.05 ? undefined : pick([Math.floor(u() * 2 ** 32), Math.floor(u() * 2 ** 40), -Math.floor(u() * 1e6), i]), setup: { ballX: pick([160 / 6, 70.75 / 3, 160 / 3 - 70.75 / 3, 12 + 30 * u()]), losY }, goalY: u() < 0.7 ? 110 : u() < 0.5 ? losY + 12 * u() : undefined, duration: pick([6, 6, 6, 6, 5, 4.04, 3.1, 1.5]), lim: u() < 0.3 ? 1 : 0 });
}
for (const k of Object.keys(bad)) for (const rule of ["default", "--no-drop-kinds"]) job(`bad/${k}`, `bad/${k}`, rule, { seed: 1 });

const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const hash = (xs) => { let a = 2166136261, b = 5381; for (const x of xs) { f64[0] = x + 0; for (const w of u32) { a = Math.imul(a ^ w, 16777619); b = (Math.imul(b, 33) + w) ^ (b >>> 15); } } return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0"); };
const framesOf = (f) => f.flatMap((q) => [q.t, q.pos.x, q.pos.y, q.speed]), pathOf = (p) => p.flatMap((q) => [q.x, q.y]);
const trace = (p, full) => ({ who: `${p.slot} ${p.position} ${p.label ?? "-"}`, route: p.route ? `${p.route.stopAtEnd} ${p.route.openEnd} ${hash(pathOf(p.route.points))}` : null, n: p.frames.length, hash: hash(framesOf(p.frames)), ...(full ? { frames: framesOf(p.frames) } : {}) });
function answer(k) {
  const { o, d, rule, setup, duration, lim, seed, goalY } = jobs[k], full = k % 60 === 7;
  try {
    const r = simulatePassPlay(offense[o], defense[d], { setup, duration, limits: LIMITS[lim], ...rules[rule], seed, goalY }), a = r.afterCatch;
    return { setup: r.setup, dt: r.dt, setTime: r.setTime, pass: r.pass ?? null, reads: r.reads, pressureTime: r.pressureTime ?? null, sack: r.sack ?? null, beaten: r.beaten, players: r.players.map((p) => trace(p, full)), defenders: r.defenders.map((p) => trace(p, full)), rushers: r.rushers.map((p) => trace(p, full)), ball: { n: r.ball.length, hash: hash(framesOf(r.ball)), ...(full ? { frames: framesOf(r.ball) } : {}) },
      afterCatch: a ? { yards: a.yards, gain: a.gain, endTime: a.endTime, ended: a.ended, n: a.carrier.length, hash: [a.carrier, ...a.mates, ...a.defenders].map((p) => hash(pathOf(p))) } : null };
  } catch (e) { return { error: e instanceof TypeError ? `TypeError ${e.message}` : e.message }; }
}

if (!isMainThread) { // 일꾼: 몫만 돌려 글로 보낸다
  const { from, step } = workerData, out = [];
  for (let k = from; k < jobs.length; k += step) out.push([k, JSON.stringify({ fn: "play", args: jobs[k], out: answer(k) })]);
  parentPort.postMessage(out);
} else {
  // NAMED가 engineOf와 같은가
  const ctx = { setup: SETUP, limits: LIMITS[0] };
  for (const [name, opt] of Object.entries(NAMED)) for (const seed of [3, 11, 24]) { const o = pick(BASE[0]), d = pick(BASE[1]); deepStrictEqual(simulatePassPlay(offense[o], defense[d], { ...ctx, duration: 6, ...opt, seed }), E.engineOf(name).passPlay(offense[o], defense[d], ctx, seed), name); }
  const lines = [], add = (fn, args, out) => lines.push(JSON.stringify({ fn, args, out }));
  add("const", {}, { DEFAULT_AFTER_CATCH: A.DEFAULT_AFTER_CATCH, RUN_VALUES: A.RUN_VALUES, TURN_SPEED: A.TURN_SPEED });
  // 잡은 뒤만 따로: 아무 장면에서나
  const range = (a, b) => a + (b - a) * u(), lims = LIMITS.flatMap((l) => Object.values(l)), CLS = ["front", "lb", "back"];
  for (let i = 0; i < 3000; i++) {
    const body = (x, y, w, h, v = 5) => ({ pos: { x: x + range(-w, w), y: y + range(-h, h) }, vel: { x: range(-v, v), y: range(-v, v) }, lim: pick(lims) }), x = range(1, 52), y = range(-3, 25);
    const scene = { carrier: body(x, y, 0, 0, 7), mates: Array.from({ length: Math.floor(range(0, 6)) }, () => body(x, y, 12, 8)), defenders: Array.from({ length: Math.floor(range(0, 12)) }, () => ({ ...body(x, y + 3, 10, 8), cls: pick(CLS) })), xMin: u() < 0.9 ? 0 : undefined, xMax: u() < 0.9 ? 160 / 3 : undefined, goalY: u() < 0.5 ? range(5, 40) : undefined };
    const rule = { catchDelay: pick([0.2, 0, 0.4]), carrierSpeed: pick([0.7, 0.6, 0.95]), chaseSpeed: pick([0.85, 0.7]), tackleRate: pick([1.1, 0.7, 3]), turnDelay: pick([undefined, 0.8, 0]), keepSpeed: pick([undefined, 1, 1.4, 0]) }, seed = u() < 0.75 ? Math.floor(range(0, 2 ** 32)) : undefined, duration = pick([12, 12, 3]), dt = pick([0.02, 0.02, 0.05, 0.01]);
    const r = A.simulateAfterCatch(scene, rule, seed === undefined ? undefined : rng(seed), duration, dt);
    add("after", { scene, rule, seed, duration, dt }, { yards: r.yards, endTime: r.endTime, ended: r.ended, n: r.carrier.length, hash: [r.carrier, ...r.mates, ...r.defenders].map((p) => hash(pathOf(p))) });
  }
  const step = Math.max(1, Math.min(16, availableParallelism() - 1)), done = new Array(jobs.length);
  await Promise.all(Array.from({ length: step }, (_, from) => new Promise((ok, no) => { const w = new Worker(new URL(import.meta.url), { workerData: { from, step } }); w.on("message", (m) => { for (const [k, s] of m) done[k] = s; ok(); }); w.on("error", no); })));
  const fd = openSync(process.argv[2], "w");
  writeSync(fd, `{"offense":${JSON.stringify(offense)},\n"defense":${JSON.stringify(defense)},\n"rules":${JSON.stringify(rules)},\n"limits":${JSON.stringify(LIMITS)},\n"cases":[\n`);
  const text = [...lines, ...done]; for (let i = 0; i < text.length; i += 1000) writeSync(fd, text.slice(i, i + 1000).join(",\n") + (i + 1000 < text.length ? ",\n" : "\n]}\n"));
  closeSync(fd);
  const tally = {}, up = (k) => { tally[k] = (tally[k] ?? 0) + 1; };
  for (const s of done) { const r = JSON.parse(s).out; if (r.error) { up(`오류 ${r.error}`); continue; } up(r.pass ? `던짐 ${r.pass.reason}` : "던지지 않음"); up(`결과 ${r.pass?.result ?? "없음"}`); if (r.sack) up("색"); if (r.beaten.length) up("벗김"); if (r.pressureTime !== null) up("압박"); if (r.pass && !r.pass.catchable) up("잡을 수 없음"); if (r.afterCatch) up(`잡은 뒤 ${r.afterCatch.ended}`); }
  console.log(`play ${done.length}, 규칙 ${NAMES.length}, 공격 ${Object.keys(offense).length}, 수비 ${Object.keys(defense).length}`, tally);
}
