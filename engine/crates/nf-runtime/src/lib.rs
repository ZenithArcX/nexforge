//! Runtime metadata types and a read-only local runtime detector.

use std::process::Command;

/// Supported local runtime families.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RuntimeKind {
    /// A CPython interpreter invoked as `python3`.
    Python,
    /// The `uv` package and runtime manager.
    Uv,
}

/// Metadata describing a detected local runtime.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeInfo {
    /// Which runtime family was detected.
    pub kind: RuntimeKind,
    /// Version string, e.g. `"3.14.4"` or `"0.13.17"`.
    pub version: String,
    /// Command name used to invoke the runtime, e.g. `"python3"`.
    pub executable: String,
}

/// Extracts a dotted version from `python3 --version` output.
///
/// Accepts inputs such as `"Python 3.14.4"` or a bare `"3.14.4"`.
/// Returns `None` if no version-like token is present.
pub fn parse_python_version(output: &str) -> Option<String> {
    extract_version(output)
}

/// Extracts a dotted version from `uv --version` output.
///
/// Accepts inputs such as `"uv 0.13.17 (x86_64-unknown-linux-gnu)"`.
/// Returns `None` if no version-like token is present.
pub fn parse_uv_version(output: &str) -> Option<String> {
    extract_version(output)
}

/// Detects a local runtime by invoking its `--version` flag.
///
/// This is strictly read-only: it runs the command, parses the reported
/// version, and never downloads, installs, or writes anything to disk.
/// Returns `None` when the command is missing or its output is unparseable.
pub fn detect_runtime(kind: RuntimeKind) -> Option<RuntimeInfo> {
    let (program, parse): (&str, fn(&str) -> Option<String>) = match kind {
        RuntimeKind::Python => ("python3", parse_python_version),
        RuntimeKind::Uv => ("uv", parse_uv_version),
    };

    let output = Command::new(program).arg("--version").output().ok()?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let version = parse(&stdout).or_else(|| parse(&stderr))?;

    Some(RuntimeInfo {
        kind,
        version,
        executable: program.to_string(),
    })
}

/// Returns the first whitespace-separated version-like token, if any.
fn extract_version(output: &str) -> Option<String> {
    output
        .split_whitespace()
        .find(|token| is_version_token(token))
        .map(str::to_string)
}

/// A version token contains a dot, consists only of digits and dots, and
/// starts and ends with a digit (e.g. `"3.14.4"` but not `"python3"`).
fn is_version_token(token: &str) -> bool {
    token.contains('.')
        && token.chars().all(|c| c.is_ascii_digit() || c == '.')
        && token
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
        && token
            .chars()
            .last()
            .is_some_and(|c| c.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_python_version_output() {
        assert_eq!(
            parse_python_version("Python 3.14.4"),
            Some("3.14.4".to_string())
        );
        assert_eq!(parse_python_version("  3.14.4\n"), Some("3.14.4".to_string()));
    }

    #[test]
    fn parses_uv_version_with_platform_suffix() {
        assert_eq!(
            parse_uv_version("uv 0.13.17 (x86_64-unknown-linux-gnu)"),
            Some("0.13.17".to_string())
        );
    }

    #[test]
    fn malformed_or_empty_output_returns_none() {
        assert_eq!(parse_python_version(""), None);
        assert_eq!(parse_python_version("Python "), None);
        assert_eq!(parse_python_version("Python unknown"), None);
        assert_eq!(parse_uv_version(""), None);
        assert_eq!(parse_uv_version("uv (x86_64-unknown-linux-gnu)"), None);
    }

    #[test]
    fn runtime_info_is_constructible_and_comparable() {
        let info = RuntimeInfo {
            kind: RuntimeKind::Python,
            version: "3.14.4".to_string(),
            executable: "python3".to_string(),
        };

        assert_eq!(info.kind, RuntimeKind::Python);
        assert_eq!(info.version, "3.14.4");
        assert_eq!(info.executable, "python3");
        assert_eq!(info, info.clone());
    }
}
