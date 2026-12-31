//! SQLite-backed [`ProgressStore`] implementation.
//!
//! Backed by `rusqlite` with a bundled SQLite build, so the engine has no
//! system-level database dependency. Callers choose the database path; this
//! module never invents filesystem locations.

use std::path::Path;
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};

use crate::{ProgressEntry, ProgressStore, StorageError, SubmissionRecord};

/// Durable [`ProgressStore`] backed by a single SQLite connection.
///
/// The connection lives behind a [`Mutex`] because [`ProgressStore`] methods
/// take `&self`; a single store can therefore be shared across threads, with
/// one writer at a time.
pub struct SqliteProgressStore {
    conn: Mutex<Connection>,
}

impl SqliteProgressStore {
    /// Opens (or creates) the SQLite database at `path` and initializes the schema.
    pub fn open(path: impl AsRef<Path>) -> rusqlite::Result<Self> {
        Self::from_connection(Connection::open(path)?)
    }

    /// Opens a private in-memory SQLite database and initializes the schema.
    ///
    /// Intended for tests; data disappears when the store is dropped.
    pub fn open_in_memory() -> rusqlite::Result<Self> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(conn: Connection) -> rusqlite::Result<Self> {
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS submissions (
                 id TEXT PRIMARY KEY,
                 problem_id TEXT NOT NULL,
                 language TEXT NOT NULL,
                 source TEXT NOT NULL,
                 passed INTEGER NOT NULL,
                 score_percent INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS progress (
                 item_id TEXT PRIMARY KEY,
                 completed INTEGER NOT NULL,
                 best_score_percent INTEGER NOT NULL,
                 attempts INTEGER NOT NULL
             );",
        )?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl ProgressStore for SqliteProgressStore {
    fn save_submission(&self, record: SubmissionRecord) {
        let conn = self.lock();
        conn.execute(
            "INSERT OR REPLACE INTO submissions
                 (id, problem_id, language, source, passed, score_percent)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                record.id,
                record.problem_id,
                record.language,
                record.source,
                bool_to_integer(record.passed),
                i64::from(record.score_percent),
            ],
        )
        .expect("failed to save submission");
    }

    fn get_submission(&self, id: &str) -> Option<SubmissionRecord> {
        let conn = self.lock();
        conn.query_row(
            "SELECT id, problem_id, language, source, passed, score_percent
             FROM submissions
             WHERE id = ?1",
            params![id],
            |row| {
                Ok(SubmissionRecord {
                    id: row.get(0)?,
                    problem_id: row.get(1)?,
                    language: row.get(2)?,
                    source: row.get(3)?,
                    passed: integer_to_bool(row.get(4)?),
                    score_percent: integer_to_score(row.get(5)?),
                })
            },
        )
        .optional()
        .expect("failed to fetch submission")
    }

    fn upsert_progress(&self, entry: ProgressEntry) {
        let conn = self.lock();
        conn.execute(
            "INSERT OR REPLACE INTO progress
                 (item_id, completed, best_score_percent, attempts)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                entry.item_id,
                bool_to_integer(entry.completed),
                i64::from(entry.best_score_percent),
                i64::from(entry.attempts),
            ],
        )
        .expect("failed to upsert progress");
    }

    fn get_progress(&self, item_id: &str) -> Option<ProgressEntry> {
        let conn = self.lock();
        conn.query_row(
            "SELECT item_id, completed, best_score_percent, attempts
             FROM progress
             WHERE item_id = ?1",
            params![item_id],
            |row| {
                Ok(ProgressEntry {
                    item_id: row.get(0)?,
                    completed: integer_to_bool(row.get(1)?),
                    best_score_percent: integer_to_score(row.get(2)?),
                    attempts: integer_to_attempts(row.get(3)?),
                })
            },
        )
        .optional()
        .expect("failed to fetch progress")
    }

    fn list_submissions_for_problem(
        &self,
        problem_id: &str,
        limit: usize,
    ) -> Result<Vec<SubmissionRecord>, StorageError> {
        let conn = self.lock();
        let mut statement = conn
            .prepare(
                "SELECT id, problem_id, language, source, passed, score_percent
                 FROM submissions
                 WHERE problem_id = ?1
                 ORDER BY id DESC
                 LIMIT ?2",
            )
            .map_err(|error| StorageError::new(format!("failed to prepare query: {error}")))?;
        let limit = i64::try_from(limit).unwrap_or(i64::MAX);
        let rows = statement
            .query_map(params![problem_id, limit], |row| {
                Ok(SubmissionRecord {
                    id: row.get(0)?,
                    problem_id: row.get(1)?,
                    language: row.get(2)?,
                    source: row.get(3)?,
                    passed: integer_to_bool(row.get(4)?),
                    score_percent: integer_to_score(row.get(5)?),
                })
            })
            .map_err(|error| StorageError::new(format!("failed to query submissions: {error}")))?;

        let mut records = Vec::new();
        for row in rows {
            records.push(
                row.map_err(|error| StorageError::new(format!("failed to read row: {error}")))?,
            );
        }
        Ok(records)
    }
}

/// Encodes a `bool` as the SQLite `INTEGER` values `0` or `1`.
fn bool_to_integer(value: bool) -> i64 {
    if value { 1 } else { 0 }
}

/// Decodes a SQLite `INTEGER` into a `bool` (`0` is `false`).
fn integer_to_bool(value: i64) -> bool {
    value != 0
}

/// Decodes a SQLite `INTEGER` into a `u8` score clamped to `0..=100`.
fn integer_to_score(value: i64) -> u8 {
    u8::try_from(value.clamp(0, 100)).unwrap_or(0)
}

/// Decodes a SQLite `INTEGER` into a `u32` attempt count.
fn integer_to_attempts(value: i64) -> u32 {
    u32::try_from(value).unwrap_or(0)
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
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");
        store.save_submission(sample_submission("sub-1"));

        assert_eq!(
            store.get_submission("sub-1"),
            Some(sample_submission("sub-1"))
        );
    }

    #[test]
    fn missing_submission_returns_none() {
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");

        assert_eq!(store.get_submission("does-not-exist"), None);
    }

    #[test]
    fn missing_progress_returns_none() {
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");

        assert_eq!(store.get_progress("does-not-exist"), None);
    }

    #[test]
    fn upserts_new_progress() {
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");
        store.upsert_progress(sample_progress("item-1", 40, 1));

        assert_eq!(
            store.get_progress("item-1"),
            Some(sample_progress("item-1", 40, 1))
        );
    }

    #[test]
    fn overwrites_existing_progress_cleanly() {
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");
        store.upsert_progress(sample_progress("item-1", 40, 1));
        store.upsert_progress(sample_progress("item-1", 100, 2));

        assert_eq!(
            store.get_progress("item-1"),
            Some(sample_progress("item-1", 100, 2))
        );
    }

    #[test]
    fn lists_submissions_newest_first_with_limit() {
        let store = SqliteProgressStore::open_in_memory().expect("open in-memory store");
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
