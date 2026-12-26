//! Answering Windows Firewall before a game depends on the answer
//! (issue #2799).
//!
//! The first time a program opens a port for incoming connections, Windows
//! Defender Firewall asks the person whether to allow it. Hosting from coilbox
//! can set that off for three different programs, and the last of them is the
//! engine, which asks while the game is starting. That is the worst possible
//! moment: the host is looking at a loading screen, the prompt is behind it, and
//! a host who dismisses it or never sees it gets a battle nobody can join, with
//! nothing on the machine able to say why. `hostingRoute.ts` already names "a
//! firewall prompt nobody answered" as one of the things it cannot see.
//!
//! So coilbox asks first, from the hosting drawer, where nothing is waiting.
//!
//! ## Rules rather than a rehearsal
//!
//! The other way to do this is to open a listening socket from each program at
//! a calm moment so that Windows asks then. It needs no administrator rights,
//! which is a real advantage, and it is what a person would do by hand. It also
//! does not work for the engine, which has no mode that opens a port without
//! starting a game, and it depends on Windows choosing to prompt, which is not
//! something coilbox can check afterwards.
//!
//! Adding the rules says what is wanted instead of arranging for a question to
//! be asked. One elevated prompt covers all three programs, and the rules can be
//! read back, so the drawer can say whether the programs are already allowed
//! rather than only offering to try. The price is that it needs administrator
//! rights, and a host who says no to the elevation prompt is left where they
//! started, which is what they would have been anyway.
//!
//! ## Only three programs, and only the engine that is about to run
//!
//! coilbox itself, because a room hosted on the local network listens on TCP.
//! The relay agent, because it opens a UDP socket. And the engine, because it
//! opens the game port. Windows remembers per program file and every engine
//! version lives in its own folder, so a new engine is a new program that asks
//! again. Rather than allow every engine on the disk, this covers the one the
//! hosting form is about to launch, and the drawer asks again when the host
//! switches engine.
//!
//! ## Reading can be refused too
//!
//! The read was meant to be the cheap unprivileged half, and on some machines it
//! is not: `Get-NetFirewallRule` answers "Access is denied" to an unelevated
//! coilbox, with Windows Defender Firewall running normally and the same command
//! working fine from an administrator window. So a host who cannot be told what
//! the rules say is exactly a host for whom adding them still works, and the
//! panel has to keep offering that rather than read as broken.
//!
//! Nothing is known to be wrong on such a machine, so the answer is
//! [`Firewall::unread`] rather than a [`Problem`]. Once coilbox has added the
//! rules there it writes down which programs it added, because the read will
//! keep being refused and the panel would otherwise offer the same thing for
//! ever. That record is only used when the read is refused, and it cannot see a
//! rule somebody removed by hand afterwards.
//!
//! ## What it cannot promise
//!
//! Reading the rules back matches on the program path Windows stored, so a rule
//! whose path is written differently from ours reads as no rule at all. The
//! worst that does is offer to add a rule that duplicates one already there,
//! which Windows accepts and which changes nothing.
//!
//! Nothing here runs anywhere but Windows. [`supported`] is the gate, and the
//! frontend hides the whole panel on the strength of it rather than sniffing
//! the platform for itself.

use std::path::{Path, PathBuf};

use coilbox_relay_client::relay_sidecar;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Runtime};

/// The rule group every rule coilbox adds belongs to, so somebody looking
/// through Windows Defender Firewall can see at a glance which rules are ours.
const GROUP: &str = "Coilbox";

/// Windows says "the operation was cancelled by the user" with this, which is
/// what a host who answers no to the elevation prompt produces. Worth telling
/// apart from a failure, because it is a choice rather than a fault.
const CANCELLED: i32 = 1223;

/// One program Windows Firewall has to be told about, and what it says now.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Program {
    /// What the rule is called, in Windows Defender Firewall and on screen.
    pub name: String,
    /// The program file. Windows remembers an answer per file, so this is the
    /// identity of the thing being allowed.
    pub path: String,
    /// Whether an inbound allow rule for it is there. `None` is coilbox not
    /// having been able to look, which is a different answer from no and has to
    /// stay different: telling a host they are blocked when nothing was read
    /// would send them to an elevation prompt for no reason.
    pub allowed: Option<bool>,
}

/// Why coilbox could not read or change the rules, for a host who would
/// otherwise be looking at a panel that quietly did nothing.
///
/// Split into a line to read and a pile to unfold, because PowerShell's half of
/// this is an error record: six lines of file, offending source and category,
/// only the first of which says anything. Sending the whole thing to the panel
/// put a wall of red in the hosting drawer.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Problem {
    /// The one line, in coilbox's words rather than PowerShell's.
    pub title: String,
    /// What Windows said, for whoever is writing a bug report. Folded away.
    pub details: Vec<String>,
    /// Whether something went wrong, as against a machine that will not answer
    /// or a host who said no. Only a fault is worth drawing in red: a refused
    /// administrator prompt is a decision, and a firewall coilbox may not read
    /// is a fact about the machine that the button below still fixes.
    pub fault: bool,
}

impl Problem {
    /// A problem with nothing to unfold: the line is the whole of it.
    fn plain(title: impl Into<String>) -> Problem {
        Problem {
            title: title.into(),
            details: Vec::new(),
            fault: true,
        }
    }

    /// The same problem, not held against anybody. See [`Problem::fault`].
    fn not_a_fault(mut self) -> Problem {
        self.fault = false;
        self
    }
}

/// What the hosting drawer draws.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Firewall {
    /// False everywhere but Windows, and the whole panel is hidden on it.
    pub supported: bool,
    /// The programs, in the order they should be listed.
    pub programs: Vec<Program>,
    /// Why the panel cannot say what it usually says, if it cannot.
    pub problem: Option<Problem>,
    /// What Windows said when it would not let coilbox read the rules. Set when
    /// any program's answer is still unknown because of that.
    pub unread: Option<Vec<String>>,
}

impl Firewall {
    /// The answer on every platform that has no Windows Firewall.
    fn unsupported() -> Firewall {
        Firewall {
            supported: false,
            programs: Vec::new(),
            problem: None,
            unread: None,
        }
    }
}

/// Whether any of this applies to the machine coilbox is running on.
fn supported() -> bool {
    cfg!(target_os = "windows")
}

/// The programs and whether Windows Firewall lets each of them in.
fn state<R: Runtime>(app: &AppHandle<R>, engine: Option<&Path>) -> Firewall {
    if !supported() {
        return Firewall::unsupported();
    }
    let mut programs = programs(engine);
    let mut problem = None;
    let mut unread = None;
    match read_rules(app, &programs) {
        Ok(answers) => {
            for (program, allowed) in programs.iter_mut().zip(answers) {
                program.allowed = Some(allowed);
            }
        }
        Err(e) if e.fault => problem = Some(e),
        Err(e) => {
            if let Ok(path) = added_path(app) {
                mark_added(&mut programs, &read_added(&path));
            }
            if programs.iter().any(|p| p.allowed.is_none()) {
                unread = Some(what_the_read_said(e));
            }
        }
    }
    Firewall {
        supported: true,
        programs,
        problem,
        unread,
    }
}

/// Add an inbound allow rule for each program, behind one elevation prompt,
/// and answer with what the rules say afterwards.
///
/// The state comes back read afresh rather than assumed from a command that
/// exited zero, because the point of the panel is to say what is true.
fn allow<R: Runtime>(app: &AppHandle<R>, engine: Option<&Path>) -> Firewall {
    if !supported() {
        return Firewall::unsupported();
    }
    let programs = programs(engine);
    if let Err(e) = add_rules(app, &programs) {
        // Read rather than left unknown, so a host who said no to the prompt is
        // not also told that nothing could be checked.
        return Firewall {
            problem: Some(e),
            ..state(app, engine)
        };
    }
    // The rules are in by now, and these same files were just written beside
    // this one. Losing the record costs the host one more offer of the button.
    if let Ok(path) = added_path(app) {
        let _ = remember_added(&path, &programs);
    }
    state(app, engine)
}

/// The programs to allow, in the order the drawer lists them.
///
/// A program coilbox cannot find is left out rather than named with a path that
/// does not exist. In a `tauri dev` tree the relay agent sidecar is often not
/// built, and offering to add a firewall rule for a file that is not there would
/// be an elevation prompt in exchange for nothing.
fn programs(engine: Option<&Path>) -> Vec<Program> {
    let mut programs = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        programs.push(Program {
            name: "Coilbox".into(),
            path: exe.to_string_lossy().into_owned(),
            allowed: None,
        });
    }
    if let Some(agent) = relay_sidecar::resolve_sidecar() {
        programs.push(Program {
            name: "Coilbox relay".into(),
            path: agent.to_string_lossy().into_owned(),
            allowed: None,
        });
    }
    if let Some(engine) = engine.filter(|e| e.is_file()) {
        programs.push(Program {
            name: engine_rule_name(engine),
            path: engine.to_string_lossy().into_owned(),
            allowed: None,
        });
    }
    programs
}

/// What to call the rule for an engine binary.
///
/// Named after the folder the engine lives in, because that is the engine
/// version and because two engines must not share a rule name: adding one would
/// then replace the other's rule and quietly un-allow an engine the host still
/// plays with.
fn engine_rule_name(engine: &Path) -> String {
    let version = engine
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned())
        .filter(|n| !n.is_empty());
    match version {
        Some(version) => format!("Coilbox engine ({version})"),
        None => "Coilbox engine".into(),
    }
}

/// Read whether each program has an inbound allow rule, in the same order.
///
/// A read that cannot happen is never a fault. On a machine that refuses an
/// unelevated `Get-NetFirewallRule` this is the only thing the panel will ever
/// say, and it has to read as "coilbox cannot tell you" rather than as an error.
fn read_rules<R: Runtime>(app: &AppHandle<R>, programs: &[Program]) -> Result<Vec<bool>, Problem> {
    if programs.is_empty() {
        return Ok(Vec::new());
    }
    let out = run_script(
        app,
        "check.ps1",
        &check_script(programs),
        "check the firewall rules",
    )
    .map_err(Problem::not_a_fault)?;
    read_answers(&out, programs.len())
}

/// Add a rule for each program, behind one elevation prompt.
fn add_rules<R: Runtime>(app: &AppHandle<R>, programs: &[Program]) -> Result<(), Problem> {
    if programs.is_empty() {
        return Ok(());
    }
    let script = script_path(app, "allow.ps1")?;
    write_script(&script, &allow_script(programs))?;
    run_script(
        app,
        "elevate.ps1",
        &elevate_script(&script)?,
        "add the firewall rules",
    )
    .map(|_| ())
}

/// PowerShell that prints `yes` or `no` for each program, one line each, in the
/// order they were given.
///
/// The rules are pulled in one pass and put in a set, rather than asked about
/// one program at a time, because each of these is a CIM call and a machine with
/// a few hundred firewall rules is ordinary.
///
/// Matching is case-insensitive, which is what Windows paths are. It is still a
/// string match, so a rule Windows wrote with the path spelled differently reads
/// as no rule. The module doc says what that costs.
///
/// The read is caught, and the catch writes the exception's own message and
/// nothing else. Left to `$ErrorActionPreference` a refused read prints a whole
/// error record, and every line of it reached the hosting drawer.
fn check_script(programs: &[Program]) -> String {
    let paths = programs
        .iter()
        .map(|p| as_data(&p.path))
        .collect::<Vec<_>>()
        .join(",");
    format!(
        "$ErrorActionPreference = 'Stop'\n\
         $allowed = New-Object 'System.Collections.Generic.HashSet[string]' \
         ([System.StringComparer]::OrdinalIgnoreCase)\n\
         try {{\n\
         \x20   Get-NetFirewallRule -Direction Inbound -Action Allow -Enabled True |\n\
         \x20       Get-NetFirewallApplicationFilter |\n\
         \x20       ForEach-Object {{ if ($_.Program) {{ [void]$allowed.Add($_.Program) }} }}\n\
         }} catch {{\n\
         \x20   [Console]::Error.WriteLine($_.Exception.Message)\n\
         \x20   exit 1\n\
         }}\n\
         foreach ($p in @({paths})) {{ if ($allowed.Contains($p)) {{ 'yes' }} else {{ 'no' }} }}\n"
    )
}

/// PowerShell that adds one inbound allow rule per program. Needs elevation.
///
/// Each rule is removed by name before it is added, so pressing the button twice
/// leaves one rule rather than two. By name and not by group, because the group
/// holds the rules for every engine the host has ever allowed and clearing it
/// would take away the ones for engines they still play with.
///
/// No protocol and no port. Windows defaults to any of both, which is what the
/// prompt it is standing in for would have created, and the engine's port is a
/// setting the host can change between battles anyway.
fn allow_script(programs: &[Program]) -> String {
    let mut script = String::from("$ErrorActionPreference = 'Stop'\n");
    for program in programs {
        let name = as_data(&program.name);
        let path = as_data(&program.path);
        script.push_str(&format!(
            "Remove-NetFirewallRule -DisplayName {name} -ErrorAction SilentlyContinue\n\
             New-NetFirewallRule -DisplayName {name} -Group '{GROUP}' -Direction Inbound \
             -Action Allow -Profile Any -Program {path} | Out-Null\n"
        ));
    }
    script.push_str("exit 0\n");
    script
}

/// PowerShell that runs `script` again as an administrator and waits for it.
///
/// This is the elevation. `Start-Process -Verb RunAs` is what raises the one
/// UAC prompt, and the host saying no to it throws, which is caught and turned
/// into [`CANCELLED`] so that a refusal reads as a refusal rather than as
/// coilbox being broken.
///
/// `Start-Process` joins its arguments with spaces and quotes none of them, so
/// the path carries its own double quotes (issue #6734). No Windows file name
/// holds a double quote, and a path that does is refused.
fn elevate_script(script: &Path) -> Result<String, Problem> {
    let script = script.to_string_lossy();
    if script.contains('"') {
        return Err(Problem::plain(
            "Coilbox cannot run the script from a folder with a double quote in its name",
        ));
    }
    let script = as_data(&format!("\"{script}\""));
    Ok(format!(
        "try {{\n\
         \x20   $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -WindowStyle Hidden \
         -Wait -PassThru -ErrorAction Stop \
         -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',{script}\n\
         \x20   if ($null -eq $p) {{ exit 1 }}\n\
         \x20   exit $p.ExitCode\n\
         }} catch {{\n\
         \x20   exit {CANCELLED}\n\
         }}\n"
    ))
}

/// A PowerShell expression whose value is exactly `text`.
///
/// The text goes in as character numbers and PowerShell puts it back together,
/// so the script itself is plain ASCII. Windows PowerShell reads a script in
/// the machine's own code page, which would garble an accented letter written
/// out as itself (issue #6735).
fn as_data(text: &str) -> String {
    let codes: Vec<String> = text.encode_utf16().map(|unit| unit.to_string()).collect();
    format!("(-join [char[]]@({}))", codes.join(","))
}

/// Turn the check script's output into one answer per program.
///
/// A run that printed a different number of lines is refused rather than
/// matched up as far as it goes, because the answers are positional: one line
/// missing would report every program after it as the one before.
fn read_answers(out: &str, wanted: usize) -> Result<Vec<bool>, Problem> {
    let answers: Vec<bool> = out
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| line.eq_ignore_ascii_case("yes"))
        .collect();
    if answers.len() != wanted {
        return Err(Problem::plain(format!(
            "Windows answered about {} programs and coilbox asked about {wanted}",
            answers.len()
        )));
    }
    Ok(answers)
}

/// Where the scripts are written.
///
/// Beside everything else coilbox writes, through `coilbox_portable` for the
/// same reason the rest of it goes that way: portable mode puts the data root
/// next to the executable, and a path that skipped it would be written in one
/// place and run from another.
fn script_path<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<PathBuf, Problem> {
    let dir = coilbox_portable::data_dir(app)
        .map_err(|e| Problem::plain(format!("Coilbox has nowhere to write the script: {e}")))?;
    Ok(dir.join("firewall").join(name))
}

/// Write a script where PowerShell can run it.
///
/// A file rather than `-Command`, because `powershell.exe` re-parses its own
/// command line and a program path with a space in it has to survive both that
/// and the quoting Windows does on the way in. `-File` takes one path and reads
/// the rest from disk, which has neither problem.
fn write_script(path: &Path, script: &str) -> Result<(), Problem> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| Problem::plain(format!("Coilbox could not write the script: {e}")))?;
    }
    std::fs::write(path, script)
        .map_err(|e| Problem::plain(format!("Coilbox could not write the script: {e}")))
}

/// Where coilbox writes down the programs it has added rules for.
fn added_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, Problem> {
    script_path(app, "added.json")
}

/// The programs coilbox has added rules for. A missing or unreadable record is
/// the same as an empty one, which leaves the panel offering the button.
fn read_added(path: &Path) -> Vec<String> {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Add `programs` to the record, keeping the engines already in it.
fn remember_added(path: &Path, programs: &[Program]) -> std::io::Result<()> {
    let mut added = read_added(path);
    for program in programs {
        if !added.contains(&program.path) {
            added.push(program.path.clone());
        }
    }
    std::fs::write(path, serde_json::to_vec(&added)?)
}

/// Count the programs in the record as allowed.
fn mark_added(programs: &mut [Program], added: &[String]) {
    for program in programs {
        if added.contains(&program.path) {
            program.allowed = Some(true);
        }
    }
}

/// The lines to fold away under a refused read. A problem with no details of its
/// own, such as PowerShell not starting, has only its title to offer.
fn what_the_read_said(problem: Problem) -> Vec<String> {
    if problem.details.is_empty() {
        vec![problem.title]
    } else {
        problem.details
    }
}

/// Write `script` and run it, answering with what it printed.
///
/// `what` is what the script was for, in the second half of "Windows would not
/// let coilbox ...", so a failure names the thing that did not happen.
fn run_script<R: Runtime>(
    app: &AppHandle<R>,
    name: &str,
    script: &str,
    what: &str,
) -> Result<String, Problem> {
    run_script_at(&script_path(app, name)?, script, what)
}

/// [`run_script`] with the place to write the script already worked out.
fn run_script_at(path: &Path, script: &str, what: &str) -> Result<String, Problem> {
    write_script(path, script)?;
    let out = coilbox_proc::command("powershell")
        .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
        .arg(path)
        .output()
        .map_err(|e| Problem::plain(format!("Coilbox could not run PowerShell: {e}")))?;
    if !out.status.success() {
        return Err(why_it_failed(out.status.code(), &out.stderr, what));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// What to tell the host about a script that did not exit zero.
///
/// A refusal at the elevation prompt is the answer somebody chose, so it gets a
/// sentence saying nothing changed and nothing to unfold. Everything else says
/// what did not happen and keeps PowerShell's own words behind it, because a
/// firewall rule that did not get added has no other symptom until a game
/// nobody can join.
fn why_it_failed(code: Option<i32>, stderr: &[u8], what: &str) -> Problem {
    if code == Some(CANCELLED) {
        return Problem {
            title: "The Windows administrator prompt was refused, so nothing changed".into(),
            details: Vec::new(),
            fault: false,
        };
    }
    let mut details = tidy(stderr);
    if details.is_empty() {
        details.push(match code {
            Some(code) => format!("PowerShell exited with code {code} and said nothing."),
            None => "PowerShell stopped part way through.".into(),
        });
    }
    Problem {
        title: format!("Windows would not let coilbox {what}"),
        details,
        fault: true,
    }
}

/// What PowerShell said, with the error record's decoration taken off.
///
/// A terminating error prints the message and then five more lines: where in
/// the script it happened, the offending line, a row of tildes under it, and two
/// lines of category and error id. Only the first says anything to a person, and
/// the rest arrived in the hosting drawer as a wall of red.
///
/// Dropped by shape rather than by matching the text, because the message itself
/// is in the language Windows is installed in and the decoration is not.
fn tidy(stderr: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(stderr)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter(|line| !line.starts_with('+'))
        .filter(|line| !(line.starts_with("At ") && line.contains(" char:")))
        .map(str::to_owned)
        .collect()
}

/// `mp_firewall`: which programs Windows Defender Firewall has to let in
/// before this host can host, and whether it already does (issue #2799).
///
/// `engine` is the path of the engine the hosting form is about to launch, so
/// that the answer covers the version this battle will use. Windows remembers
/// an answer per program file and every engine version is its own file, so a
/// host who switches engine has a program nothing has allowed yet. Null when
/// the form has no engine resolved, which leaves the two coilbox programs.
///
/// Answers for every platform. Off Windows `supported` is false and the panel
/// is not drawn, which is why the frontend does not sniff the platform itself.
#[tauri::command]
pub(crate) async fn mp_firewall<R: Runtime>(
    app: tauri::AppHandle<R>,
    engine: Option<String>,
) -> Result<CliResult, ()> {
    // Off the main thread, because reading the rules runs PowerShell and a sync
    // command runs on the main thread. While it waited, Windows drew the window
    // white as not responding (issue #5999).
    let answered =
        tauri::async_runtime::spawn_blocking(move || state(&app, engine.as_deref().map(Path::new)))
            .await;
    Ok(match answered {
        Ok(state) => CliResult::ok(json!(state)),
        Err(e) => CliResult::err(format!("coilbox could not reach Windows Firewall: {e}")),
    })
}

/// `mp_firewall_allow`: add the inbound rules, behind one Windows
/// administrator prompt, and answer with what the rules say afterwards.
///
/// The answer is read back rather than assumed from a command that exited zero,
/// so a panel that says the programs are allowed is reporting the rules rather
/// than reporting its own success. The exception is a machine that refuses the
/// read, where the programs coilbox added are all there is to go on.
///
/// A host who refuses the administrator prompt gets `problem` saying so and
/// nothing changed, which is where they already were.
#[tauri::command]
pub(crate) async fn mp_firewall_allow<R: Runtime>(
    app: tauri::AppHandle<R>,
    engine: Option<String>,
) -> Result<CliResult, ()> {
    // On a thread of its own because it waits for a person to answer a prompt,
    // and the main thread is drawing the drawer they are answering it in.
    let answered =
        tauri::async_runtime::spawn_blocking(move || allow(&app, engine.as_deref().map(Path::new)))
            .await;
    Ok(match answered {
        Ok(state) => CliResult::ok(json!(state)),
        Err(e) => CliResult::err(format!("coilbox could not reach Windows Firewall: {e}")),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_program(name: &str, path: &str) -> Program {
        Program {
            name: name.into(),
            path: path.into(),
            allowed: None,
        }
    }

    /// Names a folder may have. Windows allows all of these.
    const FOLDERS: &[&str] = &[
        "Tom Smith",
        "Tom O'Neill",
        "salt & pepper",
        "100% %TEMP% %OS%",
        "$HOME $(exit 9) ${x}",
        "back`tick",
        "José Ñandú Łódź Đà 日本 😀",
        "\u{2018}one\u{2019} \u{201a}two\u{201b}",
        "\u{201c}three\u{201d} \u{201e}four",
        "a; b, (c) [d] {e} #f =g @h !i ^j ~k +l",
        "-File",
        "'",
    ];

    /// Every string [`as_data`] put in a script, read back out of it.
    fn data_in(script: &str) -> Vec<String> {
        script
            .split("(-join [char[]]@(")
            .skip(1)
            .map(|rest| {
                let codes = rest.split(')').next().unwrap();
                let units: Vec<u16> = codes.split(',').map(|c| c.parse().unwrap()).collect();
                String::from_utf16(&units).unwrap()
            })
            .collect()
    }

    /// Whatever the folder is called, the scripts around the path stay the same
    /// and the path comes out as it went in.
    #[test]
    fn a_path_is_data_whatever_the_folder_is_called() {
        let blank = |script: &str| {
            let mut parts = script.split("(-join [char[]]@(");
            let mut text = parts.next().unwrap().to_owned();
            for part in parts {
                text.push_str(part.split_once("))").unwrap().1);
            }
            text
        };
        let plain = a_program("Coilbox", r"C:\c\coilbox.exe");
        for folder in FOLDERS.iter().copied().chain(["say \"hi\""]) {
            let path = format!(r"C:\Users\{folder}\spring.exe");
            let name = format!("Coilbox engine ({folder})");
            let program = a_program(&name, &path);

            let allow = allow_script(std::slice::from_ref(&program));
            assert!(allow.is_ascii(), "{allow}");
            assert_eq!(data_in(&allow), [&*name, &*name, &*path]);
            assert_eq!(
                blank(&allow),
                blank(&allow_script(std::slice::from_ref(&plain)))
            );

            let check = check_script(std::slice::from_ref(&program));
            assert!(check.is_ascii(), "{check}");
            assert_eq!(data_in(&check), [&*path]);
            assert_eq!(
                blank(&check),
                blank(&check_script(std::slice::from_ref(&plain)))
            );
        }
    }

    /// The administrator's PowerShell gets the path as one argument: inside one
    /// pair of double quotes, with none in between.
    #[test]
    fn the_elevated_path_is_one_argument_whatever_the_folder_is_called() {
        for folder in FOLDERS {
            let path = format!(r"C:\Users\{folder}\allow.ps1");
            let script = elevate_script(Path::new(&path)).unwrap();
            assert!(script.is_ascii(), "{script}");
            assert_eq!(data_in(&script), [format!("\"{path}\"")]);
        }
        assert!(elevate_script(Path::new(r#"C:\say "hi"\allow.ps1"#)).is_err());
    }

    /// One rule per program, and each removed by its own name first so that
    /// pressing the button twice does not leave two of everything.
    #[test]
    fn the_allow_script_replaces_each_rule_by_name() {
        let script = allow_script(&[
            a_program("Coilbox", r"C:\c\coilbox.exe"),
            a_program("Coilbox relay", r"C:\c\relay.exe"),
        ]);

        assert_eq!(
            script.matches("New-NetFirewallRule").count(),
            2,
            "one rule per program, got: {script}"
        );
        assert!(script.contains(&format!(
            "Remove-NetFirewallRule -DisplayName {} ",
            as_data("Coilbox")
        )));
        assert!(script.contains(&format!(
            "Remove-NetFirewallRule -DisplayName {} ",
            as_data("Coilbox relay")
        )));
        assert!(
            !script.contains("Remove-NetFirewallRule -Group"),
            "clearing the group would take away the rules for every other engine the host has \
             allowed, got: {script}"
        );
    }

    /// Inbound and allow, on every profile, for the program rather than a port.
    /// This is the whole of what the rule has to be, and it is the one thing a
    /// person cannot check from the panel.
    #[test]
    fn the_allow_script_asks_for_an_inbound_allow_on_the_program() {
        let script = allow_script(&[a_program("Coilbox", r"C:\c\coilbox.exe")]);

        assert!(script.contains("-Direction Inbound"));
        assert!(script.contains("-Action Allow"));
        assert!(script.contains("-Profile Any"));
        assert!(script.contains(&format!("-Program {}", as_data(r"C:\c\coilbox.exe"))));
        assert!(
            !script.contains("-Protocol"),
            "a protocol would allow the engine's UDP and not coilbox's TCP, got: {script}"
        );
    }

    /// The check has to name every program, in order, because the answers come
    /// back positionally.
    #[test]
    fn the_check_script_asks_about_every_program_in_order() {
        let script = check_script(&[
            a_program("Coilbox", r"C:\c\coilbox.exe"),
            a_program("Coilbox relay", r"C:\c\relay.exe"),
        ]);

        assert_eq!(
            data_in(&script),
            [r"C:\c\coilbox.exe", r"C:\c\relay.exe"],
            "the order is the answer's order"
        );
        assert!(script.contains("-Direction Inbound -Action Allow -Enabled True"));
    }

    /// The elevation, which is the only part of this that needs a prompt. A
    /// refusal has to come back as a refusal, or a host who said no is told
    /// coilbox is broken.
    #[test]
    fn the_elevate_script_runs_the_other_one_as_an_administrator() {
        let script = elevate_script(Path::new(r"C:\Users\Tom Smith\allow.ps1")).unwrap();

        assert!(script.contains("-Verb RunAs"));
        assert!(script.contains("-Wait"));
        assert!(script.contains(&format!(
            "'-File',{}",
            as_data(r#""C:\Users\Tom Smith\allow.ps1""#)
        )));
        assert!(
            script.contains(&format!("exit {CANCELLED}")),
            "a refused prompt has to be told apart from a failure, got: {script}"
        );
    }

    #[test]
    fn yes_and_no_come_back_in_the_order_they_were_asked() {
        assert_eq!(
            read_answers("yes\nno\nyes\n", 3),
            Ok(vec![true, false, true])
        );
    }

    /// Anything that is not a clean yes is a no, because the panel offers to fix
    /// it and offering to fix something that is already right costs one prompt.
    /// Reading a stray line as an allowed program costs a battle nobody can
    /// join.
    #[test]
    fn an_answer_that_is_not_yes_is_no() {
        assert_eq!(read_answers("no\nnope\n", 2), Ok(vec![false, false]));
    }

    /// A run that answered about a different number of programs is refused
    /// rather than lined up as far as it goes, because one missing line would
    /// report every program after it as the one before.
    #[test]
    fn a_short_answer_is_refused_rather_than_lined_up() {
        assert!(read_answers("yes\n", 3).is_err());
        assert!(read_answers("yes\nno\nyes\nno\n", 3).is_err());
    }

    /// The read is the half that was supposed to need no rights, and on some
    /// machines it is refused. Caught, or `$ErrorActionPreference = 'Stop'`
    /// prints a six line error record that the hosting drawer then shows.
    #[test]
    fn the_check_script_catches_a_refused_read() {
        let script = check_script(&[a_program("Coilbox", r"C:\c\coilbox.exe")]);

        assert!(script.contains("try {"), "got: {script}");
        assert!(
            script.contains("[Console]::Error.WriteLine($_.Exception.Message)"),
            "the message alone, not the record around it, got: {script}"
        );
        let caught = script.find("} catch {").expect("a catch");
        let asked = script.find("foreach ($p in").expect("the answers");
        assert!(
            caught < asked,
            "the catch covers the read and not the answers, got: {script}"
        );
    }

    /// PowerShell's error record, as a machine that refuses the read produces
    /// it. Every line but the first is decoration, and the whole lot used to go
    /// on screen.
    #[test]
    fn an_error_record_keeps_its_message_and_loses_its_decoration() {
        let record = "Get-NetFirewallRule : Access is denied.\n\
                      At C:\\c\\.coilbox\\data\\firewall\\check.ps1:3 char:1\n\
                      + Get-NetFirewallRule -Direction Inbound -Action Allow -Enabled True |\n\
                      + ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~\n    \
                      + CategoryInfo          : PermissionDenied: (MSFT_NetFirewallRule:root/\
                      standardcimv2/MSFT_NetFirewallRule) [Get-NetFirewallRule], CimException\n    \
                      + FullyQualifiedErrorId : Windows System Error 5,Get-NetFirewallRule\n";

        assert_eq!(
            tidy(record.as_bytes()),
            vec!["Get-NetFirewallRule : Access is denied.".to_owned()]
        );
    }

    /// A machine that will not answer is not a fault, and the panel draws it
    /// quietly with the button still there. The host can still add the rules:
    /// that half elevates.
    #[test]
    fn a_refused_read_is_not_drawn_as_a_fault() {
        let problem = why_it_failed(Some(1), b"Access is denied.\n", "check the firewall rules")
            .not_a_fault();

        assert_eq!(
            problem.title,
            "Windows would not let coilbox check the firewall rules"
        );
        assert_eq!(problem.details, vec!["Access is denied.".to_owned()]);
        assert!(!problem.fault);
    }

    /// A machine that refuses the read will refuse it after the rules go in too,
    /// so without the record the panel would look the same however many times the
    /// host pressed the button.
    #[test]
    fn programs_coilbox_added_count_as_allowed_when_the_read_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("added.json");
        remember_added(&path, &[a_program("Coilbox", r"C:\c\coilbox.exe")]).unwrap();

        let mut programs = [
            a_program("Coilbox", r"C:\c\coilbox.exe"),
            a_program("Coilbox engine (2)", r"C:\e\2\spring.exe"),
        ];
        mark_added(&mut programs, &read_added(&path));

        assert_eq!(programs[0].allowed, Some(true));
        assert_eq!(
            programs[1].allowed, None,
            "a new engine is a program nothing has allowed yet"
        );
    }

    /// Windows keeps a rule for every engine the host has allowed, so the record
    /// has to as well.
    #[test]
    fn remembering_one_engine_keeps_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("added.json");

        remember_added(&path, &[a_program("one", r"C:\e\1\spring.exe")]).unwrap();
        remember_added(&path, &[a_program("two", r"C:\e\2\spring.exe")]).unwrap();
        remember_added(&path, &[a_program("one", r"C:\e\1\spring.exe")]).unwrap();

        assert_eq!(
            read_added(&path),
            vec![r"C:\e\1\spring.exe", r"C:\e\2\spring.exe"]
        );
    }

    #[test]
    fn a_missing_or_damaged_record_is_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("added.json");
        assert!(read_added(&path).is_empty());

        std::fs::write(&path, "not json").unwrap();
        assert!(read_added(&path).is_empty());
    }

    /// PowerShell not starting has no error record, and the fold still needs
    /// something in it for a bug report.
    #[test]
    fn a_refused_read_with_no_details_keeps_its_title() {
        assert_eq!(
            what_the_read_said(Problem::plain("Coilbox could not run PowerShell")),
            vec!["Coilbox could not run PowerShell".to_owned()]
        );
        assert_eq!(
            what_the_read_said(why_it_failed(Some(1), b"Access is denied.\n", "read")),
            vec!["Access is denied.".to_owned()]
        );
    }

    /// A refusal at the administrator prompt is a decision. Nothing to unfold,
    /// and nothing to draw in red.
    #[test]
    fn a_refused_prompt_reads_as_a_choice() {
        let problem = why_it_failed(Some(CANCELLED), b"", "add the firewall rules");

        assert!(problem.title.contains("refused"));
        assert!(problem.details.is_empty());
        assert!(!problem.fault);
    }

    /// A script that failed and said nothing still has to leave something to
    /// unfold, or the panel says a thing went wrong and offers no way to find
    /// out what.
    #[test]
    fn a_silent_failure_still_says_what_the_exit_code_was() {
        let problem = why_it_failed(Some(9), b"  \n", "add the firewall rules");

        assert_eq!(
            problem.title,
            "Windows would not let coilbox add the firewall rules"
        );
        assert_eq!(
            problem.details,
            vec!["PowerShell exited with code 9 and said nothing.".to_owned()]
        );
        assert!(problem.fault);
    }

    /// An engine is named after the folder it is in, because that is its
    /// version and because two engines sharing a rule name would mean allowing
    /// one un-allowed the other.
    #[test]
    fn an_engine_rule_is_named_after_its_version() {
        assert_eq!(
            engine_rule_name(Path::new("/data/engine/105.1.1-2590/spring")),
            "Coilbox engine (105.1.1-2590)"
        );
    }

    /// Nothing here happens anywhere but Windows, and the frontend hides the
    /// panel on the strength of this rather than reading the user agent.
    #[test]
    fn nothing_is_supported_off_windows() {
        assert_eq!(supported(), cfg!(target_os = "windows"));
    }

    /// The scripts run by Windows PowerShell itself, from and about folders with
    /// every name in [`FOLDERS`]. Stand-ins take the place of the firewall
    /// commands and nothing here asks for administrator rights, so no rule on
    /// the machine is read or changed.
    #[cfg(windows)]
    mod windows_only {
        use super::*;

        /// Writes a line to `said.txt` beside the script.
        const SAY: &str = "function Say($text) { [IO.File]::AppendAllText(\
            [IO.Path]::Combine($PSScriptRoot, 'said.txt'), \"$text`n\") }\n";

        /// A folder of each name, with the name.
        fn folders() -> (tempfile::TempDir, Vec<(&'static str, PathBuf)>) {
            let root = tempfile::tempdir().unwrap();
            let dirs = FOLDERS
                .iter()
                .map(|name| {
                    let dir = root.path().join(name);
                    std::fs::create_dir(&dir).unwrap();
                    (*name, dir)
                })
                .collect();
            (root, dirs)
        }

        #[test]
        fn powershell_gives_the_firewall_the_path_it_was_given() {
            let (_root, dirs) = folders();
            for (name, dir) in dirs {
                let program = a_program(name, dir.join("spring.exe").to_str().unwrap());
                let script = format!(
                    "{SAY}\
                     function Remove-NetFirewallRule {{ [CmdletBinding()] param($DisplayName)\n\
                     \x20   Say $DisplayName }}\n\
                     function New-NetFirewallRule {{ [CmdletBinding()] param($DisplayName, $Group, \
                     $Direction, $Action, $Profile, $Program)\n\
                     \x20   Say $DisplayName\n    Say $Group\n    Say $Program }}\n\
                     {}",
                    allow_script(std::slice::from_ref(&program))
                );
                run_script_at(&dir.join("allow.ps1"), &script, "test").unwrap();

                let said = std::fs::read_to_string(dir.join("said.txt")).unwrap();
                assert_eq!(
                    said.lines().collect::<Vec<_>>(),
                    [name, name, GROUP, &program.path],
                    "in a folder called {name}"
                );
            }
        }

        #[test]
        fn powershell_finds_the_rule_for_the_path_it_was_given() {
            let (_root, dirs) = folders();
            for (name, dir) in dirs {
                let allowed = a_program(name, dir.join("spring.exe").to_str().unwrap());
                let not_allowed = a_program(name, dir.join("other.exe").to_str().unwrap());
                std::fs::write(dir.join("allowed.txt"), &allowed.path).unwrap();
                let script = format!(
                    "function Get-NetFirewallRule {{ [CmdletBinding()] \
                     param($Direction, $Action, $Enabled)\n    'a rule' }}\n\
                     function Get-NetFirewallApplicationFilter {{ process {{ [pscustomobject]@{{ \
                     Program = [IO.File]::ReadAllText([IO.Path]::Combine($PSScriptRoot, \
                     'allowed.txt')) }} }} }}\n\
                     {}",
                    check_script(&[allowed, not_allowed])
                );
                let out = run_script_at(&dir.join("check.ps1"), &script, "test").unwrap();
                assert_eq!(
                    read_answers(&out, 2),
                    Ok(vec![true, false]),
                    "in a folder called {name}"
                );
            }
        }

        /// The script that asks for administrator rights, without the asking.
        /// The second PowerShell says how many arguments came after the path,
        /// and its exit code has to come back.
        #[test]
        fn the_second_powershell_runs_the_script_at_the_path_it_was_given() {
            let (_root, dirs) = folders();
            for (name, dir) in dirs {
                let allow = dir.join("allow.ps1");
                write_script(&allow, &format!("{SAY}Say $args.Count\nexit 7\n")).unwrap();
                let elevate = elevate_script(&allow).unwrap();
                let unelevated = elevate.replace("-Verb RunAs ", "");
                assert_ne!(elevate, unelevated);

                let problem =
                    run_script_at(&dir.join("elevate.ps1"), &unelevated, "test").unwrap_err();
                assert_eq!(
                    problem.details,
                    ["PowerShell exited with code 7 and said nothing."],
                    "in a folder called {name}"
                );
                let said = std::fs::read_to_string(dir.join("said.txt")).unwrap();
                assert_eq!(said, "0\n", "in a folder called {name}");
            }
        }
    }
}
