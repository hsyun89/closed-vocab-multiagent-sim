//! 공통 인터페이스 (engine.ts). 시험과 지표는 엔진을 이 꼴로만 부른다: (배치, 코치의 임무, 능력치, 시드) → 궤적과 결과.
//! 규칙에 값을 맞춘 지금의 구현은 RuleEngine이고, 만든 뒤에는 바뀌지 않아 여러 스레드가 함께 써도 된다.
use crate::{handoff::SpreadKind, js::Rng, kinematics::Limits, passplay::*, run::*, runplay::*, types::*};
use std::sync::Arc;

/// 공의 위치와 능력치. goal_y: 골라인 (필드 좌표. 패스 쪽의 잡은 뒤만 쓴다).
#[derive(Clone, Copy, Debug)]
pub struct PlayContext<'a> { pub setup: FieldSetup, pub limits: &'a Limits, pub goal_y: Option<f64> }
impl<'a> PlayContext<'a> { pub fn new(setup: FieldSetup, limits: &'a Limits) -> Self { PlayContext { setup, limits, goal_y: None } } }

/// 엔진이 가지고 있는 볼캐리어의 방향 고르기 (run.rs의 CarrierPolicy).
pub type OwnedPolicy = Arc<dyn Fn(&Mover, &[RunDefender], &[Vec2], f64, f64) -> f64 + Send + Sync>;
/// 엔진을 만드는 값. Default가 지금의 엔진이다.
#[derive(Clone)]
pub struct RuleEngineOptions {
    pub name: String, pub run_rule: RunRule, pub scheme_rule: SchemeRule,
    /// false면 블록의 스킴을 읽지 않고 블록 임무를 받은 모두가 가장 가까운 수비수를 막는다 (스킴 블로킹을 넣기 전의 엔진)
    pub scheme_blocking: bool,
    /// 볼캐리어의 방향 고르기를 바꿔 끼운다 (N15). 없으면 규칙
    pub carrier_policy: Option<OwnedPolicy>,
    /// 2026-12-15까지의 핸드오프 스크립트의 가속 계수 (N20)
    pub handoff_accel: Option<f64>,
    /// N21의 핸드오프 스크립트, 겨냥점을 모르는 볼캐리어 (N21의 숫자를 다시 낼 때)
    pub handoff_n21: bool, pub no_aim: bool,
    /// 받는 상태의 퍼짐 (N30). 없으면 좌우만
    pub handoff_spread: Option<SpreadKind>,
    /// 스냅 때의 자리의 흔들림 (N31의 후보 A)
    pub snap_spread: Option<SnapSpread>,
    /// N36의 대조군 U: 겨냥점 앞의 앞줄 수비수를 아무도 맡지 못하게 한다
    pub leave_aim: bool,
    /// 패스 쪽의 규칙 모두 (passplay.rs)
    pub pass: PassRules,
}
impl Default for RuleEngineOptions {
    fn default() -> Self { RuleEngineOptions { name: "rules".into(), run_rule: DEFAULT_RUN_RULE, scheme_rule: DEFAULT_SCHEME_RULE, scheme_blocking: true, carrier_policy: None, handoff_accel: None, handoff_n21: false, no_aim: false, handoff_spread: None, snap_spread: None, leave_aim: false, pass: PassRules::default() } }
}

/// 지금의 후보: 코치가 읽을 수 있는 규칙에 데이터로 값을 맞춘 엔진. RuleEngine::default()가 TypeScript의 DEFAULT_ENGINE이다.
#[derive(Clone, Default)]
pub struct RuleEngine { opt: RuleEngineOptions }
pub fn rule_engine(opt: RuleEngineOptions) -> RuleEngine { RuleEngine { opt } }
impl RuleEngine {
    pub fn name(&self) -> &str { &self.opt.name }
    pub fn options(&self) -> &RuleEngineOptions { &self.opt }
    fn policy(&self) -> Option<CarrierPolicy<'_>> { self.opt.carrier_policy.as_deref().map(|p| p as CarrierPolicy) }
    /// carry 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 태클까지.
    pub fn run_play(&self, offense: &Play, defense: &Play, ctx: &PlayContext, seed: Option<f64>) -> Res<RunPlayResult> {
        let o = &self.opt;
        simulate_run_play(offense, defense, &RunPlayOptions { setup: ctx.setup, duration: 12.0, limits: ctx.limits, run_rule: Some(&o.run_rule), scheme_rule: Some(o.scheme_rule), scheme_blocking: o.scheme_blocking, seed, carrier_policy: self.policy(), handoff_accel: o.handoff_accel, handoff_n21: o.handoff_n21, no_aim: o.no_aim, handoff_spread: o.handoff_spread, snap_spread: o.snap_spread, leave_aim: o.leave_aim })
    }
    /// pass 임무가 있는 공격 작전을 수비 작전과 함께 스냅부터 공 도착까지 (성공한 패스는 끝까지. N39).
    pub fn pass_play(&self, offense: &Play, defense: &Play, ctx: &PlayContext, seed: Option<f64>) -> Res<PassPlayResult> {
        simulate_pass_play(offense, defense, &PassPlayOptions { setup: ctx.setup, duration: 6.0, limits: ctx.limits, rules: &self.opt.pass, seed, goal_y: ctx.goal_y })
    }
    /// 실제 플레이의 스냅 위치에서 런을 실행한다. 스킴의 규칙과 방향 고르기는 엔진의 것을 쓴다.
    pub fn run_from_snap(&self, inp: &RunInput, seed: Option<f64>) -> RunOutcome {
        let mut i = inp.clone();
        (i.scheme_rule, i.carrier_policy) = (Some(self.opt.scheme_rule), self.policy());
        if !self.opt.scheme_blocking { for b in &mut i.blockers { b.role = None; } }
        simulate_run(&i, &self.opt.run_rule, 12.0, seed.map(Rng::of).as_mut(), DT)
    }
}
