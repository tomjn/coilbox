//! The edges between floor, solid, drop and land, and how far a place is from them. The heights
//! and the picture both ask here, so a trim, a ridge and a wall lie along the same line.

use super::{Place, Rooms, DROP, END, FLOOR, LAND, SOLID, SQUARE};

/// The furthest from an edge that anything on the ground goes by, in elmos.
pub(super) const REACH: f64 = 170.0;

/// How many squares away an edge can be that is within [`REACH`].
const SQUARES: usize = (REACH as usize).div_ceil(SQUARE);

/// A side of a square, or half a diagonal.
#[derive(Debug, Clone, Copy)]
struct Edge {
    start: Place,
    /// Its way for each step, which is 1 along an axis or both.
    way: (f64, f64),
    steps: f64,
    /// What is on its two sides.
    states: [u8; 2],
}

impl Edge {
    /// The distance to a place, squared. It has no rounding for a place on a half or a quarter
    /// elmo, so places that are as far from two edges can be told.
    fn squared(&self, (x, z): Place) -> f64 {
        let (east, south) = (x - self.start.0, z - self.start.1);
        let long = self.way.0 * self.way.0 + self.way.1 * self.way.1;
        let along = (east * self.way.0 + south * self.way.1) / long;
        let along = along.clamp(0.0, self.steps);
        let (east, south) = (east - self.way.0 * along, south - self.way.1 * along);
        east * east + south * south
    }

    /// Less than or as much as the distance to any place in a square, squared.
    fn least(&self, corner: Place) -> f64 {
        let apart = |start: f64, way: f64, corner: f64| {
            let end = start + way * self.steps;
            let (low, high) = (start.min(end), start.max(end));
            (corner - high).max(low - corner - SQUARE as f64).max(0.0)
        };
        let east = apart(self.start.0, self.way.0, corner.0);
        let south = apart(self.start.1, self.way.1, corner.1);
        east * east + south * south
    }

    /// What is across it from `state`.
    fn across(&self, state: u8) -> Option<u8> {
        match self.states {
            [own, other] | [other, own] if own == state => Some(other),
            _ => None,
        }
    }
}

/// Which of two counts where a place is as far from both.
fn rank(state: u8) -> u8 {
    match state {
        SOLID => 4,
        DROP => 3,
        END => 2,
        LAND => 1,
        _ => 0,
    }
}

/// The edges of a grid, by the square that they are in or on the north or west side of. Those at
/// the south and the east end of the map are in the last square.
pub(super) struct Edges {
    across: usize,
    down: usize,
    squares: Vec<Vec<Edge>>,
}

impl Edges {
    pub fn new(rooms: &Rooms) -> Self {
        let (across, down) = (rooms.across, rooms.down);
        let state = |column: usize, row: usize, quarter: usize| {
            rooms.state[(row * across + column) * 4 + quarter]
        };
        let side = SQUARE as f64;
        let half = side / 2.0;
        let squares = (0..down)
            .flat_map(|row| (0..across).map(move |column| (column, row)))
            .map(|(column, row)| {
                let [north, east, south, west] = [0, 1, 2, 3].map(|n| state(column, row, n));
                let mut edges = Vec::new();
                let mut add = |start: Place, way: (f64, f64), steps: f64, states: [u8; 2]| {
                    let [a, b] = states;
                    // Only a floor has an edge at the end of the map.
                    let is_end = a.max(b) == END && a.min(b) != FLOOR;
                    if a != b && !is_end {
                        edges.push(Edge {
                            start: (column as f64 * side + start.0, row as f64 * side + start.1),
                            way,
                            steps,
                            states,
                        });
                    }
                };
                add((0.0, 0.0), (1.0, 1.0), half, [north, west]);
                add((half, half), (1.0, -1.0), half, [north, east]);
                add((half, half), (1.0, 1.0), half, [east, south]);
                add((0.0, side), (1.0, -1.0), half, [south, west]);
                let above = row.checked_sub(1).map_or(END, |row| state(column, row, 2));
                add((0.0, 0.0), (1.0, 0.0), side, [north, above]);
                let left = column
                    .checked_sub(1)
                    .map_or(END, |column| state(column, row, 1));
                add((0.0, 0.0), (0.0, 1.0), side, [west, left]);
                if row + 1 == down {
                    add((0.0, side), (1.0, 0.0), side, [south, END]);
                }
                if column + 1 == across {
                    add((side, 0.0), (0.0, 1.0), side, [east, END]);
                }
                edges
            })
            .collect();
        Self {
            across,
            down,
            squares,
        }
    }

    /// Those within [`REACH`] of a square.
    pub fn near(&self, column: usize, row: usize) -> Near {
        let corner = ((column * SQUARE) as f64, (row * SQUARE) as f64);
        let mut edges = Vec::new();
        for row in row.saturating_sub(SQUARES)..(row + SQUARES + 1).min(self.down) {
            for column in column.saturating_sub(SQUARES)..(column + SQUARES + 1).min(self.across) {
                let all = self.squares[row * self.across + column].iter();
                let all = all.map(|edge| (edge.least(corner), *edge));
                edges.extend(all.filter(|(least, _)| *least < REACH * REACH));
            }
        }
        edges.sort_by(|a, b| a.0.total_cmp(&b.0));
        Near { edges }
    }
}

/// The edges near a square, the nearest first.
pub(super) struct Near {
    edges: Vec<(f64, Edge)>,
}

impl Near {
    /// How far a place in the square that is `state` is from the nearest edge, and what is behind
    /// that. With none within [`REACH`] it is that far, and nothing else is behind.
    pub fn nearest(&self, state: u8, place: Place) -> (f64, u8) {
        let mut best = (REACH * REACH, state);
        for (least, edge) in &self.edges {
            if *least > best.0 {
                break;
            }
            let squared = edge.squared(place);
            if squared > best.0 {
                continue;
            }
            let Some(beyond) = edge.across(state) else {
                continue;
            };
            if squared < best.0 || rank(beyond) > rank(best.1) {
                best = (squared, beyond);
            }
        }
        (best.0.sqrt(), best.1)
    }

    /// How far a place in the square is from an edge between these two.
    pub fn between(&self, states: [u8; 2], place: Place) -> f64 {
        let edges = self.edges.iter().map(|(_, edge)| edge);
        let edges = edges.filter(|edge| edge.across(states[0]) == Some(states[1]));
        let squared = edges.map(|edge| edge.squared(place));
        squared.fold(REACH * REACH, f64::min).sqrt()
    }
}
