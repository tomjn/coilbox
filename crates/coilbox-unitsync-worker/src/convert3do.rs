//! `--convert-3do` mode: turn every `.3do` in a game into an `.s3o`, in one
//! mount, with one shared texture per model folder (issue #2573).
//!
//! Coilbox could already convert one model at a time, and gave that model a
//! sheet of its own. A Total Annihilation era game is hundreds of models, and
//! nobody is going to open them one at a time. A per model sheet is also the
//! wrong shape for a game even if they did: the engine binds one texture per
//! model, so 720 models with 720 sheets is 720 texture binds where one would
//! do.
//!
//! So the unit of work here is a folder rather than a model. Every `.3do`
//! directly or indirectly under one subfolder of `objects3d/` shares one sheet,
//! and the models at the top level share one more. That is how these games
//! group a faction, and the grouping is the whole point: one atlas per faction
//! is what the engine wants.
//!
//! ## What it writes
//!
//! An overlay shaped like a game, so the output can be dropped over one or into
//! an `.sdd` and simply work:
//!
//! ```text
//! objects3d/armcom.s3o            each model under its source name
//! objects3d/arm/somemech.s3o
//! unittextures/3do/objects3d.png  the sheet the top level models share
//! unittextures/3do/objects3d.json where every tile on it landed
//! unittextures/3do/objects3d-arm.png
//! unittextures/3do/objects3d-arm.json
//! ```
//!
//! The sheet goes under `unittextures/` rather than beside the models because
//! that is the only place an `.s3o`'s texture name resolves: `S3OParser`
//! prepends `unittextures/` and nothing else. A sheet written beside the models
//! would be a sheet no engine could find.
//!
//! ## Running it twice
//!
//! An `.s3o` stores coordinates, not tile names, so repacking a sheet moves
//! every tile out from under every model already written against it. A second
//! run therefore reads the sidecar the first one wrote and reuses those
//! rectangles whenever the sheet already holds every tile this run needs. Only
//! a run that needs a tile the old sheet has not got repacks, and then it
//! rewrites every model in the group.
//!
//! ## What it does not do
//!
//! No second texture. The engine reads that one's red as self illumination, its
//! green as reflectivity and its alpha as whether a pixel is drawn at all, and
//! a `.3do` carries none of the three. See `coilbox_3do_convert::to_s3o`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::ffi::Unitsync;
use crate::unitmodel::{
    find_with_ext, teamtex_in, MODEL_DIR, MODEL_READ_CAP, PALETTE_FILE, PALETTE_READ_CAP,
    TATEX_DIR, TEXTURE_READ_CAP,
};

/// Where the sheets go inside the output, under `unittextures/` so an `.s3o`'s
/// texture name resolves to them. Shared with `coilbox_3do_convert`, whose
/// [`Sheet`](coilbox_3do_convert::Sheet) record a single model import (issue
/// #2623) reads back from this same folder to reuse a sheet this run wrote.
use coilbox_3do_convert::SHEET_DIR;

/// One converted game.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Convert3doOutput {
    /// Where everything was written.
    pub out_dir: String,
    /// One per model folder, in the order they were converted.
    pub groups: Vec<Group>,
    /// Models the reader refused, by archive member, with what it said. Kept
    /// apart from the models that did not fit on a sheet, because they are not
    /// the same problem: this one is a file coilbox cannot read, and that one is
    /// a file it read fine and had nowhere to paint.
    pub unreadable: BTreeMap<String, String>,
    /// Every `.3do` found under `objects3d/`, less those left for the game's
    /// own `.s3o` of the same name (see `coilbox_compat::keeps_game_s3o`).
    pub models_found: usize,
    /// How many became an `.s3o`.
    pub models_written: usize,
    /// The palette the conversion read, which the compat marker records
    /// (issue #4642). `None` when the run stopped before reading it.
    pub palette: Option<coilbox_compat::Palette>,
    pub errors: Vec<String>,
}

/// What `--compat-palette` prints: the palette a conversion of the game would
/// read now, for the compat plugin to compare with the one a mutator was
/// built with (issue #4642).
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompatPaletteOutput {
    /// `None` when the game could not be mounted.
    pub palette: Option<coilbox_compat::Palette>,
    pub errors: Vec<String>,
}

/// One model folder: its sheet and what happened to the models sharing it.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// The archive folder these came out of, as the archive spells it.
    pub folder: String,
    /// The sheet, as a path inside the output folder.
    pub atlas: String,
    /// And as the name the models' `texture1` gives, which is what the engine
    /// resolves against `unittextures/`.
    pub texture1: String,
    pub atlas_side: u32,
    /// Whether the sheet was the one an earlier run left, kept so the models it
    /// already painted stay correct.
    pub reused_atlas: bool,
    pub tiles_packed: usize,
    /// Tiles that would not fit on a sheet the size cap allows, least used
    /// first. Every model naming one of these is in `did_not_fit`.
    pub tiles_that_did_not_fit: Vec<String>,
    /// Tile names nothing in the archive matched, and how many models wanted
    /// each. Their faces come out flat grey.
    pub missing_textures: BTreeMap<String, usize>,
    /// Tile names the archive does hold and coilbox could not decode, with the
    /// archive member it found and how many models wanted it. Apart from the
    /// list above because they are opposite problems: one is a texture the game
    /// does not ship, and this is a texture it ships in a form coilbox cannot
    /// read. Reporting the second as the first sends somebody looking for a
    /// file that is right there.
    pub undecodable_textures: BTreeMap<String, Undecodable>,
    pub models_written: usize,
    /// Models left unconverted because a tile they name did not fit on the
    /// sheet. Named rather than counted: a run that quietly drops five units is
    /// far worse than one that says which five.
    pub did_not_fit: Vec<String>,
    /// Faces drawn in flat grey because their Total Annihilation palette entry
    /// resolved to nothing, which means either the game ships no `palette.pal`
    /// this could reach or the face names an entry past the 256 it holds. A face
    /// whose entry did resolve is drawn in its real colour and is not counted.
    pub palette_faces: usize,
    /// The models those faces are in.
    pub palette_models: Vec<String>,
    /// Faces drawn in the same flat grey for the second reason: the tile they
    /// named is not on the sheet. `missing_textures` says which tiles.
    pub missing_texture_faces: usize,
    pub vertices: usize,
    pub triangles: usize,
    /// Child pieces dropped as inert same-named duplicates. See
    /// `coilbox_3do_convert::is_dead_duplicate`.
    pub dropped_pieces: usize,
}

/// A tile the archive holds that would not decode.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Undecodable {
    pub member: String,
    pub wanted_by: usize,
}

/// A line printed as the run goes, so a conversion of hundreds of models is not
/// four silent minutes. The plugin reads these off the worker's stdout and
/// forwards them to the webview.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress<'a> {
    /// `scan`, `atlas` or `model`.
    phase: &'a str,
    done: usize,
    total: usize,
    folder: &'a str,
    /// The archive member being worked on, empty for a phase that is not about
    /// one model.
    member: &'a str,
}

/// Print one progress line. A whole JSON object per line, so the reader can
/// tell a progress line from the final result by the key it carries and neither
/// needs a sentinel prefix.
fn report(progress: Progress<'_>) {
    if let Ok(line) = serde_json::to_string(&serde_json::json!({ "progress": progress })) {
        crate::out::progress(&line);
    }
}

/// Print a `Convert3doOutput` carrying only an error, on the panic path.
pub fn emit_error(msg: String) {
    let out = Convert3doOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Convert every `.3do` in `game_archive` into `out_dir`, as compat writer
/// `writer` does (see `coilbox_compat::WRITER`).
pub fn render(lib: &str, game_archive: &str, out_dir: &Path, writer: u32) -> Convert3doOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return Convert3doOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let mut out = Convert3doOutput::default();
    let mut errors = us.drain_errors();
    with_mounted(&us, game_archive, &mut errors, |files, errors| {
        convert_files(files, out_dir, &mut out, writer);
        errors.append(&mut out.errors);
    });
    out.errors = errors;
    out.out_dir = out_dir.display().to_string();
    us.uninit();
    out
}

/// `--compat-palette`: the palette a conversion of `game_archive` would read,
/// and the archive it comes from.
pub fn render_palette(lib: &str, game_archive: &str) -> CompatPaletteOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return CompatPaletteOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let mut out = CompatPaletteOutput {
        errors: us.drain_errors(),
        ..Default::default()
    };
    out.palette = with_mounted(&us, game_archive, &mut out.errors, |files, _| {
        read_palette(files).1
    });
    us.uninit();
    out
}

/// Print a `CompatPaletteOutput` carrying only an error, on the panic path.
pub fn emit_palette_error(msg: String) {
    let out = CompatPaletteOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Mount `game_archive` with its dependencies, open its own archive, and run
/// `run` on it, against a session the caller has initialised. Unitsync's
/// errors go into `errors`, and `None` means the game could not be mounted.
fn with_mounted<T>(
    us: &Unitsync,
    game_archive: &str,
    errors: &mut Vec<String>,
    run: impl FnOnce(&Mounted<'_>, &mut Vec<String>) -> T,
) -> Option<T> {
    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        return None;
    }
    errors.extend(us.drain_errors());

    let handle = crate::archive::resolve_open_path(us, game_archive)
        .as_deref()
        .and_then(|p| us.open_archive(p));
    let Some(handle) = handle else {
        us.remove_all_archives();
        errors.push(format!("could not open archive {game_archive}"));
        return None;
    };

    let answer = run(
        &Mounted {
            us,
            handle,
            game: game_archive,
        },
        errors,
    );

    us.close_archive(handle);
    errors.extend(us.drain_errors());
    us.remove_all_archives();
    Some(answer)
}

/// What a conversion reads out of a game. The run answers it from unitsync,
/// and the tests from files in memory, so the code that decides the bytes is
/// the same in both.
pub(crate) trait GameFiles {
    /// The paths in the game's own archive, as the archive spells them.
    fn list(&self) -> Vec<String>;
    /// One file of the game's own archive, up to `cap` bytes.
    fn member(&self, path: &str, cap: usize) -> Option<Vec<u8>>;
    /// A file anywhere the engine would look for it: the game, its
    /// dependencies and the engine's base content.
    fn vfs(&self, path: &str, cap: usize) -> Option<Vec<u8>>;
    /// The file name of the archive that holds `path` as `bytes`, which
    /// [`GameFiles::vfs`] gave, or `None` when none can be named.
    fn source_of(&self, path: &str, bytes: &[u8]) -> Option<String>;
}

/// The game a unitsync session has mounted, and its own archive opened.
struct Mounted<'a> {
    us: &'a Unitsync,
    handle: i32,
    /// The game's own archive, by file name.
    game: &'a str,
}

impl GameFiles for Mounted<'_> {
    fn list(&self) -> Vec<String> {
        self.us
            .list_archive_files(self.handle)
            .into_iter()
            .map(|(path, _)| path)
            .collect()
    }

    fn member(&self, path: &str, cap: usize) -> Option<Vec<u8>> {
        self.us
            .read_archive_member(self.handle, path, cap)
            .map(|(_, bytes)| bytes)
    }

    fn vfs(&self, path: &str, cap: usize) -> Option<Vec<u8>> {
        self.us.read_vfs_file(path, cap)
    }

    /// Unitsync cannot say which archive a VFS read came from, so each archive
    /// of the game's set is opened in turn and asked for the member: the
    /// game's own first, then its dependencies in the order unitsync lists
    /// them, then the engine's base content. The first that holds the same
    /// bytes is named.
    fn source_of(&self, path: &str, bytes: &[u8]) -> Option<String> {
        let (mut archives, _) = crate::luacompat::archives_to_scan(self.us, self.game);
        archives.push(BASE_CONTENT.to_string());
        archives.into_iter().find(|name| {
            crate::archive::resolve_open_path(self.us, name)
                .and_then(|file| {
                    // One byte past, so a longer member is not cut down to a match.
                    crate::archive::read_archive_member(self.us, &file, path, bytes.len() + 1)
                })
                .is_some_and(|found| found == bytes)
        })
    }
}

/// The engine's base content, which every game's archive set ends with
/// (`GetSpringBaseContentName` in `rts/System/FileSystem/ArchiveScanner.cpp`
/// names it, and `cont/base/CMakeLists.txt` builds it under this file name).
const BASE_CONTENT: &str = "springcontent.sdz";

/// The palette in `files`' VFS: parsed for the conversion, and recorded with
/// the archive it came from for the compat marker (issue #4642).
fn read_palette(files: &impl GameFiles) -> (Option<coilbox_3do::Palette>, coilbox_compat::Palette) {
    let bytes = files.vfs(PALETTE_FILE, PALETTE_READ_CAP);
    let source = bytes
        .as_deref()
        .and_then(|bytes| files.source_of(PALETTE_FILE, bytes));
    (
        bytes.as_deref().and_then(coilbox_3do::read_palette),
        coilbox_compat::Palette::of(bytes.as_deref(), source),
    )
}

/// Convert every `.3do` in `files` into `out_dir`, adding to `out`, as compat
/// writer `writer` does.
fn convert_files(files: &impl GameFiles, out_dir: &Path, out: &mut Convert3doOutput, writer: u32) {
    let list: Vec<(String, String)> = files
        .list()
        .into_iter()
        .map(|path| (path.to_lowercase(), path))
        .collect();
    let teamtex = teamtex_in(&list, |member, cap| files.member(member, cap));
    let (palette, record) = read_palette(files);
    out.palette = Some(record);

    let groups = plan(&list, writer);
    out.models_found = groups.iter().map(|g| g.members.len()).sum();
    report(Progress {
        phase: "scan",
        done: 0,
        total: out.models_found,
        folder: "",
        member: "",
    });

    let mut done = 0usize;
    for group in &groups {
        match convert_group(
            files,
            &list,
            &teamtex,
            palette.as_ref(),
            &group.folder,
            &group.stem,
            &group.members,
            out_dir,
            &mut done,
            out.models_found,
            &mut out.unreadable,
            writer,
        ) {
            Ok(group) => {
                out.models_written += group.models_written;
                out.groups.push(group);
            }
            Err(e) => out.errors.push(e),
        }
    }
}

/// One folder of models and the sheet they will share.
struct Planned {
    /// The first path segment below `objects3d/`, empty for the top level.
    folder: String,
    /// What the sheet is filed under, unique across the run.
    stem: String,
    members: Vec<String>,
}

/// What the run is about to do: every folder of models, and the name its sheet
/// goes under.
///
/// The naming happens here rather than inside the loop because telling two
/// folders apart is a question about the whole set of them, and a folder
/// considered on its own has nothing to be told apart from.
fn plan(list: &[(String, String)], writer: u32) -> Vec<Planned> {
    let groups = group_models(list, writer);
    let mut names = sheet_names(groups.keys().cloned());
    groups
        .into_iter()
        .map(|(folder, members)| Planned {
            stem: names.remove(&folder).unwrap_or_else(|| sheet_stem(&folder)),
            folder,
            members,
        })
        .collect()
}

/// Every `.3do` under `objects3d/`, keyed by the folder whose models share a
/// sheet.
///
/// The key is the first path segment below `objects3d/`, or the empty string for
/// a model sitting at the top level. A model deeper than one level down shares
/// its top folder's sheet and keeps its own path on the way out, because "one
/// atlas per subfolder" is about how a game groups a faction and a game that
/// nests further has not made a second faction by doing so.
///
/// From writer 3 a `.3do` is left out when the game ships an `.s3o` at the same
/// path in lower case (see `coilbox_compat::keeps_game_s3o`).
fn group_models(list: &[(String, String)], writer: u32) -> BTreeMap<String, Vec<String>> {
    let prefix = format!("{MODEL_DIR}/");
    let keeps_s3o = coilbox_compat::keeps_game_s3o(writer);
    let s3o: BTreeSet<&str> = list
        .iter()
        .filter_map(|(lower, _)| lower.strip_suffix(".s3o"))
        .collect();
    let mut groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (lower, real) in list {
        let Some(rest) = lower.strip_prefix(&prefix) else {
            continue;
        };
        let Some(stem) = lower.strip_suffix(".3do") else {
            continue;
        };
        if keeps_s3o && s3o.contains(stem) {
            continue;
        }
        let folder = match rest.split_once('/') {
            Some((first, _)) => first.to_string(),
            None => String::new(),
        };
        groups.entry(folder).or_default().push(real.clone());
    }
    for members in groups.values_mut() {
        members.sort();
    }
    groups
}

/// The file name a folder's sheet is written under, without an extension.
///
/// `objects3d` for the models at the top level, `objects3d-<folder>` for a
/// subfolder. Injective, because prefixing every subfolder's name means no
/// subfolder can produce the top level's name and no two produce each other's.
/// Then sanitised, which is not injective, so the caller dedupes what comes back
/// (see [`sheet_names`]).
fn sheet_stem(folder: &str) -> String {
    let raw = if folder.is_empty() {
        MODEL_DIR.to_string()
    } else {
        format!("{MODEL_DIR}-{folder}")
    };
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .collect()
}

/// A sheet name per folder, with any two that sanitise to the same string told
/// apart by a number.
///
/// Two folders called `a b` and `a-b` both sanitise to `a-b`, and a sheet
/// written twice under one name would leave half the models painted with the
/// other half's tiles.
fn sheet_names(folders: impl IntoIterator<Item = String>) -> BTreeMap<String, String> {
    let mut taken: BTreeSet<String> = BTreeSet::new();
    let mut out = BTreeMap::new();
    for folder in folders {
        let stem = sheet_stem(&folder);
        let mut name = stem.clone();
        let mut n = 2;
        while !taken.insert(name.clone()) {
            name = format!("{stem}-{n}");
            n += 1;
        }
        out.insert(folder, name);
    }
    out
}

/// Convert one folder's models against one sheet.
#[allow(clippy::too_many_arguments)]
fn convert_group(
    files: &impl GameFiles,
    list: &[(String, String)],
    teamtex: &[String],
    palette: Option<&coilbox_3do::Palette>,
    folder: &str,
    stem: &str,
    members: &[String],
    out_dir: &Path,
    done: &mut usize,
    total: usize,
    unreadable: &mut BTreeMap<String, String>,
    writer: u32,
) -> Result<Group, String> {
    let mut group = Group {
        folder: if folder.is_empty() {
            MODEL_DIR.to_string()
        } else {
            format!("{MODEL_DIR}/{folder}")
        },
        atlas: format!("unittextures/{SHEET_DIR}/{stem}.png"),
        texture1: format!("{SHEET_DIR}/{stem}.png"),
        ..Default::default()
    };

    // Pass one: what does this folder ask for? Reading every model twice costs
    // a parse rather than the memory of holding a whole game's geometry at
    // once, which on Metal Factions is 1532 models.
    let mut wanted: BTreeMap<String, usize> = BTreeMap::new();
    let mut entries: BTreeSet<i32> = BTreeSet::new();
    let mut readable: Vec<String> = Vec::new();
    for member in members {
        if coilbox_3do_convert::leads_out(member) {
            unreadable.insert(
                member.clone(),
                "its path leads out of the game's folder".into(),
            );
            *done += 1;
            continue;
        }
        let Some(model) = read_3do(files, member, unreadable) else {
            *done += 1;
            continue;
        };
        for name in coilbox_3do_convert::tile_names(&model) {
            *wanted.entry(name).or_default() += 1;
        }
        entries.extend(coilbox_3do_convert::palette_entries(&model));
        readable.push(member.clone());
    }

    report(Progress {
        phase: "atlas",
        done: *done,
        total,
        folder: &group.folder,
        member: "",
    });

    // Every tile name the folder asks for, and where it is in the archive.
    // `wanted` stays keyed by the raw name (`load_tile` needs it unchanged to
    // compute the engine's `00` suffix), but a name reported below is renamed
    // first: an empty one is not a texture nobody names, it is "00" (issue
    // #2610), and the report should never print a blank.
    let mut tiles: Vec<coilbox_3do_convert::Tile> = Vec::new();
    for (name, uses) in &wanted {
        let reported = if name.is_empty() {
            coilbox_3do::EMPTY_TEXTURE_NAME
        } else {
            name.as_str()
        };
        match load_tile(files, list, teamtex, name) {
            Ok(tile) => tiles.push(tile),
            Err(None) => {
                group.missing_textures.insert(reported.to_string(), *uses);
            }
            Err(Some(member)) => {
                group.undecodable_textures.insert(
                    reported.to_string(),
                    Undecodable {
                        member,
                        wanted_by: *uses,
                    },
                );
            }
        }
    }
    tiles.extend(palette_tiles(&entries, palette));

    let sheet_path = out_dir.join(&group.atlas);
    let record_path = sheet_path.with_extension("json");
    let held: Vec<&str> = tiles.iter().map(|t| t.name.as_str()).collect();

    // A sheet an earlier run left, if it still holds everything this one needs.
    // Reusing it is what keeps the models that run already wrote correct.
    let reused = reusable_sheet(&record_path, &sheet_path, &held)?;

    let (rects, side) = match reused {
        Some(sheet) => {
            group.reused_atlas = true;
            group.tiles_packed = sheet.tiles.len();
            let side = sheet.side;
            (sheet.rects(), side)
        }
        None => {
            let (packed, dropped) = pack_what_fits(tiles, &wanted, writer);
            let packed =
                packed.map_err(|e| format!("could not build a sheet for {folder}: {e}"))?;
            group.tiles_packed = packed.rects.len();
            group.tiles_that_did_not_fit = dropped;
            let side = packed.image.width();
            let png = coilbox_3do_convert::encode_sheet(&packed.image)
                .ok_or_else(|| format!("could not encode the sheet for {folder}"))?;
            let record = coilbox_3do_convert::Sheet::of(
                &packed,
                sheet_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or_default(),
            )
            .write()?;
            write_file(&sheet_path, &png)?;
            write_file(&record_path, &record)?;
            (packed.rects, side)
        }
    };
    group.atlas_side = side;

    // Pass two: convert.
    for member in &readable {
        *done += 1;
        report(Progress {
            phase: "model",
            done: *done,
            total,
            folder: &group.folder,
            member,
        });
        let Some(model) = read_3do(files, member, unreadable) else {
            continue;
        };
        let short = member.rsplit('/').next().unwrap_or(member).to_string();
        if let Some(missing) = tile_that_did_not_fit(&model, &group.tiles_that_did_not_fit, writer)
        {
            group
                .did_not_fit
                .push(format!("{short} (needs {missing}, which did not fit)"));
            continue;
        }

        let converted = match coilbox_3do_convert::to_s3o(&model, &rects, &group.texture1) {
            Ok(converted) => converted,
            Err(e) => {
                unreadable.insert(member.clone(), e);
                continue;
            }
        };
        let bytes = match coilbox_s3o::write(&converted.model) {
            Ok(bytes) => bytes,
            Err(e) => {
                unreadable.insert(member.clone(), e.to_string());
                continue;
            }
        };
        write_file(&out_dir.join(out_member(member)), &bytes)?;

        group.models_written += 1;
        group.vertices += converted.vertices;
        group.triangles += converted.triangles;
        group.dropped_pieces += converted.dropped_pieces;
        group.missing_texture_faces += converted.missing_texture_faces;
        let unresolved = converted.palette_faces - converted.missing_texture_faces;
        if unresolved > 0 {
            group.palette_faces += unresolved;
            group.palette_models.push(short);
        }
    }

    Ok(group)
}

/// The first tile `model` needs that is in `dropped`, as a message names it,
/// or `None` when every tile it needs is on the sheet.
///
/// From writer 2 a flat colour tile counts, as a named one does (issue
/// #4640). Writer 1 drew a face whose flat colour tile was dropped in the
/// fallback grey and named nothing.
fn tile_that_did_not_fit(
    model: &coilbox_3do::Model,
    dropped: &[String],
    writer: u32,
) -> Option<String> {
    // `dropped` stays raw-keyed, for the match against `tile_names`'s own raw
    // output. Renamed here, since this is the point it turns into a message
    // somebody reads.
    let named = coilbox_3do_convert::tile_names(model)
        .into_iter()
        .find(|name| dropped.contains(name))
        .map(|name| {
            if name.is_empty() {
                coilbox_3do::EMPTY_TEXTURE_NAME.to_string()
            } else {
                name
            }
        });
    if named.is_some() || !coilbox_compat::keeps_palette_tiles(writer) {
        return named;
    }
    coilbox_3do_convert::palette_entries(model)
        .into_iter()
        .find(|entry| dropped.contains(&coilbox_3do_convert::palette_tile_name(*entry)))
        .map(|entry| format!("palette entry {entry}"))
}

/// Where a converted model goes inside the output: the member's own path with
/// its extension changed, so `objects3d/arm/x.3do` lands at
/// `objects3d/arm/x.s3o` and a unitdef naming `arm/x` still finds it.
fn out_member(member: &str) -> PathBuf {
    let mut path = PathBuf::new();
    for segment in member.split('/') {
        path.push(segment);
    }
    path.set_extension("s3o");
    path
}

/// Read and parse one model, recording why not if it will not.
fn read_3do(
    files: &impl GameFiles,
    member: &str,
    unreadable: &mut BTreeMap<String, String>,
) -> Option<coilbox_3do::Model> {
    let Some(bytes) = files.member(member, MODEL_READ_CAP) else {
        unreadable.insert(
            member.to_string(),
            "could not be read out of the archive".into(),
        );
        return None;
    };
    match coilbox_3do::read(&bytes) {
        Ok(model) => Some(model),
        Err(e) => {
            unreadable.insert(member.to_string(), e.to_string());
            None
        }
    }
}

/// One tile, decoded and with its alpha set to what an `.s3o` reads there.
///
/// Both engine model shaders read `mix(texColor1.rgb, teamCol.rgb,
/// texColor1.a)`, so alpha of one is entirely the player's colour and alpha of
/// zero is entirely the texture. A `.3do` tile is opaque and keeps
/// reflectivity in its alpha, so copying that through would paint the whole
/// unit flat in the player's colour. The alpha is therefore written rather than
/// copied: zero for an ordinary tile, one for a team colour region.
///
/// A name `teamtex.txt` claims is exactly a team colour region. The file behind
/// one is a flat magenta marker the engine never draws, so it is not read at
/// all: the tile is drawn as a plain mid grey with the mask full on, which is
/// what the region means.
/// `Err(None)` when the archive holds nothing under the name, `Err(Some(member))`
/// when it holds it and the bytes would not decode. The two are different
/// problems and the report keeps them apart.
fn load_tile(
    files: &impl GameFiles,
    list: &[(String, String)],
    teamtex: &[String],
    name: &str,
) -> Result<coilbox_3do_convert::Tile, Option<String>> {
    let want = name.trim().replace('\\', "/").to_lowercase();
    // `teamtex` never holds an empty entry (`read_teamtex` filters blank
    // lines), so an empty `want` always falls through to the suffix rule
    // below, the same as the engine (issue #2610).
    if teamtex.contains(&want) {
        return Ok(coilbox_3do_convert::Tile {
            name: name.to_string(),
            image: image::RgbaImage::from_pixel(8, 8, image::Rgba([128, 128, 128, 255])),
        });
    }
    // The engine appends `00` to a name that is not a team colour region. A
    // game that ships the bare name anyway is met halfway rather than told its
    // texture is missing.
    let member = find_with_ext(list, TATEX_DIR, &format!("{want}00"))
        .or_else(|| find_with_ext(list, TATEX_DIR, &want))
        .ok_or(None)?;
    let bytes = files
        .member(&member, TEXTURE_READ_CAP)
        .ok_or_else(|| Some(member.clone()))?;
    let ext = member.rsplit_once('.').map(|(_, e)| e).unwrap_or("");
    let mut image = crate::texture::decode_texture(&ext.to_lowercase(), &bytes)
        .ok_or_else(|| Some(member.clone()))?;
    for pixel in image.pixels_mut() {
        pixel.0[3] = 0;
    }
    Ok(coilbox_3do_convert::Tile {
        name: name.to_string(),
        image,
    })
}

/// The flat colour tiles a folder needs: the fallback always, plus one per
/// palette entry any of its models names that the table resolves.
///
/// The same tiles `coilbox_3do_convert::palette_tiles` builds for a single
/// model, over the union of a folder's entries rather than one model's.
fn palette_tiles(
    entries: &BTreeSet<i32>,
    palette: Option<&coilbox_3do::Palette>,
) -> Vec<coilbox_3do_convert::Tile> {
    let side = coilbox_3do_convert::PALETTE_TILE_SIDE;
    let mut tiles = vec![coilbox_3do_convert::Tile {
        name: coilbox_3do_convert::PALETTE_TILE.to_string(),
        image: image::RgbaImage::from_pixel(
            side,
            side,
            image::Rgba(coilbox_3do_convert::PALETTE_GREY),
        ),
    }];
    for &entry in entries {
        let Some(rgb) = usize::try_from(entry)
            .ok()
            .and_then(|i| palette.and_then(|p| p.get(i)).copied())
        else {
            continue;
        };
        tiles.push(coilbox_3do_convert::Tile {
            name: coilbox_3do_convert::palette_tile_name(entry),
            image: image::RgbaImage::from_pixel(
                side,
                side,
                image::Rgba([rgb[0], rgb[1], rgb[2], 0]),
            ),
        });
    }
    tiles
}

/// Pack as many tiles as the size cap allows, and say which were left off.
///
/// The cap stays. A sheet that grows without bound is a sheet the oldest
/// hardware a Spring game runs on cannot hold, and a game whose textures do not
/// fit is a fact worth reporting rather than one worth papering over.
///
/// What goes first when they do not all fit is the tile the fewest models use,
/// then the largest of those, then whichever sorts last, so the choice does not
/// depend on the order the archive happened to list its members. The fallback
/// tile is never dropped: every face that resolves to nothing is drawn from it,
/// so a sheet without it converts nothing. See [`least_wanted`] for the flat
/// colour tiles, which `writer` decides.
fn pack_what_fits(
    mut tiles: Vec<coilbox_3do_convert::Tile>,
    uses: &BTreeMap<String, usize>,
    writer: u32,
) -> (Result<coilbox_3do_convert::Packed, String>, Vec<String>) {
    let mut dropped = Vec::new();
    loop {
        match coilbox_3do_convert::pack(&tiles) {
            Ok(packed) => {
                dropped.sort();
                return (Ok(packed), dropped);
            }
            Err(why) => {
                let Some(at) = least_wanted(&tiles, uses, writer) else {
                    return (Err(why), dropped);
                };
                dropped.push(tiles.remove(at).name);
            }
        }
    }
}

/// Which tile to give up on: fewest models, then largest, then last by name.
///
/// `uses` counts only named tiles, so writer 1 ranked every flat colour tile as
/// used by no model and gave those up first, for 8 by 8 pixels each (issue
/// #4640). From writer 2 they go only once every named tile has.
fn least_wanted(
    tiles: &[coilbox_3do_convert::Tile],
    uses: &BTreeMap<String, usize>,
    writer: u32,
) -> Option<usize> {
    let palette_last = coilbox_compat::keeps_palette_tiles(writer);
    tiles
        .iter()
        .enumerate()
        .filter(|(_, tile)| tile.name != coilbox_3do_convert::PALETTE_TILE)
        .min_by_key(|(_, tile)| {
            (
                palette_last && tile.name.starts_with(coilbox_3do_convert::PALETTE_TILE),
                uses.get(&tile.name).copied().unwrap_or(0),
                std::cmp::Reverse(tile.image.width() * tile.image.height()),
                std::cmp::Reverse(tile.name.clone()),
            )
        })
        .map(|(at, _)| at)
}

/// The sheet an earlier run left at `record_path`, if it holds every tile in
/// `held` and its picture is still there.
///
/// A record from before #4174 is rewritten at the current version. Its tiles
/// have not moved, but the models this run writes count rows from the top, so
/// the record must stop saying they do not (#4196).
fn reusable_sheet(
    record_path: &Path,
    sheet_path: &Path,
    held: &[&str],
) -> Result<Option<coilbox_3do_convert::Sheet>, String> {
    let Some(mut sheet) = std::fs::read(record_path)
        .ok()
        .and_then(|bytes| coilbox_3do_convert::Sheet::read(&bytes).ok())
        .filter(|sheet| sheet.covers(held.iter().copied()) && sheet_path.is_file())
    else {
        return Ok(None);
    };
    if sheet.is_pre_top_rows() {
        sheet.version = coilbox_3do_convert::SHEET_VERSION;
        write_file(record_path, &sheet.write()?)?;
    }
    Ok(Some(sheet))
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    }
    std::fs::write(path, bytes).map_err(|e| format!("could not write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listing(paths: &[&str]) -> Vec<(String, String)> {
        paths
            .iter()
            .map(|p| (p.to_lowercase(), p.to_string()))
            .collect()
    }

    /// The grouping the whole mode is built around: a subfolder is a faction
    /// and shares one sheet, and the models at the top level share one more.
    #[test]
    fn groups_by_the_first_folder_below_objects3d() {
        let groups = group_models(
            &listing(&[
                "Objects3D/armcom.3do",
                "objects3d/corcom.3do",
                "objects3d/arm/mech.3do",
                "objects3d/arm/deep/deeper.3do",
                "objects3d/core/tank.3do",
                "objects3d/other.s3o",
                "scripts/armcom.3do",
            ]),
            coilbox_compat::WRITER,
        );

        assert_eq!(
            groups.keys().collect::<Vec<_>>(),
            vec!["", "arm", "core"],
            "{groups:?}"
        );
        assert_eq!(
            groups[""],
            vec!["Objects3D/armcom.3do", "objects3d/corcom.3do"]
        );
        // A model nested deeper shares its top folder's sheet rather than
        // getting one of its own.
        assert_eq!(
            groups["arm"],
            vec!["objects3d/arm/deep/deeper.3do", "objects3d/arm/mech.3do"]
        );
    }

    /// An `.s3o` is already converted and a `.3do` outside `objects3d/` is not
    /// a unit model, so neither is picked up.
    #[test]
    fn takes_only_the_3do_files_under_objects3d() {
        let groups = group_models(
            &listing(&["objects3d/a.s3o", "features/b.3do"]),
            coilbox_compat::WRITER,
        );

        assert!(groups.is_empty(), "{groups:?}");
    }

    /// Issue #4697: from writer 3 a `.3do` is left alone when the game ships an
    /// `.s3o` at the same path, compared in lower case as the engine does, so
    /// the game's own model is the one in use. Writer 2 converted it, and the
    /// converted file covered up the game's.
    #[test]
    fn leaves_a_3do_with_a_same_named_s3o_from_writer_3() {
        let list = listing(&[
            "objects3d/core_commander.3do",
            "Objects3D/CORE_COMMANDER.s3o",
            "objects3d/arm/Mech.3do",
            "objects3d/arm/mech.s3o",
            "objects3d/arm/other.3do",
            "objects3d/tank.3do",
            "objects3d/arm/tank.s3o",
        ]);

        let old = group_models(&list, 2);
        assert_eq!(
            old[""],
            ["objects3d/core_commander.3do", "objects3d/tank.3do"]
        );
        assert_eq!(
            old["arm"],
            ["objects3d/arm/Mech.3do", "objects3d/arm/other.3do"]
        );

        // tank.3do stays, because the tank.s3o is in another folder.
        let new = group_models(&list, 3);
        assert_eq!(new[""], ["objects3d/tank.3do"]);
        assert_eq!(new["arm"], ["objects3d/arm/other.3do"]);
    }

    #[test]
    fn names_the_top_levels_sheet_after_the_folder_itself() {
        assert_eq!(sheet_stem(""), "objects3d");
        assert_eq!(sheet_stem("arm"), "objects3d-arm");
        assert_eq!(sheet_stem("Blender Files"), "objects3d-blender_files");
    }

    /// Two folders that sanitise to one name would write one sheet twice, and
    /// half the models would be painted with the other half's tiles.
    ///
    /// Against the plan the run actually uses rather than against the naming
    /// helper on its own. A helper that dedupes correctly and a caller that
    /// asks it about one folder at a time is exactly how this goes wrong
    /// without anything failing.
    #[test]
    fn gives_two_folders_different_sheets_when_their_names_sanitise_the_same() {
        let planned = plan(
            &listing(&[
                "objects3d/a b/one.3do",
                "objects3d/a_b/two.3do",
                "objects3d/top.3do",
            ]),
            coilbox_compat::WRITER,
        );

        let stems: Vec<&str> = planned.iter().map(|g| g.stem.as_str()).collect();
        assert_eq!(stems.len(), 3);
        let unique: BTreeSet<&str> = stems.iter().copied().collect();
        assert_eq!(unique.len(), 3, "{stems:?}");
        assert!(stems.contains(&"objects3d"), "{stems:?}");
    }

    /// Every model in the archive is in exactly one folder's plan, so nothing
    /// is converted twice and nothing is dropped before the run starts.
    #[test]
    fn the_plan_covers_every_model_once() {
        let planned = plan(
            &listing(&[
                "objects3d/top.3do",
                "objects3d/arm/one.3do",
                "objects3d/arm/two.3do",
            ]),
            coilbox_compat::WRITER,
        );

        let all: Vec<&String> = planned.iter().flat_map(|g| g.members.iter()).collect();
        assert_eq!(all.len(), 3);
        assert_eq!(all.iter().collect::<BTreeSet<_>>().len(), 3);
    }

    /// A model whose path leads out of the output is reported with the others
    /// that could not be converted, and the rest of its folder is converted.
    #[test]
    fn every_model_is_written_inside_the_output_folder() {
        let outside = "objects3d/arm/../../../outside.3do";
        let game = InMemory {
            files: vec![
                ("objects3d/arm/mech.3do".into(), a_3do(&[Face::Palette(3)])),
                (outside.into(), a_3do(&[Face::Palette(3)])),
                ("objects3d/../beside.3do".into(), a_3do(&[Face::Palette(3)])),
            ],
            palette: None,
        };
        let root = std::env::temp_dir().join(format!("cbx-3do-inside-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join("out");
        std::fs::create_dir_all(&dir).unwrap();
        let mut out = Convert3doOutput::default();
        convert_files(&game, &dir, &mut out, coilbox_compat::WRITER);

        let beside: Vec<_> = std::fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(beside, ["out"]);
        assert!(dir.join("objects3d/arm/mech.s3o").is_file());
        assert!(!dir.join("beside.s3o").exists());
        assert_eq!((out.models_found, out.models_written), (3, 1));
        assert_eq!(
            out.unreadable.keys().collect::<Vec<_>>(),
            ["objects3d/../beside.3do", outside]
        );
        assert!(out.errors.is_empty(), "{:?}", out.errors);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_converted_model_keeps_its_path_and_changes_its_extension() {
        assert_eq!(
            out_member("Objects3D/arm/mech.3do"),
            PathBuf::from("Objects3D/arm/mech.s3o")
        );
        assert_eq!(
            out_member("objects3d/armcom.3do"),
            PathBuf::from("objects3d/armcom.s3o")
        );
    }

    fn tile(name: &str, side: u32) -> coilbox_3do_convert::Tile {
        coilbox_3do_convert::Tile {
            name: name.to_string(),
            image: image::RgbaImage::from_pixel(side, side, image::Rgba([1, 2, 3, 255])),
        }
    }

    #[test]
    fn packs_everything_when_everything_fits() {
        let (packed, dropped) = pack_what_fits(
            vec![tile(coilbox_3do_convert::PALETTE_TILE, 8), tile("a", 64)],
            &BTreeMap::from([("a".to_string(), 3)]),
            coilbox_compat::WRITER,
        );

        assert!(dropped.is_empty());
        assert_eq!(packed.expect("packed").rects.len(), 2);
    }

    /// The cap is kept and the overflow is named. What goes is the tile the
    /// fewest models wanted, so the reported casualties are as few as the
    /// packer can make them.
    #[test]
    fn drops_the_least_wanted_tile_rather_than_growing_past_the_cap() {
        let cap = coilbox_3do_convert::MAX_SIDE;
        let mut tiles = vec![tile(coilbox_3do_convert::PALETTE_TILE, 8)];
        // Four tiles that each take a whole half of the biggest allowed sheet,
        // so exactly one has to go.
        for name in ["a", "b", "c", "d"] {
            tiles.push(tile(name, cap / 2 - 2));
        }
        let uses = BTreeMap::from([
            ("a".to_string(), 9),
            ("b".to_string(), 9),
            ("c".to_string(), 9),
            ("d".to_string(), 1),
        ]);

        let (packed, dropped) = pack_what_fits(tiles, &uses, coilbox_compat::WRITER);

        assert_eq!(dropped, vec!["d".to_string()]);
        let packed = packed.expect("the rest still packs");
        assert_eq!(packed.image.width(), cap);
        assert!(packed.rects.contains_key(coilbox_3do_convert::PALETTE_TILE));
    }

    /// Without the fallback tile nothing converts at all, so it is never the
    /// one given up.
    #[test]
    fn never_drops_the_fallback_tile() {
        let cap = coilbox_3do_convert::MAX_SIDE;
        let tiles = vec![
            tile(coilbox_3do_convert::PALETTE_TILE, 8),
            tile("huge", cap),
        ];

        let (packed, dropped) = pack_what_fits(tiles, &BTreeMap::new(), coilbox_compat::WRITER);

        assert_eq!(dropped, vec!["huge".to_string()]);
        assert!(packed
            .expect("the fallback still packs")
            .rects
            .contains_key(coilbox_3do_convert::PALETTE_TILE));
    }

    /// Issue #4640: a flat colour tile is 8 by 8, so giving it up frees almost
    /// nothing and costs a model its colour. Writer 1 gave those up first, as
    /// no model counted as using them, and writer 2 keeps them while a named
    /// tile can go instead.
    #[test]
    fn a_full_sheet_keeps_its_palette_tiles_from_writer_2() {
        let cap = coilbox_3do_convert::MAX_SIDE;
        let tiles = || {
            vec![
                tile(coilbox_3do_convert::PALETTE_TILE, 8),
                tile(&coilbox_3do_convert::palette_tile_name(7), 8),
                tile("big", cap),
                tile("shared", 16),
            ]
        };
        let uses = BTreeMap::from([("big".to_string(), 1), ("shared".to_string(), 2)]);

        let (packed, dropped) = pack_what_fits(tiles(), &uses, 2);
        assert_eq!(dropped, ["big"]);
        assert!(packed
            .expect("the rest packs")
            .rects
            .contains_key(&coilbox_3do_convert::palette_tile_name(7)));

        let (_, dropped) = pack_what_fits(tiles(), &uses, 1);
        assert_eq!(dropped, ["/palette/7", "big"]);
    }

    /// From writer 2 a model whose flat colour tile did not fit is left
    /// unconverted and named, as one whose named tile did not fit is.
    #[test]
    fn a_model_that_lost_a_palette_tile_is_named_from_writer_2() {
        let model = coilbox_3do::read(&a_3do(&[Face::Named("shared"), Face::Palette(7)])).unwrap();
        let dropped = vec![coilbox_3do_convert::palette_tile_name(7)];
        assert_eq!(
            tile_that_did_not_fit(&model, &dropped, 2).as_deref(),
            Some("palette entry 7")
        );
        assert_eq!(tile_that_did_not_fit(&model, &dropped, 1), None);
        let named = vec!["shared".to_string()];
        assert_eq!(
            tile_that_did_not_fit(&model, &named, 1).as_deref(),
            Some("shared")
        );
    }

    /// A game held in memory, with the VFS answering only `palette.pal`,
    /// which it says comes from [`PALETTE_ARCHIVE`].
    struct InMemory {
        files: Vec<(String, Vec<u8>)>,
        palette: Option<Vec<u8>>,
    }

    const PALETTE_ARCHIVE: &str = "springcontent.sdz";

    impl GameFiles for InMemory {
        fn list(&self) -> Vec<String> {
            self.files.iter().map(|(path, _)| path.clone()).collect()
        }

        fn member(&self, path: &str, cap: usize) -> Option<Vec<u8>> {
            let (_, bytes) = self.files.iter().find(|(p, _)| p == path)?;
            Some(bytes[..bytes.len().min(cap)].to_vec())
        }

        fn vfs(&self, path: &str, cap: usize) -> Option<Vec<u8>> {
            let palette = self.palette.as_ref()?;
            (path == "unittextures/tatex/palette.pal")
                .then(|| palette[..palette.len().min(cap)].to_vec())
        }

        fn source_of(&self, path: &str, bytes: &[u8]) -> Option<String> {
            (path == "unittextures/tatex/palette.pal" && self.palette.as_deref() == Some(bytes))
                .then(|| PALETTE_ARCHIVE.to_string())
        }
    }

    enum Face {
        Named(&'static str),
        Palette(i32),
    }

    /// A `.3do` whose root piece has one triangle per face, each on corners of
    /// its own so none replaces another.
    fn a_3do(faces: &[Face]) -> Vec<u8> {
        const OBJECT: usize = 13 * 4;
        let n = faces.len();
        let vertices = OBJECT;
        let indices = vertices + n * 3 * 12;
        let primitives = indices + n * 3 * 2;
        let mut strings = primitives + n * 8 * 4;
        let mut names = Vec::new();
        let mut name_at = |text: &str, names: &mut Vec<u8>| {
            let at = strings;
            names.extend_from_slice(text.as_bytes());
            names.push(0);
            strings += text.len() + 1;
            at as i32
        };
        let piece_name = name_at("base", &mut names);
        let mut out = Vec::new();
        let put = |out: &mut Vec<u8>, values: &[i32]| {
            for v in values {
                out.extend_from_slice(&v.to_le_bytes());
            }
        };
        put(
            &mut out,
            &[
                1,
                3 * n as i32,
                n as i32,
                -1,
                0,
                0,
                0,
                piece_name,
                0,
                vertices as i32,
                primitives as i32,
                0,
                0,
            ],
        );
        for f in 0..n as i32 {
            let x = f * 65536;
            put(
                &mut out,
                &[x, 0, 0, x + 65536, 0, 0, x, 0, 65536 + f * 4096],
            );
        }
        for i in 0..(3 * n) as u16 {
            out.extend_from_slice(&i.to_le_bytes());
        }
        for (f, face) in faces.iter().enumerate() {
            let (entry, name) = match face {
                Face::Named(text) => (0, name_at(text, &mut names)),
                Face::Palette(entry) => (*entry, 0),
            };
            put(
                &mut out,
                &[entry, 3, 0, (indices + f * 6) as i32, name, 0, 0, 0],
            );
        }
        out.extend_from_slice(&names);
        out
    }

    fn encoded(image: &image::RgbaImage, format: image::ImageFormat) -> Vec<u8> {
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image.clone())
            .write_to(&mut out, format)
            .unwrap();
        out.into_inner()
    }

    fn gradient(side: u32, seed: u8) -> image::RgbaImage {
        image::RgbaImage::from_fn(side, side, |x, y| {
            image::Rgba([(x * 7) as u8 ^ seed, (y * 5) as u8, seed, (x + y) as u8])
        })
    }

    /// A small game with something for each rule the conversion follows: the
    /// `00` suffix and the bare name, a team colour tile, a tile that is not
    /// there, a format the probe does not try, resolved and unresolved palette
    /// entries, an empty tile name, a model that will not read, two folders
    /// whose sheet names collide, and a folder whose tiles do not all fit.
    fn a_game() -> InMemory {
        use image::ImageFormat::{Bmp, Png, Tga};
        use Face::{Named, Palette};
        let cap = coilbox_3do_convert::MAX_SIDE;
        let big = image::RgbaImage::from_pixel(cap, cap, image::Rgba([9, 9, 9, 255]));
        let files = vec![
            (
                "objects3d/ArmCom.3do",
                a_3do(&[
                    Named("ArmTex"),
                    Named("core"),
                    Palette(3),
                    Palette(300),
                    Named("nothere"),
                    Named("pcxonly"),
                ]),
            ),
            (
                "Objects3D/corthud.3do",
                a_3do(&[Named("bare"), Named("TgaTex"), Named("")]),
            ),
            ("objects3d/broken.3do", b"not a model".to_vec()),
            ("objects3d/arm/Mech.3do", a_3do(&[Named("pngtex")])),
            (
                "objects3d/arm/deep/flyer.3do",
                a_3do(&[Named("armtex"), Palette(3)]),
            ),
            // The game's own model of flyer.3do's name (issue #4697).
            ("Objects3D/Arm/Deep/FLYER.s3o", b"the game's own".to_vec()),
            ("objects3d/a b/x.3do", a_3do(&[Named("armtex")])),
            ("objects3d/a_b/y.3do", a_3do(&[Named("bare")])),
            ("objects3d/huge/one.3do", a_3do(&[Named("big")])),
            (
                "objects3d/huge/two.3do",
                a_3do(&[Named("small"), Named("shared")]),
            ),
            (
                "objects3d/huge/three.3do",
                a_3do(&[Named("shared"), Palette(7)]),
            ),
            (
                "unittextures/tatex/ArmTex00.bmp",
                encoded(&gradient(32, 1), Bmp),
            ),
            (
                "unittextures/tatex/core00.png",
                encoded(&gradient(16, 2), Png),
            ),
            ("unittextures/tatex/bare.bmp", encoded(&gradient(8, 3), Bmp)),
            (
                "UnitTextures/TATex/tgatex00.tga",
                encoded(&gradient(24, 4), Tga),
            ),
            ("unittextures/tatex/00.png", encoded(&gradient(4, 5), Png)),
            (
                "unittextures/tatex/pngtex00.png",
                encoded(&gradient(64, 6), Png),
            ),
            ("unittextures/tatex/pcxonly00.pcx", vec![0x0a; 200]),
            ("unittextures/tatex/big00.tga", encoded(&big, Tga)),
            (
                "unittextures/tatex/small00.png",
                encoded(&gradient(16, 7), Png),
            ),
            (
                "unittextures/tatex/shared00.png",
                encoded(&gradient(16, 8), Png),
            ),
            (
                "unittextures/tatex/teamtex.txt",
                b"Core\r\n\r\n  BigTeam \n".to_vec(),
            ),
        ];
        let mut palette = vec![0u8; 256 * 4];
        palette[3 * 4..3 * 4 + 3].copy_from_slice(&[10, 20, 30]);
        palette[7 * 4..7 * 4 + 3].copy_from_slice(&[200, 100, 50]);
        InMemory {
            files: files
                .into_iter()
                .map(|(path, bytes)| (path.to_string(), bytes))
                .collect(),
            palette: Some(palette),
        }
    }

    /// Every file under `dir`, relative, lower case and with forward slashes,
    /// sorted. Lower case because a case-insensitive filesystem puts
    /// `Objects3D/a.s3o` and `objects3d/b.s3o` in one folder and a sensitive
    /// one in two, and the engine lowercases every name when it checksums an
    /// archive, so the case is not part of what two players compare.
    fn written(dir: &Path) -> Vec<(String, Vec<u8>)> {
        fn walk(root: &Path, at: &Path, out: &mut Vec<(String, Vec<u8>)>) {
            for entry in std::fs::read_dir(at).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(root, &path, out);
                } else {
                    let rel = path.strip_prefix(root).unwrap();
                    let rel: Vec<String> = rel
                        .components()
                        .map(|c| c.as_os_str().to_string_lossy().into_owned())
                        .collect();
                    out.push((rel.join("/").to_lowercase(), std::fs::read(&path).unwrap()));
                }
            }
        }
        let mut out = Vec::new();
        walk(dir, dir, &mut out);
        out.sort();
        out
    }

    /// The fixed game converted by compat writer `writer`, as every file
    /// written.
    fn convert_the_game(name: &str, writer: u32) -> (Convert3doOutput, Vec<(String, Vec<u8>)>) {
        convert_game(&a_game(), name, writer)
    }

    /// `game` converted by compat writer `writer`, as every file written.
    fn convert_game(
        game: &InMemory,
        name: &str,
        writer: u32,
    ) -> (Convert3doOutput, Vec<(String, Vec<u8>)>) {
        let dir = std::env::temp_dir().join(format!("cbx-{name}-{writer}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut out = Convert3doOutput::default();
        convert_files(game, &dir, &mut out, writer);
        let files = written(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        (out, files)
    }

    fn group<'a>(out: &'a Convert3doOutput, name: &str) -> &'a Group {
        out.groups
            .iter()
            .find(|g| g.folder == name)
            .unwrap_or_else(|| panic!("no group {name}"))
    }

    #[test]
    fn the_fixed_game_exercises_each_rule() {
        let (out, files) = convert_the_game("rules", coilbox_compat::WRITER);
        let paths: Vec<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        assert!(out.errors.is_empty(), "{:?}", out.errors);
        assert_eq!(
            out.models_found, 9,
            "flyer.3do is left for the game's own .s3o"
        );
        assert!(out.unreadable.contains_key("objects3d/broken.3do"));
        assert!(paths.contains(&"objects3d/armcom.s3o"), "{paths:?}");
        assert!(
            paths.contains(&"unittextures/3do/objects3d-a_b.png"),
            "{paths:?}"
        );
        assert!(
            paths.contains(&"unittextures/3do/objects3d-a_b-2.png"),
            "{paths:?}"
        );
        let top = group(&out, "objects3d");
        assert_eq!(
            top.missing_textures.keys().collect::<Vec<_>>(),
            ["nothere", "pcxonly"]
        );
        assert_eq!(top.palette_faces, 1, "entry 300 resolves to nothing");
        let huge = group(&out, "objects3d/huge");
        assert!(huge.tiles_that_did_not_fit.contains(&"big".to_string()));
        assert_eq!(huge.did_not_fit, ["one.3do (needs big, which did not fit)"]);
        assert_eq!(huge.models_written, 2);
    }

    /// Issue #4640, through the whole conversion: the `huge` folder's `big`
    /// tile is past the cap, and `three.3do` has a palette face. Writer 1 gave
    /// up that face's tile as well and drew the face grey, and writer 2 keeps
    /// it.
    #[test]
    fn an_overflowing_folder_keeps_its_palette_colours_from_writer_2() {
        let (old, _) = convert_the_game("palette-old", 1);
        let huge = group(&old, "objects3d/huge");
        assert_eq!(huge.tiles_that_did_not_fit, ["/palette/7", "big"]);
        assert_eq!(huge.palette_models, ["three.3do"]);

        let (new, _) = convert_the_game("palette-new", 2);
        let huge = group(&new, "objects3d/huge");
        assert_eq!(huge.tiles_that_did_not_fit, ["big"]);
        assert_eq!(huge.palette_faces, 0);
        assert!(huge.palette_models.is_empty());
        assert_eq!(huge.did_not_fit, ["one.3do (needs big, which did not fit)"]);
        assert_eq!(huge.models_written, 2);
    }

    /// Issue #4697, through the whole conversion: the game ships its own
    /// `flyer.s3o`, so writer 3 writes none of its own over it, and the rest of
    /// the `arm` folder is still converted.
    #[test]
    fn a_model_the_game_ships_as_an_s3o_is_not_written_from_writer_3() {
        let flyer = "objects3d/arm/deep/flyer.s3o";
        let (old, files) = convert_the_game("keep-old", 2);
        assert!(files.iter().any(|(p, _)| p == flyer));
        assert_eq!(old.models_found, 10);

        let (new, files) = convert_the_game("keep-new", 3);
        let paths: Vec<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        assert!(!paths.contains(&flyer), "{paths:?}");
        assert!(paths.contains(&"objects3d/arm/mech.s3o"), "{paths:?}");
        assert_eq!(new.models_found, 9);
        assert_eq!(group(&new, "objects3d/arm").models_written, 1);
        assert_eq!(new.models_written, old.models_written - 1);
    }

    /// Issue #4642: the conversion says which palette it read and where from,
    /// for the compat marker to record.
    #[test]
    fn a_conversion_records_the_palette_it_read() {
        let game = a_game();
        let (out, _) = convert_game(&game, "palette-record", coilbox_compat::WRITER);
        let record = out.palette.expect("a palette record");
        assert_eq!(record.source.as_deref(), Some(PALETTE_ARCHIVE));
        assert_eq!(
            record,
            coilbox_compat::Palette::of(game.palette.as_deref(), Some(PALETTE_ARCHIVE.into()))
        );
    }

    /// Another `palette.pal`, or none at all, changes the colours the faces
    /// that name no texture get, and the record says so.
    #[test]
    fn another_palette_or_none_is_recorded_as_such() {
        let (first, _) = convert_game(&a_game(), "palette-a", coilbox_compat::WRITER);
        let mut other = a_game();
        other.palette.as_mut().unwrap()[3 * 4] = 11;
        let (second, _) = convert_game(&other, "palette-b", coilbox_compat::WRITER);
        let (first, second) = (first.palette.unwrap(), second.palette.unwrap());
        assert!(!first.same_bytes(&second));

        let mut none = a_game();
        none.palette = None;
        let (out, _) = convert_game(&none, "palette-none", coilbox_compat::WRITER);
        assert_eq!(
            out.palette,
            Some(coilbox_compat::Palette {
                source: None,
                sha256: None
            })
        );
        assert_eq!(group(&out, "objects3d").palette_faces, 2, "both grey now");
    }

    /// Every file one conversion of the fixed game writes, hashed, for each
    /// compat writer. The models and sheets go into a compat mutator, which two
    /// players have to build byte for byte from one manifest (issue #4629). A
    /// manifest names its writer, so each writer's line has to stay as it is.
    /// A new writer adds a line.
    const GOLDEN: &[(u32, &str)] = &[
        (
            1,
            "1cb90a06ae50557d045180babf7177354f535bc188c8b45fe1a9b513061021e2",
        ),
        (
            2,
            "9a3e39f798db4c265b252fb6acadab8653f81735544764d9ac0d4f9779c4bf02",
        ),
        (
            3,
            "438e539e2546638f9a29237044b9f3d99a779f14f9dbdbc7fae5dddc4475bc09",
        ),
        (
            4,
            "438e539e2546638f9a29237044b9f3d99a779f14f9dbdbc7fae5dddc4475bc09",
        ),
        (
            5,
            "438e539e2546638f9a29237044b9f3d99a779f14f9dbdbc7fae5dddc4475bc09",
        ),
    ];

    #[test]
    fn a_fixed_game_converts_to_the_same_bytes() {
        use sha2::{Digest, Sha256};

        let built: Vec<(u32, String)> = (1..=coilbox_compat::WRITER)
            .map(|writer| {
                let (_, files) = convert_the_game("golden", writer);
                let mut hash = Sha256::new();
                for (path, bytes) in &files {
                    hash.update(path.as_bytes());
                    hash.update([0]);
                    hash.update((bytes.len() as u64).to_le_bytes());
                    hash.update(bytes);
                }
                let hex: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
                (writer, hex)
            })
            .collect();
        let recorded: Vec<(u32, String)> =
            GOLDEN.iter().map(|(w, h)| (*w, h.to_string())).collect();
        assert!(
            recorded == built,
            "the worker's conversion changed. If a line below is new, add it. If one \
             moved, keep the old bytes for that writer and put the change behind a new \
             coilbox_compat::WRITER:\n{built:#?}"
        );
    }

    #[test]
    fn reusing_a_sheet_from_before_the_row_fix_stamps_it_current() {
        let dir = std::env::temp_dir().join(format!("cbx-reuse-sheet-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let sheet_path = dir.join("objects3d.png");
        let record_path = dir.join("objects3d.json");
        std::fs::write(&sheet_path, b"png").unwrap();

        let packed = coilbox_3do_convert::pack(&[tile("a", 32)]).unwrap();
        let mut old = coilbox_3do_convert::Sheet::of(&packed, "objects3d.png");
        old.version = 1;
        std::fs::write(&record_path, old.write().unwrap()).unwrap();

        let reused = reusable_sheet(&record_path, &sheet_path, &["a"])
            .unwrap()
            .expect("covers every tile");
        assert_eq!(reused.version, coilbox_3do_convert::SHEET_VERSION);

        let on_disk =
            coilbox_3do_convert::Sheet::read(&std::fs::read(&record_path).unwrap()).unwrap();
        assert!(!on_disk.is_pre_top_rows());

        assert!(reusable_sheet(&record_path, &sheet_path, &["missing"])
            .unwrap()
            .is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
