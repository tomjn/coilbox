//! Removes the ground pictures of earlier versions from a project (issue #7428). Those wrote one
//! for each kind of thing on the ground, and nothing reads them since `ground_pass.rs` draws all
//! in one.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::resize::Named;
use crate::{ground_pass, project_files};

/// The ground with the marks on it. Earlier versions left no record of it, so [`note_marked`]
/// writes one.
const MARKED: (&str, &str) = ("coilbox-texture.png", "coilbox-texture.json");

/// The pictures that have a record beside them, with that.
const RECORDED: [(&str, &str); 5] = [
    ("coilbox-materials-ground.png", "coilbox-materials.json"),
    ("coilbox-tiles-ground.png", "coilbox-tiles.json"),
    ("coilbox-sea-ground.png", "coilbox-sea.json"),
    ("coilbox-patches-ground.png", "coilbox-patches.json"),
    MARKED,
];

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

/// All that a record of [`note_marked`] says.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Noted {
    written: String,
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

/// Notes the picture with the marks on it in the project in `folder` as one that coilbox wrote,
/// where a map with marks is about to be compiled. Earlier versions wrote over it then, whatever
/// it was. [`clean`] deletes it, because only that is told what other projects name.
///
/// It does nothing once `ground_pass.rs` has drawn here, because a picture that came later is
/// the author's. It does nothing either where the record's name is taken by a file that is not
/// one, which is the author's too.
///
/// # Errors
///
/// Says why the record cannot be written.
pub fn note_marked(folder: &Path) -> Result<(), String> {
    let (picture, record) = MARKED;
    let path = folder.join(picture);
    let is_file = path.symlink_metadata().is_ok_and(|found| found.is_file());
    if !is_file || folder.join(ground_pass::RECORD_FILE).exists() {
        return Ok(());
    }
    let record = folder.join(record);
    if record.symlink_metadata().is_ok() {
        let bytes = std::fs::read(&record).unwrap_or_default();
        if serde_json::from_slice::<Noted>(&bytes).is_err() {
            return Ok(());
        }
    }
    let written = ground_pass::stamp(&path)?;
    let json = serde_json::to_string(&Noted { written }).map_err(|e| e.to_string())?;
    project_files::write(archive_root(folder), &record, json)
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
        assert_eq!(clean(&folder, &named).unwrap().len(), 10);
        assert_eq!(left(&folder), ["coilbox-ground.png", "texture.png"]);
        assert!(clean(&folder, &named).unwrap().is_empty());
    }

    /// Compiling one project knows nothing of what another one uses.
    #[test]
    fn the_picture_with_the_marks_is_noted_by_a_compile_and_goes_when_no_project_names_it() {
        let folder = temp_dir("old-ground-marked");
        let (picture, record) = MARKED;
        note_marked(&folder).unwrap();
        assert!(left(&folder).is_empty(), "there is nothing to note");
        std::fs::write(folder.join(picture), "marked").unwrap();
        clean(&folder, &[]).unwrap();
        assert_eq!(left(&folder), [picture], "nothing says whose it is");

        note_marked(&folder).unwrap();
        assert_eq!(left(&folder), [record, picture]);
        let of_another = folder.join(picture).to_string_lossy().into_owned();
        assert!(clean(&folder, &[of_another]).unwrap().is_empty());
        assert_eq!(left(&folder), [record, picture]);
        assert_eq!(clean(&folder, &[]).unwrap(), [picture, record]);

        // One that came after the ground was drawn in one go is the author's.
        std::fs::write(folder.join(ground_pass::RECORD_FILE), "{}").unwrap();
        std::fs::write(folder.join(picture), "the author's").unwrap();
        note_marked(&folder).unwrap();
        clean(&folder, &[]).unwrap();
        assert_eq!(left(&folder), [ground_pass::RECORD_FILE, picture]);
    }

    #[test]
    fn a_file_of_the_authors_with_the_name_of_the_record_stays() {
        let (picture, record) = MARKED;
        for theirs in [
            r#"{ "size": 512 }"#,
            r#"{ "written": "by me", "size": 512 }"#,
            "not JSON",
            "",
        ] {
            let folder = temp_dir("old-ground-record");
            std::fs::write(folder.join(picture), "marked").unwrap();
            std::fs::write(folder.join(record), theirs).unwrap();
            note_marked(&folder).unwrap();
            clean(&folder, &[]).unwrap();
            let left = std::fs::read_to_string(folder.join(record)).unwrap();
            assert_eq!(left, theirs);
            assert!(folder.join(picture).is_file());
        }
        // Our own is written again for a picture that has changed since.
        let folder = temp_dir("old-ground-record");
        std::fs::write(folder.join(picture), "marked").unwrap();
        note_marked(&folder).unwrap();
        std::fs::write(folder.join(picture), "marked by an earlier version").unwrap();
        note_marked(&folder).unwrap();
        assert_eq!(clean(&folder, &[]).unwrap(), [picture, record]);
    }

    /// An author can have carried on from what coilbox wrote, or have given their own ground one
    /// of these names.
    #[test]
    fn an_authors_own_ground_with_one_of_the_names_stays() {
        for (name, _) in RECORDED {
            // The settings have a whole path, and the project's document a part of one.
            let folder = project();
            let whole = folder.join(name).to_string_lossy().into_owned();
            clean(&folder, &[whole]).unwrap();
            assert!(folder.join(name).is_file(), "{name} was named and is gone");
            assert_eq!(left(&folder).len(), 4);

            let folder = project();
            let doc = json!({ "version": 1, "picture": name });
            std::fs::write(folder.join(crate::map_doc::FILE_NAME), doc.to_string()).unwrap();
            clean(&folder, &[]).unwrap();
            assert!(folder.join(name).is_file(), "{name} was named and is gone");
        }
        // Without a record that knows it, nothing says that coilbox wrote it.
        for (picture, record) in RECORDED {
            let folder = project();
            // Two writes can have the same time, so this is not as long as any of the names.
            let theirs = "painted over by the author of the map";
            std::fs::write(folder.join(picture), theirs).unwrap();
            clean(&folder, &[]).unwrap();
            assert!(folder.join(picture).is_file(), "{picture}");
            let folder = project();
            std::fs::remove_file(folder.join(record)).unwrap();
            clean(&folder, &[]).unwrap();
            assert!(folder.join(picture).is_file(), "{picture}");
        }
    }

    #[test]
    fn the_page_is_told_of_every_file_that_went() {
        let folder = project();
        let removed = crate::clean_ground(&folder, &[], &[]).unwrap();
        assert_eq!(removed.len(), 10);
        for (picture, record) in RECORDED {
            for name in [picture, record] {
                let path = folder.join(name);
                assert!(!path.exists());
                assert!(removed.contains(&path.to_string_lossy().into_owned()));
            }
        }
    }

    #[test]
    fn nothing_goes_where_the_project_cannot_be_read() {
        let folder = project();
        let before = left(&folder).len();
        std::fs::write(folder.join(crate::map_doc::FILE_NAME), "{").unwrap();
        assert!(clean(&folder, &[]).is_err());
        assert_eq!(left(&folder).len(), before + 1);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_with_the_name_stays() {
        let folder = temp_dir("old-ground-link");
        let theirs = temp_dir("old-ground-outside").join("theirs.png");
        std::fs::write(&theirs, "not yours").unwrap();
        let (picture, record) = MARKED;
        std::os::unix::fs::symlink(&theirs, folder.join(picture)).unwrap();
        note_marked(&folder).unwrap();
        assert!(!folder.join(record).exists());
        let written = json!({ "written": crate::file_stamp(&theirs) });
        std::fs::write(folder.join(record), written.to_string()).unwrap();
        clean(&folder, &[]).unwrap();
        assert!(folder.join(picture).is_symlink());
        assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "not yours");
    }
}
