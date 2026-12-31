use std::path::PathBuf;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};

use super::*;
use crate::ground_pass::GROUND_FILE;
use crate::patch_ground::{Patch, HEIGHT_FILE};
use crate::sidecar::CompileOpts;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests as tiles;
use crate::{patch_files, prepare, tile_ground, Made};

/// What the view is tested with too.
const CASES: &str = include_str!("../../../../shared/patch-heights.json");

/// Writes a grid as a picture, with `pixel` for each of its numbers.
fn save<P: image::Pixel<Subpixel = S> + image::PixelWithColorType, S: image::Primitive>(
    path: PathBuf,
    grid: &[Vec<S>],
    pixel: impl Fn(S) -> P,
) where
    [S]: image::EncodableLayout,
{
    let size = (grid[0].len() as u32, grid.len() as u32);
    image::ImageBuffer::<P, Vec<S>>::from_fn(size.0, size.1, |x, y| {
        pixel(grid[y as usize][x as usize])
    })
    .save(path)
    .unwrap();
}

#[test]
fn the_shared_cases_have_the_heights_they_should() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Case {
        name: String,
        ground: f64,
        range: (f64, f64),
        patches: Vec<Value>,
        new_range: (f64, f64),
        heights: Vec<Vec<f64>>,
    }
    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
    }
    let Cases { cases } = serde_json::from_str(CASES).unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let folder = temp_dir("patch-heights");
        let patches: Vec<Patch> = case
            .patches
            .into_iter()
            .enumerate()
            .map(|(n, mut patch)| {
                let words: Vec<Vec<u16>> =
                    serde_json::from_value(patch["heightmap"].take()).unwrap();
                save(folder.join(format!("{n}-h.png")), &words, |word| {
                    Luma([word])
                });
                let alpha = patch.get("alpha").cloned().unwrap_or(json!([[255]]));
                let alpha: Vec<Vec<u8>> = serde_json::from_value(alpha).unwrap();
                save(folder.join(format!("{n}.png")), &alpha, |alpha| {
                    Rgba([9, 9, 9, alpha])
                });
                patch["name"] = json!(n.to_string());
                patch["picture"] = json!(format!("{n}.png"));
                patch["heights"] = json!(format!("{n}-h.png"));
                serde_json::from_value(patch).unwrap()
            })
            .collect();
        let placed = Placed {
            folder: folder.to_string_lossy().into_owned(),
            patches,
            paint: None,
            strokes: None,
            materials: Vec::new(),
            landforms: Vec::new(),
        };
        let size = (case.heights[0].len(), case.heights.len());
        let word = (case.ground - case.range.0) / (case.range.1 - case.range.0) * 65535.0;
        let words = vec![word.round() as u16; size.0 * size.1];
        let (found, range) = placed
            .raise(words, size, case.range, &Cancel::default())
            .unwrap();
        assert_eq!(range, case.new_range, "{}", case.name);
        // The ground is a word to start with, and what comes out is one too.
        let step = (range.1 - range.0) / 65535.0;
        for (at, (&word, &want)) in found.iter().zip(case.heights.iter().flatten()).enumerate() {
            let height = height_of(word, range);
            assert!(
                (height - want).abs() <= step + 1e-4,
                "{}: {height} is not {want} at {}, {}",
                case.name,
                at % size.0,
                at / size.0
            );
        }
    }
}

/// The tiles' test project, whose ground goes from 0 to 100, with a level heightmap and a
/// solid picture for a patch.
fn project() -> PathBuf {
    let folder = tiles::project();
    RgbImage::from_pixel(64, 64, Rgb([240, 10, 20]))
        .save(folder.join("photo.png"))
        .unwrap();
    Words::from_fn(9, 9, |x, _| Luma([x as u16 * 8000]))
        .save(folder.join("slope.png"))
        .unwrap();
    folder
}

fn placed(folder: &Path, over: Value) -> Placed {
    let mut patch = json!({
        "id": "p", "name": "Crater", "picture": "photo.png", "heights": "slope.png",
        "x": 352, "z": 352, "sizeX": 64, "sizeZ": 64, "angle": 0, "blend": 0,
        "low": 10, "high": 50,
    });
    for (key, value) in over.as_object().unwrap() {
        patch[key] = value.clone();
    }
    serde_json::from_value(json!({ "folder": folder, "patches": [patch] })).unwrap()
}

fn made(folder: &Path, patches: Placed) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
        tiles: None,
        patches: Some(patches),
        materials: None,
        look: None,
        rooms: None,
    }
}

fn run(folder: &Path, opts: CompileOpts, made: Made) -> Result<CompileOpts, String> {
    prepare(opts, made, folder, &Cancel::default())
}

fn words_of(opts: &CompileOpts) -> Words {
    let path = opts.heightmap.as_ref().unwrap();
    image::open(path).unwrap().into_luma16()
}

#[test]
fn compile_reads_the_heights_of_a_patch_and_the_authors_elsewhere() {
    let folder = project();
    let out = run(
        &folder,
        tiles::opts(),
        made(&folder, placed(&folder, json!({}))),
    );
    let out = out.unwrap();
    assert_eq!(
        Path::new(out.heightmap.as_ref().unwrap()),
        folder.join(HEIGHT_FILE)
    );
    assert_eq!(
        (out.minh, out.maxh, out.noclamp),
        (Some(0.0), Some(100.0), true)
    );
    let own = image::open(folder.join("heightmap.png"))
        .unwrap()
        .into_luma16();
    for (x, z, word) in words_of(&out).enumerate_pixels() {
        if (40..=48).contains(&x) && (40..=48).contains(&z) {
            let height = height_of(word[0], (0.0, 100.0));
            let want = 10.0 + f64::from(x - 40) / 8.0 * 40.0;
            assert!((height - want).abs() < 0.001, "{height} at {x}, {z}");
        } else {
            assert_eq!(word, own.get_pixel(x, z), "{x}, {z}");
        }
    }
}

#[test]
fn a_patch_out_of_the_range_keeps_the_ground_as_high_as_it_was() {
    let folder = project();
    let high = placed(&folder, json!({ "low": -200, "high": 300 }));
    let out = run(&folder, tiles::opts(), made(&folder, high)).unwrap();
    assert_eq!((out.minh, out.maxh), (Some(-200.0), Some(300.0)));
    let own = image::open(folder.join("heightmap.png"))
        .unwrap()
        .into_luma16();
    let words = words_of(&out);
    for (x, z) in [(0, 0), (39, 44), (128, 128), (100, 3)] {
        let found = height_of(words.get_pixel(x, z)[0], (-200.0, 300.0));
        let was = height_of(own.get_pixel(x, z)[0], (0.0, 100.0));
        assert!(
            (found - was).abs() <= 500.0 / 65535.0,
            "{found} is not {was}"
        );
    }
}

#[test]
fn clamping_stretches_the_authors_heights_and_not_the_patch() {
    let folder = project();
    // From a fifth to two fifths of all there is.
    Words::from_fn(129, 129, |x, _| Luma([(13107 + x * 13107 / 128) as u16]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let mut opts = tiles::opts();
    opts.noclamp = false;
    let out = run(&folder, opts, made(&folder, placed(&folder, json!({})))).unwrap();
    assert!(out.noclamp);
    let words = words_of(&out);
    let height = |x, z| height_of(words.get_pixel(x, z)[0], (0.0, 100.0));
    assert!(height(0, 10) < 0.01 && height(128, 10) > 99.99);
    assert!((height(48, 44) - 50.0).abs() < 0.01);
}

#[test]
fn the_heights_go_when_the_heightmap_is_taken_off() {
    let folder = project();
    run(
        &folder,
        tiles::opts(),
        made(&folder, placed(&folder, json!({}))),
    )
    .unwrap();
    let picture = placed(&folder, json!({ "heights": null }));
    let out = run(&folder, tiles::opts(), made(&folder, picture)).unwrap();
    assert_eq!(out.heightmap, tiles::opts().heightmap);
    assert_eq!(Path::new(&out.maintexture), folder.join(GROUND_FILE));
}

#[test]
fn heights_that_cannot_be_used_stop_with_the_patch_s_name() {
    let folder = project();
    let refused = |over: Value, opts: CompileOpts, why: &str| {
        let e = run(&folder, opts, made(&folder, placed(&folder, over))).unwrap_err();
        assert!(e.contains(why), "{e}");
    };
    let opts = tiles::opts;
    refused(
        json!({ "low": null }),
        opts(),
        "Patch \"Crater\": its heightmap needs a Low",
    );
    refused(
        json!({ "heights": "gone.png" }),
        opts(),
        "Patch \"Crater\": could not read",
    );
    refused(
        json!({ "heights": "../slope.png" }),
        opts(),
        "is not in the project's folder",
    );
    let mut no_range = opts();
    no_range.maxh = None;
    refused(
        json!({}),
        no_range,
        "A patch with heights needs a Max height.",
    );
    let mut ours = opts();
    ours.heightmap = Some(HEIGHT_FILE.to_string());
    std::fs::copy(folder.join("heightmap.png"), folder.join(HEIGHT_FILE)).unwrap();
    refused(json!({}), ours, "Choose your own file");
}

/// The sea floor of a tile is painted for how deep it is, which a patch changes.
#[test]
fn a_patch_that_raises_a_tile_out_of_the_water_leaves_it_with_its_own_colours() {
    let folder = project();
    let paint = json!({ "cover": 0.4, "tint": [0.0, 28.0, 92.0], "light": [0.6, 0.8, 1.0] });
    let ground = |tiles: tile_ground::Placed, patches: Placed| {
        let mut made = made(&folder, patches);
        made.tiles = Some(tile_ground::Placed {
            paint: Some(serde_json::from_value(paint.clone()).unwrap()),
            ..tiles
        });
        let out = run(&folder, tiles::opts(), made).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    // `flat` stands at 20 over its base, so it is 30 under the water at -50.
    let at = |height: f64| tiles::placed(&folder, &[("flat", 256, 256, height)]);
    let none = || placed(&folder, json!({ "heights": null }));
    let (dry, wet) = (ground(at(0.0), none()), ground(at(-50.0), none()));
    let cliff = placed(&folder, json!({ "low": 90, "high": 90 }));
    let raised = ground(at(-50.0), cliff.clone());
    // The patch is dry, so it is not painted, and far from it the tile still is.
    assert_eq!(raised.get_pixel(350, 350).0, [240, 10, 20]);
    assert_eq!(raised.get_pixel(270, 270), wet.get_pixel(270, 270));
    // Beside the patch the tile rises to it, and is out of the water in the last 4 elmos.
    for x in 316..320 {
        assert_eq!(raised.get_pixel(x, 350), dry.get_pixel(x, 350), "{x}");
        assert_ne!(dry.get_pixel(x, 350), wet.get_pixel(x, 350), "{x}");
    }

    // Where its picture is clear a patch raises nothing.
    RgbaImage::new(64, 64)
        .save(folder.join("photo.png"))
        .unwrap();
    assert!(ground(at(-50.0), cliff) == ground(at(-50.0), none()));
}

#[test]
fn the_view_is_given_the_words_of_a_heightmap() {
    let (folder, cache) = (project(), temp_dir("patch-cache"));
    let read = patch_files::heights(&folder, "slope.png", &cache).unwrap();
    assert_eq!((read.columns, read.rows), (9, 9));
    let bytes = std::fs::read(cache.join(&read.file)).unwrap();
    let words: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&word| u16::from_le_bytes(word))
        .collect();
    let first: Vec<u16> = (0..9).map(|x| x * 8000).collect();
    assert_eq!((words.len(), &words[..9]), (81, first.as_slice()));
    assert!(patch_files::heights(&folder, "../slope.png", &cache).is_err());
}

#[test]
fn heights_for_the_view_have_the_patches_with_and_without_tiles() {
    let folder = project();
    for list in [vec![], vec![("flat", 256, 256, 0.0)]] {
        let mut tiles = tiles::placed(&folder, &list);
        tiles.patches = Some(placed(&folder, json!({})));
        let source = folder.join("heightmap.png");
        let range = (0.0, 100.0);
        let (path, range) =
            tile_ground::write_heights(&tiles, Some(&source), (1024, 1024), range, true).unwrap();
        let words = image::open(path).unwrap().into_luma16();
        let height = height_of(words.get_pixel(48, 44)[0], range);
        assert!((height - 50.0).abs() < 0.01, "{height}");
    }
}
