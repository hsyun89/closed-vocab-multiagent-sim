// 예제 조합마다: 누가 처음 접촉하고 누가 쓰러뜨리는가, 그 수비수는 누가 맡았는가, 붙어 있었는가. (lib/의 계측한 사본을 쓴다. 스위치가 꺼져 있으면 원본과 같은 결과)
// 사용법 (sim/에서): node ../review_scripts/ex_diag.ts [N=1000] [--check] [--only=power:cover3] [스위치들]
//   --engage-assigned  자기를 맡은 블로커와만 붙는다        --carry-assigned  자기를 맡은 블로커에게만 밀린다
//   --carry=x  blockCarry      --front-delay=x  수비 라인의 readDelay      --lead=x  수비 라인의 leadGain    --front-speed=x  수비 라인의 pursuitSpeed
//   --hold=LE,RE  그 수비수는 핸드오프까지 서 있는다   --engaged-speed=x    --shed=x   --zoneBack=x --zoneFront=x --pullSpeed=x --downWin=x (스킴 값)
import { fileURLToPath } from "node:url";
import { loadLimits } from "../sim/src/sim.ts";
import { simulateRunPlay as origRun } from "../sim/src/runplay.ts";
import { simulateRunPlay } from "./lib/runplay.ts";
import { DBG, DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE } from "./lib/run.ts";
import { loadPlay } from "../sim/src/validate.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root));
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits(file("params/l0_kinematics.json"));
const arg = (k: string) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? a.slice(k.length + 3) : undefined; };
const N = Number(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : 1000);
let rule = { ...DEFAULT_RUN_RULE }, sr: any = { ...DEFAULT_SCHEME_RULE };
if (arg("carry")) rule.blockCarry = +arg("carry")!;
if (arg("engaged-speed")) rule.engagedSpeed = +arg("engaged-speed")!;
if (arg("shed")) rule.shedRate = +arg("shed")!;
if (arg("lead")) rule = { ...rule, leadGain: { ...rule.leadGain, front: +arg("lead")! } };
if (arg("front-speed")) rule = { ...rule, pursuitSpeed: { ...rule.pursuitSpeed, front: +arg("front-speed")! } };
if (arg("front-delay")) DBG.frontDelay = +arg("front-delay")!;
for (const k of ["zoneBack", "zoneFront", "pullSpeed", "downWin", "pullMeet", "pullPast", "zoneTrack", "lineDepth"]) if (arg(k)) sr[k] = +arg(k)!;
if (process.argv.includes("--engage-assigned")) DBG.engageAssignedOnly = true;
if (process.argv.includes("--carry-assigned")) DBG.carryAssignedOnly = true;
if (arg("zone2Back")) DBG.zone2Back = +arg("zone2Back")!;
if (arg("gapTackleReach")) DBG.gapTackleReach = +arg("gapTackleReach")!;
const allMan = process.argv.includes("--man"); // 모든 블록 임무를 man으로 (이전 규칙)
const hold = arg("hold")?.split(",") ?? [];
const only = arg("only");
const quiet = process.argv.includes("--quiet");
for (const o of ["inside_zone", "outside_zone", "power"]) for (const d of ["cover3", "cover2", "man_free"]) {
  if (only && only !== `${o}:${d}`) continue;
  const P = loadPlay(file(`examples/${o}.json`)), D = loadPlay(file(`examples/defense_${d}.json`));
  if (allMan) for (const a of P.assignments) if (a.task.kind === "block") { (a.task as any).scheme = "man"; (a.task as any).direction = "none"; }
  if (process.argv.includes("--te")) { // 슬롯 리시버 Y를 오른쪽 태클 옆의 타이트엔드로 바꾸고 라인과 같은 스킴으로 막게 한다
    const y = P.formation.players.find((p) => p.slot === "Y")!; y.position = "TE"; y.align = { anchor: "slot", anchorSlot: "RT", dx: 1.5, dy: 0 } as any;
    const line = P.assignments.find((a) => a.slot === "RT")!.task as any; P.assignments.find((a) => a.slot === "Y")!.task = { kind: "block", scheme: line.scheme, direction: line.direction } as any; }
  if (arg("move")) for (const m of arg("move")!.split(",")) { const [sl, dx] = m.split(":"); (D.formation.players.find((p) => p.slot === sl)!.align as any).dx = +dx; } // 수비수의 정렬 dx를 바꾼다 (예: --move=RE:4.9)
  const dslots = D.formation.players.map((p) => p.slot);
  DBG.holdUntilHandoff = hold.length ? new Set(hold.map((s) => dslots.indexOf(s))) : undefined;
  const g: number[] = []; let lossN = 0; const first: Record<string, number> = {}, tack: Record<string, number> = {}, lossTack: Record<string, number> = {};
  let cT = 0, cY = 0, cN = 0, lossUnblockedAtSnap = 0, lossNeverEngaged = 0, lossShed = 0; const cx: number[] = [], ct: number[] = [], cy: number[] = [];
  let planStart = ""; const TR: Record<string, { n: number; x: number; y: number }> = {};
  for (let k = 0; k < N; k++) {
    const opt = { setup: SETUP, duration: 12, limits: LIMITS, seed: 7919 + k, runRule: rule, schemeRule: sr };
    const r = simulateRunPlay(P, D, opt);
    if (process.argv.includes("--check")) { const r0 = origRun(P, D, opt); if (r0.gain !== r.gain || r0.endTime !== r.endTime) throw new Error(`계측한 사본이 원본과 다름: ${o} ${d} seed ${k}`); }
    g.push(r.gain);
    if (arg("trace")) { for (const tt of [1.3, 2.0, 3.0, 4.0]) for (const sl of arg("trace")!.split(",")) { const tr = [...r.players, ...r.defenders].find((x) => x.slot === sl)!; const f = tr.frames[Math.round(tt / 0.1)]; if (r.endTime >= tt && f) { const key = `${tt}|${sl}`; const e = (TR[key] ??= { n: 0, x: 0, y: 0 }); e.n++; e.x += f.pos.x - SETUP.ballX; e.y += f.pos.y - SETUP.losY; } } }
    const dbg = r.dbg!;
    if (k === 0) planStart = r.blockerSlots!.map((s, i) => `${s}${r.roles!.get(s)!.pull ? "(pull)" : ""}→${dbg.planStart[i] < 0 ? "-" : dslots[dbg.planStart[i]]}`).join(" ");
    const fc = (dbg.firstContactBy ?? []).map((i) => dslots[i]).join("+") || "none"; first[fc] = (first[fc] ?? 0) + 1;
    if (r.contactTime !== undefined) { cN++; cT += r.contactTime; cY += r.contactGain!; ct.push(r.contactTime); cy.push(r.contactGain!); cx.push(dbg.carrierAtContact!.x - SETUP.ballX); }
    if (r.gain <= 0) {
      lossN++;
      const tb = dbg.tackledBy ?? [];
      const name = tb.map((i) => dslots[i]).join("+") || r.ended; lossTack[name] = (lossTack[name] ?? 0) + 1;
      // 손실 런의 첫 접촉 수비수: 스냅 때 아무도 맡지 않았는가, 한 번도 붙지 않았는가, 벗겨 내고 왔는가
      const f = dbg.firstContactBy ?? [];
      if (f.length && f.every((i) => !dbg.planStart.includes(i))) lossUnblockedAtSnap++;
      if (f.length && f.every((i) => dbg.engagedTime[i] === 0)) lossNeverEngaged++;
      if (f.length && f.some((i) => dbg.freed[i])) lossShed++;
    }
  }
  const m = g.reduce((a, b) => a + b, 0) / N, top = (o2: Record<string, number>, n: number, tot: number) => Object.entries(o2).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${(100 * v / tot).toFixed(0)}%`).join(", ");
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  console.log(`${o.padEnd(13)} ${d.padEnd(9)} mean ${m.toFixed(2)}  loss<=0 ${(100 * lossN / N).toFixed(1)}%`);
  if (arg("trace")) for (const tt of [1.3, 2.0, 3.0, 4.0]) console.log(`     t=${tt}s (plays still alive: ${TR[`${tt}|${arg("trace")!.split(",")[0]}`]?.n ?? 0}): ` + arg("trace")!.split(",").map((sl) => { const e = TR[`${tt}|${sl}`]; return e ? `${sl} (${(e.x / e.n).toFixed(1)}, ${(e.y / e.n).toFixed(1)})` : `${sl} -`; }).join("  "));
  if (quiet) continue;
  console.log(`     blocks at snap: ${planStart}`);
  console.log(`     first contact: median t ${med(ct)?.toFixed(2)}s, depth ${med(cy)?.toFixed(1)} yd, x ${med(cx)?.toFixed(1)} from ball;  by: ${top(first, 4, N)}`);
  console.log(`     in the ${lossN} loss runs: tackled by ${top(lossTack, 4, lossN)};  first-contact defender unassigned at snap ${(100 * lossUnblockedAtSnap / Math.max(1, lossN)).toFixed(0)}%, never engaged ${(100 * lossNeverEngaged / Math.max(1, lossN)).toFixed(0)}%, had shed a block ${(100 * lossShed / Math.max(1, lossN)).toFixed(0)}%`);
}
