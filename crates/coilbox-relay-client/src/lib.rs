//! Coilbox's end of the relay agent, the sidecar that carries a relayed battle.
//!
//! Nothing here knows about a lobby connection.
//! `tauri-plugin-coilbox-multiplayer` owns those, and its `relay_host` joins the
//! two: it gets the credential from the lobby and starts the agent with it.

/// Telling the relay agent sidecar which addresses may reach a relayed battle.
pub mod relay_agent;
/// Where the relay agent binary is, what to start it with, and how to tell
/// whether one is already relaying a battle.
pub mod relay_sidecar;
