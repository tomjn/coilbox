//! The shared store an imported unit's textures live in.
//!
//! A texture is an asset in its own right rather than something one unit owns:
//! two units can name the same file, and both want the same copy of it. So the
//! store is keyed by content, `<sha256>.<ext>`, and two units importing the
//! same 8192 DDS hold one copy of it where a per-project sidecar would hold
//! two.
//!
//! Content addressing is also what makes refreshing work. The webview caches a
//! texture behind its URL, so a file edited in Photoshop and read back under
//! the same name would go on drawing the old bytes. Changed bytes hash to a
//! different key, so the URL changes and there is nothing stale to serve.
//!
//! A `.bmp`, a `.tga` or a `.tif` is re-encoded to PNG on the way in, because a
//! webview renders none of them and they are most of what the legacy games ship.
//! Everything else is stored as it arrived, `.dds` above all: a shared 8192
//! square atlas is 64 MiB packed and 256 MiB as RGBA, and the webview uploads it
//! still compressed.

use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Generous next to the largest unit texture in the games checked, an 8192
/// square DDS at 64 MiB, and small enough that a mistaken pick cannot fill the
/// disk.
pub const MAX_TEXTURE_BYTES: u64 = 128 * 1024 * 1024;

/// Where a `.s3o` names its textures, relative to the folder the game is in.
const TEXTURE_DIR: &str = "unittextures";

/// Where a `.3do`'s tiles live, inside [`TEXTURE_DIR`].
const TATEX_DIR: &str = "tatex";

/// The extensions a texture name is tried with when the one it names is not
/// there, which happens when a game reskins a model from `.tga` to `.dds`
/// without rewriting its headers.
const TEXTURE_EXTS: &[&str] = &["dds", "png", "tga", "bmp", "jpg", "jpeg"];

/// Textures put in the store since coilbox started, which [`prune`] keeps.
///
/// The document that will name a new texture is saved only once an import, a
/// file picker or a bake has finished, and a prune asked for before that has a
/// list without it (#6749).
static HELD: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

fn held() -> MutexGuard<'static, Option<HashSet<PathBuf>>> {
    HELD.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keep a texture until coilbox closes. Call this before looking whether the
/// store has the file, so a prune running at the same time either leaves it or
/// has already deleted it.
pub fn hold(dir: &Path, key: &str) {
    held().get_or_insert_default().insert(dir.join(key));
}

/// A texture that has been put in the store.
pub struct Stored {
    /// The file in the store, which is what the document names.
    pub key: String,
    /// What the file was called where it came from, which is what the model
    /// header names and what an export writes it back out as.
    pub name: String,
    pub bytes: usize,
}

/// Read a texture off disk and put it in the store, or say why not.
///
/// Re-reading a file that has not changed writes nothing and gives back the
/// same key, because the key is the content. That is also what makes refreshing
/// an edited file cheap: only genuinely new bytes cost a write.
pub fn store(dir: &Path, source: &Path) -> Result<Stored, String> {
    let (name, bytes) = read_source(source)?;
    let ext = extension(source);
    let (ext, payload) = match to_webview_format(&ext, &bytes) {
        Some(png) => ("png".to_string(), png),
        None => (ext, bytes),
    };
    put(dir, name, &ext, payload)
}

/// [`store`], with the alpha turned over: what the engine draws an Assimp
/// model's `tex1` with when the metafile's `invertteamcolor` is on, which an
/// `.s3o` cannot ask for.
///
/// Always a PNG, named `<name>_inverted.png`. An export keeps a file the game
/// already has, so under its own name the unit would be left naming the picture
/// with the mask the wrong way round. A picture with no alpha decodes as opaque
/// and comes out as no team colour at all, which is also what the engine draws.
pub fn store_inverted(dir: &Path, source: &Path) -> Result<Stored, String> {
    let (name, bytes) = read_source(source)?;
    let mut image = coilbox_texture::decode(&extension(source), &bytes)
        .ok_or_else(|| format!("could not decode {}", source.display()))?;
    for pixel in image.pixels_mut() {
        pixel[3] = 255 - pixel[3];
    }
    let payload = coilbox_texture::encode_png(&image)
        .ok_or_else(|| format!("could not re-encode {}", source.display()))?;
    let stem = name
        .rsplit_once('.')
        .map_or(name.as_str(), |(stem, _)| stem);
    put(dir, format!("{stem}_inverted.png"), "png", payload)
}

/// A texture's file name and bytes, unless it is too big to be one.
fn read_source(source: &Path) -> Result<(String, Vec<u8>), String> {
    let meta = std::fs::metadata(source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    if meta.len() > MAX_TEXTURE_BYTES {
        return Err(format!(
            "{} is {} bytes, which is far larger than any unit texture",
            source.display(),
            meta.len()
        ));
    }
    let bytes =
        std::fs::read(source).map_err(|e| format!("could not read {}: {e}", source.display()))?;

    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| format!("{} has no file name", source.display()))?
        .to_string();
    Ok((name, bytes))
}

/// Write `payload` under the key its content gives it, if it is not there yet.
fn put(dir: &Path, name: String, ext: &str, payload: Vec<u8>) -> Result<Stored, String> {
    let key = format!("{}.{ext}", hex(&Sha256::digest(&payload)));
    hold(dir, &key);
    let target = dir.join(&key);
    if !target.is_file() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("could not create the texture folder: {e}"))?;
        std::fs::write(&target, &payload)
            .map_err(|e| format!("could not store the texture: {e}"))?;
    }

    Ok(Stored {
        key,
        name,
        bytes: payload.len(),
    })
}

/// The extensions a texture that arrives as bytes may be stored under: the ones
/// the store itself keeps after an import, since anything else was re-encoded
/// to PNG on the way in.
const SHARED_EXTS: &[&str] = &["dds", "png", "jpg", "jpeg"];

/// Put bytes that arrived in a shared module code (#5073) in the store under
/// the key the sender's store gave them.
///
/// The bytes came from outside the app, so the key has to be exactly what this
/// store would have called them: their own SHA-256 and one of the extensions
/// the store keeps. That leaves a sender no way to choose a file name or to
/// replace a texture already held.
pub fn store_shared(dir: &Path, key: &str, bytes: &[u8]) -> Result<(), String> {
    let (hash, ext) = key
        .split_once('.')
        .ok_or_else(|| format!("{key} is not a texture key"))?;
    if !SHARED_EXTS.contains(&ext) {
        return Err(format!("{key} is not a kind of texture the store holds"));
    }
    if bytes.len() as u64 > MAX_TEXTURE_BYTES {
        return Err(format!(
            "{key} is {} bytes, which is far larger than any unit texture",
            bytes.len()
        ));
    }
    if hex(&Sha256::digest(bytes)) != hash {
        return Err(format!("the bytes sent as {key} are not that texture"));
    }
    hold(dir, key);
    let target = dir.join(key);
    if target.is_file() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("could not create the texture folder: {e}"))?;
    std::fs::write(&target, bytes).map_err(|e| format!("could not store the texture: {e}"))
}

/// Lowercase hex, two digits a byte.
///
/// Spelled out because sha2 0.11's output type does not format itself. Its
/// predecessor's did, and `{:x}` over that produced exactly this, so a store
/// filled by an older build still answers to the keys a new one asks for.
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The texture a model's header names, as a path on disk, if it can be found.
///
/// What the header says is not what resolves it: it names `Beacon_1.dds` and
/// the bytes are somewhere in the game folder the model came out of, normally
/// in `unittextures/` at the top of it. So the search walks up from the model
/// looking for that folder, then falls back to looking beside the model itself.
/// Case-insensitively, and trying the other extensions, because a game that
/// reskins a model does not always rewrite its headers.
///
/// Not finding it is not fatal. The model draws untextured and the import says
/// which file it wanted.
pub fn find_beside_model(model: &Path, name: &str) -> Option<PathBuf> {
    let want = name.trim().replace('\\', "/");
    let want = want.rsplit('/').next()?;
    if want.is_empty() {
        return None;
    }

    let mut dir = model.parent();
    while let Some(here) = dir {
        if let Some(textures) = child_dir(here, TEXTURE_DIR) {
            if let Some(hit) = find_in(&textures, want) {
                return Some(hit);
            }
        }
        dir = here.parent();
    }
    find_in(model.parent()?, want)
}

/// One of a `.3do`'s tiles, as a path on disk, if it can be found.
///
/// A different search from the one above, because a `.3do` names its textures
/// differently. They live in `unittextures/tatex/` rather than `unittextures/`,
/// and the engine appends `00` to the name before looking: a face naming
/// `arm2` is drawn with `arm200`. The exception is a name listed in the game's
/// `unittextures/tatex/teamtex.txt`, which is a region the engine paints in the
/// player's colour and which is stored under the bare name.
///
/// A face can also name an empty string rather than naming nothing at all
/// (issue #2610). The engine does not special-case that: an empty name is not
/// in `teamtex.txt` either, so it becomes `"00"` the same as any other name,
/// and resolves to a real file, e.g. Balanced Annihilation's
/// `unittextures/tatex/00.bmp`. So this takes an empty `name` exactly like a
/// full one rather than bailing out early.
///
/// Rather than read that list, both spellings are tried, and which one matched
/// is the answer to whether this is a team-colour region. That is the same
/// question `teamtex.txt` answers, because being in that list is exactly what
/// makes a name skip the suffix.
///
/// Not finding it is not fatal. Those faces are drawn plain and the import says
/// which tiles it wanted.
pub fn find_tile_beside_model(model: &Path, name: &str) -> Option<Tile> {
    let want = name.trim().replace('\\', "/");
    let want = want.rsplit('/').next()?.to_lowercase();
    let suffixed = format!("{want}00");
    let tile = |path: PathBuf, team_colour: bool| Tile { path, team_colour };

    let mut dir = model.parent();
    while let Some(here) = dir {
        if let Some(textures) = child_dir(here, TEXTURE_DIR) {
            for folder in [child_dir(&textures, TATEX_DIR), Some(textures.clone())]
                .into_iter()
                .flatten()
            {
                for (candidate, team_colour) in [(&suffixed, false), (&want, true)] {
                    if let Some(hit) = find_in(&folder, candidate) {
                        return Some(tile(hit, team_colour));
                    }
                }
            }
        }
        dir = here.parent();
    }
    // Beside the model, which is where a staged copy puts everything it
    // unpacked and where a map's own feature textures live.
    let beside = model.parent()?;
    find_in(beside, &suffixed)
        .map(|hit| tile(hit, false))
        .or_else(|| find_in(beside, &want).map(|hit| tile(hit, true)))
}

/// The file name of the Total Annihilation palette a `.3do` face names an
/// entry of instead of a texture.
const PALETTE_FILE: &str = "palette.pal";

/// The palette beside a staged or loose model, if it is there.
///
/// The same search as [`find_tile_beside_model`], because the file lives next
/// to the tiles it colours: `unittextures/tatex/` first, which is where every
/// installed game keeps it, then the plain `unittextures/` folder, then beside
/// the model itself, which is where a staged extraction (`gameImport.ts`'s
/// `stageTextures`) puts everything it unpacked out of a packed archive.
///
/// Not finding it is not fatal. A model whose faces name a palette entry are
/// then drawn plain, and the import says how many.
pub fn find_palette_beside_model(model: &Path) -> Option<PathBuf> {
    let mut dir = model.parent();
    while let Some(here) = dir {
        if let Some(textures) = child_dir(here, TEXTURE_DIR) {
            for folder in [child_dir(&textures, TATEX_DIR), Some(textures.clone())]
                .into_iter()
                .flatten()
            {
                if let Some(hit) = find_in(&folder, PALETTE_FILE) {
                    return Some(hit);
                }
            }
        }
        dir = here.parent();
    }
    find_in(model.parent()?, PALETTE_FILE)
}

/// The sheet records a batch conversion (`coilbox-unitsync-worker`'s
/// `--convert-3do`, issue #2573) left beside `model`, if any.
///
/// The same search as [`find_palette_beside_model`], because the batch writes
/// its sheets into the game folder the same way everything else here expects
/// a texture to live: `unittextures/<SHEET_DIR>/*.json`. A batch run against a
/// folder unrelated to `model` leaves nothing to find here, and the caller
/// packs a sheet of its own exactly as it did before this existed (issue
/// #2623).
///
/// Sorted by file name, which is deterministic rather than meaningful: which
/// one actually fits `model` is for the caller to decide, by checking which
/// record's tiles cover what the model asks for.
pub fn find_sheet_records_beside_model(model: &Path) -> Vec<PathBuf> {
    let mut dir = model.parent();
    while let Some(here) = dir {
        if let Some(textures) = child_dir(here, TEXTURE_DIR) {
            if let Some(sheets) = child_dir(&textures, coilbox_3do_convert::SHEET_DIR) {
                let mut records: Vec<PathBuf> = std::fs::read_dir(&sheets)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path())
                    .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
                    .collect();
                if !records.is_empty() {
                    records.sort();
                    return records;
                }
            }
        }
        dir = here.parent();
    }
    Vec::new()
}

/// One of a `.3do`'s tiles, found on disk.
pub struct Tile {
    pub path: PathBuf,
    /// A region the engine paints in the player's colour rather than a texture.
    ///
    /// The file behind one is a flat magenta placeholder nobody has ever seen in
    /// a game, so it is not what the tile should be drawn as. An `.s3o` keeps
    /// team colour in the alpha of the texture it is painted with, which is
    /// where this ends up instead.
    pub team_colour: bool,
}

/// A subdirectory by name, matched case-insensitively because a game folder's
/// own case is the author's and Linux does not forgive it.
fn child_dir(dir: &Path, name: &str) -> Option<PathBuf> {
    let exact = dir.join(name);
    if exact.is_dir() {
        return Some(exact);
    }
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        if entry.file_name().to_str()?.eq_ignore_ascii_case(name) && entry.path().is_dir() {
            return Some(entry.path());
        }
    }
    None
}

/// A file in `dir` called `name`, or the same stem under another extension.
fn find_in(dir: &Path, name: &str) -> Option<PathBuf> {
    let entries: Vec<(String, PathBuf)> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| Some((e.file_name().to_str()?.to_lowercase(), e.path())))
        .collect();
    let lower = name.to_lowercase();
    if let Some((_, path)) = entries.iter().find(|(have, _)| *have == lower) {
        return Some(path.clone());
    }
    let stem = lower.rsplit_once('.').map(|(s, _)| s).unwrap_or(&lower);
    for ext in TEXTURE_EXTS {
        let want = format!("{stem}.{ext}");
        if let Some((_, path)) = entries.iter().find(|(have, _)| *have == want) {
            return Some(path.clone());
        }
    }
    None
}

/// `Path::extension`, lower cased and sanitised the way a stem already is
/// elsewhere in this crate.
///
/// `Path::extension` cannot hold a slash, since that would split it into
/// another path component, but on macOS and Linux it can hold a colon. The
/// store keys a file `<sha256>.<ext>`, so a colon written there would fail
/// outright on Windows and is now unservable everywhere else too: the
/// `coilbox://` asset protocol rejects a path segment containing one
/// (issue #2425). A non-alphanumeric extension falls back to `bin` rather
/// than being written into that key unchanged.
fn extension(path: &Path) -> String {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if !ext.is_empty() && ext.chars().all(|c| c.is_ascii_alphanumeric()) {
        ext
    } else {
        "bin".to_string()
    }
}

/// Re-encode a texture the webview cannot decode, or `None` to store the bytes
/// as they arrived.
///
/// Which formats those are is `coilbox_texture::needs_webview_transcode`, so the
/// unit-model viewer's own cache answers the question the same way rather than
/// keeping a second list that can drift. `.tif` is on it because Basically OTA
/// paints four of its core units with one, and only macOS's webview reads one
/// (issue #1915).
///
/// Alpha survives, because everything in this store belongs to an `.s3o` and an
/// `.s3o`'s first texture keeps the team-colour mask there. It is not
/// transparency and is never drawn as any: three's own `opaque_fragment` sets it
/// back to 1 on the way out.
fn to_webview_format(ext: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    if !coilbox_texture::needs_webview_transcode(ext) {
        return None;
    }
    coilbox_texture::encode_png(&coilbox_texture::decode(ext, bytes)?)
}

/// The longest side a texture is written at for the two Blender exports.
///
/// Measured rather than guessed: the store on this machine holds two 8192
/// square DDS files, 64 MiB each, because a game's units share one texture and
/// importing any of them stores it. That is 256 MiB as RGBA, and it does not
/// stop there. The `.glb`'s image crosses the IPC bridge as base64, goes through
/// a canvas in `GLTFExporter`, and comes back as a `.glb` the frontend hands
/// over one byte per array element. At 8192 that is gigabytes of webview heap
/// for a file nothing but Blender opens. At 2048 the whole chain is a few
/// megabytes, and the unit's real texture is still placed in `unittextures/` by
/// the `.s3o` export at full size.
const BLENDER_MAX: u32 = 2048;

/// Which of an `.s3o`'s two textures this is, which is what decides whether its
/// alpha channel survives the trip to Blender.
#[derive(serde::Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum TextureRole {
    /// The picture the unit is painted with. Its alpha is not transparency: the
    /// engine reads it as the team-colour mask, `mix(texColor1.rgb, teamCol.rgb,
    /// texColor1.a)` in `ModelFragProgGL4.glsl`. So it is dropped, and for a
    /// stronger reason than tidiness. `GLTFExporter` puts the image through a
    /// canvas, which is premultiplied, and on this machine's own Adder texture
    /// that halved the mean colour of what came out the other side.
    Colour,
    /// The second texture, which carries no colour at all: the engine reads red
    /// as self-illumination, green as reflectivity and alpha as the unit's
    /// visibility (`ModelFragProg.glsl` lines 95 to 104). Nothing in it a reader
    /// could mistake for a picture, so it is kept exactly as it decodes.
    Mask,
}

/// A stored texture, decoded and re-encoded for a Blender export.
pub struct BlenderPng {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// Whether it was scaled down to fit [`BLENDER_MAX`], which the export says
    /// out loud rather than quietly handing over a smaller image than the game
    /// has.
    pub scaled: bool,
}

/// Read a texture out of the store as a PNG Blender can open.
///
/// A `.dds` is decoded here because nothing downstream will: Blender's glTF
/// importer refuses one, and so does every `.mtl` reader.
///
/// The reason comes back as words rather than an empty result. Which texture it
/// was is the caller's to add: the store names files by content hash, so the
/// path in here means nothing to anybody.
pub fn blender_png(source: &Path, role: TextureRole) -> Result<BlenderPng, String> {
    stored_png(source, role == TextureRole::Mask)
}

/// The texture a unit is painted with, for the `.glb` export, with its
/// team-colour mask still in the alpha.
///
/// The frontend needs that alpha. `exportGlb.ts` mixes the team colour in by
/// it and makes every pixel opaque before `GLTFExporter`'s canvas sees the
/// image, so the canvas has no alpha left to premultiply by. Handed
/// [`blender_png`]'s colour texture, which has no alpha, it reads every pixel
/// as full team colour and bakes a unit in nothing but the player's colour.
pub fn glb_png(source: &Path) -> Result<BlenderPng, String> {
    stored_png(source, true)
}

/// Decode a stored texture, scale it to fit [`BLENDER_MAX`], and encode it as
/// a PNG, with or without its alpha.
fn stored_png(source: &Path, keep_alpha: bool) -> Result<BlenderPng, String> {
    let bytes = std::fs::read(source)
        .map_err(|e| format!("could not read it from coilbox's texture store: {e}"))?;
    let ext = extension(source);
    let img = coilbox_texture::decode(&ext, &bytes).ok_or_else(|| {
        format!("coilbox cannot decode this .{ext}. A .dds has to be uncompressed or DXT1/3/5: BC4 upwards and anything behind a DX10 header are not read.")
    })?;

    let scaled = img.width().max(img.height()) > BLENDER_MAX;
    let img = if scaled {
        image::DynamicImage::ImageRgba8(img).thumbnail(BLENDER_MAX, BLENDER_MAX)
    } else {
        image::DynamicImage::ImageRgba8(img)
    };
    let (width, height) = (img.width(), img.height());
    let bytes = if keep_alpha {
        coilbox_texture::encode_png(&img.to_rgba8())
    } else {
        coilbox_texture::encode_rgb_png(&img.to_rgb8())
    }
    .ok_or_else(|| "could not re-encode it as a PNG".to_string())?;
    Ok(BlenderPng {
        bytes,
        width,
        height,
        scaled,
    })
}

/// A parts atlas as the engine needs it in a game's `unittextures/`.
///
/// The engine draws an s3o's first texture mixed with the player's colour by
/// its alpha, `mix(diffuse.rgb, teamColor.rgb, diffuse.a)` in
/// `ModelFragProg.glsl`, and loads a PNG with no alpha channel as fully opaque.
/// An atlas with no alpha written as it stands draws a unit entirely in team
/// colour (#4164), so it is written with an alpha of 0, which is the parts' own
/// colours and no team colour anywhere. One that has an alpha carries a mask
/// somebody drew, and is written exactly as it is. The bundled atlas is one of
/// those: `scripts/legopack/teamColour.mjs` masks its team colour column
/// (#4364).
pub fn engine_atlas(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let img = image::load_from_memory(bytes)
        .map_err(|e| format!("could not read the atlas as an image: {e}"))?;
    if img.color().has_alpha() {
        return Ok(bytes.to_vec());
    }
    let mut rgba = img.to_rgba8();
    for pixel in rgba.pixels_mut() {
        pixel[3] = 0;
    }
    coilbox_texture::encode_png(&rgba)
        .ok_or_else(|| "could not encode the atlas as a PNG".to_string())
}

/// Delete every texture in the store that `keep` does not name and that was not
/// put there since coilbox started ([`hold`]).
///
/// The store is content addressed, so editing a texture and refreshing leaves
/// the version before it behind. Without this an 8 MiB DDS refreshed through a
/// session's worth of edits is hundreds of megabytes of dead files.
///
/// `keep` comes from the frontend, which owns the document schema and is the
/// only thing that knows which keys are named. This crate stays out of the
/// JSON, exactly as it does for everything else.
pub fn prune(dir: &Path, keep: &[String]) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    let mut removed = 0;
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        let path = entry.path();
        if keep.contains(&name) || !path.is_file() {
            continue;
        }
        // Locked across the delete, so nothing can be put back in between.
        let held = held();
        if held.as_ref().is_some_and(|held| held.contains(&path)) {
            continue;
        }
        if std::fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_bytes(width: u32, height: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(width, height, image::Rgb([1, 2, 3]));
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut out, image::ImageFormat::Png)
            .expect("encode");
        out.into_inner()
    }

    #[test]
    fn an_atlas_with_no_alpha_is_written_with_an_alpha_of_0_and_its_colours_kept() {
        let written = engine_atlas(&png_bytes(2, 1)).expect("atlas");

        let img = image::load_from_memory(&written).expect("decode");
        assert!(img.color().has_alpha());
        assert!(img.to_rgba8().pixels().all(|pixel| pixel.0 == [1, 2, 3, 0]));
    }

    /// A mask somebody drew: the second pixel is all team colour.
    #[test]
    fn an_atlas_with_its_own_alpha_is_written_exactly_as_it_is() {
        let mut img = image::RgbaImage::from_pixel(2, 1, image::Rgba([9, 9, 9, 0]));
        img.put_pixel(1, 0, image::Rgba([8, 8, 8, 255]));
        let bytes = coilbox_texture::encode_png(&img).expect("encode");

        assert_eq!(engine_atlas(&bytes).expect("atlas"), bytes);
    }

    /// The bundled atlas, which the builder draws with and an export writes
    /// from, carries the team colour mask of its first column (#4364). The
    /// export writes it as it is, so a unit built from team colour parts shows
    /// the player's colour in a game, and the tan and grey columns show none.
    #[test]
    fn the_bundled_atlas_exports_with_team_colour_in_its_first_column_only() {
        let path =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri/legoparts/atlas.png");
        let bytes = std::fs::read(&path).expect("bundled atlas");
        let written = engine_atlas(&bytes).expect("atlas");
        assert_eq!(written, bytes);

        let img = image::load_from_memory(&written).expect("decode");
        assert!(img.color().has_alpha());
        let img = img.to_rgba8();
        let first_column = img.width() / 3;
        let (mut masked, mut stray) = (0, 0);
        for (x, _, pixel) in img.enumerate_pixels() {
            if pixel[3] == 0 {
                continue;
            }
            if x <= first_column {
                masked += 1;
            } else {
                stray += 1;
            }
        }
        assert!(masked > 0);
        assert_eq!(stray, 0);
    }

    /// The engine appends `00` to a `.3do` texture name, so a face naming
    /// `arm2` is drawn with `arm200`.
    #[test]
    fn finds_a_tile_under_the_name_the_engine_looks_for() {
        let dir = tempfile::tempdir().expect("temp");
        let tatex = dir.path().join("unittextures/tatex");
        std::fs::create_dir_all(&tatex).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");
        std::fs::write(tatex.join("arm200.png"), png_bytes(4, 4)).expect("write");

        let model = dir.path().join("objects3d/peewee.3do");
        let found = find_tile_beside_model(&model, "arm2").expect("found");

        assert!(found.path.ends_with("arm200.png"));
        assert!(!found.team_colour);
    }

    /// A name the game lists in `teamtex.txt` skips the suffix, and that is
    /// exactly what makes it a region the engine paints in the player's colour.
    #[test]
    fn reads_a_tile_stored_without_the_suffix_as_a_team_colour_region() {
        let dir = tempfile::tempdir().expect("temp");
        let tatex = dir.path().join("unittextures/tatex");
        std::fs::create_dir_all(&tatex).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");
        std::fs::write(tatex.join("arm2.png"), png_bytes(4, 4)).expect("write");

        let model = dir.path().join("objects3d/peewee.3do");
        let found = find_tile_beside_model(&model, "arm2").expect("found");

        assert!(found.team_colour);
    }

    #[test]
    fn finds_the_palette_in_tatex_beside_the_model() {
        let dir = tempfile::tempdir().expect("temp");
        let tatex = dir.path().join("unittextures/tatex");
        std::fs::create_dir_all(&tatex).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");
        std::fs::write(tatex.join("palette.pal"), [0u8; 1024]).expect("write");

        let model = dir.path().join("objects3d/armcom.3do");
        let found = find_palette_beside_model(&model).expect("found");

        assert!(found.ends_with("palette.pal"));
    }

    /// A staged extraction (`gameImport.ts`) unpacks a named texture flat
    /// under `unittextures/`, not under `tatex/`, so the fallback folder has
    /// to be checked too.
    #[test]
    fn finds_the_palette_in_a_flat_unittextures_folder() {
        let dir = tempfile::tempdir().expect("temp");
        let textures = dir.path().join("unittextures");
        std::fs::create_dir_all(&textures).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");
        std::fs::write(textures.join("palette.pal"), [0u8; 1024]).expect("write");

        let model = dir.path().join("objects3d/armcom.3do");
        assert!(find_palette_beside_model(&model).is_some());
    }

    #[test]
    fn has_no_palette_to_find_when_nothing_is_there() {
        let dir = tempfile::tempdir().expect("temp");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");

        let model = dir.path().join("objects3d/armcom.3do");
        assert!(find_palette_beside_model(&model).is_none());
    }

    /// The same walk as the palette, into the folder a batch conversion writes
    /// its sheets under, and one record found means a game converted with
    /// #2573 has something for a later single import to reuse.
    #[test]
    fn finds_a_sheet_record_a_batch_conversion_left_beside_the_model() {
        let dir = tempfile::tempdir().expect("temp");
        let sheets = dir.path().join("unittextures/3do");
        std::fs::create_dir_all(&sheets).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d/arm")).expect("dirs");
        std::fs::write(sheets.join("objects3d-arm.json"), b"{}").expect("write");

        let model = dir.path().join("objects3d/arm/armcom.3do");
        let found = find_sheet_records_beside_model(&model);

        assert_eq!(found, vec![sheets.join("objects3d-arm.json")]);
    }

    /// A batch groups models by folder, so a game with more than one faction
    /// leaves more than one record. Every one comes back, sorted, and it is
    /// for the caller to work out which actually covers a given model.
    #[test]
    fn finds_every_sheet_record_when_a_batch_wrote_several() {
        let dir = tempfile::tempdir().expect("temp");
        let sheets = dir.path().join("unittextures/3do");
        std::fs::create_dir_all(&sheets).expect("dirs");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");
        std::fs::write(sheets.join("objects3d.json"), b"{}").expect("write");
        std::fs::write(sheets.join("objects3d-arm.json"), b"{}").expect("write");
        // Not a record: the sheet's own picture sits beside its JSON.
        std::fs::write(sheets.join("objects3d.png"), b"not json").expect("write");

        let model = dir.path().join("objects3d/armcom.3do");
        let found = find_sheet_records_beside_model(&model);

        assert_eq!(
            found,
            vec![
                sheets.join("objects3d-arm.json"),
                sheets.join("objects3d.json"),
            ]
        );
    }

    #[test]
    fn finds_no_sheet_record_when_no_batch_ever_ran_here() {
        let dir = tempfile::tempdir().expect("temp");
        std::fs::create_dir_all(dir.path().join("objects3d")).expect("dirs");

        let model = dir.path().join("objects3d/armcom.3do");
        assert!(find_sheet_records_beside_model(&model).is_empty());
    }

    #[test]
    fn the_same_bytes_land_on_one_copy_and_different_bytes_do_not() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store_dir = dir.path().join("textures");
        let one = dir.path().join("Beacon_1.png");
        let two = dir.path().join("copy.png");
        std::fs::write(&one, png_bytes(4, 4)).expect("write");
        std::fs::write(&two, png_bytes(4, 4)).expect("write");
        let other = dir.path().join("other.png");
        std::fs::write(&other, png_bytes(8, 8)).expect("write");

        let a = store(&store_dir, &one).expect("store");
        let b = store(&store_dir, &two).expect("store");
        let c = store(&store_dir, &other).expect("store");

        assert_eq!(a.key, b.key);
        assert_ne!(a.key, c.key);
        // The name follows the file it came from, not the key it landed on.
        assert_eq!(a.name, "Beacon_1.png");
        assert_eq!(b.name, "copy.png");
        assert_eq!(std::fs::read_dir(&store_dir).expect("read").count(), 2);
    }

    #[test]
    fn a_bmp_is_stored_as_a_png_because_a_webview_cannot_draw_one() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("skin.bmp");
        let img = image::RgbImage::from_pixel(2, 2, image::Rgb([9, 9, 9]));
        let mut bmp = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut bmp, image::ImageFormat::Bmp)
            .expect("encode");
        std::fs::write(&source, bmp.into_inner()).expect("write");

        let stored = store(&dir.path().join("textures"), &source).expect("store");

        assert!(stored.key.ends_with(".png"), "got: {}", stored.key);
        assert_eq!(stored.name, "skin.bmp");
    }

    /// The team-colour mask lives in this texture's alpha, so a transcode that
    /// dropped it would paint the whole unit in the player's colour.
    #[test]
    fn a_tga_keeps_its_alpha_because_that_is_the_team_colour_mask() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("skin.tga");
        let mut img = image::RgbaImage::from_pixel(2, 1, image::Rgba([9, 9, 9, 0]));
        img.put_pixel(1, 0, image::Rgba([8, 8, 8, 255]));
        let mut tga = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut tga, image::ImageFormat::Tga)
            .expect("encode");
        std::fs::write(&source, tga.into_inner()).expect("write");

        let store_dir = dir.path().join("textures");
        let stored = store(&store_dir, &source).expect("store");

        let back =
            image::load_from_memory(&std::fs::read(store_dir.join(&stored.key)).expect("read"))
                .expect("decode")
                .to_rgba8();
        assert_eq!(back.get_pixel(0, 0).0[3], 0);
        assert_eq!(back.get_pixel(1, 0).0[3], 255);
    }

    /// A `.tif` is stored as a PNG for the same reason a `.tga` is, and with the
    /// same alpha. It is the one that made this a per-platform difference:
    /// Basically OTA paints four of its core units with a `.tif`, and only macOS's
    /// webview reads one (issue #1915).
    #[test]
    fn a_tif_is_stored_as_a_png_keeping_its_alpha() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("bcore_def_2.tif");
        let mut img = image::RgbaImage::from_pixel(2, 1, image::Rgba([9, 9, 9, 255]));
        img.put_pixel(1, 0, image::Rgba([8, 8, 8, 0]));
        let mut tiff = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut tiff, image::ImageFormat::Tiff)
            .expect("encode");
        std::fs::write(&source, tiff.into_inner()).expect("write");

        let store_dir = dir.path().join("textures");
        let stored = store(&store_dir, &source).expect("store");

        assert!(stored.key.ends_with(".png"), "got: {}", stored.key);
        assert_eq!(stored.name, "bcore_def_2.tif");
        let back =
            image::load_from_memory(&std::fs::read(store_dir.join(&stored.key)).expect("read"))
                .expect("decode")
                .to_rgba8();
        assert_eq!(back.get_pixel(0, 0).0[3], 255);
        assert_eq!(back.get_pixel(1, 0).0[3], 0);
    }

    #[test]
    fn a_dds_is_stored_untouched_however_little_sense_its_bytes_make() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("atlas.dds");
        std::fs::write(&source, b"DDS not really").expect("write");

        let stored = store(&dir.path().join("textures"), &source).expect("store");

        assert!(stored.key.ends_with(".dds"), "got: {}", stored.key);
        assert_eq!(stored.bytes, 14);
    }

    /// The expected value is `printf 'DDS not really' | shasum -a 256`, a tool
    /// with no idea this crate exists.
    ///
    /// Every other test here compares one key against another, so all of them
    /// pass just as happily if the key is spelled a new way, as long as it is
    /// spelled that way consistently. A store already on a user's disk is named
    /// in the old spelling and would be re-imported file by file, so the
    /// spelling is pinned to something outside the crate rather than to itself.
    /// The digest has bytes below 0x10 in it, which is what makes this catch a
    /// hex that stopped zero padding.
    #[test]
    fn the_store_key_is_the_sha256_an_outside_tool_gives() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("atlas.dds");
        std::fs::write(&source, b"DDS not really").expect("write");

        let stored = store(&dir.path().join("textures"), &source).expect("store");

        assert_eq!(
            stored.key,
            "0896cd97a069e9db8f09e053415171fd6faa06e08927c8e4e9ac87e44f88527b.dds"
        );
    }

    #[test]
    fn a_missing_file_says_so_rather_than_storing_nothing() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert!(store(&dir.path().join("textures"), &dir.path().join("gone.dds")).is_err());
    }

    #[test]
    fn a_texture_is_found_in_unittextures_above_the_model() {
        let root = tempfile::tempdir().expect("tempdir");
        let models = root.path().join("objects3d").join("Mech").join("Atlas");
        let textures = root.path().join("unittextures");
        std::fs::create_dir_all(&models).expect("mkdir");
        std::fs::create_dir_all(&textures).expect("mkdir");
        std::fs::write(textures.join("Beacon_1.dds"), b"x").expect("write");
        let model = models.join("unit.s3o");

        // Named exactly, and named in the other case, both resolve.
        assert_eq!(
            find_beside_model(&model, "Beacon_1.dds"),
            Some(textures.join("Beacon_1.dds"))
        );
        assert_eq!(
            find_beside_model(&model, "beacon_1.DDS"),
            Some(textures.join("Beacon_1.dds"))
        );
        // Named with the extension a reskin left behind.
        assert_eq!(
            find_beside_model(&model, "Beacon_1.tga"),
            Some(textures.join("Beacon_1.dds"))
        );
        assert_eq!(find_beside_model(&model, "Nothing.dds"), None);
        assert_eq!(find_beside_model(&model, ""), None);
    }

    #[test]
    fn a_texture_beside_the_model_is_found_when_there_is_no_unittextures() {
        let root = tempfile::tempdir().expect("tempdir");
        std::fs::write(root.path().join("skin.png"), b"x").expect("write");

        assert_eq!(
            find_beside_model(&root.path().join("unit.s3o"), "skin.png"),
            Some(root.path().join("skin.png"))
        );
    }

    /// A one-pixel uncompressed A8R8G8B8 `.dds`: the 128-byte legacy header,
    /// then the pixel, BGRA in memory order.
    fn one_pixel_dds(b: u8, g: u8, r: u8, a: u8) -> Vec<u8> {
        let mut out = b"DDS ".to_vec();
        let mut put = |v: u32| out.extend_from_slice(&v.to_le_bytes());
        put(124); // header size
        put(0x1007); // caps | height | width | pixelformat
        put(1); // height
        put(1); // width
        put(4); // pitch
        put(0); // depth
        put(1); // mip count
        for _ in 0..11 {
            put(0); // reserved
        }
        put(32); // pixel format size
        put(0x41); // rgb | alpha pixels
        put(0); // no fourcc: the masks below describe the pixels
        put(32); // bits a pixel
        put(0x00ff0000); // r
        put(0x0000ff00); // g
        put(0x000000ff); // b
        put(0xff000000); // a
        put(0x1000); // caps: texture
        for _ in 0..4 {
            put(0); // caps2..4, reserved2
        }
        out.extend_from_slice(&[b, g, r, a]);
        out
    }

    #[test]
    fn a_dds_comes_back_as_a_png_because_blender_reads_no_dds() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("Beacon_2.dds");
        std::fs::write(&source, one_pixel_dds(0x30, 0x20, 0x10, 0xff)).expect("write");

        let png = blender_png(&source, TextureRole::Mask).expect("should decode");

        assert_eq!(&png.bytes[1..4], b"PNG");
        assert_eq!((png.width, png.height), (1, 1));
        assert!(!png.scaled);
        let back = image::load_from_memory(&png.bytes)
            .expect("decode")
            .to_rgba8();
        assert_eq!(back.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 0xff]);
    }

    /// The alpha of the texture a unit is painted with is the team-colour mask
    /// rather than transparency, so it does not go to Blender at all: a reader
    /// that finds one samples it, and `GLTFExporter`'s canvas premultiplies by
    /// it on the way into the `.glb`.
    #[test]
    fn the_colour_texture_arrives_with_no_alpha_channel() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("Beacon_1.dds");
        // A pixel the engine would paint almost entirely in the team's colour,
        // which is what a canvas would read as almost entirely transparent.
        std::fs::write(&source, one_pixel_dds(0x30, 0x20, 0x10, 0x08)).expect("write");

        let png = blender_png(&source, TextureRole::Colour).expect("should decode");

        assert_eq!(png.bytes[25], 2, "should be truecolour with no alpha");
        let back = image::load_from_memory(&png.bytes)
            .expect("decode")
            .to_rgba8();
        // The colour is the file's own, not the file's own multiplied by an
        // alpha that never meant transparency.
        assert_eq!(back.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 0xff]);
    }

    /// The `.glb` bakes the team colour in itself, by the mask in the alpha, so
    /// its copy of the colour texture keeps that alpha. Without it every pixel
    /// reads as full team colour.
    #[test]
    fn the_glb_colour_texture_keeps_its_team_colour_mask() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("Beacon_1.dds");
        std::fs::write(&source, one_pixel_dds(0x30, 0x20, 0x10, 0x08)).expect("write");

        let png = glb_png(&source).expect("should decode");

        assert_eq!(png.bytes[25], 6, "should be truecolour with alpha");
        let back = image::load_from_memory(&png.bytes)
            .expect("decode")
            .to_rgba8();
        assert_eq!(back.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 0x08]);
    }

    /// The mask keeps every channel, alpha included: the engine reads that one
    /// as the unit's visibility cutout.
    #[test]
    fn the_mask_keeps_its_alpha() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("Beacon_2.dds");
        std::fs::write(&source, one_pixel_dds(0x00, 0x00, 0xff, 0x40)).expect("write");

        let png = blender_png(&source, TextureRole::Mask).expect("should decode");

        assert_eq!(png.bytes[25], 6, "should be truecolour with alpha");
        let back = image::load_from_memory(&png.bytes)
            .expect("decode")
            .to_rgba8();
        assert_eq!(back.get_pixel(0, 0).0, [0xff, 0x00, 0x00, 0x40]);
    }

    #[test]
    fn a_texture_over_the_cap_is_scaled_and_says_so() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("atlas.png");
        std::fs::write(&source, png_bytes(BLENDER_MAX * 2, BLENDER_MAX)).expect("write");

        let png = blender_png(&source, TextureRole::Colour).expect("should read");

        assert_eq!((png.width, png.height), (BLENDER_MAX, BLENDER_MAX / 2));
        assert!(png.scaled);
    }

    #[test]
    fn a_texture_inside_the_cap_is_left_at_its_own_size() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("skin.png");
        std::fs::write(&source, png_bytes(64, 32)).expect("write");

        let png = blender_png(&source, TextureRole::Colour).expect("should read");

        assert_eq!((png.width, png.height), (64, 32));
        assert!(!png.scaled);
    }

    #[test]
    fn a_dds_the_decoder_cannot_read_gives_a_reason_rather_than_nothing() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("atlas.dds");
        std::fs::write(&source, b"DDS not really").expect("write");

        let reason = blender_png(&source, TextureRole::Colour)
            .err()
            .expect("should refuse");

        assert!(reason.contains(".dds"), "got: {reason}");
    }

    #[test]
    fn a_texture_missing_from_the_store_says_so() {
        let dir = tempfile::tempdir().expect("tempdir");

        let reason = blender_png(&dir.path().join("gone.dds"), TextureRole::Colour)
            .err()
            .expect("should refuse");

        assert!(reason.contains("store"), "got: {reason}");
    }

    #[test]
    fn pruning_keeps_only_what_is_still_named() {
        let dir = tempfile::tempdir().expect("tempdir");
        for name in ["a.dds", "b.dds", "c.png"] {
            std::fs::write(dir.path().join(name), b"x").expect("write");
        }

        let removed = prune(dir.path(), &["b.dds".to_string()]);

        assert_eq!(removed, 2);
        assert!(dir.path().join("b.dds").is_file());
        assert!(!dir.path().join("a.dds").exists());
        // A store that was never written is nothing to prune, not an error.
        assert_eq!(prune(&dir.path().join("gone"), &[]), 0);
    }

    /// An import that is still running, or a texture picked for a unit that is
    /// not saved yet: no list names it, and it is the only copy (#6749).
    #[test]
    fn prune_keeps_a_texture_put_in_the_store_since_coilbox_started() {
        let dir = tempfile::tempdir().expect("tempdir");
        let textures = dir.path().join("textures");
        let source = dir.path().join("skin.png");
        std::fs::write(&source, b"picked").expect("write");
        let picked = store(&textures, &source).expect("store");
        let shared_key = format!("{}.png", hex(&Sha256::digest(b"shared")));
        store_shared(&textures, &shared_key, b"shared").expect("shared");
        std::fs::write(textures.join("old.dds"), b"x").expect("write");

        assert_eq!(prune(&textures, &[]), 1);
        assert!(textures.join(&picked.key).is_file());
        assert!(textures.join(&shared_key).is_file());
    }

    /// The store already had the file, left by a unit deleted long ago.
    #[test]
    fn prune_keeps_an_old_texture_that_was_picked_again() {
        let dir = tempfile::tempdir().expect("tempdir");
        let textures = dir.path().join("textures");
        std::fs::create_dir_all(&textures).expect("dir");
        let key = format!("{}.png", hex(&Sha256::digest(b"picked")));
        std::fs::write(textures.join(&key), b"picked").expect("write");
        let source = dir.path().join("skin.png");
        std::fs::write(&source, b"picked").expect("write");
        store(&textures, &source).expect("store");

        assert_eq!(prune(&textures, &[]), 0);
    }

    #[test]
    fn extension_passes_a_normal_one_through_lower_cased() {
        assert_eq!(extension(Path::new("skin.PNG")), "png");
    }

    /// On macOS and Linux `Path::extension` can hold a colon: a source named
    /// `skin.d:ds` would otherwise be stored as `<sha256>.d:ds`, which fails
    /// outright on Windows and on NTFS selects an alternate data stream rather
    /// than naming a file. The `coilbox://` asset protocol also now rejects a
    /// path segment containing a colon (issue #2425), so a key spelled that way
    /// could not be served even where the write itself would succeed.
    #[test]
    fn extension_falls_back_to_bin_for_one_with_a_colon() {
        assert_eq!(extension(Path::new("skin.d:ds")), "bin");
    }

    #[test]
    fn extension_falls_back_to_bin_when_there_is_none() {
        assert_eq!(extension(Path::new("skin")), "bin");
    }

    /// The sanitised extension reaches the store key `store` writes, not just
    /// the helper in isolation.
    #[test]
    fn a_colon_in_the_source_extension_does_not_reach_the_store_key() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("skin.d:ds");
        std::fs::write(&source, b"not really a texture").expect("write");

        let stored = store(&dir.path().join("textures"), &source).expect("store");

        assert!(stored.key.ends_with(".bin"), "got: {}", stored.key);
        assert!(!stored.key.contains(':'), "got: {}", stored.key);
    }

    /// A texture shared in a module code lands under the key the sender's
    /// store gave it, which is the key an import of the same file gives here.
    #[test]
    fn a_shared_texture_lands_under_the_key_an_import_gives_it() {
        let dir = tempfile::tempdir().expect("tempdir");
        let source = dir.path().join("hull.png");
        std::fs::write(&source, b"pretend png bytes").expect("write");
        let imported = store(&dir.path().join("a"), &source).expect("store");

        let shared = dir.path().join("b");
        store_shared(&shared, &imported.key, b"pretend png bytes").expect("shared");

        assert_eq!(
            std::fs::read(shared.join(&imported.key)).expect("read"),
            b"pretend png bytes"
        );
    }

    /// A key that is not the bytes' own hash, or names a path or a kind the
    /// store never holds, is refused and nothing is written.
    #[test]
    fn a_shared_texture_under_any_other_key_is_refused() {
        let dir = tempfile::tempdir().expect("tempdir");
        let bytes = b"pretend png bytes";
        let hash = hex(&Sha256::digest(bytes));
        for key in [
            format!("{}.png", "0".repeat(64)),
            format!("{hash}.exe"),
            format!("../{hash}.png"),
            hash.clone(),
        ] {
            assert!(store_shared(dir.path(), &key, bytes).is_err(), "{key}");
        }
        assert_eq!(std::fs::read_dir(dir.path()).expect("dir").count(), 0);
    }
}
