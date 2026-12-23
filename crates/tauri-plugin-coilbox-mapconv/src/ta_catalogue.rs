//! What each feature of a Total Annihilation map is and what it looks like
//! (#6495), read from the player's own copy of the game. [`describe`] answers
//! for the features a caller names, such as one map's. [`survey`] reads every
//! map of the game and counts where each is used.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use coilbox_ta::{Feature, Files, Frame, Gaf, Game, Map, Palette};
use coilbox_tdf::Document;

use crate::ta_blend::Blend;
use crate::ta_import::{map_paths, open, ota, pcx_palette, read, Paths};
use crate::ta_place::{feature_defs, FeatureDef};

#[cfg(test)]
pub(crate) mod sheets;

/// What a feature is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Kind {
    Deposit,
    Vent,
    /// A TA:K sacred stone.
    Stone,
    /// What is left of a unit, or a heap of it.
    Wreck,
    Building,
    Scenery,
}

/// How a picture's thing seems to stand. It is worked out from the definition
/// and the anchor, and is wrong for a few: some plants that lie on the ground
/// block units, so they come out as solid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Shape {
    /// On the ground, such as a scar or low leaves.
    Flat,
    /// On a stem, such as a tree.
    Upright,
    /// With sides, such as a rock or a building.
    Solid,
}

/// What TA draws for a feature.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Look {
    /// The path of the `.gaf` with its pictures. Empty for a model.
    pub gaf: String,
    /// The frames of the definition's `seqname`. TA shows only the first
    /// unless the definition is `animating`. One with no pixels is `None`.
    pub picture: Vec<Option<Frame>>,
    /// For how many ticks of 1/30 of a second each of them shows.
    pub ticks: u32,
    /// The frames of its `seqnameshad`.
    pub shadow: Vec<Option<Frame>>,
    /// The path of its `.3do`. Empty for a picture.
    pub model: String,
    /// What could not be read, each in words.
    pub problems: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Described {
    /// In lower case.
    pub name: String,
    pub def: FeatureDef,
    pub kind: Kind,
    pub look: Look,
}

/// How much something is used.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Count {
    pub maps: usize,
    pub placed: usize,
}

/// A feature with its use on each world, by the world's name.
#[derive(Debug, Clone, PartialEq)]
pub struct Used {
    pub feature: Described,
    pub worlds: BTreeMap<String, Count>,
}

/// Every feature the maps of a game use.
#[derive(Debug, Default, PartialEq)]
pub struct Survey {
    /// The most placed first.
    pub features: Vec<Used>,
    /// How many maps each world has.
    pub worlds: BTreeMap<String, usize>,
    /// Names that maps use and nothing defines.
    pub undefined: BTreeMap<String, Count>,
    /// Maps and mission archives that would not read, each with why.
    pub unread: Vec<String>,
}

impl Used {
    pub fn total(&self) -> Count {
        self.worlds
            .values()
            .fold(Count::default(), |sum, count| Count {
                maps: sum.maps + count.maps,
                placed: sum.placed + count.placed,
            })
    }

    /// The world it is placed on most.
    pub fn main_world(&self) -> &str {
        self.worlds
            .iter()
            .max_by_key(|(_, count)| count.placed)
            .map_or("", |(world, _)| world)
    }
}

impl Described {
    /// The picture TA shows, or the first of those it plays.
    pub fn picture(&self) -> Option<&Frame> {
        self.look.picture.first()?.as_ref()
    }

    pub fn shadow(&self) -> Option<&Frame> {
        self.look.shadow.first()?.as_ref()
    }

    /// `None` where there is no picture.
    pub fn shape(&self) -> Option<Shape> {
        let picture = self.picture()?;
        Some(if !self.def.blocking && self.def.height <= 1 {
            Shape::Flat
        } else if upright(picture) {
            Shape::Upright
        } else {
            Shape::Solid
        })
    }
}

/// Whether the anchor is at the foot of the picture, as for a tree. In TA's own
/// files the anchor of every tree is in the lowest fifth of its picture.
pub fn upright(picture: &Frame) -> bool {
    picture.anchor.1 * 5 >= picture.height as i32 * 4
}

fn kind(def: &FeatureDef) -> Kind {
    let category = def.category.to_ascii_lowercase();
    let ends = |end: &str| category.ends_with(end);
    if def.geothermal {
        Kind::Vent
    } else if def.deposit().is_some() {
        Kind::Deposit
    } else if def.sacred.is_some() {
        Kind::Stone
    } else if ends("corpses") || ends("corpse") || category == "heaps" {
        Kind::Wreck
    } else if category == "building" || category == "buildings" {
        Kind::Building
    } else {
        Kind::Scenery
    }
}

/// Every frame of `sequence`. None at all where the definition names none.
fn frames(gaf: &Gaf, sequence: &str) -> Result<Vec<Option<Frame>>, String> {
    if sequence.is_empty() {
        return Ok(Vec::new());
    }
    let found = gaf
        .sequence(sequence)
        .ok_or_else(|| format!("no sequence {sequence:?}"))?;
    (0..found.frames)
        .map(|number| {
            gaf.frame(found, number)
                .map_err(|e| format!("{sequence} frame {number}: {e}"))
        })
        .collect()
}

/// The features called `names`, in their order. One that `defs` does not have
/// is left out. A picture that cannot be read leaves a gap and a problem.
pub fn describe<'a>(
    files: &Files,
    defs: &HashMap<String, FeatureDef>,
    names: impl IntoIterator<Item = &'a str>,
) -> Vec<Described> {
    let mut found: Vec<Described> = names
        .into_iter()
        .map(str::to_ascii_lowercase)
        .filter_map(|name| {
            let def = defs.get(&name)?.clone();
            let mut look = Look::default();
            if !def.object.is_empty() {
                look.model = format!("objects3d/{}.3do", def.object.to_ascii_lowercase());
                if !matches!(files.read(&look.model), Ok(Some(_))) {
                    look.problems.push(format!("no {}", look.model));
                }
            } else {
                look.gaf = format!("anims/{}.gaf", def.filename.to_ascii_lowercase());
            }
            Some(Described {
                name,
                kind: kind(&def),
                def,
                look,
            })
        })
        .collect();

    // By file, so that each is opened once and one is held at a time.
    let mut by_file: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (at, one) in found.iter().enumerate() {
        if !one.look.gaf.is_empty() {
            by_file.entry(one.look.gaf.clone()).or_default().push(at);
        }
    }
    for (path, all) in by_file {
        let gaf = match files.read(&path) {
            Ok(Some(bytes)) => Gaf::read(bytes).map_err(|e| format!("{path}: {e}")),
            Ok(None) => Err(format!("no {path}")),
            Err(e) => Err(format!("{path}: {e}")),
        };
        for at in all {
            let Described { def, look, .. } = &mut found[at];
            let gaf = match &gaf {
                Ok(gaf) => gaf,
                Err(problem) => {
                    look.problems.push(problem.clone());
                    continue;
                }
            };
            look.ticks = gaf
                .sequence(&def.seqname)
                .and_then(|sequence| gaf.ticks(sequence, 0).ok().flatten())
                .map_or(0, u32::from);
            for (sequence, into) in [
                (&def.seqname, &mut look.picture),
                (&def.seqnameshad, &mut look.shadow),
            ] {
                match frames(gaf, sequence) {
                    Ok(frames) => *into = frames,
                    Err(problem) => look.problems.push(problem),
                }
            }
        }
    }
    found
}

/// The colours a world's features are drawn in, and how those half see-through
/// mix with the ground. TA has one set. TA:K has one for each kingdom's
/// features, apart from the one for its units.
pub fn colours(files: &Files, world: &str) -> Option<(Palette, Blend)> {
    let (palette, table) = match files.install.game() {
        Game::TotalAnnihilation => {
            let bytes = files.read("palettes/palette.pal").ok()??;
            (Palette::read(&bytes).ok()?, "palette".to_string())
        }
        Game::Kingdoms => {
            let name = format!("{world}_features");
            (pcx_palette(files, &name)?, name)
        }
    };
    let table = files.read(&format!("palettes/{table}.alp")).ok().flatten();
    let blend = Blend::from_game(&palette, table.as_deref());
    Some((palette, blend))
}

/// The world `defs` were drawn for, going by what most of them say, under the
/// name a map's `.ota` gives it.
fn drawn_for<'a>(defs: impl Iterator<Item = &'a FeatureDef>) -> Option<String> {
    let mut votes: BTreeMap<String, usize> = BTreeMap::new();
    for def in defs {
        let world = def.world.to_ascii_lowercase();
        let world = match world.as_str() {
            "" | "all worlds" | "allworld" => continue,
            "greenworld" => "green planet",
            "mars" => "red planet",
            "moon" => "lunar",
            "water" => "water world",
            "wetdesert" => "wet desert",
            world => world,
        };
        *votes.entry(world.to_string()).or_default() += 1;
    }
    votes
        .into_iter()
        .max_by_key(|&(_, count)| count)
        .map(|(world, _)| world)
}

/// The world of the map with this `.ota`, or the kingdom in TA:K, in lower case.
/// Eight of TA's own maps name none, and then the features `placed` say.
fn named_or_drawn_for<'a>(
    files: &Files,
    ota: Option<&Document>,
    defs: &HashMap<String, FeatureDef>,
    placed: impl Iterator<Item = &'a String>,
) -> Option<String> {
    let key = match files.install.game() {
        Game::TotalAnnihilation => "planet",
        Game::Kingdoms => "kingdom",
    };
    ota.and_then(|ota| ota.lookup(&["GlobalHeader", key]).ok().flatten())
        .map(|pair| pair.value.trim().to_ascii_lowercase())
        .filter(|world| !world.is_empty())
        .or_else(|| drawn_for(placed.filter_map(|name| defs.get(name))))
}

/// The world [`colours`] takes for `map`. Empty where nothing says.
pub fn world(
    files: &Files,
    ota: Option<&Document>,
    map: &Map,
    defs: &HashMap<String, FeatureDef>,
) -> String {
    let names: Vec<String> = map
        .feature_names
        .iter()
        .map(|name| name.to_ascii_lowercase())
        .collect();
    named_or_drawn_for(files, ota, defs, names.iter()).unwrap_or_default()
}

/// What one map uses.
struct Uses {
    world: String,
    /// How many of each feature it places, by name in lower case.
    placed: BTreeMap<String, usize>,
}

fn uses(files: &Files, defs: &HashMap<String, FeatureDef>, path: &str) -> Result<Uses, String> {
    let map = Map::read(&read(files, path)?).map_err(|e| format!("{path}: {e}"))?;
    let mut numbers = vec![0; map.feature_names.len()];
    for feature in &map.features {
        if let Feature::Named(number) = *feature {
            numbers[usize::from(number)] += 1;
        }
    }
    let mut placed = BTreeMap::new();
    for (name, count) in map.feature_names.iter().zip(numbers) {
        if count > 0 {
            *placed.entry(name.to_ascii_lowercase()).or_default() += count;
        }
    }
    let world = named_or_drawn_for(files, ota(files, path).as_ref(), defs, placed.keys())
        .unwrap_or_else(|| "unknown".to_string());
    Ok(Uses { world, placed })
}

/// Reads every map of the game folder `folder`.
///
/// # Errors
///
/// Fails if the folder itself cannot be read. A map that cannot be is in
/// [`Survey::unread`].
pub fn survey(folder: &Path) -> Result<Survey, String> {
    let install = open(folder)?;
    let Paths {
        maps,
        archives,
        unread,
    } = map_paths(&install, folder)?;
    // The game's own files, then those of each mission archive, which can
    // define features of its own.
    let sources: Vec<Files> = std::iter::once(None)
        .chain(archives.iter().map(|(_, archive)| Some(archive)))
        .map(|mission| Files {
            install: &install,
            mission,
        })
        .collect();
    let defs = sources
        .iter()
        .map(feature_defs)
        .collect::<Result<Vec<_>, _>>()?;

    let next = AtomicUsize::new(0);
    let mut results: Vec<(usize, Result<Uses, String>)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..thread::available_parallelism().map_or(1, usize::from))
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    loop {
                        let at = next.fetch_add(1, Ordering::Relaxed);
                        let Some((held, path)) = maps.get(at) else {
                            return done;
                        };
                        let source = held.map_or(0, |held| held + 1);
                        done.push((at, uses(&sources[source], &defs[source], path)));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().expect("reading a map panicked"))
            .collect()
    });
    results.sort_by_key(|(at, _)| *at);

    let mut out = Survey {
        unread,
        ..Survey::default()
    };
    // By which source defines the feature, and its name.
    let mut found: BTreeMap<(usize, String), BTreeMap<String, Count>> = BTreeMap::new();
    for (at, result) in results {
        let map = match result {
            Ok(map) => map,
            Err(problem) => {
                out.unread.push(problem);
                continue;
            }
        };
        *out.worlds.entry(map.world.clone()).or_default() += 1;
        let source = maps[at].0.map_or(0, |held| held + 1);
        for (name, placed) in map.placed {
            let count = match defs[source].get(&name) {
                None => out.undefined.entry(name).or_default(),
                def => {
                    // A mission that keeps the game's definition uses the
                    // game's feature.
                    let source = if defs[0].get(&name) == def { 0 } else { source };
                    let worlds = found.entry((source, name)).or_default();
                    worlds.entry(map.world.clone()).or_default()
                }
            };
            count.maps += 1;
            count.placed += placed;
        }
    }

    for (source, (files, defs)) in sources.iter().zip(&defs).enumerate() {
        let names = found
            .keys()
            .filter(|(from, _)| *from == source)
            .map(|(_, name)| name.as_str());
        let described = describe(files, defs, names);
        out.features.extend(described.into_iter().map(|feature| {
            let worlds = found[&(source, feature.name.clone())].clone();
            Used { feature, worlds }
        }));
    }
    // A stable sort, so equal counts stay in name order.
    out.features
        .sort_by_key(|used| std::cmp::Reverse(used.total().placed));
    Ok(out)
}

/// Cells along a side of an [`Outline`].
const OUTLINE: usize = 32;

/// How alike the outlines of two pictures of one thing are. In a full install
/// every pair over this is one thing, and unlike rocks start to pair at 0.94.
const SAME_THING: f64 = 0.95;

/// A picture's outline, cut to its own edges and scaled to a square.
struct Outline {
    /// How much of each cell the picture fills, up to 1.
    cells: Vec<f64>,
    /// Its width over its height before scaling.
    aspect: f64,
}

fn outline(frame: &Frame) -> Option<Outline> {
    let drawn = |x: usize, y: usize| frame.pixels[y * frame.width + x].is_some();
    let across: Vec<usize> = (0..frame.width)
        .filter(|&x| (0..frame.height).any(|y| drawn(x, y)))
        .collect();
    let down: Vec<usize> = (0..frame.height)
        .filter(|&y| (0..frame.width).any(|x| drawn(x, y)))
        .collect();
    let (left, right) = (*across.first()?, across.last()? + 1);
    let (top, bottom) = (*down.first()?, down.last()? + 1);
    // The pixels a cell covers, at least one.
    let part = |start: usize, end: usize, cell: usize| {
        let from = start + cell * (end - start) / OUTLINE;
        let to = start + (cell + 1) * (end - start) / OUTLINE;
        from..to.max(from + 1)
    };
    let cells = (0..OUTLINE * OUTLINE)
        .map(|at| {
            let (xs, ys) = (
                part(left, right, at % OUTLINE),
                part(top, bottom, at / OUTLINE),
            );
            let area = xs.len() * ys.len();
            let filled = ys
                .flat_map(|y| xs.clone().map(move |x| (x, y)))
                .filter(|&(x, y)| drawn(x, y))
                .count();
            filled as f64 / area as f64
        })
        .collect();
    Some(Outline {
        cells,
        aspect: (right - left) as f64 / (bottom - top) as f64,
    })
}

/// How alike two outlines are: what both fill over what either does, up to 1.
fn alike(a: &Outline, b: &Outline) -> f64 {
    let (both, either) = a
        .cells
        .iter()
        .zip(&b.cells)
        .fold((0.0, 0.0), |(both, either), (a, b)| {
            (both + a.min(*b), either + a.max(*b))
        });
    let aspect = (a.aspect / b.aspect).min(b.aspect / a.aspect);
    aspect.min(both / either)
}

/// For each feature, the first in the list with exactly its picture and anchor,
/// which can be itself. `None` where it has no picture.
pub fn same_pictures(features: &[Used]) -> Vec<Option<usize>> {
    let mut seen: HashMap<&[Option<Frame>], usize> = HashMap::new();
    features
        .iter()
        .enumerate()
        .map(|(at, used)| {
            used.feature.picture()?;
            Some(*seen.entry(&used.feature.look.picture).or_insert(at))
        })
        .collect()
}

/// For each feature, the first in the list that is the same thing in another
/// colour or size, which can be itself. `None` where it has no picture. It goes
/// by the outline, so it is a hint and not a fact.
pub fn groups(features: &[Used]) -> Vec<Option<usize>> {
    let mut firsts: Vec<(usize, Kind, Outline)> = Vec::new();
    features
        .iter()
        .enumerate()
        .map(|(at, used)| {
            let own = outline(used.feature.picture()?)?;
            let kind = used.feature.kind;
            let first = firsts
                .iter()
                .find(|(_, other, first)| *other == kind && alike(first, &own) >= SAME_THING)
                .map(|(first, ..)| *first);
            Some(first.unwrap_or_else(|| {
                firsts.push((at, kind, own));
                at
            }))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ta_import::tests::{gaf, put, temp_dir, tnt, with_features};

    const DEFS: &str = "\
[Oak]{world=lush;category=trees;footprintx=2;footprintz=1;height=60;blocking=1;
  filename=Green;seqname=Oak;seqnameshad=oakshad;shadtrans=1;metal=0;energy=250;}
[Rock]{world=mars;category=rocks;height=9
  blocking=1;filename=Green;seqname=rock;}
[Spare]{world=lush;filename=green;seqname=oak;}
[Wreck]{world=all worlds;category=arm_corpses;object=Tank;}
";

    /// A made up game: `one` and `two` have the oak, and `two` the rock.
    fn game(tag: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        for folder in ["features/a", "anims", "objects3d"] {
            std::fs::create_dir_all(dir.join("game").join(folder)).unwrap();
        }
        put(&dir, "features/a/plants.tdf", DEFS);
        put(
            &dir,
            "anims/GREEN.GAF",
            gaf(&[("oak", 200), ("oakshad", 0), ("rock", 90)]),
        );
        put(&dir, "objects3d/tank.3do", [0]);
        let map = |names: &[&str], at: &[(usize, usize, u16)]| {
            with_features(tnt(16, |_, _| 0), 32, names, at)
        };
        put(
            &dir,
            "maps/one.tnt",
            map(&["OAK", "wreck"], &[(3, 3, 0), (9, 9, 0), (12, 3, 1)]),
        );
        put(&dir, "maps/one.ota", "[GlobalHeader]{planet=Lush;}");
        put(
            &dir,
            "maps/two.tnt",
            map(
                &["rock", "oak", "nothing", "spare"],
                &[(3, 3, 0), (9, 9, 1), (6, 6, 2)],
            ),
        );
        put(&dir, "maps/two.ota", "[GlobalHeader]{planet=;}");
        dir
    }

    fn named<'a>(survey: &'a Survey, name: &str) -> &'a Used {
        let mut found = survey.features.iter();
        found.find(|used| used.feature.name == name).unwrap()
    }

    #[test]
    fn a_shared_feature_is_counted_on_both_maps() {
        let dir = game("catalogue");
        let survey = survey(&dir.join("game")).unwrap();
        assert_eq!(survey.unread, Vec::<String>::new());
        // `spare` is in a map's list and is placed on none.
        let names: Vec<_> = survey
            .features
            .iter()
            .map(|used| used.feature.name.as_str())
            .collect();
        assert_eq!(names, ["oak", "rock", "wreck"]);
        let once = Count { maps: 1, placed: 1 };
        assert_eq!(survey.undefined, BTreeMap::from([("nothing".into(), once)]));

        // The map with no planet has a rock from Mars. It has an oak from a
        // lush world as well, and the later name wins a tie.
        let oak = named(&survey, "oak");
        assert_eq!(oak.total(), Count { maps: 2, placed: 3 });
        let twice = Count { maps: 1, placed: 2 };
        assert_eq!(
            oak.worlds,
            BTreeMap::from([("lush".into(), twice), ("red planet".into(), once)])
        );
        assert_eq!(oak.main_world(), "lush");
        assert_eq!(oak.feature.def.tdf, "features/a/plants.tdf");
        assert_eq!(oak.feature.def.footprint, (2, 1));
        assert_eq!(oak.feature.look.gaf, "anims/green.gaf");
        let picture = oak.feature.picture().unwrap();
        assert_eq!((picture.width, picture.height), (4, 2));
        assert_eq!(picture.pixels[1], Some(200));
        assert_eq!(oak.feature.shadow().unwrap().pixels[1], Some(0));

        // TA reads the line after a value with no semicolon as part of it.
        let rock = named(&survey, "rock");
        assert_eq!(rock.feature.def.height, 9);
        assert!(!rock.feature.def.blocking);
        assert_eq!(rock.feature.look.shadow, []);

        let wreck = &named(&survey, "wreck").feature;
        assert_eq!(wreck.kind, Kind::Wreck);
        assert_eq!(wreck.look.model, "objects3d/tank.3do");
        assert_eq!((wreck.picture(), wreck.shape()), (None, None));
        assert_eq!(wreck.look.problems, Vec::<String>::new());
    }

    #[test]
    fn a_table_and_a_sheet_for_each_world_are_written() {
        let dir = game("sheets");
        let out = dir.join("out");
        sheets::write(&dir.join("game"), &out).unwrap();
        let table = std::fs::read_to_string(out.join("catalogue.csv")).unwrap();
        let rows: Vec<Vec<&str>> = table.lines().map(|row| row.split(',').collect()).collect();
        assert_eq!(rows.len(), 4);
        let of = |row: usize, column: &str| {
            let at = rows[0].iter().position(|name| *name == column).unwrap();
            rows[row][at]
        };
        assert_eq!(of(1, "name"), "oak");
        assert_eq!((of(1, "maps"), of(1, "placed")), ("2", "3"));
        assert_eq!(of(1, "placed_on_maps_of"), "lush 2 on 1; red planet 1 on 1");
        assert_eq!(
            (of(1, "gaf"), of(1, "sequence")),
            ("anims/green.gaf", "Oak")
        );
        assert_eq!(of(1, "sheet_row_and_column"), "lush 1:1; red planet 1:1");
        assert_eq!(of(3, "model"), "objects3d/tank.3do");

        let open = |path: &str| image::open(out.join(path)).unwrap().into_rgba8();
        assert_eq!(
            open("pictures/oak.png").get_pixel(1, 0).0,
            [200, 200, 200, 255]
        );
        assert_eq!(
            open("pictures/oak.shadow.png").get_pixel(1, 0).0,
            [0, 0, 0, 128]
        );
        assert_eq!(open("lush.png").get_pixel(9, 8).0, [200, 200, 200, 255]);
        let page = std::fs::read_to_string(out.join("lush.html")).unwrap();
        assert!(page.contains("drawn/oak.png") && page.contains("objects3d/tank.3do"));
        assert!(!page.contains("rock"));
    }

    #[test]
    fn a_picture_that_is_missing_leaves_a_gap() {
        let dir = game("gaps");
        let install = open(&dir.join("game")).unwrap();
        let files = Files {
            install: &install,
            mission: None,
        };
        let mut defs = feature_defs(&files).unwrap();
        defs.get_mut("oak").unwrap().filename = "gone".to_string();
        defs.get_mut("rock").unwrap().seqname = "gone".to_string();
        let found = describe(&files, &defs, ["Oak", "rock", "never", "spare"]);
        let names: Vec<_> = found.iter().map(|one| one.name.as_str()).collect();
        assert_eq!(names, ["oak", "rock", "spare"]);
        assert_eq!(found[0].look.problems, ["no anims/gone.gaf"]);
        assert_eq!(found[1].look.problems, ["no sequence \"gone\""]);
        assert_eq!((found[0].picture(), found[1].picture()), (None, None));
        assert!(found[2].picture().is_some());
    }

    /// A feature with a picture that is filled where `fill` says.
    fn drawn(
        size: (usize, usize),
        anchor: (i32, i32),
        colour: u8,
        fill: impl Fn(f64, f64) -> bool,
    ) -> Used {
        let dir = game(&format!("drawn-{size:?}-{anchor:?}-{colour}"));
        let install = open(&dir.join("game")).unwrap();
        let files = Files {
            install: &install,
            mission: None,
        };
        let defs = feature_defs(&files).unwrap();
        let mut feature = describe(&files, &defs, ["oak"]).remove(0);
        let pixels = (0..size.0 * size.1)
            .map(|at| {
                let x = (at % size.0) as f64 / size.0 as f64;
                let y = (at / size.0) as f64 / size.1 as f64;
                fill(x, y).then_some(colour)
            })
            .collect();
        feature.look.picture = vec![Some(Frame {
            width: size.0,
            height: size.1,
            anchor,
            pixels,
        })];
        Used {
            feature,
            worlds: BTreeMap::new(),
        }
    }

    #[test]
    fn a_shape_comes_from_the_definition_and_the_anchor() {
        let shape = |anchor, blocking, height| {
            let mut used = drawn((10, 100), (5, anchor), 1, |_, _| true);
            used.feature.def.blocking = blocking;
            used.feature.def.height = height;
            used.feature.shape()
        };
        assert_eq!(shape(95, false, 1), Some(Shape::Flat));
        assert_eq!(shape(80, false, 2), Some(Shape::Upright));
        assert_eq!(shape(80, true, 0), Some(Shape::Upright));
        assert_eq!(shape(79, true, 0), Some(Shape::Solid));
    }

    #[test]
    fn one_thing_in_another_colour_or_size_is_a_group() {
        let slope = |x: f64, y: f64| x <= y;
        let all = |_, _| true;
        let features = [
            drawn((64, 64), (0, 0), 1, slope),
            drawn((64, 64), (0, 0), 1, slope),
            drawn((64, 64), (0, 0), 2, slope),
            drawn((128, 128), (0, 0), 1, slope),
            drawn((64, 64), (0, 0), 3, all),
            drawn((128, 64), (0, 0), 3, all),
        ];
        let firsts = [0, 0, 2, 3, 4, 5].map(Some);
        assert_eq!(same_pictures(&features), firsts);
        assert_eq!(groups(&features), [0, 0, 0, 0, 4, 5].map(Some));
    }

    /// Writes the catalogue of the game in `COILBOX_TA_INSTALL` or
    /// `COILBOX_TAK_INSTALL` to `COILBOX_TA_CATALOGUE_OUT`, and prints its
    /// totals.
    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL or COILBOX_TAK_INSTALL, a game folder, and COILBOX_TA_CATALOGUE_OUT, a folder to write to"]
    fn writes_the_catalogue_of_a_real_install() {
        let game = std::env::var("COILBOX_TA_INSTALL")
            .or_else(|_| std::env::var("COILBOX_TAK_INSTALL"))
            .unwrap();
        let out = sheets::out_folder();
        let started = std::time::Instant::now();
        let survey = sheets::write(Path::new(&game), &out).unwrap();
        println!("{} in {:?}", out.display(), started.elapsed());
        println!("unread: {:?}", survey.unread);
        println!("undefined: {:?}", survey.undefined);
        let total = |what: &str, keep: &dyn Fn(&Used) -> bool| {
            let kept: Vec<_> = survey.features.iter().filter(|used| keep(used)).collect();
            let placed: usize = kept.iter().map(|used| used.total().placed).sum();
            println!("{what}: {} types, {placed} placed", kept.len());
        };
        total("all", &|_| true);
        for kind in [
            Kind::Deposit,
            Kind::Vent,
            Kind::Stone,
            Kind::Wreck,
            Kind::Building,
            Kind::Scenery,
        ] {
            total(&format!("{kind:?}"), &|used| used.feature.kind == kind);
        }
        let own =
            |used: &Used| !matches!(used.feature.kind, Kind::Deposit | Kind::Vent | Kind::Stone);
        total("not a deposit, vent or stone", &own);
        total("  pictures", &|used| {
            own(used) && used.feature.picture().is_some()
        });
        for shape in [Shape::Flat, Shape::Upright, Shape::Solid] {
            total(&format!("    {shape:?}"), &|used| {
                own(used) && used.feature.shape() == Some(shape)
            });
        }
        total("  shadows", &|used| {
            own(used) && used.feature.shadow().is_some()
        });
        total("  models", &|used| {
            own(used) && !used.feature.look.model.is_empty()
        });
        total("  more than one frame", &|used| {
            own(used) && used.feature.look.picture.len() > 1
        });
        total("  on more than one world", &|used| {
            own(used) && used.worlds.len() > 1
        });
        for used in &survey.features {
            for problem in &used.feature.look.problems {
                println!("problem: {}: {problem}", used.feature.name);
            }
        }
        let scenery: Vec<Used> = survey
            .features
            .iter()
            .filter(|used| own(used))
            .cloned()
            .collect();
        let count = |firsts: Vec<Option<usize>>| {
            let firsts = firsts.into_iter().enumerate();
            firsts.filter(|(at, first)| *first == Some(*at)).count()
        };
        println!("{} different pictures", count(same_pictures(&scenery)));
        println!("{} groups", count(groups(&scenery)));
        for (world, maps) in &survey.worlds {
            let here: Vec<_> = scenery
                .iter()
                .filter_map(|used| used.worlds.get(world))
                .collect();
            let placed: usize = here.iter().map(|count| count.placed).sum();
            println!(
                "{world}: {maps} maps, {} types, {placed} placed",
                here.len()
            );
        }
    }
}
