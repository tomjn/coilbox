//! The timeline's marks in the playback game (issue #3978): the events the
//! replay page's timeline shows (`src/content/useReplayTimelineMarks.ts`), as a
//! Lua file the timeline widget reads.

use std::collections::BTreeSet;
use std::path::Path;

use super::super::analysis::game::lua_string;
use super::super::analysis::store;
use super::super::demo_chat;
use crate::model::{DemoChat, DrawnShape, TimelineEventKind};

/// Where the marks sit in the game. The widget's `MARKS_PATH` is the same
/// string, and a test holds the two together.
pub(super) const PATH: &str = "coilbox_rewind/marks.lua";

struct Mark {
    frame: i32,
    lane: &'static str,
    text: Option<String>,
}

/// The contents of the marks file for `replay`, or `None` when it has nothing to
/// mark. Kills come from the analysis stored under `analyses`, and there are
/// none without one. Marks are an extra, so a chat or an analysis that cannot be
/// read leaves its own marks out and does not stop the launch.
pub(super) fn file(replay: &Path, analyses: &Path, game_id: &str) -> Option<String> {
    let mut marks = demo_chat(replay).map(of_chat).unwrap_or_default();
    marks.extend(kills(analyses, game_id));
    lua(marks)
}

/// A mark for each chat line, each point drawn on the map and each thing that
/// happened to a player.
fn of_chat(chat: DemoChat) -> Vec<Mark> {
    let mut marks = Vec::new();
    for line in chat.messages {
        marks.push(Mark {
            frame: line.frame,
            lane: "chat",
            text: Some(match line.player_name {
                Some(name) => format!("{name}: {}", line.text),
                None => line.text,
            }),
        });
    }
    for drawing in chat.drawings {
        // Points only: a player draws a line as hundreds of short ones.
        let DrawnShape::Point { label, .. } = drawing.shape else {
            continue;
        };
        let words: Vec<String> = [drawing.player_name, Some(label)]
            .into_iter()
            .flatten()
            .filter(|word| !word.is_empty())
            .collect();
        marks.push(Mark {
            frame: drawing.frame,
            lane: "chat",
            text: Some(words.join(": ")).filter(|text| !text.is_empty()),
        });
    }
    for event in chat.events {
        // The page leaves out an action it does not name.
        if matches!(event.kind, TimelineEventKind::Other { .. }) {
            continue;
        }
        marks.push(Mark {
            frame: event.frame,
            lane: "players",
            text: None,
        });
    }
    marks
}

/// A mark for each frame a unit was destroyed in. A diverged run's file holds no
/// events.
fn kills(analyses: &Path, game_id: &str) -> Vec<Mark> {
    let kinds = ["unit_destroyed".to_string()];
    let Ok(page) = store::read_events(analyses, game_id, Some(&kinds), 0, None) else {
        return Vec::new();
    };
    // A fight destroys many units in one frame, and one tick is all they get.
    let frames: BTreeSet<i32> = page
        .events
        .iter()
        .filter_map(|event| i32::try_from(event.get("frame")?.as_i64()?).ok())
        .collect();
    frames
        .into_iter()
        .map(|frame| Mark {
            frame,
            lane: "kills",
            text: None,
        })
        .collect()
}

/// `marks` as a plain `return` of a table, in frame order. Chat is written by
/// players, so every string goes through [`lua_string`].
fn lua(mut marks: Vec<Mark>) -> Option<String> {
    if marks.is_empty() {
        return None;
    }
    marks.sort_by_key(|mark| mark.frame);
    let mut out = String::from("return {\n");
    for mark in marks {
        let text = mark
            .text
            .map(|text| format!(", text = {}", lua_string(&text)))
            .unwrap_or_default();
        out.push_str(&format!(
            "  {{ frame = {}, lane = \"{}\"{text} }},\n",
            mark.frame, mark.lane
        ));
    }
    out.push_str("}\n");
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ChatLine, LeaveReason, ReplayDrawing, TimelineEvent};

    const ID: &str = "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf";

    /// Everything a player could type to get out of a Lua string.
    const HOSTILE: &str = "\"quoted\" back\\slash \\\" \n new\r line ]] ]=] --[[ os.exit() \\";

    fn said(frame: i32, text: &str) -> ChatLine {
        ChatLine {
            frame,
            time: 0.0,
            player: 0,
            player_name: Some("Ann".into()),
            dest: None,
            text: text.into(),
            system: false,
        }
    }

    fn drawn(frame: i32, shape: DrawnShape) -> ReplayDrawing {
        ReplayDrawing {
            frame,
            player: 0,
            player_name: Some("Ann".into()),
            team: None,
            until: None,
            shape,
        }
    }

    fn event(frame: i32, kind: TimelineEventKind) -> TimelineEvent {
        TimelineEvent {
            frame,
            time: 0.0,
            player: 0,
            player_name: None,
            kind,
        }
    }

    /// The table the file returns, as the engine's Lua reads it.
    fn load(text: &str) -> Vec<(i64, String, Option<String>)> {
        let lua = coilbox_springlua::SpringLua::new(std::env::temp_dir()).unwrap();
        let list = lua.eval_value(text, PATH).unwrap();
        list.as_array()
            .unwrap()
            .iter()
            .map(|mark| {
                (
                    mark["frame"].as_i64().unwrap(),
                    mark["lane"].as_str().unwrap().to_string(),
                    mark["text"].as_str().map(str::to_string),
                )
            })
            .collect()
    }

    #[test]
    fn chat_points_and_players_are_marked_at_their_frames_in_order() {
        let chat = DemoChat {
            messages: vec![said(-1, "hello"), said(900, HOSTILE)],
            drawings: vec![
                drawn(
                    300,
                    DrawnShape::Point {
                        x: 1,
                        z: 2,
                        label: "here".into(),
                    },
                ),
                drawn(
                    301,
                    DrawnShape::Line {
                        x1: 1,
                        z1: 2,
                        x2: 3,
                        z2: 4,
                    },
                ),
            ],
            events: vec![
                event(
                    600,
                    TimelineEventKind::PlayerLeft {
                        reason: LeaveReason::Left,
                    },
                ),
                event(
                    601,
                    TimelineEventKind::Other {
                        action: 9,
                        param1: 0,
                        param2: 0,
                    },
                ),
            ],
            ..DemoChat::default()
        };

        let marks = load(&lua(of_chat(chat)).unwrap());

        let some = |text: &str| Some(text.to_string());
        assert_eq!(
            marks,
            vec![
                (-1, "chat".into(), some("Ann: hello")),
                (300, "chat".into(), some("Ann: here")),
                (600, "players".into(), None),
                (900, "chat".into(), some(&format!("Ann: {HOSTILE}"))),
            ]
        );
    }

    #[test]
    fn a_stored_analysis_adds_one_kill_mark_per_frame() {
        let dir = tempfile::tempdir().unwrap();
        let provenance = crate::demo::stats_store::tests::provenance(ID, "reproduced");
        let log = [
            r#"{"kind":"unit_destroyed","frame":120}"#,
            r#"{"kind":"unit_finished","frame":60}"#,
            r#"{"kind":"unit_destroyed","frame":120}"#,
            r#"{"kind":"unit_destroyed","frame":90}"#,
        ]
        .map(str::to_string);
        store::write(dir.path(), &provenance, Some(&log)).unwrap();

        let marks = load(&lua(kills(dir.path(), ID)).unwrap());

        assert_eq!(
            marks,
            vec![(90, "kills".into(), None), (120, "kills".into(), None)]
        );
    }

    #[test]
    fn no_events_and_no_analysis_make_no_file() {
        let dir = tempfile::tempdir().unwrap();

        assert!(kills(dir.path(), ID).is_empty());
        assert_eq!(lua(of_chat(DemoChat::default())), None);
    }
}
