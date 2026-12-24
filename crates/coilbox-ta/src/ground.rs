//! Turns a map's ground into what an engine that looks straight down needs.
//!
//! Both games drew their ground for a tilted camera: a point at height `h` is
//! painted `h / 2` pixels north of where it stands. [`CorrectedGround`] moves
//! the art back and scales the heights up without steps.
//!
//! One pixel is one elmo, the engine's world unit, and so is one unit of
//! height.

use std::collections::hash_map::Entry;
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::thread;

use crate::{Error, Ground, Map, Palette, Picture, Tiles, TILE_SIZE};

/// Reads a file of the game by its path, as [`crate::Install::read`] does.
/// `None` means there is no such file.
pub type ReadFile<'a> = &'a dyn Fn(&str) -> Result<Option<Vec<u8>>, Error>;

/// Pixels along each side of a height cell.
const CELL: usize = 16;

/// Pixels between the samples of the heightmap.
const SAMPLE: usize = 8;

/// The most bytes of decoded pictures held at once. The most the TA:K demo's
/// maps need is 19.7 MB.
const MAX_DECODED: usize = 256 << 20;

/// The furthest the art moves: half the largest height, rounded up.
const MAX_SHIFT: usize = 128;

/// How TA's dithered colours are put back together, to learn what colour the ground
/// is. Each pixel becomes the mean of the pixels near it whose colour is close to its
/// own.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Smoothing {
    /// Pixels looked at on each side, so 2 is a 5 by 5 window.
    pub radius: usize,
    /// The furthest apart two colours can be, as a distance in red, green and
    /// blue, and still be averaged. Further apart is an edge, and is kept.
    pub cutoff: u32,
}

impl Default for Smoothing {
    fn default() -> Self {
        Self {
            radius: 2,
            cutoff: 48,
        }
    }
}

/// How the picture is made. The default keeps TA's pixels as they are, because its
/// dithering is the crisp speckle of the ground in the game (#6591).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct GroundOptions {
    /// For TA's maps only. TA:K paints with JPGs, which are left as they are.
    pub smoothing: Option<Smoothing>,
}

/// A map's ground picture and heightmap, corrected for the game's camera.
///
/// The heights are worked out at once. The picture is made a range of rows at a
/// time, because the whole of a large one is hundreds of megabytes.
///
/// A crop has to start on a multiple of 8 pixels, or the heightmap, which has a
/// sample every 8, cannot be cropped to match.
pub struct CorrectedGround<'a> {
    map: &'a Map,
    /// The ground's size in pixels.
    width: usize,
    height: usize,
    heights: Vec<u16>,
    /// How far [`CorrectedGround::lift`] raised each sample, or empty. For a tile, those
    /// along the edges are the same as the next ones in.
    lifts: Vec<u16>,
    north_strip: usize,
    /// The row that each pixel of the north strip takes its colour from. That is
    /// its own row where it has art.
    fill: Vec<u16>,
    /// For a tile, in place of `fill`.
    tile: Option<Tile>,
    art: Art<'a>,
}

/// How the art of a tile moves. See [`CorrectedGround::tile`].
struct Tile {
    height: usize,
    /// The height whose art stays where it is, in 256ths.
    base: usize,
    /// The row that each pixel within reach of the north or the south edge takes
    /// its colour from, for the rows of [`ends`].
    fill: Vec<u32>,
}

impl Tile {
    /// The row of the art that ground `high` up at row `z` shows, which may be
    /// outside the tile. `high` is in 256ths.
    fn source(&self, z: usize, high: usize) -> isize {
        // The nearest row, as in `fill_rows`.
        ((z * 512 + self.base + 256) as isize - high as isize).div_euclid(512)
    }

    /// The part of `fill` for row `z`, or nothing for a row between the ends.
    fn filled(&self, z: usize, width: usize) -> &[u32] {
        let mut from = 0;
        for end in ends(self.height) {
            if end.contains(&z) {
                return &self.fill[from + (z - end.start) * width..][..width];
            }
            from += end.len() * width;
        }
        &[]
    }
}

/// The rows of a tile `height` high that are near enough to its north and south
/// edges to need art from past them.
fn ends(height: usize) -> [Range<usize>; 2] {
    let north = MAX_SHIFT.min(height);
    [
        0..north,
        height.saturating_sub(MAX_SHIFT).max(north)..height,
    ]
}

enum Art<'a> {
    Tiles {
        tiles: &'a Tiles,
        palette: Box<Palette>,
        /// For the picture, and for [`CorrectedGround::even_rows`].
        smoothing: Option<Close>,
        even: Close,
    },
    Pictures {
        read: ReadFile<'a>,
        /// Those the last rows used, so that the next rows need not decode them
        /// again.
        decoded: HashMap<u32, Picture>,
    },
}

/// 1 for each pair of palette colours that may be averaged, by `256 * one + other`, and
/// how far to look.
type Close = (Vec<u8>, usize);

impl<'a> CorrectedGround<'a> {
    /// Works out the heights of `map`. `read` supplies `palettes/palette.pal`
    /// for a TA map, now, and the ground pictures of a TA:K map, as
    /// [`CorrectedGround::rows`] needs them.
    ///
    /// # Errors
    ///
    /// Fails if a TA map's palette is missing or cannot be read.
    pub fn new(map: &'a Map, read: ReadFile<'a>, options: GroundOptions) -> Result<Self, Error> {
        let (width, height, art) = match &map.ground {
            Ground::Tiles(tiles) => {
                let palette = Palette::read(&required(read, "palettes/palette.pal")?)?;
                let close = |by: Smoothing| (close_colours(&palette, by.cutoff), by.radius);
                let smoothing = options.smoothing.map(close);
                let even = close(Smoothing::default());
                let art = Art::Tiles {
                    tiles,
                    palette: Box::new(palette),
                    smoothing,
                    even,
                };
                (tiles.width(), tiles.height(), art)
            }
            Ground::Pictures(grid) => {
                let art = Art::Pictures {
                    read,
                    decoded: HashMap::new(),
                };
                (grid.width, grid.height, art)
            }
        };
        let (width, height) = (width * TILE_SIZE, height * TILE_SIZE);
        let north_strip = map.north_strip();
        Ok(Self {
            map,
            width,
            height,
            heights: heightmap(map, width / CELL, height / CELL, false),
            lifts: Vec::new(),
            north_strip,
            fill: fill(map, width, height, north_strip),
            tile: None,
            art,
        })
    }

    /// The same for a `map` that is a piece of ground to join to others. The art of
    /// ground `base` high stays where it is, and the rest moves by half its height
    /// above or below that, so level ground at the edges still meets the next piece.
    /// The heights along the edges are the map's own.
    ///
    /// Art from past the north or the south edge is filled in as
    /// [`CorrectedGround::north_strip`] says. That itself is 0 here.
    ///
    /// # Errors
    ///
    /// As [`CorrectedGround::new`] does.
    pub fn tile(
        map: &'a Map,
        base: u8,
        read: ReadFile<'a>,
        options: GroundOptions,
    ) -> Result<Self, Error> {
        let ground = Self::new(map, read, options)?;
        let mut ground = Self {
            heights: heightmap(map, ground.width / CELL, ground.height / CELL, true),
            north_strip: 0,
            fill: Vec::new(),
            tile: Some(Tile {
                height: ground.height,
                base: usize::from(base) * 256,
                fill: Vec::new(),
            }),
            ..ground
        };
        ground.fill_tile();
        Ok(ground)
    }

    /// Works out where the ends of a tile take their colours from. The heights
    /// decide which pixels have no art, so this follows each change to them.
    fn fill_tile(&mut self) {
        let Some(tile) = &mut self.tile else {
            return;
        };
        let (map, height) = (self.map, self.height);
        let sample_columns = self.width / SAMPLE + 1;
        let sea = map.sea_level as usize * 256;
        let mut fill = Vec::new();
        for rows in ends(height) {
            let from = fill.len();
            fill.resize(from + rows.len() * self.width, 0);
            // As far as the mirror image of any of the rows can be.
            let near = rows.start.saturating_sub(MAX_SHIFT)..(rows.end + MAX_SHIFT).min(height);
            for x in 0..self.width {
                let high =
                    |z| painted_height(map, x, z) + lift_at(&self.lifts, sample_columns, x, z);
                let column: Vec<usize> = near.clone().map(high).collect();
                let has_art = |row: usize| {
                    let source = tile.source(near.start + row, column[row]);
                    (0..height as isize).contains(&source)
                };
                for (line, z) in rows.clone().enumerate() {
                    let row = z - near.start;
                    let taken = if has_art(row) {
                        None
                    } else {
                        mirror_like(&column, sea, row, has_art, true)
                    };
                    let taken = near.start + taken.unwrap_or(row);
                    fill[from + line * self.width + x] = taken as u32;
                }
            }
        }
        tile.fill = fill;
    }

    /// The picture's width and height in pixels.
    pub fn size(&self) -> (usize, usize) {
        (self.width, self.height)
    }

    /// The heightmap's width and height: one sample each 8 pixels, and one at
    /// the far edge.
    pub fn samples(&self) -> (usize, usize) {
        (self.width / SAMPLE + 1, self.height / SAMPLE + 1)
    }

    /// The heightmap, row by row from the north west. 0 is height 0 and 65535
    /// is height 255, so an engine reads one elmo a unit with a minimum height
    /// of minus the sea level and a maximum of 255 minus it.
    pub fn heights(&self) -> &[u16] {
        &self.heights
    }

    /// Raises the ground to `heights`, and moves the art to suit. From the game's
    /// camera the picture looks as it did, where art left in place would be stretched
    /// over the new shape. It can be raised again.
    ///
    /// # Panics
    ///
    /// Panics if `heights` is not as long as [`CorrectedGround::heights`], or is
    /// lower anywhere.
    pub fn lift(&mut self, heights: Vec<u16>) {
        assert_eq!(heights.len(), self.heights.len(), "wrong number of samples");
        self.lifts.resize(heights.len(), 0);
        for (lift, (new, old)) in self.lifts.iter_mut().zip(heights.iter().zip(&self.heights)) {
            *lift += new.checked_sub(*old).expect("the ground was lowered");
        }
        self.heights = heights;
        if self.tile.is_some() {
            // The edges of a tile may be held where the ground inside was raised. The
            // art there moves with that ground, or it would be torn along the edge.
            let (columns, rows) = self.samples();
            let inside = |at: usize, count: usize| at.clamp(1, count - 2);
            for z in 0..rows {
                for x in 0..columns {
                    self.lifts[z * columns + x] =
                        self.lifts[inside(z, rows) * columns + inside(x, columns)];
                }
            }
            self.fill_tile();
        }
    }

    /// Moves the base of a tile to `base`, on the scale of
    /// [`CorrectedGround::heights`]. Call it before a [`CorrectedGround::lift`] that
    /// raises the ground at the base, whose art then stays where it is.
    ///
    /// # Panics
    ///
    /// Panics if this is not a tile.
    pub fn set_base(&mut self, base: u16) {
        let tile = self.tile.as_mut().expect("only a tile has a base");
        tile.base = usize::from(base) * 256 / 257;
    }

    /// How many rows at the north edge have some pixel with no art to take,
    /// because it would come from north of the picture. Such a pixel mirrors the
    /// ground nearest to it in its column that has art and is on the same side of
    /// the sea level.
    pub fn north_strip(&self) -> usize {
        self.north_strip
    }

    /// The corrected height at a place in pixels, from 0 to 255.
    pub fn height_at(&self, x: f32, z: f32) -> f32 {
        self.between(x, z, |sample| f32::from(self.heights[sample]) / 257.0)
    }

    /// Something known at each sample of the heights, at a place in pixels.
    pub fn between(&self, x: f32, z: f32, at: impl Fn(usize) -> f32) -> f32 {
        let (columns, rows) = self.samples();
        let along = |at: f32, count: usize| {
            let at = (at / SAMPLE as f32).clamp(0.0, (count - 1) as f32);
            let first = (at as usize).min(count - 2);
            (first, at - first as f32)
        };
        let (x, across) = along(x, columns);
        let (z, down) = along(z, rows);
        let at = |x: usize, z: usize| at(z * columns + x);
        let top = at(x, z) * (1.0 - across) + at(x + 1, z) * across;
        let bottom = at(x, z + 1) * (1.0 - across) + at(x + 1, z + 1) * across;
        top * (1.0 - down) + bottom * down
    }

    /// How many pixels south a thing on the ground at a pixel has to move for the
    /// game's camera to see it where it did before [`CorrectedGround::lift`].
    pub fn moved_south(&self, x: usize, z: usize) -> f32 {
        let lift = lift_at(&self.lifts, self.samples().0, x, z) as f32 / 256.0;
        if lift == 0.0 {
            return 0.0;
        }
        let seen = |z: f32| z - self.height_at(x as f32, z) / 2.0;
        let before = seen(z as f32) + lift / 2.0;
        let halves = (0..=2 * MAX_SHIFT).map(|half| half as f32 / 2.0);
        let south = halves
            .take_while(|south| z as f32 + south < self.height as f32)
            .find(|south| seen(z as f32 + south) >= before);
        south.unwrap_or(0.0)
    }

    /// Fills `out` with rows of the picture, as red, green and blue.
    ///
    /// The work is shared between threads. Ask for many rows at once, up to
    /// what memory allows: each call also needs up to 128 rows north of them.
    ///
    /// # Errors
    ///
    /// Fails if a TA:K picture is missing, cannot be decoded, is over 4096
    /// pixels a side or is smaller than the map says, or if these rows need
    /// more than 256 MiB of pictures.
    ///
    /// # Panics
    ///
    /// Panics if `rows` runs past the picture, or `out` is not three bytes for
    /// each of their pixels.
    pub fn rows(&mut self, rows: Range<usize>, out: &mut [u8]) -> Result<(), Error> {
        self.fill_rows(rows, out, false)
    }

    /// The same with TA's dithering averaged out, whatever the options. This is not
    /// for show. It is to tell what the ground is painted as from.
    ///
    /// # Errors
    ///
    /// As [`CorrectedGround::rows`] does.
    ///
    /// # Panics
    ///
    /// As [`CorrectedGround::rows`] does.
    pub fn even_rows(&mut self, rows: Range<usize>, out: &mut [u8]) -> Result<(), Error> {
        self.fill_rows(rows, out, true)
    }

    fn fill_rows(&mut self, rows: Range<usize>, out: &mut [u8], even: bool) -> Result<(), Error> {
        let stride = self.width * 3;
        assert!(rows.end <= self.height, "rows past the end of the picture");
        assert_eq!(out.len(), rows.len() * stride, "wrong size for the rows");
        if rows.is_empty() {
            return Ok(());
        }
        if let Some(tile) = self.tile.take() {
            let filled = self.fill_tile_rows(&tile, rows, out, even);
            self.tile = Some(tile);
            return filled;
        }
        let first = rows.start.saturating_sub(MAX_SHIFT);
        // Those of the strip can take from further south than they are.
        let fill = self.fill.get(rows.start * self.width..).unwrap_or(&[]);
        let furthest = fill.iter().max().map_or(0, |&row| usize::from(row) + 1);
        let source = self.source(first..rows.end.max(furthest), even)?;
        let (map, columns) = (self.map, self.samples().0);
        let (lifts, fill, width) = (&self.lifts, &self.fill, self.width);
        in_bands(out, stride, |band, out| {
            for (z, out) in (rows.start + band..).zip(out.chunks_exact_mut(stride)) {
                for (x, pixel) in out.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                    let z = fill.get(z * width + x).map_or(z, |&row| row.into());
                    // In 512ths of a pixel.
                    let from = (z * 512).saturating_sub(painted_height(map, x, z));
                    // By the north edge there is no art so far north, so what there is
                    // is stretched.
                    let from = from - lift_at(lifts, columns, x, z).min(from / 2);
                    // The nearest row, because a blend of two would blur the art.
                    let row = (from + 256) / 512;
                    let at = (row - first) * stride + x * 3;
                    pixel.copy_from_slice(&source[at..at + 3]);
                }
            }
        });
        Ok(())
    }

    /// [`CorrectedGround::fill_rows`] for a tile.
    fn fill_tile_rows(
        &mut self,
        tile: &Tile,
        rows: Range<usize>,
        out: &mut [u8],
        even: bool,
    ) -> Result<(), Error> {
        let (width, stride) = (self.width, self.width * 3);
        let taken = rows.clone().flat_map(|z| tile.filled(z, width));
        let (low, high) = taken.fold((rows.start, rows.end - 1), |(low, high), &row| {
            (low.min(row as usize), high.max(row as usize))
        });
        let first = low.saturating_sub(MAX_SHIFT);
        let last = (high + MAX_SHIFT).min(self.height - 1);
        let source = self.source(first..last + 1, even)?;
        let (map, lifts, columns) = (self.map, &self.lifts, self.samples().0);
        in_bands(out, stride, |band, out| {
            for (z, out) in (rows.start + band..).zip(out.chunks_exact_mut(stride)) {
                let fill = tile.filled(z, width);
                for (x, pixel) in out.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                    let z = fill.get(x).map_or(z, |&row| row as usize);
                    let high = painted_height(map, x, z) + lift_at(lifts, columns, x, z);
                    // A column that is all too high or too low has no art to take.
                    let row = tile.source(z, high).clamp(first as isize, last as isize);
                    let at = (row as usize - first) * stride + x * 3;
                    pixel.copy_from_slice(&source[at..at + 3]);
                }
            }
        });
        Ok(())
    }

    /// Rows of the picture as it was painted, smoothed as the options or `even` say.
    fn source(&mut self, rows: Range<usize>, even: bool) -> Result<Vec<u8>, Error> {
        let (width, height) = (self.width, self.height);
        let stride = width * 3;
        let mut out = vec![0; rows.len() * stride];
        match &mut self.art {
            Art::Tiles {
                tiles,
                palette,
                smoothing,
                even: table,
            } => {
                let colours = &palette.0;
                let tiles: &Tiles = tiles;
                let smoothing = if even {
                    Some(&*table)
                } else {
                    smoothing.as_ref()
                };
                in_bands(&mut out, stride, |band, out| {
                    let start = rows.start + band;
                    let end = start + out.len() / stride;
                    match smoothing {
                        None => {
                            let numbers = tile_rows(tiles, start..end);
                            for (pixel, &number) in
                                out.as_chunks_mut::<3>().0.iter_mut().zip(&numbers)
                            {
                                pixel.copy_from_slice(&colours[usize::from(number)]);
                            }
                        }
                        Some((close, radius)) => {
                            let above = start.saturating_sub(*radius);
                            let below = (end + *radius).min(height);
                            let numbers = tile_rows(tiles, above..below);
                            let window = Window {
                                numbers: &numbers,
                                width,
                                radius: *radius,
                                colours,
                                close,
                            };
                            for (z, out) in (start..end).zip(out.chunks_exact_mut(stride)) {
                                window.smooth(z - above, out);
                            }
                        }
                    }
                });
            }
            Art::Pictures { read, decoded } => {
                let Ground::Pictures(grid) = &self.map.ground else {
                    unreachable!("the art was chosen from the ground");
                };
                let cells = rows.start / TILE_SIZE..rows.end.div_ceil(TILE_SIZE);
                let used = &grid.cells[cells.start * grid.width..cells.end * grid.width];
                let wanted: HashSet<u32> = used.iter().map(|cell| cell.picture).collect();
                decoded.retain(|picture, _| wanted.contains(picture));
                // Every new picture's size is added up before any is decoded.
                let mut held: usize = decoded.values().map(|p| p.pixels.len() * 3).sum();
                let mut new = HashSet::new();
                for cell in used {
                    if decoded.contains_key(&cell.picture) || !new.insert(cell.picture) {
                        continue;
                    }
                    let path = cell.path();
                    let (wide, high) = Picture::size(&required(*read, &path)?)
                        .map_err(|error| named(error, &path))?;
                    held += wide * high * 3;
                    if held > MAX_DECODED {
                        return Err(Error::BadPicture(format!(
                            "with {path}, the map's pictures need more than {MAX_DECODED} bytes at once"
                        )));
                    }
                }
                for cell in used {
                    if let Entry::Vacant(slot) = decoded.entry(cell.picture) {
                        let path = cell.path();
                        let picture = Picture::read(&required(*read, &path)?)
                            .map_err(|error| named(error, &path))?;
                        slot.insert(picture);
                    }
                }
                for (z, out) in rows.clone().zip(out.chunks_exact_mut(stride)) {
                    let line = (z / TILE_SIZE) * grid.width;
                    for (cell, out) in grid.cells[line..line + grid.width]
                        .iter()
                        .zip(out.as_chunks_mut::<{ TILE_SIZE * 3 }>().0)
                    {
                        let picture = &decoded[&cell.picture];
                        let left = usize::from(cell.column) * TILE_SIZE;
                        let top = usize::from(cell.row) * TILE_SIZE;
                        if left + TILE_SIZE > picture.width || top + TILE_SIZE > picture.height {
                            return Err(Error::BadPicture(format!(
                                "{} is {} by {}, too small for the square the map takes from it",
                                cell.path(),
                                picture.width,
                                picture.height
                            )));
                        }
                        let from = (top + z % TILE_SIZE) * picture.width + left;
                        out.copy_from_slice(picture.pixels[from..from + TILE_SIZE].as_flattened());
                    }
                }
            }
        }
        Ok(out)
    }
}

/// `error` with the picture's path in it.
fn named(error: Error, path: &str) -> Error {
    match error {
        Error::BadPicture(why) => Error::BadPicture(format!("{path}: {why}")),
        other => other,
    }
}

fn required(read: ReadFile, path: &str) -> Result<Vec<u8>, Error> {
    read(path)?.ok_or_else(|| Error::Missing(path.to_string()))
}

/// The palette colours of whole rows of TA's ground.
fn tile_rows(tiles: &Tiles, rows: Range<usize>) -> Vec<u8> {
    let mut out = Vec::with_capacity(rows.len() * tiles.width() * TILE_SIZE);
    for z in rows {
        let line = (z / TILE_SIZE) * tiles.width();
        for &number in &tiles.grid()[line..line + tiles.width()] {
            let tile = tiles.tile(number).expect("the map was read with its tiles");
            out.extend_from_slice(&tile[(z % TILE_SIZE) * TILE_SIZE..][..TILE_SIZE]);
        }
    }
    out
}

fn close_colours(palette: &Palette, cutoff: u32) -> Vec<u8> {
    let limit = cutoff.saturating_mul(cutoff);
    let mut close = Vec::with_capacity(256 * 256);
    for one in palette.0 {
        for other in palette.0 {
            let distance: u32 = one
                .iter()
                .zip(other)
                .map(|(&a, b)| u32::from(a.abs_diff(b)).pow(2))
                .sum();
            close.push(u8::from(distance <= limit));
        }
    }
    close
}

struct Window<'a> {
    /// Palette colours of whole rows.
    numbers: &'a [u8],
    width: usize,
    radius: usize,
    colours: &'a [[u8; 3]; 256],
    close: &'a [u8],
}

impl Window<'_> {
    /// Fills `out` with row `z` of `numbers`, smoothed. The window is cut off
    /// at the edges.
    fn smooth(&self, z: usize, out: &mut [u8]) {
        let height = self.numbers.len() / self.width;
        let lines = z.saturating_sub(self.radius)..(z + self.radius + 1).min(height);
        for (x, pixel) in out.as_chunks_mut::<3>().0.iter_mut().enumerate() {
            let own = usize::from(self.numbers[z * self.width + x]);
            let close = &self.close[own * 256..][..256];
            let from = x.saturating_sub(self.radius);
            let to = (x + self.radius + 1).min(self.width);
            let (mut sum, mut count) = ([0; 3], 0);
            for line in lines.clone() {
                for &number in &self.numbers[line * self.width..][from..to] {
                    let weight = u32::from(close[usize::from(number)]);
                    count += weight;
                    for (sum, &value) in sum.iter_mut().zip(&self.colours[usize::from(number)]) {
                        *sum += weight * u32::from(value);
                    }
                }
            }
            // A colour is always close to itself, so `count` is at least 1.
            for (value, sum) in pixel.iter_mut().zip(sum) {
                *value = ((sum + count / 2) / count) as u8;
            }
        }
    }
}

/// Splits `out` into a band of whole rows for each core, and calls `fill` with
/// the first row of each.
fn in_bands(out: &mut [u8], stride: usize, fill: impl Fn(usize, &mut [u8]) + Sync) {
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let rows = (out.len() / stride).div_ceil(cores).max(1);
    thread::scope(|scope| {
        for (band, out) in out.chunks_mut(rows * stride).enumerate() {
            let fill = &fill;
            scope.spawn(move || fill(band * rows, out));
        }
    });
}

/// The map's height at a pixel as the art was painted against it, in 256ths. A
/// cell's height stands at its north west corner.
fn painted_height(map: &Map, x: usize, z: usize) -> usize {
    let along = |at: usize, count: usize| {
        let cell = (at / CELL).min(count - 1);
        let next = (cell + 1).min(count - 1);
        (cell, next, at % CELL)
    };
    let (west, east, across) = along(x, map.width);
    let (north, south, down) = along(z, map.height);
    let at = |x: usize, z: usize| usize::from(map.heights[z * map.width + x]);
    let top = at(west, north) * (CELL - across) + at(east, north) * across;
    let bottom = at(west, south) * (CELL - across) + at(east, south) * across;
    top * (CELL - down) + bottom * down
}

/// How far the ground was raised at a pixel, in 256ths.
fn lift_at(lifts: &[u16], columns: usize, x: usize, z: usize) -> usize {
    if lifts.is_empty() {
        return 0;
    }
    let (first, across, down) = (z / SAMPLE * columns + x / SAMPLE, x % SAMPLE, z % SAMPLE);
    let row = |at: usize| {
        usize::from(lifts[at]) * (SAMPLE - across) + usize::from(lifts[at + 1]) * across
    };
    let sum = row(first) * (SAMPLE - down) + row(first + columns) * down;
    // One unit of height is 257 in a sample.
    sum * 256 / (SAMPLE * SAMPLE * 257)
}

impl Map {
    /// [`CorrectedGround::north_strip`], which needs only the map.
    pub fn north_strip(&self) -> usize {
        let (width, height) = match &self.ground {
            Ground::Tiles(tiles) => (tiles.width(), tiles.height()),
            Ground::Pictures(grid) => (grid.width, grid.height),
        };
        north_strip(self, width * TILE_SIZE, height * TILE_SIZE)
    }
}

fn north_strip(map: &Map, width: usize, height: usize) -> usize {
    (0..height.min(MAX_SHIFT))
        .rev()
        .find(|&z| (0..width).any(|x| z * 512 < painted_height(map, x, z)))
        .map_or(0, |z| z + 1)
}

/// The row that each pixel of the first `strip` rows takes its colour from.
///
/// The game never shows a pixel with no art, because it is past the top of the
/// screen. It mirrors the nearest ground that does show, as far as that goes. Ground
/// under water takes from ground at least as deep, so that a sea does not show
/// the grass of its shore.
fn fill(map: &Map, width: usize, height: usize, strip: usize) -> Vec<u16> {
    let rows = height.min(2 * MAX_SHIFT);
    let mut out: Vec<u16> = (0..strip)
        .flat_map(|z| std::iter::repeat_n(z as u16, width))
        .collect();
    let sea = map.sea_level as usize * 256;
    for x in 0..width {
        let column: Vec<usize> = (0..rows).map(|z| painted_height(map, x, z)).collect();
        let has_art = |z: usize| z * 512 >= column[z];
        for z in (0..strip).filter(|&z| !has_art(z)) {
            if let Some(row) = mirror_like(&column, sea, z, has_art, false) {
                out[z * width + x] = row as u16;
            }
        }
    }
    out
}

/// The place in a `column` of heights that `at`, which has no art, takes its colour
/// from. Ground on the same side of the sea comes first.
fn mirror_like(
    column: &[usize],
    sea: usize,
    at: usize,
    has_art: impl Fn(usize) -> bool,
    by_side: bool,
) -> Option<usize> {
    let (own, rows) = (column[at], column.len());
    let like = |row: usize| {
        if own <= sea {
            column[row] <= own
        } else {
            column[row] > sea
        }
    };
    let same_side = |row: usize| (column[row] <= sea) == (own <= sea);
    let same = |row: usize| has_art(row) && same_side(row);
    let best = |row: usize| has_art(row) && like(row);
    // One row over and over is a streak, so a tile takes the mirror image even where
    // that is a little shallower than the pixel.
    let image = |row: usize| if by_side { same(row) } else { best(row) };
    mirror(at, rows, best, image)
        .or_else(|| mirror(at, rows, same, same))
        .or_else(|| mirror(at, rows, &has_art, &has_art))
}

/// The mirror image of `at`, of `count`, in the nearest edge of those that `fits`
/// takes, or that edge where `image_fits` does not take the image.
fn mirror(
    at: usize,
    count: usize,
    fits: impl Fn(usize) -> bool,
    image_fits: impl Fn(usize) -> bool,
) -> Option<usize> {
    let (edge, image) = (1..count).find_map(|away| {
        let south = Some(at + away).filter(|&row| row < count && fits(row));
        let north = || at.checked_sub(away).filter(|&row| fits(row));
        south
            .map(|edge| (edge, Some(edge + away - 1)))
            .or_else(|| north().map(|edge| (edge, (edge + 1).checked_sub(away))))
    })?;
    let image = image.filter(|&row| row < count && image_fits(row));
    Some(image.unwrap_or(edge))
}

/// The heightmap for `columns` by `rows` cells of the map.
///
/// A byte says the true height is within half a unit of it, so the grid is
/// blurred and each sample then held to that. Slopes lose their steps, and a
/// cliff can lose no more than one unit. A sample also stays on its own side of
/// the sea level, where the sea level itself is under water. With `hold_edges` the
/// cells along the edges stay at their bytes.
fn heightmap(map: &Map, columns: usize, rows: usize, hold_edges: bool) -> Vec<u16> {
    let sea = map.sea_level as f32;
    let bytes: Vec<u8> = map
        .heights
        .chunks_exact(map.width)
        .take(rows)
        .flat_map(|row| &row[..columns])
        .copied()
        .collect();
    let bounds: Vec<(f32, f32)> = bytes
        .iter()
        .enumerate()
        .map(|(cell, &byte)| {
            let under = u32::from(byte) <= map.sea_level;
            let byte = f32::from(byte);
            let (x, z) = (cell % columns, cell / columns);
            if hold_edges && (x == 0 || z == 0 || x + 1 == columns || z + 1 == rows) {
                return (byte, byte);
            }
            let high = (byte + 0.5).min(255.0);
            (
                (byte - 0.5).max(0.0),
                if under { high.min(sea) } else { high },
            )
        })
        .collect();

    let mut heights: Vec<f32> = bytes.iter().map(|&byte| f32::from(byte)).collect();
    // Wide first, to turn long flat treads into ramps.
    for radius in [8, 4, 2, 1] {
        for _ in 0..4 {
            heights = blur(&heights, columns, rows, radius);
            for (height, &(low, high)) in heights.iter_mut().zip(&bounds) {
                *height = height.clamp(low, high);
            }
        }
    }

    // Twice as many samples as cells and one more, with the last row and column
    // of cells repeated to the far edge. Halfway samples are the mean of their
    // neighbours, which cannot overshoot at a cliff.
    let (wide, high) = (columns * 2 + 1, rows * 2 + 1);
    let at = |x: usize, z: usize| heights[z.min(rows - 1) * columns + x.min(columns - 1)];
    let mut out = Vec::with_capacity(wide * high);
    for z in 0..high {
        for x in 0..wide {
            let sum = at(x / 2, z / 2)
                + at(x.div_ceil(2), z / 2)
                + at(x / 2, z.div_ceil(2))
                + at(x.div_ceil(2), z.div_ceil(2));
            out.push((sum / 4.0 * 257.0).round() as u16);
        }
    }
    out
}

/// The mean of each sample's neighbours, along the rows and then down the
/// columns. The edge samples stand for those past them.
fn blur(heights: &[f32], columns: usize, rows: usize, radius: usize) -> Vec<f32> {
    let pass = |from: &[f32], count: usize, step: usize, line: usize| {
        let mut out = vec![0.0; from.len()];
        for start in (0..from.len() / count).map(|n| n * line) {
            for i in 0..count {
                let sum: f32 = (0..=radius * 2)
                    .map(|k| from[start + (i + k).saturating_sub(radius).min(count - 1) * step])
                    .sum();
                out[start + i * step] = sum / (radius * 2 + 1) as f32;
            }
        }
        out
    };
    let across = pass(heights, columns, 1, columns);
    pass(&across, rows, columns, 1)
}
