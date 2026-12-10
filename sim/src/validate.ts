// 작전 파일 검사: (1) schema/play.schema.json과 맞는지, (2) 스키마로 표현할 수 없는 규칙(없는 선수를 가리키는 임무 등).
// 외부 라이브러리 없이 이 스키마가 쓰는 JSON Schema 기능만 구현했다: type, required, properties, items, enum, const, oneOf, $ref, minimum, maximum, exclusiveMinimum, pattern.
import { readFileSync } from "node:fs";
import type { Play } from "./types.ts";
import { ZONE_ROLES } from "./zone.ts";

type Schema = Record<string, any>;
export const PLAY_SCHEMA: Schema = JSON.parse(readFileSync(new URL("../../schema/play.schema.json", import.meta.url), "utf8"));

const typeOf = (v: unknown) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

export function schemaErrors(value: unknown, schema: Schema, root: Schema = schema, path = "$"): string[] {
  if (schema.$ref) {
    const target = schema.$ref.replace(/^#\//, "").split("/").reduce((o: any, k: string) => o?.[k], root);
    if (!target) return [`${path}: 스키마에 없는 참조 ${schema.$ref}`];
    return schemaErrors(value, target, root, path);
  }
  const errs: string[] = [];
  if (schema.const !== undefined && value !== schema.const) errs.push(`${path}: "${schema.const}"이어야 함`);
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path}: ${JSON.stringify(value)}은(는) 쓸 수 없음. 가능한 값: ${schema.enum.join(", ")}`);
  if (schema.type) {
    const t = typeOf(value), ok = schema.type === t || (schema.type === "integer" && t === "number" && Number.isInteger(value));
    if (!ok) return [...errs, `${path}: ${schema.type}이어야 하는데 ${t}임`];
  }
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: ${schema.minimum} 이상이어야 함`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: ${schema.maximum} 이하여야 함`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push(`${path}: ${schema.exclusiveMinimum}보다 커야 함`);
  }
  if (typeof value === "string" && schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: "${value}"은(는) 형식(${schema.pattern})에 맞지 않음`);
  if (typeOf(value) === "object") {
    const o = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (o[k] === undefined) errs.push(`${path}: "${k}"가 없음`);
    for (const [k, sub] of Object.entries<Schema>(schema.properties ?? {})) if (o[k] !== undefined) errs.push(...schemaErrors(o[k], sub, root, `${path}.${k}`));
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => errs.push(...schemaErrors(v, schema.items, root, `${path}[${i}]`)));
  if (schema.oneOf) {
    const each = (schema.oneOf as Schema[]).map((s) => schemaErrors(value, s, root, path));
    const passed = each.filter((e) => e.length === 0).length;
    if (passed === 0) {
      // kind가 맞는 후보가 있으면 그 후보의 오류를 보여 준다
      const best = each.filter((e) => !e.some((m) => m.startsWith(`${path}.kind:`))).sort((a, b) => a.length - b.length)[0];
      errs.push(...(best ?? [`${path}: 알 수 없는 형식${typeOf(value) === "object" ? ` (kind: ${JSON.stringify((value as any).kind)})` : ""}`]));
    } else if (passed > 1) errs.push(`${path}: 여러 형식에 동시에 맞음`);
  }
  return errs;
}

const DEFENSE_KINDS = ["cover_man", "cover_zone", "rush"];

/** 작전 하나를 검사해 문제를 문장으로 돌려준다. 빈 배열이면 통과. */
export function playErrors(play: unknown): string[] {
  const errs = schemaErrors(play, PLAY_SCHEMA);
  if (errs.length) return errs;
  const p = play as Play, slots = p.formation.players.map((x) => x.slot), has = new Set(slots);
  slots.forEach((s, i) => { if (slots.indexOf(s) !== i) errs.push(`formation: 선수 이름 "${s}"이(가) 두 번 나옴`); });
  for (const pl of p.formation.players) {
    const a = pl.align;
    if (a.anchor === "slot" && (!a.anchorSlot || !has.has(a.anchorSlot))) errs.push(`${pl.slot}: 정렬 기준 선수 "${a.anchorSlot}"이(가) 없음`);
    if (a.anchor === "opponent") {
      if (p.side !== "defense") errs.push(`${pl.slot}: anchor "opponent"는 수비 작전에서만 쓸 수 있음`);
      if (!a.opponent) errs.push(`${pl.slot}: anchor가 opponent이면 opponent(예: R1)가 필요함`);
    }
  }
  const assigned = new Set<string>();
  for (const a of p.assignments) {
    if (!has.has(a.slot)) errs.push(`assignments: 포메이션에 없는 선수 "${a.slot}"`);
    if (assigned.has(a.slot)) errs.push(`assignments: "${a.slot}"에게 임무가 두 개`);
    assigned.add(a.slot);
    const t = a.task, isDef = DEFENSE_KINDS.includes(t.kind);
    if (isDef !== (p.side === "defense")) errs.push(`${a.slot}: 임무 ${t.kind}는 ${isDef ? "수비" : "공격"} 작전에서만 쓸 수 있음`);
    if (t.kind === "pass") for (const s of t.progression) if (!p.assignments.some((b) => b.slot === s && b.task.kind === "route")) errs.push(`${a.slot}: 읽기 순서의 "${s}"은(는) 루트를 뛰는 선수가 아님`);
    if (t.kind === "cover_zone" && !ZONE_ROLES[t.coverage]?.[t.zone]) errs.push(`${a.slot}: ${t.coverage}에 없는 구역 "${t.zone}". 가능한 값: ${Object.keys(ZONE_ROLES[t.coverage] ?? {}).join(", ")}`);
  }
  if (p.side === "offense" && p.assignments.filter((a) => a.task.kind === "pass").length > 1) errs.push("패스 임무는 한 명만 가질 수 있음");
  if (p.side === "defense") {
    const zones = p.assignments.filter((a) => a.task.kind === "cover_zone").map((a) => (a.task as any).coverage + ":" + (a.task as any).zone);
    zones.forEach((z, i) => { if (zones.indexOf(z) !== i) errs.push(`구역 ${z.split(":")[1]}을(를) 두 명이 맡음`); });
  }
  return errs;
}

export function loadPlay(file: string | URL): Play {
  const play = JSON.parse(readFileSync(file, "utf8"));
  const errs = playErrors(play);
  if (errs.length) throw new Error(`작전 파일에 문제가 있음 (${file}):\n  ${errs.join("\n  ")}`);
  return play;
}
