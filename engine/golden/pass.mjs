// zone.ts, qb.ts, dropkinds.ts의 함수를 여러 입력으로 불러 결과를 적는다. tests/golden_pass.rs가 같은 입력으로 견준다.
// node --import file:///.../engine/golden/same_math.mjs pass.mjs <out.json>
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = (f) => import(new URL(`../../sim/src/${f}.ts`, import.meta.url));
const Z = await src("zone"), Q = await src("qb"), D = await src("dropkinds"), P = await src("passengine");
const { followPath, loadLimits } = await src("sim"), { rng } = await src("protection");
const LIM = Object.values(loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url))));

const u = rng(20270101), range = (a, b) => a + (b - a) * u(), int = (a, b) => a + Math.floor(u() * (b - a + 1)), pick = (a) => a[int(0, a.length - 1)], chance = (p) => u() < p;
const spot = (x0, x1, y0, y1) => ({ x: range(x0, x1), y: range(y0, y1) }), tenth = (a, b) => int(a * 10, b * 10) / 10;
const cases = [], add = (fn, args, out) => cases.push({ fn, args, out });

// ---- 상수
const constants = { ZONE_ROLES: Z.ZONE_ROLES, N39_ZONE_RULE: Z.N39_ZONE_RULE, DEFAULT_ZONE_RULE: Z.DEFAULT_ZONE_RULE, DEFAULT_RESULT_MODEL: Q.DEFAULT_RESULT_MODEL, N39_QB_RULE: Q.N39_QB_RULE, DEFAULT_QB_RULE: Q.DEFAULT_QB_RULE, OPEN_DEPTHS: Q.OPEN_DEPTHS, RUN_UP: Q.RUN_UP, DROP_KINDS: D.DROP_KINDS, DEFAULT_DROP_KINDS: D.DEFAULT_DROP_KINDS, NO_ROLLOUT: D.NO_ROLLOUT, DEFAULT_FAKE_RULE: D.DEFAULT_FAKE_RULE, ROLL_MARGIN: D.ROLL_MARGIN, HOT_RUSHER: D.HOT_RUSHER };
for (const [name, v] of Object.entries(constants)) add("const", { name }, v);

// ---- 리시버의 궤적: 꺾는 루트를 실제 운동 한계로 뛴 것과 아무렇게나 흔들리는 것
const ORIGIN = { x: 160 / 6, y: 30 };
function route(n) {
  const start = { x: ORIGIN.x + range(-22, 22), y: ORIGIN.y - range(0, 5) }, points = [start, { x: start.x + range(-1, 1), y: start.y + range(2, 18) }];
  for (let k = int(0, 2); k > 0; k--) { const a = range(0, 2 * Math.PI), l = range(3, 25), p = points[points.length - 1]; points.push({ x: p.x + Math.cos(a) * l, y: p.y + Math.sin(a) * l }); }
  return followPath({ points, stopAtEnd: chance(0.5), openEnd: false }, pick(LIM), { reactionDelay: pick([0, 0.1, 0.5]), accelScale: range(0.6, 1), cruiseSpeed: range(5, 9.5), cornerTolerance: range(0.2, 1) }, (n - 1) / 10).map((f) => f.pos);
}
function wander(n) { const out = [spot(5, 48, 26, 45)]; let v = { x: 0, y: 0 }; while (out.length < n) { v = { x: 0.9 * v.x + range(-2, 2), y: 0.9 * v.y + range(-1.5, 2.2) }; const p = out[out.length - 1]; out.push({ x: p.x + v.x * 0.1, y: p.y + v.y * 0.1 }); } return out; }
const track = (n) => (chance(0.8) ? route(n) : wander(n));

// ---- 지역 수비
const MATCH = { matchFrom: 1.2, matchRate: 0.5, matchTop: 0.9 };
const zoneRules = [Z.DEFAULT_ZONE_RULE, Z.N39_ZONE_RULE, { ...Z.DEFAULT_ZONE_RULE, ...P.V_PASS.zone }, { ...Z.N39_ZONE_RULE, ...MATCH }, { ...Z.DEFAULT_ZONE_RULE, ...MATCH, matchRate: 2 }, { ...Z.N39_ZONE_RULE, sinkWidth: 5, sinkWeight: 1, sinkMax: 18 },
  { ...Z.DEFAULT_ZONE_RULE, sinkWeight: 0, matchRate: 0 }, { ...Z.N39_ZONE_RULE, sinkWeight: 0.5 }, { ...Z.N39_ZONE_RULE, sinkWeight: 0.5, sinkWidth: 5 }, { ...Z.N39_ZONE_RULE, matchRate: 0.5 }, { ...Z.N39_ZONE_RULE, matchRate: 0.5, matchFrom: 1 }, { ...Z.N39_ZONE_RULE, ...MATCH, deepWeight: 1, matchWeight: 1 }];
const maybe = (o, p) => Object.fromEntries(Object.entries(o).filter(() => chance(p)));
const zoneRule = () => chance(0.6) ? pick(zoneRules) : { readDelay: pick([0, 0.3, 0.6, 0.7]), perceptionDelay: pick([0, 0.1, 0.15, 0.3]), gain: range(0.5, 4), dropSpeed: range(4, 10), anchorToStart: pick([0, 0.5, 1]), matchRadius: range(3, 12), matchWeight: range(0, 1), deepWidth: range(3, 14), deepCushion: range(0, 9), deepWeight: range(0, 1),
  ...maybe({ halfCushion: range(0, 15), thirdCushion: range(0, 9), middleCushion: range(0, 9), deepGain: range(1, 5) }, 0.5), ...(chance(0.5) ? { sinkWidth: range(1, 10), sinkWeight: range(0, 1), sinkMax: range(8, 30) } : {}), ...(chance(0.5) ? { matchFrom: range(0, 3), matchRate: range(0.1, 3), matchTop: range(0, 1) } : {}) };
const ROLES = Object.values(Z.ZONE_ROLES).flatMap((c) => Object.values(c));
const fakes = [undefined, undefined, D.DEFAULT_FAKE_RULE.hook, D.DEFAULT_FAKE_RULE.flat, { step: 2, until: 1.5 }];
const starter = (role, near) => ({ start: { x: ORIGIN.x + role.start.x + range(-near, near), y: ORIGIN.y + role.start.depth + range(-near, near) }, role, lim: pick(LIM), fake: pick(fakes) });
for (let c = 0; c < 700; c++) {
  const n = pick([2, 15, 31, 45]), receivers = Array.from({ length: int(1, 5) }, () => track(n)), roles = chance(0.7) ? Object.values(pick(Object.values(Z.ZONE_ROLES))) : Array.from({ length: int(0, 7) }, () => pick(ROLES)), defenders = roles.map((r) => starter(r, 3)), rule = zoneRule();
  add("playZoneTeam", { receivers, defenders, origin: ORIGIN, rule }, Z.playZoneTeam(receivers, defenders, ORIGIN, rule));
}
for (let c = 0; c < 500; c++) {
  const receivers = Array.from({ length: int(1, 5) }, () => track(pick([1, 25, 40]))).map((r, _, a) => r.slice(0, Math.min(...a.map((x) => x.length)))), d = starter(pick(ROLES), 4), rule = zoneRule(), dt = pick([0.02, 0.02, 0.05, 0.1]), homes = Array.from({ length: int(1, 6) }, () => ({ home: spot(5, 48, 32, 52), deep: chance(0.4) })), team = chance(0.5) ? { homes, me: int(0, homes.length - 1) } : undefined;
  add("playZone", { receivers, ...d, origin: ORIGIN, rule, dt, team }, Z.playZone(receivers, d.start, d.role, ORIGIN, d.lim, rule, dt, team, d.fake));
}
for (let c = 0; c < 1500; c++) {
  const d = starter(pick(ROLES), 5), rule = zoneRule(), z = Z.initZoneDefender(d.start, d.role, ORIGIN, rule, d.fake), init = structuredClone(z);
  const homes = Array.from({ length: int(1, 7) }, () => ({ home: spot(5, 48, 32, 52), deep: chance(0.4) })), team = chance(0.7) ? { homes, me: int(0, homes.length - 1) } : undefined, vel = spot(-7, 7, -7, 7), steps = [], out = [];
  z.vel = { ...vel };
  for (let k = 0; k < 4; k++) { const t = range(0, 4), dt = pick([0.02, 0.1]), seen = Array.from({ length: int(0, 5) }, () => ({ pos: spot(5, 48, 28, 60), vel: spot(-8, 8, -8, 9) })); steps.push({ t, dt, seen }); Z.stepZoneDefender(z, t, seen, d.lim, rule, dt, team); out.push({ pos: { ...z.pos }, vel: { ...z.vel } }); }
  add("stepZoneDefender", { ...d, origin: ORIGIN, rule, vel, team, steps }, { init, cushion: Z.cushionOf(d.role, rule), steps: out });
}

// ---- 쿼터백의 규칙
const knots = (n, a, b) => Array.from({ length: n }, () => range(a, b)).sort((x, y) => x - y);
const model = () => { const s = int(0, 6), d = int(0, 5), w = () => Array.from({ length: 4 + s + d }, () => range(-2, 2)); return { sepKnots: knots(s, 0, 8), distKnots: knots(d, 5, 45), sepRange: [range(0, 1), range(5, 10)], distRange: [range(0, 6), range(30, 60)], complete: w(), intercept: w() }; };
const table = () => knots(int(1, 7), 0, 9).map((s) => [s, u()]);
const qbRules = [Q.DEFAULT_QB_RULE, Q.N39_QB_RULE, Q.qbCandidate(), Q.qbCandidate({ pOpen: 0.55 }), Q.qbCandidate({ pOpen: 0.4, readDwell: 0.3, readNoise: 1 }), ...["e1:0.5,1.5", "e2:2", "e3:1,2", "f1:1.5,1", "f2:0.1", "f3:2,1,0.2", "g:1.5,1,0.5", "g:2,1,0"].map(P.sightRule), { ...Q.DEFAULT_QB_RULE, ...P.V_PASS.qb }, { ...Q.DEFAULT_QB_RULE, runNeed: 2, runSkip: true }, { ...Q.DEFAULT_QB_RULE, manNeed: 1.5, manDeep: 0.25, runFar: 1, runSkip: true }, { ...Q.DEFAULT_QB_RULE, manNeed: 0 }, { ...Q.DEFAULT_QB_RULE, manNeed: undefined, manDeep: 1 }, { ...Q.DEFAULT_QB_RULE, runNeed: undefined, runSkip: true }];
const qbRule = () => chance(0.6) ? pick(qbRules) : { ...Q.N39_QB_RULE, readDwell: pick([0, 0.3, 0.5, 0.45]), openSeparation: range(0.5, 3), completionBySeparation: table(), interceptionBySeparation: table(), airTime: { a: range(0.1, 0.5), b: range(0, 0.05), c: range(0, 0.001) }, ...maybe({ resultModel: model(), pOpen: u(), openDeep: range(0, 3), runNeed: pick([1, 2, 99]), manNeed: range(0, 2), manDeep: range(-1, 2), runFar: range(0, 3), runSkip: chance(0.7), fieldCheck: true, readNoise: 1, reactScatter: 0.2, foresee: "drift" }, 0.5) };
qbRules.forEach((rule) => add("qbRule", { rule }, rule)); // 규칙을 읽고 다시 쓴 것이 같은가
const seps = [0, 0.2, 0.42, 0.5, 1, 1.5, 2, 3, 5, 7.06, 9, 12, -1, Infinity], dists = [0, 5, 10, 15, 20, 30, 40, 50, 70];
for (let c = 0; c < 6000; c++) {
  const rule = c < 3000 ? qbRules[c % qbRules.length] : qbRule(), separation = chance(0.3) ? pick(seps) : range(0, 11), distance = chance(0.3) ? pick(dists) : range(0, 60);
  add("probability", { rule: c < 3000 ? c % qbRules.length : rule, separation, distance }, [Q.completionProbability(separation, rule, distance), Q.interceptionProbability(separation, rule, distance), Q.airTime(distance, rule), Q.openNeed(rule, distance - 10), Q.manEase(rule, distance - 10), Q.runExtra(rule, distance - 10)]);
}
for (const d of [...OPEN(), 0, -5]) for (let i = 0; i < qbRules.length; i++) add("needs", { rule: i, depth: d }, [Q.openNeed(qbRules[i], d), Q.manEase(qbRules[i], d), Q.runExtra(qbRules[i], d)]);
function OPEN() { return [5, 20, 19.999999, 5.0000001, 12.5, 40]; }
for (let c = 0; c < 1500; c++) { const rule = qbRule(), qb = spot(15, 40, 18, 28), r = spot(3, 50, 25, 70), vel = spot(-9, 9, -9, 9); add("leadPoint", { qb, receiver: r, vel, rule }, Q.leadPoint(qb, r, vel, rule)); }
for (let c = 0; c < 2500; c++) {
  const n = c < 60 ? c % 20 : int(14, 61), path = c % 25 === 0 ? Array.from({ length: n }, (_, i) => ({ x: 0, y: i * range(0.69, 0.7) })) : track(Math.max(n, 1)).slice(0, n);
  add("breakTime", { path }, Q.breakTime(path) ?? null);
}

// ---- 읽기. 한 플레이처럼 0.1초마다 이어 묻고, 지나친 리시버의 표를 두고 쓴다
const names = ["X", "Y", "Z", "H", "RB"], clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const view = (slot, ready) => clean({ slot, separation: chance(0.05) ? pick([-1, Infinity]) : range(0, 4), depth: chance(0.9) ? pick([range(-3, 30), 20, 5]) : undefined, readyTime: ready, pComplete: chance(0.9) ? u() : undefined, runUp: chance(0.9) ? chance(0.5) : undefined, man: chance(0.9) ? chance(0.4) : undefined });
let last = 0;
for (let c = 0; c < 3000; c++) {
  const rule = c % 3 ? qbRule() : { ...pick(qbRules), pOpen: undefined, runNeed: pick([1, 2, 99]), runSkip: true }, progression = Array.from({ length: int(1, 5) }, () => pick(names)), setTime = chance(0.7) ? tenth(0.8, 2.5) : range(0.8, 2.5), missing = chance(0.1) ? pick(names) : undefined, passed = new Map(), steps = [];
  if (chance(0.8)) progression.splice(0, 9, ...new Set(progression));
  const ready = new Map(names.map((s) => [s, chance(0.2) ? undefined : chance(0.2) ? 0 : chance(0.5) ? tenth(1, 3.5) : range(1, 3.5)]));
  const slow = chance(0.6), hold = new Map(names.map((s) => [s, view(s, ready.get(s))])); // 천천히 바뀌는 눈과 매번 새로 뽑는 눈
  for (let k = int(0, 8); k <= 60; k++) {
    const t = +(k * 0.1).toFixed(3), views = names.filter((s) => s !== missing && (progression.includes(s) || k % 7 === 0)).map((s) => { if (slow && chance(0.9)) return hold.get(s); const v = view(s, ready.get(s)); if (slow) { v.separation *= 0.5; if (v.separation === Infinity) v.separation = 1; } hold.set(s, v); return v; });
    if (!views.some((v) => progression.includes(v.slot))) break; // TypeScript는 여기서 멈춘다 (던질 사람이 없음)
    const out = Q.decideRead(t, setTime, progression, views, rule, passed);
    steps.push({ t, views, out, passed: [...passed].sort((a, b) => (a[0] < b[0] ? -1 : 1)), unpassed: Q.unpassed(views, passed).map((v) => v.slot) });
    if (out.reason === "last_read") { last++; break; }
    if (out.throwTo && chance(0.5)) break;
  }
  add("decideRead", { rule, progression, setTime, steps: steps.map(({ t, views }) => ({ t, views })) }, steps.map(({ out, passed, unpassed }) => ({ out, passed, unpassed })));
}
for (const a of [[], ["--qb=n39"], ["--qb=base"], ["--qb=0.5,0.3"], ["--qb=0.5,0.3,1"], ["--qb=0.5,0.3,0"], ["--qb=0.5,0.3,"], ["--qb=0.5,0.3,x"], ["--qb=,0.3"], ["--qb= 0.5 ,1e-1,2,9"], ["--other", "--qb=0.45,0.5", "--qb=n39"], ["--qb=0.5"], ["--qb="], ["--qb=a,1"], ["--qb=0.5,b,1"], ["--qb=Infinity,1"], ["--qbx=1,2"]]) {
  let out; try { out = Q.qbArg(a) ?? null; } catch (e) { out = { error: e.message }; }
  add("qbArg", { argv: a }, out);
}
for (const c of [{}, { pOpen: 0.5 }, { readDwell: 0.2 }, { readNoise: 0.7 }, { pOpen: 0.3, readDwell: 0.4, readNoise: 2 }]) add("qbCandidate", c, Q.qbCandidate(c));

// ---- 드롭의 종류
for (const a of [[], ["--no-drop-kinds"], ["--no-rollout"], ["--no-rollout", "--no-drop-kinds"], ["x"]]) add("dropArg", { argv: a }, D.dropArg(a) ?? null);
for (const r of [...Object.values(Z.ZONE_ROLES).flatMap(Object.keys), "", "flat", "xhook", "hookflat"]) add("fakeClass", { role: r }, D.fakeClass(r) ?? null);
for (const d of ["quick", "3step", "5step", "7step", "rollout_left", "rollout_right", "play_action", "rollout", "", "screen"]) add("dropKind", { drop: d }, D.dropKind(d) ?? null);
for (const hotRead of [undefined, { trigger: "blitz_unaccounted", target: "Y" }, { trigger: "pressure_time", target: "Z" }]) for (const [r, b] of [[4, 5], [5, 5], [6, 5], [1, 0], [0, 0]]) { const task = { drop: "quick", progression: ["Y"], ...(hotRead ? { hotRead } : {}) }; add("hotTarget", { task, rushers: r, blockers: b }, D.hotTarget(task, r, b) ?? null); }
const curves = Object.values(D.DROP_KINDS).flatMap(Object.values);
for (let c = 0; c < 900; c++) {
  const curve = chance(0.8) ? pick(curves) : { readFrom: 1, path: Array.from({ length: int(6, 20) }, () => [range(1, 9), range(-2, 6)]) }, side = pick([1, -1, 0]), start = { x: chance(0.4) ? pick([3, 4, 160 / 3 - 3, 160 / 3 - 5]) : range(2, 52), y: range(15, 30) }, duration = pick([-1, 0, 0.5, 3, 6, 8, range(1, 7)]), dt = pick([0.1, 0.1, 0.05, 0.13]), sideline = chance(0.8);
  add("dropFrames", { curve, side, start, duration, dt, sideline }, D.dropFrames(curve, side, start, duration, dt, sideline));
}

const seen = {}; for (const c of cases) seen[c.fn] = (seen[c.fn] ?? 0) + 1;
console.log(JSON.stringify(seen), "last_read", last, "passed", cases.filter((c) => c.fn === "decideRead" && c.out.some((s) => s.passed.length)).length);
writeFileSync(process.argv[2], JSON.stringify({ qbRules, cases }, (_, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v)));
