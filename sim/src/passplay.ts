// 패스 플레이 한 번을 스냅부터 공 도착까지 실행한다: 루트 + 대인 수비 + QB 드롭백 + 읽기 + 공의 비행.
// 결정론적이다. 패스의 성패는 주사위를 굴리지 않고 성공 확률로 낸다.
import type { PassTask, Play, Vec } from "./types.ts";
import { followPath, POSITION_GROUP, simulate, type Frame, type PlayerTrace, type SimOptions, type SimResult } from "./sim.ts";
import { coverReceiver, DEFAULT_MAN_RULE, type ManRule } from "./coverage.ts";
import { completionProbability, decideRead, DEFAULT_QB_RULE, airTime, type DropKind, type QbRule } from "./qb.ts";

/** 대인 수비수 한 명. cushion은 맡은 선수보다 깊이 서는 거리, inside는 공 쪽으로 서는 거리(야드, 음수면 바깥). */
export interface ManAssignment { slot: string; position: string; covers: string; cushion: number; inside?: number }
export interface DefenseCall { name: string; defenders: ManAssignment[] }

export interface PassOutcome {
  target: string; reason: "open" | "last_read";
  throwTime: number; arriveTime: number; aim: Vec; airYards: number;
  separationAtThrow: number; separationAtArrival: number;
  catchable: boolean; completionProbability: number;
}
export interface PassPlayResult extends SimResult {
  defenders: PlayerTrace[]; ball: Frame[]; setTime: number; pass?: PassOutcome;
  reads: { t: number; looking: string }[];
}
export interface PassPlayOptions extends SimOptions { manRule?: ManRule; qbRule?: QbRule }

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
  const separation = (slot: string, i: number) => Math.min(...defenders.map((d) => dist(d.frames[i].pos, trace(slot).frames[i].pos)));

  // 읽기와 패스
  const reads: { t: number; looking: string }[] = [];
  let pass: PassOutcome | undefined;
  const ball: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const t = +(i * DT).toFixed(3);
    if (!pass) {
      const dec = decideRead(t, setTime, task.progression, task.progression.map((slot) => ({ slot, separation: separation(slot, i) })), qbRule);
      if (t >= setTime && (reads.length === 0 || reads[reads.length - 1].looking !== dec.looking)) reads.push({ t, looking: dec.looking });
      if (dec.throwTo) {
        // QB는 루트를 알고 있으므로, 공이 도착할 때 리시버가 있을 곳으로 던진다
        const rec = trace(dec.throwTo).frames, from = qb.frames[i].pos;
        let j = i + 1;
        for (let k = 0; k < 5; k++) j = Math.min(n - 1, i + Math.max(1, Math.round(airTime(dist(from, rec[j].pos), qbRule) / DT)));
        const aim = rec[j].pos;
        const sepArr = separation(dec.throwTo, j), catchable = j < n - 1 || dist(rec[j].pos, aim) <= qbRule.catchRadius;
        pass = { target: dec.throwTo, reason: dec.reason as "open" | "last_read", throwTime: t, arriveTime: +(j * DT).toFixed(3), aim, airYards: dist(from, aim),
          separationAtThrow: separation(dec.throwTo, i), separationAtArrival: sepArr, catchable,
          completionProbability: catchable ? completionProbability(sepArr, qbRule) : 0 };
      }
    }
    let pos = qb.frames[i].pos;
    if (pass && t > pass.throwTime) {
      const from = qb.frames[Math.round(pass.throwTime / DT)].pos, u = Math.min(1, (t - pass.throwTime) / (pass.arriveTime - pass.throwTime));
      pos = t >= pass.arriveTime ? trace(pass.target).frames[i].pos : { x: from.x + (pass.aim.x - from.x) * u, y: from.y + (pass.aim.y - from.y) * u };
    }
    ball.push({ t, pos: { ...pos }, speed: i ? dist(pos, ball[i - 1].pos) / DT : 0 });
  }
  return { ...base, defenders, ball, setTime, pass, reads };
}
