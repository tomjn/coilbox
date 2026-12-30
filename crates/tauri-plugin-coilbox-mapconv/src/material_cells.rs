//! Which cell of its picture a material with `cells` shows at a place (issue #7452). Such a
//! picture is a grid of 16 by 16 cells, so that a floor of metal plates does not repeat.
//!
//! The rule is whole numbers only, so that `src/mapconv/materialCells.ts` picks the same cell
//! for the 3D view. That says how it works, and `shared/ground-materials.json` tests both.

/// The cells along each side of a picture. There are 16 states of 16 designs, so a material
/// cannot have another number.
pub const CELLS: u32 = 16;

/// Raise this when [`cell_at`] would answer another cell than before.
pub const RULE: u32 = 2;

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

/// The designs of a cell that stands alone, by the kind of its section: light, mixed or dark.
const SINGLE: [[u32; 16]; 3] = [
    [9, 9, 9, 9, 10, 10, 12, 12, 9, 9, 15, 10, 9, 14, 13, 9],
    [9, 9, 10, 10, 11, 11, 12, 12, 15, 15, 9, 10, 11, 14, 13, 9],
    [11, 11, 11, 11, 9, 12, 12, 11, 10, 10, 11, 9, 11, 15, 13, 12],
];

/// Of sixteen blocks of two by two cells, how many are one deck plate. In the others each row
/// is one long plate for so many in sixteen, or two cells that stand alone.
const DECK: [u32; 3] = [10, 5, 1];
const LONG: [u32; 3] = [7, 9, 11];

/// The deck is cut in sections by straight channels, about 8 cells apart. There is one for each
/// eighth line, 0 to 3 cells after it, by a hash. Those from north to south start and end at one
/// from west to east.
fn design_at(x: i32, y: i32) -> u32 {
    let (inside_x, inside_y) = (x & 7, y & 7);
    let channel_y = (hash(y >> 3, 0, 1601) >> 30) as i32;
    let row = (y >> 3) - i32::from(inside_y < channel_y);
    let channel_x = (hash(x >> 3, row, 1602) >> 30) as i32;
    if inside_y == channel_y {
        // The channel above ends at this one, and the one below starts at it.
        let above = (hash(x >> 3, row - 1, 1602) >> 30) as i32;
        return if inside_x == channel_x || inside_x == above {
            2
        } else {
            0
        };
    }
    if inside_x == channel_x {
        return 1;
    }
    let column = (x >> 3) - i32::from(inside_x < channel_x);
    let kind = [0, 1, 1, 2][(hash(column, row, 1603) >> 30) as usize];
    // A block that a channel goes through has cells that stand alone.
    if inside_x ^ 1 != channel_x && inside_y ^ 1 != channel_y {
        if hash(x >> 1, y >> 1, 1604) >> 28 < DECK[kind] {
            return 5 + (x & 1) as u32 + 2 * (y & 1) as u32;
        }
        if hash(x >> 1, y, 1605) >> 28 < LONG[kind] {
            return 3 + (x & 1) as u32;
        }
    }
    let single = |x: i32, y: i32| SINGLE[kind][(hash(x, y, 3) >> 28) as usize];
    let own = single(x, y);
    // Hatches, vents and open panels do not lie beside their like. At the edge of `i32` the
    // place beside it wraps, as in the other two languages.
    let is_twice =
        own >= 13 && (own == single(x.wrapping_sub(1), y) || own == single(x, y.wrapping_sub(1)));
    if is_twice {
        9
    } else {
        own
    }
}

/// The number of the cell in the picture that the cell at a column and a row of the ground
/// shows, counted along its rows from the north west. A row is a state, with a bit for each
/// corner that is rusty, and a column is a design.
pub fn cell_at(x: i32, y: i32) -> u32 {
    let (large, small) = (noise(x, y, 3, 1507), noise(x, y, 2, 1508));
    let state = (0..4).fold(0, |state, n| {
        state | (u32::from(large[n] * 2 + small[n] * 4 > LIMIT) << n)
    });
    state * CELLS + design_at(x, y)
}

#[cfg(test)]
mod tests;
