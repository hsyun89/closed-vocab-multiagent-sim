//! 경기장의 규격과 정렬 (field.ts).
use crate::{js, types::*};
use std::collections::HashMap;

/// NFL 규격 (야드).
pub struct Field { pub width: f64, pub hash_left: f64, pub hash_right: f64, pub numbers_left: f64, pub numbers_right: f64 }
pub const NFL_FIELD: Field = Field { width: 160.0 / 3.0, hash_left: 70.75 / 3.0, hash_right: 160.0 / 3.0 - 70.75 / 3.0, numbers_left: 12.0, numbers_right: 160.0 / 3.0 - 12.0 };

/// opponents: 수비 작전에서 anchor가 opponent일 때 쓰는, 상대 공격 선수 번호(L1 등)별 위치.
pub fn resolve_alignments(play: &Play, setup: FieldSetup, opponents: Option<&HashMap<String, Vec2>>) -> Res<Spots> {
    fn resolve(slot: &str, seen: &mut Vec<String>, by: &HashMap<&str, &AnchoredPoint>, setup: FieldSetup, opp: Option<&HashMap<String, Vec2>>, done: &mut Spots) -> Res<Vec2> {
        if let Some(p) = done.get(slot) { return Ok(*p); }
        let a = *by.get(slot).ok_or_else(|| format!("정렬 정보가 없는 선수: {slot}"))?;
        if seen.iter().any(|s| s == slot) { return Err(format!("정렬 기준이 서로를 가리킴: {} -> {slot}", seen.join(" -> "))); }
        let f = &NFL_FIELD;
        let p = match a.anchor {
            Anchor::Slot => {
                let to = a.anchor_slot.as_deref().filter(|s| !s.is_empty()).ok_or_else(|| format!("{slot}: anchor가 slot이면 anchorSlot이 필요함"))?;
                seen.push(slot.to_string());
                let base = resolve(to, seen, by, setup, opp, done)?;
                seen.pop();
                v2(base.x + a.dx, base.y + a.dy)
            }
            Anchor::Opponent => {
                let base = a.opponent.as_ref().and_then(|c| opp?.get(c)).ok_or_else(|| format!("{slot}: 상대 선수 {}의 위치를 알 수 없음", a.opponent.as_deref().unwrap_or("undefined")))?;
                let to_ball = js::or(js::sign(setup.ball_x - base.x), 1.0);
                v2(base.x + to_ball * a.dx, setup.los_y + a.dy)
            }
            _ => {
                let x0 = match a.anchor { Anchor::Ball => setup.ball_x, Anchor::HashLeft => f.hash_left, Anchor::HashRight => f.hash_right, Anchor::NumbersLeft => f.numbers_left, Anchor::NumbersRight => f.numbers_right, Anchor::SidelineLeft => 0.0, _ => f.width };
                v2(x0 + a.dx, setup.los_y + a.dy)
            }
        };
        done.insert(slot.to_string(), p);
        Ok(p)
    }
    let by: HashMap<&str, &AnchoredPoint> = play.formation.players.iter().map(|p| (p.slot.as_str(), &p.align)).collect();
    let mut done = Spots::new();
    for p in &play.formation.players { resolve(&p.slot, &mut vec![], &by, setup, opponents, &mut done)?; }
    Ok(done)
}
