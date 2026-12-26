//! What the definition of a feature of Total Annihilation's says to the game besides what
//! the engine reads. `ta_models.rs` writes it. A terrain tile takes it along (issue #6649),
//! and then it can come from a stranger, so it is checked here.
//!
//! The gadgets of a map read these from `customParams`, as text. They go by them as they
//! are, so a wrong one could stop a gadget or the match.

use std::collections::HashSet;

use serde_json::{Map, Value};

use crate::custom_features::{Definition, BY_GAME, CARD, SOLID};

/// What a feature becomes once it is burnt, and once it is reclaimed.
pub(crate) const TURNS_INTO: [&str; 2] = ["ta_burnt", "ta_reclaimed"];

/// The picture that a gadget lays on the ground under it.
pub(crate) const GROUND: &str = "ta_ground";
const FLAT: &str = "ta_flat";

/// How many pictures its model plays, and for how many ticks each shows.
const FRAMES: &str = "ta_frames";
const TICKS: &str = "ta_ticks";

/// How it burns.
const FIRE: [&str; 3] = ["ta_burn", "ta_spark", "ta_catches"];

/// The most that a number can be. The gadgets count some in seconds, and the engine counts
/// the 30 ticks of each in 32 bits.
const MOST: u32 = i32::MAX as u32 / 30;

/// The most pictures that a model can play. The import makes a piece of each one that the
/// game has: 20 at most in Total Annihilation, and 23 in the demo of TA: Kingdoms. A match
/// goes through all pieces of each such feature as it starts.
const MOST_FRAMES: u32 = 256;

/// The kinds of feature whose model goes by the game.
pub(crate) const KINDS: [&str; 2] = [SOLID, CARD];

/// The folders in `objects3d/` that the choice of the map can answer for a model. Names of
/// models are made from what is in them in this order, so it cannot change.
pub(crate) const FOLDERS: [&str; 4] = ["", "ta_bar/", "ta_lit/", "ta_plain/"];

/// Those of a model of this kind, or the first for one that is the same in every game.
pub(crate) fn folders(kind: Option<&str>) -> &'static [&'static str] {
    match kind {
        Some(CARD) => &FOLDERS,
        Some(SOLID) => &FOLDERS[..3],
        _ => &FOLDERS[..1],
    }
}

/// The kind of `def`, when its model goes by the game.
pub(crate) fn by_game(def: &Definition) -> Option<&'static str> {
    let kind = def.keys.custom.get(BY_GAME)?;
    def.object.as_ref()?;
    KINDS.into_iter().find(|known| known == kind)
}

/// Whether the scenery gadget has something to do for `def`.
pub(crate) fn has_scenery(def: &Definition) -> bool {
    let mut keys = TURNS_INTO.iter().chain(&FIRE).chain([&FRAMES]);
    keys.any(|key| def.keys.custom.contains_key(*key))
}

/// Whether a definition has a key like these that is not one of them. It can name what
/// coilbox would not know to take along.
pub(crate) fn has_unknown(keys: &Map<String, Value>) -> bool {
    let is_ta = |key: &str| key.to_lowercase().starts_with("ta_");
    let is_known = |key: &str| {
        let others = [GROUND, FLAT, FRAMES, TICKS, BY_GAME];
        let mut known = others.iter().chain(&TURNS_INTO).chain(&FIRE);
        known.any(|known| *known == key)
    };
    let custom = keys.get("customparams").and_then(Value::as_object);
    let mut custom = custom.into_iter().flat_map(Map::keys);
    keys.keys().any(|key| is_ta(key)) || custom.any(|key| is_ta(key) && !is_known(key))
}

/// A picture in `unittextures/`, and how many 16 elmos wide and long it is on the ground.
#[derive(Debug, PartialEq)]
pub(crate) struct Ground {
    pub picture: String,
    pub across: u32,
    pub along: u32,
}

impl Ground {
    fn read(text: &str) -> Option<Self> {
        let parts: Vec<&str> = text.split(' ').collect();
        let [picture, across, along] = parts[..] else {
            return None;
        };
        let side = |text| whole(text).filter(|&side| side > 0);
        let is_name = !picture.is_empty() && !picture.contains(char::is_whitespace);
        Some(Self {
            picture: is_name.then(|| picture.to_string())?,
            across: side(across)?,
            along: side(along)?,
        })
    }

    pub fn text(&self) -> String {
        format!("{} {} {}", self.picture, self.across, self.along)
    }
}

/// What has to be known of the keys to take their feature along.
#[derive(Debug, Default, PartialEq)]
pub(crate) struct Read {
    pub ground: Option<Ground>,
    /// How many pictures its model must have, or 0 when it plays none.
    pub frames: u32,
}

fn whole(text: &str) -> Option<u32> {
    let digits = !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    let number = digits.then(|| text.parse().ok()).flatten();
    number.filter(|&number| number <= MOST)
}

/// Reads the keys of `def`, and refuses what a gadget could not use.
pub(crate) fn read(def: &Definition) -> Result<Read, String> {
    let custom = &def.keys.custom;
    for key in FIRE.iter().chain([&FRAMES, &TICKS]) {
        if custom.get(*key).is_some_and(|text| whole(text).is_none()) {
            return Err(format!("{key} must be a whole number from 0 to {MOST}."));
        }
    }
    let ground = custom.get(GROUND).map(|text| {
        Ground::read(text)
            .ok_or_else(|| format!("{GROUND} must be a picture, its width and its length."))
    });
    let number = |key: &str| custom.get(key).and_then(|text| whole(text)).unwrap_or(0);
    let frames = number(FRAMES);
    if custom.contains_key(FRAMES) && (frames == 0 || number(TICKS) == 0 || def.object.is_none()) {
        return Err(format!(
            "{FRAMES} needs a model, and both it and {TICKS} must be 1 or more."
        ));
    }
    if frames > MOST_FRAMES {
        return Err(format!("{FRAMES} can be {MOST_FRAMES} at most."));
    }
    Ok(Read {
        ground: ground.transpose()?,
        frames,
    })
}

/// How many pictures `model` can play. Each is a piece, called `frame0` and so on, below one
/// that holds them. One with more pieces than that takes can play none.
pub(crate) fn frames_in(model: &coilbox_s3o::Model) -> u32 {
    let mut names = HashSet::new();
    let mut left = vec![&model.root];
    let mut pieces = 0;
    while let Some(piece) = left.pop() {
        pieces += 1;
        if pieces > MOST_FRAMES + 1 {
            return 0;
        }
        names.insert(piece.name.as_str());
        left.extend(&piece.children);
    }
    let missing = (0..).find(|n| !names.contains(format!("frame{n}").as_str()));
    missing.unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ta_models::CHOICE_LUA;

    #[test]
    fn the_folders_are_those_that_the_choice_can_answer() {
        let quoted = |name: &str| CHOICE_LUA.split('"').any(|part| part == name);
        assert!(FOLDERS.iter().all(|folder| quoted(folder)));
        let folders = CHOICE_LUA.split('"').filter(|part| part.ends_with('/'));
        let mut in_models = folders.filter(|part| part.starts_with("ta_"));
        assert!(in_models.all(|folder| FOLDERS.contains(&folder)));
        // A solid one has no plain cards.
        let mut solid = CHOICE_LUA.lines().filter(|line| line.contains("solid = "));
        assert!(solid.all(|line| !line.contains("solid = \"ta_plain/\"")));
    }
}
