//! Makes a terrain tile of a piece of a map (issue #6447). `tile_ground::cut` reads the
//! piece as it is seen on the map. This finds its base, levels its edges, takes the
//! features that stand on it, and puts it in a tile set.

use std::collections::{BTreeMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::archive::archive_root;
use crate::heightmap::{self, Convert};
use crate::landforms::Landform;
use crate::material_ground::GroundMaterials;
use crate::patch_ground::{self, Patch};
use crate::sea_floor::SeaFloor;
use crate::sidecar::CompileOpts;
use crate::strokes::{self, Strokes};
use crate::ta_water::Paint;
use crate::tile_blend::{fall, lifted};
use crate::tile_defs::{self, Bundle, Defs};
use crate::tile_ground::{self, height_of, Area, Painted, Placed, PlacedTile, Source};
use crate::tile_set::{self, Feature, Tile, TileSet};
use crate::tile_view::{view_piece, View};
use crate::{custom_features, project, ta_marks, ta_tiles, tile_features, vent_mark, Cancel};

/// The widths that edges can be levelled over are multiples of this, in elmos.
const LEVEL_STEP: u32 = 16;

/// The set's field that says what its tiles were made for.
const SETTINGS: &str = "settings";

/// A piece of a map, and all that Compile would make its ground of.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cut {
    opts: CompileOpts,
    #[serde(default)]
    height_convert: Option<Convert>,
    /// Where `mapcompile` runs, so a relative path starts there.
    out_dir: PathBuf,
    /// The project's folder.
    folder: PathBuf,
    area: Area,
    /// What covers the author's ground, and what it is painted with.
    #[serde(default)]
    materials: Option<GroundMaterials>,
    #[serde(default)]
    tiles: Vec<PlacedTile>,
    /// Those over the tiles.
    #[serde(default)]
    patches: Vec<Patch>,
    /// What the author sculpted and painted.
    #[serde(default)]
    strokes: Option<Strokes>,
    /// The ramps and paths, over the strokes.
    #[serde(default)]
    landforms: Vec<Landform>,
    #[serde(default)]
    blend: u32,
    /// What the map's water has the sea floor painted for, by the page's settings.
    #[serde(default)]
    paint: Option<Paint>,
    /// What the sea floor is painted as, where the author wants it painted.
    #[serde(default)]
    sea_floor: Option<SeaFloor>,
    /// Whether the author gave the map the look of a tile set, which leaves their own sea
    /// floor as it was.
    #[serde(default)]
    matched: bool,
    /// Whether the author says that the tile has no sea.
    #[serde(default)]
    no_sea: bool,
    /// The pictures on the ground that belong to no feature and no metal spot.
    #[serde(default)]
    marks: Vec<vent_mark::Mark>,
    /// Those of the whole map.
    #[serde(default)]
    features: Vec<Feature>,
    /// The paths in the project of the pictures that features' marks use, by name.
    #[serde(default)]
    mark_pictures: BTreeMap<String, String>,
    /// The author's own splat distribution for the whole map.
    #[serde(default)]
    distribution: Option<PathBuf>,
}

/// What the author makes of the heights.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Shape {
    /// How far the base is above the water. `None` for the one that is worked out.
    #[serde(default)]
    base: Option<f64>,
    /// How far in from the edges the ground is levelled, in elmos, and 0 for not at all.
    #[serde(default)]
    level: u32,
}

/// What the page is told of a piece.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Seen {
    #[serde(flatten)]
    view: View,
    base_height: f64,
    /// The heights that 0 and 65535 stand for, from the base.
    lowest: f64,
    highest: f64,
    /// How far the highest place on the edges is above the lowest, in elmos.
    edges: f64,
    /// Whether what is under water can be a sea in the picture, which the author may deny.
    sea: bool,
    /// The sea of a tile that shows in the piece.
    tile_sea: Option<String>,
    /// The world of a tile that shows in the piece.
    world: Option<String>,
    painted_light: bool,
    holes: bool,
    /// How many features can come with it.
    features: usize,
    /// How many cannot, because only this map defines them and they cannot be copied.
    left_out: usize,
}

/// What the author chose for the tile.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wanted {
    /// The installed set to add it to, or `None` for a new one.
    #[serde(default)]
    set: Option<String>,
    /// The name of the new one.
    #[serde(default)]
    new_set: String,
    name: String,
    world: String,
    #[serde(default)]
    sea: Option<String>,
    painted_light: bool,
    features: bool,
    source: String,
    /// What the map's water does to a unit in it.
    #[serde(default)]
    damage: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct Saved {
    /// The set's id.
    pub set: String,
    pub tile: Tile,
}

struct Piece {
    ground: tile_ground::Piece,
    /// Whether the tile can have a kind of sea.
    sea: bool,
    /// What the map's sea floor was painted for.
    paint: Option<Paint>,
    painted_light: bool,
    /// With their places from the piece's north west corner.
    features: Vec<Feature>,
    /// The definitions of those that only the map has.
    own: Bundle,
    left_out: usize,
}

/// Features, and the bytes of the pictures of their marks by name.
type Marked = (Vec<Feature>, Vec<(String, Vec<u8>)>);

/// The last piece, with what it was cut from. Reading a large picture takes seconds, and the
/// author tries several widths on one piece.
static LAST: Mutex<Option<(String, Arc<Piece>)>> = Mutex::new(None);

/// Lets go of the piece that is kept.
pub fn forget() {
    *LAST.lock().unwrap_or_else(PoisonError::into_inner) = None;
}

/// The view of a piece for the drawer, written to `cache`, with `step` elmos to a pixel.
///
/// # Errors
///
/// Says why the map cannot be read, as a compile does.
pub fn look(cut: &Cut, shape: &Shape, step: u32, cache: &Path) -> Result<Seen, String> {
    let (key, piece) = kept(cut)?;
    let shaped = piece.shaped(shape)?;
    let mut hasher = DefaultHasher::new();
    (key, &shaped.words).hash(&mut hasher);
    let picture = &piece.ground.picture;
    let view = view_piece(
        &format!("{:016x}", hasher.finish()),
        picture.dimensions(),
        &shaped.words,
        picture,
        step,
        cache,
    )?;
    let tiles = &piece.ground.tiles;
    Ok(Seen {
        view,
        base_height: shaped.base,
        lowest: shaped.range.0 - shaped.base,
        highest: shaped.range.1 - shaped.base,
        edges: shaped.edges,
        sea: piece.ground.sea,
        tile_sea: tiles.iter().find_map(|tile| tile.sea.clone()),
        world: tiles.first().map(|tile| tile.world.clone()),
        painted_light: piece.painted_light,
        holes: piece.ground.holes,
        features: piece.features.len(),
        left_out: piece.left_out,
    })
}

/// Puts the piece in one of the installed `sets`, or in a new one.
///
/// # Errors
///
/// Says what is wrong with the author's choices, or why the set cannot be written. A set
/// that was made for the tile is then removed.
pub fn save(cut: &Cut, shape: &Shape, wanted: Wanted, sets: &Path) -> Result<Saved, String> {
    let (_, piece) = kept(cut)?;
    let shaped = piece.shaped(shape)?;
    let name = needed("name", &wanted.name)?;
    needed("world", &wanted.world)?;
    if let Some(id) = &wanted.set {
        if !coilbox_portable::valid_id(id) || is_remade(id) {
            return Err(format!("Tiles cannot be added to the tile set \"{id}\"."));
        }
        let folder = sets.join(id);
        let set = tile_set::read(&folder)?;
        return piece.add_to(set, &folder, cut, shaped, name, &wanted);
    }
    let set_name = needed("set", &wanted.new_set)?;
    let mut id = ta_tiles::id_for(set_name, "tiles");
    if is_remade(&id) {
        id = format!("cut-{id}");
    }
    let (folder, set) = tile_set::create(sets, &id, set_name)?;
    let id = set.id.clone();
    piece
        .add_to(set, &folder, cut, shaped, name, &wanted)
        .inspect_err(|_| {
            let _ = tile_set::remove(sets, &id);
        })
}

/// Whether coilbox replaces the whole of a set with this id, and with it what an author
/// added: those that are made from Total Annihilation, and its own.
fn is_remade(id: &str) -> bool {
    ta_tiles::can_replace(id) || id.to_ascii_lowercase().starts_with("coilbox-")
}

fn needed<'a>(what: &str, text: &'a str) -> Result<&'a str, String> {
    let text = text.trim();
    if text.is_empty() {
        Err(format!("The tile needs a {what}."))
    } else {
        Ok(text)
    }
}

/// The piece that `cut` is, read again only when that or a file under it has changed. With
/// it is what tells it from others.
fn kept(cut: &Cut) -> Result<(String, Arc<Piece>), String> {
    // Held while it is read, so that two calls for one piece read it once.
    let mut last = LAST.lock().unwrap_or_else(PoisonError::into_inner);
    let own = custom_features::stamps(archive_root(&cut.folder));
    let key = format!("{cut:?} {:?} {own:?}", cut.stamps());
    if let Some((of, piece)) = &*last {
        if *of == key {
            return Ok((key, piece.clone()));
        }
    }
    // Before the next is read, or there would be two in memory.
    *last = None;
    let piece = Arc::new(cut.read()?);
    *last = Some((key.clone(), piece.clone()));
    Ok((key, piece))
}

impl Cut {
    /// The size and time of each file that the piece is made of.
    fn stamps(&self) -> Vec<Option<String>> {
        let own = [Some(&self.opts.maintexture), self.opts.heightmap.as_ref()];
        let own = own
            .into_iter()
            .flatten()
            .map(|path| self.out_dir.join(path));
        let sets: HashSet<&str> = self.tiles.iter().map(|tile| tile.set.as_str()).collect();
        let mut sets: Vec<&str> = sets.into_iter().collect();
        sets.sort_unstable();
        let sets = sets.into_iter().map(|set| {
            let sets = self.folder.join(tile_set::PROJECT_FOLDER);
            sets.join(set).join(tile_set::SET_FILE)
        });
        let sea = self.folder.join(ta_marks::FOLDER).join(ta_marks::SEA_FILE);
        let patches = self.patches.iter();
        let patches = patches
            .flat_map(|patch| std::iter::once(&patch.picture).chain(&patch.heights))
            .map(|path| self.folder.join(path));
        let strokes = self.strokes.iter();
        let strokes = strokes.flat_map(|strokes| {
            let squares = [&strokes.heights, &strokes.paint];
            squares.map(|squares| strokes::files(squares, &self.folder))
        });
        let materials = self.materials.iter().flat_map(GroundMaterials::files);
        own.chain(sets)
            .chain(materials)
            .chain(patches)
            .chain(strokes.flatten())
            .chain([sea])
            .chain(self.distribution.clone())
            .map(crate::file_stamp)
            .collect()
    }

    fn read(&self) -> Result<Piece, String> {
        let need = |what: &str| format!("A tile needs the map's {what}, and there is none.");
        let picture = self.out_dir.join(&self.opts.maintexture);
        project::check_picture(&picture)?;
        let opts = heightmap::apply(
            self.opts.clone(),
            self.height_convert.clone(),
            &self.out_dir,
        )?;
        let source = opts.heightmap.as_ref().ok_or_else(|| need("heightmap"))?;
        let range = (
            opts.minh.ok_or_else(|| need("Min height"))?,
            opts.maxh.ok_or_else(|| need("Max height"))?,
        );
        // With no sea, the ground is the one that Compile writes without that paint. Red
        // ground would be wrong on a map with other water.
        let sea_floor = self.sea_floor.clone().filter(|_| !self.no_sea);
        let imported = vent_mark::read_sea(&self.folder)?;
        let (own, of_sea) = match imported {
            Some(sea) => (Some(sea.paint), sea.of_sea),
            None => (None, Default::default()),
        };
        let painted = match (&sea_floor, own) {
            (Some(sea), _) => Painted::All(sea.paint.clone()),
            (None, Some(paint)) => Painted::All(paint),
            (None, None) => self.painted(),
        };
        let folder = self.folder.to_string_lossy().into_owned();
        let placed = Placed {
            folder: folder.clone(),
            tiles: self.tiles.clone(),
            paint: None,
            sea_floor,
            blend: self.blend,
            shine: false,
            // The paint is that of `painted`.
            patches: Some(patch_ground::Placed {
                folder,
                patches: self.patches.clone(),
                paint: None,
                strokes: self.strokes.clone(),
                materials: self
                    .materials
                    .iter()
                    .flat_map(|all| all.list.clone())
                    .collect(),
                landforms: self.landforms.clone(),
            }),
        };
        let source = Source {
            picture: &picture,
            heightmap: &self.out_dir.join(source),
            range,
            noclamp: opts.noclamp,
            placed: &placed,
            materials: self.materials.as_ref(),
            painted: &painted,
            kept: self.no_sea.then_some(self.paint.as_ref()),
            marks: &self.marks,
            of_sea,
            distribution: self.distribution.as_deref(),
        };
        let ground = tile_ground::cut(source, &self.area, &Cancel::default())?;
        let defined = tile_features::defined(&self.folder);
        let (features, own, left_out) = features_in(&self.area, &self.features, &defined);
        Ok(Piece {
            painted_light: self.folder.join(ta_marks::FOLDER).is_dir()
                || ground.tiles.iter().any(|tile| tile.painted_light),
            sea: ground.sea && !self.no_sea,
            ground,
            paint: painted.paint().cloned(),
            features,
            own,
            left_out,
        })
    }

    /// The floor that is painted on a map with nothing of an import's to say so.
    fn painted(&self) -> Painted {
        match &self.paint {
            None => Painted::Nothing,
            Some(paint) if self.matched => Painted::Tiles(paint.clone()),
            Some(paint) => Painted::All(paint.clone()),
        }
    }
}

/// The features that stand in `area` or on its edge, with their places from its north west
/// corner, and what is needed of the definitions that only the map has, which are those in
/// `defined`. Answers how many are left out too, because theirs cannot be copied.
fn features_in(area: &Area, features: &[Feature], defined: &Defs) -> (Vec<Feature>, Bundle, usize) {
    let (x, z) = (f64::from(area.x), f64::from(area.z));
    let (wide, long) = (f64::from(area.size_x), f64::from(area.size_z));
    let inside: Vec<&Feature> = features
        .iter()
        .filter(|one| (x..=x + wide).contains(&one.x) && (z..=z + long).contains(&one.z))
        .collect();
    let own = tile_defs::take(defined, inside.iter().map(|one| one.name.as_str()));
    let named = inside.iter().filter_map(|one| {
        let mut feature = (*one).clone();
        let name = one.name.to_lowercase();
        match own.names.get(&name) {
            Some(new) => feature.name.clone_from(new),
            None if tile_defs::is_custom(defined, &name) => return None,
            None => {}
        }
        (feature.x, feature.z) = (one.x - x, one.z - z);
        // What came with a placed tile is this tile's own now.
        feature.rest.remove("tile");
        feature.rest.remove("tileFeature");
        Some(feature)
    });
    let named: Vec<Feature> = named.collect();
    let left_out = inside.len() - named.len();
    (named, own, left_out)
}

/// The heights of a piece as the author wants them.
#[derive(Debug)]
struct Shaped {
    words: Vec<u16>,
    range: (f64, f64),
    base: f64,
    edges: f64,
}

impl Piece {
    fn shaped(&self, shape: &Shape) -> Result<Shaped, String> {
        shaped(
            &self.ground.words,
            self.ground.picture.width() as usize / 8 + 1,
            self.ground.range,
            self.sea,
            shape,
        )
    }

    /// Adds the piece to `set`, which is the one in `folder`.
    fn add_to(
        &self,
        mut set: TileSet,
        folder: &Path,
        cut: &Cut,
        shaped: Shaped,
        name: &str,
        wanted: &Wanted,
    ) -> Result<Saved, String> {
        let sea = wanted.sea.clone().filter(|_| self.sea);
        // Read before anything is written, so that a picture that is not there leaves the
        // set as it was.
        let (mut features, marks) = if wanted.features {
            self.marked(cut)?
        } else {
            Default::default()
        };
        if let Some(settings) = self.settings(&set, sea.as_deref(), wanted) {
            set.rest.insert(SETTINGS.to_string(), settings);
            tile_set::write(folder, &set)?;
        }
        let used: Vec<String> = marks.iter().map(|(name, _)| name.clone()).collect();
        let names = tile_set::add_marks(folder, &mut set, marks)?;
        let names: BTreeMap<String, String> = used.into_iter().zip(names).collect();
        for mark in features.iter_mut().flat_map(|feature| &mut feature.marks) {
            mark.picture.clone_from(&names[&mark.picture]);
        }
        let size = self.ground.picture.dimensions();
        let tile = Tile {
            id: free_id(&set, &ta_tiles::id_for(name, "tile")),
            name: name.to_string(),
            world: wanted.world.trim().to_string(),
            size_x: size.0,
            size_z: size.1,
            heights: String::new(),
            picture: String::new(),
            distribution: None,
            base_height: shaped.base,
            lowest: shaped.range.0 - shaped.base,
            highest: shaped.range.1 - shaped.base,
            sea,
            painted_light: wanted.painted_light,
            features,
            source: wanted.source.trim().to_string(),
            licence: self.licences(),
            rest: serde_json::Map::new(),
        };
        let pixels = self.ground.picture.as_raw();
        let none = Bundle::default();
        let own = if wanted.features { &self.own } else { &none };
        let detail = self.ground.distribution.as_ref();
        tile_set::add_tile_with(
            folder,
            &mut set,
            tile,
            own,
            &shaped.words,
            detail,
            |y, row| {
                row.copy_from_slice(&pixels[y as usize * row.len()..][..row.len()]);
                Ok(())
            },
        )?;
        let tile = set.tiles.pop().ok_or("The tile was not added.")?;
        Ok(Saved { set: set.id, tile })
    }

    /// The licences of the tiles that show in the piece, each once.
    fn licences(&self) -> String {
        let mut own: Vec<&str> = Vec::new();
        for tile in &self.ground.tiles {
            let licence = tile.licence.trim();
            if !licence.is_empty() && !own.contains(&licence) {
                own.push(licence);
            }
        }
        own.join("; ")
    }

    /// The features, and the pictures of their marks by the map's names for them. A mark
    /// whose picture the map does not name is left out, as Compile does.
    fn marked(&self, cut: &Cut) -> Result<Marked, String> {
        let mut features = self.features.clone();
        for feature in &mut features {
            feature
                .marks
                .retain(|mark| cut.mark_pictures.contains_key(&mark.picture));
        }
        let marks = || features.iter().flat_map(|feature| &feature.marks);
        let mut used: Vec<String> = marks().map(|mark| mark.picture.clone()).collect();
        used.sort_unstable();
        used.dedup();
        let read = |name: &String| {
            let path = vent_mark::inside(&cut.folder, &cut.mark_pictures[name])?;
            let bytes = std::fs::read(&path)
                .map_err(|e| format!("could not read {}: {e}", path.display()))?;
            Ok::<_, String>((name.clone(), bytes))
        };
        let pictures = used.iter().map(read).collect::<Result<Vec<_>, _>>()?;
        Ok((features, pictures))
    }

    /// The settings that `set` is to have, if it is to have others. Without them nothing
    /// says why a painted sea looks wrong on another map.
    fn settings(&self, set: &TileSet, sea: Option<&str>, wanted: &Wanted) -> Option<Value> {
        let paint = self.paint.as_ref()?;
        let planet = ta_tiles::planet_of(&wanted.world);
        let colour = sea.and(self.ground.sea_colour);
        let old = set.rest.get(SETTINGS).filter(|old| !old.is_null());
        let is_wanted = match old {
            None => colour.is_some() || set.tiles.is_empty(),
            // Those from a tile with no sea say nothing of the water.
            Some(old) => colour.is_some() && old["water"].is_null() && old["planet"] == planet,
        };
        is_wanted.then(|| {
            let lava = matches!(sea, Some("lava" | "cloud"));
            let water = colour.map(|colour| paint.water(colour, lava, wanted.damage));
            let paint = water.as_ref().map(|_| paint);
            json!({ "planet": planet, "water": water, "paint": paint })
        })
    }
}

/// `id`, or that with the next free number, for a new tile of `set`.
fn free_id(set: &TileSet, id: &str) -> String {
    let taken = |id: &str| {
        set.tiles
            .iter()
            .any(|tile| tile.id.eq_ignore_ascii_case(id))
    };
    let mut own = id.to_string();
    let mut count = 1;
    while taken(&own) {
        count += 1;
        own = format!("{id}-{count}");
    }
    own
}

/// The `words` of a piece, in rows of `columns`, with their base and levelled as `shape`
/// asks. Where nothing is levelled they stay as they are, so that the tile gives the same map
/// where it was cut.
fn shaped(
    words: &[u16],
    columns: usize,
    (low, high): (f64, f64),
    sea: bool,
    shape: &Shape,
) -> Result<Shaped, String> {
    let rows = words.len() / columns;
    let on_edge = |at: usize| {
        let (x, z) = (at % columns, at / columns);
        x == 0 || z == 0 || x + 1 == columns || z + 1 == rows
    };
    // A piece of level ground has no use for its words.
    let mut words = if high > low {
        words.to_vec()
    } else {
        vec![0; words.len()]
    };
    let edge_words = |words: &[u16]| -> Vec<i64> {
        let edges = words.iter().enumerate().filter(|&(at, _)| on_edge(at));
        edges.map(|(_, &word)| i64::from(word)).collect()
    };
    let base = match shape.base {
        Some(base) if base.is_finite() => base,
        Some(base) => return Err(format!("The base height cannot be {base}.")),
        None => {
            // Ground that is level with the water counts as under it.
            let water = if high > low {
                (-low / (high - low) * 65535.0).round() as i64
            } else {
                i64::from(low <= 0.0) - 1
            };
            let most = tile_set::most_common_edge(&edge_words(&words), water);
            let word = most.ok_or("The piece has no heights.")?;
            height_of(word as u16, (low, high))
        }
    };

    let mut range = (low, high);
    if shape.level > 0 {
        let shorter = columns.min(rows) as u32 * 8 - 8;
        if !shape.level.is_multiple_of(LEVEL_STEP) || shape.level > shorter / 2 {
            return Err(format!(
                "Edges cannot be levelled over {} elmos. It must be a multiple of {LEVEL_STEP}, and at most half of the shorter side.",
                shape.level
            ));
        }
        let width = f64::from(shape.level);
        // The word for ground that is level with the sea can stand for a little more.
        let step = (high - low) / 65535.0;
        let near = |at: usize, count: usize| fall((at.min(count - 1 - at) * 8) as f64, width);
        // Only the samples that change, so that the others keep their words.
        let mut levelled: Vec<(usize, f64)> = Vec::new();
        for (at, &word) in words.iter().enumerate() {
            let (x, z) = (near(at % columns, columns), near(at / columns, rows));
            if x == 0.0 && z == 0.0 {
                continue;
            }
            let own = height_of(word, (low, high));
            let to = base + (own - base) * (1.0 - x) * (1.0 - z);
            // The sea is in the picture, so floor that came out of the water would be blue
            // ground.
            levelled.push((at, lifted(own, to - own, sea.then_some(step))));
        }
        let ends = levelled.iter().map(|&(_, height)| height);
        range = (ends.clone().fold(low, f64::min), ends.fold(high, f64::max));
        let word_of = |height: f64| {
            let share = (height - range.0) / (range.1 - range.0);
            // Ground that is all at one height has no share.
            if share.is_finite() {
                (share * 65535.0).round() as u16
            } else {
                0
            }
        };
        if range != (low, high) {
            for word in &mut words {
                *word = word_of(height_of(*word, (low, high)));
            }
        }
        for (at, height) in levelled {
            words[at] = word_of(height);
        }
    }

    let edges = edge_words(&words);
    let end = |word: Option<&i64>| word.map_or(0.0, |&word| height_of(word as u16, range));
    Ok(Shaped {
        edges: end(edges.iter().max()) - end(edges.iter().min()),
        words,
        range,
        base,
    })
}

#[cfg(test)]
mod tests;
