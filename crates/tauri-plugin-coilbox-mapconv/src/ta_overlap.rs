//! Which features Total Annihilation puts on a map (#6578, #6596).
//!
//! The map's `.tnt` and the section of its `.ota` that a match plays can both list
//! features, and their footprints can overlap. TA goes over the cells of the `.tnt` from
//! the north west, row by row, and puts each feature down as it comes to it. One that
//! is a picture takes the place of the pictures already under its footprint, even if it
//! then meets one that cannot be destroyed, such as a metal deposit or kelp. It is
//! not put down there, and nothing is put down on void. A feature that is a model, such as
//! a dragon's tooth or a wreck, obeys that too, but takes up no cells itself: nothing
//! removes it, and it is in the way of nothing.
//!
//! Then come those of the `.ota`, in the order it lists them. They follow the same rules,
//! but here models take up their cells as pictures do, those of the `.tnt` too.
//!
//! Found by drawing 133 made up groups in Open Annihilation.

use std::collections::HashMap;

use coilbox_ta::{Feature, Ground, Map};
use coilbox_tdf::Document;

use crate::ta_place::{listed, FeatureDef};

/// The features on each cell, by the cell the map lists each in.
type Covered<'a> = Vec<Vec<(usize, &'a FeatureDef)>>;

/// Adds the features of the map's `.ota` to `map`, and takes those out that TA would not
/// show. TA: Kingdoms has not been checked, so its maps keep what they have.
pub fn settle(map: &mut Map, defs: &HashMap<String, FeatureDef>, ota: Option<&Document>) {
    if matches!(map.ground, Ground::Pictures(_)) {
        return;
    }
    let named: Vec<Option<&FeatureDef>> = map
        .feature_names
        .iter()
        .map(|name| defs.get(&name.to_ascii_lowercase()))
        .collect();
    let mut covered: Covered = vec![Vec::new(); map.features.len()];
    let mut models = Vec::new();
    for at in 0..map.features.len() {
        let Feature::Named(number) = map.features[at] else {
            continue;
        };
        let Some(Some(def)) = named.get(usize::from(number)) else {
            continue;
        };
        if !clear(map, &mut covered, def, at) {
            map.features[at] = Feature::None;
        } else if def.object.is_empty() {
            cover(map, &mut covered, def, at);
        } else {
            models.push((at, *def));
        }
    }

    for (at, def) in models {
        cover(map, &mut covered, def, at);
    }
    for (name, x, y) in ota.map(listed).unwrap_or_default() {
        let name = name.to_ascii_lowercase();
        let Some(def) = defs.get(&name) else {
            continue;
        };
        let Some(at) = corner(map, def, x, y) else {
            continue;
        };
        if clear(map, &mut covered, def, at) {
            if let Some(number) = number(map, &name) {
                map.features[at] = Feature::Named(number);
                cover(map, &mut covered, def, at);
            }
        }
    }
}

/// Takes what can be destroyed off the cells of a feature at `at`, up to the first that
/// cannot. Whether there was none.
fn clear(map: &mut Map, covered: &mut Covered, def: &FeatureDef, at: usize) -> bool {
    for cell in footprint(map, def, at) {
        if map.features[cell] == Feature::Void {
            return false;
        }
        while let Some(&(other, under)) = covered[cell].last() {
            if under.indestructible {
                return false;
            }
            map.features[other] = Feature::None;
            for cell in footprint(map, under, other) {
                covered[cell].retain(|(of, _)| *of != other);
            }
        }
    }
    true
}

fn cover<'a>(map: &Map, covered: &mut Covered<'a>, def: &'a FeatureDef, at: usize) {
    for cell in footprint(map, def, at) {
        covered[cell].push((at, def));
    }
}

/// The north west cell of a feature that the `.ota` puts at `x`, `y`. That is the cell it
/// gives, but a model has its middle there.
fn corner(map: &Map, def: &FeatureDef, x: usize, y: usize) -> Option<usize> {
    let half = |side: usize| if def.object.is_empty() { 0 } else { side / 2 };
    let (x, y) = (
        x.checked_sub(half(def.footprint.0))?,
        y.checked_sub(half(def.footprint.1))?,
    );
    (x < map.width && y < map.height).then_some(y * map.width + x)
}

/// The place of `name` in the map's names, where it is added if it is new.
fn number(map: &mut Map, name: &str) -> Option<u16> {
    let names = &mut map.feature_names;
    let at = names
        .iter()
        .position(|known| known.eq_ignore_ascii_case(name))
        .unwrap_or_else(|| {
            names.push(name.to_string());
            names.len() - 1
        });
    u16::try_from(at).ok()
}

/// The cells of the map that a feature whose north west cell is `at` covers.
fn footprint(map: &Map, def: &FeatureDef, at: usize) -> Vec<usize> {
    let (x, y) = (at % map.width, at / map.width);
    let across = x..(x + def.footprint.0).min(map.width);
    let down = y..(y + def.footprint.1).min(map.height);
    down.flat_map(|y| across.clone().map(move |x| y * map.width + x))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ta_import::tests::{tnt, with_features};
    use crate::ta_place::define;
    use coilbox_ta::PictureGrid;

    const DEFS: &str = "
[rock]{footprintx=2;footprintz=2;filename=rocks;}
[tree]{footprintx=1;footprintz=1;filename=trees;}
[spire]{footprintx=4;footprintz=4;filename=lava;}
[ore]{footprintx=3;footprintz=3;filename=ore;indestructible=1;metal=86;}
[tooth]{footprintx=2;footprintz=2;object=tooth;}
";

    fn defs() -> HashMap<String, FeatureDef> {
        let mut defs = HashMap::new();
        define(&mut defs, "a.tdf", DEFS.as_bytes());
        defs
    }

    /// The features left of `at`, on a map 10 cells a side, in the order the map
    /// lists them.
    fn left(at: &[(&str, usize, usize)], kingdoms: bool) -> Vec<String> {
        let names: Vec<_> = at.iter().map(|(name, _, _)| name.to_uppercase()).collect();
        let names: Vec<_> = names.iter().map(String::as_str).collect();
        let places = at.iter().enumerate();
        let places: Vec<_> = places.map(|(n, &(_, x, y))| (x, y, n as u16)).collect();
        let mut map = Map::read(&with_features(tnt(5, |_, _| 0), 10, &names, &places)).unwrap();
        if kingdoms {
            map.ground = Ground::Pictures(PictureGrid {
                width: 5,
                height: 5,
                cells: Vec::new(),
            });
        }
        settle(&mut map, &defs(), None);
        let named = |feature: &Feature| match feature {
            Feature::Named(number) => Some(at[usize::from(*number)].0.to_string()),
            _ => None,
        };
        map.features.iter().filter_map(named).collect()
    }

    #[test]
    fn the_later_of_two_pictures_stays() {
        assert_eq!(left(&[("rock", 2, 2), ("tree", 3, 3)], false), ["tree"]);
        assert_eq!(left(&[("rock", 3, 2), ("spire", 1, 3)], false), ["spire"]);
        // Side by side, they both do.
        let apart = [("rock", 2, 2), ("rock", 4, 2), ("tree", 2, 4)];
        assert_eq!(left(&apart, false).len(), 3);
    }

    #[test]
    fn one_that_was_removed_is_in_the_way_of_nothing() {
        // The spire takes the rock's place, and the tree the spire's.
        let chain = [("rock", 0, 0), ("spire", 1, 1), ("tree", 4, 4)];
        assert_eq!(left(&chain, false), ["tree"]);
        // The ore keeps the spire off, so the tree has nothing to remove.
        let kept = [("ore", 0, 0), ("spire", 1, 1), ("tree", 4, 4)];
        assert_eq!(left(&kept, false), ["ore", "tree"]);
    }

    #[test]
    fn nothing_is_put_on_what_cannot_be_destroyed() {
        for name in ["tree", "rock", "ore", "tooth"] {
            assert_eq!(left(&[("ore", 2, 2), (name, 4, 4)], false), ["ore"]);
        }
        // The spire comes to the rock first here, and removes it.
        let rock_first = [("ore", 4, 1), ("rock", 2, 2), ("spire", 2, 3)];
        assert_eq!(left(&rock_first, false), ["ore"]);
        let ore_first = [("ore", 2, 1), ("rock", 5, 2), ("spire", 2, 3)];
        assert_eq!(left(&ore_first, false), ["ore", "rock"]);
    }

    #[test]
    fn a_model_is_not_removed_and_removes_what_is_under_it() {
        assert_eq!(
            left(&[("tooth", 2, 2), ("rock", 3, 3), ("tooth", 4, 4)], false),
            ["tooth", "tooth"]
        );
        assert_eq!(
            left(&[("tooth", 2, 2), ("ore", 3, 3)], false),
            ["tooth", "ore"]
        );
    }

    #[test]
    fn a_map_of_kingdoms_keeps_them_all() {
        assert_eq!(left(&[("rock", 2, 2), ("tree", 3, 3)], true).len(), 2);
    }

    type At<'a> = &'a [(&'a str, usize, usize)];

    /// What stands on a map 10 cells a side whose `.tnt` lists `tnt` and whose `.ota`
    /// lists `ota`, each with its north west cell, from the north west. `void` is void.
    fn both(tnt_at: At, ota: At, void: &[(usize, usize)]) -> Vec<(String, usize, usize)> {
        let names: Vec<_> = tnt_at.iter().map(|(name, _, _)| *name).collect();
        let places = tnt_at.iter().enumerate();
        let places: Vec<_> = places.map(|(n, &(_, x, y))| (x, y, n as u16)).collect();
        let mut map = Map::read(&with_features(tnt(5, |_, _| 0), 10, &names, &places)).unwrap();
        for &(x, y) in void {
            map.features[y * 10 + x] = Feature::Void;
        }
        let list: String = ota
            .iter()
            .enumerate()
            .map(|(n, (name, x, y))| {
                // From 12 down, so that they are not in the order of their names.
                let n = 12 - n;
                format!("[feature{n}]{{Featurename={name};XPos={x};ZPos={y};}}")
            })
            .collect();
        let start = "[specials]{[special0]{specialwhat=StartPos1;XPos=1;ZPos=1;}}";
        let ota =
            format!("[GlobalHeader]{{[Schema 0]{{Type=Network 1;[features]{{{list}}}{start}}}}}");
        settle(&mut map, &defs(), Some(&coilbox_tdf::parse(&ota).unwrap()));
        let found = map.features.iter().enumerate();
        found
            .filter_map(|(at, feature)| match *feature {
                Feature::Named(n) => Some((
                    map.feature_names[usize::from(n)].to_lowercase(),
                    at % 10,
                    at / 10,
                )),
                _ => None,
            })
            .collect()
    }

    fn at(found: At) -> Vec<(String, usize, usize)> {
        let owned = found.iter();
        owned.map(|&(name, x, y)| (name.into(), x, y)).collect()
    }

    #[test]
    fn those_of_the_ota_come_last_in_the_order_it_lists_them() {
        let (rock, tree) = (("rock", 2, 2), ("Tree", 3, 3));
        assert_eq!(both(&[tree], &[rock], &[]), at(&[rock]));
        assert_eq!(both(&[], &[tree, rock], &[]), at(&[rock]));
        assert_eq!(both(&[], &[rock, tree], &[]), at(&[("tree", 3, 3)]));
        assert_eq!(
            both(&[("ore", 4, 4)], &[("ore", 2, 2), ("ore", 7, 4)], &[]),
            at(&[("ore", 4, 4), ("ore", 7, 4)])
        );
        assert_eq!(both(&[rock], &[("unknown", 2, 2)], &[]), at(&[rock]));
    }

    #[test]
    fn the_ota_gives_the_middle_of_a_model() {
        // It covers the cells 3 and 4.
        let trees = [("tree", 3, 3), ("tree", 5, 5)];
        assert_eq!(
            both(&trees, &[("tooth", 4, 4)], &[]),
            at(&[("tooth", 3, 3), ("tree", 5, 5)])
        );
        assert_eq!(both(&[("ore", 3, 3)], &[("tooth", 6, 6)], &[]).len(), 1);
        assert_eq!(both(&[("ore", 3, 3)], &[("tooth", 7, 7)], &[]).len(), 2);
        // Off the map.
        assert_eq!(both(&[], &[("tooth", 0, 3), ("tree", 10, 3)], &[]), []);
    }

    #[test]
    fn those_of_the_ota_remove_models_too() {
        let tooth = [("tooth", 3, 3)];
        assert_eq!(both(&tooth, &[("rock", 4, 4)], &[]), at(&[("rock", 4, 4)]));
        assert_eq!(
            both(&tooth, &[("tooth", 5, 5)], &[]),
            at(&[("tooth", 4, 4)])
        );
        assert_eq!(
            both(&[], &[("tooth", 4, 4), ("tree", 4, 4)], &[]),
            at(&[("tree", 4, 4)])
        );
    }

    #[test]
    fn nothing_stands_on_void() {
        for name in ["rock", "tooth"] {
            assert_eq!(both(&[(name, 3, 3)], &[], &[(4, 4)]), []);
            assert_eq!(both(&[], &[(name, 4, 4)], &[(4, 4)]), []);
        }
        assert_eq!(both(&[], &[("tooth", 4, 4)], &[(5, 5)]).len(), 1);
    }

    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL"]
    fn the_metal_of_lava_run_is_in_both_files() {
        let folder = std::env::var("COILBOX_TA_INSTALL").unwrap();
        let install = coilbox_ta::Install::open(std::path::Path::new(&folder)).unwrap();
        let files = coilbox_ta::Files {
            install: &install,
            mission: None,
        };
        let defs = crate::ta_place::feature_defs(&files).unwrap();
        let path = "maps/Lava Run.tnt";
        let ota = crate::ta_import::ota(&files, path);
        let read = Map::read(&crate::ta_import::read(&files, path).unwrap()).unwrap();
        let deposits = |ota: Option<&Document>| {
            let mut map = read.clone();
            settle(&mut map, &defs, ota);
            let named = map.features.iter().filter_map(|feature| match feature {
                Feature::Named(n) => Some(&map.feature_names[usize::from(*n)]),
                _ => None,
            });
            named
                .filter(|name| defs[&name.to_lowercase()].deposit().is_some())
                .count()
        };
        assert_eq!((deposits(None), deposits(ota.as_ref())), (34, 65));
    }
}
