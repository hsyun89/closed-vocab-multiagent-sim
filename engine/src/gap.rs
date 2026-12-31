//! 손으로 그린 칸에서 야드가 줄어드는 까닭의 진단 (gap.ts, 연구 그래프의 N20). 실제 런의 입력에서 출발해, 입력의 조각을 하나씩 "칸이 만드는 방식"으로 바꿔 끼운다.
//!   carrier: 핸드오프까지의 볼캐리어. real은 실제로 간 길, script는 칸의 방식(겨냥점으로 가는 스크립트)
//!   roles:   블로커의 역할. label은 실제 궤적에서 읽은 표시(run_lab.rs의 roles_of), concept은 칸의 방식(런의 종류가 라인과 붙은 타이트엔드에게 주는 역할)
//!   defense: 수비의 자리. real은 실제 스냅, rule은 다시 짠 묶음(bundle.rs)에서 인원이 같은 수비를 그 공격 대형에 맞춰 세운 것
//!   offense: 공격의 자리. real은 실제 스냅, template은 칸의 대형 셋 중 맞는 것 (맞는 대형이 있는 런만)
//! 런의 종류는 표시에서 고른다: 좁은 존 → Inside Zone, 넓은 존 → Outside Zone, 갭 → Power, 그 밖 → Base. 검증용 수비(E10~E12)는 쓰지 않는다.
//! gap.ts의 명령줄은 옮기지 않았다.
use crate::{bundle::*, field::resolve_alignments, handoff::*, js, js::hyp, lane::LanePlay, matchup, run::*, run_lab::*, runplay::{HANDOFF_ACCEL, legacy_handoff_script}, types::*};

/// 공 기준 좌표 (x 오른쪽 +, y 공격 방향 +)
#[derive(Clone, Debug, PartialEq)]
pub struct Spot { pub pos: String, pub p: Vec2 }
impl Spot {
    fn group(&self) -> Option<&'static str> { group(&self.pos) }
    fn ol(&self) -> bool { self.group() == Some("OL") }
}
/// 볼캐리어와 쿼터백을 뺀 공격수, 볼캐리어의 출발점, 왼쪽 사이드라인에서 공까지, 쿼터백이 샷건(피스톨도)에 섰는가
#[derive(Clone, Debug, PartialEq)]
pub struct Scene { pub off: Vec<Spot>, pub carrier: Vec2, pub ball_x: f64, pub shotgun: bool }

/// 런의 종류와 방향.
#[derive(Clone, Copy, Debug)]
pub struct Concept { pub concept: &'static RunConcept, pub dir: f64 }
/// 표시에서 고른 런의 종류와 방향. 라인맨이 다섯이 아닌 런(표시가 없음)은 None.
pub fn concept_of(pl: &LabPlay, wide: f64) -> Option<Concept> {
    pl.lab.scheme?;
    let g = group_of(pl, wide);
    let dir = if g == SchemeGroup::Other { js::or(js::sign(pl.car[pl.s.handoff].x - pl.car[0].x), 1.0) } else { label_dir(pl) };
    let name = match g { SchemeGroup::ZoneNarrow => "Inside Zone", SchemeGroup::ZoneWide => "Outside Zone", SchemeGroup::Gap => "Power", SchemeGroup::Other => "Base" };
    Some(Concept { concept: CONCEPTS.iter().find(|c| c.name == name).unwrap(), dir })
}
/// 실제 런의 쿼터백의 자리는 자료의 대형 표시에서 읽는다 (자료에 쿼터백의 궤적이 없다).
pub fn is_shotgun(pl: &LabPlay) -> bool { matches!(pl.s.formation.as_deref(), Some("SHOTGUN" | "PISTOL")) }
pub fn real_scene(pl: &LabPlay) -> Scene { Scene { off: pl.off.iter().map(|o| Spot { pos: o.pos.clone(), p: o.p[0] }).collect(), carrier: pl.car[0], ball_x: -pl.s.left, shotgun: is_shotgun(pl) } }

/// 칸의 대형과 강한 쪽 (오른쪽 +1).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Template { pub name: FormationName, pub strong: f64 }
/// 칸의 대형 셋 중 이 런의 대형에 맞는 것. 강한 쪽은 타이트엔드가 붙은 쪽(샷건은 러닝백이 선 쪽의 반대). 맞는 것이 없으면 None.
pub fn template_of(pl: &LabPlay) -> Option<Template> {
    let line = || pl.off.iter().filter(|o| o.ol).map(|o| o.p[0].x);
    let (lo, hi) = (js::min_of(line()), js::max_of(line()));
    let count = |f: &dyn Fn(Vec2) -> bool| pl.off.iter().filter(|o| !o.ol && f(o.p[0])).count();
    let attached = |d: f64, y: f64| d > 0.3 && d <= 2.2 && y >= -2.5;
    let (r, l) = (count(&|p| attached(p.x - hi, p.y)), count(&|p| attached(lo - p.x, p.y)));
    let backs = count(&|p| p.x >= lo && p.x <= hi && p.y <= -2.5);
    let deep = pl.car[0].y <= -6.0;
    if r + l == 0 && backs == 0 && !deep && count(&|p| p.x > hi + 2.2) == 2 && count(&|p| p.x < lo - 2.2) == 2 { return Some(Template { name: FormationName::Gun2x2, strong: js::or(-js::sign(pl.car[0].x), 1.0) }); }
    (r + l == 1 && deep && backs <= 1).then_some(Template { name: if backs == 1 { FormationName::IForm } else { FormationName::SinglebackTe }, strong: if r > 0 { 1.0 } else { -1.0 } })
}
pub fn template_scene(t: &Template, ball_x: f64) -> Res<Scene> {
    let play = Play { formation: Formation { players: formation_players(t.name, t.strong, GunBack::Across), ..Default::default() }, ..Default::default() };
    let al = resolve_alignments(&play, FieldSetup { ball_x, los_y: 30.0 }, None)?;
    let rel = |slot: &str| v2(al[slot].x - ball_x, al[slot].y - 30.0);
    let off = play.formation.players.into_iter().filter(|p| p.slot != "QB" && p.slot != "F").map(|p| Spot { p: rel(&p.slot), pos: p.position }).collect();
    Ok(Scene { off, carrier: rel("F"), ball_x, shotgun: t.name == FormationName::Gun2x2 })
}

/// 런의 겨냥점 (플레이 쪽 가드나 태클에서 잰다. run_input_of가 작전의 aimPoint에서 얻는 점과 같다).
pub fn aim_of(sc: &Scene, c: &RunConcept, dir: f64) -> Vec2 {
    let mut line: Vec<Vec2> = sc.off.iter().filter(|s| s.ol()).map(|s| s.p).collect();
    line.sort_by(|a, b| js::cmp((a.x - b.x) * dir, 0.0));
    let anchor = line[line.len() - if c.aim.anchor_slot.ends_with('T') { 1 } else { 2 }];
    v2(anchor.x + c.aim.dx * dir, anchor.y)
}
/// 2026-12-15까지의 칸의 방식의 볼캐리어: 제자리에서 출발해 겨냥점으로 달린다 (N20의 숫자는 이것으로 쟀다). 보통 rule은 DEFAULT_RUN_RULE, accel은 HANDOFF_ACCEL.
pub fn script_carrier(sc: &Scene, c: &RunConcept, dir: f64, rule: &RunRule, accel: f64) -> Vec<Vec2> { legacy_handoff_script(sc.carrier, aim_of(sc, c, dir), &carrier_lim(), rule, accel) }
/// N21의 칸의 방식의 볼캐리어.
pub fn script_carrier_v2(sc: &Scene, c: &RunConcept, dir: f64) -> Vec<Vec2> { handoff_script_n21(sc.carrier, aim_of(sc, c, dir), 0.0, &N21_HANDOFF) }
/// 지금의 칸의 방식의 볼캐리어 (handoff.rs. N22).
pub fn script_carrier_v3(sc: &Scene, c: &RunConcept, dir: f64, spread: Option<SpreadKind>, seed: Option<f64>) -> Vec<Vec2> {
    handoff_script(sc.carrier, aim_of(sc, c, dir), 0.0, &HandoffOptions { shotgun: sc.shotgun, lim: carrier_lim(), spread, seed }, &DEFAULT_HANDOFF)
}
/// 실제 핸드오프 때의 속도(중앙값 4.54 yd/s)를 내는 가속 계수. 실제 런의 속도에서만 골랐다.
pub const REAL_SPEED_ACCEL: f64 = 0.61;
fn arc_of(path: &[Vec2]) -> Vec<f64> {
    let mut s = vec![0.0];
    for w in path.windows(2) { s.push(s[s.len() - 1] + hyp(w[1].x - w[0].x, w[1].y - w[0].y)); }
    s
}
/// 꺾은선 path를 따라 d만큼 간 점. 끝을 넘으면 마지막 방향으로 곧게 잇는다.
fn along(path: &[Vec2], s: &[f64], d: f64) -> Vec2 {
    if let Some(i) = (1..path.len()).find(|&i| s[i] >= d) { let (a, b, f) = (path[i - 1], path[i], (d - s[i - 1]) / js::or(s[i] - s[i - 1], 1e-9)); return v2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f); }
    let n = path.len() - 1;
    let mut j = n - 1;
    while j > 0 && s[n] - s[j] < 0.3 { j -= 1; }
    let (l, e) = (js::or(s[n] - s[j], 1e-9), d - s[n]);
    v2(path[n].x + ((path[n].x - path[j].x) / l) * e, path[n].y + ((path[n].y - path[j].y) / l) * e)
}
/// 볼캐리어의 길과 빠르기를 따로 바꾼 것 (결과를 본 뒤에 더한 진단). real_path가 true면 실제로 간 길 위를 칸의 스크립트의 빠르기로, false면 실제 출발점에서 겨냥점으로 곧게, 실제의 빠르기로.
pub fn hybrid_carrier(pl: &LabPlay, sc: &Scene, c: &RunConcept, dir: f64, real_path: bool) -> Vec<Vec2> {
    let real = real_script(pl);
    let (ra, scr) = (arc_of(&real), script_carrier(sc, c, dir, &DEFAULT_RUN_RULE, HANDOFF_ACCEL));
    if real_path { return arc_of(&scr).into_iter().map(|d| along(&real, &ra, d)).collect(); }
    let line = [scr[0], scr[scr.len() - 1]]; // 스크립트는 겨냥점으로 곧게 가므로 처음과 끝이 그 직선을 준다
    let d0 = hyp(line[1].x - line[0].x, line[1].y - line[0].y);
    ra.into_iter().map(|d| along(&line, &[0.0, d0], d)).collect()
}
/// 칸의 방식의 역할 (runplay.rs의 block_roles와 같은 규칙): 라인맨과 스크리미지 라인에서 1.5야드 안의 타이트엔드가 스킴의 역할을 받고, 나머지는 가까운 수비수를 막는다. 파워는 백사이드 가드가 풀한다.
pub fn concept_roles(sc: &Scene, c: &RunConcept, dir: f64) -> Vec<BlockRole> {
    let mut out: Vec<BlockRole> = sc.off.iter().map(|s| BlockRole { no_front: s.group() == Some("WR"), ..MAN_ROLE }).collect();
    if c.scheme == "man" { return out; }
    let x = |i: usize| sc.off[i].p.x;
    let mut line: Vec<usize> = (0..sc.off.len()).filter(|&i| matches!(sc.off[i].group(), Some("OL" | "TE")) && sc.off[i].p.y.abs() <= 1.5).collect();
    line.sort_by(|&a, &b| js::cmp((x(a) - x(b)) * dir, 0.0));
    let center = (0..line.len()).fold(0, |m, k| if x(line[k]).abs() < x(line[m]).abs() { k } else { m });
    for (k, &i) in line.iter().enumerate() {
        let slot = Some((2 + k as i32 - center as i32).clamp(0, 4) as u8);
        out[i] = if c.scheme == "power" { BlockRole { scheme: Scheme::Gap, dir, slot, pull: k + 1 == center && sc.off[i].ol(), ..MAN_ROLE } } else { BlockRole { scheme: Scheme::Zone, dir, wide: c.scheme == "outside_zone", slot, ..MAN_ROLE } };
    }
    out
}
/// 실제 수비의 인원에 맞는 묶음의 수비: 4-2와 2-4 → E1(깊은 세이프티가 둘이면 E2), 4-3 → E3(박스가 8 이상이면 E4), 3-4 → E5, 3-3 → E7. 그 밖의 인원은 None.
pub fn spec_of(pl: &LabPlay) -> Option<&'static DefenseSpec> {
    let n = |ps: &[&str]| pl.def.iter().filter(|d| ps.contains(&d.pos.as_str())).count();
    let id = match (n(&["DE", "DT", "NT"]), n(&["OLB", "ILB", "MLB", "LB"])) {
        (4, 2) | (2, 4) => if pl.def.iter().filter(|d| d.cls == DefClass::Back && d.p[0].y >= 10.0).count() >= 2 { "E2" } else { "E1" },
        (4, 3) => {
            let off: Vec<_> = pl.off.iter().map(|o| matchup::Spot { x: o.p[0].x, y: o.p[0].y, ol: o.ol }).collect();
            let def: Vec<_> = pl.def.iter().map(|d| matchup::Spot { x: d.p[0].x, y: d.p[0].y, ol: false }).collect();
            if matchup::matchup_of(&off, &def).is_some_and(|m| m.in_box >= 8) { "E4" } else { "E3" }
        }
        (3, 4) => "E5",
        (3, 3) => "E7",
        _ => return None,
    };
    DEFENSE_BUNDLE_V2.iter().find(|d| d.id == id)
}
/// 묶음의 수비를 이 공격의 자리에 맞춰 세운다 (공 기준 좌표). 깊이는 공이 아니라 라인의 앞줄(다섯 라인맨 중 가장 앞)에서 잰다:
/// 추적 자료의 공은 라인맨보다 뒤에 찍히는 런이 있어, 공에서 재면 수비 라인이 스냅 때 이미 접촉 거리 안에 선다. 칸의 대형은 앞줄이 0이라 달라지지 않는다.
pub fn rule_defense(spec: &DefenseSpec, sc: &Scene) -> Res<Vec<Spot>> {
    let y0 = js::max_of(sc.off.iter().filter(|s| s.ol()).map(|s| s.p.y));
    let player = |slot: String, position: &str, p: Vec2| Player { slot, position: position.into(), align: AnchoredPoint { anchor: Anchor::Ball, anchor_slot: None, opponent: None, dx: p.x, dy: p.y - y0 } };
    let mut players: Vec<Player> = sc.off.iter().enumerate().map(|(i, s)| player(format!("o{i}"), match s.pos.as_str() { "OT" => "T", "OG" => "G", p => p }, s.p)).collect();
    players.push(player("F".into(), "RB", sc.carrier));
    let offense = Play { formation: Formation { players, ..Default::default() }, ..Default::default() };
    let def = build_defense(spec, &offense, FieldSetup { ball_x: sc.ball_x, los_y: 30.0 }, &DefenseOpts::default())?;
    Ok(def.formation.players.into_iter().map(|p| Spot { p: v2(p.align.dx, p.align.dy + y0), pos: p.position }).collect())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CarrierFrom { Real, Script, ScriptFast, ScriptV2, ScriptV3, PathRealSpeedScript, PathScriptSpeedReal }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RolesFrom { Label, Concept }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DefenseFrom { Real, Rule }
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OffenseFrom { Real, Template }
/// aim: 엔진의 볼캐리어에게 틀의 겨냥점을 주는가 (N22).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Variant { pub name: &'static str, pub carrier: CarrierFrom, pub roles: RolesFrom, pub defense: DefenseFrom, pub offense: OffenseFrom, pub aim: bool, pub spread: Option<SpreadKind> }
const fn variant(name: &'static str, carrier: CarrierFrom, roles: RolesFrom, defense: DefenseFrom, offense: OffenseFrom) -> Variant { Variant { name, carrier, roles, defense, offense, aim: false, spread: None } }
const fn aimed(v: Variant) -> Variant { Variant { aim: true, ..v } }
use {CarrierFrom as C, DefenseFrom as D, OffenseFrom as O, RolesFrom as R};
pub static VARIANTS: [Variant; 8] = [
    variant("L0 실제 그대로", C::Real, R::Label, D::Real, O::Real),
    variant("A 볼캐리어만 칸의 방식", C::Script, R::Label, D::Real, O::Real),
    variant("B 역할만 칸의 방식", C::Real, R::Concept, D::Real, O::Real),
    variant("C 수비만 묶음의 수비", C::Real, R::Label, D::Rule, O::Real),
    variant("L1 볼캐리어", C::Script, R::Label, D::Real, O::Real),
    variant("L2 + 역할", C::Script, R::Concept, D::Real, O::Real),
    variant("L3 + 수비", C::Script, R::Concept, D::Rule, O::Real),
    variant("L4 + 공격 대형", C::Script, R::Concept, D::Rule, O::Template),
];
/// 결과를 본 뒤에 더한 것: 볼캐리어의 조각을 길과 빠르기로 나누고, 칸의 스크립트를 실제 속도에 맞춰 본다.
pub static CARRIER_VARIANTS: [Variant; 5] = [
    variant("A1 길은 실제, 빠르기는 칸", C::PathRealSpeedScript, R::Label, D::Real, O::Real),
    variant("A2 길은 칸, 빠르기는 실제", C::PathScriptSpeedReal, R::Label, D::Real, O::Real),
    variant("A3 칸의 방식, 가속을 실제 속도에 맞춤", C::ScriptFast, R::Label, D::Real, O::Real),
    variant("L3f 칸의 방식 셋(가속을 실제 속도에 맞춤)", C::ScriptFast, R::Concept, D::Rule, O::Real),
    variant("L4f 칸의 방식 넷(가속을 실제 속도에 맞춤)", C::ScriptFast, R::Concept, D::Rule, O::Template),
];
/// 고친 스크립트(N21)로 바꿔 끼운 것.
pub static V2_VARIANTS: [Variant; 3] = [
    variant("An 볼캐리어만 고친 스크립트", C::ScriptV2, R::Label, D::Real, O::Real),
    variant("L3n 볼캐리어(고친 스크립트), 역할, 수비", C::ScriptV2, R::Concept, D::Rule, O::Real),
    variant("L4n 넷 모두 (고친 스크립트)", C::ScriptV2, R::Concept, D::Rule, O::Template),
];
/// 고친 스크립트(N22)와 겨냥점을 아는 볼캐리어로 바꿔 끼운 것. 마지막은 받는 좌우를 퍼지게 한 것 (N30).
pub static V3_VARIANTS: [Variant; 6] = [
    aimed(variant("L0a 실제 그대로 + 겨냥점", C::Real, R::Label, D::Real, O::Real)),
    aimed(variant("Bn 볼캐리어만 고친 스크립트 + 겨냥점", C::ScriptV3, R::Label, D::Real, O::Real)),
    variant("Bn0 볼캐리어만 고친 스크립트 (겨냥점 없음)", C::ScriptV3, R::Label, D::Real, O::Real),
    aimed(variant("L3b 볼캐리어(고친 스크립트 + 겨냥점), 역할, 수비", C::ScriptV3, R::Concept, D::Rule, O::Real)),
    aimed(variant("L4b 넷 모두 (고친 스크립트 + 겨냥점)", C::ScriptV3, R::Concept, D::Rule, O::Template)),
    Variant { spread: Some(SpreadKind::Lateral), ..aimed(variant("Bs 볼캐리어만 지금의 스크립트(받는 좌우의 퍼짐) + 겨냥점", C::ScriptV3, R::Label, D::Real, O::Real)) },
];
/// 이 런을 이 방식으로 바꿔 끼운 입력. seed는 spread가 있는 방식에서만 쓴다 (받는 자리를 시드마다 뽑음). 만들 수 없으면(표시가 없음, 맞는 수비나 대형이 없음) None.
pub fn input_of(pl: &LabPlay, v: &Variant, wide: f64, seed: Option<f64>) -> Res<Option<RunInput<'static>>> {
    let Some(Concept { concept, dir }) = concept_of(pl, wide) else { return Ok(None) };
    let sc = if v.offense == O::Template { let Some(t) = template_of(pl) else { return Ok(None) }; template_scene(&t, -pl.s.left)? } else { real_scene(pl) };
    let spec = if v.defense == D::Rule { let Some(s) = spec_of(pl) else { return Ok(None) }; Some(s) } else { None };
    let roles = match v.roles { R::Concept => concept_roles(&sc, concept, dir), R::Label => roles_of(pl, true, wide, None) };
    let script = match v.carrier {
        C::Real => real_script(pl),
        C::Script => script_carrier(&sc, concept, dir, &DEFAULT_RUN_RULE, HANDOFF_ACCEL),
        C::ScriptFast => script_carrier(&sc, concept, dir, &DEFAULT_RUN_RULE, REAL_SPEED_ACCEL),
        C::ScriptV2 => script_carrier_v2(&sc, concept, dir),
        C::ScriptV3 => script_carrier_v3(&sc, concept, dir, v.spread, seed),
        C::PathRealSpeedScript | C::PathScriptSpeedReal => hybrid_carrier(pl, &sc, concept, dir, v.carrier == C::PathRealSpeedScript),
    };
    let blockers = sc.off.iter().enumerate().map(|(i, s)| RunBlockerIn { pos: s.p, lim: lim_of(&s.pos), role: roles.get(i).copied() }).collect();
    let defenders = match spec { Some(s) => rule_defense(s, &sc)?.iter().map(|d| RunDefenderIn { pos: d.p, lim: lim_of(&d.pos), cls: cls_of(&d.pos) }).collect(), None => real_defenders(pl) };
    let mut inp = RunInput::new(script, carrier_lim(), blockers, defenders);
    set_edges(&mut inp, pl);
    if v.aim { inp.aim = Some(aim_of(&sc, concept, dir)); inp.lane = Some(LanePlay { dir, ball_x: 0.0, cutback: concept.cutback, seed }); }
    Ok(Some(inp))
}
