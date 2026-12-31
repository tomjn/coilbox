//! Disk cache for the lazy game/map *info* blobs (sides, options, and the sync
//! checksum). Keyed on cheap file identity (the item's own archive path + size +
//! mtime), exactly like the minimap and game-header caches — so building a key
//! needs only `Init` (and, for a loose folder, a walk of it), and a cache hit skips the expensive `AddAllArchives` +
//! whole-archive checksum hash that dominates these calls.
//!
//! Only a read that answered is written, so a failure is not remembered and a
//! retry genuinely re-runs it. `dataset::worth_caching` and
//! `game::worth_caching` decide what counts.
//!
//! Keying on the item's own archive shares the header/minimap caches' limitation:
//! a changed *dependency* archive won't invalidate the entry (its own file
//! identity is unchanged). A game's loose dependencies are measured, see
//! [`game_stamp`]. A rescan / new archive version busts it; bump
//! `INFO_CACHE_VERSION` when the cached struct shape changes.

use crate::ffi::Unitsync;
use coilbox_unitsync_worker::cachekey::{self, ArchiveStamp, INFO_CACHE_VERSION};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::hash::{Hash, Hasher};
use std::path::Path;

/// The stamp of an archive unitsync knows by file name: where `GetArchivePath`
/// says it lives, statted. `None` when the name does not resolve or the file is
/// gone, which disables caching for it.
pub(crate) fn archive_stamp(us: &Unitsync, archive: &str) -> Option<ArchiveStamp> {
    let dir = us.archive_path(archive)?;
    ArchiveStamp::of(&Path::new(&dir).join(archive))
}

/// A loose folder the archive scanner found.
pub struct LooseFolder {
    file: String,
    /// The versioned name the engine lists it by among a game's archives.
    name: String,
    path: String,
}

/// Every loose folder the archive scanner found that has a name and a path.
pub fn loose_folders(us: &Unitsync) -> Vec<LooseFolder> {
    crate::session::found_folders(us)
        .into_iter()
        .filter_map(|file| {
            let name = us.map_archives(&file).into_iter().next()?;
            let path = Path::new(&us.archive_path(&file)?).join(&file);
            Some(LooseFolder {
                name,
                path: path.to_string_lossy().into_owned(),
                file,
            })
        })
        .collect()
}

/// The paths of those of `folders` that the game with archive `game_archive` and
/// archive set `set` depends on.
pub fn dependency_folders(
    folders: &[LooseFolder],
    game_archive: &str,
    set: &[String],
) -> Vec<String> {
    folders
        .iter()
        .filter(|f| f.file != game_archive && set.contains(&f.name))
        .map(|f| f.path.clone())
        .collect()
}

/// The stamp of a game's archive and of every loose folder it depends on, which
/// is what everything about it is read from (issues #7218, #7222 and #7224). A changed
/// packed dependency is still missed, as the note at the top says.
pub(crate) fn game_stamp(us: &Unitsync, game_archive: &str) -> Option<ArchiveStamp> {
    let stamp = archive_stamp(us, game_archive)?;
    let set = (0..us.mod_count())
        .find(|&i| us.mod_archive(i).as_deref() == Some(game_archive))
        .map(|i| us.mod_archives(i))
        .unwrap_or_default();
    // Its own archive alone, so there is no folder to look for.
    if set.len() < 2 {
        return Some(stamp);
    }
    stamp.with_folders(&dependency_folders(&loose_folders(us), game_archive, &set))
}

/// Cache identity for a game's info blob: its [`game_stamp`]. `None` (archive
/// doesn't resolve or stat fails) disables caching.
pub fn game_key(us: &Unitsync, game_archive: &str) -> Option<String> {
    Some(cachekey::game_key(&game_stamp(us, game_archive)?))
}

/// Cache identity for a game's reusable unit-dataset blob: its [`game_stamp`],
/// in the `unitdataset` namespace (distinct from `game`, so
/// the dataset and game-info blobs for the same archive never collide).
pub fn dataset_key(us: &Unitsync, game_archive: &str) -> Option<String> {
    Some(cachekey::dataset_key(&game_stamp(us, game_archive)?))
}

/// The identity of everything a game's definitions are read from: its sync
/// checksum, and what is inside each loose folder among its archives, because the
/// engine keeps the old checksum when a file in a subfolder is edited (issues
/// #7069 and #7218).
pub fn content_identity(us: &Unitsync, game_archive: &str, checksum: &str) -> String {
    match game_stamp(us, game_archive).and_then(|stamp| cachekey::folder_key(&stamp)) {
        Some(folder) => format!("{checksum}|{folder}"),
        None => checksum.to_string(),
    }
}

/// Cache identity for a game's full unit definitions: its [`content_identity`],
/// in the `unitdefs` namespace (issue #1269).
///
/// The one key here that is not file identity alone, and deliberately so. A full def
/// read walks the game's whole dependency chain, so a changed dependency
/// changes the answer while the primary archive's size and mtime sit still, and
/// file identity would keep handing back the old defs for ever. The sync
/// checksum is the value the engine already computes over the archive plus
/// every dependency, so it is the identity this dataset actually has.
///
/// The caller has no key at all when the checksum is unknown, which is the
/// right outcome: nothing is remembered rather than something remembered under
/// an identity that cannot change.
pub fn unitdefs_key(game_archive: &str, identity: &str) -> String {
    checksum_key(game_archive, identity, "unitdefs", 'u')
}

/// Cache identity for a game's custom parameter consumer index: its
/// [`content_identity`], in the `customparams` namespace (issue #2661).
///
/// Keyed like the unit defs above and for the same reason. The scan reads every
/// Lua file the game's archive set mounts, so a changed dependency changes the
/// answer while the primary archive's size and mtime sit still.
pub fn custom_params_key(game_archive: &str, identity: &str) -> String {
    checksum_key(game_archive, identity, "customparams", 'c')
}

/// Cache identity for the feature types a game defines, with the map's when the
/// read names one: the game's [`content_identity`] and the map's own identity (from
/// [`map_key`]), in the `featuredefs` namespace (issue #5836).
///
/// Keyed like the unit defs and for the same reason, since a unit's corpse comes
/// out of the unit defs and a changed dependency changes it. The map is part of
/// the key because its `features/` folder adds to the answer.
pub fn feature_defs_key(game_archive: &str, content: &str, map_identity: Option<&str>) -> String {
    let identity = format!("{content}|{}", map_identity.unwrap_or(""));
    // `featuredefs-2`: an entry from before says of no feature that it is a vent.
    checksum_key(game_archive, &identity, "featuredefs-2", 'f')
}

/// The shared body of the checksum-keyed identities above: the cache version,
/// the namespace, the archive and its identity, behind a one-letter prefix that
/// keeps them apart from the file-identity keys.
fn checksum_key(game_archive: &str, identity: &str, kind: &str, prefix: char) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    INFO_CACHE_VERSION.hash(&mut h);
    kind.hash(&mut h);
    game_archive.hash(&mut h);
    identity.hash(&mut h);
    format!("{prefix}{:016x}", h.finish())
}

/// Cache identity for a map's info blob: its own archive's path + size + mtime,
/// falling back to the map's versioned name when that path won't resolve.
///
/// The fallback is the usual case, not the exception. `GetMapArchiveName` reports
/// a map's archives under versioned human names ("AcidicQuarry 5.17") while
/// `GetArchivePath` looks up file names ("acidicquarry_5.17.sd7"), so without it
/// this returns `None` for most maps and the cache never engages.
pub fn map_key(us: &Unitsync, map_name: &str) -> Option<String> {
    map_identity(us, map_name, cachekey::map_info_key)
}

/// [`map_key`] for a caller that has found the map's archive `file` on disk. This
/// is the key the plugin builds, because the scan gives it that same path, and it
/// moves when a map is compiled again under the name it had (issue #7528).
pub fn map_file_key(us: &Unitsync, map_name: &str, file: Option<&Path>) -> Option<String> {
    match file.and_then(ArchiveStamp::of) {
        Some(stamp) => cachekey::map_info_key(Some(&stamp), map_name, None),
        None => map_key(us, map_name),
    }
}

/// Cache identity for a map's `mapinfo` metadata blob, in the `mapmeta` namespace
/// so it never collides with the `map` options blob for the same archive.
pub fn map_meta_key(us: &Unitsync, map_name: &str) -> Option<String> {
    map_identity(us, map_name, cachekey::map_meta_key)
}

/// Cache identity for a map's skybox record (issue #3736), the map identity in
/// the `mapskybox` namespace.
pub fn map_skybox_key(us: &Unitsync, map_name: &str) -> Option<String> {
    map_identity(us, map_name, cachekey::map_skybox_key)
}

/// Cache identity for the features a map's `.smf` places (issue #5837), the map
/// identity in the `mapfeatures` namespace.
pub fn map_features_key(us: &Unitsync, map_name: &str) -> Option<String> {
    map_identity(us, map_name, cachekey::map_features_key)
}

/// Cache identity for an archive's member tree (issue #3736). A game's archive
/// resolves and is keyed on its stamp. A map listed by its versioned name does
/// not, and is keyed on that name and its map file's name, as every other map
/// record is.
pub fn archive_tree_key(us: &Unitsync, archive: &str) -> Option<String> {
    match archive_stamp(us, archive) {
        Some(stamp) => cachekey::archive_tree_key(Some(&stamp), archive, None),
        None => map_identity(us, archive, cachekey::archive_tree_key),
    }
}

/// The stamp of a map's own archive, where its path resolves.
pub(crate) fn map_archive_stamp(us: &Unitsync, map_name: &str) -> Option<ArchiveStamp> {
    let archive = us.map_archives(map_name).into_iter().next()?;
    archive_stamp(us, &archive)
}

/// The map file inside a map's archive, which the name based key is made from.
pub(crate) fn map_file_name(us: &Unitsync, map_name: &str) -> Option<String> {
    us.map_file_name(crate::minimap::map_index(us, map_name)?)
}

/// Shared map identity: archive file identity where the path resolves, otherwise
/// the versioned name. The map file's name is only looked up when the archive
/// does not resolve, because finding it walks the map list.
fn map_identity(
    us: &Unitsync,
    map_name: &str,
    key: fn(Option<&ArchiveStamp>, &str, Option<&str>) -> Option<String>,
) -> Option<String> {
    match map_archive_stamp(us, map_name) {
        Some(stamp) => key(Some(&stamp), map_name, None),
        None => key(None, map_name, map_file_name(us, map_name).as_deref()),
    }
}

/// Cache identity for a skirmish AI list: the engine library's file identity,
/// because the native AIs ship with the engine, plus the [`game_stamp`] when a
/// game is given, because its Lua AIs and its `validais.lua` ship with the
/// game. `None` when the game is named but its archive will not resolve, so a
/// list read against the wrong archive is never remembered.
pub fn skirmish_key(us: &Unitsync, lib: &Path, game_archive: Option<&str>) -> Option<String> {
    let engine = ArchiveStamp::of(lib)?;
    let game = match game_archive.filter(|g| !g.is_empty()) {
        Some(g) => Some(game_stamp(us, g)?),
        None => None,
    };
    Some(cachekey::skirmish_key(&engine, game.as_ref()))
}

/// Cache identity for the sha256 of a map archive's own bytes, which is what the
/// catalog's `source_hash` is (issue #1737).
///
/// The same file identity everything else here is keyed on, in its own
/// namespace. Hashing a map library is reading every byte of it, tens of
/// gigabytes on a full collection, and the answer only moves when the file does,
/// so a sweep that finds nothing changed should cost no reads at all.
pub fn archive_hash_key(path: &Path) -> Option<String> {
    Some(cachekey::archive_hash_key(&ArchiveStamp::of(path)?))
}

/// Read and deserialize a cached blob, or `None` on miss / parse error.
pub fn read<T: DeserializeOwned>(dir: &Path, key: &str) -> Option<T> {
    let raw = std::fs::read(dir.join(format!("{key}.json"))).ok()?;
    serde_json::from_slice(&raw).ok()
}

/// Best-effort write of a blob as JSON. Failures (unwritable cache dir) are
/// swallowed — caching is an optimization, never required for correctness.
pub fn write<T: Serialize>(dir: &Path, key: &str, val: &T) {
    let _ = std::fs::create_dir_all(dir);
    if let Ok(bytes) = serde_json::to_vec(val) {
        let _ = std::fs::write(dir.join(format!("{key}.json")), bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::MapInfoOutput;

    #[test]
    fn read_miss_then_hit_round_trips() {
        let dir =
            std::env::temp_dir().join(format!("coilbox-infocache-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        assert!(read::<MapInfoOutput>(&dir, "k").is_none());

        let out = MapInfoOutput {
            checksum: Some("deadbeef".into()),
            ..Default::default()
        };
        write(&dir, "k", &out);
        let back: MapInfoOutput = read(&dir, "k").expect("cache hit");
        assert_eq!(back.checksum.as_deref(), Some("deadbeef"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn namespaces_keep_one_archive_from_colliding_across_kinds() {
        let dir = std::env::temp_dir().join(format!("coilbox-infocache-ns-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("create dir");
        let path = dir.join("shared.sdz");
        std::fs::write(&path, b"archive").expect("write archive");

        let stamp = ArchiveStamp::of(&path).expect("a stamp");
        let game = cachekey::game_key(&stamp);
        let map = cachekey::map_info_key(Some(&stamp), "m", None).expect("map key");
        let dataset = cachekey::dataset_key(&stamp);
        assert_ne!(game, map);
        assert_ne!(game, dataset);
        assert_ne!(map, dataset);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_game_checksum_is_a_new_unitdefs_key() {
        let before = unitdefs_key("BAR.sdd", "deadbeef");
        let after = unitdefs_key("BAR.sdd", "cafef00d");
        assert_ne!(before, after, "a game update has to miss the cache");
        assert_eq!(before, unitdefs_key("BAR.sdd", "deadbeef"));
        assert_ne!(
            before,
            unitdefs_key("XTA.sdz", "deadbeef"),
            "two games that hash the same must not share an entry"
        );
    }

    #[test]
    fn a_new_game_checksum_is_a_new_custom_params_key() {
        let before = custom_params_key("BAR.sdd", "deadbeef");
        assert_ne!(
            before,
            custom_params_key("BAR.sdd", "cafef00d"),
            "a game update has to rescan its Lua"
        );
        assert_ne!(
            before,
            unitdefs_key("BAR.sdd", "deadbeef"),
            "the defs and the consumer index must not share an entry"
        );
    }

    #[test]
    fn a_feature_defs_key_moves_with_the_game_and_the_map() {
        let game = feature_defs_key("BAR.sdd", "deadbeef", None);
        assert_ne!(game, feature_defs_key("BAR.sdd", "cafef00d", None));
        assert_ne!(
            game,
            feature_defs_key("BAR.sdd", "deadbeef", Some("mTumult")),
            "the game alone and the game on a map are different answers"
        );
        assert_ne!(
            feature_defs_key("BAR.sdd", "deadbeef", Some("mTumult")),
            feature_defs_key("BAR.sdd", "deadbeef", Some("mPersepolis"))
        );
        assert_ne!(game, unitdefs_key("BAR.sdd", "deadbeef"));
    }

    /// Issue #7069: the engine gives the same checksum after a unit file in a
    /// loose game is edited.
    #[test]
    fn an_edit_inside_a_loose_game_moves_every_checksum_key() {
        use crate::ffi::stub::{install, World};

        let content = temp_dir("loose-game");
        let mut world = World::with_game(&content);
        world.archives.push("Loose.sdd".into());
        install(world);
        let us = Unitsync::stub();
        us.init(false, 0);
        let unit = content.join("Loose.sdd/units/x.lua");
        std::fs::create_dir_all(unit.parent().unwrap()).expect("units folder");
        std::fs::write(&unit, "return { x = { maxVelocity = 1 } }").expect("unit");

        let keys = || {
            let identity = content_identity(&us, "Loose.sdd", "534330c8");
            [
                unitdefs_key("Loose.sdd", &identity),
                custom_params_key("Loose.sdd", &identity),
                feature_defs_key("Loose.sdd", &identity, None),
            ]
        };
        let before = keys();
        assert_eq!(before, keys(), "an unchanged folder keeps its keys");
        std::fs::write(&unit, "return { x = { maxVelocity = 1.75 } }").expect("edit");
        for (old, new) in before.iter().zip(keys()) {
            assert_ne!(*old, new);
        }

        assert_eq!(
            content_identity(&us, World::GAME, "534330c8"),
            "534330c8",
            "a packed game keeps the entries it has"
        );
        let _ = std::fs::remove_dir_all(&content);
    }

    /// Issue #7218: a game's units and details come out of the games it depends
    /// on too, and neither its own archive nor the checksum moves with them.
    #[test]
    fn an_edit_in_a_loose_dependency_moves_the_keys_of_the_game_on_top() {
        use crate::ffi::stub::{install, World};
        use coilbox_unitsync_worker::cached;

        let content = temp_dir("loose-dependency");
        let cache = content.join("cache");
        let games = content.join("games");
        let mut world = World::with_game(&games);
        for loose in ["Base.sdd", "Mut.sdd", "Other.sdd"] {
            std::fs::create_dir_all(games.join(loose).join("units")).expect("folder");
            world.archives.push(loose.into());
        }
        let names = |list: &[&str]| list.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        world.games = vec![
            ("Base.sdd".into(), names(&["Base 1"])),
            ("Mut.sdd".into(), names(&["Mut 1", "Base 1"])),
            ("Other.sdd".into(), names(&["Other 1"])),
            (World::GAME.into(), names(&["Stub 1", "Base 1"])),
            ("packed.sdz".into(), names(&["Packed 1", "Stub 1"])),
        ];
        world.archives.push("packed.sdz".into());
        std::fs::write(games.join("packed.sdz"), b"packed").expect("archive");
        world.data_dirs = vec![content.clone()];
        install(world);
        let us = Unitsync::stub();
        us.init(false, 0);

        let lib = content.join("libunitsync.dylib");
        std::fs::write(&lib, b"a library").expect("library");
        let keys = |game: &str| {
            let identity = content_identity(&us, game, "184d458a");
            [
                game_key(&us, game).expect("a key"),
                dataset_key(&us, game).expect("a key"),
                unitdefs_key(game, &identity),
                custom_params_key(game, &identity),
                feature_defs_key(game, &identity, None),
                skirmish_key(&us, &lib, Some(game)).expect("a key"),
                cachekey::buildpic_key(&game_stamp(&us, game).expect("a stamp")),
                crate::unitmodel::cache_key_base(&us, game, None).expect("a key"),
            ]
        };
        let on_top = ["Mut.sdd", World::GAME];
        let before = on_top.map(keys);
        assert_eq!(before, on_top.map(keys), "unchanged folders keep the keys");
        let packed = keys("packed.sdz");

        // The plugin finds the worker's entry with the folders the scan named.
        let folders = dependency_folders(&loose_folders(&us), World::GAME, &names(&["Base 1"]));
        assert_eq!(folders, [games.join("Base.sdd").to_string_lossy()]);
        write(
            &cache,
            &before[1][0],
            &serde_json::json!({ "read": "details" }),
        );
        write(
            &cache,
            &before[1][1],
            &serde_json::json!({ "read": "units" }),
        );
        let archive = games.join(World::GAME);
        assert!(cached::game_info(&cache, &archive, &folders).is_some());
        assert!(cached::unit_dataset(&cache, &archive, &folders).is_some());

        std::fs::write(games.join("Other.sdd/units/y.lua"), "return {}").expect("edit");
        assert_eq!(before, on_top.map(keys), "another folder is not read");
        std::fs::write(games.join("Base.sdd/units/x.lua"), "return {}").expect("edit");
        for (old, new) in before.iter().zip(on_top.map(keys)) {
            for (old, new) in old.iter().zip(new) {
                assert_ne!(*old, new);
            }
        }
        assert!(cached::game_info(&cache, &archive, &folders).is_none());
        assert!(cached::unit_dataset(&cache, &archive, &folders).is_none());

        assert_eq!(packed, keys("packed.sdz"));
        let own = ArchiveStamp::of(&games.join("packed.sdz")).expect("a stamp");
        assert_eq!(
            packed[0],
            cachekey::game_key(&own),
            "a packed game on packed ones keeps the entries it has"
        );
        assert_eq!(content_identity(&us, "packed.sdz", "184d458a"), "184d458a");
        let _ = std::fs::remove_dir_all(&content);
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-infocache-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    /// Issue #3714: the plugin finds an entry the worker wrote, through the stub
    /// library for the worker's side and through only the archive's path for the
    /// plugin's. These are the entries already on every machine, written by the
    /// code that is now in `write`.
    #[test]
    fn a_game_entry_the_worker_wrote_is_found_from_the_archive_path() {
        use crate::ffi::stub::{install, World};
        use crate::model::{GameInfoOutput, UnitDatasetOutput};

        let dir = temp_dir("game-entry");
        let content = dir.join("content");
        let cache = dir.join("cache");
        install(World::with_game(&content));
        let us = Unitsync::stub();
        us.init(false, 0);

        let info = GameInfoOutput {
            checksum: Some("0123abcd".into()),
            unit_count: 7,
            ..Default::default()
        };
        write(&cache, &game_key(&us, World::GAME).expect("a key"), &info);
        let dataset = UnitDatasetOutput {
            checksum: Some("0123abcd".into()),
            ..Default::default()
        };
        write(
            &cache,
            &dataset_key(&us, World::GAME).expect("a key"),
            &dataset,
        );

        let archive = content.join(World::GAME);
        assert_eq!(
            coilbox_unitsync_worker::cached::game_info(&cache, &archive, &[]),
            Some(serde_json::to_value(&info).unwrap())
        );
        assert_eq!(
            coilbox_unitsync_worker::cached::unit_dataset(&cache, &archive, &[]),
            Some(serde_json::to_value(&dataset).unwrap())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The case the real library is almost entirely made of: a map whose archive
    /// path does not resolve, so the worker keys it on its name and file.
    #[test]
    fn a_name_keyed_map_entry_the_worker_wrote_is_found_from_the_scans_names() {
        use crate::ffi::stub::{install, World};

        let dir = temp_dir("map-entry");
        let cache = dir.join("cache");
        let mut world = World::with_map(&dir.join("content"));
        world.archives.clear();
        install(world);
        let us = Unitsync::stub();
        us.init(false, 0);

        let out = MapInfoOutput {
            checksum: Some("cafe0001".into()),
            ..Default::default()
        };
        let key = map_key(&us, World::MAP).expect("a key");
        assert!(key.starts_with('n'), "{key} is not a name based key");
        write(&cache, &key, &out);

        assert_eq!(
            coilbox_unitsync_worker::cached::map_info(
                &cache,
                World::MAP,
                None,
                Some("maps/stubmap.smf")
            ),
            Some(serde_json::to_value(&out).unwrap())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_path_keyed_map_entry_the_worker_wrote_is_found_from_the_archive_path() {
        use crate::ffi::stub::{install, World};

        let dir = temp_dir("map-path-entry");
        let content = dir.join("content");
        let cache = dir.join("cache");
        install(World::with_map(&content));
        let us = Unitsync::stub();
        us.init(false, 0);

        let out = MapInfoOutput {
            checksum: Some("cafe0002".into()),
            ..Default::default()
        };
        let key = map_key(&us, World::MAP).expect("a key");
        assert!(!key.starts_with('n'), "{key} is a name based key");
        write(&cache, &key, &out);

        let archive = content.join(World::MAP_ARCHIVE);
        assert_eq!(
            coilbox_unitsync_worker::cached::map_info(
                &cache,
                World::MAP,
                Some(&archive),
                Some("maps/stubmap.smf")
            ),
            Some(serde_json::to_value(&out).unwrap())
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Issue #7528: a map's archive does not resolve by its versioned name, so its
    /// entry used to be under that name, and stayed after the map was compiled
    /// again.
    #[test]
    fn a_map_compiled_again_under_one_name_is_a_different_key() {
        use crate::ffi::stub::{install, World};

        let dir = temp_dir("map-again");
        let content = dir.join("content");
        let cache = dir.join("cache");
        let mut world = World::with_map(&content);
        world.archives.clear();
        install(world);
        let us = Unitsync::stub();
        us.init(false, 0);
        let archive = content.join(World::MAP_ARCHIVE);

        let before = map_file_key(&us, World::MAP, Some(&archive)).expect("a key");
        let out = MapInfoOutput {
            checksum: Some("cafe0003".into()),
            ..Default::default()
        };
        write(&cache, &before, &out);
        let found = || {
            coilbox_unitsync_worker::cached::map_info(
                &cache,
                World::MAP,
                Some(&archive),
                Some("maps/stubmap.smf"),
            )
        };
        assert_eq!(found(), Some(serde_json::to_value(&out).unwrap()));

        std::fs::write(&archive, b"a map archive with rooms").expect("archive");
        assert_ne!(
            map_file_key(&us, World::MAP, Some(&archive)),
            Some(before.clone())
        );
        assert_eq!(found(), None);
        assert_eq!(
            map_file_key(&us, World::MAP, None),
            map_key(&us, World::MAP)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_skirmish_entry_the_worker_wrote_is_found_from_the_engine_and_game_paths() {
        use crate::ffi::stub::{install, World};
        use crate::model::SkirmishAiOutput;

        let dir = temp_dir("skirmish-entry");
        let content = dir.join("content");
        let cache = dir.join("cache");
        install(World::with_game(&content));
        let us = Unitsync::stub();
        us.init(false, 0);
        let lib = content.join("libunitsync.so");
        std::fs::write(&lib, b"an engine").expect("lib");

        let out = SkirmishAiOutput::default();
        write(
            &cache,
            &skirmish_key(&us, &lib, Some(World::GAME)).expect("a key"),
            &out,
        );
        write(&cache, &skirmish_key(&us, &lib, None).expect("a key"), &out);

        let game = content.join(World::GAME);
        assert!(
            coilbox_unitsync_worker::cached::skirmish_ais(&cache, &lib, Some(&game), &[]).is_some()
        );
        assert!(coilbox_unitsync_worker::cached::skirmish_ais(&cache, &lib, None, &[]).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_archive_has_no_identity() {
        let missing = std::env::temp_dir().join("coilbox-infocache-does-not-exist.sdz");
        assert!(archive_hash_key(&missing).is_none());
    }
}
