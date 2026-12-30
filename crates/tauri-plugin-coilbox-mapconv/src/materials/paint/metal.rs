//! The picture of Metal (issue #7452), a grid of cells for the deck of a ship that does not
//! repeat. `material_cells.rs` picks the cell for each place on the ground.
//!
//! A row is a state, which says which corners of the cell are rusty, and a column is a design.
//! The designs are cut from [`PICTURES`]. A long plate is two of them and a deck plate four, and
//! channels go on into their like, so the rule lays only those side by side that belong
//! together.

use std::thread;

use super::plates::{ground, Ground, Over, Plate, Shape, CELL, STEEL};
use super::{colour, mix, noise, Canvas, Rgb};
use crate::material_cells::CELLS;
use crate::splat::{smooth, smoothstep};

/// The pixels of a side.
pub const SIDE: usize = CELL * CELLS as usize;

/// Dull, so that red units stand out on it.
const RUST: &[Rgb] = &[
    [42.0, 31.0, 26.0],
    [72.0, 50.0, 38.0],
    [102.0, 69.0, 48.0],
    [128.0, 89.0, 61.0],
];

/// A plate as it lies in a picture: its west and north side, its width and its height, its tone,
/// what is on it and the sides that it goes on over.
type Lie = ([usize; 4], f64, Shape, Over);

/// What designs are cut from.
struct Picture {
    /// In its rows, two to a row.
    designs: &'static [usize],
    side: usize,
    /// That of the channels is 0. They have the same plates for the same things, so that a pipe
    /// is alike in every cell.
    seed: u32,
    plates: &'static [Lie],
}

#[rustfmt::skip]
const PICTURES: [Picture; 12] = {
    use Over::{None, NorthSouth, WestEast};
    use Shape::{Deck, Duct, Grate, Hatch, Lid, Long, Plain, Ribs, Tread, Vent};
    [
        // A channel with pipes from west to east.
        Picture { designs: &[0], side: 128, seed: 0, plates: &[([0, 0, 128, 40], 0.47, Plain, WestEast), ([0, 88, 128, 40], 0.47, Plain, WestEast), ([0, 40, 128, 48], 0.2, Duct, WestEast)] },
        // A walkway of grating from north to south.
        Picture { designs: &[1], side: 128, seed: 0, plates: &[([0, 0, 44, 128], 0.47, Plain, NorthSouth), ([84, 0, 44, 128], 0.47, Plain, NorthSouth), ([44, 0, 40, 128], 0.26, Grate, NorthSouth)] },
        // Where the two meet.
        Picture { designs: &[2], side: 128, seed: 0, plates: &[([0, 0, 128, 128], 0.44, Plain, None), ([0, 40, 128, 48], 0.2, Duct, WestEast), ([44, 0, 40, 128], 0.26, Grate, NorthSouth), ([26, 24, 76, 80], 0.56, Lid, None)] },
        // A long plate over two cells.
        Picture { designs: &[3, 4], side: 256, seed: 3, plates: &[([0, 0, 256, 128], 0.43, Long, None), ([0, 128, 256, 128], 0.43, Plain, None)] },
        // A deck plate over four.
        Picture { designs: &[5, 6, 7, 8], side: 256, seed: 5, plates: &[([0, 0, 256, 256], 0.6, Deck, None)] },
        // Two panels.
        Picture { designs: &[9], side: 128, seed: 9, plates: &[([0, 0, 128, 76], 0.55, Plain, None), ([0, 76, 128, 52], 0.47, Plain, None)] },
        Picture { designs: &[10], side: 128, seed: 10, plates: &[([0, 0, 128, 128], 0.5, Plain, None), ([12, 12, 104, 104], 0.48, Ribs, None)] },
        Picture { designs: &[11], side: 128, seed: 11, plates: &[([0, 0, 128, 128], 0.42, Tread, None)] },
        // A row of equal panels.
        Picture { designs: &[12], side: 128, seed: 12, plates: &[([0, 0, 128, 128], 0.26, Plain, None), ([4, 5, 57, 118], 0.52, Plain, None), ([67, 5, 57, 118], 0.44, Plain, None)] },
        Picture { designs: &[13], side: 128, seed: 13, plates: &[([0, 0, 128, 128], 0.5, Plain, None), ([16, 16, 96, 42], 0.54, Vent, None), ([16, 70, 96, 42], 0.54, Vent, None)] },
        Picture { designs: &[14], side: 128, seed: 14, plates: &[([0, 0, 128, 128], 0.47, Plain, None), ([22, 22, 84, 84], 0.56, Hatch, None)] },
        // Panels over machines, one of them open.
        Picture { designs: &[15], side: 128, seed: 15, plates: &[([0, 0, 128, 128], 0.27, Plain, None), ([5, 5, 76, 56], 0.55, Plain, None), ([87, 5, 36, 56], 0.5, Vent, None), ([5, 67, 36, 56], 0.45, Ribs, None), ([47, 67, 76, 56], 0.5, Plain, None)] },
    ]
};

impl Picture {
    fn plates(&self) -> Vec<Plate> {
        let each = self.plates.iter().zip(0..);
        each.map(|(&([x, y, width, height], tone, shape, over), at)| Plate {
            x,
            y,
            width,
            height,
            tone,
            shape,
            over,
            id: match (self.seed, over) {
                (0, Over::WestEast) if shape == Shape::Duct => 1,
                (0, Over::WestEast) => 2,
                (0, Over::NorthSouth) if shape == Shape::Grate => 3,
                (0, Over::NorthSouth) => 4,
                (0, Over::None) => 5 + at,
                (seed, _) => seed * 16 + at,
            },
            level: match shape {
                Shape::Duct | Shape::Grate | Shape::Vent => -1,
                _ => (at > 0).into(),
            },
        })
        .collect()
    }

    fn paint(&self) -> Painted {
        let &Self { side, seed, .. } = self;
        let plates = self.plates();
        let noises = |cells: usize, seed| {
            let place = |n: usize| (n as f64 + 0.5) / side as f64;
            let cells = (cells * side / CELL) as i64;
            let all = (0..side * side).map(|n| (place(n % side), place(n / side)));
            all.map(|(u, v)| noise(u, v, cells, 5, seed)).collect()
        };
        Painted {
            ground: ground(&plates, side, seed, STEEL, false),
            plates,
            side,
            blot: noises(5, 2000 + seed),
            flakes: noises(9, 3000 + seed),
        }
    }
}

/// A picture with all that its rust needs to know.
struct Painted {
    ground: Ground,
    plates: Vec<Plate>,
    side: usize,
    blot: Vec<f64>,
    flakes: Vec<f64>,
}

/// How rusty a plate is in a cell.
struct Rusty {
    /// In its middle.
    middle: f64,
    /// For the west, east, north and south side of the cell that it goes on over, whether the
    /// two corners there are rusty, the north or west one first.
    over: [Option<(f64, f64)>; 4],
    ragged: f64,
}

impl Painted {
    /// The number of the pixel of the picture that is the pixel `n` of the cell at `cell`.
    fn pixel(&self, (left, top): (usize, usize), n: usize) -> usize {
        (n / CELL + top) * self.side + n % CELL + left
    }

    /// How much there is on each pixel of a cell in a state, from 0 to 1. `cell` is where it lies
    /// in the picture.
    ///
    /// Most plates are rusty as a whole or not at all, by how rusty the middle of the plate is
    /// and a number of its own. One that goes on over a side of the cell has to be as the next
    /// cell has it there, and that knows only the two corners of the side. So it goes over from
    /// the one to the other inside the cell, with a ragged edge, and so does one plate in a few.
    fn rust(&self, state: usize, cell: (usize, usize)) -> Vec<f64> {
        if state == 0 {
            return vec![0.0; CELL * CELL];
        }
        let corner = |n: usize| ((state >> n) & 1) as f64;
        let plates = self.plates.iter();
        let plates: Vec<_> = plates.map(|one| self.rusty(one, cell, corner)).collect();
        let at = |n: usize| {
            let (x, y) = (n % CELL, n / CELL);
            let pixel = self.pixel(cell, n);
            let one = &plates[self.ground.top[pixel]];
            let (mut much, mut rough) = (one.middle, one.ragged);
            let far = [x, CELL - 1 - x, y, CELL - 1 - y];
            let share = |side: usize| match one.over[side] {
                Some(_) => 1.0 - smoothstep(0.0, 60.0, far[side] as f64),
                None => 0.0,
            };
            let shares = [0, 1, 2, 3].map(share);
            for (side, corners) in one.over.iter().enumerate() {
                let Some((first, last)) = *corners else {
                    continue;
                };
                let share = shares[side];
                // Where it goes over two sides, the corner between them counts, as all four
                // cells share that. So each side is alike from both.
                let (to_first, to_last) = if side < 2 {
                    (shares[2], shares[3])
                } else {
                    (shares[0], shares[1])
                };
                let middle = (first + last) / 2.0;
                let corners = middle + (first - middle) * to_first + (last - middle) * to_last;
                much += (corners - 0.1 - much) * share;
                // At the side itself all is by the corners and the noise that the cells share.
                rough = rough * (1.0 - share) + 0.9 * 4.0 * share * (1.0 - share) + 0.06 * share;
            }
            smoothstep(0.0, 0.14, much - 0.5 + rough * self.blot[pixel])
        };
        (0..CELL * CELL).map(at).collect()
    }

    fn rusty(&self, plate: &Plate, cell: (usize, usize), corner: impl Fn(usize) -> f64) -> Rusty {
        let near = |u: f64, v: f64| {
            let (fx, fy) = (smooth(u.clamp(0.0, 1.0)), smooth(v.clamp(0.0, 1.0)));
            let north = corner(0) + (corner(1) - corner(0)) * fx;
            let south = corner(2) + (corner(3) - corner(2)) * fx;
            north + (south - north) * fy
        };
        // Where it starts and ends in the cell, and whether it goes on over the two sides there.
        let along = |from: usize, size: usize, cell: usize, is_over: bool| {
            let (from, to) = (
                from as f64 - cell as f64,
                (from + size) as f64 - cell as f64,
            );
            let side = CELL as f64;
            let middle = (from.max(0.0) + to.min(side)) / 2.0 / side;
            let before = from < 0.0 || (cell == 0 && is_over);
            let after = to > side || (cell + CELL == self.side && is_over);
            (middle, before, after)
        };
        let (u, west, east) = along(plate.x, plate.width, cell.0, plate.over == Over::WestEast);
        let (v, north, south) = along(
            plate.y,
            plate.height,
            cell.1,
            plate.over == Over::NorthSouth,
        );
        let is_clean = plate.own(2, 45) < 0.16;
        let own = 0.5 * (plate.own(1, 45) - 0.5) - if is_clean { 0.7 } else { 0.0 };
        let goes = |is: bool, first, last| is.then(|| (corner(first), corner(last)));
        Rusty {
            middle: near(u, v) + own,
            over: [
                goes(west, 0, 2),
                goes(east, 1, 3),
                goes(north, 0, 1),
                goes(south, 2, 3),
            ],
            ragged: if plate.own(3, 45) < 0.2 { 0.9 } else { 0.06 },
        }
    }

    /// The bytes of a cell: its ground with the rust of a state on it.
    fn cell(&self, state: usize, cell: (usize, usize)) -> Vec<u8> {
        let amounts = self.rust(state, cell);
        let rusted = Canvas::of(CELL, false, |_, _, n| {
            let pixel = self.pixel(cell, n);
            let under = self.ground.canvas.pixels[pixel];
            if amounts[n] == 0.0 {
                return under;
            }
            // Each plate has rust of its own tone, darker in the middle of its spots.
            let plate = &self.plates[self.ground.top[pixel]];
            let own = match plate.over {
                Over::None => 0.5 * (plate.own(4, 45) - 0.5),
                _ => 0.0,
            };
            let flakes = self.flakes[pixel];
            let light = (under[0] + under[1] + under[2]) / 3.0 - 112.0;
            let at_edge = 1.0 - smoothstep(0.0, 5.0, self.ground.edge[pixel]);
            let tone = 0.5 + own + 0.95 * flakes + light * 0.009 + 0.1 * at_edge;
            // Where it is thin the steel shows.
            let thin = smoothstep(0.12, 0.36, flakes);
            mix(under, colour(RUST, tone), amounts[n] * (0.88 - 0.4 * thin))
        });
        rusted.bytes()
    }
}

/// Where the design with this place in [`Picture::designs`] is cut from.
fn cut(n: usize) -> (usize, usize) {
    (n % 2 * CELL, n / 2 * CELL)
}

pub fn metal() -> Vec<u8> {
    const LINE: usize = CELL * 3;
    // For each design its 16 cells, one state after the other.
    let paint = |picture: &Picture| -> Vec<(usize, Vec<u8>)> {
        let painted = picture.paint();
        let designs = picture.designs.iter().enumerate();
        let cells = |n| {
            let states = 0..CELLS as usize;
            states
                .flat_map(|state| painted.cell(state, cut(n)))
                .collect()
        };
        designs.map(|(n, &design)| (design, cells(n))).collect()
    };
    let mut designs: Vec<_> = thread::scope(|scope| {
        let each = PICTURES
            .each_ref()
            .map(|one| scope.spawn(move || paint(one)));
        let each = each.into_iter();
        each.flat_map(|one| one.join().expect("a picture can be painted"))
            .collect()
    });
    designs.sort_by_key(|(design, _)| *design);
    (0..SIDE)
        .flat_map(|row| {
            let each = designs.iter();
            each.flat_map(move |(_, all)| &all[row * LINE..][..LINE])
        })
        .copied()
        .collect()
}

#[cfg(test)]
mod tests;
