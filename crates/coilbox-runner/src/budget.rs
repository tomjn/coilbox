//! The owner's disk budget for engines, games and maps.
//!
//! Each engine, game and map the runner fetches is listed in
//! `work_dir/content-usage.json` with the files it is and when a claim last
//! used it. After a claim, while the content folder is over the budget, the
//! least recently used item that no claim is using is deleted. A rapid game is
//! its packages, and once they go the pool files no package lists any more go
//! too.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::rapid;

const USAGE_FILE: &str = "content-usage.json";

/// The folders under the content folder that count against the budget.
const COUNTED: [&str; 5] = ["engine", "games", "maps", "packages", "pool"];

/// One engine, game or map.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    /// Its files and folders, relative to the content folder.
    pub paths: Vec<PathBuf>,
    /// When a claim last used it, in Unix seconds.
    pub last_used: u64,
}

/// Every item, by key: `engine:<version>`, `game:<name>` or `map:<name>`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub items: BTreeMap<String, Item>,
}

pub fn engine_key(version: &str) -> String {
    format!("engine:{version}")
}

pub fn game_key(name: &str) -> String {
    format!("game:{name}")
}

pub fn map_key(name: &str) -> String {
    format!("map:{name}")
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

impl Usage {
    pub fn load(work_dir: &Path) -> Self {
        std::fs::read(work_dir.join(USAGE_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, work_dir: &Path) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        rapid::write_atomically(&work_dir.join(USAGE_FILE), &bytes)
    }

    /// Note that `key` was used now, with its files when they are known. An
    /// item already listed keeps its files when `paths` is empty.
    pub fn touch(&mut self, key: &str, paths: Vec<PathBuf>) {
        let item = self.items.entry(key.to_string()).or_insert(Item {
            paths: Vec::new(),
            last_used: 0,
        });
        item.last_used = now();
        for path in paths {
            if !item.paths.contains(&path) {
                item.paths.push(path);
            }
        }
    }
}

/// Mark `key` as used now and save, saying why it could not save.
pub fn record(work_dir: &Path, key: &str, paths: Vec<PathBuf>) -> Result<(), String> {
    let mut usage = Usage::load(work_dir);
    usage.touch(key, paths);
    usage.save(work_dir)
}

/// The item to delete next: the least recently used that is not in use.
pub fn next_to_delete<'a>(usage: &'a Usage, in_use: &HashSet<String>) -> Option<&'a str> {
    usage
        .items
        .iter()
        .filter(|(key, _)| !in_use.contains(*key))
        .min_by(|a, b| a.1.last_used.cmp(&b.1.last_used).then(a.0.cmp(b.0)))
        .map(|(key, _)| key.as_str())
}

/// The bytes a file or folder takes.
pub fn size_of(path: &Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    std::fs::read_dir(path)
        .map(|dir| dir.flatten().map(|e| size_of(&e.path())).sum())
        .unwrap_or(0)
}

/// What the content folder's engines, games and maps take.
pub fn content_bytes(content: &Path) -> u64 {
    COUNTED.iter().map(|d| size_of(&content.join(d))).sum()
}

/// Delete least recently used items until the content folder fits `budget`,
/// never touching one in `in_use`. A file another remaining item also lists,
/// such as a package two games depend on, is kept. Answers what it deleted.
pub fn enforce(
    work_dir: &Path,
    content: &Path,
    budget: u64,
    in_use: &HashSet<String>,
) -> Vec<String> {
    let mut usage = Usage::load(work_dir);
    let mut deleted = Vec::new();
    while content_bytes(content) > budget {
        let Some(key) = next_to_delete(&usage, in_use).map(str::to_string) else {
            break;
        };
        let Some(item) = usage.items.remove(&key) else {
            break;
        };
        let still_listed: HashSet<&PathBuf> =
            usage.items.values().flat_map(|i| i.paths.iter()).collect();
        for path in &item.paths {
            if still_listed.contains(path) || path.components().count() == 0 {
                continue;
            }
            let full = content.join(path);
            let _ = if full.is_dir() {
                std::fs::remove_dir_all(&full)
            } else {
                std::fs::remove_file(&full)
            };
        }
        if key.starts_with("game:") {
            rapid::prune_pool(content);
        }
        deleted.push(key);
    }
    let _ = usage.save(work_dir);
    deleted
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item(last_used: u64, path: &str) -> Item {
        Item {
            paths: vec![PathBuf::from(path)],
            last_used,
        }
    }

    #[test]
    fn the_oldest_item_not_in_use_goes_first() {
        let mut usage = Usage::default();
        usage.items.insert(engine_key("a"), item(30, "engine/a"));
        usage.items.insert(map_key("b"), item(10, "maps/b.sd7"));
        usage
            .items
            .insert(game_key("c"), item(20, "packages/c.sdp"));

        assert_eq!(next_to_delete(&usage, &HashSet::new()), Some("map:b"));
        let in_use = HashSet::from([map_key("b")]);
        assert_eq!(next_to_delete(&usage, &in_use), Some("game:c"));
        let all = HashSet::from([map_key("b"), game_key("c"), engine_key("a")]);
        assert_eq!(next_to_delete(&usage, &all), None);
    }

    #[test]
    fn over_budget_deletes_until_it_fits_and_keeps_what_is_in_use() {
        let work = tempfile::tempdir().unwrap();
        let content = work.path().join("content");
        for (path, size) in [
            ("maps/old.sd7", 100),
            ("maps/new.sd7", 100),
            ("maps/busy.sd7", 100),
        ] {
            std::fs::create_dir_all(content.join(path).parent().unwrap()).unwrap();
            std::fs::write(content.join(path), vec![0u8; size]).unwrap();
        }
        let mut usage = Usage::default();
        usage.items.insert(map_key("old"), item(1, "maps/old.sd7"));
        usage
            .items
            .insert(map_key("busy"), item(0, "maps/busy.sd7"));
        usage.items.insert(map_key("new"), item(2, "maps/new.sd7"));
        usage.save(work.path()).unwrap();

        let deleted = enforce(
            work.path(),
            &content,
            150,
            &HashSet::from([map_key("busy")]),
        );

        assert_eq!(deleted, ["map:old", "map:new"]);
        assert!(content.join("maps/busy.sd7").exists());
        assert!(!content.join("maps/old.sd7").exists());
        assert_eq!(Usage::load(work.path()).items.len(), 1);
    }

    #[test]
    fn a_package_another_game_needs_is_kept() {
        let work = tempfile::tempdir().unwrap();
        let content = work.path().join("content");
        let shared = rapid::tests::install_fake(&content, &[("shared.lua", b"shared")]);
        let own = rapid::tests::install_fake(&content, &[("own.lua", b"own")]);
        let rel = |p: &Path| p.strip_prefix(&content).unwrap().to_path_buf();
        let mut usage = Usage::default();
        usage.items.insert(
            game_key("old"),
            Item {
                paths: vec![rel(&own), rel(&shared)],
                last_used: 1,
            },
        );
        usage
            .items
            .insert(game_key("new"), item(2, rel(&shared).to_str().unwrap()));
        usage.save(work.path()).unwrap();

        enforce(work.path(), &content, 0, &HashSet::from([game_key("new")]));

        assert!(!own.exists());
        assert!(shared.exists());
        let own_pool = content.join(rapid::pool_path(&crate::http::md5_hex(b"own")));
        assert!(!own_pool.exists(), "the game's pool files went with it");
    }

    #[test]
    fn touching_keeps_known_files_and_adds_new_ones() {
        let mut usage = Usage::default();
        usage.touch("map:a", vec![PathBuf::from("maps/a.sd7")]);
        usage.touch("map:a", Vec::new());
        assert_eq!(usage.items["map:a"].paths, [PathBuf::from("maps/a.sd7")]);
        assert!(usage.items["map:a"].last_used > 0);
    }
}
