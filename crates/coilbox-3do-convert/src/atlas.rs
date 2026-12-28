//! Pack the tiles a `.3do` names into one sheet.
//!
//! An `.s3o` names a single texture and every face samples it, which is what a
//! lego unit is: one model, one texture, one export. A `.3do` is not built that
//! way. Each face names its own tile in `unittextures/tatex/` and stretches
//! over the whole of it, so a unit is drawn from dozens of small tiles and
//! carries no texture coordinates at all.
//!
//! Opening one is therefore a conversion rather than a read, and this is the
//! part that converts: the tiles go into one sheet and every face gets real
//! coordinates onto it. After this a `.3do` unit is an ordinary unit, and an
//! export writes it as an `.s3o` with nothing special about it.
//!
//! Two details that would otherwise show up as visible faults.
//!
//! Every tile is drawn with a one pixel border of its own edge pixels, and the
//! coordinates handed back sit half a texel inside that. A face stretched over
//! a whole tile samples right up to the edge, so without the border the filter
//! blends in whichever tile was packed next to it and every face is fringed
//! with the wrong colour.
//!
//! Faces the format gives a flat palette colour rather than a texture also get
//! a tile of their own: the caller reads `unittextures/tatex/palette.pal` and
//! hands this module one small tile per entry a model actually uses, coloured
//! straight from that file. An entry nothing could resolve, because there is no
//! `palette.pal` to be found or the face names an index outside the 256 it
//! holds, falls back to a plain [`PALETTE_TILE`], and the caller counts those.
//!
//! One sheet does not have to be one model. A batch conversion packs every tile
//! a whole folder of models names into a single sheet, so the game binds one
//! texture for the lot, and [`crate::Sheet`] records where each tile landed.

use std::collections::BTreeMap;

use image::RgbaImage;

/// Pixels of edge-copy around every tile. One is enough: a bilinear filter
/// reaches half a texel past the edge, and the coordinates are inset by that.
pub const BORDER: u32 = 1;

/// The smallest sheet worth making, and the largest.
///
/// A unit with four tiles does not need a 2048 sheet, and no unit needs more
/// than the largest: Balanced Annihilation's heaviest model names 25 tiles, and
/// TA tiles are 32 or 64 pixels square.
const MIN_SIDE: u32 = 64;
pub const MAX_SIDE: u32 = 2048;

/// What the fallback flat-colour tile is drawn in, for a palette entry nothing
/// could resolve. Also the side of every flat-colour tile, resolved or not,
/// which is a size rather than a shape: nothing is drawn on one.
pub const PALETTE_TILE_SIDE: u32 = 8;

/// What the fallback flat-colour tile is drawn in, for a palette entry nothing
/// could resolve.
///
/// Mid grey rather than a guess at the colour. A face drawn in a colour coilbox
/// does not have is better plainly wrong than confidently wrong, and the count
/// the caller keeps says how many took it.
///
/// Alpha zero, because on an `.s3o` the first texture's alpha is the
/// team-colour mask rather than transparency. A palette face is not a region
/// the player's colour belongs on, resolved or not.
pub const PALETTE_GREY: [u8; 4] = [128, 128, 128, 0];

/// The name the fallback flat-colour tile is filed under, which no `.3do`
/// texture name can collide with: the format stores names without a path
/// separator.
pub const PALETTE_TILE: &str = "/palette";

/// The name a resolved palette entry's own tile is filed under, distinct for
/// every entry a model actually uses so two different colours never collapse
/// onto one tile, and safe from the same collision [`PALETTE_TILE`] is.
pub fn palette_tile_name(entry: i32) -> String {
    format!("/palette/{entry}")
}

/// Where one tile sits on the sheet, as texture coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub u0: f32,
    pub v0: f32,
    pub u1: f32,
    pub v1: f32,
}

impl Rect {
    /// The point a face's corner lands on, given where that corner sits on the
    /// tile. A `.3do` face takes the tile's own corners, so this is a plain
    /// interpolation.
    pub fn at(&self, u: f32, v: f32) -> [f32; 2] {
        [
            self.u0 + (self.u1 - self.u0) * u,
            self.v0 + (self.v1 - self.v0) * v,
        ]
    }

    /// The coordinates a tile at `left, top` and `width` by `height` pixels
    /// hands to a face, on a sheet `side` pixels square.
    ///
    /// The one place the two conventions this sheet is drawn under are written
    /// down, so a caller reading a [`crate::Sheet`] back off disk cannot arrive
    /// at coordinates half a texel or a whole flip away from the ones
    /// [`pack`] handed out.
    ///
    /// Half a texel in from each edge, which is where a filter samples the
    /// outermost pixel's centre rather than the boundary between two.
    ///
    /// Rows counted from the top, because the sheet is a PNG and the engine
    /// loads a PNG top row first: `CBitmap::Load` sets `IL_ORIGIN_UPPER_LEFT`
    /// for anything that is not a `.dds` (`rts/Rendering/Textures/Bitmap.cpp`
    /// line 1308), and an `.s3o`'s UVs reach the shader as they are written. So
    /// `v` of zero is the top row of the file. Seen in a windowed engine for
    /// #4174, on a Splinter Faction unit painted with a PNG.
    pub fn for_tile(left: u32, top: u32, width: u32, height: u32, side: u32) -> Self {
        let scale = side as f32;
        let row = |y: f32| y / scale;
        Self {
            u0: (left as f32 + 0.5) / scale,
            v0: row(top as f32 + 0.5),
            u1: (left as f32 + width as f32 - 0.5) / scale,
            v1: row(top as f32 + height as f32 - 0.5),
        }
    }
}

/// Where one tile sits on the sheet, in pixels, not counting the border drawn
/// around it. What the sidecar records, and what [`Rect::for_tile`] turns into
/// the coordinates a face uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Placement {
    pub left: u32,
    pub top: u32,
    pub width: u32,
    pub height: u32,
}

/// One tile to pack: its name and its pixels.
pub struct Tile {
    pub name: String,
    pub image: RgbaImage,
}

pub struct Packed {
    pub image: RgbaImage,
    /// Where each tile ended up, by name.
    pub rects: BTreeMap<String, Rect>,
    /// The same answer in pixels, which is what the sidecar records. Kept
    /// beside `rects` rather than derived from it, because going back from
    /// coordinates to pixels means undoing a half-texel inset and a flip and
    /// rounding the result, and a sheet whose tiles have moved by a pixel draws
    /// every unit fringed.
    pub placements: BTreeMap<String, Placement>,
}

/// Pack `tiles` into one square sheet.
///
/// Always square and always a power of two, because that is what every game's
/// unit textures are and what the oldest hardware a Spring game runs on wants.
/// The sheet grows by doubling until everything fits, so a small unit gets a
/// small sheet.
///
/// A flat-colour tile the format gives a face rather than a texture is just
/// another [`Tile`] by the time it reaches here: the caller builds it, named
/// [`PALETTE_TILE`] or [`palette_tile_name`], before packing.
///
/// Borrows rather than takes, because a batch that overflows the cap drops a
/// tile and tries the rest again, and a packer that ate its argument would
/// leave it nothing to try with.
pub fn pack(tiles: &[Tile]) -> Result<Packed, String> {
    if tiles.is_empty() {
        return Err("this model names no textures at all".into());
    }

    // Tallest first, which is what makes a shelf packer tight rather than
    // leaving a band of dead space above every short tile on a shelf.
    let mut order: Vec<&Tile> = tiles.iter().collect();
    order.sort_by(|a, b| {
        b.image
            .height()
            .cmp(&a.image.height())
            .then_with(|| a.name.cmp(&b.name))
    });

    let mut side = MIN_SIDE;
    loop {
        if let Some(placed) = try_pack(&order, side) {
            return Ok(draw(&order, &placed, side));
        }
        if side >= MAX_SIDE {
            return Err(too_many(order.len()));
        }
        side *= 2;
    }
}

/// What to say of `count` textures that the largest sheet has no room for.
pub fn too_many(count: usize) -> String {
    format!("{count} textures do not fit on a {MAX_SIDE} pixel sheet")
}

/// The pixels of the largest sheet.
pub const MAX_PIXELS: u64 = MAX_SIDE as u64 * MAX_SIDE as u64;

/// Takes the pixels that `image` needs on a sheet off what is `left` of one, with
/// its border and `margin` more on each side. False when they are not there: no
/// way to pack the images fits them all then, so there is no need to read more.
pub fn take_room(left: &mut u64, image: &RgbaImage, margin: u32) -> bool {
    let around = 2 * u64::from(BORDER + margin);
    let needs = (u64::from(image.width()) + around) * (u64::from(image.height()) + around);
    let after = left.checked_sub(needs);
    *left = after.unwrap_or(0);
    after.is_some()
}

/// Where each tile goes on a sheet of this size, or nothing if they do not fit.
///
/// A shelf packer: fill a row left to right, and start a new row below when the
/// next tile does not fit. Tiles are near enough all one size in a `.3do`, so
/// the cleverer packers buy nothing here.
fn try_pack(tiles: &[&Tile], side: u32) -> Option<Vec<(u32, u32)>> {
    let mut placed = Vec::with_capacity(tiles.len());
    let (mut x, mut y, mut shelf) = (0u32, 0u32, 0u32);
    for tile in tiles {
        let width = tile.image.width() + BORDER * 2;
        let height = tile.image.height() + BORDER * 2;
        if width > side || height > side {
            return None;
        }
        if x + width > side {
            x = 0;
            y += shelf;
            shelf = 0;
        }
        if y + height > side {
            return None;
        }
        placed.push((x + BORDER, y + BORDER));
        x += width;
        shelf = shelf.max(height);
    }
    Some(placed)
}

/// Draw the tiles onto the sheet, each with its border, and work out the
/// coordinates each one hands to a face.
fn draw(tiles: &[&Tile], placed: &[(u32, u32)], side: u32) -> Packed {
    let mut sheet = RgbaImage::new(side, side);
    let mut rects = BTreeMap::new();
    let mut placements = BTreeMap::new();

    for (tile, &(left, top)) in tiles.iter().zip(placed) {
        let (width, height) = (tile.image.width(), tile.image.height());
        // The tile, then its border, taken from the edge pixels so a filter
        // reaching past the edge finds the tile's own colour rather than its
        // neighbour's.
        for y in 0..height + BORDER * 2 {
            for x in 0..width + BORDER * 2 {
                let from_x = x.saturating_sub(BORDER).min(width - 1);
                let from_y = y.saturating_sub(BORDER).min(height - 1);
                let pixel = *tile.image.get_pixel(from_x, from_y);
                sheet.put_pixel(left - BORDER + x, top - BORDER + y, pixel);
            }
        }
        // Both conventions the coordinates are drawn under live in
        // `Rect::for_tile`, so a caller reading the sidecar back arrives at the
        // same numbers rather than at its own reading of them.
        rects.insert(
            tile.name.clone(),
            Rect::for_tile(left, top, width, height, side),
        );
        placements.insert(
            tile.name.clone(),
            Placement {
                left,
                top,
                width,
                height,
            },
        );
    }

    Packed {
        image: sheet,
        rects,
        placements,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tile(name: &str, side: u32, shade: u8) -> Tile {
        let mut image = RgbaImage::new(side, side);
        for pixel in image.pixels_mut() {
            *pixel = image::Rgba([shade, shade, shade, 255]);
        }
        Tile {
            name: name.to_string(),
            image,
        }
    }

    /// The engine samples a PNG with `v` of zero at its top row (#4174), so a
    /// face measured the other way points at the empty space below the packed
    /// tiles, which is transparent black.
    #[test]
    fn measures_rows_from_the_top_the_way_the_engine_samples_a_png() {
        // One small tile on a sheet with room to spare, so it packs at the top
        // and the difference between the two conventions is unmissable.
        let packed = pack(&[tile("a", 8, 10)]).unwrap();
        let a = packed.rects["a"];

        assert!(a.v0 < 0.1, "the top of a tile packed at the top: {a:?}");
        assert!(a.v1 > a.v0, "a tile's bottom is below its top: {a:?}");
    }

    #[test]
    fn puts_every_tile_somewhere() {
        let packed = pack(&[tile("a", 32, 10), tile("b", 32, 20)]).unwrap();

        assert!(packed.rects.contains_key("a"));
        assert!(packed.rects.contains_key("b"));
    }

    /// A sheet is square and a power of two, which is what every game's unit
    /// textures are.
    #[test]
    fn makes_a_square_power_of_two_sheet() {
        let packed = pack(&[tile("a", 32, 10)]).unwrap();

        assert_eq!(packed.image.width(), packed.image.height());
        assert!(packed.image.width().is_power_of_two());
    }

    #[test]
    fn grows_the_sheet_until_the_tiles_fit() {
        let many: Vec<Tile> = (0..20)
            .map(|i| tile(&format!("t{i}"), 64, i as u8))
            .collect();
        let packed = pack(&many).unwrap();

        assert!(packed.image.width() >= 256, "{}", packed.image.width());
        assert_eq!(packed.rects.len(), 20);
    }

    /// Whatever the packer puts on one sheet has room there by the count.
    #[test]
    fn as_many_tiles_as_a_sheet_holds_have_room_and_no_more() {
        let one = tile("a", 62, 10).image;
        // With the border, 32 by 32 of them fill the largest sheet.
        let mut left = MAX_PIXELS;
        assert!((0..32 * 32).all(|_| take_room(&mut left, &one, 0)));
        assert_eq!(left, 0);
        let small = tile("b", 1, 10).image;
        assert!(!take_room(&mut left, &small, 0));

        left = 100 + 16;
        assert!(take_room(&mut left, &small, 0) && left == 107);
        assert!(!take_room(&mut left, &small, 4));
    }

    /// Two tiles overlapping would draw one unit's face with another's paint.
    #[test]
    fn never_overlaps_two_tiles() {
        let packed = pack(&[tile("a", 32, 10), tile("b", 16, 20), tile("c", 32, 30)]).unwrap();

        let side = packed.image.width() as f32;
        let boxes: Vec<[f32; 4]> = packed
            .rects
            .values()
            .map(|r| [r.u0 * side, r.v0 * side, r.u1 * side, r.v1 * side])
            .collect();
        for (i, a) in boxes.iter().enumerate() {
            for b in &boxes[i + 1..] {
                let apart = a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1];
                assert!(apart, "{a:?} overlaps {b:?}");
            }
        }
    }

    /// Without the border a face stretched over a whole tile samples its
    /// neighbour, and every face comes out fringed with the wrong colour.
    #[test]
    fn surrounds_each_tile_with_its_own_edge_pixels() {
        let packed = pack(&[tile("a", 8, 10), tile("b", 8, 200)]).unwrap();

        let side = packed.image.width() as f32;
        let a = packed.rects["a"];
        // Just outside the tile's own coordinates, which is where a filter
        // reaches and where the border has to be.
        let x = (a.u0 * side - 1.0).round().max(0.0) as u32;
        let y = (a.v0 * side).round() as u32;
        assert_eq!(packed.image.get_pixel(x, y).0, [10, 10, 10, 255]);
    }

    /// The caller builds a palette entry's tile the same way it builds a real
    /// one, so packing one is nothing special: it lands in `rects` under
    /// whatever name it was given.
    #[test]
    fn packs_a_flat_colour_tile_like_any_other() {
        let packed = pack(&[
            tile("a", 32, 10),
            Tile {
                name: PALETTE_TILE.to_string(),
                image: RgbaImage::from_pixel(8, 8, image::Rgba(PALETTE_GREY)),
            },
        ])
        .unwrap();

        assert!(packed.rects.contains_key(PALETTE_TILE));
    }

    /// Distinct for every entry, so two different colours never share a tile.
    #[test]
    fn palette_tile_name_is_distinct_per_entry() {
        assert_ne!(palette_tile_name(3), palette_tile_name(9));
        assert_eq!(palette_tile_name(3), palette_tile_name(3));
    }

    #[test]
    fn refuses_a_model_that_names_no_textures() {
        assert!(pack(&[]).is_err());
    }

    /// A face takes the tile's own corners, so the coordinates it gets have to
    /// stay inside the tile.
    #[test]
    fn maps_a_face_corner_inside_its_own_tile() {
        let packed = pack(&[tile("a", 32, 10), tile("b", 32, 20)]).unwrap();
        let a = packed.rects["a"];

        // Either way round for `v`, so the test says nothing about which edge
        // is the top. `measures_rows_from_the_top...` says that.
        for (u, v) in [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)] {
            let [su, sv] = a.at(u, v);
            assert!((a.u0..=a.u1).contains(&su), "{su} outside {a:?}");
            assert!(
                sv >= a.v1.min(a.v0) && sv <= a.v0.max(a.v1),
                "{sv} outside {a:?}"
            );
        }
    }
}
