use std::fs;
use std::path::PathBuf;

use image::{Rgba, RgbaImage};
use sha2::{Digest, Sha256};

use super::*;
use crate::test_dir::temp_dir;

/// The mean difference between two columns of a picture, or two rows.
fn step(picture: &RgbImage, a: u32, b: u32, columns: bool) -> f64 {
    let side = picture.width();
    let pixel = |line, n| {
        let (x, y) = if columns { (line, n) } else { (n, line) };
        picture.get_pixel(x, y).0
    };
    let apart = |n| {
        let (a, b) = (pixel(a, n), pixel(b, n));
        (0..3).map(|c| f64::from(a[c].abs_diff(b[c]))).sum::<f64>()
    };
    (0..side).map(apart).sum::<f64>() / f64::from(side)
}

#[test]
fn coilboxs_own_are_the_same_on_every_computer() {
    let hash = |kind: Kind| {
        let digest = Sha256::digest(kind.picture().as_raw());
        digest[..8]
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    };
    let found = thread::scope(|scope| {
        let each = Kind::ALL.map(|kind| scope.spawn(move || (kind, hash(kind))));
        each.map(|one| one.join().unwrap())
    });
    let want = [
        (Kind::Grass, "3fd6480bbcc8d8f3"),
        (Kind::DryGrass, "849709ccc16d8e0b"),
        (Kind::Soil, "777dd7b62b998b94"),
        (Kind::Sand, "eb9776d9670be166"),
        (Kind::Rock, "23bfe28f0d2b9c15"),
        (Kind::Snow, "c4ff77092ba6c186"),
        (Kind::Seabed, "5c8dc3ba335568e8"),
        (Kind::Metal, "47bee6000707857f"),
        (Kind::MetalRibs, "fb341725c7dc9a2d"),
    ];
    assert_eq!(found, want.map(|(kind, hash)| (kind, hash.to_string())));
}

#[test]
fn coilboxs_own_repeat_without_a_seam_and_with_nothing_that_stands_out() {
    let check = |kind: Kind| {
        let picture = kind.picture();
        let side = picture.width();
        assert_eq!(picture.dimensions(), (512, 512));
        for columns in [true, false] {
            let seam = step(&picture, side - 1, 0, columns);
            let inside = (1..8).map(|n| step(&picture, n * 64 - 1, n * 64, columns));
            let most = inside.fold(0.0, f64::max);
            assert!(seam <= most * 1.3, "{kind:?} {columns} {seam} {most}");
        }
        // From afar no part of it is lighter or darker than the rest.
        let far = imageops::thumbnail(&picture, 8, 8);
        for c in 0..3 {
            let parts = far.pixels().map(|pixel| pixel[c]);
            let (low, high) = (parts.clone().min().unwrap(), parts.max().unwrap());
            assert!(high - low <= 9, "{kind:?} {low} {high}");
        }
    };
    thread::scope(|scope| {
        // Metal has cells and does not repeat, and `paint/metal/tests.rs` is for that.
        let is_metal = |kind: &Kind| matches!(kind, Kind::Metal | Kind::MetalRibs);
        for kind in Kind::ALL.into_iter().filter(|kind| !is_metal(kind)) {
            scope.spawn(move || check(kind));
        }
    });
}

#[test]
fn ribbed_metal_has_a_joint_at_its_edge_and_no_quarter_that_stands_out() {
    let picture = Kind::MetalRibs.picture();
    assert_eq!(picture.dimensions(), (512, 512));
    for columns in [true, false] {
        let seam = step(&picture, 511, 0, columns);
        // The sides of the panels and of the strips between them.
        let joints = [112, 128, 240, 256, 368, 384, 496];
        let joints = joints.map(|n| step(&picture, n - 1, n, columns));
        let most = joints.into_iter().fold(0.0, f64::max);
        // One of the plates at the edge is brighter there than most, so it is 1.69 in the rows.
        assert!(seam <= most * 1.75, "{columns} {seam} {most}");
    }
    let far = imageops::thumbnail(&picture, 2, 2);
    let parts = far.pixels().map(|pixel| pixel[1]);
    let (low, high) = (parts.clone().min().unwrap(), parts.max().unwrap());
    assert!(high - low <= 9, "{low} {high}");
}

#[test]
fn small_pictures_are_drawn_once() {
    let cache = temp_dir("materials-cache");
    let files = small(&cache).unwrap();
    let names = serde_json::to_value(&files).unwrap();
    assert_eq!(names.as_object().unwrap().len(), 9);
    assert_eq!(names["dryGrass"], "material-v4-drygrass.png");
    assert_eq!(names["metalRibs"], "material-v4-metalribs.png");
    let size = image::image_dimensions(cache.join(&files[&Kind::DryGrass])).unwrap();
    assert_eq!(size, (128, 128));
    fs::write(cache.join(&files[&Kind::Sand]), "as it was").unwrap();
    assert_eq!(small(&cache).unwrap(), files);
    let kept = fs::read(cache.join(&files[&Kind::Sand])).unwrap();
    assert_eq!(kept, b"as it was");
}

#[test]
fn one_of_coilboxs_own_is_copied_as_it_is() {
    let project = temp_dir("materials");
    let added = add_built_in(&project, Kind::Sand).unwrap();
    assert!(added.picture.starts_with(".materials/coilbox-"));
    let copy = image::open(project.join(&added.picture)).unwrap();
    assert_eq!(copy.into_rgb8(), Kind::Sand.picture());
    let again = add_built_in(&project, Kind::Sand).unwrap();
    assert_eq!(again.picture, added.picture);
}

fn save(folder: &Path, name: &str, pixels: &RgbaImage) -> PathBuf {
    let path = folder.join(name);
    pixels.save(&path).unwrap();
    path
}

#[test]
fn a_picture_with_clear_parts_is_copied_as_solid() {
    let (project, from) = (temp_dir("materials"), temp_dir("materials-from"));
    let mut pixels = RgbaImage::from_pixel(6, 4, Rgba([9, 8, 7, 255]));
    let solid = save(&from, "solid.png", &pixels);
    let added = add(&project, &solid, (1024, 1024)).unwrap();
    let copy = fs::read(project.join(&added.picture)).unwrap();
    assert_eq!(copy, fs::read(&solid).unwrap());

    pixels.put_pixel(2, 1, Rgba([200, 100, 50, 0]));
    pixels.put_pixel(3, 1, Rgba([20, 10, 5, 128]));
    let clear = save(&from, "clear.tga", &pixels);
    let added = add(&project, &clear, (1024, 1024)).unwrap();
    assert_eq!((added.width, added.height), (6, 4));
    assert!(added.picture.ends_with(".png"), "{}", added.picture);
    let copy = image::open(project.join(&added.picture)).unwrap();
    assert!(!copy.color().has_alpha());
    let copy = copy.into_rgb8();
    assert_eq!(copy.get_pixel(2, 1).0, [200, 100, 50]);
    assert_eq!(copy.get_pixel(3, 1).0, [20, 10, 5]);
    assert_eq!(copy.get_pixel(0, 0).0, [9, 8, 7]);

    let e = add(&project, &clear, (4, 4)).unwrap_err();
    assert!(e.contains("6 × 4px"), "{e}");
}
