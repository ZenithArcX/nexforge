//! Built-in Python problem catalog with multi-test-case evaluation.
//!
//! This module ships a small, self-contained set of learner problems so the
//! desktop UI can list them and run submissions without any network access.

use std::path::{Path, PathBuf};

use nf_evaluation::TestCase;
use serde::Deserialize;

/// A problem in the built-in catalog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogProblem {
    /// Stable identifier used as the progress store key.
    pub id: String,
    /// Human-readable title shown in the problem list.
    pub title: String,
    /// Markdown-free description of what the program must do.
    pub prompt: String,
    /// Seed source shown in the editor for a fresh attempt.
    pub starter_code: String,
    /// Coarse subject grouping, e.g. `"warmup"` or `"strings"`.
    pub topic: String,
    /// Relative difficulty label, e.g. `"easy"` or `"medium"`.
    pub difficulty: String,
    /// Optional one-line nudge shown on demand; empty means no hint.
    pub hint: String,
    /// Cases the submission is graded against.
    pub test_cases: Vec<TestCase>,
}

/// Returns the built-in problem catalog, in display order.
pub fn builtin_problems() -> Vec<CatalogProblem> {
    vec![hello_name(), sum_two(), is_palindrome()]
}

/// Looks up a catalog problem by its identifier.
pub fn find_problem(id: &str) -> Option<CatalogProblem> {
    builtin_problems()
        .into_iter()
        .find(|problem| problem.id == id)
}

/// JSON shape of a single test case inside an external problem file.
#[derive(Debug, Deserialize)]
struct ExternalTestCaseDto {
    /// Stable identifier for the case.
    id: String,
    /// Data fed to the program's stdin.
    stdin: String,
    /// Expected program stdout.
    expected_stdout: String,
    /// Whether the case is hidden from the learner (defaults to `false`).
    #[serde(default)]
    hidden: bool,
}

/// JSON shape of an external problem file dropped into `data_dir/problems`.
#[derive(Debug, Deserialize)]
struct ExternalProblemDto {
    /// Stable problem identifier.
    id: String,
    /// Human-readable title shown in the problem list.
    title: String,
    /// Markdown-free description of what the program must do.
    prompt: String,
    /// Seed source shown in the editor for a fresh attempt.
    starter_code: String,
    /// Coarse subject grouping (defaults to `"general"`).
    #[serde(default = "default_topic")]
    topic: String,
    /// Relative difficulty label (defaults to `"easy"`).
    #[serde(default = "default_difficulty")]
    difficulty: String,
    /// Optional one-line nudge (defaults to empty, i.e. no hint).
    #[serde(default)]
    hint: String,
    /// Cases the submission is graded against.
    test_cases: Vec<ExternalTestCaseDto>,
}

/// Default `topic` for external problems that omit it.
fn default_topic() -> String {
    "general".to_string()
}

/// Default `difficulty` for external problems that omit it.
fn default_difficulty() -> String {
    "easy".to_string()
}

impl From<ExternalProblemDto> for CatalogProblem {
    fn from(dto: ExternalProblemDto) -> Self {
        Self {
            id: dto.id,
            title: dto.title,
            prompt: dto.prompt,
            starter_code: dto.starter_code,
            topic: dto.topic,
            difficulty: dto.difficulty,
            hint: dto.hint,
            test_cases: dto
                .test_cases
                .into_iter()
                .map(|case| TestCase {
                    id: case.id,
                    stdin: case.stdin,
                    expected_stdout: case.expected_stdout,
                    hidden: case.hidden,
                })
                .collect(),
        }
    }
}

/// Returns the built-in catalog merged with external JSON problems.
///
/// External files live in `data_dir/problems/*.json` and are read in filename
/// order. A missing directory is not an error; unreadable or malformed files
/// are reported on stderr and skipped so startup always succeeds. An external
/// problem whose `id` matches a built-in entry replaces it in place.
pub fn all_problems(data_dir: &Path) -> Vec<CatalogProblem> {
    let mut problems = builtin_problems();
    let problems_dir = data_dir.join("problems");

    let entries = match std::fs::read_dir(&problems_dir) {
        Ok(entries) => entries,
        Err(error) => {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "warning: failed to read problems directory {}: {error}",
                    problems_dir.display()
                );
            }
            return problems;
        }
    };

    let mut files: Vec<PathBuf> = entries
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

    for file in files {
        match load_external_problem(&file) {
            Ok(problem) => match problems
                .iter_mut()
                .find(|existing| existing.id == problem.id)
            {
                Some(existing) => *existing = problem,
                None => problems.push(problem),
            },
            Err(error) => eprintln!("warning: skipping problem file {}: {error}", file.display()),
        }
    }

    problems
}

/// Looks up a catalog problem by id across built-in and external problems.
pub fn find_problem_in(data_dir: &Path, id: &str) -> Option<CatalogProblem> {
    all_problems(data_dir)
        .into_iter()
        .find(|problem| problem.id == id)
}

/// Reads and validates a single external problem file.
fn load_external_problem(path: &Path) -> Result<CatalogProblem, String> {
    let text =
        std::fs::read_to_string(path).map_err(|error| format!("failed to read file: {error}"))?;
    let dto: ExternalProblemDto =
        serde_json::from_str(&text).map_err(|error| format!("invalid JSON: {error}"))?;
    Ok(CatalogProblem::from(dto))
}

fn hello_name() -> CatalogProblem {
    CatalogProblem {
        id: "warmup-hello".to_string(),
        title: "Hello Name".to_string(),
        prompt: "Read a name from stdin and print `Hello, <name>!`.".to_string(),
        starter_code: "name = input()\nprint(f\"Hello, {name}!\")\n".to_string(),
        topic: "warmup".to_string(),
        difficulty: "easy".to_string(),
        hint: "`input()` reads one line; `f\"Hello, {name}!\"` interpolates it.".to_string(),
        test_cases: vec![
            TestCase {
                id: "tc-1".to_string(),
                stdin: "World\n".to_string(),
                expected_stdout: "Hello, World!\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-2".to_string(),
                stdin: "Ada\n".to_string(),
                expected_stdout: "Hello, Ada!\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-3".to_string(),
                stdin: "Grace Hopper\n".to_string(),
                expected_stdout: "Hello, Grace Hopper!\n".to_string(),
                hidden: false,
            },
        ],
    }
}

fn sum_two() -> CatalogProblem {
    CatalogProblem {
        id: "sum-two".to_string(),
        title: "Sum Two Integers".to_string(),
        prompt: "Read two space-separated integers from stdin and print their sum.".to_string(),
        starter_code: "a, b = map(int, input().split())\nprint(a + b)\n".to_string(),
        topic: "math".to_string(),
        difficulty: "easy".to_string(),
        hint: "`map(int, input().split())` turns both space-separated tokens into integers."
            .to_string(),
        test_cases: vec![
            TestCase {
                id: "tc-1".to_string(),
                stdin: "1 2\n".to_string(),
                expected_stdout: "3\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-2".to_string(),
                stdin: "-5 5\n".to_string(),
                expected_stdout: "0\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-3".to_string(),
                stdin: "1000000 2000000\n".to_string(),
                expected_stdout: "3000000\n".to_string(),
                hidden: false,
            },
        ],
    }
}

fn is_palindrome() -> CatalogProblem {
    CatalogProblem {
        id: "is-palindrome".to_string(),
        title: "Palindrome Check".to_string(),
        prompt: "Read a string from stdin. Print `YES` if it is a palindrome \
                 ignoring case and whitespace, otherwise print `NO`."
            .to_string(),
        starter_code: "text = input()\nclean = \"\".join(text.split()).lower()\n\
                       print(\"YES\" if clean == clean[::-1] else \"NO\")\n"
            .to_string(),
        topic: "strings".to_string(),
        difficulty: "medium".to_string(),
        hint: "`\"\".join(text.split()).lower()` drops spaces and case before comparing."
            .to_string(),
        test_cases: vec![
            TestCase {
                id: "tc-1".to_string(),
                stdin: "racecar\n".to_string(),
                expected_stdout: "YES\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-2".to_string(),
                stdin: "Hello\n".to_string(),
                expected_stdout: "NO\n".to_string(),
                hidden: false,
            },
            TestCase {
                id: "tc-3".to_string(),
                stdin: "A man a plan a canal Panama\n".to_string(),
                expected_stdout: "YES\n".to_string(),
                hidden: true,
            },
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// Creates a unique temp directory containing an empty `problems/` folder.
    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos())
            .unwrap_or_default();
        let dir = std::env::temp_dir().join(format!("nexforge-catalog-{label}-{nanos}"));
        std::fs::create_dir_all(dir.join("problems")).expect("create temp dir");
        dir
    }

    #[test]
    fn catalog_has_three_problems_with_three_cases_each() {
        let problems = builtin_problems();
        assert_eq!(problems.len(), 3);
        for problem in &problems {
            assert_eq!(problem.test_cases.len(), 3, "problem {}", problem.id);
        }
    }

    #[test]
    fn problem_ids_are_unique() {
        let mut ids: Vec<String> = builtin_problems()
            .into_iter()
            .map(|problem| problem.id)
            .collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), 3);
    }

    #[test]
    fn find_problem_returns_known_and_unknown_ids() {
        assert!(find_problem("sum-two").is_some());
        assert!(find_problem("does-not-exist").is_none());
    }

    #[test]
    fn builtin_problems_all_carry_topic_and_difficulty() {
        for problem in builtin_problems() {
            assert!(!problem.topic.is_empty(), "topic for {}", problem.id);
            assert!(
                !problem.difficulty.is_empty(),
                "difficulty for {}",
                problem.id
            );
        }
    }

    #[test]
    fn builtin_problems_use_expected_topics_and_difficulties() {
        let metadata: Vec<(String, String, String)> = builtin_problems()
            .into_iter()
            .map(|problem| (problem.id, problem.topic, problem.difficulty))
            .collect();

        assert_eq!(
            metadata,
            vec![
                (
                    "warmup-hello".to_string(),
                    "warmup".to_string(),
                    "easy".to_string()
                ),
                (
                    "sum-two".to_string(),
                    "math".to_string(),
                    "easy".to_string()
                ),
                (
                    "is-palindrome".to_string(),
                    "strings".to_string(),
                    "medium".to_string()
                ),
            ]
        );
    }

    #[test]
    fn builtin_problems_all_carry_single_line_hints() {
        for problem in builtin_problems() {
            assert!(!problem.hint.is_empty(), "hint for {}", problem.id);
            assert!(!problem.hint.contains('\n'), "hint for {}", problem.id);
        }
    }

    #[test]
    fn only_the_last_palindrome_case_is_hidden() {
        for problem in builtin_problems() {
            let hidden: Vec<&TestCase> = problem
                .test_cases
                .iter()
                .filter(|case| case.hidden)
                .collect();
            if problem.id == "is-palindrome" {
                assert_eq!(hidden.len(), 1, "hidden case count");
                assert_eq!(hidden[0].id, "tc-3");
            } else {
                assert!(
                    hidden.is_empty(),
                    "unexpected hidden case in {}",
                    problem.id
                );
            }
        }
    }

    #[test]
    fn loads_valid_external_problem_and_skips_malformed() {
        let dir = unique_temp_dir("valid");
        let problems_dir = dir.join("problems");
        std::fs::write(
            problems_dir.join("extra.json"),
            r#"{
                "id": "external-echo",
                "title": "Echo",
                "prompt": "Print the line read from stdin.",
                "starter_code": "print(input())\n",
                "test_cases": [
                    {"id": "tc-1", "stdin": "hi\n", "expected_stdout": "hi\n"}
                ]
            }"#,
        )
        .expect("write valid problem");
        std::fs::write(problems_dir.join("broken.json"), "{ not json")
            .expect("write malformed problem");

        let problems = all_problems(&dir);

        let external = problems
            .iter()
            .find(|problem| problem.id == "external-echo")
            .expect("external problem should be loaded");
        assert_eq!(external.title, "Echo");
        assert_eq!(external.test_cases.len(), 1);
        assert_eq!(external.topic, "general");
        assert_eq!(external.difficulty, "easy");
        assert_eq!(problems.len(), builtin_problems().len() + 1);

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn external_problem_can_override_topic_and_difficulty() {
        let dir = unique_temp_dir("metadata");
        let problems_dir = dir.join("problems");
        std::fs::write(
            problems_dir.join("tagged.json"),
            r#"{
                "id": "external-tagged",
                "title": "Tagged",
                "prompt": "Print the line read from stdin.",
                "starter_code": "print(input())\n",
                "topic": "strings",
                "difficulty": "hard",
                "test_cases": [
                    {"id": "tc-1", "stdin": "hi\n", "expected_stdout": "hi\n"}
                ]
            }"#,
        )
        .expect("write tagged problem");

        let problem = find_problem_in(&dir, "external-tagged").expect("problem");
        assert_eq!(problem.topic, "strings");
        assert_eq!(problem.difficulty, "hard");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn external_problem_replaces_matching_builtin() {
        let dir = unique_temp_dir("override");
        let problems_dir = dir.join("problems");
        std::fs::write(
            problems_dir.join("sum-two.json"),
            r#"{
                "id": "sum-two",
                "title": "Sum Two (custom)",
                "prompt": "Add two integers.",
                "starter_code": "print(sum(map(int, input().split())))\n",
                "test_cases": [
                    {"id": "tc-1", "stdin": "2 3\n", "expected_stdout": "5\n"}
                ]
            }"#,
        )
        .expect("write overriding problem");

        let problems = all_problems(&dir);

        assert_eq!(
            problems
                .iter()
                .filter(|problem| problem.id == "sum-two")
                .count(),
            1
        );
        assert_eq!(problems.len(), builtin_problems().len());

        let replaced = find_problem_in(&dir, "sum-two").expect("problem");
        assert_eq!(replaced.title, "Sum Two (custom)");
        assert_eq!(replaced.test_cases.len(), 1);

        std::fs::remove_dir_all(&dir).ok();
    }
}
