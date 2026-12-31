//! 엔진의 볼캐리어에게 겨냥점을 준 것(N22)을 실제 런으로 확인한다 (aim_check.ts): 야드, 0야드 이하, 그리고 스크리미지 라인을 넘는 자리.
//! 검증용 절반의 표시와 수비가 있는 런에서, 실제의 볼캐리어 그대로(L0)와 견준다 (같은 런, 같은 시드). 넘는 자리는 공에서 플레이의 방향으로 잰다.
//! 사용법: aim_check [--fit-half] [--seeds=4] [--w-aim=2] [--cells=칸의 표 파일] [--out=파일]
//!   --shared: 한 번에 푸는 배정 (N33). --kick: 킥아웃할 수비수를 비워 둔다 (N35). --w-aim: 겨냥점 쪽 무게를 바꿔 본다 (진단용. 기본은 전진의 무게와 같은 1)
//!   --cells: 대형까지 칸의 방식으로 바꾼 런(L4b) 가운데 강한 쪽으로 가는 것과, 같은 (런, 수비, 대형)의 칸을 같은 비율로 섞은 값을 견준다
use crate::{args, gap::*, js, js::{Rng, fix, num, stringify, to_fixed}, lane::LANE_TERMS, run::*, run_lab::*, stats::{mean, quantile}, types::*};
use rayon::prelude::*;
use serde_json::{Map, Value, json};

/// 길이 스크리미지 라인(y = 0)을 처음 넘는 좌우 자리. 넘지 못하면 NaN.
pub fn crossing_x(path: &[Vec2]) -> f64 {
    path.windows(2).find(|w| w[0].y < 0.0 && w[1].y >= 0.0).map_or(f64::NAN, |w| { let (a, b) = (w[0], w[1]); let f = -a.y / (b.y - a.y); a.x + (b.x - a.x) * f })
}
/// 규칙을 바꾼 값(rule_overrides)을 TypeScript가 기록에 적는 꼴로: 없는 것(null)은 빼고, 구멍의 무게(pick)는 항의 이름을 붙인다.
pub fn recorded(over: &Value) -> Value {
    let mut out: Map<String, Value> = over.as_object().into_iter().flatten().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.clone(), v.clone())).collect();
    if let Some(w) = out.get_mut("lane").and_then(|l| l.get_mut("w")).filter(|w| w.is_array()) { *w = LANE_TERMS.iter().zip(w.as_array().unwrap()).map(|(k, x)| (k.to_string(), x.clone())).collect::<Map<_, _>>().into(); }
    Value::Object(out)
}

const FAMILIES: [&str; 2] = ["샷건", "센터 밑"];
const CONCEPT_NAMES: [&str; 4] = ["Base", "Inside Zone", "Outside Zone", "Power"];
/// 견줄 런 하나. ix는 절반에서의 번호(시드에 쓴다). aim과 real은 겨냥점과 실제의 넘는 자리 (플레이의 방향으로).
struct Picked<'a> { pl: &'a LabPlay, ix: usize, dir: f64, concept: &'static str, aim: f64, real: f64, fam: &'static str }
/// 한 런을 한 방식으로 돌린 것: 시드의 평균과, 시드마다의 넘는 자리.
struct Row { gain: f64, loss: f64, ten: f64, cross: Vec<f64>, aim_x: f64 }
/// 짝지은 차와 그 표준오차.
#[derive(Clone, Copy)]
struct Diff { diff: f64, se: f64 }
impl Diff { fn json(self) -> Value { json!({ "diff": self.diff, "se": self.se }) } }
fn paired(a: &[f64], b: &[f64]) -> Diff {
    let d: Vec<f64> = a.iter().zip(b).map(|(x, y)| x - y).collect();
    let mu = mean(&d);
    let sd = mean(&d.iter().map(|x| (x - mu) * (x - mu)).collect::<Vec<_>>()).sqrt();
    Diff { diff: fix(mu, 3), se: fix(sd / (d.len() as f64).sqrt(), 3) }
}
/// L0와의 차 (야드, 0야드 이하).
#[derive(Clone, Copy)]
struct Versus { gain: Diff, loss: Diff }
impl Versus {
    fn of<'a>(pairs: impl Iterator<Item = (&'a Row, &'a Row)>) -> Self {
        let (a, b): (Vec<&Row>, Vec<&Row>) = pairs.unzip();
        let col = |r: &[&Row], f: fn(&Row) -> f64| r.iter().map(|x| f(x)).collect::<Vec<_>>();
        Versus { gain: paired(&col(&a, |r| r.gain), &col(&b, |r| r.gain)), loss: paired(&col(&a, |r| r.loss), &col(&b, |r| r.loss)) }
    }
    fn json(self) -> Value { json!({ "gain": self.gain.json(), "loss": self.loss.json() }) }
    fn text(self) -> String { format!("{} ± {}야드, {} ± {}%p", to_fixed(self.gain.diff, 2), to_fixed(self.gain.se, 2), pct(self.loss.diff, 1), pct(self.loss.se, 1)) }
}
fn pct(x: f64, d: usize) -> String { to_fixed(100.0 * x, d) }
/// 참인 비율. 비면 NaN.
fn share(a: impl Iterator<Item = bool>) -> f64 { let (mut n, mut t) = (0usize, 0usize); for x in a { n += 1; t += x as usize; } fix(t as f64 / n as f64, 3) }
fn q2(a: &[f64], p: f64) -> f64 { fix(quantile(a, p), 2) }
/// 런의 일부에서의 값.
struct Part { n: usize, gain: f64, loss: f64, vs: Versus }
impl Part {
    fn of(r: &[Row], base: &[Row], plays: &[&Picked], fam: &str) -> Self {
        let ix: Vec<usize> = (0..plays.len()).filter(|&i| plays[i].fam == fam).collect();
        let avg = |f: fn(&Row) -> f64| mean(&ix.iter().map(|&i| f(&r[i])).collect::<Vec<_>>());
        Part { n: ix.len(), gain: fix(avg(|r| r.gain), 2), loss: fix(avg(|r| r.loss), 3), vs: Versus::of(ix.iter().map(|&i| (&r[i], &base[i]))) }
    }
    fn json(&self) -> Value { json!({ "n": self.n, "gain": self.gain, "loss": self.loss, "vs_L0": self.vs.json() }) }
    fn text(&self) -> String { format!("{}, {}% ({})", num(self.gain), pct(self.loss, 1), self.vs.text()) }
}
/// 넘는 자리의 분포. 실제의 런에는 겨냥점과의 비율까지만 적는다.
struct Cross { n: f64, median: f64, p25: f64, p75: f64, aim: f64, near_aim: f64 }
impl Cross {
    /// at은 (넘는 자리, 겨냥점). seeds는 런마다의 점의 수.
    fn of(at: &[(f64, f64)], seeds: usize) -> Self {
        let c: Vec<f64> = at.iter().map(|x| x.0).collect();
        Cross { n: at.len() as f64 / seeds as f64, median: q2(&c, 0.5), p25: q2(&c, 0.25), p75: q2(&c, 0.75), aim: q2(&at.iter().map(|x| x.1).collect::<Vec<_>>(), 0.5), near_aim: share(at.iter().map(|x| (x.0 - x.1).abs() < 3.0)) }
    }
    fn json(&self) -> Value { json!({ "n": self.n, "cross_median": self.median, "cross_p25": self.p25, "cross_p75": self.p75, "aim_median": self.aim, "within3_of_aim": self.near_aim }) }
    fn text(&self) -> String { format!("{} ({}~{}), {}%", num(self.median), num(self.p25), num(self.p75), pct(self.near_aim, 0)) }
}
/// 엔진의 넘는 자리 하나. fam과 concept은 그 런의 것.
struct Point { fam: &'static str, concept: &'static str, c: f64, aim: f64, real: f64 }
/// 엔진의 넘는 자리의 분포와, 같은 런의 실제의 넘는 자리와의 차. (분포, 실제의 3야드 안, 차의 크기의 중앙값, JSON)
fn cross_of(pts: &[Point], seeds: usize, f: impl Fn(&Point) -> bool) -> (Cross, f64, f64, Value) {
    let p: Vec<&Point> = pts.iter().filter(|p| f(p)).collect();
    let c = Cross::of(&p.iter().map(|x| (x.c, x.aim)).collect::<Vec<_>>(), seeds);
    let off: Vec<f64> = p.iter().filter(|x| x.real.is_finite()).map(|x| x.c - x.real).collect();
    let (near, size) = (share(off.iter().map(|d| d.abs() < 3.0)), q2(&off.iter().map(|d| d.abs()).collect::<Vec<_>>(), 0.5));
    let mut v = c.json();
    v["within3_of_real"] = json!(near);
    v["abs_diff_from_real_median"] = json!(size);
    v["diff_from_real_median"] = json!(q2(&off, 0.5));
    (c, near, size, v)
}

/// 돌리는 조건.
struct Lab { wide: f64, seeds: usize, rule: RunRule, scheme: SchemeRule }
impl Lab {
    fn run(&self, v: &Variant, plays: &[&Picked]) -> Res<Vec<Row>> {
        plays.par_iter().map(|p| {
            let input = |seed: Option<f64>| -> Res<RunInput> { let mut i = input_of(p.pl, v, self.wide, seed)?.expect("만들 수 있는 런만 고른다"); i.scheme_rule = Some(self.scheme); Ok(i) };
            let inp = input(None)?;
            let aim_x = if v.offense == OffenseFrom::Template { p.dir * inp.aim.map_or(f64::NAN, |a| a.x) } else { p.aim };
            let rs = (1..=self.seeds).map(|sd| {
                let s = sd as f64 * 100003.0 + p.ix as f64;
                let drawn = v.spread.map(|_| input(Some(s))).transpose()?;
                let o = simulate_run(drawn.as_ref().unwrap_or(&inp), &self.rule, 12.0, Some(&mut Rng::of(s)), DT);
                Ok((o.gain, p.dir * crossing_x(&o.carrier)))
            }).collect::<Res<Vec<_>>>()?;
            let avg = |f: fn(f64) -> f64| mean(&rs.iter().map(|r| f(r.0)).collect::<Vec<_>>());
            Ok(Row { gain: avg(|g| g), loss: avg(|g| if g <= 0.0 { 1.0 } else { 0.0 }), ten: avg(|g| if g >= 10.0 { 1.0 } else { 0.0 }), cross: rs.iter().map(|r| r.1).collect(), aim_x })
        }).collect()
    }
    /// 방식마다 돌려 표를 적고, 기록할 값과 돌린 것을 낸다. 첫 방식이 견줄 바탕(L0)이다.
    fn report(&self, title: &str, plays: &[&Picked], vs: &[&Variant]) -> Res<(Value, Vec<Vec<Row>>)> {
        let real_gain: Vec<f64> = plays.iter().map(|p| p.pl.s.gain).collect();
        let (gain, loss) = (fix(mean(&real_gain), 2), share(real_gain.iter().map(|g| *g <= 0.0)));
        println!("\n{title}: 런 {}개. 실제 평균 {}야드, 0야드 이하 {}%", plays.len(), num(gain), pct(loss, 1));
        println!("| 방식 | 평균 야드 | 0야드 이하 | 10야드 이상 | L0와의 차 (± 표준오차) | 샷건 | 센터 밑 | 넘는 자리가 겨냥점의 3야드 안 | 넘는 자리가 실제의 넘는 자리의 3야드 안 | 실제의 넘는 자리와의 차의 중앙값 |\n|---|---|---|---|---|---|---|---|---|---|");
        let res = vs.iter().map(|v| self.run(v, plays)).collect::<Res<Vec<_>>>()?;
        let keys: Vec<(String, &str, &str)> = FAMILIES.iter().flat_map(|f| CONCEPT_NAMES.iter().map(move |c| (format!("{f} {c}"), *f, *c))).collect();
        let (mut rows, mut by_key) = (vec![], vec![]);
        for (v, r) in vs.iter().zip(&res) {
            // 넘는 자리: 런과 시드마다 (넘지 못한 것은 뺀다)
            let pts: Vec<Point> = plays.iter().zip(r).flat_map(|(p, r)| r.cross.iter().filter(|c| c.is_finite()).map(|&c| Point { fam: p.fam, concept: p.concept, c, aim: r.aim_x, real: p.real })).collect();
            let avg = |f: fn(&Row) -> f64| mean(&r.iter().map(f).collect::<Vec<_>>());
            let (gain, loss, ten) = (fix(avg(|r| r.gain), 2), fix(avg(|r| r.loss), 3), fix(avg(|r| r.ten), 3));
            let never = share(r.iter().flat_map(|r| r.cross.iter().map(|c| !c.is_finite())));
            let (all, [gun, under]) = (Versus::of(r.iter().zip(&res[0])), FAMILIES.map(|f| Part::of(r, &res[0], plays, f)));
            let (cross, near_real, off_real, cross_all) = cross_of(&pts, self.seeds, |_| true);
            let by: Vec<(Cross, Value)> = keys.iter().map(|(_, f, c)| { let x = cross_of(&pts, self.seeds, |p| p.fam == *f && p.concept == *c); (x.0, x.3) }).collect();
            println!("| {} | {} | {}% | {}% | {} | {} | {} | {}% | {}% | {} |", v.name, num(gain), pct(loss, 1), pct(ten, 1), all.text(), gun.text(), under.text(), pct(cross.near_aim, 0), pct(near_real, 0), num(off_real));
            rows.push(json!({ "name": v.name, "gain": gain, "loss": loss, "ten": ten, "never_crossed": never, "vs_L0": all.json(), "shotgun": gun.json(), "under_center": under.json(), "cross_all": cross_all,
                "cross_by": keys.iter().zip(&by).map(|(k, x)| (k.0.clone(), x.1.clone())).collect::<Map<_, _>>() }));
            by_key.push(by);
        }
        // 실제의 넘는 자리 (같은 런)
        let real_cross: Vec<Cross> = keys.iter().map(|(_, f, c)| Cross::of(&plays.iter().filter(|p| p.fam == *f && p.concept == *c && p.real.is_finite()).map(|p| (p.real, p.aim)).collect::<Vec<_>>(), 1)).collect();
        println!("\n넘는 자리의 중앙값 (25~75%), 겨냥점의 3야드 안인 비율. 종류 × 런마다:");
        println!("| | 런 | 겨냥점 | 실제 | {} |\n|---|---|---|---|{}", vs.iter().map(|v| v.name.split(' ').next().unwrap()).collect::<Vec<_>>().join(" | "), "---|".repeat(vs.len()));
        for (k, ((key, ..), rc)) in keys.iter().zip(&real_cross).enumerate() {
            if rc.n > 0.0 { println!("| {key} | {} | {} | {} | {} |", num(rc.n), num(rc.aim), rc.text(), by_key.iter().map(|b| b[k].0.text()).collect::<Vec<_>>().join(" | ")); }
        }
        let real_cross: Map<String, Value> = keys.iter().zip(&real_cross).map(|(k, c)| (k.0.clone(), c.json())).collect();
        Ok((json!({ "title": title, "real": { "n": plays.len(), "gain": gain, "loss": loss }, "real_cross": real_cross, "rows": rows }), res))
    }
}

/// 명령줄을 돌린다. argv는 프로그램의 이름을 뺀 인자.
pub fn main(argv: &[String]) -> Res<()> {
    let (fit_half, shared) = (args::has(argv, "--fit-half"), args::has(argv, "--shared"));
    let arg = |name: &str| args::arg(argv, name).filter(|s| !s.is_empty());
    let seeds = args::arg(argv, "seeds").map_or(Ok(4), |s| s.parse::<usize>().map_err(|_| format!("--seeds는 0 이상의 정수: {s}")))?;
    let over = rule_overrides(argv)?;
    let lab_over = args::over(&DEFAULT_RUN_RULE, &over)?;
    let scheme = args::over(&SchemeRule { shared: Some(shared), ..DEFAULT_SCHEME_RULE }, &scheme_overrides(argv)?)?;
    let all = load_run_plays(Split::Game)?;
    let lab = Lab { wide: wide_zone_flow(all.iter().filter(|p| !p.held_out)), seeds, rule: lab_over, scheme };
    let half: Vec<LabPlay> = all.into_iter().filter(|p| p.held_out != fit_half).collect();
    let can = |pl: &LabPlay, name: &str| Ok::<bool, String>(input_of(pl, VARIANTS.iter().find(|v| v.name.starts_with(name)).unwrap(), lab.wide, None)?.is_some());
    let (mut in_l3, mut l4) = (vec![], vec![]);
    for (ix, pl) in half.iter().enumerate() {
        if !can(pl, "L3")? { continue; }
        l4.push(can(pl, "L4")?);
        let Concept { concept, dir } = concept_of(pl, lab.wide).unwrap();
        in_l3.push(Picked { pl, ix, dir, concept: concept.name, aim: dir * aim_of(&real_scene(pl), concept, dir).x, real: dir * crossing_x(&pl.car), fam: FAMILIES[!is_shotgun(pl) as usize] });
    }
    let in_l4: Vec<&Picked> = in_l3.iter().zip(&l4).filter(|(_, l4)| **l4).map(|(p, _)| p).collect();
    let (l0, v3) = (&VARIANTS[0], &V3_VARIANTS);
    let (set3, _) = lab.report("표시와 수비가 있는 런", &in_l3.iter().collect::<Vec<_>>(), &[l0, &v3[0], &V2_VARIANTS[0], &v3[2], &v3[1], &v3[5]])?;
    let (set4, ladder) = lab.report("대형까지 맞는 런", &in_l4, &[l0, &v3[1], &v3[3], &v3[4]])?;
    let mut out = json!({ "half": if fit_half { "fit" } else { "held" }, "seeds": seeds, "w_aim": lab.rule.w_aim.unwrap_or(1.0), "aim_kind": lab.rule.aim_kind.map_or(json!("기본"), |k| json!(k)), "rule_overrides": recorded(&over), "shared": shared, "sets": [set3, set4] });
    // 사다리의 끝이 칸의 표와 만나는가: 강한 쪽으로 가는 L4b의 런과, 같은 (런, 수비, 대형)의 칸을 같은 비율로 섞은 값
    let strong: Vec<(&Picked, &Row, Template)> = in_l4.iter().zip(&ladder[3]).map(|(p, r)| (*p, r, template_of(p.pl).unwrap())).filter(|(p, _, t)| p.dir == t.strong).collect();
    let avg = |f: fn(&Row) -> f64| mean(&strong.iter().map(|x| f(x.1)).collect::<Vec<_>>());
    let l4b = json!({ "n": strong.len(), "gain": fix(avg(|r| r.gain), 2), "loss": fix(avg(|r| r.loss), 3), "shotgun_n": strong.iter().filter(|x| x.2.name.name() == "gun_2x2").count() });
    println!("\nL4b에서 강한 쪽으로 가는 런: {}", stringify(&l4b, 0));
    out["l4b_strong_side"] = l4b;
    if let Some(file) = arg("cells") {
        let table: Value = serde_json::from_str(&std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?).map_err(|e| format!("{file}: {e}"))?;
        let cells = table["cells"].as_array().ok_or_else(|| format!("{file}: cells가 없음"))?;
        let (mut n, mut g, mut l) = (0.0, 0.0, 0.0);
        for (p, _, t) in &strong {
            let id = spec_of(p.pl).unwrap().id;
            let Some(c) = cells.iter().find(|x| x["concept"] == p.concept && x["defense"] == id && x["formation"] == t.name.name()) else { continue };
            let of = |k: &str| c[k].as_f64().unwrap_or(f64::NAN);
            n += 1.0; g += of("mean"); l += of("loss");
        }
        let mix = json!({ "n": n, "gain": fix(g / n, 2), "loss": fix(l / n, 3) });
        println!("칸의 표에서 같은 조합을 같은 비율로: {}", stringify(&mix, 0));
        out["cells_same_mix"] = mix;
    }
    if let Some(file) = arg("out") { std::fs::write(file, js::stringify(&out, 1) + "\n").map_err(|e| format!("{file}: {e}"))?; }
    Ok(())
}
