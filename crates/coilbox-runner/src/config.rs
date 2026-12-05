//! The owner's config file, read and checked before the runner asks the hub for
//! anything.
//!
//! The checks are the hub's own (`RunnerRequest::parse` in coilbox-hub), so a
//! config the hub would refuse stops the runner at start rather than coming back
//! as a `400` on every claim.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// The environment variable that holds the key, which wins over the file.
pub const KEY_VARIABLE: &str = "COILBOX_RUNNER_KEY";

/// The hub's limits on a restriction list, from `RunnerRequest.php`.
const MAX_LIST_ENTRIES: usize = 100;
const MAX_ENTRY_CHARS: usize = 255;
/// The hub's limit on a runner's name.
const MAX_RUNNER_CHARS: usize = 100;

/// A runner key, which is never printed.
#[derive(Clone, PartialEq, Eq)]
pub struct Key(String);

impl Key {
    pub fn expose(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for Key {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Key(hidden)")
    }
}

/// One `only` or `except` list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Restriction {
    Only(Vec<String>),
    Except(Vec<String>),
}

/// The owner's limits, as the claim sends them.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Limits {
    pub games: Option<Restriction>,
    pub engines: Option<Restriction>,
    pub max_duration: Option<u64>,
    pub max_players: Option<u64>,
    /// The most bytes engines, games and maps may take. `None` is no limit.
    pub max_content_bytes: Option<u64>,
}

/// A checked config.
#[derive(Debug, Clone)]
pub struct Config {
    pub hub: String,
    pub runner: String,
    pub key: Option<Key>,
    pub work_dir: PathBuf,
    pub limits: Limits,
}

impl Config {
    pub fn content_dir(&self) -> PathBuf {
        self.work_dir.join("content")
    }

    pub fn scratch_dir(&self) -> PathBuf {
        self.work_dir.join("scratch")
    }

    /// The key, or the sentence that says there is none.
    pub fn key(&self) -> Result<&Key, String> {
        self.key.as_ref().ok_or_else(|| {
            format!("there is no runner key: set {KEY_VARIABLE} or `key` in the config file")
        })
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    hub: String,
    runner: String,
    key: Option<String>,
    work_dir: PathBuf,
    #[serde(default)]
    limits: RawLimits,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct RawLimits {
    games: Option<RawList>,
    engines: Option<RawList>,
    max_duration: Option<i64>,
    max_players: Option<i64>,
    max_content_gb: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawList {
    only: Option<Vec<String>>,
    except: Option<Vec<String>>,
}

/// Read and check the config at `path`. The key comes from
/// [`KEY_VARIABLE`] when that is set and not empty.
pub fn load(path: &Path) -> Result<Config, String> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| format!("could not read {}: {e}", path.display()))?;
    let env_key = std::env::var(KEY_VARIABLE).ok();
    parse(&text, env_key.as_deref()).map_err(|e| format!("{}: {e}", path.display()))
}

/// [`load`] for text already read, with the environment's key passed in.
pub fn parse(text: &str, env_key: Option<&str>) -> Result<Config, String> {
    let raw: RawConfig = toml::from_str(text).map_err(|e| e.message().to_string())?;

    coilbox_hub_client::endpoint::api_url(&raw.hub, "", "Talking to the hub")?;
    let hub = raw.hub.trim_end_matches('/').to_string();

    let runner = raw.runner.trim().to_string();
    let chars = runner.chars().count();
    if !(1..=MAX_RUNNER_CHARS).contains(&chars) || runner.chars().any(char::is_control) {
        return Err(format!(
            "runner must be text of 1 to {MAX_RUNNER_CHARS} characters, with no control characters"
        ));
    }

    let key = env_key
        .filter(|k| !k.trim().is_empty())
        .map(str::to_string)
        .or(raw.key)
        .map(|k| k.trim().to_string());
    if let Some(key) = &key {
        if !(key.starts_with("cbrn_") || key.starts_with("cbah_")) {
            return Err(
                "the key must be a runner key (cbrn_...) or an autohost key (cbah_...)".into(),
            );
        }
    }

    if raw.work_dir.as_os_str().is_empty() {
        return Err("work_dir must name a folder".into());
    }

    let limits = Limits {
        games: restriction(raw.limits.games, "games")?,
        engines: restriction(raw.limits.engines, "engines")?,
        max_duration: positive(raw.limits.max_duration, "max_duration")?,
        max_players: positive(raw.limits.max_players, "max_players")?,
        max_content_bytes: positive(raw.limits.max_content_gb, "max_content_gb")?
            .map(|gb| gb.saturating_mul(1_000_000_000)),
    };

    Ok(Config {
        hub,
        runner,
        key: key.map(Key),
        work_dir: raw.work_dir,
        limits,
    })
}

fn positive(value: Option<i64>, field: &str) -> Result<Option<u64>, String> {
    match value {
        None => Ok(None),
        Some(n) if n >= 1 => Ok(Some(n as u64)),
        Some(_) => Err(format!("limits.{field} must be a whole number, at least 1")),
    }
}

fn restriction(list: Option<RawList>, field: &str) -> Result<Option<Restriction>, String> {
    let Some(list) = list else {
        return Ok(None);
    };
    let (key, entries, restriction): (&str, _, fn(Vec<String>) -> Restriction) =
        match (list.only, list.except) {
            (Some(only), None) => ("only", only, Restriction::Only),
            (None, Some(except)) => ("except", except, Restriction::Except),
            _ => {
                return Err(format!(
                    "limits.{field} must have one of only or except, not both"
                ))
            }
        };
    if entries.is_empty() || entries.len() > MAX_LIST_ENTRIES {
        return Err(format!(
            "limits.{field}.{key} must hold 1 to {MAX_LIST_ENTRIES} entries"
        ));
    }
    if entries
        .iter()
        .any(|e| !(1..=MAX_ENTRY_CHARS).contains(&e.chars().count()))
    {
        return Err(format!(
            "limits.{field}.{key} entries must be text of 1 to {MAX_ENTRY_CHARS} characters"
        ));
    }
    Ok(Some(restriction(entries)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r#"
hub = "https://hub.coilbox.org/"
runner = " attic-1 "
key = "cbrn_fromfile"
work_dir = "/var/lib/coilbox-runner"
[limits]
games = { only = ["Beyond All Reason"] }
engines = { except = ["105.1.1-2511-g747f18b BAR105"] }
max_duration = 3600
max_players = 8
max_content_gb = 40
"#;

    #[test]
    fn a_full_config_reads() {
        let config = parse(GOOD, None).unwrap();
        assert!(config.hub.ends_with("hub.coilbox.org"));
        assert_eq!(config.runner, "attic-1");
        assert_eq!(config.key.as_ref().unwrap().expose(), "cbrn_fromfile");
        assert_eq!(config.work_dir, PathBuf::from("/var/lib/coilbox-runner"));
        assert_eq!(
            config.limits,
            Limits {
                games: Some(Restriction::Only(vec!["Beyond All Reason".into()])),
                engines: Some(Restriction::Except(vec![
                    "105.1.1-2511-g747f18b BAR105".into()
                ])),
                max_duration: Some(3600),
                max_players: Some(8),
                max_content_bytes: Some(40_000_000_000),
            }
        );
        assert_eq!(
            config.content_dir(),
            PathBuf::from("/var/lib/coilbox-runner/content")
        );
    }

    #[test]
    fn the_environment_key_wins_and_is_never_printed() {
        let config = parse(GOOD, Some("cbah_fromenv")).unwrap();
        assert_eq!(config.key.as_ref().unwrap().expose(), "cbah_fromenv");
        assert!(!format!("{config:?}").contains("cbah_fromenv"));
        // An empty variable is no key, so the file's stands.
        let config = parse(GOOD, Some("  ")).unwrap();
        assert_eq!(config.key.unwrap().expose(), "cbrn_fromfile");
    }

    fn config_text(
        scheme: &str,
        host: &str,
        runner: &str,
        key: Option<&str>,
        rest: &str,
    ) -> String {
        let key = key.map(|k| format!("key = \"{k}\"\n")).unwrap_or_default();
        format!(
            "hub = \"{scheme}://{host}\"\nrunner = \"{runner}\"\n{key}work_dir = \"w\"\n{rest}\n"
        )
    }

    #[test]
    fn limits_and_the_key_are_optional() {
        let config = parse(
            &config_text("https", "hub.coilbox.org", "a", None, ""),
            None,
        )
        .unwrap();
        assert_eq!(config.limits, Limits::default());
        assert!(config.key().is_err());
    }

    fn with_limits(limits: &str) -> Result<Config, String> {
        let text = config_text(
            "https",
            "h.example",
            "a",
            None,
            &format!("[limits]\n{limits}"),
        );
        parse(&text, None)
    }

    #[test]
    fn what_the_hub_refuses_is_refused_here() {
        for bad in [
            "games = { only = [\"a\"], except = [\"b\"] }",
            "games = {}",
            "games = { only = [] }",
            "engines = { only = [\"\"] }",
            "max_duration = 0",
            "max_players = -1",
            "max_content_gb = 0",
            "unknown = 1",
        ] {
            assert!(with_limits(bad).is_err(), "{bad} should be refused");
        }
        let long = format!("games = {{ only = [\"{}\"] }}", "x".repeat(256));
        assert!(with_limits(&long).is_err());
        let fits = format!("games = {{ only = [\"{}\"] }}", "x".repeat(255));
        assert!(with_limits(&fits).is_ok());
        let many: Vec<String> = (0..101).map(|i| format!("\"g{i}\"")).collect();
        assert!(with_limits(&format!("games = {{ except = [{}] }}", many.join(","))).is_err());
        let hundred: Vec<String> = (0..100).map(|i| format!("\"g{i}\"")).collect();
        assert!(with_limits(&format!("games = {{ except = [{}] }}", hundred.join(","))).is_ok());
    }

    #[test]
    fn a_bad_name_key_or_hub_is_refused() {
        let check = |scheme: &str, host: &str, runner: &str, key: &str| {
            parse(&config_text(scheme, host, runner, Some(key), ""), None)
        };
        assert!(check("https", "h.example", "", "cbrn_x").is_err());
        assert!(check("https", "h.example", &"r".repeat(101), "cbrn_x").is_err());
        assert!(check("https", "h.example", "a\\u0007b", "cbrn_x").is_err());
        assert!(check("https", "h.example", "a", "token").is_err());
        assert!(check("http", "h.example", "a", "cbrn_x").is_err());
        assert!(check("http", "127.0.0.1:8000", "a", "cbrn_x").is_ok());
        assert!(check("https", "h.example", &"r".repeat(100), "cbah_x").is_ok());
    }
}
