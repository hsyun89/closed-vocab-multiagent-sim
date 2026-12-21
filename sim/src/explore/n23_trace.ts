// N23의 탐색용 스크립트 (미리 적지 않은 것. 결과는 docs/nodes/N23.md의 "멈춘 자리"에 탐색이라고 밝혀 적음). 한 칸의 한 플레이를 프레임마다 찍어 봅니다.
const R = new URL("../", import.meta.url).pathname;
const { ruleEngine } = await import(R + "engine.ts");
const { CONCEPTS, DEFENSE_BUNDLE_V2, buildDefense, runPlayOf } = await import(R + "bundle.ts");
const { jittered } = await import(R + "cells.ts");
const { loadLimits } = await import(R + "sim.ts");
const { DEFAULT_RUN_RULE, ruleOverrides } = await import(R + "run.ts");
const SETUP = { ballX: 160 / 6, losY: 30 }, LIMITS = loadLimits("/home/user/closed-vocab-multiagent-sim/params/l0_kinematics.json");
console.log(JSON.stringify(Object.fromEntries(Object.entries(LIMITS).map(([k, v]: any) => [k, { vMax: v.vMax, v0: v.v0, a0: v.a0 }]))));
const c = CONCEPTS.find((x: any) => x.name === "Power"), play = runPlayOf(c, "gun_2x2", 1), def = jittered(buildDefense(DEFENSE_BUNDLE_V2[0], play, SETUP), 0.1, 7919);
const eng = ruleEngine({ runRule: { ...DEFAULT_RUN_RULE, ...ruleOverrides() }, noAim: process.argv.includes("--no-aim") });
const r = eng.runPlay(play, def, { setup: SETUP, limits: LIMITS }, 7919);
const tr = (list: any[], slot: string) => list.find((p: any) => p.slot === slot).frames.map((f: any) => ({ x: f.pos.x - SETUP.ballX, y: f.pos.y - SETUP.losY }));
const car = tr(r.players, "F"), lg = tr(r.players, "LG"), rt = tr(r.players, "RT"), rg = tr(r.players, "RG"), sde = tr(r.defenders, "SDE"), dt1 = tr(r.defenders, "DT1");
const f = (p: any) => p ? `(${p.x.toFixed(2)},${p.y.toFixed(2)})` : "";
console.log(`gain ${r.gain.toFixed(2)} end ${r.endTime} ${r.ended} handoff ${r.handoffTime}`);
console.log("t | carrier | SDE | LG(puller) | RT | RG | DT1 | SDE-car | SDE-LG | SDE-RT");
for (let k = 0; k < car.length; k++) console.log(`${(k / 10).toFixed(1)} | ${f(car[k])} | ${f(sde[k])} | ${f(lg[k])} | ${f(rt[k])} | ${f(rg[k])} | ${f(dt1[k])} | ${Math.hypot(sde[k].x - car[k].x, sde[k].y - car[k].y).toFixed(2)} | ${Math.hypot(sde[k].x - lg[k].x, sde[k].y - lg[k].y).toFixed(2)} | ${Math.hypot(sde[k].x - rt[k].x, sde[k].y - rt[k].y).toFixed(2)}`);
