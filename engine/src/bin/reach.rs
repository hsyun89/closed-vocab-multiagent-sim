//! 바깥쪽 존에서 라인의 첫걸음을 잰다. 사용법은 reach.rs(라이브러리)의 머리에 있다.
fn main() -> std::process::ExitCode {
    match football_engine::reach::main(&football_engine::args::argv()) { Ok(()) => std::process::ExitCode::SUCCESS, Err(e) => { eprintln!("{e}"); std::process::ExitCode::FAILURE } }
}
