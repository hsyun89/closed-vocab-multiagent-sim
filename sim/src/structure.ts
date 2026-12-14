// 얽힘의 "구조" 측정: 어느 부품이 어느 상태를 읽고 쓰는가의 표에서 의존 행렬과 전파 비용을 낸다 (docs/entanglement.md 2절).
// 표는 코드를 읽고 손으로 적은 것이다. 코드를 고치면 이 표도 고친다. 사용법: node src/structure.ts
export interface Part { name: string; reads: string[]; writes: string[] }
// 런 쪽 (run.ts의 simulateRun 한 걸음): 모든 부품이 같은 걸음 안에서 서로의 상태를 읽는다
export const RUN_PARTS: Part[] = [
  { name: "볼캐리어의 길", reads: ["볼캐리어", "수비수", "붙음", "접촉"], writes: ["볼캐리어"] },                  // chooseHeading, stepCarrier (접촉 중이면 느려진다)
  { name: "수비수의 추격", reads: ["볼캐리어", "수비수", "붙음"], writes: ["수비수"] },                              // stepRunDefender의 겨냥과 속도
  { name: "블록에 붙기와 벗기", reads: ["수비수", "블로커", "벗음"], writes: ["붙음", "벗음", "수비수"] },            // engaged, shedAfter, blockCarry(수비수를 민다)
  { name: "가까운 수비수 막기", reads: ["블로커", "수비수", "볼캐리어", "배정"], writes: ["블로커", "배정"] },         // assignRunBlocks, stepRunBlocker
  { name: "스킴대로 막기", reads: ["블로커", "수비수", "볼캐리어", "배정"], writes: ["블로커", "배정"] },              // assignSchemeBlocks, stepSchemeBlocker
  { name: "접촉과 태클", reads: ["볼캐리어", "수비수", "붙음"], writes: ["접촉", "끝"] },
];
// 패스 쪽 (passplay.ts): 앞에서 만든 궤적을 뒤의 부품이 받아 쓴다
export const PASS_PARTS: Part[] = [
  { name: "루트 달리기", reads: [], writes: ["리시버"] },
  { name: "QB 드롭", reads: [], writes: ["QB"] },
  { name: "대인 커버", reads: ["리시버"], writes: ["커버 수비수"] },
  { name: "지역 커버", reads: ["리시버"], writes: ["커버 수비수"] },
  { name: "러시와 프로텍션", reads: ["QB"], writes: ["러셔", "패스 블로커", "압박"] },
  { name: "QB의 읽기", reads: ["리시버", "QB", "커버 수비수", "압박", "공 뒤의 수비수"], writes: ["던짐"] },         // 던지기 전에 공이 뜬 뒤의 수비수 움직임을 미리 내다본다
  { name: "공에 대한 반응", reads: ["커버 수비수", "던짐", "리시버"], writes: ["공 뒤의 수비수", "커버 수비수"] },
  { name: "패스의 결과", reads: ["공 뒤의 수비수", "리시버", "던짐"], writes: ["결과"] },
];
/** A[i][j] = 1: 부품 i가 부품 j가 쓰는 상태를 읽는다 (i ≠ j). */
export function dependence(parts: Part[]): number[][] { return parts.map((a, i) => parts.map((b, j) => (i !== j && a.reads.some((s) => b.writes.includes(s)) ? 1 : 0))); }
/** 가시성 행렬 V = [Σ A^n > 0] (n = 0 포함), 전파 비용 = V의 밀도 (MacCormack 등 2006). */
export function visibility(A: number[][]): number[][] {
  const n = A.length, V = A.map((r, i) => r.map((x, j) => (i === j || x ? 1 : 0)));
  for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (V[i][k] && V[k][j]) V[i][j] = 1;
  return V;
}
export function structureOf(parts: Part[]) {
  const A = dependence(parts), V = visibility(A), n = parts.length;
  const K = A.map((r) => r.reduce((s, x) => s + x, 0)), fanIn = parts.map((_, j) => A.reduce((s, r) => s + r[j], 0));
  // 순환 묶음: 서로를 (직간접으로) 읽는 부품들. 가장 큰 것이 Core (Baldwin 등 2014)
  const cyc = parts.map((_, i) => parts.map((_, j) => j).filter((j) => V[i][j] && V[j][i]));
  const core = cyc.reduce((m, c) => (c.length > m.length ? c : m), [] as number[]);
  return { A, V, K, fanIn, propagationCost: +(V.flat().reduce((s, x) => s + x, 0) / (n * n)).toFixed(3), core: core.length > 1 ? core.map((i) => parts[i].name) : [] };
}
if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/structure.ts")) for (const [title, parts] of [["런 쪽", RUN_PARTS], ["패스 쪽", PASS_PARTS]] as const) {
  const s = structureOf(parts);
  console.log(`\n${title}: 부품 ${parts.length}개, 전파 비용 ${s.propagationCost}, 가장 큰 순환 묶음 ${s.core.length}개 ${s.core.length ? `(${s.core.join(", ")})` : ""}`);
  parts.forEach((p, i) => console.log(`  ${p.name.padEnd(12)} 읽는 다른 부품 K=${s.K[i]}  이 부품을 읽는 부품 ${s.fanIn[i]}  읽는 상대: ${parts.filter((_, j) => s.A[i][j]).map((q) => q.name).join(", ") || "없음"}`));
}
