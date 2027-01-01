//! Downloads plugin (Rust half), wrapping the pr-downloader sidecar. Proves the
//! picoframe sidecar path:
//! a bundled `externalBin` binary the crate shells out to, with results returned
//! as a [`CliResult`]. Adds rapid-repo browsing (HTTP + gzip) so the frontend can
//! list downloadable content before downloading a tag.

mod github_cache;
mod hub_engines;
mod install;
mod preset_pack;
mod progress;
mod rapid;
mod rapid_cache;
mod sidecar;
mod sources;

use coilbox_ui_error::UiError;
use picoframe_core::CliResult;
use progress::DownloadProgress;
use serde_json::json;
use std::collections::HashMap;
use std::io::Read;
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, TryLockError};
use std::time::Duration;
use tauri::{
    ipc::Channel,
    plugin::{Builder, TauriPlugin},
    Runtime,
};

/// Default rapid master index. User-overridable from the frontend — the Spring
/// rapid repo is one of several (BAR, mod-specific repos, etc.).
const DEFAULT_MASTER: &str = "https://repos.springrts.com";

/// pr-downloader's own default `PRD_HTTP_SEARCH_URL`, from its `--help`. A game
/// download searches this after rapid, so it is set explicitly rather than left
/// to whatever the sidecar defaults to.
const SPRINGFILES_SEARCH_URL: &str = "https://springfiles.springrts.com/json.php";

/// Whether an address is on Beyond All Reason's servers. Coilbox asks those for
/// BAR's own game and nothing else.
fn is_bar_host(url: &str) -> bool {
    let host = host_of(url).to_ascii_lowercase();
    host == "beyondallreason.dev" || host.ends_with(".beyondallreason.dev")
}

/// The environment for a rapid game download. BAR's master is refused for any
/// tag outside its `byar` repository, so no other game is ever looked up there.
fn rapid_download_envs(
    tag: &str,
    master_url: Option<&str>,
) -> Result<Vec<(String, String)>, String> {
    let mut envs = vec![(
        "PRD_HTTP_SEARCH_URL".to_string(),
        SPRINGFILES_SEARCH_URL.to_string(),
    )];
    if let Some(m) = master_url.map(str::trim).filter(|s| !s.is_empty()) {
        if is_bar_host(m) && !tag.starts_with("byar:") {
            return Err(format!(
                "Beyond All Reason's servers are only used for Beyond All Reason, not {tag}."
            ));
        }
        let master = format!("{}/repos.gz", m.trim_end_matches('/'));
        envs.push(("PRD_RAPID_REPO_MASTER".to_string(), master));
        envs.push(("PRD_RAPID_USE_STREAMER".to_string(), "false".to_string()));
    }
    Ok(envs)
}

/// The environment for a map download. A search on BAR's servers is refused:
/// their search stores a copy of any map it is asked for, at BAR's cost.
fn map_download_envs(search_url: Option<&str>) -> Result<Vec<(String, String)>, String> {
    match search_url.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) if is_bar_host(s) => {
            Err("Maps are never searched for on Beyond All Reason's servers.".to_string())
        }
        Some(s) => Ok(vec![("PRD_HTTP_SEARCH_URL".to_string(), s.to_string())]),
        None => Ok(Vec::new()),
    }
}

const SIDECAR_MISSING: &str =
    "pr-downloader sidecar not found. Bundle the `prdownloader` resource folder (scripts/assemble-prdownloader.sh) or set PRD_SIDECAR.";

/// Poll interval for the download watchdog and the reqwest cancel checks.
const DL_POLL: Duration = Duration::from_secs(1);

/// Kill a download that transfers no data for this long. This is the "stalled
/// mirror / dead TCP / DNS wedge" case that would otherwise spin forever with no
/// escape — the watchdog (sidecar) and reqwest read-timeout both use it.
const DL_IDLE_LIMIT: Duration = Duration::from_secs(120);

/// Bound the initial connect so a dead host can't hang before any bytes flow.
const DL_CONNECT_LIMIT: Duration = Duration::from_secs(30);

const STALL_MSG: &str =
    "Download stalled — no data received for 2 minutes. Check your connection or try a different mirror, then retry.";
const CANCELLED_MSG: &str = "Download cancelled.";

/// Codes for the `dl_fetch_text` failures a player reads (issue #4596). The
/// frontend's message table in `src/i18n/uiError.ts` has an entry for each.
pub mod codes {
    /// `dl_github_latest_release` got a 404.
    pub const GITHUB_NO_RELEASE: &str = "downloads.github.no_release";
    pub const FETCH_HTTPS_ONLY: &str = "downloads.fetch.https_only";
    pub const FETCH_TIMEOUT: &str = "downloads.fetch.timeout";
    pub const FETCH_UNREACHABLE: &str = "downloads.fetch.unreachable";
    pub const FETCH_STATUS: &str = "downloads.fetch.status";
    pub const FETCH_TOO_LARGE: &str = "downloads.fetch.too_large";
    pub const FETCH_INTERRUPTED: &str = "downloads.fetch.interrupted";
    pub const FETCH_NOT_AN_IMPORT: &str = "downloads.fetch.not_an_import";
    pub const PACK_HOST_NOT_ALLOWED: &str = "downloads.pack.host_not_allowed";
    pub const PACK_REDIRECT_REFUSED: &str = "downloads.pack.redirect_refused";
    pub const PACK_HTTPS_ONLY: &str = "downloads.pack.https_only";
    pub const PACK_BAD_ADDRESS: &str = "downloads.pack.bad_address";
    pub const PACK_TOO_MANY_REDIRECTS: &str = "downloads.pack.too_many_redirects";
    pub const PACK_TOO_LARGE: &str = "downloads.pack.too_large";
    pub const PACK_NOT_A_PACK: &str = "downloads.pack.not_a_pack";
}

fn fetch_timeout() -> UiError {
    UiError::new(codes::FETCH_TIMEOUT, "The host took too long to respond.")
}

fn fetch_too_large() -> UiError {
    UiError::new(
        codes::FETCH_TOO_LARGE,
        "That import is too large to be a coilbox import.",
    )
}

/// Largest shared import payload `dl_fetch_text` will read. Import codes are a
/// few KB, so a generous cap still rejects anything that is clearly not a
/// coilbox container. Kept in step with `MAX_IMPORT_BYTES` in `fetchImport.ts`.
const IMPORT_FETCH_LIMIT: u64 = 512 * 1024;

/// A running download's cancel controls: a `flag` the reqwest chunk loops poll,
/// and (for sidecar downloads) the `child` process to kill. `dl_cancel` looks
/// these up by the caller-supplied op id and trips both.
struct CancelHandle {
    flag: Arc<AtomicBool>,
    child: Arc<Mutex<Option<Child>>>,
}

/// Maps a caller-supplied op id to its cancel controls, so `dl_cancel` can stop a
/// running download. Mirrors the unitsync plugin's cancel registry; the extra
/// `child` slot is what lets us kill a hung sidecar child (a flag alone can't
/// interrupt a blocking pipe read).
fn cancel_registry() -> &'static Mutex<HashMap<String, CancelHandle>> {
    static REG: OnceLock<Mutex<HashMap<String, CancelHandle>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Register cancel controls for `op_id` (replacing any stale entry) and return
/// them. The `child` slot starts empty; the sidecar path fills it once spawned.
fn register_cancel(op_id: &str) -> (Arc<AtomicBool>, Arc<Mutex<Option<Child>>>) {
    let flag = Arc::new(AtomicBool::new(false));
    let child = Arc::new(Mutex::new(None));
    cancel_registry().lock().unwrap().insert(
        op_id.to_string(),
        CancelHandle {
            flag: flag.clone(),
            child: child.clone(),
        },
    );
    (flag, child)
}

/// Drop the entry for `op_id` once its download finishes.
fn unregister_cancel(op_id: &str) {
    cancel_registry().lock().unwrap().remove(op_id);
}

/// Cancel controls for a download. When the caller supplied an `op_id` they are
/// registered (so `dl_cancel` can find them); otherwise they are standalone —
/// the stall watchdog / read-timeout still protect the download, it just can't be
/// user-cancelled. This keeps `op_id` optional so the many background/best-effort
/// callers need no change while still gaining stall protection.
fn cancel_slots(op_id: &Option<String>) -> (Arc<AtomicBool>, Arc<Mutex<Option<Child>>>) {
    match op_id {
        Some(id) => register_cancel(id),
        None => (Arc::new(AtomicBool::new(false)), Arc::new(Mutex::new(None))),
    }
}

/// A reqwest client with idle read + connect timeouts, so a stalled transfer
/// errors out instead of hanging forever. Built per download (cheap) rather than
/// shared, matching the existing per-call `reqwest::get` usage. The evolutionrts
/// mirror refuses archive requests that carry no `User-Agent`.
fn timed_client() -> Result<reqwest::Client, String> {
    timed_builder().build().map_err(|e| e.to_string())
}

/// [`timed_client`] that refuses any address that is not https, a redirect's
/// included. Not the default, because the hakora map mirror is http only.
fn https_client() -> Result<reqwest::Client, String> {
    timed_builder()
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())
}

fn timed_builder() -> reqwest::ClientBuilder {
    coilbox_http::builder()
        .user_agent("coilbox")
        .connect_timeout(DL_CONNECT_LIMIT)
        .read_timeout(DL_IDLE_LIMIT)
}

/// Whether [`https_client`] refused an address. reqwest names the address it
/// refused in the error.
fn refused_as_insecure(error: &reqwest::Error) -> bool {
    error.url().is_some_and(|url| url.scheme() != "https")
}

fn fetch_https_only() -> UiError {
    UiError::new(codes::FETCH_HTTPS_ONLY, "Import URLs must be https.")
}

/// Fetch a gzipped rapid index over HTTPS and inflate it to text.
async fn fetch_gz(url: String) -> Result<String, String> {
    let resp = timed_client()?
        .get(&url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let resp = resp.error_for_status().map_err(|e| e.to_string())?;
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let mut decoder = flate2::read::GzDecoder::new(&bytes[..]);
    let mut body = String::new();
    decoder
        .read_to_string(&mut body)
        .map_err(|e| format!("gunzip failed: {e}"))?;
    Ok(body)
}

/// Run the sidecar with the given args on a blocking thread, returning its output.
async fn run_sidecar(args: Vec<String>) -> Result<std::process::Output, String> {
    run_sidecar_env(args, Vec::new()).await
}

/// Like [`run_sidecar`] but sets extra environment variables on the child — used
/// to point pr-downloader at a non-default rapid master (`PRD_RAPID_REPO_MASTER`)
/// or HTTP search URL for repos like Beyond All Reason.
async fn run_sidecar_env(
    args: Vec<String>,
    envs: Vec<(String, String)>,
) -> Result<std::process::Output, String> {
    let path = sidecar::resolve_sidecar().ok_or(SIDECAR_MISSING)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cmd = coilbox_proc::command(&path);
        cmd.args(&args);
        for (k, v) in &envs {
            cmd.env(k, v);
        }
        cmd.output()
    })
    .await
    .map_err(|e| format!("sidecar task failed: {e}"))?
    .map_err(|e| format!("failed to run pr-downloader: {e}"))
}

/// How long the watchdog has now gone without evidence the download is alive.
/// `active` is whether stdout produced anything since the last poll.
///
/// Silence normally means trouble, and that is what the watchdog is for. It does
/// not mean trouble while pr-downloader is fetching something the server gave no
/// length for: its logger prints one `0/0` line and then drops every later one,
/// because it works its percentage out from a total of zero and that percentage
/// never changes. A 77 MB rapid game served by `streamer.cgi` therefore prints
/// nothing for the whole transfer, and killing it after two minutes of quiet
/// takes out a download that was running perfectly (issue #1820).
///
/// Standing the watchdog down there loses less than it sounds. pr-downloader
/// gives curl a low-speed abort of its own, 10 bytes a second over 30 seconds,
/// so a transfer that genuinely wedges still ends with an error, sooner than
/// this timer would have reached it.
///
/// Unpacking an engine reports nothing measurable either, and stands the
/// watchdog down for the same reason. One file of an 18 MB engine took 638 of
/// the 657 milliseconds its extraction lasted, so a big enough archive on a slow
/// enough disk can go quiet for minutes, and killing it there would leave a half
/// unpacked engine behind.
fn next_idle(idle: Duration, active: bool, unsized_transfer: bool) -> Duration {
    if active || unsized_transfer {
        Duration::ZERO
    } else {
        idle + DL_POLL
    }
}

/// Held for the whole of every streamed pr-downloader run. The frontend queue
/// runs maps, games and engines in parallel lanes (issue #3141), and more than
/// one lane can fall back to pr-downloader. Two copies writing one rapid pool
/// at once is unsafe, since pr-downloader takes no lock of its own, so runs
/// take turns here instead.
static SIDECAR_TURN: Mutex<()> = Mutex::new(());

/// How often a run waiting for its turn checks whether it was cancelled.
const SIDECAR_WAIT_POLL: Duration = Duration::from_millis(100);

/// Wait for `turn`, or give up and return None if `cancel` is set first, so a
/// download cancelled while it waits does not sit there until the one ahead of
/// it finishes. A poisoned lock still hands out the turn, because the `()` it
/// guards cannot be left half-written.
fn wait_for_turn<'a>(turn: &'a Mutex<()>, cancel: &AtomicBool) -> Option<MutexGuard<'a, ()>> {
    loop {
        if cancel.load(Ordering::Relaxed) {
            return None;
        }
        match turn.try_lock() {
            Ok(guard) => return Some(guard),
            Err(TryLockError::Poisoned(p)) => return Some(p.into_inner()),
            Err(TryLockError::WouldBlock) => std::thread::sleep(SIDECAR_WAIT_POLL),
        }
    }
}

/// Captured result of a streamed sidecar run, shaped for [`sidecar::parse_download`].
struct SidecarRun {
    stdout: String,
    stderr: String,
    code: Option<i32>,
    /// Set when the run was killed by the user (`dl_cancel`) or the stall
    /// watchdog — carries the actionable message to surface instead of the
    /// generic non-zero-exit verdict.
    aborted: Option<String>,
}

/// Like [`run_sidecar_env`] but streams stdout line-by-line, forwarding any
/// progress lines to `on_progress` as they arrive, while still collecting the
/// full stdout/stderr for the final outcome verdict. stderr is drained on a
/// helper thread so a full pipe can't deadlock the child.
///
/// `cancel`/`child_slot` are the cancel controls: the spawned child is handed to
/// `child_slot` so `dl_cancel` (or the stall watchdog) can kill it. Killing
/// closes stdout, ending the read loop; the run then reports `aborted`.
async fn run_sidecar_streaming(
    args: Vec<String>,
    envs: Vec<(String, String)>,
    on_progress: Channel<DownloadProgress>,
    cancel: Arc<AtomicBool>,
    child_slot: Arc<Mutex<Option<Child>>>,
) -> Result<SidecarRun, String> {
    use std::io::BufReader;
    let path = sidecar::resolve_sidecar().ok_or(SIDECAR_MISSING)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(_turn) = wait_for_turn(&SIDECAR_TURN, &cancel) else {
            return Ok(SidecarRun {
                stdout: String::new(),
                stderr: String::new(),
                code: None,
                aborted: Some(CANCELLED_MSG.to_string()),
            });
        };
        let mut cmd = coilbox_proc::command(&path);
        cmd.args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (k, v) in &envs {
            cmd.env(k, v);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to run pr-downloader: {e}"))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        // Hand the child to the shared slot so the watchdog / dl_cancel can kill
        // it. We keep reading its (already-taken) stdout below.
        *child_slot.lock().unwrap() = Some(child);

        // Drain stderr on a thread, collecting it for the verdict.
        let err_handle = stderr.map(|s| {
            std::thread::spawn(move || {
                let mut buf = String::new();
                let _ = BufReader::new(s).read_to_string(&mut buf);
                buf
            })
        });

        // Watchdog: kill the child on user cancel or after DL_IDLE_LIMIT with no
        // stdout activity. `activity` is set by the read loop on every byte; a
        // stalled connection produces none, so the idle timer runs out and we
        // kill — turning a permanent spinner into an actionable error.
        //
        // `unsized_transfer` is the exception to that, and it is why the read
        // loop below hands its parsed progress back here. See [`next_idle`].
        let activity = Arc::new(AtomicBool::new(true));
        let unsized_transfer = Arc::new(AtomicBool::new(false));
        let done = Arc::new(AtomicBool::new(false));
        let stalled = Arc::new(AtomicBool::new(false));
        {
            let child_slot = child_slot.clone();
            let cancel = cancel.clone();
            let activity = activity.clone();
            let unsized_transfer = unsized_transfer.clone();
            let done = done.clone();
            let stalled = stalled.clone();
            std::thread::spawn(move || {
                let mut idle = Duration::ZERO;
                loop {
                    std::thread::sleep(DL_POLL);
                    if done.load(Ordering::Relaxed) {
                        return;
                    }
                    idle = next_idle(
                        idle,
                        activity.swap(false, Ordering::Relaxed),
                        unsized_transfer.load(Ordering::Relaxed),
                    );
                    let is_stall = idle >= DL_IDLE_LIMIT;
                    if cancel.load(Ordering::Relaxed) || is_stall {
                        if is_stall {
                            stalled.store(true, Ordering::Relaxed);
                        }
                        if let Some(c) = child_slot.lock().unwrap().as_mut() {
                            let _ = c.kill();
                        }
                        return;
                    }
                }
            });
        }

        // Read stdout, splitting on BOTH '\n' and '\r': pr-downloader redraws its
        // progress bar in place with carriage returns, so '\n'-only line splitting
        // would buffer the entire 0->100% sequence into one chunk and defer every
        // progress event to the end. Each completed segment is emitted as it arrives.
        // A mid-stream read error ends the loop as if EOF; the collected output still
        // feeds parse_download for the verdict, and the exit code is authoritative.
        let mut out = String::new();
        if let Some(s) = stdout {
            let mut reader = BufReader::new(s);
            let mut seg: Vec<u8> = Vec::new();
            let mut byte = [0u8; 1];
            let flush = |seg: &mut Vec<u8>, out: &mut String| {
                if seg.is_empty() {
                    return;
                }
                let line = String::from_utf8_lossy(seg).into_owned();
                if let Some(p) = sidecar::parse_progress_line(&line) {
                    // Tell the watchdog whether the transfer now under way is
                    // one pr-downloader will keep reporting on.
                    unsized_transfer.store(!p.is_measured(), Ordering::Relaxed);
                    let _ = on_progress.send(p);
                }
                out.push_str(&line);
                out.push('\n');
                seg.clear();
            };
            loop {
                match reader.read(&mut byte) {
                    Ok(0) => break,
                    Ok(_) => {
                        activity.store(true, Ordering::Relaxed);
                        if byte[0] == b'\n' || byte[0] == b'\r' {
                            flush(&mut seg, &mut out);
                        } else {
                            seg.push(byte[0]);
                        }
                    }
                    Err(_) => break,
                }
            }
            flush(&mut seg, &mut out); // trailing segment with no terminator
        }

        let err = err_handle.and_then(|h| h.join().ok()).unwrap_or_default();
        // Stop the watchdog, then reclaim the child to reap it. Taking it out of
        // the slot (rather than waiting while holding the lock) avoids deadlocking
        // against a concurrent kill.
        done.store(true, Ordering::Relaxed);
        let status = match child_slot.lock().unwrap().take() {
            Some(mut c) => c.wait().map_err(|e| e.to_string())?,
            None => return Err("download child was lost".to_string()),
        };
        let code = status.code();
        let aborted = if stalled.load(Ordering::Relaxed) {
            Some(STALL_MSG.to_string())
        } else if cancel.load(Ordering::Relaxed) {
            Some(CANCELLED_MSG.to_string())
        } else {
            None
        };
        // Only signal completion on a clean, un-aborted exit; otherwise the
        // command turns the output (or the abort reason) into an error verdict.
        if code == Some(0) && aborted.is_none() {
            let _ = on_progress.send(DownloadProgress::done(0, None));
        }
        Ok(SidecarRun {
            stdout: out,
            stderr: err,
            code,
            aborted,
        })
    })
    .await
    .map_err(|e| format!("sidecar task failed: {e}"))?
}

/// `dl_version` — run the sidecar's `--version`, proving the binary is bundled
/// and runnable across the IPC boundary.
#[tauri::command]
async fn dl_version() -> CliResult {
    match run_sidecar(vec!["--version".into()]).await {
        Err(e) => CliResult::err(e),
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            match sidecar::parse_version(&stdout) {
                Some(version) => CliResult::ok(json!({ "version": version })),
                None => CliResult::err("could not parse pr-downloader version output"),
            }
        }
    }
}

/// `dl_cancel` — stop a running download by its `op_id`: trip its cancel flag
/// (reqwest loops break) and kill its sidecar child if any (the pipe closes and
/// the read loop ends). No-op for an unknown/finished id.
#[tauri::command]
fn dl_cancel(op_id: String) -> CliResult {
    if let Some(h) = cancel_registry().lock().unwrap().get(&op_id) {
        h.flag.store(true, Ordering::Relaxed);
        if let Some(child) = h.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }
    CliResult::ok(json!({}))
}

/// How a rapid index command may use the disk copy.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IndexMode {
    /// Answer from the disk copy when there is one.
    Cached,
    /// Fetch unless this run already has, and fall back to the disk copy when
    /// the fetch fails.
    Revalidate,
    /// Always fetch.
    Refresh,
}

impl IndexMode {
    fn of(refresh: Option<bool>, revalidate: Option<bool>) -> Self {
        if refresh.unwrap_or(false) {
            Self::Refresh
        } else if revalidate.unwrap_or(false) {
            Self::Revalidate
        } else {
            Self::Cached
        }
    }
}

/// A rapid index body, how many seconds ago it was fetched, and whether it is
/// a disk copy this run has not fetched again.
struct RapidIndex {
    body: String,
    age: u64,
    stale: bool,
}

/// Reads a rapid index as `mode` allows, and stores what it fetches.
async fn rapid_index(url: String, mode: IndexMode) -> Result<RapidIndex, String> {
    let stored = if mode == IndexMode::Refresh {
        None
    } else {
        let key = url.clone();
        tauri::async_runtime::spawn_blocking(move || rapid_cache::read_blocking(&key))
            .await
            .ok()
            .flatten()
    };
    let fetched = rapid_cache::fetched_this_run(&url);
    let from_disk = |entry: rapid_cache::Entry, stale: bool| RapidIndex {
        age: entry.age_secs(rapid_cache::now_secs()),
        body: entry.body,
        stale,
    };
    if mode == IndexMode::Cached || fetched {
        if let Some(entry) = stored.clone() {
            return Ok(from_disk(entry, !fetched));
        }
    }
    let body = match fetch_gz(url.clone()).await {
        Ok(body) => body,
        Err(e) => return stored.map(|entry| from_disk(entry, true)).ok_or(e),
    };
    rapid_cache::mark_fetched(&url);
    let entry = rapid_cache::Entry {
        url,
        fetched_at: rapid_cache::now_secs(),
        body,
    };
    let entry = tauri::async_runtime::spawn_blocking(move || {
        rapid_cache::write_blocking(&entry);
        entry
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(RapidIndex {
        body: entry.body,
        age: 0,
        stale: false,
    })
}

/// `dl_repos` — list rapid repositories from a master index (default springrts).
/// Answers from the disk copy when there is one, unless `refresh` or
/// `revalidate` is set, and returns `ageSecs`, the time since the index was
/// fetched, and `stale`, set on a disk copy this run has not fetched again.
#[tauri::command]
async fn dl_repos(
    master_url: Option<String>,
    refresh: Option<bool>,
    revalidate: Option<bool>,
) -> CliResult {
    let base = master_url
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_MASTER.into());
    let url = format!("{}/repos.gz", base.trim_end_matches('/'));
    match rapid_index(url, IndexMode::of(refresh, revalidate)).await {
        Ok(index) => CliResult::ok(json!({
            "repos": rapid::parse_repos(&index.body),
            "ageSecs": index.age,
            "stale": index.stale,
        })),
        Err(e) => CliResult::err(format!("failed to fetch rapid repos: {e}")),
    }
}

/// `dl_versions` — list downloadable tags within one rapid repository, with
/// each marked installed when `data_dir`'s pool holds its md5. Cached like
/// `dl_repos`.
#[tauri::command]
async fn dl_versions(
    repo_url: String,
    data_dir: Option<String>,
    refresh: Option<bool>,
    revalidate: Option<bool>,
) -> CliResult {
    if repo_url.trim().is_empty() {
        return CliResult::err("repo_url is required");
    }
    let url = format!("{}/versions.gz", repo_url.trim_end_matches('/'));
    match rapid_index(url, IndexMode::of(refresh, revalidate)).await {
        Ok(index) => {
            let mut versions = rapid::parse_versions(&index.body);
            if let Some(dir) = data_dir.filter(|d| !d.trim().is_empty()) {
                let pool = tauri::async_runtime::spawn_blocking(move || {
                    rapid::pool_md5s(std::path::Path::new(&dir))
                })
                .await
                .unwrap_or_default();
                rapid::mark_installed(&mut versions, &pool);
            }
            CliResult::ok(json!({
                "versions": versions,
                "ageSecs": index.age,
                "stale": index.stale,
            }))
        }
        Err(e) => CliResult::err(format!("failed to fetch rapid versions: {e}")),
    }
}

/// Every md5 a named rapid tag points at, across the pool this data directory
/// holds.
///
/// Walks `<dataDir>/rapid` two levels deep, because a repository's tags live at
/// `rapid/<host>/<repo>/versions.gz` and a master package index at
/// `rapid/<host>/versions.gz`. A file that will not open or will not inflate is
/// passed over rather than failing the read: one unreadable repository should
/// not decide that every other game is a snapshot.
fn local_release_md5s(data_dir: &std::path::Path) -> Vec<String> {
    fn read_one(path: &std::path::Path, into: &mut Vec<String>) {
        let Ok(bytes) = std::fs::read(path) else {
            return;
        };
        let mut body = String::new();
        let mut decoder = flate2::read::GzDecoder::new(&bytes[..]);
        if decoder.read_to_string(&mut body).is_err() {
            return;
        }
        into.extend(rapid::release_md5s(&body));
    }

    let mut found = Vec::new();
    let Ok(hosts) = std::fs::read_dir(data_dir.join("rapid")) else {
        return found;
    };
    for host in hosts.flatten() {
        let host = host.path();
        if !host.is_dir() {
            continue;
        }
        read_one(&host.join("versions.gz"), &mut found);
        let Ok(repos) = std::fs::read_dir(&host) else {
            continue;
        };
        for repo in repos.flatten() {
            let repo = repo.path();
            if repo.is_dir() {
                read_one(&repo.join("versions.gz"), &mut found);
            }
        }
    }
    found
}

/// `dl_rapid_release_archives` - the md5s of rapid packages a named tag points
/// at, for deciding whether an installed `<md5>.sdp` is a public release or a
/// commit snapshot. See `src/hub/games/factsSweep.ts`.
#[tauri::command]
async fn dl_rapid_release_archives(data_dir: String) -> CliResult {
    if data_dir.trim().is_empty() {
        return CliResult::err("data_dir is required");
    }
    let md5s = local_release_md5s(std::path::Path::new(&data_dir));
    CliResult::ok(json!({ "md5s": md5s }))
}

/// Most package dates asked for at once, the number of connections browsers
/// open to one host.
const DATE_REQUESTS: usize = 6;

/// When the server published each package, as its `Last-Modified` header says.
/// The rapid index has no dates.
///
/// A package the server gives no date for is left out.
async fn rapid_dates(
    client: &reqwest::Client,
    repo_url: &str,
    md5s: &[String],
) -> HashMap<String, String> {
    let base = repo_url.trim_end_matches('/');
    let mut dates = HashMap::new();
    for chunk in md5s.chunks(DATE_REQUESTS) {
        let asked: Vec<_> = chunk
            .iter()
            .map(|md5| {
                let request = client.head(format!("{base}/packages/{md5}.sdp"));
                let md5 = md5.clone();
                tauri::async_runtime::spawn(async move {
                    let resp = request.send().await.ok()?.error_for_status().ok()?;
                    let date = resp.headers().get(reqwest::header::LAST_MODIFIED)?;
                    Some((md5, date.to_str().ok()?.to_string()))
                })
            })
            .collect();
        for answer in asked {
            dates.extend(answer.await.ok().flatten());
        }
    }
    dates
}

/// `dl_rapid_dates` - when each of these packages in one rapid repository was
/// published, keyed by md5.
#[tauri::command]
async fn dl_rapid_dates(repo_url: String, md5s: Vec<String>) -> CliResult {
    if repo_url.trim().is_empty() {
        return CliResult::err("repo_url is required");
    }
    match timed_client() {
        Ok(client) => CliResult::ok(json!({
            "dates": rapid_dates(&client, repo_url.trim(), &md5s).await,
        })),
        Err(e) => CliResult::err(e),
    }
}

/// `dl_download` — download a rapid tag via the sidecar, parsing its log output
/// into a success/error envelope. `master_url` (optional) points pr-downloader at
/// a specific rapid master, e.g. Beyond All Reason; absent, the sidecar's default
/// (springrts) is used. `op_id` (optional) makes the download user-cancellable.
#[tauri::command]
async fn dl_download(
    tag: String,
    master_url: Option<String>,
    write_path: Option<String>,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if tag.trim().is_empty() {
        return CliResult::err("tag is required");
    }
    let mut args = vec!["--download-game".to_string(), tag.clone()];
    if let Some(wp) = write_path.filter(|s| !s.trim().is_empty()) {
        if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(&wp)) {
            return CliResult::err(e);
        }
        args.push("--filesystem-writepath".to_string());
        args.push(wp);
    }
    let envs = match rapid_download_envs(&tag, master_url.as_deref()) {
        Ok(envs) => envs,
        Err(e) => return CliResult::err(e),
    };
    let (cancel, child_slot) = cancel_slots(&op_id);
    let res = run_sidecar_streaming(args, envs, on_progress, cancel, child_slot).await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Err(e) => CliResult::err(e),
        Ok(run) => {
            if let Some(msg) = run.aborted {
                return CliResult::err(msg);
            }
            let outcome = sidecar::parse_download(&run.stdout, &run.stderr, run.code);
            if outcome.success {
                CliResult::ok(json!({ "message": format!("Downloaded {tag}"), "tag": tag }))
            } else {
                CliResult::err(outcome.message)
            }
        }
    }
}

/// Fetch a URL as text. springfiles/BAR serve plain (non-gzipped) JSON. The
/// evolutionrts mirror answers 406 to a request with no `User-Agent`.
async fn fetch_text(url: String) -> Result<String, String> {
    let client = timed_client()?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let resp = resp.error_for_status().map_err(|e| e.to_string())?;
    resp.text().await.map_err(|e| e.to_string())
}

/// The start of the message for a download whose SHA-256 was not the one asked
/// for. `src/downloads/failureReason.ts` matches on it to word the failure for
/// the player, so change the two together.
const HASH_MISMATCH_MSG: &str = "Checksum mismatch";

fn hash_mismatch(filename: &str, expected: &str, actual: &str) -> String {
    format!("{HASH_MISMATCH_MSG} for {filename}: expected {expected}, got {actual}")
}

fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Lowercase hex, two digits a byte.
fn hex_lower(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Stream a URL into `dest_dir/filename` (creating the directory), emitting
/// progress over `on_progress` as bytes arrive. Used for non-rapid content (e.g.
/// springfiles game mirrors) the sidecar can't fetch. `cancel` (polled each
/// chunk) and the client's idle read-timeout turn a stalled or cancelled
/// transfer into an error.
///
/// The bytes go to a new hidden file beside `filename`, which takes that name once
/// it is whole and checked. So a download that fails removes only that, and a file
/// of the same name that was already there stays as it was. Each download has a
/// hidden file of its own, so two of the same name do not write over each other.
///
/// `expected_sha256`, when given, is hashed as the bytes arrive. A download whose
/// hash differs is deleted and the call fails with `hash_mismatch`, so nothing
/// that was not what the hub listed stays in the content folder. A value that is
/// not 64 hex characters is refused before the request is made.
///
/// There is no explicit check that `downloaded` reached `total` once the loop
/// below sees `Ok(None)`. That was investigated for issue #2878 and found to be
/// unnecessary rather than missing: `reqwest`'s `http2` feature is off (see
/// Cargo.toml, `features = ["rustls-tls"]` only), so every download here speaks
/// HTTP/1.1, and hyper's own h1 decoder already refuses to report a clean end
/// while a declared `Content-Length` (or a chunked body's terminating chunk)
/// is still outstanding. Instead it surfaces as `UnexpectedEof` on
/// `resp.chunk()`, caught below by the general `Err(e)` arm, and the partial
/// file is deleted before returning. `download_to_tests` proves this against a
/// server that closes mid body rather than asserting it from the arithmetic.
async fn download_to(
    url: &str,
    dest_dir: &str,
    filename: &str,
    on_progress: &Channel<DownloadProgress>,
    cancel: &Arc<AtomicBool>,
    expected_sha256: Option<&str>,
) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Write;
    use std::time::Instant;

    if let Some(expected) = expected_sha256 {
        if !is_sha256_hex(expected) {
            return Err(format!(
                "the checksum for {filename} is not 64 hex characters: {expected}"
            ));
        }
    }
    let mut hasher = expected_sha256.map(|_| Sha256::new());

    let mut resp = timed_client()?
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let total = resp.content_length();

    let dir = std::path::Path::new(dest_dir);
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {dest_dir}: {e}"))?;
    let path = dir.join(filename);
    let (part, mut file) = coilbox_portable::new_beside(&path)
        .map_err(|e| format!("could not create {}: {e}", path.display()))?;

    let start = Instant::now();
    let mut last_emit = Instant::now();
    let mut downloaded: u64 = 0;

    let stream_result: Result<(), String> = loop {
        if cancel.load(Ordering::Relaxed) {
            break Err(CANCELLED_MSG.to_string());
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if let Err(e) = file.write_all(&chunk) {
                    break Err(format!("could not write {}: {e}", part.display()));
                }
                if let Some(h) = hasher.as_mut() {
                    h.update(&chunk);
                }
                downloaded += chunk.len() as u64;
                // Throttle emits to ~10/sec to avoid flooding the channel.
                if last_emit.elapsed().as_millis() >= 100 {
                    last_emit = Instant::now();
                    let _ = on_progress.send(DownloadProgress {
                        phase: "downloading".into(),
                        downloaded_bytes: downloaded,
                        total_bytes: total,
                        percent: progress::percent(downloaded, total),
                        bytes_per_sec: progress::bytes_per_sec(
                            downloaded,
                            start.elapsed().as_secs_f64(),
                        ),
                    });
                }
            }
            Ok(None) => break Ok(()),
            Err(e) if e.is_timeout() => break Err(STALL_MSG.to_string()),
            Err(e) => break Err(e.to_string()),
        }
    };

    let checked = stream_result.and_then(|()| {
        if let (Some(expected), Some(h)) = (expected_sha256, hasher) {
            let actual = hex_lower(&h.finalize());
            if !actual.eq_ignore_ascii_case(expected) {
                return Err(hash_mismatch(filename, expected, &actual));
            }
        }
        // Some network drives cannot do this, and the bytes are written either way.
        let _ = file.sync_all();
        Ok(())
    });
    // Windows does not rename an open file.
    drop(file);
    let placed = checked.and_then(|()| {
        std::fs::rename(&part, &path)
            .map_err(|e| format!("could not move the download to {}: {e}", path.display()))
    });
    if let Err(e) = placed {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }

    let _ = on_progress.send(DownloadProgress::done(downloaded, total));
    Ok(path.display().to_string())
}

/// `dl_springfiles_list` — the full springfiles catalog for a category
/// (`map` / `game`). Search/filtering happens client-side over the list.
#[tauri::command]
async fn dl_springfiles_list(category: String) -> CliResult {
    let url = sources::springfiles_list_url(&category);
    match fetch_text(url).await {
        Ok(body) => match serde_json::from_str::<Vec<sources::SpringFile>>(&body) {
            Ok(results) => CliResult::ok(json!({ "results": results })),
            Err(e) => CliResult::err(format!("could not parse springfiles response: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch springfiles catalog: {e}")),
    }
}

/// `dl_springfiles_engines` — springfiles engines for the current platform,
/// deduped to one row per version (the download id `--download-engine` wants).
#[tauri::command]
async fn dl_springfiles_engines() -> CliResult {
    let category = sources::springfiles_engine_category();
    let url = sources::springfiles_list_url("engine");
    match fetch_text(url).await {
        Ok(body) => match serde_json::from_str::<Vec<sources::SpringFile>>(&body) {
            Ok(all) => {
                let engines = sources::engines_for_platform(all, category);
                CliResult::ok(json!({
                    "engines": engines,
                    "platform": std::env::consts::OS,
                    "listsThisPlatform": sources::springfiles_lists_engines_here(),
                }))
            }
            Err(e) => CliResult::err(format!("could not parse springfiles engines: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch springfiles engines: {e}")),
    }
}

/// `dl_hakora_maps` — the hakora.xyz maps mirror (an Apache autoindex of map
/// archives, HTTP only). Returns filename + url + size; downloads go through the
/// direct `dl_download_file` path (no springname, so no sidecar).
#[tauri::command]
async fn dl_hakora_maps() -> CliResult {
    match fetch_text(sources::HAKORA_MAPS_URL.to_string()).await {
        Ok(body) => CliResult::ok(json!({ "maps": sources::parse_hakora_index(&body) })),
        Err(e) => CliResult::err(format!("failed to fetch hakora maps: {e}")),
    }
}

/// `dl_evolutionrts_maps` - the maps.evolutionrts.info mirror of maps first made
/// for Beyond All Reason. Returns filename + url + size, downloaded through the
/// direct `dl_download_file` path like hakora.
#[tauri::command]
async fn dl_evolutionrts_maps() -> CliResult {
    match fetch_text(sources::EVOLUTIONRTS_MAPS_URL.to_string()).await {
        Ok(body) => match sources::parse_evolutionrts_list(&body) {
            Ok(maps) => CliResult::ok(json!({ "maps": maps })),
            Err(e) => CliResult::err(format!("could not parse evolutionrts maps: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch evolutionrts maps: {e}")),
    }
}

/// `dl_download_map` — download a map by spring name via the sidecar. `search_url`
/// overrides `PRD_HTTP_SEARCH_URL` (springrts by default), and is refused on
/// BAR's servers. `op_id` (optional) makes it user-cancellable.
#[tauri::command]
async fn dl_download_map(
    spring_name: String,
    search_url: Option<String>,
    write_path: Option<String>,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if spring_name.trim().is_empty() {
        return CliResult::err("spring_name is required");
    }
    let mut args = vec!["--download-map".to_string(), spring_name.clone()];
    if let Some(wp) = write_path.filter(|s| !s.trim().is_empty()) {
        if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(&wp)) {
            return CliResult::err(e);
        }
        args.push("--filesystem-writepath".to_string());
        args.push(wp);
    }
    let envs = match map_download_envs(search_url.as_deref()) {
        Ok(envs) => envs,
        Err(e) => return CliResult::err(e),
    };
    let (cancel, child_slot) = cancel_slots(&op_id);
    let res = run_sidecar_streaming(args, envs, on_progress, cancel, child_slot).await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Err(e) => CliResult::err(e),
        Ok(run) => {
            if let Some(msg) = run.aborted {
                return CliResult::err(msg);
            }
            let outcome = sidecar::parse_download(&run.stdout, &run.stderr, run.code);
            if outcome.success {
                CliResult::ok(
                    json!({ "message": format!("Downloaded {spring_name}"), "springName": spring_name }),
                )
            } else {
                CliResult::err(outcome.message)
            }
        }
    }
}

/// `dl_download_file` — directly download a file (e.g. a springfiles game mirror)
/// into `dest_dir/filename`, for non-rapid content the sidecar can't fetch.
/// `op_id` (optional) makes it user-cancellable. `sha256` (optional, 64 hex
/// characters) is checked against the bytes received: a file that does not match
/// is deleted and the call fails with a "Checksum mismatch" error.
///
/// A `filename` that is not a plain file name is refused before anything is
/// fetched or written.
#[tauri::command]
async fn dl_download_file(
    url: String,
    dest_dir: String,
    filename: String,
    sha256: Option<String>,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if url.trim().is_empty() || filename.trim().is_empty() {
        return CliResult::err("url and filename are required");
    }
    if !coilbox_http::plain_file_name(&filename) {
        return CliResult::err(format!("{filename:?} is not a file name to save as."));
    }
    if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(&dest_dir)) {
        return CliResult::err(e);
    }
    let (cancel, _child_slot) = cancel_slots(&op_id);
    let res = download_to(
        &url,
        &dest_dir,
        &filename,
        &on_progress,
        &cancel,
        sha256.as_deref(),
    )
    .await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Ok(path) => CliResult::ok(json!({ "message": format!("Saved {path}"), "path": path })),
        Err(e) => CliResult::err(e),
    }
}

/// Read a response body, stopping at `limit`. Streamed with the cap applied as it
/// goes, so a body that exceeds (or lies about) its size is dropped mid transfer
/// rather than fully downloaded first.
async fn read_capped(
    mut resp: reqwest::Response,
    limit: u64,
    too_large: fn() -> UiError,
) -> Result<Vec<u8>, UiError> {
    if resp.content_length().is_some_and(|len| len > limit) {
        return Err(too_large());
    }
    let mut buf: Vec<u8> = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if buf.len() as u64 + chunk.len() as u64 > limit {
                    return Err(too_large());
                }
                buf.extend_from_slice(&chunk);
            }
            Ok(None) => return Ok(buf),
            Err(e) if e.is_timeout() => return Err(fetch_timeout()),
            Err(_) => {
                return Err(UiError::new(
                    codes::FETCH_INTERRUPTED,
                    "The download failed part way through.",
                ))
            }
        }
    }
}

/// `dl_fetch_text` - fetch a shared `coilbox://import?url=` payload as text over
/// HTTPS from the Rust side, so it is not subject to the webview's CORS rules (a
/// browser `fetch` only reaches hosts that send permissive CORS headers, which
/// most paste/gist hosts do not). https only, with a hard byte cap enforced
/// while streaming so an oversized (or length-lying) body is dropped mid
/// transfer, never fully buffered. The frontend runs the returned text through
/// `identify()` before offering to apply it, and confirms first (issue #482).
#[tauri::command]
async fn dl_fetch_text(url: String) -> CliResult {
    let url = url.trim();
    if url.is_empty() {
        return CliResult::err("url is required");
    }
    // Defence in depth: the frontend parser already enforced https.
    if !url.starts_with("https://") {
        return CliResult::err(fetch_https_only());
    }

    let client = match https_client() {
        Ok(c) => c,
        Err(e) => return CliResult::err(e),
    };
    let resp = match client.get(url).send().await {
        Ok(r) => r,
        Err(e) if e.is_timeout() => return CliResult::err(fetch_timeout()),
        Err(e) if refused_as_insecure(&e) => return CliResult::err(fetch_https_only()),
        Err(_) => {
            return CliResult::err(UiError::new(
                codes::FETCH_UNREACHABLE,
                "Could not reach the host.",
            ))
        }
    };
    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        return CliResult::err(
            UiError::new(
                codes::FETCH_STATUS,
                format!("The host returned an error ({status})."),
            )
            .param("status", status),
        );
    }
    let buf = match read_capped(resp, IMPORT_FETCH_LIMIT, fetch_too_large).await {
        Ok(buf) => buf,
        Err(e) => return CliResult::err(e),
    };

    match String::from_utf8(buf) {
        Ok(text) => CliResult::ok(json!({ "text": text })),
        Err(_) => CliResult::err(UiError::new(
            codes::FETCH_NOT_AN_IMPORT,
            "That import is not a coilbox import.",
        )),
    }
}

/// What [`fetch_github`] reports for a 404.
const GITHUB_NOT_FOUND: &str = "GitHub found nothing at that address.";

/// GitHub answers 404 both for a repo with no release and for one it will not
/// show, so the message covers both.
fn latest_release_error(repo: &str, e: String) -> String {
    if e != GITHUB_NOT_FOUND {
        return format!("failed to fetch latest release: {e}");
    }
    UiError::new(
        codes::GITHUB_NO_RELEASE,
        format!("{repo} has no release on GitHub, or there is no public repo of that name."),
    )
    .param("repo", repo)
    .into()
}

/// GitHub's API rejects requests without a `User-Agent`; set one explicitly.
/// A stored copy of the last answer is revalidated with its ETag, and a 304 uses
/// that copy. A rate limit refusal comes back as an error that says so.
async fn fetch_github(url: &str) -> Result<String, String> {
    let client = timed_client()?;
    let owned = url.to_string();
    let stored = tauri::async_runtime::spawn_blocking(move || github_cache::read_blocking(&owned))
        .await
        .ok()
        .flatten();
    let mut req = client.get(url);
    if let Some(entry) = &stored {
        req = req.header(reqwest::header::IF_NONE_MATCH, &entry.etag);
    }
    let resp = req.send().await.map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    match github_cache::verdict(resp.status(), resp.headers(), stored.is_some(), now) {
        github_cache::Verdict::UseStored => {
            return stored
                .map(|e| e.body)
                .ok_or_else(|| "no stored copy".into())
        }
        github_cache::Verdict::Refused(msg) => return Err(msg),
        github_cache::Verdict::Read => {}
    }
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(GITHUB_NOT_FOUND.into());
    }
    let resp = resp.error_for_status().map_err(|e| e.to_string())?;
    let etag = resp
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let body = resp.text().await.map_err(|e| e.to_string())?;
    if let Some(etag) = etag {
        let entry = github_cache::Entry {
            url: url.to_string(),
            etag,
            body: body.clone(),
        };
        let _ = tauri::async_runtime::spawn_blocking(move || github_cache::write_blocking(&entry))
            .await;
    }
    Ok(body)
}

/// `dl_recoil_engines` — Recoil engine releases whose assets match the running
/// platform (`amd64-<os>.7z`). Empty on platforms with no official build (macOS).
#[tauri::command]
async fn dl_recoil_engines() -> CliResult {
    let os = std::env::consts::OS;
    let Some(suffix) = sources::recoil_asset_suffix() else {
        return CliResult::ok(json!({ "releases": [], "platform": os }));
    };
    match fetch_github(sources::RECOIL_RELEASES_URL).await {
        Ok(body) => match serde_json::from_str::<Vec<sources::GithubRelease>>(&body) {
            Ok(rels) => {
                let releases: Vec<_> = rels
                    .iter()
                    .filter_map(|r| sources::match_engine_release(r, suffix))
                    .collect();
                CliResult::ok(json!({ "releases": releases, "platform": os }))
            }
            Err(e) => CliResult::err(format!("could not parse Recoil releases: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch Recoil releases: {e}")),
    }
}

/// `dl_hub_engine_platform` — this machine's platform in the hub's words, such
/// as `arm64-macos`, or null where nobody builds an engine for it. Asks nobody.
#[tauri::command]
fn dl_hub_engine_platform() -> CliResult {
    CliResult::ok(json!({ "platform": hub_engines::this_platform() }))
}

/// `dl_recoil_official_builds` — every version and platform the Recoil releases
/// publish, so a hub engine one of them covers is hidden and never uploaded.
#[tauri::command]
async fn dl_recoil_official_builds() -> CliResult {
    match fetch_github(sources::RECOIL_RELEASES_URL).await {
        Ok(body) => match serde_json::from_str::<Vec<sources::GithubRelease>>(&body) {
            Ok(rels) => CliResult::ok(json!({ "builds": hub_engines::official_builds(&rels) })),
            Err(e) => CliResult::err(format!("could not parse Recoil releases: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch Recoil releases: {e}")),
    }
}

/// `dl_github_latest_release` — the latest GitHub release for an `owner/name`
/// repo, reshaped for the game-updates screen. A distribution profile names the
/// repo whose latest release ships a game archive (and optionally an updated
/// `profile.json`). "Latest" is whatever GitHub's `/releases/latest` returns.
#[tauri::command]
async fn dl_github_latest_release(repo: String) -> CliResult {
    let repo = match sources::validate_repo(&repo) {
        Ok(r) => r,
        Err(e) => return CliResult::err(e),
    };
    let url = sources::latest_release_url(&repo);
    match fetch_github(&url).await {
        Ok(body) => match serde_json::from_str::<sources::GithubRelease>(&body) {
            Ok(rel) => match serde_json::to_value(sources::ReleaseInfo::from(rel)) {
                Ok(v) => CliResult::ok(v),
                Err(e) => CliResult::err(format!("could not encode release: {e}")),
            },
            Err(e) => CliResult::err(format!("could not parse GitHub release: {e}")),
        },
        Err(e) => CliResult::err(latest_release_error(&repo, e)),
    }
}

/// `dl_github_release_archives` — Spring content archives (`.sd7`/`.sdz`) from an
/// `owner/name` repo's recent GitHub releases, for the curated map/game sources.
/// Each archive is fetched directly via `dl_download_file` (no springname, so no
/// sidecar), the same path as the hakora mirror.
#[tauri::command]
async fn dl_github_release_archives(repo: String) -> CliResult {
    let repo = match sources::validate_repo(&repo) {
        Ok(r) => r,
        Err(e) => return CliResult::err(e),
    };
    let url = sources::releases_url(&repo);
    match fetch_github(&url).await {
        Ok(body) => match serde_json::from_str::<Vec<sources::GithubRelease>>(&body) {
            Ok(rels) => CliResult::ok(json!({ "archives": sources::release_archives(rels) })),
            Err(e) => CliResult::err(format!("could not parse GitHub releases: {e}")),
        },
        Err(e) => CliResult::err(format!("failed to fetch releases: {e}")),
    }
}

/// The engine's own config file. A Recoil release ships it empty, because
/// `DataDirLocater::IsPortableMode` needs to find it beside the binary.
const ENGINE_SETTINGS: &str = "springsettings.cfg";

/// The player's keybinds. `CGame::LoadInterface` reads it by bare name, which
/// resolves against the write dir, and a release ships none.
const ENGINE_KEYBINDS: &str = "uikeys.txt";

/// Where the widget handler saves each widget's state, as `<game>.lua` plus
/// whatever else a game's own LuaUI writes. A release ships the directory with
/// a README in it and nothing else.
const ENGINE_WIDGET_CONFIG: &str = "LuaUI/Config";

/// Every directory one and two levels under `engine/`. Two levels because a
/// springfiles install nests versions under a platform folder, which is the same
/// shape the content scanner looks for. A directory that is not an engine simply
/// has no settings file, so the caller ignores it.
fn engine_dirs(engine_root: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    let Ok(entries) = std::fs::read_dir(engine_root) else {
        return dirs;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if let Ok(inner) = std::fs::read_dir(&path) {
            dirs.extend(inner.flatten().map(|e| e.path()).filter(|p| p.is_dir()));
        }
        dirs.push(path);
    }
    dirs
}

/// The folders under `engine/` named after `version`, which is where a download
/// of it extracts to: `engine/<version>` or `engine/<platform>/<version>`.
fn installed_copies(engine_root: &std::path::Path, version: &str) -> Vec<std::path::PathBuf> {
    engine_dirs(engine_root)
        .into_iter()
        .filter(|dir| dir.file_name().is_some_and(|name| name == version))
        .collect()
}

/// Report a carry that could not be made, without failing the install.
fn carry_failed(from: &std::path::Path, into: &std::path::Path, e: &std::io::Error) {
    eprintln!(
        "coilbox-downloads: could not carry {} into {}: {e}",
        from.display(),
        into.display()
    );
}

/// Carry one of the player's config files into a freshly installed engine, and
/// return where it came from.
///
/// Portable Mode makes `engine/<version>/` the engine's write dir, so each of
/// these files belongs to one version. A new version arrives with whatever the
/// archive ships, and everything the player had set is still on disk under the
/// version they upgraded from, out of reach. Without this an upgrade resets
/// their settings and keybinds and says nothing.
///
/// The source is the most recently written non-empty copy under another engine
/// directory, which is the closest thing on disk to the one they were using.
/// `dest`'s own copy wins if it has one with anything in it, so re-installing
/// over a version the player has already run keeps that version's config.
fn carry_engine_file(
    engine_root: &std::path::Path,
    dest: &std::path::Path,
    rel: &str,
) -> Option<std::path::PathBuf> {
    let into = dest.join(rel);
    if std::fs::metadata(&into).is_ok_and(|m| m.len() > 0) {
        return None;
    }
    let from = engine_dirs(engine_root)
        .into_iter()
        .filter(|dir| dir != dest)
        .filter_map(|dir| {
            let cfg = dir.join(rel);
            let meta = std::fs::metadata(&cfg).ok()?;
            if !meta.is_file() || meta.len() == 0 {
                return None;
            }
            Some((meta.modified().ok()?, cfg))
        })
        .max_by_key(|(modified, _)| *modified)
        .map(|(_, cfg)| cfg)?;
    match std::fs::copy(&from, &into) {
        Ok(_) => Some(from),
        Err(e) => {
            carry_failed(&from, &into, &e);
            None
        }
    }
}

/// Recursively copy `src` into `dst`, creating `dst`.
fn copy_tree(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let from = entry.path();
        let into = dst.join(entry.file_name());
        if from.is_dir() {
            copy_tree(&from, &into)?;
        } else {
            std::fs::copy(&from, &into)?;
        }
    }
    Ok(())
}

/// The entries directly inside `dir` that `dest` has no copy of, newest first by
/// the entry's own mtime. Empty when `dir` holds nothing `dest` is missing,
/// which is how a donor carrying only the README the release ships is passed
/// over in favour of one holding a real widget config.
fn missing_entries(
    dir: &std::path::Path,
    dest: &std::path::Path,
) -> Vec<(std::time::SystemTime, std::ffi::OsString)> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out: Vec<_> = entries
        .flatten()
        .filter(|e| !dest.join(e.file_name()).exists())
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name())))
        .collect();
    out.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    out
}

/// Carry the player's widget config into a freshly installed engine, and return
/// which engine directory it came from.
///
/// Unlike the two files, `LuaUI/Config/` is never empty on a fresh install: the
/// release ships a README in it. So "has the player set anything here" is
/// instead "does another engine directory hold something this one does not",
/// and only those entries are copied. Nothing already in `dest` is touched.
fn carry_widget_config(
    engine_root: &std::path::Path,
    dest: &std::path::Path,
) -> Option<std::path::PathBuf> {
    let into = dest.join(ENGINE_WIDGET_CONFIG);
    let from = engine_dirs(engine_root)
        .into_iter()
        .filter(|dir| dir != dest)
        .map(|dir| dir.join(ENGINE_WIDGET_CONFIG))
        .filter_map(|dir| {
            let newest = missing_entries(&dir, &into).first()?.0;
            Some((newest, dir))
        })
        .max_by_key(|(newest, _)| *newest)
        .map(|(_, dir)| dir)?;

    if let Err(e) = std::fs::create_dir_all(&into) {
        carry_failed(&from, &into, &e);
        return None;
    }
    let mut carried = false;
    for (_, name) in missing_entries(&from, &into) {
        let src = from.join(&name);
        let dst = into.join(&name);
        let res = if src.is_dir() {
            copy_tree(&src, &dst)
        } else {
            std::fs::copy(&src, &dst).map(|_| ())
        };
        match res {
            Ok(()) => carried = true,
            Err(e) => carry_failed(&src, &dst, &e),
        }
    }
    carried.then_some(from)
}

/// Carry every one of the player's config files forward onto a fresh install.
/// Failing to copy is not failing to install, so an error is reported and the
/// install stands.
fn carry_engine_config(engine_root: &std::path::Path, dest: &std::path::Path) {
    carry_engine_file(engine_root, dest, ENGINE_SETTINGS);
    carry_engine_file(engine_root, dest, ENGINE_KEYBINDS);
    carry_widget_config(engine_root, dest);
}

/// Download a Recoil `.7z` release and extract it into `<write_path>/engine/<version>/`,
/// emitting download progress then an indeterminate `extracting` phase. `cancel`
/// (polled each chunk) and the idle read-timeout stop a stalled/cancelled fetch;
/// extraction, once started, runs to completion.
///
/// `version` is a release's tag and becomes a folder's name, so it has to be a
/// plain one. Every tag of the engine so far is, the ones like
/// `spring_bar_{BAR105}105.0-430-g2727993` included.
async fn install_recoil_engine(
    version: &str,
    asset_url: &str,
    write_path: &str,
    on_progress: &Channel<DownloadProgress>,
    cancel: &Arc<AtomicBool>,
) -> Result<String, String> {
    use std::io::Write;
    use std::time::Instant;

    if !coilbox_http::plain_file_name(version) {
        return Err(format!(
            "{version:?} is not a version name coilbox can install."
        ));
    }
    let engine_root = std::path::Path::new(write_path).join("engine");
    let dest = engine_root.join(version);
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("could not create {}: {e}", dest.display()))?;

    let mut resp = timed_client()?
        .get(asset_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?;
    let total = resp.content_length();
    let tmp = engine_root.join(format!(".{version}.7z"));
    let mut file =
        std::fs::File::create(&tmp).map_err(|e| format!("could not write engine archive: {e}"))?;

    let start = Instant::now();
    let mut last_emit = Instant::now();
    let mut downloaded: u64 = 0;
    let stream_result: Result<(), String> = loop {
        if cancel.load(Ordering::Relaxed) {
            break Err(CANCELLED_MSG.to_string());
        }
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if let Err(e) = file.write_all(&chunk) {
                    break Err(format!("could not write engine archive: {e}"));
                }
                downloaded += chunk.len() as u64;
                if last_emit.elapsed().as_millis() >= 100 {
                    last_emit = Instant::now();
                    let _ = on_progress.send(DownloadProgress {
                        phase: "downloading".into(),
                        downloaded_bytes: downloaded,
                        total_bytes: total,
                        percent: progress::percent(downloaded, total),
                        bytes_per_sec: progress::bytes_per_sec(
                            downloaded,
                            start.elapsed().as_secs_f64(),
                        ),
                    });
                }
            }
            Ok(None) => break Ok(()),
            Err(e) if e.is_timeout() => break Err(STALL_MSG.to_string()),
            Err(e) => break Err(e.to_string()),
        }
    };
    if let Err(e) = stream_result {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }

    unpack_engine(&tmp, &engine_root, &dest, on_progress).await?;
    let _ = on_progress.send(DownloadProgress::done(downloaded, total));
    Ok(dest.display().to_string())
}

/// Extract the engine at `archive` into `dest`.
fn extract_engine(archive: &std::path::Path, dest: &std::path::Path) -> Result<(), String> {
    refuse_colons(archive)
        .and_then(|()| sevenz_rust2::decompress_file(archive, dest).map_err(|e| e.to_string()))
        .map_err(|e| format!("failed to extract engine archive: {e}"))
}

/// Refuse an archive that holds a name with a colon, which names a drive or a
/// file's stream on Windows.
fn refuse_colons(archive: &std::path::Path) -> Result<(), String> {
    let listing = sevenz_rust2::Archive::open(archive).map_err(|e| e.to_string())?;
    match listing.files.iter().find(|e| e.name.contains(':')) {
        Some(entry) => Err(format!("it holds a file named {:?}", entry.name)),
        None => Ok(()),
    }
}

/// Extract a downloaded engine archive into `dest`, delete the archive, and
/// carry the player's config files onto the new install. Emits the
/// indeterminate `extracting` phase. Once started it runs to completion.
async fn unpack_engine(
    tmp: &std::path::Path,
    engine_root: &std::path::Path,
    dest: &std::path::Path,
    on_progress: &Channel<DownloadProgress>,
) -> Result<(), String> {
    let _ = on_progress.send(DownloadProgress::extracting());

    let tmp_for_extract = tmp.to_path_buf();
    let dest_for_extract = dest.to_path_buf();
    let extracted = tauri::async_runtime::spawn_blocking(move || {
        // Installing a version that is already there writes over its files, and
        // Windows will not overwrite a library a unitsync worker has loaded
        // (issue #3722).
        coilbox_proc::release_engine(&dest_for_extract);
        extract_engine(&tmp_for_extract, &dest_for_extract)
    })
    .await
    .map_err(|e| format!("extract task failed: {e}"))?;
    if extracted.is_ok() {
        restore_exec_bits(tmp, dest);
    }
    let _ = std::fs::remove_file(tmp);
    extracted?;
    carry_engine_config(engine_root, dest);
    Ok(())
}

/// Whether the player's copy of `rel`, already at `existing`, stays when a new
/// build of the same engine arrives. Their settings and keybinds stay when they
/// hold anything, since a release ships the settings file empty, and their
/// widget configs always stay.
fn players_copy_wins(rel: &std::path::Path, existing: &std::path::Path) -> bool {
    if rel.starts_with(ENGINE_WIDGET_CONFIG) {
        return true;
    }
    (rel == std::path::Path::new(ENGINE_SETTINGS) || rel == std::path::Path::new(ENGINE_KEYBINDS))
        && std::fs::metadata(existing).is_ok_and(|m| m.is_file() && m.len() > 0)
}

/// One move made while putting a new build in place, so it can be undone.
enum EngineSwapStep {
    /// The old build's file at `from` was moved aside to `to`.
    MovedAside {
        from: std::path::PathBuf,
        to: std::path::PathBuf,
    },
    /// The new build's file or folder now sits at this path.
    Placed(std::path::PathBuf),
}

/// Move each file of the extracted build under `staged/rel` into `dest/rel`,
/// moving the file it replaces into `aside/rel` first. Folders both builds
/// have are merged, so whatever the player keeps in them stays.
fn move_build_in(
    staged: &std::path::Path,
    dest: &std::path::Path,
    aside: &std::path::Path,
    rel: &std::path::Path,
    steps: &mut Vec<EngineSwapStep>,
) -> std::io::Result<()> {
    for entry in std::fs::read_dir(staged.join(rel))? {
        let entry = entry?;
        let rel = rel.join(entry.file_name());
        let from = staged.join(&rel);
        let into = dest.join(&rel);
        let is_dir = entry.file_type()?.is_dir();
        let existing = std::fs::symlink_metadata(&into).ok();
        if is_dir && existing.as_ref().is_some_and(|m| m.is_dir()) {
            move_build_in(staged, dest, aside, &rel, steps)?;
            continue;
        }
        if existing.is_some() {
            if !is_dir && players_copy_wins(&rel, &into) {
                continue;
            }
            let to = aside.join(&rel);
            if let Some(parent) = to.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::rename(&into, &to)?;
            steps.push(EngineSwapStep::MovedAside {
                from: into.clone(),
                to,
            });
        }
        std::fs::rename(&from, &into)?;
        steps.push(EngineSwapStep::Placed(into));
    }
    Ok(())
}

/// Undo `steps`, newest first, putting the old build back as it was.
fn undo_engine_swap(steps: Vec<EngineSwapStep>) {
    for step in steps.into_iter().rev() {
        let undone = match &step {
            EngineSwapStep::Placed(path) if path.is_dir() => std::fs::remove_dir_all(path),
            EngineSwapStep::Placed(path) => std::fs::remove_file(path),
            EngineSwapStep::MovedAside { from, to } => std::fs::rename(to, from),
        };
        if let Err(e) = undone {
            let path = match &step {
                EngineSwapStep::Placed(path) => path,
                EngineSwapStep::MovedAside { from, .. } => from,
            };
            eprintln!(
                "coilbox-downloads: could not restore {}: {e}",
                path.display()
            );
        }
    }
}

/// Put the build extracted at `staged` into `dest`. With nothing at `dest` the
/// folder is simply moved there.
///
/// Otherwise the engine's files are replaced one by one and everything else is
/// left alone, because in Portable Mode `dest` is also the engine's write
/// folder and holds the player's settings, replays and downloads. A file the
/// old build had and the new one does not is left too, since nothing can tell
/// it apart from one of the player's. If any move fails, the ones made so far
/// are undone and the old build stays.
fn replace_engine(
    staged: &std::path::Path,
    dest: &std::path::Path,
    aside: &std::path::Path,
) -> std::io::Result<()> {
    if !dest.exists() {
        return std::fs::rename(staged, dest);
    }
    let mut steps = Vec::new();
    let moved = move_build_in(staged, dest, aside, std::path::Path::new(""), &mut steps);
    if moved.is_err() {
        undo_engine_swap(steps);
    }
    let _ = std::fs::remove_dir_all(aside);
    let _ = std::fs::remove_dir_all(staged);
    moved
}

/// Download a hub engine build from each of its mirrors in turn and install it
/// into `<write_path>/engine/<version>/`, recording which build it is.
///
/// A mirror whose copy fails to arrive, or arrives with a different SHA-256,
/// is passed over for the next one. The error names every mirror and what went
/// wrong with it when none delivers. A cancel stops at once.
///
/// Installing over a build already there is how a replaced build is updated.
/// The new archive is downloaded, checked and extracted beside the old build
/// before any of the old build's files are touched, so a failure up to then
/// leaves it as it was. See `replace_engine` for what is kept.
async fn install_hub_engine(
    version: &str,
    sources: &[String],
    sha256: &str,
    listed_at: &str,
    write_path: &str,
    on_progress: &Channel<DownloadProgress>,
    cancel: &Arc<AtomicBool>,
) -> Result<String, String> {
    let engine_root = std::path::Path::new(write_path).join("engine");
    let dest = engine_root.join(version);
    std::fs::create_dir_all(&engine_root)
        .map_err(|e| format!("could not create {}: {e}", engine_root.display()))?;
    let tmp_name = format!(".{version}.hub.7z");
    let engine_root_text = engine_root.display().to_string();

    let mut failures = Vec::new();
    let mut fetched = None;
    for url in sources {
        match download_to(
            url,
            &engine_root_text,
            &tmp_name,
            on_progress,
            cancel,
            Some(sha256),
        )
        .await
        {
            Ok(path) => {
                fetched = Some(std::path::PathBuf::from(path));
                break;
            }
            Err(e) if e == CANCELLED_MSG => return Err(e),
            Err(e) => failures.push(format!("{}: {e}", host_of(url))),
        }
    }
    let Some(tmp) = fetched else {
        return Err(if failures.is_empty() {
            "No mirror holds this engine.".to_string()
        } else {
            format!("No mirror delivered this engine. {}", failures.join(". "))
        });
    };

    let size = std::fs::metadata(&tmp).map_or(0, |m| m.len());
    let _ = on_progress.send(DownloadProgress::extracting());
    let fresh = !dest.exists();
    let staged = engine_root.join(format!(".{version}.hub-new"));
    let aside = engine_root.join(format!(".{version}.hub-old"));
    let dest_for_swap = dest.clone();
    let placed = tauri::async_runtime::spawn_blocking(move || {
        // Left by an install the app was closed during.
        let _ = std::fs::remove_dir_all(&staged);
        let _ = std::fs::remove_dir_all(&aside);
        let extracted = extract_engine(&tmp, &staged);
        if extracted.is_ok() {
            restore_exec_bits(&tmp, &staged);
        }
        let _ = std::fs::remove_file(&tmp);
        if let Err(e) = extracted {
            let _ = std::fs::remove_dir_all(&staged);
            return Err(e);
        }
        // Windows will not replace a library a unitsync worker has loaded
        // (issue #3722).
        coilbox_proc::release_engine(&dest_for_swap);
        replace_engine(&staged, &dest_for_swap, &aside)
            .map_err(|e| format!("could not put the new engine in place: {e}"))
    })
    .await
    .map_err(|e| format!("extract task failed: {e}"))?;
    placed?;

    let record = hub_engines::BuildRecord {
        sha256: sha256.to_ascii_lowercase(),
        listed_at: listed_at.to_owned(),
    };
    hub_engines::write_build_record(&dest, &record)
        .map_err(|e| format!("could not record which build is installed: {e}"))?;
    // An update already holds the player's config, so only a first install
    // borrows it from another version.
    if fresh {
        carry_engine_config(&engine_root, &dest);
    }
    let _ = on_progress.send(DownloadProgress::done(size, Some(size)));
    Ok(dest.display().to_string())
}

/// The host of a mirror's address, for an error that names it.
fn host_of(url: &str) -> String {
    reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| url.to_owned())
}

/// `dl_download_engine_hub` — install an engine build the hub lists, from the
/// first of its mirrors whose copy has the hub's SHA-256. `op_id` (optional)
/// makes the download phase user-cancellable.
#[tauri::command]
async fn dl_download_engine_hub(
    version: String,
    sources: Vec<String>,
    sha256: String,
    listed_at: Option<String>,
    write_path: String,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if version.trim().is_empty() || write_path.trim().is_empty() {
        return CliResult::err("version and write_path are required");
    }
    // The version names the folder the engine goes in, so it is held to the
    // shape the hub accepts and cannot climb out of `engine/`.
    if !hub_engines::valid_version(&version) {
        return CliResult::err(format!("{version} is not an engine version the hub lists"));
    }
    if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(&write_path)) {
        return CliResult::err(e);
    }
    let (cancel, _child_slot) = cancel_slots(&op_id);
    let res = install_hub_engine(
        &version,
        &sources,
        &sha256,
        listed_at.as_deref().unwrap_or_default(),
        &write_path,
        &on_progress,
        &cancel,
    )
    .await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Ok(dir) => {
            CliResult::ok(json!({ "message": format!("Installed engine {version}"), "path": dir }))
        }
        Err(e) => CliResult::err(e),
    }
}

/// `dl_hub_engine_records` — which hub build each engine folder in `paths`
/// holds, in the same order, with null for a folder that has no record.
#[tauri::command]
async fn dl_hub_engine_records(paths: Vec<String>) -> CliResult {
    let records: Vec<_> = paths
        .iter()
        .map(|p| {
            hub_engines::read_build_record(std::path::Path::new(p))
                .map(|r| json!({ "sha256": r.sha256, "listedAt": r.listed_at }))
        })
        .collect();
    CliResult::ok(json!({ "records": records }))
}

/// `dl_engine_upload_facts` — what the hub needs to hear about an engine
/// archive before it is uploaded: its name's version and platform, its size and
/// SHA-256. Refuses a name the hub would refuse and an archive without the
/// program its platform starts. unitsync cannot read engine archives, so this
/// reads the name and the 7z listing instead.
#[tauri::command]
async fn dl_engine_upload_facts(path: String) -> CliResult {
    let read = tauri::async_runtime::spawn_blocking(move || {
        hub_engines::upload_facts(std::path::Path::new(&path))
    })
    .await;
    match read {
        Ok(Ok(facts)) => CliResult::ok(json!({ "facts": facts })),
        Ok(Err(said)) => CliResult::err(said),
        Err(e) => CliResult::err(format!("could not read the engine archive: {e}")),
    }
}

/// `dl_download_engine_recoil` — install a Recoil engine release into the chosen
/// content root's `engine/<version>/` (download + 7z extract). `op_id` (optional)
/// makes the download phase user-cancellable.
#[tauri::command]
async fn dl_download_engine_recoil(
    version: String,
    asset_url: String,
    write_path: String,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if version.trim().is_empty() || asset_url.trim().is_empty() || write_path.trim().is_empty() {
        return CliResult::err("version, asset_url and write_path are required");
    }
    if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(&write_path)) {
        return CliResult::err(e);
    }
    let (cancel, _child_slot) = cancel_slots(&op_id);
    let res = install_recoil_engine(&version, &asset_url, &write_path, &on_progress, &cancel).await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Ok(dir) => {
            CliResult::ok(json!({ "message": format!("Installed engine {version}"), "path": dir }))
        }
        Err(e) => CliResult::err(e),
    }
}

/// 7-Zip's unix extension bit. When set in an entry's attribute word, the POSIX
/// mode sits in the top 16 bits.
#[cfg(unix)]
const UNIX_EXTENSION: u32 = 0x8000;

/// The execute bits an archive entry asks for, or `None` when it asks for none.
/// Entries written on Windows carry no mode at all, hence the extension check.
#[cfg(unix)]
fn archived_exec_bits(attributes: u32) -> Option<u32> {
    if attributes & UNIX_EXTENSION == 0 {
        return None;
    }
    let bits = (attributes >> 16) & 0o111;
    (bits != 0).then_some(bits)
}

/// Put back the execute bits the archive asked for on the files just extracted
/// from it.
///
/// A Recoil release marks `spring`, `spring-headless` and its own `pr-downloader`
/// executable, but sevenz-rust2 writes contents only and drops every mode, so on
/// Linux they land at whatever the umask gives and running one fails with EACCES
/// ("Permission denied (os error 13)", issue #1013). Re-reading the archive is
/// cheap here: only the header is parsed, no file data is decompressed again.
#[cfg(unix)]
fn restore_exec_bits(archive: &std::path::Path, dest: &std::path::Path) {
    use std::os::unix::fs::PermissionsExt;
    let Ok(listing) = sevenz_rust2::Archive::open(archive) else {
        return;
    };
    for entry in listing.files.iter().filter(|e| !e.is_directory) {
        let Some(bits) = archived_exec_bits(entry.windows_attributes) else {
            continue;
        };
        let path = dest.join(&entry.name);
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let mode = meta.permissions().mode();
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode | bits));
    }
}

/// Windows carries no POSIX modes, so there is nothing to put back.
#[cfg(not(unix))]
fn restore_exec_bits(_archive: &std::path::Path, _dest: &std::path::Path) {}

/// Names of the regular files sitting directly in `dir`. Directories are left
/// out, so the extracted engine folders never appear.
fn loose_file_names(dir: &std::path::Path) -> std::collections::HashSet<std::ffi::OsString> {
    match std::fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.path().is_file())
            .map(|e| e.file_name())
            .collect(),
        Err(_) => std::collections::HashSet::new(),
    }
}

/// Delete what a springfiles install left loose in `engine/`.
///
/// pr-downloader downloads the release archive to `<writepath>/engine/<filename>`,
/// extracts it into `<writepath>/engine/<platform>/<version>/`, and leaves the
/// archive behind. That is 17 MB for the smallest build springfiles lists and 56
/// MB for the largest, plus the `.md5.gz` it writes beside it, per install.
///
/// Nothing reads either again. `CFileSystem::extractEngine` works from the
/// archive it has just fetched, and the md5 file is only ever written. What does
/// go is the `.etag` skip on re-fetching the same version, and coilbox does not
/// offer a version it already has, so that costs nothing in practice.
///
/// Only files that appeared while this install ran are removed, so an archive
/// that was already there is left where it is.
fn sweep_engine_downloads(
    engine_root: &std::path::Path,
    before: &std::collections::HashSet<std::ffi::OsString>,
) {
    for name in loose_file_names(engine_root) {
        if before.contains(&name) {
            continue;
        }
        let path = engine_root.join(&name);
        if let Err(e) = std::fs::remove_file(&path) {
            eprintln!(
                "coilbox-downloads: could not remove {}: {e}",
                path.display()
            );
        }
    }
}

/// `dl_download_engine_spring` — download a classic Spring engine via the sidecar's
/// `--download-engine`, which resolves the per-platform build and extracts it.
/// `op_id` (optional) makes it user-cancellable.
#[tauri::command]
async fn dl_download_engine_spring(
    version: String,
    write_path: Option<String>,
    op_id: Option<String>,
    on_progress: Channel<DownloadProgress>,
) -> CliResult {
    if version.trim().is_empty() {
        return CliResult::err("version is required");
    }
    let mut args = vec!["--download-engine".to_string(), version.clone()];
    if let Some(wp) = write_path.as_deref().filter(|s| !s.trim().is_empty()) {
        if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(wp)) {
            return CliResult::err(e);
        }
    }
    // Without a write path pr-downloader picks its own spring dir, which coilbox
    // does not know, so there is nothing to sweep afterwards.
    let engine_root = write_path.filter(|s| !s.trim().is_empty()).map(|wp| {
        args.push("--filesystem-writepath".to_string());
        args.push(wp.clone());
        std::path::Path::new(&wp).join("engine")
    });
    let before = engine_root.as_deref().map(loose_file_names);
    // pr-downloader extracts over a version that is already installed, and
    // Windows will not overwrite a library a unitsync worker has loaded (issue
    // #3722). So any copy of this version lets go first.
    if let Some(root) = engine_root.clone() {
        let version = version.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || {
            for installed in installed_copies(&root, &version) {
                coilbox_proc::release_engine(&installed);
            }
        })
        .await;
    }
    let (cancel, child_slot) = cancel_slots(&op_id);
    let res = run_sidecar_streaming(args, Vec::new(), on_progress, cancel, child_slot).await;
    if let Some(id) = &op_id {
        unregister_cancel(id);
    }
    match res {
        Err(e) => CliResult::err(e),
        Ok(run) => {
            if let Some(msg) = run.aborted {
                return CliResult::err(msg);
            }
            let outcome = sidecar::parse_download(&run.stdout, &run.stderr, run.code);
            if outcome.success {
                // Only after a success. A cancelled or failed run may have left a
                // part-written archive, and pr-downloader has no resume, so the
                // next attempt overwrites it anyway.
                if let (Some(root), Some(before)) = (&engine_root, &before) {
                    sweep_engine_downloads(root, before);
                }
                CliResult::ok(
                    json!({ "message": format!("Installed engine {version}"), "version": version }),
                )
            } else {
                CliResult::err(outcome.message)
            }
        }
    }
}

/// Lowercased filenames of the regular files directly inside `dir` (empty if the
/// directory is missing). Used to mark already-installed content.
fn list_filenames(dir: &std::path::Path) -> Vec<String> {
    match std::fs::read_dir(dir) {
        Ok(rd) => rd
            .flatten()
            .filter(|e| e.path().is_file())
            .filter_map(|e| e.file_name().to_str().map(str::to_lowercase))
            .collect(),
        Err(_) => Vec::new(),
    }
}

/// `dl_installed_content` — filenames present in `<path>/maps` and `<path>/games`
/// across every given content root, so the browse screens can mark items already
/// installed anywhere (not just the write root — e.g. a skylobby data dir). Names
/// are lowercased and deduped for case-insensitive matching against `filename`.
#[tauri::command]
async fn dl_installed_content(paths: Vec<String>) -> CliResult {
    let mut maps = std::collections::BTreeSet::new();
    let mut games = std::collections::BTreeSet::new();
    for p in &paths {
        let root = std::path::Path::new(p);
        maps.extend(list_filenames(&root.join("maps")));
        games.extend(list_filenames(&root.join("games")));
    }
    CliResult::ok(json!({
        "maps": maps.into_iter().collect::<Vec<_>>(),
        "games": games.into_iter().collect::<Vec<_>>(),
    }))
}

/// `dl_set_engine_dirs` — register installed-engine directories so the sidecar
/// prefers an engine's own pr-downloader (which ships beside a complete, matched
/// set of runtime DLLs) over the bundled bootstrap copy. The frontend pushes
/// these from content state whenever the roots/engines change.
#[tauri::command]
fn dl_set_engine_dirs(dirs: Vec<String>) -> CliResult {
    let paths = dirs
        .into_iter()
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
        .collect();
    sidecar::set_engine_dirs(paths);
    CliResult::ok(json!({}))
}

/// Try to create and remove a temp file inside `dir`, reporting whether it's
/// writable. A read-only folder silently blocks downloads and release updates, so
/// the health panel probes the write root and the portable `.coilbox/data` dir.
fn probe_writable(dir: &str) -> (bool, Option<String>) {
    let path = std::path::Path::new(dir);
    if !path.is_dir() {
        return (false, Some("folder does not exist".into()));
    }
    let probe = path.join(format!(".coilbox-write-probe-{}", std::process::id()));
    match std::fs::write(&probe, b"") {
        Ok(()) => {
            let _ = std::fs::remove_file(&probe);
            (true, None)
        }
        Err(e) => (false, Some(e.to_string())),
    }
}

/// `dl_path_writable` — report whether `path` can be written to.
#[tauri::command]
async fn dl_path_writable(path: String) -> CliResult {
    let (writable, error) = probe_writable(&path);
    CliResult::ok(json!({ "writable": writable, "error": error }))
}

/// What `dl_inspect_archive` and `dl_install_archive` answer with.
fn archive_plan_json(plan: &install::Plan) -> serde_json::Value {
    json!({
        "kind": plan.kind.as_str(),
        "fileName": plan.file_name,
        "destDir": plan.dest_dir.display().to_string(),
    })
}

/// `dl_inspect_archive` — say whether the `.sdz` or `.sd7` at `path` is a game
/// or a map and which folder it would be copied into, without copying it. The
/// frontend asks this before it asks the player. Fails with the reason when the
/// file is neither, has no folder chosen for its kind, or is already there.
#[tauri::command]
async fn dl_inspect_archive(
    path: String,
    games_root: Option<String>,
    maps_root: Option<String>,
) -> CliResult {
    let planned = tauri::async_runtime::spawn_blocking(move || {
        install::plan(
            std::path::Path::new(&path),
            games_root.as_deref(),
            maps_root.as_deref(),
        )
    })
    .await;
    match planned {
        Ok(Ok(plan)) => CliResult::ok(archive_plan_json(&plan)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(e.to_string()),
    }
}

/// `dl_install_archive` — copy the archive at `path` into `games/` or `maps/`
/// under the root for its kind. A file already in the target folder is never
/// replaced. With `move_original` the original is deleted once the copy is on
/// disk, and a failure to delete it comes back as `moveError` beside the
/// installed copy, because the install itself worked.
#[tauri::command]
async fn dl_install_archive(
    path: String,
    games_root: Option<String>,
    maps_root: Option<String>,
    move_original: Option<bool>,
) -> CliResult {
    for root in [games_root.as_deref(), maps_root.as_deref()]
        .into_iter()
        .flatten()
        .filter(|r| !r.trim().is_empty())
    {
        if let Err(e) = coilbox_portable::refuse_read_only(std::path::Path::new(root)) {
            return CliResult::err(e);
        }
    }
    let installed = tauri::async_runtime::spawn_blocking(move || {
        let source = std::path::Path::new(&path);
        let (plan, dest) = install::install(source, games_root.as_deref(), maps_root.as_deref())?;
        let move_error = move_original
            .unwrap_or(false)
            .then(|| install::remove_original(source, &plan).err())
            .flatten();
        Ok::<_, String>((plan, dest, move_error))
    })
    .await;
    match installed {
        Ok(Ok((plan, dest, move_error))) => {
            let mut body = archive_plan_json(&plan);
            body["path"] = json!(dest.display().to_string());
            if let Some(e) = move_error {
                body["moveError"] = json!(e);
            }
            CliResult::ok(body)
        }
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(e.to_string()),
    }
}

/// Build the plugin. Registered as `"coilbox-downloads"` (crate name minus
/// the `tauri-plugin-` prefix); the frontend invokes
/// `plugin:coilbox-downloads|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-downloads")
        // Capture the resource dir once so the handle-free run_sidecar* helpers can
        // find the bundled `prdownloader/` folder (the sidecar + its Windows DLLs).
        .setup(|app, _api| {
            sidecar::set_resource_dir(coilbox_portable::resource_dir(app));
            github_cache::set_dir(coilbox_portable::cache_dir(app).ok());
            rapid_cache::set_dir(coilbox_portable::cache_dir(app).ok());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            dl_version,
            dl_cancel,
            dl_repos,
            dl_versions,
            dl_download,
            dl_springfiles_list,
            dl_springfiles_engines,
            dl_hakora_maps,
            dl_evolutionrts_maps,
            dl_download_map,
            dl_download_file,
            dl_recoil_engines,
            dl_download_engine_hub,
            dl_hub_engine_platform,
            dl_hub_engine_records,
            dl_recoil_official_builds,
            dl_engine_upload_facts,
            dl_github_latest_release,
            dl_github_release_archives,
            dl_download_engine_recoil,
            dl_download_engine_spring,
            dl_installed_content,
            dl_set_engine_dirs,
            dl_path_writable,
            dl_fetch_text,
            preset_pack::dl_fetch_preset_pack,
            dl_rapid_release_archives,
            dl_rapid_dates,
            dl_inspect_archive,
            dl_install_archive
        ])
        .build()
}

/// The watchdog's idle clock, which decides whether a quiet download gets
/// killed. Its whole job is telling a wedged transfer apart from a working one,
/// and the two look identical from outside.
#[cfg(test)]
mod watchdog_tests {
    use super::{next_idle, DL_IDLE_LIMIT, DL_POLL};
    use std::time::Duration;

    /// Run the clock forward `polls` times with no stdout at all, and answer
    /// whether the watchdog would have killed the download by then.
    fn killed_after(polls: u32, unsized_transfer: bool) -> bool {
        let mut idle = Duration::ZERO;
        for _ in 0..polls {
            idle = next_idle(idle, false, unsized_transfer);
            if idle >= DL_IDLE_LIMIT {
                return true;
            }
        }
        false
    }

    #[test]
    fn stdout_activity_resets_the_clock() {
        assert_eq!(
            next_idle(Duration::from_secs(90), true, false),
            Duration::ZERO
        );
    }

    #[test]
    fn silence_accumulates_towards_the_limit() {
        assert_eq!(
            next_idle(Duration::from_secs(90), false, false),
            Duration::from_secs(90) + DL_POLL
        );
    }

    #[test]
    fn a_sized_download_that_goes_quiet_is_killed() {
        let polls = (DL_IDLE_LIMIT.as_secs() / DL_POLL.as_secs()) as u32;
        assert!(killed_after(polls, false));
    }

    #[test]
    fn an_unsized_transfer_is_left_alone_however_long_it_is_quiet() {
        // A 77 MB rapid game through `streamer.cgi` prints one `0/0` line and
        // then nothing until it finishes. An hour of that is not a stall.
        assert!(!killed_after(3600, true));
    }

    #[test]
    fn the_clock_starts_again_once_a_sized_transfer_follows() {
        let mut idle = Duration::from_secs(90);
        idle = next_idle(idle, false, true);
        assert_eq!(idle, Duration::ZERO);
        assert_eq!(next_idle(idle, false, false), DL_POLL);
    }
}

#[cfg(test)]
mod sidecar_turn_tests {
    use super::*;

    #[test]
    fn a_second_run_waits_for_the_first() {
        let turn = Arc::new(Mutex::new(()));
        let first = turn.lock().unwrap();
        let got = Arc::new(AtomicBool::new(false));
        let waiter = {
            let (turn, got) = (turn.clone(), got.clone());
            std::thread::spawn(move || {
                let cancel = AtomicBool::new(false);
                let guard = wait_for_turn(&turn, &cancel);
                got.store(guard.is_some(), Ordering::SeqCst);
            })
        };
        std::thread::sleep(SIDECAR_WAIT_POLL * 3);
        assert!(!got.load(Ordering::SeqCst), "took a turn that was held");
        drop(first);
        waiter.join().unwrap();
        assert!(got.load(Ordering::SeqCst), "never got its turn");
    }

    #[test]
    fn a_cancelled_run_stops_waiting() {
        let turn = Arc::new(Mutex::new(()));
        let _held = turn.lock().unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let waiter = {
            let (turn, cancel) = (turn.clone(), cancel.clone());
            std::thread::spawn(move || wait_for_turn(&turn, &cancel).is_none())
        };
        cancel.store(true, Ordering::SeqCst);
        assert!(waiter.join().unwrap(), "should give up once cancelled");
    }
}

#[cfg(test)]
mod writable_tests {
    use super::probe_writable;

    #[test]
    fn writable_dir_reports_true() {
        let dir = std::env::temp_dir();
        let (writable, err) = probe_writable(dir.to_str().unwrap());
        assert!(writable, "temp dir should be writable, got err: {err:?}");
        assert!(err.is_none());
    }

    #[test]
    fn missing_dir_reports_false() {
        let (writable, err) = probe_writable("/no/such/path/coilbox-xyz");
        assert!(!writable);
        assert!(err.is_some());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env<'a>(envs: &'a [(String, String)], key: &str) -> Option<&'a str> {
        envs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }

    #[test]
    fn a_bar_tag_is_fetched_from_bar_with_the_search_kept_on_springfiles() {
        let envs = rapid_download_envs(
            "byar:git:66fbac2",
            Some("https://repos-cdn.beyondallreason.dev"),
        )
        .unwrap();
        assert_eq!(
            env(&envs, "PRD_RAPID_REPO_MASTER"),
            Some("https://repos-cdn.beyondallreason.dev/repos.gz")
        );
        assert_eq!(
            env(&envs, "PRD_HTTP_SEARCH_URL"),
            Some(SPRINGFILES_SEARCH_URL)
        );
    }

    #[test]
    fn bar_s_master_is_refused_for_any_other_tag() {
        for tag in [
            "Metal Factions v2.40",
            "byar-chobby:test",
            "zk:stable",
            "Beyond All Reason test-1",
        ] {
            assert!(
                rapid_download_envs(tag, Some("https://repos-cdn.beyondallreason.dev/")).is_err(),
                "{tag} was allowed"
            );
            assert!(
                rapid_download_envs(tag, Some("repos.beyondallreason.dev")).is_err(),
                "{tag} was allowed"
            );
        }
    }

    #[test]
    fn other_masters_and_no_master_keep_the_search_on_springfiles() {
        let envs = rapid_download_envs("zk:stable", Some("https://repos.springrts.com")).unwrap();
        assert_eq!(
            env(&envs, "PRD_RAPID_REPO_MASTER"),
            Some("https://repos.springrts.com/repos.gz")
        );
        assert_eq!(
            env(&envs, "PRD_HTTP_SEARCH_URL"),
            Some(SPRINGFILES_SEARCH_URL)
        );
        let envs = rapid_download_envs("zk:stable", None).unwrap();
        assert_eq!(env(&envs, "PRD_RAPID_REPO_MASTER"), None);
        assert_eq!(
            env(&envs, "PRD_HTTP_SEARCH_URL"),
            Some(SPRINGFILES_SEARCH_URL)
        );
    }

    #[test]
    fn a_map_search_on_bar_s_servers_is_refused() {
        assert!(map_download_envs(Some("https://files-cdn.beyondallreason.dev/find")).is_err());
        assert!(map_download_envs(Some("https://FILES-CDN.BeyondAllReason.dev/find")).is_err());
        assert_eq!(map_download_envs(None).unwrap(), Vec::new());
        let envs = map_download_envs(Some("https://springfiles.springrts.com/json.php")).unwrap();
        assert_eq!(
            env(&envs, "PRD_HTTP_SEARCH_URL"),
            Some("https://springfiles.springrts.com/json.php")
        );
    }

    #[test]
    fn a_lookalike_host_is_not_taken_for_bar() {
        assert!(!is_bar_host("https://notbeyondallreason.dev/x"));
        assert!(!is_bar_host("https://example.com/?u=beyondallreason.dev"));
    }

    /// A plain `http://` import is refused before anything is fetched, with a
    /// code the frontend translates and not a sentence it has to match on.
    #[test]
    fn fetching_an_import_over_http_is_refused_with_a_code() {
        let result = tauri::async_runtime::block_on(dl_fetch_text("http://example.test/a".into()));
        let response = serde_json::to_value(&result).expect("the answer serialises");
        let text = response["error"].as_str().expect("an error string");
        let error = UiError::parse(text).expect("a UiError, not plain text");
        assert_eq!(error.code, codes::FETCH_HTTPS_ONLY);
        assert_eq!(error.fallback, "Import URLs must be https.");
    }

    /// The client applies the same rule to the address a redirect names.
    #[test]
    fn an_import_is_fetched_over_https_only() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        listener.set_nonblocking(true).expect("nonblocking");
        let port = listener.local_addr().expect("addr").port();
        let client = https_client().expect("a client");
        let url = format!("http://127.0.0.1:{port}/");
        let error = tauri::async_runtime::block_on(async { client.get(url).send().await })
            .expect_err("an http address is refused");
        assert!(refused_as_insecure(&error), "{error:?}");
        assert!(listener.accept().is_err(), "nothing was sent to it");
    }

    #[test]
    fn a_failure_on_an_https_address_is_not_called_insecure() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        drop(listener);
        let client = https_client().expect("a client");
        let url = format!("https://127.0.0.1:{port}/");
        let error = tauri::async_runtime::block_on(async { client.get(url).send().await })
            .expect_err("nothing listens there");
        assert!(!refused_as_insecure(&error), "{error:?}");
    }

    #[test]
    fn cancel_registers_signals_and_unregisters() {
        let op = "dl-test-op-1";
        let (flag, child) = register_cancel(op);
        assert!(!flag.load(Ordering::Relaxed));

        // dl_cancel trips the flag (and would kill a child if present).
        dl_cancel(op.to_string());
        assert!(flag.load(Ordering::Relaxed), "flag set by dl_cancel");
        assert!(child.lock().unwrap().is_none(), "no child for a reqwest op");

        unregister_cancel(op);
        assert!(
            cancel_registry().lock().unwrap().get(op).is_none(),
            "entry removed after unregister"
        );
    }

    #[cfg(unix)]
    #[test]
    fn only_entries_the_archive_marked_executable_are_picked_up() {
        assert_eq!(
            archived_exec_bits(UNIX_EXTENSION | (0o755 << 16)),
            Some(0o111)
        );
        assert_eq!(archived_exec_bits(UNIX_EXTENSION | (0o644 << 16)), None);
        // Written on Windows: an attribute word with no mode in it at all. The
        // 0o755 pattern in the top bits is meaningless without the extension bit.
        assert_eq!(archived_exec_bits(0x20), None);
        assert_eq!(archived_exec_bits(0o755 << 16), None);
    }

    /// The engine ships `spring` and its own `pr-downloader` marked executable.
    /// They have to come out of the archive that way or nothing can run them
    /// (issue #1013).
    #[cfg(unix)]
    #[test]
    fn extracting_an_engine_keeps_its_binaries_runnable() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let archive = dir.path().join("engine.7z");

        let entry = |w: &mut sevenz_rust2::ArchiveWriter<std::fs::File>, name: &str, mode: u32| {
            let mut e = sevenz_rust2::ArchiveEntry::new_file(name);
            e.has_windows_attributes = true;
            e.windows_attributes = UNIX_EXTENSION | (mode << 16);
            w.push_archive_entry(e, Some(&b"content"[..])).unwrap();
        };
        let mut writer = sevenz_rust2::ArchiveWriter::create(&archive).unwrap();
        entry(&mut writer, "spring", 0o755);
        entry(&mut writer, "springsettings.cfg", 0o644);
        writer.finish().unwrap();

        let dest = dir.path().join("2026.07.04");
        sevenz_rust2::decompress_file(&archive, &dest).unwrap();
        let mode = |name: &str| {
            std::fs::metadata(dest.join(name))
                .unwrap()
                .permissions()
                .mode()
                & 0o777
        };
        assert_eq!(
            mode("spring") & 0o111,
            0,
            "sevenz-rust2 still drops modes - if it stopped, restore_exec_bits can go"
        );

        restore_exec_bits(&archive, &dest);
        assert_eq!(mode("spring") & 0o111, 0o111, "the engine can be run");
        assert_eq!(
            mode("springsettings.cfg") & 0o111,
            0,
            "a data file is left as it was"
        );
    }

    #[test]
    fn cancel_unknown_op_is_noop() {
        // Must not panic or insert anything for an id that was never registered.
        dl_cancel("never-registered".to_string());
        assert!(cancel_registry()
            .lock()
            .unwrap()
            .get("never-registered")
            .is_none());
    }

    /// Can `dl_cancel` reach this flag? Asked by identity rather than by counting
    /// the registry, so entries other tests hold at the same moment cannot change
    /// the answer (issue #1103).
    fn reachable_from_registry(flag: &Arc<AtomicBool>) -> bool {
        cancel_registry()
            .lock()
            .unwrap()
            .values()
            .any(|h| Arc::ptr_eq(&h.flag, flag))
    }

    #[test]
    fn no_op_id_yields_unregistered_slots() {
        let (flag, _child) = cancel_slots(&None);
        // Standalone slots are not in the registry, so dl_cancel can't reach them.
        assert!(!reachable_from_registry(&flag));
        assert!(!flag.load(Ordering::Relaxed));

        // The same question of a slot that did supply an id, so the check above is
        // answering "not registered" rather than "never finds anything".
        let op = "dl-test-op-2";
        let (registered, _child) = cancel_slots(&Some(op.to_string()));
        assert!(reachable_from_registry(&registered));
        unregister_cancel(op);
    }
}

/// Carrying engine settings across an upgrade (issues #932 and #948).
#[cfg(test)]
mod engine_settings_tests {
    use super::*;
    use std::path::Path;

    /// An installed engine: whatever `springsettings.cfg` it has, the base
    /// content directory a release brings, and the `LuaUI/Config` a release
    /// ships holding only its README, so the fixture is the real shape.
    fn engine(root: &Path, version: &str, settings: &str) -> std::path::PathBuf {
        let dir = root.join(version);
        std::fs::create_dir_all(dir.join("base")).expect("mkdir");
        std::fs::create_dir_all(dir.join(ENGINE_WIDGET_CONFIG)).expect("mkdir");
        std::fs::write(
            dir.join(ENGINE_WIDGET_CONFIG).join("README.txt"),
            "widget config goes here\n",
        )
        .expect("write");
        std::fs::write(dir.join(ENGINE_SETTINGS), settings).expect("write");
        dir
    }

    /// The upgrade the issue describes: the player's settings follow them into
    /// the new version instead of being left behind under the old one.
    #[test]
    fn an_upgrade_carries_the_settings_forward() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "Fullscreen = 0\n");
        // What the archive extracts: an empty file, there to trip Portable Mode.
        let new = engine(root.path(), "2026.07.4", "");

        let from = carry_engine_file(root.path(), &new, ENGINE_SETTINGS).expect("carried");

        assert_eq!(from, old.join(ENGINE_SETTINGS));
        assert_eq!(
            std::fs::read_to_string(new.join(ENGINE_SETTINGS)).expect("read"),
            "Fullscreen = 0\n"
        );
    }

    /// Re-installing over a version the player has already run leaves that
    /// version's own settings alone, rather than pulling an older set over them.
    #[test]
    fn a_reinstall_keeps_the_settings_already_there() {
        let root = tempfile::tempdir().expect("tempdir");
        engine(root.path(), "2026.01.1", "Fullscreen = 0\n");
        let same = engine(root.path(), "2026.07.4", "Fullscreen = 1\n");

        assert!(carry_engine_file(root.path(), &same, ENGINE_SETTINGS).is_none());
        assert_eq!(
            std::fs::read_to_string(same.join(ENGINE_SETTINGS)).expect("read"),
            "Fullscreen = 1\n"
        );
    }

    /// With several versions installed, the one the player was last running wins.
    #[test]
    fn the_most_recently_written_settings_win() {
        let root = tempfile::tempdir().expect("tempdir");
        let stale = engine(root.path(), "2026.01.1", "Fullscreen = 0\n");
        let recent = engine(root.path(), "2026.05.2", "Fullscreen = 2\n");
        let new = engine(root.path(), "2026.07.4", "");
        // mtime resolution is coarser than the gap between two writes above.
        let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options()
            .write(true)
            .open(stale.join(ENGINE_SETTINGS))
            .expect("open")
            .set_modified(hour_ago)
            .expect("set mtime");

        let from = carry_engine_file(root.path(), &new, ENGINE_SETTINGS).expect("carried");

        assert_eq!(from, recent.join(ENGINE_SETTINGS));
    }

    /// A springfiles install nests versions under a platform folder, and those
    /// settings are the player's too.
    #[test]
    fn a_nested_engine_directory_is_a_source() {
        let root = tempfile::tempdir().expect("tempdir");
        let nested = root.path().join("macos_arm64");
        let old = engine(&nested, "2026.01.1", "Fullscreen = 0\n");
        let new = engine(root.path(), "2026.07.4", "");

        let from = carry_engine_file(root.path(), &new, ENGINE_SETTINGS).expect("carried");

        assert_eq!(from, old.join(ENGINE_SETTINGS));
    }

    /// A first install has nothing to carry, and must not be reported as a
    /// failure.
    #[test]
    fn a_first_install_carries_nothing() {
        let root = tempfile::tempdir().expect("tempdir");
        let new = engine(root.path(), "2026.07.4", "");

        assert!(carry_engine_file(root.path(), &new, ENGINE_SETTINGS).is_none());
        assert_eq!(
            std::fs::read_to_string(new.join(ENGINE_SETTINGS)).expect("read"),
            ""
        );
    }

    /// Write one of the player's widget-config files into an engine directory.
    fn widget_config(dir: &Path, name: &str, body: &str) -> std::path::PathBuf {
        let file = dir.join(ENGINE_WIDGET_CONFIG).join(name);
        std::fs::write(&file, body).expect("write");
        file
    }

    /// The names are the engine's, not ours: it reads `uikeys.txt` by that name
    /// and its widget handler writes `LuaUI/Config/<game>.lua`. Carrying a file
    /// under any other name would carry nothing the engine goes on to read.
    #[test]
    fn the_names_are_the_ones_the_engine_uses() {
        assert_eq!(ENGINE_SETTINGS, "springsettings.cfg");
        assert_eq!(ENGINE_KEYBINDS, "uikeys.txt");
        assert_eq!(ENGINE_WIDGET_CONFIG, "LuaUI/Config");
    }

    /// Keybinds are the same loss as the settings were: the archive ships none,
    /// so a fresh install starts on the engine's defaults with the player's file
    /// stranded under the version they upgraded from.
    #[test]
    fn an_upgrade_carries_the_keybinds_forward() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "");
        std::fs::write(old.join("uikeys.txt"), "bind q areaattack\n").expect("write");
        let new = engine(root.path(), "2026.07.4", "");

        let from = carry_engine_file(root.path(), &new, ENGINE_KEYBINDS).expect("carried");

        assert_eq!(from, old.join("uikeys.txt"));
        assert_eq!(
            std::fs::read_to_string(new.join("uikeys.txt")).expect("read"),
            "bind q areaattack\n"
        );
    }

    /// Which widgets are on, and how each is set up, is the player's too. The
    /// README the release ships is left as it is rather than pulled over.
    #[test]
    fn an_upgrade_carries_the_widget_config_forward() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "");
        widget_config(&old, "BA.lua", "return { order = {} }\n");
        widget_config(&old, "README.txt", "a different README\n");
        let new = engine(root.path(), "2026.07.4", "");

        let from = carry_widget_config(root.path(), &new).expect("carried");

        assert_eq!(from, old.join(ENGINE_WIDGET_CONFIG));
        assert_eq!(
            std::fs::read_to_string(new.join("LuaUI/Config").join("BA.lua")).expect("read"),
            "return { order = {} }\n"
        );
        assert_eq!(
            std::fs::read_to_string(new.join("LuaUI/Config").join("README.txt")).expect("read"),
            "widget config goes here\n"
        );
    }

    /// A donor holding only the README the release ships has nothing to give, so
    /// an older one that does is used instead.
    #[test]
    fn a_donor_with_only_the_shipped_readme_is_passed_over() {
        let root = tempfile::tempdir().expect("tempdir");
        let real = engine(root.path(), "2026.01.1", "");
        widget_config(&real, "BA.lua", "return { order = {} }\n");
        // Installed later, run never: it has only what the archive extracted.
        engine(root.path(), "2026.05.2", "");
        let new = engine(root.path(), "2026.07.4", "");

        let from = carry_widget_config(root.path(), &new).expect("carried");

        assert_eq!(from, real.join(ENGINE_WIDGET_CONFIG));
    }

    /// Re-installing over a version the player has run leaves its widget config
    /// alone rather than mixing an older set into it.
    #[test]
    fn a_reinstall_keeps_the_widget_config_already_there() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "");
        widget_config(&old, "BA.lua", "return { order = {} }\n");
        let same = engine(root.path(), "2026.07.4", "");
        widget_config(&same, "BA.lua", "return { order = { Chili = 1 } }\n");

        assert!(carry_widget_config(root.path(), &same).is_none());
        assert_eq!(
            std::fs::read_to_string(same.join("LuaUI/Config").join("BA.lua")).expect("read"),
            "return { order = { Chili = 1 } }\n"
        );
    }

    /// A game that keeps its widget config in a folder of its own is carried
    /// whole, not flattened or skipped.
    #[test]
    fn a_widget_config_subdirectory_is_carried_whole() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "");
        let nested = old.join(ENGINE_WIDGET_CONFIG).join("BAR").join("layouts");
        std::fs::create_dir_all(&nested).expect("mkdir");
        std::fs::write(nested.join("default.lua"), "return {}\n").expect("write");
        let new = engine(root.path(), "2026.07.4", "");

        carry_widget_config(root.path(), &new).expect("carried");

        assert_eq!(
            std::fs::read_to_string(
                new.join(ENGINE_WIDGET_CONFIG)
                    .join("BAR/layouts/default.lua")
            )
            .expect("read"),
            "return {}\n"
        );
    }

    /// The install path carries all three together, so an upgrade keeps the
    /// whole of what the player set rather than one file of it.
    #[test]
    fn an_install_carries_every_config_file() {
        let root = tempfile::tempdir().expect("tempdir");
        let old = engine(root.path(), "2026.01.1", "Fullscreen = 0\n");
        std::fs::write(old.join("uikeys.txt"), "bind q areaattack\n").expect("write");
        widget_config(&old, "BA.lua", "return { order = {} }\n");
        let new = engine(root.path(), "2026.07.4", "");

        carry_engine_config(root.path(), &new);

        assert_eq!(
            std::fs::read_to_string(new.join(ENGINE_SETTINGS)).expect("read"),
            "Fullscreen = 0\n"
        );
        assert_eq!(
            std::fs::read_to_string(new.join("uikeys.txt")).expect("read"),
            "bind q areaattack\n"
        );
        assert_eq!(
            std::fs::read_to_string(new.join("LuaUI/Config").join("BA.lua")).expect("read"),
            "return { order = {} }\n"
        );
    }
}

/// Clearing up after a springfiles engine install (issue #967).
#[cfg(test)]
mod engine_sweep_tests {
    use super::*;
    use std::path::Path;

    /// What pr-downloader leaves in `engine/` after installing one build,
    /// measured on a real run against a scratch write path: the archive it
    /// fetched, the md5 file it wrote beside it, and the extracted engine under
    /// `<platform>/<version>/`.
    fn install(engine_root: &Path, archive: &str) {
        std::fs::write(engine_root.join(archive), vec![0u8; 64]).expect("write");
        std::fs::write(engine_root.join(format!("{archive}.md5.gz")), b"hash").expect("write");
        let extracted = engine_root.join("macos_arm64").join("105.1.1-1757");
        std::fs::create_dir_all(&extracted).expect("mkdir");
        std::fs::write(extracted.join("spring"), b"engine").expect("write");
    }

    #[test]
    fn an_install_leaves_no_archive_behind() {
        let root = tempfile::tempdir().expect("tempdir");
        let engine_root = root.path().join("engine");
        std::fs::create_dir_all(&engine_root).expect("mkdir");

        let before = loose_file_names(&engine_root);
        install(
            &engine_root,
            "spring_bar_.BAR105.105.1.1-1757_windows-64-minimal-portable.7z",
        );
        sweep_engine_downloads(&engine_root, &before);

        assert!(
            loose_file_names(&engine_root).is_empty(),
            "left {:?}",
            loose_file_names(&engine_root)
        );
        // The extracted engine is what the install was for.
        assert!(engine_root
            .join("macos_arm64")
            .join("105.1.1-1757")
            .join("spring")
            .is_file());
    }

    /// A file that was already there is not this install's to delete.
    #[test]
    fn a_file_that_was_already_there_is_left_alone() {
        let root = tempfile::tempdir().expect("tempdir");
        let engine_root = root.path().join("engine");
        std::fs::create_dir_all(&engine_root).expect("mkdir");
        std::fs::write(engine_root.join("someone-elses.7z"), b"not mine").expect("write");

        let before = loose_file_names(&engine_root);
        install(&engine_root, "spring_105.7z");
        sweep_engine_downloads(&engine_root, &before);

        assert_eq!(
            std::fs::read_to_string(engine_root.join("someone-elses.7z")).expect("read"),
            "not mine"
        );
        assert!(!engine_root.join("spring_105.7z").exists());
    }
}

#[cfg(test)]
mod channel_reuse_tests {
    use super::progress::DownloadProgress;
    use std::str::FromStr;
    use std::sync::{Arc, Mutex};
    use tauri::ipc::{Channel, JavaScriptChannelId};
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::WebviewWindowBuilder;

    /// Every message a progress channel sent, as `(channel id, message index)`.
    ///
    /// The index is Tauri's ordering number, and the receiving `Channel` in
    /// `@tauri-apps/api` only hands a message to `onmessage` when its index is
    /// the next one it is waiting for. Anything lower is filed away and never
    /// read again, so an index that goes backwards is progress the bar never
    /// sees.
    type Sends = Arc<Mutex<Vec<(u32, usize)>>>;

    fn sample(bytes: u64) -> DownloadProgress {
        DownloadProgress {
            phase: "downloading".into(),
            downloaded_bytes: bytes,
            total_bytes: Some(1000),
            percent: super::progress::percent(bytes, Some(1000)),
            bytes_per_sec: None,
        }
    }

    /// What Tauri does with one JavaScript channel handed to two commands.
    ///
    /// A command taking a `Channel<T>` argument does not get the frontend's
    /// channel object. It gets a fresh Rust `Channel` built from the id the
    /// frontend serialised, and that Rust channel carries its own message
    /// counter starting at zero. The frontend's counter, meanwhile, only ever
    /// goes up for the life of the `Channel` object.
    ///
    /// So a second command handed the same channel numbers its first message 0
    /// while the frontend is waiting for message 40, and every sample it sends
    /// is filed under an index already used and never delivered. That is what
    /// froze a joiner's game download bar at 4 percent while the download itself
    /// carried on to the end and its completion notification fired (issue
    /// #2861): the first source failed partway, and the source that succeeded
    /// streamed into a channel nothing was listening to any more.
    #[test]
    fn a_second_command_on_one_channel_restarts_the_message_index() {
        let sends: Sends = Default::default();
        let captured = sends.clone();
        let app = mock_builder()
            .channel_interceptor(move |_webview, callback, index, _body| {
                captured.lock().unwrap().push((callback.0, index));
                true
            })
            .build(mock_context(noop_assets()))
            .expect("an app on the mock runtime");
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("a window to own the channel");

        // One frontend channel, as `@tauri-apps/api` serialises it.
        let id = JavaScriptChannelId::from_str("__CHANNEL__:7").expect("a channel id");

        // The first source: two samples, then the command returns and its
        // channel is dropped.
        {
            let ch: Channel<DownloadProgress> = id.channel_on(webview.as_ref().clone());
            ch.send(sample(100)).expect("sent");
            ch.send(sample(200)).expect("sent");
        }
        // The next source, handed the very same frontend channel.
        {
            let ch: Channel<DownloadProgress> = id.channel_on(webview.as_ref().clone());
            ch.send(sample(300)).expect("sent");
        }

        assert_eq!(
            *sends.lock().unwrap(),
            vec![(7, 0), (7, 1), (7, 0)],
            "the second command numbers its first sample 0 again, so the frontend drops it"
        );
    }
}

#[cfg(test)]
mod local_rapid_tests {
    use super::local_release_md5s;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;
    use std::path::Path;

    /// Rapid writes `<dataDir>/rapid/<host>/<repo>/versions.gz`, and the master
    /// package index sits one level shallower at
    /// `<dataDir>/rapid/<host>/versions.gz`, so both depths have to be found.
    fn write_versions(dir: &Path, body: &str) {
        std::fs::create_dir_all(dir).unwrap();
        let f = std::fs::File::create(dir.join("versions.gz")).unwrap();
        let mut gz = GzEncoder::new(f, Compression::default());
        gz.write_all(body.as_bytes()).unwrap();
        gz.finish().unwrap();
    }

    #[test]
    fn reads_named_tags_from_every_repo_at_either_depth() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write_versions(
            &root.join("rapid/repos.springrts.com/ba"),
            "ba:git:001edc3f,cc956b08,,Balanced Annihilation test-7183-001edc3\n\
             ba:stable,1df3ea46,,Balanced Annihilation V15.9.8\n",
        );
        write_versions(
            &root.join("rapid/packages.springrts.com"),
            "pkg:stable,9999abcd,,Some Package\n",
        );

        let mut found = local_release_md5s(root);
        found.sort();
        assert_eq!(found, vec!["1df3ea46".to_string(), "9999abcd".to_string()]);
    }

    #[test]
    fn a_repo_of_nothing_but_commits_contributes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        write_versions(
            &tmp.path().join("rapid/repos.springrts.com/ba"),
            "ba:git:aaa,1111,,One\nba:git:bbb,2222,,Two\n",
        );
        assert!(local_release_md5s(tmp.path()).is_empty());
    }

    /// A machine with no pool is not a failure. It just has no rapid installs
    /// for the rule to judge.
    #[test]
    fn a_data_dir_with_no_rapid_folder_answers_with_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(local_release_md5s(tmp.path()).is_empty());
    }
}

/// Whether `download_to` can ever see a body that ends short of its declared
/// `Content-Length` without an error (issue #2878). Answered against a real
/// local server that closes the connection early, not by feeding a short body
/// to the arithmetic and checking the arithmetic.
#[cfg(test)]
mod download_to_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    /// An HTTP/1.1 server that answers `GET /short.bin` with a `Content-Length`
    /// of `total` bytes but writes only `sent` of them before closing the
    /// connection, and stops after that one answer. Returns the URL to hit it at
    /// and a count of the requests it answered.
    ///
    /// Anything else is let go without an answer and the server keeps accepting.
    /// Other programs on a developer machine probe new local ports with a
    /// `GET /`, and a server that took the first connection as the request would
    /// answer the probe, leaving the real request to a closed port.
    fn truncating_server(total: usize, sent: usize) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
        let port = listener.local_addr().expect("local addr").port();
        let answered = Arc::new(AtomicUsize::new(0));
        let counted = answered.clone();
        std::thread::spawn(move || {
            while let Ok((mut sock, _)) = listener.accept() {
                // Drain the request headers first, so writing the response can't
                // race the client still sending its GET.
                let mut buf = Vec::new();
                let mut chunk = [0u8; 512];
                // The bytes are checked as they arrive, so a TLS `ClientHello`
                // that waits for a reply is let go at once and does not hold up
                // the request behind it.
                const REQUEST: &[u8] = b"GET /short.bin ";
                let ours = loop {
                    match sock.read(&mut chunk) {
                        Ok(0) | Err(_) => break false,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                    let seen = buf.len().min(REQUEST.len());
                    if buf[..seen] != REQUEST[..seen] {
                        break false;
                    }
                    if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        break true;
                    }
                };
                if !ours {
                    continue;
                }
                // Before the answer, so a finished download has been counted.
                counted.fetch_add(1, Ordering::SeqCst);
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {total}\r\nConnection: close\r\n\r\n"
                );
                let _ = sock.write_all(header.as_bytes());
                let _ = sock.write_all(&vec![b'a'; sent]);
                let _ = sock.flush();
                // Dropping `sock` here closes the connection with `total - sent`
                // bytes still outstanding against the declared length.
                return;
            }
        });
        (format!("http://127.0.0.1:{port}/short.bin"), answered)
    }

    /// Send `request` and read until the server lets go.
    fn ask(url: &str, request: &[u8]) -> Vec<u8> {
        let address = url
            .strip_prefix("http://")
            .and_then(|rest| rest.split('/').next())
            .expect("an http url");
        let mut sock = std::net::TcpStream::connect(address).expect("connect");
        sock.write_all(request).expect("send");
        let mut answer = Vec::new();
        let _ = sock.read_to_end(&mut answer);
        answer
    }

    /// A probe that arrives first must not use up the server's one answer.
    #[test]
    fn a_stray_request_does_not_use_up_the_truncating_server() {
        let (url, answered) = truncating_server(1000, 500);

        let stray = ask(&url, b"GET / HTTP/1.1\r\nhost: localhost\r\n\r\n");
        assert!(stray.is_empty(), "a stray GET was answered");
        assert_eq!(answered.load(Ordering::SeqCst), 0);

        // A TLS probe sends a `ClientHello` and waits for a reply, so it is
        // still open when the real request arrives.
        let address = url
            .strip_prefix("http://")
            .and_then(|rest| rest.split('/').next())
            .expect("an http url");
        let mut probe = std::net::TcpStream::connect(address).expect("connect");
        probe
            .write_all(&[0x16, 0x03, 0x01, 0x05, 0xc8, 0x01])
            .expect("send");

        let real = ask(&url, b"GET /short.bin HTTP/1.1\r\nhost: localhost\r\n\r\n");
        assert!(real.starts_with(b"HTTP/1.1 200"));
        assert_eq!(answered.load(Ordering::SeqCst), 1);
    }

    /// With this client (HTTP/1.1 only, see the doc comment on `download_to`)
    /// a body that ends before its declared `Content-Length` never reaches the
    /// success path: hyper's decoder turns the early close into an error, and
    /// `download_to` removes the partial file before returning it.
    #[test]
    fn a_body_that_ends_short_of_its_content_length_errors_and_cleans_up() {
        let (url, answered) = truncating_server(1000, 500);
        let tmp = tempfile::tempdir().expect("tempdir");
        let dest_dir = tmp.path().join("dest");
        std::fs::create_dir(&dest_dir).expect("the folder");
        std::fs::write(dest_dir.join("short.bin"), "kept").expect("an older file");
        let on_progress: Channel<DownloadProgress> = Channel::new(|_| Ok(()));
        let cancel = Arc::new(AtomicBool::new(false));

        let result = tauri::async_runtime::block_on(download_to(
            &url,
            dest_dir.to_str().expect("utf8 path"),
            "short.bin",
            &on_progress,
            &cancel,
            None,
        ));

        assert_eq!(
            answered.load(Ordering::SeqCst),
            1,
            "the server never saw a request for the file"
        );
        assert!(
            result.is_err(),
            "a short length-delimited body should surface as an error, not a success"
        );
        assert_eq!(
            std::fs::read_to_string(dest_dir.join("short.bin")).expect("read"),
            "kept",
            "the older file stays as it was"
        );
        assert_eq!(
            std::fs::read_dir(&dest_dir).expect("list").count(),
            1,
            "download_to should not leave a truncated file behind"
        );
    }
}

/// The SHA-256 check in `download_to`, against a real local server that serves
/// one fixed body, so the bytes hashed are the ones that crossed the socket.
#[cfg(test)]
mod hash_check_tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::AtomicUsize;

    const BODY: &[u8] = b"a game archive, more or less";

    /// Answers every `GET /game.sdz` with `BODY`, and lets go of anything else.
    /// Returns the URL and a count of the files it served.
    fn serving_server() -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
        let port = listener.local_addr().expect("local addr").port();
        let served = Arc::new(AtomicUsize::new(0));
        let counted = served.clone();
        std::thread::spawn(move || {
            while let Ok((mut sock, _)) = listener.accept() {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 512];
                const REQUEST: &[u8] = b"GET /game.sdz ";
                let ours = loop {
                    match sock.read(&mut chunk) {
                        Ok(0) | Err(_) => break false,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                    let seen = buf.len().min(REQUEST.len());
                    if buf[..seen] != REQUEST[..seen] {
                        break false;
                    }
                    if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        break true;
                    }
                };
                if !ours {
                    continue;
                }
                // Before the answer, so a finished download has been counted.
                counted.fetch_add(1, Ordering::SeqCst);
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    BODY.len()
                );
                let _ = sock.write_all(header.as_bytes());
                let _ = sock.write_all(BODY);
                let _ = sock.flush();
            }
        });
        (format!("http://127.0.0.1:{port}/game.sdz"), served)
    }

    fn body_hash() -> String {
        hex_lower(&Sha256::digest(BODY))
    }

    fn fetch(url: &str, dir: &std::path::Path, sha256: Option<&str>) -> Result<String, String> {
        let on_progress: Channel<DownloadProgress> = Channel::new(|_| Ok(()));
        let cancel = Arc::new(AtomicBool::new(false));
        tauri::async_runtime::block_on(download_to(
            url,
            dir.to_str().expect("utf8 path"),
            "game.sdz",
            &on_progress,
            &cancel,
            sha256,
        ))
    }

    #[test]
    fn a_matching_hash_keeps_the_file() {
        let (url, served) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");

        let path = fetch(&url, tmp.path(), Some(&body_hash())).expect("download");

        assert_eq!(served.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read(path).expect("read"), BODY);
    }

    #[test]
    fn a_hash_in_capitals_still_matches() {
        let (url, _) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");

        fetch(&url, tmp.path(), Some(&body_hash().to_uppercase())).expect("download");

        assert!(tmp.path().join("game.sdz").exists());
    }

    #[test]
    fn a_different_hash_deletes_the_file_and_names_both_hashes() {
        let (url, served) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        let wrong = "0".repeat(64);

        let err = fetch(&url, tmp.path(), Some(&wrong)).expect_err("a mismatch must fail");

        assert_eq!(served.load(Ordering::SeqCst), 1, "the file was fetched");
        assert!(err.starts_with(HASH_MISMATCH_MSG), "{err}");
        assert!(err.contains(&wrong) && err.contains(&body_hash()), "{err}");
        assert!(
            !tmp.path().join("game.sdz").exists(),
            "a mismatching file was left in the folder"
        );
    }

    /// The names in `dir`, hidden ones too.
    fn names_in(dir: &std::path::Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .expect("list")
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn a_failed_download_leaves_the_file_that_was_there() {
        let (url, served) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        let file = tmp.path().join("game.sdz");
        std::fs::write(&file, "kept").expect("an older file");

        fetch(&url, tmp.path(), Some(&"0".repeat(64))).expect_err("a mismatch must fail");
        assert_eq!(served.load(Ordering::SeqCst), 1);
        assert_eq!(std::fs::read_to_string(&file).expect("read"), "kept");

        let cancelled = tauri::async_runtime::block_on(download_to(
            &url,
            tmp.path().to_str().expect("utf8 path"),
            "game.sdz",
            &Channel::new(|_| Ok(())),
            &Arc::new(AtomicBool::new(true)),
            None,
        ));
        assert_eq!(cancelled.expect_err("must stop"), CANCELLED_MSG);
        assert_eq!(std::fs::read_to_string(&file).expect("read"), "kept");
        assert_eq!(names_in(tmp.path()), ["game.sdz"]);
    }

    #[test]
    fn a_whole_download_takes_the_place_of_an_older_file() {
        let (url, _) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        std::fs::write(tmp.path().join("game.sdz"), "older").expect("an older file");

        let path = fetch(&url, tmp.path(), Some(&body_hash())).expect("download");

        assert_eq!(std::fs::read(path).expect("read"), BODY);
        assert_eq!(names_in(tmp.path()), ["game.sdz"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_download_writes_through_no_link() {
        let (url, _) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        let elsewhere = tmp.path().join("elsewhere");
        std::fs::write(&elsewhere, "kept").expect("a file elsewhere");
        let games = tmp.path().join("games");
        std::fs::create_dir(&games).expect("the folder");
        for name in [".game.sdz.part", "game.sdz"] {
            std::os::unix::fs::symlink(&elsewhere, games.join(name)).expect("a link");
        }

        let path = fetch(&url, &games, None).expect("download");

        assert_eq!(std::fs::read(path).expect("read"), BODY);
        assert_eq!(std::fs::read_to_string(&elsewhere).expect("read"), "kept");
        assert!(games.join(".game.sdz.part").is_symlink());
    }

    /// Answers every `GET /game.sdz` with the first half of `BODY`, and with the
    /// rest once the sender it returns is dropped.
    fn waiting_server() -> (String, std::sync::mpsc::Sender<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
        let port = listener.local_addr().expect("local addr").port();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let wait = Arc::new(Mutex::new(wait));
        std::thread::spawn(move || {
            while let Ok((mut sock, _)) = listener.accept() {
                let wait = wait.clone();
                std::thread::spawn(move || {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 512];
                    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut chunk) {
                            Ok(0) | Err(_) => return,
                            Ok(n) => buf.extend_from_slice(&chunk[..n]),
                        }
                    }
                    if !buf.starts_with(b"GET /game.sdz ") {
                        return;
                    }
                    let (first, rest) = BODY.split_at(BODY.len() / 2);
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        BODY.len()
                    );
                    let _ = sock.write_all(header.as_bytes());
                    let _ = sock.write_all(first);
                    let _ = sock.flush();
                    let _ = wait.lock().expect("the wait").recv();
                    let _ = sock.write_all(rest);
                });
            }
        });
        (format!("http://127.0.0.1:{port}/game.sdz"), go)
    }

    #[test]
    fn a_cancelled_download_leaves_another_of_the_same_name_alone() {
        let (url, go) = waiting_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        let first = {
            let (url, dir) = (url.clone(), tmp.path().to_path_buf());
            std::thread::spawn(move || fetch(&url, &dir, Some(&body_hash())))
        };
        // Until the first has its half on disk.
        let started = std::time::Instant::now();
        let half = (BODY.len() / 2) as u64;
        while !std::fs::read_dir(tmp.path())
            .expect("list")
            .flatten()
            .any(|e| e.metadata().is_ok_and(|m| m.len() == half))
        {
            assert!(started.elapsed().as_secs() < 10, "the first never started");
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        let second = tauri::async_runtime::block_on(download_to(
            &url,
            tmp.path().to_str().expect("utf8 path"),
            "game.sdz",
            &Channel::new(|_| Ok(())),
            &Arc::new(AtomicBool::new(true)),
            None,
        ));
        assert_eq!(second.expect_err("must stop"), CANCELLED_MSG);
        drop(go);

        let path = first.join().expect("the first").expect("download");
        assert_eq!(std::fs::read(path).expect("read"), BODY);
        assert_eq!(names_in(tmp.path()), ["game.sdz"]);
    }

    #[test]
    fn no_hash_downloads_as_before() {
        let (url, _) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");

        let path = fetch(&url, tmp.path(), None).expect("download");

        assert_eq!(std::fs::read(path).expect("read"), BODY);
    }

    fn save_as(url: &str, dir: &std::path::Path, filename: &str) -> serde_json::Value {
        let answer = tauri::async_runtime::block_on(dl_download_file(
            url.to_string(),
            dir.to_str().expect("utf8 path").to_string(),
            filename.to_string(),
            None,
            None,
            Channel::new(|_| Ok(())),
        ));
        serde_json::to_value(answer).expect("an answer")
    }

    #[test]
    fn a_file_is_saved_only_in_the_folder_it_is_for() {
        let (url, served) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");
        let maps = tmp.path().join("maps");
        std::fs::create_dir(&maps).expect("the folder");
        let beside = tmp.path().join("kept.sdz");
        std::fs::write(&beside, "kept").expect("a file beside it");

        for name in [
            "../kept.sdz",
            "sub/../../kept.sdz",
            "..",
            ".kept.sdz",
            r"..\kept.sdz",
            "NUL.sdz",
            "kept.sdz.",
        ] {
            let answer = save_as(&url, &maps, name);
            assert_eq!(answer["success"], serde_json::json!(false), "{name}");
        }

        assert_eq!(served.load(Ordering::SeqCst), 0);
        assert_eq!(std::fs::read_to_string(&beside).expect("read"), "kept");
        assert_eq!(std::fs::read_dir(&maps).expect("list").count(), 0);

        let answer = save_as(&url, &maps, "Some Map v1.2.sd7");
        assert_eq!(answer["success"], serde_json::json!(true), "{answer}");
        assert!(maps.join("Some Map v1.2.sd7").is_file());
    }

    #[test]
    fn an_engine_is_installed_only_in_a_folder_of_its_own() {
        let tmp = tempfile::tempdir().expect("tempdir");
        // Nothing listens there, so a version that is taken fails later on.
        let install = |version: &str| {
            tauri::async_runtime::block_on(install_recoil_engine(
                version,
                "http://127.0.0.1:1/engine.7z",
                tmp.path().to_str().expect("utf8 path"),
                &Channel::new(|_| Ok(())),
                &Arc::new(AtomicBool::new(false)),
            ))
            .expect_err("nothing is served")
        };
        for version in ["../beside", "a/b", "..", ""] {
            install(version);
            assert_eq!(
                std::fs::read_dir(tmp.path()).expect("list").count(),
                0,
                "{version}"
            );
        }
        for version in [
            "2026.11.13",
            "spring_bar_{BAR105}105.0-430-g2727993",
            "recoil{rel2503-dh}2025.04.04-5-ga7231bc",
            "rmlui-integration-preview-v5",
        ] {
            install(version);
            assert!(
                tmp.path().join("engine").join(version).is_dir(),
                "{version}"
            );
        }
    }

    #[test]
    fn a_malformed_hash_is_refused_before_the_request() {
        let (url, served) = serving_server();
        let tmp = tempfile::tempdir().expect("tempdir");

        let err = fetch(&url, tmp.path(), Some("abc123")).expect_err("must refuse");

        assert!(err.contains("64 hex characters"), "{err}");
        assert_eq!(served.load(Ordering::SeqCst), 0);
        assert!(!tmp.path().join("game.sdz").exists());
    }
}

#[cfg(test)]
mod hub_engine_install_tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Answers every request with `body`, and returns its address.
    fn serving(body: Vec<u8>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind a local port");
        let port = listener.local_addr().expect("local addr").port();
        std::thread::spawn(move || {
            while let Ok((mut sock, _)) = listener.accept() {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 512];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    match sock.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = sock.write_all(header.as_bytes());
                let _ = sock.write_all(&body);
                let _ = sock.flush();
            }
        });
        format!("http://127.0.0.1:{port}/engines/recoil_2026.09.03_arm64-macos.7z")
    }

    fn engine_archive() -> Vec<u8> {
        archive_of(&[("spring", b"engine")])
    }

    /// A 7z holding each `(name, bytes)` as a file.
    fn archive_of(files: &[(&str, &[u8])]) -> Vec<u8> {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("engine.7z");
        let mut writer = sevenz_rust2::ArchiveWriter::create(&path).unwrap();
        for (name, bytes) in files {
            writer
                .push_archive_entry(sevenz_rust2::ArchiveEntry::new_file(name), Some(*bytes))
                .unwrap();
        }
        writer.finish().unwrap();
        std::fs::read(path).unwrap()
    }

    fn install(sources: &[String], sha256: &str, root: &std::path::Path) -> Result<String, String> {
        install_with(sources, sha256, root, false)
    }

    fn install_with(
        sources: &[String],
        sha256: &str,
        root: &std::path::Path,
        cancelled: bool,
    ) -> Result<String, String> {
        let on_progress: Channel<DownloadProgress> = Channel::new(|_| Ok(()));
        let cancel = Arc::new(AtomicBool::new(cancelled));
        tauri::async_runtime::block_on(install_hub_engine(
            "2026.09.03",
            sources,
            sha256,
            "2026-12-01T10:00:00Z",
            root.to_str().expect("utf8 path"),
            &on_progress,
            &cancel,
        ))
    }

    /// Install the first build, as a player who has run it a while would have
    /// it: settings, keybinds, a widget config and a replay of their own.
    fn installed_old_build(root: &std::path::Path) -> std::path::PathBuf {
        let old = archive_of(&[
            ("spring", b"old engine"),
            ("springsettings.cfg", b""),
            ("LuaUI/Config/README.txt", b"old readme"),
        ]);
        let sha = hex_lower(&Sha256::digest(&old));
        let dir = install(&[serving(old)], &sha, root).expect("old build installed");
        let dest = std::path::PathBuf::from(dir);
        std::fs::write(dest.join("springsettings.cfg"), "XResolution = 1920\n").unwrap();
        std::fs::write(dest.join("uikeys.txt"), "bind f1 help\n").unwrap();
        std::fs::write(dest.join("LuaUI/Config/BAR.lua"), "return {}").unwrap();
        std::fs::create_dir_all(dest.join("demos")).unwrap();
        std::fs::write(dest.join("demos/match.sdfz"), "replay").unwrap();
        dest
    }

    #[test]
    fn an_install_records_which_build_it_is() {
        let archive = engine_archive();
        let sha256 = hex_lower(&Sha256::digest(&archive));
        let root = tempfile::tempdir().expect("tempdir");

        let dir = install(&[serving(archive)], &sha256, root.path()).expect("installed");

        let record = hub_engines::read_build_record(std::path::Path::new(&dir)).expect("record");
        assert_eq!(record.sha256, sha256);
        assert_eq!(record.listed_at, "2026-12-01T10:00:00Z");
    }

    #[test]
    fn an_update_replaces_the_engine_and_keeps_the_player_s_files() {
        let root = tempfile::tempdir().expect("tempdir");
        let dest = installed_old_build(root.path());
        let new = archive_of(&[
            ("spring", b"new engine"),
            ("springsettings.cfg", b""),
            ("LuaUI/Config/README.txt", b"new readme"),
        ]);
        let sha = hex_lower(&Sha256::digest(&new));

        install(&[serving(new)], &sha, root.path()).expect("updated");

        assert_eq!(std::fs::read(dest.join("spring")).unwrap(), b"new engine");
        assert_eq!(
            std::fs::read_to_string(dest.join("springsettings.cfg")).unwrap(),
            "XResolution = 1920\n"
        );
        assert_eq!(
            std::fs::read_to_string(dest.join("uikeys.txt")).unwrap(),
            "bind f1 help\n"
        );
        assert_eq!(
            std::fs::read_to_string(dest.join("LuaUI/Config/BAR.lua")).unwrap(),
            "return {}"
        );
        assert_eq!(
            std::fs::read_to_string(dest.join("demos/match.sdfz")).unwrap(),
            "replay"
        );
        assert_eq!(hub_engines::read_build_record(&dest).unwrap().sha256, sha);
        let engine_root = root.path().join("engine");
        let leftovers: Vec<_> = std::fs::read_dir(&engine_root)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .filter(|n| n != "2026.09.03")
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    /// A move that fails partway undoes the ones made before it. A folder the
    /// old build's file cannot be moved out of stands in for a disk error.
    #[cfg(unix)]
    #[test]
    fn a_swap_that_fails_partway_puts_the_old_build_back() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().expect("tempdir");
        let staged = root.path().join("new");
        let dest = root.path().join("old");
        for (dir, text) in [(&staged, "new"), (&dest, "old")] {
            std::fs::create_dir_all(dir.join("lib")).unwrap();
            for name in ["a", "b", "spring", "z"] {
                std::fs::write(dir.join(name), text).unwrap();
            }
            std::fs::write(dir.join("lib/engine.so"), text).unwrap();
        }
        let lib = dest.join("lib");
        std::fs::set_permissions(&lib, std::fs::Permissions::from_mode(0o555)).unwrap();

        let swapped = replace_engine(&staged, &dest, &root.path().join("aside"));
        std::fs::set_permissions(&lib, std::fs::Permissions::from_mode(0o755)).unwrap();

        swapped.unwrap_err();
        for name in ["a", "b", "spring", "z", "lib/engine.so"] {
            assert_eq!(
                std::fs::read_to_string(dest.join(name)).unwrap(),
                "old",
                "{name}"
            );
        }
        assert!(!root.path().join("aside").exists());
    }

    /// The old build, byte for byte, with its record.
    fn snapshot(dest: &std::path::Path) -> (Vec<u8>, String) {
        (
            std::fs::read(dest.join("spring")).unwrap(),
            hub_engines::read_build_record(dest).unwrap().sha256,
        )
    }

    #[test]
    fn a_failed_download_leaves_the_old_build_as_it_was() {
        let root = tempfile::tempdir().expect("tempdir");
        let dest = installed_old_build(root.path());
        let before = snapshot(&dest);
        let sha = hex_lower(&Sha256::digest(b"the new engine"));

        install(&[serving(b"something else".to_vec())], &sha, root.path()).unwrap_err();

        assert_eq!(snapshot(&dest), before);
    }

    #[test]
    fn an_engine_with_a_colon_in_a_name_is_not_extracted() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let archive = tmp.path().join("engine.7z");
        let dest = tmp.path().join("engine");

        std::fs::write(
            &archive,
            archive_of(&[("spring", b"x"), ("base/D:/x", b"x")]),
        )
        .unwrap();
        let refused = extract_engine(&archive, &dest).expect_err("must refuse");
        assert!(refused.contains("base/D:/x"), "{refused}");
        assert!(!dest.exists(), "nothing is written");

        std::fs::write(&archive, archive_of(&[("spring", b"x")])).unwrap();
        extract_engine(&archive, &dest).expect("extract");
        assert!(dest.join("spring").is_file());
    }

    #[test]
    fn a_cancelled_update_leaves_the_old_build_as_it_was() {
        let root = tempfile::tempdir().expect("tempdir");
        let dest = installed_old_build(root.path());
        let before = snapshot(&dest);
        let new = archive_of(&[("spring", b"new engine")]);
        let sha = hex_lower(&Sha256::digest(&new));

        let said = install_with(&[serving(new)], &sha, root.path(), true).unwrap_err();

        assert_eq!(said, CANCELLED_MSG);
        assert_eq!(snapshot(&dest), before);
    }

    #[test]
    fn an_archive_that_will_not_extract_leaves_the_old_build_as_it_was() {
        let root = tempfile::tempdir().expect("tempdir");
        let dest = installed_old_build(root.path());
        let before = snapshot(&dest);
        let broken = b"7z but not really".to_vec();
        let sha = hex_lower(&Sha256::digest(&broken));

        install(&[serving(broken)], &sha, root.path()).unwrap_err();

        assert_eq!(snapshot(&dest), before);
        let engine_root = root.path().join("engine");
        let leftovers: Vec<_> = std::fs::read_dir(&engine_root)
            .unwrap()
            .flatten()
            .map(|e| e.file_name())
            .filter(|n| n != "2026.09.03")
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
    }

    #[test]
    fn a_mirror_with_the_wrong_bytes_is_passed_over_for_the_next() {
        let archive = engine_archive();
        let sha256 = hex_lower(&Sha256::digest(&archive));
        let sources = [serving(b"not the engine".to_vec()), serving(archive)];
        let root = tempfile::tempdir().expect("tempdir");

        let dir = install(&sources, &sha256, root.path()).expect("installed");

        let dest = std::path::Path::new(&dir);
        assert_eq!(dest, root.path().join("engine").join("2026.09.03"));
        assert_eq!(std::fs::read(dest.join("spring")).unwrap(), b"engine");
        assert!(!root
            .path()
            .join("engine")
            .join(".2026.09.03.hub.7z")
            .exists());
    }

    #[test]
    fn no_mirror_delivering_names_what_each_one_did() {
        let sha256 = hex_lower(&Sha256::digest(engine_archive()));
        let sources = [serving(b"one".to_vec()), serving(b"two".to_vec())];
        let root = tempfile::tempdir().expect("tempdir");

        let said = install(&sources, &sha256, root.path()).unwrap_err();

        assert!(
            said.starts_with("No mirror delivered this engine."),
            "{said}"
        );
        assert_eq!(said.matches(HASH_MISMATCH_MSG).count(), 2, "{said}");
    }
}

#[cfg(test)]
mod rapid_dates_tests {
    use super::*;
    use std::io::Write;

    /// The server has a date for package `aaa` and a 404 for anything else.
    #[test]
    fn a_package_without_a_date_is_left_out() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let url = format!("http://{}/byar/", listener.local_addr().expect("address"));
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut buf = [0; 2048];
                let n = stream.read(&mut buf).expect("read");
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let answer = if head.starts_with("HEAD /byar/packages/aaa.sdp ") {
                    "HTTP/1.1 200 OK\r\nLast-Modified: Wed, 30 Dec 2026 14:50:17 GMT\r\nConnection: close\r\n\r\n"
                } else {
                    "HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"
                };
                stream.write_all(answer.as_bytes()).expect("write");
            }
        });
        let client = timed_client().expect("client");
        let dates = tauri::async_runtime::block_on(rapid_dates(
            &client,
            &url,
            &["aaa".to_string(), "bbb".to_string()],
        ));
        server.join().expect("server");
        let expected = HashMap::from([(
            "aaa".to_string(),
            "Wed, 30 Dec 2026 14:50:17 GMT".to_string(),
        )]);
        assert_eq!(dates, expected);
    }
}
