// 곁의 블로커가 수비수를 넘겨받는 일은 얼마나 잦은가 (연구 그래프의 N37). data/derived/run_samples.json이 있어야 한다.
// 붙음: 블로커와 수비수의 짝마다, contact(0.9) 안에서 시작해 1.5배 밖에서 끝난다. 붙듦: 붙음이 HOLD(0.5초) 이상 이어진 것. 스냅부터 첫 접촉까지, 수비수는 front와 lb, 스냅 때 깊이 7야드 안.
//   자 ① 바뀜: 붙든 블로커가 있던 수비수 가운데, 처음 붙든 블로커가 떨어진 뒤에도 다른 블로커가 0.5초 이상 붙든 것 (배정의 짐작을 쓰지 않는다)
//   자 ② 못 닿음: 맡은 블로커가 있었지만 아무도 붙지 못한 수비수. 그 가운데 다른 블로커가 붙든 것(붙들림)을 옮겨 옴(그 전에 다른 수비수와 붙었음), 방향을 바꿈(첫 0.5초의 이동이 자기 몫 쪽), 처음부터로 가른다
// 사용법: node src/handover.ts [--engine] [--guess=s0|near|s1] [--seeds=2] [--contact=… --brush-slow=… --seven=…] [--out=파일]
//   --engine이 없으면 실제의 궤적. 있으면 같은 런에 엔진을 돌린 궤적 (규칙은 run.ts의 ruleOverrides의 인자). --guess: 누가 누구를 맡았는지의 짐작. 엔진의 진짜 배정은 s0이고 near와 s1은 일부러 틀리게 읽는 것
//   --reach=1.1, --hold=8: 붙는 거리(야드)와 붙듦의 길이(0.1초)를 바꿔 본다 (진단용, D1)
//   --who: 처음 붙든 블로커가 짐작이 맡긴 블로커인가 (D2). --ceiling [--seeds=4] [--longest]: 실제 궤적에서 읽은 배정(revealed)을 엔진에 주고 L0를 잰다 (D3). aim_check.ts --fit-half의 "표시와 수비가 있는 런"과 같은 런, 같은 시드
// 견주기: node src/handover.ts --compare=가.json,나.json   경기 단위 부트스트랩 1,000번으로 비율의 차 (가 − 나)의 구간
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { assignRunBlocks, assignSchemeBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, simulateRun } from "./run.ts";
import { rng } from "./protection.ts";
import { dist, loadRunPlays, wideZoneFlow } from "./run_lab.ts";
import { conceptOf, inputOf, VARIANTS } from "./gap.ts";

const num = (name: string, or: number) => +(process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? or);
export const HOLD = num("hold", 5), DEEP = 7; // 0.1초 눈금의 수, 야드
export interface Touch { i: number; from: number; to: number } // 블로커 i와 붙은 눈금 from부터 to까지 (둘 다 붙어 있음)
/** 수비수 한 명과 블로커마다의 붙음. */
export function touches(blockers: Vec[][], d: Vec[], stop: number, contact: number): Touch[] {
  const at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)], out: Touch[] = [];
  blockers.forEach((b, i) => { let cur: Touch | undefined;
    for (let k = 0; k <= stop; k++) { if (dist(at(b, k), at(d, k)) < (cur ? 1.5 : 1) * contact) { if (cur) cur.to = k; else out.push((cur = { i, from: k, to: k })); } else cur = undefined; } });
  return out.sort((a, b) => a.from - b.from);
}
export const KEYS = ["수비수", "붙들린 적", "바뀜", "맡은 블로커 있음", "못 닿음", "붙들림", "옮겨 옴", "방향을 바꿈", "처음부터", "시간"] as const;
export type Count = Record<(typeof KEYS)[number], number>;
export const zero = (): Count => Object.fromEntries(KEYS.map((k) => [k, 0])) as Count;
/** 런 하나를 센다. target: 블로커마다 스냅 때 맡은 수비수 (-1은 없음). skip이 참인 수비수는 세지 않는다. */
export function count(blockers: Vec[][], defenders: Vec[][], target: number[], stop: number, contact: number, skip: (q: number) => boolean, out: Count = zero()): Count {
  const all = defenders.map((d) => touches(blockers, d, stop, contact)), held = (t: Touch) => t.to - t.from >= HOLD, at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
  defenders.forEach((d, q) => { if (skip(q)) return;
    out["수비수"]++; out["시간"] += stop / 10;
    const ts = all[q], hs = ts.filter(held);
    if (hs.length) { out["붙들린 적"]++; const f = hs[0]; if (f.to < stop && hs.some((h) => h.i !== f.i && h.to - Math.max(h.from, f.to) >= HOLD)) out["바뀜"]++; }
    const mine = target.flatMap((t, i) => (t === q ? [i] : [])); if (!mine.length) return;
    out["맡은 블로커 있음"]++; if (ts.some((t) => mine.includes(t.i))) return;
    out["못 닿음"]++; const h = hs[0]; if (!h) return;
    out["붙들림"]++;
    if (all.some((o, p) => p !== q && o.some((t) => t.i === h.i && t.from < h.from))) { out["옮겨 옴"]++; return; }
    const p = target[h.i], b = blockers[h.i], k = Math.min(HOLD, stop), mv = { x: at(b, k).x - b[0].x, y: at(b, k).y - b[0].y }, cos = (j: number) => { const e = defenders[j][0], x = e.x - b[0].x, y = e.y - b[0].y; return (mv.x * x + mv.y * y) / (Math.hypot(x, y) || 1e-9); };
    out[p >= 0 && cos(p) > cos(q) ? "방향을 바꿈" : "처음부터"]++;
  });
  return out;
}
/** 실제 궤적에서 읽은 배정 (N37의 D3): 블로커마다 처음 붙든 수비수, 없으면 가장 오래 붙은 수비수, 그것도 없으면 다른 블로커의 몫이 아닌 한 짐작 guess. longest면 처음 대신 가장 오래 붙은 수비수. 스냅 뒤의 일을 보므로 엔진으로 쓸 수 없다. */
export function revealed(blockers: Vec[][], defenders: Vec[][], guess: number[], stop: number, contact: number, longest = false): number[] {
  const all = defenders.flatMap((d, q) => touches(blockers, d, stop, contact).map((t) => ({ ...t, q })));
  const out = blockers.map((_, i) => { const ts = all.filter((t) => t.i === i), h = (longest ? [] : ts.filter((t) => t.to - t.from >= HOLD)).sort((a, b) => a.from - b.from)[0] ?? ts.sort((a, b) => b.to - b.from - (a.to - a.from))[0]; return h ? h.q : -1; });
  const taken = new Set(out); return out.map((q, i) => (q >= 0 || guess[i] < 0 || taken.has(guess[i]) ? q : guess[i]));
}
const RATES: [string, (c: Count) => number][] = [["바뀜 ÷ 붙들린 적", (c) => c["바뀜"] / c["붙들린 적"]], ["못 닿음 ÷ 맡은 블로커 있음", (c) => c["못 닿음"] / c["맡은 블로커 있음"]], ["붙들림 ÷ 못 닿음", (c) => c["붙들림"] / c["못 닿음"]],
  ["옮겨 옴 ÷ 못 닿음", (c) => c["옮겨 옴"] / c["못 닿음"]], ["방향을 바꿈 ÷ 못 닿음", (c) => c["방향을 바꿈"] / c["못 닿음"]], ["처음부터 ÷ 못 닿음", (c) => c["처음부터"] / c["못 닿음"]]];
const sum = (cs: Count[]) => { const o = zero(); for (const c of cs) for (const k of KEYS) o[k] += c[k]; return o; };

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/handover.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), pct = (x: number) => (100 * x).toFixed(1);
  const boot = (n: number, f: (pick: number[]) => number) => { let z = 20261224; const rnd = () => ((z = (Math.imul(z, 1664525) + 1013904223) >>> 0) / 2 ** 32), v = Array.from({ length: 1000 }, () => f(Array.from({ length: n }, () => Math.floor(rnd() * n)))).sort((a, b) => a - b); return [v[25], v[974]]; };
  if (arg("compare")) {
    const [a, b] = arg("compare")!.split(",").map((f) => JSON.parse(readFileSync(f, "utf8")).games as Record<string, Count>), ids = Object.keys(a).filter((g) => b[g]), A = ids.map((g) => a[g]), B = ids.map((g) => b[g]);
    for (const [name, f] of RATES) { const [lo, hi] = boot(ids.length, (ix) => f(sum(ix.map((i) => A[i]))) - f(sum(ix.map((i) => B[i])))), x = f(sum(A)), y = f(sum(B)); console.log(`${name}: ${pct(x)} − ${pct(y)} = ${pct(x - y)}%p (95% ${pct(lo)}~${pct(hi)})`); }
  } else {
    const all = loadRunPlays("game"), fit = all.filter((p) => !p.heldOut), wide = wideZoneFlow(fit), ENG = process.argv.includes("--engine"), guess = arg("guess") ?? "s0", rule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() }, C = num("reach", DEFAULT_RUN_RULE.contact), games = new Map<number, Count>();
    if (!["s0", "near", "s1"].includes(guess)) throw new Error(`--guess는 s0, near, s1 가운데 하나: ${guess}`);
    const l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, WHO = process.argv.includes("--who"), CEIL = process.argv.includes("--ceiling"), who = new Map<string, Record<string, number>>(), top: Record<string, { gain: number; loss: number; n: number }> = {}; const left = [0, 0]; let same = 0, given = 0, realGain = 0, realLoss = 0, runs = 0;
    fit.forEach((pl, i) => { const inp = inputOf(pl, VARIANTS[0], wide); if (!inp || (CEIL && !inputOf(pl, l3, wide))) return;
      const bs = inp.blockers.map((b) => ({ pos: b.pos, role: b.role ?? { scheme: "man" as const, dir: 1 } })), ds = inp.defenders.map((d) => ({ pos: d.pos, cls: d.cls }));
      const target = guess === "near" ? assignRunBlocks(bs.map((b) => b.pos), ds.map((d) => d.pos)) : assignSchemeBlocks(bs, ds, { ...DEFAULT_SCHEME_RULE, shared: guess === "s1" }).map((s) => (s.target >= 0 ? s.target : guess === "s1" ? s.reserved ?? -1 : -1));
      if (CEIL) { const rv = revealed(pl.off.map((o) => o.p), pl.def.map((d) => d.p), target, pl.stop, C, process.argv.includes("--longest")); runs++; const open = (t: number[]) => ds.filter((d, q) => d.cls !== "back" && d.pos.y <= DEEP && !t.includes(q)).length; left[0] += open(target); left[1] += open(rv); realGain += pl.s.gain; realLoss += pl.s.gain <= 0 ? 1 : 0; rv.forEach((q, b) => { if (q >= 0) { given++; if (q === target[b]) same++; } });
        for (const [name, planTargets] of [["규칙의 배정", undefined], ["드러난 배정", rv]] as const) { const t = (top[name] ??= { gain: 0, loss: 0, n: 0 }); for (let s = 1; s <= +(arg("seeds") ?? 4); s++) { const r = simulateRun({ ...inp, planTargets: planTargets as number[] | undefined }, rule, 12, rng(s * 100003 + i)); t.gain += r.gain; t.loss += r.gain <= 0 ? 1 : 0; t.n++; } }
        return; }
      if (WHO) { const trs = ENG ? [1, 2].map((s) => { const r = simulateRun(inp, rule, 12, rng(s * 100003 + i)); return { b: r.blockers, d: r.defenders, stop: r.contactTime !== undefined ? Math.floor(r.contactTime / 0.1) : r.carrier.length - 1 }; }) : [{ b: pl.off.map((o) => o.p), d: pl.def.map((d) => d.p), stop: pl.stop }];
        const line = pl.off.map((o, k) => ({ x: o.p[0].x, k })).filter((o) => pl.off[o.k].ol).sort((a, b) => a.x - b.x).map((o) => o.k), concept = conceptOf(pl, wide)!.concept.name;
        for (const tr of trs) tr.d.forEach((d, q) => { if (ds[q].cls === "back" || ds[q].pos.y > DEEP) return; const h = touches(tr.b, d, tr.stop, C).find((t) => t.to - t.from >= HOLD); if (!h) return;
          const mine = target.flatMap((t, k) => (t === q ? [k] : [])), a = line.indexOf(h.i), gap = Math.min(...mine.map((m) => (line.includes(m) && a >= 0 ? Math.abs(line.indexOf(m) - a) : 9)));
          const kind = mine.includes(h.i) ? "맞음" : !mine.length ? "짐작에 맡은 이 없음" : a < 0 ? "라인맨이 아닌 블로커가 붙듦" : gap === 1 ? "바로 옆 라인맨" : gap < 9 ? "두 자리 넘게 떨어진 라인맨" : "짐작은 라인맨이 아닌 블로커";
          for (const key of ["모두", ds[q].cls, `${concept} ${ds[q].cls}`]) { const w = who.get(key) ?? {}; who.set(key, w); w[kind] = (w[kind] ?? 0) + 1; } });
        return; }
      const g = games.get(pl.s.g) ?? zero(); games.set(pl.s.g, g); const skip = (q: number) => ds[q].cls === "back" || ds[q].pos.y > DEEP;
      if (!ENG) { count(pl.off.map((o) => o.p), pl.def.map((d) => d.p), target, pl.stop, C, skip, g); return; }
      for (let s = 1; s <= +(arg("seeds") ?? 2); s++) { const r = simulateRun(inp, rule, 12, rng(s * 100003 + i)); count(r.blockers, r.defenders, target, r.contactTime !== undefined ? Math.floor(r.contactTime / 0.1) : r.carrier.length - 1, C, skip, g); }
    });
    if (CEIL) { console.log(`${JSON.stringify(ruleOverrides())}: 런 ${runs}개, 실제 ${(realGain / runs).toFixed(2)}야드 ${pct(realLoss / runs)}%. 드러난 배정이 짐작과 같은 블로커 ${pct(same / given)}%. 스냅 때 아무도 맡지 않은 수비수(front, lb)는 런마다 ${(left[0] / runs).toFixed(2)} → ${(left[1] / runs).toFixed(2)}명`); for (const [k, t] of Object.entries(top)) console.log(`  ${k}: ${(t.gain / t.n).toFixed(2)}야드, 0야드 이하 ${pct(t.loss / t.n)}%`); process.exit(0); }
    if (WHO) { const kinds = ["맞음", "바로 옆 라인맨", "두 자리 넘게 떨어진 라인맨", "라인맨이 아닌 블로커가 붙듦", "짐작은 라인맨이 아닌 블로커", "짐작에 맡은 이 없음"]; console.log(`${ENG ? "엔진" : "실제"}, 짐작 ${guess}\n| | 붙들린 수비수 | ${kinds.join(" | ")} |\n|---|---|${kinds.map(() => "---").join("|")}|`);
      for (const [k, w] of [...who].sort((a, b) => a[0].localeCompare(b[0]))) { const n = Object.values(w).reduce((a, b) => a + b, 0); console.log(`| ${k} | ${n} | ${kinds.map((x) => `${pct((w[x] ?? 0) / n)}%`).join(" | ")} |`); } process.exit(0); }
    const list = [...games.values()], T = sum(list);
    console.log(`${ENG ? `엔진 ${JSON.stringify(ruleOverrides())}` : "실제"}, 배정의 짐작 ${guess}: ${list.length}경기, 수비수 ${T["수비수"]}명, 첫 접촉까지 평균 ${(T["시간"] / T["수비수"]).toFixed(2)}초`);
    for (const [name, f] of RATES) { const [lo, hi] = boot(list.length, (ix) => f(sum(ix.map((i) => list[i])))); console.log(`  ${name}: ${pct(f(T))}% (95% ${pct(lo)}~${pct(hi)})`); }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ argv: process.argv.slice(2), total: T, games: Object.fromEntries(games) }, null, 1) + "\n");
  }
}
