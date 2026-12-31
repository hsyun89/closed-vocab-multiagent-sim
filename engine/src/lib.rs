//! sim/src(TypeScript)의 엔진을 옮긴 것. 규칙은 바꾸지 않았고 같은 입력에 비트까지 같은 결과를 낸다 (tests/golden.rs).
//! 파일의 이름은 sim/src의 파일과 같다. 규칙의 까닭과 연구 노드의 번호는 그쪽의 주석과 docs/nodes에 있다.
#![allow(clippy::too_many_arguments, clippy::type_complexity, clippy::needless_range_loop)]
// pub mod aftercatch;
// pub mod aim_check;
pub mod args;
pub mod ballreact;
// pub mod bundle;
// pub mod cells;
pub mod coverage;
pub mod defense;
// pub mod dropkinds;
// pub mod engine;
pub mod field;
// pub mod gap;
// pub mod handoff;
// pub mod intent;
pub mod js;
pub mod kinematics;
pub mod lane;
// pub mod matchup;
// pub mod passengine;
// pub mod passplay;
pub mod protection;
// pub mod qb;
// pub mod redraw;
pub mod route;
// pub mod run;
// pub mod run_lab;
// pub mod runplay;
pub mod sim;
pub mod tempo;
pub mod types;
// pub mod validate;
// pub mod zone;
