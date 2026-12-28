//! Spawning child processes: no console window on Windows, and a file we can
//! actually run on unix.
//!
//! Coilbox is a GUI-subsystem app, so it owns no console. When it spawns a
//! console-mode child (pr-downloader, the unitsync worker, springmapconvng,
//! uberstress, the engine), Windows allocates a fresh console for that child,
//! which appears as a command prompt flashing open and shut for the lifetime of
//! the run. `CREATE_NO_WINDOW` suppresses it.
//!
//! The flag is per-spawn: nothing about the parent propagates it, so every
//! `Command` needs it set. Rather than leave each plugin to remember an inline
//! `#[cfg(windows)]` block (four of them had it, three spawn sites didn't),
//! build children through [`command`] and the flag comes for free.
//!
//! The unix side is the same idea for a different problem: coilbox unpacks
//! engines from archives whose POSIX modes get dropped on the way out, so
//! [`command`] puts the execute bit back on a file it is about to run.
//!
//! Two things here are about a child's lifetime rather than its console.
//! [`command_that_outlives_us`] is for the one child that must not die with
//! coilbox, and [`is_running`] answers "is that process still there" for a
//! process nobody here spawned, so there is no `Child` to ask.

use std::ffi::{OsStr, OsString};
use std::path::Path;
use std::process::{Child, Command};

/// Suppresses the console Windows would otherwise allocate for a console-mode
/// child of a GUI-subsystem parent.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Asks the kernel to start the child outside whatever job object this process
/// is in, rather than inheriting it.
///
/// It is a request and not a guarantee: `CreateProcess` refuses it with
/// `ERROR_ACCESS_DENIED` unless the job allows breaking away, which is what
/// `JOB_OBJECT_LIMIT_BREAKAWAY_OK` in `src-tauri/src/win_job.rs` is for.
#[cfg(windows)]
const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;

/// `Command::new`, plus `CREATE_NO_WINDOW` on Windows.
///
/// Use this instead of [`std::process::Command::new`] anywhere coilbox spawns a
/// child. Harmless for GUI-subsystem children like the engine, which never get
/// a console either way.
pub fn command<S: AsRef<OsStr>>(program: S) -> Command {
    #[cfg(unix)]
    restore_exec_bit(program.as_ref());
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// [`command`], for a program that belongs to the player's system rather than
/// to coilbox: an engine, demotool, Open Annihilation.
///
/// From an AppImage, coilbox runs with the AppImage's own folders at the front
/// of `LD_LIBRARY_PATH`, `PATH`, `XDG_DATA_DIRS` and a dozen GTK, GIO and
/// GStreamer variables, and with the host's libwayland in `LD_PRELOAD` on
/// Wayland (`src-tauri/src/main.rs`). A child started with that environment
/// loads coilbox's Ubuntu 22.04 libraries in place of the system's. An engine
/// started that way loads seven of them before `main`, where skylobby or the
/// BAR launcher gives it none. This hands the child the environment coilbox
/// was started with instead.
///
/// Our own sidecars keep using [`command`]: they ship inside the AppImage and
/// may need its libraries.
pub fn host_command<S: AsRef<OsStr>>(program: S) -> Command {
    let mut cmd = command(program);
    for (key, value) in host_env_changes() {
        match value {
            Some(v) => cmd.env(key, v),
            None => cmd.env_remove(key),
        };
    }
    cmd
}

/// The system's own command for opening a folder or a link, with no arguments
/// yet: `open`, `explorer` or `xdg-open`. A [`host_command`], so a file manager
/// opened from the AppImage loads the system's libraries.
pub fn system_opener() -> Command {
    host_command(if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(target_os = "windows") {
        "explorer"
    } else {
        "xdg-open"
    })
}

/// Start the child in a process group of its own on unix, so that
/// [`kill_with_group`] can also end what the child starts.
pub fn in_own_group(cmd: &mut Command) -> &mut Command {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd
}

/// Kill `child` and, on unix, everything still in the group [`in_own_group`]
/// gave it, then reap it. On Windows only the child itself is killed.
///
/// Only for a child started with [`in_own_group`]: no other child has a group
/// named after its pid.
pub fn kill_with_group(child: &mut Child) {
    #[cfg(unix)]
    unsafe {
        libc::kill(-(child.id() as libc::pid_t), libc::SIGKILL);
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// The variable `src-tauri/src/main.rs` sets when it re-runs coilbox with the
/// host's libwayland in `LD_PRELOAD`. Its presence means that preload is ours.
pub const WAYLAND_REEXEC_VAR: &str = "COILBOX_WAYLAND_REEXEC";

/// What [`host_command`] changes in this process's environment: a new value, or
/// `None` to remove the variable. Empty outside an AppImage.
///
/// Only Linux has AppImages. Every unix reads the two variables, so that the
/// tests run on a Mac too.
pub fn host_env_changes() -> Vec<(OsString, Option<OsString>)> {
    if !cfg!(unix) || std::env::var_os("APPIMAGE").is_none() {
        return Vec::new();
    }
    let Some(appdir) = std::env::var_os("APPDIR") else {
        return Vec::new();
    };
    appimage_env_changes(Path::new(&appdir), std::env::vars_os())
}

/// The variables that decide which libraries a [`host_command`] child loads, as
/// it gets them, one `NAME=value` line each. For error reports, so a player can
/// show what the engine was started with.
pub fn describe_host_env() -> Vec<String> {
    let changes = host_env_changes();
    let mut lines = vec![format!(
        "AppImage: {}",
        if std::env::var_os("APPIMAGE").is_some() {
            "yes"
        } else {
            "no"
        }
    )];
    for key in [
        "LD_LIBRARY_PATH",
        "LD_PRELOAD",
        "SDL_VIDEODRIVER",
        "XDG_SESSION_TYPE",
    ] {
        let value = match changes.iter().find(|(k, _)| k == key) {
            Some((_, v)) => v.clone(),
            None => std::env::var_os(key),
        };
        let value = value.unwrap_or_else(|| "(unset)".into());
        lines.push(format!("{key}={}", value.to_string_lossy()));
    }
    if !changes.is_empty() {
        let keys: Vec<_> = changes.iter().map(|(k, _)| k.to_string_lossy()).collect();
        lines.push(format!("AppImage paths removed from: {}", keys.join(", ")));
    }
    lines
}

/// How a process ended, in words: "exited with code 1", or "killed by signal 6
/// (SIGABRT)".
pub fn describe_exit(status: &std::process::ExitStatus) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() {
            let name = match signal {
                libc::SIGILL => " (SIGILL)",
                libc::SIGABRT => " (SIGABRT)",
                libc::SIGBUS => " (SIGBUS)",
                libc::SIGFPE => " (SIGFPE)",
                libc::SIGKILL => " (SIGKILL)",
                libc::SIGSEGV => " (SIGSEGV)",
                libc::SIGTERM => " (SIGTERM)",
                _ => "",
            };
            let core = if status.core_dumped() {
                ", core dumped"
            } else {
                ""
            };
            return format!("killed by signal {signal}{name}{core}");
        }
    }
    match status.code() {
        Some(code) => format!("exited with code {code}"),
        None => "ended with no exit code".to_string(),
    }
}

/// `program` and `args` as a line a player can paste into a terminal to run
/// the same thing, each part quoted.
pub fn shell_line<P: AsRef<OsStr>, A: AsRef<OsStr>>(program: P, args: &[A]) -> String {
    std::iter::once(program.as_ref())
        .chain(args.iter().map(AsRef::as_ref))
        .map(|part| format!("'{}'", part.to_string_lossy().replace('\'', r"'\''")))
        .collect::<Vec<_>>()
        .join(" ")
}

/// [`host_env_changes`] for a given `APPDIR` and environment.
///
/// Every list entry inside `appdir` goes, and a variable left with nothing is
/// removed, because the AppImage set it and the system never had it. The
/// `LD_PRELOAD` goes only when coilbox set it, so a player's own preload stays.
fn appimage_env_changes(
    appdir: &Path,
    vars: impl Iterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, Option<OsString>)> {
    // An empty path or the root, which every entry would be inside.
    if appdir.parent().is_none() {
        return Vec::new();
    }
    let vars: Vec<(OsString, OsString)> = vars.collect();
    let preload_is_ours = vars.iter().any(|(k, _)| k == WAYLAND_REEXEC_VAR);
    let mut changes = Vec::new();
    for (key, value) in vars {
        if key == WAYLAND_REEXEC_VAR || (key == "LD_PRELOAD" && preload_is_ours) {
            changes.push((key, None));
            continue;
        }
        // Paths rather than strings, because a value need not be UTF-8.
        let entries: Vec<_> = std::env::split_paths(&value).collect();
        if !entries.iter().any(|e| e.starts_with(appdir)) {
            continue;
        }
        let kept: Vec<_> = entries
            .iter()
            .filter(|e| !e.as_os_str().is_empty() && !e.starts_with(appdir))
            .collect();
        let kept = std::env::join_paths(kept).expect("a split entry holds no separator");
        changes.push((key, (!kept.is_empty()).then_some(kept)));
    }
    changes
}

/// [`command`], for the one child that has to keep running after coilbox has
/// closed.
///
/// Only the relay agent. Everything else coilbox starts is meant to die with
/// it, which is what `src-tauri/src/win_job.rs` arranges and why an orphaned
/// pr-downloader does not sit there holding its own `.exe` open through an
/// installer run.
///
/// The relay agent is the exception because a relayed battle is carried by it:
/// close the window mid-game and every other player is dropped from a game the
/// host carries on playing. That is the failure the sidecar exists to prevent,
/// and on Windows the job object caused it (issue #2033).
///
/// Outside Windows this is [`command`] and nothing more. No job object exists,
/// and `std::process::Child` neither kills nor waits on drop, so a child whose
/// parent exits is simply reparented and carries on.
pub fn command_that_outlives_us<S: AsRef<OsStr>>(program: S) -> Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut cmd = command(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW | CREATE_BREAKAWAY_FROM_JOB);
    }
    cmd
}

/// Asks the kernel to kill the child outright if coilbox dies without a chance
/// to clean up (a crash, `kill -9`, a force quit, `tauri dev` restarting the
/// app).
///
/// Linux only, through `PR_SET_PDEATHSIG`. macOS has no equivalent, so a child
/// started there outlives a coilbox killed outright and has to be found at the
/// next start, which is what [`kill_if_command_line_has`] is for. Windows
/// children die with coilbox through the job object in `src-tauri/src/win_job.rs`.
///
/// The kernel ties the signal to the thread that spawned the child, not the
/// process, so call this only where that thread stays alive for as long as the
/// child does. A thread that waits on its own child does.
pub fn die_with_parent(cmd: &mut Command) -> &mut Command {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::process::CommandExt;
        let parent = std::process::id() as libc::pid_t;
        // Only calls async-signal-safe functions, as `pre_exec` requires.
        unsafe {
            cmd.pre_exec(move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                // The parent may have died between the fork and the call above,
                // in which case no signal is ever sent.
                if libc::getppid() != parent {
                    return Err(std::io::Error::from_raw_os_error(libc::ESRCH));
                }
                Ok(())
            });
        }
    }
    cmd
}

/// Kills this process with SIGKILL as soon as the process that started it
/// exits. Returns at once, leaving a thread to watch.
///
/// For a dev build under `tauri dev`. On a rebuild tauri-cli kills the `cargo
/// run` it started with SIGKILL. Plain cargo has replaced itself with the app
/// by then, so the app dies. A cargo shim that starts cargo as a child, such as
/// mbx, dies alone and leaves the app running under launchd (issue #6105).
/// With this, the app ends the same way whichever cargo started it. Children
/// reading our standard input, such as the unitsync workers, see it close and
/// exit as they would after any SIGKILL.
///
/// Does nothing when the parent is already pid 1, or on platforms other than
/// macOS and Linux.
pub fn die_with_own_parent() {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let parent = unsafe { libc::getppid() };
        if parent <= 1 {
            return;
        }
        let watch = move || {
            if let Err(e) = wait_for_exit(parent) {
                eprintln!("coilbox: cannot watch the parent process {parent}: {e}");
                return;
            }
            unsafe { libc::kill(libc::getpid(), libc::SIGKILL) };
        };
        if let Err(e) = std::thread::Builder::new()
            .name("parent-watch".into())
            .spawn(watch)
        {
            eprintln!("coilbox: cannot watch the parent process {parent}: {e}");
        }
    }
}

/// Lets this process map `allowance` bytes more than it has mapped now, and no
/// more than that. Says whether the limit was set. An allocation past it fails,
/// which ends a process that does not handle it.
///
/// It counts from what is mapped now because a new process on macOS has
/// hundreds of gigabytes of addresses mapped before it does anything, and macOS
/// refuses a limit below that.
pub fn limit_own_memory(allowance: u64) -> bool {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let Some(mapped) = mapped_bytes() else {
            return false;
        };
        let mut limit = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        // SAFETY: `limit` is a valid place for the kernel to write to.
        if unsafe { libc::getrlimit(libc::RLIMIT_AS, &mut limit) } != 0 {
            return false;
        }
        let most = mapped.saturating_add(allowance).min(limit.rlim_max);
        limit.rlim_cur = most;
        limit.rlim_max = most;
        // SAFETY: `limit` is initialised, and the kernel only reads it.
        unsafe { libc::setrlimit(libc::RLIMIT_AS, &limit) == 0 }
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
            SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_PROCESS_MEMORY,
        };
        use windows_sys::Win32::System::Threading::GetCurrentProcess;

        // Windows counts the memory a process has committed, of which a new one
        // has next to none.
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
        info.ProcessMemoryLimit = usize::try_from(allowance).unwrap_or(usize::MAX);
        // SAFETY: `info` outlives the call that reads it and its size is the one
        // given. The job's handle is left open on purpose, so that the job lasts
        // as long as the process.
        unsafe {
            let job = CreateJobObjectW(core::ptr::null(), core::ptr::null());
            !job.is_null()
                && SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    (&raw const info).cast(),
                    size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) != 0
                && AssignProcessToJobObject(job, GetCurrentProcess()) != 0
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = allowance;
        false
    }
}

/// The bytes of address space this process has mapped.
#[cfg(target_os = "macos")]
fn mapped_bytes() -> Option<u64> {
    // SAFETY: the struct is plain numbers, for which zeroes are valid.
    let mut info: libc::mach_task_basic_info = unsafe { std::mem::zeroed() };
    let mut count = libc::MACH_TASK_BASIC_INFO_COUNT;
    // SAFETY: `count` is the size of `info`, so the kernel writes within it.
    #[expect(deprecated, reason = "libc points to a crate coilbox does not have")]
    let answer = unsafe {
        libc::task_info(
            libc::mach_task_self(),
            libc::MACH_TASK_BASIC_INFO,
            (&raw mut info).cast(),
            &mut count,
        )
    };
    (answer == libc::KERN_SUCCESS).then_some(info.virtual_size)
}

/// The bytes of address space this process has mapped.
#[cfg(target_os = "linux")]
fn mapped_bytes() -> Option<u64> {
    let statm = std::fs::read_to_string("/proc/self/statm").ok()?;
    let pages: u64 = statm.split_whitespace().next()?.parse().ok()?;
    // SAFETY: asks for one number and touches no memory of ours.
    let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
    pages.checked_mul(u64::try_from(page).ok()?)
}

/// Blocks until process `pid`, this process's parent, has exited.
#[cfg(target_os = "macos")]
fn wait_for_exit(pid: libc::pid_t) -> std::io::Result<()> {
    let kq = unsafe { libc::kqueue() };
    if kq < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let mut change: libc::kevent = unsafe { std::mem::zeroed() };
    change.ident = pid as libc::uintptr_t;
    change.filter = libc::EVFILT_PROC;
    change.flags = libc::EV_ADD | libc::EV_ONESHOT;
    change.fflags = libc::NOTE_EXIT;
    let mut changes: *const libc::kevent = &change;
    let mut n_changes = 1;
    loop {
        // The parent may have exited before the watch began, and kqueue then
        // refuses the pid. Our parent changes the moment it exits, so ask.
        if unsafe { libc::getppid() } != pid {
            return Ok(());
        }
        let mut event: libc::kevent = unsafe { std::mem::zeroed() };
        let n = unsafe { libc::kevent(kq, changes, n_changes, &mut event, 1, std::ptr::null()) };
        if n < 0 {
            let e = std::io::Error::last_os_error();
            if e.kind() == std::io::ErrorKind::Interrupted {
                // Adding the same watch twice is harmless.
                continue;
            }
            return if unsafe { libc::getppid() } != pid {
                Ok(())
            } else {
                Err(e)
            };
        }
        if n == 1 && event.flags & libc::EV_ERROR != 0 {
            return if unsafe { libc::getppid() } != pid {
                Ok(())
            } else {
                Err(std::io::Error::from_raw_os_error(event.data as i32))
            };
        }
        if n == 1 && event.fflags & libc::NOTE_EXIT != 0 {
            return Ok(());
        }
        changes = std::ptr::null();
        n_changes = 0;
    }
}

/// Blocks until process `pid`, this process's parent, has exited.
#[cfg(target_os = "linux")]
fn wait_for_exit(pid: libc::pid_t) -> std::io::Result<()> {
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    let mut poll = libc::pollfd {
        fd: fd as libc::c_int,
        events: libc::POLLIN,
        revents: 0,
    };
    loop {
        // The pid may already belong to a parent that exited before the
        // descriptor was opened. Our parent changes the moment it exits.
        if unsafe { libc::getppid() } != pid {
            return Ok(());
        }
        if unsafe { libc::poll(&mut poll, 1, -1) } > 0 {
            return Ok(());
        }
        let e = std::io::Error::last_os_error();
        if e.kind() != std::io::ErrorKind::Interrupted {
            return Err(e);
        }
    }
}

/// The command line of process `pid`, arguments included, or `None` when there
/// is no such process. Unix only.
#[cfg(unix)]
pub fn command_line(pid: u32) -> Option<String> {
    let out = Command::new("ps")
        .args(["-ww", "-o", "command=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    let line = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (out.status.success() && !line.is_empty()).then_some(line)
}

/// Kills process `pid` with SIGKILL, but only when it is running and its
/// command line contains every one of `needles`. Returns whether it sent the
/// signal.
///
/// For a process left by a coilbox that no longer exists. A pid is reused by
/// the OS, so a pid on its own is not safe to signal. A path only that run
/// used is, which is why the caller names one. Always false off unix.
pub fn kill_if_command_line_has(pid: u32, needles: &[&str]) -> bool {
    #[cfg(unix)]
    {
        let Some(line) = command_line(pid) else {
            return false;
        };
        if !needles.iter().all(|n| line.contains(n)) {
            return false;
        }
        unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = (pid, needles);
        false
    }
}

/// Whether process `pid` is still running.
///
/// For a process this one did not spawn and therefore holds no `Child` for:
/// the relay agent watching the engine coilbox launched, and coilbox deciding
/// whether the relay agent named in a run file is still there or is a leftover
/// from a session that was killed (issue #2027).
///
/// Note what this cannot tell you. A pid is only unique while its process
/// lives, so a pid the OS has since handed to something else answers `true`.
/// That is safe for both callers here because both are asking "may I assume it
/// has gone", and the answer being late is a wait rather than a mistake. It
/// would not be safe for anything that then went on to signal the pid.
pub fn is_running(pid: u32) -> bool {
    #[cfg(unix)]
    {
        // Signal 0 does no signalling. It runs the kernel's existence and
        // permission checks and returns their result, which is exactly the
        // question. `EPERM` means the process is there and belongs to somebody
        // else, so it counts as running. Only `ESRCH` means gone.
        if unsafe { libc::kill(pid as libc::pid_t, 0) } == 0 {
            return true;
        }
        std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE, WAIT_OBJECT_0};
        use windows_sys::Win32::System::Threading::{
            OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
            PROCESS_SYNCHRONIZE,
        };

        // A process that has exited but still has a handle open somewhere can
        // be opened, so the handle is not the answer on its own. Waiting on it
        // with no timeout is: the object is signalled once the process has
        // exited and not before. `GetExitCodeProcess` would be the other
        // route, and it is worse, because a process that genuinely exited with
        // 259 is indistinguishable from `STILL_ACTIVE`.
        unsafe {
            // `windows-sys` hands back the raw HANDLE rather than a `Result`,
            // so the failure test is ours to make. OpenProcess documents NULL
            // as its only failure return, and INVALID_HANDLE_VALUE is rejected
            // too because that is the other value the `windows` wrapper this
            // replaced counted as a failure.
            let handle = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            );
            if handle.is_null() || handle == INVALID_HANDLE_VALUE {
                // No such process, or one we are not allowed to look at. The
                // second is not a case coilbox reaches: both processes it asks
                // about are its own children.
                return false;
            }
            let finished = WaitForSingleObject(handle, 0) == WAIT_OBJECT_0;
            // Still closed by hand. A raw HANDLE has no `Drop`, just as the
            // `windows` HANDLE it replaces had none, so nothing closes it for
            // us.
            let _ = CloseHandle(handle);
            !finished
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
        true
    }
}

/// The bytes free to this user on the drive holding `path`, which must exist.
///
/// Lives here for the same reason as [`is_running`]: it asks the OS directly
/// through `libc` and `windows-sys`, which this crate already carries.
pub fn free_space(path: &std::path::Path) -> std::io::Result<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let c_path = std::ffi::CString::new(path.as_os_str().as_bytes())
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
        let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c_path.as_ptr(), &mut stats) } != 0 {
            return Err(std::io::Error::last_os_error());
        }
        // The field widths differ between macOS and Linux, so the casts are
        // needed on one and redundant on the other.
        #[allow(clippy::unnecessary_cast)]
        Ok(stats.f_bavail as u64 * stats.f_frsize as u64)
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(available)
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        Err(std::io::Error::other(
            "free space is unknown on this platform",
        ))
    }
}

/// Give `program` an owner execute bit when it has none at all.
///
/// Coilbox extracts Recoil engine releases from `.7z`, and the crate that does it
/// drops the POSIX modes the archive carries, so `spring` and the engine's own
/// `pr-downloader` land non-executable and every run of them fails with EACCES
/// (issue #1013). New installs keep their modes. This repairs the ones already on
/// disk, at the one point where we are about to run the file anyway.
///
/// Only paths are considered, via [`spawned_file`].
#[cfg(unix)]
fn restore_exec_bit(program: &OsStr) {
    use std::os::unix::fs::PermissionsExt;
    let Some(path) = spawned_file(program) else {
        return;
    };
    let Ok(meta) = std::fs::metadata(path) else {
        return;
    };
    let mode = meta.permissions().mode();
    if !meta.is_file() || mode & 0o111 != 0 {
        return;
    }
    let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode | 0o100));
}

/// The file `Command` will run, when the program names one. A program with no
/// separator in it goes through a `PATH` lookup instead, so a same-named file in
/// the working directory is not the thing about to run and is left alone.
#[cfg(unix)]
fn spawned_file(program: &OsStr) -> Option<&std::path::Path> {
    let path = std::path::Path::new(program);
    let named_a_directory = path.parent().is_some_and(|p| !p.as_os_str().is_empty());
    named_a_directory.then_some(path)
}

/// Lets go of whatever it holds open inside an engine folder, and returns once
/// it has.
type EngineHolder = Box<dyn Fn(&std::path::Path) + Send + Sync>;

/// Everything that holds files open inside engine folders between uses. Today
/// that is the unitsync plugin, whose workers keep an engine's `unitsync`
/// library loaded while they run.
///
/// Here for the same reason [`CONTENT_ROOTS`] is: the plugin that deletes or
/// replaces an engine folder and the plugin that holds it open do not depend on
/// each other, and both depend on this crate.
static ENGINE_HOLDERS: std::sync::RwLock<Vec<EngineHolder>> = std::sync::RwLock::new(Vec::new());

/// Register something to call before an engine folder is deleted or replaced.
pub fn on_engine_release(holder: impl Fn(&std::path::Path) + Send + Sync + 'static) {
    ENGINE_HOLDERS
        .write()
        .unwrap_or_else(|e| e.into_inner())
        .push(Box::new(holder));
}

/// Have every registered holder let go of the files under `dir`, an engine's
/// folder or a folder of engines. Call it before deleting, overwriting or
/// renaming anything in there.
///
/// It matters on Windows, which will not delete or overwrite a library a
/// process has loaded: a recursive delete removes what it can and stops,
/// leaving half an engine. It blocks until the holders have let go, which can
/// take as long as a read they are in the middle of, so call it from a blocking
/// task.
pub fn release_engine(dir: &std::path::Path) {
    for holder in ENGINE_HOLDERS
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .iter()
    {
        holder(dir);
    }
}

/// How many games the player is in right now.
static GAMES_RUNNING: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Held for as long as a game the player launched is running. See
/// [`game_started`].
pub struct GameRunning(());

impl Drop for GameRunning {
    fn drop(&mut self) {
        GAMES_RUNNING.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Say that a game the player is in has started. It counts as running until
/// what this returns is dropped.
///
/// Here for the same reason [`CONTENT_ROOTS`] is. The play plugin launches
/// games and the content plugin runs replay analyses, a headless engine at
/// full speed, and neither depends on the other. An analysis must not run
/// under a game somebody is playing, so the one tells the other through this.
pub fn game_started() -> GameRunning {
    GAMES_RUNNING.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    GameRunning(())
}

/// Whether a game the player launched is running.
pub fn game_running() -> bool {
    GAMES_RUNNING.load(std::sync::atomic::Ordering::SeqCst) > 0
}

mod engine_config;
pub use engine_config::{exclusive_config, set_documents_dir, settings_dirs};

/// What the engine splits a `SPRING_DATADIR` list on (`cPD` in its
/// `DataDirLocater.cpp`).
pub const DATADIR_SEP: char = if cfg!(windows) { ';' } else { ':' };

/// Every content folder the content plugin knows, published by it each time it
/// hands a state to the frontend. The unitsync and play plugins read it back so
/// an engine sees all of them, where it used to see only the folder it lives in
/// and called a game sitting in the next folder along "not installed".
static CONTENT_ROOTS: std::sync::RwLock<Vec<String>> = std::sync::RwLock::new(Vec::new());

/// Replace the published content folders.
pub fn set_content_roots(roots: Vec<String>) {
    *CONTENT_ROOTS.write().unwrap() = roots;
}

/// The content folders last published with [`set_content_roots`].
pub fn content_roots() -> Vec<String> {
    CONTENT_ROOTS.read().unwrap().clone()
}

/// The published content folders other than `primary`, as a `SPRING_DATADIR`
/// style list. Empty when there are none.
pub fn extra_datadirs(primary: &str) -> String {
    join_extras(primary, &CONTENT_ROOTS.read().unwrap())
}

/// The `SPRING_DATADIR` for an engine whose own folder is `primary`. That folder
/// comes first, which the engine reads as the highest priority.
pub fn spring_datadir(primary: &str) -> String {
    let extras = extra_datadirs(primary);
    if extras.is_empty() {
        primary.to_string()
    } else {
        format!("{primary}{DATADIR_SEP}{extras}")
    }
}

/// The env that stops an engine, or unitsync, reading the player's other Spring
/// folders (`~/.spring`, `My Games\Spring`), for a portable coilbox. It still
/// reads every folder in `SPRING_DATADIR`.
///
/// The folder named is the engine's own, never a content folder: it is the only
/// place the engine's base content is, and isolation drops it unless it is the
/// folder named.
pub fn isolation_env(portable: bool, engine_dir: &std::path::Path) -> Option<(String, String)> {
    portable.then(|| ("SPRING_ISOLATED".into(), engine_dir.display().to_string()))
}

/// The content folders an engine may and may not save into, published by the
/// content plugin alongside [`set_content_roots`].
#[derive(Default)]
pub struct SaveFolders {
    /// Folders set to read only.
    pub read_only: Vec<std::path::PathBuf>,
    /// The id and path of each folder downloads may go to, the one to use when
    /// the player has chosen none first.
    pub writable: Vec<(String, std::path::PathBuf)>,
    /// A portable install's own content folder, which a read only folder above
    /// it does not cover.
    pub own_content: Option<std::path::PathBuf>,
}

static SAVE_FOLDERS: std::sync::RwLock<SaveFolders> = std::sync::RwLock::new(SaveFolders {
    read_only: Vec::new(),
    writable: Vec::new(),
    own_content: None,
});

/// Replace the published [`SaveFolders`].
pub fn set_save_folders(folders: SaveFolders) {
    *SAVE_FOLDERS.write().unwrap_or_else(|e| e.into_inner()) = folders;
}

/// Answers the id of the folder the player has downloads go to.
type DownloadChoice = Box<dyn Fn() -> Option<String> + Send + Sync>;

/// How to read that choice as it is now, and coilbox's own folder to save into
/// when no content folder may be written to.
static SAVE_SOURCES: std::sync::OnceLock<(DownloadChoice, std::path::PathBuf)> =
    std::sync::OnceLock::new();

/// Set once, by the content plugin, which has the settings file and the app
/// data folder this crate does not.
pub fn set_save_sources(
    chosen: impl Fn() -> Option<String> + Send + Sync + 'static,
    own: std::path::PathBuf,
) {
    let _ = SAVE_SOURCES.set((Box::new(chosen), own));
}

/// Where an engine whose content folder is `content_root` saves instead of it,
/// or `None` when it may save where it usually does. That is when the folder is
/// read only: the folder downloads go to, or coilbox's own when there is none.
///
/// Never for a Zero-K install, see [`write_dir_env`].
pub fn save_dir(content_root: &std::path::Path) -> Option<std::path::PathBuf> {
    let sources = SAVE_SOURCES.get();
    let folders = SAVE_FOLDERS.read().unwrap_or_else(|e| e.into_inner());
    save_dir_in(
        &folders,
        sources.and_then(|(chosen, _)| chosen()).as_deref(),
        sources.map(|(_, own)| own.as_path()),
        content_root,
    )
}

fn save_dir_in(
    folders: &SaveFolders,
    chosen: Option<&str>,
    own: Option<&std::path::Path>,
    content_root: &std::path::Path,
) -> Option<std::path::PathBuf> {
    let real = |p: &std::path::Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let target = real(content_root);
    if content_root.join(ZEROK_LAUNCHER).is_file()
        || !folders.read_only.iter().any(|r| real(r) == target)
    {
        return None;
    }
    other_dir(folders, chosen, own)
}

/// Where to save instead of a read only folder: the folder downloads go to, or
/// coilbox's `own` when there is none.
fn other_dir(
    folders: &SaveFolders,
    chosen: Option<&str>,
    own: Option<&std::path::Path>,
) -> Option<std::path::PathBuf> {
    // The engine splits `SPRING_WRITEDIR` as it does `SPRING_DATADIR`.
    let usable = || {
        folders
            .writable
            .iter()
            .filter(|(_, p)| !p.to_string_lossy().contains(DATADIR_SEP))
    };
    usable()
        .find(|(id, _)| Some(id.as_str()) == chosen)
        .or_else(|| usable().next())
        .map(|(_, p)| p.clone())
        .or_else(|| own.map(std::path::Path::to_path_buf))
}

/// Give a new `save_dir` the engine settings of `content_root`, so a player
/// keeps them when the engine stops saving into that folder. New means no
/// settings file or a blank one, which a unitsync scan leaves behind.
pub fn seed_settings(
    save_dir: &std::path::Path,
    content_root: &std::path::Path,
) -> std::io::Result<()> {
    let file = save_dir.join("springsettings.cfg");
    let blank = std::fs::read(&file).map_or(true, |b| b.iter().all(u8::is_ascii_whitespace));
    std::fs::create_dir_all(save_dir)?;
    if blank {
        match std::fs::read(content_root.join("springsettings.cfg")) {
            // Written rather than copied, which would carry over a read only
            // bit.
            Ok(settings) => std::fs::write(&file, settings)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// The file that marks a content folder as a Zero-K install.
const ZEROK_LAUNCHER: &str = "Zero-K.exe";

/// The `SPRING_WRITEDIR` for an engine or unitsync run on the content folder
/// `content_root`, when the engine must not choose for itself.
///
/// A Zero-K install is its own write dir. Zero-K's launcher writes settings
/// there, but its engine folder also holds a `springsettings.cfg`, so an engine
/// started without a write dir saves to its own folder and the player's Zero-K
/// settings go unread. A portable coilbox keeps its isolation instead.
///
/// Any other folder set to read only is left untouched: the engine saves into
/// [`save_dir`], which is given the folder's settings the first time (see
/// [`seed_settings`]). It still reads the folder through `SPRING_DATADIR`. This holds
/// for a portable coilbox too, whose isolation does not stop the engine writing
/// into the folder it is given.
pub fn write_dir_env(portable: bool, content_root: &std::path::Path) -> Option<(String, String)> {
    let dir = if content_root.join(ZEROK_LAUNCHER).is_file() {
        (!portable).then(|| content_root.to_path_buf())
    } else {
        save_dir(content_root).inspect(|dir| {
            // A failure leaves the engine to start with its default settings,
            // or to report that it has no folder to write to.
            let _ = seed_settings(dir, content_root);
        })
    }?;
    Some(("SPRING_WRITEDIR".into(), dir.display().to_string()))
}

fn join_extras(primary: &str, roots: &[String]) -> String {
    roots
        .iter()
        // A folder with the separator in its name cannot go in the list: the
        // engine would split it into two folders that do not exist.
        .filter(|r| r.as_str() != primary && !r.is_empty() && !r.contains(DATADIR_SEP))
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join(&DATADIR_SEP.to_string())
}

#[cfg(all(test, unix))]
mod appimage_env {
    use super::*;

    const APPDIR: &str = "/tmp/.mount_CoilbxAb12";

    fn changes(vars: &[(&str, &str)]) -> Vec<(OsString, Option<OsString>)> {
        let mut out = appimage_env_changes(
            Path::new(APPDIR),
            vars.iter().map(|(k, v)| (k.into(), v.into())),
        );
        out.sort();
        out
    }

    fn set(k: &str, v: &str) -> (OsString, Option<OsString>) {
        (k.into(), Some(v.into()))
    }

    fn unset(k: &str) -> (OsString, Option<OsString>) {
        (k.into(), None)
    }

    #[test]
    fn the_appimages_folders_come_off_the_front_of_a_list() {
        // As AppRun.wrapped in the 1.29.2 AppImage writes them.
        let path = format!("{APPDIR}/usr/bin/:{APPDIR}/usr/sbin/:/usr/local/bin:/usr/bin");
        let data = format!("{APPDIR}/usr/share:/usr/share:/home/al/.local/share");
        assert_eq!(
            changes(&[("PATH", &path), ("XDG_DATA_DIRS", &data)]),
            vec![
                set("PATH", "/usr/local/bin:/usr/bin"),
                set("XDG_DATA_DIRS", "/usr/share:/home/al/.local/share"),
            ]
        );
    }

    #[test]
    fn a_variable_only_the_appimage_set_is_removed() {
        let ld = format!("{APPDIR}/usr/lib/:{APPDIR}/usr/lib/x86_64-linux-gnu/:");
        // The gtk hook writes a doubled slash.
        let gio = format!("{APPDIR}//usr/lib/gio/modules");
        assert_eq!(
            changes(&[
                ("LD_LIBRARY_PATH", &ld),
                ("GIO_MODULE_DIR", &gio),
                ("APPDIR", APPDIR)
            ]),
            vec![
                unset("APPDIR"),
                unset("GIO_MODULE_DIR"),
                unset("LD_LIBRARY_PATH")
            ]
        );
    }

    #[test]
    fn coilboxs_own_preload_is_removed_and_a_players_is_kept() {
        let wayland = "/usr/lib/libwayland-client.so.0";
        assert_eq!(
            changes(&[("LD_PRELOAD", wayland), (WAYLAND_REEXEC_VAR, "1")]),
            vec![unset(WAYLAND_REEXEC_VAR), unset("LD_PRELOAD")]
        );
        assert_eq!(changes(&[("LD_PRELOAD", "/opt/mine.so")]), vec![]);
    }

    #[test]
    fn a_folder_that_only_shares_the_prefix_is_kept() {
        let other = format!("{APPDIR}-other/lib:/usr/lib");
        assert_eq!(changes(&[("LD_LIBRARY_PATH", &other)]), vec![]);
    }

    #[test]
    fn variables_without_the_appimage_are_untouched() {
        assert_eq!(
            changes(&[("HOME", "/home/al"), ("PATH", "/usr/bin")]),
            vec![]
        );
    }
}

/// What a child gets when coilbox itself runs from an AppImage. The variables
/// belong to a whole process, so each check runs in a process of its own.
#[cfg(all(test, unix))]
mod appimage_child {
    use super::*;
    use std::ffi::OsString;
    use std::os::unix::ffi::{OsStrExt, OsStringExt};

    const APPDIR: &str = "/tmp/.mount_CoilbxAb12";
    const HELPER: &str = "appimage_child::print_a_childs_environment";

    /// Not a test. The test below starts it with an AppImage's environment.
    #[test]
    #[ignore = "the process the AppImage test starts, not a test"]
    fn print_a_childs_environment() {
        if std::env::var_os("APPIMAGE").is_none() {
            return;
        }
        // `describe_host_env` reads the same variables on a failed launch.
        describe_host_env();
        assert!(host_command("env").status().unwrap().success());
    }

    #[test]
    fn a_variable_that_is_not_utf8_does_not_stop_a_launch() {
        let bytes = |parts: &[&[u8]]| OsString::from_vec(parts.concat());
        let appdir = APPDIR.as_bytes();
        let path = std::env::var_os("PATH").unwrap();
        let out = Command::new(std::env::current_exe().unwrap())
            .args([HELPER, "--exact", "--ignored", "--nocapture"])
            .env("APPIMAGE", "/opt/coilbox.AppImage")
            .env("APPDIR", APPDIR)
            .env("ODD_FOLDER", bytes(&[b"/home/al/M\xFCsik"]))
            .env(
                "LD_LIBRARY_PATH",
                bytes(&[appdir, b"/usr/lib:/opt/M\xFCsik:/opt/lib"]),
            )
            .env("PATH", bytes(&[appdir, b"/usr/bin:", path.as_bytes()]))
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let has = |line: &[u8]| out.stdout.split(|b| *b == b'\n').any(|l| l == line);
        assert!(has(b"ODD_FOLDER=/home/al/M\xFCsik"));
        assert!(has(b"LD_LIBRARY_PATH=/opt/M\xFCsik:/opt/lib"));
        assert!(has(&[b"PATH=", path.as_bytes()].concat()));
    }
}

#[cfg(test)]
mod game_running {
    use super::*;

    /// The only test in this crate that says a game started, so the count is
    /// its own.
    #[test]
    fn a_game_counts_as_running_until_what_it_was_given_is_dropped() {
        assert!(!game_running());
        let first = game_started();
        let second = game_started();
        assert!(game_running());
        drop(first);
        assert!(game_running(), "one of two games ending is not both");
        drop(second);
        assert!(!game_running());
    }
}

#[cfg(test)]
mod datadirs {
    use super::*;

    fn roots(paths: &[&str]) -> Vec<String> {
        paths.iter().map(|p| p.to_string()).collect()
    }

    #[test]
    fn the_engines_own_folder_is_left_out_of_the_extras() {
        let sep = DATADIR_SEP;
        assert_eq!(
            join_extras("/a", &roots(&["/a", "/b", "/c"])),
            format!("/b{sep}/c")
        );
    }

    #[test]
    fn no_other_folders_means_no_extras() {
        assert_eq!(join_extras("/a", &roots(&["/a"])), "");
        assert_eq!(join_extras("/a", &[]), "");
    }

    #[test]
    fn a_folder_the_engine_would_split_is_dropped() {
        let split = format!("/b{DATADIR_SEP}c");
        assert_eq!(join_extras("/a", &roots(&[&split, "/d"])), "/d");
    }

    #[test]
    fn a_portable_coilbox_isolates_the_engine_to_its_own_folder() {
        let engine = std::path::Path::new("/pkg/engine/105");
        assert_eq!(
            isolation_env(true, engine),
            Some(("SPRING_ISOLATED".to_string(), "/pkg/engine/105".to_string()))
        );
    }

    #[test]
    fn an_installed_coilbox_leaves_the_engine_its_usual_folders() {
        assert_eq!(isolation_env(false, std::path::Path::new("/e")), None);
    }

    #[test]
    fn a_zerok_install_is_its_own_write_dir() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("Zero-K.exe"), b"").unwrap();
        assert_eq!(
            write_dir_env(false, root.path()),
            Some((
                "SPRING_WRITEDIR".to_string(),
                root.path().display().to_string()
            ))
        );
    }

    #[test]
    fn a_portable_coilbox_keeps_a_zerok_install_isolated() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("Zero-K.exe"), b"").unwrap();
        assert_eq!(write_dir_env(true, root.path()), None);
    }

    #[test]
    fn any_other_folder_leaves_the_write_dir_to_the_engine() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(write_dir_env(false, root.path()), None);
    }
}

#[cfg(test)]
mod save_folders {
    use super::*;
    use std::path::{Path, PathBuf};

    /// A read only folder, and two folders coilbox may write into.
    fn folders(at: &Path) -> SaveFolders {
        for name in ["bar", "one", "two", "own"] {
            std::fs::create_dir_all(at.join(name)).unwrap();
        }
        SaveFolders {
            read_only: vec![at.join("bar")],
            writable: vec![
                ("one".into(), at.join("one")),
                ("two".into(), at.join("two")),
            ],
            ..Default::default()
        }
    }

    fn picked(f: &SaveFolders, chosen: Option<&str>, at: &Path) -> Option<PathBuf> {
        save_dir_in(f, chosen, Some(&at.join("own")), &at.join("bar"))
    }

    /// The only test here that publishes folders, so the published list is its
    /// own.
    #[test]
    fn a_read_only_folder_that_is_not_zerok_gets_another_write_dir() {
        let tmp = tempfile::tempdir().unwrap();
        set_save_folders(folders(tmp.path()));
        let settings = |name: &str| tmp.path().join(name).join("springsettings.cfg");
        std::fs::write(settings("bar"), "MSAALevel = 8\n").unwrap();
        // A unitsync scan leaves an empty file behind.
        std::fs::write(settings("one"), "").unwrap();
        for portable in [false, true] {
            assert_eq!(
                write_dir_env(portable, &tmp.path().join("bar")),
                Some((
                    "SPRING_WRITEDIR".to_string(),
                    tmp.path().join("one").display().to_string()
                ))
            );
        }
        assert_eq!(write_dir_env(false, &tmp.path().join("two")), None);
        let held = |name: &str| std::fs::read_to_string(settings(name)).unwrap();
        assert_eq!(held("one"), "MSAALevel = 8\n");

        std::fs::write(settings("one"), "MSAALevel = 4\n").unwrap();
        write_dir_env(false, &tmp.path().join("bar"));
        assert_eq!(held("one"), "MSAALevel = 4\n", "its own settings stand");
        assert_eq!(held("bar"), "MSAALevel = 8\n");
    }

    #[test]
    fn the_folder_downloads_go_to_is_the_one_saved_into() {
        let tmp = tempfile::tempdir().unwrap();
        let f = folders(tmp.path());
        assert_eq!(
            picked(&f, Some("two"), tmp.path()),
            Some(tmp.path().join("two"))
        );
        assert_eq!(picked(&f, None, tmp.path()), Some(tmp.path().join("one")));
        assert_eq!(
            picked(&f, Some("gone"), tmp.path()),
            Some(tmp.path().join("one"))
        );
    }

    #[test]
    fn with_no_folder_to_write_into_coilboxs_own_is_used() {
        let tmp = tempfile::tempdir().unwrap();
        let mut f = folders(tmp.path());
        f.writable.clear();
        assert_eq!(
            picked(&f, Some("one"), tmp.path()),
            Some(tmp.path().join("own"))
        );
    }

    #[test]
    fn a_read_only_zerok_install_is_not_redirected() {
        let tmp = tempfile::tempdir().unwrap();
        let f = folders(tmp.path());
        std::fs::write(tmp.path().join("bar").join("Zero-K.exe"), b"").unwrap();
        assert_eq!(picked(&f, None, tmp.path()), None);
    }

    #[test]
    fn a_folder_is_matched_however_its_path_is_spelt() {
        let tmp = tempfile::tempdir().unwrap();
        let f = folders(tmp.path());
        let spelt = tmp.path().join("one").join("..").join("bar");
        assert_eq!(
            save_dir_in(&f, None, None, &spelt),
            Some(tmp.path().join("one"))
        );
    }
}

#[cfg(test)]
mod engine_release {
    use super::*;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    #[test]
    fn every_holder_is_told_which_folder_to_let_go_of() {
        let told: Arc<Mutex<Vec<(u8, PathBuf)>>> = Arc::default();
        for holder in [1, 2] {
            let told = told.clone();
            on_engine_release(move |dir| {
                // Other tests in this process may release folders of their own.
                if dir.ends_with("engine-release-test") {
                    told.lock().unwrap().push((holder, dir.to_path_buf()));
                }
            });
        }
        let dir = Path::new("/content/engine/engine-release-test");
        release_engine(dir);
        assert_eq!(
            *told.lock().unwrap(),
            vec![(1, dir.to_path_buf()), (2, dir.to_path_buf())],
            "both were called, and before release_engine returned"
        );
    }
}

#[cfg(test)]
mod liveness {
    //! Real processes rather than a mock of the OS, because the thing under
    //! test is what the OS says and a mock of that is a statement of what we
    //! already believe.

    use super::*;

    /// A process that has definitely finished, and whose pid we still hold.
    ///
    /// Reaped before the pid is handed back, so on unix it is gone rather than
    /// a zombie, which is the state the callers care about.
    fn a_finished_process() -> u32 {
        let (program, args): (&str, &[&str]) = if cfg!(windows) {
            ("cmd", &["/C", "exit"])
        } else {
            ("sh", &["-c", "exit"])
        };
        let mut child = Command::new(program)
            .args(args)
            .spawn()
            .expect("a shell to run");
        let pid = child.id();
        child.wait().expect("it exits at once");
        pid
    }

    #[test]
    fn this_process_is_running() {
        assert!(is_running(std::process::id()));
    }

    #[test]
    fn a_process_that_has_finished_is_not_running() {
        assert!(
            !is_running(a_finished_process()),
            "a finished process reading as running is what leaves a relay agent \
             waiting on an engine that ended minutes ago"
        );
    }
}

#[cfg(test)]
mod free_space_tests {
    #[test]
    fn free_space_reads_a_real_folder_and_refuses_a_missing_one() {
        let dir = tempfile::tempdir().unwrap();
        assert!(super::free_space(dir.path()).unwrap() > 0);
        assert!(super::free_space(&dir.path().join("not-there")).is_err());
    }
}

#[cfg(all(test, unix))]
mod leftover_tests {
    use super::*;

    /// A running `sleep`, killed and reaped on drop so a failed assertion does
    /// not leave it behind.
    struct Sleeper(std::process::Child);

    impl Drop for Sleeper {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// A long sleep with an argument nothing else on the machine has, returned
    /// once its command line shows that argument.
    ///
    /// `spawn` returns when the child has started to exec, not when the kernel
    /// has filled in its arguments. On Linux the command line reads as empty in
    /// between, and `ps` then shows `[sleep]`.
    fn sleeper(marker: &str) -> Sleeper {
        let sleeper = Sleeper(Command::new("sleep").arg(marker).spawn().unwrap());
        let pid = sleeper.0.id();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            let line = command_line(pid);
            if line.as_deref().is_some_and(|l| l.contains(marker)) {
                return sleeper;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "sleep {marker} never showed its arguments, last command line {line:?}"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
    }

    #[test]
    fn a_process_is_killed_only_when_its_command_line_has_every_needle() {
        let mut sleeper = sleeper("4242.5");
        let pid = sleeper.0.id();

        assert!(!kill_if_command_line_has(pid, &["4242.5", "not-there"]));
        assert!(sleeper.0.try_wait().unwrap().is_none(), "still running");

        assert!(kill_if_command_line_has(pid, &["sleep", "4242.5"]));
        assert!(!sleeper.0.wait().unwrap().success());
    }

    #[test]
    fn a_pid_with_no_process_is_left_alone() {
        let mut sleeper = sleeper("4242.6");
        let pid = sleeper.0.id();
        sleeper.0.kill().unwrap();
        sleeper.0.wait().unwrap();

        assert_eq!(command_line(pid), None);
        assert!(!kill_if_command_line_has(pid, &[""]));
    }
}

#[cfg(test)]
mod memory_limit_tests {
    use super::*;

    const HELPER: &str = "memory_limit_tests::asks_for_too_much";
    const MIB: usize = 1024 * 1024;

    /// Not a test. The test below starts it with `--ignored --exact`.
    #[test]
    #[ignore = "the process the memory limit test starts, not a test"]
    fn asks_for_too_much() {
        let Ok(mib) = std::env::var("MEMORY_LIMIT_HELPER") else {
            return;
        };
        if !limit_own_memory(256 * MIB as u64) {
            println!("no limit here");
            return;
        }
        let mib: usize = mib.parse().unwrap();
        // Not zeroes, so every page is written to.
        let filled = std::hint::black_box(vec![1u8; mib * MIB]);
        println!("filled {}", filled.len());
    }

    fn ask_for(mib: usize) -> (bool, String) {
        let out = command(std::env::current_exe().unwrap())
            .args([HELPER, "--exact", "--ignored", "--nocapture"])
            .env("MEMORY_LIMIT_HELPER", mib.to_string())
            .output()
            .unwrap();
        let said = String::from_utf8_lossy(&out.stdout).into_owned();
        (out.status.success(), said)
    }

    #[test]
    fn a_process_cannot_use_more_memory_than_it_allows_itself() {
        let (ended_well, said) = ask_for(1024);
        // An older macOS may refuse it. Linux and Windows do not.
        if cfg!(target_os = "macos") && said.contains("no limit here") {
            return;
        }
        assert!(!ended_well && !said.contains("filled"), "{said}");

        let (ended_well, said) = ask_for(16);
        assert!(ended_well && said.contains("filled"), "{said}");
    }
}

#[cfg(all(test, any(target_os = "macos", target_os = "linux")))]
mod parent_watch_tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::process::Stdio;

    const HELPER: &str = "parent_watch_tests::watcher";

    /// Not a test. The test below starts it under a shell with `--ignored
    /// --exact`. It watches the shell, says so and waits to be killed.
    #[test]
    #[ignore = "the process the parent watch test starts, not a test"]
    fn watcher() {
        if std::env::var_os("PARENT_WATCH_HELPER").is_none() {
            return;
        }
        die_with_own_parent();
        println!("watching");
        std::io::stdout().flush().unwrap();
        loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    }

    /// Kills the watcher on drop, so a failed assertion does not leave it
    /// running.
    struct Watcher(u32);

    impl Drop for Watcher {
        fn drop(&mut self) {
            kill_if_command_line_has(self.0, &[HELPER]);
        }
    }

    /// Running and not a zombie waiting for whoever adopted it to reap it.
    fn alive(pid: u32) -> bool {
        let out = Command::new("ps")
            .args(["-o", "stat=", "-p", &pid.to_string()])
            .output()
            .unwrap();
        let stat = String::from_utf8_lossy(&out.stdout);
        let stat = stat.trim();
        !stat.is_empty() && !stat.starts_with('Z')
    }

    #[test]
    fn a_process_dies_when_its_parent_exits() {
        let exe = std::env::current_exe().unwrap();
        // The shell starts the watcher, prints its pid, then exits when its
        // standard input closes.
        let mut shell = Command::new("sh")
            .args([
                "-c",
                &format!("\"$0\" {HELPER} --exact --ignored --nocapture & echo $!; read _"),
            ])
            .arg(&exe)
            .env("PARENT_WATCH_HELPER", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(shell.stdout.take().unwrap()).lines();
        let pid: u32 = lines.next().unwrap().unwrap().trim().parse().unwrap();
        let watcher = Watcher(pid);
        // The test harness prints its own lines around the watcher's.
        assert!(
            lines.any(|l| l.unwrap() == "watching"),
            "the watcher never started"
        );
        assert!(alive(pid), "the watcher runs while its parent does");

        drop(shell.stdin.take());
        shell.wait().unwrap();

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        while alive(pid) {
            assert!(
                std::time::Instant::now() < deadline,
                "the watcher outlived its parent"
            );
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        drop(watcher);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn mode_of(path: &std::path::Path) -> u32 {
        std::fs::metadata(path).unwrap().permissions().mode() & 0o777
    }

    fn write(dir: &std::path::Path, name: &str, mode: u32) -> std::path::PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, b"#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode)).unwrap();
        path
    }

    #[test]
    fn unpacked_engine_binary_becomes_runnable() {
        let dir = tempfile::tempdir().unwrap();
        let bin = write(dir.path(), "spring", 0o644);
        let _ = command(&bin);
        assert_eq!(mode_of(&bin), 0o744, "owner execute bit added");
    }

    #[test]
    fn a_readable_only_binary_keeps_its_other_bits() {
        let dir = tempfile::tempdir().unwrap();
        let bin = write(dir.path(), "pr-downloader", 0o600);
        let _ = command(&bin);
        assert_eq!(mode_of(&bin), 0o700, "group and other stay as they were");
    }

    #[test]
    fn an_executable_binary_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let bin = write(dir.path(), "spring", 0o755);
        let _ = command(&bin);
        assert_eq!(mode_of(&bin), 0o755);
    }

    #[test]
    fn a_group_executable_binary_is_left_alone() {
        // Some other exec bit is enough to run it, so touching the file would be
        // a change we were not asked to make.
        let dir = tempfile::tempdir().unwrap();
        let bin = write(dir.path(), "spring", 0o645);
        let _ = command(&bin);
        assert_eq!(mode_of(&bin), 0o645);
    }

    #[test]
    fn a_bare_program_name_is_left_to_the_path_lookup() {
        assert!(spawned_file(OsStr::new("xdg-open")).is_none());
        assert!(spawned_file(OsStr::new("./xdg-open")).is_some());
        assert!(spawned_file(OsStr::new("/usr/bin/xdg-open")).is_some());
    }

    #[test]
    fn a_missing_program_does_not_panic() {
        let dir = tempfile::tempdir().unwrap();
        let _ = command(dir.path().join("nothing-here"));
    }

    #[test]
    fn a_directory_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("engine");
        std::fs::create_dir(&sub).unwrap();
        std::fs::set_permissions(&sub, std::fs::Permissions::from_mode(0o700)).unwrap();
        let _ = command(&sub);
        assert_eq!(mode_of(&sub), 0o700);
    }
}
