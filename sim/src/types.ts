// 플레이북 DSL 타입. schema/play.schema.json과 같은 구조다.
export type Anchor =
  | "ball" | "hash_left" | "hash_right" | "numbers_left" | "numbers_right"
  | "sideline_left" | "sideline_right" | "slot" | "opponent";

/** anchor가 opponent이면 opponent에 상대 공격 선수의 번호(L1, R2, B1 등)를 적는다. 이때 dx는 공 쪽(안쪽)이 +, dy는 스크리미지 라인에서의 깊이다. */
export interface AnchoredPoint { anchor: Anchor; anchorSlot?: string; opponent?: string; dx: number; dy: number }

export interface RouteBreak { directionDeg: number; length?: number; settle?: boolean }
export interface RouteShape { stem: { depth: number; directionDeg?: number }; breaks?: RouteBreak[] }

export interface RouteTask {
  kind: "route"; label?: string; depthReference?: "los" | "alignment";
  shape: RouteShape; tempo?: "auto" | "full" | "controlled";
  delay?: number; // 스냅 뒤 출발을 늦추는 시간(초)
}
export interface BlockTask { kind: "block"; scheme: string; direction?: string }
/** hotRead: blitz_unaccounted는 러셔가 블로커보다 많을 때, pressure_time은 압박이 왔을 때 target에게 던진다. */
export interface PassTask { kind: "pass"; drop: string; progression: string[]; hotRead?: { trigger: "blitz_unaccounted" | "pressure_time"; target: string } }
export interface CarryTask { kind: "carry"; aimPoint?: AnchoredPoint; allowCutback?: boolean }
/** 대인 수비. target은 상대 공격 선수의 번호(L1, R2, B1 등). */
export interface CoverManTask { kind: "cover_man"; target: string }
/** 지역 수비. zone은 그 커버리지의 역할 이름(예: cover2의 deep_half_left). */
export interface CoverZoneTask { kind: "cover_zone"; coverage: string; zone: string }
export interface RushTask { kind: "rush" }
export type Task = RouteTask | BlockTask | PassTask | CarryTask | CoverManTask | CoverZoneTask | RushTask;

export interface Play {
  id: string; name: string; side: "offense" | "defense";
  formation: { name?: string; players: { slot: string; position: string; align: AnchoredPoint }[] };
  assignments: { slot: string; task: Task }[];
}

export interface Vec { x: number; y: number }

// 필드 좌표: x는 왼쪽 사이드라인에서 오른쪽으로(야드), y는 공격 방향으로(야드).
export interface FieldSetup { ballX: number; losY: number }
