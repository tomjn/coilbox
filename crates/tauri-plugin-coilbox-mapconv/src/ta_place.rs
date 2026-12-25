//! What a Total Annihilation map holds besides its ground (#6438): the start
//! positions and weather of its `.ota`, the metal deposits, sacred stones and
//! vents its feature definitions make, and its void cells. Places are answered in the new
//! map's elmos, after [`Fitted`] has cropped or padded the ground. An elmo is a
//! pixel of TA's ground.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use coilbox_ta::{Feature, Files, Game, Map};
use coilbox_tdf::{Document, Entry, Node, Section};
use serde::Serialize;

use crate::ta_fit::Fitted;
use crate::ta_marks::{Art, Arts, Mark};
use crate::ta_models;

/// Pixels of a side of a height, feature, metal or type map cell.
const CELL: usize = 16;

/// What TA's extractor takes each second for each unit of metal in the cells
/// it covers: the `extractsmetal` of `armmex` and `cormex`.
const EXTRACTS: f64 = 0.001;

/// Cells across the square TA's extractor covers, its footprint.
const EXTRACTOR: usize = 3;

/// The most cells a side of a footprint is read as: the largest of the 1589
/// definitions in a full install. A made up one could otherwise cover the whole
/// map with every feature, and the import would not finish.
const MAX_FOOTPRINT: usize = 14;

/// Ground with at least this much `SurfaceMetal` gets an even metal map. It is
/// the metal of TA's poorest deposit, so bare ground this rich is worth
/// building on anywhere. Below it, as with the usual 3, an extractor on bare
/// ground takes next to nothing.
const RICH_GROUND: u32 = 56;

/// What TA's wind numbers are divided by. The engine has no conversion for TA
/// maps. Dividing by 200 takes TA's most common top speed, 5000, to the
/// engine's default `maxWind` of 25, and 1000 to its default `minWind` of 5.
const WIND_SCALE: f64 = 200.0;

/// One feature as `features/**/*.tdf` defines it.
#[derive(Debug, Clone, PartialEq)]
pub struct FeatureDef {
    /// The `.tdf` that defines it.
    pub tdf: String,
    pub description: String,
    /// The world it was drawn for, such as `lush`, as the file has it.
    pub world: String,
    pub height: u32,
    /// Whether units have to go round it.
    pub blocking: bool,
    pub reclaimable: bool,
    /// Whether units told to reclaim an area take it too.
    pub autoreclaimable: bool,
    /// Whether it is on top of the water. Only the floating dragon's teeth have
    /// the key that says so, `nodrawundergray`. TA:K's walls have it too, and
    /// stand on the ground: there it only hides them in the fog of war.
    pub floats: bool,
    pub energy: u32,
    pub damage: u32,
    pub metal: u32,
    pub indestructible: bool,
    pub geothermal: bool,
    /// Cells from west to east and from north to south.
    pub footprint: (usize, usize),
    pub category: String,
    /// The strength of a TA:K sacred stone, its `sacredsite`.
    pub sacred: Option<f64>,
    /// The `.gaf` in `anims` that holds its pictures, without the ending.
    pub filename: String,
    /// The sequences there of its picture and of its shadow. Either may be
    /// empty.
    pub seqname: String,
    pub seqnameshad: String,
    /// Whether TA mixes the picture, or the shadow, half and half with the
    /// ground.
    pub animtrans: bool,
    pub shadtrans: bool,
    /// Whether TA plays the picture's frames, rather than showing the first.
    pub animating: bool,
    /// What it becomes when it is destroyed, burnt and reclaimed. Any may be
    /// empty.
    pub dead: String,
    pub burnt: String,
    pub reclaimed: String,
    pub flammable: bool,
    /// The most seconds it burns before it lights what is near, once.
    pub spark: u32,
    /// How many in 100 catch fire when something near lights them.
    pub catches: u32,
    /// The sequence that plays while it burns. May be empty.
    pub burning: String,
    /// The `.3do` in `objects3d` that it is drawn as, without the ending, or
    /// nothing for one that is a picture.
    pub object: String,
    /// Whether it is a TA:K unit turned to stone, which has the unit's own model.
    pub stone: bool,
}

impl FeatureDef {
    /// The metal a deposit puts in each cell it covers, or nothing for a
    /// feature that is not one. TA holds one byte a cell.
    pub fn deposit(&self) -> Option<u8> {
        let byte = self.metal as u8;
        (self.indestructible && byte != 0).then_some(byte)
    }

    /// Whether [`places`] puts something of its own where the feature stands,
    /// so that it is no part of the scenery.
    pub fn is_resource(&self) -> bool {
        self.geothermal || self.deposit().is_some() || self.sacred.is_some()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Point {
    pub x: f64,
    pub z: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Spot {
    pub x: f64,
    pub z: f64,
    /// What an extractor on it takes each second.
    pub metal: f64,
    /// The picture of each TA deposit the spot was made from, or of its sacred
    /// stone, from its place.
    pub marks: Vec<Mark>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vent {
    pub x: f64,
    pub z: f64,
    /// Its picture, where it has one.
    pub marks: Vec<Mark>,
}

/// The `.ota`'s gravity, tides and wind, in the engine's units. A key it does
/// not have is left to the engine's default.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Weather {
    pub gravity: Option<f64>,
    pub tidal_strength: Option<f64>,
    pub min_wind: Option<f64>,
    pub max_wind: Option<f64>,
}

/// What the map holds, in the new map.
#[derive(Debug, Default, PartialEq)]
pub struct Places {
    /// In team order.
    pub starts: Vec<Point>,
    /// Empty where [`Places::metal_map`] has the metal.
    pub spots: Vec<Spot>,
    pub vents: Vec<Vent>,
    /// The pictures of deposits, stones and vents that are not on a spot or a
    /// vent, from the map's corner: those of rich ground, and those that reach
    /// onto the map from just outside it.
    pub ground_marks: Vec<Mark>,
    pub weather: Weather,
    /// The even metal map of rich ground, or of a map with no spots, one byte a cell,
    /// north row first.
    pub metal_map: Option<Vec<u8>>,
    /// The terrain type map: 1 over void, 0 elsewhere. `None` with no void.
    pub type_map: Option<Vec<u8>>,
    /// Starts, deposits, stones and vents the crop left outside the map.
    pub dropped: usize,
}

/// A kind of scenery: the features of one `category`, in lower case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Kind {
    pub name: String,
    /// How many places it has, mirrored ones too.
    pub count: usize,
    /// The footprint most of them have.
    pub footprint: (usize, usize),
    /// What most of them look like in the game, as a `data:` URL, where coilbox
    /// can make any of them.
    pub picture: Option<String>,
}

/// One place of a feature in the new map.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stand {
    /// Its number in [`Scenery::kinds`].
    pub kind: usize,
    pub x: f64,
    pub z: f64,
    /// The feature that [`crate::ta_models`] makes of TA's own model or picture
    /// for it. `None` where TA has neither.
    pub own: Option<String>,
}

/// The map's trees, rocks and the rest (#6439): every feature that is not a
/// deposit, a sacred stone or a vent.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Scenery {
    /// The most common first.
    pub kinds: Vec<Kind>,
    pub places: Vec<Stand>,
    /// Features the fit left with no place.
    pub dropped: usize,
}

/// The scenery of `map` in the new map `fitted`. TA draws it at the ground's
/// true position, so it is not moved as the ground art is. Padded and mirrored
/// ground gets copies. A feature whose ground is a mirrored fill, in
/// an edge TA hides, is left out: the fill has its own copies.
pub fn scenery(map: &Map, defs: &HashMap<String, FeatureDef>, fitted: &Fitted) -> Scenery {
    let named: Vec<Option<&FeatureDef>> = map
        .feature_names
        .iter()
        .map(|name| defs.get(&name.to_ascii_lowercase()))
        .collect();
    let own = ta_models::names(map, defs);
    let mut out = Scenery::default();
    // Places and footprints of each kind, by name.
    type At<'a> = (f64, f64, Option<&'a String>);
    type Found<'a> = (Vec<At<'a>>, BTreeMap<(usize, usize), usize>);
    let mut kinds: BTreeMap<String, Found> = BTreeMap::new();
    for (at, feature) in map.features.iter().enumerate() {
        let Feature::Named(number) = *feature else {
            continue;
        };
        let Some(Some(def)) = named.get(usize::from(number)) else {
            continue;
        };
        if def.is_resource() {
            continue;
        }
        let (x, z) = Placed {
            def,
            x: at % map.width,
            y: at / map.width,
        }
        .middle();
        let across: Vec<f64> = fitted
            .across
            .place(x)
            .filter(|_| fitted.across.shows(x))
            .into_iter()
            .chain(fitted.across.mirrored(x))
            .collect();
        let down: Vec<f64> = fitted
            .down
            .place(z)
            .filter(|_| fitted.down.shows(z))
            .into_iter()
            .chain(fitted.down.mirrored(z))
            .collect();
        if across.is_empty() || down.is_empty() {
            out.dropped += 1;
            continue;
        }
        let name = match def.category.to_lowercase() {
            name if name.is_empty() => "other".to_string(),
            name => name,
        };
        let (places, footprints) = kinds.entry(name).or_default();
        *footprints.entry(def.footprint).or_default() += 1;
        let own = own.get(&map.feature_names[usize::from(number)].to_ascii_lowercase());
        for &z in &down {
            places.extend(across.iter().map(|&x| (x, z, own)));
        }
    }

    let mut kinds: Vec<(String, Found)> = kinds.into_iter().collect();
    // A stable sort, so equal counts stay in name order.
    kinds.sort_by_key(|(_, (places, _))| std::cmp::Reverse(places.len()));
    for (kind, (name, (places, footprints))) in kinds.into_iter().enumerate() {
        out.kinds.push(Kind {
            name,
            count: places.len(),
            footprint: footprints
                .into_iter()
                .max_by_key(|&(_, count)| count)
                .map_or((1, 1), |(footprint, _)| footprint),
            picture: None,
        });
        out.places
            .extend(places.into_iter().map(|(x, z, own)| Stand {
                kind,
                x,
                z,
                own: own.cloned(),
            }));
    }
    out
}

/// Numbers as TA reads them, from their leading digits.
fn number(value: &str) -> u32 {
    let value = value.trim();
    let end = value
        .find(|c: char| !c.is_ascii_digit())
        .unwrap_or(value.len());
    value[..end].parse().unwrap_or(0)
}

fn text<'a>(table: &'a BTreeMap<String, Node>, key: &str) -> Option<&'a str> {
    match table.get(key) {
        Some(Node::Value(value)) => Some(value.trim()),
        _ => None,
    }
}

fn table<'a>(table: &'a BTreeMap<String, Node>, key: &str) -> Option<&'a BTreeMap<String, Node>> {
    match table.get(key) {
        Some(Node::Table(inside)) => Some(inside),
        _ => None,
    }
}

/// Adds the definitions of the `.tdf` at `path` to `found`, by name in lower case. A name
/// already there stays, so the first file in the game's order wins.
pub(crate) fn define(found: &mut HashMap<String, FeatureDef>, path: &str, bytes: &[u8]) {
    // A file that will not parse is one mod's mistake, and the rest still load.
    let Ok(document) = coilbox_tdf::parse_ta(&coilbox_tdf::decode(bytes).0) else {
        return;
    };
    for (name, node) in document.tree() {
        let Node::Table(keys) = node else {
            continue;
        };
        let value = |key| text(&keys, key).map_or(0, number);
        let words = |key| text(&keys, key).unwrap_or_default().to_string();
        let side = |key| (value(key) as usize).clamp(1, MAX_FOOTPRINT);
        found.entry(name).or_insert_with(|| FeatureDef {
            tdf: path.to_string(),
            description: words("description"),
            world: words("world"),
            height: value("height"),
            blocking: value("blocking") != 0,
            reclaimable: value("reclaimable") != 0,
            autoreclaimable: text(&keys, "autoreclaimable").is_none_or(|v| number(v) != 0),
            floats: value("nodrawundergray") != 0,
            energy: value("energy"),
            damage: value("damage"),
            metal: value("metal"),
            indestructible: value("indestructible") != 0,
            geothermal: value("geothermal") != 0,
            footprint: (side("footprintx"), side("footprintz")),
            category: words("category"),
            sacred: text(&keys, "sacredsite")
                .and_then(|value| value.parse::<f64>().ok())
                .filter(|&value| value > 0.0 && value.is_finite()),
            filename: words("filename"),
            seqname: words("seqname"),
            seqnameshad: words("seqnameshad"),
            animtrans: value("animtrans") != 0,
            shadtrans: value("shadtrans") != 0,
            animating: value("animating") != 0,
            dead: words("featuredead"),
            burnt: words("featureburnt"),
            reclaimed: words("featurereclamate"),
            flammable: value("flamable") != 0,
            spark: value("sparktime"),
            catches: value("spreadchance"),
            burning: words("seqnameburn"),
            object: words("object"),
            stone: value("isstone") != 0,
        });
    }
}

/// The definitions of the game's features, by name in lower case.
pub fn feature_defs(files: &Files) -> Result<HashMap<String, FeatureDef>, String> {
    let mut found = HashMap::new();
    for path in files.list("features").map_err(|e| e.to_string())? {
        if !path.to_ascii_lowercase().ends_with(".tdf") {
            continue;
        }
        if let Ok(Some(bytes)) = files.read(&path) {
            define(&mut found, &path, &bytes);
        }
    }
    if files.install.game() == Game::Kingdoms {
        for def in found.values_mut() {
            def.floats = false;
        }
    }
    Ok(found)
}

/// The schema a multiplayer match plays: the first of `Schema 0`, `Schema 1`
/// and so on whose `Type` begins with `Network` and that has a start, as TA
/// passes over one with none.
fn network(header: &BTreeMap<String, Node>) -> Option<(String, &BTreeMap<String, Node>)> {
    (0..)
        .map(|n| format!("schema {n}"))
        .map_while(|name| table(header, &name).map(|schema| (name, schema)))
        .find(|(_, schema)| {
            text(schema, "type")
                .is_some_and(|kind| kind.to_ascii_lowercase().starts_with("network"))
                && !starts(schema).is_empty()
        })
}

/// The features that the schema a match plays lists, in the file's order: the name of
/// each, and the cell it gives.
pub fn listed(ota: &Document) -> Vec<(String, usize, usize)> {
    let tree = ota.tree();
    let schema = table(&tree, "globalheader").and_then(network);
    let Some((schema, _)) = schema else {
        return Vec::new();
    };
    let mut inside: Vec<&Entry> = ota.entries.iter().collect();
    for name in ["globalheader", &schema, "features"] {
        inside = inside
            .into_iter()
            .filter_map(section)
            .filter(|section| section.name.trim().eq_ignore_ascii_case(name))
            .flat_map(|section| &section.entries)
            .collect();
    }
    inside
        .into_iter()
        .filter_map(section)
        .filter_map(|feature| {
            let value = |key: &str| {
                feature.entries.iter().find_map(|entry| match entry {
                    Entry::Pair(pair) if pair.key.eq_ignore_ascii_case(key) => {
                        Some(pair.value.trim())
                    }
                    _ => None,
                })
            };
            let cell = |key| value(key).map(|at| number(at) as usize);
            Some((
                value("featurename")?.to_string(),
                cell("xpos")?,
                cell("zpos")?,
            ))
        })
        .collect()
}

fn section(entry: &Entry) -> Option<&Section> {
    match entry {
        Entry::Section(section) => Some(section),
        Entry::Pair(_) => None,
    }
}

/// Pixels of a side of the cells TA:K counts start positions in.
const KINGDOMS_START_CELL: f64 = CELL as f64;

/// The starts a match plays, in the map's pixels. TA:K has one section,
/// `Map Data`, whatever its `Type` says, and counts in 16 pixel cells.
fn match_starts(header: &BTreeMap<String, Node>) -> Vec<Point> {
    let Some(data) = table(header, "map data") else {
        let network = network(header);
        return network.map(|(_, at)| starts(at)).unwrap_or_default();
    };
    // The middle of the cell.
    let pixel = |cell: f64| cell * KINGDOMS_START_CELL + KINGDOMS_START_CELL / 2.0;
    starts(data)
        .into_iter()
        .map(|at| Point {
            x: pixel(at.x),
            z: pixel(at.z),
        })
        .collect()
}

/// The schema's `StartPos` places, in the order of their numbers.
fn starts(schema: &BTreeMap<String, Node>) -> Vec<Point> {
    let mut found: Vec<(u32, Point)> = table(schema, "specials")
        .into_iter()
        .flat_map(BTreeMap::values)
        .filter_map(|node| {
            let Node::Table(special) = node else {
                return None;
            };
            let what = text(special, "specialwhat")?.to_ascii_lowercase();
            let order = number(what.strip_prefix("startpos")?);
            let at = |key| text(special, key).map(|value| f64::from(number(value)));
            Some((
                order,
                Point {
                    x: at("xpos")?,
                    z: at("zpos")?,
                },
            ))
        })
        .collect();
    found.sort_by_key(|(order, _)| *order);
    found.into_iter().map(|(_, at)| at).collect()
}

fn weather(header: &BTreeMap<String, Node>) -> Weather {
    let value = |key| {
        text(header, key)
            .filter(|value| !value.is_empty())
            .map(|value| f64::from(number(value)))
    };
    Weather {
        gravity: value("gravity"),
        tidal_strength: value("tidalstrength"),
        min_wind: value("minwindspeed").map(|wind| wind / WIND_SCALE),
        max_wind: value("maxwindspeed").map(|wind| wind / WIND_SCALE),
    }
}

/// A feature of the map: its definition and the north west cell of its
/// footprint, which is the cell TA's map gives the feature's number. Read as the
/// middle instead, the footprints of the install's 272 maps run off the map or
/// over void in 566 cells against 39, and overlap each other more.
struct Placed<'a> {
    def: &'a FeatureDef,
    x: usize,
    y: usize,
}

impl Placed<'_> {
    /// The middle of the footprint in TA's pixels.
    fn middle(&self) -> (f64, f64) {
        let at = |cell: usize, side: usize| ((2 * cell + side) * CELL / 2) as f64;
        (
            at(self.x, self.def.footprint.0),
            at(self.y, self.def.footprint.1),
        )
    }

    /// The cells the footprint covers, those on the map.
    fn cells(&self, map: &Map) -> impl Iterator<Item = (usize, usize)> {
        let across = self.x..(self.x + self.def.footprint.0).min(map.width);
        (self.y..(self.y + self.def.footprint.1).min(map.height))
            .flat_map(move |y| across.clone().map(move |x| (x, y)))
    }
}

/// The names in lower case of the features that `map` has under water in more
/// places than on land. Their pictures were drawn for there.
pub fn of_sea(map: &Map, defs: &HashMap<String, FeatureDef>) -> BTreeSet<String> {
    let mut found: BTreeMap<String, i64> = BTreeMap::new();
    for (at, feature) in map.features.iter().enumerate() {
        let Feature::Named(number) = *feature else {
            continue;
        };
        let Some(name) = map.feature_names.get(usize::from(number)) else {
            continue;
        };
        let name = name.to_ascii_lowercase();
        let Some(def) = defs.get(&name) else {
            continue;
        };
        let (x, y) = (
            at % map.width + def.footprint.0 / 2,
            at / map.width + def.footprint.1 / 2,
        );
        if x < map.width && y < map.height {
            let wet = u32::from(map.heights[y * map.width + x]) < map.sea_level;
            *found.entry(name).or_default() += if wet { 1 } else { -1 };
        }
    }
    found.retain(|_, more| *more > 0);
    found.into_keys().collect()
}

/// Touching deposit cells, which make one spot.
struct Patch {
    /// The middle of them all, in TA's pixels.
    middle: (f64, f64),
    /// The best an extractor takes from them.
    metal: f64,
    /// Each cell's row and column, with its metal.
    cells: BTreeMap<(usize, usize), u8>,
}

fn patches(cells: &BTreeMap<(usize, usize), u8>) -> Vec<Patch> {
    let mut left = cells.clone();
    let mut found = Vec::new();
    while let Some((first, byte)) = left.pop_first() {
        let mut group = BTreeMap::from([(first, byte)]);
        let mut queue = vec![first];
        while let Some((y, x)) = queue.pop() {
            for near_y in y.saturating_sub(1)..=y + 1 {
                for near_x in x.saturating_sub(1)..=x + 1 {
                    if let Some(byte) = left.remove(&(near_y, near_x)) {
                        group.insert((near_y, near_x), byte);
                        queue.push((near_y, near_x));
                    }
                }
            }
        }
        // The best window can be taken to start on the row and the column of
        // some cell of the group, or left of it.
        let best = group
            .keys()
            .flat_map(|&(y, x)| (0..EXTRACTOR).map(move |left| (y, x.saturating_sub(left))))
            .map(|(y, x)| {
                (y..y + EXTRACTOR)
                    .flat_map(|y| (x..x + EXTRACTOR).map(move |x| (y, x)))
                    .filter_map(|at| group.get(&at))
                    .map(|&byte| u32::from(byte))
                    .sum::<u32>()
            })
            .max()
            .unwrap_or(0);
        let middle = |values: Vec<usize>| {
            let low = values.iter().min().copied().unwrap_or(0);
            let high = values.iter().max().copied().unwrap_or(0);
            ((low + high + 1) * CELL) as f64 / 2.0
        };
        found.push(Patch {
            middle: (
                middle(group.keys().map(|&(_, x)| x).collect()),
                middle(group.keys().map(|&(y, _)| y).collect()),
            ),
            metal: f64::from(best) * EXTRACTS,
            cells: group,
        });
    }
    found
}

fn place(fitted: &Fitted, (x, z): (f64, f64)) -> Option<Point> {
    Some(Point {
        x: fitted.across.place(x)?,
        z: fitted.down.place(z)?,
    })
}

/// `art` as the mark of a spot or vent in the middle of its feature.
fn at_middle(art: &Art) -> Mark {
    Mark {
        picture: art.name.clone(),
        x: art.middle.0,
        z: art.middle.1,
    }
}

/// `art` on a feature whose middle is at `at` in TA's pixels, as a mark on the
/// new map. `None` where no part of it is on the map.
fn on_ground(art: &Art, at: (f64, f64), fitted: &Fitted) -> Option<Mark> {
    let place = |at: f64, side: usize, axis: crate::ta_fit::Axis| {
        let (at, half) = (at + axis.offset as f64, side as f64 / 2.0);
        (at + half > 0.0 && at - half < axis.size as f64).then_some(at)
    };
    Some(Mark {
        picture: art.name.clone(),
        x: place(at.0 + art.middle.0, art.width, fitted.across)?,
        z: place(at.1 + art.middle.1, art.height, fitted.down)?,
    })
}

/// The TA cell each cell of the new map shows, row by row.
fn shown(map: &Map, fitted: &Fitted) -> impl Iterator<Item = usize> {
    let cells = |axis: crate::ta_fit::Axis, end: usize| -> Vec<usize> {
        (0..axis.size / CELL)
            .map(|cell| (axis.pixel(cell * CELL + CELL / 2) / CELL).min(end - 1))
            .collect()
    };
    let across = cells(fitted.across, map.width);
    let width = map.width;
    cells(fitted.down, map.height)
        .into_iter()
        .flat_map(move |y| across.clone().into_iter().map(move |x| y * width + x))
}

/// What `map` holds, moved to the new map `fitted`. `defs` is
/// [`feature_defs`], `arts` the pictures of its deposits, stones and vents, and
/// `ota` the map's `.ota` where it has one.
///
/// TA draws a feature half the ground's height further up the screen, which is
/// its camera. The ground art is moved back by as much, so a mark is where the
/// feature is.
pub fn places(
    map: &Map,
    defs: &HashMap<String, FeatureDef>,
    arts: &Arts,
    ota: Option<&Document>,
    fitted: &Fitted,
) -> Places {
    let mut out = Places::default();
    let header = ota.map(Document::tree);
    let header = header.as_ref().and_then(|tree| table(tree, "globalheader"));
    let schema = header.and_then(network).map(|(_, schema)| schema);
    if let Some(header) = header {
        out.weather = weather(header);
    }
    for at in header.map(match_starts).unwrap_or_default() {
        match place(fitted, (at.x, at.z)) {
            Some(at) => out.starts.push(at),
            None => out.dropped += 1,
        }
    }

    let named: Vec<Option<&FeatureDef>> = map
        .feature_names
        .iter()
        .map(|name| defs.get(&name.to_ascii_lowercase()))
        .collect();
    // Keyed by row then column, so that groups come out north first.
    let mut deposits = BTreeMap::new();
    // By the north west cell of each deposit with a picture, the picture's name
    // and middle in TA's pixels.
    let mut pictures = BTreeMap::new();
    let mut stones = Vec::new();
    for (at, feature) in map.features.iter().enumerate() {
        let Feature::Named(number) = *feature else {
            continue;
        };
        let Some(Some(def)) = named.get(usize::from(number)) else {
            continue;
        };
        let placed = Placed {
            def,
            x: at % map.width,
            y: at / map.width,
        };
        let art = arts.get(&map.feature_names[usize::from(number)]);
        let (x, z) = placed.middle();
        if def.geothermal {
            match place(fitted, (x, z)) {
                Some(at) => out.vents.push(Vent {
                    x: at.x,
                    z: at.z,
                    marks: art.map(at_middle).into_iter().collect(),
                }),
                None => {
                    out.dropped += 1;
                    out.ground_marks
                        .extend(art.and_then(|art| on_ground(art, (x, z), fitted)));
                }
            }
        }
        if let Some(strength) = def.sacred {
            stones.push(((x, z), strength, art));
        }
        if let Some(byte) = def.deposit() {
            for (x, y) in placed.cells(map) {
                deposits.insert((y, x), byte);
            }
            // A vent's picture is already on the vent.
            if let Some(art) = art.filter(|_| !def.geothermal) {
                pictures.insert((placed.y, placed.x), (art, (x, z)));
            }
        }
    }

    // A match's schema says how rich the ground is. A map with none still has
    // its first schema.
    let surface = schema
        .or_else(|| header.and_then(|header| table(header, "schema 0")))
        .and_then(|schema| text(schema, "surfacemetal"))
        .map_or(0, number);
    let rich = surface >= RICH_GROUND;
    let mut kept = Vec::new();
    for patch in patches(&deposits) {
        // A deposit's cells all touch, so the patch with its first one has them
        // all.
        let own = patch.cells.keys().filter_map(|cell| pictures.get(cell));
        let Some(at) = place(fitted, patch.middle) else {
            out.dropped += 1;
            if !rich {
                out.ground_marks
                    .extend(own.filter_map(|&(art, at)| on_ground(art, at, fitted)));
            }
            continue;
        };
        let marks = own
            .map(|(art, (x, z))| Mark {
                picture: art.name.clone(),
                x: x + art.middle.0 - patch.middle.0,
                z: z + art.middle.1 - patch.middle.1,
            })
            .collect();
        kept.push(Spot {
            x: at.x,
            z: at.z,
            metal: patch.metal,
            marks,
        });
    }
    // A stone gives its strength as metal a second, and TA:K's best, 2, is what
    // TA's usual deposit gives. The game draws it as a disc that lies flat.
    for (middle, metal, art) in stones {
        match place(fitted, middle) {
            Some(at) => kept.push(Spot {
                x: at.x,
                z: at.z,
                metal,
                marks: art.map(at_middle).into_iter().collect(),
            }),
            None => {
                out.dropped += 1;
                out.ground_marks
                    .extend(art.and_then(|art| on_ground(art, middle, fitted)));
            }
        }
    }
    // A map needs metal somewhere: Metal Factions cannot start on one with none
    // (#6587).
    if rich || kept.is_empty() {
        // TA's own metal, cell for cell: the ground's, and each deposit's over
        // it. Deposits are not copied into mirrored ground, as spots are not.
        let ground = surface.clamp(1, 255) as u8;
        let mut bytes: Vec<u8> = shown(map, fitted)
            .map(|cell| match map.features[cell] {
                Feature::Void => 0,
                _ => ground,
            })
            .collect();
        let (across, down) = (fitted.across.size / CELL, fitted.down.size / CELL);
        for (&(y, x), &byte) in &deposits {
            let middle = |cell: usize| (cell * CELL + CELL / 2) as f64;
            if let Some(at) = place(fitted, (middle(x), middle(y))) {
                let (x, z) = (at.x as usize / CELL, at.z as usize / CELL);
                if x < across && z < down {
                    bytes[z * across + x] = byte;
                }
            }
        }
        out.metal_map = Some(bytes);
        // With no spots they are there already.
        if rich {
            let own = pictures.values();
            out.ground_marks
                .extend(own.filter_map(|&(art, at)| on_ground(art, at, fitted)));
        }
    } else {
        out.spots = kept;
    }

    if map.features.contains(&Feature::Void) {
        out.type_map = Some(
            shown(map, fitted)
                .map(|cell| u8::from(map.features[cell] == Feature::Void))
                .collect(),
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use coilbox_ta::{Ground, PictureGrid};

    use super::*;
    use crate::ta_fit::{fit, Fit};
    use crate::ta_marks::tests::arts;

    const DEFS: &str = "
[Metal]{footprintx=3;footprintz=3;metal=223;indestructible=1;}
[Dot]{metal=60;indestructible=1;}
[Rock]{footprintx=3;footprintz=3;metal=500;indestructible=0;}
[Vent]{footprintx=3;footprintz=3;geothermal=1;}
[Stone]{footprintx=2;footprintz=2;sacredsite=1.5;category=mana;}
[Menhir]{footprintx=2;footprintz=2;category=mana;}
";

    /// What the map holds, with no pictures.
    fn places(
        map: &Map,
        defs: &HashMap<String, FeatureDef>,
        ota: Option<&Document>,
        fitted: &Fitted,
    ) -> Places {
        super::places(map, defs, &Arts::default(), ota, fitted)
    }

    fn defs() -> HashMap<String, FeatureDef> {
        let mut found = HashMap::new();
        define(&mut found, "a.tdf", DEFS.as_bytes());
        found
    }

    /// A map of `side` cells a side with the features `at` named by their
    /// place in `names`, and void at `void`.
    fn map(
        side: usize,
        names: &[&str],
        at: &[(usize, usize, u16)],
        void: &[(usize, usize)],
    ) -> Map {
        let mut features = vec![Feature::None; side * side];
        for &(x, y, name) in at {
            features[y * side + x] = Feature::Named(name);
        }
        for &(x, y) in void {
            features[y * side + x] = Feature::Void;
        }
        Map {
            width: side,
            height: side,
            sea_level: 0,
            heights: vec![0; side * side],
            features,
            feature_names: names.iter().map(|name| name.to_string()).collect(),
            ground: Ground::Pictures(PictureGrid {
                width: side / 2,
                height: side / 2,
                cells: Vec::new(),
            }),
            minimap: None,
        }
    }

    fn whole(side: usize, choice: Fit) -> Fitted {
        fit(side * CELL, side * CELL, 0, choice).unwrap()
    }

    fn ota(text: &str) -> Document {
        coilbox_tdf::parse(text).unwrap()
    }

    fn schema(n: u32, kind: &str, metal: u32, starts: &[(u32, u32, u32)]) -> String {
        let specials: String = starts
            .iter()
            .enumerate()
            .map(|(i, (order, x, z))| {
                format!("[special{i}]{{specialwhat=StartPos{order};XPos={x};ZPos={z};}}\n")
            })
            .collect();
        format!("[Schema {n}]{{Type={kind};SurfaceMetal={metal};[specials]{{{specials}}}}}\n")
    }

    fn header(body: &str) -> Document {
        ota(&format!("[GlobalHeader]\n{{\n{body}}}\n"))
    }

    #[test]
    fn starts_come_from_the_first_network_schema_in_their_order() {
        let map = map(128, &[], &[], &[]);
        let text = schema(0, "Easy", 3, &[(1, 1, 1)])
            + &schema(1, "network 1", 3, &[(2, 300, 40), (1, 100, 20)])
            + &schema(2, "Network 2", 3, &[(1, 9, 9)]);
        let found = places(&map, &defs(), Some(&header(&text)), &whole(128, Fit::Pad));
        assert_eq!(
            found.starts,
            [Point { x: 100.0, z: 20.0 }, Point { x: 300.0, z: 40.0 }]
        );

        // Mission schemas alone, and a network schema after a gap.
        for text in [
            schema(0, "Easy", 3, &[(1, 1, 1)]),
            schema(0, "Easy", 3, &[]) + &schema(2, "Network 1", 3, &[(1, 9, 9)]),
        ] {
            let found = places(&map, &defs(), Some(&header(&text)), &whole(128, Fit::Pad));
            assert_eq!(found.starts, []);
        }
    }

    #[test]
    fn kingdoms_starts_come_from_map_data_in_cells() {
        let map = map(128, &[], &[], &[]);
        for kind in ["Network 1", "Schema"] {
            let ota = header(&format!(
                "[Map Data]{{Type={kind};[specials]{{\
                 [special1]{{specialwhat=StartPos2;XPos=10;ZPos=20;}}\
                 [special0]{{specialwhat=StartPos1;XPos=64;ZPos=33;}}}}}}\n"
            ));
            let found = places(&map, &defs(), Some(&ota), &whole(128, Fit::Pad));
            assert_eq!(
                found.starts,
                [
                    Point {
                        x: 1032.0,
                        z: 536.0
                    },
                    Point { x: 168.0, z: 328.0 }
                ],
                "{kind}"
            );
        }
    }

    #[test]
    fn a_sacred_stone_is_a_spot_and_a_plain_one_is_scenery() {
        let map = map(64, &["stone", "menhir"], &[(10, 20, 0), (30, 30, 1)], &[]);
        let found = places(&map, &defs(), None, &whole(64, Fit::Pad));
        assert_eq!(
            found.spots,
            [Spot {
                x: 176.0,
                z: 336.0,
                metal: 1.5,
                marks: vec![],
            }]
        );
        let found = scenery(&map, &defs(), &whole(64, Fit::Pad));
        assert_eq!(
            (found.places.len(), found.kinds[0].name.as_str()),
            (1, "mana")
        );
    }

    #[test]
    fn a_network_schema_with_no_start_is_passed_over() {
        let map = map(128, &[], &[], &[]);
        let text = schema(0, "Network 1", 3, &[]) + &schema(1, "Network 2", 3, &[(1, 100, 20)]);
        let found = places(&map, &defs(), Some(&header(&text)), &whole(128, Fit::Pad));
        assert_eq!(found.starts, [Point { x: 100.0, z: 20.0 }]);
    }

    #[test]
    fn a_footprint_far_over_the_largest_is_capped() {
        let mut found = HashMap::new();
        define(
            &mut found,
            "a.tdf",
            b"[huge]{footprintx=4294967295;footprintz=100000;metal=1;indestructible=1;}",
        );
        assert_eq!(found["huge"].footprint, (MAX_FOOTPRINT, MAX_FOOTPRINT));
    }

    #[test]
    fn weather_is_read_and_wind_is_scaled() {
        let map = map(64, &[], &[], &[]);
        let ota = header("gravity=112;tidalstrength=20;minwindspeed=500;maxwindspeed=3500;");
        let found = places(&map, &defs(), Some(&ota), &whole(64, Fit::Pad));
        assert_eq!(
            found.weather,
            Weather {
                gravity: Some(112.0),
                tidal_strength: Some(20.0),
                min_wind: Some(2.5),
                max_wind: Some(17.5),
            }
        );
        let found = places(&map, &defs(), None, &whole(64, Fit::Pad));
        assert_eq!((found.weather, found.starts), (Weather::default(), vec![]));
    }

    #[test]
    fn a_deposit_is_a_spot_and_a_rock_with_metal_is_not() {
        let map = map(
            64,
            &["METAL", "rock", "vent"],
            &[(10, 20, 0), (30, 30, 1), (40, 8, 2)],
            &[],
        );
        let found = places(&map, &defs(), None, &whole(64, Fit::Pad));
        assert_eq!(
            found.spots,
            [Spot {
                x: 184.0,
                z: 344.0,
                metal: 2.007,
                marks: vec![],
            }]
        );
        assert_eq!((found.vents[0].x, found.vents[0].z), (664.0, 152.0));
        assert_eq!((found.metal_map, found.type_map), (None, None));
    }

    #[test]
    fn touching_deposits_make_one_spot() {
        // Two that share an edge, then nine single cells in a square.
        let mut at = vec![(10, 10, 0), (13, 10, 0)];
        at.extend((0..9).map(|i| (30 + i % 3, 40 + i / 3, 1)));
        let map = map(64, &["metal", "dot"], &at, &[]);
        let found = places(&map, &defs(), None, &whole(64, Fit::Pad));
        assert_eq!(
            found.spots,
            [
                Spot {
                    x: 208.0,
                    z: 184.0,
                    metal: 2.007,
                    marks: vec![],
                },
                Spot {
                    x: 504.0,
                    z: 664.0,
                    metal: 0.54,
                    marks: vec![],
                },
            ]
        );
    }

    #[test]
    fn everything_moves_by_the_offset_and_what_falls_outside_is_counted() {
        // 160 cells is 2560 pixels: Pad adds 256 and Crop takes 240 across.
        let map = map(160, &["metal", "vent"], &[(5, 80, 0), (80, 80, 1)], &[]);
        let ota = header(&schema(0, "Network 1", 3, &[(1, 10, 10), (2, 1000, 1000)]));
        let pad = whole(160, Fit::Pad);
        let found = places(&map, &defs(), Some(&ota), &pad);
        assert_eq!(
            found.starts,
            [
                Point { x: 266.0, z: 266.0 },
                Point {
                    x: 1256.0,
                    z: 1256.0
                }
            ]
        );
        assert_eq!((found.spots[0].x, found.spots[0].z), (360.0, 1560.0));
        assert_eq!((found.vents[0].x, found.vents[0].z), (1560.0, 1560.0));
        assert_eq!(found.dropped, 0);

        let crop = whole(160, Fit::Crop);
        let found = places(&map, &defs(), Some(&ota), &crop);
        let (x, z) = (crop.across.offset as f64, crop.down.offset as f64);
        assert_eq!(
            found.starts,
            [Point {
                x: 1000.0 + x,
                z: 1000.0 + z
            }]
        );
        assert_eq!(found.spots, []);
        assert_eq!(found.dropped, 2);
    }

    #[test]
    fn void_cells_are_type_one_where_the_ground_shows_them() {
        // Padded by 256 pixels, 16 cells, on every side.
        let map = map(160, &[], &[], &[(0, 0), (100, 50)]);
        let found = places(&map, &defs(), None, &whole(160, Fit::Pad));
        let types = found.type_map.unwrap();
        assert_eq!(types.len(), 192 * 192);
        let at = |x: usize, y: usize| types[y * 192 + x];
        assert_eq!((at(116, 66), at(117, 66)), (1, 0));
        // The corner and its three reflections.
        assert_eq!(
            (at(16, 16), at(15, 16), at(16, 15), at(15, 15)),
            (1, 1, 1, 1)
        );

        let found = places(&map, &defs(), None, &whole(160, Fit::Crop));
        // Cell (100, 50) less the 15 cells and 12 cells cut.
        let types = found.type_map.unwrap();
        assert_eq!(types[38 * 128 + 85], 1);
        assert_eq!(types.iter().filter(|&&kind| kind == 1).count(), 1);
    }

    #[test]
    fn rich_ground_is_an_even_metal_map_instead_of_spots() {
        let map = map(160, &["metal"], &[(80, 80, 0)], &[(100, 50)]);
        let ota = header(&schema(0, "Network 1", 255, &[(1, 8, 8)]));
        let found = places(&map, &defs(), Some(&ota), &whole(160, Fit::Pad));
        assert_eq!(found.spots, []);
        let metal = found.metal_map.unwrap();
        let at = |x: usize, y: usize| metal[y * 192 + x];
        assert_eq!(at(0, 0), 255);
        assert_eq!(at(116, 66), 0);
        // The deposit covers 80 to 82, moved by 16.
        assert_eq!(
            (at(95, 96), at(96, 96), at(98, 96), at(99, 96)),
            (255, 223, 223, 255)
        );

        let poor = header(&schema(0, "Network 1", 55, &[(1, 8, 8)]));
        let found = places(&map, &defs(), Some(&poor), &whole(160, Fit::Pad));
        assert_eq!((found.metal_map, found.spots.len()), (None, 1));
    }

    #[test]
    fn a_map_with_no_deposits_has_the_metal_of_its_ground() {
        let metal = |at: &[(usize, usize, u16)], surface: Option<u32>, fit| {
            let ota = surface.map(|metal| header(&schema(0, "Network 1", metal, &[(1, 900, 900)])));
            let map = map(160, &["metal"], at, &[(100, 50)]);
            let arts = arts(&["metal"], (40, 40), (20, 20));
            let found = super::places(&map, &defs(), &arts, ota.as_ref(), &whole(160, fit));
            assert_eq!(found.spots, []);
            let bytes = found.metal_map.unwrap();
            let void = bytes.iter().filter(|&&byte| byte == 0).count();
            (bytes[0], void, found.ground_marks.len())
        };
        assert_eq!(metal(&[], Some(7), Fit::Pad), (7, 1, 0));
        // The one deposit is cut off, and the edge of its picture is not.
        assert_eq!(metal(&[(13, 80, 0)], Some(7), Fit::Crop), (7, 1, 1));
        // With nothing to go by there is still some, for a game to start on.
        assert_eq!(metal(&[], Some(0), Fit::Pad), (1, 1, 0));
        assert_eq!(metal(&[], None, Fit::Pad), (1, 1, 0));
    }

    fn mark(picture: &str, x: f64, z: f64) -> Mark {
        Mark {
            picture: picture.to_string(),
            x,
            z,
        }
    }

    #[test]
    fn a_spot_keeps_the_picture_of_each_deposit_at_the_deposit() {
        // Two deposits that touch, one alone, and a vent.
        let at = [(10, 10, 0), (13, 11, 1), (30, 30, 0), (40, 8, 2)];
        let map = map(64, &["METAL", "dot", "vent"], &at, &[]);
        // TA puts pixel (2, 3) of each 10 by 8 picture on the middle of the
        // feature's cells, so the picture's middle is 3 and 1 further on.
        let arts = arts(&["metal", "dot", "vent"], (10, 8), (2, 3));
        let found = super::places(&map, &defs(), &arts, None, &whole(64, Fit::Pad));
        // The joined spot is at 192, 184. The deposits are at 184, 184 and at
        // 216, 184.
        assert_eq!((found.spots[0].x, found.spots[0].z), (192.0, 184.0));
        assert_eq!(
            found.spots[0].marks,
            [mark("metal", -5.0, 1.0), mark("dot", 27.0, 1.0)]
        );
        assert_eq!(found.spots[1].marks, [mark("metal", 3.0, 1.0)]);
        assert_eq!(found.vents[0].marks, [mark("vent", 3.0, 1.0)]);
        assert_eq!(found.ground_marks, []);
    }

    #[test]
    fn a_stone_keeps_its_picture_on_its_spot_and_past_the_edge() {
        // The first stone's middle is 8 pixels west of what Crop keeps.
        let map = map(160, &["stone"], &[(13, 80, 0), (80, 80, 0)], &[]);
        let arts = arts(&["stone"], (31, 30), (13, 14));
        let crop = whole(160, Fit::Crop);
        let found = super::places(&map, &defs(), &arts, None, &crop);
        let down = crop.down.offset as f64;
        assert_eq!(found.spots.len(), 1);
        assert_eq!(found.spots[0].marks, [mark("stone", 2.5, 1.0)]);
        assert_eq!(found.ground_marks, [mark("stone", -13.5, 1297.0 + down)]);
        assert_eq!(found.dropped, 1);
    }

    #[test]
    fn the_deposits_of_rich_ground_are_marks_on_the_map() {
        // Padded by 256 pixels on every side.
        let map = map(160, &["metal"], &[(80, 80, 0)], &[]);
        let arts = arts(&["metal"], (10, 8), (2, 3));
        let ota = header(&schema(0, "Network 1", 255, &[(1, 8, 8)]));
        let found = super::places(&map, &defs(), &arts, Some(&ota), &whole(160, Fit::Pad));
        assert_eq!(found.spots, []);
        assert_eq!(found.ground_marks, [mark("metal", 1563.0, 1561.0)]);
    }

    #[test]
    fn a_picture_that_reaches_onto_the_map_is_kept_without_its_spot() {
        // Crop takes 240 pixels off the west. These deposits are 8 west of the
        // edge and well off it, and the vent is 8 west of it too.
        let at = [(13, 80, 0), (5, 80, 0), (13, 60, 1)];
        let map = map(160, &["metal", "vent"], &at, &[]);
        let arts = arts(&["metal", "vent"], (40, 40), (20, 20));
        let crop = whole(160, Fit::Crop);
        let found = super::places(&map, &defs(), &arts, None, &crop);
        assert_eq!((found.spots.len(), found.vents.len()), (0, 0));
        assert_eq!(found.dropped, 3);
        let down = crop.down.offset as f64;
        assert_eq!(
            found.ground_marks,
            [
                mark("vent", -8.0, 984.0 + down),
                mark("metal", -8.0, 1304.0 + down)
            ]
        );
    }

    fn scene() -> HashMap<String, FeatureDef> {
        let mut found = defs();
        define(
            &mut found,
            "a.tdf",
            b"[Oak]{category=Trees;}[pine]{category=trees;}[bare]{}\
              [slab]{category=rocks;footprintx=2;footprintz=2;}",
        );
        found
    }

    #[test]
    fn scenery_is_grouped_by_category_without_deposits_or_vents() {
        let names = ["oak", "pine", "bare", "metal", "vent"];
        let at: Vec<_> = (0..5u16)
            .map(|i| (10 + 4 * usize::from(i), 10, i))
            .collect();
        let map = map(64, &names, &at, &[]);
        let found = scenery(&map, &scene(), &whole(64, Fit::Pad));
        let kinds: Vec<_> = found
            .kinds
            .iter()
            .map(|kind| (kind.name.as_str(), kind.count))
            .collect();
        assert_eq!(kinds, [("trees", 2), ("other", 1)]);
        assert_eq!(
            found.places[0],
            Stand {
                kind: 0,
                x: 168.0,
                z: 168.0,
                own: None,
            }
        );
        assert_eq!(found.places.len(), 3);
    }

    #[test]
    fn scenery_moves_with_the_fit_and_is_copied_into_padded_ground() {
        // Padded by 256 pixels on every side, as above.
        let map = map(160, &["oak"], &[(5, 80, 0)], &[]);
        let found = scenery(&map, &scene(), &whole(160, Fit::Pad));
        let places: Vec<_> = found.places.iter().map(|at| (at.x, at.z)).collect();
        // The tree at 88 across, and its mirror image west of the old edge.
        assert_eq!(places, [(344.0, 1544.0), (168.0, 1544.0)]);
        assert_eq!(found.kinds[0].count, 2);

        let crop = whole(160, Fit::Crop);
        let found = scenery(&map, &scene(), &crop);
        assert_eq!((found.places.len(), found.dropped), (0, 1));
    }

    #[test]
    fn a_feature_in_a_hidden_edge_gives_way_to_the_mirrored_fill() {
        // Padded, the last 32 pixels across are mirrored from the ground west
        // of them, and column 159 is in them.
        let map = map(160, &["oak"], &[(159, 50, 0)], &[]);
        let found = scenery(&map, &scene(), &whole(160, Fit::Pad));
        assert_eq!((found.places.len(), found.dropped), (0, 1));
    }

    #[test]
    fn a_feature_on_the_mirror_line_is_placed_once() {
        // 160 cells pads, and mirrors 32 pixels short of the east edge. The
        // middle of a 2 by 2 feature in column 157 is on that line.
        let map = map(160, &["slab"], &[(157, 50, 0)], &[]);
        let found = scenery(&map, &scene(), &whole(160, Fit::Pad));
        assert_eq!(found.places.len(), 1);
    }

    #[test]
    fn the_first_definition_wins_and_a_bad_file_is_skipped() {
        let mut found = HashMap::new();
        define(&mut found, "a.tdf", b"[Metal]{metal=1;}");
        define(&mut found, "b.tdf", b"[broken]{");
        define(&mut found, "c.tdf", b"[METAL]{metal=2;}[other]{metal=12x;}");
        assert_eq!(found["metal"].metal, 1);
        assert_eq!(found["metal"].tdf, "a.tdf");
        assert_eq!(found["other"].metal, 12);
        assert_eq!(found.len(), 2);
    }
}
