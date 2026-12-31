//! Best-effort reader for the handful of `mapinfo.lua` fields the UI needs:
//! map metadata (name/description/author/version), the `smf` height range (to
//! prefill compile and scale the 3D preview), and appearance hints (water
//! colour/visibility, sky/sun) so the preview resembles the real map.
//!
//! There are two readers here. [`eval_appearance`] is preferred: it evaluates
//! `mapinfo.lua` in a sandboxed Spring Lua VM (`coilbox-springlua`), so it
//! handles computed values and `VFS.Include`d siblings. [`parse_appearance`] is
//! the **fallback** literal scanner, used when evaluation fails (a file reaching
//! for engine globals we don't stub, or Lua the VM rejects). It:
//!   - strips `--` line comments first (so a commented-out `--planeColor = {…}`
//!     is ignored),
//!   - matches keys as whole words, case-insensitively (the engine lowercases
//!     every key at load via `lowerkeys`, and source files use mixed case),
//!   - reads scalar / boolean / `{r,g,b}` vector / quoted-string literals,
//!     tolerating multi-line arrays and trailing commas.
//!
//! Anything computed, `require`d, or absent is simply omitted by the scanner;
//! callers fall back further (e.g. to the `.smf` header for the height range).
//! Scanner limitations: a `--` inside a string value truncates it, and the
//! first whole-word `name =` wins (the map's, which by convention precedes the
//! per-terrain-type `name =` entries).

use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};

/// The subset of `mapinfo.lua` we surface. Every field is optional — present
/// only when found as a literal.
#[derive(Serialize, Default, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MapAppearance {
    pub name: Option<String>,
    pub description: Option<String>,
    pub author: Option<String>,
    pub version: Option<String>,
    pub min_height: Option<f64>,
    pub max_height: Option<f64>,
    /// `voidWater`: no water plane, terrain below the sea plane shows the skybox.
    pub void_water: Option<bool>,
    /// `voidGround` (engine 92.0+): ground is transparent where the diffuse
    /// texture's alpha is below `void_alpha_min`. The preview can't reproduce this
    /// (it needs the diffuse alpha), but the flag is surfaced for display.
    pub void_ground: Option<bool>,
    /// `voidAlphaMin`: the alpha threshold that triggers `voidGround` transparency.
    pub void_alpha_min: Option<f32>,
    /// `extractorRadius`: how far a metal extractor reaches on this map. The
    /// engine's default applies when it is absent.
    pub extractor_radius: Option<f64>,
    /// Effective water tint: `water.surfaceColor`, falling back to
    /// `water.planeColor`. Used by the preview's water plane.
    pub water_color: Option<[f32; 3]>,
    pub water_alpha: Option<f32>,
    /// `water.planeColor` on its own (the ground plane outside the map bounds),
    /// kept distinct from the merged `water_color`.
    pub water_plane_color: Option<[f32; 3]>,
    /// `water.absorb` / `baseColor` / `minColor` — depth-based water colouring.
    pub water_absorb: Option<[f32; 3]>,
    pub water_base_color: Option<[f32; 3]>,
    pub water_min_color: Option<[f32; 3]>,
    /// `water.forceRendering`: when `true`, the engine draws the water also where no
    /// ground lies below the sea. `false` is its default, and only `voidWater` takes
    /// the water away.
    pub force_rendering: Option<bool>,
    pub sky_color: Option<[f32; 3]>,
    pub fog_color: Option<[f32; 3]>,
    /// Where the fog starts, where 1 is as far as the engine draws.
    pub fog_start: Option<f32>,
    /// Where it is full, on the same scale.
    pub fog_end: Option<f32>,
    pub cloud_color: Option<[f32; 3]>,
    pub cloud_density: Option<f32>,
    pub sun_dir: Option<[f32; 3]>,
    pub sun_color: Option<[f32; 3]>,
    /// `atmosphere.sunColor` alone, the colour the engine draws the sky's sun
    /// in. `sun_color` prefers `lighting.sunColor`, which the engine ignores.
    /// The scanner cannot tell the two tables apart, so only eval sets it.
    pub sky_sun_color: Option<[f32; 3]>,
    /// `lighting.*` ground shading colours.
    pub ground_ambient_color: Option<[f32; 3]>,
    pub ground_diffuse_color: Option<[f32; 3]>,
    pub ground_specular_color: Option<[f32; 3]>,
    pub ground_shadow_density: Option<f32>,
    /// `atmosphere.skyBox` — a DDS cube map (relative to the map root) used as the
    /// sky. Read by `mc_read_skybox` to load the file for the 3D preview.
    pub sky_box: Option<String>,
}

fn is_ident(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Drop `--`-to-end-of-line comments. Best-effort: ignores Lua block comments
/// and `--` inside string literals (neither appears in the value lines we read,
/// bar the rare description containing `--`).
fn strip_comments(src: &str) -> String {
    src.lines()
        .map(|line| match line.find("--") {
            Some(i) => &line[..i],
            None => line,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Byte index just past the `=` of the first whole-word `key =` in `lower`
/// (which must be lowercase). ASCII lowercasing preserves byte offsets, so the
/// index is also valid in the original-case text.
fn value_at(lower: &str, key: &str) -> Option<usize> {
    let b = lower.as_bytes();
    let mut from = 0;
    while let Some(rel) = lower[from..].find(key) {
        let i = from + rel;
        let end = i + key.len();
        let prev_ok = i == 0 || !is_ident(b[i - 1]);
        let next_ok = end >= b.len() || !is_ident(b[end]);
        if prev_ok && next_ok {
            let mut j = end;
            while j < b.len() && (b[j] as char).is_whitespace() {
                j += 1;
            }
            if j < b.len() && b[j] == b'=' {
                return Some(j + 1);
            }
        }
        from = end;
    }
    None
}

fn scan_f64(lower: &str, key: &str) -> Option<f64> {
    let s = lower[value_at(lower, key)?..].trim_start();
    let tok: String = s
        .chars()
        .take_while(|c| !c.is_whitespace() && !matches!(c, ',' | '{' | '}'))
        .collect();
    tok.parse().ok()
}

fn scan_bool(lower: &str, key: &str) -> Option<bool> {
    let s = lower[value_at(lower, key)?..].trim_start();
    if s.starts_with("true") {
        Some(true)
    } else if s.starts_with("false") {
        Some(false)
    } else {
        None
    }
}

fn scan_vec3(lower: &str, key: &str) -> Option<[f32; 3]> {
    let s = lower[value_at(lower, key)?..].trim_start();
    let inner = s.strip_prefix('{')?;
    let inner = &inner[..inner.find('}')?];
    let nums: Vec<f32> = inner
        .split(',')
        .filter_map(|p| p.trim().parse().ok())
        .collect();
    (nums.len() >= 3).then(|| [nums[0], nums[1], nums[2]])
}

/// Read a `key = "value"` string from the original-case text, using the
/// lowercase copy only to locate the key.
fn scan_str(stripped: &str, lower: &str, key: &str) -> Option<String> {
    let s = stripped[value_at(lower, key)?..].trim_start();
    let s = s.strip_prefix('"')?;
    Some(s[..s.find('"')?].to_string())
}

/// Parse the supported fields out of a `mapinfo.lua` source string.
pub fn parse_appearance(src: &str) -> MapAppearance {
    let stripped = strip_comments(src);
    let lower = stripped.to_lowercase();
    MapAppearance {
        name: scan_str(&stripped, &lower, "name"),
        description: scan_str(&stripped, &lower, "description"),
        author: scan_str(&stripped, &lower, "author"),
        version: scan_str(&stripped, &lower, "version"),
        min_height: scan_f64(&lower, "minheight"),
        max_height: scan_f64(&lower, "maxheight"),
        void_water: scan_bool(&lower, "voidwater"),
        void_ground: scan_bool(&lower, "voidground"),
        void_alpha_min: scan_f64(&lower, "voidalphamin").map(|v| v as f32),
        extractor_radius: scan_f64(&lower, "extractorradius"),
        water_color: scan_vec3(&lower, "surfacecolor").or_else(|| scan_vec3(&lower, "planecolor")),
        water_alpha: scan_f64(&lower, "surfacealpha").map(|v| v as f32),
        water_plane_color: scan_vec3(&lower, "planecolor"),
        water_absorb: scan_vec3(&lower, "absorb"),
        water_base_color: scan_vec3(&lower, "basecolor"),
        water_min_color: scan_vec3(&lower, "mincolor"),
        force_rendering: scan_bool(&lower, "forcerendering"),
        sky_color: scan_vec3(&lower, "skycolor"),
        fog_color: scan_vec3(&lower, "fogcolor"),
        fog_start: scan_f64(&lower, "fogstart").map(|v| v as f32),
        fog_end: scan_f64(&lower, "fogend").map(|v| v as f32),
        cloud_color: scan_vec3(&lower, "cloudcolor"),
        cloud_density: scan_f64(&lower, "clouddensity").map(|v| v as f32),
        sun_dir: scan_vec3(&lower, "sundir"),
        sun_color: scan_vec3(&lower, "suncolor"),
        sky_sun_color: None,
        ground_ambient_color: scan_vec3(&lower, "groundambientcolor"),
        ground_diffuse_color: scan_vec3(&lower, "grounddiffusecolor"),
        ground_specular_color: scan_vec3(&lower, "groundspecularcolor"),
        ground_shadow_density: scan_f64(&lower, "groundshadowdensity").map(|v| v as f32),
        sky_box: scan_str(&stripped, &lower, "skybox"),
    }
}

/// The nested shape of `mapinfo.lua` we deserialize from the evaluated table.
/// Keys are lowercase because `coilbox-springlua` applies the engine's
/// `lowerkeys` first; unknown keys (e.g. `terrainTypes`) are ignored.
#[derive(Deserialize, Default)]
#[serde(default)]
struct MapInfoRaw {
    name: Option<String>,
    description: Option<String>,
    author: Option<String>,
    version: Option<String>,
    voidwater: Option<bool>,
    voidground: Option<bool>,
    voidalphamin: Option<f32>,
    extractorradius: Option<f64>,
    smf: Smf,
    water: Water,
    atmosphere: Atmosphere,
    lighting: Lighting,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Smf {
    minheight: Option<f64>,
    maxheight: Option<f64>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Water {
    surfacecolor: Option<[f32; 3]>,
    planecolor: Option<[f32; 3]>,
    surfacealpha: Option<f32>,
    absorb: Option<[f32; 3]>,
    basecolor: Option<[f32; 3]>,
    mincolor: Option<[f32; 3]>,
    forcerendering: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Atmosphere {
    skycolor: Option<[f32; 3]>,
    fogcolor: Option<[f32; 3]>,
    fogstart: Option<f32>,
    fogend: Option<f32>,
    cloudcolor: Option<[f32; 3]>,
    clouddensity: Option<f32>,
    suncolor: Option<[f32; 3]>,
    skybox: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Lighting {
    sundir: Option<[f32; 3]>,
    suncolor: Option<[f32; 3]>,
    groundambientcolor: Option<[f32; 3]>,
    grounddiffusecolor: Option<[f32; 3]>,
    groundspecularcolor: Option<[f32; 3]>,
    groundshadowdensity: Option<f32>,
}

impl From<MapInfoRaw> for MapAppearance {
    fn from(r: MapInfoRaw) -> Self {
        MapAppearance {
            name: r.name,
            description: r.description,
            author: r.author,
            version: r.version,
            min_height: r.smf.minheight,
            max_height: r.smf.maxheight,
            void_water: r.voidwater,
            void_ground: r.voidground,
            void_alpha_min: r.voidalphamin,
            extractor_radius: r.extractorradius,
            // surfaceColor wins over planeColor, matching the scanner.
            water_color: r.water.surfacecolor.or(r.water.planecolor),
            water_alpha: r.water.surfacealpha,
            water_plane_color: r.water.planecolor,
            water_absorb: r.water.absorb,
            water_base_color: r.water.basecolor,
            water_min_color: r.water.mincolor,
            force_rendering: r.water.forcerendering,
            sky_color: r.atmosphere.skycolor,
            fog_color: r.atmosphere.fogcolor,
            fog_start: r.atmosphere.fogstart,
            fog_end: r.atmosphere.fogend,
            cloud_color: r.atmosphere.cloudcolor,
            cloud_density: r.atmosphere.clouddensity,
            sun_dir: r.lighting.sundir,
            // Spring's canonical sun colour is `lighting.sunColor`; fall back to
            // `atmosphere.sunColor` (matches the unitsync reader).
            sun_color: r.lighting.suncolor.or(r.atmosphere.suncolor),
            sky_sun_color: r.atmosphere.suncolor,
            ground_ambient_color: r.lighting.groundambientcolor,
            ground_diffuse_color: r.lighting.grounddiffusecolor,
            ground_specular_color: r.lighting.groundspecularcolor,
            ground_shadow_density: r.lighting.groundshadowdensity,
            sky_box: r.atmosphere.skybox,
        }
    }
}

/// Evaluate `mapinfo.lua` (`src`) in a sandboxed Spring Lua VM rooted at `root`
/// (so `VFS.Include` resolves siblings). Returns `None` on any eval/sandbox
/// error — callers fall back to [`parse_appearance`].
pub fn eval_appearance(root: &Path, src: &str) -> Option<MapAppearance> {
    let lua = SpringLua::new(root).ok()?;
    let raw: MapInfoRaw = lua.eval_to(src, "mapinfo.lua").ok()?;
    Some(raw.into())
}

/// One string from `mapinfo.lua`'s `resources` table, such as `detailTex`, as
/// the map wrote it. Evaluated first, the way [`eval_appearance`] is, and
/// scanned for only when the file will not evaluate. `None` when the map names
/// nothing for `key`.
pub fn resource_name(root: &Path, src: &str, key: &str) -> Option<String> {
    let key = key.to_lowercase();
    if let Some(slot) = detail_normal_slot(&key) {
        if let Some(listed) = listed_detail_normals(root, src) {
            return listed
                .names
                .get(slot)
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty());
        }
    }
    let named = match SpringLua::new(root).and_then(|lua| lua.eval_value(src, "mapinfo.lua")) {
        Ok(value) => value
            .get("resources")?
            .get(&key)?
            .as_str()
            .map(String::from),
        Err(_) => {
            let stripped = strip_comments(src);
            scan_str(&stripped, &stripped.to_lowercase(), &key)
        }
    };
    named
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
}

/// The most detail normal splat textures the engine loads
/// (`CSMFReadMap::NUM_SPLAT_DETAIL_NORMALS`).
pub const DETAIL_NORMAL_SLOTS: usize = 4;

/// A map's detail normal splats, the textures `splatDetailNormalTex1` to `4`
/// that the engine blends into the ground's normal with the splat
/// distribution. The same shape the unitsync worker reads for an installed map.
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

/// The names a map lists for its detail normal splats, in order, and its
/// alpha flag, as `CMapInfo::ReadSMF` reads them.
#[derive(Debug, PartialEq)]
struct ListedDetailNormals {
    names: Vec<String>,
    alpha: bool,
}

/// The slot, from 0, that a `splatDetailNormalTex<N>` key names, for N from 1
/// to 4. `key` is lowercase.
fn detail_normal_slot(key: &str) -> Option<usize> {
    let n: usize = key.strip_prefix("splatdetailnormaltex")?.parse().ok()?;
    (1..=DETAIL_NORMAL_SLOTS).contains(&n).then(|| n - 1)
}

/// A Lua value as `LuaTable::GetString` reads it: a string, or a number as
/// text, and empty for anything else.
pub(crate) fn lua_string(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::String(s) => s.clone(),
        serde_json::Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

/// A Lua value as `LuaTable::GetBool` reads it (`ParseBoolean`), or `def`.
pub(crate) fn lua_bool(value: Option<&serde_json::Value>, def: bool) -> bool {
    match value {
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(serde_json::Value::String(s)) => match s.to_lowercase().as_str() {
            "1" | "true" => true,
            "0" | "false" => false,
            _ => def,
        },
        _ => def,
    }
}

/// The detail normal names in a lowercased `resources` table. The engine
/// takes the table form `splatDetailNormalTex = { "a.dds", alpha = true }`
/// when there is one, else the numbered keys, and in both reads from 1 up to
/// the first number that is missing.
fn detail_normal_names(resources: &serde_json::Value) -> ListedDetailNormals {
    let consecutive = |get: &dyn Fn(usize) -> Option<serde_json::Value>| {
        (1..)
            .map_while(|n| get(n).map(|v| lua_string(&v)))
            .collect()
    };
    match resources.get("splatdetailnormaltex") {
        Some(serde_json::Value::Array(list)) => ListedDetailNormals {
            names: consecutive(&|n| list.get(n - 1).cloned()),
            alpha: false,
        },
        Some(table @ serde_json::Value::Object(map)) => ListedDetailNormals {
            names: consecutive(&|n| map.get(&n.to_string()).cloned()),
            alpha: lua_bool(table.get("alpha"), false),
        },
        _ => ListedDetailNormals {
            names: consecutive(&|n| resources.get(format!("splatdetailnormaltex{n}")).cloned()),
            alpha: lua_bool(resources.get("splatdetailnormaldiffusealpha"), false),
        },
    }
}

/// [`detail_normal_names`] for `mapinfo.lua` (`src`), or `None` when it will
/// not evaluate. Read as an expression so a table mixing a list with `alpha`
/// keeps both.
fn listed_detail_normals(root: &Path, src: &str) -> Option<ListedDetailNormals> {
    let value = SpringLua::new(root)
        .and_then(|lua| {
            lua.eval_expr_value(
                &format!("__lowerkeys((function()\n{src}\nend)())"),
                "mapinfo.lua",
            )
        })
        .ok()?;
    let none = serde_json::Value::Null;
    Some(detail_normal_names(value.get("resources").unwrap_or(&none)))
}

/// The map's detail normal splats, or `None` when the engine draws none. The
/// engine turns them on when any listed name is not empty
/// (`CSMFReadMap::Initialize`), whether or not `splatDistrTex` is set, and
/// loads the first [`DETAIL_NORMAL_SLOTS`].
pub fn detail_normals(root: &Path, src: &str) -> Option<DetailNormals> {
    let listed = listed_detail_normals(root, src)?;
    listed
        .names
        .iter()
        .any(|n| !n.is_empty())
        .then(|| DetailNormals {
            count: listed.names.len().min(DETAIL_NORMAL_SLOTS) as u8,
            alpha: listed.alpha,
        })
}

/// A map's `splats.texScales` and `splats.texMults`: per channel of the splat
/// distribution, how many times a world unit its layer repeats and how strongly
/// it counts. The same shape the unitsync worker reads for an installed map.
#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SplatChannels {
    pub tex_scales: [f32; 4],
    pub tex_mults: [f32; 4],
}

impl Default for SplatChannels {
    /// The engine's defaults, `SMF_DETAILTEX_RES` and 1 (`CMapInfo::ReadSplats`).
    fn default() -> Self {
        Self {
            tex_scales: [0.02; 4],
            tex_mults: [1.0; 4],
        }
    }
}

/// Four numbers the way `LuaTable::GetFloat4` reads them: a table of four or a
/// string of four. Anything less is `None`, and the engine then takes its
/// default for the whole field.
fn float4(value: &serde_json::Value) -> Option<[f32; 4]> {
    let mut out = [0.0; 4];
    match value {
        serde_json::Value::Array(list) => {
            for (slot, v) in out.iter_mut().zip(list.get(..4)?) {
                *slot = v.as_f64()? as f32;
            }
        }
        serde_json::Value::String(s) => {
            let mut words = s.split_whitespace().map(|w| w.parse::<f32>().ok());
            for slot in &mut out {
                *slot = words.next()??;
            }
        }
        _ => return None,
    }
    Some(out)
}

/// The `splats` table of `mapinfo.lua` (`src`), with the engine's default for
/// each field the map leaves out or gives fewer than four numbers for. All
/// defaults when the file will not evaluate.
pub fn splat_channels(root: &Path, src: &str) -> SplatChannels {
    let defaults = SplatChannels::default();
    let Ok(value) = SpringLua::new(root).and_then(|lua| lua.eval_value(src, "mapinfo.lua")) else {
        return defaults;
    };
    let field = |name: &str| value.get("splats")?.get(name).and_then(float4);
    SplatChannels {
        tex_scales: field("texscales").unwrap_or(defaults.tex_scales),
        tex_mults: field("texmults").unwrap_or(defaults.tex_mults),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_splats_table_whatever_its_case() {
        let src = r#"return { splats = {
            TexScales = { 0.004, 0.007, 0.003, 0.0018 },
            texMults = "0.4 0.4 0.65 0.9",
        } }"#;
        assert_eq!(
            splat_channels(&std::env::temp_dir(), src),
            SplatChannels {
                tex_scales: [0.004, 0.007, 0.003, 0.0018],
                tex_mults: [0.4, 0.4, 0.65, 0.9],
            }
        );
    }

    #[test]
    fn a_missing_or_short_splats_field_takes_the_engine_default_for_all_four() {
        let root = std::env::temp_dir();
        let defaults = SplatChannels::default();
        assert_eq!(splat_channels(&root, "return {}"), defaults);
        let short =
            r#"return { splats = { texScales = { 0.01, 0.01 }, texMults = { 2, 2, 2, 2 } } }"#;
        assert_eq!(
            splat_channels(&root, short),
            SplatChannels {
                tex_scales: defaults.tex_scales,
                tex_mults: [2.0; 4],
            }
        );
        assert_eq!(splat_channels(&root, "this is not lua {"), defaults);
    }

    #[test]
    fn reads_one_to_four_numbered_detail_normals_and_the_alpha_flag() {
        let root = std::env::temp_dir();
        let one = r#"return { resources = { splatDistrTex = "d.png", splatDetailNormalTex1 = "a.png" } }"#;
        assert_eq!(
            detail_normals(&root, one),
            Some(DetailNormals {
                count: 1,
                alpha: false
            })
        );
        let four = r#"return { resources = {
            SplatDetailNormalTex1 = "a.png", splatDetailNormalTex2 = "b.png",
            splatDetailNormalTex3 = "c.png", splatDetailNormalTex4 = "d.png",
            splatDetailNormalTex5 = "e.png", splatDetailNormalDiffuseAlpha = true,
        } }"#;
        assert_eq!(
            detail_normals(&root, four),
            Some(DetailNormals {
                count: 4,
                alpha: true
            })
        );
        assert_eq!(
            resource_name(&root, four, "splatDetailNormalTex3").as_deref(),
            Some("c.png")
        );
    }

    #[test]
    fn reads_the_table_form_of_detail_normals_with_its_alpha() {
        let root = std::env::temp_dir();
        let src = r#"return { resources = {
            splatDetailNormalTex = { "a.dds", "b.dds", alpha = true },
            splatDetailNormalTex1 = "ignored.png",
            splatDetailNormalDiffuseAlpha = false,
        } }"#;
        assert_eq!(
            detail_normals(&root, src),
            Some(DetailNormals {
                count: 2,
                alpha: true
            })
        );
        assert_eq!(
            resource_name(&root, src, "splatDetailNormalTex1").as_deref(),
            Some("a.dds")
        );
        assert_eq!(resource_name(&root, src, "splatDetailNormalTex3"), None);
        let list = r#"return { resources = { splatDetailNormalTex = { "a.dds" } } }"#;
        assert_eq!(
            detail_normals(&root, list),
            Some(DetailNormals {
                count: 1,
                alpha: false
            })
        );
    }

    #[test]
    fn detail_normals_are_off_without_a_name_and_stop_at_a_missing_number() {
        let root = std::env::temp_dir();
        assert_eq!(detail_normals(&root, "return { resources = {} }"), None);
        let empty = r#"return { resources = { splatDetailNormalTex1 = "" } }"#;
        assert_eq!(detail_normals(&root, empty), None);
        let gap = r#"return { resources = { splatDetailNormalTex2 = "b.png" } }"#;
        assert_eq!(detail_normals(&root, gap), None);
        let flag = r#"return { resources = { splatDetailNormalTex1 = "a.png", splatDetailNormalDiffuseAlpha = "0" } }"#;
        assert_eq!(detail_normals(&root, flag).map(|d| d.alpha), Some(false));
    }

    #[test]
    fn reads_a_resource_name_whatever_its_case() {
        let src = r#"return { resources = { detailTex = "grain.bmp" } }"#;
        let root = std::env::temp_dir();
        assert_eq!(
            resource_name(&root, src, "detailTex").as_deref(),
            Some("grain.bmp")
        );
        assert_eq!(
            resource_name(&root, src, "DETAILTEX").as_deref(),
            Some("grain.bmp")
        );
        assert_eq!(resource_name(&root, src, "splatDetailTex"), None);
        assert_eq!(resource_name(&root, "return {}", "detailTex"), None);
    }

    #[test]
    fn scans_for_a_resource_name_when_the_file_will_not_evaluate() {
        let src = "resources = { detailTex = \"grain.bmp\", -- no closing brace";
        assert_eq!(
            resource_name(&std::env::temp_dir(), src, "detailTex").as_deref(),
            Some("grain.bmp")
        );
    }

    // Inline-array, mixed-case, void-water map (mirrors tma20xr). planeColor is
    // commented out, so water_color must come from surfaceColor.
    const TMA: &str = r#"
        local mapinfo = {
            name        = "TMA20XR",
            shortname   = "TMA20XR",
            description = "The new optimized TMA | BAR Certified",
            author      = "IceXuick",
            version     = "2.1",
            mapfile     = "maps/TMA20.smf",
            voidWater   = true,
            smf = {
                minheight = -300,
                maxheight = 1150,
                smtFileName0 = "maps/TMA20.smt",
            },
            atmosphere = {
                fogColor = {0.07, 0.06, 0.05},
                sunColor = {1.0, 0.91, 0.75},
                skyColor = {0.64, 0.55, 0.43},
            },
            lighting = { sunDir = {-0.5, 0.53, -0.79} },
            water = {
                --planeColor = {0.0, 0.4, 0.0},
                surfaceColor  = {0.75, 0.8, 0.85},
                surfaceAlpha  = 0.55,
                forceRendering = false,
            },
            terrainTypes = { [0] = { name = "Space", hardness = 1.25 } },
        }
    "#;

    // Multi-line arrays, voidWater false, planeColor present (mirrors ATG2).
    const ATG: &str = r#"
        name = "All That Glitters v2.2.3",
        author = "Nikuksis",
        voidWater = false,
        smf = { minheight = 100, maxheight = 800 },
        atmosphere = {
            skyColor = {
                0.7,
                0.6,
                0.4,
            },
        },
        lighting = {
            sunDir = {
                0.5,
                0.4,
                -0.5,
            },
        },
        water = {
            surfaceColor  = {0.25, 0.40, 0.45},
            surfaceAlpha  = 0.6,
            planeColor = {0.13, 0.22, 0.25},
        },
    "#;

    #[test]
    fn parses_metadata_and_height() {
        let a = parse_appearance(TMA);
        assert_eq!(a.name.as_deref(), Some("TMA20XR"));
        assert_eq!(
            a.description.as_deref(),
            Some("The new optimized TMA | BAR Certified")
        );
        assert_eq!(a.author.as_deref(), Some("IceXuick"));
        assert_eq!(a.version.as_deref(), Some("2.1"));
        assert_eq!(a.min_height, Some(-300.0));
        assert_eq!(a.max_height, Some(1150.0));
    }

    // Exercises the broadened appearance set (void flags, depth-water colours,
    // clouds, ground lighting). A `local mapinfo = {…} return mapinfo` block so
    // both the scanner and the eval path can read it.
    const RICH: &str = r#"
        local mapinfo = {
            name = "Rich",
            voidWater = true,
            voidGround = true,
            voidAlphaMin = 0.75,
            extractorRadius = 90,
            atmosphere = {
                skyColor = {0.1, 0.15, 0.7},
                fogStart = 0.8,
                fogEnd = 0.9,
                cloudColor = {0.9, 0.9, 1.0},
                cloudDensity = 0.42,
            },
            lighting = {
                sunColor = {1.0, 0.9, 0.8},
                sunDir = {0.1, 0.9, 0.2},
                groundAmbientColor = {0.4, 0.4, 0.4},
                groundDiffuseColor = {0.6, 0.6, 0.6},
                groundSpecularColor = {0.1, 0.1, 0.1},
                groundShadowDensity = 0.7,
            },
            water = {
                planeColor = {0.0, 0.4, 0.0},
                surfaceColor = {0.75, 0.8, 0.85},
                surfaceAlpha = 0.5,
                absorb = {0.003, 0.004, 0.005},
                baseColor = {0.1, 0.2, 0.3},
                minColor = {0.02, 0.03, 0.04},
            },
        }
        return mapinfo
    "#;

    fn assert_rich(a: &MapAppearance) {
        assert_eq!(a.void_water, Some(true));
        assert_eq!(a.void_ground, Some(true));
        assert_eq!(a.void_alpha_min, Some(0.75));
        assert_eq!(a.extractor_radius, Some(90.0));
        // surfaceColor wins for the effective tint; planeColor kept separately.
        assert_eq!(a.water_color, Some([0.75, 0.8, 0.85]));
        assert_eq!(a.water_plane_color, Some([0.0, 0.4, 0.0]));
        assert_eq!(a.water_absorb, Some([0.003, 0.004, 0.005]));
        assert_eq!(a.water_base_color, Some([0.1, 0.2, 0.3]));
        assert_eq!(a.water_min_color, Some([0.02, 0.03, 0.04]));
        assert_eq!(a.cloud_color, Some([0.9, 0.9, 1.0]));
        assert_eq!(a.fog_start, Some(0.8));
        assert_eq!(a.fog_end, Some(0.9));
        assert_eq!(a.cloud_density, Some(0.42));
        // sunColor is read from `lighting` (canonical), not `atmosphere`.
        assert_eq!(a.sun_color, Some([1.0, 0.9, 0.8]));
        assert_eq!(a.ground_ambient_color, Some([0.4, 0.4, 0.4]));
        assert_eq!(a.ground_diffuse_color, Some([0.6, 0.6, 0.6]));
        assert_eq!(a.ground_specular_color, Some([0.1, 0.1, 0.1]));
        assert_eq!(a.ground_shadow_density, Some(0.7));
    }

    #[test]
    fn scanner_reads_broadened_appearance() {
        assert_rich(&parse_appearance(RICH));
    }

    #[test]
    fn eval_reads_broadened_appearance() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let a = eval_appearance(root, RICH).expect("RICH evaluates");
        assert_rich(&a);
        // RICH sets only `lighting.sunColor`, which the engine's sky ignores.
        assert_eq!(a.sky_sun_color, None);
    }

    #[test]
    fn the_sky_sun_colour_comes_from_atmosphere_only() {
        let src = r#"return {
            atmosphere = { sunColor = {1.0, 0.5, 0.25} },
            lighting = { sunColor = {0.1, 0.2, 0.3} },
        }"#;
        let a = eval_appearance(Path::new(env!("CARGO_MANIFEST_DIR")), src).expect("evaluates");
        assert_eq!(a.sky_sun_color, Some([1.0, 0.5, 0.25]));
        assert_eq!(a.sun_color, Some([0.1, 0.2, 0.3]));
    }

    #[test]
    fn parses_appearance_inline() {
        let a = parse_appearance(TMA);
        assert_eq!(a.void_water, Some(true));
        assert_eq!(a.force_rendering, Some(false));
        assert_eq!(a.water_color, Some([0.75, 0.8, 0.85]));
        assert_eq!(a.water_alpha, Some(0.55));
        assert_eq!(a.sky_color, Some([0.64, 0.55, 0.43]));
        assert_eq!(a.sun_dir, Some([-0.5, 0.53, -0.79]));
    }

    #[test]
    fn commented_planecolor_is_ignored() {
        // surfaceColor present, so it wins; but also confirm a lone commented
        // planeColor never leaks in.
        let only_commented = "water = { --planeColor = {0.1, 0.2, 0.3}, }";
        assert_eq!(parse_appearance(only_commented).water_color, None);
    }

    #[test]
    fn parses_multiline_arrays() {
        let a = parse_appearance(ATG);
        assert_eq!(a.name.as_deref(), Some("All That Glitters v2.2.3"));
        assert_eq!(a.void_water, Some(false));
        assert_eq!(a.min_height, Some(100.0));
        assert_eq!(a.max_height, Some(800.0));
        assert_eq!(a.sky_color, Some([0.7, 0.6, 0.4]));
        assert_eq!(a.sun_dir, Some([0.5, 0.4, -0.5]));
        assert_eq!(a.water_color, Some([0.25, 0.40, 0.45]));
    }

    #[test]
    fn whole_word_keys_dont_match_substrings() {
        // "name" must not be found inside "shortname"/"smtFileName0".
        let s = r#"shortname = "X", smtFileName0 = "Y", name = "Real","#;
        assert_eq!(parse_appearance(s).name.as_deref(), Some("Real"));
    }

    #[test]
    fn empty_on_no_match() {
        assert_eq!(parse_appearance("return {}"), MapAppearance::default());
    }

    #[test]
    fn parses_skybox_reference() {
        let s = r#"atmosphere = { skyBox = "spacey.dds", skyColor = {0.1, 0.2, 0.3} },"#;
        assert_eq!(parse_appearance(s).sky_box.as_deref(), Some("spacey.dds"));
        // A commented-out skyBox is stripped before scanning.
        let commented = "atmosphere = { --skyBox = \"old.dds\", }";
        assert_eq!(parse_appearance(commented).sky_box, None);
        assert_eq!(parse_appearance("return {}").sky_box, None);
    }

    // TMA is a `local mapinfo = {…}` block; wrapping it with `return mapinfo`
    // makes it a real evaluable file. The eval path must agree with the scanner
    // on a file both can read. (ATG is a non-returning loose fragment — only the
    // scanner handles that, which is exactly its fallback role.)
    #[test]
    fn eval_path_matches_scanner() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let src = format!("{TMA}\nreturn mapinfo");
        let evaled = eval_appearance(root, &src).expect("TMA evaluates");
        assert_eq!(evaled.sky_sun_color, Some([1.0, 0.91, 0.75]));
        // The scanner cannot tell `atmosphere.sunColor` from `lighting.sunColor`.
        let mut scanned = parse_appearance(TMA);
        scanned.sky_sun_color = evaled.sky_sun_color;
        assert_eq!(evaled, scanned);
    }
}
