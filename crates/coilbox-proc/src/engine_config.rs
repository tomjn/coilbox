//! The one settings file an engine or unitsync run may read while a content
//! folder is set to read only (issue #5896).
//!
//! The engine reads a `springsettings.cfg` in every data folder and rewrites
//! each it can (`ConfigHandlerImpl::FinalizeLoad`), so listing a read only
//! folder in `SPRING_DATADIR` is enough to change it. Told one file, with
//! `--config` or unitsync's `SetSpringConfigFile`, it reads no other. The file
//! named is the one it would have saved settings to anyway.

use std::path::{Path, PathBuf};

use super::{SaveFolders, DATADIR_SEP, ZEROK_LAUNCHER};

/// The player's documents folder, where a Windows engine saves.
static DOCUMENTS: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Set once, by the content plugin, which can ask the OS where it is.
pub fn set_documents_dir(dir: PathBuf) {
    let _ = DOCUMENTS.set(dir);
}

/// The environment the engine picks its write folder from.
#[derive(Default)]
struct EngineEnv {
    /// `SPRING_WRITEDIR` as coilbox inherited it.
    write_dir: Option<String>,
    /// `SPRING_ISOLATED` as coilbox inherited it.
    isolated: Option<String>,
    /// The folders under the player's home, in the engine's order.
    home_dirs: Vec<PathBuf>,
}

impl EngineEnv {
    fn current() -> Self {
        let var = |name: &str| std::env::var(name).ok();
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from);
        let home_dirs = if cfg!(windows) {
            let documents = DOCUMENTS
                .get()
                .cloned()
                .or_else(|| home.map(|h| h.join("Documents")));
            documents
                .map(|d| vec![d.join("My Games").join("Spring"), d.join("Spring")])
                .unwrap_or_default()
        } else {
            let config = match std::env::var_os("XDG_CONFIG_HOME") {
                Some(dir) if !dir.is_empty() => Some(PathBuf::from(dir)),
                _ => home.as_ref().map(|h| h.join(".config")),
            };
            config
                .map(|c| c.join("spring"))
                .into_iter()
                .chain(home.map(|h| h.join(".spring")))
                .collect()
        };
        EngineEnv {
            write_dir: var("SPRING_WRITEDIR"),
            isolated: var("SPRING_ISOLATED"),
            home_dirs,
        }
    }
}

/// The file to name as the only settings file of a run on `content_root` with
/// the engine in `engine_dir`, or `None` when no folder is read only and the run
/// may read what it usually does.
///
/// It is in the folder the engine saves into. A folder that is new to settings
/// takes `content_root`'s. Where that folder is itself read only, a copy of its
/// file in the folder downloads go to is named instead. A Zero-K install keeps
/// its own file whatever it is set to, see [`super::write_dir_env`].
pub fn exclusive_config(portable: bool, engine_dir: &Path, content_root: &Path) -> Option<PathBuf> {
    // Before the folders are locked, as it locks them itself.
    let told = super::write_dir_env(portable, content_root).map(|(_, dir)| PathBuf::from(dir));
    let sources = super::SAVE_SOURCES.get();
    let folders = super::SAVE_FOLDERS
        .read()
        .unwrap_or_else(|e| e.into_inner());
    exclusive_config_in(
        &folders,
        sources.and_then(|(chosen, _)| chosen()).as_deref(),
        sources.map(|(_, own)| own.as_path()),
        told.unwrap_or_else(|| {
            predicted_write_dir(&EngineEnv::current(), portable, engine_dir, content_root)
        }),
        content_root,
    )
}

fn exclusive_config_in(
    folders: &SaveFolders,
    chosen: Option<&str>,
    own: Option<&Path>,
    write_dir: PathBuf,
    content_root: &Path,
) -> Option<PathBuf> {
    if folders.read_only.is_empty() {
        return None;
    }
    let real = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let target = real(&write_dir);
    let package_own = folders
        .own_content
        .as_deref()
        .map(real)
        .filter(|own| target.starts_with(own));
    let kept = !write_dir.join(ZEROK_LAUNCHER).is_file()
        && folders.read_only.iter().map(|r| real(r)).any(|r| {
            target.starts_with(&r)
                && !package_own
                    .as_ref()
                    .is_some_and(|own| *own != r && own.starts_with(&r))
        });
    let (dir, settings_from) = if kept {
        (super::other_dir(folders, chosen, own)?, write_dir.as_path())
    } else {
        (write_dir.clone(), content_root)
    };
    // A failure leaves the engine to start with its default settings, or to
    // report that it cannot write the file.
    let _ = super::seed_settings(&dir, settings_from);
    Some(dir.join("springsettings.cfg"))
}

/// The folders an engine in `engine_dir` reads settings from when it is not told
/// one file, whichever of them exist. `datadir` is the `SPRING_DATADIR` it gets.
///
/// The folder it saves into is among them, and its settings win over the others'.
pub fn settings_dirs(
    portable: bool,
    engine_dir: &Path,
    content_root: &Path,
    datadir: &str,
) -> Vec<PathBuf> {
    let told = super::write_dir_env(portable, content_root).map(|(_, dir)| PathBuf::from(dir));
    let mut dirs: Vec<PathBuf> = told.into_iter().collect();
    dirs.extend(own_dirs(&EngineEnv::current(), portable, engine_dir));
    // Where `AddShareDirs` and `AddEtcDirs` look.
    dirs.push(engine_dir.to_path_buf());
    if cfg!(unix) && !portable {
        dirs.push(PathBuf::from("/etc/spring"));
        let listed = std::fs::read_to_string("/etc/spring/datadir").unwrap_or_default();
        dirs.extend(listed.lines().flat_map(split_dirs));
    }
    dirs.extend(split_dirs(datadir));
    dirs
}

/// The folders in a list like `SPRING_DATADIR`.
fn split_dirs(list: &str) -> impl Iterator<Item = PathBuf> + '_ {
    list.split(DATADIR_SEP)
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
}

/// The folder an engine in `engine_dir` saves into when coilbox names none:
/// the first it can write to, in the order of `DataDirLocater::LocateDataDirs`.
/// `content_root` is the first of coilbox's `SPRING_DATADIR`, which the engine
/// ranks behind its own folders.
fn predicted_write_dir(
    env: &EngineEnv,
    portable: bool,
    engine_dir: &Path,
    content_root: &Path,
) -> PathBuf {
    own_dirs(env, portable, engine_dir)
        .into_iter()
        .find(|dir| is_usable(dir))
        .unwrap_or_else(|| content_root.to_path_buf())
}

/// The folders an engine uses before the ones in `SPRING_DATADIR`.
fn own_dirs(env: &EngineEnv, portable: bool, engine_dir: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = env
        .write_dir
        .iter()
        .flat_map(|list| split_dirs(list))
        .collect();
    // A portable coilbox isolates the engine to its own folder.
    let isolated = match (&env.isolated, portable) {
        (_, true) => Some(engine_dir.to_path_buf()),
        (Some(dir), false) if !dir.is_empty() => Some(PathBuf::from(dir)),
        (None, false) if !engine_dir.join("isolated.txt").is_file() => None,
        _ => Some(engine_dir.to_path_buf()),
    };
    match isolated {
        Some(dir) => dirs.push(dir),
        None => {
            if is_portable_engine(engine_dir) {
                dirs.extend(portable_dirs(engine_dir));
            }
            dirs.extend(env.home_dirs.iter().cloned());
        }
    }
    dirs
}

/// The engine's `IsPortableMode`: a settings file beside the binaries, in a
/// folder it can write to.
fn is_portable_engine(dir: &Path) -> bool {
    let (program, library) = if cfg!(windows) {
        ("spring.exe", "unitsync.dll")
    } else if cfg!(target_os = "macos") {
        ("spring", "libunitsync.dylib")
    } else {
        ("spring", "libunitsync.so")
    };
    dir.join(program).is_file()
        && dir.join(library).is_file()
        && dir.join("springsettings.cfg").is_file()
        && is_usable(dir)
}

/// The engine's `AddPortableDir`: the folder above first, when it holds several
/// engines beside their content.
fn portable_dirs(engine_dir: &Path) -> Vec<PathBuf> {
    let above = engine_dir.parent().filter(|parent| {
        ["maps", "games", "engines"]
            .iter()
            .all(|name| parent.join(name).is_dir())
    });
    above
        .into_iter()
        .chain([engine_dir])
        .map(Path::to_path_buf)
        .collect()
}

/// Whether the engine would take `dir` as its write folder. It creates one that
/// is missing.
fn is_usable(dir: &Path) -> bool {
    match std::fs::metadata(dir) {
        Ok(meta) => meta.is_dir() && is_writable(dir, &meta),
        Err(_) => true,
    }
}

#[cfg(not(windows))]
fn is_writable(_dir: &Path, meta: &std::fs::Metadata) -> bool {
    !meta.permissions().readonly()
}

/// Windows says nothing useful about a folder's permissions, so this tries it,
/// as the engine does.
#[cfg(windows)]
fn is_writable(dir: &Path, _meta: &std::fs::Metadata) -> bool {
    let probe = dir.join("__coilbox_write_test");
    let made = std::fs::File::create(&probe).is_ok();
    let _ = std::fs::remove_file(&probe);
    made
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A read only folder, a writable one, an engine folder and two home
    /// folders, under `at`.
    fn folders(at: &Path) -> SaveFolders {
        for name in ["bar", "one", "engine", "config", "dot"] {
            std::fs::create_dir_all(at.join(name)).unwrap();
        }
        SaveFolders {
            read_only: vec![at.join("bar")],
            writable: vec![("one".into(), at.join("one"))],
            ..Default::default()
        }
    }

    fn env(at: &Path) -> EngineEnv {
        EngineEnv {
            home_dirs: vec![at.join("config"), at.join("dot")],
            ..EngineEnv::default()
        }
    }

    fn predicted(env: &EngineEnv, portable: bool, at: &Path) -> PathBuf {
        predicted_write_dir(env, portable, &at.join("engine"), &at.join("one"))
    }

    #[test]
    fn an_engine_saves_into_the_first_home_folder_or_its_own_when_it_must() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        folders(at);
        assert_eq!(predicted(&env(at), false, at), at.join("config"));
        assert_eq!(predicted(&env(at), true, at), at.join("engine"));
        std::fs::write(at.join("engine").join("isolated.txt"), "").unwrap();
        assert_eq!(predicted(&env(at), false, at), at.join("engine"));
    }

    #[test]
    fn what_the_player_set_in_the_environment_comes_first() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        folders(at);
        let mut told = env(at);
        told.write_dir = Some(at.join("dot").display().to_string());
        assert_eq!(predicted(&told, false, at), at.join("dot"));
        told.write_dir = None;
        told.isolated = Some(at.join("dot").display().to_string());
        assert_eq!(predicted(&told, false, at), at.join("dot"));
    }

    #[test]
    fn an_engine_with_settings_beside_it_saves_there() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        folders(at);
        let engine = at.join("engine");
        for name in [
            "spring",
            "spring.exe",
            "libunitsync.dylib",
            "libunitsync.so",
            "unitsync.dll",
            "springsettings.cfg",
        ] {
            std::fs::write(engine.join(name), "").unwrap();
        }
        assert_eq!(predicted(&env(at), false, at), engine);
    }

    fn named(f: &SaveFolders, write_dir: PathBuf, at: &Path) -> Option<PathBuf> {
        exclusive_config_in(f, None, None, write_dir, &at.join("engine"))
    }

    #[test]
    fn a_read_only_folder_listed_names_the_engines_own_settings_file() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        let f = folders(at);
        let file = at.join("config").join("springsettings.cfg");
        std::fs::write(at.join("engine").join("springsettings.cfg"), "A = 1\n").unwrap();
        assert_eq!(named(&f, at.join("config"), at), Some(file.clone()));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "A = 1\n");

        std::fs::write(&file, "A = 2\n").unwrap();
        named(&f, at.join("config"), at);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "A = 2\n");
    }

    #[test]
    fn with_no_read_only_folder_no_file_is_named() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        let mut f = folders(at);
        f.read_only.clear();
        assert_eq!(named(&f, at.join("config"), at), None);
    }

    #[test]
    fn a_read_only_write_folder_is_read_from_a_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        let mut f = folders(at);
        f.read_only.push(at.join("config"));
        std::fs::write(at.join("config").join("springsettings.cfg"), "A = 1\n").unwrap();
        let file = at.join("one").join("springsettings.cfg");
        assert_eq!(named(&f, at.join("config"), at), Some(file.clone()));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "A = 1\n");

        std::fs::write(at.join("config").join("Zero-K.exe"), "").unwrap();
        assert_eq!(
            named(&f, at.join("config"), at),
            Some(at.join("config").join("springsettings.cfg"))
        );
    }

    #[test]
    fn a_portable_installs_own_folder_is_not_kept_from_the_engine() {
        let tmp = tempfile::tempdir().unwrap();
        let at = tmp.path();
        let mut f = folders(at);
        f.read_only = vec![at.to_path_buf()];
        f.own_content = Some(at.join("one"));
        let dir = at.join("one");
        assert_eq!(
            named(&f, dir.clone(), at),
            Some(dir.join("springsettings.cfg"))
        );
    }
}
