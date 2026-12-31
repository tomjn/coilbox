//! Splat detail for a compiled map, generated from its heightmap (#5090),
//! with the author's choice of texture, tile size and strength (#6089).
//!
//! Writes, into the map's `maps/` folder (`archive::maps_dir`):
//! - `splat_distribution.png`, one pixel per heightmap square, whose four
//!   channels weigh the four detail textures: rock, pebbles, ground and shore.
//! - Four tileable DNTS textures (a tangent space normal in RGB, brightness in
//!   alpha), one per channel. They do not depend on the map, so each is made
//!   once and kept in a cache folder. The author can put a file of their own in
//!   any of the four, and set `resources.detailTex` as well.
//! - `detail_normals.dds`, a normal map over the whole map giving rock faces
//!   strata and ground a faint ripple.
//!
//! and names them in `mapinfo.lua` under `resources` and `splats`.
//!
//! The author can give their own distribution and whole map normal map in place
//! of the generated ones, and a specular map, each converted to a DDS (#6090).
//!
//! Engine facts this relies on, from `~/dev/RecoilEngine`:
//! - `CMapInfo::ReadSMF` reads `resources.splatDistrTex`,
//!   `splatDetailNormalTex1` to `4`, `splatDetailNormalDiffuseAlpha` and
//!   `detailNormalTex`, and looks for each name under `maps/` when it is not
//!   found as given.
//! - The DNTS textures and the distribution are loaded with
//!   `CMipMapTexture`, which builds its own mips, so PNG is fine for them.
//! - `CBitmap::Load` hands a `.dds` to nv_dds with `flipImage` true (every
//!   name not under `unitpics`), and `CreateDDSTexture` only builds mips itself
//!   when the file has none. nv_dds flips DXT1, DXT3, DXT5, BC4 and BC5 blocks
//!   but not BC7, so the file is BC3 (DXT5): a quarter of BGRA's size, with
//!   alpha kept as its own gradient. `CDDSImage::flip` counts whole blocks only,
//!   so [`dds`] flips each level the way it does.
//! - In the shader's tangent space red is world +x, green is world +z and blue
//!   is up (`SMFFragProg.glsl`, `stnMatrix`).

use std::borrow::Cow;
use std::io::Read;
use std::path::{Path, PathBuf};

use coilbox_springlua::SpringLua;
use image::{Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::auto_ground::{RuleLine, Rules};
use crate::bands::bands;
use crate::ground_paint::Layers;
use crate::landforms::Landform;
use crate::luapatch::{apply, Key, Mode, Val};
use crate::material_ground::{GroundMaterials, Material};
use crate::project_files::{self, Aside};
use crate::room_ground::{textures, Rooms};
use crate::rough;
use crate::shine::Record;
use crate::smf;
use crate::strokes::Squares;
use crate::tile_ground::{self, lay_details, Placed};
use crate::tile_look::{self, is_as_written};
use crate::Cancel;

/// The distribution's channels, in the order the engine pairs them with
/// `splatDetailNormalTex1` to `4`.
pub const DISTRIBUTION: &str = "splat_distribution.png";
pub const DETAIL_NORMALS: &str = "detail_normals.dds";
/// The DDS files made from the author's own whole map images.
pub const OWN_DISTRIBUTION: &str = "own_splat_distribution.dds";
pub const OWN_NORMALS: &str = "own_detail_normals.dds";
pub const OWN_SPECULAR: &str = "own_specular.dds";

/// The longest side one of the author's whole map images may have, the limit
/// PyMapConv gives for them.
const OWN_IMAGE_MAX: u32 = 16384;

/// Elmos one tile of a detail texture covers until the author says otherwise,
/// a little over twelve heightmap squares.
const TILE_SIZE: f64 = 100.0;

/// The names this step gives its copies of the author's own files, so it knows
/// them again on the next run.
const OWN_DNTS: &str = "own_dnts_";
const OWN_CLOSE_UP: &str = "own_closeup_";

/// Edge of each cached DNTS texture, in pixels.
pub const DNTS_SIZE: u32 = 512;

/// Bumped whenever a texture's recipe changes, so a cache made by an older
/// build is not reused.
const DNTS_VERSION: u32 = 5;

/// Elmos between heightmap vertices.
const SQUARE: f64 = 8.0;

/// One of the detail textures.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dnts {
    Rock,
    Pebbles,
    Grass,
    Sand,
    Snow,
    Shore,
    /// Brushed metal, for the floors of rooms.
    Metal,
    /// Small raised hexagons.
    Hexagons,
    /// Panels of a hull.
    Hull,
}

impl Dnts {
    pub fn name(self) -> &'static str {
        match self {
            Dnts::Rock => "rock",
            Dnts::Pebbles => "pebbles",
            Dnts::Grass => "grass",
            Dnts::Sand => "sand",
            Dnts::Snow => "snow",
            Dnts::Shore => "shore",
            Dnts::Metal => "metal",
            Dnts::Hexagons => "hexagons",
            Dnts::Hull => "hull",
        }
    }

    pub fn file(self) -> String {
        format!("dnts_{}.png", self.name())
    }

    const ALL: [Dnts; 9] = [
        Dnts::Rock,
        Dnts::Pebbles,
        Dnts::Grass,
        Dnts::Sand,
        Dnts::Snow,
        Dnts::Shore,
        Dnts::Metal,
        Dnts::Hexagons,
        Dnts::Hull,
    ];
}

/// The ground texture for a map whose diffuse texture averages `rgb` (0 to 1
/// per channel). Bright and grey is snow, green ahead of red and blue is grass,
/// and anything else, the browns, yellows and reds, is sand.
pub fn pick_ground(rgb: [f64; 3]) -> Dnts {
    let [r, g, b] = rgb;
    let light = (r + g + b) / 3.0;
    let spread = r.max(g).max(b) - r.min(g).min(b);
    if light > 0.68 && spread < 0.12 {
        Dnts::Snow
    } else if g > r && g > b {
        Dnts::Grass
    } else {
        Dnts::Sand
    }
}

/// The average colour of the picture at `path`, read from a small copy.
fn mean_colour(path: &Path) -> Result<[f64; 3], String> {
    let img = crate::open_image(path)
        .map_err(|e| format!("could not read {}: {e}", path.display()))?
        .thumbnail(64, 64)
        .to_rgb8();
    let mut sum = [0.0; 3];
    for p in img.pixels() {
        for c in 0..3 {
            sum[c] += f64::from(p[c]) / 255.0;
        }
    }
    let n = f64::from(img.width() * img.height()).max(1.0);
    Ok(sum.map(|s| s / n))
}

// ---------------------------------------------------------------------------
// The author's choices.

/// Where a layer's texture comes from. `Ground` is grass, sand or snow by the
/// colour of the map's texture, and `File` the author's own. The last three are for rooms.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Rock,
    Pebbles,
    Ground,
    Shore,
    File,
    Metal,
    Hexagons,
    Hull,
}

/// One of the four detail textures, weighed by one channel of the distribution.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Layer {
    pub texture: Source,
    /// The author's DNTS file, read when `texture` is [`Source::File`].
    #[serde(default)]
    pub file: String,
    /// Elmos one tile covers.
    pub tile_size: f64,
    pub strength: f64,
}

/// How much smaller than its source a whole map image is written.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Shrink {
    #[default]
    Full,
    Half,
    Quarter,
}

/// One of the author's own images stretched over the whole map.
#[derive(Clone, Debug, Default, Deserialize)]
pub struct Picture {
    /// Empty for none.
    #[serde(default)]
    pub file: String,
    #[serde(default)]
    pub shrink: Shrink,
}

impl Picture {
    fn path(&self) -> Option<PathBuf> {
        (!self.file.trim().is_empty()).then(|| PathBuf::from(&self.file))
    }
}

/// Which of the author's images [`write_splats`] has started to convert.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OwnImage {
    Distribution,
    DetailNormals,
    Specular,
}

/// The progress of [`write_splats`] through the author's images.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Converting {
    pub image: OwnImage,
    /// Counted from 1.
    pub index: usize,
    pub total: usize,
}

/// What the Compile page's Ground detail section holds.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choices {
    /// In the order of the distribution's red, green, blue and alpha.
    pub layers: [Layer; 4],
    /// The author's `resources.detailTex`, empty for none.
    #[serde(default)]
    pub close_up: String,
    /// In place of the generated `resources.splatDistrTex`.
    #[serde(default)]
    pub distribution: Picture,
    /// In place of the generated `resources.detailNormalTex`.
    #[serde(default)]
    pub detail_normals: Picture,
    /// `resources.specularTex`.
    #[serde(default)]
    pub specular: Picture,
}

impl Default for Choices {
    fn default() -> Self {
        let layers = [Source::Rock, Source::Pebbles, Source::Ground, Source::Shore];
        Choices {
            layers: layers.map(|texture| Layer {
                texture,
                file: String::new(),
                tile_size: TILE_SIZE,
                strength: 1.0,
            }),
            close_up: String::new(),
            distribution: Picture::default(),
            detail_normals: Picture::default(),
            specular: Picture::default(),
        }
    }
}

impl Source {
    /// coilbox's own texture for this choice, `ground` being the one picked for
    /// the map, and `None` for the author's file.
    pub fn dnts(self, ground: Dnts) -> Option<Dnts> {
        match self {
            Source::Rock => Some(Dnts::Rock),
            Source::Pebbles => Some(Dnts::Pebbles),
            Source::Ground => Some(ground),
            Source::Shore => Some(Dnts::Shore),
            Source::File => None,
            Source::Metal => Some(Dnts::Metal),
            Source::Hexagons => Some(Dnts::Hexagons),
            Source::Hull => Some(Dnts::Hull),
        }
    }
}

/// The ground type for a map with the diffuse texture at `texture`, grass when
/// there is none or it cannot be read. A material that covers the map is asked first, because
/// the texture is the author's own ground, which lies under it.
pub fn ground_for(texture: Option<&Path>, materials: Option<&GroundMaterials>) -> Dnts {
    materials
        .and_then(GroundMaterials::cover_picture)
        .and_then(|cover| mean_colour(&cover).ok())
        .or_else(|| mean_colour(texture?).ok())
        .map_or(Dnts::Grass, pick_ground)
}

fn extension(path: &Path) -> String {
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default()
}

/// Whether a DDS with header `bytes` stores alpha.
fn dds_has_alpha(bytes: &[u8]) -> bool {
    let word = |at: usize| {
        bytes
            .get(at..at + 4)
            .map_or(0, |b| u32::from_le_bytes(b.try_into().unwrap()))
    };
    // The pixel format's flags, and its four character code.
    if word(80) & 0x4 == 0 {
        return word(80) & 0x1 != 0;
    }
    match &word(84).to_le_bytes() {
        b"DXT2" | b"DXT3" | b"DXT4" | b"DXT5" => true,
        // The DXGI format of the BC2, BC3, BC7, RGBA and BGRA families.
        b"DX10" => matches!(word(128), 27..=32 | 73..=78 | 87 | 90 | 91 | 97..=99),
        _ => false,
    }
}

fn read_own(path: &Path) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| format!("could not read {}: {e}", path.display()))
}

/// The author's picture at `path` as the engine holds it.
pub fn own_picture(path: &Path) -> Result<RgbaImage, String> {
    let ext = extension(path);
    coilbox_texture::decode(&ext, &read_own(path)?)
        .map(|p| coilbox_texture::as_the_engine_holds_it(&ext, p))
        .ok_or_else(|| format!("{} is not a picture that can be read", path.display()))
}

/// The author's detail texture at `path`, refused without an alpha channel,
/// which is where a DNTS keeps its brightness.
pub fn own_dnts(path: &Path) -> Result<RgbaImage, String> {
    let has_alpha = if extension(path) == "dds" {
        dds_has_alpha(&read_own(path)?)
    } else {
        crate::open_image(path)
            .map_err(|e| format!("could not read {}: {e}", path.display()))?
            .color()
            .has_alpha()
    };
    if !has_alpha {
        return Err(format!(
            "{} has no alpha channel. A detail texture holds a normal map in red, green and blue and its brightness in alpha.",
            path.display()
        ));
    }
    own_picture(path)
}

/// The name under `maps/` for a copy of the author's `path`, under `prefix`.
fn own_name(prefix: &str, path: &Path) -> Result<String, String> {
    let name = path
        .file_name()
        .ok_or_else(|| format!("{} is not a file", path.display()))?
        .to_string_lossy()
        .into_owned();
    // A copy picked again keeps one prefix.
    let name = name
        .strip_prefix(OWN_CLOSE_UP)
        .or_else(|| {
            let rest = name.strip_prefix(OWN_DNTS)?;
            rest.split_once('_').map(|(_, n)| n)
        })
        .unwrap_or(&name);
    Ok(format!("{prefix}{name}"))
}

/// `kind`'s texture as PNG bytes, from the cache under `cache`.
pub fn dnts_png(kind: Dnts, cache: &Path) -> Result<Vec<u8>, String> {
    read_own(&cached_dnts(kind, cache)?)
}

// ---------------------------------------------------------------------------
// Noise. Every function here repeats with a whole number of cells per unit, so
// a texture sampled over 0 to 1 tiles without a seam.

pub(crate) fn hash(x: i64, y: i64, seed: u32) -> u32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ seed.wrapping_mul(0xcb1a_b31f);
    h ^= h >> 13;
    h = h.wrapping_mul(0x5bd1_e995);
    h ^= h >> 15;
    h
}

pub(crate) fn unit(h: u32) -> f64 {
    f64::from(h) / f64::from(u32::MAX)
}

pub(crate) fn smooth(t: f64) -> f64 {
    t * t * (3.0 - 2.0 * t)
}

pub(crate) fn smoothstep(a: f64, b: f64, x: f64) -> f64 {
    smooth(((x - a) / (b - a)).clamp(0.0, 1.0))
}

/// Value noise in 0 to 1 with `period` cells across 0 to 1.
pub(crate) fn value(u: f64, v: f64, period: i64, seed: u32) -> f64 {
    stretched(u, v, (period, period), seed)
}

/// [`value`] with another number of cells along each side.
pub(crate) fn stretched(u: f64, v: f64, (across, down): (i64, i64), seed: u32) -> f64 {
    let (x, y) = (u * across as f64, v * down as f64);
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (smooth(x - x0), smooth(y - y0));
    let at = |i: i64, j: i64| {
        unit(hash(
            (x0 as i64 + i).rem_euclid(across),
            (y0 as i64 + j).rem_euclid(down),
            seed,
        ))
    };
    let top = at(0, 0) + (at(1, 0) - at(0, 0)) * fx;
    let bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * fx;
    top + (bottom - top) * fy
}

/// Several octaves of [`value`], each twice the cells of the last, in 0 to 1.
fn fbm(u: f64, v: f64, period: i64, octaves: u32, seed: u32) -> f64 {
    let (mut sum, mut amp, mut total) = (0.0, 1.0, 0.0);
    for o in 0..octaves {
        sum += amp * value(u, v, period << o, seed.wrapping_add(o * 7919));
        total += amp;
        amp *= 0.5;
    }
    sum / total
}

/// The nearest and second nearest of one jittered point per cell, `cells`
/// across 0 to 1, in cell widths, with the nearest point's offset from (u, v)
/// and a hash naming its cell.
pub(crate) struct Cell {
    pub f1: f64,
    pub f2: f64,
    pub dx: f64,
    pub dy: f64,
    pub id: u32,
}

pub(crate) fn voronoi(u: f64, v: f64, cells: i64, seed: u32) -> Cell {
    let (x, y) = (u * cells as f64, v * cells as f64);
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    let mut best = Cell {
        f1: f64::MAX,
        f2: f64::MAX,
        dx: 0.0,
        dy: 0.0,
        id: 0,
    };
    for j in -1..=1 {
        for i in -1..=1 {
            let (gx, gy) = (cx + i, cy + j);
            let (wx, wy) = (gx.rem_euclid(cells), gy.rem_euclid(cells));
            let id = hash(wx, wy, seed);
            let px = gx as f64 + 0.1 + 0.8 * unit(id);
            let py = gy as f64 + 0.1 + 0.8 * unit(hash(wx, wy, seed ^ 0x9e37_79b9));
            let (dx, dy) = (px - x, py - y);
            let d = (dx * dx + dy * dy).sqrt();
            if d < best.f1 {
                best.f2 = best.f1;
                best = Cell {
                    f1: d,
                    f2: best.f2,
                    dx,
                    dy,
                    id,
                };
            } else if d < best.f2 {
                best.f2 = d;
            }
        }
    }
    best
}

// ---------------------------------------------------------------------------
// The DNTS textures.

/// How high the stone at a place stands out, and its tone, both from 0 to 1. `share` of `cells`
/// have one, and those lie apart. Each has its own size and long side.
fn stone(u: f64, v: f64, cells: i64, seed: u32, share: f64) -> (f64, f64) {
    let c = voronoi(u, v, cells, seed);
    let part = |n: i64| unit(hash(i64::from(c.id), n, seed));
    let own = part(1) / share;
    if own > 1.0 {
        return (0.0, 0.5);
    }
    let size = 0.14 + 0.24 * own;
    let turn = part(2) - 0.5;
    let (along, across) = (c.dx + turn * c.dy, 1.35 * (c.dy - turn * c.dx));
    let far = (along * along + across * across).sqrt() / size;
    // It is flat on top.
    let round = (1.0 - far * far).max(0.0).sqrt().min(0.75);
    (round * size / 0.38, unit(c.id))
}

/// The height of brushed metal with faint pits, and how bright the brushing is.
fn brushed(u: f64, v: f64) -> (f64, f64) {
    let brush = stretched(u, v, (16, 64), 91);
    let dents = 0.5 * value(u, v, 8, 92) + 0.3 * value(u, v, 24, 93);
    let pits = value(u, v, 96, 94);
    (dents + 0.3 * brush + 0.12 * pits, brush)
}

/// How far a place is from the side of its hexagon, where they are 1 wide and their rows 1 apart.
fn hexagon(x: f64, y: f64) -> f64 {
    let near = y.round() as i64;
    let rows = near - 1..=near + 1;
    let all = rows.map(|row| {
        let off = if row.rem_euclid(2) == 1 { 0.5 } else { 0.0 };
        let across = (x - off - (x - off).round()).abs();
        let down = (y - row as f64).abs();
        0.5 - across.max(across * 0.5 + down * 0.75)
    });
    all.fold(f64::MIN, f64::max)
}

/// Height (any scale) and brightness (0 to 1, 0.5 leaves the map's colour as it
/// is) of `kind` at (u, v) in its tile, and how strongly the height bends the
/// normal.
fn surface(kind: Dnts, u: f64, v: f64) -> (f64, f64) {
    match kind {
        Dnts::Rock => {
            // Grit and small breaks. The large shapes are those of the picture of Rock and of
            // the layers in the detail normals.
            let (wx, wy) = (fbm(u, v, 9, 3, 11) - 0.5, fbm(u, v, 9, 3, 12) - 0.5);
            let c = voronoi(u + 0.09 * wx, v + 0.09 * wy, 13, 13);
            let other = unit(c.id.wrapping_mul(0x9e37_79b1));
            let face = c.dx * (unit(c.id) - 0.5) + c.dy * (other - 0.5);
            let grain = fbm(u, v, 17, 5, 14);
            let h = 0.75 * grain + 0.55 * face;
            (h, 0.5 + 0.16 * (grain - 0.5) + 0.08 * face)
        }
        Dnts::Pebbles => {
            // Earth with stones that lie apart.
            let (big, tone) = stone(u, v, 13, 21, 0.45);
            let (small, _) = stone(u, v, 31, 22, 0.55);
            let grain = fbm(u, v, 23, 4, 23);
            let h = 0.6 * big + 0.25 * small + 0.4 * grain;
            let light = 0.1 * (tone - 0.2) * smoothstep(0.0, 0.2, big);
            (h, 0.48 + 0.16 * (grain - 0.5) + light)
        }
        Dnts::Grass => {
            let mut blades = 0.0f64;
            for (cells, seed) in [(28, 31), (41, 32)] {
                let c = voronoi(u, v, cells, seed);
                let angle = unit(c.id) * std::f64::consts::PI;
                let (s, co) = angle.sin_cos();
                let along = c.dx * co + c.dy * s;
                let across = -c.dx * s + c.dy * co;
                let blade =
                    (1.0 - across.abs() / 0.09).max(0.0) * (1.0 - along.abs() / 0.5).max(0.0);
                blades = blades.max(blade);
            }
            let clump = fbm(u, v, 6, 3, 33);
            let h = 0.7 * blades + 0.3 * clump;
            let b = 0.47 + 0.14 * blades + 0.1 * (clump - 0.5);
            (h, b)
        }
        Dnts::Sand => {
            // Faint, short ripples that lie across the wind. Stronger ones are seen to repeat.
            let ripple = stretched(u, v, (31, 17), 41);
            let grain = fbm(u, v, 37, 3, 42);
            let h = 0.2 * ripple + 0.5 * grain;
            let b = 0.5 + 0.04 * (ripple - 0.5) + 0.08 * (grain - 0.5);
            (h, b)
        }
        Dnts::Snow => {
            let crust = stretched(u, v, (11, 15), 51);
            let grain = fbm(u, v, 24, 3, 52);
            let h = 0.6 * crust + 0.3 * grain;
            (h, 0.5 + 0.04 * (crust - 0.5) + 0.04 * (grain - 0.5))
        }
        Dnts::Shore => {
            // Faint ripples and grains, with a small pebble in each of many even cells. Stones
            // in some places only make a clump that is seen again in each tile.
            let ripple = stretched(u, v, (29, 13), 61);
            let grain = fbm(u, v, 41, 2, 64);
            let c = voronoi(u, v, 34, 62);
            let size = 0.16 + 0.16 * unit(hash(i64::from(c.id), 0, 63));
            let pebble = (1.0 - (c.f1 / size).powi(2)).max(0.0).sqrt();
            let h = 0.2 * ripple + 0.3 * grain + 0.4 * pebble * size / 0.32;
            let b = 0.46 + 0.04 * (ripple - 0.5) + 0.08 * (grain - 0.5) + 0.06 * pebble;
            (h, b)
        }
        Dnts::Metal => {
            let (h, brush) = brushed(u, v);
            (h, 0.5 + 0.05 * (brush - 0.5))
        }
        Dnts::Hexagons => {
            // Seven across and eight down are within a hundredth of even, and repeat.
            let inside = hexagon(u * 7.0, v * 8.0);
            let h = smoothstep(0.04, 0.12, inside);
            (h + 0.2 * brushed(u, v).0, 0.47 + 0.04 * h)
        }
        Dnts::Hull => {
            // One panel with a thin seam round it and a bolt in each corner. More seams than that
            // look like bricks.
            let side = |at: f64| (at - at.round()).abs();
            let (across, down) = (side(u), side(v));
            let bolt = (across - 0.07).hypot(down - 0.07);
            let h = smoothstep(0.002, 0.008, across.min(down))
                + 0.3 * (1.0 - smoothstep(0.008, 0.014, bolt));
            (0.5 * h + 0.5 * brushed(v, u).0, 0.48 + 0.02 * h)
        }
    }
}

/// How far a unit of height across one pixel of a 512 tile bends the normal.
fn strength(kind: Dnts) -> f64 {
    match kind {
        Dnts::Rock => 4.5,
        Dnts::Pebbles => 7.0,
        Dnts::Grass => 6.0,
        Dnts::Sand => 4.0,
        Dnts::Snow => 5.0,
        Dnts::Shore => 5.0,
        Dnts::Metal => 2.5,
        Dnts::Hexagons => 9.0,
        Dnts::Hull => 7.0,
    }
}

/// Takes the shapes larger than about an eighth of the tile out of `values`, an `n` by `n` tile
/// that repeats. They are what the eye finds again in each tile of a wide plain.
fn evened(values: &mut [f64], n: usize) {
    let half = n / 24;
    let mean = values.iter().sum::<f64>() / values.len() as f64;
    let mut wide = values.to_vec();
    // Three means along each side are close to a smooth blur.
    for step in [1, 1, 1, n, n, n] {
        let from = wide.clone();
        for (at, to) in wide.iter_mut().enumerate() {
            let (line, place) = (at - at / step % n * step, at / step % n);
            let near = (place + n - half..=place + n + half).map(|one| from[line + one % n * step]);
            *to = near.sum::<f64>() / (2 * half + 1) as f64;
        }
    }
    for (value, wide) in values.iter_mut().zip(wide) {
        *value += mean - wide;
    }
}

/// A unit normal with z up, as a pixel. `nx` and `ny` are the tilt along the
/// image's columns and rows, which are world +x and +z.
pub(crate) fn encode(nx: f64, ny: f64, alpha: f64) -> Rgba<u8> {
    let len = (nx * nx + ny * ny + 1.0).sqrt();
    let q = |c: f64| ((c / len * 0.5 + 0.5) * 255.0).round().clamp(0.0, 255.0) as u8;
    Rgba([
        q(nx),
        q(ny),
        q(1.0),
        (alpha * 255.0).round().clamp(0.0, 255.0) as u8,
    ])
}

/// `kind` at `size` pixels a side. Rows run down the picture, which the engine
/// reads as world +z, so the green channel is the tilt toward +z.
pub fn dnts(kind: Dnts, size: u32) -> RgbaImage {
    let n = size as usize;
    let mut height = vec![0.0; n * n];
    let mut bright = vec![0.0; n * n];
    for y in 0..n {
        for x in 0..n {
            let (u, v) = ((x as f64 + 0.5) / n as f64, (y as f64 + 0.5) / n as f64);
            let (h, b) = surface(kind, u, v);
            height[y * n + x] = h;
            bright[y * n + x] = b;
        }
    }
    // These cover wide ground.
    if !matches!(
        kind,
        Dnts::Rock | Dnts::Pebbles | Dnts::Hexagons | Dnts::Hull
    ) {
        evened(&mut height, n);
        evened(&mut bright, n);
    }
    // Slopes are per tile so a smaller test tile has the same look.
    let k = strength(kind) * n as f64 / f64::from(DNTS_SIZE);
    RgbaImage::from_fn(size, size, |x, y| {
        let (x, y) = (x as usize, y as usize);
        let at = |x: usize, y: usize| height[(y % n) * n + (x % n)];
        let dx = (at(x + 1, y) - at(x + n - 1, y)) / 2.0;
        let dy = (at(x, y + 1) - at(x, y + n - 1)) / 2.0;
        encode(-k * dx, -k * dy, bright[y * n + x])
    })
}

/// The cached PNG for `kind` under `cache`, made first when it is not there.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn cached_dnts(kind: Dnts, cache: &Path) -> Result<PathBuf, String> {
    let path = cache.join(format!("v{DNTS_VERSION}-{}-{DNTS_SIZE}.png", kind.name()));
    if path.is_file() {
        return Ok(path);
    }
    std::fs::create_dir_all(cache)
        .map_err(|e| format!("could not create {}: {e}", cache.display()))?;
    let tmp = path.with_extension("png.tmp");
    dnts(kind, DNTS_SIZE)
        .save_with_format(&tmp, image::ImageFormat::Png)
        .map_err(|e| format!("could not write {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("could not write {}: {e}", path.display())
    })?;
    Ok(path)
}

// ---------------------------------------------------------------------------
// The distribution.

/// A heightmap in elmos, one value per vertex, `w` by `h` vertices.
pub struct Heights {
    pub w: usize,
    pub h: usize,
    pub elmos: Vec<f64>,
}

impl Heights {
    fn at(&self, x: isize, y: isize) -> f64 {
        let x = x.clamp(0, self.w as isize - 1) as usize;
        let y = y.clamp(0, self.h as isize - 1) as usize;
        self.elmos[y * self.w + x]
    }

    /// Bilinear height at (x, y) in squares.
    fn sample(&self, x: f64, y: f64) -> f64 {
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let (x0, y0) = (x0 as isize, y0 as isize);
        let top = self.at(x0, y0) * (1.0 - fx) + self.at(x0 + 1, y0) * fx;
        let bottom = self.at(x0, y0 + 1) * (1.0 - fx) + self.at(x0 + 1, y0 + 1) * fx;
        top * (1.0 - fy) + bottom * fy
    }

    /// Steepness at (x, y) in squares, as rise over run.
    fn slope(&self, x: f64, y: f64) -> f64 {
        let gx = (self.sample(x + 0.5, y) - self.sample(x - 0.5, y)) / SQUARE;
        let gz = (self.sample(x, y + 0.5) - self.sample(x, y - 0.5)) / SQUARE;
        (gx * gx + gz * gz).sqrt()
    }
}

/// The heights of the compiled map at `smf_path`, in elmos.
fn read_heights(smf_path: &Path) -> Result<Heights, String> {
    let at = smf::locate_smf_heights(smf_path)?;
    let words = smf::read_smf_heights(smf_path, &at)?;
    let (lo, hi) = (f64::from(at.info.min_height), f64::from(at.info.max_height));
    let elmos = words
        .as_chunks::<2>()
        .0
        .iter()
        .map(|w| lo + (hi - lo) * f64::from(u16::from_le_bytes(*w)) / 65535.0)
        .collect();
    Ok(Heights {
        w: at.info.mapx as usize + 1,
        h: at.info.mapy as usize + 1,
        elmos,
    })
}

/// The heights a compile would give the heightmap picture at `path`, black at
/// `min` elmos and white at `max`.
pub fn picture_heights(path: &Path, min: f64, max: f64) -> Result<Heights, String> {
    let img = crate::open_image(path)
        .map_err(|e| format!("could not read {}: {e}", path.display()))?
        .to_luma16();
    Ok(Heights {
        w: img.width() as usize,
        h: img.height() as usize,
        elmos: img
            .as_raw()
            .iter()
            .map(|&v| min + (max - min) * f64::from(v) / 65535.0)
            .collect(),
    })
}

/// Rock, pebbles, ground and shore at the centre of square (x, y), summing to 1.
fn weights(map: &Heights, x: f64, y: f64) -> [f64; 4] {
    let height = map.sample(x, y);
    let slope = map.slope(x, y);
    // A hollow sits below the ring of ground four squares around it.
    let r = 4.0;
    let ring =
        (map.sample(x - r, y) + map.sample(x + r, y) + map.sample(x, y - r) + map.sample(x, y + r))
            / 4.0;
    let hollow = smoothstep(2.0, 10.0, ring - height);
    let moderate = smoothstep(0.2, 0.4, slope) * (1.0 - smoothstep(0.55, 0.8, slope));
    let noise = fbm(x / 64.0, y / 64.0, 16, 3, 71);

    let rock = smoothstep(0.55, 0.9, slope);
    let pebbles = (hollow.max(moderate) * (0.3 + 1.1 * noise)).clamp(0.0, 1.0) * (1.0 - rock);
    // The water level is height 0, and the band ends 24 elmos above it.
    let shore = (1.0 - smoothstep(6.0, 24.0, height)) * (1.0 - rock);
    let ground = (1.0 - rock - pebbles - shore).max(0.0);
    let sum = rock + pebbles + ground + shore;
    [rock / sum, pebbles / sum, ground / sum, shore / sum]
}

/// Four weights that sum to 1 as bytes summing to exactly `total`, by largest remainder.
pub(crate) fn quantise(w: [f64; 4], total: u32) -> [u8; 4] {
    let scaled = w.map(|v| v * f64::from(total));
    let mut out = scaled.map(|v| v.floor() as u8);
    let short = total - out.iter().map(|&b| u32::from(b)).sum::<u32>();
    let mut order = [0, 1, 2, 3];
    order.sort_by(|&a, &b| {
        let (ra, rb) = (scaled[a] - scaled[a].floor(), scaled[b] - scaled[b].floor());
        rb.total_cmp(&ra)
    });
    for &i in order.iter().take(short as usize) {
        // Only a total above 255 can have a channel that is full already.
        out[i] = out[i].saturating_add(1);
    }
    out
}

/// Where the ground is painted with materials.
#[derive(Clone, Debug, Deserialize)]
pub struct Painted {
    /// The id of the material of each plane of a square.
    pub order: Vec<String>,
    pub squares: Squares,
}

/// What lies on the land with ground detail of its own.
#[derive(Clone, Copy, Debug, Default)]
pub struct Over<'a> {
    pub tiles: Option<&'a Placed>,
    /// The cover, the rules of automatic ground, and the materials that the ground is painted
    /// with and that ramps and paths are made of.
    pub materials: Option<&'a GroundMaterials>,
    pub painted: Option<&'a Painted>,
    /// The ramps and paths, whose materials are under the paint.
    pub landforms: &'a [Landform],
    /// The rooms, which are over all else.
    pub rooms: Option<&'a Rooms>,
}

/// These tiles and nothing else.
#[cfg(test)]
pub(crate) fn tiled(tiles: &Placed) -> Over<'_> {
    Over {
        tiles: Some(tiles),
        ..Over::default()
    }
}

/// The elmos to a pixel of a distribution, along each side.
const PIXEL: u32 = 8;

/// Four numbers for each kind of ground, which are mixed by how much of it shows.
struct Kinds<'a> {
    /// Those of the author's ground at a pixel, where no material lies on it.
    land: &'a dyn Fn(u32, u32) -> [f64; 4],
    /// Those of a material, or `None` for one that leaves what is under it.
    of: &'a dyn Fn(&Material) -> Option<[f64; 4]>,
}

/// The author's ground with its cover and rules, before anything is placed on it.
struct Bare<'a> {
    land: &'a dyn Fn(u32, u32) -> [f64; 4],
    /// The pixels along the side of the map.
    across: u32,
    cover: Option<[f64; 4]>,
    rules: Option<Rules<'a>>,
    /// Those of the materials of the rules.
    kinds: [Option<[f64; 4]>; 3],
    /// Which squares of the map show a tile, row by row, or nothing where none counts.
    tiled: Vec<bool>,
}

impl<'a> Bare<'a> {
    fn new(
        map: &'a Heights,
        over: Over<'a>,
        tiles: Option<&Placed>,
        kinds: &Kinds<'a>,
    ) -> Result<Self, String> {
        let size = ((map.w as u32 - 1) * PIXEL, (map.h as u32 - 1) * PIXEL);
        let cover = over.materials.and_then(GroundMaterials::covering);
        let cover = cover.and_then(kinds.of);
        let rules = over.materials;
        let rules = rules.map(|all| Rules::new(all, &map.elmos, size, 0..size.0));
        let rules = rules.transpose()?.flatten();
        // The cover and the rules lie under the tiles, so one with no distribution shows that
        // of the land.
        let tiled = match tiles.filter(|_| cover.is_some() || rules.is_some()) {
            Some(tiles) => tile_ground::squares(tiles, size, |_| true)?,
            None => Vec::new(),
        };
        let ruling = over.materials.map_or([None; 3], GroundMaterials::ruling);
        Ok(Self {
            land: kinds.land,
            across: map.w as u32 - 1,
            cover,
            rules,
            kinds: ruling.map(|material| (kinds.of)(material?)),
            tiled,
        })
    }

    /// Reads what is needed for a row of pixels.
    fn reach(&mut self, y: u32) -> Result<(), String> {
        match &mut self.rules {
            Some(rules) => rules.reach(y * PIXEL..(y + 1) * PIXEL, &Cancel::default()),
            None => Ok(()),
        }
    }

    /// The rules along a row of pixels, which [`Bare::reach`] was last given.
    fn line(&self, y: u32) -> Option<RuleLine<'_>> {
        self.rules.as_ref().map(|rules| rules.line(middle(y)))
    }

    /// The channels of a pixel, before they are rounded. `line` is that of its row.
    fn at(&self, line: Option<&RuleLine>, x: u32, y: u32) -> [f64; 4] {
        let side = tile_ground::SQUARE as u32 / PIXEL;
        let square = y / side * (self.across / side) + x / side;
        let land = || (self.land)(x, y);
        if self.tiled.get(square as usize) == Some(&true) {
            return land();
        }
        let mut channels = self.cover.unwrap_or_else(land);
        if let Some(line) = line {
            // Each lies over the one after it.
            for (amount, kind) in line.at(middle(x)).into_iter().zip(self.kinds).rev() {
                if let Some(kind) = kind.filter(|_| amount > 0.0) {
                    for (under, own) in channels.iter_mut().zip(kind) {
                        *under += (own - *under) * amount;
                    }
                }
            }
        }
        channels
    }
}

/// How many elmos the middle of a pixel of a distribution is from the side of the map.
fn middle(at: u32) -> f64 {
    f64::from(at * PIXEL) + f64::from(PIXEL) / 2.0
}

/// The distribution of a map: what the shape of its land gives, or the kind of the material
/// that covers it, with those of the rules of automatic ground on it, then what the tiles on
/// it carry of their own, and then the kinds of the materials of ramps and paths and of those
/// that it is painted with. There is one pixel per heightmap square. Red is rock, green
/// pebbles, blue ground and alpha shore.
///
/// # Errors
///
/// Names a tile, a painted square, or a ramp or path that cannot be used.
pub fn distribution(map: &Heights, over: Over) -> Result<RgbaImage, String> {
    let on_land = |weights: [f64; 4]| match over.rooms {
        Some(rooms) => textures::folded(rooms, weights),
        None => weights,
    };
    let kinds = Kinds {
        land: &|x, y| on_land(weights(map, f64::from(x) + 0.5, f64::from(y) + 0.5)),
        of: &|material| {
            let detail = over.materials?.detail_of(material)?;
            Some(on_land(detail.weights()))
        },
    };
    let mut picture = mixed(map, over, &kinds, |picture| {
        if let Some(tiles) = over.tiles.filter(|tiles| !tiles.tiles.is_empty()) {
            let before = over.rooms.map(|_| picture.clone());
            lay_details(tiles, picture)?;
            // Those of a tile are rock, pebbles, ground and shore.
            for (pixel, before) in picture
                .pixels_mut()
                .zip(before.iter().flat_map(|all| all.pixels()))
            {
                if pixel != before {
                    pixel.0 = bytes(on_land(pixel.0.map(|part| f64::from(part) / 255.0)));
                }
            }
        }
        Ok(())
    })?;
    if let Some(rooms) = over.rooms {
        textures::lay_weights(rooms, &mut picture);
    }
    Ok(picture)
}

/// How much of the ground shines (#7452), a pixel for each heightmap square. Red is what
/// shines, green what does not, and what is left is the author's ground and the tiles, of
/// which this says nothing. `lay_patches` puts the patches on it, which lie under the ramps,
/// the paths and the paint.
///
/// # Errors
///
/// Names a painted square, or a ramp or path that cannot be used, and those of `lay_patches`.
pub(crate) fn shining(
    map: &Heights,
    over: Over,
    lay_patches: impl FnOnce(&mut RgbaImage) -> Result<(), String>,
) -> Result<RgbaImage, String> {
    let kinds = Kinds {
        land: &|_, _| [0.0; 4],
        of: &|material| {
            Some(if material.shine {
                [1.0, 0.0, 0.0, 0.0]
            } else {
                [0.0, 1.0, 0.0, 0.0]
            })
        },
    };
    mixed(map, over, &kinds, lay_patches)
}

/// The numbers of the ground of a map: those of the land, the cover and the rules, what
/// `place` puts on it, and then those of the materials of ramps and paths and of the paint.
fn mixed(
    map: &Heights,
    over: Over,
    kinds: &Kinds,
    place: impl FnOnce(&mut RgbaImage) -> Result<(), String>,
) -> Result<RgbaImage, String> {
    let (w, h) = (map.w as u32 - 1, map.h as u32 - 1);
    let tiles = over.tiles.filter(|tiles| !tiles.tiles.is_empty());
    let mut bare = Bare::new(map, over, tiles, kinds)?;
    let mut picture = RgbaImage::new(w, h);
    for y in 0..h {
        bare.reach(y)?;
        let line = bare.line(y);
        for x in 0..w {
            let channels = bare.at(line.as_ref(), x, y);
            picture.put_pixel(x, y, Rgba(bytes(channels)));
        }
    }
    place(&mut picture)?;
    if let Some(materials) = over.materials {
        let painted = over.painted.filter(|painted| !painted.squares.is_empty());
        let layers = Layers {
            order: painted.map_or(&[], |painted| &painted.order),
            paint: painted.map(|painted| &painted.squares),
            landforms: over.landforms,
        };
        lay_paint(&mut picture, materials, layers, &mut bare, kinds)?;
    }
    Ok(picture)
}

/// Mixes the kinds of the materials that lie on the ground over all else into `picture`, that
/// of the whole map. `bare` is what it has without the tiles, before that was rounded.
fn lay_paint(
    picture: &mut RgbaImage,
    materials: &GroundMaterials,
    layers: Layers,
    bare: &mut Bare,
    kinds: &Kinds,
) -> Result<(), String> {
    let (w, h) = picture.dimensions();
    let used = layers.materials(&materials.list).into_iter();
    let (planes, kinds): (Vec<usize>, Vec<[f64; 4]>) = used
        .filter_map(|(plane, material)| Some((plane, (kinds.of)(material)?)))
        .unzip();
    if planes.is_empty() {
        return Ok(());
    }
    let size = (w * PIXEL, h * PIXEL);
    let folder = Path::new(&materials.folder);
    let cancel = Cancel::default();
    let wanted = (materials.list.as_slice(), planes);
    let mut amounts = layers.amounts(folder, wanted, size, 0..size.0, &cancel)?;
    for y in 0..h {
        if !amounts.reach(y * PIXEL..(y + 1) * PIXEL, &cancel)? {
            continue;
        }
        bare.reach(y)?;
        let rules = bare.line(y);
        let line = amounts.line(middle(y));
        for x in 0..w {
            let Some(shares) = line.at(middle(x)) else {
                continue;
            };
            let pixel = picture.get_pixel_mut(x, y);
            // One that no tile changed is rounded once, with the paint on it.
            let ground = bare.at(rules.as_ref(), x, y);
            let under = if pixel.0 == bytes(ground) {
                ground
            } else {
                pixel.0.map(|part| f64::from(part) / 255.0)
            };
            pixel.0 = with_paint(under, shares.zip(kinds.iter().copied()));
        }
    }
    Ok(())
}

/// The channels of ground that has `under` with this much of each kind of detail on it.
fn with_paint(under: [f64; 4], layers: impl Iterator<Item = (f64, [f64; 4])>) -> [u8; 4] {
    let (mut sum, mut mixed) = (0.0, [0.0; 4]);
    for (share, kind) in layers {
        sum += share;
        for (all, part) in mixed.iter_mut().zip(kind) {
            *all += part * share;
        }
    }
    for (all, part) in mixed.iter_mut().zip(under) {
        *all += part * (1.0 - sum).max(0.0);
    }
    bytes(mixed)
}

/// Channels as bytes. Those of a tile and of a material with no detail can add up to less than
/// all, and stay that much less.
fn bytes(channels: [f64; 4]) -> [u8; 4] {
    let whole: f64 = channels.iter().sum();
    if whole <= 0.0 {
        return [0; 4];
    }
    let total = (whole.min(1.0) * 255.0).round() as u32;
    quantise(channels.map(|part| part / whole), total)
}

/// Which channels of the distribution have coilbox's own rock.
pub type Rocks = [bool; 4];

pub fn rocks(textures: [Source; 4]) -> Rocks {
    textures.map(|texture| texture == Source::Rock)
}

/// Takes most of the rock's own detail off steep ground. The engine lays it on from above, so
/// there it is pulled into streaks. It also lays it over the detail normals, which have the
/// layers of rock, and as much as there is of it hides those. They are made before this.
pub fn thin_on_steep(dist: &mut RgbaImage, map: &Heights, rocks: Rocks) {
    let has_rock = |pixel: &Rgba<u8>| (0..4).any(|channel| rocks[channel] && pixel[channel] > 0);
    for (x, y, pixel) in dist
        .enumerate_pixels_mut()
        .filter(|(.., pixel)| has_rock(pixel))
    {
        let slope = map.slope(f64::from(x) + 0.5, f64::from(y) + 0.5);
        let share = 1.0 - 0.75 * smoothstep(0.45, 0.9, slope);
        for channel in (0..4).filter(|channel| rocks[*channel]) {
            pixel[channel] = (f64::from(pixel[channel]) * share).round() as u8;
        }
    }
}

// ---------------------------------------------------------------------------
// The detail normal map.

/// Pixels per heightmap square: 4 on maps up to 8 by 8 map units, 2 above,
/// where 4 would make a texture of 4096 pixels or more a side.
pub fn detail_density(map: &Heights) -> usize {
    if (map.w - 1).max(map.h - 1) <= 512 {
        4
    } else {
        2
    }
}

/// The detail normal map at `per` pixels a square, rows down the picture
/// running toward world +z, before the flip the DDS needs.
pub fn detail_normals(map: &Heights, dist: &RgbaImage, per: usize, rocks: Rocks) -> RgbaImage {
    let (w, h) = ((map.w - 1) * per, (map.h - 1) * per);
    // Elmos per pixel.
    let step = SQUARE / per as f64;
    // Weight of channel `c` of the distribution at (x, y) in squares, bilinear
    // between pixel centres, which sit at the middle of each square.
    let weight = |x: f64, y: f64, c: usize| {
        let (fx, fy) = (x - 0.5, y - 0.5);
        let (x0, y0) = (fx.floor(), fy.floor());
        let (tx, ty) = (fx - x0, fy - y0);
        let at = |i: f64, j: f64| {
            let px = i.clamp(0.0, f64::from(dist.width() - 1)) as u32;
            let py = j.clamp(0.0, f64::from(dist.height() - 1)) as u32;
            f64::from(dist.get_pixel(px, py)[c]) / 255.0
        };
        let top = at(x0, y0) * (1.0 - tx) + at(x0 + 1.0, y0) * tx;
        let bottom = at(x0, y0 + 1.0) * (1.0 - tx) + at(x0 + 1.0, y0 + 1.0) * tx;
        top * (1.0 - ty) + bottom * ty
    };
    // Of 32 bits, because the largest maps have 16 million pixels here.
    let mut stone = vec![0.0f32; w * h];
    let mut ripples = vec![0.0f32; w * h];
    let mut alpha = vec![0.0f32; w * h];
    for py in 0..h {
        for px in 0..w {
            let (x, y) = (
                (px as f64 + 0.5) / per as f64,
                (py as f64 + 0.5) / per as f64,
            );
            let of_rock = (0..4).filter(|channel| rocks[*channel]);
            let rock: f64 = of_rock.map(|channel| weight(x, y, channel)).sum();
            let ground = if rocks[2] { 0.0 } else { weight(x, y, 2) };
            let height = map.sample(x, y);
            // Wobble over a few dozen squares, so bands bend rather than break up.
            let noise = fbm(x / 64.0, y / 64.0, 4, 3, 81);
            // The same layers as in the picture of rock.
            let strata = if rock > 0.0 {
                rough::relief(&rough::layer(x * SQUARE, y * SQUARE, height))
            } else {
                0.0
            };
            // A faint ripple across the ground, 6 elmos apart.
            let (wx, wz) = (x * SQUARE, y * SQUARE);
            let ripple =
                0.15 * (std::f64::consts::TAU * (0.8 * wx + 0.6 * wz) / 6.0 + 3.0 * noise).sin();
            stone[py * w + px] = (rock * strata) as f32;
            ripples[py * w + px] = (ground * ripple) as f32;
            alpha[py * w + px] = (0.8 * rock + 0.35 * ground).min(1.0) as f32;
        }
    }
    // A ledge can be narrower than a pixel, and is a hard step there, which BC3 cannot hold. The
    // ripple is as fine as that too, but so faint that it can.
    let stone = (0..3).fold(stone, |stone, _| softened(&stone, (w, h)));
    RgbaImage::from_fn(w as u32, h as u32, |x, y| {
        let (x, y) = (x as usize, y as usize);
        let rise = |of: &[f32]| {
            let at = |x: usize, y: usize| f64::from(of[y.min(h - 1) * w + x.min(w - 1)]);
            let dx = (at(x + 1, y) - at(x.saturating_sub(1), y)) / (2.0 * step);
            let dz = (at(x, y + 1) - at(x, y.saturating_sub(1))) / (2.0 * step);
            (dx, dz)
        };
        let ((dx, dz), (east, south)) = (rise(&stone), rise(&ripples));
        // For the same reason the steepest tilts are less steep. It hardly changes the others.
        let less = (1.0 + (dx * dx + dz * dz) / (STEEPEST * STEEPEST)).sqrt();
        let own = f64::from(alpha[y * w + x]);
        encode(-dx / less - east, -dz / less - south, own)
    })
}

/// The most that the layers of rock can lean a detail normal, as the rise over the run.
const STEEPEST: f64 = 0.7;

/// `values` of a picture of `w` by `h`, each mixed with those beside it.
fn softened(values: &[f32], (w, h): (usize, usize)) -> Vec<f32> {
    let along = |from: &[f32], step: usize, count: usize| -> Vec<f32> {
        let mixed = from.iter().enumerate().map(|(at, own)| {
            let place = at / step % count;
            let before = if place > 0 { from[at - step] } else { *own };
            let after = if place + 1 < count {
                from[at + step]
            } else {
                *own
            };
            0.25 * before + 0.5 * own + 0.25 * after
        });
        mixed.collect()
    };
    along(&along(values, 1, w), w, h)
}

/// The next mip level's size, and each of its pixels as the mean of the up to
/// four beneath it, turned into a pixel by `pixel`.
fn halve(img: &RgbaImage, pixel: impl Fn([f64; 4]) -> Rgba<u8>) -> RgbaImage {
    let (w, h) = ((img.width() / 2).max(1), (img.height() / 2).max(1));
    RgbaImage::from_fn(w, h, |x, y| {
        let mut sum = [0.0f64; 4];
        let mut n = 0.0;
        for (sx, sy) in [
            (2 * x, 2 * y),
            (2 * x + 1, 2 * y),
            (2 * x, 2 * y + 1),
            (2 * x + 1, 2 * y + 1),
        ] {
            if sx < img.width() && sy < img.height() {
                let p = img.get_pixel(sx, sy);
                for c in 0..4 {
                    sum[c] += f64::from(p[c]) / 255.0;
                }
                n += 1.0;
            }
        }
        pixel(sum.map(|s| s / n))
    })
}

/// The next level of a normal map: the mean, with the normal in RGB made unit
/// length again.
fn half(img: &RgbaImage) -> RgbaImage {
    halve(img, |v| {
        let (nx, ny, nz) = (v[0] * 2.0 - 1.0, v[1] * 2.0 - 1.0, v[2] * 2.0 - 1.0);
        if nz <= 1e-6 {
            return encode(0.0, 0.0, v[3]);
        }
        encode(nx / nz, ny / nz, v[3])
    })
}

/// The next level of any other picture: the plain mean.
pub(crate) fn half_plain(img: &RgbaImage) -> RgbaImage {
    halve(img, |v| Rgba(v.map(|c| (c * 255.0).round() as u8)))
}

/// Every level of a normal map from `img` down to 1 by 1.
#[cfg(test)]
pub fn mip_chain(img: &RgbaImage) -> Vec<RgbaImage> {
    let mut levels = vec![img.clone()];
    while levels
        .last()
        .is_some_and(|l| l.width() > 1 || l.height() > 1)
    {
        let next = half(levels.last().unwrap());
        levels.push(next);
    }
    levels
}

/// Flip one 16 byte DXT5 block top to bottom, as nv_dds does it: the four rows
/// of 12 bit alpha indexes (bytes 2 to 7) in reverse order, and the four colour
/// index bytes (12 to 15) end for end.
fn flip_block(block: &mut [u8]) {
    let mut bytes = [0u8; 8];
    bytes[..6].copy_from_slice(&block[2..8]);
    let bits = u64::from_le_bytes(bytes);
    let row = |i: u32| (bits >> (12 * i)) & 0xfff;
    let flipped = row(3) | row(2) << 12 | row(1) << 24 | row(0) << 36;
    block[2..8].copy_from_slice(&flipped.to_le_bytes()[..6]);
    block.swap(12, 15);
    block.swap(13, 14);
}

/// What nv_dds's `CDDSImage::flip` does to one compressed level of `w` by `h`,
/// which undoes itself when applied twice.
///
/// It counts only whole blocks (`w / 4` by `h / 4`), so it swaps the rows of
/// blocks pairwise and leaves a level under 8 rows alone, and the middle row
/// when the count is odd. Applying it to what the engine will apply it to
/// again gives the engine exactly the blocks that were compressed.
fn flip_level(level: &mut [u8], w: usize, h: usize) {
    let (xblocks, yblocks) = (w / 4, h / 4);
    let line = xblocks * BLOCK;
    for j in 0..yblocks / 2 {
        let (top, bottom) = (j * line, (yblocks - j - 1) * line);
        for at in [top, bottom] {
            for b in 0..xblocks {
                flip_block(&mut level[at + b * BLOCK..at + (b + 1) * BLOCK]);
            }
        }
        let (upper, lower) = level.split_at_mut(bottom);
        upper[top..top + line].swap_with_slice(&mut lower[..line]);
    }
}

/// Bytes in one BC3 block of 4 by 4 pixels.
const BLOCK: usize = 16;

/// A BC3 (DXT5) DDS of the normal map `img` with every mip level down to 1 by 1.
///
/// BC3 keeps the alpha channel as its own 8 bit gradient, which the shader
/// needs as the strength of the detail normal, and is a quarter the size of
/// BGRA. Recoil uploads the levels a DDS carries without building the rest, and
/// a texture with a short chain samples black, so the chain is always complete.
/// It also flips a DDS top to bottom as it loads it, so each level is flipped
/// here first (see [`flip_level`]) and the engine ends up with `img` the right
/// way up.
///
/// Colour is fitted with equal weights on red, green and blue, because they are
/// the three components of a direction rather than a picture, and alpha does not
/// weigh the colour, because where it is low the colour is still a real normal.
pub fn dds(img: &RgbaImage) -> Vec<u8> {
    bc3(img, half)
}

/// [`dds`] of a picture whose channels are not a direction, such as a splat
/// distribution or a specular map.
pub fn dds_picture(img: &RgbaImage) -> Vec<u8> {
    bc3(img, half_plain)
}

/// [`dds`] of a picture that comes with its own smaller levels. `next` answers the one below
/// the one it is given.
pub(crate) fn dds_with(img: &RgbaImage, next: impl Fn(&RgbaImage) -> RgbaImage) -> Vec<u8> {
    bc3(img, next)
}

/// The DDS of `img`, each level made from the one above by `next`. Only two
/// levels are held at once, because an author's image can be 1 GiB.
fn bc3(img: &RgbaImage, next: impl Fn(&RgbaImage) -> RgbaImage) -> Vec<u8> {
    const CAPS: u32 = 0x1;
    const HEIGHT: u32 = 0x2;
    const WIDTH: u32 = 0x4;
    const PIXELFORMAT: u32 = 0x1000;
    const MIPMAPCOUNT: u32 = 0x2_0000;
    const LINEARSIZE: u32 = 0x8_0000;
    const FOURCC: u32 = 0x4;
    const TEXTURE: u32 = 0x1000;
    const COMPLEX: u32 = 0x8;
    const MIPMAP: u32 = 0x40_0000;

    let format = texpresso::Format::Bc3;
    let params = texpresso::Params {
        algorithm: texpresso::Algorithm::ClusterFit,
        weights: texpresso::COLOUR_WEIGHTS_UNIFORM,
        weigh_colour_by_alpha: false,
    };
    let levels = u32::BITS - img.width().max(img.height()).leading_zeros();
    let mut header = [0u32; 31];
    header[0] = 124;
    header[1] = CAPS | HEIGHT | WIDTH | PIXELFORMAT | MIPMAPCOUNT | LINEARSIZE;
    header[2] = img.height();
    header[3] = img.width();
    header[4] = format.compressed_size(img.width() as usize, img.height() as usize) as u32;
    header[6] = levels;
    // Pixel format, at word 18.
    header[18] = 32;
    header[19] = FOURCC;
    header[20] = u32::from_le_bytes(*b"DXT5");
    header[26] = TEXTURE | COMPLEX | MIPMAP;

    let mut out = Vec::with_capacity(128 + header[4] as usize * 4 / 3 + 64);
    out.extend_from_slice(b"DDS ");
    for word in header {
        out.extend_from_slice(&word.to_le_bytes());
    }
    let mut level = Cow::Borrowed(img);
    for i in 0..levels {
        if i > 0 {
            level = Cow::Owned(next(&level));
        }
        let (w, h) = (level.width() as usize, level.height() as usize);
        // Each block of 4 by 4 pixels is packed by itself.
        let parts = bands(h.div_ceil(4), |rows| {
            let (first, end) = (rows.start * 4, (rows.end * 4).min(h));
            let mut blocks = vec![0u8; format.compressed_size(w, end - first)];
            let pixels = &level.as_raw()[first * w * 4..end * w * 4];
            format.compress(pixels, w, end - first, params, &mut blocks);
            blocks
        });
        let mut blocks = parts.concat();
        flip_level(&mut blocks, w, h);
        out.extend_from_slice(&blocks);
    }
    out
}

// ---------------------------------------------------------------------------
// Writing it all into a map.

/// What [`write_splats`] wrote.
#[derive(Debug)]
pub struct SplatsWritten {
    pub files: Vec<PathBuf>,
    pub mapinfo_changed: bool,
}

/// The `resources` keys this step owns.
const OWNED_KEYS: [&str; 6] = [
    "splatDistrTex",
    "splatDetailNormalTex1",
    "splatDetailNormalTex2",
    "splatDetailNormalTex3",
    "splatDetailNormalTex4",
    "detailNormalTex",
];

/// A file name this step writes a detail texture under.
fn is_our_texture(name: &str) -> bool {
    name.starts_with(OWN_DNTS) || Dnts::ALL.iter().any(|k| name == k.file())
}

/// A name this step writes, so a second run replaces its own files.
fn is_ours(name: &str) -> bool {
    let name = name.trim();
    name.is_empty()
        || WHOLE_MAP_FILES.iter().any(|f| name.eq_ignore_ascii_case(f))
        || is_our_texture(&name.to_ascii_lowercase())
}

/// The names this step writes its whole map images under.
const WHOLE_MAP_FILES: [&str; 5] = [
    DISTRIBUTION,
    DETAIL_NORMALS,
    OWN_DISTRIBUTION,
    OWN_NORMALS,
    OWN_SPECULAR,
];

/// The `resources` table of the `mapinfo.lua` source `src`, read by key
/// whatever its case.
struct Resources(Option<serde_json::Value>);

fn field<'a>(v: &'a serde_json::Value, name: &str) -> Option<&'a serde_json::Value> {
    v.as_object()?
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case(name))
        .map(|(_, v)| v)
}

impl Resources {
    fn read(dir: &Path, src: &str) -> Result<Self, String> {
        let value = SpringLua::new(dir)
            .and_then(|lua| {
                lua.eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua")
            })
            .map_err(|e| format!("could not evaluate mapinfo.lua: {e}"))?;
        Ok(Resources(field(&value, "resources").cloned()))
    }

    fn name(&self, key: &str) -> Option<&str> {
        field(self.0.as_ref()?, key)?.as_str()
    }

    /// Every splat texture the file names.
    fn splats(&self) -> Vec<String> {
        let mut named: Vec<&str> = OWNED_KEYS.iter().filter_map(|k| self.name(k)).collect();
        // The table form wins over the numbered keys in the engine.
        match self
            .0
            .as_ref()
            .and_then(|r| field(r, "splatDetailNormalTex"))
        {
            Some(serde_json::Value::Array(list)) => {
                named.extend(list.iter().filter_map(|v| v.as_str()));
            }
            Some(serde_json::Value::Object(map)) => {
                named.extend(map.values().filter_map(|v| v.as_str()));
            }
            _ => {}
        }
        named.into_iter().map(String::from).collect()
    }

    /// The splat textures this step did not write, which it never replaces.
    fn foreign(&self) -> Vec<String> {
        self.splats().into_iter().filter(|n| !is_ours(n)).collect()
    }
}

/// The splat textures the `mapinfo.lua` in `dir` names that are the map's own,
/// empty when there is no file or it will not evaluate.
pub fn foreign_splats(dir: &Path) -> Vec<String> {
    std::fs::read_to_string(dir.join("mapinfo.lua"))
        .ok()
        .and_then(|src| Resources::read(dir, &src).ok())
        .map(|r| r.foreign())
        .unwrap_or_default()
}

/// The keys of `resources` whose picture is stretched over the whole map.
const WHOLE_MAP_KEYS: [&str; 6] = [
    "splatDistrTex",
    "detailNormalTex",
    "specularTex",
    "lightEmissionTex",
    "skyReflectModTex",
    "grassShadingTex",
];

/// What the `mapinfo.lua` in `dir` has over the whole map: the author's own pictures, each
/// with its key, and whether there are any that Write ground detail wrote.
pub fn whole_map_pictures(dir: &Path) -> (Vec<String>, bool) {
    let read = std::fs::read_to_string(dir.join("mapinfo.lua"))
        .ok()
        .and_then(|src| Resources::read(dir, &src).ok());
    let Some(resources) = read else {
        return (Vec::new(), false);
    };
    // Compile makes its own again for the map as it is then. A decompiled map has one that
    // nothing makes again.
    let makes_shine = archive_root(dir).join(crate::shine::RECORD_FILE).is_file();
    let named = WHOLE_MAP_KEYS.iter().filter_map(|key| {
        let name = resources.name(key)?.trim();
        let is_shine = makes_shine && name.eq_ignore_ascii_case(crate::shine::SHINE_FILE);
        (!name.is_empty() && !is_shine).then_some((key, name))
    });
    let (ours, foreign): (Vec<_>, Vec<_>) = named.partition(|(_, name)| is_ours(name));
    let foreign = foreign
        .iter()
        .map(|(key, name)| format!("{name} (resources.{key})"))
        .collect();
    (foreign, !ours.is_empty())
}

/// The pixel size of the image at `path`, read from its header.
fn dimensions(path: &Path) -> Result<(u32, u32), String> {
    let could_not = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", path.display());
    if extension(path) == "dds" {
        let mut head = [0u8; 20];
        std::fs::File::open(path)
            .and_then(|mut f| f.read_exact(&mut head))
            .map_err(|e| could_not(&e))?;
        let word = |at: usize| u32::from_le_bytes(head[at..at + 4].try_into().unwrap());
        return Ok((word(16), word(12)));
    }
    image::ImageReader::open(path)
        .and_then(|r| r.with_guessed_format())
        .map_err(|e| could_not(&e))?
        .into_dimensions()
        .map_err(|e| could_not(&e))
}

/// The DDS of the author's `path` at the size `shrink` asks for.
fn own_dds(path: &Path, shrink: Shrink, what: OwnImage) -> Result<Vec<u8>, String> {
    let mut img = crate::open_source(path)?.into_rgba8();
    let by = match shrink {
        Shrink::Full => 1,
        Shrink::Half => 2,
        Shrink::Quarter => 4,
    };
    if by > 1 {
        let (w, h) = ((img.width() / by).max(1), (img.height() / by).max(1));
        img = image::imageops::thumbnail(&img, w, h);
    }
    Ok(match what {
        OwnImage::DetailNormals => dds(&img),
        OwnImage::Distribution | OwnImage::Specular => dds_picture(&img),
    })
}

fn name_path(path: &[&str]) -> Vec<Key> {
    path.iter().map(|s| Key::Name((*s).into())).collect()
}

/// The `mapinfo.lua` entries naming the four detail textures `files`, tiled and
/// weighed as `choices` says, with the `distribution` and `normals` files.
fn splat_edits(
    files: &[String],
    choices: &Choices,
    distribution: &str,
    normals: &str,
) -> Vec<(Vec<Key>, Val)> {
    let str = |s: &str| Val::Str(s.into());
    let mut out = vec![(
        name_path(&["resources", "splatDistrTex"]),
        str(distribution),
    )];
    for (i, file) in files.iter().enumerate() {
        out.push((
            name_path(&["resources", &format!("splatDetailNormalTex{}", i + 1)]),
            str(file),
        ));
    }
    out.push((
        name_path(&["resources", "splatDetailNormalDiffuseAlpha"]),
        Val::Bool(true),
    ));
    out.push((name_path(&["resources", "detailNormalTex"]), str(normals)));
    out.push((
        name_path(&["splats", "texScales"]),
        Val::Array(choices.layers.iter().map(|l| 1.0 / l.tile_size).collect()),
    ));
    out.push((
        name_path(&["splats", "texMults"]),
        Val::Array(choices.layers.iter().map(|l| l.strength).collect()),
    ));
    out
}

/// Beside the map's folders while what [`write_splats`] wrote is for a map with rooms. It has the
/// hash of the relief and of what that was made from.
pub(crate) const ROOMS_RECORD: &str = "coilbox-rooms-detail.txt";

/// Takes away what [`write_splats`] wrote for a map that had rooms and has none now, with its
/// names in the `mapinfo.lua` that is in `dir`. Its seams would stay on the land.
///
/// # Errors
///
/// Says which file cannot be read, changed or removed.
pub(crate) fn forget_rooms(dir: &Path) -> Result<(), String> {
    let project = archive_root(dir);
    let record = project.join(ROOMS_RECORD);
    if !record.is_file() {
        return Ok(());
    }
    // Those of the author's own pictures stay.
    let mut ours: Vec<String> = Dnts::ALL.map(Dnts::file).into();
    ours.extend([DISTRIBUTION, DETAIL_NORMALS].map(String::from));
    let info = dir.join("mapinfo.lua");
    project_files::refuse_way_out(project, &info)?;
    if info.is_file() {
        let src = std::fs::read_to_string(&info)
            .map_err(|e| format!("could not read {}: {e}", info.display()))?;
        let resources = Resources::read(dir, &src)?;
        let mut after = src.clone();
        let made = |name: &str| ours.iter().any(|own| name.eq_ignore_ascii_case(own));
        let mut keys = Vec::new();
        for key in OWNED_KEYS {
            if resources.name(key).is_some_and(made) {
                keys.push(["resources", key]);
            }
        }
        if !keys.is_empty() {
            keys.push(["resources", "splatDetailNormalDiffuseAlpha"]);
            keys.extend(["texScales", "texMults"].map(|key| ["splats", key]));
        }
        for key in keys {
            after = crate::luapatch::remove(&after, &name_path(&key))?;
        }
        if after != src {
            project_files::write(project, &info, after)?;
        }
    }
    let maps = crate::archive::maps_dir(dir);
    for name in ours {
        let path = maps.join(name);
        if path.is_file() {
            project_files::remove(project, &path)?;
        }
    }
    project_files::remove(project, &record)
}

/// Generate the splat detail for the map compiled as `<dir>/<suffix>.smf` and
/// name it in `<dir>/mapinfo.lua`. `texture` is the diffuse texture the ground
/// type is picked from, grass when there is none or it cannot be read. `cache`
/// holds the DNTS textures between runs. `progress` hears of each of the
/// author's images before it is converted. `over` is what the map was compiled with that has
/// ground detail of its own. The author's own distribution replaces all of that.
pub fn write_splats(
    dir: &Path,
    suffix: &str,
    texture: Option<&Path>,
    cache: &Path,
    choices: &Choices,
    over: Over,
    progress: &dyn Fn(Converting),
) -> Result<SplatsWritten, String> {
    if let Some(l) = choices.layers.iter().find(|l| {
        !(l.tile_size.is_finite()
            && l.tile_size > 0.0
            && l.strength.is_finite()
            && l.strength >= 0.0)
    }) {
        return Err(format!(
            "a tile size must be above 0 and a strength 0 or more, not {} and {}",
            l.tile_size, l.strength
        ));
    }
    let suffix = suffix.trim();
    let info = dir.join("mapinfo.lua");
    let project = archive_root(dir);
    // Its text would otherwise be copied into the map.
    project_files::refuse_way_out(project, &info)?;
    let src = std::fs::read_to_string(&info).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            format!("{} is not there. Write mapinfo.lua first.", info.display())
        }
        _ => format!("could not read {}: {e}", info.display()),
    })?;
    let resources = Resources::read(dir, &src)?;
    let foreign = resources.foreign();
    if !foreign.is_empty() {
        return Err(format!(
            "mapinfo.lua already names its own splat textures ({}), so nothing was written",
            foreign.join(", ")
        ));
    }
    let smf_path = dir.join(format!("{suffix}.smf"));
    if !smf_path.is_file() {
        return Err(format!(
            "{} is not there. Compile the map first.",
            smf_path.display()
        ));
    }
    let map = read_heights(&smf_path)?;
    let ground = ground_for(texture, over.materials);
    let rooms = over.rooms;
    // An author who chose textures or a distribution of their own keeps them, and the rooms then
    // have relief alone.
    let is_own = choices.distribution.path().is_some()
        || (0..4).any(|n| choices.layers[n].texture != Choices::default().layers[n].texture);
    let of_rooms = rooms.filter(|_| !is_own);
    let mut choices = choices.clone();
    if let Some(rooms) = of_rooms {
        for (layer, texture) in choices.layers.iter_mut().zip(textures::sources(rooms)) {
            layer.texture = texture;
        }
    }
    let choices = &choices;
    let over = Over {
        rooms: of_rooms,
        ..over
    };

    // The four names, and where each file that goes under one comes from. An
    // author's file is checked before anything is written.
    let mut names = Vec::new();
    let mut copies: Vec<(String, PathBuf)> = Vec::new();
    for (i, layer) in choices.layers.iter().enumerate() {
        let (name, from) = match layer.texture.dnts(ground) {
            Some(kind) => (kind.file(), cached_dnts(kind, cache)?),
            None => {
                let from = PathBuf::from(&layer.file);
                if layer.file.trim().is_empty() {
                    return Err(format!("choose a file for detail texture {}", i + 1));
                }
                own_dnts(&from)?;
                (own_name(&format!("{OWN_DNTS}{}_", i + 1), &from)?, from)
            }
        };
        if !copies.iter().any(|(n, _)| *n == name) {
            copies.push((name.clone(), from));
        }
        names.push(name);
    }
    let close_up = match choices.close_up.trim() {
        "" => None,
        _ => {
            let from = PathBuf::from(&choices.close_up);
            own_picture(&from)?;
            let name = own_name(OWN_CLOSE_UP, &from)?;
            copies.push((name.clone(), from));
            Some(name)
        }
    };

    // The author's whole map images, each checked before anything is written.
    let own: Vec<(OwnImage, &str, PathBuf, Shrink)> = [
        (
            OwnImage::Distribution,
            OWN_DISTRIBUTION,
            &choices.distribution,
        ),
        (
            OwnImage::DetailNormals,
            OWN_NORMALS,
            &choices.detail_normals,
        ),
        (OwnImage::Specular, OWN_SPECULAR, &choices.specular),
    ]
    .into_iter()
    .filter_map(|(what, name, p)| p.path().map(|from| (what, name, from, p.shrink)))
    .collect();
    for (_, _, from, _) in &own {
        let (w, h) = dimensions(from)?;
        if w.max(h) > OWN_IMAGE_MAX {
            return Err(format!(
                "{} is {w} by {h} pixels. The most an image here can be is {OWN_IMAGE_MAX} pixels on a side.",
                from.display()
            ));
        }
    }
    let has = |what| own.iter().any(|(w, ..)| *w == what);
    let distribution_name = if has(OwnImage::Distribution) {
        OWN_DISTRIBUTION
    } else {
        DISTRIBUTION
    };
    let normals_name = if has(OwnImage::DetailNormals) {
        OWN_NORMALS
    } else {
        DETAIL_NORMALS
    };

    let mut after = src.clone();
    for (path, val) in splat_edits(&names, choices, distribution_name, normals_name) {
        after = apply(&after, &path, &val, Mode::Set)?;
    }
    let specular = name_path(&["resources", "specularTex"]);
    let old_specular = resources
        .name("specularTex")
        .filter(|n| n.eq_ignore_ascii_case(OWN_SPECULAR));
    if has(OwnImage::Specular) {
        after = apply(&after, &specular, &Val::Str(OWN_SPECULAR.into()), Mode::Set)?;
    } else if old_specular.is_some() {
        // A specular map of the map's own stays named.
        after = crate::luapatch::remove(&after, &specular)?;
    }
    let detail = name_path(&["resources", "detailTex"]);
    let old_close_up = resources
        .name("detailTex")
        .filter(|n| n.starts_with(OWN_CLOSE_UP));
    match &close_up {
        Some(name) => after = apply(&after, &detail, &Val::Str(name.clone()), Mode::Set)?,
        // Only coilbox's own copy is taken out again.
        None if old_close_up.is_some() => after = crate::luapatch::remove(&after, &detail)?,
        None => {}
    }

    // Generated only for what the author has not given.
    let over = if has(OwnImage::Distribution) {
        Over::default()
    } else {
        over
    };
    let dist = (!has(OwnImage::Distribution) || !has(OwnImage::DetailNormals))
        .then(|| distribution(&map, over))
        .transpose()?;
    let maps = crate::archive::maps_dir(dir);
    // Also when there is nothing to write, because textures are deleted from it below.
    project_files::make_folder(project, &maps)?;

    let record = project.join(ROOMS_RECORD);
    let mut relief = None;

    // Everything is written aside first, so a failure leaves the map as it was.
    let mut aside = Aside::default();
    let mut files = Vec::new();
    let mut place = |name: &str| {
        let path = maps.join(name);
        files.push(path.clone());
        path
    };
    if let Some(mut dist) = dist {
        let rocks = rocks(choices.layers.each_ref().map(|layer| layer.texture));
        let normals = (!has(OwnImage::DetailNormals)).then(|| {
            let land = detail_normals(&map, &dist, detail_density(&map), rocks);
            let size = ((map.w as u32 - 1) * PIXEL, (map.h as u32 - 1) * PIXEL);
            let Some(rooms) = rooms else {
                return Some(dds(&land));
            };
            let from = textures::relief_from(rooms, size, &land);
            let last = Record::read(&record).filter(|last| {
                last.from.as_ref() == Some(&from)
                    && is_as_written(&maps.join(DETAIL_NORMALS), &last.texture)
            });
            if last.is_some() {
                relief = last;
                return None;
            }
            let bytes = dds(&textures::relief(rooms, size, &land));
            relief = Some(Record {
                texture: tile_look::hash(&bytes),
                from: Some(from),
            });
            Some(bytes)
        });
        thin_on_steep(&mut dist, &map, rocks);
        if !has(OwnImage::Distribution) {
            aside.picture(project, &place(DISTRIBUTION), &dist.into())?;
        }
        if let Some(normals) = normals {
            let path = place(DETAIL_NORMALS);
            // Without any, the relief that is there is that of the same rooms.
            if let Some(normals) = normals {
                aside.write(project, &path, &normals)?;
            }
        }
    }
    // One at a time, because each can take gigabytes while it converts.
    for (i, (what, name, from, shrink)) in own.iter().enumerate() {
        progress(Converting {
            image: *what,
            index: i + 1,
            total: own.len(),
        });
        aside.write(project, &place(name), &own_dds(from, *shrink, *what)?)?;
    }
    for (name, from) in &copies {
        aside.copy(project, from, &place(name))?;
    }
    if after != src {
        aside.write(project, &info, after.as_bytes())?;
    }
    if rooms.is_some() {
        let Record { texture, from } = relief.unwrap_or_default();
        let lines = format!("{texture}\n{}\n", from.unwrap_or_default());
        aside.write(project, &record, lines.as_bytes())?;
    }
    aside.put_in_place()?;
    if rooms.is_none() && record.is_file() {
        project_files::remove(project, &record)?;
    }
    // The textures an earlier run copied in and this one no longer names would
    // still be packaged.
    let dropped = resources
        .splats()
        .into_iter()
        .filter(|n| is_our_texture(n) && !names.contains(n))
        .chain(
            old_close_up
                .filter(|n| close_up.as_deref() != Some(*n))
                .map(String::from),
        );
    for name in dropped {
        if !name.contains(['/', '\\']) {
            let _ = std::fs::remove_file(maps.join(name));
        }
    }
    // A generated image the author has replaced, or one made from a field since
    // cleared, would still be packaged. A file the author chose as a source
    // stays, wherever it is.
    let chosen: Vec<PathBuf> = own
        .iter()
        .filter_map(|(_, _, from, _)| from.canonicalize().ok())
        .collect();
    for name in WHOLE_MAP_FILES {
        let path = maps.join(name);
        let written = files.contains(&path);
        let source = path.canonicalize().is_ok_and(|p| chosen.contains(&p));
        if !written && !source {
            let _ = std::fs::remove_file(path);
        }
    }
    Ok(SplatsWritten {
        files,
        mapinfo_changed: after != src,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        crate::test_dir::temp_dir(&format!("coilbox-splat-{tag}-"))
    }

    /// Mean absolute difference per channel between two columns (or rows).
    fn diff(img: &RgbaImage, a: (u32, u32), b: (u32, u32), along_x: bool) -> f64 {
        let n = if along_x { img.height() } else { img.width() };
        let mut total = 0.0;
        for i in 0..n {
            let (pa, pb) = if along_x {
                (img.get_pixel(a.0, i), img.get_pixel(b.0, i))
            } else {
                (img.get_pixel(i, a.1), img.get_pixel(i, b.1))
            };
            for c in 0..4 {
                total += (f64::from(pa[c]) - f64::from(pb[c])).abs();
            }
        }
        total / f64::from(n * 4)
    }

    #[test]
    fn every_detail_texture_tiles_without_a_seam() {
        for kind in Dnts::ALL {
            let img = dnts(kind, 64);
            let last = img.width() - 1;
            // Across the wrap, the step from the last column to the first is no
            // bigger than the steps between neighbours inside the tile.
            let inside: f64 = (0..last)
                .map(|x| diff(&img, (x, 0), (x + 1, 0), true))
                .sum::<f64>()
                / f64::from(last);
            let seam_x = diff(&img, (last, 0), (0, 0), true);
            let inside_y: f64 = (0..last)
                .map(|y| diff(&img, (0, y), (0, y + 1), false))
                .sum::<f64>()
                / f64::from(last);
            let seam_y = diff(&img, (0, last), (0, 0), false);
            assert!(
                seam_x <= inside * 1.6 + 1.0,
                "{kind:?} x seam {seam_x} vs {inside}"
            );
            assert!(
                seam_y <= inside_y * 1.6 + 1.0,
                "{kind:?} y seam {seam_y} vs {inside_y}"
            );
        }
    }

    #[test]
    fn the_surfaces_repeat_exactly_one_tile_on() {
        for kind in Dnts::ALL {
            for (u, v) in [(0.0, 0.3), (0.37, 0.0), (0.999, 0.5)] {
                let here = surface(kind, u, v);
                let there = surface(kind, u + 1.0, v + 1.0);
                assert!((here.0 - there.0).abs() < 1e-9, "{kind:?} at {u},{v}");
                assert!((here.1 - there.1).abs() < 1e-9, "{kind:?} at {u},{v}");
            }
        }
    }

    #[test]
    fn detail_textures_are_not_flat() {
        for kind in Dnts::ALL {
            let img = dnts(kind, 64);
            let reds: Vec<u8> = img.pixels().map(|p| p[0]).collect();
            let spread = reds.iter().max().unwrap() - reds.iter().min().unwrap();
            assert!(spread > 8, "{kind:?} red spread {spread}");
        }
    }

    /// The strongest wave in the light on `kind` that is at least a sixth of the tile long, under
    /// a low sun from the west or the north, in steps of 1/255.
    fn strongest_wide_wave(kind: Dnts) -> f64 {
        let n = 128;
        let img = dnts(kind, n);
        let lit = |x, y, side: usize| {
            let part = |c| f64::from(img.get_pixel(x, y)[c]) / 127.5 - 1.0;
            0.5 * (0.7 * part(side) + 0.7 * part(2)) + part(3)
        };
        let tau = std::f64::consts::TAU / f64::from(n);
        let mut most = 0.0f64;
        for side in [0, 1] {
            for (kx, ky) in (0..=6).flat_map(|kx| (-6..=6).map(move |ky| (kx, ky))) {
                if (kx, ky) == (0, 0) {
                    continue;
                }
                let (mut re, mut im) = (0.0, 0.0);
                for (x, y) in (0..n).flat_map(|y| (0..n).map(move |x| (x, y))) {
                    let at = tau * f64::from(kx * x as i32 + ky * y as i32);
                    re += lit(x, y, side) * at.cos();
                    im += lit(x, y, side) * at.sin();
                }
                most = most.max(2.0 * re.hypot(im) / f64::from(n * n));
            }
        }
        most * 255.0
    }

    #[test]
    fn wide_ground_has_no_shape_that_shows_the_tiles() {
        for kind in [Dnts::Grass, Dnts::Sand, Dnts::Snow, Dnts::Shore] {
            // A step of 1 is the smallest change of colour on a screen.
            let wave = strongest_wide_wave(kind);
            assert!(wave < 1.0, "{kind:?} {wave}");
        }
    }

    /// A map `w` by `h` squares whose heights come from `f(x, y)` in squares.
    fn map(w: usize, h: usize, f: impl Fn(f64, f64) -> f64) -> Heights {
        let mut elmos = Vec::new();
        for y in 0..=h {
            for x in 0..=w {
                elmos.push(f(x as f64, y as f64));
            }
        }
        Heights {
            w: w + 1,
            h: h + 1,
            elmos,
        }
    }

    #[test]
    fn the_four_weights_always_sum_to_one() {
        // Hills, a cliff and a shoreline in one map.
        let m = map(64, 64, |x, y| {
            let cliff = if x > 40.0 { 300.0 } else { 0.0 };
            -40.0 + 2.0 * y + 30.0 * (x / 5.0).sin() + cliff
        });
        let img = distribution(&m, Over::default()).unwrap();
        assert_eq!((img.width(), img.height()), (64, 64));
        for p in img.pixels() {
            let sum: u32 = p.0.iter().map(|&c| u32::from(c)).sum();
            assert_eq!(sum, 255, "{:?}", p.0);
        }
    }

    #[test]
    fn steep_ground_is_rock_low_ground_is_shore_and_flat_land_is_ground() {
        // A slope of 1 in 1 down the middle columns, flat land at 200 elmos and
        // flat land at 5 elmos.
        let m = map(64, 32, |x, _| match x {
            x if x < 20.0 => 200.0,
            x if x < 40.0 => 200.0 - (x - 20.0) * SQUARE,
            _ => 5.0,
        });
        let img = distribution(&m, Over::default()).unwrap();
        let at = |x: u32| img.get_pixel(x, 16).0;
        assert!(at(30)[0] > 200, "slope {:?}", at(30));
        assert!(at(55)[3] > 200, "shore {:?}", at(55));
        assert!(at(8)[2] > 200, "plateau {:?}", at(8));
    }

    #[test]
    fn quantised_weights_sum_to_255() {
        for w in [
            [0.25; 4],
            [1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0, 0.0],
            [0.999, 0.001, 0.0, 0.0],
            [0.1, 0.2, 0.3, 0.4],
        ] {
            assert_eq!(
                quantise(w, 255).iter().map(|&b| u32::from(b)).sum::<u32>(),
                255,
                "{w:?}"
            );
        }
    }

    #[test]
    fn the_ground_suits_the_diffuse_colour() {
        assert_eq!(pick_ground([0.3, 0.5, 0.2]), Dnts::Grass);
        assert_eq!(pick_ground([0.6, 0.5, 0.3]), Dnts::Sand);
        assert_eq!(pick_ground([0.85, 0.87, 0.9]), Dnts::Snow);
        assert_eq!(pick_ground([0.4, 0.4, 0.42]), Dnts::Sand);
    }

    #[test]
    fn the_ground_suits_the_material_that_covers_the_map() {
        use crate::materials::{add_built_in, Kind};
        let dir = temp_dir("splat-cover-ground");
        let grey = dir.join("texture.png");
        RgbaImage::from_pixel(8, 8, Rgba([90, 90, 90, 255]))
            .save(&grey)
            .unwrap();
        let ground = |kind| {
            let picture = add_built_in(&dir, kind).unwrap().picture;
            let all = serde_json::json!({
                "folder": dir,
                "cover": "own",
                "list": [{ "id": "own", "picture": picture, "tileSize": 512, "angle": 0 }],
            });
            let all = serde_json::from_value(all).unwrap();
            ground_for(Some(&grey), Some(&all))
        };
        assert_eq!(ground(Kind::Grass), Dnts::Grass);
        assert_eq!(ground(Kind::Sand), Dnts::Sand);
        assert_eq!(ground(Kind::Snow), Dnts::Snow);
        assert_eq!(ground_for(Some(&grey), None), Dnts::Sand);
    }

    #[test]
    fn a_cover_with_no_detail_leaves_the_ground_bare() {
        let m = map(16, 16, |x, _| x * SQUARE);
        let all = serde_json::json!({
            "folder": "", "cover": "own",
            "list": [{ "id": "own", "picture": "own.png", "tileSize": 512, "angle": 0,
                       "detail": "none" }],
        });
        let all: GroundMaterials = serde_json::from_value(all).unwrap();
        let over = Over {
            materials: Some(&all),
            ..Over::default()
        };
        let img = distribution(&m, over).unwrap();
        assert!(img.pixels().all(|pixel| pixel.0 == [0; 4]));
    }

    /// `CDDSImage::flip_blocks_dxtc5` on one 16 byte DXT5 block, written out the
    /// way nv_dds does it: alpha indexes unpacked to a 4 by 4 grid and packed
    /// back bottom row first, then the four colour index bytes swapped end for end.
    fn nv_dds_flip_block(block: &mut [u8]) {
        let mut grid = [[0u8; 4]; 4];
        for (first, rows) in [(2, 0..2), (5, 2..4)] {
            let mut bits =
                u32::from_le_bytes([block[first], block[first + 1], block[first + 2], 0]);
            for row in rows {
                for cell in &mut grid[row] {
                    *cell = (bits & 7) as u8;
                    bits >>= 3;
                }
            }
        }
        for (first, upper, lower) in [(2, 3, 2), (5, 1, 0)] {
            let mut bits = 0u32;
            for (c, (up, low)) in grid[upper].iter().zip(&grid[lower]).enumerate() {
                bits |= u32::from(*up) << (3 * c);
                bits |= u32::from(*low) << (12 + 3 * c);
            }
            block[first..first + 3].copy_from_slice(&bits.to_le_bytes()[..3]);
        }
        block.swap(12, 15);
        block.swap(13, 14);
    }

    /// `CDDSImage::flip` on one compressed level, with its quirks: only whole
    /// blocks count (`width / 4` by `height / 4`), so a level under 8 rows is
    /// left alone, and so is the middle row of blocks when the count is odd.
    fn nv_dds_flip(level: &mut [u8], w: usize, h: usize) {
        let (xblocks, yblocks) = (w / 4, h / 4);
        let line = xblocks * 16;
        for j in 0..yblocks / 2 {
            let (top, bottom) = (j * line, (yblocks - j - 1) * line);
            for at in [top, bottom] {
                for b in 0..xblocks {
                    nv_dds_flip_block(&mut level[at + b * 16..at + b * 16 + 16]);
                }
            }
            for i in 0..line {
                level.swap(top + i, bottom + i);
            }
        }
    }

    /// The levels of a DDS this module wrote, read the way nv_dds reads them:
    /// each level's blocks flipped as it loads, then decoded.
    pub(crate) fn load_like_the_engine(bytes: &[u8]) -> (u32, Vec<RgbaImage>) {
        let word = |i: usize| u32::from_le_bytes(bytes[4 + i * 4..8 + i * 4].try_into().unwrap());
        assert_eq!(&bytes[..4], b"DDS ");
        assert_eq!(
            word(19),
            0x4,
            "the pixel format must be a four character code"
        );
        assert_eq!(word(20), u32::from_le_bytes(*b"DXT5"));
        let (mut h, mut w, count) = (word(2) as usize, word(3) as usize, word(6));
        let mut at = 128;
        let mut levels = Vec::new();
        for _ in 0..count {
            // `size_dxtc`.
            let len = w.div_ceil(4) * h.div_ceil(4) * 16;
            let mut raw = bytes[at..at + len].to_vec();
            at += len;
            nv_dds_flip(&mut raw, w, h);
            let mut rgba = vec![0u8; w * h * 4];
            texpresso::Format::Bc3.decompress(&raw, w, h, &mut rgba);
            levels.push(RgbaImage::from_raw(w as u32, h as u32, rgba).unwrap());
            w = (w / 2).max(1);
            h = (h / 2).max(1);
        }
        assert_eq!(
            at,
            bytes.len(),
            "the file holds exactly the levels it declares"
        );
        (count, levels)
    }

    /// The largest difference in any channel, and the mean difference over
    /// every channel of every pixel.
    fn error(a: &RgbaImage, b: &RgbaImage) -> (u8, f64) {
        assert_eq!(a.dimensions(), b.dimensions());
        let (mut worst, mut sum) = (0u8, 0u64);
        for (p, q) in a.pixels().zip(b.pixels()) {
            for c in 0..4 {
                let d = p[c].abs_diff(q[c]);
                worst = worst.max(d);
                sum += u64::from(d);
            }
        }
        (worst, sum as f64 / (a.as_raw().len() as f64))
    }

    #[test]
    fn the_dds_is_dxt5() {
        let bytes = dds(&RgbaImage::from_pixel(64, 32, Rgba([128, 128, 255, 200])));
        let word = |i: usize| u32::from_le_bytes(bytes[4 + i * 4..8 + i * 4].try_into().unwrap());
        assert_eq!(word(0), 124);
        assert_eq!(
            word(1) & 0xa_1007,
            0xa_1007,
            "caps, height, width, pixel format, mip count, linear size"
        );
        assert_eq!((word(2), word(3)), (32, 64));
        assert_eq!(word(19), 0x4, "DDPF_FOURCC");
        assert_eq!(&bytes[4 + 20 * 4..8 + 20 * 4], b"DXT5");
        assert_eq!(word(26) & 0x40_1008, 0x40_1008, "texture, complex, mipmap");
    }

    #[test]
    fn the_dds_is_a_quarter_of_the_uncompressed_size() {
        // BC3 spends 16 bytes on 16 pixels where BGRA spends 64.
        let img = RgbaImage::from_pixel(256, 128, Rgba([128, 128, 255, 200]));
        let bytes = dds(&img);
        let linear = u32::from_le_bytes(bytes[20..24].try_into().unwrap());
        assert_eq!(linear, 256 * 128);
        let levels: usize = mip_chain(&img)
            .iter()
            .map(|l| (l.width() as usize).div_ceil(4) * (l.height() as usize).div_ceil(4) * 16)
            .sum();
        assert_eq!(bytes.len(), 128 + levels);
    }

    #[test]
    fn the_dds_mip_chain_reaches_one_by_one() {
        for (w, h) in [(64, 64), (96, 40), (1, 1)] {
            let img = RgbaImage::from_pixel(w, h, Rgba([128, 128, 255, 200]));
            let (count, levels) = load_like_the_engine(&dds(&img));
            let expected = 32 - w.max(h).leading_zeros();
            assert_eq!(count, expected, "{w}x{h}");
            let last = levels.last().unwrap();
            assert_eq!((last.width(), last.height()), (1, 1));
        }
    }

    #[test]
    fn the_engine_reads_the_dds_the_right_way_up() {
        // A picture whose top half has a different green from its bottom half.
        let img = RgbaImage::from_fn(8, 8, |_, y| {
            Rgba([128, if y < 4 { 200 } else { 50 }, 220, 255])
        });
        let bytes = dds(&img);
        // As stored, the first block row is the picture's bottom half.
        let first = texpresso::Format::Bc3.decompress_block(&bytes[128..144]);
        assert!(first.iter().all(|p| p[1].abs_diff(50) <= 4), "{first:?}");
        let (_, levels) = load_like_the_engine(&bytes);
        let (worst, _) = error(&levels[0], &img);
        assert!(worst <= 4, "worst error {worst}");
    }

    #[test]
    fn the_engine_flips_every_level_back_whatever_its_size() {
        // 80 by 80 halves to 40, 20, 10, 5, 2, 1: sizes where nv_dds counts
        // whole blocks only and leaves some rows alone.
        let img = RgbaImage::from_fn(80, 80, |_, y| {
            Rgba([128, (y * 3) as u8, 200, (y * 3) as u8])
        });
        let (count, levels) = load_like_the_engine(&dds(&img));
        let wanted = mip_chain(&img);
        assert_eq!(count as usize, wanted.len());
        for (got, want) in levels.iter().zip(&wanted) {
            let (worst, mean) = error(got, want);
            // The mean gets more room than on the full size level: a 5 by 5 level
            // is four blocks, most of their pixels padding, and measured 6.0.
            assert!(
                worst <= BOUND_WORST && mean <= 8.0,
                "{}x{}: worst {worst}, mean {mean}",
                want.width(),
                want.height()
            );
        }
    }

    #[test]
    fn a_ramp_tilts_the_detail_normal_away_from_the_rise_after_the_engine_flips_it() {
        // Rock everywhere, height rising toward world +z (down the picture).
        let m = map(48, 48, |_, y| y * SQUARE * 1.2);
        let rock = RgbaImage::from_pixel(48, 48, Rgba([255, 0, 0, 0]));
        let img = detail_normals(&m, &rock, 2, FIRST);
        let (_, levels) = load_like_the_engine(&dds(&img));
        let (worst, mean) = error(&levels[0], &img);
        assert!(worst <= BOUND_WORST && mean <= BOUND_MEAN, "{worst} {mean}");
        // The layers run across the rise, though they bend, so the tilt is most of all along z:
        // green swings more than red, and to both sides as the layers go up and down.
        let swing = |c: usize| -> u32 {
            let each = levels[0].pixels().map(|p| u32::from(p[c].abs_diff(128)));
            each.sum()
        };
        assert!(swing(0) * 3 < swing(1) * 2, "{} {}", swing(0), swing(1));
        let mut all = levels[0].pixels();
        assert!(all.clone().any(|p| p[1] < 110) && all.clone().any(|p| p[1] > 146));
        assert!(all.all(|p| p[3] > 190));
    }

    /// The largest and the mean per channel difference, in 8 bit steps, that
    /// BC3 may leave on a detail normal map. The normal's x and z take 5 and 6
    /// bit endpoints and one of four palette steps per block, so some error is
    /// built in. Measured on the ramp above (14 worst, 2.05 mean) and on a steep
    /// face (17 worst, 2.14 mean), then set a little over. 24 steps is 0.19 of a
    /// unit vector component, about 11 degrees of tilt, and 4 steps on average is about 2 degrees. A picture flipped the wrong way
    /// up is off by over 100 steps, so this still tells orientation apart.
    const BOUND_WORST: u8 = 24;
    const BOUND_MEAN: f64 = 4.0;

    #[test]
    fn bc3_keeps_a_steep_rock_face_within_the_bound() {
        let m = map(48, 48, |x, y| 60.0 * (x * 0.2).sin() * (y * 0.15).cos());
        let rock = RgbaImage::from_pixel(48, 48, Rgba([255, 0, 0, 0]));
        let img = detail_normals(&m, &rock, 2, FIRST);
        let (_, levels) = load_like_the_engine(&dds(&img));
        let (worst, mean) = error(&levels[0], &img);
        assert!(worst <= BOUND_WORST && mean <= BOUND_MEAN, "{worst} {mean}");
    }

    /// The channels where Rock is unless the author moves it.
    const FIRST: Rocks = [true, false, false, false];

    #[test]
    fn grass_and_sand_have_a_ripple_that_bc3_keeps() {
        let m = map(48, 48, |x, y| x + y);
        let grass = RgbaImage::from_pixel(48, 48, Rgba([0, 0, 255, 0]));
        // At the density of a small map, and at that of a large one, which holds less of it.
        for (per, least) in [(4, 7.0), (2, 1.8)] {
            let img = detail_normals(&m, &grass, per, FIRST);
            let (_, levels) = load_like_the_engine(&dds(&img));
            for img in [&img, &levels[0]] {
                let lean = |c: u8| f64::from(c.abs_diff(128)).powi(2);
                let sum: f64 = img.pixels().map(|p| lean(p[0]) + lean(p[1])).sum();
                let mean = (sum / f64::from(img.width() * img.height())).sqrt();
                assert!(mean > least, "{per}: {mean}");
            }
        }
    }

    #[test]
    fn rock_is_known_by_its_texture_and_not_by_its_channel() {
        let m = map(48, 48, |_, y| y * SQUARE * 1.2);
        let all = |channel: usize| {
            let mut pixel = Rgba([0; 4]);
            pixel[channel] = 255;
            RgbaImage::from_pixel(48, 48, pixel)
        };
        let fourth = rocks([Source::Ground, Source::File, Source::Pebbles, Source::Rock]);
        assert_eq!(fourth, [false, false, false, true]);
        assert_eq!(
            detail_normals(&m, &all(3), 2, fourth),
            detail_normals(&m, &all(0), 2, FIRST)
        );
        let thinned = |channel: usize| {
            let mut dist = all(channel);
            thin_on_steep(&mut dist, &m, fourth);
            dist
        };
        assert_eq!(thinned(0), all(0));
        assert!(thinned(3).pixels().all(|p| p[3] < 100));
    }

    #[test]
    fn where_there_is_no_rock_or_ground_the_detail_normals_leave_the_terrain_alone() {
        let m = map(16, 16, |x, y| x * y);
        let pebbles = RgbaImage::from_pixel(16, 16, Rgba([0, 255, 0, 0]));
        let img = detail_normals(&m, &pebbles, 2, FIRST);
        assert!(img.pixels().all(|p| p.0 == [128, 128, 255, 0]));
    }

    #[test]
    fn the_detail_strength_changes_evenly_across_a_square_edge() {
        // Rock in the western half, ground in the eastern. The two pixels either
        // side of the edge between squares 7 and 8 are a quarter of a square from
        // it, so their strengths sit evenly either side of the halfway mark.
        let m = map(16, 16, |_, _| 50.0);
        let dist = RgbaImage::from_fn(16, 16, |x, _| {
            if x < 8 {
                Rgba([255, 0, 0, 0])
            } else {
                Rgba([0, 0, 255, 0])
            }
        });
        let img = detail_normals(&m, &dist, 2, FIRST);
        let (rock, ground) = (img.get_pixel(2, 4)[3], img.get_pixel(29, 4)[3]);
        let (west, east) = (img.get_pixel(15, 4)[3], img.get_pixel(16, 4)[3]);
        assert!(west > east, "{west} {east}");
        let mid = (u32::from(rock) + u32::from(ground)) as i32;
        assert!(((u32::from(west) + u32::from(east)) as i32 - mid).abs() <= 2);
    }

    #[test]
    fn a_dnts_normal_leans_away_from_where_its_surface_rises() {
        // The DNTS PNGs are not flipped on load, so a rise down the picture is a
        // rise toward world +z, and the normal must lean the other way.
        let n = 64;
        let h = |x: usize, y: usize| {
            let wrap = |i: usize| (i % n) as f64 + 0.5;
            surface(Dnts::Pebbles, wrap(x) / n as f64, wrap(y) / n as f64).0
        };
        let img = dnts(Dnts::Pebbles, n as u32);
        let (mut down, mut right) = ((0, 0, 0.0f64), (0, 0, 0.0f64));
        for y in 0..n {
            for x in 0..n {
                let dy = h(x, y + 1) - h(x, y + n - 1);
                let dx = h(x + 1, y) - h(x + n - 1, y);
                if dy > down.2 {
                    down = (x, y, dy);
                }
                if dx > right.2 {
                    right = (x, y, dx);
                }
            }
        }
        assert!(img.get_pixel(down.0 as u32, down.1 as u32)[1] < 100);
        assert!(img.get_pixel(right.0 as u32, right.1 as u32)[0] < 100);
    }

    fn write_smf(dir: &Path, name: &str, squares: i32, f: impl Fn(usize, usize) -> u16) {
        // A minimal SMF: header, then the heightmap words, and nothing else.
        let mut b = vec![0u8; 80];
        b[..16].copy_from_slice(b"spring map file\0");
        b[16..20].copy_from_slice(&1i32.to_le_bytes());
        b[24..28].copy_from_slice(&squares.to_le_bytes());
        b[28..32].copy_from_slice(&squares.to_le_bytes());
        b[32..36].copy_from_slice(&8i32.to_le_bytes());
        b[36..40].copy_from_slice(&32i32.to_le_bytes());
        b[40..44].copy_from_slice(&32i32.to_le_bytes());
        b[44..48].copy_from_slice(&(-50.0f32).to_le_bytes());
        b[48..52].copy_from_slice(&(400.0f32).to_le_bytes());
        b[52..56].copy_from_slice(&80i32.to_le_bytes());
        let n = squares as usize + 1;
        for y in 0..n {
            for x in 0..n {
                b.extend_from_slice(&f(x, y).to_le_bytes());
            }
        }
        std::fs::write(dir.join(format!("{name}.smf")), b).unwrap();
    }

    fn eval(dir: &Path) -> serde_json::Value {
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        SpringLua::new(dir)
            .unwrap()
            .eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua")
            .unwrap()
    }

    /// A project compiles into its own `maps/` (issue #6196). A new project has
    /// nothing above it yet, a decompiled one has the old `mapinfo.lua` there.
    #[test]
    fn a_compile_into_maps_keeps_generated_files_where_package_takes_them() {
        for (tag, seeded) in [("new-project", false), ("decompiled-edit.sdd", true)] {
            let root = temp_dir(tag);
            let maps = root.join("maps");
            std::fs::create_dir_all(&maps).unwrap();
            if seeded {
                std::fs::write(root.join("mapinfo.lua"), "return {}").unwrap();
            }
            write_smf(&maps, "mymap", 32, |x, _| (x * 2000) as u16);
            std::fs::write(maps.join("mymap.smt"), b"tiles").unwrap();
            std::fs::write(maps.join("mapinfo.lua"), "return { name = \"x\" }").unwrap();
            let cache = root.join("cache");
            let w = write_splats(
                &maps,
                "mymap",
                None,
                &cache,
                &Choices::default(),
                Over::default(),
                &|_| {},
            );
            let w = w.unwrap();
            let mut jpeg = std::io::Cursor::new(Vec::new());
            image::RgbImage::new(64, 32)
                .write_to(&mut jpeg, image::ImageFormat::Jpeg)
                .unwrap();
            let sky = crate::mapinfo_write::write_skybox(&maps, jpeg.get_ref()).unwrap();

            let packed =
                crate::archive::pack_map(&maps, "mymap", crate::archive::Format::Sdz).unwrap();
            for file in w.files.iter().chain([&sky.path]) {
                assert_eq!(file.parent(), Some(maps.as_path()), "{tag}");
                let inside = format!("maps/{}", file.file_name().unwrap().to_string_lossy());
                assert!(packed.files.contains(&inside), "{tag}: {inside}");
            }
            assert!(!maps.join("maps").exists(), "{tag}");
        }
    }

    #[test]
    fn the_mapinfo_entries_name_files_that_are_there() {
        let dir = temp_dir("write");
        let cache = dir.join("cache");
        write_smf(&dir, "mymap", 32, |x, _| (x * 2000) as u16);
        std::fs::write(dir.join("mapinfo.lua"), "return { name = \"x\" }").unwrap();
        let w = write_splats(
            &dir,
            "mymap",
            None,
            &cache,
            &Choices::default(),
            Over::default(),
            &|_| {},
        )
        .unwrap();
        assert!(w.mapinfo_changed);
        let v = eval(&dir);
        let res = &v["resources"];
        assert_eq!(res["splatDistrTex"], DISTRIBUTION);
        assert_eq!(res["splatDetailNormalTex1"], "dnts_rock.png");
        assert_eq!(res["splatDetailNormalTex2"], "dnts_pebbles.png");
        assert_eq!(res["splatDetailNormalTex3"], "dnts_grass.png");
        assert_eq!(res["splatDetailNormalTex4"], "dnts_shore.png");
        assert_eq!(res["splatDetailNormalDiffuseAlpha"], true);
        assert_eq!(res["detailNormalTex"], DETAIL_NORMALS);
        assert_eq!(
            v["splats"]["texScales"],
            serde_json::json!([0.01, 0.01, 0.01, 0.01])
        );
        assert_eq!(v["splats"]["texMults"], serde_json::json!([1, 1, 1, 1]));
        // Each name resolves under maps/, where the engine looks for it.
        for key in OWNED_KEYS {
            let name = res[key].as_str().unwrap();
            assert!(dir.join("maps").join(name).is_file(), "{name}");
        }
        let dist = image::open(dir.join("maps").join(DISTRIBUTION)).unwrap();
        assert_eq!((dist.width(), dist.height()), (32, 32));
        let normals = std::fs::read(dir.join("maps").join(DETAIL_NORMALS)).unwrap();
        let (_, levels) = load_like_the_engine(&normals);
        assert_eq!((levels[0].width(), levels[0].height()), (128, 128));
        // A second run reuses the cache and leaves mapinfo.lua alone.
        assert!(
            !write_splats(
                &dir,
                "mymap",
                None,
                &cache,
                &Choices::default(),
                Over::default(),
                &|_| {}
            )
            .unwrap()
            .mapinfo_changed
        );
        assert!(!dir.join("maps").read_dir().unwrap().any(|e| e
            .unwrap()
            .path()
            .extension()
            .is_some_and(|x| x == "tmp")));
    }

    fn write(dir: &Path, choices: &Choices) -> Result<SplatsWritten, String> {
        write_splats(
            dir,
            "mymap",
            None,
            &dir.join("cache"),
            choices,
            Over::default(),
            &|_| {},
        )
    }

    /// A compiled map with an empty `mapinfo.lua`, and a folder beside it for
    /// the author's own files.
    fn compiled(tag: &str) -> (PathBuf, PathBuf) {
        let dir = temp_dir(tag);
        write_smf(&dir, "mymap", 32, |_, _| 0);
        std::fs::write(dir.join("mapinfo.lua"), "return {}").unwrap();
        let own = dir.join("own");
        std::fs::create_dir_all(&own).unwrap();
        (dir, own)
    }

    fn with_alpha(path: &Path) {
        RgbaImage::from_pixel(8, 8, Rgba([128, 128, 255, 100]))
            .save(path)
            .unwrap();
    }

    #[test]
    fn the_chosen_textures_tile_sizes_and_strengths_are_written() {
        let (dir, _) = compiled("choices");
        let mut choices = Choices::default();
        for (layer, (texture, tile_size, strength)) in choices.layers.iter_mut().zip([
            (Source::Shore, 50.0, 0.5),
            (Source::Rock, 200.0, 1.5),
            (Source::Pebbles, 400.0, 0.0),
            (Source::Ground, 1000.0, 2.0),
        ]) {
            layer.texture = texture;
            layer.tile_size = tile_size;
            layer.strength = strength;
        }
        write(&dir, &choices).unwrap();
        let v = eval(&dir);
        let res = &v["resources"];
        assert_eq!(res["splatDetailNormalTex1"], "dnts_shore.png");
        assert_eq!(res["splatDetailNormalTex2"], "dnts_rock.png");
        assert_eq!(res["splatDetailNormalTex3"], "dnts_pebbles.png");
        assert_eq!(res["splatDetailNormalTex4"], "dnts_grass.png");
        assert_eq!(
            v["splats"]["texScales"],
            serde_json::json!([0.02, 0.005, 0.0025, 0.001])
        );
        assert_eq!(v["splats"]["texMults"], serde_json::json!([0.5, 1.5, 0, 2]));
        assert!(res.get("detailTex").is_none());
    }

    #[test]
    fn an_authors_files_are_copied_named_and_replaced() {
        let (dir, own) = compiled("authors");
        with_alpha(&own.join("moss.png"));
        image::RgbImage::from_pixel(8, 8, image::Rgb([128; 3]))
            .save(own.join("grain.png"))
            .unwrap();
        let mut choices = Choices::default();
        choices.layers[1].texture = Source::File;
        choices.layers[1].file = own.join("moss.png").to_string_lossy().into_owned();
        choices.close_up = own.join("grain.png").to_string_lossy().into_owned();
        write(&dir, &choices).unwrap();
        let v = eval(&dir);
        assert_eq!(
            v["resources"]["splatDetailNormalTex2"],
            "own_dnts_2_moss.png"
        );
        assert_eq!(v["resources"]["detailTex"], "own_closeup_grain.png");
        let maps = dir.join("maps");
        assert_eq!(
            std::fs::read(maps.join("own_dnts_2_moss.png")).unwrap(),
            std::fs::read(own.join("moss.png")).unwrap()
        );
        assert!(maps.join("own_closeup_grain.png").is_file());

        // A second run does not take its own copies for the map's textures,
        // and dropping them removes the key and the files.
        write(&dir, &choices).unwrap();
        write(&dir, &Choices::default()).unwrap();
        let v = eval(&dir);
        assert_eq!(v["resources"]["splatDetailNormalTex2"], "dnts_pebbles.png");
        assert!(v["resources"].get("detailTex").is_none());
        assert!(!maps.join("own_dnts_2_moss.png").exists());
        assert!(!maps.join("own_closeup_grain.png").exists());
    }

    #[test]
    fn a_map_keeps_its_own_close_up_texture() {
        let (dir, _) = compiled("own-close-up");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { resources = { detailTex = \"mine.bmp\" } }",
        )
        .unwrap();
        write(&dir, &Choices::default()).unwrap();
        assert_eq!(eval(&dir)["resources"]["detailTex"], "mine.bmp");
    }

    #[test]
    fn an_authors_texture_without_alpha_is_refused() {
        let (dir, own) = compiled("no-alpha");
        image::RgbImage::from_pixel(8, 8, image::Rgb([128, 128, 255]))
            .save(own.join("flat.png"))
            .unwrap();
        let mut choices = Choices::default();
        choices.layers[0].texture = Source::File;
        choices.layers[0].file = own.join("flat.png").to_string_lossy().into_owned();
        let err = write(&dir, &choices).unwrap_err();
        assert!(err.contains("has no alpha channel"), "{err}");
        assert!(!dir.join("maps").exists());
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            "return {}"
        );
    }

    /// Rooms on a map of 1024 elmos: a floor in the west half and solid or land in the east.
    fn half_floor(east: u8) -> Rooms {
        let state: Vec<u8> = (0..16 * 16 * 4)
            .map(|n| if n / 4 % 16 < 8 { 1 } else { east })
            .collect();
        serde_json::from_value(serde_json::json!({
            "folder": "", "across": 16, "down": 16, "floors": vec![0; state.len()],
            "state": state, "height": 60, "drop": 20, "style": "military",
        }))
        .unwrap()
    }

    #[test]
    fn rooms_bring_textures_and_relief_of_their_own_and_take_them_away_again() {
        for (east, first, fourth) in [(2, "metal", "rock"), (0, "rock", "hull")] {
            let dir = temp_dir("rooms-detail");
            write_smf(&dir, "mymap", 128, |x, _| (x * 90) as u16);
            let bare = "return {\n\tname = \"x\",\n}\n";
            std::fs::write(dir.join("mapinfo.lua"), bare).unwrap();
            let rooms = half_floor(east);
            let write = |choices: &Choices, rooms: Option<&Rooms>| {
                let over = Over {
                    rooms,
                    ..Over::default()
                };
                let cache = dir.join("cache");
                write_splats(&dir, "mymap", None, &cache, choices, over, &|_| {}).unwrap()
            };
            write(&Choices::default(), Some(&rooms));
            let res = eval(&dir)["resources"].clone();
            assert_eq!(res["splatDetailNormalTex1"], format!("dnts_{first}.png"));
            assert_eq!(res["splatDetailNormalTex4"], format!("dnts_{fourth}.png"));
            let maps = dir.join("maps");
            // They take the place of the relief by their sum.
            let dist = image::open(maps.join(DISTRIBUTION)).unwrap().into_rgba8();
            let sum = |x, y| -> u32 { dist.get_pixel(x, y).0.map(u32::from).iter().sum() };
            assert!((40..=128).contains(&sum(30, 60)), "{}", sum(30, 60));
            // One pixel for each 2 elmos.
            let normals = std::fs::read(maps.join(DETAIL_NORMALS)).unwrap();
            let (_, levels) = load_like_the_engine(&normals);
            assert_eq!(levels[0].dimensions(), (512, 512));
            assert_eq!(levels[0].get_pixel(100, 100)[3], 255);

            // The relief is not made again until the rooms change.
            let written = || {
                let file = std::fs::metadata(maps.join(DETAIL_NORMALS)).unwrap();
                file.modified().unwrap()
            };
            let first_time = written();
            write(&Choices::default(), Some(&rooms));
            assert_eq!(written(), first_time);
            let mut other = rooms.clone();
            other.seed += 1;
            write(&Choices::default(), Some(&other));
            assert_ne!(written(), first_time);
            assert_ne!(std::fs::read(maps.join(DETAIL_NORMALS)).unwrap(), normals);

            // An author's own texture stays, and the relief is there all the same.
            let mut own = Choices::default();
            own.layers[1].texture = Source::Rock;
            write(&own, Some(&rooms));
            let res = eval(&dir)["resources"].clone();
            assert_eq!(res["splatDetailNormalTex1"], "dnts_rock.png");
            let normals = std::fs::read(maps.join(DETAIL_NORMALS)).unwrap();
            assert_eq!(load_like_the_engine(&normals).1[0].dimensions(), (512, 512));

            forget_rooms(&dir).unwrap();
            let left = eval(&dir);
            for key in OWNED_KEYS {
                assert!(left["resources"][key].is_null(), "{key}");
            }
            assert_eq!(std::fs::read_dir(&maps).unwrap().count(), 0);
            // Without rooms the step writes its own as before, and that is not taken away.
            write(&Choices::default(), None);
            forget_rooms(&dir).unwrap();
            assert_eq!(
                eval(&dir)["resources"]["splatDetailNormalTex1"],
                "dnts_rock.png"
            );
        }
    }

    #[test]
    fn four_equal_remainders_go_to_the_first_channels() {
        // The example of `docs/reference/terrain-tiles.md`, counted in 64 pixels.
        let counts = |counts: [f64; 4]| quantise(counts.map(|n| n / 64.0), 255);
        assert_eq!(counts([10.0, 6.0, 48.0, 0.0]), [40, 24, 191, 0]);
        assert_eq!(counts([16.0; 4]), [64, 64, 64, 63]);
        assert_eq!(quantise([0.5, 0.5, 0.0, 0.0], 101), [51, 50, 0, 0]);
    }

    #[test]
    fn the_shared_details_are_mixed_and_rounded_once() {
        #[derive(Deserialize)]
        struct Layer {
            amount: u8,
            detail: crate::material_ground::Detail,
        }
        #[derive(Deserialize)]
        struct Case {
            under: [f64; 4],
            layers: Vec<Layer>,
            bytes: [u8; 4],
        }
        const CASES: &str = include_str!("../../../shared/ground-materials.json");
        let all: serde_json::Value = serde_json::from_str(CASES).unwrap();
        let cases: Vec<Case> = serde_json::from_value(all["detail"]["cases"].clone()).unwrap();
        for case in cases {
            let layers = case.layers.iter();
            let layers = layers.map(|one| (f64::from(one.amount) / 255.0, one.detail.weights()));
            assert_eq!(with_paint(case.under, layers), case.bytes);
        }
        // What a tile carries can add up to less than all, and stays that much less.
        assert_eq!(with_paint([0.0; 4], std::iter::empty()), [0; 4]);
        let half = (0.5, crate::material_ground::Detail::Rock.weights());
        assert_eq!(with_paint([0.0; 4], [half].into_iter()), [128, 0, 0, 0]);
        // One with no detail takes away what is under it.
        let plates = |share| (share, crate::material_ground::Detail::None.weights());
        let under = [0.0, 0.0, 1.0, 0.0];
        assert_eq!(with_paint(under, [plates(1.0)].into_iter()), [0; 4]);
        assert_eq!(with_paint(under, [plates(0.5)].into_iter()), [0, 0, 128, 0]);
    }

    #[test]
    fn the_tiles_detail_is_written_unless_the_author_has_a_distribution() {
        use crate::tile_ground::tests::{carry, placed, project};
        let folder = project();
        carry(&folder, "rock", (256, 256), |_, _| [255, 0, 0, 0]);
        let tiles = placed(&folder, &[("rock", 0, 0, 0.0)]);
        let (dir, own) = compiled("tile-detail");
        write_smf(&dir, "mymap", 128, |x, _| (x * 90) as u16);
        let run = |choices: &Choices, over| {
            write_splats(
                &dir,
                "mymap",
                None,
                &dir.join("cache"),
                choices,
                over,
                &|_| {},
            )
            .unwrap();
            let read = |name: &str| std::fs::read(dir.join("maps").join(name)).ok();
            [DISTRIBUTION, OWN_DISTRIBUTION, DETAIL_NORMALS].map(read)
        };
        let bare = run(&Choices::default(), Over::default());
        let with = run(&Choices::default(), tiled(&tiles));
        assert!(with[2] != bare[2]);
        let picture = image::load_from_memory(with[0].as_ref().unwrap()).unwrap();
        assert_eq!(picture.to_rgba8().get_pixel(31, 31).0, [255, 0, 0, 0]);
        assert_ne!(picture.to_rgba8().get_pixel(32, 31).0, [255, 0, 0, 0]);

        let choices = Choices {
            distribution: halves(&own, "dist.png", 32, 32, TOP, BOTTOM),
            ..Choices::default()
        };
        assert!(run(&choices, tiled(&tiles)) == run(&choices, Over::default()));
    }

    /// A picture whose top half is `top` and bottom half `bottom`, saved in
    /// `folder`.
    fn halves(folder: &Path, name: &str, w: u32, h: u32, top: [u8; 4], bottom: [u8; 4]) -> Picture {
        let path = folder.join(name);
        RgbaImage::from_fn(w, h, |_, y| Rgba(if y < h / 2 { top } else { bottom }))
            .save(&path)
            .unwrap();
        Picture {
            file: path.to_string_lossy().into_owned(),
            shrink: Shrink::Full,
        }
    }

    const TOP: [u8; 4] = [200, 40, 20, 255];
    const BOTTOM: [u8; 4] = [20, 160, 40, 60];

    fn three_images(own: &Path) -> Choices {
        Choices {
            distribution: halves(own, "dist.png", 32, 32, TOP, BOTTOM),
            detail_normals: halves(
                own,
                "normals.png",
                32,
                32,
                [128, 200, 230, 255],
                [128, 60, 230, 255],
            ),
            specular: halves(own, "spec.png", 32, 32, TOP, BOTTOM),
            ..Choices::default()
        }
    }

    #[test]
    fn the_authors_whole_map_images_are_written_as_dds_under_their_keys() {
        let (dir, own) = compiled("whole-map");
        let choices = three_images(&own);
        let seen = std::cell::RefCell::new(Vec::new());
        write_splats(
            &dir,
            "mymap",
            None,
            &dir.join("cache"),
            &choices,
            Over::default(),
            &|c| {
                seen.borrow_mut().push((c.image, c.index, c.total));
            },
        )
        .unwrap();
        assert_eq!(
            seen.into_inner(),
            [
                (OwnImage::Distribution, 1, 3),
                (OwnImage::DetailNormals, 2, 3),
                (OwnImage::Specular, 3, 3)
            ]
        );
        let res = eval(&dir)["resources"].clone();
        assert_eq!(res["splatDistrTex"], OWN_DISTRIBUTION);
        assert_eq!(res["detailNormalTex"], OWN_NORMALS);
        assert_eq!(res["specularTex"], OWN_SPECULAR);
        let maps = dir.join("maps");
        for name in [OWN_DISTRIBUTION, OWN_NORMALS, OWN_SPECULAR] {
            let (_, levels) = load_like_the_engine(&std::fs::read(maps.join(name)).unwrap());
            assert_eq!(levels[0].dimensions(), (32, 32), "{name}");
        }
        // Coilbox's own two are not left to be packaged.
        assert!(!maps.join(DISTRIBUTION).exists());
        assert!(!maps.join(DETAIL_NORMALS).exists());
    }

    #[test]
    fn a_specular_map_keeps_its_colours_in_the_smaller_levels() {
        // Blue below a half is what a normal map's chain flattens.
        let img = RgbaImage::from_pixel(16, 16, Rgba(TOP));
        let (_, levels) = load_like_the_engine(&dds_picture(&img));
        for level in &levels {
            let p = level.get_pixel(0, 0).0;
            assert!(p.iter().zip(TOP).all(|(a, b)| a.abs_diff(b) <= 8), "{p:?}");
        }
    }

    #[test]
    fn an_image_at_half_or_a_quarter_comes_out_that_much_smaller() {
        let (dir, own) = compiled("shrink");
        let mut choices = three_images(&own);
        choices.specular.shrink = Shrink::Half;
        choices.distribution.shrink = Shrink::Quarter;
        write(&dir, &choices).unwrap();
        let size = |name: &str| {
            let bytes = std::fs::read(dir.join("maps").join(name)).unwrap();
            load_like_the_engine(&bytes).1[0].dimensions()
        };
        assert_eq!(size(OWN_SPECULAR), (16, 16));
        assert_eq!(size(OWN_DISTRIBUTION), (8, 8));
        assert_eq!(size(OWN_NORMALS), (32, 32));
    }

    #[test]
    fn an_image_over_16384_pixels_is_refused() {
        let (dir, own) = compiled("too-big");
        let choices = Choices {
            specular: halves(&own, "wide.png", 16385, 2, TOP, BOTTOM),
            ..Choices::default()
        };
        let err = write(&dir, &choices).unwrap_err();
        assert!(err.contains("16385 by 2") && err.contains("16384"), "{err}");
        assert!(!dir.join("maps").exists());
    }

    #[test]
    fn a_cleared_image_takes_its_key_and_file_with_it() {
        let (dir, own) = compiled("cleared");
        write(&dir, &three_images(&own)).unwrap();
        write(&dir, &Choices::default()).unwrap();
        let res = eval(&dir)["resources"].clone();
        assert_eq!(res["splatDistrTex"], DISTRIBUTION);
        assert_eq!(res["detailNormalTex"], DETAIL_NORMALS);
        assert!(res.get("specularTex").is_none());
        for name in [OWN_DISTRIBUTION, OWN_NORMALS, OWN_SPECULAR] {
            assert!(!dir.join("maps").join(name).exists(), "{name}");
        }
    }

    #[test]
    fn a_map_keeps_its_own_specular_until_the_author_gives_one() {
        let (dir, own) = compiled("own-specular");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { resources = { specularTex = \"mine.dds\" } }",
        )
        .unwrap();
        write(&dir, &Choices::default()).unwrap();
        assert_eq!(eval(&dir)["resources"]["specularTex"], "mine.dds");
        write(&dir, &three_images(&own)).unwrap();
        assert_eq!(eval(&dir)["resources"]["specularTex"], OWN_SPECULAR);
    }

    #[test]
    fn a_generated_image_chosen_as_the_authors_own_is_not_deleted() {
        let (dir, _) = compiled("chosen-generated");
        write(&dir, &Choices::default()).unwrap();
        let generated = dir.join("maps").join(DISTRIBUTION);
        let choices = Choices {
            distribution: Picture {
                file: generated.to_string_lossy().into_owned(),
                shrink: Shrink::Full,
            },
            ..Choices::default()
        };
        write(&dir, &choices).unwrap();
        assert!(generated.is_file());
        assert_eq!(eval(&dir)["resources"]["splatDistrTex"], OWN_DISTRIBUTION);
    }

    #[test]
    fn a_dds_says_whether_it_has_alpha() {
        let dxt5 = dds(&RgbaImage::from_pixel(8, 8, Rgba([128, 128, 255, 200])));
        assert!(dds_has_alpha(&dxt5));
        let mut dxt1 = dxt5.clone();
        dxt1[84..88].copy_from_slice(b"DXT1");
        assert!(!dds_has_alpha(&dxt1));
    }

    #[test]
    fn a_tile_size_of_nothing_is_refused() {
        let (dir, _) = compiled("zero");
        let mut choices = Choices::default();
        choices.layers[3].tile_size = 0.0;
        let err = write(&dir, &choices).unwrap_err();
        assert!(err.contains("above 0"), "{err}");
    }

    #[test]
    fn heights_from_a_picture_span_the_range() {
        let dir = temp_dir("picture");
        let path = dir.join("h.png");
        image::ImageBuffer::<image::Luma<u16>, _>::from_raw(2, 1, vec![0u16, 65535])
            .unwrap()
            .save(&path)
            .unwrap();
        let h = picture_heights(&path, -10.0, 90.0).unwrap();
        assert_eq!((h.w, h.h, h.elmos), (2, 1, vec![-10.0, 90.0]));
    }

    #[test]
    fn a_map_with_its_own_splats_keeps_them() {
        let dir = temp_dir("own");
        write_smf(&dir, "mymap", 32, |_, _| 0);
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { resources = { splatDetailNormalTex = { \"mine.dds\", alpha = true } } }",
        )
        .unwrap();
        let err = write(&dir, &Choices::default()).unwrap_err();
        assert!(err.contains("mine.dds"), "{err}");
        assert!(!dir.join("maps").exists());
    }

    #[test]
    fn splats_need_a_mapinfo_and_a_compiled_map() {
        let dir = temp_dir("missing");
        let err = write(&dir, &Choices::default()).unwrap_err();
        assert!(err.contains("Write mapinfo.lua first"), "{err}");
        std::fs::write(dir.join("mapinfo.lua"), "return {}").unwrap();
        let err = write(&dir, &Choices::default()).unwrap_err();
        assert!(err.contains("Compile the map first"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn links_where_the_ground_detail_goes_are_not_followed() {
        use crate::project_files::links::Outside;
        let (dir, own) = compiled("links");
        with_alpha(&own.join("moss.png"));
        let mut choices = Choices::default();
        choices.layers[1].texture = Source::File;
        choices.layers[1].file = own.join("moss.png").to_string_lossy().into_owned();
        let whole = Choices {
            close_up: own.join("moss.png").to_string_lossy().into_owned(),
            ..three_images(&own)
        };
        let outside = Outside::holding("return {}");
        for (choices, names) in [
            (
                &choices,
                [
                    DISTRIBUTION,
                    DETAIL_NORMALS,
                    "own_dnts_2_moss.png",
                    "dnts_grass.png",
                ],
            ),
            (
                &whole,
                [
                    OWN_DISTRIBUTION,
                    OWN_NORMALS,
                    OWN_SPECULAR,
                    "own_closeup_moss.png",
                ],
            ),
        ] {
            let names = names.map(|name| format!("maps/{name}"));
            let partial = names.each_ref().map(|name| format!("{name}.tmp"));
            outside.link(&dir, &names.each_ref().map(String::as_str));
            outside.link(&dir, &partial.each_ref().map(String::as_str));
            outside.link(&dir, &["mapinfo.lua.tmp"]);
            write(&dir, choices).unwrap();
            outside.is_replaced(&dir, &names.each_ref().map(String::as_str));
        }
        // These are no longer wanted, so what is there is deleted.
        outside.link(
            &dir,
            &["maps/own_specular.dds", "maps/own_closeup_moss.png"],
        );
        write(&dir, &Choices::default()).unwrap();
        assert!(!dir.join("maps/own_specular.dds").exists());
        assert!(!dir.join("maps/own_closeup_moss.png").exists());
        outside.is_untouched();

        outside.link(&dir, &["mapinfo.lua"]);
        assert!(write(&dir, &choices)
            .unwrap_err()
            .contains("mapinfo.lua is a link"));
        outside.is_untouched();
    }

    #[cfg(unix)]
    #[test]
    fn no_ground_detail_is_deleted_from_or_written_in_a_linked_folder() {
        use crate::project_files::links::Outside;
        let (dir, _) = compiled("folder-link");
        let outside = Outside::new();
        std::fs::write(outside.folder.join(OWN_SPECULAR), "theirs").unwrap();
        outside.link_folder(&dir, "maps");
        assert!(write(&dir, &Choices::default()).is_err());
        std::fs::remove_file(outside.folder.join(OWN_SPECULAR)).expect("it was left");
        outside.is_untouched();
    }
}
