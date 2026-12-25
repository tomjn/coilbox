//! The ways a terrain tile can lie on the map (issue #6449). All that has to do with a
//! turned place is worked out here. `src/mapconv/tileTurn.ts` has the same rules for the 3D
//! view, and `shared/tile-layouts.json` tests both.

use serde::Serialize;
use serde_json::Value;

/// How a tile lies: mirrored from west to east, if it is, and then turned.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize)]
pub struct Way {
    /// Quarter turns clockwise, seen from above with north up, from 0 to 3.
    #[serde(skip_serializing_if = "is_default")]
    turn: u8,
    #[serde(skip_serializing_if = "is_default")]
    mirror: bool,
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

impl Way {
    /// The way that the two fields of a placed tile say, each of which can be left out.
    ///
    /// # Errors
    ///
    /// Says which of them is wrong.
    pub fn new(turn: Option<&Value>, mirror: Option<&Value>) -> Result<Self, String> {
        // A whole number can be written as 1.0 too.
        let turn = turn.map_or(Ok(0), |turn| {
            (0..4)
                .find(|&n| turn.as_f64() == Some(f64::from(n)))
                .ok_or_else(|| format!("its turn is {turn}, and it must be 0, 1, 2 or 3."))
        })?;
        let mirror = mirror.map_or(Ok(false), |mirror| {
            mirror
                .as_bool()
                .ok_or_else(|| format!("its mirror is {mirror}, and it must be true or false."))
        })?;
        Ok(Self { turn, mirror })
    }

    /// The sides of a tile as it lies from those of the stored one, or the other way round.
    pub fn sides<T>(self, (across, down): (T, T)) -> (T, T) {
        if self.turn.is_multiple_of(2) {
            (across, down)
        } else {
            (down, across)
        }
    }

    /// The place on the stored tile of one on the tile as it lies. `last` is the last place
    /// of the stored one across and down: a side for samples, which are at both ends, and one
    /// less than that for pixels and squares.
    pub fn on_tile(self, (mut x, mut z): (usize, usize), last: (usize, usize)) -> (usize, usize) {
        let mut ends = self.sides(last);
        for _ in 0..self.turn {
            (x, z) = (z, ends.0 - x);
            ends = (ends.1, ends.0);
        }
        (if self.mirror { ends.0 - x } else { x }, z)
    }

    /// The picture of a square with `side` pixels of three bytes to a side, as it lies.
    pub fn picture(self, square: &[u8], side: usize) -> Vec<u8> {
        if self == Self::default() {
            return square.to_vec();
        }
        let pixels = square.as_chunks::<3>().0;
        let at = |place| {
            let (x, z) = self.on_tile(place, (side - 1, side - 1));
            z * side + x
        };
        let first = at((0, 0));
        // From one pixel to the next, and from one row to the next.
        let steps = [at((1, 0)), at((0, 1))].map(|next| next as isize - first as isize);
        let mut out = Vec::with_capacity(square.len());
        for row in 0..side as isize {
            let start = first as isize + row * steps[1];
            for column in 0..side as isize {
                out.extend(pixels[(start + column * steps[0]) as usize]);
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    pub(crate) fn all() -> impl Iterator<Item = Way> {
        [false, true]
            .into_iter()
            .flat_map(|mirror| (0..4).map(move |turn| Way { turn, mirror }))
    }

    #[test]
    fn a_picture_is_turned_as_its_pixels_are() {
        let side = 5;
        let square: Vec<u8> = (0..75).collect();
        for way in all() {
            let turned = way.picture(&square, side);
            for (at, pixel) in turned.as_chunks::<3>().0.iter().enumerate() {
                let (x, z) = way.on_tile((at % side, at / side), (4, 4));
                assert_eq!(pixel, &square.as_chunks::<3>().0[z * side + x], "{way:?}");
            }
        }
    }

    /// A place in the north west of a tile of 4 by 2, once it lies each way.
    #[test]
    fn a_place_is_mirrored_and_then_turned_clockwise() {
        let lies = [
            (0, 0),
            (2, 0),
            (4, 2),
            (0, 4),
            (4, 0),
            (2, 4),
            (0, 2),
            (0, 0),
        ];
        for (way, place) in all().zip(lies) {
            assert_eq!(way.on_tile(place, (4, 2)), (0, 0), "{way:?}");
        }
    }

    #[test]
    fn a_way_is_a_number_of_quarter_turns_and_a_yes_or_no() {
        let read = |turn: Value, mirror: Value| Way::new(Some(&turn), Some(&mirror));
        assert_eq!(Way::new(None, None), Ok(Way::default()));
        let way = Way {
            turn: 3,
            mirror: true,
        };
        assert_eq!(read(json!(3), json!(true)), Ok(way));
        assert_eq!(read(json!(3.0), json!(true)), Ok(way));
        for turn in [json!(4), json!(-1), json!(1.5), json!("1"), json!(null)] {
            assert!(read(turn, json!(true)).unwrap_err().contains("its turn is"));
        }
        for mirror in [json!(1), json!("true"), json!(null)] {
            let error = read(json!(1), mirror).unwrap_err();
            assert!(error.contains("its mirror is"));
        }
    }
}
