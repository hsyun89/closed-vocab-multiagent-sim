// 수비 작전(side: "defense")을 상대 공격 작전에 맞춰 푼다.
// 수비는 공격 선수를 이름(slot)이 아니라 번호로 가리킨다: L1은 왼쪽 가장 바깥 리시버, R2는 오른쪽 바깥에서 두 번째, B1은 백필드의 첫 번째 선수.
// 그래야 수비 작전 하나를 어떤 코치의 공격 작전에도 쓸 수 있다.
import type { CoverManTask, CoverZoneTask, FieldSetup, Play, Vec } from "./types.ts";
import { resolveAlignments } from "./field.ts";

const ELIGIBLE = new Set(["WR", "TE", "RB", "FB", "HB"]);

/** 공격 선수에게 번호를 붙인다. 좌우는 공 기준, 바깥에서 안쪽 순서. 스크리미지 라인 2야드 뒤, 공에서 좌우 4야드 안이면 백(B)이다. */
export function opponentCodes(offense: Play, align: Map<string, Vec>, setup: FieldSetup): Map<string, string> {
  const el = offense.formation.players.filter((p) => ELIGIBLE.has(p.position)).map((p) => ({ slot: p.slot, pos: align.get(p.slot)! }));
  const isBack = (p: Vec) => p.y <= setup.losY - 2 && Math.abs(p.x - setup.ballX) <= 4;
  const out = new Map<string, string>();
  el.filter((e) => isBack(e.pos)).sort((a, b) => Math.abs(a.pos.x - setup.ballX) - Math.abs(b.pos.x - setup.ballX) || a.pos.x - b.pos.x).forEach((e, i) => out.set(`B${i + 1}`, e.slot));
  const wide = el.filter((e) => !isBack(e.pos));
  wide.filter((e) => e.pos.x < setup.ballX).sort((a, b) => a.pos.x - b.pos.x).forEach((e, i) => out.set(`L${i + 1}`, e.slot));
  wide.filter((e) => e.pos.x >= setup.ballX).sort((a, b) => b.pos.x - a.pos.x).forEach((e, i) => out.set(`R${i + 1}`, e.slot));
  return out;
}

export interface ResolvedDefense {
  man: { slot: string; position: string; covers: string; start: Vec }[];
  zone: { slot: string; position: string; coverage: string; role: string; start: Vec }[];
  rushers: { slot: string; position: string; start: Vec }[];
}

export function resolveDefense(defense: Play, offense: Play, offenseAlign: Map<string, Vec>, setup: FieldSetup): ResolvedDefense {
  if (defense.side !== "defense") throw new Error(`수비 작전이 아님: ${defense.name}`);
  const codes = opponentCodes(offense, offenseAlign, setup);
  const slotOf = (code: string, who: string) => {
    const s = codes.get(code);
    if (!s) throw new Error(`${defense.name}의 ${who}: 상대 공격에 ${code}이(가) 없음 (있는 번호: ${[...codes.keys()].sort().join(", ")})`);
    return s;
  };
  const opponents = new Map<string, Vec>();
  for (const p of defense.formation.players) if (p.align.anchor === "opponent") opponents.set(p.align.opponent!, offenseAlign.get(slotOf(p.align.opponent!, p.slot))!);
  const align = resolveAlignments(defense, setup, undefined, opponents);
  const out: ResolvedDefense = { man: [], zone: [], rushers: [] };
  for (const p of defense.formation.players) {
    const task = defense.assignments.find((a) => a.slot === p.slot)?.task, start = align.get(p.slot)!;
    if (!task) continue;
    if (task.kind === "cover_man") out.man.push({ slot: p.slot, position: p.position, covers: slotOf((task as CoverManTask).target, p.slot), start });
    else if (task.kind === "cover_zone") out.zone.push({ slot: p.slot, position: p.position, coverage: (task as CoverZoneTask).coverage, role: (task as CoverZoneTask).zone, start });
    else if (task.kind === "rush") out.rushers.push({ slot: p.slot, position: p.position, start });
  }
  return out;
}
