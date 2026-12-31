//! The shine of metal ground under the engine's sun (#6548). A shine map says where the
//! author's ground shines, and an import from Total Annihilation's metal world starts with
//! one. Materials, terrain tiles and patches on it shine or not by themselves (#7452). Compile
//! makes the engine's specular texture of that and of the ground's own picture.

use std::path::Path;

use image::imageops::FilterType;
use image::{GrayImage, Luma, Rgb, RgbImage, Rgba, RgbaImage};
use sha2::{Digest, Sha256};

use crate::archive::{archive_root, maps_dir};
use crate::bands::bands;
use crate::ground_picture::Ground;
use crate::material_ground::{GroundMaterials, Material};
use crate::patch_ground::{self, Lie};
use crate::patch_heights::alpha_at;
use crate::room_ground::{textures, Rooms};
use crate::sidecar::CompileOpts;
use crate::strokes::Squares;
use crate::tile_ground::{self, Placed};
use crate::tile_look::{hash, is_as_written};
use crate::{heightmap, mapinfo_write, project_files, splat, ta_tiles, Cancel};

/// The texture, in the map's `maps/`.
pub const SHINE_FILE: &str = "coilbox_shine.dds";

/// The hash of the texture that [`apply`] wrote, beside the map's folders. A map that was
/// decompiled has a texture of this name too, and no shine map to make it again from.
pub(crate) const RECORD_FILE: &str = "coilbox-shine.txt";

/// The longest side of a map that gets a texel for each 4 pixels of its ground, which shows
/// the seams of the plates. A longer one gets one for each 8, unless it has Metal.
const FINE: u32 = 8192;

/// How a kind of metal ground shines, by the colour of its picture.
#[derive(Debug)]
struct Gleam {
    /// The engine adds the texture to the ground where the sun is mirrored. This is how much of
    /// the ground's own colour that is, where it shines fully.
    strength: f32,
    /// Ground as dark as the first does not shine, such as seams and painted shadow, and ground
    /// as bright as the second shines fully.
    light: (f32, f32),
    /// The same for how much colour it has. Rust has the most, and keeps `rust` of its shine.
    colour: (f32, f32),
    rust: f32,
    /// How sharp the highlight is where it does not shine, and how much sharper where it shines
    /// fully by its `light`. The engine's exponent is 16 times this.
    sharp: (f32, f32),
}

/// The ground and the tiles of Total Annihilation's metal world. At this strength the art still
/// reads in the shine.
const TA: Gleam = Gleam {
    strength: 0.6,
    light: (0.1, 0.45),
    colour: (0.08, 0.3),
    rust: 0.5,
    sharp: (1.0, 0.0),
};

/// Metal and Ribbed metal, chosen in a game (#7452). Clean plates are bright and sharp, and the
/// darker a surface is the wider and weaker it shines, so that ribs, treads and gratings differ
/// from plates.
const PLATES: Gleam = Gleam {
    strength: 0.72,
    light: (0.12, 0.62),
    colour: (0.08, 0.3),
    rust: 0.25,
    sharp: (0.35, 0.55),
};

fn smooth(value: f32, (from, to): (f32, f32)) -> f32 {
    let part = ((value - from) / (to - from)).clamp(0.0, 1.0);
    part * part * (3.0 - 2.0 * part)
}

impl Gleam {
    /// What the engine adds to ground of this colour, of which `much` from 0 to 1 is of this
    /// kind, and how sharp it is.
    fn on(&self, ground: [f32; 3], much: f32) -> ([f32; 3], f32) {
        let [r, g, b] = ground;
        let light = smooth(0.3 * r + 0.59 * g + 0.11 * b, self.light);
        let colour = r.max(g).max(b) - r.min(g).min(b);
        let much = self.strength * much * light;
        let much = much * (1.0 - (1.0 - self.rust) * smooth(colour, self.colour));
        let sharp = self.sharp.0 + self.sharp.1 * light;
        (ground.map(|part| part * much), sharp)
    }
}

/// The texel for ground of this colour, by how much of it is each kind of metal.
fn texel(Rgb(ground): Rgb<u8>, kinds: [(&Gleam, f32); 2]) -> Rgba<u8> {
    let ground = ground.map(|part| f32::from(part) / 255.0);
    let (mut all, mut whole, mut sharp) = ([0.0; 3], 0.0, 0.0);
    for (kind, much) in kinds.into_iter().filter(|(_, much)| *much > 0.0) {
        let (light, own) = kind.on(ground, much);
        for (all, part) in all.iter_mut().zip(light) {
            *all += part;
        }
        whole += much;
        sharp += own * much;
    }
    let sharp = if whole > 0.0 { sharp / whole } else { 1.0 };
    let [r, g, b] = all.map(|part| (part * 255.0).round() as u8);
    Rgba([r, g, b, (sharp * 255.0).round() as u8])
}

/// The least that anything in a room shines, in white, from 0 to 1.
const DULL: f32 = 16.0 / 255.0;

/// The texel for a room whose ground has this colour. Metal shines in its own colour and all else
/// weakly in white.
fn room_texel(Rgb(ground): Rgb<u8>, metal: f32, shines: bool, sharp: u8) -> Rgba<u8> {
    if !shines {
        return Rgba([0, 0, 0, sharp]);
    }
    let [r, g, b] = ground.map(|part| {
        let part = f32::from(part) / 255.0 * 0.9;
        ((DULL + (part - DULL) * metal).clamp(0.0, 1.0) * 255.0).round() as u8
    });
    Rgba([r, g, b, sharp])
}

/// A room with `left` of its own shine and what lies on it.
fn mixed(own: Rgba<u8>, laid: Rgba<u8>, left: f32) -> Rgba<u8> {
    let part = |n: usize| f32::from(own[n]) * left;
    let light = |n: usize| (part(n) + f32::from(laid[n])).min(255.0).round() as u8;
    let sharp = part(3) + f32::from(laid[3]) * (1.0 - left);
    Rgba([light(0), light(1), light(2), sharp.round() as u8])
}

/// What lies on the author's ground and says itself whether it shines.
#[derive(Clone, Copy, Default)]
pub struct Over<'a> {
    pub tiles: Option<&'a Placed>,
    /// These have the materials of paint, ramps and paths.
    pub patches: Option<&'a patch_ground::Placed>,
    /// The cover and the rules, with their materials and no others.
    pub materials: Option<&'a GroundMaterials>,
    /// They lie over the cover, the rules and the tiles, and under the rest.
    pub rooms: Option<&'a Rooms>,
}

impl Over<'_> {
    /// The materials of the cover and the rules, and those of paint, ramps and paths.
    fn all_materials(&self) -> impl Iterator<Item = &Material> {
        let laid = self.materials.into_iter().flat_map(|all| &all.list);
        laid.chain(self.patches.into_iter().flat_map(|all| &all.materials))
    }

    /// Whether a material on the map shines.
    fn has_shine(&self) -> bool {
        self.all_materials().any(|material| material.shine)
    }

    /// Whether anything on the map can shine, by its shine map in `opts` or by itself.
    fn can_shine(&self, opts: &CompileOpts) -> bool {
        opts.shinemap.is_some()
            || self.has_shine()
            || self.rooms.is_some()
            || self.tiles.is_some_and(|tiles| tiles.shine)
    }

    /// The cover and the rules with all materials in one list, each once. `None` is for a map
    /// with none.
    fn with_all(&self) -> Option<GroundMaterials> {
        let mut list: Vec<Material> = Vec::new();
        for material in self.all_materials() {
            if list.iter().all(|one| one.id != material.id) {
                list.push(material.clone());
            }
        }
        let laid = self.materials;
        let folder = laid.map(|all| &all.folder);
        let folder = folder.or(self.patches.map(|all| &all.folder))?;
        Some(GroundMaterials {
            folder: folder.clone(),
            list,
            cover: laid.and_then(|all| all.cover.clone()),
            rules: laid.and_then(|all| all.rules.clone()),
            rules_off: laid.map_or_else(Squares::default, |all| all.rules_off.clone()),
        })
    }

    /// Whether anything but tiles lies on the ground.
    fn is_laid(&self) -> bool {
        self.materials.is_some() || self.patches.is_some_and(|patches| patches.has_art())
    }
}

/// How many pixels of the ground a texel covers. With 8 the shine of Metal lies on a plate as a
/// soft cloud, and with 4 it follows the brushing.
fn step(size: (u32, u32), over: Over) -> u32 {
    if size.0.max(size.1) > FINE && !over.has_shine() && over.rooms.is_none() {
        8
    } else {
        4
    }
}

/// The mean colours of the ground under each texel.
fn shrink(picture: &Ground, over: Over) -> RgbImage {
    let step = step(picture.size, over);
    let (width, height) = (picture.size.0 / step, picture.size.1 / step);
    if !picture.size.1.is_multiple_of(step) {
        return picture.thumbnail(width, height);
    }
    let parts = bands(height as usize, |rows| {
        let rows = rows.start as u32..rows.end as u32;
        let size = (width, rows.end - rows.start);
        picture.thumbnail_of(rows.start * step..rows.end * step, size)
    });
    let parts = parts.into_iter().map(RgbImage::into_raw);
    let all = parts.collect::<Vec<_>>().concat();
    RgbImage::from_raw(width, height, all).expect("there are bytes for each texel")
}

/// The mean colours of `ground` for [`apply`], where the map has shine. Compile has the ground in
/// memory, and reading its file again would take longer than all else here.
pub fn small_ground(ground: &Ground, opts: &CompileOpts, over: Over) -> Option<RgbImage> {
    over.can_shine(opts).then(|| shrink(ground, over))
}

/// The texture for the ground whose mean colours are `small`, or nothing where none of it shines.
/// `shine` is for the author's ground and the tiles, and `laid` is [`splat::shining`] for what
/// else lies on it. `gloss` is that of the rooms.
fn draw(
    small: &RgbImage,
    shine: &GrayImage,
    laid: Option<&RgbaImage>,
    gloss: Option<&RgbaImage>,
) -> Option<RgbaImage> {
    let (width, height) = small.dimensions();
    // Its cells have hard edges, as the tiles of the game's ground do.
    let shine = image::imageops::resize(shine, width, height, FilterType::Nearest);
    // The edges of paint and of slopes are soft.
    let laid = laid.map(|laid| image::imageops::resize(laid, width, height, FilterType::Triangle));
    let at = |x: u32, y: u32| {
        let part = |much: u8| f32::from(much) / 255.0;
        let own = part(shine.get_pixel(x, y)[0]);
        let (plates, left) = laid.as_ref().map_or((0.0, 1.0), |laid| {
            let Rgba([shines, dull, ..]) = *laid.get_pixel(x, y);
            (part(shines), (1.0 - part(shines) - part(dull)).max(0.0))
        });
        let ground = *small.get_pixel(x, y);
        if let Some(&Rgba([metal, _, is_room, sharp])) = gloss.map(|gloss| gloss.get_pixel(x, y)) {
            if is_room > 0 || sharp > 0 {
                let laid = texel(ground, [(&TA, 0.0), (&PLATES, plates)]);
                let own = room_texel(ground, part(metal), is_room > 0, sharp);
                return mixed(own, laid, left);
            }
        }
        texel(ground, [(&TA, own * left), (&PLATES, plates)])
    };
    let parts = bands(height as usize, |rows| {
        let rows = rows.start as u32..rows.end as u32;
        let texels = rows.flat_map(|y| (0..width).map(move |x| (x, y)));
        texels.flat_map(|(x, y)| at(x, y).0).collect::<Vec<_>>()
    });
    let made = RgbaImage::from_raw(width, height, parts.concat());
    let made = made.expect("there are bytes for each texel");
    let shines = made.pixels().any(|pixel| pixel.0[..3] != [0; 3]);
    shines.then_some(made)
}

/// The heights in `opts`, which have the tiles and the patches, as the compiled map has them.
/// `None` is for a map with no heightmap.
fn heights(
    opts: &CompileOpts,
    size: (u32, u32),
    out_dir: &Path,
) -> Result<Option<splat::Heights>, String> {
    let range = opts.minh.zip(opts.maxh);
    let Some((path, range)) = opts.heightmap.as_ref().zip(range) else {
        return Ok(None);
    };
    let (w, h) = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
    let source = heightmap::read(&out_dir.join(path), size)?;
    let words = tile_ground::compiled(&source, (w, h), opts.noclamp);
    let elmos = words.into_iter();
    let elmos = elmos
        .map(|word| tile_ground::height_of(word, range))
        .collect();
    Ok(Some(splat::Heights { w, h, elmos }))
}

/// Whether a place in pixels of the ground is under water. Nowhere is where the map has no
/// heights.
fn is_wet(heights: Option<&splat::Heights>, x: u32, z: u32) -> bool {
    heights.is_some_and(|map| map.elmos[z as usize / 8 * map.w + x as usize / 8] <= 0.0)
}

/// Takes the shine away under the patches on `picture`, which is that of [`splat::shining`].
/// Nothing is known of what is on their pictures.
fn lay_patches(patches: &patch_ground::Placed, picture: &mut RgbaImage) -> Result<(), String> {
    /// The elmos to a pixel.
    const STEP: u32 = 8;
    let (width, height) = picture.dimensions();
    for patch in &patches.patches {
        let lie = Lie::new(patch);
        let (columns, rows) = lie.covers((0, 0), (width * STEP, height * STEP));
        if columns.is_empty() || rows.is_empty() {
            continue;
        }
        let alpha = patch.alpha(Path::new(&patches.folder))?;
        let on = |elmos: std::ops::Range<usize>| {
            elmos.start as u32 / STEP..(elmos.end as u32).div_ceil(STEP)
        };
        for (x, y) in on(rows).flat_map(|y| on(columns.clone()).map(move |x| (x, y))) {
            let middle = |at: u32| f64::from(at * STEP + STEP / 2);
            let place = lie.place(middle(x), middle(y));
            if !lie.holds(place) {
                continue;
            }
            let alpha = alpha.as_ref();
            let alpha = alpha.map_or(1.0, |alpha| alpha_at(alpha, place, lie.size));
            let share = alpha * lie.share(place);
            let Rgba([shines, dull, ..]) = picture.get_pixel_mut(x, y);
            let left = |part: u8| f64::from(part) * (1.0 - share);
            *dull = (left(*dull) + 255.0 * share).round() as u8;
            *shines = left(*shines).floor() as u8;
        }
    }
    Ok(())
}

/// What the materials and the patches on the ground say of its shine. None of it shines under
/// water.
fn laid(
    over: Over,
    heights: Option<&splat::Heights>,
    size: (u32, u32),
    low: f64,
) -> Result<RgbaImage, String> {
    // Without a heightmap the ground is level at its lowest, as `mapcompile` has it.
    let level;
    let map = match heights {
        Some(map) => map,
        None => {
            let (w, h) = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
            level = splat::Heights {
                w,
                h,
                elmos: vec![low; w * h],
            };
            &level
        }
    };
    let strokes = over.patches.and_then(|patches| patches.painted());
    let painted = strokes.map(|strokes| splat::Painted {
        order: strokes.order.clone(),
        squares: strokes.paint.clone(),
    });
    let materials = over.with_all();
    let ground = splat::Over {
        tiles: over.tiles,
        materials: materials.as_ref(),
        painted: painted.as_ref(),
        landforms: over.patches.map_or(&[], |patches| &patches.landforms),
        rooms: None,
    };
    let mut picture = splat::shining(map, ground, |picture| {
        if let Some(rooms) = over.rooms {
            // The cover and the rules are under them, and say nothing there.
            for (x, y, pixel) in picture.enumerate_pixels_mut() {
                let middle = |at: u32| f64::from(at * 8 + 4);
                if rooms.covers((middle(x), middle(y))) {
                    *pixel = Rgba([0; 4]);
                }
            }
        }
        match over.patches {
            Some(patches) => lay_patches(patches, picture),
            None => Ok(()),
        }
    })?;
    for (x, y, Rgba([shines, dull, ..])) in picture.enumerate_pixels_mut() {
        if is_wet(Some(map), x * 8, y * 8) {
            *dull += std::mem::take(shines);
        }
    }
    Ok(picture)
}

/// `shine` with the terrain tiles over it. Only those of the metal world shine, and only
/// above the water, as on an import. `is_wet` is for a place in pixels of the ground.
fn with_tiles(
    shine: GrayImage,
    size: (u32, u32),
    tiles: &Placed,
    is_wet: impl Fn(u32, u32) -> bool,
) -> Result<GrayImage, String> {
    let covered = tile_ground::squares(tiles, size, |_| true)?;
    let metal = tile_ground::squares(tiles, size, |tile| {
        ta_tiles::planet_of(&tile.world) == ta_tiles::METAL
    })?;
    // One pixel for each 16 of the ground, as the import writes it, or finer.
    let wide = shine.width().max(size.0 / 16);
    let high = shine.height().max(size.1 / 16);
    let mut shine = image::imageops::resize(&shine, wide, high, FilterType::Nearest);
    let across = size.0 as usize / tile_ground::SQUARE;
    for (x, y, pixel) in shine.enumerate_pixels_mut() {
        // The middle of the pixel.
        let place = |at: u32, of: u32, side: u32| {
            ((2 * u64::from(at) + 1) * u64::from(side) / (2 * u64::from(of))) as u32
        };
        let (x, z) = (place(x, wide, size.0), place(y, high, size.1));
        let square = |at: u32| at as usize / tile_ground::SQUARE;
        let at = square(z) * across + square(x);
        if covered[at] {
            let shines = metal[at] && !is_wet(x, z);
            *pixel = Luma([if shines { 255 } else { 0 }]);
        }
    }
    Ok(shine)
}

/// What [`apply`] wrote, a line each in [`RECORD_FILE`].
#[derive(Default)]
pub(crate) struct Record {
    /// The hash of the texture.
    pub texture: String,
    /// The hash of all that it was made from. A project of an earlier coilbox has none.
    pub from: Option<String>,
}

impl Record {
    pub fn read(path: &Path) -> Option<Self> {
        let text = std::fs::read_to_string(path).ok()?;
        let mut lines = text.lines().map(|line| line.trim().to_string());
        Some(Self {
            texture: lines.next().unwrap_or_default(),
            from: lines.next(),
        })
    }
}

/// The hash of all that [`draw`] goes by.
fn key(
    small: &RgbImage,
    shine: &GrayImage,
    laid: Option<&RgbaImage>,
    gloss: Option<&RgbaImage>,
) -> String {
    let mut all = Sha256::new();
    all.update(format!("{TA:?} {PLATES:?} {:?}", small.dimensions()));
    all.update(small.as_raw());
    all.update(format!("{:?}", shine.dimensions()));
    all.update(shine.as_raw());
    if let Some(laid) = laid {
        all.update(laid.as_raw());
    }
    if let Some(gloss) = gloss {
        all.update("rooms 1");
        all.update(gloss.as_raw());
    }
    let digest = all.finalize();
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Writes the texture of the ground in `opts`, which has its tiles and marks, and names it
/// in the `mapinfo.lua` that is there. Where nothing on the map can shine, the one that an
/// earlier compile wrote goes. `small` is [`small_ground`], where something was drawn on the
/// ground. `mapcompile` runs in `out_dir`.
pub fn apply(
    opts: &CompileOpts,
    small: Option<RgbImage>,
    over: Over,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<(), String> {
    let root = archive_root(out_dir);
    let path = maps_dir(out_dir).join(SHINE_FILE);
    let record = root.join(RECORD_FILE);
    let last = Record::read(&record);
    let made = if over.can_shine(opts) {
        let shine = match &opts.shinemap {
            Some(map) => {
                let map = out_dir.join(map);
                crate::open_image(&map)
                    .map_err(|e| format!("could not read {}: {e}", map.display()))?
                    .into_luma8()
            }
            None => GrayImage::new(1, 1),
        };
        let source = out_dir.join(&opts.maintexture);
        let unread = |e| format!("could not read {}: {e}", source.display());
        let size = heightmap::dimensions(&source).map_err(unread)?;
        let small = match small {
            Some(small) => small,
            None => shrink(
                &Ground::new(crate::open_image(&source).map_err(unread)?),
                over,
            ),
        };
        cancel.check()?;
        let map = match over.tiles.is_some() || over.is_laid() {
            true => heights(opts, size, out_dir)?,
            false => None,
        };
        let shine = match over.tiles {
            Some(tiles) => with_tiles(shine, size, tiles, |x, z| is_wet(map.as_ref(), x, z))?,
            None => shine,
        };
        let laid = over
            .is_laid()
            .then(|| laid(over, map.as_ref(), size, opts.minh.unwrap_or(1.0)));
        let laid = laid.transpose()?;
        cancel.check()?;
        let gloss = over.rooms.map(|rooms| textures::gloss(rooms, size));
        let gloss = gloss.as_ref();
        let from = key(&small, &shine, laid.as_ref(), gloss);
        let is_same = last.as_ref().is_some_and(|last| {
            last.from.as_ref() == Some(&from) && is_as_written(&path, &last.texture)
        });
        if is_same {
            return mapinfo_write::SHINE.name(out_dir, true);
        }
        draw(&small, &shine, laid.as_ref(), gloss).map(|made| (made, from))
    } else {
        None
    };
    cancel.check()?;
    if let Some((made, from)) = made {
        let bytes = splat::dds_picture(&made);
        project_files::write(root, &path, &bytes)?;
        project_files::write(root, &record, format!("{}\n{from}\n", hash(&bytes)))?;
        mapinfo_write::SHINE.name(out_dir, true)?;
    } else if let Some(last) = last {
        // The name goes first. If it cannot, the next compile finds the record and tries
        // again, where a name with no texture would make all of the ground shine.
        let ours = is_as_written(&path, &last.texture);
        mapinfo_write::SHINE.name(out_dir, path.is_file() && !ours)?;
        if ours {
            project_files::remove(root, &path)?;
        }
        project_files::remove(root, &record)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
