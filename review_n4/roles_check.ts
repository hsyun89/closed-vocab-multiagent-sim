// blockRoles가 주는 자리 번호와 풀러: 예제 셋, 좌우를 뒤집은 것, 타이트엔드가 붙은 것, 가드가 빠진 것.
import { fileURLToPath } from "node:url";
import { blockRoles } from "../sim/src/runplay.ts";
import { resolveAlignments } from "../sim/src/field.ts";
import { loadPlay } from "../sim/src/validate.ts";
import { mirrorPlay, edit } from "../sim/src/intent.ts";
const root = new URL("../", import.meta.url), file = (rel: string) => fileURLToPath(new URL(rel, root)), SETUP = { ballX: 160 / 6, losY: 30 };
const show = (name: string, P: any) => { const al = resolveAlignments(P, SETUP), r = blockRoles(P, al, SETUP);
  const line = [...r.entries()].filter(([, v]) => v.scheme !== "man").sort((a, b) => al.get(a[0])!.x - al.get(b[0])!.x);
  console.log(`${name.padEnd(46)} ` + line.map(([s, v]) => `${s}:${v.scheme}${v.wide ? "(wide)" : ""} dir ${v.dir > 0 ? "+" : "-"} slot ${v.slot}${v.pull ? " PULL" : ""}`).join(" | ") + `   man: ${[...r.entries()].filter(([, v]) => v.scheme === "man").map(([s, v]) => s + (v.noFront ? "(noFront)" : "")).join(",")}`); };
for (const n of ["inside_zone", "outside_zone", "power"]) { const P = loadPlay(file(`examples/${n}.json`)); show(n, P); show(n + " mirrored", mirrorPlay(P)); }
const power = loadPlay(file("examples/power.json"));
const withTE = (side: number) => edit(power, (p) => { const y = p.formation.players.find((q) => q.slot === "Y")!; y.position = "TE"; y.align = { anchor: "slot", anchorSlot: side > 0 ? "RT" : "LT", dx: 1.5 * side, dy: 0 } as any; p.assignments.find((a) => a.slot === "Y")!.task = { kind: "block", scheme: "power", direction: "right" } as any; });
show("power + TE on the play side (right)", withTE(1)); show("power + TE on the back side (left)", withTE(-1));
show("power, LG has no block task", edit(power, (p) => { p.assignments = p.assignments.filter((a) => a.slot !== "LG"); }));
show("power, C has a man block", edit(power, (p) => { (p.assignments.find((a) => a.slot === "C")!.task as any).scheme = "man"; }));
show("power, LT says left but others right", edit(power, (p) => { (p.assignments.find((a) => a.slot === "LT")!.task as any).direction = "left"; }));
show("counter right", edit(power, (p) => { for (const a of p.assignments) if ((a.task as any).scheme === "power") (a.task as any).scheme = "counter"; }));
