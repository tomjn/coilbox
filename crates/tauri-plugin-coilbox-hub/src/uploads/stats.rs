//! Sending a replay's match stats file to the hub (issue #5647).
//!
//! The post and its retries are in `coilbox-hub-client`. This module is the
//! app's part: the consent check, reading the stored file and the signed in
//! token.

use std::path::Path;

use coilbox_hub_client::retry::RETRY_BACKOFF;
use coilbox_hub_client::uploads::stats::send;
pub use coilbox_hub_client::uploads::stats::StatsAnswer;

use super::signed_in_token;
use crate::consent::AssetUploadConsent;

/// Send the stats file at `path` as whoever is signed in to this hub. `consent`
/// must admit this match's stats, and the file must be the one the app keeps
/// for this match, named `<game id>.stats.json.gz`.
pub async fn send_signed_in(
    hub_url: String,
    game_id: &str,
    path: &Path,
    stats_version: u32,
    consent: &AssetUploadConsent,
) -> Result<StatsAnswer, String> {
    consent.admits_stats(game_id)?;
    if !is_stats_file_of(path, game_id) {
        return Err(format!(
            "{} is not the match stats file of {game_id}.",
            path.display()
        ));
    }
    // Small enough to read on this thread: the largest measured is 65,440 bytes.
    let file =
        std::fs::read(path).map_err(|e| format!("Could not read the match stats file: {e}"))?;
    let token = signed_in_token(hub_url.clone());
    Ok(send(
        &hub_url,
        &token,
        RETRY_BACKOFF,
        game_id,
        stats_version,
        &file,
    )
    .await)
}

/// Whether `path` names this match's stats file, as the content plugin stores
/// it, so nothing else on disk can be sent this way.
fn is_stats_file_of(path: &Path, game_id: &str) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name == format!("{game_id}.stats.json.gz"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::consent::SendSubject;

    const ID: &str = "00112233445566778899aabbccddeeff";

    #[test]
    fn only_the_match_s_own_stats_file_is_sent() {
        let dir = Path::new("/data/content/replay-stats");
        assert!(is_stats_file_of(
            &dir.join(format!("{ID}.stats.json.gz")),
            ID
        ));
        assert!(!is_stats_file_of(&dir.join(format!("{ID}.cbtrack")), ID));
        assert!(!is_stats_file_of(
            &dir.join("ffeeddccbbaa99887766554433221100.stats.json.gz"),
            ID
        ));
        assert!(!is_stats_file_of(Path::new("/etc/passwd"), ID));
    }

    #[tokio::test]
    async fn a_file_that_is_not_the_match_s_stats_is_refused_before_any_send() {
        let consent =
            AssetUploadConsent::for_test_subject(SendSubject::Stats { game_id: ID.into() });
        let said = send_signed_in(
            "http://127.0.0.1:9".into(),
            ID,
            Path::new("/etc/passwd"),
            6,
            &consent,
        )
        .await
        .unwrap_err();
        assert!(said.contains("not the match stats file"), "{said}");
    }
}
