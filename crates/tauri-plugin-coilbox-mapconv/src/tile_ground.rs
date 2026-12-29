//! The heightmap and the ground picture of a map with terrain tiles placed on it
//! (issue #6445). Compile reads these two files in place of the author's own, which
//! are the ground under the tiles and are never changed.
//!
//! Tiles sit on a grid of 128 elmos, and so do their sides, so each square of the
//! grid shows one thing: the last tile in the list that covers it, or the author's
//! ground. [`Owners`] works that out first, and all else follows from it.
//! `src/mapconv/tileGround.ts` has the same rules for the 3D view, and
//! `shared/tile-layouts.json` tests both.

use std::collections::BTreeMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use coilbox_portable::valid_id;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ground_picture::{Ground, SOLID};
use crate::heightmap::{self, Words};
use crate::landforms::Landform;
use crate::sea_floor::SeaFloor;
use crate::sidecar::CompileOpts;
use crate::strokes::Squares;
use crate::ta_water::{slope_light, Paint, Shows};
use crate::tile_blend::{self, Amounts, Colours, Edge, Heights, Keep, Near};
use crate::tile_set::{self, OwnSet, Part, Tile, GRID};
use crate::tile_turn::Way;
use crate::{patch_ground, Cancel};

/// The heightmap that Compile reads when there are tiles, in the project's folder.
pub const HEIGHT_FILE: &str = "coilbox-tiles-height.png";

/// The same heights for what reads them while the author works. Compile's own file is
/// left alone, because `mapcompile` reads that after [`apply`] is done.
pub const VIEW_FILE: &str = "coilbox-tiles-view.png";

/// The ground picture that Compile reads when there are tiles.
pub const GROUND_FILE: &str = "coilbox-tiles-ground.png";

/// What the two were made from, beside them, so an unchanged project does not write
/// them again.
pub(crate) const RECORD_FILE: &str = "coilbox-tiles.json";

/// Raise this when the same project would give other files than before.
const VERSION: u32 = 5;

/// The pixels of a side of a square.
pub(crate) const SQUARE: usize = GRID as usize;
/// The bytes of a square of a tile's picture.
const SQUARE_BYTES: usize = SQUARE * SQUARE * 3;
/// The height samples from one side of a square to the other.
const STEP: usize = SQUARE / 8;

/// `mapcompile` takes a ground picture whose sides are multiples of this.
const PICTURE_STEP: u32 = 1024;

/// The most colours that a picture from a game with a palette has.
const PALETTE: usize = 256;

/// Squares painted at once, which is 12 MB of them.
const AT_ONCE: usize = 256;

mod cut;
pub(crate) use cut::{cut, Area, Painted, Piece, Source};
mod detail;
pub(crate) use detail::lay_details;
pub(crate) mod seen;

/// Held while files are written here, because two runs would use the same partial ones.
fn one_at_a_time() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A tile on the map, as `coilbox-map.json` has it.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(try_from = "WrittenTile")]
pub struct PlacedTile {
    pub id: String,
    /// The folder in the project's `.tiles`.
    pub set: String,
    /// The tile's id in that set.
    pub tile: String,
    /// The north west corner in elmos. It can be off the map.
    pub x: f64,
    pub z: f64,
    /// How far above the water the tile's base is.
    pub height: f64,
    /// How it lies.
    #[serde(flatten)]
    pub way: Way,
}

/// A [`PlacedTile`] before its way is known to be one, so that an error can name the tile.
#[derive(Deserialize)]
struct WrittenTile {
    id: String,
    set: String,
    tile: String,
    x: f64,
    z: f64,
    height: f64,
    #[serde(default, deserialize_with = "written")]
    turn: Option<Value>,
    #[serde(default, deserialize_with = "written")]
    mirror: Option<Value>,
}

/// What is written, which can be `null`.
fn written<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(from).map(Some)
}

impl TryFrom<WrittenTile> for PlacedTile {
    type Error = String;

    fn try_from(from: WrittenTile) -> Result<Self, String> {
        let mut placed = Self {
            id: from.id,
            set: from.set,
            tile: from.tile,
            x: from.x,
            z: from.z,
            height: from.height,
            way: Way::default(),
        };
        placed.way =
            Way::new(from.turn.as_ref(), from.mirror.as_ref()).map_err(|e| placed.fail(e))?;
        Ok(placed)
    }
}

/// The tiles on the ground of a map.
#[derive(Debug, Clone, Deserialize)]
pub struct Placed {
    /// The project's folder, which the two files are written to.
    pub folder: String,
    /// From the bottom to the top.
    pub tiles: Vec<PlacedTile>,
    /// What the ground of the tiles is painted for where it is under water, so that the
    /// water does not change the colours of a sea that is in the picture (#6592).
    #[serde(default)]
    pub paint: Option<Paint>,
    /// What the bare floor of the tiles is painted as, for the same water. It is the one of
    /// the map's look.
    #[serde(skip)]
    pub sea_floor: Option<SeaFloor>,
    /// How far from a join of two tiles the ground is blended, in elmos. One of
    /// [`tile_blend::WIDTHS`], and 0 for not at all.
    #[serde(default)]
    pub blend: u32,
    /// The patches over the tiles. What is under water is painted for the heights that these
    /// leave, and [`write_heights`] writes those.
    #[serde(default)]
    pub patches: Option<patch_ground::Placed>,
}

impl Placed {
    fn check(&self) -> Result<(), String> {
        if tile_blend::WIDTHS.contains(&self.blend) {
            Ok(())
        } else {
            Err(format!(
                "Joins cannot be blended over {} elmos, only over one of {:?}.",
                self.blend,
                tile_blend::WIDTHS
            ))
        }
    }

    /// The patches, where their heights change what the ground of the tiles is painted for.
    fn painted_over(&self) -> Option<&patch_ground::Placed> {
        let patches = self.patches.as_ref()?;
        (self.paint.is_some() && patches.have_heights()).then_some(patches)
    }

    /// The floor to paint, with its heights in `words` on `range`.
    fn floor(&self, land: &Land, words: &[u16], range: (f64, f64)) -> Option<Floor<'_>> {
        let paint = self.paint.as_ref()?;
        let floor = Floor::new(paint, land.owners.columns(), words, range);
        Some(floor.with_sea(self.sea_floor.as_ref()))
    }

    /// The heights of the ground with its tiles, `words` on `range`, with those of the
    /// patches.
    fn raise(
        &self,
        words: Vec<u16>,
        land: &Land,
        range: (f64, f64),
        cancel: &Cancel,
    ) -> Result<(Vec<u16>, (f64, f64)), String> {
        match &self.patches {
            Some(patches) => patches.raise(words, land.samples(), range, cancel),
            None => Ok((words, range)),
        }
    }
}

impl PlacedTile {
    /// How an error names it.
    fn fail(&self, why: impl std::fmt::Display) -> String {
        format!("Tile \"{}\" of the set \"{}\": {why}", self.tile, self.set)
    }

    /// The square its north west corner is on.
    fn corner(&self) -> Result<(i64, i64), String> {
        let square = |name: &str, at: f64| {
            let side = f64::from(GRID);
            if at % side == 0.0 {
                // Past this, every tile is off the map.
                let far = f64::from(u32::MAX);
                Ok((at / side).clamp(-far, far) as i64)
            } else {
                Err(self.fail(format_args!(
                    "its {name} is {at}, and it must be a multiple of {GRID}."
                )))
            }
        };
        Ok((square("x", self.x)?, square("z", self.z)?))
    }
}

/// The squares that a tile covers. Some can be off the map.
struct Cover {
    /// The column and row of its north west square.
    corner: (i64, i64),
    /// How many squares it has across and down, as it lies.
    size: (u32, u32),
}

impl Cover {
    /// The squares it covers on a map `squares` wide or high, along that side.
    fn along(from: i64, size: u32, squares: usize) -> Range<usize> {
        let on_map = |at: i64| at.clamp(0, squares as i64) as usize;
        on_map(from)..on_map(from + i64::from(size))
    }
}

/// Which of the placed tiles each square of the map shows, by its number in the list.
/// `None` is the author's ground.
struct Owners {
    across: usize,
    down: usize,
    squares: Vec<Option<usize>>,
}

impl Owners {
    fn new((across, down): (usize, usize), tiles: &[&Cover]) -> Self {
        let mut squares = vec![None; across * down];
        for (tile, cover) in tiles.iter().enumerate() {
            let columns = Cover::along(cover.corner.0, cover.size.0, across);
            for row in Cover::along(cover.corner.1, cover.size.1, down) {
                squares[row * across..][columns.clone()].fill(Some(tile));
            }
        }
        Self {
            across,
            down,
            squares,
        }
    }

    /// The owner of the square at this column and row.
    fn at(&self, column: usize, row: usize) -> Option<usize> {
        self.squares[row * self.across + column]
    }

    /// The number of the square at this column and row.
    fn number(&self, (column, row): (usize, usize)) -> usize {
        row * self.across + column
    }

    /// What is at a square and at the eight round it, with what the tiles have round each
    /// square in `edges`.
    fn around<'a, const N: usize, const K: usize>(
        &self,
        (column, row): (usize, usize),
        edges: &'a [Option<Edge<N, K>>],
    ) -> [[Near<'a, N, K>; 3]; 3] {
        std::array::from_fn(|down| {
            std::array::from_fn(|across| {
                // One more than the place, which can be off the map in the north and west.
                let (x, z) = (column + across, row + down);
                if x == 0 || z == 0 || x > self.across || z > self.down {
                    return Near::OffMap;
                }
                let at = self.number((x - 1, z - 1));
                match (self.squares[at], &edges[at]) {
                    (Some(tile), Some(edge)) => Near::Tile(tile, edge),
                    _ => Near::Ground,
                }
            })
        })
    }

    /// Blends the joins of tiles over `width` in `heights` above the water. `edges` is what
    /// the tiles have round each square, and `sea` answers where a tile's own sea is.
    ///
    /// A sample on a line of the grid is the mean of what the squares of tiles that it is on
    /// answer, or the order of the list would show where two of them cannot be brought to one
    /// height, as at the water (#6644). A tile has as many shares as it has squares there.
    fn blend(
        &self,
        heights: &mut [f64],
        width: u32,
        edges: &[Option<Heights>],
        sea: impl Fn(usize) -> Option<f64>,
    ) {
        let places = tile_blend::sample_places();
        let columns = self.columns();
        let mut sums = vec![0.0; heights.len()];
        let mut counts = vec![0u8; heights.len()];
        for row in 0..self.down {
            for column in 0..self.across {
                let number = self.number((column, row));
                let (Some(tile), Some(edge)) = (self.squares[number], &edges[number]) else {
                    continue;
                };
                let around = self.around((column, row), edges);
                let amounts = Amounts::new(&around, width, Keep::Nothing, &places);
                let sea = sea(tile);
                let answer = |own: f64, x: usize, z: usize| match &amounts {
                    Some(amounts) => tile_blend::lifted(own, amounts.at(x, z)[0], sea),
                    None => own,
                };
                let first = (row * columns + column) * STEP;
                for z in 1..STEP {
                    for x in 1..STEP {
                        let height = &mut heights[first + z * columns + x];
                        *height = answer(*height, x, z);
                    }
                }
                for z in 0..=STEP {
                    let on_edge = z.is_multiple_of(STEP);
                    for x in (0..=STEP).step_by(if on_edge { 1 } else { STEP }) {
                        let floor = self.floor(column * STEP + x, row * STEP + z, edges);
                        let [own] = tile_blend::filled(edge.at(x, z), floor);
                        let at = first + z * columns + x;
                        sums[at] += answer(own, x, z);
                        counts[at] += 1;
                    }
                }
            }
        }
        for ((height, sum), count) in heights.iter_mut().zip(sums).zip(counts) {
            if count > 0 {
                *height = sum / f64::from(count);
            }
        }
    }

    /// How high a trench is filled at a sample on the edge of a square, for it to count as
    /// filled as it does for the amounts. Where no two tiles meet, none is.
    ///
    /// It has to have a tile on both sides. At the side of the map, or beside the author's
    /// ground, a slope up from there is no trench.
    fn floor(&self, x: usize, z: usize, edges: &[Option<Heights>]) -> f64 {
        let columns = Self::touching(x, self.across);
        let tiles = Self::touching(z, self.down)
            .flat_map(|row| columns.clone().map(move |column| (column, row)))
            .filter_map(|(column, row)| Some((column, row, self.at(column, row)?)));
        let Some((column, row, tile)) = tiles.clone().next() else {
            return f64::NEG_INFINITY;
        };
        if tiles.clone().all(|(.., other)| other == tile) {
            return f64::NEG_INFINITY;
        }
        let across = tiles.clone().any(|(other, ..)| other != column);
        let down = tiles.clone().any(|(_, other, _)| other != row);
        // Three squares, or two that touch at a corner alone, are not across from each other.
        if across && down && tiles.clone().count() < 4 {
            return f64::NEG_INFINITY;
        }
        tiles
            .filter_map(|(column, row, _)| {
                let edge = edges[self.number((column, row))].as_ref()?;
                Some(edge.inwards((x - column * STEP, z - row * STEP), across, down))
            })
            .fold(f64::INFINITY, f64::min)
    }

    /// The one or two squares that a sample is on, along a side of `squares`.
    fn touching(sample: usize, squares: usize) -> Range<usize> {
        sample.div_ceil(STEP).saturating_sub(1)..(sample / STEP + 1).min(squares)
    }

    /// The tile that a height sample is taken from. One on a line between squares is
    /// from the last tile in the list among them.
    fn of_sample(&self, x: usize, z: usize) -> Option<usize> {
        let columns = Self::touching(x, self.across);
        Self::touching(z, self.down)
            .flat_map(|row| columns.clone().map(move |column| (column, row)))
            .filter_map(|(column, row)| self.at(column, row))
            .max()
    }

    /// Whether different tiles meet at a sample, west and east of it, or north and
    /// south.
    fn joins(&self, x: usize, z: usize) -> (bool, bool) {
        let columns = Self::touching(x, self.across);
        let rows = Self::touching(z, self.down);
        let differ = |a: (usize, usize), b: (usize, usize)| self.at(a.0, a.1) != self.at(b.0, b.1);
        let (west, east) = (columns.start, columns.end - 1);
        let (north, south) = (rows.start, rows.end - 1);
        (
            rows.clone().any(|row| differ((west, row), (east, row))),
            columns
                .clone()
                .any(|column| differ((column, north), (column, south))),
        )
    }

    /// The samples across the map.
    fn columns(&self) -> usize {
        self.across * STEP + 1
    }

    /// Fills the trenches where tiles join, in `heights` above the water (#6603).
    ///
    /// A tile's edge stays under water where the land beside it was raised, because one
    /// tile cannot know what it will be placed beside. So a sample on a join that is
    /// under water, and lower than the ground on both sides of it, is raised to the
    /// lower of the two. At a real shore the join is no lower than the sea floor beside
    /// it, so that stays.
    fn fill_trenches(&self, heights: &mut [f64]) {
        let columns = self.columns();
        let corner = |x: usize, z: usize| x.is_multiple_of(STEP) && z.is_multiple_of(STEP);
        let filled = |heights: &[f64], x: usize, z: usize| {
            let at = z * columns + x;
            let height = heights[at];
            let between = |a: usize, b: usize| {
                let low = heights[a].min(heights[b]);
                (height < 0.0 && height < low).then_some(low)
            };
            let (across, down) = self.joins(x, z);
            let across = across.then(|| between(at - 1, at + 1)).flatten();
            let down = down.then(|| between(at - columns, at + columns)).flatten();
            let raised = across
                .into_iter()
                .chain(down)
                .fold(height, |a: f64, b| a.max(b));
            (raised > height).then_some((at, raised))
        };
        // The corners of squares come last, because the samples beside them are on
        // joins too.
        for corners in [false, true] {
            for z in 0..=self.down * STEP {
                let along = if z.is_multiple_of(STEP) { 1 } else { STEP };
                for x in (0..columns).step_by(along) {
                    if corner(x, z) != corners {
                        continue;
                    }
                    if let Some((at, raised)) = filled(heights, x, z) {
                        heights[at] = raised;
                    }
                }
            }
        }
    }
}

/// A square of the map that shows a tile.
#[derive(Clone)]
struct Shown {
    /// The number of the tile in the list.
    placed: usize,
    /// The column and row of the square on the map.
    on_map: (usize, usize),
    /// The column and row of the same square on the tile as it is stored.
    on_tile: (usize, usize),
    /// How the tile lies.
    way: Way,
}

/// The heights of `source` as `mapcompile` reads them for a map of `columns` by `rows`
/// samples. `compiledHeightGrid` in `sourceHeights.ts` is the same for the view.
pub(crate) fn compiled(source: &Words, (columns, rows): (usize, usize), noclamp: bool) -> Vec<u16> {
    let (width, height) = (source.width() as usize, source.height() as usize);
    let taken = |at: usize, count: usize, length: usize| (at * length / count) as u32;
    let mut words: Vec<u16> = (0..rows)
        .flat_map(|z| (0..columns).map(move |x| (x, z)))
        .map(|(x, z)| {
            let at = (taken(x, columns, width), taken(z, rows, height));
            source.get_pixel(at.0, at.1).0[0]
        })
        .collect();
    if noclamp {
        return words;
    }
    let low = words.iter().copied().min().unwrap_or(0);
    let range = f32::from(words.iter().copied().max().unwrap_or(0) - low);
    for word in &mut words {
        *word = if range > 0.0 {
            (f32::from(*word - low) / range * 65535.0) as u16
        } else {
            0
        };
    }
    words
}

/// The height that `word` stands for, where 0 is `low` and 65535 is `high`.
pub(crate) fn height_of(word: u16, (low, high): (f64, f64)) -> f64 {
    low + f64::from(word) / 65535.0 * (high - low)
}

/// The ground under the map's water, and what it is painted for.
pub(crate) struct Floor<'a> {
    paint: &'a Paint,
    /// What bare ground is painted as.
    sea: Option<&'a SeaFloor>,
    columns: usize,
    /// How far each sample is above the water, in elmos.
    heights: Vec<f32>,
    /// The light on the slope at each sample.
    slopes: Vec<f32>,
    /// How far apart two heights are that differ by one in their words.
    step: f32,
}

impl<'a> Floor<'a> {
    pub fn new(paint: &'a Paint, columns: usize, words: &[u16], range: (f64, f64)) -> Self {
        let heights: Vec<f32> = words
            .iter()
            .map(|&word| height_of(word, range) as f32)
            .collect();
        Self {
            paint,
            sea: None,
            columns,
            slopes: slope_light(columns, &heights),
            heights,
            step: ((range.1 - range.0).abs() / 65535.0) as f32,
        }
    }

    /// The same with bare ground painted as `sea`.
    pub fn with_sea(self, sea: Option<&'a SeaFloor>) -> Self {
        Self { sea, ..self }
    }

    /// Whether some of the map's square at `on_map` can be under water.
    pub fn is_wet(&self, on_map: (usize, usize)) -> bool {
        let first = (on_map.1 * self.columns + on_map.0) * STEP;
        (0..=STEP).any(|row| {
            let row = &self.heights[first + row * self.columns..][..=STEP];
            row.iter().any(|&height| height <= 0.0)
        })
    }

    /// Paints what is under water of a square's picture, which is of the tile `found`.
    ///
    /// What is under the tile's own sea too shows that sea. With no kind of sea it is the
    /// ground itself, and stays as the author's own does. The tile's land shows as it is,
    /// for the water to tint, or a green field put in the sea would look dry.
    ///
    /// With a sea to paint bare ground as, that goes over all but the tile's own sea.
    fn paint(&self, shown: &Shown, found: &Found, picture: &mut [u8]) {
        let own_level = found.own_level() as f32;
        let has_sea = found.tile.sea.is_some();
        self.under_water(shown.on_map, picture, |at, height, slope, pixel| {
            let own_sea = has_sea && height <= own_level;
            // The word for ground at the water's level can stand for a step above or below it.
            let as_it_is = !has_sea && (height < own_level - self.step || height > -self.step);
            if !as_it_is {
                let shows = if own_sea { Shows::Sea } else { Shows::Land };
                *pixel = self.paint.put_on_slope(shows, -height, slope, *pixel);
            }
            if let Some(sea) = self.sea.filter(|_| !own_sea) {
                *pixel = sea.put(*pixel, -height, slope, at);
            }
        });
    }

    /// Paints what is under water of the author's ground in the map's square at `on_map`.
    pub fn paint_bare(&self, on_map: (usize, usize), picture: &mut [u8]) {
        let Some(sea) = self.sea else { return };
        self.under_water(on_map, picture, |at, height, slope, pixel| {
            *pixel = sea.put(*pixel, -height, slope, at);
        });
    }

    /// Gives the bare floor in the picture of the map's square at `on_map` the colour that it
    /// is going to be seen in, but for a tile's `own_sea`. A join of that floor and a tile's
    /// lava then finds two floors that are alike, and does not make either muddy.
    fn as_seen(
        &self,
        sea: &SeaFloor,
        on_map: (usize, usize),
        own_sea: Option<f64>,
        picture: &mut [u8],
    ) {
        let own_level = own_sea.map_or(f32::NEG_INFINITY, |level| level as f32);
        self.under_water(on_map, picture, |_, height, _, pixel| {
            if height > own_level {
                *pixel = sea.as_seen(*pixel, -height);
            }
        });
    }

    /// Calls `change` for each pixel under water in the picture of the map's square at
    /// `on_map`, with its place on the map, its height and what answers the light on its slope.
    fn under_water(
        &self,
        on_map: (usize, usize),
        picture: &mut [u8],
        mut change: impl FnMut((usize, usize), f32, &dyn Fn() -> f32, &mut [u8; 3]),
    ) {
        const CELL: usize = SQUARE / STEP;
        let first = (on_map.1 * self.columns + on_map.0) * STEP;
        for cell in 0..STEP * STEP {
            let (column, row) = (cell % STEP, cell / STEP);
            let west = first + row * self.columns + column;
            let corners = [west, west + 1, west + self.columns, west + self.columns + 1];
            if corners.iter().all(|&at| self.heights[at] > 0.0) {
                continue;
            }
            for at in 0..CELL * CELL {
                let (x, y) = (at % CELL, at / CELL);
                let (across, down) = (x as f32 / CELL as f32, y as f32 / CELL as f32);
                let between = |of: &[f32]| {
                    let [a, b, c, d] = corners.map(|corner| of[corner]);
                    let (north, south) = (a + (b - a) * across, c + (d - c) * across);
                    north + (south - north) * down
                };
                let height = between(&self.heights);
                if height > 0.0 {
                    continue;
                }
                let (x, y) = (column * CELL + x, row * CELL + y);
                let pixel = &mut picture.as_chunks_mut::<3>().0[y * SQUARE + x];
                let at = (on_map.0 * SQUARE + x, on_map.1 * SQUARE + y);
                change(at, height, &|| between(&self.slopes), pixel);
            }
        }
    }
}

/// A row of squares of a tile's picture, of which only those that show are kept.
struct Band {
    /// Their columns on the tile.
    columns: Vec<usize>,
    art: Vec<u8>,
}

impl Band {
    /// The picture of a square that shows, as it lies, three bytes a pixel.
    fn square(&self, shown: &Shown) -> Vec<u8> {
        let on_tile = shown.on_tile.0;
        let at = self.columns.partition_point(|&column| column < on_tile);
        let stored = &self.art[at * SQUARE_BYTES..][..SQUARE_BYTES];
        shown.way.picture(stored, SQUARE)
    }
}

/// Reads the picture of a tile, calls `see` with each of its rows, and `done` with each band
/// that has some of the squares `shown`. It is read a row at a time and only what shows is
/// kept, because a small file can claim to be huge.
fn read_bands(
    Found { set, tile, .. }: &Found,
    shown: &[Shown],
    cancel: &Cancel,
    mut see: impl FnMut(&[u8]),
    mut done: impl FnMut(&[&Shown], &Band),
) -> Result<(), String> {
    let mut bands: BTreeMap<usize, Vec<&Shown>> = BTreeMap::new();
    for square in shown {
        bands.entry(square.on_tile.1).or_default().push(square);
    }
    let mut kept = Band {
        columns: Vec::new(),
        art: Vec::new(),
    };
    set.rows(tile, Part::Picture, |y, row| {
        cancel.check()?;
        see(row);
        let (band, line) = (y / SQUARE, y % SQUARE);
        let Some(shown) = bands.get(&band) else {
            return Ok(());
        };
        let Band { columns, art } = &mut kept;
        if line == 0 {
            *columns = shown.iter().map(|square| square.on_tile.0).collect();
            columns.sort_unstable();
            columns.dedup();
            art.resize(columns.len() * SQUARE_BYTES, 0);
        }
        let length = SQUARE * 3;
        for (square, column) in art
            .as_chunks_mut::<SQUARE_BYTES>()
            .0
            .iter_mut()
            .zip(&*columns)
        {
            square[line * length..][..length].copy_from_slice(&row[column * length..][..length]);
        }
        if line + 1 == SQUARE {
            done(shown, &kept);
        }
        Ok(())
    })
}

/// The colours that tiles have at their edges, for a width that they are blended over.
struct Joins {
    width: u32,
    /// For each square of the map that shows a tile.
    edges: Vec<Option<Colours>>,
    places: Vec<f64>,
}

impl Joins {
    fn new(width: u32, owners: &Owners) -> Self {
        Self {
            width,
            edges: vec![None; owners.squares.len()],
            places: tile_blend::pixel_places(),
        }
    }

    /// Blends the picture of a square with those round it.
    fn blend(&self, owners: &Owners, shown: &Shown, picture: &mut [u8]) {
        let around = owners.around(shown.on_map, &self.edges);
        if let Some(amounts) = Amounts::new(&around, self.width, Keep::Alike, &self.places) {
            tile_blend::tint(&amounts, picture);
        }
    }
}

/// Reads all of a picture, so that any damage is found, and puts the colours at the edges of
/// the squares `shown` in `joins`. Answers whether it can be from a game with a palette,
/// whose speckle `fit_blocks` was made to keep.
///
/// `floor` has the heights without the patches, as the 3D view's joins have.
fn look_at(
    found: &[Found],
    shown: &[Shown],
    owners: &Owners,
    joins: &mut Joins,
    floor: Option<&Floor>,
    cancel: &Cancel,
) -> Result<bool, String> {
    // A bit for each colour there is.
    let mut seen = vec![0u64; 1 << 18];
    let mut count = 0;
    let see = |row: &[u8]| {
        for &[red, green, blue] in row.as_chunks::<3>().0 {
            let colour = usize::from(red) << 16 | usize::from(green) << 8 | usize::from(blue);
            let (word, bit) = (&mut seen[colour / 64], 1 << (colour % 64));
            count += usize::from(*word & bit == 0);
            *word |= bit;
        }
    };
    // Nothing of it is kept where nothing is blended.
    let wanted = if joins.width > 0 { shown } else { &[] };
    read_bands(
        &found[shown[0].placed],
        wanted,
        cancel,
        see,
        |shown, band| {
            let mut read: BTreeMap<(usize, Way), Colours> = BTreeMap::new();
            for shown in shown {
                let sea = floor.and_then(|floor| Some((floor, floor.sea?)));
                if let Some((floor, sea)) = sea.filter(|(floor, _)| floor.is_wet(shown.on_map)) {
                    let mut picture = band.square(shown);
                    let own_sea = found[shown.placed].own_sea();
                    floor.as_seen(sea, shown.on_map, own_sea, &mut picture);
                    joins.edges[owners.number(shown.on_map)] = Some(Colours::read(&picture));
                    continue;
                }
                let colours = read
                    .entry((shown.on_tile.0, shown.way))
                    .or_insert_with(|| Colours::read(&band.square(shown)));
                joins.edges[owners.number(shown.on_map)] = Some(colours.clone());
            }
        },
    )?;
    Ok(count <= PALETTE)
}

/// Draws the squares `shown`, which are all of one picture, on the ground.
fn draw(
    ground: &mut Ground,
    found: &[Found],
    shown: &[Shown],
    palette: bool,
    change: impl Fn(&Shown, &mut [u8]),
    cancel: &Cancel,
) -> Result<(), String> {
    let read = &found[shown[0].placed];
    read_bands(
        read,
        shown,
        cancel,
        |_| (),
        |shown, band| {
            for shown in shown.chunks(AT_ONCE) {
                paint(
                    ground,
                    shown,
                    |square| band.square(square),
                    palette,
                    &change,
                );
            }
        },
    )
}

/// Draws the squares `shown` on the ground from their pictures in `art`, once `change` has
/// blended each and painted what of it is under water.
fn paint(
    ground: &mut Ground,
    shown: &[&Shown],
    art: impl Fn(&Shown) -> Vec<u8>,
    palette: bool,
    change: impl Fn(&Shown, &mut [u8]),
) {
    let mut squares: Vec<u8> = Vec::with_capacity(shown.len() * SQUARE_BYTES);
    for square in shown {
        squares.extend(art(square));
    }
    for (square, shown) in squares
        .as_chunks_mut::<SQUARE_BYTES>()
        .0
        .iter_mut()
        .zip(shown)
    {
        change(shown, square);
    }
    // Each square is whole blocks, and after this nothing may paint on them but marks.
    if palette {
        coilbox_ta::fit_blocks(&mut squares, SQUARE, 3);
    }
    for (square, shown) in squares.as_chunks::<SQUARE_BYTES>().0.iter().zip(shown) {
        ground.put(shown.on_map, square);
    }
}

/// The project's copies of the sets that `tiles` are from, by their folders' names.
fn read_sets<'a>(
    folder: &Path,
    tiles: &'a [PlacedTile],
) -> Result<BTreeMap<&'a str, OwnSet>, String> {
    let mut sets = BTreeMap::new();
    for tile in tiles {
        for id in [&tile.set, &tile.tile] {
            if !valid_id(id) {
                return Err(tile.fail(format_args!("\"{id}\" is not an id.")));
            }
        }
        if !sets.contains_key(tile.set.as_str()) {
            let set = tile_set::read_own(folder, &tile.set).map_err(|e| tile.fail(e))?;
            sets.insert(tile.set.as_str(), set);
        }
    }
    Ok(sets)
}

/// A placed tile with the set it is from.
struct Found<'a> {
    placed: &'a PlacedTile,
    set: &'a OwnSet,
    tile: &'a Tile,
    cover: Cover,
}

impl<'a> Found<'a> {
    fn new(placed: &'a PlacedTile, set: &'a OwnSet) -> Result<Self, String> {
        let corner = placed.corner()?;
        let tile = set.tile(&placed.tile).map_err(|e| placed.fail(e))?;
        let ends = [tile.lowest, tile.highest].map(|end| (placed.height + end) as f32);
        if !ends.iter().all(|end| end.is_finite()) {
            return Err(placed.fail(format_args!("its height cannot be {}.", placed.height)));
        }
        Ok(Self {
            placed,
            set,
            tile,
            cover: Cover {
                corner,
                size: placed.way.sides((tile.size_x / GRID, tile.size_z / GRID)),
            },
        })
    }

    /// Where the water that the tile was made for is on the map, in elmos above the map's.
    fn own_level(&self) -> f64 {
        self.placed.height - self.tile.base_height
    }

    /// The same for a tile whose picture shows a sea.
    fn own_sea(&self) -> Option<f64> {
        self.tile.sea.as_ref().map(|_| self.own_level())
    }
}

fn find<'a>(
    tiles: &'a [PlacedTile],
    sets: &'a BTreeMap<&str, OwnSet>,
) -> Result<Vec<Found<'a>>, String> {
    tiles
        .iter()
        .map(|tile| Found::new(tile, &sets[tile.set.as_str()]))
        .collect()
}

/// What the two files are made from. Any change to it makes them again.
#[derive(Serialize)]
struct MadeFrom<'a> {
    version: u32,
    /// The author's ground picture and heightmap.
    sources: &'a [PathBuf; 2],
    /// Every file read, with its stamp.
    files: BTreeMap<PathBuf, String>,
    tiles: &'a [PlacedTile],
    paint: Option<&'a Paint>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sea_floor: Option<&'a SeaFloor>,
    blend: u32,
    range: (f64, f64),
    noclamp: bool,
    /// Those with heights change the depth that the ground is painted for.
    #[serde(skip_serializing_if = "Option::is_none")]
    patches: Option<&'a [patch_ground::Patch]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    strokes: Option<&'a Squares>,
    #[serde(skip_serializing_if = "Option::is_none")]
    landforms: Option<Vec<&'a Landform>>,
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// [`MadeFrom`] as text, because a number can change when JSON is read back.
    made_from: String,
    /// The heights that the words 0 and 65535 of the heightmap stand for.
    range: (f64, f64),
    /// The stamps of the two files, so one changed since is written again.
    written: [String; 2],
}

fn stamp(path: &Path) -> Result<String, String> {
    crate::file_stamp(path).ok_or_else(|| format!("could not read {}", path.display()))
}

/// The options with the two files in place of the author's own. `opts` has the
/// heightmap that `heightmap::apply` answered. With no tiles nothing changes.
///
/// # Errors
///
/// Stops at a tile that is missing or damaged, and names it, because a map with land
/// missing looks finished. Stops too when the run is cancelled. The two files are then as
/// they were.
pub fn apply(
    mut opts: CompileOpts,
    placed: Option<&Placed>,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let Some(placed) = placed.filter(|placed| !placed.tiles.is_empty()) else {
        return Ok(opts);
    };
    placed.check()?;
    if let Some(paint) = &placed.paint {
        paint.check()?;
    }
    let need = |what: &str| format!("Placed tiles need a {what}, and there is none.");
    let source = opts.heightmap.as_ref().ok_or_else(|| need("Heightmap"))?;
    let range = (
        opts.minh.ok_or_else(|| need("Min height"))?,
        opts.maxh.ok_or_else(|| need("Max height"))?,
    );
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let sources = [out_dir.join(&opts.maintexture), out_dir.join(source)];
    let folder = Path::new(&placed.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let paths = [GROUND_FILE, HEIGHT_FILE].map(|name| folder.join(name));
    for source in &sources {
        refuse_written(source, folder)?;
    }

    let _guard = one_at_a_time();
    let sets = read_sets(folder, &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let mut files = BTreeMap::new();
    let read = found.iter().flat_map(|found| {
        let names = [tile_set::SET_FILE, &found.tile.heights, &found.tile.picture];
        names.map(|name| found.set.folder.join(name))
    });
    for path in sources.iter().cloned().chain(read) {
        let stamp = stamp(&path)?;
        files.insert(path, stamp);
    }
    let over = placed.painted_over();
    if let Some(patches) = over {
        patches.stamp_files(&mut files)?;
    }
    let made_from = serde_json::to_string(&MadeFrom {
        version: VERSION,
        sources: &sources,
        files,
        tiles: &placed.tiles,
        paint: placed.paint.as_ref(),
        sea_floor: placed.sea_floor.as_ref(),
        blend: placed.blend,
        range,
        noclamp: opts.noclamp,
        patches: over.map(|patches| patches.patches.as_slice()),
        strokes: over
            .and_then(patch_ground::Placed::strokes)
            .map(|strokes| &strokes.heights),
        landforms: over.and_then(patch_ground::Placed::shaping),
    })
    .map_err(|e| e.to_string())?;

    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let same = |last: &Record| {
        let mut written = paths.iter().zip(&last.written);
        last.made_from == made_from
            && written.all(|(path, stamp)| crate::file_stamp(path).as_ref() == Some(stamp))
    };
    let range = if let Some(last) = last.filter(same) {
        last.range
    } else {
        let range = write(
            placed,
            &found,
            &sources,
            range,
            opts.noclamp,
            &paths,
            cancel,
        )
        // One raised inside a tile's picture has the tile's name in front of it.
        .map_err(|e| cancel.check().err().unwrap_or(e))?;
        let record = Record {
            made_from,
            range,
            written: [stamp(&paths[0])?, stamp(&paths[1])?],
        };
        let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        coilbox_portable::write_replacing(&record_path, &json)
            .map_err(|e| format!("could not write {}: {e}", record_path.display()))?;
        range
    };

    let [ground, heights] = paths.map(|path| path.to_string_lossy().into_owned());
    opts.maintexture = ground;
    opts.heightmap = Some(heights);
    (opts.minh, opts.maxh) = (Some(range.0), Some(range.1));
    // The author's heights are stretched already.
    opts.noclamp = true;
    // Smaller pictures of the author's ground would show it from far away in place of
    // the tiles. `mapcompile` makes its own.
    (opts.mip1, opts.mip2, opts.mip3) = (None, None, None);
    // At its own threshold `mapcompile` draws one square of the ground in place of
    // another that is close to it, which shows as blocks on dark tiles.
    opts.th = opts.th.or(Some(0.0));
    Ok(opts)
}

/// Writes the heightmap alone, after a change to the tiles, for what reads the heights
/// from a file before the map is compiled. `source` and `range` are the author's own, and
/// `size` is that of the map in elmos. Without a `source` the ground is level at Min height.
/// Answers the file and the range it is on.
///
/// # Errors
///
/// As [`apply`].
pub fn write_heights(
    placed: &Placed,
    source: Option<&Path>,
    size: (u32, u32),
    range: (f64, f64),
    noclamp: bool,
) -> Result<(PathBuf, (f64, f64)), String> {
    placed.check()?;
    let folder = Path::new(&placed.folder);
    coilbox_portable::refuse_read_only(folder)?;
    if let Some(source) = source {
        refuse_written(source, folder)?;
    }
    crate::make_output(folder)?;
    let path = folder.join(VIEW_FILE);
    let _guard = one_at_a_time();
    let sets = read_sets(folder, &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let land = Land::new(&found, size)?;
    let cancel = Cancel::default();
    let (words, range) = match source {
        Some(source) => land.heights(placed, &found, source, range, noclamp, &cancel)?,
        None => {
            let (columns, rows) = land.samples();
            let level = vec![0; columns * rows];
            combine(&land, placed.blend, &found, level, range, &cancel)?
        }
    };
    let (words, range) = placed.raise(words, &land, range, &cancel)?;
    let partial = path.with_extension("partial");
    land.save_heights(&partial, &words)
        .and_then(|()| put(&partial, &path))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&partial);
        })?;
    Ok((path, range))
}

/// Which squares of a map with sides of `size` elmos show a tile that is `wanted`, row by
/// row from the north.
///
/// # Errors
///
/// As [`apply`].
pub fn squares(
    placed: &Placed,
    size: (u32, u32),
    wanted: impl Fn(&Tile) -> bool,
) -> Result<Vec<bool>, String> {
    let sets = read_sets(Path::new(&placed.folder), &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let shows = |tile: &Option<usize>| tile.is_some_and(|at| wanted(found[at].tile));
    let owners = Land::new(&found, size)?.owners;
    Ok(owners.squares.iter().map(shows).collect())
}

/// Refuses a file that is written here as the author's own, or the tiles would be put on
/// ground that has them.
fn refuse_written(source: &Path, folder: &Path) -> Result<(), String> {
    for name in [GROUND_FILE, HEIGHT_FILE, VIEW_FILE] {
        if heightmap::same_file(source, &folder.join(name)) {
            return Err(format!(
                "{name} is where the ground with its tiles is written. Choose your own file."
            ));
        }
    }
    Ok(())
}

/// Moves the file written at `partial` to `path`.
fn put(partial: &Path, path: &Path) -> Result<(), String> {
    std::fs::rename(partial, path).map_err(|e| format!("could not write {}: {e}", path.display()))
}

/// What each part of the map shows.
struct Land<'a> {
    size: (u32, u32),
    owners: Owners,
    /// The squares that show a tile, by tile, so that one placed many times is read once.
    shown: BTreeMap<(&'a str, &'a str), Vec<Shown>>,
}

impl<'a> Land<'a> {
    /// A map with sides of `size` elmos.
    fn new(found: &[Found<'a>], size: (u32, u32)) -> Result<Self, String> {
        if !size.0.is_multiple_of(PICTURE_STEP) || !size.1.is_multiple_of(PICTURE_STEP) {
            return Err(format!(
                "The ground picture is {} × {}px. Each side must be a multiple of {PICTURE_STEP}.",
                size.0, size.1
            ));
        }
        let squares = (size.0 as usize / SQUARE, size.1 as usize / SQUARE);
        let covers: Vec<&Cover> = found.iter().map(|found| &found.cover).collect();
        let owners = Owners::new(squares, &covers);
        let mut shown: BTreeMap<(&str, &str), Vec<Shown>> = BTreeMap::new();
        for row in 0..owners.down {
            for column in 0..owners.across {
                let Some(at) = owners.at(column, row) else {
                    continue;
                };
                let Found { placed, cover, .. } = &found[at];
                let inside = |on_map: usize, from: i64| (on_map as i64 - from) as usize;
                let as_it_lies = (inside(column, cover.corner.0), inside(row, cover.corner.1));
                let (across, down) = placed.way.sides(cover.size);
                let last = (across as usize - 1, down as usize - 1);
                shown
                    .entry((&placed.set, &placed.tile))
                    .or_default()
                    .push(Shown {
                        placed: at,
                        on_map: (column, row),
                        on_tile: placed.way.on_tile(as_it_lies, last),
                        way: placed.way,
                    });
            }
        }
        Ok(Self {
            size,
            owners,
            shown,
        })
    }

    fn samples(&self) -> (usize, usize) {
        (self.owners.columns(), self.owners.down * STEP + 1)
    }

    /// The heights with the tiles, and what 0 and 65535 stand for.
    fn heights(
        &self,
        placed: &Placed,
        found: &[Found],
        source: &Path,
        range: (f64, f64),
        noclamp: bool,
        cancel: &Cancel,
    ) -> Result<(Vec<u16>, (f64, f64)), String> {
        let source = heightmap::read(source, self.size)?;
        let words = compiled(&source, self.samples(), noclamp);
        combine(self, placed.blend, found, words, range, cancel)
    }

    fn save_heights(&self, path: &Path, words: &[u16]) -> Result<(), String> {
        let (columns, rows) = self.samples();
        tile_set::write_heights(path, (columns as u32, rows as u32), words)
    }
}

/// Writes the ground picture and the heightmap to `paths`, and answers the heights
/// that 0 and 65535 stand for.
fn write(
    placed: &Placed,
    found: &[Found],
    [picture, heightmap]: &[PathBuf; 2],
    range: (f64, f64),
    noclamp: bool,
    paths: &[PathBuf; 2],
    cancel: &Cancel,
) -> Result<(f64, f64), String> {
    let size = heightmap::dimensions(picture)
        .map_err(|e| format!("could not read {}: {e}", picture.display()))?;
    let land = Land::new(found, size)?;
    let (words, range) = land.heights(placed, found, heightmap, range, noclamp, cancel)?;

    let raised = placed
        .painted_over()
        .map(|patches| patches.raise(words.clone(), land.samples(), range, cancel))
        .transpose()?;
    let under = placed.floor(&land, &words, range);
    let over = raised
        .as_ref()
        .and_then(|(words, range)| placed.floor(&land, words, *range));
    let floor = over.as_ref().or(under.as_ref());

    let mut ground = Ground::new(
        crate::open_image(picture)
            .map_err(|e| format!("could not read {}: {e}", picture.display()))?,
    );
    // A square is blended with those round it, so the edges of all come first.
    let mut joins = Joins::new(placed.blend, &land.owners);
    let named = |shown: &[Shown], e: String| found[shown[0].placed].placed.fail(e);
    let mut palettes = Vec::new();
    for shown in land.shown.values() {
        let palette = look_at(
            found,
            shown,
            &land.owners,
            &mut joins,
            under.as_ref(),
            cancel,
        );
        palettes.push(palette.map_err(|e| named(shown, e))?);
    }
    let change = |square: &Shown, picture: &mut [u8]| {
        joins.blend(&land.owners, square, picture);
        if let Some(floor) = floor {
            floor.paint(square, &found[square.placed], picture);
        }
    };
    for (shown, palette) in land.shown.values().zip(palettes) {
        draw(&mut ground, found, shown, palette, change, cancel).map_err(|e| named(shown, e))?;
    }

    let partial = paths.each_ref().map(|path| path.with_extension("partial"));
    ground
        .write(&partial[0], cancel)
        .and_then(|()| land.save_heights(&partial[1], &words))
        .and_then(|()| put(&partial[0], &paths[0]))
        .and_then(|()| put(&partial[1], &paths[1]))
        .inspect_err(|_| {
            for path in &partial {
                let _ = std::fs::remove_file(path);
            }
        })?;
    Ok(range)
}

/// Puts the heights of the tiles in `words`, the author's own, with their joins blended over
/// `blend` elmos. Answers them with the
/// range they are now on, which is wider where a tile is higher or lower than the
/// author's `range`. Where it is not, the author's words are as they were.
fn combine(
    Land { owners, shown, .. }: &Land,
    blend: u32,
    found: &[Found],
    mut words: Vec<u16>,
    range: (f64, f64),
    cancel: &Cancel,
) -> Result<(Vec<u16>, (f64, f64)), String> {
    let columns = owners.columns();
    let mut heights: Vec<f64> = words.iter().map(|&word| height_of(word, range)).collect();
    // Which samples are a tile's.
    let mut of_tile = vec![false; words.len()];
    let mut edges: Vec<Option<Heights>> = vec![None; owners.squares.len()];
    for shown in shown.values() {
        let Found {
            placed, set, tile, ..
        } = &found[shown[0].placed];
        let across = tile.samples().0 as usize;
        let mut art = Vec::new();
        set.rows(tile, Part::Heights, |_, row| {
            let row = row.as_chunks::<2>().0;
            art.extend(row.iter().map(|&word| u16::from_be_bytes(word)));
            cancel.check()
        })
        .map_err(|e| placed.fail(e))?;
        for square in shown {
            let base = found[square.placed].placed.height;
            let range = (base + tile.lowest, base + tile.highest);
            let height = |x: usize, z: usize| {
                let (x, z) = square.way.on_tile((x, z), (STEP, STEP));
                let (x, z) = (square.on_tile.0 * STEP + x, square.on_tile.1 * STEP + z);
                height_of(art[z * across + x], range)
            };
            edges[owners.number(square.on_map)] = Some(Heights::read(height));
            for z in 0..=STEP {
                for x in 0..=STEP {
                    let to = (square.on_map.0 * STEP + x, square.on_map.1 * STEP + z);
                    if owners.of_sample(to.0, to.1) == Some(square.placed) {
                        let at = to.1 * columns + to.0;
                        heights[at] = height(x, z);
                        of_tile[at] = true;
                    }
                }
            }
        }
    }
    if blend > 0 {
        owners.blend(&mut heights, blend, &edges, |tile| found[tile].own_sea());
    }
    owners.fill_trenches(&mut heights);

    let (low, high) = heights
        .iter()
        .zip(&of_tile)
        .filter(|(_, &of_tile)| of_tile)
        .fold(
            (range.0.min(range.1), range.0.max(range.1)),
            |(low, high), (&height, _)| (low.min(height), high.max(height)),
        );
    let same = (low, high) == range;
    for ((word, height), of_tile) in words.iter_mut().zip(heights).zip(of_tile) {
        if of_tile || !same {
            let share = (height - low) / (high - low);
            // Ground that is all at one height has no share.
            *word = if share.is_finite() {
                (share * 65535.0).round() as u16
            } else {
                0
            };
        }
    }
    Ok((words, (low, high)))
}

#[cfg(test)]
pub(crate) mod tests;
