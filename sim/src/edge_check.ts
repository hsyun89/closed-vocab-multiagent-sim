// 풀러가 있는 런에서 플레이 쪽 끝의 수비수가 무엇을 하는가 (연구 그래프의 N23).
// 손으로 그린 샷건의 Power와 Counter는 0야드 이하가 45~50%다. 아무도 맡지 않은 플레이 쪽 엔드가 백필드로 파고들어 풀러보다 먼저 볼캐리어에게 닿는다.
// 실제의 막히지 않은 끝의 수비수는 스크리미지 라인 근처에서 버틴다. 이 도구는 그 차이를 실제 자료와 칸에서 잰다.
//   --real  (맞추는 절반만. data/derived/run_samples.json이 있어야 한다)
//      1) 갭 표시와 풀러가 있는 런에서 끝의 수비수, 풀러, 볼캐리어의 자리 (실제). 끝의 수비수가 1.3초까지 풀러 말고는 누구와도 1.2야드 안에 들지 않은 런("막히지 않은 끝")을 따로 낸다
//      2) 그 런에서 수비수만 엔진의 규칙으로 움직인 것 (볼캐리어와 블로커는 실제 궤적. run_lab.ts의 simDefenders)
//      3) 모든 런의 front 수비수: 핸드오프 0.5초 뒤에 볼캐리어가 아직 스크리미지 라인 뒤일 때, 어느 블로커와도 0.9야드 안에 있지 않은 수비수의 깊이 (실제와 엔진). 후보 B의 d가 여기서 나온다
//      4) 부품의 지표: 수비수만 움직인 자리의 오차 (front, lb, back)
//   --cells [--formation=gun_2x2] [--concepts=Power,Counter] [--seeds=300]
//      런의 종류 × 개발용 수비(E1~E9)마다 0야드 이하, 넘는 자리, 1.8초의 끝의 수비수의 자리와 블로커와 붙어 있는 비율, 0야드 이하로 끝난 런에서 마지막에 가장 가까운 수비수
//      --handoff=n21, --no-aim과 run.ts의 ruleOverrides의 인자(--w-aim, --aim-cap, --aim-hole, --front-hold)를 받는다
// "끝의 수비수": 스냅 때 깊이 2.2야드 안, 플레이 쪽 태클의 안쪽 1야드에서 바깥 4.5야드 사이에 선 수비수 가운데 가장 바깥. 좌우 u는 공에서 플레이의 방향으로 잰다.
// 사용법: node src/edge_check.ts --real [--front-hold=0.5] [--out=파일]   /   node src/edge_check.ts --cells [--no-aim] [--handoff=n21] [--front-hold=0.5] [--out=파일]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, lineEdges, ruleOverrides, type RunRule } from "./run.ts";
import { spreadArg } from "./handoff.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const q = (a: number[], f = 0.5) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(2) : NaN; };
const mean = (a: number[]) => (a.length ? +(a.reduce((s, x) => s + x, 0) / a.length).toFixed(3) : NaN), share = (a: boolean[]) => (a.length ? +(a.filter(Boolean).length / a.length).toFixed(3) : NaN);
const d2 = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), at = <T>(p: T[], k: number) => p[Math.min(k, p.length - 1)];
const pt = (v: Vec[]) => ({ x: q(v.map((p) => p.x)), y: q(v.map((p) => p.y)) }), P = (p: { x: number; y: number }) => `(${p.x.toFixed(2)}, ${p.y.toFixed(2)})`, pct = (x: number) => `${(100 * x).toFixed(0)}%`;
export const EDGE = { snapDepth: 2.2, inside: 1, outside: 4.5, freeUntil: 13, freeDist: 1.2, contact: 0.9 };
/** 플레이 쪽 끝의 수비수의 번호. 없으면 -1. defs와 tackleU는 플레이의 방향으로 잰 좌표. */
export const edgeOf = (defs: Vec[], tackleU: number): number => defs.map((p, j) => ({ j, p })).filter(({ p }) => p.y <= EDGE.snapDepth && p.x >= tackleU - EDGE.inside && p.x <= tackleU + EDGE.outside).sort((a, b) => b.p.x - a.p.x)[0]?.j ?? -1;
const rule: RunRule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() }, out: any = { rule_overrides: ruleOverrides(), edge_definition: EDGE };
const TS = [10, 13, 15, 18, 20, 23];
const N26_R = 3.83; // N26 F1: N24에서 잰 r

if (process.argv.includes("--real")) {
  const { loadRunPlays, lineOf, simDefenders, lossDef, clsOf } = await import("./run_lab.ts"), { isShotgun } = await import("./gap.ts"); void clsOf;
  const held = process.argv.includes("--held-half"); out.half = held ? "held" : "fit"; // --held-half: 남긴 절반 (N24의 끝에 한 번만)
  const fit = loadRunPlays("game").filter((p) => (held ? p.heldOut : !p.heldOut));
  // 1), 2) 풀러가 있는 런의 끝의 수비수
  const rows: any[] = [];
  for (const pl of fit) {
    if (pl.lab.scheme !== "gap" || !pl.lab.pulls?.length) continue;
    const dir = Math.sign(pl.lab.direction!) || 1, u = (v: Vec): Vec => ({ x: dir * v.x, y: v.y }), line = lineOf(pl), tackleU = Math.max(...line.map((i) => dir * pl.off[i].p[0].x));
    const e = edgeOf(pl.def.map((d) => u(d.p[0])), tackleU); if (e < 0) continue;
    const pk = pl.lab.pulls.find((p) => Math.sign(p[1]) === dir) ?? pl.lab.pulls[0], puller = line[pk[0]], end = pl.s.end;
    let free = true; for (let k = 0; k <= EDGE.freeUntil; k++) if (pl.off.some((o, i) => i !== puller && d2(at(o.p, k), at(pl.def[e].p, k)) < EDGE.freeDist)) free = false;
    let cross = { t: NaN, u: NaN, edgeU: NaN }; for (let i = 1; i < pl.car.length; i++) if (pl.car[i - 1].y < 0 && pl.car[i].y >= 0) { cross = { t: i / 10, u: dir * pl.car[i].x, edgeU: dir * at(pl.def[e].p, i).x }; break; }
    let meet = NaN; for (let k = 0; k <= Math.min(end, 40); k++) if (d2(at(pl.off[puller].p, k), at(pl.def[e].p, k)) < EDGE.contact) { meet = k / 10; break; }
    const sim = simDefenders(pl, rule, Math.min(end, 23))[e];
    const le = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])), sameEdge = (dir > 0 ? le.right : le.left) === e; // N25 E0
    let tGo = NaN; for (let k = 0; k <= Math.min(end, 40); k++) { if (at(pl.car, k).y >= 0) break; if (d2(at(pl.def[e].p, k), at(pl.car, k)) < N26_R) { tGo = k / 10; break; } } // N26 F1
    rows.push({ tGo, sameEdge, shotgun: isShotgun(pl), free, gain: pl.s.gain, cross, meet, snap: u(pl.def[e].p[0]), tackleU,
      ts: Object.fromEntries(TS.map((k) => [k, k <= end ? { e: u(at(pl.def[e].p, k)), p: u(at(pl.off[puller].p, k)), c: u(at(pl.car, k)), dCar: d2(at(pl.def[e].p, k), at(pl.car, k)), touching: pl.off.some((o) => d2(at(o.p, k), at(pl.def[e].p, k)) < EDGE.contact),
        se: u(sim[k]), sdCar: d2(sim[k], at(pl.car, k)) } : null])) });
  }
  out.pull_runs = {};
  for (const [name, f] of [["샷건", (r: any) => r.shotgun], ["센터 밑", (r: any) => !r.shotgun], ["막히지 않은 끝 (모두)", (r: any) => r.free], ["막히지 않은 끝, 샷건", (r: any) => r.free && r.shotgun], ["다른 블로커가 막은 끝", (r: any) => !r.free]] as [string, (r: any) => boolean][]) {
    const g = rows.filter(f), row: any = { n: g.length, real_gain: mean(g.map((r) => r.gain)), real_loss: share(g.map((r) => r.gain <= 0)), snap: pt(g.map((r) => r.snap)), tackle_u: q(g.map((r) => r.tackleU)), cross_time: q(g.map((r) => r.cross.t)), cross_u: [0.25, 0.5, 0.75].map((x) => q(g.map((r) => r.cross.u), x)),
      same_edge_n25: share(g.map((r) => r.sameEdge)), crossed_inside_edge: share(g.filter((r) => Number.isFinite(r.cross.u)).map((r) => r.cross.u < r.cross.edgeU)), puller_meets: share(g.map((r) => Number.isFinite(r.meet))), puller_meet_time: q(g.map((r) => r.meet)), at: {} };
    console.log(`\n== ${name}: ${g.length}런. 실제 ${row.real_gain}야드, 0야드 이하 ${pct(row.real_loss)}. 끝의 수비수의 스냅 자리 ${P(row.snap)}, 플레이 쪽 태클 ${row.tackle_u}. 넘는 시각 ${row.cross_time}초, 넘는 자리 ${row.cross_u.join(" / ")}, 끝의 수비수보다 안쪽에서 넘은 런 ${pct(row.crossed_inside_edge)}. 풀러가 0.9야드 안에 드는 런 ${pct(row.puller_meets)} (시각 ${row.puller_meet_time}초). N25의 끝(lineEdges)이 이 끝과 같은 런 ${pct(row.same_edge_n25)}`);
    console.log("| 시각 | 런 | 실제의 끝의 수비수 | 깊이 10 / 25 / 75% | 좌우 10 / 25 / 75% | 풀러 | 볼캐리어 | 볼캐리어까지 | 블로커의 0.9야드 안 | 수비수만 엔진의 규칙으로: 끝의 수비수 | 깊이 10 / 25 / 75% | 좌우 10 / 25 / 75% | 볼캐리어까지 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|");
    for (const k of TS) { const a = g.map((r) => r.ts[k]).filter(Boolean), qs = (v: number[]) => [0.1, 0.25, 0.75].map((x) => q(v, x)).join(" / ");
      row.at[k / 10] = { n: a.length, alive: g.length ? +(a.length / g.length).toFixed(3) : NaN, edge: pt(a.map((x) => x.e)), edge_depth_q: [0.1, 0.25, 0.75].map((x) => q(a.map((r) => r.e.y), x)), edge_u_q: [0.1, 0.25, 0.75].map((x) => q(a.map((r) => r.e.x), x)), puller: pt(a.map((x) => x.p)), carrier: pt(a.map((x) => x.c)), edge_to_carrier: q(a.map((x) => x.dCar)), touching: share(a.map((x) => x.touching)),
        engine_edge: pt(a.map((x) => x.se)), engine_edge_depth_q: [0.1, 0.25, 0.75].map((x) => q(a.map((r) => r.se.y), x)), engine_edge_u_q: [0.1, 0.25, 0.75].map((x) => q(a.map((r) => r.se.x), x)), engine_edge_to_carrier: q(a.map((x) => x.sdCar)) };
      const r = row.at[k / 10];
      console.log(`| ${k / 10} | ${r.n} | ${P(r.edge)} | ${qs(a.map((x) => x.e.y))} | ${qs(a.map((x) => x.e.x))} | ${P(r.puller)} | ${P(r.carrier)} | ${r.edge_to_carrier} | ${pct(r.touching)} | ${P(r.engine_edge)} | ${qs(a.map((x) => x.se.y))} | ${qs(a.map((x) => x.se.x))} | ${r.engine_edge_to_carrier} |`); }
    out.pull_runs[name] = row;
  }
  // N24 D1: 막히지 않은 끝(모두)의 1.8초에서 m(바깥으로 둔 거리)과 r(볼캐리어까지의 거리)의 중앙값과 부트스트랩 표준오차 (1,000번, 시드 고정)
  { const g = rows.filter((r) => r.free && r.ts[18]), ms = g.map((r) => r.ts[18].e.x - r.ts[18].c.x), rs = g.map((r) => r.ts[18].dCar);
    let z = 20261220; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
    const boot = (a: number[]) => { const b: number[] = []; for (let i = 0; i < 1000; i++) b.push(med(a.map(() => a[Math.floor(rnd() * a.length)]))); const m = b.reduce((x, y) => x + y, 0) / b.length; return +Math.sqrt(b.reduce((x, y) => x + (y - m) ** 2, 0) / (b.length - 1)).toFixed(3); };
    out.d1 = { n: g.length, n_free: rows.filter((r) => r.free).length, m: +med(ms).toFixed(3), m_se: boot(ms), m_q: [0.1, 0.25, 0.75, 0.9].map((x) => q(ms, x)), r: +med(rs).toFixed(3), r_se: boot(rs), r_q: [0.1, 0.25, 0.75, 0.9].map((x) => q(rs, x)), outside_share: share(ms.map((x) => x > 0)) };
    console.log(`\nN24 D1 (막히지 않은 끝, 1.8초까지 이어진 ${g.length}런 / ${out.d1.n_free}런): m(끝의 좌우 − 볼캐리어의 좌우) 중앙값 ${out.d1.m} ± ${out.d1.m_se} (10 / 25 / 75 / 90%: ${out.d1.m_q.join(" / ")}, 바깥에 있는 런 ${pct(out.d1.outside_share)}), r(볼캐리어까지) 중앙값 ${out.d1.r} ± ${out.d1.r_se} (${out.d1.r_q.join(" / ")})`); }
  // N26 F1: 막히지 않은 끝에서 T_go(라인 뒤에서 처음 r 아래로 든 시각)와 1.8초의 r의 분위 열한 개
  { const g = rows.filter((r) => r.free), went = g.filter((r) => Number.isFinite(r.tGo)), rs = g.filter((r) => r.ts[18]).map((r) => r.ts[18].dCar).sort((a, b) => a - b);
    const qx = (a: number[], f: number) => { const i = f * (a.length - 1), lo = Math.floor(i), hi = Math.ceil(i); return +(a[lo] + (a[hi] - a[lo]) * (i - lo)).toFixed(2); };
    out.f1 = { n_free: g.length, went_below_r: went.length, went_share: share(g.map((r) => Number.isFinite(r.tGo))), t_go: q(went.map((r) => r.tGo)), t_go_q: [0.25, 0.75].map((x) => q(went.map((r) => r.tGo), x)), r_deciles: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1].map((f) => qx(rs, f)), r_n: rs.length };
    console.log(`\nN26 F1 (막히지 않은 끝 ${g.length}런): 볼캐리어가 라인 뒤에 있는 동안 ${N26_R}야드 안에 든 런 ${went.length} (${pct(out.f1.went_share)}), 그 시각 T_go 중앙값 ${out.f1.t_go}초 (25 / 75%: ${out.f1.t_go_q.join(" / ")}). 1.8초의 r 분위 (0~100%, ${rs.length}런): ${out.f1.r_deciles.join(",")}`); }
  // N26 F0: 모든 런의 lineEdges 양 끝이 스냅부터 2.3초 안, 볼캐리어가 라인 뒤에 있는 동안 0.9야드 안에 든 비율 (실제와 이 규칙)
  // N26 F2: lineEdges에 라인맨과 타이트엔드만 넣으면 끝이 바뀌는 런
  { const F: any[] = []; let changed = 0, nPl = 0;
    for (const pl of fit) { const le = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])), le2 = lineEdges(pl.off.filter((o) => o.ol || o.pos === "TE").map((o) => o.p[0]), pl.def.map((d) => d.p[0]));
      nPl++; if (le.left !== le2.left || le.right !== le2.right) changed++;
      const K = Math.min(pl.s.end, 23), sim = simDefenders(pl, rule, K);
      for (const j of [le.left, le.right]) { if (j < 0) continue;
        let free = true; for (let k = 0; k <= EDGE.freeUntil; k++) if (pl.off.some((o) => d2(at(o.p, k), at(pl.def[j].p, k)) < EDGE.freeDist)) free = false;
        const close = (pos: (k: number) => Vec) => { for (let k = 0; k <= K; k++) { const c = at(pl.car, k); if (c.y >= 0) return null; if (d2(pos(k), c) < EDGE.contact) { const v = k ? (c.x - at(pl.car, k - 1).x) / 0.1 : 0; return { t: k / 10, toward: Math.sign(pos(k).x - c.x) * v > 0 }; } } return null; };
        F.push({ free, real: close((k) => at(pl.def[j].p, k)), eng: close((k) => sim[j][k]), loss: pl.s.gain <= 0 }); } }
    out.f2 = { plays: nPl, changed, share: +(changed / nPl).toFixed(3) };
    out.f0 = {};
    for (const [name, f] of [["모든 끝", () => true], ["막히지 않은 끝", (r: any) => r.free]] as [string, (r: any) => boolean][]) { const g = F.filter(f), rc = g.filter((r) => r.real), ec = g.filter((r) => r.eng);
      out.f0[name] = { n: g.length, real_close: share(g.map((r) => !!r.real)), engine_close: share(g.map((r) => !!r.eng)), real_time: q(rc.map((r) => r.real.t)), engine_time: q(ec.map((r) => r.eng.t)), real_toward: share(rc.map((r) => r.real.toward)), engine_toward: share(ec.map((r) => r.eng.toward)),
        real_close_loss: share(rc.map((r) => r.loss)) };
      const o = out.f0[name]; console.log(`N26 F0 ${name} (${o.n}개): 라인 뒤에서 0.9야드 안에 든 비율 실제 ${pct(o.real_close)} (시각 ${o.real_time}초, 볼캐리어가 끝 쪽으로 움직임 ${pct(o.real_toward)}, 그 런의 0야드 이하 ${pct(o.real_close_loss)}), 이 규칙 ${pct(o.engine_close)} (시각 ${o.engine_time}초, 끝 쪽 ${pct(o.engine_toward)})`); }
    console.log(`N26 F2: 라인맨과 타이트엔드만 넣으면 끝이 바뀌는 런 ${changed} / ${nPl} (${pct(out.f2.share)})`); }
  // 3) 붙어 있지 않은 front 수비수의 깊이 (핸드오프 0.5초 뒤, 볼캐리어가 아직 라인 뒤)
  const real: number[] = [], eng: number[] = [], realAll: number[] = [], engAll: number[] = [];
  for (const pl of fit) { const k = pl.s.handoff + 5; if (k > pl.s.end || at(pl.car, k).y >= 0) continue;
    const sim = simDefenders(pl, rule, k);
    pl.def.forEach((d, j) => { if (d.cls !== "front") return; const p = at(d.p, k); realAll.push(p.y); engAll.push(sim[j][k].y);
      if (!pl.off.some((o) => d2(at(o.p, k), p) < EDGE.contact)) real.push(p.y);
      if (!pl.off.some((o) => d2(at(o.p, k), sim[j][k]) < EDGE.contact)) eng.push(sim[j][k].y); }); }
  const qs5 = (v: number[]) => [0.1, 0.25, 0.5, 0.75, 0.9].map((x) => q(v, x));
  out.front_depth = { when: "핸드오프 0.5초 뒤, 볼캐리어가 스크리미지 라인 뒤", unengaged_real: { n: real.length, quantiles: qs5(real) }, unengaged_engine: { n: eng.length, quantiles: qs5(eng) }, all_real: { n: realAll.length, quantiles: qs5(realAll) }, all_engine: { n: engAll.length, quantiles: qs5(engAll) },
    hold_depth_d: Math.max(0, -q(real)) };
  console.log(`\nfront 수비수의 깊이 (핸드오프 0.5초 뒤, 볼캐리어가 라인 뒤. 10 / 25 / 50 / 75 / 90%):\n  블로커의 0.9야드 안에 있지 않은 수비수: 실제 ${qs5(real).join(" / ")} (${real.length}명), 엔진의 규칙 ${qs5(eng).join(" / ")} (${eng.length}명)\n  모두: 실제 ${qs5(realAll).join(" / ")}, 엔진의 규칙 ${qs5(engAll).join(" / ")} (${realAll.length}명)\n  후보 B의 d (실제의 붙어 있지 않은 수비수의 깊이의 중앙값의 부호를 바꾼 값, 0보다 작으면 0): ${out.front_depth.hold_depth_d}`);
  // 4) 부품의 지표
  out.parts = { n_fit: fit.length, def_front: +lossDef(rule, fit, "front").toFixed(3), def_lb: +lossDef(rule, fit, "lb").toFixed(3), def_back: +lossDef(rule, fit, "back").toFixed(3) };
  console.log(`\n수비수만 움직인 자리의 오차 (${held ? "남긴" : "맞추는"} 절반 ${fit.length}런, 야드): front ${out.parts.def_front}, lb ${out.parts.def_lb}, back ${out.parts.def_back}`);
}

if (process.argv.includes("--cells")) {
  const { ruleEngine } = await import("./engine.ts"), { CONCEPTS, DEFENSE_BUNDLE_V2, buildDefense, runPlayOf } = await import("./bundle.ts"), { jittered } = await import("./cells.ts"), { loadLimits } = await import("./sim.ts");
  const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url)));
  const form = (arg("formation") ?? "gun_2x2") as any, names = (arg("concepts") ?? "Power,Counter").split(","), N = +(arg("seeds") ?? 300), base = +(arg("seed-base") ?? 7919);
  const engine = ruleEngine({ runRule: rule, ...(arg("handoff") === "n21" ? { handoff: "n21" as const } : {}), noAim: process.argv.includes("--no-aim"), handoffSpread: spreadArg() });
  const edgeWide = +(arg("edge-wide") ?? 0); // N24 D0b (진단용): 타이트엔드가 없는 쪽의 끝의 수비수를 이만큼 더 바깥에 세운다. 기본 묶음은 바꾸지 않는다
  out.cells = []; out.meta = { formation: form, seeds: N, seed_base: base, handoff: arg("handoff") ?? "handoff.ts", no_aim: process.argv.includes("--no-aim"), edge_wide: edgeWide };
  console.log("| 런 | 수비 | 0야드 이하 | 평균 야드 | 넘는 자리 (25 / 50 / 75%), 겨냥점 | 끝의 수비수 (스냅) | 1.8초의 끝의 수비수 | 블로커의 0.9야드 안 | 볼캐리어까지 | 1.8초의 풀러, 볼캐리어 | 0야드 이하로 끝난 런에서 마지막에 가장 가까운 수비수 |\n|---|---|---|---|---|---|---|---|---|---|---|");
  for (const name of names) { const c = CONCEPTS.find((x) => x.name === name)!, play = runPlayOf(c, form, 1);
    for (const spec of DEFENSE_BUNDLE_V2.filter((d) => !d.heldOut)) { const def0 = buildDefense(spec, play, SETUP, { edgeWide }), rs: any[] = [];
      for (let k = 0; k < N; k++) { const seed = base + k, r = engine.runPlay(play, jittered(def0, 0.1, seed), { setup: SETUP, limits: LIMITS }, seed);
        const tr = (list: typeof r.players, slot: string) => list.find((p) => p.slot === slot)!.frames.map((f) => ({ x: f.pos.x - SETUP.ballX, y: f.pos.y - SETUP.losY }));
        const car = tr(r.players, r.carrier), offs = r.players.filter((p) => p.slot !== r.carrier && p.position !== "QB").map((p) => tr(r.players, p.slot)), defs = r.defenders.map((d) => ({ slot: d.slot, f: tr(r.defenders, d.slot) })), n = car.length - 1;
        const tackleU = Math.max(...r.players.filter((p) => ["C", "G", "T"].includes(p.position)).map((p) => tr(r.players, p.slot)[0].x)), e = edgeOf(defs.map((d) => d.f[0]), tackleU), lg = tr(r.players, "LG");
        let cross = NaN; for (let i = 1; i < car.length; i++) if (car[i - 1].y < 0 && car[i].y >= 0) { cross = car[i - 1].x + ((car[i].x - car[i - 1].x) * -car[i - 1].y) / (car[i].y - car[i - 1].y); break; }
        const near = defs.map((d) => ({ slot: d.slot, s: d2(d.f[n], car[n]) })).sort((a, b) => a.s - b.s)[0].slot, alive = car.length > 18 && e >= 0;
        const le = lineEdges(offs.map((o) => o[0]), defs.map((d) => d.f[0])); // N25 E0: 오른쪽(플레이 쪽)의 끝
        rs.push({ edgeN25: le.right >= 0 ? defs[le.right].slot : "", gain: r.gain, cross, near, edge: e >= 0 ? defs[e].slot : "", aimX: 0, snap: e >= 0 ? defs[e].f[0] : null, e18: alive ? at(defs[e].f, 18) : null, c18: alive ? at(car, 18) : null, p18: alive ? at(lg, 18) : null, touching: alive ? offs.some((o) => d2(at(o, 18), at(defs[e].f, 18)) < EDGE.contact) : null }); }
      const loss = rs.filter((r) => r.gain <= 0), a = rs.filter((r) => r.e18), nearBy: Record<string, number> = {}; for (const r of loss) nearBy[r.near] = (nearBy[r.near] ?? 0) + 1;
      const edgeSlot = rs[0].edge, row = { // N24 D0a: edge_slot은 첫 시드의 끝(N23 그대로). 시드마다의 끝으로 다시 센 것을 함께 낸다
        same_edge_n25: share(rs.map((r) => r.edgeN25 === r.edge)), edge_n25: rs[0].edgeN25, edge_differs_from_first: share(rs.map((r) => r.edge !== edgeSlot)), last_nearest_is_own_edge: loss.length ? share(loss.map((r) => r.near === r.edge)) : NaN, alive_1_8: share(rs.map((r) => r.e18 !== null)), concept: name, defense: spec.id, loss: share(rs.map((r) => r.gain <= 0)), mean: +mean(rs.map((r) => r.gain)).toFixed(2), cross_q: [0.25, 0.5, 0.75].map((x) => q(rs.map((r) => r.cross), x)), never_crossed: share(rs.map((r) => !Number.isFinite(r.cross))),
        edge_slot: edgeSlot, edge_snap: rs[0].snap ? pt(rs.filter((r) => r.snap).map((r) => r.snap)) : null, edge_at_1_8: a.length ? pt(a.map((r) => r.e18)) : null, edge_touching_blocker: share(a.map((r) => r.touching)), edge_to_carrier: q(a.map((r) => d2(r.e18, r.c18))), puller_at_1_8: a.length ? pt(a.map((r) => r.p18)) : null, carrier_at_1_8: a.length ? pt(a.map((r) => r.c18)) : null,
        last_nearest_when_lost: Object.fromEntries(Object.entries(nearBy).sort((x, y) => y[1] - x[1]).map(([s, n]) => [s, +(n / loss.length).toFixed(2)])), last_nearest_is_edge: loss.length ? +((nearBy[edgeSlot] ?? 0) / loss.length).toFixed(2) : NaN };
      out.cells.push(row);
      console.log(`| ${name} | ${spec.id} | ${pct(row.loss)} | ${row.mean} | ${row.cross_q.join(" / ")} | ${edgeSlot} ${row.edge_snap ? P(row.edge_snap) : ""} | ${row.edge_at_1_8 ? P(row.edge_at_1_8) : ""} | ${pct(row.edge_touching_blocker)} | ${row.edge_to_carrier} | ${row.puller_at_1_8 ? P(row.puller_at_1_8) : ""}, ${row.carrier_at_1_8 ? P(row.carrier_at_1_8) : ""} | ${Object.entries(row.last_nearest_when_lost).slice(0, 3).map(([s, v]) => `${s} ${pct(v as number)}`).join(", ")} |`); } }
  const m = (f: (c: any) => number) => mean(out.cells.map(f)); out.summary = { mean_loss: m((c) => c.loss), mean_gain: m((c) => c.mean) };
  console.log(`\n${out.cells.length}칸의 0야드 이하의 평균 ${pct(out.summary.mean_loss)}, 평균 야드 ${out.summary.mean_gain.toFixed(2)}`);
  console.log("\nN24 D0a (시드마다의 끝), N25 E0: | 런 | 수비 | 첫 시드의 끝 | 첫 시드와 다른 끝인 시드 | 마지막에 가장 가까운 것이 첫 시드의 끝 | 시드마다의 끝 | 1.8초까지 이어진 런 | N25의 끝 (첫 시드) | N25의 끝이 같은 시드 |\n|---|---|---|---|---|---|---|---|---|");
  for (const c of out.cells) console.log(`| ${c.concept} | ${c.defense} | ${c.edge_slot} | ${pct(c.edge_differs_from_first)} | ${pct(c.last_nearest_is_edge)} | ${pct(c.last_nearest_is_own_edge)} | ${pct(c.alive_1_8)} | ${c.edge_n25} | ${pct(c.same_edge_n25)} |`);
}
if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
