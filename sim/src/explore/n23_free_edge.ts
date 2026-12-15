// 탐색: 실제의 막히지 않은 끝 66런에서 엔진의 수비수 규칙을 (a) 그대로 (b) 붙지 않게(free) 돌린 것
const R = new URL("../", import.meta.url).pathname;
const { loadRunPlays, lineOf, lerp, velAt } = await import(R + "run_lab.ts");
const { stepRunDefender, DEFAULT_RUN_RULE } = await import(R + "run.ts");
const { limits } = await import(R + "realroutes.ts");
const { edgeOf, EDGE } = await import(R + "edge_check.ts");
const fit = loadRunPlays("game").filter((p: any) => !p.heldOut);
const q = (a: number[], f = 0.5) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? +s[Math.min(s.length - 1, Math.floor(f * s.length))].toFixed(2) : NaN; };
const d2 = (a: any, b: any) => Math.hypot(a.x - b.x, a.y - b.y), at = (p: any[], k: number) => p[Math.min(k, p.length - 1)];
function simOne(pl: any, e: number, free: boolean, to: number, rule = DEFAULT_RUN_RULE) {
  const d: any = { pos: { ...pl.def[e].p[0] }, vel: { x: 0, y: 0 }, lim: pl.def[e].lim, cls: pl.def[e].cls, free };
  const out = [{ ...d.pos }], eng = [false];
  for (let k = 0; k < to; k++) { for (let j = 0; j < 5; j++) { const f = (j + 1) / 5, c = { pos: lerp(pl.car, k, f), vel: velAt(pl.car, k + 1), lim: limits.S }, bl = pl.off.map((o: any) => lerp(o.p, k, f)), bv = pl.off.map((o: any) => velAt(o.p, Math.min(k + 1, o.p.length - 1)));
      stepRunDefender(d, k * 0.1 + (j + 1) * 0.02, c, bl, rule, 0.02, bv); }
    out.push({ ...d.pos }); eng.push(!!d.engaged); }
  return { out, eng };
}
const rows: any[] = [];
for (const pl of fit) {
  if (pl.lab.scheme !== "gap" || !pl.lab.pulls?.length) continue;
  const dir = Math.sign(pl.lab.direction) || 1, u = (v: any) => ({ x: dir * v.x, y: v.y }), line = lineOf(pl), tackleU = Math.max(...line.map((i: number) => dir * pl.off[i].p[0].x));
  const e = edgeOf(pl.def.map((d: any) => u(d.p[0])), tackleU); if (e < 0) continue;
  const pk = pl.lab.pulls.find((p: any) => Math.sign(p[1]) === dir) ?? pl.lab.pulls[0], puller = line[pk[0]];
  let free = true; for (let k = 0; k <= EDGE.freeUntil; k++) if (pl.off.some((o: any, i: number) => i !== puller && d2(at(o.p, k), at(pl.def[e].p, k)) < EDGE.freeDist)) free = false;
  if (!free) continue;
  const to = Math.min(pl.s.end, 23), a = simOne(pl, e, false, to), b = simOne(pl, e, true, to);
  rows.push({ to, real: pl.def[e].p.map(u), car: pl.car.map(u), a: a.out.map(u), aEng: a.eng, b: b.out.map(u), cls: pl.def[e].cls, pos: pl.def[e].pos });
}
console.log(`막히지 않은 끝 ${rows.length}런. 포지션: ${JSON.stringify(rows.reduce((m: any, r) => { m[r.pos] = (m[r.pos] ?? 0) + 1; return m; }, {}))}`);
console.log("t | 실제 끝 | 볼캐리어 | 실제 거리 | 엔진 규칙 그대로 | 붙어 있음 | 거리 | 붙지 않게 | 거리");
for (const k of [5, 8, 10, 13, 15, 18, 20, 23]) { const g = rows.filter((r) => k <= r.to); const P = (key: string) => `(${q(g.map((r) => at(r[key], k).x))}, ${q(g.map((r) => at(r[key], k).y))})`;
  console.log(`${k / 10} | ${P("real")} | ${P("car")} | ${q(g.map((r) => d2(at(r.real, k), at(r.car, k))))} | ${P("a")} | ${(100 * g.filter((r) => r.aEng[k]).length / g.length).toFixed(0)}% | ${q(g.map((r) => d2(at(r.a, k), at(r.car, k))))} | ${P("b")} [깊이 25/75%: ${q(g.map((r) => at(r.b, k).y), 0.25)} / ${q(g.map((r) => at(r.b, k).y), 0.75)}; u ${q(g.map((r) => at(r.b, k).x), 0.25)} / ${q(g.map((r) => at(r.b, k).x), 0.75)}] | ${q(g.map((r) => d2(at(r.b, k), at(r.car, k))))} [25%: ${q(g.map((r) => d2(at(r.b, k), at(r.car, k))), 0.25)}; 실제 25%: ${q(g.map((r) => d2(at(r.real, k), at(r.car, k))), 0.25)}]`); }
// 실제의 끝의 수비수의 빠르기 (0.5~1.8초의 평균 속력)과 엔진의 것
const sp = (p: any[], k0: number, k1: number) => { let s = 0; for (let k = k0 + 1; k <= k1; k++) s += d2(at(p, k), at(p, k - 1)); return s / ((k1 - k0) / 10); };
console.log(`0.5~1.8초의 평균 속력(yd/s): 실제 ${q(rows.filter((r) => r.to >= 18).map((r) => sp(r.real, 5, 18)))}, 엔진 그대로 ${q(rows.filter((r) => r.to >= 18).map((r) => sp(r.a, 5, 18)))}, 붙지 않게 ${q(rows.filter((r) => r.to >= 18).map((r) => sp(r.b, 5, 18)))}`);
