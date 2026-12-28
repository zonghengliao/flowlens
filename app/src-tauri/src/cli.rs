//! 统一的外部 CLI 子进程执行 helper。
//!
//! 旧实现先 `try_wait` 轮询退出、再 `wait_with_output()` 读管道：子进程输出超过
//! 管道缓冲区（Unix 通常 64KB）时会阻塞在写管道上，而父进程在等它退出 → 死锁到超时。
//! 这里在 spawn 后立刻用后台线程并发读取 stdout / stderr，主线程只负责等待退出与超时：
//!
//! - 超时后 Unix 终止整个 process group（启动时用 `process_group(0)` 让子进程自成一组），
//!   Windows 用 `taskkill /T /F /PID` 清理子进程树，避免只杀直接子进程留下孤儿；
//! - 退出后仍给管道读取线程一个短暂宽限，保证不会因为后代进程占用管道而无限等待；
//! - 错误分三类（启动 / 等待 / 读取），调用方保留各自的中文错误文案与超时判断。

use std::io::Read;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

/// 子进程执行失败（非零退出不算这里，而是 [`CliOutput::success`] = false）。
#[derive(Debug)]
pub enum CliError {
    /// 无法启动子进程。
    Spawn(std::io::Error),
    /// 等待子进程状态失败。
    Wait(std::io::Error),
    /// 并发读取 stdout / stderr 失败。
    Read(std::io::Error),
}

impl std::fmt::Display for CliError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CliError::Spawn(e) => write!(f, "无法启动子进程：{e}"),
            CliError::Wait(e) => write!(f, "等待子进程失败：{e}"),
            CliError::Read(e) => write!(f, "读取子进程输出失败：{e}"),
        }
    }
}

impl std::error::Error for CliError {}

/// 一次 CLI 调用的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CliOutput {
    /// 正常退出且退出码为 0；超时时恒为 false。
    pub success: bool,
    /// 是否超时（超时后子进程树已被清理）。
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
}

fn read_all<R: Read>(mut reader: R) -> std::io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    reader.read_to_end(&mut buf)?;
    Ok(buf)
}

fn spawn_reader<R: Read + Send + 'static>(
    reader: R,
) -> (
    Receiver<std::io::Result<Vec<u8>>>,
    std::thread::JoinHandle<()>,
) {
    let (tx, rx) = mpsc::channel();
    let handle = std::thread::spawn(move || {
        let _ = tx.send(read_all(reader));
    });
    (rx, handle)
}

fn drain(rx: &Receiver<std::io::Result<Vec<u8>>>, slot: &mut Option<std::io::Result<Vec<u8>>>) {
    if slot.is_some() {
        return;
    }
    match rx.try_recv() {
        Ok(res) => *slot = Some(res),
        Err(TryRecvError::Empty) => {}
        Err(TryRecvError::Disconnected) => {
            *slot = Some(Err(std::io::Error::other("输出读取线程异常退出")));
        }
    }
}

/// 运行已配置好的 `Command`：stdin 置空，stdout / stderr 并发读取，最多等 `timeout`。
///
/// 调用方设置的 args / env / current_dir 都会保留；本函数只补充 stdio、Unix process group
/// 与超时清理。超时时返回 `Ok(CliOutput { timed_out: true, .. })`（不是 `Err`），由调用方
/// 决定各自的中文超时文案。
pub fn run(cmd: &mut Command, timeout: Duration) -> Result<CliOutput, CliError> {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // 新进程组：pid == pgid，超时时可以连同子进程树一起 kill。
        cmd.process_group(0);
    }
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(CliError::Spawn)?;

    let stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| CliError::Read(std::io::Error::other("stdout 管道未创建")))?;
    let stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| CliError::Read(std::io::Error::other("stderr 管道未创建")))?;
    let (stdout_rx, stdout_thread) = spawn_reader(stdout_pipe);
    let (stderr_rx, stderr_thread) = spawn_reader(stderr_pipe);

    let deadline = Instant::now() + timeout;
    let mut status = None;
    let mut wait_error: Option<std::io::Error> = None;
    let mut stdout_bytes: Option<std::io::Result<Vec<u8>>> = None;
    let mut stderr_bytes: Option<std::io::Result<Vec<u8>>> = None;
    let mut timed_out = false;

    loop {
        if status.is_none() && wait_error.is_none() {
            match child.try_wait() {
                Ok(Some(st)) => status = Some(st),
                Ok(None) => {}
                Err(e) => wait_error = Some(e),
            }
        }
        drain(&stdout_rx, &mut stdout_bytes);
        drain(&stderr_rx, &mut stderr_bytes);

        if wait_error.is_some() {
            break;
        }
        // 直接子进程已退出且两个管道都已读完 → 正常结束。
        if status.is_some() && stdout_bytes.is_some() && stderr_bytes.is_some() {
            break;
        }
        if Instant::now() >= deadline {
            timed_out = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }

    if wait_error.is_some() || timed_out {
        kill_tree(&mut child);
        if status.is_none() {
            // 回收直接子进程，避免僵尸；清理失败也继续按超时 / 等待错误返回。
            let _ = child.wait();
        }
        // 进程树已被终止，管道应很快 EOF；给读取线程短暂宽限，收回已产生的输出。
        let grace = Instant::now() + Duration::from_millis(500);
        while Instant::now() < grace && (stdout_bytes.is_none() || stderr_bytes.is_none()) {
            drain(&stdout_rx, &mut stdout_bytes);
            drain(&stderr_rx, &mut stderr_bytes);
            if stdout_bytes.is_some() && stderr_bytes.is_some() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    // 已送回结果的读取线程即将结束，join 回收；超时且仍阻塞的线程直接分离，不无限等待。
    if stdout_bytes.is_some() {
        let _ = stdout_thread.join();
    }
    if stderr_bytes.is_some() {
        let _ = stderr_thread.join();
    }

    if let Some(e) = wait_error {
        return Err(CliError::Wait(e));
    }

    let stdout_buf = collect_output(stdout_bytes, timed_out)?;
    let stderr_buf = collect_output(stderr_bytes, timed_out)?;
    Ok(CliOutput {
        success: !timed_out && status.is_some_and(|s| s.success()),
        timed_out,
        stdout: String::from_utf8_lossy(&stdout_buf).into_owned(),
        stderr: String::from_utf8_lossy(&stderr_buf).into_owned(),
    })
}

fn collect_output(
    slot: Option<std::io::Result<Vec<u8>>>,
    timed_out: bool,
) -> Result<Vec<u8>, CliError> {
    match slot {
        Some(Ok(buf)) => Ok(buf),
        Some(Err(e)) if !timed_out => Err(CliError::Read(e)),
        // 超时时输出只作 best-effort，缺失或读取失败都不能覆盖「超时」语义。
        _ => Ok(Vec::new()),
    }
}

/// 终止子进程及其后代。Unix：kill 整个 process group；Windows：taskkill /T /F。
#[cfg(unix)]
fn kill_tree(child: &mut Child) {
    const SIGKILL: i32 = 9;
    unsafe extern "C" {
        fn kill(pid: i32, sig: i32) -> i32;
    }
    let pid = child.id() as i32;
    if pid > 0 {
        // SAFETY: 子进程由本模块用 process_group(0) 启动，pid 即它独占的进程组 id；
        // 负 pid 只影响该进程组，不会波及其他进程。
        let rc = unsafe { kill(-pid, SIGKILL) };
        if rc == 0 {
            return;
        }
    }
    let _ = child.kill();
}

#[cfg(windows)]
fn kill_tree(child: &mut Child) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let pid = child.id().to_string();
    let mut tk = Command::new("taskkill");
    tk.args(["/T", "/F", "/PID", pid.as_str()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    let ok = tk.status().is_ok_and(|s| s.success());
    if !ok {
        let _ = child.kill();
    }
}

#[cfg(not(any(unix, windows)))]
fn kill_tree(child: &mut Child) {
    let _ = child.kill();
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::time::{SystemTime, UNIX_EPOCH};

    #[cfg(unix)]
    fn unique_tmp(tag: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("flowlens-cli-{tag}-{}-{nanos}", std::process::id()))
    }

    #[cfg(unix)]
    #[test]
    fn captures_stdout_stderr_and_failure_status() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "printf out; printf err >&2; exit 3"]);
        let out = run(&mut cmd, Duration::from_secs(5)).expect("应能启动 sh");
        assert!(!out.timed_out);
        assert!(!out.success);
        assert_eq!(out.stdout, "out");
        assert_eq!(out.stderr, "err");
    }

    /// 输出超过管道缓冲区（64KB）时不能死锁：旧实现 try_wait 后再 wait_with_output 会卡到超时。
    #[cfg(unix)]
    #[test]
    fn captures_output_larger_than_pipe_buffer_without_deadlock() {
        let script = "dd if=/dev/zero bs=1024 count=512 2>/dev/null | tr '\\0' o; \
                      dd if=/dev/zero bs=1024 count=512 2>/dev/null | tr '\\0' e >&2";
        let mut cmd = Command::new("sh");
        cmd.args(["-c", script]);
        let start = Instant::now();
        let out = run(&mut cmd, Duration::from_secs(10)).expect("应能启动 sh");
        assert!(!out.timed_out, "输出超过管道缓冲区时不应死锁到超时");
        assert!(out.success, "stderr={}", out.stderr);
        assert_eq!(out.stdout.len(), 512 * 1024);
        assert_eq!(out.stderr.len(), 512 * 1024);
        assert!(out.stdout.bytes().all(|b| b == b'o'));
        assert!(out.stderr.bytes().all(|b| b == b'e'));
        assert!(start.elapsed() < Duration::from_secs(8));
    }

    /// 超时必须清理整个子进程树：sh 派生的 sleep 也要死，而不是留下孤儿继续跑。
    #[cfg(unix)]
    #[test]
    fn timeout_kills_process_group_tree() {
        let pid_file = unique_tmp("tree.pid");
        let mut cmd = Command::new("sh");
        let script = r#"sleep 30 & child=$!; printf '%s' "$child" > "$1"; wait"#;
        cmd.args([
            "-c",
            script,
            "sh",
            pid_file.to_str().expect("临时路径必须是 UTF-8"),
        ]);
        let start = Instant::now();
        let out = run(&mut cmd, Duration::from_millis(800)).expect("应能启动 sh");
        assert!(out.timed_out, "应当超时");
        assert!(!out.success);
        assert!(start.elapsed() < Duration::from_secs(5), "超时返回不应拖延");

        let pid = std::fs::read_to_string(&pid_file)
            .expect("sh 应在超时前写出 sleep 的 pid")
            .trim()
            .to_string();
        let _ = std::fs::remove_file(&pid_file);
        assert!(!pid.is_empty());

        // 给内核一点时间回收被杀的孤儿进程，轮询确认 sleep 已不存在。
        let mut alive = true;
        for _ in 0..50 {
            let st = Command::new("kill")
                .args(["-0", &pid])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .expect("应能运行 kill -0");
            if !st.success() {
                alive = false;
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(!alive, "子进程组里的 sleep({pid}) 应该已被终止");
    }
}
