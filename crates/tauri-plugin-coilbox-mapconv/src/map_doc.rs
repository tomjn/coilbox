//! `coilbox-map.json`, the file in a map project's folder that holds what an
//! author places on the map: metal spots, start boxes and features. The shape
//! of the text is the frontend's (`src/mapconv/mapDoc.ts`). This module only
//! moves it on and off the disk.

use std::path::{Path, PathBuf};

use crate::archive::archive_root;
use crate::project_files;

/// The file's name inside the project folder.
pub const FILE_NAME: &str = "coilbox-map.json";

fn path_in(folder: &Path) -> PathBuf {
    folder.join(FILE_NAME)
}

/// The file's text, or `None` when the project has none yet.
pub fn read(folder: &Path) -> Result<Option<String>, String> {
    let path = path_in(folder);
    // The next save would otherwise copy the outside file into the map.
    project_files::refuse_way_out(archive_root(folder), &path)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("could not read {}: {e}", path.display())),
    }
}

/// Replace the file with `text`. The text goes to a file beside it first and is
/// renamed over the real one, so a crash mid write leaves the old file whole.
/// Refused when the folder is in a read only content folder or the bundle.
pub fn write(folder: &Path, text: &str) -> Result<PathBuf, String> {
    coilbox_portable::refuse_read_only(folder)?;
    let path = path_in(folder);
    project_files::write(archive_root(folder), &path, text)?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-map-doc-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_written_document_reads_back_the_same() {
        let dir = temp_dir("round-trip");
        let text = "{\n  \"version\": 1,\n  \"metalSpots\": [{ \"x\": 512, \"z\": 256, \"metal\": 2 }]\n}\n";
        let path = write(&dir, text).unwrap();
        assert_eq!(path, dir.join(FILE_NAME));
        assert_eq!(read(&dir).unwrap().as_deref(), Some(text));
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            1,
            "the temporary file is renamed away"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_second_write_replaces_the_first() {
        let dir = temp_dir("replace");
        write(&dir, "{\"version\":1}").unwrap();
        write(&dir, "{\"version\":2}").unwrap();
        assert_eq!(read(&dir).unwrap().as_deref(), Some("{\"version\":2}"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_with_no_file_reads_as_none() {
        let dir = temp_dir("missing");
        assert_eq!(read(&dir).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_only_folder_refuses_the_write() {
        let dir = temp_dir("read-only");
        coilbox_portable::set_read_only_roots(vec![dir.clone()]);
        let result = write(&dir, "{}");
        // New project does not suggest it either. Checked here because the list of
        // read only folders is shared by the tests of a process.
        let can = crate::can_make_project(&dir);
        coilbox_portable::set_read_only_roots(Vec::new());
        assert!(!can);
        let err = result.unwrap_err();
        assert!(err.contains("read only"), "{err}");
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            0,
            "nothing was written"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_that_is_not_there_fails_the_write() {
        let dir = temp_dir("no-folder").join("gone");
        let err = write(&dir, "{}").unwrap_err();
        assert!(err.contains("could not write"), "{err}");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_replaced_and_a_linked_maps_folder_is_refused() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("links");
        let outside = Outside::new();
        outside.link(&dir, &[FILE_NAME, "coilbox-map.json.tmp"]);
        write(&dir, "{}").unwrap();
        outside.is_replaced(&dir, &[FILE_NAME]);
        outside.link(&dir, &[FILE_NAME]);
        assert!(read(&dir).unwrap_err().contains("is a link"));
        outside.link_folder(&dir, "maps");
        assert!(write(&dir.join("maps"), "{}").is_err());
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
