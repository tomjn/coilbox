//! Which ground of a Total Annihilation map is of its metal world, for the shine that
//! Compile gives it (#6548).

use std::collections::HashSet;

use coilbox_ta::{CorrectedGround, Feature, Files, Ground, Map, Section, TILE_SIZE};

use crate::ta_fit::Fitted;
use crate::ta_tiles;

/// Pixels of a side of a cell of the new map's cell maps, and of TA's height cells.
const CELL: usize = 16;

/// The pictures of the 32 pixel tiles in the sections of one side of the worlds: the metal
/// one, or all the others. A section that cannot be read is left out.
fn pictures(files: &Files, metal: bool) -> Result<HashSet<Vec<u8>>, String> {
    let mut found = HashSet::new();
    for path in files.list("sections").map_err(|e| e.to_string())? {
        if !ta_tiles::is_section(&path) || ta_tiles::is_of_metal(&path) != metal {
            continue;
        }
        let bytes = files.read(&path).ok().flatten();
        let Some(section) = bytes.and_then(|bytes| Section::read(&bytes).ok()) else {
            continue;
        };
        let tiles = &section.tiles;
        found.extend((0..tiles.count()).filter_map(|n| Some(tiles.tile(n as u16)?.to_vec())));
    }
    Ok(found)
}

/// 255 for each cell of the new map that is metal and above the water, and 0 for the
/// others, or nothing where none is. `world` is what the map is painted as.
///
/// The game's maps are put together from its sections, so their ground has the very same
/// pixels. What the metal world's maps have beside those is metal too, unless it is another
/// world's: the campaigns' maps are drawn by hand.
pub fn shine(
    files: &Files,
    map: &Map,
    world: &str,
    ground: &CorrectedGround,
    fitted: &Fitted,
) -> Result<Option<Vec<u8>>, String> {
    let Ground::Tiles(tiles) = &map.ground else {
        return Ok(None);
    };
    let is_in = |pictures: &HashSet<Vec<u8>>| -> Vec<bool> {
        let drawn = (0..tiles.count()).map(|n| tiles.tile(n as u16));
        drawn
            .map(|tile| tile.is_some_and(|tile| pictures.contains(tile.as_slice())))
            .collect()
    };
    let mut metal = if world.eq_ignore_ascii_case(ta_tiles::METAL) {
        vec![true; tiles.count()]
    } else {
        is_in(&pictures(files, true)?)
    };
    if !metal.contains(&true) {
        return Ok(None);
    }
    // One picture is in the sections of the metal world and of the green one.
    let others = is_in(&pictures(files, false)?);
    for (metal, other) in metal.iter_mut().zip(others) {
        *metal &= !other;
    }
    let sea = map.sea_level as f32;
    let shines = |x: usize, z: usize| {
        let (x, z) = (fitted.across.pixel(x), fitted.down.pixel(z));
        let tile = tiles.grid()[z / TILE_SIZE * tiles.width() + x / TILE_SIZE];
        let feature = map.features.get(z / CELL * map.width + x / CELL);
        metal[usize::from(tile)]
            && feature != Some(&Feature::Void)
            && ground.height_at(x as f32, z as f32) > sea
    };
    let middles = |side: usize| (CELL / 2..side).step_by(CELL);
    let cells: Vec<u8> = middles(fitted.down.size)
        .flat_map(|z| middles(fitted.across.size).map(move |x| (x, z)))
        .map(|(x, z)| if shines(x, z) { 255 } else { 0 })
        .collect();
    Ok(cells.contains(&255).then_some(cells))
}
