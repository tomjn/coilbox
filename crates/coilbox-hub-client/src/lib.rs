//! Talking to a coilbox hub with no app around it.
//!
//! The app's hub plugin (`tauri-plugin-coilbox-hub`) and the command line
//! replay runner both send a replay's analysis and track through this crate, so
//! the two cannot drift apart. It has no tauri, keychain or sign-in code. The
//! caller supplies the hub's bearer token.
//!
//! - [`endpoint`] turns a hub address into a route and posts JSON to it.
//! - [`uploads`] is the chunked upload to a mirror, and [`uploads::analysis`]
//!   is the analysis post.
//! - [`retry`] is how many times and how often a request is sent again.

use std::time::Duration;

pub mod endpoint;
pub mod retry;
pub mod uploads;

/// How long the connection to a hub or mirror may take to open.
///
/// Mirrors `coilbox_oauth::HTTP_TIMEOUT`. That crate is not a dependency here
/// because it pulls in a tauri plugin, and this crate must build without tauri.
pub const HTTP_TIMEOUT: Duration = Duration::from_secs(30);
