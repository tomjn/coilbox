//! Unpacking a downloadable package from a zip file.
//!
//! A zip comes from a stranger. [`unpack`] caps the unpacked size and the number
//! of entries, refuses links and paths that leave the folder, and counts the
//! bytes it reads rather than the size the zip declares. The caller says what
//! the package is with a [`Package`], and owns the folder it is unpacked into.

use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

/// The most a zip may unpack to. This is a reasoned ceiling, not a measurement:
/// it was sized for a hand-made conquest map, when the only one that existed was
/// the sample, whose images are about a kilobyte each. A map folder holds three
/// images (picture, provinces, heightmap). A 4096 by 4096 image is 64 MiB as raw
/// RGBA, and its PNG is smaller than that, so three images fit in 192 MiB. The
/// rest is left for glTF models, which the manifest reserves a key for. Revisit
/// once authors have made maps.
/// `RAW_CAP` in the unitsync worker's `archive.rs` is the same number, for one
/// file of a map a game carries. Change both together.
pub const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;

/// The most entries a zip may hold, counting the ones that are skipped. A guess
/// with no map to measure: a map folder is a manifest, three images and some
/// models, and macOS adds a hidden twin for each file. It bounds the work spent
/// walking a hostile archive before any byte is written.
pub const MAX_ENTRIES: usize = 1024;

/// The limits one unpack runs under. Importers use [`Limits::DEFAULT`], and
/// tests pass small ones.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_entries: usize,
}

impl Limits {
    pub const DEFAULT: Limits = Limits {
        max_bytes: MAX_UNPACKED_BYTES,
        max_entries: MAX_ENTRIES,
    };
}

/// The kind of package a zip should hold.
#[derive(Clone, Copy, Debug)]
pub struct Package<'a> {
    /// What the player calls it, such as "map". Used in error messages.
    pub noun: &'a str,
    /// The file that must sit at the top level, or inside a single top folder.
    pub manifest: &'a str,
    /// The file types to keep, in lower case and without the dot. Anything else
    /// is skipped, so list no type the package has no use for.
    pub extensions: &'a [&'a str],
}

/// The check `coilbox_portable::is_safe_rel` makes, copied because that crate
/// depends on Tauri.
fn is_safe_rel(rel: &Path) -> bool {
    rel.components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
        && !rel.as_os_str().is_empty()
}

/// The safe relative path of a zip entry, or an error naming why it is refused.
/// `enclosed_name` already refuses a path that climbs out, but it accepts
/// `a/../b`, so the raw name is checked as well.
fn entry_path(raw: &str, enclosed: Option<PathBuf>, noun: &str) -> Result<PathBuf, String> {
    let refuse = |why: &str| Err(format!("The zip holds \"{raw}\", which {why}."));
    if raw.starts_with('/') || raw.starts_with('\\') {
        return refuse("is an absolute path");
    }
    if raw.chars().any(|c| c == '\\' || c == ':' || c.is_control()) {
        return refuse("has a character a file name cannot use");
    }
    if raw.split('/').any(|part| part == "..") {
        return refuse(&format!("points outside the {noun} folder"));
    }
    match enclosed {
        Some(path) if is_safe_rel(&path) => Ok(path),
        _ => refuse(&format!("points outside the {noun} folder")),
    }
}

/// True for an entry that is left out without refusing the zip: anything under
/// `__MACOSX`, any hidden file or folder, and any file type the package does not use.
fn is_skipped(path: &Path, extensions: &[&str]) -> bool {
    let hidden = path.components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        name.starts_with('.') || name == "__MACOSX"
    });
    let allowed = path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .is_some_and(|e| extensions.contains(&e.as_str()));
    hidden || !allowed
}

/// Unpack the zip at `zip_path` into `dest`, which must exist and be empty.
/// A single top folder holding the manifest is left out of the unpacked paths.
///
/// Returns how many entries were skipped: hidden files and unknown file types.
///
/// # Errors
///
/// Returns a message for the player when the zip is refused or cannot be read
/// or written. `dest` may then hold files, and the caller removes it.
pub fn unpack(
    zip_path: &Path,
    dest: &Path,
    package: &Package<'_>,
    limits: Limits,
) -> Result<usize, String> {
    let noun = package.noun;
    let file = File::open(zip_path).map_err(|e| format!("Could not open the zip file: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("This is not a zip file: {e}"))?;
    if archive.len() > limits.max_entries {
        return Err(format!(
            "The zip holds {} entries, and a {noun} may hold {} at most.",
            archive.len(),
            limits.max_entries
        ));
    }

    // First pass, names only: refuse the whole zip before writing anything.
    let mut kept: Vec<(usize, PathBuf)> = Vec::new();
    let mut skipped = 0;
    for index in 0..archive.len() {
        let entry = archive
            .by_index(index)
            .map_err(|e| format!("Could not read the zip file: {e}"))?;
        let raw = entry
            .name()
            .map_err(|e| format!("Could not read the zip file: {e}"))?
            .into_owned();
        if entry.is_symlink() {
            return Err(format!(
                "The zip holds \"{raw}\", which is a link to another file. A {noun} may hold only files."
            ));
        }
        let path = entry_path(&raw, entry.enclosed_name(), noun)?;
        if entry.is_dir() {
            continue;
        }
        if is_skipped(&path, package.extensions) {
            skipped += 1;
        } else {
            kept.push((index, path));
        }
    }

    // The manifest sits at the top level, or every file sits in one top folder.
    let manifest = Path::new(package.manifest);
    let prefix: PathBuf = if kept.iter().any(|(_, p)| p == manifest) {
        PathBuf::new()
    } else {
        let top = kept
            .first()
            .and_then(|(_, p)| p.components().next())
            .map(|c| PathBuf::from(c.as_os_str()));
        match top {
            Some(top)
                if kept.iter().all(|(_, p)| p.starts_with(&top))
                    && kept.iter().any(|(_, p)| *p == top.join(manifest)) =>
            {
                top
            }
            _ => {
                return Err(format!(
                    "The zip has no {} at its top level or inside a single folder.",
                    package.manifest
                ))
            }
        }
    };

    // Second pass: write, counting real bytes. The size a zip declares for an
    // entry is the archive's own claim, so it is never used.
    let mut remaining = limits.max_bytes;
    let mut buf = vec![0u8; 64 * 1024];
    for (index, path) in kept {
        let rel = path
            .strip_prefix(&prefix)
            .map_err(|_| "Could not read the zip file.".to_string())?;
        let target = dest.join(rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not unpack the zip file: {e}"))?;
        }
        let mut entry = archive
            .by_index(index)
            .map_err(|e| format!("Could not read the zip file: {e}"))?;
        // `create_new` refuses a second entry with the same name.
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|e| format!("Could not unpack \"{}\": {e}", rel.display()))?;
        loop {
            let n = entry
                .read(&mut buf)
                .map_err(|e| format!("Could not read \"{}\" from the zip: {e}", rel.display()))?;
            if n == 0 {
                break;
            }
            if n as u64 > remaining {
                return Err(format!(
                    "The zip unpacks to more than {} MB, which is larger than a {noun} may be.",
                    limits.max_bytes / (1024 * 1024)
                ));
            }
            remaining -= n as u64;
            out.write_all(&buf[..n])
                .map_err(|e| format!("Could not unpack \"{}\": {e}", rel.display()))?;
        }
    }
    Ok(skipped)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use zip::write::SimpleFileOptions;

    const SKIN: Package = Package {
        noun: "skin",
        manifest: "skin.json",
        extensions: &["json", "css", "png"],
    };

    const SMALL: Limits = Limits {
        max_bytes: 64 * 1024,
        max_entries: 16,
    };

    /// The folder a test writes its zip to, and the empty one it unpacks into.
    struct Dirs {
        _tmp: tempfile::TempDir,
        zips: PathBuf,
        dest: PathBuf,
    }

    fn dirs() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        let zips = tmp.path().join("zips");
        let dest = tmp.path().join("data/dest");
        std::fs::create_dir_all(&zips).unwrap();
        std::fs::create_dir_all(&dest).unwrap();
        Dirs {
            _tmp: tmp,
            zips,
            dest,
        }
    }

    /// A zip of `(name, bytes)` entries written to `dir/package.zip`.
    fn zip_of(dir: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        let path = dir.join("package.zip");
        std::fs::write(&path, writer.finish().unwrap().into_inner()).unwrap();
        path
    }

    fn run(d: &Dirs, zip: &Path) -> Result<usize, String> {
        unpack(zip, &d.dest, &SKIN, SMALL)
    }

    /// True when nothing at all was written to `dest`.
    fn nothing_written(d: &Dirs) -> bool {
        std::fs::read_dir(&d.dest).unwrap().next().is_none()
    }

    #[test]
    fn unpacks_a_zip_with_its_files_at_the_top_level() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("skin.json", b"{}"), ("art/a.PNG", b"png")]);
        assert_eq!(run(&d, &zip), Ok(0));
        assert_eq!(std::fs::read(d.dest.join("skin.json")).unwrap(), b"{}");
        assert_eq!(std::fs::read(d.dest.join("art/a.PNG")).unwrap(), b"png");
    }

    #[test]
    fn drops_a_single_top_folder_and_skips_what_is_not_allowed() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("My Skin/skin.json", b"{}"),
                ("My Skin/main.css", b"a{}"),
                // What macOS adds when it zips a folder, and a stray file type.
                ("__MACOSX/My Skin/._skin.json", b"x"),
                ("My Skin/.DS_Store", b"x"),
                ("My Skin/run.sh", b"x"),
            ],
        );
        assert_eq!(run(&d, &zip), Ok(3));
        assert!(d.dest.join("skin.json").exists());
        assert!(d.dest.join("main.css").exists());
        assert!(!d.dest.join("run.sh").exists());
        assert!(!d.dest.join("My Skin").exists());
    }

    #[test]
    fn refuses_a_zip_with_no_manifest() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("a/p.png", b"png"), ("b/skin.json", b"{}")]);
        let err = run(&d, &zip).unwrap_err();
        assert!(err.contains("no skin.json"), "{err}");
        assert!(nothing_written(&d));
    }

    #[test]
    fn refuses_a_path_that_climbs_out() {
        let d = dirs();
        for name in ["../escape.png", "art/../../escape.png", "a/../b.png"] {
            let zip = zip_of(&d.zips, &[("skin.json", b"{}"), (name, b"png")]);
            let err = run(&d, &zip).unwrap_err();
            assert!(err.contains("outside the skin folder"), "{name}: {err}");
            assert!(nothing_written(&d), "{name}");
        }
    }

    #[test]
    fn refuses_an_absolute_path() {
        let d = dirs();
        let outside = d.zips.join("escape.png");
        for name in [
            outside.to_str().unwrap(),
            "/escape.png",
            "\\escape.png",
            "C:\\escape.png",
            "C:/escape.png",
        ] {
            let zip = zip_of(&d.zips, &[("skin.json", b"{}"), (name, b"png")]);
            assert!(run(&d, &zip).is_err(), "{name}");
            assert!(nothing_written(&d), "{name}");
            assert!(!outside.exists(), "{name}");
        }
    }

    #[test]
    fn refuses_a_symlink_entry() {
        let d = dirs();
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        writer
            .start_file("skin.json", SimpleFileOptions::default())
            .unwrap();
        writer.write_all(b"{}").unwrap();
        writer
            .add_symlink("p.png", "/etc/passwd", SimpleFileOptions::default())
            .unwrap();
        let zip = d.zips.join("package.zip");
        std::fs::write(&zip, writer.finish().unwrap().into_inner()).unwrap();

        let err = run(&d, &zip).unwrap_err();
        assert!(err.contains("link to another file"), "{err}");
        assert!(nothing_written(&d));
    }

    #[test]
    fn refuses_a_zip_over_the_size_cap() {
        let d = dirs();
        let big = vec![0u8; SMALL.max_bytes as usize + 1];
        let zip = zip_of(&d.zips, &[("skin.json", b"{}"), ("p.png", &big)]);
        let err = run(&d, &zip).unwrap_err();
        assert!(err.contains("larger than a skin may be"), "{err}");
    }

    /// Overwrite every copy of an entry's declared unpacked size. The size sits
    /// 22 bytes into a local header and 24 bytes into a central one.
    fn declare_size(zip: &mut [u8], real: u32, claimed: u32) -> usize {
        let mut patched = 0;
        for (signature, offset) in [(b"PK\x03\x04", 22), (b"PK\x01\x02", 24)] {
            for at in 0..zip.len().saturating_sub(offset + 4) {
                if &zip[at..at + 4] == signature
                    && zip[at + offset..at + offset + 4] == real.to_le_bytes()
                {
                    zip[at + offset..at + offset + 4].copy_from_slice(&claimed.to_le_bytes());
                    patched += 1;
                }
            }
        }
        patched
    }

    #[test]
    fn enforces_the_size_cap_on_a_zip_that_lies_about_its_size() {
        let d = dirs();
        // Zeros deflate to almost nothing, so the zip is tiny and unpacks big.
        let real = 4 * SMALL.max_bytes as u32;
        let big = vec![0u8; real as usize];
        let zip = zip_of(&d.zips, &[("skin.json", b"{}"), ("p.png", &big)]);
        let mut bytes = std::fs::read(&zip).unwrap();
        assert_eq!(declare_size(&mut bytes, real, 10), 2);
        std::fs::write(&zip, bytes).unwrap();

        // The zip now claims the picture is 10 bytes.
        let mut archive = zip::ZipArchive::new(File::open(&zip).unwrap()).unwrap();
        assert_eq!(archive.by_name("p.png").unwrap().size(), 10);

        // zip 9 stops reading at the declared size, so the lie is caught
        // before the cap counts the real bytes.
        let err = run(&d, &zip).unwrap_err();
        assert!(
            err.contains("larger than its declared uncompressed size"),
            "{err}"
        );
    }

    #[test]
    fn refuses_a_zip_with_too_many_entries() {
        let d = dirs();
        let names: Vec<String> = (0..SMALL.max_entries).map(|i| format!("{i}.png")).collect();
        let mut entries: Vec<(&str, &[u8])> = vec![("skin.json", b"{}")];
        entries.extend(names.iter().map(|n| (n.as_str(), b"x".as_slice())));
        let zip = zip_of(&d.zips, &entries);
        let err = run(&d, &zip).unwrap_err();
        assert!(err.contains("entries"), "{err}");
        assert!(nothing_written(&d));
    }

    #[test]
    fn refuses_a_file_that_is_not_a_zip() {
        let d = dirs();
        let zip = d.zips.join("package.zip");
        std::fs::write(&zip, b"not a zip").unwrap();
        let err = run(&d, &zip).unwrap_err();
        assert!(err.contains("not a zip file"), "{err}");
        assert!(nothing_written(&d));
    }
}
