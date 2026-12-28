//! Pure, IO-free TASServer / Recoil lobby protocol engine.
//!
//! This crate owns the *protocol* and the *authoritative lobby state* — it takes
//! server lines in and returns typed messages and state deltas out. It performs no
//! IO: opening the socket and TLS live in `coilbox-lobby-tls`, and the connection
//! and Tauri IPC in `tauri-plugin-coilbox-multiplayer`, which drives this crate. Keeping it pure is what lets the bitfields, the parser
//! and the state reducer be golden-tested in isolation (mirrors the `anim` crate).
//!
//! # Surface
//! - [`parse_line`] turns a raw server line into a typed [`ServerMessage`].
//! - [`redact_line`] takes the secrets out of a line before it is shown or kept,
//!   and [`redact_json`] does the same for the protocols that carry JSON.
//! - The [`command`] module builds outgoing wire lines (no trailing newline).
//! - [`ClientStatus`] / [`BattleStatus`] pack and unpack the status bitfields.
//! - [`password_hash`] computes the login password hash.
//! - [`reduce`] applies a [`ServerMessage`] to [`LobbyState`], emitting [`Delta`]s.
//! - [`AdminCollector`] reads uberserver's answer to a moderator command.
//! - [`LoginMachine`] drives the reply-driven login handshake.
//! - The [`server`] module is the mirror, for hosting a room with no lobby
//!   server: it parses client lines and builds server ones.

mod admin_reply;
pub mod command;
mod hash;
mod login;
mod message;
mod redact;
mod redact_json;
mod reduce;
mod ring;
mod script_password;
pub mod server;
mod state;
mod status;
mod vote;

pub use admin_reply::{
    AccountDetails, AdminCollector, AdminReply, AdminShape, BanEntry, BlacklistEntry,
    BridgedDetails, ChannelBanEntry, ChannelMuteEntry, Heard, IpBinding, UserInfo,
};
pub use hash::password_hash;
pub use login::{LoginConfig, LoginMachine, LoginMode, LoginPhase};
pub use message::{parse_line, ServerMessage};
pub use redact::{redact_line, Direction};
pub use redact_json::redact_json;
pub use reduce::{
    begin_channel_list, push_chat, push_dm, record_outgoing_private, reduce, reduce_at, Delta,
};
pub use ring::{RingAnswer, RingHost};
pub use script_password::fits_start_script;
pub use state::{
    Battle, Bot, ChannelState, ChatKind, ChatMsg, Debriefing, DebriefingAward, DebriefingPlayer,
    DirChannel, LobbyState, MatchFound, MatchQueue, Matchmaking, MemberStatus, Party, Rating,
    StartRect, TurnCredentials, User, Vote,
};
pub use status::{
    default_battle_status, team_color_from_rgb, team_color_rgb, BattleStatus, ClientStatus,
};
