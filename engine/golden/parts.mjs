// kinematics, route, tempo, sim, coverage, protection, defense, ballreact의 함수를 하나씩, 그리고 아무렇게나 만든 작전과 규칙의 패스 플레이와 엔진의 이름을 돌려 답을 적는다. engine/tests/golden_parts.rs가 읽는다.
// node --import file:///…/engine/golden/same_math.mjs parts.mjs <out.json> [패스 플레이 수]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const SIM = process.env.SIM_SRC ?? new URL("../../sim/src/", import.meta.url).href;
const src = (f) => import(new URL(`${f}.ts`, SIM).href);
const K = await src("kinematics"), R = await src("route"), T = await src("tempo"), S = await src("sim"), C = await src("coverage"), P = await src("protection"), DF = await src("defense"), F = await src("field"), B = await src("ballreact"), Q = await src("qb"), Z = await src("zone"), D = await src("dropkinds"), A = await src("aftercatch"), X = await src("passplay"), E = await src("passengine");
const LIMITS = S.loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", SIM))), LIM = Object.values(LIMITS);
const u = P.rng(+(process.env.SEED ?? 20270212)), range = (a, b) => a + (b - a) * u(), int = (a, b) => a + Math.floor(u() * (b - a + 1)), pick = (a) => a[int(0, a.length - 1)], chance = (p) => u() < p, list = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const maybe = (o, p) => Object.fromEntries(Object.entries(o).filter(() => chance(p)));
const special = (v) => (typeof v === "number" ? (Number.isFinite(v) ? (Object.is(v, -0) ? "-0" : v) : String(v)) : Array.isArray(v) ? v.map(special) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, special(x)])) : v);
const clone = (x) => JSON.parse(JSON.stringify(x)), cases = [];
/** 입력은 JSON으로 한 번 다녀온 것을 준다 (Rust가 읽는 것과 같게). */
const add = (fn, args, f) => { const a = clone(args); let out; try { out = f(a); } catch (e) { out = e.constructor === Error ? { error: e.message } : { crash: true }; } cases.push({ fn, args, out: special(out) ?? null }); return out; };
const spot = (x0, x1, y0, y1) => ({ x: range(x0, x1), y: range(y0, y1) }), lim = () => (chance(0.6) ? pick(LIM) : { vMax: range(6, 11), a0: range(4, 10), v0: range(9, 13), dMax: range(3, 8), aLat: range(3, 9) });
const setup = () => pick([{ ballX: 160 / 6, losY: 30 }, { ballX: 70.75 / 3, losY: 98 }, { ballX: 160 / 3 - 70.75 / 3, losY: 3.5 }, { ballX: range(15, 40), losY: range(0, 100) }]);

// ---- 루트
const ANGLES = [0, 45, 90, -90, 135, 180, -45, 25, 0.001, -180, 30, 60];
const angle = () => (chance(0.5) ? pick(ANGLES) : range(-180, 180));
const routeTask = () => ({ kind: "route", ...maybe({ label: pick(["Go", "Hitch", "가"]), depthReference: pick(["los", "alignment"]), tempo: pick(["auto", "full", "controlled"]), delay: pick([0, 0.3, 1.2]) }, 0.4), shape: { stem: { depth: pick([0, 1, 5, 12, range(-3, 25)]), ...maybe({ directionDeg: chance(0.5) ? pick([0, 10, -20, 90, 45]) : range(-100, 100) }, 0.35) }, ...(chance(0.85) ? { breaks: list(int(0, 3), () => ({ directionDeg: angle(), ...maybe({ length: pick([0, 0.5, 3, 10, range(0, 30)]), settle: chance(0.6) }, 0.45) })) } : {}) } });
const tempoRule = () => (chance(0.5) ? T.DEFAULT_RULE : { reactionDelay: range(0, 0.5), accelScale: range(0.4, 1), cornerTolerance: range(0.05, 1), depthKnots: [0, 5, 10, 15, 20].map((k, i) => (i ? k + range(-2, 2) : range(-1, 1))), cruiseAtKnot: list(5, () => range(2, 9)), deepDepth: range(10, 30), deepAngle: [range(0, 30), range(31, 90)], controlledFactor: range(0.5, 1.1), ...maybe({ stopTime: range(0.3, 2.5), settleLength: range(0.1, 2) }, 0.5) });
const effort = () => ({ reactionDelay: pick([0, 0.1, 0.3, 0.05]), accelScale: range(0.3, 1), cruiseSpeed: range(1, 10), cornerTolerance: range(0.05, 1), ...maybe({ stopTime: range(0.3, 2.5) }, 0.4) });
for (let c = 0; c < 6000; c++) {
  const st = setup(), start = chance(0.1) ? { x: st.ballX, y: st.losY } : { x: chance(0.1) ? pick([0.5, 1, 52.9, 160 / 3 - 1]) : range(2, 51), y: st.losY - range(-1, 8) }, task = routeTask(), rule = tempoRule();
  const r = add("compileRoute", { task, start, setup: st, ...(rule.settleLength === undefined ? {} : { settleLength: rule.settleLength }) }, (a) => R.compileRoute(a.task, a.start, a.setup, undefined, a.settleLength));
  add("effortFor", { route: r, rule, tempo: task.tempo, delay: task.delay }, (a) => ({ depth: T.designedDepth(a.route, a.rule), effort: T.effortFor(a.route, a.rule, { tempo: a.tempo, delay: a.delay }) }));
  add("followPath", { route: r, lim: lim(), effort: effort(), duration: pick([0, 3, 6, 4.04]) }, (a) => S.followPath(a.route, a.lim, a.effort, a.duration));
}
for (let c = 0; c < 2000; c++) add("cruiseForDepth", { depth: chance(0.3) ? pick([-1, 0, 5, 10, 20, 21]) : range(-5, 30), rule: tempoRule() }, (a) => T.cruiseForDepth(a.depth, a.rule));
for (let c = 0; c < 4000; c++) {
  const pts = [spot(5, 48, 20, 60)]; for (let k = int(1, 4); k > 0; k--) { const p = pts[pts.length - 1]; pts.push(chance(0.1) ? { ...p } : chance(0.2) ? { x: p.x, y: p.y + pick([-3, 3]) } : { x: p.x + range(-8, 8), y: p.y + range(-8, 12) }); }
  add("path", { points: pts, s: list(6, () => pick([range(-2, 40), 0, -1])), p: list(4, () => spot(3, 50, 18, 65)), from: list(4, () => range(0, 25)) }, (a) => { const q = new K.Path(a.points); return { cum: q.cum, length: q.length, at: a.s.map((s) => q.at(s)), project: a.p.map((p, i) => q.project(p, a.from[i])), project2: a.p.map((p, i) => q.project(p, a.from[i], 1.5)), turn: a.points.slice(1, -1).map((_, i) => q.turnAt(i + 1)) }; });
  const eff = effort(), p0 = pts[0], state = { pos: { x: p0.x + range(-1, 1), y: p0.y + range(-1, 1) }, vel: chance(0.3) ? { x: 0, y: 0 } : spot(-6, 6, -6, 9), progress: pick([0, 0, range(0, 10)]), stopping: chance(0.1) };
  add("stepAlongPath", { points: pts, stopAtEnd: chance(0.5), lim: lim(), eff, state, dt: pick([0.02, 0.02, 0.1]) }, (a) => { const q = new K.Path(a.points), rt = { points: a.points, stopAtEnd: a.stopAtEnd, openEnd: !a.stopAtEnd }; let s = a.state; const out = []; for (let k = 0; k < 40; k++) { s = K.stepAlongPath(s, rt, q, a.lim, a.eff, a.dt); out.push({ pos: { ...s.pos }, vel: { ...s.vel }, progress: s.progress, stopping: !!s.stopping }); } return out; });
}
for (let c = 0; c < 2000; c++) add("cornerSpeed", { theta: chance(0.2) ? pick([0, 1e-3, 9.99e-4, Math.PI, Math.PI / 2]) : range(0, Math.PI), aLat: range(3, 9), tol: pick([0, range(0, 2)]) }, (a) => K.cornerSpeed(a.theta, a.aLat, a.tol));

// ---- 대인 수비와 한 걸음
const manRule = () => (chance(0.25) ? C.DEFAULT_MAN_RULE : { perceptionDelay: pick([0, 0.1, 0.15, 0.3]), gain: range(0, 3), backpedalSpeed: range(0, 6), breakCushion: range(0, 8), trailDepth: range(-2, 3), accelScale: range(0.4, 1), ...maybe({ closeGain: range(0, 3), closeDepth: range(-1, 2), breakSlow: range(0, 1), breakTurn: pick([0, 30, 60, 180, range(0, 120)]) }, 0.6), ...(chance(0.4) ? { cushionTime: range(0.02, 2), ...maybe({ comeDown: range(0, 1.5), wideShare: range(0, 1), hipRead: range(0, 1) }, 0.8) } : {}) });
for (const noOvershoot of [false, true]) for (let c = 0; c < 4000; c++) {
  const v = chance(0.2) ? { x: 0, y: 0 } : spot(-7, 7, -7, 7), want = chance(0.1) ? { x: 0, y: 0 } : chance(0.1) ? { x: 2 * v.x, y: 2 * v.y } : spot(-12, 12, -12, 12);
  add("stepTowardVelocity", { noOvershoot, pos: spot(0, 50, 0, 60), vel: v, want, lim: lim(), accelScale: range(0.2, 1), dt: pick([0.02, 0.1]) }, (a) => { C.STEER.noOvershoot = a.noOvershoot; try { const r = C.stepTowardVelocity(a.pos, a.vel, a.want, a.lim, a.accelScale, a.dt); return [r.pos, r.vel]; } finally { C.STEER.noOvershoot = false; } });
}
const track = (n) => { const st = { ballX: 160 / 6, losY: 30 }, start = { x: range(4, 50), y: 30 - range(0, 6) }; let r; do r = R.compileRoute(routeTask(), start, st); while (r.points.length < 2); return S.followPath(r, pick(LIM), T.effortFor(r, tempoRule()), (n - 1) / 10).map((f) => f.pos); };
for (let c = 0; c < 2500; c++) {
  const n = pick([1, 2, 5, 40, 61]), rec = track(n), start = { x: rec[0].x + range(-6, 6), y: rec[0].y + range(-1, 12) };
  add("coverReceiver", { rec, start, lim: lim(), rule: manRule(), ballX: range(18, 35) }, (a) => C.coverReceiver(a.rec, a.start, a.lim, a.rule, a.ballX));
  const d = { pos: spot(5, 45, 30, 50), vel: spot(-5, 5, -5, 5), trailing: chance(0.3), leverage: range(-3, 3), peak: pick([0, range(0, 9)]), broke: chance(0.2), wide: range(0, 1) };
  add("stepManDefender", { d, seen: { pos: spot(5, 45, 28, 50), vel: spot(-7, 7, -7, 9), ...(chance(0.7) ? { past: spot(-7, 7, -7, 9) } : {}) }, lim: lim(), rule: manRule() }, (a) => C.stepManDefender(a.d, a.seen, a.lim, a.rule, 0.02));
}

// ---- 패스 러시
const CLS = ["edge", "interior", "other"], byCls = (a, b) => ({ edge: range(a, b), interior: range(a, b), other: range(a, b) });
const rushRule = () => (chance(0.4) ? P.DEFAULT_RUSH_RULE : { standoff: range(0.2, 1.5), contact: range(0.5, 3), gain: range(0.5, 5), rushAccel: range(0.3, 1), setSpeed: byCls(0, 5), holdDistance: byCls(1, 8), pushSpeed: range(0, 3), doubleTeamFactor: range(0.2, 1.2), shedRate: chance(0.2) ? { edge: 0, interior: 0, other: 0 } : byCls(0, 2), pressureRadius: range(0, 4), sackRadius: range(0, 1.5) });
for (let c = 0; c < 2500; c++) {
  const g = chance(0.3), sp = (x0, x1, y0, y1) => { const p = spot(x0, x1, y0, y1); return g ? { x: Math.round(p.x), y: Math.round(p.y) } : p; };
  const nr = int(0, 7), nb = int(0, 8), rush = list(nr, () => sp(18, 36, 31, 33)), block = list(nb, () => sp(20, 34, 27, 30));
  add("assignBlockers", { rush, block }, (a) => P.assignBlockers(a.rush, a.block));
  const plan = P.assignBlockers(rush, block);
  add("stepRush", { rushers: rush.map((pos, i) => ({ pos, vel: { x: 0, y: 0 }, cls: pick(CLS), lim: lim(), blockers: plan[i], ...(chance(0.6) ? { shedAfter: range(0, 1) } : {}) })), blockers: block.map((pos) => ({ pos, vel: { x: 0, y: 0 }, lim: lim() })), qb: spot(20, 34, 20, 29), move: spot(-0.05, 0.05, -0.1, 0.1), rule: rushRule(), dt: pick([0.02, 0.02, 0.1]) }, (a) => { const out = []; for (let k = 0; k < 120; k++) { P.stepRush(a.rushers, a.blockers, { x: a.qb.x + k * a.move.x, y: a.qb.y + k * a.move.y }, a.rule, a.dt); if (k % 10 === 9) out.push([a.rushers.map((r) => [r.pos.x, r.pos.y, r.vel.x, r.vel.y, r.engagedTime ?? 0, !!r.engaged, !!r.free]), a.blockers.map((b) => [b.pos.x, b.pos.y, b.vel.x, b.vel.y])]); } return out; });
}
for (const seed of [0, 1, -1, 2 ** 32, 2 ** 31, 2 ** 53, -(2 ** 40) - 7, 1.9, -1.9, 1e300, 4294967295.5, 7919]) add("rng", { seed, rule: rushRule() }, (a) => { const r = P.rng(a.seed), o = list(5, () => r()); return [...o, ...CLS.map((c) => P.drawShedAfter(c, a.rule, r)), r()]; });

// ---- 공을 보고 달리기
for (let c = 0; c < 2500; c++) {
  const n = int(0, 25), pos = spot(3, 50, 30, 60), wander = list(n + 1, (k) => ({ x: pos.x + k * range(0, 0.6), y: pos.y + k * range(-0.3, 0.6) }));
  add("breakOnBall", { pos, vel: spot(-7, 7, -7, 7), aim: chance(0.05) ? pos : spot(0, 53, 25, 75), frames: n, lim: lim(), rule: chance(0.4) ? B.DEFAULT_BALL_RULE : { reactionDelay: pick([0, 0.1, 0.2, 0.3, 0.35, 2]), accelScale: range(0.3, 1), gain: range(0.5, 6), breakRange: range(2, 30) }, before: chance(0.5) ? wander : undefined }, (a) => B.breakOnBall(a.pos, a.vel, a.aim, a.frames, a.lim, a.rule, a.before ? (k) => a.before[k] : undefined));
}

// ---- 아무렇게나 만든 작전
const round = (x) => (chance(0.5) ? Math.round(2 * x) / 2 : x);
function offenseOf() {
  const QB = pick([-1, -5, -4.6, -3, -2.9, -7]), OLINE = [["LT", "T", -3], ["LG", "G", -1.5], ["C", "C", 0], ["RG", "G", 1.5], ["RT", "T", 3]], players = OLINE.map(([slot, position, dx]) => ({ slot, position, align: slot === "C" || chance(0.5) ? { anchor: "ball", dx, dy: dx ? -0.3 : 0 } : { anchor: "slot", anchorSlot: "C", dx, dy: -0.3 } }));
  const skill = ["X", "Y", "Z", "H", "F"].map((slot, i) => ({ slot, position: slot === "F" ? pick(["RB", "FB", "RB"]) : pick(["WR", "TE", "WR", "RB"]), align: slot === "F" && chance(0.8) ? { anchor: pick(["slot", "ball"]), anchorSlot: "QB", dx: pick([-2.5, 0, 1.5, 2.5]), dy: pick([0, -2]) - (chance(0.3) ? 5 : 0) } : pick([() => ({ anchor: "ball", dx: round(range(-21, 21)), dy: -round(range(0.5, 3)) }), () => ({ anchor: pick(["numbers_left", "numbers_right", "hash_left", "hash_right"]), dx: round(range(-3, 3)), dy: -1 }), () => ({ anchor: pick(["sideline_left", "sideline_right"]), dx: 0, dy: -1 }), () => ({ anchor: "slot", anchorSlot: pick(["LT", "RT"]), dx: round(range(-3, 3)), dy: -0.5 })])() }));
  for (const p of skill) if (p.align.anchor === "sideline_left") p.align.dx = range(0.2, 8); else if (p.align.anchor === "sideline_right") p.align.dx = -range(0.2, 8);
  const all = [...players, { slot: "QB", position: "QB", align: { anchor: "ball", dx: chance(0.9) ? 0 : 1, dy: QB } }, ...skill]; if (chance(0.2)) all.sort(() => u() - 0.5);
  const blockers = OLINE.map((p) => p[0]).filter(() => chance(0.97)), runners = skill.map((p) => p.slot).filter(() => chance(0.85)), extra = skill.map((p) => p.slot).filter((s) => !runners.includes(s) && chance(0.7)), asks = runners.length ? runners : ["X"];
  if (!runners.length) runners.push("X");
  const progression = list(int(1, 5), () => pick(asks)), uniq = chance(0.9) ? [...new Set(progression)] : progression; if (extra.length && chance(0.05)) uniq.push(pick(extra));
  const task = { kind: "pass", drop: pick(["quick", "3step", "5step", "7step", "rollout_left", "rollout_right", "play_action", "sprint"]), progression: uniq, ...(chance(0.45) ? { hotRead: maybe({ trigger: pick(["blitz_unaccounted", "blitz_unaccounted", "pressure_time"]), target: chance(0.92) ? pick(asks) : pick(["LT", "없음", "", ""]) }, 0.97) } : {}) };
  const assignments = [...[...blockers, ...extra].map((slot) => ({ slot, task: { kind: "block", scheme: "pass_pro_man", direction: "none" } })), ...runners.map((slot) => ({ slot, task: routeTask() })), { slot: "QB", task }]; if (chance(0.03)) assignments.push({ slot: pick(asks), task: chance(0.5) ? routeTask() : { kind: "block", scheme: "pass_pro_man" } });
  if (chance(0.3)) assignments.sort(() => u() - 0.5);
  return { id: "o", name: "공격", side: "offense", formation: { players: all }, assignments };
}
const ROLE_NAMES = Object.entries(Z.ZONE_ROLES).flatMap(([c, r]) => Object.keys(r).map((z) => [c, z]));
function defenseOf(off, st) {
  let codes = ["L1"]; try { codes = [...DF.opponentCodes(off, F.resolveAlignments(off, st), st).keys()]; } catch {}
  const spots = list(11, (i) => (i < int(2, 6) ? { anchor: "ball", dx: round(range(-7, 7)), dy: round(range(0.5, 2)) } : chance(0.4) ? { anchor: "opponent", opponent: pick(codes), dx: round(range(-2, 2)), dy: round(range(1, 9)) } : { anchor: "ball", dx: round(range(-20, 20)), dy: round(range(3, 16)) })), names = list(11, (i) => `D${i}`), POS = ["DT", "NT", "DE", "OLB", "ILB", "MLB", "CB", "FS", "SS"], kindOf = () => pick(["rush", "rush", "man", "zone", "zone", "none"]);
  const mode = pick(["man", "zone", "mix", "mix"]), nRush = pick([3, 4, 4, 5, 6, 0]);
  return { id: "d", name: "수비", side: "defense", formation: { players: names.map((slot, i) => ({ slot, position: pick(POS), align: spots[i] })) }, assignments: names.flatMap((slot, i) => { const k = i < nRush ? "rush" : mode === "mix" ? kindOf() : mode; if (k === "none") return []; const [coverage, zone] = pick(ROLE_NAMES); return [{ slot, task: k === "rush" ? { kind: "rush" } : k === "man" ? { kind: "cover_man", target: chance(0.99) ? pick(codes) : "L9" } : { kind: "cover_zone", coverage, zone } }]; }) };
}
const zoneRule = () => (chance(0.3) ? pick([Z.DEFAULT_ZONE_RULE, Z.N39_ZONE_RULE]) : { readDelay: pick([0, 0.3, 0.6, 0.7]), perceptionDelay: pick([0, 0.1, 0.15, 0.3]), gain: range(0.5, 4), dropSpeed: range(4, 10), anchorToStart: pick([0, 0.5, 1]), matchRadius: range(3, 12), matchWeight: range(0, 1), deepWidth: range(3, 14), deepCushion: range(0, 9), deepWeight: range(0, 1), ...maybe({ halfCushion: range(0, 15), thirdCushion: range(0, 9), middleCushion: range(0, 9), deepGain: range(1, 5) }, 0.4), ...(chance(0.5) ? maybe({ sinkWidth: range(1, 10), sinkWeight: range(0, 1), sinkMax: range(8, 30) }, 0.95) : {}), ...(chance(0.4) ? maybe({ matchFrom: range(0, 3), matchRate: range(0.1, 3), matchTop: range(0, 1) }, 0.95) : {}) }); // 하나만 빠지면 자리가 NaN이 된다
const ballRule = () => (chance(0.5) ? B.DEFAULT_BALL_RULE : { reactionDelay: pick([0, 0.1, 0.2, 0.35, 0.6]), accelScale: range(0.3, 1), gain: range(0.5, 6), breakRange: pick([0, 5, 20, 60]) });
const qbRule = () => { const base = pick([Q.DEFAULT_QB_RULE, Q.N39_QB_RULE, Q.qbCandidate()]); return chance(0.3) ? base : { ...base, shotgunMinDepth: pick([3, 5, 1, 8]), readDwell: pick([0, 0.2, 0.5, 0.8]), releaseAfterBreak: pick([0, 0.3, 0.7]), openSeparation: range(0.3, 5), anticipate: chance(0.8), catchRadius: pick([0, 1, 3]), pressureRelease: pick([0, 0.1, 0.45, 1]), ...maybe({ fieldCheck: chance(0.7), pOpen: range(0.2, 0.95), readNoise: pick([0, 0.5, 3]), foresee: "drift", openDeep: range(0, 4), reactScatter: pick([0, 0.5, 3]), runNeed: pick([0.5, 2, 99]), manNeed: pick([0, 0.5, 2]), manDeep: range(-1, 2), runFar: range(0, 4), runSkip: chance(0.7) }, 0.4) }; };
const options = () => ({ ...maybe({ rule: tempoRule(), manRule: manRule(), zoneRule: zoneRule(), ballRule: ballRule(), rushRule: rushRule(), afterCatchRule: chance(0.2) ? false : { catchDelay: pick([0.2, 0, 0.4]), carrierSpeed: range(0.4, 1), chaseSpeed: range(0.4, 1), tackleRate: range(0.2, 4), ...maybe({ turnDelay: range(0, 1), keepSpeed: pick([0, 0.9, 1.3]) }, 0.5) }, inBounds: pick([false, 0, 1, 4]), dropKinds: pick([false, D.NO_ROLLOUT, D.DROP_KINDS]), fakeRule: { hook: { step: range(0, 4), until: range(0, 3) }, flat: { step: range(0, 4), until: range(0, 3) } } }, 0.35), ...(chance(0.7) ? { qbRule: qbRule() } : {}) });
const traces = (ps) => ps.map((p) => [`${p.slot} ${p.position} ${p.label ?? "-"} ${p.route ? `${p.route.stopAtEnd} ${p.route.openEnd}` : "-"}`, p.route ? p.route.points.flatMap((q) => [q.x, q.y]) : [], p.frames.flatMap((f) => [f.t, f.pos.x, f.pos.y, f.speed])]);
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
const hash = (v) => { let a = 2166136261, b = 5381; const eat = (w) => { a = Math.imul(a ^ w, 16777619); b = (Math.imul(b, 33) + w) ^ (b >>> 15); }; const go = (x) => { if (typeof x === "number") { f64[0] = Number.isNaN(x) ? 7e300 : x + 0; eat(u32[0]); eat(u32[1]); } else if (typeof x === "string") for (const c of Buffer.from(x)) eat(c); else x.forEach(go); }; go(v); return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0"); };
const tally = {}, up = (k) => { tally[k] = (tally[k] ?? 0) + 1; };
const N = +(process.argv[3] ?? 12000);
for (let c = 0; c < N; c++) {
  const st = setup(), off = offenseOf(), def = defenseOf(off, st), opt = options(), seed = chance(0.9) ? (chance(0.9) ? int(0, 4e9) : pick([0, -1, -range(0, 1e10), range(0, 1e6), 2 ** 32, 2 ** 53, range(0, 1e18)])) : undefined, goalY = chance(0.6) ? pick([110, st.losY + range(3, 40)]) : undefined, duration = pick([6, 6, 6, 5, 3.1]);
  const r = add("passPlay", { off, def, opt, setup: st, seed, goalY, duration }, (a) => {
    const r = X.simulatePassPlay(a.off, a.def, { setup: a.setup, duration: a.duration, limits: LIMITS, ...a.opt, seed: a.seed, goalY: a.goalY }), t = r.afterCatch;
    return { dt: r.dt, setTime: r.setTime, pass: r.pass ?? null, reads: r.reads, pressureTime: r.pressureTime ?? null, sack: r.sack ?? null, beaten: r.beaten, players: hash(traces(r.players)), defenders: hash(traces(r.defenders)), rushers: hash(traces(r.rushers)), ball: hash(r.ball.flatMap((f) => [f.t, f.pos.x, f.pos.y, f.speed])), after: t ? { yards: t.yards, gain: t.gain, endTime: t.endTime, ended: t.ended, paths: hash([t.carrier, ...t.mates, ...t.defenders].map((p) => p.flatMap((q) => [q.x, q.y]))) } : null };
  });
  if (!r) up("멈춤"); else { up(r.pass ? `던짐 ${r.pass.reason} ${r.pass.result ?? "-"}` : "던지지 않음"); if (r.sack) up("색"); if (r.after) up(`잡은 뒤 ${r.after.ended}`); }
  if (c % 4 === 0) add("resolveDefense", { off, def, setup: st }, (a) => { const al = F.resolveAlignments(a.off, a.setup); return { codes: [...DF.opponentCodes(a.off, al, a.setup)], D: DF.resolveDefense(a.def, a.off, al, a.setup) }; });
  if (c % 4 === 1) add("simulate", { off, rule: opt.rule, setup: st, duration }, (a) => traces(S.simulate(a.off, { setup: a.setup, duration: a.duration, limits: LIMITS, rule: a.rule }).players).map((t) => [t[0], hash(t)]));
}
// ---- 엔진의 이름과 --qb: 부품마다의 값, null, 십육진수, 잘못된 이름
const NUMBERS = { tempo: { stopTime: [0.3, 2.5], settleLength: [0.1, 2], reactionDelay: [0, 0.5] }, zone: { readDelay: [0, 0.9], perceptionDelay: [0, 0.3], gain: [0.5, 3], dropSpeed: [4, 9], anchorToStart: [0, 1], matchRadius: [3, 10], matchWeight: [0, 1], deepWidth: [3, 12], deepCushion: [0, 9], halfCushion: [0, 14], thirdCushion: [0, 9], middleCushion: [0, 9], deepGain: [1, 4], deepWeight: [0, 1], sinkWidth: [1, 9], sinkWeight: [0, 1], sinkMax: [9, 28], matchFrom: [0, 3], matchRate: [0.1, 3], matchTop: [0, 1] },
  qb: { readDwell: [0, 0.6], releaseAfterBreak: [0, 0.6], openSeparation: [0.3, 4], catchRadius: [0, 3], pressureRelease: [0, 1], pOpen: [0.2, 0.9], readNoise: [0, 2], openDeep: [0, 4], reactScatter: [0, 2], runNeed: [0, 3], manNeed: [0, 2], manDeep: [-1, 2], runFar: [0, 3], shotgunMinDepth: [2, 6] },
  after: { catchDelay: [0, 0.4], carrierSpeed: [0.4, 1], chaseSpeed: [0.4, 1], tackleRate: [0.3, 4], turnDelay: [0, 1], keepSpeed: [0, 1.2] }, ball: { reactionDelay: [0, 0.5], accelScale: [0.3, 1], gain: [1, 5], breakRange: [0, 40] }, man: { perceptionDelay: [0, 0.3], gain: [0, 2], backpedalSpeed: [1, 5], breakCushion: [1, 7], trailDepth: [0, 2], accelScale: [0.5, 1], closeGain: [0, 2], closeDepth: [0, 2], breakSlow: [0, 1], breakTurn: [10, 90] } };
const values = (part, n) => Object.fromEntries(list(n, () => { const k = pick(Object.keys(NUMBERS[part])); return [k, chance(0.05) ? null : +range(...NUMBERS[part][k]).toFixed(3)]; }));
const number = () => pick([() => range(0, 4).toFixed(2), () => String(int(0, 5)), () => "", () => ".5", () => "5.", () => " 1.5 ", () => "1e0", () => "+1", () => "-1", () => "007", () => "1_0", () => "0x1", () => "Infinity", () => "inf", () => "nan"])();
const sets = list(60, () => { let off, def, st, ok = false; while (!ok) { st = setup(); off = offenseOf(); def = defenseOf(off, st); try { X.simulatePassPlay(off, def, { setup: st, duration: 6, limits: LIMITS, seed: 1 }); ok = true; } catch {} } return { off, def, setup: st }; });
const engineCase = (name) => { const p = pick(sets); add("engineOf", { name, ...p, seed: int(0, 1e6) }, (a) => { let g; try { g = E.engineOf(a.name); } catch (e) { return e.constructor === Error ? { error: e.message } : { crash: true }; } const r = g.passPlay(a.off, a.def, { setup: a.setup, limits: LIMITS }, a.seed); return { name: g.name, pass: r.pass ?? null, sack: r.sack ?? null, gain: r.afterCatch?.gain ?? null, defenders: hash(traces(r.defenders)) }; }); };
for (const s of ["default", "v", "n39", "q0", "r"]) for (let k = 0; k < 40; k++) engineCase(s);
for (const [part, P] of Object.entries(NUMBERS)) for (const k of Object.keys(P)) for (const base of part === "zone" || part === "qb" ? ["k", "r"] : ["r"]) for (let c = 0; c < 3; c++) engineCase(`${base}@${JSON.stringify({ [part]: { [k]: null } })}`);
for (const k of ["resultModel", "anticipate", "fieldCheck", "foresee", "runSkip"]) for (const v of k === "anticipate" || k === "fieldCheck" || k === "runSkip" ? [null, false, true] : [null]) for (let c = 0; c < 5; c++) engineCase(`k@${JSON.stringify({ qb: { [k]: v } })}`);
for (const s of ['k@{"qb":null}', 'r@{"zone":null}', 'r@{"after":null,"man":null,"ball":null}', "r@{}", 'r@{"zone":{},"line":{}}', 'k@{"after":{}}', "e1:1@{}", "r@", "@{}", "e1:1,2,3", "f2:1.2.3"]) for (let c = 0; c < 3; c++) engineCase(s);
for (let c = 0; c < 1500; c++) { const base = pick(["k", "k", "r", "g:1.5,1,0.5", "f3:1.5,1,0.8", "e3:0.7,1.2"]); engineCase(chance(0.2) ? JSON.stringify(values("zone", int(1, 4))) : `${base}@${JSON.stringify(Object.fromEntries((base === "k" ? ["zone", "qb"] : Object.keys(NUMBERS)).filter(() => chance(0.5)).map((k) => [k, values(k, int(1, 4))])))}`); }
for (let c = 0; c < 1000; c++) engineCase(`${pick(["e1", "e2", "e3", "f1", "f2", "f3", "g", "g", "g"])}:${list(pick([1, 2, 3, 3]), number).join(",")}`);
for (let c = 0; c < 500; c++) { const argv = [`--qb=${chance(0.1) ? pick(["n39", "base", "x"]) : list(int(1, 4), number).join(",")}`]; add("qbArg", { argv }, (a) => { const q = Q.qbArg(a.argv); return { ...q, readNoise: q.readNoise === undefined ? "없음" : q.readNoise }; }); }

// ---- 수를 글로 쓰고 반올림하는 도우미 (js.rs): 0의 부호, 지수로 쓰는 수, 정확히 가운데인 수
for (let c = 0; c < 8000; c++) { const x = c < 12 ? [0, -0, -0.3, 0.5, -0.5, 1e-7, -1e-7, 1e-6, 1e21, 1.5e22, 123456789012345680000, 5e-324][c] : pick([() => range(-50, 50), () => (int(-4e4, 4e4) + 0.5) / 1000, () => int(-40, 40) + 0.5, () => range(-1, 1) * 10 ** -int(0, 12), () => int(0, 1e15) * 2 ** -int(0, 60), () => range(-1e13, 1e13)])(), d = int(0, 4); add("number", { x: Object.is(x, -0) ? "-0" : x, d }, (a) => { const v = +a.x; return { text: String(v), fixed: v.toFixed(a.d), fix: +v.toFixed(a.d), round: Math.round(v), sign: Math.sign(v), u32: v >>> 0 }; }); }

const n = {}; for (const c of cases) { n[c.fn] ??= [0, 0, 0]; n[c.fn][0]++; if (c.out?.error) { n[c.fn][1]++; if (c.fn === "passPlay") up(`오류 ${c.out.error.slice(0, 40)}`); } if (c.out?.crash) n[c.fn][2]++; }
console.log("이름: (모두, 오류, 멈춤)", JSON.stringify(n)); console.log(JSON.stringify(tally));
writeFileSync(process.argv[2], `{"limits":${JSON.stringify(LIMITS)},"cases":[\n${cases.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
