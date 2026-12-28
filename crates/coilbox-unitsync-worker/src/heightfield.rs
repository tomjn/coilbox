//! The map's heights as the engine holds them, for the terrain check (issue
//! #1490).
//!
//! `heightmap.rs` renders the same infomap as a PNG for the 3D preview, and a
//! PNG read back through a canvas comes out eight bits deep. That cost the
//! check a tolerance of one step of the map's whole range, 2.7 elmos on Bismuth
//! Valley against the 7 a solar collector allows, spent on the reading rather
//! than on the ground.
//!
//! So the raw grid is written out as it comes off `GetInfoMap "height"`:
//! `(mapx+1) * (mapy+1)` little endian 16 bit words, row major, north row
//! first. `height = minHeight + word * (maxHeight - minHeight) / 65536`, which
//! is `CSMFMapFile::ReadHeightmap`'s own arithmetic, so a reader that follows it
//! holds exactly the number the engine holds and needs no tolerance at all.
//!
//! Cached on disk beside the PNGs and served over the asset protocol, because a
//! 32 by 32 elmo map is 33 MB of words and base64 on the bridge is no way to
//! move that.
//!
//! That size is also why these have a budget of their own, a small one, apart
//! from the one the rendered pictures beside them share (issues #1535 and
//! #1550). Every call sweeps the least recently used of them out of the way,
//! keeping the one it is answering with, and a map whose grid was swept is read
//! again the next time somebody opens it.

use crate::ffi::Unitsync;
use crate::heightmap::{meta_file, write_meta};
use crate::mapfile::MapFile;
use crate::minimap::map_cache_key;
use crate::model::HeightFieldOutput;
use coilbox_unitsync_worker::cached::{read_meta, CachedMeta, META_VERSION};
use std::path::{Path, PathBuf};

/// The suffix every one of these files carries, which is also the whole of what
/// the sweep below is allowed to delete.
const SUFFIX: &str = "-hf.bin";

/// How many bytes of raw height grids the cache holds, across every map (issue
/// #1535). The rendered pictures beside them have their own, much larger,
/// budget: see `minimap::PICTURE_BUDGET`.
///
/// The files are 3 MB for a 12 by 12 map and 33 MB for a 32 by 32 one, so
/// without a bound an author working through a map pack pays for every map they
/// opened once. 128 MB is four of the biggest maps or thirty ordinary ones,
/// which is more than anybody has open at a time.
///
/// The number can be this small because the miss is cheap. Reading Bismuth
/// Valley's grid and writing it out again is 120 ms of the worker's half second,
/// measured against the same call on a hit, so the cache saves a moment rather
/// than the work.
const BUDGET: u64 = 128 * 1024 * 1024;

/// Cache file for one map's raw heights: `<cache_dir>/<key>-hf.bin`. The `hf`
/// suffix keeps it clear of the minimap (`<key>-<mip>`) and heightmap
/// (`<key>-h<max_side>`) caches, which are PNGs of the same map.
fn cache_file(cache_dir: Option<&Path>, key: Option<&str>) -> Option<PathBuf> {
    Some(cache_dir?.join(format!("{}{SUFFIX}", key?)))
}

/// The raw grid as little endian bytes, which is what a `Uint16Array` in the
/// webview reads without a conversion pass.
fn to_le_bytes(raw: &[u16]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len() * 2);
    for word in raw {
        out.extend_from_slice(&word.to_le_bytes());
    }
    out
}

/// Write `map_name`'s full resolution heights to the cache and report the file,
/// with the world height bounds the words span (standalone unitsync session).
pub fn render(lib: &str, map_name: &str, cache_dir: Option<&Path>) -> HeightFieldOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return HeightFieldOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    render_with(&us, map_name, cache_dir)
}

/// [`render`] against a library that is already loaded, which is the seam the
/// tests use to count what a hit asks unitsync for.
fn render_with(us: &Unitsync, map_name: &str, cache_dir: Option<&Path>) -> HeightFieldOutput {
    us.init(false, 0);
    let _ = us.drain_errors();

    let key = map_cache_key(us, None, map_name);
    let cache = cache_file(cache_dir, key.as_deref());
    let meta_cache = meta_file(cache_dir, key.as_deref());
    // Read once, and only if something below needs it. See `crate::mapfile`.
    let fast = std::cell::OnceCell::new();
    let map_file = || fast.get_or_init(|| MapFile::read(us, map_name)).as_ref();
    // The size and world heights come off the map's archive, which takes seconds
    // for a large solid one. The height picture keeps the same four numbers, so
    // whichever of the two is read first keeps them for both.
    let held = meta_cache.as_deref().and_then(read_meta);
    let (bounds, dims) = match &held {
        Some(meta) => (
            Some((meta.min_height, meta.max_height)),
            Some((meta.width, meta.height)),
        ),
        None => (
            map_file()
                .and_then(MapFile::bounds)
                .or_else(|| us.height_bounds(map_name)),
            map_file()
                .map(MapFile::height_size)
                .or_else(|| us.heightmap_size(map_name)),
        ),
    };

    let result = (|| -> Result<(String, u32, u32), String> {
        let (w, h) = dims.ok_or_else(|| "no heightmap available".to_string())?;
        let file =
            cache.ok_or_else(|| "no cache directory to write the map's heights to".to_string())?;
        let name = file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .ok_or_else(|| "the heights cache file has no name".to_string())?;
        // Only a miss pays for the read: on a hit the file is already the
        // answer, and it is measured in tens of megabytes, so it is not read
        // back only to be thrown away. A hit is still a use, and the sweep
        // below reads recency off the file, so say so.
        // A file of the wrong length is a write that did not finish.
        if coilbox_thumb_cache::holds_len(&file, u64::from(w) * u64::from(h) * 2) {
            coilbox_thumb_cache::touch(&file);
        } else {
            let raw = crate::heightmap::read_heights(us, map_file(), map_name, w, h)
                .ok_or_else(|| "failed to read heightmap".to_string())?;
            coilbox_thumb_cache::write_whole(&file, &to_le_bytes(&raw))
                .map_err(|e| format!("failed to write the map's heights: {e}"))?;
        }
        // Now that this map's grid is the most recently used one, drop whatever
        // no longer fits (issue #1535). This file is never a candidate: it is
        // about to be fetched. A map whose grid does go loses its verdicts and
        // says so, rather than getting one off a file that is not there.
        if let Some(dir) = file.parent() {
            coilbox_thumb_cache::sweep(dir, &[SUFFIX], BUDGET, std::slice::from_ref(&file));
        }
        Ok((name, w, h))
    })();

    let errors = us.drain_errors();
    us.uninit();

    // Only a read that answered is kept, so a failure is read again next time.
    if let (None, Ok((_, w, h)), Some((min_height, max_height))) = (&held, &result, bounds) {
        write_meta(
            meta_cache.as_deref(),
            &CachedMeta {
                version: META_VERSION,
                width: *w,
                height: *h,
                min_height,
                max_height,
            },
        );
    }

    match result {
        Ok((file, w, h)) => HeightFieldOutput {
            file: Some(file),
            width: Some(w),
            height: Some(h),
            min_height: bounds.map(|(lo, _)| lo),
            max_height: bounds.map(|(_, hi)| hi),
            errors,
        },
        Err(e) => HeightFieldOutput {
            min_height: bounds.map(|(lo, _)| lo),
            max_height: bounds.map(|(_, hi)| hi),
            errors: std::iter::once(e).chain(errors).collect(),
            ..Default::default()
        },
    }
}

/// Print a height field error envelope to stdout (used on panic).
pub fn emit_error(msg: String) {
    let out = HeightFieldOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_words_little_endian() {
        // The order a `Uint16Array` reads on every platform coilbox ships on.
        assert_eq!(
            to_le_bytes(&[0, 1, 65535, 258]),
            vec![0, 0, 1, 0, 255, 255, 2, 1]
        );
    }

    #[test]
    fn names_the_cache_file_apart_from_the_pngs() {
        let file = cache_file(Some(Path::new("/cache")), Some("abc"));
        assert_eq!(file, Some(PathBuf::from("/cache/abc-hf.bin")));
    }

    #[test]
    fn has_no_cache_file_without_a_directory_or_a_key() {
        assert_eq!(cache_file(None, Some("abc")), None);
        assert_eq!(cache_file(Some(Path::new("/cache")), None), None);
    }

    // ---- a saved grid is whole, and is served without the map (issue #6838)

    use crate::ffi::stub::{calls, install, World};

    fn stub_session(tag: &str) -> (Unitsync, PathBuf) {
        let dir =
            std::env::temp_dir().join(format!("coilbox-heightfield-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        install(World::with_map(&dir.join("maps")));
        (Unitsync::stub(), dir.join("cache"))
    }

    /// Everything a height read asks the map for.
    fn reads() -> [usize; 4] {
        [
            calls("GetInfoMapSize"),
            calls("GetMapMinHeight"),
            calls("GetMapMaxHeight"),
            calls("GetInfoMap"),
        ]
    }

    fn json(out: &HeightFieldOutput) -> serde_json::Value {
        serde_json::to_value(out).unwrap()
    }

    fn done(cache: &Path) {
        let _ = std::fs::remove_dir_all(cache.parent().unwrap());
    }

    #[test]
    fn a_grid_cut_short_is_written_again() {
        let (us, cache) = stub_session("short");
        let first = render_with(&us, World::MAP, Some(&cache));
        let file = cache.join(first.file.as_deref().expect("a file"));
        let whole = std::fs::read(&file).unwrap();
        // The stub map's grid is 5 by 5 words.
        assert_eq!(whole.len(), 5 * 5 * 2);

        std::fs::write(&file, &whole[..20]).unwrap();
        let again = render_with(&us, World::MAP, Some(&cache));
        assert_eq!(std::fs::read(&file).unwrap(), whole);
        assert_eq!(json(&first), json(&again));
        done(&cache);
    }

    #[test]
    fn a_saved_grid_does_not_read_the_map() {
        let (us, cache) = stub_session("hit");
        let first = render_with(&us, World::MAP, Some(&cache));
        assert!(first.file.is_some(), "{:?}", first.errors);
        assert_eq!(reads(), [1, 1, 1, 1]);

        let second = render_with(&us, World::MAP, Some(&cache));
        assert_eq!(reads(), [1, 1, 1, 1], "a hit read the map again");
        assert_eq!(json(&first), json(&second));
        done(&cache);
    }

    /// The two reads share one record, and each still makes its own file.
    #[test]
    fn the_heights_and_the_height_picture_agree_whichever_is_read_first() {
        use crate::heightmap::render_with as picture;
        for heights_first in [true, false] {
            let (us, cache) = stub_session("shared");
            let (field, drawn) = if heights_first {
                let field = render_with(&us, World::MAP, Some(&cache));
                (field, picture(&us, World::MAP, Some(&cache), None))
            } else {
                let drawn = picture(&us, World::MAP, Some(&cache), None);
                (render_with(&us, World::MAP, Some(&cache)), drawn)
            };
            assert_eq!(reads(), [1, 1, 1, 2], "each reads the grid once");
            assert!(field.file.is_some() && drawn.file.is_some());
            let want = (Some(5), Some(5), Some(-20.5), Some(310.25));
            assert_eq!(
                (
                    field.width,
                    field.height,
                    field.min_height,
                    field.max_height
                ),
                want
            );
            assert_eq!(
                (
                    drawn.width,
                    drawn.height,
                    drawn.min_height,
                    drawn.max_height
                ),
                want
            );
            done(&cache);
        }
    }

    #[test]
    fn a_changed_archive_is_read_again() {
        let (us, cache) = stub_session("changed");
        render_with(&us, World::MAP, Some(&cache));
        let archive = cache
            .parent()
            .unwrap()
            .join("maps")
            .join(World::MAP_ARCHIVE);
        std::fs::write(&archive, b"a map archive, now a different size").expect("rewrite");

        render_with(&us, World::MAP, Some(&cache));
        assert_eq!(reads(), [2, 2, 2, 2]);
        done(&cache);
    }
}
