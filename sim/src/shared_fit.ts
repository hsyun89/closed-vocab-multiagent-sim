// 함께 푸는 배정(S1)의 상수 셋을 개발용 칸의 성질 시험에 맞춘다 (N14b의 두 번째 시도. 첫 시도는 상수를 고르지 않았다).
// 격자의 모든 조합에서 개발용 수비 × 대형 × 런의 칸의 표를 시드 100개로 만들고, 실패한 칸이 가장 적은 조합을 고른다 (같으면 0야드 이하의 비율이 17.5%에서 떨어진 정도의 평균이 작은 쪽).
// 검증용 수비는 여기서 돌리지 않는다. 사용법: node src/shared_fit.ts [--rule=파일] [--scheme=파일] [--out=파일]
import { writeFileSync } from "node:fs";
import { ruleEngine } from "./engine.ts";
import { SHARED } from "./run.ts";
import { CONCEPTS, DEFENSE_BUNDLE, FORMATIONS } from "./bundle.ts";
import { cellTable } from "./cells.ts";
import { loadRule, loadScheme } from "./measure.ts";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const engine = ruleEngine({ runRule: loadRule(arg("rule")), schemeRule: { ...loadScheme(arg("scheme")).rule, shared: true } }), defs = DEFENSE_BUNDLE.filter((d) => !d.heldOut);
const GRID = { boxPad: [2, 3, 4], firstLevel: [6, 10, 20], secondLevel: [3, 6, 10] }, rows: { boxPad: number; firstLevel: number; secondLevel: number; fail: number; off: number }[] = [];
for (const boxPad of GRID.boxPad) for (const firstLevel of GRID.firstLevel) for (const secondLevel of GRID.secondLevel) {
  Object.assign(SHARED, { boxPad, firstLevel, secondLevel });
  const cells = cellTable(engine, CONCEPTS.filter((c) => c.step === 2 || c.step === 3), defs, FORMATIONS, 100, 300000); // 시드는 칸의 표(7919~)와 겹치지 않게
  rows.push({ boxPad, firstLevel, secondLevel, fail: cells.filter((c) => !c.pass).length, off: +(cells.reduce((s, c) => s + Math.abs(c.loss - 0.175), 0) / cells.length).toFixed(3) });
  console.log(JSON.stringify(rows[rows.length - 1]));
}
const best = [...rows].sort((a, b) => a.fail - b.fail || a.off - b.off)[0];
console.log(`고른 값: ${JSON.stringify(best)}`);
if (arg("out")) writeFileSync(arg("out")!, JSON.stringify({ note: "함께 푸는 배정의 상수를 개발용 칸(시드 100개)에 맞춘 것. fail은 63칸 중 실패한 칸, off는 0야드 이하의 비율이 17.5%에서 떨어진 정도의 평균.", grid: GRID, best, rows }, null, 1) + "\n");
