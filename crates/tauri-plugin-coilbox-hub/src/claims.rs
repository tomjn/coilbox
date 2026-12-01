//! Claiming a player's hub page (issue #5580).
//!
//! `POST <hub>/api/v1/players/claims` with the same bearer token a publish
//! carries. The contract is `hub-php/docs/player-claims.md` in tomjn/coilbox-hub.
//! The hub cannot check a lobby sign-in, so it takes Coilbox's word that the
//! account is the one signed in to that lobby server. The webview only asks for
//! the account it holds a live connection as.
//!
//! As with a publish, the hub's answer is passed back unjudged and
//! `src/hub/playerClaim.ts` words it.

use serde::{Deserialize, Serialize};

use crate::endpoint::api_url;
use crate::publish::{self, Answer};

/// The route that takes a claim.
const CLAIMS_PATH: &str = "/api/v1/players/claims";

/// What goes in the request body, by the hub's field names.
#[derive(Debug, Deserialize, Serialize)]
pub struct Claim {
    /// The lobby server's host name, as Coilbox connected to it.
    pub host: String,
    pub port: u16,
    /// The `userId` the lobby server gave the signed in user, above 0.
    pub account: u64,
}

fn claims_url(hub_url: &str) -> Result<String, String> {
    api_url(hub_url, CLAIMS_PATH, "Claiming a player page")
}

/// Claim a player page, as the signed-in hub account.
pub async fn claim(hub_url: &str, claim: &Claim) -> Result<Answer, String> {
    if claim.host.trim().is_empty() || claim.port == 0 || claim.account == 0 {
        return Err("A claim needs a lobby server's host and port and an account number.".into());
    }
    let url = claims_url(hub_url)?;
    publish::post_signed_in(hub_url, &url, claim).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::HaveServer;
    use serde_json::json;

    fn claim_of_4001() -> Claim {
        Claim {
            host: "lobby.example.org".into(),
            port: 8200,
            account: 4001,
        }
    }

    /// Send to a stand-in hub that answers this, and hand back what it saw.
    async fn sent_to(status: u16, body: serde_json::Value) -> (Answer, HaveServer) {
        let server = HaveServer::answering(status, body);
        let hub = server.url().replace("/api/v1/assets/have", "");
        let url = claims_url(&hub).unwrap();
        let answer = publish::post(&hub, &url, "an-access-token", &claim_of_4001())
            .await
            .unwrap();
        (answer, server)
    }

    #[tokio::test]
    async fn a_claim_goes_with_the_token_and_the_hubs_field_names() {
        let claimed = json!({ "state": "claimed", "page": "https://hub.example/players/x/4001" });
        let (answer, server) = sent_to(200, claimed.clone()).await;

        assert_eq!(answer.status, 200);
        assert_eq!(answer.body, Some(claimed));
        let headers = server.last_headers();
        assert!(
            headers.starts_with("post /api/v1/players/claims "),
            "{headers}"
        );
        assert!(headers.contains("authorization: bearer an-access-token"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&server.last_body()).unwrap(),
            json!({ "host": "lobby.example.org", "port": 8200, "account": 4001 })
        );
    }

    #[tokio::test]
    async fn a_refusal_comes_back_with_its_status_and_body() {
        let refused = json!({ "error": "The hub does not know a lobby server at that address." });
        let (answer, _) = sent_to(404, refused.clone()).await;

        assert_eq!(answer.status, 404);
        assert_eq!(answer.body, Some(refused));
    }

    #[test]
    fn a_token_is_not_sent_over_plain_http() {
        assert!(claims_url("http://hub.example").is_err());
    }

    #[tokio::test]
    async fn an_account_of_zero_is_refused_before_anything_is_sent() {
        let said = claim(
            "http://127.0.0.1:9",
            &Claim {
                account: 0,
                ..claim_of_4001()
            },
        )
        .await
        .unwrap_err();
        assert!(said.contains("account number"), "{said}");
    }
}
