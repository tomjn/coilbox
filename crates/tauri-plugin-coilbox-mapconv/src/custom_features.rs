//! Features a map carries itself (issue #6088): a model in `objects3d/`, its
//! textures in `unittextures/` and a definition under `features/`.
//!
//! Reads every definition under a map's root for the picker and the 3D view,
//! as the engine does (issue #6115), and writes one from the "Add your own"
//! form. A file the form wrote starts with [`MARKER`], and only such a file is
//! written over. A decompiled map's project is its `maps/` folder, so every
//! entry point here reads and writes the folder above it.

use std::collections::{BTreeMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Component, Path, PathBuf};

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::archive::archive_root;
use crate::features::MAX_NAME_BYTES;
use crate::indoor_pieces::Shipped;
use crate::open_image;
use crate::project_files;
use crate::ta_keys;
use crate::tile_defs::{MODELS, PICTURES};
use crate::tile_features;

/// The first line of a definition the form wrote.
pub const MARKER: &str = "-- Written by Coilbox. Edit it with Add your own in the Features tool.";

/// Texture formats a copy with alpha 0 can be saved in.
const ALPHA_FORMATS: [&str; 4] = ["png", "tga", "tif", "tiff"];

/// One definition as the engine will read it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Definition {
    /// Lowercased, as the engine names it.
    pub name: String,
    pub description: String,
    /// The model's path under `objects3d/`, as the definition gives it.
    pub object: Option<String>,
    pub footprint_x: f64,
    pub footprint_z: f64,
    pub height: f64,
    pub blocking: bool,
    pub reclaimable: bool,
    /// Whether it is a geothermal vent.
    pub geo_thermal: bool,
    pub metal: f64,
    pub energy: f64,
    pub damage: f64,
    /// Coilbox wrote the file, so the form can change it.
    pub owned: bool,
    /// The file's path under the map's root.
    pub file: String,
    pub light: Light,
    #[serde(skip)]
    pub keys: Keys,
}

/// How a definition asks a game to light its model.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Light {
    /// The normal map as the definition names it, a path under the map's root.
    pub normal: Option<String>,
    /// The second texture has glow, metal and roughness.
    pub pbr: bool,
    /// The game a map is played in decides it, so the form cannot.
    pub by_game: bool,
}

/// The keys of a definition's custom parameters that Splinter Faction, Beyond All Reason and
/// other games with their shader read.
const PBR: &str = "cuspbr";
const NORMAL: &str = "normaltex";

/// The formats those games read a normal map from.
const NORMAL_FORMATS: [&str; 5] = ["png", "dds", "tga", "jpg", "bmp"];

/// What a definition coilbox wrote can say besides what the form shows. An edit
/// keeps it.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Keys {
    /// It stands straight up on a slope.
    pub upright: bool,
    /// It stays at the height it was put at in water.
    pub floating: bool,
    /// Units told to reclaim an area leave it.
    pub not_autoreclaimed: bool,
    pub flammable: bool,
    pub indestructible: bool,
    /// The feature it becomes when it is destroyed, or nothing.
    pub dead: String,
    /// A picture in `unittextures/` that the engine lays on the ground under it,
    /// and how many 16 elmos wide and long that is.
    pub decal: Option<(String, u32, u32)>,
    /// What gadgets read from it.
    pub custom: BTreeMap<String, String>,
}

/// The custom key of a feature whose model goes by the game (#6574), and what it can
/// be: which of the answers of [`CHOICE`] names the model's folder.
pub(crate) const BY_GAME: &str = "ta_model";
pub(crate) const SOLID: &str = "solid";
pub(crate) const CARD: &str = "card";

/// The file of the map that chooses as a match loads.
pub(crate) const CHOICE: &str = "mapconfig/coilbox_ta_models.lua";

#[derive(Debug, Default, Serialize)]
pub struct Project {
    pub features: Vec<Definition>,
    /// The models the definitions name, keyed by `object`, in the shape of
    /// `UnitModelResult` in the frontend. A model that will not read is left
    /// out.
    pub models: BTreeMap<String, Model>,
    /// The file in the thumbnail cache with the points and triangles of `models`, laid out
    /// as [`Points`] has them. None without models.
    pub points: Option<String>,
    pub errors: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    format: &'static str,
    path: String,
    radius: f32,
    height: f32,
    mid: [f32; 3],
    root: Piece,
    textures: Vec<Texture>,
    #[serde(skip_serializing_if = "Option::is_none")]
    texture2: Option<Texture>,
    /// The picture of its bumps, for one whose definition asks a game to light it by the
    /// metal and the roughness in its second texture.
    #[serde(skip_serializing_if = "Option::is_none")]
    normal_texture: Option<Texture>,
    palette_faces: u32,
    errors: Vec<String>,
}

#[derive(Debug, Serialize)]
struct Piece {
    name: String,
    offset: [f32; 3],
    groups: Vec<Group>,
    children: Vec<Piece>,
}

#[derive(Debug, Serialize)]
struct Group {
    #[serde(skip_serializing_if = "Option::is_none")]
    texture: Option<String>,
    /// Where it starts in [`Points`], in bytes.
    at: usize,
    vertices: usize,
    /// Three to a triangle.
    indices: usize,
}

/// The points and triangles of every [`Group`], one after the other. As JSON they take many
/// times their size in memory (#6709). A group is x, y and z of each vertex, then of each
/// normal, then u and v of each vertex, then the indices. All are 4 bytes, low byte first.
#[derive(Default)]
struct Points(Vec<u8>);

impl Points {
    fn add(
        &mut self,
        texture: Option<String>,
        vertices: usize,
        numbers: impl Iterator<Item = f32>,
        indices: &[u32],
    ) -> Group {
        let at = self.0.len();
        for number in numbers {
            // A stranger's model can have any bits here, and nothing can draw these.
            let number = if number.is_finite() { number } else { 0.0 };
            self.0.extend(number.to_le_bytes());
        }
        debug_assert_eq!(self.0.len() - at, vertices * 8 * 4);
        self.0.extend(indices.iter().flat_map(|i| i.to_le_bytes()));
        Group {
            texture,
            at,
            vertices,
            indices: indices.len(),
        }
    }

    /// Puts them in the folder `cache`, and answers the name of the file. It is made from the
    /// content, because the webview keeps what it has loaded by a name.
    fn save(&self, cache: &Path) -> Result<String, String> {
        let mut hash = DefaultHasher::new();
        self.0.hash(&mut hash);
        let name = format!("{:016x}-models.bin", hash.finish());
        let file = cache.join(&name);
        if coilbox_thumb_cache::holds_len(&file, self.0.len() as u64) {
            coilbox_thumb_cache::touch(&file);
        } else {
            coilbox_thumb_cache::write_whole(&file, &self.0)
                .map_err(|e| format!("could not write the models to the cache: {e}"))?;
        }
        crate::sweep_cache(cache, &[&name]);
        Ok(name)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Texture {
    name: String,
    source: String,
    file: String,
    team_colour: bool,
    /// A `.3do` palette entry, drawn in this colour and backed by no file.
    #[serde(skip_serializing_if = "Option::is_none")]
    palette_colour: Option<[u8; 3]>,
}

/// What the form holds when it is saved.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub name: String,
    pub description: String,
    pub footprint_x: u32,
    pub footprint_z: u32,
    pub height: f64,
    pub blocking: bool,
    pub reclaimable: bool,
    pub metal: f64,
    pub energy: f64,
    pub damage: f64,
    /// The `.s3o` to copy in. Empty keeps the model of the feature edited.
    #[serde(default)]
    pub model: String,
    /// The files for the model's two textures. Empty keeps what the map has.
    #[serde(default)]
    pub texture1: String,
    #[serde(default)]
    pub texture2: String,
    /// Save the first texture with its alpha set to 0.
    #[serde(default)]
    pub clear_alpha: bool,
    /// The file of the normal map to copy in, empty for none. Absent keeps what the feature has.
    #[serde(default)]
    pub normal: Option<String>,
    /// Whether the second texture has glow, metal and roughness. Absent keeps what the feature
    /// has.
    #[serde(default)]
    pub pbr: Option<bool>,
    /// The name of the feature being edited, or none for a new one.
    #[serde(default)]
    pub replaces: Option<String>,
}

/// What a picked model asks for.
#[derive(Debug, PartialEq, Serialize)]
pub struct ModelInfo {
    pub height: f32,
    /// The texture names the model holds, empty for none.
    pub texture1: String,
    pub texture2: String,
    /// Where each was found: beside the model, in a `unittextures` folder next
    /// to the model's, or in the map.
    pub found1: Option<String>,
    pub found2: Option<String>,
    /// The normal map that the unit builder put beside its textures.
    pub normal: Option<String>,
    /// The second texture has glow, metal and roughness, which only the names that the unit
    /// builder gives can tell.
    pub pbr: bool,
}

/// The name of an atlas that the unit builder exported, without its extension.
fn exported_atlas(texture1: &str) -> Option<&str> {
    let stem = texture1.strip_suffix(".png")?;
    stem.starts_with("coilbox_").then_some(stem)
}

/// What the normal map of an exported atlas can be called. Every style of a library shares one,
/// so `coilbox_indoor-dim` has `coilbox_indoor-normal.png`.
fn normal_names(texture1: &str) -> Vec<String> {
    let mut stem = exported_atlas(texture1);
    let mut out = Vec::new();
    while let Some(name) = stem {
        out.push(format!("{name}-normal.png"));
        stem = name.rsplit_once('-').map(|(shorter, _)| shorter);
    }
    out
}

/// `name` in `dir`, ignoring case, as the engine's VFS does.
pub(crate) fn find_in(dir: &Path, name: &str) -> Option<PathBuf> {
    let exact = dir.join(name);
    let wanted = name.to_lowercase();
    std::fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .find(|e| e.file_name().to_string_lossy().to_lowercase() == wanted)
        .map(|e| e.path())
        .or_else(|| exact.is_file().then_some(exact))
}

/// The folder `name` under the map's root, however it is capitalised.
pub(crate) fn folder_in(root: &Path, name: &str) -> PathBuf {
    find_in(root, name).unwrap_or_else(|| root.join(name))
}

/// The name of the picture in `unittextures/` that `value`, one of a definition's custom
/// parameters, is the path of. Games read a picture of a surface's bumps by one.
pub(crate) fn in_textures(value: &str) -> Option<&str> {
    let (folder, name) = value.split_once(['/', '\\'])?;
    folder.eq_ignore_ascii_case("unittextures").then_some(name)
}

/// Whether `name` is a relative path that stays under the folder it is put in.
/// None with a colon does, because a part such as `D:` is a drive on Windows once
/// it is joined to a folder by itself.
pub(crate) fn stays_inside(name: &str) -> bool {
    !name.is_empty()
        && !name.contains(':')
        && !name
            .split(['/', '\\'])
            .any(|part| !matches!(part, "" | ".") && part.trim_matches(['.', ' ']).is_empty())
        && Path::new(name)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

/// The model file `object` names, found as the engine finds it
/// (`CModelLoader::FindModelPath`, `rts/Rendering/Models/IModelParser.cpp`):
/// at the map's root and then under `objects3d/`, and a name with no extension
/// is a `.3do` before it is an `.s3o`.
pub(crate) fn model_file(root: &Path, object: &str) -> Option<PathBuf> {
    let object = object.replace('\\', "/");
    if !stays_inside(&object) {
        return None;
    }
    let mut parts: Vec<&str> = object.split('/').collect();
    let last = parts.pop()?;
    let names = if extension(last).is_empty() {
        vec![format!("{last}.3do"), format!("{last}.s3o")]
    } else {
        vec![last.to_string()]
    };
    [root.to_path_buf(), folder_in(root, "objects3d")]
        .into_iter()
        .find_map(|base| {
            let dir = parts.iter().fold(base, |dir, part| folder_in(&dir, part));
            names
                .iter()
                .find_map(|name| find_in(&dir, name).filter(|p| p.is_file()))
        })
}

fn read_model(path: &Path) -> Result<coilbox_s3o::Model, String> {
    let bytes =
        std::fs::read(path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    parse_model(&bytes).map_err(|e| format!("could not read {}: {e}", path.display()))
}

/// What a model may hold, which is what a zip of a tile set may.
pub(crate) fn most_bytes() -> usize {
    usize::try_from(coilbox_unzip::MAX_UNPACKED_BYTES).unwrap_or(usize::MAX)
}

fn parse_model(bytes: &[u8]) -> Result<coilbox_s3o::Model, coilbox_s3o::Error> {
    coilbox_s3o::read_within(bytes, &mut most_bytes())
}

pub(crate) fn extension(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

/// The size and time of each file that the definitions under the map's root can be made of.
pub(crate) fn stamps(root: &Path) -> Vec<(PathBuf, Option<String>)> {
    fn walk(folder: &Path, out: &mut Vec<(PathBuf, Option<String>)>) {
        let entries = std::fs::read_dir(folder).into_iter().flatten().flatten();
        for entry in entries {
            let path = entry.path();
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                walk(&path, out);
            } else {
                let stamp = crate::file_stamp(&path);
                out.push((path, stamp));
            }
        }
    }
    let mut out = Vec::new();
    for folder in ["features", "objects3d", "unittextures"] {
        walk(&folder_in(root, folder), &mut out);
    }
    out.sort();
    out
}

/// The files ending `ext` anywhere under `dir`, in path order.
fn files_under(dir: &Path, ext: &str) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
    {
        let path = entry.path();
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            files.extend(files_under(&path, ext));
        } else if path.is_file() && extension(&path.to_string_lossy()) == ext {
            files.push(path);
        }
    }
    files.sort();
    files
}

/// The feature tables a `.tdf` file holds. Its values are all text.
fn tdf_table(path: &Path) -> Result<Map<String, Value>, String> {
    fn table(nodes: BTreeMap<String, coilbox_tdf::Node>) -> Map<String, Value> {
        let value = |node| match node {
            coilbox_tdf::Node::Value(text) => Value::String(text),
            coilbox_tdf::Node::Table(keys) => Value::Object(table(keys)),
        };
        let nodes = nodes.into_iter();
        nodes.map(|(key, node)| (key, value(node))).collect()
    }
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let (text, _) = coilbox_tdf::decode(&bytes);
    let document = coilbox_tdf::parse(&text).map_err(|e| e.to_string())?;
    Ok(table(document.tree()))
}

/// The table a `.lua` definition file returns, and whether the form wrote it.
fn lua_table(root: &Path, path: &Path, file: &str) -> Result<(bool, Map<String, Value>), String> {
    let src = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let lua = SpringLua::new(root).map_err(|e| e.to_string())?;
    // `lowerkeys` is a global in the engine's definition loader. On the first
    // line, so error line numbers stay true.
    let value = lua
        .eval_value(&format!("lowerkeys = __lowerkeys; {src}"), file)
        .map_err(|e| e.to_string())?;
    match value {
        Value::Object(table) => Ok((src.starts_with(MARKER), table)),
        _ => Err("does not return a table of features".into()),
    }
}

/// One definition as its file has it, with its own keys in lower case.
pub(crate) struct Raw {
    pub keys: Map<String, Value>,
    /// Coilbox wrote the file for the form.
    pub owned: bool,
    /// The file's path under the map's root.
    pub file: String,
}

/// Every definition under the map's root, in name order, and the files that
/// would not read.
pub fn definitions(root: &Path) -> (Vec<Definition>, Vec<String>) {
    let (found, errors) = raw_definitions(root);
    let found = found.into_iter().map(|(name, raw)| {
        let Raw { keys, owned, file } = raw;
        definition(&name, &Value::Object(keys), owned, &file)
    });
    (found.collect(), errors)
}

/// The same with all their keys, by their names in lower case. The `.tdf` files are read
/// first and the `.lua` files after, so a later definition of a name replaces an earlier
/// one, as in the engine.
pub(crate) fn raw_definitions(root: &Path) -> (BTreeMap<String, Raw>, Vec<String>) {
    let root = archive_root(root);
    let folder = folder_in(root, "features");
    let mut out = BTreeMap::new();
    let mut errors = Vec::new();
    let mut paths = files_under(&folder, "tdf");
    paths.extend(files_under(&folder, "lua"));
    for path in paths {
        let below = path.strip_prefix(&folder).unwrap_or(&path);
        let file = format!("features/{}", below.to_string_lossy().replace('\\', "/"));
        let table = if extension(&file) == "tdf" {
            tdf_table(&path).map(|table| (false, table))
        } else {
            lua_table(root, &path, &file)
        };
        match table {
            Ok((owned, table)) => {
                for (name, def) in table {
                    if let Value::Object(keys) = def {
                        let raw = Raw {
                            keys: lowered(keys),
                            owned,
                            file: file.clone(),
                        };
                        out.insert(name.to_lowercase(), raw);
                    }
                }
            }
            Err(e) => errors.push(format!("{file}: {e}")),
        }
    }
    (out, errors)
}

/// The engine reads a definition's keys in any case.
pub(crate) fn lowered(keys: Map<String, Value>) -> Map<String, Value> {
    let keys = keys.into_iter();
    keys.map(|(key, value)| (key.to_lowercase(), value))
        .collect()
}

pub(crate) fn definition(name: &str, def: &Value, owned: bool, file: &str) -> Definition {
    let number = |key: &str, or: f64| match def.get(key) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(or),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(or),
        _ => or,
    };
    let flag = |key: &str, or: bool| match def.get(key) {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        Some(Value::String(s)) => match s.trim() {
            s if s.eq_ignore_ascii_case("true") => true,
            s if s.eq_ignore_ascii_case("false") => false,
            s => s.parse::<f64>().map_or(or, |n| n != 0.0),
        },
        _ => or,
    };
    let text = |key: &str| def.get(key).and_then(Value::as_str).map(str::to_string);
    let custom: BTreeMap<String, String> = match def.get("customparams") {
        Some(Value::Object(custom)) => custom
            .iter()
            .filter_map(|(key, value)| {
                let value = match value {
                    Value::String(text) => text.clone(),
                    Value::Number(_) | Value::Bool(_) => value.to_string(),
                    _ => return None,
                };
                Some((key.clone(), value))
            })
            .collect(),
        _ => BTreeMap::new(),
    };
    Definition {
        name: name.to_lowercase(),
        description: text("description").unwrap_or_default(),
        object: text("object").filter(|o| !o.is_empty()),
        footprint_x: number("footprintx", 1.0),
        footprint_z: number("footprintz", 1.0),
        height: number("height", 0.0),
        blocking: flag("blocking", true),
        reclaimable: flag("reclaimable", !flag("indestructible", false)),
        geo_thermal: flag("geothermal", false),
        metal: number("metal", 0.0),
        energy: number("energy", 0.0),
        damage: number("damage", 0.0),
        owned,
        file: file.to_string(),
        light: Light {
            normal: custom.get(NORMAL).filter(|path| !path.is_empty()).cloned(),
            pbr: custom.contains_key(PBR),
            by_game: custom.contains_key(BY_GAME),
        },
        keys: Keys {
            upright: flag("upright", false),
            floating: flag("floating", false),
            not_autoreclaimed: !flag("autoreclaimable", true),
            flammable: flag("flammable", false),
            indestructible: flag("indestructible", false),
            dead: text("featuredead").unwrap_or_default(),
            decal: text("buildinggrounddecaltype")
                .filter(|_| flag("usebuildinggrounddecal", false))
                .map(|picture| {
                    let side = |key| number(key, 4.0) as u32;
                    let across = side("buildinggrounddecalsizex");
                    (picture, across, side("buildinggrounddecalsizey"))
                }),
            custom,
        },
    }
}

/// Copy one of the map's textures into the folder the webview loads model
/// textures from, converting the formats it cannot read. None for a texture
/// the map does not hold or that will not convert.
fn cached_texture(root: &Path, cache: &Path, name: &str) -> Option<Texture> {
    if !stays_inside(name) {
        return None;
    }
    let path = find_in(&folder_in(root, "unittextures"), name)?;
    Some(texture(name, cache_file(&path, cache, true)?))
}

/// The texture that a model calls `name`, which is `file` in the cache.
fn texture(name: &str, file: String) -> Texture {
    Texture {
        name: name.to_string(),
        source: format!("unittextures/{name}"),
        file,
        team_colour: false,
        palette_colour: None,
    }
}

/// Copy the image at `path` into `cache` and answer its file name there.
/// Without `keep_alpha` a converted copy is opaque.
fn cache_file(path: &Path, cache: &Path, keep_alpha: bool) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let ext = extension(&path.to_string_lossy());
    cache_bytes(&bytes, &ext, cache, keep_alpha)
}

/// [`cache_file`] for the `bytes` of an image whose name ends in `ext`.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
fn cache_bytes(bytes: &[u8], ext: &str, cache: &Path, keep_alpha: bool) -> Option<String> {
    let mut hash = DefaultHasher::new();
    bytes.hash(&mut hash);
    let raw = matches!(ext, "png" | "jpg" | "jpeg" | "dds");
    let file = format!(
        "{}_{:016x}.{}",
        if keep_alpha { "map" } else { "map3do" },
        hash.finish(),
        if raw { ext } else { "png" }
    );
    let target = cache.join(&file);
    if !target.is_file() {
        std::fs::create_dir_all(cache).ok()?;
        if raw {
            std::fs::write(&target, bytes).ok()?;
        } else {
            let picture = image_in(bytes, ext).ok()?;
            if keep_alpha {
                picture.save(&target).ok()?;
            } else {
                picture.to_rgb8().save(&target).ok()?;
            }
        }
    }
    Some(file)
}

/// [`open_image`] for the `bytes` of a file whose name ends in `ext`.
fn image_in(bytes: &[u8], ext: &str) -> image::ImageResult<image::DynamicImage> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes));
    if let Some(format) = image::ImageFormat::from_extension(ext) {
        reader.set_format(format);
    }
    let mut reader = reader.with_guessed_format()?;
    reader.no_limits();
    reader.decode()
}

/// Formats probed for a `.3do` tile, which a model names without one.
const TILE_FORMATS: [&str; 6] = ["dds", "tga", "png", "bmp", "jpg", "jpeg"];

/// A `.3do` with the textures the map itself holds: tiles, `teamtex.txt` and
/// `palette.pal` under `unittextures/tatex/`. The game's atlas is not read, so a
/// tile the map lacks is drawn untextured.
fn read_3do(
    root: &Path,
    cache: &Path,
    path: &Path,
    object: &str,
    points: &mut Points,
) -> Result<Model, String> {
    let could_not = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", path.display());
    let bytes = std::fs::read(path).map_err(|e| could_not(&e))?;
    let mut left = most_bytes();
    let model = coilbox_3do::read_within(&bytes, &mut left).map_err(|e| could_not(&e))?;
    let tatex = folder_in(&folder_in(root, "unittextures"), "tatex");
    let held = |name: &str| find_in(&tatex, name).and_then(|p| std::fs::read(p).ok());
    let teamtex: HashSet<String> = held("teamtex.txt")
        .map(|b| {
            String::from_utf8_lossy(&b)
                .lines()
                .map(|l| l.trim().to_lowercase())
                .filter(|l| !l.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let palette = held("palette.pal").and_then(|b| coilbox_3do::read_palette(&b));
    let flat = coilbox_3do_convert::flatten(&model, palette.as_ref());

    // An empty name is the engine's `00`, and the viewer matches by name.
    let named = |name: String| {
        if name.is_empty() {
            coilbox_3do::EMPTY_TEXTURE_NAME.to_string()
        } else {
            name
        }
    };
    let textures = flat
        .textures
        .into_iter()
        .map(|(name, palette_colour)| {
            let want = name.trim().to_lowercase();
            let team_colour = palette_colour.is_none() && teamtex.contains(&want);
            let tile_name = format!("{want}00");
            let tile = (palette_colour.is_none() && !team_colour && stays_inside(&tile_name))
                .then(|| {
                    TILE_FORMATS
                        .iter()
                        .find_map(|ext| find_in(&tatex, &format!("{tile_name}.{ext}")))
                })
                .flatten();
            let source = tile
                .as_deref()
                .and_then(Path::file_name)
                .map(|n| format!("unittextures/tatex/{}", n.to_string_lossy()))
                .unwrap_or_default();
            Texture {
                file: tile
                    .and_then(|p| cache_file(&p, cache, false))
                    .unwrap_or_default(),
                name: named(name),
                source,
                team_colour,
                palette_colour,
            }
        })
        .collect();

    fn piece_of(
        from: coilbox_3do_convert::FlatPiece,
        named: &dyn Fn(String) -> String,
        points: &mut Points,
    ) -> Piece {
        Piece {
            name: from.name,
            offset: from.offset,
            groups: from
                .batches
                .into_iter()
                .map(|b| {
                    let vertices = b.positions.len() / 3;
                    let numbers = b.positions.into_iter().chain(b.normals).chain(b.uvs);
                    points.add(b.texture.map(named), vertices, numbers, &b.indices)
                })
                .collect(),
            children: from
                .children
                .into_iter()
                .map(|c| piece_of(c, named, points))
                .collect(),
        }
    }

    Ok(Model {
        format: "3do",
        path: format!("objects3d/{object}"),
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        root: piece_of(flat.root, &named, points),
        textures,
        texture2: None,
        normal_texture: None,
        palette_faces: flat.palette_faces,
        errors: Vec::new(),
    })
}

fn piece(from: &coilbox_s3o::Piece, texture: Option<&str>, points: &mut Points) -> Piece {
    let indices = from.triangles();
    let mut groups = Vec::new();
    if !indices.is_empty() {
        let vertices = &from.vertices;
        let numbers = vertices.iter().flat_map(|v| v.pos);
        let numbers = numbers.chain(vertices.iter().flat_map(|v| v.normal));
        let numbers = numbers.chain(vertices.iter().flat_map(|v| v.uv));
        let texture = texture.map(str::to_string);
        groups.push(points.add(texture, vertices.len(), numbers, &indices));
    }
    Piece {
        name: from.name.clone(),
        offset: from.offset,
        groups,
        children: from
            .children
            .iter()
            .map(|c| piece(c, texture, points))
            .collect(),
    }
}

/// The picture of the bumps of a feature that a game lights by its second texture. Splinter
/// Faction does so for one with both of these keys.
fn normal_of(custom: &BTreeMap<String, String>) -> Option<&str> {
    custom.get(PBR).filter(|value| *value == "1")?;
    in_textures(custom.get(NORMAL)?)
}

/// The `.s3o` that `feature` calls `object`, with the textures that `find` answers for the
/// names in it.
fn drawn(
    (feature, object): (&Definition, &str),
    model: &coilbox_s3o::Model,
    find: impl Fn(&str) -> Option<Texture>,
    points: &mut Points,
) -> Model {
    let texture = (!model.texture1.is_empty()).then_some(model.texture1.as_str());
    Model {
        format: "s3o",
        path: format!("objects3d/{object}"),
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        root: piece(&model.root, texture, points),
        textures: texture.and_then(&find).into_iter().collect(),
        texture2: find(&model.texture2),
        normal_texture: normal_of(&feature.keys.custom).and_then(&find),
        palette_faces: 0,
        errors: Vec::new(),
    }
}

/// The definitions under the root of the map in the folder `project`, those that came with
/// its terrain tiles, the `pieces` of indoor maps where it has any, and their models, with the
/// textures copied into `cache` and the points into the thumbnail cache `thumbs`.
pub fn read(project: &Path, cache: &Path, thumbs: &Path, pieces: Option<&Shipped>) -> Project {
    let root = archive_root(project);
    let (mut features, mut errors) = definitions(root);
    let own = features.len();
    // The map's own takes the place of a tile's, as Compile has it.
    let names: HashSet<String> = features.iter().map(|f| f.name.clone()).collect();
    let tiles = tile_features::shown(project).unwrap_or_else(|e| {
        errors.push(e);
        tile_features::Shown::default()
    });
    let theirs = tiles.features.into_iter();
    features.extend(theirs.filter(|f| !names.contains(&f.name)));
    let mut files = tiles.files;
    if let Some(pieces) = pieces {
        match pieces.bundle(|name| !names.contains(name)) {
            Ok(bundle) => {
                files.extend(bundle.files);
                let defs = bundle.defs.into_iter();
                features.extend(
                    defs.map(|(name, def)| definition(&name, &Value::Object(def.keys), false, "")),
                );
            }
            Err(e) => errors.push(e),
        }
    }
    let mut models = BTreeMap::new();
    let mut points = Points::default();
    // A picture that many models share is put in the cache once.
    let shared: BTreeMap<&String, Option<Texture>> = files
        .iter()
        .filter_map(|(path, bytes)| {
            let name = path.strip_prefix(&format!("{PICTURES}/"))?;
            let file = cache_bytes(bytes, &extension(name), cache, true);
            Some((path, file.map(|file| texture(name, file))))
        })
        .collect();
    for (at, feature) in features.iter().enumerate() {
        let Some(object) = &feature.object else {
            continue;
        };
        if models.contains_key(object) {
            continue;
        }
        if at >= own {
            // From the bytes that were counted. A stranger's project can have another file
            // of that name in the set's folder.
            let Some(bytes) = files.get(&format!("{MODELS}/{object}")) else {
                continue;
            };
            let find = |name: &str| shared.get(&format!("{PICTURES}/{name}"))?.clone();
            match parse_model(bytes) {
                Ok(model) => {
                    models.insert(
                        object.clone(),
                        drawn((feature, object), &model, find, &mut points),
                    );
                }
                Err(e) => errors.push(format!("could not read {object}: {e}")),
            }
            continue;
        }
        let Some(path) = model_file(root, object) else {
            continue;
        };
        if extension(&path.to_string_lossy()) == "3do" {
            match read_3do(root, cache, &path, object, &mut points) {
                Ok(model) => {
                    models.insert(object.clone(), model);
                }
                Err(e) => errors.push(e),
            }
            continue;
        }
        let model = match read_model(&path) {
            Ok(model) => model,
            Err(e) => {
                errors.push(e);
                continue;
            }
        };
        let find = |name: &str| cached_texture(root, cache, name);
        models.insert(
            object.clone(),
            drawn((feature, object), &model, find, &mut points),
        );
    }
    let points = (!models.is_empty()).then(|| points.save(thumbs));
    let points = points.transpose().unwrap_or_else(|e| {
        errors.push(e);
        models.clear();
        None
    });
    Project {
        features,
        models,
        points,
        errors,
    }
}

/// What the picked model at `path` asks for, and where its textures are.
pub fn inspect(root: &Path, path: &Path) -> Result<ModelInfo, String> {
    let root = archive_root(root);
    let model = read_model(path)?;
    let beside = path.parent().unwrap_or(Path::new(""));
    let mut places = vec![beside.to_path_buf()];
    if let Some(up) = beside.parent() {
        places.push(folder_in(up, "unittextures"));
    }
    places.push(folder_in(root, "unittextures"));
    let find = |name: &str| {
        if !stays_inside(name) {
            return None;
        }
        places
            .iter()
            .find_map(|dir| find_in(dir, name))
            .map(|p| p.to_string_lossy().into_owned())
    };
    Ok(ModelInfo {
        height: model.height,
        found1: find(&model.texture1),
        found2: find(&model.texture2),
        normal: normal_names(&model.texture1).iter().find_map(|n| find(n)),
        pbr: exported_atlas(&model.texture1)
            .is_some_and(|stem| model.texture2 == format!("{stem}-tex2.png")),
        texture1: model.texture1,
        texture2: model.texture2,
    })
}

/// Whether the image at `path` has an alpha channel, or none when it cannot be
/// told, as for a `.dds`.
pub fn has_alpha(path: &Path) -> Option<bool> {
    open_image(path).ok().map(|i| i.color().has_alpha())
}

/// A Lua string literal holding `text`.
fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\0' => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(crate) fn lua_file(r: &Request, object: &str, keys: &Keys) -> String {
    let choice = format!("VFS.Include({})", quoted(CHOICE));
    let by_game = keys.custom.get(BY_GAME).map(String::as_str);
    let by_game = by_game.filter(|kind| [SOLID, CARD].contains(kind));
    let object = match by_game {
        Some(kind) => format!("{choice}.{kind} .. {}", quoted(object)),
        None => quoted(object),
    };
    let mut more: String = [
        (keys.upright, "\tupright = true,\n"),
        (keys.floating, "\tfloating = true,\n"),
        (keys.not_autoreclaimed, "\tautoreclaimable = false,\n"),
        (keys.flammable, "\tflammable = true,\n"),
        (keys.indestructible, "\tindestructible = true,\n"),
    ]
    .into_iter()
    .filter_map(|(set, line)| set.then_some(line))
    .collect();
    if !keys.dead.is_empty() {
        more += &format!("\tfeatureDead = {},\n", quoted(&keys.dead));
    }
    if let Some((picture, across, along)) = &keys.decal {
        more += &format!(
            "\tuseBuildingGroundDecal = true,\n\
             \tbuildingGroundDecalType = {},\n\
             \tbuildingGroundDecalSizeX = {across},\n\
             \tbuildingGroundDecalSizeY = {along},\n",
            quoted(picture)
        );
    }
    if !keys.custom.is_empty() {
        let mut custom: String = keys
            .custom
            .iter()
            .map(|(key, value)| format!("\t\t[{}] = {},\n", quoted(key), quoted(value)))
            .collect();
        if by_game.is_some() {
            // Only for a game whose shader is to light it by its second texture.
            custom += &format!("\t\tcuspbr = {choice}.cuspbr,\n");
        }
        more += &format!("\tcustomParams = {{\n{custom}\t}},\n");
    }
    format!(
        "{MARKER}\n\
         local featureDef = {{\n\
         \tname = {name},\n\
         \tdescription = {description},\n\
         \tobject = {object},\n\
         \tfootprintX = {x},\n\
         \tfootprintZ = {z},\n\
         \theight = {height},\n\
         \tblocking = {blocking},\n\
         \treclaimable = {reclaimable},\n\
         \tmetal = {metal},\n\
         \tenergy = {energy},\n\
         \tdamage = {damage},\n\
         {more}\
         }}\n\
         return lowerkeys({{ [featureDef.name] = featureDef }})\n",
        name = quoted(&r.name),
        description = quoted(&r.description),
        x = r.footprint_x,
        z = r.footprint_z,
        height = r.height,
        blocking = r.blocking,
        reclaimable = r.reclaimable,
        metal = r.metal,
        energy = r.energy,
        damage = r.damage,
    )
}

fn check(r: &Request) -> Result<(), String> {
    if r.name.is_empty()
        || !r
            .name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
    {
        return Err("A name is letters, numbers and underscores.".into());
    }
    if r.name.len() > MAX_NAME_BYTES {
        return Err(format!(
            "A name is at most {MAX_NAME_BYTES} characters, and this one has {}.",
            r.name.len()
        ));
    }
    if r.footprint_x == 0 || r.footprint_z == 0 {
        return Err("The footprint is at least 1 by 1.".into());
    }
    let amounts = [r.height, r.metal, r.energy, r.damage];
    if amounts.iter().any(|n| !n.is_finite() || *n < 0.0) {
        return Err("Height, metal, energy and health are numbers of 0 or more.".into());
    }
    Ok(())
}

/// A file to put in the map.
struct Write {
    target: PathBuf,
    bytes: Vec<u8>,
}

/// Plan writing `bytes` as `name` in `dir`. A different file already there is
/// only replaced when `replaceable` says the edited feature alone uses it.
fn plan(
    dir: &Path,
    name: &str,
    bytes: Vec<u8>,
    replaceable: bool,
) -> Result<Option<Write>, String> {
    let existing = find_in(dir, name);
    if let Some(path) = &existing {
        if std::fs::read(path).is_ok_and(|old| old == bytes) {
            return Ok(None);
        }
        if !replaceable {
            return Err(format!(
                "The map already holds a different {name}. Rename your file, so that nothing else using it changes."
            ));
        }
    }
    Ok(Some(Write {
        target: existing.unwrap_or_else(|| dir.join(name)),
        bytes,
    }))
}

/// The bytes to save for a texture: the file's own, or a copy of it with its
/// alpha set to 0.
fn texture_bytes(source: &Path, name: &str, clear_alpha: bool) -> Result<Vec<u8>, String> {
    let could_not = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", source.display());
    if !clear_alpha {
        return std::fs::read(source).map_err(|e| could_not(&e));
    }
    let ext = extension(name);
    let format = image::ImageFormat::from_extension(&ext)
        .filter(|_| ALPHA_FORMATS.contains(&ext.as_str()))
        .ok_or_else(|| {
            format!("A copy with alpha 0 can be saved as png, tga or tif, and the model asks for {name}.")
        })?;
    let mut picture = open_image(source).map_err(|e| could_not(&e))?.to_rgba8();
    for pixel in picture.pixels_mut() {
        pixel[3] = 0;
    }
    let mut out = std::io::Cursor::new(Vec::new());
    picture
        .write_to(&mut out, format)
        .map_err(|e| format!("could not encode {name}: {e}"))?;
    Ok(out.into_inner())
}

/// The names of the pictures and the models that `others` use, lowercased.
pub(crate) fn used_by_others(root: &Path, others: &[&Definition]) -> HashSet<String> {
    let mut used = HashSet::new();
    for keys in others.iter().map(|d| &d.keys) {
        used.extend(keys.decal.iter().map(|(name, ..)| name.to_lowercase()));
        let named = keys.custom.values().filter_map(|value| in_textures(value));
        used.extend(named.map(|name| name.to_lowercase()));
    }
    for ground in others.iter().filter_map(|d| ta_keys::read(d).ok()?.ground) {
        used.insert(ground.picture.to_lowercase());
    }
    let objects = others.iter().flat_map(|d| {
        let folders = ta_keys::folders(ta_keys::by_game(d)).iter();
        let object = d.object.iter();
        object.flat_map(move |object| folders.clone().map(move |one| format!("{one}{object}")))
    });
    for object in objects {
        let Some(path) = model_file(root, &object) else {
            continue;
        };
        if let Some(name) = path.file_name() {
            used.insert(name.to_string_lossy().to_lowercase());
        }
        if let Ok(model) = read_model(&path) {
            used.insert(model.texture1.to_lowercase());
            used.insert(model.texture2.to_lowercase());
        }
    }
    used
}

/// Write the model, its textures and the definition into the map at `root`.
/// `game_names` are the names the chosen game defines. Answers the feature's
/// name as the engine has it. Nothing is written when anything is refused.
pub fn save(root: &Path, r: &Request, game_names: &[String]) -> Result<String, String> {
    check(r)?;
    let root = archive_root(root);
    coilbox_portable::refuse_read_only(root)?;
    let name = r.name.to_lowercase();
    let replaces = r.replaces.as_ref().map(|n| n.to_lowercase());
    let (all, _) = definitions(root);
    let edited = match &replaces {
        Some(old) => Some(
            all.iter()
                .find(|d| &d.name == old && d.owned)
                .ok_or_else(|| format!("Coilbox did not write {old}, so it is not edited."))?,
        ),
        None => None,
    };
    let others: Vec<&Definition> = all
        .iter()
        .filter(|d| Some(&d.name) != replaces.as_ref())
        .collect();
    if let Some(other) = others.iter().find(|d| d.name == name) {
        return Err(format!("{} already defines {name}.", other.file));
    }
    // The game's list holds the map's own names once it has them.
    if replaces.as_ref() != Some(&name) && game_names.iter().any(|n| n.to_lowercase() == name) {
        return Err(format!("The game already defines a feature named {name}."));
    }
    let lua_name = format!("{name}.lua");
    let features = folder_in(root, "features");
    // `Definition::file` always spells the folder `features`, whatever is on disk.
    let old_file =
        edited.map(|d| features.join(d.file.strip_prefix("features/").unwrap_or(&d.file)));
    if let Some(d) = edited {
        // The whole file is written anew, so another feature in it would go.
        if let Some(other) = others.iter().find(|o| o.file == d.file) {
            return Err(format!(
                "{} also defines {}, so {} is not edited. Move one of them to a file of its own.",
                d.file, other.name, d.name
            ));
        }
    }
    let lua_target = match (&old_file, edited) {
        (Some(old), Some(d)) if d.name == name => old.clone(),
        _ => {
            let taken = |path: &PathBuf| {
                path.file_name()
                    .is_some_and(|n| n.to_string_lossy().to_lowercase() == lua_name)
            };
            let there = std::fs::read_dir(&features).into_iter().flatten().flatten();
            if let Some(path) = there
                .map(|e| e.path())
                .find(|path| taken(path) && Some(path) != old_file.as_ref())
            {
                return Err(format!("{} already exists.", path.display()));
            }
            old_file
                .clone()
                .filter(|old| old.parent() == Some(&features) && taken(old))
                .unwrap_or_else(|| features.join(&lua_name))
        }
    };

    let used = used_by_others(root, &others);
    let replaceable = |file: &str| edited.is_some() && !used.contains(&file.to_lowercase());
    let mut writes = Vec::new();

    let (object, model) = if r.model.is_empty() {
        let object = edited
            .and_then(|d| d.object.clone())
            .ok_or_else(|| "Pick a model.".to_string())?;
        let path = model_file(root, &object)
            .ok_or_else(|| format!("objects3d/{object} is not in the map. Pick the model."))?;
        (object, read_model(&path)?)
    } else {
        let source = Path::new(&r.model);
        let file = source
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|n| extension(n) == "s3o")
            .ok_or_else(|| "The model is an .s3o file.".to_string())?;
        let model = read_model(source)?;
        let bytes = std::fs::read(source).map_err(|e| format!("could not read {file}: {e}"))?;
        writes.extend(plan(
            &folder_in(root, "objects3d"),
            &file,
            bytes,
            replaceable(&file),
        )?);
        (file, model)
    };

    let textures = folder_in(root, "unittextures");
    for (wanted, picked, clear) in [
        (&model.texture1, &r.texture1, r.clear_alpha),
        (&model.texture2, &r.texture2, false),
    ] {
        if wanted.is_empty() {
            continue;
        }
        if !stays_inside(wanted) {
            return Err(format!(
                "The model names a texture outside the map: {wanted}."
            ));
        }
        let present = find_in(&textures, wanted);
        let source = match (picked.is_empty(), &present) {
            (false, _) => PathBuf::from(picked),
            (true, Some(_)) if !clear => continue,
            (true, Some(path)) => {
                project_files::refuse_way_out(root, path)?;
                path.clone()
            }
            (true, None) => return Err(format!("Pick the file for {wanted}.")),
        };
        let from = extension(&source.to_string_lossy());
        if !clear && from != extension(wanted) {
            return Err(format!(
                "The model asks for {wanted}, so pick a .{} file.",
                extension(wanted)
            ));
        }
        let bytes = texture_bytes(&source, wanted, clear)?;
        writes.extend(plan(&textures, wanted, bytes, replaceable(wanted))?);
    }

    let mut keys = edited.map(|d| d.keys.clone()).unwrap_or_default();
    if !r.model.is_empty() {
        // The author's own model is the same in every game.
        keys.custom.remove(BY_GAME);
    }
    if let Some(picked) = &r.normal {
        keys.custom.remove(NORMAL);
        if !picked.is_empty() {
            let source = Path::new(picked);
            let file = source.file_name().map(|n| n.to_string_lossy());
            let file = file
                .filter(|n| NORMAL_FORMATS.contains(&extension(n).as_str()))
                .ok_or_else(|| {
                    let formats = NORMAL_FORMATS.join(", ");
                    format!("A normal map is one of these: {formats}.")
                })?;
            let lower = file.to_lowercase();
            if [&model.texture1, &model.texture2]
                .map(|name| name.to_lowercase())
                .contains(&lower)
            {
                return Err(format!(
                    "{file} is a texture of the model, so it is not its normal map."
                ));
            }
            let bytes = texture_bytes(source, &file, false)?;
            writes.extend(plan(&textures, &file, bytes, replaceable(&file))?);
            let path = format!("unittextures/{file}");
            keys.custom.insert(NORMAL.to_string(), path);
        }
    }
    // For a model that a game chooses, `lua_file` writes what the game says.
    match r.pbr.filter(|_| !keys.custom.contains_key(BY_GAME)) {
        Some(true) => {
            keys.custom.insert(PBR.to_string(), "1".to_string());
        }
        Some(false) => {
            keys.custom.remove(PBR);
        }
        None => {}
    }
    writes.push(Write {
        target: lua_target.clone(),
        bytes: lua_file(r, &object, &keys).into_bytes(),
    });
    for write in &writes {
        project_files::write(root, &write.target, &write.bytes)?;
    }
    // A rename leaves the old file behind, defining the old name.
    if let Some(old) = old_file.filter(|old| *old != lua_target) {
        project_files::remove(root, &old)?;
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_stays_inside_its_folder() {
        for name in ["rock.s3o", "rocks/small rock.s3o", "a/./rock.s3o"] {
            assert!(stays_inside(name), "{name}");
        }
        for name in [
            "",
            "../rock.s3o",
            "a/../rock.s3o",
            "a/.. /rock.s3o",
            "/rock.s3o",
            "D:rock.s3o",
            "a/D:/rock.s3o",
        ] {
            assert!(!stays_inside(name), "{name}");
        }
    }

    fn dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-custom-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("source")).unwrap();
        std::fs::create_dir_all(dir.join("map")).unwrap();
        dir
    }

    /// A one triangle model naming `rock.tga` and `rock2.tga`, and both
    /// textures beside it, the first with no alpha channel.
    fn source(dir: &Path) -> Request {
        let vertex = |x: f32, z: f32| coilbox_s3o::Vertex {
            pos: [x, 0.0, z],
            normal: [0.0, 1.0, 0.0],
            uv: [0.0, 0.0],
        };
        let model = coilbox_s3o::Model {
            radius: 8.0,
            height: 36.0,
            mid: [0.0, 4.0, 0.0],
            texture1: "rock.tga".into(),
            texture2: "rock2.tga".into(),
            root: coilbox_s3o::Piece {
                name: "base".into(),
                offset: [0.0; 3],
                primitive_type: coilbox_s3o::PrimitiveType::Triangles,
                vertices: vec![vertex(0.0, 0.0), vertex(8.0, 0.0), vertex(0.0, 8.0)],
                indices: vec![0, 1, 2],
                children: Vec::new(),
            },
        };
        let from = dir.join("source");
        std::fs::write(from.join("rock.s3o"), coilbox_s3o::write(&model).unwrap()).unwrap();
        image::RgbImage::from_pixel(4, 4, image::Rgb([200, 100, 50]))
            .save(from.join("rock.tga"))
            .unwrap();
        image::RgbaImage::from_pixel(4, 4, image::Rgba([0, 0, 0, 255]))
            .save(from.join("rock2.tga"))
            .unwrap();
        let at = |name: &str| from.join(name).to_string_lossy().into_owned();
        Request {
            name: "My_Rock".into(),
            description: "A \"rock\"".into(),
            footprint_x: 2,
            footprint_z: 3,
            height: 36.0,
            blocking: true,
            reclaimable: true,
            metal: 10.0,
            energy: 0.0,
            damage: 100.0,
            model: at("rock.s3o"),
            texture1: at("rock.tga"),
            texture2: at("rock2.tga"),
            clear_alpha: false,
            normal: None,
            pbr: None,
            replaces: None,
        }
    }

    /// The same model as the unit builder exports it in a style of the indoor library.
    fn exported(dir: &Path, atlas: &str) -> Request {
        let mut request = source(dir);
        let from = dir.join("source");
        let mut model = read_model(Path::new(&request.model)).unwrap();
        model.texture1 = format!("coilbox_{atlas}.png");
        model.texture2 = format!("coilbox_{atlas}-tex2.png");
        put(
            from.join("objects3d/bay.s3o"),
            &coilbox_s3o::write(&model).unwrap(),
        );
        let at = |name: &str| from.join("unittextures").join(name);
        put(at(&model.texture1), b"colours");
        put(at(&model.texture2), b"glow");
        put(at("coilbox_indoor-normal.png"), b"bumps");
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        request.name = "bay".into();
        request.model = text(from.join("objects3d/bay.s3o"));
        request.texture1 = text(at(&model.texture1));
        request.texture2 = text(at(&model.texture2));
        request
    }

    #[test]
    fn the_normal_map_of_an_export_is_found_in_every_style() {
        for atlas in [
            "indoor-military",
            "indoor-dim",
            "indoor-flagship",
            "indoor-research",
        ] {
            let dir = dir(&format!("normal-{atlas}"));
            let request = exported(&dir, atlas);
            let info = inspect(&dir.join("map"), Path::new(&request.model)).unwrap();
            let normal = info.normal.unwrap();
            assert!(normal.ends_with("coilbox_indoor-normal.png"), "{normal}");
            assert!(info.pbr, "{atlas}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// Another game's second texture has a sheen in green and nothing in blue. So can the sheet
    /// of a unit that has pieces of a game in it.
    #[test]
    fn no_other_model_is_taken_for_one_with_metal_and_roughness() {
        let dir = dir("normal-others");
        let request = source(&dir);
        let map = dir.join("map");
        let info = inspect(&map, Path::new(&request.model)).unwrap();
        assert_eq!((info.normal, info.pbr), (None, false));
        let mut model = read_model(Path::new(&request.model)).unwrap();
        model.texture1 = "coilbox_tank_sheet.png".into();
        model.texture2 = "coilbox_tank_sheet2.png".into();
        put(
            PathBuf::from(&request.model),
            &coilbox_s3o::write(&model).unwrap(),
        );
        let info = inspect(&map, Path::new(&request.model)).unwrap();
        assert_eq!((info.normal, info.pbr), (None, false));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_feature_is_lit_by_its_second_texture_and_normal_map_until_an_edit_says_not() {
        let dir = dir("normal-edit");
        let map = dir.join("map");
        let mut request = exported(&dir, "indoor-dim");
        let info = inspect(&map, Path::new(&request.model)).unwrap();
        request.normal = info.normal;
        request.pbr = Some(info.pbr);
        save(&map, &request, &[]).unwrap();
        let copy = map.join("unittextures/coilbox_indoor-normal.png");
        assert_eq!(std::fs::read(&copy).unwrap(), b"bumps");
        let light = |normal: Option<&str>, pbr| Light {
            normal: normal.map(str::to_string),
            pbr,
            by_game: false,
        };
        let held = || definitions(&map).0.remove(0).light;
        let lit = light(Some("unittextures/coilbox_indoor-normal.png"), true);
        assert_eq!(held(), lit);
        let project = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        assert!(project.models["bay.s3o"].normal_texture.is_some());

        // An edit that says nothing of them keeps both.
        request.replaces = Some("bay".into());
        request.model.clear();
        (request.texture1, request.texture2) = Default::default();
        (request.normal, request.pbr) = (None, None);
        request.metal = 25.0;
        save(&map, &request, &[]).unwrap();
        assert_eq!(held(), lit);
        // One without the other.
        request.normal = Some(String::new());
        save(&map, &request, &[]).unwrap();
        assert_eq!(held(), light(None, true));
        request.pbr = Some(false);
        save(&map, &request, &[]).unwrap();
        assert_eq!(held(), light(None, false));
        let lua = std::fs::read_to_string(map.join("features/bay.lua")).unwrap();
        assert!(!lua.contains("customParams"), "{lua}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_normal_map_that_will_not_do_is_refused_before_anything_is_written() {
        let dir = dir("normal-bad");
        let map = dir.join("map");
        let mut request = exported(&dir, "indoor-dim");
        let gone = dir.join("gone.png").to_string_lossy().into_owned();
        for bad in [request.texture1.clone(), request.model.clone(), gone] {
            request.normal = Some(bad.clone());
            assert!(save(&map, &request, &[]).is_err(), "{bad}");
            assert!(!map.join("objects3d").exists(), "{bad}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_files_are_written_where_they_belong_and_read_back_as_entered() {
        let dir = dir("written");
        let map = dir.join("map");
        let request = source(&dir);
        assert_eq!(save(&map, &request, &[]).unwrap(), "my_rock");
        for file in [
            "objects3d/rock.s3o",
            "unittextures/rock.tga",
            "unittextures/rock2.tga",
            "features/my_rock.lua",
        ] {
            assert!(map.join(file).is_file(), "{file}");
        }
        let project = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        assert!(project.errors.is_empty(), "{:?}", project.errors);
        assert_eq!(
            project.features,
            vec![Definition {
                name: "my_rock".into(),
                description: "A \"rock\"".into(),
                object: Some("rock.s3o".into()),
                footprint_x: 2.0,
                footprint_z: 3.0,
                height: 36.0,
                blocking: true,
                reclaimable: true,
                geo_thermal: false,
                metal: 10.0,
                energy: 0.0,
                damage: 100.0,
                owned: true,
                file: "features/my_rock.lua".into(),
                light: Light::default(),
                keys: Keys::default(),
            }]
        );
        let model = &project.models["rock.s3o"];
        let file = &model.textures[0].file;
        assert!(dir.join("cache").join(file).is_file(), "{file}");
        assert!(model.texture2.is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The page reads the file by these places, so they are spelled out here.
    #[test]
    fn the_points_of_the_models_are_in_one_file_of_the_cache() {
        let dir = dir("points");
        let (map, thumbs) = (dir.join("map"), dir.join("thumbs"));
        let request = source(&dir);
        save(&map, &request, &[]).unwrap();
        let mut model = read_model(Path::new(&request.model)).unwrap();
        let at = |n: f32| coilbox_s3o::Vertex {
            pos: [n, n + 0.1, n + 0.2],
            normal: [n + 0.3, n + 0.4, n + 0.5],
            uv: [n + 0.5, f32::NAN],
        };
        model.root.vertices = (0..4u8).map(|n| at(n.into())).collect();
        model.root.indices = vec![0, 1, 2, 2, 1, 3];
        put(
            map.join("objects3d/slab.s3o"),
            &coilbox_s3o::write(&model).unwrap(),
        );
        put(
            map.join("features/slab.tdf"),
            b"[slab]\n{\n object=slab.s3o;\n}\n",
        );

        let project = read(&map, &dir.join("cache"), &thumbs, None);
        assert!(project.errors.is_empty(), "{:?}", project.errors);
        let name = project.points.unwrap();
        let bytes = std::fs::read(thumbs.join(&name)).unwrap();
        let group = &project.models["slab.s3o"].root.groups[0];
        // After the rock, which has three vertices and one triangle.
        assert_eq!((group.at, group.vertices, group.indices), (108, 4, 6));
        assert_eq!(bytes.len(), 108 + 4 * 32 + 6 * 4);
        let words = bytes[108..].as_chunks::<4>().0;
        let numbers = words[..32].iter().map(|b| f32::from_le_bytes(*b));
        let numbers: Vec<f32> = numbers.collect();
        let vertices = &model.root.vertices;
        let places: Vec<f32> = vertices.iter().flat_map(|v| v.pos).collect();
        let normals: Vec<f32> = vertices.iter().flat_map(|v| v.normal).collect();
        assert_eq!(numbers[..12], places);
        assert_eq!(numbers[12..24], normals);
        assert_eq!(numbers[24..], [0.5, 0.0, 1.5, 0.0, 2.5, 0.0, 3.5, 0.0]);
        let indices = words[32..].iter().map(|b| u32::from_le_bytes(*b));
        assert_eq!(indices.collect::<Vec<_>>(), model.root.indices);

        // The same models are the same file, and one that was cut short is written again.
        std::fs::write(thumbs.join(&name), &bytes[..50]).unwrap();
        let again = read(&map, &dir.join("cache"), &thumbs, None);
        assert_eq!(again.points.as_ref(), Some(&name));
        assert_eq!(std::fs::read(thumbs.join(&name)).unwrap(), bytes);
        assert_eq!(std::fs::read_dir(&thumbs).unwrap().count(), 1);

        // Without a cache the features are still there.
        let blocked = dir.join("file");
        put(blocked.clone(), b"");
        let bare = read(&map, &dir.join("cache"), &blocked, None);
        assert_eq!((bare.features.len(), bare.models.len()), (2, 0));
        assert_eq!((bare.points, bare.errors.len()), (None, 1));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_long_name_a_taken_name_and_a_games_name_are_refused() {
        let dir = dir("names");
        let map = dir.join("map");
        let mut request = source(&dir);
        request.name = "a".repeat(32);
        assert!(save(&map, &request, &[]).unwrap_err().contains("31"));
        assert!(!map.join("objects3d").exists(), "nothing is written");
        request.name = "tree".into();
        assert!(save(&map, &request, &["Tree".into()]).is_err());
        request.name = "my_rock".into();
        save(&map, &request, &[]).unwrap();
        request.name = "MY_ROCK".into();
        let err = save(&map, &request, &[]).unwrap_err();
        assert!(err.contains("features/my_rock.lua"), "{err}");
        request.name = "no spaces".into();
        assert!(save(&map, &request, &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_copy_with_alpha_0_keeps_the_colour() {
        let dir = dir("alpha");
        let map = dir.join("map");
        let mut request = source(&dir);
        assert_eq!(has_alpha(Path::new(&request.texture1)), Some(false));
        request.clear_alpha = true;
        save(&map, &request, &[]).unwrap();
        let saved = open_image(map.join("unittextures/rock.tga"))
            .unwrap()
            .to_rgba8();
        assert_eq!(saved.get_pixel(0, 0).0, [200, 100, 50, 0]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_edit_renames_its_own_file_and_keeps_the_model_and_textures() {
        let dir = dir("edit");
        let map = dir.join("map");
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        request.replaces = Some("my_rock".into());
        request.name = "old_stone".into();
        request.model.clear();
        request.texture1.clear();
        request.texture2.clear();
        request.metal = 25.0;
        // Keys the form does not show, which it has to leave alone.
        let file = map.join("features/my_rock.lua");
        let lua = std::fs::read_to_string(&file).unwrap();
        let lua = lua.replace(
            "\theight",
            "\tupright = true,\n\tautoreclaimable = false,\n\theight",
        );
        std::fs::write(&file, lua).unwrap();
        save(&map, &request, &["my_rock".into()]).unwrap();
        assert!(!map.join("features/my_rock.lua").exists());
        let (all, errors) = definitions(&map);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].name.as_str(), all[0].metal), ("old_stone", 25.0));
        assert_eq!(all[0].object.as_deref(), Some("rock.s3o"));
        assert_eq!(
            all[0].keys,
            Keys {
                upright: true,
                floating: false,
                not_autoreclaimed: true,
                ..Keys::default()
            }
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_feature_is_renamed_in_a_folder_spelled_with_a_capital() {
        let dir = dir("capital");
        let map = dir.join("map");
        std::fs::create_dir_all(map.join("Features")).unwrap();
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        // A file keeps its own spelling too.
        std::fs::rename(
            map.join("Features/my_rock.lua"),
            map.join("Features/My_Rock.lua"),
        )
        .unwrap();
        request.replaces = Some("my_rock".into());
        request.name = "old_stone".into();
        save(&map, &request, &[]).unwrap();
        let files: Vec<_> = std::fs::read_dir(map.join("Features"))
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(files, ["old_stone.lua"]);
        let (all, errors) = definitions(&map);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].name, "old_stone");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The names of the features in the map, and the files under `features/`.
    fn held(map: &Path) -> (Vec<String>, Vec<String>) {
        let (all, errors) = definitions(map);
        assert!(errors.is_empty(), "{errors:?}");
        let folder = map.join("features");
        let files = files_under(&folder, "lua");
        let files = files.iter().map(|p| p.strip_prefix(&folder).unwrap());
        (
            all.into_iter().map(|d| d.name).collect(),
            files.map(|p| p.to_string_lossy().into_owned()).collect(),
        )
    }

    #[test]
    fn no_rename_loses_a_feature() {
        // The file the feature is in, its new name, and the file it ends in.
        for (tag, file, to, ends) in [
            ("own-file", "stone.lua", "stone", "stone.lua"),
            ("own-file-capitals", "Stone.lua", "STONE", "Stone.lua"),
            ("capitals", "my_rock.lua", "MY_ROCK", "my_rock.lua"),
            ("capitals-file", "My_Rock.lua", "my_rock", "My_Rock.lua"),
            ("same-name", "other.lua", "my_rock", "other.lua"),
            ("subfolder", "sub/stone.lua", "stone", "stone.lua"),
        ] {
            let dir = dir(&format!("rename-{tag}"));
            let map = dir.join("map");
            let mut request = source(&dir);
            save(&map, &request, &[]).unwrap();
            std::fs::create_dir_all(map.join("features/sub")).unwrap();
            std::fs::rename(
                map.join("features/my_rock.lua"),
                map.join("features").join(file),
            )
            .unwrap();
            request.replaces = Some("my_rock".into());
            request.name = to.into();
            request.metal = 25.0;
            save(&map, &request, &[]).unwrap();
            let wanted = (vec![to.to_lowercase()], vec![ends.to_string()]);
            assert_eq!(held(&map), wanted, "{tag}");
            assert_eq!(definitions(&map).0[0].metal, 25.0, "{tag}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_rename_onto_another_features_file_is_refused() {
        for taken in ["stone.lua", "Stone.lua"] {
            let dir = dir(&format!("rename-taken-{taken}"));
            let map = dir.join("map");
            let mut request = source(&dir);
            save(&map, &request, &[]).unwrap();
            let theirs = "return { pebble = { object = 'x.s3o' } }";
            std::fs::write(map.join("features").join(taken), theirs).unwrap();
            let before = held(&map);
            request.replaces = Some("my_rock".into());
            request.name = "stone".into();
            assert!(save(&map, &request, &[]).is_err(), "{taken}");
            assert_eq!(held(&map), before, "{taken}");
            request.name = "pebble".into();
            assert!(save(&map, &request, &[]).is_err(), "{taken}");
            assert_eq!(held(&map), before, "{taken}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    /// Only a disk that tells case apart can hold both files.
    #[test]
    fn a_rename_does_not_take_the_file_spelled_like_its_own() {
        let dir = dir("rename-twins");
        let map = dir.join("map");
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        let folder = map.join("features");
        std::fs::rename(folder.join("my_rock.lua"), folder.join("Stone.lua")).unwrap();
        if !folder.join("stone.lua").exists() {
            std::fs::write(
                folder.join("stone.lua"),
                "return { pebble = { object = 'x.s3o' } }",
            )
            .unwrap();
            let before = held(&map);
            request.replaces = Some("my_rock".into());
            request.name = "stone".into();
            assert!(save(&map, &request, &[]).is_err());
            assert_eq!(held(&map), before);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_with_a_second_feature_in_it_is_not_written_over() {
        let dir = dir("rename-two");
        let map = dir.join("map");
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        let file = map.join("features/my_rock.lua");
        let two = format!(
            "{MARKER}\nreturn {{ my_rock = {{ object = 'rock.s3o' }}, pebble = {{ object = 'rock.s3o' }} }}\n"
        );
        std::fs::write(&file, &two).unwrap();
        request.replaces = Some("my_rock".into());
        for name in ["stone", "my_rock"] {
            request.name = name.into();
            let error = save(&map, &request, &[]).unwrap_err();
            assert!(error.contains("pebble"), "{error}");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), two);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_definition_coilbox_did_not_write_is_listed_and_not_edited() {
        let dir = dir("theirs");
        let map = dir.join("map");
        std::fs::create_dir_all(map.join("features")).unwrap();
        std::fs::write(
            map.join("features/hand.lua"),
            "return lowerkeys({ Hand_Rock = { Object = 'x.s3o', footprintX = 4 } })",
        )
        .unwrap();
        let (all, errors) = definitions(&map);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(all[0].name, "hand_rock");
        assert_eq!(all[0].footprint_x, 4.0);
        assert!(!all[0].owned);
        let mut request = source(&dir);
        request.replaces = Some("hand_rock".into());
        assert!(save(&map, &request, &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The shape of Tumult once decompiled: several types in one TDF file, in a
    /// folder under `features/`, beside the `maps/` folder the project is.
    #[test]
    fn a_decompiled_maps_tdf_types_are_read_with_their_models() {
        let dir = dir("tdf");
        let map = dir.join("map");
        save(&map, &source(&dir), &[]).unwrap();
        std::fs::remove_file(map.join("features/my_rock.lua")).unwrap();
        std::fs::create_dir_all(map.join("features/all worlds")).unwrap();
        std::fs::create_dir_all(map.join("maps")).unwrap();
        std::fs::write(
            map.join("features/all worlds/palms.tdf"),
            "[HPalm1]\n{\n object=rock.s3o;\n footprintx=2;\n blocking=0;\n energy=200;\n}\n\
             [hpalm2]\n{\n object=rock;\n indestructible=1;\n geoThermal=1;\n}\n",
        )
        .unwrap();

        let project = read(
            &map.join("maps"),
            &dir.join("cache"),
            &dir.join("thumbs"),
            None,
        );

        assert!(project.errors.is_empty(), "{:?}", project.errors);
        let [one, two] = &project.features[..] else {
            panic!("{:?}", project.features);
        };
        assert_eq!(one.name, "hpalm1");
        assert_eq!(
            (one.footprint_x, one.blocking, one.energy, one.reclaimable),
            (2.0, false, 200.0, true)
        );
        assert!(!one.owned);
        assert_eq!(one.file, "features/all worlds/palms.tdf");
        assert!(!two.reclaimable);
        assert!(two.geo_thermal && !one.geo_thermal);
        assert_eq!(
            project.models.keys().collect::<Vec<_>>(),
            ["rock", "rock.s3o"]
        );
    }

    #[test]
    fn a_lua_definition_replaces_a_tdf_one_and_its_keys_may_be_in_any_case() {
        let dir = dir("both");
        let map = dir.join("map");
        std::fs::create_dir_all(map.join("features/sub")).unwrap();
        std::fs::write(map.join("features/a.tdf"), "[rock]\n{\n metal=1;\n}\n").unwrap();
        std::fs::write(
            map.join("features/sub/b.lua"),
            "return { Rock = { metal = 2, footprintX = 3 } }",
        )
        .unwrap();
        let (all, errors) = definitions(&map);
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].metal, all[0].footprint_x), (2.0, 3.0));
        assert_eq!(all[0].file, "features/sub/b.lua");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A `.3do` of one triangle whose face names `bark`, laid out by hand: the
    /// root piece, its corners, the face's indices, the face, then the names.
    fn a_3do() -> Vec<u8> {
        let (vertices, indices) = (52, 52 + 36);
        let primitive = indices + 6;
        let texture = primitive + 32;
        let name = texture + 5;
        let ints =
            |values: &[i32]| -> Vec<u8> { values.iter().flat_map(|v| v.to_le_bytes()).collect() };
        [
            ints(&[1, 3, 1, -1, 0, 0, 0, name, 0, vertices, primitive, 0, 0]),
            ints(&[0, 0, 0, 65536, 0, 0, 65536, 0, 65536]),
            [0u16, 1, 2].iter().flat_map(|i| i.to_le_bytes()).collect(),
            ints(&[0, 3, 0, indices, texture, 0, 0, 0]),
            b"bark\0base\0".to_vec(),
        ]
        .concat()
    }

    fn put(path: PathBuf, bytes: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn a_3do_feature_is_drawn_with_the_tiles_the_map_holds() {
        let dir = dir("3do");
        let map = dir.join("map");
        put(map.join("Objects3D/Stump.3DO"), &a_3do());
        put(
            map.join("features/stump.tdf"),
            b"[stump]\n{\n object=stump.3do;\n}\n",
        );

        let bare = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        assert!(bare.errors.is_empty(), "{:?}", bare.errors);
        let model = &bare.models["stump.3do"];
        assert_eq!(model.format, "3do");
        assert_eq!(model.root.groups[0].indices, 3);
        assert_eq!(model.textures[0].file, "", "drawn untextured");

        let tile = map.join("unittextures/tatex/bark00.png");
        std::fs::create_dir_all(tile.parent().unwrap()).unwrap();
        image::RgbaImage::from_pixel(4, 4, image::Rgba([1, 2, 3, 0]))
            .save(tile)
            .unwrap();
        let textured = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        let file = &textured.models["stump.3do"].textures[0].file;
        assert!(dir.join("cache").join(file).is_file(), "{file}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_with_no_extension_is_a_3do_before_an_s3o() {
        let dir = dir("noext");
        let map = dir.join("map");
        save(&map, &source(&dir), &[]).unwrap();
        put(
            map.join("features/plain.tdf"),
            b"[plain]\n{\n object=rock;\n}\n",
        );
        assert_eq!(
            read(&map, &dir.join("cache"), &dir.join("thumbs"), None).models["rock"].format,
            "s3o"
        );
        put(map.join("objects3d/rock.3do"), &a_3do());
        let project = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        assert_eq!(project.models["rock"].format, "3do");
        assert_eq!(project.models["rock.s3o"].format, "s3o");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_feature_with_no_model_stays_a_post() {
        let dir = dir("sprite");
        let map = dir.join("map");
        put(
            map.join("features/grass.tdf"),
            b"[grass]\n{\n seqname=grass1;\n}\n",
        );
        let project = read(&map, &dir.join("cache"), &dir.join("thumbs"), None);
        assert_eq!(project.features[0].object, None);
        assert!(project.models.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn another_features_texture_is_not_written_over() {
        let dir = dir("shared");
        let map = dir.join("map");
        let request = source(&dir);
        save(&map, &request, &[]).unwrap();
        image::RgbImage::from_pixel(4, 4, image::Rgb([1, 2, 3]))
            .save(&request.texture1)
            .unwrap();
        let mut second = request.clone();
        second.name = "other".into();
        let err = save(&map, &second, &[]).unwrap_err();
        assert!(err.contains("rock.tga"), "{err}");
        assert!(!map.join("features/other.lua").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_a_feature_goes_is_replaced_and_its_picture_is_not_copied() {
        use crate::project_files::links::Outside;
        let dir = dir("links");
        let map = dir.join("map");
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        request.replaces = Some("my_rock".into());
        let names = ["objects3d/rock.s3o", "unittextures/rock.tga"];
        let outside = Outside::new();
        outside.link(&map, &names);
        save(&map, &request, &[]).unwrap();
        outside.is_replaced(&map, &names);

        // With no file picked, the texture that is there would be copied.
        outside.link(&map, &["unittextures/rock.tga"]);
        request.texture1.clear();
        request.clear_alpha = true;
        let e = save(&map, &request, &[]).unwrap_err();
        assert!(e.contains("is a link"), "{e}");
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_definition_is_replaced_or_unlinked() {
        use crate::project_files::links::Outside;
        let dir = dir("definition-links");
        let map = dir.join("map");
        let mut request = source(&dir);
        save(&map, &request, &[]).unwrap();
        let lua = std::fs::read_to_string(map.join("features/my_rock.lua")).unwrap();
        let outside = Outside::holding(&lua);
        request.replaces = Some("my_rock".into());
        outside.link(&map, &["features/my_rock.lua"]);
        save(&map, &request, &[]).unwrap();
        outside.is_replaced(&map, &["features/my_rock.lua"]);
        outside.link(&map, &["features/my_rock.lua"]);
        request.name = "stone".into();
        save(&map, &request, &[]).unwrap();
        assert!(!map.join("features/my_rock.lua").exists());
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
