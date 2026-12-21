// 수비 묶음(명세 6절, D9)과 공격 대형을 규칙으로 만든다.
// 수비는 좌표로 적지 않고 "공격 대형을 보고 서는 규칙"으로 적는다. 그래서 수비 m개와 대형 f개를 m + f개의 정의로 끝낼 수 있다 (손으로 만든 예제는 m × f개가 필요했다).
// 런 쪽에서만 쓴다: 런의 수비수는 자리와 포지션만 쓰이고 커버리지의 역할은 쓰이지 않는다. 패스에 쓰려면 역할을 채워야 한다.
// 자리의 숫자는 examples/의 수비 예제(실제 스냅 위치의 중앙값)에서 가져왔고, 거기 없는 것(3-4, 블리츠로 올라온 라인배커)은 통상의 정렬을 손으로 적었다. 자료로 확인하지 않았다.
import type { FieldSetup, Play, Task, Vec } from "./types.ts";
import { NFL_FIELD, resolveAlignments } from "./field.ts";

// ---- 공격 대형 ----
export type FormationName = "gun_2x2" | "singleback_te" | "i_form";
export const FORMATIONS: FormationName[] = ["gun_2x2", "singleback_te", "i_form"];
type P = Play["formation"]["players"][number];
const OL: P[] = [
  { slot: "C", position: "C", align: { anchor: "ball", dx: 0, dy: 0 } }, { slot: "LG", position: "G", align: { anchor: "ball", dx: -1.5, dy: 0 } }, { slot: "RG", position: "G", align: { anchor: "ball", dx: 1.5, dy: 0 } },
  { slot: "LT", position: "T", align: { anchor: "ball", dx: -3, dy: -0.5 } }, { slot: "RT", position: "T", align: { anchor: "ball", dx: 3, dy: -0.5 } }];
/** 샷건에서 러닝백이 쿼터백 옆 어디에 서는가. "across"(기본): 강한 쪽의 반대 2.5야드. 실제 샷건 런의 80%가 플레이의 반대쪽에서 출발하고 그 자리의 중앙값이 2.5야드다 (N21, params/run_handoff.json).
 *  "play_side": 2026-12-15까지의 틀 (강한 쪽 1.5야드. 실제 샷건 런의 9%). 견주는 측정에만 쓴다. */
export type GunBack = "across" | "play_side";
/** 대형의 선수들. strong(+1 오른쪽, -1 왼쪽)은 타이트엔드가 붙는 쪽이다 (샷건은 타이트엔드가 없고 런의 틀에서는 플레이의 방향이다). 볼캐리어의 slot은 늘 "F". */
export function formationPlayers(name: FormationName, strong = 1, gunBack: GunBack = "across"): P[] {
  const s = strong, T = s > 0 ? "RT" : "LT";
  if (name === "gun_2x2") return [...OL, { slot: "QB", position: "QB", align: { anchor: "ball", dx: 0, dy: -5 } }, { slot: "F", position: "RB", align: { anchor: "slot", anchorSlot: "QB", dx: (gunBack === "across" ? -2.5 : 1.5) * s, dy: 0 } },
    { slot: "X", position: "WR", align: { anchor: "numbers_left", dx: 0, dy: 0 } }, { slot: "H", position: "WR", align: { anchor: "slot", anchorSlot: "LT", dx: -6, dy: -1 } },
    { slot: "Y", position: "WR", align: { anchor: "slot", anchorSlot: "RT", dx: 6, dy: -1 } }, { slot: "Z", position: "WR", align: { anchor: "numbers_right", dx: 0, dy: 0 } }];
  const te: P = { slot: "Y", position: "TE", align: { anchor: "slot", anchorSlot: T, dx: 1.5 * s, dy: 0 } };
  const wideS: P = { slot: "Z", position: "WR", align: { anchor: s > 0 ? "numbers_right" : "numbers_left", dx: 0, dy: -1 } }, wideW: P = { slot: "X", position: "WR", align: { anchor: s > 0 ? "numbers_left" : "numbers_right", dx: 0, dy: 0 } };
  if (name === "singleback_te") return [...OL, te, wideS, wideW, { slot: "H", position: "WR", align: { anchor: "slot", anchorSlot: s > 0 ? "LT" : "RT", dx: -6 * s, dy: -1 } },
    { slot: "QB", position: "QB", align: { anchor: "ball", dx: 0, dy: -1 } }, { slot: "F", position: "RB", align: { anchor: "ball", dx: 0, dy: -7 } }];
  return [...OL, te, wideS, wideW, { slot: "QB", position: "QB", align: { anchor: "ball", dx: 0, dy: -1 } }, { slot: "FB", position: "FB", align: { anchor: "ball", dx: 0, dy: -4.5 } }, { slot: "F", position: "RB", align: { anchor: "ball", dx: 0, dy: -7 } }];
}
/** step: 이 런이 쓰는 블록의 종류가 몇 번째로 들어왔는가 (증가 곡선 N14b). kinds: 선수(slot)별로 스킴 대신 줄 블록의 종류. formations: 이 런을 돌릴 수 있는 대형 (없으면 모두). */
export interface RunConcept { name: string; scheme: string; aim: { anchorSlot: string; dx: number }; cutback: boolean; step: number; kinds?: Record<string, string>; formations?: FormationName[] }
/** 겨냥점은 오른쪽으로 가는 플레이 기준이고, 왼쪽이면 뒤집는다. Inside Zone, Outside Zone, Power는 예제 작전과 같다. Base는 모두가 가장 가까운 수비수를 막는 런이다. */
export const CONCEPTS: RunConcept[] = [
  { name: "Base", scheme: "man", aim: { anchorSlot: "RG", dx: 0.75 }, cutback: false, step: 1 },
  { name: "Inside Zone", scheme: "inside_zone", aim: { anchorSlot: "RG", dx: 0.75 }, cutback: true, step: 2 },
  { name: "Outside Zone", scheme: "outside_zone", aim: { anchorSlot: "RT", dx: 2 }, cutback: true, step: 2 },
  { name: "Power", scheme: "power", aim: { anchorSlot: "RT", dx: 0.75 }, cutback: false, step: 3 },
  { name: "Counter", scheme: "counter", aim: { anchorSlot: "RT", dx: 0.75 }, cutback: false, step: 4 },
  { name: "Iso", scheme: "man", aim: { anchorSlot: "RG", dx: 0.75 }, cutback: false, step: 5, kinds: { FB: "lead" }, formations: ["i_form"] }, // "lead"(리드)는 2026-12-15에 작전 형식에 넣었다. examples/iso.json과 같은 작전이다
];
const FLIP: Record<string, string> = { RG: "LG", RT: "LT", LG: "RG", LT: "RT", C: "C" };
/** 런 작전 하나: 대형, 런의 종류, 방향(+1 오른쪽). 라인맨과 붙은 타이트엔드는 스킴대로, 나머지는 가까운 수비수를 막는다. gun_2x2의 오른쪽 플레이는 examples/의 작전과 같다. */
export function runPlayOf(c: RunConcept, formation: FormationName, dir = 1, gunBack: GunBack = "across"): Play {
  const players = formationPlayers(formation, dir, gunBack), d = dir > 0 ? "right" : "left";
  const assignments: { slot: string; task: Task }[] = players.filter((p) => p.slot !== "QB").map((p) => p.slot === "F"
    ? { slot: "F", task: { kind: "carry", aimPoint: { anchor: "slot", anchorSlot: dir > 0 ? c.aim.anchorSlot : FLIP[c.aim.anchorSlot], dx: c.aim.dx * dir, dy: 0 }, allowCutback: c.cutback } as Task }
    : { slot: p.slot, task: { kind: "block", scheme: c.kinds?.[p.slot] ?? (p.position === "WR" || p.position === "FB" ? "man" : c.scheme), direction: p.position === "WR" || (p.position === "FB" && !c.kinds?.[p.slot]) ? "none" : d } as Task });
  return { id: `bundle-${c.scheme}-${formation}-${d}`, name: `${c.name} (${formation}, ${d})`, side: "offense", format: "11v11", formation: { name: formation, players }, assignments } as Play;
}

// ---- 수비 묶음 ----
/** v2: 2026-12-15에 다시 짠 묶음(명세 6-1절). 프런트를 테크닉으로 세우고 정렬의 규칙 셋을 쓴다. */
export interface DefenseSpec { id: string; name: string; front: "4-2-5" | "4-3" | "3-4" | "4-3-under" | "3-3-5" | "bear" | "4-4" | "4-1-6"; shell: "c3" | "c2" | "c1" | "c0" | "c4"; rush: 4 | 5 | 6; box8?: boolean; heldOut?: boolean; v2?: boolean }
/** 명세 6절의 열 개. 뒤의 셋은 검증용: 엔진을 만들고 값을 맞추는 동안 돌리지 않는다. */
export const DEFENSE_BUNDLE: DefenseSpec[] = [
  { id: "D1", name: "4-2-5 Cover 3", front: "4-2-5", shell: "c3", rush: 4 },
  { id: "D2", name: "4-2-5 Cover 2", front: "4-2-5", shell: "c2", rush: 4 },
  { id: "D3", name: "4-2-5 Cover 1", front: "4-2-5", shell: "c1", rush: 4 },
  { id: "D4", name: "4-3 Cover 3, 8인 박스", front: "4-3", shell: "c3", rush: 4, box8: true },
  { id: "D5", name: "4-2-5 Cover 4", front: "4-2-5", shell: "c4", rush: 4 },
  { id: "D6", name: "4-2-5 Cover 1, 5인 압박", front: "4-2-5", shell: "c1", rush: 5 },
  { id: "D7", name: "4-3 Cover 2", front: "4-3", shell: "c2", rush: 4 },
  { id: "D8", name: "3-4 Cover 3", front: "3-4", shell: "c3", rush: 4, heldOut: true },
  { id: "D9", name: "4-2-5 Cover 0, 6인 압박", front: "4-2-5", shell: "c0", rush: 6, heldOut: true },
  { id: "D10", name: "3-4 Cover 3 파이어 존, 5인 압박", front: "3-4", shell: "c3", rush: 5, heldOut: true },
];
/**
 * 다시 짠 묶음 (명세 6-1절, 2026-12-15). 런 쪽에서 보아 프런트나 박스의 수가 서로 다른 수비만 따로 센다. 뒤의 셋은 검증용이고 엔진으로 돌린 적이 없다.
 * 이전 묶음(DEFENSE_BUNDLE)은 기록된 측정을 다시 내는 데만 쓴다.
 */
export const DEFENSE_BUNDLE_V2: DefenseSpec[] = ([
  { id: "E1", name: "4-2-5 오버, Cover 3", front: "4-2-5", shell: "c3", rush: 4 },
  { id: "E2", name: "4-2-5 오버, Cover 2", front: "4-2-5", shell: "c2", rush: 4 },
  { id: "E3", name: "4-3 오버, Cover 3", front: "4-3", shell: "c3", rush: 4 },
  { id: "E4", name: "4-3 언더, Cover 1, 세이프티가 내려온 8인 박스", front: "4-3-under", shell: "c1", rush: 4, box8: true },
  { id: "E5", name: "3-4, Cover 3", front: "3-4", shell: "c3", rush: 4 },
  { id: "E6", name: "4-2-5 오버, Cover 1, 5인 압박", front: "4-2-5", shell: "c1", rush: 5 },
  { id: "E7", name: "3-3-5 스택, Cover 3", front: "3-3-5", shell: "c3", rush: 4 },
  { id: "E8", name: "4-2-5 오버, Cover 0, 6인 압박", front: "4-2-5", shell: "c0", rush: 6 },
  { id: "E9", name: "3-4 파이어 존, 5인 압박", front: "3-4", shell: "c3", rush: 5 },
  { id: "E10", name: "베어, Cover 1, 5인 압박", front: "bear", shell: "c1", rush: 5, box8: true, heldOut: true },
  { id: "E11", name: "4-4, Cover 3", front: "4-4", shell: "c3", rush: 4, heldOut: true },
  { id: "E12", name: "4-1-6 다임, Cover 2", front: "4-1-6", shell: "c2", rush: 4, heldOut: true },
] as DefenseSpec[]).map((d) => ({ ...d, v2: true }));
const ELIGIBLE = new Set(["WR", "TE", "RB", "FB", "HB"]);
/**
 * 수비를 공격 대형에 맞춰 세운다. 규칙이 보는 것: 라인의 양 끝(붙은 타이트엔드 포함), 양쪽의 리시버(바깥부터), 강한 쪽(타이트엔드가 붙은 쪽, 없으면 리시버가 많은 쪽, 같으면 오른쪽).
 * 돌려주는 작전의 자리는 모두 공 기준의 좌표다. 임무는 런에서 쓰이지 않으므로 러시만 적는다.
 */
export function buildDefense(spec: DefenseSpec, offense: Play, setup: FieldSetup, opts: { edgeWide?: number } = {}): Play {
  const al = resolveAlignments(offense, setup), rel = (slot: string): Vec => ({ x: al.get(slot)!.x - setup.ballX, y: al.get(slot)!.y - setup.losY });
  const ps = offense.formation.players.map((p) => ({ ...p, r: rel(p.slot) }));
  const line = ps.filter((p) => ["C", "G", "T"].includes(p.position)), tes = ps.filter((p) => p.position === "TE" && p.r.y >= -1.5 && Math.min(...line.map((l) => Math.abs(l.r.x - p.r.x))) <= 2);
  const side = (sg: number) => {
    const tackle = Math.max(...line.map((l) => l.r.x * sg)), te = tes.filter((t) => t.r.x * sg > 0), emol = Math.max(tackle, ...te.map((t) => t.r.x * sg));
    const recv = ps.filter((p) => ELIGIBLE.has(p.position) && p.r.x * sg > emol + 1 && !(p.r.y <= -2 && Math.abs(p.r.x) <= 4)).sort((a, b) => b.r.x * sg - a.r.x * sg); // 바깥부터, 붙은 타이트엔드와 백은 뺀다
    return { tackle, emol, te: te.length > 0, recv: recv.map((p) => p.r.x * sg), n: recv.length + te.length };
  };
  const R = side(1), L = side(-1), s = R.te !== L.te ? (R.te ? 1 : -1) : R.n !== L.n ? (R.n > L.n ? 1 : -1) : 1, S = s > 0 ? R : L, W = s > 0 ? L : R;
  const out: { slot: string; position: string; x: number; y: number }[] = [], put = (slot: string, position: string, x: number, y: number) => out.push({ slot, position, x: +x.toFixed(2), y });
  const edge = (q: typeof S) => (q.te ? q.emol + 0.7 : q.tackle + 2.2); // 끝의 수비수: 태클의 2.2야드 바깥, 타이트엔드가 붙으면 그 바깥 어깨
  // 프런트
  // 새 묶음의 정렬 규칙. 1)의 숫자는 실제 런의 중앙값이다 (params/run_matchup.json의 alignment). 2)와 3)의 자리는 테크닉의 통상의 자리를 손으로 적었고, 실제의 중앙값과 대강만 견줬다:
  //   수비 라인의 좌우 평균은 실제로 타이트엔드 쪽으로 0.29야드 치우치고 이 규칙은 0.35~0.53야드, 내려온 세이프티는 실제로 가운데에서 6.24야드에 깊이 3.66야드이고 이 규칙은 5.0~6.5야드에 깊이 3.7야드.
  //   1) 끝의 수비수는 타이트엔드가 붙으면 그 1.3야드 바깥, 없으면 태클의 2.1야드 바깥에 선다 (이전 묶음은 두 경우가 같은 자리였다)
  //   2) 프런트는 강한 쪽으로 옮긴다: 4인 라인의 오버는 강한 쪽 가드의 바깥 어깨(3테크닉)와 약한 쪽 센터의 어깨(1테크닉), 언더는 그 반대
  //   3) 내려온 세이프티는 강한 쪽 라인 끝의 2야드 바깥, 깊이 3.7야드에 선다 (박스 안)
  const edge2 = (q: typeof S) => (q.te ? q.emol + 1.3 : q.tackle + 2.1 + (opts.edgeWide ?? 0)), tech5 = (q: typeof S) => q.tackle + 0.6; // edgeWide: 진단용 (N24 D0b). 기본 0
  if (spec.v2 && spec.front !== "3-4") {
    const f = spec.front;
    if (f === "3-3-5") { put("NT", "NT", 0, 1); put("SDE", "DE", s * tech5(S), 1); put("WDE", "DE", -s * tech5(W), 1); put("S", "OLB", s * tech5(S), 4.5); put("M", "MLB", 0, 4.5); put("W", "OLB", -s * tech5(W), 4.5); } // 라인배커 셋이 라인맨 셋의 뒤에 겹쳐 선다
    else if (f === "bear") { put("NT", "NT", 0, 1); put("DT1", "DT", s * 1.9, 1); put("DT2", "DT", -s * 1.9, 1); put("SOLB", "OLB", s * edge2(S), 1); put("WOLB", "OLB", -s * edge2(W), 1); put("M", "MLB", s * 1.5, 4.5); put("W", "ILB", -s * 1.5, 4.5); } // 센터와 두 가드 앞에 모두 선다
    else if (f === "4-3-under") { put("WDE", "DE", -s * edge2(W), 1); put("DT1", "DT", -s * 1.9, 1); put("DT2", "DT", s * 0.5, 1); put("SDE", "DE", s * tech5(S), 1); put("S", "OLB", s * edge2(S), 1); put("M", "MLB", s * 1.5, 4.5); put("W", "OLB", -s * 2.5, 4.5); } // 강한 쪽 라인배커가 라인 위로 올라온다
    else { // 4인 라인의 오버
      put("SDE", "DE", s * edge2(S), 1); put("WDE", "DE", -s * edge2(W), 1); put("DT1", "DT", s * 1.9, 1); put("DT2", "DT", -s * 0.5, 1);
      if (f === "4-3") { put("S", "OLB", s * 5.1, 4.35); put("M", "MLB", 0, 5.1); put("W", "OLB", -s * 5.1, 4.35); }
      else if (f === "4-4") { put("S", "OLB", s * (S.emol + 1.5), 4); put("M", "MLB", s * 1.8, 4.5); put("W", "ILB", -s * 1.8, 4.5); put("R", "OLB", -s * (W.emol + 1.5), 4); }
      else if (f === "4-1-6") put("M", "MLB", s * 0.5, 4.7);
      else { put("M", "MLB", s * 2.6, spec.rush >= 6 ? 1.5 : 4.7); put("W", "OLB", -s * 2.6, spec.rush >= 5 ? 1.5 : 4.7); }
    }
  } else if (spec.front === "3-4") {
    put("NT", "NT", 0, 1); put("SDE", "DE", s * 3, 1); put("WDE", "DE", -s * 3, 1);
    put("SOLB", "OLB", s * (spec.v2 ? edge2(S) : S.emol + 1.5), 1); put("WOLB", "OLB", -s * (spec.v2 ? edge2(W) : W.emol + 1.5), 1); // 바깥 라인배커 둘은 라인 위에 선다
    put("SILB", "ILB", s * 2, spec.rush >= 5 ? 1.5 : 4.5); put("WILB", "ILB", -s * 2, 4.5); // 파이어 존: 강한 쪽 안쪽 라인배커가 올라온다
  } else if (spec.front === "4-2-5" || spec.front === "4-3") {
    put("SDE", "DE", s * edge(S), 1); put("WDE", "DE", -s * edge(W), 1); put("DT1", "DT", s * 1.3, 1); put("DT2", "DT", -s * 1.3, 1);
    if (spec.front === "4-3") { put("S", "OLB", s * 5.1, 4.35); put("M", "MLB", 0, 5.1); put("W", "OLB", -s * 5.1, 4.35); }
    else { put("M", "MLB", s * 2.6, spec.rush >= 6 ? 1.5 : 4.7); put("W", "OLB", -s * 2.6, spec.rush >= 5 ? 1.5 : 4.7); } // 압박: 약한 쪽 라인배커부터 올라온다
  }
  // 세컨더리. 바깥 리시버 위의 코너백, 안쪽 리시버 위의 수비수(없으면 라인 끝의 바깥), 깊은 세이프티
  const cbDepth = { c3: 7.4, c2: 3.85, c1: 6, c0: 5, c4: 7 }[spec.shell], cbIn = { c3: 3, c2: 1, c1: 0.5, c0: 0.5, c4: 1 }[spec.shell];
  const corner = (q: typeof S, sg: number, slot: string) => put(slot, "CB", sg * (q.recv.length ? q.recv[0] - cbIn : q.emol + 4), q.recv.length ? cbDepth : 6);
  corner(R, 1, "LC"); corner(L, -1, "RC");
  const over2 = (q: typeof S) => (q.recv.length >= 2 ? q.recv[1] - 0.7 : q.emol + 3.5); // 둘째 리시버의 0.7야드 안쪽, 없으면 라인 끝의 3.5야드 바깥
  const dbs = 11 - out.length; // 코너백 둘을 뺀 나머지 세컨더리의 수 (4-2-5: 3, 4-3과 3-4: 2)
  if (spec.shell === "c2" || spec.shell === "c4") {
    const d = spec.shell === "c2" ? 14.05 : 10, w = spec.shell === "c2" ? 7.2 : 6;
    put("FS", "FS", -s * w, d); put("SS", "SS", s * w, d); if (dbs === 3) put("N", "CB", (W.recv.length >= 2 ? -s : s) * over2(W.recv.length >= 2 ? W : S), 4.3);
    if (dbs === 4) { put("N", "CB", s * over2(S), 4.3); put("DB", "CB", -s * over2(W), 4.3); } // 다임: 양쪽의 안쪽 리시버 위에 한 명씩
  } else if (spec.shell === "c0") {
    put("SS", "SS", s * over2(S), 3.5); put("N", "CB", -s * over2(W), 2.5); put("FS", "FS", -s * 1.5, 6); // 깊은 세이프티가 없다
  } else { // 한 명이 깊은 c3, c1
    put("FS", "FS", 0, 14.45);
    const d = spec.shell === "c3" ? 4.3 : 3.5;
    if (spec.v2 && spec.box8) put("SS", "SS", s * (S.emol + 2), 3.7); // 규칙 3: 내려온 세이프티
    else if (dbs >= 2) put("SS", "SS", s * over2(S), spec.box8 ? 4.3 : d); // 4-4는 깊은 세이프티 한 명뿐이다
    if (dbs === 3) put("N", "CB", -s * over2(W), spec.shell === "c3" ? 4.3 : 2.5);
  }
  if (out.length !== 11) throw new Error(`${spec.name}: 수비수가 ${out.length}명`);
  const front = new Set(["DE", "DT", "NT"]);
  return { id: `bundle-${spec.id}`, name: spec.name, side: "defense", format: "11v11", formation: { name: `${spec.front} ${spec.shell}`, players: out.map((p) => ({ slot: p.slot, position: p.position, align: { anchor: "ball", dx: p.x, dy: p.y } })) },
    assignments: out.filter((p) => front.has(p.position)).map((p) => ({ slot: p.slot, task: { kind: "rush" } as Task })) } as Play;
}
export const SIDELINE_OK = (p: Play, setup: FieldSetup) => [...resolveAlignments(p, setup).values()].every((q) => q.x >= 0 && q.x <= NFL_FIELD.width);

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/bundle.ts")) {
  // 묶음을 대형마다 세워 자리를 찍는다 (눈으로 확인하는 용도)
  const setup = { ballX: 160 / 6, losY: 30 };
  for (const f of FORMATIONS) for (const d of process.argv.includes("--v2") ? DEFENSE_BUNDLE_V2 : DEFENSE_BUNDLE) {
    const def = buildDefense(d, runPlayOf(CONCEPTS[1], f), setup);
    console.log(`${f.padEnd(14)} ${d.id.padEnd(4)} ${d.name.padEnd(28)} ${def.formation.players.map((p) => `${p.slot}(${p.align.dx},${p.align.dy})`).join(" ")}`);
  }
}
