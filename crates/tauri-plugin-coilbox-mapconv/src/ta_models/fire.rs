//! The pictures of Total Annihilation's trees and plants on fire (#6579). TA plays a
//! sequence in the place of a plant while it burns. The engine shows nothing, so the
//! map brings the parts of those pictures that are not the plant's own, on one sheet,
//! with a gadget that draws them over it. TA's puffs of smoke are on it too.

use std::collections::BTreeMap;
use std::path::Path;

use coilbox_3do_convert::{pack, Packed, Tile};
use coilbox_ta::{Files, Frame, Gaf, Palette};
use image::{Rgba, RgbaImage};

use super::{put, put_texture, FIRE, FIRE_LUA};
use crate::ta_place::FeatureDef;

const CONFIG: &str = "mapconfig/coilbox_ta_fire.lua";
const SHEET: &str = "ta_fire.png";

/// For how many ticks of 1/30 of a second a plant burns that has no pictures of it. The
/// engine's own fires are as long.
const USUAL: u32 = 200;

/// Where TA has the smoke of all that burns.
const SMOKE: (&str, &str) = ("anims/fx.gaf", "smoke 1");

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
    /// All of each picture, with the plant: its left and top edge as in [`Shown`], its
    /// width and its height. The smoke comes from the middle half of it.
    whole: Vec<[i32; 4]>,
}

/// What [`write`] did.
#[derive(Default)]
pub struct Written {
    /// For how many ticks each burns, by its name in the new map.
    pub ticks: BTreeMap<String, u32>,
    /// Whether there are flames that no sheet has room for, so that none show.
    pub too_large: bool,
}

/// Writes the fires of `all` and what draws them.
pub fn write(
    folder: &Path,
    files: &Files,
    palette: &Palette,
    all: &[Burning],
) -> Result<Written, String> {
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
    let done = |ticks, too_large| Ok(Written { ticks, too_large });
    // Without a flame in any picture there is nothing to miss.
    let flames = |fire: &Fire| fire.frames.iter().any(Option::is_some);
    if !found.values().any(flames) {
        return done(burns, false);
    }

    let smoke = puffs(files, palette).unwrap_or_default();
    let Some((sheet, every)) = on_sheet(&found, &smoke) else {
        // A map without flames is better than none.
        return done(burns, true);
    };
    put_texture(folder, SHEET, &sheet.image)?;
    let mut lua = format!(
        "-- Written by coilbox from the map project. Edits here are overwritten.\n\
         return {{\n\
         \ttexture = \"unittextures/{SHEET}\",\n\
         \tsize = {{ {}, {} }},\n\
         \tsmoke = {{\n",
        sheet.image.width(),
        sheet.image.height()
    );
    for (n, puff) in smoke.iter().enumerate() {
        lua += &format!("\t\t{{ {} }},\n", placed(&sheet, &smoke_tile(n), puff));
    }
    lua += "\t},\n\tfires = {\n";
    for (name, key) in of {
        let fire = &found[&key];
        let ticks = fire.ticks * every as u32;
        lua += &format!("\t\t{name} = {{ ticks = {ticks}, rise = {STANDING}, frames = {{\n");
        for (n, frame) in fire.frames.iter().enumerate().step_by(every) {
            let shown = match frame {
                Some(frame) => placed(&sheet, &format!("{key} {n}"), frame),
                None => "0, 0, 0, 0, 0, 0".to_string(),
            };
            let [left, top, width, height] = fire.whole[n];
            lua += &format!("\t\t\t{{ {shown}, {left}, {top}, {width}, {height} }},\n");
        }
        lua += "\t\t} },\n";
    }
    lua += "\t},\n}\n";
    put(folder, CONFIG, lua.as_bytes())?;
    put(folder, FIRE, FIRE_LUA.as_bytes())?;
    done(burns, false)
}

/// All pictures on one sheet, and which of each fire's are on it. Many plants have a
/// hundred each. If they do not fit, it is every second one, and so on. Nothing if even
/// few of them do not.
fn on_sheet(found: &BTreeMap<String, Fire>, smoke: &[Shown]) -> Option<(Packed, usize)> {
    [1, 2, 4, 8, 16].into_iter().find_map(|every| {
        let mut tiles = Vec::new();
        for (n, puff) in smoke.iter().enumerate() {
            tiles.push(Tile {
                name: smoke_tile(n),
                image: padded(&puff.picture),
            });
        }
        for (key, fire) in found {
            for (n, frame) in fire.frames.iter().enumerate().step_by(every) {
                tiles.extend(frame.as_ref().map(|frame| Tile {
                    name: format!("{key} {n}"),
                    image: padded(&frame.picture),
                }));
            }
        }
        Some((pack(&tiles).ok()?, every))
    })
}

fn smoke_tile(n: usize) -> String {
    format!("smoke {n}")
}

/// Where a picture is on the sheet, and where its edges are from the anchor.
fn placed(sheet: &Packed, tile: &str, shown: &Shown) -> String {
    let at = &sheet.placements[tile];
    let (width, height) = shown.picture.dimensions();
    let (left, top) = (shown.left, shown.top);
    let (x, y) = (at.left + 1, at.top + 1);
    format!("{x}, {y}, {width}, {height}, {left}, {top}")
}

/// The pictures of a puff of smoke. Nothing if the game has none.
fn puffs(files: &Files, palette: &Palette) -> Option<Vec<Shown>> {
    let gaf = Gaf::read(files.read(SMOKE.0).ok()??).ok()?;
    let sequence = gaf.sequence(SMOKE.1)?;
    (0..sequence.frames)
        .map(|n| cut_out(&gaf.frame(sequence, n).ok()??, palette, |_, _, _| true))
        .collect()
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
    let mut fire = Fire {
        ticks: u32::from(ticks).max(1),
        frames: Vec::new(),
        whole: Vec::new(),
    };
    for n in 0..sequence.frames {
        let frame = gaf.frame(sequence, n).ok()?;
        fire.whole.push(frame.as_ref().map_or([0; 4], |frame| {
            let (x, y) = frame.anchor;
            [-x, y, frame.width as i32, frame.height as i32]
        }));
        fire.frames
            .push(frame.and_then(|frame| fire_of(&frame, &plant, palette, one.flat)));
    }
    Some(fire)
}

/// What `frame` has that the picture of the `plant` does not.
fn fire_of(frame: &Frame, plant: &Frame, palette: &Palette, flat: bool) -> Option<Shown> {
    let own = |x: i32, y: i32| {
        let (x, y) = (x + plant.anchor.0, y + plant.anchor.1);
        let inside = (0..plant.width as i32).contains(&x) && (0..plant.height as i32).contains(&y);
        inside.then(|| plant.pixels[y as usize * plant.width + x as usize])?
    };
    cut_out(frame, palette, |x, y, colour| {
        own(x, y) != Some(colour) && (!flat || is_flame(palette.0[usize::from(colour)]))
    })
}

/// The part of `frame` that is `wanted`, by the place from the anchor and the colour.
fn cut_out(
    frame: &Frame,
    palette: &Palette,
    wanted: impl Fn(i32, i32, u8) -> bool,
) -> Option<Shown> {
    let new = |x: usize, y: usize| {
        let colour = frame.pixels[y * frame.width + x]?;
        let (across, down) = (x as i32 - frame.anchor.0, y as i32 - frame.anchor.1);
        wanted(across, down, colour).then(|| palette.0[usize::from(colour)])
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

    /// A fire of `count` pictures of `size`.
    fn fire(count: usize, size: (u32, u32)) -> Fire {
        let shown = || Shown {
            picture: RgbaImage::from_pixel(size.0, size.1, Rgba([255; 4])),
            left: 0,
            top: 0,
        };
        Fire {
            ticks: 1,
            frames: (0..count).map(|_| Some(shown())).collect(),
            whole: vec![[0; 4]; count],
        }
    }

    #[test]
    fn pictures_that_do_not_all_fit_are_left_out() {
        let on = |fire| on_sheet(&BTreeMap::from([("oak".to_string(), fire)]), &[]);
        let (sheet, every) = on(fire(3, (9, 9))).unwrap();
        assert_eq!((sheet.placements.len(), every), (3, 1));
        // Four of these fill the largest sheet.
        let (sheet, every) = on(fire(8, (1000, 1000))).unwrap();
        assert_eq!((sheet.placements.len(), every), (4, 2));
        // The import goes on without flames for one that is too large for any sheet.
        assert!(on(fire(1, (3000, 9))).is_none());
        assert!(on(fire(0, (9, 9))).is_none());
    }
}
