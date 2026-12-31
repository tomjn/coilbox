//! What makes the walls of rooms stop more than units (issue #7516): three gadgets in the map's
//! `LuaGaia/`, and the file that they read the rooms from. The top of `coilbox_walls.lua`
//! describes that file. `src/mapconv/roomWalls.ts` has what the page sends for it.

use std::fmt::Write;
use std::path::Path;

use serde::Deserialize;

use crate::placer::{self, place, quoted, Placement, MARKER};
use crate::project_files;
use crate::room_ground::{Rooms, DROP, FLOOR, SOLID, SQUARE};

const ROOMS: &str = "mapconfig/coilbox_rooms.lua";

/// The gadgets. The first is under the GPL only, which it says at its top.
const GADGETS: [(&str, &str); 3] = [
    (
        "LuaGaia/Gadgets/coilbox_walls.lua",
        include_str!("../../../lua/indoor-walls/luagaia/gadgets/coilbox_walls.lua"),
    ),
    (
        "LuaGaia/Gadgets/coilbox_walls_air.lua",
        include_str!("../../../lua/indoor-walls/luagaia/gadgets/coilbox_walls_air.lua"),
    ),
    (
        "LuaGaia/Gadgets/coilbox_walls_holds.lua",
        include_str!("../../../lua/indoor-walls/luagaia/gadgets/coilbox_walls_holds.lua"),
    ),
];

/// A door as a line across its opening, in elmos.
#[derive(Debug, Clone, Deserialize)]
pub struct Door {
    id: String,
    x1: f64,
    z1: f64,
    x2: f64,
    z2: f64,
    state: String,
    top: f64,
    clear: f64,
}

/// What the page has worked out of the rooms for the gadgets alone.
#[derive(Debug, Clone, Deserialize)]
pub struct Walls {
    /// 1 for each quarter that is closed from above.
    roofed: Vec<u8>,
    /// How high the walls are above the floor.
    ceiling: f64,
    doors: Vec<Door>,
}

impl Walls {
    /// Whether they fit a grid with this many quarters.
    pub(crate) fn fits(&self, quarters: usize) -> bool {
        let is_finite = |door: &Door| {
            let numbers = [door.x1, door.z1, door.x2, door.z2, door.top, door.clear];
            numbers.iter().all(|number| number.is_finite())
        };
        self.roofed.len() == quarters
            && self.ceiling.is_finite()
            && self.doors.iter().all(is_finite)
    }
}

/// The text of the file of rooms.
fn rooms_lua(rooms: &Rooms, walls: &Walls) -> String {
    let mut out = format!(
        "{MARKER}\nreturn {{\n\tcell = {SQUARE},\n\tacross = {},\n\tdown = {},\n\theight = {},\n\tceiling = {},\n\tdoors = {{\n",
        rooms.across, rooms.down, rooms.height, walls.ceiling
    );
    for door in &walls.doors {
        let (id, state) = (quoted(&door.id), quoted(&door.state));
        let [x1, z1, x2, z2] = [door.x1, door.z1, door.x2, door.z2].map(place);
        let (top, clear) = (place(door.top), place(door.clear));
        // Nothing can go wrong when a string is written to.
        let _ = writeln!(
            out,
            "\t\t{{ id = {id}, x1 = {x1}, z1 = {z1}, x2 = {x2}, z2 = {z2}, state = {state}, top = {top}, clear = {clear} }},"
        );
    }
    out.push_str("\t},\n\trows = {\n");
    let quarters: Vec<char> = rooms
        .state
        .iter()
        .zip(&walls.roofed)
        .map(|(&state, &roofed)| match state {
            FLOOR if roofed != 0 => 'r',
            FLOOR => 'f',
            SOLID => 's',
            DROP => 'd',
            _ => '.',
        })
        .collect();
    for row in quarters.chunks(rooms.across * 4) {
        let _ = writeln!(out, "\t\t\"{}\",", row.iter().collect::<String>());
    }
    out.push_str("\t},\n}\n");
    out
}

/// Writes the gadgets and their file for the `rooms` of the map at `root`. For a map without
/// rooms it takes away what an earlier compile wrote.
///
/// Answers what the author should know, which is each file of theirs that is in the way.
pub(crate) fn write(root: &Path, rooms: Option<&Rooms>) -> Result<Vec<String>, String> {
    let mut placement = Placement::default();
    let Some((rooms, walls)) = rooms.and_then(|rooms| Some((rooms, rooms.walls.as_ref()?))) else {
        for (path, _) in GADGETS {
            placer::remove_ours(root, path, &mut placement)?;
        }
        if !placement.removed.is_empty() {
            placer::clear_handlers(root, &mut placement)?;
        }
        placer::remove_ours(root, ROOMS, &mut placement)?;
        if !placement.removed.is_empty() {
            for folder in ["LuaGaia/Gadgets", "LuaGaia", "mapconfig"] {
                project_files::remove_empty_folder(root, &placer::on_disk(root, folder));
            }
        }
        return Ok(Vec::new());
    };
    placer::write_ours(root, ROOMS, &rooms_lua(rooms, walls), &mut placement)?;
    for (path, text) in GADGETS {
        placer::write_ours(root, path, text, &mut placement)?;
    }
    placer::write_handlers(root)?;
    let mut said = Vec::new();
    for path in GADGETS.iter().map(|(path, _)| *path).chain([ROOMS]) {
        if placer::is_theirs(root, path)? {
            said.push(placer::left_alone(path));
        }
    }
    Ok(said)
}

#[cfg(test)]
mod tests;
