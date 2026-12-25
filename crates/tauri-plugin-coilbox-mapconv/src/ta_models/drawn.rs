//! Converts every model a real install's maps place, and draws each from TA's
//! camera twice: from the converted files, and straight from the `.3do` and
//! `.gaf` files as TA fills its faces, which is what the first has to match.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use coilbox_s3o::{Model, Piece};
use coilbox_ta::{Files, Gaf, Ground, Map, Palette, PictureGrid};
use image::{imageops, Rgb, RgbImage, RgbaImage};

use super::camera::{draw, draw_lit, sample, seen, Canvas, Corner, SIDE};
use super::{names, safe_name, write, MASK, TEXTURE};
use crate::ta_catalogue::{colours, survey};
use crate::ta_import::open;
use crate::ta_place::feature_defs;

const BACK: [u8; 3] = [96, 112, 80];

fn image(canvas: &Canvas) -> RgbImage {
    RgbImage::from_fn(SIDE as u32, SIDE as u32, |x, y| {
        Rgb(canvas.pixels[y as usize * SIDE + x as usize].unwrap_or(BACK))
    })
}

/// TA's colours, and its table of what each of them is in each shade.
type Light<'a> = (&'a Palette, &'a [u8]);

/// The shade of each corner of a piece with these corners and faces: the sum of the
/// light on the average of its faces, cut to a whole number, of which TA takes the last
/// five bits.
fn shades(places: &[[f32; 3]], faces: &[Vec<usize>]) -> Vec<f32> {
    let mut sums = vec![([0.0f32; 3], 0.0f32); places.len()];
    for face in faces.iter().filter(|face| face.len() > 2) {
        let [a, b, c] = [places[face[0]], places[face[1]], places[face[2]]];
        let [b, c] = [b, c].map(|to| -> [f32; 3] { std::array::from_fn(|n| to[n] - a[n]) });
        // Its corners go round it the way a clock does.
        let normal = [
            c[1] * b[2] - c[2] * b[1],
            c[2] * b[0] - c[0] * b[2],
            c[0] * b[1] - c[1] * b[0],
        ];
        let length = normal.iter().map(|n| n * n).sum::<f32>().sqrt();
        for &at in face {
            sums[at].1 += 1.0;
            for n in 0..3 {
                sums[at].0[n] += normal[n] / length.max(f32::MIN_POSITIVE);
            }
        }
    }
    let shade = |(sum, count): ([f32; 3], f32)| {
        let [east, up, south] = sum.map(|n| n / count);
        ((3.99 * east - 5.03 * up + 1.245 * south) as i32 & 31) as f32
    };
    sums.into_iter().map(shade).collect()
}

/// The model as TA draws it, from its own files, in `light`, and `up` higher. A TA:K
/// unit turned to stone has the picture `stone` on every face.
///
/// Without a `light` the colours are those of the textures. With one they are numbers.
fn from_ta(
    bytes: &[u8],
    textures: &HashMap<String, RgbaImage>,
    palette: &Palette,
    stone: Option<&RgbaImage>,
    up: f32,
    light: Option<Light>,
) -> Canvas {
    let int = |at: usize| i32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    // The game negates x and z as it reads the file, and draws -z downwards.
    let place = |at: usize| [-int(at), int(at + 4), int(at + 8)].map(|n| n as f32 / 65536.0);
    let mut canvas = Canvas::new();
    let mut left = vec![(0, [0.0, up, 0.0], true)];
    while let Some((piece, parent, root)) = left.pop() {
        let from = place(piece + 16);
        let base: [f32; 3] = std::array::from_fn(|n| parent[n] + from[n]);
        let corners_of = |number: i32| -> Vec<usize> {
            let face = int(piece + 40) as usize + number as usize * 32;
            (0..int(face + 4) as usize)
                .map(|n| int(face + 12) as usize + n * 2)
                .map(|at| usize::from(u16::from_le_bytes([bytes[at], bytes[at + 1]])))
                .collect()
        };
        let spots: Vec<[f32; 3]> = (0..int(piece + 4) as usize)
            .map(|index| place(int(piece + 36) as usize + index * 12))
            .collect();
        let all: Vec<Vec<usize>> = (0..int(piece + 8)).map(corners_of).collect();
        let shade_at = shades(&spots, &all);
        for number in 0..int(piece + 8) {
            // The square under a selected unit.
            if root && int(piece + 12) == number {
                continue;
            }
            let face = int(piece + 40) as usize + number as usize * 32;
            let on = &all[number as usize];
            let uvs = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
            let corners: Vec<Corner> = on
                .iter()
                .enumerate()
                .map(|(n, &at)| {
                    let at = std::array::from_fn(|k| base[k] + spots[at][k]);
                    seen(at, uvs[n % 4])
                })
                .collect();
            let lit = |u: f32, v: f32, colour: Option<[u8; 3]>| {
                let (Some([number, ..]), Some((palette, table))) = (colour, light) else {
                    return colour;
                };
                let at = |n: usize| shade_at[on[n]];
                let shade = if on.len() == 3 {
                    at(0) * (1.0 - u) + at(1) * (u - v) + at(2) * v
                } else {
                    let top = at(0) * (1.0 - u) + at(1) * u;
                    top * (1.0 - v) + (at(3) * (1.0 - u) + at(2) * u) * v
                };
                let shade = shade.clamp(0.0, 31.0) as usize;
                Some(palette.0[usize::from(table[shade * 256 + usize::from(number)])])
            };
            let name = int(face + 16) as usize;
            if let Some(stone) = stone {
                canvas.fill(&corners, |u, v| lit(u, v, sample(stone, u, v)));
            } else if name == 0 {
                let colour = palette.0[int(face) as usize];
                canvas.fill(&corners, |u, v| lit(u, v, Some(colour)));
            } else {
                let end = name + bytes[name..].iter().position(|&b| b == 0).unwrap();
                let name = String::from_utf8_lossy(&bytes[name..end]).to_lowercase();
                canvas.fill(&corners, |u, v| lit(u, v, sample(&textures[&name], u, v)));
            }
        }
        if int(piece + 44) > 0 {
            left.push((int(piece + 44) as usize, parent, false));
        }
        if int(piece + 48) > 0 {
            left.push((int(piece + 48) as usize, base, false));
        }
    }
    canvas
}

/// How an imported map's sun lights a face with the engine's default colours.
fn sun(normal: [f32; 3]) -> f32 {
    let sun = [-(0.5f32.sqrt()), 0.5f32.sqrt(), 0.0];
    let facing: f32 = (0..3).map(|n| normal[n] * sun[n]).sum();
    0.4 + 0.7 * facing.max(0.0)
}

/// The share of pixels that only one of two pictures fills, and how far apart
/// the colours of the rest are on average, from 0 to 255.
fn apart(a: &Canvas, b: &Canvas) -> (f64, f64) {
    let (mut both, mut one, mut colour) = (0.0, 0.0, 0.0);
    for pair in a.pixels.iter().zip(&b.pixels) {
        match pair {
            (Some(a), Some(b)) => {
                both += 1.0;
                colour += (0..3).map(|n| f64::from(a[n].abs_diff(b[n]))).sum::<f64>() / 3.0;
            }
            (None, None) => {}
            _ => one += 1.0,
        }
    }
    // Neither has a pixel of a model that is all turned away from the camera.
    (
        one / f64::max(both + one, 1.0),
        colour / f64::max(both, 1.0),
    )
}

/// `model` facing the other way.
fn turned(model: &Model) -> Model {
    fn turn(piece: &mut Piece) {
        piece.offset = piece.offset.map(|n| -n);
        piece.offset[1] = -piece.offset[1];
        for vertex in &mut piece.vertices {
            vertex.pos = [-vertex.pos[0], vertex.pos[1], -vertex.pos[2]];
        }
        piece.children.iter_mut().for_each(turn);
    }
    let mut model = model.clone();
    turn(&mut model.root);
    model
}

/// An 8 bit `.pcx`, such as a unit's build picture.
fn pcx(bytes: &[u8]) -> Option<RgbImage> {
    let palette = Palette::read_pcx(bytes).ok()?;
    let word = |at: usize| u32::from(u16::from_le_bytes([bytes[at], bytes[at + 1]]));
    let (width, height, stride) = (word(8) - word(4) + 1, word(10) - word(6) + 1, word(66));
    let mut pixels = Vec::new();
    let mut rest = &bytes[128..];
    while pixels.len() < (stride * height) as usize {
        let (&first, more) = rest.split_first()?;
        rest = more;
        if first >= 0xc0 {
            let (&colour, more) = rest.split_first()?;
            rest = more;
            pixels.extend(std::iter::repeat_n(colour, usize::from(first & 0x3f)));
        } else {
            pixels.push(first);
        }
    }
    Some(RgbImage::from_fn(width, height, |x, y| {
        Rgb(palette.0[usize::from(pixels[(y * stride + x) as usize])])
    }))
}

/// One map that has all of `names`.
fn map_of(names: Vec<String>) -> Map {
    Map {
        width: 0,
        height: 0,
        sea_level: 0,
        heights: Vec::new(),
        features: Vec::new(),
        feature_names: names,
        ground: Ground::Pictures(PictureGrid {
            width: 0,
            height: 0,
            cells: Vec::new(),
        }),
        minimap: None,
    }
}

/// The first frame of every texture the game has, by name.
fn all_textures(files: &Files, palette: &Palette, hole: Option<u8>) -> HashMap<String, RgbaImage> {
    let mut textures = HashMap::new();
    for path in files.list("textures").unwrap() {
        let gaf = Gaf::read(files.read(&path).unwrap().unwrap()).unwrap();
        for sequence in gaf.sequences() {
            if let Ok(Some(frame)) = gaf.frame(sequence, 0) {
                let name = sequence.name.to_ascii_lowercase();
                // The game takes the first it finds.
                textures
                    .entry(name)
                    .or_insert_with(|| super::picture(&frame, palette, hole));
            }
        }
    }
    textures
}

/// Draws every model a TA:K folder defines, as its maps may place none. Which
/// colours and which stone each has are written out here, as the game's files
/// give them, and not asked of the code that is tested.
#[test]
#[ignore = "needs COILBOX_TAK_INSTALL, a TA: Kingdoms folder, and COILBOX_TA_CATALOGUE_OUT, a folder to write to"]
fn every_model_of_a_real_kingdoms_install_is_drawn_as_the_game_draws_it() {
    let game = PathBuf::from(std::env::var("COILBOX_TAK_INSTALL").unwrap());
    let out = crate::ta_catalogue::sheets::out_folder();
    let install = open(&game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();
    let mut modelled: Vec<_> = defs
        .iter()
        .filter(|(_, def)| !def.object.is_empty())
        .collect();
    modelled.sort_by_key(|(name, _)| *name);
    assert!(!modelled.is_empty());

    let map = map_of(modelled.iter().map(|(name, _)| name.to_string()).collect());
    let owns = names(&map, &defs);
    let project = out.join("project-kingdoms");
    let wanted: Vec<String> = owns.values().cloned().collect();
    let unread = write(
        &project,
        &files,
        &map,
        "aramon",
        &defs,
        &wanted,
        &Default::default(),
    )
    .unwrap()
    .models;
    assert_eq!((unread, wanted.len()), (Vec::new(), modelled.len()));
    // Walls have the key that makes a TA feature float.
    assert!(!project.join("LuaGaia").exists());

    let mut sheet = image::open(project.join("unittextures").join(TEXTURE))
        .unwrap()
        .into_rgba8();
    println!("the sheet is {} across", sheet.width());
    // As the engine does, with the holes put where the drawing looks for them.
    let mask = image::open(project.join("unittextures").join(MASK))
        .unwrap()
        .into_rgba8();
    for (colour, mask) in sheet.pixels_mut().zip(mask.pixels()) {
        colour[3] = 255 - mask[3];
    }
    // The demo's sides all have the same colours, so each set is read once.
    let mut sets: Vec<(Palette, HashMap<String, RgbaImage>)> = Vec::new();
    let mut sides = HashMap::new();
    for side in ["ara", "tar", "ver", "zon", "npc"] {
        let bytes = files.read(&format!("palettes/{side}_textures.pcx"));
        let palette = Palette::read_pcx(&bytes.unwrap().unwrap()).unwrap();
        let known = sets.iter().position(|(known, _)| *known == palette);
        let number = known.unwrap_or_else(|| {
            let textures = all_textures(&files, &palette, Some(5));
            sets.push((palette, textures));
            sets.len() - 1
        });
        sides.insert(side, number);
    }
    // How far off every model is as it is, and facing the other way.
    let (mut off, mut off_turned) = (0.0, 0.0);
    for (name, def) in modelled {
        let object = def.object.to_ascii_lowercase();
        let (palette, textures) = &sets[sides[&object[..3]]];
        let bytes = files.read(&format!("objects3d/{object}.3do"));
        let stone = name.ends_with("_stone");
        assert_eq!(def.stone, stone, "{name}");
        let picture = stone.then(|| &textures["basiliskstone"]);
        let source = bytes.unwrap().unwrap();
        let end = if stone { "_stone" } else { "" };
        let file = safe_name(&format!("{object}{end}"), &Default::default());
        let bytes = std::fs::read(project.join(format!("objects3d/{file}.s3o")));
        let model = coilbox_s3o::read(&bytes.unwrap()).unwrap();
        // The game draws a model over the ground, and here it is lifted out of it.
        let up = model.root.offset[1] - coilbox_3do::read(&source).unwrap().root.offset[1];
        let ta = from_ta(&source, textures, palette, picture, up, None);
        let own = draw(&model, &sheet);
        let (outline, colour) = apart(&ta, &own);
        off += outline;
        off_turned += apart(&ta, &draw(&turned(&model), &sheet)).0;
        println!(
            "{name}: {outline:.4} of pixels in one only, colours {colour:.2} apart, up {up:.2}"
        );
        save(
            &out.join(format!("{name}.png")),
            &[
                image(&ta),
                image(&own),
                image(&draw_lit(&model, &sheet, sun)),
            ],
            None,
        );
    }
    println!("in one only, of all: {off:.2}, and turned round {off_turned:.2}");
    assert!(off < off_turned);
}

#[test]
#[ignore = "needs COILBOX_TA_INSTALL, a game folder, and COILBOX_TA_CATALOGUE_OUT, a folder to write to"]
fn every_model_of_a_real_install_is_drawn_as_ta_draws_it() {
    let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
    let out = crate::ta_catalogue::sheets::out_folder();
    let survey = survey(&game).unwrap();
    let install = open(&game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();
    let used: Vec<_> = survey
        .features
        .iter()
        .filter(|used| !used.feature.look.model.is_empty())
        .collect();
    let mut floating: Vec<_> = defs.iter().filter(|(_, def)| def.floats).collect();
    floating.sort_by_key(|(name, _)| *name);
    for (name, def) in floating {
        println!("floats: {name}, {:?} {:?}", def.object, def.filename);
    }

    let (palette, _) = colours(&files, "").unwrap();
    // The numbers of the colours, and TA's table of what each is in each shade.
    let numbers = Palette(std::array::from_fn(|n| [n as u8; 3]));
    let textures = all_textures(&files, &numbers, None);
    let table = files.read("palettes/palette.shd").unwrap().unwrap();

    let mut seen_models = BTreeSet::new();
    let mut results = BTreeMap::new();
    let mut triangles = Vec::new();
    // How far off every model is as it is, and facing the other way.
    let (mut off, mut off_turned) = (0.0, 0.0);
    // No map has them all, and they do not fit on one sheet.
    for (part, used) in used.chunks(50).enumerate() {
        let map = map_of(used.iter().map(|used| used.feature.name.clone()).collect());
        let owns = names(&map, &defs);
        let project = out.join(format!("project-{part}"));
        let wanted: Vec<String> = owns.values().cloned().collect();
        let unread = write(
            &project,
            &files,
            &map,
            "",
            &defs,
            &wanted,
            &Default::default(),
        )
        .unwrap()
        .models;
        assert_eq!(unread, Vec::<String>::new());
        // Those the maps place, and the heaps they turn into.
        assert!(used
            .iter()
            .all(|used| owns.contains_key(&used.feature.name)));

        let sheet = image::open(project.join("unittextures").join(TEXTURE))
            .unwrap()
            .into_rgba8();
        println!("the sheet is {} across", sheet.width());
        for used in used {
            let object = used.feature.def.object.to_ascii_lowercase();
            if !seen_models.insert(object.clone()) {
                continue;
            }
            let ta = from_ta(
                &files.read(&used.feature.look.model).unwrap().unwrap(),
                &textures,
                &numbers,
                None,
                0.0,
                Some((&palette, &table)),
            );
            let file = format!("{}.s3o", safe_name(&object, &Default::default()));
            let bytes = std::fs::read(project.join("objects3d").join(file)).unwrap();
            let model = coilbox_s3o::read(&bytes).unwrap();
            let count: usize = model.root.walk().iter().map(|p| p.indices.len() / 3).sum();
            triangles.push((count, object.clone()));
            let own = draw(&model, &sheet);
            results.insert(object.clone(), apart(&ta, &own));
            off += results[&object].0;
            off_turned += apart(&ta, &draw(&turned(&model), &sheet)).0;
            let icon = files
                .read(&format!(
                    "unitpics/{}.pcx",
                    object.trim_end_matches("_dead")
                ))
                .ok()
                .flatten()
                .and_then(|bytes| pcx(&bytes));
            save(
                &out.join(format!("{}.png", used.feature.name)),
                &[
                    image(&ta),
                    image(&own),
                    image(&draw_lit(&model, &sheet, sun)),
                ],
                icon,
            );
        }
    }
    println!("in one only, of all: {off:.2}, and turned round {off_turned:.2}");
    assert!(off < off_turned);
    triangles.sort();
    println!("triangles, the most: {:?}", triangles.last());
    let mean =
        |of: fn(&(f64, f64)) -> f64| results.values().map(of).sum::<f64>() / results.len() as f64;
    println!(
        "{} models: {:.4} of pixels in one only, colours {:.2} apart",
        results.len(),
        mean(|r| r.0),
        mean(|r| r.1)
    );
    let mut worst: Vec<_> = results.iter().collect();
    worst.sort_by(|a, b| b.1 .1.total_cmp(&a.1 .1));
    println!("worst colours: {:?}", &worst[..8]);
    worst.sort_by(|a, b| b.1 .0.total_cmp(&a.1 .0));
    println!("worst outlines: {:?}", &worst[..8]);
    for tooth in ["armdrag", "cordrag", "corfort", "corfdrag", "armfdrag"] {
        println!("{tooth}: {:?}", results[tooth]);
    }
}

/// The pictures side by side, cut to what is drawn on them.
fn save(path: &Path, pictures: &[RgbImage], icon: Option<RgbImage>) {
    let drawn = |x: u32, y: u32| pictures.iter().any(|p| p.get_pixel(x, y).0 != BACK);
    let all = (0..SIDE as u32).flat_map(|y| (0..SIDE as u32).map(move |x| (x, y)));
    let reach = all
        .filter(|&(x, y)| drawn(x, y))
        .map(|(x, y)| (x.abs_diff(SIDE as u32 / 2)).max(y.abs_diff(SIDE as u32 / 2)))
        .max()
        .unwrap_or(0);
    let half = (reach + 8).min(SIDE as u32 / 2);
    let from = SIDE as u32 / 2 - half;
    let icons = icon.map(|icon| {
        let height = (2 * half).min(256);
        let width = icon.width() * height / icon.height();
        imageops::resize(&icon, width, height, imageops::FilterType::Nearest)
    });
    let extra = icons.as_ref().map_or(0, |icon| icon.width() + 8);
    let across = pictures.len() as u32 * (2 * half + 8);
    let mut out = RgbImage::from_pixel(across + extra, 2 * half, Rgb([20; 3]));
    for (n, picture) in pictures.iter().enumerate() {
        let cut = imageops::crop_imm(picture, from, from, 2 * half, 2 * half).to_image();
        imageops::replace(&mut out, &cut, i64::from(n as u32 * (2 * half + 8)), 0);
    }
    if let Some(icon) = icons {
        imageops::replace(&mut out, &icon, i64::from(across), 0);
    }
    out.save(path).unwrap();
}
