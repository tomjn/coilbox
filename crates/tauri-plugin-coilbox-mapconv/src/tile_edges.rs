//! What a tile has round each of its squares, which is what the 3D view judges its joins
//! by (issue #6446). `src/mapconv/tileFit.ts` says when two sides fit.

use std::fs;
use std::path::Path;

use coilbox_portable::write_replacing;
use serde::{Deserialize, Serialize};

use crate::tile_blend::{Colours, Heights};
use crate::tile_ground::{height_of, SQUARE};
use crate::tile_set::{OwnSet, Part, Tile, GRID};
use crate::tile_view::Fault;

/// The height samples from one side of a square to the other.
const STEP: usize = SQUARE / 8;

/// The edges of every square of a tile as it is stored, row by row from the north west.
/// The inner squares are here too, because a tile that is partly covered has joins along
/// them. Each square has its west, east, north and south side, each from the north or the
/// west.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edges {
    size_x: u32,
    size_z: u32,
    /// For each side its 17 samples, each as its height and the one just inside it, in
    /// elmos from the tile's base.
    heights: Vec<f64>,
    /// For each side the red, green and blue of its 8 means.
    colours: Vec<f64>,
}

/// `value` with `digits` after the point, so that the answer stays short.
fn rounded(value: f64, digits: i32) -> f64 {
    let scale = 10f64.powi(digits);
    (value * scale).round() / scale
}

/// The edges of `tile`, read from its pictures or from what `cache` has of them.
///
/// # Errors
///
/// Fails where one of the tile's pictures is damaged, or the cache cannot be written.
#[expect(clippy::disallowed_methods, reason = "this folder is the app's own")]
pub fn edges(set: &OwnSet, tile: &Tile, cache: &Path) -> Result<Edges, Fault> {
    let key = |part: Part| {
        let path = set.folder.join(tile.path(part));
        crate::thumb_cache_key(&path.to_string_lossy(), 0)
            .ok_or_else(|| format!("{} could not be read.", tile.path(part)))
    };
    // The range of the heights is in the set and not in the files.
    let range = format!("{:x}-{:x}", tile.lowest.to_bits(), tile.highest.to_bits());
    let name = format!(
        "{}-{}-{range}-edges.json",
        key(Part::Heights)?,
        key(Part::Picture)?
    );
    let file = cache.join(name);
    let kept = fs::read(&file).ok();
    if let Some(edges) = kept.and_then(|bytes| serde_json::from_slice(&bytes).ok()) {
        coilbox_thumb_cache::touch(&file);
        return Ok(edges);
    }
    let edges = Edges {
        size_x: tile.size_x,
        size_z: tile.size_z,
        heights: heights(set, tile).map_err(|_| Fault::Damaged(Part::Heights))?,
        colours: colours(set, tile).map_err(|_| Fault::Damaged(Part::Picture))?,
    };
    fs::create_dir_all(cache).map_err(|e| format!("Could not make the cache folder: {e}"))?;
    let bytes = serde_json::to_vec(&edges).map_err(|e| e.to_string())?;
    write_replacing(&file, &bytes)
        .map_err(|e| format!("Could not write a tile's edges to the cache: {e}"))?;
    Ok(edges)
}

fn heights(set: &OwnSet, tile: &Tile) -> Result<Vec<f64>, String> {
    let columns = tile.samples().0 as usize;
    let mut words = Vec::with_capacity(columns * tile.samples().1 as usize);
    set.rows(tile, Part::Heights, |_, row| {
        let samples = row.as_chunks::<2>().0.iter();
        words.extend(samples.map(|&pair| u16::from_be_bytes(pair)));
        Ok(())
    })?;
    let height = |x: usize, z: usize| {
        let height = height_of(words[z * columns + x], (tile.lowest, tile.highest));
        rounded(height, 3)
    };
    let mut out = Vec::new();
    for row in 0..(tile.size_z / GRID) as usize {
        for column in 0..(tile.size_x / GRID) as usize {
            let edge = Heights::read(|x, z| height(column * STEP + x, row * STEP + z));
            for side in 0..4 {
                for n in 0..=STEP {
                    let (across, down) = (column * STEP, row * STEP);
                    // The sample, and the one straight in from it.
                    let far = side % 2 * STEP;
                    let inner = if far == 0 { 1 } else { STEP - 1 };
                    let (at, inside) = if side < 2 {
                        ((far, n), (inner, n))
                    } else {
                        ((n, far), (n, inner))
                    };
                    let point = edge.at(at.0, at.1);
                    // A corner's own is in from both its sides, so ground that slopes along
                    // one of them would count as a trench.
                    let inside = match n {
                        0 | STEP => height(across + inside.0, down + inside.1),
                        _ => point.inside,
                    };
                    out.extend([point.own[0], inside]);
                }
            }
        }
    }
    Ok(out)
}

fn colours(set: &OwnSet, tile: &Tile) -> Result<Vec<f64>, String> {
    let across = (tile.size_x / GRID) as usize;
    // The squares of a row, each on its own.
    let mut band = vec![0; across * SQUARE * SQUARE * 3];
    let mut out = Vec::new();
    set.rows(tile, Part::Picture, |y, row| {
        let line = SQUARE * 3;
        let squares = band.chunks_exact_mut(SQUARE * line);
        for (square, part) in squares.zip(row.chunks_exact(line)) {
            square[y % SQUARE * line..][..line].copy_from_slice(part);
        }
        if (y + 1).is_multiple_of(SQUARE) {
            for square in band.chunks_exact(SQUARE * line) {
                for point in Colours::read(square).sides.iter().flatten() {
                    out.extend(point.own.map(|part| rounded(part, 1)));
                }
            }
        }
        Ok(())
    })?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use crate::tile_set::{self, TileSet};
    use serde_json::json;

    /// A tile of 256 by 128 elmos whose every sample and pixel is its own, as
    /// `tileFit.test.ts` makes it too.
    fn demo() -> OwnSet {
        let folder = temp_dir("tile-edges");
        let tile: Tile = serde_json::from_value(json!({
            "id": "hill", "name": "Hill", "world": "Demo", "sizeX": 256, "sizeZ": 128,
            "heights": "", "picture": "", "baseHeight": 0, "lowest": -10, "highest": 50,
        }))
        .unwrap();
        let heights: Vec<u16> = (0..33 * 17).map(|n| n * 101).collect();
        let mut set = TileSet::new("demo", "Demo");
        tile_set::add_tile(&folder, &mut set, tile, &heights, |y, row| {
            for (x, pixel) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                let y = y as usize;
                *pixel = [x, y, x + 2 * y].map(|part| (part % 256) as u8);
            }
            Ok(())
        })
        .unwrap();
        tile_set::read_tile(folder, "hill").unwrap()
    }

    /// The view has the same file, and judges it against its own reading of the tile.
    #[test]
    fn the_edges_are_those_that_the_view_expects() {
        let set = demo();
        let cache = temp_dir("tile-edges-cache");
        let tile = set.tile("hill").unwrap();
        let read = edges(&set, tile, &cache).unwrap();
        let shared = include_str!("../../../shared/tile-edges.json");
        let wanted: Edges = serde_json::from_str(shared).unwrap();
        assert_eq!(read, wanted, "{}", serde_json::to_string(&read).unwrap());
        // And once more, from the cache.
        assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
        assert_eq!(edges(&set, tile, &cache).unwrap(), wanted);
    }

    #[test]
    fn a_range_that_was_changed_is_not_answered_from_the_cache() {
        let mut set = demo();
        let cache = temp_dir("tile-edges-cache");
        let before = edges(&set, set.tile("hill").unwrap(), &cache).unwrap();
        set.set.tiles[0].highest = 100.0;
        let after = edges(&set, set.tile("hill").unwrap(), &cache).unwrap();
        assert_ne!(before, after);
    }

    #[test]
    fn a_damaged_picture_is_named() {
        for (file, part) in [
            ("hill.png", Part::Picture),
            ("hill.height.png", Part::Heights),
        ] {
            let set = demo();
            let path = set.folder.join(file);
            let bytes = fs::read(&path).unwrap();
            fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
            let cache = temp_dir("tile-edges-cache");
            let error = edges(&set, set.tile("hill").unwrap(), &cache).unwrap_err();
            assert!(
                matches!(error, Fault::Damaged(found) if found == part),
                "{error:?}"
            );
        }
    }

    /// Prints how far apart sides are in made sets, for the limits in `tileFit.ts`.
    #[test]
    #[ignore = "needs COILBOX_TILE_SETS, a folder of tile sets made from Total Annihilation"]
    fn how_far_apart_the_sides_of_made_tiles_are() {
        const HEIGHTS: usize = (STEP + 1) * 2;
        const COLOURS: usize = SQUARE / 16 * 3;
        const PAIRS: usize = 40_000;
        type Side = (f64, Vec<f64>, Vec<f64>);
        let gap = |a: &Side, b: &Side| {
            let apart = a.1.iter().zip(&b.1);
            apart.fold(0f64, |most, (x, y)| most.max((a.0 + x - b.0 - y).abs()))
        };
        let colour = |a: &Side, b: &Side| {
            let cells = a.2.as_chunks::<3>().0.iter().zip(b.2.as_chunks::<3>().0);
            let most = cells.map(|(a, b)| {
                let parts = a.iter().zip(b);
                parts.fold(0f64, |most, (a, b)| most.max((a - b).abs()))
            });
            most.sum::<f64>() / (SQUARE / 16) as f64
        };
        let is_level = |side: &Side| side.1.iter().all(|&height| height == side.1[0]);
        let shares = |name: &str, of: &[f64], limits: &[f64]| {
            let share = |&limit: &f64| {
                let under = of.iter().filter(|&&one| one < limit).count();
                let percent = 100.0 * under as f64 / of.len().max(1) as f64;
                format!("under {limit}: {percent:.0}%")
            };
            let shares: Vec<String> = limits.iter().map(share).collect();
            println!("  {name:<7} {:>6}  {}", of.len(), shares.join(", "));
        };

        let sets = std::env::var("COILBOX_TILE_SETS").unwrap();
        for folder in fs::read_dir(sets).unwrap() {
            let folder = folder.unwrap().path();
            let Ok(set) = tile_set::read(&folder) else {
                continue;
            };
            let (mut inside, mut steps) = (Vec::new(), Vec::new());
            // The west and north sides of tiles, and the east and south ones they meet.
            let mut outer: [[Vec<Side>; 2]; 2] = Default::default();
            for tile in &set.tiles {
                let own = tile_set::read_tile(folder.clone(), &tile.id).unwrap();
                let (heights, colours) =
                    (heights(&own, tile).unwrap(), colours(&own, tile).unwrap());
                let (across, down) = ((tile.size_x / GRID) as usize, (tile.size_z / GRID) as usize);
                let side = |column: usize, row: usize, side: usize| -> Side {
                    let at = (row * across + column) * 4 + side;
                    let points = heights[at * HEIGHTS..][..HEIGHTS].iter();
                    (
                        tile.base_height,
                        points.step_by(2).copied().collect(),
                        colours[at * COLOURS..][..COLOURS].to_vec(),
                    )
                };
                for row in 0..down {
                    for column in 0..across {
                        for (way, (at, size)) in
                            [(column, across), (row, down)].into_iter().enumerate()
                        {
                            let (near, far) = (way * 2, way * 2 + 1);
                            let last = side(column, row, far);
                            steps.extend(last.1.windows(3).map(|w| (w[2] - w[0]).abs()));
                            if at == 0 {
                                outer[way][0].push(side(column, row, near));
                            }
                            if at + 1 == size {
                                outer[way][1].push(last);
                            } else {
                                let next = side(column + 1 - way, row + way, near);
                                inside.push(colour(&last, &next));
                            }
                        }
                    }
                }
            }
            let mut seed = 1u64;
            let mut pick = |of: usize| {
                seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
                (seed >> 33) as usize % of
            };
            let (mut level, mut slope, mut gaps) = (Vec::new(), Vec::new(), Vec::new());
            for [near, far] in &outer {
                for _ in 0..PAIRS / 2 {
                    let (a, b) = (&far[pick(far.len())], &near[pick(near.len())]);
                    let apart = gap(a, b);
                    gaps.push(apart);
                    match is_level(a) && is_level(b) {
                        true if apart < 0.01 => level.push(colour(a, b)),
                        false if apart <= 8.0 => slope.push(colour(a, b)),
                        _ => {}
                    }
                }
            }
            println!("{}, {} tiles", set.name, set.tiles.len());
            shares("inside", &inside, &[15.0, 30.0]);
            shares("level", &level, &[15.0, 30.0]);
            shares("slope", &slope, &[15.0, 30.0]);
            shares("gaps", &gaps, &[0.01, 4.01, 16.01, 32.01]);
            steps.retain(|&step| step > 0.01);
            steps.sort_by(f64::total_cmp);
            let at = |share: usize| steps[steps.len() * share / 100];
            println!(
                "  steps that are not 0: median {:.1}, 90th {:.1}",
                at(50),
                at(90)
            );
        }
    }
}
