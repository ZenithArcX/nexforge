//! Shared execution contracts for NexForge's sandboxed code engine.
//!
//! These types define the boundary between callers (Practice Lab, Engineering
//! Arena, MNC OA) and the executor. Nothing here runs untrusted code on the
//! host: [`StubExecutor`] is a contract-only placeholder until real sandbox
//! boundaries exist.

pub mod python;

pub use python::LocalPythonExecutor;

/// Resource ceilings applied to a single execution.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExecutionLimits {
    /// Wall-clock timeout in milliseconds.
    pub timeout_ms: u64,
    /// Maximum resident memory in mebibytes (MB).
    pub max_memory_mb: u64,
    /// Maximum captured stdout/stderr bytes.
    pub max_output_bytes: usize,
    /// Maximum address-space bytes for the child process, when enforced.
    ///
    /// `None` disables the cap. On Unix this is applied via `RLIMIT_AS`; other
    /// platforms currently ignore it.
    pub max_memory_bytes: Option<u64>,
}

impl Default for ExecutionLimits {
    fn default() -> Self {
        Self {
            timeout_ms: 2_000,
            max_memory_mb: 128,
            max_output_bytes: 65_536,
            max_memory_bytes: Some(256 * 1024 * 1024),
        }
    }
}

/// A request to execute a single program.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecutionRequest {
    /// Caller-assigned job identifier, echoed back in the result.
    pub job_id: String,
    /// Language selector, e.g. `"python"`.
    pub language: String,
    /// Program source text.
    pub source: String,
    /// Data streamed to the program's stdin.
    pub stdin: String,
    /// Resource ceilings for this job.
    pub limits: ExecutionLimits,
}

impl ExecutionRequest {
    /// Checks that the request is well-formed and within safe limits.
    ///
    /// Rejects empty/whitespace-only source, empty language, and zero-valued
    /// timeouts or memory limits. Returns a human-readable reason on failure.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.language.trim().is_empty() {
            return Err("language must not be empty");
        }
        if self.source.trim().is_empty() {
            return Err("source must not be empty");
        }
        if self.limits.timeout_ms == 0 {
            return Err("timeout_ms must be greater than zero");
        }
        if self.limits.max_memory_mb == 0 {
            return Err("max_memory_mb must be greater than zero");
        }
        Ok(())
    }
}

/// Terminal state of an execution.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExecutionStatus {
    /// The program ran to completion successfully.
    Ok,
    /// The program exited non-zero for a runtime-level reason.
    RuntimeError,
    /// The wall-clock timeout was exceeded.
    TimedOut,
    /// The memory ceiling was exceeded.
    MemoryLimitExceeded,
    /// The request failed validation before execution.
    Rejected,
}

/// Outcome of an execution attempt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExecutionResult {
    /// Job identifier, copied from the originating request.
    pub job_id: String,
    /// Terminal state of the attempt.
    pub status: ExecutionStatus,
    /// Captured standard output (bounded by limits).
    pub stdout: String,
    /// Captured standard error (bounded by limits).
    pub stderr: String,
    /// Process exit code, when one was produced.
    pub exit_code: Option<i32>,
    /// Elapsed wall-clock time in milliseconds.
    pub duration_ms: u64,
}

/// Executes a validated [`ExecutionRequest`] and reports its outcome.
pub trait CodeExecutor {
    /// Runs the request, returning a result even for rejected requests.
    fn execute(&self, request: &ExecutionRequest) -> ExecutionResult;
}

/// Contract-testing executor that performs validation but runs no code.
#[derive(Debug, Clone, Copy, Default)]
pub struct StubExecutor;

impl CodeExecutor for StubExecutor {
    fn execute(&self, request: &ExecutionRequest) -> ExecutionResult {
        match request.validate() {
            Ok(()) => ExecutionResult {
                job_id: request.job_id.clone(),
                status: ExecutionStatus::Ok,
                stdout: String::new(),
                stderr: String::new(),
                exit_code: Some(0),
                duration_ms: 0,
            },
            Err(message) => ExecutionResult {
                job_id: request.job_id.clone(),
                status: ExecutionStatus::Rejected,
                stdout: String::new(),
                stderr: message.to_string(),
                exit_code: None,
                duration_ms: 0,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_request() -> ExecutionRequest {
        ExecutionRequest {
            job_id: "job-1".to_string(),
            language: "python".to_string(),
            source: "print('hi')".to_string(),
            stdin: String::new(),
            limits: ExecutionLimits::default(),
        }
    }

    #[test]
    fn default_limits_are_sane() {
        let limits = ExecutionLimits::default();

        assert_eq!(limits.timeout_ms, 2_000);
        assert_eq!(limits.max_memory_mb, 128);
        assert_eq!(limits.max_output_bytes, 65_536);
        assert_eq!(limits.max_memory_bytes, Some(256 * 1024 * 1024));
    }

    #[test]
    fn valid_request_passes_through_stub_executor() {
        let request = sample_request();
        assert!(request.validate().is_ok());

        let result = StubExecutor.execute(&request);

        assert_eq!(result.job_id, "job-1");
        assert_eq!(result.status, ExecutionStatus::Ok);
        assert_eq!(result.exit_code, Some(0));
        assert!(result.stdout.is_empty());
        assert!(result.stderr.is_empty());
    }

    #[test]
    fn empty_source_is_rejected() {
        let mut request = sample_request();
        request.source = "   \n\t".to_string();

        assert_eq!(request.validate(), Err("source must not be empty"));

        let result = StubExecutor.execute(&request);

        assert_eq!(result.status, ExecutionStatus::Rejected);
        assert_eq!(result.exit_code, None);
        assert!(!result.stderr.is_empty());
    }

    #[test]
    fn zero_timeout_is_rejected() {
        let mut request = sample_request();
        request.limits.timeout_ms = 0;

        assert_eq!(
            request.validate(),
            Err("timeout_ms must be greater than zero")
        );

        let result = StubExecutor.execute(&request);

        assert_eq!(result.status, ExecutionStatus::Rejected);
        assert_eq!(result.stderr, "timeout_ms must be greater than zero");
    }
}
