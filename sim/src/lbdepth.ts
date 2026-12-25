// 라인배커가 버티는 깊이 (연구 그래프의 N38). data/derived/run_samples.json이 있어야 한다. 맞추는 절반만 본다.
//   M1: 라인 뒤에 선 라인배커(스냅 깊이 2.2~7야드, 라인의 끝이 아님)를 실제와, 추격 규칙만으로 움직인 것(볼캐리어는 실제로 간 길, 블로커 없음)에서 견준다. 실제에서 블로커와 처음 붙기 전까지.
//       값도 여기서 잰다: 후보 D의 h, Q의 분위 열한 개, R의 r과 T
//   --first: 22명을 모두 돌린 L0에서 첫 접촉이 라인 뒤인 런의 비율과, 그 접촉을 한 수비수의 종류 (볼캐리어에게 가장 가까운 수비수. N36의 결과 3과 같은 정의이고, 런의 묶음과 시드는 aim_check.ts의 L0와 같아 숫자가 조금 다르다)
// 사용법: node src/lbdepth.ts [--lb-hold=2.4 등 run.ts의 ruleOverrides의 인자]   /   node src/lbdepth.ts --first [--seeds=2] [인자]
import { loadRunPlays, simDefenders, wideZoneFlow } from "./run_lab.ts";
import { DEFAULT_RUN_RULE, EDGE_SNAP_DEPTH, lineEdges, ruleOverrides, simulateRun, type DefClass } from "./run.ts";
import { inputOf, VARIANTS } from "./gap.ts";
import { quantile } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { DEEP, touches } from "./handover.ts";
import type { Vec } from "./types.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), pct = (x: number) => (100 * x).toFixed(1), m = (a: number[]) => quantile(a, 0.5).toFixed(2);
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
const all = loadRunPlays("game"), fit = all.filter((p) => !p.heldOut), over = ruleOverrides(), rule = { ...DEFAULT_RUN_RULE, ...over };
if (process.argv.includes("--first")) {
  const wide = wideZoneFlow(fit), l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, zero = () => ({ n: 0, behind: 0, cls: { front: 0, lb: 0, back: 0 } as Record<DefClass, number>, gain: 0, loss: 0 }), real = zero(), sim = zero();
  const put = (w: ReturnType<typeof zero>, car: Vec[], ds: Vec[][], cls: DefClass[], stop: number, met: boolean, gain: number) => { w.n++; w.gain += gain; if (gain <= 0) w.loss++; const c = at(car, stop); if (!met || c.y > 0) return; w.behind++; w.cls[cls[ds.reduce((b, d, q) => (dist(at(d, stop), c) < dist(at(ds[b], stop), c) ? q : b), 0)]]++; };
  fit.forEach((pl, i) => { if (!inputOf(pl, l3, wide)) return; const inp = inputOf(pl, VARIANTS[0], wide)!, cls = pl.def.map((d) => d.cls);
    put(real, pl.car, pl.def.map((d) => d.p), cls, pl.stop, pl.s.contact !== null, pl.s.gain);
    for (let s = 1; s <= +(arg("seeds") ?? 2); s++) { const r = simulateRun(inp, rule, 12, rng(s * 100003 + i)); put(sim, r.carrier, r.defenders, cls, r.contactTime === undefined ? 0 : Math.floor(r.contactTime / 0.1), r.contactTime !== undefined, r.gain); } });
  console.log(JSON.stringify(over)); for (const [name, w] of [["실제", real], ["엔진", sim]] as const) console.log(`${name} ${w.n}런: ${(w.gain / w.n).toFixed(2)}야드, 0야드 이하 ${pct(w.loss / w.n)}%, 라인 뒤의 첫 접촉 ${pct(w.behind / w.n)}% (수비 라인 ${pct(w.cls.front / w.n)}, 라인배커 ${pct(w.cls.lb / w.n)}, 세컨더리 ${pct(w.cls.back / w.n)})`);
} else {
  const T = [10, 15, 20, 25], g = Object.fromEntries(T.map((k) => [k, [[], [], [], [], [], []] as number[][]])), d18: number[] = [], paths: number[][] = []; let n = 0, real = 0, sim = 0;
  fit.forEach((pl) => { const P = simDefenders(pl, { ...rule, contact: 0 }), rb = pl.off.map((o) => o.p), e = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0]));
    pl.def.forEach((d, q) => { if (d.cls !== "lb" || d.p[0].y <= EDGE_SNAP_DEPTH || d.p[0].y > DEEP || q === e.left || q === e.right) return;
      const ts = touches(rb, d.p, pl.stop, DEFAULT_RUN_RULE.contact), stop = ts.length ? ts[0].from - 1 : pl.stop, behind = (k: number) => at(pl.car, k).y <= 0; n++;
      const reach = (p: Vec[]) => { for (let k = pl.s.handoff + 1; k <= stop && behind(k); k++) if (dist(at(p, k), at(pl.car, k)) <= DEFAULT_RUN_RULE.tackleRadius) return 1; return 0; }; real += reach(d.p); sim += reach(P[q]);
      const gaps: number[] = []; for (let k = 0; k <= stop && behind(k); k++) gaps.push(dist(at(d.p, k), at(pl.car, k))); paths.push(gaps); if (gaps.length > 18) d18.push(gaps[18]);
      for (const k of T) if (k <= stop) { const c = at(pl.car, k), r = at(d.p, k), x = P[q][k]; [dist(r, c), dist(x, c), r.y, x.y, Math.abs(r.x - c.x), Math.abs(x.x - c.x)].forEach((v, i) => g[k][i].push(v)); } }); });
  console.log(`${JSON.stringify(over)}: 라인배커 ${n}명. 볼캐리어가 라인 뒤에 있는 동안 ${DEFAULT_RUN_RULE.tackleRadius}야드 안에 든 비율: 실제 ${pct(real / n)}%, 규칙 ${pct(sim / n)}%`);
  console.log("| 시각 | 수 | 거리의 중앙값, 실제 → 규칙 | 깊이 | 좌우의 차 |\n|---|---|---|---|---|"); for (const k of T) { const a = g[k]; console.log(`| ${k / 10}초 | ${a[0].length} | ${m(a[0])} → ${m(a[1])} | ${m(a[2])} → ${m(a[3])} | ${m(a[4])} → ${m(a[5])} |`); }
  const r = quantile(d18, 0.5), first = paths.map((p) => p.findIndex((x) => x < r)).filter((k) => k >= 0);
  console.log(`값: D의 h ${m(g[20][2])}. Q의 분위 ${Array.from({ length: 11 }, (_, i) => quantile(g[20][2], i / 10).toFixed(2)).join(",")}. R의 r ${r.toFixed(2)} (${d18.length}명), T ${(quantile(first, 0.5) / 10).toFixed(1)}초 (${first.length}명, 25~75% ${quantile(first, 0.25) / 10}~${quantile(first, 0.75) / 10})`);
}
