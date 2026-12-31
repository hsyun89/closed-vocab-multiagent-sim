// bundle.ts, validate.ts, matchup.ts와 realroutes.ts의 mean, quantile의 정답표. engine/tests/golden_book.rs가 읽는다.
// node --import file:///D:/dev/closed-vocab-rust/engine/golden/same_math.mjs book.mjs <out.json>
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
const ts = (f) => import(new URL(`../../sim/src/${f}.ts`, import.meta.url).href), root = fileURLToPath(new URL("../../", import.meta.url));
const { buildDefense, CONCEPTS, DEFENSE_BUNDLE, DEFENSE_BUNDLE_V2, FORMATIONS, formationPlayers, runPlayOf, SIDELINE_OK } = await ts("bundle"), { loadPlay, playErrors, PLAY_SCHEMA, schemaErrors } = await ts("validate");
const { bandOf, loadMatchup, matchupOf } = await ts("matchup"), { mean, quantile } = await ts("realroutes"), { resolveAlignments } = await ts("field"), { rng } = await ts("protection");

const cases = [], add = (fn, args, out) => cases.push({ fn, args, out }), num = (x) => (Number.isFinite(x) ? x : String(x)); // JSON에 없는 수는 글로
const attempt = (f) => { try { return { ok: f() }; } catch (e) { return { err: e.message }; } };
const r = rng(20261231), pick = (a) => a[Math.floor(r() * a.length)], clone = (x) => JSON.parse(JSON.stringify(x));

// ---- 묶음 ---- E10~E12는 검증용이라 정의도 결과도 싣지 않는다
const SEALED = ["E10", "E11", "E12"], defs = [...DEFENSE_BUNDLE, ...DEFENSE_BUNDLE_V2].filter((d) => !SEALED.includes(d.id));
add("concepts", {}, CONCEPTS); add("formations", {}, FORMATIONS); add("defenses", {}, defs);
const SETUPS = [{ ballX: 160 / 6, losY: 30 }, { ballX: 70.75 / 3, losY: 98 }, { ballX: 160 / 3 - 70.75 / 3, losY: 3.5 }], KEEP = (q) => q.position !== "QB" && q.slot !== "F";
const spots = (p, setup, keep = () => true) => { const al = resolveAlignments(p, setup); return p.formation.players.filter(keep).map((q) => ({ x: al.get(q.slot).x - setup.ballX, y: al.get(q.slot).y - setup.losY, ol: ["C", "G", "T"].includes(q.position) })); };
for (const f of FORMATIONS) for (const dir of [1, -1]) for (const gunBack of ["across", "play_side"]) {
  add("formationPlayers", { f, dir, gunBack }, formationPlayers(f, dir, gunBack));
  for (const c of CONCEPTS) {
    const play = runPlayOf(c, f, dir, gunBack); add("runPlayOf", { f, c: c.name, dir, gunBack }, play);
    for (const d of defs) for (const setup of SETUPS) for (const edgeWide of [0, 0.7]) {
      const def = buildDefense(d, play, setup, { edgeWide }), m = matchupOf(spots(play, setup, KEEP), spots(def, setup));
      add("cell", { f, c: c.name, dir, gunBack, d: d.id, setup, edgeWide }, { def, m, band: bandOf(m.m), ok: [SIDELINE_OK(play, setup), SIDELINE_OK(def, setup)] });
    }
  }
}
// 통상의 묶음에 없는 공격과 수비의 조합: 대형을 흔들고, 선수를 빼고, 포지션을 바꾸고, 수비의 다른 필드를 섞는다 (검증용 수비의 프런트 셋은 뺀다)
const FRONTS = ["4-2-5", "4-3", "3-4", "4-3-under", "3-3-5"], SHELLS = ["c3", "c2", "c1", "c0", "c4"];
const examples = readdirSync(join(root, "examples")).filter((f) => f.endsWith(".json")).sort(), raw = Object.fromEntries(examples.map((f) => [f, JSON.parse(readFileSync(join(root, "examples", f), "utf8"))]));
for (let k = 0; k < 12000; k++) {
  const play = clone(k % 5 === 0 ? raw[pick(examples)] : runPlayOf(pick(CONCEPTS), pick(FORMATIONS), pick([1, -1]), pick(["across", "play_side"]))), ps = play.formation.players;
  for (const p of ps) { if (r() < 0.4) p.align.dx += pick([6, 2, 0.5]) * (2 * r() - 1); if (r() < 0.3) p.align.dy += 3 * (2 * r() - 1); if (r() < 0.05) p.position = pick(["WR", "TE", "RB", "FB", "HB", "T", "QB", "OT"]); if (r() < 0.02) p.align.anchorSlot = pick(["LT", "RT", "없는 선수", "", "F"]); if (r() < 0.02) p.align.anchor = "slot"; }
  if (r() < 0.5) ps.splice(Math.floor(r() * ps.length), 1 + Math.floor(r() * 2)); if (r() < 0.02) ps.splice(0, 8);
  const spec = { id: `X${k}`, name: `섞음 ${k}`, front: pick(FRONTS), shell: pick(SHELLS), rush: pick([4, 5, 6]), box8: r() < 0.3, v2: r() < 0.7 }, setup = r() < 0.5 ? SETUPS[0] : { ballX: 23 + 7 * r(), losY: 100 * r() }, edgeWide = pick([0, 0, -0.35, r()]);
  add("buildDefense", { play, spec, setup, edgeWide }, attempt(() => buildDefense(spec, play, setup, { edgeWide }))); add("sidelineOk", { play, setup }, attempt(() => SIDELINE_OK(play, setup)));
}

// ---- 매치업 ----
for (let k = 0; k < 20000; k++) {
  const step = pick([0, 0.5]), q = (x) => (step ? Math.round(x / step) * step : x), n = 3 + Math.floor(r() * 4), c = 20 * (r() - 0.5);
  const off = [...Array.from({ length: n }, (_, i) => ({ x: q(c + 1.5 * (i - 2)), y: q(-r()), ol: true })), ...Array.from({ length: Math.floor(r() * 6) }, () => ({ x: q(c + 20 * (r() - 0.5)), y: q(-6 * r()) }))].sort(() => r() - 0.5);
  const def = Array.from({ length: Math.floor(r() * 12) }, () => ({ x: q(c + 24 * (r() - 0.5)), y: q(9 * r()) })); add("matchupOf", { off, def }, matchupOf(off, def));
}
add("matchupOf", { off: [], def: [] }, matchupOf([], []));
add("loadMatchup", {}, (({ fit, base_share, support }) => ({ fit, base_share, support }))(loadMatchup()));
for (let m = -12; m <= 12; m += 0.25) add("bandOf", { m: num(m) }, bandOf(m));
for (let k = 0; k < 2000; k++) { const m = Math.floor(30 * (r() - 0.5)) + pick([0, r()]), P = { fit: { a: 6 * (r() - 0.5), b: r() - 0.5, se_b: r() }, base_share: r(), support: [-Math.floor(5 * r()), Math.floor(5 * r())] }; add("bandOf", { m, P }, bandOf(m, P)); }

// ---- 평균과 분위수 ---- (빈 배열의 분위수는 undefined: Rust에서는 NaN)
for (let k = 0; k < 3000; k++) { const v = Array.from({ length: Math.floor((k % 10 ? 40 : 3) * r()) }, () => pick([Math.floor(10 * r()), 100 * (r() - 0.5), -0])), p = pick([0, 0.25, 0.5, 0.9, 1, r(), 1.2, -0.1]); add("stats", { v, p }, [num(mean(v)), num(quantile(v, p) ?? NaN)]); }

// ---- 작전 파일 ----
for (const f of examples) add("loadPlay", { f }, loadPlay(join(root, "examples", f)));
// 고친 작전은 바꾼 곳만 적는다: [길, 값] (값이 없으면 지운다, "dup"은 배열의 원소를 하나 더)
const paths = (v, at = []) => [...(at.length ? [at] : []), ...(v && typeof v === "object" ? Object.keys(v).flatMap((k) => paths(v[k], [...at, Array.isArray(v) ? +k : k])) : [])];
const edit = (play, { at, set, dup }) => {
  let o = play; for (const k of at.slice(0, -1)) o = o?.[k];
  const k = at.at(-1), list = Array.isArray(o); if (o === null || typeof o !== "object" || list !== (typeof k === "number") || (list && k >= o.length)) return;
  if (dup) { if (list) o.push(clone(o[k])); } else if (set !== undefined) o[k] = clone(set); else if (list) o.splice(k, 1); else delete o[k];
};
const VALUES = [null, "", "없음", "F", "L1", "R6", "R12", "slot", "opponent", "defense", "offense", "rush", "route", "pass", "cover_zone", "cover2", "cover3", "hook_middle", "deep_third_left", "flat_left", "block", 0, -1, 5.5, 200, -181, 0.001, true, false, [], {}, ["F", 1], { kind: "rush" }, { kind: "zzz" }, { kind: "cover_man", target: "B1" }, { kind: "pass", drop: "quick", progression: ["X", "QB"] }, { kind: "cover_zone", coverage: "cover2", zone: "deep_third_left" }, "따옴표\"와 \\와 \n"];
const tried = (f, edits) => { const p = clone(raw[f]); for (const e of edits) edit(p, e); add("playErrors", { f, edits }, playErrors(p)); return p; };
const one = (f) => { const at = pick(paths(raw[f])), x = r(); return x < 0.15 ? { at } : x < 0.3 ? { at, dup: true } : { at, set: pick(VALUES) }; };
for (const f of examples) for (const at of paths(raw[f])) { tried(f, [{ at }]); if (typeof at.at(-1) === "number") tried(f, [{ at, dup: true }]); for (let k = 0; k < 6; k++) tried(f, [{ at, set: pick(VALUES) }]); }
for (let k = 0; k < 20000; k++) tried(pick(examples), Array.from({ length: 2 + Math.floor(3 * r()) }, () => one(pick(examples))));
// 스키마는 통과하고 규칙에 걸리는 것이 많이 나오게: 이름, 임무, 정렬 기준을 서로 바꾼다
const DEF_KINDS = ["cover_man", "cover_zone", "rush"], TASKS = examples.flatMap((f) => raw[f].assignments.map((a) => a.task)), ALIGNS = examples.flatMap((f) => raw[f].formation.players.map((p) => p.align));
for (let k = 0; k < 20000; k++) {
  const f = pick(examples), p = raw[f], n = p.formation.players.length, m = p.assignments.length, slot = () => pick([pick(p.formation.players).slot, pick(p.formation.players).slot, "ZZ", ""]), side = pick([0, 1, 2]) ? p.side : "";
  const swap = () => pick([() => ({ at: ["formation", "players", Math.floor(r() * n), "slot"], set: slot() }), () => ({ at: ["formation", "players", Math.floor(r() * n), "align"], set: pick(ALIGNS) }), () => ({ at: ["formation", "players", Math.floor(r() * n), "align", "anchor"], set: pick(["slot", "opponent", "ball"]) }), () => ({ at: ["formation", "players", Math.floor(r() * n), "align", "anchorSlot"], set: slot() }),
    () => ({ at: ["assignments", Math.floor(r() * m), "slot"], set: slot() }), () => ({ at: ["assignments", Math.floor(r() * m), "task"], set: pick(TASKS.filter((t) => !side || DEF_KINDS.includes(t.kind) === (side === "defense"))) }), () => ({ at: ["assignments", Math.floor(r() * m)], dup: true }), () => ({ at: ["side"], set: pick(["offense", "defense"]) }), () => ({ at: ["assignments", Math.floor(r() * m), "task", "zone"], set: pick(["hook_middle", "deep_third_left", "curl_flat_left"]) })])();
  tried(f, Array.from({ length: 1 + Math.floor(3 * r()) }, swap));
}
// loadPlay의 오류 문장: 파일로 써서 읽는다. 파일 이름은 <파일>로 바꾸어 싣는다
const dir = mkdtempSync(join(tmpdir(), "book-"));
for (let k = 0; k < 400; k++) { const f = pick(examples), edits = Array.from({ length: 1 + (k % 3) }, () => one(f)), p = clone(raw[f]), file = join(dir, "p.json"); for (const e of edits) edit(p, e); writeFileSync(file, JSON.stringify(p)); const got = attempt(() => loadPlay(file)); add("loadPlayFile", { f, edits }, got.err ? { err: got.err.replaceAll(file, "<파일>") } : got); }
rmSync(dir, { recursive: true });
// 작전의 스키마에 없는 꼴
const S = (schema, values) => { for (const v of values) add("schemaErrors", { v, schema }, schemaErrors(v, schema)); }, ODD = [null, true, 0, 1, -3, 2.5, "가", "L1", "a", [], [1, "x"], {}, { a: 1 }, { kind: "k" }, { kind: 3 }];
for (const schema of [{ type: "integer" }, { type: "number", minimum: 0.5, maximum: 2, exclusiveMinimum: 1 }, { const: 1 }, { const: "a" }, { const: null }, { const: true }, { enum: [1, "a", null, true] }, { oneOf: [{ type: "number" }, { type: "integer" }] }, { oneOf: [{ properties: { kind: { const: "k" } }, required: ["kind", "b"] }, { type: "string" }] }, { $ref: "#/$defs/a/b", $defs: { a: { b: { type: "string", pattern: "^[A-Za-c][1-5]$" } } } }, { $ref: "#/$defs/none" }, { type: "array", items: { type: "number" } }, { type: "null" }, {}]) S(schema, ODD);
S(PLAY_SCHEMA, ODD);

writeFileSync(process.argv[2], JSON.stringify({ cases }));
const n = {}; for (const c of cases) n[c.fn] = (n[c.fn] ?? 0) + 1; const bad = cases.filter((c) => c.fn === "playErrors" && c.out.length), kinds = new Set(cases.filter((c) => c.out?.err).map((c) => c.out.err.replace(/[0-9]+/g, "#").slice(0, 60)));
console.log(JSON.stringify(n), `playErrors 가운데 오류 ${bad.length}개, buildDefense의 오류 ${cases.filter((c) => c.fn === "buildDefense" && c.out.err).length}개, loadPlayFile의 오류 ${cases.filter((c) => c.fn === "loadPlayFile" && c.out.err).length}개`);
console.log([...new Set(bad.flatMap((c) => c.out).map((m) => m.replace(/"[^"]*"/g, '"·"').replace(/^[^:]*:/, "").slice(0, 26)))].slice(0, 60).join(" | "));
