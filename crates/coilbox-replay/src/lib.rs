//! Reads a Spring/Recoil replay and plays it back headless under coilbox's own
//! Lua, with no Tauri in the way, so the app and a command line tool run the
//! same code (issue #5616).
//!
//! - [`demofile`]: the header, start-script and trailer of a demo file.
//! - [`stream`]: the demo stream, which is what each player did.
//! - [`analysis`]: the headless playback run, its log and the divergence rules.
//! - [`retarget`]: the copy of a replay pointed at another game.
//! - [`playback`]: the playback game's adapters and the lookup of an installed
//!   game, which the app answers with unitsync.

pub mod analysis;
pub mod demofile;
pub mod faction_picks;
pub mod lua_msg;
pub mod match_setup;
pub mod model;
pub mod playback;
pub mod retarget;
pub mod stream;
pub mod unit_def;
