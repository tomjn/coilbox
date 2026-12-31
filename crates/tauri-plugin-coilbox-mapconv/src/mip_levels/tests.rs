use std::path::Path;

use image::{Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::json;

use super::*;
use crate::ground_paint::tests::{painted, placed, project, square};
use crate::tile_ground::tests as tiles;
use crate::{prepare, Made};

const NAMES: [&str; 3] = ["mip1.png", "mip2.png", "mip3.png"];

/// Writes smaller pictures of the ground in `folder` that are nothing like it, and answers
/// `opts` with them.
pub(crate) fn given(folder: &Path, opts: CompileOpts) -> CompileOpts {
    let (width, height) = image::image_dimensions(folder.join(&opts.maintexture)).unwrap();
    let [mip1, mip2, mip3] = [1, 2, 3].map(|level: u32| {
        let name = NAMES[level as usize - 1];
        RgbImage::from_fn(width >> level, height >> level, |x, y| {
            Rgb([(x * 7) as u8, (y * 5) as u8, 80 * level as u8])
        })
        .save(folder.join(name))
        .unwrap();
        Some(name.to_string())
    });
    CompileOpts {
        mip1,
        mip2,
        mip3,
        ..opts
    }
}

/// Checks that the smaller pictures of `out` are the author's where the ground is, and the mean
/// of the ground in every square where it is not. Both have to be there. `opts` are [`given`].
#[track_caller]
pub(crate) fn follow_the_ground(folder: &Path, opts: &CompileOpts, out: &CompileOpts) {
    let open = |path: &str| image::open(folder.join(path)).unwrap().into_rgb8();
    let (own, drawn) = (open(&opts.maintexture), open(&out.maintexture));
    let (across, down) = (own.width() / 32, own.height() / 32);
    let square_of = |picture: &RgbImage, side: u32, column: u32, row: u32| -> Vec<Rgb<u8>> {
        (0..side * side)
            .map(|at| *picture.get_pixel(column * side + at % side, row * side + at / side))
            .collect()
    };
    let mips = |opts: &CompileOpts| {
        [&opts.mip1, &opts.mip2, &opts.mip3].map(|mip| open(mip.as_ref().unwrap()))
    };
    let (authors, found) = (mips(opts), mips(out));
    let mut kept = 0;
    for at in 0..across * down {
        let (column, row) = (at % across, at / across);
        let mut above = square_of(&drawn, 32, column, row);
        let same = above == square_of(&own, 32, column, row);
        kept += u32::from(same);
        for level in 0..3 {
            let side = 16 >> level;
            let twice = side as usize * 2;
            above = (0..twice * twice / 4)
                .map(|at| {
                    let first = at / (twice / 2) * 2 * twice + at % (twice / 2) * 2;
                    let four = [first, first + 1, first + twice, first + twice + 1];
                    let sum = |c: usize| four.iter().map(|at| u16::from(above[*at][c])).sum();
                    Rgb([0, 1, 2].map(|c| {
                        let sum: u16 = sum(c);
                        ((sum + 2) / 4) as u8
                    }))
                })
                .collect();
            let want = if same {
                square_of(&authors[level], side, column, row)
            } else {
                above.clone()
            };
            let is = square_of(&found[level], side, column, row);
            assert_eq!(is, want, "level {level} of {column}, {row}");
        }
    }
    assert!(kept > 0 && kept < across * down, "{kept} squares are kept");
}

pub(crate) fn nothing() -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        materials: None,
        look: None,
        rooms: None,
    }
}

fn run(folder: &Path, opts: &CompileOpts, made: Made) -> CompileOpts {
    prepare(opts.clone(), made, folder, &Cancel::default()).unwrap()
}

/// A mark of `side` pixels a side at 700, 300.
fn mark(folder: &Path, side: u32) -> Made {
    RgbImage::from_pixel(side, side, Rgb([1, 250, 3]))
        .save(folder.join("mark.png"))
        .unwrap();
    let stamp = json!({
        "folder": folder, "vents": [],
        "marks": [{ "picture": "mark.png", "x": 700, "z": 300 }],
    });
    Made {
        vent_mark: Some(serde_json::from_value(stamp).unwrap()),
        ..nothing()
    }
}

#[test]
fn they_show_what_is_drawn_and_keep_the_rest() {
    let folder = project();
    let opts = given(&folder, tiles::opts());
    RgbImage::from_pixel(100, 100, Rgb([250, 0, 250]))
        .save(folder.join("patch.png"))
        .unwrap();
    let patch = json!([{
        "name": "P", "picture": "patch.png", "x": 256, "z": 450, "sizeX": 100, "sizeZ": 100,
        "angle": 10, "blend": 8,
    }]);
    let tile = || Some(tiles::placed(&folder, &[("flat", 0, 0, 0.0)]));
    let patched = |painted_too: bool| {
        let soft = square(1, |_, x, y| (x * y / 65) as u8);
        let strokes = if painted_too {
            painted(&folder, &["sand"], &[("1,1", soft)])
        } else {
            Default::default()
        };
        let mut placed = placed(&folder, strokes);
        placed.patches = serde_json::from_value(patch.clone()).unwrap();
        Some(placed)
    };
    let cases = [
        mark(&folder, 9),
        Made {
            tiles: tile(),
            height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
            ..nothing()
        },
        Made {
            patches: patched(false),
            ..nothing()
        },
        Made {
            patches: patched(true),
            ..nothing()
        },
        // All of them, one after another.
        Made {
            tiles: tile(),
            height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
            patches: patched(true),
            ..mark(&folder, 9)
        },
    ];
    for made in cases {
        let out = run(&folder, &opts, made);
        follow_the_ground(&folder, &opts, &out);
    }
    // The author's own files stay, and are used while nothing is drawn.
    let out = run(&folder, &opts, nothing());
    assert_eq!(
        (out.mip1, out.mip2, out.mip3),
        (opts.mip1, opts.mip2, opts.mip3)
    );
}

#[test]
fn a_level_that_the_author_has_not_is_left_to_mapcompile() {
    let folder = project();
    let mut opts = given(&folder, tiles::opts());
    (opts.mip1, opts.mip3) = (None, None);
    let out = run(&folder, &opts, mark(&folder, 9));
    assert_eq!((out.mip1, out.mip3), (None, None));
    let found = image::open(out.mip2.unwrap()).unwrap().into_rgb8();
    let own = image::open(folder.join(NAMES[1])).unwrap().into_rgb8();
    assert_eq!(found.dimensions(), own.dimensions());
    assert_eq!(found.get_pixel(3, 3), own.get_pixel(3, 3));
    assert_ne!(found.get_pixel(175, 75), own.get_pixel(175, 75));
}

#[test]
fn where_every_square_changed_mapcompile_makes_them() {
    let folder = project();
    let opts = given(&folder, tiles::opts());
    let out = run(&folder, &opts, mark(&folder, 4096));
    assert_eq!((out.mip1, out.mip2, out.mip3), (None, None, None));
    assert!(!folder.join("coilbox-mip1.png").exists());
}

#[test]
fn a_picture_of_another_size_is_brought_to_half() {
    let folder = project();
    let opts = given(&folder, tiles::opts());
    RgbImage::from_pixel(100, 60, Rgb([9, 8, 7]))
        .save(folder.join(NAMES[0]))
        .unwrap();
    let out = run(&folder, &opts, mark(&folder, 9));
    let found = image::open(out.mip1.unwrap()).unwrap().into_rgb8();
    assert_eq!(found.dimensions(), (512, 512));
    assert_eq!(found.get_pixel(3, 3).0, [9, 8, 7]);
    assert_ne!(found.get_pixel(350, 150).0, [9, 8, 7]);
}

#[test]
fn the_holes_of_the_ground_stay_beside_a_mark() {
    let folder = project();
    let opts = given(&folder, tiles::opts());
    let save = |outside: u8| {
        RgbaImage::from_fn(1024, 1024, |x, _| {
            Rgba([90, 60, 30, if x < 700 { 0 } else { outside }])
        })
        .save(folder.join("texture.png"))
        .unwrap();
    };
    save(255);
    let out = run(&folder, &opts, mark(&folder, 9));
    let found = image::open(out.mip1.unwrap()).unwrap().into_rgba8();
    // The mark is on both sides of the edge of the hole, and shows on the solid one.
    assert_eq!(found.get_pixel(348, 150)[3], 0);
    assert_eq!(found.get_pixel(350, 150).0, [1, 250, 3, 255]);
    assert_eq!(found.get_pixel(356, 150).0, [90, 60, 30, 255]);
    let own = Rgb([(400u32 * 7) as u8, (5u32 * 5) as u8, 80]).0;
    assert_eq!(found.get_pixel(400, 5).0, [own[0], own[1], own[2], 255]);

    // A picture that is clear everywhere is solid ground to `mapcompile`.
    save(0);
    let out = run(&folder, &opts, mark(&folder, 9));
    let found = image::open(out.mip1.unwrap()).unwrap();
    assert!(!found.color().has_alpha());
    let found = found.into_rgb8();
    assert_eq!(found.get_pixel(350, 150).0, [1, 250, 3]);
    assert_eq!(found.get_pixel(356, 150).0, [90, 60, 30]);
    assert_eq!(found.get_pixel(400, 5).0, own);
}

#[test]
fn half_a_picture_is_the_mean_of_its_solid_pixels() {
    let pixel = |red, alpha| [red, 0, 0, alpha];
    let above = [
        [pixel(10, 255), pixel(20, 255), pixel(9, 0), pixel(9, 0)],
        [pixel(30, 0), pixel(31, 255), pixel(9, 0), pixel(40, 255)],
        [pixel(1, 255), pixel(2, 255), pixel(5, 255), pixel(9, 0)],
        [pixel(2, 255), pixel(2, 255), pixel(9, 0), pixel(8, 255)],
    ];
    // As `downscaleHalfBox` in SpringMapConvNG has it.
    let want = [[20, 0, 0, 255], [0; 4], [2, 0, 0, 255], [7, 0, 0, 255]];
    assert_eq!(halve(&above.concat().concat(), 4), want.concat());
}
