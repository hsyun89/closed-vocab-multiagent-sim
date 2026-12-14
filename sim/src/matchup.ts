// 매치업: 박스의 수비수 수 − 블로커의 수. 칸의 표(cells.ts)의 통과 범위를 이 값에 따라 달리한다 (2026-12-15의 결정, 권고 7절의 3번).
// 같은 기하 규칙으로 실제 스냅과 손으로 그린 칸을 센다. 손으로 적은 박스의 수(plays.csv의 defendersInTheBox)는 규칙을 고르는 데만 쓴다.
//   코어: 라인맨(넷 이상이어야 센다. 보통 다섯)의 좌우 범위. 바깥으로 2야드 안에 붙어 선 선수(깊이 −2.5야드보다 앞)가 있으면 거기까지 넓힌다 (붙은 타이트엔드, 윙).
//   블로커: 볼캐리어와 쿼터백을 뺀 공격수 중 좌우로 코어 안에 선 선수 (깊이는 보지 않는다: 풀백이 든다).
//   박스의 수비수: 깊이 6야드 이하, 좌우로 코어에서 3야드 안.
// 통과 범위: 모든 칸에 쓰던 5~30%를 로짓 눈금에서 b·(m − m0)만큼 옮긴다. b는 실제 런에서 0야드 이하의 비율을 m에 맞춘 로지스틱의 기울기, m0는 그 곡선이 전체 비율과 만나는 m.
//   실제 런이 50개보다 적은 m은 "자료 밖"으로 표시한다 (범위는 곡선을 늘려 쓰되 따로 센다).
//   기울기는 단단하지 않다 (N19의 검수): 규칙의 숫자 하나를 한 걸음 바꾸면 0.11~0.20, m이 −1~+1인 런만으로 맞추면 0.09 ± 0.08. 범위가 옮겨 가는 폭은 이 정도로만 믿는다.
// 사용법: node src/matchup.ts          실제 런에서 다시 재서 params/run_matchup.json과 견준다 (data/가 있어야 한다)
//         node src/matchup.ts --write  params/run_matchup.json을 다시 쓴다
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PARAMS = fileURLToPath(new URL("../../params/run_matchup.json", import.meta.url));
export const CORE_PAD = 2, CORE_DEPTH = -2.5, BOX_DEPTH = 6, BOX_PAD = 3, FLAT_LO = 0.05, FLAT_HI = 0.3, MIN_N = 50;
/** x는 좌우(야드), y는 깊이(스크리미지 라인이 0, 수비 쪽이 +). */
export interface Spot { x: number; y: number; ol?: boolean }
/** offense에는 볼캐리어와 쿼터백을 넣지 않는다. */
export function matchupOf(offense: Spot[], defense: Spot[]): { box: number; blockers: number; m: number } | null {
  const ol = offense.filter((o) => o.ol); if (ol.length < 4) return null;
  let L = Math.min(...ol.map((o) => o.x)), H = Math.max(...ol.map((o) => o.x)); const rest = offense.filter((o) => !o.ol);
  for (let it = 0; it < 3; it++) for (const o of rest) { if (o.x < L && o.x >= L - CORE_PAD && o.y >= CORE_DEPTH) L = o.x; if (o.x > H && o.x <= H + CORE_PAD && o.y >= CORE_DEPTH) H = o.x; }
  const blockers = offense.filter((o) => o.x >= L - 1e-9 && o.x <= H + 1e-9).length, box = defense.filter((d) => d.y <= BOX_DEPTH && d.x >= L - BOX_PAD && d.x <= H + BOX_PAD).length;
  return { box, blockers, m: box - blockers };
}
export interface MatchupParams { fit: { a: number; b: number; se_b: number }; base_share: number; support: [number, number] }
let cached: MatchupParams | undefined;
export const loadMatchup = (): MatchupParams => (cached ??= JSON.parse(readFileSync(PARAMS, "utf8")));
const logit = (p: number) => Math.log(p / (1 - p)), expit = (z: number) => 1 / (1 + Math.exp(-z));
/** m에서의 통과 범위. center는 맞춘 곡선의 값, supported는 실제 런이 MIN_N개 이상인 m인가. */
export function bandOf(m: number, P: MatchupParams = loadMatchup()): { lo: number; hi: number; center: number; supported: boolean } {
  const m0 = (logit(P.base_share) - P.fit.a) / P.fit.b, d = P.fit.b * (m - m0);
  return { lo: expit(logit(FLAT_LO) + d), hi: expit(logit(FLAT_HI) + d), center: expit(P.fit.a + P.fit.b * m), supported: m >= P.support[0] && m <= P.support[1] };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/matchup.ts")) {
  const SAMPLES = process.env.RUN_SAMPLES ?? fileURLToPath(new URL("../../data/derived/run_samples.json", import.meta.url)), PLAYS = fileURLToPath(new URL("../../data/bdb2019/plays.csv", import.meta.url));
  if (!existsSync(SAMPLES) || !existsSync(PLAYS)) { console.log("data/derived/run_samples.json과 data/bdb2019/plays.csv가 있어야 한다"); process.exit(0); }
  // 표본은 run_lab.ts의 loadRunPlays와 같은 것: 볼캐리어가 러닝백이고 핸드오프 뒤 0.8초 넘게 이어진 런
  const raw = (JSON.parse(readFileSync(SAMPLES, "utf8")) as any[]).filter((s) => ["RB", "HB", "FB"].includes(s.carrier.pos) && s.end - s.handoff >= 8);
  // 다운과 남은 거리. 쉼표가 든 따옴표 칸(personnel)보다 앞의 칸만 읽으므로 쉼표로 그냥 자른다
  const lines = readFileSync(PLAYS, "utf8").split("\n"), hd = lines[0].split(","), iDown = hd.indexOf("down"), iTogo = hd.indexOf("yardsToGo");
  const dd = new Map<string, { down: number; togo: number }>(); for (const l of lines.slice(1)) { const c = l.split(","); dd.set(`${c[0]}_${c[1]}`, { down: +c[iDown], togo: +c[iTogo] }); }
  const OLP = new Set(["C", "G", "T", "OT", "OG"]), spot = (o: any): Spot => ({ x: o.path[0][1], y: o.path[0][0], ol: OLP.has(o.pos) }); // 표본의 좌표는 [공격 방향, 좌우]
  const rows = raw.map((s) => ({ s, k: matchupOf(s.offense.map(spot), s.defense.map(spot)), d: dd.get(`${s.g}_${s.p}`), loss: s.gain <= 0 ? 1 : 0 })).filter((r) => r.k) as { s: any; k: { box: number; blockers: number; m: number }; d?: { down: number; togo: number }; loss: number }[];
  const r3 = (x: number) => +x.toFixed(3);
  const fit = (rs: typeof rows) => { let a = -1.6, b = 0, h00 = 0, h01 = 0, h11 = 0;
    for (let it = 0; it < 60; it++) { let g0 = 0, g1 = 0; h00 = h01 = h11 = 0; for (const r of rs) { const x = r.k.m, p = expit(a + b * x), w = p * (1 - p); g0 += r.loss - p; g1 += (r.loss - p) * x; h00 += w; h01 += w * x; h11 += w * x * x; } const det = h00 * h11 - h01 * h01; a += (h11 * g0 - h01 * g1) / det; b += (h00 * g1 - h01 * g0) / det; }
    return { a: r3(a), b: r3(b), se_b: r3(Math.sqrt(h00 / (h00 * h11 - h01 * h01))) }; };
  const table = (rs: typeof rows) => [...new Set(rs.map((r) => r.k.m))].sort((x, y) => x - y).map((m) => { const g = rs.filter((r) => r.k.m === m), k = g.reduce((s, r) => s + r.loss, 0); return { m, n: g.length, k, share: r3(k / g.length) }; });
  const part = (name: string, rs: typeof rows) => ({ name, n: rs.length, loss_share: r3(rs.reduce((s, r) => s + r.loss, 0) / rs.length), fit: fit(rs), table: table(rs) });
  const open = rows.filter((r) => r.s.to_goal > 20 && r.d && r.d.togo >= 5), main = part("골라인에서 20야드 넘게 떨어진 곳, 남은 거리 5야드 이상", open);
  const sup = main.table.filter((t) => t.n >= MIN_N).map((t) => t.m), withBox = rows.filter((r) => r.s.box != null);
  // 정렬의 통계 (bundle.ts의 새 묶음이 쓰는 자리): 끝의 수비수, 내려온 세이프티
  const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return +b[Math.floor(b.length / 2)].toFixed(2); }, eNo: number[] = [], eTe: number[] = [], sDepth: number[] = [], sLat: number[] = [], shift: number[] = [];
  for (const s of raw) {
    const off = s.offense.map((o: any) => ({ ...spot(o), pos: o.pos })), def = s.defense.map((o: any) => ({ ...spot(o), pos: o.pos })), ol = off.filter((o: any) => o.ol).sort((a: any, b: any) => a.x - b.x); if (ol.length !== 5) continue;
    const c = ol[2].x, line = def.filter((d: any) => d.y <= 2 && Math.abs(d.x - c) <= 9);
    const sides = [1, -1].map((sg) => { const tackle = sg > 0 ? ol[4].x : ol[0].x, te = off.filter((o: any) => !o.ol && (o.x - tackle) * sg > 0.3 && (o.x - tackle) * sg <= 2.2 && o.y >= CORE_DEPTH); return { sg, tackle, te: te.length ? Math.max(...te.map((t: any) => (t.x - tackle) * sg)) : 0 }; });
    for (const sd of sides) { const cand = line.filter((d: any) => (d.x - c) * sd.sg > 0); if (!cand.length) continue; const o = Math.max(...cand.map((d: any) => (d.x - sd.tackle) * sd.sg)); if (sd.te) eTe.push(o - sd.te); else eNo.push(o); }
    if (!!sides[0].te !== !!sides[1].te) { const dl = line.filter((d: any) => ["DE", "DT", "NT"].includes(d.pos)); if (dl.length >= 3) shift.push((sides[0].te ? 1 : -1) * (dl.reduce((a: number, d: any) => a + d.x - c, 0) / dl.length)); }
    const saf = def.filter((d: any) => d.pos === "SS" || d.pos === "FS").sort((a: any, b: any) => a.y - b.y); if (saf.length && s.box === 8) { sDepth.push(saf[0].y); sLat.push(Math.abs(saf[0].x - c)); }
  }
  const out = {
    source: "data/derived/run_samples.json (2017 시즌 핸드오프 런, 볼캐리어가 러닝백)과 data/bdb2019/plays.csv. node src/matchup.ts --write",
    rule: { core_pad: CORE_PAD, core_depth: CORE_DEPTH, box_depth: BOX_DEPTH, box_pad: BOX_PAD, agreement_with_charted_box: r3(withBox.filter((r) => r.k.box === r.s.box).length / withBox.length), within_one_of_charted_box: r3(withBox.filter((r) => Math.abs(r.k.box - r.s.box) <= 1).length / withBox.length) },
    fit: main.fit, base_share: main.loss_share, support: [Math.min(...sup), Math.max(...sup)] as [number, number], min_n: MIN_N, flat_band: [FLAT_LO, FLAT_HI],
    main, all_runs: part("모든 런", rows), short_or_goal_line: part("짧은 거리나 골라인 근처 (나머지)", rows.filter((r) => !(r.s.to_goal > 20 && r.d && r.d.togo >= 5))),
    alignment: { edge_outside_tackle_no_te: med(eNo), edge_outside_attached_te: med(eTe), front_shift_toward_te: med(shift), dropped_safety_depth_box8: med(sDepth), dropped_safety_from_center_box8: med(sLat), n: { no_te: eNo.length, te: eTe.length, shift: shift.length, box8: sDepth.length } },
  };
  const text = JSON.stringify(out, null, 1) + "\n", P: MatchupParams = out;
  console.log(`규칙으로 센 박스가 손으로 센 박스와 같은 런 ${(100 * out.rule.agreement_with_charted_box).toFixed(0)}%, 1명 안 ${(100 * out.rule.within_one_of_charted_box).toFixed(0)}%`);
  for (const p of [out.main, out.all_runs, out.short_or_goal_line]) console.log(`${p.name}: 런 ${p.n}개, 0야드 이하 ${(100 * p.loss_share).toFixed(1)}%, logit = ${p.fit.a} + ${p.fit.b}·m (기울기의 표준오차 ${p.fit.se_b})\n  ${p.table.map((t) => `m=${t.m} ${(100 * t.share).toFixed(0)}% (${t.n})`).join(", ")}`);
  console.log(`통과 범위 (자료가 있는 m: ${out.support[0]}~${out.support[1]}):\n  ${[-2, -1, 0, 1, 2, 3, 4].map((m) => { const b = bandOf(m, P); return `m=${m} ${(100 * b.lo).toFixed(1)}~${(100 * b.hi).toFixed(1)}% (가운데 ${(100 * b.center).toFixed(1)}%)${b.supported ? "" : " 자료 밖"}`; }).join("\n  ")}`);
  console.log(`정렬: ${JSON.stringify(out.alignment)}`);
  if (process.argv.includes("--write")) { writeFileSync(PARAMS, text); console.log(`${PARAMS}에 씀`); }
  else console.log(existsSync(PARAMS) && readFileSync(PARAMS, "utf8") === text ? "params/run_matchup.json과 같음" : "params/run_matchup.json과 다름 (--write로 다시 쓴다)");
}
