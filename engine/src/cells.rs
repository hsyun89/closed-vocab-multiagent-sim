//! 칸의 표: 런의 종류 × 수비 × 대형의 모든 칸에서 같은 성질 시험(0야드 이하로 끝난 런의 비율)을 걸고, 실패가 어떻게 묶이는지 본다 (cells.ts).
//! 명령줄은 bin/cells.rs에 있다. measure.ts의 load_rule과 load_scheme도 여기 둔다.
use crate::{args, bundle::*, engine::*, field::resolve_alignments, js, js::{fix, to_fixed, Rng}, kinematics::Limits, lane::{lane_arg, LANE_TERMS}, matchup::*, run::*, sim::load_limits, types::*};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::{hash::Hash, sync::LazyLock};

static LIMITS: LazyLock<Limits> = LazyLock::new(load_limits);
/// loss 0야드 이하의 비율, mean 평균 야드, out 밖으로 나간 비율, k와 n: 0야드 이하로 끝난 수와 돌린 수 (합칠 때 반올림한 비율이 아니라 이 수를 더한다).
/// 그 뒤는 매치업과 그에 따른 통과 범위. supported: 실제 런에 그 매치업이 충분히 있는가.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cell { pub concept: String, pub defense: String, pub formation: String, pub loss: f64, pub mean: f64, pub out: f64, pub pass: bool, pub k: usize, pub n: usize, #[serde(rename = "box")] pub in_box: i32, pub blockers: i32, pub m: i32, pub lo: f64, pub hi: f64, pub supported: bool }
pub const LOSS_MIN: f64 = 0.05;
pub const LOSS_MAX: f64 = 0.3;
/// 통과 범위: 어디서나 5~30%, 또는 매치업에 따라.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Band { #[default] Flat, Matchup }

// ---- 규칙 파일 (measure.ts) ----
fn rule_file(file: &str) -> Res<Value> { serde_json::from_str(&std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?).map_err(|e| format!("{file}: {e}")) }
/// TypeScript가 ??나 참과 거짓으로만 읽는 값: 파일의 null이 없는 것과 같다.
const NULL_IS_NONE: [&str; 23] = ["lane", "boxBack", "edgeSpeed", "wAim", "aimKind", "aimCap", "aimHole", "edgeOne", "edgeStandoffQ", "edgeFollow", "edgeClasses", "chaseThrough", "lbHoldQ", "contactQ", "engageAssignedOnly", "contactKind", "brushSlow", "pullStandoff", "pullMeet", "turnStep", "kickHelp", "pull2Past", "shared"];
/// 파일의 rule. 다른 값의 null은 자바스크립트의 셈과 크기 견주기에서 0이다.
fn part(file: &Value) -> Value {
    let mut rule = file.get("rule").filter(|r| !r.is_null()).cloned().unwrap_or_else(|| json!({}));
    for (k, x) in rule.as_object_mut().into_iter().flatten() { if x.is_null() && !NULL_IS_NONE.contains(&k.as_str()) { *x = json!(0); } }
    rule
}
/// 런 규칙: 기본값, 파일의 rule, 명령줄의 --no-edge와 --lane의 차례로 얹는다.
pub fn load_rule(file: Option<&str>, argv: &[String]) -> Res<RunRule> {
    let mut rule = DEFAULT_RUN_RULE;
    if let Some(f) = file { rule = args::over(&rule, &lane_weights(part(&rule_file(f)?), false))?; }
    if args::has(argv, "--no-edge") { rule = rule.no_edge(); }
    if let Some(l) = lane_arg(argv)? { rule.lane = l; }
    Ok(rule)
}
/// 스킴 규칙과, 파일에 적힌 바깥 존의 흐름(wide_zone_flow_at_1s).
pub fn load_scheme(file: Option<&str>) -> Res<(SchemeRule, Option<f64>)> {
    let Some(f) = file else { return Ok((DEFAULT_SCHEME_RULE, None)) };
    let j = rule_file(f)?;
    Ok((args::over(&DEFAULT_SCHEME_RULE, &part(&j))?, j["wide_zone_flow_at_1s"].as_f64()))
}
/// lane의 pick의 무게는 TypeScript의 파일에서 이름이 붙은 객체({"in": …, "out": …})이고 lane.rs에서는 배열이다. named면 객체로, 아니면 배열로 바꾼다 (빠진 무게는 0).
fn lane_weights(mut rule: Value, named: bool) -> Value {
    if let Some(w) = rule.pointer_mut("/lane/w") {
        *w = match w.take() {
            Value::Array(a) if named => LANE_TERMS.iter().map(|t| t.to_string()).zip(a).collect::<Map<_, _>>().into(),
            Value::Object(o) if !named => LANE_TERMS.iter().map(|t| o.get(*t).filter(|x| !x.is_null()).cloned().unwrap_or_else(|| json!(0))).collect(),
            same => same,
        };
    }
    rule
}
/// 기록에 적는 꼴: 없는 값(null)은 빼고 lane의 무게에 이름을 붙인다.
pub fn overrides_record(over: Value) -> Value { let mut v = lane_weights(over, true); if let Some(o) = v.as_object_mut() { o.retain(|_, x| !x.is_null()); } v }

// ---- 칸 ----
/// 스냅 때의 자리로 센 박스의 수비수, 블로커, 그 차 (흔들기 전의 자리).
pub fn matchup_of_plays(off: &Play, def: &Play) -> Res<Matchup> {
    let spots = |p: &Play, keep: fn(&Player) -> bool| -> Res<Vec<Spot>> {
        let al = resolve_alignments(p, SETUP, None)?;
        Ok(p.formation.players.iter().filter(|q| keep(q)).map(|q| { let a = al[&q.slot]; Spot { x: a.x - SETUP.ball_x, y: a.y - SETUP.los_y, ol: ["C", "G", "T"].contains(&q.position.as_str()) } }).collect())
    };
    matchup_of(&spots(off, |q| q.position != "QB" && q.slot != "F")?, &spots(def, |_| true)?).ok_or_else(|| format!("{}: 라인맨이 넷보다 적음", off.name))
}
/// 수비수의 자리를 좌우와 앞뒤로 by야드까지 흔든 사본. 엔진의 난수와 다른 줄기에서 뽑는다: 같은 시드면 두 구조가 같은 자리를 본다.
pub fn jittered(def: &Play, by: f64, seed: f64) -> Play {
    let mut r = Rng::of(seed * 2654435761.0 + 12345.0);
    let mut out = def.clone();
    for p in &mut out.formation.players { p.align.dx += by * (2.0 * r.next() - 1.0); p.align.dy += by * (2.0 * r.next() - 1.0); }
    out
}
/// 모든 칸을 시드 seed_base부터 seeds개씩 돌린다. 칸의 차례는 대형, 종류, 수비. 보통 300, 7919, 0, Flat, Across.
pub fn cell_table(engine: &RuleEngine, concepts: &[RunConcept], defenses: &[DefenseSpec], formations: &[FormationName], seeds: usize, seed_base: f64, jitter: f64, band: Band, gun_back: GunBack) -> Res<Vec<Cell>> {
    let ctx = PlayContext::new(SETUP, &LIMITS);
    let mut todo = vec![];
    for &f in formations { for c in concepts.iter().filter(|c| c.fits(f)) { let play = run_play_of(c, f, 1.0, gun_back); for d in defenses { todo.push((f, c, d, play.clone(), build_defense(d, &play, SETUP, &DefenseOpts::default())?)); } } }
    todo.par_iter().map(|(f, c, d, play, def)| {
        let runs: Vec<(f64, Ended)> = (0..seeds).into_par_iter().map(|k| {
            let seed = seed_base + k as f64;
            let r = if jitter > 0.0 { engine.run_play(play, &jittered(def, jitter, seed), &ctx, Some(seed)) } else { engine.run_play(play, def, &ctx, Some(seed)) }?;
            Ok((r.gain, r.ended))
        }).collect::<Res<_>>()?;
        let (loss, out) = (runs.iter().filter(|r| r.0 <= 0.0).count(), runs.iter().filter(|r| r.1 == Ended::OutOfBounds).count());
        let mu = matchup_of_plays(play, def)?;
        let (lo, hi, supported) = match band { Band::Matchup => { let b = band_of(mu.m as f64, load_matchup()); (b.lo, b.hi, b.supported) } Band::Flat => (LOSS_MIN, LOSS_MAX, true) };
        let (k, n) = (loss as f64, seeds as f64);
        Ok(Cell { concept: c.name.into(), defense: d.id.into(), formation: f.name().into(), loss: fix(k / n, 3), mean: fix(js::sum(runs.iter().map(|r| r.0)) / n, 2), out: fix(out as f64 / n, 3), pass: k >= lo * n && k <= hi * n, k: loss, n: seeds,
            in_box: mu.in_box, blockers: mu.blockers, m: mu.m, lo: fix(lo, 4), hi: fix(hi, 4), supported })
    }).collect()
}
/// 시드 묶음을 합친다: 0야드 이하로 끝난 수를 더해 비율을 내고, 통과는 그 비율로 정한다. sets는 비어 있지 않아야 한다.
pub fn merge_sets(sets: &[Vec<Cell>]) -> Vec<Cell> {
    sets[0].iter().enumerate().map(|(i, c)| {
        let m = |f: fn(&Cell) -> f64| js::sum(sets.iter().map(|t| f(&t[i]))) / sets.len() as f64;
        let (k, n) = (sets.iter().map(|t| t[i].k).sum::<usize>(), sets.iter().map(|t| t[i].n).sum::<usize>());
        let (kf, nf) = (k as f64, n as f64);
        Cell { loss: fix(kf / nf, 3), mean: fix(m(|x| x.mean), 2), out: fix(m(|x| x.out), 3), pass: kf >= c.lo * nf && kf <= c.hi * nf, k, n, ..c.clone() }
    }).collect()
}

// ---- 실패의 구조 ----
/// 처음 나온 차례로, 겹치지 않게.
fn unique<T: Eq + Hash + Clone>(a: impl IntoIterator<Item = T>) -> Vec<T> { let mut seen = std::collections::HashSet::new(); a.into_iter().filter(|x| seen.insert(x.clone())).collect() }
type Key = fn(&Cell) -> &str;
const AXES: [(&str, Key); 3] = [("종류", |c| &c.concept), ("수비", |c| &c.defense), ("대형", |c| &c.formation)];
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Cover { pub size: usize, pub lines: Vec<String> }
/// 실패한 칸을 모두 덮는 줄(종류, 수비, 대형 중 하나의 값)의 가장 작은 수. 줄이 적어 탐욕 대신 모든 부분집합을 크기순으로 본다.
pub fn min_cover(cells: &[Cell]) -> Cover {
    let bad: Vec<&Cell> = cells.iter().filter(|c| !c.pass).collect();
    if bad.is_empty() { return Cover { size: 0, lines: vec![] }; }
    // 값이 하나뿐인 축은 줄로 치지 않는다 (그 줄 하나가 모든 칸을 덮으므로)
    let axes: Vec<&(&str, Key)> = AXES.iter().filter(|(_, key)| cells.iter().any(|c| key(c) != key(&cells[0]))).collect();
    let line = |(name, key): &(&str, Key), c: &Cell| format!("{name}:{}", key(c));
    let lines = unique(cells.iter().flat_map(|c| axes.iter().map(move |a| line(a, c))));
    // 덮는가를 한 번만 재어 둔다
    let covers: Vec<Vec<bool>> = bad.iter().map(|c| lines.iter().map(|l| AXES.iter().any(|a| *l == line(a, c))).collect()).collect();
    for size in 1..=lines.len() {
        let mut idx: Vec<usize> = (0..size).collect();
        loop {
            if covers.iter().all(|c| idx.iter().any(|&i| c[i])) { return Cover { size, lines: idx.iter().map(|&i| lines[i].clone()).collect() }; }
            let Some(i) = (0..size).rev().find(|&i| idx[i] != lines.len() - size + i) else { break };
            idx[i] += 1;
            for j in i + 1..size { idx[j] = idx[j - 1] + 1; }
        }
    }
    Cover { size: lines.len(), lines }
}

fn mean(a: impl ExactSizeIterator<Item = f64>) -> f64 { let n = a.len() as f64; js::sum(a) / n }
/// 덧셈 모형 loss ≈ 전체 평균 + 종류의 몫 + 수비의 몫 + 대형의 몫. 칸이 고르게 찬 부분(모든 대형에서 돌린 런)에서만 보고, 몫은 각 줄의 평균으로 낸다.
struct Additive<'a> { cells: Vec<&'a Cell>, mu: f64, effects: [Vec<(&'a str, f64)>; 3], res: f64 }
impl<'a> Additive<'a> {
    fn new(all: &'a [Cell]) -> Self {
        let n_form = unique(all.iter().map(|c| &c.formation)).len();
        let full: std::collections::HashMap<&str, bool> = unique(all.iter().map(|c| c.concept.as_str())).into_iter().map(|k| (k, unique(all.iter().filter(|c| c.concept == k).map(|c| &c.formation)).len() == n_form)).collect();
        let cells: Vec<&Cell> = all.iter().filter(|c| full[c.concept.as_str()]).collect();
        let mu = mean(cells.iter().map(|c| c.loss));
        let effects = AXES.map(|(_, key)| unique(cells.iter().map(|c| key(c))).into_iter().map(|v| (v, mean(cells.iter().filter(|c| key(c) == v).map(|c| c.loss).collect::<Vec<_>>().into_iter()) - mu)).collect::<Vec<_>>());
        let of = |i: usize, c: &Cell| { let v = AXES[i].1(c); effects[i].iter().find(|e| e.0 == v).unwrap().1 };
        let res = js::sum(cells.iter().map(|c| { let e = c.loss - mu - of(0, c) - of(1, c) - of(2, c); e * e }));
        Additive { cells, mu, effects, res }
    }
}
/// 덧셈 모형이 설명하지 못한 변동의 비율.
pub fn interaction_share(all: &[Cell]) -> f64 {
    let a = Additive::new(all);
    let tot = js::sum(a.cells.iter().map(|c| (c.loss - a.mu) * (c.loss - a.mu)));
    if tot > 0.0 { fix(a.res / tot, 3) } else { 0.0 }
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct VarianceParts { pub concept_sd: f64, pub defense_sd: f64, pub formation_sd: f64, pub interaction_sd: f64, pub residual_dof: i64 }
/// 덧셈 모형의 남은 변동을 남은 자유도로 나눈 것에서 표본의 흔들림 p(1-p)/N을 뺀 "칸마다 따로인 몫"의 표준편차와, 축마다의 몫의 표준편차 (0야드 이하의 비율의 단위).
/// interaction_share는 표가 클수록 잡음만으로도 커져 크기가 다른 표끼리 견줄 수 없어서 더했다 (N14 측정 코드의 검수).
pub fn variance_parts(all: &[Cell], seeds: f64) -> VarianceParts {
    let Additive { cells, effects, res, .. } = Additive::new(all);
    let sd = |e: &[(&str, f64)]| fix(mean(e.iter().map(|v| v.1 * v.1)).sqrt(), 3);
    let dof = effects.iter().fold(cells.len() as i64 - 1, |d, e| d - (e.len() as i64 - 1));
    let samp = mean(cells.iter().map(|c| (c.loss * (1.0 - c.loss)) / seeds));
    VarianceParts { concept_sd: sd(&effects[0]), defense_sd: sd(&effects[1]), formation_sd: sd(&effects[2]), interaction_sd: if dof > 0 { fix(js::max(0.0, res / dof as f64 - samp).sqrt(), 3) } else { 0.0 }, residual_dof: dof }
}
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Summary { pub parts: VarianceParts, pub n_cells: usize, pub n_fail: usize, pub fail_share: f64, pub cover_size: usize, pub cover_lines: Vec<String>, pub interaction_share: f64, pub mean_loss: f64 }
pub fn n_fail(cells: &[Cell]) -> usize { cells.iter().filter(|c| !c.pass).count() }
/// seeds: 칸마다 돌린 시드의 수 (보통 300).
pub fn summarize(cells: &[Cell], seeds: f64) -> Summary {
    let (cover, n_fail) = (min_cover(cells), n_fail(cells));
    Summary { parts: variance_parts(cells, seeds), n_cells: cells.len(), n_fail, fail_share: fix(n_fail as f64 / cells.len() as f64, 3), cover_size: cover.size, cover_lines: cover.lines, interaction_share: interaction_share(cells), mean_loss: fix(mean(cells.iter().map(|c| c.loss)), 3) }
}
/// 비율을 자릿수 d의 퍼센트로 (기호는 빼고).
pub fn percent(x: f64, d: usize) -> String { to_fixed(100.0 * x, d) }
/// 화면에 내는 표 (TypeScript의 printTable). 실패한 칸은 굵게, 실제 런에 거의 없는 매치업에는 °.
pub fn table_text(cells: &[Cell]) -> String {
    let defs = unique(cells.iter().map(|c| &c.defense));
    let join = |a: Vec<String>, by: &str| a.join(by);
    let mut out = format!("| 대형 | 런 | {} |\n|---|---|{}|\n", join(defs.iter().map(|d| d.to_string()).collect(), " | "), join(defs.iter().map(|_| "---".into()).collect(), "|"));
    for (f, k) in unique(cells.iter().map(|c| &c.formation)).into_iter().flat_map(|f| unique(cells.iter().filter(|c| c.formation == *f).map(|c| &c.concept)).into_iter().map(move |k| (f, k))) {
        let row = defs.iter().map(|d| cells.iter().find(|c| c.formation == *f && c.concept == *k && c.defense == **d).map_or(String::new(), |c| {
            let p = format!("{}%", percent(c.loss, 0));
            (if c.pass { p } else { format!("**{p}**") }) + if c.supported { "" } else { "°" }
        })).collect();
        out += &format!("| {f} | {k} | {} |\n", join(row, " | "));
    }
    out
}

// ---- 매치업별 ----
/// 매치업 m의 칸들. n_low, n_high: 범위 아래와 위로 벗어난 칸.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct MatchupRow { pub m: i32, pub n_cells: usize, pub n_fail: usize, pub n_low: usize, pub n_high: usize, pub mean_loss: f64, pub lo: f64, pub hi: f64, pub supported: bool }
/// 자료가 있는 매치업의 칸과 자료 밖의 칸을 따로 센다. slope는 수비수 한 명당 로짓의 기울기(반올림하지 않은 값), slope_in은 자료가 있는 칸만으로.
/// 매치업은 대형(블로커 5, 6, 7)과 묶여 있어 이 기울기에는 대형의 차이도 섞여 있다 (N19의 검수).
#[derive(Clone, Debug, PartialEq)]
pub struct MatchupReport { pub supported: (usize, usize), pub out_of_support: (usize, usize), pub n_fail_flat: usize, pub n_differs: usize, pub slope: f64, pub slope_in: f64, pub by_matchup: Vec<MatchupRow> }
pub fn matchup_report(cells: &[Cell]) -> MatchupReport {
    let (inside, outside): (Vec<&Cell>, Vec<&Cell>) = cells.iter().partition(|c| c.supported);
    let count = |cs: &[&Cell]| (cs.len(), cs.iter().filter(|c| !c.pass).count());
    let flat_fail = |c: &Cell| !(c.k as f64 >= LOSS_MIN * c.n as f64 && c.k as f64 <= LOSS_MAX * c.n as f64);
    let lg = |c: &Cell| js::log((c.k as f64 + 0.5) / (c.n as f64 - c.k as f64 + 0.5));
    let slope_of = |cs: &[&Cell]| {
        let (mx, my) = (mean(cs.iter().map(|c| c.m as f64)), mean(cs.iter().map(|c| lg(c))));
        js::sum(cs.iter().map(|c| (c.m as f64 - mx) * (lg(c) - my))) / js::sum(cs.iter().map(|c| (c.m as f64 - mx) * (c.m as f64 - mx)))
    };
    let mut ms = unique(cells.iter().map(|c| c.m));
    ms.sort();
    let by_matchup = ms.into_iter().map(|m| {
        let g: Vec<&Cell> = cells.iter().filter(|c| c.m == m).collect();
        let many = |f: &dyn Fn(&Cell) -> bool| g.iter().filter(|c| f(c)).count();
        MatchupRow { m, n_cells: g.len(), n_fail: many(&|c| !c.pass), n_low: many(&|c| (c.k as f64) < c.lo * c.n as f64), n_high: many(&|c| c.k as f64 > c.hi * c.n as f64), mean_loss: fix(mean(g.iter().map(|c| c.loss)), 3), lo: g[0].lo, hi: g[0].hi, supported: g[0].supported }
    }).collect();
    MatchupReport { supported: count(&inside), out_of_support: count(&outside), n_fail_flat: cells.iter().filter(|c| flat_fail(c)).count(), n_differs: cells.iter().filter(|c| flat_fail(c) == c.pass).count(), slope: slope_of(&cells.iter().collect::<Vec<_>>()), slope_in: slope_of(&inside), by_matchup }
}
impl MatchupReport {
    /// 결과 파일에 적는 꼴.
    pub fn record(&self) -> Value {
        let n = |(n_cells, n_fail): (usize, usize)| json!({ "n_cells": n_cells, "n_fail": n_fail });
        json!({ "supported": n(self.supported), "out_of_support": n(self.out_of_support), "n_fail_flat_band": self.n_fail_flat, "n_verdict_differs_from_flat": self.n_differs, "logit_slope_per_defender": fix(self.slope, 3), "logit_slope_supported_cells": fix(self.slope_in, 3), "by_matchup": self.by_matchup })
    }
    pub fn text(&self) -> String {
        let mut out = "\n매치업별 (박스의 수비수 − 블로커. °는 실제 런에 그 매치업이 거의 없는 칸):\n".to_string();
        for r in &self.by_matchup { out += &format!("  m={}{}: 칸 {}개, 실패 {}개 (범위 위 {}, 아래 {}), 0야드 이하의 평균 {}%, 범위 {}~{}%\n", r.m, if r.supported { "" } else { "°" }, r.n_cells, r.n_fail, r.n_high, r.n_low, percent(r.mean_loss, 0), percent(r.lo, 1), percent(r.hi, 1)); }
        out + &format!("자료가 있는 매치업의 칸 {}개 중 실패 {}개, 자료 밖의 칸 {}개 중 실패 {}개. 예전의 5~30%로는 실패 {}개 (판정이 달라지는 칸 {}개). 수비수 한 명당 로짓의 기울기 {}, 자료가 있는 칸만으로 {} (실제 {})\n",
            self.supported.0, self.supported.1, self.out_of_support.0, self.out_of_support.1, self.n_fail_flat, self.n_differs, to_fixed(self.slope, 2), to_fixed(self.slope_in, 2), js::num(load_matchup().fit.b))
    }
}
