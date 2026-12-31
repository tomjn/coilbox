//! What makes the walls of rooms stop more than units (issue #7516): gadgets in the map's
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
/// The one that opens and shuts doors, for a map that has any (issue #7510).
const DOORS: (&str, &str) = (
    "LuaGaia/Gadgets/coilbox_walls_doors.lua",
    include_str!("../../../lua/indoor-walls/luagaia/gadgets/coilbox_walls_doors.lua"),
);

/// A feature of a door, by its name and place.
#[derive(Debug, Clone, Deserialize)]
struct Part {
    name: String,
    x: f64,
    z: f64,
}

/// All that a door can show. The last three are its lamps.
#[derive(Debug, Clone, Deserialize)]
struct Parts {
    leaf: Part,
    bar: Part,
    open: Part,
    shut: Part,
    broken: Part,
}

impl Parts {
    fn all(&self) -> [(&str, &Part); 5] {
        [
            ("leaf", &self.leaf),
            ("bar", &self.bar),
            ("open", &self.open),
            ("shut", &self.shut),
            ("broken", &self.broken),
        ]
    }
}

/// A door as a line across its opening, in elmos.
#[derive(Debug, Clone, Deserialize)]
pub struct Door {
    id: String,
    #[serde(default)]
    name: Option<String>,
    x1: f64,
    z1: f64,
    x2: f64,
    z2: f64,
    state: String,
    top: f64,
    clear: f64,
    /// The ground that rises when it shuts, by its corners in order. A door without it and its
    /// parts never moves.
    #[serde(default)]
    leaf: Option<[(f64, f64); 4]>,
    #[serde(default)]
    parts: Option<Parts>,
}

impl Door {
    fn moves(&self) -> bool {
        self.leaf.is_some() && self.parts.is_some()
    }

    fn is_finite(&self) -> bool {
        let line = [self.x1, self.z1, self.x2, self.z2, self.top, self.clear];
        let corners = self.leaf.iter().flatten().flat_map(|&(x, z)| [x, z]);
        let parts = self.parts.iter().flat_map(Parts::all);
        line.into_iter()
            .chain(corners)
            .chain(parts.flat_map(|(_, part)| [part.x, part.z]))
            .all(f64::is_finite)
    }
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
        self.roofed.len() == quarters
            && self.ceiling.is_finite()
            && self.doors.iter().all(Door::is_finite)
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
        let _ = write!(
            out,
            "\t\t{{ id = {id}, x1 = {x1}, z1 = {z1}, x2 = {x2}, z2 = {z2}, state = {state}, top = {top}, clear = {clear}"
        );
        if let Some(name) = &door.name {
            let _ = write!(out, ", name = {}", quoted(name));
        }
        if let (Some(leaf), Some(parts)) = (&door.leaf, &door.parts) {
            let corners = leaf.map(|(x, z)| format!("{{ {}, {} }}", place(x), place(z)));
            let _ = writeln!(out, ",\n\t\t\tleaf = {{ {} }},", corners.join(", "));
            out.push_str("\t\t\tparts = {\n");
            for (kind, part) in parts.all() {
                let (name, x, z) = (quoted(&part.name), place(part.x), place(part.z));
                let _ = writeln!(out, "\t\t\t\t{kind} = {{ {name}, {x}, {z} }},");
            }
            out.push_str("\t\t\t},\n\t\t},\n");
        } else {
            out.push_str(" },\n");
        }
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

/// Whether any door of the rooms can move.
pub(crate) fn has_doors(rooms: &Rooms) -> bool {
    let doors = rooms.walls.iter().flat_map(|walls| &walls.doors);
    doors.into_iter().any(Door::moves)
}

/// Writes the gadgets and their file for the `rooms` of the map at `root`. For a map without
/// rooms it takes away what an earlier compile wrote.
///
/// Answers what the author should know, which is each file of theirs that is in the way.
pub(crate) fn write(root: &Path, rooms: Option<&Rooms>) -> Result<Vec<String>, String> {
    let mut placement = Placement::default();
    let Some((rooms, walls)) = rooms.and_then(|rooms| Some((rooms, rooms.walls.as_ref()?))) else {
        for (path, _) in GADGETS.into_iter().chain([DOORS]) {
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
    let has_doors = has_doors(rooms);
    let gadgets = GADGETS.into_iter().chain(has_doors.then_some(DOORS));
    for (path, text) in gadgets.clone() {
        placer::write_ours(root, path, text, &mut placement)?;
    }
    if !has_doors {
        placer::remove_ours(root, DOORS.0, &mut placement)?;
    }
    placer::write_handlers(root)?;
    let mut said = Vec::new();
    for path in gadgets.map(|(path, _)| path).chain([ROOMS]) {
        if placer::is_theirs(root, path)? {
            said.push(placer::left_alone(path));
        }
    }
    Ok(said)
}

#[cfg(test)]
mod tests;
