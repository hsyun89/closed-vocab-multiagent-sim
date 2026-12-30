// N50의 진단 M3: 의도 시험 R10 (Inside Zone 대 Cover 1)의 통과가 그림 한 장의 우연인가.
// 돌리기: node src/r10_drawings.ts --shard=0/4 --out=파일   (엔진 둘 × (그린 그대로 × 시드 묶음 8 + 다시 그린 그림 40장) × 시드 1,000)
// 읽기:   node src/r10_drawings.ts --merge=파일,파일,…
//   그림: 시험 X4와 같은 것 (redrawn, ±0.1야드, 칸 번호 i=0, j=2). 그림마다 시드는 겹치지 않는다. 그린 그대로의 첫 묶음 7919는 intent.ts의 R10과 같은 시드.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadLimits } from "./sim.ts";
import { ruleEngine } from "./engine.ts";
import { loadPlay } from "./validate.ts";
import { rng } from "./protection.ts";
import { redrawn } from "./redraw.ts";

const file = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url));
const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const G = 40, K = 1000, BASES = [7919, 100000, 200000, 300000, 400000, 500000, 600000, 700000];
interface Job { engine: "now" | "A"; kind: "drawn" | "redrawn"; i: number; gains: number[] }
if (!arg("merge")) {
  const CTX = { setup: { ballX: 160 / 6, losY: 30 }, limits: loadLimits(file("params/l0_kinematics.json")) };
  const iz = loadPlay(file("examples/inside_zone.json")), c1 = loadPlay(file("examples/defense_man_free.json"));
  const engines = { now: ruleEngine(), A: ruleEngine({ snapSpread: { x: 0.133, y: 0.133 } }) };
  const jobs = (["now", "A"] as const).flatMap((engine) => [...BASES.map((_, i) => ({ engine, kind: "drawn" as const, i })), ...Array.from({ length: G }, (_, i) => ({ engine, kind: "redrawn" as const, i }))]);
  const [s, n] = (arg("shard") ?? "0/1").split("/").map(Number), t0 = Date.now();
  const out: Job[] = jobs.filter((_, k) => k % n === s).map((j) => {
    let o = iz, d = c1, base = BASES[j.i];
    if (j.kind === "redrawn") { const r = rng(((3 * 1000003 + j.i) * 2654435761 + 31) >>> 0); o = redrawn(iz, 0.1, r); d = redrawn(c1, 0.1, r, undefined, iz); base = 7919 + 1_000_000 + j.i * K; }
    return { ...j, gains: Array.from({ length: K }, (_, k) => engines[j.engine].runPlay(o, d, CTX, base + k).gain) };
  });
  writeFileSync(arg("out")!, JSON.stringify(out) + "\n"); console.log(`${out.length} jobs, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
} else {
  const all = arg("merge")!.split(",").flatMap((f) => JSON.parse(readFileSync(f, "utf8")) as Job[]);
  const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length, v = (a: number[]) => { const m = avg(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1); }, sd = (a: number[]) => Math.sqrt(v(a)), f = (x: number, d = 3) => x.toFixed(d), pc = (x: number) => (100 * x).toFixed(1) + "%", sh = (a: number[], p: (x: number) => boolean) => a.filter(p).length / a.length;
  const q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y), h = p * (b.length - 1), i = Math.floor(h); return b[i] + (h - i) * ((b[i + 1] ?? b[i]) - b[i]); };
  const ncdf = (z: number) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - p : p; };
  const get = (e: string, k: string) => { const r = all.filter((j) => j.engine === e && j.kind === k).sort((a, b) => a.i - b.i); if (r.length !== (k === "drawn" ? 8 : G)) throw new Error("빠진 것이 있음"); return r; };
  const pass = (g: number[]) => avg(g) >= 3 && avg(g) <= 6 && sh(g, (x) => x >= 10) <= 0.15;
  const M: Record<string, number[]> = {}, D: Record<string, number[]> = {};
  for (const e of ["now", "A"]) {
    const dr = get(e, "drawn"), re = get(e, "redrawn"), m = (M[e] = re.map((j) => avg(j.gains))), b = (D[e] = dr.map((j) => avg(j.gains))), first = dr[0].gains, pool = dr.flatMap((j) => j.gains);
    const noise = avg(re.map((j) => v(j.gains) / K)), s2 = v(m) - noise, S = Math.sign(s2) * Math.sqrt(Math.abs(s2)), mm = avg(m), pm = avg(pool);
    const jk = m.map((_, g) => { const a = re.filter((_, i) => i !== g); return v(a.map((j) => avg(j.gains))) - avg(a.map((j) => v(j.gains) / K)); }), jm = avg(jk), seS2 = Math.sqrt(((G - 1) / G) * jk.reduce((a, x) => a + (x - jm) ** 2, 0));
    console.log(`\n== ${e}`);
    console.log(`as drawn, seeds 7919+0..999: mean ${f(avg(first), 4)}, SD ${f(sd(first))}, SE ${f(sd(first) / Math.sqrt(K))}, 10+ ${pc(sh(first, (x) => x >= 10))}, <=0 ${pc(sh(first, (x) => x <= 0))}, R10 ${pass(first) ? "PASS" : "FAIL"}`);
    console.log(`as drawn, 8 bases: ${b.map((x) => f(x, 2)).join(" ")} | pooled ${f(pm)} SE ${f(sd(pool) / Math.sqrt(pool.length))}, SD of the 8 ${f(sd(b))}, 10+ ${pc(sh(pool, (x) => x >= 10))} (${dr.map((j) => pc(sh(j.gains, (x) => x >= 10))).join(" ")}), <=0 ${pc(sh(pool, (x) => x <= 0))}, R10 passes ${dr.filter((j) => pass(j.gains)).length}/8`);
    console.log(`redrawn 40 x 1000: mean of means ${f(mm)} SE ${f(sd(m) / Math.sqrt(G))}, raw SD ${f(sd(m))}, seed noise SD ${f(Math.sqrt(noise))}, corrected SD ${f(S)} (S2 ${f(s2, 4)}, jackknife SE ${f(seS2, 4)})`);
    console.log(`  min ${f(Math.min(...m), 2)} q10 ${f(q(m, 0.1), 2)} median ${f(q(m, 0.5), 2)} q90 ${f(q(m, 0.9), 2)} max ${f(Math.max(...m), 2)}; below 3.0: ${m.filter((x) => x < 3).length}/40 (normal, noise removed: ${pc(ncdf((3 - mm) / Math.max(S, 1e-9)))}); 10+ ${pc(avg(re.map((j) => sh(j.gains, (x) => x >= 10))))}, max of a drawing ${pc(Math.max(...re.map((j) => sh(j.gains, (x) => x >= 10))))}; <=0 ${pc(avg(re.map((j) => sh(j.gains, (x) => x <= 0))))}; R10 passes ${re.filter((j) => pass(j.gains)).length}/40`);
    console.log(`  percentile of as drawn among drawings: 1000 seeds ${m.filter((x) => x < avg(first)).length}/40 below, pooled 8000 ${m.filter((x) => x < pm).length}/40 below; z (pooled, corrected SD) ${f((pm - mm) / S, 2)}`);
  }
  const d = M.A.map((x, g) => x - M.now[g]), dd = D.A.map((x, g) => x - D.now[g]);
  console.log(`\nA - now, same drawing: mean ${f(avg(d))} SE ${f(sd(d) / Math.sqrt(G))}, SD ${f(sd(d))}, lower under A ${d.filter((x) => x < 0).length}/40`);
  console.log(`A - now, as drawn, same seed base: ${dd.map((x) => f(x, 2)).join(" ")} mean ${f(avg(dd))} SE ${f(sd(dd) / Math.sqrt(8))}`);
  const se = (e: string) => Math.sqrt(v(M[e]) / G), pa = avg(D.A), pas = Math.sqrt(v(get("A", "drawn").flatMap((j) => j.gains)) / 8000);
  console.log(`as drawn under A (pooled) - mean of redrawn now: ${f(pa - avg(M.now))} SE ${f(Math.hypot(pas, se("now")))}`);
}
