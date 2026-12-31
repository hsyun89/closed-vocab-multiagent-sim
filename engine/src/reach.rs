//! 바깥쪽 존에서 라인의 첫걸음을 재는 자 (연구 그래프의 N59~N61. reach.ts). 미리 적은 것은 docs/nodes/N59.md부터.
//! 자는 N60의 것이다: 런마다 라인의 출발에 시간을 맞추고, 맞춘 1.0초의 흐름으로 넓은 존의 표시를 다시 단다.
//! 사용법: reach --fit                       다섯 겹의 고르기, 자리의 오차, 1.0초의 이동 (맞추는 절반)
//!         reach --full --reach=until,speed  22명 모두 엔진, 넓은 존의 런 (맞추는 절반)
//!         reach --held --chosen --reach=until,speed  남긴 절반에서 자리의 오차, 1.0초의 이동, 22명 모두 (고른 하나만, 한 번)
//!         reach --cells --reach=until,speed Outside Zone 27칸의 라인의 이동
//!   실제 자료의 자리는 RUN_SAMPLES, RUN_LABELS. 플레이마다의 값은 내지 않는다.
use crate::{aim_check::crossing_x, args, bundle::*, engine::*, gap::*, js, js::{Rng, to_fixed}, run::*, run_lab::*, sim::load_limits, stats::{mean, quantile}, types::*};
use rayon::prelude::*;
use std::collections::BTreeMap;

const OL: [&str; 5] = ["LT", "LG", "C", "RG", "RT"];
fn f2(x: f64) -> String { to_fixed(x, 2) }
fn f3(x: f64) -> String { to_fixed(x, 3) }
fn ci(c: [f64; 2], k: f64) -> String { format!("{}~{}", f3(k * c[0]), f3(k * c[1])) }

/// 라인맨 다섯의 평균 속력이 1 yd/s를 넘는 때(초). 없으면 None.
pub fn onset_of(p: &LabPlay) -> Option<f64> {
    let l = line_of(p);
    let mut prev = 0.0;
    for k in 1..=15.min(p.off[l[0]].p.len() - 1) {
        let v = mean(&l.iter().map(|&i| dist(p.off[i].p[k], p.off[i].p[k - 1]) / 0.1).collect::<Vec<_>>());
        if v >= 1.0 { return Some(0.1 * (k as f64 - 0.5) - (0.1 * (v - 1.0)) / js::max(v - prev, 1e-6)); }
        prev = v;
    }
    None
}
/// 모든 선수의 시간을 k걸음(0.1초) 앞으로 민다. k가 음수면 스냅의 자리를 앞에 더한다. 밀 수 없으면(핸드오프나 접촉이 스냅에 닿음) None.
pub fn shifted(p: &LabPlay, k: i64) -> Option<LabPlay> {
    let path = |a: &[Vec2]| -> Vec<Vec2> { if k > 0 { a.iter().skip(k as usize).copied().collect() } else { std::iter::repeat_n(a[0], -k as usize).chain(a.iter().copied()).collect() } };
    let n = |x: usize| usize::try_from(x as i64 - k).ok();
    let (stop, handoff) = (n(p.stop).filter(|&x| x >= 1)?, n(p.s.handoff).filter(|&x| x >= 1)?);
    let s = Raw { handoff, contact: p.s.contact.and_then(n), end: n(p.s.end)?, ..p.s.clone() };
    Some(LabPlay { car: path(&p.car), stop, s, off: p.off.iter().map(|o| LabBlocker { p: path(&o.p), ..o.clone() }).collect(), def: p.def.iter().map(|d| LabDefender { p: path(&d.p), ..d.clone() }).collect(), ..p.clone() })
}
/// 존 런의 출발을 맞추는 절반의 중앙값에 맞추고(0.3초까지), 맞춘 1.0초의 흐름으로 표시를 다시 단다. 출발이 없는 존 런은 뺀다. (런, 출발의 중앙값)
pub fn aligned(all: Vec<LabPlay>) -> (Vec<LabPlay>, f64) {
    let zone = |p: &LabPlay| p.lab.scheme == Some(LabelScheme::Zone) && line_of(p).len() == 5;
    let mut on: Vec<f64> = all.iter().filter(|p| !p.held_out && zone(p)).filter_map(onset_of).collect();
    on.sort_by(|a, b| js::cmp(*a, *b));
    let med = on[js::round((on.len() as f64 - 1.0) / 2.0) as usize];
    let plays = all.into_iter().filter_map(|p| {
        if !zone(&p) { return Some(p); }
        let k = js::max(-3.0, js::min(3.0, js::round((onset_of(&p)? - med) / 0.1))) as i64;
        let mut q = shifted(&p, k)?;
        q.lab.flow = Some(mean(&line_of(&q).iter().map(|&i| { let a = &q.off[i].p; a[10.min(a.len() - 1)].x - a[0].x }).collect::<Vec<_>>()));
        Some(q)
    }).collect();
    (plays, med)
}

/// 경기 단위 부트스트랩의 95% (cutback.ts의 boot).
pub fn boot(games: &[i64], stat: impl Fn(&[i64]) -> Vec<f64> + Sync) -> Vec<[f64; 2]> {
    let mut r = Rng::new(56);
    let draws: Vec<Vec<i64>> = (0..1000).map(|_| games.iter().map(|_| games[(r.next() * games.len() as f64) as usize]).collect()).collect();
    let out: Vec<Vec<f64>> = draws.par_iter().map(|g| stat(g)).collect();
    (0..out[0].len()).map(|i| {
        let mut s: Vec<f64> = out.iter().map(|o| o[i]).filter(|x| x.is_finite()).collect();
        s.sort_by(|a, b| js::cmp(*a, *b));
        let q = |p: f64| { let h = p * (s.len() as f64 - 1.0); let i = h.floor() as usize; s[i] + (h - i as f64) * (s.get(i + 1).unwrap_or(&s[i]) - s[i]) };
        [q(0.025), q(0.975)]
    }).collect()
}

/// 런마다: 라인맨의 자리의 오차의 합과 수, 1.0초의 플레이 쪽 이동(다섯의 평균. 1.0초 전에 접촉하면 없음).
#[derive(Clone, Copy)]
struct Row { g: i64, err: f64, n: f64, at1: Option<(f64, f64)> }
struct Lab { oz: Vec<LabPlay>, wide: f64, games: Vec<i64> }
impl Lab {
    fn load(held: bool) -> Res<Lab> {
        let raw = load_run_plays(Split::Game)?;
        let n = raw.len();
        let (all, med) = aligned(raw);
        let wide = wide_zone_flow(all.iter().filter(|p| !p.held_out));
        println!("출발의 중앙값 {}초, 넓은 존의 문턱 {}야드, 뺀 런 {}", f3(med), js::num(wide), n - all.len());
        let half: Vec<LabPlay> = all.into_iter().filter(|p| p.held_out == held && p.lab.scheme.is_some() && line_of(p).len() == 5).collect();
        let mut games: Vec<i64> = half.iter().map(|p| p.s.g).collect();
        games.sort_unstable();
        games.dedup();
        Ok(Lab { oz: half.into_iter().filter(|p| group_of(p, wide) == SchemeGroup::ZoneWide).collect(), wide, games })
    }
    fn rows(&self, sr: &SchemeRule) -> Vec<Row> {
        self.oz.par_iter().map(|p| {
            let (sim, l, d) = (sim_blockers(p, &DEFAULT_RUN_RULE, sr, &roles_of(p, true, self.wide, None)), line_of(p), label_dir(p));
            let err = js::sum(l.iter().map(|&i| mean(&sim[i].iter().enumerate().map(|(k, q)| dist(*q, p.off[i].p[k])).collect::<Vec<_>>())));
            let move1 = |path: &dyn Fn(usize) -> f64| mean(&l.iter().map(|&i| d * path(i)).collect::<Vec<_>>());
            let at1 = (p.stop >= 10).then(|| (move1(&|i| sim[i][10].x - sim[i][0].x), move1(&|i| p.off[i].p[10].x - p.off[i].p[0].x)));
            Row { g: p.s.g, err, n: l.len() as f64, at1 }
        }).collect()
    }
}
fn err(r: &[Row]) -> f64 { js::sum(r.iter().map(|x| x.err)) / js::sum(r.iter().map(|x| x.n)) }
/// (엔진, 실제)의 1.0초의 이동.
fn at1(r: &[Row]) -> (f64, f64) { let k: Vec<(f64, f64)> = r.iter().filter_map(|x| x.at1).collect(); (mean(&k.iter().map(|x| x.0).collect::<Vec<_>>()), mean(&k.iter().map(|x| x.1).collect::<Vec<_>>())) }
fn gap1(r: &[Row]) -> f64 { let (s, t) = at1(r); (s - t).abs() }
fn by_game(r: &[Row]) -> BTreeMap<i64, Vec<Row>> { let mut m: BTreeMap<i64, Vec<Row>> = BTreeMap::new(); for x in r { m.entry(x.g).or_default().push(*x); } m }
fn pick(g: &[i64], m: &BTreeMap<i64, Vec<Row>>) -> Vec<Row> { g.iter().filter_map(|g| m.get(g)).flatten().copied().collect() }
fn compare(lab: &Lab, title: &str, a: &[Row], b: &[Row]) {
    let (ma, mb) = (by_game(a), by_game(b));
    let c = boot(&lab.games, |g| { let (x, y) = (pick(g, &ma), pick(g, &mb)); vec![err(&y) - err(&x), gap1(&y) - gap1(&x) / 2.0] });
    println!("{title}: 런 {}. 자리의 오차 지금 {}, 후보 {}, 차 {} ({}). 1.0초의 이동 실제 {}, 지금 {}, 후보 {}. |후보 − 실제| − |지금 − 실제| / 2 = {} ({})", a.len(), f3(err(a)), f3(err(b)), f3(err(b) - err(a)), ci(c[0], 1.0), f2(at1(a).1), f2(at1(a).0), f2(at1(b).0), f3(gap1(b) - gap1(a) / 2.0), ci(c[1], 1.0));
}
/// 격자의 이름과 규칙.
pub type Cand = (String, SchemeRule);
fn grid(lo: f64, hi: f64, s: f64) -> Vec<f64> { (0..=js::round((hi - lo) / s) as usize).map(|i| js::fix(lo + i as f64 * s, 3)).collect() }
fn r_grid() -> Vec<Cand> { [0.4, 0.6, 0.8, 1.0, 1.2].iter().flat_map(|&until| grid(2.0, 5.0, 0.5).into_iter().map(move |speed| (format!("R {until},{speed}"), with(Reach { until, speed, ..NO_REACH })))).collect() }
fn a_grid() -> Vec<Cand> {
    let mut out = vec![];
    for until in [0.6, 0.8, 1.0, 1.2] { for speed in grid(3.0, 5.0, 0.5) { for accel in [1.0, 1.5, 2.0, 2.5] { for delay in [0.0, 0.1, 0.2] { out.push((format!("A {until},{speed},{accel},{delay}"), with(Reach { accel: Some(accel), delay: Some(delay), until, speed, ..NO_REACH }))); } } } }
    out
}
fn with(r: Reach) -> SchemeRule { SchemeRule { reach: Some(r), ..DEFAULT_SCHEME_RULE } }
/// 다섯 겹(경기 번호의 차례 mod 5)에서 고르기: 네 겹에서 가장 작은 오차의 것을 골라 남은 겹에서 잰 줄들과, 맞추는 절반 모두에서 고른 것.
fn choose(lab: &Lab, name: &str, c: &[Cand]) -> (Vec<Row>, String, Vec<Row>) {
    let fold: BTreeMap<i64, usize> = lab.games.iter().enumerate().map(|(i, g)| (*g, i % 5)).collect();
    let rows: Vec<Vec<Row>> = c.iter().map(|(_, sr)| lab.rows(sr)).collect();
    let best = |ok: &dyn Fn(i64) -> bool| (0..c.len()).map(|i| (i, err(&rows[i].iter().filter(|x| ok(x.g)).copied().collect::<Vec<_>>()))).reduce(|a, b| if b.1 < a.1 { b } else { a }).unwrap().0;
    let picks: Vec<usize> = (0..5).map(|k| best(&|g| fold[&g] != k)).collect();
    println!("{name} 겹마다: {}", picks.iter().map(|&i| c[i].0.as_str()).collect::<Vec<_>>().join(" / "));
    let cv = (0..5).flat_map(|k| rows[picks[k]].iter().filter(|x| fold[&x.g] == k).copied().collect::<Vec<_>>()).collect();
    let all = best(&|_| true);
    (cv, c[all].0.clone(), rows[all].clone())
}
fn fit(lab: &Lab) {
    let now = lab.rows(&DEFAULT_SCHEME_RULE);
    let ((cr, nr, fr), (ca, na, fa)) = (choose(lab, "R", &r_grid()), choose(lab, "A", &a_grid()));
    compare(lab, "R, 재는 겹", &now, &cr);
    compare(lab, "A, 재는 겹", &now, &ca);
    let (mr, ma) = (by_game(&cr), by_game(&ca));
    let d = boot(&lab.games, |g| vec![err(&pick(g, &ma)) - err(&pick(g, &mr))])[0];
    println!("A − R: {} ({}) → {}", f3(err(&ca) - err(&cr)), ci(d, 1.0), if d[1] < 0.0 { "A" } else { "R" });
    println!("맞추는 절반 모두: {nr} ({}), {na} ({}), 지금 {}", f3(err(&fr)), f3(err(&fa)), f3(err(&now)));
    compare(lab, "고른 값", &now, if d[1] < 0.0 { &fa } else { &fr });
}

/// 진단 (N61 앞에서 봄): 라인맨을 스냅 때 앞이나 플레이 쪽에 붙어 선 1선 수비수까지의 좌우 거리로 나누어, 옆으로 간 거리와 1.0초에 그 수비수를 얼마나 지나쳤는지. 평균과 분위만 낸다.
fn look(lab: &Lab, cand: &SchemeRule) {
    // (거리의 묶음, 자리) → (실제, 지금, 후보)의 (0.5초의 이동, 1.0초의 이동, 1.0초에 수비수보다 플레이 쪽으로 나간 거리)
    const BINS: [(&str, f64, f64); 6] = [("백사이드 -1.0~-0.3", -1.0, -0.3), ("정면 -0.3~0.3", -0.3, 0.3), ("플레이 쪽 0.3~1.0", 0.3, 1.0), ("플레이 쪽 1.0~1.7", 1.0, 1.7), ("플레이 쪽 1.7~2.5", 1.7, 2.5), ("없음", 2.5, f64::INFINITY)];
    let sims: Vec<[Vec<Vec<Vec2>>; 2]> = lab.oz.par_iter().map(|p| { let r = roles_of(p, true, lab.wide, None); [sim_blockers(p, &DEFAULT_RUN_RULE, &DEFAULT_SCHEME_RULE, &r), sim_blockers(p, &DEFAULT_RUN_RULE, cand, &r)] }).collect();
    // 앞이나 플레이 쪽 1야드 안(-0.3~1.0)에 1선 수비수가 있는 라인맨: 1.0초에 그 수비수보다 플레이 쪽으로 나간 거리의 분위. 라인에 선 타이트엔드의 이동도 함께
    let (mut past, mut te) = ([vec![], vec![], vec![]], [vec![], vec![]]);
    for (p, sim) in lab.oz.iter().zip(&sims).filter(|(p, _)| p.stop >= 10) {
        let (d, l) = (label_dir(p), line_of(p));
        for &i in &l { let b = &p.off[i].p; if let Some(j) = guard_of(b[0], d, p.def.iter().map(|q| q.p[0]), 3.0) { for (out, x) in past.iter_mut().zip([b[10].x, sim[0][i][10].x, sim[1][i][10].x]) { out.push(d * (x - p.def[j].p[10].x)); } } }
        let ends = [p.off[l[0]].p[0].x, p.off[l[4]].p[0].x];
        for o in p.off.iter().filter(|o| o.pos == "TE" && o.p[0].y > -1.5) { let out = js::max(ends[0] - o.p[0].x, o.p[0].x - ends[1]); if out > 0.0 && out < 2.5 { te[(d * (o.p[0].x - p.off[l[2]].p[0].x) > 0.0) as usize].push(d * (o.p[10].x - o.p[0].x)); } }
    }
    for (name, past) in ["실제", "지금", "후보"].iter().zip(&past) { println!("1.0초에 앞의 수비수를 지나친 거리({name}, 라인맨 {}): {}", past.len(), [0.1, 0.25, 0.5, 0.75, 0.9].iter().map(|&q| f2(quantile(past, q))).collect::<Vec<_>>().join(" / ")); }
    println!("라인에 붙어 선 타이트엔드의 1.0초의 이동(실제): 백사이드 {} ({}명), 플레이 쪽 {} ({}명)", f2(mean(&te[0])), te[0].len(), f2(mean(&te[1])), te[1].len());
    println!("| 묶음 | 라인맨 | 0.5초의 이동 실제 / 지금 / 후보 | 1.0초의 이동 | 1.0초에 수비수를 지나친 거리의 중앙값 | 0.5야드 넘게 지나친 비율 |");
    for slots in [&[0u8, 1, 2, 3, 4][..], &[4][..], &[3][..], &[2][..], &[0, 1][..]] {
        println!("자리 {slots:?} (0 백사이드 태클 … 4 플레이사이드 태클)");
        for (name, lo, hi) in BINS {
            let mut rows: Vec<[[f64; 3]; 3]> = vec![];
            for (p, sim) in lab.oz.iter().zip(&sims) {
                if p.stop < 10 { continue; }
                let d = label_dir(p);
                for (k, i) in line_of(p).into_iter().enumerate() {
                    if !slots.contains(&(if d > 0.0 { k } else { 4 - k } as u8)) { continue; }
                    let b = p.off[i].p[0];
                    let near = p.def.iter().filter(|q| q.p[0].y - b.y <= 3.0).map(|q| (d * (q.p[0].x - b.x), q)).filter(|(o, _)| *o >= -1.0).reduce(|a, b| if b.0.abs() < a.0.abs() { b } else { a });
                    let o = near.map_or(f64::INFINITY, |n| n.0);
                    if !(o >= lo && (o < hi || hi.is_infinite())) { continue; }
                    let f = |path: &[Vec2]| { let past = near.filter(|_| o < 2.5).map_or(f64::NAN, |(_, q)| d * (path[10].x - q.p[10].x)); [d * (path[5].x - path[0].x), d * (path[10].x - path[0].x), past] };
                    rows.push([f(&p.off[i].p), f(&sim[0][i]), f(&sim[1][i])]);
                }
            }
            if rows.is_empty() { continue; }
            let col = |w: usize, m: usize| rows.iter().map(|r| r[w][m]).collect::<Vec<_>>();
            let three = |f: &dyn Fn(usize) -> String| (0..3).map(f).collect::<Vec<_>>().join(" / ");
            println!("| {name} | {} | {} | {} | {} | {} |", rows.len(), three(&|w| f2(mean(&col(w, 0)))), three(&|w| f2(mean(&col(w, 1)))), three(&|w| f2(quantile(&col(w, 2), 0.5))), three(&|w| format!("{}%", to_fixed(100.0 * col(w, 2).iter().filter(|x| **x > 0.5).count() as f64 / rows.len() as f64, 0))));
        }
    }
}

/// 후보: 런의 규칙과 스킴의 규칙.
pub type Rules = (RunRule, SchemeRule);
const NOW: Rules = (DEFAULT_RUN_RULE, DEFAULT_SCHEME_RULE);
/// 진단 (N61 뒤): 1선 수비수가 플레이 쪽으로 흐른 거리. 같은 런, 같은 자리에서 실제, 22명 모두 엔진(지금, 후보). 묶음은 스냅 때 센터에서 플레이 쪽으로의 거리. 평균과 분위만 낸다.
fn front(plays: &[LabPlay], wide: f64, cand: &Rules) -> Res<()> {
    let bs = V3_VARIANTS.iter().find(|v| v.name.starts_with("Bs")).unwrap();
    const SIDES: [(&str, f64, f64); 4] = [("백사이드 끝 -8~-3", -8.0, -3.0), ("백사이드 안 -3~0", -3.0, 0.0), ("플레이 쪽 안 0~3", 0.0, 3.0), ("플레이 쪽 끝 3~8", 3.0, 8.0)];
    println!("| 런 | 1선 수비수의 자리 | 수비수 | 0.5초의 흐름 실제 / 지금 / 후보 | 1.0초의 흐름 | 1.0초의 깊이의 변화 | 라인맨 다섯의 1.0초의 이동 |");
    for (name, group) in [("넓은 존", SchemeGroup::ZoneWide), ("좁은 존", SchemeGroup::ZoneNarrow), ("갭", SchemeGroup::Gap)] {
        let set: Vec<&LabPlay> = plays.iter().filter(|p| group_of(p, wide) == group && p.stop >= 10 && line_of(p).len() == 5).collect();
        let sims: Vec<Option<[RunOutcome; 2]>> = set.par_iter().map(|p| -> Res<Option<[RunOutcome; 2]>> {
            let s = (100003 + p.i) as f64;
            let one = |(rule, sr): &Rules| -> Res<Option<RunOutcome>> { let Some(mut inp) = input_of(p, bs, wide, Some(s))? else { return Ok(None) }; inp.scheme_rule = Some(*sr); Ok(Some(simulate_run(&inp, rule, 12.0, Some(&mut Rng::of(s)), DT))) };
            Ok(match (one(&NOW)?, one(cand)?) { (Some(a), Some(b)) => Some([a, b]), _ => None })
        }).collect::<Res<Vec<_>>>()?;
        for (side, lo, hi) in SIDES {
            let (mut rows, mut line): (Vec<[[f64; 3]; 3]>, Vec<[f64; 3]>) = (vec![], vec![]);
            for (p, sim) in set.iter().zip(&sims) {
                let Some(sim) = sim else { continue };
                if sim.iter().any(|r| r.carrier.len() < 11) { continue; }
                let (d, l) = (label_dir(p), line_of(p));
                let c = p.off[l[2]].p[0];
                for (j, q) in p.def.iter().enumerate() {
                    let o = d * (q.p[0].x - c.x);
                    if q.p[0].y - c.y > 3.0 || o < lo || o >= hi { continue; }
                    let f = |a: &[Vec2]| [d * (a[5].x - a[0].x), d * (a[10].x - a[0].x), a[10].y - a[0].y];
                    rows.push([f(&q.p), f(&sim[0].defenders[j]), f(&sim[1].defenders[j])]);
                    let m = |g: &dyn Fn(usize) -> f64| mean(&l.iter().map(|&i| d * g(i)).collect::<Vec<_>>());
                    line.push([m(&|i| p.off[i].p[10].x - p.off[i].p[0].x), m(&|i| sim[0].blockers[i][10].x - sim[0].blockers[i][0].x), m(&|i| sim[1].blockers[i][10].x - sim[1].blockers[i][0].x)]);
                }
            }
            if rows.is_empty() { continue; }
            let three = |g: &dyn Fn(usize) -> f64| (0..3).map(|w| f2(g(w))).collect::<Vec<_>>().join(" / ");
            let col = |m: usize| three(&|w| mean(&rows.iter().map(|r| r[w][m]).collect::<Vec<_>>()));
            println!("| {name} | {side} | {} | {} | {} | {} | {} |", rows.len(), col(0), col(1), col(2), three(&|w| mean(&line.iter().map(|r| r[w]).collect::<Vec<_>>())));
        }
    }
    Ok(())
}

/// 진단 (N62 앞에서 봄): 1선 수비수의 좌우 속도가 바로 앞 라인맨(스냅 때 좌우로 가장 가까운, 1.5야드 안)의 좌우 속도를 따르는 정도. 실제만. 기울기, 상관, 원점을 지나는 기울기.
fn mirror(plays: &[LabPlay], wide: f64) {
    const LAG: usize = 3;
    println!("| 런 | 때 | 짝 | 수비수의 좌우 속도 | 라인맨의 좌우 속도 | 기울기 (늦음 0, 0.1, 0.2, 0.3초) | 상관 |");
    for (name, group) in [("넓은 존", SchemeGroup::ZoneWide), ("좁은 존", SchemeGroup::ZoneNarrow), ("갭", SchemeGroup::Gap)] {
        for (lo, hi) in [(1usize, 3usize), (3, 5), (5, 7), (7, 10)] {
            let mut rows: Vec<(f64, [f64; LAG + 1])> = vec![];
            for p in plays.iter().filter(|p| group_of(p, wide) == group && p.stop >= 10 && line_of(p).len() == 5) {
                let (d, l) = (label_dir(p), line_of(p));
                for q in p.def.iter().filter(|q| q.p[0].y - p.off[l[2]].p[0].y <= 3.0) {
                    let Some(&i) = l.iter().min_by(|a, b| js::cmp((p.off[**a].p[0].x - q.p[0].x).abs(), (p.off[**b].p[0].x - q.p[0].x).abs())) else { continue };
                    if (p.off[i].p[0].x - q.p[0].x).abs() > 1.5 { continue; }
                    let v = |a: &[Vec2], k: usize| if k == 0 { 0.0 } else { d * (a[k].x - a[k - 1].x) / 0.1 };
                    for k in lo..hi { rows.push((v(&q.p, k), std::array::from_fn(|g| if k >= g { v(&p.off[i].p, k - g) } else { 0.0 }))); }
                }
            }
            if rows.len() < 50 { continue; }
            let slope = |g: usize| js::sum(rows.iter().map(|r| r.0 * r.1[g])) / js::max(js::sum(rows.iter().map(|r| r.1[g] * r.1[g])), 1e-9);
            let (my, mx) = (mean(&rows.iter().map(|r| r.0).collect::<Vec<_>>()), mean(&rows.iter().map(|r| r.1[0]).collect::<Vec<_>>()));
            let corr = |g: usize| { let m = mean(&rows.iter().map(|r| r.1[g]).collect::<Vec<_>>()); js::sum(rows.iter().map(|r| (r.0 - my) * (r.1[g] - m))) / (js::sum(rows.iter().map(|r| (r.0 - my).powi(2))) * js::sum(rows.iter().map(|r| (r.1[g] - m).powi(2)))).sqrt() };
            let four = |f: &dyn Fn(usize) -> f64| (0..=LAG).map(|g| f2(f(g))).collect::<Vec<_>>().join(" / ");
            println!("| {name} | {}~{}초 | {} | {} | {} | {} | {} |", to_fixed(0.1 * (lo - 1) as f64, 1), to_fixed(0.1 * (hi - 1) as f64, 1), rows.len(), f2(my), f2(mx), four(&slope), four(&corr));
        }
    }
    // 엔진의 읽는 시간(0.4초)에 드는 창에서, 모든 런의 원점을 지나는 기울기 하나 (늦음 0.1초). 경기 단위 95%
    let mut by: BTreeMap<i64, (f64, f64)> = BTreeMap::new();
    for p in plays.iter().filter(|p| group_of(p, wide) != SchemeGroup::Other && p.stop >= 10 && line_of(p).len() == 5) {
        let l = line_of(p);
        for q in p.def.iter().filter(|q| q.p[0].y - p.off[l[2]].p[0].y <= 3.0) {
            let Some(&i) = l.iter().min_by(|a, b| js::cmp((p.off[**a].p[0].x - q.p[0].x).abs(), (p.off[**b].p[0].x - q.p[0].x).abs())) else { continue };
            if (p.off[i].p[0].x - q.p[0].x).abs() > 1.5 { continue; }
            for k in 3..8 { let (y, x) = (q.p[k].x - q.p[k - 1].x, p.off[i].p[k - 1].x - p.off[i].p[k - 2].x); let e = by.entry(p.s.g).or_default(); e.0 += x * y; e.1 += x * x; }
        }
    }
    let games: Vec<i64> = by.keys().copied().collect();
    let slope = |g: &[i64]| { let (a, b) = g.iter().filter_map(|g| by.get(g)).fold((0.0, 0.0), |s, x| (s.0 + x.0, s.1 + x.1)); vec![a / b] };
    println!("모든 런, 0.2~0.7초, 늦음 0.1초의 기울기: {} ({})", f3(slope(&games)[0]), ci(boot(&games, slope)[0], 1.0));
    // 1선 수비수 넷 안팎의 평균 속력이 1 yd/s를 넘는 때와 라인의 출발의 차
    let mut lag: Vec<f64> = vec![];
    for p in plays.iter().filter(|p| line_of(p).len() == 5) {
        let Some(on) = onset_of(p) else { continue };
        let c = p.off[line_of(p)[2]].p[0];
        let ds: Vec<&LabDefender> = p.def.iter().filter(|q| q.p[0].y - c.y <= 3.0 && (q.p[0].x - c.x).abs() <= 6.0).collect();
        if ds.len() < 3 { continue; }
        let mut prev = 0.0;
        for k in 1..=15.min(ds[0].p.len() - 1) {
            let v = mean(&ds.iter().map(|q| dist(q.p[k], q.p[k - 1]) / 0.1).collect::<Vec<_>>());
            if v >= 1.0 { lag.push(0.1 * (k as f64 - 0.5) - (0.1 * (v - 1.0)) / js::max(v - prev, 1e-6) - on); break; }
            prev = v;
        }
    }
    println!("수비 라인의 출발 − 공격 라인의 출발 (런 {}): {}", lag.len(), [0.1, 0.25, 0.5, 0.75, 0.9].iter().map(|&x| f2(quantile(&lag, x))).collect::<Vec<_>>().join(" / "));
}

/// 한 런의 야드, 0야드 이하의 비율, 넘는 자리들.
#[derive(Clone)]
struct Out { gain: f64, loss: f64, cross: Vec<f64> }
struct Full { g: i64, gun: bool, real: Out, now: Out, cand: Out, side: [f64; 3] }
/// 22명 모두 엔진 (Bs: 실제의 자리와 배역, 지금의 스크립트와 겨냥점). 시드 넷. all이면 표시가 있는 런 모두 (N62), 아니면 Outside Zone으로 읽는 것만.
fn full(plays: &[LabPlay], wide: f64, games: &[i64], cand: &Rules, all: bool, name: &str) -> Res<()> {
    let bs = V3_VARIANTS.iter().find(|v| v.name.starts_with("Bs")).unwrap();
    let sim: Vec<Full> = plays.par_iter().map(|p| -> Res<Option<Full>> {
        let Some(c) = concept_of(p, wide).filter(|c| all || c.concept.name == "Outside Zone") else { return Ok(None) };
        if input_of(p, bs, wide, Some(1.0))?.is_none() { return Ok(None); }
        // 1선 수비수의 1.0초의 좌우 자리의 오차의 합 (엔진, N62의 ⓪)과 수
        let near: Vec<usize> = if p.stop >= 10 { (0..p.def.len()).filter(|&j| p.def[j].p[0].y - p.off[line_of(p)[0]].p[0].y <= 3.0).collect() } else { vec![] };
        let loss = |g: f64| if g <= 0.0 { 1.0 } else { 0.0 };
        let one = |(rule, sr): &Rules| -> Res<(Out, f64)> {
            let mut rs = vec![];
            for sd in 1..=4 {
                let s = (sd * 100003 + p.i) as f64;
                let mut inp = input_of(p, bs, wide, Some(s))?.unwrap();
                inp.scheme_rule = Some(*sr);
                rs.push(simulate_run(&inp, rule, 12.0, Some(&mut Rng::of(s)), DT));
            }
            let side = mean(&rs.iter().map(|r| js::sum(near.iter().map(|&j| { let a = &r.defenders[j]; (a[10.min(a.len() - 1)].x - p.def[j].p[10].x).abs() }))).collect::<Vec<_>>());
            Ok((Out { gain: mean(&rs.iter().map(|r| r.gain).collect::<Vec<_>>()), loss: mean(&rs.iter().map(|r| loss(r.gain)).collect::<Vec<_>>()), cross: rs.iter().map(|r| c.dir * crossing_x(&r.carrier)).filter(|x| x.is_finite()).collect() }, side))
        };
        let real = Out { gain: p.s.gain, loss: loss(p.s.gain), cross: [c.dir * crossing_x(&p.car)].into_iter().filter(|x| x.is_finite()).collect() };
        let ((now, a), (cand, b)) = (one(&NOW)?, one(cand)?);
        Ok(Some(Full { g: p.s.g, gun: is_shotgun(p), real, now, cand, side: [a, b, near.len() as f64] }))
    }).collect::<Res<Vec<_>>>()?.into_iter().flatten().collect();
    if all { // N62의 ⓪
        let mut by: BTreeMap<i64, [f64; 3]> = BTreeMap::new();
        for q in &sim { let e = by.entry(q.g).or_default(); for (x, y) in e.iter_mut().zip(q.side) { *x += y; } }
        let stat = |g: &[i64]| { let s = g.iter().filter_map(|g| by.get(g)).fold([0.0; 3], |s, x| [s[0] + x[0], s[1] + x[1], s[2] + x[2]]); vec![s[0] / s[2], s[1] / s[2], (s[1] - s[0]) / s[2]] };
        let (v, c) = (stat(games), boot(games, stat));
        println!("{name}: 1선 수비수의 1.0초의 좌우 자리의 오차 지금 {}, 후보 {}, 차 {} ({})", f3(v[0]), f3(v[1]), f3(v[2]), ci(c[2], 1.0));
    }
    for (title, ok) in [("22명 모두", (|_| true) as fn(&Full) -> bool), ("  샷건", |q| q.gun), ("  센터 밑", |q| !q.gun)] {
        let set: Vec<&Full> = sim.iter().filter(|q| ok(q)).collect();
        let mut by: BTreeMap<i64, Vec<&Full>> = BTreeMap::new();
        for q in &set { by.entry(q.g).or_default().push(q); }
        let stat = |games: &[i64]| -> Vec<f64> {
            let q: Vec<&Full> = games.iter().filter_map(|g| by.get(g)).flatten().copied().collect();
            let v = |k: fn(&Full) -> &Out, m: fn(&Out) -> f64| mean(&q.iter().map(|x| m(k(x))).collect::<Vec<_>>());
            [(|o: &Out| o.gain) as fn(&Out) -> f64, |o| o.loss].iter().flat_map(|&m| { let (r, n, c) = (v(|x| &x.real, m), v(|x| &x.now, m), v(|x| &x.cand, m)); [c - n, (c - r).abs() - (n - r).abs()] }).collect()
        };
        let text = |k: fn(&Full) -> &Out| { let c: Vec<f64> = set.iter().flat_map(|q| k(q).cross.clone()).collect();
            format!("{}야드, 0야드 이하 {}%, 5야드 넘게 바깥 {}%", f2(mean(&set.iter().map(|q| k(q).gain).collect::<Vec<_>>())), to_fixed(100.0 * mean(&set.iter().map(|q| k(q).loss).collect::<Vec<_>>()), 1), to_fixed(100.0 * c.iter().filter(|x| **x > 5.0).count() as f64 / c.len() as f64, 1)) };
        let (v, c) = (stat(games), boot(games, stat));
        println!("{title}{} 런 {}. 실제 {} / 지금 {} / 후보 {}\n  후보 − 지금 {}야드 ({}), {}%p ({}). 실제와의 차가 커진 양 {}야드 ({}, 문턱 0.2), {}%p ({}, 문턱 2)", if title.starts_with("22") { format!(", {name}") } else { String::new() }, set.len(), text(|q| &q.real), text(|q| &q.now), text(|q| &q.cand),
            f2(v[0]), ci(c[0], 1.0), to_fixed(100.0 * v[2], 1), ci(c[2], 100.0), f2(v[1]), ci(c[1], 1.0), to_fixed(100.0 * v[3], 1), ci(c[3], 100.0));
    }
    Ok(())
}

/// Outside Zone의 칸마다 R3의 자. 같은 대형과 수비의 Inside Zone과 견준다. 시드 200.
fn cells(cand: &Rules) -> Res<()> {
    const N: usize = 200;
    let limits = load_limits();
    let by = |n: &str| CONCEPTS.iter().find(|c| c.name == n).unwrap();
    for (name, (rule, sr)) in [("지금", &NOW), ("후보", cand)] {
        let e = rule_engine(RuleEngineOptions { run_rule: rule.clone(), scheme_rule: *sr, ..Default::default() });
        let mut rows = vec![];
        for f in FORMATIONS { for spec in DEFENSE_BUNDLE_V2.iter().filter(|d| !d.held_out) {
            let side = |n: &str| -> Res<Vec<f64>> {
                let o = run_play_of(by(n), f, 1.0, GunBack::Across);
                let d = build_defense(spec, &o, SETUP, &DefenseOpts::default())?;
                let runs = (0..N).into_par_iter().map(|k| e.run_play(&o, &d, &PlayContext::new(SETUP, &limits), Some(7919.0 + k as f64))).collect::<Res<Vec<_>>>()?;
                Ok(OL.iter().map(|s| js::sum(runs.iter().map(|r| { let t = &r.players.iter().find(|p| p.slot == *s).unwrap().frames; (t[10.min(t.len() - 1)].pos.x - t[0].pos.x) / N as f64 }))).collect())
            };
            let (o, i) = (side("Outside Zone")?, side("Inside Zone")?);
            let d = mean(&o) - mean(&i);
            rows.push((format!("{} × {}", f.name(), spec.id), js::min_of(o.iter().copied()), d, o.iter().all(|x| *x >= 0.5) && d >= 0.5));
        } }
        let bad: Vec<&str> = rows.iter().filter(|r| !r.3).map(|r| r.0.as_str()).collect();
        println!("칸 {name}: {} / {}칸. 차의 평균 {}, 가장 작은 차 {}, 가장 덜 간 라인맨 {}. 못 채운 칸: {}", rows.iter().filter(|r| r.3).count(), rows.len(), f2(mean(&rows.iter().map(|r| r.2).collect::<Vec<_>>())), f2(js::min_of(rows.iter().map(|r| r.2))), f2(js::min_of(rows.iter().map(|r| r.1))), if bad.is_empty() { "없음".into() } else { bad.join(", ") });
    }
    Ok(())
}

/// 남긴 절반은 고른 후보로 한 번만 본다. 고른 것임을 --chosen으로 함께 밝혀야 열린다.
pub fn chosen_half(held: bool, chosen: bool) -> Res<bool> {
    if held && !chosen { Err("남긴 절반은 ⓪~④를 모두 채운 후보로 한 번만 본다. 고른 뒤에 --chosen을 함께 준다".to_string()) } else { Ok(held) }
}
pub fn main(argv: &[String]) -> Res<()> {
    let has = |n: &str| args::has(argv, n);
    let over = reach_arg(argv)?;
    let cand = args::over(&DEFAULT_SCHEME_RULE, &over)?;
    let both: Rules = (args::over(&DEFAULT_RUN_RULE, &rule_overrides(argv)?)?, cand);
    let given = || if over.as_object().is_none_or(|o| o.is_empty()) { Err("--reach나 --wide-zone으로 후보 하나를 준다".to_string()) } else { Ok(()) };
    if has("--all") { // N62의 ⓪과 ④: 표시가 있는 런 모두와 넓은 존
        let held = chosen_half(has("--held"), has("--chosen"))?;
        let (raw, _) = aligned(load_run_plays(Split::Game)?);
        let wide = wide_zone_flow(raw.iter().filter(|p| !p.held_out));
        let half: Vec<LabPlay> = raw.into_iter().filter(|p| p.held_out == held && p.lab.scheme.is_some() && line_of(p).len() == 5).collect();
        let mut games: Vec<i64> = half.iter().map(|p| p.s.g).collect();
        games.sort_unstable();
        games.dedup();
        println!("{}", if held { "남긴 절반" } else { "맞추는 절반" });
        full(&half, wide, &games, &both, true, "표시가 있는 런 모두")?;
        let oz: Vec<LabPlay> = half.into_iter().filter(|p| group_of(p, wide) == SchemeGroup::ZoneWide).collect();
        return full(&oz, wide, &games, &both, false, "넓은 존");
    }
    if has("--cells") { given()?; return cells(&both); }
    if has("--front") && !has("--held") {
        let (all, _) = aligned(load_run_plays(Split::Game)?);
        let half: Vec<LabPlay> = all.into_iter().filter(|p| !p.held_out && p.lab.scheme.is_some()).collect();
        let wide = wide_zone_flow(half.iter());
        if has("--mirror") { mirror(&half, wide); return Ok(()); }
        return front(&half, wide, &both);
    }
    let held = chosen_half(has("--held"), has("--chosen"))?;
    if has("--fit") && held { return Err("고르기는 맞추는 절반에서만".into()); }
    if !has("--fit") { given()?; }
    let lab = Lab::load(held)?;
    if has("--fit") { fit(&lab); return Ok(()); }
    if has("--look") && !held { look(&lab, &cand); return Ok(()); }
    compare(&lab, if held { "남긴 절반" } else { "맞추는 절반" }, &lab.rows(&DEFAULT_SCHEME_RULE), &lab.rows(&cand));
    full(&lab.oz, lab.wide, &lab.games, &both, false, "넓은 존")
}
