// 공통 인터페이스. 명세의 시험과 평가 코드는 엔진을 이 꼴로만 부른다: M: (s, A, θ, ω) → (τ, y)
//   s: 스냅 직전의 배치 (공의 위치와 대형, 또는 실제 플레이의 스냅 때 위치)
//   A: 코치의 임무 (공격 작전과 수비 작전, 또는 실제 플레이에서 읽은 역할)
//   θ: 선수의 능력치 (지금은 포지션 무리별 운동 한계)
//   ω: 시드
// 후보(만드는 방식)를 바꿔 끼워 같은 시험과 같은 지표로 재려면, 시험과 지표가 구현의 안쪽을 불러서는 안 된다.
// 지금 있는 구현(규칙에 값을 맞춘 것)은 ruleEngine이 이 꼴로 감싼다.
import type { FieldSetup, Play } from "./types.ts";
import type { MotionLimits } from "./kinematics.ts";
import { simulateRunPlay, type RunPlayResult, type SnapSpread } from "./runplay.ts";
import { simulatePassPlay, type PassPlayOptions, type PassPlayResult } from "./passplay.ts";
import { DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE, simulateRun, type CarrierPolicy, type RunInput, type RunOutcome, type RunRule, type SchemeRule } from "./run.ts";
import { rng } from "./protection.ts";
import type { SpreadKind } from "./handoff.ts";

/** 공의 위치(s의 일부)와 능력치(θ). */
export interface PlayContext { setup: FieldSetup; limits: Record<string, MotionLimits>; goalY?: number } // goalY: 골라인 (필드 좌표. 패스 쪽의 잡은 뒤만 쓴다)
export interface Engine {
  name: string;
  /** carry 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 태클까지. */
  runPlay(offense: Play, defense: Play, ctx: PlayContext, seed?: number): RunPlayResult;
  /** pass 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 공 도착까지 (성공한 패스는 끝까지. N39). */
  passPlay(offense: Play, defense: Play, ctx: PlayContext, seed?: number): PassPlayResult;
  /** 실제 플레이의 스냅 위치에서 런을 실행한다 (s를 직접 준다). 실제 데이터와 비교하는 지표가 쓴다. */
  runFromSnap(inp: RunInput, seed?: number): RunOutcome;
}

export interface RuleEngineOptions extends Pick<PassPlayOptions, "rule" | "manRule" | "zoneRule" | "ballRule" | "qbRule" | "rushRule" | "afterCatchRule" | "inBounds" | "dropKinds" | "fakeRule"> {
  name?: string; runRule?: RunRule; schemeRule?: SchemeRule;
  /** false면 블록의 스킴을 읽지 않고 블록 임무를 받은 모두가 가장 가까운 수비수를 막는다 (스킴 블로킹을 넣기 전의 엔진). */
  schemeBlocking?: boolean;
  /** 볼캐리어의 방향 고르기를 바꿔 끼운다 (N15의 배운 후보). 없으면 규칙. */
  carrierPolicy?: CarrierPolicy;
  /** 손으로 그린 런에서 핸드오프까지 볼캐리어의 가속 계수 (없으면 runplay.ts의 HANDOFF_ACCEL). 진단용 (N20) */
  handoffAccel?: number;
  /** "n21"이면 N21의 핸드오프 스크립트, noAim이면 엔진의 볼캐리어에게 겨냥점을 주지 않는다 (N21의 숫자를 다시 내는 데 쓴다) */
  handoff?: "n21"; noAim?: boolean;
  /** 받는 상태를 시드마다 퍼지게 한다 (N30: lateral 좌우만(기본값), all 넷 모두, none 끔) */
  handoffSpread?: SpreadKind;
  /** 스냅 때 22명이 그린 자리에서 흔들려 서는 표준편차 (N31의 후보 A. 손으로 그린 런만) */
  snapSpread?: SnapSpread;
  /** N36의 대조군 U: 겨냥점과 좌우로 가장 가까운 앞줄의 수비수 한 명을 어느 블로커도 맡지 못하게 한다 (손으로 그린 런만) */
  leaveAim?: boolean;
}
/** 지금의 후보: 코치가 읽을 수 있는 규칙에 데이터로 값을 맞춘 엔진. 값을 주지 않으면 코드의 기본값(= params/)을 쓴다. */
export function ruleEngine(opt: RuleEngineOptions = {}): Engine {
  const runRule = opt.runRule ?? DEFAULT_RUN_RULE, schemeRule = opt.schemeRule ?? DEFAULT_SCHEME_RULE, scheme = opt.schemeBlocking ?? true;
  return {
    name: opt.name ?? "rules",
    runPlay: (offense, defense, ctx, seed) => simulateRunPlay(offense, defense, { ...ctx, duration: 12, runRule, schemeRule, schemeBlocking: scheme, seed, carrierPolicy: opt.carrierPolicy, handoffAccel: opt.handoffAccel, handoff: opt.handoff, noAim: opt.noAim, handoffSpread: opt.handoffSpread, snapSpread: opt.snapSpread, leaveAim: opt.leaveAim }),
    passPlay: (offense, defense, ctx, seed) => simulatePassPlay(offense, defense, { ...ctx, duration: 6, rule: opt.rule, manRule: opt.manRule, zoneRule: opt.zoneRule, ballRule: opt.ballRule, qbRule: opt.qbRule, rushRule: opt.rushRule, afterCatchRule: opt.afterCatchRule, inBounds: opt.inBounds, dropKinds: opt.dropKinds, fakeRule: opt.fakeRule, seed }),
    runFromSnap: (inp, seed) => simulateRun({ ...inp, schemeRule, carrierPolicy: opt.carrierPolicy, blockers: scheme ? inp.blockers : inp.blockers.map((b) => ({ ...b, role: undefined })) }, runRule, 12, seed === undefined ? undefined : rng(seed)),
  };
}
export const DEFAULT_ENGINE: Engine = ruleEngine();
