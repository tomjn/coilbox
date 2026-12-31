//! JSON output shapes. Serialized camelCase so the Tauri plugin can pass them
//! straight through to the frontend (matching the rest of coilbox).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One selectable item of a `list`-typed option.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OptionListItem {
    pub key: String,
    pub name: String,
}

/// A map or game configuration option: its key, label, description, and — when the
/// engine build exposes them — its type, default, numeric bounds and list items,
/// so the UI can render a checkbox / number / select instead of a bare text box.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ConfigOption {
    pub key: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `"bool"`, `"number"`, `"list"`, `"string"`, or `"section"` (omitted if
    /// unknown). A `"section"` is a group header, not a setting: it carries no
    /// value and must never be written to a start script.
    #[serde(rename = "type", skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    /// Key of the section this option belongs under; absent when top-level.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section: Option<String>,
    /// Default value, stringified (`"1"`/`"0"` for bool, the item key for list).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number_min: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number_max: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number_step: Option<f32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub list_items: Vec<OptionListItem>,
}

/// A map's visual appearance, parsed from `mapinfo.lua` (see `Unitsync::map_appearance` in the binary).
/// Colours are `[r, g, b]` in 0..1. Any field the map omits is `None`.
#[derive(Default, Clone, serde::Serialize, serde::Deserialize)]
pub struct MapAppearance {
    pub void_water: Option<bool>,
    pub void_ground: Option<bool>,
    pub void_alpha_min: Option<f32>,
    pub water_color: Option<[f32; 3]>,
    pub water_alpha: Option<f32>,
    pub water_plane_color: Option<[f32; 3]>,
    pub water_absorb: Option<[f32; 3]>,
    pub water_base_color: Option<[f32; 3]>,
    pub water_min_color: Option<[f32; 3]>,
    pub force_rendering: Option<bool>,
    pub sky_color: Option<[f32; 3]>,
    pub fog_color: Option<[f32; 3]>,
    pub fog_start: Option<f32>,
    pub fog_end: Option<f32>,
    pub cloud_color: Option<[f32; 3]>,
    pub cloud_density: Option<f32>,
    pub sun_dir: Option<[f32; 3]>,
    pub sun_color: Option<[f32; 3]>,
    /// `atmosphere.sunColor` alone, the colour the engine draws the sky's sun
    /// in. `sun_color` prefers `lighting.sunColor`, which the engine ignores.
    pub sky_sun_color: Option<[f32; 3]>,
    pub ground_ambient_color: Option<[f32; 3]>,
    pub ground_diffuse_color: Option<[f32; 3]>,
    pub ground_specular_color: Option<[f32; 3]>,
    pub ground_shadow_density: Option<f32>,
}

/// The window a height picture's 0 and its 255 stand for, in the raw sample
/// words the map stores.
///
/// Without it the picture is a shape rather than a terrain. It comes back from
/// `encode_height_picture` because only the encoder knows it: the window is the
/// extremes of the samples that survived the downscale, not the extremes of the
/// grid that went in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HeightWindow {
    pub low: u16,
    pub high: u16,
}

impl HeightWindow {
    /// The world heights the picture's 0 and 255 stand for, given the pair
    /// unitsync reports for the whole map.
    ///
    /// `CSMFMapFile::ReadHeightmap`'s own arithmetic, which
    /// `rts/Map/SMF/SMFReadMap.cpp:157` spells as
    /// `minHeight + word * (maxHeight - minHeight) / 65536`. A reader that
    /// follows it back holds the height the engine holds, to within the step the
    /// eight bits cost.
    pub fn elmos(self, min_height: f32, max_height: f32) -> (f32, f32) {
        let step = (max_height - min_height) / 65536.0;
        (
            min_height + f32::from(self.low) * step,
            min_height + f32::from(self.high) * step,
        )
    }
}

/// A team start position in map world coordinates (elmos).
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StartPos {
    pub x: f32,
    pub z: f32,
}

/// An archive (`.sdz`/`.sd7`/`.sdd`) backing a map or game.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Archive {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// Hex CRC, when the engine build exposes a checksum accessor.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    /// On-disk size in bytes (file size, or recursive total for a `.sdd` dir),
    /// when the archive's path resolves.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapItem {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    pub archives: Vec<Archive>,
    /// mapinfo metadata (description, author, dimensions, ...).
    pub info: BTreeMap<String, String>,
    /// Map proportions (for undistorted minimap display); ratio = aspect ratio.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

/// One map's `mapinfo` metadata in the batch `map-meta` output.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MapMeta {
    pub name: String,
    /// mapinfo metadata (description, author, ...).
    pub info: BTreeMap<String, String>,
}

/// Output of the batch `map-meta` mode: mapinfo metadata per map, one Init.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MapMetaOutput {
    pub maps: Vec<MapMeta>,
    pub errors: Vec<String>,
}

/// One map thumbnail in the batch `thumbnails` output.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thumbnail {
    pub name: String,
    /// Cache file name, served over `coilbox://unitsyncthumb/`. Set whenever the
    /// render reached disk, and preferred by callers over `dataUrl`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Only set when there was no cache dir, or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// Map proportions (for undistorted minimap display); ratio = aspect ratio.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The map's size in elmos, which is the space start positions, blueprint
    /// footprints and every other overlay are in (issue #1629). Derived from the
    /// proportions above, which are metal infomap samples and not a length.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width_elmos: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_elmos: Option<u32>,
}

/// Output of the batch `thumbnails` mode: a small minimap per map, one Init.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailsOutput {
    pub thumbnails: Vec<Thumbnail>,
    pub errors: Vec<String>,
}

/// One map in the batch `--map-minimaps` walk: the identity of its minimap, and
/// the encoded asset when the caller asked for one (issue #2379).
///
/// The identity is answerable without encoding anything, which is what makes the
/// walk two passes: the whole library is read for `sourceHash`, the hub is asked
/// which of them it wants, and only those are encoded. `source_hash` is over the
/// texture unitsync handed over, so it is the same string either pass produces
/// for the same map.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MapMinimapRow {
    /// unitsync's versioned name for the map, which is the whole of a map
    /// asset's key alongside the variant.
    pub map_name: String,
    /// sha256 over the RGB565 texture, framed by variant and side. What the have
    /// check compares on, and known before any encode.
    pub source_hash: String,
    /// The name the map's archive declares for itself. Provenance on the row,
    /// never identity.
    pub source_archive: String,
    /// The map's size in elmos, which a map row on the hub requires. A map that
    /// cannot say is skipped rather than sent without them.
    pub map_width: u32,
    pub map_height: u32,
    /// The encoded picture, only when this pass was asked for assets.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
    /// The map's metal, type and height layers that could be read. A layer the
    /// map does not have is absent rather than an error.
    #[serde(default)]
    pub overlays: Vec<MapLayerRow>,
}

/// One of a map's three overlay layers in the `--map-minimaps` walk: its
/// identity, and the encoded asset when the caller asked for one.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MapLayerRow {
    /// `overlay:metal`, `overlay:type` or `overlay:height`.
    pub variant: String,
    /// sha256 over the infomap samples, framed by variant and grid. Known before
    /// any encode, like the minimap's.
    pub source_hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
}

/// Why a map in the walk produced no row. The first six are one picture's
/// reasons, restated here so the frontend reads one list, and the last three are
/// about the walk rather than about a texture.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum MapMinimapSkip {
    NoSource,
    Blank,
    ReadFailed,
    NoBounds,
    EncodeFailed,
    TooLarge,
    NotWritten,
    /// No metal infomap, so the map's size in elmos is unknown. The hub requires
    /// both on a map row and refuses one without them, and a picture with no
    /// proportions could not be stretched back to the map's shape anyway.
    NoExtent,
    /// The map lives in a loose `.sdd` folder, which is somebody's working copy
    /// (issue #1890). unitsync's map API is keyed on the name, so a map a folder
    /// claims cannot be read from the release archive with any certainty.
    WorkingFolder,
    /// The library lists this map twice. The name is the whole key, so the second
    /// listing is dropped: a have check refuses a batch asking about one picture
    /// twice.
    DuplicateMap,
}

impl From<MapOverlaySkip> for MapMinimapSkip {
    fn from(why: MapOverlaySkip) -> Self {
        match why {
            MapOverlaySkip::NoSource => Self::NoSource,
            MapOverlaySkip::Blank => Self::Blank,
            MapOverlaySkip::ReadFailed => Self::ReadFailed,
            MapOverlaySkip::NoBounds => Self::NoBounds,
            MapOverlaySkip::EncodeFailed => Self::EncodeFailed,
            MapOverlaySkip::TooLarge => Self::TooLarge,
            MapOverlaySkip::NotWritten => Self::NotWritten,
        }
    }
}

/// One map the walk did not produce a row for, or one overlay layer it could
/// not offer, and why.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MapMinimapSkipped {
    pub map_name: String,
    pub reason: MapMinimapSkip,
    /// The overlay layer this is about. Absent when the whole map was skipped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub variant: Option<String>,
}

/// Output of the batch `--map-minimaps` mode: one row per map that has a picture
/// worth offering, and one skip per map that has not.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MapMinimapsOutput {
    pub maps: Vec<MapMinimapRow>,
    pub skipped: Vec<MapMinimapSkipped>,
    pub errors: Vec<String>,
}

/// A rendered minimap, returned by the lazy `minimap` mode.
///
/// `asset` and `assetSkipped` only appear when the caller asked for hub assets
/// (`--asset-dir`), and then exactly one of them is set. The asset is the mip 1
/// square texture rather than whatever mip the display render used, which is the
/// whole of #1630. It is square and the map is not, so `widthElmos` and
/// `heightElmos` above are what a consumer stretches it back to: both travel in
/// this one output so nothing has to ask twice.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MinimapOutput {
    /// Cache file name, served over `coilbox://unitsyncthumb/`. Set whenever the
    /// render reached disk, and preferred by callers over `dataUrl`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// PNG `data:` URL, only set when there was no cache dir or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// Side length in pixels.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub side: Option<u32>,
    /// The map's size in elmos, which is the space the start positions below are
    /// in, and what an overlay drawn on this minimap is lined up against
    /// (issue #1629).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width_elmos: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height_elmos: Option<u32>,
    /// Team start positions in map world coordinates (for overlaying on the map).
    pub start_positions: Vec<StartPos>,
    /// Wind power range (`atmosphere.minWind`/`maxWind` from mapinfo.lua).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_wind: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_wind: Option<f32>,
    /// Tidal power (root-level `tidalStrength` from mapinfo.lua).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tidal_strength: Option<f32>,
    /// Water/sky/sun appearance from mapinfo.lua, for the 3D preview's lighting and
    /// water colour. Colours are `[r, g, b]` in 0..1; omitted fields stay `None`.
    /// `voidWater`/`voidGround` are the transparency flags (space maps hide the
    /// water plane and everything below the sea plane).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub void_water: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub void_ground: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub void_alpha_min: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_alpha: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_plane_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_absorb: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_base_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub water_min_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub force_rendering: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sky_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fog_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fog_start: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fog_end: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cloud_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cloud_density: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sun_dir: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sun_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sky_sun_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground_ambient_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground_diffuse_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground_specular_color: Option<[f32; 3]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground_shadow_density: Option<f32>,
    /// The mip 1 texture stored as the hub's `minimap` asset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
    /// Why there is no asset, when one was asked for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_skipped: Option<MapOverlaySkip>,
    pub errors: Vec<String>,
}

/// Output of the lazy `--map --map-skybox` mode: a map's skybox DDS cube map as a
/// raw-bytes `data:` URL, for the 3D preview's sky. `data_url` is absent when the
/// map declares no `atmosphere.skyBox`, or the referenced member can't be read.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MapSkyboxOutput {
    /// `data:application/octet-stream` URL of the raw DDS bytes (parsed by the
    /// frontend's `DDSLoader`), when the map ships a skybox.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    pub errors: Vec<String>,
}

/// Output of the lazy `--map-texture` mode: one of a map's `resources`
/// textures, decoded and re-encoded as a PNG `data:` URL the webview can draw
/// whatever format the map shipped it in.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MapTextureOutput {
    /// The PNG, when a file was found and decoded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// The VFS path the picture was read from, such as `maps/detail.bmp` or
    /// the engine's own `bitmaps/detailtex2.bmp`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// For `splatDistrTex` only: how each of the distribution's four channels
    /// tiles and weighs its layer, from the map's `splats` table.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub splats: Option<SplatChannels>,
    /// For `splatDistrTex` only, and only when the map has them: its detail
    /// normal splats.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail_normals: Option<DetailNormals>,
    pub errors: Vec<String>,
}

/// A map's detail normal splats, the textures `splatDetailNormalTex1` to `4`
/// that the engine blends into the ground's normal with the splat
/// distribution.
#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DetailNormals {
    /// How many textures the engine gives the shader, numbered from 1. A slot
    /// whose file will not load still counts: the engine draws a flat one.
    pub count: u8,
    /// Whether each texture's alpha is also a grey detail colour
    /// (`splatDetailNormalDiffuseAlpha`, or `alpha` in the table form).
    pub alpha: bool,
}

impl DetailNormals {
    /// The most textures the engine loads (`NUM_SPLAT_DETAIL_NORMALS`).
    pub const SLOTS: usize = 4;

    /// The detail normals for the names a map lists, in order from 1, or
    /// `None` when the engine draws none. The engine turns them on when any
    /// listed name is not empty (`CSMFReadMap::Initialize`), whether or not
    /// `splatDistrTex` is set, and loads the first [`Self::SLOTS`].
    pub fn from_listed(names: &[String], alpha: bool) -> Option<Self> {
        names.iter().any(|n| !n.is_empty()).then(|| Self {
            count: names.len().min(Self::SLOTS) as u8,
            alpha,
        })
    }

    /// The slot, from 0, that a `splatDetailNormalTex<N>` key names, for N
    /// from 1 to 4, matched case-insensitively.
    pub fn slot(key: &str) -> Option<usize> {
        let n: usize = key
            .to_lowercase()
            .strip_prefix("splatdetailnormaltex")?
            .parse()
            .ok()?;
        (1..=Self::SLOTS).contains(&n).then(|| n - 1)
    }
}

/// A map's `splats.texScales` and `splats.texMults`: per channel of the splat
/// distribution, how many times a world unit its layer repeats and how strongly
/// it counts. The engine reads each as four numbers, a table or a string of
/// four, and takes its default for the whole of either when it cannot read all
/// four (`CMapInfo::ReadSplats`, `LuaTable::GetFloat4`).
#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SplatChannels {
    pub tex_scales: [f32; 4],
    pub tex_mults: [f32; 4],
}

impl SplatChannels {
    /// The engine's `texScales` when a map gives none: `SMF_DETAILTEX_RES`,
    /// the plain detail texture's tiling.
    pub const DEFAULT_SCALES: [f32; 4] = [0.02; 4];
    pub const DEFAULT_MULTS: [f32; 4] = [1.0; 4];

    /// The channels from whatever the map gave for each, in the engine's way:
    /// all four numbers, or the default for that whole field.
    pub fn from_read(scales: Option<[f32; 4]>, mults: Option<[f32; 4]>) -> Self {
        Self {
            tex_scales: scales.unwrap_or(Self::DEFAULT_SCALES),
            tex_mults: mults.unwrap_or(Self::DEFAULT_MULTS),
        }
    }
}

impl Default for SplatChannels {
    fn default() -> Self {
        Self::from_read(None, None)
    }
}

/// Four numbers from a string such as `"0.01 0.02 0.02 0.01"`, the other form
/// `LuaTable::GetFloat4` accepts. `None` unless the first four words are all
/// numbers.
pub fn parse_float4(s: &str) -> Option<[f32; 4]> {
    let mut words = s.split_whitespace().map(|w| w.parse::<f32>().ok());
    let mut out = [0.0; 4];
    for slot in &mut out {
        *slot = words.next()??;
    }
    Some(out)
}

/// One game's resolved header art in the batch `game-headers` output. `data_url`
/// is absent when the game has no usable loadpicture/folder art.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameHeaderItem {
    /// The game's display name (matches `GameItem.name`), for keying in the UI.
    pub name: String,
    /// Cache file name, served over `coilbox://unitsyncheader/`. Set whenever the
    /// resolved art reached disk, and preferred by callers over `dataUrl`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Only set when there was no cache dir, or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
}

/// Output of the batch `game-headers` mode: header art for every game in one
/// Init, for the Games grid. Keyed on cheap file identity (not sync-checksum).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameHeadersOutput {
    pub headers: Vec<GameHeaderItem>,
    pub errors: Vec<String>,
}

/// A rendered heightmap, returned by the lazy `heightmap` mode: a downscaled
/// grayscale PNG plus the world-height bounds needed for correct displacement.
///
/// `asset` and `assetSkipped` only appear when the caller asked for hub assets
/// (`--asset-dir`), and then exactly one of them is set. The asset is the full
/// resolution 16 bit grid rather than the downscaled picture above, which is the
/// whole of #1627.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HeightmapOutput {
    /// Cache file name, served over `coilbox://unitsyncthumb/`. Set whenever the
    /// render reached disk, and preferred by callers over `dataUrl`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Grey WebP `data:` URL of the (downscaled) heightmap, only set when there
    /// was no cache dir or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// Full heightmap dimensions `(mapx+1, mapy+1)` before downscaling (its ratio
    /// is the map's true aspect ratio).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// World height at infomap value 0 (where the flat water plane sits).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_height: Option<f32>,
    /// World height at infomap value 65535.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_height: Option<f32>,
    /// World height at the picture's black, and at its white (issue #1730).
    ///
    /// Not [`Self::min_height`] and [`Self::max_height`]: the picture is
    /// rescaled into the window its own samples occupy, so a reader that
    /// displaced it by the map's range would flatten every map whose heights do
    /// not reach both ends of the 16 bit scale. Absent when the picture did not
    /// render.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture_min_height: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture_max_height: Option<f32>,
    /// The same picture stored as the hub's `overlay:height` asset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
    /// Why there is no asset, when one was asked for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_skipped: Option<MapOverlaySkip>,
    pub errors: Vec<String>,
}

/// The map's raw heights, returned by the lazy `height-field` mode: the file the
/// grid was written to plus the bounds its words span (issue #1490).
///
/// No inline fallback. The grid runs to tens of megabytes on a large map, which
/// is not something to put on the bridge as base64, so without a cache directory
/// this mode reports the failure and the caller goes quiet.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HeightFieldOutput {
    /// Cache file name, served over `coilbox://unitsyncthumb/`. Little endian
    /// `u16` words, row major, `width * height` of them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Grid dimensions, `(mapx+1, mapy+1)`, which is the engine's own corner
    /// grid at 8 elmo spacing.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// World height at word 0, and at word 65536. The engine's conversion is
    /// `minHeight + word * (maxHeight - minHeight) / 65536`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_height: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_height: Option<f32>,
    pub errors: Vec<String>,
}

/// Where a placed feature was read from (issue #5849).
#[derive(Serialize, Deserialize, Default, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FeatureSource {
    /// The feature block in the map's `.smf` file.
    #[default]
    Smf,
    /// The `objectlist` of the map's `mapconfig/featureplacer/config.lua`, which
    /// the FeaturePlacer gadget turns into features when the match starts.
    FeaturePlacer,
}

/// One feature a map places: a tree, a rock, a geothermal vent (issues #5837 and
/// #5849).
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct PlacedFeature {
    /// The feature type's name, lowercased as the engine lowercases it before it
    /// looks the def up, so it is the `name` of the matching `FeatureTypeDef`
    /// from the feature defs read.
    #[serde(rename = "type")]
    pub kind: String,
    /// World position in elmos. `y` is the height the `.smf` file stores, which
    /// the engine does not use: it stands the feature on the ground at `x` and
    /// `z`. A feature the feature placer lists has no height, so its `y` is 0
    /// and the viewer stands it on the ground.
    pub x: f32,
    pub y: f32,
    pub z: f32,
    /// Which way it faces, in radians about the up axis. 0 faces +z, which is
    /// south, and a positive angle turns it toward +x, which is east.
    pub rotation: f32,
    /// Which of the map's two sources listed it.
    #[serde(default)]
    pub source: FeatureSource,
}

/// Output of the `--map-features` mode: every feature a map places, the `.smf`
/// file's in the order it lists them, then the feature placer's in the order its
/// `objectlist` does (issues #5837 and #5849).
///
/// Other Lua conventions a map can place features by are not read.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MapFeaturesOutput {
    pub features: Vec<PlacedFeature>,
    pub errors: Vec<String>,
}

/// The map's raw metal density grid, returned by the lazy `metal-field` mode: the
/// file the grid was written to plus the extractor radius the map declares.
///
/// No inline fallback, for the same reason as [`HeightFieldOutput`]: without a
/// cache directory this mode reports the failure and the caller goes quiet.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MetalFieldOutput {
    /// Cache file name, served over `coilbox://unitsyncthumb/`. One byte per
    /// sample as `GetInfoMap "metal"` returned it, row major, `width * height`
    /// of them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Grid dimensions, `(mapx/2, mapy/2)`, as `GetInfoMapSize "metal"` gives them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The map's `extractorRadius` in elmos, when it declares one. Absent when
    /// the map declares none, and the caller then applies the engine's default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extractor_radius: Option<f32>,
    pub errors: Vec<String>,
}

/// One map overlay layer encoded as the asset the hub takes, written to disk.
///
/// Like [`UnitBuildpicAsset`], the bytes stay out of the JSON and the file goes
/// in the asset directory for the uploader (#1633) to read off `path`.
///
/// There is no `source_member` here. A unit's picture is an archive member and a
/// map's overlay is not: unitsync produces it from the map file, so the raw
/// samples are the only source bytes there are.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MapOverlayAsset {
    /// The hub's variant name for this layer, e.g. `overlay:metal`.
    pub variant: String,
    /// How the bytes were produced. Always `extracted` here: a map layer is read
    /// out of the archive's infomaps rather than drawn.
    pub origin: String,
    /// The name the archive this was read out of declares for itself, which is
    /// what the hub row's `source_archive` holds. See
    /// [`crate::archive::archive_name_for_map`] for why a map's repeats its
    /// `map_name`.
    pub source_archive: String,
    /// Absolute path to the encoded file, named after `hash`.
    pub path: String,
    /// sha256 of the encoded bytes. The hub's object path component.
    pub hash: String,
    /// sha256 of the infomap samples as `GetInfoMap` returned them, before any
    /// colouring or encoding. Identity and dedupe compare on this, because it
    /// does not move when the encoder does.
    pub source_hash: String,
    pub encode_profile: String,
    pub mime: String,
    /// The encoded grid, which is the infomap's own sample counts: an overlay
    /// class has no edge cap, so nothing is downscaled.
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
    /// World height at sample 0 and at sample 65535, for `overlay:height` and
    /// nothing else. They are what turn samples back into elmos and nothing
    /// downstream can recover them from the image, so they travel with the asset
    /// rather than beside it: whatever uploads the bytes has to put these on the
    /// row in the same request (spec 13.2).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_height: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_height: Option<f32>,
}

/// Why a map produced no overlay asset. Each is a different answer and only some
/// of them are anyone's bug.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum MapOverlaySkip {
    /// The map has no infomap of this kind, so there is nothing to store.
    NoSource,
    /// `minimap` only: the texture is one repeated colour, so it is a blank
    /// square rather than a picture of the map (issue #1658). Storing it would
    /// beat the placeholder a consumer generates from the map's name, which is
    /// the better of the two.
    Blank,
    /// The infomap is there and the read failed, which is coilbox's problem.
    ReadFailed,
    /// `overlay:height` only: the samples read and the world-height bounds did
    /// not, so what the samples mean is unknown. Storing them anyway would put a
    /// grid of numbers in the hub that nothing can convert to elmos.
    NoBounds,
    /// libwebp refused it.
    EncodeFailed,
    /// Encoded past the class's byte cap, which the hub also applies.
    TooLarge,
    /// Encoded, and the file could not be written to the asset directory.
    NotWritten,
}

/// A rendered metal infomap, returned by the lazy `metalmap` mode: a downscaled
/// green-on-transparent RGBA PNG marking where mexes can extract, for overlaying
/// on the minimap. Transparent where there's no metal, so it reads over the map.
///
/// `asset` and `assetSkipped` only appear when the caller asked for hub assets
/// (`--asset-dir`), and then exactly one of them is set. They carry the density
/// values rather than the picture above, which is the whole of #1626.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MetalmapOutput {
    /// Cache file name, served over `coilbox://unitsyncthumb/`. Set whenever the
    /// render reached disk, and preferred by callers over `dataUrl`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// RGBA PNG `data:` URL of the (downscaled) metal infomap, only set when there
    /// was no cache dir or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// Metal infomap dimensions before downscaling (its ratio is the map's aspect).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The raw density stored as the hub's `overlay:metal` asset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
    /// Why there is no asset, when one was asked for.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_skipped: Option<MapOverlaySkip>,
    pub errors: Vec<String>,
}

/// A map's terrain-type infomap, returned by the `typemap` mode: the raw type
/// indices stored as the hub's `overlay:type` asset.
///
/// No picture and no cache file, unlike the metal and height modes. Nothing in
/// coilbox draws a type map, so there is no display output to share the read
/// with, and the mode does nothing at all without `--asset-dir`.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TypemapOutput {
    /// Type infomap dimensions, `(mapx/2, mapy/2)`, the same grid the metal
    /// infomap is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    /// The raw type indices stored as the hub's `overlay:type` asset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<MapOverlayAsset>,
    /// Why there is no asset. Exactly one of this and `asset` is always set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_skipped: Option<MapOverlaySkip>,
    pub errors: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameItem {
    pub name: String,
    /// The game's own archive.
    pub primary_archive: Archive,
    /// Archives the game depends on (its primary archive excluded).
    pub dependency_archives: Vec<Archive>,
    /// The paths of the loose folders among them, which the plugin needs to find
    /// a saved read of the game (issue #7218).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub dependency_folders: Vec<String>,
    /// Dependencies no installed archive satisfies, as the engine names them.
    /// Always present, empty when everything resolves, so a missing key means an
    /// older worker rather than a healthy game.
    pub missing_dependencies: Vec<String>,
    /// modinfo metadata (name, shortname, version, description, ...).
    pub info: BTreeMap<String, String>,
    /// Non-fatal unitsync diagnostics attributed to this game during the scan.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

/// A faction/side of a game, with its commander/start unit.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Side {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_unit: Option<String>,
    /// Human-friendly name of the start unit (from `GetFullUnitName`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub start_unit_name: Option<String>,
}

/// One unit available in a game (from `GetUnitName`/`GetFullUnitName`).
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitEntry {
    pub name: String,
    /// Human-friendly name of the unit (from `GetFullUnitName`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_name: Option<String>,
}

/// Output of the lazy `game` mode: a game's sides and unit count (requires
/// loading the game's archive set, so it's fetched on demand, not during scan).
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GameInfoOutput {
    pub sides: Vec<Side>,
    pub unit_count: u32,
    /// Every unit in the game, sorted by internal name.
    pub units: Vec<UnitEntry>,
    /// Game options (from modoptions.lua), when present.
    pub options: Vec<ConfigOption>,
    /// Sync checksum (from GetPrimaryModChecksum via the primary archive) —
    /// hashes the archive plus its dependencies, so it's computed lazily here,
    /// not during the enumeration scan.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// One unit in the reusable unit dataset: its internal name, friendly name, and
/// the internal names of the units it can build (`buildoptions`, lowercased). The
/// general graph the build-tree viewer, unit include/exclude settings, and the
/// campaign unit restrictions can all read from.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitDatasetEntry {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub full_name: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub build_options: Vec<String>,
    /// Whether the unit can move (a mobile unit) vs a static building — derived
    /// from the unitdef's speed. Static buildings are `false`.
    pub mobile: bool,
    /// The unitdef's `objectname`: the model file the engine draws this unit
    /// with, resolved against `objects3d/`. Often carries no extension, in which
    /// case the engine tries `.3do` then `.s3o`. Absent for a unit that names no
    /// model at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub object_name: Option<String>,
    /// The unitdef's `footprintx`/`footprintz`: how much ground the unit stands
    /// on, in build squares. `Game.footprintScale` times `Game.squareSize` elmos
    /// each, which is 16. One square for a unit that declares nothing, the same
    /// floor the engine applies.
    pub footprint_x: u32,
    pub footprint_z: u32,
    /// The unitdef's `maxSlope` in degrees, clamped to the 0..89 the engine
    /// clamps it to. This is what decides whether a building will stand on a
    /// piece of ground: the engine turns it into `40 * tan(maxSlope)` elmos of
    /// height difference it will tolerate across the footprint.
    ///
    /// `None` on a line written before this field existed, which is not the
    /// same as zero. Zero is a def asking for flat ground, `None` is a dataset
    /// that cannot answer the question.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_slope: Option<f32>,
    /// Whether the building sits on the water rather than on the seabed, from
    /// the unitdef's `floater` or its having a `waterline`. A floater is exempt
    /// from the slope test wherever the ground is below sea level.
    pub float_on_water: bool,
    /// The unitdef's `minWaterDepth`/`maxWaterDepth`, the other half of the
    /// engine's `CheckTerrainConstraints`: the ground under every square of the
    /// footprint must lie in `[-maxWaterDepth, -minWaterDepth]`. A naval yard
    /// declares a `minWaterDepth` so it can only go in the sea, a land building
    /// declares a `maxWaterDepth` of 0 so it cannot.
    ///
    /// `None` on a line written before these fields existed, for the same
    /// reason `max_slope` is. The engine's own defaults are -10e6 and +10e6, a
    /// band so wide it refuses nothing, and a line that predates the fields is
    /// not claiming that band.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_water_depth: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_water_depth: Option<f32>,
    /// The unitdef's `waterline`: how far below the water a floater sits.
    /// `GetBuildHeight` levels a floater to `-waterline` rather than to the
    /// ground, so without it a floater cannot be judged at all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub waterline: Option<f32>,
    /// Everything else the unitdef declares that is worth reading next to the
    /// unit: `health`, `metalCost`, `energyCost`, `buildTime`, `sightDistance`,
    /// `maxVelocity`, `range`, and a `weapons` array of one object per weapon.
    /// `shared/unitdef-stats.json` writes the list down.
    ///
    /// Deliberately untyped. The hub stores these as schemaless JSON and renders
    /// what arrives, so a stat added to the Lua shim reaches a unit page without
    /// a struct field, and a key a def does not declare is simply not here. An
    /// absent key and a zero are different answers: zero is a claim about the
    /// game, absent is a fact about what could be read.
    #[serde(skip_serializing_if = "serde_json::Map::is_empty")]
    pub stats: serde_json::Map<String, serde_json::Value>,
    /// What this unit can turn into: a morph, an upgrade, a tech level
    /// (issue #2063). One object per edge, each holding `into` (the target's
    /// lowercased def key) plus whatever conditions the game declared beside
    /// it, lowercased and passed through as written.
    ///
    /// Deliberately untyped, for the reason `stats` is. Four games spell the
    /// conditions four ways: `research` and `require` in SplinterFaction,
    /// `morphcost` and `level` in Zero-K, `xp` and `rank` in the shared morph
    /// gadget's documentation, `facing` and `tech` in Spring 1944. A struct
    /// naming today's set would be wrong by the fifth game. Beyond All Reason's
    /// evolution edges carry only `evolves: true` (issue #2152).
    ///
    /// Empty for a unit that morphs nowhere and for a line written before the
    /// column existed. The two are the same claim here, which they are not for
    /// `max_slope`: an edge nobody reported and an edge that does not exist
    /// both mean no reader should draw one.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub morph_targets: Vec<serde_json::Map<String, serde_json::Value>>,
    /// The unit this def borrows its name from, out of
    /// `customparams.i18nfromunit` (issue #2686). `None` for the ordinary unit,
    /// which names itself.
    ///
    /// Beyond All Reason's `luaui/i18nhelpers.lua` looks a redirected unit up
    /// under `units.names.<i18nfromunit>` rather than under its own key, and its
    /// commander variants use it to borrow the name of the commander they are
    /// made from. Without it `armcomcon` reads as `armcomcon` where the game
    /// reads Armada Commander.
    ///
    /// Not serialised: it is read once, while the localisation file is open, and
    /// what comes out of that is `full_name`. Keeping it out leaves the payload
    /// the hub and the app already parse exactly as it was.
    #[serde(skip)]
    pub name_from: Option<String>,
}

/// Output of the lazy `--unit-dataset` mode: the whole game's unit graph (units +
/// their `buildoptions` edges). Loaded on demand (mounts the game's archive set),
/// never produced during the scan. Disk-cached like `GameInfoOutput`, in its own
/// key namespace.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitDatasetOutput {
    /// Every unit in the game, sorted by internal name.
    pub units: Vec<UnitDatasetEntry>,
    /// Sync checksum (from GetPrimaryModChecksum) — hashes the archive plus its
    /// dependencies, so it's computed lazily here, not during the scan.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// Output of the lazy `--unit-defs` mode: every key the game declares for every
/// unit, read out of the game's own def pipeline (issue #1269).
///
/// `UnitDatasetOutput` above is the curated read: a fixed set of fields a tech
/// tree and an encyclopedia page need. This is the whole table, typed nowhere,
/// because an editor has to offer the keys nobody curated and a game's own
/// `customparams` mean whatever that game's Lua says they mean.
///
/// Everything here is what the game says, and only that. A tweak a player makes
/// is a separate, sparse set of overrides held against these values (issue
/// #1271), so nothing user-supplied ever belongs in this struct.
///
/// One document for the whole game rather than a record per unit: the def
/// pipeline builds every unit in one pass, post-processing scripts read across
/// units while it does, and there is no cheaper way to read one unit than to
/// read them all. The cache is keyed on the game's sync checksum, which is one
/// identity for the whole set, and matches.
/// One game's `language/<code>/units.json`, keyed by lowercased def key.
///
/// A translation is sparse against English: a locale file names the units
/// somebody has translated and says nothing about the rest, and the game's own
/// i18n module falls back to English for a key it has no entry for.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct LanguageUnitText {
    /// `units.names`: what a person reads instead of `corcom`.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub names: BTreeMap<String, String>,
    /// `units.descriptions`: the one-line tooltip under that name.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub descriptions: BTreeMap<String, String>,
}

impl LanguageUnitText {
    /// Whether this locale said anything at all, which is what decides if it is
    /// worth carrying.
    pub fn is_empty(&self) -> bool {
        self.names.is_empty() && self.descriptions.is_empty()
    }
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitDefsOutput {
    /// Every unit, keyed by its lowercased def key, which is the key
    /// [`UnitDatasetEntry::name`] carries so the two join.
    ///
    /// Each value is the unitdef table as the game left it, including its
    /// `customparams`, its `buildoptions`, and the `weapondefs` a game that
    /// declares its weapons inside the unit puts there. A Lua table whose keys
    /// are exactly 1..n arrives as an array and every other table as an object.
    /// A value that is not a number, string, boolean or table arrives as null,
    /// which says the game declared the key and this could not read it. An
    /// absent key says the game declared nothing.
    pub units: serde_json::Map<String, serde_json::Value>,
    /// The game's shared weapondef table, keyed by lowercased weapondef name.
    /// A unitdef's `weapons` list names entries here, and a game that hoists
    /// its weapons out of the unit keeps them nowhere else.
    pub weapon_defs: serde_json::Map<String, serde_json::Value>,
    /// The game's armour classes, from `gamedata/armordefs.lua`: class name to
    /// whatever the game listed as its members, ordinarily an array of unit
    /// def keys. The engine assigns a unit's armour class purely from which of
    /// these lists names it (`CDamageArrayHandler::Init`, `UnitDef::armorType`
    /// in RecoilEngine), always trying `"default"` first regardless of what a
    /// game writes here, so a unit named nowhere in this table is in that
    /// class rather than in none (issue #2645).
    pub armor_defs: serde_json::Map<String, serde_json::Value>,
    /// The game's movement classes, from `gamedata/movedefs.lua`, each as the
    /// table the game wrote, in the order the engine numbers them. Only the run
    /// from the first entry to the first gap, because that is all
    /// `MoveDefHandler::Init` in RecoilEngine reads. A unit's `movementclass`
    /// has to name one of these or the engine drops the unit (issue #3255).
    pub move_defs: Vec<serde_json::Value>,
    /// The units the game's own def loader could not read, in its own words.
    ///
    /// The loader runs each unit file under `pcall` and logs the ones that
    /// raise, so a broken unit costs that unit and not the scan. Without this
    /// the unit would simply be absent, with nothing to say whether the game
    /// ships it.
    pub unit_errors: Vec<String>,
    /// What the game calls its units in each `language/<code>/units.json` it
    /// ships, keyed by that language code.
    ///
    /// Empty for a game that names its units in its unitdefs, which is every
    /// game here but Beyond All Reason. BAR writes no `name`, no `humanName`
    /// and no `description` in any of its 564 unitdefs and keeps both in these
    /// files instead, so an editor that only reads the def has nothing to show
    /// and nothing to edit for the game most people are modding (issue #2650).
    ///
    /// One entry per translation rather than English alone, because a rename
    /// made against English alone leaves BAR's German, Spanish, French, Russian
    /// and Chinese players reading the old name (issue #2672).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub language_text: BTreeMap<String, LanguageUnitText>,
    /// What the game's own `unitdefs_post.lua` and `weapondefs_post.lua`
    /// changed in each definition (issue #3054), so a copy can go back into
    /// the game with the values its files give rather than the ones the post
    /// files left. Absent when the game's loader never ran a post file by
    /// either name, which leaves nothing to compare.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub before_post: Option<crate::beforepost::BeforePost>,
    /// Sync checksum (from GetPrimaryModChecksum), over the archive plus every
    /// dependency. Also this dataset's cache key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// One Lua file that names a custom parameter, and how it names it.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomParamSite {
    /// VFS path inside the game's archives, e.g.
    /// `luarules/gadgets/unit_paralyze_damage_multiplier.lua`.
    pub file: String,
    /// How many times the file reads the parameter.
    pub reads: u32,
    /// How many times the file assigns to it. A game's own def post-processing
    /// writes parameters onto units, and the file that sets one answers "what
    /// is this?" as well as one that acts on it, so the two are counted apart
    /// rather than merged.
    pub writes: u32,
}

/// Which of a game's Lua files name one custom parameter.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomParamConsumers {
    /// The files, most mentions first. Capped, so this may be shorter than
    /// [`CustomParamConsumers::files`].
    pub sites: Vec<CustomParamSite>,
    /// How many files name the parameter in total, including any the cap left
    /// out. A parameter named in one file has an answer, and one named in forty
    /// does not, so the count is what a reader needs before the list.
    pub files: u32,
}

/// Output of the `--custom-params` mode: which of a game's own Lua files name
/// each custom parameter (issue #2661).
///
/// The engine ignores custom parameters completely, so their meaning lives only
/// in the game's Lua. This is a text search over that Lua, keyed by lowercased
/// parameter name, which is the casing both the def table and the engine's own
/// `customParams` table use. Unit and weapon parameters share one index,
/// because a read names a key and not the kind of def it came off.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CustomParamsOutput {
    /// Parameter name, lowercased, to the files that name it.
    pub params: std::collections::BTreeMap<String, CustomParamConsumers>,
    /// How many files read `customParams` without naming a key: passing the
    /// whole table on, or building it. Those files read parameters this cannot
    /// attribute, so a parameter with no named consumer is "nothing names this,
    /// and N files read the table whole" rather than "nothing reads this".
    pub whole_table_files: u32,
    /// How many Lua files were read.
    pub files_scanned: u32,
    /// Whether a cap stopped the walk before it had seen the whole archive, so
    /// an absent answer may be this rather than the game.
    pub truncated: bool,
    /// Sync checksum (from GetPrimaryModChecksum), over the archive plus every
    /// dependency. Also this scan's cache key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// One kind of feature (a tree, a rock, a wreck, a heap) the engine would load,
/// read the way the engine's `CFeatureDefHandler::CreateFeatureDef` reads it
/// (issue #5836).
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FeatureTypeDef {
    /// The def's name, lowercased, which is how the engine names it and how a
    /// unit's `corpse`, a feature's `featureDead` and a map's feature list refer
    /// to it. A feature a unit carries is `<unit>_<name>`.
    pub name: String,
    /// The def's `object`: the model file, in the form a unitdef's `objectname`
    /// takes, so the model reader that takes an `objectname` takes this. Absent
    /// for a feature that has no model, such as a geothermal vent a game draws
    /// another way.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub object: Option<String>,
    /// Footprint in build squares, as `footprintX` states it. At least 1, which
    /// is what the engine makes of an absent or smaller value.
    pub footprint_x: u32,
    /// Footprint in build squares, as `footprintZ` states it.
    pub footprint_z: u32,
    pub metal: f64,
    pub energy: f64,
    /// Whether a builder can reclaim it. Without a `reclaimable` key the engine
    /// answers `true` unless the def says `indestructible`.
    pub reclaimable: bool,
    /// Whether it blocks units and building. `true` unless the def says not.
    pub blocking: bool,
    /// Whether it is a geothermal vent, which the engine takes from this key and not from the
    /// name.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub geo_thermal: bool,
}

/// Output of the `--feature-defs` mode: every feature type the engine would load
/// for a game, and for that game on a given map (issue #5836).
///
/// One list rather than one per source. The engine builds it from the game's
/// `features/` folder, the map archive's `features/` folder and each unit's
/// `featuredefs` table (its corpse and heap, named `<unit>_<name>`), and a
/// feature a later source overrides is one entry, so a reader gets the answer
/// the engine would act on.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FeatureDefsOutput {
    /// Every feature type, in name order.
    pub features: Vec<FeatureTypeDef>,
    /// Sync checksum (from GetPrimaryModChecksum), over the archive plus every
    /// dependency. Part of this read's cache key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// One drawable batch inside a piece: an indexed triangle list whose corners all
/// sample the same texture. An `.s3o` piece is always one batch, because the
/// format binds one texture per model. A `.3do` piece is one batch per distinct
/// texture its faces name, which is what makes both formats fit this shape.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelGroup {
    /// Which entry of [`UnitModelOutput::textures`] this batch samples. `None`
    /// for a `.3do` face that named no texture at all and whose Total
    /// Annihilation palette entry could not be resolved to a real colour
    /// either.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub texture: Option<String>,
    /// x, y, z per vertex.
    pub positions: Vec<f32>,
    /// x, y, z per vertex.
    pub normals: Vec<f32>,
    /// u, v per vertex.
    pub uvs: Vec<f32>,
    /// Three indices per triangle, into this batch's own vertices.
    pub indices: Vec<u32>,
}

/// One piece of the model tree, with its geometry already triangulated. Mirrors
/// the `Piece` both reader crates expose: a name, a translation from the parent,
/// and children. A piece with no groups is hierarchy only (a flare or aim point).
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelPiece {
    pub name: String,
    pub offset: [f32; 3],
    pub groups: Vec<ModelGroup>,
    pub children: Vec<ModelPiece>,
}

/// One texture the model asks for, and what became of it. `file` empty means
/// nothing in the archive matched, which the viewer says on screen rather than
/// drawing an untextured mesh that looks like a bug.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelTexture {
    /// The name as the model file gives it, and the key groups refer to.
    pub name: String,
    /// The archive member it resolved to. Empty when nothing matched.
    pub source: String,
    /// The file written into the texture cache dir, which the webview loads over
    /// the asset protocol. Empty when nothing matched.
    pub file: String,
    /// A `.3do` name listed in the game's `unittextures/tatex/teamtex.txt`: a
    /// region the engine paints in the player's colour. The file behind it is a
    /// flat magenta placeholder, so it is not read and the viewer picks a colour
    /// instead. Nobody has ever seen a magenta commander in a game.
    pub team_colour: bool,
    /// A `.3do` face named no texture at all and named this entry of the Total
    /// Annihilation palette instead (`unittextures/tatex/palette.pal`). `name`
    /// is a synthetic key rather than anything the model file stores, one per
    /// palette entry the model actually uses, so two faces sharing an entry
    /// share a material and two different entries never do.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub palette_colour: Option<[u8; 3]>,
}

/// Output of `--unit-model`: one unit's model, read out of a game archive and
/// flattened so the viewer draws `.s3o` and `.3do` the same way.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UnitModelOutput {
    /// `"s3o"` or `"3do"`. Empty when nothing was read.
    pub format: String,
    /// The archive member the model came from, as the archive stores it.
    pub path: String,
    pub radius: f32,
    pub height: f32,
    pub mid: [f32; 3],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<ModelPiece>,
    pub textures: Vec<ModelTexture>,
    /// An `.s3o`'s second texture: glow in red, reflectivity in green, and in
    /// alpha the one-bit mask that says whether a pixel is drawn at all. Only
    /// that last channel is drawn, as the cut-out the engine discards on.
    ///
    /// Named after the header's own field. The name before it was `team_mask`,
    /// which was wrong: the team-colour mask is the first texture's alpha
    /// (issue #1910).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub texture2: Option<ModelTexture>,
    /// Faces a `.3do` names no texture for and whose Total Annihilation palette
    /// entry this could not resolve to a real colour, because
    /// `unittextures/tatex/palette.pal` was not found in the archive or the
    /// entry named is outside the 256 the file holds. Drawn plain grey, so the
    /// count is reported rather than hidden. A face whose entry did resolve is
    /// drawn in its real colour and is not counted here.
    pub palette_faces: u32,
    /// The team-colour mask is the first texture's alpha turned over: an Assimp
    /// model whose metafile leaves `invertteamcolor` on.
    #[serde(default)]
    pub invert_team_colour: bool,
    pub errors: Vec<String>,
}

/// One model of a `--unit-models` batch: where the flattened model was written,
/// rather than the model itself (issue #1684).
///
/// The bytes stay out of the JSON for the same reason the textures already do. A
/// flattened model is a list of floats per vertex and runs to megabytes, and a
/// blueprint asks for twenty at once, so the batch writes each one into the
/// model-texture cache and names it. The webview reads it back over the
/// `unitmodel` asset protocol root, beside the textures it refers to.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnitModelFile {
    /// The file in the model-texture cache dir. Holds one [`UnitModelOutput`]
    /// as JSON.
    pub file: String,
    /// The archive member the model came from, which is what the file is named
    /// after: two units sharing one model share one file.
    pub path: String,
    /// `"s3o"` or `"3do"`.
    pub format: String,
}

/// Output of `--unit-models`: a batch of units' models read in one archive
/// mount, written to the model-texture cache.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitModelsOutput {
    /// Keyed by the `objectname` as asked for, so a caller looks up what it
    /// sent rather than what the archive called it.
    pub models: BTreeMap<String, UnitModelFile>,
    /// The objects that produced no model, and why. An object is in exactly one
    /// of the two maps.
    pub skipped: BTreeMap<String, String>,
    pub errors: Vec<String>,
}

/// A top down render encoded as the asset the hub takes, written to disk.
///
/// Everything else in the corpus is extracted from an archive. This one is
/// generated, which is why it carries the two fields that say what generated it:
/// `model_digest` names what was drawn and `renderer_version` names what drew it.
/// Together they are what `source_hash` is over.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnitRenderAsset {
    /// The hub's variant name, `render:<angle>`.
    pub variant: String,
    /// How the bytes were produced. Always `rendered` here, against `extracted`
    /// for everything read straight out of an archive.
    pub origin: String,
    /// The name the archive the model was read out of declares for itself, which
    /// is what the hub row's `source_archive` holds. A render is drawn rather
    /// than read, and it is drawn from a model that came out of an archive, so
    /// the provenance is the same question with the same answer.
    pub source_archive: String,
    /// Absolute path to the encoded file, named after `hash`.
    pub path: String,
    /// sha256 of the encoded bytes. The hub's object path component.
    pub hash: String,
    /// The identity dedupe and the have check compare on, over the render's
    /// inputs rather than its pixels. See `assetencode::render_source_hash`.
    pub source_hash: String,
    /// The archive member the model was read from.
    pub source_member: String,
    /// sha256 over the model file and its textures, the part of `source_hash`
    /// that comes out of the archive.
    pub model_digest: String,
    /// Which renderer drew it, declared by the webview side that did the drawing.
    pub renderer_version: u32,
    /// The footprint the frame was taken on, in build squares. Reported because
    /// the consumer insets the bleed by one square to get back to it, and the hub
    /// does not hold footprints.
    pub footprint_x: u32,
    pub footprint_z: u32,
    pub encode_profile: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

/// Why a unit produced no render asset.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum RenderSkip {
    /// The pixels are not the shape this footprint frames to. The hub cannot
    /// check this, because it does not hold footprints, so it is checked here or
    /// nowhere.
    MisFramed,
    /// The pixel buffer is missing, unreadable, or not `width * height * 4` long.
    NoPixels,
    /// An angle the vocabulary does not list, which the hub would refuse too.
    UnknownAngle,
    /// The game archive has no model for this unit's `objectname`.
    NoModel,
    /// libwebp refused it.
    EncodeFailed,
    /// Encoded past the class's byte cap, which the hub also applies.
    TooLarge,
    /// Encoded, and the file could not be written to the asset directory.
    NotWritten,
}

/// Output of `--unit-render`: one unit's top down render, encoded from pixels the
/// webview drew.
///
/// Exactly one of `asset` and `assetSkipped` is set. `dataUrl` carries the
/// encoded bytes back as well, unlike the extraction modes: there is one render
/// per call rather than a roster of them, and the caller drew the picture and has
/// a reason to look at what came out of the encoder.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UnitRenderOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<UnitRenderAsset>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_skipped: Option<RenderSkip>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    pub errors: Vec<String>,
}

/// One unit to work out a render key for: which model, and the footprint the
/// render will be framed on.
///
/// The footprint comes from the caller rather than from the archive on purpose.
/// `--unit-render` frames the pixels with the footprint it is given, so a key
/// derived from a different one would name a picture nobody is going to draw.
#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnitRenderKeyRequest {
    /// The unit's internal name, which is what the hub keys a unit picture on.
    pub unit: String,
    /// The unitdef's `objectname`, which is what the model is found by.
    pub object: String,
    pub footprint_x: u32,
    pub footprint_z: u32,
}

/// What a unit's render will be called before anybody draws it (issue #1672).
///
/// `source_hash` is the whole point: it is what the have check compares on, and
/// every field it is over is here, so a caller can ask the hub whether it already
/// holds this picture and only render the ones it does not.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnitRenderKey {
    /// The `objectname` the digest was taken of, echoed because several units
    /// share one model and the caller may want to draw it once.
    pub object_name: String,
    /// The archive member the model was read from.
    pub source_member: String,
    /// sha256 over the model file and its textures as the archive stores them.
    pub model_digest: String,
    /// The hub's variant name, `render:<angle>`.
    pub variant: String,
    pub renderer_version: u32,
    pub footprint_x: u32,
    pub footprint_z: u32,
    /// What the footprint frames to, which is part of the identity and also what
    /// the caller has to draw for the render to be accepted.
    pub width_px: u32,
    pub height_px: u32,
    /// The identity the have check compares on. See
    /// `assetencode::render_source_hash`.
    pub source_hash: String,
}

/// Output of `--unit-render-keys`: what a batch of units' renders would be
/// called, without drawing any of them.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitRenderKeysOutput {
    /// Keyed by the unit's internal name, as asked for, then by the variant.
    ///
    /// Two maps rather than one because a unit has a key per angle now
    /// (issue #1951), and all of them come out of one mount: the archive read is
    /// the model digest, which every angle of a unit shares. Asking per angle
    /// would be one `AddAllArchives` each, which is the cost #1684 and #1720
    /// exist to have removed.
    pub keys: BTreeMap<String, BTreeMap<String, UnitRenderKey>>,
    /// The name the game archive declares for itself, which is what a hub row's
    /// `source_archive` holds. One per batch rather than one per key, because a
    /// batch is one game.
    ///
    /// Here so a caller can hand `--unit-render` the whole of what it would
    /// otherwise mount to work out (issue #1720). Empty when the mount failed,
    /// which is also when there are no keys.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub source_archive: String,
    /// The units that got no key, and why. A unit is in exactly one of the two
    /// maps.
    pub skipped: BTreeMap<String, RenderSkip>,
    pub errors: Vec<String>,
}

/// A build pic encoded as the asset the hub takes, written to disk.
///
/// The bytes are not in here on purpose. This worker prints one JSON document
/// on stdout and a few hundred WebPs is the wrong shape for that, so the file
/// goes in the asset directory and the uploader (#1633) reads `path`.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnitBuildpicAsset {
    /// The hub's variant name for this class, always `buildpic` here.
    pub variant: String,
    /// How the bytes were produced. Always `extracted` here, against `rendered`
    /// for a picture coilbox drew.
    pub origin: String,
    /// The name the archive this was read out of declares for itself, which is
    /// what the hub row's `source_archive` holds. See
    /// [`crate::archive::archive_name_for_game`] for why it is that and not the
    /// file name on disk.
    pub source_archive: String,
    /// Absolute path to the encoded file, named after `hash`.
    pub path: String,
    /// sha256 of the encoded bytes. The hub's object path component.
    pub hash: String,
    /// sha256 of the archive member as read, before any decode. Identity and
    /// dedupe compare on this, because it does not move when the encoder does.
    pub source_hash: String,
    /// The archive member the picture came from, as the archive stores it.
    pub source_member: String,
    pub encode_profile: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

/// Why a unit produced no build pic asset. Every one of these is a different
/// answer, and only some of them are anyone's bug.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum BuildpicSkip {
    /// No `unitpics/` member matched, so the game ships this unit no build pic.
    NoSource,
    /// A member matched and coilbox could not decode it, which is #1625.
    Undecodable,
    /// Decoded, but not square. The hub rejects that on the bytes, and cropping
    /// or padding would invent a picture the game does not ship.
    NotSquare,
    /// Encoded past the class's byte cap, which the hub also applies.
    TooLarge,
    /// libwebp refused it.
    EncodeFailed,
    /// Encoded, and the file could not be written to the asset directory.
    NotWritten,
}

/// One resolved start unit: its human-friendly name (from the unitdef `name`
/// field) and its build-icon `data:` URL. Either may be absent. Also the on-disk
/// cache record (round-tripped as JSON), so it derives Deserialize too.
///
/// `asset` and `assetSkipped` only appear when the caller asked for hub assets
/// (`--asset-dir`), and then exactly one of them is set. `iconSkipped` is always
/// reported, because the content pages need it whether or not anything wants an
/// asset: without it a unit the game ships no picture for and a unit whose
/// picture coilbox cannot read both arrive as a missing `icon` (#1625).
///
/// The two fields answer different questions, so both can be set at once. A
/// picture that decodes but is not square has an `icon` and no `asset`, and one
/// that never decoded at all has neither, with the same reason in both places.
#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UnitDisplay {
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub name: Option<String>,
    /// The icon's PNG file in the buildpic cache dir, which the webview fetches
    /// over `coilbox://unitsyncbuildpic/`. This rather than `icon` in every case
    /// where there is a cache dir to write it to.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub icon_file: Option<String>,
    /// The icon inline, only when there was nowhere on disk to keep it. A whole
    /// roster of these is megabytes of base64 across the bridge, so `icon_file`
    /// is the normal answer and never set at the same time as this.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub icon: Option<String>,
    /// Why there is neither. Only `NoSource`, `Undecodable` and (vanishingly
    /// rarely) `EncodeFailed` can appear here. The rest of `BuildpicSkip` is
    /// about encoding the hub's asset, which happens after an icon exists.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub icon_skipped: Option<BuildpicSkip>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub asset: Option<UnitBuildpicAsset>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub asset_skipped: Option<BuildpicSkip>,
}

impl UnitDisplay {
    /// Nothing resolved: no name, no icon, and no answer about either.
    pub fn is_empty(&self) -> bool {
        self.name.is_none()
            && self.icon_file.is_none()
            && self.icon.is_none()
            && self.icon_skipped.is_none()
            && self.asset.is_none()
            && self.asset_skipped.is_none()
    }
}

/// Output of `--unit-buildpics`: a map of unit internal name -> its display info
/// (friendly name + build icon), for the units that resolved. Units with nothing
/// usable are absent (and still cached on disk so re-runs skip them).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UnitBuildpicsOutput {
    pub units: std::collections::BTreeMap<String, UnitDisplay>,
    pub errors: Vec<String>,
}

/// Why an icon type has no picture. Every one is a different answer, and only
/// some of them are anyone's bug.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "kebab-case")]
pub enum IconPictureSkip {
    /// The game's `icontypes.lua` names a bitmap that no archive holds.
    NoSource,
    /// A file is there and coilbox could not decode it.
    Undecodable,
    /// The type draws one part of a larger picture (`u0`, `v0`, `u1`, `v1`).
    /// Cutting that part out is not done yet, and drawing the whole picture
    /// instead would show the wrong one.
    SubImage,
    /// The PNG encoder refused the picture.
    EncodeFailed,
    /// Decoded and encoded, and the PNG could not be written to the cache.
    NotWritten,
}

/// One icon type from a game's `gamedata/icontypes.lua`: its picture and its
/// size. Also part of the on-disk cache record.
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct IconType {
    /// The picture as a PNG in the build icon cache, served over
    /// `coilbox://unitsyncbuildpic/`. It is as the game ships it: the engine
    /// tints these in the owning team's colour as it draws them, and nothing
    /// here does.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub file: Option<String>,
    /// The type's `size`: a multiplier on the engine's base icon size.
    pub size: f32,
    /// Why there is no `file`.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub skipped: Option<IconPictureSkip>,
    /// The picture encoded as the hub's `icon` asset and written to disk. Set
    /// only by a run given an asset directory (issue #5636), which writes no
    /// cache record, so a record never holds one.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub asset: Option<IconTypeAsset>,
}

/// An icon type's picture encoded as the asset the hub takes, written to disk.
/// The same shape as [`FactionLogoAsset`] with `variant` always `icon`, and the
/// bytes are in the file at `path` rather than here.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IconTypeAsset {
    /// The hub's variant name, always `icon`.
    pub variant: String,
    /// Always `extracted`.
    pub origin: String,
    /// The name the game archive declares for itself, see
    /// [`crate::archive::archive_name_for_game`].
    pub source_archive: String,
    /// Absolute path to the encoded file, named after `hash`.
    pub path: String,
    /// sha256 of the encoded bytes.
    pub hash: String,
    /// sha256 of the bitmap file as read, before any decode.
    pub source_hash: String,
    /// The bitmap's path in the game's file system, as `icontypes.lua` names it.
    pub source_member: String,
    pub encode_profile: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

/// Output of `--unit-icons`: the icon type each unit draws on the map, and each
/// icon type's picture and size. Also the on-disk cache record.
///
/// Every unit is in `unit_types`, under the lowercase name its definition has
/// in `gamedata/defs.lua`. Its value is always a key of `types`: a unit that
/// names no type, or one the game does not define, has the type `default`, as
/// in the engine (`CIconHandler::GetIconIdxOrDefault`).
#[derive(Serialize, Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UnitIconsOutput {
    #[serde(default)]
    pub unit_types: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub types: std::collections::BTreeMap<String, IconType>,
    #[serde(default)]
    pub errors: Vec<String>,
}

/// One side's resolved faction emblem: a PNG plus the source image's longest
/// pixel side. The dimension lets the UI demote a tiny (16px) archive sidepic
/// below a crisper curated (catalog/profile) image instead of upscaling it.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FactionLogoEntry {
    pub side: String,
    /// Cache file name, served over `coilbox://unitsyncfactionlogo/`. Set
    /// whenever the PNG reached disk, and preferred by callers over `dataUri`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// PNG `data:` URL, only set when there was no cache dir or the write failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_uri: Option<String>,
    pub max_dim: u32,
    /// The emblem encoded as the hub's `logo` asset and written to disk. Set only
    /// by a run that was given an asset directory, and such a run sets no `file`
    /// or `dataUri` (issue #4387).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<FactionLogoAsset>,
}

/// A faction emblem encoded as the asset the hub takes, written to disk. The same
/// shape as [`UnitBuildpicAsset`] with `variant` always `logo`, and the bytes are
/// in the file at `path` rather than here.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FactionLogoAsset {
    /// The hub's variant name, always `logo`.
    pub variant: String,
    /// Always `extracted`.
    pub origin: String,
    /// The name the game archive declares for itself, see
    /// [`crate::archive::archive_name_for_game`].
    pub source_archive: String,
    /// Absolute path to the encoded file, named after `hash`.
    pub path: String,
    /// sha256 of the encoded bytes.
    pub hash: String,
    /// sha256 of the `Sidepics/` member as read, before any decode or keying.
    pub source_hash: String,
    /// The archive member the emblem came from, as the archive stores it.
    pub source_member: String,
    pub encode_profile: String,
    pub mime: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

/// Output of `--faction-logos`: each requested side whose `Sidepics/<side>` emblem
/// resolved, plus any diagnostics. Sides with no usable image are simply absent.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FactionLogosOutput {
    pub logos: Vec<FactionLogoEntry>,
    pub errors: Vec<String>,
}

/// Output of the lazy `--map --map-info` mode: one map's options + any
/// diagnostics attributed while reading them (requires mounting the map
/// archive, so it's fetched on demand, not during the enumeration scan).
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct MapInfoOutput {
    /// Map options (from mapoptions.lua), when present.
    pub options: Vec<ConfigOption>,
    /// Sync checksum (from GetMapChecksumFromName) — hashes the whole archive, so
    /// it's computed lazily here, not during the enumeration scan.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    /// Whether the map has rooms that were drawn in coilbox (issue #7528).
    pub has_rooms: bool,
    /// Whether the map has any metal. Read only for a map with rooms, and `None`
    /// for any other and when the read failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_metal: Option<bool>,
    /// Non-fatal unitsync diagnostics attributed to this map.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    pub errors: Vec<String>,
}

/// A skirmish AI available to play against: a native engine AI or a game Lua AI.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkirmishAi {
    /// unitsync `shortName` — the value written to `[AI].ShortName` / `[TEAM].LuaAI`.
    pub short_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// `"native"` (engine-bundled) or `"lua"` (declared inside the game archive).
    pub kind: String,
}

/// Output of the `skirmish-ais` mode: the AIs available, optionally for a game.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SkirmishAiOutput {
    pub ais: Vec<SkirmishAi>,
    pub errors: Vec<String>,
}

/// One engine configuration value, read from a curated key via `GetSpringConfig*`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfigSetting {
    pub key: String,
    pub label: String,
    pub category: String,
    /// Which control the value deserves: `"bool"` | `"number"` | `"string"` |
    /// `"enum"` (a named choice, see `options`) | `"range"` (both ends known,
    /// see `min`/`max`).
    #[serde(rename = "type")]
    pub value_type: &'static str,
    /// The value as read (stringified); empty string when unset and no default.
    pub value: String,
    /// The engine's default for this key (stringified), for reset + change hints.
    pub default: String,
    /// A line under the label, for a key whose name does not explain itself.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<&'static str>,
    /// The engine's own bounds, where it declares them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max: Option<f64>,
    /// The named choices for an `"enum"`, empty for everything else.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub options: Vec<EngineConfigOption>,
}

/// One named choice of an `"enum"` setting.
#[derive(Serialize)]
pub struct EngineConfigOption {
    /// The value to write, stringified like every other value here.
    pub value: String,
    pub label: &'static str,
}

/// Output of the `config` mode: the curated engine settings and the config file path.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfigOutput {
    pub settings: Vec<EngineConfigSetting>,
    /// Path of the `springsettings.cfg` unitsync reads, when the build exposes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub config_path: Option<String>,
    /// Whether this unitsync build can *write* config (`SetSpringConfig*` present).
    pub writable: bool,
    pub errors: Vec<String>,
}

/// Output of the `config-set` mode: whether the write applied, plus diagnostics.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfigWriteOutput {
    pub ok: bool,
    pub errors: Vec<String>,
}

/// One member of an archive's file tree.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveFileEntry {
    /// Slash-separated path within the archive.
    pub path: String,
    pub size: u64,
}

/// Output of the `--archive` (tree) mode: the archive's flat member list plus
/// its resolved on-disk path (for the `.sdd` "open folder" action).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveTreeOutput {
    pub files: Vec<ArchiveFileEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub archive_path: Option<String>,
    /// Sync checksum (from GetArchiveChecksum) — hashes the whole archive, so
    /// it's computed lazily here, not during the enumeration scan.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checksum: Option<String>,
    pub errors: Vec<String>,
}

/// Output of the `--archive --file` (member preview) mode. `kind` selects which
/// field carries the content: `text` -> `text`, `image`/`audio` -> `data_url`,
/// `binary` -> neither (metadata only).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveFileOutput {
    /// `"text"`, `"image"`, `"audio"`, or `"binary"`.
    pub kind: String,
    /// Decoded (utf8-lossy) contents, when `kind == "text"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// `data:` URL, when `kind == "image"` or `kind == "audio"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// The member's real size in bytes (before any cap).
    pub size: u64,
    /// True when the member exceeded the preview cap and was not rendered.
    pub truncated: bool,
    /// Why the member could not be read. Absent when it was. `errors` holds it
    /// too, beside anything else the engine reported in the session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<String>,
    pub errors: Vec<String>,
}

/// One member [`ArchiveMembersOutput`] read.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveMember {
    pub path: String,
    /// Its contents, decoded as UTF-8 with bad bytes replaced. Set exactly when
    /// `error` is not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// `--archive` with `--member` flags: each named member read whole as text.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveMembersOutput {
    pub files: Vec<ArchiveMember>,
    pub errors: Vec<String>,
}

/// `--lua` mode output. `result` is the pretty-printed value the script returned
/// (set on success); `error` is a compile/runtime error from the Lua parser (set
/// on failure). Exactly one of the two is normally set. `errors` carries
/// non-fatal unitsync diagnostics (e.g. archive-mount warnings).
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LuaExecOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub errors: Vec<String>,
}

/// `--lua --chunks-file` (REPL) mode output. `result` is the pretty-printed
/// value the *final* chunk returned; `error` is a compile/runtime error (or a
/// "session replay diverged…" message when an earlier chunk failed, in which
/// case `diverged_at` holds that chunk's 1-based index); `prints` is the final
/// chunk's `print` output, newline-joined. `errors` carries non-fatal unitsync
/// diagnostics.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LuaReplOutput {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diverged_at: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub prints: Option<String>,
    pub errors: Vec<String>,
}

/// Output of the `--archive --file --extract` (download) mode: the number of
/// bytes written to the destination path, plus any diagnostics.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveExtractOutput {
    /// Bytes written to the destination (0 when extraction failed).
    pub size: u64,
    pub errors: Vec<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScanOutput {
    pub maps: Vec<MapItem>,
    pub games: Vec<GameItem>,
    /// Non-fatal diagnostics drained from unitsync during the scan.
    pub errors: Vec<String>,
    /// Why the scan could not say what is installed: set when `Init` returned 0,
    /// absent otherwise. The lists above are empty or partial in that case and
    /// must not be read as "nothing installed" (issue #3392).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub init_failure: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sync_version: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn four_numbers_read_from_a_string_as_the_engine_reads_them() {
        assert_eq!(
            parse_float4(" 0.01 0.02  0.03 0.04 extra"),
            Some([0.01, 0.02, 0.03, 0.04])
        );
        assert_eq!(parse_float4("0.01 0.02 0.03"), None);
        assert_eq!(parse_float4("0.01 x 0.03 0.04"), None);
    }

    #[test]
    fn detail_normals_count_one_to_four_listed_names() {
        let names = |n: &[&str]| n.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            DetailNormals::from_listed(&names(&["a.png"]), false),
            Some(DetailNormals {
                count: 1,
                alpha: false
            })
        );
        assert_eq!(
            DetailNormals::from_listed(&names(&["a", "b", "c", "d", "e"]), true),
            Some(DetailNormals {
                count: 4,
                alpha: true
            })
        );
        // An empty name still takes a slot, and the engine draws it flat.
        assert_eq!(
            DetailNormals::from_listed(&names(&["", "b.png"]), false).map(|d| d.count),
            Some(2)
        );
        assert_eq!(DetailNormals::from_listed(&names(&[""]), true), None);
        assert_eq!(DetailNormals::from_listed(&[], true), None);
    }

    #[test]
    fn a_detail_normal_key_names_its_slot_whatever_its_case() {
        assert_eq!(DetailNormals::slot("splatDetailNormalTex1"), Some(0));
        assert_eq!(DetailNormals::slot("SPLATDETAILNORMALTEX4"), Some(3));
        assert_eq!(DetailNormals::slot("splatDetailNormalTex5"), None);
        assert_eq!(DetailNormals::slot("splatDetailNormalTex"), None);
        assert_eq!(DetailNormals::slot("splatDetailTex"), None);
    }

    #[test]
    fn a_distribution_read_carries_its_detail_normals_only_when_on() {
        let on = MapTextureOutput {
            detail_normals: Some(DetailNormals {
                count: 2,
                alpha: true,
            }),
            ..Default::default()
        };
        let json = serde_json::to_value(&on).unwrap();
        assert_eq!(
            json["detailNormals"],
            serde_json::json!({ "count": 2, "alpha": true })
        );
        let off = serde_json::to_value(MapTextureOutput::default()).unwrap();
        assert!(off.get("detailNormals").is_none());
    }

    #[test]
    fn a_splats_field_the_map_leaves_out_takes_the_engine_default() {
        let read = SplatChannels::from_read(None, Some([0.5; 4]));
        assert_eq!(read.tex_scales, [0.02; 4]);
        assert_eq!(read.tex_mults, [0.5; 4]);
        assert_eq!(
            SplatChannels::default(),
            SplatChannels::from_read(Some([0.02; 4]), Some([1.0; 4]))
        );
    }

    #[test]
    fn a_distribution_read_carries_its_splats_under_camel_case_names() {
        let out = MapTextureOutput {
            splats: Some(SplatChannels::default()),
            ..Default::default()
        };
        let json = serde_json::to_value(&out).unwrap();
        assert_eq!(json["splats"]["texScales"][0], 0.02f32 as f64);
        assert_eq!(
            json["splats"]["texMults"],
            serde_json::json!([1.0, 1.0, 1.0, 1.0])
        );
        let plain = serde_json::to_value(MapTextureOutput::default()).unwrap();
        assert!(plain.get("splats").is_none());
    }
}
