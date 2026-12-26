//! Singleplayer/skirmish launcher plugin (Rust half). It generates the engine's
//! `script.txt` from a typed [`BattleConfig`], writes it under app-data, launches
//! the resolved engine binary with it, and tracks the child so the UI can freeze
//! its settings while a game runs and unfreeze when the engine exits.
//!
//! We don't capture the engine's logs (it writes its own infolog file); the value
//! this plugin adds is a byte-correct start script and a reliable "game finished"
//! signal — the `play_launch` command simply resolves when the process exits.

pub mod autohost;
mod chobby_presets;
mod focus;
mod infolog;
mod launch;
mod launch_settings;
pub mod oa;
mod oa_folder;
mod oa_launch;
mod requests;
mod saves;
pub mod script;
mod sysinfo;

use launch::build_engine_args;
use picoframe_core::CliResult;
use requests::Requests;
use script::{generate_script, BattleConfig};
use serde::Serialize;
use serde_json::json;
use std::collections::{BTreeMap, HashMap};
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, ExitStatus, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{
    ipc::Channel,
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime, State,
};

/// Running engine processes keyed by frontend-supplied run id, so `play_cancel`
/// can kill one and the launch poll-loop can detect cancellation. A run removes
/// its own entry when the engine exits.
type RunRegistry = Arc<Mutex<HashMap<String, Child>>>;

/// The autohost connection of each run launched with one, keyed by run id like
/// [`RunRegistry`]. A run removes its own entry when the engine exits.
type AutohostRegistry = Arc<Mutex<HashMap<String, Arc<autohost::Autohost>>>>;

/// What a launch command answers with.
type Reply = Result<CliResult, ()>;

/// Every launch request seen this session, keyed by run id, with its answer.
/// See [`requests`] for why a launch has to be remembered from the moment its
/// request arrives and not only while its engine is up.
type LaunchRequests = Requests<Reply>;

/// The process id of the engine a run is still running, or `None` when it is
/// not running one.
///
/// Everything that wants an engine's pid goes through this, and the reason is
/// what the registry is rather than what is convenient. An entry only exists
/// between the spawn and the `try_wait` that reaps the child, both of which
/// happen under this lock in [`launch_blocking`], so a pid read here belongs to
/// a process nothing has waited on and the OS is therefore not free to have
/// given to anything else. A pid handed out once and remembered somewhere makes
/// no such promise.
///
/// That distinction is the whole of why [`engine_pid`] exists. The relay
/// sidecar stops relaying when the process it was told to watch exits, so it
/// being told about a process that has already gone would end a game that other
/// people are still playing.
fn pid_of(reg: &RunRegistry, run_id: &str) -> Option<u32> {
    reg.lock().unwrap().get(run_id).map(Child::id)
}

/// The runs whose engine is still up. Only these can refuse a launch or show as a
/// running game, because an entry for a process that has gone has nothing left
/// for the player to close.
///
/// `try_wait` here does not take anything from the launch's poll loop: a `Child`
/// keeps its exit status once it has one, so the loop still reads how the run
/// ended.
fn live_runs(reg: &RunRegistry) -> Vec<String> {
    reg.lock()
        .unwrap()
        .iter_mut()
        .filter_map(|(run_id, child)| matches!(child.try_wait(), Ok(None)).then(|| run_id.clone()))
        .collect()
}

/// The process id of the engine `run_id` is still running, for a caller outside
/// this plugin.
///
/// The one thing another plugin has to know about a running engine, and it is
/// asked for rather than announced. `tauri-plugin-coilbox-multiplayer` uses it
/// to tell the relay sidecar which process to watch (issue #2065), and the
/// answer has to be true at the moment it is asked. See [`pid_of`] for what
/// makes that true here and why nothing weaker would do.
pub fn engine_pid<R: Runtime>(app: &AppHandle<R>, run_id: &str) -> Option<u32> {
    let reg = app.try_state::<RunRegistry>()?;
    pid_of(&reg, run_id)
}

/// Coilbox's connection to the game `run_id` is running, for a caller outside
/// this plugin. There is none for a run that is over, or one that was launched
/// without it.
pub fn autohost_of<R: Runtime>(
    app: &AppHandle<R>,
    run_id: &str,
) -> Option<Arc<autohost::Autohost>> {
    let hosts = app.try_state::<AutohostRegistry>()?;
    let host = hosts.lock().unwrap().get(run_id).cloned();
    host
}

/// How the engine process ended.
///
/// Both halves matter, and neither alone is enough. A crash kills the engine with
/// a signal, so `ExitStatus::code()` answers `None` and flattening it to 0 reports
/// a segfault as a clean exit (issue #379). Windows has no signals, so `signal` is
/// always `None` there and a failure shows up in `code`.
#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExitOutcome {
    code: Option<i32>,
    signal: Option<i32>,
    /// What was run, for a crash report. Only an engine launch fills it in.
    launch: Option<LaunchDetails>,
}

impl ExitOutcome {
    fn from_status(status: &ExitStatus) -> Self {
        #[cfg(unix)]
        let signal = {
            use std::os::unix::process::ExitStatusExt;
            status.signal()
        };
        #[cfg(not(unix))]
        let signal = None;
        Self {
            code: status.code(),
            signal,
            launch: None,
        }
    }
}

/// How an engine was started, for a crash report: an engine that dies before it
/// opens `infolog.txt` leaves nothing else behind.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchDetails {
    /// The command line, quoted for a terminal.
    command: String,
    /// The loader variables the engine was given, `NAME=value` lines.
    env: Vec<String>,
    /// The file holding everything the engine printed, when one was written.
    output_log: Option<String>,
}

/// The file each engine launch's stdout and stderr go to, set at plugin setup
/// from the app's cache folder. Overwritten by the next launch, as the engine
/// overwrites `infolog.txt`. Unset in tests, where the output is discarded.
static OUTPUT_LOG: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

const OUTPUT_LOG_NAME: &str = "engine-output.log";

/// Where to send the engine's stdout and stderr, and the file they go to.
fn output_streams() -> (Stdio, Stdio, Option<String>) {
    let opened = OUTPUT_LOG.get().and_then(|path| {
        let file = std::fs::File::create(path).ok()?;
        let copy = file.try_clone().ok()?;
        Some((file, copy, path.display().to_string()))
    });
    match opened {
        Some((out, err, path)) => (Stdio::from(out), Stdio::from(err), Some(path)),
        None => (Stdio::null(), Stdio::null(), None),
    }
}

/// Lifecycle event streamed to the frontend over a [`Channel`]. The authoritative
/// unfreeze signal is `play_launch` resolving; this just lets the UI show a
/// "running" state before then.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum LaunchEvent {
    Started,
    Exited {
        code: Option<i32>,
        signal: Option<i32>,
    },
}

/// Poll interval while waiting for the engine to exit. Coarse: the engine runs for
/// minutes, and cancellation only needs to be noticed promptly, not instantly.
const POLL_INTERVAL: Duration = Duration::from_millis(150);

/// Path the generated start script is written to: `<app-data>/play/script.txt`.
fn script_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = coilbox_portable::data_dir(app)?.join("play");
    Ok(dir.join("script.txt"))
}

/// Write the start script so that only this user can read it.
///
/// A script for joining somebody else's game carries the password the host lets
/// this player in with, in plain text. The folder is already this user's own app
/// data, and on Unix the file is also kept from every other account on the
/// machine. The mode given to `open` only applies to a file it creates, so it is
/// set again on the open file, which narrows a script an earlier version left
/// readable before anything new is written into it.
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    file.write_all(text.as_bytes())
}

/// `play_generate_script` — render a `BattleConfig` to start-script text without
/// launching anything (used by tests and to write the file before launch).
#[tauri::command]
async fn play_generate_script(config: BattleConfig) -> CliResult {
    match generate_script(&config) {
        Ok(script) => CliResult::ok(json!({ "script": script })),
        Err(e) => CliResult::err(e),
    }
}

/// `play_export_script` — render a `BattleConfig` and write it to a caller-chosen
/// path (the frontend picks `dest` via the save dialog). There is no frontend fs
/// plugin, so the write happens here.
#[tauri::command]
async fn play_export_script(config: BattleConfig, dest: String) -> CliResult {
    let script = match generate_script(&config) {
        Ok(script) => script,
        Err(e) => return CliResult::err(e),
    };
    match std::fs::write(&dest, script) {
        Ok(()) => CliResult::ok(json!({ "dest": dest })),
        Err(e) => CliResult::err(format!("could not write start script: {e}")),
    }
}

/// `play_export_preset` — write a preset's JSON (already serialized by the
/// frontend) to a caller-chosen path, so users can share a saved setup. Like
/// `play_export_script`, the write lives here because there's no frontend fs
/// plugin; the plugin treats the preset as an opaque string and never models its
/// shape.
#[tauri::command]
async fn play_export_preset(json: String, dest: String) -> CliResult {
    match std::fs::write(&dest, json) {
        Ok(()) => CliResult::ok(json!({ "dest": dest })),
        Err(e) => CliResult::err(format!("could not write preset: {e}")),
    }
}

/// `play_import_preset` — read a preset JSON file the user picked and hand its raw
/// contents back for the frontend to parse and validate.
#[tauri::command]
async fn play_import_preset(src: String) -> CliResult {
    match std::fs::read_to_string(&src) {
        Ok(json) => CliResult::ok(json!({ "json": json })),
        Err(e) => CliResult::err(format!("could not read preset: {e}")),
    }
}

/// `play_chobby_presets_find` lists the content folders that hold BYAR-Chobby's
/// `optionsPresets.json`, as the path to the file in each (issue #1297).
#[tauri::command]
async fn play_chobby_presets_find(roots: Vec<String>) -> CliResult {
    let files: Vec<String> = chobby_presets::find(&roots)
        .iter()
        .map(|p| p.display().to_string())
        .collect();
    CliResult::ok(json!({ "files": files }))
}

/// `play_chobby_presets_read` returns the records of an `optionsPresets.json`
/// as one JSON object. A file Chobby could not decode is an error here too.
#[tauri::command]
async fn play_chobby_presets_read(path: String) -> CliResult {
    match chobby_presets::read(Path::new(&path)) {
        Ok(json) => CliResult::ok(json!({ "json": json })),
        Err(e) => CliResult::err(e),
    }
}

/// `play_chobby_presets_write` sets and removes records in an
/// `optionsPresets.json`, keeping a copy of the file as it was. It refuses
/// while a game coilbox launched is running.
#[tauri::command]
async fn play_chobby_presets_write(path: String, edits: Vec<chobby_presets::Edit>) -> CliResult {
    if coilbox_proc::game_running() {
        return CliResult::err(
            "a game is running, so optionsPresets.json is left alone".to_string(),
        );
    }
    match chobby_presets::apply(Path::new(&path), &edits) {
        Ok(applied) => CliResult::ok(json!(applied)),
        Err(e) => CliResult::err(e),
    }
}

/// Synchronous launch body (runs on a blocking thread). Spawns the engine, records
/// the child, emits `Started`, then polls for exit — re-checking the registry each
/// tick so `play_cancel` can remove/kill it. Returns the exit code, or `None` if
/// the run was cancelled.
fn launch_blocking(
    bin: PathBuf,
    args: Vec<String>,
    data_dir: String,
    run_id: String,
    reg: RunRegistry,
    on_event: Channel<LaunchEvent>,
) -> Result<Option<ExitOutcome>, String> {
    launch_blocking_with(bin, args, data_dir, None, run_id, reg, on_event)
}

/// [`launch_blocking`], with `extra_datadir` added after every content folder.
/// That folder holds the launch's settings file, see [`launch_settings`].
fn launch_blocking_with(
    bin: PathBuf,
    args: Vec<String>,
    data_dir: String,
    extra_datadir: Option<PathBuf>,
    run_id: String,
    reg: RunRegistry,
    on_event: Channel<LaunchEvent>,
) -> Result<Option<ExitOutcome>, String> {
    // Every content folder, so the engine finds a game the scan found in a
    // folder other than its own.
    let mut datadir = coilbox_proc::spring_datadir(&data_dir);
    // With a folder set to read only, the engine is told the one settings file
    // to read. A test launch names its own.
    let mut args = args;
    let mut borrowed = None;
    if !args.iter().any(|a| a == "--config") {
        let engine_dir = bin.parent().filter(|dir| !dir.as_os_str().is_empty());
        if let Some(config) = engine_dir.and_then(|engine_dir| {
            coilbox_proc::exclusive_config(
                coilbox_portable::is_portable(),
                engine_dir,
                Path::new(&data_dir),
            )
        }) {
            borrowed = Some(launch_settings::LaunchKeys::add(
                &config,
                extra_datadir.as_deref(),
            )?);
            args.splice(0..0, ["--config".into(), config.display().to_string()]);
        }
    }
    if let Some(extra) = &extra_datadir {
        datadir = launch_settings::with_extra_datadir(&datadir, extra)?;
    }
    let (stdout, stderr, output_log) = output_streams();
    // Held to the end of the run, when it takes this launch's settings out.
    let _borrowed = borrowed;
    let mut cmd = coilbox_proc::host_command(&bin);
    cmd.args(&args)
        .env("SPRING_DATADIR", datadir)
        // To a file rather than a pipe, so nothing here has to keep reading it.
        // It is the only record of an engine that dies before its infolog.
        .stdout(stdout)
        .stderr(stderr);
    if let Some(engine_dir) = bin.parent() {
        cmd.envs(coilbox_proc::isolation_env(
            coilbox_portable::is_portable(),
            engine_dir,
        ));
    }
    cmd.envs(coilbox_proc::write_dir_env(
        coilbox_portable::is_portable(),
        Path::new(&data_dir),
    ));

    let launch = LaunchDetails {
        command: coilbox_proc::shell_line(&bin, &args),
        env: coilbox_proc::describe_host_env(),
        output_log,
    };
    let child = cmd
        .spawn()
        .map_err(|e| format!("failed to launch engine: {e}"))?;
    // For as long as this launch is in flight, so a replay analysis stands
    // aside for the game and does not start under it.
    let _playing = coilbox_proc::game_started();
    reg.lock().unwrap().insert(run_id.clone(), child);
    let _ = on_event.send(LaunchEvent::Started);

    loop {
        // Hold the lock only long enough to poll; releasing it between ticks lets
        // play_cancel remove and kill the child.
        let exited = {
            let mut map = reg.lock().unwrap();
            match map.get_mut(&run_id) {
                Some(child) => match child.try_wait() {
                    Ok(Some(status)) => {
                        map.remove(&run_id);
                        Some(ExitOutcome {
                            launch: Some(launch.clone()),
                            ..ExitOutcome::from_status(&status)
                        })
                    }
                    Ok(None) => None,
                    // This loop is what clears the entry, so it clears it on the
                    // way out as well.
                    Err(e) => {
                        map.remove(&run_id);
                        return Err(e.to_string());
                    }
                },
                // Gone from the registry -> play_cancel took it.
                None => return Ok(None),
            }
        };
        if let Some(outcome) = exited {
            let _ = on_event.send(LaunchEvent::Exited {
                code: outcome.code,
                signal: outcome.signal,
            });
            return Ok(Some(outcome));
        }
        std::thread::sleep(POLL_INTERVAL);
    }
}

/// Answer a launch request, running `first` only if no request with this run id
/// has come before.
///
/// A page reload drops a launch request and Tauri sends it again. A copy gets
/// the first request's answer, however far the first has got, so it never
/// starts a game (issues #6223 and #6243).
async fn answer_once<Fut: Future<Output = Reply>>(
    requests: &LaunchRequests,
    run_id: &str,
    first: impl FnOnce() -> Fut,
) -> Reply {
    requests.once(run_id, first).await.unwrap_or_else(|| {
        Ok(CliResult::err(
            "the launch this request repeats ended without an answer",
        ))
    })
}

/// Turn a finished launch task into the command's reply, shared by the three
/// launch commands.
///
/// A cancelled run reports no exit status at all, which is how the frontend tells
/// a cancel from a crash: `play_cancel` takes the child out of the registry, so
/// the poll loop never sees it exit.
fn launch_result<E: std::fmt::Display>(
    result: Result<Result<Option<ExitOutcome>, String>, E>,
) -> CliResult {
    match result {
        Ok(Ok(Some(o))) => CliResult::ok(json!({
            "exitCode": o.code,
            "signal": o.signal,
            "launch": o.launch,
        })),
        Ok(Ok(None)) => CliResult::ok(json!({ "exitCode": null, "signal": null })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("launch task failed: {e}")),
    }
}

/// `play_launch` — write the start script and launch the engine, resolving when
/// the engine process exits (the UI's unfreeze signal). Refuses to start a second
/// game while one is already running.
///
/// `autohost` opens coilbox's end of the engine's autohost interface for this
/// run, so [`play_ask_lua_rules`] can reach the game while it runs. Only the
/// unit builder's sandbox asks for it (issue #3346). A `config` that needs one
/// for its players' passwords gets one without asking.
///
/// `test_launch` is the unit builder's Test in game. It runs on a configuration
/// file of coilbox's own rather than the player's, muted and in a window, see
/// [`launch_settings::test_config_file`] (issue #5198).
// Each argument is one field of the IPC payload, so grouping them would only
// move the width into a struct the frontend then has to nest.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn play_launch<R: Runtime>(
    app: AppHandle<R>,
    reg: State<'_, RunRegistry>,
    hosts: State<'_, AutohostRegistry>,
    requests: State<'_, LaunchRequests>,
    config: BattleConfig,
    executable: String,
    data_dir: String,
    run_id: String,
    autohost: Option<bool>,
    test_launch: Option<bool>,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let id = run_id.clone();
    answer_once(requests.inner(), &id, || {
        start_launch(
            app,
            reg,
            hosts,
            config,
            executable,
            data_dir,
            run_id,
            autohost,
            test_launch,
            on_event,
        )
    })
    .await
}

/// The first request for a run id: everything `play_launch` does.
#[allow(clippy::too_many_arguments)]
async fn start_launch<R: Runtime>(
    app: AppHandle<R>,
    reg: State<'_, RunRegistry>,
    hosts: State<'_, AutohostRegistry>,
    config: BattleConfig,
    executable: String,
    data_dir: String,
    run_id: String,
    autohost: Option<bool>,
    test_launch: Option<bool>,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let bin = PathBuf::from(&executable);
    if !bin.is_file() {
        return Ok(CliResult::err(format!(
            "engine executable not found: {executable}"
        )));
    }
    // Single game at a time.
    if !live_runs(&reg).is_empty() {
        return Ok(CliResult::err("a game is already running"));
    }

    let path = match script_path(&app) {
        Ok(p) => p,
        Err(e) => return Ok(CliResult::err(e)),
    };
    if let Some(parent) = path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return Ok(CliResult::err(format!("could not create script dir: {e}")));
        }
    }
    let app_data = match coilbox_portable::data_dir(&app) {
        Ok(dir) => dir,
        Err(e) => return Ok(CliResult::err(e)),
    };
    let launch = ToWrite {
        script: path,
        app_data,
        bin: bin.clone(),
        data_dir: data_dir.clone(),
        autohost: autohost == Some(true),
        test_launch: test_launch == Some(true),
    };
    let Written {
        args,
        extra_datadir,
        // Held to the end of the run.
        host: _host,
    } = match launch.write(config, &hosts, &run_id, autohost::Autohost::bind) {
        Ok(written) => written,
        Err(e) => return Ok(CliResult::err(e)),
    };
    let reg = reg.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        launch_blocking_with(bin, args, data_dir, extra_datadir, run_id, reg, on_event)
    })
    .await;

    Ok(launch_result(result))
}

/// What [`start_launch`] writes the files of one launch from.
struct ToWrite {
    /// Where the start script goes.
    script: PathBuf,
    app_data: PathBuf,
    bin: PathBuf,
    data_dir: String,
    /// The caller cannot do without the autohost interface.
    autohost: bool,
    test_launch: bool,
}

/// What the engine is started with.
struct Written {
    args: Vec<String>,
    extra_datadir: Option<PathBuf>,
    host: Option<OpenAutohost>,
}

/// How an [`autohost::Autohost`] is opened, which a test can have fail.
type Bind = fn(BTreeMap<String, String>) -> std::io::Result<Arc<autohost::Autohost>>;

impl ToWrite {
    /// Write the start script and this launch's settings, and open the autohost
    /// interface if the launch has a use for it.
    fn write(
        &self,
        mut config: BattleConfig,
        hosts: &AutohostRegistry,
        run_id: &str,
        bind: Bind,
    ) -> Result<Written, String> {
        let language = launch_settings::language(&config)?.map(String::from);
        let language = language.as_deref();
        let mut reached = None;
        if config.passwords_need_console {
            // A password that changed without the running game hearing of it
            // would keep a returning player out. So with no way to tell the game
            // there are none, and it starts all the same.
            match self.reach_the_game(&config, language, hosts, run_id, bind) {
                Ok(opened) => reached = Some(opened),
                Err(why) => {
                    eprintln!("play: the players' script passwords were left out: {why}");
                    config.drop_player_passwords();
                }
            }
        }
        let script = generate_script(&config)?;
        write_private(&self.script, &script)
            .map_err(|e| format!("could not write script.txt: {e}"))?;

        let script_args = build_engine_args(&self.script.to_string_lossy(), None);
        if let Some((host, extra_datadir)) = reached {
            return Ok(Written {
                args: script_args,
                extra_datadir: Some(extra_datadir),
                host: Some(host),
            });
        }
        let host = self
            .autohost
            .then(|| open_autohost(hosts, run_id, BTreeMap::new(), bind))
            .transpose()?;
        let port = host.as_ref().map(|host| host.port);
        let mut args = Vec::new();
        let mut extra_datadir = None;
        // A test launch's own file is the only one the engine reads, so this
        // launch's settings go into it rather than into a data folder.
        if self.test_launch {
            let file = launch_settings::test_config_file(&self.app_data);
            launch_settings::write_test_config(&file, port, language)?;
            args.push("--config".to_string());
            args.push(file.to_string_lossy().into_owned());
        } else if let Some(text) = launch_settings::text(port, language) {
            extra_datadir = Some(self.write_settings(&text)?);
        }
        args.extend(script_args);
        Ok(Written {
            args,
            extra_datadir,
            host,
        })
    }

    /// Write this launch's settings file. Answers the folder to add to
    /// `SPRING_DATADIR`.
    fn write_settings(&self, text: &str) -> Result<PathBuf, String> {
        let dir = launch_settings::settings_dir(&self.app_data);
        launch_settings::write(&dir, text)?;
        Ok(dir)
    }

    /// Open the autohost interface for the players' passwords, or say what is in
    /// the way. Everything that could stop the engine starting with it, or have
    /// it ignored, is looked at here, while the game can still go without.
    fn reach_the_game(
        &self,
        config: &BattleConfig,
        language: Option<&str>,
        hosts: &AutohostRegistry,
        run_id: &str,
        bind: Bind,
    ) -> Result<(OpenAutohost, PathBuf), String> {
        // The host can close coilbox while the game runs on. Windows then has the
        // engine's socket say there is a byte to read and fails the read, and the
        // engine (`AutohostInterface::GetChatMessage`) has nothing to catch that,
        // so the game would end for everybody. Measured on a GitHub runner.
        if cfg!(windows) {
            return Err(
                "on Windows a game connected to coilbox may end when coilbox closes".into(),
            );
        }
        let portable = coilbox_portable::is_portable();
        let content_root = Path::new(&self.data_dir);
        let datadir = coilbox_proc::spring_datadir(&self.data_dir);
        let own = launch_settings::settings_dir(&self.app_data);
        launch_settings::with_extra_datadir(&datadir, &own)?;
        let engine_dir = self
            .bin
            .parent()
            .filter(|dir| !dir.as_os_str().is_empty())
            .ok_or("the engine's folder is not known")?;
        let only_file = coilbox_proc::exclusive_config(portable, engine_dir, content_root);
        let dirs = coilbox_proc::settings_dirs(portable, engine_dir, content_root, &datadir);
        launch_settings::console_refusal(only_file.as_deref(), &dirs)?;
        let host = open_autohost(hosts, run_id, config.player_passwords(), bind)?;
        let text = launch_settings::text(Some(host.port), language).unwrap_or_default();
        let dir = self.write_settings(&text)?;
        Ok((host, dir))
    }
}

/// A run's entry in the [`AutohostRegistry`], closed and taken out when this
/// goes.
struct OpenAutohost {
    hosts: AutohostRegistry,
    run_id: String,
    /// The port to put in the launch's settings file.
    port: u16,
}

impl Drop for OpenAutohost {
    fn drop(&mut self) {
        if let Some(host) = self.hosts.lock().unwrap().remove(&self.run_id) {
            host.close();
        }
    }
}

/// Bind the autohost socket for `run_id`.
fn open_autohost(
    hosts: &AutohostRegistry,
    run_id: &str,
    passwords: BTreeMap<String, String>,
    bind: Bind,
) -> Result<OpenAutohost, String> {
    let host = bind(passwords)
        .map_err(|e| format!("could not open a port for the game to talk to: {e}"))?;
    let port = host.port();
    hosts.lock().unwrap().insert(run_id.to_string(), host);
    Ok(OpenAutohost {
        hosts: hosts.clone(),
        run_id: run_id.to_string(),
        port,
    })
}

/// How long [`play_ask_lua_rules`] waits for the game to answer.
///
/// The sandbox's reload of the unit script framework answered in 16 to 23 ms
/// on Splinter Faction 0.1.89 (issue #3346). The slowest reload measured is
/// the 1.0 s a `/luarules reload` of all 109 of that game's gadgets took
/// (`docs/developers/engine-reload.md`), which bounds reloading one of them.
/// Ten times that is a chosen margin for a slower machine, not a measurement.
const ASK_WAIT: Duration = Duration::from_secs(10);

/// `play_ask_lua_rules` — send `/luarules <message>` to the game `run_id` is
/// running, and wait for a Lua message from it starting with `reply`. Answers
/// that message, and how long it took in seconds.
///
/// The unit builder's sandbox uses it to have its gadget reload the unit's
/// script (issue #3346). The run has to have been launched with `autohost`.
#[tauri::command]
async fn play_ask_lua_rules(
    hosts: State<'_, AutohostRegistry>,
    run_id: String,
    message: String,
    reply: String,
) -> Result<CliResult, ()> {
    let Some(host) = hosts.lock().unwrap().get(&run_id).cloned() else {
        return Ok(CliResult::err(
            "That game was not launched with a way to reach it.",
        ));
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        host.ask_lua_rules(&message, &reply, ASK_WAIT)
    })
    .await;
    Ok(match result {
        Ok(Ok((answer, took))) => CliResult::ok(json!({
            "answer": answer,
            "seconds": took.as_secs_f64(),
        })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("LuaRules task failed: {e}")),
    })
}

/// `play_launch_replay` — launch the engine to play back a demo (`.sdfz`). Unlike
/// `play_launch` this writes no start script: the engine reads map/game/players
/// from the demo when it's passed as the positional argument. Shares the run
/// registry, so it refuses to start while any game/replay is already running.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn play_launch_replay<R: Runtime>(
    _app: AppHandle<R>,
    reg: State<'_, RunRegistry>,
    requests: State<'_, LaunchRequests>,
    demo_path: String,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let id = run_id.clone();
    answer_once(requests.inner(), &id, || {
        start_replay(reg, demo_path, executable, data_dir, run_id, on_event)
    })
    .await
}

/// The first request for a run id: everything `play_launch_replay` does.
async fn start_replay(
    reg: State<'_, RunRegistry>,
    demo_path: String,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let bin = PathBuf::from(&executable);
    if !bin.is_file() {
        return Ok(CliResult::err(format!(
            "engine executable not found: {executable}"
        )));
    }
    if !PathBuf::from(&demo_path).is_file() {
        return Ok(CliResult::err(format!("replay not found: {demo_path}")));
    }
    // Single game/replay at a time.
    if !live_runs(&reg).is_empty() {
        return Ok(CliResult::err("a game is already running"));
    }

    let args = build_engine_args(&demo_path, None);
    let reg = reg.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        launch_blocking(bin, args, data_dir, run_id, reg, on_event)
    })
    .await;

    Ok(launch_result(result))
}

/// `play_launch_save` — resume a savegame (`.ssf`/`.slsf`). Like `play_launch_replay`
/// this writes no start script: the engine reads everything from the save when it's
/// passed as the positional argument (it dispatches on the extension). Shares the
/// run registry, so it refuses to start while any game/replay is already running.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn play_launch_save<R: Runtime>(
    _app: AppHandle<R>,
    reg: State<'_, RunRegistry>,
    requests: State<'_, LaunchRequests>,
    save_path: String,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let id = run_id.clone();
    answer_once(requests.inner(), &id, || {
        start_save(reg, save_path, executable, data_dir, run_id, on_event)
    })
    .await
}

/// The first request for a run id: everything `play_launch_save` does.
async fn start_save(
    reg: State<'_, RunRegistry>,
    save_path: String,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
) -> Reply {
    let bin = PathBuf::from(&executable);
    if !bin.is_file() {
        return Ok(CliResult::err(format!(
            "engine executable not found: {executable}"
        )));
    }
    if !PathBuf::from(&save_path).is_file() {
        return Ok(CliResult::err(format!("savegame not found: {save_path}")));
    }
    // Single game/replay at a time.
    if !live_runs(&reg).is_empty() {
        return Ok(CliResult::err("a game is already running"));
    }

    let args = build_engine_args(&save_path, None);
    let reg = reg.inner().clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        launch_blocking(bin, args, data_dir, run_id, reg, on_event)
    })
    .await;

    Ok(launch_result(result))
}

/// Launch the engine on a start script that `prepare` writes, through the same
/// registry as every other launch, for a command in another plugin that makes a
/// game of its own first (issue #3793).
///
/// The registry is checked before `prepare` runs, because `prepare` may rewrite
/// a game folder that the running game has open. Resolves when the engine
/// exits, as [`play_launch_replay`] does. `prepare` runs on a blocking thread
/// and answers the script's path.
pub async fn launch_prepared<R: Runtime>(
    app: &AppHandle<R>,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
    prepare: impl FnOnce() -> Result<PathBuf, String> + Send + 'static,
) -> CliResult {
    let Some(reg) = app.try_state::<RunRegistry>() else {
        return CliResult::err("the game launcher is not available");
    };
    launch_prepared_on(
        reg.inner().clone(),
        executable,
        data_dir,
        run_id,
        on_event,
        prepare,
    )
    .await
}

async fn launch_prepared_on(
    reg: RunRegistry,
    executable: String,
    data_dir: String,
    run_id: String,
    on_event: Channel<LaunchEvent>,
    prepare: impl FnOnce() -> Result<PathBuf, String> + Send + 'static,
) -> CliResult {
    let bin = PathBuf::from(&executable);
    if !bin.is_file() {
        return CliResult::err(format!("engine executable not found: {executable}"));
    }
    // Single game at a time.
    if !live_runs(&reg).is_empty() {
        return CliResult::err("a game is already running");
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let script = prepare()?;
        let args = build_engine_args(&script.to_string_lossy(), None);
        launch_blocking(bin, args, data_dir, run_id, reg, on_event)
    })
    .await;
    launch_result(result)
}

/// `play_cancel` — kill an in-flight game by run id (its launch resolves shortly
/// after, unfreezing the UI).
#[tauri::command]
async fn play_cancel(reg: State<'_, RunRegistry>, run_id: String) -> Result<CliResult, ()> {
    let child = reg.lock().unwrap().remove(&run_id);
    Ok(match child {
        Some(mut c) => {
            let _ = c.kill();
            let _ = c.wait();
            CliResult::ok(json!({ "cancelled": true }))
        }
        None => CliResult::ok(json!({ "cancelled": false })),
    })
}

/// `play_status` — the runs with an engine up right now. The frontend's own record
/// of a run goes with the webview, and this is how it finds a game that is still
/// running after a reload. Open Annihilation runs share the registry and are
/// left out, or the page would take one on as an engine game (issue #6231).
#[tauri::command]
async fn play_status(
    reg: State<'_, RunRegistry>,
    follows: State<'_, oa_launch::OaFollows>,
) -> Result<CliResult, ()> {
    Ok(CliResult::ok(
        json!({ "runs": oa_launch::engine_runs(&reg, &follows) }),
    ))
}

/// `play_focus` — bring the running game's window back to the foreground (the user
/// alt-tabbed to Coilbox mid-game). Maps the run id to the live child's PID so the
/// PID never crosses the IPC boundary. Best-effort: returns `focused: false` when
/// no window could be raised (e.g. Wayland, or the process has no window yet).
#[tauri::command]
async fn play_focus(reg: State<'_, RunRegistry>, run_id: String) -> Result<CliResult, ()> {
    let pid = pid_of(&reg, &run_id);
    Ok(match pid {
        Some(pid) => CliResult::ok(json!({ "focused": focus::focus_pid(pid) })),
        None => CliResult::err("no running game with that id"),
    })
}

/// Every folder the engine launched with content root `data_dir` could have
/// written its `infolog.txt` to.
fn infolog_dirs<R: Runtime>(app: &AppHandle<R>, data_dir: &str) -> Vec<PathBuf> {
    let documents = app.path().document_dir().ok();
    let base = infolog::LogBaseDirs::from_env(documents);
    let mut dirs = infolog::candidate_dirs(infolog::current_os(), &base, data_dir);
    // Where the engine was told to write when `data_dir` is read only.
    dirs.extend(coilbox_proc::save_dir(Path::new(data_dir)));
    // The other content folders the engine was launched with. It writes to the
    // first folder it can, which is one of these when `data_dir` is read-only.
    let mut roots = vec![std::path::PathBuf::from(data_dir)];
    for extra in coilbox_proc::extra_datadirs(data_dir).split(coilbox_proc::DATADIR_SEP) {
        let extra = std::path::PathBuf::from(extra);
        if !extra.as_os_str().is_empty() && !dirs.contains(&extra) {
            dirs.push(extra.clone());
        }
        roots.push(extra);
    }
    // An engine can write to its own folder instead, and a portable coilbox
    // makes every engine do so.
    roots.retain(|r| !r.as_os_str().is_empty());
    for dir in roots.iter().flat_map(|r| infolog::engine_dirs(r)) {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

/// `play_infolog` — read the tail of the engine's most recent `infolog.txt`, for
/// crash triage and for the engine log page in settings (issue #379). With no
/// `max_lines` it reads the whole file, which is what a crash report copies.
///
/// The log is not in `data_dir`, whatever the content root says: the engine writes
/// it to its own write dir, which on unix is `~/.config/spring` long before it is
/// anything coilbox named. See `infolog::candidate_dirs` for the search, and the
/// module docs for why.
///
/// This reports the newest log it can find and when it was written, and says
/// nothing about which run it belongs to. The caller knows when its launch
/// started, so the caller decides whether this log is that run's.
#[tauri::command]
async fn play_infolog<R: Runtime>(
    app: AppHandle<R>,
    data_dir: String,
    max_lines: Option<usize>,
) -> CliResult {
    let dirs = infolog_dirs(&app, &data_dir);
    let Some(path) = infolog::newest_log(&dirs) else {
        return CliResult::err("no engine log was found");
    };
    match infolog::read_tail(&path, max_lines.unwrap_or(usize::MAX)) {
        Ok(tail) => CliResult::ok(json!({ "log": tail })),
        Err(e) => CliResult::err(e),
    }
}

/// `play_engine_output` reads the whole of the file the last launch's stdout and
/// stderr went to, for a crash report. An engine that dies before it opens
/// `infolog.txt` prints its reason only here. Answers `{ log: null }` when no
/// launch has written one this session.
#[tauri::command]
async fn play_engine_output() -> CliResult {
    let Some(path) = OUTPUT_LOG.get().filter(|p| p.is_file()) else {
        return CliResult::ok(json!({ "log": null }));
    };
    match infolog::read_tail(path, usize::MAX) {
        Ok(log) => CliResult::ok(json!({ "log": log })),
        Err(e) => CliResult::err(e),
    }
}

/// The text of every engine log that this run wrote: the file its output went to
/// and the engine's own `infolog.txt`. The engine sends each log line to both, so
/// either holds the save lines. A log last written before the run started is an
/// earlier run's, and is left out.
fn logs_written_since<R: Runtime>(app: &AppHandle<R>, data_dir: &str, started_ms: u64) -> String {
    let newest_infolog = infolog::newest_log(&infolog_dirs(app, data_dir));
    let mut text = String::new();
    for path in OUTPUT_LOG.get().into_iter().cloned().chain(newest_infolog) {
        if let Ok(log) = infolog::read_tail(&path, usize::MAX) {
            if log.modified_ms >= started_ms {
                text.push_str(&log.lines.join("\n"));
                text.push('\n');
            }
        }
    }
    text
}

/// `play_record_saves` records each save a game made once it has exited, with the
/// game time it was made at and the launch it belongs to (issue #6377). Answers
/// how many records it wrote.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn play_record_saves<R: Runtime>(
    app: AppHandle<R>,
    run_id: String,
    data_dir: String,
    started_ms: u64,
    kind: String,
    screen: String,
    title: Option<String>,
    engine_version: String,
    resumed: Option<String>,
) -> CliResult {
    let file = match coilbox_portable::data_dir(&app) {
        Ok(dir) => saves::records_path(&dir),
        Err(e) => return CliResult::err(e),
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        let log = logs_written_since(&app, &data_dir, started_ms);
        // The folders `list_saves` reads, so a record's path is the page's.
        let mut roots = vec![PathBuf::from(&data_dir)];
        roots.extend(coilbox_proc::save_dir(Path::new(&data_dir)));
        let launch = saves::Launch {
            run_id,
            started_ms,
            kind,
            screen,
            title,
            engine_version,
            resumed,
        };
        saves::record_run(&file, &log, &roots, &launch)
    })
    .await;
    match result {
        Ok(Ok(recorded)) => CliResult::ok(json!({ "recorded": recorded })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("recording saves failed: {e}")),
    }
}

/// `play_save_records` answers the records `play_record_saves` has written, less
/// those whose save file is gone.
#[tauri::command]
async fn play_save_records<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let file = match coilbox_portable::data_dir(&app) {
        Ok(dir) => saves::records_path(&dir),
        Err(e) => return CliResult::err(e),
    };
    match tauri::async_runtime::spawn_blocking(move || saves::load_records(&file)).await {
        Ok(Ok(records)) => CliResult::ok(json!({ "records": records })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("reading the save records failed: {e}")),
    }
}

/// `play_system_info` — the operating system, its version and the CPU
/// architecture, for the engine log page to show next to the log's path.
#[tauri::command]
async fn play_system_info() -> CliResult {
    CliResult::ok(json!(sysinfo::read()))
}

/// `play_oa_find` looks for Open Annihilation where its installer puts it
/// (issue #4943). It answers `{ found: null }` when OA is not there, which is
/// not an error: Linux has no place to look and a player may not have OA at all.
#[tauri::command]
async fn play_oa_find() -> CliResult {
    let found = tauri::async_runtime::spawn_blocking(|| oa::find_in(&oa::default_paths())).await;
    match found {
        Ok(found) => CliResult::ok(json!({
            "found": found.map(|(path, version)| json!({
                "path": path.display().to_string(),
                "version": version,
            })),
        })),
        Err(e) => CliResult::err(format!("Open Annihilation search failed: {e}")),
    }
}

/// `play_oa_check` runs the program at `path` with `--version` and answers its
/// version line, or rejects with why it is not a working Open Annihilation. The
/// frontend stores a path only after this accepts it.
#[tauri::command]
async fn play_oa_check(path: String) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        oa::check_with_default_wait(Path::new(&path)).map(|version| (path, version))
    })
    .await;
    match result {
        Ok(Ok((path, version))) => CliResult::ok(json!({ "path": path, "version": version })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("Open Annihilation check failed: {e}")),
    }
}

/// `play_oa_maps` lists the maps the Open Annihilation at `path` has installed
/// (issue #4946), as `{ maps: [{ shownName, key }] }`, for the host form's map
/// choice. Rejects with why the program could not list them.
#[tauri::command]
async fn play_oa_maps(path: String) -> CliResult {
    let result = tauri::async_runtime::spawn_blocking(move || {
        oa::list_maps_with_default_wait(Path::new(&path))
    })
    .await;
    match result {
        Ok(Ok(maps)) => CliResult::ok(json!({ "maps": maps })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("Open Annihilation map list failed: {e}")),
    }
}

/// `play_oa_game_folder` answers the Total Annihilation folder Open
/// Annihilation is set to use (#6437), as `{ folder }`, or `{ folder: null }`
/// when it records none that is there.
#[tauri::command]
async fn play_oa_game_folder() -> CliResult {
    let found = tauri::async_runtime::spawn_blocking(oa_folder::game_folder).await;
    match found {
        Ok(folder) => CliResult::ok(json!({ "folder": folder })),
        Err(e) => CliResult::err(format!("Open Annihilation folder lookup failed: {e}")),
    }
}

/// Build the plugin. Registered as `"coilbox-play"` (crate name minus the
/// `tauri-plugin-` prefix); the frontend invokes `plugin:coilbox-play|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-play")
        .setup(|app, _api| {
            app.manage(RunRegistry::default());
            app.manage(LaunchRequests::default());
            app.manage(AutohostRegistry::default());
            app.manage(oa_launch::OaRegistry::default());
            app.manage(oa_launch::OaFollows::default());
            if let Ok(cache) = coilbox_portable::cache_dir(app) {
                let _ = OUTPUT_LOG.set(cache.join(OUTPUT_LOG_NAME));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            play_generate_script,
            play_export_script,
            play_export_preset,
            play_import_preset,
            play_chobby_presets_find,
            play_chobby_presets_read,
            play_chobby_presets_write,
            play_launch,
            play_launch_replay,
            play_launch_save,
            play_cancel,
            play_status,
            play_ask_lua_rules,
            play_focus,
            play_infolog,
            play_engine_output,
            play_record_saves,
            play_save_records,
            play_system_info,
            play_oa_find,
            play_oa_check,
            play_oa_maps,
            play_oa_game_folder,
            oa_launch::play_oa_launch,
            oa_launch::play_oa_cancel,
            oa_launch::play_oa_status,
            oa_launch::play_oa_follow
        ])
        .build()
}

/// A folder for one test, deleted when it goes.
#[cfg(test)]
struct Scratch(PathBuf);

#[cfg(test)]
impl Scratch {
    fn new() -> Self {
        static MADE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let nth = MADE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let name = format!("coilbox-play-{}-{nth}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

#[cfg(test)]
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(test)]
mod tests {
    //! What [`pid_of`] promises, driven through [`launch_blocking`] rather than
    //! by writing into the registry by hand. The promise is about when an entry
    //! is there and when it is not, and only the real launch decides that.

    use super::*;

    /// A process that stays up long enough to be asked about, and one that is
    /// over before it is. Two commands rather than one with an argument,
    /// because Windows spells both differently.
    fn a_process_that_lasts() -> (PathBuf, Vec<String>) {
        if cfg!(windows) {
            // No `sleep` on Windows, and `timeout` wants a console it has not
            // got here. Pinging loopback three times is the usual stand-in and
            // takes about two seconds.
            (
                PathBuf::from("cmd"),
                vec!["/C".into(), "ping -n 3 127.0.0.1 >NUL".into()],
            )
        } else {
            (PathBuf::from("sh"), vec!["-c".into(), "sleep 2".into()])
        }
    }

    /// Somewhere to hang a run's data dir that is not somebody's real one. The
    /// engine stand-ins here never read it.
    fn a_data_dir() -> String {
        std::env::temp_dir().to_string_lossy().into_owned()
    }

    /// A channel that throws away whatever the launch says. The lifecycle
    /// events are the frontend's, and these tests are about the registry.
    fn nowhere() -> Channel<LaunchEvent> {
        Channel::new(|_| Ok(()))
    }

    /// Wait for a launch on another thread to have got as far as recording its
    /// child, rather than sleeping for a guess at how long a spawn takes.
    fn eventually_running(reg: &RunRegistry, run_id: &str) -> u32 {
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        loop {
            if let Some(pid) = pid_of(reg, run_id) {
                return pid;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "the launch never recorded a child"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    /// The whole of what a caller outside this plugin is being promised: while
    /// the run is going, `pid_of` names a process that is genuinely there, and
    /// once it has finished it names nothing at all.
    ///
    /// The second half is the one that matters. The relay sidecar stops
    /// relaying when the process it was told to watch exits, so a registry that
    /// held on to a finished run would hand out a pid that either reads as gone
    /// and ends somebody else's game, or has since been given to an unrelated
    /// process. Neither is a pid worth sending.
    #[test]
    fn a_run_names_a_live_process_while_it_lasts_and_nothing_once_it_is_over() {
        let reg = RunRegistry::default();
        let (bin, args) = a_process_that_lasts();
        let launching = {
            let reg = reg.clone();
            std::thread::spawn(move || {
                launch_blocking(bin, args, a_data_dir(), "a-run".to_string(), reg, nowhere())
            })
        };

        let pid = eventually_running(&reg, "a-run");
        assert!(
            coilbox_proc::is_running(pid),
            "a pid handed out for a live run has to name a process that is there"
        );
        assert_eq!(
            pid_of(&reg, "some-other-run"),
            None,
            "a run id nothing launched under is not the running one"
        );
        assert!(
            coilbox_proc::game_running(),
            "a replay analysis has to be able to see that a game is being played"
        );

        launching
            .join()
            .expect("the launch thread")
            .expect("a process that starts and ends")
            .expect("a run nothing cancelled reports how it ended");
        assert_eq!(
            pid_of(&reg, "a-run"),
            None,
            "a finished run has no pid to give out, and giving out its old one would name \
             a process that has gone or, later, one that has nothing to do with coilbox"
        );
    }

    /// Issue #5896: an engine from a writable folder would otherwise read, and
    /// rewrite, the settings file in every folder of `SPRING_DATADIR`.
    #[cfg(unix)]
    #[test]
    fn a_launch_with_a_read_only_folder_listed_names_one_settings_file() {
        use std::os::unix::fs::PermissionsExt;

        let tmp = std::env::temp_dir().join(format!("coilbox-config-{}", std::process::id()));
        let (content, engine, bar) = (tmp.join("content"), tmp.join("engine"), tmp.join("bar"));
        for dir in [&content, &engine, &bar] {
            std::fs::create_dir_all(dir).unwrap();
        }
        // Isolated, so the engine's write folder is its own, here.
        std::fs::write(engine.join("isolated.txt"), "").unwrap();
        std::fs::write(content.join("springsettings.cfg"), "MSAALevel = 8\n").unwrap();
        let bin = engine.join("spring");
        std::fs::write(
            &bin,
            "#!/bin/sh\necho \"$@\" > \"$(dirname \"$0\")/args\"\n",
        )
        .unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        coilbox_proc::set_save_folders(coilbox_proc::SaveFolders {
            read_only: vec![bar],
            writable: vec![("content".into(), content.clone())],
            ..Default::default()
        });

        launch_blocking(
            bin,
            vec!["script.txt".into()],
            content.display().to_string(),
            "a-run".to_string(),
            RunRegistry::default(),
            nowhere(),
        )
        .expect("the stand-in runs");

        coilbox_proc::set_save_folders(coilbox_proc::SaveFolders::default());
        let file = engine.join("springsettings.cfg");
        assert_eq!(
            std::fs::read_to_string(engine.join("args")).unwrap(),
            format!("--config {} script.txt\n", file.display())
        );
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "MSAALevel = 8\n");
        std::fs::remove_dir_all(&tmp).expect("clean up");
    }

    /// A folder of its own for one launch, and what it is written from.
    fn a_launch(at: &Path) -> ToWrite {
        for dir in ["content", "engine"] {
            std::fs::create_dir_all(at.join(dir)).unwrap();
        }
        // Isolated, so no settings of the person running the tests are read.
        std::fs::write(at.join("engine").join("isolated.txt"), "").unwrap();
        ToWrite {
            script: at.join("script.txt"),
            app_data: at.join("app"),
            bin: at.join("engine").join("spring"),
            data_dir: at.join("content").display().to_string(),
            autohost: false,
            test_launch: false,
        }
    }

    fn hosted_on_a_lobby() -> BattleConfig {
        BattleConfig {
            map_name: "A map".into(),
            game_type: "A game".into(),
            my_player_name: "alice".into(),
            players: ["alice", "bob"]
                .map(|name| script::Player {
                    name: name.into(),
                    spectator: true,
                    password: (name == "bob").then(|| "sent".into()),
                    ..Default::default()
                })
                .into(),
            passwords_need_console: true,
            ..Default::default()
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn a_game_with_passwords_has_a_way_to_hear_new_ones() {
        let tmp = Scratch::new();
        let launch = a_launch(tmp.path());
        let hosts = AutohostRegistry::default();
        let written = launch
            .write(
                hosted_on_a_lobby(),
                &hosts,
                "a-run",
                autohost::Autohost::bind,
            )
            .unwrap();

        let script = std::fs::read_to_string(&launch.script).unwrap();
        assert!(script.contains("Password=sent;"), "{script}");
        let port = written.host.as_ref().unwrap().port;
        let dir = written.extra_datadir.as_ref().unwrap();
        let settings = std::fs::read_to_string(dir.join("springsettings.cfg")).unwrap();
        assert!(
            settings.contains(&format!("AutohostPort = {port}\n")),
            "{settings}"
        );
        let host = hosts.lock().unwrap().get("a-run").cloned().unwrap();
        assert_eq!(host.set_password("bob", "new"), Ok(true));
        assert_eq!(host.set_password("alice", "new"), Ok(false));

        drop(written);
        assert!(host.is_closed());
        assert!(hosts.lock().unwrap().is_empty());
    }

    /// The game has to start, so what is written is what a launch without the
    /// interface writes.
    fn assert_starts_without_passwords(launch: &ToWrite, bind: Bind) {
        let hosts = AutohostRegistry::default();
        let written = launch
            .write(hosted_on_a_lobby(), &hosts, "a-run", bind)
            .expect("the launch goes ahead");
        let script = std::fs::read_to_string(&launch.script).unwrap();
        assert!(script.contains("Name=bob;"), "{script}");
        assert!(!script.contains("Password"), "{script}");
        assert_eq!(
            written.args,
            build_engine_args(&launch.script.to_string_lossy(), None)
        );
        assert_eq!(written.extra_datadir, None);
        assert!(written.host.is_none());
        assert!(hosts.lock().unwrap().is_empty());
    }

    /// CI runs only the modules of this name on Windows.
    #[cfg(windows)]
    mod windows_only {
        use super::*;

        #[test]
        fn a_game_starts_without_passwords() {
            let tmp = Scratch::new();
            assert_starts_without_passwords(&a_launch(tmp.path()), autohost::Autohost::bind);
        }
    }

    #[test]
    fn a_game_starts_without_passwords_when_no_port_can_be_opened() {
        let tmp = Scratch::new();
        assert_starts_without_passwords(&a_launch(tmp.path()), |_| {
            Err(std::io::Error::other("none left"))
        });
    }

    #[test]
    fn a_game_starts_without_passwords_when_the_players_settings_are_in_the_way() {
        for line in ["AutohostPort = 1", "WhiteListAdditionalPlayers = 0"] {
            // The engine's own folder, and one it is given.
            for folder in ["engine", "content"] {
                let tmp = Scratch::new();
                let launch = a_launch(tmp.path());
                let file = tmp.path().join(folder).join("springsettings.cfg");
                std::fs::write(file, format!("{line}\n")).unwrap();
                assert_starts_without_passwords(&launch, autohost::Autohost::bind);
            }
        }
    }

    #[test]
    fn a_game_starts_without_passwords_when_the_settings_cannot_be_written() {
        let tmp = Scratch::new();
        let launch = a_launch(tmp.path());
        std::fs::write(&launch.app_data, "a file where the folder goes").unwrap();
        assert_starts_without_passwords(&launch, autohost::Autohost::bind);
    }

    #[test]
    fn a_game_starts_without_passwords_when_its_settings_folder_cannot_be_listed() {
        let tmp = Scratch::new();
        let mut launch = a_launch(tmp.path());
        launch.app_data = tmp
            .path()
            .join(format!("app{}data", coilbox_proc::DATADIR_SEP));
        assert_starts_without_passwords(&launch, autohost::Autohost::bind);
    }

    /// The sandbox is no use without it.
    #[test]
    fn a_launch_that_asked_for_the_interface_is_refused_without_it() {
        let tmp = Scratch::new();
        let mut launch = a_launch(tmp.path());
        launch.autohost = true;
        let bind: Bind = |_| Err(std::io::Error::other("none left"));
        let refused = launch.write(
            BattleConfig::default(),
            &AutohostRegistry::default(),
            "a-run",
            bind,
        );
        assert!(refused.is_err());
    }

    /// A cancelled run is over too, as far as anybody asking is concerned. It
    /// is a separate path through the registry from the one above: `play_cancel`
    /// takes the child out itself rather than the poll loop noticing it exit.
    #[test]
    fn a_cancelled_run_stops_naming_a_process() {
        let reg = RunRegistry::default();
        let (bin, args) = a_process_that_lasts();
        let launching = {
            let reg = reg.clone();
            std::thread::spawn(move || {
                launch_blocking(bin, args, a_data_dir(), "a-run".to_string(), reg, nowhere())
            })
        };
        eventually_running(&reg, "a-run");

        let child = reg.lock().unwrap().remove("a-run");
        let mut child = child.expect("the run is recorded");
        let _ = child.kill();
        let _ = child.wait();

        assert_eq!(pid_of(&reg, "a-run"), None);
        assert!(
            matches!(launching.join().expect("the launch thread"), Ok(None)),
            "a run taken out of the registry reports no exit status, which is how a cancel \
             is told from a crash"
        );
    }

    /// A process that has already gone, recorded the way a launch records one but
    /// with no poll loop left to clear it. Reaped first, so it is certainly over.
    fn an_entry_nothing_will_clear(reg: &RunRegistry, run_id: &str) {
        let (bin, args) = if cfg!(windows) {
            (
                PathBuf::from("cmd"),
                vec!["/C".to_string(), "exit".to_string()],
            )
        } else {
            (
                PathBuf::from("sh"),
                vec!["-c".to_string(), "exit 0".to_string()],
            )
        };
        let mut child = std::process::Command::new(bin).args(args).spawn().unwrap();
        child.wait().unwrap();
        reg.lock().unwrap().insert(run_id.to_string(), child);
    }

    /// One launch request as the launch commands handle it: the first for a run
    /// id starts a process, and `starts` counts how many times that happened.
    /// `before_start` runs once the request has claimed its run id and before
    /// the process starts.
    fn a_launch_request(
        requests: &LaunchRequests,
        reg: &RunRegistry,
        starts: &Arc<std::sync::atomic::AtomicUsize>,
        run_id: &str,
        before_start: impl FnOnce(),
    ) -> serde_json::Value {
        let reply = tauri::async_runtime::block_on(answer_once(requests, run_id, || async {
            starts.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            before_start();
            let (bin, args) = a_process_that_lasts();
            let (reg, id) = (reg.clone(), run_id.to_string());
            let result = tauri::async_runtime::spawn_blocking(move || {
                launch_blocking(bin, args, a_data_dir(), id, reg, nowhere())
            })
            .await;
            Ok(launch_result(result))
        }));
        serde_json::to_value(reply.expect("a launch command never fails")).unwrap()
    }

    /// What every request for the one run has to be answered with: the first
    /// request's exit status, and not the answer of a cancelled run.
    fn assert_how_it_ended(answer: &serde_json::Value, starts: &std::sync::atomic::AtomicUsize) {
        assert_eq!(answer["success"], true, "{answer}");
        assert_eq!(answer["data"]["exitCode"], 0, "{answer}");
        assert_eq!(
            starts.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "one process for one run"
        );
    }

    /// Issue #6243: the page reloads after the request is made and before the
    /// engine has started, so the run is not in the registry yet.
    #[test]
    fn a_launch_sent_again_before_its_process_starts_gets_the_first_answer() {
        let (requests, reg) = (LaunchRequests::default(), RunRegistry::default());
        let starts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (claimed_tx, claimed_rx) = std::sync::mpsc::channel();
        let (go_tx, go_rx) = std::sync::mpsc::channel::<()>();
        let first = {
            let (requests, reg, starts) = (requests.clone(), reg.clone(), starts.clone());
            std::thread::spawn(move || {
                a_launch_request(&requests, &reg, &starts, "a-run", || {
                    claimed_tx.send(()).unwrap();
                    go_rx.recv().unwrap();
                })
            })
        };
        claimed_rx.recv().unwrap();
        assert_eq!(pid_of(&reg, "a-run"), None, "no process yet");
        let copy = {
            let (requests, reg, starts) = (requests.clone(), reg.clone(), starts.clone());
            std::thread::spawn(move || a_launch_request(&requests, &reg, &starts, "a-run", || {}))
        };
        requests.wait_for_a_copy("a-run");
        go_tx.send(()).unwrap();

        let first = first.join().expect("the first request");
        let copy = copy.join().expect("the copy");
        assert_eq!(copy, first);
        assert_how_it_ended(&copy, &starts);
    }

    /// The case issue #6223 fixed, now answered with the first request's own
    /// result rather than one shaped like a cancel.
    #[test]
    fn a_launch_sent_again_while_its_engine_runs_gets_the_first_answer() {
        let (requests, reg) = (LaunchRequests::default(), RunRegistry::default());
        let starts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let first = {
            let (requests, reg, starts) = (requests.clone(), reg.clone(), starts.clone());
            std::thread::spawn(move || a_launch_request(&requests, &reg, &starts, "a-run", || {}))
        };
        eventually_running(&reg, "a-run");

        let copy = a_launch_request(&requests, &reg, &starts, "a-run", || {});

        let first = first.join().expect("the first request");
        assert_eq!(copy, first);
        assert_how_it_ended(&copy, &starts);
    }

    /// Issue #6243: the copy arrives after the game has closed and its run has
    /// left the registry. It must not start the game the player just finished.
    #[test]
    fn a_launch_sent_again_after_its_game_ended_gets_the_first_answer() {
        let (requests, reg) = (LaunchRequests::default(), RunRegistry::default());
        let starts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let first = a_launch_request(&requests, &reg, &starts, "a-run", || {});
        assert_eq!(pid_of(&reg, "a-run"), None, "the game is over");

        let copy = a_launch_request(&requests, &reg, &starts, "a-run", || {});

        assert_eq!(copy, first);
        assert_how_it_ended(&copy, &starts);
    }

    /// A different run id is a new launch, and starts its own process.
    #[test]
    fn a_launch_with_another_run_id_is_not_a_copy() {
        let (requests, reg) = (LaunchRequests::default(), RunRegistry::default());
        let starts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        a_launch_request(&requests, &reg, &starts, "a-run", || {});
        a_launch_request(&requests, &reg, &starts, "another-run", || {});
        assert_eq!(starts.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[test]
    fn a_run_whose_engine_has_gone_is_not_live() {
        let reg = RunRegistry::default();
        an_entry_nothing_will_clear(&reg, "gone");
        assert!(live_runs(&reg).is_empty());
    }

    /// The bug itself: coilbox refusing to start a game because of one that is
    /// not there, with nothing the player could close to get past it.
    #[test]
    fn a_run_whose_engine_has_gone_does_not_refuse_a_launch() {
        let reg = RunRegistry::default();
        an_entry_nothing_will_clear(&reg, "gone");

        let answer = tauri::async_runtime::block_on(launch_prepared_on(
            reg.clone(),
            any_file(),
            a_data_dir(),
            "next".to_string(),
            nowhere(),
            || Err("reached the prepare step".to_string()),
        ));

        assert_eq!(answer.error.as_deref(), Some("reached the prepare step"));
    }

    /// `live_runs` looks at a process without taking its exit status away from the
    /// launch that is waiting for it, or a crash would read as a cancel.
    #[test]
    fn asking_what_is_live_leaves_the_launch_its_exit_status() {
        let reg = RunRegistry::default();
        let (bin, args) = a_process_that_lasts();
        let launching = {
            let reg = reg.clone();
            std::thread::spawn(move || {
                launch_blocking(bin, args, a_data_dir(), "a-run".to_string(), reg, nowhere())
            })
        };
        eventually_running(&reg, "a-run");
        assert_eq!(live_runs(&reg), vec!["a-run".to_string()]);

        while pid_of(&reg, "a-run").is_some() {
            live_runs(&reg);
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(
            matches!(launching.join().expect("the launch thread"), Ok(Some(_))),
            "the launch must still report how the engine ended"
        );
    }

    /// A real file to stand in for an engine that is never started, because
    /// the tests below are refused before the spawn.
    fn any_file() -> String {
        std::env::current_exe()
            .expect("the test binary")
            .to_string_lossy()
            .into_owned()
    }

    /// The guard that keeps a second game from starting over a running one has
    /// to come before `prepare`, which rewrites a game folder the running game
    /// has open (issue #3793).
    #[test]
    fn a_prepared_launch_is_refused_before_it_prepares_anything_while_a_game_runs() {
        let reg = RunRegistry::default();
        let (bin, args) = a_process_that_lasts();
        let running = {
            let reg = reg.clone();
            std::thread::spawn(move || {
                launch_blocking(bin, args, a_data_dir(), "first".to_string(), reg, nowhere())
            })
        };
        eventually_running(&reg, "first");

        let prepared = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = prepared.clone();
        let answer = tauri::async_runtime::block_on(launch_prepared_on(
            reg.clone(),
            any_file(),
            a_data_dir(),
            "second".to_string(),
            nowhere(),
            move || {
                flag.store(true, std::sync::atomic::Ordering::SeqCst);
                Ok(PathBuf::from("script.txt"))
            },
        ));

        assert!(!answer.success);
        assert_eq!(answer.error.as_deref(), Some("a game is already running"));
        assert!(
            !prepared.load(std::sync::atomic::Ordering::SeqCst),
            "the game folder must not be rewritten under a running game"
        );
        assert_eq!(pid_of(&reg, "second"), None);
        running
            .join()
            .expect("the launch thread")
            .expect("a process that starts and ends");
    }

    /// A prepare that fails ends the launch with its reason and starts nothing.
    #[test]
    fn a_prepare_that_fails_starts_no_engine() {
        let reg = RunRegistry::default();
        let answer = tauri::async_runtime::block_on(launch_prepared_on(
            reg.clone(),
            any_file(),
            a_data_dir(),
            "only".to_string(),
            nowhere(),
            || Err("no track".to_string()),
        ));

        assert!(!answer.success);
        assert_eq!(answer.error.as_deref(), Some("no track"));
        assert!(reg.lock().unwrap().is_empty());
    }

    #[test]
    fn a_prepared_launch_needs_an_engine_that_is_there() {
        let answer = tauri::async_runtime::block_on(launch_prepared_on(
            RunRegistry::default(),
            "/no/such/engine".to_string(),
            a_data_dir(),
            "only".to_string(),
            nowhere(),
            || Ok(PathBuf::from("script.txt")),
        ));

        assert!(!answer.success);
        assert!(answer
            .error
            .unwrap()
            .contains("engine executable not found"));
    }

    /// The script carries a joiner's script password, so nobody but this user
    /// may read it. That includes a script an earlier version left behind with
    /// the default mode, which `open` alone would keep.
    #[cfg(unix)]
    #[test]
    fn the_script_is_readable_by_this_user_alone() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("coilbox-play-script-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("script.txt");
        std::fs::write(&path, "left by an earlier version").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();

        write_private(&path, "[GAME]\n{\n}\n").unwrap();

        let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        let text = std::fs::read_to_string(&path).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(mode, 0o600);
        assert_eq!(text, "[GAME]\n{\n}\n");
    }
}
