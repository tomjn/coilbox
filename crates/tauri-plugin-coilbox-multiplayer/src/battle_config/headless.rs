//! A guest of a direct room getting into the host's game in a real
//! `spring-headless`.
//!
//! The unit tests show that the host's script and the guest's agree. This shows
//! that the engine reads them the way coilbox means them. The scripts come from
//! a real room and coilbox's own generator, and the host's engine says in its
//! log who it let in.
//!
//! `scripts/direct-room-headless.sh` runs it. Each case is a match of its own,
//! one after another, in scratch folders, on loopback only. It finds the engine
//! as `scripts/mission-engine.sh` does:
//!
//! - `COILBOX_SPRING_HEADLESS`: a `spring-headless` binary. By default the one
//!   that script pins.
//! - `COILBOX_SPRING_DATA`: where `games/`, `maps/` and `engine/` are. Default
//!   `~/.spring`.
//! - `COILBOX_ROOM_GAME` and `COILBOX_ROOM_MAP`: the archives, by default
//!   `metal_factions-v2.58.sdz` and `Tumult.sd7`.

use std::cell::Cell;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use coilbox_lobby_protocol::{command, ClientStatus};
use serde_json::Value;
use tauri_plugin_coilbox_play::script::generate_script;

use super::tests::{Direct, HOST};

/// How long to wait for a line in the host's log. The engine starts a game
/// without a missing player after 30 seconds (`CheckForGameStart` in its
/// `GameServer.cpp`), and loading comes before that. A limit for an engine that
/// hangs, not a measured time.
const PATIENCE: Duration = Duration::from_secs(180);

/// How long a player's link has to be silent before the engine lets a new
/// connection take their place: `ReconnectTimeout`'s default in its
/// `GlobalConfig.cpp`.
const RECONNECT_TIMEOUT: Duration = Duration::from_secs(15);

fn var(name: &str, default: impl FnOnce() -> String) -> String {
    std::env::var(name)
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(default)
}

struct Engine {
    binary: PathBuf,
    scratch: tempfile::TempDir,
    game: String,
    map: String,
    runs: Cell<u32>,
}

/// One engine process, killed when it goes out of scope.
struct Run {
    child: Child,
    log: PathBuf,
}

impl Drop for Run {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Run {
    fn said(&self) -> String {
        String::from_utf8_lossy(&std::fs::read(&self.log).unwrap_or_default()).into_owned()
    }

    /// Wait until the log satisfies `done`.
    fn wait_for(&self, what: &str, done: impl Fn(&str) -> bool) {
        let started = Instant::now();
        while !done(&self.said()) {
            assert!(
                started.elapsed() < PATIENCE,
                "never happened: {what}. The log:\n{}",
                self.said()
            );
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    /// Wait for the host's answer to its `nth` connection attempt from `bob`.
    fn answer(&self, nth: usize) -> String {
        let answer = |log: &str| {
            let after = log.split("Connection attempt from bob").nth(nth)?;
            // The version and the address come first, then the verdict.
            let verdict = after.lines().filter(|l| l.contains(" -> ")).nth(2)?;
            Some(verdict.split_once(" -> ")?.1.trim().to_string())
        };
        self.wait_for(&format!("answer {nth} to bob"), |log| answer(log).is_some());
        answer(&self.said()).unwrap()
    }

    /// The lines that say who came and went, for the test's output.
    fn report(&self, case: &str) {
        eprintln!("== {case}");
        for line in self.said().lines() {
            let telling = ["attempt from", " -> ", "left the game", "is now ingame"];
            if telling.iter().any(|text| line.contains(text)) {
                eprintln!("   {line}");
            }
        }
    }
}

impl Engine {
    fn find() -> Engine {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let data_dir = PathBuf::from(var("COILBOX_SPRING_DATA", || {
            format!("{}/.spring", std::env::var("HOME").expect("HOME"))
        }));
        let binary = PathBuf::from(var("COILBOX_SPRING_HEADLESS", || {
            let pins = std::fs::read_to_string(root.join("scripts/mission-engine.sh")).unwrap();
            let pin = |name: &str| {
                let start = format!("{name}=\"");
                let line = pins.lines().find_map(|l| l.strip_prefix(&start)).unwrap();
                line.trim_end_matches('"').to_string()
            };
            let folder = data_dir
                .join("engine")
                .join(pin("ENGINE_PLATFORM"))
                .join(pin("ENGINE_VERSION"));
            folder.join("spring-headless").display().to_string()
        }));
        assert!(binary.is_file(), "no engine at {}", binary.display());

        let scratch = tempfile::tempdir().unwrap();
        let data = scratch.path().join("data");
        let link = |folder: &str, archive: &str| {
            let from = data_dir.join(folder).join(archive);
            assert!(from.exists(), "needs {}", from.display());
            std::fs::create_dir_all(data.join(folder)).unwrap();
            symlink(from, data.join(folder).join(archive)).unwrap();
        };
        let game = var("COILBOX_ROOM_GAME", || "metal_factions-v2.58.sdz".into());
        let map = var("COILBOX_ROOM_MAP", || "Tumult.sd7".into());
        link("games", &game);
        link("maps", &map);
        symlink(binary.parent().unwrap().join("base"), data.join("base")).unwrap();

        let mut engine = Engine {
            binary,
            scratch,
            game: String::new(),
            map: String::new(),
            runs: Cell::new(0),
        };
        // A script names a game and a map by the names their archives declare,
        // and only the engine knows those. It writes them to its cache.
        let mut scan = engine.start("scan", &["--only-local", "--calc-checksum", "scan"]);
        scan.child.wait().unwrap();
        let cache = engine.write_dir("scan").join("cache/ArchiveCache22.lua");
        engine.game = declared(&cache, &game);
        engine.map = declared(&cache, &map);
        engine
    }

    fn write_dir(&self, run: &str) -> PathBuf {
        self.scratch.path().join(run)
    }

    /// Start the engine with a write folder and a settings file of its own.
    fn start(&self, run: &str, args: &[&str]) -> Run {
        let write = self.write_dir(run);
        std::fs::create_dir_all(&write).unwrap();
        let settings = write.join("springsettings.cfg");
        std::fs::write(&settings, "Fullscreen = 0\n").unwrap();
        let log = write.join("run.log");
        let out = std::fs::File::create(&log).unwrap();
        let child = Command::new(&self.binary)
            .arg("--isolation")
            .arg("--isolation-dir")
            .arg(self.scratch.path().join("data"))
            .arg("--write-dir")
            .arg(&write)
            .arg("--config")
            .arg(&settings)
            .args(args)
            .env_remove("SPRING_DATADIR")
            .env_remove("SPRING_WRITEDIR")
            .stdin(Stdio::null())
            .stdout(out.try_clone().unwrap())
            .stderr(out)
            .spawn()
            .expect("the engine starts");
        Run { child, log }
    }

    /// Start a game from a config coilbox built.
    fn play(&self, config: Value) -> Run {
        self.runs.set(self.runs.get() + 1);
        let run = format!("run{}", self.runs.get());
        let script = generate_script(&serde_json::from_value(config).unwrap()).unwrap();
        std::fs::create_dir_all(self.write_dir(&run)).unwrap();
        let path = self.write_dir(&run).join("script.txt");
        std::fs::write(&path, script).unwrap();
        self.start(&run, &[path.to_str().unwrap()])
    }

    /// A room with `bob` in it, who sent `join`, and the host's game running and
    /// waiting for him.
    fn hosting(&self, join: &str) -> (Direct, Run) {
        // A port the system says is free. The engine binds it a moment later.
        let port = std::net::UdpSocket::bind(("127.0.0.1", 0))
            .and_then(|socket| socket.local_addr())
            .unwrap()
            .port();
        let mut direct = Direct::hosted(&self.game, &self.map, port);
        direct.log_in(2, "bob");
        direct.send(2, join);
        let mut config = direct.host_config();
        // Not on every interface, which is what a real room does.
        config["hostIp"] = "127.0.0.1".into();
        // No countdown once everybody has loaded.
        config["gameStartDelay"] = 0.into();
        let host = self.play(config);
        host.wait_for("the host opens its port", |log| {
            log.contains("successfully bound socket")
        });
        let ingame = ClientStatus {
            ingame: true,
            ..ClientStatus::default()
        };
        direct.send(HOST, &command::my_status(ingame));
        (direct, host)
    }
}

/// The name the archive called `file` declares, out of the engine's cache.
fn declared(cache: &Path, file: &str) -> String {
    let find = r#"
        for _, archive in ipairs(dofile(os.getenv("CACHE")).archives or {}) do
          if archive.name == os.getenv("ARCHIVE") then
            print(archive.archivedata.name)
          end
        end"#;
    let out = Command::new("luajit")
        .args(["-e", find])
        .env("CACHE", cache)
        .env("ARCHIVE", file)
        .output()
        .expect("luajit");
    let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
    assert!(!name.is_empty(), "the engine did not recognise {file}");
    name
}

const LET_IN: &str = "Connection established";

/// The game frame a log line was written on, from the engine's `[f=0000123]`.
/// It is negative before the match starts.
fn frame_of(line: &str) -> i64 {
    let frame = line.split_once("[f=").unwrap().1.split_once(']').unwrap().0;
    frame.trim().parse().unwrap()
}

#[test]
#[ignore = "needs an engine, Metal Factions v2.58, the map Tumult and luajit"]
fn a_guest_gets_into_the_game_and_back_in_after_a_restart() {
    let engine = Engine::find();
    eprintln!(
        "engine: {}\ngame:   {}\nmap:    {}",
        engine.binary.display(),
        engine.game,
        engine.map
    );

    let (direct, host) = engine.hosting("JOINBATTLE 1 * 0f8fad5b-d9cb-469f-a165-70867728950e");
    let guest = engine.play(direct.guest_config(2));
    let answer = host.answer(1);
    host.report("a guest with their own password");
    assert!(answer.starts_with(LET_IN), "{answer}");
    drop((guest, host));

    let (direct, host) = engine.hosting("JOINBATTLE 1");
    let guest = engine.play(direct.guest_config(2));
    let answer = host.answer(1);
    host.report("a guest without a password, in a game that has none for them");
    assert!(answer.starts_with(LET_IN), "{answer}");
    drop((guest, host));

    let (direct, host) = engine.hosting("JOINBATTLE 1 * 0f8fad5b-d9cb-469f-a165-70867728950e");
    let mut other = direct.guest_config(2);
    other["myPasswd"] = "another".into();
    let wrong = engine.play(other.clone());
    let first = host.answer(1);
    drop(wrong);
    other.as_object_mut().unwrap().remove("myPasswd");
    let none = engine.play(other);
    let second = host.answer(2);
    drop(none);
    let guest = engine.play(direct.guest_config(2));
    let third = host.answer(3);
    host.report("another password, then none, then the guest's own");
    assert_eq!(first, "Incorrect password");
    assert_eq!(second, "Incorrect password");
    assert!(third.starts_with(LET_IN), "{third}");
    drop((guest, host));

    let (mut direct, host) = engine.hosting("JOINBATTLE 1 * 0f8fad5b-d9cb-469f-a165-70867728950e");
    let guest = engine.play(direct.guest_config(2));
    assert!(host.answer(1).starts_with(LET_IN));
    host.wait_for("the guest loads", |log| {
        log.contains("bob finished loading")
    });
    // Nothing in the log says that the match has started, so the line about the
    // guest leaving is asked below which frame it was on.
    std::thread::sleep(Duration::from_secs(3));
    // An engine that is killed says no goodbye, so the host still counts the
    // guest as there and the new connection has to take over from the old one.
    drop(guest);
    std::thread::sleep(RECONNECT_TIMEOUT + Duration::from_secs(5));
    // Their coilbox restarts too, and makes a new password for the join.
    direct.drop_connection(2);
    direct.log_in(3, "bob");
    direct.send(3, "JOINBATTLE 1 * 7c9e6679-7425-40de-944b-e07fc1f90ae7");
    let _guest = engine.play(direct.guest_config(3));
    let answer = host.answer(2);
    host.wait_for("the guest is back in the match", |log| {
        !answer.starts_with(LET_IN) || log.matches("bob finished loading").count() == 2
    });
    host.report("a guest who leaves a running game and comes back");
    assert!(answer.starts_with(LET_IN), "{answer}");
    let said = host.said();
    let left = said.lines().find(|l| l.contains("bob left the game"));
    let left = left.expect("the host says the old connection is over");
    assert!(frame_of(left) > 0, "left before the match started: {left}");
}
