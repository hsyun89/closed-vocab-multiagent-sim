// engine.ts, passengine.ts, intent.ts, cells.ts의 답을 적는다 (tests/golden_eval.rs가 견준다). 검증용 수비(heldOut)는 쓰지 않는다.
// 부르기: node --import file:///…/engine/golden/same_math.mjs engine/golden/eval.mjs <나올 파일>. 일을 여러 스레드로 나누고, 명령줄은 자식 프로세스로 부른다.
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
const at = (p) => new URL(`../../sim/src/${p}`, import.meta.url), root = new URL("../../", import.meta.url);

// ---- 일의 목록 ----
const NAMES = ["default", "v", "n39", "q0", "r", "e1:0.5,1.5", "e1:0,2", "e2:1.5", "e2:.5", "e3:0.7,1.2", "f1:1.5,1", "f1:1,", "f2:2", "f3:1.5,1,0.8", "g:1.5,1,0.5", "g:1.2, 0.8 ,0", "g:1e0,,1", '{"dropSpeed":9,"sinkWeight":0.4,"sinkWidth":4,"sinkMax":22}', "{}",
  'k@{"zone":{"deepWeight":0.4},"qb":{"runNeed":3,"manNeed":null}}', "k@{}", 'k@{"tempo":{"stopTime":1.6,"settleLength":0.3},"man":{"cushionTime":0.2}}', 'r@{"zone":{"matchFrom":1,"matchRate":2,"matchTop":0.9},"man":{"gain":0.5,"closeGain":2}}', 'g:1.5,1,0.5@{"after":{"tackleRate":2},"ball":{"gain":4},"qb":{"foresee":"drift","airTime":{"a":0.3,"b":0.02,"c":0.0005}}}', 'e2:2@{"after":{"turnDelay":0.4,"keepSpeed":0.5}}', "r@{}",
  "", "x", "e1:1", "e1:1,2,3", "e2:1,2", "e4:1", "e1:1.2.3,1", "e1:", "f1:1", "f2:1,2", "f3:1,2", "f2:-1", "g:1,2", "g:a,b,c", "g:", 'k@{"after":{}}', 'q@{"zone":{}}', 'r@{"line":{}}', "r@", "@{}", 'v@{"zone":{}}', "r@{", "e1:1@{}"];
// 뒤의 숫자는 시드의 바탕, 그 뒤는 시험의 번호. cli는 intent.ts의 모듈이 읽는 명령줄
const INTENT = [[{ name: "default" }, 1234, ["R6", "R7", "R8"]], [{ name: "default" }, 500000, ["R1"]], [{ argv: ["--no-lane"], noAim: true }, 7919, ["R5", "R4"]], [{ scheme: ["--kick=k3"], shared: true }, 7919, ["R9"]], [{ schemeBlocking: false }, 7919, ["R3"]], [{ handoffSpread: "none", snapSpread: { x: 0.2, y: 0.1 } }, 7919, ["R2"]], [{ handoffSpread: "all" }, 42, ["R11"]], [{ argv: ["--seven=0.5,0.4,2,0.5,0.6,1.2,1.5"] }, 7919, ["X3"]],
  [{ name: "n39" }, 7919, ["P1", "P2", "P7"]], [{ pass: { after: false } }, 7919, ["Y1", "Y2"]], [{ name: "e3:0.7,1.2" }, 99, ["P3", "P9"]], [{ name: "g:1.5,1,0.5" }, 7919, ["P4", "P5", "P6"]], [{ pass: { drop: "--no-drop-kinds" } }, 7919, ["D1", "D2", "D3"]], [{ pass: { drop: "--no-rollout" } }, 7919, ["D2"]], [{ name: "v" }, 3, ["P8", "P10", "P11"]], [{ pass: { qb: { openSeparation: 99, openDeep: 99 } } }, 7919, ["P2", "P11", "Y1"]], [{ pass: { qb: { pressureRelease: 0 } , drop: "--no-drop-kinds" } }, 7919, ["P10", "D3"]], [{ name: "default" }, 7919, ["none"]]];
const F = "--formations=gun_2x2,i_form", S = "--seeds=6";
const CELLS = [[S], [S, "--bundle=v2", "--step=5", "--jitter=0.1", "--seed-bases=7919,100000,200000"], [S, "--bundle=v2", "--band=flat", "--step=2", F], [S, "--band=matchup", "--concepts=Power,Iso,Counter"], [S, F, "--shared", "--shared-constants=10,3,2", "--step=5"], [S, F, "--kick", "--no-edge"], [S, F, "--kick=k3", "--bundle=v2", "--concepts=Counter,Power"], [S, F, "--kick=help"], [S, F, "--handoff-accel=0.35", "--gun-back=play_side"], [S, F, "--handoff=n21", "--no-aim"], [S, F, "--handoff-accel=0", "--handoff=n21"], [S, F, "--no-scheme", "--engage-assigned"],
  [S, F, "--no-handoff-spread", "--w-aim=2", "--aim-kind=lane"], [S, F, "--handoff-spread=n30", "--snap-spread=0.133", "--leave=aim"], [S, F, "--handoff-spread=n30_all", "--contact=mine", "--brush-slow=0.7"], [S, F, "--no-lane", "--seven=5.5,0.4,2,0.5,0.9,1.2,1.5"], [S, F, "--lane=inside:0.7:blind", "--box-back", "--lb-hold=3"], [S, F, "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,0.4", "--pull-meet=3"], [S, F, "--rule=params/run_play.json", "--scheme=params/run_scheme.json"], [S, F, "--edge-one", "--edge-follow", "--edge-standoff-q=1,1.5,2,2.5,3,3.5,4,4.5,5,5.5,6", "--edge-cls=front,lb"], [S, F, "--contact-q=0.5,0.6,0.7,0.8,0.9,1,1.1,1.2,1.3,1.5,2", "--pursuit-speed=0.5,0.6,0.5", "--jitter=2"],
  [S, "--formations=singleback_te", "--concepts=Base", "--bundle=v2"], ["--seeds=1", "--formations=i_form", "--concepts=Iso", "--bundle=v2", "--jitter=0.1"], [S, "--rule=", "--scheme=", "--w-aim=", "--handoff-accel=", "--shared-constants=", "--out=", F], ["--seeds=37", "--formations=i_form", "--band=matchup", "--seed-bases=5,4294967000"], [S, "--contact=x"], [S, "--handoff-spread=x"], [S, "--snap-spread=-1"], [S, "--lane=x"], [S, "--seven=1"], [S, "--box-back=1"], ["--seeds=0x2", F, "--w-aim=0x1", "--step=0x5", "--jitter= .1 ", "--seed-bases=0x10,1e3"], [S, F, "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,", "--snap-spread=0x1"]];
const CLI = [["--only=X1", "--md"], ["--only=P2,D2", "--pass=v"], ["--only=D1", "--no-drop-kinds"], ["--only=R8", "--gun-back=play_side"], ["--only=R5", "--gun-back=play_side", "--handoff-spread=none", "--md"], ["--only=R10", "--r10-one"], ["--only=P1", "--pass-n39", "--pass=v"], ["--only=P6", "--qb=0.6,0.4,0.5"], ["--only=Y2", "--qb=base", "--no-rollout"], ["--only=P4", "--qb=n39"], ["--only=R7,zz", "--shared"], ["--only=X2", "--kick=help", "--no-edge"], ["--only=R8", "--handoff=n21", "--no-aim", "--no-lane"], ["--only=R3", "--snap-spread=0.133", "--w-aim=2"], ["--only="], ["--only=P1", "--pass=x@"], ["--only=P1", "--pass=e1:1"], ["--only=P1", "--qb=x"], ["--only=R1", "--handoff-spread=x"]];
const range = (n) => Array.from({ length: n }, (_, i) => i);
const JOBS = [["x4", 5], ...INTENT.map((_, i) => ["intent", i]), ...CLI.map((_, i) => ["cli", i]), ...CELLS.map((_, i) => ["cells", i]), ...NAMES.map((_, i) => ["name", i]), ...range(60).map((i) => ["options", i]), ...range(4).map((i) => ["r10", i]), ...range(12).map((i) => ["table", i]), ["edits", 0], ["stats", 0], ["files", 0], ["defaults", 0]];

if (isMainThread) {
  const out = Array(JOBS.length), t0 = performance.now(); let next = 0;
  await Promise.all(range(Math.max(2, availableParallelism() - 2)).map(() => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url)), give = () => { if (next < JOBS.length) w.postMessage(next++); else { w.terminate(); ok(); } };
    w.on("message", ([i, cases, ms]) => { out[i] = cases; if (ms > 25000) console.log(JOBS[i].join(" "), `${(ms / 1000).toFixed(0)}초`); give(); }); w.on("error", no); give();
  })));
  const cases = out.flat(), n = {}; for (const c of cases) n[c.fn] = (n[c.fn] ?? 0) + 1;
  writeFileSync(process.argv[2], `{"cases":[\n${cases.map((c) => JSON.stringify(c)).join(",\n")}\n]}\n`);
  console.log(cases.length, JSON.stringify(n), `${((performance.now() - t0) / 1000).toFixed(0)}초`);
} else {
  const { rng } = await import(at("protection.ts")), { loadLimits } = await import(at("sim.ts")), { runInputOf } = await import(at("runplay.ts")), { redrawn } = await import(at("redraw.ts"));
  const { DEFAULT_ENGINE, ruleEngine } = await import(at("engine.ts")), { engineOf, sightRule } = await import(at("passengine.ts")), { dropArg } = await import(at("dropkinds.ts"));
  const { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides } = await import(at("run.ts")), { DEFAULT_QB_RULE } = await import(at("qb.ts")), { DEFAULT_ZONE_RULE } = await import(at("zone.ts"));
  const { mirrorPlay, r10Gains, r10Verdict, runAllTests, x4Cell, x4Verdict } = await import(at("intent.ts"));
  const { cellTable, interactionShare, jittered, matchupOfPlays, minCover, printTable, summarize, varianceParts } = await import(at("cells.ts")), { loadRule, loadScheme } = await import(at("measure.ts"));
  const { buildDefense, CONCEPTS, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2, FORMATIONS, runPlayOf } = await import(at("bundle.ts")), { loadPlay } = await import(at("validate.ts"));

  const LIMITS = loadLimits(fileURLToPath(new URL("params/l0_kinematics.json", root))), SETUP = { ballX: 160 / 6, losY: 30 };
  const ex = Object.fromEntries(["inside_zone", "outside_zone", "power", "counter", "iso", "curl_flat", "four_verticals", "slant_flat", "smash", "defense_cover2", "defense_cover3", "defense_man_free"].map((f) => [f, loadPlay(fileURLToPath(new URL(`examples/${f}.json`, root)))]));
  const RUNS = ["inside_zone", "outside_zone", "power", "counter", "iso"], PASSES = ["curl_flat", "four_verticals", "slant_flat", "smash"], DEFS = ["defense_cover2", "defense_cover3", "defense_man_free"];
  const SPECS = [...DEFENSE_BUNDLE, ...DEFENSE_BUNDLE_V2].filter((d) => !d.heldOut);
  let cases, r;
  const add = (fn, args, out) => cases.push({ fn, ...args, out }), pick = (a) => a[Math.floor(r() * a.length)], has = (p) => r() < p, int = (a, b) => Math.floor(a + (b - a + 1) * r());
  const res = (f) => { try { return f(); } catch (e) { return e.constructor === Error ? { error: e.message } : { crash: true }; } };
  const policy = (c, ds, bs, x0, x1) => 0.4 * Math.sin(c.pos.x + ds[0].pos.y - bs[0].x) + (ds[1].engaged ? 0.1 : 0) + 0.001 * (x1 + x0);
  /** 엔진의 설명 (JSON) → 엔진. tests/golden_eval.rs의 engine과 같다. */
  const engine = (e) => {
    if (e.name !== undefined) return engineOf(e.name);
    const p = e.pass ?? {};
    return ruleEngine({ ...(e.argv ? { runRule: { ...DEFAULT_RUN_RULE, ...ruleOverrides(e.argv) } } : {}), ...(e.scheme || e.shared ? { schemeRule: { ...DEFAULT_SCHEME_RULE, shared: !!e.shared, ...schemeOverrides(e.scheme ?? []) } } : {}), ...(e.schemeBlocking === false ? { schemeBlocking: false } : {}), ...(e.policy ? { carrierPolicy: policy } : {}), handoffAccel: e.handoffAccel, handoff: e.n21 ? "n21" : undefined, noAim: e.noAim, handoffSpread: e.handoffSpread, snapSpread: e.snapSpread, leaveAim: e.leaveAim,
      ...(p.after === false ? { afterCatchRule: false } : {}), ...(p.inBounds !== undefined ? { inBounds: p.inBounds } : {}), ...(p.drop ? { dropKinds: dropArg([p.drop]) } : {}), ...(p.qb ? { qbRule: { ...DEFAULT_QB_RULE, ...p.qb } } : {}), ...(p.zone ? { zoneRule: { ...DEFAULT_ZONE_RULE, ...p.zone } } : {}) });
  };
  const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
  const hash = (points) => { let a = 2166136261, b = 5381; for (const p of points) for (const x of [p.x, p.y]) { f64[0] = x + 0; for (const w of u32) { a = Math.imul(a ^ w, 16777619); b = Math.imul(b, 33) + w ^ (b >>> 15); } } return [a >>> 0, b >>> 0]; };
  const spots = (...traces) => traces.flat().flatMap((p) => p.frames.map((f) => f.pos));
  const runOut = (q) => ({ gain: q.gain, endTime: q.endTime, ended: q.ended, contactTime: q.contactTime ?? null, contactGain: q.contactGain ?? null, handoffTime: q.handoffTime, hash: hash(spots(q.players, q.defenders)) });
  const passOut = (q) => ({ setTime: q.setTime, pass: q.pass ?? null, sack: q.sack ?? null, pressureTime: q.pressureTime ?? null, beaten: q.beaten, after: q.afterCatch ? [q.afterCatch.yards, q.afterCatch.gain, q.afterCatch.endTime, q.afterCatch.ended] : null, hash: hash(spots(q.players, q.defenders, q.rushers)) });
  const snapOut = (q) => ({ gain: q.gain, endTime: q.endTime, ended: q.ended, hash: hash([...q.carrier, ...q.blockers.flat(), ...q.defenders.flat()]) });
  const ctx = (goalY) => ({ setup: SETUP, limits: LIMITS, ...(goalY === undefined ? {} : { goalY }) });
  const playCases = (e, runs, passes) => {
    const g = res(() => engine(e)), args = [];
    if (g.error || g.crash) return add("engine", { e }, g);
    for (let i = 0; i < runs; i++) args.push(["run", { off: pick(RUNS), def: pick(DEFS), seed: has(0.9) ? int(0, 5e6) : null }]);
    for (let i = 0; i < runs; i++) args.push(["snap", { off: pick(RUNS), def: pick(DEFS), seed: has(0.9) ? int(0, 5e6) : null }]);
    for (let i = 0; i < passes; i++) args.push(["pass", { off: pick(PASSES), def: pick(DEFS), seed: has(0.9) ? int(0, 5e6) : null, ...(has(0.3) ? { goalY: int(35, 60) } : {}) }]);
    add("engine", { e }, { name: g.name, plays: args.map(([kind, a]) => { const seed = a.seed ?? undefined, off = ex[a.off], def = ex[a.def], c = ctx(a.goalY);
      const out = res(() => kind === "run" ? runOut(g.runPlay(off, def, c, seed)) : kind === "pass" ? passOut(g.passPlay(off, def, c, seed)) : snapOut(g.runFromSnap(runInputOf(off, def, { ...c, duration: 12, seed, leaveAim: true, schemeRule: { ...DEFAULT_SCHEME_RULE, kick: 0.5 } }).input, seed)));
      return { kind, ...a, out }; }) });
  };
  const FLAGS = ["--no-lane", "--lane=pick:-0.2,-0.3,-0.5,-0.1,-1,-0.3,0.4", "--no-edge", "--box-back", "--w-aim=2", "--aim-kind=line", "--contact=pick", "--chip=2", "--lb-hold=3.5", "--pull-gain=5", "--seven=5.5,0.4,2,0.5,0.9,1.2,1.5"];
  const randomEngine = () => ({ ...(has(0.5) ? { argv: [pick(FLAGS), pick(FLAGS)] } : {}), ...(has(0.4) ? { scheme: pick([[], ["--kick"], ["--kick=help"], ["--kick=k3"]]), shared: has(0.5) } : {}), ...(has(0.2) ? { schemeBlocking: false } : {}), ...(has(0.2) ? { policy: true } : {}), ...(has(0.2) ? { handoffAccel: pick([0.35, 0, 0.61]) } : {}), ...(has(0.2) ? { n21: true } : {}), ...(has(0.2) ? { noAim: true } : {}), ...(has(0.4) ? { handoffSpread: pick(["lateral", "all", "none", "n30", "n30_all"]) } : {}), ...(has(0.3) ? { snapSpread: { x: 0.133, y: 0.2 } } : {}), ...(has(0.3) ? { leaveAim: true } : {}),
    pass: { ...(has(0.3) ? { after: false } : {}), ...(has(0.4) ? { inBounds: pick([false, 1, 4]) } : {}), ...(has(0.4) ? { drop: pick(["--no-drop-kinds", "--no-rollout"]) } : {}), ...(has(0.3) ? { qb: pick([{ anticipate: false }, { openSeparation: 3 }, { runFar: 1, runNeed: 2, runSkip: true }]) } : {}), ...(has(0.3) ? { zone: pick([{ dropSpeed: 6 }, { matchFrom: 1, matchRate: 0.6, matchTop: 0.8 }]) } : {}) } });
  /** 명령줄 그대로. 결과 파일의 경로만 OUT으로 바꾼다. */
  const cli = (script, args, withOut) => {
    const dir = mkdtempSync(join(tmpdir(), "eval-")), file = join(dir, "out.json").replace(/\\/g, "/");
    const p = spawnSync(process.execPath, ["--import", new URL("./same_math.mjs", import.meta.url).href, fileURLToPath(at(script)), ...args, ...(withOut ? [`--out=${file}`] : [])], { cwd: fileURLToPath(root), encoding: "utf8", maxBuffer: 1 << 28 });
    const out = { status: p.status === 0 ? 0 : 1, stdout: p.stdout, error: p.status === 0 ? null : (/^(?:Error|SyntaxError|TypeError): (.*)$/m.exec(p.stderr)?.[1] ?? null), file: existsSync(file) ? readFileSync(file, "utf8").replaceAll(file, "OUT") : null };
    rmSync(dir, { recursive: true }); return out;
  };
  const randomCells = () => { const cs = range(int(1, 5)), ds = range(int(1, 5)), fs = range(int(1, 3)), n = pick([1, 6, 300]), skip = has(0.4), full = has(0.8), bad = r(), cells = [];
    for (const f of fs) for (const c of cs) { if (skip && c === 0 && f === 0 && fs.length > 1) continue; for (const d of ds) if (full || has(0.9)) { const k = int(0, n), m = int(-1, 4); cells.push({ concept: `런${c}`, defense: `E${d}`, formation: `f${f}`, loss: +(k / n).toFixed(3), mean: +(5 * r()).toFixed(2), out: 0, pass: !has(bad * 0.5), k, n, box: 6 + m, blockers: 6, m, lo: 0.05, hi: 0.3, supported: m < 3 }); } }
    return cells.length ? cells : randomCells(); };
  const captured = (f) => { const log = console.log, out = []; console.log = (s) => out.push(s); try { f(); } finally { console.log = log; } return out.map((s) => s + "\n").join(""); };
  const withArgv = (argv, f) => { const old = process.argv; process.argv = [...old.slice(0, 2), ...argv]; try { return f(); } finally { process.argv = old; } };

  const DO = {
    x4: (c) => { const e = { name: "default" }; add("x4Cell", { e, base: 7919, c }, x4Cell(engine(e), 7919, c)); },
    intent: (i) => { const [e, base, only] = INTENT[i]; add("intent", { e, base, only }, runAllTests(engine(e), base, (id) => only.includes(id))); },
    cli: (i) => add("cli", { bin: "intent", args: CLI[i] }, cli("intent.ts", CLI[i], false)),
    cells: (i) => add("cli", { bin: "cells", args: CELLS[i] }, cli("cells.ts", CELLS[i], !CELLS[i].includes("--out="))),
    name: (i) => { playCases({ name: NAMES[i] }, 1, 12); add("sightRule", { name: NAMES[i] }, res(() => sightRule(NAMES[i]) ?? null)); },
    options: () => playCases(randomEngine(), 10, 8),
    r10: (i) => { const e = [{ name: "default" }, { argv: ["--no-lane"] }, { shared: true }, { n21: true, noAim: true }][i], from = [0, 17, 398, 5][i], to = from + [3, 2, 2, 0][i]; add("r10Gains", { e, base: 7919 + i, from, to }, r10Gains(engine(e), 7919 + i, from, to)); },
    table: (i) => { const e = i < 3 ? { name: "default" } : randomEngine(), concepts = CONCEPTS.filter(() => has(0.5)), defs = SPECS.filter(() => has(0.3)), forms = FORMATIONS.filter(() => has(0.6)), seeds = int(1, 7), base = int(0, 1e6), jitter = pick([0, 0.1, 3]), band = pick(["flat", "matchup"]), gun = pick(["across", "play_side"]);
      add("cellTable", { e, concepts: concepts.map((c) => c.name), defs: defs.map((d) => d.id), forms, seeds, base, jitter, band, gun }, cellTable(engine(e), concepts, defs, forms, seeds, base, jitter, band, gun)); },
    edits: () => {
      const all = { ...ex };
      for (const f of FORMATIONS) for (const c of CONCEPTS) if (!c.formations || c.formations.includes(f)) for (const dir of [1, -1]) { const p = runPlayOf(c, f, dir); all[`${c.name}/${f}/${dir}`] = p; if (dir > 0) for (const d of SPECS) { const q = buildDefense(d, p, SETUP); add("matchup", { off: p, def: q }, matchupOfPlays(p, q)); if (has(0.3)) all[`${d.id}/${p.id}`] = q; } }
      const ANCHORS = ["ball", "hash_left", "hash_right", "numbers_left", "numbers_right", "sideline_left", "sideline_right"], CODES = ["L1", "R2", "B1", "L", "RX", "R10", "TE"];
      const list = Object.values(all);
      for (let i = 0; i < 1500; i++) { const p = JSON.parse(JSON.stringify(pick(list))); for (const q of p.formation.players) if (has(0.4)) q.align = has(0.6) ? { anchor: pick(ANCHORS), dx: 10 * r() - 5, dy: r() } : { anchor: "opponent", opponent: pick(CODES), dx: r(), dy: 1 };
        for (const a of p.assignments) if (has(0.4)) a.task = pick([{ kind: "cover_man", target: pick(CODES) }, { kind: "cover_zone", coverage: "cover3", zone: pick(["hook_left", "flat_right", "deep_third_middle", "left_right_left"]) }, { kind: "pass", drop: pick(["rollout_left", "rollout_right", "play_action", "5step"]), progression: ["X"], ...(has(0.5) ? { hotRead: { trigger: "blitz_unaccounted", target: "L1" } } : {}) }, { kind: "block", scheme: "power", ...(has(0.8) ? { direction: pick(["left", "right", "none"]) } : {}) }, { kind: "rush" }, { kind: "carry", aimPoint: { anchor: pick(ANCHORS), dx: r(), dy: 0 } }, { kind: "carry" }]);
        list.push(p); if (list.length > 600) list.splice(0, 1); add("mirror", { play: p }, mirrorPlay(p)); if (i % 2) { const by = pick([0.1, 1, 0]), seed = int(0, 5e9); add("jittered", { play: p, by, seed }, jittered(p, by, seed)); } }
      for (const p of Object.values(all)) add("mirror", { play: p }, mirrorPlay(p));
    },
    stats: () => {
      for (let i = 0; i < 3000; i++) { const cells = randomCells(), seeds = pick([6, 300, 900]); add("cellStats", { cells, seeds }, { cover: minCover(cells), share: interactionShare(cells), parts: varianceParts(cells, seeds), summary: summarize(cells, seeds), table: captured(() => printTable(cells)) }); }
      for (let i = 0; i < 500; i++) { const g = Array.from({ length: int(0, 60) }, () => 14 * r() - 2); add("r10Verdict", { g }, r10Verdict(g)); const cells = range(int(1, 9)).map(() => range(int(2, 20)).map(() => ({ n: 300, mean: 3 + pick([0.2, 1]) * r(), var: 20 * r(), loss: 0.2 + 0.1 * r() }))); add("x4Verdict", { cells }, x4Verdict(cells)); }
    },
    files: () => { // 규칙 파일. lane의 무게는 이름이 붙은 객체로 적는다
      const RULES = [null, { rule: {} }, {}, { rule: { sigma: 3, lane: { kind: "inside", turn: 0.7 } } }, { rule: { edgeStandoff: 2, wAim: 2, contactKind: "mine", readDelay: { front: 0.3, lb: 0.4, back: 1 } } }, { rule: { lane: { kind: "pick", w: { in: -0.2, out: -0.3, back: -0.5, ball: -0.1, free: -1, blocked: -0.3, mates: 0.4 } } } }], ARGV = [[], ["--no-edge"], ["--no-lane"], ["--lane=inside:1:blind", "--no-edge"], ["--lane=off"], ["--lane=x"]];
      const dir = mkdtempSync(join(tmpdir(), "eval-")), file = join(dir, "rule.json"), named = (o) => JSON.parse(JSON.stringify(o));
      for (const f of RULES) for (const argv of ARGV) { if (f) writeFileSync(file, JSON.stringify(f)); add("loadRule", { file: f, argv }, res(() => named(withArgv(argv, () => loadRule(f ? file : undefined))))); }
      for (const f of [null, {}, { rule: { zoneStep: 1, kick: 0.5 }, wide_zone_flow_at_1s: 1.7 }, { rule: { zoneFlow: { narrow: 1, wide: 3 }, shared: true } }]) { if (f) writeFileSync(file, JSON.stringify(f)); add("loadScheme", { file: f }, named(loadScheme(f ? file : undefined))); }
      // 이름이 빠진 pick의 무게, 파일에 적힌 null: 읽은 규칙으로 런을 돌려 견준다
      const PART = [{ rule: null }, { rule: { lane: { kind: "pick", w: { in: -0.2, free: -1 } } } }, { rule: { lane: { kind: "pick", w: {} } } }, { rule: { lane: { kind: "pick", w: { back: null, mates: 1 } } } }, { rule: { lane: { kind: "inside", turn: null } } }, ...["wAim", "aimKind", "aimCap", "aimHole", "edgeContain", "edgeStandoff", "edgeOne", "edgeStandoffQ", "edgeFollow", "edgeClasses", "chaseThrough", "lbHold", "lbHoldQ", "contactQ", "frontHold", "engageAssignedOnly", "contactKind", "brushSlow", "chip", "pullStandoff", "pullGain", "pullMeet", "lane", "boxBack", "wThreat", "wInertia", "wBlocked", "shedRate", "blockCarry", "standoff", "contactDrag", "tackleRate"].map((k) => ({ rule: { [k]: null } })), { rule: { edgeOne: true, edgeGo: null, edgeSpeed: 1 } }, { rule: { edgeGo: 0.4, edgeSpeed: null } }, { rule: { lbHold: 3, lbGap: null } }, { rule: { lbHold: 3, lbGap: 2, lbGo: null } }];
      const SCHEMES = [{ rule: null }, ...["kick", "kickHelp", "pull2Past", "shared", "zoneStep", "zoneTrack", "pullPast", "hingeFlow"].map((k) => ({ rule: { [k]: null } })), { rule: { kick: null, kickHelp: "idle" } }];
      const both = (rf, sf) => { for (const off of RUNS) for (const seed of [3, 4]) { if (rf) writeFileSync(file, JSON.stringify(rf)); const runRule = withArgv([], () => loadRule(rf ? file : undefined)); if (sf) writeFileSync(file, JSON.stringify(sf)); add("ruleFileRun", { rule: rf, scheme: sf, off, def: "defense_cover3", seed }, res(() => runOut(ruleEngine({ runRule, schemeRule: loadScheme(sf ? file : undefined).rule }).runPlay(ex[off], ex.defense_cover3, ctx(), seed)))); } };
      for (const f of PART) both(f, null); for (const f of SCHEMES) both(null, f);
      rmSync(dir, { recursive: true });
    },
    defaults: () => { r = rng(1); add("defaults", {}, range(20).map((k) => { const off = pick(RUNS), p = pick(PASSES), def = pick(DEFS.slice(0, 2)); return { off, pass: p, def, seed: k, out: [runOut(DEFAULT_ENGINE.runPlay(ex[off], ex[def], ctx(), k)), passOut(DEFAULT_ENGINE.passPlay(ex[p], ex[def], ctx(), k))] }; })); },
  };
  parentPort.on("message", (i) => { const t = performance.now(), [kind, k] = JOBS[i]; cases = []; r = rng(1000003 * i + 20261231); DO[kind](k); parentPort.postMessage([i, cases, performance.now() - t]); });
}
