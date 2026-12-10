import type { AnchoredPoint, FieldSetup, Play, Vec } from "./types.ts";

// NFL 규격 (야드). 다른 수준은 규칙 프로필로 바꾼다.
export const NFL_FIELD = {
  width: 160 / 3,
  hashLeft: 70.75 / 3,          // 사이드라인에서 70피트 9인치
  hashRight: 160 / 3 - 70.75 / 3,
  numbersLeft: 12,
  numbersRight: 160 / 3 - 12,
};

/** opponents: 수비 작전에서 anchor가 opponent일 때 쓰는, 상대 공격 선수 번호(L1 등)별 위치. */
export function resolveAlignments(play: Play, setup: FieldSetup, field = NFL_FIELD, opponents?: Map<string, Vec>): Map<string, Vec> {
  const bySlot = new Map(play.formation.players.map((p) => [p.slot, p.align]));
  const done = new Map<string, Vec>();
  const resolve = (slot: string, seen: string[]): Vec => {
    const cached = done.get(slot);
    if (cached) return cached;
    const a: AnchoredPoint | undefined = bySlot.get(slot);
    if (!a) throw new Error(`정렬 정보가 없는 선수: ${slot}`);
    if (seen.includes(slot)) throw new Error(`정렬 기준이 서로를 가리킴: ${[...seen, slot].join(" -> ")}`);
    let p: Vec;
    if (a.anchor === "slot") {
      if (!a.anchorSlot) throw new Error(`${slot}: anchor가 slot이면 anchorSlot이 필요함`);
      const base = resolve(a.anchorSlot, [...seen, slot]);
      p = { x: base.x + a.dx, y: base.y + a.dy };
    } else if (a.anchor === "opponent") {
      const base = a.opponent ? opponents?.get(a.opponent) : undefined;
      if (!base) throw new Error(`${slot}: 상대 선수 ${a.opponent}의 위치를 알 수 없음`);
      const toBall = Math.sign(setup.ballX - base.x) || 1;
      p = { x: base.x + toBall * a.dx, y: setup.losY + a.dy };
    } else {
      const x0 = {
        ball: setup.ballX, hash_left: field.hashLeft, hash_right: field.hashRight,
        numbers_left: field.numbersLeft, numbers_right: field.numbersRight,
        sideline_left: 0, sideline_right: field.width,
      }[a.anchor as Exclude<typeof a.anchor, "slot" | "opponent">];
      p = { x: x0 + a.dx, y: setup.losY + a.dy };
    }
    done.set(slot, p);
    return p;
  };
  for (const pl of play.formation.players) resolve(pl.slot, []);
  return done;
}
