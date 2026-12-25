//! Makes every picture a real install's maps place into a model, and draws each
//! beside its picture, on a sheet for each world: TA's own picture, the model
//! from TA's camera, from the south west and the north east at an angle people play
//! at, and from low in the east and the south east.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;

use coilbox_s3o::Model;
use coilbox_ta::{Files, Frame, Map, Palette};
use image::{imageops, Rgb, RgbImage, RgbaImage};

use super::shape::SUN;
use super::*;
use crate::ta_catalogue::{same_pictures, survey, Described, Survey};
use crate::ta_import::{open, tests::tnt};
use crate::ta_place::feature_defs;

const BACK: [u8; 3] = [112, 116, 104];
const GAP: u32 = 6;

/// A camera with no perspective: where a place is on the picture, across and
/// down, and how near it is.
type Camera = dyn Fn([f32; 3]) -> [f32; 3];

fn tas_camera([x, y, z]: [f32; 3]) -> [f32; 3] {
    [x, z - y / 2.0, y * 2.0 + z]
}

/// From `turn` degrees round from the south, `down` degrees above the ground.
fn camera(turn: f32, down: f32) -> impl Fn([f32; 3]) -> [f32; 3] {
    let ((ts, tc), (ds, dc)) = (turn.to_radians().sin_cos(), down.to_radians().sin_cos());
    move |[x, y, z]| {
        let (x, z) = (x * tc - z * ts, x * ts + z * tc);
        [x, z * ds - y * dc, z * dc + y * ds]
    }
}

struct Sheets {
    colours: RgbaImage,
    mask: RgbaImage,
}

impl Form {
    /// Whether it is flat cards cut to the outline, or stands on some. Beyond All
    /// Reason draws what is clear on them too.
    fn is_cut(self) -> bool {
        matches!(
            self,
            Self::Tree | Self::Balloon | Self::Strands | Self::Hug | Self::Slim | Self::Rooted
        )
    }

    /// Whether it lies on the ground in all of TA's worlds. A boulder can be a thin
    /// stone on its edge.
    fn is_low(self) -> bool {
        matches!(
            self,
            Self::Vehicle | Self::Barrier | Self::Walls | Self::Rubble | Self::Tubes | Self::Hug
        )
    }
}

/// The faces of `piece` and what is in it, each with its places and where it is
/// on the texture. Only the first of the pictures it plays.
fn faces(model: &Model) -> Vec<[([f32; 3], [f32; 2]); 3]> {
    let piece = model.root.children.first().unwrap_or(&model.root);
    piece
        .triangles()
        .as_chunks::<3>()
        .0
        .iter()
        .map(|face| {
            face.map(|n| piece.vertices[n as usize])
                .map(|v| (v.pos, v.uv))
        })
        .collect()
}

/// Draws `model` with its shadow under it, cut to what is drawn, or to `size`
/// with the feature's place at its anchor. Answers the number of the face that shows
/// at each pixel too.
fn draw(
    model: &Model,
    sheets: &Sheets,
    camera: &Camera,
    size: Option<((usize, usize), (i32, i32))>,
) -> (RgbImage, Vec<Option<usize>>) {
    let faces = faces(model);
    let cast = |[x, y, z]: [f32; 3]| [x + SUN[0] * y, 0.0, z - SUN[1] * y];
    let ends = |n: usize| {
        faces
            .iter()
            .flatten()
            .flat_map(|&(at, _)| [camera(at)[n], camera(cast(at))[n]])
            .fold((0.0f32, 0.0f32), |(low, high), at| {
                (low.min(at), high.max(at))
            })
    };
    let ((width, height), (left, top)) = size.unwrap_or_else(|| {
        let ((x0, x1), (y0, y1)) = (ends(0), ends(1));
        let (left, top) = (-x0.floor() as i32 + 1, -y0.floor() as i32 + 1);
        let side = |from: i32, to: f32| (from + to.ceil() as i32 + 2) as usize;
        ((side(left, x1), side(top, y1)), (left, top))
    });
    let mut picture = RgbImage::from_pixel(width as u32, height as u32, Rgb(BACK));
    let mut filled = vec![None; width * height];
    let mut near = vec![f32::MIN; width * height];
    let side = sheets.colours.width() as f32;
    for shadow in [true, false] {
        for (number, face) in faces.iter().enumerate() {
            let at = face.map(|(at, _)| camera(if shadow { cast(at) } else { at }));
            let at = at.map(|[x, y, near]| [x + left as f32, y + top as f32, near]);
            let [a, b, c] = at;
            let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
            // Turned away, or seen edge on.
            if (!shadow && area >= -1e-3) || area.abs() < 1e-3 {
                continue;
            }
            let ends = |n: usize, most: usize| {
                let all = at.map(|p| p[n]);
                let low = all.into_iter().fold(f32::MAX, f32::min).max(0.0) as usize;
                let high = all.into_iter().fold(0.0, f32::max).ceil() as usize;
                low..high.min(most)
            };
            for y in ends(1, height) {
                for x in ends(0, width) {
                    let (px, py) = (x as f32 + 0.5, y as f32 + 0.5);
                    let part = |p: [f32; 3], q: [f32; 3]| {
                        ((q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0])) / area
                    };
                    let parts = [part(b, c), part(c, a), part(a, b)];
                    if parts.iter().any(|&p| p < -1e-4) {
                        continue;
                    }
                    let mix = |of: [f32; 3]| (0..3).map(|n| of[n] * parts[n]).sum::<f32>();
                    let uv = [0, 1].map(|n| mix(face.map(|(_, uv)| uv[n])) * side);
                    let uv = uv.map(|at| (at.max(0.0) as u32).min(side as u32 - 1));
                    if sheets.mask.get_pixel(uv[0], uv[1]).0[3] < 128 {
                        continue;
                    }
                    let (n, deep) = (y * width + x, mix(at.map(|p| p[2])));
                    if shadow {
                        picture.put_pixel(x as u32, y as u32, Rgb(BACK.map(|c| c / 2)));
                    } else if deep > near[n] {
                        near[n] = deep;
                        filled[n] = Some(number);
                        let [r, g, b, _] = sheets.colours.get_pixel(uv[0], uv[1]).0;
                        picture.put_pixel(x as u32, y as u32, Rgb([r, g, b]));
                    }
                }
            }
        }
    }
    (picture, filled)
}

/// How much of what shows of `model`, from all sides and from two heights, is on faces
/// seen so nearly edge on that their picture is squeezed to a third or less. Then it is
/// streaks, and where such faces lie side by side they look like a comb (#6586).
fn squeezed(model: &Model, sheets: &Sheets) -> f32 {
    const LEAST: f32 = 3.0;
    let faces = faces(model);
    let (mut all, mut thin) = (0, 0);
    for (turn, down) in (0..24).flat_map(|n| [30.0, 55.0].map(|down| (15.0 * n as f32, down))) {
        let camera = camera(turn, down);
        let is_thin: Vec<bool> = faces
            .iter()
            .map(|face| {
                let [a, b, c] = face.map(|(at, uv)| (camera(at), uv));
                let side = |p: ([f32; 3], [f32; 2])| {
                    let on = [p.0[0] - a.0[0], p.0[1] - a.0[1]];
                    (on, [p.1[0] - a.1[0], p.1[1] - a.1[1]])
                };
                let ((p, up), (q, uq)) = (side(b), side(c));
                // The picture's two ways, as they go across and down the screen.
                let area = up[0] * uq[1] - up[1] * uq[0];
                let across = [0, 1].map(|n| (p[n] * uq[1] - q[n] * up[1]) / area);
                let along = [0, 1].map(|n| (q[n] * up[0] - p[n] * uq[0]) / area);
                let sum: f32 = across.iter().chain(&along).map(|n| n * n).sum();
                let turned = (across[0] * along[1] - across[1] * along[0]).abs();
                // The most over the least that it is stretched, from their squares.
                let most = (sum + (sum * sum - 4.0 * turned * turned).max(0.0).sqrt()) / 2.0;
                most > LEAST * turned
            })
            .collect();
        for number in draw(model, sheets, &camera, None).1.into_iter().flatten() {
            all += 1;
            thin += usize::from(is_thin[number]);
        }
    }
    thin as f32 / all as f32
}

/// The part of the area of `model`'s faces where its picture is clear.
fn clear(model: &Model, sheets: &Sheets) -> f32 {
    const PARTS: usize = 16;
    let side = sheets.mask.width() as f32;
    let (mut clear, mut whole) = (0.0, 0.0);
    for face in faces(model) {
        let [a, b, c] = face.map(|(at, _)| at);
        let to = |p: [f32; 3]| [0, 1, 2].map(|n| p[n] - a[n]);
        let (b, c) = (to(b), to(c));
        let cross = [1, 2, 0].map(|n| b[n] * c[(n + 1) % 3] - b[(n + 1) % 3] * c[n]);
        let area = cross.iter().map(|part| part * part).sum::<f32>().sqrt() / 2.0;
        let uv = face.map(|(_, uv)| uv);
        let places = (0..PARTS).flat_map(|i| (0..PARTS - i).map(move |j| (i, j)));
        let count = (PARTS * (PARTS + 1) / 2) as f32;
        for (i, j) in places {
            let [i, j] = [i, j].map(|n| (n as f32 + 1.0 / 3.0) / PARTS as f32);
            let at =
                [0, 1].map(|n| uv[0][n] + (uv[1][n] - uv[0][n]) * i + (uv[2][n] - uv[0][n]) * j);
            let at = at.map(|at| (at.max(0.0) * side).min(side - 1.0) as u32);
            if sheets.mask.get_pixel(at[0], at[1]).0[3] < 128 {
                clear += area / count;
            }
        }
        whole += area;
    }
    clear / whole
}

/// TA's picture as it draws it.
fn own(frame: &Frame, palette: &Palette) -> RgbImage {
    RgbImage::from_fn(frame.width as u32, frame.height as u32, |x, y| {
        let colour = frame.pixels[y as usize * frame.width + x as usize];
        Rgb(colour.map_or(BACK, |colour| palette.0[usize::from(colour)]))
    })
}

/// Pictures side by side.
fn beside(pictures: &[RgbImage]) -> RgbImage {
    let width = pictures.iter().map(|p| p.width() + GAP).sum::<u32>();
    let height = pictures.iter().map(RgbImage::height).max().unwrap_or(1);
    let mut out = RgbImage::from_pixel(width, height, Rgb(BACK));
    let mut left = 0;
    for picture in pictures {
        let top = i64::from(height - picture.height());
        imageops::replace(&mut out, picture, left, top);
        left += i64::from(picture.width() + GAP);
    }
    out
}

/// Pictures in rows on sheets of at most `most` pixels high.
fn in_rows(pictures: &[RgbImage], most: u32) -> Vec<RgbImage> {
    const WIDTH: u32 = 1600;
    /// Where each picture on a sheet goes, and how high the sheet is.
    type Placed<'a> = (Vec<(u32, u32, &'a RgbImage)>, u32);
    let mut sheets: Vec<Placed> = vec![(Vec::new(), GAP)];
    let (mut left, mut top, mut tall) = (GAP, GAP, 0);
    for picture in pictures {
        if left > GAP && left + picture.width() + 2 * GAP > WIDTH {
            (left, top, tall) = (GAP, top + tall + 2 * GAP, 0);
        }
        if left == GAP && top + picture.height() > most && top > GAP {
            sheets.push((Vec::new(), GAP));
            (top, tall) = (GAP, 0);
        }
        tall = tall.max(picture.height());
        let sheet = sheets.last_mut().unwrap();
        sheet.0.push((left, top, picture));
        sheet.1 = sheet.1.max(top + tall + GAP);
        left += picture.width() + 3 * GAP;
    }
    sheets
        .into_iter()
        .map(|(placed, height)| {
            let width = placed
                .iter()
                .map(|(left, _, picture)| left + picture.width() + GAP)
                .fold(WIDTH, u32::max);
            let mut out = RgbImage::from_pixel(width, height, Rgb([40; 3]));
            for (left, top, picture) in placed {
                imageops::replace(&mut out, picture, left.into(), top.into());
            }
            out
        })
        .collect()
}

/// A map that places the features called `names`.
fn a_map(names: Vec<String>) -> Map {
    Map {
        feature_names: names,
        ..Map::read(&tnt(16, |_, _| 0)).unwrap()
    }
}

/// Makes the pictures of one world, some at a time as a map would have them, and
/// answers each one's models and sheets by its name.
fn made(
    out: &Path,
    files: &Files,
    world: &str,
    defs: &HashMap<String, FeatureDef>,
    names: &[String],
) -> HashMap<String, (Model, usize)> {
    let mut models = HashMap::new();
    for (number, names) in names.chunks(100).enumerate() {
        let project = out.join(format!("project-{number}"));
        let map = a_map(names.to_vec());
        let owns = super::names(&map, defs);
        let wanted: Vec<String> = names.iter().map(|name| owns[name].clone()).collect();
        let none = BTreeMap::new();
        let unread = write(&project, files, &map, world, defs, &wanted, &none)
            .unwrap()
            .models;
        assert_eq!(unread, Vec::<String>::new());
        let (features, errors) = crate::custom_features::definitions(&project);
        assert_eq!(errors, Vec::<String>::new());
        for name in names {
            let own = features.iter().find(|f| f.name == owns[name]).unwrap();
            let Some(object) = &own.object else {
                assert!(own.keys.decal.is_some(), "{name}");
                continue;
            };
            let bytes = std::fs::read(project.join("objects3d").join(object)).unwrap();
            models.insert(name.clone(), (coilbox_s3o::read(&bytes).unwrap(), number));
        }
    }
    models
}

#[test]
#[ignore = "needs COILBOX_TA_INSTALL, a game folder, and COILBOX_TA_CATALOGUE_OUT, a folder to write to"]
fn every_picture_of_a_real_install_is_drawn_as_ta_draws_it() {
    let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
    let Survey { features, .. } = survey(&game).unwrap();
    let firsts = same_pictures(&features);
    // Each picture once, where it is used most.
    let mut worlds: BTreeMap<String, Vec<Described>> = BTreeMap::new();
    for (at, used) in features.iter().enumerate() {
        if firsts[at] == Some(at) {
            let here = worlds.entry(used.main_world().to_string()).or_default();
            here.push(used.feature.clone());
        }
    }
    draw_all(&game, worlds);
}

/// Every picture the game defines, as a map of the kingdom it is for has it.
/// The demo has few maps, and a full install's place more of them.
#[test]
#[ignore = "needs COILBOX_TAK_INSTALL, a TA: Kingdoms folder, and COILBOX_TA_CATALOGUE_OUT, a folder to write to"]
fn every_picture_of_a_real_kingdoms_install_is_drawn_as_ta_draws_it() {
    let game = PathBuf::from(std::env::var("COILBOX_TAK_INSTALL").unwrap());
    let install = open(&game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();
    let mut names: Vec<&str> = defs.keys().map(String::as_str).collect();
    names.sort_unstable();
    let mut worlds: BTreeMap<String, Vec<Described>> = BTreeMap::new();
    for one in describe(&files, &defs, names) {
        if one.picture().is_some() {
            let world = one.def.world.to_ascii_lowercase();
            worlds.entry(world).or_default().push(one);
        }
    }
    draw_all(&game, worlds);
}

/// Makes and draws the pictures of each world, and checks that no pixel of any
/// is lost, added or another colour from TA's camera, that nothing which lies on the
/// ground stands on end, and that little of any card is clear.
fn draw_all(game: &Path, worlds: BTreeMap<String, Vec<Described>>) {
    let only = std::env::var("COILBOX_TA_WORLD").ok();
    let out = crate::ta_catalogue::sheets::out_folder();
    let install = open(game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();

    let (mut count, mut pixels, mut lost, mut extra, mut wrong) = (0, 0, 0, 0, 0);
    let mut played = 0;
    let mut most = (0, String::new());
    let mut combed: BTreeMap<String, Vec<f32>> = BTreeMap::new();
    let (mut on_end, mut dark) = (Vec::new(), Vec::new());
    for (world, here) in &worlds {
        if only.as_ref().is_some_and(|only| only != world) {
            continue;
        }
        let here: Vec<_> = here
            .iter()
            .filter(|one| !one.def.is_resource() && one.look.model.is_empty())
            .collect();
        if here.is_empty() {
            continue;
        }
        let (palette, _) = colours(&files, world).unwrap();
        let folder = out.join(world.replace(' ', "_"));
        let names: Vec<String> = here.iter().map(|one| one.name.clone()).collect();
        let models = made(&folder, &files, world, &defs, &names);
        let mut sheets: HashMap<(usize, String), Sheets> = HashMap::new();
        let mut index = String::new();
        let mut pictures = Vec::new();
        for feature in here {
            let Some((model, number)) = models.get(&feature.name) else {
                index += &format!("{}: a mark on the ground\n", feature.name);
                continue;
            };
            let key = (*number, model.texture1.clone());
            let sheets = sheets.entry(key).or_insert_with(|| {
                let project = folder.join(format!("project-{number}"));
                let open = |name: &str| {
                    let path = project.join("unittextures").join(name);
                    image::open(path).unwrap().into_rgba8()
                };
                Sheets {
                    colours: open(&model.texture1),
                    mask: open(&model.texture2),
                }
            });
            let frame = feature.picture().unwrap();
            let ta = own(frame, &palette);
            let size = Some(((frame.width, frame.height), frame.anchor));
            let (same, filled) = draw(model, sheets, &tas_camera, size);
            count += 1;
            let mut off = 0;
            for (at, colour) in frame.pixels.iter().enumerate() {
                let on = ((at % frame.width) as u32, (at / frame.width) as u32);
                pixels += usize::from(colour.is_some());
                lost += usize::from(colour.is_some() && filled[at].is_none());
                extra += usize::from(colour.is_none() && filled[at].is_some());
                let differs =
                    colour.is_some() && ta.get_pixel(on.0, on.1) != same.get_pixel(on.0, on.1);
                wrong += usize::from(differs);
                off += usize::from(differs || (colour.is_none() && filled[at].is_some()));
            }
            // The rest of the pictures it plays.
            for (n, frame) in feature.look.picture.iter().flatten().enumerate().skip(1) {
                let Some(piece) = model.root.children.get(n) else {
                    break;
                };
                let one = Model {
                    root: piece.clone(),
                    ..model.clone()
                };
                let size = Some(((frame.width, frame.height), frame.anchor));
                let (same, filled) = draw(&one, sheets, &tas_camera, size);
                let ta = own(frame, &palette);
                played += 1;
                for (at, colour) in frame.pixels.iter().enumerate() {
                    let on = ((at % frame.width) as u32, (at / frame.width) as u32);
                    lost += usize::from(colour.is_some() && filled[at].is_none());
                    extra += usize::from(colour.is_none() && filled[at].is_some());
                    wrong += usize::from(
                        colour.is_some() && ta.get_pixel(on.0, on.1) != same.get_pixel(on.0, on.1),
                    );
                }
            }
            let triangles = faces(model).len();
            most = most.max((triangles, feature.name.clone()));
            let form = match install.game() {
                Game::TotalAnnihilation => form(&feature.def, frame),
                Game::Kingdoms => kingdoms_form(&feature.def, frame),
            };
            let (tall, says) = (model.height, feature.def.height);
            let size = [0, 1, 2].map(|n| {
                let at = faces(model).into_iter().flatten().map(|(at, _)| at[n]);
                at.clone().fold(f32::MIN, f32::max) - at.fold(f32::MAX, f32::min)
            });
            let high = size[1] / size[0].min(size[2]).max(1.0);
            // A thin barrier from west to east is 1.8.
            if form.is_low() && high > 2.0 {
                on_end.push(format!("{} {form:?} {size:.0?}", feature.name));
            }
            let clear = clear(model, sheets);
            if form.is_cut() && clear > 0.12 {
                dark.push(format!("{} {form:?} {clear:.2}", feature.name));
            }
            if matches!(form, Form::Tree | Form::Rubble | Form::Statue) {
                let of = combed.entry(format!("{form:?}")).or_default();
                of.push(squeezed(model, sheets));
            }
            index += &format!(
                "{}: {form:?}, {tall:.0} tall, TA says {says}, {triangles} triangles, {:.0}% clear, {off} pixels off\n",
                feature.name,
                clear * 100.0,
            );
            pictures.push(beside(&[
                ta,
                same,
                draw(model, sheets, &camera(-30.0, 40.0), None).0,
                draw(model, sheets, &camera(150.0, 40.0), None).0,
                draw(model, sheets, &camera(90.0, 15.0), None).0,
                draw(model, sheets, &camera(45.0, 28.0), None).0,
            ]));
        }
        std::fs::write(folder.join("index.txt"), index).unwrap();
        for (number, sheet) in in_rows(&pictures, 1600).iter().enumerate() {
            let file = format!("{}-{}.png", world.replace(' ', "_"), number + 1);
            sheet.save(out.join(file)).unwrap();
        }
    }
    println!("{count} models, {pixels} pixels: {lost} lost, {extra} extra, {wrong} not the same");
    println!("and {played} more pictures that are played");
    println!("the most triangles: {most:?}");
    for (form, squeezed) in combed {
        let count = squeezed.len() as f32;
        let mean = squeezed.iter().sum::<f32>() / count;
        println!(
            "{:.1}% of what shows of {count} of {form} is squeezed",
            mean * 100.0
        );
    }
    assert_eq!((lost, extra, wrong), (0, 0, 0));
    assert_eq!(
        on_end,
        Vec::<String>::new(),
        "taller than they are wide or deep"
    );
    assert_eq!(dark, Vec::<String>::new(), "mostly clear");
}

/// Every map's scenery at once, as one import has it: whether its pictures fit
/// their sheets, and how large they are on them.
#[test]
#[ignore = "needs COILBOX_TA_INSTALL, a game folder"]
fn every_map_of_a_real_install_fits_its_sheets() {
    let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
    let install = open(&game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();
    let paths = crate::ta_import::map_paths(&install, &game).unwrap().maps;
    let mut worst: Vec<(usize, u64, usize, String)> = Vec::new();
    // Each set of features once. Many maps share theirs.
    let mut seen = std::collections::BTreeSet::new();
    let folder = crate::ta_import::tests::temp_dir("sheets-fit");
    for (_, path) in paths {
        let map = Map::read(&crate::ta_import::read(&files, &path).unwrap()).unwrap();
        let owns: Vec<String> = super::names(&map, &defs).into_values().collect();
        if owns.is_empty() || !seen.insert(owns.clone()) {
            continue;
        }
        worst.push((owns.len(), 0, 0, path));
    }
    // The ones with the most in them are the ones that could fail.
    worst.sort_by_key(|(count, ..)| std::cmp::Reverse(*count));
    println!("{} different sets of features", worst.len());
    worst.truncate(12);
    for (count, bytes, sheets, path) in &mut worst {
        let map = Map::read(&crate::ta_import::read(&files, path).unwrap()).unwrap();
        let wanted: Vec<String> = super::names(&map, &defs).into_values().collect();
        let project = folder.join(path.replace(['/', ' '], "_"));
        let started = std::time::Instant::now();
        let unread = write(&project, &files, &map, "", &defs, &wanted, &BTreeMap::new())
            .unwrap()
            .models;
        let took = started.elapsed();
        for entry in std::fs::read_dir(project.join("unittextures")).unwrap() {
            let entry = entry.unwrap();
            *bytes += entry.metadata().unwrap().len();
            *sheets += usize::from(entry.file_name().to_string_lossy().contains("_mask."));
        }
        println!(
            "{path}: {count} features, {sheets} sheets, {bytes} bytes, {took:?}, unread {unread:?}"
        );
        std::fs::remove_dir_all(&project).unwrap();
    }
}

/// What TA's files say of the changes of one feature of each kind.
#[test]
#[ignore = "needs COILBOX_TA_INSTALL, a game folder"]
fn prints_what_a_real_installs_features_turn_into() {
    let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
    let install = open(&game).unwrap();
    let files = Files {
        install: &install,
        mission: None,
    };
    let defs = feature_defs(&files).unwrap();
    let used = |of: fn(&FeatureDef) -> &String| {
        let named = defs.values().filter(|def| !of(def).is_empty());
        let missing = named
            .clone()
            .filter(|def| !defs.contains_key(&of(def).to_ascii_lowercase()));
        (named.count(), missing.count())
    };
    println!("dead, and not defined: {:?}", used(|def| &def.dead));
    println!("burnt: {:?}", used(|def| &def.burnt));
    println!("reclaimed: {:?}", used(|def| &def.reclaimed));
    for name in [
        "tree2",
        "lush01",
        "marsplant01",
        "acidplant01",
        "building02",
        "armcom_dead",
    ] {
        let mut left = vec![(0, name.to_string())];
        while let Some((deep, name)) = left.pop() {
            let Some(def) = defs.get(&name) else {
                continue;
            };
            println!(
                "{:deep$}{name}: dead {:?}, burnt {:?}, reclaimed {:?}, flammable {}, damage {}",
                "", def.dead, def.burnt, def.reclaimed, def.flammable, def.damage
            );
            if deep < 6 {
                left.extend(turns_into(def).map(|next| (deep + 2, next)));
            }
        }
    }
    for one in describe(&files, &defs, ["acidplant01", "acidplant02"]) {
        println!("{}: {} ticks", one.name, one.look.ticks);
    }
}
