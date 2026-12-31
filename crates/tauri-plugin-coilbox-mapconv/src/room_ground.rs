//! The ground of rooms (issue #7503): floors, the solid between them, and drops, as heights and
//! as colour.
//!
//! The page works out what each quarter of a square is, in `src/mapconv/roomGrid.ts`. Here only
//! squares and edges are known, and no shapes. `heights.rs` puts the rooms on the heightmap after
//! everything else that changes it. `below.rs` has what is under a drop. `floor.rs` is the layer of `ground_pass.rs` over the painted
//! sea floor, so patches and paint lie on a floor. `scripts/indoor-kit/ground.js` is the picture
//! that both follow. `textures.rs` makes relief, shine and glow of the same rule, which
//! `picture.rs` has.

use serde::{Deserialize, Serialize};

mod below;
mod edges;
mod floor;
pub(crate) mod heights;
mod laid;
mod light;
mod picture;
mod plates;
mod small;
mod styles;
pub(crate) mod textures;

pub use below::Below;
pub(crate) use floor::Floors;
pub(crate) use heights::{apply, heights_with};
use laid::Shape;
pub use laid::{Paint, Zone};
pub use light::Light;
pub(crate) use small::draw_on_minimap;
pub(crate) use styles::Style;

use crate::room_walls::Walls;

/// The side of a square of the grid, in elmos.
pub(crate) const SQUARE: usize = 64;

/// What a quarter of a square is, as `roomGrid.ts` has it.
const LAND: u8 = 0;
pub(crate) const FLOOR: u8 = 1;
pub(crate) const SOLID: u8 = 2;
pub(crate) const DROP: u8 = 3;
/// What is beside the map. No quarter is this.
const END: u8 = 4;

/// What a floor is laid with, where it is not light. The page sends these numbers.
const DARK: u8 = 1;
const SECOND: u8 = 2;
/// Added to one of the others for a floor that has hexagons in it.
const HEXAGONS: u8 = 4;

/// A place of the map in elmos.
pub(crate) type Place = (f64, f64);

/// How much metal there is at a spot, or that it is a vent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SpotKind {
    Poor,
    Normal,
    Rich,
    Vent,
}

/// A metal spot or a vent on a floor, which has hexagons and light round it.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Spot {
    pub x: f64,
    pub z: f64,
    pub kind: SpotKind,
}

/// The rooms of a map, as the page has worked them out.
#[derive(Debug, Clone, Deserialize)]
pub struct Rooms {
    /// The project's folder.
    pub folder: String,
    /// How many squares there are from west to east, and from north to south.
    pub across: usize,
    pub down: usize,
    /// What each quarter is: north, east, south and west of each square.
    pub state: Vec<u8>,
    /// What each quarter is laid with, where it is a floor.
    pub floors: Vec<u8>,
    /// How high the floors are, in elmos above the water.
    pub height: f64,
    /// How high the bottom of a drop is, where no ground of the map is so low.
    pub drop: f64,
    pub style: Style,
    #[serde(default)]
    pub below: Below,
    /// The lowest ground of the map without the rooms, once Compile has read it.
    #[serde(skip)]
    pub lowest: Option<f64>,
    #[serde(default)]
    pub spots: Vec<Spot>,
    #[serde(default)]
    pub lights: Vec<Light>,
    /// What lies on the floors, from the bottom to the top. On anything else it does not show.
    #[serde(default)]
    pub zones: Vec<Zone>,
    /// The paint over all of that.
    #[serde(default)]
    pub paint: Vec<Paint>,
    /// Ground that is as high as solid whatever is there, each by its four corners in order.
    #[serde(default)]
    pub raised: Vec<[Place; 4]>,
    /// Whether the author wants the game's weather in the rooms.
    #[serde(default)]
    pub weather: bool,
    /// Which plates the floors and the solid are made of.
    #[serde(default)]
    pub seed: u32,
    /// What the walls stop besides units. Without it the map has no gadgets for that.
    #[serde(default)]
    pub walls: Option<Walls>,
}

impl Rooms {
    /// Whether nothing is laid.
    pub(crate) fn is_empty(&self) -> bool {
        self.raised.is_empty() && self.state.iter().all(|&state| state == LAND)
    }

    /// Refuses what does not fit a map with a ground picture of `size`.
    pub(crate) fn check(&self, size: (u32, u32)) -> Result<(), String> {
        let squares = |side: u32| (side as usize).div_ceil(SQUARE);
        if (self.across, self.down) != (squares(size.0), squares(size.1)) {
            return Err(format!(
                "The rooms are {} by {} squares, and the texture has {} by {}.",
                self.across,
                self.down,
                squares(size.0),
                squares(size.1),
            ));
        }
        let quarters = self.across * self.down * 4;
        let right = self.state.len() == quarters
            && self.floors.len() == quarters
            && self.walls.as_ref().is_none_or(|walls| walls.fits(quarters))
            && self.state.iter().all(|&state| state < END)
            && self.floors.iter().all(|&laid| laid & !HEXAGONS <= SECOND);
        let places = self.raised.iter().flatten().copied();
        let places = places.chain(self.spots.iter().map(|spot| (spot.x, spot.z)));
        let right = right
            && self.lights.iter().all(Light::is_sound)
            && self.zones.iter().all(Shape::is_sound)
            && self.paint.iter().all(Shape::is_sound);
        let mut places = places;
        let finite = self.height.is_finite() && self.drop.is_finite();
        if right && finite && places.all(|(x, z)| x.is_finite() && z.is_finite()) {
            Ok(())
        } else {
            Err("The rooms of this map cannot be read.".into())
        }
    }

    /// The number of the quarter that a place is in, or `None` off the map. A place on a line
    /// between two is in the one that `quarterAt` of `roomGrid.ts` says.
    fn quarter_at(&self, (x, z): Place) -> Option<usize> {
        let side = SQUARE as f64;
        if x < 0.0 || z < 0.0 {
            return None;
        }
        let (column, row) = ((x / side) as usize, (z / side) as usize);
        if column >= self.across || row >= self.down {
            return None;
        }
        let (u, v) = (x - column as f64 * side, z - row as f64 * side);
        let quarter = match v < u {
            true if v < side - u => 0,
            true => 1,
            false if v > side - u => 2,
            false => 3,
        };
        Some((row * self.across + column) * 4 + quarter)
    }

    /// Whether the weather of the land comes to a place: not into a room, and not to what hangs over
    /// space.
    pub(crate) fn is_wet(&self, place: Place) -> bool {
        let Some(at) = self.quarter_at(place) else {
            return true;
        };
        let is_closed = self.walls.as_ref().is_some_and(|walls| walls.is_roofed(at));
        match self.state[at] {
            LAND => true,
            SOLID => false,
            FLOOR if is_closed => false,
            _ => self.below != Below::Space,
        }
    }

    /// What a quarter looks like. In a drop with the author's own ground nothing is drawn.
    fn seen(&self, quarter: usize) -> u8 {
        match self.state[quarter] {
            DROP if self.below == Below::Land => LAND,
            state => state,
        }
    }

    /// Whether anything is drawn at a place of the map.
    pub(crate) fn draws(&self, place: Place) -> bool {
        self.quarter_at(place)
            .is_some_and(|at| self.seen(at) != LAND)
    }

    /// Whether the author's own ground is seen anywhere.
    pub(crate) fn has_land(&self) -> bool {
        self.state.contains(&LAND) || self.below == Below::Land && self.state.contains(&DROP)
    }

    /// Whether anything of the rooms is at a place of the map.
    pub(crate) fn covers(&self, place: Place) -> bool {
        !matches!(self.state_at(place), LAND | END)
    }

    /// What is at a place, and [`END`] off the map.
    fn state_at(&self, place: Place) -> u8 {
        self.quarter_at(place).map_or(END, |at| self.state[at])
    }
}

/// From 0 at `from` to 1 at `to`, level at both ends.
fn smooth(from: f64, to: f64, at: f64) -> f64 {
    let t = ((at - from) / (to - from)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// A number from 0 up to 1 for a place on a grid, the same each time.
fn hash(x: i32, y: i32, seed: u32) -> f64 {
    let mut hash = (x as u32).wrapping_mul(374_761_393)
        ^ (y as u32).wrapping_mul(668_265_263)
        ^ seed.wrapping_add(1).wrapping_mul(1_442_695_041);
    hash = (hash ^ (hash >> 13)).wrapping_mul(1_274_126_177);
    hash ^= hash >> 16;
    f64::from(hash) / 4_294_967_296.0
}

#[cfg(test)]
mod tests;
