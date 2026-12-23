//! The pictures Total Annihilation draws on the ground at a map's metal
//! deposits and vents (#6497), and TA: Kingdoms at its sacred stones (#6511),
//! read from the player's own copy of the game. They are features there and no
//! part of the ground art, so an imported map keeps each as a mark that follows
//! its metal spot or vent.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use coilbox_ta::{Feature, Files, Frame, Gaf, Map, Palette};
use serde::{Deserialize, Serialize};

use crate::project::write_png;
use crate::ta_blend::Blend;
use crate::ta_catalogue::colours;
use crate::ta_place::FeatureDef;

/// The folder of the project that holds the pictures. Compile stamps them on the
/// texture and the game never reads them, so its name starts with a dot, which
/// keeps it out of the map's package.
pub const FOLDER: &str = ".marks";

/// The file in [`FOLDER`] that says how half see-through pictures mix with the
/// ground. A picture's name has no dot in it, so none is called this.
pub const BLEND_FILE: &str = "half.mix.png";

/// What follows a picture's name in the file of its [`Glow`]'s frames, one under
/// the other, and in the file of their [`GlowTimes`].
pub const GLOW_FRAMES: &str = ".glow.png";
pub const GLOW_TIMES: &str = ".glow.json";

/// The most pixels all of a map's pictures hold together. The most any map of a
/// full install uses is 15 deposit pictures and 10 vent pictures, each under
/// 200 a side.
const MAX_PIXELS: usize = 64 * 1024 * 1024;

/// How solid a picture is that TA draws through its `palette.alp` (see
/// [`Blend`]).
pub const HALF: u8 = 128;

/// A picture of a deposit, a sacred stone or a vent.
#[derive(Debug, Clone, PartialEq)]
pub struct Art {
    /// Its name in the project, which is safe in a path.
    pub name: String,
    pub width: usize,
    pub height: usize,
    /// From the middle of the feature's footprint, where TA puts the picture's
    /// anchor, to the middle of the picture.
    pub middle: (f64, f64),
    /// Red, green, blue and alpha for each pixel, the top row first.
    pub pixels: Vec<u8>,
}

/// The pictures the game plays at a sacred stone, the first shown first. The map
/// plays them over the stamped one (see [`ta_glow`](crate::ta_glow)).
#[derive(Debug, Clone, PartialEq)]
struct Glow {
    /// The number in [`Arts::list`] of the picture that is stamped, which is one
    /// of these and the size of them all.
    of: usize,
    /// The pixels of each, as in [`Art`].
    frames: Vec<Vec<u8>>,
    /// How many of the game's ticks each shows for.
    ticks: Vec<u32>,
}

/// How many of the game's ticks each picture of a stone's glow shows for.
#[derive(Debug, Serialize, Deserialize)]
pub struct GlowTimes {
    pub ticks: Vec<u32>,
}

/// The pictures of a map's deposits, sacred stones and vents.
#[derive(Debug, Default)]
pub struct Arts {
    list: Vec<Art>,
    /// The number in `list` of each feature's picture, by its name in lower
    /// case.
    of: HashMap<String, usize>,
    glows: Vec<Glow>,
    /// Kinds of deposit, stone and vent whose picture could not be read.
    pub unread: usize,
    /// How the half see-through ones mix with the ground, where there are any.
    blend: Option<Blend>,
}

/// A picture on the ground.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Mark {
    /// The picture's name.
    pub picture: String,
    /// The picture's middle, from the place of what the mark is on, or from the
    /// map's corner where it is on nothing.
    pub x: f64,
    pub z: f64,
}

impl Arts {
    /// The picture of the feature called `name`.
    pub fn get(&self, name: &str) -> Option<&Art> {
        let at = *self.of.get(&name.to_ascii_lowercase())?;
        self.list.get(at)
    }

    /// How the half see-through pictures mix with the ground.
    #[cfg(test)]
    pub fn blend(&self) -> Option<&Blend> {
        self.blend.as_ref()
    }

    /// Writes the pictures into the project `folder`, and answers each one's
    /// path in it by its name.
    pub fn write(&self, folder: &Path) -> Result<BTreeMap<String, String>, String> {
        if !self.list.is_empty() {
            let marks = folder.join(FOLDER);
            std::fs::create_dir_all(&marks)
                .map_err(|e| format!("could not make {}: {e}", marks.display()))?;
            if let Some(blend) = &self.blend {
                blend.write(&marks.join(BLEND_FILE))?;
            }
        }
        for glow in &self.glows {
            let art = &self.list[glow.of];
            let path = |end| folder.join(FOLDER).join(format!("{}{end}", art.name));
            let size = (art.width, art.height * glow.frames.len());
            write_picture(&path(GLOW_FRAMES), size, &glow.frames.concat())?;
            let times = GlowTimes {
                ticks: glow.ticks.clone(),
            };
            let (path, times) = (path(GLOW_TIMES), serde_json::json!(times));
            std::fs::write(&path, times.to_string())
                .map_err(|e| format!("could not write {}: {e}", path.display()))?;
        }
        self.list
            .iter()
            .map(|art| {
                let path = format!("{FOLDER}/{}.png", art.name);
                let size = (art.width, art.height);
                write_picture(&folder.join(&path), size, &art.pixels)?;
                Ok((art.name.clone(), path))
            })
            .collect()
    }
}

fn write_picture(path: &Path, size: (usize, usize), pixels: &[u8]) -> Result<(), String> {
    let stride = size.0 * 4;
    write_png(
        path,
        (size.0 as u32, size.1 as u32),
        png::ColorType::Rgba,
        png::BitDepth::Eight,
        |y, row| {
            row.copy_from_slice(&pixels[y as usize * stride..][..stride]);
            Ok(())
        },
    )
}

/// A feature's name as part of a path, not yet in `taken`. It comes from a map.
pub(crate) fn file_name(name: &str, taken: &HashSet<String>) -> String {
    let clean: String = name
        .to_ascii_lowercase()
        .chars()
        .take(64)
        .map(|c| match c {
            'a'..='z' | '0'..='9' | '-' | '_' => c,
            _ => '_',
        })
        .collect();
    let clean = if clean.is_empty() {
        "mark".to_string()
    } else {
        clean
    };
    if !taken.contains(&clean) {
        return clean;
    }
    (2..)
        .map(|n| format!("{clean}-{n}"))
        .find(|name| !taken.contains(name))
        .expect("there are more numbers than pictures")
}

/// Draws `over` on `under` in the palette's colours, `alpha` solid. Where both
/// are half see-through the colours are averaged, because what TA shows there
/// depends on the ground. No feature of TA's own is.
fn draw(
    under: &mut Art,
    over: &Frame,
    alpha: u8,
    (palette, blend): (&Palette, &Blend),
    anchor: (i32, i32),
) {
    // `join` made room for every frame, so neither is below 0.
    let left = (anchor.0 - over.anchor.0) as usize;
    let top = (anchor.1 - over.anchor.1) as usize;
    for (at, colour) in over.pixels.iter().enumerate() {
        let Some(colour) = *colour else {
            continue;
        };
        let (x, y) = (left + at % over.width, top + at / over.width);
        let at = (y * under.width + x) * 4;
        let pixel = &mut under.pixels[at..at + 4];
        let new = palette.0[usize::from(colour)];
        if alpha == HALF && pixel[3] == 255 {
            if let Some(mixed) = blend.mix(new, [pixel[0], pixel[1], pixel[2]]) {
                pixel[..3].copy_from_slice(&mixed);
                continue;
            }
        }
        let (over, behind) = (u32::from(alpha), u32::from(pixel[3]));
        let shown = behind * (255 - over) / 255;
        let solid = over + shown;
        for (out, new) in pixel.iter_mut().zip(new) {
            *out = ((u32::from(new) * over + u32::from(*out) * shown) / solid) as u8;
        }
        pixel[3] = solid as u8;
    }
}

/// One picture of `layers`, the lowest first, each with how solid it is. TA
/// puts all their anchors on the same place.
pub(crate) fn join(
    name: String,
    layers: &[(Frame, u8)],
    colours: (&Palette, &Blend),
) -> Option<Art> {
    let most = |side: fn(&Frame) -> i32| layers.iter().map(|(frame, _)| side(frame)).max();
    let anchor = (most(|frame| frame.anchor.0)?, most(|frame| frame.anchor.1)?);
    let right = most(|frame| frame.width as i32 - frame.anchor.0)?;
    let down = most(|frame| frame.height as i32 - frame.anchor.1)?;
    let width = usize::try_from(anchor.0 + right).ok()?;
    let height = usize::try_from(anchor.1 + down).ok()?;
    if width.checked_mul(height)? > MAX_PIXELS {
        return None;
    }
    let mut art = Art {
        name,
        width,
        height,
        middle: (
            width as f64 / 2.0 - f64::from(anchor.0),
            height as f64 / 2.0 - f64::from(anchor.1),
        ),
        pixels: vec![0; width * height * 4],
    };
    for (frame, alpha) in layers {
        draw(&mut art, frame, *alpha, colours, anchor);
    }
    Some(art)
}

/// The first frame of `sequence`, or nothing where the feature has none. A
/// sequence the file does not have is an error, and one with no frames is not.
fn frame(gaf: &Gaf, sequence: &str) -> Result<Option<Frame>, ()> {
    if sequence.is_empty() {
        return Ok(None);
    }
    let sequence = gaf.sequence(sequence).ok_or(())?;
    gaf.frame(sequence, 0).map_err(|_| ())
}

/// The number of the frame that gives the most light, the first of any that give
/// the same. The frames of a stone's disc have one outline, so this is the one
/// whose glow is brightest.
fn brightest(frames: &[Frame], palette: &Palette) -> Option<usize> {
    let light = |frame: &Frame| -> u64 {
        let colours = frame.pixels.iter().flatten();
        colours
            .map(|&colour| {
                let [red, green, blue] = palette.0[usize::from(colour)].map(u64::from);
                299 * red + 587 * green + 114 * blue
            })
            .sum()
    };
    // `min_by_key` answers the first of equals, and `max_by_key` the last.
    (0..frames.len()).min_by_key(|&at| std::cmp::Reverse(light(&frames[at])))
}

/// The frames of `sequence` and how many ticks each shows for. One that will not
/// read is passed over.
fn played(gaf: &Gaf, sequence: &str) -> Result<(Vec<Frame>, Vec<u32>), ()> {
    let sequence = gaf.sequence(sequence).ok_or(())?;
    Ok((0..sequence.frames)
        .filter_map(|number| {
            let frame = gaf.frame(sequence, number).ok()??;
            let ticks = gaf.ticks(sequence, number).ok()??;
            Some((frame, ticks.max(1)))
        })
        .unzip())
}

/// The glow of the stone whose picture is `art`, number `of` in the list, where
/// `frames` are what the game plays. None where they are all one picture or where
/// one is not the size of `art`, as nothing could be shown over the stamp then.
fn glow(art: &Art, of: usize, frames: Vec<Option<Art>>, ticks: Vec<u32>) -> Option<Glow> {
    let shape = |art: &Art| (art.width, art.height, art.middle);
    let frames: Vec<Vec<u8>> = frames
        .into_iter()
        .map(|frame| frame.filter(|frame| shape(frame) == shape(art)))
        .map(|frame| Some(frame?.pixels))
        .collect::<Option<_>>()?;
    let moves = frames.iter().any(|frame| *frame != art.pixels);
    moves.then_some(Glow { of, frames, ticks })
}

/// Reads the picture of each deposit, sacred stone and vent on `map`, in the
/// colours of `world`, as [`colours`] has it. One that cannot be read is counted,
/// and the others are still read. A stone glows because the game plays its
/// pictures. The ground can't, so it shows the [`brightest`], and the pictures are
/// kept too for the map to play over it.
pub fn read(files: &Files, map: &Map, world: &str, defs: &HashMap<String, FeatureDef>) -> Arts {
    let mut arts = Arts::default();
    let used: HashSet<u16> = map
        .features
        .iter()
        .filter_map(|feature| match feature {
            Feature::Named(number) => Some(*number),
            _ => None,
        })
        .collect();
    // By file, so that each is opened once and one is held at a time.
    let mut wanted: Vec<(String, String, &FeatureDef)> = used
        .into_iter()
        .filter_map(|number| map.feature_names.get(usize::from(number)))
        .map(|name| name.to_ascii_lowercase())
        .filter_map(|name| Some((defs.get(&name)?, name)))
        .filter(|(def, _)| def.is_resource())
        .map(|(def, name)| (def.filename.to_ascii_lowercase(), name, def))
        .collect();
    wanted.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    wanted.dedup_by(|a, b| a.1 == b.1);

    let colours = colours(files, world);
    let mut open: Option<(String, Option<Gaf>)> = None;
    // Features that show the same picture share it.
    let mut same: HashMap<(String, [String; 2], [bool; 3]), usize> = HashMap::new();
    let mut taken = HashSet::new();
    let mut held = 0;
    for (file, name, def) in wanted {
        let glows = def.sacred.is_some() && def.animating;
        let look = (
            file.clone(),
            [&def.seqname, &def.seqnameshad].map(|name| name.to_ascii_lowercase()),
            [def.animtrans, def.shadtrans, glows],
        );
        if let Some(&at) = same.get(&look) {
            arts.of.insert(name, at);
            continue;
        }
        if open.as_ref().is_none_or(|(held, _)| *held != file) {
            let gaf = files
                .read(&format!("anims/{file}.gaf"))
                .ok()
                .flatten()
                .and_then(|bytes| Gaf::read(bytes).ok());
            open = Some((file, gaf));
        }
        let gaf = open.as_ref().and_then(|(_, gaf)| gaf.as_ref());
        let (Some(gaf), Some((palette, blend))) = (gaf, &colours) else {
            arts.unread += 1;
            continue;
        };
        let (frames, ticks) = if glows {
            played(gaf, &def.seqname).unwrap_or_default()
        } else {
            Default::default()
        };
        let picture = match brightest(&frames, palette) {
            Some(at) => Ok(Some(frames[at].clone())),
            None => frame(gaf, &def.seqname),
        };
        let Ok(picture) = picture else {
            arts.unread += 1;
            continue;
        };
        let solid = |half: bool| if half { HALF } else { 255 };
        // A shadow that will not read is not worth losing the picture for.
        let shadow = frame(gaf, &def.seqnameshad).ok().flatten();
        let own = file_name(&name, &taken);
        let drawn = |picture: Option<Frame>| {
            let layers: Vec<(Frame, u8)> = shadow
                .clone()
                .map(|frame| (frame, solid(def.shadtrans)))
                .into_iter()
                .chain(picture.map(|frame| (frame, solid(def.animtrans))))
                .collect();
            join(own.clone(), &layers, (palette, blend))
        };
        if shadow.is_none() && picture.is_none() {
            continue;
        }
        let art = drawn(picture).filter(|art| held + art.width * art.height <= MAX_PIXELS);
        let Some(art) = art else {
            arts.unread += 1;
            continue;
        };
        held += art.width * art.height;
        // Without room for them the disc is still there, and does not glow.
        let all = art.width * art.height * frames.len();
        if held + all <= MAX_PIXELS {
            let frames = frames.into_iter().map(|frame| drawn(Some(frame))).collect();
            if let Some(glow) = glow(&art, arts.list.len(), frames, ticks) {
                held += all;
                arts.glows.push(glow);
            }
        }
        taken.insert(art.name.clone());
        same.insert(look, arts.list.len());
        arts.of.insert(name, arts.list.len());
        arts.list.push(art);
    }
    let see_through = |art: &Art| art.pixels.as_chunks::<4>().0.iter().any(|p| p[3] == HALF);
    if arts.list.iter().any(see_through) {
        arts.blend = colours.map(|(_, blend)| blend);
    }
    arts
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Pictures for the features named, all of `width` by `height` and with
    /// their anchor at `anchor`.
    pub(crate) fn arts(names: &[&str], size: (usize, usize), anchor: (i32, i32)) -> Arts {
        let frame = Frame {
            width: size.0,
            height: size.1,
            anchor,
            pixels: vec![Some(1); size.0 * size.1],
        };
        let palette = Palette([[7; 3]; 256]);
        let blend = Blend::from_game(&palette, Some(&[0; 256 * 256]));
        let colours = (&palette, &blend);
        Arts {
            list: names
                .iter()
                .map(|name| join(name.to_string(), &[(frame.clone(), 255)], colours).unwrap())
                .collect(),
            of: names
                .iter()
                .enumerate()
                .map(|(at, name)| (name.to_string(), at))
                .collect(),
            glows: Vec::new(),
            unread: 0,
            blend: None,
        }
    }

    fn dot(anchor: (i32, i32), colour: u8) -> Frame {
        Frame {
            width: 1,
            height: 1,
            anchor,
            pixels: vec![Some(colour)],
        }
    }

    fn grey() -> Palette {
        Palette(std::array::from_fn(|n| [n as u8; 3]))
    }

    /// Every mix of the greys is 33.
    fn table() -> Blend {
        Blend::from_game(&grey(), Some(&[33; 256 * 256]))
    }

    #[test]
    fn layers_share_an_anchor_and_a_shadow_is_half_solid() {
        // The shadow's pixel is two left of the anchor, and the picture's on it.
        let art = join(
            "a".to_string(),
            &[(dot((2, 0), 0), HALF), (dot((0, 0), 200), 255)],
            (&grey(), &table()),
        )
        .unwrap();
        assert_eq!((art.width, art.height), (3, 1));
        assert_eq!(art.middle, (-0.5, 0.5));
        assert_eq!(art.pixels, [0, 0, 0, 128, 0, 0, 0, 0, 200, 200, 200, 255]);
    }

    #[test]
    fn a_half_solid_picture_shows_its_solid_shadow_by_the_table() {
        let layers = [(dot((0, 0), 0), 255), (dot((0, 0), 200), HALF)];
        let art = join("a".to_string(), &layers, (&grey(), &table())).unwrap();
        assert_eq!(art.pixels, [33, 33, 33, 255]);
    }

    #[test]
    fn the_brightest_frame_is_the_first_with_the_most_light() {
        let frames = [10, 30, 30, 20].map(|grey| dot((0, 0), grey));
        assert_eq!(brightest(&frames, &grey()), Some(1));
        assert_eq!(brightest(&[], &grey()), None);

        // Green looks brighter than blue, whatever their numbers.
        let mut palette = grey();
        palette.0[1] = [0, 0, 255];
        palette.0[2] = [0, 200, 0];
        let frames = [dot((0, 0), 1), dot((0, 0), 2)];
        assert_eq!(brightest(&frames, &palette), Some(1));
    }

    #[test]
    fn a_glow_is_kept_only_where_it_can_be_shown_over_the_stamp() {
        let art = |anchor, shade| {
            let layers = [(dot(anchor, shade), 255)];
            join("a".to_string(), &layers, (&grey(), &table())).unwrap()
        };
        let stamp = art((0, 0), 9);
        let made = |frames: Vec<Art>| {
            let ticks = vec![2; frames.len()];
            glow(&stamp, 0, frames.into_iter().map(Some).collect(), ticks)
        };
        let kept = made(vec![art((0, 0), 5), stamp.clone()]).unwrap();
        assert_eq!(kept.frames, [[5, 5, 5, 255], [9, 9, 9, 255]]);
        assert_eq!(made(vec![stamp.clone(), stamp.clone()]), None);
        assert_eq!(made(vec![art((1, 0), 5), stamp.clone()]), None);
        assert_eq!(glow(&stamp, 0, vec![None], vec![2]), None);
    }

    #[test]
    fn a_name_is_made_safe_and_kept_apart() {
        let mut taken = HashSet::new();
        for (name, file) in [
            ("Ore1", "ore1"),
            ("../ore1", "___ore1"),
            ("ORE1", "ore1-2"),
            ("a:b\\c", "a_b_c"),
            ("", "mark"),
        ] {
            let made = file_name(name, &taken);
            assert_eq!(made, file);
            taken.insert(made);
        }
    }
}
