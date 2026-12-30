// 플레이 액션에 언더니스 수비수가 끌려 올라오는 정도(step, until)를 맞추는 절반의 깊이의 차에 맞춘다 (연구 그래프의 N54).
// 자: 플레이 액션과 아닌 것의 "스냅 뒤의 깊이의 움직임"의 차 (스냅 때 이미 서 있던 자리의 차를 뺌). 실제는 params/drop_kinds.json의 zone_depth_shotgun, 엔진은 콘셉트 넷 × Cover 2, 3의 평균.
// 사용법: node src/dropkinds_fit.ts [--held=<남긴 절반의 결과 파일>] [--qb=<결과 파일>]   (--held를 주면 맞추지 않고 기본값을 그 파일과 견주고, --qb를 주면 쿼터백의 길을 견준다)
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { simulate, loadLimits, POSITION_GROUP } from "./sim.ts";
import { resolveDefense } from "./defense.ts";
import { loadPlay } from "./validate.ts";
import { playZoneTeam, ZONE_ROLES } from "./zone.ts";
import { DEFAULT_FAKE_RULE, DROP_KINDS, dropFrames, fakeClass, type FakeClass, type FakeStep } from "./dropkinds.ts";

const root = new URL("../../", import.meta.url), file = (r: string) => fileURLToPath(new URL(r, root)), LIM = loadLimits(file("params/l0_kinematics.json")), setup = { ballX: 160 / 6, losY: 30 };
export const AT = [1, 1.5, 2, 2.5];
const cases = ["smash", "curl_flat", "slant_flat", "four_verticals"].flatMap((o) => ["defense_cover2", "defense_cover3"].map((d) => {
  const play = loadPlay(file(`examples/${o}.json`)), base = simulate(play, { setup, duration: 4, limits: LIM }), D = resolveDefense(loadPlay(file(`examples/${d}.json`)), play, new Map(base.players.map((p) => [p.slot, p.frames[0].pos])), setup);
  return { recs: play.assignments.filter((a) => a.task.kind === "route").map((a) => base.players.find((p) => p.slot === a.slot)!.frames.map((f) => f.pos)), zone: D.zone.map((z) => ({ cls: fakeClass(z.role), start: z.start, role: ZONE_ROLES[z.coverage][z.role], lim: LIM[POSITION_GROUP[z.position]] })) };
}));
/** 그 종류의 수비수들의 AT마다의 평균 깊이 */
function depth(cls: FakeClass, fake?: FakeStep): number[] {
  const all = cases.flatMap((c) => playZoneTeam(c.recs, c.zone.map((z) => ({ ...z, fake: z.cls === cls ? fake : undefined })), { x: setup.ballX, y: setup.losY }).filter((_, i) => c.zone[i].cls === cls));
  return AT.map((t) => all.reduce((s, p) => s + p[Math.round(t * 10)].y - setup.losY, 0) / all.length);
}
type Row = [number, number, number, number, number, number]; // 시각, 플레이 액션, 아님, 차, 수, 수
export const realShift = (rows: Row[]) => AT.map((t) => rows.find((r) => r[0] === t)![3] - rows[0][3]);
const engineShift = (cls: FakeClass, f: FakeStep) => { const a = depth(cls, f), b = depth(cls); return a.map((x, i) => x - b[i]); }, err = (a: number[], b: number[]) => a.reduce((s, x, i) => s + Math.abs(x - b[i]), 0) / a.length, show = (a: number[]) => a.map((x) => x.toFixed(2)).join(" ");
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/dropkinds_fit.ts")) {
  const held = process.argv.find((a) => a.startsWith("--held="))?.slice(7), Z = JSON.parse(readFileSync(held ?? file("params/drop_kinds.json"), "utf8")).zone_depth_shotgun; // 엔진의 예제가 모두 샷건이라 실제도 샷건끼리 견준다 (대형을 섞은 것은 zone_depth)
  for (const cls of ["hook", "flat"] as const) {
    const real = realShift(Z[cls]);
    if (held) { const e = engineShift(cls, DEFAULT_FAKE_RULE[cls]); console.log(`${cls}: 실제 ${show(real)} | 엔진 ${show(e)} | 평균 |차| ${err(e, real).toFixed(2)}야드`); continue; }
    let best = { e: Infinity, step: 0, until: 0 };
    for (let step = 0; step <= 4; step += 0.5) for (let until = 0.8; until <= 2.61; until += 0.1) { const e = err(engineShift(cls, { step, until }), real); if (e < best.e - 1e-9) best = { e, step, until: +until.toFixed(1) }; }
    console.log(JSON.stringify({ cls, step: best.step, until: best.until, err: +best.e.toFixed(3) }), "실제", show(real), "엔진", show(engineShift(cls, best)), "| 5step의 깊이", show(depth(cls)), "| 실제의 5step", show(AT.map((t) => Z[cls].find((r: Row) => r[0] === t)[2])));
  }
}

// --qb=<파일>: 쿼터백의 길을 다른 표본(남긴 절반, 2018 시즌)의 중앙값과 견준다. 판정은 드롭백이 50개 이상이고 절반 이상 남은 시각의 가장 큰 차
const qbFile = process.argv.find((a) => a.startsWith("--qb="))?.slice(5);
if (qbFile) {
  const real = JSON.parse(readFileSync(qbFile, "utf8")).qb as Record<string, Record<string, { n: number; path: number[][] }>>;
  for (const [kind, styles] of Object.entries(real)) for (const [st, v] of Object.entries(styles)) {
    const c = DROP_KINDS[kind as "rollout"]?.[st as "shotgun"]; if (!c || !v.path) continue;
    const f = dropFrames(c, kind === "rollout" ? 1 : 0, { x: 0, y: -c.path[0][0] }, 6, 0.1, false), d = v.path.filter((r) => r[3] >= 50).map((r) => { const p = f[Math.round(r[0] * 10)].pos; return { t: r[0], half: r[3] >= v.n / 2, d: Math.hypot(-p.y - r[1], p.x - r[2]) }; });
    const top = (q: typeof d) => q.reduce((a, b) => (b.d > a.d ? b : a)), a = top(d.filter((q) => q.half)), b = top(d);
    console.log(`${kind} ${st} (n=${v.n}): 가장 큰 차 ${a.d.toFixed(2)}야드 (${a.t}초, ${d.filter((q) => q.half).at(-1)!.t}초까지) ${a.d <= 1 ? "통과" : "실패"}, 50개 남은 ${d.at(-1)!.t}초까지 보면 ${b.d.toFixed(2)}야드 (${b.t}초)`);
  }
}
