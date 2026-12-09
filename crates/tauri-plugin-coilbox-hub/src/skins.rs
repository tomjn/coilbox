//! Adding a skin listing to the hub (issue #5805).
//!
//! `POST <hub>/api/v1/skins` with the same bearer token a publish carries. The
//! contract is `hub-php/docs/skin-listings.md` in tomjn/coilbox-hub. The hub
//! reads `skin.json` from the repo's latest release and keeps none of the
//! skin's files.
//!
//! As with a publish, the hub's answer is passed back unjudged and
//! `src/hub/skinListing.ts` reads it.

use serde::Serialize;

use crate::endpoint::api_url;
use crate::publish::{self, Answer};

/// The route that takes a listing.
const SKINS_PATH: &str = "/api/v1/skins";

/// What goes in the request body.
#[derive(Debug, Serialize)]
pub struct Listing {
    /// `owner/name` on GitHub.
    pub repo: String,
}

fn skins_url(hub_url: &str) -> Result<String, String> {
    api_url(hub_url, SKINS_PATH, "Adding a skin")
}

/// Add a listing, as the signed-in account.
pub async fn add(hub_url: &str, listing: &Listing) -> Result<Answer, String> {
    let url = skins_url(hub_url)?;
    publish::post_signed_in(hub_url, &url, listing).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::HaveServer;
    use serde_json::json;

    #[tokio::test]
    async fn a_skin_goes_with_the_token_and_only_its_repo() {
        let created = json!({ "id": "abc", "page_url": "https://hub.example/skin/abc" });
        let server = HaveServer::answering(201, created.clone());
        let hub = server.url().replace("/api/v1/assets/have", "");
        let url = skins_url(&hub).unwrap();
        let listing = Listing {
            repo: "someone/core-prime".into(),
        };

        let answer = publish::post(&hub, &url, "an-access-token", &listing)
            .await
            .unwrap();

        assert_eq!(answer.status, 201);
        assert_eq!(answer.body, Some(created));
        let headers = server.last_headers();
        assert!(headers.starts_with("post /api/v1/skins "), "{headers}");
        assert!(headers.contains("authorization: bearer an-access-token"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&server.last_body()).unwrap(),
            json!({ "repo": "someone/core-prime" })
        );
    }
}
