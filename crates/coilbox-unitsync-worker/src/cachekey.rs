//! The names of the entries the worker keeps on disk, built in one place.
//!
//! Both halves of coilbox need these names. The worker writes an entry under one
//! when it reads an archive, and the plugin looks an entry up under one so it can
//! answer without starting a worker at all (issue #3714). A name built twice is a
//! name two builds can disagree about, and a disagreement is either a miss that
//! never ends or, worse, a hit on the wrong entry. So the plugin and the worker
//! both call the functions below and nothing else builds a key.
//!
//! Every key is a hash of an archive's [`ArchiveStamp`]: its path, size and
//! modified time. A changed archive has a new stamp and so a new key, which is
//! how a stale entry is never returned. The stamp is read from the file system by
//! [`ArchiveStamp::of`], and the plugin always does that itself rather than
//! trusting a size or time a caller remembers.
//!
//! The functions reproduce, byte for byte, the keys the worker wrote before they
//! lived here, so the entries already on a machine are still found. The tests
//! pin that with values taken from the old code.

use crate::cached::Source;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

/// Bump when the cached `GameInfoOutput` / `MapInfoOutput` / `UnitDatasetOutput`
/// shape *or* the way its contents are produced changes, so stale entries from an
/// older build are ignored. v4: game info gained the Lua-shim unit fallback. v5:
/// the unit dataset gained the per-unit `mobile` flag. v6: the unit dataset
/// gained the per-unit `objectName`. v7: unit lists no longer come back through
/// unitsync's 100,000 byte string buffer, so a big game's cached list of one
/// bogus unit has to be re-read. v8: the def-script shim now supplies
/// `Game.mapName`, so a game whose cached list is empty because its defs raised
/// on the missing field has to be re-read. v9: the unit dataset gained each
/// unit's footprint. v10: the unit dataset gained each unit's `maxSlope` and
/// whether it floats, which is what decides if a building will stand on a piece
/// of ground. v11: the unit dataset gained each unit's `minWaterDepth`,
/// `maxWaterDepth` and `waterline`, which is the other half of the same
/// question. v12: the unit dataset gained each unit's declared stats, so a
/// cached blob from before them would leave a game's whole encyclopedia blank
/// with nothing to say why. v13: a game that names its units in a localisation
/// file rather than in its unitdefs is now read (#1925), and a blob cached
/// before that holds def keys where Beyond All Reason's unit names should be.
/// v14: a read that failed outright used to be cached as though it were the
/// answer (#1927), and an install that hit one has a blob saying the game is
/// empty. Nothing but this bump gets rid of it, because the key is otherwise
/// the archive's own identity and that has not changed. v15: the unit dataset
/// gained each unit's morph targets (#2063), and a game already scanned would
/// otherwise report no morphs for ever, since the cache is keyed on file
/// identity and knows nothing about a shim change. v16: the unit-defs read
/// gained the game's `language/en/units.json` names and descriptions (#2650),
/// which a game scanned under v15 has no entry for at all. v17: that read now
/// covers every `language/<code>/units.json` the game ships and is keyed by
/// language code (#2672), so a v16 blob holds the old one-locale shape, which
/// deserialises as no translations at all rather than as English. v18: a unit
/// whose def hands its name lookup to another unit is now read under that
/// unit's key (#2686), so a blob cached under v17 holds `armcomcon` where
/// Armada Commander belongs. The payload's shape is unchanged, its contents are
/// not, and the key is otherwise the archive's own identity. v19: the game info
/// read now names its units out of the game's localisation file too, not just
/// the unit dataset (#2690), so a Beyond All Reason blob cached under either v17
/// or v18 holds a unit list with no names and four sides whose start units are
/// def keys. v20: the unit dataset now reads every numbered build option rather
/// than stopping at the first gap in the numbering, so a Tech Annihilation blob
/// cached under v19 holds builders with most of their menu missing. v21: the
/// unit-defs read now says what the game's post files changed (#3054), and a
/// blob cached under v20 has no answer, so every copy made from it would go on
/// taking the post-processed values. v22: the unit-defs read now carries the
/// game's armour classes from `gamedata/armordefs.lua` (#2645), and a blob
/// cached under v21 has none, which reads as a game with no armour classes at
/// all rather than as a field that was never asked for. v23: the unit dataset's
/// stats now carry what a unit makes, stores, senses and whether it builds
/// (#3848), and a blob cached under v22 has none of those keys, which a
/// classifier would read as a game whose units make nothing. v24: the unit-defs
/// read now carries the game's movement classes from `gamedata/movedefs.lua`
/// (#3255), and a blob cached under v23 has none, which reads as a game that
/// declares no classes rather than as a field that was never asked for. v25: the
/// def-script shim now gives `math.random` a fixed answer (#4929), and a unit
/// list cached under v24 lacks every definition whose script draws a number,
/// which for Beyond All Reason is the 36 `lootboxnano` units and moves every id
/// after them. v26: the unit dataset now reads Beyond All Reason's evolution
/// edges (#2152), and a blob cached under v25 has none, so its commander stages
/// would go on listing as unrelated units. v27: the dataset now reads the
/// definitions a second time with `evocom` on and takes the evolution edges from
/// that, so a blob cached under v26 has no edge out of a starting commander.
/// v28: the dataset now reports `canFly`, `isFeature` and `needGeo`, which a
/// warpath's starting build list is chosen by, and a blob cached under v27 has
/// none of them. v29: the dataset now reports Zero-K's income and extractor
/// customparams, and a blob cached under v28 has none, which leaves a Zero-K
/// warpath with no energy building or extractor to start with. v30: a def's
/// `buildOptions` and `objectName` are read whatever their case, and a blob
/// cached under v29 holds no build lists or models for a game like Voidborn
/// that writes them in camel case. v31: the definitions are read with the mod
/// options that unlock every faction in the side data on (#5597), and a blob
/// cached under v30 has no Legion units for Beyond All Reason. v32: the map info
/// now says whether the map has rooms and metal (#7528), and a blob cached under
/// v31 reads as a map without rooms.
pub const INFO_CACHE_VERSION: u32 = 32;

/// Salts the unit model cache's keys and file names. Bump when the way a model
/// is flattened or a texture is transcoded changes, so every entry is read again.
/// The plugin's startup sweep reads this number too, to tell a current file from
/// an orphan.
///
/// 4: a model's textures are looked for across the game, its dependencies and
/// base content rather than in one archive (#4239), and a model cached before
/// that holds plain faces for every texture a dependency supplies.
///
/// 5: a `.3do` face with five or more corners takes its texture's top left at
/// every corner, as the engine does (#4240), and a model cached before that
/// holds those faces with the texture stretched over them.
///
/// 6: a texture of a model read through Assimp keeps its alpha when it is
/// written as a PNG (#6837), and one cached before that has lost its team-colour
/// mask.
pub const MODEL_CACHE_VERSION: u32 = 6;

/// Salts the buildpic cache key, independent of the header cache so this cache can
/// be invalidated on its own. Bump when the icon encoding, cache format, or the
/// name/buildpic *resolution logic* changes so pre-change records are re-resolved.
/// v3: nested/scripted Lua defs + legacy `.fbi` name resolution.
/// v4: uncompressed DDS decoding, and the reason an icon is missing (#1625), so
/// records written before it re-resolve rather than staying silently blank.
/// v5: the asset carries `origin` and `source_archive` (#1678), which a record
/// written before it has no way to answer.
/// v6: the icon is a PNG file named by the record rather than base64 inside it
/// (#1694), and a record written before it holds the icon nowhere else.
/// v7: `.pcx` is a candidate and decodes, so every unit a game like Expand and
/// Exterminate ships one for is cached as having no build pic at all.
/// v8: a def's `buildPic` is read whatever its case, so a unit whose picture is
/// not named after the unit was cached as having none.
pub const BUILDPIC_CACHE_VERSION: u32 = 8;

/// Salts the unit icon type cache key. Bump when the picture encoding, the cache
/// record or the way icon types are read changes. v2: the definitions are read
/// with every faction turned on (#5597).
pub const UNIT_ICONS_CACHE_VERSION: u32 = 2;

/// Salts the faction-logo cache key. Bump when the encoding, chroma-key rule, or
/// cache format changes so stale entries are ignored.
/// v2: the emblem is a PNG file named by the record rather than base64 inside it
/// (#1694), and a record written before it holds the picture nowhere else.
pub const FACTION_LOGO_CACHE_VERSION: u32 = 2;

/// Salts the header cache key. Bump when the header-art encoding changes so stale
/// entries (e.g. games rejected before downscaling existed) are invalidated and
/// re-resolved rather than served from an outdated cache. Version 3 switched the
/// hit file from base64 text to the raw JPEG the asset protocol serves.
pub const HEADER_CACHE_VERSION: u32 = 3;

/// The namespaces of the info cache, so one archive's several blobs never share
/// a name.
/// `game-2`: a read that found no units and said why used to be kept under
/// `game`, so it was shown again after its cause was fixed (#6768). Naming the
/// blob afresh drops only these entries, where bumping [`INFO_CACHE_VERSION`]
/// would drop every cached map too.
pub const KIND_GAME: &str = "game-2";
/// `unitdataset-2` and `matchunitlist-2`: a unit's speed, footprint, slope and
/// water depths are read whatever their case (#6837), and an entry from before
/// that has a moving unit as a building of one square.
pub const KIND_DATASET: &str = "unitdataset-2";
const KIND_MATCH_LIST: &str = "matchunitlist-2";
const KIND_MATCH_FACTS: &str = "matchfacts";
pub const KIND_MAP: &str = "map";
pub const KIND_MAP_META: &str = "mapmeta";
const KIND_ARCHIVE_HASH: &str = "maphash";
const KIND_MAP_SKYBOX: &str = "mapskybox";
/// `mapfeatures-2`: the read now adds the feature placer's list from the map's
/// Lua (#5849), so an entry cached under `mapfeatures` holds the `.smf` features
/// alone. Naming the blob afresh drops only these entries, where bumping
/// [`INFO_CACHE_VERSION`] would drop every cached map and game.
const KIND_MAP_FEATURES: &str = "mapfeatures-2";
const KIND_ARCHIVE_TREE: &str = "archivetree";
const KIND_SKIRMISH_ENGINE: &str = "skirmishai-engine";
const KIND_SKIRMISH_GAME: &str = "skirmishai-game";
const KIND_FOLDER: &str = "folder";

/// What identifies one archive on disk at one moment: where it is, how big it is
/// and when it was last changed.
///
/// A directory archive (`.sdd`) is measured by what is inside it, as
/// [`crate::cached::Source`] does, because its own size and time do not move when
/// a file in a subfolder is edited (#6767).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArchiveStamp {
    path: PathBuf,
    size: u64,
    mtime: u64,
    entries: u64,
    folders: Vec<ArchiveStamp>,
}

impl ArchiveStamp {
    /// A stamp from values already in hand. The tests use it, and nothing
    /// outside them should: a size or time that did not come from the file system
    /// just now is how a stale entry gets returned.
    pub fn new(path: impl Into<PathBuf>, size: u64, mtime: u64) -> Self {
        Self {
            path: path.into(),
            size,
            mtime,
            entries: 0,
            folders: Vec::new(),
        }
    }

    /// Stat `path`, and walk it when it is a folder. `None` when it cannot be
    /// read, which means no key and so no cached answer.
    pub fn of(path: &Path) -> Option<Self> {
        let source = Source::of(path)?;
        Some(Self {
            entries: source.entries,
            ..Self::new(path, source.size, source.mtime)
        })
    }

    /// This stamp for a game that also reads out of `folders`, the loose folders
    /// it depends on (#7218). Unchanged when there are none. `None` when one of
    /// them cannot be read.
    pub fn with_folders<P: AsRef<Path>>(mut self, folders: &[P]) -> Option<Self> {
        let mut paths: Vec<&Path> = folders.iter().map(AsRef::as_ref).collect();
        paths.sort_unstable();
        self.folders = paths.into_iter().map(Self::of).collect::<Option<_>>()?;
        Some(self)
    }

    /// This stamp for the game's own archive only.
    pub fn alone(mut self) -> Self {
        self.folders.clear();
        self
    }

    /// The loose folders [`with_folders`](Self::with_folders) measured.
    pub fn folders(&self) -> &[ArchiveStamp] {
        &self.folders
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn size(&self) -> u64 {
        self.size
    }

    pub fn mtime(&self) -> u64 {
        self.mtime
    }

    /// Files and folders in a directory archive. Zero for a file.
    pub fn entries(&self) -> u64 {
        self.entries
    }
}

/// The hash every file identity key is made of: an optional salt, an optional
/// namespace, then the stamp. Which of the first two a family of keys has is part
/// of its name on disk, so it cannot be tidied into one shape.
fn stamp_hash(salt: Option<u32>, kind: Option<&str>, stamp: &ArchiveStamp) -> String {
    let mut h = DefaultHasher::new();
    if let Some(salt) = salt {
        salt.hash(&mut h);
    }
    if let Some(kind) = kind {
        kind.hash(&mut h);
    }
    stamp.path.hash(&mut h);
    stamp.size.hash(&mut h);
    stamp.mtime.hash(&mut h);
    // Left out for a file, whose keys are the ones already on disk.
    if stamp.entries > 0 {
        stamp.entries.hash(&mut h);
    }
    // Left out for a game with no loose folder among its dependencies.
    if !stamp.folders.is_empty() {
        let mut folders = DefaultHasher::new();
        for folder in &stamp.folders {
            stamp_hash(None, None, folder).hash(&mut folders);
        }
        folders.finish().hash(&mut h);
    }
    format!("{:016x}", h.finish())
}

/// An info cache key: the cache version, the namespace and the stamp.
fn info_key(stamp: &ArchiveStamp, kind: &str) -> String {
    stamp_hash(Some(INFO_CACHE_VERSION), Some(kind), stamp)
}

/// What is inside the loose folders a game is read from, for the keys made of the
/// engine's checksum. The engine works a folder's checksum out again only when
/// the folder itself or its `modinfo.lua` changes (#7069). `None` when they are
/// all files, whose checksum does move with them, so the keys are the ones
/// already on disk.
pub fn folder_key(stamp: &ArchiveStamp) -> Option<String> {
    (stamp.entries > 0 || !stamp.folders.is_empty()).then(|| info_key(stamp, KIND_FOLDER))
}

/// A game's info blob.
pub fn game_key(stamp: &ArchiveStamp) -> String {
    info_key(stamp, KIND_GAME)
}

/// A game's reusable unit dataset blob, apart from `game_key` so the two for one
/// archive never collide.
pub fn dataset_key(stamp: &ArchiveStamp) -> String {
    info_key(stamp, KIND_DATASET)
}

/// Salts the keys of a unit list read for one match's setup (issue #3847). Bump
/// when the Lua that stands in for the engine's team and option functions
/// changes, or the rules for refusing a definition do, so a list read under the
/// old ones is read again. The unit dataset's own key does not carry it.
///
/// 2: the read now gives `math.random` a fixed answer (#4926), and a list kept
/// under 1 lacks every definition whose script draws a number, which for Beyond
/// All Reason is 36 and moves every id after them.
pub const MATCH_LIST_VERSION: u32 = 2;

/// The unit list a game gives for one match setup. `setup` is the setup's
/// canonical text (`MatchSetup::canonical`). Apart from [`dataset_key`], which
/// stays the key of the read with no setup, so reading a replay never moves or
/// rebuilds the blob the unit pages use.
pub fn match_list_key(stamp: &ArchiveStamp, setup: &str) -> String {
    let mut h = DefaultHasher::new();
    MATCH_LIST_VERSION.hash(&mut h);
    info_key(stamp, KIND_MATCH_LIST).hash(&mut h);
    setup.hash(&mut h);
    format!("m{:016x}", h.finish())
}

/// What a game says that decides whether a setup changes its unit list: its
/// mod options' defaults and its Lua AIs (`MatchFacts`).
pub fn match_facts_key(stamp: &ArchiveStamp) -> String {
    let mut h = DefaultHasher::new();
    MATCH_LIST_VERSION.hash(&mut h);
    info_key(stamp, KIND_MATCH_FACTS).hash(&mut h);
    format!("f{:016x}", h.finish())
}

/// The sha256 of a map archive's own bytes, which is the catalog's `source_hash`
/// (issue #1737).
pub fn archive_hash_key(stamp: &ArchiveStamp) -> String {
    info_key(stamp, KIND_ARCHIVE_HASH)
}

/// The key built from a map's versioned name and the map file inside its
/// archive. Costs no stat and no hash of the archive. A new release of a map
/// carries a new versioned name, so the key changes with it. In practice this is
/// the key almost every map has, because the archive path does not resolve for a
/// map's versioned name.
fn map_name_key(kind: &str, map_name: &str, file_name: &str) -> String {
    let mut h = DefaultHasher::new();
    INFO_CACHE_VERSION.hash(&mut h);
    kind.hash(&mut h);
    map_name.hash(&mut h);
    file_name.hash(&mut h);
    format!("n{:016x}", h.finish())
}

/// The shared map identity: the archive's stamp where it resolves, otherwise the
/// map's versioned name with its file name. `None` when neither is known.
fn map_identity(
    kind: &str,
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    match archive {
        Some(stamp) => Some(info_key(stamp, kind)),
        None => file_name.map(|file| map_name_key(kind, map_name, file)),
    }
}

/// A map's info blob (its options and checksum).
pub fn map_info_key(
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    map_identity(KIND_MAP, archive, map_name, file_name)
}

/// A map's `mapinfo` metadata blob, apart from `map_info_key`.
pub fn map_meta_key(
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    map_identity(KIND_MAP_META, archive, map_name, file_name)
}

/// A map's skybox record (issue #3736), apart from the other map blobs. The same
/// identity as they have: the archive's stamp where it resolves, otherwise the
/// versioned name and the map file name.
pub fn map_skybox_key(
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    map_identity(KIND_MAP_SKYBOX, archive, map_name, file_name)
}

/// The features a map places, from its `.smf` and from the feature placer's Lua
/// (issues #5837 and #5849), apart from the other map blobs and with the same
/// identity as they have.
pub fn map_features_key(
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    map_identity(KIND_MAP_FEATURES, archive, map_name, file_name)
}

/// An archive's member tree (issue #3736). A game's archive resolves, so it is
/// keyed on its stamp. A map is listed by its versioned name, which usually does
/// not resolve, so it is keyed on that name and its map file name instead.
pub fn archive_tree_key(
    archive: Option<&ArchiveStamp>,
    name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    map_identity(KIND_ARCHIVE_TREE, archive, name, file_name)
}

/// A skirmish AI list: the engine library's stamp, because the native AIs ship
/// with the engine, and the game archive's when a game is given, because its Lua
/// AIs ship with the game.
pub fn skirmish_key(engine: &ArchiveStamp, game: Option<&ArchiveStamp>) -> String {
    let engine = stamp_hash(Some(INFO_CACHE_VERSION), Some(KIND_SKIRMISH_ENGINE), engine);
    let game = match game {
        Some(stamp) => stamp_hash(Some(INFO_CACHE_VERSION), Some(KIND_SKIRMISH_GAME), stamp),
        None => String::new(),
    };
    let mut h = DefaultHasher::new();
    INFO_CACHE_VERSION.hash(&mut h);
    "skirmishai".hash(&mut h);
    engine.hash(&mut h);
    game.hash(&mut h);
    format!("a{:016x}", h.finish())
}

/// The name a map's pictures and their records go under in the thumbnail cache:
/// the archive's stamp where it resolves, otherwise the map's versioned name and
/// file name. Neither route hashes an archive, so keying a whole library costs
/// nothing.
///
/// No salt and no namespace, unlike the info cache, because the thumbnail cache
/// has always been keyed this way and its file names carry the rest.
pub fn thumb_key(
    archive: Option<&ArchiveStamp>,
    map_name: &str,
    file_name: Option<&str>,
) -> Option<String> {
    match archive {
        Some(stamp) => Some(stamp_hash(None, None, stamp)),
        None => file_name.map(|file| {
            let mut h = DefaultHasher::new();
            map_name.hash(&mut h);
            file.hash(&mut h);
            format!("n{:016x}", h.finish())
        }),
    }
}

/// The base every unit model cache file under one game is named after.
pub fn model_key(stamp: &ArchiveStamp) -> String {
    stamp_hash(Some(MODEL_CACHE_VERSION), None, stamp)
}

/// The base every build icon record under one game is named after.
pub fn buildpic_key(stamp: &ArchiveStamp) -> String {
    stamp_hash(Some(BUILDPIC_CACHE_VERSION), None, stamp)
}

/// The base the unit icon type record and pictures under one game are named
/// after. These files share the build icon cache directory, so the key carries a
/// namespace and never equals [`buildpic_key`].
pub fn unit_icons_key(stamp: &ArchiveStamp) -> String {
    stamp_hash(Some(UNIT_ICONS_CACHE_VERSION), Some("uniticons"), stamp)
}

/// The base every faction logo record under one game is named after.
pub fn faction_logo_key(stamp: &ArchiveStamp) -> String {
    stamp_hash(Some(FACTION_LOGO_CACHE_VERSION), None, stamp)
}

/// The name a game's header art goes under.
pub fn header_key(stamp: &ArchiveStamp) -> String {
    stamp_hash(Some(HEADER_CACHE_VERSION), None, stamp)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Every expected value below was produced by the worker's own key code before
    // it moved here, over a game archive of 14 bytes and a map archive of 13, both
    // modified at 1_700_000_000, under /tmp/coilbox-golden-keys. If one of these
    // changes, every entry already on a user's machine stops being found.

    fn game() -> ArchiveStamp {
        ArchiveStamp::new("/tmp/coilbox-golden-keys/stubgame.sdz", 14, 1_700_000_000)
    }

    fn map() -> ArchiveStamp {
        ArchiveStamp::new(
            "/tmp/coilbox-golden-keys/stubmap_1.0.sd7",
            13,
            1_700_000_000,
        )
    }

    const MAP_NAME: &str = "Stub Map 1.0";
    const MAP_FILE: &str = "maps/stubmap.smf";

    #[test]
    fn a_game_s_keys_are_the_ones_the_worker_wrote_before() {
        // The info and dataset moved on purpose, to `game-2` and `unitdataset-2`,
        // and the models to version 6.
        assert_eq!(game_key(&game()), "ed7f179ad7ea4c6f");
        assert_eq!(dataset_key(&game()), "86cf0755c16a887c");
        assert_eq!(archive_hash_key(&game()), "8ab2d4375215d94e");
        assert_eq!(model_key(&game()), "258d332e77b5f9b0");
        assert_eq!(buildpic_key(&game()), "d79fec1abd8cf793");
        assert_eq!(faction_logo_key(&game()), "3424bfae2fdee0a1");
        assert_eq!(header_key(&game()), "7628cfa0c7249680");
    }

    /// The icon type files sit in the build icon cache directory, so a key that
    /// matched the build icon key would let their records overwrite each other.
    #[test]
    fn the_unit_icons_key_is_not_the_build_icon_key() {
        assert_ne!(unit_icons_key(&game()), buildpic_key(&game()));
        assert_eq!(unit_icons_key(&game()), unit_icons_key(&game()));
    }

    #[test]
    fn a_map_with_an_archive_path_keys_on_the_archive() {
        let map = map();
        assert_eq!(
            map_info_key(Some(&map), MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("37905c8903201289")
        );
        assert_eq!(
            map_meta_key(Some(&map), MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("80e63fd3750e1eb2")
        );
        assert_eq!(
            thumb_key(Some(&map), MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("0dde0cbf4435cd1d")
        );
    }

    #[test]
    fn a_map_with_no_archive_path_keys_on_its_name_and_file() {
        assert_eq!(
            map_info_key(None, MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("n12cbf01c31c71943")
        );
        assert_eq!(
            map_meta_key(None, MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("n89fb40c285e39237")
        );
        assert_eq!(
            thumb_key(None, MAP_NAME, Some(MAP_FILE)).as_deref(),
            Some("n8d63f7c9a99a50dc")
        );
    }

    #[test]
    fn a_map_with_neither_has_no_key() {
        assert_eq!(map_info_key(None, MAP_NAME, None), None);
        assert_eq!(map_meta_key(None, MAP_NAME, None), None);
        assert_eq!(thumb_key(None, MAP_NAME, None), None);
    }

    #[test]
    fn a_record_written_under_an_older_cache_version_is_under_another_key() {
        let map = map();
        assert_ne!(
            header_key(&game()),
            stamp_hash(Some(HEADER_CACHE_VERSION - 1), None, &game())
        );
        assert_ne!(
            map_meta_key(Some(&map), MAP_NAME, None).unwrap(),
            stamp_hash(Some(INFO_CACHE_VERSION - 1), Some(KIND_MAP_META), &map)
        );
    }

    #[test]
    fn the_skybox_and_tree_keys_are_their_own_and_follow_the_map_identity() {
        let map = map();
        let skybox = map_skybox_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap();
        let tree = archive_tree_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap();
        let features = map_features_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap();
        for other in [
            map_info_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap(),
            map_meta_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap(),
            thumb_key(Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap(),
        ] {
            assert_ne!(skybox, other);
            assert_ne!(tree, other);
            assert_ne!(features, other);
        }
        assert_ne!(skybox, tree);
        assert_ne!(features, skybox);
        assert_ne!(features, tree);
        assert_eq!(map_features_key(None, MAP_NAME, None), None);
        assert_ne!(
            features,
            map_identity("mapfeatures", Some(&map), MAP_NAME, Some(MAP_FILE)).unwrap(),
            "an entry from before the feature placer's list was read is not this one"
        );

        let by_name = map_skybox_key(None, MAP_NAME, Some(MAP_FILE)).unwrap();
        assert!(
            by_name.starts_with('n'),
            "{by_name} is not a name based key"
        );
        assert!(archive_tree_key(None, MAP_NAME, Some(MAP_FILE))
            .unwrap()
            .starts_with('n'));
        assert_eq!(map_skybox_key(None, MAP_NAME, None), None);
        assert_eq!(archive_tree_key(None, MAP_NAME, None), None);

        let touched = ArchiveStamp::new(map.path(), map.size(), map.mtime() + 1);
        assert_ne!(
            skybox,
            map_skybox_key(Some(&touched), MAP_NAME, Some(MAP_FILE)).unwrap()
        );
        assert_ne!(
            tree,
            archive_tree_key(Some(&touched), MAP_NAME, Some(MAP_FILE)).unwrap()
        );
    }

    #[test]
    fn a_skirmish_list_keys_on_the_engine_and_the_game() {
        let engine = ArchiveStamp::new(
            "/tmp/coilbox-golden-keys/stubmap_1.0.sd7",
            13,
            1_700_000_000,
        );
        assert_eq!(skirmish_key(&engine, Some(&game())), "ac5969a5a89954b4a");
        assert_eq!(skirmish_key(&engine, None), "a74ba56fd8d3499e2");
    }

    #[test]
    fn a_changed_size_or_time_is_a_different_key() {
        let before = game();
        let grown = ArchiveStamp::new(before.path(), before.size() + 1, before.mtime());
        let touched = ArchiveStamp::new(before.path(), before.size(), before.mtime() + 1);
        assert_ne!(game_key(&before), game_key(&grown));
        assert_ne!(game_key(&before), game_key(&touched));
        assert_ne!(model_key(&before), model_key(&grown));
        assert_ne!(
            thumb_key(Some(&before), MAP_NAME, None),
            thumb_key(Some(&touched), MAP_NAME, None)
        );
    }

    #[test]
    fn a_stamp_read_from_disk_carries_the_files_size_and_time() {
        let dir = std::env::temp_dir().join(format!("coilbox-cachekey-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let file = dir.join("a.sdz");
        std::fs::write(&file, b"seven b").expect("write");

        let stamp = ArchiveStamp::of(&file).expect("a stamp");
        assert_eq!(stamp.size(), 7);
        assert_eq!(stamp.path(), file);
        assert!(ArchiveStamp::of(&dir.join("missing.sdz")).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A loose game with one unit file in a subfolder, in a folder of its own.
    fn a_loose_game(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-cachekey-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sdd = dir.join("game.sdd");
        std::fs::create_dir_all(sdd.join("units")).expect("dir");
        std::fs::write(sdd.join("units/a.lua"), b"return {}").expect("unit");
        sdd
    }

    /// Issue #6767: the folder's own size and time do not move when a file in a
    /// subfolder is edited, so the units from before the edit kept coming back.
    #[test]
    fn a_file_edited_inside_a_loose_game_is_a_different_key() {
        let sdd = a_loose_game("edit");
        let before = ArchiveStamp::of(&sdd).expect("a stamp");
        assert_eq!(
            dataset_key(&before),
            dataset_key(&ArchiveStamp::of(&sdd).unwrap()),
            "an unchanged folder keeps its key"
        );

        std::fs::write(sdd.join("units/a.lua"), b"return { a = {} }").expect("edit");
        let after = ArchiveStamp::of(&sdd).expect("a stamp");
        assert_ne!(dataset_key(&before), dataset_key(&after));
        assert_ne!(game_key(&before), game_key(&after));
        assert_ne!(model_key(&before), model_key(&after));
        assert_ne!(folder_key(&before), folder_key(&after));
        let _ = std::fs::remove_dir_all(sdd.parent().unwrap());
    }

    #[test]
    fn a_folder_added_to_a_loose_game_is_a_different_key() {
        let sdd = a_loose_game("add");
        let before = ArchiveStamp::of(&sdd).expect("a stamp");
        // Empty, with the time of its parent put back, so only the count moves.
        let time = std::fs::metadata(&sdd).unwrap().modified().unwrap();
        std::fs::create_dir(sdd.join("units/more")).expect("add");
        for folder in [sdd.join("units/more"), sdd.join("units")] {
            std::fs::File::open(folder)
                .and_then(|f| f.set_modified(time))
                .expect("put the time back");
        }
        assert_ne!(
            dataset_key(&before),
            dataset_key(&ArchiveStamp::of(&sdd).unwrap())
        );
        let _ = std::fs::remove_dir_all(sdd.parent().unwrap());
    }

    /// The engine skips every file and folder whose name starts with a dot, so a
    /// `git fetch` or a Finder window changes nothing it reads.
    #[test]
    fn a_hidden_file_in_a_loose_game_does_not_change_its_key() {
        let sdd = a_loose_game("hidden");
        let before = ArchiveStamp::of(&sdd).expect("a stamp");
        let time = std::fs::metadata(&sdd).unwrap().modified().unwrap();
        std::fs::create_dir(sdd.join(".git")).expect("dir");
        std::fs::write(sdd.join(".git/index"), b"changed by git").expect("index");
        std::fs::write(sdd.join("units/.DS_Store"), b"written by Finder").expect("file");
        for folder in [sdd.join("units"), sdd.clone()] {
            std::fs::File::open(folder)
                .and_then(|f| f.set_modified(time))
                .expect("put the time back");
        }
        assert_eq!(
            dataset_key(&before),
            dataset_key(&ArchiveStamp::of(&sdd).unwrap())
        );

        std::fs::write(sdd.join(".git/index"), b"changed by git again").expect("index");
        assert_eq!(
            dataset_key(&before),
            dataset_key(&ArchiveStamp::of(&sdd).unwrap())
        );
        let _ = std::fs::remove_dir_all(sdd.parent().unwrap());
    }
}
