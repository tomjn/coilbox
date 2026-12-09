//! The skins folder: staging a zip, installing it and removing it. Also the
//! skins a distribution bundles, as `<bundled>/<id>/skin.json` under its
//! `.coilbox/skins/`. Those are read in place and nothing writes to them.
//!
//! ```text
//! <data_dir>/skins/
//!   index.json          what is installed
//!   <id>/               one installed skin, `skin.json` at its top
//!   staging/<token>/    a zip being installed, until the player agrees
//!   staging/<token>.sha256
//! ```
//!
//! `index.json`:
//!
//! ```json
//! {
//!   "version": 1,
//!   "skins": [
//!     {
//!       "id": "0b9c2f0e-6c1d-4a53-9a2b-2f6f4f3c9d10",
//!       "name": "Core Prime",
//!       "source": { "type": "file" },
//!       "sha256": "<the zip's sha256, in hex>",
//!       "agreed": { "css": true, "panel": false, "sound": true, "atMs": 1796742000000 },
//!       "autoUpdate": false
//!     }
//!   ]
//! }
//! ```
//!
//! A skin from GitHub has `"source": { "type": "github", "repo":
//! "owner/name", "tag": "v1" }`.
//!
//! An update of the kept skin goes on trial. Its new version is installed as a
//! second entry under its own UUID, with `"replaces": "<the old id>"`, and the
//! skins list leaves it out. [`settle`] later deletes whichever version was not
//! kept. A tag whose trial ended without Keep is added to the old entry's
//! `"declined"`, so auto-update does not take it again.
//!
//! A skin read from a folder, for people writing one, has `"source": { "type":
//! "folder", "path": "/abs/path" }` and an empty `sha256`. Its files stay in
//! that folder: nothing is copied, and nothing writes to it. Staging one writes
//! only `staging/<token>.folder`, holding the path.
//!
//! A zip comes from a stranger. It is unpacked into staging and only renamed
//! into place once the frontend has read it, so a refused skin leaves nothing
//! installed.

use coilbox_portable::valid_id;
use coilbox_unzip::{unpack, Limits, Package};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

const MANIFEST_FILE: &str = "skin.json";
const INDEX_FILE: &str = "index.json";
const STAGING_DIR: &str = "staging";
/// Under the cache folder.
const DOWNLOAD_DIR: &str = "skin-download";
const INDEX_VERSION: u32 = 1;

/// File types a skin can use. Anything else in a zip is skipped. The media types
/// are the ones `coilbox_portable::mime_for` knows.
const ALLOWED_EXTENSIONS: &[&str] = &[
    "json", "css", "html", "js", "mjs", "md", // Images
    "webp", "png", "jpg", "jpeg", "gif", "bmp", "svg", "avif", // Audio
    "ogg", "oga", "mp3", "wav", "flac", "opus", "m4a", // Video
    "mp4", "webm", "mov", "ogv", // Fonts
    "woff2", "woff", "ttf", "otf",
];

const PACKAGE: Package = Package {
    noun: "skin",
    manifest: MANIFEST_FILE,
    extensions: ALLOWED_EXTENSIONS,
};

/// What the frontend's `readSkin` takes from a skin's folder.
#[derive(Serialize, Debug)]
pub struct SkinFiles {
    /// The text of `skin.json`.
    pub json: String,
    /// Paths relative to the folder holding `skin.json`, with `/` separators.
    pub files: Vec<String>,
    /// The text of each `.css` and `.md` file, keyed by its path in `files`.
    pub texts: BTreeMap<String, String>,
}

/// A zip unpacked into staging, waiting for the frontend to read it.
#[derive(Serialize, Debug)]
pub struct Staged {
    pub token: String,
    #[serde(flatten)]
    pub skin: SkinFiles,
    /// How many entries were left out: hidden files and unknown file types.
    pub skipped: usize,
}

/// What a skin contains, as the install prompt told the player. Mirrors
/// `SkinContents` in `src/skins/readSkin.ts`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Contents {
    pub css: bool,
    pub panel: bool,
    pub sound: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Agreement {
    #[serde(flatten)]
    pub contents: Contents,
    /// When the player agreed, in milliseconds since the Unix epoch.
    #[serde(rename = "atMs")]
    pub at_ms: u64,
}

/// Where an installed skin came from.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Source {
    #[default]
    File,
    /// The `skin.zip` of the release `tag` of the repo `owner/name`.
    Github { repo: String, tag: String },
    /// A folder on the player's disk, read in place.
    Folder { path: String },
}

/// One installed skin.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// A UUID, and the name of the skin's folder.
    pub id: String,
    pub name: String,
    pub source: Source,
    pub sha256: String,
    pub agreed: Agreement,
    pub auto_update: bool,
    /// The skin this version is an update of, while that update is on trial.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces: Option<String>,
    /// Tags whose trial ended without Keep, which auto-update leaves alone.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub declined: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct Index {
    version: u32,
    skins: Vec<Entry>,
}

/// The index, or an empty one when none has been written. An index that cannot
/// be read is an error, so that nothing writes over it.
fn read_index(root: &Path) -> Result<Index, String> {
    let unreadable = |e: &dyn std::fmt::Display| format!("Could not read the list of skins: {e}");
    let text = match std::fs::read_to_string(root.join(INDEX_FILE)) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            return Ok(Index {
                version: INDEX_VERSION,
                skins: Vec::new(),
            })
        }
        Err(e) => return Err(unreadable(&e)),
    };
    let index: Index = serde_json::from_str(&text).map_err(|e| unreadable(&e))?;
    if index.version != INDEX_VERSION {
        return Err(unreadable(&format!("it has version {}", index.version)));
    }
    Ok(index)
}

fn write_index(root: &Path, index: &Index) -> Result<(), String> {
    let unwritable = |e: &dyn std::fmt::Display| format!("Could not save the list of skins: {e}");
    let text = serde_json::to_vec_pretty(index).map_err(|e| unwritable(&e))?;
    coilbox_gamebackup::write_atomic(&root.join(INDEX_FILE), &text).map_err(|e| unwritable(&e))
}

/// A UTF-8 text file without its byte order mark, which `JSON.parse` refuses.
fn read_text(path: &Path) -> std::io::Result<String> {
    let text = std::fs::read_to_string(path)?;
    Ok(match text.strip_prefix('\u{feff}') {
        Some(rest) => rest.to_string(),
        None => text,
    })
}

/// Every file under `dir` as a `/` separated relative path.
fn list_files(dir: &Path, prefix: &str, out: &mut Vec<String>) -> std::io::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type()?.is_dir() {
            list_files(&entry.path(), &format!("{prefix}{name}/"), out)?;
        } else {
            out.push(format!("{prefix}{name}"));
        }
    }
    Ok(())
}

fn sha256_of(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

/// Whether a skin can use a file of this name: not hidden, and of a type on the
/// list the unpacker keeps.
fn usable_name(name: &str) -> bool {
    !name.starts_with('.')
        && Path::new(name)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| {
                ALLOWED_EXTENSIONS
                    .iter()
                    .any(|allowed| e.eq_ignore_ascii_case(allowed))
            })
}

/// The files of a skin folder the player picked, as [`list_files`] gives them,
/// leaving out what an unpacked zip would not hold: hidden files and folders,
/// file types a skin cannot use, and links, which could point anywhere. Returns
/// how many were left out.
fn list_usable_files(dir: &Path, prefix: &str, out: &mut Vec<String>) -> std::io::Result<usize> {
    let mut skipped = 0;
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        // `file_type` does not follow a link.
        let kind = entry.file_type()?;
        if kind.is_dir() && !name.starts_with('.') {
            skipped += list_usable_files(&entry.path(), &format!("{prefix}{name}/"), out)?;
        } else if kind.is_file() && usable_name(&name) {
            out.push(format!("{prefix}{name}"));
        } else {
            skipped += 1;
        }
    }
    Ok(skipped)
}

/// What the frontend needs from a skin's folder.
fn read_files(dir: &Path) -> Result<SkinFiles, String> {
    let unreadable = |file: &str, e: std::io::Error| format!("Could not read {file}: {e}");
    let mut files = Vec::new();
    list_files(dir, "", &mut files).map_err(|e| unreadable("the skin's folder", e))?;
    files.sort();
    read_listed(dir, files)
}

/// [`read_files`] for a folder the player picked, and how many files it left
/// out.
fn read_folder(dir: &Path) -> Result<(SkinFiles, usize), String> {
    let mut files = Vec::new();
    let skipped = list_usable_files(dir, "", &mut files)
        .map_err(|e| format!("Could not read the folder {}: {e}", dir.display()))?;
    files.sort();
    if !files.iter().any(|f| f == MANIFEST_FILE) {
        return Err(format!(
            "The folder {} has no {MANIFEST_FILE}.",
            dir.display()
        ));
    }
    Ok((read_listed(dir, files)?, skipped))
}

fn read_listed(dir: &Path, files: Vec<String>) -> Result<SkinFiles, String> {
    let unreadable = |file: &str, e: std::io::Error| format!("Could not read {file}: {e}");

    let json = read_text(&dir.join(MANIFEST_FILE)).map_err(|e| unreadable(MANIFEST_FILE, e))?;
    let mut texts = BTreeMap::new();
    for file in &files {
        let wanted = Path::new(file)
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("css") || e.eq_ignore_ascii_case("md"));
        if wanted {
            let text = read_text(&dir.join(file)).map_err(|e| unreadable(file, e))?;
            texts.insert(file.clone(), text);
        }
    }
    Ok(SkinFiles { json, files, texts })
}

/// Unpack a zip into a fresh folder under `root/staging`. Anything an earlier
/// install left there is cleared first, so one skin waits at a time. On an error
/// nothing is left behind.
pub fn stage(zip_path: &Path, root: &Path, limits: Limits) -> Result<Staged, String> {
    let staging = root.join(STAGING_DIR);
    if staging.exists() {
        std::fs::remove_dir_all(&staging)
            .map_err(|e| format!("Could not clear the install folder: {e}"))?;
    }
    let token = uuid::Uuid::new_v4().to_string();
    let dest = staging.join(&token);
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("Could not create the install folder: {e}"))?;

    let staged = unpack(zip_path, &dest, &PACKAGE, limits).and_then(|skipped| {
        let sha256 =
            sha256_of(zip_path).map_err(|e| format!("Could not read the zip file: {e}"))?;
        std::fs::write(staging.join(format!("{token}.sha256")), sha256)
            .map_err(|e| format!("Could not write to the install folder: {e}"))?;
        Ok(Staged {
            token: token.clone(),
            skin: read_files(&dest)?,
            skipped,
        })
    });
    if staged.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    staged
}

/// Read a skin folder in place for the install drawer. Like [`stage`], anything
/// waiting in staging is cleared, but the only thing written is
/// `staging/<token>.folder`, holding the folder's path for [`commit`].
pub fn stage_folder(folder: &Path, root: &Path) -> Result<Staged, String> {
    if !folder.is_absolute() || !folder.is_dir() {
        return Err(format!("{} is not a folder.", folder.display()));
    }
    let (skin, skipped) = read_folder(folder)?;
    let staging = root.join(STAGING_DIR);
    if staging.exists() {
        std::fs::remove_dir_all(&staging)
            .map_err(|e| format!("Could not clear the install folder: {e}"))?;
    }
    let token = uuid::Uuid::new_v4().to_string();
    let written = std::fs::create_dir_all(&staging).and_then(|()| {
        std::fs::write(
            staging.join(format!("{token}.folder")),
            folder.to_string_lossy().as_bytes(),
        )
    });
    if let Err(e) = written {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("Could not write to the install folder: {e}"));
    }
    Ok(Staged {
        token,
        skin,
        skipped,
    })
}

/// The folder of the skin `entry`: its own under `root`, or the one the player
/// picked.
fn folder_of(root: &Path, entry: &Entry) -> PathBuf {
    match &entry.source {
        Source::Folder { path } => PathBuf::from(path),
        _ => root.join(&entry.id),
    }
}

/// The index entry for `id`, when `id` names an installed skin.
fn entry_for(root: &Path, id: &str) -> Result<Entry, String> {
    let missing = || format!("no installed skin has the id {id}");
    if !valid_id(id) {
        return Err(missing());
    }
    read_index(root)?
        .skins
        .into_iter()
        .find(|s| s.id == id)
        .ok_or_else(missing)
}

/// The folder of the installed skin `id`, or an error saying why it cannot be
/// read. A folder skin whose folder has gone says so.
fn readable_folder(root: &Path, id: &str) -> Result<(Entry, PathBuf), String> {
    let entry = entry_for(root, id)?;
    let folder = folder_of(root, &entry);
    if matches!(entry.source, Source::Folder { .. }) && !folder.is_dir() {
        return Err(format!("The folder {} is gone.", folder.display()));
    }
    Ok((entry, folder))
}

/// A folder a distribution put under `.coilbox/skins/`.
#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Bundled {
    /// The folder's name, which is the skin's id.
    pub id: String,
    /// Why the folder cannot be a skin, when its name rules it out.
    pub problem: Option<String>,
}

/// Why a bundled folder cannot be named `id`. Bundled and installed ids share
/// one space, so a bundled one can be neither a UUID, which is what an installed
/// skin gets, nor a word Coilbox uses for something else.
fn name_problem(id: &str) -> Option<String> {
    if !valid_id(id) {
        return Some("The folder name may only hold letters, numbers and hyphens.".into());
    }
    if ["standard", "distribution", STAGING_DIR]
        .iter()
        .any(|taken| id.eq_ignore_ascii_case(taken))
    {
        return Some(format!(
            "Coilbox uses the name {id} itself. Rename the folder."
        ));
    }
    if uuid::Uuid::parse_str(id).is_ok() {
        return Some("The folder is named like an installed skin. Give it a name.".into());
    }
    None
}

/// The folders under `bundled`, sorted by name, leaving out hidden ones. None
/// when there is no such folder.
pub fn list_bundled(bundled: Option<&Path>) -> Vec<Bundled> {
    let Some(Ok(entries)) = bundled.map(std::fs::read_dir) else {
        return Vec::new();
    };
    let mut skins: Vec<Bundled> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .map(|id| Bundled {
            problem: name_problem(&id),
            id,
        })
        .collect();
    skins.sort_by(|a, b| a.id.cmp(&b.id));
    skins
}

/// The folder of the bundled skin `id`. The name must match as written, so a
/// distribution that works on macOS or Windows also works on Linux.
fn bundled_folder(bundled: Option<&Path>, id: &str) -> Option<PathBuf> {
    list_bundled(bundled)
        .iter()
        .any(|skin| skin.id == id && skin.problem.is_none())
        .then(|| bundled.map(|dir| dir.join(id)))
        .flatten()
}

/// Where a request for `file` in the skin `id` is served from, for the
/// `coilbox://` protocol.
#[derive(Debug, PartialEq, Eq)]
pub enum FolderFile {
    /// `id` is not a folder or bundled skin, so its file is under the skins
    /// folder.
    NotAFolderSkin,
    /// A folder skin's file that a skin cannot use, or that is not there.
    Refused,
    /// A folder skin's file, with links resolved.
    Found(PathBuf),
}

/// Find `file`, as `/` separated segments already checked by the protocol, in
/// the folder or bundled skin `id`. The same file types an unpacked zip may hold are
/// served, nothing hidden, and nothing a link inside the folder points to
/// outside it.
pub fn folder_file(root: &Path, bundled: Option<&Path>, id: &str, file: &[String]) -> FolderFile {
    let path = match bundled_folder(bundled, id) {
        Some(folder) => folder,
        None => match entry_for(root, id).map(|entry| entry.source) {
            Ok(Source::Folder { path }) => PathBuf::from(path),
            _ => return FolderFile::NotAFolderSkin,
        },
    };
    let Some(name) = file.last() else {
        return FolderFile::Refused;
    };
    if !usable_name(name) || file.iter().any(|s| s.starts_with('.')) {
        return FolderFile::Refused;
    }
    let Ok(folder) = path.canonicalize() else {
        return FolderFile::Refused;
    };
    let wanted = file.iter().fold(folder.clone(), |p, s| p.join(s));
    match wanted.canonicalize() {
        Ok(real)
            if real.starts_with(&folder)
                && real.is_file()
                && real
                    .file_name()
                    .is_some_and(|n| usable_name(&n.to_string_lossy())) =>
        {
            FolderFile::Found(real)
        }
        _ => FolderFile::Refused,
    }
}

/// An empty folder for a zip about to be downloaded, under `cache`. Anything an
/// earlier download left there is cleared.
pub fn empty_downloads(cache: &Path) -> Result<PathBuf, String> {
    let dir = cache.join(DOWNLOAD_DIR);
    let failed = |e| format!("Could not prepare the download folder: {e}");
    match std::fs::remove_dir_all(&dir) {
        Err(e) if e.kind() != ErrorKind::NotFound => return Err(failed(e)),
        _ => {}
    }
    std::fs::create_dir_all(&dir).map_err(failed)?;
    Ok(dir)
}

/// Delete `zip` if it was downloaded into the folder [`empty_downloads`] made. A
/// zip the player picked is theirs and stays.
pub fn delete_download(cache: &Path, zip: &Path) {
    if zip.parent() == Some(&cache.join(DOWNLOAD_DIR)) {
        let _ = std::fs::remove_file(zip);
    }
}

/// Remove a staged skin. A token that is not staged is fine.
pub fn discard(root: &Path, token: &str) -> Result<(), String> {
    if !valid_id(token) {
        return Err(format!("invalid install token: {token}"));
    }
    let staging = root.join(STAGING_DIR);
    let _ = std::fs::remove_file(staging.join(format!("{token}.sha256")));
    let _ = std::fs::remove_file(staging.join(format!("{token}.folder")));
    match std::fs::remove_dir_all(staging.join(token)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove the unpacked skin: {e}")),
    }
}

/// The `name` in the text of a `skin.json`.
fn name_in(json: &str) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(json)
        .ok()
        .and_then(|v| Some(v.get("name")?.as_str()?.to_string()))
        .filter(|name| !name.trim().is_empty())
        .ok_or_else(|| format!("{MANIFEST_FILE} has no name."))
}

fn new_entry(name: String, source: Source, sha256: String, agreed: Contents) -> Entry {
    let at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    Entry {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        source,
        sha256,
        agreed: Agreement {
            contents: agreed,
            at_ms,
        },
        auto_update: false,
        replaces: None,
        declined: Vec::new(),
    }
}

/// The folder of the zip staged as `token`, the zip's sha256 and the skin's
/// name.
fn staged_zip(staging: &Path, token: &str) -> Result<(PathBuf, String, String), String> {
    let staged = staging.join(token);
    let gone = |_| "This skin is no longer waiting. Add the zip again.".to_string();
    let json = read_text(&staged.join(MANIFEST_FILE)).map_err(gone)?;
    let sha256 = std::fs::read_to_string(staging.join(format!("{token}.sha256"))).map_err(gone)?;
    Ok((staged, sha256, name_in(&json)?))
}

/// Move a staged skin to `root/<uuid>` and add it to the index. On an error the
/// staged copy stays where it was, so the commit can be tried again. A folder
/// [`stage_folder`] read is recorded as a [`Source::Folder`] whatever `source`
/// says, and stays where it is.
pub fn commit(root: &Path, token: &str, agreed: Contents, source: Source) -> Result<Entry, String> {
    if !valid_id(token) {
        return Err(format!("invalid install token: {token}"));
    }
    let staging = root.join(STAGING_DIR);
    if let Ok(path) = std::fs::read_to_string(staging.join(format!("{token}.folder"))) {
        return commit_folder(root, &staging, path, agreed);
    }
    let (staged, sha256, name) = staged_zip(&staging, token)?;

    let mut index = read_index(root)?;
    let entry = new_entry(name, source, sha256, agreed);
    let target = root.join(&entry.id);
    std::fs::rename(&staged, &target).map_err(|e| format!("Could not install the skin: {e}"))?;
    index.skins.push(entry.clone());
    if let Err(e) = write_index(root, &index) {
        let _ = std::fs::rename(&target, &staged);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&staging);
    Ok(entry)
}

/// Record the folder `path` as a skin, reading its name from the folder now.
fn commit_folder(
    root: &Path,
    staging: &Path,
    path: String,
    agreed: Contents,
) -> Result<Entry, String> {
    let (skin, _) = read_folder(Path::new(&path))?;
    let name = name_in(&skin.json)?;
    let mut index = read_index(root)?;
    let entry = new_entry(name, Source::Folder { path }, String::new(), agreed);
    index.skins.push(entry.clone());
    write_index(root, &index)?;
    let _ = std::fs::remove_dir_all(staging);
    Ok(entry)
}

/// The installed skins, in the order they were installed.
pub fn list(root: &Path) -> Result<Vec<Entry>, String> {
    Ok(read_index(root)?.skins)
}

/// The files of the installed or bundled skin `id`, for `readSkin` to check
/// again at boot. A folder or bundled skin is read as it is now, so an edit
/// since it was added is checked.
pub fn read(root: &Path, bundled: Option<&Path>, id: &str) -> Result<SkinFiles, String> {
    if let Some(folder) = bundled_folder(bundled, id) {
        return Ok(read_folder(&folder)?.0);
    }
    let (entry, folder) = readable_folder(root, id)?;
    match entry.source {
        Source::Folder { .. } => Ok(read_folder(&folder)?.0),
        _ => read_files(&folder),
    }
}

/// One Markdown page of a skin.
#[derive(Debug, PartialEq, Serialize)]
pub struct Page {
    /// Relative to the skin's folder, as `pages/<name>.md`.
    pub path: String,
    pub content: String,
}

/// The Markdown files directly under the skin `id`'s `pages` folder, sorted by
/// name. A skin with no such folder has none.
pub fn pages(root: &Path, bundled: Option<&Path>, id: &str) -> Result<Vec<Page>, String> {
    let folder = match bundled_folder(bundled, id) {
        Some(folder) => folder,
        None => readable_folder(root, id)?.1,
    };
    let entries = match std::fs::read_dir(folder.join("pages")) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("Could not read the skin's pages: {e}")),
    };
    let mut pages: Vec<Page> = entries
        .filter_map(Result::ok)
        // `file_type` does not follow a link, so nothing outside is read.
        .filter(|entry| entry.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|entry| {
            let path = entry.path();
            let name = entry.file_name().into_string().ok()?;
            let markdown = path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("md"));
            let content = markdown.then(|| read_text(&path).ok()).flatten()?;
            Some(Page {
                path: format!("pages/{name}"),
                content,
            })
        })
        .collect();
    pages.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(pages)
}

/// Remove the installed skin `id`. Only a folder the index names is deleted, so
/// an id such as `staging` removes nothing. A folder skin's folder is the
/// player's own and is left alone.
pub fn remove(root: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("invalid skin id: {id}"));
    }
    let mut index = read_index(root)?;
    let Some(entry) = index.skins.iter().find(|s| s.id == id) else {
        return Ok(());
    };
    if matches!(entry.source, Source::Folder { .. }) {
        index.skins.retain(|s| s.id != id);
        return write_index(root, &index);
    }
    // An update of it waiting on a trial goes with it.
    let updates: Vec<String> = index
        .skins
        .iter()
        .filter(|s| s.replaces.as_deref() == Some(id))
        .map(|s| s.id.clone())
        .collect();
    // The folder goes first: if it cannot be deleted the skin stays listed and
    // can be removed again.
    match std::fs::remove_dir_all(root.join(id)) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Could not remove the skin: {e}")),
    }
    index
        .skins
        .retain(|s| s.id != id && !updates.contains(&s.id));
    write_index(root, &index)?;
    for update in updates {
        let _ = std::fs::remove_dir_all(root.join(update));
    }
    Ok(())
}

/// Install the zip staged as `token` as a new version of the skin `id`, under a
/// new UUID. `agreed` is what the player agreed to for it, or `None` to keep
/// the old agreement, when the new version asks for nothing more. The
/// auto-update switch and the declined tags carry over.
///
/// Without `trial` the new version takes the old one's place in the index and
/// the old folder is deleted. With it the old one stays and the new one is
/// added after it with `replaces`, for [`settle`] to finish. An earlier update
/// of `id` still waiting is dropped. The old version stays until the new one is
/// in place: on an error the index is unchanged and the staged copy is still
/// waiting.
pub fn update(
    root: &Path,
    token: &str,
    id: &str,
    agreed: Option<Contents>,
    source: Source,
    trial: bool,
) -> Result<Entry, String> {
    if !valid_id(token) {
        return Err(format!("invalid install token: {token}"));
    }
    let mut index = read_index(root)?;
    let old = index
        .skins
        .iter()
        .find(|s| s.id == id && s.replaces.is_none())
        .cloned()
        .ok_or_else(|| format!("no installed skin has the id {id}"))?;
    if matches!(old.source, Source::Folder { .. }) {
        return Err("A skin read from a folder has no updates. Reload it instead.".into());
    }
    let staging = root.join(STAGING_DIR);
    let (staged, sha256, name) = staged_zip(&staging, token)?;

    let mut entry = new_entry(name, source, sha256, agreed.unwrap_or(old.agreed.contents));
    if agreed.is_none() {
        entry.agreed = old.agreed;
    }
    entry.auto_update = old.auto_update;
    entry.declined = old.declined.clone();

    let earlier: Vec<String> = index
        .skins
        .iter()
        .filter(|s| s.replaces.as_deref() == Some(id))
        .map(|s| s.id.clone())
        .collect();
    index.skins.retain(|s| !earlier.contains(&s.id));
    let at = index
        .skins
        .iter()
        .position(|s| s.id == id)
        .expect("the old entry is still listed");
    if trial {
        entry.replaces = Some(id.to_string());
        index.skins.insert(at + 1, entry.clone());
    } else {
        index.skins[at] = entry.clone();
    }

    let target = root.join(&entry.id);
    std::fs::rename(&staged, &target).map_err(|e| format!("Could not install the update: {e}"))?;
    if let Err(e) = write_index(root, &index) {
        let _ = std::fs::rename(&target, &staged);
        return Err(e);
    }
    let _ = std::fs::remove_dir_all(&staging);
    for gone in earlier {
        let _ = std::fs::remove_dir_all(root.join(gone));
    }
    if !trial {
        let _ = std::fs::remove_dir_all(root.join(id));
    }
    Ok(entry)
}

/// Finish each update that went on trial and is no longer on trial. One that is
/// `kept` takes the old version's place, and the old one is deleted. Any other
/// is deleted, and its tag is added to the old entry's `declined`. `trial` is
/// the id on trial now, whose update is left waiting.
pub fn settle(root: &Path, kept: Option<&str>, trial: Option<&str>) -> Result<(), String> {
    let mut index = read_index(root)?;
    let waiting: Vec<Entry> = index
        .skins
        .iter()
        .filter(|s| s.replaces.is_some() && Some(s.id.as_str()) != trial)
        .cloned()
        .collect();
    if waiting.is_empty() {
        return Ok(());
    }
    let mut deleted = Vec::new();
    for new in waiting {
        let old_id = new.replaces.clone().unwrap_or_default();
        index.skins.retain(|s| s.id != new.id);
        if kept == Some(new.id.as_str()) {
            let settled = Entry {
                replaces: None,
                ..new
            };
            match index.skins.iter().position(|s| s.id == old_id) {
                Some(at) => index.skins[at] = settled,
                None => index.skins.push(settled),
            }
            deleted.push(old_id);
        } else {
            if let (Source::Github { tag, .. }, Some(old)) =
                (&new.source, index.skins.iter_mut().find(|s| s.id == old_id))
            {
                if !old.declined.contains(tag) {
                    old.declined.push(tag.clone());
                }
            }
            deleted.push(new.id);
        }
    }
    write_index(root, &index)?;
    for id in deleted {
        let _ = std::fs::remove_dir_all(root.join(id));
    }
    Ok(())
}

/// Turn the auto-update switch of the installed skin `id` on or off.
pub fn set_auto_update(root: &Path, id: &str, on: bool) -> Result<Entry, String> {
    let mut index = read_index(root)?;
    let entry = index
        .skins
        .iter_mut()
        .find(|s| s.id == id)
        .ok_or_else(|| format!("no installed skin has the id {id}"))?;
    entry.auto_update = on;
    let entry = entry.clone();
    write_index(root, &index)?;
    Ok(entry)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use zip::write::SimpleFileOptions;

    const MANIFEST: &str = r#"{"version":1,"name":"Core Prime: red / black","css":"skin.css"}"#;

    const SMALL: Limits = Limits {
        max_bytes: 64 * 1024,
        max_entries: 16,
    };

    const AGREED: Contents = Contents {
        css: true,
        panel: false,
        sound: true,
    };

    /// The folder a test writes its zip to, and the skins folder.
    struct Dirs {
        _tmp: tempfile::TempDir,
        zips: PathBuf,
        root: PathBuf,
    }

    fn dirs() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        let zips = tmp.path().join("zips");
        std::fs::create_dir_all(&zips).unwrap();
        Dirs {
            zips,
            root: tmp.path().join("data/skins"),
            _tmp: tmp,
        }
    }

    /// A zip of `(name, bytes)` entries written to `dir/skin.zip`.
    fn zip_of(dir: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        let path = dir.join("skin.zip");
        std::fs::write(&path, writer.finish().unwrap().into_inner()).unwrap();
        path
    }

    fn good_zip(d: &Dirs) -> PathBuf {
        zip_of(
            &d.zips,
            &[
                ("skin.json", MANIFEST.as_bytes()),
                ("skin.css", b"body{}"),
                ("pages/about.md", b"# About"),
                ("panels/title/index.html", b"<p>"),
                ("art/logo.png", b"png"),
            ],
        )
    }

    /// Every file in the skins folder, so a test can show what was left.
    fn files_under(dir: &Path) -> Vec<String> {
        let mut files = Vec::new();
        if dir.exists() {
            list_files(dir, "", &mut files).unwrap();
        }
        files.sort();
        files
    }

    fn install(d: &Dirs) -> Entry {
        let staged = stage(&good_zip(d), &d.root, SMALL).unwrap();
        commit(&d.root, &staged.token, AGREED, Source::File).unwrap()
    }

    #[test]
    fn stages_a_good_zip() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        assert_eq!(staged.skin.json, MANIFEST);
        assert_eq!(
            staged.skin.files,
            [
                "art/logo.png",
                "pages/about.md",
                "panels/title/index.html",
                "skin.css",
                "skin.json"
            ]
        );
        assert_eq!(
            staged.skin.texts,
            BTreeMap::from([
                ("pages/about.md".to_string(), "# About".to_string()),
                ("skin.css".to_string(), "body{}".to_string()),
            ])
        );
        assert_eq!(staged.skipped, 0);
        assert!(valid_id(&staged.token));
        assert!(d
            .root
            .join("staging")
            .join(&staged.token)
            .join("art/logo.png")
            .is_file());
        // Staging installs nothing.
        assert!(list(&d.root).unwrap().is_empty());
    }

    #[test]
    fn stages_a_zip_with_its_files_inside_one_folder() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("Core Prime/skin.json", MANIFEST.as_bytes()),
                ("Core Prime/skin.css", b"body{}"),
            ],
        );
        let staged = stage(&zip, &d.root, SMALL).unwrap();
        assert_eq!(staged.skin.files, ["skin.css", "skin.json"]);
        assert!(staged.skin.texts.contains_key("skin.css"));
    }

    #[test]
    fn skips_a_file_type_a_skin_cannot_use() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("skin.json", MANIFEST.as_bytes()),
                ("run.sh", b"x"),
                ("tool.exe", b"x"),
                (".DS_Store", b"x"),
            ],
        );
        let staged = stage(&zip, &d.root, SMALL).unwrap();
        assert_eq!(staged.skin.files, ["skin.json"]);
        assert_eq!(staged.skipped, 3);
    }

    #[test]
    fn strips_a_byte_order_mark_from_the_texts() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("skin.json", "\u{feff}{}".as_bytes())]);
        assert_eq!(stage(&zip, &d.root, SMALL).unwrap().skin.json, "{}");
    }

    /// A refused zip leaves nothing behind.
    fn refusal(d: &Dirs, zip: &Path) -> String {
        let err = stage(zip, &d.root, SMALL).unwrap_err();
        assert!(!d.root.join("staging").exists(), "{err}");
        assert!(files_under(&d.root).is_empty(), "{err}");
        err
    }

    #[test]
    fn refuses_a_zip_with_no_skin_json() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("skin.css", b"body{}")]);
        let err = refusal(&d, &zip);
        assert!(err.contains("no skin.json"), "{err}");
    }

    #[test]
    fn refuses_a_zip_over_the_size_limit() {
        let d = dirs();
        let big = vec![0u8; SMALL.max_bytes as usize + 1];
        let zip = zip_of(
            &d.zips,
            &[("skin.json", MANIFEST.as_bytes()), ("art/a.png", &big)],
        );
        let err = refusal(&d, &zip);
        assert!(err.contains("larger than a skin may be"), "{err}");
    }

    #[test]
    fn refuses_a_zip_over_the_entry_limit() {
        let d = dirs();
        let names: Vec<String> = (0..SMALL.max_entries).map(|i| format!("{i}.png")).collect();
        let mut entries: Vec<(&str, &[u8])> = vec![("skin.json", MANIFEST.as_bytes())];
        entries.extend(names.iter().map(|n| (n.as_str(), b"x".as_slice())));
        let err = refusal(&d, &zip_of(&d.zips, &entries));
        assert!(err.contains("entries"), "{err}");
    }

    #[test]
    fn refuses_a_stylesheet_that_is_not_text() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[("skin.json", MANIFEST.as_bytes()), ("skin.css", b"\xff")],
        );
        let err = refusal(&d, &zip);
        assert!(err.contains("skin.css"), "{err}");
    }

    #[test]
    fn commit_installs_under_a_uuid_and_records_it() {
        let d = dirs();
        let zip = good_zip(&d);
        let sha256 = sha256_of(&zip).unwrap();
        let entry = install(&d);

        assert!(uuid::Uuid::parse_str(&entry.id).is_ok());
        assert_eq!(entry.name, "Core Prime: red / black");
        assert_eq!(entry.source, Source::File);
        assert_eq!(entry.sha256, sha256);
        assert_eq!(entry.agreed.contents, AGREED);
        assert!(entry.agreed.at_ms > 0);
        assert!(!entry.auto_update);
        assert!(d.root.join(&entry.id).join("skin.json").is_file());
        assert!(!d.root.join("staging").exists());
        assert_eq!(list(&d.root).unwrap(), std::slice::from_ref(&entry));

        let written: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(d.root.join("index.json")).unwrap())
                .unwrap();
        assert_eq!(
            written,
            serde_json::json!({
                "version": 1,
                "skins": [{
                    "id": entry.id,
                    "name": "Core Prime: red / black",
                    "source": { "type": "file" },
                    "sha256": sha256,
                    "agreed": {
                        "css": true,
                        "panel": false,
                        "sound": true,
                        "atMs": entry.agreed.at_ms,
                    },
                    "autoUpdate": false,
                }],
            })
        );
    }

    #[test]
    fn commit_records_the_repo_and_tag_of_a_github_skin() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        let source = Source::Github {
            repo: "owner/name".into(),
            tag: "v1.2".into(),
        };
        let entry = commit(&d.root, &staged.token, AGREED, source.clone()).unwrap();
        assert_eq!(entry.source, source);
        assert_eq!(list(&d.root).unwrap(), [entry]);
        let written: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(d.root.join("index.json")).unwrap())
                .unwrap();
        assert_eq!(
            written["skins"][0]["source"],
            serde_json::json!({ "type": "github", "repo": "owner/name", "tag": "v1.2" })
        );
    }

    #[test]
    fn only_a_downloaded_zip_is_deleted() {
        let d = dirs();
        let cache = d.zips.join("cache");
        let downloads = empty_downloads(&cache).unwrap();
        std::fs::write(downloads.join("left.zip"), b"x").unwrap();
        let downloads = empty_downloads(&cache).unwrap();
        assert!(files_under(&downloads).is_empty());

        let picked = good_zip(&d);
        delete_download(&cache, &picked);
        assert!(picked.is_file());
        let downloaded = zip_of(&downloads, &[("skin.json", MANIFEST.as_bytes())]);
        delete_download(&cache, &downloaded);
        assert!(!downloaded.exists());
    }

    #[test]
    fn hashes_the_zip_with_sha256() {
        let d = dirs();
        let file = d.zips.join("abc");
        std::fs::write(&file, b"abc").unwrap();
        assert_eq!(
            sha256_of(&file).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn commit_refuses_a_skin_with_no_name_and_a_token_that_is_not_staged() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("skin.json", br#"{"version":1,"name":" "}"#)]);
        let staged = stage(&zip, &d.root, SMALL).unwrap();
        let err = commit(&d.root, &staged.token, AGREED, Source::File).unwrap_err();
        assert!(err.contains("no name"), "{err}");
        assert!(commit(&d.root, "abc", AGREED, Source::File).is_err());
        assert!(commit(&d.root, "../..", AGREED, Source::File).is_err());
        assert!(list(&d.root).unwrap().is_empty());
    }

    #[test]
    fn an_index_that_cannot_be_read_is_left_alone() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        std::fs::write(d.root.join("index.json"), "not json").unwrap();

        assert!(list(&d.root).is_err());
        assert!(commit(&d.root, &staged.token, AGREED, Source::File).is_err());
        assert_eq!(
            std::fs::read_to_string(d.root.join("index.json")).unwrap(),
            "not json"
        );
        // The staged skin is still waiting.
        assert!(d.root.join("staging").join(&staged.token).is_dir());
    }

    #[test]
    fn discarding_a_staged_skin_leaves_nothing() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        discard(&d.root, &staged.token).unwrap();
        assert!(files_under(&d.root).is_empty());
        // Discarding it again is fine.
        discard(&d.root, &staged.token).unwrap();
        assert!(discard(&d.root, "..").is_err());
    }

    #[test]
    fn reads_the_pages_of_an_installed_skin_and_no_other_folder() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("skin.json", MANIFEST.as_bytes()),
                ("skin.css", b"a {}"),
                ("pages/b.md", b"\xef\xbb\xbfB"),
                ("pages/a.md", b"A"),
                ("pages/more/c.md", b"C"),
                ("pages/art.png", b"png"),
            ],
        );
        let staged = stage(&zip, &d.root, SMALL).unwrap();
        assert!(pages(&d.root, None, &staged.token).is_err());
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;

        let page = |path: &str, content: &str| Page {
            path: path.into(),
            content: content.into(),
        };
        assert_eq!(
            pages(&d.root, None, &id).unwrap(),
            [page("pages/a.md", "A"), page("pages/b.md", "B")]
        );
        for other in ["staging", "..", "", "nope"] {
            assert!(pages(&d.root, None, other).is_err(), "{other}");
        }
    }

    #[test]
    fn reads_the_files_of_an_installed_skin_and_no_other_folder() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        assert!(read(&d.root, None, &staged.token).is_err());
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;

        let skin = read(&d.root, None, &id).unwrap();
        assert_eq!(skin.json, MANIFEST);
        assert_eq!(skin.files, staged.skin.files);
        assert_eq!(skin.texts, staged.skin.texts);
        for other in ["staging", "..", "", "nope"] {
            assert!(read(&d.root, None, other).is_err(), "{other}");
        }
    }

    #[test]
    fn a_skin_without_a_pages_folder_has_no_pages() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[("skin.json", MANIFEST.as_bytes()), ("skin.css", b"a {}")],
        );
        let staged = stage(&zip, &d.root, SMALL).unwrap();
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;
        assert_eq!(pages(&d.root, None, &id).unwrap(), []);
    }

    #[test]
    fn removes_one_installed_skin_and_nothing_else() {
        let d = dirs();
        let first = install(&d);
        let second = install(&d);
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();

        // None of these names an installed skin.
        remove(&d.root, "staging").unwrap();
        remove(&d.root, "abc").unwrap();
        assert!(remove(&d.root, "..").is_err());
        assert!(d.root.join("staging").join(&staged.token).is_dir());

        remove(&d.root, &first.id).unwrap();
        assert!(!d.root.join(&first.id).exists());
        assert!(d.root.join(&second.id).join("skin.json").is_file());
        assert_eq!(list(&d.root).unwrap(), [second]);
    }

    /// A skin folder an author is writing, at `d.zips/author`, with files a skin
    /// cannot use beside the ones it can.
    fn author_folder(d: &Dirs) -> PathBuf {
        let folder = d.zips.join("author");
        std::fs::create_dir_all(folder.join("art")).unwrap();
        std::fs::create_dir_all(folder.join(".git")).unwrap();
        std::fs::write(folder.join("skin.json"), MANIFEST).unwrap();
        std::fs::write(folder.join("skin.css"), "body{}").unwrap();
        std::fs::write(folder.join("art/logo.png"), "png").unwrap();
        std::fs::write(folder.join("build.sh"), "x").unwrap();
        std::fs::write(folder.join(".DS_Store"), "x").unwrap();
        std::fs::write(folder.join(".git/config"), "x").unwrap();
        folder
    }

    fn add_folder(d: &Dirs, folder: &Path) -> Entry {
        let staged = stage_folder(folder, &d.root).unwrap();
        commit(&d.root, &staged.token, AGREED, Source::File).unwrap()
    }

    #[test]
    fn stages_a_folder_in_place_and_records_its_path() {
        let d = dirs();
        let folder = author_folder(&d);
        let before = files_under(&folder);

        let staged = stage_folder(&folder, &d.root).unwrap();
        assert_eq!(staged.skin.json, MANIFEST);
        assert_eq!(staged.skin.files, ["art/logo.png", "skin.css", "skin.json"]);
        assert_eq!(staged.skin.texts["skin.css"], "body{}");
        // build.sh, .DS_Store and the .git folder's one file.
        assert_eq!(staged.skipped, 3);
        // Only the note of where the folder is was written.
        assert_eq!(
            files_under(&d.root),
            [format!("staging/{}.folder", staged.token)]
        );

        let entry = commit(&d.root, &staged.token, AGREED, Source::File).unwrap();
        let path = folder.to_string_lossy().into_owned();
        assert_eq!(entry.source, Source::Folder { path: path.clone() });
        assert_eq!(entry.sha256, "");
        assert_eq!(entry.name, "Core Prime: red / black");
        assert_eq!(files_under(&d.root), ["index.json"]);
        assert_eq!(files_under(&folder), before);
        let written: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(d.root.join("index.json")).unwrap())
                .unwrap();
        assert_eq!(
            written["skins"][0]["source"],
            serde_json::json!({ "type": "folder", "path": path })
        );
    }

    #[test]
    fn refuses_a_folder_with_no_skin_json() {
        let d = dirs();
        let folder = author_folder(&d);
        std::fs::remove_file(folder.join("skin.json")).unwrap();
        let err = stage_folder(&folder, &d.root).unwrap_err();
        assert!(err.contains("has no skin.json"), "{err}");
        assert!(files_under(&d.root).is_empty());
        assert!(stage_folder(Path::new("relative"), &d.root).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_skin_json_does_not_count() {
        let d = dirs();
        let folder = author_folder(&d);
        std::fs::rename(folder.join("skin.json"), d.zips.join("elsewhere.json")).unwrap();
        std::os::unix::fs::symlink(d.zips.join("elsewhere.json"), folder.join("skin.json"))
            .unwrap();
        assert!(stage_folder(&folder, &d.root).is_err());
    }

    #[test]
    fn a_folder_skin_is_read_as_it_is_now() {
        let d = dirs();
        let folder = author_folder(&d);
        let id = add_folder(&d, &folder).id;
        std::fs::write(
            folder.join("skin.css"),
            "body{background:url(https://x.test/a.png)}",
        )
        .unwrap();
        std::fs::create_dir_all(folder.join("pages")).unwrap();
        std::fs::write(folder.join("pages/new.md"), "New").unwrap();

        let skin = read(&d.root, None, &id).unwrap();
        assert_eq!(
            skin.texts["skin.css"],
            "body{background:url(https://x.test/a.png)}"
        );
        assert_eq!(
            pages(&d.root, None, &id).unwrap(),
            [Page {
                path: "pages/new.md".into(),
                content: "New".into()
            }]
        );
    }

    #[test]
    fn a_folder_skin_whose_folder_is_gone_says_so_and_can_be_removed() {
        let d = dirs();
        let folder = author_folder(&d);
        let id = add_folder(&d, &folder).id;
        std::fs::remove_dir_all(&folder).unwrap();

        let err = read(&d.root, None, &id).unwrap_err();
        assert!(err.contains("is gone"), "{err}");
        assert!(pages(&d.root, None, &id).unwrap_err().contains("is gone"));
        remove(&d.root, &id).unwrap();
        assert!(list(&d.root).unwrap().is_empty());
    }

    #[test]
    fn removing_a_folder_skin_leaves_its_folder() {
        let d = dirs();
        let folder = author_folder(&d);
        let before = files_under(&folder);
        let kept = install(&d);
        let id = add_folder(&d, &folder).id;
        remove(&d.root, &id).unwrap();
        assert_eq!(files_under(&folder), before);
        assert_eq!(list(&d.root).unwrap(), [kept]);
    }

    #[test]
    fn discarding_a_staged_folder_leaves_the_folder() {
        let d = dirs();
        let folder = author_folder(&d);
        let before = files_under(&folder);
        let staged = stage_folder(&folder, &d.root).unwrap();
        discard(&d.root, &staged.token).unwrap();
        assert!(files_under(&d.root).is_empty());
        assert_eq!(files_under(&folder), before);
    }

    fn segs(path: &str) -> Vec<String> {
        path.split('/').map(String::from).collect()
    }

    #[test]
    fn serves_only_the_files_a_skin_can_use_from_a_folder_skin() {
        let d = dirs();
        let folder = author_folder(&d);
        let id = add_folder(&d, &folder).id;
        let installed = install(&d).id;
        let real = folder.canonicalize().unwrap();

        assert_eq!(
            folder_file(&d.root, None, &id, &segs("art/logo.png")),
            FolderFile::Found(real.join("art/logo.png"))
        );
        for refused in ["build.sh", ".DS_Store", ".git/config", "nope.png", "art"] {
            assert_eq!(
                folder_file(&d.root, None, &id, &segs(refused)),
                FolderFile::Refused,
                "{refused}"
            );
        }
        for other in [installed.as_str(), "staging", "nope"] {
            assert_eq!(
                folder_file(&d.root, None, other, &segs("skin.css")),
                FolderFile::NotAFolderSkin,
                "{other}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_a_folder_skin_cannot_reach_outside_it() {
        use std::os::unix::fs::symlink;
        let d = dirs();
        let folder = author_folder(&d);
        std::fs::write(d.zips.join("secret.png"), "secret").unwrap();
        symlink(d.zips.join("secret.png"), folder.join("out.png")).unwrap();
        symlink(&d.zips, folder.join("up")).unwrap();
        symlink(folder.join("build.sh"), folder.join("script.png")).unwrap();
        symlink(folder.join("art/logo.png"), folder.join("same.png")).unwrap();

        let staged = stage_folder(&folder, &d.root).unwrap();
        assert!(!staged
            .skin
            .files
            .iter()
            .any(|f| f.contains("out") || f.starts_with("up/") || f.contains("script")));
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;
        for refused in ["out.png", "up/secret.png", "script.png"] {
            assert_eq!(
                folder_file(&d.root, None, &id, &segs(refused)),
                FolderFile::Refused,
                "{refused}"
            );
        }
        assert_eq!(
            folder_file(&d.root, None, &id, &segs("same.png")),
            FolderFile::Found(folder.canonicalize().unwrap().join("art/logo.png"))
        );
    }

    fn github(tag: &str) -> Source {
        Source::Github {
            repo: "owner/name".into(),
            tag: tag.into(),
        }
    }

    /// A skin from GitHub at `v1`, with auto-update on.
    fn install_github(d: &Dirs) -> Entry {
        let staged = stage(&good_zip(d), &d.root, SMALL).unwrap();
        let entry = commit(&d.root, &staged.token, AGREED, github("v1")).unwrap();
        set_auto_update(&d.root, &entry.id, true).unwrap()
    }

    fn update_to(d: &Dirs, id: &str, tag: &str, agreed: Option<Contents>, trial: bool) -> Entry {
        let staged = stage(&good_zip(d), &d.root, SMALL).unwrap();
        update(&d.root, &staged.token, id, agreed, github(tag), trial).unwrap()
    }

    #[test]
    fn an_update_takes_the_old_versions_place() {
        let d = dirs();
        let first = install(&d);
        let old = install_github(&d);
        let last = install(&d);
        let new = update_to(&d, &old.id, "v2", None, false);

        assert_ne!(new.id, old.id);
        assert_eq!(new.source, github("v2"));
        // Nothing new was agreed to, so the old agreement stands.
        assert_eq!(new.agreed, old.agreed);
        assert!(new.auto_update);
        assert_eq!(new.replaces, None);
        assert_eq!(list(&d.root).unwrap(), [first, new.clone(), last]);
        assert!(!d.root.join(&old.id).exists());
        assert!(d.root.join(&new.id).join("skin.json").is_file());
        assert!(!d.root.join("staging").exists());
    }

    #[test]
    fn an_update_that_asks_for_more_records_the_new_agreement() {
        let d = dirs();
        let old = install_github(&d);
        let more = Contents {
            panel: true,
            ..AGREED
        };
        let new = update_to(&d, &old.id, "v2", Some(more), false);
        assert_eq!(new.agreed.contents, more);
    }

    #[test]
    fn an_update_on_trial_that_is_kept_replaces_the_old_version() {
        let d = dirs();
        let old = install_github(&d);
        let new = update_to(&d, &old.id, "v2", None, true);

        assert_eq!(new.replaces.as_deref(), Some(old.id.as_str()));
        assert_eq!(list(&d.root).unwrap(), [old.clone(), new.clone()]);
        assert!(d.root.join(&old.id).is_dir());
        // Still on trial, so nothing is settled.
        settle(&d.root, Some(&old.id), Some(&new.id)).unwrap();
        assert_eq!(list(&d.root).unwrap().len(), 2);

        settle(&d.root, Some(&new.id), None).unwrap();
        let kept = Entry {
            replaces: None,
            ..new.clone()
        };
        assert_eq!(list(&d.root).unwrap(), [kept]);
        assert!(!d.root.join(&old.id).exists());
        assert!(d.root.join(&new.id).is_dir());
    }

    #[test]
    fn an_update_on_trial_that_is_not_kept_is_deleted_and_its_tag_declined() {
        let d = dirs();
        let old = install_github(&d);
        let new = update_to(&d, &old.id, "v2", None, true);

        // Go back, or a restart: the kept choice is still the old version.
        settle(&d.root, Some(&old.id), None).unwrap();
        let declined = Entry {
            declined: vec!["v2".into()],
            ..old.clone()
        };
        assert_eq!(list(&d.root).unwrap(), [declined]);
        assert!(!d.root.join(&new.id).exists());
        assert!(d.root.join(&old.id).is_dir());

        // The declined tags carry over to a later version.
        let later = update_to(&d, &old.id, "v3", None, false);
        assert_eq!(later.declined, ["v2"]);
    }

    #[test]
    fn a_second_update_on_trial_drops_the_first() {
        let d = dirs();
        let old = install_github(&d);
        let first = update_to(&d, &old.id, "v2", None, true);
        let second = update_to(&d, &old.id, "v3", None, true);
        assert_eq!(list(&d.root).unwrap(), [old, second]);
        assert!(!d.root.join(&first.id).exists());
    }

    #[test]
    fn removing_a_skin_removes_its_update_on_trial() {
        let d = dirs();
        let old = install_github(&d);
        let new = update_to(&d, &old.id, "v2", None, true);
        remove(&d.root, &old.id).unwrap();
        assert!(list(&d.root).unwrap().is_empty());
        assert!(!d.root.join(&new.id).exists());
    }

    #[test]
    fn a_failed_update_leaves_the_old_version_and_the_staged_one() {
        let d = dirs();
        let old = install_github(&d);
        let folder = author_folder(&d);
        let from_folder = add_folder(&d, &folder);
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();

        let err = update(
            &d.root,
            &staged.token,
            &from_folder.id,
            None,
            github("v2"),
            false,
        )
        .unwrap_err();
        assert!(err.contains("folder"), "{err}");
        assert!(update(&d.root, &staged.token, "nope", None, github("v2"), false).is_err());
        assert!(update(&d.root, "nope", &old.id, None, github("v2"), false).is_err());
        assert_eq!(list(&d.root).unwrap(), [old, from_folder]);
        assert!(d.root.join("staging").join(&staged.token).is_dir());
    }

    #[test]
    fn the_auto_update_switch_is_saved() {
        let d = dirs();
        let entry = install(&d);
        assert!(
            set_auto_update(&d.root, &entry.id, true)
                .unwrap()
                .auto_update
        );
        assert!(list(&d.root).unwrap()[0].auto_update);
        assert!(
            !set_auto_update(&d.root, &entry.id, false)
                .unwrap()
                .auto_update
        );
        assert!(set_auto_update(&d.root, "nope", true).is_err());
    }

    #[test]
    fn every_type_allowed_has_a_mime_type() {
        for ext in ALLOWED_EXTENSIONS {
            let mime = coilbox_portable::mime_for(Path::new(&format!("a.{ext}")));
            assert_ne!(
                mime, "application/octet-stream",
                "{ext} is served as {mime}"
            );
        }
    }

    /// A distribution's `.coilbox/skins`, with one good skin and the folders
    /// whose names rule them out.
    fn bundle(d: &Dirs) -> PathBuf {
        let dir = d.root.with_file_name("bundled");
        for name in [
            "ironhold",
            "Standard",
            "has space",
            "11111111-2222-3333-4444-555555555555",
            ".hidden",
        ] {
            std::fs::create_dir_all(dir.join(name).join("pages")).unwrap();
            std::fs::write(dir.join(name).join("skin.json"), MANIFEST).unwrap();
        }
        std::fs::write(dir.join("ironhold").join("skin.css"), "body{}").unwrap();
        std::fs::write(dir.join("ironhold").join("pages").join("lore.md"), "# Lore").unwrap();
        std::fs::write(dir.join("readme.md"), "not a skin").unwrap();
        dir
    }

    #[test]
    fn lists_bundled_folders_and_says_why_a_name_cannot_be_used() {
        let d = dirs();
        let skins = list_bundled(Some(&bundle(&d)));
        let named: Vec<_> = skins
            .iter()
            .map(|s| (s.id.as_str(), s.problem.is_some()))
            .collect();
        assert_eq!(
            named,
            [
                ("11111111-2222-3333-4444-555555555555", true),
                ("Standard", true),
                ("has space", true),
                ("ironhold", false),
            ]
        );
        assert!(list_bundled(None).is_empty());
        assert!(list_bundled(Some(&d.root.join("nowhere"))).is_empty());
    }

    #[test]
    fn a_bundled_skin_is_read_and_served_where_it_is() {
        let d = dirs();
        let bundled = bundle(&d);
        let before = files_under(&bundled);

        let skin = read(&d.root, Some(&bundled), "ironhold").unwrap();
        assert!(skin.files.contains(&"skin.css".to_string()));
        let pages = pages(&d.root, Some(&bundled), "ironhold").unwrap();
        assert_eq!(pages[0].path, "pages/lore.md");
        assert!(matches!(
            folder_file(&d.root, Some(&bundled), "ironhold", &segs("skin.css")),
            FolderFile::Found(_)
        ));
        assert_eq!(
            folder_file(&d.root, Some(&bundled), "ironhold", &segs(".secret.css")),
            FolderFile::Refused
        );
        // Removing is for installed skins only.
        remove(&d.root, "ironhold").unwrap();
        assert_eq!(files_under(&bundled), before);
    }

    #[test]
    fn a_refused_or_miscased_bundled_name_reads_nothing() {
        let d = dirs();
        let bundled = bundle(&d);
        for id in [
            "Standard",
            "Ironhold",
            "11111111-2222-3333-4444-555555555555",
            "..",
        ] {
            assert!(read(&d.root, Some(&bundled), id).is_err(), "{id}");
            assert_eq!(
                folder_file(&d.root, Some(&bundled), id, &segs("skin.json")),
                FolderFile::NotAFolderSkin,
                "{id}"
            );
        }
    }
}
