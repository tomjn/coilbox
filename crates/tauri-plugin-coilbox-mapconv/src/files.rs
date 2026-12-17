//! The files a map's package holds, listed before it is written, and adding or
//! removing the ones an author brings: Lua, feature models, textures and sounds.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::archive::{archive_root, contents, is_left_out};
use crate::placer;

/// The folders under the map's root that files can be added to and removed from.
const ADD_FOLDERS: [&str; 9] = [
    "LuaGaia/Gadgets",
    "LuaRules/Gadgets",
    "LuaUI/Widgets",
    "mapconfig",
    "features",
    "objects3d",
    "unittextures",
    "sounds",
    "bitmaps",
];

/// One file the package will hold.
#[derive(Debug, Serialize)]
pub struct Listed {
    /// Its forward slash path in the archive.
    pub path: String,
    /// Where it is on disk.
    pub disk: String,
    pub size: u64,
    /// Whether it is in one of the [`ADD_FOLDERS`], so it can be removed.
    pub removable: bool,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    pub files: Vec<Listed>,
    /// Files `mapinfo.lua` names that are not there.
    pub missing: Vec<String>,
    /// Whether the `.smf` and `.smt` are both there.
    pub compiled: bool,
}

/// What [`add`] did.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    /// The files copied, by path under the map's root.
    pub added: Vec<String>,
    /// The files already there. When there is one and `replace` is not set,
    /// nothing is copied.
    pub existing: Vec<String>,
    /// Whether the map has gadgets the engine would not run.
    pub needs_handlers: bool,
}

/// The package of the map compiled as `<dir>/<name>.smf`, without writing it.
pub fn list(dir: &Path, name: &str) -> Result<Listing, String> {
    let name = name.trim();
    let contents = contents(dir, name)?;
    let files = contents
        .entries
        .into_iter()
        .map(|e| {
            let size = std::fs::metadata(&e.source)
                .map_err(|err| format!("could not read {}: {err}", e.source.display()))?
                .len();
            Ok(Listed {
                removable: in_add_folder(&e.archive_path),
                disk: e.source.to_string_lossy().into_owned(),
                path: e.archive_path,
                size,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let compiled = !name.is_empty()
        && ["smf", "smt"]
            .iter()
            .all(|ext| dir.join(format!("{name}.{ext}")).is_file());
    Ok(Listing {
        files,
        missing: contents.missing,
        compiled,
    })
}

fn in_add_folder(path: &str) -> bool {
    let path = path.to_ascii_lowercase();
    ADD_FOLDERS.iter().any(|folder| {
        path.strip_prefix(&folder.to_ascii_lowercase())
            .is_some_and(|rest| rest.starts_with('/'))
    })
}

/// A linked folder is left out of the package and may lead out of the map, so
/// nothing is written or removed through one.
fn refuse_linked(root: &Path, folder: &Path) -> Result<(), String> {
    for part in folder.ancestors().take_while(|p| *p != root) {
        if part.symlink_metadata().is_ok_and(|m| m.is_symlink()) {
            return Err(format!(
                "{} is a link, so what is in it is not packaged",
                part.display()
            ));
        }
    }
    Ok(())
}

/// Copy `sources` into `folder`, one of [`ADD_FOLDERS`], under the map that
/// compiles into `dir`.
pub fn add(dir: &Path, folder: &str, sources: &[PathBuf], replace: bool) -> Result<Added, String> {
    if !ADD_FOLDERS.contains(&folder) {
        return Err(format!(
            "\"{folder}\" is not a folder files can be added to"
        ));
    }
    let root = archive_root(dir);
    coilbox_portable::refuse_read_only(root)?;
    let mut out = Added::default();
    let mut copies = Vec::new();
    for source in sources {
        let name = source
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|_| source.is_file())
            .ok_or_else(|| format!("{} is not a file", source.display()))?;
        if is_left_out(name) {
            return Err(format!(
                "{name} is left out of packages, so it was not added"
            ));
        }
        let rel = format!("{folder}/{name}");
        let dest = placer::on_disk(root, &rel);
        refuse_linked(root, dest.parent().unwrap_or(root))?;
        if dest.is_dir() {
            return Err(format!("{rel} is a folder"));
        }
        if dest.symlink_metadata().is_ok() {
            out.existing.push(rel.clone());
        }
        copies.push((source, dest, rel));
    }
    if replace || out.existing.is_empty() {
        for (source, dest, rel) in copies {
            copy(source, &dest)?;
            out.added.push(rel);
        }
    }
    out.needs_handlers = placer::needs_handlers(root);
    Ok(out)
}

/// Copy through a file beside `dest` and rename it over, so a link at `dest` is
/// replaced rather than written through, and a file copied onto itself keeps its
/// contents. The name starts with a dot, so a package made meanwhile skips it.
fn copy(source: &Path, dest: &Path) -> Result<(), String> {
    let parent = dest.parent().ok_or("a file needs a folder")?;
    let name = dest.file_name().unwrap_or_default().to_string_lossy();
    let tmp = parent.join(format!(".{name}.coilbox-tmp"));
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    std::fs::copy(source, &tmp)
        .and_then(|_| std::fs::rename(&tmp, dest))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("could not copy {}: {e}", source.display())
        })
}

/// Delete the file the package holds at `path`, which must be in one of the
/// [`ADD_FOLDERS`].
pub fn remove(dir: &Path, path: &str) -> Result<(), String> {
    let rel = crate::sanitize_rel(path)
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .filter(|rel| in_add_folder(rel))
        .ok_or_else(|| format!("{path} cannot be removed from here"))?;
    let root = archive_root(dir);
    coilbox_portable::refuse_read_only(root)?;
    let file = placer::on_disk(root, &rel);
    refuse_linked(root, file.parent().unwrap_or(root))?;
    std::fs::remove_file(&file).map_err(|e| format!("could not remove {}: {e}", file.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::{pack_map, Format};

    /// A decompiled map with a compile in `maps/`. Returns `maps/`.
    fn project(tag: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "coilbox-mapconv-files-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        put(&root, "maps/MyMap.smf", "spring map file");
        put(&root, "maps/MyMap.smt", "spring tilefile");
        put(&root, "mapconfig/a.lua", "return {}");
        put(&root, "LuaGaia/Gadgets/weather.lua", "-- mine");
        put(
            &root,
            "maps/mapinfo.lua",
            "return { mapfile = \"MyMap.smf\", name = \"My map 1.0\", a = VFS.Include(\"mapconfig/a.lua\") }",
        );
        root.join("maps")
    }

    fn put(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn paths(listing: &Listing) -> Vec<&str> {
        listing.files.iter().map(|f| f.path.as_str()).collect()
    }

    fn done(maps: &Path) {
        let _ = std::fs::remove_dir_all(maps.parent().unwrap());
    }

    #[test]
    fn the_list_is_what_the_package_holds() {
        let maps = project("agree");
        let listing = list(&maps, "MyMap").unwrap();
        assert!(!maps.join("MyMap.sdz").exists(), "listing writes nothing");
        assert_eq!(
            paths(&listing),
            pack_map(&maps, "MyMap", Format::Sdz).unwrap().files
        );
        assert!(listing.compiled);
        assert!(listing.missing.is_empty(), "{:?}", listing.missing);
        let gadget = listing
            .files
            .iter()
            .find(|f| f.path == "LuaGaia/Gadgets/weather.lua")
            .unwrap();
        assert_eq!(gadget.size, 7);
        assert!(gadget.removable);
        assert!(Path::new(&gadget.disk).is_file());
        for fixed in ["mapinfo.lua", "maps/MyMap.smf", "maps/MyMap.smt"] {
            let file = listing.files.iter().find(|f| f.path == fixed).unwrap();
            assert!(!file.removable, "{fixed}");
        }
        done(&maps);
    }

    #[test]
    fn a_file_mapinfo_names_and_is_not_there_is_reported() {
        let maps = project("missing");
        let root = maps.parent().unwrap();
        put(
            root,
            "maps/mapinfo.lua",
            "return { mapfile = \"MyMap.smf\", sky = \"maps/nosky.dds\", w = \"bitmaps/foam.jpg\", c = \"bitmaps/caustics/caustic00.jpg\", v = \"1.0\", p = \"*.lua\", i = VFS.Include(\"maphelper/x.lua\"), x = VFS.Include(\"mapconfig/a.lua\") }",
        );
        put(
            root,
            "mapconfig/a.lua",
            "return { \"gone.tga\", \"GONE.tga\" }",
        );
        let listing = list(&maps, "MyMap").unwrap();
        assert_eq!(listing.missing, ["maps/nosky.dds", "gone.tga"]);
        done(&maps);
    }

    #[test]
    fn before_a_compile_the_other_files_are_listed() {
        let maps = project("uncompiled");
        for gone in ["MyMap.smf", "MyMap.smt", "mapinfo.lua"] {
            std::fs::remove_file(maps.join(gone)).unwrap();
        }
        for name in ["MyMap", ""] {
            let listing = list(&maps, name).unwrap();
            assert!(!listing.compiled);
            assert_eq!(
                paths(&listing),
                ["LuaGaia/Gadgets/weather.lua", "mapconfig/a.lua"]
            );
        }
        let nowhere = maps.parent().unwrap().join("nowhere/maps");
        assert!(list(&nowhere, "MyMap").unwrap().files.is_empty());
        done(&maps);
    }

    #[test]
    fn an_added_file_is_listed_and_asks_before_replacing() {
        let maps = project("add");
        let root = maps.parent().unwrap();
        put(root, "picked/b.lua", "return 1");
        let picked = [root.join("picked/b.lua")];

        let first = add(&maps, "mapconfig", &picked, false).unwrap();
        assert_eq!(first.added, ["mapconfig/b.lua"]);
        assert!(paths(&list(&maps, "MyMap").unwrap()).contains(&"mapconfig/b.lua"));

        put(root, "picked/b.lua", "return 2");
        let again = add(&maps, "mapconfig", &picked, false).unwrap();
        assert!(again.added.is_empty());
        assert_eq!(again.existing, ["mapconfig/b.lua"]);
        let text = || std::fs::read_to_string(root.join("mapconfig/b.lua")).unwrap();
        assert_eq!(text(), "return 1");

        assert_eq!(
            add(&maps, "mapconfig", &picked, true).unwrap().added,
            ["mapconfig/b.lua"]
        );
        assert_eq!(text(), "return 2");

        // A file picked from the folder it is added to keeps its contents.
        add(&maps, "mapconfig", &[root.join("mapconfig/b.lua")], true).unwrap();
        assert_eq!(text(), "return 2");

        assert!(add(&maps, "maps", &picked, false).is_err());
        put(root, "picked/.hidden", "x");
        assert!(add(&maps, "sounds", &[root.join("picked/.hidden")], false).is_err());
        done(&maps);
    }

    #[test]
    fn a_gadget_without_the_handler_loader_says_so() {
        let maps = project("handlers");
        let root = maps.parent().unwrap();
        put(root, "picked/rain.lua", "-- rain");
        let picked = [root.join("picked/rain.lua")];
        let added = add(&maps, "LuaGaia/Gadgets", &picked, false).unwrap();
        assert!(added.needs_handlers);
        let written = placer::write_handlers(root).unwrap();
        assert_eq!(written.written, ["LuaGaia/main.lua", "LuaGaia/draw.lua"]);
        assert!(!placer::needs_handlers(root));
        done(&maps);
    }

    #[test]
    fn only_a_file_in_an_add_folder_is_removed() {
        let maps = project("remove");
        let root = maps.parent().unwrap();
        for kept in [
            "mapinfo.lua",
            "maps/MyMap.smf",
            "LuaGaia/main.lua",
            "mapconfig/../maps/MyMap.smf",
        ] {
            assert!(remove(&maps, kept).is_err(), "{kept}");
        }
        assert!(maps.join("MyMap.smf").exists());
        remove(&maps, "mapconfig/a.lua").unwrap();
        assert!(!root.join("mapconfig/a.lua").exists());
        done(&maps);
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_written_or_removed_through_a_linked_folder() {
        let maps = project("linked");
        let root = maps.parent().unwrap();
        put(root, "outside/keep.wav", "w");
        std::os::unix::fs::symlink(root.join("outside"), root.join("sounds")).unwrap();
        put(root, "picked/a.wav", "a");
        assert!(add(&maps, "sounds", &[root.join("picked/a.wav")], false).is_err());
        assert!(remove(&maps, "sounds/keep.wav").is_err());
        assert!(root.join("outside/keep.wav").exists());
        done(&maps);
    }
}
