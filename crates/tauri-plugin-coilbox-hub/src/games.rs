//! Sending what a game says about its units to the hub (issue #1875).
//!
//! One route, `POST <hub>/api/v1/games/facts`, carrying a bearer token through
//! [`crate::auth`], so the request is made here rather than in the webview.
//!
//! ## One request is one whole game
//!
//! A map submission batches fifty maps because maps are independent. A game's
//! units are not: `complete` tells the hub the batch is the game's entire unit
//! set, so it retires every unit the batch did not name. Half a game would
//! therefore retire the other half. [`publish_game_facts`] takes one game and
//! there is no batching anywhere in it.
//!
//! That also decides what a failure looks like. A map batch answers per map
//! inside a 200, and a game answers per unit inside a 200, but a body the hub
//! will not parse is a 400 for the whole request naming the field it objected
//! to. So the caller's unit of failure is the game, and a sweep over an
//! installed library carries on to the next one.
//!
//! ## Why the body is built here and not passed through
//!
//! The hub refuses an unknown field rather than ignoring it, in the body and in
//! every unit. Building the body out of the types below means the webview cannot
//! add one: a stray field on the way in is dropped by serde, and what goes out
//! is whatever these structs say. `format`, `version` and `complete` are not the
//! caller's to set at all.
//!
//! A digest is the field a client most obviously wants to send and must not.
//! The hub computes it over the normalised entry, and a declared one would read
//! as unchanged facts for ever.
//!
//! ## Consent
//!
//! The same `hub.assetUploads` gate the pictures and the map facts use rather
//! than a fourth setting. Somebody who agreed to send what coilbox extracted
//! from their archives agreed to this.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::auth;
use crate::consent::AssetUploadConsent;
use crate::endpoint::{
    api_url, check_envelope, host_of, json_client, post_json_with_retries, refusal,
};

/// The route that takes one game's facts.
const SUBMIT_PATH: &str = "/api/v1/games/facts";

/// The envelope, carried on the request as well as the reply, so a build that
/// has been on disk for months can say the service is newer than it understands
/// rather than reading a shape that changed under it. The hub's own, in
/// `lib/api/gameFacts.ts`.
const SUBMIT_FORMAT: &str = "coilbox-hub-games";
const SUBMIT_VERSION: u32 = 1;

/// Largest answer that will be read. A full game answers one result per unit, so
/// two thousand short objects, which is well under a megabyte.
const ANSWER_LIMIT: usize = 1024 * 1024;

/// What one request may carry, all of them the hub's own numbers from
/// `lib/api/gameFacts.ts`.
///
/// Checked here rather than only there because the hub's answer to any of them
/// is a 400 or a 413 for the whole game, and a refusal that names the unit is
/// worth more to whoever has to fix the extraction than one that names the
/// request. They are constants rather than a vendored file because nothing
/// batches on them: a game either fits or is refused whole.
const MAX_BYTES: usize = 2_000_000;
const MAX_UNITS: usize = 2_000;
const MAX_START_UNITS: usize = 64;
const MAX_FACTIONS: usize = 64;
const MAX_SHORTNAME: usize = 64;
const MAX_RELEASE: usize = 64;
const MAX_UNIT_NAME: usize = 128;
const MAX_FULL_NAME: usize = 256;
const MAX_FACTION_KEY: usize = 128;
const MAX_FACTION_NAME: usize = 256;
const MAX_BUILD_OPTION: usize = 128;
/// The largest serialised stats blob one unit may carry. The hub answers a 400
/// for the whole game past this and names the field rather than the unit, which
/// is the one thing whoever has to fix the extraction needs.
const MAX_STATS_JSON: usize = 8_192;
/// What the game calls itself and what it says about itself (issue #1950),
/// bounded the way `public.game.display_name` and `.description` already are.
const MAX_NAME: usize = 256;
const MAX_DESCRIPTION: usize = 4_000;
/// The most links a submission may carry, matching what the hub's own edit
/// form caps a hand written list at.
const MAX_LINKS: usize = 12;
/// The most download sources a submission may carry, the hub's own cap.
const MAX_DOWNLOADS: usize = 12;
/// The most map icon types a game may list, and the longest an icon type's name
/// may be (issue #5636), from the hub's `docs/unit-icons.md`.
const MAX_ICON_TYPES: usize = 2_000;
const MAX_ICON_TYPE: usize = 128;

/// One unit as the game declares it.
///
/// Named the way the hub names them, because this struct is the wire shape as
/// well as the shape the webview hands over. Every other type crossing that
/// boundary is snake case, and this one is not, which is the price of having one
/// struct rather than two and a mapping between them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameUnitFacts {
    /// The unit's internal name, which is what the hub keys on.
    pub name: String,
    /// The name a player sees, when the game gives one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub full_name: Option<String>,
    /// Which faction reaches this unit, worked out over the build graph. Absent
    /// for a unit no start unit can reach.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub faction_key: Option<String>,
    /// The units this one can build. Sent in whatever order the game listed
    /// them: the hub sorts and deduplicates before it digests, so order here
    /// cannot churn a revision.
    #[serde(default)]
    pub build_options: Vec<String>,
    /// What this unit turns into: a morph, an upgrade, a tech level
    /// (issue #2063). Sent in target order, deduplicated by the shim that read
    /// it, so the hub's digest does not churn on the order two sources happened
    /// to arrive in. Sent even when empty, the way `build_options` is.
    #[serde(default)]
    pub morph_targets: Vec<Map<String, Value>>,
    /// Everything else the unit declares. Empty until issue #1876 extends the
    /// extraction, and sent anyway so the shape does not change when it does.
    #[serde(default)]
    pub stats: Map<String, Value>,
    /// The icon type the engine draws this unit with on a zoomed out map, as the
    /// game's files say it (issue #5636). `None` says nothing about it, and the
    /// hub keeps the one it holds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_type: Option<String>,
}

/// One faction, as the game's modinfo spells it (issue #1878).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameFaction {
    /// What a unit's `faction_key` points at. The hub joins the two character
    /// for character and normalises nothing beyond trimming, so the caller owns
    /// the agreement between them.
    pub key: String,
    /// The name a player sees, in the game's own spelling.
    pub name: String,
}

/// One of the game's map icon types (issue #5636): its name and its size, a
/// multiplier on the engine's base icon size.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GameIconType {
    pub name: String,
    pub size: f64,
}

/// One place to find the game or its people (issue #1950), the shape
/// coilbox's own branding catalog already uses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameLink {
    pub label: String,
    pub url: String,
}

/// One place to fetch the game from (issue #2954). `value` is a rapid tag, a
/// GitHub `owner/repo` or a web address, as `kind` says. The webview drops a
/// source the hub would refuse before it gets here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameDownload {
    pub kind: String,
    pub value: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
}

/// One whole game, as the webview read it off the archive.
///
/// No `complete` and no envelope: both are this module's to decide, and
/// `complete` in particular is the field that would make a partial read retire
/// the units it did not manage to read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameFacts {
    /// The modinfo shortname, never an archive name. It is what the hub files a
    /// game under, and it is what survives a version bump.
    pub shortname: String,
    /// The archive's declared version string, verbatim. Never parsed, here or
    /// on the hub: a version is whatever the game's author typed.
    pub release: String,
    /// What the game calls itself, off modinfo's `name` (issue #1950). Never
    /// the webview's own display name for a game, which falls back to the
    /// archive filename and can carry a build number. `None` for a game whose
    /// name could not be read, which the hub reads the same way it reads a
    /// missing `factions`: say nothing, do not overwrite what it already holds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// What the game says about itself, off modinfo's optional `description`
    /// tag. `None` for a game that declares none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// Starting links for the game's page, matched out of coilbox's own
    /// curated branding catalog rather than read from the archive. `None` for
    /// a game the catalog does not recognise.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub links: Option<Vec<GameLink>>,
    /// Where the game can be fetched from, best first, out of the same catalog.
    /// `None` for a game the catalog names no source for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub downloads: Option<Vec<GameDownload>>,
    /// The modinfo shortname of the game this one is a mutator of. `None` for
    /// a game with no installed parent, and then the field is not sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_game: Option<String>,
    /// The start unit of each side that has one, which is what roots the build
    /// graph the faction keys came from.
    #[serde(default)]
    pub start_units: Vec<String>,
    /// Every faction the game has. Sending them replaces the set the hub holds
    /// for this game, so `None` and an empty list say different things: nothing
    /// about the factions, against this game having none. A caller that could
    /// not read the sides sends `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub factions: Option<Vec<GameFaction>>,
    /// Every map icon type the game defines (issue #5636). Sending them replaces
    /// the set the hub holds, and an empty list removes them all, so a caller
    /// that could not read the game's icons sends `None`, the way it does for
    /// `factions`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_types: Option<Vec<GameIconType>>,
    pub units: Vec<GameUnitFacts>,
}

/// What the hub did with one faction or unit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GameFactsOutcome {
    /// Current facts changed, and this release's revision was written.
    Accepted,
    /// The facts were already held, but this release had no revision yet. The
    /// ordinary answer the second time a release is reported.
    Recorded,
    /// Nothing was written at all.
    Unchanged,
    /// The entry is malformed, and `said` carries why.
    Refused,
}

/// The answer for one faction or unit. `kind` says which list the name came
/// from, since a faction key and a unit name share no namespace but do share a
/// response.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameFactsResult {
    pub kind: String,
    pub name: String,
    pub outcome: GameFactsOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub said: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GameFactsBody {
    format: String,
    version: u32,
    results: Vec<GameFactsResult>,
}

/// Send one game's facts to the hub, as the signed-in account.
///
/// One result per unit inside a 200, in the order the hub walked them. A unit
/// the hub would not take says nothing about the rest, so a caller reads every
/// result rather than the status code.
///
/// A game the hub could never accept is refused here rather than sent, because
/// the answer to any of it is a 400 for the whole game and the reason would name
/// a field rather than the unit that carries it.
///
/// `consent` is the user's agreement to send what coilbox read off their
/// machine, and the game has to fall inside it.
pub async fn publish_game_facts(
    hub_url: &str,
    game: &GameFacts,
    consent: &AssetUploadConsent,
) -> Result<Vec<GameFactsResult>, String> {
    consent.admits_game(&game.shortname)?;
    let url = api_url(hub_url, SUBMIT_PATH, "Sending a game's units")?;
    let body = check_and_build(game)?;

    // After the game is known to be sendable, so one that could never be
    // accepted does not spend a token refresh finding that out.
    let token = auth::access_token(hub_url)
        .await
        .map_err(|e| auth::explain(&e, hub_url))?;

    send_facts(&url, &token, &body).await
}

/// The body this game will be sent as, or why it cannot be sent at all.
///
/// The size check is on the finished body rather than on an estimate, since it
/// is the only one of these the hub measures in the same units.
fn check_and_build(game: &GameFacts) -> Result<String, String> {
    check_game(game)?;
    let mut built = serde_json::json!({
        "format": SUBMIT_FORMAT,
        "version": SUBMIT_VERSION,
        "shortname": game.shortname.trim(),
        "release": game.release.trim(),
        // The batch is the game, always. See the module docs.
        "complete": true,
        "startUnits": game.start_units,
        "units": game.units,
    });
    // Absent rather than null, because the hub reads both as "say nothing" and
    // absent is the one that does not depend on it carrying on doing so.
    if let Some(factions) = &game.factions {
        built["factions"] = serde_json::json!(factions);
    }
    if let Some(name) = &game.name {
        built["name"] = serde_json::json!(name.trim());
    }
    if let Some(description) = &game.description {
        built["description"] = serde_json::json!(description.trim());
    }
    if let Some(links) = &game.links {
        let trimmed: Vec<Value> = links
            .iter()
            .map(|link| serde_json::json!({ "label": link.label.trim(), "url": link.url.trim() }))
            .collect();
        built["links"] = serde_json::json!(trimmed);
    }
    if let Some(downloads) = &game.downloads {
        built["downloads"] = serde_json::json!(downloads);
    }
    if let Some(base_game) = &game.base_game {
        built["baseGame"] = serde_json::json!(base_game.trim());
    }
    if let Some(icon_types) = &game.icon_types {
        built["iconTypes"] = serde_json::json!(icon_types);
    }
    let body = built.to_string();
    if body.len() > MAX_BYTES {
        return Err(format!(
            "{}'s units come to {} bytes and the hub takes at most {MAX_BYTES} in one request.",
            game.shortname.trim(),
            body.len()
        ));
    }
    Ok(body)
}

/// Everything about a game that can be known without asking.
fn check_game(game: &GameFacts) -> Result<(), String> {
    text("shortname", &game.shortname, MAX_SHORTNAME)?;
    text("release", &game.release, MAX_RELEASE)?;

    // The one that is not a length. A complete batch with no units in it is an
    // instruction to retire every unit the hub holds for this game, so a read
    // that came back empty must not travel as one.
    if game.units.is_empty() {
        return Err(format!(
            "No units could be read out of {}, and sending none would retire every unit the hub holds for it.",
            game.shortname.trim()
        ));
    }
    if game.units.len() > MAX_UNITS {
        return Err(format!(
            "{} has {} units and the hub takes at most {MAX_UNITS} in one request.",
            game.shortname.trim(),
            game.units.len()
        ));
    }
    if game.start_units.len() > MAX_START_UNITS {
        return Err(format!(
            "{} declares {} start units and the hub takes at most {MAX_START_UNITS}.",
            game.shortname.trim(),
            game.start_units.len()
        ));
    }
    for start in &game.start_units {
        text("a start unit", start, MAX_UNIT_NAME)?;
    }

    if let Some(factions) = &game.factions {
        if factions.len() > MAX_FACTIONS {
            return Err(format!(
                "{} declares {} factions and the hub takes at most {MAX_FACTIONS}.",
                game.shortname.trim(),
                factions.len()
            ));
        }
        for faction in factions {
            text("a faction key", &faction.key, MAX_FACTION_KEY)?;
            text(
                &format!("{}'s name", faction.key),
                &faction.name,
                MAX_FACTION_NAME,
            )?;
        }
    }

    if let Some(name) = &game.name {
        optional_text("name", name, MAX_NAME)?;
    }
    if let Some(description) = &game.description {
        optional_text("description", description, MAX_DESCRIPTION)?;
    }
    if let Some(base_game) = &game.base_game {
        text("baseGame", base_game, MAX_SHORTNAME)?;
        if base_game.trim().eq_ignore_ascii_case(game.shortname.trim()) {
            return Err(format!(
                "{} names itself as its base game, which the hub refuses.",
                game.shortname.trim()
            ));
        }
    }
    if let Some(links) = &game.links {
        if links.len() > MAX_LINKS {
            return Err(format!(
                "{} declares {} links and the hub takes at most {MAX_LINKS}.",
                game.shortname.trim(),
                links.len()
            ));
        }
        for link in links {
            if link.label.trim().is_empty() {
                return Err("a link's label is empty, and the hub requires it.".to_string());
            }
            if link.url.trim().is_empty() {
                return Err("a link's url is empty, and the hub requires it.".to_string());
            }
        }
    }

    if let Some(downloads) = &game.downloads {
        if downloads.len() > MAX_DOWNLOADS {
            return Err(format!(
                "{} has {} download sources and the hub takes at most {MAX_DOWNLOADS}.",
                game.shortname.trim(),
                downloads.len()
            ));
        }
    }

    if let Some(icon_types) = &game.icon_types {
        if icon_types.len() > MAX_ICON_TYPES {
            return Err(format!(
                "{} declares {} map icon types and the hub takes at most {MAX_ICON_TYPES}.",
                game.shortname.trim(),
                icon_types.len()
            ));
        }
        let mut seen = std::collections::HashSet::with_capacity(icon_types.len());
        for icon in icon_types {
            text("a map icon type", &icon.name, MAX_ICON_TYPE)?;
            if !seen.insert(icon.name.trim()) {
                return Err(format!(
                    "the map icon type {} is listed twice, and the hub refuses that.",
                    icon.name.trim()
                ));
            }
            if !icon.size.is_finite() {
                return Err(format!(
                    "the map icon type {} has no size the hub can store.",
                    icon.name.trim()
                ));
            }
        }
    }

    for unit in &game.units {
        text("a unit name", &unit.name, MAX_UNIT_NAME)?;
        let about = |field: &str| format!("{}'s {field}", unit.name);
        if let Some(full_name) = &unit.full_name {
            optional_text(&about("full name"), full_name, MAX_FULL_NAME)?;
        }
        if let Some(faction_key) = &unit.faction_key {
            optional_text(&about("faction"), faction_key, MAX_FACTION_KEY)?;
        }
        if unit.build_options.len() > MAX_UNITS {
            return Err(format!(
                "{} lists more than {MAX_UNITS} build options.",
                unit.name
            ));
        }
        for option in &unit.build_options {
            text(&about("build options"), option, MAX_BUILD_OPTION)?;
        }
        if let Some(icon_type) = &unit.icon_type {
            text(&about("map icon type"), icon_type, MAX_ICON_TYPE)?;
        }
        let stats = serde_json::to_string(&unit.stats).unwrap_or_default();
        if stats.len() > MAX_STATS_JSON {
            return Err(format!(
                "{}'s stats come to {} bytes and the hub stores at most {MAX_STATS_JSON} per unit.",
                unit.name,
                stats.len()
            ));
        }
    }
    Ok(())
}

/// One optional string, held to a length but not to being there.
///
/// The hub takes a blank `fullName`, `factionKey`, `name` or `description`
/// without complaint, so refusing one here blocks a whole game over a field the
/// hub never asked for. It is the same all-or-nothing that makes the checks
/// above worth doing, pointed the wrong way: there is no 400 to pre-empt.
///
/// Journeywar declares two unitdefs whose `name` is a single space, and every
/// one of the game's 314 units was lost to them for as long as this was `text`.
fn optional_text(what: &str, value: &str, max: usize) -> Result<(), String> {
    if value.trim().chars().count() > max {
        return Err(format!(
            "{what} is longer than the {max} characters the hub stores."
        ));
    }
    Ok(())
}

/// One string the hub holds to a length, measured after trimming the way its own
/// parser measures it.
fn text(what: &str, value: &str, max: usize) -> Result<(), String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(format!("{what} is empty, and the hub requires it."));
    }
    if trimmed.chars().count() > max {
        return Err(format!(
            "{what} is longer than the {max} characters the hub stores."
        ));
    }
    Ok(())
}

/// One submission request, and what it answered.
async fn send_facts(url: &str, token: &str, body: &str) -> Result<Vec<GameFactsResult>, String> {
    let client = json_client()?;
    let read = post_json_with_retries(&client, url, token, body, ANSWER_LIMIT).await?;
    if read.status != 200 {
        return Err(refusal(read.status, &read.bytes, url));
    }

    let answered: GameFactsBody = serde_json::from_slice(&read.bytes).map_err(|_| {
        format!(
            "The hub at {} did not answer with a game submission.",
            host_of(url)
        )
    })?;
    check_envelope(
        &answered.format,
        answered.version,
        SUBMIT_FORMAT,
        SUBMIT_VERSION,
        url,
    )?;
    Ok(answered.results)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::GameHubServer;

    fn unit(name: &str) -> GameUnitFacts {
        GameUnitFacts {
            name: name.into(),
            full_name: Some(format!("The {name}")),
            faction_key: Some("armada".into()),
            build_options: Vec::new(),
            morph_targets: Vec::new(),
            stats: Map::new(),
            icon_type: None,
        }
    }

    fn faction(key: &str, name: &str) -> GameFaction {
        GameFaction {
            key: key.into(),
            name: name.into(),
        }
    }

    fn link(label: &str, url: &str) -> GameLink {
        GameLink {
            label: label.into(),
            url: url.into(),
        }
    }

    fn game() -> GameFacts {
        GameFacts {
            shortname: "BA".into(),
            release: "12.24".into(),
            name: None,
            description: None,
            links: None,
            downloads: None,
            base_game: None,
            start_units: vec!["armcom".into(), "corcom".into()],
            factions: Some(vec![
                faction("armada", "Armada"),
                faction("cortex", "Cortex"),
            ]),
            icon_types: None,
            units: vec![unit("armcom"), unit("corcom")],
        }
    }

    fn submit_url(hub: &GameHubServer) -> String {
        api_url(&hub.base(), SUBMIT_PATH, "Sending").unwrap()
    }

    // ------------------------------------------------------------------ shape

    /// The body the hub is sent, by the names `parseGameFactsBody` insists on.
    /// It refuses a field name it does not know rather than ignoring it, so a
    /// client sending `full_name` would have the whole game turned away.
    #[test]
    fn the_body_is_the_hubs_own_shape() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();

        assert_eq!(sent["format"], "coilbox-hub-games");
        assert_eq!(sent["version"], 1);
        assert_eq!(sent["shortname"], "BA");
        assert_eq!(sent["release"], "12.24");
        assert_eq!(sent["startUnits"], serde_json::json!(["armcom", "corcom"]));
        assert_eq!(
            sent["factions"],
            serde_json::json!([
                { "key": "armada", "name": "Armada" },
                { "key": "cortex", "name": "Cortex" },
            ])
        );
        assert_eq!(sent["units"][0]["name"], "armcom");
        assert_eq!(sent["units"][0]["fullName"], "The armcom");
        assert_eq!(sent["units"][0]["factionKey"], "armada");
        assert_eq!(sent["units"][0]["buildOptions"], serde_json::json!([]));
        assert_eq!(sent["units"][0]["stats"], serde_json::json!({}));
    }

    /// Every field the body carries, so a field added here without the hub
    /// knowing about it fails a test rather than a whole backfill.
    #[test]
    fn the_body_carries_nothing_the_hub_does_not_know() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();

        let mut fields: Vec<&String> = sent.as_object().unwrap().keys().collect();
        fields.sort();
        assert_eq!(
            fields,
            vec![
                "complete",
                "factions",
                "format",
                "release",
                "shortname",
                "startUnits",
                "units",
                "version",
            ]
        );

        let mut unit_fields: Vec<&String> = sent["units"][0].as_object().unwrap().keys().collect();
        unit_fields.sort();
        assert_eq!(
            unit_fields,
            vec![
                "buildOptions",
                "factionKey",
                "fullName",
                "morphTargets",
                "name",
                "stats"
            ]
        );

        let mut faction_fields: Vec<&String> =
            sent["factions"][0].as_object().unwrap().keys().collect();
        faction_fields.sort();
        assert_eq!(faction_fields, vec!["key", "name"]);
    }

    // ------------------------------------------------------------- map icons

    /// A game with icons sends each unit's icon type and every icon type with
    /// its size, under the names the hub's `docs/unit-icons.md` gives (issue
    /// #5636).
    #[test]
    fn a_game_with_icons_sends_each_units_icon_type_and_the_types() {
        let mut facts = game();
        facts.icon_types = Some(vec![
            GameIconType {
                name: "commander".into(),
                size: 1.5,
            },
            GameIconType {
                name: "default".into(),
                size: 1.0,
            },
        ]);
        facts.units[0].icon_type = Some("commander".into());
        facts.units[1].icon_type = Some("default".into());
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();

        assert_eq!(
            sent["iconTypes"],
            serde_json::json!([
                { "name": "commander", "size": 1.5 },
                { "name": "default", "size": 1.0 },
            ])
        );
        assert_eq!(sent["units"][0]["iconType"], "commander");
        assert_eq!(sent["units"][1]["iconType"], "default");
    }

    /// A game whose icons were not read says nothing about them: neither field
    /// is sent, so the hub keeps what it holds, and the game is still sendable.
    #[test]
    fn a_game_with_no_icon_types_sends_none_and_is_still_sent() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert!(sent.get("iconTypes").is_none());
        assert!(sent["units"][0].get("iconType").is_none());
    }

    #[test]
    fn icon_types_the_hub_would_refuse_are_refused_here() {
        let icon = |name: &str, size: f64| GameIconType {
            name: name.into(),
            size,
        };
        let with = |types: Vec<GameIconType>| GameFacts {
            icon_types: Some(types),
            ..game()
        };
        let twice = check_and_build(&with(vec![icon("kbot", 1.0), icon(" kbot ", 2.0)]));
        assert!(twice.unwrap_err().contains("listed twice"));
        let blank = check_and_build(&with(vec![icon(" ", 1.0)]));
        assert!(blank.unwrap_err().contains("map icon type"));
        let long = check_and_build(&with(vec![icon(&"k".repeat(129), 1.0)]));
        assert!(long.unwrap_err().contains("128"));
        let nan = check_and_build(&with(vec![icon("kbot", f64::NAN)]));
        assert!(nan.unwrap_err().contains("size"));
        let many = (0..=MAX_ICON_TYPES)
            .map(|at| icon(&format!("t{at}"), 1.0))
            .collect();
        assert!(check_and_build(&with(many)).unwrap_err().contains("2000"));

        let mut facts = game();
        facts.units[0].icon_type = Some(String::new());
        assert!(check_and_build(&facts)
            .unwrap_err()
            .contains("map icon type"));
    }

    // --------------------------------------------------- name, description, links

    /// A fixture modinfo carrying a name and a description (issue #1950): both
    /// travel, trimmed.
    #[test]
    fn a_game_with_a_name_and_description_sends_both() {
        let facts = GameFacts {
            name: Some("  SplinterFaction  ".into()),
            description: Some("  A tribute to the TA mod scene.  ".into()),
            ..game()
        };
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();

        assert_eq!(sent["name"], "SplinterFaction");
        assert_eq!(sent["description"], "A tribute to the TA mod scene.");
    }

    /// A fixture modinfo carrying neither (issue #1950): the body carries
    /// neither field, rather than sending them as empty strings. Absent is
    /// what tells the hub to leave its held value alone.
    #[test]
    fn a_game_with_no_name_or_description_sends_neither() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();

        assert!(sent.get("name").is_none());
        assert!(sent.get("description").is_none());
    }

    /// The links coilbox's branding catalog holds for the game travel too,
    /// trimmed the same way name and description are.
    #[test]
    fn a_game_with_links_sends_them_trimmed() {
        let facts = GameFacts {
            links: Some(vec![link(" Website ", " https://splinterfaction.info/ ")]),
            ..game()
        };
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();

        assert_eq!(
            sent["links"],
            serde_json::json!([{ "label": "Website", "url": "https://splinterfaction.info/" }])
        );
    }

    /// A mutator names the game it is built on, trimmed, as `baseGame`.
    #[test]
    fn a_mutator_sends_its_base_game() {
        let facts = GameFacts {
            base_game: Some("  zk  ".into()),
            ..game()
        };
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();
        assert_eq!(sent["baseGame"], "zk");
    }

    /// A game with no parent sends no `baseGame` at all, neither null nor empty.
    #[test]
    fn a_game_with_no_base_game_sends_none() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert!(sent.get("baseGame").is_none());
    }

    /// The field is serialised under the hub's own spelling when the struct
    /// itself is, and skipped when it is `None`.
    #[test]
    fn the_struct_serialises_base_game_only_when_set() {
        let set = serde_json::to_value(GameFacts {
            base_game: Some("zk".into()),
            ..game()
        })
        .unwrap();
        assert_eq!(set["baseGame"], "zk");
        let unset = serde_json::to_value(game()).unwrap();
        assert!(unset.get("baseGame").is_none());
    }

    /// The hub answers 400 to a game that names itself as its base, so it is
    /// refused before it is sent. An overlong or blank name is refused too.
    #[test]
    fn a_bad_base_game_is_refused_before_it_is_sent() {
        for bad in ["ba", " BA ", "", "x"] {
            let base_game = if bad == "x" {
                "x".repeat(65)
            } else {
                bad.to_string()
            };
            let refused = check_game(&GameFacts {
                base_game: Some(base_game),
                ..game()
            })
            .unwrap_err();
            assert!(!refused.is_empty());
        }
    }

    /// No branding catalog match, no `links` field: absent rather than an
    /// empty list, the way `factions` distinguishes not reported from none.
    #[test]
    fn a_game_with_no_links_sends_none() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert!(sent.get("links").is_none());
    }

    /// Where the game can be fetched from travels under the hub's field names,
    /// with no key for a detail a source does not have (issue #2954).
    #[test]
    fn a_game_with_download_sources_sends_them() {
        let facts = GameFacts {
            downloads: Some(vec![GameDownload {
                kind: "rapid".into(),
                value: "metalfactions:stable".into(),
                asset: None,
                filename: None,
            }]),
            ..game()
        };
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();
        assert_eq!(
            sent["downloads"],
            serde_json::json!([{ "kind": "rapid", "value": "metalfactions:stable" }])
        );
    }

    /// An overlong name is refused before the game is sent, the hub's own
    /// bound on `display_name`.
    #[test]
    fn an_overlong_name_is_refused() {
        let refused = check_game(&GameFacts {
            name: Some("x".repeat(MAX_NAME + 1)),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("name"), "{refused}");
    }

    /// An overlong description is refused before the game is sent, the hub's
    /// own bound on `description`.
    #[test]
    fn an_overlong_description_is_refused() {
        let refused = check_game(&GameFacts {
            description: Some("x".repeat(MAX_DESCRIPTION + 1)),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("description"), "{refused}");
    }

    /// Past the hub's link cap the answer is a 400 for the whole game, so this
    /// is refused before it is sent, the way the faction cap already is.
    #[test]
    fn a_game_past_the_link_cap_is_refused_before_it_is_sent() {
        let links: Vec<GameLink> = (0..MAX_LINKS + 1)
            .map(|n| link(&format!("Link {n}"), &format!("https://example.test/{n}")))
            .collect();
        let refused = check_game(&GameFacts {
            links: Some(links),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("at most 12"), "{refused}");
    }

    /// A link missing its label or its url is refused, the same as a link an
    /// owner's own edit form would drop rather than write.
    #[test]
    fn a_link_missing_its_label_or_url_is_refused() {
        let no_label = check_game(&GameFacts {
            links: Some(vec![link("", "https://example.test/")]),
            ..game()
        })
        .unwrap_err();
        assert!(no_label.contains("label"), "{no_label}");

        let no_url = check_game(&GameFacts {
            links: Some(vec![link("Website", "")]),
            ..game()
        })
        .unwrap_err();
        assert!(no_url.contains("url"), "{no_url}");
    }

    /// What a unit turns into travels with the rest of it (issue #2063).
    #[test]
    fn a_unit_sends_what_it_turns_into() {
        let mut facts = game();
        facts.units[0].morph_targets = vec![serde_json::json!({
            "into": "armcom1",
            "morphtime": 10,
        })
        .as_object()
        .unwrap()
        .clone()];
        let sent: Value = serde_json::from_str(&check_and_build(&facts).unwrap()).unwrap();
        assert_eq!(
            sent["units"][0]["morphTargets"],
            serde_json::json!([{ "into": "armcom1", "morphtime": 10 }])
        );
    }

    /// The field is sent even when there is nothing in it, the way
    /// `build_options` is: a worker too old to report morphs sends an empty
    /// list, not an absent field.
    #[test]
    fn a_unit_that_morphs_nowhere_sends_an_empty_list() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert_eq!(sent["units"][0]["morphTargets"], serde_json::json!([]));
    }

    /// The hub reads a missing `factions` and a null one the same way, and both
    /// leave the set it holds alone. Absent is the one that stays true if it
    /// ever stops reading null that way.
    #[test]
    fn a_game_whose_sides_could_not_be_read_says_nothing_about_its_factions() {
        let sent: Value = serde_json::from_str(
            &check_and_build(&GameFacts {
                factions: None,
                ..game()
            })
            .unwrap(),
        )
        .unwrap();

        assert!(sent.get("factions").is_none());
    }

    /// A faction key is only worth anything if a unit points at it, and the hub
    /// joins the two verbatim. Nothing here rewrites either.
    #[test]
    fn a_faction_key_travels_exactly_as_the_unit_spells_it() {
        let sent: Value = serde_json::from_str(
            &check_and_build(&GameFacts {
                factions: Some(vec![faction("legião", "Legião")]),
                units: vec![GameUnitFacts {
                    faction_key: Some("legião".into()),
                    ..unit("legcom")
                }],
                ..game()
            })
            .unwrap(),
        )
        .unwrap();

        assert_eq!(sent["factions"][0]["key"], "legião");
        assert_eq!(sent["factions"][0]["name"], "Legião");
        assert_eq!(sent["units"][0]["factionKey"], "legião");
    }

    /// The hub computes the digest over the normalised entry, and a declared one
    /// reads as unchanged facts for ever. It is not a field this can send,
    /// because the body is built from the struct rather than passed through.
    #[test]
    fn no_digest_travels_however_hard_a_caller_tries() {
        let claimed: GameUnitFacts = serde_json::from_str(
            r#"{"name":"armcom","factsDigest":"deadbeef","facts_digest":"deadbeef"}"#,
        )
        .unwrap();
        let sent = serde_json::to_value(claimed).unwrap();
        assert!(sent.get("factsDigest").is_none());
        assert!(sent.get("facts_digest").is_none());
    }

    /// The batch is the game, so `complete` is always true and is never the
    /// caller's to set.
    #[test]
    fn a_submission_is_always_the_whole_game() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert_eq!(sent["complete"], true);
    }

    /// The hub's own answer, copied from what `submitGameFacts` builds.
    #[test]
    fn the_hubs_own_answer_parses() {
        let answered: GameFactsBody = serde_json::from_str(
            r#"{"format":"coilbox-hub-games","version":1,"results":[{"kind":"unit","name":"armcom","outcome":"accepted"},{"kind":"unit","name":"corcom","outcome":"recorded"},{"kind":"unit","name":"armflash","outcome":"unchanged"},{"kind":"faction","name":"armada","outcome":"refused","said":"`key` is required."}]}"#,
        )
        .unwrap();

        assert_eq!(answered.format, SUBMIT_FORMAT);
        assert_eq!(
            answered
                .results
                .iter()
                .map(|r| r.outcome)
                .collect::<Vec<_>>(),
            vec![
                GameFactsOutcome::Accepted,
                GameFactsOutcome::Recorded,
                GameFactsOutcome::Unchanged,
                GameFactsOutcome::Refused,
            ]
        );
        assert_eq!(answered.results[3].kind, "faction");
        assert!(answered.results[3].said.as_deref().unwrap().contains("key"));
        assert!(answered.results[0].said.is_none());
    }

    #[test]
    fn the_route_is_built_off_the_configured_base() {
        assert_eq!(
            api_url("https://hub.example/", SUBMIT_PATH, "Sending").unwrap(),
            "https://hub.example/api/v1/games/facts"
        );
    }

    // --------------------------------------------------------- what is refused

    /// The one local check that is not a length. A complete batch is an
    /// instruction to retire every unit it did not name, so a read that came
    /// back empty must not travel as one.
    #[test]
    fn a_game_whose_units_could_not_be_read_is_not_sent_as_an_empty_one() {
        let refused = check_game(&GameFacts {
            units: Vec::new(),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("retire every unit"), "{refused}");
    }

    /// A game with no version string cannot be sent at all: the hub requires
    /// `release` and answers 400 for the whole game without one. The sweep skips
    /// it before it gets this far, and this is what would catch one that did.
    #[test]
    fn a_game_that_declares_no_version_is_refused_by_name() {
        let refused = check_game(&GameFacts {
            release: "  ".into(),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("release"), "{refused}");
    }

    #[test]
    fn a_game_with_no_shortname_is_refused_by_name() {
        let refused = check_game(&GameFacts {
            shortname: String::new(),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("shortname"), "{refused}");
    }

    /// The hub would answer 400 naming the field. Naming the unit is what
    /// whoever has to fix the extraction can act on.
    #[test]
    fn an_overlong_field_is_refused_by_the_unit_that_carries_it() {
        let mut too_long = unit("armcom");
        too_long.full_name = Some("x".repeat(MAX_FULL_NAME + 1));
        let refused = check_game(&GameFacts {
            units: vec![too_long],
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("armcom"), "{refused}");
        assert!(refused.contains("full name"), "{refused}");
    }

    /// The four optional fields the hub takes blank. Refusing one here costs
    /// the whole game, and there is no 400 to pre-empt: `parseGameFactsBody`
    /// accepts every one of these. Journeywar's `ginfernalmachine` declares its
    /// name as a single space, which used to lose all 314 of the game's units.
    #[test]
    fn a_blank_optional_field_does_not_lose_the_game() {
        let blank = GameFacts {
            name: Some(" ".into()),
            description: Some(" ".into()),
            units: vec![GameUnitFacts {
                full_name: Some(" ".into()),
                faction_key: Some(" ".into()),
                ..unit("ginfernalmachine")
            }],
            ..game()
        };

        assert!(check_game(&blank).is_ok(), "{:?}", check_game(&blank));
        assert!(check_and_build(&blank).is_ok());
    }

    /// The fields either side of it are still required, because the hub really
    /// does answer 400 for the whole game on each: an empty unit name, an empty
    /// faction key and an empty start unit.
    #[test]
    fn the_fields_the_hub_requires_are_still_refused() {
        let no_unit_name = check_game(&GameFacts {
            units: vec![GameUnitFacts {
                name: " ".into(),
                ..unit("armcom")
            }],
            ..game()
        })
        .unwrap_err();
        assert!(no_unit_name.contains("unit name"), "{no_unit_name}");

        let no_faction_key = check_game(&GameFacts {
            factions: Some(vec![faction(" ", "Armada")]),
            ..game()
        })
        .unwrap_err();
        assert!(no_faction_key.contains("faction key"), "{no_faction_key}");

        let no_start = check_game(&GameFacts {
            start_units: vec![" ".into()],
            ..game()
        })
        .unwrap_err();
        assert!(no_start.contains("start unit"), "{no_start}");
    }

    #[test]
    fn a_game_past_the_unit_cap_is_refused_before_it_is_sent() {
        let units: Vec<GameUnitFacts> = (0..MAX_UNITS + 1)
            .map(|n| unit(&format!("armunit{n}")))
            .collect();
        let refused = check_game(&GameFacts { units, ..game() }).unwrap_err();
        assert!(refused.contains("at most 2000"), "{refused}");
    }

    /// The hub answers 413 for the whole game past this, which would say nothing
    /// about which game.
    #[test]
    fn a_game_past_the_faction_cap_is_refused_before_it_is_sent() {
        let factions: Vec<GameFaction> = (0..MAX_FACTIONS + 1)
            .map(|n| faction(&format!("side{n}"), &format!("Side {n}")))
            .collect();
        let refused = check_game(&GameFacts {
            factions: Some(factions),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("at most 64"), "{refused}");
    }

    /// Named by the key, which is the half of the pair somebody can find in the
    /// modinfo.
    #[test]
    fn an_overlong_faction_name_is_refused_by_the_key_that_carries_it() {
        let refused = check_game(&GameFacts {
            factions: Some(vec![faction("armada", &"x".repeat(MAX_FACTION_NAME + 1))]),
            ..game()
        })
        .unwrap_err();
        assert!(refused.contains("armada"), "{refused}");
        assert!(refused.contains("name"), "{refused}");
    }

    /// The byte cap, measured on the finished body because that is what the hub
    /// measures.
    #[test]
    fn a_game_past_the_byte_cap_is_refused_before_it_is_sent() {
        let units: Vec<GameUnitFacts> = (0..MAX_UNITS)
            .map(|n| GameUnitFacts {
                build_options: (0..100).map(|b| format!("armbuildable{n}x{b}")).collect(),
                ..unit(&format!("armunit{n}"))
            })
            .collect();
        let refused = check_and_build(&GameFacts { units, ..game() }).unwrap_err();
        assert!(refused.contains("at most 2000000"), "{refused}");
    }

    /// Stats travel as the extraction wrote them, which is the whole of what a
    /// unit page shows. Nothing here reshapes them: the hub stores schemaless
    /// JSON and renders what arrives.
    #[test]
    fn a_units_stats_travel_as_the_extraction_wrote_them() {
        let mut stats = Map::new();
        stats.insert("health".into(), serde_json::json!(3000));
        stats.insert(
            "weapons".into(),
            serde_json::json!([{ "damage": 450, "projectile": "DGun" }]),
        );
        let sent: Value = serde_json::from_str(
            &check_and_build(&GameFacts {
                units: vec![GameUnitFacts {
                    stats,
                    ..unit("armcom")
                }],
                ..game()
            })
            .unwrap(),
        )
        .unwrap();

        assert_eq!(sent["units"][0]["stats"]["health"], 3000);
        assert_eq!(
            sent["units"][0]["stats"]["weapons"],
            serde_json::json!([{ "damage": 450, "projectile": "DGun" }])
        );
    }

    /// A unit that declares nothing measurable sends an empty object rather
    /// than none, so the field is one shape whatever the game turned out to
    /// have.
    #[test]
    fn a_unit_with_nothing_to_say_still_carries_a_stats_object() {
        let sent: Value = serde_json::from_str(&check_and_build(&game()).unwrap()).unwrap();
        assert_eq!(sent["units"][0]["stats"], serde_json::json!({}));
    }

    /// Past the hub's per-unit cap the answer is a 400 for the whole game
    /// naming the field, which says nothing about which unit blew it. Naming
    /// the unit is what whoever has to fix the extraction can act on.
    #[test]
    fn a_unit_past_the_stats_cap_is_refused_by_name() {
        let mut stats = Map::new();
        stats.insert(
            "weapons".into(),
            serde_json::json!(vec!["x".repeat(64); MAX_STATS_JSON / 32]),
        );
        let refused = check_game(&GameFacts {
            units: vec![GameUnitFacts {
                stats,
                ..unit("armcom")
            }],
            ..game()
        })
        .unwrap_err();

        assert!(refused.contains("armcom"), "{refused}");
        assert!(refused.contains("at most 8192"), "{refused}");
    }

    /// A game that could never be accepted fails before a token refresh is spent
    /// finding that out.
    #[tokio::test]
    async fn a_game_that_cannot_be_sent_fails_before_any_request() {
        let refused = publish_game_facts(
            "https://hub.example",
            &GameFacts {
                units: Vec::new(),
                ..game()
            },
            &AssetUploadConsent::for_test(),
        )
        .await
        .unwrap_err();
        assert!(refused.contains("retire every unit"), "{refused}");
    }

    // ----------------------------------------------------------- the request

    #[tokio::test]
    async fn one_game_is_one_request_and_the_token_goes_out_as_a_bearer_header() {
        let hub = GameHubServer::accepting();

        let results = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap();

        assert_eq!(results.len(), 2);
        assert_eq!(results[0].name, "armcom");
        assert_eq!(results[0].outcome, GameFactsOutcome::Accepted);
        assert_eq!(hub.requests(), 1);
        assert!(hub.last_headers().contains("authorization: bearer a-token"));
    }

    /// Another program on the machine can probe the stand-in hub's port. Its
    /// `GET /` is no part of the submission, so it is not counted.
    #[tokio::test]
    async fn a_stray_request_to_the_stand_in_hub_is_not_counted() {
        let hub = GameHubServer::accepting();
        let stray = coilbox_http::client().unwrap().get(hub.base()).send().await;
        assert!(stray.is_err(), "the stand-in answered a GET /");

        send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap();

        assert_eq!(hub.requests(), 1);
    }

    /// Sending the same game twice writes nothing the second time, which is what
    /// makes a backfill safe to leave running.
    #[tokio::test]
    async fn a_game_sent_twice_is_unchanged_the_second_time() {
        let hub = GameHubServer::accepting();
        let body = check_and_build(&game()).unwrap();

        send_facts(&submit_url(&hub), "a-token", &body)
            .await
            .unwrap();
        let again = send_facts(&submit_url(&hub), "a-token", &body)
            .await
            .unwrap();

        assert!(again
            .iter()
            .all(|r| r.outcome == GameFactsOutcome::Unchanged));
    }

    /// A unit the hub would not take is a result inside a 200 rather than an
    /// error, so the rest of the game still landed.
    #[tokio::test]
    async fn a_refused_unit_does_not_lose_the_game() {
        let hub = GameHubServer::answering(
            200,
            serde_json::json!({
                "format": SUBMIT_FORMAT,
                "version": 1,
                "results": [
                    { "kind": "unit", "name": "armcom", "outcome": "accepted" },
                    { "kind": "unit", "name": "corcom", "outcome": "refused", "said": "`stats` holds more than 8192 bytes of JSON." },
                ],
            }),
        );

        let results = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap();

        assert_eq!(results[0].outcome, GameFactsOutcome::Accepted);
        assert_eq!(results[1].outcome, GameFactsOutcome::Refused);
        assert!(results[1].said.as_deref().unwrap().contains("stats"));
    }

    /// A body the hub will not parse is a 400 for the whole game, and its own
    /// words survive because it is the side that knows which field it objected
    /// to.
    #[tokio::test]
    async fn the_hubs_own_words_survive_a_refusal() {
        let hub = GameHubServer::answering(
            400,
            serde_json::json!({ "error": "A unit unknown field: full_name" }),
        );

        let refused = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap_err();

        assert!(refused.contains("unknown field: full_name"), "{refused}");
    }

    #[tokio::test]
    async fn a_refused_sign_in_says_what_to_do_and_is_not_tried_again() {
        let hub = GameHubServer::answering(401, serde_json::json!({ "error": "no" }));

        let refused = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap_err();

        assert!(refused.contains("Sign in again"), "{refused}");
        assert_eq!(hub.requests(), 1);
    }

    /// A 5xx is the hub not answering just now, so it is worth another go.
    #[tokio::test]
    async fn a_hub_that_recovers_gets_the_same_game_again() {
        let hub = GameHubServer::answering_in_turn(&[
            (503, serde_json::json!({ "error": "no" })),
            (
                200,
                serde_json::json!({
                    "format": SUBMIT_FORMAT,
                    "version": 1,
                    "results": [{ "kind": "unit", "name": "armcom", "outcome": "accepted" }],
                }),
            ),
        ]);

        let results = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap();

        assert_eq!(results[0].outcome, GameFactsOutcome::Accepted);
        assert_eq!(hub.requests(), 2);
    }

    #[tokio::test]
    async fn a_hub_that_speaks_a_newer_version_is_not_guessed_at() {
        let hub = GameHubServer::answering(
            200,
            serde_json::json!({ "format": SUBMIT_FORMAT, "version": 2, "results": [] }),
        );

        let refused = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap_err();

        assert!(refused.contains("Update coilbox"), "{refused}");
    }

    #[tokio::test]
    async fn something_that_is_not_a_hub_is_not_read_as_an_answer() {
        let hub = GameHubServer::answering(200, serde_json::json!({ "results": [] }));

        let refused = send_facts(
            &submit_url(&hub),
            "a-token",
            &check_and_build(&game()).unwrap(),
        )
        .await
        .unwrap_err();

        assert!(
            refused.contains("did not answer with a game submission"),
            "{refused}"
        );
    }

    // ------------------------------------------------------------------- live

    /// What a hub says to the route with no token. Needs a hub running at the
    /// address below and no account, and sends no facts.
    ///
    /// ```text
    /// cargo test -p tauri-plugin-coilbox-hub live_game_facts_need_a_token -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "reaches a running hub, so it cannot run in CI"]
    async fn live_game_facts_need_a_token() {
        let url = api_url("http://localhost:3000", SUBMIT_PATH, "Sending").unwrap();
        let response = coilbox_http::client()
            .unwrap()
            .post(&url)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(check_and_build(&game()).unwrap())
            .send()
            .await
            .expect("the hub could not be reached");
        let status = response.status().as_u16();
        println!("{status}: {}", response.text().await.unwrap_or_default());
        assert_eq!(status, 401);
    }

    /// A two faction game landing in a local hub's catalog, and staying put the
    /// second time. Needs a hub at the address below and an access token for an
    /// account on it in `COILBOX_HUB_TOKEN`.
    ///
    /// This is the one thing the stand-in above cannot prove: that the body this
    /// module builds is a body the hub's own parser accepts. Point it at a local
    /// hub only. It writes to whatever it is pointed at.
    ///
    /// ```text
    /// COILBOX_HUB_TOKEN=... cargo test -p tauri-plugin-coilbox-hub live_game_facts_land -- --ignored --nocapture
    /// ```
    #[tokio::test]
    #[ignore = "writes to a running hub, so it cannot run in CI"]
    async fn live_game_facts_land_in_the_catalog() {
        let token = std::env::var("COILBOX_HUB_TOKEN").expect("COILBOX_HUB_TOKEN is not set");
        let url = api_url("http://localhost:3000", SUBMIT_PATH, "Sending").unwrap();
        let two_factions = GameFacts {
            shortname: "CBTEST".into(),
            release: "1.0".into(),
            name: None,
            description: None,
            links: None,
            downloads: None,
            base_game: None,
            start_units: vec!["armcom".into(), "corcom".into()],
            factions: Some(vec![
                faction("armada", "Armada"),
                faction("cortex", "Cortex"),
            ]),
            icon_types: None,
            units: vec![
                GameUnitFacts {
                    build_options: vec!["armlab".into()],
                    ..unit("armcom")
                },
                GameUnitFacts {
                    faction_key: Some("armada".into()),
                    ..unit("armlab")
                },
                GameUnitFacts {
                    faction_key: Some("cortex".into()),
                    build_options: vec!["corlab".into()],
                    ..unit("corcom")
                },
                GameUnitFacts {
                    faction_key: Some("cortex".into()),
                    ..unit("corlab")
                },
            ],
        };
        let body = check_and_build(&two_factions).unwrap();

        let first = send_facts(&url, &token, &body).await.unwrap();
        println!("first: {first:?}");
        assert!(first.iter().all(|r| r.outcome != GameFactsOutcome::Refused));

        let again = send_facts(&url, &token, &body).await.unwrap();
        println!("again: {again:?}");
        assert!(again
            .iter()
            .all(|r| r.outcome == GameFactsOutcome::Unchanged));
    }

    #[tokio::test]
    async fn a_grant_for_one_game_refuses_another_games_facts() {
        use crate::consent::{AssetUploadConsent, SendSubject};
        let proof = AssetUploadConsent::for_test_subject(SendSubject::Game {
            shortname: "sf".into(),
        });
        let said = publish_game_facts("http://127.0.0.1:9", &game(), &proof)
            .await
            .unwrap_err();
        assert_eq!(said, "This send was started for sf and cannot send BA.");
    }
}
