//! 겨냥점을 준 볼캐리어를 실제 런으로 확인한다. 사용법은 aim_check.rs(라이브러리)의 머리에 있다.
fn main() -> std::process::ExitCode {
    match football_engine::aim_check::main(&football_engine::args::argv()) { Ok(()) => std::process::ExitCode::SUCCESS, Err(e) => { eprintln!("{e}"); std::process::ExitCode::FAILURE } }
}
