use std::time::{SystemTime, UNIX_EPOCH};

use nf_config::AppPaths;
use nf_engine::{SubmissionInput, SubmissionOutcome, submit_solution};
use nf_evaluation::TestCase;
use nf_events::InMemoryEventSink;
use nf_execution::{ExecutionLimits, LocalPythonExecutor};
use nf_storage::SqliteProgressStore;
use serde::Serialize;

/// Serialized per-test-case outcome returned to the UI.
#[derive(Debug, Clone, Serialize)]
pub struct TestCaseResultDto {
    /// Identifier of the executed test case.
    pub test_id: String,
    /// Whether the case passed.
    pub passed: bool,
    /// Human-readable status, e.g. `"passed"` or `"wrong_output"`.
    pub status: String,
    /// Stdout actually produced by the program.
    pub actual_stdout: String,
    /// Stderr actually produced by the program.
    pub stderr: String,
    /// Process exit code, if the program terminated normally.
    pub exit_code: Option<i32>,
    /// Wall-clock execution time in milliseconds.
    pub duration_ms: u64,
}

/// Serialized submission outcome returned to the UI.
#[derive(Debug, Clone, Serialize)]
pub struct SubmissionResponse {
    /// Whether every test case passed.
    pub passed: bool,
    /// Aggregate score from `0` to `100`.
    pub score_percent: u8,
    /// Number of test cases that passed.
    pub passed_count: usize,
    /// Total number of test cases evaluated.
    pub total_count: usize,
    /// Total attempts recorded for the problem, including this one.
    pub attempts: u32,
    /// Highest score recorded for the problem so far.
    pub best_score_percent: u8,
    /// Whether the problem has been completed at least once.
    pub completed: bool,
    /// Per-test-case outcomes, in execution order.
    pub results: Vec<TestCaseResultDto>,
}

impl From<&SubmissionOutcome> for SubmissionResponse {
    fn from(outcome: &SubmissionOutcome) -> Self {
        Self {
            passed: outcome.record.passed,
            score_percent: outcome.summary.score_percent,
            passed_count: outcome.summary.passed_count,
            total_count: outcome.summary.total_count,
            attempts: outcome.progress.attempts,
            best_score_percent: outcome.progress.best_score_percent,
            completed: outcome.progress.completed,
            results: outcome
                .results
                .iter()
                .map(|result| TestCaseResultDto {
                    test_id: result.test_id.clone(),
                    passed: result.passed,
                    status: result.status.clone(),
                    actual_stdout: result.actual_stdout.clone(),
                    stderr: result.stderr.clone(),
                    exit_code: result.exit_code,
                    duration_ms: result.duration_ms,
                })
                .collect(),
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![run_python_submission])
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

/// Runs a Python submission through the NexForge engine and returns its outcome.
///
/// Persists submissions and progress to the SQLite store under
/// [`AppPaths::data_dir`] and executes code via [`LocalPythonExecutor`].
#[tauri::command]
fn run_python_submission(
    problem_id: String,
    source: String,
    stdin: String,
    expected_stdout: String,
) -> Result<SubmissionResponse, String> {
    let paths = AppPaths::detect()?;
    std::fs::create_dir_all(&paths.data_dir).map_err(|error| {
        format!(
            "failed to create data directory {}: {error}",
            paths.data_dir.display()
        )
    })?;

    let db_path = paths.data_dir.join("nexforge.db");
    let store = SqliteProgressStore::open(&db_path).map_err(|error| {
        format!(
            "failed to open progress store at {}: {error}",
            db_path.display()
        )
    })?;

    let input = SubmissionInput {
        submission_id: new_submission_id(),
        problem_id,
        language: "python".to_string(),
        source,
        limits: ExecutionLimits::default(),
        test_cases: vec![TestCase {
            id: "tc-1".to_string(),
            stdin,
            expected_stdout,
            hidden: false,
        }],
    };

    let outcome = submit_solution(
        &input,
        &LocalPythonExecutor::default(),
        &InMemoryEventSink::default(),
        &store,
    );

    Ok(SubmissionResponse::from(&outcome))
}

/// Builds a submission id from the current Unix epoch milliseconds.
fn new_submission_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    format!("sub-{millis}")
}
