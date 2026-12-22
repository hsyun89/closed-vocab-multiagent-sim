// 쌍둥이 실험의 자료 (research_graph.md N13): 참값을 아는 엔진으로 실제 스냅 위치에서 플레이를 만들어, 실제 표본과 같은 꼴로 쓴다.
// 그 자료에 run_fit.ts를 RUN_SAMPLES, RUN_LABELS로 돌리면 맞추는 방식이 참값을 되찾는지 잴 수 있다.
// 참값: params/의 기록된 값에서 engagedSpeed만 0.5로 (def 단계의 격자가 0.5부터라, 두 방식 모두 참값에 닿을 수 있게). 블록은 스킴 규칙.
// 실제 표본은 핸드오프 뒤 0.8초 넘게 이어진 플레이만 쓰므로, 만든 플레이도 그보다 짧으면 시드를 바꿔 다시 만든다.
// 사용법: node src/twin.ts --out=폴더 [--seed=5000]     폴더에 run_samples.json, run_schemes.json, truth.json을 쓴다 (실제 스냅 위치가 들어 있으므로 커밋하지 않는다)
import { mkdirSync, writeFileSync } from "node:fs";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, NO_EDGE, type RunRule } from "./run.ts";
import { loadRunPlays, rolesOf, ruleRunFromSnap, wideZoneFlow, type Raw } from "./run_lab.ts";
import type { Vec } from "./types.ts";

export const TWIN_TRUTH: RunRule = { ...DEFAULT_RUN_RULE, ...NO_EDGE, engagedSpeed: 0.5 };
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/twin.ts")) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const dir = arg("out") ?? "twin_out", seed0 = +(arg("seed") ?? 5000);
  const plays = loadRunPlays("game"), wide = wideZoneFlow(plays.filter((p) => !p.heldOut));
  const sim = ruleRunFromSnap(TWIN_TRUTH, (pl) => rolesOf(pl, { scheme: true, wide }), DEFAULT_SCHEME_RULE);
  const back = (p: Vec): [number, number] => [+p.y.toFixed(3), +p.x.toFixed(3)]; // 시뮬레이터(x 오른쪽, y 공격 방향) → 표본(앞이 공격 방향)
  let retries = 0;
  // 핸드오프 뒤 0.8초가 안 되는 플레이는 읽을 때 걸러져서 라벨과 줄 수가 어긋난다. 다시 뽑아도 짧으면 그 플레이를 라벨과 함께 뺀다.
  const kept: typeof plays = [];
  const raw: Raw[] = plays.flatMap((pl, i) => {
    let o = sim(pl, seed0 + i);
    for (let r = 1; o.carrier.length - 1 - pl.s.handoff < 8 && r < 50; r++) { o = sim(pl, seed0 + i + 1000003 * r); retries++; }
    if (o.carrier.length - 1 - pl.s.handoff < 8) return [];
    kept.push(pl);
    const end = o.carrier.length - 1;
    return [{ ...pl.s, contact: o.contactTime === undefined ? null : Math.min(end, Math.round(o.contactTime * 10)), end, gain: +o.gain.toFixed(2),
      carrier: { pos: pl.s.carrier.pos, path: o.carrier.map(back) }, offense: pl.s.offense.map((x, k) => ({ pos: x.pos, path: o.blockers[k].map(back) })), defense: pl.s.defense.map((x, k) => ({ pos: x.pos, path: o.defenders[k].map(back) })) }];
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/run_samples.json`, JSON.stringify(raw));
  writeFileSync(`${dir}/run_schemes.json`, JSON.stringify(kept.map((p) => p.lab)));
  writeFileSync(`${dir}/truth.json`, JSON.stringify({ rule: TWIN_TRUTH, scheme_rule: DEFAULT_SCHEME_RULE, wide_zone_flow_at_1s: wide, seed: seed0, n_plays: raw.length, dropped: plays.length - raw.length, retried: retries }, null, 1) + "\n");
  const gains = raw.map((r) => r.gain);
  console.log(`${raw.length} plays (${plays.length - raw.length} dropped), ${retries} retries. mean gain ${(gains.reduce((a, b) => a + b, 0) / gains.length).toFixed(2)}, share with contact ${(raw.filter((r) => r.contact !== null).length / raw.length).toFixed(3)}`);
}
