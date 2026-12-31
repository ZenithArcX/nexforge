mod catalog;

use std::time::{SystemTime, UNIX_EPOCH};

use nf_config::AppPaths;
use nf_engine::{SubmissionInput, SubmissionOutcome, submit_solution};
use nf_evaluation::TestCase;
use nf_events::InMemoryEventSink;
use nf_execution::{
    CodeExecutor, ExecutionLimits, ExecutionRequest, ExecutionStatus, LocalPythonExecutor,
};
use nf_storage::{ProgressStore, SqliteProgressStore};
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
    /// Whether the case is hidden from the learner.
    pub hidden: bool,
    /// Data fed to the program's stdin (masked for hidden cases).
    pub stdin: Option<String>,
    /// Expected program stdout (masked for hidden cases).
    pub expected_stdout: Option<String>,
    /// Stdout actually produced by the program (empty for hidden cases).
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
                    hidden: result.hidden,
                    stdin: if result.hidden {
                        None
                    } else {
                        Some(result.stdin.clone())
                    },
                    expected_stdout: if result.hidden {
                        None
                    } else {
                        Some(result.expected_stdout.clone())
                    },
                    actual_stdout: if result.hidden {
                        String::new()
                    } else {
                        result.actual_stdout.clone()
                    },
                    stderr: result.stderr.clone(),
                    exit_code: result.exit_code,
                    duration_ms: result.duration_ms,
                })
                .collect(),
        }
    }
}

/// Serialized catalog entry shown in the problem sidebar.
#[derive(Debug, Clone, Serialize)]
pub struct ProblemSummaryDto {
    /// Stable problem identifier.
    pub id: String,
    /// Human-readable title.
    pub title: String,
    /// Description of the required behavior.
    pub prompt: String,
    /// Seed source for a fresh attempt.
    pub starter_code: String,
    /// Coarse subject grouping, e.g. `"warmup"` or `"strings"`.
    pub topic: String,
    /// Relative difficulty label, e.g. `"easy"` or `"medium"`.
    pub difficulty: String,
    /// Optional one-line nudge; empty when the problem has no hint.
    pub hint: String,
    /// Number of test cases the problem is graded against.
    pub test_count: usize,
    /// Total attempts recorded for the problem.
    pub attempts: u32,
    /// Highest score recorded for the problem so far.
    pub best_score_percent: u8,
    /// Whether the problem has been completed at least once.
    pub completed: bool,
}

/// Serialized summary of a single past submission.
#[derive(Debug, Clone, Serialize)]
pub struct SubmissionSummaryDto {
    /// Caller-assigned submission identifier (also encodes its timestamp).
    pub id: String,
    /// Identifier of the problem this submission answers.
    pub problem_id: String,
    /// Language selector, e.g. `"python"`.
    pub language: String,
    /// Whether every test case passed.
    pub passed: bool,
    /// Score from `0` to `100`.
    pub score_percent: u8,
}

/// Serialized environment diagnostics returned by `get_diagnostics`.
#[derive(Debug, Clone, Serialize)]
pub struct DiagnosticsDto {
    /// Interpreter used for submissions (absolute path when resolvable).
    pub python_binary: String,
    /// Version string reported by `python3 --version`, or an error message.
    pub python_version: String,
    /// Whether the interpreter probe succeeded.
    pub python_healthy: bool,
    /// Total number of problems loaded from built-in and external sources.
    pub catalog_count: usize,
    /// Directory scanned for external problem JSON files.
    pub external_problems_dir: String,
    /// Whether the external problems directory exists.
    pub external_problems_dir_exists: bool,
    /// Path to the SQLite progress database.
    pub storage_path: String,
    /// Whether the SQLite database file exists.
    pub storage_exists: bool,
    /// Size of the SQLite database file in bytes (`0` when absent).
    pub storage_size_bytes: u64,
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
        .invoke_handler(tauri::generate_handler![
            run_python_submission,
            list_problems,
            run_catalog_submission,
            run_custom_stdin,
            list_submissions,
            get_diagnostics,
            ask_ai_mentor,
            list_external_academy_chapters
        ])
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
    let store = open_store()?;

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

/// Returns the built-in catalog with persisted progress badges attached.
#[tauri::command]
fn list_problems() -> Result<Vec<ProblemSummaryDto>, String> {
    let paths = AppPaths::detect()?;
    let store = open_store()?;

    Ok(catalog::all_problems(&paths.data_dir)
        .into_iter()
        .map(|problem| {
            let progress = store.get_progress(&problem.id);
            ProblemSummaryDto {
                test_count: problem.test_cases.len(),
                attempts: progress.as_ref().map_or(0, |entry| entry.attempts),
                best_score_percent: progress
                    .as_ref()
                    .map_or(0, |entry| entry.best_score_percent),
                completed: progress.is_some_and(|entry| entry.completed),
                id: problem.id,
                title: problem.title,
                prompt: problem.prompt,
                starter_code: problem.starter_code,
                topic: problem.topic,
                difficulty: problem.difficulty,
                hint: problem.hint,
            }
        })
        .collect())
}

/// Runs every test case of a catalog problem and persists the outcome.
#[tauri::command]
fn run_catalog_submission(
    problem_id: String,
    source: String,
) -> Result<SubmissionResponse, String> {
    let paths = AppPaths::detect()?;
    let problem = catalog::find_problem_in(&paths.data_dir, &problem_id)
        .ok_or_else(|| format!("unknown problem id: {problem_id}"))?;
    let store = open_store()?;

    let input = SubmissionInput {
        submission_id: new_submission_id(),
        language: "python".to_string(),
        problem_id: problem.id,
        source,
        limits: ExecutionLimits::default(),
        test_cases: problem.test_cases,
    };

    let outcome = submit_solution(
        &input,
        &LocalPythonExecutor::default(),
        &InMemoryEventSink::default(),
        &store,
    );

    Ok(SubmissionResponse::from(&outcome))
}

/// Runs arbitrary Python source against caller-supplied stdin.
///
/// This is a scratchpad path: it executes directly through
/// [`LocalPythonExecutor`] with default [`ExecutionLimits`] and deliberately
/// does not record submissions, attempts, or progress.
#[tauri::command]
fn run_custom_stdin(source: String, stdin: String) -> Result<TestCaseResultDto, String> {
    let request = ExecutionRequest {
        job_id: new_submission_id(),
        language: "python".to_string(),
        source,
        stdin: stdin.clone(),
        limits: ExecutionLimits::default(),
    };

    let result = LocalPythonExecutor::default().execute(&request);
    let passed = result.status == ExecutionStatus::Ok;

    Ok(TestCaseResultDto {
        test_id: "custom".to_string(),
        passed,
        status: if passed {
            "ok".to_string()
        } else {
            "error".to_string()
        },
        hidden: false,
        stdin: Some(stdin),
        expected_stdout: None,
        actual_stdout: result.stdout,
        stderr: result.stderr,
        exit_code: result.exit_code,
        duration_ms: result.duration_ms,
    })
}

/// Returns recent submissions for a problem, newest first.
///
/// `limit` defaults to 20 attempts when omitted. Only metadata already stored
/// in the submission record is returned; the full source is not included.
#[tauri::command]
fn list_submissions(
    problem_id: String,
    limit: Option<usize>,
) -> Result<Vec<SubmissionSummaryDto>, String> {
    let store = open_store()?;
    let limit = limit.unwrap_or(20);
    let records = store
        .list_submissions_for_problem(&problem_id, limit)
        .map_err(|error| error.to_string())?;

    Ok(records
        .into_iter()
        .map(|record| SubmissionSummaryDto {
            id: record.id,
            problem_id: record.problem_id,
            language: record.language,
            passed: record.passed,
            score_percent: record.score_percent,
        })
        .collect())
}

/// Lists external Academy chapter packs as raw JSON strings.
///
/// Reads `$HOME/.local/share/nexforge/academy/*.json` in filename order and
/// returns each file's text verbatim; the UI owns the schema and skips bad
/// files. A missing directory yields an empty list rather than an error, and
/// files that are not valid UTF-8 are reported on stderr and skipped.
#[tauri::command]
fn list_external_academy_chapters() -> Result<Vec<String>, String> {
    let Some(home) = std::env::var_os("HOME") else {
        return Err("HOME environment variable is not set".to_string());
    };
    let academy_dir = std::path::Path::new(&home)
        .join(".local")
        .join("share")
        .join("nexforge")
        .join("academy");

    let entries = match std::fs::read_dir(&academy_dir) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() == std::io::ErrorKind::NotFound {
                return Ok(Vec::new());
            }
            return Err(format!(
                "failed to read academy directory {}: {error}",
                academy_dir.display()
            ));
        }
    };

    let mut files: Vec<std::path::PathBuf> = entries
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.is_file()
                && path
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        })
        .collect();
    files.sort();

    let mut chapters = Vec::with_capacity(files.len());
    for file in files {
        match std::fs::read_to_string(&file) {
            Ok(text) => chapters.push(text),
            Err(error) => eprintln!("warning: skipping academy file {}: {error}", file.display()),
        }
    }

    Ok(chapters)
}

/// Asks the configured AI provider for a single mentor reply.
///
/// The request is relayed through `python3 -I` using only the standard library
/// (`urllib.request` + `json`), so the desktop app needs no extra crates. The
/// payload travels over stdin, which keeps prompts and API keys out of the
/// process argument list (`ps` only ever sees the fixed bridge script).
///
/// The subprocess runs on Tauri's blocking thread pool, so a slow model never
/// freezes the webview.
#[tauri::command]
async fn ask_ai_mentor(
    provider: String,
    endpoint: String,
    model: String,
    api_key: String,
    system_prompt: String,
    user_prompt: String,
) -> Result<String, String> {
    let payload = serde_json::json!({
        "provider": provider,
        "endpoint": endpoint,
        "model": model,
        "api_key": api_key,
        "system_prompt": system_prompt,
        "user_prompt": user_prompt,
    })
    .to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let mut child = std::process::Command::new("python3")
            .arg("-I")
            .arg("-c")
            .arg(AI_MENTOR_BRIDGE)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|error| {
                format!("failed to start the AI bridge (python3 is required): {error}")
            })?;

        if let Some(mut stdin) = child.stdin.take() {
            use std::io::Write;
            stdin
                .write_all(payload.as_bytes())
                .map_err(|error| format!("failed to send the request to the AI bridge: {error}"))?;
        }

        let stdout_handle = child.stdout.take().map(|mut stdout| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut buffer = String::new();
                let _ = stdout.read_to_string(&mut buffer);
                buffer
            })
        });
        let stderr_handle = child.stderr.take().map(|mut stderr| {
            std::thread::spawn(move || {
                use std::io::Read;
                let mut buffer = String::new();
                let _ = stderr.read_to_string(&mut buffer);
                buffer
            })
        });

        // The bridge caps its own request at 30s; this outer guard covers a hung
        // interpreter or a DNS lookup that never returns.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(40);
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if std::time::Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err("the AI request timed out after 40 seconds".to_string());
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(error) => return Err(format!("failed to wait for the AI bridge: {error}")),
            }
        };

        let stdout = stdout_handle
            .and_then(|handle| handle.join().ok())
            .unwrap_or_default();
        let stderr = stderr_handle
            .and_then(|handle| handle.join().ok())
            .unwrap_or_default();

        if !status.success() {
            let message = stderr.trim();
            return Err(if message.is_empty() {
                "the AI provider returned an error with no detail".to_string()
            } else {
                message.to_string()
            });
        }

        let reply = stdout.trim();
        if reply.is_empty() {
            return Err("the AI provider returned an empty reply".to_string());
        }
        Ok(reply.to_string())
    })
    .await
    .map_err(|error| format!("task join error: {error}"))?
}

/// Stdlib-only bridge that performs the actual HTTP call.
///
/// Reads the JSON payload from stdin and writes the assistant reply to stdout,
/// or a human-readable explanation to stderr with a non-zero exit code.
const AI_MENTOR_BRIDGE: &str = r#"
import json, sys, urllib.error, urllib.request

payload = json.load(sys.stdin)
provider = payload.get("provider") or "ollama"
endpoint = (payload.get("endpoint") or "").rstrip("/")
model = payload.get("model") or ""
api_key = payload.get("api_key") or ""
system_prompt = payload.get("system_prompt") or ""
user_prompt = payload.get("user_prompt") or ""

if not endpoint or not model:
    sys.stderr.write("AI provider is not configured: set an endpoint and model in Settings.")
    sys.exit(1)

messages = [
    {"role": "system", "content": system_prompt},
    {"role": "user", "content": user_prompt},
]

if provider == "ollama":
    url = endpoint + "/api/chat"
    body = {"model": model, "stream": False, "keep_alive": "10m", "messages": messages}
    headers = {"Content-Type": "application/json"}
else:
    url = endpoint + "/chat/completions"
    body = {"model": model, "messages": messages}
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = "Bearer " + api_key

request = urllib.request.Request(
    url,
    data=json.dumps(body).encode("utf-8"),
    headers=headers,
    method="POST",
)

try:
    with urllib.request.urlopen(request, timeout=120) as response:
        data = json.loads(response.read().decode("utf-8"))
except urllib.error.HTTPError as error:
    detail = error.read().decode("utf-8", "replace")[:1500]
    sys.stderr.write(f"{provider} returned HTTP {error.code} from {url}: {detail}")
    sys.exit(1)
except TimeoutError:
    sys.stderr.write(f"{provider} timed out after 120s at {url}")
    sys.exit(1)
except urllib.error.URLError as error:
    sys.stderr.write(f"could not reach {url}: {error.reason}. Is the server running?")
    sys.exit(1)
except ValueError as error:
    sys.stderr.write(f"{provider} returned a non-JSON response: {error}")
    sys.exit(1)

if provider == "ollama":
    content = (data.get("message") or {}).get("content")
else:
    choices = data.get("choices") or []
    first = choices[0] if choices else {}
    content = (first.get("message") or {}).get("content")

if not content:
    sys.stderr.write(f"{provider} returned no message content from {url}. Check the model name: {model}")
    sys.exit(1)

sys.stdout.write(content)
"#;

/// Reports local environment health for the diagnostics screen.
#[tauri::command]
fn get_diagnostics() -> Result<DiagnosticsDto, String> {
    let paths = AppPaths::detect()?;
    let python_binary = resolve_python_binary();
    let (python_version, python_healthy) = probe_python(&python_binary);
    let external_problems_dir = paths.data_dir.join("problems");
    let storage_path = paths.data_dir.join("nexforge.db");
    let storage_metadata = std::fs::metadata(&storage_path).ok();

    Ok(DiagnosticsDto {
        python_binary,
        python_version,
        python_healthy,
        catalog_count: catalog::all_problems(&paths.data_dir).len(),
        external_problems_dir: external_problems_dir.display().to_string(),
        external_problems_dir_exists: external_problems_dir.is_dir(),
        storage_path: storage_path.display().to_string(),
        storage_exists: storage_metadata.is_some(),
        storage_size_bytes: storage_metadata.map_or(0, |metadata| metadata.len()),
    })
}

/// Resolves the `python3` interpreter, preferring an absolute `PATH` entry.
fn resolve_python_binary() -> String {
    const NAME: &str = "python3";
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join(NAME);
            if is_executable_file(&candidate) {
                return candidate.display().to_string();
            }
        }
    }
    NAME.to_string()
}

/// Returns true when `path` is a regular file that can be executed.
fn is_executable_file(path: &std::path::Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Runs `python3 --version`, returning the reported version and health flag.
fn probe_python(binary: &str) -> (String, bool) {
    match std::process::Command::new(binary).arg("--version").output() {
        Ok(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let version = if stdout.is_empty() { stderr } else { stdout };
            let healthy = output.status.success() && !version.is_empty();
            (version, healthy)
        }
        Err(error) => (format!("unavailable: {error}"), false),
    }
}

/// Opens the SQLite progress store, creating the data directory if needed.
fn open_store() -> Result<SqliteProgressStore, String> {
    let paths = AppPaths::detect()?;
    std::fs::create_dir_all(&paths.data_dir).map_err(|error| {
        format!(
            "failed to create data directory {}: {error}",
            paths.data_dir.display()
        )
    })?;

    let db_path = paths.data_dir.join("nexforge.db");
    SqliteProgressStore::open(&db_path).map_err(|error| {
        format!(
            "failed to open progress store at {}: {error}",
            db_path.display()
        )
    })
}

/// Builds a submission id from the current Unix epoch milliseconds.
fn new_submission_id() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    format!("sub-{millis}")
}
