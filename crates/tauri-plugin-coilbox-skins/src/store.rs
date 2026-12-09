//! The skins folder: staging a zip, installing it and removing it.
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

/// What the frontend needs from a skin's folder.
fn read_files(dir: &Path) -> Result<SkinFiles, String> {
    let unreadable = |file: &str, e: std::io::Error| format!("Could not read {file}: {e}");
    let mut files = Vec::new();
    list_files(dir, "", &mut files).map_err(|e| unreadable("the skin's folder", e))?;
    files.sort();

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
    match std::fs::remove_dir_all(staging.join(token)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove the unpacked skin: {e}")),
    }
}

/// Move a staged skin to `root/<uuid>` and add it to the index. On an error the
/// staged copy stays where it was, so the commit can be tried again.
pub fn commit(root: &Path, token: &str, agreed: Contents, source: Source) -> Result<Entry, String> {
    if !valid_id(token) {
        return Err(format!("invalid install token: {token}"));
    }
    let staging = root.join(STAGING_DIR);
    let staged = staging.join(token);
    let gone = |_| "This skin is no longer waiting. Add the zip again.".to_string();
    let json = read_text(&staged.join(MANIFEST_FILE)).map_err(gone)?;
    let sha256 = std::fs::read_to_string(staging.join(format!("{token}.sha256"))).map_err(gone)?;
    let name = serde_json::from_str::<serde_json::Value>(&json)
        .ok()
        .and_then(|v| Some(v.get("name")?.as_str()?.to_string()))
        .filter(|name| !name.trim().is_empty())
        .ok_or_else(|| format!("{MANIFEST_FILE} has no name."))?;

    let mut index = read_index(root)?;
    let at_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64);
    let entry = Entry {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        source,
        sha256,
        agreed: Agreement {
            contents: agreed,
            at_ms,
        },
        auto_update: false,
    };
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

/// The installed skins, in the order they were installed.
pub fn list(root: &Path) -> Result<Vec<Entry>, String> {
    Ok(read_index(root)?.skins)
}

/// The files of the installed skin `id`, for `readSkin` to check again at boot.
pub fn read(root: &Path, id: &str) -> Result<SkinFiles, String> {
    if !valid_id(id) || !read_index(root)?.skins.iter().any(|s| s.id == id) {
        return Err(format!("no installed skin has the id {id}"));
    }
    read_files(&root.join(id))
}

/// One Markdown page of a skin.
#[derive(Debug, PartialEq, Serialize)]
pub struct Page {
    /// Relative to the skin's folder, as `pages/<name>.md`.
    pub path: String,
    pub content: String,
}

/// The Markdown files directly under the installed skin `id`'s `pages` folder,
/// sorted by name. A skin with no such folder has none.
pub fn pages(root: &Path, id: &str) -> Result<Vec<Page>, String> {
    if !valid_id(id) || !read_index(root)?.skins.iter().any(|s| s.id == id) {
        return Err(format!("no installed skin has the id {id}"));
    }
    let entries = match std::fs::read_dir(root.join(id).join("pages")) {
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
/// an id such as `staging` removes nothing.
pub fn remove(root: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("invalid skin id: {id}"));
    }
    let mut index = read_index(root)?;
    if !index.skins.iter().any(|s| s.id == id) {
        return Ok(());
    }
    // The folder goes first: if it cannot be deleted the skin stays listed and
    // can be removed again.
    match std::fs::remove_dir_all(root.join(id)) {
        Ok(()) => {}
        Err(e) if e.kind() == ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Could not remove the skin: {e}")),
    }
    index.skins.retain(|s| s.id != id);
    write_index(root, &index)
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
        assert!(pages(&d.root, &staged.token).is_err());
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;

        let page = |path: &str, content: &str| Page {
            path: path.into(),
            content: content.into(),
        };
        assert_eq!(
            pages(&d.root, &id).unwrap(),
            [page("pages/a.md", "A"), page("pages/b.md", "B")]
        );
        for other in ["staging", "..", "", "nope"] {
            assert!(pages(&d.root, other).is_err(), "{other}");
        }
    }

    #[test]
    fn reads_the_files_of_an_installed_skin_and_no_other_folder() {
        let d = dirs();
        let staged = stage(&good_zip(&d), &d.root, SMALL).unwrap();
        assert!(read(&d.root, &staged.token).is_err());
        let id = commit(&d.root, &staged.token, AGREED, Source::File)
            .unwrap()
            .id;

        let skin = read(&d.root, &id).unwrap();
        assert_eq!(skin.json, MANIFEST);
        assert_eq!(skin.files, staged.skin.files);
        assert_eq!(skin.texts, staged.skin.texts);
        for other in ["staging", "..", "", "nope"] {
            assert!(read(&d.root, other).is_err(), "{other}");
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
        assert_eq!(pages(&d.root, &id).unwrap(), []);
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
}
