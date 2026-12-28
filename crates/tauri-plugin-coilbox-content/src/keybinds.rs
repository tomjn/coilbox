//! Reading and writing an engine's `uikeys.txt`, and storing saved keymaps.
//!
//! The engine reads this file from its write dir, next to `springsettings.cfg`,
//! and reads it raw-first: once this file exists, the copy a game ships in its
//! archive never loads. So a write here replaces the player's whole keymap, and
//! the first write over a file coilbox did not author keeps a `.bak` beside it.

use coilbox_portable::write_replacing;
use coilbox_tdf::Encoding;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

/// First line of a file coilbox wrote. Mirrors `COILBOX_HEADER` in `uikeys.ts`.
const COILBOX_HEADER: &str = "// Written by coilbox";

const FILENAME: &str = "uikeys.txt";
const BACKUP: &str = "uikeys.txt.bak";

/// The keys outside ASCII that the engine has a name for, which it knows by UTF-8.
const ENGINE_KEYS: [char; 10] = ['§', '¨', '²', '´', 'ß', 'ä', 'ç', 'ö', 'ù', 'ü'];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResult {
    /// Full path of the file, whether or not it is there.
    pub path: String,
    pub exists: bool,
    /// The file's text, or empty when there is none.
    pub text: String,
    /// True when the text on disk was last written by coilbox.
    pub ours: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub path: String,
    /// What the file now reads as, which the next write has to send back.
    pub text: String,
    /// True when this write took the one-time copy of a hand-written file.
    pub backed_up: bool,
}

/// A `uikeys.txt` that is there.
struct Existing {
    bytes: Vec<u8>,
    text: String,
    encoding: Encoding,
}

/// `text` with `change` made to the key that each line binds or unbinds.
fn change_keys(text: &str, change: impl Fn(&str) -> String) -> String {
    let is_space = |c: char| c == ' ' || c == '\t';
    let changed = |line: &str| {
        let (command, rest) = line.trim_start_matches(is_space).split_once(is_space)?;
        if !["bind", "unbind", "unbindkeyset"]
            .iter()
            .any(|c| command.eq_ignore_ascii_case(c))
        {
            return None;
        }
        let keys = rest.trim_start_matches(is_space);
        let end = keys.find(|c: char| c.is_ascii_whitespace());
        let (keys, after) = keys.split_at(end.unwrap_or(keys.len()));
        let before = &line[..line.len() - keys.len() - after.len()];
        Some(format!("{before}{}{after}", change(keys)))
    };
    text.split_inclusive('\n')
        .map(|line| changed(line).unwrap_or_else(|| line.to_string()))
        .collect()
}

/// `key` as a Latin-1 reader sees its UTF-8 bytes.
fn utf8_as_latin1(key: char) -> String {
    let mut bytes = [0; 4];
    let bytes = key.encode_utf8(&mut bytes).bytes();
    bytes.map(char::from).collect()
}

/// The text of a file and the encoding it is in. In a Latin-1 file the engine's
/// own keys are UTF-8 all the same, see [`encode`].
fn decode(bytes: &[u8]) -> (String, Encoding) {
    let (text, encoding) = coilbox_tdf::decode(bytes);
    let text = match encoding {
        Encoding::Utf8 => text,
        Encoding::Latin1 => change_keys(&text, |keys| {
            ENGINE_KEYS.iter().fold(keys.to_string(), |keys, &key| {
                keys.replace(&utf8_as_latin1(key), key.encode_utf8(&mut [0; 4]))
            })
        }),
    };
    (text, encoding)
}

/// The bytes of `text` in `encoding`, or `None` when it cannot hold them.
///
/// The engine compares bytes and has its keys in UTF-8, so in a Latin-1 file
/// those are written in UTF-8, and all else as the player had it (#7210).
fn encode(text: &str, encoding: Encoding) -> Option<Vec<u8>> {
    match encoding {
        Encoding::Utf8 => encoding.encode(text),
        Encoding::Latin1 => encoding.encode(&change_keys(text, |keys| {
            keys.chars()
                .map(|c| match ENGINE_KEYS.contains(&c) {
                    true => utf8_as_latin1(c),
                    false => c.to_string(),
                })
                .collect()
        })),
    }
}

/// The file as it is now, or `None` when there is none.
///
/// Every other failure is an error. Showing it as an empty file would have the
/// next save replace the player's bindings with the defaults.
fn read_existing(path: &Path) -> Result<Option<Existing>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        // The player's own file, on a disk that is not there right now.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && path.is_symlink() => {
            return Err(format!(
                "could not read {}: it is a link to a file that is not there",
                path.display()
            ))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("could not read {}: {e}", path.display())),
    };
    // UTF-16, which Notepad calls Unicode. The engine cannot read it either.
    if bytes.contains(&0) {
        return Err(format!(
            "could not read {}: it is not saved as plain text. Save it again as UTF-8",
            path.display()
        ));
    }
    let (text, encoding) = decode(&bytes);
    Ok(Some(Existing {
        bytes,
        text,
        encoding,
    }))
}

pub fn read(config_dir: &str) -> Result<ReadResult, String> {
    let path = Path::new(config_dir).join(FILENAME);
    let existing = read_existing(&path)?;
    let exists = existing.is_some();
    let text = existing.map(|old| old.text).unwrap_or_default();
    Ok(ReadResult {
        path: path.to_string_lossy().to_string(),
        exists,
        ours: text.starts_with(COILBOX_HEADER),
        text,
    })
}

/// Replace the file with `text`. `previous` is what the page read, or `None`
/// when there was no file, and a file that no longer matches it is left alone.
pub fn write(config_dir: &str, text: &str, previous: Option<&str>) -> Result<WriteResult, String> {
    let dir = Path::new(config_dir);
    std::fs::create_dir_all(dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    let path = dir.join(FILENAME);
    let backup = dir.join(BACKUP);

    let existing = read_existing(&path)?;
    if existing.as_ref().map(|old| old.text.as_str()) != previous {
        return Err(format!(
            "{} has changed since this page read it, so nothing was saved. \
             Leave this page and open it again to see the file as it is now",
            path.display()
        ));
    }
    // Written in the encoding it was read in, so an accented letter in a
    // binding keeps its byte.
    let encoding = existing.as_ref().map_or(Encoding::Utf8, |old| old.encoding);
    let bytes = encode(text, encoding).ok_or_else(|| {
        format!(
            "{} is not saved as UTF-8, and these keybinds have a character it cannot hold. \
             Save the file again as UTF-8 first",
            path.display()
        )
    })?;

    let failed = |what: &str, e: std::io::Error| format!("{what} {}: {e}", path.display());
    let mut backed_up = false;
    if let Some(old) = existing {
        // The file may be a link into a folder of the player's own, and the
        // link has to stay one. Only a link is followed, because some Windows
        // disks, RAM disks among them, cannot resolve any path.
        let target = if path.is_symlink() {
            path.canonicalize().map_err(|e| failed("find", e))?
        } else {
            path.clone()
        };
        let permissions = std::fs::metadata(&target)
            .map_err(|e| failed("check", e))?
            .permissions();
        // Replacing a file does not need the right to write to it, so a file
        // the player locked would be replaced all the same.
        if permissions.readonly() {
            return Err(format!(
                "{} is read only, so nothing was saved",
                path.display()
            ));
        }
        // Only the player's own file is worth keeping, and only the first time:
        // a later backup would be a copy of something coilbox wrote.
        backed_up = !old.text.starts_with(COILBOX_HEADER) && !backup.exists();
        if backed_up {
            write_replacing(&backup, &old.bytes).map_err(|e| failed("back up", e))?;
        }
        write_replacing(&target, &bytes).map_err(|e| failed("write", e))?;
        // The keybinds are saved by now, so this is no reason to say they are not.
        let _ = std::fs::set_permissions(&target, permissions);
    } else {
        write_replacing(&path, &bytes).map_err(|e| failed("write", e))?;
    }
    Ok(WriteResult {
        path: path.to_string_lossy().to_string(),
        text: decode(&bytes).0,
        backed_up,
    })
}

/// One saved keymap: metadata this module owns, and the payload it does not read.
/// Named `StoredKeymap` because `SavedKeymap` in `keymap.ts` is the payload.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredKeymap {
    pub name: String,
    pub slug: String,
    pub created_at_ms: u64,
    /// The keymap document, as the frontend serialised it.
    pub json: String,
}

/// Where one content root's keymaps live, under the keymaps store.
fn root_dir(store: &Path, root_path: &str) -> PathBuf {
    store.join(crate::hash_id(&[root_path]))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Saved keymaps for a content root, newest first.
pub fn keymaps_list(store: &Path, root_path: &str) -> Vec<StoredKeymap> {
    let dir = root_dir(store, root_path);
    let mut out: Vec<StoredKeymap> = match std::fs::read_dir(&dir) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| {
                let text = std::fs::read_to_string(e.path()).ok()?;
                let v: serde_json::Value = serde_json::from_str(&text).ok()?;
                Some(StoredKeymap {
                    name: v.get("name")?.as_str()?.to_string(),
                    slug: v.get("slug")?.as_str()?.to_string(),
                    created_at_ms: v.get("createdAtMs").and_then(|x| x.as_u64()).unwrap_or(0),
                    json: v.get("keymap")?.to_string(),
                })
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    out.sort_by_key(|k| std::cmp::Reverse(k.created_at_ms));
    out
}

/// Save (or replace by name) one keymap for a content root.
pub fn keymaps_save(
    store: &Path,
    root_path: &str,
    name: &str,
    json: &str,
) -> Result<StoredKeymap, String> {
    let slug =
        crate::settings_backup::slug(name).ok_or("Keymap name must contain a letter or number")?;
    let keymap: serde_json::Value =
        serde_json::from_str(json).map_err(|e| format!("keymap is not valid JSON: {e}"))?;
    let dir = root_dir(store, root_path);
    std::fs::create_dir_all(&dir).map_err(|e| format!("create keymaps dir: {e}"))?;
    let created_at_ms = now_ms();
    let doc = serde_json::json!({
        "name": name,
        "slug": slug,
        "createdAtMs": created_at_ms,
        "keymap": keymap,
    });
    std::fs::write(
        dir.join(format!("{slug}.json")),
        serde_json::to_string_pretty(&doc).map_err(|e| format!("serialise keymap: {e}"))?,
    )
    .map_err(|e| format!("write keymap: {e}"))?;
    Ok(StoredKeymap {
        name: name.to_string(),
        slug,
        created_at_ms,
        json: keymap.to_string(),
    })
}

/// Delete one saved keymap. Deleting one that is not there is not an error.
pub fn keymaps_delete(store: &Path, root_path: &str, slug: &str) -> Result<(), String> {
    let path = root_dir(store, root_path).join(format!("{slug}.json"));
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("delete keymap: {e}"))?;
    }
    Ok(())
}

/// Directory holding saved keymaps, under the app data dir.
fn keymaps_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?.join("keymaps"))
}

/// `content_keybinds_read`, the `uikeys.txt` beside an engine's
/// `springsettings.cfg`. `configDir` is that file's directory, which unitsync
/// reports, so a portable engine's own config dir is handled without guessing.
#[tauri::command]
pub(crate) async fn content_keybinds_read(config_dir: String) -> CliResult {
    let res = tauri::async_runtime::spawn_blocking(move || read(&config_dir)).await;
    match res {
        Ok(Ok(r)) => CliResult::ok(json!(r)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("read keybinds task failed: {e}")),
    }
}

/// `content_keybinds_write`, replace that `uikeys.txt`, keeping a one-time
/// `.bak` of a file coilbox did not write. `previous` is the text the page read,
/// or null when there was no file.
#[tauri::command]
pub(crate) async fn content_keybinds_write(
    config_dir: String,
    text: String,
    previous: Option<String>,
) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&config_dir)) {
        return CliResult::err(e);
    }
    let res = tauri::async_runtime::spawn_blocking(move || {
        write(&config_dir, &text, previous.as_deref())
    })
    .await;
    match res {
        Ok(Ok(r)) => CliResult::ok(json!(r)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("write keybinds task failed: {e}")),
    }
}

/// `content_keymaps`, saved keymaps for a content root, newest first. Separate
/// from config profiles because a keymap is worth moving on its own.
#[tauri::command]
pub(crate) async fn content_keymaps<R: Runtime>(app: AppHandle<R>, root_path: String) -> CliResult {
    let dir = match keymaps_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    let res = tauri::async_runtime::spawn_blocking(move || keymaps_list(&dir, &root_path)).await;
    match res {
        Ok(keymaps) => CliResult::ok(json!({ "keymaps": keymaps })),
        Err(e) => CliResult::err(format!("list keymaps task failed: {e}")),
    }
}

/// `content_keymap_save`, store a keymap under a name (re-saving replaces it).
/// `json` is opaque here: the frontend owns the keymap's shape.
#[tauri::command]
pub(crate) async fn content_keymap_save<R: Runtime>(
    app: AppHandle<R>,
    root_path: String,
    name: String,
    json: String,
) -> CliResult {
    let dir = match keymaps_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    let res =
        tauri::async_runtime::spawn_blocking(move || keymaps_save(&dir, &root_path, &name, &json))
            .await;
    match res {
        Ok(Ok(keymap)) => CliResult::ok(json!({ "keymap": keymap })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("save keymap task failed: {e}")),
    }
}

/// `content_keymap_delete`, drop one saved keymap by slug.
#[tauri::command]
pub(crate) async fn content_keymap_delete<R: Runtime>(
    app: AppHandle<R>,
    root_path: String,
    slug: String,
) -> CliResult {
    let dir = match keymaps_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    let res =
        tauri::async_runtime::spawn_blocking(move || keymaps_delete(&dir, &root_path, &slug)).await;
    match res {
        Ok(Ok(())) => CliResult::ok(json!({ "ok": true })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("delete keymap task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cbx-keys-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn read_reports_a_missing_file() {
        let dir = tmp("missing");
        let res = read(dir.to_string_lossy().as_ref()).unwrap();
        assert!(!res.exists);
        assert_eq!(res.text, "");
        assert!(res.path.ends_with("uikeys.txt"));
    }

    #[test]
    fn read_returns_the_text() {
        let dir = tmp("text");
        std::fs::write(dir.join("uikeys.txt"), b"bind a chat\n").unwrap();
        let res = read(dir.to_string_lossy().as_ref()).unwrap();
        assert!(res.exists);
        assert_eq!(res.text, "bind a chat\n");
    }

    #[test]
    fn read_shows_the_bindings_of_a_latin1_file() {
        let dir = tmp("latin1-read");
        std::fs::write(dir.join("uikeys.txt"), b"// caf\xe9\nbind a chat\n").unwrap();
        let res = read(dir.to_string_lossy().as_ref()).unwrap();
        assert!(res.text.contains("bind a chat"), "{:?}", res.text);
    }

    /// #7210. The engine has these keys by their UTF-8 names, whatever the file is in.
    #[test]
    fn a_latin1_file_gets_the_engine_s_keys_in_utf8() {
        let dir = tmp("latin1-keys");
        let d = dir.to_string_lossy().to_string();
        let old = b"bind a say \xf6 \xa7 // \xa7\n";
        std::fs::write(dir.join("uikeys.txt"), old).unwrap();
        let previous = read(&d).unwrap().text;
        let text = format!(
            "{previous}bind Any+\u{a7},Any+\u{a7}  drawlabel\r\n  BIND\tAny+\u{a7} say \u{a7}\nbind \u{e9} x // \u{a7}\n// bind \u{a7} y\n"
        );
        let saved = write(&d, &text, Some(&previous)).unwrap();
        let mut wanted = old.to_vec();
        wanted.extend(b"bind Any+\xc2\xa7,Any+\xc2\xa7  drawlabel\r\n");
        wanted.extend(b"  BIND\tAny+\xc2\xa7 say \xa7\nbind \xe9 x // \xa7\n// bind \xa7 y\n");
        assert_eq!(std::fs::read(dir.join("uikeys.txt")).unwrap(), wanted);
        // The page still has the key by its own name, so the next save is the same.
        assert_eq!(saved.text, text);
        assert_eq!(read(&d).unwrap().text, text);
        write(&d, &text, Some(&text)).unwrap();
        assert_eq!(std::fs::read(dir.join("uikeys.txt")).unwrap(), wanted);
    }

    #[test]
    fn the_engine_s_keys_outside_ascii_are_the_ones_the_page_knows() {
        let table = include_str!("../../../src/content/engineKeybinds.generated.ts");
        let (_, names) = table.split_once("ENGINE_KEY_NAMES").unwrap();
        let listed: Vec<char> = names.chars().filter(|c| !c.is_ascii()).collect();
        assert_eq!(listed, ENGINE_KEYS);
    }

    #[test]
    fn a_latin1_file_keeps_its_bytes_through_a_save() {
        let dir = tmp("latin1-write");
        let d = dir.to_string_lossy().to_string();
        let old = b"bind a say caf\xe9\n";
        std::fs::write(dir.join("uikeys.txt"), old).unwrap();

        let text = format!("{COILBOX_HEADER}\n{}", read(&d).unwrap().text);
        let previous = read(&d).unwrap().text;
        assert!(write(&d, &text, Some(&previous)).unwrap().backed_up);
        assert_eq!(
            std::fs::read(dir.join("uikeys.txt")).unwrap(),
            b"// Written by coilbox\nbind a say caf\xe9\n"
        );
        assert_eq!(std::fs::read(dir.join("uikeys.txt.bak")).unwrap(), old);

        // A character the file has no byte for is refused, not swapped.
        assert!(write(&d, "bind a say \u{4f60}\n", Some(&text)).is_err());
        assert!(std::fs::read(dir.join("uikeys.txt"))
            .unwrap()
            .ends_with(b"caf\xe9\n"));
    }

    #[test]
    fn a_file_that_cannot_be_read_is_an_error_and_is_left_alone() {
        let dir = tmp("utf16");
        let d = dir.to_string_lossy().to_string();
        let old = b"\xff\xfeb\0i\0n\0d\0";
        std::fs::write(dir.join("uikeys.txt"), old).unwrap();
        assert!(read(&d).is_err());
        assert!(write(&d, "// Written by coilbox\n", Some("")).is_err());
        assert_eq!(std::fs::read(dir.join("uikeys.txt")).unwrap(), old);
        assert!(!dir.join("uikeys.txt.bak").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_file_without_read_permission_is_an_error_and_is_left_alone() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp("unreadable");
        let d = dir.to_string_lossy().to_string();
        let path = dir.join("uikeys.txt");
        std::fs::write(&path, b"bind a chat\n").unwrap();
        // Write only, so nothing but the check stands in the way of the write.
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o200)).unwrap();
        // Root can read any file, and then there is nothing to test.
        if std::fs::read(&path).is_ok() {
            return;
        }
        assert!(read(&d).is_err());
        assert!(write(&d, "// Written by coilbox\n", Some("")).is_err());
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"bind a chat\n");
    }

    #[test]
    fn a_file_that_changed_since_it_was_read_is_left_alone() {
        let dir = tmp("changed");
        let d = dir.to_string_lossy().to_string();
        let path = dir.join("uikeys.txt");
        std::fs::write(&path, b"bind b newer\n").unwrap();
        // It had other text, or was not there at all, when the page read it.
        for previous in [Some("bind a chat\n"), None] {
            let err = write(&d, "bind c mine\n", previous).err().unwrap();
            assert!(err.contains("has changed"), "{err}");
        }
        assert_eq!(std::fs::read(&path).unwrap(), b"bind b newer\n");
        assert!(!dir.join("uikeys.txt.bak").exists());

        // Nor is one that was deleted since made again.
        std::fs::remove_file(&path).unwrap();
        assert!(write(&d, "bind c mine\n", Some("bind b newer\n")).is_err());
        assert!(!path.exists());
    }

    /// A folder nothing can be made in stands in for a full disk: the new text
    /// goes beside the file first, so a save that fails there changes nothing.
    #[cfg(unix)]
    #[test]
    fn a_save_that_fails_leaves_the_whole_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmp("fails");
        let d = dir.to_string_lossy().to_string();
        let old = "// Written by coilbox\nbind a chat\n";
        std::fs::write(dir.join("uikeys.txt"), old).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o500)).unwrap();
        // Root can write anywhere, and then there is nothing to test.
        let root = std::fs::write(dir.join("probe"), b"").is_ok();
        let res = write(&d, "bind c mine\n", Some(old));
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        if root {
            return;
        }
        assert!(res.is_err());
        assert_eq!(
            std::fs::read_to_string(dir.join("uikeys.txt")).unwrap(),
            old
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_link_stays_a_link_and_the_file_keeps_its_permissions() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tmp("link");
        let config = dir.join("config");
        std::fs::create_dir_all(&config).unwrap();
        let own = dir.join("my-keys.txt");
        std::fs::write(&own, b"bind a chat\n").unwrap();
        std::fs::set_permissions(&own, std::fs::Permissions::from_mode(0o600)).unwrap();
        let link = config.join("uikeys.txt");
        symlink(&own, &link).unwrap();

        let d = config.to_string_lossy().to_string();
        let res = write(&d, "bind c mine\n", Some("bind a chat\n")).unwrap();
        assert!(res.backed_up);
        assert!(link.is_symlink());
        assert_eq!(std::fs::read(&own).unwrap(), b"bind c mine\n");
        let mode = std::fs::metadata(&own).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(
            std::fs::read(config.join("uikeys.txt.bak")).unwrap(),
            b"bind a chat\n"
        );

        // The disk the link leads to is gone. The link is all there is of it.
        std::fs::remove_file(&own).unwrap();
        assert!(read(&d).is_err());
        assert!(write(&d, "bind c mine\n", None).is_err());
        assert!(link.is_symlink());
    }

    #[test]
    fn a_read_only_file_is_left_alone() {
        let dir = tmp("locked");
        let d = dir.to_string_lossy().to_string();
        let path = dir.join("uikeys.txt");
        std::fs::write(&path, b"bind a chat\n").unwrap();
        let open = std::fs::metadata(&path).unwrap().permissions();
        let mut locked = open.clone();
        locked.set_readonly(true);
        std::fs::set_permissions(&path, locked).unwrap();
        let res = write(&d, "bind c mine\n", Some("bind a chat\n"));
        std::fs::set_permissions(&path, open).unwrap();
        assert!(res.is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"bind a chat\n");
    }

    #[test]
    fn first_write_over_a_hand_written_file_keeps_a_backup() {
        let dir = tmp("backup");
        let d = dir.to_string_lossy().to_string();
        std::fs::write(dir.join("uikeys.txt"), b"bind a chat\n").unwrap();

        let first = write(
            &d,
            "// Written by coilbox\nbind b chat\n",
            Some("bind a chat\n"),
        )
        .unwrap();
        assert!(first.backed_up);
        assert_eq!(
            std::fs::read_to_string(dir.join("uikeys.txt.bak")).unwrap(),
            "bind a chat\n"
        );

        // A second write has nothing of the player's left to protect, and must
        // not overwrite the one copy of it that exists.
        let second = write(
            &d,
            "// Written by coilbox\nbind c chat\n",
            Some(&first.text),
        )
        .unwrap();
        assert!(!second.backed_up);
        assert_eq!(
            std::fs::read_to_string(dir.join("uikeys.txt.bak")).unwrap(),
            "bind a chat\n"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("uikeys.txt")).unwrap(),
            "// Written by coilbox\nbind c chat\n"
        );
    }

    #[test]
    fn keymaps_save_list_delete() {
        let dir = tmp("keymaps");
        let store = dir.join("store");
        let root = "/some/content/root";

        assert!(keymaps_list(&store, root).is_empty());

        let saved = keymaps_save(&store, root, "My BAR Keys", r#"{"bindings":[]}"#).unwrap();
        assert_eq!(saved.slug, "my-bar-keys");
        assert_eq!(saved.name, "My BAR Keys");

        let listed = keymaps_list(&store, root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].json, r#"{"bindings":[]}"#);

        // A different root does not see it.
        assert!(keymaps_list(&store, "/other/root").is_empty());

        // Re-saving the same name replaces rather than duplicates.
        keymaps_save(&store, root, "My BAR Keys", r#"{"bindings":[1]}"#).unwrap();
        let listed = keymaps_list(&store, root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].json, r#"{"bindings":[1]}"#);

        keymaps_delete(&store, root, "my-bar-keys").unwrap();
        assert!(keymaps_list(&store, root).is_empty());
    }

    #[test]
    fn keymaps_reject_an_unusable_name() {
        let dir = tmp("badname");
        assert!(keymaps_save(&dir, "/root", "***", "{}").is_err());
    }

    #[test]
    fn write_creates_the_file_when_there_is_none() {
        let dir = tmp("create");
        let res = write(
            dir.to_string_lossy().as_ref(),
            "// Written by coilbox\n",
            None,
        )
        .unwrap();
        assert!(!res.backed_up);
        assert!(dir.join("uikeys.txt").is_file());
        assert!(!dir.join("uikeys.txt.bak").exists());
    }
}
