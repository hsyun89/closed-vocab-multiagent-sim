// 의도 시험 전부를 여러 프로세스로 나누어 돌리고, 기록(params/intent_tests.json)과 한 글자씩 견준다. 시험을 빼지 않는다: 27개와 X1~X4가 모두 있어야 끝난다.
// 사용법: node src/intent_parts.ts [--jobs=8] [--seed-base=7919] [--no-drop-kinds | --no-rollout] [--box-back[=읽기,추격|depth]] [--lane=off|inside|pick:…] [--reach=until,speed | --wide-zone=track,flow] [--write]   (--write: 기록을 새로 쓴다. 시드 묶음이 7919일 때만)
// 조각 하나의 메모리는 1GB 안쪽이라 jobs 8이면 8GB쯤이다 (한 프로세스로 모두 돌리면 4GB).
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildTests, r10Gains, r10Verdict, writeRecord, x4Cell, x4Verdict, type TestResult } from "./intent.ts";
import { DEFAULT_ENGINE, ruleEngine } from "./engine.ts";
import { dropArg } from "./dropkinds.ts";
import { boxBackArg, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, reachArg } from "./run.ts";
import { laneArg } from "./lane.ts";

const arg = (n: string) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), BASE = +(arg("seed-base") ?? 7919), part = arg("part"), me = fileURLToPath(import.meta.url), DROP = dropArg(), RUN = { ...boxBackArg(), ...laneArg() }, SCHEME = reachArg(), OWN = DROP === undefined && !Object.keys(RUN).length && !Object.keys(SCHEME).length, ENGINE = OWN ? DEFAULT_ENGINE : ruleEngine({ ...(DROP === undefined ? {} : { dropKinds: DROP }), ...(Object.keys(RUN).length ? { runRule: { ...DEFAULT_RUN_RULE, ...RUN } } : {}), ...(Object.keys(SCHEME).length ? { schemeRule: { ...DEFAULT_SCHEME_RULE, ...SCHEME } } : {}) }), FLAGS = process.argv.filter((a) => a === "--no-drop-kinds" || a === "--no-rollout" || a.startsWith("--box-back") || a === "--no-box-back" || a.startsWith("--lane=") || a === "--no-lane" || a.startsWith("--reach=") || a.startsWith("--wide-zone=") || a === "--no-reach");
const R10_CHUNKS = 4, R10_N = 400;
if (part) { // 자식: 조각 하나를 돌려 JSON 한 줄을 낸다
  const [kind, x] = part.split(":");
  let out: unknown;
  if (kind === "x4") out = x4Cell(ENGINE, BASE, +x);
  else if (kind === "r10") out = r10Gains(ENGINE, BASE, (+x * R10_N) / R10_CHUNKS, ((+x + 1) * R10_N) / R10_CHUNKS);
  else { const t = buildTests(ENGINE, BASE), ids = x.split(","); out = [...t.intent, ...t.postHoc].filter((q) => ids.includes(q.id)).map((q) => ({ id: q.id, title: q.title, ...q.run() })); }
  process.stdout.write(JSON.stringify(out));
} else {
  const all = buildTests(), order = [...all.intent, ...all.postHoc].map((t) => t.id);
  const groups = ["R1", "R2,R11", "R3,R4", "R5,R8", "R6,R7", "R9", "X1", "X2", "X3", "P1,P2,P7", "P3,P9,D1,D2", "P4,P5", "P6,Y1,Y2", "P8,P10,P11,D3"];
  const parts = [...Array.from({ length: 9 }, (_, c) => `x4:${c}`), ...Array.from({ length: R10_CHUNKS }, (_, c) => `r10:${c}`), ...groups.map((g) => `t:${g}`)], got = new Map<string, any>();
  let next = 0;
  const work = async (): Promise<void> => { while (next < parts.length) { const p = parts[next++]; got.set(p, JSON.parse(await new Promise<string>((ok, no) => execFile(process.execPath, [me, `--part=${p}`, `--seed-base=${BASE}`, ...FLAGS], { maxBuffer: 1 << 28 }, (e, o, err) => (e ? no(new Error(`조각 ${p}이(가) 죽음: ${e.message}\n${err}`)) : ok(o)))))); } };
  await Promise.all(Array.from({ length: +(arg("jobs") ?? 8) }, work));
  const title = new Map([...all.intent, ...all.postHoc].map((t) => [t.id, t.title])), res = new Map<string, TestResult>(groups.flatMap((g) => got.get(`t:${g}`) as TestResult[]).map((r) => [r.id, r]));
  res.set("R10", { id: "R10", title: title.get("R10")!, ...r10Verdict(Array.from({ length: R10_CHUNKS }, (_, c) => got.get(`r10:${c}`)).flat()) });
  res.set("X4", { id: "X4", title: title.get("X4")!, ...x4Verdict(Array.from({ length: 9 }, (_, c) => got.get(`x4:${c}`))) });
  const missing = order.filter((id) => !res.has(id)); if (missing.length || res.size !== order.length) throw new Error(`돌지 않은 시험: ${missing.join(", ")}`);
  const old = JSON.parse(readFileSync(new URL("../../params/intent_tests.json", import.meta.url), "utf8")), was = new Map<string, TestResult>([...old.tests, ...old.post_hoc.tests].map((r: TestResult) => [r.id, r]));
  const mine = order.map((id) => res.get(id)!), main = mine.filter((r) => !r.id.startsWith("X")), post = mine.filter((r) => r.id.startsWith("X"));
  for (const r of mine) { const w = was.get(r.id)!, same = JSON.stringify(w) === JSON.stringify(r); console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id.padEnd(4)} ${r.title}  →  ${r.measured}${same ? "" : `   [기록과 다름: ${w.pass ? "PASS" : "FAIL"} ${w.measured}]`}`); }
  console.log(`\n${main.filter((r) => r.pass).length} / ${main.length} 통과, 사후 추가 ${post.filter((r) => r.pass).length} / ${post.length}. 기록과 다른 것 ${mine.filter((r) => JSON.stringify(was.get(r.id)) !== JSON.stringify(r)).map((r) => r.id).join(", ") || "없음"}`);
  if (process.argv.includes("--write") && BASE === 7919 && OWN) writeRecord(main, post);
}
