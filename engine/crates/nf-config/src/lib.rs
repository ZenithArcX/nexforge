//! OS-aware application paths and runtime configuration for NexForge.

use std::path::PathBuf;

/// Resolved filesystem locations used by the application.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    /// Directory for persistent application data.
    pub data_dir: PathBuf,
    /// Directory for user configuration.
    pub config_dir: PathBuf,
    /// Directory for disposable cached data.
    pub cache_dir: PathBuf,
}

impl AppPaths {
    /// Builds paths from explicit XDG values, falling back to `$HOME` defaults.
    ///
    /// This is a pure function: it never reads or mutates process environment
    /// variables, which keeps tests independent of the host machine.
    pub fn from_env_vars(
        xdg_data_home: Option<&str>,
        xdg_config_home: Option<&str>,
        xdg_cache_home: Option<&str>,
        home: &str,
    ) -> Self {
        let data_dir = match xdg_data_home {
            Some(dir) => PathBuf::from(dir).join("nexforge"),
            None => PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("nexforge"),
        };
        let config_dir = match xdg_config_home {
            Some(dir) => PathBuf::from(dir).join("nexforge"),
            None => PathBuf::from(home).join(".config").join("nexforge"),
        };
        let cache_dir = match xdg_cache_home {
            Some(dir) => PathBuf::from(dir).join("nexforge"),
            None => PathBuf::from(home).join(".cache").join("nexforge"),
        };

        Self {
            data_dir,
            config_dir,
            cache_dir,
        }
    }

    /// Resolves paths from the current process environment.
    ///
    /// Returns an error if `HOME` is not set.
    pub fn detect() -> Result<Self, String> {
        let home = std::env::var("HOME")
            .map_err(|_| "HOME environment variable is not set".to_string())?;
        let data_home = std::env::var("XDG_DATA_HOME").ok();
        let config_home = std::env::var("XDG_CONFIG_HOME").ok();
        let cache_home = std::env::var("XDG_CACHE_HOME").ok();

        Ok(Self::from_env_vars(
            data_home.as_deref(),
            config_home.as_deref(),
            cache_home.as_deref(),
            &home,
        ))
    }
}

/// Runtime configuration for the NexForge engine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppConfig {
    /// Python version used for managed runtimes.
    pub default_python_version: String,
    /// Base URL of the local Ollama instance.
    pub ollama_base_url: String,
    /// Whether UI motion should be minimized.
    pub reduced_motion: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            default_python_version: "3.14".to_string(),
            ollama_base_url: "http://localhost:11434".to_string(),
            reduced_motion: false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn app_paths_use_explicit_xdg_overrides() {
        let paths = AppPaths::from_env_vars(
            Some("/xdg/data"),
            Some("/xdg/config"),
            Some("/xdg/cache"),
            "/home/tester",
        );

        assert_eq!(paths.data_dir, Path::new("/xdg/data").join("nexforge"));
        assert_eq!(paths.config_dir, Path::new("/xdg/config").join("nexforge"));
        assert_eq!(paths.cache_dir, Path::new("/xdg/cache").join("nexforge"));
    }

    #[test]
    fn app_paths_fall_back_to_home() {
        let paths = AppPaths::from_env_vars(None, None, None, "/home/tester");

        assert_eq!(
            paths.data_dir,
            Path::new("/home/tester")
                .join(".local")
                .join("share")
                .join("nexforge")
        );
        assert_eq!(
            paths.config_dir,
            Path::new("/home/tester").join(".config").join("nexforge")
        );
        assert_eq!(
            paths.cache_dir,
            Path::new("/home/tester").join(".cache").join("nexforge")
        );
    }

    #[test]
    fn app_paths_mix_explicit_and_fallback() {
        let paths =
            AppPaths::from_env_vars(Some("/xdg/data"), None, Some("/xdg/cache"), "/home/tester");

        assert_eq!(paths.data_dir, Path::new("/xdg/data").join("nexforge"));
        assert_eq!(
            paths.config_dir,
            Path::new("/home/tester").join(".config").join("nexforge")
        );
        assert_eq!(paths.cache_dir, Path::new("/xdg/cache").join("nexforge"));
    }

    #[test]
    fn app_config_defaults_are_stable() {
        let config = AppConfig::default();

        assert_eq!(config.default_python_version, "3.14");
        assert_eq!(config.ollama_base_url, "http://localhost:11434");
        assert!(!config.reduced_motion);
    }
}
