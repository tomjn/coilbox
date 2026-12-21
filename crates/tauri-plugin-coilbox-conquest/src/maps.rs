//! Hand-made map folders: listing them, and importing one from a zip file.
//!
//! A map folder is any directory holding a `map.json`. The frontend owns the
//! manifest format (see `src/conquest/handmade/`), so this module reads only
//! the manifest's `id`, which names the folder an imported map is stored in.
//!
//! A zip comes from a stranger. It is unpacked into a staging folder inside the
//! data folder and only renamed into place once the frontend has read it, so a
//! refused or unreadable zip leaves nothing behind and never damages a map that
//! is already installed.

use coilbox_portable::valid_id;
use coilbox_unzip::{unpack, Limits, Package};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// The manifest's file name. Mirrors `MANIFEST_FILE` in the frontend reader.
pub const MANIFEST_FILE: &str = "map.json";

/// File types a map folder can use. Anything else in a zip is skipped, so a
/// stranger's archive cannot put a script or a web page in the data folder.
const ALLOWED_EXTENSIONS: &[&str] = &["json", "png", "jpg", "jpeg", "webp", "gltf", "glb", "bin"];

const PACKAGE: Package = Package {
    noun: "map",
    manifest: MANIFEST_FILE,
    extensions: ALLOWED_EXTENSIONS,
};

/// One map folder: its manifest text and the files beside it. The frontend
/// parses the manifest and builds the file URLs.
#[derive(Serialize, Debug)]
pub struct MapItem {
    /// The directory name. For an imported map this is the manifest's id.
    pub folder: String,
    pub source: &'static str, // "imported" | "bundled"
    pub manifest: String,
    /// Paths of the folder's files relative to it, with `/` separators.
    pub files: Vec<String>,
}

/// A zip unpacked into staging, waiting for the frontend to read it.
#[derive(Serialize, Debug)]
pub struct Staged {
    pub token: String,
    pub id: String,
    pub manifest: String,
    pub files: Vec<String>,
    /// How many entries were left out: hidden files and unknown file types.
    pub skipped: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Commit {
    Imported,
    /// A map with this id is installed and `replace` was not set.
    Exists,
}

/// The `id` of a manifest, when it has one that is safe to use as a folder
/// name. The frontend reader applies the same character rule.
pub fn manifest_id(text: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let id = value.get("id")?.as_str()?;
    valid_id(id).then(|| id.to_string())
}

/// Every file under `dir` as a `/` separated relative path, sorted. Symlinks
/// are left out, so a listed file is always inside the folder.
fn list_files(dir: &Path) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            let rel = format!("{prefix}{name}");
            if kind.is_file() {
                out.push(rel);
            } else if kind.is_dir() {
                walk(&entry.path(), &format!("{rel}/"), out);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, "", &mut out);
    out.sort();
    out
}

/// Append every map folder directly under `dir` to `items`. A missing
/// directory, or a folder whose manifest cannot be read as text, is skipped.
pub fn list_maps(dir: &Path, source: &'static str, items: &mut Vec<MapItem>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut found: Vec<MapItem> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let folder = e.file_name().to_str()?.to_string();
            let manifest = std::fs::read_to_string(e.path().join(MANIFEST_FILE)).ok()?;
            Some(MapItem {
                folder,
                source,
                manifest,
                files: list_files(&e.path()),
            })
        })
        .collect();
    found.sort_by(|a, b| a.folder.cmp(&b.folder));
    items.append(&mut found);
}

/// True when a map folder under `dir` declares `id`.
fn dir_has_id(dir: &Path, id: &str) -> bool {
    let mut items = Vec::new();
    list_maps(dir, "", &mut items);
    items
        .iter()
        .any(|m| manifest_id(&m.manifest).as_deref() == Some(id))
}

/// A name no other import has used: the clock, the process id and a count, as
/// the clock can read the same for two calls in a row. It passes `valid_id`,
/// which the asset protocol requires of it.
fn new_token() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let count = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{nanos:x}-{:x}-{count:x}", std::process::id())
}

/// Unpack a zip into a fresh folder under `staging_root` and check it holds a
/// manifest with a usable id. Anything left in staging by an earlier import is
/// cleared first. On an error nothing is left behind.
pub fn stage(zip_path: &Path, staging_root: &Path, limits: Limits) -> Result<Staged, String> {
    if staging_root.exists() {
        std::fs::remove_dir_all(staging_root)
            .map_err(|e| format!("Could not clear the import folder: {e}"))?;
    }
    let token = new_token();
    let dest = staging_root.join(&token);
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("Could not create the import folder: {e}"))?;

    let staged = unpack(zip_path, &dest, &PACKAGE, limits).and_then(|skipped| {
        let manifest = std::fs::read_to_string(dest.join(MANIFEST_FILE))
            .map_err(|e| format!("Could not read {MANIFEST_FILE} from the zip: {e}"))?;
        // A manifest that is not JSON is the reader's to explain, so only a
        // readable one with a bad id is refused here.
        let id = match serde_json::from_str::<serde_json::Value>(&manifest) {
            Ok(_) => manifest_id(&manifest).ok_or_else(|| {
                format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -.")
            })?,
            Err(_) => String::new(),
        };
        Ok(Staged {
            token: token.clone(),
            id,
            manifest,
            files: list_files(&dest),
            skipped,
        })
    });
    if staged.is_err() {
        let _ = std::fs::remove_dir_all(staging_root);
    }
    staged
}

/// Remove a staged import. A token that is not staged is fine.
pub fn discard(staging_root: &Path, token: &str) -> Result<(), String> {
    if !valid_id(token) {
        return Err(format!("invalid import token: {token}"));
    }
    match std::fs::remove_dir_all(staging_root.join(token)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove the unpacked map: {e}")),
    }
}

/// Move a staged map into `maps_dir/<id>`. A map with that id already there is
/// replaced only when `replace` is set. Otherwise the staged copy is kept and
/// [`Commit::Exists`] is returned so the caller can ask. An id a bundled map
/// uses is refused, because a bundled map cannot be replaced or removed.
pub fn commit(
    staging_root: &Path,
    maps_dir: &Path,
    bundled_dir: Option<&Path>,
    token: &str,
    replace: bool,
) -> Result<(Commit, String), String> {
    if !valid_id(token) {
        return Err(format!("invalid import token: {token}"));
    }
    let staged = staging_root.join(token);
    let manifest = std::fs::read_to_string(staged.join(MANIFEST_FILE))
        .map_err(|_| "This import is no longer waiting. Import the zip again.".to_string())?;
    let id = manifest_id(&manifest)
        .ok_or_else(|| format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -."))?;
    if bundled_dir.is_some_and(|dir| dir_has_id(dir, &id)) {
        return Err(format!(
            "A map with the id \"{id}\" ships with this copy of coilbox and cannot be replaced."
        ));
    }

    let target = maps_dir.join(&id);
    let exists = target.exists();
    if exists && !replace {
        return Ok((Commit::Exists, id));
    }
    std::fs::create_dir_all(maps_dir)
        .map_err(|e| format!("Could not create the maps folder: {e}"))?;
    // The old map is moved aside first and put back if the new one cannot be
    // moved in, so a failed replace leaves the installed map as it was.
    let aside = staging_root.join(format!("{token}-old"));
    if exists {
        std::fs::rename(&target, &aside)
            .map_err(|e| format!("Could not replace the installed map: {e}"))?;
    }
    if let Err(e) = std::fs::rename(&staged, &target) {
        if exists {
            let _ = std::fs::rename(&aside, &target);
        }
        return Err(format!("Could not install the map: {e}"));
    }
    let _ = std::fs::remove_dir_all(staging_root);
    Ok((Commit::Imported, id))
}

/// Remove the imported map `id`. A bundled map is refused. An id nothing uses
/// is fine.
pub fn remove(maps_dir: &Path, bundled_dir: Option<&Path>, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("invalid map id: {id}"));
    }
    let target = maps_dir.join(id);
    if !target.exists() {
        if bundled_dir.is_some_and(|dir| dir_has_id(dir, id)) {
            return Err(format!(
                "\"{id}\" ships with this copy of coilbox and cannot be removed."
            ));
        }
        return Ok(());
    }
    std::fs::remove_dir_all(&target).map_err(|e| format!("Could not remove the map: {e}"))
}

/// The sentence for a manifest with no usable id, shared with [`stage`].
fn no_id_message() -> String {
    format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -.")
}

/// The folder of the imported map `id`, which must hold a manifest.
fn map_folder(maps_dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid map id: {id}"));
    }
    let folder = maps_dir.join(id);
    let manifest = std::fs::symlink_metadata(folder.join(MANIFEST_FILE));
    if !std::fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir())
        || !manifest.is_ok_and(|m| m.is_file())
    {
        return Err(format!("There is no imported map with the id \"{id}\"."));
    }
    Ok(folder)
}

/// Make the folder of a new imported map and write `json` into it as its
/// manifest. Returns the manifest's id.
pub fn create(maps_dir: &Path, bundled_dir: Option<&Path>, json: &str) -> Result<String, String> {
    let id = manifest_id(json).ok_or_else(no_id_message)?;
    if bundled_dir.is_some_and(|dir| dir_has_id(dir, &id)) {
        return Err(format!(
            "A map with the id \"{id}\" ships with this copy of coilbox."
        ));
    }
    std::fs::create_dir_all(maps_dir)
        .map_err(|e| format!("Could not create the maps folder: {e}"))?;
    let folder = maps_dir.join(&id);
    // create_dir fails on anything already at the path, so two calls cannot
    // both make the folder.
    if let Err(e) = std::fs::create_dir(&folder) {
        return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
            format!("A map with the id \"{id}\" is already imported.")
        } else {
            format!("Could not create the map folder: {e}")
        });
    }
    if let Err(e) = coilbox_portable::write_replacing(&folder.join(MANIFEST_FILE), json.as_bytes())
    {
        let _ = std::fs::remove_dir_all(&folder);
        return Err(format!("Could not write {MANIFEST_FILE}: {e}"));
    }
    Ok(id)
}

/// One province's colour and where its region is painted around.
struct Seed {
    rgb: [u8; 3],
    anchor: (f64, f64),
}

/// What painting a map's regions needs from its manifest.
struct Regions {
    /// The map picture, which the province image is the size of.
    picture: String,
    /// The farthest a region spreads from its anchor, in map units.
    reach: Option<f64>,
    /// The map's size in map units.
    size: (f64, f64),
    /// In the order the manifest lists them, which settles a tie.
    seeds: Vec<Seed>,
}

/// `#rrggbb` as three bytes.
fn parse_color(text: &str) -> Option<[u8; 3]> {
    let hex = text.strip_prefix('#')?;
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let byte = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
    Some([byte(0)?, byte(2)?, byte(4)?])
}

/// A positive number from the manifest.
fn positive(value: Option<&serde_json::Value>) -> Option<f64> {
    value?.as_f64().filter(|n| n.is_finite() && *n > 0.0)
}

/// What to paint for `manifest`, or `None` when the map does not ask for
/// automatic regions: a starmap, or a land map without `regions.mode` `auto`.
/// A manifest that asks and cannot be painted from is an error.
fn regions_of(manifest: &serde_json::Value) -> Result<Option<Regions>, String> {
    use serde_json::Value;
    let land = manifest
        .get("kind")
        .is_none_or(|kind| kind.as_str() == Some("land"));
    let auto = manifest.pointer("/regions/mode").and_then(Value::as_str) == Some("auto");
    if !land || !auto {
        return Ok(None);
    }
    let picture = manifest
        .pointer("/files/picture")
        .and_then(Value::as_str)
        .filter(|name| is_folder_file(name))
        .ok_or("Automatic regions need files.picture to name a file in the map folder.")?
        .to_string();
    let reach = match manifest.pointer("/regions/reach") {
        None => None,
        Some(value) => {
            Some(positive(Some(value)).ok_or("regions.reach must be a number above 0.")?)
        }
    };
    let size = positive(manifest.pointer("/size/width"))
        .zip(positive(manifest.pointer("/size/height")))
        .ok_or("Automatic regions need size.width and size.height to be numbers above 0.")?;
    let listed = match manifest.get("provinces") {
        None => &[][..],
        Some(Value::Array(list)) => list.as_slice(),
        Some(_) => return Err("provinces must be a list.".to_string()),
    };
    let mut seeds = Vec::with_capacity(listed.len());
    for (i, province) in listed.iter().enumerate() {
        let name = province
            .get("name")
            .and_then(Value::as_str)
            .map_or_else(|| format!("provinces[{i}]"), |n| format!("\"{n}\""));
        let rgb = province
            .get("color")
            .and_then(Value::as_str)
            .and_then(parse_color)
            .ok_or_else(|| format!("{name} needs a colour such as #cc3333."))?;
        let anchor = match province.get("anchor").and_then(Value::as_array) {
            Some(point) if point.len() == 2 => point[0]
                .as_f64()
                .zip(point[1].as_f64())
                .filter(|(x, y)| x.is_finite() && y.is_finite()),
            _ => None,
        }
        .ok_or_else(|| format!("{name} needs an anchor such as [120, 340]."))?;
        seeds.push(Seed { rgb, anchor });
    }
    Ok(Some(Regions {
        picture,
        reach,
        size,
        seeds,
    }))
}

/// The province image as RGBA bytes, `width` by `height` pixels. Each pixel
/// takes the colour of the province whose anchor is nearest to the pixel's
/// centre, in map units, and the first listed wins a tie. A pixel farther from
/// that anchor than `reach` stays transparent.
fn paint(regions: &Regions, width: u32, height: u32) -> Result<Vec<u8>, String> {
    let bytes = (width as usize)
        .checked_mul(height as usize)
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or("The map picture is too large to paint regions on.")?;
    let mut rgba = vec![0u8; bytes];
    let (sx, sy) = (
        regions.size.0 / f64::from(width),
        regions.size.1 / f64::from(height),
    );
    let reach2 = regions.reach.map(|reach| reach * reach);
    let xs: Vec<f64> = (0..width).map(|px| (f64::from(px) + 0.5) * sx).collect();
    // The vertical part of each distance is the same along a row.
    let mut dy2 = vec![0.0; regions.seeds.len()];
    for (py, row) in rgba.chunks_exact_mut(width as usize * 4).enumerate() {
        let y = (py as f64 + 0.5) * sy;
        for (d, seed) in dy2.iter_mut().zip(&regions.seeds) {
            let dy = seed.anchor.1 - y;
            *d = dy * dy;
        }
        for (pixel, &x) in row.as_chunks_mut::<4>().0.iter_mut().zip(&xs) {
            let mut nearest = f64::INFINITY;
            let mut pick = None;
            for (seed, dy2) in regions.seeds.iter().zip(&dy2) {
                let dx = seed.anchor.0 - x;
                let d2 = dx * dx + dy2;
                // Strictly less, so an equal distance keeps the earlier one.
                if d2 < nearest {
                    nearest = d2;
                    pick = Some(seed);
                }
            }
            if let Some(seed) = pick.filter(|_| reach2.is_none_or(|reach2| nearest <= reach2)) {
                pixel.copy_from_slice(&[seed.rgb[0], seed.rgb[1], seed.rgb[2], 255]);
            }
        }
    }
    Ok(rgba)
}

/// `rgba` as the bytes of a PNG file.
fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    use image::ImageEncoder;
    let mut out = Vec::new();
    image::codecs::png::PngEncoder::new(&mut out)
        .write_image(rgba, width, height, image::ExtendedColorType::Rgba8)
        .map_err(|e| format!("Could not encode the province image: {e}"))?;
    Ok(out)
}

/// Every file name under `files` in a manifest, the picture and the surround
/// included.
fn named_files(files: &serde_json::Value, out: &mut Vec<String>) {
    match files {
        serde_json::Value::String(name) => out.push(name.clone()),
        serde_json::Value::Object(map) => map.values().for_each(|v| named_files(v, out)),
        _ => {}
    }
}

/// Replace the manifest of the imported map `id`, keeping the old one if the
/// write fails. Returns the text as written.
///
/// A land map with `regions.mode` `auto` also gets its province image painted
/// from the provinces' anchors, in a new file each save so a webview never
/// shows an earlier one. The manifest is then written from the parsed JSON with
/// `files.provinces` set to that file, and the image the old manifest named is
/// deleted. If the manifest cannot be written the new image is deleted too.
pub fn save(maps_dir: &Path, id: &str, json: &str) -> Result<String, String> {
    save_with(maps_dir, id, json, coilbox_portable::write_replacing)
}

/// [`save`] with the manifest write handed in, so a test can fail it.
fn save_with(
    maps_dir: &Path,
    id: &str,
    json: &str,
    write_manifest: impl Fn(&Path, &[u8]) -> std::io::Result<()>,
) -> Result<String, String> {
    let folder = map_folder(maps_dir, id)?;
    if manifest_id(json).as_deref() != Some(id) {
        return Err(format!("The id in {MANIFEST_FILE} must stay \"{id}\"."));
    }
    let manifest_path = folder.join(MANIFEST_FILE);
    let write_error = |e: std::io::Error| format!("Could not write {MANIFEST_FILE}: {e}");

    let mut manifest: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("{MANIFEST_FILE} is not JSON: {e}"))?;
    let Some(regions) = regions_of(&manifest)? else {
        write_manifest(&manifest_path, json.as_bytes()).map_err(write_error)?;
        return Ok(json.to_string());
    };

    let picture = folder.join(&regions.picture);
    if !std::fs::metadata(&picture).is_ok_and(|m| m.is_file()) {
        return Err(format!(
            "The map picture \"{}\" is not in the map folder.",
            regions.picture
        ));
    }
    let (width, height) = image::image_dimensions(&picture).map_err(|e| {
        format!(
            "Could not read the size of the map picture \"{}\": {e}",
            regions.picture
        )
    })?;
    if width == 0 || height == 0 {
        return Err(format!("The map picture \"{}\" is empty.", regions.picture));
    }
    let png = encode_png(&paint(&regions, width, height)?, width, height)?;

    // The image the manifest on disk names now, to delete once this one is in.
    let old = std::fs::read_to_string(&manifest_path)
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|old| {
            old.pointer("/files/provinces")?
                .as_str()
                .map(str::to_string)
        });

    let name = format!("regions-{}.png", new_token());
    let image_path = folder.join(&name);
    coilbox_portable::write_replacing(&image_path, &png)
        .map_err(|e| format!("Could not write the province image: {e}"))?;
    manifest["files"]["provinces"] = serde_json::Value::String(name.clone());
    let text = serde_json::to_string_pretty(&manifest)
        .map(|text| text + "\n")
        .map_err(|e| format!("Could not write {MANIFEST_FILE}: {e}"))?;
    if let Err(e) = write_manifest(&manifest_path, text.as_bytes()) {
        let _ = std::fs::remove_file(&image_path);
        return Err(write_error(e));
    }

    // A failed delete leaves a stray file and costs the save nothing. The old
    // image stays when the new manifest names it for something else.
    if let Some(old) = old {
        let mut kept = Vec::new();
        named_files(&manifest["files"], &mut kept);
        if !kept.contains(&old) {
            let _ = remove_file(maps_dir, id, &old);
        }
    }
    Ok(text)
}

/// What a file picked for a map is used for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Picture,
    Heightmap,
    Model,
}

impl Role {
    pub fn parse(role: &str) -> Result<Role, String> {
        match role {
            "picture" => Ok(Role::Picture),
            "heightmap" => Ok(Role::Heightmap),
            "model" => Ok(Role::Model),
            _ => Err(format!("unknown map file role: {role}")),
        }
    }

    fn extensions(self) -> &'static [&'static str] {
        match self {
            // No WebP: the picture's size is read in Rust, which cannot decode it.
            Role::Picture => &["png", "jpg", "jpeg"],
            Role::Heightmap => &["png", "jpg", "jpeg", "webp"],
            Role::Model => &["glb", "gltf"],
        }
    }

    fn noun(self) -> &'static str {
        match self {
            Role::Picture => "picture",
            Role::Heightmap => "heightmap",
            Role::Model => "model",
        }
    }
}

/// A file copied into a map folder.
#[derive(Serialize, Debug)]
pub struct Imported {
    /// The name for the manifest, relative to the map folder.
    pub file: String,
    /// Every file written, `file` included.
    pub files: Vec<String>,
}

/// The lower case extension of `path`, if it has one.
fn extension(path: &Path) -> Option<String> {
    Some(path.extension()?.to_str()?.to_ascii_lowercase())
}

/// Decode `%XX` escapes as `decodeURIComponent` does. Text whose escapes are
/// broken or do not make UTF-8 is returned as it was, as the frontend does.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text
                .get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok());
            match hex {
                Some(b) => {
                    out.push(b);
                    i += 3;
                    continue;
                }
                None => return text.to_string(),
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

/// True when Windows would read `step` as another name, because it drops a
/// trailing dot or space. `map.json.` would reach `map.json` there.
fn is_windows_alias(step: &str) -> bool {
    step.ends_with('.') || step.ends_with(' ')
}

/// True when `text` starts with a uri scheme such as `data:` or `https:`.
fn has_scheme(text: &str) -> bool {
    let Some((scheme, _)) = text.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// The steps of a `.gltf` uri, relative to the `.gltf`'s own folder. `None`
/// for a uri with a scheme, which names no file beside it. `Err` for one that
/// climbs out of the folder, starts at the root or has a backslash. Mirrors
/// `resolveGltfUri` in `src/conquest/handmade/gltf.ts`, and is stricter about
/// the root and backslashes, which that never meets in a map folder.
fn gltf_uri_steps(uri: &str) -> Option<Result<Vec<String>, String>> {
    if has_scheme(uri) {
        return None;
    }
    let decoded = percent_decode(uri);
    let outside = || Err(format!("The model names a file outside its folder: {uri}"));
    if decoded.starts_with('/') || decoded.contains('\\') || decoded.contains('\0') {
        return Some(outside());
    }
    let mut steps: Vec<String> = Vec::new();
    for step in decoded.split('/') {
        match step {
            "" | "." => {}
            ".." => {
                if steps.pop().is_none() {
                    return Some(outside());
                }
            }
            // A drive or stream name on Windows, or a name it would shorten.
            s if s.contains(':') || is_windows_alias(s) => return Some(outside()),
            s => steps.push(s.to_string()),
        }
    }
    if steps.is_empty() {
        return Some(Err(format!("The model names a file with no name: {uri}")));
    }
    Some(Ok(steps))
}

/// The files a `.gltf` names beside itself, as steps relative to its folder.
fn gltf_siblings(gltf: &Path) -> Result<Vec<Vec<String>>, String> {
    let text =
        std::fs::read_to_string(gltf).map_err(|e| format!("Could not read the model: {e}"))?;
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("The model is not readable JSON: {e}"))?;
    let mut out: Vec<Vec<String>> = Vec::new();
    for list in ["buffers", "images"] {
        let Some(entries) = json.get(list).and_then(|v| v.as_array()) else {
            continue;
        };
        for uri in entries.iter().filter_map(|e| e.get("uri")?.as_str()) {
            if let Some(steps) = gltf_uri_steps(uri) {
                let steps = steps?;
                if !out.contains(&steps) {
                    out.push(steps);
                }
            }
        }
    }
    Ok(out)
}

/// Copy the file at `src_path` into the imported map `id` for `role`, byte for
/// byte. A picture or heightmap goes at the top under a fresh name. A model
/// goes in a fresh folder under `models/` with its own name, and a `.gltf`
/// brings the files it names. On an error nothing is left in the map folder.
pub fn import_file(
    maps_dir: &Path,
    id: &str,
    src_path: &Path,
    role: Role,
) -> Result<Imported, String> {
    let folder = map_folder(maps_dir, id)?;
    let ext = extension(src_path)
        .filter(|e| role.extensions().contains(&e.as_str()))
        .ok_or_else(|| {
            format!(
                "A {} must be a {} file.",
                role.noun(),
                role.extensions()
                    .iter()
                    .map(|e| format!(".{e}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })?;
    if !std::fs::metadata(src_path).is_ok_and(|m| m.is_file()) {
        return Err(format!("There is no file at {}.", src_path.display()));
    }
    let token = new_token();

    if role != Role::Model {
        let file = format!("{}-{token}.{ext}", role.noun());
        let dest = folder.join(&file);
        if let Err(e) = std::fs::copy(src_path, &dest) {
            let _ = std::fs::remove_file(&dest);
            return Err(format!("Could not copy the {}: {e}", role.noun()));
        }
        return Ok(Imported {
            files: vec![file.clone()],
            file,
        });
    }

    let name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| {
            !n.contains('\\') && !n.contains(':') && !n.starts_with('.') && !is_windows_alias(n)
        })
        .ok_or_else(|| "The model's file name cannot be used in a map.".to_string())?
        .to_string();
    let siblings = if ext == "gltf" {
        gltf_siblings(src_path)?
    } else {
        Vec::new()
    };
    let models = folder.join("models");
    let had_models = models.exists();
    let dest = models.join(&token);
    let copied = copy_model(src_path, &name, &siblings, &dest);
    if copied.is_err() {
        let _ = std::fs::remove_dir_all(&dest);
        if !had_models {
            let _ = std::fs::remove_dir(&models);
        }
    }
    let prefix = format!("models/{token}/");
    let mut files = vec![format!("{prefix}{name}")];
    for rel in copied? {
        files.push(format!("{prefix}{rel}"));
    }
    Ok(Imported {
        file: files[0].clone(),
        files,
    })
}

/// Copy a model and the files it names into `dest`. Each named file must be a
/// file inside the model's folder, with a type a map folder can hold. Returns
/// the named files as `/` separated paths relative to `dest`.
fn copy_model(
    src: &Path,
    name: &str,
    siblings: &[Vec<String>],
    dest: &Path,
) -> Result<Vec<String>, String> {
    // The real folder, so a link inside it that points elsewhere is caught.
    let src_dir = src
        .parent()
        .and_then(|p| std::fs::canonicalize(p).ok())
        .ok_or_else(|| "Could not read the model's folder.".to_string())?;
    let mut plan = Vec::new();
    for steps in siblings {
        let rel = steps.join("/");
        let from = steps.iter().fold(src_dir.clone(), |p, s| p.join(s));
        let ext = extension(&from).unwrap_or_default();
        if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
            return Err(format!("The model names a file a map cannot hold: {rel}"));
        }
        let real = std::fs::canonicalize(&from)
            .map_err(|_| format!("The model names a file that is missing: {rel}"))?;
        if !real.starts_with(&src_dir) {
            return Err(format!("The model names a file outside its folder: {rel}"));
        }
        if !real.is_file() {
            return Err(format!("The model names a file that is missing: {rel}"));
        }
        plan.push((rel, real, steps));
    }

    std::fs::create_dir_all(dest).map_err(|e| format!("Could not create the model folder: {e}"))?;
    std::fs::copy(src, dest.join(name)).map_err(|e| format!("Could not copy the model: {e}"))?;
    let mut done = Vec::new();
    for (rel, real, steps) in plan {
        let to = steps.iter().fold(dest.to_path_buf(), |p, s| p.join(s));
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create the model folder: {e}"))?;
        }
        std::fs::copy(&real, &to).map_err(|e| format!("Could not copy {rel}: {e}"))?;
        // The model itself may name a file with its own name, already copied.
        if rel != name {
            done.push(rel);
        }
    }
    Ok(done)
}

/// True when `name` is a path inside a map folder: relative, `/` separated,
/// with no empty or `..` step. Mirrors `isFolderFile` in
/// `src/conquest/handmade/manifest.ts`, and also refuses a `:` in any step,
/// which on Windows names a drive or a hidden stream of a file.
fn is_folder_file(name: &str) -> bool {
    !(name.is_empty()
        || name.starts_with('/')
        || name.contains('\\')
        || name.contains('\0')
        || name.contains(':')
        || has_scheme(name)
        || name
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == ".." || is_windows_alias(s)))
}

/// Delete the file `name` from the imported map `id`, and any folder in the
/// map that this leaves empty. A file that is not there is fine. Returns true
/// when a file was removed.
pub fn remove_file(maps_dir: &Path, id: &str, name: &str) -> Result<bool, String> {
    if !is_folder_file(name) {
        return Err(format!("Not a file in the map folder: {name}"));
    }
    // Compared without case, because the disk may not tell MAP.JSON apart.
    if name.eq_ignore_ascii_case(MANIFEST_FILE) {
        return Err(format!("{MANIFEST_FILE} cannot be removed."));
    }
    let folder = map_folder(maps_dir, id)?;
    let steps: Vec<&str> = name.split('/').collect();
    // A linked folder on the way could lead outside the map, so the delete
    // stops at one.
    let mut path = folder.clone();
    for step in &steps[..steps.len() - 1] {
        path.push(step);
        match std::fs::symlink_metadata(&path) {
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(format!("Not a file in the map folder: {name}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(format!("Could not remove {name}: {e}")),
        }
    }
    path.push(steps[steps.len() - 1]);
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_dir() => return Err(format!("Not a file in the map folder: {name}")),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("Could not remove {name}: {e}")),
    }
    std::fs::remove_file(&path).map_err(|e| format!("Could not remove {name}: {e}"))?;
    let mut dir = path.parent().map(Path::to_path_buf);
    while let Some(d) = dir.filter(|d| *d != folder) {
        // remove_dir fails on a folder that still holds something.
        if std::fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    Ok(true)
}

/// The refusal for an export the import would refuse by its size or its file
/// count. A fixed sentence, so a caller can tell it from the other refusals.
pub const OVER_LIMITS: &str = "This map has too many files or is too large for Import map to take.";

/// Check the files an export of the map `folder` names, and return each as its
/// name in the zip and its path on disk, `map.json` first. `folder` is a real
/// folder from [`map_folder`].
///
/// A name is refused when it could point outside the folder, when Import map
/// would skip it (a hidden step or a file type a map does not use), or when it
/// is not a regular file reached through real folders, so a link is refused.
/// The whole set is refused with [`OVER_LIMITS`] when Import map would refuse
/// it by count or by size. `map.json` among the names is left out, since it is
/// always first.
pub fn export_files(
    folder: &Path,
    names: &[String],
    limits: Limits,
) -> Result<Vec<(String, PathBuf)>, String> {
    let manifest = folder.join(MANIFEST_FILE);
    let mut files = vec![(MANIFEST_FILE.to_string(), manifest)];
    let mut seen = std::collections::BTreeSet::new();
    for name in names {
        if name.eq_ignore_ascii_case(MANIFEST_FILE) || !seen.insert(name.as_str()) {
            continue;
        }
        let refused = || format!("Not a file in the map folder: {name}");
        if !is_folder_file(name)
            || name
                .split('/')
                .any(|s| s.starts_with('.') || s == "__MACOSX")
            || !extension(Path::new(name)).is_some_and(|e| ALLOWED_EXTENSIONS.contains(&e.as_str()))
        {
            return Err(refused());
        }
        let steps: Vec<&str> = name.split('/').collect();
        let mut path = folder.to_path_buf();
        for (i, step) in steps.iter().enumerate() {
            path.push(step);
            let last = i == steps.len() - 1;
            match std::fs::symlink_metadata(&path) {
                Ok(m) if last && m.is_file() => {}
                Ok(m) if !last && m.is_dir() => {}
                _ => return Err(refused()),
            }
        }
        files.push((name.clone(), path));
    }
    if files.len() > limits.max_entries {
        return Err(OVER_LIMITS.to_string());
    }
    let mut total: u64 = 0;
    for (name, path) in &files {
        let len = std::fs::symlink_metadata(path)
            .map_err(|e| format!("Could not read {name}: {e}"))?
            .len();
        total = total.saturating_add(len);
        if total > limits.max_bytes {
            return Err(OVER_LIMITS.to_string());
        }
    }
    Ok(files)
}

/// Write a zip of the imported map `id` to `dest`: `map.json` and the files
/// `names` lists, at the top level with their paths kept, as [`stage`] takes
/// them. The zip is written beside `dest` and renamed over it, so a failed
/// export leaves `dest` as it was.
pub fn export(
    maps_dir: &Path,
    id: &str,
    names: &[String],
    dest: &Path,
    limits: Limits,
) -> Result<(), String> {
    let folder = map_folder(maps_dir, id)?;
    let files = export_files(&folder, names, limits)?;
    let (Some(parent), Some(file_name)) = (dest.parent(), dest.file_name()) else {
        return Err(format!("Cannot save a zip at {}", dest.display()));
    };
    if !dest.is_absolute() {
        return Err(format!("Cannot save a zip at {}", dest.display()));
    }
    let partial = parent.join(format!(
        ".{}.{}.partial",
        file_name.to_string_lossy(),
        new_token()
    ));
    let written = write_zip(&partial, &files).and_then(|()| {
        std::fs::rename(&partial, dest).map_err(|e| format!("Could not save the zip: {e}"))
    });
    if written.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    written
}

fn write_zip(path: &Path, files: &[(String, PathBuf)]) -> Result<(), String> {
    use std::io::Write;
    let fail = |e: &dyn std::fmt::Display| format!("Could not write the zip: {e}");
    let out = std::fs::File::create(path).map_err(|e| fail(&e))?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(out));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, source) in files {
        let bytes = std::fs::read(source).map_err(|e| format!("Could not read {name}: {e}"))?;
        zip.start_file(name.as_str(), options)
            .map_err(|e| fail(&e))?;
        zip.write_all(&bytes).map_err(|e| fail(&e))?;
    }
    let mut out = zip.finish().map_err(|e| fail(&e))?;
    out.flush().map_err(|e| fail(&e))?;
    out.get_ref().sync_all().map_err(|e| fail(&e))
}

/// The media type a map file of this name is carried as in a campaign export,
/// for each type in [`ALLOWED_EXTENSIONS`].
fn media_type(name: &str) -> Option<&'static str> {
    Some(match extension(Path::new(name))?.as_str() {
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gltf" => "model/gltf+json",
        "glb" => "model/gltf-binary",
        "bin" => "application/octet-stream",
        _ => return None,
    })
}

const BASE64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Standard base64 with padding. The same as `base64_encode` in the campaign
/// plugin's `images.rs`, copied so this crate needs no new dependency.
pub(crate) fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = ((chunk[0] as u32) << 16) | (b1 << 8) | b2;
        out.push(BASE64[((n >> 18) & 63) as usize] as char);
        out.push(BASE64[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            BASE64[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            BASE64[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Decode standard base64 with padding, as [`base64_encode`] writes it. Unlike
/// the campaign plugin's decoder this one is strict, because the text comes
/// from a stranger's file: any other character, a length that is not a whole
/// number of groups, or padding before the end gives `None`.
pub(crate) fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let bytes = text.as_bytes();
    if !bytes.len().is_multiple_of(4) {
        return None;
    }
    let mut table = [u8::MAX; 256];
    for (i, &c) in BASE64.iter().enumerate() {
        table[c as usize] = i as u8;
    }
    let pad = bytes.iter().rev().take_while(|&&c| c == b'=').count();
    if pad > 2 {
        return None;
    }
    let body = &bytes[..bytes.len() - pad];
    let mut out = Vec::with_capacity(body.len() / 4 * 3 + 2);
    let mut n: u32 = 0;
    for (i, &c) in body.iter().enumerate() {
        let v = table[c as usize];
        if v == u8::MAX {
            return None;
        }
        n = (n << 6) | v as u32;
        if i % 4 == 3 {
            out.extend_from_slice(&[(n >> 16) as u8, (n >> 8) as u8, n as u8]);
            n = 0;
        }
    }
    match body.len() % 4 {
        0 => {}
        2 => out.push((n >> 4) as u8),
        3 => out.extend_from_slice(&[(n >> 10) as u8, (n >> 2) as u8]),
        _ => return None,
    }
    Some(out)
}

/// Read the files an export of the imported map `id` names, as a campaign
/// export carries them: each file's name in the map and its content as a
/// `data:` URI. The names are checked by [`export_files`], so the campaign
/// carries the same files as the zip, and `map.json` is always there.
pub fn read_files(
    maps_dir: &Path,
    id: &str,
    names: &[String],
    limits: Limits,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    let folder = map_folder(maps_dir, id)?;
    let mut out = std::collections::BTreeMap::new();
    // The sizes were checked from metadata. The bytes read are counted too, in
    // case a file grew since.
    let mut total: u64 = 0;
    for (name, path) in export_files(&folder, names, limits)? {
        let bytes = std::fs::read(&path).map_err(|e| format!("Could not read {name}: {e}"))?;
        total = total.saturating_add(bytes.len() as u64);
        if total > limits.max_bytes {
            return Err(OVER_LIMITS.to_string());
        }
        let Some(media) = media_type(&name) else {
            return Err(format!("Not a file in the map folder: {name}"));
        };
        let uri = format!("data:{media};base64,{}", base64_encode(&bytes));
        out.insert(name, uri);
    }
    Ok(out)
}

/// The base64 text of `uri` when it is a base64 `data:` URI of the media type
/// `media`.
fn data_uri_payload<'a>(uri: &'a str, media: &str) -> Option<&'a str> {
    uri.strip_prefix("data:")?
        .strip_prefix(media)?
        .strip_prefix(";base64,")
}

/// Write a map carried in a campaign export into a fresh folder under
/// `staging_root`, as [`stage`] does for a zip. `files` maps each file's name
/// in the map to a `data:` URI.
///
/// A hidden file or a file type a map does not use is skipped and counted, as
/// the zip import skips it. A name that could leave the folder, a value that is
/// not a base64 `data:` URI of the type its name says, or a set over `limits`
/// is refused. On an error nothing is left behind.
pub fn stage_files(
    files: &std::collections::BTreeMap<String, String>,
    staging_root: &Path,
    limits: Limits,
) -> Result<Staged, String> {
    if staging_root.exists() {
        std::fs::remove_dir_all(staging_root)
            .map_err(|e| format!("Could not clear the import folder: {e}"))?;
    }
    let token = new_token();
    let dest = staging_root.join(&token);
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("Could not create the import folder: {e}"))?;

    let staged = write_staged(files, &dest, limits).and_then(|skipped| {
        let manifest = std::fs::read_to_string(dest.join(MANIFEST_FILE))
            .map_err(|e| format!("Could not read the map's {MANIFEST_FILE}: {e}"))?;
        let id = match serde_json::from_str::<serde_json::Value>(&manifest) {
            Ok(_) => manifest_id(&manifest).ok_or_else(no_id_message)?,
            Err(_) => String::new(),
        };
        Ok(Staged {
            token: token.clone(),
            id,
            manifest,
            files: list_files(&dest),
            skipped,
        })
    });
    if staged.is_err() {
        let _ = std::fs::remove_dir_all(staging_root);
    }
    staged
}

/// The writing half of [`stage_files`]. Every name is checked before anything
/// is written. Returns how many files were skipped.
fn write_staged(
    files: &std::collections::BTreeMap<String, String>,
    dest: &Path,
    limits: Limits,
) -> Result<usize, String> {
    if files.len() > limits.max_entries {
        return Err(format!(
            "The map holds {} files, and a map may hold {} at most.",
            files.len(),
            limits.max_entries
        ));
    }
    if !files.contains_key(MANIFEST_FILE) {
        return Err(format!("The map has no {MANIFEST_FILE}."));
    }
    let mut kept = Vec::new();
    let mut skipped = 0;
    for (name, uri) in files {
        if !is_folder_file(name) {
            return Err(format!(
                "The map holds \"{name}\", which points outside the map folder."
            ));
        }
        let hidden = name
            .split('/')
            .any(|s| s.starts_with('.') || s == "__MACOSX");
        match media_type(name) {
            Some(media) if !hidden => kept.push((name, uri, media)),
            _ => skipped += 1,
        }
    }

    let mut remaining = limits.max_bytes;
    for (name, uri, media) in kept {
        let payload = data_uri_payload(uri, media).ok_or_else(|| {
            format!("The map's \"{name}\" is not the kind of file its name says.")
        })?;
        // Four base64 characters make three bytes, less up to two of padding,
        // so a value too big to fit is refused before it is decoded.
        if (payload.len() / 4 * 3) as u64 > remaining.saturating_add(2) {
            return Err(too_large(limits));
        }
        let bytes =
            base64_decode(payload).ok_or_else(|| format!("The map's \"{name}\" is damaged."))?;
        if bytes.len() as u64 > remaining {
            return Err(too_large(limits));
        }
        remaining -= bytes.len() as u64;
        let target = dest.join(name);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not write \"{name}\": {e}"))?;
        }
        // `create_new` refuses a second file with the same name, such as two
        // names a disk that ignores case cannot tell apart.
        let mut out = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| format!("Could not write \"{name}\": {e}"))?;
        std::io::Write::write_all(&mut out, &bytes)
            .map_err(|e| format!("Could not write \"{name}\": {e}"))?;
    }
    Ok(skipped)
}

fn too_large(limits: Limits) -> String {
    format!(
        "The map is more than {} MB, which is larger than a map may be.",
        limits.max_bytes / (1024 * 1024)
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use std::path::PathBuf;
    use zip::write::SimpleFileOptions;

    const MANIFEST: &str = r#"{"id":"two-shores","title":"Two Shores"}"#;

    const SMALL: Limits = Limits {
        max_bytes: 64 * 1024,
        max_entries: 16,
    };

    /// A zip of `(name, bytes)` entries written to `dir/map.zip`.
    fn zip_of(dir: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        let path = dir.join("map.zip");
        std::fs::write(&path, writer.finish().unwrap().into_inner()).unwrap();
        path
    }

    /// The tree a test works in: the zip's folder, staging, maps and bundled.
    struct Dirs {
        _tmp: tempfile::TempDir,
        zips: PathBuf,
        staging: PathBuf,
        maps: PathBuf,
        bundled: PathBuf,
    }

    fn dirs() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        let at = |name: &str| tmp.path().join(name);
        std::fs::create_dir_all(at("zips")).unwrap();
        Dirs {
            zips: at("zips"),
            staging: at("data/conquest/map-staging"),
            maps: at("data/conquest/maps"),
            bundled: at("bundled"),
            _tmp: tmp,
        }
    }

    /// Every path under the data folder, so a test can show nothing was left.
    fn leftovers(d: &Dirs) -> Vec<String> {
        let mut all = list_files(&d.staging);
        all.extend(list_files(&d.maps));
        all
    }

    fn import(d: &Dirs, zip: &Path, replace: bool) -> Result<(Commit, String), String> {
        let staged = stage(zip, &d.staging, SMALL)?;
        commit(
            &d.staging,
            &d.maps,
            Some(&d.bundled),
            &staged.token,
            replace,
        )
    }

    #[test]
    fn imports_a_zip_with_its_files_at_the_top_level() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"png")],
        );
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(staged.id, "two-shores");
        assert_eq!(staged.files, ["map.json", "picture.png"]);

        let done = commit(&d.staging, &d.maps, None, &staged.token, false).unwrap();
        assert_eq!(done, (Commit::Imported, "two-shores".to_string()));
        assert_eq!(
            std::fs::read(d.maps.join("two-shores/picture.png")).unwrap(),
            b"png"
        );
        assert!(!d.staging.exists());
    }

    #[test]
    fn imports_a_zip_with_its_files_inside_one_folder() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("My Map/map.json", MANIFEST.as_bytes()),
                ("My Map/picture.png", b"png"),
                ("My Map/models/tower.glb", b"glb"),
                // What macOS adds when it zips a folder, and a stray file type.
                ("__MACOSX/My Map/._map.json", b"x"),
                ("My Map/.DS_Store", b"x"),
                ("My Map/run.sh", b"x"),
            ],
        );
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(
            staged.files,
            ["map.json", "models/tower.glb", "picture.png"]
        );
        assert_eq!(staged.skipped, 3);
    }

    #[test]
    fn refuses_a_zip_with_no_manifest_and_leaves_nothing() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("a/picture.png", b"png"), ("b/map.json", b"{}")]);
        let err = stage(&zip, &d.staging, SMALL).unwrap_err();
        assert!(err.contains("no map.json"), "{err}");
        assert!(leftovers(&d).is_empty());
        assert!(!d.staging.exists());
    }

    #[test]
    fn refuses_a_manifest_with_an_id_that_is_not_a_folder_name() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", br#"{"id":"../../escape"}"#)]);
        let err = stage(&zip, &d.staging, SMALL).unwrap_err();
        assert!(err.contains("\"id\""), "{err}");
        assert!(leftovers(&d).is_empty());
    }

    #[test]
    fn a_file_that_is_not_a_zip_leaves_nothing() {
        let d = dirs();
        let zip = d.zips.join("map.zip");
        std::fs::write(&zip, b"not a zip").unwrap();
        assert!(stage(&zip, &d.staging, SMALL).is_err());
        assert!(!d.staging.exists());
    }

    #[test]
    fn discarding_a_staged_import_leaves_nothing() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        discard(&d.staging, &staged.token).unwrap();
        assert!(leftovers(&d).is_empty());
        assert!(discard(&d.staging, "../maps").is_err());
    }

    #[test]
    fn replacing_an_installed_map_needs_the_flag() {
        let d = dirs();
        let first = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"old")],
        );
        import(&d, &first, false).unwrap();

        let second = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"new")],
        );
        let picture = d.maps.join("two-shores/picture.png");
        assert_eq!(import(&d, &second, false).unwrap().0, Commit::Exists);
        assert_eq!(std::fs::read(&picture).unwrap(), b"old");

        assert_eq!(import(&d, &second, true).unwrap().0, Commit::Imported);
        assert_eq!(std::fs::read(&picture).unwrap(), b"new");
        assert!(!d.staging.exists());
    }

    #[test]
    fn a_bundled_map_cannot_be_removed_or_replaced() {
        let d = dirs();
        // The folder name need not match the id.
        let folder = d.bundled.join("Two Shores");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("map.json"), MANIFEST).unwrap();

        let err = remove(&d.maps, Some(&d.bundled), "two-shores").unwrap_err();
        assert!(err.contains("cannot be removed"), "{err}");
        assert!(folder.join("map.json").exists());

        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        let err = import(&d, &zip, true).unwrap_err();
        assert!(err.contains("cannot be replaced"), "{err}");
        assert!(list_files(&d.maps).is_empty());
    }

    #[test]
    fn removes_an_imported_map_and_guards_the_id() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        import(&d, &zip, false).unwrap();

        assert!(remove(&d.maps, Some(&d.bundled), "../zips").is_err());
        assert!(zip.exists());

        remove(&d.maps, Some(&d.bundled), "two-shores").unwrap();
        assert!(!d.maps.join("two-shores").exists());
        // Removing it again is fine.
        remove(&d.maps, Some(&d.bundled), "two-shores").unwrap();
    }

    #[test]
    fn lists_map_folders_and_skips_other_directories() {
        let d = dirs();
        let map = d.bundled.join("shores");
        std::fs::create_dir_all(map.join("models")).unwrap();
        std::fs::write(map.join("map.json"), MANIFEST).unwrap();
        std::fs::write(map.join("models/tower.glb"), b"glb").unwrap();
        std::fs::create_dir_all(d.bundled.join("not-a-map")).unwrap();
        std::fs::write(d.bundled.join("galaxy.json"), "{}").unwrap();

        let mut items = Vec::new();
        list_maps(&d.bundled, "bundled", &mut items);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].folder, "shores");
        assert_eq!(items[0].source, "bundled");
        assert_eq!(items[0].manifest, MANIFEST);
        assert_eq!(items[0].files, ["map.json", "models/tower.glb"]);
    }

    /// A new imported map `two-shores`, made with [`create`].
    fn new_map(d: &Dirs) -> PathBuf {
        assert_eq!(
            create(&d.maps, Some(&d.bundled), MANIFEST).unwrap(),
            "two-shores"
        );
        d.maps.join("two-shores")
    }

    /// Write `bytes` at `dir/rel`, making its folders.
    fn put(dir: &Path, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, bytes).unwrap();
        path
    }

    /// A `.gltf` at `dir/model/tower.gltf` naming `uris` as buffers.
    fn gltf_naming(dir: &Path, uris: &[&str]) -> PathBuf {
        let buffers: Vec<_> = uris
            .iter()
            .map(|u| serde_json::json!({ "uri": u }))
            .collect();
        let text = serde_json::json!({ "buffers": buffers }).to_string();
        put(dir, "model/tower.gltf", text.as_bytes())
    }

    #[test]
    fn create_writes_the_folder_and_its_manifest() {
        let d = dirs();
        let map = new_map(&d);
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn create_refuses_an_id_an_imported_map_has() {
        let d = dirs();
        let map = new_map(&d);
        let err = create(&d.maps, None, r#"{"id":"two-shores","title":"Other"}"#).unwrap_err();
        assert!(err.contains("already imported"), "{err}");
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
    }

    #[test]
    fn create_refuses_an_id_a_bundled_map_has() {
        let d = dirs();
        put(&d.bundled, "Shores/map.json", MANIFEST.as_bytes());
        let err = create(&d.maps, Some(&d.bundled), MANIFEST).unwrap_err();
        assert!(err.contains("ships with"), "{err}");
        assert!(!d.maps.join("two-shores").exists());
    }

    #[test]
    fn create_refuses_text_with_no_usable_id() {
        let d = dirs();
        for text in [
            "not json",
            r#"{"title":"No id"}"#,
            r#"{"id":"../escape"}"#,
            r#"{"id":"/abs"}"#,
            r#"{"id":""}"#,
        ] {
            let err = create(&d.maps, None, text).unwrap_err();
            assert_eq!(err, no_id_message(), "{text}");
        }
        assert!(list_files(&d.maps).is_empty());
        assert!(!d._tmp.path().join("escape").exists());
    }

    #[test]
    fn save_replaces_the_manifest() {
        let d = dirs();
        let map = new_map(&d);
        let text = r#"{"id":"two-shores","title":"Renamed"}"#;
        assert_eq!(save(&d.maps, "two-shores", text).unwrap(), text);
        assert_eq!(std::fs::read_to_string(map.join("map.json")).unwrap(), text);
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn save_refuses_a_map_that_does_not_exist() {
        let d = dirs();
        let err = save(&d.maps, "two-shores", MANIFEST).unwrap_err();
        assert!(err.contains("no imported map"), "{err}");
        assert!(!d.maps.join("two-shores").exists());
        // A folder with no manifest is not a map either.
        std::fs::create_dir_all(d.maps.join("two-shores")).unwrap();
        assert!(save(&d.maps, "two-shores", MANIFEST).is_err());
        assert!(list_files(&d.maps).is_empty());
    }

    #[test]
    fn save_refuses_a_manifest_whose_id_is_not_the_folders() {
        let d = dirs();
        let map = new_map(&d);
        let err = save(&d.maps, "two-shores", r#"{"id":"other"}"#).unwrap_err();
        assert!(err.contains("must stay"), "{err}");
        assert!(save(&d.maps, "two-shores", "not json").is_err());
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
    }

    /// A land map `two-shores` with a `picture.png` of `px` by `py` pixels,
    /// `size` in map units and `provinces` as `(colour, anchor)` pairs, asking
    /// for automatic regions. Returns the folder and the manifest text.
    fn auto_map(
        d: &Dirs,
        px: u32,
        py: u32,
        size: (f64, f64),
        reach: Option<f64>,
        provinces: &[(&str, [f64; 2])],
    ) -> (PathBuf, String) {
        let map = new_map(d);
        image::RgbImage::new(px, py)
            .save(map.join("picture.png"))
            .unwrap();
        let mut regions = serde_json::json!({ "mode": "auto" });
        if let Some(reach) = reach {
            regions["reach"] = reach.into();
        }
        let text = serde_json::json!({
            "formatVersion": 1,
            "id": "two-shores",
            "title": "Two Shores",
            "size": { "width": size.0, "height": size.1 },
            "files": { "picture": "picture.png" },
            "regions": regions,
            "provinces": provinces.iter().enumerate().map(|(i, (color, anchor))| {
                serde_json::json!({ "name": format!("P{i}"), "color": color, "anchor": anchor })
            }).collect::<Vec<_>>(),
        })
        .to_string();
        (map, text)
    }

    /// The province image a save wrote, read back, and the manifest it returned.
    fn saved_image(map: &Path, returned: &str) -> image::RgbaImage {
        let manifest: serde_json::Value = serde_json::from_str(returned).unwrap();
        let name = manifest["files"]["provinces"].as_str().unwrap();
        image::open(map.join(name)).unwrap().to_rgba8()
    }

    const RED: [u8; 4] = [255, 0, 0, 255];
    const GREEN: [u8; 4] = [0, 255, 0, 255];
    const CLEAR: [u8; 4] = [0, 0, 0, 0];

    #[test]
    fn two_anchors_split_the_map_halfway_between_them() {
        let d = dirs();
        let (map, text) = auto_map(
            &d,
            8,
            4,
            (8.0, 4.0),
            None,
            &[("#ff0000", [2.0, 2.0]), ("#00ff00", [6.0, 2.0])],
        );
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        assert_eq!(image.dimensions(), (8, 4));
        for (x, y, pixel) in image.enumerate_pixels() {
            // The line is at x = 4, between pixel columns 3 and 4.
            let want = if x < 4 { RED } else { GREEN };
            assert_eq!(pixel.0, want, "pixel {x},{y}");
        }
    }

    #[test]
    fn a_tie_goes_to_the_province_listed_first() {
        let d = dirs();
        // The middle pixel's centre, 1.5, is 1 from both anchors.
        let (map, text) = auto_map(
            &d,
            3,
            1,
            (3.0, 1.0),
            None,
            &[("#ff0000", [0.5, 0.5]), ("#00ff00", [2.5, 0.5])],
        );
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        assert_eq!(image.get_pixel(1, 0).0, RED);

        // The same two anchors the other way round, in a map of its own.
        let d = dirs();
        let (map, text) = auto_map(
            &d,
            3,
            1,
            (3.0, 1.0),
            None,
            &[("#00ff00", [2.5, 0.5]), ("#ff0000", [0.5, 0.5])],
        );
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        assert_eq!(image.get_pixel(1, 0).0, GREEN);
    }

    #[test]
    fn a_size_that_is_not_the_pictures_shape_still_splits_on_map_distance() {
        let d = dirs();
        // A square picture on a map four times as wide as it is tall, so a
        // pixel is 100 units across and 25 down. The anchors are on the
        // diagonal, and the split between them is the line x + y = 100. A pixel
        // at 50, 37.5 is on the first anchor's side, and one at 50, 62.5 is on
        // the second's. Measured in pixels the split would fall elsewhere.
        let (map, text) = auto_map(
            &d,
            4,
            4,
            (400.0, 100.0),
            None,
            &[("#ff0000", [0.0, 0.0]), ("#00ff00", [100.0, 100.0])],
        );
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        for (x, y, pixel) in image.enumerate_pixels() {
            let want = if x == 0 && y < 2 { RED } else { GREEN };
            assert_eq!(pixel.0, want, "pixel {x},{y}");
        }
    }

    #[test]
    fn reach_leaves_pixels_beyond_it_transparent() {
        let d = dirs();
        // Pixel centres are 0 to 7 from the anchor at 0.5.
        let (map, text) = auto_map(&d, 8, 1, (8.0, 1.0), Some(2.0), &[("#ff0000", [0.5, 0.5])]);
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        for x in 0..8 {
            // A pixel exactly at the reach is within it.
            let want = if x <= 2 { RED } else { CLEAR };
            assert_eq!(image.get_pixel(x, 0).0, want, "pixel {x}");
        }
    }

    #[test]
    fn a_map_with_no_provinces_gets_a_transparent_image() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 3, (4.0, 3.0), None, &[]);
        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let image = saved_image(&map, &returned);
        assert_eq!(image.dimensions(), (4, 3));
        assert!(image.pixels().all(|p| p.0 == CLEAR));
    }

    #[test]
    fn a_save_names_the_new_image_returns_the_manifest_and_removes_the_old_image() {
        let d = dirs();
        let (map, text) = auto_map(&d, 8, 4, (8.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        put(&map, "old-provinces.png", b"old");
        let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        manifest["files"]["provinces"] = "old-provinces.png".into();
        let old_text = manifest.to_string();
        std::fs::write(map.join("map.json"), &old_text).unwrap();

        let returned = save(&d.maps, "two-shores", &text).unwrap();
        let written = std::fs::read_to_string(map.join("map.json")).unwrap();
        assert_eq!(returned, written);
        let parsed: serde_json::Value = serde_json::from_str(&returned).unwrap();
        let name = parsed["files"]["provinces"].as_str().unwrap();
        assert!(name.starts_with("regions-"), "{name}");
        assert!(name.ends_with(".png"), "{name}");
        assert_eq!(parsed["files"]["picture"], "picture.png");
        assert_eq!(list_files(&map), ["map.json", "picture.png", name]);
    }

    #[test]
    fn a_second_save_gives_the_image_a_different_name() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 4, (4.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        let first = save(&d.maps, "two-shores", &text).unwrap();
        let second = save(&d.maps, "two-shores", &text).unwrap();
        let name = |json: &str| {
            let manifest: serde_json::Value = serde_json::from_str(json).unwrap();
            manifest["files"]["provinces"].as_str().unwrap().to_string()
        };
        assert_ne!(name(&first), name(&second));
        // The first save's image went when the second replaced it.
        assert_eq!(
            list_files(&map),
            ["map.json", "picture.png", name(&second).as_str()]
        );
    }

    #[test]
    fn the_old_image_stays_when_the_new_manifest_names_it_for_something_else() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 4, (4.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        manifest["files"]["provinces"] = "picture.png".into();
        std::fs::write(map.join("map.json"), manifest.to_string()).unwrap();
        save(&d.maps, "two-shores", &text).unwrap();
        assert!(map.join("picture.png").is_file());
    }

    #[test]
    fn a_starmap_and_a_land_map_without_regions_are_saved_as_sent() {
        let d = dirs();
        let map = new_map(&d);
        image::RgbImage::new(2, 2)
            .save(map.join("picture.png"))
            .unwrap();
        let texts = [
            // Spaced as no serializer would write it.
            r#"{ "id":"two-shores", "kind":"space", "regions":{"mode":"auto"}, "files":{"picture":"picture.png"} }"#,
            r#"{ "id":"two-shores", "files":{"picture":"picture.png"}, "provinces":[] }"#,
            r#"{ "id":"two-shores", "kind":"land", "regions":{"mode":"manual"}, "files":{"picture":"picture.png"} }"#,
        ];
        for text in texts {
            assert_eq!(save(&d.maps, "two-shores", text).unwrap(), text);
            assert_eq!(std::fs::read_to_string(map.join("map.json")).unwrap(), text);
            assert_eq!(list_files(&map), ["map.json", "picture.png"], "{text}");
        }
    }

    #[test]
    fn a_missing_or_unreadable_picture_fails_the_save_and_changes_nothing() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 4, (4.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        manifest["files"]["provinces"] = "old-provinces.png".into();
        let old_text = manifest.to_string();
        std::fs::write(map.join("map.json"), &old_text).unwrap();
        put(&map, "old-provinces.png", b"old");

        std::fs::remove_file(map.join("picture.png")).unwrap();
        let err = save(&d.maps, "two-shores", &text).unwrap_err();
        assert!(err.contains("picture.png"), "{err}");

        put(&map, "picture.png", b"not a picture");
        let err = save(&d.maps, "two-shores", &text).unwrap_err();
        assert!(err.contains("picture.png"), "{err}");

        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            old_text
        );
        assert_eq!(
            list_files(&map),
            ["map.json", "old-provinces.png", "picture.png"]
        );
    }

    #[test]
    fn a_province_without_an_anchor_or_a_colour_fails_the_save_and_changes_nothing() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 4, (4.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        for (key, value) in [
            ("anchor", serde_json::Value::Null),
            ("anchor", serde_json::json!([1])),
            ("color", serde_json::json!("red")),
            ("color", serde_json::json!("#ff00zz")),
            ("color", serde_json::json!("#+f0000")),
        ] {
            let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
            manifest["provinces"][0][key] = value;
            let err = save(&d.maps, "two-shores", &manifest.to_string()).unwrap_err();
            assert!(err.contains("\"P0\""), "{key}: {err}");
        }
        let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        manifest["provinces"][0]
            .as_object_mut()
            .unwrap()
            .remove("anchor");
        assert!(save(&d.maps, "two-shores", &manifest.to_string()).is_err());
        assert_eq!(list_files(&map), ["map.json", "picture.png"]);
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
    }

    #[test]
    fn a_failed_manifest_write_deletes_the_new_image_and_keeps_the_old_ones() {
        let d = dirs();
        let (map, text) = auto_map(&d, 4, 4, (4.0, 4.0), None, &[("#ff0000", [2.0, 2.0])]);
        let mut manifest: serde_json::Value = serde_json::from_str(&text).unwrap();
        manifest["files"]["provinces"] = "old-provinces.png".into();
        let old_text = manifest.to_string();
        std::fs::write(map.join("map.json"), &old_text).unwrap();
        put(&map, "old-provinces.png", b"old");

        let err = save_with(&d.maps, "two-shores", &text, |_, _| {
            Err(std::io::Error::other("disk full"))
        })
        .unwrap_err();
        assert!(err.contains("disk full"), "{err}");
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            old_text
        );
        assert_eq!(
            list_files(&map),
            ["map.json", "old-provinces.png", "picture.png"]
        );
    }

    #[test]
    fn every_command_refuses_an_id_valid_id_refuses() {
        let d = dirs();
        new_map(&d);
        put(&d.maps, "x/map.json", br#"{"id":"x"}"#);
        let src = put(&d.zips, "picture.png", b"png");
        for id in ["../two-shores", "two-shores/..", "", "/tmp", "a\\b", "a.b"] {
            let err = save(&d.maps, id, MANIFEST).unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
            let err = import_file(&d.maps, id, &src, Role::Picture).unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
            let err = remove_file(&d.maps, id, "picture.png").unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
        }
    }

    #[test]
    fn an_imported_picture_gets_a_new_name_each_time() {
        let d = dirs();
        let map = new_map(&d);
        let src = put(&d.zips, "My Picture.PNG", b"png");
        let first = import_file(&d.maps, "two-shores", &src, Role::Picture).unwrap();
        let second = import_file(&d.maps, "two-shores", &src, Role::Picture).unwrap();
        assert_ne!(first.file, second.file);
        for imported in [&first, &second] {
            assert!(imported.file.starts_with("picture-"), "{}", imported.file);
            assert!(imported.file.ends_with(".png"), "{}", imported.file);
            assert!(!imported.file.contains('/'));
            assert_eq!(imported.files, std::slice::from_ref(&imported.file));
            assert_eq!(std::fs::read(map.join(&imported.file)).unwrap(), b"png");
        }

        let height = put(&d.zips, "height.webp", b"webp");
        let imported = import_file(&d.maps, "two-shores", &height, Role::Heightmap).unwrap();
        assert!(imported.file.starts_with("heightmap-"), "{}", imported.file);
        assert!(imported.file.ends_with(".webp"), "{}", imported.file);
    }

    #[test]
    fn a_file_of_the_wrong_type_for_its_role_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let cases = [
            ("picture.webp", Role::Picture),
            ("picture.gif", Role::Picture),
            ("noext", Role::Picture),
            ("tower.glb", Role::Heightmap),
            ("picture.png", Role::Model),
            ("tower.bin", Role::Model),
        ];
        for (name, role) in cases {
            let src = put(&d.zips, name, b"x");
            assert!(
                import_file(&d.maps, "two-shores", &src, role).is_err(),
                "{name}"
            );
        }
        assert!(Role::parse("script").is_err());
        assert_eq!(Role::parse("model"), Ok(Role::Model));
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_missing_source_file_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let src = d.zips.join("gone.png");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Picture).is_err());
        let src = d.zips.join("gone.glb");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_glb_model_is_stored_under_models() {
        let d = dirs();
        let map = new_map(&d);
        let src = put(&d.zips, "Tall Tower.glb", b"glb");
        let imported = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap();
        assert!(imported.file.starts_with("models/"), "{}", imported.file);
        assert!(
            imported.file.ends_with("/Tall Tower.glb"),
            "{}",
            imported.file
        );
        assert_eq!(imported.file.split('/').count(), 3);
        assert_eq!(imported.files, std::slice::from_ref(&imported.file));
        assert_eq!(std::fs::read(map.join(&imported.file)).unwrap(), b"glb");
    }

    #[test]
    fn a_gltf_model_brings_its_buffer_and_texture() {
        let d = dirs();
        let map = new_map(&d);
        let src_dir = d.zips.join("model");
        put(&src_dir, "tower.bin", b"bin");
        put(&src_dir, "textures/wood grain.png", b"png");
        let gltf = serde_json::json!({
            "buffers": [
                { "uri": "tower.bin" },
                { "uri": "data:application/octet-stream;base64,AAAA" },
                { "byteLength": 4 }
            ],
            "images": [
                { "uri": "./textures/wood%20grain.png" },
                { "uri": "textures/../textures/wood grain.png" }
            ]
        });
        let src = put(&src_dir, "tower.gltf", gltf.to_string().as_bytes());

        let imported = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap();
        let folder = imported.file.strip_suffix("tower.gltf").unwrap();
        assert!(folder.starts_with("models/"), "{folder}");
        assert_eq!(
            imported.files,
            [
                imported.file.clone(),
                format!("{folder}tower.bin"),
                format!("{folder}textures/wood grain.png"),
            ]
        );
        assert_eq!(
            std::fs::read(map.join(format!("{folder}tower.bin"))).unwrap(),
            b"bin"
        );
        assert_eq!(
            std::fs::read(map.join(format!("{folder}textures/wood grain.png"))).unwrap(),
            b"png"
        );
        // The model is copied as it was, not rewritten.
        assert_eq!(
            std::fs::read(map.join(&imported.file)).unwrap(),
            std::fs::read(&src).unwrap()
        );
    }

    #[test]
    fn a_gltf_naming_a_file_outside_its_folder_is_refused_and_leaves_nothing() {
        let d = dirs();
        let map = new_map(&d);
        let secret = put(&d.zips, "secret.bin", b"secret");
        put(&d.zips, "model/sub/inner.bin", b"inner");
        let absolute = secret.to_str().unwrap().to_string();
        let uris = [
            "../secret.bin",
            "%2e%2e/secret.bin",
            "%2E%2E%2Fsecret.bin",
            "sub/../../secret.bin",
            "..\\secret.bin",
            "sub\\inner.bin",
            absolute.as_str(),
            "/etc/hosts",
            "%2Fetc%2Fhosts",
        ];
        for uri in uris {
            let src = gltf_naming(&d.zips, &["sub/inner.bin", uri]);
            let err = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap_err();
            assert!(err.contains("outside"), "{uri}: {err}");
            assert_eq!(list_files(&map), ["map.json"], "{uri}");
            assert!(!map.join("models").exists(), "{uri}");
        }
    }

    #[test]
    fn a_gltf_naming_a_missing_file_or_a_wrong_type_is_refused_and_leaves_nothing() {
        let d = dirs();
        let map = new_map(&d);
        put(&d.zips, "model/run.sh", b"#!/bin/sh");
        put(&d.zips, "model/folder.bin/x", b"x");
        for uri in ["missing.bin", "run.sh", "folder.bin", "", "%zz.bin"] {
            let src = gltf_naming(&d.zips, &[uri]);
            assert!(
                import_file(&d.maps, "two-shores", &src, Role::Model).is_err(),
                "{uri}"
            );
            assert_eq!(list_files(&map), ["map.json"], "{uri}");
            assert!(!map.join("models").exists(), "{uri}");
        }
        // A model that is not JSON is refused too.
        let src = put(&d.zips, "model/broken.gltf", b"not json");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_failed_gltf_leaves_the_models_already_imported() {
        let d = dirs();
        let map = new_map(&d);
        let glb = put(&d.zips, "tower.glb", b"glb");
        let kept = import_file(&d.maps, "two-shores", &glb, Role::Model).unwrap();
        let src = gltf_naming(&d.zips, &["../tower.glb"]);
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json".to_string(), kept.file]);
    }

    #[cfg(unix)]
    #[test]
    fn a_gltf_naming_a_link_out_of_its_folder_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let secret = put(&d.zips, "secret.bin", b"secret");
        let src = gltf_naming(&d.zips, &["link.bin"]);
        std::os::unix::fs::symlink(&secret, d.zips.join("model/link.bin")).unwrap();
        let err = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap_err();
        assert!(err.contains("outside"), "{err}");
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn gltf_uris_resolve_as_the_frontend_resolves_them() {
        let ok = |uri: &str| gltf_uri_steps(uri).unwrap().unwrap().join("/");
        assert_eq!(ok("a/./b//c.bin"), "a/b/c.bin");
        assert_eq!(ok("a/../b.bin"), "b.bin");
        assert_eq!(ok("a%20b.bin"), "a b.bin");
        // Broken escapes are kept as written, as decodeURIComponent throws.
        assert_eq!(ok("100%.bin"), "100%.bin");
        assert_eq!(ok("%ff.bin"), "%ff.bin");
        assert!(gltf_uri_steps("data:,x").is_none());
        assert!(gltf_uri_steps("https://example.com/x.bin").is_none());
        assert!(gltf_uri_steps("..").unwrap().is_err());
        assert!(gltf_uri_steps("a/%2e%2e/%2e%2e/x").unwrap().is_err());
        // Names Windows would shorten to another file's.
        assert!(gltf_uri_steps("tower.bin.").unwrap().is_err());
        assert!(gltf_uri_steps("tower.bin%20").unwrap().is_err());
        assert!(gltf_uri_steps("textures./wood.png").unwrap().is_err());
    }

    #[test]
    fn remove_deletes_a_file_and_the_folder_it_emptied() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models/a/tower.gltf", b"{}");
        put(&map, "models/a/textures/wood.png", b"png");
        put(&map, "models/b/tower.glb", b"glb");

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/a/textures/wood.png"),
            Ok(true)
        );
        assert!(!map.join("models/a/textures").exists());
        assert!(map.join("models/a").exists());

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/a/tower.gltf"),
            Ok(true)
        );
        assert!(!map.join("models/a").exists());
        assert!(map.join("models/b/tower.glb").exists());

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/b/tower.glb"),
            Ok(true)
        );
        assert!(!map.join("models").exists());
        assert!(map.join("map.json").exists());
    }

    #[test]
    fn remove_accepts_a_file_that_is_not_there() {
        let d = dirs();
        new_map(&d);
        assert_eq!(remove_file(&d.maps, "two-shores", "picture.png"), Ok(false));
        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/x/tower.glb"),
            Ok(false)
        );
    }

    #[test]
    fn remove_refuses_the_manifest_and_names_outside_the_folder() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models/a/tower.glb", b"glb");
        let outside = put(&d.maps, "outside.png", b"png");
        let absolute = outside.to_str().unwrap().to_string();
        let names = [
            "map.json",
            "MAP.JSON",
            "./map.json",
            "map.json.",
            "map.json ",
            "models/./a/tower.glb",
            "models/a./tower.glb",
            "models/a /tower.glb",
            "models/a/tower.glb.",
            "../outside.png",
            "models/../map.json",
            "models/a/../../../outside.png",
            "..",
            "models\\a\\tower.glb",
            "..\\outside.png",
            absolute.as_str(),
            "/etc/hosts",
            "",
            "models//a/tower.glb",
            "models/a/",
            "C:/outside.png",
            "models/a",
        ];
        for name in names {
            assert!(remove_file(&d.maps, "two-shores", name).is_err(), "{name}");
        }
        assert!(outside.exists());
        assert_eq!(list_files(&map), ["map.json", "models/a/tower.glb"]);
    }

    #[cfg(unix)]
    #[test]
    fn remove_does_not_follow_a_link_out_of_the_map() {
        let d = dirs();
        let map = new_map(&d);
        let outside = put(&d.zips, "elsewhere/picture.png", b"png");
        std::os::unix::fs::symlink(d.zips.join("elsewhere"), map.join("linked")).unwrap();
        assert!(remove_file(&d.maps, "two-shores", "linked/picture.png").is_err());
        assert!(outside.exists());
    }

    #[test]
    fn the_listing_holds_the_files_the_commands_reported() {
        let d = dirs();
        new_map(&d);
        let picture = put(&d.zips, "picture.jpg", b"jpg");
        let glb = put(&d.zips, "tower.glb", b"glb");
        put(&d.zips, "model/tower.bin", b"bin");
        let gltf = gltf_naming(&d.zips, &["tower.bin"]);

        let mut expected = vec!["map.json".to_string()];
        for (src, role) in [
            (&picture, Role::Picture),
            (&glb, Role::Model),
            (&gltf, Role::Model),
        ] {
            expected.extend(import_file(&d.maps, "two-shores", src, role).unwrap().files);
        }
        let removed = import_file(&d.maps, "two-shores", &picture, Role::Picture).unwrap();
        assert_eq!(remove_file(&d.maps, "two-shores", &removed.file), Ok(true));
        let saved = r#"{"id":"two-shores","title":"Saved"}"#;
        save(&d.maps, "two-shores", saved).unwrap();
        expected.sort();

        let mut items = Vec::new();
        list_maps(&d.maps, "imported", &mut items);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].folder, "two-shores");
        assert_eq!(items[0].manifest, saved);
        assert_eq!(items[0].files, expected);
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    /// Export the map `two-shores` to `zips/out.zip`.
    fn export_to(d: &Dirs, list: &[&str], limits: Limits) -> Result<PathBuf, String> {
        let dest = d.zips.join("out.zip");
        export(&d.maps, "two-shores", &names(list), &dest, limits).map(|()| dest)
    }

    /// The files in `zips`, so a test can show a refused export left nothing.
    fn zips_left(d: &Dirs) -> Vec<String> {
        list_files(&d.zips)
    }

    #[test]
    fn an_exported_map_stages_with_the_files_named() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "picture.png", b"png");
        put(&map, "models/tower.glb", b"glb");
        put(&map, "unused.png", b"left behind");
        let zip = export_to(&d, &["picture.png", "models/tower.glb"], SMALL).unwrap();
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(staged.id, "two-shores");
        assert_eq!(staged.skipped, 0);
        assert_eq!(
            staged.files,
            ["map.json", "models/tower.glb", "picture.png"]
        );
        assert_eq!(staged.manifest, MANIFEST);
    }

    #[test]
    fn a_gltf_keeps_its_buffer_and_texture_paths() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "model/tower.gltf", b"{}");
        put(&map, "model/tower.bin", b"bin");
        put(&map, "model/textures/skin.png", b"png");
        let list = [
            "model/tower.gltf",
            "model/tower.bin",
            "model/textures/skin.png",
        ];
        let zip = export_to(&d, &list, SMALL).unwrap();
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(
            staged.files,
            [
                "map.json",
                "model/textures/skin.png",
                "model/tower.bin",
                "model/tower.gltf"
            ]
        );
        let unpacked = d.staging.join(&staged.token);
        assert_eq!(
            std::fs::read(unpacked.join("model/textures/skin.png")).unwrap(),
            b"png"
        );
    }

    #[test]
    fn export_files_lists_the_manifest_first_and_each_name_once() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "picture.png", b"png");
        let files = export_files(
            &map,
            &names(&["picture.png", "map.json", "MAP.JSON", "picture.png"]),
            SMALL,
        )
        .unwrap();
        assert_eq!(
            files,
            [
                ("map.json".to_string(), map.join("map.json")),
                ("picture.png".to_string(), map.join("picture.png")),
            ]
        );
    }

    #[test]
    fn export_files_refuses_names_that_leave_the_folder_or_import_would_skip() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "picture.png", b"png");
        put(&map, "notes.txt", b"txt");
        put(&map, ".hidden.png", b"png");
        put(&map, "__MACOSX/picture.png", b"png");
        put(&d.maps, "other/picture.png", b"png");
        for name in [
            "../other/picture.png",
            "models/../picture.png",
            "./picture.png",
            "/etc/picture.png",
            "models\\picture.png",
            "models//picture.png",
            "",
            "notes.txt",
            ".hidden.png",
            "__MACOSX/picture.png",
            "missing.png",
            "picture.png/",
            "models/a:b.png",
        ] {
            let err = export_files(&map, &names(&[name]), SMALL).unwrap_err();
            assert_eq!(err, format!("Not a file in the map folder: {name}"));
        }
    }

    #[test]
    fn export_files_refuses_a_folder_named_as_a_file() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models.png/tower.glb", b"glb");
        assert!(export_files(&map, &names(&["models.png"]), SMALL).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn export_files_refuses_a_linked_file_or_folder() {
        let d = dirs();
        let map = new_map(&d);
        let secret = put(&d.zips, "elsewhere/secret.png", b"secret");
        std::os::unix::fs::symlink(&secret, map.join("linked.png")).unwrap();
        std::os::unix::fs::symlink(d.zips.join("elsewhere"), map.join("linked")).unwrap();
        for name in ["linked.png", "linked/secret.png"] {
            assert!(
                export_files(&map, &names(&[name]), SMALL).is_err(),
                "{name}"
            );
        }
    }

    #[test]
    fn export_files_refuses_a_set_over_the_limits() {
        let d = dirs();
        let map = new_map(&d);
        let manifest_len = MANIFEST.len() as u64;
        put(&map, "a.png", &[0; 10]);
        put(&map, "b.png", &[0; 10]);
        let both = names(&["a.png", "b.png"]);

        let fits = Limits {
            max_bytes: manifest_len + 20,
            max_entries: 3,
        };
        assert_eq!(export_files(&map, &both, fits).unwrap().len(), 3);

        let few = Limits {
            max_entries: 2,
            ..fits
        };
        assert_eq!(export_files(&map, &both, few).unwrap_err(), OVER_LIMITS);

        let small = Limits {
            max_bytes: manifest_len + 19,
            ..fits
        };
        assert_eq!(export_files(&map, &both, small).unwrap_err(), OVER_LIMITS);
    }

    #[test]
    fn the_default_limits_are_the_imports() {
        assert_eq!(Limits::DEFAULT.max_entries, 1024);
        assert_eq!(Limits::DEFAULT.max_bytes, 256 * 1024 * 1024);
    }

    #[test]
    fn a_refused_export_leaves_no_file_at_dest() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "picture.png", b"png");
        let tiny = Limits {
            max_bytes: 1,
            max_entries: 16,
        };
        for (name, limits) in [
            ("../escape.png", SMALL),
            ("missing.png", SMALL),
            ("picture.png", tiny),
        ] {
            assert!(export_to(&d, &[name], limits).is_err());
            assert!(zips_left(&d).is_empty(), "{name}");
        }
    }

    #[test]
    fn a_failed_export_keeps_the_file_already_at_dest() {
        let d = dirs();
        new_map(&d);
        let dest = put(&d.zips, "out.zip", b"earlier");
        let missing = d.zips.join("no-folder/out.zip");
        assert!(export(&d.maps, "two-shores", &[], &missing, SMALL).is_err());
        assert!(export(
            &d.maps,
            "two-shores",
            &names(&["missing.png"]),
            &dest,
            SMALL
        )
        .is_err());
        assert_eq!(std::fs::read(&dest).unwrap(), b"earlier");
        assert_eq!(zips_left(&d), ["out.zip"]);
    }

    #[test]
    fn export_refuses_a_bundled_map_and_a_bad_id() {
        let d = dirs();
        put(&d.bundled, "two-shores/map.json", MANIFEST.as_bytes());
        let err = export_to(&d, &[], SMALL).unwrap_err();
        assert!(err.contains("no imported map"), "{err}");
        let dest = d.zips.join("out.zip");
        assert!(export(&d.maps, "../bundled/two-shores", &[], &dest, SMALL).is_err());
        assert!(zips_left(&d).is_empty());
    }

    #[test]
    fn export_refuses_a_relative_dest() {
        let d = dirs();
        new_map(&d);
        let err = export(&d.maps, "two-shores", &[], Path::new("out.zip"), SMALL).unwrap_err();
        assert!(err.contains("Cannot save"), "{err}");
    }

    /// The map `two-shores` carried as data URIs, built from `(name, uri)`.
    fn carried(entries: &[(&str, String)]) -> std::collections::BTreeMap<String, String> {
        entries
            .iter()
            .map(|(n, u)| (n.to_string(), u.clone()))
            .collect()
    }

    fn uri(media: &str, bytes: &[u8]) -> String {
        format!("data:{media};base64,{}", base64_encode(bytes))
    }

    fn manifest_uri() -> String {
        uri("application/json", MANIFEST.as_bytes())
    }

    #[test]
    fn base64_round_trips_and_refuses_damaged_text() {
        for len in 0..12 {
            let bytes: Vec<u8> = (0..len).map(|i| (i * 37 + 200) as u8).collect();
            assert_eq!(base64_decode(&base64_encode(&bytes)).unwrap(), bytes);
        }
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_decode("TWE=").unwrap(), b"Ma");
        for bad in [
            "TWF",
            "TW=u",
            "TWFu=",
            "TW==TWFu",
            "T===",
            "TW u",
            "TWF\n",
            "TWF*",
            "TWFu\u{e9}",
        ] {
            assert!(base64_decode(bad).is_none(), "{bad:?}");
        }
    }

    #[test]
    fn read_files_then_stage_files_gives_the_same_folder() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "picture.png", &[0x89, b'P', b'N', b'G', 0, 255]);
        put(
            &map,
            "model/tower.gltf",
            br#"{"buffers":[{"uri":"tower.bin"}]}"#,
        );
        put(&map, "model/tower.bin", &[1, 2, 3, 4, 5]);
        put(&map, "model/textures/skin.jpg", &[9; 7]);
        let list = names(&[
            "picture.png",
            "model/tower.gltf",
            "model/tower.bin",
            "model/textures/skin.jpg",
        ]);
        let files = read_files(&d.maps, "two-shores", &list, SMALL).unwrap();
        assert_eq!(files.len(), 5);
        assert!(files["map.json"].starts_with("data:application/json;base64,"));
        assert!(files["picture.png"].starts_with("data:image/png;base64,"));
        assert!(files["model/tower.gltf"].starts_with("data:model/gltf+json;base64,"));
        assert!(files["model/tower.bin"].starts_with("data:application/octet-stream;base64,"));
        assert!(files["model/textures/skin.jpg"].starts_with("data:image/jpeg;base64,"));

        let staged = stage_files(&files, &d.staging, SMALL).unwrap();
        assert_eq!(staged.id, "two-shores");
        assert_eq!(staged.skipped, 0);
        assert_eq!(staged.manifest, MANIFEST);
        let folder = d.staging.join(&staged.token);
        assert_eq!(staged.files, list_files(&map));
        for name in &staged.files {
            assert_eq!(
                std::fs::read(folder.join(name)).unwrap(),
                std::fs::read(map.join(name)).unwrap(),
                "{name}"
            );
        }
    }

    #[test]
    fn staged_files_commit_like_a_zip() {
        let d = dirs();
        let files = carried(&[("map.json", manifest_uri())]);
        let staged = stage_files(&files, &d.staging, SMALL).unwrap();
        let (outcome, id) = commit(&d.staging, &d.maps, None, &staged.token, false).unwrap();
        assert_eq!((outcome, id.as_str()), (Commit::Imported, "two-shores"));
        assert!(d.maps.join("two-shores/map.json").is_file());
    }

    #[test]
    fn stage_files_skips_hidden_files_and_unknown_types() {
        let d = dirs();
        let png = uri("image/png", b"png");
        let files = carried(&[
            ("map.json", manifest_uri()),
            ("picture.png", png.clone()),
            ("run.sh", uri("text/x-sh", b"rm -rf ~")),
            ("page.html", uri("text/html", b"<p>")),
            (".hidden/x.png", png.clone()),
            (".x.png", png.clone()),
            ("__MACOSX/picture.png", png),
        ]);
        let staged = stage_files(&files, &d.staging, SMALL).unwrap();
        assert_eq!(staged.skipped, 5);
        assert_eq!(staged.files, ["map.json", "picture.png"]);
    }

    #[test]
    fn stage_files_refuses_names_that_leave_the_folder() {
        let d = dirs();
        let png = uri("image/png", b"png");
        for name in [
            "../x.png",
            "../../outside/map.json",
            "/abs.png",
            "a/./b.png",
            "a/../b.png",
            "a\\b.png",
            "a//b.png",
            "",
            "c:/x.png",
            "a\0.png",
            "models./b.png",
            "models /b.png",
            "models/a:b.png",
            "models/b.png:hidden.png",
        ] {
            let files = carried(&[("map.json", manifest_uri()), (name, png.clone())]);
            let err = stage_files(&files, &d.staging, SMALL).unwrap_err();
            assert!(err.contains("outside the map folder"), "{name:?}: {err}");
            assert!(!d.staging.exists(), "{name:?}");
        }
        assert!(!d.zips.parent().unwrap().join("outside").exists());
    }

    #[test]
    fn stage_files_needs_a_manifest_with_a_good_id() {
        let d = dirs();
        let png = uri("image/png", b"png");
        let missing = carried(&[("picture.png", png.clone())]);
        assert!(stage_files(&missing, &d.staging, SMALL).is_err());
        assert!(!d.staging.exists());

        let upper = carried(&[("MAP.JSON", manifest_uri()), ("picture.png", png)]);
        assert!(stage_files(&upper, &d.staging, SMALL).is_err());
        assert!(!d.staging.exists());

        for manifest in [r#"{"id":"../up"}"#, r#"{"title":"no id"}"#, r#"{"id":""}"#] {
            let files = carried(&[("map.json", uri("application/json", manifest.as_bytes()))]);
            let err = stage_files(&files, &d.staging, SMALL).unwrap_err();
            assert_eq!(err, no_id_message(), "{manifest}");
            assert!(!d.staging.exists(), "{manifest}");
        }
    }

    #[test]
    fn stage_files_refuses_values_that_are_not_base64_data_uris_of_their_type() {
        let d = dirs();
        for value in [
            "https://example.com/picture.png".to_string(),
            "/etc/passwd".to_string(),
            "data:image/png,cG5n".to_string(),
            "data:image/jpeg;base64,cG5n".to_string(),
            "data:text/html;base64,cG5n".to_string(),
            "data:image/png;base64,cG5n!".to_string(),
            "data:image/png;base64,cG5".to_string(),
            "data:image/png;charset=utf-8;base64,cG5n".to_string(),
            "DATA:image/png;base64,cG5n".to_string(),
            String::new(),
        ] {
            let files = carried(&[("map.json", manifest_uri()), ("picture.png", value.clone())]);
            let err = stage_files(&files, &d.staging, SMALL).unwrap_err();
            assert!(err.contains("picture.png"), "{value}: {err}");
            assert!(!d.staging.exists(), "{value}");
        }
    }

    #[test]
    fn stage_files_refuses_a_set_over_the_limits() {
        let d = dirs();
        let manifest_len = MANIFEST.len() as u64;
        let files = carried(&[
            ("map.json", manifest_uri()),
            ("a.png", uri("image/png", &[0; 10])),
            ("b.png", uri("image/png", &[0; 10])),
        ]);
        let fits = Limits {
            max_bytes: manifest_len + 20,
            max_entries: 3,
        };
        assert!(stage_files(&files, &d.staging, fits).is_ok());

        let few = Limits {
            max_entries: 2,
            ..fits
        };
        let small = Limits {
            max_bytes: manifest_len + 19,
            ..fits
        };
        for limits in [few, small] {
            assert!(stage_files(&files, &d.staging, limits).is_err());
            assert!(!d.staging.exists());
        }

        // Skipped files count towards the number of files, as in a zip.
        let with_skipped = carried(&[
            ("map.json", manifest_uri()),
            ("a.sh", uri("text/x-sh", b"")),
            ("b.sh", uri("text/x-sh", b"")),
        ]);
        assert!(stage_files(&with_skipped, &d.staging, few).is_err());

        // A value far too big is refused before it is decoded.
        let huge = carried(&[
            ("map.json", manifest_uri()),
            (
                "big.png",
                format!("data:image/png;base64,{}", "A".repeat(4096)),
            ),
        ]);
        let err = stage_files(&huge, &d.staging, fits).unwrap_err();
        assert!(err.contains("larger than a map may be"), "{err}");
        assert!(!d.staging.exists());
    }

    #[test]
    fn stage_files_clears_an_earlier_import() {
        let d = dirs();
        let files = carried(&[("map.json", manifest_uri())]);
        let first = stage_files(&files, &d.staging, SMALL).unwrap();
        let second = stage_files(&files, &d.staging, SMALL).unwrap();
        assert!(!d.staging.join(&first.token).exists());
        assert!(d.staging.join(&second.token).join("map.json").is_file());
    }

    #[test]
    fn read_files_refuses_a_bundled_map_a_bad_id_and_a_missing_name() {
        let d = dirs();
        put(&d.bundled, "two-shores/map.json", MANIFEST.as_bytes());
        let err = read_files(&d.maps, "two-shores", &[], SMALL).unwrap_err();
        assert!(err.contains("no imported map"), "{err}");
        assert!(read_files(&d.maps, "../bundled/two-shores", &[], SMALL).is_err());

        let d = dirs();
        new_map(&d);
        for name in ["missing.png", "../two-shores/map.json", "notes.txt"] {
            let err = read_files(&d.maps, "two-shores", &names(&[name]), SMALL).unwrap_err();
            assert_eq!(err, format!("Not a file in the map folder: {name}"));
        }
        let tiny = Limits {
            max_bytes: 1,
            max_entries: 16,
        };
        assert_eq!(
            read_files(&d.maps, "two-shores", &[], tiny).unwrap_err(),
            OVER_LIMITS
        );
    }

    #[test]
    fn remove_file_refuses_a_colon_in_a_nested_step() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models/a.png", b"png");
        let err = remove_file(&d.maps, "two-shores", "models/a.png:stream").unwrap_err();
        assert!(err.contains("Not a file in the map folder"), "{err}");
        assert!(map.join("models/a.png").is_file());
    }
}
