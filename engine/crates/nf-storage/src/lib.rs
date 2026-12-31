//! Persistence & storage contracts for NexForge.
//!
//! This crate defines the minimal record types and the [`ProgressStore`]
//! trait that durable backends (e.g. SQLite) will implement in later
//! milestones. Only an in-memory implementation ships today so tests can
//! exercise the contract without touching the filesystem.

pub mod sqlite;

pub use sqlite::SqliteProgressStore;

use std::collections::HashMap;
use std::sync::Mutex;

/// A single recorded code submission.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SubmissionRecord {
    /// Caller-assigned unique submission identifier.
    pub id: String,
    /// Identifier of the problem this submission answers.
    pub problem_id: String,
    /// Language selector, e.g. `"python"`.
    pub language: String,
    /// Program source text as submitted.
    pub source: String,
    /// Whether every test case passed.
    pub passed: bool,
    /// Score from `0` to `100`.
    pub score_percent: u8,
}

/// Aggregated learner progress for a single curriculum item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProgressEntry {
    /// Identifier of the item (lesson, exercise, or problem).
    pub item_id: String,
    /// Whether the item has been completed at least once.
    pub completed: bool,
    /// Highest score achieved so far, from `0` to `100`.
    pub best_score_percent: u8,
    /// Total number of attempts recorded.
    pub attempts: u32,
}

/// Error returned by fallible [`ProgressStore`] operations.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageError {
    message: String,
}

impl StorageError {
    /// Creates a new error with a human-readable message.
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
        }
    }
}

impl std::fmt::Display for StorageError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for StorageError {}

/// Stores submissions and progress for the engine.
///
/// Implementations may be in-memory (for tests) or durable (later
/// milestones). Both methods that write replace any existing value for the
/// same identifier, so repeated saves are idempotent.
pub trait ProgressStore {
    /// Persists a submission, replacing any record with the same id.
    fn save_submission(&self, record: SubmissionRecord);

    /// Returns the submission with `id`, if one has been stored.
    fn get_submission(&self, id: &str) -> Option<SubmissionRecord>;

    /// Inserts or replaces the progress entry for its item.
    fn upsert_progress(&self, entry: ProgressEntry);

    /// Returns the progress entry for `item_id`, if one has been stored.
    fn get_progress(&self, item_id: &str) -> Option<ProgressEntry>;

    /// Returns up to `limit` submissions for `problem_id`, newest first.
    ///
    /// Ordering relies on submission ids being monotonically increasing
    /// (the engine derives them from the Unix epoch), so the most recent
    /// attempt is returned first.
    fn list_submissions_for_problem(
        &self,
        problem_id: &str,
        limit: usize,
    ) -> Result<Vec<SubmissionRecord>, StorageError>;
}

/// Test-friendly [`ProgressStore`] backed entirely by process memory.
#[derive(Debug, Default)]
pub struct InMemoryProgressStore {
    submissions: Mutex<HashMap<String, SubmissionRecord>>,
    progress: Mutex<HashMap<String, ProgressEntry>>,
}

impl ProgressStore for InMemoryProgressStore {
    fn save_submission(&self, record: SubmissionRecord) {
        self.submissions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(record.id.clone(), record);
    }

    fn get_submission(&self, id: &str) -> Option<SubmissionRecord> {
        self.submissions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(id)
            .cloned()
    }

    fn upsert_progress(&self, entry: ProgressEntry) {
        self.progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .insert(entry.item_id.clone(), entry);
    }

    fn get_progress(&self, item_id: &str) -> Option<ProgressEntry> {
        self.progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(item_id)
            .cloned()
    }

    fn list_submissions_for_problem(
        &self,
        problem_id: &str,
        limit: usize,
    ) -> Result<Vec<SubmissionRecord>, StorageError> {
        let submissions = self
            .submissions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut matching: Vec<SubmissionRecord> = submissions
            .values()
            .filter(|record| record.problem_id == problem_id)
            .cloned()
            .collect();
        matching.sort_by(|left, right| right.id.cmp(&left.id));
        matching.truncate(limit);
        Ok(matching)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_submission(id: &str) -> SubmissionRecord {
        SubmissionRecord {
            id: id.to_string(),
            problem_id: "problem-1".to_string(),
            language: "python".to_string(),
            source: "print('hi')".to_string(),
            passed: true,
            score_percent: 100,
        }
    }

    fn sample_progress(item_id: &str, best_score_percent: u8, attempts: u32) -> ProgressEntry {
        ProgressEntry {
            item_id: item_id.to_string(),
            completed: best_score_percent == 100,
            best_score_percent,
            attempts,
        }
    }

    #[test]
    fn saves_and_fetches_submission() {
        let store = InMemoryProgressStore::default();
        store.save_submission(sample_submission("sub-1"));

        assert_eq!(
            store.get_submission("sub-1"),
            Some(sample_submission("sub-1"))
        );
    }

    #[test]
    fn missing_submission_returns_none() {
        let store = InMemoryProgressStore::default();

        assert_eq!(store.get_submission("does-not-exist"), None);
    }

    #[test]
    fn upserts_new_progress() {
        let store = InMemoryProgressStore::default();
        store.upsert_progress(sample_progress("item-1", 40, 1));

        assert_eq!(
            store.get_progress("item-1"),
            Some(sample_progress("item-1", 40, 1))
        );
    }

    #[test]
    fn overwrites_existing_progress_cleanly() {
        let store = InMemoryProgressStore::default();
        store.upsert_progress(sample_progress("item-1", 40, 1));
        store.upsert_progress(sample_progress("item-1", 100, 2));

        assert_eq!(
            store.get_progress("item-1"),
            Some(sample_progress("item-1", 100, 2))
        );
    }

    #[test]
    fn lists_submissions_newest_first_with_limit() {
        let store = InMemoryProgressStore::default();
        store.save_submission(sample_submission("sub-1"));
        store.save_submission(sample_submission("sub-2"));
        store.save_submission(sample_submission("sub-3"));

        let all = store
            .list_submissions_for_problem("problem-1", 10)
            .expect("list submissions");
        let ids: Vec<&str> = all.iter().map(|record| record.id.as_str()).collect();
        assert_eq!(ids, vec!["sub-3", "sub-2", "sub-1"]);

        let limited = store
            .list_submissions_for_problem("problem-1", 2)
            .expect("list submissions");
        let ids: Vec<&str> = limited.iter().map(|record| record.id.as_str()).collect();
        assert_eq!(ids, vec!["sub-3", "sub-2"]);
    }
}
