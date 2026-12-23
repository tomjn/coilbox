//! The pictures Total Annihilation draws on the ground at a map's metal
//! deposits and vents (#6497), read from the player's own copy of the game.
//! They are features in TA and no part of the ground art, so an imported map
//! keeps each as a mark that follows its metal spot or vent.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::Path;

use coilbox_ta::{Feature, Files, Frame, Gaf, Game, Map, Palette};
use serde::Serialize;

use crate::project::write_png;
use crate::ta_blend::Blend;
use crate::ta_place::FeatureDef;

/// The folder of the project that holds the pictures. Compile stamps them on the
/// texture and the game never reads them, so its name starts with a dot, which
/// keeps it out of the map's package.
pub const FOLDER: &str = ".marks";

/// The file in [`FOLDER`] that says how half see-through pictures mix with the
/// ground. A picture's name has no dot in it, so none is called this.
pub const BLEND_FILE: &str = "half.mix.png";

/// The most pixels all of a map's pictures hold together. The most any map of a
/// full install uses is 15 deposit pictures and 10 vent pictures, each under
/// 200 a side.
const MAX_PIXELS: usize = 64 * 1024 * 1024;

/// How solid a picture is that TA draws through its `palette.alp` (see
/// [`Blend`]).
pub const HALF: u8 = 128;

/// A picture of a deposit or a vent.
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

/// The pictures of a map's deposits and vents.
#[derive(Debug, Default)]
pub struct Arts {
    list: Vec<Art>,
    /// The number in `list` of each feature's picture, by its name in lower
    /// case.
    of: HashMap<String, usize>,
    /// Kinds of deposit and vent whose picture could not be read.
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

    /// Adds the picture of the feature called `name`, with `blend` if it is half
    /// see-through. Answers the mark it leaves at a place.
    pub fn add(
        &mut self,
        name: &str,
        frame: &Frame,
        half: bool,
        palette: &Palette,
        blend: &Blend,
    ) -> Option<Mark> {
        let taken = self.list.iter().map(|art| art.name.clone()).collect();
        let solid = if half { HALF } else { 255 };
        let layers = [(frame.clone(), solid)];
        let art = join(file_name(name, &taken), &layers, (palette, blend))?;
        if half && self.blend.is_none() {
            self.blend = Some(blend.clone());
        }
        let mark = Mark {
            picture: art.name.clone(),
            x: art.middle.0,
            z: art.middle.1,
        };
        self.list.push(art);
        Some(mark)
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
        self.list
            .iter()
            .map(|art| {
                let path = format!("{FOLDER}/{}.png", art.name);
                let stride = art.width * 4;
                write_png(
                    &folder.join(&path),
                    (art.width as u32, art.height as u32),
                    png::ColorType::Rgba,
                    png::BitDepth::Eight,
                    |y, row| {
                        row.copy_from_slice(&art.pixels[y as usize * stride..][..stride]);
                        Ok(())
                    },
                )?;
                Ok((art.name.clone(), path))
            })
            .collect()
    }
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

/// Reads the picture of each deposit and vent on `map`. One that cannot be read
/// is counted, and the others are still read. TA: Kingdoms has neither.
pub fn read(files: &Files, map: &Map, defs: &HashMap<String, FeatureDef>) -> Arts {
    let mut arts = Arts::default();
    if files.install.game() == Game::Kingdoms {
        return arts;
    }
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
        .filter(|(def, _)| def.geothermal || def.deposit().is_some())
        .map(|(def, name)| (def.filename.to_ascii_lowercase(), name, def))
        .collect();
    wanted.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
    wanted.dedup_by(|a, b| a.1 == b.1);

    let palette = files
        .read("palettes/palette.pal")
        .ok()
        .flatten()
        .and_then(|bytes| Palette::read(&bytes).ok());
    let colours = palette.map(|palette| {
        let table = files.read("palettes/palette.alp").ok().flatten();
        let blend = Blend::from_game(&palette, table.as_deref());
        (palette, blend)
    });
    let mut open: Option<(String, Option<Gaf>)> = None;
    // Features that show the same picture share it.
    let mut same: HashMap<(String, [String; 2], [bool; 2]), usize> = HashMap::new();
    let mut taken = HashSet::new();
    let mut held = 0;
    for (file, name, def) in wanted {
        let look = (
            file.clone(),
            [&def.seqname, &def.seqnameshad].map(|name| name.to_ascii_lowercase()),
            [def.animtrans, def.shadtrans],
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
        let Ok(picture) = frame(gaf, &def.seqname) else {
            arts.unread += 1;
            continue;
        };
        let solid = |half: bool| if half { HALF } else { 255 };
        // A shadow that will not read is not worth losing the picture for.
        let shadow = frame(gaf, &def.seqnameshad).ok().flatten();
        let layers: Vec<(Frame, u8)> = shadow
            .map(|frame| (frame, solid(def.shadtrans)))
            .into_iter()
            .chain(picture.map(|frame| (frame, solid(def.animtrans))))
            .collect();
        if layers.is_empty() {
            continue;
        }
        let art = join(file_name(&name, &taken), &layers, (palette, blend))
            .filter(|art| held + art.width * art.height <= MAX_PIXELS);
        let Some(art) = art else {
            arts.unread += 1;
            continue;
        };
        held += art.width * art.height;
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
