//! What a map with rooms says of the game's weather (issue #7541), as `custom.weather` in
//! `mapinfo.lua`. Splinter Faction reads it, and its `map_weather.lua` describes it. A game that does
//! not know it is as before.
//!
//! A map that is all rooms has no weather. One that has open land too keeps its own sun, and a mask
//! says where it rains.
//!
//! [`RECORD_FILE`] is there for as long as the map wants one of these. It says whether the one in the
//! file is coilbox's, because an author's own stays as it is.

use std::path::Path;

use image::codecs::png::PngEncoder;
use image::{ExtendedColorType, GrayImage, ImageEncoder, Luma};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::archive::{archive_root, maps_dir};
use crate::luapatch::{Key, Mode, Val};
use crate::mapinfo_settings;
use crate::mapinfo_write::{patch, Edit};
use crate::room_ground::Rooms;
use crate::{placer, project_files};

/// Beside the `.smf`.
pub(crate) const RECORD_FILE: &str = "coilbox-room-weather.json";

/// The mask, in the map's `maps/`.
const MASK_FILE: &str = "coilbox_weather.png";

/// The elmos to a pixel of the mask.
const STEP: u32 = 16;

/// What the map asks for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Wish {
    /// No weather at all.
    Off,
    /// Weather where the mask is white, and the map's own sun.
    Outside,
}

impl Wish {
    fn of(rooms: &Rooms) -> Option<Self> {
        if rooms.weather {
            None
        } else if rooms.has_land() {
            Some(Self::Outside)
        } else {
            Some(Self::Off)
        }
    }

    fn val(self) -> Val {
        let name = |name: &str| Key::Name(name.into());
        Val::Table(match self {
            Self::Off => vec![(name("enabled"), Val::Bool(false))],
            Self::Outside => vec![
                (name("sun"), Val::Bool(false)),
                (name("mask"), Val::Str(format!("maps/{MASK_FILE}"))),
            ],
        })
    }

    /// The same as the file has it once it is run.
    fn value(self) -> Value {
        match self {
            Self::Off => json!({ "enabled": false }),
            Self::Outside => json!({ "sun": false, "mask": format!("maps/{MASK_FILE}") }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
pub(crate) struct Record {
    wish: Wish,
    /// What coilbox wrote, or nothing where the author has their own.
    ours: Option<Wish>,
}

fn read(dir: &Path) -> Option<Record> {
    let bytes = std::fs::read(dir.join(RECORD_FILE)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// Keeps `record` beside the map in `dir`, or takes away the one that is there.
pub(crate) fn save(dir: &Path, record: Option<&Record>) -> Result<(), String> {
    let root = archive_root(dir);
    let path = dir.join(RECORD_FILE);
    match record {
        Some(record) => {
            let json = serde_json::to_vec(record).map_err(|e| e.to_string())?;
            project_files::write(root, &path, json)
        }
        None if path.symlink_metadata().is_ok() => project_files::remove(root, &path),
        None => Ok(()),
    }
}

/// `src` with what is wished in it, and what is coilbox's there then. `before` is what was. A file
/// that cannot be run stays as it is, because nobody knows whether it has a wish of its author's.
fn put_in(
    root: &Path,
    src: &str,
    wish: Option<Wish>,
    before: Option<Wish>,
) -> Result<(String, Option<Wish>), String> {
    let Ok(file) = mapinfo_settings::eval(root, src) else {
        return Ok((src.into(), before));
    };
    let now = file.get("custom").and_then(|custom| custom.get("weather"));
    let is_ours = before.is_some_and(|before| now == Some(&before.value()));
    if now.is_some() && !is_ours {
        return Ok((src.into(), None));
    }
    if wish == before && is_ours {
        return Ok((src.into(), before));
    }
    let path = || {
        ["custom", "weather"]
            .map(|name| Key::Name(name.into()))
            .to_vec()
    };
    let mut edits = Vec::new();
    if is_ours {
        edits.push(Edit::Remove { path: path() });
    }
    if let Some(wish) = wish {
        edits.push(Edit::Put {
            path: path(),
            val: wish.val(),
            mode: Mode::Set,
        });
    }
    Ok((patch(src, &edits)?, wish))
}

/// `src`, the next `mapinfo.lua` of the map compiled in `dir`, with what its rooms wish for, and what
/// [`save`] has to be given once it is written. Its text came from a file in `root`, which can be
/// another folder.
pub(crate) fn named(
    root: &Path,
    dir: &Path,
    src: String,
) -> Result<(String, Option<Record>), String> {
    let own = read(dir);
    let from = if root == dir { own } else { read(root) };
    if own.is_none() && from.is_none() {
        return Ok((src, None));
    }
    let wish = own.map(|own| own.wish);
    let (src, ours) = put_in(root, &src, wish, from.and_then(|from| from.ours))?;
    Ok((src, wish.map(|wish| Record { wish, ours })))
}

/// Where it rains on a map with these rooms and open land. White is weather and black is none.
///
/// A floor that is closed from above is dry, and so is all that is over space. A deck over land and
/// the drop beside it get what the land gets.
fn mask(rooms: &Rooms) -> GrayImage {
    let size = |squares: usize| squares as u32 * (crate::room_ground::SQUARE as u32 / STEP);
    GrayImage::from_fn(size(rooms.across), size(rooms.down), |x, z| {
        let middle = |at: u32| f64::from(at * STEP + STEP / 2);
        let is_wet = rooms.is_wet((middle(x), middle(z)));
        Luma([if is_wet { 255 } else { 0 }])
    })
}

/// Writes what the `rooms` of the map in `dir` wish for, in the `mapinfo.lua` that is there too.
/// Without rooms, or where the author wants the weather in them, what an earlier compile wrote goes.
///
/// # Errors
///
/// Says what cannot be written.
pub(crate) fn note(dir: &Path, rooms: Option<&Rooms>) -> Result<(), String> {
    let wish = rooms.and_then(Wish::of);
    let before = read(dir);
    if wish.is_none() && before.is_none() {
        return Ok(());
    }
    let root = archive_root(dir);
    let path = maps_dir(dir).join(MASK_FILE);
    if let Some(rooms) = rooms.filter(|_| wish == Some(Wish::Outside)) {
        let mask = mask(rooms);
        let (width, height) = mask.dimensions();
        let mut bytes = Vec::new();
        PngEncoder::new(&mut bytes)
            .write_image(mask.as_raw(), width, height, ExtendedColorType::L8)
            .map_err(|e| format!("the mask of the weather could not be drawn: {e}"))?;
        project_files::write(root, &path, &bytes)?;
    }
    let file = dir.join("mapinfo.lua");
    project_files::refuse_way_out(root, &file)?;
    let mut ours = before.and_then(|before| before.ours);
    if let Some(src) = placer::read_text(&file)? {
        let after;
        (after, ours) = put_in(dir, &src, wish, ours)?;
        if after != src {
            project_files::write(root, &file, &after)?;
        }
    }
    if wish != Some(Wish::Outside) && path.is_file() {
        project_files::remove(root, &path)?;
    }
    save(dir, wish.map(|wish| Record { wish, ours }).as_ref())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;

    /// Land, a room with walls, a deck, its drop and solid, a square each and in a row.
    fn rooms(below: &str, land: u8) -> Rooms {
        let each = |values: [u8; 5]| values.map(|value| [value; 4]).concat();
        let walls = json!({ "roofed": each([0, 1, 0, 0, 0]), "ceiling": 80, "doors": [] });
        let state = each([land, 1, 1, 3, 2]);
        serde_json::from_value(json!({
            "folder": "", "across": 5, "down": 1, "state": state, "floors": vec![0; 20],
            "height": 400, "drop": 20, "style": "military", "below": below, "walls": walls,
        }))
        .unwrap()
    }

    fn start(tag: &str, src: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        std::fs::write(dir.join("mapinfo.lua"), src).unwrap();
        dir
    }

    fn weather(dir: &Path) -> Option<Value> {
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        let file = mapinfo_settings::eval(dir, &src).unwrap();
        file.get("custom")?.get("weather").cloned()
    }

    #[test]
    fn a_map_of_rooms_alone_has_no_weather_and_one_with_land_has_it_outside() {
        let dir = start("room-weather", "return { name = 'x' }");
        let mask = dir.join("maps").join(MASK_FILE);
        note(&dir, Some(&rooms("space", 3))).unwrap();
        assert_eq!(weather(&dir), Some(json!({ "enabled": false })));
        assert!(!mask.exists());
        note(&dir, Some(&rooms("space", 0))).unwrap();
        let outside = json!({ "sun": false, "mask": "maps/coilbox_weather.png" });
        assert_eq!(weather(&dir), Some(outside.clone()));
        assert!(mask.is_file());
        // The author's own ground in a drop is open land.
        note(&dir, Some(&rooms("land", 3))).unwrap();
        assert_eq!(weather(&dir), Some(outside));

        let mut wanted = rooms("haze", 0);
        wanted.weather = true;
        note(&dir, Some(&wanted)).unwrap();
        assert_eq!(weather(&dir), None);
        assert!(!mask.exists() && !dir.join(RECORD_FILE).exists());
    }

    #[test]
    fn an_authors_own_weather_and_a_map_without_rooms_stay() {
        let own = "return { custom = { weather = { mask = 'maps/mine.png' } } }";
        let dir = start("own-weather", own);
        for rooms in [Some(rooms("space", 3)), Some(rooms("haze", 0)), None] {
            note(&dir, rooms.as_ref()).unwrap();
            let (after, record) = named(&dir, &dir, own.into()).unwrap();
            assert_eq!(after, own);
            save(&dir, record.as_ref()).unwrap();
            let now = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
            assert_eq!(now, own);
        }
        assert!(!dir.join(RECORD_FILE).exists());
        // One that the author changed after coilbox wrote it is theirs too.
        let dir = start("changed-weather", "return { name = 'x' }");
        note(&dir, Some(&rooms("space", 3))).unwrap();
        let file = dir.join("mapinfo.lua");
        let src = std::fs::read_to_string(&file).unwrap();
        let changed = src.replace("enabled = false", "enabled = false, sun = true");
        assert_ne!(src, changed);
        std::fs::write(&file, &changed).unwrap();
        note(&dir, None).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), changed);
    }

    #[test]
    fn a_file_that_is_written_after_the_compile_has_it() {
        let dir = temp_dir("weather-later");
        note(&dir, Some(&rooms("space", 3))).unwrap();
        let (after, record) = named(&dir, &dir, "return { custom = { wind = 3 } }".into()).unwrap();
        save(&dir, record.as_ref()).unwrap();
        std::fs::write(dir.join("mapinfo.lua"), &after).unwrap();
        assert_eq!(weather(&dir), Some(json!({ "enabled": false })));
        assert!(after.contains("wind = 3"));
        // Nothing changes the next time, and a map started from this one has none of it.
        assert_eq!(named(&dir, &dir, after.clone()).unwrap().0, after);
        let other = temp_dir("weather-other");
        let (next, record) = named(&dir, &other, after).unwrap();
        assert!(!next.contains("weather") && record.is_none());
    }

    #[test]
    fn the_mask_fits_the_squares_and_their_diagonals() {
        let row = |below: &str| {
            let made = mask(&rooms(below, 0));
            assert_eq!(made.dimensions(), (20, 4));
            [2, 6, 10, 14, 18].map(|x| made.get_pixel(x, 1)[0] == 255)
        };
        // A deck over haze stands on land, and one over space does not.
        assert_eq!(row("haze"), [true, false, true, true, false]);
        assert_eq!(row("space"), [true, false, false, false, false]);
        // The north quarter of a square alone is a room.
        let mut one = rooms("haze", 0);
        one.state[4..8].copy_from_slice(&[1, 0, 0, 0]);
        let made = mask(&one);
        let dry = |x: u32, z: u32| made.get_pixel(4 + x, z)[0] == 0;
        assert!(dry(1, 0) && dry(2, 0));
        assert!(!dry(0, 1) && !dry(3, 1) && !dry(1, 2) && !dry(2, 3) && !dry(0, 3));
    }
}
