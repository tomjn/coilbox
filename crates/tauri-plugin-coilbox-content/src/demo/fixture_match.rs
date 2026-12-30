//! A scripted match played in a real headless engine, for the ignored tests
//! that check the replay recorder, the replay logger and the rewind player
//! (issue #5673). These used to be shell scripts, which an agent on the
//! owner's machine cannot start, so the tests do what they did.
//!
//! A match is a scratch game on top of an installed one, carrying the fixture
//! gadgets from `lua/*/tests/headless/`, played from the recorder's start
//! script. The engine records a replay of it. The match is played every run,
//! because a replay only plays back against the exact game it was recorded on.
//!
//! The tests find what they need the way the scripts did:
//!
//! - `COILBOX_SPRING_HEADLESS`: a `spring-headless` binary. By default the one
//!   `scripts/mission-engine.sh` pins, under the data folder.
//! - `COILBOX_SPRING_DATA`: where `games/`, `maps/` and `engine/` are. Default
//!   `~/.spring`.
//! - `UNITSYNC_WORKER`: the unitsync worker. Default
//!   `target/debug/coilbox-unitsync-worker`.
//!
//! Everything missing is named in the panic, so a test run without the engine
//! or a game fails saying what to install.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The repository's root.
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// How long one engine run may take before it is killed. Every fixture gadget
/// ends a match that never starts after 300 seconds of the engine's own clock,
/// so this is twice that: a limit for an engine that hangs, not a measured time.
const ENGINE_LIMIT: Duration = Duration::from_secs(600);

/// Points the harness at the newest `spring-headless` installed, for the
/// platform `scripts/mission-engine.sh` names, unless one is named already.
fn use_newest_engine() {
    let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
    if var("COILBOX_SPRING_HEADLESS").is_some() {
        return;
    }
    let data_dir = var("COILBOX_SPRING_DATA").map_or_else(
        || PathBuf::from(var("HOME").expect("HOME")).join(".spring"),
        PathBuf::from,
    );
    let pins = std::fs::read_to_string(root().join("scripts/mission-engine.sh"))
        .expect("scripts/mission-engine.sh");
    let platform = pins
        .lines()
        .find_map(|l| l.strip_prefix("ENGINE_PLATFORM=\""))
        .and_then(|rest| rest.strip_suffix('"'))
        .expect("no ENGINE_PLATFORM in scripts/mission-engine.sh");
    let folder = data_dir.join("engine").join(platform);
    let mut found: Vec<(Vec<u32>, PathBuf)> = std::fs::read_dir(&folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let version = entry
                .file_name()
                .to_string_lossy()
                .split('.')
                .map(|part| part.parse().ok())
                .collect::<Option<Vec<u32>>>()?;
            let engine = entry.path().join("spring-headless");
            engine.is_file().then_some((version, engine))
        })
        .collect();
    found.sort();
    let (_, engine) = found
        .pop()
        .unwrap_or_else(|| panic!("no engine with spring-headless in {}", folder.display()));
    // Each test runs in a process of its own under nextest, so nothing else
    // reads the environment while this is written.
    std::env::set_var("COILBOX_SPRING_HEADLESS", engine);
}

/// The engine and the content the tests run on.
pub struct Setup {
    /// Where `games/` and `maps/` are.
    pub data_dir: PathBuf,
    /// The `spring-headless` binary.
    pub engine: PathBuf,
    /// The base content to link into a scratch data folder.
    pub base: PathBuf,
}

impl Setup {
    /// [`Setup::find`] on the newest engine installed.
    pub fn find_newest() -> Setup {
        use_newest_engine();
        Setup::find()
    }

    /// Finds the engine as `scripts/mission-engine.sh` does, and points the
    /// unitsync calls at the worker. Panics naming what is missing.
    pub fn find() -> Setup {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let data_dir = var("COILBOX_SPRING_DATA").map_or_else(
            || PathBuf::from(var("HOME").expect("HOME")).join(".spring"),
            PathBuf::from,
        );
        let engine = match var("COILBOX_SPRING_HEADLESS") {
            Some(engine) => PathBuf::from(engine),
            None => {
                // One pin for the scripts and the tests.
                let pins = std::fs::read_to_string(root().join("scripts/mission-engine.sh"))
                    .expect("scripts/mission-engine.sh");
                let pin = |name: &str| {
                    pins.lines()
                        .find_map(|l| l.strip_prefix(&format!("{name}=\"")))
                        .and_then(|rest| rest.strip_suffix('"'))
                        .unwrap_or_else(|| panic!("no {name} in scripts/mission-engine.sh"))
                        .to_string()
                };
                data_dir
                    .join("engine")
                    .join(pin("ENGINE_PLATFORM"))
                    .join(pin("ENGINE_VERSION"))
                    .join("spring-headless")
            }
        };
        assert!(
            engine.is_file(),
            "no engine at {}. Install the engine scripts/mission-engine.sh names there, \
             or set COILBOX_SPRING_HEADLESS to a spring-headless binary",
            engine.display()
        );
        let beside = engine.parent().unwrap().join("base");
        let base = if beside.is_dir() {
            beside
        } else {
            data_dir.join("base")
        };
        assert!(
            base.is_dir(),
            "no base content: neither {} nor {} exists",
            engine.parent().unwrap().join("base").display(),
            data_dir.join("base").display()
        );
        let worker = var("UNITSYNC_WORKER").map_or_else(
            || root().join("target/debug/coilbox-unitsync-worker"),
            PathBuf::from,
        );
        assert!(
            worker.is_file(),
            "no unitsync worker at {}. Build it with: cargo build -p coilbox-unitsync-worker",
            worker.display()
        );
        // Each test runs in a process of its own under nextest, so nothing
        // else reads the environment while this is written.
        std::env::set_var("UNITSYNC_WORKER", &worker);
        assert!(
            Command::new("luajit")
                .arg("-v")
                .stdout(Stdio::null())
                .status()
                .is_ok(),
            "luajit is not on PATH (brew install luajit)"
        );
        Setup {
            data_dir,
            engine,
            base,
        }
    }

    /// An archive in the data folder's `games/` or `maps/`, which must exist.
    pub fn needs(&self, folder: &str, archive: &str) {
        assert!(
            self.data_dir.join(folder).join(archive).exists(),
            "no {folder}/{archive} in {}",
            self.data_dir.display()
        );
    }

    /// The newest `SplinterFaction_<version>.sdz` in `games/`.
    pub fn newest_splinter_faction(&self) -> String {
        let mut found: Vec<(Vec<u32>, String)> = std::fs::read_dir(self.data_dir.join("games"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                let version = name
                    .strip_prefix("SplinterFaction_")?
                    .strip_suffix(".sdz")?
                    .split('.')
                    .map(|part| part.parse().ok())
                    .collect::<Option<Vec<u32>>>()?;
                Some((version, name))
            })
            .collect();
        found.sort();
        found.pop().map(|(_, name)| name).unwrap_or_else(|| {
            panic!(
                "no SplinterFaction_<version>.sdz in {}/games",
                self.data_dir.display()
            )
        })
    }

    /// The engine's folder, for the analysis runs.
    pub fn engine_dir(&self) -> PathBuf {
        self.engine.parent().unwrap().to_path_buf()
    }
}

/// The scratch game a match is played in.
pub struct FixtureGame<'a> {
    /// Its folder under `games/`, such as `coilbox-rewind-fixture.sdd`.
    pub folder: &'a str,
    /// Its `modinfo.lua`, with `@BASE@` for the base game's name.
    pub modinfo: &'a Path,
    /// Other words to substitute in the modinfo.
    pub modinfo_words: &'a [(&'a str, &'a str)],
    /// The gadgets it carries: the file, and its name in `luarules/gadgets/`.
    pub gadgets: &'a [(PathBuf, String)],
    /// Any other files it carries: the file, and its path in the game.
    pub files: &'a [(PathBuf, &'a str)],
    /// A map of the test's own to play on instead of the one named to [`play`],
    /// which it can depend on: its folder under `maps/`, and its files with
    /// their paths in it.
    pub map: Option<(&'a str, &'a [(PathBuf, &'a str)])>,
    /// The start script, with `@GAME@` and `@MAP@` for the names the engine
    /// gives the fixture game and the map. Absent is the rewind recorder's.
    pub script: Option<&'a Path>,
    /// Text to replace in the start script, such as the teams' sides.
    pub script_words: &'a [(&'a str, &'a str)],
    /// The names the base game's and the map's archives must declare, for a
    /// test whose known values hold for one version of each. Checked before
    /// the match is played.
    pub known: Option<(&'a str, &'a str)>,
}

/// A match the engine played and recorded.
pub struct Played {
    /// The scratch folder. Kept while this lives.
    pub dir: tempfile::TempDir,
    /// The data folder holding the fixture game, the base game and the map,
    /// with the base content unlinked again for unitsync, which reads it from
    /// the engine's folder and refuses a second copy.
    pub data: PathBuf,
    /// The replay the engine recorded.
    pub replay: PathBuf,
    /// The engine's output while playing it.
    pub log: String,
    /// The name the base game's archive declares.
    pub base_name: String,
}

impl Played {
    /// The engine's write folder, which holds its `Saves/` and `infolog.txt`.
    pub fn write(&self) -> PathBuf {
        self.dir.path().join("write")
    }

    /// How many lines of the match's log contain `text`.
    pub fn said(&self, text: &str) -> usize {
        self.log.lines().filter(|l| l.contains(text)).count()
    }
}

/// Runs the engine isolated in the scratch folder, with a time limit, and
/// gives its exit status and its output.
fn engine(setup: &Setup, data: &Path, write: &Path, args: &[&str], log: &Path) -> (bool, String) {
    let out = std::fs::File::create(log).unwrap();
    // The engine rewrites every settings file it finds unless it is told one.
    let own = write.join("springsettings.cfg");
    let settings = (!args.contains(&"--config")).then(|| [Path::new("--config"), &own]);
    let mut child = Command::new(&setup.engine)
        .arg("--isolation")
        .arg("--isolation-dir")
        .arg(data)
        .arg("--write-dir")
        .arg(write)
        .arg("--only-local")
        .args(settings.into_iter().flatten())
        .args(args)
        .env_remove("SPRING_DATADIR")
        .env_remove("SPRING_WRITEDIR")
        .stdin(Stdio::null())
        .stdout(out.try_clone().unwrap())
        .stderr(out)
        .spawn()
        .unwrap_or_else(|e| panic!("could not start {}: {e}", setup.engine.display()));
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break Some(status);
        }
        if started.elapsed() > ENGINE_LIMIT {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    let text = String::from_utf8_lossy(&std::fs::read(log).unwrap_or_default()).into_owned();
    assert!(
        status.is_some(),
        "the engine ran past {} seconds and was killed. Its log:\n{text}",
        ENGINE_LIMIT.as_secs()
    );
    (status.unwrap().success(), text)
}

/// The name an archive declares, from the engine's archive cache, read with
/// luajit as the scripts did. `modtype` is 1 for a game and 3 for a map.
fn archive_name(cache: &Path, archive: &str, modtype: u32) -> Option<String> {
    if !cache.is_file() {
        return None;
    }
    let out = Command::new("luajit")
        .arg("-e")
        .arg(
            r#"
            local cache = dofile(os.getenv("CACHE"))
            for _, archive in ipairs(cache.archives or {}) do
              local data = archive.archivedata or {}
              if archive.name == os.getenv("ARCHIVE")
                and tostring(data.modtype) == os.getenv("MODTYPE") then
                print(data.name)
                return
              end
            end
            "#,
        )
        .env("CACHE", cache)
        .env("ARCHIVE", archive)
        .env("MODTYPE", modtype.to_string())
        .output()
        .expect("luajit");
    let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!name.is_empty()).then_some(name)
}

/// Copies each file to its path under `folder`.
fn copy_into(folder: &Path, files: &[(PathBuf, &str)]) {
    for (from, path) in files {
        let to = folder.join(path);
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::copy(from, to).unwrap_or_else(|e| panic!("{}: {e}", from.display()));
    }
}

/// Plays a scripted match: links the base game and the map into a scratch
/// data folder, writes the fixture game on top of the base game, writes the
/// recorder's start script for them, and plays it. Panics, with the log, if the
/// engine fails or records no replay.
pub fn play(setup: &Setup, game_archive: &str, map_archive: &str, fixture: &FixtureGame) -> Played {
    // A game installed through rapid, such as Zero-K, is a package under
    // `packages/` whose files are in `pool/`.
    let folder = if game_archive.ends_with(".sdp") {
        "packages"
    } else {
        "games"
    };
    setup.needs(folder, game_archive);
    setup.needs("maps", map_archive);
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("data");
    let write = dir.path().join("write");
    for sub in ["games", "maps", folder] {
        std::fs::create_dir_all(data.join(sub)).unwrap();
    }
    std::fs::create_dir_all(&write).unwrap();
    // The engine's settings, for a run in a window (issue #7488).
    if let Ok(settings) = std::env::var("COILBOX_FIXTURE_SETTINGS") {
        std::fs::write(write.join("springsettings.cfg"), settings).unwrap();
    }
    let link = |from: &Path, to: &Path| std::os::unix::fs::symlink(from, to).unwrap();
    // What the engine draws with, which a headless one does without.
    let window = std::env::var_os("COILBOX_FIXTURE_WINDOW").is_some();
    if window {
        for name in [
            "fonts",
            "LuaUI",
            "luaui.lua",
            "cmdcolors.txt",
            "ctrlpanel.txt",
        ] {
            link(&setup.engine_dir().join(name), &data.join(name));
        }
    }
    link(&setup.base, &data.join("base"));
    // The engine finds skirmish AIs such as NullAI in an `AI/` folder in a data
    // folder, and isolation leaves out its own. Without them every AI a start
    // script names fails to load and is removed from its team.
    let ai = setup.engine_dir().join("AI");
    if ai.is_dir() {
        link(&ai, &data.join("AI"));
    }
    link(
        &setup.data_dir.join(folder).join(game_archive),
        &data.join(folder).join(game_archive),
    );
    if folder == "packages" {
        link(&setup.data_dir.join("pool"), &data.join("pool"));
    }
    link(
        &setup.data_dir.join("maps").join(map_archive),
        &data.join("maps").join(map_archive),
    );

    // A start script names a game and a map by the name its archive
    // declares, and only the engine knows what that is.
    let cache = write.join("cache/ArchiveCache22.lua");
    let discover_log = dir.path().join("discover.log");
    let discover = || {
        engine(
            setup,
            &data,
            &write,
            &["--calc-checksum", "coilbox-fixture-discovery"],
            &discover_log,
        )
    };
    let (_, said) = discover();
    let (Some(base_name), Some(map_name)) = (
        archive_name(&cache, game_archive, 1),
        archive_name(&cache, map_archive, 3),
    ) else {
        panic!("the engine did not recognise {game_archive} as a game or {map_archive} as a map:\n{said}");
    };
    if let Some((game, map)) = fixture.known {
        assert_eq!(
            base_name, game,
            "the known values are for {game} and {game_archive} is {base_name}. Record the \
             fixture on {game}, or work out the new values and change them in the test"
        );
        assert_eq!(
            map_name, map,
            "the known values are for the map {map} and {map_archive} is {map_name}"
        );
    }

    let game = data.join("games").join(fixture.folder);
    std::fs::create_dir_all(game.join("luarules/gadgets")).unwrap();
    for (from, name) in fixture.gadgets {
        std::fs::copy(from, game.join("luarules/gadgets").join(name))
            .unwrap_or_else(|e| panic!("{}: {e}", from.display()));
    }
    copy_into(&game, fixture.files);
    if let Some((folder, files)) = fixture.map {
        copy_into(&data.join("maps").join(folder), files);
    }
    let mut modinfo = std::fs::read_to_string(fixture.modinfo)
        .unwrap()
        .replace("@BASE@", &base_name);
    for (from, to) in fixture.modinfo_words {
        modinfo = modinfo.replace(from, to);
    }
    std::fs::write(game.join("modinfo.lua"), modinfo).unwrap();
    let (_, said) = discover();
    let game_name = archive_name(&cache, fixture.folder, 1)
        .unwrap_or_else(|| panic!("the engine did not recognise the fixture game:\n{said}"));
    let map_name = match fixture.map {
        Some((folder, _)) => archive_name(&cache, folder, 3)
            .unwrap_or_else(|| panic!("the engine did not recognise the fixture map:\n{said}")),
        None => map_name,
    };

    let template_path = fixture.script.map_or_else(
        || root().join("lua/rewind-recorder/tests/headless/start-script.tdf"),
        Path::to_path_buf,
    );
    let template = std::fs::read_to_string(&template_path)
        .unwrap_or_else(|e| panic!("{}: {e}", template_path.display()));
    let mut script = template
        .replace("@GAME@", &game_name)
        .replace("@MAP@", &map_name);
    for (from, to) in fixture.script_words {
        script = script.replace(from, to);
    }
    let script_path = dir.path().join("script.txt");
    std::fs::write(&script_path, script).unwrap();

    eprintln!(
        "engine: {}\ngame:   {base_name}\nmap:    {map_name}",
        setup.engine.display()
    );
    let match_log = dir.path().join("match.log");
    let (ok, log) = if window {
        crate::indoor_window::in_window(setup, &data, &write, &script_path, &match_log)
    } else {
        let args = [script_path.to_str().unwrap()];
        engine(setup, &data, &write, &args, &match_log)
    };
    assert!(ok, "the engine exited nonzero. Its log:\n{log}");
    // A game may restart the engine once while it loads. Each start records a
    // replay named by its time, so the match is the last.
    let mut demos: Vec<PathBuf> = std::fs::read_dir(write.join("demos"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "sdfz"))
        .collect();
    demos.sort();
    let replay = demos
        .pop()
        .unwrap_or_else(|| panic!("the engine recorded no replay. Its log:\n{log}"));
    eprintln!("replay: {}", replay.display());
    std::fs::remove_file(data.join("base")).unwrap();
    Played {
        dir,
        data,
        replay,
        log,
        base_name,
    }
}

/// Runs the engine again in a played match's scratch folders, with `args`,
/// and gives its exit status and its output, which is also written to `log`.
/// The base content is linked back in for the run and unlinked after it.
pub fn run_again(setup: &Setup, played: &Played, args: &[&str], log: &Path) -> (bool, String) {
    let base = played.data.join("base");
    std::os::unix::fs::symlink(&setup.base, &base).unwrap();
    let ran = engine(setup, &played.data, &played.write(), args, log);
    std::fs::remove_file(&base).unwrap();
    ran
}

/// One named check of a test, run by [`steps`].
pub type Step<'a> = (&'a str, Box<dyn FnOnce() + 'a>);

/// Runs each step, carries on past one that panics, and fails at the end
/// naming every step that did. A script's later checks still ran when an
/// earlier one failed, and so do these.
pub fn steps(steps: Vec<Step>) {
    let mut failed = Vec::new();
    for (name, step) in steps {
        eprintln!("== {name}");
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(step)) {
            Ok(()) => eprintln!("  ok {name}"),
            Err(_) => {
                eprintln!("  fail {name}");
                failed.push(name.to_string());
            }
        }
    }
    assert!(
        failed.is_empty(),
        "{} failed: {}",
        failed.len(),
        failed.join(", ")
    );
}
