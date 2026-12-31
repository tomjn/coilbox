//! Extract Spring map archives — `.sdz` (zip) and `.sd7` (7-zip) — so the
//! decompiler can work from a packaged map, not just a loose `.smf`. A map
//! archive holds `maps/<name>.smf` plus the matching `.smt`, which mapdecompile
//! needs side-by-side; we extract the whole tree and locate the inner `.smf`.

//!
//! [`pack_map`] goes the other way and writes a compiled map's `.sdz` or `.sd7`.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use crate::luapatch::{apply, dir_lists, string_literals, DirList, Key, Mode, Val};
use crate::project_files::{self, Aside};
use crate::Cancel;

/// What [`pack_map`] wrote.
#[derive(Debug)]
pub struct Packed {
    pub path: PathBuf,
    /// Every entry in the archive, by its path inside it.
    pub files: Vec<String>,
}

/// The kind of archive a map is packaged as.
#[derive(Debug, Clone, Copy, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    /// A zip.
    #[default]
    Sdz,
    /// A 7-Zip.
    Sd7,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Format::Sdz => "sdz",
            Format::Sd7 => "sd7",
        }
    }
}

/// An archive that can no longer be read once the run is cancelled, which stops the
/// unpacking of it in the middle of a file.
pub(crate) struct Stoppable<'a>(pub File, pub &'a Cancel);

impl Read for Stoppable<'_> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.1.check().map_err(std::io::Error::other)?;
        self.0.read(buf)
    }
}

impl Seek for Stoppable<'_> {
    fn seek(&mut self, to: SeekFrom) -> std::io::Result<u64> {
        self.0.seek(to)
    }
}

/// Extract `archive` into `dest`, dispatching on the file extension. A link at `dest` is
/// refused, because an archive's folder can hold one at the name coilbox picks. A cancel
/// leaves what was extracted so far to the caller.
#[expect(
    clippy::disallowed_methods,
    reason = "a link at the folder is refused first, and what goes in it is checked"
)]
pub fn extract_archive(archive: &Path, dest: &Path, cancel: &Cancel) -> Result<(), String> {
    cancel.check()?;
    project_files::refuse_linked_root(dest)?;
    let ext = archive
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if matches!(ext.as_str(), "sd7" | "7z") {
        refuse_colons(archive).map_err(|e| format!("failed to extract sd7: {e}"))?;
    }
    std::fs::create_dir_all(dest).map_err(|e| format!("could not create extract dir: {e}"))?;
    let file = File::open(archive).map_err(|e| format!("could not open archive: {e}"))?;
    let file = Stoppable(file, cancel);
    let done = match ext.as_str() {
        // `extract` refuses an entry that would leave `dest`, by its name or
        // through a link that is there already.
        "sdz" | "zip" => zip::ZipArchive::new(file)
            .map_err(|e| format!("invalid zip/sdz: {e}"))
            .and_then(|mut zip| {
                zip.extract(dest)
                    .map_err(|e| format!("failed to extract sdz: {e}"))
            }),
        // This refuses only a name that would leave `dest`.
        "sd7" | "7z" => {
            sevenz_rust2::decompress_with_extract_fn(file, dest, |entry, reader, path| {
                project_files::make_folder(dest, path.parent().unwrap_or(dest))
                    .and_then(|()| project_files::clear_links([path.clone()]))
                    .map_err(|e| sevenz_rust2::Error::Other(e.into()))?;
                sevenz_rust2::default_entry_extract_fn(&dated(entry), reader, path)
            })
            .map_err(|e| format!("failed to extract sd7: {e}"))
        }
        other => Err(format!("unsupported archive type: .{other}")),
    };
    // Rather than the read error that a cancel ends in.
    cancel.check()?;
    done
}

/// `entry` with now for the dates the archive does not hold. 7-Zip reads a date
/// that is not there as 1601, and sets it on the unpacked file.
fn dated(entry: &sevenz_rust2::ArchiveEntry) -> sevenz_rust2::ArchiveEntry {
    let mut entry = entry.clone();
    if let Ok(now) = sevenz_rust2::NtTime::try_from(std::time::SystemTime::now()) {
        if !entry.has_last_modified_date {
            entry.last_modified_date = now;
        }
        if !entry.has_access_date {
            entry.access_date = now;
        }
    }
    entry
}

/// The files in `archive`, by their paths in it. None if it cannot be read, which
/// extracting it then says.
pub fn file_names(archive: &Path) -> Vec<PathBuf> {
    let is_zip = archive
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("sdz"));
    let names: Vec<String> = if is_zip {
        let zip = File::open(archive).ok().map(zip::ZipArchive::new);
        let zip = zip.and_then(Result::ok);
        zip.map_or(Vec::new(), |zip| {
            let names = zip.file_names().flatten();
            names.map(|name| name.to_string()).collect()
        })
    } else {
        let listing = sevenz_rust2::Archive::open(archive);
        listing.map_or(Vec::new(), |a| {
            a.files.iter().map(|e| e.name.to_string()).collect()
        })
    };
    names
        .iter()
        .filter_map(|n| crate::sanitize_rel(n))
        .collect()
}

/// Refuse a 7-Zip that holds a name with a colon, which names a drive or a file's
/// stream on Windows. The zip reader refuses one there by itself.
fn refuse_colons(archive: &Path) -> Result<(), String> {
    let listing = sevenz_rust2::Archive::open(archive).map_err(|e| e.to_string())?;
    match listing.files.iter().find(|e| e.name.contains(':')) {
        Some(entry) => Err(format!("it holds a file named {:?}", entry.name)),
        None => Ok(()),
    }
}

/// A file that goes into the archive: where it is on disk and the forward slash
/// path it goes in at.
pub(crate) struct Entry {
    pub archive_path: String,
    pub source: PathBuf,
}

/// The folder the archive is built from. A compile into a decompiled map's own
/// `maps/` folder sits inside that map's folder, and the map's other files
/// (`mapconfig/`, a sky, Lua it includes) are beside `maps/`, so the archive root
/// is the folder above. Any other output folder is the root itself.
pub(crate) fn archive_root(dir: &Path) -> &Path {
    let is_maps = dir
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("maps"));
    match dir.parent() {
        Some(parent) if is_maps && !parent.as_os_str().is_empty() => parent,
        _ => dir,
    }
}

/// The folder on disk that the archive's `maps/` comes from, for a map that
/// compiles into `dir`: `dir` itself when it is that `maps/` folder, otherwise
/// the one inside it.
pub(crate) fn maps_dir(dir: &Path) -> PathBuf {
    if archive_root(dir) == dir {
        dir.join("maps")
    } else {
        dir.to_path_buf()
    }
}

/// Where a file that `literal` names is on disk, and the path it goes in at.
///
/// The engine reads `skyBox` only from `maps/<ref>`, and the other textures from
/// `<ref>` or else `maps/<ref>` (`ISky.cpp`, `FIND_MAP_TEXTURE`). A file under
/// `maps/` is therefore the one to pack. `VFS.Include` reads from the archive
/// root. In the compile folder a `maps/` folder is the compile folder itself
/// (see [`archive_root`]), and anything else is found from the root.
fn locate(dir: &Path, root: &Path, literal: &str) -> Option<(String, PathBuf, String)> {
    let rel = crate::sanitize_rel(literal)?;
    let rel_text = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    let nested = root != dir;
    let mut candidates = Vec::new();
    if nested {
        // `dir` is the archive's `maps/` folder.
        candidates.push((format!("maps/{rel_text}"), dir.join(&rel)));
        candidates.push((rel_text.clone(), root.join(&rel)));
    } else {
        candidates.push((format!("maps/{rel_text}"), dir.join("maps").join(&rel)));
        candidates.push((rel_text.clone(), dir.join(&rel)));
    }
    let (archive_path, source) = candidates.into_iter().find(|(_, p)| p.is_file())?;
    Some((archive_path, source, rel_text))
}

/// What a Lua file asks for: a file by name, or the files in a folder that match
/// a pattern.
enum Wanted {
    Literal(String),
    Found(String, PathBuf, String),
}

/// Whether `name` matches a `VFS.DirList` pattern, where `*` is any run of
/// characters and `?` is one. Case is ignored, as the engine's file system does.
/// It remembers where the last `*` was and tries one later start each time the
/// rest fails, so the work is at most the pattern's length times the name's.
fn glob_matches(pattern: &[u8], name: &[u8]) -> bool {
    let (mut p, mut n) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while n < name.len() {
        match pattern.get(p) {
            Some(b'*') => {
                star = Some((p, n));
                p += 1;
            }
            Some(&c) if c == b'?' || c.eq_ignore_ascii_case(&name[n]) => {
                p += 1;
                n += 1;
            }
            _ => match star {
                Some((sp, sn)) => {
                    p = sp + 1;
                    n = sn + 1;
                    star = Some((sp, sn + 1));
                }
                None => return false,
            },
        }
    }
    pattern[p..].iter().all(|&c| c == b'*')
}

/// The files in the archive folder `list.folder` that match its pattern, by
/// name, and with `recursive` the ones in the folders below it too.
fn listed_files(root: &Path, list: &DirList) -> Vec<Wanted> {
    fn walk(disk: &Path, archive: &str, list: &DirList, out: &mut Vec<(String, PathBuf)>) {
        let Ok(entries) = std::fs::read_dir(disk) else {
            return;
        };
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            let path = e.path();
            if path.is_file() {
                if glob_matches(list.pattern.as_bytes(), name.as_bytes()) {
                    out.push((format!("{archive}/{name}"), path));
                }
            } else if list.recursive && e.file_type().is_ok_and(|t| t.is_dir()) {
                // `file_type` does not follow a link, so a linked folder is
                // skipped rather than walked.
                walk(&path, &format!("{archive}/{name}"), list, out);
            }
        }
    }
    let Some(rel) = crate::sanitize_rel(&list.folder) else {
        return Vec::new();
    };
    let rel_text = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/");
    let mut found = Vec::new();
    walk(&root.join(&rel), &rel_text, list, &mut found);
    found
        .into_iter()
        .map(|(archive_path, path)| Wanted::Found(archive_path.clone(), path, archive_path))
        .collect()
}

/// The kinds of file a map's Lua names, so a literal with one of these endings
/// that leads nowhere is a missing file rather than a word.
const FILE_KINDS: [&str; 17] = [
    "dds", "tga", "png", "jpg", "jpeg", "bmp", "tif", "tiff", "lua", "smf", "smt", "s3o", "3do",
    "dae", "obj", "wav", "ogg",
];

/// What the engine's own `bitmaps.sdz` and `maphelper.sdz` give every map, so
/// naming one is not a missing file.
const ENGINE_FILES: [&str; 8] = [
    "bitmaps/detailtex.bmp",
    "bitmaps/detailtex2.bmp",
    "bitmaps/foam.jpg",
    "bitmaps/ocean.jpg",
    "bitmaps/waterbump.png",
    "bitmaps/waterbump_4tiles.dds",
    "bitmaps/clouddetail.bmp",
    "bitmaps/shorewaverand.png",
];

/// The name to report when nothing is found for `literal`, or `None` when it is
/// not a file the map has to bring. A path with a drive, such as `D:/sky.dds`,
/// is on the author's own disk and never in the map, so it is reported as it is
/// written.
fn missing_name(literal: &str, own: &[String]) -> Option<String> {
    let has_drive = matches!(literal.as_bytes(), [drive, b':', ..] if drive.is_ascii_alphabetic());
    let text = if has_drive {
        literal.to_string()
    } else {
        crate::sanitize_rel(literal)?
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/")
    };
    let kind = Path::new(&text).extension()?.to_str()?;
    if !FILE_KINDS.iter().any(|k| k.eq_ignore_ascii_case(kind)) || literal.contains(['*', '?']) {
        return None;
    }
    let lower = text.to_ascii_lowercase();
    let provided = ENGINE_FILES.contains(&lower.as_str())
        || lower.starts_with("bitmaps/caustics/")
        || lower.starts_with("maphelper/")
        || own.iter().any(|o| o.eq_ignore_ascii_case(&text));
    (!provided).then_some(text)
}

/// The files that `src` asks for, by a string literal or a `DirList` of a
/// folder, and that those files, if they are Lua, ask for in turn (a
/// `VFS.Include` of a file that includes another). The map's own `.smf`, `.smt`
/// and `mapinfo.lua` are not listed, because [`contents`] places those itself.
/// Names that lead to no file are added to `missing`.
fn referenced_files(
    dir: &Path,
    src: &str,
    name: &str,
    missing: &mut Vec<String>,
) -> Result<Vec<Entry>, String> {
    let root = archive_root(dir);
    // Named as the archive holds them and as a `mapinfo.lua` writes them.
    let own = [
        "mapinfo.lua".to_string(),
        format!("maps/{name}.smf"),
        format!("maps/{name}.smt"),
        format!("{name}.smf"),
        format!("{name}.smt"),
    ];
    let asked_by = |text: &str| -> Result<Vec<Wanted>, String> {
        let mut wanted: Vec<Wanted> = string_literals(text)?
            .into_iter()
            .map(Wanted::Literal)
            .collect();
        for list in dir_lists(text)? {
            wanted.extend(listed_files(root, &list));
        }
        Ok(wanted)
    };
    let mut out: Vec<Entry> = Vec::new();
    let mut pending = asked_by(src).map_err(|e| format!("could not scan mapinfo.lua: {e}"))?;
    let mut next = 0;
    while next < pending.len() {
        let found = match &pending[next] {
            Wanted::Literal(literal) => locate(dir, root, literal),
            Wanted::Found(a, p, n) => Some((a.clone(), p.clone(), n.clone())),
        };
        let Some((archive_path, source, named)) = found else {
            if let Wanted::Literal(literal) = &pending[next] {
                if let Some(gone) = missing_name(literal, &own) {
                    if !missing.iter().any(|m| m.eq_ignore_ascii_case(&gone)) {
                        missing.push(gone);
                    }
                }
            }
            next += 1;
            continue;
        };
        next += 1;
        if [&archive_path, &named]
            .iter()
            .any(|p| own.iter().any(|o| o.eq_ignore_ascii_case(p)))
            || out.iter().any(|r| r.archive_path == archive_path)
        {
            continue;
        }
        project_files::refuse_way_out(root, &source)?;
        if archive_path.to_ascii_lowercase().ends_with(".lua") {
            let text = std::fs::read_to_string(&source)
                .map_err(|e| format!("could not read {}: {e}", source.display()))?;
            pending.extend(
                asked_by(&text).map_err(|e| format!("could not scan {}: {e}", source.display()))?,
            );
        }
        out.push(Entry {
            archive_path,
            source,
        });
    }
    Ok(out)
}

/// Whether `name` is a file or folder the archive leaves out wherever it is
/// found: a name starting with a dot (`.git`, `.DS_Store`, an editor's folder) or
/// the thumbnail files Windows and old archivers leave behind. A mapper can keep
/// a folder out of the package by starting its name with a dot.
pub(crate) fn is_left_out(name: &str) -> bool {
    name.starts_with('.')
        || name.eq_ignore_ascii_case("desktop.ini")
        || name.eq_ignore_ascii_case("thumbs.db")
}

/// The folders the engine reads from a map by convention. They are packed from
/// any compile folder, where other folders may be sources.
const MAP_FOLDERS: [&str; 10] = [
    "mapconfig",
    "LuaGaia",
    "LuaRules",
    "LuaUI",
    "features",
    "objects3d",
    "unittextures",
    "sounds",
    "bitmaps",
    "shaders",
];

/// The files beside a decompiled map's `maps/` folder that the archive carries
/// whether or not a Lua file names them: every folder (the engine reads
/// `LuaGaia/`, `features/`, `objects3d/`, `unittextures/` and the rest by
/// convention, not by name) and the root `mapoptions.lua`, the only root file
/// besides `mapinfo.lua` that the engine reads from a map. Other loose files at
/// the root (notes, a readme, source images) stay out, as does `maps/`, which
/// [`contents`] places itself. A compile folder of any other name holds loose
/// sources among its files and nothing says which belong to the map, so from it
/// only the folders in [`MAP_FOLDERS`] and `mapoptions.lua` are taken.
fn beside_maps(dir: &Path) -> Result<Vec<Entry>, String> {
    /// The entries of `disk` by name. A folder that cannot be read fails the
    /// package, because it would otherwise succeed with map files missing.
    fn entries(disk: &Path) -> Result<Vec<(String, std::fs::FileType, PathBuf)>, String> {
        let mut found = Vec::new();
        let read = |e: std::io::Error| format!("could not read {}: {e}", disk.display());
        for e in std::fs::read_dir(disk).map_err(read)? {
            let e = e.map_err(read)?;
            // `file_type` does not follow a link, so a linked file or folder is
            // skipped rather than followed out of the map.
            let kind = e.file_type().map_err(read)?;
            found.push((e.file_name().to_string_lossy().into_owned(), kind, e.path()));
        }
        found.sort_by(|a, b| a.0.cmp(&b.0));
        Ok(found)
    }
    fn walk(disk: &Path, archive: &str, out: &mut Vec<Entry>) -> Result<(), String> {
        for (name, kind, path) in entries(disk)? {
            if is_left_out(&name) {
                continue;
            }
            let archive_path = format!("{archive}/{name}");
            if kind.is_dir() {
                walk(&path, &archive_path, out)?;
            } else if kind.is_file() {
                out.push(Entry {
                    archive_path,
                    source: path,
                });
            }
        }
        Ok(())
    }
    let root = archive_root(dir);
    let named_only = root == dir;
    let mut out = Vec::new();
    for (name, kind, path) in entries(root)? {
        if is_left_out(&name) || name.eq_ignore_ascii_case("maps") {
            continue;
        }
        if kind.is_dir() {
            if named_only && !MAP_FOLDERS.iter().any(|f| f.eq_ignore_ascii_case(&name)) {
                continue;
            }
            walk(&path, &name, &mut out)?;
        } else if kind.is_file() && name.eq_ignore_ascii_case("mapoptions.lua") {
            out.push(Entry {
                archive_path: name,
                source: path,
            });
        }
    }
    Ok(out)
}

/// What the archive of the map compiled as `<dir>/<name>.smf` holds.
pub(crate) struct Contents {
    /// The archive's copy of `mapinfo.lua`, `None` when `dir` has none yet.
    pub mapinfo: Option<String>,
    /// Every file, in the order it goes in. A file that is not there yet (the
    /// compiled map, `mapinfo.lua`) has no entry.
    pub entries: Vec<Entry>,
    /// Files `mapinfo.lua`, or Lua it reads, names that are not there.
    pub missing: Vec<String>,
}

/// The rules for what a package holds, shared by [`pack_map`] and the list shown
/// before it. Nothing is written. `name` is empty when the map has none yet.
///
/// The archive holds `mapinfo.lua` at the root, the `.smf` and `.smt` under
/// `maps/`, and any file the `mapinfo.lua` refers to at the path the engine looks
/// for it, along with the files those Lua files refer to. The folders beside
/// `maps/` and `mapoptions.lua` are added too (see [`beside_maps`]).
///
/// A named file that a link takes out of the map is refused. A project from someone
/// else could otherwise put a file of the author's in the package they share.
pub(crate) fn contents(dir: &Path, name: &str) -> Result<Contents, String> {
    if name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(format!("\"{name}\" is not a usable map name"));
    }
    let root = archive_root(dir);
    let mapinfo_path = dir.join("mapinfo.lua");
    project_files::refuse_way_out(root, &mapinfo_path)?;
    let src = match std::fs::read_to_string(&mapinfo_path) {
        Ok(src) => Some(src),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("could not read {}: {e}", mapinfo_path.display())),
    };
    let mapinfo = src
        .map(|src| {
            apply(
                &src,
                &[Key::Name("mapfile".into())],
                &Val::Str(format!("maps/{name}.smf")),
                Mode::Set,
            )
        })
        .transpose()?;

    let mut entries = Vec::new();
    let mut missing = Vec::new();
    if mapinfo.is_some() {
        entries.push(Entry {
            archive_path: "mapinfo.lua".into(),
            source: mapinfo_path,
        });
    }
    if !name.is_empty() {
        for file in [format!("{name}.smf"), format!("{name}.smt")] {
            let source = dir.join(&file);
            if source.is_file() {
                project_files::refuse_way_out(root, &source)?;
                entries.push(Entry {
                    archive_path: format!("maps/{file}"),
                    source,
                });
            }
        }
    }
    let mut add = |found: Vec<Entry>| {
        for r in found {
            if !entries
                .iter()
                .any(|have: &Entry| have.archive_path.eq_ignore_ascii_case(&r.archive_path))
            {
                entries.push(r);
            }
        }
    };
    if let Some(info) = &mapinfo {
        add(referenced_files(dir, info, name, &mut missing)?);
    }
    if root.is_dir() {
        add(beside_maps(dir)?);
    }
    Ok(Contents {
        mapinfo,
        entries,
        missing,
    })
}

/// Write `<dir>/<name>.sdz` or `.sd7`, as `format` says, from the files a compile left in `dir`, as
/// [`contents`] chooses them. In the archive's copy of
/// `mapinfo.lua`, `mapfile` is `maps/<name>.smf`, because the engine reads that
/// key as a path inside the archive. The loose file beside the compile is not
/// touched. `smtFileName0` needs no change, because the engine looks for the
/// tile file in the folder of the `.smf`.
pub fn pack_map(dir: &Path, name: &str, format: Format) -> Result<Packed, String> {
    let name = name.trim();
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(format!("\"{name}\" is not a usable map name"));
    }
    let mapinfo_path = dir.join("mapinfo.lua");
    if !mapinfo_path.exists() {
        return Err(format!(
            "{} is not there. Write mapinfo.lua first, because an archive without it cannot be loaded.",
            mapinfo_path.display()
        ));
    }
    for f in [
        dir.join(format!("{name}.smf")),
        dir.join(format!("{name}.smt")),
    ] {
        if !f.is_file() {
            return Err(format!(
                "{} is not there. Compile the map first.",
                f.display()
            ));
        }
    }
    let contents = contents(dir, name)?;

    let ext = format.extension();
    let archive = dir.join(format!("{name}.{ext}"));
    let mut files = Vec::new();
    let mut aside = Aside::default();
    aside.add(archive_root(dir), &archive, |file| {
        match format {
            Format::Sdz => write_zip(file, &mut files, &contents),
            Format::Sd7 => write_7z(file, &mut files, &contents),
        }
        .map_err(|e| format!("could not write {}: {e}", archive.display()))
    })?;
    aside.put_in_place()?;
    Ok(Packed {
        path: archive,
        files,
    })
}

fn write_zip(file: &mut File, files: &mut Vec<String>, contents: &Contents) -> Result<(), String> {
    use zip::write::SimpleFileOptions;
    let mut zip = zip::ZipWriter::new(file);
    let deflated =
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

    // Files are copied through rather than read whole: a large map's `.smt` is
    // hundreds of megabytes.
    let mut add = |entry: &str,
                   mut from: &mut dyn std::io::Read,
                   opts: SimpleFileOptions|
     -> Result<(), String> {
        zip.start_file(entry, opts)
            .map_err(|e| format!("could not add {entry}: {e}"))?;
        std::io::copy(&mut from, &mut zip).map_err(|e| format!("could not add {entry}: {e}"))?;
        files.push(entry.to_string());
        Ok(())
    };

    for r in &contents.entries {
        if let (Some(info), "mapinfo.lua") = (&contents.mapinfo, r.archive_path.as_str()) {
            add(&r.archive_path, &mut info.as_bytes(), deflated)?;
            continue;
        }
        let mut from = std::fs::File::open(&r.source)
            .map_err(|e| format!("could not read {}: {e}", r.source.display()))?;
        // The compiler already compressed the tile file.
        let is_smt = r.source.extension().is_some_and(|e| e == "smt");
        add(
            &r.archive_path,
            &mut from,
            if is_smt { stored } else { deflated },
        )?;
    }
    zip.finish().map_err(|e| format!("could not finish: {e}"))?;
    Ok(())
}

/// How much of a file one core compresses at a time. The next part cannot refer back to it, so
/// smaller parts make a larger package: with an `.smt` of 160 MB it is 4% larger with these than
/// in one part, and 9% with parts of 16 MB.
const PART: u64 = 32 << 20;

/// Each file is compressed on its own (non-solid), so the engine and coilbox
/// can read one without unpacking those before it. `push_archive_entry` does
/// that, where `push_archive_entries` would make a solid block.
///
/// A large file is compressed in parts, on all cores.
fn write_7z(file: &mut File, files: &mut Vec<String>, contents: &Contents) -> Result<(), String> {
    use sevenz_rust2::encoder_options::Lzma2Options;
    use sevenz_rust2::{ArchiveEntry, ArchiveWriter};
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get() as u32);
    let mut archive = ArchiveWriter::new(file).map_err(|e| format!("could not start: {e}"))?;
    archive.set_content_methods(vec![Lzma2Options::from_level_mt(6, cores, PART).into()]);
    let mut add = |entry: &str, from: Option<&mut dyn std::io::Read>| -> Result<(), String> {
        archive
            .push_archive_entry(ArchiveEntry::new_file(entry), from)
            .map_err(|e| format!("could not add {entry}: {e}"))?;
        files.push(entry.to_string());
        Ok(())
    };

    for r in &contents.entries {
        if let (Some(info), "mapinfo.lua") = (&contents.mapinfo, r.archive_path.as_str()) {
            add(&r.archive_path, Some(&mut info.as_bytes()))?;
            continue;
        }
        let read = |e: std::io::Error| format!("could not read {}: {e}", r.source.display());
        let mut from = std::fs::File::open(&r.source).map_err(read)?;
        // 7-Zip records an empty file as one with no data stream.
        let empty = from.metadata().map_err(read)?.len() == 0;
        add(
            &r.archive_path,
            (!empty).then_some(&mut from as &mut dyn std::io::Read),
        )?;
    }
    archive
        .finish()
        .map_err(|e| format!("could not finish: {e}"))?;
    Ok(())
}

/// Find the map `.smf` within an extracted tree. Prefers one under a `maps/`
/// directory (the Spring convention), else the first `.smf` found.
pub fn find_smf(root: &Path) -> Option<PathBuf> {
    let mut all = Vec::new();
    walk_smf(root, &mut all);
    all.iter()
        .find(|p| {
            p.components()
                .any(|c| c.as_os_str().to_string_lossy().eq_ignore_ascii_case("maps"))
        })
        .cloned()
        .or_else(|| all.into_iter().next())
}

fn walk_smf(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if project_files::is_aside(&entry.file_name()) {
            continue;
        } else if p.is_dir() {
            walk_smf(&p, out);
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("smf"))
            .unwrap_or(false)
        {
            out.push(p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn a_file_on_the_authors_own_disk_is_reported_as_missing() {
        for literal in ["D:/sky.dds", r"c:\maps\sky.DDS", "D:sky.dds"] {
            assert_eq!(missing_name(literal, &[]).as_deref(), Some(literal));
        }
        assert_eq!(
            missing_name(r"maps\sky.dds", &[]).as_deref(),
            Some("maps/sky.dds")
        );
        for literal in [
            "https://example.com/sky.png",
            "D:",
            "a: b",
            "x:y.txt",
            "../sky.dds",
        ] {
            assert_eq!(missing_name(literal, &[]), None, "{literal}");
        }
    }

    /// Round-trip a real .sdz (zip): write one, extract it, and confirm find_smf
    /// locates the entry under maps/ — exercising the zip crate path for real.
    #[test]
    fn extracts_sdz_and_finds_smf() {
        let base = std::env::temp_dir().join("mapconv_sdz_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sdz = base.join("MyMap.sdz");

        let file = std::fs::File::create(&sdz).unwrap();
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        zip.add_directory("maps/", opts).unwrap();
        zip.start_file("maps/MyMap.smf", opts).unwrap();
        zip.write_all(b"spring map file\0dummy").unwrap();
        zip.start_file("maps/MyMap.smt", opts).unwrap();
        zip.write_all(b"spring tilefile\0").unwrap();
        zip.finish().unwrap();

        let dest = base.join("out");
        extract_archive(&sdz, &dest, &Cancel::default()).unwrap();
        let smf = find_smf(&dest).expect("should find the extracted .smf");
        assert!(smf.ends_with("maps/MyMap.smf"), "found {smf:?}");
        assert!(
            dest.join("maps/MyMap.smt").exists(),
            "the .smt should extract too"
        );
    }

    #[test]
    fn a_cancel_part_way_through_an_archive_stops_it() {
        let base = std::env::temp_dir().join("mapconv_stoppable_test");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sdz = base.join("MyMap.sdz");
        let mut zip = zip::ZipWriter::new(File::create(&sdz).unwrap());
        zip.start_file("a.smf", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"spring map file").unwrap();
        zip.finish().unwrap();

        let cancel = Cancel::default();
        let file = Stoppable(File::open(&sdz).unwrap(), &cancel);
        let mut zip = zip::ZipArchive::new(file).unwrap();
        zip.extract(base.join("whole")).unwrap();
        cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
        let stopped = zip.extract(base.join("stopped")).unwrap_err();
        assert!(stopped.to_string().contains("cancelled"), "{stopped}");
        let _ = std::fs::remove_dir_all(&base);
    }

    const LOOSE_INFO: &str = "-- a mapper's file\nlocal mapinfo = {\n  name = \"MyMap\",\n  mapfile = \"MyMap.smf\",\n  smf = { smtFileName0 = \"MyMap.smt\" },\n  atmosphere = { skyBox = \"maps/sky.dds\" },\n  note = \"nothing.png\",\n}\nreturn mapinfo\n";

    fn compiled_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mapconv_pack_{}_{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("maps")).unwrap();
        std::fs::write(dir.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(dir.join("MyMap.smt"), b"spring tilefile\0".repeat(64)).unwrap();
        std::fs::write(dir.join("maps/sky.dds"), b"DDS sky").unwrap();
        std::fs::write(dir.join("heightmap.png"), b"not in the archive").unwrap();
        std::fs::write(dir.join("mapinfo.lua"), LOOSE_INFO).unwrap();
        dir
    }

    /// The archive the engine loads: mapinfo.lua at the root pointing at the
    /// .smf inside it, the .smf and .smt under maps/, the .smt stored, and the
    /// file mapinfo.lua names. A file it does not name stays out, and the
    /// mapper's loose mapinfo.lua is as they left it.
    #[test]
    fn packs_a_compiled_map_the_engine_can_load() {
        let dir = compiled_dir("ok");
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(packed.path, dir.join("MyMap.sdz"));
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "maps/sky.dds"
            ]
        );

        let mut zip = zip::ZipArchive::new(std::fs::File::open(&packed.path).unwrap()).unwrap();
        let mut info = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("mapinfo.lua").unwrap(), &mut info).unwrap();
        assert!(info.contains("mapfile = \"maps/MyMap.smf\""), "{info}");
        assert!(info.contains("-- a mapper's file"), "comments survive");
        assert!(info.contains("smtFileName0 = \"MyMap.smt\""), "{info}");
        assert_eq!(
            zip.by_name("maps/MyMap.smt").unwrap().compression(),
            zip::CompressionMethod::Stored
        );
        assert!(zip.by_name("heightmap.png").is_err());
        assert!(!dir.join("MyMap.sdz.tmp").exists());
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            LOOSE_INFO,
            "the loose file keeps its own mapfile"
        );

        // And it reads back the way the decompiler reads archives.
        let out = dir.join("out");
        extract_archive(&packed.path, &out, &Cancel::default()).unwrap();
        assert!(find_smf(&out).unwrap().ends_with("maps/MyMap.smf"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The engine reads `skyBox` from `maps/<skyBox>`, so a sky named as
    /// `skybox.jpg` and written to `maps/` goes in under `maps/`.
    #[test]
    fn a_reference_found_only_under_maps_is_packed_there() {
        let dir = compiled_dir("in-maps");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\", atmosphere = { skyBox = \"skybox.jpg\" } }",
        )
        .unwrap();
        std::fs::write(dir.join("maps/skybox.jpg"), b"sky").unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "maps/skybox.jpg"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `coilbox-map.json` is the author's own file, so it stays out of the
    /// archive in both layouts: beside the compile, and beside `maps/`.
    #[test]
    fn the_map_document_stays_out_of_the_archive() {
        let dir = compiled_dir("map-doc");
        std::fs::write(dir.join("coilbox-map.json"), "{\"version\":1}").unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert!(!packed.files.iter().any(|f| f.contains("coilbox-map")));

        let root =
            std::env::temp_dir().join(format!("mapconv_pack_{}_doc_sdd", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let maps = root.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::create_dir_all(root.join("mapconfig")).unwrap();
        std::fs::write(root.join("coilbox-map.json"), "{\"version\":1}").unwrap();
        std::fs::write(root.join("mapconfig/b.lua"), "return {}").unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        assert!(packed.files.contains(&"mapconfig/b.lua".to_string()));
        assert!(!packed.files.iter().any(|f| f.contains("coilbox-map")));
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The tiles copied into a project are sources, and can be someone else's art. So
    /// are the ground and heights that Compile puts them in.
    #[test]
    fn a_projects_tiles_stay_out_of_the_archive() {
        let root = crate::test_dir::temp_dir("mapconv-tiles");
        let maps = root.join("maps");
        let tiles = root.join(crate::tile_set::PROJECT_FOLDER).join("demo");
        for dir in [&maps, &tiles, &root.join("mapconfig")] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(tiles.join("tileset.json"), "{}").unwrap();
        std::fs::write(tiles.join("hill.png"), "x").unwrap();
        for name in [
            crate::ground_pass::GROUND_FILE,
            crate::ground_pass::RECORD_FILE,
            crate::tile_ground::HEIGHT_FILE,
            crate::tile_ground::VIEW_FILE,
            crate::tile_ground::RECORD_FILE,
            crate::patch_ground::HEIGHT_FILE,
            crate::patch_ground::RECORD_FILE,
            crate::room_ground::heights::HEIGHT_FILE,
            crate::protected_ground::RECORD_FILE,
            crate::void_ground::RECORD_FILE,
            crate::room_weather::RECORD_FILE,
            crate::tile_look::TYPES_FILE,
            crate::tile_look::RECORD_FILE,
        ] {
            // The project's folder can be the one the map is compiled into.
            std::fs::write(root.join(name), "x").unwrap();
            std::fs::write(maps.join(name), "x").unwrap();
        }
        std::fs::write(root.join("mapconfig/b.lua"), "return {}").unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        assert!(packed.files.contains(&"mapconfig/b.lua".to_string()));
        assert!(!packed.files.iter().any(|f| ["tile", "hill", "coilbox-"]
            .iter()
            .any(|part| f.contains(part))));
    }

    /// A recompiled map is compiled into the decompiled map's `maps/` folder, so
    /// the archive root is the folder above it. A `skyBox` there goes in under
    /// `maps/`, where the engine reads it, and the files the `mapinfo.lua`
    /// includes from beside `maps/` go in at their own paths, with the files they
    /// include in turn. Folders beside `maps/` are packed whole, so a Lua file
    /// nothing includes is in too.
    #[test]
    fn a_recompiled_map_packs_its_sky_and_includes_at_the_engine_paths() {
        let root = std::env::temp_dir().join(format!("mapconv_pack_{}_sdd", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let maps = root.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::create_dir_all(root.join("mapconfig/lua")).unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0".repeat(64)).unwrap();
        std::fs::write(maps.join("sky.dds"), b"DDS sky").unwrap();
        std::fs::write(maps.join("heightmap.png"), b"not in the archive").unwrap();
        // The lobby pictures a compile writes beside the map (issue #6092).
        std::fs::write(maps.join("MyMap.jpg"), b"lobby picture").unwrap();
        std::fs::write(maps.join("MyMap.png"), b"lobby picture").unwrap();
        std::fs::write(root.join("mapinfo.lua"), b"the decompiled map's own").unwrap();
        std::fs::write(
            root.join("mapconfig/lua/a.lua"),
            "return VFS.Include(\"mapconfig/b.lua\")",
        )
        .unwrap();
        std::fs::write(root.join("mapconfig/b.lua"), "return {}").unwrap();
        std::fs::write(root.join("mapconfig/unused.lua"), "return {}").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "local a = VFS.Include(\"mapconfig/lua/a.lua\")\nreturn { mapfile = \"MyMap.smf\", smf = { smtFileName0 = \"MyMap.smt\" }, atmosphere = { skyBox = \"sky.dds\" } }",
        )
        .unwrap();

        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "mapconfig/lua/a.lua",
                "maps/sky.dds",
                "mapconfig/b.lua",
                "mapconfig/unused.lua"
            ]
        );
        assert_eq!(packed.path, maps.join("MyMap.sdz"));
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A decompiled map with a feature set (Starwatcher, AcidicQuarry) keeps its
    /// `LuaGaia/`, `features/`, `objects3d/`, `unittextures/` and `maphelper/` in
    /// the package though no `mapinfo.lua` line names them, along with the root
    /// `mapoptions.lua`. The loose sources in `maps/`, a mapper's notes at the
    /// root, a folder or file starting with a dot and the thumbnail files stay
    /// out.
    #[test]
    fn a_recompiled_map_keeps_the_folders_the_decompiled_map_had() {
        let root = std::env::temp_dir().join(format!("mapconv_pack_{}_extras", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let maps = root.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        for dir in [
            "LuaGaia/Gadgets",
            "features",
            "objects3d",
            "unittextures",
            "maphelper",
            "mapconfig/featureplacer",
            ".git",
        ] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        let write = |p: &str| std::fs::write(root.join(p), p.as_bytes()).unwrap();
        for p in [
            "LuaGaia/main.lua",
            "LuaGaia/Gadgets/FP_featureplacer.lua",
            "features/rock1.lua",
            "objects3d/rock1.s3o",
            "unittextures/rock1a.tga",
            "maphelper/mapinfo.lua",
            "mapconfig/featureplacer/config.lua",
            "mapconfig/desktop.ini",
            "mapoptions.lua",
            "mapinfo.lua",
            "readme.txt",
            "heightmap.png",
            "MyMap.jpg",
            "MyMap.png",
            ".git/config",
            ".DS_Store",
            "maps/heightmap.png",
            "maps/MyMap.jpg",
            "maps/MyMap.png",
            "maps/Makefile",
            "maps/MyMap.smf",
            "maps/MyMap.smt",
            "maps/mapinfo.lua",
        ] {
            write(p);
        }
        std::fs::write(
            maps.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\", smf = { smtFileName0 = \"MyMap.smt\" } }",
        )
        .unwrap();

        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "LuaGaia/Gadgets/FP_featureplacer.lua",
                "LuaGaia/main.lua",
                "features/rock1.lua",
                "mapconfig/featureplacer/config.lua",
                "maphelper/mapinfo.lua",
                "mapoptions.lua",
                "objects3d/rock1.s3o",
                "unittextures/rock1a.tga"
            ]
        );

        // The root `mapinfo.lua` is the one Write mapinfo.lua made, not the
        // decompiled map's own.
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&packed.path).unwrap()).unwrap();
        let mut info = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("mapinfo.lua").unwrap(), &mut info).unwrap();
        assert!(info.contains("mapfile = \"maps/MyMap.smf\""), "{info}");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A file a `mapinfo.lua` names that is also in a folder beside `maps/` goes
    /// in once. A link in one of those folders is not followed.
    #[cfg(unix)]
    #[test]
    fn a_folder_beside_maps_adds_each_file_once_and_follows_no_link() {
        let root = std::env::temp_dir().join(format!("mapconv_pack_{}_once", std::process::id()));
        let outside =
            std::env::temp_dir().join(format!("mapconv_pack_{}_out2", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
        let maps = root.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::create_dir_all(root.join("mapconfig")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.lua"), "return {}").unwrap();
        std::fs::write(root.join("mapconfig/a.lua"), "return {}").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("mapconfig/out")).unwrap();
        std::os::unix::fs::symlink(&root, root.join("mapconfig/up")).unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "local a = VFS.Include(\"mapconfig/a.lua\")\nreturn { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "mapconfig/a.lua"
            ]
        );
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&outside);
    }

    /// A compile folder not named `maps` packs the engine's map folders and
    /// `mapoptions.lua`, and leaves out other folders and loose files.
    #[test]
    fn an_output_folder_not_named_maps_packs_the_map_folders_only() {
        let out = std::env::temp_dir().join(format!("mapconv_pack_{}_out", std::process::id()));
        let _ = std::fs::remove_dir_all(&out);
        std::fs::create_dir_all(out.join("mapconfig")).unwrap();
        std::fs::create_dir_all(out.join("LuaGaia")).unwrap();
        std::fs::create_dir_all(out.join("sources")).unwrap();
        std::fs::write(out.join("mapconfig/map_startboxes.lua"), "return {}").unwrap();
        std::fs::write(out.join("LuaGaia/main.lua"), "return {}").unwrap();
        std::fs::write(out.join("mapoptions.lua"), "return {}").unwrap();
        std::fs::write(out.join("sources/height.png"), b"png").unwrap();
        std::fs::write(out.join("notes.txt"), "notes").unwrap();
        std::fs::write(out.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(out.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(
            out.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&out, "MyMap", Format::Sdz).unwrap();
        for want in [
            "mapconfig/map_startboxes.lua",
            "LuaGaia/main.lua",
            "mapoptions.lua",
        ] {
            assert!(
                packed.files.iter().any(|f| f == want),
                "{want}: {:?}",
                packed.files
            );
        }
        for left in ["sources/height.png", "notes.txt"] {
            assert!(
                !packed.files.iter().any(|f| f == left),
                "{left}: {:?}",
                packed.files
            );
        }
        let _ = std::fs::remove_dir_all(&out);
    }

    /// A folder beside `maps/` that cannot be read fails the package and names
    /// the folder, rather than giving a package with its files missing.
    #[cfg(unix)]
    #[test]
    fn an_unreadable_folder_beside_maps_fails_the_package() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("mapconv_pack_{}_noread", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let maps = root.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::create_dir_all(root.join("LuaGaia")).unwrap();
        std::fs::write(root.join("LuaGaia/main.lua"), "return {}").unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let locked = root.join("LuaGaia");
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        // A user who can read it anyway (root) cannot show the failure.
        let readable = std::fs::read_dir(&locked).is_ok();
        let result = pack_map(&maps, "MyMap", Format::Sdz);
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
        if !readable {
            let err = result.unwrap_err();
            assert!(err.contains("LuaGaia"), "{err}");
            assert!(!maps.join("MyMap.sdz").exists());
            assert!(!maps.join("MyMap.sdz.tmp").exists());
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Outside a decompiled map's `maps/` folder the compile folder is the root
    /// and holds loose sources among its files, so only the engine's map folders
    /// and `mapoptions.lua` are added to what `mapinfo.lua` names.
    #[test]
    fn a_compile_folder_that_is_not_a_maps_folder_packs_no_extra_folders() {
        std::fs::create_dir_all(std::env::temp_dir()).unwrap();
        let dir = compiled_dir("noextras");
        std::fs::create_dir_all(dir.join("LuaGaia")).unwrap();
        std::fs::write(dir.join("LuaGaia/main.lua"), "return {}").unwrap();
        std::fs::write(dir.join("mapoptions.lua"), "return {}").unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "maps/sky.dds",
                "LuaGaia/main.lua",
                "mapoptions.lua"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The map template most maps use includes its `mapconfig/mapinfo/*.lua` with
    /// `VFS.DirList`, so no string literal names those files. They are packed all
    /// the same. `mapconfig/` is packed whole from a compile folder, so a file the
    /// pattern does not match goes in too.
    #[test]
    fn a_dir_list_in_mapinfo_packs_the_files_it_matches() {
        let dir = compiled_dir("dirlist");
        std::fs::create_dir_all(dir.join("mapconfig/mapinfo")).unwrap();
        std::fs::write(dir.join("mapconfig/mapinfo/0_apply.lua"), "return {}").unwrap();
        std::fs::write(dir.join("mapconfig/mapinfo/1_more.lua"), "return {}").unwrap();
        std::fs::write(dir.join("mapconfig/mapinfo/notes.txt"), "not matched").unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\" }\n-- local f = VFS.DirList(\"mapconfig/nope/\", \"*.lua\")\nlocal files = VFS.DirList('mapconfig/mapinfo/', \"*.lua\")",
        )
        .unwrap();

        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "mapconfig/mapinfo/0_apply.lua",
                "mapconfig/mapinfo/1_more.lua",
                "mapconfig/mapinfo/notes.txt"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A recompiled map's `maps/` folder can hold a folder of its own called
    /// `maps`. The file a reference names directly in the compile folder wins
    /// over one inside that folder.
    #[test]
    fn a_recompiled_map_reads_a_reference_from_its_maps_folder_first() {
        let root = std::env::temp_dir().join(format!("mapconv_pack_{}_shadow", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let maps = root.join("maps");
        std::fs::create_dir_all(maps.join("maps")).unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();
        std::fs::write(maps.join("sky.dds"), b"the sky").unwrap();
        std::fs::write(maps.join("maps/sky.dds"), b"not the sky").unwrap();
        std::fs::write(
            maps.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\", atmosphere = { skyBox = \"sky.dds\" } }",
        )
        .unwrap();
        let packed = pack_map(&maps, "MyMap", Format::Sdz).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&packed.path).unwrap()).unwrap();
        let mut sky = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("maps/sky.dds").unwrap(), &mut sky).unwrap();
        assert_eq!(sky, "the sky");
        let _ = std::fs::remove_dir_all(&root);
    }

    /// `VFS.DirList` takes its pattern and recursion as optional arguments: no
    /// pattern lists everything, and a fourth argument of `true` lists the
    /// folders below as well.
    #[test]
    fn a_dir_list_without_a_pattern_or_with_recursion_packs_what_the_engine_lists() {
        let dir = compiled_dir("dirlist-args");
        std::fs::create_dir_all(dir.join("cfg/deep")).unwrap();
        std::fs::create_dir_all(dir.join("flat")).unwrap();
        std::fs::create_dir_all(dir.join("tree/deep")).unwrap();
        std::fs::write(dir.join("cfg/a.lua"), "return {}").unwrap();
        std::fs::write(dir.join("cfg/b.txt"), "b").unwrap();
        std::fs::write(dir.join("cfg/deep/c.lua"), "return {}").unwrap();
        std::fs::write(dir.join("flat/x.lua"), "return {}").unwrap();
        std::fs::write(dir.join("tree/t.lua"), "return {}").unwrap();
        std::fs::write(dir.join("tree/deep/u.lua"), "return {}").unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "local a = VFS.DirList(\"cfg\")\nlocal b = VFS.DirList(\"flat/\", \"*.lua\", nil, false)\nlocal c = VFS.DirList(\"tree\", \"*.lua\", VFS.MAP, true)\nreturn { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "cfg/a.lua",
                "cfg/b.txt",
                "flat/x.lua",
                "tree/deep/u.lua",
                "tree/t.lua"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A recursive `DirList` does not follow a folder that is a link, so a link
    /// back up the tree cannot repeat files or loop, and a link out of the map
    /// does not pull in files from outside it.
    #[cfg(unix)]
    #[test]
    fn a_recursive_dir_list_does_not_follow_a_linked_folder() {
        let dir = compiled_dir("dirlist-link");
        let outside =
            std::env::temp_dir().join(format!("mapconv_pack_{}_outside", std::process::id()));
        let _ = std::fs::remove_dir_all(&outside);
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.lua"), "return {}").unwrap();
        std::fs::create_dir_all(dir.join("tree/deep")).unwrap();
        std::fs::write(dir.join("tree/t.lua"), "return {}").unwrap();
        std::fs::write(dir.join("tree/deep/u.lua"), "return {}").unwrap();
        std::os::unix::fs::symlink(&dir, dir.join("tree/up")).unwrap();
        std::os::unix::fs::symlink(&outside, dir.join("tree/out")).unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "local c = VFS.DirList(\"tree\", \"*.lua\", nil, true)\nreturn { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "tree/deep/u.lua",
                "tree/t.lua"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&outside);
    }

    /// A pattern with many `*` and a name that nearly matches must not take
    /// exponential time.
    #[test]
    fn a_pattern_with_many_wildcards_matches_in_linear_steps() {
        let name = format!("{}.lua", "a".repeat(60));
        assert!(!glob_matches(b"*a*a*a*a*a*a*a*a*a*a*a*b", name.as_bytes()));
        assert!(glob_matches(b"*a*a*a*.LUA", name.as_bytes()));
        assert!(glob_matches(b"a?a*", name.as_bytes()));
    }

    /// A Lua file a `mapinfo.lua` includes that cannot be read fails the package,
    /// and the message names that file and says the problem is in what it holds.
    #[test]
    fn an_included_lua_file_that_cannot_be_scanned_is_named_in_the_error() {
        let dir = compiled_dir("badinclude");
        std::fs::create_dir_all(dir.join("mapconfig")).unwrap();
        std::fs::write(dir.join("mapconfig/bad.lua"), "return \"unterminated").unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\", x = VFS.Include(\"mapconfig/bad.lua\") }",
        )
        .unwrap();
        let err = pack_map(&dir, "MyMap", Format::Sdz).unwrap_err();
        assert!(err.contains("bad.lua"), "{err}");
        assert!(err.contains("could not scan"), "{err}");
        assert!(err.contains("unterminated string"), "{err}");
        assert!(!err.contains("in mapinfo.lua"), "{err}");
        assert!(!dir.join("MyMap.sdz").exists());
        assert!(!dir.join("MyMap.sdz.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A reference is found however it is written: a name with `--` in it, a long
    /// bracket string, and not one that only a comment mentions.
    #[test]
    fn finds_references_written_with_dashes_or_long_brackets() {
        let dir = compiled_dir("refs");
        std::fs::write(dir.join("maps/my--sky.dds"), b"a").unwrap();
        std::fs::write(dir.join("maps/long.dds"), b"b").unwrap();
        std::fs::write(dir.join("maps/commented.dds"), b"c").unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return {\n  mapfile = \"MyMap.smf\", a = \"maps/my--sky.dds\", b = [[maps/long.dds]],\n  -- c = \"maps/commented.dds\"\n}\n",
        )
        .unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert_eq!(
            packed.files,
            [
                "mapinfo.lua",
                "maps/MyMap.smf",
                "maps/MyMap.smt",
                "maps/my--sky.dds",
                "maps/long.dds"
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_long_bracket_reference_on_its_own_line_may_end_in_crlf() {
        let dir = compiled_dir("crlf");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return {\r\n  mapfile = \"MyMap.smf\",\r\n  a = [[\r\nmaps/sky.dds]],\r\n}\r\n",
        )
        .unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert!(packed.files.contains(&"maps/sky.dds".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packing_without_a_mapinfo_names_what_to_do() {
        let dir = compiled_dir("nomi");
        std::fs::remove_file(dir.join("mapinfo.lua")).unwrap();
        let err = pack_map(&dir, "MyMap", Format::Sdz).unwrap_err();
        assert!(err.contains("Write mapinfo.lua first"), "{err}");
        assert!(!dir.join("MyMap.sdz").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packing_before_a_compile_or_with_a_path_for_a_name_is_refused() {
        let dir = compiled_dir("nocompile");
        std::fs::remove_file(dir.join("MyMap.smt")).unwrap();
        assert!(pack_map(&dir, "MyMap", Format::Sdz)
            .unwrap_err()
            .contains("Compile"));
        assert!(pack_map(&dir, "../MyMap", Format::Sdz).is_err());
        assert!(pack_map(&dir, " ", Format::Sdz).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_sd7_with_a_colon_in_a_name_is_not_extracted() {
        let base = std::env::temp_dir().join(format!("mapconv_colon_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        let sd7 = base.join("map.sd7");
        let mut writer = sevenz_rust2::ArchiveWriter::create(&sd7).unwrap();
        for name in ["maps/MyMap.smf", "maps/D:/x.lua"] {
            let entry = sevenz_rust2::ArchiveEntry::new_file(name);
            writer.push_archive_entry(entry, Some(&b"x"[..])).unwrap();
        }
        writer.finish().unwrap();

        let dest = base.join("out");
        let refused = extract_archive(&sd7, &dest, &Cancel::default()).unwrap_err();
        assert!(refused.contains("maps/D:/x.lua"), "{refused}");
        assert!(!dest.exists(), "no folder is left behind");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// Round-trip a real .sd7 (7-zip): compress a maps/ tree, extract it, and
    /// confirm find_smf locates the entry — exercising the sevenz-rust2 path.
    #[test]
    fn extracts_sd7_and_finds_smf() {
        let base = std::env::temp_dir().join("mapconv_sd7_test");
        let _ = std::fs::remove_dir_all(&base);
        let maps = base.join("src/maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::write(maps.join("MyMap.smf"), b"spring map file\0dummy").unwrap();
        std::fs::write(maps.join("MyMap.smt"), b"spring tilefile\0").unwrap();

        let sd7 = base.join("MyMap.sd7");
        sevenz_rust2::compress_to_path(base.join("src"), &sd7).unwrap();

        let dest = base.join("out");
        extract_archive(&sd7, &dest, &Cancel::default()).unwrap();
        let smf = find_smf(&dest).expect("should find the extracted .smf");
        assert!(
            smf.to_string_lossy()
                .to_lowercase()
                .ends_with("maps/mymap.smf"),
            "found {smf:?}"
        );
    }

    /// [`pack_map`] writes no dates, and 7-Zip reads a date that is not there
    /// as 1601.
    #[test]
    fn a_file_without_a_date_is_dated_when_it_is_unpacked() {
        let base = crate::test_dir::temp_dir("sd7-undated");
        let sd7 = base.join("undated.sd7");
        let mut writer = sevenz_rust2::ArchiveWriter::create(&sd7).unwrap();
        let entry = sevenz_rust2::ArchiveEntry::new_file("maps/a.smf");
        writer.push_archive_entry(entry, Some(&b"x"[..])).unwrap();
        writer.finish().unwrap();

        let started = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        let dest = base.join("out");
        extract_archive(&sd7, &dest, &Cancel::default()).unwrap();
        let smf = std::fs::metadata(dest.join("maps/a.smf")).unwrap();
        assert!(smf.modified().unwrap() > started, "{:?}", smf.modified());
    }

    #[test]
    fn an_sd7_holds_what_the_sdz_holds_and_is_not_solid() {
        let dir = compiled_dir("sd7");
        std::fs::create_dir_all(dir.join("features")).unwrap();
        std::fs::write(dir.join("features/empty.lua"), b"").unwrap();
        std::fs::write(dir.join("features/rock.lua"), "return {}").unwrap();

        let sdz = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        let sd7 = pack_map(&dir, "MyMap", Format::Sd7).unwrap();
        assert_eq!(sd7.path, dir.join("MyMap.sd7"));
        assert!(!dir.join("MyMap.sd7.tmp").exists());
        assert_eq!(sd7.files, sdz.files);

        let archive = sevenz_rust2::Archive::open(&sd7.path).unwrap();
        assert!(!archive.is_solid);
        let names: Vec<&str> = archive.files.iter().map(|f| f.name()).collect();
        assert_eq!(names, sd7.files);

        let (from_sdz, from_sd7) = (dir.join("from-sdz"), dir.join("from-sd7"));
        extract_archive(&sdz.path, &from_sdz, &Cancel::default()).unwrap();
        extract_archive(&sd7.path, &from_sd7, &Cancel::default()).unwrap();
        for file in &sd7.files {
            assert_eq!(
                std::fs::read(from_sd7.join(file)).unwrap(),
                std::fs::read(from_sdz.join(file)).unwrap(),
                "{file}"
            );
        }
        let info = std::fs::read_to_string(from_sd7.join("mapinfo.lua")).unwrap();
        assert!(info.contains("mapfile = \"maps/MyMap.smf\""), "{info}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_of_several_parts_is_whole_in_an_sd7() {
        let dir = compiled_dir("sd7-parts");
        // Each stretch has its own number, so that one out of place is seen.
        let tiles: Vec<u8> = (0..PART / 65536 + 2)
            .flat_map(|n| n.to_le_bytes().repeat(8192))
            .collect();
        std::fs::write(dir.join("MyMap.smt"), &tiles).unwrap();
        let sd7 = pack_map(&dir, "MyMap", Format::Sd7).unwrap();
        assert!(!sevenz_rust2::Archive::open(&sd7.path).unwrap().is_solid);
        let out = dir.join("out");
        extract_archive(&sd7.path, &out, &Cancel::default()).unwrap();
        assert!(std::fs::read(out.join("maps/MyMap.smt")).unwrap() == tiles);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_package_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = compiled_dir("links");
        let outside = Outside::new();
        for (format, name) in [(Format::Sdz, "MyMap.sdz"), (Format::Sd7, "MyMap.sd7")] {
            outside.link(&dir, &[name, &format!("{name}.tmp")]);
            pack_map(&dir, "MyMap", format).unwrap();
            outside.is_replaced(&dir, &[name]);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A project from someone else must not put the author's files in the package.
    #[cfg(unix)]
    #[test]
    fn a_named_file_that_a_link_takes_out_of_the_map_is_refused() {
        use crate::project_files::links::Outside;
        let outside = Outside::holding("return {}");
        for (name, info) in [
            ("maps/sky.dds", LOOSE_INFO),
            ("MyMap.smt", LOOSE_INFO),
            ("mapinfo.lua", LOOSE_INFO),
            (
                "cfg/a.lua",
                "local a = VFS.Include(\"cfg/a.lua\")\nreturn { mapfile = \"MyMap.smf\" }",
            ),
            (
                "cfg/a.lua",
                "local a = VFS.DirList(\"cfg\", \"*.lua\")\nreturn { mapfile = \"MyMap.smf\" }",
            ),
        ] {
            let dir = compiled_dir("named-link");
            std::fs::write(dir.join("mapinfo.lua"), info).unwrap();
            outside.link(&dir, &[name]);
            let e = pack_map(&dir, "MyMap", Format::Sdz).unwrap_err();
            assert!(e.contains(&format!("{name} is a link")), "{e}");
            assert!(!dir.join("MyMap.sdz").exists());
            let _ = std::fs::remove_dir_all(&dir);
        }
        let dir = compiled_dir("named-link");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "local a = VFS.Include(\"cfg/theirs\")\nreturn { mapfile = \"MyMap.smf\" }",
        )
        .unwrap();
        outside.link_folder(&dir, "cfg");
        let e = pack_map(&dir, "MyMap", Format::Sdz).unwrap_err();
        assert!(e.contains("cfg is a link"), "{e}");
        // One that stays in the map is packed.
        std::fs::remove_file(dir.join("cfg")).unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { mapfile = \"MyMap.smf\", a = \"other.dds\" }",
        )
        .unwrap();
        std::os::unix::fs::symlink("maps/sky.dds", dir.join("other.dds")).unwrap();
        let packed = pack_map(&dir, "MyMap", Format::Sdz).unwrap();
        assert!(packed.files.contains(&"other.dds".to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn an_archive_is_not_extracted_through_a_link() {
        use crate::project_files::links::Outside;
        let dir = compiled_dir("extract-links");
        let outside = Outside::new();
        for format in [Format::Sdz, Format::Sd7] {
            let packed = pack_map(&dir, "MyMap", format).unwrap().path;
            let into = dir.join(format!("file-{}", format.extension()));
            outside.link(&into, &["maps/MyMap.smt"]);
            // A zip is refused, and for a 7z the link is replaced.
            let done = extract_archive(&packed, &into, &Cancel::default());
            assert_eq!(done.is_ok(), format == Format::Sd7, "{done:?}");
            outside.is_untouched();

            let into = dir.join(format!("folder-{}", format.extension()));
            std::fs::create_dir(&into).unwrap();
            outside.link_folder(&into, "maps");
            assert!(extract_archive(&packed, &into, &Cancel::default()).is_err());
            outside.is_untouched();

            let name = format!("itself-{}", format.extension());
            outside.link_folder(&dir, &name);
            let e = extract_archive(&packed, &dir.join(name), &Cancel::default()).unwrap_err();
            assert!(e.contains("is a link"), "{e}");
            outside.is_untouched();
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
