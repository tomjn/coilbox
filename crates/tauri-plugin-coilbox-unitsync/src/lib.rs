//! unitsync content-scan plugin (Rust half). It owns no FFI itself — it spawns
//! the bundled `coilbox-unitsync-worker` sidecar, which loads the engine's
//! `libunitsync` out-of-process so a unitsync crash can't take the app down.
//!
//! Each command resolves the worker and the engine's library, sets the child's
//! loader-path + `SPRING_DATADIR` env at launch (so the dynamic loader can
//! resolve unitsync's sibling libraries on macOS, where env set *after* launch
//! is ignored), has it answered under a timeout, and passes its JSON straight
//! through inside the [`CliResult`] envelope.
//!
//! A read is answered by a worker that stays running between reads, so the
//! engine's `Init` is paid once and not once per read (issue #3722). `pool`
//! keeps those. A few reads still start a worker of their own: see [`Via`].

#[cfg(debug_assertions)]
mod devstats;
mod lastscan;
mod modelcache;
mod pool;
mod readmodel;
mod renderindex;
mod sidecar;

use base64::Engine;
use coilbox_unit_class::{classify, UnitTraits};
use coilbox_unitsync_worker::matchsetup::MatchSetup;
use coilbox_unitsync_worker::protocol;
use coilbox_unitsync_worker::{cached, RenderSource};
use picoframe_core::CliResult;
pub use readmodel::{read_model_blocking, ReadModel, ReadModelSummary};
use sidecar::{
    build_archive_extract_args, build_archive_file_args, build_archive_members_args,
    build_archive_tree_args, build_args, build_compat_palette_args, build_config_args,
    build_config_set_args, build_convert_3do_args, build_custom_params_args, build_defs_probe_args,
    build_faction_logos_args, build_feature_defs_args, build_game_args, build_game_headers_args,
    build_height_field_args, build_heightmap_args, build_lua_args, build_lua_compat_args,
    build_lua_repl_args, build_map_features_args, build_map_info_args, build_map_meta_args,
    build_map_skybox_args, build_map_texture_args, build_metal_field_args, build_metalmap_args,
    build_minimap_args, build_skirmish_ai_args, build_thumbnails_args, build_unit_buildpics_args,
    build_unit_dataset_args, build_unit_defs_args, build_unit_icons_args, build_unit_model_args,
    build_unit_models_args, build_unit_render_args, build_unit_render_keys_args,
    build_unit_script_args, find_unitsync, resolve_sidecar,
};
use std::collections::HashMap;
use std::io::{BufRead, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Runtime};

const WORKER_MISSING: &str =
    "unitsync worker not found. Bundle it via tauri.conf.json `externalBin` or set UNITSYNC_WORKER.";

/// Scans/thumbnails rebuild per-archive state on big content roots; give them
/// generous room. Cancellation (below) is the primary stop mechanism; this is a
/// safety net against a wedged worker, not a normal-path limit.
const SCAN_TIMEOUT: Duration = Duration::from_secs(300);
/// A unit model read, one model or a batch (issue #1916).
///
/// The slowest read measured was 36.87s, one of 666 run sixteen at a time over
/// XTA and Basically OTA. A whole roster in one batch took at most 2.96s
/// (Zero-K), and a cold engine archive cache costs 23.4s on top once. This is a
/// little over three times the slowest, so a read that gets here is stuck rather
/// than slow, and the screen asking for it says so and offers a retry.
const MODEL_TIMEOUT: Duration = Duration::from_secs(120);
/// A single minimap is a fast, bounded operation.
const MINIMAP_TIMEOUT: Duration = Duration::from_secs(30);
/// REPL replay re-runs the whole session each eval, so its cost grows with
/// session length — give it more headroom than the one-shot console.
const LUA_TIMEOUT: Duration = Duration::from_secs(60);

/// The timeout error string for an operation, e.g. "unitsync scan timed out after 300s".
fn fmt_timeout(what: &str, timeout: Duration) -> String {
    format!("unitsync {what} timed out after {}s", timeout.as_secs())
}

/// Maps a caller-supplied operation id to its cancel flag, so `unitsync_cancel`
/// can signal a running scan/thumbnail worker to stop.
fn cancel_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REG: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Register a cancel flag for `op_id` (replacing any stale one) and return it.
fn register_cancel(op_id: &str) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    cancel_registry()
        .lock()
        .unwrap()
        .insert(op_id.to_string(), flag.clone());
    flag
}

/// Drop the flag for `op_id` once its operation finishes.
fn unregister_cancel(op_id: &str) {
    cancel_registry().lock().unwrap().remove(op_id);
}

/// Subdirectory of the app cache dir holding rendered minimap/thumbnail PNGs.
const THUMB_CACHE_SUBDIR: &str = "coilbox-unitsync-thumbs";

/// Subdirectory of the app cache dir holding resolved game-header JPEGs.
const HEADER_CACHE_SUBDIR: &str = "coilbox-unitsync-headers";

/// Subdirectory of the app cache dir holding resolved unit build icons: one JSON
/// record per unit, and the icon itself as a PNG beside it.
const BUILDPIC_CACHE_SUBDIR: &str = "coilbox-unitsync-buildpics";
const FACTION_LOGO_CACHE_SUBDIR: &str = "coilbox-unitsync-faction-logos";
const INFO_CACHE_SUBDIR: &str = "coilbox-unitsync-info";

/// Subdirectory of the app cache dir holding the last good scan of each target.
const LAST_SCAN_SUBDIR: &str = "coilbox-unitsync-last-scan";

/// Subdirectory of the app cache dir holding textures copied out of a game
/// archive for the unit-model viewer, raw and undecoded.
const MODEL_TEXTURE_SUBDIR: &str = "coilbox-unitsync-model-textures";

/// Subdirectory of the app cache dir holding encoded assets for the hub, named
/// after the hash of their own bytes.
///
/// Under the cache dir rather than the data dir because every file in it can be
/// made again from the archives, and the hub is where they end up rather than
/// here. The uploader (#1633) reads the path off the row it is given.
const HUB_ASSET_SUBDIR: &str = "coilbox-hub-assets";

/// The on-disk PNG cache directory for minimaps/thumbnails, under the app cache
/// dir. `None` when the platform can't resolve a cache dir — caching is then
/// simply skipped (same pattern as the mapconv plugin's thumbnail cache). Public
/// because the asset protocol serves this folder as its `unitsyncthumb` root.
pub fn thumb_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(THUMB_CACHE_SUBDIR))
}

/// The on-disk header cache directory, under the app cache dir. `None` when the
/// platform can't resolve a cache dir (caching is then skipped). Public because
/// the asset protocol serves this folder as its `unitsyncheader` root.
pub fn header_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(HEADER_CACHE_SUBDIR))
}

/// The on-disk unit build-icon cache directory, under the app cache dir. `None`
/// when the platform can't resolve a cache dir (caching is then skipped). Public
/// because the asset protocol serves this folder as its `unitsyncbuildpic` root.
pub fn buildpic_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(BUILDPIC_CACHE_SUBDIR))
}

/// The on-disk faction-logo cache directory, under the app cache dir. `None` when
/// the platform can't resolve a cache dir (caching is then skipped). Public
/// because the asset protocol serves this folder as its `unitsyncfactionlogo`
/// root.
pub fn faction_logo_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(FACTION_LOGO_CACHE_SUBDIR))
}

/// The on-disk game/map info-blob cache directory, under the app cache dir.
/// `None` when the platform can't resolve a cache dir (caching is then skipped).
fn info_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(INFO_CACHE_SUBDIR))
}

/// Where the unit-model viewer's extracted textures live, under the app cache
/// dir. Public because the asset protocol serves this folder as its `unitmodel`
/// root: the textures are raw archive bytes, up to a 64 MiB compressed atlas,
/// which the webview loads over the protocol rather than through the IPC.
/// `None` when the platform can't resolve a cache dir, and the viewer then draws
/// the model untextured and says why.
pub fn model_texture_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(MODEL_TEXTURE_SUBDIR))
}

/// Where encoded hub assets are written, under the app cache dir. `None` when the
/// platform cannot resolve a cache dir, and a render then has nowhere to go and
/// says so rather than writing somewhere arbitrary.
///
/// Public because the asset protocol serves this folder as its `hubasset` root:
/// a render coilbox drew is a picture of a unit whether or not it ever reaches
/// the hub, and the webview reads it back through `./renderindex.rs` (issue
/// #1724).
pub fn hub_asset_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(HUB_ASSET_SUBDIR))
}

/// The platform's shared-library search variable.
fn loader_var() -> &'static str {
    if cfg!(target_os = "macos") {
        "DYLD_LIBRARY_PATH"
    } else if cfg!(windows) {
        "PATH"
    } else {
        "LD_LIBRARY_PATH"
    }
}

/// Env to set on the worker child: point unitsync at the content root, name the
/// other content folders for it to read after that one, and put the engine dir
/// on the loader path so libunitsync's sibling libraries resolve.
fn loader_envs(engine_dir: &Path, datadir: &str) -> Vec<(String, String)> {
    let var = loader_var();
    let sep = if cfg!(windows) { ';' } else { ':' };
    let existing = std::env::var(var).unwrap_or_default();
    let dir = engine_dir.display().to_string();
    let value = if existing.is_empty() {
        dir
    } else {
        format!("{dir}{sep}{existing}")
    };
    let mut envs = vec![
        ("SPRING_DATADIR".into(), datadir.to_string()),
        (
            "COILBOX_EXTRA_DATADIRS".into(),
            coilbox_proc::extra_datadirs(datadir),
        ),
        (var.to_string(), value),
    ];
    envs.extend(coilbox_proc::isolation_env(
        coilbox_portable::is_portable(),
        engine_dir,
    ));
    envs.extend(coilbox_proc::write_dir_env(
        coilbox_portable::is_portable(),
        Path::new(datadir),
    ));
    if let Some(file) = coilbox_proc::exclusive_config(
        coilbox_portable::is_portable(),
        engine_dir,
        Path::new(datadir),
    ) {
        envs.push((
            protocol::SETTINGS_FILE_ENV.into(),
            file.display().to_string(),
        ));
    }
    envs
}

/// Run a one-shot worker to completion, reading stdout on a thread (so a large
/// JSON dump can't deadlock against a full pipe) and killing it past the timeout. The
/// worker emits its JSON — including any in-band error list — on stdout even when
/// it exits non-zero, so non-empty stdout is always preferred.
fn run_worker_blocking(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: String,
    cancel: Option<Arc<AtomicBool>>,
) -> Result<String, String> {
    let mut cmd = coilbox_proc::command(&bin);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in &envs {
        cmd.env(k, v);
    }
    #[cfg(debug_assertions)]
    cmd.env(devstats::TIMINGS_ENV, "1");
    #[cfg(debug_assertions)]
    let mut dev_run = devstats::WorkerRun::start(&what);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start unitsync worker: {e}"))?;
    #[cfg(debug_assertions)]
    devstats::worker_started(child.id(), "one-shot");

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_handle = std::thread::spawn(move || read_to_string(stdout));
    let err_handle = std::thread::spawn(move || read_to_string(stderr));

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("unitsync {what} cancelled"));
                }
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(fmt_timeout(&what, timeout));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("error waiting for unitsync worker: {e}")),
        }
    };

    let out = out_handle.join().unwrap_or_default();
    let err = err_handle.join().unwrap_or_default();
    #[cfg(debug_assertions)]
    let err = dev_run.take_timings(err);

    #[cfg(debug_assertions)]
    if !err.trim().is_empty() {
        eprintln!("[unitsync-worker stderr] {}", err.trim());
    }

    if out.trim().is_empty() {
        let code = status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "terminated by signal".into());
        let detail = err.trim();
        return Err(format!(
            "unitsync worker produced no output (exit {code}){}",
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {detail}")
            }
        ));
    }
    Ok(out)
}

/// Run the worker, forwarding the progress lines it prints as it goes and
/// keeping the last line as the result.
///
/// The other modes here answer in one JSON blob at the end, which is fine when
/// the end is a second away. Converting a game's models is 720 files on
/// Balanced Annihilation, and a window that sits still for the length of that
/// is a window nobody can tell from a hung one. So `--convert-3do` prints a
/// line per model as it works, this reads them a line at a time rather than
/// waiting for the pipe to close, and each one goes straight to the webview.
///
/// A progress line is a JSON object with a `progress` key and the result is a
/// JSON object without one, so telling them apart needs no sentinel prefix and
/// no second stream. The last line that is not progress is the result, which
/// means a worker that printed nothing at all is an error rather than an empty
/// success.
fn run_worker_streaming(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: String,
    cancel: Option<Arc<AtomicBool>>,
    on_progress: impl FnMut(serde_json::Value) + Send + 'static,
) -> Result<String, String> {
    let mut cmd = coilbox_proc::command(&bin);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in &envs {
        cmd.env(k, v);
    }
    #[cfg(debug_assertions)]
    cmd.env(devstats::TIMINGS_ENV, "1");
    #[cfg(debug_assertions)]
    let mut dev_run = devstats::WorkerRun::start(&what);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start unitsync worker: {e}"))?;
    #[cfg(debug_assertions)]
    devstats::worker_started(child.id(), "one-shot");

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let out_handle = std::thread::spawn(move || match stdout {
        Some(stdout) => split_progress(std::io::BufReader::new(stdout), on_progress),
        None => String::new(),
    });
    let err_handle = std::thread::spawn(move || read_to_string(stderr));

    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if cancel.as_ref().is_some_and(|c| c.load(Ordering::Relaxed)) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("unitsync {what} cancelled"));
                }
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(fmt_timeout(&what, timeout));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("error waiting for unitsync worker: {e}")),
        }
    };

    let out = out_handle.join().unwrap_or_default();
    let err = err_handle.join().unwrap_or_default();
    #[cfg(debug_assertions)]
    let err = dev_run.take_timings(err);

    #[cfg(debug_assertions)]
    if !err.trim().is_empty() {
        eprintln!("[unitsync-worker stderr] {}", err.trim());
    }

    if out.trim().is_empty() {
        let code = status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "terminated by signal".into());
        let detail = err.trim();
        return Err(format!(
            "unitsync worker produced no output (exit {code}){}",
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {detail}")
            }
        ));
    }
    Ok(out)
}

/// Hand each progress line of `reader` to `on_progress` as it arrives, and
/// answer with the last line that is not progress.
fn split_progress(reader: impl BufRead, mut on_progress: impl FnMut(serde_json::Value)) -> String {
    let mut result = String::new();
    for line in reader.lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<serde_json::Value>(&line) {
            Ok(value) if value.get("progress").is_some() => {
                on_progress(value["progress"].clone());
            }
            // Anything else is the result, or a line from a worker that
            // died mid-write. Keeping the last one either way means a
            // partial line cannot be mistaken for the answer.
            _ => result = line,
        }
    }
    result
}

fn read_to_string<R: Read>(reader: Option<R>) -> String {
    let mut buf = String::new();
    if let Some(mut r) = reader {
        let _ = r.read_to_string(&mut buf);
    }
    buf
}

/// Write a Lua script to a uniquely-named temp file and return its path. Scripts
/// are passed to the worker by path (not as a CLI arg) because args have length
/// limits and a console script can be large. The caller removes the file after
/// the worker exits.
fn write_temp_script(source: &str) -> Result<PathBuf, String> {
    let mut path = std::env::temp_dir();
    let pid = std::process::id();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    path.push(format!("coilbox-lua-{pid}-{nanos}.lua"));
    std::fs::write(&path, source).map_err(|e| format!("could not write temp Lua script: {e}"))?;
    Ok(path)
}

/// Write a render's RGBA to a uniquely-named temp file and return its path, for
/// the same reason `write_temp_script` exists: the payload is far past what an
/// argument holds. The caller removes it once the worker has exited.
fn write_temp_pixels(rgba: &[u8]) -> Result<PathBuf, String> {
    let mut path = std::env::temp_dir();
    let pid = std::process::id();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    path.push(format!("coilbox-render-{pid}-{nanos}.rgba"));
    std::fs::write(&path, rgba).map_err(|e| format!("could not write the render's pixels: {e}"))?;
    Ok(path)
}

/// Write the units of a render-key batch to a uniquely-named temp file, for the
/// same reason the two above exist: a whole game's roster is tens of kilobytes,
/// which is past what Windows takes on a command line. The caller removes it once
/// the worker has exited.
fn write_temp_list(what: &str, list: &str) -> Result<PathBuf, String> {
    let mut path = std::env::temp_dir();
    let pid = std::process::id();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    path.push(format!("coilbox-{what}-{pid}-{nanos}.json"));
    std::fs::write(&path, list).map_err(|e| format!("could not write the {what} list: {e}"))?;
    Ok(path)
}

/// Resolve the worker binary, the engine's `libunitsync.*`, and the engine dir
/// (used for both args and the child's loader-path env). Shared by both commands.
fn prepare(engine_path: &str) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let bin = resolve_sidecar().ok_or_else(|| WORKER_MISSING.to_string())?;
    let libpath = find_unitsync(Path::new(engine_path))
        .ok_or_else(|| format!("no libunitsync found in engine dir {engine_path}"))?;
    let engine_dir = libpath
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from(engine_path));
    Ok((bin, libpath, engine_dir))
}

/// The thumbnail cache key for a map, from what the content scan knows of it.
fn thumb_key(
    map_name: &str,
    archive_path: Option<&str>,
    file_name: Option<&str>,
) -> Option<String> {
    cached::thumb_key_for(map_name, archive_path.map(Path::new), file_name)
}

/// A read answered from the cache, or `None` when there is no answer there and a
/// worker has to be asked (issue #3714). Dev builds log each one beside the
/// worker runs, so a screen's cost can be counted from one log.
fn answered(what: &str, hit: Option<serde_json::Value>) -> Option<CliResult> {
    let value = hit?;
    #[cfg(debug_assertions)]
    devstats::cache_hit(what);
    #[cfg(not(debug_assertions))]
    let _ = what;
    Some(CliResult::ok(value))
}

/// Which worker answers a read.
#[derive(Clone, Copy)]
enum Via {
    /// One that stays running, of the kind named, unless the read ahead of this
    /// one has held it for `patience` or longer. Nearly every read.
    Running {
        kind: pool::Kind,
        patience: Duration,
    },
    /// One started for this read alone. Two sorts of read:
    ///
    /// The engine config read and write, which a running worker refuses
    /// (`serve.rs` in the worker says why) and which run no `Init`, so there is
    /// nothing to save.
    ///
    /// The Lua console, the Lua REPL and the defs probe, which run code the
    /// user wrote. A loop that never ends there holds its worker until the
    /// timeout, and in a worker of its own that holds up nothing else.
    OneShot,
}

/// How long one read may hold a running worker before the reads queued behind
/// it stop waiting and each start a worker of their own.
///
/// [`MINIMAP_TIMEOUT`], the time this file already gives a fast single read
/// before calling it stuck. A read queued behind one that has run that long is
/// behind a read that is stuck or as good as, and without this would wait out
/// the whole of that read's timeout, up to [`SCAN_TIMEOUT`]. Over thirty
/// uncached map pages the longest any read took from being asked for to being
/// answered, its own wait in the queue included, was 13.4s, so ordinary reads
/// stay well under it and still share one `Init`.
const HELD_TOO_LONG: Duration = MINIMAP_TIMEOUT;

/// The value given for `flag` in a worker argument list.
fn flag_value<'a>(args: &'a [String], flag: &str) -> Option<&'a str> {
    let at = args.iter().position(|a| a == flag)?;
    args.get(at + 1).map(String::as_str)
}

/// Have a running worker answer one read, and return what it printed.
///
/// The same contract as [`run_worker_blocking`]: the worker prints its JSON,
/// including any error list in it, whatever its exit code, so output is
/// preferred and only a read that printed nothing is an error.
fn run_served_blocking(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: String,
    cancel: Option<Arc<AtomicBool>>,
    queue: (pool::Kind, Duration),
) -> Result<String, String> {
    let served = ask_lane(
        &bin,
        &args,
        &envs,
        timeout,
        &what,
        cancel.as_ref(),
        queue,
        &mut |_| {},
    )?;
    match served {
        Some(output) => Ok(output),
        None => run_worker_blocking(bin, args, envs, timeout, what, cancel),
    }
}

/// [`run_served_blocking`], handing each line of progress the read prints to
/// `on_progress` as it arrives, as [`run_worker_streaming`] does, and answering
/// with the last line that is not progress.
#[allow(clippy::too_many_arguments)]
fn run_served_streaming(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: String,
    cancel: Option<Arc<AtomicBool>>,
    queue: (pool::Kind, Duration),
    mut on_progress: impl FnMut(serde_json::Value) + Send + 'static,
) -> Result<String, String> {
    let served = ask_lane(
        &bin,
        &args,
        &envs,
        timeout,
        &what,
        cancel.as_ref(),
        queue,
        &mut |line| {
            split_progress(line, &mut on_progress);
        },
    )?;
    match served {
        Some(output) => Ok(split_progress(output.as_bytes(), |_| {})),
        None => run_worker_streaming(bin, args, envs, timeout, what, cancel, on_progress),
    }
}

/// Send one read to the lane `queue` names. `Ok(None)` when the read ahead of it
/// has held the worker too long, so the caller has to start a worker of its own.
#[allow(clippy::too_many_arguments)]
fn ask_lane(
    bin: &Path,
    args: &[String],
    envs: &[(String, String)],
    timeout: Duration,
    what: &str,
    cancel: Option<&Arc<AtomicBool>>,
    (kind, patience): (pool::Kind, Duration),
    on_progress: &mut dyn FnMut(&[u8]),
) -> Result<Option<String>, String> {
    let (Some(lib), Some(datadir)) = (flag_value(args, "--lib"), flag_value(args, "--datadir"))
    else {
        return Ok(None);
    };
    #[cfg(debug_assertions)]
    let envs = &[
        envs,
        &[(devstats::TIMINGS_ENV.to_string(), "1".to_string())],
    ]
    .concat();
    #[cfg(debug_assertions)]
    let mut dev_run = devstats::WorkerRun::start(what);

    let job = pool::Job {
        args,
        timeout,
        what,
        cancel: cancel.map(Arc::as_ref),
        patience,
    };
    let ran = pool::lane(bin, lib, datadir, envs, kind).run(&job, on_progress)?;
    let served = match ran {
        pool::Ran::Served(served) => served,
        pool::Ran::Busy => {
            // The one-shot run logs this read itself.
            #[cfg(debug_assertions)]
            dev_run.handed_on(kind.name());
            return Ok(None);
        }
    };
    #[cfg(debug_assertions)]
    {
        if let Some(pid) = served.started {
            devstats::worker_started(pid, kind.name());
        }
        if let Some(init) = served.init {
            dev_run.ran_init(init.lock_wait_ms, init.call_ms);
        }
        dev_run.ran_mounts(&served.mount_ms);
    }

    if served.output.iter().all(u8::is_ascii_whitespace) {
        return Err(format!(
            "unitsync worker produced no output (exit {})",
            served.code
        ));
    }
    String::from_utf8(served.output)
        .map(Some)
        .map_err(|e| format!("unitsync worker output is not valid UTF-8: {e}"))
}

/// [`run_served_blocking`] on the engine's page worker, for a blocking caller
/// that makes many reads in a row, such as a compat build (issue #4895). Each one
/// started its own worker before, and `Init` was most of what each one took.
fn run_page_blocking(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: &str,
) -> Result<String, String> {
    let queue = (pool::Kind::Page, HELD_TOO_LONG);
    run_served_blocking(bin, args, envs, timeout, what.to_string(), None, queue)
}

/// Have a worker answer one read and parse its JSON into a `CliResult`. `what`
/// names the operation for error messages.
async fn run_via(
    via: Via,
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: &str,
    cancel: Option<Arc<AtomicBool>>,
) -> CliResult {
    let what_owned = what.to_string();
    let result = tauri::async_runtime::spawn_blocking(move || match via {
        Via::Running { kind, patience } => {
            let queue = (kind, patience);
            run_served_blocking(bin, args, envs, timeout, what_owned, cancel, queue)
        }
        Via::OneShot => run_worker_blocking(bin, args, envs, timeout, what_owned, cancel),
    })
    .await;
    match result {
        Ok(Ok(stdout)) => match serde_json::from_str::<serde_json::Value>(&stdout) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not parse unitsync output: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("{what} task failed: {e}")),
    }
}

/// A read of one map, game or archive, answered by the engine's page worker.
async fn run_worker(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: &str,
    cancel: Option<Arc<AtomicBool>>,
) -> CliResult {
    let via = Via::Running {
        kind: pool::Kind::Page,
        patience: HELD_TOO_LONG,
    };
    run_via(via, bin, args, envs, timeout, what, cancel).await
}

/// A walk of every map or every game, answered by the engine's library worker
/// so a page read never queues behind it.
async fn run_library_worker(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    timeout: Duration,
    what: &str,
    cancel: Option<Arc<AtomicBool>>,
) -> CliResult {
    let via = Via::Running {
        kind: pool::Kind::Library,
        patience: HELD_TOO_LONG,
    };
    run_via(via, bin, args, envs, timeout, what, cancel).await
}

/// The scan, answered by the engine's library worker when that is free and by a
/// worker of its own when it is not.
///
/// The lists on screen wait on the scan, and the walks that share the library
/// worker ran for 27.9s, 14.4s and 3.6s with coilbox's caches empty. So a scan
/// waits behind none of them. Its patience is zero, which costs it one `Init`
/// when the worker is busy, the same as it cost before workers stayed running.
async fn run_scan_worker(
    bin: PathBuf,
    args: Vec<String>,
    envs: Vec<(String, String)>,
    cancel: Option<Arc<AtomicBool>>,
) -> CliResult {
    let via = Via::Running {
        kind: pool::Kind::Library,
        patience: Duration::ZERO,
    };
    run_via(via, bin, args, envs, SCAN_TIMEOUT, "scan", cancel).await
}

/// `unitsync_scan` — scan one content root with one engine's libunitsync,
/// returning its maps, games, archives and metadata. `engine_path` is the engine
/// dir holding `libunitsync.*`; `data_dir` is the content root to enumerate.
#[tauri::command]
async fn unitsync_scan(engine_path: String, data_dir: String, op_id: Option<String>) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_args(&libpath.to_string_lossy(), &data_dir);
    let envs = loader_envs(&engine_dir, &data_dir);
    let cancel = op_id.as_deref().map(register_cancel);
    let res = run_scan_worker(bin, args, envs, cancel).await;
    if let Some(id) = op_id.as_deref() {
        unregister_cancel(id);
    }
    res
}

/// `unitsync_last_scan_write` keeps a good scan on disk as the next launch's first
/// paint. The caller writes only a scan that succeeded, so a failed one never
/// replaces a good one.
#[tauri::command]
async fn unitsync_last_scan_write<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    scan: serde_json::Value,
) -> CliResult {
    let Some(dir) = coilbox_portable::cache_dir(&app)
        .ok()
        .map(|d| d.join(LAST_SCAN_SUBDIR))
    else {
        return CliResult::err("no cache directory on this platform".to_string());
    };
    match lastscan::save(&dir, &engine_path, &data_dir, &scan) {
        Ok(()) => CliResult::ok(serde_json::Value::Null),
        Err(e) => CliResult::err(e),
    }
}

/// `unitsync_last_scan_read` returns the saved scan for a target, or null when
/// there is none, it is unreadable, or it is from another format version.
#[tauri::command]
async fn unitsync_last_scan_read<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
) -> CliResult {
    let saved = coilbox_portable::cache_dir(&app)
        .ok()
        .and_then(|d| lastscan::load(&d.join(LAST_SCAN_SUBDIR), &engine_path, &data_dir));
    CliResult::ok(saved.unwrap_or(serde_json::Value::Null))
}

/// `unitsync_minimap` — render one map's minimap as a PNG data URL. `mip` selects
/// resolution (`1024 >> mip` px per side; defaults to 1 = 512px).
#[tauri::command]
async fn unitsync_minimap<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
    mip: Option<i32>,
    archive_path: Option<String>,
    file_name: Option<String>,
) -> CliResult {
    if let Some(hit) = answered(
        "minimap",
        thumb_cache_dir(&app)
            .zip(thumb_key(
                &map_name,
                archive_path.as_deref(),
                file_name.as_deref(),
            ))
            .and_then(|(dir, key)| cached::minimap(&dir, &key, mip.unwrap_or(1)))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_minimap_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        mip.unwrap_or(1),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "minimap", None).await
}

/// `unitsync_heightmap` — render one map's height infomap as a downscaled
/// grey WebP, with the world heights its black and white stand for so the 3D
/// preview displaces by the right relief. The size is the shared vocabulary's
/// rather than the caller's, so the preview and the hub's `overlay:height` asset
/// are the same bytes (issue #1730).
#[tauri::command]
async fn unitsync_heightmap<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
    archive_path: Option<String>,
    file_name: Option<String>,
) -> CliResult {
    if let Some(hit) = answered(
        "heightmap",
        thumb_cache_dir(&app)
            .zip(thumb_key(
                &map_name,
                archive_path.as_deref(),
                file_name.as_deref(),
            ))
            .and_then(|(dir, key)| cached::heightmap(&dir, &key))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_heightmap_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "heightmap", None).await
}

/// `unitsync_height_field` — write one map's raw 16 bit heights to the thumb
/// cache and report the file, for the terrain check to read them at the depth
/// the engine holds them (issue #1490).
#[tauri::command]
async fn unitsync_height_field<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_height_field_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "height-field", None).await
}

/// `unitsync_map_features`: every feature a map places, with its rotation
/// (issues #5837 and #5849).
///
/// Answers `{ features: PlacedFeature[], errors }`: the `.smf` file's features
/// in the order it lists them, then the feature placer's `objectlist`, each
/// feature saying which in `source`. A feature the placer lists has `y` 0, and
/// the viewer stands it on the ground as it does the `.smf`'s. A placer list that
/// cannot be read is an entry in `errors` beside the `.smf` features. `map` is
/// the name unitsync lists the map under, such as "Tumult 1.2". Disk-cached on
/// the map's identity, because reading it means decoding the map's archive and a
/// map can place thousands of trees.
#[tauri::command]
async fn unitsync_map_features<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_map_features_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "map features", None).await
}

/// `unitsync_metal_field`: write one map's raw 8 bit metal density grid to the
/// thumb cache and report the file, with the extractor radius the map declares.
/// The radius is absent when the map declares none, and the caller then applies
/// the engine's default.
#[tauri::command]
async fn unitsync_metal_field<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_metal_field_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "metal-field", None).await
}

/// `unitsync_metalmap` — render one map's metal infomap as a downscaled green-on-
/// transparent RGBA PNG data URL, for overlaying mex spots on a minimap.
/// `max_side` caps the PNG's longest side (defaults to 1024).
#[tauri::command]
async fn unitsync_metalmap<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
    max_side: Option<i32>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_metalmap_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        max_side.unwrap_or(1024),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "metalmap", None).await
}

/// `unitsync_thumbnails` — render a small minimap for every map in one session,
/// for the Maps grid. `mip` defaults to 3 (128px).
///
/// `maps` lists every map of the last scan with what its cache key is made from.
/// When each one has a saved thumbnail the plugin answers for those maps itself,
/// and when any one does not a worker answers for the whole library, as it does
/// when no list is given (issue #3736). A map in the library but not in the list
/// is not in the plugin's answer, which is fine for a caller that draws the maps
/// its scan lists.
///
/// The worker prints each thumbnail as it finishes it, and `on_progress` takes
/// them as they arrive so a list can show a map's picture before the last one is
/// drawn (issue #6293). The answer still holds all of them. The worker is read as
/// a stream, because its output is those lines and then the answer, which the
/// one-shot reader would fail to parse as one JSON value.
#[tauri::command]
async fn unitsync_thumbnails<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    mip: Option<i32>,
    op_id: Option<String>,
    maps: Option<Vec<cached::MapRef>>,
    on_progress: tauri::ipc::Channel<serde_json::Value>,
) -> CliResult {
    if let Some(hit) = answered(
        "thumbnails",
        thumb_cache_dir(&app)
            .zip(maps.as_deref())
            .and_then(|(dir, maps)| cached::thumbnails(&dir, mip.unwrap_or(3), maps))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_thumbnails_args(
        &libpath.to_string_lossy(),
        &data_dir,
        mip.unwrap_or(3),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let cancel = op_id.as_deref().map(register_cancel);
    let result = tauri::async_runtime::spawn_blocking(move || {
        run_served_streaming(
            bin,
            args,
            envs,
            SCAN_TIMEOUT,
            "thumbnails".to_string(),
            cancel,
            (pool::Kind::Library, HELD_TOO_LONG),
            move |value| {
                let _ = on_progress.send(value);
            },
        )
    })
    .await;
    if let Some(id) = op_id.as_deref() {
        unregister_cancel(id);
    }
    match result {
        Ok(Ok(stdout)) => match serde_json::from_str::<serde_json::Value>(&stdout) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not parse unitsync output: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("thumbnails task failed: {e}")),
    }
}

/// `unitsync_game_info` — load one game's archives to read its sides (with start
/// units) and unit count. `game_archive` is the game's primary archive name.
/// `unitsync_map_meta`: read every map's mapinfo metadata in one session, for the
/// map detail page and the singleplayer map card. Disk-cached per map, so after
/// the first run only new or replaced archives cost anything.
#[tauri::command]
async fn unitsync_map_meta<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    op_id: Option<String>,
    maps: Option<Vec<cached::MapRef>>,
) -> CliResult {
    if let Some(hit) = answered(
        "map metadata",
        info_cache_dir(&app)
            .zip(maps.as_deref())
            .and_then(|(dir, maps)| cached::map_metas(&dir, maps))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_map_meta_args(&libpath.to_string_lossy(), &data_dir, cache_dir.as_deref());
    let envs = loader_envs(&engine_dir, &data_dir);
    let cancel = op_id.as_deref().map(register_cancel);
    let res = run_library_worker(bin, args, envs, SCAN_TIMEOUT, "map metadata", cancel).await;
    if let Some(id) = op_id.as_deref() {
        unregister_cancel(id);
    }
    res
}

#[tauri::command]
async fn unitsync_game_info<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    if let Some(hit) = answered(
        "game info",
        info_cache_dir(&app)
            .zip(archive_path.as_deref())
            .and_then(|(dir, path)| cached::game_info(&dir, Path::new(path), &folders)),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_game_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "game info", None).await
}

/// `unitsync_unit_buildpics` — resolve build icons for a game's start units in one
/// session. `game_archive` is the game's primary archive; `units` are the units'
/// internal names (e.g. `armcom`). Disk-cached under the app cache dir, keyed on
/// cheap file identity. Returns `{ buildpics: { name: dataUrl }, errors }`.
///
/// `assets` additionally encodes each one as the hub's `buildpic` asset and puts
/// the file where the uploader can read it, reporting it as `asset` on the unit.
/// Off by default: only the blueprint backfill wants it (issue #1636), and the
/// pages that draw icons would be paying for a WebP encode nobody sends.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn unitsync_unit_buildpics<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    units: Vec<String>,
    assets: Option<bool>,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    // An asset run wants files only a worker writes, so it never reads the cache.
    if assets != Some(true) {
        if let Some(hit) = answered(
            "unit buildpics",
            buildpic_cache_dir(&app)
                .zip(archive_path.as_deref())
                .and_then(|(dir, path)| {
                    cached::unit_buildpics(&dir, Path::new(path), &folders, &units)
                })
                .and_then(|out| serde_json::to_value(out).ok()),
        ) {
            return hit;
        }
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = buildpic_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let asset_dir = match assets {
        Some(true) => match hub_asset_dir(&app) {
            Some(dir) => Some(dir.to_string_lossy().into_owned()),
            None => return CliResult::err(
                "no cache directory on this platform, so there is nowhere to write the build pics"
                    .to_string(),
            ),
        },
        _ => None,
    };
    let args = build_unit_buildpics_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &units,
        cache_dir.as_deref(),
        asset_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "unit buildpics", None).await
}

/// `unitsync_faction_logos` — resolve each side's `Sidepics/<side>` faction emblem
/// for a game in one session. `sides` are the side names (from `unitsync_game_info`).
/// Disk-cached under the app cache dir, keyed on cheap file identity. Returns
/// `{ logos: [{ side, dataUri, maxDim }], errors }`.
///
/// `assets` additionally encodes each emblem as the hub's `logo` asset and puts the
/// file where the uploader can read it, reporting it as `asset` on the entry
/// (issue #4387). Such a run reads and writes no cache, since the file is what it
/// is asked for, and the entries carry no PNG.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn unitsync_faction_logos<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    sides: Vec<String>,
    assets: Option<bool>,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    if assets != Some(true) {
        if let Some(hit) = answered(
            "faction logos",
            faction_logo_cache_dir(&app)
                .zip(archive_path.as_deref())
                .and_then(|(dir, path)| {
                    cached::faction_logos(&dir, Path::new(path), &folders, &sides)
                })
                .and_then(|out| serde_json::to_value(out).ok()),
        ) {
            return hit;
        }
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = faction_logo_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let asset_dir = match assets {
        Some(true) => match hub_asset_dir(&app) {
            Some(dir) => Some(dir.to_string_lossy().into_owned()),
            None => {
                return CliResult::err(
                    "no cache directory on this platform, so there is nowhere to write the faction logos"
                        .to_string(),
                )
            }
        },
        _ => None,
    };
    let args = build_faction_logos_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &sides,
        cache_dir.as_deref(),
        asset_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "faction logos", None).await
}

/// `unitsync_unit_dataset` — load one game's archives to read its reusable unit
/// graph (every unit plus the internal names it can build, `buildoptions`). Feeds
/// the per-faction build-tree viewer and unit include/exclude filters. Fetched on
/// demand (mounts the game), disk-cached in the info-blob cache dir.
///
/// With `match_setup`, the read is of the unit list the engine built for one
/// match, which is what a replay's unit ids count into (issue #3847). It is
/// cached on the archive and the setup together, and the game's own dataset
/// keeps its key and its blob.
#[tauri::command]
async fn unitsync_unit_dataset<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
    match_setup: Option<MatchSetup>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    if let Some(hit) = answered(
        "unit dataset",
        info_cache_dir(&app).zip(archive_path.as_deref()).and_then(
            |(dir, path)| match &match_setup {
                Some(setup) => cached::match_unit_list(&dir, Path::new(path), &folders, setup),
                None => cached::unit_dataset(&dir, Path::new(path), &folders),
            },
        ),
    ) {
        return with_unit_classes(hit);
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    // The setup goes over in a file: a start script's mod options can run past
    // what a command line holds.
    let setup_file = match &match_setup {
        Some(setup) => match write_temp_list("match-setup", &setup.canonical()) {
            Ok(path) => Some(path),
            Err(e) => return CliResult::err(e),
        },
        None => None,
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_unit_dataset_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        cache_dir.as_deref(),
        setup_file.as_deref().and_then(Path::to_str),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let result = run_worker(bin, args, envs, SCAN_TIMEOUT, "unit dataset", None).await;
    if let Some(path) = setup_file {
        let _ = std::fs::remove_file(path);
    }
    with_unit_classes(result)
}

/// Give every unit of a unit dataset read its `class`, by the one rule in
/// `coilbox-unit-class` (issue #5623). It is added here rather than by the
/// worker so a read cached before the class existed gets one too.
fn with_unit_classes(mut result: CliResult) -> CliResult {
    let units = result
        .data
        .as_mut()
        .and_then(|data| data.get_mut("units"))
        .and_then(serde_json::Value::as_array_mut);
    for unit in units.into_iter().flatten() {
        let class = classify(&UnitTraits::from_dataset_entry(unit));
        if let Some(fields) = unit.as_object_mut() {
            fields.insert("class".into(), serde_json::json!(class));
        }
    }
    result
}

/// `unitsync_unit_defs`: load one game's archives and read every key it
/// declares for every unit, out of the game's own def pipeline (issue #1269).
/// The read the unit editor works against, where `unitsync_unit_dataset` above
/// is the curated read a tech tree wants. Disk-cached on the game's sync
/// checksum, so a game update invalidates it.
#[tauri::command]
async fn unitsync_unit_defs<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_unit_defs_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "unit defs", None).await
}

/// `unitsync_feature_defs`: every feature type the engine would load for a game,
/// and for the game on a map when `map` is given (issue #5836).
///
/// Answers `{ features: FeatureType[], errors, checksum? }`, in name order, as the
/// engine builds the list: the game's `features/` folder, the map archive's
/// `features/` folder and each unit's corpse and heap. `map` is the name unitsync
/// lists the map under, such as "Tumult 1.2". Disk-cached on the game's sync
/// checksum and the map's identity, so a game update invalidates it.
#[tauri::command]
async fn unitsync_feature_defs<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    map: Option<String>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_feature_defs_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        map.as_deref(),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "feature defs", None).await
}

/// `unitsync_unit_icons`: the icon type each of a game's units draws on the map,
/// and each icon type's picture and size.
///
/// Answers `{ unitTypes: { unit: type }, types: { type: { file?, size,
/// skipped? } }, errors }`. A unit that names no icon type, or one the game does
/// not define, has the type `default`. A type's `file` is a PNG in the build icon
/// cache, which the webview loads over `coilbox://unitsyncbuildpic/` like a build
/// picture, as the game ships it with no team colour. A type whose picture is
/// missing or unreadable has no `file` and says why in `skipped`, and the call
/// still answers for the rest.
///
/// Answered from the cache, with no worker, once a game has been read and its
/// pictures are all still on disk. `archive_path` is the game's file, which is
/// what the cache is keyed on.
///
/// `assets` `Some(true)` also encodes each picture as the hub's `icon` asset
/// (issue #5636), carried on the type as `asset`. Such a call always runs the
/// worker, since the cache holds no assets.
#[tauri::command]
async fn unitsync_unit_icons<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
    assets: Option<bool>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    let cache_dir = buildpic_cache_dir(&app);
    let asset_dir = match assets {
        Some(true) => match hub_asset_dir(&app) {
            Some(dir) => Some(dir.to_string_lossy().into_owned()),
            None => {
                return CliResult::err(
                    "no cache directory on this platform, so there is nowhere to write the icon pictures"
                        .to_string(),
                )
            }
        },
        _ => None,
    };
    if let Some(hit) = asset_dir
        .is_none()
        .then(|| {
            answered(
                "unit icons",
                cache_dir
                    .as_deref()
                    .zip(archive_path.as_deref())
                    .and_then(|(dir, path)| cached::unit_icons(dir, Path::new(path), &folders))
                    .and_then(|out| serde_json::to_value(out).ok()),
            )
        })
        .flatten()
    {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_arg = cache_dir.map(|p| p.to_string_lossy().into_owned());
    let args = build_unit_icons_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        cache_arg.as_deref(),
        asset_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "unit icons", None).await
}

/// `unitsync_custom_params`: load one game's archives and index which of its own
/// Lua files name each custom parameter (issue #2661).
///
/// The engine ignores custom parameters completely, so `unitsync_unit_defs`
/// above can say a unit carries `techlevel` and nothing about what it does. This
/// is the other half: a text search over the game's Lua for the file that reads
/// it. Disk-cached on the game's sync checksum, so a game update invalidates it.
#[tauri::command]
async fn unitsync_custom_params<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_custom_params_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "custom parameters", None).await
}

/// `unitsync_map_info` — load one map's archive set to read its options + any
/// attributed diagnostics. Fetched on demand (mounts the map), not during scan.
/// `unitsync_unit_model`: read one unit's model (`.s3o` or `.3do`) out of a
/// game's archive, flattened into pieces the viewer can draw. `object` is the
/// unitdef's `objectname` verbatim. The model's textures are copied into the
/// model-texture cache dir, which the `unitmodel` asset-protocol root serves, so
/// a 64 MiB compressed atlas never travels through the IPC as base64.
#[tauri::command]
async fn unitsync_unit_model<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    object: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = model_texture_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_unit_model_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &object,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MODEL_TIMEOUT, "unit model", None).await
}

/// `unitsync_unit_script`: find and read one unit's animation script inside a
/// game's archive.
///
/// `unit` is the unit definition's own key. The script it names is resolved the
/// way the unit script framework resolves it, which is not a plain path lookup:
/// see `unitscriptfile` in the worker.
///
/// A Lua script comes back as text the builder can adopt. A `.cob` comes back
/// as bytes, because it is compiled bytecode rather than something an export
/// could write.
#[tauri::command]
async fn unitsync_unit_script(
    engine_path: String,
    data_dir: String,
    game_archive: String,
    unit: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_unit_script_args(&libpath.to_string_lossy(), &data_dir, &game_archive, &unit);
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "unit script", None).await
}

/// `unitsync_unit_models` reads a batch of units' models in one archive mount
/// (issue #1684).
///
/// `unitsync_unit_model` above mounts the game's archive set to read one model,
/// so a blueprint of twenty buildings drew itself in twenty mounts, a second or
/// more each on a game like Beyond All Reason. This is the same read for a list.
///
/// The models come back as file names rather than as models. Each is written into
/// the model-texture cache dir the `unitmodel` asset-protocol root serves, beside
/// the textures it names, so a whole blueprint's geometry never crosses the IPC
/// bridge at once.
#[tauri::command]
async fn unitsync_unit_models<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    objects: Vec<String>,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    if let Some(hit) = answered(
        "unit models",
        model_texture_dir(&app)
            .zip(archive_path.as_deref())
            .and_then(|(dir, path)| cached::unit_models(&dir, Path::new(path), &folders, &objects))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let Some(cache_dir) = model_texture_dir(&app) else {
        return CliResult::err(
            "no cache directory on this platform, so there is nowhere to write the models"
                .to_string(),
        );
    };
    let list = match serde_json::to_string(&objects) {
        Ok(s) => s,
        Err(e) => return CliResult::err(format!("could not send the unit list: {e}")),
    };
    let units_file = match write_temp_list("render-keys", &list) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };

    let args = build_unit_models_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &units_file.to_string_lossy(),
        &cache_dir.to_string_lossy(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let out = run_worker(bin, args, envs, MODEL_TIMEOUT, "unit models", None).await;
    let _ = std::fs::remove_file(&units_file);
    out
}

/// `unitsync_unit_render` encodes a top down render the webview drew as the
/// hub's `render:<angle>` asset (issue #1631).
///
/// `pixels` is base64 RGBA, top row first, straight alpha: `width * height * 4`
/// bytes once decoded. It goes to the worker in a temp file rather than as an
/// argument, because a 256 square render is a quarter of a megabyte and no
/// platform takes that on a command line.
///
/// The webview draws it and the worker encodes it, which is the split the corpus
/// needs. Drawing needs a GL context and the model readers, which are here.
/// Encoding needs to be the one libwebp the rest of the corpus went through, and
/// letting the canvas write its own WebP would put a second one on the same
/// corpus. So the pixels take the long way round.
///
/// `model_digest`, `source_member` and `source_archive` are what the render was
/// drawn from, and a caller that already has them from `unitsync_unit_render_keys`
/// should pass them (issue #1720). Given, the worker does not mount the game's
/// archive set at all, which on a blueprint of twenty buildings is twenty mounts
/// saved. Left out, the worker mounts and works them out for itself, which is
/// what a caller with no key needs.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn unitsync_unit_render<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    object: String,
    angle: String,
    footprint_x: u32,
    footprint_z: u32,
    renderer_version: u32,
    pixels: String,
    width: u32,
    height: u32,
    model_digest: Option<String>,
    source_member: Option<String>,
    source_archive: Option<String>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let Some(asset_dir) = hub_asset_dir(&app) else {
        return CliResult::err(
            "no cache directory on this platform, so there is nowhere to write the render"
                .to_string(),
        );
    };
    // All three or none, checked before the quarter of a megabyte of pixels is
    // written anywhere. Two of them is a caller that meant to hand the key down
    // and got it wrong, and mounting anyway would hide that behind a slow render
    // nobody would look twice at.
    let source = match (
        model_digest.as_deref(),
        source_member.as_deref(),
        source_archive.as_deref(),
    ) {
        (None, None, None) => None,
        (Some(model_digest), Some(source_member), Some(source_archive)) => Some(RenderSource {
            model_digest: model_digest.to_string(),
            source_member: source_member.to_string(),
            source_archive: source_archive.to_string(),
        }),
        _ => {
            return CliResult::err(
                "a render's model digest, source member and source archive travel together or \
                 not at all"
                    .to_string(),
            )
        }
    };
    let rgba = match base64::engine::general_purpose::STANDARD.decode(&pixels) {
        Ok(bytes) => bytes,
        Err(e) => return CliResult::err(format!("render pixels are not base64: {e}")),
    };
    let pixel_file = match write_temp_pixels(&rgba) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };

    let args = build_unit_render_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &object,
        &angle,
        footprint_x,
        footprint_z,
        renderer_version,
        &pixel_file.to_string_lossy(),
        width,
        height,
        &asset_dir.to_string_lossy(),
        source,
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let out = run_worker(bin, args, envs, SCAN_TIMEOUT, "unit render", None).await;
    let _ = std::fs::remove_file(&pixel_file);
    out
}

/// One unit of a render-key batch, as the frontend sends it. Passed through to
/// the worker verbatim, so the field names are the worker's.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct UnitRenderKeyRequest {
    unit: String,
    object: String,
    footprint_x: u32,
    footprint_z: u32,
}

/// `unitsync_unit_render_keys` works out what a batch of units' renders will be
/// called, without drawing any of them (issues #1672 and #1666).
///
/// This is what lets the have check come first for renders. A render's
/// `source_hash` is over the model and its textures, so it can be read out of the
/// archive on its own, and until this existed the only route to one was to draw
/// the picture and encode it, which is the cost the check exists to avoid.
///
/// One call is one archive mount however many units it names, which is the other
/// half of the same change: a blueprint naming twenty buildings used to be twenty
/// mounts, a second or more each on a game like Beyond All Reason.
///
/// `angles` left off means every angle the vocabulary lists, which is the
/// ordinary call: they all come out of that one mount (issue #1951).
#[tauri::command]
async fn unitsync_unit_render_keys<R: Runtime>(
    _app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: String,
    angles: Option<Vec<String>>,
    renderer_version: u32,
    units: Vec<UnitRenderKeyRequest>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let list = match serde_json::to_string(&units) {
        Ok(s) => s,
        Err(e) => return CliResult::err(format!("could not send the unit list: {e}")),
    };
    let units_file = match write_temp_list("render-keys", &list) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };

    let args = build_unit_render_keys_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &game_archive,
        &units_file.to_string_lossy(),
        &angles.unwrap_or_default(),
        renderer_version,
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let out = run_worker(bin, args, envs, SCAN_TIMEOUT, "unit render keys", None).await;
    let _ = std::fs::remove_file(&units_file);
    out
}

/// `unitsync_remember_render` writes down which unit a drawn render is of, so it
/// can be found again on this machine (issue #1724).
///
/// The encoded file is named after the sha256 of its own bytes, which is the name
/// the hub's object path wants and is unusable to anybody who has not already got
/// the bytes. This records the other name: the game, the unit and the angle a
/// reader actually holds.
///
/// The arguments are the fields `unitsync_unit_render` handed back, so the caller
/// passes them through rather than assembling anything. Called whether or not the
/// picture is then uploaded: see `./renderindex.rs`.
///
/// `path` is the absolute path the encode answered with, and only its file name is
/// kept: the folder is this plugin's own, and a record naming somewhere else would
/// be a record the asset protocol cannot serve.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn unitsync_remember_render<R: Runtime>(
    app: AppHandle<R>,
    game: String,
    unit: String,
    variant: String,
    path: String,
    mime: String,
    encode_profile: String,
    source_hash: String,
    model_digest: String,
    source_archive: String,
    renderer_version: u32,
    footprint_x: u32,
    footprint_z: u32,
    width: u32,
    height: u32,
) -> CliResult {
    let Some(dir) = hub_asset_dir(&app) else {
        return CliResult::err(
            "no cache directory on this platform, so there is nowhere to keep the render"
                .to_string(),
        );
    };
    let Some(file) = Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
    else {
        return CliResult::err(format!("{path} does not name a file"));
    };
    if !dir.join(&file).is_file() {
        return CliResult::err(format!(
            "{file} is not in the render folder, so there is nothing to point at"
        ));
    }
    let record = renderindex::RenderRecord {
        game,
        unit: unit.to_lowercase(),
        variant,
        file,
        mime,
        encode_profile,
        source_hash,
        model_digest,
        source_archive,
        renderer_version,
        footprint_x: Some(footprint_x),
        footprint_z: Some(footprint_z),
        width,
        height,
    };
    if !renderindex::remember(&dir, &record) {
        return CliResult::err("could not write the render's index record".to_string());
    }
    CliResult::ok(serde_json::json!({ "remembered": true }))
}

/// `unitsync_local_renders` finds the renders this machine has already drawn for a
/// batch of units (issue #1724).
///
/// One call for a whole layout, and it reads a few hundred bytes per unit off
/// disk. Nothing is mounted, nothing is drawn, and a unit with no render is simply
/// absent from the answer.
///
/// `renderer_version` is the caller's `RENDER_VERSION` and a record that does not
/// match it is not answered with, so a bump misses everything ever drawn.
/// `source_archive` is the game's archive when the caller knows it, and a record
/// of a different one is then refused too. A caller that does not know gets the
/// version check alone: see `./renderindex.rs` for what that costs.
#[tauri::command]
async fn unitsync_local_renders<R: Runtime>(
    app: AppHandle<R>,
    game: String,
    variant: String,
    renderer_version: u32,
    source_archive: Option<String>,
    units: Vec<String>,
) -> CliResult {
    let Some(dir) = hub_asset_dir(&app) else {
        return CliResult::ok(serde_json::json!({ "renders": serde_json::Map::new() }));
    };
    let found = renderindex::look_up(
        &dir,
        &game,
        &variant,
        renderer_version,
        source_archive.as_deref(),
        &units,
    );
    match serde_json::to_value(found) {
        Ok(renders) => CliResult::ok(serde_json::json!({ "renders": renders })),
        Err(e) => CliResult::err(format!("could not read back the local renders: {e}")),
    }
}

/// `unitsync_map_catalog` reads the installed map library into the entries the
/// hub takes (issue #1737).
///
/// Two passes and the caller chooses which. `keys_only` gives each map\'s name,
/// the sha256 of its archive and the catalog version, which is a have check\'s
/// whole question, and `maps` then names the ones the hub said it wanted so the
/// expensive half is paid for those alone. A map\'s facts cost a read of its
/// whole height grid, and a library is almost entirely maps the hub already
/// holds.
///
/// One call is one `Init` however many maps it covers, and the archive hashes are
/// cached on file identity, so a second sweep over an unchanged library reads no
/// archives at all.
///
/// `on_progress` takes a sample per map as the walk reads it, the same way
/// `unitsync_convert_3do`'s does, so a library that takes tens of seconds to hash
/// is not a window that sits at zero the whole time (issue #3147).
#[tauri::command]
async fn unitsync_map_catalog<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    maps: Option<Vec<String>>,
    keys_only: bool,
    on_progress: tauri::ipc::Channel<serde_json::Value>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let maps_file = match maps {
        None => None,
        Some(names) => {
            let list = match serde_json::to_string(&names) {
                Ok(s) => s,
                Err(e) => return CliResult::err(format!("could not send the map list: {e}")),
            };
            match write_temp_list("map-catalog", &list) {
                Ok(p) => Some(p),
                Err(e) => return CliResult::err(e),
            }
        }
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = sidecar::build_map_catalog_args(
        &libpath.to_string_lossy(),
        &data_dir,
        maps_file.as_ref().map(|p| p.to_string_lossy()).as_deref(),
        keys_only,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let result = tauri::async_runtime::spawn_blocking(move || {
        run_worker_streaming(
            bin,
            args,
            envs,
            SCAN_TIMEOUT,
            "map catalog".to_string(),
            None,
            move |value| {
                let _ = on_progress.send(value);
            },
        )
    })
    .await;
    if let Some(path) = maps_file {
        let _ = std::fs::remove_file(&path);
    }
    match result {
        Ok(Ok(stdout)) => match serde_json::from_str::<serde_json::Value>(&stdout) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not parse unitsync output: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map catalog task failed: {e}")),
    }
}

/// `unitsync_upload_facts` reads the facts the hub asks for before it accepts one
/// map or one game as an upload (issue #5257): the archive's sha256, size and
/// file name, and the names, version and credits inside it.
///
/// Give it a unitsync map name in `map`, the file name of a map archive in
/// `map_archive`, or a game's primary archive file name in `game`, and exactly
/// one of them. `map_archive` is for a file whose map name is not known, such as
/// one just downloaded that may not be the map it was said to be. It answers `{ facts, problem, errors }`.
/// `facts` is the body of `POST /api/v1/uploads`, already checked against the
/// hub's rules. `problem` is a sentence for the player when the archive cannot
/// be uploaded, such as a game with no shortname or one that is not a single
/// `.sd7` or `.sdz` file.
///
/// The hash is the one the map catalog caches, keyed on the file's path, size and
/// modified time, so asking twice about an unchanged archive reads no bytes. A
/// first read of a large archive does read all of it, so this runs on the
/// library worker and not the page worker.
#[tauri::command]
async fn unitsync_upload_facts<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map: Option<String>,
    map_archive: Option<String>,
    game: Option<String>,
) -> CliResult {
    if [&map, &map_archive, &game]
        .iter()
        .filter(|chosen| chosen.is_some())
        .count()
        != 1
    {
        return CliResult::err(
            "Give one of a map, a map archive or a game to read upload facts for.".to_string(),
        );
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = sidecar::build_upload_facts_args(
        &libpath.to_string_lossy(),
        &data_dir,
        map.as_deref(),
        map_archive.as_deref(),
        game.as_deref(),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_library_worker(bin, args, envs, SCAN_TIMEOUT, "upload facts", None).await
}

/// `unitsync_map_minimaps` names what every installed map's minimap would be
/// called, and with `assets` encodes the pictures themselves (issue #2379).
///
/// Two passes and the caller chooses which, the same shape `unitsync_map_catalog`
/// takes and for the same reason. Without `assets` the walk reads each map's
/// texture and hashes it, which is a have check's whole question, and `maps` then
/// names the ones the hub said it wanted so the WebP encode is paid for those
/// alone. A library is almost entirely maps the hub already holds.
///
/// One call is one `Init` however many maps it covers, and what the survey read
/// is cached on file identity beside the map's own thumbnail, so a second sweep
/// over an unchanged library reads no textures at all.
#[tauri::command]
async fn unitsync_map_minimaps<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    maps: Option<Vec<String>>,
    assets: Option<bool>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let maps_file = match maps {
        None => None,
        Some(names) => {
            let list = match serde_json::to_string(&names) {
                Ok(s) => s,
                Err(e) => return CliResult::err(format!("could not send the map list: {e}")),
            };
            match write_temp_list("map-minimaps", &list) {
                Ok(p) => Some(p),
                Err(e) => return CliResult::err(e),
            }
        }
    };
    let asset_dir = match assets {
        Some(true) => match hub_asset_dir(&app) {
            Some(dir) => Some(dir.to_string_lossy().into_owned()),
            None => return CliResult::err(
                "no cache directory on this platform, so there is nowhere to write the minimaps"
                    .to_string(),
            ),
        },
        _ => None,
    };
    let cache_dir = thumb_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = sidecar::build_map_minimaps_args(
        &libpath.to_string_lossy(),
        &data_dir,
        maps_file.as_ref().map(|p| p.to_string_lossy()).as_deref(),
        cache_dir.as_deref(),
        asset_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let out = run_library_worker(bin, args, envs, SCAN_TIMEOUT, "map minimaps", None).await;
    if let Some(path) = maps_file {
        let _ = std::fs::remove_file(&path);
    }
    out
}

#[tauri::command]
async fn unitsync_map_info<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
    archive_path: Option<String>,
    file_name: Option<String>,
) -> CliResult {
    if let Some(hit) = answered(
        "map info",
        info_cache_dir(&app).and_then(|dir| {
            cached::map_info(
                &dir,
                &map_name,
                archive_path.as_deref().map(Path::new),
                file_name.as_deref(),
            )
        }),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_map_info_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "map info", None).await
}

/// `unitsync_map_texture`: one of a map's `resources` textures, such as
/// `detailTex`, found the way the engine finds it and decoded to a PNG `data:`
/// URL for the 3D preview (issue #5862). With no map, the engine's own default
/// for that key. Returns `{ dataUrl?, path?, errors }`; `dataUrl` is absent when
/// nothing was found or the file would not decode.
#[tauri::command]
async fn unitsync_map_texture(
    engine_path: String,
    data_dir: String,
    map_name: Option<String>,
    resource: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_map_texture_args(
        &libpath.to_string_lossy(),
        &data_dir,
        map_name.as_deref(),
        &resource,
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "map texture", None).await
}

/// `unitsync_map_skybox` — read one map's `atmosphere.skyBox` DDS cube map as raw
/// bytes (a `data:` URL the frontend's `DDSLoader` parses), for the 3D preview's
/// sky. Returns `{ dataUrl?, errors }`; `dataUrl` is absent for the common case of
/// a map with no skybox.
#[tauri::command]
async fn unitsync_map_skybox<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    map_name: String,
    archive_path: Option<String>,
    file_name: Option<String>,
) -> CliResult {
    if let Some(hit) = answered(
        "map skybox",
        info_cache_dir(&app)
            .and_then(|dir| {
                cached::map_skybox(
                    &dir,
                    &map_name,
                    archive_path.as_deref().map(Path::new),
                    file_name.as_deref(),
                )
            })
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_map_skybox_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &map_name,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "map skybox", None).await
}

/// `unitsync_skirmish_ais` — list the skirmish AIs available to play against:
/// native engine AIs, plus the selected game's bundled Lua AIs when
/// `game_archive` is given. Returns `{ ais: [{ shortName, version?, name?,
/// description?, kind }], errors }`.
#[tauri::command]
async fn unitsync_skirmish_ais<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    game_archive: Option<String>,
    archive_path: Option<String>,
    dependency_folders: Option<Vec<String>>,
) -> CliResult {
    let folders = dependency_folders.unwrap_or_default();
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    // A game named without its archive's path has no key to look under, and
    // reading the list against the wrong archive is what the worker refuses to
    // remember too.
    let game_named = game_archive.as_deref().is_some_and(|g| !g.is_empty());
    let game_path = archive_path.as_deref().map(Path::new);
    if !game_named || game_path.is_some() {
        if let Some(hit) = answered(
            "skirmish ais",
            info_cache_dir(&app).and_then(|dir| {
                cached::skirmish_ais(&dir, &libpath, game_path.filter(|_| game_named), &folders)
            }),
        ) {
            return hit;
        }
    }
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_skirmish_ai_args(
        &libpath.to_string_lossy(),
        &data_dir,
        game_archive.as_deref(),
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "skirmish ais", None).await
}

/// `unitsync_engine_config` — read a curated set of engine settings from the
/// user's `springsettings.cfg` via `GetSpringConfig*`. A light unitsync session
/// (no archive scan); `data_dir` selects which data root's config is read.
#[tauri::command]
async fn unitsync_engine_config(engine_path: String, data_dir: String) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_config_args(&libpath.to_string_lossy(), &data_dir);
    let envs = loader_envs(&engine_dir, &data_dir);
    let via = Via::OneShot;
    run_via(via, bin, args, envs, SCAN_TIMEOUT, "engine config", None).await
}

/// `unitsync_engine_config_set` — write one curated engine setting back to the
/// user's `springsettings.cfg` via `SetSpringConfig*`. `data_dir` selects which
/// data root's config is written (same resolution as the read command); `key`
/// must be a curated catalog key.
#[tauri::command]
async fn unitsync_engine_config_set(
    engine_path: String,
    data_dir: String,
    key: String,
    value: String,
) -> CliResult {
    // A portable engine keeps its `springsettings.cfg` beside itself.
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&engine_path)) {
        return CliResult::err(e);
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_config_set_args(&libpath.to_string_lossy(), &data_dir, &key, &value);
    let envs = loader_envs(&engine_dir, &data_dir);
    let via = Via::OneShot;
    run_via(
        via,
        bin,
        args,
        envs,
        SCAN_TIMEOUT,
        "engine config write",
        None,
    )
    .await
}

/// `unitsync_archive_tree` — list the member tree of one archive (and resolve its
/// on-disk path). `archive` is the archive name as unitsync knows it.
///
/// `archive_path` is the archive's own path where the scan placed it (a game), and
/// `file_name` the map file where `archive` is a map's name. Either lets the
/// plugin answer from a saved listing without starting a worker (issue #3736).
#[tauri::command]
async fn unitsync_archive_tree<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    archive: String,
    archive_path: Option<String>,
    file_name: Option<String>,
) -> CliResult {
    if let Some(hit) = answered(
        "archive tree",
        info_cache_dir(&app)
            .and_then(|dir| {
                cached::archive_tree(
                    &dir,
                    &archive,
                    archive_path.as_deref().map(Path::new),
                    file_name.as_deref(),
                )
            })
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = info_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_archive_tree_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        cache_dir.as_deref(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "archive tree", None).await
}

/// `unitsync_archive_file` — read one member of an archive for preview. `file` is
/// the member's slash-separated path within `archive`. `raw` returns the
/// member's own bytes as an `application/octet-stream` data URL instead, for a
/// hand-made map's models and files over the preview caps (issue #3603).
#[tauri::command]
async fn unitsync_archive_file(
    engine_path: String,
    data_dir: String,
    archive: String,
    file: String,
    raw: Option<bool>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_archive_file_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        &file,
        raw.unwrap_or(false),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "archive file", None).await
}

/// What a worker's `--member` read sends back.
#[derive(serde::Deserialize)]
struct MembersRead {
    files: Vec<MemberRead>,
    errors: Vec<String>,
}

#[derive(serde::Deserialize)]
struct MemberRead {
    path: String,
    text: Option<String>,
    error: Option<String>,
}

/// One widget file inside an archive and what its `GetInfo()` declares.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveWidget {
    path: String,
    /// `None` for a file that runs and defines no `GetInfo`, and when `error`
    /// is set.
    info: Option<coilbox_springlua::WidgetInfo>,
    /// Why the file could not be read or run.
    error: Option<String>,
}

#[derive(serde::Serialize)]
struct ArchiveWidgets {
    files: Vec<ArchiveWidget>,
    errors: Vec<String>,
}

/// Read each file's `GetInfo()` in the springlua sandbox, as the widget page
/// does for a player's own files. `root` is what the sandbox's `VFS` reads
/// from disk, which an archive's widget does not need to declare itself.
fn archive_widget_infos(root: &Path, read: MembersRead) -> ArchiveWidgets {
    let files = read
        .files
        .into_iter()
        .map(|m| {
            let got = match (m.text, m.error) {
                (Some(src), None) => coilbox_springlua::SpringLua::new(root)
                    .map_err(|e| e.to_string())
                    .and_then(|lua| lua.widget_info(&src, &m.path)),
                (_, Some(e)) => Err(e),
                (None, None) => Err("the worker sent no text".to_string()),
            };
            let (info, error) = match got {
                Ok(info) => (info, None),
                Err(e) => (None, Some(e)),
            };
            ArchiveWidget {
                path: m.path,
                info,
                error,
            }
        })
        .collect();
    ArchiveWidgets {
        files,
        errors: read.errors,
    }
}

/// `unitsync_archive_widgets` — what each of `files` in `archive` declares in
/// its `GetInfo()`, for a game's own widgets (issue #4857). The worker reads
/// them all in one run, and only the declarations come back, not the source.
#[tauri::command]
async fn unitsync_archive_widgets(
    engine_path: String,
    data_dir: String,
    archive: String,
    files: Vec<String>,
) -> CliResult {
    if files.is_empty() {
        return CliResult::ok(serde_json::json!({ "files": [], "errors": [] }));
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_archive_members_args(&libpath.to_string_lossy(), &data_dir, &archive, &files);
    let envs = loader_envs(&engine_dir, &data_dir);
    let root = PathBuf::from(&data_dir);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let out = run_served_blocking(
            bin,
            args,
            envs,
            SCAN_TIMEOUT,
            "archive widgets".to_string(),
            None,
            (pool::Kind::Page, HELD_TOO_LONG),
        )?;
        let read: MembersRead = serde_json::from_str(&out)
            .map_err(|e| format!("could not parse unitsync output: {e}"))?;
        Ok::<_, String>(archive_widget_infos(&root, read))
    })
    .await;
    match result {
        Ok(Ok(widgets)) => CliResult::ok(serde_json::json!(widgets)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("archive widgets task failed: {e}")),
    }
}

/// `unitsync_game_headers` — batch-resolve loading-screen art for every game in
/// one session, for the Games grid. Disk-cached under the app cache dir, keyed on
/// cheap file identity (not sync-checksum), so it needs no per-game checksum.
#[tauri::command]
async fn unitsync_game_headers<R: Runtime>(
    app: AppHandle<R>,
    engine_path: String,
    data_dir: String,
    games: Option<Vec<cached::GameRef>>,
) -> CliResult {
    if let Some(hit) = answered(
        "game headers",
        header_cache_dir(&app)
            .zip(games.as_deref())
            .and_then(|(dir, games)| cached::game_headers(&dir, games))
            .and_then(|out| serde_json::to_value(out).ok()),
    ) {
        return hit;
    }
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let cache_dir = header_cache_dir(&app).map(|p| p.to_string_lossy().into_owned());
    let args = build_game_headers_args(&libpath.to_string_lossy(), &data_dir, cache_dir.as_deref());
    let envs = loader_envs(&engine_dir, &data_dir);
    run_library_worker(bin, args, envs, SCAN_TIMEOUT, "game headers", None).await
}

/// `unitsync_lua_exec` — run a Lua snippet through the engine's Lua parser with
/// `archive` (and its dependencies) mounted in the VFS. `source` is the script;
/// it is handed to the worker via a temp file. Returns `{ result?, error?,
/// errors }`.
#[tauri::command]
async fn unitsync_lua_exec(
    engine_path: String,
    data_dir: String,
    archive: String,
    source: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let script = match write_temp_script(&source) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let args = build_lua_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        &script.to_string_lossy(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let via = Via::OneShot;
    let result = run_via(via, bin, args, envs, MINIMAP_TIMEOUT, "lua exec", None).await;
    let _ = std::fs::remove_file(&script);
    result
}

/// Load `archive`'s definitions once per run in `input`, each run with its
/// own files on top, and read numbers back (issue #3059). `input` is the
/// JSON the worker's `--defs-probe` mode reads, and the answer is the JSON it
/// prints.
///
/// Blocking, and not a command of its own: the workshop's
/// `workshop_settle_typed_values` calls it once per load while it works out
/// what to write, from a blocking task.
pub fn defs_probe_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    input: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let path = write_temp_list("defs-probe", input)?;
    let args = build_defs_probe_args(
        &libpath.to_string_lossy(),
        data_dir,
        archive,
        &path.to_string_lossy(),
    );
    let envs = loader_envs(&engine_dir, data_dir);
    // One-shot, like the Lua console: see [`Via::OneShot`].
    let out = run_worker_blocking(bin, args, envs, LUA_TIMEOUT, "defs probe".into(), None);
    let _ = std::fs::remove_file(&path);
    out
}

/// The modinfo `shortname` of the installed game named `game`, which is the
/// name the engine builds for it: the game's `name`, a space and its `version`
/// (issue #3943).
///
/// Blocking, and not a command of its own: the replay analysis calls it from a
/// blocking task, to give the game it generates the short name of the game it
/// depends on. It reads the scan the games list is built from, so the answer
/// is the one every other screen shows.
pub fn game_short_name_blocking(
    engine_path: &str,
    data_dir: &str,
    game: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_args(&libpath.to_string_lossy(), data_dir);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_worker_blocking(
        bin,
        args,
        envs,
        SCAN_TIMEOUT,
        "game short name".into(),
        None,
    )?;
    short_name_in_scan(&out, game)
}

/// What the scan says an installed game declares in its own modinfo. Each is
/// `None` when the game declares none.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DeclaredGame {
    /// The modinfo `shortname`.
    pub short_name: Option<String>,
    /// The modinfo `name` as written, which is what `Game.gameName` reads. The
    /// scan lists the game under this name and its version.
    pub name: Option<String>,
    /// The modinfo `version`, which is what `Game.gameVersion` reads.
    pub version: Option<String>,
}

/// What the installed game named `game` declares in its modinfo. The compat
/// mutator copies it into its own modinfo (issues #4620 and #4633).
pub fn game_declared_blocking(
    engine_path: &str,
    data_dir: &str,
    game: &str,
) -> Result<DeclaredGame, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_args(&libpath.to_string_lossy(), data_dir);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_page_blocking(bin, args, envs, SCAN_TIMEOUT, "game short name")?;
    declared_game_in_scan(&out, game)
}

/// The scan of `data_dir`, as the JSON the worker prints and `unitsync_scan`
/// answers with. Blocking, and not a command of its own: the compat plugin's
/// tests read it to check the mutator they wrote is listed (issue #4556).
pub fn scan_blocking(engine_path: &str, data_dir: &str) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_args(&libpath.to_string_lossy(), data_dir);
    let envs = loader_envs(&engine_dir, data_dir);
    run_worker_blocking(bin, args, envs, SCAN_TIMEOUT, "scan".into(), None)
}

/// The Lua compat scan of the game in `archive`, as the JSON the worker prints
/// and `unitsync_lua_compat_scan` answers with. Blocking, and not a command of
/// its own: the compat plugin reads the call-in handlers a game defines from
/// it, to pick the call-in adapters its mutator gets (issue #4622).
pub fn lua_compat_scan_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_lua_compat_args(&libpath.to_string_lossy(), data_dir, archive);
    let envs = loader_envs(&engine_dir, data_dir);
    run_page_blocking(bin, args, envs, SCAN_TIMEOUT, "lua compat scan")
}

/// The palette a 3do conversion of `archive` would read now, as the worker's
/// `--compat-palette` answer. Blocking, and not a command of its own: the
/// compat plugin compares it with the palette a mutator was built with
/// (issue #4642).
pub fn compat_palette_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_compat_palette_args(&libpath.to_string_lossy(), data_dir, archive);
    let envs = loader_envs(&engine_dir, data_dir);
    run_worker_blocking(bin, args, envs, SCAN_TIMEOUT, "compat palette".into(), None)
}

/// Convert every `.3do` in `archive` into `out_dir`, as `unitsync_convert_3do`
/// does, and answer with the worker's result line. Blocking, with no cancel:
/// the compat plugin calls it from a blocking task to put a game's models into
/// its mutator (issue #4557), as the compat writer `writer` its manifest names
/// converts them. Each progress line the worker prints goes to `on_progress`
/// as it arrives. The running worker answers it, so a build's reads and its
/// conversion share one `Init` (issue #4895).
pub fn convert_3do_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    out_dir: &str,
    writer: u32,
    on_progress: impl FnMut(serde_json::Value) + Send + 'static,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_convert_3do_args(
        &libpath.to_string_lossy(),
        data_dir,
        archive,
        out_dir,
        Some(writer),
    );
    let envs = loader_envs(&engine_dir, data_dir);
    run_served_streaming(
        bin,
        args,
        envs,
        CONVERT_TIMEOUT,
        "3do conversion".into(),
        None,
        (pool::Kind::Page, HELD_TOO_LONG),
        on_progress,
    )
}

/// A file inside the archive `archive` as its own bytes, or `None` when the
/// archive holds no such file. Blocking. Unlike [`archive_text_blocking`] it
/// changes no byte, which the compat plugin needs to copy a game's Lua entry
/// file into a mutator as the game shipped it (issue #4641).
pub fn archive_bytes_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    file: &str,
) -> Result<Option<Vec<u8>>, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_archive_file_args(&libpath.to_string_lossy(), data_dir, archive, file, true);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_page_blocking(bin, args, envs, MINIMAP_TIMEOUT, "archive bytes")?;
    bytes_in_archive_output(&out, archive, file)
}

/// The bytes in the worker's answer to a raw read of one archive file.
fn bytes_in_archive_output(
    out: &str,
    archive: &str,
    file: &str,
) -> Result<Option<Vec<u8>>, String> {
    let out: serde_json::Value = serde_json::from_str(out)
        .map_err(|e| format!("the archive read did not come back as JSON: {e}"))?;
    if let Some(url) = out["dataUrl"].as_str() {
        let (_, b64) = url
            .split_once(";base64,")
            .ok_or_else(|| format!("{file} in {archive} came back without its bytes"))?;
        return base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map(Some)
            .map_err(|e| format!("{file} in {archive} came back as bad base64: {e}"));
    }
    let errors: Vec<&str> = out["errors"]
        .as_array()
        .map(|errors| errors.iter().filter_map(|e| e.as_str()).collect())
        .unwrap_or_default();
    if errors
        .iter()
        .any(|e| e.starts_with("could not open archive"))
    {
        return Err(format!("could not open the archive {archive}"));
    }
    if out["truncated"].as_bool() == Some(true) {
        return Err(format!("{file} in {archive} is too large to read"));
    }
    // A file the archive holds always comes back with its bytes, empty ones
    // included. A missing one comes back with none and, as for a text read,
    // without the member's own error.
    Ok(None)
}

/// Every unit's definition in `archive`, as `unitsync_unit_defs` answers, with
/// no cache. Blocking, and not a command of its own: the compat plugin's tests
/// read it to check what a built mutator points each unit's model at.
pub fn unit_defs_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_unit_defs_args(&libpath.to_string_lossy(), data_dir, archive, None);
    let envs = loader_envs(&engine_dir, data_dir);
    run_page_blocking(bin, args, envs, SCAN_TIMEOUT, "unit defs")
}

/// The worker's `unitsync_unit_icons` answer for `archive`, written to and read
/// from `cache_dir`, with each picture encoded as the hub's `icon` asset into
/// `asset_dir` when one is given. Blocking, and not a command of its own: the
/// test that runs it against a real game reads the answer without an app.
pub fn unit_icons_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    cache_dir: &Path,
    asset_dir: Option<&Path>,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let asset_arg = asset_dir.map(|dir| dir.to_string_lossy().into_owned());
    let args = build_unit_icons_args(
        &libpath.to_string_lossy(),
        data_dir,
        archive,
        Some(&cache_dir.to_string_lossy()),
        asset_arg.as_deref(),
    );
    let envs = loader_envs(&engine_dir, data_dir);
    run_page_blocking(bin, args, envs, SCAN_TIMEOUT, "unit icons")
}

/// The game environment a def script expects under unitsync, for a script
/// [`lua_exec_blocking`] runs that loads the game's defs.
pub use coilbox_unitsync_worker::defsenv::DEFS_ENV_SHIM;

/// The version of the read of a unit list for one match, so a list kept from
/// an older read can be told from one the current read made (issue #4930).
pub use coilbox_unitsync_worker::cachekey::MATCH_LIST_VERSION;

/// [`unitsync_lua_exec`], blocking, for a script that loads the game's defs:
/// the worker's `{ result?, error?, errors }` answer for `source` run with
/// `archive` mounted. It has the time a read of the defs has, as
/// [`unit_defs_blocking`] does. The compat build runs its def fixes over the
/// game's defs this way (issue #4686).
pub fn lua_exec_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    source: &str,
) -> Result<String, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let script = write_temp_script(source)?;
    let args = build_lua_args(
        &libpath.to_string_lossy(),
        data_dir,
        archive,
        &script.to_string_lossy(),
    );
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_page_blocking(bin, args, envs, SCAN_TIMEOUT, "lua exec");
    let _ = std::fs::remove_file(&script);
    out
}

/// What the scan says about an installed game, for matching an adapter to it
/// (issue #3799).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InstalledGame {
    /// The modinfo `shortname`.
    pub short_name: String,
    /// The modinfo `version`, when the game declares one.
    pub version: Option<String>,
    /// The game's own archive, as unitsync names it, which is what a read of a
    /// file inside the game is asked for by.
    pub archive: String,
}

/// The installed game named `game`, as [`game_short_name_blocking`] finds it, with
/// its version and archive too. Blocking, and one scan.
pub fn installed_game_blocking(
    engine_path: &str,
    data_dir: &str,
    game: &str,
) -> Result<InstalledGame, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_args(&libpath.to_string_lossy(), data_dir);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_worker_blocking(bin, args, envs, SCAN_TIMEOUT, "installed game".into(), None)?;
    installed_game_in_scan(&out, game)
}

/// The entry for the game named `game` in the scan's output.
fn installed_game_in_scan(scan: &str, game: &str) -> Result<InstalledGame, String> {
    let scan: serde_json::Value =
        serde_json::from_str(scan).map_err(|e| format!("the scan did not read as JSON: {e}"))?;
    let entry = scan["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["name"].as_str() == Some(game)))
        .ok_or_else(|| format!("no installed game is named {game:?}"))?;
    let text = |value: &serde_json::Value| {
        value
            .as_str()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    };
    Ok(InstalledGame {
        short_name: text(&entry["info"]["shortname"])
            .ok_or_else(|| format!("the game {game:?} declares no short name in its modinfo"))?,
        version: text(&entry["info"]["version"]),
        archive: text(&entry["primaryArchive"]["name"])
            .ok_or_else(|| format!("the scan names no archive for the game {game:?}"))?,
    })
}

/// A text file inside the archive `archive`, or `None` when the archive holds
/// no such file. Blocking.
///
/// It reads through the worker's archive preview, which gives text files up to
/// its preview cap, so a file past that is an error and not a truncated read.
pub fn archive_text_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
    file: &str,
) -> Result<Option<String>, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_archive_file_args(&libpath.to_string_lossy(), data_dir, archive, file, false);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_page_blocking(bin, args, envs, MINIMAP_TIMEOUT, "archive text")?;
    text_in_archive_output(&out, archive, file)
}

/// The sync checksum unitsync gives the game whose primary archive is
/// `archive`, as the hex text the worker prints, or `None` when unitsync gives
/// none. It covers the archive and its dependencies, which is what players
/// joining a battle compare. Blocking, and it hashes them all.
pub fn game_checksum_blocking(
    engine_path: &str,
    data_dir: &str,
    archive: &str,
) -> Result<Option<String>, String> {
    let (bin, libpath, engine_dir) = prepare(engine_path)?;
    let args = build_game_args(&libpath.to_string_lossy(), data_dir, archive, None);
    let envs = loader_envs(&engine_dir, data_dir);
    let out = run_worker_blocking(bin, args, envs, SCAN_TIMEOUT, "game checksum".into(), None)?;
    checksum_in_game_output(&out, archive)
}

/// The checksum in the worker's answer to a read of one game.
fn checksum_in_game_output(out: &str, archive: &str) -> Result<Option<String>, String> {
    let out: serde_json::Value = serde_json::from_str(out)
        .map_err(|e| format!("the game read did not come back as JSON: {e}"))?;
    if let Some(checksum) = out["checksum"].as_str() {
        return Ok(Some(checksum.to_string()));
    }
    let errors: Vec<&str> = out["errors"]
        .as_array()
        .map(|errors| errors.iter().filter_map(|e| e.as_str()).collect())
        .unwrap_or_default();
    if errors
        .iter()
        .any(|e| e.starts_with("could not open archive"))
    {
        return Err(format!("could not open the archive {archive}"));
    }
    Ok(None)
}

/// The text in the worker's answer to a read of one archive file.
fn text_in_archive_output(out: &str, archive: &str, file: &str) -> Result<Option<String>, String> {
    let out: serde_json::Value = serde_json::from_str(out)
        .map_err(|e| format!("the archive read did not come back as JSON: {e}"))?;
    if let Some(text) = out["text"].as_str() {
        return Ok(Some(text.to_string()));
    }
    let errors: Vec<&str> = out["errors"]
        .as_array()
        .map(|errors| errors.iter().filter_map(|e| e.as_str()).collect())
        .unwrap_or_default();
    if errors
        .iter()
        .any(|e| e.starts_with("could not open archive"))
    {
        return Err(format!("could not open the archive {archive}"));
    }
    if out["truncated"].as_bool() == Some(true) {
        return Err(format!("{file} in {archive} is too large to read"));
    }
    // A file the archive does not hold comes back as an empty binary file with
    // no error, because the worker's preview replaces the member's own error
    // with unitsync's. A text file is never answered as binary.
    let missing = out["size"].as_u64() == Some(0) && out["kind"].as_str() == Some("binary");
    if missing
        || errors
            .iter()
            .any(|e| e.starts_with("could not read member"))
    {
        return Ok(None);
    }
    Err(format!(
        "{file} in {archive} did not read as text: {}",
        errors.join("; ")
    ))
}

/// A non-blank info item of a scan entry, trimmed.
fn declared_item(entry: &serde_json::Value, key: &str) -> Option<String> {
    entry["info"][key]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

/// The scan's entry for the game named `game`.
fn declared_game_in_scan(scan: &str, game: &str) -> Result<DeclaredGame, String> {
    let scan: serde_json::Value =
        serde_json::from_str(scan).map_err(|e| format!("the scan did not read as JSON: {e}"))?;
    let entry = scan["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["name"].as_str() == Some(game)))
        .ok_or_else(|| format!("no installed game is named {game:?}"))?;
    Ok(DeclaredGame {
        short_name: declared_item(entry, "shortname"),
        name: declared_item(entry, "name_pure"),
        version: declared_item(entry, "version"),
    })
}

/// The `shortname` in the scan's entry for the game named `game`, or `None`
/// when the game declares none.
fn declared_short_name_in_scan(scan: &str, game: &str) -> Result<Option<String>, String> {
    Ok(declared_game_in_scan(scan, game)?.short_name)
}

/// The `shortname` in the scan's entry for the game named `game`.
fn short_name_in_scan(scan: &str, game: &str) -> Result<String, String> {
    declared_short_name_in_scan(scan, game)?
        .ok_or_else(|| format!("the game {game:?} declares no short name in its modinfo"))
}

/// `unitsync_lua_repl_exec` — REPL replay: run `chunks` (the session's
/// previously-successful inputs plus the new one) sequentially in one fresh Lua
/// state, with `archive` mounted. The chunks are handed to the worker as a JSON
/// array via a temp file. Returns `{ result?, error?, divergedAt?, prints?,
/// errors }`.
#[tauri::command]
async fn unitsync_lua_repl_exec(
    engine_path: String,
    data_dir: String,
    archive: String,
    chunks: Vec<String>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let json = match serde_json::to_string(&chunks) {
        Ok(s) => s,
        Err(e) => return CliResult::err(format!("could not serialize chunks: {e}")),
    };
    let script = match write_temp_script(&json) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let args = build_lua_repl_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        &script.to_string_lossy(),
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let via = Via::OneShot;
    let result = run_via(via, bin, args, envs, LUA_TIMEOUT, "lua repl", None).await;
    let _ = std::fs::remove_file(&script);
    result
}

/// `unitsync_archive_extract` — write one member's full bytes to `dest` (the
/// download action). `file` is the member's slash-separated path within `archive`;
/// `dest` is an absolute path the user picked via a save dialog.
#[tauri::command]
async fn unitsync_archive_extract(
    engine_path: String,
    data_dir: String,
    archive: String,
    file: String,
    dest: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_archive_extract_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        &file,
        &dest,
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, MINIMAP_TIMEOUT, "archive extract", None).await
}

/// A whole game's worth of models. Balanced Annihilation is 720 and takes three
/// seconds on this machine, Metal Factions is 1532 and takes seven, but a game
/// nobody has looked at could ship far more. Generous, and cancellation is the
/// real stop.
const CONVERT_TIMEOUT: Duration = Duration::from_secs(1800);

/// `unitsync_convert_3do`: turn every `.3do` in a game into an `.s3o`, one
/// shared texture per model folder, into a folder the caller picked (issue
/// #2573).
///
/// Progress goes down `on_progress` as the run works rather than arriving with
/// the answer, and `op_id` is the handle `unitsync_cancel` stops it by. A
/// cancelled run leaves whatever it had already written, which is said out loud
/// in the UI rather than tidied away behind the user's back: the files are the
/// point of the run, and half a conversion is still worth having.
#[tauri::command]
async fn unitsync_convert_3do(
    engine_path: String,
    data_dir: String,
    archive: String,
    out_dir: String,
    op_id: Option<String>,
    on_progress: tauri::ipc::Channel<serde_json::Value>,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_convert_3do_args(
        &libpath.to_string_lossy(),
        &data_dir,
        &archive,
        &out_dir,
        None,
    );
    let envs = loader_envs(&engine_dir, &data_dir);
    let cancel = op_id.as_deref().map(register_cancel);

    let result = tauri::async_runtime::spawn_blocking(move || {
        run_worker_streaming(
            bin,
            args,
            envs,
            CONVERT_TIMEOUT,
            "3do conversion".to_string(),
            cancel,
            move |value| {
                let _ = on_progress.send(value);
            },
        )
    })
    .await;
    if let Some(id) = op_id.as_deref() {
        unregister_cancel(id);
    }

    match result {
        Ok(Ok(stdout)) => match serde_json::from_str::<serde_json::Value>(&stdout) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not parse unitsync output: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("3do conversion task failed: {e}")),
    }
}

/// `unitsync_lua_compat_scan`: list each use of a Lua API the engine removed or
/// changed in a game's Lua and the Lua of the archives it depends on, per file
/// and line (issue #4553). `archive_name` is the game's primary archive.
#[tauri::command]
async fn unitsync_lua_compat_scan(
    engine_path: String,
    data_dir: String,
    archive_name: String,
) -> CliResult {
    let (bin, libpath, engine_dir) = match prepare(&engine_path) {
        Ok(v) => v,
        Err(e) => return CliResult::err(e),
    };
    let args = build_lua_compat_args(&libpath.to_string_lossy(), &data_dir, &archive_name);
    let envs = loader_envs(&engine_dir, &data_dir);
    run_worker(bin, args, envs, SCAN_TIMEOUT, "lua compat scan", None).await
}

/// `unitsync_cancel` — signal the scan/thumbnail worker registered under `op_id`
/// to stop. No-op if the id is unknown (already finished).
#[tauri::command]
async fn unitsync_cancel(op_id: String) -> CliResult {
    if let Some(flag) = cancel_registry().lock().unwrap().get(&op_id) {
        flag.store(true, Ordering::Relaxed);
    }
    CliResult::ok(serde_json::json!({ "cancelled": true }))
}

/// Build the plugin. Registered as `"coilbox-unitsync"` (crate name minus the
/// `tauri-plugin-` prefix); the frontend invokes `plugin:coilbox-unitsync|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-unitsync")
        // The model-texture cache only ever grows (issue #1919): nothing deleted
        // an entry a bumped `CACHE_VERSION` or an uninstalled game orphaned.
        // Swept here, at the one moment nothing can be mid-render, against each
        // key's own archive on disk rather than unitsync: see `modelcache`.
        .setup(|app, _api| {
            // Whatever deletes or replaces an engine folder asks for its files
            // to be let go of first, and the workers here are what hold them.
            coilbox_proc::on_engine_release(pool::shut_down_under);
            if let Some(dir) = model_texture_dir(app) {
                modelcache::sweep(&dir);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            unitsync_scan,
            unitsync_last_scan_write,
            unitsync_last_scan_read,
            unitsync_minimap,
            unitsync_heightmap,
            unitsync_height_field,
            unitsync_map_features,
            unitsync_metal_field,
            unitsync_metalmap,
            unitsync_thumbnails,
            unitsync_map_meta,
            unitsync_game_info,
            unitsync_unit_buildpics,
            unitsync_faction_logos,
            unitsync_unit_dataset,
            unitsync_unit_defs,
            unitsync_feature_defs,
            unitsync_unit_icons,
            unitsync_custom_params,
            unitsync_unit_model,
            unitsync_unit_models,
            unitsync_unit_script,
            unitsync_unit_render,
            unitsync_unit_render_keys,
            unitsync_remember_render,
            unitsync_local_renders,
            unitsync_map_catalog,
            unitsync_upload_facts,
            unitsync_map_minimaps,
            unitsync_map_info,
            unitsync_map_skybox,
            unitsync_map_texture,
            unitsync_skirmish_ais,
            unitsync_engine_config,
            unitsync_engine_config_set,
            unitsync_archive_tree,
            unitsync_archive_file,
            unitsync_archive_widgets,
            unitsync_game_headers,
            unitsync_lua_exec,
            unitsync_lua_repl_exec,
            unitsync_archive_extract,
            unitsync_convert_3do,
            unitsync_lua_compat_scan,
            unitsync_cancel
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_unit_dataset_read_gives_every_unit_its_class() {
        let read = CliResult::ok(serde_json::json!({
            "units": [
                { "name": "lab", "buildOptions": ["tank"], "stats": { "builder": true } },
                { "name": "tank", "mobile": true, "stats": { "weapons": [{}] } },
                { "name": "rock" },
            ],
            "errors": [],
        }));
        let classes: Vec<_> = with_unit_classes(read).data.unwrap()["units"]
            .as_array()
            .unwrap()
            .iter()
            .map(|unit| unit["class"].clone())
            .collect();
        assert_eq!(classes, ["factory", "offence", "unclassified"]);
    }

    #[test]
    fn a_failed_unit_dataset_read_is_left_as_it_is() {
        let failed = with_unit_classes(CliResult::err("no engine"));
        assert!(!failed.success);
        assert!(failed.data.is_none());
    }

    #[test]
    fn reads_each_archive_widget_info_and_keeps_errors_apart() {
        let read = MembersRead {
            files: vec![
                MemberRead {
                    path: "LuaUI/Widgets/a.lua".into(),
                    text: Some(
                        r#"function widget:GetInfo() return { name = "A", enabled = true } end"#
                            .into(),
                    ),
                    error: None,
                },
                MemberRead {
                    path: "LuaUI/Widgets/helper.lua".into(),
                    text: Some("local M = {} return M".into()),
                    error: None,
                },
                MemberRead {
                    path: "LuaUI/Widgets/big.lua".into(),
                    text: None,
                    error: Some("too large".into()),
                },
            ],
            errors: vec!["warning".into()],
        };
        let out = archive_widget_infos(&std::env::temp_dir(), read);
        let a = &out.files[0];
        assert_eq!(a.info.as_ref().and_then(|i| i.name.as_deref()), Some("A"));
        assert_eq!(a.info.as_ref().and_then(|i| i.enabled), Some(true));
        assert!(out.files[1].info.is_none() && out.files[1].error.is_none());
        assert_eq!(out.files[2].error.as_deref(), Some("too large"));
        assert_eq!(out.errors, vec!["warning"]);
    }

    #[test]
    fn a_conversion_answers_with_its_last_line_that_is_not_progress() {
        let out = "{\"progress\":{\"phase\":\"scan\"}}\n{\"modelsFound\":2}\n\n{\"progress\":{\"phase\":\"model\"}}\n";
        let mut seen = 0;
        assert_eq!(
            split_progress(out.as_bytes(), |_| seen += 1),
            "{\"modelsFound\":2}"
        );
        assert_eq!(seen, 2);
        assert_eq!(split_progress("{\"progress\":{}}\n".as_bytes(), |_| {}), "");
    }

    #[test]
    fn progress_reaches_the_total_in_the_order_the_worker_printed_it() {
        let mut out = String::from(
            "{\"progress\":{\"phase\":\"scan\",\"done\":0,\"total\":3,\"folder\":\"\",\"member\":\"\"}}\n",
        );
        for done in 1..=3 {
            out.push_str(&format!(
                "{{\"progress\":{{\"phase\":\"model\",\"done\":{done},\"total\":3,\"folder\":\"units\",\"member\":\"m{done}.3do\"}}}}\n"
            ));
        }
        out.push_str("{\"modelsFound\":3,\"modelsWritten\":3}\n");
        let mut seen = Vec::new();
        let result = split_progress(out.as_bytes(), |p| {
            seen.push((p["done"].as_u64().unwrap(), p["total"].as_u64().unwrap()));
        });
        assert_eq!(seen, [(0, 3), (1, 3), (2, 3), (3, 3)]);
        assert_eq!(result, "{\"modelsFound\":3,\"modelsWritten\":3}");
    }

    /// The real process path: a stand-in worker that prints progress lines and a
    /// result, read through `run_worker_streaming` as the compat build reads the
    /// 3do conversion.
    #[cfg(unix)]
    #[test]
    fn a_worker_process_streams_progress_to_the_callback() {
        let (tx, rx) = std::sync::mpsc::channel();
        let script = "printf '%s\\n' '{\"progress\":{\"done\":1,\"total\":2}}' '{\"progress\":{\"done\":2,\"total\":2}}' '{\"modelsFound\":2}'";
        let result = run_worker_streaming(
            PathBuf::from("sh"),
            vec!["-c".into(), script.into()],
            Vec::new(),
            Duration::from_secs(30),
            "test".into(),
            None,
            move |p| {
                let _ = tx.send(p["done"].as_u64().unwrap());
            },
        );
        assert_eq!(result.unwrap().trim(), "{\"modelsFound\":2}");
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [1, 2]);
    }

    /// A stand-in for the thumbnails worker: one progress line per map, then the
    /// answer holding all of them.
    #[cfg(unix)]
    const THUMBNAILS_SCRIPT: &str = "printf '%s\\n' \
        '{\"progress\":{\"name\":\"Tumult\",\"file\":\"a.png\"}}' \
        '{\"progress\":{\"name\":\"Persepolis\",\"file\":\"b.png\"}}' \
        '{\"thumbnails\":[{\"name\":\"Tumult\",\"file\":\"a.png\"},{\"name\":\"Persepolis\",\"file\":\"b.png\"}],\"errors\":[]}'";

    /// What `unitsync_thumbnails` runs: with no running worker to ask, the read
    /// falls back to a worker of its own, and that has to split the progress lines
    /// from the answer (issue #6293).
    #[cfg(unix)]
    #[test]
    fn a_thumbnails_read_gives_each_map_to_the_callback_and_then_the_answer() {
        let (tx, rx) = std::sync::mpsc::channel();
        let result = run_served_streaming(
            PathBuf::from("sh"),
            vec!["-c".into(), THUMBNAILS_SCRIPT.into()],
            Vec::new(),
            Duration::from_secs(30),
            "test".into(),
            None,
            (pool::Kind::Library, HELD_TOO_LONG),
            move |p| {
                let _ = tx.send(p["name"].as_str().unwrap().to_string());
            },
        )
        .unwrap();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), ["Tumult", "Persepolis"]);
        let answer: serde_json::Value = serde_json::from_str(&result).expect("one JSON value");
        assert_eq!(answer["thumbnails"].as_array().map(Vec::len), Some(2));
    }

    /// The reason `unitsync_thumbnails` cannot go through the blocking runners any
    /// more: they parse the whole of stdout as the answer.
    #[cfg(unix)]
    #[test]
    fn the_blocking_runner_cannot_read_a_worker_that_prints_progress() {
        let out = run_worker_blocking(
            PathBuf::from("sh"),
            vec!["-c".into(), THUMBNAILS_SCRIPT.into()],
            Vec::new(),
            Duration::from_secs(30),
            "test".into(),
            None,
        )
        .unwrap();
        assert!(serde_json::from_str::<serde_json::Value>(&out).is_err());
    }

    const SCAN: &str = r#"{"maps":[],"games":[
        {"name":"Other Game 1","info":{"shortname":"OG"}},
        {"name":"Beyond All Reason test-1","info":{"shortname":" BYAR "}},
        {"name":"No Short 1","info":{"name":"No Short 1"}}
    ],"errors":[]}"#;

    const SCAN_WITH_ARCHIVES: &str = r#"{"maps":[],"games":[
        {"name":"Splinter 0.1.89","primaryArchive":{"name":"Splinter_0.1.89.sdz"},
         "info":{"shortname":" SF ","version":"0.1.89"}},
        {"name":"Dev","primaryArchive":{"name":"Dev.sdd"},"info":{"shortname":"SF","version":"  "}},
        {"name":"No Archive","info":{"shortname":"NA"}}
    ],"errors":[]}"#;

    #[test]
    fn an_installed_game_has_a_short_name_a_version_and_an_archive() {
        let game = installed_game_in_scan(SCAN_WITH_ARCHIVES, "Splinter 0.1.89").unwrap();
        assert_eq!(game.short_name, "SF");
        assert_eq!(game.version.as_deref(), Some("0.1.89"));
        assert_eq!(game.archive, "Splinter_0.1.89.sdz");
    }

    #[test]
    fn a_blank_version_is_no_version() {
        let game = installed_game_in_scan(SCAN_WITH_ARCHIVES, "Dev").unwrap();
        assert_eq!(game.version, None);
    }

    #[test]
    fn a_game_with_no_archive_or_not_installed_is_an_error() {
        let none = installed_game_in_scan(SCAN_WITH_ARCHIVES, "No Archive").unwrap_err();
        assert!(none.contains("no archive"), "{none}");
        let absent = installed_game_in_scan(SCAN_WITH_ARCHIVES, "Absent").unwrap_err();
        assert!(absent.contains("no installed game"), "{absent}");
    }

    #[test]
    fn a_text_file_in_an_archive_is_its_text() {
        let out = r#"{"kind":"text","text":"return {}","size":9,"truncated":false,"errors":[]}"#;
        assert_eq!(
            text_in_archive_output(out, "a.sdz", "f.lua"),
            Ok(Some("return {}".to_string()))
        );
    }

    #[test]
    fn a_file_the_archive_does_not_hold_is_none() {
        let out = r#"{"kind":"binary","size":0,"truncated":false,"errors":["could not read member f.lua"]}"#;
        assert_eq!(text_in_archive_output(out, "a.sdz", "f.lua"), Ok(None));
    }

    #[test]
    fn a_raw_read_is_the_files_own_bytes() {
        let out = r#"{"kind":"binary","dataUrl":"data:application/octet-stream;base64,LS0gY2Fm6Qo=","size":8,"truncated":false,"errors":[]}"#;
        assert_eq!(
            bytes_in_archive_output(out, "a.sdz", "f.lua"),
            Ok(Some(b"-- caf\xe9\n".to_vec()))
        );
        let empty = r#"{"kind":"binary","dataUrl":"data:application/octet-stream;base64,","size":0,"truncated":false,"errors":[]}"#;
        assert_eq!(
            bytes_in_archive_output(empty, "a.sdz", "f.lua"),
            Ok(Some(Vec::new()))
        );
    }

    #[test]
    fn a_raw_read_of_a_missing_file_is_none_and_a_closed_archive_an_error() {
        let missing = r#"{"kind":"binary","size":0,"truncated":false,"errors":[]}"#;
        assert_eq!(bytes_in_archive_output(missing, "a.sdz", "f.lua"), Ok(None));
        let closed = r#"{"kind":"binary","size":0,"truncated":false,"errors":["could not open archive a.sdz"]}"#;
        assert!(bytes_in_archive_output(closed, "a.sdz", "f.lua").is_err());
        let large = r#"{"kind":"binary","size":999999999,"truncated":true,"errors":[]}"#;
        assert!(bytes_in_archive_output(large, "a.sdz", "f.lua").is_err());
        assert!(bytes_in_archive_output("nope", "a.sdz", "f.lua").is_err());
    }

    /// What the worker gave for a missing file in SplinterFaction_0.1.89.sdz:
    /// it drops the member error and leaves an empty binary file.
    #[test]
    fn the_answer_a_real_worker_gives_for_a_missing_file_is_none() {
        let out = r#"{"kind":"binary","size":0,"truncated":false,"errors":[]}"#;
        assert_eq!(text_in_archive_output(out, "a.sdz", "f.lua"), Ok(None));
    }

    #[test]
    fn an_archive_that_will_not_open_or_a_file_too_large_is_an_error() {
        let closed = r#"{"kind":"binary","size":0,"truncated":false,"errors":["could not open archive a.sdz"]}"#;
        let err = text_in_archive_output(closed, "a.sdz", "f.lua").unwrap_err();
        assert!(err.contains("could not open the archive a.sdz"), "{err}");
        let large = r#"{"kind":"binary","size":900000,"truncated":true,"errors":[]}"#;
        let err = text_in_archive_output(large, "a.sdz", "f.lua").unwrap_err();
        assert!(err.contains("too large"), "{err}");
        assert!(text_in_archive_output("nope", "a.sdz", "f.lua").is_err());
    }

    #[test]
    fn a_game_read_gives_its_checksum_or_none_or_an_error() {
        let held = r#"{"sides":[],"checksum":"1a2b3c4d","errors":[]}"#;
        assert_eq!(
            checksum_in_game_output(held, "a.sdd"),
            Ok(Some("1a2b3c4d".to_string()))
        );
        let none = r#"{"sides":[],"errors":["no sync checksum for a.sdd"]}"#;
        assert_eq!(checksum_in_game_output(none, "a.sdd"), Ok(None));
        let closed = r#"{"sides":[],"errors":["could not open archive a.sdd"]}"#;
        assert!(checksum_in_game_output(closed, "a.sdd").is_err());
        assert!(checksum_in_game_output("nope", "a.sdd").is_err());
    }

    #[test]
    fn a_game_s_short_name_is_read_from_the_scan_entry_with_its_name() {
        assert_eq!(
            short_name_in_scan(SCAN, "Beyond All Reason test-1").as_deref(),
            Ok("BYAR")
        );
    }

    #[test]
    fn a_game_that_is_not_installed_or_declares_no_short_name_is_an_error() {
        let missing = short_name_in_scan(SCAN, "Absent 1").unwrap_err();
        assert!(missing.contains("no installed game"), "{missing}");
        let none = short_name_in_scan(SCAN, "No Short 1").unwrap_err();
        assert!(none.contains("no short name"), "{none}");
        assert!(short_name_in_scan("not json", "x").is_err());
    }

    #[test]
    fn a_game_that_declares_no_short_name_has_none_and_not_an_error() {
        assert_eq!(declared_short_name_in_scan(SCAN, "No Short 1"), Ok(None));
        assert_eq!(
            declared_short_name_in_scan(SCAN, "Beyond All Reason test-1"),
            Ok(Some("BYAR".to_string()))
        );
        assert!(declared_short_name_in_scan(SCAN, "Absent 1").is_err());
    }

    const SCAN_DECLARED: &str = r#"{"maps":[],"games":[
        {"name":"XTA 9.65","info":{"name":"XTA 9.65","name_pure":" XTA ","version":" 9.65 ","shortname":"XTA"}},
        {"name":"Bare","info":{"name":"Bare","name_pure":"Bare"}}
    ],"errors":[]}"#;

    #[test]
    fn a_game_declares_its_own_name_and_version_apart_from_the_listed_name() {
        assert_eq!(
            declared_game_in_scan(SCAN_DECLARED, "XTA 9.65"),
            Ok(DeclaredGame {
                short_name: Some("XTA".into()),
                name: Some("XTA".into()),
                version: Some("9.65".into()),
            })
        );
    }

    #[test]
    fn a_game_with_no_version_or_short_name_declares_none() {
        assert_eq!(
            declared_game_in_scan(SCAN_DECLARED, "Bare"),
            Ok(DeclaredGame {
                short_name: None,
                name: Some("Bare".into()),
                version: None,
            })
        );
        assert!(declared_game_in_scan(SCAN_DECLARED, "Absent").is_err());
    }

    #[test]
    fn timeout_message_names_op_and_seconds() {
        assert_eq!(
            fmt_timeout("scan", Duration::from_secs(300)),
            "unitsync scan timed out after 300s"
        );
    }

    #[test]
    fn cancel_flag_registers_and_signals() {
        let flag = register_cancel("op-1");
        assert!(!flag.load(Ordering::Relaxed));
        // A second lookup sees the same flag and can signal it.
        cancel_registry()
            .lock()
            .unwrap()
            .get("op-1")
            .unwrap()
            .store(true, Ordering::Relaxed);
        assert!(flag.load(Ordering::Relaxed));
        unregister_cancel("op-1");
        assert!(cancel_registry().lock().unwrap().get("op-1").is_none());
    }
}
