//! Feature placements brought in from other map tools (issue #6086): PyMapConv's
//! feature map and feature list, its feature placement file, and SpringBoard's
//! `model.lua`.
//!
//! Each reader answers in the shape `coilbox-map.json` places features in, so
//! the Features tool can add them as they are. Headings are turned into the
//! document's degrees by the rule `features.rs` reads a feature placer list
//! with.

use std::path::{Path, PathBuf};

use coilbox_springlua::SpringLua;
use serde::Serialize;
use serde_json::Value;

use crate::archive::archive_root;
use crate::features::heading_rotation;
use crate::metal_layout::entries;
use crate::project_files;

/// The geothermal vent, as `GEO_VENT` in `featureEdits.ts` spells it.
const GEO_VENT: &str = "GeoVent";

/// The elmos, and so the texture pixels, one pixel of a feature map covers.
const FEATURE_CELL: u32 = 8;

/// What PyMapConv multiplies a SpringBoard angle in radians by to get a heading.
const SPRINGBOARD_HEADING: f64 = -10185.925;

/// The grass map written from a feature map's blue channel, in the project's
/// folder. The author's own grass map is never touched.
pub const GRASS_FILE: &str = "coilbox-grass.png";

/// How many unreadable lines are described. The rest are only counted.
const ERRORS_SHOWN: usize = 20;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Imported {
    pub name: String,
    pub x: f64,
    pub z: f64,
    /// Degrees, 0 facing south and 90 east. None for an angle to draw at random.
    pub rot: Option<f64>,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Import {
    pub features: Vec<Imported>,
    /// Lines of the list or the file, or objects, that could not be read.
    pub skipped_lines: usize,
    /// Feature map pixels whose red value picks no line of the list.
    pub skipped_pixels: usize,
    pub errors: Vec<String>,
    /// Whether the feature map has anything in its blue channel.
    pub grass: bool,
}

impl Import {
    fn skip(&mut self, why: String) {
        self.skipped_lines += 1;
        if self.errors.len() < ERRORS_SHOWN {
            self.errors.push(why);
        }
    }
}

/// A 16-bit heading as the document's degrees, to a thousandth.
fn degrees(heading: f64) -> f64 {
    let degrees = heading_rotation(heading).to_degrees().rem_euclid(360.0);
    (degrees * 1000.0).round() / 1000.0
}

fn read_text(path: &Path) -> Result<String, String> {
    std::fs::read(path)
        .map(|bytes| {
            String::from_utf8_lossy(&bytes)
                .trim_start_matches('\u{feff}')
                .to_string()
        })
        .map_err(|e| format!("could not read {}: {e}", path.display()))
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map_or_else(|| path.to_string_lossy(), |n| n.to_string_lossy())
        .into()
}

/// A line of a feature list: the type, and its heading or None for a random one.
type Listed = (String, Option<i16>);

/// The lines of a feature list in their places, since a pixel picks one by its
/// number. A line that does not read keeps its place as None.
fn feature_list(text: &str, name: &str, out: &mut Import) -> Vec<Option<Listed>> {
    text.lines()
        .enumerate()
        .map(|(index, line)| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let listed = match fields.as_slice() {
                [] => return None,
                [kind] => Some((kind.to_string(), Some(0))),
                [kind, heading] => heading
                    .parse::<i16>()
                    .ok()
                    .map(|h| (kind.to_string(), (h != -1).then_some(h))),
                _ => None,
            };
            if listed.is_none() {
                out.skip(format!(
                    "{name} line {}: expected a name and an optional heading from -32768 to 32767, got \"{}\"",
                    index + 1,
                    line.trim()
                ));
            }
            listed
        })
        .collect()
}

/// PyMapConv's feature map and feature list, for a map whose texture is
/// `texture_width` by `texture_height` pixels.
///
/// Green 255 is a vent and green 200 to 215 is one of the engine's trees. A red
/// value above 0 picks a line of the list, 255 the first. Blue is grass, which
/// is only reported.
pub fn feature_map(
    image: &Path,
    list: &Path,
    texture_width: u32,
    texture_height: u32,
) -> Result<Import, String> {
    let (width, height) = (texture_width / FEATURE_CELL, texture_height / FEATURE_CELL);
    let img = crate::open_image(image)
        .map_err(|e| format!("could not read {}: {e}", image.display()))?
        .to_rgba8();
    if img.dimensions() != (width, height) {
        return Err(format!(
            "The feature map is {} x {} pixels. This map needs {width} x {height}, one pixel for each {FEATURE_CELL} elmos.",
            img.width(),
            img.height()
        ));
    }
    let mut out = Import::default();
    let listed = feature_list(&read_text(list)?, &file_name(list), &mut out);
    for (column, row, pixel) in img.enumerate_pixels() {
        let [red, green, blue, _] = pixel.0;
        let x = f64::from(column * FEATURE_CELL + FEATURE_CELL / 2);
        let z = f64::from(row * FEATURE_CELL + FEATURE_CELL / 2);
        let mut place = |name: String, rot: Option<f64>| {
            out.features.push(Imported { name, x, z, rot });
        };
        match green {
            255 => place(GEO_VENT.into(), Some(0.0)),
            200..=215 => place(format!("TreeType{}", green - 200), Some(0.0)),
            _ => {}
        }
        if red > 0 {
            match listed.get(usize::from(255 - red)) {
                Some(Some((name, heading))) => {
                    place(name.clone(), heading.map(|h| degrees(f64::from(h))));
                }
                _ => out.skipped_pixels += 1,
            }
        }
        out.grass |= blue > 0;
    }
    Ok(out)
}

/// One `{ name = …, x = …, z = …, rot = … }` of a placement file. `scale` is
/// not looked at, because the engine ignores it. `None` is any other line, and
/// an error is one that reached a limit.
fn placement_line(lua: &SpringLua, line: &str) -> Result<Option<Imported>, String> {
    let entry = line.trim_end_matches(',').trim_end();
    if !entry.starts_with('{') || !entry.ends_with('}') {
        return Ok(None);
    }
    match lua.eval_expr_value(entry, "placement") {
        Ok(row) => Ok(placement(&row)),
        Err(e) if lua.reached_limit() => Err(e.to_string()),
        Err(_) => Ok(None),
    }
}

/// What one evaluated line places.
fn placement(row: &Value) -> Option<Imported> {
    let number = |value: &Value| match value {
        Value::String(text) => text.trim().parse::<f64>().ok(),
        other => other.as_f64(),
    };
    let field = |key: &str| row.get(key).and_then(number).filter(|n| n.is_finite());
    let name = row.get("name")?.as_str().filter(|n| !n.is_empty())?;
    let heading = match row.get("rot") {
        None => 0.0,
        Some(_) => field("rot")?,
    };
    Some(Imported {
        name: name.into(),
        x: field("x")?,
        z: field("z")?,
        rot: Some(degrees(heading)),
    })
}

/// A PyMapConv feature placement file, one feature on each line. Blank lines
/// and Lua comments are passed over. A line that reaches one of the limits on
/// Lua stops the import.
pub fn placement_file(path: &Path) -> Result<Import, String> {
    let text = read_text(path)?;
    let folder = path.parent().map_or_else(PathBuf::new, Path::to_path_buf);
    let lua = SpringLua::new(folder).map_err(|e| format!("could not start the Lua VM: {e}"))?;
    let name = file_name(path);
    let mut out = Import::default();
    for (index, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("--") {
            continue;
        }
        let read = placement_line(&lua, line);
        match read.map_err(|e| format!("could not run {name} line {}: {e}", index + 1))? {
            Some(one) => out.features.push(one),
            None => out.skip(format!(
                "{name} line {}: expected {{ name = …, x = …, z = …, rot = … }}, got \"{line}\"",
                index + 1
            )),
        }
    }
    Ok(out)
}

/// The features in a SpringBoard `model.lua`: every object under `featureS11N`,
/// by its `defName`, the `x` and `z` of its `pos` and the `y` of its `rot`,
/// which is in radians. Units are left alone.
pub fn springboard(path: &Path) -> Result<Import, String> {
    let text = read_text(path)?;
    let folder = path.parent().map_or_else(PathBuf::new, Path::to_path_buf);
    let lua = SpringLua::new(folder).map_err(|e| format!("could not start the Lua VM: {e}"))?;
    let name = file_name(path);
    let model = lua
        .eval_expr_value(&format!("(function()\n{text}\nend)()"), &name)
        .map_err(|e| format!("could not run {name}: {e}"))?;
    let objects = model.get("featureS11N").ok_or_else(|| {
        format!("{name} has no featureS11N table, so it is not a SpringBoard model")
    })?;
    let mut out = Import::default();
    for (index, object) in entries(objects).into_iter().enumerate() {
        let number = |table: &str, key: &str| {
            object
                .get(table)?
                .get(key)?
                .as_f64()
                .filter(|n| n.is_finite())
        };
        let kind = object
            .get("defName")
            .and_then(Value::as_str)
            .filter(|n| !n.is_empty());
        let turned = match object.get("rot") {
            None => Some(0.0),
            Some(_) => number("rot", "y"),
        };
        match (kind, number("pos", "x"), number("pos", "z"), turned) {
            (Some(kind), Some(x), Some(z), Some(radians)) => out.features.push(Imported {
                name: kind.into(),
                x,
                z,
                rot: Some(degrees(radians * SPRINGBOARD_HEADING)),
            }),
            _ => out.skip(format!(
                "{name}: feature {} needs a defName and a numeric pos.x and pos.z",
                index + 1
            )),
        }
    }
    Ok(out)
}

/// Write [`GRASS_FILE`] in `folder` as the blue channel of the feature map and
/// answer its path. Refused in a read only content folder.
pub fn write_grass(folder: &Path, image: &Path) -> Result<PathBuf, String> {
    let img = crate::open_image(image)
        .map_err(|e| format!("could not read {}: {e}", image.display()))?
        .to_rgba8();
    let grass = image::GrayImage::from_fn(img.width(), img.height(), |x, y| {
        image::Luma([img.get_pixel(x, y).0[2]])
    });
    coilbox_portable::refuse_read_only(folder)?;
    let path = folder.join(GRASS_FILE);
    project_files::save_picture(archive_root(folder), &path, grass)?;
    Ok(path)
}

/// Write [`GRASS_FILE`] in `folder`, `width` by `height` pixels of 32 elmos,
/// with grass at `cells`, and answer its path. Refused in a read only content
/// folder.
pub fn write_grass_cells(
    folder: &Path,
    width: u32,
    height: u32,
    cells: &[(u32, u32)],
) -> Result<PathBuf, String> {
    let mut grass = image::GrayImage::new(width, height);
    for &(x, y) in cells {
        if x >= width || y >= height {
            return Err(format!(
                "grass at {x}, {y} is outside a map of {width} by {height}"
            ));
        }
        grass.put_pixel(x, y, image::Luma([255]));
    }
    coilbox_portable::refuse_read_only(folder)?;
    let path = folder.join(GRASS_FILE);
    project_files::save_picture(archive_root(folder), &path, grass)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-import-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn map(dir: &Path, width: u32, height: u32, pixels: &[(u32, u32, [u8; 3])]) -> PathBuf {
        let mut img = image::RgbImage::new(width, height);
        for (x, y, rgb) in pixels {
            img.put_pixel(*x, *y, image::Rgb(*rgb));
        }
        let path = dir.join("featuremap.png");
        img.save(&path).unwrap();
        path
    }

    fn text(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, body).unwrap();
        path
    }

    fn at(name: &str, x: f64, z: f64, rot: Option<f64>) -> Imported {
        Imported {
            name: name.into(),
            x,
            z,
            rot,
        }
    }

    #[test]
    fn a_feature_map_places_a_vent_a_tree_and_a_listed_feature_at_their_pixels() {
        let dir = folder("map");
        let image = map(
            &dir,
            64,
            32,
            &[
                (0, 0, [0, 255, 0]),
                (3, 2, [0, 203, 0]),
                (63, 31, [255, 0, 0]),
            ],
        );
        let list = text(&dir, "list.txt", "agorm_rock1\n");
        let read = feature_map(&image, &list, 512, 256).unwrap();
        assert_eq!(
            read.features,
            vec![
                at("GeoVent", 4.0, 4.0, Some(0.0)),
                at("TreeType3", 28.0, 20.0, Some(0.0)),
                at("agorm_rock1", 508.0, 252.0, Some(0.0)),
            ]
        );
        assert_eq!((read.skipped_lines, read.skipped_pixels), (0, 0));
        assert!(!read.grass);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_list_line_gives_its_angle_and_minus_one_a_random_one() {
        let dir = folder("list");
        let image = map(
            &dir,
            8,
            8,
            &[
                (0, 0, [255, 0, 9]),
                (1, 0, [254, 0, 0]),
                (2, 0, [253, 0, 0]),
            ],
        );
        let list = text(&dir, "list.txt", "a 16384\nb -1\nc -16384\n");
        let read = feature_map(&image, &list, 64, 64).unwrap();
        let rots: Vec<_> = read.features.iter().map(|f| f.rot).collect();
        assert_eq!(rots, vec![Some(90.0), None, Some(270.0)]);
        assert!(read.grass);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_list_line_keeps_its_place_and_its_pixels_are_counted() {
        let dir = folder("bad-list");
        let image = map(
            &dir,
            8,
            8,
            &[
                (0, 0, [255, 0, 0]),
                (1, 0, [254, 0, 0]),
                (2, 0, [200, 0, 0]),
            ],
        );
        let list = text(&dir, "list.txt", "a 40000\nb\n");
        let read = feature_map(&image, &list, 64, 64).unwrap();
        assert_eq!(read.features, vec![at("b", 12.0, 4.0, Some(0.0))]);
        assert_eq!((read.skipped_lines, read.skipped_pixels), (1, 2));
        assert!(
            read.errors[0].contains("list.txt line 1"),
            "{:?}",
            read.errors
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_feature_map_of_the_wrong_size_is_refused_with_the_size_it_should_be() {
        let dir = folder("size");
        let image = map(&dir, 65, 64, &[]);
        let list = text(&dir, "list.txt", "a\n");
        let err = feature_map(&image, &list, 512, 512).unwrap_err();
        assert!(err.contains("65 x 64"), "{err}");
        assert!(err.contains("needs 64 x 64"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn placement_lines_are_parsed_and_malformed_ones_counted() {
        let dir = folder("placement");
        let file = text(
            &dir,
            "set.lua",
            "-- trees\n\
             { name = 'agorm_talltree6', x = 224, z = 3616, rot = \"0\", scale = 1.0 },\n\
             \n\
             { name = \"rock\", x = 10, z = 20, rot = -16384 }\n\
             { name = 'no_z', x = 1 },\n\
             not a line\n\
             { name = 'bad', x = 1, z = 2, rot = 'left' },\n",
        );
        let read = placement_file(&file).unwrap();
        assert_eq!(
            read.features,
            vec![
                at("agorm_talltree6", 224.0, 3616.0, Some(0.0)),
                at("rock", 10.0, 20.0, Some(270.0)),
            ]
        );
        assert_eq!(read.skipped_lines, 3);
        assert!(
            read.errors[0].contains("set.lua line 5"),
            "{:?}",
            read.errors
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_placement_line_that_runs_too_long_stops_the_import() {
        let dir = folder("placement-limit");
        let file = text(
            &dir,
            "set.lua",
            "{ name = 'rock', x = 10, z = 20 },\n\
             { name = 'tree', x = (function() for i = 1, 1e9 do end end)(), z = 2 },\n\
             { name = 'rock', x = 30, z = 40 },\n",
        );
        let said = placement_file(&file).unwrap_err();
        assert!(said.contains("set.lua line 2: "), "{said}");
        assert!(said.contains("ran for too long"), "{said}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_springboard_model_gives_each_feature_and_leaves_units() {
        let dir = folder("springboard");
        let file = text(
            &dir,
            "model.lua",
            "return {\n\
             featureS11N = {\n\
               [7] = { defName = 'rock', pos = { x = 100.5, y = 3, z = 200 },\n\
                       rot = { x = 0.1, y = 3.14159265, z = 0 } },\n\
               [2] = { defName = 'tree', pos = { x = 1, z = 2 } },\n\
               [9] = { pos = { x = 1, z = 2 } },\n\
             },\n\
             unitS11N = { [1] = { defName = 'tank', pos = { x = 1, z = 1 } } },\n\
             }",
        );
        let read = springboard(&file).unwrap();
        // Half a turn is a heading of -32000 by PyMapConv's figure, which the
        // engine reads as 4.2 degrees past half.
        assert_eq!(
            read.features,
            vec![
                at("tree", 1.0, 2.0, Some(0.0)),
                at("rock", 100.5, 200.0, Some(184.219)),
            ]
        );
        assert_eq!(read.skipped_lines, 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_lua_file_that_is_no_springboard_model_is_an_error() {
        let dir = folder("not-springboard");
        let file = text(&dir, "other.lua", "return { objectlist = {} }");
        assert!(springboard(&file).unwrap_err().contains("featureS11N"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_grass_map_is_the_blue_channel() {
        let dir = folder("grass");
        let image = map(&dir, 4, 2, &[(1, 1, [9, 9, 77])]);
        let path = write_grass(&dir, &image).unwrap();
        assert_eq!(path, dir.join(GRASS_FILE));
        let grass = image::open(&path).unwrap().to_luma8();
        assert_eq!(grass.dimensions(), (4, 2));
        assert_eq!(grass.get_pixel(1, 1).0, [77]);
        assert_eq!(grass.get_pixel(0, 0).0, [0]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn grass_cells_make_a_picture_of_the_maps_size() {
        let dir = folder("grass-cells");
        let path = write_grass_cells(&dir, 16, 8, &[(0, 0), (15, 7)]).unwrap();
        let grass = image::open(path).unwrap().to_luma8();
        assert_eq!(grass.dimensions(), (16, 8));
        assert_eq!(grass.get_pixel(15, 7).0, [255]);
        assert_eq!(grass.pixels().filter(|p| p.0 == [255]).count(), 2);
        assert!(write_grass_cells(&dir, 16, 8, &[(16, 0)]).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_grass_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = folder("links");
        let source = map(&dir, 2, 2, &[]);
        let outside = Outside::new();
        outside.link(&dir, &[GRASS_FILE]);
        write_grass(&dir, &source).unwrap();
        outside.is_replaced(&dir, &[GRASS_FILE]);
        outside.link(&dir, &[GRASS_FILE]);
        write_grass_cells(&dir, 2, 2, &[(1, 1)]).unwrap();
        outside.is_replaced(&dir, &[GRASS_FILE]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
