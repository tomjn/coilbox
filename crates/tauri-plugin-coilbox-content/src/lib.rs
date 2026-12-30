//! content plugin (Rust half). Discovers Spring/Recoil **data roots** (content
//! folders) and the **engines** inside them — both auto-detected from standard
//! per-OS locations and manually added via a folder picker. The persisted
//! `state.json` (under app-data) is the authoritative store and the cross-plugin
//! read API: other plugins can call `content_state_load` / `content_list_engines`
//! to find where content lives without re-implementing detection.
//!
//! An engine's folder name is only a label. Its *version* is what the binary
//! reports, read once at startup and on `content_verify_engine` (bounded by a
//! timeout), recorded against that binary, and never read during listing.
//! Results use the [`CliResult`] envelope, matching every other picoframe plugin.

mod archives;
mod bar_install;
mod blueprints;
mod branding;
mod build_tree_export;
mod bundle;
mod caches;
mod container_file;
mod demo;
mod duplicates;
mod engine;
#[cfg(all(test, unix))]
mod indoor_spike;
#[cfg(all(test, unix))]
mod indoor_window;
mod install3do;
mod keybinds;
mod launchers;
mod metrics;
mod model;
mod path_validity;
mod paths;
mod player_widgets;
#[cfg(all(test, unix))]
mod point_overlays;
mod rapid_pool;
mod savegame;
mod scan;
mod settings_backup;
mod startboxes;
mod stats;
mod stats_watcher;
mod steam;
mod storage;
mod unit_check;
mod widget;
mod widget_add;
mod widget_check;
mod widget_fetch;
mod widget_remove;
mod widget_update;

use model::{
    load_store, save_store, ContentRoot, ContentState, Engine, ReadOnlyOverride, RootCounts,
    RootKind, RootSource, StoreFile, UserRoot, SCHEMA_VERSION,
};
use paths::{candidate_roots, current_os, BaseDirs, Candidate, Os};
use picoframe_core::CliResult;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

const VERIFY_TIMEOUT: Duration = Duration::from_secs(20);

/// Held across each read, change and write of the store that records a verified
/// engine, so two verifications finishing together cannot lose one another's
/// answer.
static VERIFY_STORE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The size and modified time of an engine binary, as the identity a verified
/// version belongs to. None when the file cannot be read.
fn binary_fingerprint(executable: &Path) -> Option<String> {
    let meta = std::fs::metadata(executable).ok()?;
    let modified = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis();
    Some(format!("{}:{modified}", meta.len()))
}

/// Give freshly discovered engines the versions their binaries already
/// reported. Discovery only knows a folder name, which is not a version, so
/// without this every load forgot what had been verified and every screen that
/// needs a version had to run the engine again.
///
/// A version follows its binary, not its folder. It is carried over only when
/// the file at that path is still the one that was asked.
fn carry_verified(previous: &[Engine], fresh: &mut [Engine]) {
    for e in fresh.iter_mut().filter(|e| e.sync_version.is_none()) {
        let Some(p) = previous
            .iter()
            .find(|p| p.executable == e.executable && p.sync_version.is_some())
        else {
            continue;
        };
        if p.verified_binary.is_none()
            || p.verified_binary != binary_fingerprint(Path::new(&e.executable))
        {
            continue;
        }
        e.sync_version = p.sync_version.clone();
        e.verified_at = p.verified_at;
        e.verified_binary = p.verified_binary.clone();
    }
}

fn all_engines(state: &ContentState) -> Vec<Engine> {
    state.roots.iter().flat_map(|r| r.engines.clone()).collect()
}

// ---- small shared helpers (used by scan.rs too) ----------------------------

/// Stable short id from string parts.
pub(crate) fn hash_id(parts: &[&str]) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    for p in parts {
        p.hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

/// Display form of a path, stripping the Windows `\\?\` verbatim prefix that
/// `canonicalize` produces (we keep canonical paths for dedupe keys, not display).
pub(crate) fn display_path(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    #[cfg(windows)]
    {
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return stripped.to_string();
        }
    }
    s
}

/// Canonical path for dedupe keys; falls back to the raw path when it can't be
/// canonicalized (e.g. it doesn't exist — such candidates are invalid anyway).
fn canonical(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

/// Resolve a *stored* user-root path to an absolute path before it's canonicalized.
/// Absolute paths pass through; a **relative** stored path is a portable root,
/// resolved against the app directory ([`coilbox_portable::app_dir`]) so a shipped
/// package keeps working after it's moved. Falls back to the raw relative path only
/// when the app dir can't be resolved (it then fails validation like any bad path).
fn resolve_stored(p: &str) -> PathBuf {
    let path = Path::new(p);
    if path.is_absolute() {
        return path.to_path_buf();
    }
    match coilbox_portable::app_dir() {
        Some(base) => base.join(path),
        None => path.to_path_buf(),
    }
}

/// Given a canonical absolute root and whether the caller asked for a portable
/// root, decide how to *store* it: relative to the app dir (portable) or absolute.
/// In portable mode (`.coilbox` present) roots under the app dir are relativized
/// automatically; an explicit `portable` request for a folder outside the app dir
/// is an error (there's nothing stable to make it relative to).
fn stored_root_path(portable: bool, canon: &Path) -> Result<String, String> {
    if portable || coilbox_portable::is_portable() {
        if let Some(base) = coilbox_portable::app_dir() {
            if let Ok(rel) = canon.strip_prefix(canonical(&base)) {
                let s = display_path(rel);
                return Ok(if s.is_empty() { ".".into() } else { s });
            }
        }
        if portable {
            return Err(
                "Portable roots must live inside the app folder (next to the \
                        coilbox executable)."
                    .into(),
            );
        }
    }
    Ok(display_path(canon))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn store_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("content")
        .join("state.json"))
}

/// A folder named by a variable. A relative or empty value is ignored: the XDG
/// spec says to, and nobody else's working directory is known here.
fn env_dir(var: &str) -> Option<PathBuf> {
    std::env::var_os(var)
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

/// Gather real filesystem anchors from the environment + tauri path APIs.
fn base_dirs<R: Runtime>(app: &AppHandle<R>, include_zerok: bool) -> BaseDirs {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    let documents = app
        .path()
        .document_dir()
        .ok()
        .or_else(|| home.as_ref().map(|h| h.join("Documents")));
    let local_data = app.path().local_data_dir().ok();
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| home.as_ref().map(|h| h.join(".config")));
    let spring_datadir = std::env::var_os("SPRING_DATADIR")
        .map(|v| std::env::split_paths(&v).collect())
        .unwrap_or_default();
    let mut base = BaseDirs {
        home,
        documents,
        local_data,
        config,
        program_data: std::env::var_os("ProgramData").map(PathBuf::from),
        program_files: std::env::var_os("ProgramFiles").map(PathBuf::from),
        program_files_x86: std::env::var_os("ProgramFiles(x86)").map(PathBuf::from),
        spring_writedir: std::env::var_os("SPRING_WRITEDIR").map(PathBuf::from),
        spring_datadir,
        include_zerok,
        steam_libraries: Vec::new(),
        xdg_state_home: env_dir("XDG_STATE_HOME"),
        xdg_data_home: env_dir("XDG_DATA_HOME"),
        app_data: env_dir("APPDATA"),
        bar_assets_path: env_dir("BAR_ASSETS_PATH"),
        bar_state_path: env_dir("BAR_STATE_PATH"),
        bar_install_dirs: bar_install::install_dirs(steam::registry_string),
    };
    // Only the Zero-K probe uses these, and finding them costs a few file reads
    // plus a registry lookup on Windows, so leave them empty when it is off.
    if include_zerok {
        base.steam_libraries = steam::library_dirs(current_os(), &base);
    }
    base
}

// ---- root assembly ---------------------------------------------------------

/// Accumulator while merging candidate origins + user roots before scanning.
struct Acc {
    canon: PathBuf,
    origins: Vec<String>,
    source: RootSource,
    label: Option<String>,
    forced: bool,
    /// Stored as a relative (portable) path — surfaced as `ContentRoot.portable`.
    portable: bool,
    /// The distribution's bundled content folder — surfaced as `ContentRoot.bundled`.
    bundled: bool,
    /// Effective read only flag, surfaced as `ContentRoot.read_only`.
    read_only: bool,
}

/// Whether `canon` is the distribution's bundled content folder.
fn is_bundle(canon: &Path) -> bool {
    coilbox_portable::bundle_dir().is_some_and(|b| canonical(&b) == canon)
}

fn build_root(a: Acc, with_counts: bool, now: u64) -> ContentRoot {
    let exists = a.canon.is_dir();
    let kind_opt = if exists {
        scan::classify(&a.canon)
    } else {
        None
    };
    // A bundled engine is never run where it sits: it is copied into the
    // player's own folder first (see `bundle.rs`), so none is listed here.
    let engines = if exists && !a.bundled {
        scan::discover_engines(&a.canon)
    } else {
        Vec::new()
    };
    let counts = if exists && with_counts {
        scan::counts(&a.canon, engines.len() as u32)
    } else {
        RootCounts {
            engines: engines.len() as u32,
            ..Default::default()
        }
    };
    ContentRoot {
        id: hash_id(&[a.canon.to_string_lossy().as_ref()]),
        path: display_path(&a.canon),
        source: a.source,
        kind: kind_opt.unwrap_or(RootKind::Data),
        label: a.label,
        origins: a.origins,
        exists,
        valid: kind_opt.is_some() || a.forced,
        portable: a.portable,
        bundled: a.bundled,
        read_only: a.read_only,
        forced: if a.forced { Some(true) } else { None },
        counts,
        engines,
        last_scanned_at: Some(now),
    }
}

/// The app dir to seed a self-contained content root at when running portable,
/// else `None`. A portable install keeps all content beside the binary, so this is
/// the single anchor both `compute_state` and `content_candidates` use to suppress
/// OS-wide auto-discovery.
fn portable_seed_dir() -> Option<PathBuf> {
    coilbox_portable::is_portable()
        .then(coilbox_portable::app_dir)
        .flatten()
}

/// Build the auto-discovered accumulators before manual roots are merged in.
///
/// In portable mode the app is fully self-contained: OS-wide auto-discovery is
/// skipped entirely and a single root is seeded at the app dir (where game content
/// sits beside the binary). It's `forced` so a freshly shipped, still-empty package
/// keeps a writable root, and `portable` so it's stored relative to the app dir.
/// Otherwise the candidate list is merged, deduped by canonical path.
fn auto_accs(portable_app_dir: Option<PathBuf>, candidates: Vec<Candidate>) -> Vec<Acc> {
    if let Some(app_dir) = portable_app_dir {
        return vec![Acc {
            canon: canonical(&app_dir),
            origins: vec!["portable".into()],
            source: RootSource::Auto,
            label: None,
            forced: true,
            portable: true,
            bundled: false,
            read_only: false,
        }];
    }
    let mut accs: Vec<Acc> = Vec::new();
    for c in candidates {
        let canon = canonical(&c.path);
        match accs.iter_mut().find(|a| a.canon == canon) {
            Some(a) => {
                if !a.origins.contains(&c.origin) {
                    a.origins.push(c.origin);
                }
            }
            None => accs.push(Acc {
                canon,
                origins: vec![c.origin],
                source: RootSource::Auto,
                label: None,
                forced: false,
                portable: false,
                bundled: false,
                read_only: false,
            }),
        }
    }
    accs
}

/// Add the distribution's bundled content folder as the last root, or mark the
/// root already at that path as bundled.
///
/// Last matters. `publish_roots` keeps this order, and the engine and unitsync
/// read data directories in the order given, keeping the first archive of each
/// file name they meet. So the player's own folder wins over the bundle, and a
/// newer game they download is the one used.
fn add_bundle_acc(accs: &mut Vec<Acc>, bundle: Option<PathBuf>) {
    let Some(bundle) = bundle else {
        return;
    };
    let canon = canonical(&bundle);
    if let Some(i) = accs.iter().position(|a| a.canon == canon) {
        let mut a = accs.remove(i);
        a.bundled = true;
        a.read_only = true;
        accs.push(a);
        return;
    }
    accs.push(Acc {
        canon,
        origins: vec!["bundled".into()],
        source: RootSource::Auto,
        label: None,
        forced: false,
        portable: true,
        bundled: true,
        read_only: true,
    });
}

/// The core rescan: merge auto candidates with the user's manual roots, scan each,
/// and drop auto roots that don't validate (manual roots are always kept so the
/// user can see/remove them).
fn compute_state<R: Runtime>(
    app: &AppHandle<R>,
    store: &StoreFile,
    with_counts: bool,
    include_zerok: bool,
) -> ContentState {
    let base = base_dirs(app, include_zerok);
    // Portable installs are fully self-contained: skip OS-wide auto-discovery and
    // seed a single root at the app dir (game content sits beside the binary). A
    // user can still add extra roots by hand below.
    let mut accs = auto_accs(portable_seed_dir(), candidate_roots(current_os(), &base));

    for u in &store.user_roots {
        // A manual root stored as an absolute path from a different OS (e.g. a
        // shared portable `.coilbox/data` copied cross-machine) can never resolve
        // here, drop it rather than track a permanently-dead entry (issue #524).
        if path_validity::is_foreign_absolute(&u.path) {
            continue;
        }
        let canon = canonical(&resolve_stored(&u.path));
        let portable = Path::new(&u.path).is_relative();
        match accs.iter_mut().find(|a| a.canon == canon) {
            Some(a) => {
                a.source = RootSource::Manual;
                if u.label.is_some() {
                    a.label = u.label.clone();
                }
                a.forced = u.forced;
                a.portable = portable;
                if !a.origins.iter().any(|o| o == "manual") {
                    a.origins.push("manual".into());
                }
            }
            None => accs.push(Acc {
                canon,
                origins: vec!["manual".into()],
                source: RootSource::Manual,
                label: u.label.clone(),
                forced: u.forced,
                portable,
                bundled: false,
                read_only: false,
            }),
        }
    }
    add_bundle_acc(&mut accs, coilbox_portable::bundle_dir());

    let now = now_ms();
    for a in accs.iter_mut() {
        a.read_only = effective_read_only(
            &a.origins,
            a.bundled,
            override_for(&store.read_only, &a.canon),
        );
    }
    let mut roots: Vec<ContentRoot> = accs
        .into_iter()
        .map(|a| build_root(a, with_counts, now))
        .collect();
    // Keep valid roots and every manual root; drop auto candidates that exist but
    // aren't recognizable Spring roots (noise).
    roots.retain(|r| r.valid || matches!(r.source, RootSource::Manual));

    ContentState {
        schema_version: SCHEMA_VERSION,
        roots,
        last_scan_at: Some(now),
    }
}

/// Whether the saved state lists a Zero-K folder. Adding, removing or
/// recreating a folder rebuilds the state, which has to look for Zero-K again
/// or that folder drops out of it.
fn has_zerok_root(store: &StoreFile) -> bool {
    store.snapshot.as_ref().is_some_and(|s| {
        s.roots
            .iter()
            .any(|r| r.origins.iter().any(|o| o == "zerok"))
    })
}

/// The player's override for the folder at `canon`, matched by canonical path
/// the way user roots are.
fn override_for(overrides: &[ReadOnlyOverride], canon: &Path) -> Option<bool> {
    overrides
        .iter()
        .find(|o| canonical(&resolve_stored(&o.path)) == canon)
        .map(|o| o.read_only)
}

/// A root's read only value. The bundled folder always is. Otherwise the
/// player's override wins, and without one a Zero-K Steam install or a Beyond
/// All Reason folder is.
fn effective_read_only(origins: &[String], bundled: bool, over: Option<bool>) -> bool {
    bundled
        || over.unwrap_or_else(|| {
            origins
                .iter()
                .any(|o| matches!(o.as_str(), "zerok" | "bar" | "bar-assets"))
        })
}

/// Drop saved origins that detection on `os` no longer gives. macOS has no
/// `bar` candidate, but an older coilbox labelled `~/.spring` with it, and a
/// snapshot keeps its origins until a rescan.
fn drop_stale_origins(os: paths::Os, origins: &mut Vec<String>) {
    if os == paths::Os::Mac {
        origins.retain(|o| o != "bar");
    }
}

/// The default `effective_read_only` gives a root with no override.
fn default_read_only(r: &ContentRoot) -> bool {
    effective_read_only(&r.origins, r.bundled, None)
}

/// Re-derive every root's read only flag from its origins and the overrides.
/// A snapshot written before the flag existed, or before an override changed,
/// reads back with the value it was saved with otherwise.
fn apply_read_only(roots: &mut [ContentRoot], overrides: &[ReadOnlyOverride]) {
    for r in roots.iter_mut() {
        let canon = canonical(Path::new(&r.path));
        r.read_only = effective_read_only(&r.origins, r.bundled, override_for(overrides, &canon));
    }
}

/// The folders an engine may and may not save into. `package` is a portable
/// coilbox's own folder, which it saves inside of when a folder there is
/// writable, the way downloads do (`healWriteRoot` in
/// `src/downloads/writeRoot.ts`).
fn save_folders(state: &ContentState, package: Option<&Path>) -> coilbox_proc::SaveFolders {
    let mut writable: Vec<&ContentRoot> = state
        .roots
        .iter()
        .filter(|r| r.exists && !r.read_only)
        .collect();
    if let Some(package) = package {
        let inside = |r: &&ContentRoot| Path::new(&r.path).starts_with(package);
        if writable.iter().any(inside) {
            writable.retain(inside);
            writable.sort_by_key(|r| !r.portable);
        }
    }
    coilbox_proc::SaveFolders {
        own_content: package.map(|p| p.join(coilbox_portable::OWN_CONTENT_DIR)),
        read_only: state
            .roots
            .iter()
            .filter(|r| r.read_only)
            .map(|r| PathBuf::from(&r.path))
            .collect(),
        writable: writable
            .iter()
            .map(|r| (r.id.clone(), PathBuf::from(&r.path)))
            .collect(),
    }
}

/// The id of the folder the player has downloads go to, from the settings
/// file's text. The frame stores each setting as a string of JSON.
fn download_choice(settings_json: Option<&str>) -> Option<String> {
    let settings: serde_json::Value = serde_json::from_str(settings_json?).ok()?;
    let config = settings.get("downloads.config")?.as_str()?;
    let config: serde_json::Value = serde_json::from_str(config).ok()?;
    Some(config.get("writeRootId")?.as_str()?.to_string())
}

/// Tell the plugins that start an engine or a unitsync worker which content
/// folders exist, so either one sees them all. Runs wherever a state is about to
/// reach the frontend, which is before the frontend can ask for a scan of it.
fn publish_roots(state: &ContentState) {
    coilbox_proc::set_content_roots(
        state
            .roots
            .iter()
            .filter(|r| r.exists && r.valid)
            .map(|r| r.path.clone())
            .collect(),
    );
    let package = coilbox_portable::is_portable()
        .then(coilbox_portable::app_dir)
        .flatten();
    coilbox_proc::set_save_folders(save_folders(state, package.as_deref()));
    coilbox_portable::set_read_only_roots(
        state
            .roots
            .iter()
            .filter(|r| r.read_only)
            .map(|r| canonical(Path::new(&r.path)))
            .collect(),
    );
}

/// Persist `state` as the snapshot in `store` and write it out.
///
/// Whatever rebuilt `state` found its engines by folder, so the versions the
/// outgoing snapshot held are carried into it first.
fn persist(path: &Path, mut store: StoreFile, state: &mut ContentState) -> Result<(), String> {
    if let Some(previous) = store.snapshot.as_ref().map(all_engines) {
        for r in state.roots.iter_mut() {
            carry_verified(&previous, &mut r.engines);
        }
    }
    publish_roots(state);
    store.schema_version = SCHEMA_VERSION;
    store.snapshot = Some(state.clone());
    save_store(path, &store)
}

/// Re-derive the filesystem-dependent fields of a cached snapshot without a full
/// rescan. The snapshot freezes `exists` / `valid` / `engines` at scan time, but a
/// content folder or engine can be deleted between runs, so any read that gates UI
/// (first-run setup, engine-download buttons) must re-check disk, or it acts on
/// stale truth. Cheap: re-stats each root and re-scans only the `engine/` layout,
/// deliberately skipping the content-count walk (those counts self-correct on the
/// next explicit rescan). Not persisted, a read must stay read-only.
///
/// A root whose path is an absolute path from a different OS (a Windows path in a
/// state.json copied onto macOS/Linux, or the reverse) is dropped outright. It can
/// never exist here, and offering it as a recreate-this-folder manual root would
/// try to create a garbage, literally-named folder (issue #524).
fn refresh_against_disk(state: ContentState) -> ContentState {
    let ContentState {
        schema_version,
        roots,
        last_scan_at,
    } = state;
    let mut roots: Vec<ContentRoot> = roots
        .into_iter()
        .filter(|r| !path_validity::is_foreign_absolute(&r.path))
        .map(|mut r| {
            let canon = canonical(Path::new(&r.path));
            let exists = canon.is_dir();
            let forced = r.forced == Some(true);
            let kind = if exists { scan::classify(&canon) } else { None };
            let mut engines = if exists && !r.bundled {
                scan::discover_engines(&canon)
            } else {
                Vec::new()
            };
            carry_verified(&r.engines, &mut engines);
            drop_stale_origins(current_os(), &mut r.origins);
            r.exists = exists;
            // `forced` means valid even with no recognizable Spring layout, not
            // valid even though the folder is gone. A forced root whose directory
            // has vanished (deleted, or copied from another machine) must not
            // report itself as usable.
            r.valid = exists && (kind.is_some() || forced);
            if let Some(k) = kind {
                r.kind = k;
            }
            if exists {
                r.counts.engines = engines.len() as u32;
            } else {
                // Folder gone: zero counts so nothing reports a stale total.
                r.counts = RootCounts::default();
            }
            r.engines = engines;
            r
        })
        .collect();
    // Mirror compute_state: keep valid roots and every manual root (so a vanished
    // manual root stays visible and recreatable); drop auto roots that no longer
    // validate (noise).
    roots.retain(|r| r.valid || matches!(r.source, RootSource::Manual));
    ContentState {
        schema_version,
        roots,
        last_scan_at,
    }
}

/// Make sure a portable install's own root (the app dir) is present in `roots`,
/// re-derived fresh from the current machine's portable anchor rather than trusted
/// from whatever the snapshot says. `content_state_load` only refreshes existing
/// snapshot entries against disk. It never re-runs auto-discovery the way a rescan
/// does, so a snapshot copied from another machine or OS (a shared portable
/// `.coilbox/data` folder) can leave portable installs with zero usable roots even
/// though the real folder sits right next to the executable (issue #524). Not
/// persisted, mirrors `refresh_against_disk`'s read-only contract. An explicit
/// rescan writes the seeded root for real, exactly like a first run does.
fn ensure_portable_seed(roots: Vec<ContentRoot>) -> Vec<ContentRoot> {
    ensure_bundle_last_in(
        ensure_portable_seed_in(roots, portable_seed_dir()),
        coilbox_portable::bundle_dir(),
    )
}

/// Make sure the bundled content folder is listed, and listed last, on a read.
/// The same job [`ensure_portable_seed_in`] does for the app dir, for the same
/// reason: a snapshot can predate the bundle, or come from another machine. A
/// bundle with nothing Spring would recognise is left out, as a rescan would.
fn ensure_bundle_last_in(roots: Vec<ContentRoot>, bundle: Option<PathBuf>) -> Vec<ContentRoot> {
    let mut roots = roots;
    if let Some(bundle) = bundle {
        let canon = canonical(&bundle);
        if !roots.iter().any(|r| canonical(Path::new(&r.path)) == canon) {
            let mut accs = Vec::new();
            add_bundle_acc(&mut accs, Some(bundle));
            let root = build_root(accs.remove(0), false, now_ms());
            if root.valid {
                roots.push(root);
            }
        }
    }
    let (mut own, bundled): (Vec<_>, Vec<_>) = roots.into_iter().partition(|r| !r.bundled);
    own.extend(bundled);
    own
}

/// Pure core of [`ensure_portable_seed`], taking the portable app dir explicitly
/// (mirrors [`auto_accs`]) so it's unit-testable without a real `.coilbox` folder
/// next to the test binary.
fn ensure_portable_seed_in(
    mut roots: Vec<ContentRoot>,
    portable_app_dir: Option<PathBuf>,
) -> Vec<ContentRoot> {
    let Some(app_dir) = portable_app_dir else {
        return roots;
    };
    let canon = canonical(&app_dir);
    if roots.iter().any(|r| canonical(Path::new(&r.path)) == canon) {
        return roots;
    }
    let acc = Acc {
        canon,
        origins: vec!["portable".into()],
        source: RootSource::Auto,
        label: None,
        forced: true,
        portable: true,
        bundled: false,
        read_only: false,
    };
    roots.push(build_root(acc, false, now_ms()));
    roots
}

// ---- commands --------------------------------------------------------------

/// The folder a portable install looks at: the app dir it seeds, and the folder
/// of its own that it offers to create, which stands in for the OS standard one.
fn portable_candidates(app_dir: PathBuf) -> Vec<Candidate> {
    let own = canonical(&app_dir).join(coilbox_portable::OWN_CONTENT_DIR);
    vec![
        Candidate {
            path: app_dir,
            origin: "portable".into(),
        },
        Candidate {
            path: own,
            origin: "prd-default".into(),
        },
    ]
}

/// The folder quick-create makes. A portable install's is inside the package,
/// never in the player's home.
fn standard_folder(portable_app_dir: Option<PathBuf>, os: Os, base: &BaseDirs) -> Option<PathBuf> {
    match portable_app_dir {
        Some(app_dir) => portable_candidates(app_dir)
            .into_iter()
            .find(|c| c.origin == "prd-default")
            .map(|c| c.path),
        None => paths::standard_root_path(os, base),
    }
}

/// `content_launchers` lists which of the BAR and Zero-K launchers are installed.
/// Portable mode looks too: it keeps their content out, and this reads none.
#[tauri::command]
async fn content_launchers<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let found = tauri::async_runtime::spawn_blocking(move || {
        launchers::installed(current_os(), &base_dirs(&app, true))
    })
    .await;
    match found {
        Ok(found) => CliResult::ok(json!({ "launchers": found })),
        Err(e) => CliResult::err(format!("launcher search failed: {e}")),
    }
}

/// `content_launcher_start` starts an installed launcher. It is looked for again
/// first, because it may have been removed since the page listed it.
#[tauri::command]
async fn content_launcher_start<R: Runtime>(
    app: AppHandle<R>,
    launcher: launchers::Launcher,
) -> CliResult {
    let started = tauri::async_runtime::spawn_blocking(move || {
        launchers::find(launcher, current_os(), &base_dirs(&app, true))
            .ok_or_else(|| {
                String::from(coilbox_ui_error::UiError::new(
                    "content.launcher.not_installed",
                    "It is no longer installed.",
                ))
            })
            .and_then(|start| {
                launchers::run(start).map_err(|e| {
                    coilbox_ui_error::UiError::new(
                        "content.launcher.did_not_start",
                        format!("It would not start: {e}"),
                    )
                    .param("reason", e)
                    .into()
                })
            })
    })
    .await;
    match started {
        Ok(Ok(())) => CliResult::ok(json!({})),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("launcher start failed: {e}")),
    }
}

/// `content_candidates` — the standard per-OS locations, with exists/valid flags.
/// Cheap: no engine discovery or counts. Deduped by canonical path.
#[tauri::command]
async fn content_candidates<R: Runtime>(
    app: AppHandle<R>,
    include_zerok: Option<bool>,
) -> CliResult {
    // Portable mode is self-contained: the only candidates are inside the
    // package, never the shared OS locations (which we don't even stat).
    let candidates = match portable_seed_dir() {
        Some(app_dir) => portable_candidates(app_dir),
        None => {
            let base = base_dirs(&app, include_zerok.unwrap_or(false));
            candidate_roots(current_os(), &base)
        }
    };
    let mut seen: Vec<PathBuf> = Vec::new();
    let mut out: Vec<serde_json::Value> = Vec::new();
    for c in candidates {
        let canon = canonical(&c.path);
        if seen.contains(&canon) {
            continue;
        }
        seen.push(canon.clone());
        let exists = canon.is_dir();
        let valid = exists && scan::classify(&canon).is_some();
        out.push(json!({
            "path": display_path(&canon),
            "origin": c.origin,
            "exists": exists,
            "valid": valid,
        }));
    }
    CliResult::ok(json!({ "candidates": out }))
}

/// Logs one `[content-state-load] n=<count> ms=<wall time> t_end=<Unix ms>` line
/// to stderr when dropped, so a call that returns early is counted too.
#[cfg(debug_assertions)]
struct DevStateLoadCall(std::time::Instant);

#[cfg(debug_assertions)]
fn dev_state_load_call() -> DevStateLoadCall {
    DevStateLoadCall(std::time::Instant::now())
}

#[cfg(debug_assertions)]
impl Drop for DevStateLoadCall {
    fn drop(&mut self) {
        static CALLS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = CALLS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        let t_end = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        eprintln!(
            "[content-state-load] n={n} ms={} t_end={t_end}",
            self.0.elapsed().as_millis()
        );
    }
}

/// `content_state_load` — the persisted snapshot (the cross-plugin read API),
/// re-validated against disk so a folder/engine deleted between runs is reflected.
#[tauri::command]
async fn content_state_load<R: Runtime>(app: AppHandle<R>) -> CliResult {
    // Dev builds only: count the calls and time each one (issue #3713).
    #[cfg(debug_assertions)]
    let _dev_call = dev_state_load_call();
    let path = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    // Reading the store and scanning every root's engines is file work, so it
    // runs off the async runtime.
    let result = tauri::async_runtime::spawn_blocking(move || {
        let store = load_store(&path)?;
        let mut state = refresh_against_disk(store.snapshot.clone().unwrap_or_default());
        state.roots = ensure_portable_seed(state.roots);
        apply_read_only(&mut state.roots, &store.read_only);
        publish_roots(&state);
        Ok::<_, String>(state)
    })
    .await;
    match result {
        Ok(Ok(state)) => CliResult::ok(json!({ "state": state })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("state load task failed: {e}")),
    }
}

/// `content_rescan` — recompute roots/engines from scratch and persist.
#[tauri::command]
async fn content_rescan<R: Runtime>(
    app: AppHandle<R>,
    with_counts: Option<bool>,
    include_zerok: Option<bool>,
) -> CliResult {
    let path = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let store = match load_store(&path) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    let app2 = app.clone();
    let user_roots = store.user_roots.clone();
    let read_only = store.read_only.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let s = StoreFile {
            user_roots,
            read_only,
            ..Default::default()
        };
        compute_state(
            &app2,
            &s,
            with_counts.unwrap_or(true),
            include_zerok.unwrap_or(false),
        )
    })
    .await;
    let mut state = match result {
        Ok(s) => s,
        Err(e) => return CliResult::err(format!("rescan task failed: {e}")),
    };
    if let Err(e) = persist(&path, store, &mut state) {
        return CliResult::err(e);
    }
    CliResult::ok(json!({ "state": state }))
}

/// `content_scan_root` — rescan a single tracked root, preserving its origins/
/// source, and update the snapshot entry. Returns the refreshed root.
#[tauri::command]
async fn content_scan_root<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let sp = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let mut store = match load_store(&sp) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    let canon = canonical(Path::new(&path));

    // Reuse the existing snapshot entry's metadata if we have one.
    let existing = store.snapshot.as_ref().and_then(|s| {
        s.roots
            .iter()
            .find(|r| canonical(Path::new(&r.path)) == canon)
    });
    // A matching manual root; `portable` tracks whether it's stored relative.
    let manual = store
        .user_roots
        .iter()
        .find(|u| canonical(&resolve_stored(&u.path)) == canon);
    let is_manual = manual.is_some();
    let portable = manual.is_some_and(|u| Path::new(&u.path).is_relative());
    let mut acc = match existing {
        Some(r) => Acc {
            canon: canon.clone(),
            origins: r.origins.clone(),
            source: r.source,
            label: r.label.clone(),
            forced: r.forced.unwrap_or(false),
            portable,
            bundled: r.bundled,
            read_only: r.read_only,
        },
        None => Acc {
            canon: canon.clone(),
            origins: vec![if is_manual { "manual" } else { "scan" }.into()],
            source: if is_manual {
                RootSource::Manual
            } else {
                RootSource::Auto
            },
            label: None,
            forced: false,
            portable,
            bundled: is_bundle(&canon),
            read_only: false,
        },
    };
    drop_stale_origins(current_os(), &mut acc.origins);

    let result =
        tauri::async_runtime::spawn_blocking(move || build_root(acc, true, now_ms())).await;
    let mut root = match result {
        Ok(r) => r,
        Err(e) => return CliResult::err(format!("scan task failed: {e}")),
    };
    root.read_only = effective_read_only(
        &root.origins,
        root.bundled,
        override_for(&store.read_only, &canon),
    );
    // Before the entry is replaced below, which is the only copy of what its
    // engines had reported.
    if let Some(snap) = store.snapshot.as_ref() {
        carry_verified(&all_engines(snap), &mut root.engines);
    }

    if let Some(snap) = store.snapshot.as_mut() {
        match snap.roots.iter_mut().find(|r| r.id == root.id) {
            Some(r) => *r = root.clone(),
            None => snap.roots.push(root.clone()),
        }
        let mut snapshot = snap.clone();
        if let Err(e) = persist(&sp, store, &mut snapshot) {
            return CliResult::err(e);
        }
    }
    CliResult::ok(json!({ "root": root }))
}

/// Add a root by canonical path: validate (unless `force`), record the user root
/// (relative when `portable`), recompute and persist, returning the new state.
fn add_root_inner<R: Runtime>(
    app: &AppHandle<R>,
    canon: &Path,
    label: Option<String>,
    force: bool,
    portable: bool,
) -> Result<ContentState, String> {
    let sp = store_path(app)?;
    let valid = canon.is_dir() && scan::classify(canon).is_some();
    if !valid && !force {
        return Err(
            "That folder doesn't look like a Spring data root (no engine/games/maps/rapid layout \
             or portable install). Add it anyway to force."
                .into(),
        );
    }
    // How to persist it: relative (portable) or absolute. Errors when a portable
    // root is explicitly requested for a folder outside the app dir.
    let stored = stored_root_path(portable, canon)?;
    let mut store = load_store(&sp)?;
    if !store
        .user_roots
        .iter()
        .any(|u| canonical(&resolve_stored(&u.path)) == canon)
    {
        store.user_roots.push(UserRoot {
            path: stored,
            label,
            forced: force && !valid,
        });
    }
    let mut state = compute_state(app, &store, true, has_zerok_root(&store));
    persist(&sp, store, &mut state)?;
    Ok(state)
}

/// `content_add_root` — add a manually-picked root. Rejects non-roots unless
/// `force`, then recomputes and returns the full state.
#[tauri::command]
async fn content_add_root<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    label: Option<String>,
    force: Option<bool>,
    portable: Option<bool>,
) -> CliResult {
    let canon = canonical(Path::new(&path));
    match add_root_inner(
        &app,
        &canon,
        label,
        force.unwrap_or(false),
        portable.unwrap_or(false),
    ) {
        Ok(state) => CliResult::ok(json!({ "state": state })),
        Err(e) => CliResult::err(e),
    }
}

/// `content_create_standard_root` — create the standard content folder on disk
/// (the OS one, or a portable install's own) and register it as a forced root (it is empty, so it fails the normal Spring
/// layout check). Returns the recomputed state, so the caller learns the new id.
#[tauri::command]
async fn content_create_standard_root<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let base = base_dirs(&app, false);
    let Some(path) = standard_folder(portable_seed_dir(), current_os(), &base) else {
        return CliResult::err("No standard content location is known for this platform.");
    };
    if let Err(e) = std::fs::create_dir_all(&path) {
        return CliResult::err(format!("Couldn't create {}: {e}", path.display()));
    }
    let canon = canonical(&path);
    match add_root_inner(&app, &canon, None, true, false) {
        Ok(state) => CliResult::ok(json!({ "state": state })),
        Err(e) => CliResult::err(e),
    }
}

/// `content_remove_root` — remove a manual root (auto roots can't be removed).
#[tauri::command]
async fn content_remove_root<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let sp = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let canon = canonical(Path::new(&path));
    let mut store = match load_store(&sp) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    store
        .user_roots
        .retain(|u| canonical(&resolve_stored(&u.path)) != canon);
    let mut state = compute_state(&app, &store, true, has_zerok_root(&store));
    if let Err(e) = persist(&sp, store, &mut state) {
        return CliResult::err(e);
    }
    CliResult::ok(json!({ "state": state }))
}

/// `content_set_read_only` — set whether coilbox may write into a tracked root.
/// A value equal to the root's default clears the override instead of storing a
/// redundant one. Returns the new state.
#[tauri::command]
async fn content_set_read_only<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    read_only: bool,
) -> CliResult {
    let sp = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let canon = canonical(&resolve_stored(&path));
    let mut store = match load_store(&sp) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    let mut state = live_snapshot(&store);
    let Some(root) = state
        .roots
        .iter()
        .find(|r| canonical(Path::new(&r.path)) == canon)
    else {
        return CliResult::err(format!("{path} is not a tracked content folder."));
    };
    if root.bundled {
        return CliResult::err("The bundled content folder is always read only.");
    }
    let default = default_read_only(root);
    set_override(&mut store.read_only, &canon, read_only, default);
    apply_read_only(&mut state.roots, &store.read_only);
    if let Err(e) = persist(&sp, store, &mut state) {
        return CliResult::err(e);
    }
    CliResult::ok(json!({ "state": state }))
}

/// Record `read_only` for `canon`, or drop the override when it equals `default`.
fn set_override(
    overrides: &mut Vec<ReadOnlyOverride>,
    canon: &Path,
    read_only: bool,
    default: bool,
) {
    overrides.retain(|o| canonical(&resolve_stored(&o.path)) != canon);
    if read_only == default {
        return;
    }
    let path = stored_root_path(false, canon).unwrap_or_else(|_| display_path(canon));
    overrides.push(ReadOnlyOverride { path, read_only });
}

/// `content_recreate_root` — recreate the on-disk folder for a configured root
/// whose directory was deleted, then re-register it as forced (an empty folder
/// fails the Spring-layout check, exactly as `content_create_standard_root`). The
/// path is expected to already be one of the user's roots.
#[tauri::command]
async fn content_recreate_root<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let sp = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let target = resolve_stored(&path);
    if let Err(e) = std::fs::create_dir_all(&target) {
        return CliResult::err(format!("Couldn't create {}: {e}", target.display()));
    }
    let canon = canonical(&target);
    let mut store = match load_store(&sp) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    // Force the matching user root so the freshly-created (empty) folder validates.
    match store
        .user_roots
        .iter_mut()
        .find(|u| canonical(&resolve_stored(&u.path)) == canon)
    {
        Some(u) => u.forced = true,
        None => {
            // Not previously tracked — register it so the new folder is usable.
            let stored = match stored_root_path(false, &canon) {
                Ok(s) => s,
                Err(e) => return CliResult::err(e),
            };
            store.user_roots.push(UserRoot {
                path: stored,
                label: None,
                forced: true,
            });
        }
    }
    let mut state = compute_state(&app, &store, true, has_zerok_root(&store));
    if let Err(e) = persist(&sp, store, &mut state) {
        return CliResult::err(e);
    }
    CliResult::ok(json!({ "state": state }))
}

/// `content_list_engines`, every engine across tracked roots (read API).
///
/// Shares `content_state_load`'s re-anchoring. A snapshot copied from another
/// machine can leave only dead foreign roots, so this also runs
/// `ensure_portable_seed` after `refresh_against_disk` to recover a live portable
/// root before collecting engines (issue #539, following on from #524).
#[tauri::command]
async fn content_list_engines<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let path = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let store = match load_store(&path) {
        Ok(s) => s,
        Err(e) => return CliResult::err(e),
    };
    let mut state = refresh_against_disk(store.snapshot.unwrap_or_default());
    state.roots = ensure_portable_seed(state.roots);
    let engines: Vec<_> = state.roots.into_iter().flat_map(|r| r.engines).collect();
    CliResult::ok(json!({ "engines": engines }))
}

/// Where `path` is tracked in `snap`, as (root, engine) indexes. `path` may be the
/// engine's executable or its directory.
fn find_engine(snap: &ContentState, path: &str) -> Option<(usize, usize)> {
    let target = canonical(Path::new(path));
    for (ri, r) in snap.roots.iter().enumerate() {
        for (ei, e) in r.engines.iter().enumerate() {
            if canonical(Path::new(&e.executable)) == target
                || canonical(Path::new(&e.path)) == target
            {
                return Some((ri, ei));
            }
        }
    }
    None
}

/// The snapshot as the engine list shows it, refreshed against disk with a
/// portable install's own root seeded. An engine added since the last rescan is
/// listed, so it must be verifiable too.
fn live_snapshot(store: &StoreFile) -> ContentState {
    let mut state = refresh_against_disk(store.snapshot.clone().unwrap_or_default());
    state.roots = ensure_portable_seed(state.roots);
    // A verification saves this snapshot and publishes it, so its flags have to
    // be today's and not the ones it was saved with.
    apply_read_only(&mut state.roots, &store.read_only);
    state
}

/// Run one tracked engine to read its version, and record the answer against the
/// binary that gave it. Blocking. The engine must be tracked in the snapshot and
/// its executable must live within its content root, or it is not run.
fn verify_engine(sp: &Path, path: &str) -> Result<Engine, String> {
    let store = load_store(sp)?;
    let snap = &live_snapshot(&store);
    let (ri, ei) = find_engine(snap, path).ok_or("engine not found in tracked roots")?;

    // Security: the executable must be inside its content root.
    let root_canon = canonical(Path::new(&snap.roots[ri].path));
    let exe = PathBuf::from(&snap.roots[ri].engines[ei].executable);
    if !canonical(&exe).starts_with(&root_canon) {
        return Err("engine executable is outside its content root — refusing to run".into());
    }

    // Taken before the run, so a binary replaced while it ran is asked again.
    let binary = binary_fingerprint(&exe);
    let version = engine::read_version(&exe, VERIFY_TIMEOUT)?;

    // The store is read again under the lock. The run above took long enough
    // for another verification to have saved its own answer.
    let _held = VERIFY_STORE.lock().unwrap_or_else(|e| e.into_inner());
    let store = load_store(sp)?;
    let mut snapshot = live_snapshot(&store);
    let (ri, ei) = find_engine(&snapshot, path).ok_or("engine not found in tracked roots")?;
    let e = &mut snapshot.roots[ri].engines[ei];
    e.sync_version = Some(version);
    e.verified_at = Some(now_ms());
    e.verified_binary = binary;
    let engine = e.clone();
    persist(sp, store, &mut snapshot)?;
    Ok(engine)
}

/// Ask every tracked engine that has not reported a version for it. Run once at
/// startup, off the main thread, so a screen that needs an engine's version
/// finds it already known. An engine's folder name is never its version: the
/// folder can hold any build, or something that is not an engine at all.
fn verify_unverified_engines(sp: &Path) {
    let Ok(store) = load_store(sp) else { return };
    let state = refresh_against_disk(store.snapshot.unwrap_or_default());
    for e in all_engines(&state) {
        if e.sync_version.is_none() {
            // An engine that will not answer stays unverified, and the screens
            // that need its version say so.
            let _ = verify_engine(sp, &e.executable);
        }
    }
}

/// `content_verify_engine` — execute the engine binary to read its sync-version.
/// The engine must be one tracked in the snapshot and its executable must live
/// within its content root (refuses to run anything else).
#[tauri::command]
async fn content_verify_engine<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let sp = match store_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    match tauri::async_runtime::spawn_blocking(move || verify_engine(&sp, &path)).await {
        Ok(Ok(engine)) => CliResult::ok(json!({ "engine": engine })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("verify task failed: {e}")),
    }
}

/// `content_open_path` — reveal a content folder (or an engine's directory) in
/// the OS file manager. Runs the platform open command directly instead of the
/// frontend opener plugin, so any user content root opens regardless of the
/// opener capability's path scope (which can't enumerate arbitrary user folders).
#[tauri::command]
async fn content_open_path(path: String) -> CliResult {
    if !Path::new(&path).exists() {
        return CliResult::err(format!("path does not exist: {path}"));
    }
    match open_command(&path).spawn() {
        Ok(_) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(format!("failed to open {path}: {e}")),
    }
}

fn open_command(path: &str) -> std::process::Command {
    let mut open = coilbox_proc::system_opener();
    open.arg(path);
    open
}

/// `content_export_challenge`, write a caller-serialized challenge container
/// (the pretty-printed JSON text from `code.ts`'s `encodeChallengeFile`) to a
/// caller-chosen path. Opaque, the frontend owns the container format and picks
/// the destination via the save dialog (mirrors `campaign_export`, issue #476).
#[tauri::command]
async fn content_export_challenge(dest: String, text: String) -> CliResult {
    match std::fs::write(&dest, text) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(format!("could not write challenge export: {e}")),
    }
}

/// `content_import_challenge`, read a challenge file the user picked and hand its
/// raw text back for the frontend to decode through the same `decodeChallenge` a
/// pasted code uses (issue #476).
#[tauri::command]
async fn content_import_challenge(src: String) -> CliResult {
    match std::fs::read_to_string(&src) {
        Ok(text) => CliResult::ok(json!({ "text": text })),
        Err(e) => CliResult::err(format!("could not read challenge import: {e}")),
    }
}

/// `content_import_container`, read whatever coilbox `.json` the user picked in
/// the one import box (issue #1333) and hand its raw text back.
///
/// The box does not know what kind the file holds until the frontend's
/// `identify()` has looked at it, so this cannot be any one kind's import
/// command. It is the same read as `content_import_challenge` without the
/// assumption about what is inside.
#[tauri::command]
async fn content_import_container(src: String) -> CliResult {
    match std::fs::read_to_string(&src) {
        Ok(text) => CliResult::ok(json!({ "text": text })),
        Err(e) => CliResult::err(format!("could not read that file: {e}")),
    }
}

/// Where catalog art is cached, re-exported because the asset protocol
/// (`src-tauri/src/asset_protocol.rs`) serves this folder as its
/// `contentbranding` root and calls this from outside the crate.
pub use branding::branding_image_dir;

/// The walk over a replay's demo stream and the events it returns (issue
/// #1144). Exported because nothing inside the crate calls it yet: the build
/// order, start position, chat and APM issues are its first callers.
pub use demo::stream::read_stream;
pub use model::{
    ChatDest, CommandOrigin, DemoStream, LuaMessageCounts, MapDrawing, Order, PickedFaction,
    RecordedAward, RecordedAwardId, RecordedPick, RecordedPlace, StreamEvent, StreamEventKind,
    StreamStop, PREGAME_FRAME,
};

/// Build the plugin. Registered as `"coilbox-content"`; the frontend invokes
/// `plugin:coilbox-content|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-content")
        .invoke_handler(tauri::generate_handler![
            content_candidates,
            content_launchers,
            content_launcher_start,
            content_state_load,
            content_rescan,
            content_scan_root,
            content_add_root,
            content_create_standard_root,
            content_recreate_root,
            content_remove_root,
            content_set_read_only,
            content_list_engines,
            content_verify_engine,
            content_open_path,
            demo::content_list_replays,
            demo::content_demo_info,
            demo::content_replay_trailer,
            metrics::content_metric_registry,
            stats::content_stats_ingest,
            stats::content_stats_query,
            stats_watcher::content_stats_watch_start,
            stats_watcher::content_stats_watch_stop,
            demo::content_demo_chat,
            demo::content_demo_build_orders,
            demo::content_demo_order_points,
            demo::content_replay_map_grids,
            demo::unit_orders::content_replay_unit_orders,
            demo::content_demo_command_rates,
            demo::content_rewrite_demo,
            demo::analysis::queue::content_analysis_check,
            demo::analysis::queue::content_analysis_enqueue,
            demo::analysis::queue::content_analysis_queue,
            demo::analysis::queue::content_analysis_cancel,
            demo::analysis::queue::content_analysis_engine_output,
            demo::analysis::queue::content_analysis_dismiss,
            unit_check::content_unit_check,
            unit_check::content_unit_check_cancel,
            demo::analysis::store::content_replay_analyses,
            demo::analysis::store::content_replay_analysis,
            demo::analysis::store::content_replay_analysis_log,
            demo::analysis::store::content_replay_analysis_events,
            demo::analysis::store::content_replay_analysis_delete,
            demo::track_store::content_replay_tracks,
            demo::track_store::content_replay_track_upload_facts,
            demo::stats_store::content_replay_match_stats,
            demo::stats_store::content_replay_stats_upload_facts,
            demo::stats_store::content_match_stats_version,
            demo::playback::content_replay_playback_launch,
            startboxes::content_start_boxes,
            demo::track_budget::content_replay_tracks_clear,
            demo::track_view::content_replay_track_header,
            demo::track_view::content_replay_track_window,
            demo::track_view::content_replay_track_close,
            demo::hub_track::content_replay_hub_track,
            demo::hub_track::content_replay_hub_track_download,
            demo::def_sets::content_unit_def_set,
            demo::def_sets::content_unit_def_set_store,
            demo::def_sets::content_unit_def_sets_usage,
            demo::content_delete_replay,
            demo::content_delete_replays,
            archives::content_delete_archive,
            bundle::content_bundle_inspect,
            bundle::content_bundle_install_engine,
            bundle::content_bundle_cancel,
            demo::content_gather_replays,
            demo::content_inspect_replay_file,
            demo::content_add_replay_file,
            savegame::content_list_saves,
            savegame::content_delete_save,
            settings_backup::content_config_profiles,
            settings_backup::content_config_backup,
            settings_backup::content_config_restore,
            settings_backup::content_config_delete_profile,
            keybinds::content_keybinds_read,
            keybinds::content_keybinds_write,
            keybinds::content_keymaps,
            keybinds::content_keymap_save,
            keybinds::content_keymap_delete,
            blueprints::content_blueprints,
            blueprints::content_blueprint_save,
            blueprints::content_blueprint_delete,
            widget::content_widget_status,
            widget::content_widget_install,
            widget::content_widget_remove,
            player_widgets::content_player_widgets,
            widget_add::content_widget_plan,
            widget_add::content_widget_add,
            widget_check::content_widget_check,
            widget_fetch::content_widget_fetch,
            widget_update::content_widget_update,
            widget_remove::content_widget_delete,
            widget_remove::content_widget_restore,
            install3do::content_install_3do_conversion,
            install3do::content_undo_3do_install,
            install3do::content_3do_install_status,
            rapid_pool::content_warm_rapid_pool,
            rapid_pool::content_prune_rapid_pool,
            caches::content_reclaim_caches,
            storage::content_storage_overview,
            duplicates::content_duplicate_report,
            storage::content_delete_engine,
            build_tree_export::content_export_build_tree_html,
            build_tree_export::content_export_build_tree_zip,
            content_export_challenge,
            container_file::content_write_file,
            content_import_challenge,
            content_import_container,
            branding::branding_catalog,
            branding::branding_image
        ])
        // Engine versions are read here, before any screen asks for one. Each
        // is a process start, so it runs on its own thread and the app does not
        // wait for it.
        .setup(|app, _api| {
            if let Ok(sp) = store_path(app) {
                std::thread::spawn(move || verify_unverified_engines(&sp));
            }
            // What an engine saves into when its own folder is read only. The
            // settings file is read at each launch, so a change of download
            // folder applies to the next one.
            if let (Ok(settings), Ok(data)) = (
                coilbox_portable::settings_file(app),
                coilbox_portable::data_dir(app),
            ) {
                coilbox_proc::set_save_sources(
                    move || download_choice(std::fs::read_to_string(&settings).ok().as_deref()),
                    data.join("engine-write"),
                );
            }
            if let Ok(documents) = app.path().document_dir() {
                coilbox_proc::set_documents_dir(documents);
            }
            app.manage(demo::open_tracks::OpenTracks::default());
            // Without its folders there is no queue, and the commands say so.
            let _ = demo::analysis::queue::manage(app.app_handle());
            let _ = unit_check::manage(app.app_handle());
            Ok(())
        })
        // A page that was reloaded sends no close for the tracks it had open.
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(open) = webview.try_state::<demo::open_tracks::OpenTracks>() {
                    open.forget_all();
                }
            }
        })
        // Stop the replay watcher (#462) cleanly when the app is shutting
        // down, rather than leaving its background thread to be torn down by
        // process exit.
        .on_event(|app, event| {
            if let tauri::RunEvent::Exit = event {
                stats_watcher::stop();
                // A replay analysis is a headless engine at full speed, and
                // nothing else would stop it once coilbox has gone.
                demo::analysis::queue::shutdown(app);
                unit_check::shutdown(app);
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The variables belong to a whole process, so the check runs in one of its
    /// own, started with an AppImage's environment.
    #[cfg(unix)]
    #[test]
    fn the_file_manager_does_not_get_the_appimages_libraries() {
        const APPDIR: &str = "/tmp/.mount_CoilbxAb12";
        if std::env::var_os("APPIMAGE").is_none() {
            let out = std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "tests::the_file_manager_does_not_get_the_appimages_libraries",
                    "--exact",
                ])
                .env("APPIMAGE", "/opt/coilbox.AppImage")
                .env("APPDIR", APPDIR)
                .env("LD_LIBRARY_PATH", format!("{APPDIR}/usr/lib"))
                .env("XDG_DATA_DIRS", format!("{APPDIR}/usr/share:/usr/share"))
                .output()
                .unwrap();
            let said = String::from_utf8_lossy(&out.stdout);
            assert!(out.status.success() && said.contains("1 passed"), "{said}");
            return;
        }
        let command = open_command("/home/al/.spring");
        let given = |key: &str| command.get_envs().find(|(k, _)| *k == key).map(|(_, v)| v);
        assert_eq!(given("LD_LIBRARY_PATH"), Some(None));
        assert_eq!(given("XDG_DATA_DIRS"), Some(Some("/usr/share".as_ref())));
    }

    #[test]
    fn resolve_stored_passes_absolute_through() {
        let abs = if cfg!(windows) {
            "C:\\data\\spring"
        } else {
            "/data/spring"
        };
        assert_eq!(resolve_stored(abs), PathBuf::from(abs));
    }

    #[test]
    fn resolve_stored_joins_relative_onto_app_dir() {
        let r = resolve_stored("game-data");
        // Resolved against the app dir (here the test binary's dir): absolute and
        // ending in the relative component.
        assert!(r.is_absolute());
        assert!(r.ends_with("game-data"));
    }

    fn cand(path: &str, origin: &str) -> Candidate {
        Candidate {
            path: PathBuf::from(path),
            origin: origin.into(),
        }
    }

    #[test]
    fn a_portable_install_s_standard_folder_is_inside_the_package() {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path().join("app");
        let home = tmp.path().join("home");
        std::fs::create_dir_all(&app).unwrap();
        let base = BaseDirs {
            home: Some(home.clone()),
            documents: Some(home.join("Documents")),
            ..Default::default()
        };
        for os in [Os::Linux, Os::Mac, Os::Windows] {
            let path = standard_folder(Some(app.clone()), os, &base).unwrap();
            assert_eq!(path, canonical(&app).join("spring-data"));
            std::fs::create_dir_all(&path).unwrap();
            assert!(!home.exists(), "nothing is made in the player's home");
        }
    }

    #[test]
    fn a_normal_install_keeps_the_os_standard_folder() {
        let base = BaseDirs {
            home: Some("/home/u".into()),
            documents: Some("/home/u/Documents".into()),
            ..Default::default()
        };
        for os in [Os::Linux, Os::Mac, Os::Windows] {
            assert_eq!(
                standard_folder(None, os, &base),
                paths::standard_root_path(os, &base)
            );
        }
    }

    #[test]
    fn auto_accs_portable_seeds_single_forced_root() {
        let app = if cfg!(windows) { "C:\\pkg" } else { "/pkg" };
        // Even with shared candidates present, portable mode ignores them and
        // seeds exactly one root at the app dir.
        let accs = auto_accs(
            Some(PathBuf::from(app)),
            vec![
                cand("/home/u/.spring", "prd-default"),
                cand("/opt/bar", "bar"),
            ],
        );
        assert_eq!(accs.len(), 1);
        let a = &accs[0];
        assert_eq!(a.canon, PathBuf::from(app));
        assert_eq!(a.origins, vec!["portable".to_string()]);
        assert!(
            a.forced,
            "seeded root must be forced so an empty package keeps it"
        );
        assert!(a.portable, "seeded root is stored relative to the app dir");
        assert!(a.source == RootSource::Auto);
    }

    #[test]
    fn auto_accs_non_portable_merges_candidates() {
        // Not portable: candidates become auto roots, deduped by path (origins merged),
        // never forced or portable.
        let accs = auto_accs(
            None,
            vec![
                cand("/home/u/.spring", "prd-default"),
                cand("/home/u/.spring", "springlobby"),
                cand("/opt/bar", "bar"),
            ],
        );
        assert_eq!(accs.len(), 2);
        let spring = accs
            .iter()
            .find(|a| a.canon.to_str() == Some("/home/u/.spring"))
            .unwrap();
        assert_eq!(
            spring.origins,
            vec!["prd-default".to_string(), "springlobby".to_string()]
        );
        assert!(!spring.forced);
        assert!(!spring.portable);
        assert!(spring.source == RootSource::Auto);
    }

    #[test]
    fn stored_root_path_errors_when_portable_outside_app_dir() {
        let far = if cfg!(windows) {
            Path::new("C:\\definitely\\not\\under\\the\\app\\zzz")
        } else {
            Path::new("/definitely/not/under/the/app/zzz")
        };
        assert!(stored_root_path(true, far).is_err());
    }

    #[test]
    fn stored_root_path_absolute_when_not_portable() {
        let p = if cfg!(windows) {
            Path::new("C:\\data\\spring")
        } else {
            Path::new("/data/spring")
        };
        assert_eq!(stored_root_path(false, p).unwrap(), display_path(p));
    }

    /// A snapshot root with the (stale) `exists: true` and inflated counts a real
    /// snapshot carries at scan time.
    fn stale_root(path: &str, source: RootSource, forced: bool) -> ContentRoot {
        ContentRoot {
            id: hash_id(&[path]),
            path: path.into(),
            source,
            kind: RootKind::Data,
            label: None,
            origins: Vec::new(),
            exists: true,
            valid: true,
            portable: false,
            bundled: false,
            read_only: false,
            forced: if forced { Some(true) } else { None },
            counts: RootCounts {
                games: 9,
                maps: 9,
                engines: 9,
                packages: 9,
            },
            engines: Vec::new(),
            last_scanned_at: Some(0),
        }
    }

    /// An engine folder added after the last rescan is listed, so Verify must
    /// find it too rather than asking for a rescan.
    #[cfg(unix)]
    #[test]
    fn verify_engine_finds_an_engine_added_since_the_last_scan() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("data");
        std::fs::create_dir_all(root.join("games")).unwrap();
        let sp = tmp.path().join("state.json");
        let store = StoreFile {
            schema_version: SCHEMA_VERSION,
            user_roots: Vec::new(),
            read_only: Vec::new(),
            snapshot: Some(ContentState {
                schema_version: SCHEMA_VERSION,
                roots: vec![stale_root(&display_path(&root), RootSource::Manual, false)],
                last_scan_at: Some(0),
            }),
        };
        save_store(&sp, &store).unwrap();

        let dir = root.join("engine").join("2026.07.01");
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("spring");
        std::fs::write(&exe, "#!/bin/sh\necho 2026.07.01-71-gd0901ec\n").unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();

        let engine = verify_engine(&sp, &display_path(&exe)).unwrap();
        assert_eq!(
            engine.sync_version.as_deref(),
            Some("2026.07.01-71-gd0901ec")
        );
        let saved = all_engines(&load_store(&sp).unwrap().snapshot.unwrap());
        assert_eq!(saved.len(), 1);
        assert_eq!(
            saved[0].sync_version.as_deref(),
            Some("2026.07.01-71-gd0901ec")
        );
    }

    #[test]
    fn refresh_against_disk_revalidates_roots() {
        let base = std::env::temp_dir().join("coilbox_refresh_against_disk_test");
        let _ = std::fs::remove_dir_all(&base);
        let live = base.join("live");
        std::fs::create_dir_all(live.join("games")).unwrap(); // valid Data layout
        let empty = base.join("empty");
        std::fs::create_dir_all(&empty).unwrap(); // exists but not a Spring root
        let gone = base.join("gone"); // never created

        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![
                stale_root(&display_path(&live), RootSource::Manual, false),
                stale_root(&display_path(&empty), RootSource::Manual, true), // forced-empty
                stale_root(&display_path(&gone), RootSource::Manual, false), // vanished manual
                stale_root(&display_path(&gone), RootSource::Auto, false),   // vanished auto
            ],
            last_scan_at: Some(0),
        };

        let out = refresh_against_disk(state);
        // The dead auto root is dropped; all three manual roots survive.
        assert_eq!(out.roots.len(), 3);

        let find = |p: &std::path::Path, src: RootSource| {
            out.roots
                .iter()
                .find(|r| r.path == display_path(p) && r.source == src)
                .unwrap()
        };
        let live_r = find(&live, RootSource::Manual);
        assert!(live_r.exists && live_r.valid);

        let empty_r = find(&empty, RootSource::Manual);
        assert!(empty_r.exists, "empty folder still exists");
        assert!(empty_r.valid, "forced root stays valid even when empty");

        let gone_r = find(&gone, RootSource::Manual);
        assert!(!gone_r.exists, "deleted folder is detected as gone");
        assert!(!gone_r.valid, "gone, unforced root is invalid");
        assert_eq!(gone_r.counts.games, 0, "stale counts zeroed when gone");

        let _ = std::fs::remove_dir_all(&base);
    }

    fn engine_at(executable: &Path, sync_version: Option<&str>) -> Engine {
        Engine {
            id: "e".into(),
            root_path: String::new(),
            path: String::new(),
            executable: display_path(executable),
            platform: None,
            version: "folder name".into(),
            sync_version: sync_version.map(str::to_string),
            verified_at: sync_version.map(|_| 1),
            verified_binary: sync_version.and_then(|_| binary_fingerprint(executable)),
        }
    }

    fn binary_in(dir: &str, contents: &str) -> PathBuf {
        let base = std::env::temp_dir().join(dir);
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let bin = base.join("spring");
        std::fs::write(&bin, contents).unwrap();
        bin
    }

    #[test]
    fn a_verified_version_survives_rediscovery() {
        let bin = binary_in("coilbox_carry_same", "engine");
        let previous = vec![engine_at(&bin, Some("2026.09.01"))];
        let mut fresh = vec![engine_at(&bin, None)];
        carry_verified(&previous, &mut fresh);
        assert_eq!(fresh[0].sync_version.as_deref(), Some("2026.09.01"));
        assert_eq!(fresh[0].verified_at, Some(1));
        assert!(fresh[0].verified_binary.is_some());
    }

    #[test]
    fn a_swapped_binary_is_not_given_the_old_version() {
        let bin = binary_in("coilbox_carry_swapped", "engine");
        let previous = vec![engine_at(&bin, Some("2026.09.01"))];
        // Same folder, same file name, a different program.
        std::fs::write(&bin, "something else entirely").unwrap();
        let mut fresh = vec![engine_at(&bin, None)];
        carry_verified(&previous, &mut fresh);
        assert_eq!(fresh[0].sync_version, None);
    }

    #[test]
    fn a_version_recorded_without_its_binary_is_not_trusted() {
        let bin = binary_in("coilbox_carry_legacy", "engine");
        let mut legacy = engine_at(&bin, Some("2026.09.01"));
        legacy.verified_binary = None;
        let mut fresh = vec![engine_at(&bin, None)];
        carry_verified(&[legacy], &mut fresh);
        assert_eq!(fresh[0].sync_version, None);
    }

    #[test]
    fn a_version_is_not_carried_to_another_engine() {
        let a = binary_in("coilbox_carry_a", "engine");
        let b = binary_in("coilbox_carry_b", "engine");
        let mut fresh = vec![engine_at(&b, None)];
        carry_verified(&[engine_at(&a, Some("2026.09.01"))], &mut fresh);
        assert_eq!(fresh[0].sync_version, None);
    }

    #[test]
    fn loading_the_snapshot_keeps_what_its_engines_reported() {
        let base = std::env::temp_dir().join("coilbox_refresh_keeps_versions");
        let _ = std::fs::remove_dir_all(&base);
        let dir = base.join("engine").join("some folder name");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::create_dir_all(base.join("games")).unwrap();
        let bin_name = if cfg!(windows) {
            "spring.exe"
        } else {
            "spring"
        };
        std::fs::write(dir.join(bin_name), "engine").unwrap();

        // What discovery finds, then what verification recorded against it.
        let mut engines = scan::discover_engines(&canonical(&base));
        assert_eq!(engines.len(), 1, "the fixture is a discoverable engine");
        engines[0].sync_version = Some("2026.09.01".into());
        engines[0].verified_binary = binary_fingerprint(Path::new(&engines[0].executable));
        let mut root = stale_root(&display_path(&base), RootSource::Manual, false);
        root.engines = engines;

        let out = refresh_against_disk(ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![root],
            last_scan_at: Some(0),
        });
        assert_eq!(
            out.roots[0].engines[0].sync_version.as_deref(),
            Some("2026.09.01")
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    /// A Windows-style drive path off Windows (or a POSIX path on Windows) as a
    /// stored root path, the shape a `state.json` copied cross-machine carries.
    fn foreign_path() -> &'static str {
        if cfg!(windows) {
            "/Users/someone/Coilbox-master"
        } else {
            r"E:\Coilbox-master"
        }
    }

    #[test]
    fn refresh_against_disk_drops_foreign_auto_root_even_when_forced() {
        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![stale_root(foreign_path(), RootSource::Auto, true)],
            last_scan_at: Some(0),
        };
        let out = refresh_against_disk(state);
        assert!(
            out.roots.is_empty(),
            "a foreign-OS path is never a live root, forced or not"
        );
    }

    #[test]
    fn refresh_against_disk_drops_foreign_manual_root_instead_of_offering_recreate() {
        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![stale_root(foreign_path(), RootSource::Manual, false)],
            last_scan_at: Some(0),
        };
        let out = refresh_against_disk(state);
        assert!(
            out.roots.is_empty(),
            "a foreign manual root can never be recreated here, so it is dropped"
        );
    }

    #[test]
    fn refresh_against_disk_keeps_valid_local_root_alongside_a_dropped_foreign_one() {
        let base = std::env::temp_dir().join("coilbox_refresh_mixed_paths_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("games")).unwrap();

        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![
                stale_root(&display_path(&base), RootSource::Manual, false),
                stale_root(foreign_path(), RootSource::Auto, true),
            ],
            last_scan_at: Some(0),
        };
        let out = refresh_against_disk(state);
        assert_eq!(out.roots.len(), 1);
        assert!(out.roots[0].exists && out.roots[0].valid);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn refresh_against_disk_forced_root_is_invalid_once_it_vanishes() {
        let base = std::env::temp_dir().join("coilbox_refresh_forced_gone_test");
        let _ = std::fs::remove_dir_all(&base); // never created: simulates a gone folder

        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![stale_root(&display_path(&base), RootSource::Auto, true)],
            last_scan_at: Some(0),
        };
        let out = refresh_against_disk(state);
        assert!(
            out.roots.is_empty(),
            "forced must not keep a vanished auto root reporting itself as valid"
        );
    }

    #[test]
    fn ensure_portable_seed_in_noop_without_a_portable_app_dir() {
        let roots = vec![stale_root("/some/path", RootSource::Manual, false)];
        let out = ensure_portable_seed_in(roots.clone(), None);
        assert_eq!(out.len(), roots.len());
    }

    #[test]
    fn ensure_portable_seed_in_injects_a_fresh_root_when_absent() {
        let base = std::env::temp_dir().join("coilbox_ensure_portable_seed_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        let out = ensure_portable_seed_in(Vec::new(), Some(base.clone()));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].path, display_path(&canonical(&base)));
        assert!(out[0].portable);
        assert_eq!(out[0].forced, Some(true));
        assert!(out[0].exists);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn bundle_root_goes_last_and_lists_no_engines() {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path().join("pkg");
        let bundle = app.join(".coilbox/content");
        std::fs::create_dir_all(bundle.join("games")).unwrap();
        std::fs::write(bundle.join("games/sf.sdz"), b"g").unwrap();
        let engine = bundle.join("engine/linux64/105.1");
        std::fs::create_dir_all(&engine).unwrap();
        std::fs::write(engine.join("spring"), b"x").unwrap();

        let mut accs = auto_accs(Some(app.clone()), Vec::new());
        add_bundle_acc(&mut accs, Some(bundle.clone()));
        let roots: Vec<_> = accs.into_iter().map(|a| build_root(a, true, 0)).collect();
        assert_eq!(roots.len(), 2);
        assert!(!roots[0].bundled, "the player's own folder comes first");
        let b = &roots[1];
        assert!(b.bundled && b.valid && b.portable);
        assert_eq!(b.origins, vec!["bundled".to_string()]);
        assert!(
            b.engines.is_empty(),
            "a bundled engine is never run in place"
        );
        assert_eq!(b.counts.games, 1);

        // The same order on a read, whatever order the snapshot held.
        let read = ensure_bundle_last_in(vec![b.clone(), roots[0].clone()], Some(bundle.clone()));
        assert_eq!(
            read.iter().map(|r| r.bundled).collect::<Vec<_>>(),
            [false, true]
        );
        let refreshed = refresh_against_disk(ContentState {
            schema_version: SCHEMA_VERSION,
            roots: read,
            last_scan_at: None,
        });
        assert!(refreshed.roots[1].engines.is_empty());
    }

    #[test]
    fn ensure_bundle_last_in_adds_a_bundle_the_snapshot_predates() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = tmp.path().join("content");
        std::fs::create_dir_all(bundle.join("maps")).unwrap();
        let own = stale_root("/some/path", RootSource::Manual, false);
        let out = ensure_bundle_last_in(vec![own], Some(bundle.clone()));
        assert_eq!(out.len(), 2);
        assert!(out[1].bundled);

        // An empty bundle is nothing Spring would read, so it is not listed.
        let empty = tmp.path().join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert_eq!(ensure_bundle_last_in(Vec::new(), Some(empty)).len(), 0);
    }

    #[test]
    fn a_manual_root_at_the_bundle_is_marked_bundled_and_moved_last() {
        let mut accs = vec![
            Acc {
                canon: PathBuf::from("/b"),
                origins: vec!["manual".into()],
                source: RootSource::Manual,
                label: None,
                forced: false,
                portable: false,
                bundled: false,
                read_only: false,
            },
            Acc {
                canon: PathBuf::from("/a"),
                origins: vec!["portable".into()],
                source: RootSource::Auto,
                label: None,
                forced: true,
                portable: true,
                bundled: false,
                read_only: false,
            },
        ];
        add_bundle_acc(&mut accs, Some(PathBuf::from("/b")));
        assert_eq!(accs.len(), 2);
        assert_eq!(accs[1].canon, PathBuf::from("/b"));
        assert!(accs[1].bundled);
    }

    #[test]
    fn ensure_portable_seed_in_does_not_duplicate_an_existing_entry() {
        let base = std::env::temp_dir().join("coilbox_ensure_portable_seed_dup_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let existing = stale_root(&display_path(&canonical(&base)), RootSource::Auto, true);

        let out = ensure_portable_seed_in(vec![existing], Some(base.clone()));
        assert_eq!(out.len(), 1, "an already-fresh app-dir entry is left alone");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn ensure_portable_seed_in_recovers_after_a_dead_cross_machine_snapshot() {
        // Issue #524: the only root in a copied snapshot is a dead foreign path
        // baked in on another machine. Once `refresh_against_disk` drops it,
        // `ensure_portable_seed_in` must still supply a live root at *this*
        // machine's portable anchor rather than leaving the app un-set-up.
        let base = std::env::temp_dir().join("coilbox_ensure_portable_seed_crossmachine_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();

        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![stale_root(foreign_path(), RootSource::Auto, true)],
            last_scan_at: Some(0),
        };
        let refreshed = refresh_against_disk(state);
        assert!(refreshed.roots.is_empty());

        let seeded = ensure_portable_seed_in(refreshed.roots, Some(base.clone()));
        assert_eq!(seeded.len(), 1);
        assert!(seeded[0].exists && seeded[0].valid);
        assert_eq!(seeded[0].path, display_path(&canonical(&base)));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn content_list_engines_recovers_engines_after_a_dead_cross_machine_snapshot() {
        // Issue #539: content_list_engines shares refresh_against_disk with
        // content_state_load but was missing the ensure_portable_seed re-anchoring
        // from #524, so a copied snapshot with only a dead foreign root listed no
        // engines even though a valid portable folder with an installed engine sat
        // right next to the executable. This mirrors that sequence directly.
        let base = std::env::temp_dir().join("coilbox_list_engines_crossmachine_test");
        let _ = std::fs::remove_dir_all(&base);
        let engine_dir = base.join("engine").join("105.1.1");
        std::fs::create_dir_all(&engine_dir).unwrap();
        std::fs::write(engine_dir.join("spring"), b"fake").unwrap();

        let state = ContentState {
            schema_version: SCHEMA_VERSION,
            roots: vec![stale_root(foreign_path(), RootSource::Auto, true)],
            last_scan_at: Some(0),
        };
        let refreshed = refresh_against_disk(state);
        assert!(refreshed.roots.is_empty());

        let seeded = ensure_portable_seed_in(refreshed.roots, Some(base.clone()));
        let engines: Vec<_> = seeded.into_iter().flat_map(|r| r.engines).collect();
        assert_eq!(
            engines.len(),
            1,
            "the re-anchored portable root's engine must surface in the flattened list"
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    fn origins(o: &[&str]) -> Vec<String> {
        o.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_zerok_root_is_read_only_by_default() {
        assert!(effective_read_only(&origins(&["zerok"]), false, None));
        assert!(effective_read_only(
            &origins(&["steam", "zerok"]),
            false,
            None
        ));
        assert!(!effective_read_only(&origins(&["standard"]), false, None));
    }

    #[test]
    fn a_bar_root_is_read_only_by_default() {
        for origin in ["bar", "bar-assets"] {
            assert!(effective_read_only(&origins(&[origin]), false, None));
            assert!(effective_read_only(
                &origins(&["manual", origin]),
                false,
                None
            ));
            assert!(!effective_read_only(
                &origins(&[origin]),
                false,
                Some(false)
            ));
        }
    }

    #[test]
    fn a_bar_origin_saved_on_macos_does_not_make_a_folder_read_only() {
        let mut saved = origins(&["prd-default", "bar"]);
        drop_stale_origins(paths::Os::Mac, &mut saved);
        assert_eq!(saved, origins(&["prd-default"]));
        assert!(!effective_read_only(&saved, false, None));

        for os in [paths::Os::Linux, paths::Os::Windows] {
            let mut kept = origins(&["bar", "bar-assets"]);
            drop_stale_origins(os, &mut kept);
            assert_eq!(kept, origins(&["bar", "bar-assets"]));
        }
        let mut assets = origins(&["bar-assets"]);
        drop_stale_origins(paths::Os::Mac, &mut assets);
        assert_eq!(assets, origins(&["bar-assets"]));
    }

    #[test]
    fn an_override_wins_over_the_default() {
        assert!(!effective_read_only(
            &origins(&["zerok"]),
            false,
            Some(false)
        ));
        assert!(effective_read_only(
            &origins(&["standard"]),
            false,
            Some(true)
        ));
    }

    #[test]
    fn the_bundle_is_read_only_whatever_the_override_says() {
        assert!(effective_read_only(
            &origins(&["bundled"]),
            true,
            Some(false)
        ));
    }

    #[test]
    fn apply_read_only_matches_overrides_by_canonical_path() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("data");
        std::fs::create_dir_all(&dir).unwrap();
        let mut zk = stale_root(&display_path(&canonical(&dir)), RootSource::Auto, false);
        zk.origins = origins(&["zerok"]);
        let mut roots = vec![zk];
        apply_read_only(&mut roots, &[]);
        assert!(roots[0].read_only);
        let over = vec![ReadOnlyOverride {
            path: display_path(&dir),
            read_only: false,
        }];
        apply_read_only(&mut roots, &over);
        assert!(!roots[0].read_only);
        assert!(matches!(roots[0].source, RootSource::Auto));
    }

    #[test]
    fn set_override_stores_only_a_value_that_differs_from_the_default() {
        let tmp = tempfile::tempdir().unwrap();
        let canon = canonical(tmp.path());
        let mut overrides = Vec::new();
        set_override(&mut overrides, &canon, true, false);
        assert_eq!(overrides.len(), 1);
        assert!(overrides[0].read_only);
        set_override(&mut overrides, &canon, false, false);
        assert!(overrides.is_empty());
    }

    #[test]
    fn overrides_survive_a_store_round_trip_and_an_old_store_still_loads() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("state.json");
        let store = StoreFile {
            schema_version: SCHEMA_VERSION,
            read_only: vec![ReadOnlyOverride {
                path: "/games/Zero-K".into(),
                read_only: false,
            }],
            ..Default::default()
        };
        save_store(&p, &store).unwrap();
        let back = load_store(&p).unwrap();
        assert_eq!(back.read_only, store.read_only);

        let old = tmp.path().join("old.json");
        std::fs::write(&old, r#"{"schemaVersion":1,"userRoots":[]}"#).unwrap();
        assert!(load_store(&old).unwrap().read_only.is_empty());
    }

    #[test]
    fn a_state_without_the_read_only_field_reads_as_writable() {
        let mut v = serde_json::to_value(stale_root("/x", RootSource::Auto, false)).unwrap();
        v.as_object_mut().unwrap().remove("readOnly");
        let root: ContentRoot = serde_json::from_value(v).unwrap();
        assert!(!root.read_only);
    }

    #[test]
    fn a_saved_zerok_folder_keeps_zerok_probing_on() {
        let mut root = stale_root("/x", RootSource::Auto, false);
        root.origins = origins(&["zerok"]);
        let mut store = StoreFile {
            snapshot: Some(ContentState {
                roots: vec![root],
                ..Default::default()
            }),
            ..Default::default()
        };
        assert!(has_zerok_root(&store));

        store.snapshot.as_mut().unwrap().roots[0].origins = origins(&["standard"]);
        assert!(!has_zerok_root(&store));
        assert!(!has_zerok_root(&StoreFile::default()));
    }

    #[test]
    fn save_folders_offers_the_writable_folders_that_are_there() {
        let root = |path: &str, exists: bool, read_only: bool| {
            let mut r = stale_root(path, RootSource::Auto, false);
            r.id = path.into();
            r.exists = exists;
            r.read_only = read_only;
            r
        };
        let state = ContentState {
            roots: vec![
                root("/bar", true, true),
                root("/unplugged", false, false),
                root("/spring", true, false),
                root("/pkg/game", true, false),
            ],
            ..Default::default()
        };
        let ids = |f: coilbox_proc::SaveFolders| -> Vec<String> {
            f.writable.into_iter().map(|(id, _)| id).collect()
        };

        let installed = save_folders(&state, None);
        assert_eq!(installed.read_only, vec![PathBuf::from("/bar")]);
        assert_eq!(ids(installed), ["/spring", "/pkg/game"]);
        // A portable coilbox saves inside its package when it can.
        assert_eq!(
            ids(save_folders(&state, Some(Path::new("/pkg")))),
            ["/pkg/game"]
        );
        assert_eq!(
            ids(save_folders(&state, Some(Path::new("/other")))),
            ["/spring", "/pkg/game"]
        );
    }

    #[test]
    fn the_download_folder_is_read_from_the_settings_file() {
        let file = |config: &str| serde_json::json!({ "downloads.config": config }).to_string();
        assert_eq!(
            download_choice(Some(&file(r#"{"writeRootId":"abc"}"#))),
            Some("abc".to_string())
        );
        assert_eq!(download_choice(Some(&file(r#"{"rapidRepos":[]}"#))), None);
        assert_eq!(download_choice(Some("not json")), None);
        assert_eq!(download_choice(None), None);
    }

    #[test]
    fn a_read_only_folder_lists_what_its_engine_saved_elsewhere() {
        let tmp = tempfile::tempdir().unwrap();
        let (bar, own) = (tmp.path().join("bar"), tmp.path().join("spring"));
        for dir in [&bar, &own] {
            std::fs::create_dir_all(dir.join("demos")).unwrap();
            std::fs::create_dir_all(dir.join("Saves")).unwrap();
        }
        std::fs::write(own.join("demos/new.sdfz"), b"x").unwrap();
        std::fs::write(own.join("Saves/new.ssf"), b"x").unwrap();
        coilbox_proc::set_save_folders(coilbox_proc::SaveFolders {
            read_only: vec![bar.clone()],
            writable: vec![("own".into(), own.clone())],
            ..Default::default()
        });

        let replays: Vec<PathBuf> = demo::demo_file_entries(&bar)
            .into_iter()
            .map(|e| e.path)
            .collect();
        assert_eq!(replays, vec![own.join("demos/new.sdfz")]);
        let saves: Vec<String> = savegame::list_saves(&bar)
            .into_iter()
            .map(|s| s.path)
            .collect();
        assert_eq!(saves, vec![own.join("Saves/new.ssf").display().to_string()]);
    }
}
