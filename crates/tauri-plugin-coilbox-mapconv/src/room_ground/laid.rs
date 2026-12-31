//! What lies on the floors of rooms (issue #7505): zones of another metal, and paint. The page works
//! them out in `src/mapconv/roomFloors.ts` and `floorPaint.ts`, as shapes with exact edges. Here
//! nobody knows of parking bays or letters.
//!
//! A shape answers how far a place is inside it. So an edge is as straight or as round as it is
//! drawn, and colour, relief and shine have it in the same place.

use serde::{Deserialize, Serialize};

use super::{Place, SQUARE};

/// What a zone is laid with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoneKind {
    /// The second metal of the style.
    Metal,
    Hexagons,
    Grate,
    Inlay,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum ZoneShape {
    Outline {
        outline: Vec<Place>,
    },
    /// A round one is a ring with nothing left out in the middle.
    Ring {
        middle: Place,
        outer: f64,
        inner: f64,
    },
}

/// A part of a floor that is laid with something else.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Zone {
    pub is: ZoneKind,
    #[serde(flatten)]
    pub shape: ZoneShape,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PaintColour {
    White,
    Yellow,
}

/// A line of paint with round ends, or a filled shape.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(untagged)]
pub enum PaintShape {
    Line { line: Vec<Place>, wide: f64 },
    Fill { fill: Vec<Place> },
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Paint {
    pub colour: PaintColour,
    #[serde(flatten)]
    pub shape: PaintShape,
}

fn is_place(&(x, z): &Place) -> bool {
    x.is_finite() && z.is_finite()
}

fn is_polygon(corners: &[Place]) -> bool {
    corners.len() > 2 && corners.iter().all(is_place)
}

/// How far a place is from a line between two others.
pub(super) fn to_line((x, z): Place, from: Place, to: Place) -> f64 {
    let (east, south) = (to.0 - from.0, to.1 - from.1);
    let long = east * east + south * south;
    let part = if long > 0.0 {
        (((x - from.0) * east + (z - from.1) * south) / long).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (x - from.0 - east * part).hypot(z - from.1 - south * part)
}

/// How far a place is inside a polygon, and below 0 outside it.
pub(super) fn inside_polygon(corners: &[Place], place: Place) -> f64 {
    let mut far = f64::INFINITY;
    let mut is_inside = false;
    for (n, &from) in corners.iter().enumerate() {
        let to = corners[(n + 1) % corners.len()];
        far = far.min(to_line(place, from, to));
        let crosses = (from.1 > place.1) != (to.1 > place.1);
        if crosses {
            let part = (place.1 - from.1) / (to.1 - from.1);
            is_inside ^= place.0 < from.0 + (to.0 - from.0) * part;
        }
    }
    if is_inside {
        far
    } else {
        -far
    }
}

/// The corners of the box round some places, `more` larger to each side.
pub(super) fn bounds(places: &[Place], more: f64) -> (Place, Place) {
    let start = (
        (f64::INFINITY, f64::INFINITY),
        (f64::NEG_INFINITY, f64::NEG_INFINITY),
    );
    let (low, high) = places.iter().fold(start, |(low, high), &(x, z)| {
        ((low.0.min(x), low.1.min(z)), (high.0.max(x), high.1.max(z)))
    });
    ((low.0 - more, low.1 - more), (high.0 + more, high.1 + more))
}

/// Something with an edge.
pub(super) trait Shape {
    fn is_sound(&self) -> bool;
    /// How far a place is inside it, and below 0 outside it.
    fn inside(&self, place: Place) -> f64;
    /// The box that it changes the ground in.
    fn bounds(&self) -> (Place, Place);
}

impl Shape for Zone {
    fn is_sound(&self) -> bool {
        match &self.shape {
            ZoneShape::Outline { outline } => is_polygon(outline),
            ZoneShape::Ring {
                middle,
                outer,
                inner,
            } => is_place(middle) && outer.is_finite() && *inner >= 0.0 && inner < outer,
        }
    }

    fn inside(&self, place: Place) -> f64 {
        match &self.shape {
            ZoneShape::Outline { outline } => inside_polygon(outline, place),
            ZoneShape::Ring {
                middle,
                outer,
                inner,
            } => {
                let far = (place.0 - middle.0).hypot(place.1 - middle.1);
                if *inner > 0.0 {
                    (outer - far).min(far - inner)
                } else {
                    outer - far
                }
            }
        }
    }

    fn bounds(&self) -> (Place, Place) {
        // A hexagon whose middle is in it reaches further than its edge does.
        const MORE: f64 = 24.0;
        match &self.shape {
            ZoneShape::Outline { outline } => bounds(outline, MORE),
            ZoneShape::Ring { middle, outer, .. } => bounds(&[*middle], outer + MORE),
        }
    }
}

impl Shape for Paint {
    fn is_sound(&self) -> bool {
        match &self.shape {
            PaintShape::Line { line, wide } => {
                line.len() > 1 && line.iter().all(is_place) && *wide > 0.0 && wide.is_finite()
            }
            PaintShape::Fill { fill } => is_polygon(fill),
        }
    }

    fn inside(&self, place: Place) -> f64 {
        match &self.shape {
            PaintShape::Line { line, wide } => {
                let sides = line.windows(2).map(|two| to_line(place, two[0], two[1]));
                wide / 2.0 - sides.fold(f64::INFINITY, f64::min)
            }
            PaintShape::Fill { fill } => inside_polygon(fill, place),
        }
    }

    fn bounds(&self) -> (Place, Place) {
        match &self.shape {
            PaintShape::Line { line, wide } => bounds(line, wide / 2.0 + 1.0),
            PaintShape::Fill { fill } => bounds(fill, 1.0),
        }
    }
}

/// Which shapes of a list are near each square, from the bottom to the top.
pub(super) struct Near(Vec<Vec<usize>>);

impl Near {
    pub fn new<T: Shape>(all: &[T], (across, down): (usize, usize)) -> Self {
        let mut near = vec![Vec::new(); across * down];
        for (index, one) in all.iter().enumerate() {
            let (low, high) = one.bounds();
            // Below 0 becomes 0, and one beyond the map has no squares.
            let square = |at: f64| (at / SQUARE as f64) as usize;
            let reached =
                |low: f64, high: f64, count: usize| square(low)..(square(high) + 1).min(count);
            for row in reached(low.1, high.1, down) {
                for column in reached(low.0, high.0, across) {
                    near[row * across + column].push(index);
                }
            }
        }
        Self(near)
    }

    pub fn at(&self, square: usize) -> &[usize] {
        &self.0[square]
    }
}
