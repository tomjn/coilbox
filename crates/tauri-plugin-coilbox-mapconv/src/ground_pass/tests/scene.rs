//! A small map with one of everything on its ground, and what `mapcompile` is given of it.

use std::fs;
use std::path::{Path, PathBuf};

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::ground_paint::tests::{painted, square};
use crate::heightmap::Words;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests::{add, give_sea};
use crate::{prepare, Cancel, Made};

/// The size of the ground picture, which is 8 by 16 squares.
pub const SIZE: (u32, u32) = (1024, 2048);

/// A number that looks random for a place.
fn noise(x: u32, y: u32) -> u32 {
    let n = (x ^ (y << 12)).wrapping_mul(0x9e37_79b1);
    (n ^ (n >> 15)).wrapping_mul(0x85eb_ca77) >> 24
}

/// The project that a [`Scene`] is in. The author's ground has holes with `holes`.
pub fn project(holes: bool) -> PathBuf {
    let folder = temp_dir("ground-scene");
    let own = |x: u32, y: u32| [(x / 5) as u8, (y / 9) as u8, (noise(x, y) / 2) as u8];
    let texture = folder.join("texture.png");
    if holes {
        RgbaImage::from_fn(SIZE.0, SIZE.1, |x, y| {
            let [red, green, blue] = own(x, y);
            let solid = !(x / 90 + y / 90).is_multiple_of(7);
            Rgba([red, green, blue, if solid { 255 } else { 40 }])
        })
        .save(texture)
        .unwrap();
    } else {
        let ground = RgbImage::from_fn(SIZE.0, SIZE.1, |x, y| Rgb(own(x, y)));
        ground.save(texture).unwrap();
    }
    for level in 1..=3 {
        RgbImage::from_fn(SIZE.0 >> level, SIZE.1 >> level, |x, y| {
            Rgb([(x * 7) as u8, (y * 5) as u8, 80 * level as u8])
        })
        .save(folder.join(format!("mip{level}.png")))
        .unwrap();
    }
    // Hills with sea between them.
    Words::from_fn(SIZE.0 / 8 + 1, SIZE.1 / 8 + 1, |x, z| {
        let hill = |at: u32, long: u32| (at % long).abs_diff(long / 2) * 2 * 30_000 / long;
        Luma([(hill(x, 90) + hill(z, 70) + noise(x, z)) as u16])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();

    add(&folder, "hill", (256, 256), (-20.0, 50.0), |x, y| {
        [x as u8, y as u8, (noise(x, y) / 4) as u8]
    });
    // Few enough colours to be fitted to the blocks of the map.
    add(&folder, "flat", (128, 128), (-15.0, -15.0), |x, y| {
        let n = (x * 7 + y * 13) % 16;
        [(n * 16) as u8, ((n * 5) % 16 * 16) as u8, 90]
    });
    add(&folder, "bay", (128, 256), (-30.0, 10.0), |x, y| {
        [20, (x / 2) as u8, (y / 2) as u8]
    });
    give_sea(&folder, "bay", Some("water"), 0.0);

    fs::create_dir(folder.join("art")).unwrap();
    let save = |name: &str, size: (u32, u32), pixel: &dyn Fn(u32, u32) -> [u8; 4]| {
        RgbaImage::from_fn(size.0, size.1, |x, y| Rgba(pixel(x, y)))
            .save(folder.join("art").join(name))
            .unwrap();
    };
    let texture = |base: u32| {
        move |x: u32, y: u32| {
            let n = noise(x + base, y) / 4;
            [(base + n) as u8, (base / 2 + n) as u8, (x * 3) as u8, 255]
        }
    };
    save("sand.png", (64, 64), &texture(150));
    save("rock.png", (100, 40), &texture(90));
    save("grass.png", (128, 128), &texture(30));
    save("photo.png", (300, 200), &|x, y| {
        let clear = (x / 40 + y / 40) % 4 == 0;
        [x as u8, 200, y as u8, if clear { 100 } else { 255 }]
    });
    save("few.png", (90, 70), &|x, y| {
        [((x * 5 + y * 3) % 7 * 30) as u8, 60, 120, 255]
    });
    save("mark.png", (31, 24), &|x, y| {
        [
            250,
            (x * 8) as u8,
            10,
            if (x + y) % 5 == 0 { 128 } else { 255 },
        ]
    });
    save("vent.png", (20, 20), &|x, y| match x.min(y) {
        0 => [255; 4],
        _ => [10, 20, (x * 12) as u8, 255],
    });
    Words::from_fn(40, 30, |x, y| Luma([(x * 900 + y * 700) as u16]))
        .save(folder.join("art/relief.png"))
        .unwrap();
    folder
}

/// What the page sends for a map, to be changed by a test.
pub struct Scene {
    pub opts: Value,
    pub marks: Value,
    pub tiles: Value,
    pub patches: Value,
    pub materials: Value,
    pub look: Value,
}

/// The name of a square of paint whose amounts are from a place to one `step` steeper.
pub fn paint(folder: &Path, step: usize) -> Value {
    let bytes = square(2, |plane, x, y| match plane {
        0 => (x * step + y) as u8,
        _ => 255 - (x * step + y).max(100) as u8,
    });
    let strokes = painted(folder, &["rock", "grass"], &[("0,0", bytes)]);
    json!(strokes.paint["0,0"])
}

impl Scene {
    /// One of everything.
    pub fn new(folder: &Path) -> Self {
        let material = |id: &str, size: u32, angle: u32| json!({ "id": id, "picture": format!("art/{id}.png"), "tileSize": size, "angle": angle });
        let list = json!([
            material("sand", 64, 0),
            material("rock", 77, 30),
            material("grass", 200, 90)
        ]);
        let water = json!({ "cover": 0.3, "tint": [10.0, 40.0, 60.0], "light": [0.9, 1.0, 1.1] });
        let square = paint(folder, 1);
        Self {
            opts: json!({
                "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
                "minh": -40, "maxh": 60, "mip1": "mip1.png", "mip2": "mip2.png",
                "mip3": "mip3.png",
            }),
            marks: json!({
                "folder": folder, "paint": water, "picture": folder.join("art/vent.png"),
                "vents": [{ "x": 300, "z": 1200 }],
                "marks": [{ "picture": "art/mark.png", "x": 130.5, "z": 383.5 },
                          { "picture": "art/mark.png", "x": 700, "z": 1900 }],
            }),
            tiles: json!({
                "folder": folder, "blend": 32, "paint": water,
                "tiles": [
                    { "id": "a", "set": "demo", "tile": "hill", "x": 128, "z": 512, "height": 5 },
                    { "id": "b", "set": "demo", "tile": "flat", "x": 384, "z": 512, "height": 0 },
                    { "id": "c", "set": "demo", "tile": "bay", "x": 384, "z": 640, "height": 0 },
                    { "id": "d", "set": "demo", "tile": "hill", "x": 640, "z": 1408, "height": 0,
                      "turn": 1 },
                ],
            }),
            patches: json!({
                "folder": folder, "paint": water, "materials": list,
                "patches": [
                    { "name": "A", "picture": "art/photo.png", "x": 700, "z": 900, "sizeX": 310,
                      "sizeZ": 190, "angle": 25, "blend": 20, "heights": "art/relief.png",
                      "low": -20, "high": 45 },
                    { "name": "B", "picture": "art/few.png", "x": 245, "z": 1635, "sizeX": 90,
                      "sizeZ": 70, "angle": 0, "blend": 0 },
                ],
                "strokes": {
                    "order": ["rock", "grass"], "paint": { "0,0": square, "1,2": square },
                },
                "landforms": [
                    { "id": "p", "kind": "path", "curved": true, "mode": "follow",
                      "points": [{ "x": 40, "z": 1300, "height": 0 },
                                 { "x": 500, "z": 1380, "height": 0 },
                                 { "x": 990, "z": 1290, "height": 0 }],
                      "amount": 0, "height": 0, "width": 50, "side": 24,
                      "rough": { "strength": 6, "size": 64, "seed": 1 },
                      "material": "sand", "sideMaterial": "rock" },
                    { "id": "r", "kind": "ramp", "width": 60, "side": 30, "runIn": 0,
                      "runOut": 0, "from": { "x": 800, "z": 200, "height": -10 },
                      "to": { "x": 800, "z": 420, "height": 40 }, "material": "grass" },
                ],
            }),
            materials: json!({
                "folder": folder, "list": list, "cover": null,
                "rules": {
                    "slopes": { "on": true, "material": "rock", "from": 20, "to": 35 },
                    "shore": { "on": true, "material": "sand", "land": 40, "water": 30,
                               "height": 16, "steepest": 40 },
                    "seaBed": { "on": true, "material": "grass" },
                },
            }),
            look: json!({
                "folder": folder, "planet": "Test", "water": { "lava": false }, "ownGround": true,
                "seaFloor": { "paint": water, "colour": [40, 80, 110], "kind": "water" },
            }),
        }
    }

    /// Prepares the compile in `folder` and answers what `mapcompile` is given.
    pub fn given(&self, folder: &Path) -> Given {
        fn read<T: serde::de::DeserializeOwned>(from: &Value) -> T {
            serde_json::from_value(from.clone()).unwrap()
        }
        let made = Made {
            rooms: None,
            metal_image: None,
            vent_mark: read(&self.marks),
            height_convert: Some(read(&json!({ "folder": folder }))),
            tiles: read(&self.tiles),
            patches: read(&self.patches),
            materials: read(&self.materials),
            look: read(&self.look),
        };
        let out = prepare(read(&self.opts), made, folder, &Cancel::default()).unwrap();
        let open = |path: &String| image::open(folder.join(path)).unwrap();
        let mips = [&out.mip1, &out.mip2, &out.mip3, &out.minimap];
        Given {
            ground: open(&out.maintexture).into_rgba8(),
            words: out.heightmap.as_ref().map(|path| open(path).into_luma16()),
            others: mips.map(|path| path.as_ref().map(|path| open(path).into_rgba8())),
            rest: format!("{:?} {:?} {} {:?}", out.minh, out.maxh, out.noclamp, out.th),
        }
    }
}

/// What `mapcompile` makes the ground and the heights of a map from.
#[derive(PartialEq)]
pub struct Given {
    pub ground: RgbaImage,
    pub words: Option<Words>,
    /// The smaller pictures of the ground, and the minimap.
    pub others: [Option<RgbaImage>; 4],
    pub rest: String,
}

impl Given {
    fn hash(&self) -> String {
        let mut hash = Sha256::new();
        // The colour of a hole means nothing.
        for picture in self.others.iter().flatten().chain([&self.ground]) {
            for pixel in picture.pixels() {
                let solid = pixel[3] >= 128;
                hash.update(if solid { pixel.0 } else { [0; 4] });
            }
        }
        for word in self.words.iter().flat_map(|words| words.pixels()) {
            hash.update(word[0].to_le_bytes());
        }
        hash.update(&self.rest);
        let digest = hash.finalize();
        digest[..8].iter().map(|b| format!("{b:02x}")).collect()
    }
}

/// These are from version 5b6f1a4f, which drew each kind of thing in a stage of its own and
/// read and wrote a picture in between. A change that is meant to give another map has to
/// change them, and one that only makes Compile faster must not.
#[test]
fn a_map_is_as_it_was_with_a_stage_for_each_thing() {
    // Whether its ground has holes, what is taken away or changed, and the hash.
    type Case = (&'static str, bool, fn(&mut Scene), &'static str);
    let cases: [Case; 10] = [
        ("all", false, |_| (), "deb14ef6150781a9"),
        ("all with holes", true, |_| (), "1974751adf17b320"),
        (
            "cover",
            false,
            |all| all.materials["cover"] = json!("grass"),
            "8501d0c79a242996",
        ),
        (
            "no sea floor",
            false,
            |all| all.look = Value::Null,
            "d18f6016dbdeb965",
        ),
        (
            "no smaller pictures",
            false,
            |all| {
                for mip in ["mip1", "mip2", "mip3"] {
                    all.opts[mip] = Value::Null;
                }
            },
            "559514dac0fafe6a",
        ),
        (
            "marks alone",
            true,
            |all| {
                for one in [
                    &mut all.tiles,
                    &mut all.patches,
                    &mut all.materials,
                    &mut all.look,
                ] {
                    *one = Value::Null;
                }
            },
            "0614e4b764164d5d",
        ),
        (
            "patches alone",
            false,
            |all| {
                for one in [
                    &mut all.tiles,
                    &mut all.marks,
                    &mut all.materials,
                    &mut all.look,
                ] {
                    *one = Value::Null;
                }
            },
            "b3ebdb7f38ea6200",
        ),
        (
            "tiles alone",
            false,
            |all| {
                for one in [
                    &mut all.patches,
                    &mut all.marks,
                    &mut all.materials,
                    &mut all.look,
                ] {
                    *one = Value::Null;
                }
            },
            "877f320fb9b6099e",
        ),
        (
            "sea floor alone",
            true,
            |all| {
                for one in [
                    &mut all.tiles,
                    &mut all.marks,
                    &mut all.materials,
                    &mut all.patches,
                ] {
                    *one = Value::Null;
                }
            },
            "3d4e10b594a28214",
        ),
        (
            "rules alone",
            false,
            |all| {
                for one in [
                    &mut all.tiles,
                    &mut all.marks,
                    &mut all.look,
                    &mut all.patches,
                ] {
                    *one = Value::Null;
                }
            },
            "0068a45ba532060c",
        ),
    ];
    let mut wrong = Vec::new();
    for (name, holes, change, want) in cases {
        let folder = project(holes);
        let mut scene = Scene::new(&folder);
        change(&mut scene);
        let found = scene.given(&folder).hash();
        if found != want {
            wrong.push(format!("{name}: {found}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
