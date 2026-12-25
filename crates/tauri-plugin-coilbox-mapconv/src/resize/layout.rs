//! Which place of the old map each place of a map with copies has (issue #6675).

use super::copies::{Copied, Side, Way};
use super::UNIT_SAMPLES;

/// Which directions go the other way, from west to east and from north to south.
pub(super) type Turned = [bool; 2];

/// Which directions a part of the new map has the other way round, by the copies it is in.
pub(super) fn turned(across: Option<Way>, down: Option<Way>) -> Turned {
    let flips = |along: Option<Way>, other: Option<Way>| {
        matches!(along, Some(Way::Mirrored | Way::Turned)) != (other == Some(Way::Turned))
    };
    [flips(across, down), flips(down, across)]
}

/// A place along one direction of the old map, before it is turned round, and whether it is
/// on the copy there.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Spot {
    at: usize,
    copied: bool,
}

/// A place along one direction of the new map.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Along {
    On(Spot),
    /// In the gap, `step` of `steps` from the last place before it to the first after it.
    Gap {
        ends: [Spot; 2],
        step: usize,
        steps: usize,
    },
}

impl Along {
    /// The place itself, or the nearer of the two beside the gap.
    pub(super) fn nearer(self) -> Spot {
        match self {
            Self::On(spot) => spot,
            Self::Gap { ends, step, steps } => ends[usize::from(2 * step > steps)],
        }
    }
}

/// The copy along one direction.
struct Beside {
    way: Way,
    /// Whether it comes before the map.
    first: bool,
    /// How far the second of the two starts from the first.
    second: usize,
}

/// One direction of the new map.
pub(super) struct Axis {
    /// How many places the old map has.
    count: usize,
    copy: Option<Beside>,
    /// Whether a place is the middle of a pixel, and not a line.
    middles: bool,
}

impl Axis {
    /// The axis for the pixels of a picture that has `unit` of them in a map size unit.
    pub(super) fn pixels(count: u32, unit: u32, copy: Option<Copied>) -> Self {
        let count = count as usize;
        let second = |gap: usize| count + gap * unit as usize;
        Self::new(count, copy, true, second)
    }

    /// The axis for height samples. The last of one part is the first of the other, plus the
    /// gap.
    pub(super) fn samples(count: usize, copy: Option<Copied>) -> Self {
        Self::new(count, copy, false, |gap| count - 1 + gap * UNIT_SAMPLES)
    }

    fn new(
        count: usize,
        copy: Option<Copied>,
        middles: bool,
        second: impl Fn(usize) -> usize,
    ) -> Self {
        let copy = copy.map(|copy| Beside {
            way: copy.way,
            first: matches!(copy.side, Side::West | Side::North),
            second: second(copy.gap as usize),
        });
        Self {
            count,
            copy,
            middles,
        }
    }

    pub(super) fn new_count(&self) -> usize {
        self.count + self.copy.as_ref().map_or(0, |copy| copy.second)
    }

    pub(super) fn has_gap(&self) -> bool {
        let second = self.copy.as_ref().map(|copy| copy.second);
        second.is_some_and(|second| second > self.count)
    }

    pub(super) fn at(&self, along: usize) -> Along {
        let Some(Beside { first, second, .. }) = self.copy else {
            return Along::On(Spot {
                at: along,
                copied: false,
            });
        };
        let part = |copied: bool| {
            let starts = if copied == first { 0 } else { second };
            let at = along.checked_sub(starts).filter(|&at| at < self.count)?;
            Some(Along::On(Spot { at, copied }))
        };
        // The map first. Without a gap, the two share a line of height samples.
        part(false).or_else(|| part(true)).unwrap_or_else(|| {
            let (at, count) = (along - self.count, second - self.count);
            let (step, steps) = if self.middles {
                (2 * at + 1, 2 * count)
            } else {
                (at + 1, count + 1)
            };
            let before = Spot {
                at: self.count - 1,
                copied: first,
            };
            let after = Spot {
                at: 0,
                copied: !first,
            };
            Along::Gap {
                ends: [before, after],
                step,
                steps,
            }
        })
    }

    fn way(&self, spot: Spot) -> Option<Way> {
        let copy = self.copy.as_ref()?;
        spot.copied.then_some(copy.way)
    }
}

/// Where a place of the new map is on the old one, and which directions it has the other way.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Old {
    pub(super) x: usize,
    pub(super) y: usize,
    pub(super) turned: Turned,
}

/// The places of the new map for one size of picture, or for the height samples.
pub(super) struct Layout {
    pub(super) x: Axis,
    pub(super) y: Axis,
}

impl Layout {
    pub(super) fn old(&self, x: Spot, y: Spot) -> Old {
        let turned = turned(self.x.way(x), self.y.way(y));
        let from = |axis: &Axis, at: usize, turned: bool| {
            if turned {
                axis.count - 1 - at
            } else {
                at
            }
        };
        Old {
            x: from(&self.x, x.at, turned[0]),
            y: from(&self.y, y.at, turned[1]),
            turned,
        }
    }

    /// The value at a place that is in a gap, from those at the edges beside it. Where two
    /// gaps cross, that is the four corners.
    pub(super) fn slope(&self, x: Along, y: Along, value: &impl Fn(Old) -> f64) -> f64 {
        let along_x = |y: Spot| match x {
            Along::On(x) => value(self.old(x, y)),
            Along::Gap { ends, step, steps } => {
                let [low, high] = ends.map(|x| value(self.old(x, y)));
                between(low, high, step, steps)
            }
        };
        match y {
            Along::On(y) => along_x(y),
            Along::Gap { ends, step, steps } => {
                let [low, high] = ends.map(along_x);
                between(low, high, step, steps)
            }
        }
    }
}

/// The value `step` of `steps` on the way from `low` to `high`. It is worked out from the
/// nearer end, so that a gap between two edges that are alike is alike from both.
pub(super) fn between(low: f64, high: f64, step: usize, steps: usize) -> f64 {
    let (near, far, step) = if 2 * step <= steps {
        (low, high, step)
    } else {
        (high, low, steps - step)
    };
    let t = step as f64 / steps as f64;
    let share = t * t * (3.0 - 2.0 * t);
    // Rounding can take it past an end, which would make the range of the heights wider.
    (near * (1.0 - share) + far * share).clamp(low.min(high), low.max(high))
}
