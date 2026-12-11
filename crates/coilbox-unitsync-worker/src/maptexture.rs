//! `--map-texture`: one of a map's `resources` textures, found the way the
//! engine finds it and decoded to a PNG the webview can draw (issue #5862).
//!
//! The engine reads each name from `resources` in `mapinfo.lua` and looks for
//! it as written, then under `maps/` (`FIND_MAP_TEXTURE` in
//! `rts/Map/MapInfo.cpp`). Only `detailTex` has a picture of its own when the
//! map names none: `bitmaps/detailtex2.bmp` from the engine's base content.

use std::path::Path;

use crate::archive::{resolve_open_path, SKYBOX_CAP};
use crate::ffi::Unitsync;
use crate::model::{DetailNormals, MapTextureOutput};
use crate::texture::{decode_texture, png_data_url};

/// A texture file is read up to the size a skybox is, since both are whole
/// pictures read out of a map archive.
const TEXTURE_CAP: usize = SKYBOX_CAP;

/// The engine's own detail texture, used when a map names none
/// (`CMapInfo::ReadSMF`, with `detailtex2.bmp` looked for under `bitmaps/`).
pub const BASE_DETAIL_TEX: &str = "bitmaps/detailtex2.bmp";

/// The base content archive that holds [`BASE_DETAIL_TEX`]. A map's own
/// archive set does not always reach it, though the engine always mounts it.
const BASE_BITMAPS_ARCHIVE: &str = "bitmaps.sdz";

/// The resource whose read also carries the map's `splats` table.
const SPLAT_DISTRIBUTION: &str = "splatDistrTex";

/// The picture the engine draws for `key` when the map names none, if it has
/// one. Matched case-insensitively, as the engine's Lua tables are.
pub fn engine_default(key: &str) -> Option<&'static str> {
    key.eq_ignore_ascii_case("detailTex")
        .then_some(BASE_DETAIL_TEX)
}

/// The VFS paths to try for a map's `resources.<key>`, in order: the name as
/// the map wrote it, the same under `maps/`, and the engine's default.
pub fn candidates(key: &str, named: Option<&str>) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(name) = named.map(|n| n.trim().replace('\\', "/")) {
        let name = name.trim_start_matches('/');
        if !name.is_empty() {
            out.push(name.to_string());
            out.push(format!("maps/{name}"));
        }
    }
    out.extend(engine_default(key).map(String::from));
    out
}

/// Read `resources.<key>` for `map`, or the engine's default for `key` when
/// there is no map or the map names none.
pub fn map_texture(lib: &str, map: Option<&str>, key: &str) -> MapTextureOutput {
    match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(us) => map_texture_in(&us, map, key),
        Err(e) => MapTextureOutput {
            errors: vec![e],
            ..Default::default()
        },
    }
}

fn map_texture_in(us: &Unitsync, map: Option<&str>, key: &str) -> MapTextureOutput {
    us.init(false, 0);
    let errors = us.drain_errors();

    // The Lua parser reads mapinfo.lua from the VFS, so mount the map first.
    let mut named = None;
    let mut splats = None;
    let mut detail_normals = None;
    if let Some(first) = map.and_then(|m| us.map_archives(m).into_iter().next()) {
        us.add_all_archives(&first);
        named = us.map_resource_name(key);
        if key.eq_ignore_ascii_case(SPLAT_DISTRIBUTION) {
            splats = Some(us.map_splat_channels());
            detail_normals = us
                .map_detail_normal_names()
                .and_then(|(names, alpha)| DetailNormals::from_listed(&names, alpha));
        }
    }
    // Mount and parse diagnostics are per-map noise, not a failure here.
    let _ = us.drain_errors();

    let mut out = MapTextureOutput {
        errors,
        ..Default::default()
    };
    // A map named but not mounted still has the engine's splat defaults.
    if key.eq_ignore_ascii_case(SPLAT_DISTRIBUTION) {
        out.splats = Some(splats.unwrap_or_default());
        out.detail_normals = detail_normals;
    }
    for path in candidates(key, named.as_deref()) {
        let mut bytes = us
            .read_vfs_file(&path, TEXTURE_CAP)
            .filter(|b| !b.is_empty());
        if bytes.is_none() && Some(path.as_str()) == engine_default(key) {
            bytes = base_file(us, &path);
        }
        let png = bytes.and_then(|b| {
            let ext = path.rsplit('.').next().unwrap_or_default();
            let picture = decode_texture(ext, &b)?;
            coilbox_texture::encode_png(&coilbox_texture::fit_for_preview(
                coilbox_texture::as_the_engine_holds_it(ext, picture),
            ))
        });
        if let Some(png) = png {
            out.data_url = Some(png_data_url(&png));
            out.path = Some(path);
            break;
        }
    }
    let _ = us.drain_errors();
    us.uninit();
    out
}

/// Read `path` straight out of the engine's base bitmaps archive, for a map
/// whose own archive set leaves it out of the VFS.
fn base_file(us: &Unitsync, path: &str) -> Option<Vec<u8>> {
    let open = resolve_open_path(us, BASE_BITMAPS_ARCHIVE)?;
    let handle = us.open_archive(&open)?;
    let member = us
        .list_archive_files(handle)
        .into_iter()
        .map(|(p, _)| p)
        .find(|p| p.eq_ignore_ascii_case(path));
    let bytes = member
        .and_then(|m| us.read_archive_member(handle, &m, TEXTURE_CAP))
        .filter(|(size, _)| *size as usize <= TEXTURE_CAP)
        .map(|(_, bytes)| bytes);
    us.close_archive(handle);
    bytes
}

/// Print a map texture error envelope to stdout (used on panic).
pub fn emit_map_texture_error(msg: String) {
    let out = MapTextureOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_named_detail_texture_is_tried_as_written_then_under_maps_then_the_engine_s() {
        assert_eq!(
            candidates("detailTex", Some("detail.bmp")),
            ["detail.bmp", "maps/detail.bmp", BASE_DETAIL_TEX]
        );
    }

    #[test]
    fn a_map_that_names_no_detail_texture_gets_the_engine_s() {
        assert_eq!(candidates("detailTex", None), [BASE_DETAIL_TEX]);
        assert_eq!(candidates("detailtex", Some("  ")), [BASE_DETAIL_TEX]);
    }

    #[test]
    fn backslashes_in_a_name_become_vfs_slashes() {
        assert_eq!(
            candidates("detailTex", Some("maps\\Grain.dds"))[0],
            "maps/Grain.dds"
        );
    }

    use crate::ffi::stub::{install, World};

    /// A library whose `mapinfo.lua` holds only these `resources` strings and
    /// booleans.
    fn resources(strings: &[(&str, &str)], bools: &[(&str, bool)]) -> Unitsync {
        let key = |k: &str| format!("resources/{k}");
        install(World {
            lua_strings: strings
                .iter()
                .map(|(k, v)| (key(k), v.to_string()))
                .collect(),
            lua_bools: bools.iter().map(|(k, v)| (key(k), *v)).collect(),
            ..World::default()
        });
        Unitsync::stub()
    }

    fn listed(us: &Unitsync) -> Option<DetailNormals> {
        let (names, alpha) = us.map_detail_normal_names()?;
        DetailNormals::from_listed(&names, alpha)
    }

    #[test]
    fn reads_numbered_detail_normals_and_their_alpha_flag() {
        let us = resources(
            &[
                ("splatDetailNormalTex1", "rock.png"),
                ("splatDetailNormalTex2", "grass.dds"),
            ],
            &[("splatDetailNormalDiffuseAlpha", true)],
        );
        assert_eq!(
            listed(&us),
            Some(DetailNormals {
                count: 2,
                alpha: true
            })
        );
        assert_eq!(
            us.map_resource_name("splatDetailNormalTex2").as_deref(),
            Some("grass.dds")
        );
        assert_eq!(us.map_resource_name("splatDetailNormalTex3"), None);

        let us = resources(&[("splatDetailNormalTex1", "rock.png")], &[]);
        assert_eq!(listed(&us).map(|d| d.alpha), Some(false));
    }

    #[test]
    fn the_table_form_of_detail_normals_wins_over_numbered_keys() {
        let us = resources(
            &[
                ("splatDetailNormalTex/1", "a.dds"),
                ("splatDetailNormalTex/2", "b.dds"),
                ("splatDetailNormalTex/3", "c.dds"),
                ("splatDetailNormalTex/4", "d.dds"),
                ("splatDetailNormalTex/5", "e.dds"),
                ("splatDetailNormalTex1", "ignored.png"),
            ],
            &[("splatDetailNormalTex/alpha", true)],
        );
        assert_eq!(
            listed(&us),
            Some(DetailNormals {
                count: 4,
                alpha: true
            })
        );
        assert_eq!(
            us.map_resource_name("splatDetailNormalTex1").as_deref(),
            Some("a.dds")
        );
    }

    #[test]
    fn a_map_without_detail_normal_names_has_none() {
        let us = resources(&[("splatDistrTex", "distr.png")], &[]);
        assert_eq!(listed(&us), None);
        // The engine reads from 1 and stops at the first number missing.
        let us = resources(&[("splatDetailNormalTex2", "b.png")], &[]);
        assert_eq!(listed(&us), None);
    }

    #[test]
    fn only_the_detail_texture_has_an_engine_default() {
        assert_eq!(
            candidates("splatDetailTex", Some("splat.dds")),
            ["splat.dds", "maps/splat.dds"]
        );
        assert!(candidates("splatDistrTex", None).is_empty());
    }
}
