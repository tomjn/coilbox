//! Working one claim, from fetching the replay to telling the hub it is done.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use coilbox_hub_client::uploads::analysis::{send_with_bearer, AnalysisAnswer};
use coilbox_hub_client::uploads::stats::StatsAnswer;
use coilbox_hub_client::uploads::{
    self, Env, Outcome, Pacing, Sending, Source, TokenFuture, TrackRequest, UploadState,
};
use coilbox_match_stats::StatsError;
use coilbox_replay::analysis::launch::RunControl;
use coilbox_replay::analysis::log::{hub_events, unit_defs_of_raw, LOGGER_VERSION};

use crate::content::Content;
use crate::halt::{self, Halt, Why};
use crate::hub::{Claim, ClaimUpdate, Hub, LogAnswer, Reason};
use crate::{http, job, say, stats};

/// How long to wait before sending an analysis again while the hub checks it.
/// The app's background sender waits the same (`RECHECK_MS` in
/// `src/hub/replaySend/runner.ts`).
const CHECKING_WAIT: Duration = Duration::from_secs(60);

/// The needs this runner works by playing the replay back.
const RUN_NEEDS: [&str; 4] = ["analysis", "track", "newer_analysis", "newer_track"];

/// The needs this runner works from the hub's kept log and listed track, with
/// no engine run.
const STATS_NEEDS: [&str; 2] = ["stats", "newer_stats"];

/// How a claim ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ended {
    /// The hub has the results and was told the claim is done.
    Done,
    /// The hub was told the claim failed.
    Failed(Reason),
    /// The claim was let go without telling the hub, so it lapses and another
    /// runner can take the replay: a problem that is no fault of the replay.
    Dropped(String),
    /// Stopped by a signal or a lapsed lease.
    Stopped(Why),
}

/// What working a claim needs.
pub struct Worker {
    pub hub: Arc<Hub>,
    pub hub_url: String,
    pub key: String,
    pub content: Content,
    pub scratch_root: PathBuf,
}

/// A folder removed when this is dropped, on every way out of a claim.
pub struct Scratch(pub PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Remove every scratch folder a runner that stopped before tidying up left.
pub fn clear_scratch(root: &Path) {
    if let Ok(dir) = std::fs::read_dir(root) {
        for entry in dir.flatten() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Run `fut` unless `halt` is raised first.
async fn unless<T>(halt: &Halt, fut: impl std::future::Future<Output = T>) -> Result<T, Why> {
    tokio::select! {
        why = halt.raised() => Err(why),
        value = fut => Ok(value),
    }
}

impl Worker {
    /// Work `claim` to its end. `stop` is raised by a signal. Answers how it
    /// ended, and the usage keys of the engine, game and map it needed, once it
    /// knew them.
    pub async fn work(&self, claim: &Claim, stop: &Halt) -> (Ended, HashSet<String>) {
        let id = claim.id.clone();
        let say = move |message: &str| say::line(Some(&id), message);
        let (halt, forward) = stop.child();
        let control = Arc::new(RunControl::default());
        let upload_cancel = Arc::new(AtomicBool::new(false));

        // A lapsed lease or a signal kills the engine and stops an upload.
        let canceller = tokio::spawn({
            let halt = halt.clone();
            let control = control.clone();
            let upload_cancel = upload_cancel.clone();
            async move {
                halt.raised().await;
                upload_cancel.store(true, Ordering::Relaxed);
                let _ = tokio::task::spawn_blocking(move || control.cancel()).await;
            }
        });
        let renewer = tokio::spawn(renew_on_a_timer(
            self.hub.clone(),
            claim.id.clone(),
            claim.lease_seconds,
            halt.clone(),
        ));

        let mut needs = HashSet::new();
        let ended = self
            .steps(claim, &halt, &say, control, &upload_cancel, &mut needs)
            .await;

        renewer.abort();
        canceller.abort();
        forward.abort();
        match &ended {
            Ended::Done => say("done"),
            Ended::Failed(reason) => say(&format!("failed: {}", reason.code())),
            Ended::Dropped(why) => say(&format!("let the claim go without reporting: {why}")),
            Ended::Stopped(Why::Lapsed) => say("stopped: the claim lapsed"),
            Ended::Stopped(Why::Signal) => say("stopped by a signal"),
        }
        (ended, needs)
    }

    async fn fail(&self, claim: &Claim, say: &dyn Fn(&str), reason: Reason, detail: &str) -> Ended {
        say(&format!("reporting {}: {detail}", reason.code()));
        match self.hub.fail(&claim.id, reason, detail).await {
            ClaimUpdate::Ok { .. } => {}
            ClaimUpdate::Lapsed => say("the hub had already let the claim lapse"),
            ClaimUpdate::Other { error, .. } => {
                say(&format!("could not report the failure: {error}"))
            }
        }
        Ended::Failed(reason)
    }

    async fn steps(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        control: Arc<RunControl>,
        upload_cancel: &Arc<AtomicBool>,
        needs: &mut HashSet<String>,
    ) -> Ended {
        if !http::plain_file_name(&claim.id) {
            return Ended::Dropped(format!(
                "{:?} is not a claim id this runner can use",
                claim.id
            ));
        }
        let for_stats = STATS_NEEDS.contains(&claim.need.as_str());
        if !for_stats && !RUN_NEEDS.contains(&claim.need.as_str()) {
            return Ended::Dropped(format!(
                "the claim's need is {:?}, which this runner does not know how to do",
                claim.need
            ));
        }
        let scratch = Scratch(self.scratch_root.join(&claim.id));
        let _ = std::fs::remove_dir_all(&scratch.0);
        if let Err(e) = std::fs::create_dir_all(&scratch.0) {
            return Ended::Dropped(format!("could not create {}: {e}", scratch.0.display()));
        }
        if for_stats {
            say(&format!(
                "claimed {}, need {}",
                claim.replay.game_id, claim.need
            ));
            return self.stats_steps(claim, halt, say, &scratch.0).await;
        }
        say(&format!(
            "claimed {} ({}), need {}",
            claim.replay.game_id, claim.replay.url, claim.need
        ));

        // The replay.
        let replay = scratch.0.join("replay.sdfz");
        let expect = http::Expect {
            size: Some(claim.replay.size),
            sha256: Some(&claim.replay.sha256),
            md5: None,
        };
        say("fetching the replay");
        let fetched = match unless(
            halt,
            http::download(&self.content.client, &claim.replay.url, &replay, &expect),
        )
        .await
        {
            Ok(fetched) => fetched,
            Err(why) => return Ended::Stopped(why),
        };
        if let Err(e) = fetched {
            return self.fail(claim, say, Reason::NoReplay, &e).await;
        }
        let facts = match job::read_facts(&replay) {
            Ok(facts) if facts.game_id == claim.replay.game_id.to_ascii_lowercase() => facts,
            Ok(facts) => {
                let detail = format!(
                    "the file's game id is {}, not {}",
                    facts.game_id, claim.replay.game_id
                );
                return self.fail(claim, say, Reason::NoReplay, &detail).await;
            }
            Err(e) => {
                let detail = format!("the replay could not be read: {e}");
                return self.fail(claim, say, Reason::NoReplay, &detail).await;
            }
        };

        // What it needs.
        *needs = facts.keys();
        let engine = match unless(halt, job::prepare(&self.content, &facts, say)).await {
            Err(why) => return Ended::Stopped(why),
            Ok(Err((reason, detail))) => return self.fail(claim, say, reason, &detail).await,
            Ok(Ok(engine)) => engine,
        };

        // The run.
        say(&format!(
            "playing the replay back, a match of {} seconds",
            facts.match_seconds
        ));
        let ran = job::run(
            replay.clone(),
            engine,
            self.content.dir.clone(),
            scratch.0.clone(),
            facts.match_seconds,
            control.clone(),
        )
        .await;
        if let Some(why) = halt.why() {
            return Ended::Stopped(why);
        }
        let run = match job::verdict(&ran.run) {
            job::Verdict::Stopped => return Ended::Stopped(halt.why().unwrap_or(Why::Signal)),
            job::Verdict::Fail(reason, detail) => {
                return self.fail(claim, say, reason, &detail).await
            }
            job::Verdict::Reproduced => match ran.run {
                Ok(run) => run,
                Err(e) => return self.fail(claim, say, Reason::Crashed, &e).await,
            },
        };
        say(&format!(
            "reproduced in {:.0} seconds",
            run.report.exit.wall_seconds
        ));

        // The track, made before the log goes so that a recording that cannot
        // be thinned is reported rather than leaving the replay half done.
        say("thinning the recording into a track");
        let thinned = job::thin(&run, &scratch.0, &claim.replay.game_id, control).await;
        if let Some(why) = halt.why() {
            return Ended::Stopped(why);
        }
        let track_bytes = match thinned {
            Ok(bytes) => bytes,
            Err(e) => return self.fail(claim, say, Reason::Crashed, &e).await,
        };
        say(&format!("track is {track_bytes} bytes"));

        // The stats file, from the run's own log and track.
        let raw = run.events.as_deref().unwrap_or_default();
        let events = hub_events(raw);
        let made = stats::make_off_runtime(
            events.clone(),
            unit_defs_of_raw(raw),
            LOGGER_VERSION,
            job::track_path(&scratch.0),
        )
        .await;
        if let Some(why) = halt.why() {
            return Ended::Stopped(why);
        }
        // A file that cannot be made, such as one whose unit counts differ
        // from the log's, takes nothing from the analysis and the track. The
        // claim goes on without it.
        let stats_file = match made {
            Ok(file) => {
                say(&format!("stats file is {} bytes", file.len()));
                Some(file)
            }
            Err(e) => {
                say(&format!("no stats file for this replay: {e}"));
                None
            }
        };

        self.send_results(
            claim,
            halt,
            say,
            &events,
            &scratch.0,
            upload_cancel,
            stats_file.as_deref(),
        )
        .await
    }

    /// Work a `stats` or `newer_stats` claim: fetch the kept log from the hub
    /// and the listed track from its mirror into `scratch`, make the stats
    /// file from the two and send it. No replay, engine, game or map is
    /// fetched. The track goes when `scratch` is removed at the claim's end.
    async fn stats_steps(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        scratch: &Path,
    ) -> Ended {
        let (Some(log), Some(track)) = (&claim.log, &claim.track) else {
            let detail = format!(
                "the hub's {} claim has no log or no track to make the stats file from",
                claim.need
            );
            return self.fail(claim, say, Reason::NoReplay, &detail).await;
        };
        let Some(logger_version) = log.logger_version else {
            let detail = format!(
                "the hub's {} claim does not say which logger version wrote the kept log (log.logger_version), so the stats file cannot be stamped with it",
                claim.need
            );
            return self.fail(claim, say, Reason::NoReplay, &detail).await;
        };

        say("fetching the kept log");
        let events = match unless(halt, self.hub.log(&log.url)).await {
            Err(why) => return Ended::Stopped(why),
            Ok(LogAnswer::Log(events)) => events,
            Ok(LogAnswer::Lapsed) => return Ended::Stopped(Why::Lapsed),
            Ok(LogAnswer::NoLog) => {
                let detail = "the hub keeps no log for this replay";
                return self.fail(claim, say, Reason::NoReplay, detail).await;
            }
            Ok(LogAnswer::Other(why)) => {
                return Ended::Dropped(format!("could not fetch the kept log: {why}"))
            }
        };

        say("fetching the track");
        let path = job::track_path(scratch);
        let expect = http::Expect {
            size: Some(track.size),
            sha256: Some(&track.sha256),
            md5: None,
        };
        match unless(
            halt,
            http::download(&self.content.client, &track.url, &path, &expect),
        )
        .await
        {
            Err(why) => return Ended::Stopped(why),
            Ok(Err(e)) => return self.fail(claim, say, Reason::NoReplay, &e).await,
            Ok(Ok(_)) => {}
        }

        let made = stats::make_off_runtime(events, None, logger_version, path).await;
        if let Some(why) = halt.why() {
            return Ended::Stopped(why);
        }
        let file = match made {
            Ok(file) => file,
            Err(e) => {
                return match stats_failure(&e) {
                    Some(reason) => {
                        let detail = format!("no stats file from this track and log: {e}");
                        self.fail(claim, say, reason, &detail).await
                    }
                    None => Ended::Dropped(format!("could not make the stats file: {e}")),
                }
            }
        };
        say(&format!("stats file is {} bytes", file.len()));
        if let Err(ended) = self.send_stats_or_drop(claim, halt, say, &file).await {
            return ended;
        }
        self.finish(claim).await
    }

    /// Send the log, then the track, then the stats file when there is one,
    /// each once the hub has accepted the one before, and tell the hub the
    /// claim is done.
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn send_results(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        events: &str,
        scratch: &Path,
        upload_cancel: &Arc<AtomicBool>,
        stats_file: Option<&[u8]>,
    ) -> Ended {
        if let Err(ended) = self.send_log(claim, halt, say, events).await {
            return ended;
        }
        if let Err(ended) = self
            .send_track(claim, halt, say, scratch, upload_cancel)
            .await
        {
            return ended;
        }
        if let Some(file) = stats_file {
            if let Err(ended) = self.send_stats(claim, halt, say, file).await {
                return ended;
            }
        }
        self.finish(claim).await
    }

    /// Tell the hub the claim is done.
    pub async fn finish(&self, claim: &Claim) -> Ended {
        match self.hub.done(&claim.id).await {
            ClaimUpdate::Ok { .. } => Ended::Done,
            ClaimUpdate::Lapsed => Ended::Stopped(Why::Lapsed),
            ClaimUpdate::Other { error, .. } => {
                Ended::Dropped(format!("could not tell the hub the claim is done: {error}"))
            }
        }
    }

    /// Send the log and wait out the hub's check.
    async fn send_log(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        events: &str,
    ) -> Result<(), Ended> {
        say(&format!("sending the log, {} bytes", events.len()));
        loop {
            let answer = unless(
                halt,
                send_with_bearer(
                    &self.hub_url,
                    &self.key,
                    &claim.replay.game_id,
                    LOGGER_VERSION,
                    events,
                ),
            )
            .await
            .map_err(Ended::Stopped)?;
            match log_step(&answer) {
                LogStep::Accepted(state) => {
                    say(&format!("the hub's check ended {state}"));
                    return Ok(());
                }
                LogStep::Checking => {
                    say("the hub is checking the log");
                    if let Some(why) = halt::sleep(halt, CHECKING_WAIT).await {
                        return Err(Ended::Stopped(why));
                    }
                }
                LogStep::Refused(reason) => {
                    let detail = format!("the hub refused the analysis: {reason}");
                    return Err(self.fail(claim, say, Reason::Refused, &detail).await);
                }
                LogStep::Drop(why) => return Err(Ended::Dropped(why)),
            }
        }
    }

    /// Send a stats file and wait out the hub's check. A file the hub refuses
    /// fails the claim. One the hub did not take for any other reason, such as
    /// a hub that could not be reached, is left to a later stats claim, as the
    /// analysis and the track are already in.
    pub async fn send_stats(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        file: &[u8],
    ) -> Result<(), Ended> {
        match self.send_stats_or_drop(claim, halt, say, file).await {
            Err(Ended::Dropped(why)) => {
                say(&format!("going on without the stats file: {why}"));
                Ok(())
            }
            other => other,
        }
    }

    /// [`Self::send_stats`] for a claim whose only work is the stats file: a
    /// file the hub did not take lets the claim go.
    async fn send_stats_or_drop(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        file: &[u8],
    ) -> Result<(), Ended> {
        say(&format!("sending the stats file, {} bytes", file.len()));
        loop {
            let answer = unless(
                halt,
                coilbox_hub_client::uploads::stats::send_with_bearer(
                    &self.hub_url,
                    &self.key,
                    &claim.replay.game_id,
                    coilbox_match_stats::STATS_VERSION,
                    file,
                ),
            )
            .await
            .map_err(Ended::Stopped)?;
            match stats_step(&answer) {
                LogStep::Accepted(state) => {
                    say(&format!("the hub's check of the stats file ended {state}"));
                    return Ok(());
                }
                LogStep::Checking => {
                    say("the hub is checking the stats file");
                    if let Some(why) = halt::sleep(halt, CHECKING_WAIT).await {
                        return Err(Ended::Stopped(why));
                    }
                }
                LogStep::Refused(reason) => {
                    let detail = format!("the hub refused the stats file: {reason}");
                    return Err(self.fail(claim, say, Reason::Refused, &detail).await);
                }
                LogStep::Drop(why) => return Err(Ended::Dropped(why)),
            }
        }
    }

    /// Send the track and wait for the hub to list it.
    async fn send_track(
        &self,
        claim: &Claim,
        halt: &Halt,
        say: &(dyn Fn(&str) + Sync),
        scratch: &Path,
        cancel: &Arc<AtomicBool>,
    ) -> Result<(), Ended> {
        let track = job::track_path(scratch);
        let hashed = {
            let track = track.clone();
            tokio::task::spawn_blocking(move || uploads::hash_file(&track)).await
        };
        let (sha256, size) = match hashed {
            Ok(Ok(hashed)) => hashed,
            Ok(Err(e)) => return Err(Ended::Dropped(e)),
            Err(e) => return Err(Ended::Dropped(e.to_string())),
        };
        let request = TrackRequest {
            game_id: claim.replay.game_id.clone(),
            format_version: coilbox_track::FORMAT_VERSION,
            recorder_version: coilbox_track_thin::RECORDER_VERSION,
            sha256,
            size,
        };
        let key = self.key.clone();
        let token = move || -> TokenFuture {
            let key = key.clone();
            Box::pin(async move { Ok(key) })
        };
        let report = |_: &UploadState| {};
        let env = Env {
            hub_url: &self.hub_url,
            token: &token,
            pacing: Pacing::REAL,
            cancel,
            report: &report,
        };
        say(&format!("sending the track, {size} bytes"));
        let state = uploads::run(
            &env,
            UploadState::for_track(claim.id.clone(), &self.hub_url, &request),
            &track,
            &Sending::Track(&request),
        )
        .await;
        match track_step(state.outcome.as_ref(), state.held_already) {
            TrackStep::Listed(note) => {
                say(note);
                Ok(())
            }
            TrackStep::Stopped => Err(Ended::Stopped(halt.why().unwrap_or(Why::Signal))),
            TrackStep::Refused(said) => {
                let detail = format!("the hub refused the track: {said}");
                Err(self.fail(claim, say, Reason::Refused, &detail).await)
            }
            TrackStep::Drop(why) => Err(Ended::Dropped(why)),
        }
    }
}

/// Renew the claim every third of its lease, on this runner's own clock, until
/// the claim ends. A `lapsed` answer raises `halt`.
pub(crate) async fn renew_on_a_timer(hub: Arc<Hub>, id: String, lease_seconds: u64, halt: Halt) {
    let every = Duration::from_secs((lease_seconds / 3).max(1));
    loop {
        if halt::sleep(&halt, every).await.is_some() {
            return;
        }
        match hub.renew(&id).await {
            ClaimUpdate::Ok { .. } => say::line(Some(&id), "renewed the claim"),
            ClaimUpdate::Lapsed => {
                say::line(Some(&id), "the hub says the claim has lapsed");
                halt.raise(Why::Lapsed);
                return;
            }
            // The next renew may get through. The lease outlasts two missed
            // renews.
            ClaimUpdate::Other { error, .. } => {
                say::line(Some(&id), &format!("could not renew the claim: {error}"));
            }
        }
    }
}

/// What to do after an analysis answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LogStep {
    /// The hub accepted it: `kept`, `agreed` or `older`. An analysis for a
    /// replay that already has one ends `agreed` or `older`.
    Accepted(String),
    /// Still being checked. Send again after a wait.
    Checking,
    /// The check refused it, for this reason.
    Refused(String),
    /// Let the claim go: the hub could not be asked, or answered something
    /// this runner does not know.
    Drop(String),
}

pub fn log_step(answer: &AnalysisAnswer) -> LogStep {
    match answer {
        AnalysisAnswer::Sent { state, reason, .. } => match state.as_str() {
            "kept" | "agreed" | "older" => LogStep::Accepted(state.clone()),
            "checking" => LogStep::Checking,
            "refused" => {
                LogStep::Refused(reason.clone().unwrap_or_else(|| "no reason given".into()))
            }
            other => LogStep::Drop(format!("the hub answered an analysis state of {other}")),
        },
        AnalysisAnswer::Stopped { code, said, .. } => {
            LogStep::Drop(format!("the analysis was not sent ({code}): {said}"))
        }
    }
}

/// What to do after a stats file answer. `kept` and `older` both mean the hub
/// accepted the file.
pub fn stats_step(answer: &StatsAnswer) -> LogStep {
    match answer {
        StatsAnswer::Sent { state, reason, .. } => match state.as_str() {
            "kept" | "older" => LogStep::Accepted(state.clone()),
            "checking" => LogStep::Checking,
            "refused" => {
                LogStep::Refused(reason.clone().unwrap_or_else(|| "no reason given".into()))
            }
            other => LogStep::Drop(format!("the hub answered a stats state of {other}")),
        },
        StatsAnswer::Stopped { code, said, .. } => {
            LogStep::Drop(format!("the stats file was not sent ({code}): {said}"))
        }
    }
}

/// The failure to report when a stats claim's file cannot be made. A track
/// with no unit types, one that cannot be read, or one that disagrees with the
/// kept log is `track_unusable`, so the hub offers the replay for a newer
/// track. A problem on this machine is no fault of the track: `None` lets the
/// claim go.
pub fn stats_failure(e: &StatsError) -> Option<Reason> {
    match e {
        StatsError::Io(_) | StatsError::Json(_) => None,
        _ => Some(Reason::TrackUnusable),
    }
}

/// What to do after a track upload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrackStep {
    Listed(&'static str),
    Stopped,
    Refused(String),
    Drop(String),
}

/// A track the hub lists, or holds an equal or newer one of, is done. A
/// refusal by the hub's check is reported, and anything else is let go.
pub fn track_step(outcome: Option<&Outcome>, held_already: bool) -> TrackStep {
    match outcome {
        Some(Outcome::Listed) if held_already => {
            TrackStep::Listed("the hub already holds this track or a newer one")
        }
        Some(Outcome::Listed) => TrackStep::Listed("the hub lists the track"),
        Some(Outcome::Cancelled) => TrackStep::Stopped,
        Some(Outcome::Stopped {
            source: Source::Hub,
            code,
            said,
            ..
        }) if code == "not_kept" || code.starts_with("refused_") || code == "unknown_format" => {
            TrackStep::Refused(said.clone())
        }
        Some(Outcome::Stopped { code, said, .. }) => {
            TrackStep::Drop(format!("the track was not sent ({code}): {said}"))
        }
        None => TrackStep::Drop("the upload ended with no outcome".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(state: &str, reason: Option<&str>) -> AnalysisAnswer {
        AnalysisAnswer::Sent {
            id: Some(1),
            state: state.into(),
            reason: reason.map(str::to_string),
            again: false,
        }
    }

    #[test]
    fn an_analysis_goes_on_waits_or_is_refused_by_its_state() {
        for state in ["kept", "agreed", "older"] {
            assert_eq!(
                log_step(&sent(state, None)),
                LogStep::Accepted(state.into())
            );
        }
        assert_eq!(log_step(&sent("checking", None)), LogStep::Checking);
        assert_eq!(
            log_step(&sent("refused", Some("total_mismatch"))),
            LogStep::Refused("total_mismatch".into())
        );
        assert!(matches!(
            log_step(&sent("new_state", None)),
            LogStep::Drop(_)
        ));
        let stopped = AnalysisAnswer::Stopped {
            source: Source::Hub,
            code: "unreachable".into(),
            status: None,
            said: "down".into(),
        };
        assert!(matches!(log_step(&stopped), LogStep::Drop(_)));
    }

    #[test]
    fn a_stats_file_goes_on_waits_or_is_refused_by_its_state() {
        for state in ["kept", "older"] {
            assert_eq!(
                stats_step(&sent(state, None)),
                LogStep::Accepted(state.into())
            );
        }
        assert_eq!(stats_step(&sent("checking", None)), LogStep::Checking);
        assert_eq!(
            stats_step(&sent("refused", Some("count_mismatch"))),
            LogStep::Refused("count_mismatch".into())
        );
        assert!(matches!(
            stats_step(&sent("agreed", None)),
            LogStep::Drop(_)
        ));
    }

    fn stopped(source: Source, code: &str) -> Outcome {
        Outcome::Stopped {
            source,
            code: code.into(),
            status: None,
            said: "words".into(),
            duplicate: None,
        }
    }

    #[test]
    fn a_track_is_done_refused_or_let_go() {
        assert!(matches!(
            track_step(Some(&Outcome::Listed), false),
            TrackStep::Listed(_)
        ));
        assert!(matches!(
            track_step(Some(&Outcome::Listed), true),
            TrackStep::Listed(_)
        ));
        assert_eq!(
            track_step(Some(&Outcome::Cancelled), false),
            TrackStep::Stopped
        );
        assert_eq!(
            track_step(Some(&stopped(Source::Hub, "not_kept")), false),
            TrackStep::Refused("words".into())
        );
        assert!(matches!(
            track_step(Some(&stopped(Source::Hub, "unreachable")), false),
            TrackStep::Drop(_)
        ));
        assert!(matches!(
            track_step(Some(&stopped(Source::Mirror, "hash_mismatch")), false),
            TrackStep::Drop(_)
        ));
        assert!(matches!(track_step(None, false), TrackStep::Drop(_)));
    }

    #[test]
    fn leftover_scratch_folders_are_cleared() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("old-claim/run")).unwrap();
        std::fs::write(root.path().join("old-claim/run/x"), b"x").unwrap();
        clear_scratch(root.path());
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
        {
            let scratch = Scratch(root.path().join("c"));
            std::fs::create_dir_all(&scratch.0).unwrap();
        }
        assert!(!root.path().join("c").exists());
    }
}
