//! Built-in Python problem catalog with multi-test-case evaluation.
//!
//! This module ships a small, self-contained set of learner problems so the
//! desktop UI can list them and run submissions without any network access.

use nf_evaluation::TestCase;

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

fn hello_name() -> CatalogProblem {
    CatalogProblem {
        id: "warmup-hello".to_string(),
        title: "Hello Name".to_string(),
        prompt: "Read a name from stdin and print `Hello, <name>!`.".to_string(),
        starter_code: "name = input()\nprint(f\"Hello, {name}!\")\n".to_string(),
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
                hidden: true,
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
                hidden: true,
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
}
