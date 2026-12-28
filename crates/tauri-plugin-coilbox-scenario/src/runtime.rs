//! Installing the mission runtime into a loose `.sdd` game.
//!
//! The runtime is coilbox-authored Lua kept in this repo under
//! `lua/mission-runtime/` and shipped as a bundle resource. A game adopts it by
//! vendoring three trees, `luarules/`, `luaui/` and `missions/`, kept in step
//! with a coilbox version (see that folder's README). This module is the
//! writing half of that contract: it copies those trees into a game folder and
//! reads the version marker back out through the same `VFS.Include` the gadget
//! will use, so what coilbox reports is what the engine will load.
//!
//! Only a loose game can be written to. A packaged `.sd7`/`.sdz` is read-only,
//! and gets the test mutator instead (issue #754).

use coilbox_springlua::{refuse_way_out, resolve_case, stays_inside, SpringLua};
use std::collections::{BTreeSet, HashSet};
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

/// The trees a game vendors. `tests/` and `README.md` sit outside them on
/// purpose and are never installed. The licence notice is written beside them
/// (see [`NOTICE_DIR`]).
const VENDORED: [&str; 3] = ["luarules", "luaui", "missions"];

/// The version marker and capability table, relative to the game root.
pub const MARKER: &str = "missions/runtime.lua";

/// A game's own condition and action types, relative to the game root. The
/// game's file, never coilbox's: it is the one thing under `missions/` that an
/// install does not write and an update does not touch.
pub const EXTENSIONS: &str = "missions/extensions.lua";

/// The folder at a game's root that holds the licence notice for coilbox's Lua
/// (issue #3998). The name carries `coilbox` so it reads as coilbox's, and it
/// cannot collide with a game's own `LICENSE` or `COPYING`, which sit at the
/// root. The folder is coilbox's outright: an install rewrites every file in it
/// and removes any other.
const NOTICE_DIR: &str = "coilbox-licence";

/// What goes in [`NOTICE_DIR`], as the file name in the game and its contents.
/// The contents are embedded from the files in the repo, so the licence texts are
/// copied byte for byte and the same bytes are written from a dev run and a
/// packaged one. `GAME-NOTICE.md` is the notice worded for a game archive, where
/// `lua/LICENSE.md` points at a repository root that a game does not have.
const NOTICE_FILES: [(&str, &[u8]); 3] = [
    ("NOTICE.md", include_bytes!("../../../lua/GAME-NOTICE.md")),
    ("LICENSE-MIT", include_bytes!("../../../LICENSE")),
    ("COPYING", include_bytes!("../../../lua/COPYING")),
];

/// Where the runtime can sit inside the resource directory, in the order we take
/// them. The Windows installer moves it into `.coilbox\resources` so the install
/// folder shows little more than the executable. Every other platform leaves it at
/// the top of the resource directory. The last two are what older bundles made of
/// the `../lua/mission-runtime` resource entry, and answer for an install that
/// predates this layout.
const CANDIDATES: [&str; 4] = [
    ".coilbox/resources/mission-runtime",
    "mission-runtime",
    "lua/mission-runtime",
    "_up_/lua/mission-runtime",
];

/// Pure core of [`runtime_dir`]: the first [`CANDIDATES`] entry under
/// `resource_dir` that is a directory.
fn bundled_runtime_dir(resource_dir: &Path, is_dir: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    CANDIDATES
        .into_iter()
        .map(|rel| resource_dir.join(rel))
        .find(|path| is_dir(path))
}

/// Where the bundled runtime lives.
///
/// `bundle.resources` is assembled by `tauri build` and the Windows installer
/// moves it afterwards, so the candidates are probed rather than assumed. Under
/// `tauri dev` there are no resources beside the binary at all, hence the
/// source-tree fallback in debug builds.
pub fn runtime_dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let bundled = coilbox_portable::resource_dir(app)
        .and_then(|dir| bundled_runtime_dir(&dir, |path| path.is_dir()));
    if bundled.is_some() {
        return bundled;
    }
    if cfg!(debug_assertions) {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../lua/mission-runtime")
            .canonicalize()
            .ok()
            .filter(|dir| dir.is_dir());
    }
    None
}

/// Every file under `root`'s vendored trees, relative to `root` and sorted.
///
/// The trees are found under the casing `root` spells them with, so a game's own
/// `LuaRules/` is walked rather than missed, and the paths that come back are
/// the ones to read and remove.
///
/// Dot-files are skipped: the source tree is a working copy, and a `.DS_Store`
/// is not part of what a game vendors.
fn vendored_files(root: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    for tree in VENDORED {
        let dir = resolve_case(root, Path::new(tree));
        let name = dir.file_name().unwrap_or_else(|| OsStr::new(tree));
        walk(&dir, Path::new(name), &mut files);
    }
    files.sort();
    files
}

/// The files under `dir`, which may be a link. A linked folder in it is not gone
/// into, because what is there is in another place as well or not the game's.
fn walk(dir: &Path, rel: &Path, files: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let path = entry.path();
        let child = rel.join(&name);
        if !path.is_dir() {
            files.push(child);
        } else if !path.is_symlink() {
            walk(&path, &child, files);
        }
    }
}

/// One relative path as a comparable key: forward slashes, lower case.
///
/// Case is dropped because a game folder's casing is its own: an install writes
/// into the game's `LuaRules/Gadgets/` (see [`resolve_case`]) and has to
/// recognise the file it just wrote when it walks back over the tree. The engine
/// agrees, keying an archive's file index lower case.
fn key(rel: &Path) -> String {
    rel.to_string_lossy().replace('\\', "/").to_lowercase()
}

/// Whether an installed file is the runtime's to remove when a newer runtime no
/// longer ships it.
///
/// Coilbox owns `luarules/mission_runtime/` outright, and everything else it
/// vendors is named `coilbox_*`. Anything else under the three trees belongs to
/// the game (its own gadgets, and the compiled missions coilbox writes at launch
/// time) and is never touched. Without this a gadget dropped between runtime
/// versions would keep loading in every game that had installed it.
fn runtime_owned(key: &str) -> bool {
    key.starts_with("luarules/mission_runtime/")
        || key
            .rsplit('/')
            .next()
            .is_some_and(|name| name.starts_with("coilbox_"))
}

/// Where in `root` an install puts each of `files`, once the trees spelled as in
/// `gone` are no longer there. With none gone it is what [`resolve_case`] gives.
fn places(root: &Path, files: &[PathBuf], gone: &[OsString]) -> Vec<PathBuf> {
    let spelled = |tree: &OsStr| {
        let wanted = tree.to_string_lossy().to_lowercase();
        let left: Vec<OsString> = std::fs::read_dir(root)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.file_name())
            .filter(|name| name.to_string_lossy().to_lowercase() == wanted)
            .filter(|name| !gone.contains(name))
            .collect();
        match left.first() {
            Some(first) if !left.iter().any(|name| name == tree) => first.clone(),
            _ => tree.to_os_string(),
        }
    };
    files
        .iter()
        .map(|rel| {
            let mut parts = rel.iter();
            let tree = parts.next().unwrap_or_default();
            resolve_case(&root.join(spelled(tree)), parts.as_path())
        })
        .collect()
}

/// Refuse an install that a link would lead out of `root`, given where it puts
/// the runtime's files.
fn refuse_places(root: &Path, places: &[PathBuf]) -> Result<(), String> {
    let notice = resolve_case(root, Path::new(NOTICE_DIR));
    let notices = NOTICE_FILES.map(|(name, _)| notice.join(name));
    places
        .iter()
        .chain(&notices)
        .try_for_each(|path| refuse_way_out(root, path))
}

/// Copy the vendored trees from `src` into the game at `dest`, then drop what an
/// older install left behind. Returns the files written, relative to `dest`.
///
/// Files are copied one by one rather than the trees replaced, because `dest`'s
/// `luarules/` and `missions/` are shared with the game. Re-running is therefore
/// safe: the same files are overwritten with the same contents.
///
/// Every destination is spelled the way `dest` already spells it, so a game's
/// own `LuaRules/` takes the runtime rather than a second `luarules/` growing
/// beside it on a case-sensitive filesystem (issue #798).
///
/// Nothing is written or removed when a link leads any of the places it writes
/// to out of `dest`. What it has written is never removed as an older install's,
/// whatever other name a link gives it.
pub fn install(src: &Path, dest: &Path) -> Result<Vec<String>, String> {
    let files = vendored_files(src);
    if files.is_empty() {
        return Err(format!(
            "no runtime files to install from {}",
            src.display()
        ));
    }
    let written: Vec<String> = files.iter().map(|rel| key(rel)).collect();
    let places = places(dest, &files, &[]);
    refuse_places(dest, &places)?;
    let stale: BTreeSet<PathBuf> = vendored_files(dest)
        .into_iter()
        .filter(|rel| {
            let key = key(rel);
            runtime_owned(&key) && !written.contains(&key)
        })
        .map(|rel| dest.join(rel))
        .chain(named_as_ours_beside(&places))
        .collect();
    for (rel, to) in files.iter().zip(&places) {
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
        }
        std::fs::copy(src.join(rel), to)
            .map_err(|e| format!("could not write {}: {e}", to.display()))?;
    }
    let ours: HashSet<PathBuf> = places
        .iter()
        .filter_map(|to| to.canonicalize().ok())
        .collect();
    for path in stale.iter().filter(|path| !is_one_of(path, &ours)) {
        remove(path)?;
    }
    install_notice(&resolve_case(dest, Path::new(NOTICE_DIR)), &ours)?;
    Ok(written)
}

/// The files in the folders of `places` that have coilbox's name. [`walk`] does
/// not go into a linked folder, and this finds what an older install left in one
/// that the runtime goes in. Only the name counts here, because the game may keep
/// files of its own in the folder a link leads to.
fn named_as_ours_beside(places: &[PathBuf]) -> Vec<PathBuf> {
    let folders: BTreeSet<&Path> = places.iter().filter_map(|to| to.parent()).collect();
    folders
        .into_iter()
        .filter_map(|folder| std::fs::read_dir(folder).ok())
        .flat_map(|entries| entries.flatten())
        .filter(|e| e.file_name().to_string_lossy().starts_with("coilbox_"))
        .map(|e| e.path())
        .filter(|path| path.is_file())
        .collect()
}

/// Remove a file. Two names can lead to one file, so one that has gone already
/// is no error.
fn remove(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("could not remove {}: {e}", path.display()))
        }
        _ => Ok(()),
    }
}

/// Whether `path` really is one of `places`, which have no links left in them.
fn is_one_of(path: &Path, places: &HashSet<PathBuf>) -> bool {
    path.canonicalize().is_ok_and(|real| places.contains(&real))
}

/// Write the licence notice into `dir`, and drop any file an older notice left
/// in the folder. One that is a link is another folder of the game's, so nothing
/// is dropped there, and neither is one of `ours`, the runtime's files. Not part
/// of the list [`install`] returns, which is the runtime's files.
///
/// Every game that takes the runtime takes this, the generated test games
/// included: the install is one call, and a copy in a folder that never leaves
/// the machine does no harm.
fn install_notice(dir: &Path, ours: &HashSet<PathBuf>) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    for (name, bytes) in NOTICE_FILES {
        let to = dir.join(name);
        std::fs::write(&to, bytes).map_err(|e| format!("could not write {}: {e}", to.display()))?;
    }
    if dir.is_symlink() {
        return Ok(());
    }
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let path = entry.path();
            let own = NOTICE_FILES.iter().any(|(own, _)| OsStr::new(own) == name);
            if path.is_file() && !own && !is_one_of(&path, ours) {
                std::fs::remove_file(&path)
                    .map_err(|e| format!("could not remove {}: {e}", path.display()))?;
            }
        }
    }
    Ok(())
}

/// Every directory in `root` that is a spelling of the vendored tree `tree`,
/// sorted. One that a link leads out of `root` is not the game's, and is left out.
/// So is one that is a link to another spelling, which is one tree with two names.
///
/// Usually one, and on Windows and macOS never more than one. A Linux game that
/// coilbox installed into before issue #798 has two: the `LuaRules/` the game
/// ships and the `luarules/` coilbox made beside it.
fn spellings_of(root: &Path, tree: &str) -> Vec<OsString> {
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut found: Vec<OsString> = entries
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().to_lowercase() == tree)
        .filter(|e| e.path().is_dir() && stays_inside(root, &e.path()))
        .map(|e| e.file_name())
        .collect();
    // The folders come before the links to them.
    found.sort_by_key(|name| (root.join(name).is_symlink(), name.clone()));
    let mut real = HashSet::new();
    found.retain(|name| match root.join(name).canonicalize() {
        Ok(place) => real.insert(place),
        Err(_) => true,
    });
    found.sort();
    found
}

/// The spelling of `tree` the runtime should live under, given every spelling
/// `root` holds.
///
/// The game's own, wherever that can be told apart: a tree carrying a file that
/// is neither the runtime's nor one it used to ship is a tree the game keeps its
/// own content in, and that is the one a maintainer commits and a coilbox update
/// should land in. Where that says nothing, or says both, the answer is the one
/// an install already writes to, so nothing moves for no reason.
fn tree_to_keep(root: &Path, tree: &str, spellings: &[OsString], shipped: &[String]) -> OsString {
    let games: Vec<&OsString> = spellings
        .iter()
        .filter(|spelling| {
            let mut files = Vec::new();
            walk(&root.join(spelling), Path::new(spelling), &mut files);
            files.iter().any(|rel| {
                let key = key(rel);
                !runtime_owned(&key) && !shipped.contains(&key)
            })
        })
        .collect();
    if let [only] = games[..] {
        return only.clone();
    }
    let exact = OsString::from(tree);
    if spellings.contains(&exact) {
        return exact;
    }
    spellings
        .first()
        .cloned()
        .unwrap_or_else(|| OsString::from(tree))
}

/// The runtime files a game holds under a spelling of a vendored tree other than
/// the one it keeps, relative to `root` and sorted (issue #950).
///
/// A Linux game with both `LuaRules/` and `luarules/` has the runtime in one and
/// whatever an older coilbox left in the other. The engine lower-cases every path
/// into one index, so the two trees are one folder to it and the same file under
/// both spellings loads exactly once, from whichever the archive was read in
/// first. A stale copy is therefore not untidiness: it is a file the engine may
/// load in place of the one coilbox just wrote, and the install's own prune walks
/// one spelling so it can never reach it.
///
/// Only files coilbox put there are listed: what this runtime ships, and what an
/// older one shipped ([`runtime_owned`]). The game's own gadgets, widgets and
/// missions are never in the list, whichever tree they sit in.
pub fn duplicates(src: &Path, root: &Path) -> Vec<PathBuf> {
    let shipped: Vec<String> = vendored_files(src).iter().map(|rel| key(rel)).collect();
    let mut out = Vec::new();
    for spelling in losing_trees(root, &shipped) {
        let mut files = Vec::new();
        walk(&root.join(&spelling), Path::new(&spelling), &mut files);
        for rel in files {
            let key = key(&rel);
            if shipped.contains(&key) || runtime_owned(&key) {
                out.push(rel);
            }
        }
    }
    out.sort();
    out
}

/// The spellings of a vendored tree that `root` is not keeping the runtime in.
/// Empty for a game with one spelling of each, which is every game on Windows
/// and macOS and every Linux game coilbox has not installed into twice.
fn losing_trees(root: &Path, shipped: &[String]) -> Vec<OsString> {
    let mut out = Vec::new();
    for tree in VENDORED {
        let spellings = spellings_of(root, tree);
        if spellings.len() < 2 {
            continue;
        }
        let keep = tree_to_keep(root, tree, &spellings, shipped);
        out.extend(spellings.into_iter().filter(|s| *s != keep));
    }
    out
}

/// Remove `dir` and everything under it that is now empty, deepest first.
///
/// `remove_dir` refuses a directory with anything in it, so a tree still holding
/// the game's own files stays and only the folders coilbox emptied go. A linked
/// folder is not gone into.
fn prune_empty_dirs(dir: &Path) {
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                prune_empty_dirs(&entry.path());
            }
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// Put a game holding two spellings of a vendored tree back together, and say
/// what went (issue #950).
///
/// `apply` false lists [`duplicates`] and touches nothing, so a player sees the
/// files before they go. `apply` true removes them, drops the folders that
/// leaves empty, and installs again, because the tree that is left may be the
/// one holding the older copy.
///
/// This is the one place coilbox removes a file from a folder it did not
/// necessarily write, which is why it is an explicit act rather than something
/// an install does on its way past. Nothing is removed when the install would be
/// refused.
pub fn consolidate(src: &Path, root: &Path, apply: bool) -> Result<Vec<String>, String> {
    let found = duplicates(src, root);
    let removed: Vec<String> = found
        .iter()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .collect();
    if !apply || found.is_empty() {
        return Ok(removed);
    }
    // Read before anything is removed, because emptying a tree is what changes
    // the answer, and the folders to drop are the ones that lost the file.
    let shipped = vendored_files(src);
    let keys: Vec<String> = shipped.iter().map(|rel| key(rel)).collect();
    let losers = losing_trees(root, &keys);
    move_into_one(src, root, &shipped, &found, &losers)?;
    Ok(removed)
}

/// Remove the files in `found` and the trees in `losers`, then install again. A
/// tree that still holds something of the game's stays, so the install is checked
/// both with and without them first.
fn move_into_one(
    src: &Path,
    root: &Path,
    shipped: &[PathBuf],
    found: &[PathBuf],
    losers: &[OsString],
) -> Result<(), String> {
    let left = places(root, shipped, losers);
    refuse_places(root, &left)?;
    refuse_places(root, &places(root, shipped, &[]))?;
    for loser in losers {
        refuse_links_into(&root.join(loser), &left)?;
    }
    for rel in found {
        remove(&root.join(rel))?;
    }
    for spelling in losers {
        prune_empty_dirs(&root.join(spelling));
    }
    install(src, root).map(|_| ())
}

/// Refuse when a link leads one of `places` into `tree`, which is about to go.
fn refuse_links_into(tree: &Path, places: &[PathBuf]) -> Result<(), String> {
    let Ok(real) = tree.canonicalize() else {
        return Ok(());
    };
    let into = |place: &&PathBuf| {
        let there = place.ancestors().find_map(|at| at.canonicalize().ok());
        there.is_some_and(|there| there.starts_with(&real))
    };
    match places.iter().find(into) {
        Some(place) => Err(format!(
            "a link leads {} into {}, which coilbox would remove. Replace the link with what it leads to",
            place.display(),
            tree.display()
        )),
        None => Ok(()),
    }
}

/// Unwrap Lua's `[string "name"]:` chunk markers.
///
/// A marker naming `chunk` becomes `line `, because the caller has already named
/// that file. Any other becomes the bare name, so an error raised in an included
/// sibling still says which file it came from.
fn unwrap_chunk_names(line: &str, chunk: &str) -> String {
    const OPEN: &str = "[string \"";
    const CLOSE: &str = "\"]:";
    let mut out = String::new();
    let mut rest = line;
    while let Some(start) = rest.find(OPEN) {
        let (before, marker) = rest.split_at(start);
        out.push_str(before);
        let body = &marker[OPEN.len()..];
        let Some(end) = body.find(CLOSE) else {
            out.push_str(marker);
            return out;
        };
        let name = &body[..end];
        if name == chunk {
            out.push_str("line ");
        } else {
            out.push_str(name);
            out.push(':');
        }
        rest = &body[end + CLOSE.len()..];
    }
    out.push_str(rest);
    out
}

/// A Lua error as a player should read it (issue #915).
///
/// The sandbox reports a bad file as `syntax error: [string
/// "missions/runtime.lua"]:3: unexpected symbol near ','` followed by a stack
/// traceback whose only frame is coilbox's own `VFS.Include` call. The file and
/// the line are what a game author can act on, so the traceback is dropped and
/// the chunk markers unwrapped. The raw error goes to stderr for whoever is
/// working on the sandbox.
fn tidy_lua_error(raw: &str, chunk: &str) -> String {
    let head = raw.split("stack traceback:").next().unwrap_or(raw);
    let first = head
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let tidied = unwrap_chunk_names(first, chunk);
    if tidied.is_empty() {
        raw.trim().to_string()
    } else {
        tidied
    }
}

/// Read one of the runtime's data files out of a game, through the gadget's own
/// code path: a sandboxed Spring Lua VM rooted at the archive, and
/// `VFS.Include`. Both files are data with no globals and no engine calls, so
/// what comes back here is what the engine will read.
fn read_data(root: &Path, rel: &str) -> Result<serde_json::Value, String> {
    // Both files are optional, and both callers treat a missing one as an
    // ordinary answer: nearly every game declares no types of its own, and a
    // game that never adopted the runtime has no marker. Asking the sandbox for
    // a file that is not there turns that ordinary answer into a Lua error and
    // a line on stderr, which buries the games that do have something wrong.
    // The path resolves against the casing on disk, as the engine does (issue
    // #951) and as `marker_present` does, so a game's own `Missions/` answers a
    // read of `missions/`.
    let path = resolve_case(root, Path::new(rel));
    if !path.is_file() {
        return Err(format!("{rel} is not there"));
    }
    let lua = SpringLua::new(root).map_err(|e| format!("could not start the Lua sandbox: {e}"))?;
    lua.include_value(rel).map_err(|e| {
        let raw = e.to_string();
        eprintln!("coilbox-scenario: {} would not load: {raw}", path.display());
        format!("could not read {rel}: {}", tidy_lua_error(&raw, rel))
    })
}

/// Read a game's installed version marker. An error means no runtime is
/// installed, or the one there is will not load. [`marker_present`] tells the
/// two apart.
pub fn read_marker(root: &Path) -> Result<serde_json::Value, String> {
    read_data(root, MARKER)
}

/// Whether the game has a marker file at all, so a marker that will not load
/// can be told from a game that never adopted the runtime.
///
/// The path is the one an install writes, resolved against the game's own
/// casing, which is the only way a marker gets there.
pub fn marker_present(root: &Path) -> bool {
    resolve_case(root, Path::new(MARKER)).is_file()
}

/// Read the condition and action types a game declares for itself. An error
/// means the game declares none, which is nearly every game.
pub fn read_extensions(root: &Path) -> Result<serde_json::Value, String> {
    read_data(root, EXTENSIONS)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A stand-in for the shipped runtime: the three trees, plus the files that
    /// sit outside them and must not be installed.
    fn source_tree() -> tempfile::TempDir {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path();
        for (rel, body) in [
            (
                "missions/runtime.lua",
                "return { version = 1, conditions = { \"unit_dead\" }, actions = {} }",
            ),
            ("luarules/gadgets/coilbox_mission_runtime.lua", "-- gadget"),
            ("luarules/mission_runtime/coilbox_start.lua", "-- start"),
            ("luaui/widgets/coilbox_objectives.lua", "-- widget"),
            ("tests/gate_test.lua", "-- not vendored"),
            ("README.md", "not vendored"),
        ] {
            let path = root.join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).expect("mkdir");
            std::fs::write(path, body).expect("write");
        }
        std::fs::write(root.join("missions/.DS_Store"), "junk").expect("write");
        dir
    }

    #[test]
    fn the_runtime_is_found_where_the_windows_installer_tucks_it() {
        let res = Path::new("C:/Program Files/Coilbox");
        let tucked = res.join(".coilbox/resources/mission-runtime");
        assert_eq!(
            bundled_runtime_dir(res, |path| path == tucked),
            Some(tucked)
        );
    }

    #[test]
    fn a_bundle_that_kept_its_old_layout_still_answers() {
        let res = Path::new("/app/resources");
        let old = res.join("_up_/lua/mission-runtime");
        assert_eq!(bundled_runtime_dir(res, |path| path == old), Some(old));
    }

    #[test]
    fn no_runtime_beside_the_binary_is_no_runtime() {
        assert_eq!(bundled_runtime_dir(Path::new("/app"), |_| false), None);
    }

    #[cfg(unix)]
    #[test]
    fn an_install_writes_and_removes_in_the_game_only() {
        use std::os::unix::fs::symlink;
        let src = source_tree();
        // A tree, a folder in one, a file and the notice.
        for name in [
            "luaui",
            "luarules/gadgets",
            "missions/runtime.lua",
            NOTICE_DIR,
        ] {
            let tmp = tempfile::tempdir().expect("tempdir");
            let (game, other) = (tmp.path().join("game"), tmp.path().join("other"));
            std::fs::create_dir_all(&other).expect("mkdir");
            std::fs::write(other.join("coilbox_old.lua"), "other").expect("write");
            let link = game.join(name);
            std::fs::create_dir_all(link.parent().unwrap()).expect("mkdir");
            let to = if name.ends_with(".lua") {
                other.join("coilbox_old.lua")
            } else {
                other.clone()
            };
            symlink(to, &link).expect("link");

            let said = install(src.path(), &game).expect_err(name);
            assert!(said.contains("out of the game's folder"), "{name}: {said}");
            let left: Vec<_> = std::fs::read_dir(&other).unwrap().flatten().collect();
            assert_eq!(left.len(), 1, "{name}");
            let text = std::fs::read_to_string(other.join("coilbox_old.lua")).unwrap();
            assert_eq!(text, "other", "{name}");
            assert!(!game.join("luaui/widgets").exists(), "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn an_install_keeps_what_it_wrote_whatever_links_lead_there() {
        use std::os::unix::fs::symlink;
        let src = source_tree();
        for (link, to) in [
            ("luarules/again", "gadgets"),
            ("luarules/up", "."),
            ("luaui/top", ".."),
            (
                "luarules/gadgets/coilbox_same.lua",
                "coilbox_mission_runtime.lua",
            ),
        ] {
            let game = tempfile::tempdir().expect("tempdir");
            install(src.path(), game.path()).expect("first");
            symlink(to, game.path().join(link)).expect("link");
            std::fs::write(game.path().join("luarules/coilbox_old.lua"), "").expect("write");

            let written = install(src.path(), game.path()).expect(link);
            for rel in &written {
                assert!(game.path().join(rel).is_file(), "{link}: {rel}");
            }
            assert!(!game.path().join("luarules/coilbox_old.lua").exists());
        }
        // Links in place of where the runtime goes.
        for (link, real) in [
            ("luarules/mission_runtime", "luarules/coilbox_store"),
            ("luarules/gadgets", NOTICE_DIR),
            (NOTICE_DIR, "luarules/gadgets"),
        ] {
            let game = tempfile::tempdir().expect("tempdir");
            let (link, real) = (game.path().join(link), game.path().join(real));
            std::fs::create_dir_all(&real).expect("mkdir");
            std::fs::create_dir_all(link.parent().unwrap()).expect("mkdir");
            symlink(&real, &link).expect("link");
            for _ in 0..2 {
                for rel in install(src.path(), game.path()).expect("install") {
                    assert!(
                        game.path().join(&rel).is_file(),
                        "{}: {rel}",
                        link.display()
                    );
                }
            }
        }
    }

    /// Each of the links doubles the folders at every level, so going into them
    /// would not end.
    #[cfg(unix)]
    #[test]
    fn two_links_to_the_folder_above_do_not_hold_up_an_install() {
        use std::os::unix::fs::symlink;
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("first");
        symlink(".", game.path().join("luarules/a")).expect("link");
        symlink("..", game.path().join("luarules/b")).expect("link");

        install(src.path(), game.path()).expect("second");
        assert_eq!(vendored_files(game.path()), vendored_files(src.path()));
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_the_install_does_not_use_is_left_alone() {
        let src = source_tree();
        let tmp = tempfile::tempdir().expect("tempdir");
        let (game, other) = (tmp.path().join("game"), tmp.path().join("other"));
        std::fs::create_dir_all(game.join("luarules")).expect("mkdir");
        std::fs::create_dir_all(&other).expect("mkdir");
        std::fs::write(other.join("coilbox_old.lua"), "other").expect("write");
        std::os::unix::fs::symlink(&other, game.join("luarules/more")).expect("link");

        install(src.path(), &game).expect("install");
        assert!(game.join("luarules/more/coilbox_old.lua").is_file());
    }

    /// The places are worked out for a tree that is still there, so this means the
    /// same where two spellings of one folder cannot exist.
    #[test]
    fn the_places_are_those_left_when_a_tree_has_gone() {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("LuaRules/Gadgets")).expect("mkdir");
        let files = [PathBuf::from("luarules/gadgets/x.lua")];

        assert_eq!(
            places(game.path(), &files, &[]),
            [game.path().join("LuaRules/Gadgets/x.lua")]
        );
        let gone = places(game.path(), &files, &["LuaRules".into()]);
        assert!(gone[0].starts_with(game.path().join("luarules")));
        if std::fs::create_dir(game.path().join("luarules")).is_ok() {
            assert_eq!(
                places(game.path(), &files, &["luarules".into()]),
                [game.path().join("LuaRules/Gadgets/x.lua")]
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_refused_move_into_one_tree_removes_nothing() {
        let src = source_tree();
        let shipped = vendored_files(src.path());
        for linked in ["LuaUI", "missions", NOTICE_DIR] {
            let tmp = tempfile::tempdir().expect("tempdir");
            let (game, other) = (tmp.path().join("game"), tmp.path().join("other"));
            let old = PathBuf::from("luarules/gadgets/coilbox_mission_runtime.lua");
            std::fs::create_dir_all(game.join("luarules/gadgets")).expect("mkdir");
            std::fs::create_dir_all(&other).expect("mkdir");
            std::fs::write(game.join(&old), "-- old").expect("write");
            std::os::unix::fs::symlink(&other, game.join(linked)).expect("link");

            let found = [old.clone()];
            let said = move_into_one(src.path(), &game, &shipped, &found, &["luarules".into()])
                .expect_err(linked);
            assert!(
                said.contains("out of the game's folder"),
                "{linked}: {said}"
            );
            assert!(game.join(&old).is_file(), "{linked}");
        }
    }

    /// The same through [`consolidate`], where two spellings can exist.
    #[cfg(unix)]
    #[test]
    fn a_refused_consolidation_removes_nothing() {
        let Some(game) = game_with_two_spellings() else {
            return;
        };
        let src = source_tree();
        let other = tempfile::tempdir().expect("tempdir");
        std::os::unix::fs::symlink(other.path(), game.path().join("LuaUI")).expect("link");
        let before = duplicates(src.path(), game.path());

        assert!(consolidate(src.path(), game.path(), true).is_err());
        assert_eq!(duplicates(src.path(), game.path()), before);
    }

    #[cfg(unix)]
    #[test]
    fn an_install_goes_through_links_that_stay_in_the_game() {
        let src = source_tree();
        let tmp = tempfile::tempdir().expect("tempdir");
        let (game, linked) = (tmp.path().join("game"), tmp.path().join("linked"));
        std::fs::create_dir_all(game.join("lua/ui")).expect("mkdir");
        std::os::unix::fs::symlink("lua/ui", game.join("LuaUI")).expect("link");
        std::os::unix::fs::symlink(&game, &linked).expect("link");

        install(src.path(), &linked).expect("install");
        assert!(game.join("lua/ui/widgets/coilbox_objectives.lua").is_file());
        assert_eq!(read_marker(&linked).expect("marker")["version"], 1);
    }

    #[test]
    fn installs_only_the_vendored_trees() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");

        let written = install(src.path(), game.path()).expect("install");

        assert_eq!(
            written,
            vec![
                "luarules/gadgets/coilbox_mission_runtime.lua",
                "luarules/mission_runtime/coilbox_start.lua",
                "luaui/widgets/coilbox_objectives.lua",
                "missions/runtime.lua",
            ]
        );
        assert!(!game.path().join("tests").exists());
        assert!(!game.path().join("README.md").exists());
        assert!(!game.path().join("missions/.DS_Store").exists());
    }

    /// The repo file a game's copy is made from, read at test time so the
    /// comparison is against the file on disk and not against the embedded bytes.
    fn repo_file(rel: &str) -> Vec<u8> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(rel);
        std::fs::read(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    /// The three files an install writes beside the runtime, and the repo file
    /// each is a copy of.
    const NOTICE_COPIES: [(&str, &str); 3] = [
        ("coilbox-licence/NOTICE.md", "lua/GAME-NOTICE.md"),
        ("coilbox-licence/LICENSE-MIT", "LICENSE"),
        ("coilbox-licence/COPYING", "lua/COPYING"),
    ];

    #[test]
    fn a_fresh_install_writes_the_notice_and_both_licence_texts() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");

        install(src.path(), game.path()).expect("install");

        for (rel, from) in NOTICE_COPIES {
            assert_eq!(
                std::fs::read(game.path().join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}")),
                repo_file(from),
                "{rel} is not a copy of {from}"
            );
        }
    }

    #[test]
    fn an_upgrade_from_an_install_without_the_notice_adds_it() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");
        std::fs::remove_dir_all(game.path().join("coilbox-licence")).expect("remove");

        install(src.path(), game.path()).expect("upgrade");

        for (rel, from) in NOTICE_COPIES {
            assert_eq!(
                std::fs::read(game.path().join(rel)).expect(rel),
                repo_file(from)
            );
        }
    }

    #[test]
    fn an_upgrade_replaces_a_notice_that_has_changed() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");
        for (rel, _) in NOTICE_COPIES {
            std::fs::write(game.path().join(rel), "an older notice").expect("write");
        }

        install(src.path(), game.path()).expect("upgrade");

        for (rel, from) in NOTICE_COPIES {
            assert_eq!(
                std::fs::read(game.path().join(rel)).expect(rel),
                repo_file(from)
            );
        }
    }

    /// The folder is coilbox's, so a file an older notice shipped and this one
    /// does not goes, and the game's own licence files at its root stay.
    #[test]
    fn an_upgrade_drops_a_stale_notice_file_and_keeps_the_games_own_licence() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");
        let stale = game.path().join("coilbox-licence/OLD-NOTICE.md");
        std::fs::write(&stale, "from an older coilbox").expect("write");
        let own_licence = game.path().join("LICENSE");
        std::fs::write(&own_licence, "the game's licence").expect("write");
        let own_copying = game.path().join("COPYING");
        std::fs::write(&own_copying, "the game's GPL").expect("write");

        install(src.path(), game.path()).expect("upgrade");

        assert!(!stale.exists());
        assert_eq!(
            std::fs::read_to_string(&own_licence).expect("read"),
            "the game's licence"
        );
        assert_eq!(
            std::fs::read_to_string(&own_copying).expect("read"),
            "the game's GPL"
        );
    }

    /// Only the three trees are the runtime's, so the notice folder is neither
    /// listed as a runtime file nor seen as a second spelling of a tree.
    #[test]
    fn the_notice_is_not_a_runtime_file() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        let written = install(src.path(), game.path()).expect("install");

        assert!(written
            .iter()
            .all(|file| !file.starts_with("coilbox-licence")));
        assert!(vendored_files(game.path())
            .iter()
            .all(|rel| !key(rel).starts_with("coilbox-licence")));
        assert!(duplicates(src.path(), game.path()).is_empty());
    }

    /// The game's copy names the licence the same way `lua/LICENSE.md` does, so
    /// the two cannot drift apart on what is offered.
    #[test]
    fn the_games_notice_names_the_same_licence_as_the_repo_notice() {
        let spdx = |bytes: Vec<u8>| {
            String::from_utf8(bytes)
                .expect("utf8")
                .lines()
                .find(|line| line.starts_with("SPDX-License-Identifier:"))
                .map(str::to_string)
        };
        let repo = spdx(repo_file("lua/LICENSE.md"));
        assert!(repo.is_some());
        assert_eq!(spdx(repo_file("lua/GAME-NOTICE.md")), repo);
    }

    #[test]
    fn the_marker_reads_back_through_the_vfs() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");

        install(src.path(), game.path()).expect("install");
        let marker = read_marker(game.path()).expect("marker");

        assert_eq!(marker["version"], 1);
        assert_eq!(marker["conditions"], serde_json::json!(["unit_dead"]));
    }

    /// A game's own types come back as the declaration wrote them: lists stay
    /// lists, so the order the game declared its parameters in is the order the
    /// editor draws them.
    #[test]
    fn a_games_own_types_read_back_through_the_vfs() {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("missions")).expect("mkdir");
        std::fs::write(
            game.path().join("missions/extensions.lua"),
            r#"return {
                handler = "luarules/mission_extensions/demo.lua",
                conditions = {
                    {
                        type = "demo_ready",
                        label = "Ready",
                        params = {
                            { name = "team", kind = "teamId" },
                            { name = "amount", kind = "number", optional = true },
                        },
                    },
                },
            }"#,
        )
        .expect("write");

        let declared = read_extensions(game.path()).expect("extensions");

        assert_eq!(declared["handler"], "luarules/mission_extensions/demo.lua");
        assert_eq!(declared["conditions"][0]["type"], "demo_ready");
        assert_eq!(declared["conditions"][0]["params"][0]["name"], "team");
        assert_eq!(declared["conditions"][0]["params"][1]["optional"], true);
    }

    #[test]
    fn a_game_that_declares_no_types_of_its_own_has_no_declaration() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");
        assert!(read_extensions(game.path()).is_err());
    }

    /// A file that was never there is absent, not broken. Nearly every game
    /// declares no types of its own, and an unadopted game has no marker, so
    /// both must read as "not there" rather than as a sandbox failure. The
    /// stderr line the sandbox failure earns sits behind the same check.
    #[test]
    fn a_file_that_is_not_there_reads_as_absent_rather_than_broken() {
        let game = tempfile::tempdir().expect("tempdir");

        assert_eq!(
            read_extensions(game.path()).expect_err("no declaration"),
            "missions/extensions.lua is not there"
        );
        assert_eq!(
            read_marker(game.path()).expect_err("no marker"),
            "missions/runtime.lua is not there"
        );
    }

    #[test]
    fn a_game_with_no_runtime_has_no_marker() {
        let game = tempfile::tempdir().expect("tempdir");
        assert!(read_marker(game.path()).is_err());
        assert!(!marker_present(game.path()));
    }

    /// The two failures a caller has to tell apart: a marker that is not there,
    /// and one that is there and will not load.
    #[test]
    fn a_marker_that_will_not_load_is_still_present() {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("missions")).expect("mkdir");
        std::fs::write(game.path().join(MARKER), "return {").expect("write");

        assert!(read_marker(game.path()).is_err());
        assert!(marker_present(game.path()));
    }

    /// What a player is shown for a broken marker: the line and what is wrong
    /// with it, and none of the sandbox's own frames (issue #915).
    #[test]
    fn a_broken_marker_reads_as_a_line_and_a_reason() {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("missions")).expect("mkdir");
        std::fs::write(game.path().join(MARKER), "return {\n  version = 1,\n  ,\n}")
            .expect("write");

        let message = read_marker(game.path()).expect_err("should not load");

        assert!(!message.contains("stack traceback"), "{message}");
        assert!(!message.contains("[string"), "{message}");
        assert!(!message.contains("VFS.Include"), "{message}");
        assert!(
            message.starts_with("could not read missions/runtime.lua: "),
            "{message}"
        );
        assert!(message.contains("line 3:"), "{message}");
    }

    #[test]
    fn tidying_drops_the_traceback_and_names_the_line() {
        let raw = "syntax error: [string \"missions/runtime.lua\"]:3: unexpected symbol near ','\nstack traceback:\n\t[C]: in function 'VFS.Include'";
        assert_eq!(
            tidy_lua_error(raw, "missions/runtime.lua"),
            "syntax error: line 3: unexpected symbol near ','"
        );
    }

    /// An error raised in a file the marker included keeps its own name, because
    /// that is the file the author has to go and fix.
    #[test]
    fn tidying_keeps_the_name_of_another_file() {
        let raw = "runtime error: [string \"missions/shared.lua\"]:7: attempt to index a nil value";
        assert_eq!(
            tidy_lua_error(raw, "missions/runtime.lua"),
            "runtime error: missions/shared.lua:7: attempt to index a nil value"
        );
    }

    /// An error with no chunk marker at all (a VFS read failure, say) is passed
    /// through as it was written.
    #[test]
    fn tidying_leaves_a_plain_message_alone() {
        assert_eq!(
            tidy_lua_error(
                "VFS.Include: missions/runtime.lua: No such file or directory",
                "missions/runtime.lua"
            ),
            "VFS.Include: missions/runtime.lua: No such file or directory"
        );
        assert_eq!(tidy_lua_error("", "missions/runtime.lua"), "");
    }

    #[test]
    fn installing_twice_leaves_the_same_files() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");

        let first = install(src.path(), game.path()).expect("first install");
        let second = install(src.path(), game.path()).expect("second install");

        assert_eq!(first, second);
        assert_eq!(read_marker(game.path()).expect("marker")["version"], 1);
    }

    #[test]
    fn an_update_drops_a_gadget_the_new_runtime_no_longer_ships() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");
        // Left by an older runtime, and by the game itself.
        let stale = game.path().join("luarules/gadgets/coilbox_old_thing.lua");
        std::fs::write(&stale, "-- from runtime 0").expect("write");
        let theirs = game.path().join("luarules/gadgets/game_own_gadget.lua");
        std::fs::write(&theirs, "-- the game's").expect("write");
        let mission = game.path().join("missions/demo/mission.lua");
        std::fs::create_dir_all(mission.parent().unwrap()).expect("mkdir");
        std::fs::write(&mission, "return {}").expect("write");

        install(src.path(), game.path()).expect("update");

        assert!(!stale.exists());
        assert!(theirs.exists());
        assert!(mission.exists());
    }

    #[test]
    fn an_empty_source_is_an_error_rather_than_an_empty_install() {
        let src = tempfile::tempdir().expect("tempdir");
        let game = tempfile::tempdir().expect("tempdir");
        assert!(install(src.path(), game.path()).is_err());
    }

    #[test]
    fn only_coilbox_files_and_the_runtime_folder_are_ours_to_remove() {
        assert!(runtime_owned("luarules/gadgets/coilbox_x.lua"));
        assert!(runtime_owned("luarules/mission_runtime/helper.lua"));
        assert!(!runtime_owned("luarules/gadgets/their_gadget.lua"));
        assert!(!runtime_owned("missions/runtime.lua"));
        assert!(!runtime_owned("missions/demo/mission.lua"));
    }

    #[test]
    fn a_game_folder_keeps_its_own_casing() {
        assert_eq!(
            key(Path::new("LuaRules/Gadgets/Coilbox_X.lua")),
            key(Path::new("luarules/gadgets/coilbox_x.lua"))
        );
    }

    /// Games spell it `LuaRules/Gadgets/`. The install writes into the game's own
    /// spelling, and the prune has to recognise the file it just wrote.
    #[test]
    fn an_install_into_a_games_own_luarules_casing_survives_the_prune() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("LuaRules/Gadgets")).expect("mkdir");

        install(src.path(), game.path()).expect("install");
        install(src.path(), game.path()).expect("update");

        let installed: Vec<String> = vendored_files(game.path())
            .iter()
            .map(|rel| key(rel))
            .collect();
        assert!(installed.contains(&"luarules/gadgets/coilbox_mission_runtime.lua".to_string()));
    }

    /// Every destination follows the casing already on disk (issue #798). On a
    /// case-sensitive filesystem that is what keeps the install out of a second
    /// `luarules/` beside the game's own `LuaRules/`. Here the two are one
    /// folder, so what is asserted is the path rather than the outcome of
    /// writing to it.
    #[test]
    fn a_destination_follows_the_casing_already_on_disk() {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("LuaRules/Gadgets")).expect("mkdir");
        std::fs::create_dir_all(game.path().join("Missions")).expect("mkdir");

        assert_eq!(
            resolve_case(
                game.path(),
                Path::new("luarules/gadgets/coilbox_mission_runtime.lua")
            ),
            game.path()
                .join("LuaRules/Gadgets/coilbox_mission_runtime.lua")
        );
        assert_eq!(
            resolve_case(game.path(), Path::new(MARKER)),
            game.path().join("Missions/runtime.lua")
        );
        // A tree the game does not have is coilbox's to spell.
        assert_eq!(
            resolve_case(
                game.path(),
                Path::new("luaui/widgets/coilbox_objectives.lua")
            ),
            game.path().join("luaui/widgets/coilbox_objectives.lua")
        );
        // So is a folder inside one it does have.
        assert_eq!(
            resolve_case(game.path(), Path::new("luarules/mission_runtime/x.lua")),
            game.path().join("LuaRules/mission_runtime/x.lua")
        );
    }

    /// A filesystem already holding both spellings keeps the one coilbox wrote,
    /// rather than starting a third tree beside the two already there.
    #[test]
    fn an_exact_match_wins_over_one_that_only_differs_in_case() {
        let dir = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(dir.path().join("LuaRules")).expect("mkdir");
        // A case-insensitive filesystem cannot hold the second one, and there
        // this arm is unreachable, so the assertion is skipped rather than made
        // to pass for the wrong reason.
        if std::fs::create_dir(dir.path().join("luarules")).is_err() {
            return;
        }
        // Both spellings, because the directory listing can hand them back in
        // either order and only the exact match can satisfy both.
        assert_eq!(
            resolve_case(dir.path(), Path::new("luarules")),
            dir.path().join("luarules")
        );
        assert_eq!(
            resolve_case(dir.path(), Path::new("LuaRules")),
            dir.path().join("LuaRules")
        );
    }

    /// A game holding both spellings of a tree, as a Linux player who installed
    /// the runtime before issue #798 has it: the game's own `LuaRules/` and
    /// `Missions/`, and beside them the `luarules/` and `missions/` an older
    /// coilbox wrote.
    ///
    /// `None` on a filesystem that cannot hold two spellings at once, which is
    /// every Windows and macOS one and where this situation cannot arise.
    /// Skipped rather than made to pass for the wrong reason, so proving it takes
    /// a case-sensitive volume.
    fn game_with_two_spellings() -> Option<tempfile::TempDir> {
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("LuaRules/Gadgets")).expect("mkdir");
        if std::fs::create_dir(game.path().join("luarules")).is_err() {
            return None;
        }
        for (rel, body) in [
            // The game's own, in the game's own spelling.
            ("LuaRules/Gadgets/game_end.lua", "-- the game's"),
            ("Missions/first/mission.lua", "return {}"),
            // A file an older runtime shipped and this one does not, left in the
            // tree the install no longer writes to. This is the one issue #950
            // measured surviving an update.
            ("LuaRules/mission_runtime/coilbox_old_thing.lua", "-- old"),
            // And what an older coilbox wrote beside the game's trees.
            ("luarules/gadgets/coilbox_mission_runtime.lua", "-- old"),
            ("luarules/mission_runtime/coilbox_start.lua", "-- old"),
            ("missions/runtime.lua", "return { version = 0 }"),
        ] {
            let path = game.path().join(rel);
            std::fs::create_dir_all(path.parent().unwrap()).expect("mkdir");
            std::fs::write(path, body).expect("write");
        }
        Some(game)
    }

    /// A game with one spelling of each tree has nothing to put back together,
    /// which is every game on Windows and macOS and every Linux game coilbox has
    /// not installed into twice.
    #[test]
    fn a_game_with_one_spelling_of_each_tree_has_no_duplicates() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        install(src.path(), game.path()).expect("install");

        assert!(duplicates(src.path(), game.path()).is_empty());
        assert!(consolidate(src.path(), game.path(), true)
            .expect("consolidate")
            .is_empty());
        assert_eq!(read_marker(game.path()).expect("marker")["version"], 1);
    }

    /// What a preview shows: the runtime's files under the spelling the game
    /// does not keep, and nothing of the game's own.
    #[test]
    fn a_preview_names_the_runtime_files_under_the_other_spelling() {
        let Some(game) = game_with_two_spellings() else {
            return;
        };
        let src = source_tree();

        let found: Vec<String> = duplicates(src.path(), game.path())
            .iter()
            .map(|rel| rel.to_string_lossy().into_owned())
            .collect();

        assert_eq!(
            found,
            vec![
                "luarules/gadgets/coilbox_mission_runtime.lua",
                "luarules/mission_runtime/coilbox_start.lua",
                "missions/runtime.lua",
            ]
        );
        // A dry run is exactly that.
        assert_eq!(
            consolidate(src.path(), game.path(), false).expect("dry run"),
            found
        );
        assert!(game
            .path()
            .join("luarules/gadgets/coilbox_mission_runtime.lua")
            .is_file());
    }

    /// Consolidating leaves the runtime in the game's own trees, takes the
    /// folders an older coilbox made beside them, and leaves the game's own files
    /// where they were.
    #[test]
    fn consolidating_puts_the_runtime_in_the_games_own_trees() {
        let Some(game) = game_with_two_spellings() else {
            return;
        };
        let src = source_tree();

        let removed = consolidate(src.path(), game.path(), true).expect("consolidate");

        assert_eq!(removed.len(), 3);
        assert!(!game.path().join("luarules").exists());
        assert!(!game.path().join("missions").exists());
        assert!(game
            .path()
            .join("LuaRules/Gadgets/coilbox_mission_runtime.lua")
            .is_file());
        assert!(game.path().join("Missions/runtime.lua").is_file());
        // The game's own, untouched.
        assert!(game.path().join("LuaRules/Gadgets/game_end.lua").is_file());
        assert!(game.path().join("Missions/first/mission.lua").is_file());
        // And what the engine will read out of the game afterwards.
        assert_eq!(read_marker(game.path()).expect("marker")["version"], 1);
    }

    /// The measurement issue #950 was filed on: a stale runtime file in the tree
    /// the install does not write to survives every update, because the prune
    /// walks one spelling and can never reach the other. It goes here.
    #[test]
    fn a_stale_file_the_install_cannot_reach_is_taken() {
        let Some(game) = game_with_two_spellings() else {
            return;
        };
        let src = source_tree();
        let stale = game
            .path()
            .join("LuaRules/mission_runtime/coilbox_old_thing.lua");

        install(src.path(), game.path()).expect("update");
        assert!(stale.is_file(), "an update cannot reach it");

        consolidate(src.path(), game.path(), true).expect("consolidate");

        assert!(!stale.exists());
        // Nothing is left under either spelling twice.
        assert!(duplicates(src.path(), game.path()).is_empty());
    }

    /// Consolidating twice is the same as consolidating once: the tree the
    /// runtime landed in is the one the next install writes to.
    #[test]
    fn consolidating_twice_changes_nothing_the_second_time() {
        let Some(game) = game_with_two_spellings() else {
            return;
        };
        let src = source_tree();

        consolidate(src.path(), game.path(), true).expect("first");
        let files = vendored_files(game.path());
        assert!(consolidate(src.path(), game.path(), true)
            .expect("second")
            .is_empty());

        assert_eq!(files, vendored_files(game.path()));
    }

    /// The version marker reads back out of the game's own `missions/` spelling,
    /// because the sandbox resolves a path literally where the engine does not.
    #[test]
    fn the_marker_reads_back_from_the_games_own_casing() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("Missions")).expect("mkdir");

        install(src.path(), game.path()).expect("install");

        assert!(game.path().join("Missions/runtime.lua").is_file());
        assert!(marker_present(game.path()));
        assert_eq!(read_marker(game.path()).expect("marker")["version"], 1);
    }

    /// Needs a disk that holds both spellings, as Linux has.
    #[cfg(unix)]
    #[test]
    fn a_link_to_another_spelling_of_a_tree_is_that_tree() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        std::fs::create_dir_all(game.path().join("LuaRules/gadgets")).expect("mkdir");
        if std::os::unix::fs::symlink("LuaRules", game.path().join("luarules")).is_err() {
            return;
        }
        let gadget = "LuaRules/gadgets/coilbox_mission_runtime.lua";
        std::fs::write(game.path().join(gadget), "-- old").expect("write");

        assert!(duplicates(src.path(), game.path()).is_empty());
        consolidate(src.path(), game.path(), true).expect("consolidate");
        assert!(game.path().join(gadget).is_file());
        install(src.path(), game.path()).expect("install");
        assert_eq!(
            std::fs::read_to_string(game.path().join(gadget)).expect("read"),
            "-- gadget"
        );
    }

    /// The tree to go has a name of its own here, so that this runs where two
    /// spellings of one folder cannot exist.
    #[cfg(unix)]
    #[test]
    fn a_tree_that_takes_an_installed_file_through_a_link_is_not_removed() {
        let src = source_tree();
        let shipped = vendored_files(src.path());
        let game = tempfile::tempdir().expect("tempdir");
        let old = PathBuf::from("old/gadgets/coilbox_mission_runtime.lua");
        for folder in ["old/gadgets", "luarules"] {
            std::fs::create_dir_all(game.path().join(folder)).expect("mkdir");
        }
        std::fs::write(game.path().join(&old), "-- old").expect("write");
        std::os::unix::fs::symlink("../old/gadgets", game.path().join("luarules/gadgets"))
            .expect("link");

        let found = [old.clone()];
        let said = move_into_one(src.path(), game.path(), &shipped, &found, &["old".into()])
            .expect_err("refused");
        assert!(said.contains("luarules/gadgets"), "{said}");
        assert!(game.path().join(&old).is_file());
        assert!(!game.path().join("missions").exists());
    }

    #[cfg(unix)]
    #[test]
    fn an_old_file_under_two_names_is_removed_once() {
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        let old = game.path().join("luarules/gadgets/coilbox_old.lua");
        std::fs::create_dir_all(old.parent().unwrap()).expect("mkdir");
        std::fs::write(&old, "").expect("write");
        std::os::unix::fs::symlink("luarules", game.path().join("luaui")).expect("link");

        install(src.path(), game.path()).expect("install");

        assert!(!old.exists());
        assert!(game.path().join(NOTICE_DIR).join("NOTICE.md").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn an_update_drops_an_old_gadget_in_a_linked_folder() {
        use std::os::unix::fs::symlink;
        let src = source_tree();
        let game = tempfile::tempdir().expect("tempdir");
        for folder in ["luarules", "luaui", "lua/gadgets", "weapons"] {
            std::fs::create_dir_all(game.path().join(folder)).expect("mkdir");
        }
        symlink("../lua/gadgets", game.path().join("luarules/gadgets")).expect("link");
        symlink(
            "../lua/gadgets",
            game.path().join("luarules/mission_runtime"),
        )
        .expect("link");
        // Neither is a folder the runtime goes in.
        symlink("..", game.path().join("luaui/top")).expect("link");
        symlink("../weapons", game.path().join("luarules/weapons")).expect("link");
        let kept = ["lua/gadgets/own.lua", "weapons/coilbox_tank_gun.lua"];
        for file in ["lua/gadgets/coilbox_old.lua", kept[0], kept[1]] {
            std::fs::write(game.path().join(file), "").expect("write");
        }

        for rel in install(src.path(), game.path()).expect("install") {
            assert!(game.path().join(&rel).is_file(), "{rel}");
        }

        assert!(!game.path().join("lua/gadgets/coilbox_old.lua").exists());
        for file in kept {
            assert!(game.path().join(file).is_file(), "{file}");
        }
    }
}
