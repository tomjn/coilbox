//! A `.bos` on disk, with the files it `#include`s and the `.cob` beside it, so
//! one loaded from a folder converts exactly as it does out of its game.
//!
//! The folder above the nearest `scripts/` stands in for the game archive's
//! root, and the includes are found by the same `find_includes` the game import
//! uses. Names match regardless of case, since Total Annihilation's scripts
//! name `EXPTYPE.H` for a file called `exptype.h`.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The largest script or header read, matching the game import in the
/// unitsync worker.
const FILE_CAP: u64 = 1024 * 1024;

/// A script or header as text. BOS predates UTF-8, so anything else is
/// replaced rather than refused.
pub fn read_text(path: &Path) -> Result<String, String> {
    read_capped(path).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

fn read_capped(path: &Path) -> Result<Vec<u8>, String> {
    let shown = path.display();
    let len = std::fs::metadata(path)
        .map_err(|e| format!("could not read {shown}: {e}"))?
        .len();
    if len > FILE_CAP {
        return Err(format!(
            "{shown} is {len} bytes, more than the {FILE_CAP} a unit script may be"
        ));
    }
    std::fs::read(path).map_err(|e| format!("could not read {shown}: {e}"))
}

/// The game folder a script on disk belongs to, and the script's path inside
/// it, which is its name in the game's archive: `scripts/carrier.bos`. The game
/// folder is the one holding the nearest `scripts/` above the script. A script
/// in no `scripts/` folder is taken as sitting at the root.
pub fn locate(bos: &Path) -> (PathBuf, String) {
    let file = bos
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let dir = bos.parent().unwrap_or_else(|| Path::new("."));
    let root = dir
        .ancestors()
        .find(|d| {
            d.file_name()
                .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("scripts"))
        })
        .and_then(Path::parent);
    match root.and_then(|root| Some((root, bos.strip_prefix(root).ok()?))) {
        Some((root, rel)) => (root.to_path_buf(), slashed(rel)),
        None => (dir.to_path_buf(), file),
    }
}

/// The files `source`, the script at `name` under `root`, includes, keyed by
/// their paths under `root`. A name found nowhere is left out, and the
/// converter reports it as missing.
pub fn includes(source: &str, root: &Path, name: &str) -> HashMap<String, String> {
    let compiler_dirs = compiler_dirs(root);
    coilbox_bos2lua::find_includes_with(source, name, &compiler_dirs, |candidate| {
        read_in(root, candidate)
    })
    .into_iter()
    .map(|found| (found.path, found.text))
    .collect()
}

/// The file at `candidate`, a normalised path under `root`, as its own path
/// under `root` and its text.
fn read_in(root: &Path, candidate: &str) -> Option<(String, String)> {
    let path = find(root, candidate)?;
    let text = read_text(&path).ok()?;
    Some((slashed(path.strip_prefix(root).ok()?), text))
}

/// Finds the headers of a script for the compiler, one at a time, in the places
/// [`includes`] looks.
pub struct Headers {
    root: PathBuf,
    /// Whether the script is in no `scripts/` folder, so that nothing says where
    /// its game begins.
    loose: bool,
    /// Listed when the first header is asked for, because the BOS the
    /// decompiler checks has none.
    compiler_dirs: OnceCell<Vec<String>>,
}

impl Headers {
    /// For the script `name` under `root`, as [`locate`] gives them.
    pub fn new(root: PathBuf, name: &str) -> Self {
        Headers {
            root,
            loose: !name.contains('/'),
            compiler_dirs: OnceCell::new(),
        }
    }

    /// The file `wanted` names when the file `from` includes it, as its name and
    /// its text.
    pub fn find(&self, wanted: &str, from: &str) -> Option<(String, String)> {
        let dirs = self.compiler_dirs.get_or_init(|| compiler_dirs(&self.root));
        // Before the search, which has no folder above the script to look in.
        self.above(wanted, from).or_else(|| {
            coilbox_bos2lua::find_include(wanted, from, dirs, |candidate| {
                read_in(&self.root, candidate)
            })
        })
    }

    /// The file `wanted` names from the folder of `from`, when that is out of a
    /// loose script's own folder. A script in `units/` can include
    /// `../common.h` with no `scripts/` folder in sight.
    fn above(&self, wanted: &str, from: &str) -> Option<(String, String)> {
        let wanted = wanted.replace('\\', "/");
        let name = match from.rsplit_once('/') {
            Some((folder, _)) => format!("{folder}/{wanted}"),
            None => wanted,
        };
        if !self.loose || !name.starts_with("../") {
            return None;
        }
        let text = read_text(&self.root.join(&name)).ok()?;
        Some((name, text))
    }
}

/// The compiler include folders directly under `root`, such as Splinter
/// Faction's `Scriptor_v1(RC1)/Include`, in the form the game import finds them
/// in an archive's file list.
fn compiler_dirs(root: &Path) -> Vec<String> {
    let names = |dir: &Path| -> Vec<String> {
        std::fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect()
    };
    let paths: Vec<String> = names(root)
        .into_iter()
        .flat_map(|top| {
            names(&root.join(&top))
                .into_iter()
                .map(move |sub| format!("{top}/{sub}/x"))
        })
        .collect();
    coilbox_bos2lua::compiler_include_dirs(paths)
}

fn slashed(rel: &Path) -> String {
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// The compiled `.cob` beside a `.bos`, which settles how long `[1]` is.
pub fn cob_beside(bos: &Path) -> Option<Vec<u8>> {
    let dir = bos.parent()?;
    let stem = bos.file_stem()?.to_string_lossy();
    read_capped(&find(dir, &format!("{stem}.cob"))?).ok()
}

/// `rel`, a normalised path, under `base` as a file, matching each name
/// regardless of case.
fn find(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut at = base.to_path_buf();
    for name in rel.split('/') {
        let exact = at.join(name);
        at = if exact.exists() {
            exact
        } else {
            std::fs::read_dir(&at)
                .ok()?
                .flatten()
                .find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case(name))?
                .path()
        };
    }
    at.is_file().then_some(at)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn convert(
        source: &str,
        name: &str,
        includes: &HashMap<String, String>,
    ) -> coilbox_bos2lua::Conversion {
        coilbox_bos2lua::convert(
            source,
            &coilbox_bos2lua::Options {
                name,
                includes,
                pieces: None,
                linear_scale: coilbox_bos2lua::MODERN_LINEAR,
                precedence: coilbox_bos2lua::Precedence::Modern,
                prune: false,
            },
        )
        .unwrap()
    }

    /// The includes a script on disk gets, keyed in lower case so the test
    /// reads the same on a case sensitive disk and a case insensitive one.
    fn found(bos: &Path) -> (String, HashMap<String, String>) {
        let (root, name) = locate(bos);
        let source = read_text(bos).unwrap();
        let includes = includes(&source, &root, &name)
            .into_iter()
            .map(|(k, v)| (k.to_lowercase(), v))
            .collect();
        (name, includes)
    }

    fn sorted_keys(map: &HashMap<String, String>) -> Vec<String> {
        let mut keys: Vec<_> = map.keys().cloned().collect();
        keys.sort();
        keys
    }

    #[test]
    fn reads_headers_beside_the_script_whatever_their_case() {
        let game = tempfile::tempdir().unwrap();
        write(
            game.path(),
            "scripts/THIS.h",
            "#include \"lib\\Smoke.h\"\n#define SPEED 1\n",
        );
        write(game.path(), "scripts/lib/smoke.h", "#define SMOKE 2\n");
        let source = "piece base;\n#include \"this.H\"\n// #include \"gone.h\"\nCreate() { turn base to x-axis SPEED speed SMOKE; }\n";
        write(game.path(), "scripts/carrier.bos", source);

        let (name, includes) = found(&game.path().join("scripts/carrier.bos"));
        assert_eq!(name, "scripts/carrier.bos");
        assert_eq!(
            sorted_keys(&includes),
            ["scripts/lib/smoke.h", "scripts/this.h"]
        );
        assert!(convert(source, &name, &includes)
            .missing_includes
            .is_empty());
    }

    #[test]
    fn reads_headers_from_the_scripts_folder_and_the_game_root() {
        let game = tempfile::tempdir().unwrap();
        write(game.path(), "scripts/exptype.h", "#define BOOM 1\n");
        write(game.path(), "shared.h", "#define SHARED 2\n");
        let source = "piece base;\n#include <EXPTYPE.H>\n#include \"shared.h\"\nKilled() { return BOOM + SHARED; }\n";
        write(game.path(), "scripts/units/tank.bos", source);

        let (name, includes) = found(&game.path().join("scripts/units/tank.bos"));
        assert_eq!(name, "scripts/units/tank.bos");
        assert_eq!(sorted_keys(&includes), ["scripts/exptype.h", "shared.h"]);
        assert!(convert(source, &name, &includes)
            .missing_includes
            .is_empty());
    }

    /// The game import looks the same names up in the archive's file list.
    /// The same files must come back from a folder as from an archive holding
    /// them, or a script could convert in one and fail in the other.
    #[test]
    fn a_folder_finds_the_same_includes_as_an_archive_holding_it() {
        let game = tempfile::tempdir().unwrap();
        let files = [
            ("scripts/THIS.h", "#include \"constants.h\"\n"),
            ("scripts/constants.h", "#define A 1\n"),
            ("scripts/lib/walk.h", "#include \"../exptype.h\"\n"),
            ("scripts/exptype.h", "#define B 2\n"),
            ("root.h", "#define C 3\n"),
        ];
        for (rel, text) in files {
            write(game.path(), rel, text);
        }
        let source = "#include \"THIS.h\"\n#include \"lib\\walk.h\"\n#include \"root.h\"\n#include \"absent.h\"\n";
        write(game.path(), "scripts/unit.bos", source);

        let (name, from_disk) = found(&game.path().join("scripts/unit.bos"));
        let from_archive: HashMap<String, String> =
            coilbox_bos2lua::find_includes(source, &name, |candidate| {
                files
                    .iter()
                    .find(|(rel, _)| rel.to_lowercase() == candidate)
                    .map(|(rel, text)| (rel.to_lowercase(), text.to_string()))
            })
            .into_iter()
            .map(|f| (f.path, f.text))
            .collect();
        assert_eq!(from_disk, from_archive);
        assert_eq!(from_disk.len(), 5);
    }

    /// Splinter Faction ships `sfxtype.h` only in its Scriptor compiler's
    /// include folder, with an empty copy beside some scripts.
    #[test]
    fn reads_a_header_from_a_compiler_include_folder() {
        let game = tempfile::tempdir().unwrap();
        write(
            game.path(),
            "Scriptor_v1(RC1)/Include/sfxtype.h",
            "#define BLOW_UP 8\n",
        );
        write(game.path(), "scripts/faction/sfxtype.h", "");
        let source = "#include \"sfxtype.h\"\nstatic-var spent;\nCreate() { spent = BLOW_UP; }\n";
        write(game.path(), "scripts/chicken.bos", source);
        write(game.path(), "scripts/faction/x.bos", source);

        for script in ["scripts/chicken.bos", "scripts/faction/x.bos"] {
            let (name, includes) = found(&game.path().join(script));
            assert_eq!(
                sorted_keys(&includes),
                ["scriptor_v1(rc1)/include/sfxtype.h"]
            );
            assert!(convert(source, &name, &includes)
                .missing_includes
                .is_empty());
        }
    }

    /// What the compiler finds when the script at `rel` includes `wanted`.
    fn header(root: &Path, rel: &str, wanted: &str) -> Option<(String, String)> {
        let (root, name) = locate(&root.join(rel));
        Headers::new(root, &name).find(wanted, &name)
    }

    #[test]
    fn the_compiler_finds_headers_where_the_converter_does() {
        let dir = tempfile::tempdir().unwrap();
        let game = dir.path().join("game");
        write(&game, "scripts/units/tank.bos", "");
        write(&game, "scripts/units/Same.h", "beside");
        write(&game, "scripts/same.h", "above");
        write(&game, "scripts/lib/Deep.h", "deep");
        write(&game, "Scriptor_v1/Include/sfx.h", "sfx");
        write(dir.path(), "outside.h", "outside the game");
        let found = |wanted| header(&game, "scripts/units/tank.bos", wanted);
        let text = |wanted| found(wanted).map(|(_, text)| text);

        assert_eq!(text("same.h").as_deref(), Some("beside"));
        assert_eq!(text("../same.h").as_deref(), Some("above"));
        assert_eq!(text("LIB\\deep.h").as_deref(), Some("deep"));
        assert_eq!(text("sfx.h").as_deref(), Some("sfx"));
        assert_eq!(found("../../../outside.h"), None);
    }

    #[test]
    fn a_loose_script_finds_a_header_in_the_folder_above_it() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "units/tank.bos", "");
        write(dir.path(), "units/common.h", "beside");
        write(dir.path(), "common.h", "above");
        write(dir.path(), "more.h", "more");
        let found = header(dir.path(), "units/tank.bos", "../common.h");
        assert_eq!(found, Some(("../common.h".into(), "above".into())));

        // And the header that one names, beside it.
        let (root, name) = locate(&dir.path().join("units/tank.bos"));
        let next = Headers::new(root, &name).find("more.h", "../common.h");
        assert_eq!(next, Some(("../more.h".into(), "more".into())));
    }

    #[test]
    fn a_script_in_no_scripts_folder_is_its_own_root() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            "tank.bos",
            "#include \"nowhere.h\"\n#include \"here.h\"\n",
        );
        write(dir.path(), "here.h", "#define X 1\n");
        let (name, includes) = found(&dir.path().join("tank.bos"));
        assert_eq!(name, "tank.bos");
        assert_eq!(sorted_keys(&includes), ["here.h"]);
        let conversion = convert("piece base;\n#include \"nowhere.h\"\n", &name, &includes);
        assert_eq!(conversion.missing_includes, ["nowhere.h"]);
    }

    #[test]
    fn finds_the_cob_beside_the_bos_whatever_its_case() {
        let root = tempfile::tempdir().unwrap();
        write(root.path(), "CARRIER.COB", "cob");
        assert_eq!(
            cob_beside(&root.path().join("carrier.bos")).as_deref(),
            Some(&b"cob"[..])
        );
        assert_eq!(cob_beside(&root.path().join("other.bos")), None);
    }
}
