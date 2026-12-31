//! Writes `mapinfo.lua` next to a compiled map.
//!
//! The file is built as a list of [`Edit`]s applied one after another by
//! [`crate::luapatch`], on either an existing `mapinfo.lua` or an empty
//! skeleton. A later feature that adds a section (`resources`, `splats`) adds
//! edits to [`edits`] and nothing else changes.
//!
//! Which fields the page owns:
//! - Always rewritten, because they describe the compile that just ran:
//!   `mapfile`, `smf.minheight`, `smf.maxheight`, `smf.smtFileName0`.
//! - Rewritten when the page sends a value: `name`, `shortname`, `description`,
//!   `author`, `version`, the shading colours, the terrain hardness and the start
//!   positions (an empty list removes `teams`; a shorter one removes the teams
//!   past its end). `name` and `shortname` fall back to the output name when the
//!   file has none.
//! - Written only when the file is new: the atmosphere, lighting, water and
//!   terrain type defaults, plus the engine's global defaults. A file started
//!   from the decompiled map's own `mapinfo.lua` is not new in this sense.
//! - A value the file already has is not written, so the file keeps its own
//!   precision and whatever it computes. [`mapinfo_read`] does the comparing.
//! - Set or removed when the Other settings section says so: any other key.
//! - Everything else in an existing file is left exactly as it was.

use std::path::{Path, PathBuf};

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::luapatch::{apply, index_keys, remove, Key, Mode, Val};
use crate::mapinfo_settings::SettingEdit;
use crate::project_files::{self, Aside};
use crate::shine::SHINE_FILE;
use crate::tile_look::{hash, is_as_written};
use crate::{mapinfo, mapinfo_read, protected_ground, room_weather, smf, void_ground};

/// A team's start position, in elmos.
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
pub struct StartPos {
    pub x: f64,
    pub z: f64,
}

/// What the Compile page sends. An absent field means the page has no opinion.
#[derive(Deserialize, Serialize, Debug, Default, Clone, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct MapinfoForm {
    pub name: Option<String>,
    pub shortname: Option<String>,
    pub description: Option<String>,
    pub author: Option<String>,
    pub version: Option<String>,
    pub sky_color: Option<[f64; 3]>,
    pub fog_color: Option<[f64; 3]>,
    pub sun_color: Option<[f64; 3]>,
    pub sun_dir: Option<[f64; 3]>,
    pub ground_ambient_color: Option<[f64; 3]>,
    pub ground_diffuse_color: Option<[f64; 3]>,
    pub water_surface_color: Option<[f64; 3]>,
    pub water_surface_alpha: Option<f64>,
    pub terrain_hardness: Option<f64>,
    /// One slot per team, in team order. A slot that is `None` is a row the page
    /// left unfilled. The whole list absent means the page has no opinion, and
    /// an empty list means the map has no start positions.
    pub start_positions: Option<Vec<Option<StartPos>>>,
    // Top level fields (`rts/Map/MapInfo.cpp`, `ReadGlobal` and `ReadGui`).
    pub gravity: Option<f64>,
    pub tidal_strength: Option<f64>,
    pub max_metal: Option<f64>,
    pub extractor_radius: Option<f64>,
    pub not_deformable: Option<bool>,
    pub void_water: Option<bool>,
    pub auto_show_metal: Option<bool>,
    // `atmosphere`.
    pub min_wind: Option<f64>,
    pub max_wind: Option<f64>,
    pub fog_start: Option<f64>,
    pub fog_end: Option<f64>,
    pub cloud_color: Option<[f64; 3]>,
    pub cloud_density: Option<f64>,
    // `water`.
    pub water_absorb: Option<[f64; 3]>,
    pub water_base_color: Option<[f64; 3]>,
    pub water_min_color: Option<[f64; 3]>,
    pub water_plane_color: Option<[f64; 3]>,
    pub water_damage: Option<f64>,
    // `lighting`.
    pub ground_specular_color: Option<[f64; 3]>,
    pub ground_shadow_density: Option<f64>,
    pub unit_ambient_color: Option<[f64; 3]>,
    pub unit_diffuse_color: Option<[f64; 3]>,
    pub unit_specular_color: Option<[f64; 3]>,
    pub unit_shadow_density: Option<f64>,
    /// Terrain types to write by index. Each row sets only the fields it has.
    /// The file's other types are left as they are, and the list absent means
    /// the page has no opinion.
    pub terrain_types: Option<Vec<TerrainTypeForm>>,
}

/// One `terrainTypes[index]` entry. An absent field is left as the file has it.
#[derive(Deserialize, Serialize, Debug, Default, Clone, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct TerrainTypeForm {
    /// The typemap value, 0 to 255 (`NUM_TERRAIN_TYPES` in the engine).
    pub index: u8,
    pub name: Option<String>,
    pub hardness: Option<f64>,
    pub receive_tracks: Option<bool>,
    pub tank: Option<f64>,
    pub kbot: Option<f64>,
    pub hover: Option<f64>,
    pub ship: Option<f64>,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WriteOpts {
    pub out_dir: String,
    /// The compile's `-o`. The `.smf` and `.smt` are `<out_suffix>.smf` and `.smt`.
    pub out_suffix: String,
    /// The compile's `-minh` and `-maxh`. When absent the `.smf` header is read.
    pub min_height: Option<f64>,
    pub max_height: Option<f64>,
    #[serde(default)]
    pub info: MapinfoForm,
    /// The folder of the map this one was decompiled from. When `out_dir` has no
    /// `mapinfo.lua`, the writer starts from the one in this folder or its
    /// parent, where mapdecompile leaves it, so the map keeps its own atmosphere,
    /// lighting and water.
    #[serde(default)]
    pub seed_from: Option<String>,
    /// The Other settings section's changes.
    #[serde(default)]
    pub other: Vec<SettingEdit>,
}

#[derive(Debug)]
pub struct Written {
    pub path: PathBuf,
    /// The file did not exist before.
    pub created: bool,
    /// The file's text differs from what was there.
    pub changed: bool,
}

/// One change to the file.
pub enum Edit {
    Put {
        path: Vec<Key>,
        val: Val,
        mode: Mode,
    },
    /// Delete the field. A field the file does not have is left alone.
    Remove { path: Vec<Key> },
    /// Delete the integer keyed fields of the table at `path` numbered `keep`
    /// or higher.
    Trim { path: Vec<Key>, keep: usize },
}

const SKELETON: &str = "local mapinfo = {\n}\n\nreturn mapinfo\n";

fn n(s: &str) -> Key {
    Key::Name(s.into())
}

fn put(path: &[&str], val: Val, mode: Mode) -> Edit {
    Edit::Put {
        path: path.iter().map(|s| n(s)).collect(),
        val,
        mode,
    }
}

fn set(path: &[&str], val: Val) -> Edit {
    put(path, val, Mode::Set)
}

fn default(path: &[&str], val: Val) -> Edit {
    put(path, val, Mode::Default)
}

fn table(entries: Vec<(&str, Val)>) -> Val {
    Val::Table(entries.into_iter().map(|(k, v)| (n(k), v)).collect())
}

fn rgb(c: [f64; 3]) -> Val {
    Val::Array(c.to_vec())
}

fn text(s: &str) -> Val {
    Val::Str(s.into())
}

/// Trimmed text, or `None` when the page left the field empty.
fn filled(s: &Option<String>) -> Option<&str> {
    s.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

/// The values a new file starts with. Colours, wind and shadow densities are
/// the engine's own defaults (`rts/Map/MapInfo.cpp`), so a map that never
/// changes them looks the same as one with no entry at all.
fn new_file_defaults() -> Vec<Edit> {
    let speeds = || {
        table(vec![
            ("tank", Val::Num(1.0)),
            ("kbot", Val::Num(1.0)),
            ("hover", Val::Num(1.0)),
            ("ship", Val::Num(1.0)),
        ])
    };
    vec![
        default(&["maphardness"], Val::Num(100.0)),
        default(&["gravity"], Val::Num(130.0)),
        default(&["tidalStrength"], Val::Num(0.0)),
        default(&["maxMetal"], Val::Num(0.02)),
        default(&["extractorRadius"], Val::Num(500.0)),
        default(&["voidWater"], Val::Bool(false)),
        default(
            &["atmosphere"],
            table(vec![
                ("minWind", Val::Num(5.0)),
                ("maxWind", Val::Num(25.0)),
                ("fogStart", Val::Num(0.1)),
                ("fogEnd", Val::Num(1.0)),
                ("fogColor", rgb([0.7, 0.7, 0.8])),
                ("skyColor", rgb([0.1, 0.15, 0.7])),
                ("sunColor", rgb([1.0, 1.0, 1.0])),
                ("cloudColor", rgb([1.0, 1.0, 1.0])),
                ("cloudDensity", Val::Num(0.5)),
            ]),
        ),
        default(
            &["lighting"],
            table(vec![
                ("sunDir", rgb([0.0, 1.0, 2.0])),
                ("groundAmbientColor", rgb([0.5, 0.5, 0.5])),
                ("groundDiffuseColor", rgb([0.5, 0.5, 0.5])),
                ("groundSpecularColor", rgb([0.1, 0.1, 0.1])),
                ("groundShadowDensity", Val::Num(0.8)),
                ("unitAmbientColor", rgb([0.4, 0.4, 0.4])),
                ("unitDiffuseColor", rgb([0.7, 0.7, 0.7])),
                ("unitShadowDensity", Val::Num(0.8)),
            ]),
        ),
        default(
            &["water"],
            table(vec![
                ("surfaceColor", rgb([0.75, 0.8, 0.85])),
                ("surfaceAlpha", Val::Num(0.55)),
            ]),
        ),
        Edit::Put {
            path: vec![n("terrainTypes")],
            val: Val::Table(vec![(
                Key::Index(0),
                table(vec![
                    ("name", text("Default")),
                    ("hardness", Val::Num(1.0)),
                    ("receiveTracks", Val::Bool(true)),
                    ("moveSpeeds", speeds()),
                ]),
            )]),
            mode: Mode::Default,
        },
    ]
}

/// Every edit for one write, in the order they apply. A new file takes its key
/// order from this list. The identity and the compile's files come first, then
/// the defaults, then the form's overrides, which need the defaults' tables to
/// exist so they change a value instead of starting a half empty table.
///
/// `teams` is what the file's start positions evaluate to now, or `None` when
/// that could not be read. A start position the page sends unchanged is not
/// written, so a file whose teams are computed can be written while the page
/// leaves them as they are.
pub fn edits(
    opts: &WriteOpts,
    min_height: f64,
    max_height: f64,
    new_file: bool,
    teams: Option<&[Option<StartPos>]>,
) -> Vec<Edit> {
    let suffix = opts.out_suffix.trim();
    let form = &opts.info;
    let mut out = Vec::new();

    for (key, value) in [("name", &form.name), ("shortname", &form.shortname)] {
        match filled(value) {
            Some(v) => out.push(set(&[key], text(v))),
            None => out.push(default(&[key], text(suffix))),
        }
    }
    for (key, value) in [
        ("description", &form.description),
        ("author", &form.author),
        ("version", &form.version),
    ] {
        if let Some(v) = filled(value) {
            out.push(set(&[key], text(v)));
        }
    }

    out.push(set(&["mapfile"], text(&format!("{suffix}.smf"))));
    out.push(set(&["smf", "minheight"], Val::Num(min_height)));
    out.push(set(&["smf", "maxheight"], Val::Num(max_height)));
    out.push(set(
        &["smf", "smtFileName0"],
        text(&format!("{suffix}.smt")),
    ));

    if new_file {
        out.extend(new_file_defaults());
    }

    let colours: [(&[&str], Option<[f64; 3]>); 16] = [
        (&["atmosphere", "skyColor"], form.sky_color),
        (&["atmosphere", "fogColor"], form.fog_color),
        (&["atmosphere", "sunColor"], form.sun_color),
        (&["atmosphere", "cloudColor"], form.cloud_color),
        (
            &["lighting", "groundSpecularColor"],
            form.ground_specular_color,
        ),
        (&["lighting", "unitAmbientColor"], form.unit_ambient_color),
        (&["lighting", "unitDiffuseColor"], form.unit_diffuse_color),
        (&["lighting", "unitSpecularColor"], form.unit_specular_color),
        (&["water", "absorb"], form.water_absorb),
        (&["water", "baseColor"], form.water_base_color),
        (&["water", "minColor"], form.water_min_color),
        (&["water", "planeColor"], form.water_plane_color),
        (&["lighting", "sunDir"], form.sun_dir),
        (
            &["lighting", "groundAmbientColor"],
            form.ground_ambient_color,
        ),
        (
            &["lighting", "groundDiffuseColor"],
            form.ground_diffuse_color,
        ),
        (&["water", "surfaceColor"], form.water_surface_color),
    ];
    for (path, value) in colours {
        if let Some(c) = value {
            out.push(set(path, rgb(c)));
        }
    }
    if let Some(a) = form.water_surface_alpha {
        out.push(set(&["water", "surfaceAlpha"], Val::Num(a)));
    }
    if let Some(h) = form.terrain_hardness {
        out.push(Edit::Put {
            path: vec![n("terrainTypes"), Key::Index(0), n("hardness")],
            val: Val::Num(h),
            mode: Mode::Set,
        });
    }

    let numbers: [(&[&str], Option<f64>); 12] = [
        (&["gravity"], form.gravity),
        (&["tidalStrength"], form.tidal_strength),
        (&["maxMetal"], form.max_metal),
        (&["extractorRadius"], form.extractor_radius),
        (&["atmosphere", "minWind"], form.min_wind),
        (&["atmosphere", "maxWind"], form.max_wind),
        (&["atmosphere", "fogStart"], form.fog_start),
        (&["atmosphere", "fogEnd"], form.fog_end),
        (&["atmosphere", "cloudDensity"], form.cloud_density),
        (&["water", "damage"], form.water_damage),
        (
            &["lighting", "groundShadowDensity"],
            form.ground_shadow_density,
        ),
        (&["lighting", "unitShadowDensity"], form.unit_shadow_density),
    ];
    for (path, value) in numbers {
        if let Some(v) = value {
            out.push(set(path, Val::Num(v)));
        }
    }
    let flags: [(&str, Option<bool>); 3] = [
        ("notDeformable", form.not_deformable),
        ("voidWater", form.void_water),
        ("autoShowMetal", form.auto_show_metal),
    ];
    for (key, value) in flags {
        if let Some(v) = value {
            out.push(set(&[key], Val::Bool(v)));
        }
    }

    // Applied after `terrain_hardness`, so a row for type 0 wins over that field.
    for row in form.terrain_types.iter().flatten() {
        out.extend(row_edits(row));
    }

    // Row `i` is team `i`, so the rows after a removed one move down a slot and
    // the file's teams from the end of the list on are deleted. The engine stops
    // reading start positions at the first team that has none, so leaving a gap
    // would hide every team after it. A row the page left incomplete is `None`
    // and keeps its team number: it is left as the file has it.
    match &form.start_positions {
        None => {}
        Some(rows) if rows.is_empty() => out.push(Edit::Remove {
            path: vec![n("teams")],
        }),
        Some(rows) => {
            let now = teams.unwrap_or(&[]);
            for (team, pos) in rows.iter().enumerate() {
                let Some(pos) = pos else { continue };
                if teams.is_some() && now.get(team) == Some(&Some(*pos)) {
                    continue;
                }
                for (axis, v) in [("x", pos.x), ("z", pos.z)] {
                    out.push(Edit::Put {
                        path: vec![n("teams"), Key::Index(team as i64), n("startPos"), n(axis)],
                        val: Val::Num(v),
                        mode: Mode::Set,
                    });
                }
            }
            if teams.is_none() || now.len() > rows.len() {
                out.push(Edit::Trim {
                    path: vec![n("teams")],
                    keep: rows.len(),
                });
            }
        }
    }

    // Last, so a removal wins over a new file's default. A field of the page's own
    // wins over these: an import can put a value here that the field cannot hold,
    // and what the author then types has to replace it.
    for change in &opts.other {
        let path: Vec<Key> = change.path.iter().map(|k| n(k)).collect();
        let typed = out
            .iter()
            .any(|edit| matches!(edit, Edit::Put { path: at, mode: Mode::Set, .. } if *at == path));
        if typed {
            continue;
        }
        out.push(match &change.value {
            Some(value) => Edit::Put {
                path,
                val: value.to_val(),
                mode: Mode::Set,
            },
            None => Edit::Remove { path },
        });
    }
    out
}

/// What writes the fields that `row` has.
pub(crate) fn row_edits(row: &TerrainTypeForm) -> Vec<Edit> {
    let mut out = Vec::new();
    let at = |rest: &[&str]| {
        let mut path = vec![n("terrainTypes"), Key::Index(i64::from(row.index))];
        path.extend(rest.iter().map(|s| n(s)));
        path
    };
    let put_at = |out: &mut Vec<Edit>, rest: &[&str], val: Val| {
        out.push(Edit::Put {
            path: at(rest),
            val,
            mode: Mode::Set,
        });
    };
    if let Some(name) = filled(&row.name) {
        put_at(&mut out, &["name"], text(name));
    }
    if let Some(h) = row.hardness {
        put_at(&mut out, &["hardness"], Val::Num(h));
    }
    if let Some(b) = row.receive_tracks {
        put_at(&mut out, &["receiveTracks"], Val::Bool(b));
    }
    for (key, v) in [
        ("tank", row.tank),
        ("kbot", row.kbot),
        ("hover", row.hover),
        ("ship", row.ship),
    ] {
        if let Some(v) = v {
            put_at(&mut out, &["moveSpeeds", key], Val::Num(v));
        }
    }
    out
}

/// Apply `edits` to `src`.
pub fn patch(src: &str, edits: &[Edit]) -> Result<String, String> {
    edits.iter().try_fold(src.to_string(), |text, e| match e {
        Edit::Put { path, val, mode } => apply(&text, path, val, *mode),
        Edit::Remove { path } => remove(&text, path),
        Edit::Trim { path, keep } => {
            let mut text = text;
            let mut doomed: Vec<i64> = index_keys(&text, path)?
                .into_iter()
                .filter(|&i| usize::try_from(i).is_ok_and(|i| i >= *keep))
                .collect();
            // Highest first, so removing one never renumbers a value still to go.
            doomed.sort_unstable_by(|a, b| b.cmp(a));
            for i in doomed {
                let mut at = path.clone();
                at.push(Key::Index(i));
                text = remove(&text, &at)?;
            }
            Ok(text)
        }
    })
}

/// The file's text must still evaluate when it did before. A patch that breaks
/// a file the mapper had working is refused, not written.
fn evaluates(dir: &Path, src: &str) -> bool {
    mapinfo::eval_appearance(dir, src).is_some()
}

fn heights(opts: &WriteOpts, dir: &Path) -> Result<(f64, f64), String> {
    if let (Some(lo), Some(hi)) = (opts.min_height, opts.max_height) {
        return Ok((lo, hi));
    }
    let smf_path = dir.join(format!("{}.smf", opts.out_suffix.trim()));
    let header = std::fs::read(&smf_path)
        .map_err(|e| format!("could not read {}: {e}", smf_path.display()))
        .and_then(|b| smf::parse_smf_header(&b))?;
    Ok((
        opts.min_height.unwrap_or(f64::from(header.min_height)),
        opts.max_height.unwrap_or(f64::from(header.max_height)),
    ))
}

/// The engine's `MAX_TEAMS` (`rts/Sim/Misc/GlobalConstants.h`). A team number
/// past it is never read, so it is not loaded into the page.
const MAX_TEAMS: usize = 255;

/// The start positions `<dir>/mapinfo.lua` holds, one slot per team up to the
/// highest team that has an entry. A team with no readable `startPos` is `None`.
/// Empty when there is no file or it has no teams. The file is evaluated, so
/// teams a mapper computed are read too.
pub fn read_teams(dir: &Path) -> Result<Vec<Option<StartPos>>, String> {
    let path = dir.join("mapinfo.lua");
    let src = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("could not read {}: {e}", path.display())),
    };
    teams_in(dir, &src).map_err(|e| format!("{}: {e}", path.display()))
}

/// The start positions `src`, a `mapinfo.lua` in `dir`, evaluates to. See
/// [`read_teams`].
pub(crate) fn teams_in(dir: &Path, src: &str) -> Result<Vec<Option<StartPos>>, String> {
    let value = SpringLua::new(dir)
        .and_then(|lua| lua.eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua"))
        .map_err(|e| format!("could not evaluate it: {e}"))?;
    let field = |v: &serde_json::Value, name: &str| {
        v.as_object()?
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.clone())
    };
    let start = |team: &serde_json::Value| {
        let pos = field(team, "startPos")?;
        Some(StartPos {
            x: field(&pos, "x")?.as_f64()?,
            z: field(&pos, "z")?.as_f64()?,
        })
    };
    // A table written as a list has Lua keys from 1, so its first entry is team 1.
    let entries: Vec<(usize, serde_json::Value)> = match field(&value, "teams") {
        Some(serde_json::Value::Object(map)) => map
            .into_iter()
            .filter_map(|(k, v)| Some((k.parse().ok()?, v)))
            .collect(),
        Some(serde_json::Value::Array(list)) => list
            .into_iter()
            .enumerate()
            .map(|(i, v)| (i + 1, v))
            .collect(),
        _ => Vec::new(),
    };
    let mut teams = Vec::new();
    for (team, entry) in entries.into_iter().filter(|(t, _)| *t < MAX_TEAMS) {
        if teams.len() <= team {
            teams.resize(team + 1, None);
        }
        teams[team] = start(&entry);
    }
    Ok(teams)
}

/// The `mapinfo.lua` of the map in `from`, found in that folder or its parent,
/// with the folder it was found in. mapdecompile leaves it a folder above the
/// `maps/` folder that holds the `.smf`. `None` when neither has one.
pub(crate) fn seed_mapinfo(from: &str) -> Result<Option<(PathBuf, String)>, String> {
    let from = Path::new(from);
    for dir in [Some(from), from.parent()].into_iter().flatten() {
        let path = dir.join("mapinfo.lua");
        project_files::refuse_way_out(archive_root(dir), &path)?;
        match std::fs::read_to_string(&path) {
            Ok(src) => return Ok(Some((dir.to_path_buf(), src))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("could not read {}: {e}", path.display())),
        }
    }
    Ok(None)
}

/// A detail texture that changes nothing, in a project's `maps/`. A project that
/// has it names it as `resources.detailTex` unless the map names another.
pub const FLAT_DETAIL: &str = "flat_detail.png";

/// A texture that Compile writes to `maps/` and names in `mapinfo.lua`.
pub struct Made {
    /// The key in `resources`.
    key: &'static str,
    file: &'static str,
}

/// What shines. The engine makes all of the ground shine for one that is named and is not there.
pub const SHINE: Made = Made {
    key: "specularTex",
    file: SHINE_FILE,
};

/// The light on the floors of rooms.
pub const GLOW: Made = Made {
    key: "lightEmissionTex",
    file: crate::room_ground::textures::GLOW_FILE,
};

/// The grain of steel that the Metal look has close up.
pub const GRAIN: Made = Made {
    key: "detailTex",
    file: crate::tile_look::GRAIN_FILE,
};

impl Made {
    /// `src`, a `mapinfo.lua` whose includes are found from `root`, for a map that `has` this or
    /// has none. Another one that the map names stays.
    fn named(&self, root: &Path, src: String, has: bool) -> Result<String, String> {
        let path = ["resources", self.key];
        match mapinfo::resource_name(root, &src, self.key) {
            None if has => patch(&src, &[default(&path, text(self.file))]),
            Some(name) if !has && name.eq_ignore_ascii_case(self.file) => {
                let path = path.into_iter().map(n).collect();
                patch(&src, &[Edit::Remove { path }])
            }
            _ => Ok(src),
        }
    }

    /// Another texture of the map's own that the `mapinfo.lua` in `dir` names in place of this,
    /// with the key.
    pub fn replaced_by(&self, dir: &Path) -> Option<String> {
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).ok()?;
        let name = mapinfo::resource_name(dir, &src, self.key)?;
        (!name.eq_ignore_ascii_case(self.file)).then(|| format!("{name} (resources.{})", self.key))
    }

    /// Whether it is in the `maps/` of the map in `dir`.
    pub fn is_in(&self, dir: &Path) -> bool {
        crate::archive::maps_dir(dir).join(self.file).is_file()
    }

    /// Names it, or takes its name out, in the `mapinfo.lua` that is in `dir`, if one is.
    ///
    /// # Errors
    ///
    /// Fails if the name has to go and the file has an error that hides whether it did.
    pub fn name(&self, dir: &Path, has: bool) -> Result<(), String> {
        let path = dir.join("mapinfo.lua");
        let project = archive_root(dir);
        project_files::refuse_way_out(project, &path)?;
        let src = match std::fs::read_to_string(&path) {
            Ok(src) => src,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(format!("could not read {}: {e}", path.display())),
        };
        let after = self.named(dir, src.clone(), has)?;
        let still = || after.to_ascii_lowercase().contains(self.file);
        if !has && still() && !evaluates(dir, &after) {
            return Err(format!(
                "{} has an error in it, so {} could not be taken out of it. Correct the file and compile again.",
                path.display(),
                self.file
            ));
        }
        if after != src {
            project_files::write(project, &path, &after)?;
        }
        Ok(())
    }
}

/// Write `<out_dir>/mapinfo.lua`, creating it or patching the one there.
pub fn write(opts: &WriteOpts) -> Result<Written, String> {
    let suffix = opts.out_suffix.trim();
    if suffix.is_empty() {
        return Err("the output name is empty".into());
    }
    let dir = PathBuf::from(&opts.out_dir);
    let path = dir.join("mapinfo.lua");
    let project = archive_root(&dir);
    // Its text would otherwise be copied into the map.
    project_files::refuse_way_out(project, &path)?;
    let mut existing = match std::fs::read_to_string(&path) {
        Ok(s) => Some(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("could not read {}: {e}", path.display())),
    };
    let created = existing.is_none();
    // Where the text came from, so a file it includes is found from there.
    let mut root = dir.clone();
    if let (true, Some(seed)) = (created, opts.seed_from.as_deref()) {
        if let Some((from, src)) = seed_mapinfo(seed)? {
            root = from;
            existing = Some(src);
        }
    }
    let smf_path = dir.join(format!("{suffix}.smf"));
    if !smf_path.is_file() {
        return Err(format!(
            "{} is not there. Compile the map first.",
            smf_path.display()
        ));
    }
    let (min_height, max_height) = heights(opts, &dir)?;
    let before = existing.as_deref().unwrap_or(SKELETON);
    // A value the file already has is not written. A file that will not
    // evaluate is patched with everything the page sends.
    let mut opts = opts.clone();
    if let Some(now) = existing
        .as_deref()
        .and_then(|src| mapinfo_read::form_in(&root, src).ok())
    {
        mapinfo_read::drop_unchanged(&mut opts.info, &now);
    }
    // From the text the patch starts from, so the two cannot disagree.
    let teams = match existing.as_deref() {
        Some(src) => teams_in(&root, src).ok(),
        None => Some(Vec::new()),
    };
    let mut wanted = edits(
        &opts,
        min_height,
        max_height,
        existing.is_none(),
        teams.as_deref(),
    );
    if crate::archive::maps_dir(&dir).join(FLAT_DETAIL).is_file() {
        wanted.push(default(&["resources", "detailTex"], text(FLAT_DETAIL)));
    }
    let mut after = patch(before, &wanted)?;
    for made in [SHINE, GLOW, GRAIN] {
        after = made.named(&root, after, made.is_in(&dir))?;
    }
    after = protected_ground::named(&root, &dir, after)?;
    let void;
    (after, void) = void_ground::named(&root, &dir, after)?;
    let weather;
    (after, weather) = room_weather::named(&root, &dir, after)?;

    if existing.as_deref().is_some_and(|e| evaluates(&root, e)) && !evaluates(&root, &after) {
        return Err(format!(
            "the edited {} no longer evaluates, so nothing was written",
            path.display()
        ));
    }
    // A file started from the seed is new in `dir` even though its text is not.
    let changed = created || existing.as_deref() != Some(after.as_str());
    if changed {
        project_files::write(project, &path, &after)?;
    }
    void_ground::written(&dir, void.as_ref())?;
    room_weather::save(&dir, weather.as_ref())?;
    forget_sky(&dir, &after)?;
    Ok(Written {
        path,
        created,
        changed,
    })
}

/// What `atmosphere.skyBox` is set to for a sky coilbox generates. The engine
/// reads the skybox from `maps/<skyBox>` (`rts/Rendering/Env/ISky.cpp`), so the
/// file is `maps/generated_sky.dds` beside `mapinfo.lua`.
pub const GENERATED_SKYBOX: &str = "generated_sky.dds";

/// What it was set to before #6510, for a flat picture of the sky.
const OLD_GENERATED_SKYBOX: &str = "skybox.jpg";

/// The hash of the picture that [`write_skybox`] wrote, beside the map's folders.
const SKY_RECORD: &str = "coilbox-sky.txt";

/// The picture of the sky that `src`, the `mapinfo.lua` in `dir`, names.
fn sky_in(dir: &Path, src: &str) -> Option<String> {
    let now = mapinfo::eval_appearance(dir, src).unwrap_or_else(|| mapinfo::parse_appearance(src));
    now.sky_box
}

/// Takes the generated sky away from a map in `dir` whose `mapinfo.lua` is `src` and no longer names
/// it, or it would go into the package. One that something else changed stays.
fn forget_sky(dir: &Path, src: &str) -> Result<(), String> {
    let root = archive_root(dir);
    let record = root.join(SKY_RECORD);
    let Ok(was) = std::fs::read_to_string(&record) else {
        return Ok(());
    };
    if sky_in(dir, src).is_some_and(|name| name.eq_ignore_ascii_case(GENERATED_SKYBOX)) {
        return Ok(());
    }
    let path = crate::archive::maps_dir(dir).join(GENERATED_SKYBOX);
    if is_as_written(&path, was.trim()) {
        project_files::remove(root, &path)?;
    }
    project_files::remove(root, &record)
}

/// What [`write_skybox`] wrote.
#[derive(Debug)]
pub struct SkyboxWritten {
    pub path: PathBuf,
    /// `mapinfo.lua` did not already name the generated sky.
    pub mapinfo_changed: bool,
}

/// Write a generated sky into the map in `dir` as
/// `maps/generated_sky.dds`, and point `atmosphere.skyBox` at it.
///
/// `jpeg` must be a 2:1 JPEG, a panorama. It is written as a cube map. A map
/// whose `mapinfo.lua` already names another skybox is refused rather than
/// having its own sky replaced.
pub fn write_skybox(dir: &Path, jpeg: &[u8]) -> Result<SkyboxWritten, String> {
    let mut reader =
        image::ImageReader::with_format(std::io::Cursor::new(jpeg), image::ImageFormat::Jpeg);
    reader.no_limits();
    let img = reader
        .decode()
        .map_err(|e| format!("the sky is not a readable JPEG: {e}"))?;
    if img.width() != 2 * img.height() {
        return Err(format!(
            "the sky is {}x{}, but a panorama is twice as wide as it is tall",
            img.width(),
            img.height()
        ));
    }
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
    let named = sky_in(dir, &src);
    let own = |n: &String| {
        n.trim().is_empty()
            || [GENERATED_SKYBOX, OLD_GENERATED_SKYBOX]
                .iter()
                .any(|ours| n.eq_ignore_ascii_case(ours))
    };
    if let Some(name) = named.filter(|n| !own(n)) {
        return Err(format!(
            "mapinfo.lua already names the skybox {name}, so the generated sky was not written"
        ));
    }
    let after = patch(
        &src,
        &[set(&["atmosphere", "skyBox"], text(GENERATED_SKYBOX))],
    )?;
    if evaluates(dir, &src) && !evaluates(dir, &after) {
        return Err(format!(
            "the edited {} no longer evaluates, so nothing was written",
            info.display()
        ));
    }

    // Both files are written aside before either replaces anything, so a
    // failed write or a failed sky rename leaves the map as it was.
    let path = crate::archive::maps_dir(dir).join(GENERATED_SKYBOX);
    let mapinfo_changed = after != src;
    let sky = crate::sky_cube::from_panorama(&img.into_rgb8());
    let mut aside = Aside::default();
    aside.write(project, &path, &sky)?;
    aside.write(project, &project.join(SKY_RECORD), hash(&sky).as_bytes())?;
    if mapinfo_changed {
        aside.write(project, &info, after.as_bytes())?;
    }
    aside.put_in_place()?;
    Ok(SkyboxWritten {
        path,
        mapinfo_changed,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `w` by `h` JPEG.
    fn jpeg(w: u32, h: u32) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(w, h, image::Rgb([40, 80, 200]))
            .write_to(&mut out, image::ImageFormat::Jpeg)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn a_generated_sky_is_written_under_maps_and_named_in_mapinfo() {
        let dir = temp_dir("sky");
        write(&opts(&dir)).unwrap();
        let w = write_skybox(&dir, &jpeg(64, 32)).unwrap();
        assert_eq!(w.path, dir.join("maps").join("generated_sky.dds"));
        assert!(w.mapinfo_changed);
        // Six faces as tall as the picture, in its colour.
        let sky = std::fs::read(&w.path).unwrap();
        assert_eq!(sky.len(), 128 + 6 * 32 * 32 * 4);
        for pixel in sky[128..].as_chunks::<4>().0 {
            for (part, wanted) in pixel.iter().zip([200, 80, 40, 255]) {
                assert!(part.abs_diff(wanted) <= 2, "{pixel:?}");
            }
        }
        assert_eq!(eval(&dir)["atmosphere"]["skyBox"], "generated_sky.dds");
        // Writing it again replaces the picture and leaves mapinfo.lua alone.
        assert!(!write_skybox(&dir, &jpeg(64, 32)).unwrap().mapinfo_changed);
    }

    #[test]
    fn a_generated_sky_goes_when_mapinfo_no_longer_names_it() {
        for is_changed in [false, true] {
            let dir = temp_dir("sky_goes");
            std::fs::write(dir.join("m.smf"), "x").unwrap();
            let mut o = opts(&dir);
            o.out_suffix = "m".into();
            (o.min_height, o.max_height) = (Some(0.0), Some(100.0));
            write(&o).unwrap();
            let sky = write_skybox(&dir, &jpeg(64, 32)).unwrap().path;
            write(&o).unwrap();
            assert!(sky.is_file());
            if is_changed {
                std::fs::write(&sky, "mine").unwrap();
            }
            let info = dir.join("mapinfo.lua");
            let src = std::fs::read_to_string(&info).unwrap();
            std::fs::write(&info, src.replace(GENERATED_SKYBOX, "")).unwrap();
            write(&o).unwrap();
            assert_eq!(sky.is_file(), is_changed);
            assert!(!archive_root(&dir).join(SKY_RECORD).exists());
        }
    }

    #[test]
    fn a_map_with_its_own_skybox_keeps_it() {
        let dir = temp_dir("own-sky");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { atmosphere = { skyBox = \"mine.dds\" } }",
        )
        .unwrap();
        let err = write_skybox(&dir, &jpeg(64, 32)).unwrap_err();
        assert!(err.contains("mine.dds"), "{err}");
        assert!(!dir.join("maps").exists());
    }

    #[test]
    fn an_empty_sky_box_is_no_sky_of_its_own() {
        let dir = temp_dir("empty-sky");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { atmosphere = { skyBox = \"\" } }",
        )
        .unwrap();
        write_skybox(&dir, &jpeg(64, 32)).unwrap();
        assert_eq!(eval(&dir)["atmosphere"]["skyBox"], "generated_sky.dds");
    }

    #[test]
    fn a_flat_sky_written_before_is_replaced() {
        let dir = temp_dir("old-sky");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { atmosphere = { skyBox = \"skybox.jpg\" } }",
        )
        .unwrap();
        assert!(write_skybox(&dir, &jpeg(64, 32)).unwrap().mapinfo_changed);
        assert_eq!(eval(&dir)["atmosphere"]["skyBox"], "generated_sky.dds");
    }

    #[test]
    fn a_sky_that_is_not_a_two_to_one_jpeg_is_refused() {
        let dir = temp_dir("bad-sky");
        write(&opts(&dir)).unwrap();
        assert!(write_skybox(&dir, &jpeg(64, 64)).is_err());
        assert!(write_skybox(&dir, b"not a picture").is_err());
        assert!(!dir.join("maps").exists());
    }

    #[test]
    fn a_sky_needs_a_mapinfo_to_name_it() {
        let dir = temp_dir("no-info");
        let err = write_skybox(&dir, &jpeg(64, 32)).unwrap_err();
        assert!(err.contains("Write mapinfo.lua first"), "{err}");
    }

    /// Options for `mymap`, with a stand-in `.smf` in `dir` unless one is there.
    fn opts(dir: &Path) -> WriteOpts {
        let smf = dir.join("mymap.smf");
        if !smf.exists() {
            std::fs::write(smf, b"stand-in").unwrap();
        }
        WriteOpts {
            out_dir: dir.to_string_lossy().into(),
            out_suffix: "mymap".into(),
            min_height: Some(-20.0),
            max_height: Some(480.0),
            info: MapinfoForm::default(),
            seed_from: None,
            other: Vec::new(),
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapinfo-write-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// The file's table as JSON, keys as written. Integer keys come back as
    /// strings, so `teams[0]` is `v["teams"]["0"]`.
    fn eval(dir: &Path) -> serde_json::Value {
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        SpringLua::new(dir)
            .unwrap()
            .eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua")
            .unwrap()
    }

    #[test]
    fn a_new_file_evaluates_with_the_compile_values() {
        let dir = temp_dir("new");
        let mut o = opts(&dir);
        o.info.description = Some("A test map".into());
        o.info.author = Some("Tom".into());
        o.info.version = Some("1.2".into());
        o.info.start_positions = Some(vec![
            Some(StartPos {
                x: 512.0,
                z: 1024.0,
            }),
            Some(StartPos {
                x: 3000.0,
                z: 2000.0,
            }),
        ]);
        let w = write(&o).unwrap();
        assert!(w.created && w.changed);
        let v = eval(&dir);
        assert_eq!(v["name"], "mymap");
        assert_eq!(v["shortname"], "mymap");
        assert_eq!(v["description"], "A test map");
        assert_eq!(v["author"], "Tom");
        assert_eq!(v["version"], "1.2");
        assert_eq!(v["mapfile"], "mymap.smf");
        assert_eq!(v["smf"]["minheight"], -20);
        assert_eq!(v["smf"]["maxheight"], 480);
        assert_eq!(v["smf"]["smtFileName0"], "mymap.smt");
        assert_eq!(v["teams"]["1"]["startPos"]["x"], 3000);
        assert_eq!(v["teams"]["0"]["startPos"]["z"], 1024);
        assert_eq!(v["terrainTypes"]["0"]["name"], "Default");
        assert_eq!(v["atmosphere"]["skyColor"][1], 0.15);
        assert_eq!(v["water"]["surfaceAlpha"], 0.55);
    }

    const OWN_INFO: &str = "-- AcidicQuarry\nlocal mapinfo = {\n  name = \"Acidic Quarry\",\n  gravity = 90,\n  atmosphere = { fogColor = {0.62, 0.70, 0.18}, skyColor = {0.5, 0.5, 0.45} },\n  mapfile = \"maps/old.smf\",\n}\nreturn mapinfo\n";

    /// A decompiled map: its own `mapinfo.lua` in `dir`, the images and the
    /// recompile in `dir/maps`, which is what `out_dir` is.
    fn decompiled(tag: &str) -> (PathBuf, PathBuf) {
        let dir = temp_dir(tag);
        let maps = dir.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::write(dir.join("mapinfo.lua"), OWN_INFO).unwrap();
        (dir, maps)
    }

    #[test]
    fn a_recompile_starts_from_the_decompiled_maps_own_mapinfo() {
        let (dir, maps) = decompiled("seed");
        let mut o = opts(&maps);
        o.seed_from = Some(maps.to_string_lossy().into());
        let w = write(&o).unwrap();
        assert!(w.created && w.changed);
        let v = eval(&maps);
        assert_eq!(v["atmosphere"]["fogColor"][0], 0.62);
        assert_eq!(v["atmosphere"]["skyColor"][2], 0.45);
        assert_eq!(v["gravity"], 90);
        assert_eq!(v["name"], "Acidic Quarry");
        assert_eq!(v["mapfile"], "mymap.smf");
        assert_eq!(v["smf"]["maxheight"], 480);
        assert!(!v.as_object().unwrap().contains_key("lighting"));
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            OWN_INFO
        );
    }

    #[test]
    fn the_form_still_overrides_the_seeded_file() {
        let (_dir, maps) = decompiled("seed-form");
        let mut o = opts(&maps);
        o.seed_from = Some(maps.to_string_lossy().into());
        o.info.fog_color = Some([0.1, 0.2, 0.3]);
        write(&o).unwrap();
        let v = eval(&maps);
        assert_eq!(v["atmosphere"]["fogColor"][1], 0.2);
        assert_eq!(v["atmosphere"]["skyColor"][0], 0.5);
    }

    #[test]
    fn a_file_in_the_out_dir_wins_over_the_seed() {
        let (_dir, maps) = decompiled("seed-own");
        let mut o = opts(&maps);
        write(&o).unwrap();
        o.seed_from = Some(maps.to_string_lossy().into());
        let w = write(&o).unwrap();
        assert!(!w.created && !w.changed);
        assert_eq!(eval(&maps)["atmosphere"]["fogColor"][0], 0.7);
    }

    #[test]
    fn a_seed_with_no_mapinfo_falls_back_to_the_defaults() {
        let dir = temp_dir("seed-none");
        let mut o = opts(&dir);
        o.seed_from = Some(dir.join("elsewhere").to_string_lossy().into());
        assert!(write(&o).unwrap().created);
        assert_eq!(eval(&dir)["atmosphere"]["fogColor"][0], 0.7);
    }

    #[test]
    fn a_second_write_keeps_what_the_mapper_changed() {
        let dir = temp_dir("again");
        let mut o = opts(&dir);
        write(&o).unwrap();
        let path = dir.join("mapinfo.lua");
        let hand = std::fs::read_to_string(&path)
            .unwrap()
            .replace("gravity = 130,", "gravity = 90, -- floaty")
            .replace("maxMetal = 0.02", "maxMetal = 1.5");
        std::fs::write(&path, format!("-- my map\n{hand}")).unwrap();

        o.max_height = Some(500.0);
        o.info.start_positions = Some(vec![Some(StartPos { x: 1.0, z: 2.0 })]);
        let w = write(&o).unwrap();
        assert!(!w.created && w.changed);

        let after = std::fs::read_to_string(&path).unwrap();
        assert!(after.starts_with("-- my map\n"));
        assert!(after.contains("gravity = 90, -- floaty"));
        let v = eval(&dir);
        assert_eq!(v["maxMetal"], 1.5);
        assert_eq!(v["smf"]["maxheight"], 500);
        assert_eq!(v["teams"]["0"]["startPos"]["x"], 1);
    }

    #[test]
    fn an_unfilled_start_position_keeps_the_team_numbers_after_it() {
        let dir = temp_dir("gap");
        let mut o = opts(&dir);
        o.info.start_positions = Some(vec![None, None, Some(StartPos { x: 7.0, z: 8.0 })]);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["teams"]["2"]["startPos"]["x"], 7);
        assert!(v["teams"].get("0").is_none());
    }

    const THREE_TEAMS: &str = "-- my map\nlocal mapinfo = {\n    name = \"Mine\",\n    gravity = 130, -- floaty\n    teams = {\n        [0] = { startPos = { x = 1, z = 2 } },\n        [1] = { startPos = { x = 3, z = 4 } }, -- the middle one\n        [2] = { startPos = { x = 5, z = 6 } },\n    },\n}\nreturn mapinfo\n";

    fn pos(x: f64, z: f64) -> Option<StartPos> {
        Some(StartPos { x, z })
    }

    #[test]
    fn a_team_removed_on_the_page_leaves_the_file_with_the_rest_renumbered() {
        let dir = temp_dir("remove-middle");
        std::fs::write(dir.join("mapinfo.lua"), THREE_TEAMS).unwrap();
        let mut o = opts(&dir);
        o.info.start_positions = Some(vec![pos(1.0, 2.0), pos(5.0, 6.0)]);
        write(&o).unwrap();

        let v = eval(&dir);
        assert_eq!(v["teams"]["0"]["startPos"]["x"], 1);
        assert_eq!(v["teams"]["1"]["startPos"]["x"], 5);
        assert_eq!(v["teams"]["1"]["startPos"]["z"], 6);
        assert!(v["teams"].get("2").is_none());
        let text = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(text.starts_with("-- my map\n"));
        assert!(text.contains("gravity = 130, -- floaty"));
    }

    #[test]
    fn no_start_positions_removes_the_teams_block_and_nothing_else() {
        let dir = temp_dir("remove-all");
        std::fs::write(dir.join("mapinfo.lua"), THREE_TEAMS).unwrap();
        let mut o = opts(&dir);
        o.info.start_positions = Some(Vec::new());
        write(&o).unwrap();

        let v = eval(&dir);
        assert!(v.get("teams").is_none());
        assert_eq!(v["name"], "Mine");
        let text = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(text.contains("gravity = 130, -- floaty"));
        assert!(!text.contains("startPos"));
    }

    #[test]
    fn a_page_with_no_opinion_leaves_the_teams_alone() {
        let dir = temp_dir("no-opinion");
        std::fs::write(dir.join("mapinfo.lua"), THREE_TEAMS).unwrap();
        write(&opts(&dir)).unwrap();
        let v = eval(&dir);
        assert_eq!(v["teams"]["2"]["startPos"]["x"], 5);
    }

    #[test]
    fn an_unfilled_row_is_left_as_the_file_has_it_and_later_teams_stay() {
        let dir = temp_dir("unfilled");
        std::fs::write(dir.join("mapinfo.lua"), THREE_TEAMS).unwrap();
        let mut o = opts(&dir);
        o.info.start_positions = Some(vec![pos(1.0, 2.0), None, pos(7.0, 8.0)]);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["teams"]["1"]["startPos"]["x"], 3);
        assert_eq!(v["teams"]["2"]["startPos"]["x"], 7);
    }

    #[test]
    fn computed_teams_the_page_did_not_change_are_not_an_error() {
        let dir = temp_dir("computed-teams");
        let src = "return {\n    teams = { [0] = (function() return { startPos = { x = 1, z = 2 } } end)() },\n}\n";
        std::fs::write(dir.join("mapinfo.lua"), src).unwrap();
        let mut o = opts(&dir);
        o.info.start_positions = Some(vec![pos(1.0, 2.0)]);
        write(&o).unwrap();
        let text = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(text.contains(
            "teams = { [0] = (function() return { startPos = { x = 1, z = 2 } } end)() },"
        ));

        o.info.start_positions = Some(vec![pos(9.0, 2.0)]);
        assert!(write(&o).is_err());
        o.info.start_positions = Some(Vec::new());
        write(&o).unwrap();
        assert!(eval(&dir).get("teams").is_none());
    }

    #[test]
    fn a_team_list_written_without_keys_is_trimmed_and_negative_keys_are_left() {
        let dir = temp_dir("positional-teams");
        let src = "return {\n    teams = {\n        [-1] = { startPos = { x = 7, z = 7 } },\n        [0] = { startPos = { x = 1, z = 2 } },\n        { startPos = { x = 3, z = 4 } },\n        { startPos = { x = 5, z = 6 } },\n    },\n}\n";
        std::fs::write(dir.join("mapinfo.lua"), src).unwrap();
        let mut o = opts(&dir);
        o.info.start_positions = Some(vec![pos(1.0, 2.0), pos(3.0, 4.0)]);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["teams"]["-1"]["startPos"]["x"], 7);
        assert_eq!(v["teams"]["1"]["startPos"]["x"], 3);
        assert!(v["teams"].get("2").is_none());
    }

    #[test]
    fn the_teams_of_a_file_are_read_back_by_team_number() {
        let dir = temp_dir("read-teams");
        assert!(read_teams(&dir).unwrap().is_empty());
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { Teams = { [0] = { StartPos = { x = 1, z = 2 } }, [2] = { startpos = { x = 5.5, z = 6 } }, [1] = {} } }",
        )
        .unwrap();
        assert_eq!(
            read_teams(&dir).unwrap(),
            vec![pos(1.0, 2.0), None, pos(5.5, 6.0)]
        );
        std::fs::write(dir.join("mapinfo.lua"), "return { name = \"x\" }").unwrap();
        assert!(read_teams(&dir).unwrap().is_empty());
    }

    #[test]
    fn a_team_number_past_the_engine_limit_is_not_read() {
        let dir = temp_dir("read-teams-limit");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { teams = { [0] = { startPos = { x = 1, z = 2 } }, [4000000000] = { startPos = { x = 3, z = 4 } } } }",
        )
        .unwrap();
        assert_eq!(read_teams(&dir).unwrap(), vec![pos(1.0, 2.0)]);
    }

    #[test]
    fn a_map_that_was_not_compiled_is_an_error() {
        let dir = temp_dir("no-smf");
        let mut o = opts(&dir);
        std::fs::remove_file(dir.join("mymap.smf")).unwrap();
        o.min_height = Some(0.0);
        o.max_height = Some(1.0);
        let err = write(&o).unwrap_err();
        assert!(err.contains("mymap.smf"), "{err}");
        assert!(!dir.join("mapinfo.lua").exists());
    }

    #[test]
    fn a_form_colour_on_a_new_file_keeps_the_rest_of_its_table() {
        let dir = temp_dir("new-colour");
        let mut o = opts(&dir);
        o.info.sky_color = Some([0.2, 0.3, 0.4]);
        write(&o).unwrap();
        let text = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(text.starts_with("local mapinfo = {\n    name = \"mymap\","));
        let v = eval(&dir);
        assert_eq!(v["atmosphere"]["skyColor"][0], 0.2);
        assert_eq!(v["atmosphere"]["maxWind"], 25);
    }

    #[test]
    fn writing_twice_with_no_change_leaves_the_file_alone() {
        let dir = temp_dir("same");
        let o = opts(&dir);
        write(&o).unwrap();
        let w = write(&o).unwrap();
        assert!(!w.created && !w.changed);
    }

    #[test]
    fn an_existing_file_does_not_gain_the_new_file_defaults() {
        let dir = temp_dir("existing");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "local mapinfo = {\n    name = \"Mine\",\n    author = \"Me\",\n}\nreturn mapinfo\n",
        )
        .unwrap();
        write(&opts(&dir)).unwrap();
        let v = eval(&dir);
        assert_eq!(v["name"], "Mine");
        assert_eq!(v["author"], "Me");
        assert_eq!(v["shortname"], "mymap");
        assert!(v.get("atmosphere").is_none());
        assert!(v.get("gravity").is_none());
    }

    #[test]
    fn a_form_value_overrides_the_same_other_setting() {
        let dir = temp_dir("both");
        let mut o = opts(&dir);
        o.other = vec![SettingEdit {
            path: vec!["water".into(), "baseColor".into()],
            value: Some(crate::mapinfo_settings::SettingValue::List(vec![
                2.5, 1.5, 1.25,
            ])),
        }];
        write(&o).unwrap();
        assert_eq!(eval(&dir)["water"]["baseColor"][0], 2.5);
        o.info.water_base_color = Some([0.5, 0.25, 0.75]);
        write(&o).unwrap();
        assert_eq!(eval(&dir)["water"]["baseColor"][0], 0.5);
    }

    #[test]
    fn a_form_value_overrides_the_file() {
        let dir = temp_dir("override");
        let mut o = opts(&dir);
        write(&o).unwrap();
        o.info.sky_color = Some([0.2, 0.3, 0.4]);
        o.info.terrain_hardness = Some(2.0);
        o.info.name = Some("Renamed".into());
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["name"], "Renamed");
        assert_eq!(v["atmosphere"]["skyColor"][2], 0.4);
        assert_eq!(v["terrainTypes"]["0"]["hardness"], 2);
    }

    #[test]
    fn heights_come_from_the_smf_header_when_the_form_has_none() {
        let dir = temp_dir("header");
        let mut smf = vec![0u8; 52];
        smf[..15].copy_from_slice(b"spring map file");
        smf[44..48].copy_from_slice(&(-5.0f32).to_le_bytes());
        smf[48..52].copy_from_slice(&75.0f32.to_le_bytes());
        std::fs::write(dir.join("mymap.smf"), smf).unwrap();
        let mut o = opts(&dir);
        o.min_height = None;
        o.max_height = None;
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["smf"]["minheight"], -5);
        assert_eq!(v["smf"]["maxheight"], 75);
    }

    #[test]
    fn gameplay_fields_go_where_the_engine_reads_them() {
        let dir = temp_dir("gameplay");
        let mut o = opts(&dir);
        o.info.gravity = Some(90.0);
        o.info.tidal_strength = Some(12.0);
        o.info.max_metal = Some(0.03);
        o.info.extractor_radius = Some(100.0);
        o.info.not_deformable = Some(true);
        o.info.void_water = Some(true);
        o.info.auto_show_metal = Some(false);
        o.info.min_wind = Some(2.0);
        o.info.max_wind = Some(30.0);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["gravity"], 90);
        assert_eq!(v["tidalStrength"], 12);
        assert_eq!(v["maxMetal"], 0.03);
        assert_eq!(v["extractorRadius"], 100);
        assert_eq!(v["notDeformable"], true);
        assert_eq!(v["voidWater"], true);
        assert_eq!(v["autoShowMetal"], false);
        assert_eq!(v["atmosphere"]["minWind"], 2);
        assert_eq!(v["atmosphere"]["maxWind"], 30);
        // The rest of the new file's tables stay.
        assert_eq!(v["atmosphere"]["fogEnd"], 1);
    }

    #[test]
    fn atmosphere_water_and_lighting_fields_are_written() {
        let dir = temp_dir("look");
        let mut o = opts(&dir);
        o.info.fog_start = Some(0.3);
        o.info.fog_end = Some(0.9);
        o.info.cloud_color = Some([0.1, 0.2, 0.3]);
        o.info.cloud_density = Some(0.7);
        o.info.water_absorb = Some([0.01, 0.02, 0.03]);
        o.info.water_base_color = Some([0.1, 0.1, 0.2]);
        o.info.water_min_color = Some([0.0, 0.1, 0.2]);
        o.info.water_plane_color = Some([0.0, 0.4, 0.5]);
        o.info.water_damage = Some(4.0);
        o.info.ground_specular_color = Some([0.2, 0.2, 0.2]);
        o.info.ground_shadow_density = Some(0.5);
        o.info.unit_ambient_color = Some([0.3, 0.3, 0.3]);
        o.info.unit_diffuse_color = Some([0.6, 0.6, 0.6]);
        o.info.unit_specular_color = Some([0.9, 0.9, 0.9]);
        o.info.unit_shadow_density = Some(0.6);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["atmosphere"]["fogStart"], 0.3);
        assert_eq!(v["atmosphere"]["fogEnd"], 0.9);
        assert_eq!(v["atmosphere"]["cloudColor"][2], 0.3);
        assert_eq!(v["atmosphere"]["cloudDensity"], 0.7);
        assert_eq!(v["water"]["absorb"][1], 0.02);
        assert_eq!(v["water"]["baseColor"][2], 0.2);
        assert_eq!(v["water"]["minColor"][1], 0.1);
        assert_eq!(v["water"]["planeColor"][2], 0.5);
        assert_eq!(v["water"]["damage"], 4);
        assert_eq!(v["water"]["surfaceAlpha"], 0.55);
        assert_eq!(v["lighting"]["groundSpecularColor"][0], 0.2);
        assert_eq!(v["lighting"]["groundShadowDensity"], 0.5);
        assert_eq!(v["lighting"]["unitAmbientColor"][0], 0.3);
        assert_eq!(v["lighting"]["unitDiffuseColor"][0], 0.6);
        assert_eq!(v["lighting"]["unitSpecularColor"][0], 0.9);
        assert_eq!(v["lighting"]["unitShadowDensity"], 0.6);
    }

    #[test]
    fn new_fields_added_to_an_existing_file_keep_the_rest_of_it() {
        let dir = temp_dir("look-existing");
        std::fs::write(dir.join("mapinfo.lua"), THREE_TEAMS).unwrap();
        let mut o = opts(&dir);
        o.info.max_wind = Some(9.0);
        o.info.water_absorb = Some([0.1, 0.2, 0.3]);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["atmosphere"]["maxWind"], 9);
        assert_eq!(v["water"]["absorb"][0], 0.1);
        let text = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(text.contains("gravity = 130, -- floaty"));
    }

    fn terrain(index: u8) -> TerrainTypeForm {
        TerrainTypeForm {
            index,
            ..TerrainTypeForm::default()
        }
    }

    #[test]
    fn terrain_types_are_written_by_index() {
        let dir = temp_dir("terrain-types");
        let mut o = opts(&dir);
        o.info.terrain_types = Some(vec![
            TerrainTypeForm {
                name: Some(" Mud ".into()),
                hardness: Some(3.0),
                receive_tracks: Some(false),
                tank: Some(0.5),
                kbot: Some(0.6),
                hover: Some(0.7),
                ship: Some(0.0),
                ..terrain(7)
            },
            TerrainTypeForm {
                tank: Some(2.0),
                ..terrain(255)
            },
        ]);
        write(&o).unwrap();
        let v = eval(&dir);
        let mud = &v["terrainTypes"]["7"];
        assert_eq!(mud["name"], "Mud");
        assert_eq!(mud["hardness"], 3);
        assert_eq!(mud["receiveTracks"], false);
        assert_eq!(mud["moveSpeeds"]["tank"], 0.5);
        assert_eq!(mud["moveSpeeds"]["kbot"], 0.6);
        assert_eq!(mud["moveSpeeds"]["hover"], 0.7);
        assert_eq!(mud["moveSpeeds"]["ship"], 0);
        assert_eq!(v["terrainTypes"]["255"]["moveSpeeds"]["tank"], 2);
        assert!(v["terrainTypes"]["255"].get("name").is_none());
        // The default type stays.
        assert_eq!(v["terrainTypes"]["0"]["name"], "Default");
    }

    #[test]
    fn a_terrain_type_row_for_an_existing_type_changes_only_its_fields() {
        let dir = temp_dir("terrain-existing");
        let mut o = opts(&dir);
        write(&o).unwrap();
        o.info.terrain_hardness = Some(2.0);
        o.info.terrain_types = Some(vec![TerrainTypeForm {
            name: Some("Rock".into()),
            hardness: Some(5.0),
            ..terrain(0)
        }]);
        write(&o).unwrap();
        let v = eval(&dir);
        assert_eq!(v["terrainTypes"]["0"]["name"], "Rock");
        // The row wins over the page's terrain hardness field.
        assert_eq!(v["terrainTypes"]["0"]["hardness"], 5);
        assert_eq!(v["terrainTypes"]["0"]["moveSpeeds"]["tank"], 1);
        assert_eq!(v["terrainTypes"]["0"]["receiveTracks"], true);
    }

    #[test]
    fn no_terrain_types_leaves_the_file_alone() {
        let dir = temp_dir("terrain-none");
        let o = opts(&dir);
        write(&o).unwrap();
        let before = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        let mut o = opts(&dir);
        o.info.terrain_types = Some(Vec::new());
        let w = write(&o).unwrap();
        assert!(!w.changed);
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            before
        );
    }

    #[test]
    fn a_file_the_writer_cannot_edit_is_an_error_and_is_not_touched() {
        let dir = temp_dir("computed");
        let src = "return VFS.Include(\"maps/other.lua\")\n";
        std::fs::write(dir.join("mapinfo.lua"), src).unwrap();
        assert!(write(&opts(&dir)).is_err());
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            src
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_where_mapinfo_and_the_sky_go_are_not_followed() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("links");
        let opts = opts(&dir);
        let outside = Outside::holding("return { name = \"theirs\" }\n");
        outside.link(
            &dir,
            &[
                "mapinfo.lua.tmp",
                "maps/generated_sky.dds",
                "maps/generated_sky.dds.tmp",
            ],
        );
        write(&opts).unwrap();
        write_skybox(&dir, &jpeg(64, 32)).unwrap();
        outside.is_replaced(&dir, &["mapinfo.lua", "maps/generated_sky.dds"]);

        // Its text would be copied into the project.
        outside.link(&dir, &["mapinfo.lua"]);
        for e in [
            write(&opts).unwrap_err(),
            write_skybox(&dir, &jpeg(64, 32)).unwrap_err(),
            seed_mapinfo(&opts.out_dir).unwrap_err(),
        ] {
            assert!(e.contains("mapinfo.lua is a link"), "{e}");
        }
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_sky_is_not_written_in_a_linked_maps_folder() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("folder-link");
        write(&opts(&dir)).unwrap();
        let outside = Outside::new();
        outside.link_folder(&dir, "maps");
        assert!(write_skybox(&dir, &jpeg(64, 32)).is_err());
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
