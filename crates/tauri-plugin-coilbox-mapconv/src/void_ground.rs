//! The lines of `mapinfo.lua` for a map that hangs in space (issue #7506). Without `voidGround` the
//! engine draws the holes of the ground as ground. With a `water.planeColor` it paints the lower half
//! of the sky in that colour, which is the half that one sees past a ship.
//!
//! [`RECORD_FILE`] is there for as long as the map has such holes. It says what was changed, so that
//! an author's own line stays and one that was taken out comes back.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::luapatch::{Key, Mode, Val};
use crate::mapinfo::{self, MapAppearance};
use crate::mapinfo_write::{patch, Edit};
use crate::{placer, project_files};

/// Beside the `.smf`.
pub(crate) const RECORD_FILE: &str = "coilbox-void-ground.json";

#[derive(Debug, Default, Clone, PartialEq, Deserialize, Serialize)]
pub(crate) struct Record {
    /// Whether `voidGround` is coilbox's.
    ours: bool,
    /// The `water.planeColor` that was there.
    plane: Option<[f32; 3]>,
}

fn path(names: &[&str]) -> Vec<Key> {
    names.iter().map(|name| Key::Name((*name).into())).collect()
}

fn read(dir: &Path) -> Option<Record> {
    let bytes = std::fs::read(dir.join(RECORD_FILE)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn save(dir: &Path, record: Option<&Record>) -> Result<(), String> {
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

/// `src` for a map that `has` holes or has none, and what is coilbox's in it then. `before` is what
/// was.
fn put_in(root: &Path, src: &str, has: bool, before: &Record) -> Result<(String, Record), String> {
    let now = mapinfo::eval_appearance(root, src).unwrap_or_else(|| mapinfo::parse_appearance(src));
    let MapAppearance {
        void_ground,
        water_plane_color: plane,
        ..
    } = now;
    let mut edits = Vec::new();
    let (ground, water) = (path(&["voidGround"]), path(&["water", "planeColor"]));
    let is_ours = before.ours && void_ground == Some(true);
    let mut after = Record::default();
    if has {
        after = Record {
            ours: is_ours || void_ground.is_none(),
            plane: plane.or(before.plane),
        };
        if void_ground.is_none() {
            edits.push(Edit::Put {
                path: ground,
                val: Val::Bool(true),
                mode: Mode::Set,
            });
        }
        if plane.is_some() {
            edits.push(Edit::Remove { path: water });
        }
    } else {
        if is_ours {
            edits.push(Edit::Remove { path: ground });
        }
        if let (None, Some(colour)) = (plane, before.plane) {
            // As it was written, and not with the rest of a longer number.
            let parts = colour.map(|part| part.to_string().parse().unwrap_or_default());
            edits.push(Edit::Put {
                path: water,
                val: Val::Array(parts.to_vec()),
                mode: Mode::Set,
            });
        }
    }
    Ok((patch(src, &edits)?, after))
}

/// `src`, the next `mapinfo.lua` of the map compiled in `dir`, with the lines that its ground needs,
/// and what [`written`] has to be given. Its text came from a file in `root`, which can be another
/// folder.
pub(crate) fn named(
    root: &Path,
    dir: &Path,
    src: String,
) -> Result<(String, Option<Record>), String> {
    let own = read(dir);
    // A file that starts from that of another folder has what was coilbox's there.
    let from = if root == dir { own.clone() } else { read(root) };
    if own.is_none() && from.is_none() {
        return Ok((src, None));
    }
    let before = from.unwrap_or_default();
    let (src, after) = put_in(root, &src, own.is_some(), &before)?;
    Ok((src, own.map(|_| after)))
}

/// Keeps what [`named`] changed, once its text is in the file.
pub(crate) fn written(dir: &Path, record: Option<&Record>) -> Result<(), String> {
    save(dir, record)
}

/// Says whether the map that is compiled in `dir` has holes, and writes that in the `mapinfo.lua`
/// that is there.
///
/// # Errors
///
/// Says what cannot be written.
pub(crate) fn note(dir: &Path, has: bool) -> Result<(), String> {
    let before = read(dir);
    if !has && before.is_none() {
        return Ok(());
    }
    let before = before.unwrap_or_default();
    let file = dir.join("mapinfo.lua");
    let root = archive_root(dir);
    project_files::refuse_way_out(root, &file)?;
    let mut after = before.clone();
    if let Some(src) = placer::read_text(&file)? {
        let text;
        (text, after) = put_in(dir, &src, has, &before)?;
        if text != src {
            project_files::write(root, &file, &text)?;
        }
    }
    save(dir, has.then_some(&after))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;

    fn see(dir: &Path) -> MapAppearance {
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        mapinfo::eval_appearance(dir, &src).unwrap()
    }

    fn start(tag: &str, src: &str) -> std::path::PathBuf {
        let dir = temp_dir(tag);
        std::fs::write(dir.join("mapinfo.lua"), src).unwrap();
        dir
    }

    #[test]
    fn the_lines_come_with_the_holes_and_go_with_them() {
        let src = "return { name = 'x', water = { planeColor = { 0.1, 0.4, 0 }, damage = 3 } }";
        let dir = start("void-ground", src);
        note(&dir, true).unwrap();
        assert_eq!(see(&dir).void_ground, Some(true));
        assert_eq!(see(&dir).water_plane_color, None);
        let text = || std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        let before = text();
        note(&dir, true).unwrap();
        assert_eq!(text(), before);
        note(&dir, false).unwrap();
        assert_eq!(see(&dir).void_ground, None);
        assert_eq!(see(&dir).water_plane_color, Some([0.1, 0.4, 0.0]));
        assert!(text().contains("0.1, 0.4, 0"));
        assert!(!dir.join(RECORD_FILE).exists());
        // Nothing is done to a map that never had any.
        let before = text();
        note(&dir, false).unwrap();
        assert_eq!(text(), before);
    }

    #[test]
    fn an_authors_own_line_stays() {
        for own in [true, false] {
            let dir = start("void-own", &format!("return {{ voidGround = {own} }}"));
            note(&dir, true).unwrap();
            assert_eq!(see(&dir).void_ground, Some(own));
            note(&dir, false).unwrap();
            assert_eq!(see(&dir).void_ground, Some(own));
        }
    }

    #[test]
    fn a_new_file_gets_them_and_one_from_another_folder_loses_them() {
        let from = start(
            "void-from",
            "return { water = { planeColor = { 0, 1, 0 } } }",
        );
        note(&from, true).unwrap();
        let src = std::fs::read_to_string(from.join("mapinfo.lua")).unwrap();
        let to = temp_dir("void-to");
        let (after, record) = named(&from, &to, src.clone()).unwrap();
        let after = mapinfo::eval_appearance(&to, &after).unwrap();
        assert_eq!((after.void_ground, record), (None, None));
        assert_eq!(after.water_plane_color, Some([0.0, 1.0, 0.0]));

        note(&to, true).unwrap();
        let (after, record) = named(&to, &to, "return { name = 'x' }".into()).unwrap();
        assert!(after.contains("voidGround = true"));
        written(&to, record.as_ref()).unwrap();
        std::fs::write(to.join("mapinfo.lua"), after).unwrap();
        note(&to, false).unwrap();
        assert_eq!(see(&to).void_ground, None);
    }
}
