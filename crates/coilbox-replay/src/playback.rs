//! What the playback game and the analysis run share: the Lua coilbox ships for
//! the rewind player, and the questions about the game a replay depends on that
//! only its installed archive can answer.

pub mod adapter;

include!(concat!(env!("OUT_DIR"), "/rewind_player_files.rs"));
include!(concat!(env!("OUT_DIR"), "/rewind_player_adapters.rs"));

/// What a launch needs to know about the game the playback depends on.
pub struct BaseGame {
    /// The game's short name, from its modinfo, however the caller reads it.
    pub short_name: String,
    /// The game's version, when it declares one.
    pub version: Option<String>,
    /// The adapter the game holds at [`adapter::PATH`] in its own archive, when
    /// it holds one, or why it could not be read.
    pub own_adapter: Result<Option<String>, String>,
}

/// What an analysis run asks of the installed games. The app answers it with
/// the engine's archive scan through unitsync, and a program with no unitsync
/// answers it however it can.
///
/// `datadirs` is the run's data folders joined with
/// [`coilbox_proc::DATADIR_SEP`], as the engine's `SPRING_DATADIR` takes them.
pub trait GameLookup {
    /// The game's modinfo short name.
    fn short_name(&self, engine_dir: &str, datadirs: &str, game: &str) -> Result<String, String>;
    /// Short name, version and the game's own adapter text.
    fn installed_game(
        &self,
        engine_dir: &str,
        datadirs: &str,
        game: &str,
    ) -> Result<BaseGame, String>;
}
