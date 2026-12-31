// 패스 플레이 한 번을 스냅부터 공 도착까지, 성공한 패스는 잡은 뒤의 끝까지(aftercatch.ts, N39) 실행한다: 공격 작전과 수비 작전(둘 다 schema/play.schema.json 형식)을 받는다.
// seed가 없으면 결정론적이고, 있으면 블로커가 뚫리는 일과 패스의 결과가 그 시드대로 정해진다.
import type { PassTask, Play, Vec } from "./types.ts";
import { followPath, POSITION_GROUP, simulate, type Frame, type PlayerTrace, type SimOptions, type SimResult } from "./sim.ts";
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { DEFAULT_ZONE_RULE, playZoneTeam, ZONE_ROLES, type ZoneRule } from "./zone.ts";
import { ballRuleFor, breakOnBall, DEFAULT_BALL_RULE, type BallRule } from "./ballreact.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { resolveDefense } from "./defense.ts";
import { breakTime, interceptionProbability, completionProbability, decideRead, DEFAULT_QB_RULE, airTime, RUN_UP, unpassed, type DropKind, type QbRule, type ReadDecision } from "./qb.ts";
import { assignBlockers, DEFAULT_RUSH_RULE, drawShedAfter, rng, stepRush, type Blocker, type RushClass, type RushRule, type Rusher } from "./protection.ts";
import { DEFAULT_AFTER_CATCH, simulateAfterCatch, type AfterCatchOutcome, type AfterCatchRule, type Body } from "./aftercatch.ts";
import type { DefClass } from "./run.ts";
import { NFL_FIELD } from "./field.ts";
import { DEFAULT_DROP_KINDS, DEFAULT_FAKE_RULE, dropFrames, dropKind, fakeClass, HOT_RUSHER, hotTarget, type DropKinds, type FakeRule } from "./dropkinds.ts";

export interface PassOutcome {
  target: string; reason: "open" | "last_read" | "pressure";
  throwTime: number; arriveTime: number; aim: Vec; airYards: number;
  separationAtThrow: number; separationAtArrival: number; predictedSeparation: number; // QB가 던질 때 예상한 도착 순간의 거리
  interceptionProbability: number; result?: "complete" | "incomplete" | "intercepted"; // result는 seed가 있을 때만 정해진다
  catchable: boolean; completionProbability: number;
}
export interface PassPlayResult extends SimResult {
  defenders: PlayerTrace[]; rushers: PlayerTrace[]; ball: Frame[]; setTime: number; pass?: PassOutcome;
  pressureTime?: number;                 // 러셔가 처음 압박 거리 안으로 들어온 시각
  sack?: { t: number; by: string };      // 던지기 전에 러셔가 QB에 닿음
  beaten: string[];                      // 블로커를 벗겨 낸 러셔
  reads: { t: number; looking: string }[];
  /** 성공한 패스의 잡은 뒤 (N39). seed가 있을 때만. yards는 도착한 자리부터의 전진, gain은 스크리미지 라인부터 얻은 야드. 위의 궤적들(players, defenders, rushers)은 도착 뒤에도 예전 그대로이고, 잡은 뒤의 궤적은 여기에만 있다 (좌표는 스크리미지 라인이 y = 0). */
  afterCatch?: AfterCatchOutcome & { gain: number };
}
/** seed를 주면 러셔가 블로커를 벗겨 내는 일이 그 시드대로 일어난다. 없으면 블로커가 끝까지 버틴다. */
export interface PassPlayOptions extends SimOptions { manRule?: ManRule; zoneRule?: ZoneRule; ballRule?: BallRule; qbRule?: QbRule; rushRule?: RushRule; seed?: number;
  afterCatchRule?: AfterCatchRule | false; // false면 잡은 뒤를 돌리지 않는다
  inBounds?: number | false; // 루트를 뛰는 선수를 사이드라인과 엔드라인에서 이만큼 안쪽에 둔다 (야드. N41). 없으면 DEFAULT_IN_BOUNDS, false면 밖으로도 나간다 (N45까지의 엔진)
  dropKinds?: DropKinds | false; // 롤아웃과 플레이 액션의 쿼터백의 길, 플레이 액션에 끌려 올라오는 수비수, 핫 리드 (N54). 없으면 DEFAULT_DROP_KINDS(모두 켬), false면 N53까지처럼 읽지 않는다 (모두 5step, 핫 리드 없음)
  fakeRule?: FakeRule;           // 플레이 액션에 끌려 올라오는 정도
  goalY?: number }                         // 골라인 (필드 좌표). 없으면 터치다운이 없다

export const DEFAULT_IN_BOUNDS = 1;
const DT = 0.1;
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export function simulatePassPlay(play: Play, defense: Play, opt: PassPlayOptions): PassPlayResult {
  const qbRule = opt.qbRule ?? DEFAULT_QB_RULE, manRule = opt.manRule ?? DEFAULT_MAN_RULE;
  const base = simulate(play, { ...opt, dt: 0.02, recordEvery: 5 });
  const n = base.players[0].frames.length;
  const trace = (slot: string) => {
    const p = base.players.find((q) => q.slot === slot);
    if (!p) throw new Error(`작전에 없는 선수: ${slot}`);
    return p;
  };

  const inBounds = opt.inBounds ?? DEFAULT_IN_BOUNDS;
  if (inBounds !== false) {
    const m = inBounds, top = opt.goalY === undefined ? Infinity : opt.goalY + 10 - m, runs = new Set(play.assignments.filter((a) => a.task.kind === "route").map((a) => a.slot));
    for (const p of base.players) if (runs.has(p.slot)) p.frames = p.frames.map((f, i, all) => {
      const cut = (q: Vec): Vec => ({ x: Math.min(NFL_FIELD.width - m, Math.max(m, q.x)), y: Math.min(top, q.y) }), pos = cut(f.pos);
      return pos.x === f.pos.x && pos.y === f.pos.y ? f : { ...f, pos, speed: i ? dist(pos, cut(all[i - 1].pos)) / DT : f.speed };
    });
  }

  // QB 드롭백: 곧장 뒤로 물러나 멈춘다
  const qbAssign = play.assignments.find((a) => a.task.kind === "pass");
  if (!qbAssign) throw new Error("패스 임무(kind: pass)가 있는 선수가 없다");
  const task = qbAssign.task as PassTask, qb = trace(qbAssign.slot);
  const q0 = qb.frames[0].pos, startDepth = opt.setup.losY - q0.y;
  const style = startDepth >= qbRule.shotgunMinDepth ? "shotgun" : "underCenter";
  // 이 공격 대형에 맞춰 푼 수비 (누가 누구를 맡고 어디에 서는지)
  const D = resolveDefense(defense, play, new Map(base.players.map((p) => [p.slot, p.frames[0].pos])), opt.setup);
  const kinds = opt.dropKinds === false ? undefined : opt.dropKinds ?? DEFAULT_DROP_KINDS, named = dropKind(task.drop), curve = named && kinds?.[named.kind]?.[style], blockSlots = play.assignments.filter((a) => a.task.kind === "block").map((a) => a.slot);
  // 핫 리드 (N54): 맡을 사람이 없는 러셔가 있으면 퀵 드롭을 하고 핫 리드만 본다
  const hot = kinds && hotTarget(task, D.rushers.length, blockSlots.length), hotPressure = kinds && task.hotRead?.trigger === "pressure_time" ? task.hotRead.target : undefined;
  for (const s of kinds && task.hotRead?.target ? [task.hotRead.target] : []) if (play.assignments.find((a) => a.slot === s)?.task.kind !== "route") throw new Error(`핫 리드 ${s}에게 루트가 없다`);
  // 드롭의 종류를 모르는 이름과, 읽지 않기로 한 롤아웃과 플레이 액션은 5step으로 본다
  const kind = hot ? "quick" : (["quick", "3step", "5step", "7step"].includes(task.drop) ? task.drop : "5step") as DropKind;
  const depth = Math.max(startDepth + 0.5, qbRule.dropDepth[style][kind]);
  const qbGroup = POSITION_GROUP[qb.position];
  qb.route = { points: [q0, { x: q0.x, y: opt.setup.losY - depth }], stopAtEnd: true, openEnd: false };
  qb.label = `${task.drop} drop`;
  qb.frames = followPath(qb.route,
    opt.limits[qbGroup], qbRule.dropEffort[style], opt.duration, 0.02, 5);
  const moved = qb.frames.findIndex((f) => f.speed > 0.5);
  const setIdx = qb.frames.findIndex((f, i) => i > moved && moved >= 0 && f.speed === 0);
  let setTime = setIdx >= 0 ? qb.frames[setIdx].t : opt.duration;
  if (curve && !hot) { // 플레이 액션과 롤아웃: 실제에서 잰 길 (N54)
    qb.frames = dropFrames(curve, named!.side, q0, opt.duration, DT); qb.route = { points: [q0, { ...qb.frames[qb.frames.length - 1].pos }], stopAtEnd: true, openEnd: false };
    setTime = curve.readFrom;
  }

  const limOf = (position: string) => {
    const group = POSITION_GROUP[position];
    if (!group || !opt.limits[group]) throw new Error(`운동 파라미터가 없는 포지션: ${position}`);
    return opt.limits[group];
  };
  const toTrace = (slot: string, position: string, label: string, pos: Vec[]): PlayerTrace =>
    ({ slot, position, label, frames: pos.map((p, i) => ({ t: +(i * DT).toFixed(3), pos: p, speed: i ? dist(p, pos[i - 1]) / DT : 0 })) });
  // 대인 수비수: 맡은 선수의 궤적을 따라간다
  const defenders: PlayerTrace[] = D.man.map((d) =>
    toTrace(d.slot, d.position, `man on ${d.covers}`, coverReceiver(trace(d.covers).frames.map((f) => f.pos), d.start, limOf(d.position), manRule, opt.setup.ballX)));
  // 지역 수비수: 자기 구역으로 내려가며 구역에 들어온 리시버에 반응한다
  const recs = play.assignments.filter((a) => a.task.kind === "route").map((a) => trace(a.slot).frames.map((f) => f.pos));
  const origin = { x: opt.setup.ballX, y: opt.setup.losY };
  const zoneRoles = D.zone.map((d) => {
    const role = ZONE_ROLES[d.coverage]?.[d.role];
    if (!role) throw new Error(`${d.coverage}에 없는 구역: ${d.role}`);
    const fc = task.drop === "play_action" && kinds && !hot ? fakeClass(d.role) : undefined;
    return { start: d.start, role, lim: limOf(d.position), ...(fc ? { fake: (opt.fakeRule ?? DEFAULT_FAKE_RULE)[fc] } : {}) };
  });
  playZoneTeam(recs, zoneRoles, origin, opt.zoneRule ?? DEFAULT_ZONE_RULE).forEach((path, i) => defenders.push(toTrace(D.zone[i].slot, D.zone[i].position, D.zone[i].role, path)));
  // 공이 slot에게 i번째 프레임에 던져진다면: 도착 프레임, 도착점, 공에 반응한 수비수들의 궤적, 도착 순간의 거리
  const ballRule = opt.ballRule ?? DEFAULT_BALL_RULE;
  const outOfField = (p: Vec) => !!qbRule.fieldCheck && (p.x <= 0 || p.x >= NFL_FIELD.width || (opt.goalY !== undefined && p.y >= opt.goalY + 10));
  const project = (slot: string, i: number) => {
    const rec = trace(slot).frames, from = qb.frames[i].pos;
    let j = Math.min(n - 1, i + 1);
    for (let k = 0; k < 5; k++) j = Math.min(n - 1, i + Math.max(1, Math.round(airTime(dist(from, rec[j].pos), qbRule) / DT)));
    const aim = rec[j].pos;
    const paths = defenders.map((d, m) => {
      const p = d.frames[i].pos, q = d.frames[Math.max(0, i - 1)].pos;
      return breakOnBall(p, { x: (p.x - q.x) / DT, y: (p.y - q.y) / DT }, aim, j - i, opt.limits[POSITION_GROUP[d.position]], ballRuleFor(ballRule, m < D.man.length), (k) => d.frames[Math.min(n - 1, i + k)].pos, undefined, rec[i].pos);
    });
    const guess = qbRule.foresee === "drift" ? defenders.map((d) => { const p = d.frames[i].pos, q = d.frames[Math.max(0, i - 1)].pos; return { x: p.x + (p.x - q.x) * (j - i), y: p.y + (p.y - q.y) * (j - i) }; }) : paths.map((p) => p[p.length - 1]);
    const far = guess.map((p) => dist(p, aim)), near = far.indexOf(Math.min(...far)); // defenders는 대인 수비수가 먼저, 그다음이 지역 수비수
    const runUp = near >= D.man.length && (aim.y - rec[j - 1].pos.y) / DT > RUN_UP[0];
    return { j, aim, paths, out: outOfField(aim), separation: Math.min(Infinity, ...far), runUp, man: near >= 0 && near < D.man.length };
  };
  /** 수비수의 반응이 QB가 내다본 것과 다르게 되는 몫 (reactScatter). 난수의 줄기를 따로 쓴다 */
  const scatter = (foreseen: Vec[][], aim: Vec, i: number, j: number, target: Vec): Vec[][] => {
    const u = rng((opt.seed! ^ 0x3c6ef372) >>> 0), s = qbRule.reactScatter! * (j - i) * DT;
    return defenders.map((d, m) => scatterPath(d.frames.map((f) => f.pos), POSITION_GROUP[d.position], foreseen[m], aim, i, j, s, u, target, ballRuleFor(ballRule, m < D.man.length)));
  };
  const scatterPath = (frames: Vec[], group: string, foreseen: Vec[], aim: Vec, i: number, j: number, s: number, u: () => number, target: Vec, own: BallRule): Vec[] => {
    const r = s * Math.sqrt(-2 * Math.log(1 - u())), a = 2 * Math.PI * u(), p = frames[i], q = frames[Math.max(0, i - 1)];
    if (dist(p, aim) > ballRule.breakRange) return foreseen;
    return breakOnBall(p, { x: (p.x - q.x) / DT, y: (p.y - q.y) / DT }, { x: aim.x + r * Math.cos(a), y: aim.y + r * Math.sin(a) }, j - i, opt.limits[group], { ...own, breakRange: Infinity }, (k) => frames[Math.min(n - 1, i + k)], undefined, target);
  };
  const separation = (slot: string, i: number) => Math.min(...defenders.map((d) => dist(d.frames[i].pos, trace(slot).frames[i].pos)));

  // 패스 러시와 프로텍션: 블록 임무(pass_pro)를 받은 선수가 러셔를 한 명씩 맡는다
  const rushRule = opt.rushRule ?? DEFAULT_RUSH_RULE;
  const specs = D.rushers;
  const blockerTraces = blockSlots.map((sl) => trace(sl));
  const rushCls = (pos: string): RushClass => (POSITION_GROUP[pos] === "DL" ? "interior" : POSITION_GROUP[pos] === "EDGE" ? "edge" : "other");
  const rStart = specs.map((r) => r.start);
  const plan = assignBlockers(rStart, blockerTraces.map((b) => b.frames[0].pos));
  const random = opt.seed === undefined ? undefined : rng(opt.seed);
  const rs: Rusher[] = specs.map((r, i) => {
    const cls = rushCls(r.position);
    return { pos: { ...rStart[i] }, vel: { x: 0, y: 0 }, cls, lim: limOf(r.position), blockers: plan[i], shedAfter: random ? drawShedAfter(cls, rushRule, random) : undefined };
  });
  const bs: Blocker[] = blockerTraces.map((b) => ({ pos: { ...b.frames[0].pos }, vel: { x: 0, y: 0 }, lim: opt.limits[POSITION_GROUP[b.position]] }));
  const rushers: PlayerTrace[] = specs.map((r, i) => ({ slot: r.slot, position: r.position, label: "pass rush", frames: [{ t: 0, pos: { ...rStart[i] }, speed: 0 }] }));
  const active = new Set(plan.flat());
  blockerTraces.forEach((b, i) => { if (active.has(i)) b.frames = [b.frames[0]]; });
  for (let i = 1; i < n; i++) {
    const a = qb.frames[i - 1].pos, b = qb.frames[i].pos;
    for (let j = 1; j <= 5; j++) stepRush(rs, bs, { x: a.x + ((b.x - a.x) * j) / 5, y: a.y + ((b.y - a.y) * j) / 5 }, rushRule, 0.02);
    const t = +(i * DT).toFixed(3);
    rs.forEach((r, k) => rushers[k].frames.push({ t, pos: { ...r.pos }, speed: Math.hypot(r.vel.x, r.vel.y) }));
    blockerTraces.forEach((bt, k) => { if (active.has(k)) bt.frames.push({ t, pos: { ...bs[k].pos }, speed: Math.hypot(bs[k].vel.x, bs[k].vel.y) }); });
  }
  const nearestRusher = (i: number) => rushers.reduce((m, r) => { const d = dist(r.frames[i].pos, qb.frames[i].pos); return d < m.d ? { d, slot: r.slot } : m; }, { d: Infinity, slot: "" });
  const beaten = specs.filter((_, i) => rs[i].free).map((r) => r.slot);
  let pressureTime: number | undefined, sack: { t: number; by: string } | undefined;

  // 리시버마다 던질 수 있게 되는 시각: 꺾기 시작한 뒤 releaseAfterBreak. 꺾임이 없는 루트는 처음부터 가능
  const readyTime = new Map([...new Set([...task.progression, ...(hot ? [hot] : [])])].map((slot) => { const b = breakTime(trace(slot).frames.map((f) => f.pos)); return [slot, b === undefined ? 0 : b + qbRule.releaseAfterBreak] as const; }));

  /** 핫 리드만 본다: 퀵 드롭을 마쳤고, 그 리시버가 꺾은 뒤 releaseAfterBreak가 지났거나 러셔가 HOT_RUSHER 안에 들었으면, 열렸는지 묻지 않고 던진다 (경기장 밖이면 기다린다) */
  const hotRead = (t: number, i: number): ReadDecision => (t >= setTime - 1e-9 && (t >= readyTime.get(hot!)! - 1e-9 || nearestRusher(i).d <= HOT_RUSHER) && !project(hot!, i).out ? { throwTo: hot, looking: hot!, reason: "open" } : { looking: hot!, reason: "waiting" });

  // 읽기와 패스
  // QB가 보는 예상 거리의 오차 (readNoise). 리시버마다 플레이 동안 같은 값이고, 난수의 줄기를 따로 쓴다
  const misread = new Map<string, number>();
  const passed = new Map<string, number>(); // runSkip으로 지나친 리시버
  if (qbRule.readNoise && opt.seed !== undefined) { const u = rng((opt.seed ^ 0x9e3779b9) >>> 0); for (const slot of task.progression) misread.set(slot, qbRule.readNoise * Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u())); }
  const reads: { t: number; looking: string }[] = [];
  let pass: PassOutcome | undefined;
  const ball: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const t = +(i * DT).toFixed(3);
    const near = nearestRusher(i);
    if (!pass && !sack && near.d < rushRule.pressureRadius && pressureTime === undefined) pressureTime = t;
    if (!pass && !sack && near.d < rushRule.sackRadius) sack = { t, by: near.slot };
    /** 지금 던진다면 QB가 예상하는 거리와 성공률. 도착점이 경기장 밖이면 열리지 않은 것(-1, 0)이다 */
    const view = (slot: string, k: number): { separation: number; pComplete?: number; depth?: number; runUp?: boolean; man?: boolean } => {
      const to = qbRule.anticipate || qbRule.fieldCheck || qbRule.pOpen !== undefined ? project(slot, k) : undefined;
      if (to?.out) return { separation: -1, pComplete: 0 };
      const s = (qbRule.anticipate ? to!.separation : separation(slot, k)) + (misread.get(slot) ?? 0);
      return { separation: s, depth: to && to.aim.y - opt.setup.losY, runUp: to?.runUp, man: to?.man, pComplete: qbRule.pOpen === undefined ? undefined : completionProbability(Math.max(0, s), qbRule, dist(qb.frames[k].pos, to!.aim)) };
    };
    if (!pass && !sack) {
      let dec = hot ? hotRead(t, i) : decideRead(t, setTime, task.progression, task.progression.map((slot) => ({ slot, ...view(slot, i), readyTime: readyTime.get(slot) })), qbRule, passed);
      // 압박을 받으면 읽기를 멈추고, pressureRelease 뒤에 그때 가장 열린 리시버에게 던진다
      if (!dec.throwTo && pressureTime !== undefined && t >= pressureTime + qbRule.pressureRelease - 1e-9) {
        const best = unpassed(task.progression.map((slot) => ({ slot, ...view(slot, i) })), passed).sort((a, b) => (qbRule.pOpen === undefined ? b.separation - a.separation : b.pComplete! - a.pComplete!))[0];
        const to = hot ?? hotPressure ?? best.slot;
        dec = { throwTo: to, looking: to, reason: "pressure" as never };
      }
      if (t >= setTime && (reads.length === 0 || reads[reads.length - 1].looking !== dec.looking)) reads.push({ t, looking: dec.looking });
      if (dec.throwTo) {
        // QB는 루트를 알고 있으므로, 공이 도착할 때 리시버가 있을 곳으로 던진다
        const rec = trace(dec.throwTo).frames, from = qb.frames[i].pos;
        const sepThrow = separation(dec.throwTo, i);
        const { j, aim, paths: foreseen, out, separation: predicted } = project(dec.throwTo, i);
        const paths = qbRule.reactScatter && opt.seed !== undefined ? scatter(foreseen, aim, i, j, rec[i].pos) : foreseen;
        // 공이 뜨면 수비수는 잠깐 뒤 도착점으로 달리고, 공이 도착한 뒤에는 리시버를 쫓는다
        defenders.forEach((d, m) => {
          const lim = opt.limits[POSITION_GROUP[d.position]], path = paths[m];
          for (let k = 1; k <= j - i; k++) d.frames[i + k] = { t: d.frames[i + k].t, pos: path[k], speed: dist(path[k], path[k - 1]) / DT };
          let p = { ...path[j - i] }, q = path[Math.max(0, j - i - 1)], v = { x: (p.x - q.x) / DT, y: (p.y - q.y) / DT };
          for (let f = j + 1; f < n; f++) {
            for (let u = 0; u < 5; u++) {
              const dx = rec[f].pos.x - p.x, dy = rec[f].pos.y - p.y, dd = Math.hypot(dx, dy), sp = Math.min(lim.vMax, ballRule.gain * dd);
              const next = stepTowardVelocity(p, v, dd > 1e-6 ? { x: (dx / dd) * sp, y: (dy / dd) * sp } : { x: 0, y: 0 }, lim, ballRule.accelScale, 0.02);
              p = next.pos; v = next.vel;
            }
            d.frames[f] = { t: d.frames[f].t, pos: { ...p }, speed: Math.hypot(v.x, v.y) };
          }
        });
        const sepArr = separation(dec.throwTo, j), catchable = !out && (j < n - 1 || dist(rec[j].pos, aim) <= qbRule.catchRadius), air = dist(from, aim);
        pass = { target: dec.throwTo, reason: dec.reason as PassOutcome["reason"], throwTime: t, arriveTime: +(j * DT).toFixed(3), aim, airYards: dist(from, aim),
          separationAtThrow: sepThrow, separationAtArrival: sepArr, predictedSeparation: predicted, catchable,
          completionProbability: catchable ? completionProbability(sepArr, qbRule, air) : 0, interceptionProbability: out ? 0 : interceptionProbability(sepArr, qbRule, air) };
        if (random) { const u = random(); pass.result = u < pass.interceptionProbability ? "intercepted" : u < pass.interceptionProbability + pass.completionProbability ? "complete" : "incomplete"; }
      }
    }
    let pos = qb.frames[sack ? Math.round(sack.t / DT) : i].pos;
    if (pass && t > pass.throwTime) {
      const from = qb.frames[Math.round(pass.throwTime / DT)].pos, u = Math.min(1, (t - pass.throwTime) / (pass.arriveTime - pass.throwTime));
      pos = t >= pass.arriveTime ? trace(pass.target).frames[i].pos : { x: from.x + (pass.aim.x - from.x) * u, y: from.y + (pass.aim.y - from.y) * u };
    }
    ball.push({ t, pos: { ...pos }, speed: i ? dist(pos, ball[i - 1].pos) / DT : 0 });
  }
  let afterCatch: PassPlayResult["afterCatch"];
  if (pass?.result === "complete" && opt.afterCatchRule !== false) {
    const j = Math.round(pass.arriveTime / DT), los = opt.setup.losY, target = pass.target, defCls = (pos: string): DefClass => { const g = POSITION_GROUP[pos]; return g === "DL" || g === "EDGE" ? "front" : g === "LB" ? "lb" : "back"; };
    const body = (p: PlayerTrace): Body => { const a = p.frames[j - 1].pos, b = p.frames[j].pos; return { pos: { x: b.x, y: b.y - los }, vel: { x: (b.x - a.x) / DT, y: (b.y - a.y) / DT }, lim: limOf(p.position) }; };
    const r = simulateAfterCatch({ carrier: body(trace(target)), mates: base.players.filter((p) => p.slot !== target && p.slot !== qb.slot).map(body), defenders: [...defenders, ...rushers].map((p) => ({ ...body(p), cls: defCls(p.position) })),
      xMin: 0, xMax: NFL_FIELD.width, goalY: opt.goalY === undefined ? undefined : opt.goalY - los }, opt.afterCatchRule ?? DEFAULT_AFTER_CATCH, rng((opt.seed! ^ 0x5bd1e995) >>> 0)); // 난수의 줄기를 따로 써서 도착까지의 결과를 바꾸지 않는다
    const goal = opt.goalY === undefined ? Infinity : opt.goalY - los;
    afterCatch = { ...r, gain: Math.min(goal, trace(target).frames[j].pos.y - los + r.yards) };
  }
  return { ...base, defenders, rushers, ball, setTime, pass, reads, pressureTime, sack, beaten, afterCatch };
}
