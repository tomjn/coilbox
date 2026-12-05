//! Turning a configured hub address into a route on it, and posting JSON to it.
//!
//! The code is in `coilbox-hub-client`, so the command line replay runner uses
//! the same rule for when a bearer token may be sent. This module keeps the
//! paths the rest of the plugin imports it by.

pub use coilbox_hub_client::endpoint::*;
