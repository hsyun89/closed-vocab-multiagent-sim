// 패스 플레이 한 번을 스냅부터 공 도착까지 실행한다: 루트 + 대인 수비 + QB 드롭백 + 읽기 + 공의 비행.
// 결정론적이다. 패스의 성패는 주사위를 굴리지 않고 성공 확률로 낸다.
import type { PassTask, Play, Vec } from "./types.ts";
import { followPath, POSITION_GROUP, simulate, type Frame, type PlayerTrace, type SimOptions, type SimResult } from "./sim.ts";
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { DEFAULT_ZONE_RULE, playZone, ZONE_ROLES, type ZoneRule } from "./zone.ts";
import { breakOnBall, DEFAULT_BALL_RULE, type BallRule } from "./ballreact.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { interceptionProbability, completionProbability, decideRead, DEFAULT_QB_RULE, airTime, type DropKind, type QbRule } from "./qb.ts";
import { assignBlockers, DEFAULT_RUSH_RULE, drawShedAfter, rng, stepRush, type Blocker, type RushClass, type RushRule, type Rusher } from "./protection.ts";

/** 대인 수비수 한 명. cushion은 맡은 선수보다 깊이 서는 거리, inside는 공 쪽으로 서는 거리(야드, 음수면 바깥). */
export interface ManAssignment { slot: string; position: string; covers: string; cushion: number; inside?: number }
/** 패스 러셔 한 명. dx는 공 기준 좌우(야드, +가 오른쪽), depth는 스크리미지 라인에서 수비 쪽으로 떨어진 거리. */
export interface RusherSpec { slot: string; position: string; dx: number; depth?: number }
/** 지역 수비수 한 명. role은 ZONE_ROLES[coverage]의 이름. dx, depth를 주지 않으면 그 역할의 실제 중앙값 위치에 선다. */
export interface ZoneAssignment { slot: string; position: string; role: string; dx?: number; depth?: number }
export interface DefenseCall { name: string; defenders: ManAssignment[]; zone?: { coverage: string; defenders: ZoneAssignment[] }; rushers?: RusherSpec[] }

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
}
/** seed를 주면 러셔가 블로커를 벗겨 내는 일이 그 시드대로 일어난다. 없으면 블로커가 끝까지 버틴다. */
export interface PassPlayOptions extends SimOptions { manRule?: ManRule; zoneRule?: ZoneRule; ballRule?: BallRule; qbRule?: QbRule; rushRule?: RushRule; seed?: number }

const DT = 0.1;
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

export function simulatePassPlay(play: Play, defense: DefenseCall, opt: PassPlayOptions): PassPlayResult {
  const qbRule = opt.qbRule ?? DEFAULT_QB_RULE, manRule = opt.manRule ?? DEFAULT_MAN_RULE;
  const base = simulate(play, { ...opt, dt: 0.02, recordEvery: 5 });
  const n = base.players[0].frames.length;
  const trace = (slot: string) => {
    const p = base.players.find((q) => q.slot === slot);
    if (!p) throw new Error(`작전에 없는 선수: ${slot}`);
    return p;
  };

  // QB 드롭백: 곧장 뒤로 물러나 멈춘다
  const qbAssign = play.assignments.find((a) => a.task.kind === "pass");
  if (!qbAssign) throw new Error("패스 임무(kind: pass)가 있는 선수가 없다");
  const task = qbAssign.task as PassTask, qb = trace(qbAssign.slot);
  const q0 = qb.frames[0].pos, startDepth = opt.setup.losY - q0.y;
  const style = startDepth >= qbRule.shotgunMinDepth ? "shotgun" : "underCenter";
  // play_action과 rollout은 아직 따로 다루지 않고 5step으로 본다
  const kind = (["quick", "3step", "5step", "7step"].includes(task.drop) ? task.drop : "5step") as DropKind;
  const depth = Math.max(startDepth + 0.5, qbRule.dropDepth[style][kind]);
  const qbGroup = POSITION_GROUP[qb.position];
  qb.route = { points: [q0, { x: q0.x, y: opt.setup.losY - depth }], stopAtEnd: true, openEnd: false };
  qb.label = `${task.drop} drop`;
  qb.frames = followPath(qb.route,
    opt.limits[qbGroup], qbRule.dropEffort[style], opt.duration, 0.02, 5);
  const moved = qb.frames.findIndex((f) => f.speed > 0.5);
  const setIdx = qb.frames.findIndex((f, i) => i > moved && moved >= 0 && f.speed === 0);
  const setTime = setIdx >= 0 ? qb.frames[setIdx].t : opt.duration;

  // 대인 수비수: 맡은 선수의 궤적을 따라간다
  const defenders: PlayerTrace[] = defense.defenders.map((d) => {
    const rec = trace(d.covers).frames.map((f) => f.pos);
    const toBall = Math.sign(opt.setup.ballX - rec[0].x) || 1;
    const start = { x: rec[0].x + toBall * (d.inside ?? 0), y: Math.max(rec[0].y + d.cushion, opt.setup.losY + 1) };
    const group = POSITION_GROUP[d.position];
    if (!group || !opt.limits[group]) throw new Error(`운동 파라미터가 없는 포지션: ${d.position}`);
    const pos = coverReceiver(rec, start, opt.limits[group], manRule);
    return { slot: d.slot, position: d.position, label: `man on ${d.covers}`,
      frames: pos.map((p, i) => ({ t: +(i * DT).toFixed(3), pos: p, speed: i ? dist(p, pos[i - 1]) / DT : 0 })) };
  });
  // 지역 수비수: 자기 구역으로 내려가며 구역에 들어온 리시버에 반응한다
  if (defense.zone) {
    const roles = ZONE_ROLES[defense.zone.coverage];
    if (!roles) throw new Error(`모르는 지역 수비: ${defense.zone.coverage}`);
    const recs = play.assignments.filter((a) => a.task.kind === "route").map((a) => trace(a.slot).frames.map((f) => f.pos));
    const origin = { x: opt.setup.ballX, y: opt.setup.losY };
    for (const d of defense.zone.defenders) {
      const role = roles[d.role], group = POSITION_GROUP[d.position];
      if (!role) throw new Error(`${defense.zone.coverage}에 없는 역할: ${d.role}`);
      if (!group || !opt.limits[group]) throw new Error(`운동 파라미터가 없는 포지션: ${d.position}`);
      const start = { x: origin.x + (d.dx ?? role.start.x), y: origin.y + (d.depth ?? role.start.depth) };
      const pos = playZone(recs, start, role, origin, opt.limits[group], opt.zoneRule ?? DEFAULT_ZONE_RULE);
      defenders.push({ slot: d.slot, position: d.position, label: d.role, frames: pos.map((p, i) => ({ t: +(i * DT).toFixed(3), pos: p, speed: i ? dist(p, pos[i - 1]) / DT : 0 })) });
    }
  }
  // 공이 slot에게 i번째 프레임에 던져진다면: 도착 프레임, 도착점, 공에 반응한 수비수들의 궤적, 도착 순간의 거리
  const ballRule = opt.ballRule ?? DEFAULT_BALL_RULE;
  const project = (slot: string, i: number) => {
    const rec = trace(slot).frames, from = qb.frames[i].pos;
    let j = Math.min(n - 1, i + 1);
    for (let k = 0; k < 5; k++) j = Math.min(n - 1, i + Math.max(1, Math.round(airTime(dist(from, rec[j].pos), qbRule) / DT)));
    const aim = rec[j].pos;
    const paths = defenders.map((d) => {
      const p = d.frames[i].pos, q = d.frames[Math.max(0, i - 1)].pos;
      return breakOnBall(p, { x: (p.x - q.x) / DT, y: (p.y - q.y) / DT }, aim, j - i, opt.limits[POSITION_GROUP[d.position]], ballRule, (k) => d.frames[Math.min(n - 1, i + k)].pos);
    });
    return { j, aim, paths, separation: Math.min(Infinity, ...paths.map((p) => dist(p[p.length - 1], aim))) };
  };
  const separation = (slot: string, i: number) => Math.min(...defenders.map((d) => dist(d.frames[i].pos, trace(slot).frames[i].pos)));

  // 패스 러시와 프로텍션: 블록 임무(pass_pro)를 받은 선수가 러셔를 한 명씩 맡는다
  const rushRule = opt.rushRule ?? DEFAULT_RUSH_RULE;
  const specs = defense.rushers ?? [];
  const blockSlots = play.assignments.filter((a) => a.task.kind === "block").map((a) => a.slot);
  const blockerTraces = blockSlots.map((sl) => trace(sl));
  const rushCls = (pos: string): RushClass => (POSITION_GROUP[pos] === "DL" ? "interior" : POSITION_GROUP[pos] === "EDGE" ? "edge" : "other");
  const rStart = specs.map((r) => ({ x: opt.setup.ballX + r.dx, y: opt.setup.losY + (r.depth ?? 1) }));
  const plan = assignBlockers(rStart, blockerTraces.map((b) => b.frames[0].pos));
  const random = opt.seed === undefined ? undefined : rng(opt.seed);
  const rs: Rusher[] = specs.map((r, i) => {
    const group = POSITION_GROUP[r.position];
    if (!group || !opt.limits[group]) throw new Error(`운동 파라미터가 없는 포지션: ${r.position}`);
    const cls = rushCls(r.position);
    return { pos: { ...rStart[i] }, vel: { x: 0, y: 0 }, cls, lim: opt.limits[group], blockers: plan[i], shedAfter: random ? drawShedAfter(cls, rushRule, random) : undefined };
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

  // 읽기와 패스
  const reads: { t: number; looking: string }[] = [];
  let pass: PassOutcome | undefined;
  const ball: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const t = +(i * DT).toFixed(3);
    const near = nearestRusher(i);
    if (!pass && !sack && near.d < rushRule.pressureRadius && pressureTime === undefined) pressureTime = t;
    if (!pass && !sack && near.d < rushRule.sackRadius) sack = { t, by: near.slot };
    const view = (slot: string, k: number) => (qbRule.anticipate ? project(slot, k).separation : separation(slot, k));
    if (!pass && !sack) {
      let dec = decideRead(t, setTime, task.progression, task.progression.map((slot) => ({ slot, separation: view(slot, i) })), qbRule);
      // 압박을 받으면 읽기를 멈추고, pressureRelease 뒤에 그때 가장 열린 리시버에게 던진다
      if (!dec.throwTo && pressureTime !== undefined && t >= pressureTime + qbRule.pressureRelease - 1e-9) {
        const best = task.progression.map((slot) => ({ slot, s: view(slot, i) })).sort((a, b) => b.s - a.s)[0];
        dec = { throwTo: best.slot, looking: best.slot, reason: "pressure" as never };
      }
      if (t >= setTime && (reads.length === 0 || reads[reads.length - 1].looking !== dec.looking)) reads.push({ t, looking: dec.looking });
      if (dec.throwTo) {
        // QB는 루트를 알고 있으므로, 공이 도착할 때 리시버가 있을 곳으로 던진다
        const rec = trace(dec.throwTo).frames, from = qb.frames[i].pos;
        const sepThrow = separation(dec.throwTo, i);
        const { j, aim, paths, separation: predicted } = project(dec.throwTo, i);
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
        const sepArr = separation(dec.throwTo, j), catchable = j < n - 1 || dist(rec[j].pos, aim) <= qbRule.catchRadius;
        pass = { target: dec.throwTo, reason: dec.reason as PassOutcome["reason"], throwTime: t, arriveTime: +(j * DT).toFixed(3), aim, airYards: dist(from, aim),
          separationAtThrow: sepThrow, separationAtArrival: sepArr, predictedSeparation: predicted, catchable,
          completionProbability: catchable ? completionProbability(sepArr, qbRule) : 0, interceptionProbability: interceptionProbability(sepArr, qbRule) };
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
  return { ...base, defenders, rushers, ball, setTime, pass, reads, pressureTime, sack, beaten };
}
