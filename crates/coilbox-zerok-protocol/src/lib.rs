//! The Zero-K lobby protocol, as far as coilbox uses it.
//!
//! This talks to Zero-K's official server at `zero-k.info`, which the
//! [Zero-K-Infrastructure][repo] project develops. The list of messages in
//! [`types`] is coilbox's own: it holds what coilbox sends and what it reads,
//! and nothing else. No file or script follows the server's project, so a change
//! on that side is made here by hand. Nothing in this crate does any IO.
//!
//! [repo]: https://github.com/ZeroK-RTS/Zero-K-Infrastructure
//!
//! # Changing the list
//!
//! 1. Edit the message in `src/types.rs`, with the field's name exactly as it is
//!    on the wire.
//! 2. Add the field to that message in `src/samples.json`. A test fails until
//!    the two agree.
//! 3. If the field holds a password, a token or a hash, a test in
//!    `coilbox-lobby-protocol` fails until `redact_json.rs` says whether the
//!    lobby console may show it.
//!
//! # Reading and writing
//!
//! [`ZerokMessage::decode`] takes a message name and its JSON body. It never
//! fails. A message that is not in the list is [`ZerokMessage::Unknown`], and one
//! whose body does not fit is [`ZerokMessage::Invalid`]. The protocol console
//! shows the line in both cases. A field that is not in the list is skipped.
//!
//! Every message implements [`Command`], and [`line::to_line`] writes one.
//!
//! # How values travel
//!
//! - The server leaves out a field that has no value, and coilbox does the same.
//!   Text, lists and objects can always be missing, so they are `Option`.
//! - A plain number or flag is always written, 0 and false included. If one is
//!   missing it reads as 0 or false, and a `null` there makes the message invalid.
//! - A choice from a fixed set travels as a number. One coilbox does not know is
//!   kept in the type's `Other`.
//! - A date is ISO 8601 text and stays text, because the server may write it with
//!   `Z`, with an offset or with no time zone.
//!
//! # What coilbox will not carry
//!
//! A message coilbox does not use yet can be added when something needs it, which
//! the `lobby-protocol-gap` label tracks. Three things are left out on purpose.
//!
//! **Steam authentication.** The server also takes a Steam ticket to sign in or
//! register, and coilbox never sends one. A ticket is only valid for the Steam
//! App ID it was minted under and the server checks Zero-K's, so a third-party
//! client can only do this by introducing itself to Steam as Zero-K.
//! Steam sign-in is bound up with account identity, ban evasion checks and the
//! VPN exemption on Zero-K's server, and it belongs to that project rather than
//! to us. Coilbox signs in with a name and password and says so on the login
//! form. See coilbox issue #1988.
//!
//! **Planet Wars.** The server's `Pw*` messages, its faction list and the
//! faction on a player are Zero-K's persistent metagame: a campaign map, faction
//! membership, attack charges and the votes that pick a planet to fight over. It
//! is theirs to run, its state lives on their server and their website, and a
//! lobby client that half implemented it would be a worse way to play it than the
//! one they already ship. So they are not in the list, deliberately and not for
//! now.
//!
//! `BattleMode::PlanetWars` is the exception that proves it. That is a battle
//! mode a room can be in, which the battle list shows like any other, and
//! showing it is not taking part.
//!
//! **Zero-K's own content distribution.** The engine mirror at
//! `zero-k.info/engine`, the `ContentService.svc` endpoint and the `Resources`
//! image host are infrastructure the Zero-K project runs for its own client, not
//! shared Spring ecosystem services of the kind coilbox already uses. Coilbox
//! fetches Zero-K content through rapid from `repos.springrts.com` like anything
//! else, and a battle naming something rapid does not carry stays unjoinable.
//! See coilbox issues #1976, #1977 and #1980.
//!
//! # A server this is not for
//!
//! `FIGHTORDER/ZkInfraNeo` is a separate from-scratch rewrite of the Zero-K
//! backend. Its own planning document says it is "not obligated to preserve
//! legacy protocols, schemas, class designs, routes, or bugs" and that backward
//! compatibility is opt-in, so it is not a server these types describe and
//! coilbox does not target it. If it ever becomes the server Zero-K's players
//! are on, that is a decision to take then, against whatever protocol it has
//! settled on by that point.

#[macro_use]
mod define;

/// The wire line, which is a command name, a space and a JSON object.
pub mod line;

/// The messages coilbox uses, and the types inside them.
pub mod types;

pub use types::{ZerokMessage, COMMANDS};

/// Which side sends a message, among those coilbox uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    /// The server sends it to coilbox.
    Server,
    /// Coilbox sends it to the server.
    Client,
    /// Both do.
    Both,
}

/// A message that can go out as a wire line.
pub trait Command: serde::Serialize {
    /// The name it travels under.
    const NAME: &'static str;
    /// The side that sends it.
    const DIRECTION: Direction;
}

#[cfg(test)]
mod tests;
