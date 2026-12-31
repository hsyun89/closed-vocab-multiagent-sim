// 깊은 지역 수비수의 자리마다의 여유(N48의 D)를 부품에서 맞춘다: 실제 리시버의 궤적을 그대로 주고, 깊은 수비수의 궤적을 실제와 견준다 (docs/nodes/N48.md).
// 손실 = 세 자리(Cover 2의 반쪽, Cover 3의 바깥, 가운데)마다 (스냅 뒤 1.0~3.0초의 자리의 오차의 평균 + 좌우 7야드 안의 가장 깊은 앞으로 달리는 리시버 위로 선 높이의 분위수 다섯의 차의 평균)을 평균한 것. 던지는 순간까지만.
// 사용법: node src/deep_fit.ts                       맞추기 (2018 시즌의 맞추는 절반)
//         node src/deep_fit.ts --half                Cover 2의 반쪽의 여유 하나만 맞추기 (docs/nodes/N63.md. 나머지는 지금의 기본값). 고른 값의 --show --check가 부품의 확인
//         node src/deep_fit.ts --show='{"halfCushion":9}' [--check] [--boot]     값 하나를 자리마다 본다. --check는 이미 연 2021 시즌의 남긴 절반. --boot는 Cover 2의 반쪽의 손실의 차(고친 것 − 지금)를 경기를 1,000번 다시 뽑아 (N64)
//         node src/deep_fit.ts --show='{"deepWeight":0.3}' --base='{"halfCushion":10.5}' --check --boot=all --slope     둘 다에 --base를 깔고 견준다. --boot=all은 세 자리 모두의 손실의 차, --slope는 바깥 삼분이 가장 깊은 리시버의 좌우를 따라가는 정도 (docs/nodes/N67.md)
import { loadDropbacks, LOS } from "./pass_check.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { POSITION_GROUP } from "./sim.ts";
import { DEFAULT_ZONE_RULE, initZoneDefender, playZone, ZONE_ROLES, type ZoneRole, type ZoneRule } from "./zone.ts";
import type { MotionLimits } from "./kinematics.ts";
import type { CoverZoneTask, Vec } from "./types.ts";

export interface DeepSample { game: number; recs: Vec[][]; def: Vec[]; role: ZoneRole; origin: Vec; lim: MotionLimits }
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), Q5 = [0.1, 0.25, 0.5, 0.75, 0.9], AT = [10, 15, 20, 25, 30], LANE = 7, FORWARD = 4;
export const TOPS = [["Cover 2의 반쪽", "half"], ["Cover 3의 바깥", "third"], ["Cover 3의 가운데", "middle"]] as const;
export function deepSamples(file: string, use: (held: boolean) => boolean = () => true): DeepSample[] {
  const { cases, held } = loadDropbacks("arrive", `data/derived/${file}.json`);
  return cases.flatMap((c, i) => {
    if (c.real.type !== "Zone" || !use(held[i])) return [];
    const T = c.real.throw, recs = [...c.who.values()].filter((w) => w.group === "route").map((w) => w.path.slice(0, T + 1));
    return c.defense.assignments.flatMap((a) => {
      const task = a.task as CoverZoneTask, role = a.task.kind === "cover_zone" ? ZONE_ROLES[task.coverage]?.[task.zone] : undefined, def = c.who.get(a.slot)!.path.slice(0, T + 1);
      return role?.deep && def[T] ? [{ game: c.real.g, recs, def, role, origin: { x: c.ballX, y: LOS }, lim: limits[POSITION_GROUP[c.defense.formation.players.find((p) => p.slot === a.slot)!.position]] }] : [];
    });
  });
}
/** 그 순간 좌우 LANE 안에서 앞으로 달리는 가장 깊은 리시버. 실제 수비수의 자리에서 고르므로 규칙과 상관없이 같다. */
const under = (s: DeepSample, k: number) => s.recs.filter((r) => Math.abs(r[k].x - s.def[k].x) <= LANE && (r[k].y - r[k - 2].y) / 0.2 > FORWARD).map((r) => r[k]).sort((a, b) => b.y - a.y)[0];
/** 바깥 삼분의 수비수가 제자리에서 옆으로 간 거리를, 제자리에서 7야드 안의 가장 깊은 리시버가 옆에 있는 거리(0.3초 앞)로 나타낸 기울기 (N66). 실제 리시버만으로 고르므로 규칙과 상관없이 같은 표본이다. */
export function pullSlope(samples: DeepSample[], paths: Vec[][], k: number): number {
  const p = samples.flatMap((s, i) => {
    if (s.role.top !== "third" || s.def.length <= k) return [];
    const home = initZoneDefender(s.def[0], s.role, s.origin, DEFAULT_ZONE_RULE).home, r = s.recs.map((q) => q[k - 3]).filter((q) => Math.abs(q.x - home.x) <= LANE).sort((a, b) => b.y - a.y)[0];
    return r ? [[r.x - home.x, paths[i][k].x - home.x]] : [];
  }), mx = mean(p.map((a) => a[0])), my = mean(p.map((a) => a[1]));
  return p.reduce((t, [x, y]) => t + (x - mx) * (y - my), 0) / p.reduce((t, [x]) => t + (x - mx) ** 2, 0);
}
const simulate = (samples: DeepSample[], rule: ZoneRule) => samples.map((s) => playZone(s.recs, s.def[0], s.role, s.origin, s.lim, rule));
export function deepLoss(samples: DeepSample[], rule: ZoneRule, sim: Vec[][] = simulate(samples, rule)) {
  const cells = TOPS.map(([name, top]) => {
    const rows = samples.flatMap((s, i) => (s.role.top === top ? AT.filter((k) => k < s.def.length).map((k) => { const u = under(s, k); return { e: dist(sim[i][k], s.def[k]), real: u && s.def[k].y - u.y, got: u && sim[i][k].y - u.y }; }) : []));
    const real = rows.flatMap((r) => (r.real === undefined ? [] : [r.real])), got = rows.flatMap((r) => (r.got === undefined ? [] : [r.got]));
    return { name, n: rows.length, pos: mean(rows.map((r) => r.e)), real, got, over: mean(Q5.map((q) => Math.abs(quantile(real, q) - quantile(got, q)))) };
  });
  return { cells, L: mean(cells.map((c) => c.pos + c.over)) };
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/deep_fit.ts")) {
  const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), f = (v: number[]) => Q5.map((p) => quantile(v, p).toFixed(1)).join("/");
  const KEYS = ["halfCushion", "thirdCushion", "middleCushion", "deepGain", "deepWeight", "deepWidth"] as const, pickKeys = (r: ZoneRule) => JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, r[k]])));
  const say = (name: string, v: DeepSample[], rule: ZoneRule) => { const l = deepLoss(v, rule); console.log(`${name} ${pickKeys(rule)}\n  수비수 ${v.length}  손실 ${l.L.toFixed(3)}`); for (const c of l.cells) console.log(`    ${c.name} n${c.n} 자리의 오차 ${c.pos.toFixed(2)}  위로 선 높이 실제 ${f(c.real)} 규칙 ${f(c.got)} (차 ${c.over.toFixed(2)})`); };
  if (process.argv.includes("--half")) {
    const v = deepSamples("pass_dropbacks_2018_fit").filter((s) => s.role.top === "half"), at = (x?: number) => { const c = deepLoss(v, { ...DEFAULT_ZONE_RULE, halfCushion: x }).cells[0]; return { x, c, L: c.pos + c.over }; };
    const now = at(DEFAULT_ZONE_RULE.halfCushion), grid = Array.from({ length: 22 }, (_, i) => at(5.5 + i * 0.5)), best = grid.reduce((a, b) => (b.L < a.L ? b : a));
    for (const r of [now, ...grid]) console.log(`${r.x ?? "지금"}: 손실 ${r.L.toFixed(3)} = 자리의 오차 ${r.c.pos.toFixed(3)} + 높이의 차 ${r.c.over.toFixed(3)}  위로 선 높이 규칙 ${f(r.c.got)} (실제 ${f(r.c.real)})${r === best ? "  <- 고름" : ""}`);
  } else if (arg("show")) { const v = process.argv.includes("--check") ? deepSamples("pass_dropbacks", (h) => h) : deepSamples("pass_dropbacks_2018_fit"); const from: ZoneRule = { ...DEFAULT_ZONE_RULE, ...JSON.parse(arg("base") ?? "{}") }, to: ZoneRule = { ...from, ...JSON.parse(arg("show")!) }; say("지금", v, from); say("고친 것", v, to);
    if (process.argv.includes("--slope")) for (const k of [15, 20, 25, 30]) console.log(`바깥 삼분이 끌려가는 정도 ${k / 10}초: 실제 ${pullSlope(v, v.map((s) => s.def), k).toFixed(3)}, 지금 ${pullSlope(v, simulate(v, from), k).toFixed(3)}, 고친 것 ${pullSlope(v, simulate(v, to), k).toFixed(3)}`);
    if (process.argv.includes("--boot") || arg("boot") === "all") {
      const all = arg("boot") === "all", h = all ? v : v.filter((s) => s.role.top === "half"), rules = [from, to], sims = rules.map((r) => simulate(h, r)), games = [...new Set(h.map((s) => s.game))], of = new Map(games.map((g) => [g, h.flatMap((s, i) => (s.game === g ? [i] : []))])), u = rng(64);
      const diff = (idx: number[]) => { const [a, b] = rules.map((r, k) => { const l = deepLoss(idx.map((i) => h[i]), r, idx.map((i) => sims[k][i])); return all ? l.L : l.cells[0].pos + l.cells[0].over; }); return b - a; };
      const d = Array.from({ length: 1000 }, () => diff(games.flatMap(() => of.get(games[Math.floor(u() * games.length)])!)));
      console.log(`${all ? "세 자리 모두" : "Cover 2의 반쪽"}의 손실의 차 ${diff(h.map((_, i) => i)).toFixed(3)} (경기 ${games.length}개를 다시 뽑은 95%: ${quantile(d, 0.025).toFixed(3)} ~ ${quantile(d, 0.975).toFixed(3)})`);
    }
  }
  else {
    const v = deepSamples("pass_dropbacks_2018_fit"), STEP = { halfCushion: 0.5, thirdCushion: 0.5, middleCushion: 0.5, deepGain: 0.25, deepWeight: 0.05, deepWidth: 1 }, LOW = { halfCushion: 0, thirdCushion: 0, middleCushion: 0, deepGain: 0.25, deepWeight: 0, deepWidth: 2 }, TOP = { halfCushion: 16, thirdCushion: 16, middleCushion: 16, deepGain: 6, deepWeight: 1, deepWidth: 20 }, seen = new Map<string, number>();
    const loss = (r: ZoneRule) => { const k = KEYS.map((x) => r[x]!.toFixed(2)).join(); if (!seen.has(k)) seen.set(k, deepLoss(v, r).L); return seen.get(k)!; };
    let top: ZoneRule | undefined, tl = Infinity;
    const starts = [{ halfCushion: 5.5, thirdCushion: 5.5, middleCushion: 5.5, deepGain: 1.5, deepWeight: 0.65, deepWidth: 7 }, { halfCushion: 11, thirdCushion: 3.5, middleCushion: 7, deepGain: 2.5, deepWeight: 0.4, deepWidth: 10 }, { halfCushion: 9, thirdCushion: 5, middleCushion: 9, deepGain: 1, deepWeight: 0.3, deepWidth: 5 }], only = arg("start");
    for (const s of only === undefined ? starts : [starts[+only]]) {
      let best: ZoneRule = { ...DEFAULT_ZONE_RULE, ...s }, bl = loss(best);
      // 한 값씩, 네 걸음에서 한 걸음까지 줄이며
      for (const m of [4, 2, 1]) for (let moved = true; moved;) { moved = false; for (const k of KEYS) for (const d of [1, -1]) for (;;) { const x = +(best[k]! + d * m * STEP[k]).toFixed(2); if (x < LOW[k] || x > TOP[k]) break; const next = { ...best, [k]: x }, l = loss(next); if (l < bl - 1e-6) { best = next; bl = l; moved = true; } else break; } }
      console.log(`출발 ${JSON.stringify(s)}: 손실 ${bl.toFixed(3)} ${pickKeys(best)} (${seen.size}번)`); if (bl < tl) { tl = bl; top = best; }
    }
    say("지금", v, DEFAULT_ZONE_RULE); say("맞춘 것", v, top!);
  }
}
