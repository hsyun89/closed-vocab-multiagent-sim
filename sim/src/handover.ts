// 곁의 블로커가 수비수를 넘겨받는 일은 얼마나 잦은가 (연구 그래프의 N37). data/derived/run_samples.json이 있어야 한다.
// 붙음: 블로커와 수비수의 짝마다, contact(0.9) 안에서 시작해 1.5배 밖에서 끝난다. 붙듦: 붙음이 HOLD(0.5초) 이상 이어진 것. 스냅부터 첫 접촉까지, 수비수는 front와 lb, 스냅 때 깊이 7야드 안.
//   자 ① 바뀜: 붙든 블로커가 있던 수비수 가운데, 처음 붙든 블로커가 떨어진 뒤에도 다른 블로커가 0.5초 이상 붙든 것 (배정의 짐작을 쓰지 않는다)
//   자 ② 못 닿음: 맡은 블로커가 있었지만 아무도 붙지 못한 수비수. 그 가운데 다른 블로커가 붙든 것(붙들림)을 옮겨 옴(그 전에 다른 수비수와 붙었음), 방향을 바꿈(첫 0.5초의 이동이 자기 몫 쪽), 처음부터로 가른다
// 사용법: node src/handover.ts [--engine] [--guess=s0|near|s1] [--seeds=2] [--contact=… --brush-slow=… --seven=…] [--out=파일]
//   --engine이 없으면 실제의 궤적. 있으면 같은 런에 엔진을 돌린 궤적 (규칙은 run.ts의 ruleOverrides의 인자). --guess: 누가 누구를 맡았는지의 짐작. 엔진의 진짜 배정은 s0이고 near와 s1은 일부러 틀리게 읽는 것
//   --reach=1.1, --hold=8: 붙는 거리(야드)와 붙듦의 길이(0.1초)를 바꿔 본다 (진단용, D1)
//   --loose: 첫 접촉까지 아무도 붙지 않은 수비수가 첫 접촉을 할 확률 (D5)
//   --same: 실제에서 아무도 붙지 않은 바로 그 수비수들이 엔진에서 라인 뒤의 첫 접촉을 하는 비율 (D6)
//   --chase [--all]: 실제에서 아무도 붙지 않은 수비수만 추격 규칙으로 움직여 (볼캐리어는 실제, 블로커 없음) 거리를 견준다 (D7)
//   --who: 처음 붙든 블로커가 짐작이 맡긴 블로커인가 (D2). --ceiling [--seeds=4] [--longest] [--roundtrip]: 실제 궤적에서 읽은 배정(revealed)과 시간에 따라 바뀌는 것(schedule)을 엔진에 주고 L0를 잰다 (D3, D4). aim_check.ts --fit-half의 "표시와 수비가 있는 런"과 같은 런, 같은 시드
// 견주기: node src/handover.ts --compare=가.json,나.json   경기 단위 부트스트랩 1,000번으로 비율의 차 (가 − 나)의 구간
import { readFileSync, writeFileSync } from "node:fs";
import type { Vec } from "./types.ts";
import { assignRunBlocks, assignSchemeBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, simulateRun } from "./run.ts";
import { rng } from "./protection.ts";
import { dist, loadRunPlays, simDefenders, wideZoneFlow } from "./run_lab.ts";
import { quantile } from "./realroutes.ts";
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
    const p = target[h.i], b = blockers[h.i], k = Math.min(5, stop), mv = { x: at(b, k).x - b[0].x, y: at(b, k).y - b[0].y }, cos = (j: number) => { const e = defenders[j][0], x = e.x - b[0].x, y = e.y - b[0].y; return (mv.x * x + mv.y * y) / (Math.hypot(x, y) || 1e-9); };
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
/** 짐작이 맡겼는데 드러난 배정에서 빈 수비수를, 짐작의 블로커가 놀고 있거나 남과 겹쳐 맡고 있으면 그 블로커에게 되돌린다 (읽는 법의 인공물을 줄이는 거친 보정). */
export function refill(read: number[], guess: number[]): number[] {
  const out = [...read]; for (const q of [...new Set(guess)].sort((a, b) => a - b)) { if (q < 0 || out.includes(q)) continue; const b = guess.findIndex((g, i) => g === q && (out[i] < 0 || out.filter((x) => x === out[i]).length > 1)); if (b >= 0) out[b] = q; }
  return out;
}
/** 시간에 따라 바뀌는 드러난 배정 (N37의 D4): 0.1초마다 블로커가 붙어 있는 수비수, 붙어 있지 않으면 다음에 붙을 수비수, 그것도 없으면 마지막에 붙은 수비수. 한 번도 붙지 않은 블로커는 fixed. */
export function schedule(blockers: Vec[][], defenders: Vec[][], fixed: number[], stop: number, contact: number): number[][] {
  const all = defenders.flatMap((d, q) => touches(blockers, d, stop, contact).map((t) => ({ ...t, q }))), by = blockers.map((_, i) => all.filter((t) => t.i === i).sort((a, b) => a.from - b.from || b.to - a.to));
  return Array.from({ length: stop + 1 }, (_, k) => by.map((ts, i) => (ts.find((t) => t.from <= k && k <= t.to) ?? ts.find((t) => t.from > k) ?? ts[ts.length - 1])?.q ?? fixed[i]));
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
    const l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, WHO = process.argv.includes("--who"), CEIL = process.argv.includes("--ceiling"), LOOSE = process.argv.includes("--loose"), SAME = process.argv.includes("--same"), chase: Record<string, { n: number; real: number; sim: number; gap: Record<number, number[][]> }> = {}, loose: Record<string, { n: number; behind: number; beyond: number }> = {}, who = new Map<string, Record<string, number>>(), top: Record<string, { gain: number; loss: number; n: number }> = {}; const left = [0, 0]; let same = 0, given = 0, realGain = 0, realLoss = 0, runs = 0;
    fit.forEach((pl, i) => { const inp = inputOf(pl, VARIANTS[0], wide); if (!inp || (CEIL && !inputOf(pl, l3, wide))) return;
      const bs = inp.blockers.map((b) => ({ pos: b.pos, role: b.role ?? { scheme: "man" as const, dir: 1 } })), ds = inp.defenders.map((d) => ({ pos: d.pos, cls: d.cls }));
      const target = guess === "near" ? assignRunBlocks(bs.map((b) => b.pos), ds.map((d) => d.pos)) : assignSchemeBlocks(bs, ds, { ...DEFAULT_SCHEME_RULE, shared: guess === "s1" }).map((s) => (s.target >= 0 ? s.target : guess === "s1" ? s.reserved ?? -1 : -1));
      if (CEIL) { const rv = revealed(pl.off.map((o) => o.p), pl.def.map((d) => d.p), target, pl.stop, C, process.argv.includes("--longest")); runs++; const open = (t: number[]) => ds.filter((d, q) => d.cls !== "back" && d.pos.y <= DEEP && !t.includes(q)).length; left[0] += open(target); left[1] += open(rv); realGain += pl.s.gain; realLoss += pl.s.gain <= 0 ? 1 : 0; rv.forEach((q, b) => { if (q >= 0) { given++; if (q === target[b]) same++; } });
        const put = (name: string, r: { gain: number }) => { const t = (top[name] ??= { gain: 0, loss: 0, n: 0 }); t.gain += r.gain; t.loss += r.gain <= 0 ? 1 : 0; t.n++; };
        if (process.argv.includes("--roundtrip")) for (let s = 1; s <= +(arg("seeds") ?? 4); s++) { // 엔진 자신의 궤적을 같은 자로 읽어 되먹인다: 읽는 법의 인공물의 크기 (N37의 검수에서 나온 대조)
          const seed = s * 100003 + i, own = simulateRun(inp, rule, 12, rng(seed)), end = own.contactTime !== undefined ? Math.floor(own.contactTime / 0.1) : own.carrier.length - 1, back = revealed(own.blockers, own.defenders, target, end, C);
          for (const [name, t] of [["되먹임: 엔진 자신의 궤적에서 읽은 배정", back], ["드러난 배정, 빈 수비수를 되돌림", refill(rv, target)], ["되먹임, 빈 수비수를 되돌림", refill(back, target)]] as const) put(name, simulateRun({ ...inp, planTargets: t }, rule, 12, rng(seed))); }
        for (const [name, planTargets] of [["규칙의 배정", undefined], ["드러난 배정", rv], ["시간에 따라 바뀌는 드러난 배정", "schedule"]] as const) { const t = (top[name] ??= { gain: 0, loss: 0, n: 0 }), plan = planTargets === "schedule" ? { planTargets: rv, planSchedule: schedule(pl.off.map((o) => o.p), pl.def.map((d) => d.p), rv, pl.stop, C) } : { planTargets: planTargets as number[] | undefined }; for (let s = 1; s <= +(arg("seeds") ?? 4); s++) { const r = simulateRun({ ...inp, ...plan }, rule, 12, rng(s * 100003 + i)); t.gain += r.gain; t.loss += r.gain <= 0 ? 1 : 0; t.n++; } }
        return; }
      if (process.argv.includes("--chase")) { const P = simDefenders(pl, { ...rule, contact: 0 }), rb = pl.off.map((o) => o.p), at = (p: Vec[], k: number) => p[Math.min(k, p.length - 1)];
        pl.def.forEach((d, q) => { if (d.cls === "back" || d.p[0].y > DEEP) return; const ts = touches(rb, d.p, pl.stop, C), all = process.argv.includes("--all"); if (ts.length && !all) return; // --all: 붙은 적 있는 수비수도, 처음 붙기 전까지만
          const stop = ts.length ? ts[0].from - 1 : pl.stop, key = all ? `${d.cls}, ${ts.length ? "처음 붙기 전까지" : "아무도 붙지 않음"}` : d.cls;
          const reach = (p: Vec[]) => { for (let k = pl.s.handoff + 1; k <= stop && at(pl.car, k).y <= 0; k++) if (dist(at(p, k), at(pl.car, k)) <= DEFAULT_RUN_RULE.tackleRadius) return 1; return 0; };
          const c = (chase[key] ??= { n: 0, real: 0, sim: 0, gap: {} }); c.n++; c.real += reach(d.p); c.sim += reach(P[q]);
          for (const k of [5, 10, 15, 20, 25]) if (k <= stop) { const g = (c.gap[k] ??= [[], [], [], []]); g[0].push(dist(at(d.p, k), at(pl.car, k))); g[1].push(dist(P[q][k], at(pl.car, k))); g[2].push(at(d.p, k).y); g[3].push(P[q][k].y); } });
        return; }
      if (WHO || LOOSE || SAME) { const trs = ENG ? [1, 2].map((s) => { const r = simulateRun(inp, rule, 12, rng(s * 100003 + i)); return { b: r.blockers, d: r.defenders, car: r.carrier, met: r.contactTime !== undefined, stop: r.contactTime !== undefined ? Math.floor(r.contactTime / 0.1) : r.carrier.length - 1 }; }) : [{ b: pl.off.map((o) => o.p), d: pl.def.map((d) => d.p), car: pl.car, met: pl.s.contact !== null, stop: pl.stop }];
        if (SAME) { const stop0 = pl.stop, rb = pl.off.map((o) => o.p), rd = pl.def.map((d) => d.p), rv = revealed(rb, rd, target, stop0, C), was = ds.map((d, q) => (d.cls === "back" || d.pos.y > DEEP ? "" : touches(rb, rd[q], stop0, C).length ? "붙은 적 있음" : "아무도 붙지 않음"));
          const hitOf = (car: Vec[], d: Vec[][], stop: number, met: boolean) => { const c = car[Math.min(stop, car.length - 1)], at = (p: Vec[]) => p[Math.min(stop, p.length - 1)]; return met && c.y <= 0 ? d.reduce((b, p, q) => (dist(at(p), c) < dist(at(d[b]), c) ? q : b), 0) : -1; };
          const put = (name: string, hit: number) => ds.forEach((d, q) => { if (!was[q]) return; for (const key of ["모두", d.cls]) { const w = (loose[`${key}, 실제에서 ${was[q]}|${name}`] ??= { n: 0, behind: 0, beyond: 0 }); w.n++; if (q === hit) w.behind++; } });
          put("실제", hitOf(pl.car, rd, stop0, pl.s.contact !== null));
          for (const [name, planTargets] of [["엔진", undefined], ["엔진, 드러난 배정", rv]] as const) for (let s = 1; s <= 2; s++) { const r = simulateRun({ ...inp, planTargets }, rule, 12, rng(s * 100003 + i)); put(name, r.contactTime === undefined ? -1 : hitOf(r.carrier, r.defenders, Math.floor(r.contactTime / 0.1), true)); }
          return; }
        if (LOOSE) { for (const tr of trs) { const c = tr.car[Math.min(tr.stop, tr.car.length - 1)], at = (p: Vec[]) => p[Math.min(tr.stop, p.length - 1)], hit = tr.met ? tr.d.reduce((b, d, q) => (dist(at(d), c) < dist(at(tr.d[b]), c) ? q : b), 0) : -1;
            tr.d.forEach((d, q) => { if (ds[q].cls === "back" || ds[q].pos.y > DEEP) return; const free = !touches(tr.b, d, tr.stop, C).length;
              for (const key of ["모두", ds[q].cls]) { const w = (loose[`${key}, ${free ? "아무도 붙지 않음" : "붙은 적 있음"}`] ??= { n: 0, behind: 0, beyond: 0 }); w.n++; if (q === hit) w[c.y <= 0 ? "behind" : "beyond"]++; } }); }
          return; }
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
    if (process.argv.includes("--chase")) { for (const [cls, c] of Object.entries(chase)) { console.log(`${cls} ${c.n}명. 볼캐리어가 라인 뒤에 있는 동안 ${DEFAULT_RUN_RULE.tackleRadius}야드 안에 든 비율: 실제 ${pct(c.real / c.n)}%, 추격 규칙 ${pct(c.sim / c.n)}%\n| 시각 | 수 | 볼캐리어까지의 거리의 중앙값, 실제 → 규칙 | 깊이의 중앙값, 실제 → 규칙 |\n|---|---|---|---|`); for (const [k, g] of Object.entries(c.gap)) { const m = g.map((a) => quantile(a, 0.5).toFixed(2)); console.log(`| ${+k / 10}초 | ${g[0].length} | ${m[0]} → ${m[1]} | ${m[2]} → ${m[3]} |`); } } process.exit(0); }
    if (SAME) { console.log(`${JSON.stringify(ruleOverrides())}: 라인 뒤에서 첫 접촉을 한 비율, 실제에서 나눈 같은 수비수끼리`); for (const k of new Set(Object.keys(loose).map((x) => x.split("|")[0]))) console.log(`  ${k} (${loose[`${k}|실제`].n}명): ${["실제", "엔진", "엔진, 드러난 배정"].map((n) => { const w = loose[`${k}|${n}`]; return `${n} ${pct(w.behind / w.n)}% (${w.behind}/${w.n})`; }).join(" / ")}`); process.exit(0); }
    if (LOOSE) { const all2 = loose["모두, 아무도 붙지 않음"].n + loose["모두, 붙은 적 있음"].n; console.log(`${ENG ? `엔진 ${JSON.stringify(ruleOverrides())}` : "실제"}\n| | 수비수 | 라인 뒤에서 첫 접촉을 함 | 넘은 뒤에 첫 접촉을 함 | 라인 뒤의 첫 접촉, 모든 수비수에 대한 몫 |\n|---|---|---|---|---|`); for (const [k, w] of Object.entries(loose).sort((a, b) => a[0].localeCompare(b[0]))) console.log(`| ${k} | ${w.n} | ${pct(w.behind / w.n)}% | ${pct(w.beyond / w.n)}% | ${pct(w.behind / all2)}% |`); process.exit(0); }
    if (WHO) { const kinds = ["맞음", "바로 옆 라인맨", "두 자리 넘게 떨어진 라인맨", "라인맨이 아닌 블로커가 붙듦", "짐작은 라인맨이 아닌 블로커", "짐작에 맡은 이 없음"]; console.log(`${ENG ? "엔진" : "실제"}, 짐작 ${guess}\n| | 붙들린 수비수 | ${kinds.join(" | ")} |\n|---|---|${kinds.map(() => "---").join("|")}|`);
      for (const [k, w] of [...who].sort((a, b) => a[0].localeCompare(b[0]))) { const n = Object.values(w).reduce((a, b) => a + b, 0); console.log(`| ${k} | ${n} | ${kinds.map((x) => `${pct((w[x] ?? 0) / n)}%`).join(" | ")} |`); } process.exit(0); }
    const list = [...games.values()], T = sum(list);
    console.log(`${ENG ? `엔진 ${JSON.stringify(ruleOverrides())}` : "실제"}, 배정의 짐작 ${guess}: ${list.length}경기, 수비수 ${T["수비수"]}명, 첫 접촉까지 평균 ${(T["시간"] / T["수비수"]).toFixed(2)}초`);
    for (const [name, f] of RATES) { const [lo, hi] = boot(list.length, (ix) => f(sum(ix.map((i) => list[i])))); console.log(`  ${name}: ${pct(f(T))}% (95% ${pct(lo)}~${pct(hi)})`); }
    if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ argv: process.argv.slice(2), total: T, games: Object.fromEntries(games) }, null, 1) + "\n");
  }
}
