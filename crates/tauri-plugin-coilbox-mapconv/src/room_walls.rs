//! The gadgets of a map with rooms, and the file that they read the rooms from. Most make the walls
//! stop more than units (issue #7516). The top of `coilbox_walls.lua` describes the file, and
//! `src/mapconv/roomWalls.ts` has what the page sends for it.

use std::fmt::Write;
use std::path::Path;

use serde::Deserialize;

use crate::placer::{self, place, quoted, Placement, MARKER};
use crate::project_files;
use crate::room_ground::{Place, Rooms, DROP, FLOOR, SOLID, SQUARE};

const ROOMS: &str = "mapconfig/coilbox_rooms.lua";

/// The gadgets that every map with rooms has. The first is under the GPL only, which it says at its
/// top.
const GADGETS: [(&str, &str); 4] = [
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
    // `LuaGaia` starts after the game has put its own vents on the map (issue #7518).
    (
        "LuaRules/Gadgets/coilbox_room_vents.lua",
        include_str!("../../../lua/room-vents/luarules/gadgets/coilbox_room_vents.lua"),
    ),
];
/// The one that opens and shuts doors, for a map that has any (issue #7510).
const DOORS: (&str, &str) = (
    "LuaGaia/Gadgets/coilbox_walls_doors.lua",
    include_str!("../../../lua/indoor-walls/luagaia/gadgets/coilbox_walls_doors.lua"),
);
/// The one that draws moving energy, for a map with a piece that has any (issue #7509).
const EFFECTS: (&str, &str) = (
    "LuaGaia/Gadgets/coilbox_room_effects.lua",
    include_str!("../../../lua/room-effects/luagaia/gadgets/coilbox_room_effects.lua"),
);
/// Those pieces, as `PIECES` in the gadget has them. A slanted one has more behind its name.
const WITH_EFFECTS: [&str; 8] = [
    "cbi_door_96_bar",
    "cbi_door_192_bar",
    "cbi_door_320_bar",
    "cbi_edge_barrier",
    "cbi_engine",
    "cbi_core",
    "cbi_holo_table",
    "cbi_metal_vent_stack",
];
const SLANTED: &str = "_slanted";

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
    /// Whether a quarter is closed from above.
    pub(crate) fn is_roofed(&self, quarter: usize) -> bool {
        self.roofed[quarter] != 0
    }

    /// Whether they fit a grid with this many quarters.
    pub(crate) fn fits(&self, quarters: usize) -> bool {
        self.roofed.len() == quarters
            && self.ceiling.is_finite()
            && self.doors.iter().all(Door::is_finite)
    }

    /// The two ends of the way through each door that has a frame, and how far to each side of it
    /// the outer hazard strips of the frame are. Those are in `src/lego/indoorPieces.json`.
    pub(crate) fn frames(&self) -> impl Iterator<Item = (Place, Place, f64)> + '_ {
        self.doors.iter().filter(|door| door.moves()).map(|door| {
            let (east, south) = (door.x2 - door.x1, door.z2 - door.z1);
            // The line goes from wall to wall, and the posts of the frame are at both ends of it.
            let half = door.clear / 2.0 / east.hypot(south);
            let end = |part: f64| (door.x1 + east * part, door.z1 + south * part);
            let strip = if door.clear > 192.0 { 60.0 } else { 20.0 };
            (end(0.5 - half), end(0.5 + half), strip)
        })
    }
}

/// The text of the file of rooms.
fn rooms_lua(rooms: &Rooms, walls: &Walls) -> String {
    let mut out = format!(
        "{MARKER}\nreturn {{\n\tcell = {SQUARE},\n\tacross = {},\n\tdown = {},\n\theight = {},\n\tceiling = {},\n\tenergy = {{ {} }},\n\tdoors = {{\n",
        rooms.across,
        rooms.down,
        rooms.height,
        walls.ceiling,
        rooms.style.energy().map(|part| format!("{part:.3}")).join(", ")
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

/// Whether any of these features has an effect that moves.
fn has_effects(features: &[String]) -> bool {
    features.iter().any(|name| {
        let name = name.to_lowercase();
        WITH_EFFECTS.contains(&name.strip_suffix(SLANTED).unwrap_or(&name))
    })
}

/// Writes the gadgets and their file for the `rooms` of the map at `root`, which has `features` of
/// these names. For a map without rooms it takes away what an earlier compile wrote.
///
/// Answers what the author should know, which is each file of theirs that is in the way.
pub(crate) fn write(
    root: &Path,
    rooms: Option<&Rooms>,
    features: &[String],
) -> Result<Vec<String>, String> {
    let mut placement = Placement::default();
    let Some((rooms, walls)) = rooms.and_then(|rooms| Some((rooms, rooms.walls.as_ref()?))) else {
        for (path, _) in GADGETS.into_iter().chain([DOORS, EFFECTS]) {
            placer::remove_ours(root, path, &mut placement)?;
        }
        if !placement.removed.is_empty() {
            placer::clear_handlers(root, &mut placement)?;
        }
        placer::remove_ours(root, ROOMS, &mut placement)?;
        if !placement.removed.is_empty() {
            for folder in [
                "LuaGaia/Gadgets",
                "LuaGaia",
                "LuaRules/Gadgets",
                "LuaRules",
                "mapconfig",
            ] {
                project_files::remove_empty_folder(root, &placer::on_disk(root, folder));
            }
        }
        return Ok(Vec::new());
    };
    placer::write_ours(root, ROOMS, &rooms_lua(rooms, walls), &mut placement)?;
    let mut gadgets = GADGETS.to_vec();
    for (gadget, is_needed) in [(DOORS, has_doors(rooms)), (EFFECTS, has_effects(features))] {
        if is_needed {
            gadgets.push(gadget);
        } else {
            placer::remove_ours(root, gadget.0, &mut placement)?;
        }
    }
    for (path, text) in &gadgets {
        placer::write_ours(root, path, text, &mut placement)?;
    }
    placer::write_handlers(root)?;
    let mut said = Vec::new();
    for path in gadgets.into_iter().map(|(path, _)| path).chain([ROOMS]) {
        if placer::is_theirs(root, path)? {
            said.push(placer::left_alone(path));
        }
    }
    Ok(said)
}

#[cfg(test)]
mod tests;
