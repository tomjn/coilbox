//! Portable-mode path resolution for Coilbox.
//!
//! Coilbox is normally a single per-user install: every plugin stores its state
//! under the OS `app_data_dir()` / `app_cache_dir()`, keyed off the bundle id
//! `com.tomjn.coilbox`. That's fine for one install, but a game can *ship* coilbox
//! inside its package, and two installs sharing the same bundle id would share the
//! same per-user storage and stomp on each other.
//!
//! Portable mode fixes that: when a `.coilbox` folder holding a `profile.json`
//! sits next to the executable, coilbox uses it for *all* of its own storage
//! ([`data_dir`] → `.coilbox/data`, [`cache_dir`] → `.coilbox/cache`) instead of
//! the global per-user dirs. The whole package is then self-contained and can't
//! touch a player's normal install.
//!
//! The `profile.json` requirement (not just the folder) matters because the
//! Windows installer now tucks its sidecars into `.coilbox`, so the folder alone
//! exists for ordinary installs too. A distribution's `.coilbox/profile.json` is
//! what marks a package as portable. Absent that file, everything behaves exactly
//! as before.
//!
//! A debug build can also be pointed at a portable folder elsewhere with
//! `COILBOX_DEV_PORTABLE_ROOT`, see [`DEV_ROOT_VAR`].
//!
//! Detection is lazy + memoized, so there's nothing to wire up in `main()`.

use std::ffi::OsString;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};

use tauri::{AppHandle, Manager, Runtime};

/// The directory coilbox is "next to" — the anchor for portable detection and for
/// resolving relative content roots.
///
/// Usually `current_exe().parent()`. Two platform wrinkles:
///
/// - **Linux AppImage:** an AppImage mounts itself at a throwaway temp path, so
///   `current_exe()` points *inside the mount* (`/tmp/.mount_XXXX/usr/bin/coilbox`),
///   not next to the `.AppImage` file the user actually placed. The runtime exposes
///   the real file path in the `APPIMAGE` env var; when present we anchor on its
///   parent so a `.coilbox` folder beside the AppImage is found. Absent everywhere
///   but a running AppImage.
/// - **macOS:** the executable lives inside `Foo.app/Contents/MacOS/`, so if any
///   ancestor is a `.app` bundle we return the bundle's *parent* — the folder the
///   user sees the app in, where `.coilbox` would naturally sit beside it. Inert off
///   macOS (no `.app` ancestors).
fn app_dir_from_exe(exe: Option<&Path>, appimage: Option<&Path>) -> Option<PathBuf> {
    if let Some(appimage) = appimage {
        return appimage.parent().map(Path::to_path_buf);
    }
    let dir = exe?.parent()?;
    if let Some(bundle) = dir
        .ancestors()
        .find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("app")))
    {
        if let Some(parent) = bundle.parent() {
            return Some(parent.to_path_buf());
        }
    }
    Some(dir.to_path_buf())
}

/// Names a folder to use as the portable root in a debug build, so a developer's
/// test profile can live outside cargo's output folder. It must be an absolute
/// path to a folder holding a `profile.json`. Release builds ignore it.
pub const DEV_ROOT_VAR: &str = "COILBOX_DEV_PORTABLE_ROOT";

/// Pure core of [`dev_root`]: the folder `env` names under [`DEV_ROOT_VAR`], in a
/// debug build, when it holds a `profile.json`.
fn dev_root_in(
    debug: bool,
    env: impl FnOnce(&str) -> Option<OsString>,
    is_file: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    if !debug {
        return None;
    }
    let dir = PathBuf::from(env(DEV_ROOT_VAR)?);
    (dir.is_absolute() && is_file(&dir.join("profile.json"))).then_some(dir)
}

/// The dev override of the portable root, if one is in force. Memoized.
fn dev_root() -> Option<PathBuf> {
    static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();
    ROOT.get_or_init(|| {
        dev_root_in(
            cfg!(debug_assertions),
            |name| std::env::var_os(name),
            |p| p.is_file(),
        )
    })
    .clone()
}

/// The app anchor directory (see [`app_dir_from_exe`]). Memoized; `None` only if the
/// executable path can't be resolved.
///
/// Under [`DEV_ROOT_VAR`] it is the override folder itself, so the content a
/// portable install keeps beside the app goes there and not into cargo's output
/// folder.
pub fn app_dir() -> Option<PathBuf> {
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| {
        if let Some(root) = dev_root() {
            return Some(root);
        }
        let appimage = std::env::var_os("APPIMAGE").map(PathBuf::from);
        let exe = std::env::current_exe().ok();
        app_dir_from_exe(exe.as_deref(), appimage.as_deref())
    })
    .clone()
}

/// Pure core of [`portable_root`]: `<app_dir>/.coilbox` when it exists as a dir AND
/// contains a `profile.json` file. The folder alone is no longer sufficient — the
/// Windows installer puts sidecars in `.coilbox` on every install, so `profile.json`
/// is the specific portable-mode marker.
fn portable_root_in(
    app_dir: &Path,
    is_dir: impl Fn(&Path) -> bool,
    is_file: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let candidate = app_dir.join(".coilbox");
    if is_dir(&candidate) && is_file(&candidate.join("profile.json")) {
        Some(candidate)
    } else {
        None
    }
}

/// `Some(<app_dir>/.coilbox)` when that folder exists next to the app and holds a
/// `profile.json` — i.e. we're running in portable mode. A debug build returns the
/// [`DEV_ROOT_VAR`] folder instead when that is set and valid. Memoized (resolved
/// once at first use).
pub fn portable_root() -> Option<PathBuf> {
    static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();
    ROOT.get_or_init(|| {
        dev_root()
            .or_else(|| portable_root_in(app_dir().as_deref()?, |p| p.is_dir(), |p| p.is_file()))
    })
    .clone()
}

/// Whether coilbox is running self-contained in a `.coilbox` folder.
pub fn is_portable() -> bool {
    portable_root().is_some()
}

/// Base directory for coilbox's own persisted state/config: `.coilbox/data` in
/// portable mode, otherwise the OS per-user `app_data_dir()`.
pub fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(root) = portable_root() {
        return Ok(root.join("data"));
    }
    app.path()
        .app_data_dir()
        .map_err(|e| format!("could not resolve app data dir: {e}"))
}

/// Where the app's user settings are stored: the `string -> string` map behind the
/// frame's `useSetting`, written by `app_settings_save` in `src-tauri/src/settings.rs`
/// and read back at boot by `src/settings-storage.ts`.
///
/// Named here rather than in the crate that writes it because it is nobody's plugin
/// file. The hub reads it to find out whether the user has agreed to asset uploads
/// (`crates/tauri-plugin-coilbox-hub/src/consent.rs`), and a reader and a writer
/// disagreeing about the path would be a setting that silently never takes effect.
/// The `uberstress` segment is history: the store used to belong to that plugin
/// (issue #2436 moved the commands to the app), and renaming it would strip every
/// existing install of its settings.
pub fn settings_file<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("uberstress").join("settings.json"))
}

/// Base directory for coilbox's caches: `.coilbox/cache` in portable mode, otherwise
/// the OS per-user `app_cache_dir()`.
pub fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(root) = portable_root() {
        return Ok(root.join("cache"));
    }
    app.path()
        .app_cache_dir()
        .map_err(|e| format!("could not resolve app cache dir: {e}"))
}

/// Pure core of [`resource_dir`]: the executable's folder when cargo built it
/// there, which a `.cargo-lock` file marks, else Tauri's answer.
fn resource_dir_in(
    exe_dir: Option<&Path>,
    tauri: impl FnOnce() -> Option<PathBuf>,
    is_file: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    match exe_dir {
        Some(dir) if is_file(&dir.join(".cargo-lock")) => Some(dir.to_path_buf()),
        _ => tauri(),
    }
}

/// The folder holding the bundled resources from `bundle.resources` in
/// `tauri.conf.json`. Use this rather than Tauri's `resource_dir()`.
///
/// For a `bun tauri dev` build the resources sit beside the binary in cargo's
/// output folder. Tauri only looks there when a parent folder is named `target`,
/// after resolving links. A target folder elsewhere, such as mbx's cache or a
/// worktree's own `CARGO_TARGET_DIR`, fails that test and every resource goes
/// missing. Cargo's `.cargo-lock` file marks the folder whatever it is called.
pub fn resource_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok();
    resource_dir_in(
        exe.as_deref().and_then(Path::parent),
        || app.path().resource_dir().ok(),
        |p| p.is_file(),
    )
}

/// Pure core of [`bundle_dir`]: `<root>/content` when that is a directory.
fn bundle_dir_in(root: Option<&Path>, is_dir: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    let dir = root?.join("content");
    is_dir(&dir).then_some(dir)
}

/// The folder a distribution bundles game content in: `.coilbox/content`, when
/// running portable and the folder exists.
///
/// It is a read-only extra content root, searched after the player's own. It is
/// not [`data_dir`], which is coilbox's own state, and it is never where anything
/// is written. See [`refuse_read_only`].
pub fn bundle_dir() -> Option<PathBuf> {
    bundle_dir_in(portable_root().as_deref(), |p| p.is_dir())
}

/// The folder name of [`own_content_dir`]. Not `spring`, which is what an
/// engine's binary is called in an app folder that holds one.
pub const OWN_CONTENT_DIR: &str = "spring-data";

/// Where a portable install keeps a content folder of its own,
/// `<app_dir>/spring-data`, when running portable. It stands in for the OS
/// standard folder, and need not exist yet.
pub fn own_content_dir() -> Option<PathBuf> {
    portable_root()?;
    Some(app_dir()?.join(OWN_CONTENT_DIR))
}

/// `path` with links resolved, for a path that may not exist yet. The deepest
/// part that exists is resolved and the rest is put back on the end, so a file
/// about to be created compares the same way as the folder it will sit in.
fn resolve_existing(path: &Path) -> PathBuf {
    let mut rest = Vec::new();
    let mut at = path;
    loop {
        if let Ok(canon) = std::fs::canonicalize(at) {
            return rest.iter().rev().fold(canon, |p, part| p.join(part));
        }
        match (at.parent(), at.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name.to_os_string());
                at = parent;
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Content folders the player has set to read only, published by the content
/// plugin whenever its roots change.
static READ_ONLY_ROOTS: RwLock<Vec<PathBuf>> = RwLock::new(Vec::new());

/// Publish the content folders coilbox must not write into, replacing the
/// previous list. The content plugin calls this on every persist and load.
pub fn set_read_only_roots(roots: Vec<PathBuf>) {
    if let Ok(mut guard) = READ_ONLY_ROOTS.write() {
        *guard = roots;
    }
}

/// Pure core of [`refuse_read_only`], with the bundle folder, the read only
/// roots and [`own_content_dir`] passed in.
///
/// A read only root above `own` does not cover it. A distribution bundles
/// content by making the app folder read only, and the player's downloads still
/// need somewhere to go inside the package.
fn refuse_in(
    path: &Path,
    bundle: Option<&Path>,
    roots: &[PathBuf],
    own: Option<&Path>,
) -> Result<(), String> {
    let target = resolve_existing(path);
    if let Some(bundle) = bundle {
        if target.starts_with(resolve_existing(bundle)) {
            return Err(format!(
                "{} is part of the content this distribution bundles, and coilbox does not write into it.",
                path.display()
            ));
        }
    }
    let own = own
        .map(resolve_existing)
        .filter(|own| target.starts_with(own));
    if roots.iter().map(|root| resolve_existing(root)).any(|root| {
        target.starts_with(&root)
            && !own
                .as_ref()
                .is_some_and(|own| *own != root && own.starts_with(&root))
    }) {
        return Err(format!(
            "{} is in a content folder set to read only in coilbox.",
            path.display()
        ));
    }
    Ok(())
}

/// Refuse a write, delete or install aimed inside the distribution's bundled
/// content folder or a content folder the player set to read only. Every
/// command that writes into a game or a content root calls this, so those
/// folders stay as they are whether or not the player's file system would
/// allow the write.
pub fn refuse_read_only(path: &Path) -> Result<(), String> {
    let roots = READ_ONLY_ROOTS
        .read()
        .map(|g| g.clone())
        .unwrap_or_default();
    refuse_in(
        path,
        bundle_dir().as_deref(),
        &roots,
        own_content_dir().as_deref(),
    )
}

/// Reject anything that could escape a resolved root: absolute paths, a Windows
/// drive/root prefix, or any `..` component. Only plain forward-relative paths pass.
/// Shared by the profile/campaign plugins and the `coilbox://` asset protocol so the
/// path-traversal guard is defined once.
pub fn is_safe_rel(rel: &Path) -> bool {
    rel.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
        && !rel.as_os_str().is_empty()
}

/// Ids used verbatim as directory/file names (campaign ids, asset-protocol path
/// segments) must be free of path syntax and safe on every filesystem: `[A-Za-z0-9-]+`.
pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Write `bytes` to `path` so that a write that fails part way leaves what was
/// there before. The bytes go to a file beside `path` and are renamed over it, so
/// `path` holds either the old file or the whole new one, never a cut short file.
/// Any number of writes can run at once, each with its own temporary file.
///
/// The folder must exist. Nothing is left beside `path` when this fails.
pub fn write_replacing(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    replace_with(path, |file| file.write_all(bytes))
}

/// [`write_replacing`] with the writing handed in, so a test can fail it part way.
fn replace_with(
    path: &Path,
    write: impl FnOnce(&mut std::fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let (partial, mut file) = new_beside(path)?;
    write(&mut file)
        .and_then(|()| file.sync_all())
        .and_then(|()| {
            // Windows does not rename an open file.
            drop(file);
            std::fs::rename(&partial, path)
        })
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&partial);
        })
}

/// Make a new empty file beside `path`, to be written and then renamed over it.
///
/// A folder can come from a stranger, with a link where a file is about to be written.
/// Nothing that is there already is opened, so a link is never followed, and the rename
/// replaces a link at `path` rather than the file it leads to.
pub fn new_beside(path: &Path) -> std::io::Result<(PathBuf, std::fs::File)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "the path has no file name",
        )
    })?;
    loop {
        let mut partial_name = OsString::from(".");
        partial_name.push(name);
        partial_name.push(format!(
            ".{}.{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let partial = path.with_file_name(partial_name);
        match std::fs::File::create_new(&partial) {
            Ok(file) => return Ok((partial, file)),
            // Left by a run that had this process id, or put there. The next number is
            // tried.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
}

/// Guess a MIME type from a file extension, covering the media a distribution can
/// ship: images, audio, video and web fonts. Anything unknown falls back to a
/// generic binary type. Shared by `profile_asset` (data URIs) and the `coilbox://`
/// protocol (streamed responses) so both agree on content types.
pub fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        // Images
        Some("webp") => "image/webp",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        // Most of a legacy game's unit textures are `.bmp`, and a webview will
        // not decode one served as an octet stream.
        Some("bmp") => "image/bmp",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        // Audio
        Some("ogg" | "oga") => "audio/ogg",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        Some("opus") => "audio/opus",
        Some("m4a") => "audio/mp4",
        // Video
        Some("mp4") => "video/mp4",
        Some("webm") => "video/webm",
        Some("mov") => "video/quicktime",
        Some("ogv") => "video/ogg",
        // Fonts (profile CSS @font-face)
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        // A model the unitsync worker flattened into the texture cache, which
        // the webview fetches rather than taking over the IPC bridge (#1684).
        Some("json") => "application/json",
        // A skin's panels and pages (issue #5798). A module script is refused
        // unless it is served with a JavaScript type.
        Some("html") => "text/html;charset=utf-8",
        Some("js" | "mjs") => "text/javascript;charset=utf-8",
        Some("css") => "text/css;charset=utf-8",
        Some("md") => "text/markdown;charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn is_safe_rel_accepts_forward_paths_only() {
        assert!(is_safe_rel(Path::new("images/x.jpg")));
        assert!(!is_safe_rel(Path::new("")));
        assert!(!is_safe_rel(Path::new("../x.jpg")));
        assert!(!is_safe_rel(Path::new("/abs.jpg")));
        assert!(!is_safe_rel(Path::new("a/../b.jpg")));
    }

    #[test]
    fn bundle_dir_is_the_content_folder_when_it_exists() {
        let root = Path::new("/pkg/.coilbox");
        assert_eq!(
            bundle_dir_in(Some(root), |_| true),
            Some(PathBuf::from("/pkg/.coilbox/content"))
        );
        assert_eq!(bundle_dir_in(Some(root), |_| false), None);
        assert_eq!(bundle_dir_in(None, |_| true), None);
    }

    /// A dev build in a target folder not named `target`, such as mbx's cache,
    /// still finds the resources cargo copied beside it.
    #[test]
    fn resource_dir_is_cargo_s_output_folder_wherever_it_is() {
        let exe_dir = Path::new("/cache/mbx/targets/v1/abc/debug");
        assert_eq!(
            resource_dir_in(
                Some(exe_dir),
                || None,
                |p| p == Path::new("/cache/mbx/targets/v1/abc/debug/.cargo-lock")
            ),
            Some(exe_dir.to_path_buf())
        );
    }

    /// An installed app has no `.cargo-lock`, so Tauri's answer stands.
    #[test]
    fn resource_dir_is_tauri_s_outside_a_cargo_build() {
        let tauri = || {
            Some(PathBuf::from(
                "/Applications/Coilbox.app/Contents/Resources",
            ))
        };
        assert_eq!(
            resource_dir_in(
                Some(Path::new("/Applications/Coilbox.app/Contents/MacOS")),
                tauri,
                |_| false
            ),
            tauri()
        );
        assert_eq!(resource_dir_in(None, tauri, |_| true), tauri());
    }

    #[test]
    fn refuse_in_blocks_the_bundle_and_everything_under_it() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("content");
        std::fs::create_dir_all(bundle.join("games")).unwrap();
        assert!(refuse_in(&bundle, Some(&bundle), &[], None).is_err());
        assert!(refuse_in(&bundle.join("games/x.sdd"), Some(&bundle), &[], None).is_err());
        // A sibling whose name merely starts the same way is not inside it.
        assert!(refuse_in(&tmp.path().join("content-other"), Some(&bundle), &[], None).is_ok());
        assert!(refuse_in(tmp.path(), Some(&bundle), &[], None).is_ok());
        assert!(refuse_in(&bundle, None, &[], None).is_ok());
    }

    #[test]
    fn refuse_in_blocks_a_read_only_root_and_what_is_under_it() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Zero-K");
        std::fs::create_dir_all(root.join("games")).unwrap();
        let roots = vec![root.clone()];
        let err = refuse_in(&root.join("games"), None, &roots, None).unwrap_err();
        assert!(err.contains("read only"));
        // A file that does not exist yet is judged by the folder it will sit in.
        assert!(refuse_in(&root.join("games/new.sdz"), None, &roots, None).is_err());
        assert!(refuse_in(&root.join("not/yet/there.sdz"), None, &roots, None).is_err());
    }

    #[test]
    fn refuse_in_allows_a_sibling_sharing_a_prefix_with_a_read_only_root() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Zero-K");
        let sibling = tmp.path().join("Zero-K2");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();
        assert!(refuse_in(&sibling.join("games"), None, &[root], None).is_ok());
    }

    #[test]
    fn refuse_in_still_blocks_the_bundle_beside_read_only_roots() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("content");
        let root = tmp.path().join("Zero-K");
        std::fs::create_dir_all(&bundle).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        let err = refuse_in(&bundle, Some(&bundle), &[root], None).unwrap_err();
        assert!(err.contains("bundles"));
    }

    #[test]
    fn refuse_in_allows_everything_with_no_bundle_and_no_roots() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(refuse_in(tmp.path(), None, &[], None).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn refuse_in_sees_through_a_link_into_the_bundle() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("content");
        std::fs::create_dir_all(bundle.join("maps")).unwrap();
        let link = tmp.path().join("elsewhere");
        std::os::unix::fs::symlink(bundle.join("maps"), &link).unwrap();
        assert!(refuse_in(&link, Some(&bundle), &[], None).is_err());
    }

    #[test]
    fn valid_id_charset() {
        assert!(valid_id("Camp-01"));
        assert!(!valid_id(""));
        assert!(!valid_id("a/b"));
        assert!(!valid_id("../etc"));
        assert!(!valid_id("café"));
    }

    #[test]
    fn mime_covers_media_and_fonts() {
        assert_eq!(mime_for(Path::new("a.mp4")), "video/mp4");
        assert_eq!(mime_for(Path::new("a.OGG")), "audio/ogg");
        assert_eq!(mime_for(Path::new("a.woff2")), "font/woff2");
        assert_eq!(mime_for(Path::new("a.png")), "image/png");
        assert_eq!(mime_for(Path::new("a.bmp")), "image/bmp");
        assert_eq!(
            mime_for(Path::new("a.mjs")),
            "text/javascript;charset=utf-8"
        );
        assert_eq!(mime_for(Path::new("a.html")), "text/html;charset=utf-8");
        assert_eq!(mime_for(Path::new("a.xyz")), "application/octet-stream");
    }

    #[test]
    fn app_dir_is_exe_parent_on_plain_layout() {
        let exe = Path::new("/opt/games/SplinterFaction/coilbox");
        assert_eq!(
            app_dir_from_exe(Some(exe), None),
            Some(PathBuf::from("/opt/games/SplinterFaction"))
        );
    }

    #[test]
    fn app_dir_escapes_macos_bundle() {
        let exe = Path::new("/Applications/Coilbox.app/Contents/MacOS/coilbox");
        // `.coilbox` should sit beside the bundle, not inside Contents/MacOS.
        assert_eq!(
            app_dir_from_exe(Some(exe), None),
            Some(PathBuf::from("/Applications"))
        );
    }

    #[test]
    fn app_dir_prefers_appimage_parent_over_exe_mount() {
        // Inside an AppImage, current_exe() points into the throwaway mount; the
        // real file (and any `.coilbox` beside it) lives at $APPIMAGE.
        let exe = Path::new("/tmp/.mount_abc12/usr/bin/coilbox");
        let appimage = Path::new("/home/player/SplinterFaction/coilbox.AppImage");
        assert_eq!(
            app_dir_from_exe(Some(exe), Some(appimage)),
            Some(PathBuf::from("/home/player/SplinterFaction"))
        );
    }

    #[test]
    fn portable_root_present_when_dir_and_profile_exist() {
        let base = Path::new("/pkg");
        let root = portable_root_in(
            base,
            |p| p == Path::new("/pkg/.coilbox"),
            |p| p == Path::new("/pkg/.coilbox/profile.json"),
        );
        assert_eq!(root, Some(PathBuf::from("/pkg/.coilbox")));
    }

    #[test]
    fn portable_root_absent_when_dir_missing() {
        let base = Path::new("/pkg");
        assert_eq!(portable_root_in(base, |_| false, |_| true), None);
    }

    #[test]
    fn portable_root_absent_when_profile_missing() {
        // A `.coilbox` folder without `profile.json` (e.g. a normal Windows install
        // whose sidecars live there) is NOT portable.
        let base = Path::new("/pkg");
        let root = portable_root_in(base, |p| p == Path::new("/pkg/.coilbox"), |_| false);
        assert_eq!(root, None);
    }

    /// An absolute folder on every platform.
    fn dev_folder() -> PathBuf {
        std::env::temp_dir().join("coilbox-dev")
    }

    fn dev_env(name: &str) -> Option<OsString> {
        (name == DEV_ROOT_VAR).then(|| dev_folder().into_os_string())
    }

    #[test]
    fn dev_root_is_the_named_folder_when_it_holds_a_profile() {
        let profile = dev_folder().join("profile.json");
        assert_eq!(
            dev_root_in(true, dev_env, |p| p == profile),
            Some(dev_folder())
        );
    }

    #[test]
    fn dev_root_absent_without_a_profile() {
        assert_eq!(dev_root_in(true, dev_env, |_| false), None);
    }

    #[test]
    fn dev_root_absent_when_unset_empty_or_relative() {
        assert_eq!(dev_root_in(true, |_| None, |_| true), None);
        assert_eq!(dev_root_in(true, |_| Some("".into()), |_| true), None);
        assert_eq!(dev_root_in(true, |_| Some("dev".into()), |_| true), None);
    }

    #[test]
    fn dev_root_ignored_in_a_release_build() {
        assert_eq!(dev_root_in(false, dev_env, |_| true), None);
    }

    #[test]
    fn a_read_only_app_folder_does_not_cover_the_own_content_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path().to_path_buf();
        let own = app.join(OWN_CONTENT_DIR);
        let roots = [app.clone()];
        let refused = |path: &Path| refuse_in(path, None, &roots, Some(&own)).is_err();
        assert!(!refused(&own));
        assert!(!refused(&own.join("games/a.sdz")));
        assert!(refused(&app.join("games/a.sdz")));
        assert!(refused(&app.join("spring-data-2/a.sdz")));
        // The player's own choice about that folder, or one inside it, stands.
        let locked = [app.clone(), own.clone()];
        assert!(refuse_in(&own.join("a"), None, &locked, Some(&own)).is_err());
        let inner = [own.join("games")];
        assert!(refuse_in(&own.join("games/a"), None, &inner, Some(&own)).is_err());
    }

    fn folder_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn write_replacing_puts_the_new_bytes_in_place_and_leaves_nothing_beside_them() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clip.png");
        write_replacing(&path, b"first").unwrap();
        write_replacing(&path, b"second").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"second");
        assert_eq!(folder_names(tmp.path()), ["clip.png"]);
    }

    #[test]
    fn a_write_that_fails_part_way_leaves_the_earlier_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clip.png");
        std::fs::write(&path, b"earlier").unwrap();
        let failed = replace_with(&path, |file| {
            file.write_all(b"half of the new")?;
            Err(std::io::Error::other("disk full"))
        });
        assert!(failed.is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"earlier");
        assert_eq!(folder_names(tmp.path()), ["clip.png"]);
    }

    #[test]
    fn a_rename_that_fails_leaves_nothing_beside_the_target() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder with something in it cannot be renamed over by a file.
        let path = tmp.path().join("clip.png");
        std::fs::create_dir(&path).unwrap();
        std::fs::write(path.join("inside"), b"x").unwrap();
        assert!(write_replacing(&path, b"new").is_err());
        assert_eq!(folder_names(tmp.path()), ["clip.png"]);
    }

    #[test]
    fn writes_at_the_same_time_do_not_share_a_temporary_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("clip.png");
        std::thread::scope(|scope| {
            for n in 0..8u8 {
                let path = &path;
                scope.spawn(move || write_replacing(path, &[n; 4096]).unwrap());
            }
        });
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 4096);
        assert!(bytes.iter().all(|b| *b == bytes[0]));
        assert_eq!(folder_names(tmp.path()), ["clip.png"]);
    }
}
