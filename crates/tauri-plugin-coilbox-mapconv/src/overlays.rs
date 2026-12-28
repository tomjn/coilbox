//! A map's point overlays in `mapconfig/overlays/<key>.lua`, for a gadget in the
//! game to read.
//!
//! A written file starts with `placer::MARKER`. Its second line names the project and
//! the overlay it is from, with a digest of the rest, so a file that anybody has changed
//! since is told from one that is as coilbox wrote it ([`Stamp`]).
//!
//! The page decides which files are replaced and removed (`overlayPlan.ts`), and names
//! each by the digest of the file it read. The writer looks at the file again and leaves
//! it if it has another digest. New files are written before old ones are removed, so a
//! write that fails loses nothing.
//!
//! A project can come from a stranger. A key becomes a path and an id goes into a Lua
//! comment, so both are checked here, whatever the page has checked. An overlay with a
//! bad one is passed over and does not fail the write, or the project could not be
//! compiled.

use std::collections::HashSet;
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::Path;
use std::time::{Duration, Instant};

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::features::heading;
use crate::metal_layout::entries;
use crate::placer::{on_disk, quoted, MARKER};
use crate::project_files;
use crate::tile_look;

/// Where the files live under a map's root.
const FOLDER: &str = "mapconfig/overlays";

/// File names that Windows does not allow, beside `com1` to `com9` and `lpt1` to
/// `lpt9`.
const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];

/// An overlay as the page sends it, with its points' kinds turned into features.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overlay {
    /// Names the overlay, whatever its key.
    pub id: String,
    pub key: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub value_name: Option<String>,
    pub points: Vec<Point>,
    /// The digest of the file it may replace, or `None` where the page found none.
    pub replaces: Option<String>,
}

/// A file to take away, if it still has this digest.
#[derive(Debug, Clone, Deserialize)]
pub struct Removal {
    pub key: String,
    pub digest: String,
}

/// A place in elmos. `rot` is the document's degrees.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Point {
    pub x: f64,
    pub z: f64,
    pub rot: f64,
    pub value: Option<f64>,
    pub feature: Option<String>,
}

/// Why an overlay was not written.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// The key cannot be a file name, see [`good_key`].
    BadKey,
    /// An earlier overlay has the key.
    Repeated,
    /// The id cannot go into the file, see [`good_id`].
    BadId,
    /// The file there is not the one that the page read.
    Changed,
    /// What is there is never replaced: a folder, a link or a file that is too large.
    Stuck,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Skipped {
    /// The overlay's place in the list, as two can have one key.
    pub index: usize,
    pub key: String,
    pub why: Why,
}

/// What a write did. Files are paths under the map's root.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Written {
    pub written: Vec<String>,
    pub removed: Vec<String>,
    pub skipped: Vec<Skipped>,
}

/// The longest key whose file can be written. A file name can have 255 bytes. `.lua`
/// takes 4, and `coilbox_portable::new_beside`, which names the file while it is
/// written, adds up to 37: 7 of its own, a process id of 10 digits and a count of 20.
const LONGEST_KEY: usize = 255 - 4 - 37;

/// The rule of `keyProblem` in `overlayEdits.ts`.
fn good_key(key: &str) -> bool {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_';
    let port = key
        .strip_prefix("com")
        .or_else(|| key.strip_prefix("lpt"))
        .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']));
    key.starts_with(|c: char| c.is_ascii_lowercase())
        && key.chars().all(plain)
        && key.len() <= LONGEST_KEY
        && !port
        && !RESERVED.contains(&key)
}

/// Whether `id` can go into a file's second line. A uuid can, and so can a key.
fn good_id(id: &str) -> bool {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-';
    (1..=LONGEST_KEY).contains(&id.len()) && id.chars().all(plain)
}

fn file_of(key: &str) -> String {
    format!("{FOLDER}/{key}.lua")
}

/// The points with a place to write.
fn points_of(overlay: &Overlay) -> Vec<&Point> {
    let placed = |p: &&Point| p.x.is_finite() && p.z.is_finite();
    overlay.points.iter().filter(placed).collect()
}

fn text(value: &Option<String>) -> Option<String> {
    value.as_deref().filter(|t| !t.is_empty()).map(quoted)
}

fn row(point: &Point) -> String {
    // Adding 0 turns -0 into 0.
    let mut row = format!(
        "\t\t{{ x = {}, z = {}",
        point.x.round() + 0.0,
        point.z.round() + 0.0
    );
    if let Some(value) = point.value.filter(|v| v.is_finite()) {
        row.push_str(&format!(", value = {}", value + 0.0));
    }
    if let Some(feature) = text(&point.feature) {
        let heading = heading(point.rot);
        row.push_str(&format!(", feature = {feature}, heading = {heading}"));
    }
    row + " },\n"
}

/// What an overlay's file returns, after its two comment lines.
fn lua(overlay: &Overlay, points: &[&Point]) -> String {
    let fields: String = [
        ("key", Some(quoted(&overlay.key))),
        ("name", text(&overlay.name)),
        ("description", text(&overlay.description)),
        ("valueName", text(&overlay.value_name)),
    ]
    .into_iter()
    .filter_map(|(name, value)| Some(format!("\t{name} = {},\n", value?)))
    .collect();
    let rows: String = points.iter().map(|p| row(p)).collect();
    format!("return {{\n{fields}\tpoints = {{\n{rows}\t}},\n}}\n")
}

/// `bytes` with the line ends that git may change put back.
fn plain(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    for (i, &byte) in bytes.iter().enumerate() {
        if byte != b'\r' || bytes.get(i + 1) != Some(&b'\n') {
            out.push(byte);
        }
    }
    out
}

/// The digest of a whole file, by which the page names it.
fn digest_of(bytes: &[u8]) -> String {
    tile_look::hash(&plain(bytes))
}

/// The digest in a file's second line. It covers the ids and the file's name too, so a
/// copy under another name does not pass as coilbox's.
fn seal(project: &str, overlay: &str, key: &str, body: &str) -> String {
    let key = key.to_ascii_lowercase();
    tile_look::hash(format!("{key}\n{project}\n{overlay}\n{body}").as_bytes())
}

/// The text of a file: `body` under its two comment lines.
fn stamped(project: &str, overlay: &str, key: &str, body: &str) -> String {
    let digest = seal(project, overlay, key, body);
    format!("{MARKER}\n-- project={project} overlay={overlay} digest={digest}\n{body}")
}

/// Which overlay of which project a file is from.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Stamp {
    pub project: String,
    pub overlay: String,
}

/// The stamp of the file named `key`, if it is as coilbox wrote it. `text` has been
/// through [`plain`].
fn stamp_of(key: &str, text: &[u8]) -> Option<Stamp> {
    let (first, rest) = std::str::from_utf8(text).ok()?.split_once('\n')?;
    let (second, body) = rest.split_once('\n')?;
    let ids = second.strip_prefix("-- project=")?;
    let (project, rest) = ids.split_once(" overlay=")?;
    let (overlay, digest) = rest.split_once(" digest=")?;
    let fits = first == MARKER
        && good_id(project)
        && good_id(overlay)
        && digest == seal(project, overlay, key, body);
    fits.then(|| Stamp {
        project: project.to_string(),
        overlay: overlay.to_string(),
    })
}

/// The bytes of the file at `path`. `None` for a link, for anything else that is not a
/// file, and for a file of more than `most` bytes, none of which are read.
fn bytes_of(path: &Path, most: usize) -> std::io::Result<Option<Vec<u8>>> {
    let there = path.symlink_metadata()?;
    if !there.is_file() || there.len() > most as u64 {
        return Ok(None);
    }
    let mut bytes = Vec::new();
    // It can have grown since.
    File::open(path)?
        .take(most as u64 + 1)
        .read_to_end(&mut bytes)?;
    Ok((bytes.len() <= most).then_some(bytes))
}

/// What is at an overlay's place.
enum There {
    Nothing,
    /// A file, by its digest.
    File(String),
    /// Something that is never replaced.
    Other,
}

fn there(path: &Path) -> Result<There, String> {
    match bytes_of(path, MOST.size) {
        Ok(Some(bytes)) => Ok(There::File(digest_of(&bytes))),
        Ok(None) => Ok(There::Other),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(There::Nothing),
        Err(e) => Err(format!("could not read {}: {e}", path.display())),
    }
}

/// Write `overlays` of the project with the id `project` under `root`, and then remove
/// the files of `removed` that no overlay has. A file is only replaced or removed while
/// it has the digest that was sent for it. If an overlay's file could not be written,
/// or was left as it is, none is removed.
///
/// An overlay with no point that can be written is left out, and its file is left. The
/// page asks for that file to be removed.
pub fn write(
    root: &Path,
    project: &str,
    overlays: &[Overlay],
    removed: &[Removal],
) -> Result<Written, String> {
    let mut out = Written::default();
    let mut taken = HashSet::new();
    let mut wanted = Vec::new();
    for (index, overlay) in overlays.iter().enumerate() {
        let key = overlay.key.as_str();
        let why = if !good_key(key) {
            Some(Why::BadKey)
        } else if !taken.insert(key) {
            Some(Why::Repeated)
        } else if !good_id(&overlay.id) {
            Some(Why::BadId)
        } else {
            None
        };
        if let Some(why) = why {
            let key = key.to_string();
            out.skipped.push(Skipped { index, key, why });
            continue;
        }
        let points = points_of(overlay);
        if !points.is_empty() {
            wanted.push((index, overlay, lua(overlay, &points)));
        }
    }
    let gone: Vec<&Removal> = removed
        .iter()
        .filter(|one| good_key(&one.key) && !taken.contains(one.key.as_str()))
        .collect();
    if wanted.is_empty() && gone.is_empty() {
        return Ok(out);
    }
    refuse_linked_folder(root)?;
    coilbox_portable::refuse_read_only(root)?;
    if !wanted.is_empty() && !good_id(project) {
        return Err(format!(
            "The project's id {project:?} is not allowed, so the overlays are not written."
        ));
    }

    // New files first, so that a full disk is met before any file is replaced.
    wanted.sort_by_key(|(_, overlay, _)| overlay.replaces.is_some());
    let mut unwritten = false;
    for (index, overlay, body) in wanted {
        let key = overlay.key.as_str();
        let rel = file_of(key);
        let path = on_disk(root, &rel);
        let left = match there(&path)? {
            There::Nothing => None,
            There::File(digest) => {
                (overlay.replaces.as_ref() != Some(&digest)).then_some(Why::Changed)
            }
            There::Other => Some(Why::Stuck),
        };
        if let Some(why) = left {
            unwritten = true;
            out.skipped.push(Skipped {
                index,
                key: key.to_string(),
                why,
            });
            continue;
        }
        project_files::write(root, &path, stamped(project, &overlay.id, key, &body))?;
        out.written.push(rel);
    }
    out.skipped.sort_by_key(|one| one.index);
    if unwritten {
        return Ok(out);
    }

    for one in gone {
        let rel = file_of(&one.key);
        let path = on_disk(root, &rel);
        if matches!(there(&path)?, There::File(digest) if digest == one.digest) {
            project_files::remove(root, &path)?;
            out.removed.push(rel);
        }
    }
    if !out.removed.is_empty() {
        for rel in [FOLDER, "mapconfig"] {
            project_files::remove_empty_folder(root, &on_disk(root, rel));
        }
    }
    Ok(out)
}

/// Refuse a link at the overlays' folder, also one to another folder of the map, whose
/// files are not overlays.
fn refuse_linked_folder(root: &Path) -> Result<(), String> {
    let folder = on_disk(root, FOLDER);
    if project_files::is_link(&folder) {
        return Err(format!(
            "{} is a link, so the overlays are not written. Replace it with a folder.",
            folder.display()
        ));
    }
    Ok(())
}

/// A file in the folder.
#[derive(Debug, PartialEq, Serialize)]
pub struct Found {
    /// The file's name without `.lua`.
    pub key: String,
    /// The digest of the whole file. `None` for one that is not replaced or removed: a
    /// folder, a link, one that is too large and one that could not be read.
    pub digest: Option<String>,
    /// Where it is from, if it is as coilbox wrote it.
    pub stamp: Option<Stamp>,
    /// What it returns, or `None` when it did not run.
    pub overlay: Option<Contents>,
    pub error: Option<String>,
}

/// What a file says. A field it does not give, or gives as something else, is left
/// out.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contents {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_name: Option<String>,
    pub points: Vec<FoundPoint>,
}

/// A point of a file. `heading` is the engine's 16 bit angle.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct FoundPoint {
    pub x: f64,
    pub z: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<f64>,
}

/// What one read of the folder may take, whatever is in it.
#[derive(Clone, Copy)]
struct Most {
    /// How many files are run.
    files: usize,
    time: Duration,
    /// The bytes of JSON that the files' contents and errors come to.
    size: usize,
}

/// 20 files of 500 points, more than a map is likely to have, took 0.17 seconds in a
/// debug build and came to 827,691 bytes. This is 10 times the files, and 59 times the
/// time and 20 times the bytes, so that 200 files of that size fit too.
const MOST: Most = Most {
    files: 200,
    time: Duration::from_secs(10),
    size: 16 << 20,
};

/// The overlay files under `root`, by name. A map with no such folder has none, and a
/// file that does not run, or that is left out for a limit, has its own error.
pub fn read(root: &Path) -> Result<Vec<Found>, String> {
    read_within(root, MOST)
}

fn read_within(root: &Path, most: Most) -> Result<Vec<Found>, String> {
    let folder = on_disk(root, FOLDER);
    let could_not = |e| format!("could not read {}: {e}", folder.display());
    let listed = match std::fs::read_dir(&folder) {
        Ok(listed) => listed,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(could_not(e)),
    };
    project_files::refuse_way_out(root, &folder)?;
    let mut paths = Vec::new();
    for entry in listed {
        let path = entry.map_err(could_not)?.path();
        let is_lua = path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("lua"));
        // A folder or a broken link is listed too, or the page would take its place
        // to be free.
        if is_lua {
            paths.push(path);
        }
    }
    paths.sort();

    let ends = Instant::now() + most.time;
    let mut size_left = most.size;
    let mut found: Vec<Found> = Vec::new();
    for path in &paths {
        let stem = path.file_stem().and_then(|stem| stem.to_str());
        let name = path.file_name().and_then(|name| name.to_str());
        let Some((key, name)) = stem.zip(name) else {
            continue;
        };
        let rel = format!("{FOLDER}/{name}");
        let bytes = project_files::refuse_way_out(root, path).and_then(|()| {
            bytes_of(path, most.size).map_err(|e| format!("could not read {}: {e}", path.display()))
        });
        // A file that is not run for a limit has its digest too, or a project with many
        // overlays could not write its own.
        let (digest, stamp, mut ran) = match bytes {
            // Not run: there is no file to run, and a pipe would never answer.
            Ok(_) if !path.is_file() => (None, None, Err(format!("{rel} is not a file"))),
            Ok(bytes) => {
                let text = bytes.map(|bytes| plain(&bytes));
                let ran = if found.len() >= most.files {
                    let files = most.files;
                    Err(format!("{rel} was not run, only the first {files} are"))
                } else {
                    contents(root, &rel, ends, most.time)
                };
                (
                    text.as_deref().map(tile_look::hash),
                    text.as_deref().and_then(|text| stamp_of(key, text)),
                    ran,
                )
            }
            Err(e) => (None, None, Err(e)),
        };
        let size = match &ran {
            Ok(contents) => serde_json::to_vec(contents).map_or(usize::MAX, |json| json.len()),
            Err(e) => e.len(),
        };
        match size_left.checked_sub(size) {
            Some(left) => size_left = left,
            None => {
                let size = most.size;
                ran = Err(format!(
                    "{rel} was left out, all the files can hold {size} bytes between them"
                ));
            }
        }
        let (overlay, error) = match ran {
            Ok(overlay) => (Some(overlay), None),
            Err(e) => (None, Some(e)),
        };
        found.push(Found {
            key: key.to_string(),
            digest,
            stamp,
            overlay,
            error,
        });
    }
    Ok(found)
}

/// Run the file at `rel` in a VM of its own, so that one which uses up the limits
/// does not stop the next. The time is that of all the files, which ends at `ends`.
fn contents(root: &Path, rel: &str, ends: Instant, time: Duration) -> Result<Contents, String> {
    let too_late = || {
        let time = time.as_secs();
        format!("{rel} was left out, running the files took more than {time} seconds")
    };
    let left = ends.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(too_late());
    }
    let lua = SpringLua::new(root).map_err(|e| format!("could not start the Lua VM: {e}"))?;
    lua.set_time_limit(left);
    let value = lua.include_value(rel).map_err(|e| {
        if Instant::now() >= ends {
            too_late()
        } else {
            format!("could not run {rel}: {e}")
        }
    })?;
    if !value.is_object() && !value.is_array() {
        return Err(format!("{rel} does not return a table"));
    }
    let text = |from: &Value, name: &str| Some(from.get(name)?.as_str()?.to_string());
    let number = |from: &Value, name: &str| from.get(name)?.as_f64().filter(|n| n.is_finite());
    let point = |entry: &Value| {
        Some(FoundPoint {
            x: number(entry, "x")?,
            z: number(entry, "z")?,
            value: number(entry, "value"),
            feature: text(entry, "feature"),
            heading: number(entry, "heading"),
        })
    };
    Ok(Contents {
        name: text(&value, "name"),
        description: text(&value, "description"),
        value_name: text(&value, "valueName"),
        points: value
            .get("points")
            .map(|points| entries(points).into_iter().filter_map(point).collect())
            .unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use std::fs;

    fn at(x: f64, z: f64) -> Point {
        Point {
            x,
            z,
            ..Point::default()
        }
    }

    fn overlay(key: &str, points: Vec<Point>) -> Overlay {
        Overlay {
            id: key.into(),
            key: key.into(),
            points,
            ..Overlay::default()
        }
    }

    fn put(root: &Path, key: &str, text: &str) {
        fs::create_dir_all(root.join(FOLDER)).unwrap();
        fs::write(root.join(file_of(key)), text).unwrap();
    }

    fn on(root: &Path, key: &str) -> Option<String> {
        fs::read_to_string(root.join(file_of(key))).ok()
    }

    /// The digest of a file that is there.
    fn digest(root: &Path, key: &str) -> String {
        digest_of(&fs::read(root.join(file_of(key))).unwrap())
    }

    /// The overlay with the digest of the file it replaces.
    fn over(root: &Path, overlay: Overlay) -> Overlay {
        let replaces = Some(digest(root, &overlay.key));
        Overlay {
            replaces,
            ..overlay
        }
    }

    fn removal(key: &str, digest: &str) -> Removal {
        Removal {
            key: key.into(),
            digest: digest.into(),
        }
    }

    /// The files of these keys as they are, to be removed.
    fn remove(root: &Path, keys: &[&str]) -> Vec<Removal> {
        keys.iter()
            .map(|key| removal(key, &digest(root, key)))
            .collect()
    }

    fn point() -> Vec<Point> {
        vec![at(1.0, 2.0)]
    }

    fn whys(out: &Written) -> Vec<Why> {
        out.skipped.iter().map(|one| one.why).collect()
    }

    fn found(root: &Path, key: &str) -> Found {
        let files = read(root).unwrap();
        files.into_iter().find(|one| one.key == key).unwrap()
    }

    #[test]
    fn the_file_is_written_as_the_ticket_shows_it() {
        let root = temp_dir("overlays");
        let seep = |x, value, feature: &str, rot| Point {
            x,
            z: 2048.0,
            rot,
            value: Some(value),
            feature: Some(feature.into()),
        };
        let oil = Overlay {
            name: Some("Oil".into()),
            description: Some("Build derricks here".into()),
            value_name: Some("Barrels".into()),
            ..overlay(
                "oil",
                vec![
                    seep(1024.4, 150.0, "oilseep_medium", 90.0),
                    seep(3071.6, 400.0, "oilseep_large", 0.0),
                ],
            )
        };
        let out = write(&root, "p-1", &[oil], &[]).unwrap();
        assert_eq!(out.written, ["mapconfig/overlays/oil.lua"]);
        assert!(out.skipped.is_empty());
        let body = [
            "return {",
            "\tkey = \"oil\",",
            "\tname = \"Oil\",",
            "\tdescription = \"Build derricks here\",",
            "\tvalueName = \"Barrels\",",
            "\tpoints = {",
            "\t\t{ x = 1024, z = 2048, value = 150, feature = \"oilseep_medium\", heading = 16384 },",
            "\t\t{ x = 3072, z = 2048, value = 400, feature = \"oilseep_large\", heading = 0 },",
            "\t},",
            "}",
            "",
        ];
        let body = body.join("\n");
        let whole = tile_look::hash(format!("oil\np-1\noil\n{body}").as_bytes());
        let second = format!("-- project=p-1 overlay=oil digest={whole}");
        assert_eq!(
            on(&root, "oil").unwrap(),
            [MARKER, &second, &body].join("\n")
        );
    }

    /// The match that `scripts/point-overlays-headless.sh` plays reads these files. If
    /// this fails, write them again and play it.
    #[test]
    fn the_fixtures_of_the_point_overlay_match_are_what_is_written() {
        let root = temp_dir("overlays");
        let feature = |x, z, name: &str, rot| Point {
            rot,
            feature: Some(name.into()),
            ..at(x, z)
        };
        let worth = |value, point| Point {
            value: Some(value),
            ..point
        };
        let oil = Overlay {
            name: Some("Oil".into()),
            description: Some("Where derricks stand".into()),
            value_name: Some("Barrels".into()),
            ..overlay(
                "oil",
                vec![
                    worth(2.5, feature(2560.0, 3584.0, "treetype0", 90.0)),
                    worth(-4.0, at(4608.0, 3328.0)),
                    feature(4353.0, 1027.0, "treetype1", 270.0),
                    feature(2560.0, 3840.0, "nosuchfeature", 0.0),
                    at(5120.0, 2304.0),
                ],
            )
        };
        let gas = overlay(
            "gas",
            vec![
                worth(0.125, feature(3328.0, 4864.0, "treetype0", 45.0)),
                feature(2816.0, 3840.0, "nosuchfeature", 0.0),
            ],
        );
        write(&root, "overlay-fixture", &[oil, gas], &[]).unwrap();
        macro_rules! fixture {
            ($name:literal) => {
                include_str!(concat!(
                    "../../tauri-plugin-coilbox-content/fixtures/point-overlays/map/",
                    "mapconfig/overlays/",
                    $name
                ))
            };
        }
        assert_eq!(on(&root, "oil").unwrap(), fixture!("oil.lua"));
        assert_eq!(on(&root, "gas").unwrap(), fixture!("gas.lua"));
    }

    #[test]
    fn what_there_is_none_of_is_left_out() {
        let point = Point {
            rot: 90.0,
            feature: Some(String::new()),
            ..at(-0.2, 5.0)
        };
        let named = Overlay {
            name: Some(String::new()),
            ..overlay("oil", vec![point])
        };
        assert_eq!(
            lua(&named, &points_of(&named)),
            "return {\n\tkey = \"oil\",\n\tpoints = {\n\t\t{ x = 0, z = 5 },\n\t},\n}\n"
        );
    }

    #[test]
    fn texts_cannot_end_their_string_or_add_lua() {
        let root = temp_dir("overlays");
        let nasty = [
            "a \"quote\" and a \\",
            "one\ntwo\r\nthree\rfour",
            "null \0 9 and \u{7f}",
            "]] --[[ ]==]",
            "\\\" }, error(\"ran\") --",
            "\", error(\"ran\"), \"",
            "Öl \u{2028} 石油",
        ];
        for bad in nasty {
            let some = || Some(bad.to_string());
            let point = Point {
                feature: some(),
                ..at(1.0, 2.0)
            };
            let one = Overlay {
                name: some(),
                description: some(),
                value_name: some(),
                ..overlay("oil", vec![point])
            };
            let one = match on(&root, "oil") {
                Some(_) => over(&root, one),
                None => one,
            };
            write(&root, "p", &[one], &[]).unwrap();
            let found = read(&root).unwrap().remove(0);
            assert_eq!(found.error, None, "{bad:?}");
            assert!(found.stamp.is_some(), "{bad:?}");
            assert_eq!(
                found.overlay,
                Some(Contents {
                    name: some(),
                    description: some(),
                    value_name: some(),
                    points: vec![FoundPoint {
                        x: 1.0,
                        z: 2.0,
                        value: None,
                        feature: some(),
                        heading: Some(0.0),
                    }],
                })
            );
        }
    }

    #[test]
    fn a_number_that_is_not_finite_does_not_reach_the_file() {
        let root = temp_dir("overlays");
        let infinite = Point {
            rot: f64::NAN,
            value: Some(f64::INFINITY),
            feature: Some("seep".into()),
            ..at(1.0, 2.0)
        };
        let points = vec![at(f64::NAN, 1.0), at(1.0, f64::NEG_INFINITY), infinite];
        write(&root, "p", &[overlay("oil", points)], &[]).unwrap();
        let text = on(&root, "oil").unwrap();
        assert!(
            text.contains(
                "points = {\n\t\t{ x = 1, z = 2, feature = \"seep\", heading = 0 },\n\t}"
            ),
            "{text}"
        );
        // With none left there is nothing to write, and the file is the page's to remove.
        let none = over(&root, overlay("oil", vec![at(f64::NAN, 1.0)]));
        let out = write(&root, "p", &[none], &[]).unwrap();
        assert_eq!(out, Written::default());
        assert_eq!(on(&root, "oil").unwrap(), text);
    }

    #[test]
    fn a_renamed_key_and_a_deleted_overlay_leave_no_file() {
        let root = temp_dir("overlays");
        let first = ["old", "deleted"].map(|key| overlay(key, point()));
        write(&root, "p", &first, &[]).unwrap();
        let gone = remove(&root, &["old", "deleted"]);
        let out = write(&root, "p", &[overlay("new", point())], &gone).unwrap();
        assert_eq!(out.removed, ["old", "deleted"].map(file_of));
        assert_eq!(out.written, [file_of("new")]);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);

        write(&root, "p", &[], &remove(&root, &["new"])).unwrap();
        assert!(!root.join("mapconfig").exists());
    }

    #[test]
    fn the_file_of_a_removed_key_that_an_overlay_has_stays() {
        let root = temp_dir("overlays");
        write(&root, "p", &[overlay("oil", point())], &[]).unwrap();
        let oil = [over(&root, overlay("oil", point()))];
        let out = write(&root, "p", &oil, &remove(&root, &["oil"])).unwrap();
        assert!(out.removed.is_empty());
        assert!(on(&root, "oil").is_some());
    }

    #[test]
    fn a_file_is_replaced_only_by_its_digest() {
        let root = temp_dir("overlays");
        let own = "return { points = { { x = 9, z = 9 } } }";
        for key in ["oil", "gas", "tar", "old"] {
            put(&root, key, own);
        }
        let overlays = [
            overlay("oil", point()),
            over(&root, overlay("gas", point())),
            Overlay {
                replaces: Some(digest_of(b"another")),
                ..overlay("tar", point())
            },
        ];
        // Nothing is removed when a file is not as the page read it.
        let out = write(&root, "p", &overlays, &remove(&root, &["old"])).unwrap();
        assert_eq!(out.written, [file_of("gas")]);
        assert!(out.removed.is_empty());
        let left = |index, key: &str| Skipped {
            index,
            key: key.into(),
            why: Why::Changed,
        };
        assert_eq!(out.skipped, [left(0, "oil"), left(2, "tar")]);
        for key in ["oil", "tar", "old"] {
            assert_eq!(on(&root, key).unwrap(), own);
        }
        assert!(on(&root, "gas").unwrap().starts_with(MARKER));
    }

    #[test]
    fn a_file_that_is_to_be_replaced_can_be_gone() {
        let root = temp_dir("overlays");
        put(&root, "oil", "return {}");
        let oil = over(&root, overlay("oil", point()));
        fs::remove_file(root.join(file_of("oil"))).unwrap();
        let out = write(&root, "p", &[oil], &[]).unwrap();
        assert_eq!(out.written, [file_of("oil")]);
    }

    #[test]
    fn a_file_is_removed_only_by_its_digest() {
        let root = temp_dir("overlays");
        put(&root, "oil", "return {}");
        put(&root, "gas", "return {}");
        let gone = [
            removal("oil", &digest_of(b"another")),
            removal("gas", &digest(&root, "gas")),
            removal("tar", &digest_of(b"none")),
        ];
        let out = write(&root, "p", &[], &gone).unwrap();
        assert_eq!(out.removed, [file_of("gas")]);
        assert_eq!(on(&root, "oil").unwrap(), "return {}");
    }

    #[test]
    fn a_write_that_does_not_work_removes_nothing() {
        let root = temp_dir("overlays");
        write(&root, "p", &[overlay("oil", point())], &[]).unwrap();
        // A folder where the new file goes.
        fs::create_dir(root.join(file_of("gas"))).unwrap();
        let gone = remove(&root, &["oil"]);
        let out = write(&root, "p", &[overlay("gas", point())], &gone).unwrap();
        assert_eq!(whys(&out), [Why::Stuck]);
        assert!(on(&root, "oil").is_some());
    }

    /// Lists `oil`, which is not a file, and leaves it at a write.
    fn is_listed_and_left(root: &Path) {
        let oil = found(root, "oil");
        assert_eq!((oil.digest, oil.stamp, oil.overlay), (None, None, None));
        assert_eq!(
            oil.error.unwrap(),
            format!("{} is not a file", file_of("oil"))
        );
        let out = write(root, "p", &[overlay("oil", point())], &[]).unwrap();
        assert_eq!(whys(&out), [Why::Stuck]);
        assert!(out.written.is_empty());
    }

    #[test]
    fn a_folder_in_place_of_a_file_is_listed_and_left() {
        let root = temp_dir("overlays");
        let folder = root.join(file_of("oil"));
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("mine.txt"), "mine").unwrap();
        is_listed_and_left(&root);
        assert_eq!(fs::read_to_string(folder.join("mine.txt")).unwrap(), "mine");
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_leads_nowhere_is_listed_and_left() {
        let root = temp_dir("overlays");
        fs::create_dir_all(root.join(FOLDER)).unwrap();
        let target = root.join("nowhere.lua");
        std::os::unix::fs::symlink(&target, root.join(file_of("oil"))).unwrap();
        is_listed_and_left(&root);
        assert!(project_files::is_link(&root.join(file_of("oil"))));
        assert!(!target.exists());
    }

    #[test]
    fn a_written_file_says_where_it_is_from() {
        let root = temp_dir("overlays");
        let oil = Overlay {
            id: "o-1".into(),
            ..overlay("oil", point())
        };
        write(&root, "p-1", &[oil], &[]).unwrap();
        let first = found(&root, "oil");
        let stamp = Stamp {
            project: "p-1".into(),
            overlay: "o-1".into(),
        };
        assert_eq!(first.stamp, Some(stamp.clone()));
        assert_eq!(first.digest, Some(digest(&root, "oil")));

        // Git can change the line ends.
        let text = on(&root, "oil").unwrap();
        put(&root, "oil", &text.replace('\n', "\r\n"));
        let windows = found(&root, "oil");
        assert_eq!(windows.stamp, Some(stamp));
        assert_eq!(windows.digest, first.digest);
    }

    #[test]
    fn a_changed_file_has_no_stamp() {
        let root = temp_dir("overlays");
        write(&root, "p", &[overlay("oil", point())], &[]).unwrap();
        let text = on(&root, "oil").unwrap();
        let whole = found(&root, "oil").digest;
        let second = text.lines().nth(1).unwrap();
        for other in [
            text.replace("x = 1", "x = 3"),
            format!("{text}-- mine\n"),
            text.replace(&format!("{second}\n"), ""),
            text.trim_end().to_string(),
            text.replace("project=p", "project=q"),
            text.replace("overlay=oil", "overlay=gas"),
            format!("\n{text}"),
        ] {
            assert_ne!(other, text);
            put(&root, "oil", &other);
            let file = found(&root, "oil");
            assert_eq!(file.stamp, None, "{other}");
            assert!(file.digest.is_some() && file.digest != whole, "{other}");
        }
        // A copy that somebody made.
        put(&root, "oil_old", &text);
        let copy = found(&root, "oil_old");
        assert_eq!(copy.stamp, None);
        assert_eq!(copy.digest, whole);
    }

    #[test]
    fn two_files_that_do_not_run_have_their_own_digests() {
        let root = temp_dir("overlays");
        put(&root, "gas", "return {");
        put(&root, "oil", "return { ");
        let [gas, oil] = ["gas", "oil"].map(|key| found(&root, key));
        assert!(gas.overlay.is_none() && oil.overlay.is_none());
        assert!(gas.digest.is_some() && oil.digest.is_some());
        assert_ne!(gas.digest, oil.digest);
    }

    #[test]
    fn a_bad_id_does_not_reach_a_file() {
        let root = temp_dir("overlays");
        let long = "a".repeat(215);
        for bad in ["", "a\nb", "a b", "A", long.as_str()] {
            let oil = Overlay {
                id: bad.into(),
                ..overlay("oil", point())
            };
            let out = write(&root, "p", &[oil], &[]).unwrap();
            assert_eq!(whys(&out), [Why::BadId], "{bad:?}");
            let sound = [overlay("oil", point())];
            assert!(write(&root, bad, &sound, &[]).is_err(), "{bad:?}");
        }
        assert!(!root.join("mapconfig").exists());
        for good in ["a", "_", "0d9b-4f", &long[..214]] {
            assert!(good_id(good), "{good}");
        }
    }

    const BAD: [&str; 20] = [
        "",
        "Oil",
        "1oil",
        "_oil",
        "oil field",
        "oil.lua",
        "../../mapinfo",
        "..\\mapinfo",
        "/etc/oil",
        "c:oil",
        "oil\0",
        "oil\n",
        "öl",
        "con",
        "prn",
        "aux",
        "nul",
        "com1",
        "com9",
        "lpt5",
    ];

    #[test]
    fn a_key_has_the_page_s_rule() {
        for bad in BAD {
            assert!(!good_key(bad), "{bad:?}");
        }
        for good in ["oil", "o", "oil_2", "com", "com0", "com10", "lpt", "cont"] {
            assert!(good_key(good), "{good}");
        }
    }

    #[test]
    fn a_key_can_be_as_long_as_its_file_can_be_written() {
        let root = temp_dir("overlays");
        let [longest, longer] = [214, 215].map(|length| "a".repeat(length));
        // What the file is called while it is written, at its longest.
        let partial = format!(".{longest}.lua.{}.{}.tmp", u32::MAX, u64::MAX);
        assert_eq!(partial.len(), 255);
        let both = [&longest, &longer].map(|key| overlay(key, vec![at(1.0, 2.0)]));
        let out = write(&root, "p", &both, &[removal(&longer, "")]).unwrap();
        assert_eq!(out.written, [file_of(&longest)]);
        assert_eq!(out.skipped.len(), 1);
        assert_eq!(out.skipped[0].why, Why::BadKey);
        // One that no file name can hold does not fail the write either.
        let gone = [
            removal(&"a".repeat(300), ""),
            removal(&longest, &digest(&root, &longest)),
        ];
        write(&root, "p", &[], &gone).unwrap();
        assert!(!root.join("mapconfig").exists());
    }

    #[test]
    fn overlays_with_bad_and_repeated_keys_are_passed_over_and_named() {
        let root = temp_dir("overlays");
        let map = root.join("map");
        fs::create_dir_all(map.join(FOLDER)).unwrap();
        // Where "../../mapinfo" and "../../../outside" lead from the folder.
        let mark = format!("{MARKER}\n");
        let targets = [map.join("mapinfo.lua"), root.join("outside.lua")];
        for file in &targets {
            fs::write(file, &mark).unwrap();
        }
        let mut overlays: Vec<_> = BAD
            .iter()
            .map(|key| overlay(key, vec![at(1.0, 2.0)]))
            .collect();
        overlays.push(overlay("oil", vec![at(3.0, 4.0)]));
        overlays.push(overlay("oil", vec![at(5.0, 6.0)]));
        for one in &mut overlays {
            one.replaces = Some(digest_of(mark.as_bytes()));
        }
        let mut removed = BAD.to_vec();
        removed.push("../../../outside");
        let removed: Vec<_> = removed
            .iter()
            .map(|key| removal(key, &digest_of(mark.as_bytes())))
            .collect();
        let out = write(&map, "p", &overlays, &removed).unwrap();
        assert_eq!(out.written, [file_of("oil")]);
        assert!(out.removed.is_empty());
        let skipped: Vec<_> = out
            .skipped
            .iter()
            .map(|s| (s.index, s.key.as_str(), s.why))
            .collect();
        let mut expected: Vec<_> = BAD
            .iter()
            .enumerate()
            .map(|(index, key)| (index, *key, Why::BadKey))
            .collect();
        expected.push((BAD.len() + 1, "oil", Why::Repeated));
        assert_eq!(skipped, expected);
        assert!(on(&map, "oil").unwrap().contains("x = 3"));
        assert_eq!(fs::read_dir(map.join(FOLDER)).unwrap().count(), 1);
        for file in targets {
            assert_eq!(fs::read_to_string(file).unwrap(), mark);
        }
    }

    #[test]
    fn a_map_with_only_overlays_gets_nothing_that_places_features() {
        let root = temp_dir("overlays");
        let seep = Point {
            feature: Some("seep".into()),
            ..at(1.0, 2.0)
        };
        write(&root, "p", &[overlay("oil", vec![seep])], &[]).unwrap();
        assert!(!root.join("LuaGaia").exists());
        assert!(!root.join(crate::placer::SET).exists());
    }

    #[test]
    fn one_file_that_does_not_run_does_not_fail_the_others() {
        let root = temp_dir("overlays");
        assert!(read(&root).unwrap().is_empty());
        put(&root, "broken", "return {");
        put(&root, "endless", "while true do end");
        put(&root, "number", "return 5");
        put(
            &root,
            "oil",
            "return { name = 7, points = { { x = 2 * 8, z = 1 }, { x = '3', z = 1 }, { z = 1 }, { x = 1 / 0, z = 1 } } }",
        );
        fs::write(root.join(FOLDER).join("notes.txt"), "mine").unwrap();
        let found = read(&root).unwrap();
        let named: Vec<_> = found.iter().map(|f| f.key.as_str()).collect();
        assert_eq!(named, ["broken", "endless", "number", "oil"]);
        for bad in &found[..3] {
            assert_eq!(bad.overlay, None);
            assert!(bad.error.as_ref().unwrap().contains(&file_of(&bad.key)));
        }
        assert_eq!(found[3].error, None);
        assert_eq!(found[3].stamp, None);
        assert_eq!(
            serde_json::to_value(&found[3].overlay).unwrap(),
            serde_json::json!({ "points": [{ "x": 16.0, "z": 1.0 }] })
        );
    }

    /// 20 files of 500 points with every field.
    fn real_sized(root: &Path) {
        let point = |i: usize| Point {
            rot: 90.0,
            value: Some(i as f64 + 0.5),
            feature: Some("oilseep_medium".into()),
            ..at(8.0 * i as f64, 8192.0)
        };
        let overlays: Vec<_> = (0..20)
            .map(|n| Overlay {
                name: Some("Oil".into()),
                description: Some("Build derricks here".into()),
                value_name: Some("Barrels".into()),
                ..overlay(&format!("oil_{n}"), (0..500).map(point).collect())
            })
            .collect();
        write(root, "p", &overlays, &[]).unwrap();
    }

    #[test]
    fn a_real_sized_folder_is_within_the_limits() {
        let root = temp_dir("overlays");
        real_sized(&root);
        let found = read(&root).unwrap();
        assert_eq!(found.len(), 20);
        for file in found {
            assert_eq!(file.error, None);
            assert_eq!(file.overlay.unwrap().points.len(), 500);
        }
    }

    /// The error of each file of a read held to `most`, by key.
    fn errors(root: &Path, most: Most) -> Vec<(String, Option<String>)> {
        let found = read_within(root, most).unwrap();
        assert!(found
            .iter()
            .all(|f| f.overlay.is_some() != f.error.is_some()));
        found.into_iter().map(|f| (f.key, f.error)).collect()
    }

    #[test]
    fn files_over_the_number_are_named_and_not_run() {
        let root = temp_dir("overlays");
        let all = ["a", "b", "c"].map(|key| overlay(key, point()));
        write(&root, "p", &all, &[]).unwrap();
        let most = Most { files: 2, ..MOST };
        // The digest and the stamp are those of a file that was run.
        let known = |most| -> Vec<_> {
            let files = read_within(&root, most).unwrap();
            files.into_iter().map(|f| (f.digest, f.stamp)).collect()
        };
        assert!(known(most).iter().all(|(_, stamp)| stamp.is_some()));
        assert_eq!(known(most), known(MOST));
        let found = errors(&root, most);
        assert_eq!((&found[0].1, &found[1].1), (&None, &None));
        assert!(found[2].1.as_ref().unwrap().contains("only the first 2"));
    }

    #[test]
    fn the_files_share_one_time_limit() {
        let root = temp_dir("overlays");
        put(&root, "a", "return {}");
        put(&root, "b", "while true do end");
        put(&root, "c", "return {}");
        let time = Duration::from_millis(50);
        let found = errors(&root, Most { time, ..MOST });
        for (_, error) in &found[1..] {
            assert!(error.as_ref().unwrap().contains("running the files took"));
        }
    }

    #[test]
    fn the_files_share_one_size_limit() {
        let root = temp_dir("overlays");
        let text = "return { name = string.rep('a', 600) }";
        for key in ["a", "b"] {
            put(&root, key, text);
        }
        // An error counts too.
        put(&root, "c", "error(string.rep('a', 600))");
        put(&root, "d", "return {}");
        let found = errors(&root, Most { size: 1000, ..MOST });
        assert_eq!((&found[0].1, &found[3].1), (&None, &None));
        for (_, error) in &found[1..3] {
            assert!(error.as_ref().unwrap().contains("1000 bytes"));
        }
    }

    #[test]
    fn a_file_that_is_too_large_has_no_digest() {
        let root = temp_dir("overlays");
        put(&root, "oil", "return {}");
        let path = root.join(file_of("oil"));
        assert!(bytes_of(&path, 9).unwrap().is_some());
        assert_eq!(bytes_of(&path, 8).unwrap(), None);
        let small = Most { size: 8, ..MOST };
        let file = read_within(&root, small).unwrap().remove(0);
        assert_eq!((file.digest, file.stamp), (None, None));
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_is_refused_also_when_it_stays_in_the_map() {
        let root = temp_dir("overlays");
        let layout = crate::metal_layout::LAYOUT_FILE;
        let text = format!("{MARKER}\nreturn {{}}\n");
        fs::create_dir(root.join("mapconfig")).unwrap();
        fs::write(root.join(layout), &text).unwrap();
        std::os::unix::fs::symlink(root.join("mapconfig"), root.join(FOLDER)).unwrap();
        let key = "map_metal_layout";
        let error = write(&root, "p", &[], &remove(&root, &[key])).unwrap_err();
        assert!(error.contains("is a link"), "{error}");
        let new = overlay(key, point());
        for one in [new.clone(), over(&root, new)] {
            assert!(write(&root, "p", &[one], &[]).is_err());
        }
        assert_eq!(fs::read_to_string(root.join(layout)).unwrap(), text);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_or_folder_outside_the_map_is_not_run() {
        use crate::project_files::links::Outside;
        let root = temp_dir("overlays");
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        put(&root, "gas", "return {}");
        outside.link(&root, &[&file_of("oil")]);
        let found = read(&root).unwrap();
        assert_eq!(found[0].error, None);
        assert!(found[0].digest.is_some());
        assert_eq!(found[1].key, "oil");
        assert_eq!((&found[1].digest, &found[1].stamp), (&None, &None));
        assert_eq!(found[1].overlay, None);
        assert!(found[1].error.as_ref().unwrap().contains("leads out"));

        fs::remove_dir_all(root.join(FOLDER)).unwrap();
        outside.link_folder(&root, FOLDER);
        assert!(read(&root).unwrap_err().contains("leads out"));
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_left_and_nothing_is_done_in_a_linked_folder() {
        use crate::project_files::links::Outside;
        let root = temp_dir("overlays");
        let text = format!("{MARKER}\nreturn {{}}\n");
        let outside = Outside::holding(&text);
        let file = file_of("oil");
        outside.link(&root, &[&file]);
        let theirs = digest_of(text.as_bytes());
        let new = overlay("oil", point());
        let both = [
            new.clone(),
            Overlay {
                replaces: Some(theirs.clone()),
                ..new
            },
        ];
        for oil in &both {
            let out = write(&root, "p", std::slice::from_ref(oil), &[]).unwrap();
            assert_eq!(whys(&out), [Why::Stuck]);
        }
        let gone = [removal("oil", &theirs)];
        assert_eq!(write(&root, "p", &[], &gone).unwrap(), Written::default());
        assert!(project_files::is_link(&root.join(&file)));

        // Also one to a file of the map's own, which has no digest.
        put(&root, "gas", &text);
        fs::remove_file(root.join(&file)).unwrap();
        std::os::unix::fs::symlink(root.join(file_of("gas")), root.join(&file)).unwrap();
        assert_eq!(found(&root, "oil").digest, None);

        fs::remove_dir_all(root.join(FOLDER)).unwrap();
        outside.link_folder(&root, FOLDER);
        for oil in &both {
            assert!(write(&root, "p", std::slice::from_ref(oil), &[]).is_err());
        }
        assert!(write(&root, "p", &[], &gone).is_err());
        outside.is_untouched();
    }
}
