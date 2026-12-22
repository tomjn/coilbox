//! The Tachyon lobby client, below the live connection.
//!
//! Nothing here knows about the registry of connections, the frontend's event
//! channel or Tauri's commands. `tauri-plugin-coilbox-multiplayer` owns those,
//! and its `tachyon_conn` runs the connection task that calls into this crate.

/// The OAuth browser sign-in that produces a Tachyon bearer token.
pub mod tachyon_auth;
/// Who our friends are on a Tachyon connection, and who has asked to be.
pub mod tachyon_friends;
/// The lobbies a Tachyon server lists, folded into the battle list.
pub mod tachyon_lobbies;
/// The queues a Tachyon server matches players in, and the match it finds.
pub mod tachyon_matchmaking;
/// Direct messages and lobby chat, which is all the chat Tachyon has.
pub mod tachyon_messaging;
/// The party we are in on a Tachyon connection, and who has asked us into
/// theirs.
pub mod tachyon_parties;
/// The lobby we are in, held as Tachyon describes it and projected into the
/// battle room.
pub mod tachyon_room;
/// Matching Tachyon responses to requests, over [`tachyon_ws`].
pub mod tachyon_rpc;
/// A whole Tachyon session through parse and reduce, asserting the state it
/// builds. The counterpart of the line protocol's `login_transcript` test.
#[cfg(test)]
mod tachyon_transcript;
/// Who is online on a Tachyon connection, and who we are on it.
pub mod tachyon_users;
/// The WebSocket transport everything above is carried over.
pub mod tachyon_ws;
