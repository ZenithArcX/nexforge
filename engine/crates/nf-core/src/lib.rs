//! Core types shared across NexForge engine crates.

use std::fmt;

/// Errors produced by NexForge engine components.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NexForgeError {
    /// A generic error carrying a human-readable message.
    Message(String),
}

impl fmt::Display for NexForgeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NexForgeError::Message(msg) => write!(f, "{msg}"),
        }
    }
}

impl std::error::Error for NexForgeError {}

/// Basic build metadata for the application.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppMetadata {
    name: String,
    version: String,
}

impl AppMetadata {
    /// Creates metadata from an explicit name and version.
    pub fn new(name: impl Into<String>, version: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            version: version.into(),
        }
    }

    /// Returns metadata for this build using the crate's name and version.
    pub fn current() -> Self {
        Self::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION"))
    }

    /// Returns the application name.
    pub fn name(&self) -> &str {
        &self.name
    }

    /// Returns the application version.
    pub fn version(&self) -> &str {
        &self.version
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_reports_current_build() {
        let metadata = AppMetadata::current();
        assert_eq!(metadata.name(), "nf-core");
        assert_eq!(metadata.version(), env!("CARGO_PKG_VERSION"));
    }
}
