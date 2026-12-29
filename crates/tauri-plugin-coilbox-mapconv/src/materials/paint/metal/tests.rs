use std::collections::{BTreeMap, BTreeSet};

use super::*;

/// The pixels of a cell of the picture, from the north west along its rows.
fn cell(picture: &[u8], state: u32, design: u32) -> impl Iterator<Item = [u8; 3]> + '_ {
    let (left, top) = (design as usize * CELL, state as usize * CELL);
    (0..CELL * CELL).map(move |n| {
        let at = ((top + n / CELL) * SIDE + left + n % CELL) * 3;
        picture[at..][..3].try_into().unwrap()
    })
}

/// The designs that can lie side by side and have a plate that goes on over the side between
/// them, west to east and north to south.
const EAST: [(usize, usize); 6] = [(3, 4), (5, 6), (7, 8), (0, 0), (0, 2), (2, 0)];
const SOUTH: [(usize, usize); 5] = [(5, 7), (6, 8), (1, 1), (1, 2), (2, 1)];

/// A design as it is cut from its picture, with its rust in each state.
struct Cut<'a> {
    painted: &'a Painted,
    cell: (usize, usize),
    states: Vec<Vec<f64>>,
}

impl Cut<'_> {
    fn plate(&self, n: usize) -> &Plate {
        &self.painted.plates[self.painted.ground.top[self.painted.pixel(self.cell, n)]]
    }

    /// Whether the plate at a pixel goes on over the side of the cell to the east or the south.
    fn goes_on(&self, n: usize, east: bool) -> bool {
        let plate = self.plate(n);
        let (end, far, over) = if east {
            (self.cell.0, plate.x + plate.width, Over::WestEast)
        } else {
            (self.cell.1, plate.y + plate.height, Over::NorthSouth)
        };
        let end = end + CELL;
        if end < self.painted.side {
            far > end
        } else {
            plate.over == over
        }
    }
}

/// The colour of a plate can change where it ends at a side, so this goes by the rust, and only
/// where a plate goes on into the next cell.
#[test]
fn rust_has_no_step_where_a_plate_goes_on_into_the_next_cell() {
    const LAST: usize = CELL - 1;
    let painted = PICTURES.each_ref().map(|one| (one, one.paint()));
    let mut cuts = BTreeMap::new();
    for (one, painted) in &painted {
        for (n, &design) in one.designs.iter().enumerate() {
            let cell = cut(n);
            let states = (0..CELLS as usize).map(|state| painted.rust(state, cell));
            let states = states.collect();
            cuts.insert(
                design,
                Cut {
                    painted,
                    cell,
                    states,
                },
            );
        }
    }
    let corner = |state: usize, n: usize| (state >> n) & 1;
    let mut between = 0.0_f64;
    let states = 0..CELLS as usize;
    for (state, beside) in states.flat_map(|a| (0..CELLS as usize).map(move |b| (a, b))) {
        let shares = |a, b| corner(state, a) == corner(beside, b);
        let east = shares(1, 0) && shares(3, 2);
        let south = shares(2, 0) && shares(3, 1);
        let ways = [
            (east, true, &EAST[..], CELL, 1),
            (south, false, &SOUTH[..], 1, CELL),
        ];
        for (_, is_east, pairs, along, across) in ways.into_iter().filter(|way| way.0) {
            for (one, other) in pairs.iter().map(|(a, b)| (&cuts[a], &cuts[b])) {
                for n in 0..CELL {
                    let (near, far) = (n * along + LAST * across, n * along);
                    // The plates beside a channel end at a crossing. Only the pipes and the
                    // grating go on.
                    let is_same = one.plate(near).id == other.plate(far).id;
                    if one.goes_on(near, is_east) && is_same {
                        let step = one.states[state][near] - other.states[beside][far];
                        between = between.max(step.abs());
                    }
                }
            }
        }
    }
    let mut inside = 0.0_f64;
    for cut in cuts.values() {
        let pairs = (0..CELL * CELL).filter(|n| n % CELL < LAST);
        for n in pairs.filter(|&n| cut.plate(n).id == cut.plate(n + 1).id) {
            for rust in &cut.states {
                inside = inside.max((rust[n] - rust[n + 1]).abs());
            }
        }
    }
    assert!(0.0 < between && between < inside, "{between} {inside}");
}

#[test]
fn the_cells_suit_each_other() {
    /// The pixels of a side of the squares that `mapcompile` keeps once each.
    const SQUARE: usize = 32;
    /// That of the hatch, which has yellow stripes.
    const HATCH: u32 = 14;
    let picture = &metal();
    assert_eq!(picture.len(), 2048 * 2048 * 3);

    // With no rusty corner there is no rust.
    for design in (0..CELLS).filter(|&design| design != HATCH) {
        for [red, _, blue] in cell(picture, 0, design) {
            assert!(
                i32::from(red) - i32::from(blue) <= 24,
                "{design} {red} {blue}"
            );
        }
    }

    // In the finished picture the designs of a state are up to 38.0 apart.
    for state in 0..CELLS {
        let mean = |design| {
            let parts = cell(picture, state, design).flatten().map(f64::from);
            parts.sum::<f64>() / (CELL * CELL * 3) as f64
        };
        let means: Vec<f64> = (0..CELLS).map(mean).collect();
        let low = means.iter().copied().fold(f64::MAX, f64::min);
        let high = means.iter().copied().fold(0.0, f64::max);
        assert!(high - low <= 38.1, "{state} {low} {high}");
    }

    // No map without paint, turned plates or soft edges has more of them than the picture has.
    let mut squares = BTreeSet::new();
    for one in 0..CELLS * CELLS {
        let pixels: Vec<[u8; 3]> = cell(picture, one / CELLS, one % CELLS).collect();
        let sides = || (0..CELL).step_by(SQUARE);
        for (left, top) in sides().flat_map(|top| sides().map(move |left| (left, top))) {
            let rows = (top..top + SQUARE).map(|y| &pixels[y * CELL + left..][..SQUARE]);
            squares.insert(rows.flatten().copied().collect::<Vec<_>>());
        }
    }
    assert_eq!(squares.len(), 1368);
}
