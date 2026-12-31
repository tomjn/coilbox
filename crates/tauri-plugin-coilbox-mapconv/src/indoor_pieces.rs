//! The pieces of indoor maps that ship with coilbox, such as wall bays and doors (issue
//! #7495). `bun run indoor:pieces` makes their models and definitions, and
//! `bun run indoor:sheet` the pictures of the library that they are drawn with.
//!
//! All models name the same three pictures. They are written as `.dds`, because a game gets
//! the smaller copies of the second one only from there, which `indoor-library.md` in
//! `docs/developers/` explains.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use image::RgbaImage;
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};

use crate::room_ground::Style;
use crate::tile_defs::{Bundle, Taken, MODELS, PICTURES};
use crate::tile_look::hash;
use crate::{open_image, splat};

/// What the names of all these features start with, and of their models and pictures.
pub(crate) const PREFIX: &str = "cbi_";

/// The first line of a definition of theirs in a map.
pub(crate) const MARKER: &str =
    "-- Written by Coilbox for an indoor map. The next Compile writes it again.";

/// The custom parameter of those that the keeper looks after.
pub(crate) const KEPT: &str = "coilbox_piece";

pub(crate) const KEEPER: &str = "LuaGaia/Gadgets/coilbox_pieces.lua";
pub(crate) const KEEPER_LUA: &str =
    include_str!("../../../lua/piece-keeper/luagaia/gadgets/coilbox_pieces.lua");

/// Raise this when the same sheet would give other pictures than before.
const RULE: u32 = 1;

/// A picture of a sheet in the library's folder of packs, and what it is called in a map. That
/// name is the same in every style, so a map changes its style without other models.
struct Sheet {
    name: &'static str,
    source: String,
    /// The picture that holds its smaller copies.
    small: Option<String>,
    is_normal: bool,
}

/// The pictures of a style. `sheetFiles` in `styles.ts` has the same names.
fn sheets(style: Style) -> [Sheet; 3] {
    let (folder, id) = match style {
        Style::Military => ("indoor", "indoor-military"),
        Style::Flagship => ("indoor-flagship", "indoor-flagship"),
        Style::Research => ("indoor-research", "indoor-research"),
        Style::Dim => ("indoor-dim", "indoor-dim"),
    };
    [
        Sheet {
            name: "cbi_color.dds",
            source: format!("{folder}/{id}.png"),
            small: None,
            is_normal: false,
        },
        Sheet {
            name: "cbi_other.dds",
            source: format!("{folder}/{id}-tex2.png"),
            small: Some(format!("{folder}/{id}-tex2-mips.png")),
            is_normal: false,
        },
        // All of them have the same bumps.
        Sheet {
            name: "cbi_normal.dds",
            source: "indoor/indoor-normal.png".into(),
            small: None,
            is_normal: true,
        },
    ]
}

/// The folders that ship with coilbox.
#[derive(Debug, Clone)]
pub struct Shipped {
    /// `defs.json` and `objects3d/`.
    pub pieces: PathBuf,
    /// The packs of the unit builder, with the pictures of each style.
    pub packs: PathBuf,
    /// Where the pictures are kept once they are made.
    pub cache: Option<PathBuf>,
    /// The look of the pieces.
    pub style: Style,
}

/// Where the folder `name` of the resources is. The Windows installer moves it into
/// `.coilbox\\resources`. A debug build takes the one in the source, because the copy beside
/// the binary keeps files that were deleted there.
fn shipped_dir(resources: Option<&Path>, source: Option<&Path>, name: &str) -> PathBuf {
    let places = [
        source.map(|dir| dir.join(name)),
        resources.map(|dir| dir.join(".coilbox/resources").join(name)),
        resources.map(|dir| dir.join(name)),
    ];
    let mut places = places.into_iter().flatten();
    places
        .find(|dir| dir.is_dir())
        .unwrap_or_else(|| PathBuf::from(name))
}

/// The folder of the resources in the source.
fn source_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../src-tauri")
}

impl Shipped {
    pub fn find<R: Runtime>(app: &AppHandle<R>, style: Style) -> Self {
        let resources = coilbox_portable::resource_dir(app);
        let source = cfg!(debug_assertions).then(source_dir);
        Self::within(
            resources.as_deref(),
            source.as_deref(),
            crate::thumb_cache_dir(app),
            style,
        )
    }

    fn within(
        resources: Option<&Path>,
        source: Option<&Path>,
        cache: Option<PathBuf>,
        style: Style,
    ) -> Self {
        let dir = |name| shipped_dir(resources, source, name);
        Self {
            pieces: dir("indoorpieces"),
            packs: dir("legoparts/packs"),
            cache,
            style,
        }
    }

    fn definitions(&self) -> Result<BTreeMap<String, Map<String, Value>>, String> {
        let path = self.pieces.join("defs.json");
        let could_not = |e: String| format!("could not read {}: {e}", path.display());
        let bytes = std::fs::read(&path).map_err(|e| could_not(e.to_string()))?;
        serde_json::from_slice(&bytes).map_err(|e| could_not(e.to_string()))
    }

    /// The definitions that `wanted` takes, with their models and the pictures.
    pub(crate) fn bundle(&self, wanted: impl Fn(&str) -> bool) -> Result<Bundle, String> {
        let mut out = Bundle::default();
        let sheets = sheets(self.style);
        for (name, keys) in self.definitions()? {
            if !wanted(&name) {
                continue;
            }
            let mut files = Vec::new();
            // One that only blocks has no model.
            if let Some(object) = keys.get("object").and_then(Value::as_str) {
                let path = format!("{MODELS}/{object}");
                if !out.files.contains_key(&path) {
                    let from = self.pieces.join(&path);
                    let bytes = std::fs::read(&from)
                        .map_err(|e| format!("could not read {}: {e}", from.display()))?;
                    out.files.insert(path.clone(), bytes);
                }
                files.push(path);
                for sheet in &sheets {
                    let path = format!("{PICTURES}/{}", sheet.name);
                    if !out.files.contains_key(&path) {
                        out.files.insert(path.clone(), self.picture(sheet)?);
                    }
                    files.push(path);
                }
            }
            out.names.insert(name.clone(), name.clone());
            out.defs.insert(name, Taken { keys, files });
        }
        Ok(out)
    }

    /// The bytes of a picture as a map has it. It takes seconds to make, so it is kept.
    fn picture(&self, sheet: &Sheet) -> Result<Vec<u8>, String> {
        let read = |name: &str| {
            let path = self.packs.join(name);
            std::fs::read(&path).map_err(|e| format!("could not read {}: {e}", path.display()))
        };
        let mut from = hash(&read(&sheet.source)?);
        if let Some(small) = &sheet.small {
            from += &hash(&read(small)?);
        }
        let key = hash(format!("{RULE} {from}").as_bytes());
        let name = format!("{key}-{}", sheet.name);
        let kept = self.cache.as_ref().map(|dir| dir.join(&name));
        let bytes = coilbox_thumb_cache::cached(kept.clone(), || self.made(sheet))?;
        if let (Some(dir), Some(kept)) = (&self.cache, &kept) {
            coilbox_thumb_cache::touch(kept);
            crate::sweep_cache(dir, &[&name]);
        }
        Ok(bytes)
    }

    fn made(&self, sheet: &Sheet) -> Result<Vec<u8>, String> {
        let open = |name: &str| {
            let path = self.packs.join(name);
            let picture = open_image(&path);
            let picture = picture.map_err(|e| format!("could not read {}: {e}", path.display()));
            Ok::<_, String>(picture?.to_rgba8())
        };
        let picture = open(&sheet.source)?;
        if let Some(small) = &sheet.small {
            let small = open(small)?;
            let side = picture.width();
            if picture.height() != side || small.dimensions() != (side / 4 * 3, side / 2) {
                return Err(format!("{} has the wrong size", sheet.source));
            }
            return Ok(splat::dds_with(&picture, |above| {
                copy_of(&small, side, above.width() / 2)
            }));
        }
        Ok(if sheet.is_normal {
            splat::dds(&picture)
        } else {
            splat::dds_picture(&picture)
        })
    }
}

/// The copy of `size` pixels a side out of `small`, which has those of a picture of `side`: the
/// largest on the left, and the others below each other on its right.
fn copy_of(small: &RgbaImage, side: u32, size: u32) -> RgbaImage {
    let half = side / 2;
    let (x, y) = if size == half {
        (0, 0)
    } else {
        (half, half - 2 * size)
    };
    image::imageops::crop_imm(small, x, y, size, size).to_image()
}

#[cfg(test)]
pub(crate) mod tests;
