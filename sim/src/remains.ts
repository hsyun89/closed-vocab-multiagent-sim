// 드롭백마다의 야드의 초과(엔진 − 실제)를 넷으로 나눈다 (N42): 어느 깊이로 던지는가(몫), 성공률, 잡은 깊이, 잡은 뒤.
// 깊이의 칸은 도착점. 네 가지를 바꾸는 24가지 차례의 평균(샤플리 값)이라 넷과 나머지의 합이 초과와 같다.
// 잡은 뒤는 다시 둘로: 실제의 도착 때 자리와 속도에서 이은 것(규칙), 그 나머지(엔진이 만든 도착의 모습).
// 2018 시즌의 채워 넣은 라인(id ≤ −100)은 도착 때의 자리가 없으므로 (스냅의 자리에 서 있음) "규칙"을 잴 때 뺀다.
// 사용법: node src/remains.ts [--data=pass_dropbacks_2018_fit] [--engine=q0] [--seeds=1,2,3,4] [--route-to=arrive]
import { DEFAULT_AFTER_CATCH, simulateAfterCatch, type Body } from "./aftercatch.ts";
import { engineOf } from "./passengine.ts";
import { loadDropbacks, LOS, readOrder, routeArg } from "./pass_check.ts";
import { rng } from "./protection.ts";
import { limits, mean } from "./realroutes.ts";
import { POSITION_GROUP } from "./sim.ts";
import type { Vec } from "./types.ts";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), file = arg("data") ?? "pass_dropbacks_2018_fit";
if (file.includes("held")) throw new Error("남긴 절반은 pass_judge.ts로만 연다");
export interface Throw { band: number; ok: boolean; depth: number; yac: number; yards: number } // band: -1이면 도착점이 없음 (색, 버린 공, 표시 없음)
export const BANDS = [["라인 뒤", -30, 0], ["0~10", 0, 10], ["10~20", 10, 20], ["20~", 20, 99]] as [string, number, number][];
const bandOf = (y: number) => BANDS.findIndex(([, lo, hi]) => y >= lo && y < hi);
export interface Table { share: number[]; ok: number[]; depth: number[]; yac: number[]; rest: number }
export const table = (v: Throw[]): Table => {
  const in_ = BANDS.map((_, b) => v.filter((t) => t.band === b)), ok = in_.map((w) => w.filter((t) => t.ok)), m = (a: number[]) => (a.length ? mean(a) : 0);
  // rest: 도착점이 없는 플레이와, 실패했는데 야드가 있는 것(가로채기 등)의 드롭백마다의 몫
  const rest = v.reduce((s, t) => s + (t.band < 0 || !t.ok ? t.yards : 0), 0) / v.length;
  return { share: in_.map((w) => w.length / v.length), ok: in_.map((w, b) => (w.length ? ok[b].length / w.length : 0)), depth: ok.map((w) => m(w.map((t) => t.depth))), yac: ok.map((w) => m(w.map((t) => t.yac))), rest };
};
export const KEYS = ["share", "ok", "depth", "yac"] as const;
const total = (t: Table) => BANDS.reduce((s, _, b) => s + t.share[b] * t.ok[b] * (t.depth[b] + t.yac[b]), 0) + t.rest;
const perms = <T>(a: T[]): T[][] => (a.length ? a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])) : [[]]);
export function split(real: Table, sim: Table): Record<(typeof KEYS)[number] | "rest" | "total", number> {
  const out = { share: 0, ok: 0, depth: 0, yac: 0, rest: sim.rest - real.rest, total: total(sim) - total(real) }, all = perms([...KEYS]);
  for (const p of all) { const cur = { ...real }; for (const k of p) { const before = total(cur); cur[k] = sim[k]; out[k] += (total(cur) - before) / all.length; } }
  return out;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/remains.ts")) {
  const engine = engineOf(arg("engine") ?? "q0"), seeds = (arg("seeds") ?? "1,2,3,4").split(",").map(Number), rows: { type: string; real?: Throw; sim?: Throw; rule?: Throw }[] = [];
  loadDropbacks(routeArg(arg("route-to") ?? "arrive"), `data/derived/${file}.json`).cases.forEach((c, i) => {
    const d = c.real, gained = d.res === "C" ? d.gain ?? d.yards : d.yards, A = d.arrive, rec = d.target == null ? undefined : c.who.get(`O${d.offense.findIndex((p) => p.id === d.target) + 1}`)?.path, type = d.type;
    const at = A != null && d.res !== "S" ? rec?.[A] : undefined, y = at && at.y - LOS, ok = d.res === "C";
    rows.push({ type, real: y === undefined ? { band: -1, ok: false, depth: 0, yac: 0, yards: gained } : { band: bandOf(y), ok, depth: y, yac: ok ? gained - y : 0, yards: gained } });
    if (ok && y !== undefined && A! > 0) {
      const body = (path: Vec[], pos: string): Body | undefined => path[A!] && path[A! - 1] ? { pos: { x: path[A!].x, y: path[A!].y - LOS }, vel: { x: (path[A!].x - path[A! - 1].x) / 0.1, y: (path[A!].y - path[A! - 1].y) / 0.1 }, lim: limits[POSITION_GROUP[pos as keyof typeof POSITION_GROUP] ?? "WR"] } : undefined;
      const real_ = (k: string) => (k[0] === "O" ? d.offense : k[0] === "D" ? d.defense : [])[+k.slice(1) - 1]?.id ?? 0, poses = [...c.who].filter(([k]) => real_(k) > -100), me = `O${d.offense.findIndex((p) => p.id === d.target) + 1}`, posOf = (s: string) => (s[0] === "O" ? d.offense[+s.slice(1) - 1]?.pos : d.defense[+s.slice(1) - 1]?.pos) ?? "WR";
      const carrier = body(rec!, posOf(me)), mates = poses.filter(([s]) => s[0] === "O" && s !== me).map(([s, w]) => body(w.path, posOf(s))).filter((b): b is Body => !!b);
      const defenders = poses.filter(([s]) => s[0] === "D").map(([s, w]) => { const b = body(w.path, posOf(s)); return b && { ...b, cls: (w.group === "rush" ? "front" : ["LB", "ILB", "OLB", "MLB"].includes(posOf(s)) ? "lb" : "back") as "front" | "lb" | "back" }; }).filter((b) => !!b);
      if (carrier) for (const sd of seeds) { const r = simulateAfterCatch({ carrier, mates, defenders, xMin: 0, xMax: 160 / 3, goalY: c.goalY === undefined ? undefined : c.goalY - LOS }, DEFAULT_AFTER_CATCH, rng(sd * 7919 + i)); rows.push({ type, rule: { band: bandOf(y), ok: true, depth: y, yac: r.yards, yards: y + r.yards } }); }
    }
    for (const sd of seeds) {
      const seed = (sd * 100003 + i) >>> 0, offense = { ...c.offense, assignments: c.offense.assignments.map((a) => (a.task.kind === "pass" ? { ...a, task: { ...a.task, progression: readOrder(c, "break", seed) } } : a)) };
      const r = engine.passPlay(offense, c.defense, { setup: { ballX: c.ballX, losY: LOS }, limits, goalY: c.goalY }, seed), p = r.pass;
      if (!p || r.sack) { rows.push({ type, sim: { band: -1, ok: false, depth: 0, yac: 0, yards: r.sack ? r.players.find((x) => x.slot === "QB")!.frames[Math.round(r.sack.t / 0.1)].pos.y - LOS : 0 } }); continue; }
      const q = r.players.find((x) => x.slot === p.target)!.frames, f = q[Math.min(q.length - 1, Math.round(p.arriveTime / 0.1))].pos.y - LOS, done = p.result === "complete", g = done ? r.afterCatch!.gain : 0;
      rows.push({ type, sim: { band: bandOf(f), ok: done, depth: f, yac: done ? g - f : 0, yards: g } });
    }
  });
  console.log(`${file}, 엔진 ${arg("engine") ?? "q0"}, 시드 ${seeds.join(",")}`);
  for (const [n, t] of [["모두", ""], ["지역", "Zone"], ["대인", "Man"]]) {
    const w = rows.filter((r) => !t || r.type === t), R = table(w.flatMap((r) => r.real ?? [])), S = table(w.flatMap((r) => r.sim ?? [])), F = table(w.flatMap((r) => r.rule ?? [])), s = split(R, S);
    // 잡은 뒤의 몫을 규칙과 도착의 모습으로: 실제 도착에서 이은 잡은 뒤를 끼워 넣어 잰다
    const viaRule = split(R, { ...S, yac: F.yac }).yac;
    console.log(`\n${n}: 초과 ${s.total.toFixed(2)} = 몫 ${s.share.toFixed(2)} + 성공률 ${s.ok.toFixed(2)} + 잡은 깊이 ${s.depth.toFixed(2)} + 잡은 뒤 ${s.yac.toFixed(2)} (규칙 ${viaRule.toFixed(2)}, 도착의 모습 ${(s.yac - viaRule).toFixed(2)}) + 나머지 ${s.rest.toFixed(2)}`);
    BANDS.forEach(([b], k) => console.log(`  ${b.padEnd(5)} 몫 ${(100 * R.share[k]).toFixed(0)} / ${(100 * S.share[k]).toFixed(0)}%  성공률 ${(100 * R.ok[k]).toFixed(0)} / ${(100 * S.ok[k]).toFixed(0)}%  잡은 깊이 ${R.depth[k].toFixed(1)} / ${S.depth[k].toFixed(1)}  잡은 뒤 ${R.yac[k].toFixed(1)} / ${F.yac[k].toFixed(1)} / ${S.yac[k].toFixed(1)}  초과의 몫 ${(S.share[k] * S.ok[k] * (S.depth[k] + S.yac[k]) - R.share[k] * R.ok[k] * (R.depth[k] + R.yac[k])).toFixed(2)}`));
  }
}
