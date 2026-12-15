//! Starts a new mapping project: a folder named after the map, holding a copy of
//! the texture the map is painted with and an empty `maps/` folder to compile
//! into, ready for the Compile page.

use std::path::{Path, PathBuf};

#[derive(Debug, PartialEq)]
pub struct Created {
    pub folder: PathBuf,
    pub texture: PathBuf,
}

/// Make `<parent>/<name>/maps` and copy `texture` into `<parent>/<name>` as
/// `texture.<ext>`.
///
/// The folder must not exist yet, so a project is never started on top of
/// someone's files.
pub fn create_project(parent: &Path, name: &str, texture: &Path) -> Result<Created, String> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\']) {
        return Err(format!("{name:?} can't be used as a folder name"));
    }
    if !parent.is_dir() {
        return Err(format!("{} is not a folder", parent.display()));
    }
    if !texture.is_file() {
        return Err(format!("{} is not there", texture.display()));
    }
    let ext = texture
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .ok_or_else(|| format!("{} has no file extension", texture.display()))?;

    let folder = parent.join(name);
    if folder.exists() {
        return Err(format!(
            "{} already exists. Pick another name or folder.",
            folder.display()
        ));
    }
    // The project compiles into its own `maps/`, beside the map's other files.
    let maps = folder.join("maps");
    std::fs::create_dir_all(&maps)
        .map_err(|e| format!("could not create {}: {e}", maps.display()))?;
    let dest = folder.join(format!("texture.{ext}"));
    std::fs::copy(texture, &dest)
        .map_err(|e| format!("could not copy the texture into {}: {e}", folder.display()))?;
    Ok(Created {
        folder,
        texture: dest,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-project-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_project_is_a_folder_holding_the_texture() {
        let dir = temp_dir("new");
        let src = dir.join("Painted.PNG");
        std::fs::write(&src, b"pixels").unwrap();
        let made = create_project(&dir, " My Map ", &src).unwrap();
        assert_eq!(made.folder, dir.join("My Map"));
        assert_eq!(made.texture, dir.join("My Map/texture.png"));
        assert_eq!(std::fs::read(&made.texture).unwrap(), b"pixels");
    }

    #[test]
    fn a_project_has_a_maps_folder_to_compile_into() {
        let dir = temp_dir("maps");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        let made = create_project(&dir, "Mapped", &src).unwrap();
        assert!(made.folder.join("maps").is_dir());
    }

    #[test]
    fn an_existing_folder_is_left_alone() {
        let dir = temp_dir("exists");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        std::fs::create_dir(dir.join("taken")).unwrap();
        assert!(create_project(&dir, "taken", &src).is_err());
        assert!(!dir.join("taken/texture.png").exists());
    }

    #[test]
    fn a_name_cannot_reach_outside_the_parent() {
        let dir = temp_dir("names");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        for bad in ["", "  ", ".", "..", "a/b", "a\\b"] {
            assert!(create_project(&dir, bad, &src).is_err(), "{bad:?}");
        }
    }
}
