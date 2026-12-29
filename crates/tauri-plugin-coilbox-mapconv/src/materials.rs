//! The pictures of ground materials (issue #7358): the nine that coilbox comes with, and the
//! copies that a project keeps in `.materials/`. A project has a copy of coilbox's own too, so
//! that a later coilbox with another Sand does not change its map.

use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::Path;
use std::thread;

use image::{imageops, ImageFormat, RgbImage};
use serde::{Deserialize, Serialize};

use crate::patch_files::{self, Added};

mod paint;

/// The folder in the project. A package leaves out names that start with a dot.
pub const FOLDER: &str = ".materials";

/// Raise this when a small picture would be another than before.
const VERSION: u32 = 3;

/// The side of a small picture. It is a piece at full size, because all of a picture that has
/// nothing in it that stands out is one colour from afar.
const SMALL: u32 = 128;

/// One of coilbox's own.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Grass,
    DryGrass,
    Soil,
    Sand,
    Rock,
    Snow,
    Seabed,
    Metal,
    MetalRibs,
}

impl Kind {
    pub const ALL: [Self; 9] = [
        Self::Grass,
        Self::DryGrass,
        Self::Soil,
        Self::Sand,
        Self::Rock,
        Self::Snow,
        Self::Seabed,
        Self::Metal,
        Self::MetalRibs,
    ];

    /// Its picture, the same on every computer.
    pub fn picture(self) -> RgbImage {
        let bytes = match self {
            Self::Grass => paint::grass(),
            Self::DryGrass => paint::dry_grass(),
            Self::Soil => paint::soil(),
            Self::Sand => paint::sand(),
            Self::Rock => paint::rock(),
            Self::Snow => paint::snow(),
            Self::Seabed => paint::seabed(),
            Self::Metal => paint::metal(),
            Self::MetalRibs => paint::metal_ribs(),
        };
        let side = match self {
            Self::Metal => paint::METAL_SIDE,
            _ => paint::SIDE,
        } as u32;
        RgbImage::from_raw(side, side, bytes).expect("there are bytes for each pixel")
    }

    /// The name of its small picture in the thumbnail cache.
    fn small_file(self) -> String {
        format!("material-v{VERSION}-{self:?}.png").to_lowercase()
    }

    #[expect(
        clippy::disallowed_methods,
        reason = "the cache is coilbox's own folder"
    )]
    fn write_small(self, cache: &Path) -> Result<(), String> {
        let written = cache.join(self.small_file());
        if written.is_file() {
            coilbox_thumb_cache::touch(&written);
            return Ok(());
        }
        std::fs::create_dir_all(cache)
            .map_err(|e| format!("could not create {}: {e}", cache.display()))?;
        let (left, top) = match self {
            // One whole cell with no rust, and of those one with plates of several tones.
            Self::Metal => (9 * SMALL, 0),
            // From the middle of a panel, so that Ribbed metal shows where panels meet.
            _ => (SMALL / 2, SMALL / 2),
        };
        let mut picture = self.picture();
        let piece = imageops::crop(&mut picture, left, top, SMALL, SMALL).to_image();
        coilbox_portable::write_replacing(&written, &png(&piece)?)
            .map_err(|e| format!("could not write {}: {e}", written.display()))
    }
}

fn png(picture: &RgbImage) -> Result<Vec<u8>, String> {
    let mut bytes = Cursor::new(Vec::new());
    picture
        .write_to(&mut bytes, ImageFormat::Png)
        .map_err(|e| format!("could not write the picture: {e}"))?;
    Ok(bytes.into_inner())
}

/// The picture of the grain that the Metal look has close up. It is no material.
pub fn grain() -> Result<Vec<u8>, String> {
    let side = paint::SIDE as u32;
    let picture = RgbImage::from_raw(side, side, paint::grain());
    png(&picture.expect("there are bytes for each pixel"))
}

/// Small pictures of coilbox's own in the thumbnail cache, by name.
pub fn small(cache: &Path) -> Result<BTreeMap<Kind, String>, String> {
    thread::scope(|scope| {
        let each = Kind::ALL.map(|kind| scope.spawn(move || kind.write_small(cache)));
        each.into_iter()
            .try_for_each(|one| one.join().map_err(|_| "could not draw a material")?)
    })?;
    let files = Kind::ALL.map(|kind| (kind, kind.small_file()));
    let keep: Vec<&str> = files.iter().map(|(_, file)| file.as_str()).collect();
    crate::sweep_cache(cache, &keep);
    Ok(files.into())
}

/// Copies the author's picture at `source` into the project in `folder`, whose ground picture
/// has `ground` pixels. A picture with clear parts is written without them, each pixel with
/// the colour it has, because the page would show those parts black.
///
/// # Errors
///
/// As [`patch_files::add`].
pub fn add(folder: &Path, source: &Path, ground: (u32, u32)) -> Result<Added, String> {
    let (extension, picture) = patch_files::readable(source, ground)?;
    let (width, height) = (picture.width(), picture.height());
    let is_clear =
        picture.color().has_alpha() && picture.to_rgba8().pixels().any(|pixel| pixel[3] < 255);
    let picture = if is_clear {
        patch_files::keep(folder, FOLDER, &png(&picture.into_rgb8())?, "png")?
    } else {
        let bytes = std::fs::read(source)
            .map_err(|e| format!("could not read {}: {e}", source.display()))?;
        patch_files::keep(folder, FOLDER, &bytes, &extension)?
    };
    Ok(Added {
        picture,
        width,
        height,
    })
}

/// Puts one of coilbox's own into the project in `folder`.
pub fn add_built_in(folder: &Path, kind: Kind) -> Result<Added, String> {
    let picture = kind.picture();
    Ok(Added {
        picture: patch_files::keep(folder, FOLDER, &png(&picture)?, "png")?,
        width: picture.width(),
        height: picture.height(),
    })
}

#[cfg(test)]
mod tests;
