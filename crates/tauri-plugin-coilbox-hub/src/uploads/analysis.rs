//! Sending a replay's analysis to the hub (issue #5495).
//!
//! The post and its retries are in `coilbox-hub-client`. This module is the
//! app's part: the consent check and the signed in token.

use coilbox_hub_client::retry::RETRY_BACKOFF;
use coilbox_hub_client::uploads::analysis::send;
pub use coilbox_hub_client::uploads::analysis::AnalysisAnswer;

use super::signed_in_token;
use crate::consent::AssetUploadConsent;

/// Send an analysis as whoever is signed in to this hub. `consent` must admit
/// an analysis of this match.
pub async fn send_signed_in(
    hub_url: String,
    game_id: &str,
    logger_version: u32,
    events: &str,
    consent: &AssetUploadConsent,
) -> Result<AnalysisAnswer, String> {
    consent.admits_analysis(game_id)?;
    let token = signed_in_token(hub_url.clone());
    Ok(send(
        &hub_url,
        &token,
        RETRY_BACKOFF,
        game_id,
        logger_version,
        events,
    )
    .await)
}
