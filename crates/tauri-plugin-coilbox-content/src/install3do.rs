//! Installing a batch `.3do` -> `.s3o` conversion (issue #2573) into the game
//! it came from (issue #2622).
//!
//! The conversion itself only ever writes to an output folder the user picked,
//! and leaves getting that into an actual game to them. Two steps are not
//! obvious, and getting either wrong produces a game that either silently
//! keeps its old models or crashes on startup:
//!
//! 1. The engine's model loader tries `.3do` before `.s3o` for an
//!    `objectname` with no extension (`CModelLoader::FindModelPath`,
//!    `rts/Rendering/Models/IModelParser.cpp`), so a converted `.s3o` sitting
//!    next to the `.3do` it replaces is never reached. The original has to go.
//! 2. A unit definition that spells `.3do` in its `objectname` (Balanced
//!    Annihilation's `armdrag`/`cordrag`) keeps naming the file that is now
//!    gone, and BA's own gadgets index those unit names unconditionally and
//!    crash on load if the definition is dropped for a missing model.
//!
//! [`install`] does both, in one pass over one already-open `.sdd` game. The
//! original `.3do` is moved aside rather than deleted (issue #2622 point 2
//! asks for something reversible), and every text file it edits gets the same
//! treatment before the edit lands. [`undo`] reverses both by name alone: find
//! every `BACKUP_SUFFIX` file under the game and put it back.
//!
//! A `.sdz`/`.sd7` is one packed file, and there is no sound way to rewrite
//! one of those in place, so [`install`] refuses anything that is not a
//! `.sdd` (issue #2622 point 3). The caller is expected to hide the button
//! for a packed archive, and this check is the backstop.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;

use coilbox_gamebackup::key;
use coilbox_springlua::refuse_way_out;

/// What a backup file this feature wrote is named after the file it holds a
/// copy of. Distinct from a plain `.bak` so [`undo`] only ever restores what
/// an install here actually touched, never a stray backup a user's own editor
/// left beside a file it happens to share a folder with.
const BACKUP_SUFFIX: &str = ".coilbox-3do-backup";

/// The one folder a converted game's models land under, matching
/// `coilbox_unitsync_worker::unitmodel::MODEL_DIR`. Not shared as a crate
/// dependency: this plugin has no other reason to depend on the unitsync
/// worker, and the two only need to agree on one folder name.
const MODEL_DIR: &str = "objects3d";

/// One installed conversion.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallOutcome {
    /// How many files were copied from the conversion's output into the game.
    pub files_copied: usize,
    /// Original `.3do` files moved aside so their `.s3o` replacement is
    /// reachable, as the path inside the game they were found at.
    pub originals_moved_aside: Vec<String>,
    /// Models already installed by an earlier run: their backup already
    /// existed, so nothing further was done for them. Not an error, and not
    /// re-backed-up, so a first install's backup is never overwritten by a
    /// second run's already-patched state.
    pub already_installed: Vec<String>,
    /// A converted model whose original `.3do` could not be found in the
    /// game, named so the report says why one fewer model than expected got
    /// moved aside rather than staying silent about it.
    pub missing_original: Vec<String>,
    /// Unit definitions that named a converted model's `.3do` extension
    /// directly and had it stripped, as the path inside the game.
    pub unit_defs_patched: Vec<String>,
}

/// One undo.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UndoOutcome {
    /// Every file [`install`] touched, restored from its backup, as the path
    /// inside the game.
    pub restored: Vec<String>,
}

/// `game_dir` must be a `.sdd`: a `.sdz`/`.sd7` is one file, and there is no
/// sound way to rewrite one of those in place (issue #2622 point 3).
fn require_sdd(game_dir: &Path) -> Result<(), String> {
    if !coilbox_gamebackup::is_sdd(game_dir) {
        return Err(
            "only a .sdd game can be installed into directly. A packed .sdz or .sd7 is one \
             file, so copy the converted output over the game and remove the original .3do \
             files yourself, or extract the game to a .sdd first."
                .to_string(),
        );
    }
    Ok(())
}

/// `game_dir`'s immediate parent must be a content root's `games/`, the same
/// restriction `archives::classify` puts on deleting an archive. This plugin
/// already only ever hands this function a path it scanned as a game, but the
/// check is cheap and this feature can rewrite many files, so it is worth
/// having its own backstop rather than trusting the caller alone.
fn require_in_games_dir(game_dir: &Path) -> Result<(), String> {
    if !coilbox_gamebackup::in_games_dir(game_dir) {
        return Err(
            "only a game in a content root's games folder can be installed into".to_string(),
        );
    }
    Ok(())
}

/// Every model the conversion wrote, as the path (forward slashes, original
/// case) under `objects3d/` it will occupy in the game, without extension.
fn model_stems(out_dir: &Path) -> Result<Vec<String>, String> {
    let root = out_dir.join(MODEL_DIR);
    if !root.is_dir() {
        return Err(format!(
            "{} has no {MODEL_DIR}/ folder, run a conversion into it first",
            out_dir.display()
        ));
    }
    let mut files = Vec::new();
    collect_files(&root, Path::new(""), &mut files)?;
    let mut out: Vec<String> = files
        .iter()
        .filter(|rel| {
            rel.extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("s3o"))
        })
        .map(|rel| key(&rel.with_extension("")))
        .collect();
    out.sort();
    if out.is_empty() {
        return Err(format!(
            "{} has no converted .s3o models to install",
            out_dir.display()
        ));
    }
    Ok(out)
}

/// Every file under `src` in the folder `rel` of it, by its path from `src`. A
/// linked folder is not gone into.
fn collect_files(src: &Path, rel: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let at = src.join(rel);
    let entries =
        std::fs::read_dir(&at).map_err(|e| format!("could not read {}: {e}", at.display()))?;
    for entry in entries {
        let entry =
            entry.map_err(|e| format!("could not read an entry under {}: {e}", at.display()))?;
        let path = entry.path();
        let child = rel.join(entry.file_name());
        if !path.is_dir() {
            out.push(child);
        } else if !path.is_symlink() {
            collect_files(src, &child, out)?;
        }
    }
    Ok(())
}

/// Copy each of `files` from `src` into the same place in `dst`.
fn copy_files(src: &Path, dst: &Path, files: &[PathBuf]) -> Result<(), String> {
    for rel in files {
        let (from, to) = (src.join(rel), dst.join(rel));
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
        }
        std::fs::copy(&from, &to).map_err(|e| format!("could not copy {}: {e}", from.display()))?;
    }
    Ok(())
}

/// Where a backup of `path` goes.
fn backup_path(path: &Path) -> PathBuf {
    coilbox_gamebackup::with_suffix(path, BACKUP_SUFFIX)
}

/// Where a converted `stem`'s original `.3do` would sit in the game, in the
/// exact case the archive listing gave it. A path this builds may or may not
/// exist: it is also how [`install`] recognises a model it already moved
/// aside, by checking for a backup at this same name, before the file it
/// would otherwise look for is even gone.
///
/// `None` for a stem that leads out of `objects3d/`. A file's name can hold a
/// backslash on macOS and Linux, and [`key`] reads one as a separator.
fn expected_original(game_dir: &Path, stem: &str) -> Option<PathBuf> {
    if coilbox_3do_convert::leads_out(stem) {
        return None;
    }
    let mut path = game_dir.join(MODEL_DIR);
    for segment in stem.split('/') {
        path.push(segment);
    }
    path.set_extension("3do");
    Some(path)
}

/// The original `.3do` a converted `stem` replaces, if the game still has it.
/// Tries [`expected_original`]'s exact case first, since that is what
/// `out_member` (`coilbox_unitsync_worker::convert3do`) preserves, then falls
/// back to a case-insensitive match in the same folder for a game whose file
/// happens to differ.
fn resolve_original(game_dir: &Path, stem: &str) -> Option<PathBuf> {
    find_file(&expected_original(game_dir, stem)?)
}

/// The file at `path`, or one in the same folder whose name differs from it
/// only in capitals.
fn find_file(path: &Path) -> Option<PathBuf> {
    if path.is_file() {
        return Some(path.to_path_buf());
    }
    let parent = path.parent()?;
    let wanted = path.file_name()?.to_string_lossy().to_ascii_lowercase();
    std::fs::read_dir(parent).ok()?.flatten().find_map(|entry| {
        let candidate = entry.path();
        let matches = candidate.is_file()
            && candidate
                .file_name()
                .map(|n| n.to_string_lossy().to_ascii_lowercase() == wanted)
                .unwrap_or(false);
        matches.then_some(candidate)
    })
}

/// Every `.lua` and `.fbi` file under `root`. Balanced Annihilation and most
/// Recoil-era games write unit definitions as Lua tables. XTA and Basically
/// OTA still write them in Total Annihilation's `.fbi` format (issue #2630).
///
/// A linked folder is not gone into. One in the game is found under its real
/// name. One under `units/` that leads out of the game is refused, because a
/// definition there could go on naming a model that is no longer there.
fn def_files_under(root: &Path) -> Result<Vec<PathBuf>, String> {
    let (mut out, mut linked) = (Vec::new(), Vec::new());
    walk_defs(root, &mut out, &mut linked);
    let in_units = |path: &&PathBuf| {
        path.strip_prefix(root)
            .ok()
            .and_then(|rel| rel.iter().next())
            .is_some_and(|top| top.eq_ignore_ascii_case("units"))
    };
    for path in linked.iter().filter(in_units) {
        refuse_way_out(root, path)?;
    }
    Ok(out)
}

fn walk_defs(at: &Path, out: &mut Vec<PathBuf>, linked: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(at) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if path.is_symlink() {
                linked.push(path);
            } else {
                walk_defs(&path, out, linked);
            }
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("lua") || is_fbi_ext(e))
        {
            out.push(path);
        }
    }
}

fn is_fbi_ext(ext: &str) -> bool {
    ext.eq_ignore_ascii_case("fbi")
}

/// [`patch_objectnames`] for an `.fbi` file's bytes (issue #2630), where the
/// field is an unquoted `Objectname=ARMDRAG.3do` in its `[UNITINFO]`
/// section. Goes through `coilbox_tdf`, which reads the file as the engine
/// does and refuses to change anything but that one value. A file that is not
/// UTF-8 is written back in the bytes it came in.
fn patch_fbi_objectname(bytes: &[u8], stems: &BTreeSet<String>) -> Option<Vec<u8>> {
    let (text, encoding) = coilbox_tdf::decode(bytes);
    let path = ["UNITINFO", "objectname"];
    let doc = coilbox_tdf::parse(&text).ok()?;
    let value = doc.lookup(&path).ok()??.value.trim().to_string();
    if value.len() < 4 || !value[value.len() - 4..].eq_ignore_ascii_case(".3do") {
        return None;
    }
    let base = &value[..value.len() - 4];
    if !stems.contains(&base.replace('\\', "/").to_ascii_lowercase()) {
        return None;
    }
    let change = coilbox_tdf::set(&text, &path, base).ok()?;
    encoding.encode(&change.text)
}

/// Rewrite the first `objectname` field on `line` in place, if it names a
/// converted model's `.3do` extension directly, and the extension is why the
/// model would still fail to load (issue #2622 point 2). `stems` holds every
/// model the conversion wrote, lower-cased with forward slashes.
///
/// Hand-rolled rather than a `regex` dependency: the shape is one quoted
/// value after one key on one line, which is what every unit definition in
/// the games this was checked against (`objectname = "ARMDRAG.3do",`) does,
/// and matching four characters at the end of a quoted string does not need a
/// general pattern language.
fn patch_line(line: &str, stems: &BTreeSet<String>) -> Option<String> {
    let lower = line.to_ascii_lowercase();
    let key_at = lower.find("objectname")?;
    let after_key_lower = &lower[key_at + "objectname".len()..];
    let eq_at = key_at + "objectname".len() + after_key_lower.find('=')?;
    let after_eq = &line[eq_at + 1..];
    let quote_rel = after_eq.find(|c: char| !c.is_whitespace())?;
    let quote = after_eq[quote_rel..].chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let value_rel_start = quote_rel + quote.len_utf8();
    let after_quote = &after_eq[value_rel_start..];
    let value_len = after_quote.find(quote)?;
    let value = &after_quote[..value_len];
    if value.len() < 4 || !value[value.len() - 4..].eq_ignore_ascii_case(".3do") {
        return None;
    }
    let base = &value[..value.len() - 4];
    let normalized = base.replace('\\', "/").to_ascii_lowercase();
    if !stems.contains(&normalized) {
        return None;
    }
    let value_abs_start = eq_at + 1 + value_rel_start;
    let value_abs_end = value_abs_start + value.len();
    Some(format!(
        "{}{}{}",
        &line[..value_abs_start],
        base,
        &line[value_abs_end..]
    ))
}

/// Rewrite every line of `text` that [`patch_line`] would change, or `None`
/// when nothing on any line named a converted model's `.3do` extension.
fn patch_objectnames(text: &str, stems: &BTreeSet<String>) -> Option<String> {
    let mut changed = false;
    let mut out = String::with_capacity(text.len());
    for line in text.split_inclusive('\n') {
        match patch_line(line, stems) {
            Some(patched) => {
                changed = true;
                out.push_str(&patched);
            }
            None => out.push_str(line),
        }
    }
    changed.then_some(out)
}

/// Each unit definition in the game that names a converted model's `.3do`
/// extension, with what it is to hold instead. Refused when a link leads one of
/// them, or its backup, out of the game.
fn patched_defs(
    game_dir: &Path,
    stems: &BTreeSet<String>,
) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    let mut out = Vec::new();
    for path in def_files_under(game_dir)? {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        let fbi = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(is_fbi_ext);
        let patched = if fbi {
            patch_fbi_objectname(&bytes, stems)
        } else {
            std::str::from_utf8(&bytes)
                .ok()
                .and_then(|text| patch_objectnames(text, stems))
                .map(String::into_bytes)
        };
        if let Some(patched) = patched {
            refuse_way_out(game_dir, &path)?;
            refuse_way_out(game_dir, &backup_path(&path))?;
            out.push((path, patched));
        }
    }
    Ok(out)
}

/// Install a batch `.3do` conversion's output (from `out_dir`) into the game
/// at `game_dir`: copy the converted models and sheets in, move aside every
/// original `.3do` they replace, and strip the extension from any unit
/// definition that names one directly.
///
/// Safe to run again: a model or file already backed up by an earlier run is
/// left alone rather than re-processed, so a second install can never
/// overwrite the backup with already-patched state.
///
/// Refused before anything is changed when a link leads any of the files out of
/// the game.
pub fn install(game_dir: &Path, out_dir: &Path) -> Result<InstallOutcome, String> {
    require_sdd(game_dir)?;
    require_in_games_dir(game_dir)?;
    let stems = model_stems(out_dir)?;

    let stems_lower: BTreeSet<String> = stems.iter().map(|s| s.to_ascii_lowercase()).collect();
    let mut files = Vec::new();
    collect_files(out_dir, Path::new(""), &mut files)?;

    for rel in &files {
        refuse_way_out(game_dir, &game_dir.join(rel))?;
    }
    for stem in &stems {
        let named = [
            expected_original(game_dir, stem),
            resolve_original(game_dir, stem),
        ];
        for path in named.iter().flatten() {
            refuse_way_out(game_dir, path)?;
            refuse_way_out(game_dir, &backup_path(path))?;
        }
    }
    patched_defs(game_dir, &stems_lower)?;

    copy_files(out_dir, game_dir, &files)?;
    let files_copied = files.len();

    let mut originals_moved_aside = Vec::new();
    let mut already_installed = Vec::new();
    let mut missing_original = Vec::new();
    for stem in &stems {
        // Checked before looking for the file itself: once a model has been
        // moved aside, `expected_original` no longer exists to find, and the
        // backup at this name is the only trace an earlier install left.
        let expected = expected_original(game_dir, stem);
        let has_backup = |path: &PathBuf| backup_path(path).is_file();
        let original = match &expected {
            Some(path) if has_backup(path) => expected.clone(),
            _ => resolve_original(game_dir, stem),
        };
        match original {
            Some(path) if has_backup(&path) => already_installed.push(stem.clone()),
            Some(path) => {
                let backup = backup_path(&path);
                std::fs::rename(&path, &backup)
                    .map_err(|e| format!("could not move {} aside: {e}", path.display()))?;
                if let Ok(rel) = path.strip_prefix(game_dir) {
                    originals_moved_aside.push(key(rel));
                }
            }
            // The backup is spelled as the original was, which need not be how
            // `expected_original` spells it.
            None if expected.is_some_and(|path| find_file(&backup_path(&path)).is_some()) => {
                already_installed.push(stem.clone())
            }
            None => missing_original.push(format!("{MODEL_DIR}/{stem}.3do")),
        }
    }

    let mut unit_defs_patched = Vec::new();
    for (path, patched) in patched_defs(game_dir, &stems_lower)? {
        let backup = backup_path(&path);
        if !backup.exists() {
            std::fs::copy(&path, &backup)
                .map_err(|e| format!("could not back up {}: {e}", path.display()))?;
        }
        std::fs::write(&path, patched)
            .map_err(|e| format!("could not write {}: {e}", path.display()))?;
        if let Ok(rel) = path.strip_prefix(game_dir) {
            unit_defs_patched.push(key(rel));
        }
    }

    // The unitsync worker and the engine's own archive cache both key a loose
    // game on its folder's own mtime (issue #2637), which copying files in or
    // moving/patching them never moves on its own.
    if files_copied > 0 || !originals_moved_aside.is_empty() || !unit_defs_patched.is_empty() {
        coilbox_gamebackup::touch(game_dir);
    }

    Ok(InstallOutcome {
        files_copied,
        originals_moved_aside,
        already_installed,
        missing_original,
        unit_defs_patched,
    })
}

/// How many files an earlier [`install`] into `game_dir` left a backup for,
/// which is exactly what [`undo`] would restore. Used to decide whether to
/// offer an undo at all, independent of whatever the current session's
/// install report says: the backups outlive the drawer that wrote them.
pub fn status(game_dir: &Path) -> usize {
    if !game_dir.is_dir() {
        return 0;
    }
    coilbox_gamebackup::collect(game_dir, BACKUP_SUFFIX).len()
}

/// How many converted sheets in `game_dir` were written before #4174, when a
/// conversion counted a sheet's rows from the bottom and every model drew from
/// the wrong part of it (#4196). Each is one faction's `.json` record under
/// `unittextures/3do/`. A record that cannot be read is not counted.
pub fn old_sheets(game_dir: &Path) -> usize {
    let dir = game_dir
        .join("unittextures")
        .join(coilbox_3do_convert::SHEET_DIR);
    let Ok(entries) = std::fs::read_dir(dir) else {
        return 0;
    };
    entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("json"))
        })
        .filter_map(|p| std::fs::read(p).ok())
        .filter_map(|bytes| coilbox_3do_convert::Sheet::read(&bytes).ok())
        .filter(coilbox_3do_convert::Sheet::is_pre_top_rows)
        .count()
}

/// Reverse every [`install`] into `game_dir`: for every backup file found,
/// remove whatever currently sits at the original name and put the backup
/// back under it.
///
/// This never touches the `.s3o`/atlas files an install copied in. The
/// restored `.3do` wins them back on its own (issue #2622 point 1's own
/// rule, run in reverse), so leaving them in place is harmless rather than
/// something undo also has to track and remove.
pub fn undo(game_dir: &Path) -> Result<UndoOutcome, String> {
    require_sdd(game_dir)?;
    let backups = coilbox_gamebackup::collect(game_dir, BACKUP_SUFFIX);

    let mut restored = Vec::new();
    for backup in backups {
        let Some(original) = coilbox_gamebackup::without_suffix(&backup, BACKUP_SUFFIX) else {
            continue;
        };
        if original.exists() {
            std::fs::remove_file(&original)
                .map_err(|e| format!("could not remove {}: {e}", original.display()))?;
        }
        std::fs::rename(&backup, &original)
            .map_err(|e| format!("could not restore {}: {e}", original.display()))?;
        if let Ok(rel) = original.strip_prefix(game_dir) {
            restored.push(key(rel));
        }
    }
    // Undo puts old content back on disk, which is exactly what a stale
    // unitsync read would otherwise keep answering with (issue #2637).
    if !restored.is_empty() {
        coilbox_gamebackup::touch(game_dir);
    }
    Ok(UndoOutcome { restored })
}

/// `content_install_3do_conversion`: install a batch conversion's output
/// (`outDir`) into the `.sdd` game it came from (`gameDir`).
#[tauri::command]
pub(crate) async fn content_install_3do_conversion(game_dir: String, out_dir: String) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&game_dir)) {
        return CliResult::err(e);
    }
    let (g, o) = (PathBuf::from(game_dir), PathBuf::from(out_dir));
    match tauri::async_runtime::spawn_blocking(move || install(&g, &o)).await {
        Ok(Ok(outcome)) => CliResult::ok(json!(outcome)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("install task failed: {e}")),
    }
}

/// `content_undo_3do_install`: reverse every change an earlier
/// `content_install_3do_conversion` made under `gameDir`.
#[tauri::command]
pub(crate) async fn content_undo_3do_install(game_dir: String) -> CliResult {
    if let Err(e) = coilbox_portable::refuse_read_only(Path::new(&game_dir)) {
        return CliResult::err(e);
    }
    let g = PathBuf::from(game_dir);
    match tauri::async_runtime::spawn_blocking(move || undo(&g)).await {
        Ok(Ok(outcome)) => CliResult::ok(json!(outcome)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("undo task failed: {e}")),
    }
}

/// `content_3do_install_status`: how many backups an earlier install left
/// under `gameDir`, so the frontend can offer undo even in a freshly opened
/// drawer that never ran the install itself this session. Also how many
/// converted sheets there were written before #4174 (`oldSheets`).
#[tauri::command]
pub(crate) async fn content_3do_install_status(game_dir: String) -> CliResult {
    let g = PathBuf::from(game_dir);
    match tauri::async_runtime::spawn_blocking(move || (status(&g), old_sheets(&g))).await {
        Ok((backups, old_sheets)) => {
            CliResult::ok(json!({ "backups": backups, "oldSheets": old_sheets }))
        }
        Err(e) => CliResult::err(format!("install status task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("cbx-install3do-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    /// A minimal game: two 3do models (one plain, one an armdrag-shaped unit
    /// that spells the extension in its objectname) and their unit
    /// definitions, plus a converted output for both.
    fn fixture(tag: &str) -> (PathBuf, PathBuf) {
        let root = tmp(tag);
        let game = root.join("games").join("ba.sdd");
        write(&game.join("objects3d/armcom.3do"), "3do bytes");
        write(&game.join("objects3d/armdrag.3do"), "3do bytes");
        write(
            &game.join("units/armcom.lua"),
            "return {\n armcom = {\n  objectname = \"ARMCOM\",\n },\n}\n",
        );
        write(
            &game.join("units/armdrag.lua"),
            "return {\n armdrag = {\n  objectname = \"ARMDRAG.3do\",\n },\n}\n",
        );

        let out = root.join("out");
        write(&out.join("objects3d/armcom.s3o"), "s3o bytes");
        write(&out.join("objects3d/armdrag.s3o"), "s3o bytes");
        write(&out.join("unittextures/3do/objects3d.png"), "png bytes");
        (game, out)
    }

    #[test]
    fn install_moves_originals_aside_and_copies_the_conversion_in() {
        let (game, out) = fixture("basic");

        let outcome = install(&game, &out).expect("install");

        assert_eq!(outcome.files_copied, 3);
        assert!(game.join("objects3d/armcom.s3o").is_file());
        assert!(game.join("unittextures/3do/objects3d.png").is_file());
        assert!(!game.join("objects3d/armcom.3do").exists());
        assert!(game
            .join("objects3d/armcom.3do.coilbox-3do-backup")
            .is_file());
        assert_eq!(
            std::fs::read_to_string(game.join("objects3d/armcom.3do.coilbox-3do-backup")).unwrap(),
            "3do bytes"
        );
        assert_eq!(
            outcome.originals_moved_aside,
            vec![
                "objects3d/armcom.3do".to_string(),
                "objects3d/armdrag.3do".to_string()
            ]
        );
        assert!(outcome.missing_original.is_empty());
    }

    /// The one concrete case the issue is written around: Balanced
    /// Annihilation's `armdrag`/`cordrag` name their model with the extension,
    /// and that has to come off or the unit definition still points at a
    /// model that is now gone.
    #[test]
    fn strips_the_extension_from_a_unit_definition_that_spells_it() {
        let (game, out) = fixture("armdrag");

        let outcome = install(&game, &out).expect("install");

        assert_eq!(outcome.unit_defs_patched, vec!["units/armdrag.lua"]);
        let patched = std::fs::read_to_string(game.join("units/armdrag.lua")).unwrap();
        assert!(patched.contains("objectname = \"ARMDRAG\","));
        assert!(!patched.contains(".3do"));
        // The plain unit's definition, which never named an extension, is
        // untouched.
        let untouched = std::fs::read_to_string(game.join("units/armcom.lua")).unwrap();
        assert_eq!(
            untouched,
            "return {\n armcom = {\n  objectname = \"ARMCOM\",\n },\n}\n"
        );
    }

    /// Issue #2630. The same case in Total Annihilation's `.fbi` format, with
    /// its Windows line endings, which only the one value changes.
    #[test]
    fn strips_the_extension_from_an_fbi_unit_definition_and_undo_puts_it_back() {
        let (game, out) = fixture("fbi");
        std::fs::remove_file(game.join("units/armdrag.lua")).unwrap();
        let before = "[UNITINFO]\r\n{\r\n\tUnitname=ARMDRAG;\r\n\tObjectname=ARMDRAG.3do;\r\n\tMaxDamage=2000;\r\n}\r\n";
        write(&game.join("units/ARMDRAG.FBI"), before);

        let outcome = install(&game, &out).expect("install");

        assert_eq!(outcome.unit_defs_patched, vec!["units/ARMDRAG.FBI"]);
        assert_eq!(
            std::fs::read_to_string(game.join("units/ARMDRAG.FBI")).unwrap(),
            before.replacen("Objectname=ARMDRAG.3do;", "Objectname=ARMDRAG;", 1)
        );

        undo(&game).expect("undo");
        assert_eq!(
            std::fs::read_to_string(game.join("units/ARMDRAG.FBI")).unwrap(),
            before
        );
    }

    #[test]
    fn a_second_install_does_not_reprocess_what_the_first_already_moved() {
        let (game, out) = fixture("idempotent");
        install(&game, &out).expect("first install");

        let outcome = install(&game, &out).expect("second install");

        assert_eq!(
            outcome.already_installed,
            vec!["armcom".to_string(), "armdrag".to_string()]
        );
        assert!(outcome.originals_moved_aside.is_empty());
        // The unit def has no `.3do` left to find, so nothing is patched
        // again and the existing backup is not touched a second time.
        assert!(outcome.unit_defs_patched.is_empty());
    }

    #[test]
    fn a_second_install_knows_a_model_whose_extension_was_in_capitals() {
        let root = tmp("capitals");
        let game = root.join("games").join("ba.sdd");
        write(&game.join("objects3d/ARMCOM.3DO"), "3do bytes");
        let out = root.join("out");
        write(&out.join("objects3d/ARMCOM.s3o"), "s3o bytes");
        let first = install(&game, &out).expect("first install");
        assert_eq!(first.originals_moved_aside.len(), 1);

        let outcome = install(&game, &out).expect("second install");

        assert_eq!(outcome.already_installed, ["ARMCOM"]);
        assert!(outcome.missing_original.is_empty());

        // The game's own file is back, as after an update. The backup stays.
        write(&game.join("objects3d/ARMCOM.3DO"), "newer bytes");
        let outcome = install(&game, &out).expect("third install");
        assert_eq!(outcome.already_installed, ["ARMCOM"]);
        undo(&game).expect("undo");
        assert_eq!(
            std::fs::read_to_string(game.join("objects3d/ARMCOM.3DO")).unwrap(),
            "3do bytes"
        );
    }

    /// Two models whose names differ only in capitals are two files on a disk
    /// that tells case apart, and one on a disk that does not.
    #[test]
    fn models_named_alike_but_for_capitals_are_each_moved_aside() {
        let root = tmp("twins");
        let game = root.join("games").join("ba.sdd");
        let out = root.join("out");
        for name in ["ARM", "arm"] {
            write(&game.join(format!("objects3d/{name}.3do")), name);
            write(&out.join(format!("objects3d/{name}.s3o")), "s3o bytes");
        }
        let models = model_stems(&out).unwrap();

        let outcome = install(&game, &out).expect("install");

        assert_eq!(outcome.originals_moved_aside.len(), models.len());
        assert_eq!(install(&game, &out).unwrap().already_installed, models);
    }

    #[test]
    fn undo_restores_the_original_model_and_the_original_unit_definition() {
        let (game, out) = fixture("undo");
        let before_def = std::fs::read_to_string(game.join("units/armdrag.lua")).unwrap();
        install(&game, &out).expect("install");

        let outcome = undo(&game).expect("undo");

        assert_eq!(outcome.restored.len(), 3, "{:?}", outcome.restored);
        assert_eq!(
            std::fs::read_to_string(game.join("objects3d/armcom.3do")).unwrap(),
            "3do bytes"
        );
        assert_eq!(
            std::fs::read_to_string(game.join("units/armdrag.lua")).unwrap(),
            before_def
        );
        // The converted files stay: harmless, since a restored .3do wins
        // over them again on its own.
        assert!(game.join("objects3d/armcom.s3o").is_file());
        assert_eq!(status(&game), 0);
    }

    #[test]
    fn an_original_is_looked_for_only_under_objects3d() {
        let game = Path::new("/games/ba.sdd");
        assert_eq!(
            expected_original(game, "arm/mech"),
            Some(game.join("objects3d/arm/mech.3do"))
        );
        for stem in ["../beside", "arm/../../beside", "D:/beside"] {
            assert_eq!(expected_original(game, stem), None, "{stem}");
        }
    }

    #[test]
    fn refuses_a_packed_archive() {
        let root = tmp("packed");
        let sdz = root.join("games").join("ba.sdz");
        write(&sdz, "not really a zip");
        let out = root.join("out");
        write(&out.join("objects3d/armcom.s3o"), "s3o bytes");

        assert!(install(&sdz, &out).is_err());
    }

    #[test]
    fn refuses_a_game_outside_a_content_roots_games_folder() {
        let root = tmp("outside");
        let game = root.join("elsewhere").join("ba.sdd");
        std::fs::create_dir_all(&game).unwrap();
        let out = root.join("out");
        write(&out.join("objects3d/armcom.s3o"), "s3o bytes");

        assert!(install(&game, &out).is_err());
    }

    #[test]
    fn refuses_an_output_folder_with_nothing_converted() {
        let root = tmp("empty-out");
        let game = root.join("games").join("ba.sdd");
        std::fs::create_dir_all(&game).unwrap();
        let out = root.join("out");
        std::fs::create_dir_all(&out).unwrap();

        assert!(install(&game, &out).is_err());
    }

    #[test]
    fn status_counts_backups_left_by_an_earlier_session() {
        let (game, out) = fixture("status");
        assert_eq!(status(&game), 0);
        install(&game, &out).expect("install");
        assert_eq!(status(&game), 3);
    }

    #[test]
    fn counts_only_sheets_recorded_before_the_row_fix() {
        let game = tmp("old-sheets").join("games").join("ba.sdd");
        assert_eq!(old_sheets(&game), 0, "no folder, no sheets");

        let record = |version: u32| {
            format!(
                r#"{{"kind":"coilbox-3do-atlas","version":{version},"image":"a.png","side":64,"border":1,"tiles":[]}}"#
            )
        };
        write(&game.join("unittextures/3do/old.json"), &record(1));
        write(
            &game.join("unittextures/3do/new.json"),
            &record(coilbox_3do_convert::SHEET_VERSION),
        );
        write(&game.join("unittextures/3do/notes.json"), "{}");
        write(&game.join("unittextures/3do/old.png"), "not json");

        assert_eq!(old_sheets(&game), 1);
    }

    /// Set `path`'s mtime a day in the past, so a later touch to now has
    /// something older to move away from regardless of filesystem
    /// resolution.
    fn backdate(path: &Path) {
        let day_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(86_400);
        std::fs::set_times(path, std::fs::FileTimes::new().set_modified(day_ago)).unwrap();
    }

    fn mtime(path: &Path) -> std::time::SystemTime {
        std::fs::metadata(path).unwrap().modified().unwrap()
    }

    #[test]
    fn an_install_bumps_the_games_own_mtime_so_a_stale_scan_notices() {
        let (game, out) = fixture("mtime-install");
        backdate(&game);
        let before = mtime(&game);

        install(&game, &out).expect("install");

        assert_ne!(
            mtime(&game),
            before,
            "an install changed files under the game, so the game folder's \
             own mtime must move or the unitsync cache keeps answering with \
             the old content"
        );
    }

    #[test]
    fn an_undo_with_nothing_to_restore_leaves_the_games_mtime_alone() {
        let (game, _out) = fixture("mtime-undo-noop");
        backdate(&game);
        let before = mtime(&game);

        let outcome = undo(&game).expect("undo");

        assert!(outcome.restored.is_empty());
        assert_eq!(mtime(&game), before);
    }

    #[test]
    fn undo_bumps_the_games_own_mtime() {
        let (game, out) = fixture("mtime-undo");
        install(&game, &out).expect("install");
        backdate(&game);
        let before = mtime(&game);

        undo(&game).expect("undo");

        assert_ne!(
            mtime(&game),
            before,
            "undo put the old content back, which is as much a content \
             change as the install was"
        );
    }

    /// Every file and link under `at`, with what each file holds.
    #[cfg(unix)]
    fn listing(at: &Path) -> Vec<(PathBuf, Option<Vec<u8>>)> {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(at).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() && !path.is_symlink() {
                out.extend(listing(&path));
                out.push((path, None));
            } else {
                let bytes = std::fs::read(&path).ok();
                out.push((path, bytes));
            }
        }
        out.sort();
        out
    }

    #[cfg(unix)]
    #[test]
    fn a_conversion_is_installed_in_the_game_only() {
        for (i, name) in [
            "objects3d",
            "unittextures",
            "unittextures/3do",
            "objects3d/armcom.s3o",
            "objects3d/armcom.3do",
            "units/armdrag.lua",
            "units",
            "units/more",
        ]
        .into_iter()
        .enumerate()
        {
            let (game, out) = fixture(&format!("links-{i}"));
            let shared = game.parent().unwrap().join("shared");
            let at = game.join(name);
            // What the game has there is in the shared folder instead.
            let to = shared.join(name);
            std::fs::create_dir_all(to.parent().unwrap()).unwrap();
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            if at.exists() {
                std::fs::rename(&at, &to).unwrap();
            } else if name.ends_with(".s3o") {
                write(&to, "shared");
            } else {
                std::fs::create_dir_all(&to).unwrap();
            }
            std::os::unix::fs::symlink(&to, &at).unwrap();
            let before = (listing(&game), listing(&shared));

            let said = install(&game, &out).expect_err(name);

            assert!(said.contains("out of the game's folder"), "{name}: {said}");
            assert!(said.contains(name), "{name}: {said}");
            assert_eq!((listing(&game), listing(&shared)), before, "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_conversion_goes_through_links_in_the_game_and_ends() {
        use std::os::unix::fs::symlink;
        let (game, out) = fixture("inner-links");
        std::fs::rename(game.join("objects3d"), game.join("models")).unwrap();
        symlink("models", game.join("objects3d")).unwrap();
        // A folder to skip, and two links that lead round in a circle.
        let shared = game.parent().unwrap().join("shared");
        write(&shared.join("a.lua"), "objectname = \"ARMDRAG.3do\"");
        symlink(&shared, game.join("docs")).unwrap();
        for at in [&game, &out] {
            symlink(".", at.join("objects3d/up")).unwrap();
            symlink("..", at.join("objects3d/top")).unwrap();
        }
        let linked = game.parent().unwrap().join("linked.sdd");
        symlink(&game, &linked).unwrap();

        let outcome = install(&linked, &out).expect("install");

        assert_eq!(outcome.files_copied, 3);
        assert_eq!(outcome.unit_defs_patched, ["units/armdrag.lua"]);
        assert_eq!(outcome.originals_moved_aside.len(), 2);
        assert!(game.join("models/armcom.s3o").is_file());
        assert_eq!(status(&linked), 3);
        assert_eq!(undo(&linked).expect("undo").restored.len(), 3);
        assert!(game.join("models/armcom.3do").is_file());
        assert!(std::fs::read_to_string(shared.join("a.lua"))
            .unwrap()
            .contains(".3do"));
    }
}
