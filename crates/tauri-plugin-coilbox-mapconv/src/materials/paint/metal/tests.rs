use std::collections::BTreeSet;

use super::*;

/// The pixels of a cell of the picture, from the north west along its rows.
fn cell(picture: &[u8], state: u32, design: u32) -> impl Iterator<Item = [u8; 3]> + '_ {
    let (left, top) = (design as usize * CELL, state as usize * CELL);
    (0..CELL * CELL).map(move |n| {
        let at = ((top + n / CELL) * SIDE + left + n % CELL) * 3;
        picture[at..][..3].try_into().unwrap()
    })
}

/// The colour of a plate can change where it ends at a side, so this goes by the rust.
#[test]
fn rust_has_no_step_from_a_cell_to_the_next() {
    const LAST: usize = CELL - 1;
    let designs = [0, 7, 14].map(|design| (Rust::of(design), clean(design).1));
    let at = |(rust, edge): &(Rust, Vec<f64>), state, x: usize, y: usize| {
        let n = y * CELL + x;
        rust.at(state, n, edge[n])
    };
    let corner = |state: u32, n: u32| (state >> n) & 1;
    let (mut between, mut inside) = (0.0_f64, 0.0_f64);
    for (state, beside) in (0..CELLS).flat_map(|a| (0..CELLS).map(move |b| (a, b))) {
        let shares = |a, b| corner(state, a) == corner(beside, b);
        let is_east = shares(1, 0) && shares(3, 2);
        let is_south = shares(2, 0) && shares(3, 1);
        for (one, other) in designs
            .iter()
            .flat_map(|a| designs.iter().map(move |b| (a, b)))
        {
            for n in 0..CELL {
                if is_east {
                    let step = at(one, state, LAST, n) - at(other, beside, 0, n);
                    between = between.max(step.abs());
                }
                if is_south {
                    let step = at(one, state, n, LAST) - at(other, beside, n, 0);
                    between = between.max(step.abs());
                }
            }
        }
    }
    for one in &designs {
        for (state, y) in (0..CELLS).flat_map(|state| (0..CELL).map(move |y| (state, y))) {
            for x in 0..LAST {
                let step = at(one, state, x, y) - at(one, state, x + 1, y);
                inside = inside.max(step.abs());
            }
        }
    }
    assert!(between < inside, "{between} {inside}");
}

#[test]
fn the_cells_suit_each_other() {
    /// The pixels of a side of the squares that `mapcompile` keeps once each.
    const SQUARE: usize = 32;
    let picture = &metal();
    assert_eq!(picture.len(), 2048 * 2048 * 3);

    // With no rusty corner there is no rust.
    for design in 0..CELLS {
        for [red, _, blue] in cell(picture, 0, design) {
            assert!(
                i32::from(red) - i32::from(blue) <= 16,
                "{design} {red} {blue}"
            );
        }
    }

    // From afar a design must not stand out from the others of its state. In the finished
    // picture they are up to 18.3 apart.
    for state in 0..CELLS {
        let mean = |design| {
            let parts = cell(picture, state, design).flatten().map(f64::from);
            parts.sum::<f64>() / (CELL * CELL * 3) as f64
        };
        let means: Vec<f64> = (0..CELLS).map(mean).collect();
        let low = means.iter().copied().fold(f64::MAX, f64::min);
        let high = means.iter().copied().fold(0.0, f64::max);
        assert!(high - low <= 19.0, "{state} {low} {high}");
    }

    // No map without paint, turned plates or soft edges has more of them than the picture has,
    // which is under 4,096 because the sides of cells are alike.
    let mut squares = BTreeSet::new();
    for one in 0..CELLS * CELLS {
        let pixels: Vec<[u8; 3]> = cell(picture, one / CELLS, one % CELLS).collect();
        let sides = || (0..CELL).step_by(SQUARE);
        for (left, top) in sides().flat_map(|top| sides().map(move |left| (left, top))) {
            let rows = (top..top + SQUARE).map(|y| &pixels[y * CELL + left..][..SQUARE]);
            squares.insert(rows.flatten().copied().collect::<Vec<_>>());
        }
    }
    assert_eq!(squares.len(), 3403);
}
