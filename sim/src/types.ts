// 플레이북 DSL 타입. schema/play.schema.json과 같은 구조다.
export type Anchor =
  | "ball" | "hash_left" | "hash_right" | "numbers_left" | "numbers_right"
  | "sideline_left" | "sideline_right" | "slot";

export interface AnchoredPoint { anchor: Anchor; anchorSlot?: string; dx: number; dy: number }

export interface RouteBreak { directionDeg: number; length?: number; settle?: boolean }
export interface RouteShape { stem: { depth: number; directionDeg?: number }; breaks?: RouteBreak[] }

export interface RouteTask {
  kind: "route"; label?: string; depthReference?: "los" | "alignment";
  shape: RouteShape; tempo?: "auto" | "full" | "controlled";
  delay?: number; // 스냅 뒤 출발을 늦추는 시간(초)
}
export interface BlockTask { kind: "block"; scheme: string; direction?: string }
export interface PassTask { kind: "pass"; drop: string; progression: string[] }
export interface CarryTask { kind: "carry" }
export type Task = RouteTask | BlockTask | PassTask | CarryTask;

export interface Play {
  id: string; name: string; side: "offense" | "defense";
  formation: { name?: string; players: { slot: string; position: string; align: AnchoredPoint }[] };
  assignments: { slot: string; task: Task }[];
}

export interface Vec { x: number; y: number }

// 필드 좌표: x는 왼쪽 사이드라인에서 오른쪽으로(야드), y는 공격 방향으로(야드).
export interface FieldSetup { ballX: number; losY: number }
