use std::fs;
use std::path::{Path, PathBuf};

use image::{GrayImage, ImageBuffer, Luma, Rgb, RgbImage, Rgba, RgbaImage};

use super::*;
use crate::test_dir::temp_dir;

struct Dirs {
    folder: PathBuf,
    cache: PathBuf,
    sources: PathBuf,
}

fn dirs() -> Dirs {
    let root = temp_dir("brush-shapes");
    let sources = root.join("sources");
    fs::create_dir_all(&sources).unwrap();
    Dirs {
        folder: root.join("data"),
        cache: root.join("cache"),
        sources,
    }
}

/// Adds the picture at `source` and answers the shape as it is in the cache.
fn added(dirs: &Dirs, source: &Path) -> GrayImage {
    let shape = add(&dirs.folder, source, &dirs.cache).unwrap();
    image::open(dirs.cache.join(shape.file))
        .unwrap()
        .into_luma8()
}

fn refused(dirs: &Dirs, source: &Path) -> String {
    let error = add(&dirs.folder, source, &dirs.cache).unwrap_err();
    assert!(list(&dirs.folder, &dirs.cache).unwrap().is_empty());
    error
}

fn white(dirs: &Dirs, name: &str) -> PathBuf {
    let path = dirs.sources.join(name);
    GrayImage::from_pixel(8, 8, Luma([255]))
        .save(&path)
        .unwrap();
    path
}

#[test]
fn an_eight_bit_grey_picture_keeps_its_amounts() {
    let dirs = dirs();
    let path = dirs.sources.join("grey.png");
    GrayImage::from_pixel(256, 256, Luma([93]))
        .save(&path)
        .unwrap();
    let shape = added(&dirs, &path);
    assert_eq!(shape.dimensions(), (256, 256));
    assert!(shape.pixels().all(|p| p[0] == 93));
}

#[test]
fn a_sixteen_bit_grey_picture_is_scaled_before_it_is_rounded() {
    let dirs = dirs();
    let path = dirs.sources.join("deep.png");
    ImageBuffer::from_pixel(512, 512, Luma([32896u16]))
        .save(&path)
        .unwrap();
    assert!(added(&dirs, &path).pixels().all(|p| p[0] == 128));
}

#[test]
fn a_coloured_picture_is_read_by_its_brightness() {
    let dirs = dirs();
    let path = dirs.sources.join("colour.png");
    RgbImage::from_pixel(256, 256, Rgb([0, 255, 0]))
        .save(&path)
        .unwrap();
    let green = added(&dirs, &path).get_pixel(10, 10)[0];
    assert!((180..=185).contains(&green), "{green}");
}

#[test]
fn half_transparent_white_is_half_the_amount() {
    let dirs = dirs();
    let path = dirs.sources.join("half.png");
    RgbaImage::from_pixel(256, 256, Rgba([255, 255, 255, 128]))
        .save(&path)
        .unwrap();
    assert!(added(&dirs, &path).pixels().all(|p| p[0] == 128));
}

#[test]
fn a_palette_picture_is_read_by_its_colours() {
    let dirs = dirs();
    let path = dirs.sources.join("palette.png");
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, 256, 256);
    encoder.set_color(png::ColorType::Indexed);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_palette(vec![0, 0, 0, 100, 100, 100]);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&vec![1; 256 * 256]).unwrap();
    writer.finish().unwrap();
    fs::write(&path, bytes).unwrap();
    assert!(added(&dirs, &path).pixels().all(|p| p[0] == 100));
}

#[test]
fn a_wide_or_tall_picture_is_centred_with_black_round_it() {
    let dirs = dirs();
    for (width, height) in [(64, 32), (32, 64)] {
        let path = dirs.sources.join(format!("{width}.png"));
        GrayImage::from_pixel(width, height, Luma([255]))
            .save(&path)
            .unwrap();
        for (x, y, pixel) in added(&dirs, &path).enumerate_pixels() {
            let along = if width > height { y } else { x };
            let want = if (64..192).contains(&along) { 255 } else { 0 };
            assert_eq!(pixel[0], want, "{width} by {height} at {x}, {y}");
        }
    }
}

#[test]
fn what_is_no_png_is_refused_whatever_its_name() {
    let dirs = dirs();
    for (name, bytes) in [("text.png", &b"not a picture"[..]), ("empty.png", &[])] {
        let path = dirs.sources.join(name);
        fs::write(&path, bytes).unwrap();
        assert_eq!(
            refused(&dirs, &path),
            format!("{name} is not a PNG picture.")
        );
    }
}

#[test]
fn a_damaged_png_is_refused() {
    let dirs = dirs();
    let path = white(&dirs, "cut.png");
    let bytes = fs::read(&path).unwrap();
    fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    assert!(refused(&dirs, &path).starts_with("Could not read cut.png"));
}

#[test]
fn a_picture_that_would_do_nothing_is_refused_with_why() {
    let dirs = dirs();
    let black = dirs.sources.join("black.png");
    GrayImage::new(8, 8).save(&black).unwrap();
    assert!(refused(&dirs, &black).contains("black all over"));
    let clear = dirs.sources.join("clear.png");
    RgbaImage::from_pixel(8, 8, Rgba([255, 255, 255, 0]))
        .save(&clear)
        .unwrap();
    assert!(refused(&dirs, &clear).contains("transparent all over"));
}

#[test]
fn a_picture_too_large_by_its_header_is_refused() {
    let dirs = dirs();
    let path = dirs.sources.join("huge.png");
    // A header and no rows, so decoding it would fail with another message.
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, 100_000, 100_000);
    encoder.set_color(png::ColorType::Grayscale);
    let mut writer = encoder.write_header().unwrap();
    writer.write_chunk(png::chunk::IDAT, &[]).unwrap();
    drop(writer);
    fs::write(&path, bytes).unwrap();
    assert!(refused(&dirs, &path).contains("at most 4097px"));
}

#[test]
fn one_added_twice_is_there_once_with_the_first_name() {
    let dirs = dirs();
    let first = add(&dirs.folder, &white(&dirs, "one.png"), &dirs.cache).unwrap();
    let second = add(&dirs.folder, &white(&dirs, "two.png"), &dirs.cache).unwrap();
    assert!(is_id(&first.id));
    assert_eq!((&second.id, second.name.as_str()), (&first.id, "one"));
    assert_eq!(list(&dirs.folder, &dirs.cache).unwrap().len(), 1);
}

#[test]
fn the_list_is_by_name_and_leaves_out_what_cannot_be_read() {
    let dirs = dirs();
    for (name, grey) in [("beta.png", 10), ("Alpha.png", 20), ("gamma.png", 30)] {
        let path = dirs.sources.join(name);
        GrayImage::from_pixel(8, 8, Luma([grey]))
            .save(&path)
            .unwrap();
        add(&dirs.folder, &path, &dirs.cache).unwrap();
    }
    fs::write(
        dirs.folder.join(format!("{}.png", "a".repeat(64))),
        b"broken",
    )
    .unwrap();
    fs::write(dirs.folder.join("notes.txt"), b"other").unwrap();
    // The cache may have been cleared since.
    fs::remove_dir_all(&dirs.cache).unwrap();
    let shapes = list(&dirs.folder, &dirs.cache).unwrap();
    let names: Vec<&str> = shapes.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(names, ["Alpha", "beta", "gamma"]);
    assert!(shapes.iter().all(|s| dirs.cache.join(&s.file).is_file()));
}

#[test]
fn a_name_loses_what_would_change_the_text_round_it() {
    assert_eq!(shown("a\u{202e}b\nc "), "abc");
    assert_eq!(shown("\u{200f}"), "Shape");
}

#[test]
fn remove_takes_one_shape_and_names_no_other_file() {
    let dirs = dirs();
    let shape = add(&dirs.folder, &white(&dirs, "one.png"), &dirs.cache).unwrap();
    let outside = dirs.folder.parent().unwrap().join("keep.png");
    fs::write(&outside, b"keep").unwrap();
    for id in ["../keep", "", "..", "ABCDEF0123456789ABCDEF0123456789"] {
        assert!(remove(&dirs.folder, id).is_err(), "{id:?}");
    }
    assert!(outside.is_file());
    remove(&dirs.folder, &shape.id).unwrap();
    remove(&dirs.folder, &shape.id).unwrap();
    assert!(list(&dirs.folder, &dirs.cache).unwrap().is_empty());
}
