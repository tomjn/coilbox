//! The glow of TA: Kingdoms' sacred stones (#6517). Compile stamps each stone's
//! disc on the ground at its brightest, and a gadget plays the game's own
//! pictures over it. Compile writes what the gadget reads from the same marks it
//! stamps, so the glow is where the disc is.

use std::collections::BTreeMap;
use std::path::Path;

use image::{Rgb, RgbImage, RgbaImage};

use crate::placer::{self, Placement, MARKER};
use crate::project_files;
use crate::ta_marks::{GlowTimes, GLOW_FRAMES, GLOW_TIMES};
use crate::vent_mark::{corner, inside, read, Stamp};

const GADGET: &str = "LuaGaia/Gadgets/coilbox_ta_glow.lua";
const GADGET_LUA: &str = include_str!("../../../lua/ta-glow/luagaia/gadgets/coilbox_ta_glow.lua");
const CONFIG: &str = "mapconfig/coilbox_ta_glow.lua";
/// All the pictures in one, each in a cell of the same size.
const TEXTURE: &str = "bitmaps/coilbox_ta_glow.png";

/// The smallest copy of the texture that the gadget draws from, each being half
/// the size of the one before. The largest disc, 44 pixels, is under 6 across on
/// this one.
const LOD: u32 = 3;
/// The space around each picture, and what the sides of a cell are a multiple
/// of. One pixel of the smallest copy is this wide, so none mixes two pictures.
const PAD: u32 = 1 << LOD;

/// The pictures of one kind of stone, and where it is on the map.
struct Glow {
    frames: Vec<RgbaImage>,
    ticks: Vec<u32>,
    /// Which of `frames` is stamped on the ground.
    stamped: usize,
    /// The corner of each disc, in elmos.
    at: Vec<(i64, i64)>,
}

/// Reads the glow kept beside the mark's `picture` in the project's `folder`.
/// None where it has none or its files are damaged, or where the author has
/// changed the picture, as the glow is only right over the one it was made with.
fn load(folder: &Path, picture: &str) -> Result<Option<Glow>, String> {
    let Some(stem) = picture.strip_suffix(".png") else {
        return Ok(None);
    };
    let [frames, times] = [GLOW_FRAMES, GLOW_TIMES].map(|end| format!("{stem}{end}"));
    if !folder.join(&frames).is_file() || !folder.join(&times).is_file() {
        return Ok(None);
    }
    let times = std::fs::read(inside(folder, &times)?).unwrap_or_default();
    let sheet = read(&inside(folder, &frames)?);
    let (Ok(GlowTimes { ticks }), Ok(sheet)) = (serde_json::from_slice(&times), sheet) else {
        return Ok(None);
    };
    let sheet = sheet.into_rgba8();
    let stamp = read(&inside(folder, picture)?)?.into_rgba8();
    let (width, height) = stamp.dimensions();
    let whole = (width, u64::from(height) * ticks.len() as u64);
    if whole != (sheet.width(), u64::from(sheet.height())) || ticks.contains(&0) {
        return Ok(None);
    }
    let frames: Vec<RgbaImage> = (0..ticks.len() as u32)
        .map(|at| image::imageops::crop_imm(&sheet, 0, at * height, width, height).to_image())
        .collect();
    let stamped = frames.iter().position(|frame| *frame == stamp);
    Ok(stamped.map(|stamped| Glow {
        frames,
        ticks,
        stamped,
        at: Vec::new(),
    }))
}

/// The glows of `wanted`, those of the same picture together.
fn glows(wanted: &Stamp) -> Result<Vec<Glow>, String> {
    let folder = Path::new(&wanted.folder);
    let mut found: BTreeMap<&str, Option<Glow>> = BTreeMap::new();
    for mark in &wanted.marks {
        let name = mark.picture.as_str();
        if !found.contains_key(name) {
            found.insert(name, load(folder, name)?);
        }
        if let Some(Some(glow)) = found.get_mut(name) {
            let size = glow.frames[0].dimensions();
            glow.at.push(corner(size, mark.at));
        }
    }
    Ok(found.into_values().flatten().collect())
}

/// Draws all the pictures on one texture. Answers it with how many cells are in
/// a row and the size of a cell.
fn sheet(glows: &[Glow]) -> (RgbImage, u32, (u32, u32)) {
    let frames: Vec<&RgbaImage> = glows.iter().flat_map(|glow| &glow.frames).collect();
    let side = |of: fn(&RgbaImage) -> u32| {
        let most = frames.iter().map(|frame| of(frame)).max().unwrap_or(0);
        (most + 2 * PAD).next_multiple_of(PAD)
    };
    let cell = (side(RgbaImage::width), side(RgbaImage::height));
    let count = frames.len() as u32;
    let across = count.isqrt().max(1);
    let size = (across * cell.0, count.div_ceil(across) * cell.1);
    // What is not solid is the ground, or mixed with it, in all of a stone's
    // pictures. One grey for it means that nothing changes there.
    let mut sheet = RgbImage::from_pixel(size.0, size.1, Rgb([128; 3]));
    for (number, frame) in (0..).zip(frames) {
        let left = number % across * cell.0 + PAD;
        let top = number / across * cell.1 + PAD;
        for (x, y, pixel) in frame.enumerate_pixels() {
            if let [red, green, blue, 255] = pixel.0 {
                sheet.put_pixel(left + x, top + y, Rgb([red, green, blue]));
            }
        }
    }
    (sheet, across, cell)
}

/// What the gadget reads, `glows` being on a sheet of `cell`s, `across` in a row.
fn config(glows: &[Glow], across: u32, cell: (u32, u32)) -> String {
    let mut first = 0;
    let mut rows = String::new();
    for glow in glows {
        let (width, height) = glow.frames[0].dimensions();
        let ticks: Vec<String> = glow.ticks.iter().map(u32::to_string).collect();
        let at = glow.at.iter().map(|(x, z)| format!("{{ {x}, {z} }}"));
        for (key, value) in [
            ("{ first", first.to_string()),
            ("stamped", glow.stamped.to_string()),
            ("width", width.to_string()),
            ("height", height.to_string()),
            ("ticks", format!("{{ {} }}", ticks.join(", "))),
            (
                "at",
                format!("{{ {} }} }}", at.collect::<Vec<_>>().join(", ")),
            ),
        ] {
            rows += &format!("\t\t{key} = {value},\n");
        }
        first += glow.frames.len();
    }
    format!(
        "{MARKER}\nreturn {{\n\ttexture = \"{TEXTURE}\",\n\tacross = {across},\n\tcell = {{ {}, {} }},\n\tpad = {PAD},\n\tlod = {LOD},\n\tglows = {{\n{rows}\t}},\n}}\n",
        cell.0, cell.1
    )
}

/// Writes the glow of the stones in `wanted` under the map's `root`, or removes
/// what an earlier Compile wrote where no stone glows.
pub fn write(root: &Path, wanted: Option<&Stamp>) -> Result<(), String> {
    let glows = wanted.map(glows).transpose()?.unwrap_or_default();
    if glows.is_empty() {
        return clear(root);
    }
    coilbox_portable::refuse_read_only(root)?;
    let (sheet, across, cell) = sheet(&glows);
    let path = placer::on_disk(root, TEXTURE);
    project_files::save_picture(root, &path, sheet)?;
    let mut out = Placement::default();
    placer::write_ours(root, CONFIG, &config(&glows, across, cell), &mut out)?;
    placer::write_ours(root, GADGET, GADGET_LUA, &mut out)?;
    placer::write_handlers(root).map(|_| ())
}

fn clear(root: &Path) -> Result<(), String> {
    let mut out = Placement::default();
    placer::remove_ours(root, GADGET, &mut out)?;
    if out.removed.is_empty() {
        return Ok(());
    }
    placer::remove_ours(root, CONFIG, &mut out)?;
    let path = placer::on_disk(root, TEXTURE);
    if path.is_file() {
        project_files::remove(root, &path)?;
    }
    placer::clear_handlers(root, &mut out)?;
    for rel in ["mapconfig", "bitmaps", "LuaGaia/Gadgets", "LuaGaia"] {
        project_files::remove_empty_folder(root, &placer::on_disk(root, rel));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgba;
    use std::path::PathBuf;

    /// A project with a stone of three 4 by 2 pictures, the second of them
    /// stamped. Only the first pixel changes, and the last is clear.
    fn project(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-ta-glow-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let marks = dir.join(".marks");
        std::fs::create_dir_all(&marks).unwrap();
        let shade = [10, 200, 90];
        let picture = |frame: u32, x: u32, y: u32| match (x, y) {
            (0, 0) => Rgba([shade[frame as usize], 0, 0, 255]),
            (3, 1) => Rgba([0; 4]),
            _ => Rgba([40, 50, 60, 255]),
        };
        RgbaImage::from_fn(4, 2, |x, y| picture(1, x, y))
            .save(marks.join("disc.png"))
            .unwrap();
        RgbaImage::from_fn(4, 6, |x, y| picture(y / 2, x, y % 2))
            .save(marks.join(format!("disc{GLOW_FRAMES}")))
            .unwrap();
        std::fs::write(
            marks.join(format!("disc{GLOW_TIMES}")),
            r#"{"ticks":[2,3,2]}"#,
        )
        .unwrap();
        dir
    }

    fn wanted(dir: &Path, places: &[(f64, f64)]) -> Stamp {
        let marks: Vec<_> = places
            .iter()
            .map(|(x, z)| serde_json::json!({ "picture": ".marks/disc.png", "x": x, "z": z }))
            .collect();
        serde_json::from_value(serde_json::json!({
            "folder": dir.to_string_lossy(),
            "vents": [],
            "marks": marks,
        }))
        .unwrap()
    }

    fn text(dir: &Path, rel: &str) -> String {
        std::fs::read_to_string(dir.join(rel)).unwrap()
    }

    #[test]
    fn the_glow_is_where_the_disc_is_stamped_and_follows_it() {
        let dir = project("places");
        write(&dir, Some(&wanted(&dir, &[(100.0, 50.0), (7.5, 9.0)]))).unwrap();
        assert_eq!(
            text(&dir, CONFIG),
            format!(
                "{MARKER}\nreturn {{\n\ttexture = \"bitmaps/coilbox_ta_glow.png\",\n\tacross = 1,\n\tcell = {{ 24, 24 }},\n\tpad = 8,\n\tlod = 3,\n\tglows = {{\n\t\t{{ first = 0,\n\t\tstamped = 1,\n\t\twidth = 4,\n\t\theight = 2,\n\t\tticks = {{ 2, 3, 2 }},\n\t\tat = {{ {{ 98, 49 }}, {{ 6, 8 }} }} }},\n\t}},\n}}\n"
            )
        );
        for rel in ["LuaGaia/main.lua", "LuaGaia/draw.lua", GADGET] {
            assert!(placer::is_ours(&text(&dir, rel)), "{rel}");
        }
        write(&dir, Some(&wanted(&dir, &[(300.0, 50.0)]))).unwrap();
        assert!(text(&dir, CONFIG).contains("at = { { 298, 49 } }"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn each_picture_is_in_its_cell_with_grey_around_it() {
        let dir = project("sheet");
        write(&dir, Some(&wanted(&dir, &[(100.0, 50.0)]))).unwrap();
        let sheet = image::open(dir.join(TEXTURE)).unwrap().into_rgb8();
        assert_eq!(sheet.dimensions(), (24, 72));
        for (number, shade) in [10, 200, 90].into_iter().enumerate() {
            let top = number as u32 * 24 + 8;
            assert_eq!(sheet.get_pixel(8, top).0, [shade, 0, 0]);
            assert_eq!(sheet.get_pixel(9, top).0, [40, 50, 60]);
            for (x, y) in [(11, top + 1), (7, top), (8, top - 1), (12, top)] {
                assert_eq!(sheet.get_pixel(x, y).0, [128; 3], "{x}, {y}");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn nothing_glows_over_a_picture_the_author_changed() {
        let dir = project("changed");
        let stamp = wanted(&dir, &[(100.0, 50.0)]);
        write(&dir, Some(&stamp)).unwrap();
        RgbaImage::from_pixel(4, 2, Rgba([1, 2, 3, 255]))
            .save(dir.join(".marks/disc.png"))
            .unwrap();
        write(&dir, Some(&stamp)).unwrap();
        for rel in ["LuaGaia", "mapconfig", "bitmaps"] {
            assert!(!dir.join(rel).exists(), "{rel}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn with_no_stone_left_only_what_was_written_goes() {
        let dir = project("clear");
        write(&dir, Some(&wanted(&dir, &[(100.0, 50.0)]))).unwrap();
        let mine = "LuaGaia/Gadgets/weather.lua";
        std::fs::write(dir.join(mine), "-- mine\n").unwrap();
        write(&dir, None).unwrap();
        assert!(!dir.join(GADGET).exists());
        assert!(!dir.join(CONFIG).exists());
        assert!(!dir.join(TEXTURE).exists());
        assert!(dir.join(mine).exists());
        assert!(dir.join("LuaGaia/main.lua").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_damaged_file_leaves_the_disc_still() {
        for end in [GLOW_TIMES, GLOW_FRAMES] {
            let dir = project("damaged");
            std::fs::write(dir.join(format!(".marks/disc{end}")), "{\"ticks\":[2,").unwrap();
            write(&dir, Some(&wanted(&dir, &[(100.0, 50.0)]))).unwrap();
            assert!(!dir.join(CONFIG).exists(), "{end}");
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn times_that_do_not_fit_the_pictures_are_no_glow() {
        let dir = project("times");
        let stamp = wanted(&dir, &[(100.0, 50.0)]);
        for ticks in ["[2,3]", "[2,0,2]", "[]"] {
            let times = format!("{{\"ticks\":{ticks}}}");
            std::fs::write(dir.join(format!(".marks/disc{GLOW_TIMES}")), times).unwrap();
            write(&dir, Some(&stamp)).unwrap();
            assert!(!dir.join(CONFIG).exists(), "{ticks}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_glow_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = project("links");
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        let names = [TEXTURE, CONFIG, GADGET, "LuaGaia/main.lua"];
        outside.link(&dir, &names);
        write(&dir, Some(&wanted(&dir, &[(100.0, 50.0)]))).unwrap();
        outside.is_replaced(&dir, &names);
        outside.link(&dir, &names);
        write(&dir, None).unwrap();
        outside.is_untouched();
        assert!(!dir.join("bitmaps").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
