// run.ts와 handoff.ts의 기준 자료를 만든다: node --import <same_math.mjs> run.mjs <out.json>. 견주기는 tests/golden_run.rs.
import { writeFileSync } from "node:fs";
const load = (f) => import(new URL(`../../sim/src/${f}.ts`, import.meta.url));
const R = await load("run"), H = await load("handoff"), { rng } = await load("protection");

const r = rng(20261231), U = (a, b) => a + (b - a) * r(), chance = (p) => r() < p, pickOf = (a) => a[Math.floor(r() * a.length)], int = (n) => Math.floor(r() * n), fixed = (x, d = 2) => +x.toFixed(d);
const cases = [], add = (fn, args, out) => cases.push({ fn, ...args, out });
const run = (f) => { try { return f(); } catch (e) { return { error: e.message }; } };
const nulls = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === undefined ? null : nulls(v)])) : o); // undefined → null
const lim = () => ({ vMax: U(7, 10.5), a0: U(6, 9), v0: U(10.6, 12.5), dMax: U(4, 7), aLat: U(4, 8) });

// ---- 명령줄 ----
const n1 = (a, b) => () => String(fixed(U(a, b))), q11 = (a, b) => () => Array.from({ length: 11 }, () => U(a, b)).sort((x, y) => x - y).map((x) => x.toFixed(2)).join(",");
const RULE_ARGS = [["w-aim", n1(0, 3)], ["aim-kind", () => pickOf(["lane", "miss", "line"])], ["aim-cap", n1(0.5, 4)], ["aim-hole", n1(0, 2)], ["front-hold", n1(0, 3)], ["edge-contain", n1(0, 4)], ["edge-standoff", n1(1, 5)], ["edge-cls", () => pickOf(["front", "lb", "front,lb", "back,front,lb"])],
  ["edge-one"], ["edge-go", n1(0.5, 3)], ["edge-follow"], ["edge-speed", n1(0.3, 1)], ["engaged-speed", n1(0, 2)], ["chase-through"], ["chase-speed", n1(0.4, 1)], ["chip", n1(0.5, 6)], ["shed-rate", n1(0, 1)], ["contact", () => pickOf(["any", "mine", "brush", "pick"])], ["brush-slow", n1(0.2, 1)],
  ["pursuit-speed", () => [U(0.3, 1), U(0.3, 1), U(0.3, 1)].map((x) => x.toFixed(2)).join(",")], ["lb-hold", n1(0, 5)], ["lb-hold-q", q11(0, 5)], ["lb-gap", n1(1, 5)], ["lb-go", n1(0.5, 3)], ["contact-q", q11(0.4, 1.6)], ["standoff", n1(0.3, 1.5)], ["pull-standoff", n1(0.2, 1.5)], ["pull-gain", n1(1, 6)], ["pull-meet", n1(1, 4)], ["edge-standoff-q", q11(1, 6)],
  ["no-edge"], ["box-back"], ["box-back", () => "depth"], ["box-back", () => `${U(0, 1.5).toFixed(2)},${U(0.2, 1).toFixed(2)}`], ["no-box-back"], ["no-lane"], ["lane", () => pickOf(["off", "inside", "inside:0.3", "inside:0.5:blind", "inside:1", "pick:-0.3,-0.2,-0.5,-0.4,-1,-0.4,0.3", "pick:0,0,0,-1,-2,1,0"])],
  ["seven", () => [U(0.4, 1), U(0, 0.6), U(0.3, 2), U(0.2, 0.9), U(0.4, 0.9), U(0.8, 1.6), U(0, 1.5)].map((x) => x.toFixed(3)).join(",")]];
const flag = ([name, val]) => (val ? `--${name}=${val()}` : `--${name}`);
const argvOf = () => { const n = pickOf([0, 1, 1, 2, 2, 3, 5]); return Array.from({ length: n }, () => flag(pickOf(RULE_ARGS))); };
const KICKS = [[], ["--kick"], ["--kick=help"], ["--kick=k3"], ["--reach=1,5"], ["--reach=0.8,4.5,2,0.1"], ["--wide-zone=0.7,5"], ["--reach=0.6,3", "--wide-zone=0.5,6", "--kick"], ["--wr-climb"], ["--wr-release"], ["--no-wr-release"], ["--wr-climb=1.5,3", "--kick=k3"]];
const addArgs = (argv) => add("rule_args", { argv }, run(() => nulls(R.ruleOverrides(argv))));
for (const a of RULE_ARGS) addArgs([flag(a)]);
for (const s of ["--seven=1,2", "--seven=1,2,3,4,5,6,x", "--contact=foo", "--contact-q=1,2", "--contact-q=1,1,1,1,1,1,1,1,1,1,0", "--box-back=1", "--box-back=-1,1", "--box-back=a,b", "--box-back=1,0", "--box-back=", "--lane=foo", "--lane=inside:x", "--lane=inside:-1", "--lane=pick:1,2", "--w-aim=", "--w-aim= 0x10", "--w-aim=+1e-1", "--w-aim=.5", "--w-aim=5.", "--pursuit-speed=", "--unknown=3", "--box-back=1,2,3"]) addArgs([s]);
for (const v of ["pick:1,2,3,4,5,6,", "pick: 1,2,3,4,5,6 ,7", "pick:0x1,2,3,4,5,6,7", "pick:inf,2,3,4,5,6,7", "pick:nan,2,3,4,5,6,7", "inside:inf", "inside:infinity", "inside:0x1", "inside: 0.5", "inside: ", "inside:", "inside:0.5:", "inside:0.5:blind:x", "inside:0.5:x", "inside:nan", "inside:-0"]) addArgs([`--lane=${v}`]); // 자바스크립트의 Number로 읽는다
addArgs(["--no-edge", "--edge-standoff=2.94", "--edge-one"]); addArgs(["--box-back", "--no-box-back"]); addArgs(["--chase-speed=0.9", "--seven=1,2,3,4,5,6,7"]); addArgs(["--w-aim=1", "--w-aim=2"]);
for (let i = 0; i < 300; i++) addArgs(argvOf());
for (const argv of [...KICKS, ["--kick=foo"], ["--kick", "--kick=help"], ["--no-reach"], ["--no-reach", "--reach=1,5"], ["--reach=1"], ["--reach=1,-5"], ["--wide-zone=1,x"], ["--no-wr-release"], ["--wr-release", "--wr-climb=1"], ["--wr-climb=x"], ["--wr-climb=1,2,3"], ["--wr-climb="]]) add("scheme_args", { argv }, run(() => nulls(R.schemeOverrides(argv))));
for (const argv of [[], ["--no-handoff-spread"], ["--no-handoff-spread", "--handoff-spread=all"], ...["lateral", "all", "none", "n30", "n30_all", "foo", ""].map((x) => [`--handoff-spread=${x}`])]) add("spread_arg", { argv }, run(() => H.spreadArg(argv) ?? null));

// ---- 장면 ----
const BALL = 80 / 3, jit = (x, y, s) => ({ x: x + U(-s, s), y: y + U(-s, s) });
const KINDS = ["man", "zone", "wide", "power", "counter", "lead", "mixed"];
function blockersOf(dir, kind, aimX) {
  const s = pickOf([0, 0.1, 0.6]), out = [], n = 5;
  const role = (k) => { const slot = dir > 0 ? k : 4 - k;
    if (kind === "man" || (kind === "mixed" && chance(0.4))) return chance(0.5) ? undefined : { scheme: "man", dir: 1 };
    if (kind === "zone" || kind === "wide") return { scheme: "zone", dir, wide: kind === "wide", slot };
    if (kind === "counter" && slot === 0) return { scheme: "gap", dir, slot, pull: true, kind: "pull2" };
    return kind === "lead" ? { scheme: "zone", dir, wide: false, slot } : { scheme: "gap", dir, slot, pull: slot === 1 }; };
  for (let k = 0; k < n; k++) out.push({ pos: jit(BALL + (k - 2) * 1.5, -0.6, s), lim: lim(), role: role(k) });
  if (chance(0.7)) out.push({ pos: jit(BALL + dir * pickOf([4.2, -4.2, 7]), -0.7, s), lim: lim(), role: kind === "man" || kind === "lead" ? { scheme: "man", dir: 1, noFront: false } : { scheme: kind === "zone" || kind === "wide" ? "zone" : "gap", dir, slot: pickOf([4, 0]), wide: false, pull: false } });
  for (let k = int(4); k > 0; k--) out.push({ pos: jit(pickOf([5, 12, 42, 49]), -1, 1.5), lim: lim(), role: { scheme: "man", dir: 1, noFront: true } });
  if (kind === "lead" || chance(0.15)) out.push({ pos: jit(BALL, -4.5, 0.8), lim: lim(), role: { scheme: "man", dir, kind: "lead", ...(chance(0.8) ? { aimX } : {}) } });
  return out;
}
function defendersOf() {
  const out = [], push = (x, y, cls, s) => out.push({ pos: jit(x, y, s), lim: lim(), cls }), odd = chance(0.4);
  for (const x of odd ? [-4.5, 0, 4.5] : [-5.5, -1.5, 1.5, 5.5]) push(BALL + x, 1.1, "front", 0.7);
  for (const x of odd ? [-6.5, -2, 2, 6.5] : [-4, 0, 4]) push(BALL + x, Math.abs(x) > 6 ? 1.2 : 4.5, "lb", 0.9);
  for (const [x, y] of [[-18, 5], [18, 6], [-7, 7], [6, 11]]) if (chance(0.95)) push(BALL + x, y, "back", 2);
  return out;
}
const sceneOf = (kind = pickOf(KINDS)) => { const dir = pickOf([1, -1]), aim = { x: BALL + dir * U(-1, 7), y: pickOf([0, 0, 1, -0.5]) }; return { dir, aim, kind, blockers: blockersOf(dir, kind, aim.x), defenders: defendersOf() }; };
const schemePatch = () => ({ ...(chance(0.25) ? { shared: true } : {}), ...(chance(0.15) ? { zoneStep: 0.3, zoneTrack: 0.6, zoneBack: 1, hingeFlow: 1.5, pullDepth: 1, pullSpeed: 0.8 } : {}) });
const SHARED0 = { ...R.SHARED }, SHAREDS = [SHARED0, { firstLevel: 10, secondLevel: 3, boxPad: 2, secondDepth: 7 }];
const policy = (c, ds, bs, x0, x1) => 0.4 * Math.sin(c.pos.x + ds[0].pos.y - bs[0].x) + (ds[1].engaged ? 0.1 : 0) + (x1 < 100 ? 0.001 * (x1 + x0) : 0);

// ---- 부품 ----
const plain = (st) => st.map((s) => ({ home: s.home, target: s.target, reserved: s.reserved ?? -1, pullTo: s.pullTo ?? null, meetFrom: s.meetFrom ?? null, climb: s.climb ?? null, boxed: s.boxed ?? 0 }));
for (let i = 0; i < 4000; i++) {
  const s = sceneOf(), b = s.blockers.map((x) => ({ pos: x.pos, role: x.role ?? { scheme: "man", dir: 1 } })), d = s.defenders.map(({ pos, cls }) => ({ pos, cls })), bp = b.map((x) => x.pos), dp = d.map((x) => x.pos);
  const scheme = { ...schemePatch(), ...R.schemeOverrides(KICKS[i % KICKS.length]) }, sr = { ...R.DEFAULT_SCHEME_RULE, ...scheme }, leave = chance(0.2) ? int(d.length) : -1, maxReach = pickOf([12, 12, 4]), shared = pickOf(SHAREDS); Object.assign(R.SHARED, shared);
  add("assign", { blockers: b, defenders: d, scheme: nulls(scheme), leave, maxReach, shared }, { plan: plain(R.assignSchemeBlocks(b, d, sr, maxReach, leave)), run: R.assignRunBlocks(bp, dp, maxReach), edges: R.lineEdges(bp, dp), span: R.lineSpan(bp) ?? null,
    box: [R.BOX_BACK, R.BOX_BACK_DEPTH].map((bb) => dp.map((p) => R.boxWeight(p, R.lineSpan(bp), bb))) });
}
Object.assign(R.SHARED, SHARED0);
add("assign", { blockers: [], defenders: [{ pos: { x: 1, y: 1 }, cls: "front" }], scheme: {}, leave: -1, maxReach: 12, shared: SHARED0 }, { plan: [], run: [], edges: R.lineEdges([], [{ x: 1, y: 1 }]), span: null, box: [R.BOX_BACK, R.BOX_BACK_DEPTH].map((bb) => [R.boxWeight({ x: 1, y: 1 }, undefined, bb)]) });
for (let i = 0; i < 300; i++) { const q = Array.from({ length: pickOf([2, 5, 11]) }, () => U(-3, 3)), u = pickOf([0, 1, -0.5, 1.5, r(), r(), r()]); add("quantile", { q, u }, R.quantileDraw(q, u)); const p = H.SPREAD_P, z = p.map(() => U(-2, 2)); add("quantile_at", { q: z, u }, H.quantileAt(p, z, u)); }
/** 규칙의 바꿀 것: 명령줄과, 명령줄에 없는 진단용 이름. */
const EXTRA = [{ turnStep: 5 }, { turnStep: 25 }, { engageAssignedOnly: true }, { blockCarry: 0 }, { boxBack: { side: [1, 6], depth: [3, 9], read: 0.3 } }, { look: 3, sigma: 1.5, wBlocked: 0.1 }, { readDelay: { front: 0, lb: 0.1, back: 0.2 } }, { leadGain: { front: 0, lb: 1, back: 2 } }, { edgeOne: false }];
const ruleOf = () => { const argv = argvOf(), extra = chance(0.3) ? pickOf(EXTRA) : {}; return { argv, extra, rule: { ...R.DEFAULT_RUN_RULE, ...R.ruleOverrides(argv), ...extra } }; };
for (let i = 0; i < 1500; i++) { // 수비수 한 명과 볼캐리어의 걸음을 따로 (why와 안쪽 상태까지)
  const { argv, extra, rule } = ruleOf(), s = sceneOf(), cls = pickOf(["front", "lb", "back"]), v = () => ({ x: U(-6, 6), y: U(-6, 6) }), aimSide = pickOf([0, 0, 1, -1]), aim = chance(0.7) ? { x: BALL + U(-6, 6), y: U(-3, 6) } : undefined, bounds = chance(0.5) ? [BALL + U(-12, -1), BALL + U(1, 12)] : [undefined, undefined];
  const d = { pos: jit(BALL + U(-5, 5), U(0, 7), 0), vel: { x: 0, y: 0 }, lim: lim(), cls, ...(chance(0.3) ? { edge: true } : {}), ...(chance(0.2) ? { standoff: U(1, 5) } : {}), ...(chance(0.2) ? { lbDepth: U(1, 5) } : {}), ...(chance(0.2) ? { reach: U(0.5, 2) } : {}), ...(chance(0.2) ? { box: r() } : {}), ...(chance(0.4) ? { shedAfter: U(0, 1.5) } : {}) };
  const c = { pos: { x: BALL + U(-4, 4), y: U(-6, 3) }, vel: v(), lim: lim() }, ds = s.defenders.map((x) => ({ ...x, vel: v(), engaged: chance(0.3) })), bl = s.blockers.map((x) => ({ x: x.pos.x + U(-1, 1), y: x.pos.y + U(0, 4) })), bv = bl.map(v), shedPace = pickOf([1, 1, 3]), slow = pickOf([1, 1, 0.6]), t0 = U(0, 2), drag = pickOf([1, 1, 0.4]);
  const args = structuredClone({ argv, extra, d, c, ds, bl, bv: chance(0.8) ? bv : null, shedPace, slow, t0, drag, aim: aim ?? null, aimSide, bounds: bounds[0] === undefined ? null : bounds });
  const out = [], bm = { pos: { ...bl[0] }, vel: { x: 0, y: 0 }, lim: lim() }; args.bm = structuredClone(bm);
  for (let k = 0; k < 40; k++) {
    R.stepCarrier(c, ds, rule, 0.02, bounds[0], bounds[1], drag, k % 10 === 9 ? R.turned(c, 0.2) : undefined, aim, aimSide);
    R.stepRunDefender(d, t0 + k * 0.02, c, bl, rule, 0.02, args.bv ? bv : undefined, shedPace, slow);
    if (k % 2) R.stepRunBlocker(bm, d.pos, c.pos, rule, 0.02); else R.stepRunBlocker(bm, d.pos, c.pos, rule, 0.02, 0.7, 3);
    out.push([c.pos.x, c.pos.y, c.vel.x, c.vel.y, d.pos.x, d.pos.y, d.vel.x, d.vel.y, d.engagedTime ?? 0, +!!d.engaged, +!!d.free, bm.pos.x, bm.pos.y, bm.vel.x, bm.vel.y, d.why]);
  }
  add("steps", args, out);
}

// ---- 핸드오프 ----
const handLims = [{ vMax: 9.9, a0: 7.5, v0: 11.5, dMax: 6, aLat: 6.5 }];
for (let i = 0; i < 6000; i++) {
  const start = { x: BALL + pickOf([0, U(-6, 6), U(-1, 1)]), y: pickOf([U(-9, -3), U(-7.5, -4), U(-2, 0.5)]) }, aim = { x: pickOf([BALL, start.x, BALL + U(-9, 9), BALL + U(-25, 25)]), y: pickOf([0, U(-2, 3)]) }, l = chance(0.5) ? handLims[0] : lim(), shotgun = chance(0.5), spread = pickOf([undefined, "lateral", "all", "none", "n30", "n30_all"]), seed = chance(0.9) ? int(1e6) : undefined;
  const st = H.handoffStateOf(start, aim, BALL, shotgun);
  add("handoff", { start, aim, lim: l, shotgun, spread: spread ?? null, seed: seed ?? null }, { script: H.handoffScript(start, aim, BALL, { shotgun, lim: l, spread, seed }), n21: H.handoffScriptN21(start, aim, BALL), dir: H.playDirOf(start, aim, BALL), state: { time: st.time, forward: st.forward, lateralShare: st.lateralShare, speed: st.speed }, spot: H.handoffSpot(start, aim, st), kind: H.handoffKindOf(start, aim, BALL) });
  const L = pickOf([0, U(0, 1), U(0, 6), U(5, 14)]), T = U(0.3, 2.5), v = U(0.3, 8), p = H.speedProfile(L, T, v, l);
  add("profile", { L, T, v, lim: l, start, aim }, { f: p.f, wait: p.wait, speed: p.speed, capped: p.capped, cruise: p.cruise, at: [0, 0.1, 0.5, 0.9, 1.3, 2, 2.6].map(p.at), path: H.straightScript(start, aim, T, v, l) });
}

// ---- 런 전체 ----
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
/** 궤적의 모든 수의 비트를 섞은 값 (-0은 0으로). */
const hash = (o) => { let a = 2166136261, b = 5381; const eat = (p) => { for (const x of [p.x, p.y]) { f64[0] = x + 0; for (const w of u32) { a = Math.imul(a ^ w, 16777619); b = Math.imul(b, 33) + w ^ (b >>> 15); } } }; o.carrier.forEach(eat); o.blockers.forEach((q) => q.forEach(eat)); o.defenders.forEach((q) => q.forEach(eat)); return [a >>> 0, b >>> 0]; };
const RUNS = 10000, FULL = 12;
const ALL = [[], ...RULE_ARGS.map((a) => a)]; // 명령줄의 모든 이름을 한 번씩 더 앞세운다
for (let i = 0; i < RUNS; i++) {
  const s = sceneOf(), { argv, extra } = ruleOf(), lead = ALL[i % ALL.length]; if (lead.length) argv.unshift(flag(lead));
  const rule = { ...R.DEFAULT_RUN_RULE, ...R.ruleOverrides(argv), ...extra }, scheme = { ...schemePatch(), ...R.schemeOverrides(pickOf(KICKS)) }, cl = lim(), start = { x: BALL + U(-4, 4), y: U(-8, -4) };
  const script = chance(0.9) ? H.handoffScript(start, s.aim, BALL, { shotgun: chance(0.5), lim: cl, spread: pickOf(["none", "lateral", "all"]), seed: i }) : [{ x: start.x, y: chance(0.5) ? -4 : 1 }], nb = s.blockers.length, nd = s.defenders.length;
  const inp = { carrierScript: script, carrierLim: cl, blockers: s.blockers, defenders: s.defenders };
  if (chance(0.9)) { inp.xMin = 0; inp.xMax = 160 / 3; }
  if (chance(0.3)) inp.goalY = U(2, 20);
  if (chance(0.85)) inp.schemeRule = { ...R.DEFAULT_SCHEME_RULE, ...scheme };
  if (chance(0.8)) inp.aim = s.aim;
  if (chance(0.8)) inp.lane = { dir: s.dir, ballX: BALL, cutback: chance(0.75), seed: chance(0.8) ? i * 7 + 1 : undefined };
  const target = () => int(nd + 1) - 1, diag = r();
  if (diag < 0.02) inp.planFrom = { blockers: s.blockers.map((b) => jit(b.pos.x, b.pos.y, 1)), defenders: s.defenders.map((d) => jit(d.pos.x, d.pos.y, 1)) };
  else if (diag < 0.04) inp.planTargets = s.blockers.map(target);
  else if (diag < 0.06) inp.planSchedule = Array.from({ length: 1 + int(20) }, () => Array.from({ length: nb }, target));
  else if (diag < 0.08) inp.ghosts = [int(nd), int(nd)];
  else if (diag < 0.11) inp.leave = int(nd);
  else if (diag < 0.14) inp.fixedTargets = s.blockers.map(target);
  const usePolicy = chance(0.05), seed = chance(0.85) ? int(2 ** 31) : undefined, duration = pickOf([12, 12, 10, 3]), dt = pickOf([0.02, 0.02, 0.02, 0.02, 0.05, 0.01]);
  if (usePolicy) inp.carrierPolicy = policy;
  const o = R.simulateRun(inp, rule, duration, seed === undefined ? undefined : rng(seed), dt), full = i % FULL === 0;
  const { carrierPolicy, ...rest } = inp;
  add("run", { inp: rest, scheme: inp.schemeRule ? nulls(scheme) : null, argv, extra, policy: usePolicy, seed: seed ?? null, duration, dt }, { contactTime: o.contactTime ?? null, contactY: o.contactY ?? null, endTime: o.endTime, gain: o.gain, ended: o.ended, laneX: o.laneX ?? null, engaged: o.engaged ?? null, frames: o.carrier.length, hash: hash(o), ...(full ? { paths: [o.carrier, ...o.blockers, ...o.defenders].map((q) => q.flatMap((p) => [p.x, p.y])) } : {}) });
}
// 큰 글은 한 번에 만들지 않는다
// ---- 구멍 뽑기: 사이드라인 가까이와, 고를 구멍이 하나도 없는 자리 (seed가 없을 때만. 답은 NaN이라 null로 적힌다) ----
const LN = await load("lane");
for (let i = 0; i < 400; i++) {
  const far = i % 8 === 0, body = () => ({ pos: { x: U(0, 53), y: U(-6, 8) }, vel: { x: U(-6, 6), y: U(-3, 8) } }), c = body(), ds = Array.from({ length: int(8) }, body), bl = Array.from({ length: int(6) }, () => body().pos), w = LN.LANE_TERMS.map(() => pickOf([0, U(-2, 1)])), aimX = U(0, 53), p = { dir: pickOf([1, -1]), ballX: far ? 100 : U(2, 51), cutback: true, ...(far || chance(0.3) ? {} : { seed: int(1e6) }) };
  add("pick_lane", { c, ds, bl, aimX, p, w }, LN.pickLane(c, ds, bl, aimX, p, Object.fromEntries(LN.LANE_TERMS.map((k, j) => [k, w[j]])), 0, 160 / 3));
}
writeFileSync(process.argv[2], '{"cases":[\n' + cases.map((c) => JSON.stringify(c)).join(",\n") + "\n]}\n");
const by = {}; for (const c of cases) by[c.fn] = (by[c.fn] ?? 0) + 1;
const ended = {}; for (const c of cases) if (c.fn === "run") ended[c.out.ended] = (ended[c.out.ended] ?? 0) + 1;
console.log(by, ended);
