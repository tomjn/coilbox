//! Signing in to the Coilbox hub with Discord, GitHub, Twitch or whichever
//! providers the hub lists.
//!
//! The flow itself is `coilbox-oauth`, the same one the lobby uses. What is here is
//! the part that is the hub's own.
//!
//! The hub does not run its own accounts. It hands them to a Supabase project,
//! which hands them to a provider such as Discord. `GET <hub>/api/v1/auth` says
//! where to sign in, and it is the only thing about the account service this
//! build knows. A current hub lists sign-in endpoints of its own, which pass each
//! request on to the project. An older one names the project and its key, and
//! coilbox signs in to Supabase directly. There is deliberately no built-in
//! fallback: a hub whose `/api/v1/auth` does not answer cannot be signed in to, and
//! says so, rather than quietly signing the user in to somebody else's project.
//!
//! No token leaves this process. The refresh token goes to the OS keychain and the
//! access token stays in memory, exactly as the lobby's does. The frontend learns
//! whether it is signed in and as whom, and nothing else, because a token in
//! frontend JavaScript is a token any script injected into the webview can read.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use coilbox_oauth::{
    post_token, AuthError, AuthRequest, TokenBody, TokenRequest, TokenResponse, HTTP_TIMEOUT,
};
use serde::Serialize;
use serde_json::{json, Value};
use url::Url;

use crate::endpoint::{api_url, json_client, read_capped, unreachable_message};

/// The hub route that says which account service to use. The one address here that
/// is not read from somewhere else, and it hangs off the configured hub base rather
/// than off any address of its own.
const DISCOVERY_PATH: &str = "/api/v1/auth";

/// The envelope that route answers with, from `app/api/v1/auth` in tomjn/coilbox-hub.
const AUTH_FORMAT: &str = "coilbox-hub-auth";

/// The version of that route this build was written against. A higher one is
/// refused, because a shipped desktop build sits on disk for months and guessing at
/// a newer service is worse than saying so.
const AUTH_VERSION: u64 = 1;

/// What a hub offers when its document names no providers. Every hub before
/// tomjn/coilbox-hub#522 signed in with Discord alone.
const DEFAULT_PROVIDER: &str = "discord";

/// The hub route that answers with the display name the signed in person set on
/// the hub (tomjn/coilbox-hub#522).
const PROFILE_PATH: &str = "/api/v1/profile";

/// Longest profile answer read. It is one short name, so anything near this is
/// not the hub's profile route.
const PROFILE_LIMIT: usize = 16 * 1024;

/// The keychain's service name for a hub account.
///
/// A synthetic name in the vault the lobby already uses, rather than a vault of its
/// own. The keychain crate is a `{service, account}` pair over `keyring` and has
/// nothing lobby-specific in it beyond its name, and its name reaches into the ACL
/// identifier, the capability files and the frontend's invoke strings. Renaming it
/// would touch all three to store one more entry.
const SERVICE: &str = "coilbox-hub";

/// How a hub signs its users in.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HubAuth {
    service: AccountService,
    /// The hub's digest of the asset vocabulary, when it serves one (issue #1708).
    /// `None` from a hub that has not shipped tomjn/coilbox-hub#165, which says
    /// nothing about whether this build agrees with it.
    asset_vocabulary: Option<String>,
    /// The Supabase provider ids to offer, in the hub's order.
    providers: Vec<String>,
}

/// Where the browser is sent and the token requests go.
#[derive(Clone, Debug, PartialEq, Eq)]
enum AccountService {
    /// The hub's own sign-in routes (tomjn/coilbox-hub#611). The hub passes each
    /// request on to its Supabase project and adds the key itself, so coilbox
    /// sends none. Every address is on the hub.
    Hub {
        authorize: Url,
        token: Url,
        /// Ends the session on the hub (issue #5278). `None` from a hub that lists
        /// no such route, which still signs in and out as it always did.
        ///
        /// Boxed so this variant is not much larger than the Supabase one.
        logout: Option<Box<Url>>,
    },
    /// Supabase Auth itself, for a hub from before tomjn/coilbox-hub#611 that
    /// lists no endpoints of its own.
    Supabase {
        url: String,
        /// The project's publishable key. Public by design: it identifies the
        /// project on every request and grants nothing on its own.
        publishable_key: String,
    },
}

impl HubAuth {
    /// The address the browser is sent to, before the query is added.
    fn authorize_endpoint(&self) -> Result<Url, AuthError> {
        match &self.service {
            AccountService::Hub { authorize, .. } => Ok(authorize.clone()),
            AccountService::Supabase { url, .. } => Url::parse(&format!("{url}/auth/v1/authorize"))
                .map_err(|e| {
                    AuthError::Discovery(format!(
                        "the hub named an account service that is not a URL: {e}"
                    ))
                }),
        }
    }

    /// The headers a token request needs: none for the hub, and for Supabase the
    /// pair supabase-js sends.
    fn headers(&self) -> Vec<(&'static str, String)> {
        match &self.service {
            AccountService::Hub { .. } => Vec::new(),
            AccountService::Supabase {
                publishable_key, ..
            } => vec![
                ("apikey", publishable_key.clone()),
                ("authorization", format!("Bearer {publishable_key}")),
            ],
        }
    }

    fn token_endpoint(&self, grant_type: &str) -> String {
        match &self.service {
            AccountService::Hub { token, .. } => {
                let mut url = token.clone();
                url.query_pairs_mut().append_pair("grant_type", grant_type);
                url.into()
            }
            AccountService::Supabase { url, .. } => {
                format!("{url}/auth/v1/token?grant_type={grant_type}")
            }
        }
    }
}

/// Who is signed in. No token, and nothing the frontend cannot already see on the
/// hub's own pages.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Identity {
    pub id: String,
    pub name: String,
    pub avatar_url: Option<String>,
}

// ---------------------------------------------------------------- discovery

/// The hub base with any trailing slashes taken off, which is both the keychain
/// account name and the base every hub address is built from. Two settings that
/// differ only by a trailing slash are the same hub, and should not be two
/// sign-ins.
fn account_key(hub_url: &str) -> String {
    hub_url.trim_end_matches('/').to_owned()
}

/// The host of a URL, for a message, or the URL itself if it will not parse.
fn host_of(url: &str) -> String {
    Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_owned))
        .unwrap_or_else(|| url.to_owned())
}

/// Read what `/api/v1/auth` answered. Split out from the request so every refusal
/// can be tested without a server, the way `src/hub/api.ts` reads its two routes.
fn read_auth_document(hub_url: &str, status: u16, body: &str) -> Result<HubAuth, AuthError> {
    let host = host_of(hub_url);
    if status == 404 {
        return Err(AuthError::Discovery(format!(
            "The hub at {host} does not offer signing in."
        )));
    }
    if !(200..300).contains(&status) {
        return Err(AuthError::Discovery(format!(
            "The hub at {host} could not say how to sign in (HTTP {status})."
        )));
    }
    let not_a_hub = || {
        AuthError::Discovery(
            "That address answered, but it is not a coilbox hub. Check the hub address in Settings."
                .into(),
        )
    };
    let doc: Value = serde_json::from_str(body).map_err(|_| not_a_hub())?;
    if doc.get("format").and_then(Value::as_str) != Some(AUTH_FORMAT) {
        return Err(not_a_hub());
    }
    match doc.get("version").and_then(Value::as_u64) {
        Some(version) if version <= AUTH_VERSION => {}
        Some(_) => {
            return Err(AuthError::Discovery(
                "This hub is newer than this copy of coilbox understands. Update coilbox to sign in to it."
                    .into(),
            ))
        }
        None => return Err(not_a_hub()),
    }

    let field = |name: &str| {
        doc.get(name)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let endpoint = |name: &str| {
        doc.get("endpoints")
            .and_then(|e| e.get(name))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
    };
    let service = match (endpoint("authorize"), endpoint("token")) {
        (Some(authorize), Some(token)) => AccountService::Hub {
            authorize: hub_endpoint(hub_url, authorize)?,
            token: hub_endpoint(hub_url, token)?,
            // A logout route that is not on the hub is ignored rather than
            // refused. Nothing about signing in depends on it, and the access
            // token is only ever sent to a route on the hub.
            logout: endpoint("logout")
                .and_then(|path| hub_endpoint(hub_url, path).ok())
                .map(Box::new),
        },
        _ => read_supabase(hub_url, field("supabase_url"), field("publishable_key"))?,
    };
    Ok(HubAuth {
        service,
        asset_vocabulary: field("asset_vocabulary"),
        providers: read_providers(doc.get("providers")),
    })
}

/// Resolve an endpoint path the document names against the hub.
///
/// The browser and the PKCE verifier go to these addresses, so one that is not a
/// path on the hub itself is refused. A document that could name any address
/// would let whoever wrote it put a sign-in page of their choosing in front of
/// the user.
fn hub_endpoint(hub_url: &str, path: &str) -> Result<Url, AuthError> {
    let refused = || {
        AuthError::Discovery(format!(
            "The hub at {} named a sign-in address that is not on the hub.",
            host_of(hub_url)
        ))
    };
    if !path.starts_with('/') {
        return Err(refused());
    }
    let resolved = api_url(hub_url, path, "Signing in").map_err(AuthError::Discovery)?;
    let resolved = Url::parse(&resolved).map_err(|_| refused())?;
    let hub = Url::parse(&account_key(hub_url)).map_err(|_| refused())?;
    if resolved.origin() != hub.origin() {
        return Err(refused());
    }
    Ok(resolved)
}

/// The Supabase project a hub from before tomjn/coilbox-hub#611 names.
fn read_supabase(
    hub_url: &str,
    supabase_url: Option<String>,
    publishable_key: Option<String>,
) -> Result<AccountService, AuthError> {
    let host = host_of(hub_url);
    let supabase_url = supabase_url.ok_or_else(|| {
        AuthError::Discovery(format!(
            "The hub at {host} did not say which account service to sign in through."
        ))
    })?;
    // The address the browser is about to be sent to, so it has to be one a browser
    // can follow. Which project it names is the hub's to decide, and trusting the
    // hub with that is the same trust as pointing coilbox at it in the first place.
    let scheme = Url::parse(&supabase_url)
        .map(|u| u.scheme().to_owned())
        .unwrap_or_default();
    if scheme != "https" && scheme != "http" {
        return Err(AuthError::Discovery(format!(
            "The hub at {host} named an account service coilbox cannot open."
        )));
    }
    let publishable_key = publishable_key.ok_or_else(|| {
        AuthError::Discovery(format!(
            "The hub at {host} named an account service but no key to reach it with."
        ))
    })?;
    Ok(AccountService::Supabase {
        url: supabase_url.trim_end_matches('/').to_owned(),
        publishable_key,
    })
}

/// The providers a document lists, or Discord alone when it lists none, which is
/// what a hub from before tomjn/coilbox-hub#522 means.
///
/// Each id ends up in the address the browser is sent to, so one that is not a
/// plain Supabase provider id is dropped rather than passed through.
fn read_providers(field: Option<&Value>) -> Vec<String> {
    let Some(listed) = field.and_then(Value::as_array) else {
        return vec![DEFAULT_PROVIDER.to_owned()];
    };
    let mut providers: Vec<String> = Vec::new();
    for id in listed.iter().filter_map(Value::as_str) {
        let plain = !id.is_empty()
            && id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-');
        if plain && !providers.iter().any(|p| p == id) {
            providers.push(id.to_owned());
        }
    }
    providers
}

/// Which providers this hub offers to sign in with, in the order to offer them.
pub async fn providers(hub_url: &str) -> Result<Vec<String>, AuthError> {
    Ok(discover(hub_url).await?.providers)
}

/// Is this build making pictures to a vocabulary the hub has moved on from
/// (issue #1708)?
///
/// Only two digests that are both there and different are a mismatch. A hub that
/// says nothing has not shipped tomjn/coilbox-hub#165, or is somebody's own hub,
/// and silence is not disagreement. Coilbox reads this to say so, never to change
/// what it encodes: `encode_profile` names bytes, so a build that followed a
/// number it was handed at runtime would make one profile name mean two things.
fn behind_hub_vocabulary(hub_says: Option<&str>, ours: &str) -> bool {
    matches!(hub_says, Some(theirs) if theirs != ours)
}

/// Ask the hub whether this build's vocabulary is the one it takes.
///
/// `false` for every kind of not knowing: a hub that serves no digest, a request
/// that failed, a document that will not read. This only ever adds a sentence to a
/// message somebody is already getting, so guessing at it would be worse than
/// leaving the original words alone.
pub async fn is_behind_hub_vocabulary(hub_url: &str) -> bool {
    match discover(hub_url).await {
        Ok(auth) => behind_hub_vocabulary(
            auth.asset_vocabulary.as_deref(),
            coilbox_assets::vocabulary_digest(),
        ),
        Err(_) => false,
    }
}

/// Ask the hub which Supabase project to sign in through.
///
/// Not cached. It is one small request per sign-in or refresh, and caching it would
/// mean a hub that has moved its project stays wrong until the app restarts.
pub async fn discover(hub_url: &str) -> Result<HubAuth, AuthError> {
    let url = format!("{}{DISCOVERY_PATH}", account_key(hub_url));
    let client = coilbox_http::builder()
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| AuthError::Http(e.to_string()))?;
    let resp = client
        .get(&url)
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| AuthError::Http(e.to_string()))?;
    let status = resp.status().as_u16();
    let body = resp
        .text()
        .await
        .map_err(|e| AuthError::Http(e.to_string()))?;
    read_auth_document(hub_url, status, &body)
}

// ----------------------------------------------------------------- identity

/// Who each hub account belongs to, for the life of the process. Learned from the
/// token answer, which carries the user beside the tokens, so knowing who you are
/// costs no extra request.
static IDENTITIES: OnceLock<Mutex<HashMap<String, Identity>>> = OnceLock::new();

fn identities() -> &'static Mutex<HashMap<String, Identity>> {
    IDENTITIES.get_or_init(Default::default)
}

/// The user Supabase returned beside the tokens, if it returned one.
///
/// This is only the fallback for a hub that does not serve a display name (see
/// [`fetch_display_name`]). Each provider fills `user_metadata` differently, so the
/// name is the first of the fields it might land in. The email is the last resort
/// and the least welcome to show, which is why it is last.
fn identity_from(extra: &Value) -> Option<Identity> {
    let user = extra.get("user")?;
    let id = user.get("id").and_then(Value::as_str)?.to_owned();
    let metadata = user.get("user_metadata");
    let named = |name: &str| {
        metadata
            .and_then(|m| m.get(name))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let name = named("full_name")
        .or_else(|| named("name"))
        .or_else(|| named("user_name"))
        .or_else(|| named("preferred_username"))
        .or_else(|| {
            user.get("email")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "Your hub account".to_owned());
    Some(Identity {
        id,
        name,
        avatar_url: named("avatar_url"),
    })
}

/// Keep whoever the last token answer named.
fn remember_identity(account: &str, answer: &TokenResponse) -> Option<Identity> {
    let identity = identity_from(&answer.extra)?;
    identities()
        .lock()
        .unwrap()
        .insert(account.to_owned(), identity.clone());
    Some(identity)
}

/// The display name each hub account set on the hub, for the life of the process.
/// Kept apart from [`IDENTITIES`] because every token refresh rewrites those from
/// the provider's metadata, and that must not undo the name the hub gave.
static DISPLAY_NAMES: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

fn display_names() -> &'static Mutex<HashMap<String, String>> {
    DISPLAY_NAMES.get_or_init(Default::default)
}

/// Who is signed in to this hub, as far as this process already knows, without
/// asking anybody. The name is the hub's own when it has said one.
pub fn cached_identity(hub_url: &str) -> Option<Identity> {
    let account = account_key(hub_url);
    let mut identity = identities().lock().unwrap().get(&account).cloned()?;
    if let Some(name) = display_names().lock().unwrap().get(&account) {
        identity.name = name.clone();
    }
    Some(identity)
}

/// Read what `/api/v1/profile` answered: the name, or `None` for anything else.
fn read_profile(status: u16, body: &[u8]) -> Option<String> {
    if status != 200 {
        return None;
    }
    let doc: Value = serde_json::from_slice(body).ok()?;
    doc.get("display_name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// Ask the hub for the display name the signed in person set there, and keep it.
///
/// Every failure is silent. A hub that does not serve the route, a null name or a
/// request that did not arrive all leave the name from the provider's metadata in
/// place, because a missing name is not worth failing a sign-in over.
pub async fn fetch_display_name(hub_url: &str, access_token: &str) {
    let Ok((status, body)) = fetch_profile(hub_url, access_token, "Reading your hub name").await
    else {
        return;
    };
    if let Some(name) = read_profile(status, &body) {
        display_names()
            .lock()
            .unwrap()
            .insert(account_key(hub_url), name);
    }
}

/// Ask the hub whether a moderator gave the signed in person one grant, such as
/// `can_upload_engines` or `can_seed_replays`. A moderator holds every grant.
/// Asked fresh each time, so a grant made since sign-in shows without signing in
/// again. `doing` names the request in an error.
pub async fn fetch_grant(
    hub_url: &str,
    access_token: &str,
    field: &str,
    doing: &str,
) -> Result<bool, String> {
    let (status, body) = fetch_profile(hub_url, access_token, doing).await?;
    read_grant(status, &body, field)
}

/// Read one grant from what `/api/v1/profile` answered. A hub from before the
/// grant leaves it out, which is no.
fn read_grant(status: u16, body: &[u8], field: &str) -> Result<bool, String> {
    if status != 200 {
        return Err(format!(
            "The hub answered HTTP {status} when asked for your profile."
        ));
    }
    let doc: Value = serde_json::from_slice(body)
        .map_err(|_| "The hub sent a profile Coilbox could not read.".to_string())?;
    Ok(doc.get(field).and_then(Value::as_bool) == Some(true))
}

/// One `GET /api/v1/profile` as the signed in person, answering its status and
/// body. `doing` names the request in an error.
async fn fetch_profile(
    hub_url: &str,
    access_token: &str,
    doing: &str,
) -> Result<(u16, Vec<u8>), String> {
    let url = api_url(hub_url, PROFILE_PATH, doing)?;
    let client = json_client().map_err(|e| e.to_string())?;
    let response = client
        .get(&url)
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        )
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await
        .map_err(|e| unreachable_message(&url, e.is_timeout()))?;
    let status = response.status().as_u16();
    let body = read_capped(response, PROFILE_LIMIT).await?;
    Ok((status, body))
}

// ----------------------------------------------------------------- the flow

/// Build the authorization URL the browser is sent to, on the hub or on Supabase.
/// The query is the same for both, because the hub passes it through to Supabase.
///
/// `redirect_to` carries the `state` rather than a parameter of its own, because
/// Supabase runs its own handshake with the provider and its own `state` with it, and
/// hands back only what it was given to redirect to. Supabase preserves the query
/// on that address and appends `code`, so the value comes back with the callback.
fn authorize_url(
    config: &HubAuth,
    provider: &str,
    request: &AuthRequest,
) -> Result<Url, AuthError> {
    let mut redirect_to = Url::parse(&request.redirect_uri)
        .map_err(|e| AuthError::Listener(format!("loopback address is not a URL: {e}")))?;
    redirect_to
        .query_pairs_mut()
        .append_pair("state", &request.state);

    let mut url = config.authorize_endpoint()?;
    url.query_pairs_mut()
        .append_pair("provider", provider)
        .append_pair("code_challenge_method", "s256")
        .append_pair("code_challenge", &request.challenge)
        .append_pair("redirect_to", redirect_to.as_str());
    Ok(url)
}

/// The browser handoff and the PKCE grant that follows it.
///
/// Split from [`sign_in`] so the whole round trip can be tested against a stand-in
/// hub without a test writing to the real OS keychain.
async fn authorize_and_exchange<F>(
    config: &HubAuth,
    provider: &str,
    open_browser: F,
) -> Result<TokenResponse, AuthError>
where
    F: FnOnce(&str) -> Result<(), String>,
{
    let origin = config.authorize_endpoint()?;
    let authorization = coilbox_oauth::authorize(
        origin.as_str(),
        |request| authorize_url(config, provider, request),
        open_browser,
    )
    .await?;
    let endpoint = config.token_endpoint("pkce");
    post_token(TokenRequest {
        endpoint: &endpoint,
        body: TokenBody::Json(json!({
            "auth_code": authorization.code,
            "code_verifier": authorization.verifier,
        })),
        headers: config.headers(),
        previous_refresh: None,
    })
    .await
}

/// What a sign-in ended as: who signed in, and anything about it the reader has
/// to be told.
pub struct SignedIn {
    pub identity: Identity,
    /// Set when the sign-in worked but keeping it did not. See [`sign_in`].
    pub problem: Option<String>,
}

/// Sign in through the browser and keep the result.
///
/// A keychain that will not take the token is not a failed sign-in. By the time
/// it is asked, the browser trip is done and this process holds a usable token,
/// so the answer is who signed in plus a sentence saying it may not be there
/// next time (issue #1469). Failing here instead would throw away what the user
/// had just spent a minute on, and tell them they were signed out while they
/// could publish.
///
/// `provider` has to be one the hub lists. It ends up in the address the browser
/// is sent to, so anything else is refused before a browser opens.
pub async fn sign_in<F>(
    hub_url: &str,
    provider: &str,
    open_browser: F,
) -> Result<SignedIn, AuthError>
where
    F: FnOnce(&str) -> Result<(), String>,
{
    let config = discover(hub_url).await?;
    if !config.providers.iter().any(|p| p == provider) {
        return Err(AuthError::Discovery(format!(
            "The hub at {} does not offer signing in with {provider}.",
            host_of(hub_url)
        )));
    }
    let answer = authorize_and_exchange(&config, provider, open_browser).await?;
    let account = account_key(hub_url);
    let identity = remember_identity(&account, &answer).ok_or_else(|| AuthError::Token {
        error: "invalid_response".into(),
        description: Some("no user".into()),
    })?;
    display_names().lock().unwrap().remove(&account);
    fetch_display_name(hub_url, &answer.tokens.access).await;
    let identity = cached_identity(hub_url).unwrap_or(identity);
    let problem = match coilbox_oauth::remember(SERVICE, &account, answer.tokens).await {
        Ok(()) => None,
        Err(e) => Some(explain(&e, hub_url)),
    };
    Ok(SignedIn { identity, problem })
}

/// Forget this machine's sign-in to a hub, after asking the hub to end the session.
///
/// The hub's logout route needs an access token, so one is fetched first, which
/// refreshes if the one in memory is spent. Whatever happens there, the token is
/// then forgotten here. A hub that is down, slow, answers with an error, lists no
/// logout route or refuses the refresh must not leave anybody stuck signed in
/// (issue #5278). A hub that predates the route, or lists only Supabase, can only
/// be forgotten locally, as before.
///
/// The keychain delete has a deadline, so this always answers (issue #1469). A
/// delete that ran out of time is an error rather than a sign-out, because what
/// is left on disk is exactly what nobody knows.
pub async fn sign_out(hub_url: &str) -> Result<(), AuthError> {
    revoke(hub_url).await;
    let account = account_key(hub_url);
    identities().lock().unwrap().remove(&account);
    display_names().lock().unwrap().remove(&account);
    coilbox_oauth::forget(SERVICE, &account).await
}

/// Ask the hub to end this account's session. Every failure is dropped, and the
/// whole attempt is cut off after [`HTTP_TIMEOUT`], the deadline of every other
/// request to the hub, so a hub that accepts the connection and then says nothing
/// delays the sign-out by that long and no longer.
async fn revoke(hub_url: &str) {
    let attempt = async {
        let config = discover(hub_url).await?;
        revoke_session(&config, access_token(hub_url)).await
    };
    let _ = tokio::time::timeout(HTTP_TIMEOUT, attempt).await;
}

/// End the session on the hub with an access token from `access`.
///
/// `Ok` when the hub lists no logout route, without asking for a token: there is
/// nothing to revoke, and a refresh would spend the stored token for no reason.
/// An error from `access`, such as a refresh token the hub no longer accepts,
/// skips the call, because the hub would refuse the request without a token.
async fn revoke_session<F>(config: &HubAuth, access: F) -> Result<(), AuthError>
where
    F: Future<Output = Result<String, AuthError>>,
{
    let AccountService::Hub {
        logout: Some(logout),
        ..
    } = &config.service
    else {
        return Ok(());
    };
    post_logout(logout, &access.await?, HTTP_TIMEOUT).await
}

/// `POST` the hub's logout route. The hub answers 204 when the session ended or
/// was already gone, and 401 for a token it does not accept.
async fn post_logout(
    logout: &Url,
    access_token: &str,
    deadline: Duration,
) -> Result<(), AuthError> {
    let client = coilbox_http::builder()
        .timeout(deadline)
        .build()
        .map_err(|e| AuthError::Http(e.to_string()))?;
    let resp = client
        .post(logout.clone())
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {access_token}"),
        )
        .send()
        .await
        .map_err(|e| AuthError::Http(e.to_string()))?;
    let status = resp.status();
    if status.is_success() {
        Ok(())
    } else {
        Err(AuthError::Http(format!("HTTP {status}")))
    }
}

/// Whether there is a stored sign-in for this hub that has not been refused.
///
/// The keychain read behind this is given a deadline and run off this thread, so
/// a keychain that never answers ends as [`AuthError::StorageTimedOut`] rather
/// than never ending at all. See `coilbox_oauth::signed_in`.
pub async fn signed_in(hub_url: &str) -> Result<bool, AuthError> {
    coilbox_oauth::signed_in(SERVICE, &account_key(hub_url)).await
}

/// An access token for the hub, good for the next minute at least.
///
/// This is what anything that publishes to the hub asks for. It refreshes from the
/// stored refresh token when the one in memory is spent, and never opens a browser:
/// an account with nothing stored gets [`AuthError::NotSignedIn`] rather than a
/// window appearing behind the user's back.
pub async fn access_token(hub_url: &str) -> Result<String, AuthError> {
    let account = account_key(hub_url);
    let hub = hub_url.to_owned();
    let cache_under = account.clone();
    coilbox_oauth::access_token(SERVICE, &account, move |stored| async move {
        let config = discover(&hub).await?;
        let answer = refresh(&config, &stored).await?;
        remember_identity(&cache_under, &answer);
        Ok(answer.tokens)
    })
    .await
}

/// Trade a stored refresh token for new tokens. Split from [`access_token`] so it
/// can be tested without the real OS keychain.
async fn refresh(config: &HubAuth, stored: &str) -> Result<TokenResponse, AuthError> {
    let endpoint = config.token_endpoint("refresh_token");
    post_token(TokenRequest {
        endpoint: &endpoint,
        body: TokenBody::Json(json!({ "refresh_token": stored })),
        headers: config.headers(),
        previous_refresh: Some(stored),
    })
    .await
}

/// Turn a failure into a sentence meant to be shown to the reader as-is.
///
/// [`AuthError`]'s own `Display` talks about "the server", which is the lobby's
/// word. The hub is a hub, and half of these are worth naming its address in.
pub fn explain(error: &AuthError, hub_url: &str) -> String {
    let host = host_of(hub_url);
    match error {
        // Already written as a sentence, by `read_auth_document`.
        AuthError::Discovery(said) => said.clone(),
        AuthError::Http(_) => format!(
            "Could not reach the hub at {host}. Check your connection, and give it a moment if it is waking up after a quiet spell."
        ),
        AuthError::Listener(said) => format!("Coilbox could not listen for your browser: {said}"),
        AuthError::Browser(said) => format!("Coilbox could not open your browser: {said}"),
        AuthError::TimedOut => {
            "The sign-in was not finished in time. Try again, and complete it in the browser window that opens.".into()
        }
        AuthError::Denied { .. } => {
            "The sign-in was not completed. Try again if you meant to sign in.".into()
        }
        AuthError::StateMismatch => {
            "That sign-in was not the one coilbox started, so it was refused. Try again.".into()
        }
        AuthError::BadCallback(_) => {
            "Your browser came back without a sign-in. Try again.".into()
        }
        AuthError::Token { error, .. } => {
            format!("The hub's account service refused the sign-in ({error}).")
        }
        AuthError::Storage(said) => {
            format!("Coilbox could not use the system keychain, so your sign-in cannot be kept: {said}")
        }
        // Deliberately not "you are not signed in". A keychain that has not
        // answered says nothing about what is stored in it.
        AuthError::StorageTimedOut => {
            "Coilbox could not read the system keychain in time, so it does not know whether you are signed in. The keychain may be locked, or waiting for you to allow access."
                .into()
        }
        // The sign-in worked. Only the keeping of it is in doubt, and "may"
        // rather than "will" because a write coilbox stopped waiting for can
        // still finish on its own.
        AuthError::StorageKeepTimedOut => {
            "You are signed in for this session. Coilbox could not save it to the system keychain in time, so you may have to sign in again next time you open coilbox. The keychain may be locked, or waiting for you to allow access."
                .into()
        }
        // Deliberately not "you are signed out". A delete coilbox stopped
        // waiting for is not a delete that did not happen, and telling somebody
        // their sign-in is off this machine when it may still be on it is the
        // one thing a sign-out must never get wrong.
        AuthError::StorageForgetTimedOut => {
            "Coilbox stopped using your sign-in, but the system keychain did not answer in time, so whether the saved copy is gone is not known. The keychain may be locked, or waiting for you to allow access. Sign out again once you have answered it."
                .into()
        }
        AuthError::NotSignedIn => format!("You are not signed in to the hub at {host}."),
        AuthError::SignInRefused(_) => {
            "Your saved sign-in is no longer valid. Sign in again.".into()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

    fn document(body: &str) -> Result<HubAuth, AuthError> {
        read_auth_document("https://hub.example", 200, body)
    }

    fn good_document() -> String {
        json!({
            "format": "coilbox-hub-auth",
            "version": 1,
            "supabase_url": "https://project.supabase.co",
            "publishable_key": "sb_publishable_abc",
        })
        .to_string()
    }

    // ------------------------------------------------------------- discovery

    #[test]
    fn discovery_reads_the_project_and_its_key() {
        let config = document(&good_document()).unwrap();
        assert_eq!(
            config.service,
            AccountService::Supabase {
                url: "https://project.supabase.co".into(),
                publishable_key: "sb_publishable_abc".into(),
            }
        );
    }

    /// What the live hub serves since tomjn/coilbox-hub#611: the project as
    /// before, and the hub's own endpoints beside it.
    fn hub_document() -> String {
        let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
        doc["endpoints"] = json!({
            "authorize": "/api/v1/auth/authorize",
            "token": "/api/v1/auth/token",
            "logout": "/api/v1/auth/logout",
        });
        doc.to_string()
    }

    #[test]
    fn a_hub_that_lists_its_endpoints_is_signed_in_through_them() {
        let config = document(&hub_document()).unwrap();
        assert_eq!(
            config.service,
            AccountService::Hub {
                authorize: Url::parse("https://hub.example/api/v1/auth/authorize").unwrap(),
                token: Url::parse("https://hub.example/api/v1/auth/token").unwrap(),
                logout: Some(Box::new(
                    Url::parse("https://hub.example/api/v1/auth/logout").unwrap()
                )),
            }
        );
        assert_eq!(
            config.token_endpoint("pkce"),
            "https://hub.example/api/v1/auth/token?grant_type=pkce"
        );
        assert!(config.headers().is_empty(), "a key was sent to the hub");
    }

    /// The hub path needs nothing of Supabase's, so a hub that stops naming its
    /// project still signs in.
    #[test]
    fn a_hub_listing_its_endpoints_needs_no_project() {
        let mut doc: Value = serde_json::from_str(&hub_document()).unwrap();
        let object = doc.as_object_mut().unwrap();
        object.remove("supabase_url");
        object.remove("publishable_key");
        let config = document(&doc.to_string()).unwrap();
        assert!(matches!(config.service, AccountService::Hub { .. }));
    }

    /// Both are needed. A document listing only one is an older or partial hub,
    /// and the Supabase path still works for it.
    #[test]
    fn a_hub_listing_one_endpoint_is_signed_in_through_supabase() {
        let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
        doc["endpoints"] = json!({ "logout": "/api/v1/auth/logout" });
        let config = document(&doc.to_string()).unwrap();
        assert!(matches!(config.service, AccountService::Supabase { .. }));
    }

    /// The browser and the PKCE verifier go to these addresses, so the document
    /// may only name paths on the hub it came from.
    #[test]
    fn an_endpoint_that_is_not_on_the_hub_is_refused() {
        for (authorize, token) in [
            ("https://elsewhere.example/authorize", "/api/v1/auth/token"),
            ("/api/v1/auth/authorize", "https://elsewhere.example/token"),
            ("@elsewhere.example/authorize", "/api/v1/auth/token"),
            ("/api/v1/auth/authorize", "javascript:alert(1)"),
        ] {
            let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
            doc["endpoints"] = json!({ "authorize": authorize, "token": token });
            let err = document(&doc.to_string()).unwrap_err();
            assert!(
                matches!(&err, AuthError::Discovery(m) if m.contains("not on the hub")),
                "{authorize} {token}: {err:?}"
            );
        }
    }

    /// The hub's endpoints carry the PKCE verifier and the refresh token, so a hub
    /// served in the clear is refused, other than one on this machine.
    #[test]
    fn hub_endpoints_over_plain_http_are_refused() {
        let err = read_auth_document("http://hub.example", 200, &hub_document()).unwrap_err();
        assert!(
            matches!(&err, AuthError::Discovery(m) if m.contains("https")),
            "{err:?}"
        );
        let local = read_auth_document("http://127.0.0.1:8000", 200, &hub_document()).unwrap();
        assert!(matches!(local.service, AccountService::Hub { .. }));
    }

    // -------------------------------------------------------------- providers

    /// A hub from before tomjn/coilbox-hub#522 sends no list, and it signed in with
    /// Discord alone.
    #[test]
    fn a_hub_that_lists_no_providers_offers_discord() {
        assert_eq!(document(&good_document()).unwrap().providers, ["discord"]);
    }

    #[test]
    fn the_providers_are_read_in_the_hub_s_order() {
        let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
        doc["providers"] = json!(["github", "discord", "twitch"]);
        assert_eq!(
            document(&doc.to_string()).unwrap().providers,
            ["github", "discord", "twitch"]
        );
    }

    /// Each id goes into the address the browser opens, so one that could change
    /// that address is dropped rather than passed through.
    #[test]
    fn a_provider_id_that_is_not_plain_is_dropped() {
        let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
        doc["providers"] = json!([
            "github",
            "discord&redirect_to=https://evil.example",
            "",
            "Twitch",
            7,
            "linkedin_oidc",
            "github",
        ]);
        assert_eq!(
            document(&doc.to_string()).unwrap().providers,
            ["github", "linkedin_oidc"]
        );
    }

    #[tokio::test]
    async fn a_provider_the_hub_does_not_list_is_refused_before_a_browser_opens() {
        let (base, _) = stand_in_hub(false).await;
        let opened = std::sync::atomic::AtomicBool::new(false);
        let refused = sign_in(&base, "google", |_| {
            opened.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok(())
        })
        .await
        .err()
        .expect("a provider the hub did not list was accepted");
        assert!(matches!(refused, AuthError::Discovery(_)), "{refused:?}");
        assert!(!opened.load(std::sync::atomic::Ordering::SeqCst));
    }

    // ---------------------------------------------------------------- profile

    #[test]
    fn the_profile_answer_names_the_display_name() {
        assert_eq!(
            read_profile(200, br#"{"display_name":"Tom"}"#).as_deref(),
            Some("Tom")
        );
    }

    /// A null name is an account with no profile row, a 401 is a token the hub
    /// would not take, and an older hub has no route at all. None of them names
    /// anybody, so the provider's name stays.
    #[test]
    fn a_profile_answer_without_a_name_names_nobody() {
        assert_eq!(read_profile(200, br#"{"display_name":null}"#), None);
        assert_eq!(read_profile(200, br#"{"display_name":"  "}"#), None);
        assert_eq!(read_profile(401, br#"{"error":"no token"}"#), None);
        assert_eq!(read_profile(404, b"<html>"), None);
        assert_eq!(read_profile(200, b"not json"), None);
    }

    /// Over a real request, with the bearer token the hub asks for, and kept
    /// through the refresh that rewrites the provider's name afterwards.
    #[tokio::test]
    async fn the_hub_s_display_name_replaces_the_provider_s() {
        let (base, _) = stand_in_hub(false).await;
        let account = account_key(&base);
        let from_provider = Identity {
            id: "a-user-id".into(),
            name: "tomjn".into(),
            avatar_url: None,
        };
        identities()
            .lock()
            .unwrap()
            .insert(account.clone(), from_provider.clone());

        fetch_display_name(&base, "a-wrong-token").await;
        assert_eq!(cached_identity(&base).unwrap().name, "tomjn");

        fetch_display_name(&base, "an-access-token").await;
        assert_eq!(cached_identity(&base).unwrap().name, "Tom on the hub");

        identities().lock().unwrap().insert(account, from_provider);
        assert_eq!(cached_identity(&base).unwrap().name, "Tom on the hub");
    }

    #[test]
    fn the_profile_says_whether_engines_may_be_uploaded() {
        let engines = |status, body: &[u8]| read_grant(status, body, "can_upload_engines");
        assert_eq!(
            engines(200, br#"{"display_name":"Tom","can_upload_engines":true}"#),
            Ok(true)
        );
        assert_eq!(engines(200, br#"{"can_upload_engines":false}"#), Ok(false));
        assert_eq!(engines(200, br#"{"display_name":"Tom"}"#), Ok(false));
        assert!(engines(401, b"{}").is_err());
        assert!(engines(200, b"<html>").is_err());
    }

    #[test]
    fn the_profile_says_whether_replays_may_be_seeded() {
        let seeds = |body: &[u8]| read_grant(200, body, "can_seed_replays");
        assert_eq!(
            seeds(br#"{"can_upload_engines":false,"can_seed_replays":true}"#),
            Ok(true)
        );
        assert_eq!(seeds(br#"{"can_seed_replays":false}"#), Ok(false));
        // An engine grant is not a seeding grant.
        assert_eq!(seeds(br#"{"can_upload_engines":true}"#), Ok(false));
    }

    // --------------------------------------------------- vocabulary (issue #1708)

    /// A hub that says nothing is every hub until tomjn/coilbox-hub#165 ships, and
    /// somebody's own hub after that. Reading silence as disagreement would tell
    /// all of them to update coilbox.
    #[test]
    fn a_hub_that_names_no_vocabulary_is_not_a_disagreement() {
        assert!(document(&good_document())
            .unwrap()
            .asset_vocabulary
            .is_none());
        assert!(!behind_hub_vocabulary(None, "sha256:aaa"));
    }

    #[test]
    fn the_same_digest_is_not_a_disagreement() {
        assert!(!behind_hub_vocabulary(Some("sha256:aaa"), "sha256:aaa"));
    }

    #[test]
    fn two_digests_that_differ_are_a_disagreement() {
        assert!(behind_hub_vocabulary(Some("sha256:bbb"), "sha256:aaa"));
    }

    /// Read from the document rather than assumed, and trimmed to nothing the same
    /// way the other two fields are: a blank string is a hub saying nothing.
    #[test]
    fn the_digest_is_read_off_the_document() {
        let body = json!({
            "format": "coilbox-hub-auth",
            "version": 1,
            "supabase_url": "https://project.supabase.co",
            "publishable_key": "sb_publishable_abc",
            "asset_vocabulary": "sha256:abc123",
        })
        .to_string();
        assert_eq!(
            document(&body).unwrap().asset_vocabulary.as_deref(),
            Some("sha256:abc123")
        );

        let blank = json!({
            "format": "coilbox-hub-auth",
            "version": 1,
            "supabase_url": "https://project.supabase.co",
            "publishable_key": "sb_publishable_abc",
            "asset_vocabulary": "   ",
        })
        .to_string();
        assert!(document(&blank).unwrap().asset_vocabulary.is_none());
    }

    /// The build compares against the digest of the document it embeds, so a hub
    /// serving that same string agrees with it. Guards against the two sides
    /// spelling one value differently, which is the whole failure this prevents.
    #[test]
    fn this_build_agrees_with_a_hub_serving_its_own_digest() {
        let ours = coilbox_assets::vocabulary_digest();
        assert!(!behind_hub_vocabulary(Some(ours), ours));
        assert!(ours.starts_with("sha256:"));
    }

    /// A hub with no sign-in at all is the ordinary case, not a fault, and there is
    /// no built-in project to fall back to.
    #[test]
    fn a_hub_with_no_auth_route_says_so_plainly() {
        let err = read_auth_document("https://hub.example", 404, "").unwrap_err();
        assert!(
            matches!(&err, AuthError::Discovery(m) if m.contains("does not offer signing in")),
            "{err:?}"
        );
    }

    #[test]
    fn an_address_that_is_not_a_hub_is_named_as_such() {
        for body in ["<html>hello</html>", "{}", r#"{"format":"something-else"}"#] {
            let err = document(body).unwrap_err();
            assert!(
                matches!(&err, AuthError::Discovery(m) if m.contains("not a coilbox hub")),
                "{body}: {err:?}"
            );
        }
    }

    #[test]
    fn a_newer_hub_is_named_as_newer_rather_than_read_anyway() {
        let body = json!({
            "format": "coilbox-hub-auth",
            "version": 2,
            "supabase_url": "https://project.supabase.co",
            "publishable_key": "sb_publishable_abc",
        })
        .to_string();
        let err = document(&body).unwrap_err();
        assert!(
            matches!(&err, AuthError::Discovery(m) if m.contains("newer than this copy")),
            "{err:?}"
        );
    }

    #[test]
    fn a_document_missing_either_half_is_refused() {
        let without = |name: &str| {
            let mut doc: Value = serde_json::from_str(&good_document()).unwrap();
            doc.as_object_mut().unwrap().remove(name);
            document(&doc.to_string()).unwrap_err()
        };
        assert!(matches!(without("supabase_url"), AuthError::Discovery(_)));
        assert!(matches!(
            without("publishable_key"),
            AuthError::Discovery(_)
        ));
    }

    /// The address goes straight to the system browser, so a scheme a browser
    /// should not be handed is refused before it gets there.
    #[test]
    fn an_account_service_a_browser_cannot_open_is_refused() {
        let body = json!({
            "format": "coilbox-hub-auth",
            "version": 1,
            "supabase_url": "javascript:alert(1)",
            "publishable_key": "sb_publishable_abc",
        })
        .to_string();
        let err = document(&body).unwrap_err();
        assert!(
            matches!(&err, AuthError::Discovery(m) if m.contains("cannot open")),
            "{err:?}"
        );
    }

    // ----------------------------------------------------------- authorize URL

    #[test]
    fn the_authorization_url_asks_supabase_for_the_provider_and_carries_the_state_home() {
        let config = document(&good_document()).unwrap();
        let request = AuthRequest {
            challenge: "a-challenge".into(),
            state: "a-state".into(),
            redirect_uri: "http://127.0.0.1:41234/oauth2callback".into(),
        };
        let url = authorize_url(&config, "github", &request).unwrap();
        assert_eq!(
            url.origin().ascii_serialization(),
            "https://project.supabase.co"
        );
        assert_eq!(url.path(), "/auth/v1/authorize");
        let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(query["provider"], "github");
        assert_eq!(query["code_challenge_method"], "s256");
        assert_eq!(query["code_challenge"], "a-challenge");
        // Supabase keeps the query on the address it redirects to and appends the
        // code, so this is how the state comes back.
        assert_eq!(
            query["redirect_to"],
            "http://127.0.0.1:41234/oauth2callback?state=a-state"
        );
    }

    /// The hub passes the query through to Supabase, so it is the same one, sent
    /// to the hub.
    #[test]
    fn the_authorization_url_is_on_the_hub_when_it_lists_its_endpoints() {
        let config = document(&hub_document()).unwrap();
        let request = AuthRequest {
            challenge: "a-challenge".into(),
            state: "a-state".into(),
            redirect_uri: "http://127.0.0.1:41234/oauth2callback".into(),
        };
        let url = authorize_url(&config, "discord", &request).unwrap();
        assert_eq!(url.origin().ascii_serialization(), "https://hub.example");
        assert_eq!(url.path(), "/api/v1/auth/authorize");
        let query: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(query["provider"], "discord");
        assert_eq!(query["code_challenge_method"], "s256");
        assert_eq!(query["code_challenge"], "a-challenge");
        assert_eq!(
            query["redirect_to"],
            "http://127.0.0.1:41234/oauth2callback?state=a-state"
        );
    }

    // --------------------------------------------------------------- identity

    #[test]
    fn the_signed_in_user_is_read_out_of_the_token_answer() {
        let identity = identity_from(&json!({
            "user": {
                "id": "a-user-id",
                "email": "someone@example.test",
                "user_metadata": {
                    "full_name": "Tom",
                    "avatar_url": "https://cdn.discordapp.com/avatars/1/2.png",
                },
            },
        }))
        .unwrap();
        assert_eq!(identity.id, "a-user-id");
        assert_eq!(identity.name, "Tom");
        assert_eq!(
            identity.avatar_url.as_deref(),
            Some("https://cdn.discordapp.com/avatars/1/2.png")
        );
    }

    /// Providers fill these differently, and an account with none of them still has
    /// to be called something that does not name a provider.
    #[test]
    fn a_name_is_found_wherever_the_provider_put_it() {
        let named = |metadata: Value, email: Value| {
            identity_from(&json!({
                "user": { "id": "a-user-id", "email": email, "user_metadata": metadata },
            }))
            .unwrap()
            .name
        };
        assert_eq!(named(json!({ "name": "Tom" }), Value::Null), "Tom");
        assert_eq!(named(json!({ "user_name": "tomjn" }), Value::Null), "tomjn");
        assert_eq!(
            named(json!({ "preferred_username": "tomjn" }), Value::Null),
            "tomjn"
        );
        assert_eq!(
            named(json!({}), json!("someone@example.test")),
            "someone@example.test"
        );
        assert_eq!(named(json!({}), Value::Null), "Your hub account");
    }

    #[test]
    fn an_answer_with_no_user_names_nobody() {
        assert!(identity_from(&json!({ "token_type": "bearer" })).is_none());
        assert!(identity_from(&json!({ "user": { "email": "no-id@example.test" } })).is_none());
    }

    // ------------------------------------------------------------------ other

    #[test]
    fn a_trailing_slash_is_not_a_different_hub() {
        assert_eq!(
            account_key("https://hub.example/"),
            account_key("https://hub.example")
        );
    }

    /// Every failure the reader can see has to read as a sentence, because these go
    /// straight onto the screen.
    #[test]
    fn every_failure_is_explained_in_words() {
        let hub = "https://hub.example";
        let cases = [
            AuthError::Http("connection refused".into()),
            AuthError::TimedOut,
            AuthError::Denied {
                error: "access_denied".into(),
                description: None,
            },
            AuthError::StateMismatch,
            AuthError::BadCallback("no code".into()),
            AuthError::Token {
                error: "invalid_grant".into(),
                description: None,
            },
            AuthError::NotSignedIn,
            AuthError::SignInRefused("revoked".into()),
            AuthError::Storage("locked".into()),
            AuthError::StorageTimedOut,
            AuthError::StorageKeepTimedOut,
            AuthError::StorageForgetTimedOut,
            AuthError::Listener("port in use".into()),
            AuthError::Browser("no handler".into()),
        ];
        for error in cases {
            let said = explain(&error, hub);
            assert!(
                said.chars().next().is_some_and(char::is_uppercase),
                "{error:?} -> {said}"
            );
            // The lobby's word for the other end, which would read as nonsense here.
            assert!(!said.contains("the server"), "{error:?} -> {said}");
        }
        assert!(explain(&AuthError::Http("x".into()), hub).contains("hub.example"));
    }

    /// Issue #1469. A keychain write that ran out of time is not a write that
    /// did not happen, so neither sentence may state what is on disk. The
    /// sign-out one especially: telling somebody their saved sign-in is gone
    /// when it may still be there is the one thing a sign-out must not get
    /// wrong.
    #[test]
    fn a_keychain_write_that_ran_out_of_time_claims_nothing_about_what_is_stored() {
        let hub = "https://hub.example";
        let forgotten = explain(&AuthError::StorageForgetTimedOut, hub);
        assert!(forgotten.contains("is not known"), "{forgotten}");
        assert!(!forgotten.contains("signed out"), "{forgotten}");
        let kept = explain(&AuthError::StorageKeepTimedOut, hub);
        assert!(kept.contains("signed in for this session"), "{kept}");
        assert!(kept.contains("may have to sign in again"), "{kept}");
    }

    // ------------------------------------------------------- the whole round trip

    /// The token routes the stand-in serves: the hub's own, and Supabase's.
    const HUB_TOKEN_PATH: &str = "/api/v1/auth/token";
    const SUPABASE_TOKEN_PATH: &str = "/auth/v1/token";

    /// A stand-in that is both the hub and its Supabase project. It serves
    /// `/api/v1/auth` naming itself, listing its own endpoints when `endpoints` is
    /// set, and answers the PKCE and refresh grants on whichever token route was
    /// asked. Returns its base URL and each token request's head and body.
    ///
    /// It rotates refresh tokens as Supabase does: each refresh answers with a new
    /// one, and a token already spent is refused in Supabase's error shape, the
    /// one the live hub passes through unchanged.
    async fn stand_in_hub(
        endpoints: bool,
    ) -> (String, std::sync::Arc<Mutex<Vec<(String, String)>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let spent = std::sync::Arc::new(Mutex::new(std::collections::HashSet::new()));
        let recorded = seen.clone();
        let served = base.clone();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let recorded = recorded.clone();
                let spent = spent.clone();
                let base = served.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 1024];
                    let head_end = loop {
                        match sock.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => buf.extend_from_slice(&chunk[..n]),
                        }
                        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break p + 4;
                        }
                    };
                    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
                    let target = head.split_whitespace().nth(1).unwrap_or("/").to_owned();
                    let len: usize = head
                        .to_ascii_lowercase()
                        .lines()
                        .find_map(|l| {
                            l.strip_prefix("content-length:")
                                .map(|v| v.trim().to_owned())
                        })
                        .and_then(|v| v.parse().ok())
                        .unwrap_or(0);
                    while buf.len() < head_end + len {
                        match sock.read(&mut chunk).await {
                            Ok(0) | Err(_) => break,
                            Ok(n) => buf.extend_from_slice(&chunk[..n]),
                        }
                    }
                    let body = String::from_utf8_lossy(&buf[head_end..]).into_owned();
                    let token_path = if endpoints {
                        HUB_TOKEN_PATH
                    } else {
                        SUPABASE_TOKEN_PATH
                    };

                    let (status, answer) = if target.starts_with(DISCOVERY_PATH)
                        && !target.starts_with(HUB_TOKEN_PATH)
                    {
                        let mut doc = json!({
                            "format": AUTH_FORMAT,
                            "version": 1,
                            "supabase_url": base,
                            "publishable_key": "sb_publishable_abc",
                        });
                        if endpoints {
                            doc["endpoints"] = json!({
                                "authorize": "/api/v1/auth/authorize",
                                "token": HUB_TOKEN_PATH,
                                "logout": "/api/v1/auth/logout",
                            });
                        }
                        ("200 OK", doc)
                    } else if target.starts_with(PROFILE_PATH) {
                        let lower = head.to_ascii_lowercase();
                        (
                            "200 OK",
                            json!({
                                "display_name": lower
                                    .contains("authorization: bearer an-access-token")
                                    .then_some("Tom on the hub"),
                            }),
                        )
                    } else if head.starts_with(&format!("POST {token_path}?")) {
                        recorded
                            .lock()
                            .unwrap()
                            .push((head.to_ascii_lowercase(), body.clone()));
                        let sent: Value = serde_json::from_str(&body).unwrap_or_default();
                        let refreshing = sent["refresh_token"].as_str().map(str::to_owned);
                        let mut spent = spent.lock().unwrap();
                        match refreshing {
                            Some(token) if !spent.insert(token.clone()) => (
                                "400 Bad Request",
                                json!({
                                    "code": 400,
                                    "error_code": "refresh_token_already_used",
                                    "msg": "Invalid Refresh Token: Already Used",
                                }),
                            ),
                            _ => (
                                "200 OK",
                                json!({
                                    "access_token": "an-access-token",
                                    "refresh_token": format!("a-refresh-token-{}", spent.len()),
                                    "expires_in": 3600,
                                    "user": {
                                        "id": "a-user-id",
                                        "user_metadata": { "full_name": "Tom" },
                                    },
                                }),
                            ),
                        }
                    } else {
                        // Not one of the requests above. Other programs on a
                        // developer machine probe new local ports with a `GET /`,
                        // and that must not be taken for the token request. A
                        // token request on the route this hub does not serve is
                        // let go the same way, so the tests see it never answered.
                        return;
                    };
                    let answer = answer.to_string();
                    let response = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                        answer.len()
                    );
                    let _ = sock.write_all(response.as_bytes()).await;
                    let _ = sock.flush().await;
                });
            }
        });
        (base, seen)
    }

    /// A hub that answers `/api/v1/auth` and nothing else, naming whichever asset
    /// vocabulary it was told to (issue #1708). Separate from [`stand_in_hub`]
    /// because these tests want the field to vary and that one is about sign-in.
    async fn hub_naming_vocabulary(vocabulary: Option<&'static str>) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let served = base.clone();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let base = served.clone();
                tokio::spawn(async move {
                    let mut chunk = [0u8; 1024];
                    if matches!(sock.read(&mut chunk).await, Ok(0) | Err(_)) {
                        return;
                    }
                    let mut doc = json!({
                        "format": AUTH_FORMAT,
                        "version": 1,
                        "supabase_url": base,
                        "publishable_key": "sb_publishable_abc",
                    });
                    if let Some(digest) = vocabulary {
                        doc["asset_vocabulary"] = json!(digest);
                    }
                    let answer = doc.to_string();
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                        answer.len()
                    );
                    let _ = sock.write_all(response.as_bytes()).await;
                    let _ = sock.flush().await;
                });
            }
        });
        base
    }

    /// Over a real request rather than over the comparison alone, because the
    /// field has to survive the document being fetched and read.
    #[tokio::test]
    async fn a_hub_naming_another_vocabulary_is_behind_over_the_wire() {
        let hub = hub_naming_vocabulary(Some("sha256:0000000000000000")).await;
        assert!(is_behind_hub_vocabulary(&hub).await);
    }

    #[tokio::test]
    async fn a_hub_naming_this_builds_vocabulary_is_not() {
        let hub = hub_naming_vocabulary(Some(coilbox_assets::vocabulary_digest())).await;
        assert!(!is_behind_hub_vocabulary(&hub).await);
    }

    #[tokio::test]
    async fn a_hub_naming_no_vocabulary_is_not() {
        let hub = hub_naming_vocabulary(None).await;
        assert!(!is_behind_hub_vocabulary(&hub).await);
    }

    /// Not knowing is not a disagreement either. A hub that is not there must not
    /// put "update coilbox" in front of somebody.
    #[tokio::test]
    async fn a_hub_that_cannot_be_reached_is_not() {
        assert!(!is_behind_hub_vocabulary("http://127.0.0.1:1").await);
    }

    /// The one round trip that walks the whole thing: ask the hub where to sign
    /// in, send the browser there, take the callback, and trade the code for
    /// tokens. It stops short of the keychain, which is the shared crate's and
    /// would write to the real one. Returns the authorization URL the browser was
    /// sent to and the token request's head and body.
    async fn sign_in_against(
        base: &str,
        seen: &Mutex<Vec<(String, String)>>,
    ) -> (Url, String, Value) {
        let config = discover(base).await.unwrap();
        let opened = std::sync::Arc::new(Mutex::new(None));
        let record = opened.clone();
        let answer = authorize_and_exchange(&config, "discord", move |url| {
            // The browser's part: follow the redirect back to the loopback with a
            // code, the way Supabase does once Discord is done.
            let parsed = Url::parse(url).unwrap();
            let query: HashMap<String, String> = parsed.query_pairs().into_owned().collect();
            let target = format!("{}&code=an-authorization-code", query["redirect_to"]);
            *record.lock().unwrap() = Some(parsed);
            tokio::spawn(async move {
                let _ = coilbox_http::client().unwrap().get(&target).send().await;
            });
            Ok(())
        })
        .await
        .unwrap();

        assert_eq!(identity_from(&answer.extra).unwrap().name, "Tom");
        let requests = seen.lock().unwrap();
        let (head, body) = requests.first().expect("the token endpoint was not called");
        assert!(head.contains("grant_type=pkce"), "{head}");
        assert!(head.contains("content-type: application/json"), "{head}");
        let sent: Value = serde_json::from_str(body).unwrap();
        assert_eq!(sent["auth_code"], "an-authorization-code");
        assert_eq!(sent["code_verifier"].as_str().unwrap().len(), 43);
        let opened = opened.lock().unwrap().clone().unwrap();
        (opened, head.clone(), sent)
    }

    #[tokio::test]
    async fn a_sign_in_goes_from_the_hub_s_answer_to_a_named_user() {
        let (base, seen) = stand_in_hub(false).await;
        let (opened, head, _) = sign_in_against(&base, &seen).await;
        assert_eq!(opened.path(), "/auth/v1/authorize");
        assert!(head.starts_with("post /auth/v1/token?"), "{head}");
        assert!(head.contains("apikey: sb_publishable_abc"), "{head}");
    }

    /// Issue #5277. A hub that lists its endpoints is signed in through them,
    /// and no Supabase key leaves coilbox.
    #[tokio::test]
    async fn a_sign_in_goes_through_the_hub_s_own_endpoints() {
        let (base, seen) = stand_in_hub(true).await;
        let (opened, head, _) = sign_in_against(&base, &seen).await;
        assert_eq!(opened.path(), "/api/v1/auth/authorize");
        assert!(head.starts_with("post /api/v1/auth/token?"), "{head}");
        assert!(!head.contains("apikey"), "{head}");
        assert!(!head.contains("authorization:"), "{head}");
    }

    /// Supabase rotates refresh tokens, and the hub passes its answers through.
    /// A refresh hands back a new token, and the old one spent again is refused
    /// as a sign-in that has to be done again, the same on both paths.
    #[tokio::test]
    async fn a_refresh_token_reused_after_rotation_is_refused() {
        for endpoints in [true, false] {
            let (base, seen) = stand_in_hub(endpoints).await;
            let config = discover(&base).await.unwrap();

            let rotated = refresh(&config, "the-stored-one").await.unwrap();
            assert_ne!(rotated.tokens.refresh, "the-stored-one");
            assert_eq!(identity_from(&rotated.extra).unwrap().name, "Tom");

            let err = refresh(&config, "the-stored-one").await.unwrap_err();
            assert!(
                matches!(&err, AuthError::Token { error, .. } if error == "http_400"),
                "{err:?}"
            );
            assert!(err.needs_sign_in(), "{err:?}");

            refresh(&config, &rotated.tokens.refresh).await.unwrap();

            let requests = seen.lock().unwrap();
            assert_eq!(requests.len(), 3);
            for (head, body) in requests.iter() {
                assert!(head.contains("grant_type=refresh_token"), "{head}");
                assert_eq!(head.contains("apikey"), !endpoints, "{head}");
                assert!(serde_json::from_str::<Value>(body).unwrap()["refresh_token"].is_string());
            }
        }
    }

    /// Other programs on a developer machine probe new local ports with a
    /// `GET /`. The stand-in must let that go rather than take it for the token
    /// request, or the sign-in test reads the wrong request as its first.
    #[tokio::test]
    async fn the_stand_in_hub_lets_a_stray_request_go_without_recording_it() {
        let (base, seen) = stand_in_hub(false).await;
        let mut sock = tokio::net::TcpStream::connect(base.trim_start_matches("http://"))
            .await
            .unwrap();
        sock.write_all(b"GET / HTTP/1.1\r\nhost: localhost\r\n\r\n")
            .await
            .unwrap();
        let mut answer = Vec::new();
        let _ = sock.read_to_end(&mut answer).await;
        assert!(answer.is_empty(), "a stray GET was answered");
        assert!(seen.lock().unwrap().is_empty());
    }

    // ---------------------------------------------------------------- sign out

    /// Where a stand-in hub's logout route answers. `None` is a hub that takes the
    /// request and never answers.
    async fn logout_hub(status: Option<u16>) -> (Url, std::sync::Arc<Mutex<Vec<String>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!(
            "http://127.0.0.1:{}/api/v1/auth/logout",
            listener.local_addr().unwrap().port()
        ))
        .unwrap();
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let recorded = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let recorded = recorded.clone();
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 1024];
                    while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
                        match sock.read(&mut chunk).await {
                            Ok(0) | Err(_) => return,
                            Ok(n) => buf.extend_from_slice(&chunk[..n]),
                        }
                    }
                    recorded
                        .lock()
                        .unwrap()
                        .push(String::from_utf8_lossy(&buf).to_ascii_lowercase());
                    let Some(status) = status else {
                        // Hold the connection open until the client gives up.
                        let _ = sock.read(&mut chunk).await;
                        return;
                    };
                    let response = format!(
                        "HTTP/1.1 {status} Whatever\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                    let _ = sock.write_all(response.as_bytes()).await;
                    let _ = sock.flush().await;
                });
            }
        });
        (url, seen)
    }

    fn hub_with_logout(logout: Option<Url>) -> HubAuth {
        HubAuth {
            service: AccountService::Hub {
                authorize: Url::parse("https://hub.example/api/v1/auth/authorize").unwrap(),
                token: Url::parse("https://hub.example/api/v1/auth/token").unwrap(),
                logout: logout.map(Box::new),
            },
            asset_vocabulary: None,
            providers: vec![],
        }
    }

    async fn a_token() -> Result<String, AuthError> {
        Ok("an-access-token".into())
    }

    #[test]
    fn the_logout_route_is_read_off_the_document() {
        let config = document(&hub_document()).unwrap();
        let AccountService::Hub { logout, .. } = config.service else {
            panic!("not the hub's own endpoints");
        };
        assert_eq!(
            logout.unwrap().as_str(),
            "https://hub.example/api/v1/auth/logout"
        );
    }

    /// A hub listing only authorize and token still signs in, and has nothing to
    /// revoke with. A logout route that is off the hub is dropped the same way,
    /// without taking the sign-in with it.
    #[test]
    fn a_hub_without_a_usable_logout_route_still_signs_in() {
        for logout in [None, Some("https://elsewhere.example/logout")] {
            let mut doc: Value = serde_json::from_str(&hub_document()).unwrap();
            match logout {
                Some(path) => doc["endpoints"]["logout"] = json!(path),
                None => {
                    doc["endpoints"].as_object_mut().unwrap().remove("logout");
                }
            }
            let config = document(&doc.to_string()).unwrap();
            assert!(
                matches!(config.service, AccountService::Hub { logout: None, .. }),
                "{logout:?}"
            );
        }
    }

    #[tokio::test]
    async fn a_sign_out_asks_the_hub_to_end_the_session_with_the_access_token() {
        let (logout, seen) = logout_hub(Some(204)).await;
        revoke_session(&hub_with_logout(Some(logout)), a_token())
            .await
            .unwrap();
        let requests = seen.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert!(
            requests[0].starts_with("post /api/v1/auth/logout "),
            "{}",
            requests[0]
        );
        assert!(
            requests[0].contains("authorization: bearer an-access-token"),
            "{}",
            requests[0]
        );
    }

    /// Whatever the hub says, `post_logout` reports it, and `sign_out` goes on to
    /// forget the token locally because it drops the result.
    #[tokio::test]
    async fn a_hub_error_is_reported_and_the_sign_out_goes_on() {
        for status in [401, 500] {
            let (logout, seen) = logout_hub(Some(status)).await;
            let err = revoke_session(&hub_with_logout(Some(logout)), a_token())
                .await
                .unwrap_err();
            assert!(
                matches!(&err, AuthError::Http(m) if m.contains(&status.to_string())),
                "{err:?}"
            );
            assert_eq!(seen.lock().unwrap().len(), 1);
        }
    }

    /// Nothing is listening on port 1, so the connection is refused at once.
    #[tokio::test]
    async fn no_network_is_reported_and_the_sign_out_goes_on() {
        let logout = Url::parse("http://127.0.0.1:1/api/v1/auth/logout").unwrap();
        let err = revoke_session(&hub_with_logout(Some(logout)), a_token())
            .await
            .unwrap_err();
        assert!(matches!(err, AuthError::Http(_)), "{err:?}");
    }

    #[tokio::test]
    async fn a_hub_that_never_answers_is_given_up_on() {
        let (logout, seen) = logout_hub(None).await;
        let started = std::time::Instant::now();
        let err = post_logout(&logout, "an-access-token", Duration::from_millis(200))
            .await
            .unwrap_err();
        assert!(matches!(err, AuthError::Http(_)), "{err:?}");
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "waited {:?}",
            started.elapsed()
        );
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    /// A refresh token the hub no longer accepts leaves no access token to send,
    /// so the call is skipped.
    #[tokio::test]
    async fn a_failed_refresh_skips_the_revoke() {
        let (logout, seen) = logout_hub(Some(204)).await;
        let err = revoke_session(&hub_with_logout(Some(logout)), async {
            Err(AuthError::SignInRefused(
                "refresh_token_already_used".into(),
            ))
        })
        .await
        .unwrap_err();
        assert!(matches!(err, AuthError::SignInRefused(_)), "{err:?}");
        assert!(seen.lock().unwrap().is_empty());
    }

    /// Nothing to revoke with: no token is fetched, which would refresh and spend
    /// the stored refresh token for nothing, and no request is made.
    #[tokio::test]
    async fn a_hub_with_no_logout_route_is_signed_out_locally_without_a_refresh() {
        let asked = std::sync::atomic::AtomicBool::new(false);
        for config in [
            hub_with_logout(None),
            HubAuth {
                service: AccountService::Supabase {
                    url: "https://project.supabase.co".into(),
                    publishable_key: "sb_publishable_abc".into(),
                },
                asset_vocabulary: None,
                providers: vec![],
            },
        ] {
            revoke_session(&config, async {
                asked.store(true, std::sync::atomic::Ordering::SeqCst);
                a_token().await
            })
            .await
            .unwrap();
        }
        assert!(!asked.load(std::sync::atomic::Ordering::SeqCst));
    }

    // ------------------------------------------------------------------- live

    /// Read the real hub's discovery route. It needs no account and opens nothing,
    /// but it does need the internet, so it is ignored rather than run in CI.
    ///
    /// ```text
    /// cargo test -p tauri-plugin-coilbox-hub live_discovery -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "reaches the live hub, so it cannot run in CI"]
    async fn live_discovery() {
        let config = discover("https://hub.coilbox.org")
            .await
            .expect("discovery failed");
        println!("account service: {:?}", config.service);
        let AccountService::Hub {
            authorize, token, ..
        } = &config.service
        else {
            panic!("the live hub lists no endpoints of its own");
        };
        assert_eq!(authorize.host_str(), Some("hub.coilbox.org"));
        assert_eq!(token.host_str(), Some("hub.coilbox.org"));
    }

    /// Check the live hub's sign-in endpoints without signing in: the
    /// authorization URL coilbox builds is answered with a redirect to Supabase,
    /// and a made-up code is refused in a shape coilbox reads. It posts to a rate
    /// limited route once, so run it by hand and not in a loop.
    ///
    /// ```text
    /// cargo test -p tauri-plugin-coilbox-hub live_hub_endpoints -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "reaches the live hub, so it cannot run in CI"]
    async fn live_hub_endpoints() {
        let config = discover("https://hub.coilbox.org")
            .await
            .expect("discovery failed");
        let request = AuthRequest {
            challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM".into(),
            state: "a-state".into(),
            redirect_uri: "http://127.0.0.1:41234/oauth2callback".into(),
        };
        let url = authorize_url(&config, "discord", &request).unwrap();
        println!("authorize: {url}");
        assert_eq!(url.host_str(), Some("hub.coilbox.org"));
        let client = coilbox_http::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let resp = client.get(url).send().await.unwrap();
        let location = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        println!("authorize answered {} to {location}", resp.status());
        assert_eq!(resp.status().as_u16(), 302);
        assert!(location.contains(".supabase.co/auth/v1/authorize?"));

        let endpoint = config.token_endpoint("pkce");
        println!("token: {endpoint}");
        let err = post_token(TokenRequest {
            endpoint: &endpoint,
            body: TokenBody::Json(json!({
                "auth_code": "not-a-real-code",
                "code_verifier": "x".repeat(43),
            })),
            headers: config.headers(),
            previous_refresh: None,
        })
        .await
        .unwrap_err();
        println!("a made-up code: {err:?}");
        println!("explained: {}", explain(&err, "https://hub.coilbox.org"));
        assert!(matches!(err, AuthError::Token { .. }), "{err:?}");
    }

    /// Check the live hub's logout route without an account: with no token and
    /// with a made-up one it answers 401, and `post_logout` reports that as an
    /// error, which `sign_out` drops before forgetting the token locally.
    ///
    /// ```text
    /// cargo test -p tauri-plugin-coilbox-hub live_hub_logout -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "reaches the live hub, so it cannot run in CI"]
    async fn live_hub_logout() {
        let config = discover("https://hub.coilbox.org")
            .await
            .expect("discovery failed");
        let AccountService::Hub {
            logout: Some(logout),
            ..
        } = &config.service
        else {
            panic!("the live hub lists no logout route");
        };
        println!("logout: {logout}");
        let bare = coilbox_http::client()
            .unwrap()
            .post(Url::clone(logout))
            .send()
            .await
            .unwrap();
        println!("no token answered {}", bare.status());
        assert_eq!(bare.status().as_u16(), 401);
        let err = post_logout(logout, "not-a-real-token", HTTP_TIMEOUT)
            .await
            .unwrap_err();
        println!("a made-up token: {err:?}");
        assert!(
            matches!(&err, AuthError::Http(m) if m.contains("401")),
            "{err:?}"
        );
    }

    /// The one test that needs a real Discord account. It opens your browser, waits
    /// for you to sign in, and prints who came back. Nothing is stored and no token
    /// is printed.
    ///
    /// ```text
    /// cargo test -p tauri-plugin-coilbox-hub live_sign_in -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "opens a browser and needs a real account, so it cannot run in CI"]
    async fn live_sign_in() {
        let config = discover("https://hub.coilbox.org")
            .await
            .expect("discovery failed");
        println!("opening your browser, sign in there within a minute");
        let answer = authorize_and_exchange(&config, "discord", |url| {
            tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
        })
        .await
        .expect("sign-in failed");
        let identity = identity_from(&answer.extra).expect("no user came back");
        println!("signed in as {} ({})", identity.name, identity.id);
        println!(
            "the access token is {} characters, valid for {:?}",
            answer.tokens.access.len(),
            answer
                .tokens
                .expires_at
                .saturating_duration_since(std::time::Instant::now())
        );
    }
}
