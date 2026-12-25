// 핸드오프 때의 볼캐리어의 상태를 실제 런에서 잰다 (handoff.ts의 값). 엔진을 돌리지 않는다.
// 맞추는 쪽 절반(경기 단위로 나눔)의 런 가운데 스킴의 표시가 있는 것만 쓴다 (겨냥점을 정하려면 런의 종류가 있어야 한다).
// 사용법: node src/handoff_fit.ts          다시 재서 params/run_handoff.json과 견준다 (data/가 있어야 한다)
//         node src/handoff_fit.ts --write  params/run_handoff.json을 다시 쓴다
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadRunPlays, wideZoneFlow, GROUP } from "./run_lab.ts";
import { conceptOf } from "./gap.ts";
import { DEFAULT_HANDOFF, DEFAULT_HANDOFF_SPREAD, handoffSpot, handoffStateOf, N21_HANDOFF, quantileAt, SPREAD_P } from "./handoff.ts";

const PARAMS = fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url));
const q = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y), i = f * (s.length - 1), lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); }, r2 = (x: number) => +x.toFixed(2);
const all = loadRunPlays("game"), fit = all.filter((p) => !p.heldOut), wide = wideZoneFlow(fit), SPLIT = N21_HANDOFF.depthSplit, SIDE = N21_HANDOFF.sideSplit;
const rows = fit.flatMap((p) => { const k = conceptOf(p, wide); if (!k) return [];
  const h = p.s.handoff, c = p.car, d = k.dir, line = p.off.filter((o) => GROUP[o.pos] === "OL").map((o) => o.p[0]).sort((a, b) => (a.x - b.x) * d), anchor = k.concept.aim.anchorSlot.endsWith("T") ? line[line.length - 1] : line[line.length - 2];
  const aimX = anchor.x + k.concept.aim.dx * d, off = d * (aimX - c[0].x);
  const x0 = d * c[0].x, kind = c[0].y <= SPLIT ? "underCenter" : x0 < -SIDE ? "shotgunAcross" : x0 > SIDE ? "shotgunPlaySide" : "shotgunCenter";
  const vx = d * (c[h].x - c[h - 1].x) / 0.1, vy = (c[h].y - c[h - 1].y) / 0.1, speed = Math.hypot(vx, vy), lateral = d * (c[h].x - c[0].x), forward = c[h].y - c[0].y;
  // form: 자료의 대형 표시. along: 받을 때의 방향으로 간 거리
  return [{ kind, form: p.s.formation, x0, concept: k.concept.name, time: h / 10, forward, lateral, aimOffset: off, speed, depth: c[h].y, start: c[0].y, along: speed > 0 ? (lateral * vx + forward * vy) / speed : 0 }]; });
// 플레이 쪽 백은 겨냥점이 거의 정면이라 비율을 쓸 수 없다: 옆으로 간 거리의 중앙값을 그대로 쓴다 (lateralShift. 음수는 공 쪽으로)
const state = (r: typeof rows, shift = false) => ({ n: r.length, time: +q(r.map((x) => x.time), 0.5).toFixed(1), forward: r2(q(r.map((x) => x.forward), 0.5)), lateralShare: shift ? 0 : r2(q(r.map((x) => x.lateral), 0.5) / q(r.map((x) => x.aimOffset), 0.5)), lateralShift: shift ? r2(q(r.map((x) => x.lateral), 0.5)) : 0, speed: r2(q(r.map((x) => x.speed), 0.5)),
  spread: { time_p25_p75: [q(r.map((x) => x.time), 0.25), q(r.map((x) => x.time), 0.75)].map((x) => +x.toFixed(1)), speed_p25_p75: [q(r.map((x) => x.speed), 0.25), q(r.map((x) => x.speed), 0.75)].map(r2), depth_at_handoff_p25_p50_p75: [0.25, 0.5, 0.75].map((f) => r2(q(r.map((x) => x.depth), f))),
    start_side_median: r2(q(r.map((x) => x.x0), 0.5)), start_depth_median: r2(q(r.map((x) => x.start), 0.5)), lateral_median: r2(q(r.map((x) => x.lateral), 0.5)), aim_offset_median: r2(q(r.map((x) => x.aimOffset), 0.5)) } });
const by = (r: typeof rows) => Object.fromEntries(["Base", "Inside Zone", "Outside Zone", "Power"].map((c) => { const s = state(r.filter((x) => x.concept === c)); return [c, { n: s.n, time: s.time, forward: s.forward, lateralShare: s.lateralShare, speed: s.speed }]; }));
const of = (k: string) => rows.filter((x) => x.kind === k);
const n21 = { note: "N21의 값 (handoffScriptN21이 쓴다. 그때의 숫자를 다시 내는 데만). 백필드의 종류를 볼캐리어의 깊이와 좌우로 갈랐다. 핸드오프 때의 볼캐리어의 상태. 값은 중앙값이고 엔진을 돌려 고르지 않았다. 좌우는 공에서 플레이의 방향으로 잰다. lateralShare는 옆으로 간 거리의 중앙값 ÷ (겨냥점과 출발점의 좌우 거리)의 중앙값, lateralShift는 옆으로 간 거리의 중앙값 그대로(플레이 쪽 백만). speed는 핸드오프 앞 0.1초의 속도. 런의 종류별 값은 기록일 뿐 쓰지 않는다 (handoff.ts)",
  depth_split: SPLIT, side_split: SIDE, under_center: state(of("underCenter")), shotgun_across: state(of("shotgunAcross")), shotgun_center: state(of("shotgunCenter")), shotgun_play_side: state(of("shotgunPlaySide"), true),
  by_concept: { under_center: by(of("underCenter")), shotgun_across: by(of("shotgunAcross")) } };

// ---- N22: 센터 밑과 샷건은 자료의 대형 표시로 가른다 ----
const med = (a: number[]) => q(a, 0.5), GUN = new Set(["SHOTGUN", "PISTOL"]), SIDE_MIN = 1.2;
const under = rows.filter((r) => r.form && !GUN.has(r.form)), line = under.filter((r) => Math.abs(r.x0) < 1.5 && r.start < -3); // 직선은 쿼터백의 줄에 선 백으로만 맞춘다
const lsq = (xs: number[], ys: number[], at: number) => { const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n; let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } return { at: my + (sxy / sxx) * (at - mx), slope: sxy / sxx }; };
const DEPTH = -7, tl = lsq(line.map((r) => r.start), line.map((r) => r.time), DEPTH), fl = lsq(line.map((r) => r.start), line.map((r) => r.forward), DEPTH);
const share = (r: typeof rows) => r2(med(r.map((x) => x.lateral)) / med(r.map((x) => x.aimOffset)));
const across = rows.filter((r) => r.form === "SHOTGUN" && r.x0 < -SIDE_MIN), pistol = rows.filter((r) => r.form === "PISTOL"), playSide = rows.filter((r) => r.form === "SHOTGUN" && r.x0 > SIDE_MIN);
const spread = (r: typeof rows) => ({ time_p25_p75: [q(r.map((x) => x.time), 0.25), q(r.map((x) => x.time), 0.75)].map((x) => +x.toFixed(1)), speed_p25_p75: [q(r.map((x) => x.speed), 0.25), q(r.map((x) => x.speed), 0.75)].map(r2), start_side_median: r2(med(r.map((x) => x.x0))), start_depth_median: r2(med(r.map((x) => x.start))), forward_median: r2(med(r.map((x) => x.forward))), lateral_median: r2(med(r.map((x) => x.lateral))), along_median: r2(med(r.map((x) => x.along))) });
// 받는 상태의 퍼짐: 규칙의 값(handoff.ts의 DEFAULT_HANDOFF)과의 어긋남의 분위. n30은 0, 10, …, 100%의 열한 점 (N30), 아니면 SPREAD_P의 열일곱 점 (N31)
const stateSpread = (r: typeof rows, shotgun: boolean, n30 = false) => { const e = r.map((x) => { const S = { x: x.x0, y: x.start }, A = { x: x.x0 + x.aimOffset, y: 0 }, st = handoffStateOf(S, A, 0, shotgun), H = handoffSpot(S, A, st); return { time: x.time - st.time, lateral: x.lateral - (H.x - S.x), forward: x.forward - (H.y - S.y), speed: x.speed - st.speed }; }), Q = (k: "time" | "lateral" | "forward" | "speed") => (n30 ? Array.from({ length: 11 }, (_, i) => i / 10) : SPREAD_P).map((f) => r2(q(e.map((x) => x[k]), f)));
  // 좌우의 표가 실제를 닮았는가: 표준편차와 4야드 넘게 어긋나는 비율
  const L = e.map((x) => x.lateral), sd = (a: number[]) => { const m = a.reduce((s, x) => s + x, 0) / a.length; return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length); }, far = (a: number[]) => a.filter((x) => Math.abs(x) > 4).length / a.length, T = Q("lateral"), tab = Array.from({ length: 100000 }, (_, i) => quantileAt(n30 ? T.map((_, k) => k / 10) : SPREAD_P, T, (i + 0.5) / 100000));
  return { n: r.length, lateral_check: { sd_real: r2(sd(L)), sd_table: r2(sd(tab)), over_4yd_real: +far(L).toFixed(3), over_4yd_table: +far(tab).toFixed(3) }, time: Q("time"), lateral: Q("lateral"), forward: Q("forward"), speed: Q("speed") }; };
const out = { source: "data/derived/run_samples.json (2017 시즌 러닝백의 핸드오프 런), 경기 단위로 나눈 맞추는 쪽 절반, 스킴의 표시가 있는 런", note: "핸드오프 때의 볼캐리어의 상태 (handoff.ts의 handoffScript가 쓴다. N22). 엔진을 돌려 고르지 않았다. 센터 밑과 샷건은 자료의 대형 표시로 가른다 (SHOTGUN, PISTOL이 샷건). 좌우는 공에서 플레이의 방향으로 잰다. 센터 밑: 받는 시각과 앞으로 간 거리는 출발 깊이의 최소제곱 직선(쿼터백의 줄에 선 백), 속도와 lateralShare는 중앙값. 깊이의 범위는 그 백들의 2%와 98% 값. 샷건: 건너가는 백(SHOTGUN, 자리 −1.2 밖), 피스톨(PISTOL. 자리는 0으로 둠), 플레이 쪽 백(SHOTGUN, 자리 +1.2 밖)의 중앙값. lateralShare는 옆으로 간 거리의 중앙값 ÷ (겨냥점과 출발점의 좌우 거리)의 중앙값. 플레이 쪽 백은 앞으로 간 거리 대신 받을 때의 방향으로 간 거리의 중앙값을 쓰고, lateralShare는 그 거리 ÷ 출발 깊이로 둔다 (출발점에서 겨냥점으로 곧게 간 자리가 된다. 런마다 곧게 가지만 방향이 달라 옆과 앞의 중앙값을 따로 내면 어느 런의 것도 아니다). speed는 핸드오프 앞 0.1초의 속도",
  qb_under_center: 2.5,
  under_center: { n: under.length, n_line: line.length, depth: DEPTH, time: r2(tl.at), forward: r2(fl.at), lateralShare: share(under), speed: r2(med(under.map((x) => x.speed))), timePerYard: +tl.slope.toFixed(3), forwardPerYard: +fl.slope.toFixed(3), depthMin: +q(line.map((x) => x.start), 0.02).toFixed(1), depthMax: +q(line.map((x) => x.start), 0.98).toFixed(1), spread: spread(under) },
  shotgun: [{ name: "across", n: across.length, side: r2(med(across.map((x) => x.x0))), time: +med(across.map((x) => x.time)).toFixed(1), forward: r2(med(across.map((x) => x.forward))), lateralShare: share(across), speed: r2(med(across.map((x) => x.speed))), spread: spread(across) },
    { name: "pistol", n: pistol.length, side: 0, time: +med(pistol.map((x) => x.time)).toFixed(1), forward: r2(med(pistol.map((x) => x.forward))), lateralShare: share(pistol), speed: r2(med(pistol.map((x) => x.speed))), spread: spread(pistol) },
    { name: "play_side", n: playSide.length, side: r2(med(playSide.map((x) => x.x0))), time: +med(playSide.map((x) => x.time)).toFixed(1), forward: r2(med(playSide.map((x) => x.along))), lateralShare: r2(med(playSide.map((x) => x.along)) / -med(playSide.map((x) => x.start))), speed: r2(med(playSide.map((x) => x.speed))), spread: spread(playSide) }],
  depth_rule_mismatch: { under_center_label_but_shallower_than_6: under.filter((r) => r.start > SPLIT).length, shotgun_or_pistol_label_but_deeper_than_6: rows.filter((r) => GUN.has(r.form) && r.start <= SPLIT).length, shotgun_label_within_1_5_of_ball: rows.filter((r) => r.form === "SHOTGUN" && Math.abs(r.x0) < 1.5).length },
  state_spread: { default: DEFAULT_HANDOFF_SPREAD, p: SPREAD_P, note: "받는 상태의 퍼짐 (N30, N31. handoff.ts의 HANDOFF_SPREAD): 실제 − 규칙의 값의 분위(p). n30은 N30의 표(0, 10, …, 100%). 시각(초), 플레이의 방향으로 간 좌우 거리와 앞으로 간 거리(야드), 속도(yd/s). 손으로 그린 런은 시드마다 default의 것을 뽑는다 (lateral: 좌우만)", under_center: stateSpread(under, false), shotgun: stateSpread(rows.filter((r) => GUN.has(r.form)), true), n30: { under_center: stateSpread(under, false, true), shotgun: stateSpread(rows.filter((r) => GUN.has(r.form)), true, true) } },
  n21 };
console.log(JSON.stringify(out, null, 1));
if (process.argv.includes("--write")) writeFileSync(PARAMS, JSON.stringify(out, null, 1) + "\n");
else if (existsSync(PARAMS)) console.log(JSON.stringify(JSON.parse(readFileSync(PARAMS, "utf8"))) === JSON.stringify(out) ? "params/run_handoff.json과 같음" : "params/run_handoff.json과 다름");
