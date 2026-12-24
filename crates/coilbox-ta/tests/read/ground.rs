use std::collections::BTreeSet;
use std::io::Cursor;

use coilbox_ta::{CorrectedGround, Error, GroundOptions, Map, Smoothing};

use crate::build::words;

/// Grey levels of the palette's first colours. The rest of the palette is black.
const GREYS: [u8; 4] = [10, 200, 100, 120];

fn palette(path: &str) -> Result<Option<Vec<u8>>, Error> {
    assert_eq!(path, "palettes/palette.pal");
    let mut bytes: Vec<u8> = GREYS.iter().flat_map(|&g| [g, g, g, 0]).collect();
    bytes.resize(1024, 0);
    Ok(Some(bytes))
}

/// A TA map of `width` by `height` height cells, with a tile of its own at
/// every place of the ground.
fn map(
    [width, height]: [usize; 2],
    sea: u32,
    heights: impl Fn(usize, usize) -> u8,
    paint: impl Fn(usize, usize) -> u8,
) -> Map {
    let (across, down) = (width / 2, height / 2);
    let mut out = vec![0; 64];
    let grid = out.len();
    out.extend((0..across * down).flat_map(|tile| (tile as u16).to_le_bytes()));
    let cells = out.len();
    for z in 0..height {
        for x in 0..width {
            out.extend([heights(x, z), 0xff, 0xff, 0]);
        }
    }
    let tiles = out.len();
    for tile in 0..across * down {
        for z in 0..32 {
            for x in 0..32 {
                out.push(paint(tile % across * 32 + x, tile / across * 32 + z));
            }
        }
    }
    let header = [
        0x2000,
        width as u32,
        height as u32,
        grid as u32,
        cells as u32,
        tiles as u32,
        (across * down) as u32,
        0,
        0,
        sea,
        0,
        0,
    ];
    out[..48].copy_from_slice(&words(&header));
    Map::read(&out).unwrap()
}

const AS_PAINTED: GroundOptions = GroundOptions { smoothing: None };

fn smoothed() -> GroundOptions {
    GroundOptions {
        smoothing: Some(Smoothing::default()),
    }
}

/// The whole picture, as one grey level for each pixel.
fn picture(map: &Map, options: GroundOptions) -> Vec<u8> {
    let mut ground = CorrectedGround::new(map, &palette, options).unwrap();
    let (width, height) = ground.size();
    let mut out = vec![0; width * height * 3];
    ground.rows(0..height, &mut out).unwrap();
    out.as_chunks::<3>()
        .0
        .iter()
        .map(|pixel| pixel[0])
        .collect()
}

fn samples(map: &Map) -> (Vec<u16>, usize) {
    let ground = CorrectedGround::new(map, &palette, AS_PAINTED).unwrap();
    (ground.heights().to_vec(), ground.samples().0)
}

#[test]
fn paint_lands_on_its_hill() {
    let block = |x, z| (6..10).contains(&x) && (6..10).contains(&z);
    // The top of the block spans pixels 96 to 144, and TA painted it 12 north.
    // Its sides are gentle enough that the camera saw all of the ground.
    let map = map(
        [16, 16],
        0,
        |x, z| if block(x, z) { 24 } else { 0 },
        |x, z| u8::from((96..=144).contains(&x) && (84..=132).contains(&z)),
    );
    let out = picture(&map, AS_PAINTED);
    for z in 0..256 {
        for x in 0..256 {
            let value = out[z * 256 + x];
            if (96..=144).contains(&x) && (96..=144).contains(&z) {
                assert_eq!(value, GREYS[1], "the block at {x}, {z}");
            } else if !(80..160).contains(&x) || !(80..160).contains(&z) {
                assert_eq!(value, GREYS[0], "flat ground at {x}, {z}");
            }
        }
    }
}

#[test]
fn flat_ground_moves_by_half_its_height() {
    let paint = |x, z| ((x / 3 + z / 5) % 4) as u8;
    let map = map([8, 8], 0, |_, _| 40, paint);
    let out = picture(&map, AS_PAINTED);
    for z in 0..128 {
        for x in 0..128 {
            // The first 20 rows have no art, and mirror those below.
            let from = usize::from(paint(x, if z < 20 { 19 - z } else { z - 20 }));
            assert_eq!(out[z * 128 + x], GREYS[from], "{x}, {z}");
        }
    }
}

#[test]
fn art_moves_with_ground_that_is_lifted() {
    let paint = |x, z| ((x / 3 + z / 5) % 4) as u8;
    let map = map([8, 16], 0, |_, _| 40, paint);
    let mut ground = CorrectedGround::new(&map, &palette, AS_PAINTED).unwrap();
    let wide = ground.samples().0;
    // The south half is lifted by 20, and slopes down to the rest.
    let lifted = |at: usize| if at / wide < 17 { 40 * 257 } else { 60 * 257 };
    // In two goes, which add up.
    let half = |at: usize| if at / wide < 17 { 40 * 257 } else { 50 * 257 };
    ground.lift((0..ground.heights().len()).map(half).collect());
    ground.lift((0..ground.heights().len()).map(lifted).collect());
    let mut out = vec![0; 128 * 256 * 3];
    ground.rows(0..256, &mut out).unwrap();
    for (z, shift) in [(30, 20), (128, 20), (136, 30), (255, 30)] {
        for x in 0..128 {
            let from = usize::from(paint(x, z - shift));
            assert_eq!(out[(z * 128 + x) * 3], GREYS[from], "{x}, {z}");
        }
    }
    assert_eq!(ground.height_at(5.0, 200.0), 60.0);
    // What stood on it moves by half of that. On the slope it goes up it.
    let moved = [30, 128, 133, 200].map(|z| ground.moved_south(5, z));
    assert_eq!(moved, [0.0, 0.0, 10.0, 10.0]);
}

#[test]
fn half_a_pixel_takes_one_row_and_blends_none() {
    let map = map([8, 8], 0, |_, _| 41, |_, z| (z % 2) as u8);
    let out = picture(&map, GroundOptions::default());
    for (z, row) in out.as_chunks::<128>().0.iter().enumerate().skip(22) {
        let first = row[0];
        assert!(GREYS[..2].contains(&first), "{z}: {first}");
        assert!(row.iter().all(|&value| value == first), "{z}");
        assert_ne!(first, out[(z - 1) * 128], "{z}");
    }
}

#[test]
fn a_slope_has_no_steps() {
    let map = map([8, 64], 0, |_, z| (z / 4) as u8, |_, _| 0);
    let (heights, wide) = samples(&map);
    let column: Vec<_> = heights.iter().skip(3).step_by(wide).copied().collect();
    assert_eq!(column.len(), 129);
    // Not the first and last treads, which have nothing beyond them to lean
    // towards.
    for (z, pair) in column[8..121].windows(2).enumerate() {
        assert!(pair[0] < pair[1], "from sample {}: {pair:?}", z + 8);
    }
}

#[test]
fn a_cliff_stays_steep() {
    let map = map([16, 16], 0, |x, _| if x < 8 { 0 } else { 40 }, |_, _| 0);
    let (heights, wide) = samples(&map);
    let row = &heights[5 * wide..6 * wide];
    assert!(row[16] - row[14] >= 39 * 257, "{row:?}");
    assert!(heights.iter().all(|&height| height <= 40 * 257));
}

#[test]
fn smoothing_does_not_cross_the_sea_level() {
    let byte = |x: usize, z: usize| 74 + ((x / 3 + z / 2) % 4) as u8;
    let map = map([16, 16], 75, byte, |_, _| 0);
    let (heights, wide) = samples(&map);
    for z in 0..16 {
        for x in 0..16 {
            let height = heights[z * 2 * wide + x * 2];
            assert_eq!(height > 75 * 257, byte(x, z) > 75, "{x}, {z}: {height}");
        }
    }
}

#[test]
fn the_heightmap_covers_the_range_of_an_engine() {
    for (byte, sample) in [(0, 0), (255, 65535)] {
        let map = map([8, 4], 0, |_, _| byte, |_, _| 0);
        let ground = CorrectedGround::new(&map, &palette, AS_PAINTED).unwrap();
        assert_eq!(ground.size(), (128, 64));
        assert_eq!(ground.samples(), (17, 9));
        assert_eq!(ground.heights(), [sample; 17 * 9]);
        assert_eq!(ground.height_at(64.0, 30.5), f32::from(byte));
    }
}

#[test]
fn the_north_strip_is_as_deep_as_the_art_that_is_missing() {
    let strip = |heights: fn(usize, usize) -> u8| {
        let map = map([8, 32], 0, heights, |_, _| 0);
        CorrectedGround::new(&map, &palette, AS_PAINTED)
            .unwrap()
            .north_strip()
    };
    assert_eq!(strip(|_, _| 0), 0);
    assert_eq!(strip(|_, _| 255), 128);
    assert_eq!(strip(|x, z| if x == 3 && z < 6 { 60 } else { 0 }), 30);
}

/// The sea is painted 1, as far as row 24 of the art, and grass south of it 2.
#[test]
fn the_strip_keeps_the_art_it_has_and_fills_the_rest_from_its_like() {
    // A deep sea in the west, a hill in the middle, and in the east a bank under
    // water with deep sea north of it.
    let heights = |x: usize, z: usize| match (x, z) {
        (0..8, _) => 0,
        (8..16, _) => 120,
        (_, 0) => 0,
        _ => 64,
    };
    let map = map([24, 32], 75, heights, |_, z| if z < 24 { 1 } else { 2 });
    let out = picture(&map, AS_PAINTED);
    let at = |x: usize, z: usize| out[z * 384 + x];
    for z in 0..60 {
        // The sea shows in every row, though the hill beside it has no art there.
        assert_eq!(at(40, z), GREYS[if z < 24 { 1 } else { 2 }], "sea at {z}");
        // The hill's art starts at row 60, and what is north mirrors it.
        let from = 59 - z;
        assert_eq!(at(180, z), GREYS[if from < 24 { 1 } else { 2 }], "{z}");
    }
    // The bank has no art from row 5 to 31, and takes the sea of what is as deep.
    assert!((0..32).all(|z| at(340, z) == GREYS[1]));
}

#[test]
fn smoothing_keeps_a_hard_line() {
    let paint = |x, z| u8::from(x + z / 3 > 40);
    let map = map([8, 8], 0, |_, _| 0, paint);
    let out = picture(&map, smoothed());
    assert_eq!(out, picture(&map, AS_PAINTED));
}

#[test]
fn smoothing_undoes_a_checkerboard_across_tiles() {
    let map = map([8, 8], 0, |_, _| 0, |x, z| 2 + ((x + z) % 2) as u8);
    let out = picture(&map, smoothed());
    // Away from the picture's edges, where the window is whole.
    let values: BTreeSet<u8> = (2..126)
        .flat_map(|z| out[z * 128 + 2..z * 128 + 126].iter().copied())
        .collect();
    assert_eq!(values, BTreeSet::from([110]));
}

#[test]
fn the_speckle_of_the_art_is_kept_and_can_be_seen_through() {
    let map = map([8, 8], 0, |_, _| 0, |x, z| 2 + ((x + z) % 2) as u8);
    let out = picture(&map, GroundOptions::default());
    for z in 0..128 {
        for x in 0..128 {
            assert_eq!(out[z * 128 + x], GREYS[2 + (x + z) % 2], "{x}, {z}");
        }
    }
    let mut ground = CorrectedGround::new(&map, &palette, GroundOptions::default()).unwrap();
    let mut even = vec![0; 128 * 128 * 3];
    ground.even_rows(0..128, &mut even).unwrap();
    assert_eq!(even[(64 * 128 + 64) * 3], 110);
}

#[test]
fn rows_can_be_asked_for_in_any_pieces() {
    let map = map(
        [8, 20],
        0,
        |x, z| ((x * 37 + z * 11) % 200) as u8,
        |x, z| ((x * x + z * 7) % 4) as u8,
    );
    let mut ground = CorrectedGround::new(&map, &palette, GroundOptions::default()).unwrap();
    let mut whole = vec![0; 320 * 128 * 3];
    ground.rows(0..320, &mut whole).unwrap();
    for rows in [0..1, 31..33, 100..101, 5..200, 319..320] {
        let mut piece = vec![0; rows.len() * 128 * 3];
        ground.rows(rows.clone(), &mut piece).unwrap();
        assert!(
            piece == whole[rows.start * 128 * 3..rows.end * 128 * 3],
            "rows {rows:?}"
        );
    }
}

#[test]
fn kingdoms_ground_is_cut_from_its_pictures() {
    let map = Map::read(&crate::build::kingdoms_map()).unwrap();
    let jpg = |path: &str| {
        let grey = if path == "terrain/00001a2b.jpg" {
            50
        } else {
            150
        };
        let mut bytes = Cursor::new(Vec::new());
        image::RgbImage::from_pixel(256, 256, image::Rgb([grey; 3]))
            .write_to(&mut bytes, image::ImageFormat::Jpeg)
            .unwrap();
        Ok(Some(bytes.into_inner()))
    };
    let mut ground = CorrectedGround::new(&map, &jpg, GroundOptions::default()).unwrap();
    assert_eq!(ground.size(), (64, 32));
    let mut out = vec![0; 64 * 32 * 3];
    ground.rows(0..32, &mut out).unwrap();
    assert_eq!(out[31 * 64 * 3], 50);
    assert_eq!(out[32 * 64 * 3 - 1], 150);

    let missing = |_: &str| Ok(None);
    let mut ground = CorrectedGround::new(&map, &missing, GroundOptions::default()).unwrap();
    assert!(matches!(
        ground.rows(0..32, &mut out),
        Err(Error::Missing(path)) if path == "terrain/00001a2b.jpg"
    ));
}

#[test]
fn a_square_past_its_picture_is_an_error() {
    // The map takes column 3 and row 5 of its first picture.
    let map = Map::read(&crate::build::kingdoms_map()).unwrap();
    for (width, height) in [(96, 256), (256, 160)] {
        let jpg = move |_: &str| {
            let mut bytes = Cursor::new(Vec::new());
            image::RgbImage::new(width, height)
                .write_to(&mut bytes, image::ImageFormat::Jpeg)
                .unwrap();
            Ok(Some(bytes.into_inner()))
        };
        let mut ground = CorrectedGround::new(&map, &jpg, GroundOptions::default()).unwrap();
        let mut out = vec![0; 64 * 32 * 3];
        assert!(
            matches!(ground.rows(0..32, &mut out), Err(Error::BadPicture(_))),
            "{width} by {height}"
        );
    }
}

/// A small JPG whose header says it is `width` by `height`.
fn jpg_declaring(width: u16, height: u16) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    image::RgbImage::new(8, 8)
        .write_to(&mut bytes, image::ImageFormat::Jpeg)
        .unwrap();
    let mut bytes = bytes.into_inner();
    let frame = bytes.windows(2).position(|w| w == [0xff, 0xc0]).unwrap();
    let size = [height.to_be_bytes(), width.to_be_bytes()].concat();
    bytes[frame + 5..frame + 9].copy_from_slice(&size);
    bytes
}

/// A TA:K map of one row of `count` squares, each from its own picture.
fn kingdoms_row(count: u32) -> Map {
    let (width, height) = (count * 2, 2);
    let mut out = vec![0; 48];
    let mut append = |part: Vec<u8>| {
        let at = out.len() as u32;
        out.extend(part);
        at
    };
    let cells = (width * height) as usize;
    let heights = append(vec![0; cells]);
    let features = append(vec![0xff; cells * 2]);
    let pictures = append((0..count).flat_map(u32::to_le_bytes).collect());
    let columns = append(vec![0; count as usize]);
    let rows = append(vec![0; count as usize]);
    let minimap = append(words(&[0, 0]));
    let header = [
        0x4000, width, height, 0, heights, features, 0, 0, pictures, columns, rows, minimap,
    ];
    out[..48].copy_from_slice(&words(&header));
    Map::read(&out).unwrap()
}

/// What making the ground of `map` says, with `picture` for every picture.
fn refusal(map: &Map, picture: Vec<u8>) -> String {
    let read = move |_: &str| Ok(Some(picture.clone()));
    let mut ground = CorrectedGround::new(map, &read, GroundOptions::default()).unwrap();
    let (width, _) = ground.size();
    let mut out = vec![0; width * 32 * 3];
    ground.rows(0..32, &mut out).unwrap_err().to_string()
}

#[test]
fn a_picture_that_declares_a_huge_size_is_refused_by_name() {
    let error = refusal(&kingdoms_row(1), jpg_declaring(16000, 16));
    assert!(error.contains("terrain/00000000.jpg"), "{error}");
    assert!(error.contains("16000 by 16"), "{error}");
}

#[test]
fn pictures_that_together_need_too_much_are_refused() {
    // Each is 48 MiB, so the sixth passes 256 MiB.
    let error = refusal(&kingdoms_row(6), jpg_declaring(4096, 4096));
    assert!(error.contains("terrain/00000005.jpg"), "{error}");
    assert!(error.contains("at once"), "{error}");
}

#[test]
fn a_picture_that_will_not_decode_is_named() {
    let error = refusal(&kingdoms_row(1), b"not a jpg".to_vec());
    assert!(error.contains("terrain/00000000.jpg"), "{error}");
}
