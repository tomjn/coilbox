//! The heights of rooms. A floor has one height to the last step of the heightmap: a building
//! beside a wall makes its ground level, and in some games it takes the ridge with it where the
//! floor is not level already.

use std::path::{Path, PathBuf};

use super::below::LowerDecks;
use super::edges::{Edges, Near};
use super::{smooth, Place, Rooms, DROP, END, FLOOR, LAND, SOLID, SQUARE};
use crate::bands::bands;
use crate::ground_pass::{samples, MapHeights};
use crate::sidecar::CompileOpts;
use crate::tile_ground::height_of;
use crate::{heightmap, tile_set, Cancel};

/// The heightmap that Compile reads when a map has rooms, in the project's folder.
pub const HEIGHT_FILE: &str = "coilbox-rooms-height.png";

/// The elmos between two height samples.
const STEP: usize = 8;

/// How high the ground inside a wall is above the floor, in elmos.
pub(super) const RIDGE: f64 = 48.0;

/// How far behind its line solid is at its full height. The samples of a slanted wall are 5.66
/// elmos apart, so at 12 the thinnest would have three at the top, and has five so.
const TOP: f64 = 11.0;

/// How far the bottom of a drop is below the floors at least, in elmos. Its side is as wide
/// whatever its depth is, so bots walk down one that is not deep (#7552). By the engine's formula
/// one of 40 is over 54 degrees steep, straight or slanted, which is what the bots of Metal
/// Factions and Zero-K can climb. This has the rest to spare.
const LEAST_DROP: f64 = 48.0;

/// How far from a floor land is eased to its height.
const EASED: f64 = 64.0;

/// The height of solid above the floor, this far behind its line.
fn ridge(distance: f64) -> f64 {
    if distance >= TOP {
        RIDGE
    } else {
        RIDGE * smooth(5.0, 13.0, distance)
    }
}

/// Whether a place is in a polygon or on its side. Nothing is in one that has no area.
fn is_inside(corners: &[Place; 4], (x, z): Place) -> bool {
    let turns = (0..4).map(|n| {
        let ((ax, az), (bx, bz)) = (corners[n], corners[(n + 1) % 4]);
        (bx - ax) * (z - az) - (bz - az) * (x - ax)
    });
    let turns: Vec<f64> = turns.collect();
    turns.iter().any(|&turn| turn != 0.0)
        && (turns.iter().all(|&turn| turn >= 0.0) || turns.iter().all(|&turn| turn <= 0.0))
}

impl Rooms {
    /// Refuses the file that is written here as one of `sources`, the author's own.
    pub(crate) fn refuse(&self, sources: &[PathBuf]) -> Result<(), String> {
        let ours = Path::new(&self.folder).join(HEIGHT_FILE);
        if sources
            .iter()
            .any(|source| heightmap::same_file(source, &ours))
        {
            return Err(format!(
                "{HEIGHT_FILE} is where the ground with its rooms is written. Choose your own file."
            ));
        }
        Ok(())
    }

    /// Whether the square of 16 elmos in this column and row has ground that is as the rooms make
    /// it. A line of the grid goes beside such a square or along its diagonal, so each half of one
    /// has two of these places.
    pub(crate) fn makes_ground(&self, column: usize, row: usize) -> bool {
        let at = |x: f64, z: f64| ((column * 16) as f64 + x, (row * 16) as f64 + z);
        let inside = [(8.0, 3.0), (13.0, 8.0), (8.0, 13.0), (3.0, 8.0)];
        let samples = [0.0, 8.0, 16.0];
        inside.iter().any(|&(x, z)| self.covers(at(x, z)))
            || self.raised.iter().any(|corners| {
                let row = |z| samples.iter().any(|&x| is_inside(corners, at(x, z)));
                samples.iter().any(|&z| row(z))
            })
    }

    /// What is round a sample, which can be on a line, by the number of each.
    fn round(&self, (x, z): Place) -> [bool; 5] {
        let mut found = [false; 5];
        let beside = [(1.0, 2.0), (2.0, 1.0)];
        for (east, south) in beside {
            for (a, b) in [(1.0, 1.0), (-1.0, 1.0), (1.0, -1.0), (-1.0, -1.0)] {
                found[usize::from(self.state_at((x + east * a, z + south * b)))] = true;
            }
        }
        found[usize::from(END)] = false;
        found
    }

    /// The height at a sample that is at `own` without the rooms. `bottom` is that of the drops.
    fn height_at(
        &self,
        (near, lower): (&Near, &LowerDecks),
        place: Place,
        own: f64,
        bottom: f64,
    ) -> f64 {
        if self.raised.iter().any(|corners| is_inside(corners, place)) {
            return self.height + RIDGE;
        }
        let round = self.round(place);
        let is = |state: u8| round[usize::from(state)];
        match round.iter().filter(|&&one| one).count() {
            1 if is(FLOOR) => self.height,
            1 if is(SOLID) => self.height + ridge(near.nearest(SOLID, place).0),
            1 if is(DROP) => {
                let (distance, beyond) = near.nearest(DROP, place);
                // A cliff starts at the land above it.
                let top = if beyond == LAND { own } else { self.height };
                let rise = lower.at(place).map_or(0.0, |lower| {
                    (self.height - bottom) * (1.0 - lower.share) * lower.on
                });
                top + (bottom + rise - top) * smooth(2.0, 26.0, distance)
            }
            1 => {
                let share = 1.0 - smooth(0.0, EASED, near.between([LAND, FLOOR], place));
                own + (self.height - own) * share
            }
            // The line of a floor or of solid is at the height of the floor.
            _ if is(FLOOR) || is(SOLID) => self.height,
            _ => own,
        }
    }

    /// How high the bottom of a drop is on a map whose `lowest` ground is known.
    pub(super) fn bottom(&self, lowest: f64) -> f64 {
        let least = if self.state.contains(&FLOOR) {
            LEAST_DROP
        } else {
            0.0
        };
        self.drop.max(lowest).min(self.height - least)
    }

    /// Puts the rooms in `words`, those of a map with `columns` samples in a row on `range`, and
    /// answers the range that they are on now. It is wider where the rooms do not fit in it.
    /// Where it is not, land that is not eased keeps its words.
    pub(super) fn raise(
        &self,
        words: &[u16],
        columns: usize,
        range: (f64, f64),
        cancel: &Cancel,
    ) -> Result<(Vec<u16>, (f64, f64)), String> {
        let has = |state: u8| self.state.contains(&state);
        let lowest = words.iter().map(|&word| height_of(word, range));
        let lowest = lowest.fold(f64::INFINITY, f64::min);
        let bottom = self.bottom(lowest);
        let top = if has(SOLID) || !self.raised.is_empty() {
            self.height + RIDGE
        } else {
            self.height
        };
        let foot = if has(DROP) { bottom } else { self.height };
        let (low, high) = (range.0.min(range.1), range.0.max(range.1));
        let wider = (low.min(foot), high.max(top));
        let same = wider == range;
        let word_of = |height: f64| {
            let share = (height - wider.0) / (wider.1 - wider.0);
            // Ground that is all at one height has no share.
            if share.is_finite() {
                (share * 65535.0).round() as u16
            } else {
                0
            }
        };
        let edges = Edges::new(self);
        let lower = LowerDecks::new(self);
        let rows = words.len() / columns;
        let each = SQUARE / STEP;
        let made = bands(rows.div_ceil(each), |part| {
            let mut out = Vec::new();
            for row in part {
                if cancel.check().is_err() {
                    break;
                }
                let square = row.min(self.down - 1);
                let near: Vec<Near> = (0..self.across)
                    .map(|column| edges.near(column, square))
                    .collect();
                for z in row * each..((row + 1) * each).min(rows) {
                    for x in 0..columns {
                        let word = words[z * columns + x];
                        let own = height_of(word, range);
                        let place = ((x * STEP) as f64, (z * STEP) as f64);
                        let near = &near[(x / each).min(self.across - 1)];
                        let height = self.height_at((near, &lower), place, own, bottom);
                        out.push(if same && height == own {
                            word
                        } else {
                            word_of(height)
                        });
                    }
                }
            }
            out
        });
        cancel.check()?;
        Ok((made.concat(), wider))
    }

    /// The heights of a map with the rooms on it. `under` are those without them, and `size` is
    /// that of the ground picture.
    fn laid_on(
        &mut self,
        under: &MapHeights,
        size: (u32, u32),
        cancel: &Cancel,
    ) -> Result<MapHeights, String> {
        self.lowest = Some(under.lowest());
        let (words, range) = self.raise(&under.words, under.samples.0, under.range, cancel)?;
        Ok(MapHeights::new(words, range, size))
    }
}

/// The heights that [`apply`] would write for the rooms on a map of `size` elmos whose land has
/// `words` on `range`.
///
/// # Errors
///
/// Says that the rooms or the land are not those of such a map, and stops when it is cancelled.
pub(crate) fn heights_with(
    mut rooms: Rooms,
    size: (u32, u32),
    words: Vec<u16>,
    range: (f64, f64),
    cancel: &Cancel,
) -> Result<MapHeights, String> {
    rooms.check(size)?;
    let under = MapHeights::new(words, range, size);
    if under.words.len() != under.samples.0 * under.samples.1 {
        return Err("The heights are not those of a map of this size.".into());
    }
    rooms.laid_on(&under, size, cancel)
}

/// The options with the rooms on the heightmap, and those heights. `under` are the heights without
/// them, and `size` is that of the ground picture. `opts` has a heightmap and its two ends by now.
///
/// # Errors
///
/// Says what cannot be written, and stops when the run is cancelled.
pub(crate) fn apply(
    mut opts: CompileOpts,
    rooms: &mut Rooms,
    under: &MapHeights,
    size: (u32, u32),
    cancel: &Cancel,
) -> Result<(CompileOpts, MapHeights), String> {
    let folder = PathBuf::from(&rooms.folder);
    coilbox_portable::refuse_read_only(&folder)?;
    let (columns, rows) = samples(size);
    let made = rooms.laid_on(under, size, cancel)?;
    let path = folder.join(HEIGHT_FILE);
    tile_set::write_heights(&path, (columns as u32, rows as u32), &made.words)?;
    opts.heightmap = Some(path.to_string_lossy().into_owned());
    (opts.minh, opts.maxh) = (Some(made.range.0), Some(made.range.1));
    // They are stretched already.
    opts.noclamp = true;
    // It blurs the heights, and a wall would no longer stop sight and shots.
    opts.smooth = false;
    Ok((opts, made))
}
