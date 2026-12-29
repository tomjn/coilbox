//! Removes the ground pictures of earlier versions from a project (issue #7428). Those wrote one
//! for each kind of thing on the ground, and nothing reads them since `ground_pass.rs` draws all
//! in one.

use std::path::Path;

use serde::Deserialize;

use crate::archive::archive_root;
use crate::project_files;
use crate::resize::Named;

/// The pictures that have a record beside them, with that.
const RECORDED: [(&str, &str); 4] = [
    ("coilbox-materials-ground.png", "coilbox-materials.json"),
    ("coilbox-tiles-ground.png", "coilbox-tiles.json"),
    ("coilbox-sea-ground.png", "coilbox-sea.json"),
    ("coilbox-patches-ground.png", "coilbox-patches.json"),
];

/// The ground with the marks on it, which had no record.
const MARKED: &str = "coilbox-texture.png";

/// What a record says of the files that it is for: the stamp of one, or of each.
#[derive(Deserialize)]
#[serde(untagged)]
enum Written {
    One(String),
    All(Vec<String>),
}

#[derive(Deserialize)]
struct Record {
    written: Written,
}

/// Deletes those pictures from the project in `folder`, with their records, and answers their
/// names. One stays where the project or a text in `named` names it, because an author can have
/// chosen it as their own ground, and where its record does not say that coilbox wrote it as it
/// is now.
///
/// # Errors
///
/// Deletes nothing where it cannot be read what is named.
pub fn clean(folder: &Path, named: &[String]) -> Result<Vec<String>, String> {
    let is_file = |name: &str| {
        let found = folder.join(name).symlink_metadata();
        found.is_ok_and(|found| found.is_file())
    };
    if !RECORDED.iter().any(|(_, record)| is_file(record)) {
        return Ok(Vec::new());
    }
    coilbox_portable::refuse_read_only(folder)?;
    let named = Named::read(folder, named)?;
    let root = archive_root(folder);
    let mut removed = Vec::new();
    let mut remove = |name: &str| {
        project_files::remove(root, &folder.join(name))?;
        removed.push(name.to_string());
        Ok::<_, String>(())
    };
    for (picture, record) in RECORDED.into_iter().filter(|(_, record)| is_file(record)) {
        let bytes = std::fs::read(folder.join(record)).unwrap_or_default();
        let Ok(Record { written }) = serde_json::from_slice(&bytes) else {
            continue;
        };
        if is_file(picture) {
            let path = folder.join(picture);
            let written = match written {
                Written::One(stamp) => vec![stamp],
                Written::All(stamps) => stamps,
            };
            let is_ours = crate::file_stamp(&path).is_some_and(|stamp| written.contains(&stamp));
            if !is_ours || named.has(&path) {
                continue;
            }
            remove(picture)?;
        }
        remove(record)?;
    }
    Ok(removed)
}

/// Deletes the picture with the marks on it from the project in `folder`, once a compile with
/// marks is drawn. Nothing says that coilbox wrote it, but earlier versions wrote over it here
/// whatever it was. It stays where the project or a text in `named` names it.
///
/// # Errors
///
/// Deletes nothing where it cannot be read what is named.
pub fn clean_marked(folder: &Path, named: &[String]) -> Result<(), String> {
    let path = folder.join(MARKED);
    let is_file = path.symlink_metadata().is_ok_and(|found| found.is_file());
    if is_file && !Named::read(folder, named)?.has(&path) {
        project_files::remove(archive_root(folder), &path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use serde_json::json;
    use std::path::PathBuf;

    /// A project that an earlier version compiled with everything on its ground.
    fn project() -> PathBuf {
        let folder = temp_dir("old-ground");
        std::fs::write(folder.join("texture.png"), "the author's").unwrap();
        for (picture, record) in RECORDED {
            std::fs::write(folder.join(picture), picture).unwrap();
            let stamp = crate::file_stamp(folder.join(picture)).unwrap();
            // Those with a heightmap too have two stamps.
            let written = match record {
                "coilbox-tiles.json" | "coilbox-patches.json" => json!([stamp, "1:2"]),
                _ => json!(stamp),
            };
            let record_of = json!({ "made_from": "{}", "written": written, "range": [0, 1] });
            std::fs::write(folder.join(record), record_of.to_string()).unwrap();
        }
        std::fs::write(folder.join(MARKED), "marked").unwrap();
        std::fs::write(folder.join("coilbox-ground.png"), "in use").unwrap();
        folder
    }

    fn left(folder: &Path) -> Vec<String> {
        let entries = std::fs::read_dir(folder).unwrap();
        let mut names: Vec<String> = entries
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn the_pictures_of_earlier_versions_go_and_all_else_stays() {
        let folder = project();
        let named = [folder.join("texture.png").to_string_lossy().into_owned()];
        assert_eq!(clean(&folder, &named).unwrap().len(), 8);
        // Nothing says yet whose this one is.
        assert_eq!(left(&folder), ["coilbox-ground.png", MARKED, "texture.png"]);
        assert!(clean(&folder, &named).unwrap().is_empty());
        clean_marked(&folder, &named).unwrap();
        assert_eq!(left(&folder), ["coilbox-ground.png", "texture.png"]);
    }

    /// An author can have carried on from what coilbox wrote, or have given their own ground one
    /// of these names.
    #[test]
    fn an_authors_own_ground_with_one_of_the_names_stays() {
        let pictures = RECORDED.map(|(picture, _)| picture);
        for name in pictures.into_iter().chain([MARKED]) {
            // The settings have a whole path, and the project's document a part of one.
            let folder = project();
            let whole = folder.join(name).to_string_lossy().into_owned();
            clean(&folder, std::slice::from_ref(&whole)).unwrap();
            clean_marked(&folder, &[whole]).unwrap();
            assert!(folder.join(name).is_file(), "{name} was named and is gone");
            assert_eq!(left(&folder).len(), if name == MARKED { 3 } else { 4 });

            let folder = project();
            let doc = json!({ "version": 1, "picture": name });
            std::fs::write(folder.join(crate::map_doc::FILE_NAME), doc.to_string()).unwrap();
            clean(&folder, &[]).unwrap();
            clean_marked(&folder, &[]).unwrap();
            assert!(folder.join(name).is_file(), "{name} was named and is gone");
        }
        // Without a record that knows it, nothing says that coilbox wrote it.
        for (picture, record) in RECORDED {
            let folder = project();
            std::fs::write(folder.join(picture), "painted over by the author").unwrap();
            clean(&folder, &[]).unwrap();
            assert!(folder.join(picture).is_file(), "{picture}");
            let folder = project();
            std::fs::remove_file(folder.join(record)).unwrap();
            clean(&folder, &[]).unwrap();
            assert!(folder.join(picture).is_file(), "{picture}");
        }
    }

    #[test]
    fn nothing_goes_where_the_project_cannot_be_read() {
        let folder = project();
        let before = left(&folder).len();
        std::fs::write(folder.join(crate::map_doc::FILE_NAME), "{").unwrap();
        assert!(clean(&folder, &[]).is_err() && clean_marked(&folder, &[]).is_err());
        assert_eq!(left(&folder).len(), before + 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_with_the_name_stays() {
        let folder = temp_dir("old-ground-link");
        let theirs = temp_dir("old-ground-outside").join("theirs.png");
        std::fs::write(&theirs, "not yours").unwrap();
        std::os::unix::fs::symlink(&theirs, folder.join(MARKED)).unwrap();
        clean_marked(&folder, &[]).unwrap();
        assert!(folder.join(MARKED).is_symlink());
        assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "not yours");
    }
}
