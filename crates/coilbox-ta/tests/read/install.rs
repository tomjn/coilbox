use std::fs;
use std::path::Path;

use crate::build::{file, kingdoms_archive, ta_archive, Node, Pack};
use coilbox_ta::{Error, Game, Install};

fn names(install: &Install) -> Vec<&str> {
    install.archives().map(|(name, _)| name).collect()
}

fn read(install: &Install, path: &str) -> String {
    String::from_utf8(install.read(path).unwrap().unwrap()).unwrap()
}

/// Puts an archive in `folder` whose `who.txt` holds the archive's name.
fn add(folder: &Path, name: &str, make: fn(&[Node]) -> Vec<u8>) {
    fs::write(folder.join(name), make(&[file("who.txt", name)])).unwrap();
}

fn kingdoms(nodes: &[Node]) -> Vec<u8> {
    kingdoms_archive(nodes, true)
}

#[test]
fn ta_order_is_loose_patch_ccx_ufo_hpi() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    let order = ["REV31.GP3", "a.ccx", "B.ccx", "a.ufo", "b.UFO", "a.hpi"];
    for name in order.iter().rev() {
        add(root, name, ta_archive);
    }

    let install = Install::open(root).unwrap();
    assert_eq!(install.game(), Game::TotalAnnihilation);
    assert_eq!(names(&install), order);

    // Take away the winner each time, and the next one answers.
    for name in order {
        assert_eq!(read(&Install::open(root).unwrap(), "who.txt"), name);
        fs::remove_file(root.join(name)).unwrap();
    }
    assert!(Install::open(root)
        .unwrap()
        .read("who.txt")
        .unwrap()
        .is_none());

    add(root, "REV31.GP3", ta_archive);
    fs::write(root.join("Who.TXT"), "loose").unwrap();
    assert_eq!(read(&Install::open(root).unwrap(), "who.txt"), "loose");
}

#[test]
fn kingdoms_order_lets_a_later_name_win() {
    let folder = tempfile::tempdir().unwrap();
    add(folder.path(), "data.hpi", kingdoms);
    add(folder.path(), "IPData.hpi", kingdoms);
    let install = Install::open(folder.path()).unwrap();
    assert_eq!(install.game(), Game::Kingdoms);
    assert_eq!(names(&install), ["IPData.hpi", "data.hpi"]);
    assert_eq!(read(&install, "who.txt"), "IPData.hpi");
}

/// Like [`add`], with `size` bytes of other data in the archive.
fn add_sized(folder: &Path, name: &str, size: usize, make: fn(&[Node]) -> Vec<u8>) {
    let nodes = [
        file("who.txt", name),
        Node::File("filler", vec![0; size], Pack::Stored),
    ];
    fs::write(folder.join(name), make(&nodes)).unwrap();
}

#[test]
fn stray_archives_from_the_other_game_do_not_change_which_game_it_is() {
    type Make = fn(&[Node]) -> Vec<u8>;
    let ta: Make = ta_archive;
    for (own, other, game) in [
        (kingdoms as Make, ta, Game::Kingdoms),
        (ta, kingdoms as Make, Game::TotalAnnihilation),
    ] {
        let folder = tempfile::tempdir().unwrap();
        add_sized(folder.path(), "data.hpi", 10_000, own);
        // Two of them, so counting archives would give the wrong answer.
        add(folder.path(), "stray.ufo", other);
        add(folder.path(), "zstray.hpi", other);
        let install = Install::open(folder.path()).unwrap();
        assert_eq!(install.game(), game);
        assert_eq!(names(&install), ["data.hpi"]);
        assert_eq!(read(&install, "who.txt"), "data.hpi");
        let skipped: Vec<_> = install.skipped().iter().map(|s| s.name.as_str()).collect();
        assert_eq!(skipped, ["stray.ufo", "zstray.hpi"]);
    }
}

#[test]
fn loose_file_over_the_limit_is_refused() {
    let folder = tempfile::tempdir().unwrap();
    // Setting the length takes no space on disk.
    let file = fs::File::create(folder.path().join("big.tnt")).unwrap();
    file.set_len((128 << 20) + 1).unwrap();
    let install = Install::open(folder.path()).unwrap();
    assert!(matches!(
        install.read("big.tnt"),
        Err(Error::TooLarge { .. })
    ));
}

#[test]
fn archives_the_game_ignores_are_skipped_with_a_reason() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    add_sized(root, "good.hpi", 10_000, ta_archive);
    add(root, "kingdoms.hpi", kingdoms);
    add(root, "other.gp3", ta_archive);
    fs::write(root.join("broken.ufo"), "nonsense").unwrap();
    let mut bytes = ta_archive(&[]);
    bytes.push(0);
    fs::write(root.join("trailer.ufo"), bytes).unwrap();
    fs::create_dir(root.join("Backup")).unwrap();
    add(&root.join("Backup"), "old.ccx", ta_archive);

    let install = Install::open(root).unwrap();
    assert_eq!(names(&install), ["good.hpi"]);
    let reason = |name| {
        let skipped = install.skipped().iter().find(|s| s.name == name);
        &skipped
            .unwrap_or_else(|| panic!("{name} is skipped"))
            .reason
    };
    assert!(matches!(
        reason("kingdoms.hpi"),
        Error::UnknownVersion { .. }
    ));
    assert!(matches!(reason("other.gp3"), Error::NotThePatch));
    assert!(matches!(reason("broken.ufo"), Error::NotAnArchive));
    assert!(matches!(reason("trailer.ufo"), Error::NoTrailer));
    assert_eq!(install.skipped().len(), 4);
}

#[test]
fn files_lists_each_path_once_with_the_winner_first() {
    let folder = tempfile::tempdir().unwrap();
    let root = folder.path();
    let features = |names: &[&'static str]| {
        let files = names.iter().map(|name| file(name, "")).collect();
        ta_archive(&[
            Node::Folder("features", vec![Node::Folder("all", files)]),
            Node::Folder("features2", vec![file("no.tdf", "")]),
        ])
    };
    fs::write(root.join("b.hpi"), features(&["z.tdf", "a.tdf"])).unwrap();
    fs::write(root.join("a.ccx"), features(&["A.TDF", "m.tdf"])).unwrap();
    fs::create_dir_all(root.join("Features/All")).unwrap();
    fs::write(root.join("Features/All/loose.tdf"), "").unwrap();

    let install = Install::open(root).unwrap();
    let files = install.files("FEATURES").unwrap();
    assert_eq!(
        files,
        [
            "features/All/loose.tdf",
            "features/all/A.TDF",
            "features/all/m.tdf",
            "features/all/z.tdf",
        ]
    );
    for path in files {
        assert!(install.read(&path).unwrap().is_some(), "{path}");
    }
    assert!(install.files("missing").unwrap().is_empty());
}

#[test]
fn path_cannot_leave_the_game_folder() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("secret.txt"), "secret").unwrap();
    let root = folder.path().join("game");
    fs::create_dir(&root).unwrap();
    let install = Install::open(&root).unwrap();
    let absolute = folder.path().join("secret.txt");
    for path in [
        "../secret.txt",
        r"..\secret.txt",
        absolute.to_str().unwrap(),
    ] {
        assert!(install.read(path).unwrap().is_none(), "{path}");
    }
}

#[test]
fn mission_archives_are_listed_and_not_read() {
    let folder = tempfile::tempdir().unwrap();
    add(folder.path(), "data.hpi", kingdoms);
    fs::create_dir(folder.path().join("Maps")).unwrap();
    add(&folder.path().join("Maps"), "gate.kmp", kingdoms);
    let install = Install::open(folder.path()).unwrap();
    assert_eq!(read(&install, "who.txt"), "data.hpi");
    let missions = install.mission_archives().unwrap();
    assert_eq!(missions, [folder.path().join("Maps/gate.kmp")]);
}

#[test]
fn folder_that_is_not_there_is_an_error() {
    let folder = tempfile::tempdir().unwrap();
    assert!(matches!(
        Install::open(folder.path().join("missing")),
        Err(Error::Io { .. })
    ));
}

#[test]
fn map_folder_wins_over_the_game_under_it() {
    let folder = tempfile::tempdir().unwrap();
    let (game, map) = (folder.path().join("game"), folder.path().join("map"));
    fs::create_dir_all(game.join("features")).unwrap();
    fs::create_dir_all(map.join("features")).unwrap();
    fs::write(game.join("who.txt"), "game").unwrap();
    fs::write(game.join("only.txt"), "game").unwrap();
    fs::write(game.join("features/a.tdf"), "game").unwrap();
    fs::write(game.join("features/same.tdf"), "game").unwrap();
    fs::write(map.join("WHO.txt"), "map").unwrap();
    fs::write(map.join("features/same.tdf"), "map").unwrap();

    let install = Install::over(&map, Install::open(&game).unwrap()).unwrap();
    assert_eq!(read(&install, "who.txt"), "map");
    assert_eq!(read(&install, "only.txt"), "game");
    let both = ["features/same.tdf", "features/a.tdf"];
    assert_eq!(install.files("features").unwrap(), both);
    assert_eq!(install.own_files("features").unwrap(), both[..1]);
}

#[cfg(unix)]
#[test]
fn links_in_a_map_folder_are_not_followed() {
    use std::os::unix::fs::symlink;
    let folder = tempfile::tempdir().unwrap();
    let (game, map) = (folder.path().join("game"), folder.path().join("map"));
    let secret = folder.path().join("secret");
    for made in [&game, &map, &secret] {
        fs::create_dir(made).unwrap();
    }
    fs::write(secret.join("file.txt"), "secret").unwrap();
    symlink(&secret, map.join("features")).unwrap();
    symlink(secret.join("file.txt"), map.join("file.txt")).unwrap();

    let install = Install::over(&map, Install::open(&game).unwrap()).unwrap();
    assert!(install.read("file.txt").unwrap().is_none());
    assert!(install.read("features/file.txt").unwrap().is_none());
    assert!(install.files("features").unwrap().is_empty());
}
