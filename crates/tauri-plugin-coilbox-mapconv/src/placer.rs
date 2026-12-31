//! Placed features written as Lua under the map's root, for a gadget to stand
//! on the map when a match starts.
//!
//! The common form is the feature placer: `mapconfig/featureplacer/config.lua`
//! gives an `objectlist`, and a gadget in `LuaGaia/Gadgets/` creates each row.
//! Coilbox writes the list, its own gadget (`lua/feature-placer/`), and the two
//! files the engine needs to start LuaGaia for a map.
//!
//! Every file written here starts with [`MARKER`]. A file without it is the
//! author's and is never overwritten or removed.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::features::{heading, Authored};
use crate::project_files;

/// The first line of every file coilbox writes here.
pub(crate) const MARKER: &str =
    "-- Written by coilbox from the map project. Edits here are overwritten.";

/// The gadget, compiled in so writing it needs nothing on disk.
const GADGET: &str =
    include_str!("../../../lua/feature-placer/luagaia/gadgets/coilbox_feature_placer.lua");

pub(crate) const SET: &str = "mapconfig/featureplacer/set.lua";
pub(crate) const CONFIG: &str = "mapconfig/featureplacer/config.lua";
const GADGETS: &str = "LuaGaia/Gadgets";
const GADGET_NAME: &str = "coilbox_feature_placer.lua";
/// The engine starts LuaGaia for a map only when both of these load. Without
/// `draw.lua`, `main.lua` is thrown away with it.
const HANDLERS: [&str; 2] = ["LuaGaia/main.lua", "LuaGaia/draw.lua"];

/// What a write or a removal did, by path under the map's root.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Placement {
    pub written: Vec<String>,
    pub removed: Vec<String>,
    /// Why the placed features were not written, when an author's file is in
    /// the way.
    pub kept: Option<String>,
}

/// `rel` under `root`, taking the spelling already on disk for each part. The
/// engine ignores case, so a second `luagaia/` beside `LuaGaia/` would be one
/// folder to it and two to a Linux disk.
pub(crate) fn on_disk(root: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(root.to_path_buf(), |dir, part| {
        let found = std::fs::read_dir(&dir).ok().and_then(|entries| {
            entries
                .flatten()
                .map(|e| e.file_name())
                .find(|name| name.to_str().is_some_and(|n| n.eq_ignore_ascii_case(part)))
        });
        match found {
            Some(name) => dir.join(name),
            None => dir.join(part),
        }
    })
}

/// The text of the file at `path`, `None` when there is none.
pub(crate) fn read_text(path: &Path) -> Result<Option<String>, String> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("could not read {}: {e}", path.display())),
    }
}

pub(crate) fn is_ours(text: &str) -> bool {
    text.lines()
        .next()
        .is_some_and(|line| line.trim_start_matches('\u{feff}').trim_end() == MARKER)
}

/// Write `text` at `rel` unless the author has a file there.
pub(crate) fn write_ours(
    root: &Path,
    rel: &str,
    text: &str,
    out: &mut Placement,
) -> Result<(), String> {
    let path = on_disk(root, rel);
    if read_text(&path)?.is_some_and(|old| !is_ours(&old)) {
        return Ok(());
    }
    project_files::write(root, &path, text)?;
    out.written.push(rel.into());
    Ok(())
}

/// Remove the file at `rel` if coilbox wrote it.
pub(crate) fn remove_ours(root: &Path, rel: &str, out: &mut Placement) -> Result<(), String> {
    let path = on_disk(root, rel);
    if read_text(&path)?.is_some_and(|text| is_ours(&text)) {
        project_files::remove(root, &path)?;
        out.removed.push(rel.into());
    }
    Ok(())
}

/// Whether the file at `rel` is the author's.
pub(crate) fn is_theirs(root: &Path, rel: &str) -> Result<bool, String> {
    Ok(read_text(&on_disk(root, rel))?.is_some_and(|text| !is_ours(&text)))
}

/// What Compile says of such a file.
pub(crate) fn left_alone(rel: &str) -> String {
    format!("{rel} was not written by coilbox, so it is left as it is.")
}

/// The files and folders in `LuaGaia/Gadgets/`.
fn gadgets(root: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(on_disk(root, GADGETS))
        .map(|entries| entries.flatten().map(|e| e.path()).collect())
        .unwrap_or_default()
}

/// Whether the map already has a placer of its own: a gadget coilbox did not
/// write that reads the list.
fn has_placer(root: &Path) -> Result<bool, String> {
    for path in gadgets(root) {
        if !path.is_file() {
            continue;
        }
        if let Some(text) = read_text(&path)? {
            if !is_ours(&text) && text.to_ascii_lowercase().contains(CONFIG) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// `text` as a double quoted Lua string.
pub(crate) fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            c if c.is_ascii_control() => out.push_str(&format!("\\{:03}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A place in elmos with two decimals. Whole elmos would leave a gap between two wall bays at 45
/// degrees, which are 90.51 long.
pub(crate) fn place(at: f64) -> f64 {
    // Adding 0 turns -0 into 0.
    (at * 100.0).round() / 100.0 + 0.0
}

/// The text of `set.lua`.
fn set_lua(features: &[Authored]) -> String {
    let rows: String = features
        .iter()
        .map(|f| {
            format!(
                "\t\t{{ name = {}, x = {}, z = {}, rot = {} }},\n",
                quoted(&f.name),
                place(f.x),
                place(f.z),
                heading(f.rot)
            )
        })
        .collect();
    format!(
        "{MARKER}\nreturn {{\n\tunitlist = {{}},\n\tbuildinglist = {{}},\n\tobjectlist = {{\n{rows}\t}},\n}}\n"
    )
}

/// The two files the engine needs to run a map's gadgets, where the author has
/// none of their own.
fn write_handler_files(root: &Path, out: &mut Placement) -> Result<(), String> {
    let handler = format!("{MARKER}\nVFS.Include(\"LuaGadgets/gadgets.lua\", nil, VFS.BASE)\n");
    for rel in HANDLERS {
        write_ours(root, rel, &handler, out)?;
    }
    Ok(())
}

/// Remove the handler files coilbox wrote, unless a gadget is left that they load.
pub(crate) fn clear_handlers(root: &Path, out: &mut Placement) -> Result<(), String> {
    if gadgets(root).is_empty() {
        for rel in HANDLERS {
            remove_ours(root, rel, out)?;
        }
    }
    Ok(())
}

/// Whether `root` has a gadget that the engine would not run, for want of one of
/// the files [`write_handlers`] writes.
pub fn needs_handlers(root: &Path) -> bool {
    !gadgets(root).is_empty() && HANDLERS.iter().any(|rel| !on_disk(root, rel).is_file())
}

/// Whether the engine starts LuaGaia for the map even where coilbox places no feature with
/// it: `main.lua` is the author's, or another gadget needs it. A game's own gadgets in
/// `LuaGaia/` then run too, and Splinter Faction has one that deletes the vents of the map
/// file. `draw.lua` does not count, because the synced half runs before the engine misses it.
pub(crate) fn runs_without_list(root: &Path) -> Result<bool, String> {
    let Some(main) = read_text(&on_disk(root, HANDLERS[0]))? else {
        return Ok(false);
    };
    let gadgets = gadgets(root);
    let only_list = matches!(&gadgets[..], [one] if one.file_name().is_some_and(|name| {
        name.eq_ignore_ascii_case(GADGET_NAME)
    }));
    Ok(!is_ours(&main) || !only_list)
}

/// Write the gadget handler loader on its own, for an author's own gadgets.
pub fn write_handlers(root: &Path) -> Result<Placement, String> {
    coilbox_portable::refuse_read_only(root)?;
    let mut out = Placement::default();
    write_handler_files(root, &mut out)?;
    Ok(out)
}

/// Write `features` as the feature placer's list under `root`, with what the
/// engine needs to place them. When the list or its `config.lua` is the
/// author's, nothing is written and [`Placement::kept`] says so.
pub fn write(root: &Path, features: &[Authored]) -> Result<Placement, String> {
    coilbox_portable::refuse_read_only(root)?;
    let mut out = Placement::default();
    let set = read_text(&on_disk(root, SET))?;
    if set.is_some_and(|text| !is_ours(&text)) {
        out.kept = Some(format!(
            "The placed features were not written. {SET} was not written by coilbox, so it is left as it is. Move or delete it to write them."
        ));
        return Ok(out);
    }
    // An author's `config.lua` that includes `set.lua` still reads the list.
    let config = read_text(&on_disk(root, CONFIG))?;
    if config.is_some_and(|text| {
        !is_ours(&text) && !text.to_ascii_lowercase().contains("featureplacer/set.lua")
    }) {
        out.kept = Some(format!(
            "The placed features were not written. {CONFIG} was not written by coilbox and does not include set.lua. Move or delete it to write them."
        ));
        return Ok(out);
    }
    write_ours(root, SET, &set_lua(features), &mut out)?;
    write_ours(
        root,
        CONFIG,
        &format!("{MARKER}\nreturn VFS.Include(\"{SET}\")\n"),
        &mut out,
    )?;
    write_handler_files(root, &mut out)?;
    let gadget = format!("{GADGETS}/{GADGET_NAME}");
    if has_placer(root)? {
        remove_ours(root, &gadget, &mut out)?;
    } else {
        write_ours(root, &gadget, GADGET, &mut out)?;
    }
    Ok(out)
}

/// Remove the files coilbox wrote under `root`. The two handler files stay
/// while the author has gadgets of their own that they load.
pub fn clear(root: &Path) -> Result<Placement, String> {
    let mut out = Placement::default();
    let gadget = format!("{GADGETS}/{GADGET_NAME}");
    let mut ours = Vec::new();
    for rel in [SET, CONFIG, gadget.as_str(), HANDLERS[0], HANDLERS[1]] {
        if read_text(&on_disk(root, rel))?.is_some_and(|text| is_ours(&text)) {
            ours.push(rel);
        }
    }
    if ours.is_empty() {
        return Ok(out);
    }
    coilbox_portable::refuse_read_only(root)?;
    remove_ours(root, &gadget, &mut out)?;
    clear_handlers(root, &mut out)?;
    remove_ours(root, CONFIG, &mut out)?;
    remove_ours(root, SET, &mut out)?;
    for rel in ["mapconfig/featureplacer", "mapconfig", GADGETS, "LuaGaia"] {
        project_files::remove_empty_folder(root, &on_disk(root, rel));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-placer-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn put(dir: &Path, rel: &str, text: &str) {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn text(dir: &Path, rel: &str) -> String {
        std::fs::read_to_string(dir.join(rel)).unwrap()
    }

    fn authored(name: &str, x: f64, z: f64, rot: f64) -> Authored {
        Authored {
            name: name.into(),
            x,
            z,
            rot,
        }
    }

    const ALL: [&str; 5] = [
        SET,
        CONFIG,
        "LuaGaia/main.lua",
        "LuaGaia/draw.lua",
        "LuaGaia/Gadgets/coilbox_feature_placer.lua",
    ];

    #[test]
    fn the_written_list_reads_back_at_the_places_and_angles_placed() {
        let dir = project("round-trip");
        let mut placed = Vec::new();
        let mut rot: f64 = -400.0;
        while rot < 800.0 {
            placed.push(authored("Rock", 100.4, 200.5, rot));
            rot += 7.3;
        }
        placed.push(authored(
            "a_name_far_longer_than_a_map_file_can_hold_at_all",
            11.0,
            12.0,
            90.0,
        ));
        let out = write(&dir, &placed).unwrap();
        assert_eq!(out.written, ALL.map(String::from));
        assert_eq!(out.kept, None);

        let read = crate::features::read(&dir, "");
        assert!(read.errors.is_empty(), "{:?}", read.errors);
        assert_eq!(read.features.len(), placed.len());
        let step = std::f64::consts::PI / 32768.0;
        for (got, want) in read.features.iter().zip(&placed) {
            assert_eq!(got.kind, want.name.to_lowercase());
            assert_eq!((got.x, got.z), (want.x, want.z));
            let apart = (got.rotation - want.rot.to_radians()).rem_euclid(std::f64::consts::TAU);
            assert!(
                apart.min(std::f64::consts::TAU - apart) <= step,
                "{} read back as {}",
                want.rot,
                got.rotation
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_list_is_written_as_the_ticket_shows_it() {
        assert_eq!(
            set_lua(&[
                authored("agorm_rock5", 5809.2, -0.001, 90.0),
                authored("wall", 90.5096, 64.0, 0.0),
            ]),
            format!(
                "{MARKER}\nreturn {{\n\tunitlist = {{}},\n\tbuildinglist = {{}},\n\tobjectlist = {{\n\t\t{{ name = \"agorm_rock5\", x = 5809.2, z = 0, rot = 16384 }},\n\t\t{{ name = \"wall\", x = 90.51, z = 64, rot = 0 }},\n\t}},\n}}\n"
            )
        );
        assert_eq!(quoted("a\"b\\c\nd"), "\"a\\\"b\\\\c\\010d\"");
    }

    #[test]
    fn the_gadget_is_coilbox_s_and_marked() {
        assert!(is_ours(GADGET));
    }

    #[test]
    fn a_placer_the_map_has_stops_a_second_one() {
        let dir = project("own-placer");
        write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        // The author's arrives after coilbox's was written.
        put(
            &dir,
            "LuaGaia/Gadgets/FP_featureplacer.lua",
            "local cfg = VFS.Include('MapConfig/featureplacer/config.lua')",
        );
        let out = write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        assert_eq!(out.removed, ["LuaGaia/Gadgets/coilbox_feature_placer.lua"]);
        assert!(!dir
            .join("LuaGaia/Gadgets/coilbox_feature_placer.lua")
            .exists());
        assert!(
            text(&dir, SET).contains("rock"),
            "the list is still written"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_author_s_own_list_is_left_alone() {
        let dir = project("own-set");
        put(&dir, SET, "return { objectlist = {} }\n");
        let out = write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        assert!(out.written.is_empty());
        assert!(out.kept.unwrap().contains(SET));
        assert_eq!(text(&dir, SET), "return { objectlist = {} }\n");
        assert!(!dir.join(CONFIG).exists());
        assert!(!dir.join("LuaGaia").exists());
        assert_eq!(clear(&dir).unwrap(), Placement::default());
        assert!(dir.join(SET).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_author_s_config_is_left_alone() {
        let dir = project("own-config");
        put(&dir, CONFIG, "return { objectlist = {} }\n");
        let out = write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        assert!(out.kept.unwrap().contains(CONFIG));
        assert!(!dir.join(SET).exists());

        // One that includes the list is left too, and the list is written.
        let includes = "return VFS.Include(\"mapconfig/featureplacer/set.lua\")\n";
        put(&dir, CONFIG, includes);
        let out = write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        assert_eq!(out.kept, None);
        assert!(!out.written.contains(&CONFIG.to_string()));
        assert_eq!(text(&dir, CONFIG), includes);
        assert!(dir.join(SET).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_author_s_handler_is_left_alone() {
        let dir = project("own-main");
        put(&dir, "luagaia/Main.lua", "-- mine\n");
        write(&dir, &[]).unwrap();
        assert_eq!(text(&dir, "luagaia/Main.lua"), "-- mine\n");
        let folders: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|n| n.eq_ignore_ascii_case("luagaia"))
            .collect();
        assert_eq!(folders, ["luagaia"], "no second folder under another case");
        clear(&dir).unwrap();
        assert_eq!(text(&dir, "luagaia/Main.lua"), "-- mine\n");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn choosing_another_way_removes_what_coilbox_wrote() {
        let dir = project("clear");
        write(&dir, &[authored("rock", 1.0, 2.0, 0.0)]).unwrap();
        let out = clear(&dir).unwrap();
        assert_eq!(out.removed.len(), ALL.len());
        assert!(!dir.join("LuaGaia").exists());
        assert!(!dir.join("mapconfig").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_handlers_stay_while_the_author_has_a_gadget_they_load() {
        let dir = project("clear-keeps");
        write(&dir, &[]).unwrap();
        put(&dir, "LuaGaia/Gadgets/weather.lua", "-- mine\n");
        clear(&dir).unwrap();
        assert!(dir.join("LuaGaia/main.lua").exists());
        assert!(dir.join("LuaGaia/draw.lua").exists());
        assert!(!dir
            .join("LuaGaia/Gadgets/coilbox_feature_placer.lua")
            .exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn luagaia_runs_without_the_list_where_something_else_needs_it() {
        let dir = project("runs");
        let runs = || runs_without_list(&dir).unwrap();
        assert!(!runs());
        write(&dir, &[]).unwrap();
        assert!(!runs(), "only the list needs it");
        put(&dir, "LuaGaia/Gadgets/weather.lua", "-- mine\n");
        assert!(runs());
        clear(&dir).unwrap();
        assert!(runs(), "it stays when the list goes");
        std::fs::remove_file(dir.join("LuaGaia/main.lua")).unwrap();
        assert!(!runs(), "nothing starts the gadget");

        std::fs::remove_file(dir.join("LuaGaia/Gadgets/weather.lua")).unwrap();
        write(&dir, &[]).unwrap();
        put(&dir, "LuaGaia/main.lua", "-- mine\n");
        assert!(runs());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn links_are_replaced_and_nothing_is_done_in_a_linked_folder() {
        use crate::project_files::links::Outside;
        let dir = project("links");
        // Coilbox replaces only its own files, which the file outside looks like.
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        outside.link(&dir, &ALL);
        write(&dir, &[]).unwrap();
        outside.is_replaced(&dir, &ALL);
        outside.link(&dir, &ALL);
        assert_eq!(clear(&dir).unwrap().removed.len(), ALL.len());
        outside.is_untouched();

        outside.link_folder(&dir, "LuaGaia");
        assert!(write(&dir, &[]).is_err());
        assert!(write_handlers(&dir).is_err());
        let main = "theirs";
        assert!(remove_ours(&dir, &format!("LuaGaia/{main}"), &mut Placement::default()).is_err());
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
