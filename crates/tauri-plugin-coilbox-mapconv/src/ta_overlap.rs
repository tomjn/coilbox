//! Which of the features a Total Annihilation map lists TA puts on it (#6578).
//!
//! A map can list two features whose footprints overlap. TA goes over its cells from
//! the north west, row by row, and puts each feature down as it comes to it. One that
//! is a picture takes the place of the pictures already under its footprint, even if it
//! then meets one that cannot be destroyed, such as a metal deposit or kelp. It is
//! not put down there. A feature that is a model, such as a dragon's tooth or a
//! wreck, obeys that too, but takes up no cells itself: nothing removes it, and it is in
//! the way of nothing.
//!
//! Found by drawing 63 made up groups in Open Annihilation.

use std::collections::HashMap;

use coilbox_ta::{Feature, Ground, Map};

use crate::ta_place::FeatureDef;

/// Takes the features TA would not show out of `map`. TA: Kingdoms has not been checked,
/// so its maps keep all of theirs.
pub fn keep_shown(map: &mut Map, defs: &HashMap<String, FeatureDef>) {
    if matches!(map.ground, Ground::Pictures(_)) {
        return;
    }
    let named: Vec<Option<&FeatureDef>> = map
        .feature_names
        .iter()
        .map(|name| defs.get(&name.to_ascii_lowercase()))
        .collect();
    // The picture that covers each cell, by the cell the map lists it in.
    let mut covered: Vec<Option<(usize, &FeatureDef)>> = vec![None; map.features.len()];
    for at in 0..map.features.len() {
        let Feature::Named(number) = map.features[at] else {
            continue;
        };
        let Some(Some(def)) = named.get(usize::from(number)) else {
            continue;
        };
        let cells = footprint(map, def, at);
        let mut fits = true;
        for &cell in &cells {
            let Some((other, under)) = covered[cell] else {
                continue;
            };
            if under.indestructible {
                fits = false;
                break;
            }
            map.features[other] = Feature::None;
            for cell in footprint(map, under, other) {
                covered[cell].take_if(|(of, _)| *of == other);
            }
        }
        if !fits {
            map.features[at] = Feature::None;
        } else if def.object.is_empty() {
            for cell in cells {
                covered[cell] = Some((at, def));
            }
        }
    }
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

    /// The features left of `at`, on a map 10 cells a side, in the order the map
    /// lists them.
    fn left(at: &[(&str, usize, usize)], kingdoms: bool) -> Vec<String> {
        let mut defs = HashMap::new();
        define(&mut defs, "a.tdf", DEFS.as_bytes());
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
        keep_shown(&mut map, &defs);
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
}
