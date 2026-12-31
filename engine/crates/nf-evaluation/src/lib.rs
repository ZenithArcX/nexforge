//! Test-case evaluation and scoring contracts for NexForge.
//!
//! This crate is intentionally pure and std-only: it compares program output
//! against expected output and aggregates per-test results into a summary. It
//! never executes untrusted code itself; that remains the executor's concern.

/// A single evaluation case: input, expected output, and visibility.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestCase {
    /// Stable identifier for the case.
    pub id: String,
    /// Data fed to the program's stdin.
    pub stdin: String,
    /// Expected program stdout.
    pub expected_stdout: String,
    /// Whether the case is hidden from the learner.
    pub hidden: bool,
}

/// The outcome of running a single [`TestCase`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TestCaseResult {
    /// Identifier of the [`TestCase`] this result belongs to.
    pub test_id: String,
    /// Whether the output matched the expected output.
    pub passed: bool,
    /// Human-readable status, e.g. `"passed"` or `"wrong_output"`.
    pub status: String,
    /// Stdout actually produced by the program.
    pub actual_stdout: String,
    /// Data fed to the program's stdin.
    pub stdin: String,
    /// Expected program stdout.
    pub expected_stdout: String,
    /// Whether the case is hidden from the learner.
    pub hidden: bool,
    /// Stderr actually produced by the program.
    pub stderr: String,
    /// Process exit code, if the program terminated normally.
    pub exit_code: Option<i32>,
    /// Wall-clock execution time in milliseconds.
    pub duration_ms: u64,
}

/// Aggregate scoring across a set of [`TestCaseResult`]s.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EvaluationSummary {
    /// Number of cases that passed.
    pub passed_count: usize,
    /// Total number of cases evaluated.
    pub total_count: usize,
    /// Integer percentage of passing cases (`0` when there are none).
    pub score_percent: u8,
}

/// Normalizes output for comparison: `\r\n` becomes `\n`, trailing whitespace
/// is trimmed from every line, and trailing blank lines are dropped.
fn normalize_output(text: &str) -> String {
    let unified = text.replace("\r\n", "\n");
    let mut lines: Vec<&str> = unified.split('\n').map(str::trim_end).collect();
    while lines.last().is_some_and(|line| line.is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

/// Compares expected and actual output, tolerating line-ending and trailing
/// whitespace differences.
pub fn evaluate_output(expected: &str, actual: &str) -> bool {
    normalize_output(expected) == normalize_output(actual)
}

/// Aggregates results into an [`EvaluationSummary`].
///
/// An empty slice yields a zeroed summary without dividing by zero.
pub fn summarize_results(results: &[TestCaseResult]) -> EvaluationSummary {
    let total_count = results.len();
    let passed_count = results.iter().filter(|result| result.passed).count();
    let score_percent = if total_count == 0 {
        0
    } else {
        ((passed_count * 100) / total_count) as u8
    };
    EvaluationSummary {
        passed_count,
        total_count,
        score_percent,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_result(test_id: &str, passed: bool) -> TestCaseResult {
        TestCaseResult {
            test_id: test_id.to_string(),
            passed,
            status: if passed { "passed" } else { "wrong_output" }.to_string(),
            actual_stdout: String::new(),
            stdin: String::new(),
            expected_stdout: String::new(),
            hidden: false,
            stderr: String::new(),
            exit_code: Some(0),
            duration_ms: 0,
        }
    }

    #[test]
    fn evaluate_output_accepts_exact_match() {
        assert!(evaluate_output("hello\nworld\n", "hello\nworld\n"));
    }

    #[test]
    fn evaluate_output_tolerates_crlf_and_trailing_whitespace() {
        assert!(evaluate_output(
            "hello\nworld\n",
            "hello  \r\nworld\t\r\n\r\n",
        ));
    }

    #[test]
    fn evaluate_output_rejects_mismatch() {
        assert!(!evaluate_output("hello\n", "goodbye\n"));
        assert!(!evaluate_output("hello\n", "hello\nworld\n"));
    }

    #[test]
    fn summarize_results_handles_empty_slice() {
        let summary = summarize_results(&[]);
        assert_eq!(
            summary,
            EvaluationSummary {
                passed_count: 0,
                total_count: 0,
                score_percent: 0,
            }
        );
    }

    #[test]
    fn summarize_results_mixes_pass_and_fail() {
        let results = [
            sample_result("t1", true),
            sample_result("t2", false),
            sample_result("t3", true),
        ];
        assert_eq!(
            summarize_results(&results),
            EvaluationSummary {
                passed_count: 2,
                total_count: 3,
                score_percent: 66,
            }
        );
    }
}
