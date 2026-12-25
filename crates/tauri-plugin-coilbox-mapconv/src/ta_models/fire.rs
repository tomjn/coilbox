//! The pictures of Total Annihilation's trees and plants on fire (#6579). TA plays a
//! sequence in the place of a plant while it burns. The engine shows nothing, so the
//! map brings the parts of those pictures that are not the plant's own, on one sheet,
//! with a gadget that draws them over it.

use std::collections::BTreeMap;
use std::path::Path;

use coilbox_3do_convert::{pack, Tile};
use coilbox_ta::{Files, Frame, Gaf, Palette};
use image::{Rgba, RgbaImage};

use super::{put, put_texture, FIRE, FIRE_LUA};
use crate::ta_place::FeatureDef;

const CONFIG: &str = "mapconfig/coilbox_ta_fire.lua";
const SHEET: &str = "ta_fire.png";

/// For how many ticks of 1/30 of a second a plant burns that has no pictures of it. The
/// engine's own fires are as long.
const USUAL: u32 = 200;

/// How tall what stands up is for each pixel of its picture. TA's camera looks down at
/// it, and shows half.
const STANDING: u32 = 2;

/// A feature that burns, by its name in the new map. What lies `flat` keeps its own
/// picture until the fire is out, as that would stand up with the flames.
pub struct Burning<'a> {
    pub name: &'a str,
    pub def: &'a FeatureDef,
    pub flat: bool,
}

/// The part of a picture that is not the plant's.
struct Shown {
    picture: RgbaImage,
    /// Its left and top edge, from the anchor to the right and up.
    left: i32,
    top: i32,
}

struct Fire {
    ticks: u32,
    /// `None` for one with no fire in it.
    frames: Vec<Option<Shown>>,
}

/// Writes the fires of `all` and what draws them. Answers for how many ticks each
/// burns, by its name in the new map.
pub fn write(
    folder: &Path,
    files: &Files,
    palette: &Palette,
    all: &[Burning],
) -> Result<BTreeMap<String, u32>, String> {
    let mut found: BTreeMap<String, Fire> = BTreeMap::new();
    let mut burns = BTreeMap::new();
    let mut of: Vec<(&str, String)> = Vec::new();
    for one in all {
        let (def, flat) = (one.def, one.flat);
        let key = format!("{} {} {} {flat}", def.filename, def.seqname, def.burning);
        let key = key.to_ascii_lowercase();
        if !found.contains_key(&key) {
            found.extend(read(files, palette, one).map(|fire| (key.clone(), fire)));
        }
        let ticks = match found.get(&key) {
            Some(fire) => {
                of.push((one.name, key));
                fire.ticks * fire.frames.len() as u32
            }
            None => USUAL,
        };
        burns.insert(one.name.to_string(), ticks);
    }
    if of.is_empty() {
        return Ok(burns);
    }

    // Many plants have a hundred pictures each. If they do not fit, every second one
    // shows for twice as long, and so on.
    let mut every = 1;
    let sheet = loop {
        let mut tiles = Vec::new();
        for (key, fire) in &found {
            for (n, frame) in fire.frames.iter().enumerate().step_by(every) {
                tiles.extend(frame.as_ref().map(|frame| Tile {
                    name: format!("{key} {n}"),
                    image: padded(&frame.picture),
                }));
            }
        }
        match pack(&tiles) {
            Ok(sheet) => break sheet,
            Err(_) if every < 16 => every *= 2,
            Err(e) => return Err(e),
        }
    };
    put_texture(folder, SHEET, &sheet.image)?;
    let mut lua = format!(
        "-- Written by coilbox from the map project. Edits here are overwritten.\n\
         return {{\n\
         \ttexture = \"unittextures/{SHEET}\",\n\
         \tsize = {{ {}, {} }},\n\
         \tfires = {{\n",
        sheet.image.width(),
        sheet.image.height()
    );
    for (name, key) in of {
        let fire = &found[&key];
        let ticks = fire.ticks * every as u32;
        lua += &format!("\t\t{name} = {{ ticks = {ticks}, rise = {STANDING}, frames = {{\n");
        for (n, frame) in fire.frames.iter().enumerate().step_by(every) {
            let at = sheet.placements.get(&format!("{key} {n}"));
            let Some((frame, at)) = frame.as_ref().zip(at) else {
                lua += "\t\t\t{ 0, 0, 0, 0, 0, 0 },\n";
                continue;
            };
            let (width, height) = frame.picture.dimensions();
            lua += &format!(
                "\t\t\t{{ {}, {}, {width}, {height}, {}, {} }},\n",
                at.left + 1,
                at.top + 1,
                frame.left,
                frame.top
            );
        }
        lua += "\t\t} },\n";
    }
    lua += "\t},\n}\n";
    put(folder, CONFIG, lua.as_bytes())?;
    put(folder, FIRE, FIRE_LUA.as_bytes())?;
    Ok(burns)
}

/// With a clear pixel round it, so that no other picture on the sheet shows at its edge.
fn padded(picture: &RgbaImage) -> RgbaImage {
    let mut out = RgbaImage::new(picture.width() + 2, picture.height() + 2);
    image::imageops::replace(&mut out, picture, 1, 1);
    out
}

/// Nothing for one whose pictures cannot be read.
fn read(files: &Files, palette: &Palette, one: &Burning) -> Option<Fire> {
    let path = format!("anims/{}.gaf", one.def.filename.to_ascii_lowercase());
    let gaf = Gaf::read(files.read(&path).ok()??).ok()?;
    let plant = gaf.frame(gaf.sequence(&one.def.seqname)?, 0).ok()??;
    let sequence = gaf.sequence(&one.def.burning)?;
    let ticks = gaf.ticks(sequence, 0).ok()??;
    let frames = (0..sequence.frames)
        .map(|n| {
            let frame = gaf.frame(sequence, n).ok()?;
            Some(frame.and_then(|frame| fire_of(&frame, &plant, palette, one.flat)))
        })
        .collect::<Option<_>>()?;
    Some(Fire {
        ticks: u32::from(ticks).max(1),
        frames,
    })
}

/// What `frame` has that the picture of the `plant` does not.
fn fire_of(frame: &Frame, plant: &Frame, palette: &Palette, flat: bool) -> Option<Shown> {
    let own = |x: i32, y: i32| {
        let (x, y) = (x + plant.anchor.0, y + plant.anchor.1);
        let inside = (0..plant.width as i32).contains(&x) && (0..plant.height as i32).contains(&y);
        inside.then(|| plant.pixels[y as usize * plant.width + x as usize])?
    };
    let new = |x: usize, y: usize| {
        let colour = frame.pixels[y * frame.width + x]?;
        let (across, down) = (x as i32 - frame.anchor.0, y as i32 - frame.anchor.1);
        let rgb = palette.0[usize::from(colour)];
        (own(across, down) != Some(colour) && (!flat || is_flame(rgb))).then_some(rgb)
    };
    let (mut low, mut high) = ([usize::MAX; 2], [0; 2]);
    for y in 0..frame.height {
        for x in (0..frame.width).filter(|&x| new(x, y).is_some()) {
            low = [low[0].min(x), low[1].min(y)];
            high = [high[0].max(x + 1), high[1].max(y + 1)];
        }
    }
    if high == [0; 2] {
        return None;
    }
    let [width, height] = [0, 1].map(|n| (high[n] - low[n]) as u32);
    let picture = RgbaImage::from_fn(width, height, |x, y| {
        match new(low[0] + x as usize, low[1] + y as usize) {
            Some([r, g, b]) => Rgba([r, g, b, 255]),
            None => Rgba([0; 4]),
        }
    });
    Some(Shown {
        picture,
        left: low[0] as i32 - frame.anchor.0,
        top: frame.anchor.1 - low[1] as i32,
    })
}

/// Whether TA has the colour for flames: from dark red over orange to pale yellow.
fn is_flame([r, g, b]: [u8; 3]) -> bool {
    r >= 130 && r >= g && u16::from(r) >= u16::from(b) + 60
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(width: usize, anchor: (i32, i32), pixels: &[u8]) -> Frame {
        Frame {
            width,
            height: pixels.len() / width,
            anchor,
            pixels: pixels.iter().map(|&p| (p > 0).then_some(p)).collect(),
        }
    }

    #[test]
    fn a_fire_is_what_the_plant_does_not_have() {
        let mut palette = Palette([[0, 90, 0]; 256]);
        palette.0[2] = [250, 160, 20];
        palette.0[3] = [20, 20, 20];
        let plant = frame(2, (0, 1), &[1, 1, 1, 1]);
        // It is wider by a column with a flame in it, and has a charred pixel.
        let burns = frame(3, (1, 1), &[2, 1, 1, 0, 1, 3]);
        let found = fire_of(&burns, &plant, &palette, false).unwrap();
        assert_eq!((found.left, found.top), (-1, 1));
        assert_eq!(found.picture.dimensions(), (3, 2));
        assert_eq!(found.picture.get_pixel(0, 0).0, [250, 160, 20, 255]);
        assert_eq!(found.picture.get_pixel(1, 0).0[3], 0);
        assert_eq!(found.picture.get_pixel(2, 1).0, [20, 20, 20, 255]);
        // What lies flat stays as it is under the flames.
        let found = fire_of(&burns, &plant, &palette, true).unwrap();
        assert_eq!(found.picture.dimensions(), (1, 1));
        assert!(fire_of(&plant, &plant, &palette, false).is_none());
    }
}
