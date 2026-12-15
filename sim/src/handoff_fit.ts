// 핸드오프 때의 볼캐리어의 상태를 실제 런에서 잰다 (handoff.ts의 값). 엔진을 돌리지 않는다.
// 맞추는 쪽 절반(경기 단위로 나눔)의 런 가운데 스킴의 표시가 있는 것만 쓴다 (겨냥점을 정하려면 런의 종류가 있어야 한다).
// 사용법: node src/handoff_fit.ts          다시 재서 params/run_handoff.json과 견준다 (data/가 있어야 한다)
//         node src/handoff_fit.ts --write  params/run_handoff.json을 다시 쓴다
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadRunPlays, wideZoneFlow, GROUP } from "./run_lab.ts";
import { conceptOf } from "./gap.ts";
import { DEFAULT_HANDOFF } from "./handoff.ts";

const PARAMS = fileURLToPath(new URL("../../params/run_handoff.json", import.meta.url));
const q = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y), i = f * (s.length - 1), lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); }, r2 = (x: number) => +x.toFixed(2);
const all = loadRunPlays("game"), fit = all.filter((p) => !p.heldOut), wide = wideZoneFlow(fit), SPLIT = DEFAULT_HANDOFF.depthSplit, SIDE = DEFAULT_HANDOFF.sideSplit;
const rows = fit.flatMap((p) => { const k = conceptOf(p, wide); if (!k) return [];
  const h = p.s.handoff, c = p.car, d = k.dir, line = p.off.filter((o) => GROUP[o.pos] === "OL").map((o) => o.p[0]).sort((a, b) => (a.x - b.x) * d), anchor = k.concept.aim.anchorSlot.endsWith("T") ? line[line.length - 1] : line[line.length - 2];
  const aimX = anchor.x + k.concept.aim.dx * d, off = d * (aimX - c[0].x);
  const x0 = d * c[0].x, kind = c[0].y <= SPLIT ? "underCenter" : x0 < -SIDE ? "shotgunAcross" : x0 > SIDE ? "shotgunPlaySide" : "shotgunCenter";
  return [{ kind, x0, concept: k.concept.name, time: h / 10, forward: c[h].y - c[0].y, lateral: d * (c[h].x - c[0].x), aimOffset: off, speed: Math.hypot(c[h].x - c[h - 1].x, c[h].y - c[h - 1].y) / 0.1, depth: c[h].y, start: c[0].y }]; });
// 플레이 쪽 백은 겨냥점이 거의 정면이라 비율을 쓸 수 없다: 옆으로 간 거리의 중앙값을 그대로 쓴다 (lateralShift. 음수는 공 쪽으로)
const state = (r: typeof rows, shift = false) => ({ n: r.length, time: +q(r.map((x) => x.time), 0.5).toFixed(1), forward: r2(q(r.map((x) => x.forward), 0.5)), lateralShare: shift ? 0 : r2(q(r.map((x) => x.lateral), 0.5) / q(r.map((x) => x.aimOffset), 0.5)), lateralShift: shift ? r2(q(r.map((x) => x.lateral), 0.5)) : 0, speed: r2(q(r.map((x) => x.speed), 0.5)),
  spread: { time_p25_p75: [q(r.map((x) => x.time), 0.25), q(r.map((x) => x.time), 0.75)].map((x) => +x.toFixed(1)), speed_p25_p75: [q(r.map((x) => x.speed), 0.25), q(r.map((x) => x.speed), 0.75)].map(r2), depth_at_handoff_p25_p50_p75: [0.25, 0.5, 0.75].map((f) => r2(q(r.map((x) => x.depth), f))),
    start_side_median: r2(q(r.map((x) => x.x0), 0.5)), start_depth_median: r2(q(r.map((x) => x.start), 0.5)), lateral_median: r2(q(r.map((x) => x.lateral), 0.5)), aim_offset_median: r2(q(r.map((x) => x.aimOffset), 0.5)) } });
const by = (r: typeof rows) => Object.fromEntries(["Base", "Inside Zone", "Outside Zone", "Power"].map((c) => { const s = state(r.filter((x) => x.concept === c)); return [c, { n: s.n, time: s.time, forward: s.forward, lateralShare: s.lateralShare, speed: s.speed }]; }));
const of = (k: string) => rows.filter((x) => x.kind === k);
const out = { source: "data/derived/run_samples.json (2017 시즌 러닝백의 핸드오프 런), 경기 단위로 나눈 맞추는 쪽 절반, 스킴의 표시가 있는 런", note: "핸드오프 때의 볼캐리어의 상태. 값은 중앙값이고 엔진을 돌려 고르지 않았다. 좌우는 공에서 플레이의 방향으로 잰다. lateralShare는 옆으로 간 거리의 중앙값 ÷ (겨냥점과 출발점의 좌우 거리)의 중앙값, lateralShift는 옆으로 간 거리의 중앙값 그대로(플레이 쪽 백만). speed는 핸드오프 앞 0.1초의 속도. 런의 종류별 값은 기록일 뿐 쓰지 않는다 (handoff.ts)",
  depth_split: SPLIT, side_split: SIDE, under_center: state(of("underCenter")), shotgun_across: state(of("shotgunAcross")), shotgun_center: state(of("shotgunCenter")), shotgun_play_side: state(of("shotgunPlaySide"), true),
  by_concept: { under_center: by(of("underCenter")), shotgun_across: by(of("shotgunAcross")) } };
console.log(JSON.stringify(out, null, 1));
if (process.argv.includes("--write")) writeFileSync(PARAMS, JSON.stringify(out, null, 1) + "\n");
else if (existsSync(PARAMS)) console.log(JSON.stringify(JSON.parse(readFileSync(PARAMS, "utf8"))) === JSON.stringify(out) ? "params/run_handoff.json과 같음" : "params/run_handoff.json과 다름");
