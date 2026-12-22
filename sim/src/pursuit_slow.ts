// 쫓는 수비수의 속도를 늦추는 것이 무엇인가 (연구 그래프의 N28). 기본은 맞추는 절반만. data/derived/run_samples.json이 있어야 한다.
//   H1: 수비수만 엔진으로 움직이고 (run_lab.ts의 simDefenders), 0.1초 걸음마다 엔진이 무엇에 걸렸는지(run.ts의 SlowBy)로 (실제 속도 − 엔진 속도)를 나눈다.
//       몫 = 그 표시가 붙은 걸음의 차의 합 / 창 안의 모든 걸음 수. 고르는 창은 2.0초 넘음, 모든 수비수. 규칙은 지금의 규칙(DEFAULT_RUN_RULE) + 명령줄(ruleOverrides)
//   H2: 실제 궤적에서만 재는 값. 붙음은 엔진의 정의(0.9야드 안에서 시작, 1.5배를 넘으면 끝)를 실제 궤적에 건 것. 창은 readDelay부터 첫 접촉까지
//       s: 붙은 걸음에서 수비수의 속도 − 그 블로커의 속도의, 엔진의 겨냥점 쪽 성분의 중앙값 (engagedSpeed)
//       상한: 붙지 않은 걸음에서 수비수마다 낸 가장 빠른 속도 / 최고 속도의 중앙값. 라인 뒤는 무리마다(pursuitSpeed), 넘은 뒤는 모두(chaseSpeed)
// 사용법: node src/pursuit_slow.ts [run.ts의 규칙 인자] [--held-values] [--out=파일]   --held-values: H2만 남긴 절반에서 (고른 뒤에 한 번만)
import { writeFileSync } from "node:fs";
import { DEFAULT_RUN_RULE, lineEdges, ruleOverrides, type DefClass, type SlowBy } from "./run.ts";
import { dist, loadRunPlays, simDefenders, velAt } from "./run_lab.ts";

const HELD = process.argv.includes("--held-values"), over = ruleOverrides(), rule = { ...DEFAULT_RUN_RULE, ...over };
const set = loadRunPlays("game").filter((p) => p.heldOut === HELD);
const at = <T>(p: T[], k: number) => p[Math.min(k, p.length - 1)], quant = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y), i = f * (s.length - 1), j = Math.floor(i); return s.length ? s[j] + (at(s, j + 1) - s[j]) * (i - j) : NaN; };
const out: any = { rule_overrides: over, half: HELD ? "held_out" : "fit", plays: set.length };
const WHY: SlowBy[] = ["read", "engaged", "hold", "accel", "lead", "near", "cap"], NAME: Record<SlowBy, string> = { read: "읽는 중", engaged: "붙음", hold: "버팀", accel: "가속", lead: "겨냥(앞질러)", near: "겨냥(가까움)", cap: "상한" };

if (!HELD) {
  type Cell = { n: number; real: number; sim: number }; type Win = Record<SlowBy, Cell>;
  const wins = new Map<string, Win>(), add = (w: string, why: SlowBy, r: number, s: number) => { let m = wins.get(w); if (!m) wins.set(w, (m = Object.fromEntries(WHY.map((x) => [x, { n: 0, real: 0, sim: 0 }])) as Win)); const c = m[why]; c.n++; c.real += r; c.sim += s; };
  const BINS = ["0~0.5초", "0.5~1.0초", "1.0~1.5초", "1.5~2.0초", "2.0~2.5초", "2.5~3.0초", "3.0초 넘음"];
  for (const pl of set) {
    const le = lineEdges(pl.off.map((o) => o.p[0]), pl.def.map((d) => d.p[0])), why: SlowBy[][] = pl.def.map(() => ["read"]);
    const P = simDefenders(pl, rule, pl.stop, (_, ds) => ds.forEach((d, i) => why[i].push(d.why!)));
    pl.def.forEach((d, i) => { for (let k = 1; k < P[i].length; k++) {
      const r = dist(at(d.p, k), at(d.p, k - 1)) / 0.1, s = dist(P[i][k], P[i][k - 1]) / 0.1, w = why[i][k];
      add(`전체 ${BINS[Math.min(6, Math.floor((k - 1) / 5))]}`, w, r, s);
      if (k <= 20) continue;
      add("2.0초 넘음: 전체 (고르는 창)", w, r, s); add(`2.0초 넘음: ${d.cls}`, w, r, s); add(`2.0초 넘음: 볼캐리어가 라인 ${at(pl.car, k).y > 0 ? "넘음" : "뒤"}`, w, r, s); if (d.cls === "front" && (i === le.left || i === le.right)) add("2.0초 넘음: 라인의 끝(front)", w, r, s);
    } });
  }
  console.log(`맞추는 절반 ${set.length}런. 규칙: ${JSON.stringify(over)}\nH1 몫 = (실제 − 엔진)의 합 / 창의 걸음 수, yd/s. 괄호는 걸음의 비율과 그 표시에서의 속도 (실제 / 엔진)`);
  console.log(`| 창 | 걸음 | 속도 (실제 / 엔진) | 차 | ${WHY.map((w) => NAME[w]).join(" | ")} |\n|---|---|---|---|${WHY.map(() => "---|").join("")}`);
  out.h1 = {};
  for (const [w, m] of [...wins].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const N = WHY.reduce((s, x) => s + m[x].n, 0), R = WHY.reduce((s, x) => s + m[x].real, 0) / N, S = WHY.reduce((s, x) => s + m[x].sim, 0) / N;
    const cells = Object.fromEntries(WHY.map((x) => { const c = m[x]; return [x, { share: +((c.real - c.sim) / N).toFixed(3), frac: +(c.n / N).toFixed(3), real: +(c.real / (c.n || 1)).toFixed(2), sim: +(c.sim / (c.n || 1)).toFixed(2) }]; }));
    out.h1[w] = { n: N, real: +R.toFixed(3), sim: +S.toFixed(3), diff: +(R - S).toFixed(3), by: cells };
    console.log(`| ${w} | ${N} | ${R.toFixed(2)} / ${S.toFixed(2)} | ${(R - S).toFixed(3)} | ${WHY.map((x) => { const c = cells[x]; return c.frac ? `${c.share.toFixed(3)} (${(100 * c.frac).toFixed(0)}%, ${c.real} / ${c.sim})` : "없음"; }).join(" | ")} |`);
  }
  const b = out.h1["2.0초 넘음: 전체 (고르는 창)"].by, groups = { engaged: b.engaged.share, aim: +(b.lead.share + b.near.share).toFixed(3), cap: b.cap.share };
  out.h1_groups = groups; console.log(`고르는 창의 세 몫: 붙음 ${groups.engaged}, 겨냥 ${groups.aim}, 상한 ${groups.cap}. 차례: ${Object.entries(groups).sort((x, y) => y[1] - x[1]).map(([k]) => k).join(" > ")}`);
}

// H2: 실제 궤적에서만
const base = DEFAULT_RUN_RULE, push: number[] = [], pushBy: Record<DefClass, number[]> = { front: [], lb: [], back: [] }, pre: Record<DefClass, number[]> = { front: [], lb: [], back: [] }, post: number[] = [];
for (const pl of set) for (const d of pl.def) {
  let engaged = false, mPre = -1, mPost = -1;
  for (let k = 1; k <= Math.min(pl.stop, d.p.length - 1); k++) {
    let near = Infinity, nb = -1; pl.off.forEach((o, i) => { const s = dist(at(o.p, k), d.p[k]); if (s < near) { near = s; nb = i; } });
    engaged = near < (engaged ? 1.5 * base.contact : base.contact);
    if (k * 0.1 < base.readDelay[d.cls] - 1e-9) continue;
    const v = velAt(d.p, k), c = at(pl.car, k);
    if (engaged) {
      const cv = k < pl.car.length ? velAt(pl.car, k) : { x: 0, y: 0 }, T = Math.min(1.5, dist(d.p[k], c) / d.lim.vMax) * base.leadGain[d.cls], ax = c.x + cv.x * T - d.p[k].x, ay = c.y + cv.y * T - d.p[k].y, a = Math.hypot(ax, ay) || 1e-9;
      const bp = pl.off[nb].p, bv = k < bp.length ? velAt(bp, k) : { x: 0, y: 0 }, u = ((v.x - bv.x) * ax + (v.y - bv.y) * ay) / a;
      push.push(u); pushBy[d.cls].push(u);
    } else { const s = Math.hypot(v.x, v.y) / d.lim.vMax; if (c.y > 0) mPost = Math.max(mPost, s); else mPre = Math.max(mPre, s); }
  }
  if (mPre >= 0) pre[d.cls].push(mPre); if (mPost >= 0) post.push(mPost);
}
const Q = (a: number[]) => ({ n: a.length, q25: +quant(a, 0.25).toFixed(3), median: +quant(a, 0.5).toFixed(3), q75: +quant(a, 0.75).toFixed(3) });
out.h2 = { s: Q(push), s_by_class: { front: Q(pushBy.front), lb: Q(pushBy.lb), back: Q(pushBy.back) }, pursuitSpeed: { front: Q(pre.front), lb: Q(pre.lb), back: Q(pre.back) }, chaseSpeed: Q(post) };
const show = (o: any) => `${o.median} (25 / 75%: ${o.q25} / ${o.q75}, ${o.n}개)`;
console.log(`H2 (${HELD ? "남긴" : "맞추는"} 절반의 실제 궤적) s = ${show(out.h2.s)}. 무리마다: ${Object.entries(out.h2.s_by_class).map(([k, o]) => `${k} ${show(o)}`).join(", ")}`);
console.log(`H2 상한: pursuitSpeed ${Object.entries(out.h2.pursuitSpeed).map(([k, o]) => `${k} ${show(o)}`).join(", ")}; chaseSpeed ${show(out.h2.chaseSpeed)}`);
const file = process.argv.find((a) => a.startsWith("--out="))?.slice(6); if (file) writeFileSync(file, JSON.stringify(out, null, 2));
