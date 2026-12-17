//! Copies a packed map into a content root's `maps/` folder.
//!
//! The engine caches an archive by its name, so a changed map under a name that
//! is already installed confuses it. An archive with the same name is therefore
//! never replaced unless the caller says so.
//!
//! Test play also names the archives it installed itself. One of those is
//! removed when the same map arrives in the other format.

use std::path::{Path, PathBuf};

#[derive(Debug, PartialEq)]
pub enum Outcome {
    /// The archive is in `maps/`. `replaced` is true when it took the place of
    /// one with the same name.
    Installed { path: PathBuf, replaced: bool },
    /// An archive with this name is already installed and `replace` was not set.
    Exists { path: PathBuf },
}

/// Copy `archive`, an `.sdz` or `.sd7`, into `<root>/maps/`.
pub fn install_map(
    archive: &Path,
    root: &Path,
    replace: bool,
    own: &[PathBuf],
) -> Result<Outcome, String> {
    if !archive.is_file() {
        return Err(format!(
            "{} is not there. Package the map first.",
            archive.display()
        ));
    }
    let not_one = || format!("{} is not an .sdz or .sd7 archive", archive.display());
    let file_name = archive
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(not_one)?;
    let (stem, ext) = file_name.rsplit_once('.').ok_or_else(not_one)?;
    let ext = ext.to_ascii_lowercase();
    if ext != "sdz" && ext != "sd7" {
        return Err(not_one());
    }

    let maps = root.join("maps");
    std::fs::create_dir_all(&maps)
        .map_err(|e| format!("could not create {}: {e}", maps.display()))?;
    let dest = maps.join(file_name);

    // The engine reads three kinds of map archive, and any of them under this
    // name is the same archive to its cache.
    let mut superseded = None;
    for kind in ["sdz", "sd7", "sdd"] {
        let other = format!("{stem}.{kind}");
        let path = maps.join(&other);
        if kind == ext || !path.exists() {
            continue;
        }
        if kind != "sdd" && own.contains(&path) {
            superseded = Some(path);
            continue;
        }
        return Err(format!(
            "{} is already installed as {other}. Remove it or package the map under another name.",
            maps.display()
        ));
    }
    let remove_superseded = || match &superseded {
        Some(old) => std::fs::remove_file(old)
            .map_err(|e| format!("could not remove {}: {e}", old.display())),
        None => Ok(()),
    };

    // The mapper's output folder can be the maps folder itself.
    if let (Ok(a), Ok(b)) = (archive.canonicalize(), dest.canonicalize()) {
        if a == b {
            remove_superseded()?;
            return Ok(Outcome::Installed {
                path: dest,
                replaced: false,
            });
        }
    }
    let exists = dest.exists();
    if exists && !replace {
        return Ok(Outcome::Exists { path: dest });
    }

    let tmp = maps.join(format!("{file_name}.tmp"));
    std::fs::copy(archive, &tmp).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("could not copy to {}: {e}", tmp.display())
    })?;
    remove_superseded()
        .and_then(|()| {
            std::fs::rename(&tmp, &dest)
                .map_err(|e| format!("could not install {}: {e}", dest.display()))
        })
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&tmp);
        })?;
    Ok(Outcome::Installed {
        path: dest,
        replaced: exists || superseded.is_some(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-install-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sdz(dir: &Path, bytes: &[u8]) -> PathBuf {
        let p = dir.join("mymap.sdz");
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn a_new_map_is_copied_into_maps() {
        let dir = temp_dir("new");
        let root = dir.join("root");
        let out = install_map(&sdz(&dir, b"one"), &root, false, &[]).unwrap();
        let dest = root.join("maps/mymap.sdz");
        assert_eq!(
            out,
            Outcome::Installed {
                path: dest.clone(),
                replaced: false
            }
        );
        assert_eq!(std::fs::read(dest).unwrap(), b"one");
        assert!(!root.join("maps/mymap.sdz.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_already_installed_is_left_alone_until_replace_is_set() {
        let dir = temp_dir("exists");
        let root = dir.join("root");
        install_map(&sdz(&dir, b"one"), &root, false, &[]).unwrap();

        let src = sdz(&dir, b"two");
        let out = install_map(&src, &root, false, &[]).unwrap();
        assert_eq!(
            out,
            Outcome::Exists {
                path: root.join("maps/mymap.sdz")
            }
        );
        assert_eq!(std::fs::read(root.join("maps/mymap.sdz")).unwrap(), b"one");

        let out = install_map(&src, &root, true, &[]).unwrap();
        assert_eq!(
            out,
            Outcome::Installed {
                path: root.join("maps/mymap.sdz"),
                replaced: true
            }
        );
        assert_eq!(std::fs::read(root.join("maps/mymap.sdz")).unwrap(), b"two");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_same_name_as_another_archive_kind_is_refused_even_with_replace() {
        let dir = temp_dir("kind");
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("maps/mymap.sdd")).unwrap();
        let err = install_map(&sdz(&dir, b"one"), &root, true, &[]).unwrap_err();
        assert!(err.contains("mymap.sdd"), "{err}");
        assert!(!root.join("maps/mymap.sdz").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_archive_already_in_maps_is_not_copied_onto_itself() {
        let dir = temp_dir("self");
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("maps")).unwrap();
        let src = sdz(&root.join("maps"), b"one");
        let out = install_map(&src, &root, false, &[]).unwrap();
        assert!(matches!(
            out,
            Outcome::Installed {
                replaced: false,
                ..
            }
        ));
        assert_eq!(std::fs::read(&src).unwrap(), b"one");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_archive_in_maps_beside_another_kind_of_the_same_name_is_refused() {
        let dir = temp_dir("selfkind");
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("maps/mymap.sdd")).unwrap();
        let src = sdz(&root.join("maps"), b"one");
        assert!(install_map(&src, &root, false, &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_or_wrong_kind_of_file_is_an_error() {
        let dir = temp_dir("bad");
        let root = dir.join("root");
        assert!(install_map(&dir.join("none.sdz"), &root, false, &[]).is_err());
        let txt = dir.join("mymap.txt");
        std::fs::write(&txt, b"x").unwrap();
        assert!(install_map(&txt, &root, false, &[]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_sd7_and_an_sdz_of_one_name_are_never_both_installed() {
        for (first, second) in [("sdz", "sd7"), ("sd7", "sdz")] {
            let dir = temp_dir(&format!("pair-{second}"));
            let root = dir.join("root");
            for ext in [first, second] {
                std::fs::write(dir.join(format!("mymap.{ext}")), b"one").unwrap();
            }
            install_map(&dir.join(format!("mymap.{first}")), &root, false, &[]).unwrap();
            let err =
                install_map(&dir.join(format!("mymap.{second}")), &root, true, &[]).unwrap_err();
            assert!(err.contains(&format!("mymap.{first}")), "{err}");
            assert!(!root.join(format!("maps/mymap.{second}")).exists());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn its_own_archive_in_the_other_format_is_replaced() {
        for (first, second) in [("sdz", "sd7"), ("sd7", "sdz")] {
            let dir = temp_dir(&format!("own-{second}"));
            let root = dir.join("root");
            for ext in [first, second] {
                std::fs::write(dir.join(format!("mymap.{ext}")), ext).unwrap();
            }
            install_map(&dir.join(format!("mymap.{first}")), &root, false, &[]).unwrap();
            let old = root.join(format!("maps/mymap.{first}"));
            let new = root.join(format!("maps/mymap.{second}"));
            let src = dir.join(format!("mymap.{second}"));
            let out = install_map(&src, &root, false, std::slice::from_ref(&old)).unwrap();
            assert_eq!(
                out,
                Outcome::Installed {
                    path: new.clone(),
                    replaced: true
                }
            );
            assert_eq!(std::fs::read_to_string(new).unwrap(), second);
            assert!(!old.exists());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn its_own_archive_stays_when_an_unpacked_map_of_the_name_is_refused() {
        let dir = temp_dir("own-sdd");
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("maps/mymap.sdd")).unwrap();
        let old = root.join("maps/mymap.sd7");
        std::fs::write(&old, b"old").unwrap();
        let own = [old.clone()];
        assert!(install_map(&sdz(&dir, b"one"), &root, true, &own).is_err());
        assert!(old.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packaging_into_maps_removes_its_own_archive_in_the_other_format() {
        let dir = temp_dir("own-self");
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("maps")).unwrap();
        let old = root.join("maps/mymap.sd7");
        std::fs::write(&old, b"old").unwrap();
        let src = sdz(&root.join("maps"), b"one");
        install_map(&src, &root, false, std::slice::from_ref(&old)).unwrap();
        assert!(src.exists());
        assert!(!old.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
