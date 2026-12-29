//! The ground detail that tiles carry of their own, in the splat distribution of the map
//! (issue #7385).

use image::{Rgba, RgbaImage};

use super::*;
use crate::splat::quantise;
use crate::tile_blend::Point;

/// The elmos to a pixel of a distribution, along each side.
const PIXEL: u32 = 8;
/// The pixels of a side of a square.
const SIDE: usize = SQUARE / PIXEL as usize;

/// What a square has round its edge: the mean of 2 pixels along it by 1 deep, which are the
/// same places as those of a tile's colours.
type Weights = Edge<4, { SIDE / 2 }>;

/// Stands for every tile that carries no distribution. They all show the land's, so they are
/// one tile here, and nothing is blended between two of them.
const PLAIN: usize = usize::MAX;

/// Lays the distributions of the tiles in `picture`, that of the whole map, wherever they
/// show, and blends their joins. Without any it is left as it is.
///
/// # Errors
///
/// Names a tile that cannot be used.
pub(crate) fn lay_details(placed: &Placed, picture: &mut RgbaImage) -> Result<(), String> {
    if placed.tiles.is_empty() {
        return Ok(());
    }
    placed.check()?;
    let sets = read_sets(Path::new(&placed.folder), &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let size = (picture.width() * PIXEL, picture.height() * PIXEL);
    let land = Land::new(&found, size)?;
    let carries = |tile: usize| found[tile].tile.distribution.is_some();
    let mut any = false;
    for shown in land.shown.values().filter(|shown| carries(shown[0].placed)) {
        any = true;
        let Found {
            placed, set, tile, ..
        } = &found[shown[0].placed];
        let mut stored = Vec::new();
        set.rows(tile, Part::Distribution, |_, row| {
            stored.extend_from_slice(row.as_chunks::<4>().0);
            Ok(())
        })
        .map_err(|e| placed.fail(e))?;
        let across = (tile.size_x / PIXEL) as usize;
        for square in shown {
            for place in places() {
                let (x, z) = square.way.on_tile(place, (SIDE - 1, SIDE - 1));
                let row = square.on_tile.1 * SIDE + z;
                let pixel = stored[row * across + square.on_tile.0 * SIDE + x];
                *pixel_of(picture, square.on_map, place) = Rgba(pixel);
            }
        }
    }
    if any && placed.blend > 0 {
        blend(picture, land.owners, placed.blend, carries);
    }
    Ok(())
}

/// The columns and rows of the pixels of a square.
fn places() -> impl Iterator<Item = (usize, usize)> {
    (0..SIDE).flat_map(|z| (0..SIDE).map(move |x| (x, z)))
}

/// The pixel at a place in the square `on_map`.
fn pixel_of(
    picture: &mut RgbaImage,
    on_map: (usize, usize),
    (x, z): (usize, usize),
) -> &mut Rgba<u8> {
    picture.get_pixel_mut((on_map.0 * SIDE + x) as u32, (on_map.1 * SIDE + z) as u32)
}

/// Blends the joins of tiles over `width` elmos.
fn blend(picture: &mut RgbaImage, mut owners: Owners, width: u32, carries: impl Fn(usize) -> bool) {
    for tile in owners.squares.iter_mut().flatten() {
        if !carries(*tile) {
            *tile = PLAIN;
        }
    }
    let squares = || (0..owners.down).flat_map(|z| (0..owners.across).map(move |x| (x, z)));
    // All of them before any square is blended.
    let edges: Vec<Option<Weights>> = squares()
        .map(|(x, z)| owners.at(x, z).map(|_| weights(picture, (x, z))))
        .collect();
    let middles: Vec<f64> = (0..SIDE)
        .map(|n| (n as f64 + 0.5) * f64::from(PIXEL))
        .collect();
    for on_map in squares() {
        let around = owners.around(on_map, &edges);
        let Some(amounts) = Amounts::new(&around, width, Keep::Nothing, &middles) else {
            continue;
        };
        for (x, z) in places() {
            let pixel = pixel_of(picture, on_map, (x, z));
            pixel.0 = added(pixel.0, amounts.at(x, z));
        }
    }
}

/// What the square `on_map` has round its edge.
fn weights(picture: &RgbaImage, on_map: (usize, usize)) -> Weights {
    let first = (on_map.0 * SIDE, on_map.1 * SIDE);
    let mean = |columns: Range<usize>, rows: Range<usize>| {
        let count = (columns.len() * rows.len()) as f64;
        let mut sums = [0u32; 4];
        for (x, z) in rows.flat_map(|z| columns.clone().map(move |x| (x, z))) {
            let pixel = picture.get_pixel((first.0 + x) as u32, (first.1 + z) as u32);
            for (sum, &part) in sums.iter_mut().zip(&pixel.0) {
                *sum += u32::from(part);
            }
        }
        Point {
            own: sums.map(|sum| f64::from(sum) / count),
            inside: f64::NEG_INFINITY,
        }
    };
    let (start, end) = (|| 0..2, || SIDE - 2..SIDE);
    let along = |n: usize| n * 2..n * 2 + 2;
    Edge {
        corners: [
            mean(start(), start()),
            mean(end(), start()),
            mean(start(), end()),
            mean(end(), end()),
        ],
        sides: [
            std::array::from_fn(|n| mean(0..1, along(n))),
            std::array::from_fn(|n| mean(SIDE - 1..SIDE, along(n))),
            std::array::from_fn(|n| mean(along(n), 0..1)),
            std::array::from_fn(|n| mean(along(n), SIDE - 1..SIDE)),
        ],
    }
}

/// A pixel with `amount` added. Its channels add up to what its own and the amounts do.
///
/// A channel that would be below nothing is raised to that. The others then have to be scaled
/// down, or a join of rock and shore would add up to more than either of the two.
fn added(own: [u8; 4], amount: [f64; 4]) -> [u8; 4] {
    if amount == [0.0; 4] {
        return own;
    }
    let parts: [f64; 4] = std::array::from_fn(|n| f64::from(own[n]) + amount[n]);
    let wanted: f64 = parts.iter().sum();
    let parts = parts.map(|part| part.clamp(0.0, 255.0));
    let sum: f64 = parts.iter().sum();
    if sum <= 0.0 {
        return [0; 4];
    }
    let total = wanted.clamp(0.0, sum).round() as u32;
    quantise(parts.map(|part| part / sum), total)
}

#[cfg(test)]
mod tests;
