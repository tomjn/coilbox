//! Reads the player's own copy of a game. Neither game is in the repo, so these
//! are ignored unless asked for.

use std::sync::Mutex;
use std::thread;

use coilbox_ta::{Archive, Gaf, Game, Ground, Install, Map, Palette, Picture, Section};

fn install(variable: &str) -> Option<Install> {
    let Some(root) = std::env::var_os(variable) else {
        eprintln!("{variable} is not set, so there is nothing to read.");
        return None;
    };
    let install = Install::open(root).unwrap();
    for skipped in install.skipped() {
        eprintln!("skipped {}: {}", skipped.name, skipped.reason);
    }
    Some(install)
}

/// Runs `check` on every file with this extension, and returns how many. The
/// work is shared between threads, because an unoptimised build is slow.
fn check_all(
    archive: &Archive,
    extension: &str,
    check: impl Fn(&str, Vec<u8>) -> Result<(), String> + Sync,
) -> usize {
    let paths: Vec<_> = archive
        .entries()
        .iter()
        .map(|entry| entry.path())
        .filter(|path| path.to_ascii_lowercase().ends_with(extension))
        .collect();
    let queue = Mutex::new(paths.iter());
    let failed = Mutex::new(Vec::new());
    thread::scope(|scope| {
        for _ in 0..thread::available_parallelism().map_or(1, usize::from) {
            scope.spawn(|| loop {
                let Some(path) = queue.lock().unwrap().next() else {
                    break;
                };
                let result = archive
                    .read(path)
                    .map_err(|error| error.to_string())
                    .and_then(|bytes| check(path, bytes.unwrap()));
                if let Err(error) = result {
                    failed.lock().unwrap().push(format!("{path}: {error}"));
                }
            });
        }
    });
    let failed = failed.into_inner().unwrap();
    assert!(failed.is_empty(), "{}", failed.join("\n"));
    paths.len()
}

/// The largest file has to fit the size limit, which came from these installs.
fn assert_nothing_is_too_large(name: &str, archive: &Archive) {
    let largest = archive.entries().iter().max_by_key(|entry| entry.size());
    if let Some(largest) = largest {
        let (path, size) = (largest.path(), largest.size());
        eprintln!("{name}: the largest file is {path}, {size} bytes");
        archive.read(path).unwrap();
    }
}

fn check_ota(_: &str, bytes: Vec<u8>) -> Result<(), String> {
    let (text, _) = coilbox_tdf::decode(&bytes);
    coilbox_tdf::parse(&text)
        .map(|_| ())
        .map_err(|error| format!("{error:?}"))
}

/// Decodes every frame of every sequence.
fn check_gaf(_: &str, bytes: Vec<u8>) -> Result<(), String> {
    let gaf = Gaf::read(bytes).map_err(|error| error.to_string())?;
    for sequence in gaf.sequences() {
        for number in 0..sequence.frames {
            gaf.frame(sequence, number)
                .map_err(|error| format!("{} {number}: {error}", sequence.name))?;
        }
    }
    Ok(())
}

#[test]
#[ignore = "needs COILBOX_TA_INSTALL set to a Total Annihilation folder"]
fn reads_a_total_annihilation_install() {
    let Some(install) = install("COILBOX_TA_INSTALL") else {
        return;
    };
    assert_eq!(install.game(), Game::TotalAnnihilation);
    let palette = install.read("palettes/palette.pal").unwrap().unwrap();
    assert_eq!(Palette::read(&palette).unwrap().0[255], [255; 3]);

    let (mut maps, mut otas) = (0, 0);
    for (name, archive) in install.archives() {
        assert_nothing_is_too_large(name, archive);
        let in_archive = check_all(archive, ".tnt", |_, bytes| {
            let map = Map::read(&bytes).map_err(|error| error.to_string())?;
            match map.ground {
                Ground::Tiles(_) => Ok(()),
                Ground::Pictures(_) => Err("a TA map has no tiles".to_string()),
            }
        });
        let sections = check_all(archive, ".sct", |_, bytes| {
            Section::read(&bytes)
                .map(|_| ())
                .map_err(|error| error.to_string())
        });
        otas += check_all(archive, ".ota", check_ota);
        let gafs = check_all(archive, ".gaf", check_gaf);
        eprintln!("{name}: {in_archive} maps, {sections} sections, {gafs} animation files");
        if name.eq_ignore_ascii_case("worlds.hpi") {
            assert_eq!(sections, 689);
        }
        maps += in_archive;
    }
    eprintln!("{maps} maps and {otas} .ota files in all");
    assert!(maps > 0, "the install has no maps");
}

#[test]
#[ignore = "needs COILBOX_TAK_INSTALL set to a TA: Kingdoms folder"]
fn reads_a_kingdoms_install() {
    let Some(install) = install("COILBOX_TAK_INSTALL") else {
        return;
    };
    assert_eq!(install.game(), Game::Kingdoms);
    let missions: Vec<_> = install
        .mission_archives()
        .unwrap()
        .into_iter()
        .map(|path| {
            let archive = Archive::open(&path).unwrap();
            (path.display().to_string(), archive)
        })
        .collect();
    let archives = install.archives().chain(
        missions
            .iter()
            .map(|(name, archive)| (name.as_str(), archive)),
    );

    let mut maps = 0;
    for (name, archive) in archives {
        assert_nothing_is_too_large(name, archive);
        let in_archive = check_all(archive, ".tnt", |_, bytes| {
            let map = Map::read(&bytes).map_err(|error| error.to_string())?;
            let Ground::Pictures(ground) = map.ground else {
                return Err("a TA:K map has no pictures".to_string());
            };
            let mut paths: Vec<_> = ground.cells.iter().map(|cell| cell.path()).collect();
            paths.sort();
            paths.dedup();
            for path in paths {
                if install.read(&path).map_err(|e| e.to_string())?.is_none() {
                    return Err(format!("{path} is missing"));
                }
            }
            Ok(())
        });
        let pictures = check_all(archive, ".jpg", |_, bytes| {
            Picture::read(&bytes)
                .map(|_| ())
                .map_err(|error| error.to_string())
        });
        check_all(archive, ".ota", check_ota);
        eprintln!("{name}: {in_archive} maps, {pictures} pictures");
        maps += in_archive;
    }
    assert!(maps > 0, "the install has no maps");
}
