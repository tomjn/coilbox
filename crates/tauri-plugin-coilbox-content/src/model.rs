//! The wire types the plugin's commands answer with. They live in
//! `coilbox-replay`, which has no Tauri in it, so a command line tool can read
//! the same shapes.

pub use coilbox_replay::model::*;
