//! Archive browsing: list an archive's members (`tree`) and read a single member
//! for preview (`file`). Both go through unitsync's VFS (`OpenArchive` +
//! `FindFilesArchive`/`ReadArchiveFile`), so `.sd7`/`.sdz`/`.sdd` and rapid-pool
//! `.sdp` packages are read uniformly — each in its own one-shot `Init` session.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::model::{
    ArchiveExtractOutput, ArchiveFileEntry, ArchiveFileOutput, ArchiveMember, ArchiveMembersOutput,
    ArchiveTreeOutput, GameHeaderItem, GameHeadersOutput, MapSkyboxOutput,
};
use base64::Engine;
use coilbox_unitsync_worker::cached::{self, read_header_cache, HeaderState};
use coilbox_unitsync_worker::cachekey;
use std::collections::HashMap;
use std::path::Path;

/// Text members are previewed up to 512 KiB; larger ones report as too large.
const TEXT_CAP: usize = 512 * 1024;
/// Image members are previewed up to 8 MiB.
const IMAGE_CAP: usize = 8 * 1024 * 1024;
/// The most a raw read returns: one file of a hand-made map folder that a game
/// carries (issue #3603). It is the same number as `MAX_UNPACKED_BYTES` in
/// `crates/coilbox-unzip/src/lib.rs`, the most a map zip may
/// unpack to, because a map folder holds the same files whichever way it ships.
/// The reasoning for the number is written beside that constant. One file can
/// never be more than the whole folder, so a member past this is refused.
const RAW_CAP: usize = 256 * 1024 * 1024;
/// Audio members are previewed up to 16 MiB (voice lines and short cues). A
/// bigger track still plays fine in-game, it is just too large to round-trip
/// as a data URL for preview.
const AUDIO_CAP: usize = 16 * 1024 * 1024;
/// Game-header loadpictures are read up to this size before downscaling. 4K PNGs
/// run ~12 MiB (past the preview cap), so the header cap is larger; anything
/// beyond it is treated as unusable rather than decoded.
const HEADER_READ_CAP: usize = 64 * 1024 * 1024;
/// Downscaled header art fits within this box (1080p), preserving aspect ratio.
const HEADER_MAX_W: u32 = 1920;
const HEADER_MAX_H: u32 = 1080;
/// JPEG quality for downscaled header art.
const HEADER_JPEG_QUALITY: u8 = 90;
/// How much of a candidate archive's `mapinfo.lua` is read when two archives
/// hold one `.smf` and only the declared name tells them apart. The map's own
/// `name` is at the top of the file, so this reaches it on any real map while
/// refusing to pull a whole generated file into memory.
const MAPINFO_CAP: usize = 64 * 1024;

/// List every member of `archive` as `(path, size)`, plus its on-disk path.
pub fn tree(lib: &str, archive_name: &str, cache_dir: Option<&Path>) -> ArchiveTreeOutput {
    match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(us) => tree_in(&us, archive_name, cache_dir),
        Err(e) => ArchiveTreeOutput {
            errors: vec![e],
            ..Default::default()
        },
    }
}

/// [`tree`] over a library that is already loaded, which is what lets a test
/// run it against the stand-in.
fn tree_in(us: &Unitsync, archive_name: &str, cache_dir: Option<&Path>) -> ArchiveTreeOutput {
    us.init(false, 0);
    let mut errors = us.drain_errors();

    // A tree the plugin could not find for lack of the scan's names may still be
    // saved, and finding it here skips the mount and the checksum (issue #3736).
    let key = infocache::archive_tree_key(us, archive_name);
    let saved = cache_dir.zip(key.as_deref());
    if let Some(hit) = saved.and_then(|(dir, key)| cached::current_tree(dir, key, archive_name)) {
        us.uninit();
        return hit;
    }

    let open_path = resolve_open_path(us, archive_name);
    // Resolution may probe several candidate archives; discard their diagnostics.
    let _ = us.drain_errors();
    let archive_path = open_path
        .as_deref()
        .and_then(|p| absolute_archive_path(us, p));

    let mut opened = false;
    let files = match open_path.as_deref().and_then(|p| us.open_archive(p)) {
        Some(handle) => {
            opened = true;
            let mut files: Vec<ArchiveFileEntry> = us
                .list_archive_files(handle)
                .into_iter()
                .map(|(path, size)| ArchiveFileEntry { path, size })
                .collect();
            us.close_archive(handle);
            files.sort_by(|a, b| a.path.cmp(&b.path));
            files
        }
        None => {
            errors.push(format!("could not open archive {archive_name}"));
            Vec::new()
        }
    };

    // A zero CRC means "unknown" here, so omit it rather than show a misleading 0.
    let checksum = us
        .archive_checksum(archive_name)
        .filter(|&c| c != 0)
        .map(|c| format!("{c:08x}"));

    errors.extend(us.drain_errors());
    us.uninit();

    // Only a listing that read cleanly is saved, and only with the file it came
    // from, which the plugin checks before it believes the record.
    let source = archive_path
        .as_deref()
        .and_then(|p| cached::Source::of(Path::new(p)));
    if let (true, true, Some((dir, key)), Some(source)) = (opened, errors.is_empty(), saved, source)
    {
        infocache::write(
            dir,
            key,
            &cached::CachedTree {
                version: cached::TREE_VERSION,
                archive: archive_name.to_string(),
                source,
                files: files
                    .iter()
                    .map(|f| ArchiveFileEntry {
                        path: f.path.clone(),
                        size: f.size,
                    })
                    .collect(),
                archive_path: archive_path.clone(),
                checksum: checksum.clone(),
            },
        );
    }

    ArchiveTreeOutput {
        files,
        archive_path,
        checksum,
        errors,
    }
}

/// The name the archive holding a game declares for itself, which is what a hub
/// row's `source_archive` carries (issue #1678).
///
/// The versioned name from modinfo, not the file name on disk, and the two are
/// not the same thing. Beyond All Reason installs through the rapid pool, so its
/// file is `ded9b29714a05164e4b4523b09809af2.sdp`, an md5 of the package's
/// contents. That names the file exactly and says nothing a person or a later
/// re-encode pass can use, while `Beyond All Reason test-30922-8064a43` names the
/// build. It is also the same string on every honest install of that build,
/// however it was installed, which is what coilbox-hub#116's anomaly check needs:
/// it only compares source bytes between rows that agree on this field, so a
/// value that moved with the install route would take the check off for anyone
/// who downloaded the archive rather than pulling it from rapid.
///
/// `GetPrimaryModArchiveList` gives the game's own archive first and its
/// dependencies after, so this is the archive the build pic was read out of.
/// `buildpic::resolve` opens the primary archive and nothing else, so the two
/// cannot come apart.
pub(crate) fn archive_name_for_game(us: &Unitsync, game_archive: &str) -> String {
    (0..us.mod_count())
        .find(|&i| us.mod_archive(i).as_deref() == Some(game_archive))
        .and_then(|i| us.mod_archives(i).into_iter().next())
        .unwrap_or_else(|| game_archive.to_string())
}

/// The same for the archive holding a map, which `GetMapArchiveName` already
/// reports under its versioned name.
///
/// That name is the map's own, so a map row's `source_archive` repeats its
/// `map_name`. That is not a stand-in for something better: coilbox-hub#100 makes
/// the versioned map name the whole of a map's identity precisely because a map
/// archive holds one map and is named after it, so there is nothing else about
/// the archive left to say.
///
/// The map's own archive comes first and `mapHelper` and friends after, so this
/// is the archive the infomap was read out of rather than one it depends on.
pub(crate) fn archive_name_for_map(us: &Unitsync, map_name: &str) -> String {
    us.map_archives(map_name)
        .into_iter()
        .next()
        .unwrap_or_else(|| map_name.to_string())
}

/// The absolute path of the archive file holding `map_name`, for a caller that
/// needs the bytes rather than a handle: the catalog's `source_hash` is over
/// them and its `archive_filename` is the file's own name (issue #1732).
///
/// `None` for a map whose archive is not a file under `maps/`, and for one this
/// cannot pick an archive for with certainty. A map installed through the rapid
/// pool or unpacked as a directory has no file to hash, and a wrong answer would
/// put another archive's hash on a public row, so neither produces an entry.
///
/// This does not go through [`resolve_open_path`], which stops at the first
/// archive holding the map's `.smf` and is right to: an archive browser showing
/// the wrong one of two lookalike archives is a display fault, and a catalog
/// entry claiming the wrong one is a false fact about somebody's install.
pub(crate) fn map_archive_file(us: &Unitsync, map_index: i32, map_name: &str) -> Option<String> {
    MapArchives::for_one_map(us, map_index).file_for(us, map_index, map_name)
}

/// The map held by the archive file called `file_name` under `maps/`, as its
/// position in unitsync's list and its name, or `None` when there is none.
///
/// For a caller that has a file and does not know what it holds. Opens that one
/// archive for its `.smf` and looks for the map carrying it, rather than
/// indexing the whole library, then checks the map resolves back to this file so
/// a copy under another name is not mistaken for it.
pub(crate) fn map_in_archive_file(us: &Unitsync, file_name: &str) -> Option<(i32, String)> {
    let candidate = us
        .list_vfs_dir("maps", "*", "r")
        .into_iter()
        .filter(|c| is_archive_file(c) && !is_working_folder(c))
        .find(|c| Path::new(c).file_name().and_then(|n| n.to_str()) == Some(file_name))?;
    let handle = us.open_archive(&candidate)?;
    let smfs: Vec<String> = us
        .list_archive_files(handle)
        .into_iter()
        .map(|(path, _)| path.to_lowercase())
        .filter(|path| path.ends_with(".smf"))
        .collect();
    us.close_archive(handle);
    (0..us.map_count()).find_map(|i| {
        let smf = us.map_file_name(i)?.to_lowercase();
        if !smfs.iter().any(|held| same_member(held, &smf)) {
            return None;
        }
        let name = us.map_name(i)?;
        let file = map_archive_file(us, i, &name)?;
        (Path::new(&file).file_name().and_then(|n| n.to_str()) == Some(file_name))
            .then_some((i, name))
    })
}

/// Which archive under `maps/` holds each `.smf`, read once.
///
/// A walk over the whole library needs this and a single map does not, which is
/// the whole of why it is a type. Resolving one map means opening archives until
/// one holds its `.smf`, so three thousand maps resolved one at a time is
/// millions of archive opens. Built once it is one open each.
///
/// Working folders are left out of both passes (issue #1890). What this names is
/// what the map catalog sends the hub, and a `.sdd` is a map somebody is still
/// making. The engine's raw listing would not hand one over anyway, since it asks
/// for files and a `.sdd` is a directory, but the rule is stated here rather than
/// left resting on that.
pub(crate) struct MapArchives {
    /// Lowercased `.smf` path to every archive holding one. More than one is the
    /// case [`MapArchives::file_for`] has to break a tie in.
    by_smf: HashMap<String, Vec<String>>,
}

impl MapArchives {
    /// One pass over every archive under `maps/`.
    pub(crate) fn index(us: &Unitsync) -> Self {
        let mut by_smf: HashMap<String, Vec<String>> = HashMap::new();
        for candidate in us.list_vfs_dir("maps", "*", "r") {
            if !is_archive_file(&candidate) || is_working_folder(&candidate) {
                continue;
            }
            let Some(handle) = us.open_archive(&candidate) else {
                continue;
            };
            for (path, _) in us.list_archive_files(handle) {
                if path.to_lowercase().ends_with(".smf") {
                    by_smf
                        .entry(path.to_lowercase())
                        .or_default()
                        .push(candidate.clone());
                }
            }
            us.close_archive(handle);
        }
        Self { by_smf }
    }

    /// The archives holding one map\'s `.smf`, without reading the rest of the
    /// library. What a caller asking about a single map pays instead of the pass
    /// above.
    fn for_one_map(us: &Unitsync, map_index: i32) -> Self {
        let mut by_smf = HashMap::new();
        if let Some(smf) = us.map_file_name(map_index) {
            let holders = us
                .list_vfs_dir("maps", "*", "r")
                .into_iter()
                .filter(|c| is_archive_file(c) && !is_working_folder(c))
                .filter(|cand| match us.open_archive(cand) {
                    Some(h) => {
                        let hit = us
                            .list_archive_files(h)
                            .iter()
                            .any(|(p, _)| same_member(p, &smf));
                        us.close_archive(h);
                        hit
                    }
                    None => false,
                })
                .collect();
            by_smf.insert(smf.to_lowercase(), holders);
        }
        Self { by_smf }
    }

    /// The absolute path of the archive file holding this map, or `None` when
    /// there is none or the tie cannot be broken.
    pub(crate) fn file_for(&self, us: &Unitsync, map_index: i32, map_name: &str) -> Option<String> {
        let smf = us.map_file_name(map_index)?.to_lowercase();
        let candidates = self.by_smf.get(&smf)?;
        let chosen = match candidates.len() {
            0 => return None,
            1 => candidates[0].clone(),
            _ => the_one_that_says_it_is_this_map(us, candidates, map_name)?,
        };
        absolute_archive_path(us, &chosen).filter(|p| Path::new(p).is_file())
    }
}

/// Which of several archives holding one `.smf` is the archive for this map.
///
/// A map made from another map keeps its parent's `.smf` file name, so the file
/// name is not the signature it looks like: this library has `fullmetal.smf` in
/// both Full Metal Plate 1.7 and Houses of Tripolis 1.3, and picking the first
/// hit gave one of them the other's bytes.
///
/// So the tie is broken on what each archive says it is. A map's canonical name
/// is its `mapinfo.lua` `name` and `version` joined, which is what
/// `GetNameVersioned` returns and therefore what `GetMapName` answered with, so
/// the archive whose declared name opens the canonical name is this map's.
///
/// `None` when no candidate says so, or when more than one does. Both mean the
/// archive cannot be named with certainty, and the caller wants no answer rather
/// than a plausible one.
fn the_one_that_says_it_is_this_map(
    us: &Unitsync,
    candidates: &[String],
    map_name: &str,
) -> Option<String> {
    let declared: Vec<(&String, Option<String>)> = candidates
        .iter()
        .filter_map(|candidate| {
            let handle = us.open_archive(candidate)?;
            let mapinfo = us
                .list_archive_files(handle)
                .into_iter()
                .find(|(p, _)| same_member(p, "mapinfo.lua"))
                .and_then(|(p, _)| us.read_archive_member(handle, &p, MAPINFO_CAP))
                .map(|(_, bytes)| String::from_utf8_lossy(&bytes).into_owned());
            us.close_archive(handle);
            Some((candidate, mapinfo))
        })
        .collect();
    the_one_whose_mapinfo_names(&declared, map_name).cloned()
}

/// The tie-break in [`the_one_that_says_it_is_this_map`], given each archive's
/// `mapinfo.lua`.
///
/// Two releases of one map share a `name` and a `.smf`, and differ only in
/// `version`: Persepolis v1.3 and v1.5 are both `name = "Persepolis"` holding
/// `maps/persepolis.smf`. So the versioned name is tried first, built the way
/// the engine's `GetNameVersioned` builds it. A map whose version is not a
/// literal cannot be rebuilt that way, so the declared name opening the map's
/// name is the fallback.
fn the_one_whose_mapinfo_names<'a>(
    declared: &[(&'a String, Option<String>)],
    map_name: &str,
) -> Option<&'a String> {
    let wanted = map_name.to_lowercase();
    let only = |test: &dyn Fn(&str) -> bool| -> Option<&'a String> {
        let matched: Vec<&'a String> = declared
            .iter()
            .filter(|(_, mapinfo)| mapinfo.as_deref().is_some_and(test))
            .map(|(candidate, _)| *candidate)
            .collect();
        match matched.as_slice() {
            [one] => Some(*one),
            _ => None,
        }
    };
    only(&|mapinfo| {
        declared_versioned_name(mapinfo).is_some_and(|name| name.to_lowercase() == wanted)
    })
    .or_else(|| {
        only(&|mapinfo| {
            declared_map_name(mapinfo).is_some_and(|name| wanted.starts_with(&name.to_lowercase()))
        })
    })
}

/// The name unitsync lists a map under, rebuilt from its `mapinfo.lua`: `name`
/// and `version` joined by a space, or `name` alone when there is no version or
/// the name already holds it, as `ArchiveScanner.cpp` does.
fn declared_versioned_name(mapinfo: &str) -> Option<String> {
    let name = declared_map_name(mapinfo)?;
    Some(match declared_string(mapinfo, "version") {
        Some(version) if !name.contains(&version) => format!("{name} {version}"),
        _ => name,
    })
}

/// Which of `maps` are held by a loose working folder under `maps/`
/// (issue #1890).
///
/// The names, not the indices, because a map installed twice answers to one name
/// and the seed corpus is keyed on that name. A name in here is dropped whole,
/// even where a packed install of the same map sits beside the folder, and that
/// is deliberate rather than blunt: unitsync's map API is keyed on the name from
/// end to end, so an extractor asked for "AcidicQuarry 5.17" reads whichever of
/// the two archives the scanner indexed first and nothing here can say which.
/// Sending a picture that might have come out of somebody's working copy is the
/// thing this closes, so the map contributes nothing until the folder goes.
///
/// Found through `InitSubDirsVFS` rather than the file listing every other
/// archive lookup uses, because a `.sdd` is a directory and the raw file listing
/// leaves directories out. That is also why [`MapArchives`] can never name one.
///
/// A folder claims a map by the `name` its `mapinfo.lua` declares, the same test
/// [`the_one_that_says_it_is_this_map`] breaks a tie with, because that name is
/// what unitsync built the map's versioned name out of. A folder with no
/// `mapinfo.lua` is an SMD era map whose name the engine took from the `.smf`, so
/// that one falls back to matching the `.smf` member instead.
pub(crate) fn maps_in_working_folders(
    us: &Unitsync,
    maps: &[(i32, String)],
) -> std::collections::HashSet<String> {
    let mut held = std::collections::HashSet::new();
    for folder in us.list_vfs_subdirs("maps", "*", "r") {
        if !is_working_folder(&folder) {
            continue;
        }
        let Some(handle) = us.open_archive(folder.trim_end_matches(['/', '\\'])) else {
            continue;
        };
        let members: Vec<String> = us
            .list_archive_files(handle)
            .into_iter()
            .map(|(path, _)| path)
            .collect();
        let declared = members
            .iter()
            .find(|p| same_member(p, "mapinfo.lua"))
            .and_then(|p| us.read_archive_member(handle, p, MAPINFO_CAP))
            .map(|(_, bytes)| String::from_utf8_lossy(&bytes).into_owned())
            .as_deref()
            .and_then(declared_map_name);
        us.close_archive(handle);

        for (index, name) in maps {
            let claimed = match &declared {
                Some(declared) => name.to_lowercase().starts_with(&declared.to_lowercase()),
                None => us
                    .map_file_name(*index)
                    .is_some_and(|smf| members.iter().any(|p| same_member(p, &smf))),
            };
            if claimed {
                held.insert(name.clone());
            }
        }
    }
    held
}

/// The map's own `name` out of a `mapinfo.lua`, read as a literal.
///
/// The first whole-word `name =` wins, which is the map's: the per terrain type
/// `name` entries come after it, by the convention
/// `tauri-plugin-coilbox-mapconv`'s own scanner relies on. A computed name is not
/// read at all, and a map with one is left for the caller to give up on rather
/// than guessed at.
fn declared_map_name(mapinfo: &str) -> Option<String> {
    declared_string(mapinfo, "name")
}

/// The first whole-word `key =` in a `mapinfo.lua` whose value is a non-empty
/// string literal.
fn declared_string(mapinfo: &str, key: &str) -> Option<String> {
    let bytes = mapinfo.as_bytes();
    let len = key.len();
    for at in 0..bytes.len().saturating_sub(len) {
        if !bytes[at..at + len].eq_ignore_ascii_case(key.as_bytes()) {
            continue;
        }
        if at > 0 && is_lua_ident(bytes[at - 1]) {
            continue;
        }
        let mut i = at + len;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || bytes[i] != b'=' {
            continue;
        }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let Some(&quote) = bytes.get(i) else { continue };
        if quote != b'"' && quote != b'\'' {
            continue;
        }
        // The quotes are ASCII, so both offsets are character boundaries and the
        // slice holds whatever the map wrote between them.
        let Some(close) = bytes[i + 1..].iter().position(|&b| b == quote) else {
            continue;
        };
        let name = mapinfo[i + 1..i + 1 + close].trim();
        if !name.is_empty() {
            return Some(name.to_string());
        }
    }
    None
}

fn is_lua_ident(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// Read one member out of an archive file, by a name matched the way the VFS
/// matches it.
///
/// `archive_file` is a path [`map_archive_file`] resolved, and `member` is the
/// name something else reported, which may differ in case from the name the
/// archive's own directory holds (issue #1732). `None` when the archive will not
/// open, the member is not in it, or the read fails.
pub(crate) fn read_archive_member(
    us: &Unitsync,
    archive_file: &str,
    member: &str,
    cap: usize,
) -> Option<Vec<u8>> {
    let handle = us.open_archive(archive_file)?;
    let found = us
        .list_archive_files(handle)
        .into_iter()
        .find(|(path, _)| same_member(path, member))
        .map(|(path, _)| path);
    let read = found.and_then(|path| us.read_archive_member(handle, &path, cap));
    us.close_archive(handle);
    read.map(|(_, bytes)| bytes)
}

/// Resolve an archive's scan-reported `name` to a path `OpenArchive` accepts.
///
/// `OpenArchive` takes a VFS path/filename, not a name — and `GetArchivePath`
/// only resolves filename-form names. Games' primary archives are reported by
/// filename, so they resolve directly. Maps are reported by a *versioned display
/// name* (`GetMapArchiveName` returns `GetNameVersioned()`, e.g.
/// "AcidicQuarry 5.17"), which neither call can turn into a path. For those we
/// match the name to a map, take its `.smf` file as a signature, and find the
/// backing archive among the raw map archives — the only unitsync-API route from
/// a versioned name to an openable file. (Display-name *dependencies* that are
/// neither a map nor a filename, e.g. "Map Helper v1", stay unresolved.)
///
/// The `.smf` match is case-insensitive, because the two sides disagree and both
/// are right. `GetMapFileName` answers with the path the engine's map index
/// recorded and an archive lists the name its own directory holds, so Great
/// Divide V1 is `maps/Great_divide.smf` to one and `maps/Great_Divide.smf` to
/// the other. Spring's VFS matches paths case-insensitively itself, so an exact
/// comparison here was stricter than the thing it stands in for, and three of
/// this machine's 103 maps resolved to nothing because of it.
pub(crate) fn resolve_open_path(us: &Unitsync, name: &str) -> Option<String> {
    if let Some(dir) = us.archive_path(name) {
        return Some(Path::new(&dir).join(name).to_string_lossy().into_owned());
    }
    let smf = (0..us.map_count())
        .find(|&i| us.map_name(i).as_deref() == Some(name))
        .and_then(|i| us.map_file_name(i))?;
    let holds_it = |cand: &String| match us.open_archive(cand) {
        Some(h) => {
            let hit = us
                .list_archive_files(h)
                .iter()
                .any(|(p, _)| same_member(p, &smf));
            us.close_archive(h);
            hit
        }
        None => false,
    };
    let packed = us.list_vfs_dir("maps", "*", "r").into_iter();
    packed
        .filter(|c| is_archive_file(c))
        .find(holds_it)
        .or_else(|| {
            // The listing of files leaves a `.sdd` out, which is a folder.
            us.list_vfs_subdirs("maps", "*", "r")
                .iter()
                .map(|c| c.trim_end_matches(['/', '\\']).to_string())
                .filter(|c| is_working_folder(c))
                .find(holds_it)
        })
}

/// Whether two VFS paths name the same archive member, which Spring's own VFS
/// decides case-insensitively.
fn same_member(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Whether a VFS path looks like a map/game archive we can open (skips stray
/// files like `.DS_Store` that the raw listing also returns).
pub(crate) fn is_archive_file(path: &str) -> bool {
    let lower = path.to_lowercase();
    [".sd7", ".sdz", ".sdd", ".sdp"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

/// Whether an archive is a loose working folder rather than a release
/// (issue #1890).
///
/// A `.sdd` is a directory somebody is editing. It is the format you develop in
/// and never the format you hand to players, so its contents are half finished
/// by definition and coilbox does not send them anywhere other people read from.
///
/// A suffix test on the archive's own name, the same one `isSdd` in
/// `src/content/format.ts` applies on the frontend. The other three formats are
/// separate things rather than other names for this one: a rapid pool install is
/// a `.sdp`, which is a real install somebody plays, so nothing here touches it.
///
/// Trailing separators are trimmed because a directory listing carries one and a
/// file listing does not, and both spell the same folder.
pub(crate) fn is_working_folder(archive: &str) -> bool {
    archive
        .trim_end_matches(['/', '\\'])
        .to_lowercase()
        .ends_with(".sdd")
}

/// The absolute on-disk path for an openable archive path (which may be VFS-
/// relative, like `maps/foo.sd7`, or already absolute).
fn absolute_archive_path(us: &Unitsync, open_path: &str) -> Option<String> {
    let fname = Path::new(open_path)
        .file_name()?
        .to_string_lossy()
        .into_owned();
    let dir = us.archive_path(&fname)?;
    Some(Path::new(&dir).join(&fname).to_string_lossy().into_owned())
}

/// Read one member of `archive` for preview, classifying it by extension. With
/// `raw`, return the member's own bytes instead, as [`read_raw`] does.
pub fn file(lib: &str, archive_name: &str, inner: &str, raw: bool) -> ArchiveFileOutput {
    match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(us) => file_in(&us, archive_name, inner, raw),
        Err(e) => ArchiveFileOutput {
            kind: "binary".into(),
            failure: Some(e.clone()),
            errors: vec![e],
            ..Default::default()
        },
    }
}

/// [`file`] over a library that is already loaded, as [`tree_in`] is.
fn file_in(us: &Unitsync, archive_name: &str, inner: &str, raw: bool) -> ArchiveFileOutput {
    us.init(false, 0);
    let mut errors = us.drain_errors();

    let open_path = resolve_open_path(us, archive_name);
    // Resolution may probe several candidate archives; discard their diagnostics.
    let _ = us.drain_errors();
    let handle = open_path.and_then(|p| us.open_archive(&p));
    let out = match handle {
        Some(handle) => {
            let result = if raw {
                read_raw(us, handle, inner)
            } else {
                read_member(us, handle, inner)
            };
            us.close_archive(handle);
            result
        }
        None => ArchiveFileOutput {
            kind: "binary".into(),
            failure: Some(format!("could not open archive {archive_name}")),
            ..Default::default()
        },
    };

    errors.extend(out.failure.clone());
    errors.extend(us.drain_errors());
    us.uninit();

    ArchiveFileOutput { errors, ..out }
}

/// Read each of `members` whole as text, in one session with the archive opened
/// once (issue #4857). A member is matched the way the VFS matches it, and one
/// over [`RAW_CAP`] or not in the archive says so in its own `error`.
pub fn members(lib: &str, archive_name: &str, members: &[String]) -> ArchiveMembersOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return ArchiveMembersOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let mut errors = us.drain_errors();
    let open_path = resolve_open_path(&us, archive_name);
    let _ = us.drain_errors();
    let mut files = Vec::new();
    match open_path.and_then(|p| us.open_archive(&p)) {
        Some(handle) => {
            let listed: HashMap<String, String> = us
                .list_archive_files(handle)
                .into_iter()
                .map(|(path, _)| (path.to_lowercase(), path))
                .collect();
            for member in members {
                let read = listed
                    .get(&member.to_lowercase())
                    .ok_or_else(|| format!("{member} is not in the archive"))
                    .and_then(|inner| {
                        us.read_archive_member(handle, inner, RAW_CAP)
                            .ok_or_else(|| format!("could not read member {member}"))
                    })
                    .and_then(|(size, bytes)| {
                        if size > RAW_CAP as u64 {
                            Err(format!("{member} is too large to read"))
                        } else {
                            Ok(String::from_utf8_lossy(&bytes).into_owned())
                        }
                    });
                let (text, error) = match read {
                    Ok(text) => (Some(text), None),
                    Err(e) => (None, Some(e)),
                };
                files.push(ArchiveMember {
                    path: member.clone(),
                    text,
                    error,
                });
            }
            us.close_archive(handle);
        }
        None => errors.push(format!("could not open archive {archive_name}")),
    }
    errors.extend(us.drain_errors());
    us.uninit();
    ArchiveMembersOutput { files, errors }
}

/// Classify by extension, read up to the matching cap, and build the output.
fn read_member(us: &Unitsync, handle: i32, inner: &str) -> ArchiveFileOutput {
    let ext = inner
        .rsplit('.')
        .next()
        .filter(|e| !e.eq_ignore_ascii_case(inner)) // no extension
        .unwrap_or("")
        .to_lowercase();
    let (kind, cap) = classify(&ext);

    let Some((size, bytes)) = us.read_archive_member(handle, inner, cap) else {
        return ArchiveFileOutput {
            kind: "binary".into(),
            failure: Some(format!("could not read member {inner}")),
            ..Default::default()
        };
    };
    let oversize = size as usize > cap;

    match kind {
        Kind::Text if !oversize => ArchiveFileOutput {
            kind: "text".into(),
            text: Some(String::from_utf8_lossy(&bytes).into_owned()),
            size,
            truncated: false,
            ..Default::default()
        },
        // An image we can present to the browser: native formats pass through,
        // `.tga` is transcoded. A decode failure may mean the file isn't really an
        // image (e.g. a texture that's actually a mis-downloaded HTML page), so
        // fall back to a text preview when the bytes are UTF-8, else binary.
        Kind::Image if !oversize => match encode_preview_image(&ext, &bytes) {
            Some(data_url) => ArchiveFileOutput {
                kind: "image".into(),
                data_url: Some(data_url),
                size,
                truncated: false,
                ..Default::default()
            },
            None => text_fallback(&bytes, size).unwrap_or(ArchiveFileOutput {
                kind: "binary".into(),
                size,
                truncated: false,
                ..Default::default()
            }),
        },
        // Audio browsers can play natively, so it passes straight through as a
        // data URL (no transcode, unlike the image path's `.tga` case).
        Kind::Audio if !oversize => match audio_mime(&ext) {
            Some(mime) => ArchiveFileOutput {
                kind: "audio".into(),
                data_url: Some(raw_data_url(mime, &bytes)),
                size,
                truncated: false,
                ..Default::default()
            },
            None => ArchiveFileOutput {
                kind: "binary".into(),
                size,
                truncated: false,
                ..Default::default()
            },
        },
        // Binary members, or previewable types that exceeded their cap.
        _ => ArchiveFileOutput {
            kind: "binary".into(),
            size,
            truncated: !matches!(kind, Kind::Binary) && oversize,
            ..Default::default()
        },
    }
}

/// Read a member's own bytes, up to [`RAW_CAP`], as an
/// `application/octet-stream` data URL. Nothing is transcoded, so a model, its
/// buffer and a picture over the image cap all come back as they are stored.
/// A member past the cap comes back `truncated` with no bytes.
fn read_raw(us: &Unitsync, handle: i32, inner: &str) -> ArchiveFileOutput {
    let Some((size, bytes)) = us.read_archive_member(handle, inner, RAW_CAP) else {
        return ArchiveFileOutput {
            kind: "binary".into(),
            failure: Some(format!("could not read member {inner}")),
            ..Default::default()
        };
    };
    raw_output(size, &bytes)
}

/// The output for a raw read of a member `size` bytes long.
fn raw_output(size: u64, bytes: &[u8]) -> ArchiveFileOutput {
    let truncated = size > RAW_CAP as u64;
    ArchiveFileOutput {
        kind: "binary".into(),
        data_url: (!truncated).then(|| raw_data_url("application/octet-stream", bytes)),
        size,
        truncated,
        ..Default::default()
    }
}

enum Kind {
    Text,
    Image,
    Audio,
    Binary,
}

/// Map an extension to a preview kind and its byte cap. `.tga`, `.pcx` and
/// `.dds` are decoded to PNG for preview, other formats browsers can't render
/// fall through to binary.
fn classify(ext: &str) -> (Kind, usize) {
    const TEXT: &[&str] = &[
        "lua", "txt", "cfg", "json", "xml", "ini", "md", "glsl", "h", "tdf", "smd", "fbi", "gui",
        "bos", "yml", "yaml", "csv", "html", "css", "js",
    ];
    const IMAGE: &[&str] = &["png", "jpg", "jpeg", "gif", "bmp", "tga", "pcx", "dds"];
    const AUDIO: &[&str] = &["ogg", "oga", "mp3", "wav", "flac", "opus", "m4a"];
    if TEXT.contains(&ext) {
        (Kind::Text, TEXT_CAP)
    } else if IMAGE.contains(&ext) {
        (Kind::Image, IMAGE_CAP)
    } else if AUDIO.contains(&ext) {
        (Kind::Audio, AUDIO_CAP)
    } else {
        (Kind::Binary, 0)
    }
}

/// The `audio/*` MIME type for a previewable audio extension, or `None` for an
/// extension `classify` never routes here.
fn audio_mime(ext: &str) -> Option<&'static str> {
    match ext {
        "ogg" | "oga" => Some("audio/ogg"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        "flac" => Some("audio/flac"),
        "opus" => Some("audio/opus"),
        "m4a" => Some("audio/mp4"),
        _ => None,
    }
}

/// Build a `data:` URL from a content type and raw bytes (the audio preview
/// path). The image path has its own encoder alongside the `.tga` transcode.
fn raw_data_url(content_type: &str, bytes: &[u8]) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
    format!("data:{content_type};base64,{b64}")
}

/// Reinterpret an undecodable "image" as text when its bytes are valid UTF-8 and
/// within the text cap. Catches assets mislabelled with an image extension (e.g.
/// an HTML error page saved as `.tga`).
fn text_fallback(bytes: &[u8], size: u64) -> Option<ArchiveFileOutput> {
    if size > TEXT_CAP as u64 {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    Some(ArchiveFileOutput {
        kind: "text".into(),
        text: Some(text.to_owned()),
        size,
        truncated: false,
        ..Default::default()
    })
}

/// Build a `data:` URL for an image member, or `None` if it can't be rendered.
/// Browser-native formats pass through as-is. `.tga`, `.pcx` and `.dds` are
/// decoded and re-encoded to PNG, since browsers render none of the three.
/// Returns `None` when one of those fails to decode.
fn encode_preview_image(ext: &str, bytes: &[u8]) -> Option<String> {
    let (mime, payload) = match ext {
        "png" => ("image/png", bytes.to_vec()),
        "jpg" | "jpeg" => ("image/jpeg", bytes.to_vec()),
        "gif" => ("image/gif", bytes.to_vec()),
        "bmp" => ("image/bmp", bytes.to_vec()),
        "tga" => ("image/png", tga_to_png(bytes)?),
        "pcx" => ("image/png", pcx_to_png(bytes)?),
        "dds" => ("image/png", dds_to_png(bytes)?),
        _ => return None,
    };
    // A decoded texture is many times the file it came from, and this crosses
    // the bridge in one message, so a picture that re-encodes past the cap the
    // read itself allows is treated as one there is no preview for.
    if payload.len() > IMAGE_CAP {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&payload);
    Some(format!("data:{mime};base64,{b64}"))
}

/// Decode TGA bytes and re-encode them as PNG. The alpha channel is dropped:
/// Spring's unit/map textures use it as a data channel (team-colour mask,
/// specular, ...) rather than transparency, so an alpha-aware preview renders
/// many of them fully transparent. Flattening to opaque RGB keeps the colour
/// content visible.
fn tga_to_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::load_from_memory_with_format(bytes, image::ImageFormat::Tga).ok()?;
    let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
    let mut png = std::io::Cursor::new(Vec::new());
    rgb.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(png.into_inner())
}

/// Decode PCX bytes and re-encode them as PNG. Alpha is kept, unlike
/// `tga_to_png`: the legacy games use PCX for build pics rather than for unit
/// textures, so the rare file that has an alpha plane means it as transparency.
fn pcx_to_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::DynamicImage::ImageRgba8(crate::pcx::decode(bytes)?);
    let mut png = std::io::Cursor::new(Vec::new());
    img.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(png.into_inner())
}

/// Decode DDS bytes and re-encode them as PNG. The decoder is the one the build
/// icons already use, through `coilbox-texture`.
///
/// Alpha is dropped for the reason `tga_to_png` gives, and the reason applies
/// harder here: `.dds` is what a game keeps its unit textures in, and those use
/// alpha as the team-colour mask. A build picture's alpha really is
/// transparency, so it loses its cut-out background and gains whatever is behind
/// the preview, which is a picture you can see rather than one you cannot.
fn dds_to_png(bytes: &[u8]) -> Option<Vec<u8>> {
    let img = image::DynamicImage::ImageRgba8(crate::texture::decode_texture("dds", bytes)?);
    let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
    let mut png = std::io::Cursor::new(Vec::new());
    rgb.write_to(&mut png, image::ImageFormat::Png).ok()?;
    Some(png.into_inner())
}

/// Read one member of `archive` in full and write its raw bytes to `dest` (used by
/// the download action). Unlike preview, this is uncapped and never transcodes.
pub fn extract(lib: &str, archive_name: &str, inner: &str, dest: &str) -> ArchiveExtractOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return ArchiveExtractOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let mut errors = us.drain_errors();

    let open_path = resolve_open_path(&us, archive_name);
    // Resolution may probe several candidate archives; discard their diagnostics.
    let _ = us.drain_errors();
    let handle = open_path.and_then(|p| us.open_archive(&p));
    let mut size = 0;
    match handle {
        Some(handle) => {
            match us.read_archive_member(handle, inner, usize::MAX) {
                // The destination's folder is made first. A save dialog always
                // picks one that exists, but unpacking a member into a layout
                // (the lego builder rebuilds `objects3d/` beside `unittextures/`
                // so a model finds its own textures) names folders that do not,
                // and failing on that would be a limit with nothing behind it.
                Some((real, bytes)) => match write_member(Path::new(dest), &bytes) {
                    Ok(()) => size = real,
                    Err(e) => errors.push(format!("could not write {dest}: {e}")),
                },
                None => errors.push(format!("could not read member {inner}")),
            }
            us.close_archive(handle);
        }
        None => errors.push(format!("could not open archive {archive_name}")),
    }

    errors.extend(us.drain_errors());
    us.uninit();

    ArchiveExtractOutput { size, errors }
}

/// Write a member's bytes, making the folder they go in if it is not there.
fn write_member(dest: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(dest, bytes)
}

/// Resolve every game's header art in one `Init` session, for the Games grid.
/// Mirrors `minimap::render_all`: the disk cache is keyed on a cheap file identity
/// (the primary archive's path + size + mtime) rather than the sync checksum, so
/// building art for the whole games list needs no per-game checksum work and keeps
/// the deferred-checksum scan cheap. A cache hit skips opening the archive.
pub fn game_headers(lib: &str, cache_dir: Option<&Path>) -> GameHeadersOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return GameHeadersOutput {
                headers: Vec::new(),
                errors: vec![e],
            }
        }
    };
    us.init(false, 0);
    let mut errors = us.drain_errors();

    let mut headers = Vec::new();
    for i in 0..us.mod_count() {
        let archive_name = us.mod_archive(i).unwrap_or_default();
        let info = us.mod_info(i);
        let name = info
            .get("name")
            .filter(|s| !s.is_empty())
            .cloned()
            .unwrap_or_else(|| archive_name.clone());
        let loadpicture = info.get("loadpicture").cloned().unwrap_or_default();

        // Cache is keyed on cheap file identity; `None` disables caching for this
        // game (it simply re-resolves).
        let key = game_cache_key(&us, &archive_name);
        let cache = cache_dir.zip(key.as_deref());

        if let Some((dir, key)) = cache {
            match read_header_cache(dir, key) {
                HeaderState::Hit(file) => {
                    headers.push(GameHeaderItem {
                        name,
                        file: Some(file),
                        data_url: None,
                    });
                    continue;
                }
                HeaderState::Negative => {
                    headers.push(GameHeaderItem {
                        name,
                        file: None,
                        data_url: None,
                    });
                    continue;
                }
                HeaderState::Miss => {}
            }
        }

        let jpeg = match resolve_open_path(&us, &archive_name)
            .as_deref()
            .and_then(|p| us.open_archive(p))
        {
            Some(handle) => {
                let art = resolve_header_member(&us, handle, &loadpicture);
                us.close_archive(handle);
                art
            }
            None => {
                errors.push(format!("could not open archive {archive_name}"));
                None
            }
        };
        // Archive-open/probe diagnostics are per-game noise, not scan errors.
        let _ = us.drain_errors();

        // The webview fetches a cached header over `coilbox://unitsyncheader/`, so
        // only art that never reached disk pays for base64 on the bridge.
        let mut file = None;
        if let Some((dir, key)) = cache {
            match &jpeg {
                Some(bytes) => file = write_header_hit(dir, key, bytes),
                None => write_header_negative(dir, key),
            }
        }
        let data_url = match (&file, &jpeg) {
            (None, Some(bytes)) => Some(jpeg_to_data_url(bytes)),
            _ => None,
        };
        headers.push(GameHeaderItem {
            name,
            file,
            data_url,
        });
    }

    errors.extend(us.drain_errors());
    us.uninit();

    GameHeadersOutput { headers, errors }
}

/// A cheap, stable cache identity for a game's header art: a hash of its primary
/// archive's path + size + mtime. Mirrors `minimap::map_cache_key` — no
/// whole-archive checksum, so keying the whole games list is effectively free.
/// `None` (archive path doesn't resolve, or stat fails) disables caching.
fn game_cache_key(us: &Unitsync, archive_name: &str) -> Option<String> {
    Some(cachekey::header_key(&crate::infocache::archive_stamp(
        us,
        archive_name,
    )?))
}

/// Within an open archive, read the `loadpicture` member if given and decodable,
/// else a random `bitmaps/loadpictures/` image. Returns the JPEG bytes or `None`.
fn resolve_header_member(us: &Unitsync, handle: i32, loadpicture: &str) -> Option<Vec<u8>> {
    if !loadpicture.is_empty() {
        if let Some(jpeg) = read_image_member(us, handle, loadpicture) {
            return Some(jpeg);
        }
    }
    let mut candidates: Vec<String> = us
        .list_archive_files(handle)
        .into_iter()
        .map(|(path, _)| path)
        .filter(|p| is_loadpicture_image(p))
        .collect();
    candidates.sort();
    let idx = pick_index(candidates.len())?;
    read_image_member(us, handle, &candidates[idx])
}

/// Read one loadpicture member and return it as downscaled JPEG bytes, or `None`
/// if it isn't a decodable image. Unlike the raw preview path, header art is read
/// up to `HEADER_READ_CAP` and always re-encoded (see `encode_header_image`) so 4K
/// art still renders and every header stays small.
fn read_image_member(us: &Unitsync, handle: i32, inner: &str) -> Option<Vec<u8>> {
    let ext = inner.rsplit('.').next().unwrap_or("").to_lowercase();
    let (size, bytes) = us.read_archive_member(handle, inner, HEADER_READ_CAP)?;
    if size as usize > HEADER_READ_CAP {
        return None;
    }
    encode_header_image(&ext, &bytes)
}

/// Decode a loadpicture (by extension, since TGA has no magic bytes) and encode it
/// as a JPEG downscaled to fit within `HEADER_MAX_W`x`HEADER_MAX_H`. Aspect ratio
/// is preserved and smaller images keep their size (never upscaled). Alpha is
/// dropped, as loadpictures are opaque backgrounds, matching `tga_to_png`.
/// Re-encoding every header keeps oversized art (which overflows the raw preview
/// cap) renderable and bounds what the cache holds.
fn encode_header_image(ext: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    let format = match ext {
        "png" => image::ImageFormat::Png,
        "jpg" | "jpeg" => image::ImageFormat::Jpeg,
        "gif" => image::ImageFormat::Gif,
        "bmp" => image::ImageFormat::Bmp,
        "tga" => image::ImageFormat::Tga,
        _ => return None,
    };
    let img = image::load_from_memory_with_format(bytes, format).ok()?;
    let img = if img.width() > HEADER_MAX_W || img.height() > HEADER_MAX_H {
        img.thumbnail(HEADER_MAX_W, HEADER_MAX_H)
    } else {
        img
    };
    let rgb = img.to_rgb8();
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, HEADER_JPEG_QUALITY)
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .ok()?;
    Some(jpeg)
}

/// Wrap header JPEG bytes in a base64 `data:` URL, the fallback for art the cache
/// could not keep.
fn jpeg_to_data_url(jpeg: &[u8]) -> String {
    let b64 = base64::engine::general_purpose::STANDARD.encode(jpeg);
    format!("data:image/jpeg;base64,{b64}")
}

/// Image extensions we can turn into a `data:` URL for the header (matches the
/// formats `encode_preview_image` handles).
const HEADER_IMAGE_EXTS: &[&str] = &["jpg", "jpeg", "png", "gif", "bmp", "tga"];

/// Whether an archive member is an image inside `bitmaps/loadpictures/`.
fn is_loadpicture_image(path: &str) -> bool {
    let lower = path.to_lowercase();
    if !lower.starts_with("bitmaps/loadpictures/") {
        return false;
    }
    HEADER_IMAGE_EXTS
        .iter()
        .any(|ext| lower.ends_with(&format!(".{ext}")))
}

/// Pick an index in `0..len`, or `None` when `len == 0`. Uses wall-clock nanos as
/// a cheap one-time seed: the chosen image is frozen in the disk cache after the
/// first resolve, so this only needs to vary run-to-run, not be cryptographic.
fn pick_index(len: usize) -> Option<usize> {
    if len == 0 {
        return None;
    }
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Some((nanos % len as u128) as usize)
}

/// Best-effort write of resolved header art to the cache, returning the file name
/// to serve it under. `None` when the write failed, so the caller inlines instead.
fn write_header_hit(dir: &Path, checksum: &str, jpeg: &[u8]) -> Option<String> {
    let _ = std::fs::create_dir_all(dir);
    let file = format!("{checksum}.jpg");
    std::fs::write(dir.join(&file), jpeg).ok().map(|()| file)
}

/// Best-effort write of the "no art" negative marker.
fn write_header_negative(dir: &Path, checksum: &str) {
    let _ = std::fs::create_dir_all(dir);
    let _ = std::fs::write(dir.join(format!("{checksum}.none")), b"");
}

/// A skybox DDS cube map is read up to this size (a 1024² DXT5 cube map with
/// mips is ~8 MiB; leave generous headroom for uncompressed or larger faces).
pub(crate) const SKYBOX_CAP: usize = 32 * 1024 * 1024;

/// Read a map's `atmosphere.skyBox` DDS cube map and return its raw bytes as a
/// `data:` URL (the frontend's `DDSLoader` parses it). Mounts the map's archives
/// so the Lua parser can read the skybox reference, then opens the map archive to
/// read that member. `None` (no skybox, or the member is missing/oversized) is the
/// common case and simply leaves the preview with its flat sky colour.
pub fn map_skybox(lib: &str, map_name: &str, cache_dir: Option<&Path>) -> MapSkyboxOutput {
    match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(us) => map_skybox_in(&us, map_name, cache_dir),
        Err(e) => MapSkyboxOutput {
            errors: vec![e],
            ..Default::default()
        },
    }
}

/// [`map_skybox`] over a library that is already loaded.
fn map_skybox_in(us: &Unitsync, map_name: &str, cache_dir: Option<&Path>) -> MapSkyboxOutput {
    us.init(false, 0);
    let mut errors = us.drain_errors();

    // A skybox saved by an earlier read, for a caller that had no names to look
    // it up by, skips the mount (issue #3736).
    let key = infocache::map_skybox_key(us, map_name);
    let saved = cache_dir.zip(key.as_deref());
    if let Some(hit) = saved.and_then(|(dir, key)| cached::current_skybox(dir, key, map_name)) {
        us.uninit();
        return hit;
    }

    // The Lua parser reads mapinfo.lua from the VFS, so mount the map first.
    let mut mounted = false;
    let mut skybox_name = None;
    if let Some(first) = us.map_archives(map_name).into_iter().next() {
        us.add_all_archives(&first);
        mounted = true;
        skybox_name = us.map_skybox_name();
    }
    // Mount/parse diagnostics are per-map noise, not a failure here.
    let _ = us.drain_errors();

    // The map's archive is what the answer is read from. It is needed to read
    // the skybox, and to record the file for a map that has none, which is
    // nearly every map.
    let open_path = if skybox_name.is_some() || (mounted && saved.is_some()) {
        let path = resolve_open_path(us, map_name);
        let _ = us.drain_errors();
        path
    } else {
        None
    };
    let mut read_ok = skybox_name.is_none();
    let data_url = match skybox_name {
        Some(name) => match open_path.as_deref().and_then(|p| us.open_archive(p)) {
            Some(handle) => {
                read_ok = true;
                let url = read_skybox_member(us, handle, &name);
                us.close_archive(handle);
                url
            }
            None => None,
        },
        None => None,
    };
    let _ = us.drain_errors();

    errors.extend(us.drain_errors());
    let source = open_path
        .as_deref()
        .and_then(|p| absolute_archive_path(us, p))
        .and_then(|p| cached::Source::of(Path::new(&p)));
    us.uninit();

    // "No skybox" is saved too. Only a read that got as far as the map's archive
    // is, so a map unitsync could not find is asked again.
    if let (true, true, true, Some((dir, key)), Some(source)) =
        (mounted, read_ok, errors.is_empty(), saved, source)
    {
        infocache::write(
            dir,
            key,
            &cached::CachedSkybox {
                version: cached::SKYBOX_VERSION,
                map: map_name.to_string(),
                source,
                data_url: data_url.clone(),
            },
        );
    }
    MapSkyboxOutput { data_url, errors }
}

/// Within an open archive, locate the member the skybox reference points at
/// (case-insensitively; falling back to a basename match, since maps reference it
/// a few different ways) and return its raw bytes as a `data:` URL, or `None`.
fn read_skybox_member(us: &Unitsync, handle: i32, reference: &str) -> Option<String> {
    let want = reference.replace('\\', "/").to_lowercase();
    let base = want.rsplit('/').next().unwrap_or(&want).to_string();
    let files = us.list_archive_files(handle);
    let member = files
        .iter()
        .map(|(p, _)| p)
        .find(|p| p.to_lowercase() == want)
        .or_else(|| {
            files
                .iter()
                .map(|(p, _)| p)
                .find(|p| p.to_lowercase().rsplit('/').next() == Some(base.as_str()))
        })?
        .clone();

    let (size, bytes) = us.read_archive_member(handle, &member, SKYBOX_CAP)?;
    if size as usize > SKYBOX_CAP {
        return None;
    }
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:application/octet-stream;base64,{b64}"))
}

/// Print a skybox error envelope to stdout (used on panic).
pub fn emit_skybox_error(msg: String) {
    let out = MapSkyboxOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Print a tree error envelope to stdout (used on panic).
pub fn emit_tree_error(msg: String) {
    let out = ArchiveTreeOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Print a members error envelope to stdout (used on panic).
pub fn emit_members_error(msg: String) {
    let out = ArchiveMembersOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Print a preview error envelope to stdout (used on panic).
pub fn emit_file_error(msg: String) {
    let out = ArchiveFileOutput {
        kind: "binary".into(),
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Print an extract error envelope to stdout (used on panic).
pub fn emit_extract_error(msg: String) {
    let out = ArchiveExtractOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod header_tests {
    use super::*;

    #[test]
    fn loadpictures_filter_matches_images_only() {
        assert!(is_loadpicture_image("bitmaps/loadpictures/load01.jpg"));
        assert!(is_loadpicture_image("bitmaps/loadpictures/deep/art.PNG"));
        assert!(is_loadpicture_image("BITMAPS/LOADPICTURES/x.tga"));
        // wrong folder
        assert!(!is_loadpicture_image("bitmaps/other/load01.jpg"));
        // right folder, non-image
        assert!(!is_loadpicture_image("bitmaps/loadpictures/readme.txt"));
        // the folder entry itself
        assert!(!is_loadpicture_image("bitmaps/loadpictures/"));
    }

    /// Encode a solid-colour RGB image of `w`x`h` as PNG bytes for the tests.
    fn png_bytes(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(w, h, image::Rgb([10, 120, 220]));
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn oversized_header_is_downscaled_to_jpeg() {
        // A 4K image (larger than the 1080p box) comes back as a JPEG that fits.
        let raw = encode_header_image("png", &png_bytes(3840, 2160)).unwrap();
        let out = image::load_from_memory_with_format(&raw, image::ImageFormat::Jpeg).unwrap();
        assert!(out.width() <= HEADER_MAX_W && out.height() <= HEADER_MAX_H);
        // Aspect ratio (16:9) is preserved: downscaled to the box width.
        assert_eq!(out.width(), HEADER_MAX_W);
    }

    #[test]
    fn small_header_keeps_its_size() {
        let raw = encode_header_image("png", &png_bytes(320, 200)).unwrap();
        let out = image::load_from_memory_with_format(&raw, image::ImageFormat::Jpeg).unwrap();
        assert_eq!((out.width(), out.height()), (320, 200));
    }

    #[test]
    fn header_data_url_is_the_fallback_for_uncached_art() {
        assert_eq!(
            jpeg_to_data_url(b"hello"),
            "data:image/jpeg;base64,aGVsbG8="
        );
    }

    #[test]
    fn undecodable_header_bytes_return_none() {
        assert!(encode_header_image("png", b"not a png").is_none());
        // Coilbox does encode WebP now, in `assetencode` (issue #1623), but that
        // is the hub's corpus and this is the game header. The header is decoded
        // by extension against the `image` decoders the worker builds, which do
        // not include WebP, and it is re-encoded as a JPEG for the webview
        // regardless. So a `.webp` loadpicture is still a header we skip, and
        // this stays a statement about the header path rather than about what
        // coilbox can encode.
        assert!(encode_header_image("webp", &png_bytes(8, 8)).is_none());
    }

    #[test]
    fn pick_index_is_bounded() {
        assert_eq!(pick_index(0), None);
        for len in 1..=8usize {
            let i = pick_index(len).unwrap();
            assert!(i < len, "index {i} out of bounds for len {len}");
        }
    }

    #[test]
    fn cache_lookup_reports_hit_none_and_miss() {
        let dir = std::env::temp_dir().join("coilbox_header_cache_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        // Miss when neither file exists.
        assert!(matches!(read_header_cache(&dir, "aaaa"), HeaderState::Miss));

        // Positive hit, reported by the file name the asset protocol serves.
        std::fs::write(dir.join("bbbb.jpg"), b"jpeg bytes").unwrap();
        match read_header_cache(&dir, "bbbb") {
            HeaderState::Hit(file) => assert_eq!(file, "bbbb.jpg"),
            other => panic!("expected hit, got {other:?}"),
        }

        // Negative hit.
        std::fs::write(dir.join("cccc.none"), "").unwrap();
        assert!(matches!(
            read_header_cache(&dir, "cccc"),
            HeaderState::Negative
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_helpers_create_expected_files() {
        let dir = std::env::temp_dir().join("coilbox_header_write_test");
        let _ = std::fs::remove_dir_all(&dir);

        let file = write_header_hit(&dir, "dddd", b"jpeg bytes");
        assert_eq!(file.as_deref(), Some("dddd.jpg"));
        assert_eq!(std::fs::read(dir.join("dddd.jpg")).unwrap(), b"jpeg bytes");

        write_header_negative(&dir, "eeee");
        assert!(dir.join("eeee.none").exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Unpacking a member into a layout names folders nothing has made yet, and
    /// a caller that has to make them first would be doing the write's job.
    #[test]
    fn a_member_is_written_into_a_folder_that_is_not_there_yet() {
        let dir =
            std::env::temp_dir().join(format!("coilbox-extract-parents-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let dest = dir.join("objects3d").join("hull.s3o");

        write_member(&dest, b"model bytes").expect("the member was written");

        assert_eq!(std::fs::read(&dest).unwrap(), b"model bytes");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A `.pcx` browsers cannot render is transcoded to PNG for preview, the
    /// same way `.tga` is, so the archive explorer shows the picture.
    #[test]
    fn previews_a_pcx_as_a_png() {
        // One red pixel: a 128-byte header then three 8-bit planes, RLE-packed.
        let mut raw = vec![0u8; 128];
        raw[0] = 0x0a;
        raw[1] = 5;
        raw[2] = 1;
        raw[3] = 8;
        raw[65] = 3;
        raw[66] = 1;
        // 0xff cannot travel as a literal (its top two bits mark a run), so the
        // red plane goes out as a run of one.
        raw.extend_from_slice(&[0xc1, 0xff, 0x00, 0x00]);

        assert!(matches!(classify("pcx").0, Kind::Image));
        let url = encode_preview_image("pcx", &raw).expect("a pcx previews");
        assert!(url.starts_with("data:image/png;base64,"));
        let png = base64::engine::general_purpose::STANDARD
            .decode(url.trim_start_matches("data:image/png;base64,"))
            .unwrap();
        let img = image::load_from_memory(&png).unwrap();
        assert_eq!(img.to_rgba8().get_pixel(0, 0).0, [0xff, 0, 0, 255]);
    }

    /// Bytes with a `.pcx` name that are not a PCX fall through rather than
    /// previewing as a broken picture.
    #[test]
    fn a_pcx_that_does_not_decode_has_no_preview() {
        assert!(encode_preview_image("pcx", b"not a pcx").is_none());
    }

    #[test]
    fn classify_routes_known_extensions_to_their_kind() {
        assert!(matches!(classify("lua").0, Kind::Text));
        assert!(matches!(classify("png").0, Kind::Image));
        assert!(matches!(classify("ogg").0, Kind::Audio));
        assert!(matches!(classify("mp3").0, Kind::Audio));
        // A picture, not a blob of bytes. Every game keeps its build pictures
        // in `.dds`, so the picker that offers one has nothing to show without
        // this (issue #2648).
        assert!(matches!(classify("dds").0, Kind::Image));
        assert!(matches!(classify("").0, Kind::Binary));
    }

    #[test]
    fn classify_caps_match_the_kind() {
        assert_eq!(classify("lua").1, TEXT_CAP);
        assert_eq!(classify("png").1, IMAGE_CAP);
        assert_eq!(classify("wav").1, AUDIO_CAP);
        assert_eq!(classify("dds").1, IMAGE_CAP);
    }

    /// A `.dds` reaches the decoder the build icons already use, and comes back
    /// as a PNG the browser can draw.
    #[test]
    fn previews_a_dds_as_a_png() {
        // One red pixel as A8R8G8B8: the "DDS " magic, the 124-byte legacy
        // header, then BGRA in memory order. Built the way `coilbox-texture`'s
        // own tests build one.
        let mut raw = b"DDS ".to_vec();
        let mut put = |v: u32| raw.extend_from_slice(&v.to_le_bytes());
        put(124); // header size
        put(0x1007); // caps | height | width | pixel format
        put(1); // height
        put(1); // width
        put(4); // pitch
        put(0); // depth
        put(1); // mip count
        for _ in 0..11 {
            put(0); // reserved
        }
        put(32); // pixel format size
        put(0x41); // uncompressed RGB with alpha
        put(0); // no fourcc: the masks describe the pixels
        put(32); // bits a pixel
        put(0x00ff_0000); // red
        put(0x0000_ff00); // green
        put(0x0000_00ff); // blue
        put(0xff00_0000); // alpha
        put(0x1000); // caps: texture
        for _ in 0..4 {
            put(0); // caps2..4, reserved2
        }
        raw.extend_from_slice(&[0x00, 0x00, 0xff, 0xff]);

        let url = encode_preview_image("dds", &raw).expect("a dds previews");
        assert!(url.starts_with("data:image/png;base64,"));
        let png = base64::engine::general_purpose::STANDARD
            .decode(url.trim_start_matches("data:image/png;base64,"))
            .unwrap();
        let img = image::load_from_memory(&png).unwrap();
        assert_eq!(img.to_rgba8().get_pixel(0, 0).0, [0xff, 0, 0, 255]);
    }

    /// Bytes with a `.dds` name that are not a DDS fall through rather than
    /// previewing as a broken picture, the same as a `.pcx` does.
    #[test]
    fn a_dds_that_does_not_decode_has_no_preview() {
        assert!(encode_preview_image("dds", b"not a dds").is_none());
    }

    #[test]
    fn audio_mime_maps_every_previewable_extension() {
        assert_eq!(audio_mime("ogg"), Some("audio/ogg"));
        assert_eq!(audio_mime("oga"), Some("audio/ogg"));
        assert_eq!(audio_mime("mp3"), Some("audio/mpeg"));
        assert_eq!(audio_mime("wav"), Some("audio/wav"));
        assert_eq!(audio_mime("flac"), Some("audio/flac"));
        assert_eq!(audio_mime("opus"), Some("audio/opus"));
        assert_eq!(audio_mime("m4a"), Some("audio/mp4"));
        assert_eq!(audio_mime("dds"), None);
    }

    #[test]
    fn a_raw_read_returns_the_bytes_untouched() {
        let out = raw_output(5, b"hello");
        assert_eq!(out.kind, "binary");
        assert!(!out.truncated);
        assert_eq!(
            out.data_url.as_deref(),
            Some("data:application/octet-stream;base64,aGVsbG8=")
        );
    }

    #[test]
    fn a_raw_read_past_the_cap_returns_no_bytes() {
        let out = raw_output(RAW_CAP as u64 + 1, b"");
        assert!(out.truncated);
        assert_eq!(out.data_url, None);
        assert_eq!(out.size, RAW_CAP as u64 + 1);
    }

    #[test]
    fn raw_data_url_builds_a_valid_base64_data_uri() {
        let url = raw_data_url("audio/ogg", b"hello");
        assert_eq!(url, "data:audio/ogg;base64,aGVsbG8=");
    }

    /// The three real pairs from this machine's library, where unitsync's map
    /// index and the archive's own directory spell one file two ways. Matching
    /// them exactly left those maps with no resolvable archive at all.
    #[test]
    fn a_member_is_the_same_member_whatever_its_case() {
        for (indexed, listed) in [
            ("maps/Great_divide.smf", "maps/Great_Divide.smf"),
            (
                "maps/Industrial_Revolution_V2.smf",
                "maps/Industrial_Revolution_v2.smf",
            ),
            ("maps/Raptor_Crater_V2.smf", "maps/Raptor_Crater_v2.smf"),
        ] {
            assert!(same_member(indexed, listed), "{indexed} vs {listed}");
        }
        assert!(!same_member(
            "maps/Great_Divide.smf",
            "maps/Small_Divide.smf"
        ));
    }

    /// The map's own name, which is the first `name =` in the file. The terrain
    /// types below it have names too, and reading one of those would name the
    /// wrong archive rather than none.
    #[test]
    fn the_declared_name_is_the_maps_own_and_not_a_terrain_types() {
        let mapinfo = r#"
            local mapinfo = {
              name = "Houses of Tripolis",
              shortname = "HoT",
              description = "A city map",
              version = "1.3",
              terrainTypes = {
                [0] = { name = "Default", hardness = 1 },
                [1] = { name = "Road", hardness = 4 },
              },
            }
            return mapinfo
        "#;
        assert_eq!(
            declared_map_name(mapinfo).as_deref(),
            Some("Houses of Tripolis")
        );
    }

    /// The two spellings a map may use, and the whole-word rule that keeps
    /// `shortname` and `filename` out of it.
    #[test]
    fn a_name_is_read_however_the_map_wrote_it() {
        assert_eq!(declared_map_name("Name='Isis'").as_deref(), Some("Isis"));
        assert_eq!(
            declared_map_name("shortname = \"ISIS\"\nname = \"Isis\"").as_deref(),
            Some("Isis")
        );
        assert_eq!(declared_map_name("name = mapName .. version"), None);
        assert_eq!(declared_map_name("-- no name here"), None);
        assert_eq!(declared_map_name("name = \"\"").as_deref(), None);
    }

    /// The name is rebuilt as the engine builds it, which leaves a version the
    /// name already carries alone.
    #[test]
    fn a_versioned_name_is_rebuilt_as_the_engine_lists_it() {
        assert_eq!(
            declared_versioned_name("name = \"Persepolis\",\nversion = \"v1.5\",").as_deref(),
            Some("Persepolis v1.5")
        );
        assert_eq!(
            declared_versioned_name("name = \"Isis 1.3\", version = \"1.3\"").as_deref(),
            Some("Isis 1.3")
        );
        assert_eq!(
            declared_versioned_name("name = \"Isis\"").as_deref(),
            Some("Isis")
        );
    }

    /// Two releases of one map hold the same `.smf` under the same `name`, and
    /// only their `version` tells them apart.
    #[test]
    fn two_releases_of_one_map_are_told_apart_by_version() {
        let old = "persepolis_v1.3.sd7".to_string();
        let new = "persepolis_v1.5.sd7".to_string();
        let declared = [
            (
                &old,
                Some("name = \"Persepolis\", version = \"v1.3\"".to_string()),
            ),
            (
                &new,
                Some("name = \"Persepolis\", version = \"v1.5\"".to_string()),
            ),
        ];
        assert_eq!(
            the_one_whose_mapinfo_names(&declared, "Persepolis v1.5"),
            Some(&new)
        );
        assert_eq!(
            the_one_whose_mapinfo_names(&declared, "Persepolis v1.3"),
            Some(&old)
        );
    }

    /// A map built from another keeps its parent's `.smf` under a different
    /// name, and a computed version still falls back to the name alone.
    #[test]
    fn a_tie_falls_back_to_the_declared_name() {
        let plate = "full_metal_plate.sdz".to_string();
        let tripolis = "houses_of_tripolis.sd7".to_string();
        let declared = [
            (
                &plate,
                Some("name = \"Full Metal Plate\", version = v".to_string()),
            ),
            (
                &tripolis,
                Some("name = \"Houses of Tripolis\", version = v".to_string()),
            ),
        ];
        assert_eq!(
            the_one_whose_mapinfo_names(&declared, "Houses of Tripolis 1.3"),
            Some(&tripolis)
        );
        let same = [
            (&plate, Some("name = \"Persepolis\"".to_string())),
            (&tripolis, Some("name = \"Persepolis\"".to_string())),
        ];
        assert_eq!(the_one_whose_mapinfo_names(&same, "Persepolis v1.5"), None);
    }

    /// The four formats are four things, and only one of them is a folder
    /// somebody is editing (issue #1890). A rapid pool install is a `.sdp` and
    /// stays a real install this cannot touch.
    #[test]
    fn only_a_sdd_is_a_working_folder() {
        assert!(is_working_folder("SplinterFaction.sdd"));
        assert!(is_working_folder("maps/acidicquarry_5.17.SDD"));
        // A directory listing carries a separator and a file listing does not.
        assert!(is_working_folder("maps/acidicquarry_5.17.sdd/"));
        assert!(is_working_folder("maps\\acidicquarry_5.17.sdd\\"));

        assert!(!is_working_folder("SplinterFaction_0.1.80.sdz"));
        assert!(!is_working_folder("xta-9.65.sd7"));
        assert!(!is_working_folder("ded9b29714a05164e4b4523b09809af2.sdp"));
        // A name that merely mentions the extension is not one.
        assert!(!is_working_folder("sdd_remake.sd7"));
    }

    /// What the tie break then does with it: a declared name opens the canonical
    /// name, so Full Metal Plate's archive cannot claim Houses of Tripolis.
    #[test]
    fn a_declared_name_opens_the_canonical_name_of_its_own_map_only() {
        let canonical = "Houses of Tripolis 1.3".to_lowercase();
        assert!(canonical.starts_with(&"Houses of Tripolis".to_lowercase()));
        assert!(!canonical.starts_with(&"Full Metal Plate".to_lowercase()));
    }
}

/// What the worker saves from a tree or skybox read, and that the plugin's side
/// finds it (issue #3736). Run against the stand-in library.
#[cfg(test)]
mod saved_read_tests {
    use super::*;
    use crate::ffi::stub::{calls, install, World};

    fn temp(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-saved-reads-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    #[test]
    fn a_tree_read_is_saved_and_found_from_the_archive_path() {
        let dir = temp("tree");
        let (content, cache) = (dir.join("content"), dir.join("cache"));
        install(World::with_game(&content));
        let us = Unitsync::stub();

        let out = tree_in(&us, World::GAME, Some(&cache));
        assert!(out.errors.is_empty(), "{:?}", out.errors);
        assert_eq!(out.files.len(), 2);
        assert_eq!(calls("OpenArchive"), 1);

        let archive = content.join(World::GAME);
        let found = cached::archive_tree(&cache, World::GAME, Some(&archive), None)
            .expect("the plugin finds what the worker saved");
        assert_eq!(
            serde_json::to_value(&found).unwrap(),
            serde_json::to_value(&out).unwrap()
        );

        // A read that reaches a worker anyway still skips the archive.
        let again = tree_in(&us, World::GAME, Some(&cache));
        assert_eq!(calls("OpenArchive"), 1);
        assert_eq!(
            serde_json::to_value(&again).unwrap(),
            serde_json::to_value(&out).unwrap()
        );
    }

    #[test]
    fn a_changed_archive_is_listed_again_and_saved_again() {
        let dir = temp("tree-changed");
        let (content, cache) = (dir.join("content"), dir.join("cache"));
        install(World::with_game(&content));
        let us = Unitsync::stub();
        let archive = content.join(World::GAME);

        tree_in(&us, World::GAME, Some(&cache));
        std::fs::write(&archive, b"a game archive that grew").expect("rewrite");
        assert!(cached::archive_tree(&cache, World::GAME, Some(&archive), None).is_none());

        tree_in(&us, World::GAME, Some(&cache));
        assert_eq!(calls("OpenArchive"), 2);
        assert!(cached::archive_tree(&cache, World::GAME, Some(&archive), None).is_some());
    }

    #[test]
    fn a_tree_that_failed_to_open_is_not_saved() {
        let dir = temp("tree-failed");
        let cache = dir.join("cache");
        // Nothing resolves, so there is no archive to open.
        install(World::default());
        let us = Unitsync::stub();

        let out = tree_in(&us, "nothing.sdz", Some(&cache));
        assert!(!out.errors.is_empty());
        assert!(!cache.exists() || std::fs::read_dir(&cache).unwrap().next().is_none());
    }

    #[test]
    fn a_member_the_archive_lacks_says_it_could_not_be_read() {
        install(World::with_game(&temp("member-missing").join("content")));
        let us = Unitsync::stub();
        for raw in [false, true] {
            let out = file_in(&us, World::GAME, "gone.lua", raw);
            let why = "could not read member gone.lua";
            assert_eq!(out.failure.as_deref(), Some(why));
            assert_eq!(out.errors, [why]);
        }
    }

    #[test]
    fn a_member_that_reads_has_no_failure() {
        install(World::with_game(&temp("member-reads").join("content")));
        let us = Unitsync::stub();
        let out = file_in(&us, World::GAME, "objects3d/armcom.s3o", false);
        assert!(out.failure.is_none() && out.errors.is_empty());
        assert!(out.size > 0);
    }

    #[test]
    fn a_map_in_a_folder_is_found_by_its_name() {
        let mut world = World::with_map(&temp("map-folder").join("content"));
        world.folders = vec!["maps/backup/".into(), "maps/stubmap.sdd/".into()];
        world.members = vec![(world.map_file.clone(), Vec::new())];
        install(world);
        let found = resolve_open_path(&Unitsync::stub(), World::MAP);
        assert_eq!(found.as_deref(), Some("maps/stubmap.sdd"));
    }

    #[test]
    fn a_member_of_an_archive_that_will_not_open_says_so() {
        install(World::default());
        let us = Unitsync::stub();
        let out = file_in(&us, "nothing.sdz", "gone.lua", false);
        assert_eq!(
            out.failure.as_deref(),
            Some("could not open archive nothing.sdz")
        );
    }

    #[test]
    fn a_tree_is_not_saved_without_a_cache_directory() {
        let dir = temp("tree-uncached");
        install(World::with_game(&dir.join("content")));
        let us = Unitsync::stub();
        tree_in(&us, World::GAME, None);
        tree_in(&us, World::GAME, None);
        assert_eq!(calls("OpenArchive"), 2);
    }

    /// The library this machine has: the map's versioned name does not resolve to
    /// an archive path, so its records are keyed on the name and the map file.
    fn name_keyed_map(dir: &Path) -> World {
        let mut world = World::with_map(&dir.join("content"));
        // `resolve_open_path` finds the archive by the map's own name here.
        std::fs::write(dir.join("content").join(World::MAP), b"a map archive").expect("archive");
        world.archives = vec![World::MAP.into()];
        world
    }

    #[test]
    fn a_map_with_no_skybox_is_saved_as_having_none() {
        let dir = temp("sky-none");
        let cache = dir.join("cache");
        install(name_keyed_map(&dir));
        let us = Unitsync::stub();

        let out = map_skybox_in(&us, World::MAP, Some(&cache));
        assert!(out.data_url.is_none() && out.errors.is_empty());
        assert_eq!(calls("AddAllArchives"), 1);

        let found = cached::map_skybox(&cache, World::MAP, None, Some("maps/stubmap.smf"))
            .expect("the plugin finds the saved no");
        assert!(found.data_url.is_none() && found.errors.is_empty());

        // A read that reaches a worker anyway mounts nothing.
        map_skybox_in(&us, World::MAP, Some(&cache));
        assert_eq!(calls("AddAllArchives"), 1);
    }

    #[test]
    fn a_rebuilt_map_archive_is_read_again() {
        let dir = temp("sky-rebuilt");
        let cache = dir.join("cache");
        install(name_keyed_map(&dir));
        let us = Unitsync::stub();

        map_skybox_in(&us, World::MAP, Some(&cache));
        std::fs::write(
            dir.join("content").join(World::MAP),
            b"a rebuilt map archive",
        )
        .expect("rewrite");
        assert!(
            cached::map_skybox(&cache, World::MAP, None, Some("maps/stubmap.smf")).is_none(),
            "the name key is unchanged, so the record has to notice the file"
        );

        map_skybox_in(&us, World::MAP, Some(&cache));
        assert_eq!(calls("AddAllArchives"), 2);
        assert!(cached::map_skybox(&cache, World::MAP, None, Some("maps/stubmap.smf")).is_some());
    }

    #[test]
    fn a_map_unitsync_does_not_know_is_not_saved() {
        let dir = temp("sky-unknown");
        let cache = dir.join("cache");
        install(World::default());
        let us = Unitsync::stub();

        map_skybox_in(&us, "Not A Map 1.0", Some(&cache));
        assert!(!cache.exists() || std::fs::read_dir(&cache).unwrap().next().is_none());
    }
}
