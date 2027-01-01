//! mapconv plugin (Rust half). Shells out to the bundled SpringMapConvNG
//! sidecars — `mapcompile` (build a `.smf`/`.smt` from source images) and
//! `mapdecompile` (extract source images from a `.smf`) — streaming the live log
//! over a Tauri [`Channel`]. Results are returned as a [`CliResult`] envelope,
//! matching every other picoframe plugin.

// Tests write what they read in folders of their own.
#![cfg_attr(test, allow(clippy::disallowed_methods))]

mod archive;
mod auto_ground;
mod bands;
mod brush_shapes;
mod custom_features;
mod decompile;
mod edit_copy;
mod feature_import;
mod features;
mod files;
mod ground_paint;
mod ground_pass;
mod ground_picture;
mod heightmap;
mod indoor_pieces;
mod inspect;
#[expect(
    clippy::disallowed_methods,
    reason = "it writes in a content folder, not a project"
)]
mod install;
mod landforms;
mod luapatch;
mod map_doc;
mod map_options;
mod mapinfo;
mod mapinfo_read;
mod mapinfo_settings;
mod mapinfo_write;
mod material_cells;
mod material_ground;
mod materials;
mod metal_image;
mod metal_layout;
mod minimap;
mod mip_holes;
mod mip_levels;
mod mirror;
mod old_ground;
mod overlays;
mod patch_files;
mod patch_ground;
mod patch_heights;
mod placer;
mod project;
mod project_files;
mod protected_ground;
mod resize;
mod room_ground;
mod room_walls;
mod room_weather;
mod rough;
mod sea_floor;
mod shine;
mod sidecar;
mod sky_cube;
mod smf;
mod splat;
mod start_boxes;
mod strokes;
mod ta_blend;
pub mod ta_catalogue;
mod ta_fit;
mod ta_glow;
#[expect(
    clippy::disallowed_methods,
    reason = "it writes in a folder it has just made"
)]
mod ta_import;
mod ta_keys;
#[expect(
    clippy::disallowed_methods,
    reason = "it writes in a folder it has just made"
)]
mod ta_marks;
mod ta_metal;
#[expect(
    clippy::disallowed_methods,
    reason = "it writes in a folder it has just made"
)]
mod ta_models;
mod ta_overlap;
mod ta_place;
mod ta_shore;
mod ta_sky;
#[expect(
    clippy::disallowed_methods,
    reason = "it writes in coilbox's own folder"
)]
mod ta_tiles;
mod ta_water;
#[cfg(test)]
mod test_dir;
mod tile_blend;
mod tile_cut;
mod tile_defs;
mod tile_edges;
mod tile_features;
mod tile_ground;
mod tile_look;
#[expect(
    clippy::disallowed_methods,
    reason = "coilbox's own folder. In a project it writes through own_folder and write_replacing"
)]
pub mod tile_set;
mod tile_turn;
mod tile_view;
mod vent_mark;
mod void_ground;
mod walls;

use base64::Engine as _;
use decompile::Take;
use ground_pass::{Layer, MapHeights};
use image::{GenericImageView, ImageReader};
use picoframe_core::CliResult;
use project_files::{FolderAside, Running};
use serde_json::json;
use sidecar::{
    build_compile_args, build_decompile_args, match_sources, resolve_sidecar, CompileOpts,
    DecompileOpts, LogLine,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    ipc::Channel,
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, State,
};

/// Cancel flags for runs done in this process, such as mirroring, by run id.
type CancelFlags = Arc<Mutex<HashMap<String, Arc<AtomicBool>>>>;

/// Whether the author has cancelled a run.
#[derive(Clone, Default)]
struct Cancel(Arc<AtomicBool>);

impl Cancel {
    /// Fails once the run is cancelled.
    fn check(&self) -> Result<(), String> {
        if self.0.load(Ordering::SeqCst) {
            Err("run was cancelled".to_string())
        } else {
            Ok(())
        }
    }
}

/// Running children keyed by frontend-supplied run id, so `mc_cancel` can kill a
/// run in flight. A run removes its own entry when it finishes reaping.
type SharedRegistry = Arc<Mutex<HashMap<String, Child>>>;

/// Human-readable "sidecar missing" message naming the dev env override.
fn missing(name: &str) -> String {
    format!(
        "{name} sidecar not found. Bundle it via tauri.conf.json `externalBin` or set MAPCONV_{}_SIDECAR.",
        name.to_uppercase()
    )
}

/// Resolve a bundled sidecar via the app's resource dir (or the dev env override).
fn sidecar_path<R: Runtime>(app: &AppHandle<R>, name: &str) -> Option<PathBuf> {
    let base = coilbox_portable::resource_dir(app);
    resolve_sidecar(base.as_deref(), name)
}

/// Standard base64 (no line breaks), for embedding the extracted minimap as a
/// `data:` URL the webview can render without an asset-protocol grant.
fn base64_encode(data: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        out.push(ALPHABET[(n >> 18 & 63) as usize] as char);
        out.push(ALPHABET[(n >> 12 & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            ALPHABET[(n >> 6 & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ALPHABET[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Read one pipe line-by-line, forwarding each line to the frontend channel.
/// Returns the last `Error: ...` line, which is the tool saying why it failed.
fn stream_pipe<Rd: std::io::Read>(rd: Rd, stream: &str, log: Channel<LogLine>) -> Option<String> {
    let mut error = None;
    each_line(rd, |line, replaces| {
        if line.starts_with("Error:") {
            error = Some(line.clone());
        }
        let _ = log.send(LogLine {
            stream: stream.into(),
            line,
            replaces,
        });
    });
    error
}

/// Calls `on_line` with each line as it arrives, and whether it is drawn over the
/// one before. mapcompile ends each step of its progress with a bare `\r`, which
/// takes a terminal back to the start of the same line.
fn each_line<Rd: std::io::Read>(rd: Rd, mut on_line: impl FnMut(String, bool)) {
    use std::io::Read;
    let mut text = Vec::new();
    let mut returned = false;
    let mut send = |text: &mut Vec<u8>, replaces| {
        on_line(
            String::from_utf8_lossy(text).trim_end().to_string(),
            replaces,
        );
        text.clear();
    };
    for byte in std::io::BufReader::new(rd).bytes() {
        match byte {
            Ok(b'\r') => {
                if !text.is_empty() {
                    send(&mut text, returned);
                    returned = true;
                }
            }
            Ok(b'\n') => {
                // After a `\r` with nothing drawn since, this only ends that line.
                if !text.is_empty() || !returned {
                    send(&mut text, returned);
                }
                returned = false;
            }
            Ok(byte) => text.push(byte),
            Err(_) => break,
        }
    }
    if !text.is_empty() {
        send(&mut text, returned);
    }
}

/// Synchronous run body (called on a blocking thread). Spawns a sidecar in
/// `cwd` (if given), streams stdout/stderr to `on_log`, then reaps it. Returns
/// the exit status and the last `Error:` line on stderr, or an error if the run
/// was cancelled mid-flight.
fn run_blocking(
    bin: PathBuf,
    args: Vec<String>,
    cwd: Option<PathBuf>,
    run_id: String,
    reg: SharedRegistry,
    on_log: Channel<LogLine>,
    cancel: &Cancel,
) -> Result<(std::process::ExitStatus, Option<String>), String> {
    let mut cmd = coilbox_proc::command(&bin);
    cmd.args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(d) = &cwd {
        cmd.current_dir(d);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to start {}: {e}", bin.display()))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    reg.lock().unwrap().insert(run_id.clone(), child);
    // One cancelled before the child was there for `mc_cancel` to find.
    if let Err(e) = cancel.check() {
        kill(&reg, &run_id);
        return Err(e);
    }

    let out_log = on_log.clone();
    let out_handle = stdout.map(|s| std::thread::spawn(move || stream_pipe(s, "out", out_log)));
    let err_handle = stderr.map(|s| std::thread::spawn(move || stream_pipe(s, "err", on_log)));
    if let Some(h) = out_handle {
        let _ = h.join();
    }
    let error = err_handle.and_then(|h| h.join().ok().flatten());

    // Reap. If the entry is gone, mc_cancel killed it.
    match reg.lock().unwrap().remove(&run_id) {
        Some(mut c) => c
            .wait()
            .map(|status| (status, error))
            .map_err(|e| e.to_string()),
        None => Err("run was cancelled".into()),
    }
}

/// `mc_probe` — report which sidecars are bundled, without spawning anything
/// (these getopt binaries have no clean `--version`). Lets the UI warn up front.
#[tauri::command]
async fn mc_probe<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let compile = sidecar_path(&app, "mapcompile").is_some();
    let decompile = sidecar_path(&app, "mapdecompile").is_some();
    CliResult::ok(
        json!({ "available": compile && decompile, "compile": compile, "decompile": decompile }),
    )
}

/// `mc_suggest_sources` — given a chosen main texture, scan its folder for
/// conventional sibling source files (heightmap.png, metalmap.png, …) and return
/// the matches as absolute paths so the UI can prefill empty fields. A folder
/// that cannot be read is an error, not a folder with none.
#[tauri::command]
async fn mc_suggest_sources(texture_path: String) -> CliResult {
    let p = PathBuf::from(&texture_path);
    let dir = match p.parent() {
        Some(d) => d.to_path_buf(),
        None => return CliResult::ok(json!({})),
    };
    let mut files = Vec::new();
    let rd = match std::fs::read_dir(&dir) {
        Ok(rd) => rd,
        Err(e) => return CliResult::err(format!("{}: {e}", dir.display())),
    };
    for e in rd.flatten() {
        if let Some(name) = e.file_name().to_str() {
            files.push(name.to_string());
        }
    }
    let s = match_sources(&files);
    let abs = |o: Option<String>| o.map(|f| dir.join(f).to_string_lossy().to_string());
    CliResult::ok(json!({
        "heightmap": abs(s.heightmap),
        "metalmap": abs(s.metalmap),
        "typemap": abs(s.typemap),
        "minimap": abs(s.minimap),
        "vegmap": abs(s.vegmap),
        "shinemap": abs(s.shinemap),
        "features": abs(s.features),
        "mip1": abs(s.mip1),
        "mip2": abs(s.mip2),
        "mip3": abs(s.mip3),
    }))
}

/// The directories searched for a map's `mapinfo.lua` near a chosen path: the
/// path's own directory (or itself when it's a directory) and its parent. The
/// folder of the pictures that Map size writes counts as the project's.
fn nearby_dirs(base: &Path) -> Vec<PathBuf> {
    let base = match base.parent() {
        Some(project) if base.ends_with(resize::FOLDER) => project,
        _ => base,
    };
    let mut dirs = vec![base.to_path_buf()];
    if let Some(parent) = base.parent() {
        dirs.push(parent.to_path_buf());
    }
    dirs
}

/// First `.smf` found directly inside any of `dirs` (the height fallback for
/// maps without a `mapinfo.lua`).
fn find_smf_near(dirs: &[PathBuf]) -> Option<PathBuf> {
    for d in dirs {
        if let Ok(rd) = std::fs::read_dir(d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|x| x.eq_ignore_ascii_case("smf"))
                {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// `mc_read_mapinfo` — best-effort read of a map's `mapinfo.lua` near `path` (a
/// chosen texture file, or a decompiled directory). Searches that location and
/// its parent for `mapinfo.lua` and pulls metadata + height + appearance hints.
/// If the height range is missing (old maps with no `mapinfo.lua`), it falls
/// back to a sibling `.smf` header. All fields are optional; callers prefill /
/// decorate with whatever is present.
#[tauri::command]
async fn mc_read_mapinfo(path: String) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let p = PathBuf::from(&path);
        let base = if p.is_dir() {
            p.clone()
        } else {
            p.parent().map(Path::to_path_buf).unwrap_or(p)
        };
        let dirs = nearby_dirs(&base);

        let mut info = mapinfo::MapAppearance::default();
        for d in &dirs {
            if let Ok(src) = std::fs::read_to_string(d.join("mapinfo.lua")) {
                // Evaluate first (handles computed values + VFS.Include);
                // fall back to the literal scanner if evaluation fails.
                info = mapinfo::eval_appearance(d, &src)
                    .unwrap_or_else(|| mapinfo::parse_appearance(&src));
                break;
            }
        }
        if info.min_height.is_none() || info.max_height.is_none() {
            if let Some(smf) = find_smf_near(&dirs) {
                if let Ok(h) = std::fs::read(&smf)
                    .map_err(|e| e.to_string())
                    .and_then(|b| smf::parse_smf_header(&b))
                {
                    info.min_height.get_or_insert(h.min_height as f64);
                    info.max_height.get_or_insert(h.max_height as f64);
                }
            }
        }
        info
    })
    .await;
    match result {
        Ok(info) => CliResult::ok(serde_json::to_value(info).unwrap_or_else(|_| json!({}))),
        Err(e) => CliResult::err(format!("mapinfo task failed: {e}")),
    }
}

/// A skybox DDS is read up to this size (a 1024² DXT5 cube map with mips is
/// ~8 MiB; leave headroom for uncompressed or larger faces).
const SKYBOX_MAX_BYTES: u64 = 32 * 1024 * 1024;

/// Normalise a `mapinfo` file reference to a safe relative path: forward slashes,
/// no leading `/`, and rejecting any `..` component so a reference can't escape the
/// map directory. A component with a colon is rejected too, because it names a drive
/// or a file's stream on Windows. `None` when it resolves to nothing usable.
fn sanitize_rel(reference: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for comp in reference.replace('\\', "/").split('/') {
        match comp {
            "" | "." => continue,
            other if other.trim_matches(['.', ' ']).is_empty() || other.contains(':') => {
                return None
            }
            other => out.push(other),
        }
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// `mc_read_skybox` — read a map's `atmosphere.skyBox` DDS (a loose file next to
/// `mapinfo.lua`) and return it as a raw-bytes `data:` URL for the 3D preview's
/// sky. Locates `mapinfo.lua` near `path` (same search as `mc_read_mapinfo`), reads
/// its skybox reference, resolves the referenced file within the map directory, and
/// base64-wraps it. Returns `{ dataUrl, name }`, where `name` is the reference as
/// written. Both are null when the map declares
/// no skybox or the file is missing/oversized, so the preview keeps its flat sky.
#[tauri::command]
async fn mc_read_skybox(path: String) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || -> Option<(String, String)> {
        let p = PathBuf::from(&path);
        let base = if p.is_dir() {
            p.clone()
        } else {
            p.parent().map(Path::to_path_buf).unwrap_or(p)
        };
        let dirs = nearby_dirs(&base);

        // Find mapinfo.lua and read its skyBox reference (eval first, then scanner).
        let mut reference = None;
        let mut mapinfo_dir = None;
        for d in &dirs {
            if let Ok(src) = std::fs::read_to_string(d.join("mapinfo.lua")) {
                let info = mapinfo::eval_appearance(d, &src)
                    .unwrap_or_else(|| mapinfo::parse_appearance(&src));
                reference = info.sky_box;
                mapinfo_dir = Some(d.clone());
                break;
            }
        }
        let name = reference?;
        let rel = sanitize_rel(&name)?;

        // Resolve the referenced file relative to the mapinfo dir (then its
        // neighbours), read it, and wrap as a data URL.
        let mut search = Vec::new();
        if let Some(d) = mapinfo_dir {
            search.push(d);
        }
        search.extend(dirs.iter().cloned());
        // The engine reads `maps/<skyBox>`. A file beside mapinfo.lua is still
        // tried first, as this reader always has.
        let candidates = search
            .iter()
            .flat_map(|d| [d.join(&rel), d.join("maps").join(&rel)]);
        for candidate in candidates {
            if let Ok(meta) = std::fs::metadata(&candidate) {
                if meta.is_file() && meta.len() <= SKYBOX_MAX_BYTES {
                    if let Ok(bytes) = std::fs::read(&candidate) {
                        let bytes = base64_encode(&bytes);
                        let url = format!("data:application/octet-stream;base64,{bytes}");
                        return Some((name, url));
                    }
                }
            }
        }
        None
    })
    .await;
    match result {
        Ok(found) => {
            let (name, url) = found.unzip();
            CliResult::ok(json!({ "dataUrl": url, "name": name }))
        }
        Err(e) => CliResult::err(format!("skybox task failed: {e}")),
    }
}

/// A map texture is read up to the size a skybox is, since both are whole
/// pictures from the map's folder.
const MAP_TEXTURE_MAX_BYTES: u64 = SKYBOX_MAX_BYTES;

/// One of a map's own `resources` textures, such as `detailTex`, from the
/// folder `path` is in or names, as a PNG `data:` URL. The engine tries the
/// name as written and then under `maps/`, and so does this. `None` when the
/// map names no such texture or the file is missing or will not decode.
fn read_map_texture(path: &Path, resource: &str) -> Option<String> {
    let (dir, name) = match find_mapinfo(path) {
        Some((dir, src)) => {
            let name = mapinfo::resource_name(&dir, &src, resource)?;
            (dir, name)
        }
        // A project not yet compiled has no mapinfo.lua to name it.
        None if resource == "detailTex" => {
            let dir = nearby_dirs(path.parent()?).swap_remove(0);
            let has_grain = mapinfo_write::GRAIN.is_in(&dir);
            let name = if has_grain {
                tile_look::GRAIN_FILE
            } else {
                mapinfo_write::FLAT_DETAIL
            };
            (dir, name.to_string())
        }
        None => return None,
    };
    let rel = sanitize_rel(&name)?;
    let ext = rel.extension()?.to_str()?.to_string();
    [dir.join(&rel), dir.join("maps").join(&rel)]
        .into_iter()
        .filter(|c| {
            std::fs::metadata(c).is_ok_and(|m| m.is_file() && m.len() <= MAP_TEXTURE_MAX_BYTES)
        })
        .find_map(|c| {
            let picture = coilbox_texture::decode(&ext, &std::fs::read(c).ok()?)?;
            let picture = coilbox_texture::fit_for_preview(
                coilbox_texture::as_the_engine_holds_it(&ext, picture),
            );
            coilbox_texture::encode_png(&picture).map(|png| coilbox_texture::png_data_url(&png))
        })
}

/// The folder holding the `mapinfo.lua` for `path`, a map folder or a file in
/// one, and the file's source.
fn find_mapinfo(path: &Path) -> Option<(PathBuf, String)> {
    let base = if path.is_dir() {
        path.to_path_buf()
    } else {
        path.parent().map(Path::to_path_buf)?
    };
    nearby_dirs(&base).into_iter().find_map(|d| {
        let src = std::fs::read_to_string(d.join("mapinfo.lua")).ok()?;
        Some((d, src))
    })
}

/// The resource whose read also carries the map's `splats` table.
const SPLAT_DISTRIBUTION: &str = "splatDistrTex";

/// `mc_read_map_texture`: one of a map's own `resources` textures, such as
/// `detailTex`, from a map folder, decoded to a PNG `data:` URL for the 3D
/// preview (issue #5862). Returns `{ dataUrl }`, null when the map names none
/// or it will not read, and the caller then asks for the engine's default.
/// For `splatDistrTex` it also carries `splats`, the map's `splats` table, and
/// `detailNormals` when the map has detail normal splats.
#[tauri::command]
async fn mc_read_map_texture(path: String, resource: String) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let url = read_map_texture(path, &resource);
        let splats = resource.eq_ignore_ascii_case(SPLAT_DISTRIBUTION).then(|| {
            let mapinfo = find_mapinfo(path);
            let splats = mapinfo
                .as_ref()
                .map(|(dir, src)| mapinfo::splat_channels(dir, src))
                .unwrap_or_default();
            let normals = mapinfo.and_then(|(dir, src)| mapinfo::detail_normals(&dir, &src));
            (splats, normals)
        });
        (url, splats)
    })
    .await;
    match result {
        Ok((url, None)) => CliResult::ok(json!({ "dataUrl": url })),
        Ok((url, Some((splats, None)))) => {
            CliResult::ok(json!({ "dataUrl": url, "splats": splats }))
        }
        Ok((url, Some((splats, Some(normals))))) => {
            CliResult::ok(json!({ "dataUrl": url, "splats": splats, "detailNormals": normals }))
        }
        Err(e) => CliResult::err(format!("map texture task failed: {e}")),
    }
}

/// Subdirectory of the app cache dir holding source-image thumbnails: the PNG
/// itself, and a JSON record of the source's true pixel size beside it.
const THUMB_CACHE_SUBDIR: &str = "mapconv-thumbs";

/// The most bytes the thumbnail cache keeps, past which the files unused longest go.
///
/// The largest map that compiles is under 64 by 64 squares (`TOO_MANY_PIXELS` in
/// `groundSize.ts`). At 62 by 62 the compiled map's heights and metal are 35 MB, the four
/// channels of one picked image at its widest are 63 MB, and six ground pictures at 2048px
/// are at most 100 MB as raw RGBA. This holds two such maps.
const CACHE_BUDGET: u64 = 512 * 1024 * 1024;

/// Bound the thumbnail cache, keeping the files named in `keep`, which the call is
/// answering with. Every file in the folder is a copy that can be made again, so the
/// empty suffix takes in all of them.
pub(crate) fn sweep_cache(dir: &Path, keep: &[&str]) {
    let keep: Vec<PathBuf> = keep.iter().map(|name| dir.join(name)).collect();
    coilbox_thumb_cache::sweep(dir, &[""], CACHE_BUDGET, &keep);
}

/// Where the thumbnails live, under the app cache dir. `None` when the platform
/// cannot resolve a cache dir, and thumbnails are then simply not cached. Public
/// because the asset protocol serves this folder as its `mapconvthumb` root.
pub fn thumb_cache_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    coilbox_portable::cache_dir(app)
        .ok()
        .map(|d| d.join(THUMB_CACHE_SUBDIR))
}

/// The source image's true pixel size, cached beside its thumbnail so a hit can
/// answer without decoding the source again. The picture itself is the PNG next
/// to this, not a `data:` URL in it (#1694).
#[derive(serde::Serialize, serde::Deserialize)]
struct ThumbEntry {
    width: u32,
    height: u32,
    /// Absent beside a height grid, and in entries written before issue #6093.
    #[serde(default)]
    eight_bit: Option<bool>,
}

/// One source image's thumbnail pass: the source's true pixel size, and the
/// picture as either the cache file the webview fetches over
/// `coilbox://mapconvthumb/` or, when there was nowhere to write it, inline.
struct ThumbResult {
    width: u32,
    height: u32,
    /// The source holds 8 bits a channel.
    eight_bit: bool,
    file: Option<String>,
    data_url: Option<String>,
}

/// Cache key for a thumbnail — stable across runs, but invalidated when the
/// source file's mtime or size changes (so an edited/recompiled image refreshes).
/// `None` when the file can't be stat'd, which simply disables caching for it.
fn thumb_cache_key(path: &str, max: u32) -> Option<String> {
    cache_key(Path::new(path), path, max)
}

/// A file's time of change in nanoseconds from 1970, negative before it. A time
/// after 1970 hashes and prints as the unsigned count of it does, so cache names
/// and stamps made from one stay as they were.
fn modified_nanos(meta: &std::fs::Metadata) -> Option<i128> {
    let since = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH);
    Some(match since {
        Ok(after) => after.as_nanos() as i128,
        Err(before) => -(before.duration().as_nanos() as i128),
    })
}

/// The cache folder and the key `path` goes under in it, for `what` that can
/// only be handed over as a file there.
fn cache_slot<'a>(
    path: &str,
    max: u32,
    cache_dir: Option<&'a Path>,
    what: &str,
) -> Result<(&'a Path, String), String> {
    let dir = cache_dir.ok_or_else(|| format!("no cache directory to write {what} to"))?;
    let key = thumb_cache_key(path, max).ok_or_else(|| format!("could not read {path}"))?;
    Ok((dir, key))
}

/// [`thumb_cache_key`] of `file` with `name` in place of its path.
fn cache_key(file: &Path, name: &str, max: u32) -> Option<String> {
    use std::hash::{Hash, Hasher};
    let meta = std::fs::metadata(file).ok()?;
    let mtime = modified_nanos(&meta)?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    name.hash(&mut h);
    max.hash(&mut h);
    mtime.hash(&mut h);
    meta.len().hash(&mut h);
    Some(format!("{:016x}", h.finish()))
}

/// A file's size and time of change, which move when it is saved again. `None`
/// when it cannot be looked at.
fn file_stamp(path: impl AsRef<Path>) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = modified_nanos(&meta)?;
    Some(format!("{mtime}:{}", meta.len()))
}

/// `mc_file_stamps` answers `{ stamps }`, one for each of `paths`, so Test play
/// can tell a repainted source image from the one it compiled.
#[tauri::command]
async fn mc_file_stamps(paths: Vec<String>) -> CliResult {
    let stamps: Vec<Option<String>> = paths.iter().map(file_stamp).collect();
    CliResult::ok(json!({ "stamps": stamps }))
}

/// Decode `path` with no memory limit. A 16384 pixel texture is larger than
/// the decoder's default allows.
pub(crate) fn open_image(path: impl AsRef<Path>) -> image::ImageResult<image::DynamicImage> {
    let mut reader = ImageReader::open(path)?.with_guessed_format()?;
    reader.no_limits();
    reader.decode()
}

/// [`open_image`], and also the two sources it cannot read in full: a `.dds`,
/// turned the way the engine holds it, and a TIFF whose alpha is not named as
/// such.
pub(crate) fn open_source(path: &Path) -> Result<image::DynamicImage, String> {
    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let could_not = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", path.display());
    match ext.as_str() {
        "dds" => {
            let bytes = std::fs::read(path).map_err(|e| could_not(&e))?;
            let picture = coilbox_texture::decode(&ext, &bytes)
                .ok_or_else(|| could_not(&"it is not a DDS that can be decoded"))?;
            Ok(coilbox_texture::as_the_engine_holds_it(&ext, picture).into())
        }
        "tif" | "tiff" => {
            let bytes = std::fs::read(path).map_err(|e| could_not(&e))?;
            let bytes = coilbox_texture::name_the_extra_sample_alpha(&bytes).unwrap_or(bytes);
            let mut reader =
                ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Tiff);
            reader.no_limits();
            reader.decode().map_err(|e| could_not(&e))
        }
        _ => open_image(path).map_err(|e| could_not(&e)),
    }
}

/// Scale `img` to fit `max` by `max`, averaging the pixels.
///
/// `thumbnail` adds the source pixels behind each output pixel in a `u32`, which
/// holds 65537 full scale 16 bit samples. Past 128 source pixels to one along an
/// edge it can reach that, so `resize`, which works in floats, takes over (#6110).
fn shrink(img: &image::DynamicImage, max: u32) -> image::DynamicImage {
    if img.width().max(img.height()).div_ceil(max) <= 128 {
        img.thumbnail(max, max)
    } else {
        img.resize(max, max, image::imageops::FilterType::Triangle)
    }
}

/// Decode `path` into (width, height, thumbnail PNG bytes).
fn generate_thumb(path: &str, max: u32) -> Result<(ThumbEntry, Vec<u8>), String> {
    let img = open_source(Path::new(path))?;
    let (width, height) = img.dimensions();
    let channels = img.color().channel_count();
    let eight_bit = Some(img.color().bytes_per_pixel() == channels);
    let entry = ThumbEntry {
        width,
        height,
        eight_bit,
    };
    Ok((entry, thumb_png(&img, max)?))
}

/// `img` scaled to fit `max` by `max`, as a PNG.
fn thumb_png(img: &image::DynamicImage, max: u32) -> Result<Vec<u8>, String> {
    let mut buf = std::io::Cursor::new(Vec::new());
    shrink(img, max)
        .write_to(&mut buf, image::ImageFormat::Png)
        .map_err(|e| format!("could not encode thumbnail: {e}"))?;
    Ok(buf.into_inner())
}

/// One heightmap file's samples as the engine's own 16 bit words, decimated to
/// `max` on the longer edge (issue #1730).
///
/// The 3D preview displaced its terrain from a thumbnail, and a browser flattens
/// an image to eight bits a channel on the way in whatever the file holds. A
/// gentle slope then collapses into flat steps, and shading turns those steps
/// into contour rings across a surface the author is about to compile.
///
/// Decimated here rather than in the webview because nothing downstream can draw
/// past the preview mesh's vertex count, and a 4097 sample heightmap sent whole
/// is 33 MB over the asset protocol for detail no pixel shows. `thumbnail`
/// averages, so a peak between two kept columns lifts its neighbours instead of
/// vanishing, and it does not ring the way a windowed sinc does.
///
/// Little endian, which is what a `Uint16Array` over the bytes reads on every
/// platform coilbox ships on.
fn height_words(path: &str, max: u32) -> Result<(u32, u32, Vec<u8>), String> {
    let img = open_image(path).map_err(|e| format!("could not read image: {e}"))?;
    let scaled = shrink(&img, max);
    let (width, height) = scaled.dimensions();
    let grey = scaled.to_luma16();
    let mut bytes = Vec::with_capacity(grey.as_raw().len() * 2);
    for word in grey.as_raw() {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    Ok((width, height, bytes))
}

/// Thumbnail with an on-disk cache under `cache_dir`, keyed on
/// path+mtime+size+max, so a cold start doesn't re-decode every source image.
///
/// Two files per key: `<key>.png` is the picture the webview loads over the
/// asset protocol, and `<key>.json` is the source's true pixel size, which a hit
/// needs and the PNG cannot answer. A hit needs both, so a cache clean that took
/// the picture re-decodes rather than answering with a name pointing at nothing.
/// Inlining is the fallback for no cache dir or a failed write.
fn image_info_cached(
    path: &str,
    max: u32,
    cache_dir: Option<&Path>,
) -> Result<ThumbResult, String> {
    image_info_or(path, max, cache_dir, || generate_thumb(path, max))
}

/// [`image_info_cached`], with `make` for a thumbnail that is not in the cache.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn image_info_or(
    path: &str,
    max: u32,
    cache_dir: Option<&Path>,
    make: impl FnOnce() -> Result<(ThumbEntry, Vec<u8>), String>,
) -> Result<ThumbResult, String> {
    let files = cache_dir.zip(thumb_cache_key(path, max)).map(|(dir, key)| {
        let name = format!("{key}.png");
        (dir.join(format!("{key}.json")), dir.join(&name), name)
    });

    if let Some((dims, png, name)) = &files {
        if let Some(entry) = std::fs::read(dims)
            .ok()
            .and_then(|raw| serde_json::from_slice::<ThumbEntry>(&raw).ok())
        {
            if png.is_file() && entry.eight_bit.is_some() {
                // Serving an entry is using it, which is what the sweep in the
                // shared cache reads recency off.
                coilbox_thumb_cache::touch(png);
                coilbox_thumb_cache::touch(dims);
                return Ok(ThumbResult {
                    width: entry.width,
                    height: entry.height,
                    eight_bit: entry.eight_bit == Some(true),
                    file: Some(name.clone()),
                    data_url: None,
                });
            }
        }
    }

    let (entry, bytes) = make()?;
    let (width, height) = (entry.width, entry.height);
    let eight_bit = entry.eight_bit == Some(true);
    if let Some((dims, png, name)) = &files {
        if let Some(dir) = png.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if std::fs::write(png, &bytes).is_ok() {
            if let Ok(json) = serde_json::to_vec(&entry) {
                let _ = std::fs::write(dims, json);
            }
            if let Some(dir) = png.parent() {
                sweep_cache(
                    dir,
                    &[
                        name,
                        &dims.file_name().unwrap_or_default().to_string_lossy(),
                    ],
                );
            }
            return Ok(ThumbResult {
                width,
                height,
                eight_bit,
                file: Some(name.clone()),
                data_url: None,
            });
        }
    }
    Ok(ThumbResult {
        width,
        height,
        eight_bit,
        file: None,
        data_url: Some(format!("data:image/png;base64,{}", base64_encode(&bytes))),
    })
}

/// The longest side of a project card's picture.
const CARD_SIDE: u32 = 320;

/// The longest side the 3D preview reads a ground picture at, `TEXTURE_MAX` in
/// `MapPreview3D.tsx`.
const PREVIEW_SIDE: u32 = 2048;

/// The first of `paths` that a project card can show without reading a large
/// picture (issue #6701). One larger than the preview's copy of it is taken from
/// that copy, and passed over while there is none.
fn card_picture(paths: &[String], cache_dir: Option<&Path>) -> Option<ThumbResult> {
    paths.iter().find_map(|path| {
        image_info_or(path, CARD_SIDE, cache_dir, || {
            let small = ImageReader::open(path)
                .and_then(ImageReader::with_guessed_format)
                .ok()
                .and_then(|reader| reader.into_dimensions().ok())
                .is_some_and(|(width, height)| width.max(height) <= PREVIEW_SIDE);
            if small {
                return generate_thumb(path, CARD_SIDE);
            }
            preview_copy(path, cache_dir)
                .ok_or_else(|| format!("{path} is too large to read for a card"))
        })
        .ok()
        .map(|picture| match minimap_shape(Path::new(path)) {
            Some((width, height)) => ThumbResult {
                width,
                height,
                ..picture
            },
            None => picture,
        })
    })
}

/// The size in squares of the map that `picture` is a minimap of: a lobby picture
/// beside its `.smf`, or the `minimap.png` of a decompiled map. A minimap is square
/// whatever the shape of its map.
fn minimap_shape(picture: &Path) -> Option<(u32, u32)> {
    let smf = if picture.file_name()? == "minimap.png" {
        find_smf_near(&[picture.parent()?.to_path_buf()])?
    } else {
        picture.with_extension("smf")
    };
    let info = smf::read_smf_info(&smf).ok()?;
    let side = |squares: i32| u32::try_from(squares).ok().filter(|&side| side > 0);
    Some((side(info.mapx)?, side(info.mapy)?))
}

/// A card's picture from the copy of `path` that the 3D preview left in the cache.
fn preview_copy(path: &str, cache_dir: Option<&Path>) -> Option<(ThumbEntry, Vec<u8>)> {
    let copy = cache_dir?.join(thumb_cache_key(path, PREVIEW_SIDE)?);
    let raw = std::fs::read(copy.with_extension("json")).ok()?;
    let entry = serde_json::from_slice(&raw).ok()?;
    let img = open_image(copy.with_extension("png")).ok()?;
    Some((entry, thumb_png(&img, CARD_SIDE).ok()?))
}

/// One heightmap's words, written to the cache and reported by file name.
///
/// No inline fallback, unlike the thumbnails beside it. These are half a
/// megabyte of raw samples and base64 on the bridge is no way to move that, so a
/// run with nowhere to write says so and the preview falls back to the picture.
///
/// Two files per key, for the reason the thumbnail path has two: `<key>-hf.bin`
/// is the words and `<key>-hf.json` is the grid they are on, which a hit needs
/// and the bytes cannot answer on their own.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn height_words_cached(
    path: &str,
    max: u32,
    cache_dir: Option<&Path>,
) -> Result<(u32, u32, String), String> {
    let (dir, key) = cache_slot(path, max, cache_dir, "the heights")?;
    let name = format!("{key}-hf.bin");
    let grid = dir.join(&name);
    let dims = dir.join(format!("{key}-hf.json"));

    if let Some(entry) = std::fs::read(&dims)
        .ok()
        .and_then(|raw| serde_json::from_slice::<ThumbEntry>(&raw).ok())
    {
        if grid.is_file() {
            coilbox_thumb_cache::touch(&grid);
            coilbox_thumb_cache::touch(&dims);
            return Ok((entry.width, entry.height, name));
        }
    }

    let (width, height, bytes) = height_words(path, max)?;
    let _ = std::fs::create_dir_all(dir);
    std::fs::write(&grid, &bytes).map_err(|e| format!("could not write the heights: {e}"))?;
    let entry = ThumbEntry {
        width,
        height,
        eight_bit: None,
    };
    if let Ok(json) = serde_json::to_vec(&entry) {
        let _ = std::fs::write(&dims, json);
    }
    sweep_cache(dir, &[&name, &format!("{key}-hf.json")]);
    Ok((width, height, name))
}

/// `mc_height_field` decodes the heightmap at `path` and writes its samples out
/// as raw 16 bit words for the 3D preview to displace from, rather than the
/// eight bits a browser gets out of any picture (issue #1730).
///
/// `max` is the grid's longest edge, which the caller sets from the preview
/// mesh's own vertex count so the number lives in one place.
#[tauri::command]
async fn mc_height_field<R: Runtime>(app: AppHandle<R>, path: String, max: u32) -> CliResult {
    let max = max.max(1);
    let cache_dir = thumb_cache_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        height_words_cached(&path, max, cache_dir.as_deref())
    })
    .await;
    match result {
        Ok(Ok((width, height, file))) => CliResult::ok(json!({
            "width": width,
            "height": height,
            "file": file,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("height task failed: {e}")),
    }
}

/// The channels `mc_image_grid` can read, by the name the webview sends.
fn channel_index(name: &str) -> Result<usize, String> {
    match name {
        "red" => Ok(0),
        "green" => Ok(1),
        "blue" => Ok(2),
        "alpha" => Ok(3),
        other => Err(format!("no image channel called {other}")),
    }
}

/// One channel of the image at `path` as `width * height` bytes, row 0 at the
/// picture's top.
///
/// A picture already at the size asked for is returned as it is, so a source
/// image the compiler reads unscaled gives the bytes it will write. Anything
/// else is scaled in the channel's own plane: a bilinear filter, which averages
/// the source cells under each target cell when it shrinks, or the nearest
/// source cell with `nearest`, for a layer whose values are labels and would
/// mean nothing blended.
fn image_grid(
    path: &str,
    width: u32,
    height: u32,
    channel: usize,
    nearest: bool,
) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("a grid needs a width and a height".to_string());
    }
    let img = open_image(path).map_err(|e| format!("could not read image: {e}"))?;
    let plane = match img {
        // Grey has no channel of its own: all three colours are the grey.
        image::DynamicImage::ImageLuma8(grey) if channel < 3 => grey,
        other => {
            let rgba = other.to_rgba8();
            image::GrayImage::from_fn(rgba.width(), rgba.height(), |x, y| {
                image::Luma([rgba.get_pixel(x, y).0[channel]])
            })
        }
    };
    if plane.dimensions() == (width, height) {
        return Ok(plane.into_raw());
    }
    let filter = if nearest {
        image::imageops::FilterType::Nearest
    } else {
        image::imageops::FilterType::Triangle
    };
    Ok(image::imageops::resize(&plane, width, height, filter).into_raw())
}

/// [`image_grid`]'s bytes in the cache under `<key>-g<w>x<h><channel><filter>.bin`,
/// by file name. A cache file of the wrong length is a write that did not
/// finish.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn image_grid_cached(
    path: &str,
    width: u32,
    height: u32,
    channel: &str,
    nearest: bool,
    cache_dir: Option<&Path>,
) -> Result<String, String> {
    let index = channel_index(channel)?;
    let (dir, key) = cache_slot(path, 0, cache_dir, "the grid")?;
    let filter = if nearest { "n" } else { "b" };
    let name = format!("{key}-g{width}x{height}{index}{filter}.bin");
    let file = dir.join(&name);
    let len = u64::from(width) * u64::from(height);
    if std::fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() == len) {
        coilbox_thumb_cache::touch(&file);
        return Ok(name);
    }
    let bytes = image_grid(path, width, height, index, nearest)?;
    let _ = std::fs::create_dir_all(dir);
    std::fs::write(&file, &bytes).map_err(|e| format!("could not write the grid: {e}"))?;
    sweep_cache(dir, &[&name]);
    Ok(name)
}

/// `mc_image_grid` reads one channel of the image at `path` as a grid of bytes
/// `width` by `height`, for a layer on the 3D view to draw from, such as the
/// metal map a Compile is about to be given.
///
/// `channel` is `red`, `green`, `blue` or `alpha`. The scale is bilinear unless
/// `nearest` is set. Written to the cache and reported by file name, like the
/// heights.
#[tauri::command]
async fn mc_image_grid<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    width: u32,
    height: u32,
    channel: String,
    nearest: Option<bool>,
) -> CliResult {
    let cache_dir = thumb_cache_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        image_grid_cached(
            &path,
            width,
            height,
            &channel,
            nearest.unwrap_or(false),
            cache_dir.as_deref(),
        )
    })
    .await;
    match result {
        Ok(Ok(file)) => CliResult::ok(json!({
            "width": width,
            "height": height,
            "file": file,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("grid task failed: {e}")),
    }
}

/// The compiled map's metal map in the cache under `<key>-smfm.bin`, by file
/// name. A cache file of the wrong length is a write that did not finish.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn metal_cached(
    path: &str,
    metal: &smf::SmfMetal,
    dir: &Path,
    key: &str,
) -> Result<String, String> {
    let name = format!("{key}-smfm.bin");
    let file = dir.join(&name);
    if std::fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() == metal.len as u64) {
        coilbox_thumb_cache::touch(&file);
    } else {
        let bytes = smf::read_smf_metal(Path::new(path), metal)?;
        let _ = std::fs::create_dir_all(dir);
        std::fs::write(&file, &bytes).map_err(|e| format!("could not write the metal map: {e}"))?;
    }
    Ok(name)
}

/// A compiled map's height words and metal map, written to the cache under
/// `<key>-smf.bin` and `<key>-smfm.bin` and reported by file name with the grids
/// and range they are on. Keyed by the file's size and modification time, so a
/// new compile is read afresh.
///
/// `metalFile` is left out when the metal map does not lie inside the file or
/// could not be read, and `metalError` says why in the second case, so the panel
/// can say there is none to read.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn smf_heights_cached(path: &str, cache_dir: Option<&Path>) -> Result<serde_json::Value, String> {
    // The header first, so a missing or broken map says so rather than
    // anything about the cache.
    let at = smf::locate_smf_heights(Path::new(path))?;
    let (dir, key) = cache_slot(path, 0, cache_dir, "the heights")?;
    let name = format!("{key}-smf.bin");
    let grid = dir.join(&name);
    // A cache file of the wrong length is a write that did not finish.
    let cached = std::fs::metadata(&grid).is_ok_and(|m| m.len() == at.len as u64);
    if cached {
        coilbox_thumb_cache::touch(&grid);
    } else {
        let bytes = smf::read_smf_heights(Path::new(path), &at)?;
        let _ = std::fs::create_dir_all(dir);
        std::fs::write(&grid, &bytes).map_err(|e| format!("could not write the heights: {e}"))?;
    }
    let mut out = json!({
        "file": name,
        "width": at.info.mapx + 1,
        "height": at.info.mapy + 1,
        "minHeight": at.info.min_height,
        "maxHeight": at.info.max_height,
    });
    if let Some(metal) = &at.metal {
        // The metal map is extra. A read or write that fails is reported beside
        // the heights, which are still good.
        match metal_cached(path, metal, dir, &key) {
            Ok(metal_name) => {
                out["metalFile"] = json!(metal_name);
                out["metalWidth"] = json!(metal.width);
                out["metalHeight"] = json!(metal.height);
            }
            Err(e) => out["metalError"] = json!(e),
        }
    }
    let metal_name = out["metalFile"].as_str().unwrap_or_default();
    sweep_cache(dir, &[&name, metal_name]);
    Ok(out)
}

/// `mc_smf_heights` reads the heights and the metal map out of a compiled
/// `.smf`, for the playability panel to measure the map the compile actually
/// wrote (issues #2169 and #5098).
#[tauri::command]
async fn mc_smf_heights<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let cache_dir = thumb_cache_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        smf_heights_cached(&path, cache_dir.as_deref())
    })
    .await;
    match result {
        Ok(Ok(v)) => CliResult::ok(v),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("height task failed: {e}")),
    }
}

/// `mc_image_info` decodes the image at `path` and returns its true pixel
/// dimensions plus a small downscaled PNG thumbnail. Lets the UI preview chosen
/// source assets and validate texture sizing (multiple of 1024) up front,
/// without an asset-protocol grant on the source itself. `max` is the
/// thumbnail's longest side, 320 by default, and the 3D preview asks for larger
/// so the heightmap displaces with enough detail. Results are cached on disk
/// (keyed by file mtime/size) so reopening a page, or relaunching the app,
/// doesn't re-decode large textures.
///
/// The thumbnail comes back as `thumbFile`, a name under
/// `coilbox://mapconvthumb/`, with `thumb` holding a `data:` URL only where
/// there was nowhere to cache it.
#[tauri::command]
async fn mc_image_info<R: Runtime>(app: AppHandle<R>, path: String, max: Option<u32>) -> CliResult {
    let max = max.unwrap_or(320).max(1);
    let cache_dir = thumb_cache_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        image_info_cached(&path, max, cache_dir.as_deref())
    })
    .await;
    match result {
        Ok(Ok(t)) => CliResult::ok(json!({
            "width": t.width,
            "height": t.height,
            "eightBit": t.eight_bit,
            "thumbFile": t.file,
            "thumb": t.data_url,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("image task failed: {e}")),
    }
}

/// `mc_card_picture` answers the picture of a project's card, from the first of
/// `paths` that has one, as `mc_image_info` does. Both `thumbFile` and `thumb` are null
/// where none has. `width` and `height` are the shape to draw it in.
#[tauri::command]
async fn mc_card_picture<R: Runtime>(app: AppHandle<R>, paths: Vec<String>) -> CliResult {
    let cache_dir = thumb_cache_dir(&app);
    let result =
        tauri::async_runtime::spawn_blocking(move || card_picture(&paths, cache_dir.as_deref()))
            .await;
    match result {
        Ok(picture) => {
            let (width, height) = picture.as_ref().map_or((0, 0), |t| (t.width, t.height));
            let (file, inline) = picture.map_or((None, None), |t| (t.file, t.data_url));
            CliResult::ok(json!({
                "thumbFile": file,
                "thumb": inline,
                "width": width,
                "height": height,
            }))
        }
        Err(e) => CliResult::err(format!("image task failed: {e}")),
    }
}

/// `mc_convert_heightmap` writes the heightmap at `source` as the 16 bit image
/// `mapcompile` takes for a `width` by `height` texture, so the view and the
/// layers read what will be compiled (issue #6093). Written to `folder`, or to
/// the cache while the map has no output folder. Returns `{ path, stamp }`.
#[tauri::command]
async fn mc_convert_heightmap<R: Runtime>(
    app: AppHandle<R>,
    source: String,
    width: u32,
    height: u32,
    filter: heightmap::Filter,
    folder: Option<String>,
) -> CliResult {
    let cache_dir = coilbox_portable::cache_dir(&app).ok();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let folder = match folder {
            Some(folder) => {
                let folder = PathBuf::from(folder);
                coilbox_portable::refuse_read_only(&folder)?;
                folder
            }
            None => cache_dir
                .ok_or("no cache directory to write the heightmap to")?
                .join("mapconv-heightmap"),
        };
        make_output(&folder)?;
        heightmap::convert(Path::new(&source), (width, height), filter, &folder)
    })
    .await;
    match result {
        Ok(Ok(path)) => CliResult::ok(json!({
            "path": path.to_string_lossy(),
            "stamp": file_stamp(&path),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("heightmap task failed: {e}")),
    }
}

/// `mc_read_vent_mark` reads the vent picture at `path` for the 3D view, white
/// pixels clear. With a project's `folder` it reads the picture of a mark at
/// `path` in it instead, where white is a colour. Returns `{ width, height, previewWidth, previewHeight, rgba }`,
/// `rgba` being base64 of the preview's premultiplied pixels.
#[tauri::command]
async fn mc_read_vent_mark(path: String, folder: Option<String>) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        vent_mark::preview(&path, folder.as_deref().map(Path::new)).map(|seen| {
            let rgba = base64_encode(&seen.pixels);
            (seen, rgba)
        })
    })
    .await;
    match result {
        Ok(Ok((seen, rgba))) => {
            let mut value = json!(seen);
            value["rgba"] = json!(rgba);
            CliResult::ok(value)
        }
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("vent mark task failed: {e}")),
    }
}

/// What Compile makes from a project before `mapcompile` runs.
struct Made {
    metal_image: Option<metal_image::Placed>,
    vent_mark: Option<vent_mark::Stamp>,
    height_convert: Option<heightmap::Convert>,
    tiles: Option<tile_ground::Placed>,
    patches: Option<patch_ground::Placed>,
    materials: Option<material_ground::GroundMaterials>,
    look: Option<tile_look::Look>,
    rooms: Option<room_ground::Rooms>,
}

/// Makes `folder`, which a map compiles into. The author chose the project that it is
/// in, but a `maps/` in the project can be a link that came with it.
fn make_output(folder: &Path) -> Result<(), String> {
    let root = archive::archive_root(folder);
    #[expect(clippy::disallowed_methods, reason = "the author chose this folder")]
    let made = std::fs::create_dir_all(root);
    made.map_err(|e| format!("could not create {}: {e}", root.display()))?;
    project_files::make_folder(root, folder)
}

/// Writes the level heightmap of sculpted ground, or of ramps and paths, that has none, in
/// the project's `folder`, and answers its path.
fn level_ground(opts: &CompileOpts, folder: &str, cwd: &Path) -> Result<String, String> {
    if opts.minh.is_none() {
        return Err(
            "Sculpted ground, ramps, paths and rooms need a Min height, and there is none.".into(),
        );
    }
    if opts.maxh.is_none() {
        return Err(
            "Sculpted ground, ramps, paths and rooms need a Max height, and there is none.".into(),
        );
    }
    let folder = Path::new(folder);
    coilbox_portable::refuse_read_only(folder)?;
    let source = cwd.join(&opts.maintexture);
    if heightmap::same_file(&source, &folder.join(strokes::LEVEL_FILE)) {
        return Err(format!(
            "{} is where the level ground is written. Choose your own file.",
            strokes::LEVEL_FILE
        ));
    }
    let size = heightmap::dimensions(&source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    let path = strokes::level_heightmap(folder, size)?;
    Ok(path.to_string_lossy().into_owned())
}

/// The author's own heights of a map with a ground picture of `size`, or `None` where they are
/// not known. Without a heightmap the ground is `level` at Min height, as `mapcompile` has it. A
/// heightmap that will not read is an error where it `must`, and is otherwise left for
/// `mapcompile` to say why.
fn bare_heights(
    opts: &CompileOpts,
    size: (u32, u32),
    level: bool,
    must: bool,
    cwd: &Path,
) -> Result<Option<MapHeights>, String> {
    let range = match (opts.minh, opts.maxh) {
        (Some(low), Some(high)) => (low, high),
        (low, _) if level => {
            let missing = if low.is_none() { "Min" } else { "Max" };
            return Err(format!(
                "Automatic ground needs a {missing} height, and there is none."
            ));
        }
        _ => return Ok(None),
    };
    let samples = ground_pass::samples(size);
    let words = match &opts.heightmap {
        // `mapcompile` runs in `cwd`, so a relative path starts there.
        Some(path) => match heightmap::read(&cwd.join(path), size) {
            Ok(words) => tile_ground::compiled(&words, samples, opts.noclamp),
            Err(e) if must => return Err(e),
            Err(_) => return Ok(None),
        },
        None if level => vec![0; samples.0 * samples.1],
        None => return Ok(None),
    };
    Ok(Some(MapHeights::new(words, range, size)))
}

/// How many squares of the ground `mapcompile` compares each one with on a map with tones, in
/// place of its own 64. Tones make nearly every square one of its own. On the ground of each look
/// the `.smt` has the same size at 64, at 8 and at 1.
const TONED_COUNT: i64 = 8;

/// Writes the files of `made` and answers the options that name them. `mapcompile`
/// runs in `cwd`, so a relative path starts there.
fn prepare(
    opts: CompileOpts,
    made: Made,
    cwd: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let Made {
        metal_image,
        vent_mark,
        mut height_convert,
        tiles,
        patches,
        materials,
        look,
        rooms,
    } = made;
    let mut rooms = rooms.filter(|rooms| !rooms.is_empty());
    make_output(cwd)?;
    let folders = [
        tiles.as_ref().map(|tiles| &tiles.folder),
        patches.as_ref().map(|patches| &patches.folder),
        materials.as_ref().map(|materials| &materials.folder),
        look.as_ref().map(|look| &look.folder),
        rooms.as_ref().map(|rooms| &rooms.folder),
    ];
    for folder in folders.into_iter().flatten() {
        make_output(Path::new(folder))?;
    }
    project::check_picture(&cwd.join(&opts.maintexture))?;
    // Before the options name other files than the author's own.
    let heightmap = opts.heightmap.iter();
    let sources = std::iter::once(&opts.maintexture).chain(heightmap);
    let sources: Vec<PathBuf> = sources.map(|path| cwd.join(path)).collect();
    if let Some(patches) = &patches {
        patches.check(&sources)?;
    }
    if let Some(rooms) = &rooms {
        rooms.refuse(&sources)?;
    }
    let all_sources: Vec<PathBuf> = {
        let vent = vent_mark.iter().flat_map(vent_mark::Stamp::files);
        let patches = patches.iter().flat_map(patch_ground::Placed::pictures);
        let materials = materials.iter().flat_map(|all| all.files());
        let own = opts.files().map(|path| cwd.join(path));
        own.chain(vent).chain(patches).chain(materials).collect()
    };
    if let Some(materials) = &materials {
        materials.check()?;
    }
    let laid = materials.iter().flat_map(|all| all.laid());
    let painted = patches.iter().flat_map(|patches| patches.painted_with());
    material_ground::check_cells(laid.chain(painted))?;
    let sea_floor = look.as_ref().and_then(|look| look.sea_floor.as_ref());
    if let Some(sea) = sea_floor {
        sea.paint.check()?;
    }
    minimap::check_lobby_pictures(&opts, cwd)?;
    let mut opts = metal_image::apply(opts, metal_image, cwd)?;
    if opts.th.is_none() && decompile::is_decompiled(&cwd.join(&opts.maintexture), cwd) {
        // At its own threshold `mapcompile` draws one square of the author's ground in place
        // of another.
        opts.th = Some(0.0);
    }
    let tiles = tiles.filter(|placed| !placed.tiles.is_empty());
    let patches = patches.filter(|placed| !placed.is_empty());
    let has_rules = materials.as_ref().is_some_and(|all| all.has_rules());
    // Sculpted ground with no heightmap of its own starts level at Min height. This goes
    // before the tiles, which need a heightmap.
    let worked_out = |p: &&patch_ground::Placed| p.strokes().is_some() || p.shaping().is_some();
    if let Some(patches) = patches.as_ref().filter(worked_out) {
        if opts.heightmap.is_none() && height_convert.is_none() {
            opts.heightmap = Some(level_ground(&opts, &patches.folder, cwd)?);
        }
    }
    let source = cwd.join(&opts.maintexture);
    let size = heightmap::dimensions(&source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    if let Some(rooms) = &rooms {
        rooms.check(size)?;
        if opts.heightmap.is_none() && height_convert.is_none() {
            opts.heightmap = Some(level_ground(&opts, &rooms.folder, cwd)?);
        }
    }
    let materials_go_by = materials.as_ref().is_some_and(|all| all.needs_heights());
    if materials_go_by || tiles.is_some() || patches.is_some() || look.is_some() || rooms.is_some()
    {
        // All of these go by the converted heights, which also say what is under water.
        opts = heightmap::apply(opts, height_convert.take(), cwd)?;
        cancel.check()?;
    }
    let tiles = tiles.map(|tiles| tile_ground::Placed {
        sea_floor: sea_floor.cloned(),
        ..tiles
    });
    let (mut opts, tiled) = tile_ground::apply(opts, tiles.as_ref(), size, cwd, cancel)?;
    // Only heights that something goes by are read.
    let patches_go_by = patches.as_ref().is_some_and(|patches| {
        patches.have_heights() || patches.paint.is_some() || patches.goes_by_heights()
    });
    let under = match tiled {
        Some(tiled) => Some(tiled),
        None if materials_go_by || sea_floor.is_some() || patches_go_by || rooms.is_some() => {
            let must = has_rules
                || rooms.is_some()
                || patches.as_ref().is_some_and(|all| all.have_heights());
            bare_heights(&opts, size, has_rules, must, cwd)?
        }
        None => None,
    };
    let raised;
    (opts, raised) =
        patch_ground::apply(opts, patches.as_ref(), under.as_ref(), size, cwd, cancel)?;
    let mut finished = raised.as_ref().or(under.as_ref());
    // Last, so that a floor is level whatever lies under it.
    let laid;
    if let Some(rooms) = &mut rooms {
        let before = finished.ok_or("Rooms need a Min height and a Max height.")?;
        (opts, laid) = room_ground::apply(opts, rooms, before, size, cancel)?;
        finished = Some(&laid);
    }
    // Level ground that has no heightmap is for the rules alone.
    let known = finished.filter(|_| opts.heightmap.is_some());
    if tiles.is_some() || patches.is_some() || look.is_some() {
        opts = tile_look::apply_types(opts, look.as_ref(), tiles.as_ref(), cwd)?;
        cancel.check()?;
    }
    ta_glow::write(archive::archive_root(cwd), vent_mark.as_ref())?;
    let had_look = archive::archive_root(cwd)
        .join(tile_look::RECORD_FILE)
        .is_file();
    tile_look::write(archive::archive_root(cwd), look.as_ref())?;
    if look.is_some() || had_look {
        mapinfo_write::GRAIN.name(cwd, mapinfo_write::GRAIN.is_in(cwd))?;
    }

    // From the bottom to the top.
    let mut layers: Vec<Box<dyn Layer + '_>> = Vec::new();
    if let Some(materials) = materials.as_ref().filter(|all| all.laid().next().is_some()) {
        let heights = finished.filter(|_| materials_go_by);
        layers.push(Box::new(material_ground::Covered { materials, heights }));
    }
    if let Some(((placed, under), finished)) = tiles.as_ref().zip(under.as_ref()).zip(finished) {
        layers.push(Box::new(tile_ground::Tiled {
            placed,
            under,
            finished,
        }));
    }
    // `mapcompile` says why it will not take a picture of another size.
    let is_whole = |side: u32| side.is_multiple_of(tile_ground::SQUARE as u32);
    let heights = known.filter(|_| is_whole(size.0) && is_whole(size.1));
    if let Some((sea, heights)) = sea_floor.zip(heights) {
        let squares =
            size.0 as usize / tile_ground::SQUARE * (size.1 as usize / tile_ground::SQUARE);
        let tiled = match &tiles {
            Some(tiles) => tile_ground::squares(tiles, size, |_| true)?,
            None => vec![false; squares],
        };
        layers.push(Box::new(sea_floor::PaintedFloor {
            sea,
            tiled,
            heights,
        }));
    }
    if let Some(placed) = patches.as_ref().filter(|placed| placed.has_art()) {
        layers.push(Box::new(patch_ground::Laid {
            placed,
            heights: known,
        }));
    }
    if let Some(rooms) = &rooms {
        layers.push(Box::new(room_ground::Floors { rooms }));
    }
    let of_marks = vent_mark.as_ref().map(|marks| marks.folder.clone());
    let marked = vent_mark.map(|wanted| vent_mark::Marked::read(wanted, &opts, cwd, size));
    let marked = marked.transpose()?.flatten();
    let has_marks = marked.is_some();
    if let Some(marked) = marked {
        layers.push(Box::new(marked));
    }
    // All of them are the project's folder.
    let folder = [
        tiles.as_ref().map(|tiles| &tiles.folder),
        patches.as_ref().map(|patches| &patches.folder),
        materials.as_ref().map(|materials| &materials.folder),
        look.as_ref().map(|look| &look.folder),
        of_marks.as_ref(),
        rooms.as_ref().map(|rooms| &rooms.folder),
    ];
    let folder = folder.into_iter().flatten().next();
    let folder = folder.map_or(cwd, |folder| Path::new(folder));
    if !layers.is_empty() {
        ground_pass::check(folder, &all_sources)?;
    }
    let prints = mip_levels::has_any(&opts, size);
    if has_marks {
        // Where it cannot be written, an old picture stays and nothing is wrong with the map.
        let _ = old_ground::note_marked(folder);
    }
    let toned = materials.as_ref().is_some_and(|all| all.has_tones());
    let (mut opts, drawn) = ground_pass::apply(opts, &layers, folder, prints, cwd, cancel)?;
    drop(layers);
    if toned && tiles.is_none() && opts.th == Some(0.0) {
        opts.ccount = opts.ccount.or(Some(TONED_COUNT));
    }
    let over = shine::Over {
        tiles: tiles.as_ref(),
        patches: patches.as_ref(),
        materials: materials.as_ref(),
        rooms: rooms.as_ref(),
    };
    let mut small = None;
    let opts = match drawn {
        Some(ground_pass::Drawn { ground, author }) => {
            small = shine::small_ground(&ground, &opts, over);
            let changed = author.map(|author| mip_levels::Changed::new(&author, &ground, cancel));
            let changed = changed.transpose()?;
            let holes = || mip_holes::holes(&ground);
            let holes = mip_holes::has_mips(&opts).then(holes).flatten();
            let opts = minimap::apply(opts, Some(&ground), rooms.as_ref(), cwd)?;
            // The ground of a large map does not fit in memory beside its smaller pictures.
            drop(ground);
            let opts = match changed {
                Some(changed) => mip_levels::apply(opts, &changed, size, cwd, cancel)?,
                None => opts,
            };
            cancel.check()?;
            mip_holes::apply(opts, holes, cwd)?
        }
        None => {
            let holes = || mip_holes::read(&cwd.join(&opts.maintexture));
            let holes = mip_holes::has_mips(&opts).then(holes).flatten();
            let opts = mip_holes::apply(opts, holes, cwd)?;
            minimap::apply(opts, None, None, cwd)?
        }
    };
    cancel.check()?;
    minimap::check_lobby_pictures(&opts, cwd)?;
    // After the check above, which is about the author's own files.
    let opts = heightmap::apply(opts, height_convert, cwd)?;
    shine::apply(&opts, small, over, cwd, cancel)?;
    room_ground::textures::write_glow(rooms.as_ref(), size, cwd, cancel)?;
    void_ground::note(cwd, rooms.as_ref().is_some_and(|rooms| rooms.has_holes()))?;
    room_weather::note(cwd, rooms.as_ref())?;
    if rooms.is_none() {
        splat::forget_rooms(cwd)?;
    }
    let written = sidecar::compiled_files(&opts.out_suffix);
    project_files::clear_links(written.map(|name| cwd.join(name)))?;
    Ok(opts)
}

/// `mc_compile` — run `mapcompile` in `out_dir`, streaming output. Success means
/// exit 0 AND `<out_dir>/<outSuffix>.smf` exists. With `without_vents`, those features are
/// compiled in place of `opts.features` where the map starts LuaGaia, and `ventsLeft` says so.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_compile<R: Runtime>(
    app: AppHandle<R>,
    reg: State<'_, SharedRegistry>,
    flags: State<'_, CancelFlags>,
    opts: CompileOpts,
    metal_image: Option<metal_image::Placed>,
    vent_mark: Option<vent_mark::Stamp>,
    height_convert: Option<heightmap::Convert>,
    tiles: Option<tile_ground::Placed>,
    patches: Option<patch_ground::Placed>,
    materials: Option<material_ground::GroundMaterials>,
    tile_look: Option<tile_look::Look>,
    tile_features: Option<tile_features::Placed>,
    rooms: Option<room_ground::Rooms>,
    protected_ground: Option<protected_ground::Painted>,
    without_vents: Option<features::WithoutVents>,
    out_dir: String,
    run_id: String,
    on_log: Channel<LogLine>,
) -> Result<CliResult, ()> {
    let bin = match sidecar_path(&app, "mapcompile") {
        Some(b) => b,
        None => return Ok(CliResult::err(missing("mapcompile"))),
    };
    let out_dir = PathBuf::from(&out_dir);
    if let Err(e) = coilbox_portable::refuse_read_only(&out_dir) {
        return Ok(CliResult::err(e));
    }
    let style = tile_features.as_ref().map(|placed| placed.style);
    let pieces = indoor_pieces::Shipped::find(&app, style.unwrap_or_default());
    let suffix = opts.out_suffix.clone();
    let reg = reg.inner().clone();
    let cwd = out_dir.clone();
    let cancel = Cancel::default();
    let run = run_id.clone();
    flags.lock().unwrap().insert(run.clone(), cancel.0.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let made = Made {
            metal_image,
            vent_mark,
            height_convert,
            tiles,
            patches,
            materials,
            look: tile_look,
            rooms,
        };
        let has_rooms = made.rooms.as_ref().is_some_and(|rooms| !rooms.is_empty());
        let rooms = made.rooms.clone().filter(|_| has_rooms);
        // Read first, so that a square that cannot be read stops the compile.
        let painted = protected_ground.unwrap_or_default().read()?;
        let wants_smooth = opts.smooth;
        let opts = prepare(opts, made, &cwd, &cancel)?;
        if wants_smooth && !opts.smooth {
            let _ = on_log.send(LogLine {
                stream: "err".into(),
                line: "-smooth was left out, because it blurs the walls of rooms.".into(),
                replaces: false,
            });
        }
        let own = [mapinfo_write::SHINE, mapinfo_write::GLOW];
        let own = own.iter().filter(|_| has_rooms);
        for name in own.filter_map(|made| made.replaced_by(&cwd)) {
            let _ = on_log.send(LogLine {
                stream: "err".into(),
                line: format!("mapinfo.lua names {name}, so the rooms have none of theirs."),
                replaces: false,
            });
        }
        let root = archive::archive_root(&cwd);
        tile_features::write(root, tile_features.as_ref(), &pieces)?;
        let features = tile_features.map_or_else(Vec::new, |placed| placed.names);
        for line in room_walls::write(root, rooms.as_ref(), &features)? {
            let stream = "err".into();
            let _ = on_log.send(LogLine {
                stream,
                line,
                replaces: false,
            });
        }
        let (opts, vents_left) = features::leave_vents(opts, root, without_vents.as_ref())?;
        let args = build_compile_args(&opts);
        let log = on_log.clone();
        let done = run_blocking(bin, args, Some(cwd.clone()), run_id, reg, on_log, &cancel)?;
        if done.0.success() && cwd.join(format!("{}.smf", opts.out_suffix)).exists() {
            // The map is built, so a picture that cannot be written is said in
            // the output rather than failing the compile.
            if let Err(e) = minimap::write_lobby_pictures(&opts, &cwd) {
                let _ = log.send(LogLine {
                    stream: "err".into(),
                    line: format!("The lobby pictures were not written: {e}"),
                    replaces: false,
                });
            }
            let is_protected = |x, z| {
                painted.has(x, z) || rooms.as_ref().is_some_and(|rooms| rooms.makes_ground(x, z))
            };
            let has_doors = rooms.as_ref().is_some_and(room_walls::has_doors);
            let said =
                match protected_ground::write(&cwd, &opts.out_suffix, is_protected, has_doors) {
                    Ok(left) => left,
                    Err(e) => Some(format!("The ground is not protected: {e}")),
                };
            if let Some(line) = said {
                let stream = "err".into();
                let _ = log.send(LogLine {
                    stream,
                    line,
                    replaces: false,
                });
            }
        }
        Ok::<_, String>((done.0, vents_left))
    })
    .await;
    flags.lock().unwrap().remove(&run);

    Ok(match result {
        Ok(Ok((status, vents_left))) => {
            let smf = out_dir.join(format!("{suffix}.smf"));
            if status.success() && smf.exists() {
                CliResult::ok(json!({
                    "smfPath": smf.to_string_lossy(),
                    "outSuffix": suffix,
                    "ventsLeft": vents_left,
                }))
            } else if status.success() {
                CliResult::err(format!(
                    "mapcompile finished but {} was not written",
                    smf.display()
                ))
            } else {
                CliResult::err(match status.code() {
                    Some(c) => format!("mapcompile exited with code {c}"),
                    None => "mapcompile was terminated".into(),
                })
            }
        }
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("compile task failed: {e}")),
    })
}

/// `mc_read_teams` — the start positions in `<outDir>/mapinfo.lua`, one slot per
/// team in team order (`null` for a team with none). Empty when there is no file
/// or it has no teams. Returns `{ teams }`.
#[tauri::command]
async fn mc_read_teams(out_dir: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        mapinfo_write::read_teams(Path::new(&out_dir))
    })
    .await
    {
        Ok(Ok(teams)) => CliResult::ok(json!({
            "teams": teams
                .iter()
                .map(|t| t.map(|p| json!({ "x": p.x, "z": p.z })))
                .collect::<Vec<_>>(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mapinfo task failed: {e}")),
    }
}

/// `mc_read_mapinfo_form` — every value the Compile page's form can write that
/// `dir`'s `mapinfo.lua`, or its parent's, sets. Returns `{ form }`, with a null
/// `form` when neither folder has the file.
#[tauri::command]
async fn mc_read_mapinfo_form(dir: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || mapinfo_read::read_form(Path::new(&dir)))
        .await
    {
        Ok(Ok(form)) => CliResult::ok(json!({ "form": form })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mapinfo task failed: {e}")),
    }
}

/// `mc_read_mapinfo_settings` reads the settings at `paths`, and the `custom`
/// entries, of the `mapinfo.lua` a write into `dir` starts from. Returns
/// `{ settings }`.
#[tauri::command]
async fn mc_read_mapinfo_settings(
    dir: String,
    seed_from: Option<String>,
    paths: Vec<Vec<String>>,
) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        mapinfo_settings::read(Path::new(&dir), seed_from.as_deref(), &paths)
    })
    .await
    {
        Ok(Ok(settings)) => CliResult::ok(json!({ "settings": settings })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mapinfo task failed: {e}")),
    }
}

/// `mc_write_mapinfo` — write `<outDir>/mapinfo.lua` for a map `mc_compile` just
/// built. Creates the file, or patches the one already there so every field the
/// page does not own survives. Returns `{ path, created, changed }`.
#[tauri::command]
async fn mc_write_mapinfo(opts: mapinfo_write::WriteOpts) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&opts.out_dir)) {
        return CliResult::err(e);
    }
    match tauri::async_runtime::spawn_blocking(move || mapinfo_write::write(&opts)).await {
        Ok(Ok(w)) => CliResult::ok(json!({
            "path": w.path.to_string_lossy(),
            "created": w.created,
            "changed": w.changed,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mapinfo task failed: {e}")),
    }
}

/// `mc_write_skybox` writes a generated sky into a compiled map as
/// `generated_sky.dds` in the map's `maps/` folder and sets `atmosphere.skyBox` in its
/// `mapinfo.lua`. `jpeg` is the bytes of a flat picture of it. Returns `{ path, mapinfoChanged }`.
#[tauri::command]
async fn mc_write_skybox(out_dir: String, jpeg: Vec<u8>) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&out_dir)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        mapinfo_write::write_skybox(Path::new(&out_dir), &jpeg)
    })
    .await;
    match result {
        Ok(Ok(w)) => CliResult::ok(json!({
            "path": w.path.to_string_lossy(),
            "mapinfoChanged": w.mapinfo_changed,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("skybox task failed: {e}")),
    }
}

/// `mc_write_minimap` saves a minimap drawn from the 3D view in the project's
/// folder. `png` is the picture's bytes. Returns `{ path }`.
#[tauri::command]
async fn mc_write_minimap(folder: String, png: Vec<u8>) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&folder)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        minimap::write_rendered(Path::new(&folder), &png)
    })
    .await;
    match result {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("minimap task failed: {e}")),
    }
}

/// Where the DNTS textures are kept between runs, under the app data folder.
const DNTS_CACHE_SUBDIR: &str = "mapconv-dnts";

/// `mc_write_splats` generates splat detail for the map compiled as
/// `<outDir>/<outSuffix>.smf` from its heightmap (#5090), writes it into the
/// map's `maps/` folder and names it in `mapinfo.lua`. `texture` is the diffuse
/// texture the ground type is picked from, and `choices` the textures, tile
/// sizes and strengths (#6089), and the author's own whole map images (#6090),
/// each reported on `on_progress` as its conversion starts. `tiles` are the terrain tiles
/// that the map was compiled with, whose own ground detail is used (#7385), and `materials`
/// and `painted` what covers the ground and what it is painted with, whose kinds of ground
/// detail are used (#7360). `landforms` are the ramps and paths, for what those are made of
/// (#7361). `rooms` are those that it was compiled with (#7503). Returns
/// `{ files, mapinfoChanged }`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_write_splats<R: Runtime>(
    app: AppHandle<R>,
    out_dir: String,
    out_suffix: String,
    texture: Option<String>,
    choices: splat::Choices,
    tiles: Option<tile_ground::Placed>,
    materials: Option<material_ground::GroundMaterials>,
    painted: Option<splat::Painted>,
    landforms: Option<Vec<landforms::Landform>>,
    rooms: Option<room_ground::Rooms>,
    on_progress: Channel<splat::Converting>,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&out_dir)) {
        return CliResult::err(e);
    }
    let cache = match coilbox_portable::data_dir(&app) {
        Ok(d) => d.join(DNTS_CACHE_SUBDIR),
        Err(e) => return CliResult::err(e),
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        splat::write_splats(
            Path::new(&out_dir),
            &out_suffix,
            texture.as_deref().filter(|t| !t.is_empty()).map(Path::new),
            &cache,
            &choices,
            splat::Over {
                tiles: tiles.as_ref(),
                materials: materials.as_ref(),
                painted: painted.as_ref(),
                landforms: landforms.as_deref().unwrap_or_default(),
                rooms: rooms.as_ref().filter(|rooms| !rooms.is_empty()),
            },
            &|converting| {
                let _ = on_progress.send(converting);
            },
        )
    })
    .await;
    match result {
        Ok(Ok(w)) => CliResult::ok(json!({
            "files": w.files.iter().map(|f| f.to_string_lossy()).collect::<Vec<_>>(),
            "mapinfoChanged": w.mapinfo_changed,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("splat task failed: {e}")),
    }
}

/// A picture as the `data:` URL the 3D preview loads, shrunk to its size.
fn preview_url(picture: image::RgbaImage) -> Result<String, String> {
    coilbox_texture::encode_png(&coilbox_texture::fit_for_preview(picture))
        .map(|png| coilbox_texture::png_data_url(&png))
        .ok_or_else(|| "could not encode the picture".to_string())
}

/// `mc_ground_textures` reads what the Ground detail section holds for the 3D
/// preview (#6089), writing nothing into the map. Returns `{ layers, closeUp,
/// foreign }`: each texture as `{ url }` or `{ error }`, the close up texture
/// the same or null, and the splat textures of the map's own that
/// `mc_write_splats` would refuse to replace. `materials` are as it takes them.
#[tauri::command]
async fn mc_ground_textures<R: Runtime>(
    app: AppHandle<R>,
    out_dir: String,
    texture: Option<String>,
    choices: splat::Choices,
    materials: Option<material_ground::GroundMaterials>,
) -> CliResult {
    let cache = match coilbox_portable::data_dir(&app) {
        Ok(d) => d.join(DNTS_CACHE_SUBDIR),
        Err(e) => return CliResult::err(e),
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        let answer = |url: Result<String, String>| match url {
            Ok(url) => json!({ "url": url }),
            Err(error) => json!({ "error": error }),
        };
        let texture = texture.as_deref().filter(|t| !t.is_empty());
        let ground = splat::ground_for(texture.map(Path::new), materials.as_ref());
        let layers: Vec<_> = choices
            .layers
            .iter()
            .map(|layer| {
                answer(match layer.texture.dnts(ground) {
                    Some(kind) => {
                        splat::dnts_png(kind, &cache).map(|png| coilbox_texture::png_data_url(&png))
                    }
                    None if layer.file.is_empty() => Err(String::new()),
                    None => splat::own_dnts(Path::new(&layer.file)).and_then(preview_url),
                })
            })
            .collect();
        let close_up = (!choices.close_up.is_empty()).then(|| {
            answer(splat::own_picture(Path::new(&choices.close_up)).and_then(preview_url))
        });
        let foreign = if out_dir.is_empty() {
            Vec::new()
        } else {
            splat::foreign_splats(Path::new(&out_dir))
        };
        json!({ "layers": layers, "closeUp": close_up, "foreign": foreign })
    })
    .await;
    match result {
        Ok(v) => CliResult::ok(v),
        Err(e) => CliResult::err(format!("ground texture task failed: {e}")),
    }
}

/// `mc_ground_weights` makes the splat distribution and detail normal map
/// `mc_write_splats` would, from the heightmap picture, for the 3D preview. `tiles` are
/// those that the picture was made with, and `materials`, `painted` and `landforms` are as it
/// takes them. `textures` are the author's choices of the four, for the ones that are not coilbox's.
/// Returns `{ distribution, detailNormals }` as `data:` URLs.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_ground_weights(
    heightmap: String,
    min_height: f64,
    max_height: f64,
    tiles: Option<tile_ground::Placed>,
    materials: Option<material_ground::GroundMaterials>,
    painted: Option<splat::Painted>,
    landforms: Option<Vec<landforms::Landform>>,
    textures: [splat::Source; 4],
) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        let map = splat::picture_heights(Path::new(&heightmap), min_height, max_height)?;
        if map.w < 2 || map.h < 2 {
            return Err(format!("{heightmap} is too small to be a heightmap"));
        }
        let over = splat::Over {
            tiles: tiles.as_ref(),
            materials: materials.as_ref(),
            painted: painted.as_ref(),
            landforms: landforms.as_deref().unwrap_or_default(),
            rooms: None,
        };
        let mut distribution = splat::distribution(&map, over)?;
        let rocks = splat::rocks(textures);
        let per = splat::detail_density(&map);
        let normals = splat::detail_normals(&map, &distribution, per, rocks);
        splat::thin_on_steep(&mut distribution, &map, rocks);
        Ok::<_, String>(json!({
            "detailNormals": preview_url(normals)?,
            "distribution": preview_url(distribution)?,
        }))
    })
    .await;
    match result {
        Ok(Ok(v)) => CliResult::ok(v),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("ground weights task failed: {e}")),
    }
}

/// The run id of [`mc_room_ground`]. Only the last request is drawn to its end.
const ROOM_GROUND: &str = "room-ground";

/// That of [`mc_room_heights`], which holds in the same way.
const ROOM_HEIGHTS: &str = "room-heights";

/// Starts a request that stops the last one with the same `id`.
fn start_last(flags: &CancelFlags, id: &str) -> Cancel {
    let own = Cancel::default();
    let last = flags.lock().unwrap().insert(id.into(), own.0.clone());
    if let Some(last) = last {
        last.store(true, Ordering::SeqCst);
    }
    own
}

/// Forgets a request of [`start_last`], unless a newer one is in its place.
fn end_last(flags: &CancelFlags, id: &str, own: &Arc<AtomicBool>) {
    let mut flags = flags.lock().unwrap();
    if flags.get(id).is_some_and(|now| Arc::ptr_eq(now, own)) {
        flags.remove(id);
    }
}

/// `mc_room_ground` draws the ground of `rooms` as a compile would, for the 3D view of a map of
/// `width` by `height` elmos, and writes nothing. A new request stops the one before it. Returns
/// `{ ground }`, which is null without rooms and `{ colour, light, surface, relief, lower }` otherwise.
/// The first four are `data:` URLs, and `light` is null where nothing gives any. `lower` has the
/// outline and the height of each lower deck, which hangs on `lowest`, the height of the lowest land.
#[tauri::command]
async fn mc_room_ground(
    flags: State<'_, CancelFlags>,
    rooms: Option<room_ground::Rooms>,
    width: u32,
    height: u32,
    lowest: Option<f64>,
) -> Result<CliResult, ()> {
    let cancel = start_last(&flags, ROOM_GROUND);
    let own = cancel.0.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let Some(mut rooms) = rooms.filter(|rooms| !rooms.is_empty()) else {
            return Ok(json!({ "ground": null }));
        };
        rooms.lowest = lowest;
        let size = (width, height);
        rooms.check(size)?;
        let shown = room_ground::textures::shown(&rooms, size, &cancel)?;
        let pictures = [
            Some(shown.colour),
            shown.light,
            Some(shown.surface),
            Some(shown.relief),
        ];
        let mut urls = Vec::new();
        for picture in pictures {
            cancel.check()?;
            urls.push(picture.map(preview_url).transpose()?);
        }
        let [colour, light, surface, relief] = [0, 1, 2, 3].map(|n| urls[n].take());
        Ok::<_, String>(json!({
            "ground": {
                "colour": colour, "light": light, "surface": surface, "relief": relief,
                "lower": shown.lower,
            },
        }))
    })
    .await;
    end_last(&flags, ROOM_GROUND, &own);
    Ok(match result {
        Ok(Ok(v)) => CliResult::ok(v),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("room ground task failed: {e}")),
    })
}

/// `mc_room_heights` answers the heights that a compile would write for a map of `width` by
/// `height` elmos with `rooms` on it, and writes nothing. `heights` is base64 of the little-endian
/// words of its land without them, one per 8 elmos, on the range from `min_height` to `max_height`.
/// A new request stops the one before it. Returns `{ heights, minHeight, maxHeight }` in the same
/// form, with a wider range where the rooms do not fit in that of the land.
#[tauri::command]
async fn mc_room_heights(
    flags: State<'_, CancelFlags>,
    rooms: room_ground::Rooms,
    width: u32,
    height: u32,
    heights: String,
    min_height: f64,
    max_height: f64,
) -> Result<CliResult, ()> {
    let cancel = start_last(&flags, ROOM_HEIGHTS);
    let own = cancel.0.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(heights)
            .map_err(|e| format!("could not read the heights of the land: {e}"))?;
        let words = bytes.as_chunks::<2>().0.iter();
        let words = words.map(|&word| u16::from_le_bytes(word)).collect();
        let (size, range) = ((width, height), (min_height, max_height));
        let made = room_ground::heights_with(rooms, size, words, range, &cancel)?;
        let bytes: Vec<u8> = made.words.iter().flat_map(|w| w.to_le_bytes()).collect();
        Ok::<_, String>(json!({
            "heights": base64_encode(&bytes),
            "minHeight": made.range.0,
            "maxHeight": made.range.1,
        }))
    })
    .await;
    end_last(&flags, ROOM_HEIGHTS, &own);
    Ok(match result {
        Ok(Ok(v)) => CliResult::ok(v),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("room heights task failed: {e}")),
    })
}

/// `mc_package_map` writes `<outDir>/<outSuffix>.sdz`, or `.sd7` when `format`
/// asks for it, from a finished compile and the `mapinfo.lua` beside it. Returns
/// `{ path, files }`.
#[tauri::command]
async fn mc_package_map(
    out_dir: String,
    out_suffix: String,
    format: Option<archive::Format>,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&out_dir)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        archive::pack_map(Path::new(&out_dir), &out_suffix, format.unwrap_or_default())
    })
    .await;
    match result {
        Ok(Ok(p)) => CliResult::ok(json!({
            "path": p.path.to_string_lossy(),
            "files": p.files,
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("package task failed: {e}")),
    }
}

/// `mc_inspect_project` reads what the problems list needs from disk: image
/// sizes, the `mapinfo.lua`, a mirrored metal map and long feature names.
#[tauri::command]
async fn mc_inspect_project(opts: inspect::InspectOpts) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || inspect::inspect(&opts)).await;
    match result {
        Ok(found) => CliResult::ok(json!(found)),
        Err(e) => CliResult::err(format!("inspect task failed: {e}")),
    }
}

/// `mc_package_list` answers what `mc_package_map` would pack, without writing
/// anything. Returns `{ files, missing, compiled }`.
#[tauri::command]
async fn mc_package_list(out_dir: String, out_suffix: String) -> CliResult {
    files_result(
        tauri::async_runtime::spawn_blocking(move || files::list(Path::new(&out_dir), &out_suffix))
            .await,
    )
}

/// `mc_package_add` copies `sources` into `folder` under the root of the map
/// that compiles into `out_dir`. Returns `{ added, existing, needsHandlers }`.
/// When a file is already there and `replace` is not set, nothing is copied.
#[tauri::command]
async fn mc_package_add(
    out_dir: String,
    folder: String,
    sources: Vec<PathBuf>,
    replace: bool,
) -> CliResult {
    files_result(
        tauri::async_runtime::spawn_blocking(move || {
            files::add(Path::new(&out_dir), &folder, &sources, replace)
        })
        .await,
    )
}

/// `mc_package_remove` deletes the file at `path` in the package from the map's
/// root, when it is in a folder files can be added to. Returns `{ removed }`.
#[tauri::command]
async fn mc_package_remove(out_dir: String, path: String) -> CliResult {
    files_result(
        tauri::async_runtime::spawn_blocking(move || {
            files::remove(Path::new(&out_dir), &path).map(|()| json!({ "removed": true }))
        })
        .await,
    )
}

fn files_result<T: serde::Serialize>(done: Result<Result<T, String>, tauri::Error>) -> CliResult {
    match done {
        Ok(Ok(answer)) => match serde_json::to_value(answer) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not answer with the files: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("files task failed: {e}")),
    }
}

/// `mc_write_gadget_handler` writes the two files the engine needs to run the
/// gadgets of the map that compiles into `out_dir`. Same answer as the placer.
#[tauri::command]
async fn mc_write_gadget_handler(out_dir: String) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            placer::write_handlers(archive::archive_root(Path::new(&out_dir)))
        })
        .await,
    )
}

/// `mc_read_map_doc` reads `<folder>/coilbox-map.json`, what an author placed on
/// the map. Returns `{ text }`, null when the project has no file yet.
#[tauri::command]
async fn mc_read_map_doc(folder: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || map_doc::read(Path::new(&folder))).await {
        Ok(Ok(text)) => CliResult::ok(json!({ "text": text })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map document task failed: {e}")),
    }
}

/// `mc_write_map_doc` replaces `<folder>/coilbox-map.json` with `text`, through
/// a `.tmp` file and a rename. Returns `{ path }`.
#[tauri::command]
async fn mc_write_map_doc(folder: String, text: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || map_doc::write(Path::new(&folder), &text))
        .await
    {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map document task failed: {e}")),
    }
}

/// `mc_read_metal_layout` runs `mapconfig/map_metal_layout.lua` under the map's
/// root and returns `{ spots }`, each `{ x, z, metal }` in elmos. Empty when the project
/// has no such file.
#[tauri::command]
async fn mc_read_metal_layout(folder: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || metal_layout::read(Path::new(&folder))).await
    {
        Ok(Ok(spots)) => CliResult::ok(json!({ "spots": spots })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("metal layout task failed: {e}")),
    }
}

/// `mc_write_metal_layout` writes the placed spots as
/// `mapconfig/map_metal_layout.lua` under the map's root. With no spots it
/// removes the file coilbox wrote. An author's own file is never overwritten,
/// and its spots come back in `spots`.
#[tauri::command]
async fn mc_write_metal_layout(out_dir: String, spots: Vec<metal_layout::LayoutSpot>) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        metal_layout::write(archive::archive_root(Path::new(&out_dir)), &spots)
    })
    .await
    {
        Ok(Ok(written)) => match serde_json::to_value(written) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not answer with the metal layout: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("metal layout task failed: {e}")),
    }
}

/// `mc_remove_metal_layout` removes the file `mc_write_metal_layout` wrote, and
/// no other.
#[tauri::command]
async fn mc_remove_metal_layout(out_dir: String) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            metal_layout::clear(archive::archive_root(Path::new(&out_dir)))
        })
        .await,
    )
}

/// Run `work` off the main thread and answer what it returns as JSON.
async fn blocking_json<T: serde::Serialize + Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> CliResult {
    let done = tauri::async_runtime::spawn_blocking(work).await;
    match done
        .map_err(|e| e.to_string())
        .and_then(|r| r)
        .and_then(|value| serde_json::to_value(value).map_err(|e| e.to_string()))
    {
        Ok(value) => CliResult::ok(value),
        Err(e) => CliResult::err(e),
    }
}

/// `mc_read_custom_features` reads the map's own feature definitions, those that came
/// with its terrain tiles, and the models they name (`custom_features::Project`). With a
/// style in `pieces`, those of indoor maps too, in that style.
#[tauri::command]
async fn mc_read_custom_features<R: Runtime>(
    app: AppHandle<R>,
    folder: String,
    pieces: Option<room_ground::Style>,
) -> CliResult {
    let Some(cache) = tauri_plugin_coilbox_unitsync::model_texture_dir(&app) else {
        return CliResult::err("no cache folder for model textures".to_string());
    };
    let Some(thumbs) = thumb_cache_dir(&app) else {
        return CliResult::err("no cache folder for models".to_string());
    };
    let pieces = pieces.map(|style| indoor_pieces::Shipped::find(&app, style));
    blocking_json(move || {
        let folder = Path::new(&folder);
        Ok(custom_features::read(
            folder,
            &cache,
            &thumbs,
            pieces.as_ref(),
        ))
    })
    .await
}

/// `mc_inspect_feature_model` answers what a picked `.s3o` asks for.
#[tauri::command]
async fn mc_inspect_feature_model(folder: String, model: String) -> CliResult {
    blocking_json(move || custom_features::inspect(Path::new(&folder), Path::new(&model))).await
}

/// `mc_texture_has_alpha` answers whether the image has an alpha channel, or
/// null when it cannot be told.
#[tauri::command]
async fn mc_texture_has_alpha(path: String) -> CliResult {
    blocking_json(move || Ok(custom_features::has_alpha(Path::new(&path)))).await
}

/// `mc_save_custom_feature` writes a feature of the author's own into the map
/// and answers its name.
#[tauri::command]
async fn mc_save_custom_feature(
    folder: String,
    feature: custom_features::Request,
    game_names: Vec<String>,
) -> CliResult {
    blocking_json(move || custom_features::save(Path::new(&folder), &feature, &game_names)).await
}

/// `mc_read_features` reads the features a project places: the features file
/// from the Source maps section, then `mapconfig/featureplacer/config.lua` under
/// the map's root.
/// Returns `{ features, errors }`, each feature shaped like `PlacedFeature`.
/// `features_file` is empty for none, and a file that is not there places none.
#[tauri::command]
async fn mc_read_features(folder: String, features_file: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        features::read(Path::new(&folder), &features_file)
    })
    .await
    {
        Ok(read) => match serde_json::to_value(read) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not answer with the features: {e}")),
        },
        Err(e) => CliResult::err(format!("features task failed: {e}")),
    }
}

/// `mc_import_features` reads feature placements from another tool's files.
/// `source` is `featureMap` (PyMapConv's feature map at `path` with its feature
/// list at `list_path`, on a map whose texture is `texture_width` by
/// `texture_height`), `placement` (a PyMapConv feature placement file) or
/// `springboard` (a `model.lua`). Returns
/// `{ features, skippedLines, skippedPixels, errors, grass }`, each feature
/// `{ name, x, z, rot }` in the document's degrees, `rot` null for an angle to
/// draw at random.
#[tauri::command]
async fn mc_import_features(
    source: String,
    path: String,
    list_path: Option<String>,
    texture_width: Option<u32>,
    texture_height: Option<u32>,
) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || match source.as_str() {
        "featureMap" => feature_import::feature_map(
            Path::new(&path),
            Path::new(&list_path.unwrap_or_default()),
            texture_width.unwrap_or_default(),
            texture_height.unwrap_or_default(),
        ),
        "placement" => feature_import::placement_file(Path::new(&path)),
        "springboard" => feature_import::springboard(Path::new(&path)),
        other => Err(format!("no feature import called {other}")),
    })
    .await
    {
        Ok(Ok(read)) => match serde_json::to_value(read) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not answer with the features: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("import task failed: {e}")),
    }
}

/// `mc_write_grass_map` writes `<folder>/coilbox-grass.png` from the blue
/// channel of the PyMapConv feature map at `feature_map`. Returns `{ path }`.
#[tauri::command]
async fn mc_write_grass_map(folder: String, feature_map: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        feature_import::write_grass(Path::new(&folder), Path::new(&feature_map))
    })
    .await
    {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("grass task failed: {e}")),
    }
}

/// `mc_write_grass_cells` writes `<folder>/coilbox-grass.png`, `width` by
/// `height` pixels, with grass at each of `cells`. Returns `{ path }`.
#[tauri::command]
async fn mc_write_grass_cells(
    folder: String,
    width: u32,
    height: u32,
    cells: Vec<(u32, u32)>,
) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        feature_import::write_grass_cells(Path::new(&folder), width, height, &cells)
    })
    .await
    {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("grass task failed: {e}")),
    }
}

/// `mc_write_features` writes `<folder>/coilbox-features.txt` from the features
/// in `coilbox-map.json`, for Compile to pass to `mapcompile` as `-features`.
/// Each feature is `{ name, x, z, rot }`, `rot` in the document's degrees.
/// Returns `{ path }`. A name over 31 characters is an error that names it, and
/// no file is written.
#[tauri::command]
async fn mc_write_features(folder: String, features: Vec<features::Authored>) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        features::write_file(Path::new(&folder), &features)
    })
    .await
    {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("features task failed: {e}")),
    }
}

/// `mc_write_feature_placer` writes the placed features as Lua that places them
/// when a match starts, under the root of the map that compiles into `out_dir`.
/// Each feature is `{ name, x, z, rot }`, `rot` in the document's degrees.
/// Returns `{ written, removed, kept }`, `kept` saying why nothing was written
/// when an author's file is in the way.
#[tauri::command]
async fn mc_write_feature_placer(out_dir: String, features: Vec<features::Authored>) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            placer::write(archive::archive_root(Path::new(&out_dir)), &features)
        })
        .await,
    )
}

/// `mc_remove_feature_placer` removes the files `mc_write_feature_placer` wrote,
/// for a project that writes its features another way. Same answer.
#[tauri::command]
async fn mc_remove_feature_placer(out_dir: String) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            placer::clear(archive::archive_root(Path::new(&out_dir)))
        })
        .await,
    )
}

/// `mc_read_start_boxes` reads the boxes in `mapconfig/map_startboxes.lua`
/// under the root of the map that compiles into `out_dir`. `map_size_x` and
/// `map_size_z` are the map's size in elmos, which the file may read. `boxes` is
/// null when the map has no such file.
#[tauri::command]
async fn mc_read_start_boxes(
    out_dir: String,
    map_name: String,
    map_size_x: f64,
    map_size_z: f64,
) -> CliResult {
    let game = coilbox_startboxes::GameConstants {
        map_name,
        map_size_x,
        map_size_z,
    };
    match tauri::async_runtime::spawn_blocking(move || {
        start_boxes::read(archive::archive_root(Path::new(&out_dir)), &game)
    })
    .await
    {
        Ok(Ok(boxes)) => CliResult::ok(serde_json::json!({ "boxes": boxes })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("start box task failed: {e}")),
    }
}

/// `mc_write_start_boxes` writes the drawn boxes as
/// `mapconfig/map_startboxes.lua` under the map's root. With no boxes it removes
/// the file coilbox wrote. An author's own file is never overwritten.
#[tauri::command]
async fn mc_write_start_boxes(out_dir: String, boxes: Vec<start_boxes::Authored>) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            start_boxes::write(archive::archive_root(Path::new(&out_dir)), &boxes)
        })
        .await,
    )
}

/// `mc_remove_start_boxes` removes the file `mc_write_start_boxes` wrote, and
/// no other.
#[tauri::command]
async fn mc_remove_start_boxes(out_dir: String) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            start_boxes::clear(archive::archive_root(Path::new(&out_dir)))
        })
        .await,
    )
}

/// `mc_read_map_options` reads `mapoptions.lua` at the root of the map that
/// compiles into `out_dir`. `file` is null when the map has no such file.
#[tauri::command]
async fn mc_read_map_options(out_dir: String) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        map_options::read(archive::archive_root(Path::new(&out_dir)))
    })
    .await
    {
        Ok(Ok(file)) => CliResult::ok(serde_json::json!({ "file": file })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map options task failed: {e}")),
    }
}

/// `mc_write_map_options` writes `options` as `mapoptions.lua` at the map's
/// root. With no options it removes the file coilbox wrote. An author's own file
/// is only overwritten with `take_over`.
#[tauri::command]
async fn mc_write_map_options(
    out_dir: String,
    options: Vec<map_options::MapOption>,
    take_over: bool,
) -> CliResult {
    placer_result(
        tauri::async_runtime::spawn_blocking(move || {
            map_options::write(
                archive::archive_root(Path::new(&out_dir)),
                &options,
                take_over,
            )
        })
        .await,
    )
}

/// `mc_read_overlays` runs the files in `mapconfig/overlays` under the root of the
/// map that compiles into `out_dir`, and returns `{ files }` (`overlays::Found`), each
/// with its digest and, if it is as coilbox wrote it, the project and overlay it is from.
#[tauri::command]
async fn mc_read_overlays(out_dir: String) -> CliResult {
    blocking_json(move || {
        overlays::read(archive::archive_root(Path::new(&out_dir)))
            .map(|files| json!({ "files": files }))
    })
    .await
}

/// `mc_write_overlays` writes each overlay as `mapconfig/overlays/<key>.lua` under
/// the map's root, and then removes the files in `removed`. A file that is there is only
/// replaced or removed while it has the digest sent for it. `project` is the id that the
/// files name as theirs. The answer names the overlays that were not written.
#[tauri::command]
async fn mc_write_overlays(
    out_dir: String,
    project: String,
    overlays: Vec<overlays::Overlay>,
    removed: Vec<overlays::Removal>,
) -> CliResult {
    blocking_json(move || {
        overlays::write(
            archive::archive_root(Path::new(&out_dir)),
            &project,
            &overlays,
            &removed,
        )
    })
    .await
}

fn placer_result(done: Result<Result<placer::Placement, String>, tauri::Error>) -> CliResult {
    match done {
        Ok(Ok(placement)) => match serde_json::to_value(placement) {
            Ok(value) => CliResult::ok(value),
            Err(e) => CliResult::err(format!("could not answer with the feature placer: {e}")),
        },
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("feature placer task failed: {e}")),
    }
}

/// `mc_can_make_project` answers `{ can }`, whether `parent` is a folder that a new
/// project can go in, so New project does not suggest one that it would refuse.
#[tauri::command]
async fn mc_can_make_project(parent: PathBuf) -> CliResult {
    CliResult::ok(json!({ "can": can_make_project(&parent) }))
}

fn can_make_project(parent: &Path) -> bool {
    (parent.is_dir() || project::is_new_projects_folder(parent))
        && coilbox_portable::refuse_read_only(parent).is_ok()
}

/// `mc_projects_folder` answers `{ path }`, the folder that New project starts with, or null
/// where there is no folder to put it in. It is in the author's Documents, or beside a
/// portable coilbox. It is made with the first project in it, and not here.
#[tauri::command]
async fn mc_projects_folder<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let around = if coilbox_portable::is_portable() {
        coilbox_portable::app_dir()
    } else {
        app.path().document_dir().ok()
    };
    CliResult::ok(json!({ "path": around.map(|dir| dir.join(project::PROJECTS_FOLDER)) }))
}

/// `mc_create_project` starts a new map: it makes `<parent>/<name>` and copies
/// `texture` into it, and `heightmap` if there is one. Returns
/// `{ folder, texture, heightmap }`, which are the copies.
#[tauri::command]
async fn mc_create_project(
    parent: String,
    name: String,
    texture: String,
    heightmap: Option<PathBuf>,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&parent)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        project::create_project(
            Path::new(&parent),
            &name,
            Path::new(&texture),
            heightmap.as_deref(),
        )
    })
    .await;
    match result {
        Ok(Ok(c)) => CliResult::ok(json!({
            "folder": c.folder.to_string_lossy(),
            "texture": c.texture.to_string_lossy(),
            "heightmap": c.heightmap.map(|path| path.to_string_lossy().into_owned()),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("project task failed: {e}")),
    }
}

/// `mc_create_generated_project` starts a map from generated land: it makes
/// `<parent>/<name>` and writes its ground picture and 16-bit heightmap into
/// it. `heights` is base64 of little-endian words, one per 8 elmos, and
/// `picture` base64 of the generator's `side` by `side` RGBA picture. Returns
/// `{ folder, texture, heightmap }`.
#[tauri::command]
async fn mc_create_generated_project(
    parent: String,
    name: String,
    width: u32,
    height: u32,
    heights: String,
    picture: String,
    side: u32,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&parent)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        // A very large map's heights may be more than there is memory for.
        let decode = |text: &str| {
            let mut bytes = Vec::new();
            bytes
                .try_reserve_exact(base64::decoded_len_estimate(text.len()))
                .map_err(|_| "there is not enough memory for a map this size".to_string())?;
            base64::engine::general_purpose::STANDARD
                .decode_vec(text, &mut bytes)
                .map_err(|e| format!("could not read the generated land: {e}"))?;
            Ok::<_, String>(bytes)
        };
        let (heights, rgba) = (decode(&heights)?, decode(&picture)?);
        let picture = project::Picture { rgba: &rgba, side };
        project::create_generated_project(
            Path::new(&parent),
            &name,
            width,
            height,
            &heights,
            picture,
        )
    })
    .await;
    match result {
        Ok(Ok(made)) => CliResult::ok(json!({
            "folder": made.folder.to_string_lossy(),
            "texture": made.texture.to_string_lossy(),
            "heightmap": made.heightmap.to_string_lossy(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("project task failed: {e}")),
    }
}

/// `mc_list_ta_maps` lists the maps of the Total Annihilation or TA: Kingdoms
/// folder `folder` (#6437, #6441), with their minimaps in the thumbnail cache.
/// Where the folder holds only maps, the first of `games` that has the game they
/// are for is answered as `game`, for the other two commands (#6562).
#[tauri::command]
async fn mc_list_ta_maps<R: Runtime>(
    app: AppHandle<R>,
    folder: String,
    games: Vec<PathBuf>,
) -> CliResult {
    let cache = thumb_cache_dir(&app);
    let result = tauri::async_runtime::spawn_blocking(move || {
        let folder = Path::new(&folder);
        let game = ta_import::game_for(folder, &games)?;
        let game = game.as_deref();
        ta_import::list(ta_import::Source { folder, game }, cache.as_deref())
    })
    .await;
    match result {
        Ok(Ok(listing)) => CliResult::ok(json!(listing)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map list task failed: {e}")),
    }
}

/// `mc_ta_scenery` answers the trees, rocks and other scenery of a Total
/// Annihilation map (#6439), placed as `mc_import_ta_map` with the same `fit`
/// would place them.
#[tauri::command]
async fn mc_ta_scenery(
    folder: String,
    game: Option<PathBuf>,
    map: String,
    archive: Option<String>,
    fit: ta_fit::Fit,
) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        let from = ta_import::Source {
            folder: Path::new(&folder),
            game: game.as_deref(),
        };
        ta_import::scenery(from, &map, archive.as_deref(), fit)
    })
    .await
    {
        Ok(Ok(found)) => CliResult::ok(json!(found)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("scenery task failed: {e}")),
    }
}

/// `mc_import_ta_map` starts a map from one in a Total Annihilation or TA:
/// Kingdoms folder (#6437, #6441): it makes `<parent>/<name>` and writes the
/// map's corrected ground into it. `map` and `archive` are a map's `path` and
/// `archive` as `mc_list_ta_maps` gave them. `models` are the features to make
/// of TA's own models, by their `own` in `mc_ta_scenery`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_import_ta_map(
    parent: String,
    name: String,
    folder: String,
    game: Option<PathBuf>,
    map: String,
    archive: Option<String>,
    fit: ta_fit::Fit,
    models: Vec<String>,
    on_progress: Channel<ta_import::Progress>,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&parent)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let from = ta_import::Source {
            folder: Path::new(&folder),
            game: game.as_deref(),
        };
        ta_import::import(
            Path::new(&parent),
            &name,
            from,
            &map,
            archive.as_deref(),
            fit,
            &models,
            &|p| {
                let _ = on_progress.send(p);
            },
        )
    })
    .await;
    match result {
        Ok(Ok(made)) => CliResult::ok(json!(made)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("map import task failed: {e}")),
    }
}

/// `mc_make_ta_tile_sets` makes a tile set for each world of the sections in
/// `source`, a Total Annihilation folder or a pack of sections (#6444), and installs
/// them for every project. A pack takes its colours from the first of the folders
/// `games` that has the game.
#[tauri::command]
async fn mc_make_ta_tile_sets<R: Runtime>(
    app: AppHandle<R>,
    source: PathBuf,
    games: Vec<PathBuf>,
    replace: bool,
    on_progress: Channel<ta_tiles::Progress>,
) -> CliResult {
    let sets = match tile_set::sets_dir(&app) {
        Ok(sets) => sets,
        Err(e) => return CliResult::err(e),
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        ta_tiles::make(&source, &games, &sets, replace, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await;
    match result {
        Ok(Ok(made)) => CliResult::ok(json!(made)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("tile set task failed: {e}")),
    }
}

/// Runs `work` off the main thread. `what` names it in the error for one that panics.
async fn blocking<T: Send + 'static>(
    what: &str,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(done) => done,
        Err(e) => Err(format!("{what} task failed: {e}")),
    }
}

fn answer(done: Result<serde_json::Value, String>) -> CliResult {
    match done {
        Ok(value) => CliResult::ok(value),
        Err(e) => CliResult::err(e),
    }
}

/// `mc_list_tile_sets` answers `{ sets }`, the tile sets installed for every project and
/// then those that come with coilbox, each `{ id, set }`, or
/// `{ id, error }` for one that cannot be read (#6445). Those have `bundled: true` too.
#[tauri::command]
async fn mc_list_tile_sets<R: Runtime>(app: AppHandle<R>) -> CliResult {
    answer(
        blocking("tile set", move || {
            let dir = tile_set::sets_dir(&app)?;
            let sets: Vec<_> = tile_set::list(&dir, &tile_set::bundled_dirs(&app))
                .into_iter()
                .map(|listed| {
                    let id = listed.folder.file_name().unwrap_or_default();
                    let id = id.to_string_lossy();
                    let mut out = match listed.set {
                        Ok(set) => json!({ "id": id, "set": set }),
                        Err(error) => json!({ "id": id, "error": error }),
                    };
                    if listed.bundled {
                        out["bundled"] = json!(true);
                    }
                    out
                })
                .collect();
            Ok(json!({ "sets": sets }))
        })
        .await,
    )
}

/// `mc_install_tile_set` installs the zip or folder at `source` for every project. It
/// answers `{ id, installed }`, where `installed` is false when a set with that id is
/// there and `replace` is off.
#[tauri::command]
async fn mc_install_tile_set<R: Runtime>(
    app: AppHandle<R>,
    source: PathBuf,
    replace: bool,
) -> CliResult {
    answer(
        blocking("tile set", move || {
            let dir = tile_set::sets_dir(&app)?;
            Ok(match tile_set::install(&source, &dir, replace)? {
                tile_set::Installed::Done(id) => json!({ "id": id, "installed": true }),
                tile_set::Installed::Exists(id) => json!({ "id": id, "installed": false }),
            })
        })
        .await,
    )
}

/// `mc_remove_tile_set` removes an installed set. The copies in projects stay, and so
/// does a bundled set.
#[tauri::command]
async fn mc_remove_tile_set<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    answer(
        blocking("tile set", move || {
            tile_set::remove(&tile_set::sets_dir(&app)?, &id).map(|()| json!({}))
        })
        .await,
    )
}

/// `mc_project_tiles` answers `{ sets }`, the project's own copies of tiles, each
/// `{ id, set, damaged }`, or `{ id, error }` for one that nothing can be used of.
/// `damaged` has the tiles that cannot be used, by id.
#[tauri::command]
async fn mc_project_tiles(folder: PathBuf) -> CliResult {
    answer(
        blocking("tile", move || {
            let sets: Vec<_> = tile_set::list_own(&folder)?
                .into_iter()
                .map(|(id, own)| match own {
                    Ok(own) => json!({ "id": id, "set": own.set, "damaged": own.damaged }),
                    Err(error) => json!({ "id": id, "error": error }),
                })
                .collect();
            Ok(json!({ "sets": sets }))
        })
        .await,
    )
}

/// `mc_copy_tile` copies a tile of an installed set into the project in `folder`, unless
/// it is there. It answers `{ set, tile, markPictures }`, with the tile as the project
/// has it. Its id is another one when the project holds a different tile of that id.
#[tauri::command]
async fn mc_copy_tile<R: Runtime>(
    app: AppHandle<R>,
    set: String,
    tile: String,
    folder: PathBuf,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let from = installed_set(&app, &set)?;
            let copied = tile_set::copy_to_project(&from, &tile, &folder)?;
            let own = tile_set::read_tile(copied.folder, &copied.id)?;
            Ok(json!({
                "set": own.set.id,
                "tile": own.tile(&copied.id)?,
                "markPictures": own.set.mark_pictures,
            }))
        })
        .await,
    )
}

/// The folder of an installed or bundled set, whose id comes from the webview.
fn installed_set<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<PathBuf, String> {
    tile_set::find(&tile_set::sets_dir(app)?, &tile_set::bundled_dirs(app), id)
}

/// `mc_tile_view` writes a small picture of a tile and its heights to the thumbnail
/// cache, for the 3D view and the tray to draw. The tile is from the copy in the project
/// `folder`, or from the installed set where there is none. `step` is how many elmos a
/// pixel stands for. It answers the files' names and the size of the heights, or
/// `{ damaged }` with which of the tile's pictures cannot be read.
#[tauri::command]
async fn mc_tile_view<R: Runtime>(
    app: AppHandle<R>,
    folder: Option<PathBuf>,
    set: String,
    tile: String,
    step: u32,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let (set, cache) = tile_to_read(&app, folder.as_deref(), &set, &tile)?;
            damage_or(tile_view::view(&set, set.tile(&tile)?, step, &cache))
        })
        .await,
    )
}

/// `mc_cut_tile` cuts a piece out of a map for the author to look at (#6447). It writes the
/// piece's small picture and its heights to the thumbnail cache, as `mc_tile_view` does,
/// and answers a `tile_cut::Seen`. The piece is kept in memory until `mc_forget_cut`.
#[tauri::command]
async fn mc_cut_tile<R: Runtime>(
    app: AppHandle<R>,
    cut: tile_cut::Cut,
    shape: tile_cut::Shape,
    step: u32,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let cache = thumb_cache_dir(&app)
                .ok_or_else(|| "There is no cache folder to write the tile to.".to_string())?;
            Ok(json!(tile_cut::look(&cut, &shape, step, &cache)?))
        })
        .await,
    )
}

/// `mc_save_cut_tile` puts the same piece in an installed set, or in a new one. It answers
/// `{ set, tile }`, the set's id and the tile.
#[tauri::command]
async fn mc_save_cut_tile<R: Runtime>(
    app: AppHandle<R>,
    cut: tile_cut::Cut,
    shape: tile_cut::Shape,
    wanted: tile_cut::Wanted,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let sets = tile_set::sets_dir(&app)?;
            Ok(json!(tile_cut::save(&cut, &shape, wanted, &sets)?))
        })
        .await,
    )
}

/// `mc_forget_cut` lets go of the piece that `mc_cut_tile` keeps.
#[tauri::command]
async fn mc_forget_cut() -> CliResult {
    answer(
        blocking("tile", || {
            tile_cut::forget();
            Ok(json!({}))
        })
        .await,
    )
}

/// `mc_export_tile_set` writes a zip of an installed set to `path`, which
/// `mc_install_tile_set` takes.
#[tauri::command]
async fn mc_export_tile_set<R: Runtime>(app: AppHandle<R>, id: String, path: PathBuf) -> CliResult {
    answer(
        blocking("tile set", move || {
            tile_set::export(&installed_set(&app, &id)?, &path).map(|()| json!({}))
        })
        .await,
    )
}

/// `mc_tile_edges` answers what a tile has round each of its squares, by which the joins
/// of tiles are judged, or `{ damaged }` as `mc_tile_view` does. See
/// [`tile_edges::Edges`]. The tile is the one that `mc_tile_view` would take.
#[tauri::command]
async fn mc_tile_edges<R: Runtime>(
    app: AppHandle<R>,
    folder: Option<PathBuf>,
    set: String,
    tile: String,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let (set, cache) = tile_to_read(&app, folder.as_deref(), &set, &tile)?;
            damage_or(tile_edges::edges(&set, set.tile(&tile)?, &cache))
        })
        .await,
    )
}

/// The set that has a tile, from the copy in a project or else the installed one, with its
/// files checked, and the folder of the thumbnail cache.
fn tile_to_read<R: Runtime>(
    app: &AppHandle<R>,
    project: Option<&Path>,
    set: &str,
    tile: &str,
) -> Result<(tile_set::OwnSet, PathBuf), String> {
    let cache = thumb_cache_dir(app)
        .ok_or_else(|| "There is no cache folder to write the tile to.".to_string())?;
    let from = match project {
        Some(project) => tile_set::own_set(project, set)?,
        None => installed_set(app, set)?,
    };
    let bundled = tile_set::bundled_dirs(app)
        .iter()
        .any(|dir| from.starts_with(dir));
    let mut own = tile_set::read_tile(from, tile)?;
    if bundled && project.is_none() {
        own = own.bundled_with(&app.package_info().version.to_string());
    }
    Ok((own, cache))
}

/// What was read of a tile, or `{ damaged }` with the picture that cannot be.
fn damage_or(
    read: Result<impl serde::Serialize, tile_view::Fault>,
) -> Result<serde_json::Value, String> {
    match read {
        Ok(read) => Ok(json!(read)),
        Err(tile_view::Fault::Damaged(part)) => Ok(json!({ "damaged": part })),
        Err(tile_view::Fault::Other(why)) => Err(why),
    }
}

/// `mc_write_tile_heights` writes the heights of the map with its tiles and patches to
/// `coilbox-tiles-view.png` in the project's folder, and answers
/// `{ path, minHeight, maxHeight }`. The heightmap and the range are the author's own,
/// and `width` and `height` are the map's in elmos. Without a heightmap the ground is level
/// at Min height.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_write_tile_heights(
    tiles: tile_ground::Placed,
    heightmap: Option<PathBuf>,
    width: u32,
    height: u32,
    min_height: f64,
    max_height: f64,
    noclamp: bool,
) -> CliResult {
    answer(
        blocking("tile", move || {
            let range = (min_height, max_height);
            let size = (width, height);
            let (path, (low, high)) =
                tile_ground::write_heights(&tiles, heightmap.as_deref(), size, range, noclamp)?;
            Ok(json!({ "path": path, "minHeight": low, "maxHeight": high }))
        })
        .await,
    )
}

/// `mc_create_blank_project` starts a flat map: it makes `<parent>/<name>` and
/// writes a ground picture in `colour` and a level heightmap into it. Returns
/// `{ folder, texture, heightmap }`.
#[tauri::command]
async fn mc_create_blank_project(
    parent: String,
    name: String,
    width: u32,
    height: u32,
    colour: [u8; 3],
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&parent)) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        project::create_blank_project(Path::new(&parent), &name, width, height, colour)
    })
    .await;
    match result {
        Ok(Ok(made)) => CliResult::ok(json!({
            "folder": made.folder.to_string_lossy(),
            "texture": made.texture.to_string_lossy(),
            "heightmap": made.heightmap.to_string_lossy(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("project task failed: {e}")),
    }
}

/// `mc_install_map` copies a packed `.sdz` or `.sd7` into `<rootPath>/maps/`. Returns
/// `{ installed, replaced, path }`. When an archive with that name is already
/// there and `replace` is not set, nothing is copied and `installed` is false.
#[tauri::command]
async fn mc_install_map(
    sdz_path: String,
    root_path: String,
    replace: bool,
    own: Option<Vec<PathBuf>>,
) -> CliResult {
    let maps = Path::new(&root_path).join("maps");
    if let Err(e) = coilbox_portable::refuse_read_only(&maps) {
        return CliResult::err(e);
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        install::install_map(
            Path::new(&sdz_path),
            Path::new(&root_path),
            replace,
            &own.unwrap_or_default(),
        )
    })
    .await;
    match result {
        Ok(Ok(install::Outcome::Installed { path, replaced })) => CliResult::ok(json!({
            "installed": true,
            "replaced": replaced,
            "path": path.to_string_lossy(),
        })),
        Ok(Ok(install::Outcome::Exists { path })) => CliResult::ok(json!({
            "installed": false,
            "replaced": false,
            "path": path.to_string_lossy(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("install task failed: {e}")),
    }
}

/// Write `metalmap.png` in `directory` from the `.smf`'s own metal map, north
/// row first, which is the way round `mapcompile` reads it back. Up to at least
/// SpringMapConvNG 1.3.0, `mapdecompile` writes the metal map flipped north to
/// south while every other layer comes out the right way round, so compiling
/// what it wrote moved the metal (#5106).
fn write_metal_png(directory: &Path, mapfile: &str) -> Result<(), String> {
    let smf_path = directory.join(mapfile);
    let at = smf::locate_smf_heights(&smf_path)?;
    let metal = at.metal.ok_or("the SMF has no metal map inside it")?;
    let bytes = smf::read_smf_metal(&smf_path, &metal)?;
    let picture = image::GrayImage::from_raw(metal.width as u32, metal.height as u32, bytes);
    decompile::save(
        directory,
        "metalmap.png",
        picture.ok_or("the metal map is the wrong size")?,
    )
}

/// Write `vegmap.png` in `directory` from the `.smf`'s grass map, which
/// `mapdecompile` does not extract (#6160). A map with no grass writes nothing:
/// no header and a grass map of zeros compile to the same map.
///
/// The image is grey except for 91, 182 and 203. `mapcompile` takes a pixel's
/// brightness and reads a grey one of those as one less, so their blue is one
/// higher, which it reads back exactly.
fn write_grass_png(directory: &Path, mapfile: &str) -> Result<(), String> {
    let Some((width, height, grass)) = grass_of(&directory.join(mapfile))? else {
        return Ok(());
    };
    let misread = |v: u8| matches!(v, 91 | 182 | 203);
    let coloured = grass.iter().any(|&v| misread(v));
    let image = image::GrayImage::from_raw(width, height, grass)
        .ok_or("the grass map is the wrong size")?;
    if !coloured {
        return decompile::save(directory, "vegmap.png", image);
    }
    let picture = image::RgbImage::from_fn(width, height, |x, y| {
        let v = image.get_pixel(x, y)[0];
        image::Rgb([v, v, v + u8::from(misread(v))])
    });
    decompile::save(directory, "vegmap.png", picture)
}

/// The grass map of an `.smf`, unless it has none or it is empty.
fn grass_of(smf: &Path) -> Result<Option<(u32, u32, Vec<u8>)>, String> {
    let grass = smf::read_smf_grass(smf)?;
    Ok(grass.filter(|(_, _, grass)| grass.iter().any(|&v| v != 0)))
}

/// The folder that an archive is unpacked into. It is an edit of the map, named
/// apart from the original so the two are not one map to the engine.
fn edit_folder(archive: &Path) -> PathBuf {
    let stem = archive.file_stem().and_then(|s| s.to_str());
    archive.with_file_name(format!("{}-edit.sdd", stem.unwrap_or("map")))
}

fn is_archive(input: &Path) -> bool {
    let ext = input.extension().and_then(|e| e.to_str()).unwrap_or("");
    !input.is_dir() && ["sdz", "sd7"].iter().any(|a| ext.eq_ignore_ascii_case(a))
}

/// Refuse to unpack and decompile `archive` into its edit folder from before if that
/// has a read only file which this would replace.
fn refuse_unwritable_copy(archive: &Path, take: Take, mips: bool) -> Result<(), String> {
    let folder = edit_folder(archive);
    if !folder.is_dir() {
        return Ok(());
    }
    let mut names = archive::file_names(archive);
    let is_smf = |p: &&PathBuf| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("smf"));
    if let Some(maps) = names.iter().find(is_smf).and_then(|smf| smf.parent()) {
        let layers = take.files_of(mips, false);
        let layers: Vec<_> = layers.iter().map(|name| maps.join(name)).collect();
        names.extend(layers);
    }
    project_files::refuse_unwritable(names.iter().map(|name| folder.join(name)))
}

/// A folder in `dir` to decompile `dir/mapfile` in, holding the files that takes.
fn aside_in_place(
    dir: &Path,
    mapfile: &str,
    take: Take,
    mips: bool,
    cancel: &Cancel,
) -> Result<FolderAside, String> {
    let smf = dir.join(mapfile);
    let grass = !matches!(grass_of(&smf), Ok(None));
    let names = take.files_of(mips, grass);
    project_files::refuse_unwritable(names.iter().map(|name| dir.join(name)))?;
    let mut aside = FolderAside::inside(dir.to_path_buf())?;
    aside.lend(&smf, Path::new(mapfile), cancel)?;
    if take == Take::Everything {
        // `mapdecompile` says so itself when there is no reading the list or a file of it.
        for tiles in smf::read_smf_tile_files(&smf).unwrap_or_default() {
            // It runs in another folder, where a name with `..` leads elsewhere.
            if tiles.split(['/', '\\']).any(|part| part == "..") {
                return Err(format!(
                    "{} names its tile file {tiles}. Coilbox does not support a tile file name with .. in it.",
                    smf.display()
                ));
            }
            let Some(name) = sanitize_rel(&tiles) else {
                continue;
            };
            // It would be written through a link at a layer's name.
            let is_layer = |layer: &&str| name.as_os_str().eq_ignore_ascii_case(layer);
            if dir.join(&name).is_file() && !take.files().iter().any(is_layer) {
                aside.lend(&dir.join(&name), &name, cancel)?;
            }
        }
    }
    Ok(aside)
}

/// Resolve the decompile target into a `(directory, mapfile)` pair, extracting a
/// `.sdz`/`.sd7` archive first. Runs on the blocking thread.
///
/// With no `into`, an archive is extracted into a new folder, which is answered
/// to be put in its place beside the archive, and a `.smf` is linked into a new
/// folder beside it, whose files go into the `.smf`'s own.
/// With `into`, a folder of its own for this map, the archive is extracted
/// there, and a `.smf` is copied into its `maps/`.
fn prepare_decompile(
    input: &Path,
    into: Option<&Path>,
    take: Take,
    mips: bool,
    log: &dyn Fn(String),
    cancel: &Cancel,
) -> Result<(PathBuf, String, Option<FolderAside>), String> {
    let mut aside = None;
    // A directory input (e.g. a `.sdd` directory archive, or any extracted map
    // tree) is used in place — no extraction, just locate the inner `.smf`.
    let smf = if input.is_dir() {
        let smf = archive::find_smf(input).ok_or("no .smf found inside the directory")?;
        project_files::refuse_way_out(input, smf.parent().unwrap_or(input))?;
        log(format!("Found map {}", smf.display()));
        smf
    } else {
        let ext = input
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        match ext.as_str() {
            "smf" => match into {
                Some(into) => decompile::copy_smf(input, &into.join("maps"), take)?,
                None => input.to_path_buf(),
            },
            "sdz" | "sd7" => {
                let dest = match into {
                    Some(into) => into.to_path_buf(),
                    None => {
                        let folder = FolderAside::beside(edit_folder(input))?;
                        refuse_unwritable_copy(input, take, mips)?;
                        aside.insert(folder).partial.clone()
                    }
                };
                log(format!("Extracting {}…", input.display()));
                archive::extract_archive(input, &dest, cancel)?;
                log(match edit_copy::mark_as_edit(&dest) {
                    Ok(Some(version)) => format!("Marked the copy as version {version}"),
                    Ok(None) => "The map has no mapinfo.lua, so its version is unchanged".into(),
                    Err(e) => format!("Could not mark the copy as an edit: {e}"),
                });
                let smf = archive::find_smf(&dest).ok_or("no .smf found inside the archive")?;
                project_files::refuse_linked_root(&dest)?;
                project_files::refuse_way_out(&dest, smf.parent().unwrap_or(&dest))?;
                let placed = aside.as_ref().map(|folder| folder.placed(&smf));
                log(format!(
                    "Found map {}",
                    placed.as_ref().unwrap_or(&smf).display()
                ));
                smf
            }
            other => {
                return Err(format!(
                    "unsupported input: .{other} (expected .smf, .sdz, .sd7 or a .sdd directory)"
                ))
            }
        }
    };
    let dir = smf
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or("map file has no parent directory")?;
    let name = smf
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("invalid map filename")?
        .to_string();
    if into.is_none() && aside.is_none() {
        cancel.check()?;
        let folder = aside_in_place(&dir, &name, take, mips, cancel)?;
        let partial = folder.partial.clone();
        return Ok((partial, name, Some(folder)));
    }
    Ok((dir, name, aside))
}

/// The folder a map of a folder run is decompiled into, named after its file.
/// One that is already there may hold an edited map, so it is refused.
fn own_folder(output: &Path, input: &Path) -> Result<PathBuf, String> {
    coilbox_portable::refuse_read_only(output)?;
    let name = input.file_stem().ok_or("invalid map filename")?;
    let folder = output.join(name);
    if folder.symlink_metadata().is_ok() {
        return Err(format!("{} is already there", folder.display()));
    }
    Ok(folder)
}

/// The metal and grass maps, written from the `.smf` whichever way the other
/// layers were.
fn write_info_maps(directory: &Path, mapfile: &str) -> Result<(), String> {
    write_metal_png(directory, mapfile)
        .map_err(|e| format!("could not write the metal map the right way round: {e}"))?;
    write_grass_png(directory, mapfile).map_err(|e| format!("could not write the grass map: {e}"))
}

/// Runs `mapdecompile` on a `.smf` in its folder.
type Sidecar<'a> = &'a dyn Fn(&Path, &str) -> Result<(), String>;

/// How a decompile that did not fail ended.
#[derive(Debug, PartialEq)]
enum Decompiled {
    /// The folder written to and the name of the `.smf` read.
    Done(PathBuf, String),
    /// Nothing was written, because this folder is there and may hold edits.
    NeedsOverwrite(PathBuf),
}

/// Decompile `input`. `sidecar` runs `mapdecompile` for the ground picture and
/// is `None` for the choices that leave it out. An archive that was unpacked
/// before writes over that copy only with `overwrite`. A folder made for this
/// map is removed if it fails. A cancel leaves every file as it was before, as
/// does a failure except that the map unpacked from an archive is kept.
#[allow(clippy::too_many_arguments)]
fn decompile_map(
    input: &Path,
    output: Option<&Path>,
    take: Take,
    log: &dyn Fn(String),
    sidecar: Option<Sidecar>,
    cancel: &Cancel,
    mips: bool,
    overwrite: bool,
) -> Result<Decompiled, String> {
    let into = output.map(|o| own_folder(o, input)).transpose()?;
    let from_archive = is_archive(input);
    let _running = match &into {
        Some(into) => Running::claim(into, true),
        None if from_archive => Running::claim(&edit_folder(input), true),
        None if input.is_dir() => Running::claim(input, true),
        None => Running::claim(input.parent().unwrap_or(input), false),
    }?;
    cancel.check()?;
    let unasked = || {
        let copy = edit_folder(input);
        (into.is_none() && from_archive && !overwrite && copy.is_dir()).then_some(copy)
    };
    if let Some(copy) = unasked() {
        project_files::refuse_linked_root(&copy)?;
        return Ok(Decompiled::NeedsOverwrite(copy));
    }
    let prepared = prepare_decompile(input, into.as_deref(), take, mips, log, cancel);
    let done = prepared.and_then(|(dir, mapfile, aside)| {
        cancel.check()?;
        let names = take.files().into_iter().map(|name| dir.join(name));
        project_files::clear_links(names)?;
        let layers = || {
            match sidecar {
                Some(run) => run(&dir, &mapfile)?,
                None => decompile::write_layers(&dir, &mapfile, take, cancel)?,
            }
            cancel.check()?;
            if take != Take::Minimap {
                write_info_maps(&dir, &mapfile)?;
            }
            Ok(())
        };
        let written: Result<(), String> = layers();
        // The last look. A cancel after it finds the decompile done.
        cancel.check()?;
        let Some(folder) = aside else {
            return written.map(|()| Decompiled::Done(dir, mapfile));
        };
        // Something else may have put the copy there since.
        if let Some(copy) = unasked() {
            return written.map(|()| Decompiled::NeedsOverwrite(copy));
        }
        let placed = folder.placed(&dir);
        // The author does not know the folder that `mapdecompile` ran in.
        let written = written.map_err(|e| {
            let ran_in = dir.display().to_string();
            e.replace(&ran_in, &placed.display().to_string())
        });
        if !from_archive {
            written.clone()?;
        }
        match (written, folder.put_in_place()) {
            (Err(e), Err(put)) => return Err(format!("{e}. {put}")),
            (written, put) => written.and(put)?,
        }
        Ok(Decompiled::Done(placed, mapfile))
    });
    if let (Err(_), Some(into)) = (&done, &into) {
        let _ = std::fs::remove_dir_all(into);
    }
    done
}

/// What a finished decompile of `directory/mapfile` hands back.
fn decompile_output(directory: &Path, mapfile: &str, code: i32) -> serde_json::Value {
    let smf_path = directory.join(mapfile);
    let map_info = std::fs::read(&smf_path)
        .ok()
        .and_then(|b| smf::parse_smf_header(&b).ok());
    let minimap = std::fs::read(directory.join("minimap.png"))
        .ok()
        .map(|b| format!("data:image/png;base64,{}", base64_encode(&b)));
    json!({
        "needsOverwrite": false,
        "directory": directory.to_string_lossy(),
        "smfPath": smf_path.to_string_lossy(),
        "exitCode": code,
        "mapInfo": map_info,
        "minimap": minimap,
    })
}

/// `mc_list_maps` answers the maps a folder holds, `{ maps }`, for Decompile to
/// take in turn. None for a single map's own folder, or a file.
#[tauri::command]
async fn mc_list_maps(folder: String) -> CliResult {
    blocking_json(move || {
        decompile::list_maps(Path::new(&folder)).map(|maps| json!({ "maps": maps }))
    })
    .await
}

/// `mc_decompile` — extract source images from a `.smf`, or from a `.sdz`/`.sd7`
/// archive (extracted first). mapdecompile chdir's into the map's directory and
/// writes the images there. `take` other than everything reads the `.smf` here
/// instead. `output_folder` puts the map in a folder of its own there. Resolves
/// with the output directory, the `.smf` it read, the parsed SMF header, and the
/// extracted minimap as a data URL. An archive that was unpacked before resolves
/// with `needsOverwrite: true` and that folder instead, and writes nothing,
/// until it is called with `overwrite`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_decompile<R: Runtime>(
    app: AppHandle<R>,
    reg: State<'_, SharedRegistry>,
    flags: State<'_, CancelFlags>,
    input_path: String,
    run_id: String,
    mips: bool,
    take: Option<Take>,
    output_folder: Option<String>,
    overwrite: Option<bool>,
    on_log: Channel<LogLine>,
) -> Result<CliResult, ()> {
    let take = take.unwrap_or_default();
    let bin = match (take, sidecar_path(&app, "mapdecompile")) {
        (Take::Everything, None) => return Ok(CliResult::err(missing("mapdecompile"))),
        (Take::Everything, bin) => bin,
        _ => None,
    };
    let reg = reg.inner().clone();
    let cancel = Cancel::default();
    let id = run_id.clone();
    flags.lock().unwrap().insert(id.clone(), cancel.0.clone());
    let result = tauri::async_runtime::spawn_blocking(move || {
        let log = |line: String| {
            let _ = on_log.send(LogLine {
                stream: "out".into(),
                line,
                replaces: false,
            });
        };
        let run = |dir: &Path, mapfile: &str| {
            let opts = DecompileOpts {
                directory: dir.to_string_lossy().to_string(),
                mapfile: mapfile.to_string(),
                mips,
            };
            let (status, error) = run_blocking(
                bin.clone().ok_or_else(|| missing("mapdecompile"))?,
                build_decompile_args(&opts),
                None,
                run_id.clone(),
                reg.clone(),
                on_log.clone(),
                &cancel,
            )?;
            match status.success() {
                true => Ok(()),
                false => Err(error.unwrap_or_else(|| {
                    format!(
                        "mapdecompile exited with code {}",
                        status.code().unwrap_or(-1)
                    )
                })),
            }
        };
        let sidecar: Option<Sidecar> = match take {
            Take::Everything => Some(&run),
            _ => None,
        };
        decompile_map(
            Path::new(&input_path),
            output_folder.as_deref().map(Path::new),
            take,
            &log,
            sidecar,
            &cancel,
            mips,
            overwrite.unwrap_or(false),
        )
    })
    .await;
    flags.lock().unwrap().remove(&id);

    Ok(match result {
        Ok(Ok(Decompiled::Done(directory, mapfile))) => {
            CliResult::ok(decompile_output(&directory, &mapfile, 0))
        }
        Ok(Ok(Decompiled::NeedsOverwrite(folder))) => CliResult::ok(json!({
            "needsOverwrite": true,
            "directory": folder.to_string_lossy(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("decompile task failed: {e}")),
    })
}

/// `mc_cancel` — kill an in-flight run by id.
#[tauri::command]
async fn mc_cancel(
    reg: State<'_, SharedRegistry>,
    flags: State<'_, CancelFlags>,
    run_id: String,
) -> Result<CliResult, ()> {
    // The flag first, so that a child started after this look for one sees it.
    let flagged = flags.lock().unwrap().get(&run_id).cloned();
    if let Some(flag) = &flagged {
        flag.store(true, Ordering::SeqCst);
    }
    let killed = kill(&reg, &run_id);
    Ok(CliResult::ok(
        json!({ "cancelled": killed || flagged.is_some() }),
    ))
}

/// Stops the child of a run, and answers whether it had one. The registry stays locked
/// until the child is gone, so its run does not clean up the files it still has open.
fn kill(reg: &SharedRegistry, run_id: &str) -> bool {
    let mut children = reg.lock().unwrap();
    let Some(mut child) = children.remove(run_id) else {
        return false;
    };
    let _ = child.kill();
    let _ = child.wait();
    true
}

/// `mc_mirror_images` writes a mirrored `-sym` copy beside each source image
/// (#6103). Returns `{ files }` in the order given.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_mirror_images(
    flags: State<'_, CancelFlags>,
    sources: Vec<mirror::Source>,
    rule: mirror::MirrorRule,
    blend: f64,
    world_width: f64,
    world_height: f64,
    run_id: String,
    on_progress: Channel<mirror::Progress>,
) -> Result<CliResult, ()> {
    let cancel = Arc::new(AtomicBool::new(false));
    flags.lock().unwrap().insert(run_id.clone(), cancel.clone());
    let blend = mirror::Blend {
        width: blend,
        world_width,
        world_height,
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        mirror::write_copies(&sources, rule, blend, &cancel, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await;
    flags.lock().unwrap().remove(&run_id);
    Ok(match result {
        Ok(Ok(files)) => CliResult::ok(json!({
            "files": files.iter().map(|f| f.to_string_lossy()).collect::<Vec<_>>(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mirror task failed: {e}")),
    })
}

/// `mc_resize_images` writes the project's pictures with ground added at the sides
/// into `.ground/`, leaving the originals (#6656). Returns `resize::Grown`.
#[tauri::command]
async fn mc_resize_images(
    flags: State<'_, CancelFlags>,
    map: resize::Map,
    change: resize::Change,
    run_id: String,
    on_progress: Channel<mirror::Progress>,
) -> Result<CliResult, ()> {
    let cancel = Cancel::default();
    let flag = cancel.0.clone();
    flags.lock().unwrap().insert(run_id.clone(), flag);
    let result = blocking_json(move || {
        resize::write(&map, &change, &cancel, &|p| {
            let _ = on_progress.send(p);
        })
    })
    .await;
    flags.lock().unwrap().remove(&run_id);
    Ok(result)
}

/// `mc_ground_sides` answers how high the ground is along each side of the map and
/// what colour it has, as `resize::Sides`.
#[tauri::command]
async fn mc_ground_sides(map: resize::Map) -> CliResult {
    blocking_json(move || resize::suggest(&map)).await
}

/// `mc_resize_left` names what a new size of the map leaves where it is, as
/// `resize::Left`.
#[tauri::command]
async fn mc_resize_left(out_dir: PathBuf, folder: PathBuf) -> CliResult {
    blocking_json(move || resize::left(&out_dir, &folder)).await
}

/// Deletes the pictures of the ground that nothing uses, and answers the path of each file that
/// is gone.
fn clean_ground(
    folder: &Path,
    named: &[String],
    written: &[String],
) -> Result<Vec<String>, String> {
    let old = old_ground::clean(folder, named)?;
    let old = old
        .iter()
        .map(|name| folder.join(name).to_string_lossy().into_owned());
    let mut removed = resize::clean(folder, named, written)?;
    removed.extend(old);
    Ok(removed)
}

/// `mc_clean_ground` deletes the pictures in the project's `.ground/` that neither
/// `coilbox-map.json` nor any of `named` names, of those in `written`. Returns
/// `{ removed }`. It deletes the ground pictures of earlier versions too, which are in
/// `removed` with their records.
#[tauri::command]
async fn mc_clean_ground(folder: PathBuf, named: Vec<String>, written: Vec<String>) -> CliResult {
    blocking_json(move || {
        clean_ground(&folder, &named, &written).map(|removed| json!({ "removed": removed }))
    })
    .await
}

/// The folder of the brush shapes that the author loaded.
fn brush_shapes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("mapconv")
        .join("brush-shapes"))
}

/// `mc_list_brush_shapes` answers `{ shapes }`, the loaded brush shapes of every project,
/// each a `brush_shapes::BrushShape` with its file named under the thumbnail cache.
#[tauri::command]
async fn mc_list_brush_shapes<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let folder = brush_shapes_dir(&app);
    let cache = thumb_cache_dir(&app);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the pictures to")?;
        brush_shapes::list(&folder?, &cache).map(|shapes| json!({ "shapes": shapes }))
    })
    .await
}

/// `mc_add_brush_shape` keeps the shape that the PNG at `source` draws, and returns it.
#[tauri::command]
async fn mc_add_brush_shape<R: Runtime>(app: AppHandle<R>, source: PathBuf) -> CliResult {
    let folder = brush_shapes_dir(&app);
    let cache = thumb_cache_dir(&app);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the picture to")?;
        brush_shapes::add(&folder?, &source, &cache)
    })
    .await
}

/// `mc_remove_brush_shape` removes the loaded brush shape `id`, if it is there.
#[tauri::command]
async fn mc_remove_brush_shape<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    let folder = brush_shapes_dir(&app);
    blocking_json(move || brush_shapes::remove(&folder?, &id).map(|()| json!({}))).await
}

/// `mc_add_patch` copies the picture at `source` into the project's `.patches/`, for a
/// map whose ground picture is `width` by `height`. Returns `patch_files::Added`.
#[tauri::command]
async fn mc_add_patch(folder: PathBuf, source: PathBuf, width: u32, height: u32) -> CliResult {
    blocking_json(move || patch_files::add(&folder, &source, (width, height))).await
}

/// `mc_read_patch` draws the picture at `picture` in the project's folder at a size for the
/// 3D view. Returns `patch_files::Preview`, its file named under the thumbnail cache.
#[tauri::command]
async fn mc_read_patch<R: Runtime>(
    app: AppHandle<R>,
    folder: PathBuf,
    picture: String,
) -> CliResult {
    let cache = thumb_cache_dir(&app);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the picture to")?;
        patch_files::preview(&folder, &picture, &cache)
    })
    .await
}

/// `mc_read_patch_heights` reads the heightmap at `heights` in the project's folder for the
/// 3D view. Returns `patch_files::Heights`, its file named under the thumbnail cache.
#[tauri::command]
async fn mc_read_patch_heights<R: Runtime>(
    app: AppHandle<R>,
    folder: PathBuf,
    heights: String,
) -> CliResult {
    let cache = thumb_cache_dir(&app);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the heights to")?;
        patch_files::heights(&folder, &heights, &cache)
    })
    .await
}

/// `mc_clean_patches` deletes the pictures in the project's `.patches/` that
/// `coilbox-map.json` does not name. Returns `{ removed }`.
#[tauri::command]
async fn mc_clean_patches(folder: PathBuf) -> CliResult {
    blocking_json(move || {
        patch_files::clean(&folder, patch_files::FOLDER)
            .map(|removed| json!({ "removed": removed }))
    })
    .await
}

/// `mc_built_in_materials` draws small pictures of coilbox's own ground materials. Returns
/// `{ pictures }`, the name of each under the thumbnail cache by its kind.
#[tauri::command]
async fn mc_built_in_materials<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let cache = thumb_cache_dir(&app);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the pictures to")?;
        materials::small(&cache).map(|pictures| json!({ "pictures": pictures }))
    })
    .await
}

/// `mc_add_material` puts a picture in the project's `.materials/`, for a map whose ground
/// picture is `width` by `height`. It is the one at `source`, or coilbox's own of the kind
/// `built_in`. Returns `patch_files::Added`.
#[tauri::command]
async fn mc_add_material(
    folder: PathBuf,
    source: Option<PathBuf>,
    built_in: Option<materials::Kind>,
    width: u32,
    height: u32,
) -> CliResult {
    blocking_json(move || match (source, built_in) {
        (Some(source), None) => materials::add(&folder, &source, (width, height)),
        (None, Some(kind)) => materials::add_built_in(&folder, kind),
        _ => Err("A material is a picture or one of coilbox's own.".into()),
    })
    .await
}

/// `mc_clean_materials` deletes the pictures in the project's `.materials/` that
/// `coilbox-map.json` does not name. Returns `{ removed }`.
#[tauri::command]
async fn mc_clean_materials(folder: PathBuf) -> CliResult {
    blocking_json(move || {
        patch_files::clean(&folder, materials::FOLDER).map(|removed| json!({ "removed": removed }))
    })
    .await
}

/// The squares that the page sends of each kind, where one that it leaves out has none.
fn stroke_groups(
    heights: Option<strokes::Squares>,
    paint: Option<strokes::Squares>,
    rules_off: Option<strokes::Squares>,
    features_off: Option<strokes::Squares>,
    protected: Option<strokes::Squares>,
) -> strokes::Groups {
    strokes::Groups {
        heights: heights.unwrap_or_default(),
        paint: paint.unwrap_or_default(),
        rules_off: rules_off.unwrap_or_default(),
        features_off: features_off.unwrap_or_default(),
        protected: protected.unwrap_or_default(),
    }
}

/// `mc_write_strokes` writes squares into the project's `.strokes/`: sculpted `heights`,
/// `paint`, where the rules of automatic ground and the features placed by rule are off, and
/// the ground that is `protected`.
/// Each has the values of its squares by their keys, as base64. Returns `strokes::Written`,
/// the name of each square by its key, or null for one with nothing in it.
#[tauri::command]
async fn mc_write_strokes(
    folder: PathBuf,
    heights: Option<strokes::Squares>,
    paint: Option<strokes::Squares>,
    rules_off: Option<strokes::Squares>,
    features_off: Option<strokes::Squares>,
    protected: Option<strokes::Squares>,
) -> CliResult {
    let groups = stroke_groups(heights, paint, rules_off, features_off, protected);
    blocking_json(move || strokes::write(&folder, &groups)).await
}

/// `mc_read_strokes` reads squares of the project by their names. Returns `strokes::Read`,
/// its file named under the thumbnail cache.
#[tauri::command]
async fn mc_read_strokes<R: Runtime>(
    app: AppHandle<R>,
    folder: PathBuf,
    heights: Option<strokes::Squares>,
    paint: Option<strokes::Squares>,
    rules_off: Option<strokes::Squares>,
    features_off: Option<strokes::Squares>,
    protected: Option<strokes::Squares>,
) -> CliResult {
    let cache = thumb_cache_dir(&app);
    let groups = stroke_groups(heights, paint, rules_off, features_off, protected);
    blocking_json(move || {
        let cache = cache.ok_or("no cache directory to write the squares to")?;
        strokes::read_to_cache(&folder, &groups, &cache)
    })
    .await
}

/// `mc_clean_strokes` deletes the files in the project's `.strokes/` that
/// `coilbox-map.json` does not name. Returns `{ removed }`.
#[tauri::command]
async fn mc_clean_strokes(folder: PathBuf) -> CliResult {
    blocking_json(move || strokes::clean(&folder).map(|removed| json!({ "removed": removed })))
        .await
}

/// `mc_mirror_preview` draws what `mc_mirror_images` would write, at preview
/// size, without writing into the map (#6103). Returns `{ picture, width,
/// height, heights }`, the two files named under the thumbnail cache.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mc_mirror_preview<R: Runtime>(
    app: AppHandle<R>,
    texture: String,
    heightmap: String,
    rule: mirror::MirrorRule,
    blend: f64,
    world_width: f64,
    world_height: f64,
    texture_max: u32,
    height_max: u32,
    run_id: String,
) -> CliResult {
    let Some(cache) = thumb_cache_dir(&app) else {
        return CliResult::err("no cache directory to write the preview to".to_string());
    };
    let blend = mirror::Blend {
        width: blend,
        world_width,
        world_height,
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        mirror::preview(
            Path::new(&texture),
            Path::new(&heightmap),
            rule,
            blend,
            (texture_max.max(1), height_max.max(1)),
            &cache,
            &run_id,
        )
    })
    .await;
    match result {
        Ok(Ok(p)) => CliResult::ok(json!(p)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("mirror preview task failed: {e}")),
    }
}

/// `mc_open_path`— open a folder (or file's location) in the OS file manager,
/// so the user can get at the decompiled/compiled output.
#[tauri::command]
async fn mc_open_path(path: String) -> CliResult {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return CliResult::err(format!("path does not exist: {path}"));
    }
    match open_command(&path).spawn() {
        Ok(_) => CliResult::ok(json!({ "opened": true })),
        Err(e) => CliResult::err(format!("could not open path: {e}")),
    }
}

/// The system command that opens `target`, a path or (off Windows) a URL.
fn open_command(target: &str) -> Command {
    let mut open = coilbox_proc::system_opener();
    open.arg(target);
    open
}

/// `mc_open_url` — open an external http(s) URL (e.g. a mapping wiki help page)
/// in the OS default browser. Unlike `mc_open_path` it does no filesystem check;
/// the scheme is restricted to http/https so we never hand an arbitrary scheme
/// to the shell opener.
#[tauri::command]
async fn mc_open_url(url: String) -> CliResult {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return CliResult::err(format!("refusing to open non-http url: {url}"));
    }
    #[cfg(target_os = "windows")]
    // `cmd` is console-mode, so without CREATE_NO_WINDOW it flashes a prompt
    // while handing the url to the default browser.
    let spawned = coilbox_proc::command("cmd")
        .args(["/C", "start", "", &url])
        .spawn();
    #[cfg(not(target_os = "windows"))]
    let spawned = open_command(&url).spawn();

    match spawned {
        Ok(_) => CliResult::ok(json!({ "opened": true })),
        Err(e) => CliResult::err(format!("could not open url: {e}")),
    }
}

/// Build the plugin. Registered as `"coilbox-mapconv"` (crate name minus the
/// `tauri-plugin-` prefix); the frontend invokes `plugin:coilbox-mapconv|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-mapconv")
        .setup(|app, _api| {
            app.manage(SharedRegistry::default());
            app.manage(CancelFlags::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mc_probe,
            mc_suggest_sources,
            mc_read_mapinfo,
            mc_read_skybox,
            mc_read_map_texture,
            mc_image_info,
            mc_card_picture,
            mc_read_vent_mark,
            mc_convert_heightmap,
            mc_height_field,
            mc_image_grid,
            mc_smf_heights,
            mc_compile,
            mc_read_teams,
            mc_read_mapinfo_form,
            mc_read_mapinfo_settings,
            mc_write_mapinfo,
            mc_write_skybox,
            mc_write_minimap,
            mc_write_splats,
            mc_ground_textures,
            mc_ground_weights,
            mc_room_ground,
            mc_room_heights,
            mc_package_map,
            mc_package_list,
            mc_inspect_project,
            mc_package_add,
            mc_package_remove,
            mc_write_gadget_handler,
            mc_install_map,
            mc_can_make_project,
            mc_projects_folder,
            mc_create_project,
            mc_create_blank_project,
            mc_create_generated_project,
            mc_list_ta_maps,
            mc_import_ta_map,
            mc_make_ta_tile_sets,
            mc_list_tile_sets,
            mc_list_brush_shapes,
            mc_add_brush_shape,
            mc_remove_brush_shape,
            mc_install_tile_set,
            mc_remove_tile_set,
            mc_project_tiles,
            mc_copy_tile,
            mc_tile_view,
            mc_cut_tile,
            mc_save_cut_tile,
            mc_forget_cut,
            mc_export_tile_set,
            mc_tile_edges,
            mc_write_tile_heights,
            mc_ta_scenery,
            mc_read_map_doc,
            mc_write_map_doc,
            mc_read_metal_layout,
            mc_write_metal_layout,
            mc_remove_metal_layout,
            mc_read_features,
            mc_read_custom_features,
            mc_inspect_feature_model,
            mc_texture_has_alpha,
            mc_save_custom_feature,
            mc_import_features,
            mc_write_grass_map,
            mc_write_grass_cells,
            mc_write_features,
            mc_write_feature_placer,
            mc_remove_feature_placer,
            mc_read_start_boxes,
            mc_read_map_options,
            mc_write_map_options,
            mc_read_overlays,
            mc_write_overlays,
            mc_file_stamps,
            mc_write_start_boxes,
            mc_remove_start_boxes,
            mc_list_maps,
            mc_decompile,
            mc_cancel,
            mc_mirror_images,
            mc_resize_images,
            mc_ground_sides,
            mc_resize_left,
            mc_clean_ground,
            mc_add_patch,
            mc_read_patch,
            mc_read_patch_heights,
            mc_clean_patches,
            mc_built_in_materials,
            mc_add_material,
            mc_clean_materials,
            mc_write_strokes,
            mc_read_strokes,
            mc_clean_strokes,
            mc_mirror_preview,
            mc_open_path,
            mc_open_url
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines_of(said: &str) -> Vec<(String, bool)> {
        let mut lines = Vec::new();
        each_line(said.as_bytes(), |line, replaces| {
            lines.push((line, replaces))
        });
        lines
    }

    /// What mapcompile writes for a small map, cut down to three of its steps.
    #[test]
    fn progress_is_drawn_over_the_step_before() {
        let said = concat!(
            "Range : 15 -> 65535\n",
            "\rCompressing   0/ 100   -   0 tiles          ",
            "\rCompressing  50/ 100   -  50 tiles          ",
            "\rCompressing 100/ 100   - 100 tiles          \n",
            "Compress done , ratio: 100\n",
        );
        assert_eq!(
            lines_of(said),
            [
                ("Range : 15 -> 65535", false),
                ("Compressing   0/ 100   -   0 tiles", false),
                ("Compressing  50/ 100   -  50 tiles", true),
                ("Compressing 100/ 100   - 100 tiles", true),
                ("Compress done , ratio: 100", false),
            ]
            .map(|(line, replaces)| (line.to_string(), replaces))
        );
    }

    #[test]
    fn a_windows_line_ending_is_one_line() {
        assert_eq!(
            lines_of("one\r\n\r\ntwo"),
            [("one", false), ("", false), ("two", false)]
                .map(|(line, replaces)| (line.to_string(), replaces))
        );
    }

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
        let command = open_command("/home/al/maps");
        let given = |key: &str| command.get_envs().find(|(k, _)| *k == key).map(|(_, v)| v);
        assert_eq!(given("LD_LIBRARY_PATH"), Some(None));
        assert_eq!(given("XDG_DATA_DIRS"), Some(Some("/usr/share".as_ref())));
    }

    #[test]
    fn a_reference_stays_inside_the_map() {
        for reference in [
            "",
            "../x.dds",
            "a/../x.dds",
            "a/.. /x.dds",
            "D:/x.dds",
            "D:x.dds",
            r"a\D:\x.dds",
        ] {
            assert_eq!(sanitize_rel(reference), None, "{reference}");
        }
        assert_eq!(
            sanitize_rel(r"/maps\sky box.dds"),
            Some(PathBuf::from("maps/sky box.dds"))
        );
    }

    /// What [`base64_encode`] wrote, back as bytes.
    fn base64_decode(text: &str) -> Vec<u8> {
        let (mut bits, mut held, mut out) = (0u32, 0, Vec::new());
        for c in text.bytes().filter(|c| *c != b'=') {
            let value = match c {
                b'A'..=b'Z' => c - b'A',
                b'a'..=b'z' => c - b'a' + 26,
                b'0'..=b'9' => c - b'0' + 52,
                b'+' => 62,
                _ => 63,
            };
            bits = bits << 6 | u32::from(value);
            held += 6;
            if held >= 8 {
                held -= 8;
                out.push((bits >> held) as u8);
            }
        }
        out
    }

    /// The Compile page would otherwise keep a map on a missing drive as one with no
    /// images (issue #6637).
    #[test]
    fn a_folder_that_cannot_be_read_is_not_one_without_images() {
        let dir = tempfile::tempdir().unwrap();
        let ask = |folder: PathBuf| {
            let texture = folder.join("texture.png").to_string_lossy().into_owned();
            let answer = tauri::async_runtime::block_on(mc_suggest_sources(texture));
            serde_json::to_value(answer).unwrap()["success"] == true
        };
        assert!(ask(dir.path().to_path_buf()));
        assert!(!ask(dir.path().join("missing")));
    }

    #[test]
    fn a_new_project_needs_a_folder_that_is_there() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("file");
        std::fs::write(&file, "").unwrap();
        assert!(can_make_project(dir.path()));
        assert!(!can_make_project(&file));
        assert!(!can_make_project(&dir.path().join("missing")));
        // The folder that New project starts with is made with the project.
        let projects = dir.path().join(project::PROJECTS_FOLDER);
        assert!(can_make_project(&projects));
        assert!(!projects.exists());
        assert!(!can_make_project(
            &dir.path().join("missing").join(project::PROJECTS_FOLDER)
        ));
    }

    /// Cancel can come after the files are prepared and before `mapcompile` starts, when
    /// there is no child to stop yet.
    #[cfg(unix)]
    #[test]
    fn a_run_cancelled_before_its_child_starts_does_not_go_on() {
        let cancel = Cancel::default();
        cancel.0.store(true, Ordering::SeqCst);
        let reg = SharedRegistry::default();
        let start = std::time::Instant::now();
        let error = run_blocking(
            PathBuf::from("sleep"),
            vec!["60".to_string()],
            None,
            "run".to_string(),
            reg.clone(),
            Channel::new(|_| Ok(())),
            &cancel,
        )
        .unwrap_err();
        assert_eq!(error, "run was cancelled");
        assert!(reg.lock().unwrap().is_empty());
        assert!(start.elapsed().as_secs() < 60, "it waited for the child");
    }

    #[test]
    fn a_written_dds_reads_back_as_a_map_texture_the_right_way_up() {
        let dir = temp_dir("own-dds");
        let image = image::RgbaImage::from_fn(16, 16, |_, y| {
            image::Rgba([if y < 8 { 200 } else { 20 }, 80, 80, 255])
        });
        std::fs::create_dir_all(dir.join("maps")).unwrap();
        std::fs::write(
            dir.join("maps").join(splat::OWN_SPECULAR),
            splat::dds_picture(&image),
        )
        .unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            format!(
                "return {{ resources = {{ specularTex = \"{}\" }} }}",
                splat::OWN_SPECULAR
            ),
        )
        .unwrap();
        let url = read_map_texture(&dir, "specularTex").expect("a picture");
        let png = base64_decode(url.split_once(',').unwrap().1);
        let back = image::load_from_memory(&png).unwrap().to_rgba8();
        assert!(back.get_pixel(0, 0)[0].abs_diff(200) <= 8);
        assert!(back.get_pixel(0, 15)[0].abs_diff(20) <= 8);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn open_image_reads_a_16384_pixel_texture() {
        let dir = temp_dir("large");
        let path = dir.join("large.png");
        image::RgbImage::new(16384, 16384).save(&path).unwrap();
        let read = open_image(&path).map(|i| i.dimensions());
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(read.unwrap(), (16384, 16384));
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-thumb-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A map folder whose mapinfo.lua is `mapinfo`, with a 2 by 2 BMP at
    /// `maps/grain.bmp`.
    fn map_with_grain(tag: &str, mapinfo: &str) -> PathBuf {
        let dir = temp_dir(tag);
        std::fs::write(dir.join("mapinfo.lua"), mapinfo).unwrap();
        std::fs::create_dir_all(dir.join("maps")).unwrap();
        image::RgbImage::from_pixel(2, 2, image::Rgb([100, 128, 160]))
            .save(dir.join("maps").join("grain.bmp"))
            .unwrap();
        dir
    }

    #[test]
    fn reads_the_detail_texture_a_map_names_from_under_maps() {
        let dir = map_with_grain(
            "detail-own",
            r#"return { resources = { detailTex = "grain.bmp" } }"#,
        );
        let url = read_map_texture(&dir, "detailTex").expect("the map's own grain");
        assert!(url.starts_with("data:image/png;base64,"));
        // A file inside the folder finds the same one.
        assert_eq!(
            read_map_texture(&dir.join("mapinfo.lua"), "detailTex").as_deref(),
            Some(url.as_str())
        );
    }

    #[test]
    fn a_project_with_no_mapinfo_yet_shows_its_flat_detail_texture() {
        let dir = temp_dir("flat-detail");
        std::fs::create_dir_all(dir.join("maps")).unwrap();
        image::RgbImage::from_pixel(1, 1, image::Rgb([127; 3]))
            .save(dir.join("maps").join(mapinfo_write::FLAT_DETAIL))
            .unwrap();
        let texture = dir.join("texture.png");
        assert!(read_map_texture(&texture, "detailTex").is_some());
        assert_eq!(read_map_texture(&texture, "specularTex"), None);
    }

    #[test]
    fn the_metal_look_has_its_grain_unless_the_map_has_a_detail_texture() {
        let named = |info: &str, planet: Option<&str>| {
            let dir = temp_dir("metal-grain");
            let maps = dir.join("maps");
            std::fs::create_dir_all(&maps).unwrap();
            image::RgbImage::new(512, 512)
                .save(dir.join("t.png"))
                .unwrap();
            std::fs::write(maps.join("mapinfo.lua"), info).unwrap();
            let compile = |planet: Option<&str>| {
                let look = planet.map(|planet| {
                    json!({ "folder": dir, "planet": planet, "water": null,
                            "uncrossable": null, "ownGround": true })
                });
                let opts = json!({ "maintexture": dir.join("t.png"), "outSuffix": "m" });
                let made = Made {
                    rooms: None,
                    metal_image: None,
                    vent_mark: None,
                    height_convert: None,
                    tiles: None,
                    patches: None,
                    materials: None,
                    look: serde_json::from_value(json!(look)).unwrap(),
                };
                let opts = serde_json::from_value(opts).unwrap();
                prepare(opts, made, &maps, &Cancel::default()).unwrap();
                let src = std::fs::read_to_string(maps.join("mapinfo.lua")).unwrap();
                let has = maps.join(tile_look::GRAIN_FILE).is_file();
                (mapinfo::resource_name(&maps, &src, "detailTex"), has)
            };
            let first = compile(planet);
            (first, compile(None))
        };
        let grain = || Some(tile_look::GRAIN_FILE.to_string());
        let bare = "return { name = 'M' }";
        // It goes with the look, and so does its name.
        let steel = named(bare, Some("coilbox metal"));
        assert_eq!(steel, ((grain(), true), (None, false)));
        assert_eq!(named(bare, Some("coilbox desert")).0, (None, false));
        assert_eq!(named(bare, None).0, (None, false));
        // The author's own stays.
        let own = "return { resources = { detailTex = 'own.png' } }";
        let own = named(own, Some("coilbox metal"));
        let name = || Some("own.png".to_string());
        assert_eq!(own, ((name(), true), (name(), false)));
    }

    #[test]
    fn a_map_that_names_no_detail_texture_has_none_of_its_own() {
        let dir = map_with_grain("detail-none", "return { resources = {} }");
        assert_eq!(read_map_texture(&dir, "detailTex"), None);
    }

    #[test]
    fn a_named_detail_texture_that_is_not_there_reads_as_none() {
        let dir = map_with_grain(
            "detail-missing",
            r#"return { resources = { detailTex = "other.bmp" } }"#,
        );
        assert_eq!(read_map_texture(&dir, "detailTex"), None);
    }

    /// A 4 by 2 square map with a 2 by 1 metal map, as a compiled `.smf`.
    fn small_smf(dir: &Path) -> String {
        let mut b = vec![0u8; 80];
        b[..15].copy_from_slice(b"spring map file");
        b[24..28].copy_from_slice(&4i32.to_le_bytes());
        b[28..32].copy_from_slice(&2i32.to_le_bytes());
        b[32..36].copy_from_slice(&8i32.to_le_bytes());
        b[52..56].copy_from_slice(&82u32.to_le_bytes());
        b[68..72].copy_from_slice(&80u32.to_le_bytes());
        b.extend_from_slice(&[7, 200]);
        b.extend_from_slice(&[0u8; 30]);
        let path = dir.join("small.smf");
        std::fs::write(&path, &b).unwrap();
        path.to_string_lossy().into_owned()
    }

    /// Set the file's time of change to `seconds` from 1970, which may be
    /// negative.
    fn date(path: &str, seconds: i64) {
        let gap = std::time::Duration::from_secs(seconds.unsigned_abs());
        let epoch = std::time::UNIX_EPOCH;
        let time = if seconds < 0 {
            epoch - gap
        } else {
            epoch + gap
        };
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(time).unwrap();
    }

    /// 1960. An earlier date may not be held as written: ext4 starts in 1901.
    const IN_1960: i64 = -315_619_200;

    #[test]
    fn a_map_dated_before_1970_is_cached_and_stamped() {
        let dir = temp_dir("dated-1960");
        let path = small_smf(&dir);
        date(&path, IN_1960);
        let cache = dir.join("cache");

        let out = smf_heights_cached(&path, Some(&cache)).unwrap();
        assert!(cache.join(out["file"].as_str().unwrap()).is_file());
        assert_eq!(
            file_stamp(&path),
            Some(format!("{}:112", i128::from(IN_1960) * 1_000_000_000))
        );

        // The same distance the other side of 1970 is another file.
        let before = thumb_cache_key(&path, 0);
        date(&path, -IN_1960);
        assert_ne!(thumb_cache_key(&path, 0), before);
    }

    /// Every copy already in a cache is found by this name.
    #[test]
    fn a_file_dated_after_1970_keeps_its_cache_key() {
        use std::hash::{Hash, Hasher};
        let dir = temp_dir("dated-2001");
        let path = small_smf(&dir);
        date(&path, 1_000_000_000);
        let mut h = std::collections::hash_map::DefaultHasher::new();
        path.as_str().hash(&mut h);
        7u32.hash(&mut h);
        1_000_000_000_000_000_000u128.hash(&mut h);
        112u64.hash(&mut h);
        assert_eq!(
            thumb_cache_key(&path, 7),
            Some(format!("{:016x}", h.finish()))
        );
        assert_eq!(
            file_stamp(&path),
            Some("1000000000000000000:112".to_string())
        );
    }

    #[test]
    fn a_file_that_is_not_there_is_not_blamed_on_the_cache() {
        let dir = temp_dir("not-there");
        let gone = dir.join("gone.png").to_string_lossy().into_owned();
        for said in [
            image_grid_cached(&gone, 2, 2, "red", false, Some(&dir)).unwrap_err(),
            height_words_cached(&gone, 8, Some(&dir)).unwrap_err(),
        ] {
            assert!(said.starts_with("could not read "), "{said}");
        }
    }

    /// The metal map is extra: when it cannot be cached the heights still come
    /// back, with the reason beside them and no metal file named.
    #[test]
    fn a_metal_map_that_cannot_be_cached_does_not_take_the_heights_with_it() {
        let dir = temp_dir("metal-fails");
        let path = small_smf(&dir);
        let cache = dir.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        let key = thumb_cache_key(&path, 0).unwrap();
        // A directory where the metal file belongs, so it is neither a hit
        // nor writable.
        std::fs::create_dir_all(cache.join(format!("{key}-smfm.bin"))).unwrap();

        let out = smf_heights_cached(&path, Some(&cache)).unwrap();
        assert_eq!(out["width"], 5);
        assert!(out["file"].is_string());
        assert!(out.get("metalFile").is_none());
        assert!(out["metalError"].as_str().unwrap().contains("metal map"));

        std::fs::remove_dir_all(cache.join(format!("{key}-smfm.bin"))).unwrap();
        let out = smf_heights_cached(&path, Some(&cache)).unwrap();
        assert_eq!(out["metalFile"], format!("{key}-smfm.bin"));
        assert_eq!(
            (out["metalWidth"].as_i64(), out["metalHeight"].as_i64()),
            (Some(2), Some(1))
        );
        assert_eq!(
            std::fs::read(cache.join(format!("{key}-smfm.bin"))).unwrap(),
            vec![7, 200]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A picture whose red, green and blue are each a different, known grid.
    fn coloured(dir: &Path, w: u32, h: u32) -> String {
        let path = dir.join("coloured.png");
        image::RgbImage::from_fn(w, h, |x, y| {
            let i = (y * w + x) as u8;
            image::Rgb([i * 10, i * 10 + 1, i * 10 + 2])
        })
        .save(&path)
        .unwrap();
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn an_image_grid_at_its_own_size_is_one_channel_unchanged() {
        let dir = temp_dir("grid-same");
        let path = coloured(&dir, 3, 2);
        let channel = |name: &str, nearest: bool| {
            image_grid(&path, 3, 2, channel_index(name).unwrap(), nearest).unwrap()
        };
        let red = vec![0, 10, 20, 30, 40, 50];
        // Either filter, since nothing is scaled.
        assert_eq!(channel("red", false), red);
        assert_eq!(channel("red", true), red);
        assert_eq!(channel("green", false), vec![1, 11, 21, 31, 41, 51]);
        assert_eq!(channel("blue", false), vec![2, 12, 22, 32, 42, 52]);
        assert_eq!(channel("alpha", false), vec![255; 6]);
        assert!(channel_index("cyan").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A grey picture has one value, which every colour channel reads.
    #[test]
    fn a_grey_picture_reads_the_same_in_every_colour_channel() {
        let dir = temp_dir("grid-grey");
        let path = dir.join("grey.png");
        image::GrayImage::from_raw(2, 1, vec![7, 200])
            .unwrap()
            .save(&path)
            .unwrap();
        let path = path.to_string_lossy().into_owned();
        for channel in 0..3 {
            assert_eq!(
                image_grid(&path, 2, 1, channel, false).unwrap(),
                vec![7, 200]
            );
        }
        assert_eq!(image_grid(&path, 2, 1, 3, false).unwrap(), vec![255, 255]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The two filters differ where it matters: shrinking two cells to one,
    /// bilinear gives their mean and nearest gives one of them.
    #[test]
    fn an_image_grid_scales_bilinear_by_default_and_nearest_when_asked() {
        let dir = temp_dir("grid-scale");
        let path = dir.join("pair.png");
        image::RgbImage::from_raw(2, 1, vec![0, 9, 9, 200, 9, 9])
            .unwrap()
            .save(&path)
            .unwrap();
        let path = path.to_string_lossy().into_owned();

        assert_eq!(image_grid(&path, 1, 1, 0, false).unwrap(), vec![100]);
        let nearest = image_grid(&path, 1, 1, 0, true).unwrap();
        assert!(nearest == [0] || nearest == [200], "got {nearest:?}");
        // Growing one cell's worth into four keeps nearest's values pure.
        let grown = image_grid(&path, 4, 1, 0, true).unwrap();
        assert_eq!(grown, vec![0, 0, 200, 200]);
        assert_eq!(
            image_grid(&path, 4, 1, 0, false).unwrap().len(),
            4,
            "the size asked for is the size returned"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn height_words_at_the_images_own_size_keep_every_word() {
        let dir = temp_dir("words-same");
        let path = dir.join("height.png");
        image::ImageBuffer::<image::Luma<u16>, _>::from_fn(129, 129, |x, y| {
            image::Luma([((y * 129 + x) * 3) as u16])
        })
        .save(&path)
        .unwrap();
        let (w, h, bytes) = height_words(&path.to_string_lossy(), 129).unwrap();
        assert_eq!((w, h), (129, 129));
        let first: Vec<u8> = (0u16..4).flat_map(|i| (i * 3).to_le_bytes()).collect();
        assert_eq!(bytes[..8], first[..]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 257 by 257 white 16 bit samples add up to more than a `u32` holds, which
    /// is what `thumbnail` adds them in (#6110).
    #[test]
    fn a_one_pixel_preview_of_a_16_bit_heightmap_does_not_overflow() {
        let dir = temp_dir("thumb-overflow");
        let path = dir.join("height.png");
        image::ImageBuffer::from_pixel(257, 257, image::Luma([u16::MAX]))
            .save(&path)
            .unwrap();
        let path = path.to_string_lossy();

        let (entry, png) = generate_thumb(&path, 1).unwrap();
        assert_eq!((entry.width, entry.height), (257, 257));
        let thumb = image::load_from_memory(&png).unwrap().to_luma16();
        assert_eq!(thumb.into_raw(), [u16::MAX]);
        assert_eq!(height_words(&path, 1).unwrap(), (1, 1, vec![0xff, 0xff]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_image_grid_is_written_to_the_cache_and_named() {
        let dir = temp_dir("grid-cache");
        let path = coloured(&dir, 3, 2);
        let cache = dir.join("cache");

        let name = image_grid_cached(&path, 3, 2, "red", false, Some(&cache)).unwrap();
        assert_eq!(
            std::fs::read(cache.join(&name)).unwrap(),
            vec![0, 10, 20, 30, 40, 50]
        );
        // The filter and the channel are part of the name, so one does not
        // answer for the other.
        let other = image_grid_cached(&path, 3, 2, "green", false, Some(&cache)).unwrap();
        let hard = image_grid_cached(&path, 3, 2, "red", true, Some(&cache)).unwrap();
        assert_ne!(name, other);
        assert_ne!(name, hard);
        assert_eq!(
            image_grid_cached(&path, 3, 2, "red", false, Some(&cache)).unwrap(),
            name
        );

        // A write that did not finish is made again.
        std::fs::write(cache.join(&name), [1, 2]).unwrap();
        image_grid_cached(&path, 3, 2, "red", false, Some(&cache)).unwrap();
        assert_eq!(std::fs::read(cache.join(&name)).unwrap().len(), 6);

        assert!(image_grid_cached(&path, 3, 2, "red", false, None).is_err());
        assert!(image_grid_cached(&path, 0, 2, "red", false, Some(&cache)).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The metal map a source image gives at the grid's size is the one the
    /// compiled `.smf` holds, byte for byte, so `findSpots` finds the same spots
    /// in either.
    #[test]
    fn a_metal_image_gives_the_grid_its_compiled_map_holds() {
        let dir = temp_dir("grid-smf");
        let smf = small_smf(&dir);
        // The 2 by 1 metal map `small_smf` writes, as a source image.
        let source = dir.join("metalmap.png");
        image::GrayImage::from_raw(2, 1, vec![7, 200])
            .unwrap()
            .save(&source)
            .unwrap();
        let cache = dir.join("cache");

        let compiled = smf_heights_cached(&smf, Some(&cache)).unwrap();
        let from_smf = std::fs::read(cache.join(compiled["metalFile"].as_str().unwrap())).unwrap();
        let name = image_grid_cached(
            &source.to_string_lossy(),
            compiled["metalWidth"].as_u64().unwrap() as u32,
            compiled["metalHeight"].as_u64().unwrap() as u32,
            "red",
            false,
            Some(&cache),
        )
        .unwrap();
        assert_eq!(std::fs::read(cache.join(name)).unwrap(), from_smf);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A source image on disk, wider than it is tall so the thumbnail's own
    /// proportions cannot be mistaken for the source's reported size.
    fn source(dir: &Path) -> String {
        let path = dir.join("source.png");
        image::RgbaImage::from_pixel(64, 32, image::Rgba([10, 20, 30, 255]))
            .save(&path)
            .unwrap();
        path.to_string_lossy().into_owned()
    }

    /// The whole of #1694 for this cache: the picture is a file, and what comes
    /// back names it. The source's true size still comes back with it.
    #[test]
    fn a_thumbnail_is_written_as_a_file_and_named_rather_than_inlined() {
        let dir = temp_dir("write");
        let path = source(&dir);
        let cache = dir.join("cache");

        let out = image_info_cached(&path, 16, Some(&cache)).unwrap();
        assert_eq!((out.width, out.height), (64, 32));
        assert_eq!(out.data_url, None);
        let name = out.file.expect("the thumbnail is named");
        assert_eq!(&std::fs::read(cache.join(&name)).unwrap()[1..4], b"PNG");

        // And a second ask answers from disk without decoding the source again,
        // which is only visible as the same name over the same bytes.
        let again = image_info_cached(&path, 16, Some(&cache)).unwrap();
        assert_eq!(again.file.as_deref(), Some(name.as_str()));
        assert_eq!((again.width, again.height), (64, 32));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_card_takes_the_first_picture_it_can_read_and_none_is_no_error() {
        let dir = temp_dir("card-first");
        let cache = dir.join("cache");
        let gone = dir.join("gone/map.jpg").to_string_lossy().into_owned();
        assert!(card_picture(&[], Some(&cache)).is_none());
        assert!(card_picture(std::slice::from_ref(&gone), Some(&cache)).is_none());
        let shown = card_picture(&[gone, source(&dir)], Some(&cache)).unwrap();
        assert_eq!((shown.width, shown.height), (64, 32));
    }

    #[test]
    fn a_card_draws_a_square_minimap_in_the_shape_of_its_map() {
        let dir = temp_dir("card-shape");
        let shape = |file: &str| {
            let path = dir.join(file);
            image::RgbImage::new(16, 16).save(&path).unwrap();
            let paths = [path.to_string_lossy().into_owned()];
            let shown = card_picture(&paths, Some(&dir.join("cache"))).unwrap();
            (shown.width, shown.height)
        };
        assert_eq!(shape("grass.jpg"), (16, 16), "there is no map beside it");
        // A map of 8 by 4 squares.
        grass_smf(&dir, 8, None);
        assert_eq!(shape("grass.jpg"), (8, 4));
        assert_eq!(shape("minimap.png"), (8, 4));
        assert_eq!(shape("texture.png"), (16, 16));
        grass_smf(&dir, 0, None);
        assert_eq!(shape("grass.jpg"), (16, 16));
    }

    #[test]
    fn a_card_shows_a_picture_that_was_written_again() {
        let dir = temp_dir("card-again");
        let cache = dir.join("cache");
        let paths = [source(&dir)];
        let before = card_picture(&paths, Some(&cache)).unwrap().file;
        image::RgbImage::new(16, 16).save(&paths[0]).unwrap();
        let after = card_picture(&paths, Some(&cache)).unwrap();
        assert_ne!(after.file, before);
        assert_eq!(after.width, 16);
    }

    #[test]
    fn a_card_reads_a_large_picture_only_from_the_copy_of_the_preview() {
        let dir = temp_dir("card-large");
        let cache = dir.join("cache");
        let texture = dir.join("texture.png");
        image::RgbImage::from_pixel(PREVIEW_SIDE + 1, 16, image::Rgb([200, 0, 0]))
            .save(&texture)
            .unwrap();
        let paths = [texture.to_string_lossy().into_owned(), source(&dir)];
        // Passed over for the next one while the preview has not read it.
        assert_eq!(card_picture(&paths, Some(&cache)).unwrap().width, 64);
        assert!(card_picture(&paths[..1], None).is_none());

        image_info_cached(&paths[0], PREVIEW_SIDE, Some(&cache)).unwrap();
        let shown = card_picture(&paths, Some(&cache)).unwrap();
        assert_eq!(shown.width, PREVIEW_SIDE + 1);
        let small = open_image(cache.join(shown.file.unwrap())).unwrap();
        assert_eq!(small.width(), CARD_SIDE);
        assert_eq!(small.to_rgb8().get_pixel(5, 0).0, [200, 0, 0]);
    }

    #[test]
    fn half_of_a_cached_pair_is_a_miss() {
        let dir = temp_dir("half-pair");
        let path = source(&dir);
        let cache = dir.join("cache");
        let thumb = image_info_cached(&path, 16, Some(&cache))
            .unwrap()
            .file
            .unwrap();
        let (_, _, heights) = height_words_cached(&path, 8, Some(&cache)).unwrap();
        for gone in [
            thumb.clone(),
            thumb.replace(".png", ".json"),
            heights.clone(),
            heights.replace(".bin", ".json"),
        ] {
            std::fs::remove_file(cache.join(&gone)).unwrap();
            image_info_cached(&path, 16, Some(&cache)).unwrap();
            height_words_cached(&path, 8, Some(&cache)).unwrap();
            assert!(cache.join(&gone).is_file(), "{gone} is written again");
        }
    }

    #[test]
    fn a_write_over_the_budget_drops_what_was_unused_longest_and_keeps_itself() {
        let dir = temp_dir("budget");
        let path = source(&dir);
        let cache = dir.join("cache");
        std::fs::create_dir_all(&cache).unwrap();
        // Holes, so that neither takes any disk.
        let aged = |name: &str, age: u64| {
            let file = std::fs::File::create(cache.join(name)).unwrap();
            file.set_len(CACHE_BUDGET * 3 / 4).unwrap();
            let used = std::time::SystemTime::now() - std::time::Duration::from_secs(age);
            file.set_modified(used).unwrap();
        };
        aged("old-cut.bin", 900);
        aged("new-tile.bin", 10);
        let thumb = image_info_cached(&path, 16, Some(&cache))
            .unwrap()
            .file
            .unwrap();
        assert!(cache.join(&thumb).is_file());
        assert!(cache.join("new-tile.bin").is_file());
        assert!(!cache.join("old-cut.bin").exists());
    }

    /// With no cache dir there is no file to point at, so a preview still gets
    /// its picture, just inline.
    #[test]
    fn a_thumbnail_with_nowhere_to_go_falls_back_to_base64() {
        let dir = temp_dir("inline");
        let out = image_info_cached(&source(&dir), 16, None).unwrap();
        assert_eq!(out.file, None);
        assert!(out.data_url.unwrap().starts_with("data:image/png;base64,"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A cache clean takes the PNG and leaves the size record. Answering from
    /// that record would name a file that is not there.
    #[test]
    fn a_record_whose_thumbnail_file_is_gone_re_decodes() {
        let dir = temp_dir("gone");
        let path = source(&dir);
        let cache = dir.join("cache");

        let first = image_info_cached(&path, 16, Some(&cache)).unwrap();
        let name = first.file.unwrap();
        std::fs::remove_file(cache.join(&name)).unwrap();

        let again = image_info_cached(&path, 16, Some(&cache)).unwrap();
        assert_eq!(again.file.as_deref(), Some(name.as_str()));
        assert!(cache.join(&name).is_file(), "the picture is written again");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unreadable_source_is_an_error_rather_than_an_empty_thumbnail() {
        let dir = temp_dir("bad");
        let path = dir.join("not-an-image.png");
        std::fs::write(&path, b"nonsense").unwrap();
        assert!(image_info_cached(&path.to_string_lossy(), 16, None).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The `.smf` path `mc_decompile` hands back for `input` (#6048).
    fn decompiled_smf_path(input: &Path) -> String {
        let go = Cancel::default();
        let (directory, mapfile) =
            decompile_map(input, None, Take::Minimap, &|_| {}, None, &go, false).unwrap();
        decompile_output(&directory, &mapfile, 0)["smfPath"]
            .as_str()
            .unwrap()
            .to_string()
    }

    #[test]
    fn an_archive_decompile_names_the_smf_it_extracted() {
        let dir = temp_dir("smf-path-archive");
        let sdz = dir.join("MyMap.sdz");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&sdz).unwrap());
        zip.start_file("maps/MyMap.smf", zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::Write::write_all(&mut zip, &whole_smf()).unwrap();
        zip.finish().unwrap();

        let smf = dir.join("MyMap-edit.sdd").join("maps").join("MyMap.smf");
        assert_eq!(decompiled_smf_path(&sdz), smf.to_string_lossy());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_smf_decompile_names_the_input() {
        let dir = temp_dir("smf-path-smf");
        let smf = dir.join("MyMap.smf");
        std::fs::write(&smf, whole_smf()).unwrap();
        assert_eq!(decompiled_smf_path(&smf), smf.to_string_lossy());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A 4 by 4 square map whose 2 by 2 metal map reads 1, 2 on its north row
    /// and 3, 4 on its south row.
    fn square_smf(dir: &Path) -> String {
        let mut b = vec![0u8; 80];
        b[..15].copy_from_slice(b"spring map file");
        b[24..28].copy_from_slice(&4i32.to_le_bytes());
        b[28..32].copy_from_slice(&4i32.to_le_bytes());
        b[32..36].copy_from_slice(&8i32.to_le_bytes());
        b[52..56].copy_from_slice(&80u32.to_le_bytes());
        b[68..72].copy_from_slice(&130u32.to_le_bytes());
        b.extend_from_slice(&[0u8; 50]);
        b.extend_from_slice(&[1, 2, 3, 4]);
        let path = dir.join("square.smf");
        std::fs::write(&path, &b).unwrap();
        "square.smf".into()
    }

    /// #5106: the metal map mapdecompile wrote was upside down. Whatever it
    /// wrote, the decompiled folder ends up with the `.smf`'s own metal map,
    /// north row at the top of the picture.
    #[test]
    fn the_decompiled_metal_map_has_north_at_the_top() {
        let dir = temp_dir("metal-png");
        let mapfile = square_smf(&dir);
        // What mapdecompile 1.3.0 leaves behind: the same map flipped.
        image::GrayImage::from_raw(2, 2, vec![3, 4, 1, 2])
            .unwrap()
            .save(dir.join("metalmap.png"))
            .unwrap();

        write_metal_png(&dir, &mapfile).unwrap();

        let png = image::open(dir.join("metalmap.png")).unwrap().into_luma8();
        assert_eq!(png.dimensions(), (2, 2));
        assert_eq!(png.into_raw(), vec![1, 2, 3, 4]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_map_with_no_metal_map_inside_it_is_an_error() {
        let dir = temp_dir("metal-missing");
        let mapfile = square_smf(&dir);
        let mut b = std::fs::read(dir.join(&mapfile)).unwrap();
        b.truncate(131);
        std::fs::write(dir.join(&mapfile), &b).unwrap();
        assert!(write_metal_png(&dir, &mapfile)
            .unwrap_err()
            .contains("no metal map"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A 4 by 4 square map, so a 1 by 1 grass map, with a vegetation extra
    /// header when `grass` is given, after one header of another kind.
    fn grass_smf(dir: &Path, mapx: i32, grass: Option<&[u8]>) -> String {
        let mut b = vec![0u8; 80];
        b[..15].copy_from_slice(b"spring map file");
        b[24..28].copy_from_slice(&mapx.to_le_bytes());
        b[28..32].copy_from_slice(&4i32.to_le_bytes());
        if let Some(grass) = grass {
            b[76..80].copy_from_slice(&2i32.to_le_bytes());
            for word in [12i32, 9, 0, 4, 1, 104] {
                b.extend_from_slice(&word.to_le_bytes());
            }
            b.extend_from_slice(grass);
        }
        std::fs::write(dir.join("grass.smf"), &b).unwrap();
        "grass.smf".into()
    }

    #[test]
    fn the_decompiled_grass_map_holds_the_smf_values_north_row_first() {
        let dir = temp_dir("grass-png");
        let mapfile = grass_smf(&dir, 8, Some(&[0, 255]));
        write_grass_png(&dir, &mapfile).unwrap();
        let png = image::open(dir.join("vegmap.png")).unwrap();
        assert_eq!(png.color(), image::ColorType::L8);
        let png = png.into_luma8();
        assert_eq!(png.dimensions(), (2, 1));
        assert_eq!(png.into_raw(), vec![0, 255]);
        let files = vec!["vegmap.png".to_string()];
        assert_eq!(match_sources(&files).vegmap, files.first().cloned());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_map_with_no_grass_writes_no_grass_map() {
        for grass in [None, Some(&[0u8, 0][..])] {
            let dir = temp_dir("grass-none");
            let mapfile = grass_smf(&dir, 8, grass);
            write_grass_png(&dir, &mapfile).unwrap();
            assert!(!dir.join("vegmap.png").exists());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_grass_map_cut_short_is_an_error() {
        let dir = temp_dir("grass-short");
        let mapfile = grass_smf(&dir, 8, Some(&[1]));
        assert!(write_grass_png(&dir, &mapfile)
            .unwrap_err()
            .contains("grass map"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Byte layers of a compiled `.smf` read straight from its pointers: the
    /// heights, the type map, the metal map and the features as
    /// `(name, x, z, heading)`.
    struct Layers {
        heights: Vec<u8>,
        types: Vec<u8>,
        metal: Vec<u8>,
        features: Vec<(String, f32, f32, f32)>,
    }

    fn read_layers(path: &Path) -> Layers {
        let b = std::fs::read(path).unwrap();
        let int = |at: usize| i32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        let float = |at: usize| f32::from_le_bytes(b[at..at + 4].try_into().unwrap());
        let (mapx, mapy) = (int(24) as usize, int(28) as usize);
        let cells = mapx / 2 * mapy / 2;
        let slice = |ptr: usize, len: usize| b[int(ptr) as usize..int(ptr) as usize + len].to_vec();
        let mut at = int(72) as usize;
        let (types, count) = (int(at), int(at + 4));
        at += 8;
        let mut names = Vec::new();
        for _ in 0..types {
            let end = at + b[at..].iter().position(|&c| c == 0).unwrap();
            names.push(String::from_utf8(b[at..end].to_vec()).unwrap());
            at = end + 1;
        }
        let features = (0..count as usize)
            .map(|i| {
                let f = at + 24 * i;
                (
                    names[int(f) as usize].clone(),
                    float(f + 4),
                    float(f + 12),
                    float(f + 16),
                )
            })
            .collect();
        Layers {
            heights: slice(52, (mapx + 1) * (mapy + 1) * 2),
            types: slice(56, cells),
            metal: slice(68, cells),
            features,
        }
    }

    /// Mean difference per channel between two pictures of one size, and
    /// between the first and the second turned upside down.
    fn difference_in_place_and_flipped(a: &image::RgbImage, b: &image::RgbImage) -> (f64, f64) {
        let flipped = image::imageops::flip_vertical(b);
        let mean = |other: &image::RgbImage| {
            let total: u64 = a
                .as_raw()
                .iter()
                .zip(other.as_raw())
                .map(|(x, y)| u64::from(x.abs_diff(*y)))
                .sum();
            total as f64 / a.as_raw().len() as f64
        };
        (mean(b), mean(&flipped))
    }

    fn run(bin: &Path, dir: &Path, args: &[&str]) {
        let out = std::process::Command::new(bin)
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{} failed: {}",
            bin.display(),
            String::from_utf8_lossy(&out.stderr)
        );
    }

    /// #5106 end to end: compile a map from made-up sources, decompile it the
    /// way the Decompile page does, compile what that wrote, and check every
    /// layer of the second map is where it was in the first.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile and mapdecompile in COILBOX_MAPCONV_DIR"]
    fn a_decompiled_map_compiles_back_with_every_layer_in_place() {
        let tools = PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap());
        let (compile, decompile) = (tools.join("mapcompile"), tools.join("mapdecompile"));
        let root = temp_dir("round-trip");
        let (src, first, second) = (root.join("src"), root.join("first"), root.join("second"));
        for d in [&src, &first, &second] {
            std::fs::create_dir_all(d).unwrap();
        }

        // A 128 by 128 square map. Every source differs from itself upside
        // down, so a flip in any layer shows.
        let texture = image::RgbImage::from_fn(1024, 1024, |x, y| {
            image::Rgb([(x / 4) as u8, (y / 4) as u8, 0])
        });
        texture.save(src.join("minimap.png")).unwrap();
        // #6478: a clear square, away from the middle so a flip shows.
        let clear = |x: u32, y: u32| (256..384).contains(&x) && (128..256).contains(&y);
        image::RgbaImage::from_fn(1024, 1024, |x, y| {
            let [r, g, b] = texture.get_pixel(x, y).0;
            image::Rgba([r, g, b, if clear(x, y) { 0 } else { 255 }])
        })
        .save(src.join("texture.png"))
        .unwrap();
        image::ImageBuffer::<image::Luma<u16>, _>::from_fn(129, 129, |x, y| {
            image::Luma([((y * 129 + x) * 3) as u16])
        })
        .save(src.join("heightmap.png"))
        .unwrap();
        // mapcompile turns grey 91, 182 and 203 into one less, so the metal
        // here keeps to the levels it reads back exactly.
        let metal: Vec<u8> = (0..64 * 64u32)
            .map(|i| match (i % 64 * 3 + i / 64) as u8 {
                v @ (91 | 182 | 203) => v + 1,
                v => v,
            })
            .collect();
        assert!(!metal.iter().any(|v| [91, 182, 203].contains(v)));
        image::GrayImage::from_raw(64, 64, metal.clone())
            .unwrap()
            .save(src.join("metalmap.png"))
            .unwrap();
        image::GrayImage::from_fn(64, 64, |x, y| image::Luma([((x + 2 * y) % 8) as u8]))
            .save(src.join("typemap.png"))
            .unwrap();
        std::fs::write(src.join("features.txt"), "rock1 100 50 900 90\n").unwrap();

        let compile_from = |from: &Path, out: &Path| {
            let file = |name: &str| from.join(name).to_string_lossy().into_owned();
            run(
                &compile,
                out,
                &[
                    "-t",
                    &file("texture.png"),
                    "-h",
                    &file("heightmap.png"),
                    "-m",
                    &file("metalmap.png"),
                    "-z",
                    &file("typemap.png"),
                    "-minimap",
                    &file("minimap.png"),
                    "-features",
                    &file("features.txt"),
                    "-minh",
                    "0",
                    "-maxh",
                    "100",
                    "-noclamp",
                    "-ct",
                    "1",
                    "-o",
                    "rt",
                ],
            );
        };
        // Links are cleared at the names the two write, so the lists must hold them all.
        let unknown = |dir: &Path| {
            let mut names: Vec<_> = std::fs::read_dir(dir)
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            names.retain(|name| !sidecar::compiled_files("rt").contains(name));
            names
        };
        compile_from(&src, &first);
        assert!(unknown(&first).is_empty(), "{:?}", unknown(&first));
        for name in ["rt.smf", "rt.smt"] {
            std::fs::copy(first.join(name), second.join(name)).unwrap();
        }
        run(
            &decompile,
            &second,
            &[
                "-directory",
                &second.to_string_lossy(),
                "-mapfile",
                "rt.smf",
            ],
        );
        for name in unknown(&second) {
            assert!(sidecar::DECOMPILED_FILES.contains(&name.as_str()), "{name}");
        }
        write_metal_png(&second, "rt.smf").unwrap();
        let third = root.join("third");
        std::fs::create_dir_all(&third).unwrap();
        compile_from(&second, &third);

        let (a, b) = (
            read_layers(&first.join("rt.smf")),
            read_layers(&third.join("rt.smf")),
        );
        // #5115: with -noclamp the compiler keeps the heightmap's own values
        // rather than stretching them to the full range.
        let source_heights: Vec<u8> = (0..129 * 129u32)
            .flat_map(|i| ((i * 3) as u16).to_le_bytes())
            .collect();
        assert!(
            a.heights == source_heights,
            "mapcompile -noclamp changed the heights"
        );
        assert_eq!(a.metal, metal, "mapcompile reads the metal north row first");
        assert!(a.heights == b.heights, "the heights moved");
        assert!(a.types == b.types, "the type map moved");
        assert!(a.metal == b.metal, "the metal moved");
        assert_eq!(a.features.len(), 1);
        assert_eq!(b.features.len(), 1);
        let ((an, ax, az, ah), (bn, bx, bz, bh)) = (&a.features[0], &b.features[0]);
        assert_eq!((an, ax, az), (bn, bx, bz), "the feature moved");
        // The headings pass through features.txt as degrees printed with %f.
        assert!(
            (ah - bh).abs() < 1.0,
            "the feature turned from {ah} to {bh}"
        );

        // The texture and minimap are DXT1 compressed, so they come back close
        // rather than exact. Each must be closer the way round it went in.
        for name in ["texture.png", "minimap.png"] {
            let back = image::open(second.join(name)).unwrap().into_rgb8();
            let (in_place, flipped) = difference_in_place_and_flipped(&texture, &back);
            assert!(
                in_place < flipped,
                "{name} came back upside down: {in_place} against {flipped}"
            );
        }

        // The square is clear at every level of the first compile, of the
        // recompile, and of one given opaque mip textures.
        let fourth = root.join("fourth");
        std::fs::create_dir_all(&fourth).unwrap();
        let opaque: Vec<PathBuf> = (1..=3u32)
            .map(|level| {
                let path = src.join(format!("opaque{level}.png"));
                image::RgbImage::new(1024 >> level, 1024 >> level)
                    .save(&path)
                    .unwrap();
                path
            })
            .collect();
        let opts = serde_json::from_value(serde_json::json!({
            "maintexture": src.join("texture.png"),
            "mip1": opaque[0],
            "mip2": opaque[1],
            "mip3": opaque[2],
            "outSuffix": "rt",
        }))
        .unwrap();
        let args = build_compile_args(&{
            let holes = mip_holes::read(&src.join("texture.png"));
            mip_holes::apply(opts, holes, &fourth).unwrap()
        });
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        run(&compile, &fourth, &args);
        for dir in [&first, &third, &fourth] {
            run(
                &decompile,
                dir,
                &[
                    "-directory",
                    &dir.to_string_lossy(),
                    "-mapfile",
                    "rt.smf",
                    "-mips",
                ],
            );
            for (level, name) in ["texture", "mip1", "mip2", "mip3"].iter().enumerate() {
                let back = image::open(dir.join(format!("{name}.png")))
                    .unwrap()
                    .into_rgba8();
                for (x, y, pixel) in back.enumerate_pixels() {
                    let want = if clear(x << level, y << level) {
                        0
                    } else {
                        255
                    };
                    assert_eq!(pixel[3], want, "{name} of {} at {x},{y}", dir.display());
                }
            }
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6160 end to end: compile every grass value, write the grass map the way
    /// Decompile does, compile that, and read the same values back.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn a_decompiled_grass_map_compiles_back_with_its_values() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("grass-round-trip");
        let (first, second) = (root.join("first"), root.join("second"));
        for d in [&first, &second] {
            std::fs::create_dir_all(d).unwrap();
        }
        let texture = root.join("texture.png");
        image::RgbImage::new(1024, 1024).save(&texture).unwrap();
        let compile_with = |grass: &Path, out: &Path| {
            run(
                &compile,
                out,
                &[
                    "-t",
                    &texture.to_string_lossy(),
                    "-v",
                    &grass.to_string_lossy(),
                    "-o",
                    "rt",
                ],
            );
        };

        // The 32 by 32 grass map of a 128 square map, holding all 256 values.
        // The first compile misreads three of them, so put those in by hand.
        let values: Vec<u8> = (0..32 * 32u32).map(|i| i as u8).collect();
        let source = root.join("vegmap.png");
        image::GrayImage::new(32, 32).save(&source).unwrap();
        compile_with(&source, &first);
        let mut smf = std::fs::read(first.join("rt.smf")).unwrap();
        let at = i32::from_le_bytes(smf[88..92].try_into().unwrap()) as usize;
        smf[at..at + values.len()].copy_from_slice(&values);
        std::fs::write(first.join("rt.smf"), &smf).unwrap();

        write_grass_png(&first, "rt.smf").unwrap();
        compile_with(&first.join("vegmap.png"), &second);
        let (_, _, back) = smf::read_smf_grass(&second.join("rt.smf"))
            .unwrap()
            .unwrap();
        assert_eq!(back, values);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6076 end to end: write the drawn metal map, compile it, and read the
    /// map's own metal map back. Every value `metalImage.ts` writes arrives,
    /// and a sample on the image's top row is in the north of the map.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn a_drawn_metal_map_compiles_with_north_at_the_top() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("placed-metal");
        let (src, out) = (root.join("src"), root.join("out"));
        for d in [&src, &out] {
            std::fs::create_dir_all(d).unwrap();
        }
        image::RgbImage::new(1024, 1024)
            .save(src.join("texture.png"))
            .unwrap();

        // Every byte but the three mapcompile misreads, along the north rows.
        let cells: Vec<(u32, u8)> = (0..=255u8)
            .filter(|v| ![91, 182, 203].contains(v))
            .enumerate()
            .map(|(i, v)| (i as u32, v))
            .collect();
        let opts: CompileOpts = serde_json::from_value(serde_json::json!({
            "maintexture": src.join("texture.png"),
            "outSuffix": "placed",
        }))
        .unwrap();
        let opts = metal_image::apply(
            opts,
            Some(metal_image::Placed {
                folder: src.to_string_lossy().into_owned(),
                width: 64,
                height: 64,
                cells: cells.clone(),
            }),
            &out,
        )
        .unwrap();
        let args = build_compile_args(&opts);
        run(
            &compile,
            &out,
            &args.iter().map(String::as_str).collect::<Vec<_>>(),
        );

        let mut want = vec![0u8; 64 * 64];
        for (at, byte) in cells {
            want[at as usize] = byte;
        }
        assert_eq!(read_layers(&out.join("placed.smf")).metal, want);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6093 end to end: compile from a raw heightmap and from one the size of
    /// the texture, and read each map's own heights back. Both arrive as
    /// Coilbox converted them.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn a_raw_and_an_oversized_heightmap_compile_to_the_converted_heights() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("converted-height");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        image::RgbImage::new(1024, 1024)
            .save(src.join("texture.png"))
            .unwrap();
        let words: Vec<u16> = (0..129 * 129u32).map(|i| (i * 3) as u16).collect();
        let raw: Vec<u8> = words.iter().flat_map(|w| w.to_le_bytes()).collect();
        std::fs::write(src.join("heightmap.raw"), raw).unwrap();
        image::ImageBuffer::<image::Luma<u16>, _>::from_fn(1024, 1024, |x, y| {
            image::Luma([(x * 40 + y * 20) as u16])
        })
        .save(src.join("big.png"))
        .unwrap();

        for (name, source) in [("raw", "heightmap.raw"), ("big", "big.png")] {
            let out = root.join(name);
            std::fs::create_dir_all(&out).unwrap();
            let opts: CompileOpts = serde_json::from_value(serde_json::json!({
                "maintexture": src.join("texture.png"),
                "outSuffix": name,
                "heightmap": src.join(source),
                "noclamp": true,
            }))
            .unwrap();
            let convert = serde_json::from_value(serde_json::json!({ "folder": out }));
            let opts = heightmap::apply(opts, Some(convert.unwrap()), &out).unwrap();
            let converted = out.join(heightmap::WRITTEN_FILE);
            assert_eq!(opts.heightmap.as_deref(), converted.to_str());
            let want = image::open(&converted).unwrap().into_luma16().into_raw();
            let args = build_compile_args(&opts);
            run(
                &compile,
                &out,
                &args.iter().map(String::as_str).collect::<Vec<_>>(),
            );
            let smf = out.join(format!("{name}.smf"));
            let at = smf::locate_smf_heights(&smf).unwrap();
            let bytes = smf::read_smf_heights(&smf, &at).unwrap();
            let got: Vec<u16> = bytes
                .as_chunks::<2>()
                .0
                .iter()
                .map(|b| u16::from_le_bytes(*b))
                .collect();
            assert_eq!(got, want, "{name}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6137 end to end: compile an author's colour metal map and a grey one,
    /// and read each map's own metal map back. A colour image compiles as its
    /// red channel, and a grey one is compiled as it is.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn a_metal_map_compiles_as_its_red_channel() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("red-metal");
        let src = root.join("src");
        std::fs::create_dir_all(&src).unwrap();
        image::RgbImage::new(1024, 1024)
            .save(src.join("texture.png"))
            .unwrap();

        // A block of one value in the north west corner, on a bare map.
        let block = |x: u32, y: u32| x < 8 && y < 8;
        image::RgbImage::from_fn(64, 64, |x, y| {
            image::Rgb([if block(x, y) { 255 } else { 0 }, 0, 0])
        })
        .save(src.join("red.png"))
        .unwrap();
        image::GrayImage::from_fn(64, 64, |x, y| {
            image::Luma([if block(x, y) { 200 } else { 0 }])
        })
        .save(src.join("grey.png"))
        .unwrap();

        for (file, byte) in [("red.png", 255), ("grey.png", 200)] {
            let out = root.join(file.trim_end_matches(".png"));
            std::fs::create_dir_all(&out).unwrap();
            let opts: CompileOpts = serde_json::from_value(serde_json::json!({
                "maintexture": src.join("texture.png"),
                "metalmap": src.join(file),
                "outSuffix": "m",
            }))
            .unwrap();
            let opts = metal_image::apply(opts, None, &out).unwrap();
            let args = build_compile_args(&opts);
            run(
                &compile,
                &out,
                &args.iter().map(String::as_str).collect::<Vec<_>>(),
            );

            let want: Vec<u8> = (0..64 * 64u32)
                .map(|i| if block(i % 64, i / 64) { byte } else { 0 })
                .collect();
            assert_eq!(read_layers(&out.join("m.smf")).metal, want, "{file}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6147 end to end: compile with no Minimap file and read the map's own
    /// minimap back. It is the texture, the right way up.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn a_map_compiled_without_a_minimap_file_gets_one_from_its_texture() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("default-minimap");
        let (src, out) = (root.join("src"), root.join("out"));
        for d in [&src, &out] {
            std::fs::create_dir_all(d).unwrap();
        }
        let texture = image::RgbImage::from_fn(1024, 1024, |x, y| {
            image::Rgb([(x / 4) as u8, (y / 4) as u8, 128])
        });
        texture.save(src.join("texture.png")).unwrap();

        let opts: CompileOpts = serde_json::from_value(serde_json::json!({
            "maintexture": src.join("texture.png"),
            "outSuffix": "m",
        }))
        .unwrap();
        let args = build_compile_args(&minimap::apply(opts, None, None, &out).unwrap());
        run(
            &compile,
            &out,
            &args.iter().map(String::as_str).collect::<Vec<_>>(),
        );

        // The minimap is DXT1 at the offset held at byte 64, largest first.
        let smf = std::fs::read(out.join("m.smf")).unwrap();
        let at = i32::from_le_bytes(smf[64..68].try_into().unwrap()) as usize;
        let mut rgba = vec![0u8; 1024 * 1024 * 4];
        texpresso::Format::Bc1.decompress(&smf[at..at + 512 * 1024], 1024, 1024, &mut rgba);
        let back =
            image::DynamicImage::ImageRgba8(image::RgbaImage::from_raw(1024, 1024, rgba).unwrap())
                .into_rgb8();

        assert!(back.pixels().any(|p| p.0 != [0, 0, 0]), "all black");
        let (in_place, flipped) = difference_in_place_and_flipped(&texture, &back);
        assert!(
            in_place < 8.0 && in_place < flipped,
            "the minimap is not the texture: {in_place}, {flipped} flipped"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    /// #6082 end to end: write the features file from placed features, compile
    /// it, and read each feature's stored heading back as the engine will turn
    /// it. Each must face the way it was placed, to within one heading step.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile in COILBOX_MAPCONV_DIR"]
    fn placed_features_compile_to_the_place_and_angle_they_were_given() {
        let compile =
            PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap()).join("mapcompile");
        let root = temp_dir("placed-features");
        let (src, out) = (root.join("src"), root.join("out"));
        for d in [&src, &out] {
            std::fs::create_dir_all(d).unwrap();
        }
        image::RgbImage::from_fn(1024, 1024, |x, y| {
            image::Rgb([(x / 4) as u8, (y / 4) as u8, 0])
        })
        .save(src.join("texture.png"))
        .unwrap();
        image::ImageBuffer::<image::Luma<u16>, _>::from_fn(129, 129, |x, y| {
            image::Luma([((y * 129 + x) * 3) as u16])
        })
        .save(src.join("heightmap.png"))
        .unwrap();

        let angles = [
            0.0, 45.0, 90.0, 135.0, 180.0, 225.0, 270.0, 315.0, 359.0, 12.34,
        ];
        let placed: Vec<features::Authored> = angles
            .iter()
            .enumerate()
            .map(|(i, rot)| features::Authored {
                name: "wreck".into(),
                x: 100.0 + 50.0 * i as f64,
                z: 400.0,
                rot: *rot,
            })
            .collect();
        let file = features::write_file(&src, &placed).unwrap();

        let path = |name: &str| src.join(name).to_string_lossy().into_owned();
        run(
            &compile,
            &out,
            &[
                "-t",
                &path("texture.png"),
                "-h",
                &path("heightmap.png"),
                "-features",
                &file.to_string_lossy(),
                "-minh",
                "0",
                "-maxh",
                "100",
                "-noclamp",
                "-ct",
                "1",
                "-o",
                "placed",
            ],
        );

        let read = read_layers(&out.join("placed.smf"));
        assert_eq!(read.features.len(), placed.len());
        let step = std::f64::consts::PI / 32768.0;
        for want in &placed {
            let (name, _, z, heading) = read
                .features
                .iter()
                .find(|(_, x, _, _)| f64::from(*x) == want.x)
                .unwrap_or_else(|| panic!("no feature at x {}", want.x));
            assert_eq!(name, "wreck");
            assert_eq!(f64::from(*z), want.z);
            // The engine casts the stored float to a short and reads it as a
            // heading, where 32768 is a half turn.
            let got = f64::from(f32::from(*heading as i32 as i16)) * step;
            let turn = std::f64::consts::TAU;
            let d = (got - want.rot.to_radians()).rem_euclid(turn);
            assert!(
                d.min(turn - d) <= step,
                "{} degrees was stored as {heading} and turns {} steps out",
                want.rot,
                d.min(turn - d) / step
            );
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    fn fixture_map() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join(
            "../coilbox-unitsync-worker/tests/fixtures/map_features/maps/map-features-fixture.sdd/maps/placedfixture.smf",
        )
    }

    /// A whole 4 by 4 square map around the fixture map's features. The fixture
    /// itself is a header and its features, with no layers to take out.
    fn whole_smf() -> Vec<u8> {
        let fixture = std::fs::read(fixture_map()).unwrap();
        let features = u32::from_le_bytes(fixture[72..76].try_into().unwrap()) as usize;
        let mut b = vec![0u8; 80];
        b[..15].copy_from_slice(b"spring map file");
        let mut put = |at: usize, value: u32| b[at..at + 4].copy_from_slice(&value.to_le_bytes());
        put(24, 4);
        put(28, 4);
        put(32, 8);
        let (heights, types, metal, minimap) = (80, 130, 134, 138);
        put(52, heights);
        put(56, types);
        put(68, metal);
        put(64, minimap);
        put(72, minimap + 524_288);
        b.extend((0..25u16).flat_map(|i| (i * 2000 + 1).to_le_bytes()));
        b.extend([0, 1, 2, 3, 10, 20, 30, 40]);
        b.extend(std::iter::repeat_n(0x1f, 524_288));
        b.extend_from_slice(&fixture[features..]);
        b
    }

    fn file_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn each_choice_without_the_ground_picture_writes_its_files() {
        for (take, written) in [
            (
                Take::NoTexture,
                &[
                    "features.txt",
                    "heightmap.png",
                    "metalmap.png",
                    "minimap.png",
                    "typemap.png",
                ][..],
            ),
            (Take::Minimap, &["minimap.png"][..]),
        ] {
            let out = temp_dir(&format!("take-{take:?}"));
            let input = out.join("placedfixture.smf");
            std::fs::write(&input, whole_smf()).unwrap();
            let (dir, mapfile) = decompile_map(
                &input,
                Some(&out),
                take,
                &|_| {},
                None,
                &Cancel::default(),
                false,
            )
            .unwrap();
            assert_eq!(dir, out.join("placedfixture").join("maps"));
            let names = file_names(&dir);
            let mut wanted: Vec<String> = written.iter().map(|n| n.to_string()).collect();
            wanted.push(mapfile.clone());
            wanted.sort();
            assert_eq!(names, wanted);
            let minimap = image::open(dir.join("minimap.png")).unwrap();
            assert_eq!(minimap.dimensions(), (1024, 1024));
            if take == Take::NoTexture {
                let smf = dir.join(&mapfile);
                let png = image::open(dir.join("heightmap.png")).unwrap();
                assert_eq!(png.color(), image::ColorType::L16);
                let at = smf::locate_smf_heights(&smf).unwrap();
                let bytes: Vec<u8> = png
                    .into_luma16()
                    .into_raw()
                    .iter()
                    .flat_map(|w| w.to_le_bytes())
                    .collect();
                assert_eq!(bytes, smf::read_smf_heights(&smf, &at).unwrap());
                let listed = std::fs::read_to_string(dir.join("features.txt")).unwrap();
                assert_eq!(
                    listed.lines().count(),
                    smf::read_smf_features(&smf).unwrap().len()
                );
                assert_eq!(listed.lines().count(), 4);
            }
            let _ = std::fs::remove_dir_all(&out);
        }
    }

    /// Every file under `dir` with what it holds, by its path in `dir`.
    fn contents(dir: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
        let mut found = std::collections::BTreeMap::new();
        let mut folders = vec![dir.to_path_buf()];
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    folders.push(path);
                } else {
                    let bytes = std::fs::read(&path).unwrap();
                    found.insert(path.strip_prefix(dir).unwrap().to_path_buf(), bytes);
                }
            }
        }
        found
    }

    /// `coast.sdz` or `coast.sd7` in `dir`, holding a map.
    fn packed_map(dir: &Path, format: archive::Format) -> PathBuf {
        let source = temp_dir(&format!("cancel-source-{}", format.extension()));
        std::fs::write(source.join("coast.smf"), whole_smf()).unwrap();
        std::fs::write(source.join("coast.smt"), "tiles").unwrap();
        let info = "return { name = \"Coast\", version = \"1\" }\n";
        std::fs::write(source.join("mapinfo.lua"), info).unwrap();
        let packed = archive::pack_map(&source, "coast", format).unwrap().path;
        let input = dir.join(packed.file_name().unwrap());
        std::fs::rename(packed, &input).unwrap();
        let _ = std::fs::remove_dir_all(&source);
        input
    }

    /// An author's `coast-edit.sdd` from an earlier decompile, since changed.
    fn edited_copy(dir: &Path) -> PathBuf {
        let copy = dir.join("coast-edit.sdd");
        std::fs::create_dir_all(copy.join("maps")).unwrap();
        std::fs::write(copy.join("mapinfo.lua"), "-- my edit\nreturn {}\n").unwrap();
        std::fs::write(copy.join("maps/texture.png"), "my texture").unwrap();
        std::fs::write(copy.join("maps/notes.txt"), "mine").unwrap();
        copy
    }

    /// Decompiles for somebody who has agreed to replace a copy from before.
    fn decompile_map(
        input: &Path,
        output: Option<&Path>,
        take: Take,
        log: &dyn Fn(String),
        sidecar: Option<Sidecar>,
        cancel: &Cancel,
        mips: bool,
    ) -> Result<(PathBuf, String), String> {
        match super::decompile_map(input, output, take, log, sidecar, cancel, mips, true)? {
            Decompiled::Done(dir, mapfile) => Ok((dir, mapfile)),
            Decompiled::NeedsOverwrite(folder) => panic!("asked about {}", folder.display()),
        }
    }

    fn press(cancel: &Cancel) {
        cancel.0.store(true, Ordering::SeqCst);
    }

    const FORMATS: [archive::Format; 2] = [archive::Format::Sdz, archive::Format::Sd7];

    /// #6720.
    #[test]
    fn a_decompile_that_is_cancelled_writes_no_layers() {
        let dir = temp_dir("cancel-first");
        std::fs::write(dir.join("coast.smf"), whole_smf()).unwrap();
        packed_map(&dir, archive::Format::Sdz);
        packed_map(&dir, archive::Format::Sd7);
        let out = dir.join("out");
        std::fs::create_dir(&out).unwrap();
        let before = contents(&dir);
        let cancel = Cancel::default();
        press(&cancel);
        for name in ["coast.smf", "coast.sdz", "coast.sd7"] {
            for take in [Take::NoTexture, Take::Minimap] {
                for output in [None, Some(out.as_path())] {
                    let input = dir.join(name);
                    let done = decompile_map(&input, output, take, &|_| {}, None, &cancel, false);
                    assert_eq!(done.unwrap_err(), "run was cancelled", "{name}");
                    assert_eq!(contents(&dir), before, "{name}");
                    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 4, "{name}");
                    assert_eq!(std::fs::read_dir(&out).unwrap().count(), 0, "{name}");
                }
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_cancel_while_an_archive_is_extracted_stops_it_there() {
        for format in FORMATS {
            for edited in [false, true] {
                let dir = temp_dir(&format!("cancel-extract-{}", format.extension()));
                let input = packed_map(&dir, format);
                if edited {
                    edited_copy(&dir);
                }
                let before = contents(&dir);
                let cancel = Cancel::default();
                let lines = std::cell::RefCell::new(Vec::new());
                let log = |line: String| {
                    if line.starts_with("Extracting") {
                        press(&cancel);
                    }
                    lines.borrow_mut().push(line);
                };
                let run = |_: &Path, _: &str| -> Result<(), String> { panic!("it ran") };
                let done = decompile_map(
                    &input,
                    None,
                    Take::Everything,
                    &log,
                    Some(&run),
                    &cancel,
                    false,
                );
                assert_eq!(done.unwrap_err(), "run was cancelled");
                assert_eq!(lines.borrow().len(), 1, "it went on: {lines:?}");
                assert_eq!(contents(&dir), before);
                let left = std::fs::read_dir(&dir).unwrap().count();
                assert_eq!(left, 1 + usize::from(edited));
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    /// #7085.
    #[test]
    fn decompiling_an_archive_again_asks_before_it_writes_over_the_copy() {
        for format in FORMATS {
            for take in [Take::NoTexture, Take::Minimap, Take::Everything] {
                let dir = temp_dir(&format!("decompile-asks-{}", format.extension()));
                let input = packed_map(&dir, format);
                let copy = edited_copy(&dir);
                let before = contents(&dir);
                let texture = |dir: &Path, _: &str| {
                    std::fs::write(dir.join("texture.png"), "whole").unwrap();
                    Ok(())
                };
                let run = (take == Take::Everything).then_some(&texture as Sidecar);
                let go = Cancel::default();
                let decompile = |overwrite| {
                    super::decompile_map(&input, None, take, &|_| {}, run, &go, false, overwrite)
                        .unwrap()
                };
                assert_eq!(decompile(false), Decompiled::NeedsOverwrite(copy.clone()));
                assert_eq!(contents(&dir), before);
                assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);

                let done = Decompiled::Done(copy.join("maps"), "coast.smf".into());
                assert_eq!(decompile(true), done);
                let now = contents(&copy);
                assert_ne!(now[Path::new("mapinfo.lua")], b"-- my edit\nreturn {}\n");
                assert_eq!(now[Path::new("maps/notes.txt")], b"mine");
                let _ = std::fs::remove_dir_all(&dir);
            }
        }
    }

    #[test]
    fn the_first_decompile_of_an_archive_does_not_ask() {
        let dir = temp_dir("decompile-first");
        let input = packed_map(&dir, archive::Format::Sdz);
        let go = Cancel::default();
        let done = super::decompile_map(
            &input,
            None,
            Take::Minimap,
            &|_| {},
            None,
            &go,
            false,
            false,
        );
        let maps = dir.join("coast-edit.sdd/maps");
        assert_eq!(
            done.unwrap(),
            Decompiled::Done(maps.clone(), "coast.smf".into())
        );
        assert!(maps.join("minimap.png").is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The folder was put there by something else while the decompile ran.
    #[test]
    fn a_copy_that_appears_during_a_decompile_is_asked_about() {
        let dir = temp_dir("decompile-appears");
        let input = packed_map(&dir, archive::Format::Sdz);
        let go = Cancel::default();
        for fails in [false, true] {
            let run = |_: &Path, _: &str| {
                edited_copy(&dir);
                match fails {
                    true => Err("no tiles".to_string()),
                    false => Ok(()),
                }
            };
            let take = Take::Everything;
            let done =
                super::decompile_map(&input, None, take, &|_| {}, Some(&run), &go, false, false);
            let copy = dir.join("coast-edit.sdd");
            match fails {
                true => assert_eq!(done.unwrap_err(), "no tiles"),
                false => assert_eq!(done.unwrap(), Decompiled::NeedsOverwrite(copy.clone())),
            }
            assert_eq!(contents(&copy).len(), 3);
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
            std::fs::remove_dir_all(&copy).unwrap();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A map in its own folder, with files of the author's at names a decompile writes.
    #[test]
    fn a_cancel_in_a_map_s_own_folder_puts_back_what_was_there() {
        let dir = temp_dir("cancel-in-place");
        std::fs::write(dir.join("coast.smf"), whole_smf()).unwrap();
        for name in ["texture.png", "features.txt", "vegmap.png", "notes.txt"] {
            std::fs::write(dir.join(name), format!("my {name}")).unwrap();
        }
        let before = contents(&dir);
        let cancel = Cancel::default();
        let home = dir.clone();
        // `mapdecompile` stopped part way.
        let stopped = |dir: &Path, _: &str| {
            std::fs::write(dir.join("heightmap.png"), "whole").unwrap();
            std::fs::write(dir.join("texture.png"), "hal").unwrap();
            // If coilbox were killed now, every file is still at its name.
            let now = contents(&home);
            assert!(before
                .iter()
                .all(|(name, bytes)| now.get(name) == Some(bytes)));
            press(&cancel);
            Err("run was cancelled".to_string())
        };
        // Cancel came as it ended.
        let ended = |dir: &Path, _: &str| {
            std::fs::write(dir.join("texture.png"), "whole").unwrap();
            press(&cancel);
            Ok(())
        };
        for run in [&stopped as Sidecar, &ended] {
            cancel.0.store(false, Ordering::SeqCst);
            for input in [dir.clone(), dir.join("coast.smf")] {
                let done = decompile_map(
                    &input,
                    None,
                    Take::Everything,
                    &|_| {},
                    Some(run),
                    &cancel,
                    false,
                );
                assert_eq!(done.unwrap_err(), "run was cancelled");
                assert_eq!(contents(&dir), before);
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_decompile_right_after_a_cancelled_one_is_whole() {
        for format in FORMATS {
            let dir = temp_dir(&format!("cancel-again-{}", format.extension()));
            let input = packed_map(&dir, format);
            let copy = edited_copy(&dir);
            let before = contents(&dir);
            let cancel = Cancel::default();
            let ended = |dir: &Path, _: &str| {
                std::fs::write(dir.join("texture.png"), "whole").unwrap();
                press(&cancel);
                Ok(())
            };
            let run = Some(&ended as Sidecar);
            let done = decompile_map(&input, None, Take::Everything, &|_| {}, run, &cancel, false);
            assert_eq!(done.unwrap_err(), "run was cancelled");
            assert_eq!(contents(&dir), before);

            let next = Cancel::default();
            let written =
                decompile_map(&input, None, Take::Everything, &|_| {}, run, &next, false).unwrap();
            assert_eq!(written, (copy.join("maps"), "coast.smf".to_string()));
            let now = contents(&copy);
            let text = |name: &str| String::from_utf8_lossy(&now[Path::new(name)]).into_owned();
            assert_eq!(text("maps/texture.png"), "whole");
            assert_eq!(text("maps/notes.txt"), "mine");
            assert!(text("mapinfo.lua").contains("1-edit"));
            assert!(now.contains_key(Path::new("maps/metalmap.png")));
            assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
            let hidden = |path: &PathBuf| path.to_string_lossy().contains("coilbox-decompile");
            assert!(!now.keys().any(hidden), "{:?}", now.keys());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// [`whole_smf`], naming `tiles` as its tile file.
    fn smf_naming(tiles: &str) -> Vec<u8> {
        let mut smf = whole_smf();
        let at = smf.len() as u32;
        smf[60..64].copy_from_slice(&at.to_le_bytes());
        for word in [1u32, 0, 0] {
            smf.extend(word.to_le_bytes());
        }
        smf.extend(tiles.as_bytes());
        smf.push(0);
        smf
    }

    fn smf_with_tiles() -> Vec<u8> {
        smf_naming("tiles/coast.smt")
    }

    #[test]
    fn a_tile_file_named_with_dots_is_said_to_be_unsupported() {
        let dir = temp_dir("dots");
        let smf = dir.join("coast.smf");
        std::fs::write(&smf, smf_naming("../shared/x.smt")).unwrap();
        let run = |_: &Path, _: &str| -> Result<(), String> { panic!("it ran") };
        let go = Cancel::default();
        let done = decompile_map(
            &smf,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &go,
            false,
        );
        let e = done.unwrap_err();
        assert!(
            e.contains("../shared/x.smt. Coilbox does not support"),
            "{e}"
        );
        assert_eq!(file_names(&dir), ["coast.smf"]);
        // Nothing else needs the tiles.
        decompile_map(&smf, None, Take::NoTexture, &|_| {}, None, &go, false).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_decompile_in_place_replaces_its_files_when_it_ends() {
        let dir = temp_dir("in-place-ends");
        std::fs::write(dir.join("coast.smf"), smf_with_tiles()).unwrap();
        std::fs::create_dir(dir.join("tiles")).unwrap();
        std::fs::write(dir.join("tiles/coast.smt"), "tiles").unwrap();
        for name in ["Texture.png", "mip1.png", "notes.txt"] {
            std::fs::write(dir.join(name), "mine").unwrap();
        }
        let ignores_case = dir.join("texture.png").exists();
        let home = dir.clone();
        let run = |dir: &Path, mapfile: &str| {
            let tiles = std::fs::read(dir.join("tiles/coast.smt")).unwrap();
            assert_eq!(tiles, b"tiles");
            assert!(dir.join(mapfile).is_file());
            std::fs::write(dir.join("texture.png"), "layer").unwrap();
            assert_eq!(std::fs::read(home.join("Texture.png")).unwrap(), b"mine");
            // The page was left and opened again.
            for input in [home.clone(), home.join("coast.smf")] {
                let go = Cancel::default();
                let second = decompile_map(&input, None, Take::Minimap, &|_| {}, None, &go, false);
                assert!(second.unwrap_err().contains("already being decompiled"));
            }
            Ok(())
        };
        let go = Cancel::default();
        let (into, _) = decompile_map(
            &dir,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &go,
            false,
        )
        .unwrap();
        assert_eq!(into, dir);
        let now = contents(&dir);
        let mut names = vec!["coast.smf", "metalmap.png", "mip1.png", "notes.txt"];
        names.push("tiles/coast.smt");
        names.push("Texture.png");
        if !ignores_case {
            names.push("texture.png");
        }
        names.sort();
        let found: Vec<_> = now.keys().map(|p| p.to_str().unwrap()).collect();
        assert_eq!(found, names);
        assert_eq!(std::fs::read(dir.join("texture.png")).unwrap(), b"layer");
        assert_eq!(now[Path::new("mip1.png")], b"mine");
        assert_eq!(now[Path::new("coast.smf")], smf_with_tiles());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_decompile_in_place_that_fails_changes_nothing() {
        let dir = temp_dir("in-place-fails");
        std::fs::write(dir.join("coast.smf"), whole_smf()).unwrap();
        std::fs::write(dir.join("texture.png"), "mine").unwrap();
        let before = contents(&dir);
        let run = |dir: &Path, _: &str| {
            std::fs::write(dir.join("texture.png"), "hal").unwrap();
            Err(format!("no tiles in {}/coast.smf", dir.display()))
        };
        let go = Cancel::default();
        let done = decompile_map(
            &dir,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &go,
            false,
        );
        let wanted = format!("no tiles in {}/coast.smf", dir.display());
        assert_eq!(done.unwrap_err(), wanted);
        assert_eq!(contents(&dir), before);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_only_file_is_refused_before_a_decompile_starts() {
        let dir = temp_dir("read-only");
        let mut inputs: Vec<_> = FORMATS.iter().map(|f| packed_map(&dir, *f)).collect();
        let maps = edited_copy(&dir).join("maps");
        std::fs::write(maps.join("coast.smf"), whole_smf()).unwrap();
        inputs.push(maps.clone());
        let set = |name: &str, read_only: bool| {
            let path = maps.join(name);
            let mut now = std::fs::metadata(&path).unwrap().permissions();
            now.set_readonly(read_only);
            std::fs::set_permissions(path, now).unwrap();
        };
        // It is replaced only when mip levels are asked for.
        std::fs::write(maps.join("mip1.png"), "mine").unwrap();
        set("mip1.png", true);
        set("texture.png", true);
        let before = contents(&dir);
        let run = |_: &Path, _: &str| -> Result<(), String> { panic!("it ran") };
        let go = Cancel::default();
        for input in &inputs {
            let done = decompile_map(
                input,
                None,
                Take::Everything,
                &|_| {},
                Some(&run),
                &go,
                false,
            );
            let refused = done.unwrap_err();
            assert!(refused.contains("texture.png is read only"), "{refused}");
            assert_eq!(contents(&dir), before);
        }
        set("texture.png", false);
        let run = |_: &Path, _: &str| Ok(());
        for (mips, whole) in [(true, false), (false, true)] {
            let done = decompile_map(
                &maps,
                None,
                Take::Everything,
                &|_| {},
                Some(&run),
                &go,
                mips,
            );
            assert_eq!(done.is_ok(), whole, "{done:?}");
        }
        set("mip1.png", false);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// As before Cancel worked here: only a cancel undoes a decompile.
    #[test]
    fn a_decompile_that_fails_leaves_the_unpacked_map() {
        let dir = temp_dir("fail-after-extract");
        let input = packed_map(&dir, archive::Format::Sdz);
        let run = |dir: &Path, _: &str| {
            std::fs::write(dir.join("heightmap.png"), "layer").unwrap();
            Err("no tiles".to_string())
        };
        let go = Cancel::default();
        let done = decompile_map(
            &input,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &go,
            false,
        );
        assert_eq!(done.unwrap_err(), "no tiles");
        let maps = dir.join("coast-edit.sdd/maps");
        assert_eq!(
            file_names(&maps),
            ["coast.smf", "coast.smt", "heightmap.png"]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_of_two_maps_and_a_truncated_one_gives_two_results_and_a_reason() {
        let root = temp_dir("folder-run");
        let (maps, out) = (root.join("maps"), root.join("out"));
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::create_dir_all(&out).unwrap();
        let whole = whole_smf();
        std::fs::write(maps.join("first.smf"), &whole).unwrap();
        std::fs::write(maps.join("second.smf"), &whole).unwrap();
        std::fs::write(maps.join("broken.smf"), &whole[..100]).unwrap();
        std::fs::write(maps.join("notes.md5.gz"), b"").unwrap();

        let listed = decompile::list_maps(&maps).unwrap();
        assert_eq!(listed.len(), 3);
        let results: Vec<_> = listed
            .iter()
            .map(|m| {
                decompile_map(
                    m,
                    Some(&out),
                    Take::NoTexture,
                    &|_| {},
                    None,
                    &Cancel::default(),
                    false,
                )
            })
            .collect();
        assert!(results[0].as_ref().unwrap_err().contains("ends before"));
        assert!(results[1].is_ok() && results[2].is_ok());
        assert_eq!(file_names(&out), ["first", "second"]);

        // Running it again leaves what is there alone.
        let again = decompile_map(
            &listed[1],
            Some(&out),
            Take::NoTexture,
            &|_| {},
            None,
            &Cancel::default(),
            false,
        );
        assert!(again.unwrap_err().contains("already there"));
        assert!(out.join("first/maps/heightmap.png").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_single_map_folder_is_not_a_folder_of_maps() {
        let root = temp_dir("one-map");
        let sdd = root.join("m.sdd").join("maps");
        std::fs::create_dir_all(&sdd).unwrap();
        std::fs::write(sdd.join("m.smf"), b"").unwrap();
        assert!(decompile::list_maps(&sdd).unwrap().is_empty());
        assert!(decompile::list_maps(sdd.parent().unwrap())
            .unwrap()
            .is_empty());
        assert_eq!(decompile::list_maps(&root).unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The layers written without the sidecar against the ones it writes.
    #[test]
    #[ignore = "needs the SpringMapConvNG release folder holding mapcompile and mapdecompile in COILBOX_MAPCONV_DIR"]
    fn the_layers_match_the_sidecar() {
        let tools = PathBuf::from(std::env::var("COILBOX_MAPCONV_DIR").unwrap());
        let root = temp_dir("against-sidecar");
        let (theirs, ours) = (root.join("theirs"), root.join("ours"));
        std::fs::create_dir_all(&theirs).unwrap();
        std::fs::create_dir_all(&ours).unwrap();
        image::RgbImage::from_fn(1024, 1024, |x, y| {
            image::Rgb([(x / 4) as u8, (y / 4) as u8, 9])
        })
        .save(root.join("texture.png"))
        .unwrap();
        image::ImageBuffer::<image::Luma<u16>, _>::from_fn(129, 129, |x, y| {
            image::Luma([((y * 129 + x) * 3) as u16])
        })
        .save(root.join("heightmap.png"))
        .unwrap();
        image::GrayImage::from_fn(64, 64, |x, y| image::Luma([((x + 2 * y) % 8) as u8]))
            .save(root.join("typemap.png"))
            .unwrap();
        std::fs::write(
            root.join("features.txt"),
            "rock1 100 50 900 90\nRock2 8 0 16 -45.5\nrock1 1.5 2.25 3 180\n",
        )
        .unwrap();
        run(
            &tools.join("mapcompile"),
            &root,
            &[
                "-t",
                "texture.png",
                "-minimap",
                "texture.png",
                "-h",
                "heightmap.png",
                "-z",
                "typemap.png",
                "-features",
                "features.txt",
                "-minh",
                "0",
                "-maxh",
                "100",
                "-noclamp",
                "-ct",
                "1",
                "-o",
                "rt",
            ],
        );
        for name in ["rt.smf", "rt.smt"] {
            std::fs::copy(root.join(name), theirs.join(name)).unwrap();
        }
        std::fs::copy(root.join("rt.smf"), ours.join("rt.smf")).unwrap();
        run(
            &tools.join("mapdecompile"),
            &theirs,
            &[
                "-directory",
                &theirs.to_string_lossy(),
                "-mapfile",
                "rt.smf",
            ],
        );
        decompile::write_layers(&ours, "rt.smf", Take::NoTexture, &Cancel::default()).unwrap();
        assert!(!ours.join("texture.png").exists());

        let png = |dir: &Path, name: &str| image::open(dir.join(name)).unwrap();
        for name in ["heightmap.png", "typemap.png"] {
            assert!(
                png(&ours, name).into_luma16() == png(&theirs, name).into_luma16(),
                "{name} differs"
            );
        }
        let (a, b) = (png(&ours, "minimap.png"), png(&theirs, "minimap.png"));
        let apart = a
            .into_rgba8()
            .iter()
            .zip(b.into_rgba8().iter())
            .map(|(a, b)| a.abs_diff(*b))
            .max()
            .unwrap();
        assert!(apart <= 1, "minimap differs by {apart}");

        let listed = |dir: &Path| -> Vec<(String, Vec<f64>)> {
            std::fs::read_to_string(dir.join("features.txt"))
                .unwrap()
                .lines()
                .map(|line| {
                    let mut fields = line.split(' ');
                    let name = fields.next().unwrap().to_string();
                    (name, fields.map(|n| n.parse().unwrap()).collect())
                })
                .collect()
        };
        let (a, b) = (listed(&ours), listed(&theirs));
        assert_eq!(a.len(), 3);
        for ((name, ours), (their_name, theirs)) in a.iter().zip(&b) {
            assert_eq!(name, their_name);
            // The sidecar loses a little of the angle to `float` rounding.
            assert!(
                ours.iter().zip(theirs).all(|(a, b)| (a - b).abs() < 0.01),
                "{name}: {ours:?} against {theirs:?}"
            );
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn links_where_a_decompile_writes_are_not_followed() {
        use crate::project_files::links::Outside;
        let outside = Outside::new();
        let dir = temp_dir("decompile-links");
        let mapfile = square_smf(&dir);
        let names = sidecar::DECOMPILED_FILES;
        outside.link(&dir, &names);
        // As `mapdecompile` does, it follows links.
        let run = |dir: &Path, _: &str| {
            for name in names {
                std::fs::write(dir.join(name), "layer").unwrap();
            }
            Ok(())
        };
        decompile_map(
            &dir,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &Cancel::default(),
            false,
        )
        .unwrap();
        outside.is_replaced(&dir, &names);

        outside.link(&dir, &["metalmap.png"]);
        write_info_maps(&dir, &mapfile).unwrap();
        outside.is_replaced(&dir, &["metalmap.png"]);
        let grass = grass_smf(&dir, 8, Some(&[0, 255]));
        outside.link(&dir, &["vegmap.png"]);
        write_grass_png(&dir, &grass).unwrap();
        outside.is_replaced(&dir, &["vegmap.png"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_map_in_a_linked_folder_is_not_decompiled_there() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("decompile-folder-link");
        let outside = Outside::new();
        square_smf(&outside.folder);
        outside.link_folder(&dir, "maps");
        let run = |_: &Path, _: &str| -> Result<(), String> { panic!("it ran") };
        let done = decompile_map(
            &dir,
            None,
            Take::Everything,
            &|_| {},
            Some(&run),
            &Cancel::default(),
            false,
        );
        assert!(done.unwrap_err().contains("maps is a link"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn an_archive_is_not_decompiled_through_a_link_at_its_copy() {
        use crate::project_files::links::Outside;
        let outside = Outside::new();
        for format in [archive::Format::Sdz, archive::Format::Sd7] {
            let dir = temp_dir(&format!("decompile-root-link-{}", format.extension()));
            let source = dir.join("source");
            std::fs::create_dir(&source).unwrap();
            square_smf(&source);
            std::fs::write(source.join("square.smt"), "tiles").unwrap();
            std::fs::write(source.join("mapinfo.lua"), "return {}").unwrap();
            let packed = archive::pack_map(&source, "square", format).unwrap().path;
            let input = dir.join(packed.file_name().unwrap());
            std::fs::rename(packed, &input).unwrap();
            outside.link_folder(&dir, "square-edit.sdd");
            let run = |_: &Path, _: &str| -> Result<(), String> { panic!("it ran") };
            for (take, sidecar) in [
                (Take::Everything, Some(&run as Sidecar)),
                (Take::Minimap, None),
            ] {
                let done = decompile_map(
                    &input,
                    None,
                    take,
                    &|_| {},
                    sidecar,
                    &Cancel::default(),
                    false,
                );
                assert!(done.unwrap_err().contains("square-edit.sdd is a link"));
                outside.is_untouched();
            }
            // A linked folder in a folder run is not written in either.
            let into = dir.join("all");
            std::fs::create_dir(&into).unwrap();
            outside.link_folder(&into, "square");
            decompile_map(
                &input,
                Some(&into),
                Take::Minimap,
                &|_| {},
                None,
                &Cancel::default(),
                false,
            )
            .unwrap_err();
            outside.is_untouched();
            assert!(into.join("square").symlink_metadata().is_ok());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// `mapcompile` follows a link at the names it writes.
    #[cfg(unix)]
    #[test]
    fn a_compile_does_not_follow_links_to_its_output() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("compile-links");
        image::RgbImage::new(1024, 1024)
            .save(dir.join("texture.png"))
            .unwrap();
        let opts: CompileOpts = serde_json::from_value(json!({
            "maintexture": dir.join("texture.png"),
            "outSuffix": "m",
        }))
        .unwrap();
        let made = || Made {
            metal_image: None,
            vent_mark: None,
            height_convert: None,
            tiles: None,
            patches: None,
            materials: None,
            look: None,
            rooms: None,
        };
        let outside = Outside::new();
        outside.link(&dir, &["m.smf", "m.smt"]);
        prepare(opts.clone(), made(), &dir, &Cancel::default()).unwrap();
        assert!(!dir.join("m.smf").exists() && !dir.join("m.smt").exists());

        outside.link_folder(&dir, "maps");
        let done = prepare(opts, made(), &dir.join("maps"), &Cancel::default());
        assert!(done.unwrap_err().contains("maps is a link"));
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
