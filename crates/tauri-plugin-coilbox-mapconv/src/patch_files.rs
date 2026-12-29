//! The copies of the pictures of patches that a project keeps in `.patches/` (issue #6655).
//! A copy is named by what is in it, so a picture that is added twice is there once. The
//! pictures of ground materials are kept in the same way (`materials.rs`).

use std::collections::BTreeSet;
use std::path::Path;

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::archive::archive_root;
use crate::patch_ground::{premultiply, shrunk};
use crate::resize::texts_in;
use crate::vent_mark::inside;
use crate::{heightmap, map_doc, patch_heights, project_files};

/// The folder in the project. A package leaves out names that start with a dot.
pub const FOLDER: &str = ".patches";

/// The kinds of picture that can be read.
const EXTENSIONS: [&str; 7] = ["png", "bmp", "tga", "jpg", "jpeg", "tif", "tiff"];

/// The longest side of the picture that the 3D view draws.
const PREVIEW_MAX: u32 = 2048;

/// The name of the copy with this `hash`, for the `n`th there.
fn file_name(hash: &str, n: u32, extension: &str) -> String {
    let count = if n == 1 {
        String::new()
    } else {
        format!("-{n}")
    };
    format!("coilbox-{hash}{count}.{extension}")
}

/// Whether [`file_name`] can answer `name`.
fn is_own_name(name: &str) -> bool {
    let read = || {
        let (stem, extension) = name.strip_prefix("coilbox-")?.rsplit_once('.')?;
        let (hash, n) = match stem.split_once('-') {
            Some((hash, n)) => (hash, n.parse().ok().filter(|&n| n > 1)?),
            None => (stem, 1),
        };
        let is_hash =
            hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
        (is_hash && EXTENSIONS.contains(&extension)).then(|| file_name(hash, n, extension))
    };
    read().as_deref() == Some(name)
}

/// The copy that was made.
#[derive(Debug, Serialize)]
pub struct Added {
    /// Its path in the project's folder, with forward slashes.
    pub picture: String,
    pub width: u32,
    pub height: u32,
}

/// Copies the picture at `source` into the project in `folder`, whose ground picture has
/// `ground` pixels.
///
/// # Errors
///
/// Refuses a picture with more pixels than the ground, because no more than that can show.
pub fn add(folder: &Path, source: &Path, ground: (u32, u32)) -> Result<Added, String> {
    let (extension, read) = readable(source, ground)?;
    let (width, height) = (read.width(), read.height());
    drop(read);
    let bytes =
        std::fs::read(source).map_err(|e| format!("could not read {}: {e}", source.display()))?;
    let picture = keep(folder, FOLDER, &bytes, &extension)?;
    Ok(Added {
        picture,
        width,
        height,
    })
}

/// The picture at `source` and the extension of its name, for a map whose ground picture has
/// `ground` pixels.
///
/// # Errors
///
/// As [`add`].
pub(crate) fn readable(
    source: &Path,
    ground: (u32, u32),
) -> Result<(String, image::DynamicImage), String> {
    let could_not = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", source.display());
    let extension = source
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .filter(|e| EXTENSIONS.contains(&e.as_str()))
        .ok_or_else(|| could_not(&"it is not a PNG, BMP, TGA, JPEG or TIFF picture"))?;
    let (width, height) = heightmap::dimensions(source).map_err(|e| could_not(&e))?;
    let pixels = |(width, height): (u32, u32)| u64::from(width) * u64::from(height);
    if pixels((width, height)) > pixels(ground) {
        return Err(format!(
            "The picture is {width} × {height}px. That is more pixels than the map's ground has, which is {} × {}px. Make the picture smaller first.",
            ground.0, ground.1
        ));
    }
    // One that is damaged further in would stop Compile.
    Ok((extension, crate::open_source(source)?))
}

/// Puts the picture that is `bytes` in the folder `copies` of the project, and answers its
/// path in the project with forward slashes.
pub(crate) fn keep(
    folder: &Path,
    copies: &str,
    bytes: &[u8],
    extension: &str,
) -> Result<String, String> {
    coilbox_portable::refuse_read_only(folder)?;
    let digest = Sha256::digest(bytes);
    let hash: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    let mut n = 1;
    // A copy that was changed since is a patch's own, and stays as it is.
    let name = loop {
        let name = file_name(&hash, n, extension);
        let path = folder.join(copies).join(&name);
        if path.symlink_metadata().is_err() {
            project_files::write(archive_root(folder), &path, bytes)?;
            break name;
        }
        if !project_files::is_link(&path) && std::fs::read(&path).is_ok_and(|have| have == bytes) {
            break name;
        }
        n += 1;
    };
    Ok(format!("{copies}/{name}"))
}

/// A picture for the 3D view.
#[derive(Debug, Serialize)]
pub struct Preview {
    /// The picture's own size.
    pub width: u32,
    pub height: u32,
    /// Its name in the thumbnail cache. It has the shape of the picture and is no larger
    /// than [`PREVIEW_MAX`].
    pub file: String,
}

/// Writes the picture at `picture` in the project's `folder` to the thumbnail cache at a
/// size to draw. `mc_image_info` would mix the colours of clear pixels into those beside
/// them.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
pub fn preview(folder: &Path, picture: &str, cache: &Path) -> Result<Preview, String> {
    let path = inside(folder, picture)?;
    let (width, height) = heightmap::dimensions(&path)
        .map_err(|e| format!("could not read {}: {e}", path.display()))?;
    let key = crate::cache_key(&path, &path.to_string_lossy(), PREVIEW_MAX)
        .ok_or_else(|| format!("could not read {}", path.display()))?;
    let file = format!("{key}-patch.png");
    let written = cache.join(&file);
    if written.is_file() {
        coilbox_thumb_cache::touch(&written);
    } else {
        let mut pixels = crate::open_source(&path)?.into_rgba8();
        let longest = width.max(height);
        if longest > PREVIEW_MAX {
            premultiply(&mut pixels);
            let side =
                |n: u32| (u64::from(n) * u64::from(PREVIEW_MAX) / u64::from(longest)).max(1) as u32;
            pixels = shrunk(&pixels, (side(width), side(height)));
            for pixel in pixels.pixels_mut() {
                let alpha = u16::from(pixel[3]).max(1);
                for part in &mut pixel.0[..3] {
                    *part = ((u16::from(*part) * 255 + alpha / 2) / alpha).min(255) as u8;
                }
            }
        }
        std::fs::create_dir_all(cache)
            .map_err(|e| format!("could not create {}: {e}", cache.display()))?;
        // Beside it first, so that nothing reads half a picture.
        let partial = cache.join(format!("{key}-patch.partial"));
        pixels
            .save_with_format(&partial, image::ImageFormat::Png)
            .map_err(|e| e.to_string())
            .and_then(|()| std::fs::rename(&partial, &written).map_err(|e| e.to_string()))
            .map_err(|e| format!("could not write {}: {e}", written.display()))?;
        crate::sweep_cache(cache, &[&file]);
    }
    Ok(Preview {
        width,
        height,
        file,
    })
}

/// A heightmap for the 3D view.
#[derive(Debug, Serialize)]
pub struct Heights {
    pub columns: u32,
    pub rows: u32,
    /// The name in the thumbnail cache of its words, the low byte of each first.
    pub file: String,
}

/// Writes the heightmap at `path` in the project's `folder` to the thumbnail cache, as
/// Compile reads it.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
pub fn heights(folder: &Path, path: &str, cache: &Path) -> Result<Heights, String> {
    let path = inside(folder, path)?;
    let words = patch_heights::read(&path)?;
    let key = crate::cache_key(&path, &path.to_string_lossy(), 0)
        .ok_or_else(|| format!("could not read {}", path.display()))?;
    let file = format!("{key}-patch.bin");
    let written = cache.join(&file);
    if written.is_file() {
        coilbox_thumb_cache::touch(&written);
    } else {
        let bytes: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
        std::fs::create_dir_all(cache)
            .map_err(|e| format!("could not create {}: {e}", cache.display()))?;
        coilbox_portable::write_replacing(&written, &bytes)
            .map_err(|e| format!("could not write {}: {e}", written.display()))?;
        crate::sweep_cache(cache, &[&file]);
    }
    Ok(Heights {
        columns: words.width(),
        rows: words.height(),
        file,
    })
}

/// Deletes those in the folder `copies` of the project that coilbox wrote and
/// `coilbox-map.json` does not name, and answers their names. This is for when a project is
/// opened, because undo needs them until then.
///
/// # Errors
///
/// Deletes nothing where the document cannot be read.
pub fn clean(folder: &Path, copies: &str) -> Result<Vec<String>, String> {
    let copies = folder.join(copies);
    if project_files::is_link(&copies) || !copies.is_dir() {
        return Ok(Vec::new());
    }
    coilbox_portable::refuse_read_only(folder)?;
    let text = map_doc::read(folder)?
        .ok_or_else(|| format!("{} is not in the project", map_doc::FILE_NAME))?;
    let doc = serde_json::from_str(&text)
        .map_err(|e| format!("could not read {}: {e}", map_doc::FILE_NAME))?;
    let mut texts = BTreeSet::new();
    texts_in(&doc, &mut texts);
    // Any text that ends with the name counts, so that a field added later does too.
    let named = |name: &str| texts.iter().any(|text| text.to_lowercase().ends_with(name));
    let could_not = |e: std::io::Error| format!("could not read {}: {e}", copies.display());
    let mut removed = Vec::new();
    for entry in std::fs::read_dir(&copies).map_err(could_not)? {
        let entry = entry.map_err(could_not)?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let is_file = entry.file_type().map_err(could_not)?.is_file();
        if is_file && is_own_name(&name) && !named(&name) {
            project_files::remove(archive_root(folder), &entry.path())?;
            removed.push(name);
        }
    }
    removed.sort();
    Ok(removed)
}

#[cfg(test)]
mod tests;
