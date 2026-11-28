//! Adding a widget listing to the hub (issue #5553).
//!
//! `POST <hub>/api/v1/widgets` with the same bearer token a publish carries. The
//! contract is `hub-php/docs/widget-listings.md` in tomjn/coilbox-hub. The hub
//! keeps no copy of the widget: it fetches `source_url` once to check it.
//!
//! As with a publish, the hub's answer is passed back unjudged and
//! `src/hub/widgetListing.ts` words it.

use serde::{Deserialize, Serialize};

use crate::endpoint::api_url;
use crate::publish::{self, Answer};

/// The route that takes a listing.
const WIDGETS_PATH: &str = "/api/v1/widgets";

/// What goes in the request body, by the hub's field names.
#[derive(Debug, Deserialize, Serialize)]
pub struct Listing {
    /// The address in the file's `@updateURL` header, exactly as written there.
    pub source_url: String,
    /// Game shortnames, as the hub's games list spells them.
    pub games: Vec<String>,
    pub title: String,
    pub description: String,
    pub author: String,
    pub licence: String,
}

fn widgets_url(hub_url: &str) -> Result<String, String> {
    api_url(hub_url, WIDGETS_PATH, "Adding a widget")
}

/// Add a listing, as the signed-in account.
pub async fn add(hub_url: &str, listing: &Listing) -> Result<Answer, String> {
    let url = widgets_url(hub_url)?;
    publish::post_signed_in(hub_url, &url, listing).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::HaveServer;
    use serde_json::json;

    fn listing() -> Listing {
        Listing {
            source_url: "https://example.com/unit_ranges.lua".into(),
            games: vec!["byar".into()],
            title: "Unit ranges".into(),
            description: "".into(),
            author: "Someone".into(),
            licence: "GPLv2".into(),
        }
    }

    /// Send to a stand-in hub that answers this, and hand back what it saw.
    async fn sent_to(status: u16, body: serde_json::Value) -> (Answer, HaveServer) {
        let server = HaveServer::answering(status, body);
        let hub = server.url().replace("/api/v1/assets/have", "");
        let url = widgets_url(&hub).unwrap();
        let answer = publish::post(&hub, &url, "an-access-token", &listing())
            .await
            .unwrap();
        (answer, server)
    }

    #[tokio::test]
    async fn a_listing_goes_with_the_token_and_the_hubs_field_names() {
        let created = json!({ "id": "abc", "page_url": "https://hub.example/widget/abc" });
        let (answer, server) = sent_to(201, created.clone()).await;

        assert_eq!(answer.status, 201);
        assert_eq!(answer.body, Some(created));
        let headers = server.last_headers();
        assert!(headers.starts_with("post /api/v1/widgets "), "{headers}");
        assert!(headers.contains("authorization: bearer an-access-token"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&server.last_body()).unwrap(),
            json!({
                "source_url": "https://example.com/unit_ranges.lua",
                "games": ["byar"],
                "title": "Unit ranges",
                "description": "",
                "author": "Someone",
                "licence": "GPLv2",
            })
        );
    }

    #[tokio::test]
    async fn a_refusal_comes_back_with_its_status_and_body() {
        let refused = json!({ "error": "No header.", "reason": "no_header" });
        let (answer, _) = sent_to(422, refused.clone()).await;

        assert_eq!(answer.status, 422);
        assert_eq!(answer.body, Some(refused));
    }

    #[tokio::test]
    async fn an_existing_listing_comes_back_with_the_refusal() {
        let taken = json!({
            "error": "Another listing already has that address.",
            "reason": "duplicate",
            "widget": { "id": "abc", "page_url": "https://hub.example/widget/abc" },
        });
        let (answer, _) = sent_to(409, taken.clone()).await;

        assert_eq!(answer.status, 409);
        assert_eq!(answer.body, Some(taken));
    }

    #[test]
    fn a_token_is_not_sent_over_plain_http() {
        assert!(widgets_url("http://hub.example").is_err());
    }
}
