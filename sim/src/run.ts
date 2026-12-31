// 런 플레이(L1/L2): 볼캐리어의 진로 선택, 런 블로킹, 수비수의 추격, 태클.
// 값은 run_fit.ts가 실제 핸드오프 런(2017 시즌)에 맞춘 것이고 params/run_play.json과 같아야 한다.
import type { Vec } from "./types.ts";
import { hyp, type MotionLimits } from "./kinematics.ts";
import { stepTowardVelocity } from "./coverage.ts";
import { laneArg, pickLane, type LanePlay, type LaneRule } from "./lane.ts";

export type DefClass = "front" | "lb" | "back";
export interface RunRule {
  // 볼캐리어: 후보 방향마다 점수를 매겨 가장 좋은 쪽으로 달린다
  look: number;          // 이만큼 앞의 지점을 놓고 수비수와의 거리를 본다(야드)
  sigma: number;         // 수비수의 위협이 거리에 따라 줄어드는 정도(야드)
  wThreat: number;       // 수비수 위협의 무게 (전진의 무게는 1)
  wInertia: number;      // 지금 달리는 방향을 유지하려는 무게
  wBlocked: number;      // 블로커와 붙어 있는 수비수의 위협에 곱하는 값 (0~1)
  carrierAccel: number;  // 볼캐리어의 가속 한계에 곱하는 값
  carrierSpeed: number;  // 볼캐리어가 내는 속도 (최고 속도에 곱하는 값)
  // 수비수: 읽은 뒤 볼캐리어의 앞길로 달린다. 값은 수비 라인(front), 라인배커(lb), 세컨더리(back)별로 다르다
  readDelay: Record<DefClass, number>;     // 스냅 뒤 움직이기 시작할 때까지(초)
  leadGain: Record<DefClass, number>;      // 볼캐리어의 속도를 얼마나 앞질러 겨냥하는가 (0이면 지금 위치, 1이면 만날 지점)
  pursuitSpeed: Record<DefClass, number>;  // 추격 속도의 상한 (최고 속도에 곱하는 값)
  lane?: LaneRule;       // N56: 작전의 컷백 허용을 읽는 방법 (lane.ts). 컷백을 허용한 작전에서만 겨냥점의 항을 바꾼다. 없으면 끔 (읽지 않음. N57까지의 기본값, --no-lane)
  boxBack?: BoxBack;     // N55: 스냅 때 박스에 선 세컨더리(back)의 읽기와 추격을 선 자리의 무게만큼 라인배커 쪽으로 옮긴다. 없으면 끔 (종류는 포지션으로만)
  chaseSpeed: number;    // 볼캐리어가 스크리미지 라인을 넘은 뒤의 추격 속도 (최고 속도에 곱하는 값)
  contact: number;       // 블로커가 이 거리 안에서 앞을 막고 있으면 붙은 것으로 본다(야드)
  engagedSpeed: number;  // 붙어 있는 수비수의 속도 상한(yd/s)
  wAim?: number;         // 겨냥점의 항의 무게 (N22). 기본 1
  aimKind?: AimKind;     // 겨냥점의 항의 꼴 (N22). lane: 줄로 당기기, miss: 빗나갈 거리의 벌점, line: 미리 적었다가 버린 식 (전진 대신 겨냥점으로 가는 방향)
  aimCap?: number;       // miss의 벌점의 상한 (N23). 기본 2. 수비수 한 명의 위협(wThreat)보다 작으면 구멍에 선 수비수가 겨냥점을 이긴다
  aimHole?: number;      // miss에서 구멍의 반폭(야드, N23). 빗나갈 거리가 이 안이면 벌점이 없다. 기본 0
  edgeContain?: number;  // 라인의 끝의 바깥을 지키는 거리(야드, N24 후보 C). 주면 거는 조건(EDGE_SNAP_DEPTH 참고)이 맞는 수비수는 볼캐리어의 바깥 이만큼보다 안쪽을 겨냥하지 않는다. 없으면 끔
  edgeStandoff?: number; // 라인의 끝이 볼캐리어와 두는 거리(야드, N24 후보 D). 주면 거는 조건이 맞는 수비수는 볼캐리어에서 자기 쪽으로 이만큼 떨어진 점을 겨냥하고, 이미 더 가까우면 선다. 없으면 끔
  edgeOne?: boolean;     // N25: 켜면 N24의 거는 조건 (가)를 "스냅 때 라인 끝의 바깥에 선 수비수 한 명(양쪽에 하나씩, lineEdges)"으로 바꾼다. 없으면 N24 그대로
  edgeGo?: number;       // N26 후보 W: 스냅 뒤 이 시각(초)부터는 끝의 규칙을 풀고 지금의 규칙대로 쫓는다
  edgeStandoffQ?: number[]; // N26 후보 S: 끝마다 스냅 때 r을 이 분위(0, 10, …, 100%의 열한 개)를 선형으로 이은 분포에서 뽑는다
  edgeFollow?: boolean;  // N27 후보 K1: 버티는 동안(볼캐리어가 r 안) 서지 않고 볼캐리어의 속도로 움직인다
  edgeSpeed?: number;    // N27 후보 K2: edgeGo가 지난 끝의 추격 속도 상한(최고 속도에 대한 비율). 볼캐리어가 라인을 넘은 뒤의 상한은 그대로
  chaseThrough?: boolean; // N28 후보(겨냥): 목표 속도가 4 × 남은 거리에 걸리는 동안(붙음과 버팀이 아닐 때) 볼캐리어의 속도를 더한다. 크기는 상한에서 자른다. 없으면 끔
  lbHold?: number;       // N38 후보 D: 라인 뒤에 선 라인배커(거는 조건은 stepRunDefender)는 볼캐리어가 스크리미지 라인 뒤에 있는 동안 이 깊이(야드)보다 얕은 곳을 겨냥하지 않는다. 없으면 끔
  lbHoldQ?: number[];    // N38 후보 Q: 라인배커마다 스냅 때 lbHold를 이 분위(0, 10, …, 100%의 열한 개)를 선형으로 이은 분포에서 뽑는다
  lbGap?: number;        // N38 후보 R: 같은 라인배커가 볼캐리어와 두는 거리(야드). edgeStandoff와 같은 꼴
  lbGo?: number;         // N38 후보 R: 스냅 뒤 이 시각(초)부터는 lbGap을 풀고 지금의 규칙대로 쫓는다
  edgeClasses?: DefClass[]; // 진단용 (N24, 결과를 본 뒤): 주면 N24의 거는 조건에 "수비수의 종류가 이 안"을 더한다. 없으면 종류를 보지 않는다 (미리 적은 정의)
  contactQ?: number[];   // N50 후보 B: 수비수마다 스냅 때 붙는 거리를 이 분위(0, 10, …, 100%의 열한 개)를 선형으로 이은 분포에서 뽑는다. 없거나 시드가 없으면 contact 그대로
  turnStep?: number;     // 진단용 (N31): 볼캐리어가 고르는 방향의 간격(도). 없으면 10
  frontHold?: number;    // 수비 라인이 라인을 지키는 깊이(야드, N23). 주면 front 수비수는 볼캐리어가 스크리미지 라인 뒤에 있는 동안 라인 뒤로 이보다 깊은 곳을 겨냥하지 않는다. 없으면 끔 (N22까지의 규칙)
  engageAssignedOnly?: boolean; // 진단용(N16): 켜면 수비수는 그 순간 자기를 맡은 블로커와만 붙는다. 기본은 꺼짐(아무 블로커와나 붙음)
  contactKind?: ContactKind; // N36: 수비수가 어느 블로커와 붙는가. any 아무 블로커와나(없는 것과 같음), mine 맡은 블로커와만(engageAssignedOnly와 같음), brush 더해서 맡지 않은 블로커가 붙는 거리 안이면 추격 속도의 상한에 brushSlow를 곱함, pick 더해서 일이 없는 블로커가 붙는 거리 안의 아무도 맡지 않은 수비수를 맡음
  brushSlow?: number;    // N36: brush와 pick에서 맡지 않은 블로커 곁의 수비수의 속도 상한에 곱하는 값 (실제의 궤적에서 잰 값. brush.ts --speed). 없으면 1
  shedRate: number;      // 붙어 있는 1초마다 블로커를 벗겨 낼 확률 비율(1/초)
  chip?: number;         // N32의 후보 C: 붙은 거리(1.5 × contact) 안에 자기를 맡은 블로커가 없으면 붙어 있는 시간을 이 배로 센다 (스쳐 간 블로커는 더 빨리 벗는다). 없으면 1과 같다
  blockCarry: number;    // 붙어 있는 수비수가 블로커의 움직임에 끌려가는 정도 (0이면 제자리, 1이면 블로커와 같은 속도)
  // 블로커: 맡은 수비수와 볼캐리어 사이를 지킨다
  standoff: number;      // 수비수 앞 이만큼에 선다(야드)
  pullStandoff?: number; // N51 후보 P: 풀러와 리드가 맡은 수비수를 막을 때만 쓰는 standoff. 없으면 standoff 그대로
  pullGain?: number;     // N52: 첫 풀러가 맡은 수비수에게 처음 contact 안에 들 때까지 쓰는 blockGain. 닿은 뒤와 두 번째 풀러, 리드는 blockGain 그대로. 없으면 끔
  pullMeet?: number;     // N52: 첫 풀러의 pullMeet. 없으면 스킴의 규칙의 값 (명령줄로 모든 도구에서 바꾸려고 여기에 둔다)
  blockGain: number;     // 그 지점과의 차이를 속도로 바꾸는 비율(1/초)
  // 접촉과 태클
  tackleRadius: number;  // 붙어 있지 않은 수비수가 이 안에 들어오면 접촉한 것으로 본다(야드)
  contactDrag: number;   // 접촉 중인 볼캐리어의 속도에 곱하는 값
  tackleRate: number;    // 접촉 중인 수비수 한 명이 1초마다 볼캐리어를 쓰러뜨릴 확률 비율(1/초)
}

/** N55: 박스의 무게. 좌우는 라인의 끝에서 바깥으로 side[0]야드까지 1, side[1]에서 0. 깊이는 depth[0]까지 1, depth[1]에서 0. 둘의 곱. side가 없으면 깊이만 본다 (후보 D). read, speed를 주면 라인배커의 값 대신 쓴다 (후보 Q). */
export interface BoxBack { side?: [number, number]; depth: [number, number]; read?: number; speed?: number }
export const BOX_BACK: BoxBack = { side: [3, 5], depth: [6, 8] }, BOX_BACK_DEPTH: BoxBack = { depth: [6, 10] };
/** 명령줄에서: --box-back (후보 P), --box-back=읽기,추격 (후보 Q), --box-back=depth (후보 D), --no-box-back (끔). */
export function boxBackArg(argv: string[] = process.argv): { boxBack?: BoxBack } {
  if (argv.includes("--no-box-back")) return { boxBack: undefined };
  const a = argv.find((x) => x === "--box-back" || x.startsWith("--box-back=")); if (!a) return {};
  const v = a.slice("--box-back=".length); if (!v) return { boxBack: BOX_BACK }; if (v === "depth") return { boxBack: BOX_BACK_DEPTH };
  const [read, speed] = v.split(",").map(Number); if (!(read >= 0) || !(speed > 0)) throw new Error(`--box-back은 값 없이, depth, 또는 읽기(초),추격: ${v}`);
  return { boxBack: { ...BOX_BACK, read, speed } };
}
export type ContactKind = "any" | "mine" | "brush" | "pick";
/** 경합의 일곱 값. 최종 결과에 함께 맞춘다 (run_fit.ts의 full 단계, contact_fit.ts). --seven=값,값,…은 이 차례다. */
export const SEVEN = ["chaseSpeed", "shedRate", "tackleRate", "contactDrag", "carrierSpeed", "tackleRadius", "engagedSpeed"] as const;
export type AimKind = "lane" | "miss" | "line";
export const DEFAULT_AIM_WEIGHT = 1; // params/run_play.json의 aim과 같아야 한다 (테스트가 묶어 둠)
export const DEFAULT_AIM_CAP = 2, DEFAULT_AIM_HOLE = 0; // miss의 벌점의 상한과 구멍의 반폭 (N23에서 값으로 꺼냄. N22의 식은 상한 2, 반폭 0)
export const DEFAULT_AIM_KIND: AimKind = "miss"; // 맞추는 절반에서 고름 (N22): 실제 런의 야드와 0야드 이하를 바꾸지 않고 의도 시험의 R2, R4를 통과하는 것
/** 명령줄에서 런 규칙의 진단용 값을 읽는다 (cells.ts, aim_check.ts, intent.ts, edge_check.ts가 함께 쓴다): --w-aim, --aim-kind, --aim-cap, --aim-hole, --front-hold, --edge-contain, --edge-standoff. */
export function ruleOverrides(argv: string[] = process.argv): Partial<RunRule> {
  const arg = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3), num = (name: string) => (arg(name) !== undefined ? +arg(name)! : undefined);
  const seven = arg("seven")?.split(",").map(Number); if (seven && (seven.length !== SEVEN.length || seven.some((x) => !Number.isFinite(x)))) throw new Error(`--seven은 ${SEVEN.join(", ")}의 차례로 일곱 수: ${arg("seven")}`);
  const kind = arg("contact") as ContactKind | undefined; if (kind && !["any", "mine", "brush", "pick"].includes(kind)) throw new Error(`--contact는 any, mine, brush, pick 가운데 하나: ${kind}`);
  const cq = arg("contact-q")?.split(",").map(Number); if (cq && (cq.length !== 11 || cq.some((x) => !(x > 0)))) throw new Error(`--contact-q는 0보다 큰 수 열한 개: ${arg("contact-q")}`);
  const o: Partial<RunRule> = { wAim: num("w-aim"), aimKind: arg("aim-kind") as AimKind | undefined, aimCap: num("aim-cap"), aimHole: num("aim-hole"), frontHold: num("front-hold"), edgeContain: num("edge-contain"), edgeStandoff: num("edge-standoff"), edgeClasses: arg("edge-cls")?.split(",") as DefClass[] | undefined, edgeOne: argv.includes("--edge-one") || undefined,
    edgeGo: num("edge-go"), edgeFollow: argv.includes("--edge-follow") || undefined, edgeSpeed: num("edge-speed"),
    engagedSpeed: num("engaged-speed"), chaseThrough: argv.includes("--chase-through") || undefined, chaseSpeed: num("chase-speed"), // N28
    chip: num("chip"), shedRate: num("shed-rate"), // N32
    contactKind: kind, brushSlow: num("brush-slow"), // N36
    pursuitSpeed: arg("pursuit-speed") ? Object.fromEntries((["front", "lb", "back"] as const).map((c, i) => [c, +arg("pursuit-speed")!.split(",")[i]])) as Record<DefClass, number> : undefined,
    lbHold: num("lb-hold"), lbHoldQ: arg("lb-hold-q")?.split(",").map(Number), lbGap: num("lb-gap"), lbGo: num("lb-go"), // N38
    contactQ: cq, // N50
    standoff: num("standoff"), pullStandoff: num("pull-standoff"), // N51
    pullGain: num("pull-gain"), pullMeet: num("pull-meet"), // N52
    edgeStandoffQ: arg("edge-standoff-q")?.split(",").map(Number) };
  // --no-edge: 기본값의 끝의 규칙(N29)을 끈다. N28까지의 숫자를 다시 내려면 다른 인자와 함께 붙인다 (예: N24의 C는 --no-edge --edge-contain=2.94)
  return { ...(argv.includes("--no-edge") ? NO_EDGE : {}), ...boxBackArg(argv), ...laneArg(argv), ...(seven ? Object.fromEntries(SEVEN.map((k, i) => [k, seven[i]])) : {}), ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) } as Partial<RunRule>;
}
/** 명령줄로 바꾸는 스킴의 규칙 (N35). --kick: 끝의 수비수를 풀러에게 비워 둔다 (K). --kick=help: K2, --kick=k3: K3 */
export const schemeOverrides = (argv: string[] = process.argv): Partial<SchemeRule> => ({ ...reachArg(argv), ...(argv.includes("--kick=k3") ? { kick: -1, kickHelp: "idle", pull2Past: true } : argv.includes("--kick=help") ? { kick: 0.5, kickHelp: "inside" } : argv.includes("--kick") ? { kick: 0.5 } : {}), ...climbArg(argv) });
/** 떨어져 선 리시버가 박스의 사람을 놓는다. --wr-climb[=폭[,오르는 속도]]: N65의 W2, --wr-release: 놓은 한 사람만 (N78), --no-wr-release: 끔. */
export function climbArg(argv: string[] = process.argv): Partial<SchemeRule> {
  const a = argv.find((x) => x === "--wr-climb" || x.startsWith("--wr-climb=")), v = a?.includes("=") ? a.slice(11).split(",").map(Number) : [];
  if (a && (v.length > 2 || v.some((x) => !(x >= 0)))) throw new Error(`--wr-climb은 0 이상의 수 하나나 둘: ${a}`);
  return { ...(a ? { wrClimb: [v[0] ?? WR_CLIMB[0], v[1] ?? WR_CLIMB[1]] as [number, number], wrOne: undefined } : {}), ...(argv.includes("--wr-release") ? { wrClimb: WR_CLIMB, wrOne: true } : {}), ...(argv.includes("--no-wr-release") ? { wrClimb: undefined, wrOne: undefined } : {}) };
}
/** W2의 기본값: 박스의 사람이 자기보다 이만큼(야드) 넘게 안쪽에 섰을 때만 놓고, 이 속도(yd/s)로 올라간다. 속도는 실제 런의 맞추는 절반에서 잰 값 (N65). */
export const WR_CLIMB: [number, number] = [2.5, 2.2];
/** N59: --reach=until,speed (R), --reach=until,speed,accel,delay (N60의 A), --wide-zone=zoneTrackWide,zoneFlow.wide (W), --no-reach (끔). */
export function reachArg(argv: string[] = process.argv): Partial<SchemeRule> {
  if (argv.includes("--no-reach")) return { reach: undefined, zoneTrackWide: undefined };
  const nums = (n: string, len: number[]) => { const v = argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3); if (v === undefined) return undefined; const q = v.split(",").map(Number); if (!len.includes(q.length) || q.some((x) => !(x >= 0))) throw new Error(`--${n}은 0 이상의 수 ${len.join("개나 ")}개: ${v}`); return q; };
  const r = nums("reach", [2, 4]), w = nums("wide-zone", [2]);
  return { ...(r ? { reach: { until: r[0], speed: r[1], ...(r.length > 2 ? { accel: r[2], delay: r[3] } : {}) } } : {}), ...(w ? { zoneTrackWide: w[0], zoneFlow: { ...DEFAULT_SCHEME_RULE.zoneFlow, wide: w[1] } } : {}) };
}
export const DEFAULT_RUN_RULE: RunRule = {
  look: 2, sigma: 2.5, wThreat: 2, wInertia: 4.5, wBlocked: 0.4, carrierAccel: 0.2, carrierSpeed: 0.6,
  readDelay: {"front":0.4,"lb":0.5,"back":1.1}, leadGain: {"front":1.6,"lb":1.6,"back":1.6}, pursuitSpeed: {"front":0.5,"lb":0.6,"back":0.4}, chaseSpeed: 0.7,
  contact: 0.9, engagedSpeed: 0, shedRate: 0.15, blockCarry: 1, standoff: 1, blockGain: 2,
  tackleRadius: 1.2, contactDrag: 0.4, tackleRate: 0.7,
  edgeStandoff: 3.83, edgeOne: true, edgeGo: 1.7, // 라인의 끝의 수비수 한 명은 1.7초까지 볼캐리어와 3.83야드를 두고 그 뒤에 들어간다 (N26의 W, N29에서 기본값으로). 맞춘 값이 아니라 실제의 궤적에서 잰 값
  lane: { kind: "inside", turn: 0.5 }, // 컷백을 허용한 작전에서 라인 앞에서 꺾는 백 (N58의 D 0.5. 미리 적은 조건 하나를 못 채웠지만 의도를 앞에 두어 사람이 켬, 2026-12-31)
};
/** N28까지의 규칙(끝의 규칙이 꺼짐)으로 되돌린다: { ...DEFAULT_RUN_RULE, ...NO_EDGE }. 명령줄에서는 --no-edge. */
export const NO_EDGE: Partial<RunRule> = { edgeStandoff: undefined, edgeOne: undefined, edgeGo: undefined };

export interface Mover { pos: Vec; vel: Vec; lim: MotionLimits }
export interface RunDefender extends Mover { cls: DefClass; engaged?: boolean; brushed?: boolean; engagedTime?: number; shedAfter?: number; free?: boolean; snapY?: number; edge?: boolean; standoff?: number; lbDepth?: number; reach?: number; box?: number; // box: N55의 무게 (0~1). 스냅 때 markBox가 정한다
  why?: SlowBy } // why: 진단용 (N28). 마지막 걸음에서 속도가 무엇에 걸렸는가. 엔진은 읽지 않는다
/** N28: 수비수의 속도를 정한 것. read 읽는 중, engaged 블로커와 붙음, hold 버팀(N24 D, N27 K1), accel 목표 속도에 못 미침, lead와 near 목표 속도가 4 × 남은 거리에 걸림(볼캐리어까지의 거리로는 상한에 닿으면 lead), cap 상한. */
export type SlowBy = "read" | "engaged" | "hold" | "accel" | "lead" | "near" | "cap";
/** N24의 거는 조건 (가): 스냅 때 깊이가 이 안이었던 수비수가 "라인의 끝"이 될 수 있다 (N23의 끝의 정의와 같은 깊이. edge_check.ts의 EDGE.snapDepth). */
export const EDGE_SNAP_DEPTH = 2.2;
/** N25: 라인의 무리를 끊는 틈(야드)과 끝의 띠(라인 끝의 안쪽, 바깥. N23의 edgeOf와 같은 띠). */
export const EDGE_LINE = { onLine: -2.5, gap: 2.5, inside: 1, outside: 4.5 };
/**
 * 스냅의 자리로 라인의 양 끝의 바깥에 선 수비수를 고른다 (N25). 블로커 가운데 깊이 EDGE_LINE.onLine 안에 선 선수를 좌우로 줄 세워 틈 EDGE_LINE.gap에서 끊고,
 * 가장 많이 든 무리를 라인으로 본다 (같으면 가운데에 가까운 무리). 양 끝마다 깊이 EDGE_SNAP_DEPTH 안, 끝의 안쪽 inside에서 바깥 outside 사이의 수비수 가운데 가장 바깥의 번호. 없으면 -1.
 * 좌표의 원점은 묻지 않는다 (칸은 경기장의 좌표, 실제 스냅은 공 기준).
 */
/** N26 후보 S: 분위 열한 개(0, 10, …, 100%)를 선형으로 이은 분포에서 u(0~1)에 맞는 값. */
export const quantileDraw = (q: number[], u: number): number => { const f = Math.min(Math.max(u, 0), 1) * (q.length - 1), i = Math.min(Math.floor(f), q.length - 2); return q[i] + (q[i + 1] - q[i]) * (f - i); };
export function lineEdges(blockers: Vec[], defenders: Vec[]): { left: number; right: number } {
  const line = lineSpan(blockers); if (!line) return { left: -1, right: -1 };
  const pick = (end: number, sg: number) => { let best = -1, bx = -Infinity; defenders.forEach((d, j) => { const u = sg * (d.x - end); if (d.y <= EDGE_SNAP_DEPTH && u >= -EDGE_LINE.inside && u <= EDGE_LINE.outside && u > bx) { bx = u; best = j; } }); return best; };
  return { left: pick(line[0], -1), right: pick(line[1], 1) };
}
/** 라인의 무리의 좌우 끝 (lineEdges의 정의 그대로). 라인에 아무도 없으면 undefined. */
export function lineSpan(blockers: Vec[]): [number, number] | undefined {
  const xs = blockers.filter((b) => b.y >= EDGE_LINE.onLine).map((b) => b.x).sort((a, b) => a - b);
  if (!xs.length) return undefined;
  const runs: number[][] = [[xs[0]]];
  for (let i = 1; i < xs.length; i++) { if (xs[i] - xs[i - 1] > EDGE_LINE.gap) runs.push([]); runs[runs.length - 1].push(xs[i]); }
  const mid = (xs[0] + xs[xs.length - 1]) / 2, line = runs.reduce((a, b) => (b.length > a.length || (b.length === a.length && Math.abs((b[0] + b[b.length - 1]) / 2 - mid) < Math.abs((a[0] + a[a.length - 1]) / 2 - mid)) ? b : a));
  return [line[0], line[line.length - 1]];
}
/** N55: 스냅의 자리에서 박스에 선 정도(0~1). span은 라인의 양 끝. 나머지 인자는 규칙. */
export function boxWeight(d: Vec, span: [number, number] | undefined, b: BoxBack): number {
  const fade = (u: number, [one, zero]: [number, number]) => Math.min(1, Math.max(0, (zero - u) / (zero - one)));
  if (!b.side) return fade(d.y, b.depth);
  return span ? fade(d.y, b.depth) * fade(Math.max(span[0] - d.x, d.x - span[1]), b.side) : 0;
}
/** 세컨더리마다 box를 적는다. 규칙이 꺼져 있거나 무게가 0이면 적지 않는다 (그때는 예전과 비트까지 같다). */
export function markBox(ds: { pos: Vec; cls: DefClass; box?: number }[], blockers: Vec[], rule: RunRule): void {
  if (!rule.boxBack) return;
  const span = lineSpan(blockers); for (const d of ds) if (d.cls === "back") { const w = boxWeight(d.pos, span, rule.boxBack); if (w > 0) d.box = w; }
}
const dist = (a: Vec, b: Vec) => hyp(a.x - b.x, a.y - b.y);
const TURNS = Array.from({ length: 13 }, (_, i) => ((i - 6) * 10 * Math.PI) / 180); // 지금 달리는 방향 기준 -60도 ~ +60도
const turnsBy = new Map<number, number[]>(); // N31: 간격을 바꾼 것
const turnsOf = (step?: number): number[] => { if (step === undefined) return TURNS; let t = turnsBy.get(step); if (!t) { const n = Math.round(60 / step); turnsBy.set(step, (t = Array.from({ length: 2 * n + 1 }, (_, i) => ((i - n) * step * Math.PI) / 180))); } return t; };

/**
 * 볼캐리어가 고를 방향. 지금 달리는 방향에서 좌우 60도 안의 후보마다 "전진 + 방향 유지 - 수비수의 위협"을 매긴다. x는 좌우, y는 공격 방향.
 * aim(작전의 겨냥점)을 주면, 볼캐리어가 겨냥점의 깊이에 닿기 전까지는 "전진" 대신 "겨냥점 쪽으로 가는 정도"를 매긴다 (N22. 무게는 전진과 같은 1).
 * 겨냥점이 look보다 가까우면 look만큼 앞에 있는 것으로 본다 (바로 옆의 점을 향해 옆으로 꺾지 않게). 겨냥점의 깊이를 지나면 aim이 없을 때와 같다.
 */
export function chooseHeading(c: Mover, defenders: RunDefender[], rule: RunRule, xMin = -Infinity, xMax = Infinity, aim?: Vec, aimSide = 0): Vec {
  const speed = hyp(c.vel.x, c.vel.y), tau = rule.look / Math.max(speed, 3);
  const h0 = speed > 0.5 ? Math.atan2(c.vel.x, c.vel.y) : 0;
  let best = { x: Math.sin(h0), y: Math.cos(h0) }, bestScore = -Infinity;
  // 겨냥점의 항 (N22). 겨냥점의 깊이에 닿기 전에만 쓴다. 전진의 항은 그대로 두고, 겨냥점의 줄 위에서는 0이 되는 항을 더한다
  const w = rule.wAim ?? DEFAULT_AIM_WEIGHT, kind = aim && c.pos.y < aim.y ? rule.aimKind ?? DEFAULT_AIM_KIND : undefined;
  const missBy = (d: number) => (aimSide ? Math.max(0, aimSide * d) : Math.abs(d)); // aimSide(N56의 B): 그쪽으로 빗나가는 것만 센다
  const forward = (dir: Vec): number => {
    if (!kind) return dir.y;
    const a = aim!;
    if (kind === "lane") return dir.y + w * dir.x * Math.max(-1, Math.min(1, (a.x - c.pos.x) / rule.look));
    if (kind === "miss") return dir.y - w * Math.min(rule.aimCap ?? DEFAULT_AIM_CAP, Math.max(0, missBy(c.pos.x + (dir.x / Math.max(dir.y, 0.2)) * (a.y - c.pos.y) - a.x) - (rule.aimHole ?? DEFAULT_AIM_HOLE)) / rule.look);
    const ax = a.x - c.pos.x, ay = Math.max(a.y - c.pos.y, rule.look), n = hyp(ax, ay); // "line": 미리 적었다가 버린 식. 전진 대신 겨냥점으로 가는 곧은 방향
    return (w * (dir.x * ax + dir.y * ay)) / n;
  };
  const ahead = defenders.map((d) => ({ x: d.pos.x + d.vel.x * tau, y: d.pos.y + d.vel.y * tau })), weight = defenders.map((d) => rule.wThreat * (d.engaged ? rule.wBlocked : 1)); // 방향마다 같으므로 한 번만
  for (const a of turnsOf(rule.turnStep)) {
    const dir = { x: Math.sin(h0 + a), y: Math.cos(h0 + a) }, p = { x: c.pos.x + dir.x * rule.look, y: c.pos.y + dir.y * rule.look };
    let score = forward(dir) + rule.wInertia * Math.cos(a);
    for (let i = 0; i < ahead.length; i++) score -= weight[i] * Math.exp(-dist(p, ahead[i]) / rule.sigma);
    if (p.x < xMin + 1 || p.x > xMax - 1) score -= 2;
    if (score > bestScore) { bestScore = score; best = dir; }
  }
  return best;
}

/**
 * 볼캐리어의 "어느 쪽으로 달릴지"를 바꿔 끼우는 자리 (N15의 후보들). 지금 달리는 방향에서 틀 각도(라디안, 오른쪽이 +)를 낸다.
 * 주면 chooseHeading 대신 0.1초마다 부르고, 그 방향을 다음 0.1초 동안 겨눈다. 속도와 가속의 한계, 접촉과 태클은 그대로다.
 */
export type CarrierPolicy = (c: Mover, defenders: RunDefender[], blockers: Vec[], xMin: number, xMax: number) => number;
export function turned(c: Mover, turn: number): Vec {
  const h = hyp(c.vel.x, c.vel.y) > 0.5 ? Math.atan2(c.vel.x, c.vel.y) : 0;
  return { x: Math.sin(h + turn), y: Math.cos(h + turn) };
}

/** dir를 주면 방향을 고르지 않고 그쪽으로 달린다. aim은 chooseHeading에 넘기는 작전의 겨냥점. */
export function stepCarrier(c: Mover, defenders: RunDefender[], rule: RunRule, dt: number, xMin?: number, xMax?: number, drag = 1, dir0?: Vec, aim?: Vec, aimSide = 0): void {
  const dir = dir0 ?? chooseHeading(c, defenders, rule, xMin, xMax, aim, aimSide);
  const sp = c.lim.vMax * rule.carrierSpeed * drag;
  const next = stepTowardVelocity(c.pos, c.vel, { x: dir.x * sp, y: dir.y * sp }, c.lim, rule.carrierAccel, dt);
  c.pos = next.pos; c.vel = next.vel;
  const s = hyp(c.vel.x, c.vel.y);
  if (drag < 1 && s > sp) c.vel = { x: (c.vel.x * sp) / s, y: (c.vel.y * sp) / s };
}

/** 수비수 한 명을 dt만큼 움직인다. blockers는 공격의 블로커 위치들. 한 번 블로커와 붙으면 벗겨 내거나 블로커가 멀어질 때까지 붙어 있다. shedPace: 벗기까지의 시간을 세는 빠르기 (N32의 chip). slow: 붙어 있지 않을 때 속도의 상한에 곱하는 값 (N36의 brushSlow). */
export function stepRunDefender(d: RunDefender, t: number, carrier: Mover, blockers: Vec[], rule: RunRule, dt: number, blockerVel?: Vec[], shedPace = 1, slow = 1): void {
  if (d.snapY === undefined) d.snapY = d.pos.y; // 처음 부를 때의 자리가 스냅의 자리다 (N24의 거는 조건 (가)에만 쓴다)
  let near = Infinity, nb = -1;
  blockers.forEach((b, i) => { const s = dist(b, d.pos); if (s < near) { near = s; nb = i; } });
  const reach = d.reach ?? rule.contact; // N50: 수비수마다 뽑은 붙는 거리
  d.engaged = !d.free && near < (d.engaged ? 1.5 * reach : reach);
  if (d.engaged) {
    d.engagedTime = (d.engagedTime ?? 0) + dt * shedPace;
    if (d.shedAfter !== undefined && d.engagedTime >= d.shedAfter) { d.free = true; d.engaged = false; }
  }
  const w = d.box, lbs = rule.boxBack, by = (r: Record<DefClass, number>, own?: number) => (w === undefined ? r[d.cls] : r[d.cls] + w * ((own ?? r.lb) - r[d.cls])), pursuit = by(rule.pursuitSpeed, lbs?.speed); // N55
  if (t < by(rule.readDelay, lbs?.read)) { const n = stepTowardVelocity(d.pos, d.vel, { x: 0, y: 0 }, d.lim, 1, dt); d.pos = n.pos; d.vel = n.vel; d.why = "read"; return; }
  const gap = dist(d.pos, carrier.pos), T = Math.min(1.5, gap / d.lim.vMax) * by(rule.leadGain);
  const aim = { x: carrier.pos.x + carrier.vel.x * T, y: carrier.pos.y + carrier.vel.y * T };
  if (rule.frontHold !== undefined && d.cls === "front" && carrier.pos.y < 0) aim.y = Math.max(aim.y, -rule.frontHold); // 라인을 지킨다 (N23): 공이 라인 뒤에 있는 동안 백필드 깊이 쫓아 들어가지 않는다
  // 라인배커가 버티는 깊이 (N38). 라인에 선 수비수(스냅 깊이 EDGE_SNAP_DEPTH 안)와 라인의 끝은 뺀다. 볼캐리어가 라인을 넘으면 풀린다
  const waits = d.cls === "lb" && d.snapY! > EDGE_SNAP_DEPTH && !d.edge && !d.engaged && carrier.pos.y < 0, depth = d.lbDepth ?? rule.lbHold;
  if (waits && depth !== undefined) aim.y = Math.max(aim.y, Math.min(depth, d.snapY!)); // 뒤로 물러나게 하지는 않는다
  let hold = false, follow = false; // N24 후보 D: 이미 거리 안이면 선다. N27 K1: 서는 대신 볼캐리어의 속도로
  if (rule.edgeContain !== undefined || rule.edgeStandoff !== undefined) {
    // 라인의 끝 (N24): (가) 스냅 때 깊이 EDGE_SNAP_DEPTH 안 (나) 붙어 있지 않음 (다) 볼캐리어가 라인 뒤 (라) 볼캐리어가 좌우로 이 수비수 쪽으로 움직임 (마) readDelay 뒤 (위에서 이미 걸렀다)
    const snapY = d.snapY!, sg = Math.sign(d.pos.x - carrier.pos.x);
    if ((rule.edgeOne ? d.edge === true : snapY <= EDGE_SNAP_DEPTH) && (!rule.edgeClasses || rule.edgeClasses.includes(d.cls)) && !d.engaged && carrier.pos.y < 0 && sg * carrier.vel.x > 0 && (rule.edgeGo === undefined || t < rule.edgeGo)) {
      if (rule.edgeContain !== undefined) aim.x = sg > 0 ? Math.max(aim.x, carrier.pos.x + rule.edgeContain) : Math.min(aim.x, carrier.pos.x - rule.edgeContain); // 후보 C: 바깥을 지킨다
      if (rule.edgeStandoff !== undefined) { // 후보 D: 볼캐리어에서 자기 쪽으로 r야드 떨어진 점을 겨냥한다
        const ux = d.pos.x - carrier.pos.x, uy = d.pos.y - carrier.pos.y, g = hyp(ux, uy) || 1e-9;
        const r = d.standoff ?? rule.edgeStandoff; // N26 후보 S: 끝마다 뽑은 거리
        if (g <= r) { if (rule.edgeFollow) follow = true; else hold = true; } else { aim.x = carrier.pos.x + (r * ux) / g; aim.y = carrier.pos.y + (r * uy) / g; }
      }
    }
  }
  if (waits && rule.lbGap !== undefined && (rule.lbGo === undefined || t < rule.lbGo)) {
    if (gap <= rule.lbGap) hold = true; else { aim.x = carrier.pos.x + (rule.lbGap * (d.pos.x - carrier.pos.x)) / gap; aim.y = carrier.pos.y + (rule.lbGap * (d.pos.y - carrier.pos.y)) / gap; }
  }
  const dx = aim.x - d.pos.x, dy = aim.y - d.pos.y, dd = hyp(dx, dy) || 1e-9;
  const goSpeed = rule.edgeSpeed !== undefined && d.edge === true && rule.edgeGo !== undefined && t >= rule.edgeGo ? rule.edgeSpeed : undefined; // N27 K2
  const cap = d.engaged ? Math.min(rule.engagedSpeed, d.lim.vMax) : d.lim.vMax * (carrier.pos.y > 0 ? Math.max(rule.chaseSpeed, pursuit) : goSpeed ?? pursuit) * slow, sp = hold ? 0 : Math.min(cap, 4 * dd);
  const cs = hyp(carrier.vel.x, carrier.vel.y), fk = cs > cap ? cap / cs : 1; // N27 K1: 볼캐리어의 속도 (상한은 같음)
  let want = follow ? { x: carrier.vel.x * fk, y: carrier.vel.y * fk } : { x: (dx / dd) * sp, y: (dy / dd) * sp };
  if (rule.chaseThrough && !d.engaged && !hold && !follow && 4 * dd < cap) { // N28: 움직이는 점을 쫓는 몫을 더한다
    want = { x: 4 * dx + carrier.vel.x, y: 4 * dy + carrier.vel.y };
    const w = hyp(want.x, want.y); if (w > cap) want = { x: (want.x * cap) / w, y: (want.y * cap) / w };
  }
  const n = stepTowardVelocity(d.pos, d.vel, want, d.lim, 1, dt);
  d.pos = n.pos; d.vel = n.vel;
  const s = hyp(d.vel.x, d.vel.y);
  d.why = d.engaged ? "engaged" : hold || follow ? "hold" : s < hyp(want.x, want.y) - 0.25 ? "accel" : 4 * dd < cap ? (4 * gap >= cap ? "lead" : "near") : "cap";
  if (d.engaged && s > cap) d.vel = { x: (d.vel.x * cap) / s, y: (d.vel.y * cap) / s };
  // 붙어 있는 수비수는 블로커가 가는 쪽으로 밀린다
  if (d.engaged && blockerVel && rule.blockCarry > 0 && nb >= 0) d.pos = { x: d.pos.x + blockerVel[nb].x * rule.blockCarry * dt, y: d.pos.y + blockerVel[nb].y * rule.blockCarry * dt };
}

/** 블로커 한 명을 dt만큼 움직인다: 맡은 수비수와 볼캐리어 사이, 수비수 앞 standoff 지점으로. */
export function stepRunBlocker(b: Mover, target: Vec, carrier: Vec, rule: RunRule, dt: number, standoff = rule.standoff, gain = rule.blockGain): void {
  const ux = carrier.x - target.x, uy = carrier.y - target.y, u = hyp(ux, uy) || 1e-9;
  const spot = { x: target.x + (ux / u) * standoff, y: target.y + (uy / u) * standoff };
  let want = { x: gain * (spot.x - b.pos.x), y: gain * (spot.y - b.pos.y) };
  const w = hyp(want.x, want.y);
  if (w > b.lim.vMax) want = { x: (want.x * b.lim.vMax) / w, y: (want.y * b.lim.vMax) / w };
  const n = stepTowardVelocity(b.pos, b.vel, want, b.lim, 1, dt);
  b.pos = n.pos; b.vel = n.vel;
}

/**
 * 블로커마다 맡을 수비수를 정한다. 가까운 짝부터 맺고, 수비수 한 명에 블로커 한 명이 먼저다. 남는 블로커는 가장 가까운 수비수를 같이 막는다.
 * maxReach보다 먼 수비수는 맡지 않는다 (-1). 돌려주는 값은 블로커별 수비수 번호.
 */
export function assignRunBlocks(blockers: Vec[], defenders: Vec[], maxReach = 12): number[] {
  const pairs = blockers.flatMap((b, i) => defenders.map((d, j) => ({ i, j, s: dist(b, d) }))).filter((p) => p.s <= maxReach).sort((a, b) => a.s - b.s);
  const out = blockers.map(() => -1), taken = new Set<number>();
  for (const p of pairs) if (out[p.i] < 0 && !taken.has(p.j)) { out[p.i] = p.j; taken.add(p.j); }
  for (const p of pairs) if (out[p.i] < 0) out[p.i] = p.j;
  return out;
}

// ---- 스킴 블로킹 ----
// 코치의 작전은 라인맨에게 "누구를"이 아니라 "어떤 스킴으로, 어느 쪽으로"를 준다. 누구를 막는지는 수비의 정렬을 보고 규칙으로 정한다.
//  zone: 모두 플레이 쪽으로 흐르며, 자기 앞에서 플레이 쪽 틈에 있는 수비수를 막는다. 앞이 비면 2단계(라인배커)로 오른다.
//  gap:  플레이 쪽 라인맨과 센터는 안쪽(백사이드) 수비수를 내려 막고, 백사이드 가드는 뒤로 돌아(풀) 플레이 쪽 끝에서 처음 만나는 수비수를 막는다.
//  man:  가장 가까운 수비수를 막는다 (스킴이 없을 때의 규칙).
export interface BlockRole { scheme: "man" | "zone" | "gap"; dir: number; wide?: boolean; slot?: number; pull?: boolean; noFront?: boolean; kind?: string; aimX?: number } // aimX: 리드가 들어갈 구멍의 x (볼캐리어의 겨냥점) // kind: 함께 푸는 배정에서 쓸 종류의 이름 (없으면 pull, 아니면 scheme) // noFront: 수비 라인은 맡지 않는다 (와이드 리시버) // dir: 플레이 방향(오른쪽 +1). slot: 0 백사이드 태클 … 4 플레이사이드 태클
export interface SchemeRule {
  zoneFlow: { narrow: number; wide: number }; // 존에서 플레이 쪽으로 흐르는 속도(yd/s)
  zoneStep: number;      // 흐르기 시작할 때까지(초)
  zoneTrack: number;     // 자기 길(0이면 맡은 수비수만 따라가고 1이면 자기 길만 간다)
  zoneTrackWide?: number; // 넓은 존만 따로 두는 zoneTrack (N59의 W). 없으면 zoneTrack 그대로
  reach?: { until: number; speed: number; accel?: number; delay?: number }; // 넓은 존의 첫걸음 (N59의 R): 스냅 뒤 until초까지 좌우로는 맡은 수비수를 보지 않고 speed(yd/s)로 옆으로 간다. 앞뒤는 그대로. 라인에 선 타이트엔드도 넓은 존의 배역이면 함께 간다. accel: 그동안 가속 한계에 곱하는 값, delay: 떠날 때까지 서 있는 시간(초) (N60의 A. 없으면 1과 0). 없으면 끔
  zoneClimb: number;     // 맡은 수비수가 없을 때 올라가는 속도(yd/s)
  zoneBack: number;      // 자기보다 백사이드로 이만큼까지의 수비수는 자기 몫(야드)
  zoneFront: number;     // 자기보다 플레이 쪽으로 이만큼까지의 수비수는 자기 몫(야드)
  lineDepth: number;     // 스크리미지 라인에서 이 깊이까지를 1단계(라인 위)로 본다(야드)
  downWin: number;       // 갭: 내려 막을 수비수를 찾는 폭, 자기보다 백사이드로(야드)
  pullDepth: number;     // 풀: 뒤로 물러나는 깊이(야드)
  pullPast: number;      // 풀: 플레이사이드 태클의 자리에서 이만큼 더 간 곳에서 올라간다(야드)
  pullSpeed: number;     // 풀: 달리는 속도 (최고 속도에 곱하는 값)
  pullMeet: number;      // 풀: 가는 길에 이 거리 안으로 들어온, 아무도 맡지 않은 수비수를 막는다(야드)
  hingeFlow: number;     // 갭: 백사이드 태클이 맡을 수비수가 없을 때 안쪽으로 닫는 속도(yd/s)
  kick?: number;         // 갭 (N35): 주면 풀하는 가드가 플레이 쪽 끝의 수비수를 제 몫으로 잡아 두고 다른 블로커는 그 수비수를 고르지 않는다. 값은 끝의 수비수가 맨 끝의 라인맨보다 안쪽에 서도 되는 거리(야드. 음수면 그만큼 바깥에 서 있어야 한다). 없으면 잡아 두지 않는다
  kickHelp?: "inside" | "idle"; // 갭 (N35): kick과 함께, 맡을 수비수가 없는 플레이 쪽 라인맨은 안쪽의 가장 가까운 1단계 수비수를 이웃과 함께 막는다. inside(K2)면 바깥의 2단계로 오르지도 않는다
  pull2Past?: boolean;   // Counter (N35의 K3): 두 번째 풀러는 센터의 자리를 지나기 전에는 만나는 수비수를 막지 않고 지나간다
  wrClimb?: [number, number]; // W2 (N65, N69): 떨어져 선 리시버가 맡은 사람이 박스에 섰으면 놓고 올라간다 [폭(야드), 오르는 속도(yd/s)]. 없으면 따라간다
  wrOne?: boolean;       // N78: wrClimb과 함께, 놓은 그 한 사람만 다시 막지 않고, 박스는 라인의 양 끝에서 잰다 (BOX_BACK의 무게가 0.5 이상)
  shared?: boolean;      // 구조의 스위치 (N14b). true면 종류마다 차례로 고르지 않고 모든 종류가 한 배정 문제를 함께 푼다 (assignShared)
}
// 값은 scheme_fit.ts가 실제 런(2017 시즌, 라인맨 5명)의 절반에 맞춘 것이고 params/run_scheme.json과 같아야 한다.
export const DEFAULT_SCHEME_RULE: SchemeRule = {
  zoneFlow: { narrow: 2, wide: 4 }, zoneStep: 0, zoneTrack: 0.3, zoneClimb: 1.5, zoneBack: 0, zoneFront: 2, lineDepth: 3,
  downWin: 0.5, pullDepth: 0.25, pullPast: 5, pullSpeed: 0.5, pullMeet: 2.5, hingeFlow: 0.5,
  wrClimb: WR_CLIMB, wrOne: true, // 맞춘 값이 아니라 뜻 (사람이 정하고 N78에서 켬). --no-wr-release로 끔
};
/** 새로 넣은 종류(N14b의 4, 5단계)의 상수. 손으로 정한 값이고 자료에 맞추지 않았다 (실제 런의 스킴 표시에는 Counter와 Iso가 따로 없다).
 *  pull2Inside: 두 번째 풀러는 첫 풀러보다 이만큼 안쪽에서 올라간다(야드). pull2Delay: 두 번째 풀러가 떠날 때까지(초).
 *  leadDepth: 리드가 향하는 자리는 구멍에서 스크리미지 라인을 이만큼 넘은 곳(야드). leadMeet: 가는 길에 이 거리 안으로 들어온 수비수를 막는다(야드). leadSide: 리드가 맡을 라인배커는 구멍에서 좌우로 이 거리 안(야드). */
export const KIND_CONST = { pull2Inside: 2.5, pull2Delay: 0.3, leadDepth: 1, leadMeet: 2.5, leadSide: 4 };
export interface BlockState { role: BlockRole; home: Vec; target: number; pullTo?: number; arrived?: boolean; reserved?: number; meetFrom?: number; touched?: boolean; climb?: number; boxed?: number } // reserved: 함께 푸는 배정이 풀러에게 맡긴 수비수 (가서 만난다). climb: 맡은 사람을 놓고 올라가는 속도 (W2), boxed: 놓은 뒤에 막지 않을 수비수들 (비트)
/** 다른 블로커가 맡은(또는 맡기로 한) 수비수인가. */
export const claimedBy = (plan: BlockState[], i: number) => (q: number) => { for (let m = 0; m < plan.length; m++) if (m !== i && (plan[m].target === q || plan[m].reserved === q)) return true; return false; };

/**
 * 블로커마다 맡을 수비수를 정한다. 스킴이 있는 라인맨이 먼저 규칙대로 고르고, 나머지(man)는 남은 수비수 중 가까운 짝부터 맺는다.
 * 모두 man이면 assignRunBlocks와 같다. 풀하는 선수는 여기서 정하지 않고 가면서 만난다.
 */
export function assignSchemeBlocks(blockers: { pos: Vec; role: BlockRole }[], defenders: { pos: Vec; cls: DefClass }[], sr: SchemeRule = DEFAULT_SCHEME_RULE, maxReach = 12, leave = -1): BlockState[] {
  const st = assignBlocks(blockers, defenders, sr, maxReach, leave);
  if (sr.wrClimb) releaseBox(st, defenders, sr.wrClimb, sr.wrOne === true);
  return st;
}
/** 떨어져 선 리시버(맨 블록, 수비 라인을 맡지 않음, 라인의 무리 밖)가 맡은 사람이 width보다 안쪽의 박스에 섰으면 놓는다. 다른 사람의 배정은 그대로. run.rs의 release_box와 같다. */
function releaseBox(st: BlockState[], defenders: { pos: Vec }[], [width, speed]: [number, number], one: boolean): void {
  const span = lineSpan(st.map((s) => s.home)); if (!span) return;
  const [lo, hi] = span;
  for (const s of st) {
    if (!(s.role.noFront && s.role.scheme === "man" && s.role.kind === undefined && (s.home.x < lo || s.home.x > hi)) || s.target < 0) continue;
    const inside = s.home.x < lo ? 1 : -1, edge = s.home.x < lo ? lo : hi, j = s.target;
    const boxed = (d: Vec) => one ? boxWeight(d, span, BOX_BACK) >= 0.5 : boxWeight(d, [edge, edge], BOX_BACK) >= 0.5 || ((d.x - edge) * inside > 0 && d.y <= 7);
    if (!boxed(defenders[j].pos) || (defenders[j].pos.x - s.home.x) * inside <= width) continue;
    s.target = -1; s.climb = speed;
    s.boxed = one ? 1 << j : defenders.reduce((b, d, q) => boxed(d.pos) ? b | 1 << q : b, 0);
  }
}
function assignBlocks(blockers: { pos: Vec; role: BlockRole }[], defenders: { pos: Vec; cls: DefClass }[], sr: SchemeRule, maxReach: number, leave: number): BlockState[] {
  if (sr.shared) return assignShared(blockers, defenders, sr, maxReach, leave);
  const st: BlockState[] = blockers.map((b) => ({ role: b.role, home: { ...b.pos }, target: -1 }));
  const taken = new Set<number>(leave >= 0 ? [leave] : []); // leave: 아무도 맡지 못하게 비워 둘 수비수 (N36의 대조군 U)
  const pick = (i: number, ok: (o: number, depth: number, j: number) => boolean) => {
    const b = blockers[i]; let best = -1, bd = Infinity;
    defenders.forEach((d, j) => {
      if (taken.has(j)) return;
      const o = (d.pos.x - b.pos.x) * b.role.dir, depth = d.pos.y - b.pos.y, s = dist(d.pos, b.pos);
      if (ok(o, depth, j) && s < bd) { bd = s; best = j; }
    });
    if (best >= 0) { st[i].target = best; taken.add(best); }
    return best >= 0;
  };
  const line = blockers.map((b, i) => i).filter((i) => blockers[i].role.scheme !== "man").sort((a, b) => (blockers[b].role.slot ?? 0) - (blockers[a].role.slot ?? 0)); // 플레이 쪽부터
  const first = sr.kick === undefined ? undefined : line.find((i) => blockers[i].role.pull && blockers[i].role.kind !== "pull2");
  if (first !== undefined) { // 킥아웃할 끝의 수비수는 풀러의 몫 (N35). 라인의 안쪽에 선 수비수는 내려 막을 몫이라 비워 두지 않는다
    const dir = blockers[first].role.dir, e = lineEdges(blockers.map((b) => b.pos), defenders.map((d) => d.pos))[dir > 0 ? "right" : "left"], outer = Math.max(...line.filter((i) => !blockers[i].role.pull).map((i) => blockers[i].pos.x * dir));
    if (e >= 0 && e !== leave && defenders[e].pos.x * dir >= outer - sr.kick!) { st[first].reserved = e; taken.add(e); }
  }
  for (const i of line) {
    const r = blockers[i].role;
    if (r.pull) { // 플레이 쪽 맨 끝의 라인맨을 지나서 올라간다
      const edge = Math.max(...line.filter((m) => !blockers[m].role.pull).map((m) => blockers[m].pos.x * r.dir), blockers[i].pos.x * r.dir);
      st[i].pullTo = (edge + sr.pullPast - (r.kind === "pull2" ? KIND_CONST.pull2Inside : 0)) * r.dir;
      if (sr.pull2Past && r.kind === "pull2") st[i].meetFrom = blockers[line.find((m) => blockers[m].role.slot === 2) ?? i].pos.x;
      continue;
    }
    if (r.scheme === "zone") pick(i, (o, depth) => o >= -sr.zoneBack && o <= sr.zoneFront && depth <= sr.lineDepth);
    else if (r.slot === 0) pick(i, (o, depth) => o >= -2.5 && o <= 2.5 && depth <= sr.lineDepth); // 백사이드 태클: 자기 앞과 양옆
    else {
      const help = sr.kickHelp && first !== undefined && (r.slot ?? 0) >= 3;
      if (pick(i, (o, depth) => o >= -sr.downWin && o <= 0.5 && depth <= sr.lineDepth) || pick(i, (o, depth) => o >= -sr.downWin - 1 && o <= (help && sr.kickHelp === "inside" ? 0.5 : 2) && depth <= 7) || !help) continue; // 내려 막을 수비수가 없으면 2단계로 오른다
      let bd = Infinity; defenders.forEach((d, j) => { const s = dist(d.pos, blockers[i].pos); if (j !== st[first].reserved && j !== leave && d.pos.y <= sr.lineDepth && (d.pos.x - blockers[i].pos.x) * r.dir <= 0.5 && s < bd) { bd = s; st[i].target = j; } }); // 안쪽을 함께 막는다
    }
  }
  // 앞이 빈 존 라인맨은 2단계에서 가장 가까운 수비수
  for (const i of line) if (st[i].target < 0 && blockers[i].role.scheme === "zone") pick(i, (o, depth) => o >= -1 && o <= sr.zoneFront + 1.5 && depth <= 7);
  const rest = blockers.map((_, i) => i).filter((i) => blockers[i].role.scheme === "man" && blockers[i].role.kind !== "lead");
  // 리드는 구멍으로 가서 만난다. 맡을 라인배커는 남은 블로커가 짝을 맺기 전에 먼저 잡아 둔다 (두 번째 시도. 첫 시도는 잡아 두지 않고 가는 길에 만나는 수비수를 막았고, 라인맨이 라인배커를 먼저 가져가서 L1이 35%였다)
  blockers.forEach((b, i) => { if (b.role.kind !== "lead") return; const hx = (st[i].pullTo = b.role.aimX ?? b.pos.x); let bd = Infinity;
    defenders.forEach((d, j) => { const s = dist(d.pos, { x: hx, y: KIND_CONST.leadDepth }); if (!taken.has(j) && d.cls === "lb" && Math.abs(d.pos.x - hx) <= KIND_CONST.leadSide && s < bd) { bd = s; st[i].reserved = j; } });
    if (st[i].reserved !== undefined) taken.add(st[i].reserved!); });
  const pairs = rest.flatMap((i) => defenders.map((d, j) => ({ i, j, s: dist(blockers[i].pos, d.pos) }))).filter((p) => p.s <= maxReach && p.j !== leave && !(blockers[p.i].role.noFront && defenders[p.j].cls === "front") && !(first !== undefined && st[first].reserved === p.j)).sort((a, b) => a.s - b.s);
  for (const p of pairs) if (st[p.i].target < 0 && !taken.has(p.j)) { st[p.i].target = p.j; taken.add(p.j); }
  for (const p of pairs) if (st[p.i].target < 0) st[p.i].target = p.j;
  return st;
}

// ---- 함께 푸는 배정 (N14b의 구조 S1) ----
// 종류는 "이 블로커가 이 수비수를 맡기 어려운 정도"(야드. 맡을 수 없으면 Infinity)와, 언제 만나는가(스냅 때부터 / 가서), 어디로 가는가만 내놓는다. 기하와 값은 차례로 고르는 규칙이 보던 것과 같다.
// 배정은 하나의 문제다: 짝의 어려운 정도의 합 + 아무도 맡지 않은 수비수의 벌점의 합이 가장 작은 배정. 종류를 더할 때 배정 함수는 고치지 않고 BLOCK_KINDS에 한 줄을 더한다.
/** 박스(라인의 양 끝에서 boxPad 바깥까지)에서 아무도 맡지 않은 수비수의 벌점: 1단계 firstLevel, secondDepth까지의 2단계 secondLevel.
 *  첫 시도는 손으로 정한 값(firstLevel 10, secondLevel 3, boxPad 2)이었고, 두 번째 시도에서 셋을 개발용 칸에 맞췄다 (shared_fit.ts). secondDepth는 맞추지 않았다. */
export const SHARED = { firstLevel: 10, secondLevel: 10, boxPad: 4, secondDepth: 7 };
type Blk = { pos: Vec; role: BlockRole };
type BlockCost = (b: Blk, d: { pos: Vec; cls: DefClass }, sr: SchemeRule, maxReach: number) => number;
/** 종류 하나. later: 맡은 수비수를 스냅 때부터 쫓지 않고 가서 만난다 (풀). spot: 가서 올라갈 자리의 x. double: 맡을 수비수가 남지 않으면 가장 가까운 수비수를 같이 막는다. */
export interface BlockKind { cost: BlockCost; later?: boolean; spot?: (b: Blk, line: Blk[], sr: SchemeRule) => number; double?: boolean }
const geo = (b: Blk, d: { pos: Vec }) => ({ o: (d.pos.x - b.pos.x) * b.role.dir, depth: d.pos.y - b.pos.y, s: dist(d.pos, b.pos) });
/** 풀러가 올라갈 자리: 플레이 쪽 맨 끝의 (풀하지 않는) 라인맨을 지나서. 차례로 고르는 규칙과 같다. */
const pullSpot = (b: Blk, line: Blk[], sr: SchemeRule, inside = 0) => (Math.max(...line.filter((m) => !m.role.pull).map((m) => m.pos.x * b.role.dir), b.pos.x * b.role.dir) + sr.pullPast - inside) * b.role.dir;
export const BLOCK_KINDS: Record<string, BlockKind> = {
  man: { double: true, cost: (b, d, _, maxReach) => { const g = geo(b, d); return g.s <= maxReach && !(b.role.noFront && d.cls === "front") ? g.s : Infinity; } },
  zone: { cost: (b, d, sr) => { const g = geo(b, d); return (g.depth <= sr.lineDepth && g.o >= -sr.zoneBack && g.o <= sr.zoneFront) || (g.depth <= SHARED.secondDepth && g.o >= -1 && g.o <= sr.zoneFront + 1.5) ? g.s : Infinity; } },
  gap: { cost: (b, d, sr) => { const g = geo(b, d);
    if (b.role.slot === 0) return g.depth <= sr.lineDepth && Math.abs(g.o) <= 2.5 ? g.s : Infinity;
    return (g.depth <= sr.lineDepth && g.o >= -sr.downWin && g.o <= 0.5) || (g.depth <= SHARED.secondDepth && g.o >= -sr.downWin - 1 && g.o <= 2) ? g.s : Infinity; } },
  // 풀러: 플레이 쪽으로 가는 길에서 만나는 차례(길을 따라간 거리)와 깊이
  pull: { later: true, spot: (b, line, sr) => pullSpot(b, line, sr), cost: (b, d) => { const g = geo(b, d); return g.o > 1 && g.depth > -3 && g.depth <= SHARED.secondDepth ? g.o - 1 + Math.abs(g.depth) : Infinity; } },
  // 두 번째 풀러 (Counter): 첫 풀러보다 안쪽으로 올라가 2단계의 수비수를 맡는다
  pull2: { later: true, spot: (b, line, sr) => pullSpot(b, line, sr, KIND_CONST.pull2Inside), cost: (b, d, sr) => { const g = geo(b, d); return g.o > 1 && d.pos.y > sr.lineDepth - 1.5 && d.pos.y <= SHARED.secondDepth ? g.o - 1 + Math.abs(g.depth) : Infinity; } },
  // 리드 (Iso): 구멍 근처의 라인배커를 맡고, 구멍으로 들어가서 만난다
  lead: { later: true, spot: (b) => b.role.aimX ?? b.pos.x, cost: (b, d) => { const hx = b.role.aimX ?? b.pos.x; return d.cls === "lb" && Math.abs(d.pos.x - hx) <= KIND_CONST.leadSide && d.pos.y <= SHARED.secondDepth ? dist(d.pos, { x: hx, y: KIND_CONST.leadDepth }) : Infinity; } },
};
export const kindOf = (r: BlockRole) => r.kind ?? (r.pull ? "pull" : r.scheme);
/** 박스의 좌우 끝: 스크리미지 라인에 선 블로커 중 2.5야드 안으로 이어진 가장 큰 무리(라인맨과 붙은 타이트엔드). */
function boxOf(blockers: { pos: Vec }[]): [number, number] {
  const xs = blockers.filter((b) => Math.abs(b.pos.y) <= 1.5).map((b) => b.pos.x).sort((a, b) => a - b);
  let best: [number, number] = [0, -1], from = 0;
  for (let i = 0; i <= xs.length; i++) if (i === xs.length || (i > 0 && xs[i] - xs[i - 1] > 2.5)) { if (i - from > best[1] - best[0] + 1) best = [from, i - 1]; from = i; }
  return best[1] < best[0] ? [Infinity, -Infinity] : [xs[best[0]] - SHARED.boxPad, xs[best[1]] + SHARED.boxPad];
}
export function assignShared(blockers: Blk[], defenders: { pos: Vec; cls: DefClass }[], sr: SchemeRule = DEFAULT_SCHEME_RULE, maxReach = 12, leave = -1): BlockState[] {
  const st: BlockState[] = blockers.map((b) => ({ role: b.role, home: { ...b.pos }, target: -1 }));
  const nB = blockers.length, nD = defenders.length, full = 1 << nD, [x0, x1] = boxOf(blockers), kinds = blockers.map((b) => BLOCK_KINDS[kindOf(b.role)] ?? BLOCK_KINDS.man);
  const pen = defenders.map((d, j) => (j === leave || d.pos.x < x0 || d.pos.x > x1 ? 0 : d.pos.y <= sr.lineDepth ? SHARED.firstLevel : d.pos.y <= SHARED.secondDepth ? SHARED.secondLevel : 0));
  const cost = blockers.map((b, i) => defenders.map((d, j) => (j === leave ? Infinity : kinds[i].cost(b, d, sr, maxReach))));
  // 블로커를 차례로 놓으며 "이미 맡긴 수비수의 집합"마다 가장 작은 합을 든다. choice[i][mask]: 블로커 i가 고른 수비수(-1은 아무도)
  let f = new Float64Array(full).fill(Infinity); f[0] = 0;
  const choice = blockers.map(() => new Int8Array(full).fill(-2));
  for (let i = 0; i < nB; i++) {
    const g = new Float64Array(full).fill(Infinity), ch = choice[i];
    for (let m = 0; m < full; m++) { const v = f[m]; if (v === Infinity) continue;
      if (v < g[m]) { g[m] = v; ch[m] = -1; }
      for (let j = 0; j < nD; j++) { if (m & (1 << j)) continue; const c = cost[i][j]; if (c === Infinity) continue; const m2 = m | (1 << j); if (v + c < g[m2]) { g[m2] = v + c; ch[m2] = j; } } }
    f = g;
  }
  let bestMask = 0, best = Infinity;
  for (let m = 0; m < full; m++) { if (f[m] === Infinity) continue; let v = f[m]; for (let j = 0; j < nD; j++) if (!(m & (1 << j))) v += pen[j]; if (v < best - 1e-12) { best = v; bestMask = m; } }
  for (let i = nB - 1, m = bestMask; i >= 0; i--) { const j = choice[i][m]; if (j >= 0) { if (kinds[i].later) st[i].reserved = j; else st[i].target = j; m &= ~(1 << j); } }
  const line = blockers.filter((b) => b.role.scheme !== "man");
  blockers.forEach((b, i) => {
    if (kinds[i].spot) st[i].pullTo = kinds[i].spot!(b, line, sr);
    if (kinds[i].double && st[i].target < 0) { let bd = Infinity; defenders.forEach((d, j) => { const c = cost[i][j]; if (c < bd) { bd = c; st[i].target = j; } }); }
  });
  return st;
}

/** spot으로 간다. lead는 spot이 움직이는 속도: 더해 주지 않으면 움직이는 자리를 항상 뒤에서 쫓게 된다. */
const moveTo = (b: Mover, spot: Vec, gain: number, dt: number, cap = 1, lead: Vec = { x: 0, y: 0 }, accel = 1) => {
  let want = { x: lead.x + gain * (spot.x - b.pos.x), y: lead.y + gain * (spot.y - b.pos.y) };
  const w = hyp(want.x, want.y), vm = b.lim.vMax * cap;
  if (w > vm) want = { x: (want.x * vm) / w, y: (want.y * vm) / w };
  const n = stepTowardVelocity(b.pos, b.vel, want, b.lim, accel, dt);
  b.pos = n.pos; b.vel = n.vel;
};

/** 스킴이 있는 블로커 한 명을 dt만큼 움직인다. defenders는 지금 위치, claimed는 다른 블로커가 맡은 수비수. */
export function stepSchemeBlocker(b: Mover, st: BlockState, t: number, defenders: Vec[], claimed: (j: number) => boolean, carrier: Vec, rule: RunRule, sr: SchemeRule, dt: number): void {
  const r = st.role, tgt = st.target >= 0 ? defenders[st.target] : undefined, so = r.pull || r.kind === "lead" ? rule.pullStandoff ?? rule.standoff : rule.standoff; // N51
  const first = r.pull && r.kind !== "pull2", meetAt = first ? rule.pullMeet ?? sr.pullMeet : sr.pullMeet; // N52
  const close = (d: Vec) => { if (first && rule.pullGain !== undefined && dist(d, b.pos) < rule.contact) st.touched = true; stepRunBlocker(b, d, carrier, rule, dt, so, first && !st.touched ? rule.pullGain : undefined); }; // N52: 맡은 수비수에게 다가간다
  const nearestFree = (ok: (o: number, depth: number) => boolean, reach: number) => {
    let best = -1, bd = reach;
    defenders.forEach((d, j) => { if ((st.boxed ?? 0) >> j & 1 || claimed(j)) return; const s = dist(d, b.pos); if (s < bd && ok((d.x - b.pos.x) * r.dir, d.y - b.pos.y)) { bd = s; best = j; } });
    return best;
  };
  if (r.kind === "lead" && !tgt) { // 리드: 구멍으로 먼저 들어가, 올라오는 수비수를 만나면 막는다
    const hole = { x: st.pullTo!, y: KIND_CONST.leadDepth }, res = st.reserved ?? -1; // 함께 푸는 배정이 맡긴 수비수가 있으면 그 수비수만 만난다
    const meet = res >= 0 ? (dist(defenders[res], b.pos) < KIND_CONST.leadMeet ? res : -1) : nearestFree((_, depth) => depth > -0.5, KIND_CONST.leadMeet);
    if (meet >= 0) { st.target = meet; stepRunBlocker(b, defenders[meet], carrier, rule, dt, so); return; }
    if (b.pos.y >= hole.y - 0.3) st.arrived = true;
    if (st.arrived) { const up = res >= 0 ? res : nearestFree((_, depth) => depth > -1, 8); if (up >= 0) { st.target = up; stepRunBlocker(b, defenders[up], carrier, rule, dt, so); return; } moveTo(b, { x: b.pos.x, y: b.pos.y + 2 }, rule.blockGain, dt); return; }
    moveTo(b, hole, 4, dt); return;
  }
  if (!tgt && st.climb !== undefined) { // 박스의 사람을 놓은 리시버. 곧게 올라가며 앞에서 만나는, 아무도 맡지 않은 수비수를 막는다
    const up = st.climb; st.target = nearestFree((_, depth) => depth > -0.5, sr.pullMeet);
    if (st.target >= 0) close(defenders[st.target]); else moveTo(b, { x: st.home.x, y: st.home.y + up * t }, rule.blockGain, dt, 1, { x: 0, y: up });
    return;
  }
  if (r.scheme === "man" || (tgt && !(r.scheme === "zone"))) {
    if (tgt) close(tgt);
    return;
  }
  if (r.pull) { // 아직 아무도 만나지 못한 풀러
    if (r.kind === "pull2" && t < KIND_CONST.pull2Delay) return; // 두 번째 풀러는 첫 풀러가 지나간 뒤에 떠난다
    const goal = { x: st.pullTo!, y: st.home.y - sr.pullDepth };
    const res = st.reserved ?? -1; // 함께 푸는 배정이 맡긴 수비수가 있으면 그 수비수만 만난다
    const near = (b.pos.x - st.home.x) * r.dir > 1 && (st.meetFrom === undefined || (b.pos.x - st.meetFrom) * r.dir > 0) ? (res >= 0 ? (dist(defenders[res], b.pos) < meetAt ? res : -1) : nearestFree((o, depth) => o > -0.5 && depth > -3, meetAt)) : -1; // 뒤로 뚫고 들어온 수비수도 만나면 막는다
    if (near >= 0) { st.target = near; close(defenders[near]); return; }
    if ((b.pos.x - goal.x) * r.dir >= -0.3) st.arrived = true;
    if (st.arrived) { // 올라가며 가장 가까운, 아무도 맡지 않은 수비수를 찾는다
      const up = res >= 0 ? res : nearestFree((_, depth) => depth > -3, 8);
      if (up >= 0) { st.target = up; close(defenders[up]); return; }
      moveTo(b, { x: b.pos.x, y: b.pos.y + 2 }, rule.blockGain, dt, sr.pullSpeed); return;
    }
    moveTo(b, goal, 4, dt, sr.pullSpeed); return;
  }
  if (r.scheme === "zone") {
    const flow = t > sr.zoneStep ? r.dir * (r.wide ? sr.zoneFlow.wide : sr.zoneFlow.narrow) : 0, xf = st.home.x + r.dir * (r.wide ? sr.zoneFlow.wide : sr.zoneFlow.narrow) * Math.max(0, t - sr.zoneStep);
    const reach = r.wide && sr.reach && t <= sr.reach.until ? sr.reach : undefined, track = r.wide ? sr.zoneTrackWide ?? sr.zoneTrack : sr.zoneTrack; // N59
    if (reach && t <= (reach.delay ?? 0)) return; // 아직 떠나지 않음
    if (reach) { // 첫걸음: 좌우는 옆으로 흐르는 길, 앞뒤는 아래의 규칙과 같음
      if (!tgt && t > sr.zoneStep) st.target = nearestFree((o, depth) => o >= -1 && o <= 3 && depth >= -0.5 && depth <= 3, 3.5);
      const g = st.target >= 0 ? defenders[st.target] : undefined, y = g ? g.y + ((carrier.y - g.y) / (hyp(carrier.x - g.x, carrier.y - g.y) || 1e-9)) * rule.standoff : st.home.y + sr.zoneClimb * t;
      moveTo(b, { x: st.home.x + r.dir * reach.speed * (t - (reach.delay ?? 0)), y }, rule.blockGain, dt, 1, { x: r.dir * reach.speed, y: g ? 0 : sr.zoneClimb }, reach.accel); return;
    }
    if (tgt) {
      const ux = carrier.x - tgt.x, uy = carrier.y - tgt.y, u = hyp(ux, uy) || 1e-9;
      moveTo(b, { x: (1 - track) * (tgt.x + (ux / u) * rule.standoff) + track * xf, y: tgt.y + (uy / u) * rule.standoff }, rule.blockGain, dt, 1, { x: track * flow, y: 0 }); return;
    }
    const show = t > sr.zoneStep ? nearestFree((o, depth) => o >= -1 && o <= 3 && depth >= -0.5 && depth <= 3, 3.5) : -1;
    if (show >= 0) { st.target = show; stepRunBlocker(b, defenders[show], carrier, rule, dt, so); return; }
    moveTo(b, { x: xf, y: st.home.y + sr.zoneClimb * t }, rule.blockGain, dt, 1, { x: flow, y: sr.zoneClimb }); return;
  }
  // 갭에서 맡을 수비수가 없는 라인맨(주로 백사이드 태클): 플레이 쪽으로 닫는다
  moveTo(b, { x: st.home.x + r.dir * sr.hingeFlow * t, y: st.home.y + 0.3 * t }, rule.blockGain, dt);
}

export interface RunInput {
  carrierScript: Vec[];   // 핸드오프까지 볼캐리어가 갈 길 (0.1초 간격, 첫 점이 스냅). 마지막 점 뒤부터 스스로 진로를 고른다
  carrierLim: MotionLimits;
  blockers: { pos: Vec; lim: MotionLimits; role?: BlockRole }[];   // role이 없으면 man (가장 가까운 수비수)
  defenders: { pos: Vec; lim: MotionLimits; cls: DefClass }[];
  xMin?: number; xMax?: number; goalY?: number;
  schemeRule?: SchemeRule;
  aim?: Vec;              // 작전의 겨냥점 (스크리미지 라인 기준 좌표). 주면 볼캐리어가 공을 받은 뒤 겨냥점의 깊이에 닿기 전까지 그쪽을 향한다 (N22). 실제 스냅을 돌리는 길은 주지 않는다
  lane?: LanePlay;        // N56: 구멍을 고를 때 작전에서 읽는 것 (방향, 공의 좌우, 컷백 허용, 난수의 줄기). rule.lane이 있을 때만 쓴다
  carrierPolicy?: CarrierPolicy; // 볼캐리어의 방향 고르기를 바꿔 끼운다 (없으면 chooseHeading)
  planFrom?: { blockers: Vec[]; defenders: Vec[] }; // 진단용 (N31): 스냅 때의 결정(누가 누구를 맡는가, 누가 라인의 끝인가)을 이 자리로 정한다. 움직임은 진짜 자리에서 시작한다
  planSchedule?: number[][]; // 진단용 (N37의 D4): 0.1초마다 블로커의 맡은 수비수를 이것으로 바꾼다 (끝난 뒤에는 마지막 것. -1은 그대로 둠)
  planTargets?: number[];  // 진단용 (N37의 천장): 스냅 때의 배정을 규칙 대신 이것으로 한다 (블로커마다 수비수의 번호, -1은 스냅 때 아무도 맡지 않음). fixedTargets와 달리 존의 흐름은 그대로다. 수비수를 받은 풀러와 리드는 돌아가지 않고 곧장 그 수비수에게 간다
  ghosts?: number[];       // 진단용 (N55의 A2): 이 수비수들은 어느 블로커와도 붙지 않고 어느 블로커도 맡지 않는다
  leave?: number;          // 진단용 (N36의 대조군 U): 이 번호의 수비수는 스냅 때도 가면서도 어느 블로커도 맡지 않는다
  fixedTargets?: number[]; // 진단용: 블로커마다 맡을 수비수를 정해 준다 (-1은 아무도 맡지 않고 제자리). 주면 스킴의 움직임 없이 모두 그 수비수만 따라가 막는다
}
export interface RunOutcome {
  carrier: Vec[]; blockers: Vec[][]; defenders: Vec[][];   // 0.1초 간격 궤적
  contactTime?: number; contactY?: number;                 // 첫 접촉
  endTime: number; gain: number; ended: "tackle" | "out_of_bounds" | "touchdown" | "time";
  laneX?: number;                                          // N56의 pick: 뽑은 구멍의 좌우
  engaged?: { mine: number; brush: number };               // 첫 접촉까지 붙어 있던 시간(초, 수비수의 합). 맡은 블로커가 거리 안에 있던 것과 없던 것. rule.chip을 준 때만 (N32)
}

/**
 * N36의 pick: 일이 없는 블로커(맡은 수비수가 없거나, 맡은 수비수를 다른 블로커도 맡고 있음)가 붙는 거리 안에 들어온, 아무도 맡지 않은 수비수를 맡는다.
 * 아직 아무도 만나지 못한 풀러와 리드는 자기 규칙이 있어 뺀다. 이미 벗겨 낸 수비수는 붙지 않으므로 맡지 않는다.
 */
export function pickUp(bs: Mover[], plan: BlockState[], ds: RunDefender[], contact: number, leave?: number): void {
  ds.forEach((d, q) => {
    if (q === leave || d.free || plan.some((st) => st.target === q || st.reserved === q)) return;
    let best = -1, bd = contact;
    plan.forEach((st, i) => { const s = dist(bs[i].pos, d.pos); if (s >= bd) return;
      const idle = st.target < 0 ? !st.role.pull && st.role.kind !== "lead" : claimedBy(plan, i)(st.target);
      if (idle && !(st.role.noFront && d.cls === "front")) { bd = s; best = i; } });
    if (best >= 0) plan[best].target = q;
  });
}

/** 스냅부터 태클까지 런 플레이를 실행한다. random이 없으면 블로커는 끝까지 버티고, 접촉한 시간이 1/tackleRate초 쌓이면 쓰러진다. */
export function simulateRun(inp: RunInput, rule: RunRule = DEFAULT_RUN_RULE, duration = 10, random?: () => number, dt = 0.02): RunOutcome {
  const sub = Math.round(0.1 / dt), hand = inp.carrierScript.length - 1;
  const c: Mover = { pos: { ...inp.carrierScript[0] }, vel: { x: 0, y: 0 }, lim: inp.carrierLim };
  const bs: Mover[] = inp.blockers.map((b) => ({ pos: { ...b.pos }, vel: { x: 0, y: 0 }, lim: b.lim }));
  const ds: RunDefender[] = inp.defenders.map((d) => ({ pos: { ...d.pos }, vel: { x: 0, y: 0 }, lim: d.lim, cls: d.cls,
    shedAfter: random && rule.shedRate > 0 ? -Math.log(1 - random()) / rule.shedRate : undefined }));
  if (rule.edgeOne) { const e = lineEdges(inp.planFrom?.blockers ?? inp.blockers.map((b) => b.pos), inp.planFrom?.defenders ?? inp.defenders.map((d) => d.pos)); for (const j of [e.left, e.right]) if (j >= 0) { ds[j].edge = true; if (rule.edgeStandoffQ) ds[j].standoff = quantileDraw(rule.edgeStandoffQ, random ? random() : 0.5); } } // N25, N26 S
  markBox(ds, bs.map((b) => b.pos), rule); // N55
  if (rule.lbHoldQ) for (const d of ds) if (d.cls === "lb") d.lbDepth = quantileDraw(rule.lbHoldQ, random ? random() : 0.5); // N38 Q
  if (rule.contactQ && random) for (const d of ds) d.reach = quantileDraw(rule.contactQ, random()); // N50 B
  const sr = inp.schemeRule ?? DEFAULT_SCHEME_RULE;
  const plan: BlockState[] = inp.fixedTargets ? inp.fixedTargets.map((target, i) => ({ role: { scheme: "man", dir: 1 }, home: { ...bs[i].pos }, target })) : assignSchemeBlocks(bs.map((b, i) => ({ pos: inp.planFrom?.blockers[i] ?? b.pos, role: inp.blockers[i].role ?? { scheme: "man", dir: 1 } })), ds.map((d, i) => ({ pos: inp.ghosts?.includes(i) ? { x: d.pos.x, y: 1e6 } : inp.planFrom?.defenders[i] ?? d.pos, cls: d.cls })), sr, undefined, inp.leave);
  for (const g of inp.ghosts ?? []) ds[g].free = true;
  if (inp.planTargets) plan.forEach((st, i) => { st.target = inp.planTargets![i]; st.reserved = undefined; });
  if (inp.planFrom) plan.forEach((st, i) => { st.home = { ...bs[i].pos }; });
  const out: RunOutcome = { carrier: [{ ...c.pos }], blockers: bs.map((b) => [{ ...b.pos }]), defenders: ds.map((d) => [{ ...d.pos }]), endTime: duration, gain: 0, ended: "time" };
  const kind = rule.contactKind ?? "any", narrow = kind !== "any", claimed = plan.map((_, i) => { const by = claimedBy(plan, i); return inp.leave === undefined && !inp.ghosts ? by : (q: number) => q === inp.leave || !!inp.ghosts?.includes(q) || by(q); });
  let touching = 0, touched = 0, policyDir: Vec | undefined, aim = inp.aim, aimSide = 0, loose: RunRule | undefined;
  const finish = (t: number, how: RunOutcome["ended"]) => { out.endTime = +t.toFixed(2); out.ended = how; out.gain = c.pos.y; return out; };
  for (let k = 1; k <= Math.round(duration / 0.1); k++) {
    if (inp.planSchedule) inp.planSchedule[Math.min(k - 1, inp.planSchedule.length - 1)].forEach((q, i) => { if (q >= 0) { plan[i].target = q; plan[i].reserved = undefined; } });
    for (let j = 0; j < sub; j++) {
      const t = (k - 1) * 0.1 + (j + 1) * dt;
      if (k <= hand) {
        const a = inp.carrierScript[k - 1], b = inp.carrierScript[k], f = (j + 1) / sub, p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        c.vel = { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }; c.pos = p;
      } else {
        if (k === hand + 1 && j === 0 && rule.lane && inp.lane?.cutback && aim) { // N56
          if (rule.lane.kind === "off") aim = undefined; else if (rule.lane.kind === "inside") { aimSide = inp.lane.dir; if (rule.lane.turn !== undefined || rule.lane.blind) loose = { ...rule, wInertia: rule.wInertia * (rule.lane.turn ?? 1), ...(rule.lane.blind ? { wThreat: 0 } : {}) }; } // N57: 겨냥점의 깊이에 닿기 전까지만
          else { aim = { x: pickLane(c, ds, bs.map((b) => b.pos), aim.x, inp.lane, rule.lane.w, inp.xMin, inp.xMax), y: aim.y }; out.laneX = aim.x; }
        }
        if (inp.carrierPolicy && j === 0) policyDir = turned(c, inp.carrierPolicy(c, ds, bs.map((b) => b.pos), inp.xMin ?? -Infinity, inp.xMax ?? Infinity));
        stepCarrier(c, ds, loose && aim && c.pos.y < aim.y ? loose : rule, dt, inp.xMin, inp.xMax, touching > 0 ? rule.contactDrag : 1, policyDir, aim, aimSide);
      }
      const bpos = bs.map((b) => b.pos);
      const bvel = bs.map((b) => b.vel);
      if (narrow) ds.forEach((d, q) => { // N36: 맡은 블로커와만 붙고, 맡지 않은 블로커 곁에서는 느려진다
        const mine = plan.map((st, i) => (st.target === q ? i : -1)).filter((i) => i >= 0), reach = (d.brushed ? 1.5 : 1) * rule.contact;
        d.brushed = kind !== "mine" && plan.some((st, i) => st.target !== q && dist(bpos[i], d.pos) < reach);
        stepRunDefender(d, t, c, mine.map((i) => bpos[i]), rule, dt, mine.map((i) => bvel[i]), 1, d.brushed ? rule.brushSlow ?? 1 : 1); });
      else if (rule.engageAssignedOnly) ds.forEach((d, q) => { const mine = plan.map((st, i) => (st.target === q ? i : -1)).filter((i) => i >= 0); stepRunDefender(d, t, c, mine.map((i) => bpos[i]), rule, dt, mine.map((i) => bvel[i])); });
      else if (rule.chip !== undefined) ds.forEach((d, q) => { // N32
        const mine = plan.some((st, i) => st.target === q && dist(bpos[i], d.pos) < 1.5 * rule.contact); stepRunDefender(d, t, c, bpos, rule, dt, bvel, mine ? 1 : rule.chip);
        if (d.engaged && out.contactTime === undefined) (out.engaged ??= { mine: 0, brush: 0 })[mine ? "mine" : "brush"] += dt; });
      else for (const d of ds) stepRunDefender(d, t, c, bpos, rule, dt, bvel);
      const dpos = ds.map((d) => d.pos);
      if (kind === "pick") pickUp(bs, plan, ds, rule.contact, inp.leave);
      bs.forEach((b, i) => stepSchemeBlocker(b, plan[i], t, dpos, claimed[i], c.pos, rule, sr, dt));
      if (k > hand) {
        touching = ds.filter((d) => !d.engaged && dist(d.pos, c.pos) <= rule.tackleRadius).length;
        if (touching > 0) {
          if (out.contactTime === undefined) { out.contactTime = +t.toFixed(2); out.contactY = c.pos.y; }
          touched += touching * dt;
          if (random ? random() < 1 - Math.exp(-rule.tackleRate * touching * dt) : touched * rule.tackleRate >= 1) return finish(t, "tackle");
        }
        if (inp.goalY !== undefined && c.pos.y >= inp.goalY) return finish(t, "touchdown");
        if ((inp.xMin !== undefined && c.pos.x <= inp.xMin) || (inp.xMax !== undefined && c.pos.x >= inp.xMax)) return finish(t, "out_of_bounds");
      }
    }
    out.carrier.push({ ...c.pos }); bs.forEach((b, i) => out.blockers[i].push({ ...b.pos })); ds.forEach((d, i) => out.defenders[i].push({ ...d.pos }));
  }
  return finish(duration, "time");
}
