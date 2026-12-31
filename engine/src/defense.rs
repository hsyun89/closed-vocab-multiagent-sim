//! 수비 작전을 상대 공격 작전에 맞춰 푼다 (defense.ts). L1은 왼쪽 가장 바깥 리시버, R2는 오른쪽 바깥에서 두 번째, B1은 백필드의 첫 번째.
use crate::{field::resolve_alignments, js::cmp, types::*};

pub fn eligible(position: &str) -> bool { matches!(position, "WR" | "TE" | "RB" | "FB" | "HB") }

/// 공격 선수의 번호와 이름의 쌍 (넣은 차례: B, L, R).
pub fn opponent_codes(offense: &Play, align: &Spots, setup: FieldSetup) -> Vec<(String, String)> {
    let el: Vec<(&str, Vec2)> = offense.formation.players.iter().filter(|p| eligible(&p.position)).map(|p| (p.slot.as_str(), align[&p.slot])).collect();
    let is_back = |p: Vec2| p.y <= setup.los_y - 2.0 && (p.x - setup.ball_x).abs() <= 4.0;
    let mut out = vec![];
    let mut put = |code: &str, mut v: Vec<(&str, Vec2)>, f: &dyn Fn(Vec2, Vec2) -> std::cmp::Ordering| { v.sort_by(|a, b| f(a.1, b.1)); for (i, e) in v.iter().enumerate() { out.push((format!("{code}{}", i + 1), e.0.to_string())); } };
    let pick = |f: &dyn Fn(Vec2) -> bool| el.iter().copied().filter(|e| f(e.1)).collect::<Vec<_>>();
    put("B", pick(&is_back), &|a, b| cmp((a.x - setup.ball_x).abs(), (b.x - setup.ball_x).abs()).then(cmp(a.x, b.x)));
    put("L", pick(&|p| !is_back(p) && p.x < setup.ball_x), &|a, b| cmp(a.x, b.x));
    put("R", pick(&|p| !is_back(p) && p.x >= setup.ball_x), &|a, b| cmp(b.x, a.x));
    out
}
/// 번호로 선수의 이름을 찾는다.
pub fn code_slot<'a>(codes: &'a [(String, String)], code: &str) -> Option<&'a str> { codes.iter().find(|c| c.0 == code).map(|c| c.1.as_str()) }

#[derive(Clone, Debug)]
pub struct ManMan { pub slot: String, pub position: String, pub covers: String, pub start: Vec2 }
#[derive(Clone, Debug)]
pub struct ZoneMan { pub slot: String, pub position: String, pub coverage: String, pub role: String, pub start: Vec2 }
#[derive(Clone, Debug)]
pub struct RushMan { pub slot: String, pub position: String, pub start: Vec2 }
#[derive(Clone, Debug, Default)]
pub struct ResolvedDefense { pub man: Vec<ManMan>, pub zone: Vec<ZoneMan>, pub rushers: Vec<RushMan> }

pub fn resolve_defense(defense: &Play, offense: &Play, offense_align: &Spots, setup: FieldSetup) -> Res<ResolvedDefense> {
    if defense.side != Side::Defense { return Err(format!("수비 작전이 아님: {}", defense.name)); }
    let codes = opponent_codes(offense, offense_align, setup);
    let slot_of = |code: &str, who: &str| -> Res<String> {
        code_slot(&codes, code).map(str::to_string).ok_or_else(|| { let mut have: Vec<&str> = codes.iter().map(|c| c.0.as_str()).collect(); have.sort(); format!("{}의 {who}: 상대 공격에 {code}이(가) 없음 (있는 번호: {})", defense.name, have.join(", ")) })
    };
    let mut opponents = Spots::new();
    for p in &defense.formation.players { if p.align.anchor == Anchor::Opponent { let c = p.align.opponent.as_deref().unwrap_or("undefined"); opponents.insert(c.to_string(), offense_align[&slot_of(c, &p.slot)?]); } }
    let align = resolve_alignments(defense, setup, Some(&opponents))?;
    let mut out = ResolvedDefense::default();
    for p in &defense.formation.players {
        let (slot, position, start) = (p.slot.clone(), p.position.clone(), align[&p.slot]);
        match defense.task(&p.slot) {
            Some(Task::CoverMan { target }) => out.man.push(ManMan { covers: slot_of(target, &p.slot)?, slot, position, start }),
            Some(Task::CoverZone { coverage, zone }) => out.zone.push(ZoneMan { slot, position, coverage: coverage.clone(), role: zone.clone(), start }),
            Some(Task::Rush {}) => out.rushers.push(RushMan { slot, position, start }),
            _ => {}
        }
    }
    Ok(out)
}
