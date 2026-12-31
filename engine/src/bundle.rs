//! 수비 묶음(명세 6절, D9)과 공격 대형을 규칙으로 만든다 (bundle.ts). 수비는 좌표가 아니라 "공격 대형을 보고 서는 규칙"으로 적는다.
use crate::{defense::eligible, field::{NFL_FIELD, resolve_alignments}, js, js::cmp, types::*};
use serde::{Deserialize, Serialize};

// ---- 공격 대형 ----
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum FormationName { #[serde(rename = "gun_2x2")] Gun2x2, #[serde(rename = "singleback_te")] SinglebackTe, #[serde(rename = "i_form")] IForm }
pub const FORMATIONS: [FormationName; 3] = [FormationName::Gun2x2, FormationName::SinglebackTe, FormationName::IForm];
impl FormationName {
    pub fn name(self) -> &'static str { match self { Self::Gun2x2 => "gun_2x2", Self::SinglebackTe => "singleback_te", Self::IForm => "i_form" } }
    pub fn parse(s: &str) -> Option<Self> { FORMATIONS.into_iter().find(|f| f.name() == s) }
}
/// 샷건에서 러닝백이 쿼터백 옆 어디에 서는가. Across(기본): 강한 쪽의 반대 2.5야드 (N21). PlaySide: 2026-12-15까지의 틀 (강한 쪽 1.5야드). 견주는 측정에만 쓴다.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GunBack { #[default] Across, PlaySide }
impl GunBack {
    /// --gun-back=의 값. TypeScript처럼 "across"가 아니면 모두 PlaySide.
    pub fn parse(s: &str) -> Self { if s == "across" { Self::Across } else { Self::PlaySide } }
}

fn at(slot: &str, position: &str, anchor: Anchor, dx: f64, dy: f64) -> Player { Player { slot: slot.into(), position: position.into(), align: AnchoredPoint { anchor, anchor_slot: None, opponent: None, dx, dy } } }
fn by(slot: &str, position: &str, to: &str, dx: f64, dy: f64) -> Player { let mut p = at(slot, position, Anchor::Slot, dx, dy); p.align.anchor_slot = Some(to.into()); p }
/// 대형의 선수들. strong(+1 오른쪽, -1 왼쪽)은 타이트엔드가 붙는 쪽이다 (샷건은 플레이의 방향). 볼캐리어의 slot은 늘 "F".
pub fn formation_players(name: FormationName, strong: f64, gun_back: GunBack) -> Vec<Player> {
    use Anchor::*;
    let (s, right) = (strong, strong > 0.0);
    let mut out = vec![at("C", "C", Ball, 0.0, 0.0), at("LG", "G", Ball, -1.5, 0.0), at("RG", "G", Ball, 1.5, 0.0), at("LT", "T", Ball, -3.0, -0.5), at("RT", "T", Ball, 3.0, -0.5)];
    if name == FormationName::Gun2x2 {
        out.extend([at("QB", "QB", Ball, 0.0, -5.0), by("F", "RB", "QB", (if gun_back == GunBack::Across { -2.5 } else { 1.5 }) * s, 0.0),
            at("X", "WR", NumbersLeft, 0.0, 0.0), by("H", "WR", "LT", -6.0, -1.0), by("Y", "WR", "RT", 6.0, -1.0), at("Z", "WR", NumbersRight, 0.0, 0.0)]);
        return out;
    }
    let (near, far) = if right { (NumbersRight, NumbersLeft) } else { (NumbersLeft, NumbersRight) };
    out.extend([by("Y", "TE", if right { "RT" } else { "LT" }, 1.5 * s, 0.0), at("Z", "WR", near, 0.0, -1.0), at("X", "WR", far, 0.0, 0.0)]);
    if name == FormationName::SinglebackTe { out.extend([by("H", "WR", if right { "LT" } else { "RT" }, -6.0 * s, -1.0), at("QB", "QB", Ball, 0.0, -1.0)]); }
    else { out.extend([at("QB", "QB", Ball, 0.0, -1.0), at("FB", "FB", Ball, 0.0, -4.5)]); }
    out.push(at("F", "RB", Ball, 0.0, -7.0));
    out
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Aim { pub anchor_slot: &'static str, pub dx: f64 }
/// step: 이 런이 쓰는 블록의 종류가 몇 번째로 들어왔는가 (N14b). kinds: 선수(slot)별로 스킴 대신 줄 블록의 종류 (없으면 빈 목록). formations: 이 런을 돌릴 수 있는 대형 (None이면 모두).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RunConcept { pub name: &'static str, pub scheme: &'static str, pub aim: Aim, pub cutback: bool, pub step: u32, pub kinds: &'static [(&'static str, &'static str)], pub formations: Option<&'static [FormationName]> }
impl RunConcept {
    /// 이 대형에서 돌릴 수 있는가: !c.formations || c.formations.includes(f).
    pub fn fits(&self, f: FormationName) -> bool { self.formations.is_none_or(|a| a.contains(&f)) }
    fn kind(&self, slot: &str) -> Option<&'static str> { self.kinds.iter().find(|k| k.0 == slot).map(|k| k.1) }
}
const fn concept(name: &'static str, scheme: &'static str, anchor_slot: &'static str, dx: f64, cutback: bool, step: u32) -> RunConcept { RunConcept { name, scheme, aim: Aim { anchor_slot, dx }, cutback, step, kinds: &[], formations: None } }
/// 겨냥점은 오른쪽으로 가는 플레이 기준이고, 왼쪽이면 뒤집는다. Base는 모두가 가장 가까운 수비수를 막는 런이다.
pub static CONCEPTS: [RunConcept; 6] = [
    concept("Base", "man", "RG", 0.75, false, 1),
    concept("Inside Zone", "inside_zone", "RG", 0.75, true, 2),
    concept("Outside Zone", "outside_zone", "RT", 2.0, true, 2),
    concept("Power", "power", "RT", 0.75, false, 3),
    concept("Counter", "counter", "RT", 0.75, false, 4),
    RunConcept { kinds: &[("FB", "lead")], formations: Some(&[FormationName::IForm]), ..concept("Iso", "man", "RG", 0.75, false, 5) },
];
fn flip(slot: &str) -> &str { match slot { "RG" => "LG", "RT" => "LT", "LG" => "RG", "LT" => "RT", _ => slot } }

/// 런 작전 하나: 대형, 런의 종류, 방향(+1 오른쪽). 라인맨과 붙은 타이트엔드는 스킴대로, 나머지는 가까운 수비수를 막는다.
pub fn run_play_of(c: &RunConcept, formation: FormationName, dir: f64, gun_back: GunBack) -> Play {
    let players = formation_players(formation, dir, gun_back);
    let d = if dir > 0.0 { "right" } else { "left" };
    let assignments = players.iter().filter(|p| p.slot != "QB").map(|p| Assignment { slot: p.slot.clone(), task: if p.slot == "F" {
        let to = if dir > 0.0 { c.aim.anchor_slot } else { flip(c.aim.anchor_slot) };
        Task::Carry(CarryTask { aim_point: Some(AnchoredPoint { anchor: Anchor::Slot, anchor_slot: Some(to.into()), opponent: None, dx: c.aim.dx * dir, dy: 0.0 }), allow_cutback: Some(c.cutback) })
    } else {
        let (kind, wr, fb) = (c.kind(&p.slot), p.position == "WR", p.position == "FB");
        Task::Block(BlockTask { scheme: kind.unwrap_or(if wr || fb { "man" } else { c.scheme }).into(), direction: Some(if wr || (fb && kind.is_none()) { "none" } else { d }.into()) })
    } }).collect();
    let f = formation.name();
    Play { id: format!("bundle-{}-{f}-{d}", c.scheme), name: format!("{} ({f}, {d})", c.name), side: Side::Offense, format: Some("11v11".into()), formation: Formation { name: Some(f.into()), players }, assignments, coaching_points: None }
}

// ---- 수비 묶음 ----
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Front { #[serde(rename = "4-2-5")] F425, #[serde(rename = "4-3")] F43, #[serde(rename = "3-4")] F34, #[serde(rename = "4-3-under")] F43Under, #[serde(rename = "3-3-5")] F335, #[serde(rename = "bear")] Bear, #[serde(rename = "4-4")] F44, #[serde(rename = "4-1-6")] F416 }
impl Front { pub fn name(self) -> &'static str { match self { Self::F425 => "4-2-5", Self::F43 => "4-3", Self::F34 => "3-4", Self::F43Under => "4-3-under", Self::F335 => "3-3-5", Self::Bear => "bear", Self::F44 => "4-4", Self::F416 => "4-1-6" } } }
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shell { C3, C2, C1, C0, C4 }
impl Shell { pub fn name(self) -> &'static str { match self { Self::C3 => "c3", Self::C2 => "c2", Self::C1 => "c1", Self::C0 => "c0", Self::C4 => "c4" } } }
/// v2: 2026-12-15에 다시 짠 묶음(명세 6-1절). held_out: 검증용. 엔진을 만들고 값을 맞추는 동안 돌리지 않는다.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DefenseSpec { pub id: &'static str, pub name: &'static str, pub front: Front, pub shell: Shell, pub rush: u32, pub box8: bool, pub held_out: bool, pub v2: bool }
const fn d(id: &'static str, name: &'static str, front: Front, shell: Shell, rush: u32) -> DefenseSpec { DefenseSpec { id, name, front, shell, rush, box8: false, held_out: false, v2: false } }
const fn e(id: &'static str, name: &'static str, front: Front, shell: Shell, rush: u32) -> DefenseSpec { DefenseSpec { v2: true, ..d(id, name, front, shell, rush) } }
/// 명세 6절의 열 개. 뒤의 셋은 검증용.
pub static DEFENSE_BUNDLE: [DefenseSpec; 10] = [
    d("D1", "4-2-5 Cover 3", Front::F425, Shell::C3, 4),
    d("D2", "4-2-5 Cover 2", Front::F425, Shell::C2, 4),
    d("D3", "4-2-5 Cover 1", Front::F425, Shell::C1, 4),
    DefenseSpec { box8: true, ..d("D4", "4-3 Cover 3, 8인 박스", Front::F43, Shell::C3, 4) },
    d("D5", "4-2-5 Cover 4", Front::F425, Shell::C4, 4),
    d("D6", "4-2-5 Cover 1, 5인 압박", Front::F425, Shell::C1, 5),
    d("D7", "4-3 Cover 2", Front::F43, Shell::C2, 4),
    DefenseSpec { held_out: true, ..d("D8", "3-4 Cover 3", Front::F34, Shell::C3, 4) },
    DefenseSpec { held_out: true, ..d("D9", "4-2-5 Cover 0, 6인 압박", Front::F425, Shell::C0, 6) },
    DefenseSpec { held_out: true, ..d("D10", "3-4 Cover 3 파이어 존, 5인 압박", Front::F34, Shell::C3, 5) },
];
/// 다시 짠 묶음 (명세 6-1절). 뒤의 셋(E10~E12)은 검증용이고 엔진으로 돌린 적이 없다. 이전 묶음은 기록된 측정을 다시 내는 데만 쓴다.
pub static DEFENSE_BUNDLE_V2: [DefenseSpec; 12] = [
    e("E1", "4-2-5 오버, Cover 3", Front::F425, Shell::C3, 4),
    e("E2", "4-2-5 오버, Cover 2", Front::F425, Shell::C2, 4),
    e("E3", "4-3 오버, Cover 3", Front::F43, Shell::C3, 4),
    DefenseSpec { box8: true, ..e("E4", "4-3 언더, Cover 1, 세이프티가 내려온 8인 박스", Front::F43Under, Shell::C1, 4) },
    e("E5", "3-4, Cover 3", Front::F34, Shell::C3, 4),
    e("E6", "4-2-5 오버, Cover 1, 5인 압박", Front::F425, Shell::C1, 5),
    e("E7", "3-3-5 스택, Cover 3", Front::F335, Shell::C3, 4),
    e("E8", "4-2-5 오버, Cover 0, 6인 압박", Front::F425, Shell::C0, 6),
    e("E9", "3-4 파이어 존, 5인 압박", Front::F34, Shell::C3, 5),
    DefenseSpec { box8: true, held_out: true, ..e("E10", "베어, Cover 1, 5인 압박", Front::Bear, Shell::C1, 5) },
    DefenseSpec { held_out: true, ..e("E11", "4-4, Cover 3", Front::F44, Shell::C3, 4) },
    DefenseSpec { held_out: true, ..e("E12", "4-1-6 다임, Cover 2", Front::F416, Shell::C2, 4) },
];

/// edge_wide: 진단용 (N24 D0b). 타이트엔드가 없는 쪽의 끝의 수비수를 이만큼 더 바깥에 세운다. 기본 0.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct DefenseOpts { pub edge_wide: f64 }
/// 공격의 한쪽: 태클, 라인의 끝(붙은 타이트엔드 포함), 바깥부터의 리시버(붙은 타이트엔드와 백은 뺀다), 리시버와 타이트엔드의 수.
struct Flank { tackle: f64, emol: f64, te: bool, recv: Vec<f64>, n: usize }

/// 수비를 공격 대형에 맞춰 세운다. 규칙이 보는 것: 라인의 양 끝, 양쪽의 리시버, 강한 쪽(타이트엔드가 붙은 쪽, 없으면 리시버가 많은 쪽, 같으면 오른쪽).
/// 돌려주는 작전의 자리는 모두 공 기준의 좌표다. 임무는 런에서 쓰이지 않으므로 러시만 적는다. 숫자의 출처는 bundle.ts의 주석에 있다.
pub fn build_defense(spec: &DefenseSpec, offense: &Play, setup: FieldSetup, opts: &DefenseOpts) -> Res<Play> {
    let al = resolve_alignments(offense, setup, None)?;
    let ps: Vec<(&str, Vec2)> = offense.formation.players.iter().map(|p| { let q = al[&p.slot]; (p.position.as_str(), v2(q.x - setup.ball_x, q.y - setup.los_y)) }).collect();
    let line: Vec<f64> = ps.iter().filter(|p| matches!(p.0, "C" | "G" | "T")).map(|p| p.1.x).collect();
    let tes: Vec<f64> = ps.iter().filter(|p| p.0 == "TE" && p.1.y >= -1.5 && js::min_of(line.iter().map(|l| (l - p.1.x).abs())) <= 2.0).map(|p| p.1.x).collect();
    let side = |sg: f64| {
        let tackle = js::max_of(line.iter().map(|x| x * sg));
        let te = || tes.iter().map(|x| x * sg).filter(|x| *x > 0.0);
        let emol = js::max(tackle, js::max_of(te()));
        let mut recv: Vec<f64> = ps.iter().filter(|p| eligible(p.0) && p.1.x * sg > emol + 1.0 && !(p.1.y <= -2.0 && p.1.x.abs() <= 4.0)).map(|p| p.1.x * sg).collect();
        recv.sort_by(|a, b| cmp(*b, *a));
        Flank { tackle, emol, te: te().count() > 0, n: recv.len() + te().count(), recv }
    };
    let (r, l) = (side(1.0), side(-1.0));
    let s = if r.te != l.te { if r.te { 1.0 } else { -1.0 } } else if r.n < l.n { -1.0 } else { 1.0 };
    let (st, wk) = if s > 0.0 { (&r, &l) } else { (&l, &r) }; // 강한 쪽과 약한 쪽
    let mut out: Vec<(&str, &str, f64, f64)> = Vec::with_capacity(11);
    let add = |out: &mut Vec<_>, slot: &'static str, position: &'static str, x: f64, y: f64| out.push((slot, position, js::fix(x, 2), y));

    // 프런트. edge: 이전 묶음의 끝의 수비수. edge2, tech5와 치우친 태클은 새 묶음의 규칙 1)과 2)
    let edge = |q: &Flank| if q.te { q.emol + 0.7 } else { q.tackle + 2.2 };
    let edge2 = |q: &Flank| if q.te { q.emol + 1.3 } else { q.tackle + 2.1 + opts.edge_wide };
    let tech5 = |q: &Flank| q.tackle + 0.6;
    // 압박이면 약한 쪽 라인배커부터 라인으로 올라온다
    let up = |from: u32, back: f64| if spec.rush >= from { 1.5 } else { back };
    let mut put = |slot, position, x, y| add(&mut out, slot, position, x, y);
    match spec.front {
        Front::F34 => {
            put("NT", "NT", 0.0, 1.0); put("SDE", "DE", s * 3.0, 1.0); put("WDE", "DE", -s * 3.0, 1.0);
            put("SOLB", "OLB", s * (if spec.v2 { edge2(st) } else { st.emol + 1.5 }), 1.0); put("WOLB", "OLB", -s * (if spec.v2 { edge2(wk) } else { wk.emol + 1.5 }), 1.0); // 바깥 라인배커 둘은 라인 위에 선다
            put("SILB", "ILB", s * 2.0, up(5, 4.5)); put("WILB", "ILB", -s * 2.0, 4.5); // 파이어 존: 강한 쪽 안쪽 라인배커가 올라온다
        }
        Front::F335 if spec.v2 => { put("NT", "NT", 0.0, 1.0); put("SDE", "DE", s * tech5(st), 1.0); put("WDE", "DE", -s * tech5(wk), 1.0); put("S", "OLB", s * tech5(st), 4.5); put("M", "MLB", 0.0, 4.5); put("W", "OLB", -s * tech5(wk), 4.5); } // 라인배커 셋이 라인맨 셋의 뒤에 겹쳐 선다
        Front::Bear if spec.v2 => { put("NT", "NT", 0.0, 1.0); put("DT1", "DT", s * 1.9, 1.0); put("DT2", "DT", -s * 1.9, 1.0); put("SOLB", "OLB", s * edge2(st), 1.0); put("WOLB", "OLB", -s * edge2(wk), 1.0); put("M", "MLB", s * 1.5, 4.5); put("W", "ILB", -s * 1.5, 4.5); } // 센터와 두 가드 앞에 모두 선다
        Front::F43Under if spec.v2 => { put("WDE", "DE", -s * edge2(wk), 1.0); put("DT1", "DT", -s * 1.9, 1.0); put("DT2", "DT", s * 0.5, 1.0); put("SDE", "DE", s * tech5(st), 1.0); put("S", "OLB", s * edge2(st), 1.0); put("M", "MLB", s * 1.5, 4.5); put("W", "OLB", -s * 2.5, 4.5); } // 강한 쪽 라인배커가 라인 위로 올라온다
        front if spec.v2 || matches!(front, Front::F425 | Front::F43) => { // 4인 라인. 새 묶음은 오버
            let (end, dt1, dt2): (&dyn Fn(&Flank) -> f64, f64, f64) = if spec.v2 { (&edge2, 1.9, 0.5) } else { (&edge, 1.3, 1.3) };
            put("SDE", "DE", s * end(st), 1.0); put("WDE", "DE", -s * end(wk), 1.0); put("DT1", "DT", s * dt1, 1.0); put("DT2", "DT", -s * dt2, 1.0);
            match front {
                Front::F43 => { put("S", "OLB", s * 5.1, 4.35); put("M", "MLB", 0.0, 5.1); put("W", "OLB", -s * 5.1, 4.35); }
                Front::F44 => { put("S", "OLB", s * (st.emol + 1.5), 4.0); put("M", "MLB", s * 1.8, 4.5); put("W", "ILB", -s * 1.8, 4.5); put("R", "OLB", -s * (wk.emol + 1.5), 4.0); }
                Front::F416 => put("M", "MLB", s * 0.5, 4.7),
                _ => { put("M", "MLB", s * 2.6, up(6, 4.7)); put("W", "OLB", -s * 2.6, up(5, 4.7)); }
            }
        }
        _ => {} // 새 묶음에만 있는 프런트를 이전 규칙으로 부름: 아래에서 수가 모자라 오류
    }

    // 세컨더리. 바깥 리시버 위의 코너백, 안쪽 리시버 위의 수비수(없으면 라인 끝의 바깥), 깊은 세이프티
    let dbs = 9 - out.len(); // 코너백 둘을 뺀 나머지 세컨더리의 수 (4-2-5: 3, 4-3과 3-4: 2)
    let mut put = |slot, position, x, y| add(&mut out, slot, position, x, y);
    let (cb_depth, cb_in) = match spec.shell { Shell::C3 => (7.4, 3.0), Shell::C2 => (3.85, 1.0), Shell::C1 => (6.0, 0.5), Shell::C0 => (5.0, 0.5), Shell::C4 => (7.0, 1.0) };
    for (q, sg, slot) in [(&r, 1.0, "LC"), (&l, -1.0, "RC")] { match q.recv.first() { Some(x) => put(slot, "CB", sg * (x - cb_in), cb_depth), None => put(slot, "CB", sg * (q.emol + 4.0), 6.0) } }
    let over2 = |q: &Flank| if q.recv.len() >= 2 { q.recv[1] - 0.7 } else { q.emol + 3.5 }; // 둘째 리시버의 0.7야드 안쪽, 없으면 라인 끝의 3.5야드 바깥
    match spec.shell {
        Shell::C2 | Shell::C4 => {
            let (depth, w) = if spec.shell == Shell::C2 { (14.05, 7.2) } else { (10.0, 6.0) };
            put("FS", "FS", -s * w, depth); put("SS", "SS", s * w, depth);
            if dbs == 3 { if wk.recv.len() >= 2 { put("N", "CB", -s * over2(wk), 4.3); } else { put("N", "CB", s * over2(st), 4.3); } }
            if dbs == 4 { put("N", "CB", s * over2(st), 4.3); put("DB", "CB", -s * over2(wk), 4.3); } // 다임: 양쪽의 안쪽 리시버 위에 한 명씩
        }
        Shell::C0 => { put("SS", "SS", s * over2(st), 3.5); put("N", "CB", -s * over2(wk), 2.5); put("FS", "FS", -s * 1.5, 6.0); } // 깊은 세이프티가 없다
        Shell::C3 | Shell::C1 => { // 한 명이 깊다
            put("FS", "FS", 0.0, 14.45);
            let c3 = spec.shell == Shell::C3;
            if spec.v2 && spec.box8 { put("SS", "SS", s * (st.emol + 2.0), 3.7); } // 규칙 3: 내려온 세이프티
            else if dbs >= 2 { put("SS", "SS", s * over2(st), if spec.box8 || c3 { 4.3 } else { 3.5 }); } // 4-4는 깊은 세이프티 한 명뿐이다
            if dbs == 3 { put("N", "CB", -s * over2(wk), if c3 { 4.3 } else { 2.5 }); }
        }
    }
    if out.len() != 11 { return Err(format!("{}: 수비수가 {}명", spec.name, out.len())); }
    Ok(Play {
        id: format!("bundle-{}", spec.id), name: spec.name.into(), side: Side::Defense, format: Some("11v11".into()), coaching_points: None,
        formation: Formation { name: Some(format!("{} {}", spec.front.name(), spec.shell.name())), players: out.iter().map(|p| at(p.0, p.1, Anchor::Ball, p.2, p.3)).collect() },
        assignments: out.iter().filter(|p| matches!(p.1, "DE" | "DT" | "NT")).map(|p| Assignment { slot: p.0.into(), task: Task::Rush {} }).collect(),
    })
}
/// 모든 선수가 사이드라인 안에 있는가.
pub fn sideline_ok(p: &Play, setup: FieldSetup) -> Res<bool> { Ok(resolve_alignments(p, setup, None)?.values().all(|q| q.x >= 0.0 && q.x <= NFL_FIELD.width)) }
