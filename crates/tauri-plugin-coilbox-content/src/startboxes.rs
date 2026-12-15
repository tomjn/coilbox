//! The start boxes a map or a game defines for Zero-K (issue #4194). The files
//! are read and evaluated by `coilbox-startboxes`.

use coilbox_startboxes::{find, GameConstants, RoomAllyTeam, Source};
use picoframe_core::CliResult;
use serde_json::json;

/// `content_start_boxes`: the start boxes Zero-K uses on `mapName`, read from
/// `gameArchive` and the map (issue #4194). `mapSizeX` and `mapSizeZ` are the
/// map's size in world units and `allyTeams` who is in the room, which the
/// files read through `GetTeamList`, `GetTeamCount` and `Gametype`.
///
/// Answers `{ config }`, where `config` is null when neither file exists or
/// the file failed. A failure is logged and its reason returned as `error`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn content_start_boxes(
    engine_path: String,
    data_dir: String,
    game_archive: String,
    map_name: String,
    map_size_x: f64,
    map_size_z: f64,
    ally_teams: Vec<RoomAllyTeam>,
) -> CliResult {
    let game = GameConstants {
        map_name: map_name.clone(),
        map_size_x,
        map_size_z,
    };
    let archive = game_archive.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        find(
            |source, file| {
                let archive = match source {
                    Source::Game => &archive,
                    Source::Map => &game.map_name,
                };
                tauri_plugin_coilbox_unitsync::archive_text_blocking(
                    &engine_path,
                    &data_dir,
                    archive,
                    file,
                )
            },
            &game,
            &ally_teams,
        )
    })
    .await
    .unwrap_or_else(|e| Err(format!("the start box task failed: {e}")));
    match result {
        Ok(config) => CliResult::ok(json!({ "config": config })),
        Err(e) => {
            eprintln!("[start-boxes] no start boxes for {map_name} in {game_archive}: {e}");
            CliResult::ok(json!({ "config": null, "error": e }))
        }
    }
}
