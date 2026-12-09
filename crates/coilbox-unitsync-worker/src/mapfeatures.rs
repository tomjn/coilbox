//! Lazy `--map-features` mode: every feature a map's `.smf` places, with its
//! rotation (issue #5837).
//!
//! The same block [`crate::smf::features`] reads for the catalog's geothermal
//! vents, in full. A map can place thousands of trees, and reading them means
//! decoding the map's archive, which for a solid `.sd7` is the slow part (see
//! [`crate::mapfile`]). So the answer is disk-cached under the map's identity and
//! a second ask never opens the archive.
//!
//! Only the file's own block. A map can also place features from Lua in its
//! archive, which this does not run.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::mapfile::MapFile;
use crate::model::{MapFeaturesOutput, PlacedFeature};
use crate::smf::{self, MapFeature};
use std::path::Path;

/// Read the features `map_name` places, in a standalone unitsync session.
pub fn render(lib: &str, map_name: &str, cache_dir: Option<&Path>) -> MapFeaturesOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return MapFeaturesOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let _ = us.drain_errors();
    let out = resolve(&us, map_name, cache_dir);
    us.uninit();
    out
}

/// Read a map's features in a session the caller has already initialised.
/// Answered from `cache_dir` when this map's identity has an entry there.
pub(crate) fn resolve(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
) -> MapFeaturesOutput {
    let key = infocache::map_features_key(us, map_name);
    let cache = cache_dir.zip(key.as_deref());
    if let Some((dir, key)) = cache {
        if let Some(hit) = infocache::read::<MapFeaturesOutput>(dir, key) {
            return hit;
        }
    }

    let out = match read(us, map_name) {
        Ok(found) => MapFeaturesOutput {
            features: placed(found),
            errors: us.drain_errors(),
        },
        Err(e) => MapFeaturesOutput {
            errors: std::iter::once(e).chain(us.drain_errors()).collect(),
            ..Default::default()
        },
    };
    // A map with no features is an answer and is remembered. A read that failed
    // is not, so a retry reads again.
    if let Some((dir, key)) = cache {
        if out.errors.is_empty() {
            infocache::write(dir, key, &out);
        }
    }
    out
}

/// The map's `.smf` feature block. An `.sd7` is read straight out of the archive
/// by [`MapFile`]. Every other kind of map, and an `.sd7` that read cannot take,
/// is mounted and read through the VFS, which is the one route that reaches a
/// folder map (`.sdd`) or a rapid package, neither of which `OpenArchive` opens.
fn read(us: &Unitsync, map_name: &str) -> Result<Vec<MapFeature>, String> {
    if let Some(found) = MapFile::read(us, map_name).and_then(|file| file.features().ok()) {
        return Ok(found);
    }
    let index = crate::minimap::map_index(us, map_name)
        .ok_or_else(|| format!("no map named \"{map_name}\" is installed"))?;
    let smf_name = us
        .map_file_name(index)
        .ok_or_else(|| format!("\"{map_name}\" names no map file"))?;
    let archive = us
        .map_archives(map_name)
        .into_iter()
        .next()
        .ok_or_else(|| format!("\"{map_name}\" has no archive"))?;
    if !us.add_all_archives(&archive) {
        return Err("this engine's libunitsync can't load map archives".into());
    }
    let bytes = us.read_vfs_file(&smf_name, smf::MAX_SMF_BYTES);
    us.remove_all_archives();
    let bytes = bytes.ok_or_else(|| format!("could not read {smf_name} out of {archive}"))?;
    smf::features(&bytes).map_err(|e| match e {
        smf::SmfError::NotAnSmf => format!("{smf_name} is not a map file"),
        smf::SmfError::Truncated => format!("{smf_name} is cut short or corrupt"),
    })
}

/// The read features as the frontend gets them. The type name is lowercased
/// because the engine lowercases it before it looks the feature def up, which
/// makes it the name the feature defs read answers under.
fn placed(found: Vec<MapFeature>) -> Vec<PlacedFeature> {
    found
        .into_iter()
        .map(|feature| PlacedFeature {
            kind: feature.kind.to_lowercase(),
            x: feature.x,
            y: feature.y,
            z: feature.z,
            rotation: feature.rotation,
        })
        .collect()
}

/// Print a map-features error envelope to stdout (used on the panic path in main).
pub fn emit_error(msg: String) {
    let out = MapFeaturesOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_type_name_is_lowercased_to_match_the_feature_defs() {
        let found = vec![MapFeature {
            kind: "TreeType0".into(),
            x: 1.0,
            y: 2.0,
            z: 3.0,
            rotation: 0.5,
        }];
        assert_eq!(
            placed(found),
            vec![PlacedFeature {
                kind: "treetype0".into(),
                x: 1.0,
                y: 2.0,
                z: 3.0,
                rotation: 0.5,
            }]
        );
    }

    /// The fixture map's `.smf`: three types, one of them in mixed case, and
    /// four features with rotations from a quarter turn each way to the edge of
    /// the 16 bit range.
    fn fixture_dir() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/map_features")
    }

    fn expected_fixture_features() -> Vec<PlacedFeature> {
        let at = |kind: &str, x, y, z, rotation| PlacedFeature {
            kind: kind.into(),
            x,
            y,
            z,
            rotation,
        };
        vec![
            at("treetype0", 1024.0, 30.0, 2048.0, 0.0),
            at("geovent", 4096.0, 12.5, 512.0, std::f32::consts::FRAC_PI_2),
            at(
                "fixture_rock",
                100.0,
                0.0,
                200.0,
                -std::f32::consts::FRAC_PI_2,
            ),
            at(
                "treetype0",
                300.0,
                5.0,
                400.0,
                std::f32::consts::PI * 32767.0 / 32768.0,
            ),
        ]
    }

    #[test]
    fn the_fixture_map_s_smf_gives_type_position_and_rotation_for_each_feature() {
        let bytes = std::fs::read(
            fixture_dir().join("maps/map-features-fixture.sdd/maps/placedfixture.smf"),
        )
        .expect("the fixture map file");
        let found = placed(smf::features(&bytes).expect("a readable feature block"));
        let expected = expected_fixture_features();
        assert_eq!(found.len(), expected.len());
        for (got, want) in found.iter().zip(&expected) {
            assert_eq!(got.kind, want.kind);
            assert_eq!((got.x, got.y, got.z), (want.x, want.y, want.z));
            assert!(
                (got.rotation - want.rotation).abs() < 1e-5,
                "{} turned {} not {}",
                got.kind,
                got.rotation,
                want.rotation
            );
        }
    }

    /// Copy `from` into `to`, folders and all.
    fn copy_tree(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).expect("create the folder");
        for entry in std::fs::read_dir(from).expect("read the folder").flatten() {
            let target = to.join(entry.file_name());
            if entry.path().is_dir() {
                copy_tree(&entry.path(), &target);
            } else {
                std::fs::copy(entry.path(), &target).expect("copy the file");
            }
        }
    }

    /// The whole read against the real engine, on the fixture map, which is a
    /// folder map (`.sdd`) and so goes through unitsync rather than the fast
    /// `.sd7` read. The second ask is answered from the cache.
    ///
    /// Needs an engine copy, so a normal run skips it. Run it with
    /// `COILBOX_MAPFEATURES_LIB=<engine folder>/libunitsync.dylib cargo nextest
    /// run -p coilbox-unitsync-worker --run-ignored only -E
    /// 'test(the_fixture_map_is_read_through_the_engine)'`.
    #[test]
    #[ignore = "needs an engine copy, named in COILBOX_MAPFEATURES_LIB"]
    fn the_fixture_map_is_read_through_the_engine() {
        let Some(lib) = std::env::var("COILBOX_MAPFEATURES_LIB")
            .ok()
            .filter(|v| !v.is_empty())
        else {
            eprintln!("did nothing: set COILBOX_MAPFEATURES_LIB to a libunitsync to run it");
            return;
        };
        let scratch =
            std::env::temp_dir().join(format!("coilbox-mapfeatures-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&scratch);
        copy_tree(&fixture_dir(), &scratch);
        let cache = scratch.join("cache");

        let engine_dir = Path::new(&lib).parent().expect("the engine's folder");
        std::env::set_var("SPRING_ISOLATED", engine_dir);
        std::env::remove_var("COILBOX_EXTRA_DATADIRS");
        crate::enter_engine(&lib, scratch.to_str().expect("a UTF-8 path"));
        let us = unsafe { Unitsync::load(Path::new(&lib)) }.expect("unitsync");
        us.init(false, 0);
        let _ = us.drain_errors();

        let first = resolve(&us, "Map Features Fixture 1", Some(&cache));
        assert!(first.errors.is_empty(), "errors: {:?}", first.errors);
        let expected = expected_fixture_features();
        assert_eq!(first.features.len(), expected.len());
        for (got, want) in first.features.iter().zip(&expected) {
            assert_eq!(got.kind, want.kind);
            assert_eq!((got.x, got.y, got.z), (want.x, want.y, want.z));
            assert!((got.rotation - want.rotation).abs() < 1e-5);
        }
        assert_eq!(
            std::fs::read_dir(&cache).expect("the cache folder").count(),
            1,
            "the read left one entry"
        );

        // Take the map file away: only the cache can answer now.
        std::fs::remove_file(scratch.join("maps/map-features-fixture.sdd/maps/placedfixture.smf"))
            .expect("remove the map file");
        let again = resolve(&us, "Map Features Fixture 1", Some(&cache));
        assert_eq!(again.features, first.features);

        let missing = resolve(&us, "No Such Map 9", Some(&cache));
        assert!(missing.features.is_empty());
        assert_eq!(
            missing.errors,
            vec!["no map named \"No Such Map 9\" is installed".to_string()]
        );

        us.uninit();
        std::mem::forget(us);
        let _ = std::fs::remove_dir_all(&scratch);
    }

    #[test]
    fn the_frontend_gets_the_type_under_a_type_key() {
        let one = PlacedFeature {
            kind: "geovent".into(),
            x: 8.0,
            y: 0.0,
            z: 16.0,
            rotation: 0.0,
        };
        let json = serde_json::to_value(&one).unwrap();
        assert_eq!(json["type"], "geovent");
        assert!(json.get("kind").is_none());
    }
}
