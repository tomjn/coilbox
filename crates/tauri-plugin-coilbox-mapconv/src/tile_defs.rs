//! The features that a terrain tile brings with it, because only the map it was cut from
//! defines them (issue #6649). A set holds their definitions as data, and their models and
//! pictures as files. It holds no Lua, because it can come from a stranger.
//!
//! [`take`] gives each a name made from its content, so that two different ones never have
//! the same name, and the same one from two sets is one.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fmt::Display;
use std::io::{BufRead, BufReader, Cursor, Read, Seek};
use std::path::{Path, PathBuf};
use std::rc::Rc;

use image::{ImageFormat, ImageReader};
use serde_json::{Map, Value};

use crate::custom_features::{
    definition, extension, find_in, folder_in, in_textures, lowered, model_file,
};
use crate::features::MAX_NAME_BYTES;
use crate::placer::quoted;
use crate::project_files::refuse_way_out;
use crate::ta_marks::MAX_PIXELS;
use crate::tile_look::hash;
use crate::tile_set::is_plain;

/// A definition's keys, as the engine reads them.
pub type Keys = Map<String, Value>;

pub(crate) const MODELS: &str = "objects3d";
pub(crate) const PICTURES: &str = "unittextures";

/// The kinds of picture that a set can hold for a model.
pub(crate) const PICTURE_KINDS: [&str; 3] = ["png", "dds", "tga"];

/// The most bytes that the models of a set take together once they are read, and those of
/// all the sets of a project. Of 119 maps the one with the most takes 13.8 million for all
/// the `.s3o` models it has.
pub(crate) const MAX_MODEL_BYTES: usize = 64 * 1024 * 1024;

/// The vent, which the engine gives every map. The tools know it by this name.
const VENT: &str = "geovent";

/// How many digits of the hash of its content are in a name.
const DIGITS: usize = 8;

/// A definition, and the folder with its `objects3d/` and `unittextures/`.
pub(crate) struct Found {
    pub keys: Keys,
    pub root: PathBuf,
}

/// Definitions by name, in lower case.
pub(crate) type Defs = BTreeMap<String, Found>;

/// The definitions of a set, whose files are in `folder`.
pub(crate) fn of_set(defs: &BTreeMap<String, Keys>, folder: &Path) -> Defs {
    let found = |keys: &Keys| Found {
        keys: lowered(keys.clone()),
        root: folder.to_path_buf(),
    };
    let defs = defs.iter();
    defs.map(|(name, keys)| (name.to_lowercase(), found(keys)))
        .collect()
}

/// Whether only `defs` says what the feature `name`, in lower case, is. The vent is the same
/// on every map.
pub(crate) fn is_custom(defs: &Defs, name: &str) -> bool {
    name != VENT && defs.contains_key(name)
}

/// One of the definitions that [`take`] answers.
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Taken {
    pub keys: Keys,
    /// The paths of its files in [`Bundle::files`].
    pub files: Vec<String>,
}

/// Definitions with all that they need, under names made from their content.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Bundle {
    /// The name that each has here, by the one it had, in lower case.
    pub(crate) names: BTreeMap<String, String>,
    pub(crate) defs: BTreeMap<String, Taken>,
    /// The bytes of the models and pictures, by their paths in a set or a map.
    pub(crate) files: BTreeMap<String, Vec<u8>>,
}

/// The definitions of `wanted` and of what they turn into. One that cannot be given to
/// another map is left out, and has no name in the answer: its model is no `.s3o`, a file is
/// missing or cannot be read, or it is scenery from Total Annihilation, which needs more.
///
/// The answer for its own result is the same again.
pub(crate) fn take<'a>(found: &Defs, wanted: impl IntoIterator<Item = &'a str>) -> Bundle {
    let mut left = MAX_MODEL_BYTES;
    take_within(found, wanted, &mut left)
}

/// [`take`] for one of several sets, whose models may take the bytes that are `left`
/// together. One that is over that is left out.
pub(crate) fn take_within<'a>(
    found: &Defs,
    wanted: impl IntoIterator<Item = &'a str>,
    left: &mut usize,
) -> Bundle {
    let wanted: BTreeSet<String> = wanted.into_iter().map(str::to_lowercase).collect();
    let mut taker = Taker {
        found,
        left,
        ready: HashMap::new(),
        models: HashMap::new(),
        pictures: HashMap::new(),
    };
    let mut out = Bundle::default();
    let mut pixels = 0;
    for name in &wanted {
        let (chain, _) = taker.chain(name);
        if chain.is_empty() || !chain.iter().all(|one| taker.ready(one).is_some()) {
            continue;
        }
        let mut files = Files::new();
        for one in &chain {
            files.extend(
                taker
                    .ready(one)
                    .into_iter()
                    .flat_map(|one| one.files.clone()),
            );
        }
        files.retain(|path, _| !out.files.contains_key(path));
        // The whole of a set is refused at this many.
        let more = files.values().map(|file| file.pixels);
        let more = more.fold(0, u64::saturating_add);
        if more.saturating_add(pixels) > MAX_PIXELS as u64 {
            continue;
        }
        pixels += more;
        let files = files.into_iter();
        out.files
            .extend(files.map(|(path, file)| (path, file.bytes.to_vec())));
        for one in &chain {
            taker.put(one, &mut out);
        }
    }
    out
}

/// A model or a picture. `pixels` is 0 for a model.
#[derive(Clone)]
struct File {
    bytes: Rc<Vec<u8>>,
    pixels: u64,
}

/// A definition whose files have been read, and have their new names in its keys. What it
/// turns into has not.
struct Ready {
    keys: Keys,
    files: Files,
    /// The start of its new name.
    front: String,
    /// Whether `name` in its keys is the name it goes by.
    names_itself: bool,
    digest: String,
}

/// How a chain of features that turn into each other ends.
enum End {
    Nothing,
    /// With one of the game's.
    Game(String),
    /// With the one at this place in the chain again.
    Back(usize),
}

struct Taker<'a> {
    found: &'a Defs,
    /// How many bytes the models that are still to be read may take.
    left: &'a mut usize,
    ready: HashMap<String, Option<Rc<Ready>>>,
    /// The name of each model, with its bytes and those of its pictures. This and the next
    /// are by the file and not by its name in a definition, which can be in any case.
    models: HashMap<PathBuf, Option<(String, Files)>>,
    /// The name and the bytes of each picture.
    pictures: HashMap<PathBuf, Option<(String, File)>>,
}

/// Models and pictures, by their paths in a set.
type Files = BTreeMap<String, File>;

/// The feature that one with these `keys` turns into.
fn dead(keys: &Keys) -> Option<String> {
    let name = keys.get("featuredead")?.as_str()?.to_lowercase();
    (!name.is_empty()).then_some(name)
}

impl Taker<'_> {
    /// `name` and what it turns into, over and over, for as long as that is defined here.
    fn chain(&self, name: &str) -> (Vec<String>, End) {
        let mut chain: Vec<String> = Vec::new();
        let mut next = name.to_string();
        loop {
            if let Some(at) = chain.iter().position(|one| *one == next) {
                return (chain, End::Back(at));
            }
            if !is_custom(self.found, &next) {
                return (chain, End::Game(next));
            }
            let found = &self.found[&next];
            chain.push(next);
            match dead(&found.keys) {
                Some(dead) => next = dead,
                None => return (chain, End::Nothing),
            }
        }
    }

    fn ready(&mut self, name: &str) -> Option<Rc<Ready>> {
        if !self.ready.contains_key(name) {
            let ready = self.read(name).map(Rc::new);
            self.ready.insert(name.to_string(), ready);
        }
        self.ready[name].clone()
    }

    fn read(&mut self, name: &str) -> Option<Ready> {
        let found = self.found.get(name)?;
        let (mut keys, root) = (found.keys.clone(), &found.root);
        if !keys.values().all(is_data) || is_total_annihilation(&keys) {
            return None;
        }
        let mut files = Files::new();
        let seen = definition(name, &Value::Object(keys.clone()), false, "");
        if let Some(object) = seen.object {
            let model = self.model(root, &object, &mut files)?;
            keys.insert("object".into(), model.into());
        }
        if let Some((picture, ..)) = seen.keys.decal.filter(|(name, ..)| !name.is_empty()) {
            let picture = self.picture(root, &picture, &mut files)?;
            keys.insert("buildinggrounddecaltype".into(), picture.into());
        }
        if let Some(Value::Object(custom)) = keys.get_mut("customparams") {
            for value in custom.values_mut() {
                let Some(picture) = value.as_str().and_then(in_textures) else {
                    continue;
                };
                if !is_path(picture) {
                    return None;
                }
                // Another can be one of the game's.
                if find_in(&folder_in(root, PICTURES), picture).is_some() {
                    let picture = self.picture(root, picture, &mut files)?;
                    *value = format!("{PICTURES}/{picture}").into();
                }
            }
        }
        let own = |value: &Value| value.as_str().is_some_and(|own| own.to_lowercase() == name);
        let names_itself = keys.get("name").is_some_and(own);
        let front = front_of(name);
        let mut content = keys.clone();
        content.remove("featuredead");
        if names_itself {
            content.remove("name");
        }
        let digest = hash(format!("{front}\n{}", lua(&Value::Object(content), 0)).as_bytes());
        Some(Ready {
            keys,
            files,
            front,
            names_itself,
            digest,
        })
    }

    /// Reads the model `object`, puts it and its pictures in `files`, and answers its new
    /// name.
    fn model(&mut self, root: &Path, object: &str, files: &mut Files) -> Option<String> {
        let path = model_file(root, object)?;
        if !self.models.contains_key(&path) {
            let read = self.read_model(root, &path);
            self.models.insert(path.clone(), read);
        }
        let (name, own) = self.models[&path].clone()?;
        files.extend(own);
        Some(name)
    }

    fn read_model(&mut self, root: &Path, path: &Path) -> Option<(String, Files)> {
        let file = path.file_name()?.to_str()?.to_string();
        if extension(&file) != "s3o" || refuse_way_out(root, path).is_err() {
            return None;
        }
        let mut files = Files::new();
        let mut bytes = std::fs::read(path).ok()?;
        let mut model = coilbox_s3o::read_within(&bytes, self.left).ok()?;
        let mut renamed = false;
        for name in [&mut model.texture1, &mut model.texture2] {
            if !name.is_empty() {
                let new = self.picture(root, name, &mut files)?;
                renamed |= new != *name;
                *name = new;
            }
        }
        // This refuses a model whose indices lead out of it.
        let written = coilbox_s3o::write(&model).ok()?;
        *self.left = self.left.checked_sub(after(&bytes, &written))?;
        // One that has its name from its content stays as it is, so that a coilbox that
        // writes models in another order still knows it.
        if renamed || !is_named_for(&file, &bytes) {
            bytes = written;
        }
        let name = format!("{}.s3o", named(&file[..file.len() - 4], &hash(&bytes)));
        let file = File {
            bytes: Rc::new(bytes),
            pixels: 0,
        };
        files.insert(format!("{MODELS}/{name}"), file);
        Some((name, files))
    }

    /// Reads the picture `name`, puts it in `files` and answers its new name.
    fn picture(&mut self, root: &Path, name: &str, files: &mut Files) -> Option<String> {
        let name = name.replace('\\', "/");
        if !is_path(&name) {
            return None;
        }
        let path = find_in(&folder_in(root, PICTURES), &name)?;
        let read = self.pictures.entry(path.clone()).or_insert_with(|| {
            refuse_way_out(root, &path).ok()?;
            let kind = extension(&name);
            let bytes = std::fs::read(&path).ok()?;
            let pixels = pixels_in(&kind, &mut Cursor::new(&bytes))?;
            let stem = path.file_stem()?.to_str()?;
            let name = format!("{}.{kind}", named(stem, &hash(&bytes)));
            let bytes = Rc::new(bytes);
            Some((name, File { bytes, pixels }))
        });
        let (name, file) = read.clone()?;
        files.insert(format!("{PICTURES}/{name}"), file);
        Some(name)
    }

    /// The new name of the definition called `name`, whose chain is ready.
    fn name_of(&mut self, name: &str) -> Option<String> {
        let (chain, end) = self.chain(name);
        let mut content = String::new();
        for one in &chain {
            content += &self.ready(one)?.digest;
            content.push('\n');
        }
        content += &match end {
            End::Nothing => String::new(),
            End::Game(name) => format!("game {name}"),
            End::Back(at) => format!("back {at}"),
        };
        Some(with_hash(
            &self.ready(name)?.front,
            &hash(content.as_bytes()),
        ))
    }

    /// Puts the definition called `name` in `out`, once those of its chain are ready.
    fn put(&mut self, name: &str, out: &mut Bundle) -> Option<()> {
        if out.names.contains_key(name) {
            return Some(());
        }
        let ready = self.ready(name)?;
        let new = self.name_of(name)?;
        let mut keys = ready.keys.clone();
        if ready.names_itself {
            keys.insert("name".into(), new.clone().into());
        }
        if let Some(dead) = dead(&keys).filter(|dead| is_custom(self.found, dead)) {
            keys.insert("featuredead".into(), self.name_of(&dead)?.into());
        }
        let files = ready.files.keys().cloned().collect();
        out.names.insert(name.to_string(), new.clone());
        out.defs.insert(new, Taken { keys, files });
        Some(())
    }
}

/// Whether `value` is plain data. A number that is not finite is null in JSON.
fn is_data(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(_) | Value::Number(_) | Value::String(_) => true,
        Value::Array(values) => values.iter().all(is_data),
        Value::Object(values) => values.values().all(is_data),
    }
}

/// Whether a definition is one that an import of a Total Annihilation map made. Those have
/// several models each, and need gadgets.
fn is_total_annihilation(keys: &Keys) -> bool {
    let ta = |keys: &Keys| keys.keys().any(|key| key.to_lowercase().starts_with("ta_"));
    ta(keys) || matches!(keys.get("customparams"), Some(Value::Object(custom)) if ta(custom))
}

/// How many bytes the file of a model has beside the model, which is `written` without them.
/// One that keeps its name keeps them too.
fn after(file: &[u8], written: &[u8]) -> usize {
    file.len().saturating_sub(written.len())
}

/// Whether `path` leads to a file in the folder that it starts from.
fn is_path(path: &str) -> bool {
    path.split('/').all(is_plain)
}

/// `name` without the digits that [`named`] put at its end.
fn without_hash(name: &str) -> &str {
    let bytes = name.as_bytes();
    let Some(at) = bytes.len().checked_sub(DIGITS + 1) else {
        return name;
    };
    let digit = |byte: &u8| matches!(byte, b'0'..=b'9' | b'a'..=b'f');
    if bytes[at] == b'_' && bytes[at + 1..].iter().all(digit) {
        &name[..at]
    } else {
        name
    }
}

/// The start of the new name of what was called `name`.
fn front_of(name: &str) -> String {
    let mut front: String = without_hash(name)
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    // Beyond All Reason gives what has these in its name the looks of its own wrecks.
    while front.contains("_dead") || front.contains("_heap") {
        front = front.replace("_dead", "dead").replace("_heap", "heap");
    }
    front.truncate(MAX_NAME_BYTES - DIGITS - 1);
    front
}

fn with_hash(front: &str, hash: &str) -> String {
    let digits = &hash[..DIGITS];
    match digits.strip_prefix("dead") {
        Some(rest) => format!("{front}_0ead{rest}"),
        None => format!("{front}_{digits}"),
    }
}

/// The name of a thing that was called `name` and whose content has this `hash`. Maps and
/// sets hold these names, so what they are made from cannot change.
fn named(name: &str, hash: &str) -> String {
    with_hash(&front_of(name), hash)
}

/// Whether the file called `name` has the name that [`take`] gives one with these `bytes`.
pub(crate) fn is_named_for(name: &str, bytes: &[u8]) -> bool {
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    named(stem, &hash(bytes)) == stem
}

/// Whether `name` ends as [`take`] ends the names it makes.
pub(crate) fn has_hash(name: &str) -> bool {
    without_hash(name) != name
}

/// How many pixels a picture says that it has, or none when it is not of the `kind` that its
/// name says. Only its header is read, because a small file can claim to be a huge picture.
fn pixels_in(kind: &str, from: &mut (impl BufRead + Seek)) -> Option<u64> {
    let format = match kind {
        "png" => ImageFormat::Png,
        "tga" => ImageFormat::Tga,
        "dds" => ImageFormat::Dds,
        _ => return None,
    };
    // What draws a picture goes by its first bytes before its name, so another kind would
    // have another size there than here. A TGA has no first bytes to be known by.
    let mut start = Vec::new();
    from.by_ref().take(16).read_to_end(&mut start).ok()?;
    from.rewind().ok()?;
    let known = (format != ImageFormat::Tga).then_some(format);
    if image::guess_format(&start).ok() != known {
        return None;
    }
    if format == ImageFormat::Dds {
        let mut head = [0; 20];
        from.read_exact(&mut head).ok()?;
        let side = |at: usize| {
            let bytes = head[at..at + 4].try_into().ok()?;
            Some(u64::from(u32::from_le_bytes(bytes)))
        };
        return Some(side(12)?.saturating_mul(side(16)?));
    }
    let (width, height) = ImageReader::with_format(from, format)
        .into_dimensions()
        .ok()?;
    Some(u64::from(width) * u64::from(height))
}

/// The names that lead to a definition in `defs`, from `names` on.
pub(crate) fn reached<'a>(
    defs: &BTreeMap<String, Keys>,
    names: impl Iterator<Item = &'a str>,
) -> BTreeSet<String> {
    let by_name: HashMap<String, &Keys> = defs
        .iter()
        .map(|(name, keys)| (name.to_lowercase(), keys))
        .collect();
    let mut seen = BTreeSet::new();
    for name in names {
        let mut next = Some(name.to_lowercase());
        while let Some(name) = next.take() {
            let Some(keys) = by_name.get(&name) else {
                break;
            };
            next = dead(&lowered((*keys).clone()));
            if !seen.insert(name) {
                break;
            }
        }
    }
    seen
}

/// Check what can be told of the definitions of a set without its files.
pub(crate) fn check(defs: &BTreeMap<String, Keys>) -> Result<(), String> {
    // Each has a file of its own in the map.
    let most = coilbox_unzip::MAX_ENTRIES;
    if defs.len() > most {
        return Err(format!(
            "The tile set defines {} features, and it may define {most} at most.",
            defs.len()
        ));
    }
    let mut names = BTreeSet::new();
    for (name, keys) in defs {
        check_one(name, keys).map_err(|e| format!("The set's feature {name:?}: {e}"))?;
        if !names.insert(name.to_lowercase()) {
            return Err(format!(
                "The set defines two features called {name:?}. Letter case does not count."
            ));
        }
    }
    Ok(())
}

fn check_one(name: &str, keys: &Keys) -> Result<(), String> {
    let letter = |c: char| c.is_ascii_alphanumeric() || c == '_';
    if name.is_empty() || !name.chars().all(letter) {
        return Err("a name is letters, digits and underscores.".into());
    }
    if !keys.values().all(is_data) {
        return Err("a value is a text, a number, true, false, or a table of those.".into());
    }
    let outside = |path: &str| format!("the path {path:?} must lead to a file in the set.");
    let seen = definition(name, &Value::Object(lowered(keys.clone())), false, "");
    if let Some(object) = seen.object {
        if !is_path(&object) {
            return Err(outside(&object));
        }
        if extension(&object) != "s3o" {
            return Err(format!("its model {object} is not an .s3o file."));
        }
    }
    if let Some((picture, ..)) = seen.keys.decal.filter(|(name, ..)| !name.is_empty()) {
        check_picture(&picture)?;
    }
    for picture in seen.keys.custom.values().filter_map(|v| in_textures(v)) {
        if !is_path(picture) {
            return Err(outside(picture));
        }
    }
    Ok(())
}

/// Refuse the name of a picture in `unittextures/` that a set cannot hold.
fn check_picture(name: &str) -> Result<(), String> {
    if !is_path(name) {
        return Err(format!("the path {name:?} must lead to a file in the set."));
    }
    if !PICTURE_KINDS.contains(&extension(name).as_str()) {
        return Err(format!("{name} is not a PNG, DDS or TGA."));
    }
    Ok(())
}

/// The models and pictures of a set's definitions, by their paths in its `folder`. One that
/// is missing is left out, because an older coilbox takes none of them from a zip. The
/// others are checked.
pub(crate) fn files(
    defs: &BTreeMap<String, Keys>,
    folder: &Path,
) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut held = Held::new(folder);
    for (name, keys) in defs {
        held.add(name, keys)
            .map_err(|e| format!("The set's feature {name:?}: {e}"))?;
    }
    let out = held.files;
    for (path, file) in out.iter().filter(|(path, _)| is_picture(path)) {
        let kind = extension(path);
        pixels_of(path, file).ok_or_else(|| format!("{path} is not a {kind} picture."))?;
    }
    refuse_huge(&out)?;
    Ok(out)
}

/// Check that neither the models nor the pictures of a set's definitions are too large
/// together, whatever else is wrong with them. In a project's copy of a set one that is
/// damaged stops no other.
pub(crate) fn check_room(defs: &BTreeMap<String, Keys>, folder: &Path) -> Result<(), String> {
    let mut held = Held::new(folder);
    for (name, keys) in defs {
        let done = held.add(name, keys);
        // What was found before other damage is held.
        if held.is_full {
            return done;
        }
    }
    refuse_huge(&held.files)
}

fn is_picture(path: &str) -> bool {
    extension(path) != "s3o"
}

fn pixels_of(path: &str, file: &Path) -> Option<u64> {
    let read = std::fs::File::open(file).ok()?;
    pixels_in(&extension(path), &mut BufReader::new(read))
}

fn refuse_huge(files: &BTreeMap<String, PathBuf>) -> Result<(), String> {
    let mut pixels: u64 = 0;
    for (path, file) in files.iter().filter(|(path, _)| is_picture(path)) {
        pixels = pixels.saturating_add(pixels_of(path, file).unwrap_or(0));
        if pixels > MAX_PIXELS as u64 {
            return Err(format!(
                "{path} makes the pictures of the set's features too large. Together they can \
                 have {MAX_PIXELS} pixels."
            ));
        }
    }
    Ok(())
}

/// The files of a set's definitions as they are found.
struct Held<'a> {
    folder: &'a Path,
    files: BTreeMap<String, PathBuf>,
    /// The models that have been read. Any number of definitions can name one.
    models: HashSet<PathBuf>,
    /// How many bytes the other models may take.
    left: usize,
    /// Whether a model was over that.
    is_full: bool,
}

impl<'a> Held<'a> {
    fn new(folder: &'a Path) -> Self {
        Self {
            folder,
            files: BTreeMap::new(),
            models: HashSet::new(),
            left: MAX_MODEL_BYTES,
            is_full: false,
        }
    }

    fn put(&mut self, file: PathBuf) -> Result<(), String> {
        let path = file.strip_prefix(self.folder).unwrap_or(&file);
        let path = path.to_string_lossy().replace('\\', "/");
        refuse_way_out(self.folder, &file)
            .map_err(|_| format!("{path} leads outside its folder."))?;
        self.files.insert(path, file);
        Ok(())
    }

    /// What to say of a model that there is no room for.
    fn full(&mut self) -> String {
        self.is_full = true;
        format!(
            "its model makes the models of the set's features too large. Together they can take \
             {MAX_MODEL_BYTES} bytes."
        )
    }

    /// Reads the model `file` and answers the pictures it names.
    fn read_model(&mut self, file: &Path) -> Result<Vec<String>, String> {
        let could_not = |e: &dyn Display| format!("could not read {}: {e}", file.display());
        let bytes = std::fs::read(file).map_err(|e| could_not(&e))?;
        let model = match coilbox_s3o::read_within(&bytes, &mut self.left) {
            Err(coilbox_s3o::Error::TooLarge) => return Err(self.full()),
            read => read.map_err(|e| could_not(&e))?,
        };
        // This refuses a model whose indices lead out of it.
        let written =
            coilbox_s3o::write(&model).map_err(|e| format!("its model is damaged: {e}"))?;
        match self.left.checked_sub(after(&bytes, &written)) {
            Some(left) => self.left = left,
            None => return Err(self.full()),
        }
        let mut pictures = vec![model.texture1, model.texture2];
        pictures.retain(|name| !name.is_empty());
        for name in &pictures {
            check_picture(name).map_err(|e| format!("in its model, {e}"))?;
        }
        Ok(pictures)
    }

    /// Finds the files of the definition called `name`.
    fn add(&mut self, name: &str, keys: &Keys) -> Result<(), String> {
        let seen = definition(name, &Value::Object(lowered(keys.clone())), false, "");
        let mut pictures = Vec::new();
        let object = seen.object;
        if let Some(file) = object.and_then(|object| model_file(self.folder, &object)) {
            self.put(file.clone())?;
            if self.models.insert(file.clone()) {
                pictures = self.read_model(&file)?;
            }
        }
        pictures.extend(seen.keys.decal.map(|(name, ..)| name));
        let custom = seen.keys.custom.values().filter_map(|v| in_textures(v));
        pictures.extend(custom.map(str::to_string));
        let textures = folder_in(self.folder, PICTURES);
        for name in pictures {
            let kind = extension(&name);
            if let Some(file) = find_in(&textures, &name).filter(|file| file.is_file()) {
                if PICTURE_KINDS.contains(&kind.as_str()) {
                    self.put(file)?;
                }
            }
        }
        Ok(())
    }
}

/// `value` as Lua. The names of definitions are made from this text, so it cannot change.
pub(crate) fn lua(value: &Value, depth: usize) -> String {
    let tabs = "\t".repeat(depth);
    let table = |rows: Vec<String>| match rows.is_empty() {
        true => "{}".to_string(),
        false => format!("{{\n{}{tabs}}}", rows.concat()),
    };
    match value {
        Value::Null => "nil".into(),
        Value::Bool(value) => value.to_string(),
        // As Lua has it, which knows no whole numbers.
        Value::Number(number) => match number.as_f64().unwrap_or_default() {
            n if n.abs() < 1e15 => format!("{n}"),
            n => format!("{n:?}"),
        },
        Value::String(text) => quoted(text),
        Value::Array(values) => {
            let values = values.iter().map(|value| lua(value, depth + 1));
            table(values.map(|value| format!("{tabs}\t{value},\n")).collect())
        }
        Value::Object(values) => {
            // The order of the keys goes by how serde_json was built.
            let values: BTreeMap<&String, &Value> = values.iter().collect();
            let row = |(key, value): (&String, &Value)| {
                format!("{tabs}\t[{}] = {},\n", quoted(key), lua(value, depth + 1))
            };
            table(values.into_iter().map(row).collect())
        }
    }
}

#[cfg(test)]
pub(crate) mod tests;
