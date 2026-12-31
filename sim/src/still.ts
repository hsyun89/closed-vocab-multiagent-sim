// 사후 진단: 블로커가 아무도 맡지 않고 제자리에 서 있으면 칸이 어떻게 되는가 (배정의 천장이 "가만히 서 있기"를 고르는 것을 보고 추가).
// N14a의 표에 사후로 더한 두 줄을 내는 도구. 사용법: node src/still.ts
import { fileURLToPath } from "node:url";
import { loadLimits } from "./sim.ts";
import { laneArg } from "./lane.ts";
import { assignSchemeBlocks, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, NO_EDGE, simulateRun, type RunInput } from "./run.ts";
import { runInputOf } from "./runplay.ts";
import { rng } from "./protection.ts";
import { buildDefense, CONCEPTS, DEFENSE_BUNDLE, FORMATIONS, runPlayOf } from "./bundle.ts";
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(fileURLToPath(new URL("../../params/l0_kinematics.json", import.meta.url))), rule = { ...DEFAULT_RUN_RULE, ...(process.argv.includes("--no-edge") ? NO_EDGE : {}), ...laneArg() };
const loss = (inp: RunInput) => { let n = 0; for (let k = 0; k < 300; k++) if (simulateRun(inp, rule, 12, rng(7919 + k)).gain <= 0) n++; return n / 300; };
const ok = (x: number) => x >= 0.05 && x <= 0.3, tot = { still: 0, line: 0, n: 0 };
for (const f of FORMATIONS) for (const c of CONCEPTS) { const play = runPlayOf(c, f); for (const d of DEFENSE_BUNDLE.filter((x) => !x.heldOut)) {
  const { input, blockers } = runInputOf(play, buildDefense(d, play, SETUP), { setup: SETUP, limits: LIMITS, schemeBlocking: true });
  const start = assignSchemeBlocks(input.blockers.map((b) => ({ pos: b.pos, role: b.role ?? { scheme: "man", dir: 1 } })), input.defenders.map((q) => ({ pos: q.pos, cls: q.cls })), DEFAULT_SCHEME_RULE).map((s) => s.target);
  const a = loss({ ...input, fixedTargets: start.map(() => -1) }), b = loss({ ...input, fixedTargets: start.map((t, i) => (["C", "G", "T"].includes(blockers[i].position) ? -1 : t)) });
  tot.n++; if (!ok(a)) tot.still++; if (!ok(b)) tot.line++;
  console.log(`${f.padEnd(14)} ${c.name.padEnd(13)} ${d.id.padEnd(4)} 모두 제자리 ${(100 * a).toFixed(0).padStart(3)}%  라인맨만 제자리 ${(100 * b).toFixed(0).padStart(3)}%`);
} }
console.log(`칸 ${tot.n}. 실패: 모두 제자리 ${tot.still}, 라인맨 다섯만 제자리 ${tot.line}`);
