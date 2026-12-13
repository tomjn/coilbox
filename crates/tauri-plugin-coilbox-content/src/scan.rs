//! Filesystem inspection of a candidate root: validation (is it a Spring data
//! root?), cheap content counts, and engine discovery. No binaries are executed
//! here — engine *version* identity is folder-derived; running the binary is a
//! separate explicit step (`engine.rs`).

use crate::model::{Engine, RootCounts, RootKind};
use std::path::{Path, PathBuf};

const ENGINE_BINARIES: &[&str] = &[
    "spring",
    "spring.exe",
    "spring-headless",
    "spring-headless.exe",
];

const MAP_GAME_EXTS: &[&str] = &[".sd7", ".sdz", ".sdd"];

/// First spring binary found directly inside `dir`, if any.
pub(crate) fn spring_binary_in(dir: &Path) -> Option<PathBuf> {
    ENGINE_BINARIES
        .iter()
        .map(|name| dir.join(name))
        .find(|p| p.is_file())
}

/// A basecontent marker indicating a portable/all-in-one install.
fn has_basecontent(dir: &Path) -> bool {
    dir.join("springsettings.cfg").is_file()
        || dir.join("base").is_dir()
        || [
            "libunitsync.dll",
            "unitsync.dll",
            "libunitsync.so",
            "unitsync.so",
        ]
        .iter()
        .any(|n| dir.join(n).is_file())
}

/// True if `engine/` holds at least one (one- or two-level) dir with a binary.
fn engine_dir_has_install(root: &Path) -> bool {
    let engine = root.join("engine");
    let Ok(rd) = std::fs::read_dir(&engine) else {
        return false;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        if spring_binary_in(&p).is_some() {
            return true;
        }
        if let Ok(inner) = std::fs::read_dir(&p) {
            for sub in inner.flatten() {
                let sp = sub.path();
                if sp.is_dir() && spring_binary_in(&sp).is_some() {
                    return true;
                }
            }
        }
    }
    false
}

/// Classify `path`. Returns `None` if it is not a recognizable Spring root.
/// Data-root signals take precedence over the portable shape.
pub fn classify(path: &Path) -> Option<RootKind> {
    if !path.is_dir() {
        return None;
    }
    let has_data_layout = engine_dir_has_install(path)
        || path.join("games").is_dir()
        || path.join("maps").is_dir()
        || (path.join("pool").is_dir() && path.join("packages").is_dir())
        || path.join("rapid").is_dir();
    if has_data_layout {
        return Some(RootKind::Data);
    }
    // Portable / isolation: a spring binary + basecontent in the folder itself.
    if spring_binary_in(path).is_some() && has_basecontent(path) {
        return Some(RootKind::Portable);
    }
    // An engine's write folder that has recorded replays but holds no content of
    // its own, as the new Beyond All Reason client's can.
    if path.join("demos").is_dir() && path.join("springsettings.cfg").is_file() {
        return Some(RootKind::Data);
    }
    None
}

/// Count archives by extension in `dir`, by filename only (no per-entry stat).
fn count_with_ext(dir: &Path, exts: &[&str]) -> u32 {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return 0;
    };
    rd.flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            exts.iter().any(|ext| name.ends_with(ext))
        })
        .count() as u32
}

/// Content counts for a root. `pool/` is deliberately never enumerated (it holds
/// thousands of content-addressed `.gz` blobs — a perf trap and not user-facing).
pub fn counts(root: &Path, engines: u32) -> RootCounts {
    RootCounts {
        games: count_with_ext(&root.join("games"), MAP_GAME_EXTS),
        maps: count_with_ext(&root.join("maps"), MAP_GAME_EXTS),
        packages: count_with_ext(&root.join("packages"), &[".sdp"]),
        engines,
    }
}

fn file_name(p: &Path) -> String {
    p.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn make_engine(
    root: &Path,
    dir: &Path,
    bin: &Path,
    platform: Option<String>,
    version: String,
) -> Engine {
    Engine {
        id: crate::hash_id(&[
            root.to_string_lossy().as_ref(),
            dir.to_string_lossy().as_ref(),
        ]),
        root_path: crate::display_path(root),
        path: crate::display_path(dir),
        executable: crate::display_path(bin),
        platform,
        version,
        sync_version: None,
        verified_at: None,
        verified_binary: None,
    }
}

/// Every installed engine's own directory under `root`, paired with the platform
/// folder it sits in (`None` when it doesn't sit in one): the
/// `engine/<platform>/<version>/` and flatter `engine/<version>/` layouts, plus a
/// single-folder/portable install where the binary sits directly in the root.
///
/// Separate from [`discover_engines`] because these directories matter beyond the
/// engine list: an engine directory is its own write dir under Portable Mode, so
/// it holds the files the engine writes (`demo.rs` reads replays out of them).
pub fn engine_dirs(root: &Path) -> Vec<(PathBuf, Option<String>)> {
    let mut out = Vec::new();
    let engine = root.join("engine");
    if let Ok(rd) = std::fs::read_dir(&engine) {
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_dir() {
                continue;
            }
            if spring_binary_in(&p).is_some() {
                // engine/<version>/
                out.push((p, None));
                continue;
            }
            // engine/<platform>/<version>/
            let platform = file_name(&p);
            if let Ok(inner) = std::fs::read_dir(&p) {
                for sub in inner.flatten() {
                    let sp = sub.path();
                    if sp.is_dir() && spring_binary_in(&sp).is_some() {
                        out.push((sp, Some(platform.clone())));
                    }
                }
            }
        }
    }
    // Portable single-folder install: binary in the root itself.
    if spring_binary_in(root).is_some() {
        out.push((root.to_path_buf(), None));
    }
    out
}

/// Discover engines under `root`: the `engine/<platform>/<version>/` (and the
/// flatter `engine/<version>/`) layout, plus a single-folder/portable install
/// where the binary sits directly in the root.
pub fn discover_engines(root: &Path) -> Vec<Engine> {
    engine_dirs(root)
        .into_iter()
        .filter_map(|(dir, platform)| {
            let bin = spring_binary_in(&dir)?;
            let name = file_name(&dir);
            // A dot-prefixed directory name is never a real engine version, it's
            // the naming convention for a hidden directory. It shows up here for
            // the single-folder/portable case when `dir` is the data root itself
            // and that root happens to be the default `.spring` data directory
            // (issue #1334, an exported setup pack carried the literal `.spring`
            // as its engine version). Leave `version` empty rather than exporting
            // a bogus label. A real value is filled in once the engine is
            // verified (`sync_version`).
            let version = if name.starts_with('.') {
                String::new()
            } else {
                name
            };
            Some(make_engine(root, &dir, &bin, platform, version))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("content_scan_test_{name}"));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    /// A directory whose own name starts with a dot, standing in for the
    /// default `.spring` data root (issue #1334).
    fn dot_tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(".content_scan_test_{name}"));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn unrelated_folder_is_not_a_root() {
        let d = tmp("plain");
        fs::create_dir_all(d.join("random")).unwrap();
        assert!(classify(&d).is_none());
    }

    /// The new Beyond All Reason client's write folder before it holds any
    /// content of its own: the engine's settings and the replays it recorded.
    #[test]
    fn engine_write_folder_holding_only_replays_is_a_data_root() {
        let d = tmp("replays_only");
        fs::create_dir_all(d.join("demos")).unwrap();
        assert!(classify(&d).is_none(), "a folder named demos is not enough");
        fs::write(d.join("springsettings.cfg"), "").unwrap();
        assert_eq!(classify(&d), Some(RootKind::Data));
    }

    #[test]
    fn data_root_detected_via_maps() {
        let d = tmp("data");
        fs::create_dir_all(d.join("maps")).unwrap();
        fs::write(d.join("maps").join("a.sd7"), b"x").unwrap();
        fs::write(d.join("maps").join("b.sdz"), b"x").unwrap();
        fs::create_dir_all(d.join("packages")).unwrap();
        fs::write(d.join("packages").join("h.sdp"), b"x").unwrap();
        assert_eq!(classify(&d), Some(RootKind::Data));
        let c = counts(&d, 0);
        assert_eq!(c.maps, 2);
        assert_eq!(c.packages, 1);
    }

    #[test]
    fn portable_install_detected() {
        let d = tmp("portable");
        fs::write(d.join("spring"), b"#!/bin/true").unwrap();
        fs::write(d.join("springsettings.cfg"), b"").unwrap();
        assert_eq!(classify(&d), Some(RootKind::Portable));
        // and the binary in the root is discovered as an engine
        let engines = discover_engines(&d);
        assert_eq!(engines.len(), 1);
    }

    #[test]
    fn portable_install_in_dot_named_root_has_no_bogus_version() {
        // Reproduces issue #1334: a portable install placed directly inside the
        // default `.spring` data directory used to surface its own dot-prefixed
        // name as the engine "version", which then leaked into an exported setup
        // pack. The engine is still discovered, but its version is left empty
        // rather than the leaked directory name.
        let d = dot_tmp("portable_dotdir");
        fs::write(d.join("spring"), b"#!/bin/true").unwrap();
        fs::write(d.join("springsettings.cfg"), b"").unwrap();
        let engines = discover_engines(&d);
        assert_eq!(engines.len(), 1);
        assert_eq!(engines[0].version, "");
        assert_ne!(engines[0].version, ".spring");
    }

    #[test]
    fn lone_binary_without_basecontent_is_not_a_root() {
        let d = tmp("lonebin");
        fs::write(d.join("spring"), b"x").unwrap();
        assert!(classify(&d).is_none());
    }

    #[test]
    fn engines_discovered_two_level_and_one_level() {
        let d = tmp("engines");
        // engine/<platform>/<version>/spring
        let two = d.join("engine").join("linux64").join("105.0");
        fs::create_dir_all(&two).unwrap();
        fs::write(two.join("spring"), b"x").unwrap();
        // engine/<version>/spring  (flatter)
        let one = d.join("engine").join("104.0");
        fs::create_dir_all(&one).unwrap();
        fs::write(one.join("spring-headless"), b"x").unwrap();
        let engines = discover_engines(&d);
        assert_eq!(engines.len(), 2);
        let two_level = engines.iter().find(|e| e.version == "105.0").unwrap();
        assert_eq!(two_level.platform.as_deref(), Some("linux64"));
        let one_level = engines.iter().find(|e| e.version == "104.0").unwrap();
        assert_eq!(one_level.platform, None);
        // engine/ presence makes it a valid data root
        assert_eq!(classify(&d), Some(RootKind::Data));
    }
}
