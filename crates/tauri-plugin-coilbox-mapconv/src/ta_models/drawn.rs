//! Converts every model a real install's maps place, and draws each from TA's
//! camera twice: from the converted files, and straight from the `.3do` and
//! `.gaf` files as TA fills its faces, which is what the first has to match.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use coilbox_ta::{Files, Gaf, Ground, Map, Palette, PictureGrid};
use image::{imageops, Rgb, RgbImage, RgbaImage};

use super::{names, safe_name, write, MASK, TEXTURE};
use crate::ta_catalogue::{colours, survey};
use crate::ta_import::open;
use crate::ta_place::feature_defs;

/// Pixels of a picture for each of TA's.
const SCALE: f32 = 4.0;
const SIDE: usize = 1024;
const BACK: [u8; 3] = [96, 112, 80];

/// A corner on the picture: across, down, towards the camera, and where on the
/// texture.
type Corner = [f32; 5];

/// A picture being drawn, with how near each pixel is.
struct Canvas {
    pixels: Vec<Option<[u8; 3]>>,
    near: Vec<f32>,
}

impl Canvas {
    fn new() -> Self {
        Self {
            pixels: vec![None; SIDE * SIDE],
            near: vec![f32::MIN; SIDE * SIDE],
        }
    }

    /// Fills a face row by row, evenly between where the row meets its edges, as
    /// TA does. One turned away is not drawn, and neither is a hole.
    fn fill(&mut self, face: &[Corner], colour: impl Fn(f32, f32) -> Option<[u8; 3]>) {
        let turned: f32 = (0..face.len())
            .map(|at| (face[at], face[(at + 1) % face.len()]))
            .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
            .sum();
        if turned <= 0.0 {
            return;
        }
        let rows = face.iter().map(|c| c[1]);
        let (top, bottom) = (
            rows.clone().fold(f32::MAX, f32::min),
            rows.fold(f32::MIN, f32::max),
        );
        for y in top.max(0.0) as usize..=(bottom.max(0.0) as usize).min(SIDE - 1) {
            let row = y as f32 + 0.5;
            let mut meets: Vec<Corner> = (0..face.len())
                .map(|at| (face[at], face[(at + 1) % face.len()]))
                .filter(|(a, b)| (a[1] <= row) != (b[1] <= row))
                .map(|(a, b)| between(a, b, (row - a[1]) / (b[1] - a[1])))
                .collect();
            meets.sort_by(|a, b| a[0].total_cmp(&b[0]));
            let (Some(&left), Some(&right)) = (meets.first(), meets.last()) else {
                continue;
            };
            for x in left[0].max(0.0) as usize..=(right[0].max(0.0) as usize).min(SIDE - 1) {
                let across = x as f32 + 0.5;
                if across < left[0] || across >= right[0] {
                    continue;
                }
                let here = between(left, right, (across - left[0]) / (right[0] - left[0]));
                let at = y * SIDE + x;
                if here[2] < self.near[at] - 0.01 {
                    continue;
                }
                if let Some(colour) = colour(here[3], here[4]) {
                    self.near[at] = here[2];
                    self.pixels[at] = Some(colour);
                }
            }
        }
    }

    fn image(&self) -> RgbImage {
        RgbImage::from_fn(SIDE as u32, SIDE as u32, |x, y| {
            Rgb(self.pixels[y as usize * SIDE + x as usize].unwrap_or(BACK))
        })
    }
}

fn between(a: Corner, b: Corner, part: f32) -> Corner {
    std::array::from_fn(|n| a[n] + (b[n] - a[n]) * part)
}

/// Where TA's camera shows a place: half its height further up the screen.
fn seen([x, y, z]: [f32; 3], [u, v]: [f32; 2]) -> Corner {
    let middle = SIDE as f32 / 2.0;
    [
        x * SCALE + middle,
        (z - y / 2.0) * SCALE + middle,
        y * 2.0 + z,
        u,
        v,
    ]
}

/// The model as TA draws it, from its own files, unlit, and `up` higher. A TA:K
/// unit turned to stone has the picture `stone` on every face.
fn from_ta(
    bytes: &[u8],
    textures: &HashMap<String, RgbaImage>,
    palette: &Palette,
    stone: Option<&RgbaImage>,
    up: f32,
) -> Canvas {
    let int = |at: usize| i32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let place = |at: usize| [int(at), int(at + 4), -int(at + 8)].map(|n| n as f32 / 65536.0);
    let mut canvas = Canvas::new();
    let mut left = vec![(0, [0.0, up, 0.0], true)];
    while let Some((piece, parent, root)) = left.pop() {
        let from = place(piece + 16);
        let base: [f32; 3] = std::array::from_fn(|n| parent[n] + from[n]);
        for number in 0..int(piece + 8) {
            // The square under a selected unit.
            if root && int(piece + 12) == number {
                continue;
            }
            let face = int(piece + 40) as usize + number as usize * 32;
            let count = int(face + 4) as usize;
            let corners: Vec<Corner> = (0..count)
                .map(|n| {
                    let index = int(face + 12) as usize + n * 2;
                    let index = usize::from(u16::from_le_bytes([bytes[index], bytes[index + 1]]));
                    let at = place(int(piece + 36) as usize + index * 12);
                    let uv = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]][n % 4];
                    seen(std::array::from_fn(|n| base[n] + at[n]), uv)
                })
                .collect();
            let name = int(face + 16) as usize;
            if let Some(stone) = stone {
                canvas.fill(&corners, |u, v| sample(stone, u, v));
            } else if name == 0 {
                let colour = palette.0[int(face) as usize];
                canvas.fill(&corners, |_, _| Some(colour));
            } else {
                let end = name + bytes[name..].iter().position(|&b| b == 0).unwrap();
                let name = String::from_utf8_lossy(&bytes[name..end]).to_lowercase();
                canvas.fill(&corners, |u, v| sample(&textures[&name], u, v));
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

/// The colour there, or nothing for a hole.
fn sample(image: &RgbaImage, u: f32, v: f32) -> Option<[u8; 3]> {
    let at = |part: f32, side: u32| ((part * side as f32) as u32).min(side - 1);
    let [r, g, b, hole] = image
        .get_pixel(at(u, image.width()), at(v, image.height()))
        .0;
    (hole < 128).then_some([r, g, b])
}

/// The converted model from the same camera, unlit or lit as an imported map's
/// sun lights it with the engine's default colours.
fn from_s3o(model: &coilbox_s3o::Model, sheet: &RgbaImage, lit: bool) -> Canvas {
    let mut canvas = Canvas::new();
    let mut left = vec![(&model.root, [0.0; 3])];
    while let Some((piece, parent)) = left.pop() {
        let base: [f32; 3] = std::array::from_fn(|n| parent[n] + piece.offset[n]);
        left.extend(piece.children.iter().map(|child| (child, base)));
        for corners in piece.triangles().as_chunks::<3>().0 {
            let corners = corners.map(|at| piece.vertices[at as usize]);
            // Wound the other way round from a `.3do`.
            let face = [corners[0], corners[2], corners[1]]
                .map(|c| seen(std::array::from_fn(|n| base[n] + c.pos[n]), c.uv));
            let light = if lit {
                let sun = [-(0.5f32.sqrt()), 0.5f32.sqrt(), 0.0];
                let facing: f32 = (0..3).map(|n| corners[0].normal[n] * sun[n]).sum();
                0.4 + 0.7 * facing.max(0.0)
            } else {
                1.0
            };
            canvas.fill(&face, |u, v| {
                sample(sheet, u, v)
                    .map(|colour| colour.map(|c| (f32::from(c) * light).min(255.0) as u8))
            });
        }
    }
    canvas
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
    (one / (both + one), colour / both)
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
    let project = out.join("project");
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
    .unwrap();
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
    for (name, def) in modelled {
        let object = def.object.to_ascii_lowercase();
        let (palette, textures) = &sets[sides[&object[..3]]];
        let bytes = files.read(&format!("objects3d/{object}.3do"));
        let stone = name.ends_with("_stone");
        assert_eq!(def.stone, stone, "{name}");
        let picture = stone.then(|| &textures["basiliskstone"]);
        let source = bytes.unwrap().unwrap();
        let end = if stone { "_stone" } else { "" };
        let bytes = std::fs::read(project.join(format!("objects3d/ta_{object}{end}.s3o")));
        let model = coilbox_s3o::read(&bytes.unwrap()).unwrap();
        // The game draws a model over the ground, and here it is lifted out of it.
        let up = model.root.offset[1] - coilbox_3do::read(&source).unwrap().root.offset[1];
        let ta = from_ta(&source, textures, palette, picture, up);
        let own = from_s3o(&model, &sheet, false);
        let (outline, colour) = apart(&ta, &own);
        println!(
            "{name}: {outline:.4} of pixels in one only, colours {colour:.2} apart, up {up:.2}"
        );
        save(
            &out.join(format!("{name}.png")),
            &[
                ta.image(),
                own.image(),
                from_s3o(&model, &sheet, true).image(),
            ],
            None,
        );
    }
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

    let map = map_of(used.iter().map(|used| used.feature.name.clone()).collect());
    let owns = names(&map, &defs);
    let project = out.join("project");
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
    .unwrap();
    assert_eq!(unread, Vec::<String>::new());
    // Those the maps place, and the heaps they turn into.
    assert!(used
        .iter()
        .all(|used| owns.contains_key(&used.feature.name)));

    let sheet = image::open(project.join("unittextures").join(TEXTURE))
        .unwrap()
        .into_rgba8();
    let (palette, _) = colours(&files, "").unwrap();
    let textures = all_textures(&files, &palette, None);

    let mut seen_models = BTreeSet::new();
    let mut results = BTreeMap::new();
    let mut triangles = Vec::new();
    for used in &used {
        let object = used.feature.def.object.to_ascii_lowercase();
        if !seen_models.insert(object.clone()) {
            continue;
        }
        let ta = from_ta(
            &files.read(&used.feature.look.model).unwrap().unwrap(),
            &textures,
            &palette,
            None,
            0.0,
        );
        let file = format!("{}.s3o", safe_name(&object, &Default::default()));
        let bytes = std::fs::read(project.join("objects3d").join(file)).unwrap();
        let model = coilbox_s3o::read(&bytes).unwrap();
        let count: usize = model.root.walk().iter().map(|p| p.indices.len() / 3).sum();
        triangles.push((count, object.clone()));
        let own = from_s3o(&model, &sheet, false);
        results.insert(object.clone(), apart(&ta, &own));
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
                ta.image(),
                own.image(),
                from_s3o(&model, &sheet, true).image(),
            ],
            icon,
        );
    }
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
