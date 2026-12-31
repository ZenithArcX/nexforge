//! Local Python executor backed by the host interpreter.
//!
//! [`LocalPythonExecutor`] runs a program with `python3 -I -c <source>`, piping
//! stdin/stdout/stderr and enforcing wall-clock, output-size, and (on Unix)
//! address-space ceilings. On Unix the child also leads its own process group
//! so a timeout reaps forked grandchildren. It is a pragmatic stepping stone
//! toward a fully sandboxed runner: it does not isolate the filesystem or
//! network.

use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::{CodeExecutor, ExecutionRequest, ExecutionResult, ExecutionStatus};

/// Executes Python programs on the local host using a system interpreter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalPythonExecutor {
    python_bin: String,
}

impl Default for LocalPythonExecutor {
    fn default() -> Self {
        Self::new("python3")
    }
}

impl LocalPythonExecutor {
    /// Creates an executor that invokes the given Python binary.
    pub fn new(python_bin: impl Into<String>) -> Self {
        Self {
            python_bin: python_bin.into(),
        }
    }

    /// Builds the interpreter command for `request`.
    ///
    /// On Unix the child leads its own process group so a timeout can reap
    /// forked grandchildren, and a configured memory ceiling is enforced by a
    /// small bootstrap that sets `RLIMIT_AS` before running the submission.
    fn build_command(&self, request: &ExecutionRequest) -> Command {
        let mut command = Command::new(&self.python_bin);
        command.arg("-I");

        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;

            command.process_group(0);

            if let Some(limit) = request.limits.max_memory_bytes {
                command
                    .arg("-c")
                    .arg(MEMORY_CAPPED_BOOTSTRAP)
                    .arg(limit.to_string())
                    .arg(&request.source);
                return command;
            }
        }

        command.arg("-c").arg(&request.source);
        command
    }
}

/// Bootstrap that applies an address-space cap before running the submission.
///
/// Invoked as `python3 -I -c <BOOTSTRAP> <limit-bytes> <source>`. It sets
/// `RLIMIT_AS` so runaway allocations fail with `MemoryError` instead of
/// exhausting host memory, then executes the submission as `__main__`.
#[cfg(unix)]
const MEMORY_CAPPED_BOOTSTRAP: &str = "\
import resource, sys
limit = int(sys.argv[1])
resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
source = sys.argv[2]
sys.argv = ['-c']
exec(compile(source, '<submission>', 'exec'), {'__name__': '__main__', '__builtins__': __builtins__})
";

impl CodeExecutor for LocalPythonExecutor {
    fn execute(&self, request: &ExecutionRequest) -> ExecutionResult {
        let started = Instant::now();

        if let Err(message) = request.validate() {
            return rejected(request, message, started);
        }

        if request.language != "python" {
            let message = format!("unsupported language: {}", request.language);
            return rejected(request, &message, started);
        }

        let mut command = self.build_command(request);
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                return ExecutionResult {
                    job_id: request.job_id.clone(),
                    status: ExecutionStatus::RuntimeError,
                    stdout: String::new(),
                    stderr: format!("failed to spawn {}: {error}", self.python_bin),
                    exit_code: None,
                    duration_ms: started.elapsed().as_millis() as u64,
                };
            }
        };

        let limit = request.limits.max_output_bytes;

        let stdout_handle = child
            .stdout
            .take()
            .map(|stdout| std::thread::spawn(move || read_capped(stdout, limit)));
        let stderr_handle = child
            .stderr
            .take()
            .map(|stderr| std::thread::spawn(move || read_capped(stderr, limit)));

        let stdin_handle = child.stdin.take().and_then(|mut stdin| {
            if request.stdin.is_empty() {
                return None;
            }
            let data = request.stdin.clone();
            Some(std::thread::spawn(move || {
                let _ = stdin.write_all(data.as_bytes());
                let _ = stdin.flush();
            }))
        });

        let timeout = Duration::from_millis(request.limits.timeout_ms);
        let mut timed_out = false;
        let exit_status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) => {
                    if started.elapsed() >= timeout {
                        terminate(&mut child);
                        timed_out = true;
                        break None;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(_) => {
                    terminate(&mut child);
                    break None;
                }
            }
        };

        let stdout_bytes = stdout_handle
            .and_then(|handle| handle.join().ok())
            .unwrap_or_default();
        let stderr_bytes = stderr_handle
            .and_then(|handle| handle.join().ok())
            .unwrap_or_default();
        if let Some(handle) = stdin_handle {
            let _ = handle.join();
        }

        let duration_ms = started.elapsed().as_millis() as u64;
        let stdout = String::from_utf8_lossy(&stdout_bytes).into_owned();
        let stderr = String::from_utf8_lossy(&stderr_bytes).into_owned();

        if timed_out {
            return ExecutionResult {
                job_id: request.job_id.clone(),
                status: ExecutionStatus::TimedOut,
                stdout,
                stderr,
                exit_code: None,
                duration_ms,
            };
        }

        let exit_code = exit_status.and_then(|status| status.code());
        let status = match exit_code {
            Some(0) => ExecutionStatus::Ok,
            _ => ExecutionStatus::RuntimeError,
        };

        ExecutionResult {
            job_id: request.job_id.clone(),
            status,
            stdout,
            stderr,
            exit_code,
            duration_ms,
        }
    }
}

/// Builds an [`ExecutionResult`] for a request rejected before execution.
fn rejected(request: &ExecutionRequest, message: &str, started: Instant) -> ExecutionResult {
    ExecutionResult {
        job_id: request.job_id.clone(),
        status: ExecutionStatus::Rejected,
        stdout: String::new(),
        stderr: message.to_string(),
        exit_code: None,
        duration_ms: started.elapsed().as_millis() as u64,
    }
}

/// Kills the child process and, on Unix, its entire process group.
///
/// The child is spawned as a process-group leader, so signalling the negative
/// pid reaps any grandchildren it forked before the direct child is killed.
fn terminate(child: &mut std::process::Child) {
    #[cfg(unix)]
    {
        let pid = child.id();
        let _ = Command::new("kill")
            .arg("-9")
            .arg("--")
            .arg(format!("-{pid}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Reads from `reader` until EOF, retaining at most `limit` bytes.
///
/// The stream is always drained to EOF so the child process never blocks on a
/// full OS pipe buffer, even when the retained output is truncated.
fn read_capped(mut reader: impl Read, limit: usize) -> Vec<u8> {
    let mut collected = Vec::new();
    let mut buffer = [0u8; 4096];

    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => {
                if collected.len() < limit {
                    let remaining = limit - collected.len();
                    let take = remaining.min(read);
                    collected.extend_from_slice(&buffer[..take]);
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }

    collected
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ExecutionLimits;

    fn request(source: &str, stdin: &str, limits: ExecutionLimits) -> ExecutionRequest {
        ExecutionRequest {
            job_id: "job-1".to_string(),
            language: "python".to_string(),
            source: source.to_string(),
            stdin: stdin.to_string(),
            limits,
        }
    }

    #[test]
    fn runs_script_and_captures_stdout() {
        let executor = LocalPythonExecutor::default();
        let result = executor.execute(&request("print('hello')", "", ExecutionLimits::default()));

        assert_eq!(result.status, ExecutionStatus::Ok);
        assert_eq!(result.exit_code, Some(0));
        assert_eq!(result.stdout, "hello\n");
    }

    #[test]
    fn forwards_stdin_to_program() {
        let executor = LocalPythonExecutor::default();
        let source = "import sys\nsys.stdout.write(sys.stdin.read())";
        let result = executor.execute(&request(source, "ping\n", ExecutionLimits::default()));

        assert_eq!(result.status, ExecutionStatus::Ok);
        assert_eq!(result.stdout, "ping\n");
    }

    #[test]
    fn runtime_error_reports_non_zero_exit() {
        let executor = LocalPythonExecutor::default();
        let result = executor.execute(&request(
            "raise ValueError('boom')",
            "",
            ExecutionLimits::default(),
        ));

        assert_eq!(result.status, ExecutionStatus::RuntimeError);
        assert_ne!(result.exit_code, Some(0));
        assert!(result.stderr.contains("ValueError"));
    }

    #[test]
    fn timeout_kills_long_running_program() {
        let executor = LocalPythonExecutor::default();
        let limits = ExecutionLimits {
            timeout_ms: 150,
            ..ExecutionLimits::default()
        };
        let result = executor.execute(&request("while True:\n    pass", "", limits));

        assert_eq!(result.status, ExecutionStatus::TimedOut);
        assert_eq!(result.exit_code, None);
    }

    #[cfg(unix)]
    #[test]
    fn timeout_kills_forked_grandchildren() {
        let executor = LocalPythonExecutor::default();
        let marker = std::env::temp_dir().join(format!(
            "nexforge-timeout-{}-{}.marker",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or_default()
        ));
        let _ = std::fs::remove_file(&marker);

        let source = "import subprocess, sys, time\n\
                      marker = sys.stdin.readline().strip()\n\
                      subprocess.Popen([sys.executable, '-c', 'import sys, time; time.sleep(0.4); open(sys.argv[1], \"w\").close()', marker])\n\
                      while True:\n    time.sleep(0.05)\n";
        let limits = ExecutionLimits {
            timeout_ms: 200,
            ..ExecutionLimits::default()
        };

        let result = executor.execute(&request(source, &format!("{}\n", marker.display()), limits));

        assert_eq!(result.status, ExecutionStatus::TimedOut);
        assert_eq!(result.exit_code, None);

        // A surviving grandchild would write its marker after ~0.4s; give it
        // time, then confirm the process-group kill reaped it.
        std::thread::sleep(std::time::Duration::from_millis(700));
        assert!(
            !marker.exists(),
            "grandchild survived the process-group kill: {}",
            marker.display()
        );
        let _ = std::fs::remove_file(&marker);
    }

    #[cfg(unix)]
    #[test]
    fn memory_bomb_fails_fast_with_memory_error() {
        let executor = LocalPythonExecutor::default();
        let limits = ExecutionLimits {
            timeout_ms: 5_000,
            ..ExecutionLimits::default()
        };

        let result = executor.execute(&request(
            "x = bytearray(512 * 1024 * 1024)\nprint(len(x))",
            "",
            limits,
        ));

        assert_ne!(result.status, ExecutionStatus::TimedOut);
        assert_ne!(result.exit_code, Some(0));
        assert!(
            result.stderr.contains("MemoryError"),
            "expected MemoryError, got stderr: {}",
            result.stderr
        );
    }

    #[test]
    fn output_is_truncated_to_limit() {
        let executor = LocalPythonExecutor::default();
        let limits = ExecutionLimits {
            max_output_bytes: 128,
            ..ExecutionLimits::default()
        };
        let result = executor.execute(&request("print('A' * 5000)", "", limits));

        assert_eq!(result.status, ExecutionStatus::Ok);
        assert_eq!(result.stdout.len(), 128);
    }
}
