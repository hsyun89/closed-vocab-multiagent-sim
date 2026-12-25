// 엔진의 볼캐리어에게 겨냥점을 준 것(N22)을 실제 런으로 확인한다: 야드, 0야드 이하, 그리고 스크리미지 라인을 넘는 자리.
// 검증용 절반의 표시와 수비가 있는 런에서, 실제의 볼캐리어 그대로(L0)와 견준다 (같은 런, 같은 시드). 넘는 자리는 공에서 플레이의 방향으로 잰다.
// 사용법: node src/aim_check.ts [--fit-half] [--seeds=4] [--w-aim=2] [--cells=칸의 표 파일] [--out=파일]
//   --shared: 한 번에 푸는 배정 (N33). --kick: 킥아웃할 수비수를 비워 둔다 (N35)
//   --w-aim: 겨냥점 쪽 무게를 바꿔 본다 (진단용. 기본은 전진의 무게와 같은 1)
//   --cells: 대형까지 칸의 방식으로 바꾼 런(L4b) 가운데 강한 쪽으로 가는 것과, 같은 (런, 수비, 대형)의 칸을 같은 비율로 섞은 값을 견준다
import { readFileSync, writeFileSync } from "node:fs";
import { loadRunPlays, wideZoneFlow, type LabPlay } from "./run_lab.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, ruleOverrides, schemeOverrides, simulateRun, type RunRule } from "./run.ts";
import { mean, quantile } from "./realroutes.ts";
import { rng } from "./protection.ts";
import { aimOf, conceptOf, inputOf, isShotgun, realScene, specOf, templateOf, V2_VARIANTS, V3_VARIANTS, VARIANTS, type Variant } from "./gap.ts";

/** 길이 스크리미지 라인(y = 0)을 처음 넘는 좌우 자리. 넘지 못하면 NaN. */
export function crossingX(path: { x: number; y: number }[]): number {
  for (let i = 1; i < path.length; i++) if (path[i - 1].y < 0 && path[i].y >= 0) { const f = -path[i - 1].y / (path[i].y - path[i - 1].y); return path[i - 1].x + (path[i].x - path[i - 1].x) * f; }
  return NaN;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/aim_check.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const all = loadRunPlays("game"), wide = wideZoneFlow(all.filter((p) => !p.heldOut)), half = all.filter((p) => (process.argv.includes("--fit-half") ? !p.heldOut : p.heldOut)), seeds = Array.from({ length: +(arg("seeds") ?? 4) }, (_, i) => i + 1);
  const rule: RunRule = { ...DEFAULT_RUN_RULE, ...ruleOverrides() }, shared = process.argv.includes("--shared");
  const l3 = VARIANTS.find((v) => v.name.startsWith("L3"))!, l4 = VARIANTS[VARIANTS.length - 1], L0 = VARIANTS[0];
  const inL3 = half.filter((pl) => inputOf(pl, l3, wide)), inL4 = inL3.filter((pl) => inputOf(pl, l4, wide));
  const fam = (pl: LabPlay) => (isShotgun(pl) ? "샷건" : "센터 밑"), CONCEPT_NAMES = ["Base", "Inside Zone", "Outside Zone", "Power"];
  const info = (pl: LabPlay) => { const k = conceptOf(pl, wide)!; return { dir: k.dir, concept: k.concept.name, aim: k.dir * aimOf(realScene(pl), k.concept, k.dir).x, real: k.dir * crossingX(pl.car) }; };
  const run = (v: Variant, plays: LabPlay[]) => plays.map((pl, k) => { const inp = inputOf(pl, v, wide)!, d = info(pl).dir, aimX = v.offense === "template" ? d * inp.aim!.x : info(pl).aim;
    const rs = seeds.map((sd) => { const s = sd * 100003 + half.indexOf(pl); return simulateRun({ ...(v.spread ? inputOf(pl, v, wide, s)! : inp), schemeRule: { ...DEFAULT_SCHEME_RULE, shared, ...schemeOverrides() } }, rule, 12, rng(s)); }); void k;
    return { gain: mean(rs.map((r) => r.gain)), loss: mean(rs.map((r) => (r.gain <= 0 ? 1 : 0))), ten: mean(rs.map((r) => (r.gain >= 10 ? 1 : 0))), cross: rs.map((r) => d * crossingX(r.carrier)), aimX }; });
  const paired = (a: number[], b: number[]) => { const d = a.map((x, i) => x - b[i]), mu = mean(d), sd = Math.sqrt(mean(d.map((x) => (x - mu) ** 2))); return { diff: +mu.toFixed(3), se: +(sd / Math.sqrt(d.length)).toFixed(3) }; };
  const fin = (a: number[]) => a.filter((x) => Number.isFinite(x)), sh = (a: boolean[]) => (a.length ? +(a.filter(Boolean).length / a.length).toFixed(3) : NaN), q2 = (a: number[], f = 0.5) => (a.length ? +quantile(a, f).toFixed(2) : NaN);
  const out: any = { half: process.argv.includes("--fit-half") ? "fit" : "held", seeds: seeds.length, w_aim: rule.wAim ?? 1, aim_kind: rule.aimKind ?? "기본", rule_overrides: ruleOverrides(), shared, sets: [] };
  const report = (title: string, plays: LabPlay[], vs: Variant[]) => {
    const real = { n: plays.length, gain: +mean(plays.map((p) => p.s.gain)).toFixed(2), loss: sh(plays.map((p) => p.s.gain <= 0)) };
    console.log(`\n${title}: 런 ${plays.length}개. 실제 평균 ${real.gain}야드, 0야드 이하 ${(100 * real.loss).toFixed(1)}%`);
    console.log("| 방식 | 평균 야드 | 0야드 이하 | 10야드 이상 | L0와의 차 (± 표준오차) | 샷건 | 센터 밑 | 넘는 자리가 겨냥점의 3야드 안 | 넘는 자리가 실제의 넘는 자리의 3야드 안 | 실제의 넘는 자리와의 차의 중앙값 |\n|---|---|---|---|---|---|---|---|---|---|");
    const res = vs.map((v) => ({ v, r: run(v, plays) })), base = res[0].r, rows: any[] = [];
    for (const { v, r } of res) {
      const part = (f: (pl: LabPlay) => boolean) => { const ix = plays.map((pl, i) => (f(pl) ? i : -1)).filter((i) => i >= 0); return { n: ix.length, gain: +mean(ix.map((i) => r[i].gain)).toFixed(2), loss: +mean(ix.map((i) => r[i].loss)).toFixed(3), vs_L0: { gain: paired(ix.map((i) => r[i].gain), ix.map((i) => base[i].gain)), loss: paired(ix.map((i) => r[i].loss), ix.map((i) => base[i].loss)) } }; };
      // 넘는 자리: 런과 시드마다 (넘지 못한 것은 뺀다)
      const pts = plays.flatMap((pl, i) => { const inf = info(pl); return r[i].cross.filter(Number.isFinite).map((c) => ({ fam: fam(pl), concept: inf.concept, c, aim: r[i].aimX, real: inf.real })); });
      const cross = (f: (p: (typeof pts)[number]) => boolean) => { const p = pts.filter(f), pr = p.filter((x) => Number.isFinite(x.real)); return { n: p.length / seeds.length, cross_median: q2(p.map((x) => x.c)), cross_p25: q2(p.map((x) => x.c), 0.25), cross_p75: q2(p.map((x) => x.c), 0.75), aim_median: q2(p.map((x) => x.aim)), within3_of_aim: sh(p.map((x) => Math.abs(x.c - x.aim) < 3)), within3_of_real: sh(pr.map((x) => Math.abs(x.c - x.real) < 3)), abs_diff_from_real_median: q2(pr.map((x) => Math.abs(x.c - x.real))), diff_from_real_median: q2(pr.map((x) => x.c - x.real)) }; };
      const row = { name: v.name, gain: +mean(r.map((x) => x.gain)).toFixed(2), loss: +mean(r.map((x) => x.loss)).toFixed(3), ten: +mean(r.map((x) => x.ten)).toFixed(3), never_crossed: sh(r.flatMap((x) => x.cross.map((c) => !Number.isFinite(c)))),
        vs_L0: { gain: paired(r.map((x) => x.gain), base.map((x) => x.gain)), loss: paired(r.map((x) => x.loss), base.map((x) => x.loss)) }, shotgun: part(isShotgun), under_center: part((pl) => !isShotgun(pl)), cross_all: cross(() => true),
        cross_by: Object.fromEntries(["샷건", "센터 밑"].flatMap((fm) => CONCEPT_NAMES.map((c) => [`${fm} ${c}`, cross((p) => p.fam === fm && p.concept === c)]))) };
      rows.push(row);
      const pm = (d: { gain: { diff: number; se: number }; loss: { diff: number; se: number } }) => `${d.gain.diff.toFixed(2)} ± ${d.gain.se.toFixed(2)}야드, ${(100 * d.loss.diff).toFixed(1)} ± ${(100 * d.loss.se).toFixed(1)}%p`;
      console.log(`| ${row.name} | ${row.gain} | ${(100 * row.loss).toFixed(1)}% | ${(100 * row.ten).toFixed(1)}% | ${pm(row.vs_L0)} | ${row.shotgun.gain}, ${(100 * row.shotgun.loss).toFixed(1)}% (${pm(row.shotgun.vs_L0)}) | ${row.under_center.gain}, ${(100 * row.under_center.loss).toFixed(1)}% (${pm(row.under_center.vs_L0)}) | ${(100 * row.cross_all.within3_of_aim).toFixed(0)}% | ${(100 * row.cross_all.within3_of_real).toFixed(0)}% | ${row.cross_all.abs_diff_from_real_median} |`);
    }
    // 실제의 넘는 자리 (같은 런)
    const rp = plays.map((pl) => ({ ...info(pl), fam: fam(pl) })).filter((x) => Number.isFinite(x.real));
    const realCross = Object.fromEntries(["샷건", "센터 밑"].flatMap((fm) => CONCEPT_NAMES.map((c) => { const p = rp.filter((x) => x.fam === fm && x.concept === c); return [`${fm} ${c}`, { n: p.length, cross_median: q2(p.map((x) => x.real)), cross_p25: q2(p.map((x) => x.real), 0.25), cross_p75: q2(p.map((x) => x.real), 0.75), aim_median: q2(p.map((x) => x.aim)), within3_of_aim: sh(p.map((x) => Math.abs(x.real - x.aim) < 3)) }]; })));
    console.log("\n넘는 자리의 중앙값 (25~75%), 겨냥점의 3야드 안인 비율. 종류 × 런마다:");
    console.log(`| | 런 | 겨냥점 | 실제 | ${rows.map((r) => r.name.split(" ")[0]).join(" | ")} |\n|---|---|---|---|${rows.map(() => "---|").join("")}`);
    for (const key of Object.keys(realCross)) { const rc = realCross[key]; if (!rc.n) continue; console.log(`| ${key} | ${rc.n} | ${rc.aim_median} | ${rc.cross_median} (${rc.cross_p25}~${rc.cross_p75}), ${(100 * rc.within3_of_aim).toFixed(0)}% | ${rows.map((r) => { const c = r.cross_by[key]; return `${c.cross_median} (${c.cross_p25}~${c.cross_p75}), ${(100 * c.within3_of_aim).toFixed(0)}%`; }).join(" | ")} |`); }
    out.sets.push({ title, real, real_cross: realCross, rows });
    return res;
  };
  report("표시와 수비가 있는 런", inL3, [L0, V3_VARIANTS[0], V2_VARIANTS[0], V3_VARIANTS[2], V3_VARIANTS[1], V3_VARIANTS[5]]);
  const ladder = report("대형까지 맞는 런", inL4, [L0, V3_VARIANTS[1], V3_VARIANTS[3], V3_VARIANTS[4]]);
  // 사다리의 끝이 칸의 표와 만나는가: 강한 쪽으로 가는 L4b의 런과, 같은 (런, 수비, 대형)의 칸을 같은 비율로 섞은 값
  const l4b = ladder[3].r, strong = inL4.map((pl, i) => ({ pl, i })).filter(({ pl }) => conceptOf(pl, wide)!.dir === templateOf(pl)!.strong);
  out.l4b_strong_side = { n: strong.length, gain: +mean(strong.map(({ i }) => l4b[i].gain)).toFixed(2), loss: +mean(strong.map(({ i }) => l4b[i].loss)).toFixed(3), shotgun_n: strong.filter(({ pl }) => templateOf(pl)!.name === "gun_2x2").length };
  console.log(`\nL4b에서 강한 쪽으로 가는 런: ${JSON.stringify(out.l4b_strong_side)}`);
  if (arg("cells")) { const cells: { concept: string; defense: string; formation: string; mean: number; loss: number }[] = JSON.parse(readFileSync(arg("cells")!, "utf8")).cells; let n = 0, g = 0, l = 0;
    for (const { pl } of strong) { const cell = cells.find((x) => x.concept === conceptOf(pl, wide)!.concept.name && x.defense === specOf(pl)!.id && x.formation === templateOf(pl)!.name); if (!cell) continue; n++; g += cell.mean; l += cell.loss; }
    out.cells_same_mix = { n, gain: +(g / n).toFixed(2), loss: +(l / n).toFixed(3) }; console.log(`칸의 표에서 같은 조합을 같은 비율로: ${JSON.stringify(out.cells_same_mix)}`); }
  if (arg("out")) writeFileSync(arg("out")!, JSON.stringify(out, null, 1) + "\n");
}
