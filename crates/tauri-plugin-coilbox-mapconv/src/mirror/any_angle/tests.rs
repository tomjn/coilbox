use image::{DynamicImage, ImageBuffer, Luma, Rgb, Rgb32FImage, RgbImage};
use serde::Deserialize;

use super::super::{mirror, mirrored_features, Blend, Keep, Kind, MirrorRule, Rule};
use super::*;

const SQUARE: (f64, f64) = (1024.0, 1024.0);
const WIDE: (f64, f64) = (2048.0, 1024.0);

fn kept_of(rule: AnyAngle, size: (f64, f64)) -> Kept {
    Kept::new(rule, size).unwrap()
}

fn ring(sides: u32, slice: u32) -> AnyAngle {
    AnyAngle::Ring { sides, slice }
}

fn line(line: f64, side: u8) -> AnyAngle {
    AnyAngle::Line { line, side }
}

fn run(
    picture: &DynamicImage,
    rule: MirrorRule,
    holds: Holds,
    size: (f64, f64),
    width: f64,
) -> DynamicImage {
    let mut picture = picture.clone();
    let blend = Blend {
        width,
        world_width: size.0,
        world_height: size.1,
    };
    mirror(&mut picture, rule, holds, blend, &AtomicBool::new(false)).unwrap();
    picture
}

fn amounts(picture: &DynamicImage, rule: AnyAngle, size: (f64, f64)) -> DynamicImage {
    let rule = MirrorRule::AnyAngle(rule);
    run(picture, rule, Holds::Amounts, size, 0.0)
}

/// Where a pixel is on the map.
fn place(x: u32, y: u32, (w, h): (u32, u32), size: (f64, f64)) -> (f64, f64) {
    (
        (f64::from(x) + 0.5) * size.0 / f64::from(w),
        (f64::from(y) + 0.5) * size.1 / f64::from(h),
    )
}

/// Slices of rings, and both sides of lines.
fn rules() -> Vec<AnyAngle> {
    let rings = [3, 4, 5, 7, 255]
        .into_iter()
        .flat_map(|sides| [0, 1, sides / 2, sides - 1].map(|slice| ring(sides, slice)));
    let lines = [0.0, 22.5, 30.0, 45.0, 90.0, 135.0, 170.0]
        .into_iter()
        .flat_map(|angle| [0, 1].map(|side| line(angle, side)));
    rings.chain(lines).collect()
}

/// A picture with hard steps, which no smoothing leaves alone.
fn noise(w: u32, h: u32) -> RgbImage {
    ImageBuffer::from_fn(w, h, |x, y| {
        let n = x.wrapping_mul(73_856_093) ^ y.wrapping_mul(19_349_663);
        Rgb([n as u8, (n >> 7) as u8, (n >> 13) as u8])
    })
}

#[derive(Deserialize)]
struct At {
    x: f64,
    z: f64,
}

#[derive(Deserialize)]
struct Case {
    width: f64,
    height: f64,
    #[serde(flatten)]
    rule: AnyAngle,
    place: At,
    source: Option<At>,
    blend: Option<f64>,
    weight: Option<f64>,
}

#[test]
fn the_places_are_those_of_the_page() {
    for file in [
        include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../shared/ring-places.json"
        )),
        include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../shared/line-places.json"
        )),
    ] {
        let cases: Vec<Case> = serde_json::from_str(file).unwrap();
        assert!(cases.len() > 100);
        for case in cases {
            let kept = kept_of(case.rule, (case.width, case.height));
            let at = (case.place.x, case.place.z);
            let hint = format!("{:?} at {at:?}", case.rule);
            let number = kept.number(at);
            let source = kept.copy(at, number);
            assert_eq!(kept.is_on_map(source), case.source.is_some(), "{hint}");
            if let Some(want) = case.source {
                let far = (source.0 - want.x).abs().max((source.1 - want.z).abs());
                assert!(far < 1e-6, "{hint}: {source:?}");
                if (want.x, want.z) == at {
                    assert_eq!(number, 0, "{hint}");
                }
            }
            if let (Some(blend), Some(weight)) = (case.blend, case.weight) {
                let share = share_of(kept.inside(at), blend);
                assert!((share - weight).abs() < 1e-9, "{hint}: {share}");
            }
        }
    }
}

#[test]
fn the_commands_take_all_three_forms_and_refuse_what_there_is_not() {
    let read = |text: &str| serde_json::from_str::<MirrorRule>(text);
    let named = read(r#"{"symmetry":"eastWest","keep":"west"}"#);
    assert!(matches!(named, Ok(MirrorRule::Named(_))));
    for (text, is_right) in [
        (r#"{"sides":3,"slice":2}"#, true),
        (r#"{"sides":255,"slice":254}"#, true),
        (r#"{"sides":2,"slice":0}"#, false),
        (r#"{"sides":256,"slice":0}"#, false),
        (r#"{"sides":5,"slice":5}"#, false),
        (r#"{"line":0,"side":0}"#, true),
        (r#"{"line":179.5,"side":1}"#, true),
        (r#"{"line":180,"side":0}"#, false),
        (r#"{"line":-1,"side":0}"#, false),
        (r#"{"line":30,"side":2}"#, false),
    ] {
        let Ok(MirrorRule::AnyAngle(rule)) = read(text) else {
            panic!("{text}");
        };
        assert_eq!(Kept::new(rule, SQUARE).is_ok(), is_right, "{text}");
    }
    for text in [
        r#"{"sides":3.5,"slice":0}"#,
        r#"{"sides":3,"slice":-1}"#,
        r#"{"line":null,"side":0}"#,
    ] {
        assert!(read(text).is_err(), "{text}");
    }
    assert!(Kept::new(line(f64::NAN, 0), SQUARE).is_err());
}

#[test]
fn a_picture_of_one_colour_for_each_part_becomes_one_colour() {
    for (pixels, size) in [
        ((97, 97), SQUARE),
        ((128, 128), SQUARE),
        ((160, 80), WIDE),
        // As a minimap, which is square whatever the shape of the map.
        ((96, 96), WIDE),
    ] {
        for rule in rules() {
            let kept = kept_of(rule, size);
            let colour = |number: usize| Luma([(number * 97 + 1) as u16]);
            let picture = ImageBuffer::from_fn(pixels.0, pixels.1, |x, y| {
                colour(kept.number(place(x, y, pixels, size)))
            });
            // One slice of 255 can be between the pixels of a small picture. Nothing is copied.
            if !picture.pixels().any(|pixel| *pixel == colour(0)) {
                assert!(
                    matches!(rule, AnyAngle::Ring { sides: 255, .. }),
                    "{rule:?}"
                );
                continue;
            }
            let picture = DynamicImage::ImageLuma16(picture);
            for holds in [Holds::Amounts, Holds::Kinds] {
                let named = MirrorRule::AnyAngle(rule);
                let after = run(&picture, named, holds, size, 0.0).to_luma16();
                for (x, y, pixel) in after.enumerate_pixels() {
                    let at = place(x, y, pixels, size);
                    let number = kept.number(at);
                    let has_source = kept.is_on_map(kept.copy(at, number));
                    let want = colour(if has_source { 0 } else { number });
                    assert_eq!(*pixel, want, "{rule:?} {pixels:?} at {x},{y}");
                }
            }
        }
    }
}

#[test]
fn what_is_kept_and_what_has_no_source_stays_to_the_byte() {
    let before = noise(150, 75);
    for rule in rules() {
        let kept = kept_of(rule, WIDE);
        let after = amounts(&before.clone().into(), rule, WIDE).to_rgb8();
        for (x, y, pixel) in after.enumerate_pixels() {
            let at = place(x, y, (150, 75), WIDE);
            let number = kept.number(at);
            if number == 0 || !kept.is_on_map(kept.copy(at, number)) {
                assert_eq!(pixel, before.get_pixel(x, y), "{rule:?} at {x},{y}");
            }
        }
    }
}

#[test]
fn a_line_on_an_axis_or_a_diagonal_gives_what_the_plain_mirror_gives() {
    let kinds = [
        (0.0, Kind::EastWest, [Keep::West, Keep::East]),
        (
            45.0,
            Kind::OtherDiagonal,
            [Keep::NorthWest, Keep::SouthEast],
        ),
        (90.0, Kind::NorthSouth, [Keep::North, Keep::South]),
        (135.0, Kind::Diagonal, [Keep::NorthEast, Keep::SouthWest]),
    ];
    // An odd and an even number of pixels, and sizes that do not go into the map's.
    for (w, h) in [(65, 65), (64, 64), (75, 75), (75, 50), (33, 64)] {
        let colours = noise(w, h);
        let words = ImageBuffer::from_fn(w, h, |x, y| {
            let [a, b, _] = colours.get_pixel(x, y).0;
            Luma([u16::from_be_bytes([a, b])])
        });
        let floats: Rgb32FImage = ImageBuffer::from_fn(w, h, |x, y| {
            Rgb(colours
                .get_pixel(x, y)
                .0
                .map(|v| <f32 as From<u8>>::from(v) / 3.0))
        });
        let size = if w == h { SQUARE } else { WIDE };
        for picture in [
            colours.into(),
            DynamicImage::ImageLuma16(words),
            floats.into(),
        ] {
            for (angle, symmetry, sides) in kinds {
                if angle % 90.0 != 0.0 && w != h {
                    continue;
                }
                for (side, keep) in (0..).zip(sides) {
                    let rules = [
                        MirrorRule::AnyAngle(line(angle, side)),
                        MirrorRule::Named(Rule { symmetry, keep }),
                    ];
                    for holds in [Holds::Heights, Holds::Kinds, Holds::Amounts] {
                        let [a, b] = rules.map(|rule| run(&picture, rule, holds, size, 0.0));
                        assert!(a == b, "{angle} {keep:?} {holds:?} {w} by {h}");
                    }
                }
            }
        }
    }
}

#[test]
fn a_ring_of_four_gives_what_a_quarter_turn_gives() {
    // The slices go clockwise from north.
    let quarters = [
        Keep::NorthEast,
        Keep::SouthEast,
        Keep::SouthWest,
        Keep::NorthWest,
    ];
    // Of an even number of pixels none is on a line, where each keeps another end of it.
    let picture: DynamicImage = noise(64, 64).into();
    for (slice, keep) in (0..).zip(quarters) {
        let symmetry = Kind::QuarterTurn;
        let turned = MirrorRule::Named(Rule { symmetry, keep });
        let want = run(&picture, turned, Holds::Amounts, SQUARE, 0.0);
        let got = amounts(&picture, ring(4, slice), SQUARE);
        for (got, want) in got.as_bytes().iter().zip(want.as_bytes()) {
            assert!(got.abs_diff(*want) <= 1, "slice {slice}");
        }
    }
}

#[test]
fn kinds_are_never_mixed() {
    let before = ImageBuffer::from_fn(90, 90, |x, y| {
        Luma([if (x / 5 + y / 7) % 2 == 0 { 3u8 } else { 200 }])
    });
    for rule in rules() {
        let named = MirrorRule::AnyAngle(rule);
        let after = run(&before.clone().into(), named, Holds::Kinds, SQUARE, 0.0);
        let is_as_before = |p: &Luma<u8>| p[0] == 3 || p[0] == 200;
        assert!(after.to_luma8().pixels().all(is_as_before), "{rule:?}");
    }
}

/// A picture that rises evenly with the place, so smoothing it changes nothing.
fn slope(w: u32, h: u32, size: (f64, f64)) -> DynamicImage {
    DynamicImage::ImageLuma16(ImageBuffer::from_fn(w, h, |x, y| {
        let (x, z) = place(x, y, (w, h), size);
        Luma([(x * 9.0 + z * 14.0) as u16])
    }))
}

#[test]
fn a_square_minimap_of_a_wide_map_is_turned_as_its_ground_is() {
    for rule in rules() {
        let ground = amounts(&slope(256, 128, WIDE), rule, WIDE).to_luma16();
        let minimap = amounts(&slope(128, 128, WIDE), rule, WIDE).to_luma16();
        let kept = kept_of(rule, WIDE);
        let mut compared = 0;
        for (x, y, pixel) in minimap.enumerate_pixels() {
            let at = place(x, y, (128, 128), WIDE);
            // Beside a line and an edge of the map a value comes from fewer than four pixels.
            let from = kept.copy(at, kept.number(at));
            let is_clear = kept.inside(from) > 40.0
                && (40.0..=WIDE.0 - 40.0).contains(&from.0)
                && (40.0..=WIDE.1 - 40.0).contains(&from.1);
            if !is_clear {
                continue;
            }
            compared += 1;
            // The middle of a pixel of the minimap is between two of the ground.
            let [west, east] = [2 * x, 2 * x + 1].map(|x| i32::from(ground.get_pixel(x, y)[0]));
            let far = (i32::midpoint(west, east)).abs_diff(i32::from(pixel[0]));
            assert!(far <= 2, "{rule:?} at {x},{y}: {far}");
        }
        let is_thin = matches!(rule, AnyAngle::Ring { sides: 255, .. });
        assert!(is_thin || compared > 1000, "{rule:?}: {compared}");
    }
}

#[test]
fn a_blend_takes_the_step_out_of_the_joins_of_heights() {
    let heights = DynamicImage::ImageLuma16(ImageBuffer::from_fn(129, 129, |x, y| {
        Luma([(x * 300 + y * 190) as u16])
    }));
    let steepest = |rule: AnyAngle, width: f64| {
        let named = MirrorRule::AnyAngle(rule);
        let after = run(&heights, named, Holds::Heights, SQUARE, width).to_luma16();
        let mut most = 0;
        // Ground in the corners can have no source, and so a step that stays.
        for (x, y) in (30..99u32).flat_map(|y| (30..99u32).map(move |x| (x, y))) {
            // All slices meet in the middle.
            if x.abs_diff(64) < 12 && y.abs_diff(64) < 12 {
                continue;
            }
            let here = after.get_pixel(x, y)[0];
            for (x, y) in [(x + 1, y), (x, y + 1)] {
                most = most.max(here.abs_diff(after.get_pixel(x, y)[0]));
            }
        }
        most
    };
    for rule in [ring(3, 1), ring(4, 0), ring(5, 4)] {
        let (hard, soft) = (steepest(rule, 0.0), steepest(rule, 160.0));
        assert!(soft < hard / 4, "{rule:?}: {soft} against {hard}");
    }
}

#[test]
fn a_blend_changes_heights_only() {
    let picture: DynamicImage = noise(65, 65).into();
    for rule in [ring(5, 2), line(30.0, 1)] {
        let named = MirrorRule::AnyAngle(rule);
        let at = |holds, width| run(&picture, named, holds, SQUARE, width);
        assert!(at(Holds::Amounts, 0.0) == at(Holds::Amounts, 200.0));
        assert!(at(Holds::Kinds, 0.0) == at(Holds::Kinds, 200.0));
        assert!(at(Holds::Heights, 0.0) != at(Holds::Heights, 200.0));
    }
}

/// A line of a features file: the name, the place and the angle.
type Feature<'a> = (&'a str, f64, f64, f64);

fn features(text: &str) -> Vec<Feature<'_>> {
    text.lines()
        .map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let read = |at: usize| fields[at].parse::<f64>().unwrap();
            (fields[0], read(1), read(3), read(4))
        })
        .collect()
}

fn assert_features(text: &str, rule: AnyAngle, size: (f64, f64), want: &[Feature<'_>]) {
    let text = mirrored_features(text, MirrorRule::AnyAngle(rule), size).unwrap();
    let got = features(&text);
    assert_eq!(got.len(), want.len(), "{got:?}");
    for (got, want) in got.iter().zip(want) {
        let far = [got.1 - want.1, got.2 - want.2, got.3 - want.3];
        assert!(
            got.0 == want.0 && far.iter().all(|far| far.abs() < 1e-3),
            "{got:?} and not {want:?}"
        );
    }
}

#[test]
fn features_are_turned_with_their_angles() {
    assert_features(
        "a 824 0 100 0\ngone 100 0 100 0\n",
        ring(4, 0),
        SQUARE,
        &[
            ("a", 824.0, 100.0, 0.0),
            ("a", 924.0, 824.0, 90.0),
            ("a", 200.0, 924.0, 180.0),
            ("a", 100.0, 200.0, 270.0),
        ],
    );
    // 200 elmos north and a little east of the middle, so that it is in the first slice.
    assert_features(
        "a 512.1 0 312 0\nmiddle 512 0 512 0\n",
        ring(3, 0),
        SQUARE,
        &[
            ("a", 512.1, 312.0, 0.0),
            ("middle", 512.0, 512.0, 0.0),
            ("a", 685.155, 612.087, 120.0),
            ("a", 338.745, 611.913, 240.0),
        ],
    );
    // Straight west of the middle, one that stands a little beside the line, and one east.
    assert_features(
        "a 312 0 512 0\non 612 0 339 0\ngone 712 0 512 0\n",
        line(30.0, 0),
        SQUARE,
        &[
            ("a", 312.0, 512.0, 0.0),
            ("on", 612.0, 339.0, 0.0),
            ("a", 612.0, 685.205, 60.0),
        ],
    );
}

#[test]
fn a_feature_whose_source_is_outside_the_map_stays_alone() {
    // The source of the first is 1000 elmos from the middle, towards an edge that is 512 away.
    assert_features(
        "far 24 0 530 0\ngone 900 0 530 0\n",
        ring(3, 0),
        WIDE,
        &[("far", 24.0, 530.0, 0.0)],
    );
}

#[test]
fn making_features_symmetric_twice_changes_nothing_more() {
    let text = "a 700 0 90 30\nb 512 0 0 0\nc 300 0 610 7\nd 1024 0 400 0\ne 512 0 512 0\n";
    for rule in rules() {
        let named = MirrorRule::AnyAngle(rule);
        let sorted = |text: &str| {
            let whole = |at: f64| (at * 100.0).round() as i64;
            let mut lines: Vec<(String, i64, i64)> = features(text)
                .into_iter()
                .map(|(name, x, z, _)| (name.to_string(), whole(x), whole(z)))
                .collect();
            lines.sort();
            lines
        };
        let once = mirrored_features(text, named, SQUARE).unwrap();
        let twice = mirrored_features(&once, named, SQUARE).unwrap();
        assert_eq!(sorted(&once), sorted(&twice), "{rule:?}");
    }
}

#[test]
fn a_cancelled_run_stops() {
    let mut picture = noise(8, 8);
    let kept = kept_of(ring(3, 0), SQUARE);
    let cancel = AtomicBool::new(true);
    let done = samples(&mut picture, (8, 8, 3), &kept, Holds::Amounts, 0.0, &cancel);
    assert_eq!(done.unwrap_err(), CANCELLED);
}
