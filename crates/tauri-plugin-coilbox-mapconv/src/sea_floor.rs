//! The floor of the sea in the colour of the world that the author gave the map (issue
//! #6687). Total Annihilation draws no water, so the picture on the floor is the sea. On an
//! author's own ground there is sand there, which shows through the water of any world.
//!
//! It is the layer of `ground_pass.rs` over the terrain tiles. `tile_ground.rs` paints the
//! floor of the tiles by the same rule, because nothing but marks may be painted on a tile's
//! square after its blocks are fitted.
//! `src/mapconv/seaFloor.ts` has the same rule for the 3D view.

use std::sync::OnceLock;
use std::thread;

use serde::{Deserialize, Serialize};

use crate::ground_pass::{Keys, Layer, MapHeights};
use crate::ground_picture::{Ground, SOLID};
use crate::ta_water::{Paint, Shows};
use crate::tile_blend::fall;
use crate::tile_ground::{Floor, SLOPE_REACH, SQUARE};
use crate::Cancel;

/// The depth in elmos at which nothing is left of the author's floor.
const FADE: f64 = 4.0;

/// How much brighter and darker the speckle is at most, of the sea's own colour. Its values
/// are spread evenly, so its brightness varies by 0.12 of the mean, as that of Total
/// Annihilation's seas of ice and of its green planet does.
const SPECKLE: f32 = 0.208;

/// The mean colour of the picture of lava, which is that of Barathrum in `worlds.ts`.
const LAVA: [i16; 3] = [178, 28, 0];

/// What the sea of a world is painted as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Water,
    Lava,
    Cloud,
}

/// The sea that the floor is painted as.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct SeaFloor {
    /// The water that it is painted for.
    pub paint: Paint,
    /// The mean colour that it is to be seen in.
    pub colour: [u8; 3],
    pub kind: Kind,
}

/// A picture that repeats. `scripts/build-sea-floor.mjs` makes them.
struct Pattern {
    side: usize,
    pixels: Vec<[u8; 3]>,
}

impl Pattern {
    fn read(bytes: &[u8]) -> Self {
        let picture = image::load_from_memory(bytes)
            .expect("the picture comes with coilbox")
            .into_rgb8();
        Self {
            side: picture.width() as usize,
            pixels: picture.pixels().map(|pixel| pixel.0).collect(),
        }
    }

    fn at(&self, (x, y): (usize, usize)) -> [u8; 3] {
        self.pixels[y % self.side * self.side + x % self.side]
    }

    fn lava() -> &'static Self {
        static READ: OnceLock<Pattern> = OnceLock::new();
        READ.get_or_init(|| Self::read(include_bytes!("../../../shared/sea-floor/lava-floor.png")))
    }

    fn speckle() -> &'static Self {
        static READ: OnceLock<Pattern> = OnceLock::new();
        READ.get_or_init(|| Self::read(include_bytes!("../../../shared/sea-floor/sea-speckle.png")))
    }
}

fn mix(from: [u8; 3], to: [u8; 3], share: f32) -> [u8; 3] {
    std::array::from_fn(|n| {
        let (from, to) = (f32::from(from[n]), f32::from(to[n]));
        (from + (to - from) * share).round() as u8
    })
}

impl SeaFloor {
    /// How much of the floor at `depth` is the sea's.
    fn share(depth: f32) -> f32 {
        1.0 - fall(f64::from(depth), FADE) as f32
    }

    /// The colour that the sea is seen in at a pixel of the map.
    pub(crate) fn seen_at(&self, at: (usize, usize)) -> [u8; 3] {
        match self.kind {
            Kind::Cloud => self.colour,
            Kind::Lava => {
                let picture = Pattern::lava().at(at);
                std::array::from_fn(|n| {
                    let off = i16::from(self.colour[n]) - LAVA[n];
                    (i16::from(picture[n]) + off).clamp(0, 255) as u8
                })
            }
            Kind::Water => {
                let speckle = (f32::from(Pattern::speckle().at(at)[0]) - 128.0) / 127.0;
                self.colour.map(|part| {
                    let part = f32::from(part);
                    // No further up than white, or the mean of a bright sea would be darker.
                    let most = (part * SPECKLE).min(255.0 - part);
                    (part + speckle * most).round() as u8
                })
            }
        }
    }

    /// What to put on the bare floor `pixel`, at `depth` and at a pixel of the map. `slope`
    /// is as [`Paint::put_on_slope`] has it.
    pub(crate) fn put(
        &self,
        pixel: [u8; 3],
        depth: f32,
        slope: impl FnOnce() -> f32,
        at: (usize, usize),
    ) -> [u8; 3] {
        let share = Self::share(depth);
        if share <= 0.0 {
            return pixel;
        }
        let sea = self
            .paint
            .put_on_slope(Shows::Sea, depth, slope, self.seen_at(at));
        mix(pixel, sea, share)
    }

    /// The colour that a join of tiles is to take the bare floor `pixel` for at `depth`.
    pub(crate) fn as_seen(&self, pixel: [u8; 3], depth: f32) -> [u8; 3] {
        mix(pixel, self.colour, Self::share(depth))
    }
}

/// Paints the sea floor of `ground`, which can be a part of the map, but for the squares of
/// the map that are `tiled`. A hole stays as it is.
pub(crate) fn paint_ground(
    ground: &mut Ground,
    floor: &Floor,
    tiled: impl Fn(usize, usize) -> bool + Sync,
    cancel: &Cancel,
) -> Result<(), String> {
    let channels = ground.channels;
    let line = SQUARE * channels;
    let stride = ground.size.0 as usize * channels;
    let (first_column, first_row) = ground.corner;
    let paint_row = |row: usize, pixels: &mut [u8]| {
        for column in 0..stride / line {
            let on_map = (first_column + column, first_row + row);
            if tiled(on_map.0, on_map.1) || !floor.is_wet(on_map) {
                continue;
            }
            let places = (0..SQUARE).map(|y| y * stride + column * line);
            let mut square: Vec<u8> = places
                .clone()
                .flat_map(|at| pixels[at..at + line].chunks_exact(channels))
                .flat_map(|pixel| &pixel[..3])
                .copied()
                .collect();
            floor.paint_bare(on_map, &mut square);
            for (at, painted) in places.zip(square.as_chunks::<{ SQUARE * 3 }>().0) {
                let own = pixels[at..at + line].chunks_exact_mut(channels);
                for (own, painted) in own.zip(painted.as_chunks::<3>().0) {
                    if own.get(3).is_none_or(|&alpha| alpha >= SOLID) {
                        own[..3].copy_from_slice(painted);
                    }
                }
            }
        }
    };
    let rows = ground.size.1 as usize / SQUARE;
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let share = rows.div_ceil(cores).max(1);
    let row_bytes = stride * SQUARE;
    thread::scope(|scope| {
        for (n, pixels) in ground.pixels.chunks_mut(share * row_bytes).enumerate() {
            let paint_row = &paint_row;
            scope.spawn(move || {
                for (row, pixels) in pixels.chunks_exact_mut(row_bytes).enumerate() {
                    if cancel.check().is_err() {
                        return;
                    }
                    paint_row(n * share + row, pixels);
                }
            });
        }
    });
    cancel.check()
}

/// The painted sea floor as a layer on the ground.
pub(crate) struct PaintedFloor<'a> {
    pub sea: &'a SeaFloor,
    /// Which squares of the map show a tile, row by row.
    pub tiled: Vec<bool>,
    /// Those of the finished map.
    pub heights: &'a MapHeights,
}

impl PaintedFloor<'_> {
    /// How many squares there are across the map.
    fn across(&self) -> usize {
        (self.heights.samples.0 - 1) * 8 / SQUARE
    }
}

impl Layer for PaintedFloor<'_> {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        keys.all(&("sea floor", self.sea))?;
        for (row, tiled) in self.tiled.chunks(self.across()).enumerate() {
            let north = (row * SQUARE) as f64;
            keys.between(north, north + SQUARE as f64, &tiled)?;
        }
        keys.heights(self.heights, SLOPE_REACH)
    }

    fn draw(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        let MapHeights {
            words,
            range,
            samples,
            ..
        } = self.heights;
        let floor = Floor::new(&self.sea.paint, samples.0, words, *range).with_sea(Some(self.sea));
        let across = self.across();
        let tiled = |column, row| self.tiled[row * across + column];
        paint_ground(ground, &floor, tiled, cancel)
    }
}

#[cfg(test)]
pub(crate) mod tests;
