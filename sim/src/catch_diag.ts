// 잡는 순간의 모습을 실제와 엔진에서 견준다 (N41의 결과를 본 뒤의 진단). 던진 곳의 깊이마다, 공이 도착한 순간의
// 리시버의 속도(앞으로, 전체)와 가까운 수비수 셋까지의 거리, 리시버보다 앞(골라인 쪽)에 있는 수비수의 수.
// 사용법: node src/catch_diag.ts [--data=pass_dropbacks_2017] [--type=Zone | Man | all] [--engine=r] [--seeds=1] [--route-to=arrive | --route-extra=10]
import { engineOf } from "./passengine.ts";
import { loadDropbacks, LOS, readOrder, routeArg } from "./pass_check.ts";
import { limits, mean, quantile } from "./realroutes.ts";
import type { Vec } from "./types.ts";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), type = arg("type") ?? "Zone", file = arg("data") ?? "pass_dropbacks_2017";
if (file.includes("held")) throw new Error("남긴 절반은 pass_judge.ts로만 연다");
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y), engine = engineOf(arg("engine") ?? "r"), seeds = (arg("seeds") ?? "1").split(",").map(Number);
interface Look { depth: number; vy: number; speed: number; d: number[]; ahead: number; yac: number; air: number }
const look = (rec: Vec[], ds: Vec[][], A: number, yac: number, air: number): Look => {
  const p = rec[A], q = rec[A - 1], near = ds.map((d) => dist(d[A], p)).sort((a, b) => a - b);
  return { depth: p.y - LOS, vy: (p.y - q.y) / 0.1, speed: dist(p, q) / 0.1, d: near.slice(0, 3), ahead: ds.filter((d) => d[A].y > p.y).length, yac, air };
};
const real: Look[] = [], sim: Look[] = [];
loadDropbacks(routeArg(arg("route-to") ?? arg("route-extra")), `data/derived/${file}.json`).cases.forEach((c, i) => {
  if (type !== "all" && c.real.type !== type) return;
  const d = c.real, A = d.arrive, cover = [...c.who].filter(([, w]) => w.group === "zone" || w.group === "man");
  if (d.res === "C" && A != null && d.target != null) { const k = d.offense.findIndex((p) => p.id === d.target), rec = c.who.get(`O${k + 1}`)!.path; if (rec[A]) real.push(look(rec, cover.map(([, w]) => w.path), A, d.yards - (rec[A].y - LOS), (A - d.throw) / 10)); }
  for (const sd of seeds) {
    const seed = (sd * 100003 + i) >>> 0, offense = { ...c.offense, assignments: c.offense.assignments.map((a) => (a.task.kind === "pass" ? { ...a, task: { ...a.task, progression: readOrder(c, "break", seed) } } : a)) };
    const r = engine.passPlay(offense, c.defense, { setup: { ballX: c.ballX, losY: LOS }, limits, goalY: c.goalY }, seed);
    if (r.pass?.result === "complete") sim.push(look(r.players.find((p) => p.slot === r.pass!.target)!.frames.map((f) => f.pos), r.defenders.map((p) => p.frames.map((f) => f.pos)), Math.round(r.pass.arriveTime / 0.1), r.afterCatch!.yards, r.pass.arriveTime - r.pass.throwTime));
  }
});
const med = (v: number[]) => quantile(v, 0.5).toFixed(1);
console.log(`${file}, ${type}, 엔진 ${(arg("engine") ?? "r").slice(0, 60)}. 성공한 패스의 도착 순간 (중앙값)`);
for (const [n, lo, hi] of [["라인 뒤", -20, 0], ["0~10", 0, 10], ["10~20", 10, 20], ["20~", 20, 99]] as [string, number, number][]) for (const [who, v] of [["실제", real], ["엔진", sim]] as [string, Look[]][]) {
  const w = v.filter((x) => x.depth >= lo && x.depth < hi);
  if (w.length > 10) console.log(`${n.padEnd(6)} ${who} (${w.length}) 몫 ${(100 * w.length / v.length).toFixed(0)}%  앞으로의 속도 ${med(w.map((x) => x.vy))}  속도 ${med(w.map((x) => x.speed))}  수비수 1/2/3째 ${[0, 1, 2].map((k) => med(w.map((x) => x.d[k]))).join("/")}  앞에 있는 수비수 ${mean(w.map((x) => x.ahead)).toFixed(1)}  공의 시간 ${med(w.map((x) => x.air))}  잡은 뒤 ${mean(w.map((x) => x.yac)).toFixed(1)}`);
}
