//! Blends the joins of terrain tiles (issue #6446). `src/mapconv/tileBlend.ts` does the
//! same for the 3D view, and `shared/tile-layouts.json` tests both.
//!
//! The pixels of two tiles are never mixed. The ground of Total Annihilation is a speckle
//! of a few colours, and an average of two speckles is a smooth smear. So heights and
//! colours are blended by adding an amount to each tile that is whole at the join and
//! nothing at the width, and each tile keeps its own speckle.
//!
//! The amounts are worked out for each square of the grid. Along a side, both tiles go to
//! the middle of what the two have there. At a corner, all the squares round it go to the
//! mean of what they have, and the sides bend to that near it.

/// The side of a square in elmos.
const SIDE: f64 = 128.0;
/// The pixels of a side.
const PIXELS: usize = 128;
/// The height samples from one side of a square to the other.
const STEP: usize = 16;
/// How far the first and the last point of a side are from its corners, in elmos.
const FIRST: f64 = 8.0;

/// The widths there are, in elmos on each side of a join. They are whole height samples
/// and whole blocks of a compiled map. At half a square, the blends of its two sides meet
/// and do not overlap.
pub const WIDTHS: [u32; 5] = [0, 16, 32, 48, 64];

/// Two colours that differ by this or less are left alone, and from twice this they are
/// blended fully. In the sections of Total Annihilation's six worlds, 84% to 97% of the
/// art across a line of the grid inside a section differs by less than this, and 97% to
/// 100% by less than twice this. I measured the mean of 16 by 8 pixels on each side of the
/// line, in the channel that differs most.
const ALIKE: f64 = 15.0;

/// Blending does not take land lower than this, or the sea floor nearer the surface. It
/// is how high the land of a tile is raised out of the water.
const SURFACE: f64 = crate::ta_shore::RAISED as f64;

/// Ground this little above a tile's own sea is level with it. Adding up its height leaves
/// less than this behind.
const AT_SEA: f64 = 0.001;

/// What a tile has at a place on the edge of a square.
#[derive(Debug, Clone, Copy)]
pub struct Point<const N: usize> {
    pub own: [f64; N],
    /// The height just inside the edge, or negative infinity for a colour. An edge under
    /// water, between two tiles that are both higher inside, is a trench that is filled
    /// after blending. So it counts as being as high as that.
    pub inside: f64,
}

/// What a tile has round the edge of a square, with `K` points along each side.
#[derive(Debug, Clone)]
pub struct Edge<const N: usize, const K: usize> {
    /// North west, north east, south west and south east.
    pub corners: [Point<N>; 4],
    /// West, east, north and south, each from the north or the west.
    pub sides: [[Point<N>; K]; 4],
}

/// The heights of a square's edge, at each sample.
pub type Heights = Edge<1, { STEP - 1 }>;
/// The colours of a square's edge, each the mean of 16 pixels along it by 8 deep.
pub type Colours = Edge<3, { PIXELS / 16 }>;

impl Heights {
    /// Those of the square whose sample at a column and row `height` answers.
    pub fn read(height: impl Fn(usize, usize) -> f64) -> Self {
        const LAST: usize = STEP;
        let point = |edge: (usize, usize), inside: (usize, usize)| Point {
            own: [height(edge.0, edge.1)],
            inside: height(inside.0, inside.1),
        };
        let side = |of: &dyn Fn(usize) -> Point<1>| std::array::from_fn(|n| of(n + 1));
        Self {
            corners: [
                point((0, 0), (1, 1)),
                point((LAST, 0), (LAST - 1, 1)),
                point((0, LAST), (1, LAST - 1)),
                point((LAST, LAST), (LAST - 1, LAST - 1)),
            ],
            sides: [
                side(&|z| point((0, z), (1, z))),
                side(&|z| point((LAST, z), (LAST - 1, z))),
                side(&|x| point((x, 0), (x, 1))),
                side(&|x| point((x, LAST), (x, LAST - 1))),
            ],
        }
    }

    /// What there is at the sample at this column and row, which has to be on the edge.
    pub fn at(&self, x: usize, z: usize) -> &Point<1> {
        match (x, z) {
            (0 | STEP, 0 | STEP) => &self.corners[z / STEP * 2 + x / STEP],
            (0 | STEP, _) => &self.sides[x / STEP][z - 1],
            _ => &self.sides[2 + z / STEP][x - 1],
        }
    }

    /// The height one sample inwards from the one at this column and row. At a corner that
    /// is `across`, `down` or both.
    pub fn inwards(&self, (x, z): (usize, usize), across: bool, down: bool) -> f64 {
        let corner = x.is_multiple_of(STEP) && z.is_multiple_of(STEP);
        let from = |at: usize| if at == 0 { 1 } else { STEP - 1 };
        match (across, down) {
            (true, false) if corner => self.at(from(x), z).own[0],
            (false, true) if corner => self.at(x, from(z)).own[0],
            _ => self.at(x, z).inside,
        }
    }
}

impl Colours {
    /// Those of `picture`, which is a square of three bytes a pixel.
    pub fn read(picture: &[u8]) -> Self {
        const DEEP: usize = 8;
        const LONG: usize = 16;
        let pixels = picture.as_chunks::<3>().0;
        let mean = |(left, top): (usize, usize), (wide, high): (usize, usize)| {
            let mut sum = [0u32; 3];
            for row in &pixels.as_chunks::<PIXELS>().0[top..top + high] {
                for pixel in &row[left..left + wide] {
                    for (sum, &part) in sum.iter_mut().zip(pixel) {
                        *sum += u32::from(part);
                    }
                }
            }
            Point {
                own: sum.map(|sum| f64::from(sum) / (wide * high) as f64),
                inside: f64::NEG_INFINITY,
            }
        };
        let corner = |left, top| mean((left, top), (LONG, LONG));
        let (across, down) = ((LONG, DEEP), (DEEP, LONG));
        Self {
            corners: [
                corner(0, 0),
                corner(PIXELS - LONG, 0),
                corner(0, PIXELS - LONG),
                corner(PIXELS - LONG, PIXELS - LONG),
            ],
            sides: [
                std::array::from_fn(|n| mean((0, n * LONG), down)),
                std::array::from_fn(|n| mean((PIXELS - DEEP, n * LONG), down)),
                std::array::from_fn(|n| mean((n * LONG, 0), across)),
                std::array::from_fn(|n| mean((n * LONG, PIXELS - DEEP), across)),
            ],
        }
    }
}

/// What is at a square of the map.
#[derive(Debug)]
pub enum Near<'a, const N: usize, const K: usize> {
    OffMap,
    /// The author's ground, which is never changed and which nothing is blended with.
    Ground,
    /// A placed tile by its number, and what it has round this square.
    Tile(usize, &'a Edge<N, K>),
}

impl<const N: usize, const K: usize> Clone for Near<'_, N, K> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<const N: usize, const K: usize> Copy for Near<'_, N, K> {}

/// How much of a difference is blended away.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Keep {
    /// All of it, for heights.
    Nothing,
    /// None of a difference that good joins have too, for colours.
    Alike,
}

impl Keep {
    fn share(self, difference: f64) -> f64 {
        match self {
            Self::Nothing => 1.0,
            Self::Alike => ((difference - ALIKE) / ALIKE).clamp(0.0, 1.0),
        }
    }
}

/// How much of the amount at a join is left at `distance` from it.
pub fn fall(distance: f64, width: f64) -> f64 {
    let t = (distance / width).min(1.0);
    1.0 - t * t * (3.0 - 2.0 * t)
}

fn zip<const N: usize>(a: [f64; N], b: [f64; N], of: impl Fn(f64, f64) -> f64) -> [f64; N] {
    std::array::from_fn(|n| of(a[n], b[n]))
}

fn most<const N: usize>(of: [f64; N]) -> f64 {
    of.into_iter().fold(0.0, |most, part| most.max(part.abs()))
}

/// The mean of `values`, which is exactly their value where they are the same.
fn mean<const N: usize>(values: impl Iterator<Item = [f64; N]> + Clone) -> [f64; N] {
    let first = values.clone().next().unwrap_or([0.0; N]);
    let count = values.clone().count().max(1) as f64;
    let off = values.fold([0.0; N], |sum, value| {
        zip(sum, zip(value, first, |a, b| a - b), |a, b| a + b)
    });
    zip(first, off, |first, off| first + off / count)
}

/// What a point has once a trench there is filled up to `inside`.
pub fn filled<const N: usize>(point: &Point<N>, inside: f64) -> [f64; N] {
    let fill = |own: f64| if own < 0.0 { own.max(inside) } else { own };
    point.own.map(fill)
}

/// The squares that meet at a corner.
struct Corner<const N: usize> {
    /// What each has there, from the north west to the south east. The squares of one tile
    /// have the same, or its art would get a seam where there is no join.
    values: [[f64; N]; 4],
    /// The amounts that take them to their mean.
    amounts: [[f64; N]; 4],
}

impl<const N: usize> Corner<N> {
    fn new<const K: usize>(squares: [Near<N, K>; 4], keep: Keep) -> Self {
        // The corner of a square that is here is the one opposite to its place.
        let tiles = squares
            .iter()
            .enumerate()
            .filter_map(|(place, near)| match near {
                Near::Tile(tile, edge) => Some((place, *tile, &edge.corners[3 - place])),
                Near::OffMap | Near::Ground => None,
            });
        let inside = tiles.clone().map(|(.., point)| point.inside);
        let inside = inside.fold(f64::INFINITY, f64::min);
        let mut values = [[0.0; N]; 4];
        for (place, tile, _) in tiles.clone() {
            let same = tiles.clone().filter(|(_, other, _)| *other == tile);
            values[place] = mean(same.map(|(.., point)| filled(point, inside)));
        }
        let mut amounts = [[0.0; N]; 4];
        if !squares.iter().any(|near| matches!(near, Near::Ground)) {
            let here = tiles.map(|(place, ..)| values[place]);
            let ends =
                |of: fn(f64, f64) -> f64, from| here.clone().fold([from; N], |a, b| zip(a, b, of));
            let high = ends(f64::max, f64::NEG_INFINITY);
            let share = keep.share(most(zip(high, ends(f64::min, f64::INFINITY), |a, b| a - b)));
            for (amount, value) in amounts.iter_mut().zip(values) {
                let off = mean(here.clone().map(|other| zip(other, value, |a, b| a - b)));
                *amount = off.map(|off| off * share);
            }
        }
        Self { values, amounts }
    }
}

/// What to add in a square, at each pair of the places along a side that it was made for.
pub struct Amounts<const N: usize> {
    /// Along the west, east, north and south sides.
    sides: [Vec<[f64; N]>; 4],
    corners: [[f64; N]; 4],
    /// How much is left at each place of what is at the nearer side.
    falls: Vec<f64>,
    /// Whether the east or south side is nearer to each place.
    far: Vec<bool>,
}

impl<const N: usize> Amounts<N> {
    /// The amounts for the square in the middle of `around`, whose rows are from the north
    /// and which has to be a tile. `places` are distances from a corner in elmos. `None`
    /// where there is nothing to add.
    pub fn new<const K: usize>(
        around: &[[Near<N, K>; 3]; 3],
        width: u32,
        keep: Keep,
        places: &[f64],
    ) -> Option<Self> {
        let Near::Tile(tile, own) = around[1][1] else {
            return None;
        };
        if width == 0 {
            return None;
        }
        let corners: [Corner<N>; 4] = std::array::from_fn(|corner| {
            let (column, row) = (corner % 2, corner / 2);
            let squares = std::array::from_fn(|at| around[row + at / 2][column + at % 2]);
            Corner::new(squares, keep)
        });
        // The place of this square among those at a corner is opposite to the corner's own.
        let at_corner: [[f64; N]; 4] = std::array::from_fn(|n| corners[n].amounts[3 - n]);
        let width = f64::from(width);
        // For each side, its two corners, and the square across it with its side.
        let sides = [
            ([0, 2], (0, 1), 1),
            ([1, 3], (2, 1), 0),
            ([0, 1], (1, 0), 3),
            ([2, 3], (1, 2), 2),
        ];
        let mut side = 0;
        let sides = sides.map(|(ends, (column, row), their_side)| {
            let across = match around[row][column] {
                Near::Tile(other, edge) if other != tile => Some(edge),
                _ => None,
            };
            let lines = across.map(|edge| {
                let points = own.sides[side].iter().zip(&edge.sides[their_side]);
                let line = |of: usize| -> [[f64; N]; K] {
                    std::array::from_fn(|n| {
                        let pair = [&own.sides[side][n], &edge.sides[their_side][n]];
                        filled(pair[of], pair[0].inside.min(pair[1].inside))
                    })
                };
                debug_assert_eq!(points.len(), K);
                // The place of the square across, among those at a corner.
                let place = |end: usize| (row - end / 2) * 2 + column - end % 2;
                let mine = ends.map(|end| corners[end].values[3 - end]);
                let theirs = ends.map(|end| corners[end].values[place(end)]);
                [(line(0), mine), (line(1), theirs)]
            });
            side += 1;
            let towards = |at: f64| -> [f64; N] {
                let Some([mine, theirs]) = &lines else {
                    return [0.0; N];
                };
                let own = along(&mine.0, mine.1, at);
                let off = zip(along(&theirs.0, theirs.1, at), own, |a, b| a - b);
                let share = keep.share(most(off));
                off.map(|off| off / 2.0 * share)
            };
            let bends = [0, 1].map(|end| {
                let there = towards(SIDE * end as f64);
                zip(at_corner[ends[end]], there, |a, b| a - b)
            });
            let amount = |&at: &f64| {
                let (bend, distance) = if at > SIDE / 2.0 {
                    (bends[1], SIDE - at)
                } else {
                    (bends[0], at)
                };
                let left = fall(distance, width);
                zip(towards(at), bend, |a, b| a + left * b)
            };
            places.iter().map(amount).collect::<Vec<_>>()
        });
        let nothing = |amount: &[f64; N]| amount.iter().all(|&part| part == 0.0);
        if at_corner.iter().all(nothing) && sides.iter().flatten().all(nothing) {
            return None;
        }
        Some(Self {
            sides,
            corners: at_corner,
            falls: places
                .iter()
                .map(|&at| fall(at.min(SIDE - at), width))
                .collect(),
            far: places.iter().map(|&at| at > SIDE / 2.0).collect(),
        })
    }

    /// What to add at the places with these numbers, eastward and southward.
    pub fn at(&self, x: usize, z: usize) -> [f64; N] {
        let (across, down) = (self.falls[x], self.falls[z]);
        let (east, south) = (usize::from(self.far[x]), usize::from(self.far[z]));
        let from_side = self.sides[east][z];
        let from_end = self.sides[2 + south][x];
        let corner = self.corners[south * 2 + east];
        // Near a corner both sides have what is at the corner, so it is taken away once.
        std::array::from_fn(|n| {
            across * from_side[n] + down * from_end[n] - across * down * corner[n]
        })
    }
}

/// What a side with these `points` and `ends` has at a distance from its first corner.
fn along<const N: usize, const K: usize>(
    points: &[[f64; N]; K],
    ends: [[f64; N]; 2],
    at: f64,
) -> [f64; N] {
    let gap = (SIDE - 2.0 * FIRST) / (K - 1) as f64;
    let last = SIDE - FIRST;
    let (from, to, share) = if at < FIRST {
        (ends[0], points[0], at / FIRST)
    } else if at >= last {
        (points[K - 1], ends[1], (at - last) / FIRST)
    } else {
        let place = (at - FIRST) / gap;
        let before = place as usize;
        (points[before], points[before + 1], place - before as f64)
    };
    zip(from, to, |from, to| from + (to - from) * share)
}

/// The places of the height samples along a side.
pub fn sample_places() -> Vec<f64> {
    (0..=STEP).map(|n| n as f64 * 8.0).collect()
}

/// The places of the pixels along a side.
pub fn pixel_places() -> Vec<f64> {
    (0..PIXELS).map(|n| n as f64 + 0.5).collect()
}

/// The height `own` with `amount` added, on the same side as before of the map's water and
/// of `own_sea`, the tile's own. That sea is in the tile's picture, so floor that came out of
/// it would be blue ground.
pub fn lifted(own: f64, amount: f64, own_sea: Option<f64>) -> f64 {
    let hold = |height: f64, sea: f64, under: bool| {
        if under {
            height.min(own.max(sea - SURFACE))
        } else {
            height.max(own.min(sea + SURFACE))
        }
    };
    let height = hold(own + amount, 0.0, own < 0.0);
    // Ground level with its own sea is painted as sea. Level ground at 0 is not, and can rise.
    own_sea.map_or(height, |sea| hold(height, sea, own <= sea + AT_SEA))
}

/// Adds to the colours of `picture`, a square of three bytes a pixel, what `amounts` made
/// for [`pixel_places`] says.
pub fn tint(amounts: &Amounts<3>, picture: &mut [u8]) {
    for (at, pixel) in picture.as_chunks_mut::<3>().0.iter_mut().enumerate() {
        let amount = amounts.at(at % PIXELS, at / PIXELS);
        for (part, amount) in pixel.iter_mut().zip(amount) {
            // Halves go up, as in the canvas of the view.
            *part = (f64::from(*part) + amount + 0.5).floor().clamp(0.0, 255.0) as u8;
        }
    }
}
