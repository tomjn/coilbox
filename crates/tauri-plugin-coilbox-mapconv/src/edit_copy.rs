//! Marks a decompiled copy of a map as an edit, so it is not the same map as
//! the archive it came from.
//!
//! The engine knows a map by its name and version from `mapinfo.lua`. A copy
//! unpacked beside the original with both unchanged is a second map claiming
//! the original's name. The copy's version gets an `-edit` suffix, which keeps
//! the name, so the copy still sorts beside the original.

use std::path::Path;

use coilbox_springlua::SpringLua;

use crate::luapatch::{apply, Key, Mode, Val};
use crate::mapinfo::lua_string;
use crate::project_files;

const SUFFIX: &str = "-edit";

/// The version the copy gets: the original's with `-edit` on the end, or `edit`
/// when the original has none.
pub fn edit_version(original: &str) -> String {
    let original = original.trim();
    if original.is_empty() {
        "edit".into()
    } else if original.ends_with(SUFFIX) {
        original.into()
    } else {
        format!("{original}{SUFFIX}")
    }
}

/// The `version` the map's `mapinfo.lua` in `root` evaluates to, as the engine
/// reads it: a number becomes its text.
fn version_in(root: &Path, src: &str) -> Result<String, String> {
    let value = SpringLua::new(root)
        .and_then(|lua| {
            lua.eval_expr_value(
                &format!("__lowerkeys((function()\n{src}\nend)())"),
                "mapinfo.lua",
            )
        })
        .map_err(|e| format!("could not evaluate mapinfo.lua: {e}"))?;
    Ok(value.get("version").map(lua_string).unwrap_or_default())
}

/// Give the map unpacked in `root` an edit version in its `mapinfo.lua`.
/// Returns the new version, or `None` when the folder has no `mapinfo.lua`.
pub fn mark_as_edit(root: &Path) -> Result<Option<String>, String> {
    project_files::refuse_linked_root(root)?;
    let path = root.join("mapinfo.lua");
    let src = match std::fs::read_to_string(&path) {
        Ok(src) => src,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("could not read {}: {e}", path.display())),
    };
    // Its text would otherwise be copied into the map.
    project_files::refuse_way_out(root, &path)?;
    let version = edit_version(&version_in(root, &src)?);
    let patched = apply(
        &src,
        &[Key::Name("version".into())],
        &Val::Str(version.clone()),
        Mode::Set,
    )?;
    // The patch only edits text, so check the engine would read what we meant.
    if version_in(root, &patched)? != version {
        return Err("the new version did not read back from mapinfo.lua".into());
    }
    project_files::write(root, &path, patched)?;
    Ok(Some(version))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-edit-copy-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_version_gets_an_edit_suffix_once() {
        assert_eq!(edit_version("5.17"), "5.17-edit");
        assert_eq!(edit_version(" v2 "), "v2-edit");
        assert_eq!(edit_version("5.17-edit"), "5.17-edit");
        assert_eq!(edit_version(""), "edit");
    }

    #[test]
    fn a_copy_s_mapinfo_names_an_edit_version() {
        let dir = temp_dir("string");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "-- keep me\nlocal mapinfo = {\n  name = \"Acidic Quarry\",\n  version = \"5.17\",\n}\nreturn mapinfo\n",
        )
        .unwrap();
        assert_eq!(mark_as_edit(&dir).unwrap().as_deref(), Some("5.17-edit"));
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert!(src.contains("-- keep me"), "{src}");
        assert_eq!(version_in(&dir, &src).unwrap(), "5.17-edit");
    }

    #[test]
    fn a_numeric_or_missing_version_still_gets_one() {
        let dir = temp_dir("number");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { name = \"A\", version = 3 }\n",
        )
        .unwrap();
        assert_eq!(mark_as_edit(&dir).unwrap().as_deref(), Some("3-edit"));

        std::fs::write(dir.join("mapinfo.lua"), "return { name = \"A\" }\n").unwrap();
        assert_eq!(mark_as_edit(&dir).unwrap().as_deref(), Some("edit"));
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert_eq!(version_in(&dir, &src).unwrap(), "edit");
    }

    #[test]
    fn a_folder_without_mapinfo_is_left_alone() {
        let dir = temp_dir("none");
        assert_eq!(mark_as_edit(&dir).unwrap(), None);
        assert!(!dir.join("mapinfo.lua").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_mapinfo_is_not_copied_or_changed() {
        use crate::project_files::links::Outside;
        let dir = temp_dir("links");
        let outside = Outside::holding("return { version = \"1\" }\n");
        outside.link(&dir, &["mapinfo.lua"]);
        assert!(mark_as_edit(&dir).unwrap_err().contains("is a link"));
        outside.is_untouched();

        let copy = temp_dir("linked-root").join("map-edit.sdd");
        std::os::unix::fs::symlink(&dir, &copy).unwrap();
        std::fs::remove_file(dir.join("mapinfo.lua")).unwrap();
        std::fs::write(dir.join("mapinfo.lua"), "return {}").unwrap();
        assert!(mark_as_edit(&copy).unwrap_err().contains("is a link"));
        let src = std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap();
        assert_eq!(src, "return {}");
    }
}
