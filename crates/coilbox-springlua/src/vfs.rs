//! The `VFS` global: a loose-file backend for the Spring VFS Lua API.
//!
//! Function signatures and the mode-constant string values mirror the engine
//! (`rts/Lua/LuaVFS.cpp`): `Include(name, env?, mode?)`,
//! `LoadFile(name, mode?)`, `FileExists(name, mode?)`,
//! `DirList(dir, pattern?, mode?, recursive?)`, `SubDirs(...)`. The engine
//! searches *archives* by mode; here every read resolves against one root
//! directory, so the mode argument is accepted and ignored.
//!
//! Security: all paths resolve under `root`; any `..` component is rejected.
//! This is the boundary that keeps untrusted (downloaded) map Lua inside the
//! working folder. A link is followed when it leads to a place in `root` (see
//! [`Root`]).

use std::collections::BTreeMap;
use std::ffi::{OsStr, OsString};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;

use mlua::chunk::ChunkMode;
use mlua::{Lua, Value, Variadic};

use crate::limits::Limits;

/// VFS mode constants, as the engine pushes them (string values from
/// `LuaVFS.cpp`). Inert in the loose-file backend — present only so config that
/// passes `VFS.MAP` / `VFS.ZIP_FIRST` / ... doesn't get nil.
pub(crate) const MODES: &[(&str, &str)] = &[
    ("RAW", "r"),
    ("MOD", "M"),
    ("GAME", "M"),
    ("MAP", "m"),
    ("BASE", "b"),
    ("MENU", "e"),
    ("ZIP", "Mmeb"),
    ("RAW_FIRST", "rMmeb"),
    ("ZIP_FIRST", "Mmebr"),
    ("RAW_ONLY", "r"),
    ("ZIP_ONLY", "Mmeb"),
];

/// The folder a `VFS` reads. It may be a link, or be under one.
struct Root {
    path: PathBuf,
    /// Where it really is, or `None` when it is not on disk.
    real: Option<PathBuf>,
}

impl Root {
    fn new(path: &Path) -> Self {
        Self {
            path: path.to_path_buf(),
            real: path.canonicalize().ok(),
        }
    }

    /// Whether `real`, which has no links left in it, is in this folder.
    fn holds(&self, real: &Path) -> bool {
        self.real
            .as_ref()
            .is_some_and(|home| real.starts_with(home))
    }

    /// Whether no link takes `path`, which starts with this folder's, out of
    /// it. The part that is on disk decides for a path that is not there yet.
    /// A link that leads to nothing counts as leading out.
    fn keeps(&self, path: &Path) -> bool {
        for at in path.ancestors().take_while(|at| at.starts_with(&self.path)) {
            match at.canonicalize() {
                Ok(real) => return self.holds(&real),
                Err(_) if at.is_symlink() => return false,
                Err(_) => {}
            }
        }
        true
    }
}

/// Whether `path`, which starts with `root`, is a place in `root` once the
/// links in it are followed. `root` itself may be a link. A caller that writes
/// to what [`resolve_case`] gives asks this first. A link that leads to nothing
/// is not such a place.
pub fn stays_inside(root: &Path, path: &Path) -> bool {
    Root::new(root).keeps(path)
}

/// Refuse a `path` in the game at `root` that a link leads out of the game.
pub fn refuse_way_out(root: &Path, path: &Path) -> Result<(), String> {
    if stays_inside(root, path) {
        return Ok(());
    }
    Err(format!(
        "a link leads {} out of the game's folder. Replace the link with what it leads to",
        path.display()
    ))
}

/// Install the `VFS` global into `lua`, rooted at `root`.
///
/// `files` holds text to read in place of what is on disk, keyed by the path
/// [`resolve`] gives, so a caller can run Lua against an edit it has not
/// written yet. `Include`, `LoadFile` and `FileExists` read it. `DirList` and
/// `SubDirs` list the disk only.
pub fn install(
    lua: &Lua,
    root: &Path,
    files: Arc<BTreeMap<PathBuf, String>>,
    limits: &Rc<Limits>,
) -> mlua::Result<()> {
    let root = Rc::new(Root::new(root));
    let vfs = lua.create_table()?;
    for (k, v) in MODES {
        vfs.set(*k, *v)?;
    }

    // VFS.Include(name, env?, mode?) -> evaluate the file, return its result.
    let r = Rc::clone(&root);
    let f = files.clone();
    let held = Rc::clone(limits);
    vfs.set(
        "Include",
        lua.create_function(move |lua, args: Variadic<Value>| {
            let _deeper = held.enter()?;
            let name = arg_str(&args, 0, "VFS.Include")?;
            let p = resolve(&r, &name).ok_or_else(|| escape_err("VFS.Include", &name))?;
            let src = read(&f, &p, held.memory())
                .map_err(|e| mlua::Error::RuntimeError(format!("VFS.Include: {name}: {e}")))?;
            // env (args[1]) is ignored; chunks run in the shared sandbox.
            lua.load(&src)
                .set_name(&name)
                .set_mode(ChunkMode::Text)
                .eval::<Value>()
        })?,
    )?;

    // VFS.LoadFile(name, mode?) -> file contents as a string, or nil.
    let r = Rc::clone(&root);
    let f = files.clone();
    let held = Rc::clone(limits);
    vfs.set(
        "LoadFile",
        lua.create_function(move |_, args: Variadic<Value>| {
            held.check()?;
            let name = arg_str(&args, 0, "VFS.LoadFile")?;
            Ok(resolve(&r, &name).and_then(|p| read(&f, &p, held.memory()).ok()))
        })?,
    )?;

    // VFS.FileExists(name, mode?) -> bool.
    let r = Rc::clone(&root);
    let held = Rc::clone(limits);
    vfs.set(
        "FileExists",
        lua.create_function(move |_, args: Variadic<Value>| {
            held.check()?;
            let name = arg_str(&args, 0, "VFS.FileExists")?;
            Ok(resolve(&r, &name).is_some_and(|p| handed_in(&files, &p).is_some() || p.is_file()))
        })?,
    )?;

    // VFS.DirList(dir, pattern?, mode?, recursive?) -> array of file paths.
    let r = Rc::clone(&root);
    let held = Rc::clone(limits);
    vfs.set(
        "DirList",
        lua.create_function(move |lua, args: Variadic<Value>| {
            held.check()?;
            let dir = arg_str(&args, 0, "VFS.DirList")?;
            let pattern = opt_str(&args, 1).map(short).transpose()?;
            let recursive = opt_bool(&args, 3);
            let files = list(&r, &dir, pattern.as_deref(), recursive, Kind::File, &held)?;
            lua.create_sequence_from(files)
        })?,
    )?;

    // VFS.SubDirs(dir, pattern?, mode?, recursive?) -> array of directory paths.
    let r = Rc::clone(&root);
    let held = Rc::clone(limits);
    vfs.set(
        "SubDirs",
        lua.create_function(move |lua, args: Variadic<Value>| {
            held.check()?;
            let dir = arg_str(&args, 0, "VFS.SubDirs")?;
            let pattern = opt_str(&args, 1).map(short).transpose()?;
            let recursive = opt_bool(&args, 3);
            let dirs = list(&r, &dir, pattern.as_deref(), recursive, Kind::Dir, &held)?;
            lua.create_sequence_from(dirs)
        })?,
    )?;

    lua.globals().set("VFS", vfs)?;
    Ok(())
}

/// The text the caller handed in for `path`. A file not on disk yet keeps
/// the spelling the Lua asked for, so it is matched without regard to case,
/// as the engine matches every name.
fn handed_in<'a>(files: &'a BTreeMap<PathBuf, String>, path: &Path) -> Option<&'a String> {
    files.get(path).or_else(|| {
        let wanted = path.to_string_lossy().to_lowercase();
        files
            .iter()
            .find(|(key, _)| key.to_string_lossy().to_lowercase() == wanted)
            .map(|(_, text)| text)
    })
}

/// The text at `path`: the caller's own when it gave some, the disk's
/// otherwise. A file of more than `most` bytes is an error.
fn read(files: &BTreeMap<PathBuf, String>, path: &Path, most: usize) -> std::io::Result<String> {
    if let Some(text) = handed_in(files, path) {
        return Ok(text.clone());
    }
    let mut text = String::new();
    let read = std::fs::File::open(path)?
        .take(most as u64 + 1)
        .read_to_string(&mut text)?;
    if read > most {
        return Err(std::io::Error::other(format!(
            "it is bigger than {} MB",
            most >> 20
        )));
    }
    Ok(text)
}

/// `name`, unless it is longer than any path on Linux may be.
pub(crate) fn short(name: String) -> mlua::Result<String> {
    const LONGEST: usize = 4_096;
    if name.len() > LONGEST {
        return Err(mlua::Error::RuntimeError(format!(
            "a file name or pattern is at most {LONGEST} bytes, and this one is {}",
            name.len()
        )));
    }
    Ok(name)
}

fn arg_str(args: &Variadic<Value>, i: usize, who: &str) -> mlua::Result<String> {
    match args.get(i) {
        Some(Value::String(s)) => short(s.to_str()?.to_owned()),
        _ => Err(mlua::Error::RuntimeError(format!(
            "{who}: expected a string filename"
        ))),
    }
}

fn opt_str(args: &Variadic<Value>, i: usize) -> Option<String> {
    match args.get(i) {
        Some(Value::String(s)) => s.to_str().ok().map(|s| s.to_owned()),
        _ => None,
    }
}

fn opt_bool(args: &Variadic<Value>, i: usize) -> bool {
    matches!(args.get(i), Some(Value::Boolean(true)))
}

fn escape_err(who: &str, name: &str) -> mlua::Error {
    mlua::Error::RuntimeError(format!("{who}: path escapes VFS root: {name}"))
}

/// Resolve a VFS-relative path under `root`, rejecting any `..` traversal and
/// any part with a colon, which names a drive or a file's stream on Windows. A
/// part that is only dots and spaces counts as a `..`, because Windows drops
/// those from the end of a name. A
/// leading `/` is treated as root-relative (Spring paths are VFS-relative, not
/// absolute filesystem paths). Each segment is spelled the way the directory
/// above it spells it, per [`resolve_case`]. The path keeps that spelling, links
/// and all, and is `None` when a link in it leads out of `root`.
fn resolve(root: &Root, rel: &str) -> Option<PathBuf> {
    let mut p = root.path.clone();
    for seg in rel.split(['/', '\\']) {
        match seg {
            "" | "." => continue,
            _ if seg.trim_matches(['.', ' ']).is_empty() || seg.contains(':') => return None,
            _ => {
                let found = same_name_ignoring_case(&p, OsStr::new(seg));
                p.push(found.unwrap_or_else(|| OsString::from(seg)));
            }
        }
    }
    root.keeps(&p).then_some(p)
}

/// The entry in `dir` that `name` names, ignoring case.
///
/// An exact match wins, so a filesystem holding both spellings gets a stable
/// answer rather than one that depends on the order the directory was read.
fn same_name_ignoring_case(dir: &Path, name: &OsStr) -> Option<OsString> {
    let wanted = name.to_string_lossy().to_lowercase();
    let mut ignoring_case = None;
    for found in std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|e| e.file_name())
    {
        if found == name {
            return Some(found);
        }
        if ignoring_case.is_none() && found.to_string_lossy().to_lowercase() == wanted {
            ignoring_case = Some(found);
        }
    }
    ignoring_case
}

/// `root`'s `rel`, spelled the way `root` already spells it (issues #798, #951).
///
/// The engine reads a path case-insensitively. `CDirArchive` keeps the spelling
/// on disk in `files[fid].fileName` and lower-cases only the `lcNameIndex` it
/// looks names up in. `CVFSHandler` lower-cases both what it indexes
/// (`StringToLower(ar->FileName(fid))` in `AddArchive`) and the path it is
/// asked for (`GetNormalizedPath`). Either way, a game asking for
/// `missions/runtime.lua` is handed the `Missions/runtime.lua` it shipped, and
/// the spelling on disk is never what decides. A filesystem that keeps case, which is
/// every Linux one, does not, and neither did this sandbox before #951. So Lua
/// that a real engine runs would fail here, and a folder coilbox wrote into
/// would be a second folder beside the game's own.
///
/// Each component is looked up in the directory above it and kept as written
/// when nothing is there, so a path into a tree that does not exist yet is
/// spelled by the caller. The listing is read on every platform rather than only
/// where case matters, which is what makes the result the same everywhere and so
/// testable on a case-insensitive one.
pub fn resolve_case(root: &Path, rel: &Path) -> PathBuf {
    let mut out = root.to_path_buf();
    for part in rel.iter() {
        match same_name_ignoring_case(&out, part) {
            Some(found) => out.push(found),
            None => out.push(part),
        }
    }
    out
}

enum Kind {
    File,
    Dir,
}

/// List files or subdirectories under `dir` (VFS-relative), optionally
/// recursive, filtered by a simple `*`/`?` wildcard `pattern`. Returns
/// forward-slashed paths. Unreadable/escaping dirs yield `[]`.
///
/// The names come back the way the engine hands them back, not the way the
/// filesystem spells them (issue #964). `CVFSHandler::AddArchive` lower-cases
/// every path into its index (`StringToLower(ar->FileName(fid))`), so
/// `GetFilesInDir` returns lower-cased names, and `CFileHandler::DirList`
/// sorts and `std::unique`s what it collected. Two spellings of one name are
/// one index key and so one entry, which is what a case-sensitive filesystem
/// would otherwise list twice.
///
/// The `dir` the caller asked for is put back on the front verbatim, again as
/// the engine does (`prefix + f` in `InsertVFSFiles`), so only the part below it
/// is the index's to spell.
///
/// Directories are not in that index: `CDirArchive` builds it from a recursive
/// file scan, and `CVFSHandler::GetDirsInDir` names a directory by cutting a
/// file's path at a separator. So a directory with no file under it is not
/// there to list, each name keeps the separator it was cut at, and a recursive
/// call cuts at the last separator rather than every one, naming only the
/// directory a file sits directly in.
///
/// The pattern is matched against the whole of that name, as
/// `InsertVFSFiles` matches it against `f`, so a recursive `DirList` matches
/// `gadgets/unit_ai.lua` and a `SubDirs` matches `gadgets/` with its slash on.
///
/// A link that leads out of `root` or to nothing is left out. One that leads to
/// a folder the listing is already in is not gone into again.
fn list(
    root: &Root,
    dir: &str,
    pattern: Option<&str>,
    recursive: bool,
    kind: Kind,
    limits: &Limits,
) -> mlua::Result<Vec<String>> {
    let base = match resolve(root, dir) {
        Some(p) => p,
        None => return Ok(Vec::new()),
    };
    // A directory is only in the index if a file is under it, so SubDirs reads
    // the whole tree even when the call is not recursive.
    let deep = recursive || matches!(kind, Kind::Dir);
    let mut index = Vec::new();
    let real = base.canonicalize().unwrap_or_else(|_| base.clone());
    walk(
        root,
        &base,
        &base,
        &mut vec![real],
        deep,
        limits,
        &mut index,
    )?;

    let mut out: Vec<String> = index
        .into_iter()
        .filter_map(|name| match kind {
            Kind::File if recursive || !name.contains('/') => Some(name),
            Kind::File => None,
            Kind::Dir => {
                let slash = if recursive {
                    name.rfind('/')
                } else {
                    name.find('/')
                }?;
                Some(name[..=slash].to_owned())
            }
        })
        .collect();
    out.sort();
    out.dedup();
    if let Some(pattern) = pattern.map(str::to_lowercase) {
        out.retain(|name| glob(&pattern, name));
    }

    let prefix = dir_prefix(dir);
    Ok(out.into_iter().map(|name| prefix.clone() + &name).collect())
}

/// The `dir` argument as a prefix for each listed name: forward-slashed, and
/// ending in one slash unless it is empty. The engine's rule, from
/// `CFileHandler::InsertVFSFiles`.
fn dir_prefix(dir: &str) -> String {
    let dir = dir.replace('\\', "/");
    if dir.is_empty() || dir.ends_with('/') {
        return dir;
    }
    dir + "/"
}

/// The files under `base`, named relative to it and lower-cased: the part of
/// the engine's index this call can see. `deep` is false only when nothing
/// below the top level can change the answer. `within` is where `dir` and each
/// folder it was reached through really are, with `dir` last.
fn walk(
    root: &Root,
    base: &Path,
    dir: &Path,
    within: &mut Vec<PathBuf>,
    deep: bool,
    limits: &Limits,
    out: &mut Vec<String>,
) -> mlua::Result<()> {
    limits.check()?;
    let entries = match std::fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return Ok(()),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let link = entry.file_type().is_ok_and(|kind| kind.is_symlink());
        let real = if link {
            match path.canonicalize() {
                Ok(real) if root.holds(&real) => real,
                _ => continue,
            }
        } else {
            within[within.len() - 1].join(entry.file_name())
        };
        if real.is_dir() {
            if deep && !within.contains(&real) {
                within.push(real);
                walk(root, base, &path, within, deep, limits, out)?;
                within.pop();
            }
            continue;
        }
        if let Some(rel) = rel_str(base, &path) {
            out.push(rel.to_lowercase());
        }
    }
    Ok(())
}

/// Path relative to `base`, with forward slashes (the VFS convention).
fn rel_str(base: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(base).ok()?;
    Some(rel.to_string_lossy().replace('\\', "/"))
}

/// Whether `name` matches a VFS pattern, where `*` is any run of characters and
/// `?` is one.
///
/// Greedy, going back only to the latest `*`, so it takes time in proportion
/// to the two lengths multiplied, whatever pattern the game's Lua passes.
pub(crate) fn glob(pattern: &str, name: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let n: Vec<char> = name.chars().collect();
    let (mut pi, mut ni) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while ni < n.len() {
        if pi < p.len() && p[pi] == '*' {
            star = Some((pi, ni));
            pi += 1;
        } else if pi < p.len() && (p[pi] == '?' || p[pi] == n[ni]) {
            pi += 1;
            ni += 1;
        } else if let Some((at, from)) = star {
            pi = at + 1;
            ni = from + 1;
            star = Some((at, from + 1));
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}
#[cfg(test)]
mod tests {
    use super::*;

    fn list(
        root: &Path,
        dir: &str,
        pattern: Option<&str>,
        recursive: bool,
        kind: Kind,
    ) -> Vec<String> {
        let root = Root::new(root);
        super::list(&root, dir, pattern, recursive, kind, &Limits::default()).unwrap()
    }

    fn resolve(root: &Path, rel: &str) -> Option<PathBuf> {
        super::resolve(&Root::new(root), rel)
    }

    #[test]
    fn a_name_longer_than_a_path_may_be_is_refused() {
        let lua = crate::SpringLua::new(fixtures()).unwrap();
        for call in [
            "VFS.Include(long)",
            "VFS.LoadFile(long)",
            "VFS.FileExists(long)",
            "VFS.DirList(long)",
            "VFS.SubDirs('withinclude', long)",
        ] {
            let src = format!("local long = ('a'):rep(4097) return {{ {call} }}");
            let said = lua.eval_value(&src, "a.lua").unwrap_err().to_string();
            assert!(said.contains("at most 4096 bytes"), "{call}: {said}");
        }
    }

    #[test]
    fn listing_folders_stops_at_a_limit() {
        let limits = Limits::default();
        let root = Root::new(&fixtures());
        let list = |limits: &Limits| super::list(&root, "", None, true, Kind::File, limits);
        assert!(!list(&limits).unwrap().is_empty());
        limits.keep(limits.memory()).unwrap_err();
        list(&limits).unwrap_err();
    }

    #[test]
    fn a_vfs_pattern_matches_as_the_engine_does() {
        assert!(glob("*.lua", "vector.lua"));
        assert!(!glob("*.lua", "vector.lua.bak"));
        assert!(glob("*", "anything"));
        assert!(glob("v?ctor.lua", "vector.lua"));
        assert!(glob("*a*b", "xxaxxb"));
        assert!(!glob("*a*b", "xxaxx"));
        // A `*` in the name is still matched by the pattern's `*` as a wildcard.
        assert!(glob("*", "*x"));
        // Answers at once rather than trying every split of the name.
        assert!(!glob(&"*a".repeat(30), &"a".repeat(29)));
    }

    /// The fixture tree, which spells its folders and files in lower case.
    fn fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
    }

    /// What the engine would have read. Asserted as the path rather than as a
    /// successful read, because a case-insensitive filesystem would answer the
    /// read either way and prove nothing.
    #[test]
    fn a_path_resolves_to_the_casing_on_disk() {
        let root = fixtures();
        assert_eq!(
            resolve(&root, "WITHINCLUDE/MapInfo.lua"),
            Some(root.join("withinclude/mapinfo.lua"))
        );
        assert_eq!(
            resolve_case(&root, Path::new("WithInclude/MAPINFO.LUA")),
            root.join("withinclude/mapinfo.lua")
        );
    }

    /// A name nothing on disk answers is kept as the caller wrote it, so a read
    /// fails as a missing file rather than as something else.
    #[test]
    fn a_path_to_nothing_is_kept_as_written() {
        let root = fixtures();
        assert_eq!(
            resolve(&root, "withinclude/NoSuchFile.lua"),
            Some(root.join("withinclude/NoSuchFile.lua"))
        );
    }

    /// The root boundary is unchanged by the lookup: a segment is only ever
    /// matched against what is in the directory above it.
    #[test]
    fn traversal_is_still_refused() {
        for path in [
            "withinclude/../mapinfo.lua",
            "withinclude/.. /mapinfo.lua",
            ". ./x",
        ] {
            assert_eq!(resolve(&fixtures(), path), None, "{path}");
        }
        // A name may end in a dot or a space on macOS and Linux.
        assert!(resolve(&fixtures(), "withinclude/notes. ").is_some());
    }

    #[test]
    fn a_part_with_a_colon_is_refused() {
        for path in ["D:/x", "D:x", "sub/D:/x", r"sub\D:\x", "mapinfo.lua:x"] {
            assert_eq!(resolve(&fixtures(), path), None, "{path}");
        }
        let root = fixtures();
        assert_eq!(
            resolve(&root, r"withinclude\sub/extra.lua"),
            Some(root.join("withinclude/sub/extra.lua"))
        );
    }

    /// A listing is spelled by the caller down to the directory asked for, and
    /// by the engine's index below it (issue #964).
    #[test]
    fn a_listing_keeps_the_asked_for_dir_and_lower_cases_the_rest() {
        let root = fixtures();
        assert_eq!(
            list(&root, "WithInclude", None, false, Kind::File),
            vec!["WithInclude/mapinfo.lua"]
        );
        assert_eq!(
            list(&root, "WithInclude/", None, true, Kind::File),
            vec!["WithInclude/mapinfo.lua", "WithInclude/sub/extra.lua"]
        );
        assert_eq!(
            list(&root, "WithInclude", None, false, Kind::Dir),
            vec!["WithInclude/sub/"]
        );
    }

    /// Listing the root itself names each entry bare, because there is no dir
    /// to put back on the front.
    #[test]
    fn listing_the_root_names_entries_bare() {
        assert_eq!(
            list(&fixtures(), "", None, false, Kind::Dir),
            vec!["mission/", "modinfo/", "selfcontained/", "withinclude/"]
        );
    }

    /// A directory keeps the separator it was cut at, because
    /// `GetDirsInDir` pushes `name.substr(0, slash + 1)` (issue #973). Lua that
    /// concatenates a name onto one gets the engine's answer.
    #[test]
    fn a_listed_directory_keeps_its_trailing_slash() {
        assert_eq!(
            list(&fixtures(), "mission", None, false, Kind::Dir),
            vec!["mission/missions/"]
        );
    }

    /// A recursive listing cuts at the last separator, so it names the
    /// directory each file sits directly in and not the ones above it.
    #[test]
    fn a_recursive_listing_names_only_the_deepest_directory() {
        assert_eq!(
            list(&fixtures(), "", None, true, Kind::Dir),
            vec![
                "mission/missions/demo/",
                "modinfo/",
                "selfcontained/",
                "withinclude/",
                "withinclude/sub/",
            ]
        );
    }

    /// A directory with no file under it is not in the index to be listed,
    /// because `CDirArchive` builds the index from a file scan.
    #[test]
    fn a_directory_holding_no_files_is_not_listed() {
        let tmp = tempfile::tempdir().expect("temp dir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("empty/deeper")).expect("mkdir");
        std::fs::create_dir_all(root.join("full")).expect("mkdir");
        std::fs::write(root.join("full/unit_ai.lua"), "").expect("write");
        assert_eq!(list(root, "", None, false, Kind::Dir), vec!["full/"]);
    }

    /// The pattern is matched against the whole name below the dir asked for,
    /// as `InsertVFSFiles` matches it against `f`, so a separator in the
    /// pattern is matchable. `*` crosses one, because the engine compiles it to
    /// `.*` and matches the whole string.
    #[test]
    fn a_pattern_is_matched_against_the_whole_path_below_the_dir() {
        let root = fixtures();
        assert_eq!(
            list(&root, "withinclude", Some("*/*.lua"), true, Kind::File),
            vec!["withinclude/sub/extra.lua"]
        );
        assert_eq!(
            list(&root, "withinclude", Some("sub/*"), true, Kind::File),
            vec!["withinclude/sub/extra.lua"]
        );
        // The name a SubDirs pattern sees has the separator on the end.
        assert_eq!(
            list(&root, "withinclude", Some("sub/"), false, Kind::Dir),
            vec!["withinclude/sub/"]
        );
        assert!(list(&root, "withinclude", Some("sub"), false, Kind::Dir).is_empty());
    }

    /// Two spellings of one name are one entry, because they are one key in
    /// the engine's index.
    ///
    /// Real only on a case-sensitive filesystem, where both directories exist.
    /// On a case-insensitive one the second `create_dir_all` lands in the
    /// first, and the same answer is expected for the simpler reason.
    #[test]
    fn two_spellings_of_one_folder_are_listed_once() {
        let tmp = tempfile::tempdir().expect("temp dir");
        let root = tmp.path();
        for spelling in ["LuaRules/Gadgets", "luarules/gadgets"] {
            std::fs::create_dir_all(root.join(spelling)).expect("mkdir");
            std::fs::write(root.join(spelling).join("unit_ai.lua"), "").expect("write");
        }
        assert_eq!(
            list(root, "", None, true, Kind::File),
            vec!["luarules/gadgets/unit_ai.lua"]
        );
        assert_eq!(
            list(root, "", None, true, Kind::Dir),
            vec!["luarules/gadgets/"]
        );
    }

    /// The wildcard still filters, and still filters on the name as written
    /// rather than on the key, because it is matched case-insensitively either
    /// way.
    #[test]
    fn a_pattern_still_filters() {
        let root = fixtures();
        assert_eq!(
            list(&root, "withinclude", Some("*.LUA"), false, Kind::File),
            vec!["withinclude/mapinfo.lua"]
        );
        assert!(list(&root, "withinclude", Some("*.txt"), false, Kind::File).is_empty());
    }
}
