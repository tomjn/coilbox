//! `coilbox-runner`: takes replays from a coilbox hub, plays each back in the
//! engine under coilbox's logger and recorder, and sends the log and the track
//! to the hub (issue #5616). `README.md` beside this crate is for the person
//! setting one up. The hub's side is `hub-php/docs/replay-runners.md` in
//! coilbox-hub.

mod budget;
mod claim;
mod config;
mod content;
mod halt;
mod http;
mod hub;
mod job;
mod login;
mod lookup;
mod platform;
mod rapid;
mod say;
mod stats;

#[cfg(test)]
mod fake_hub;

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use crate::config::Config;
use crate::content::Content;
use crate::halt::{Halt, Why};
use crate::hub::{ClaimAnswer, ClaimBody, Hub};

const USAGE: &str = "\
usage:
  coilbox-runner login --config <file>
  coilbox-runner run --config <file> [--once]
  coilbox-runner analyse --config <file> <replay.sdfz>
  coilbox-runner check --config <file>";

/// A command line, read.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Command {
    Login { config: PathBuf },
    Run { config: PathBuf, once: bool },
    Analyse { config: PathBuf, replay: PathBuf },
    Check { config: PathBuf },
}

fn parse_args(args: &[String]) -> Result<Command, String> {
    let (command, rest) = args.split_first().ok_or("no command given")?;
    let mut config = None;
    let mut once = false;
    let mut loose = Vec::new();
    let mut it = rest.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--config" => {
                config = Some(PathBuf::from(it.next().ok_or("--config needs a file")?));
            }
            "--once" if command == "run" => once = true,
            flag if flag.starts_with("--") => return Err(format!("unknown option {flag}")),
            path => loose.push(PathBuf::from(path)),
        }
    }
    let config = config.ok_or("--config <file> is required")?;
    match (command.as_str(), loose.as_slice()) {
        ("login", []) => Ok(Command::Login { config }),
        ("run", []) => Ok(Command::Run { config, once }),
        ("check", []) => Ok(Command::Check { config }),
        ("analyse" | "analyze", [replay]) => Ok(Command::Analyse {
            config,
            replay: replay.clone(),
        }),
        ("analyse" | "analyze", _) => Err("analyse takes one replay file".into()),
        ("login" | "run" | "check", _) => Err(format!("{command} takes no file")),
        _ => Err(format!("unknown command {command}")),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let command = match parse_args(&args) {
        Ok(command) => command,
        Err(e) => {
            eprintln!("{e}\n{USAGE}");
            return ExitCode::from(2);
        }
    };
    let runtime = match tokio::runtime::Runtime::new() {
        Ok(runtime) => runtime,
        Err(e) => {
            eprintln!("could not start: {e}");
            return ExitCode::FAILURE;
        }
    };
    runtime.block_on(async {
        match command {
            Command::Login { config } => login(&config).await,
            Command::Check { config } => check(&config),
            Command::Run { config, once } => run(&config, once).await,
            Command::Analyse { config, replay } => analyse(&config, &replay).await,
        }
    })
}

/// `check`: read the config and print what a claim would send.
fn check(path: &Path) -> ExitCode {
    let config = match config::load(path) {
        Ok(config) => config,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let platform = match platform::platform() {
        Ok(platform) => platform,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let body = ClaimBody::new(&config, platform);
    println!(
        "{}",
        serde_json::to_string_pretty(&body).unwrap_or_default()
    );
    eprintln!("hub: {}", config.hub);
    eprintln!("work folder: {}", config.work_dir.display());
    match config.limits.max_content_bytes {
        Some(bytes) => eprintln!("disk budget for engines, games and maps: {bytes} bytes"),
        None => eprintln!("no disk budget for engines, games and maps"),
    }
    match config.find_key() {
        Ok(_) => {
            eprintln!("key: set");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

/// `login`: get a key from the hub with the owner's approval, and save it.
async fn login(path: &Path) -> ExitCode {
    let config = match config::load(path) {
        Ok(config) => config,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let (platform, client) = match (platform::platform(), http::client()) {
        (Ok(platform), Ok(client)) => (platform, client),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    let hub = Hub::without_key(&config.hub, client);
    let body = login::LoginBody::new(&config, platform);
    let mut say = |line: &str| println!("{line}");
    match login::login(
        &hub,
        &body,
        &config.key_file(),
        &mut say,
        tokio::time::sleep,
    )
    .await
    {
        Ok(()) => {
            if config.key.is_some() {
                println!(
                    "{} or `key` in the config file is set, and run and check use that key before the saved one.",
                    config::KEY_VARIABLE
                );
            }
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}

fn content_for(config: &Config, client: reqwest::Client) -> Content {
    Content {
        dir: config.content_dir(),
        work_dir: config.work_dir.clone(),
        hub: config.hub.clone(),
        client,
    }
}

/// Raise `halt` on SIGINT or SIGTERM.
fn watch_signals(halt: Halt) {
    tokio::spawn(async move {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{signal, SignalKind};
            let (Ok(mut term), Ok(mut int)) = (
                signal(SignalKind::terminate()),
                signal(SignalKind::interrupt()),
            ) else {
                say::line(None, "could not listen for signals");
                return;
            };
            tokio::select! {
                _ = term.recv() => {}
                _ = int.recv() => {}
            }
        }
        #[cfg(not(unix))]
        {
            if tokio::signal::ctrl_c().await.is_err() {
                return;
            }
        }
        say::line(None, "stopping");
        halt.raise(Why::Signal);
    });
}

/// The first wait after the hub could not be reached or was in trouble, and the
/// longest. Choices, not measurements: soon enough that a short outage costs
/// little, and capped so a long one is not hammered.
const TROUBLE_FIRST_WAIT: Duration = Duration::from_secs(30);
const TROUBLE_LONGEST_WAIT: Duration = Duration::from_secs(15 * 60);

/// The next wait after trouble: double the last, up to the cap.
fn next_trouble_wait(last: Option<Duration>) -> Duration {
    last.map_or(TROUBLE_FIRST_WAIT, |w| (w * 2).min(TROUBLE_LONGEST_WAIT))
}

/// `run`: claim and work replays until stopped.
async fn run(path: &Path, once: bool) -> ExitCode {
    let config = match config::load(path) {
        Ok(config) => config,
        Err(e) => {
            say::line(None, &e);
            return ExitCode::FAILURE;
        }
    };
    let (platform, key) = match (platform::platform(), config.find_key()) {
        (Ok(platform), Ok(key)) => (platform, key.expose().to_string()),
        (Err(e), _) | (_, Err(e)) => {
            say::line(None, &e);
            return ExitCode::FAILURE;
        }
    };
    let client = match http::client() {
        Ok(client) => client,
        Err(e) => {
            say::line(None, &e);
            return ExitCode::FAILURE;
        }
    };
    if let Err(e) = std::fs::create_dir_all(config.scratch_dir())
        .and_then(|()| std::fs::create_dir_all(config.content_dir()))
    {
        say::line(None, &format!("could not create the work folder: {e}"));
        return ExitCode::FAILURE;
    }
    claim::clear_scratch(&config.scratch_dir());

    let hub = Arc::new(Hub::new(&config.hub, &key, client.clone()));
    let worker = claim::Worker {
        hub: hub.clone(),
        hub_url: config.hub.clone(),
        key,
        content: content_for(&config, client),
        scratch_root: config.scratch_dir(),
    };
    let body = ClaimBody::new(&config, platform);
    let stop = Halt::new();
    watch_signals(stop.clone());
    say::line(
        None,
        &format!(
            "runner {} on {platform}, logger version {}, recorder version {}, stats version {}, asking {}",
            config.runner, body.logger_version, body.recorder_version, body.stats_version, config.hub
        ),
    );

    let mut trouble: Option<Duration> = None;
    loop {
        if stop.why().is_some() {
            return ExitCode::SUCCESS;
        }
        let wait = match hub.claim(&body).await {
            ClaimAnswer::Claimed(claim) => {
                trouble = None;
                let (ended, needs) = worker.work(&claim, &stop).await;
                if let Some(budget) = config.limits.max_content_bytes {
                    // What this claim used stays, as the likeliest to be
                    // needed next.
                    for deleted in
                        budget::enforce(&config.work_dir, &config.content_dir(), budget, &needs)
                    {
                        say::line(
                            None,
                            &format!("deleted {deleted} to stay under the disk budget"),
                        );
                    }
                }
                if once || matches!(ended, claim::Ended::Stopped(Why::Signal)) {
                    return ExitCode::SUCCESS;
                }
                continue;
            }
            ClaimAnswer::Wait { wait, why } => {
                trouble = None;
                if once {
                    say::line(None, &format!("{why}, so there is nothing to do"));
                    return ExitCode::SUCCESS;
                }
                say::line(
                    None,
                    &format!("{why}, asking again in {} seconds", wait.as_secs()),
                );
                wait
            }
            ClaimAnswer::Outdated {
                logger_version,
                recorder_version,
                stats_version,
            } => {
                let stats = stats_version
                    .map(|v| format!(" and stats version {v}"))
                    .unwrap_or_default();
                say::line(
                    None,
                    &format!(
                        "the hub takes no work from this runner until it is updated: the hub is at logger version {logger_version}, recorder version {recorder_version}{stats}, this runner at logger version {}, recorder version {} and stats version {}",
                        body.logger_version, body.recorder_version, body.stats_version
                    ),
                );
                return ExitCode::FAILURE;
            }
            ClaimAnswer::Refused { status, error } => {
                say::line(
                    None,
                    &format!("the hub refused this runner ({status}): {error}"),
                );
                return ExitCode::FAILURE;
            }
            ClaimAnswer::Trouble(error) => {
                let wait = next_trouble_wait(trouble);
                trouble = Some(wait);
                say::line(
                    None,
                    &format!("{error}, asking again in {} seconds", wait.as_secs()),
                );
                wait
            }
        };
        if halt::sleep(&stop, wait).await.is_some() {
            return ExitCode::SUCCESS;
        }
    }
}

/// `analyse`: run one local replay with no hub, and print what it came to.
async fn analyse(path: &Path, replay: &Path) -> ExitCode {
    let config = match config::load(path) {
        Ok(config) => config,
        Err(e) => {
            say::line(None, &e);
            return ExitCode::FAILURE;
        }
    };
    let client = match http::client() {
        Ok(client) => client,
        Err(e) => {
            say::line(None, &e);
            return ExitCode::FAILURE;
        }
    };
    let say = |message: &str| say::line(None, message);
    let print_failure = |reason: hub::Reason, detail: &str| {
        println!(
            "{}",
            serde_json::json!({ "status": "failed", "reason": reason.code(), "detail": detail })
        );
        ExitCode::FAILURE
    };
    let facts = match job::read_facts(replay) {
        Ok(facts) => facts,
        Err(e) => return print_failure(hub::Reason::NoReplay, &e),
    };
    let content = content_for(&config, client);
    let engine = match job::prepare(&content, &facts, &say).await {
        Ok(engine) => engine,
        Err((reason, detail)) => return print_failure(reason, &detail),
    };
    let scratch = claim::Scratch(
        config
            .scratch_dir()
            .join(format!("analyse-{}", std::process::id())),
    );
    if let Err(e) = std::fs::create_dir_all(&scratch.0) {
        say(&format!("could not create {}: {e}", scratch.0.display()));
        return ExitCode::FAILURE;
    }
    let control = Arc::new(coilbox_replay::analysis::launch::RunControl::default());
    let stop = Halt::new();
    watch_signals(stop.clone());
    let canceller = tokio::spawn({
        let control = control.clone();
        let stop = stop.clone();
        async move {
            stop.raised().await;
            let _ = tokio::task::spawn_blocking(move || control.cancel()).await;
        }
    });
    say(&format!(
        "playing back a match of {} seconds",
        facts.match_seconds
    ));
    let ran = job::run(
        replay.to_path_buf(),
        engine,
        content.dir.clone(),
        scratch.0.clone(),
        facts.match_seconds,
        control.clone(),
    )
    .await;
    let peak_memory = job::children_peak_memory();
    let verdict = job::verdict(&ran.run);
    let track_bytes = match (&verdict, &ran.run) {
        (job::Verdict::Reproduced, Ok(run)) => {
            match job::thin(run, &scratch.0, &facts.game_id, control).await {
                Ok(bytes) => Some(bytes),
                Err(e) => {
                    say(&e);
                    None
                }
            }
        }
        _ => None,
    };
    let stats_bytes = match (&ran.run, track_bytes) {
        (Ok(run), Some(_)) => {
            let raw = run.events.as_deref().unwrap_or_default();
            match stats::make_off_runtime(
                coilbox_replay::analysis::log::hub_events(raw),
                coilbox_replay::analysis::log::unit_defs_of_raw(raw),
                coilbox_replay::analysis::log::LOGGER_VERSION,
                job::track_path(&scratch.0),
            )
            .await
            {
                Ok(file) => Some(file.len()),
                Err(e) => {
                    say(&format!("no stats file for this replay: {e}"));
                    None
                }
            }
        }
        _ => None,
    };
    canceller.abort();
    let report = ran.run.as_ref().ok().map(|run| &run.report);
    let (status, reason, detail) = match &verdict {
        job::Verdict::Reproduced => ("reproduced", None, None),
        job::Verdict::Fail(reason, detail) => ("failed", Some(reason.code()), Some(detail.clone())),
        job::Verdict::Stopped => ("stopped", None, None),
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&serde_json::json!({
            "status": status,
            "reason": reason,
            "detail": detail,
            "disagreements": report.map(|r| r.disagreements.len()),
            "exit": report.map(|r| &r.exit),
            "wall_seconds": report.map(|r| r.exit.wall_seconds),
            "match_seconds": facts.match_seconds,
            "engine_peak_memory_bytes": peak_memory,
            "scratch_peak_bytes": ran.scratch_peak,
            "track_bytes": track_bytes,
            "stats_bytes": stats_bytes,
        }))
        .unwrap_or_default()
    );
    if verdict == job::Verdict::Reproduced && track_bytes.is_some() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(text: &str) -> Vec<String> {
        text.split_whitespace().map(str::to_string).collect()
    }

    #[test]
    fn each_command_reads() {
        assert_eq!(
            parse_args(&args("run --config r.toml --once")),
            Ok(Command::Run {
                config: "r.toml".into(),
                once: true
            })
        );
        assert_eq!(
            parse_args(&args("analyse --config r.toml game.sdfz")),
            Ok(Command::Analyse {
                config: "r.toml".into(),
                replay: "game.sdfz".into()
            })
        );
        assert_eq!(
            parse_args(&args("login --config r.toml")),
            Ok(Command::Login {
                config: "r.toml".into()
            })
        );
        assert_eq!(
            parse_args(&args("check --config r.toml")),
            Ok(Command::Check {
                config: "r.toml".into()
            })
        );
        for bad in [
            "",
            "run",
            "run --config",
            "run --config r.toml extra",
            "check --config r.toml --once",
            "login --config r.toml --once",
            "login --config r.toml extra",
            "analyse --config r.toml",
            "analyse --config r.toml a b",
            "fly --config r.toml",
            "run --config r.toml --fast",
        ] {
            assert!(parse_args(&args(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn trouble_waits_grow_to_a_cap() {
        let first = next_trouble_wait(None);
        assert_eq!(first, Duration::from_secs(30));
        assert_eq!(next_trouble_wait(Some(first)), Duration::from_secs(60));
        let mut wait = first;
        for _ in 0..20 {
            wait = next_trouble_wait(Some(wait));
        }
        assert_eq!(wait, Duration::from_secs(900));
    }
}
