//! Which cell of its picture a material with `cells` shows at a place (issue #7452). Such a
//! picture is a grid of 16 by 16 cells, so that a floor of metal plates does not repeat.
//!
//! The rule is whole numbers only, so that `src/mapconv/materialCells.ts` picks the same cell
//! for the 3D view. That says how it works, and `shared/ground-materials.json` tests both.

/// The cells along each side of a picture. There are 16 states of 16 designs, so a material
/// cannot have another number.
pub const CELLS: u32 = 16;

/// A corner above this is rusty.
const LIMIT: i32 = 32_500;

/// Not the one of `splat.rs`.
fn hash(x: i32, y: i32, seed: u32) -> u32 {
    let mut n = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ seed.wrapping_mul(0xcb1a_b31f);
    n = (n ^ (n >> 16)).wrapping_mul(0x85eb_ca6b);
    n = (n ^ (n >> 13)).wrapping_mul(0xc2b2_ae35);
    n ^ (n >> 16)
}

/// Values from 0 to 255 at every `1 << bits` corners, and what lies between them times the
/// square of that. It is for the corners of a cell, in the order north west, north east, south
/// west and south east. All four lie between the same values.
fn noise(x: i32, y: i32, bits: u32, seed: u32) -> [i32; 4] {
    let side = 1 << bits;
    let (column, row) = (x >> bits, y >> bits);
    let (east, south) = (x & (side - 1), y & (side - 1));
    let value = |across, down| (hash(column + across, row + down, seed) >> 24) as i32;
    let (north_west, north_east) = (value(0, 0), value(1, 0));
    let (south_west, south_east) = (value(0, 1), value(1, 1));
    [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(across, down)| {
        let (east, south) = (east + across, south + down);
        let north = north_west * (side - east) + north_east * east;
        let below = south_west * (side - east) + south_east * east;
        north * (side - south) + below * south
    })
}

/// The number of the cell in the picture that the cell at a column and a row of the ground
/// shows, counted along its rows from the north west. A row is a state, with a bit for each
/// corner that is rusty, and a column is a design.
pub fn cell_at(x: i32, y: i32) -> u32 {
    let (large, small) = (noise(x, y, 3, 1507), noise(x, y, 2, 1508));
    let state = (0..4).fold(0, |state, n| {
        state | (u32::from(large[n] * 2 + small[n] * 4 > LIMIT) << n)
    });
    state * CELLS + (hash(x, y, 3) >> 28)
}

#[cfg(test)]
mod tests;
