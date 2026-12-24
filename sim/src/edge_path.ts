// 끝의 수비수의 움직임이 실제에서 어디서 멀어지는가 (연구 그래프의 N27). 맞추는 절반만. data/derived/run_samples.json이 있어야 한다.
// 수비수만 엔진으로 움직이고 나머지는 실제 궤적 (run_lab.ts의 simDefenders). 지금의 규칙(N28까지의 기본값. DEFAULT_RUN_RULE + NO_EDGE)과 명령줄로 준 규칙(run.ts의 ruleOverrides)을 견준다.
//   G0: front의 부품의 지표(반올림 전)와, 경기 단위 부트스트랩(1,000번, 시드 고정)으로 낸 (주어진 규칙 − 지금의 규칙)의 짝지은 표준오차. front 전체와 lineEdges의 끝만
//   G1: lineEdges의 끝(front)마다 0.5초 칸의 실제와의 거리, 속도(실제, 엔진), 깊이의 차(엔진 − 실제), 볼캐리어까지의 거리의 차(엔진 − 실제)
//   G2: 막히지 않은 끝(1.3초까지 어느 공격수와도 1.2야드 안에 들지 않음)이 1.7초부터 접촉이나 2.3초까지, 볼캐리어가 라인 뒤에 있는 동안 낸 속도 / 최고 속도의 중앙값 q
// 사용법: node src/edge_path.ts [run.ts의 규칙 인자, 예: --edge-standoff=3.83 --edge-one --edge-go=1.7] [--out=파일]
import { writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { DEFAULT_RUN_RULE, NO_EDGE, lineEdges, ruleOverrides } from "./run.ts";
import { errPaths, loadRunPlays, simDefenders } from "./run_lab.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const d2 = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), at = <T>(p: T[], k: number) => p[Math.min(k, p.length - 1)];
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1), med = (a: number[]) => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const base = { ...DEFAULT_RUN_RULE, ...NO_EDGE }, over = ruleOverrides(), cand = { ...base, ...over };
const fit = loadRunPlays("game").filter((p) => !p.heldOut);
const BINS = ["0~0.5", "0.5~1.0", "1.0~1.5", "1.5~2.0", "2.0~"], bin = (k: number) => Math.min(4, Math.floor(k / 5));
type G = { all0: number[]; all1: number[]; edge0: number[]; edge1: number[] };
const games = new Map<number, G>(), acc = BINS.map(() => ({ n: 0, err0: 0, err1: 0, vReal: 0, v0: 0, v1: 0, depth0: 0, depth1: 0, car0: 0, car1: 0 })), q: number[] = [], q1: number[] = [];
for (const pl of fit) {
  const P0 = simDefenders(pl, base), P1 = simDefenders(pl, cand), le = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])), edges = new Set([le.left, le.right].filter((j) => j >= 0));
  const g = games.get(pl.s.g) ?? { all0: [], all1: [], edge0: [], edge1: [] }; games.set(pl.s.g, g);
  pl.def.forEach((d, i) => {
    if (d.cls === "front") { const e0 = errPaths(P0[i], d.p), e1 = errPaths(P1[i], d.p); g.all0.push(e0); g.all1.push(e1); if (edges.has(i)) { g.edge0.push(e0); g.edge1.push(e1); }
      if (edges.has(i)) for (let k = 1; k < P0[i].length; k++) { const a = acc[bin(k)], r = at(d.p, k), c = at(pl.car, k);
        a.n++; a.err0 += d2(P0[i][k], r); a.err1 += d2(P1[i][k], r); a.vReal += d2(r, at(d.p, k - 1)) / 0.1; a.v0 += d2(P0[i][k], P0[i][k - 1]) / 0.1; a.v1 += d2(P1[i][k], P1[i][k - 1]) / 0.1;
        a.depth0 += P0[i][k].y - r.y; a.depth1 += P1[i][k].y - r.y; a.car0 += d2(P0[i][k], c) - d2(r, c); a.car1 += d2(P1[i][k], c) - d2(r, c); } }
    if (!edges.has(i)) return;
    let free = true; for (let k = 0; k <= 13; k++) if (pl.off.some((o) => d2(at(o.p, k), at(d.p, k)) < 1.2)) free = false;
    if (!free) return;
    for (let k = 17; k <= Math.min(pl.stop, 23); k++) { if (at(pl.car, k).y >= 0) break; q.push(d2(at(d.p, k), at(d.p, k - 1)) / 0.1 / d.lim.vMax); if (k < P1[i].length) q1.push(d2(P1[i][k], P1[i][k - 1]) / 0.1 / d.lim.vMax); }
  });
}
const G = [...games.values()], flat = (f: (g: G) => number[], gs = G) => gs.flatMap(f);
const diff = (a: (g: G) => number[], b: (g: G) => number[], gs = G) => mean(flat(b, gs)) - mean(flat(a, gs));
let z = 20261221; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const boot = (a: (g: G) => number[], b: (g: G) => number[]) => { const xs: number[] = []; for (let i = 0; i < 1000; i++) { const gs = G.map(() => G[Math.floor(rnd() * G.length)]); xs.push(diff(a, b, gs)); } const m = mean(xs); return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1)); };
const out: any = { rule_overrides: over, games: G.length, plays: fit.length,
  g0: { front_base: +mean(flat((g) => g.all0)).toFixed(5), front_rule: +mean(flat((g) => g.all1)).toFixed(5), front_diff: +diff((g) => g.all0, (g) => g.all1).toFixed(5), front_diff_se: +boot((g) => g.all0, (g) => g.all1).toFixed(5),
    edge_n: flat((g) => g.edge0).length, edge_base: +mean(flat((g) => g.edge0)).toFixed(5), edge_rule: +mean(flat((g) => g.edge1)).toFixed(5), edge_diff: +diff((g) => g.edge0, (g) => g.edge1).toFixed(5), edge_diff_se: +boot((g) => g.edge0, (g) => g.edge1).toFixed(5) },
  g1: acc.map((a, i) => ({ bin: BINS[i], n: a.n, err_base: +(a.err0 / a.n).toFixed(3), err_rule: +(a.err1 / a.n).toFixed(3), v_real: +(a.vReal / a.n).toFixed(2), v_base: +(a.v0 / a.n).toFixed(2), v_rule: +(a.v1 / a.n).toFixed(2), depth_base: +(a.depth0 / a.n).toFixed(2), depth_rule: +(a.depth1 / a.n).toFixed(2), to_carrier_base: +(a.car0 / a.n).toFixed(2), to_carrier_rule: +(a.car1 / a.n).toFixed(2) })),
  g2: { samples: q.length, q: +med(q).toFixed(3), q_quartiles: [0.25, 0.75].map((f) => { const s = [...q].sort((x, y) => x - y); return +s[Math.floor(f * (s.length - 1))].toFixed(3); }), rule_q: +med(q1).toFixed(3) } };
const o = out.g0;
console.log(`맞추는 절반 ${fit.length}런, ${G.length}경기. 규칙: ${JSON.stringify(over)}`);
console.log(`G0 front: 지금 ${o.front_base}, 이 규칙 ${o.front_rule}, 차 ${o.front_diff} ± ${o.front_diff_se} (경기 단위 부트스트랩). 끝(${o.edge_n}명): 지금 ${o.edge_base}, 이 규칙 ${o.edge_rule}, 차 ${o.edge_diff} ± ${o.edge_diff_se}`);
console.log("G1 끝(front)의 0.5초 칸: | 칸 | 표본 | 실제와의 거리 지금 / 이 규칙 | 속도 실제 / 지금 / 이 규칙 | 깊이의 차 지금 / 이 규칙 | 볼캐리어까지의 차 지금 / 이 규칙 |\n|---|---|---|---|---|---|");
for (const r of out.g1) console.log(`| ${r.bin} | ${r.n} | ${r.err_base} / ${r.err_rule} | ${r.v_real} / ${r.v_base} / ${r.v_rule} | ${r.depth_base} / ${r.depth_rule} | ${r.to_carrier_base} / ${r.to_carrier_rule} |`);
console.log(`G2 막히지 않은 끝의 1.7초부터의 속도 / 최고 속도 (${out.g2.samples}개): 실제 중앙값 q = ${out.g2.q} (25 / 75%: ${out.g2.q_quartiles.join(" / ")}), 이 규칙 ${out.g2.rule_q}`);
const file = arg("out"); if (file) writeFileSync(file, JSON.stringify(out, null, 2));
