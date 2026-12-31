//! Submission pipeline coordinator for NexForge.
//!
//! [`submit_solution`] wires the execution, evaluation, event, and storage
//! contracts together: it runs every [`TestCase`] through a
//! [`CodeExecutor`], grades the output, emits start/finish events, and
//! persists the resulting submission and progress. It never executes
//! untrusted code itself — that remains the executor's responsibility.

use nf_evaluation::{
    EvaluationSummary, TestCase, TestCaseResult, evaluate_output, summarize_results,
};
use nf_events::{AppEvent, EventSink};
use nf_execution::{CodeExecutor, ExecutionLimits, ExecutionRequest, ExecutionStatus};
use nf_storage::{ProgressEntry, ProgressStore, SubmissionRecord};

/// Everything needed to run and record a single submission.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubmissionInput {
    /// Caller-assigned unique submission identifier.
    pub submission_id: String,
    /// Identifier of the problem this submission answers.
    pub problem_id: String,
    /// Language selector, e.g. `"python"`.
    pub language: String,
    /// Program source text as submitted.
    pub source: String,
    /// Resource ceilings applied to each test-case execution.
    pub limits: ExecutionLimits,
    /// Cases to run the program against, in order.
    pub test_cases: Vec<TestCase>,
}

/// Result of a completed submission pipeline run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubmissionOutcome {
    /// Aggregate scoring across all test cases.
    pub summary: EvaluationSummary,
    /// Per-test-case outcomes, in input order.
    pub results: Vec<TestCaseResult>,
    /// The persisted submission record.
    pub record: SubmissionRecord,
    /// The persisted progress entry for the problem.
    pub progress: ProgressEntry,
}

/// Runs a submission end to end and persists its outcome.
///
/// Emits [`AppEvent::ExecutionStarted`] before running the cases and
/// [`AppEvent::ExecutionFinished`] afterwards. A case passes only when the
/// executor reports [`ExecutionStatus::Ok`] *and* its stdout matches the
/// expected output. Submissions and progress are written through `store`,
/// with attempts incremented and the best score preserved across runs.
pub fn submit_solution(
    input: &SubmissionInput,
    executor: &dyn CodeExecutor,
    events: &dyn EventSink,
    store: &dyn ProgressStore,
) -> SubmissionOutcome {
    events.emit(AppEvent::ExecutionStarted {
        job_id: input.submission_id.clone(),
    });

    let results: Vec<TestCaseResult> = input
        .test_cases
        .iter()
        .map(|test_case| {
            let request = ExecutionRequest {
                job_id: format!("{}:{}", input.submission_id, test_case.id),
                language: input.language.clone(),
                source: input.source.clone(),
                stdin: test_case.stdin.clone(),
                limits: input.limits,
            };
            let execution = executor.execute(&request);
            let passed = execution.status == ExecutionStatus::Ok
                && evaluate_output(&test_case.expected_stdout, &execution.stdout);

            TestCaseResult {
                test_id: test_case.id.clone(),
                stdin: test_case.stdin.clone(),
                expected_stdout: test_case.expected_stdout.clone(),
                hidden: test_case.hidden,
                passed,
                status: if passed {
                    "passed".to_string()
                } else {
                    "wrong_output".to_string()
                },
                actual_stdout: execution.stdout,
                stderr: execution.stderr,
                exit_code: execution.exit_code,
                duration_ms: execution.duration_ms,
            }
        })
        .collect();

    let summary = summarize_results(&results);
    let all_passed = summary.total_count > 0 && summary.passed_count == summary.total_count;

    events.emit(AppEvent::ExecutionFinished {
        job_id: input.submission_id.clone(),
        exit_code: if all_passed { 0 } else { 1 },
    });

    let record = SubmissionRecord {
        id: input.submission_id.clone(),
        problem_id: input.problem_id.clone(),
        language: input.language.clone(),
        source: input.source.clone(),
        passed: all_passed,
        score_percent: summary.score_percent,
    };
    store.save_submission(record.clone());

    let existing = store.get_progress(&input.problem_id);
    let progress = ProgressEntry {
        item_id: input.problem_id.clone(),
        completed: existing.as_ref().is_some_and(|entry| entry.completed) || all_passed,
        best_score_percent: existing.as_ref().map_or(summary.score_percent, |entry| {
            entry.best_score_percent.max(summary.score_percent)
        }),
        attempts: existing.map_or(1, |entry| entry.attempts + 1),
    };
    store.upsert_progress(progress.clone());

    SubmissionOutcome {
        summary,
        results,
        record,
        progress,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nf_events::InMemoryEventSink;
    use nf_execution::StubExecutor;
    use nf_storage::InMemoryProgressStore;

    fn test_case(id: &str, expected_stdout: &str) -> TestCase {
        TestCase {
            id: id.to_string(),
            stdin: String::new(),
            expected_stdout: expected_stdout.to_string(),
            hidden: false,
        }
    }

    fn sample_input(test_cases: Vec<TestCase>) -> SubmissionInput {
        SubmissionInput {
            submission_id: "sub-1".to_string(),
            problem_id: "problem-1".to_string(),
            language: "python".to_string(),
            source: "print('hi')".to_string(),
            limits: ExecutionLimits::default(),
            test_cases,
        }
    }

    /// StubExecutor produces empty stdout, so an empty expectation passes.
    #[test]
    fn passing_run_emits_events_and_persists_results() {
        let events = InMemoryEventSink::new();
        let store = InMemoryProgressStore::default();
        let input = sample_input(vec![test_case("t1", ""), test_case("t2", "")]);

        let outcome = submit_solution(&input, &StubExecutor, &events, &store);

        assert_eq!(
            outcome.summary,
            EvaluationSummary {
                passed_count: 2,
                total_count: 2,
                score_percent: 100,
            }
        );
        assert_eq!(outcome.results.len(), 2);
        assert!(outcome.results.iter().all(|result| result.passed));
        assert!(outcome.record.passed);
        assert_eq!(outcome.record.score_percent, 100);

        assert_eq!(
            events.events(),
            vec![
                AppEvent::ExecutionStarted {
                    job_id: "sub-1".to_string(),
                },
                AppEvent::ExecutionFinished {
                    job_id: "sub-1".to_string(),
                    exit_code: 0,
                },
            ]
        );

        assert_eq!(store.get_submission("sub-1"), Some(outcome.record.clone()));

        let progress = store
            .get_progress("problem-1")
            .expect("progress should be recorded");
        assert_eq!(progress.attempts, 1);
        assert_eq!(progress.best_score_percent, 100);
        assert!(progress.completed);
    }

    #[test]
    fn mismatching_output_fails_and_preserves_best_score() {
        let events = InMemoryEventSink::new();
        let store = InMemoryProgressStore::default();

        let first = sample_input(vec![test_case("t1", ""), test_case("t2", "hello")]);
        let first_outcome = submit_solution(&first, &StubExecutor, &events, &store);

        assert_eq!(first_outcome.summary.score_percent, 50);
        assert!(!first_outcome.record.passed);
        assert!(!first_outcome.results[1].passed);

        let progress = store.get_progress("problem-1").expect("progress");
        assert_eq!(progress.best_score_percent, 50);
        assert_eq!(progress.attempts, 1);
        assert!(!progress.completed);

        let second = sample_input(vec![test_case("t1", "hello")]);
        let second_outcome = submit_solution(&second, &StubExecutor, &events, &store);

        assert_eq!(second_outcome.summary.score_percent, 0);
        assert!(!second_outcome.record.passed);

        let progress = store.get_progress("problem-1").expect("progress");
        assert_eq!(progress.best_score_percent, 50);
        assert_eq!(progress.attempts, 2);
        assert!(!progress.completed);

        assert_eq!(
            events.events(),
            vec![
                AppEvent::ExecutionStarted {
                    job_id: "sub-1".to_string(),
                },
                AppEvent::ExecutionFinished {
                    job_id: "sub-1".to_string(),
                    exit_code: 1,
                },
                AppEvent::ExecutionStarted {
                    job_id: "sub-1".to_string(),
                },
                AppEvent::ExecutionFinished {
                    job_id: "sub-1".to_string(),
                    exit_code: 1,
                },
            ]
        );
    }

    #[test]
    fn empty_test_cases_score_zero_without_panicking() {
        let events = InMemoryEventSink::new();
        let store = InMemoryProgressStore::default();
        let input = sample_input(Vec::new());

        let outcome = submit_solution(&input, &StubExecutor, &events, &store);

        assert_eq!(
            outcome.summary,
            EvaluationSummary {
                passed_count: 0,
                total_count: 0,
                score_percent: 0,
            }
        );
        assert!(outcome.results.is_empty());
        assert!(!outcome.record.passed);
        assert_eq!(outcome.record.score_percent, 0);

        let progress = store.get_progress("problem-1").expect("progress");
        assert_eq!(progress.attempts, 1);
        assert_eq!(progress.best_score_percent, 0);
        assert!(!progress.completed);

        assert_eq!(
            events.events().last(),
            Some(&AppEvent::ExecutionFinished {
                job_id: "sub-1".to_string(),
                exit_code: 1,
            })
        );
    }
}
