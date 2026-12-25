//! Cuts a flat picture to the outline of what is drawn on it (#6584). A game whose
//! shader draws the clear parts too, as Beyond All Reason's does, then has next to
//! none of them to draw. A game that leaves them out gets the same cards as plain
//! rectangles, which are far fewer faces (#6574).

use super::{Corner, Mask, Mesh, Picture};

/// How closely a picture is cut.
#[derive(Clone, Copy)]
pub(super) struct Cut {
    /// The most that its faces can show of the clear parts, for each drawn pixel. The
    /// solid shapes have 0.01 to 0.06.
    clear: f32,
    /// The most of its drawn pixels that they leave out, if it is [`RAGGED`].
    lost: f32,
    /// The most clear pixels that joining two parts may add.
    joined: f32,
}

/// For the side that TA shows, which keeps each pixel.
pub(super) const CLOSE: Cut = Cut {
    clear: 0.06,
    lost: 0.0,
    joined: 16.0,
};

/// [`CLOSE`] and [`COARSE`] for a dense head of leaves, whose edge has many small teeth.
pub(super) const LEAVES: [Cut; 2] = [
    Cut {
        clear: 0.1,
        joined: 40.0,
        ..CLOSE
    },
    Cut {
        clear: 0.2,
        joined: 40.0,
        ..COARSE
    },
];

/// For a side that is seldom looked at. It takes fewer faces.
pub(super) const COARSE: Cut = Cut {
    clear: 0.12,
    lost: 0.2,
    joined: 16.0,
};

/// A picture is ragged if it takes more faces than this, and more for each drawn pixel.
/// Many of TA's burnt trees are. With 1,600 of one burnt tree in view, Beyond
/// All Reason drew 29 frames a second, and 51 with as many that stand. Without its
/// smallest specks such a picture is about as dense as TA's, as its faces show some of
/// the clear parts.
const RAGGED: (usize, f32) = (40, 0.12);

/// How many clear pixels joining two parts may add, the cheapest first.
const COSTS: [f32; 11] = [0.0, 0.5, 1.0, 2.0, 3.0, 4.0, 6.0, 9.0, 16.0, 25.0, 40.0];

/// Some columns side by side with one run of drawn pixels in each, and the four
/// sided face over them: where its top and its foot are at its left and right ends.
struct Part {
    from: usize,
    tops: Vec<f32>,
    feet: Vec<f32>,
    drawn: f32,
    clear: f32,
    ends: [[f32; 2]; 2],
}

impl Part {
    fn of(from: usize, tops: Vec<f32>, feet: Vec<f32>, drawn: f32) -> Self {
        let upper = line(&tops);
        let lower = line(&feet.iter().map(|y| -y).collect::<Vec<f32>>());
        let ends = [0, 1].map(|end| [upper[end], -lower[end]]);
        let wide = tops.len() as f32;
        let area = wide * (ends[0][1] - ends[0][0] + ends[1][1] - ends[1][0]) / 2.0;
        Self {
            from,
            tops,
            feet,
            drawn,
            clear: area - drawn,
            ends,
        }
    }

    fn to(&self) -> usize {
        self.from + self.tops.len()
    }

    /// Whether its slopes go far past what is drawn, as thin spikes.
    fn is_spiked(&self) -> bool {
        const PAST: f32 = 1.5;
        let top = self.tops.iter().copied().fold(f32::MAX, f32::min) - PAST;
        let foot = self.feet.iter().copied().fold(f32::MIN, f32::max) + PAST;
        self.ends.iter().any(|end| end[0] < top || end[1] > foot)
    }

    /// The two as one part, if they meet: side by side, or one right above the other.
    fn with(&self, next: &Self) -> Option<Self> {
        let drawn = self.drawn + next.drawn;
        if self.to() == next.from {
            let last = self.tops.len() - 1;
            let meet = self.tops[last] < next.feet[0] && next.tops[0] < self.feet[last];
            let both = |a: &[f32], b: &[f32]| [a, b].concat();
            let (tops, feet) = (both(&self.tops, &next.tops), both(&self.feet, &next.feet));
            return meet
                .then(|| Self::of(self.from, tops, feet, drawn))
                .filter(|joined| !joined.is_spiked());
        }
        let above = self.from == next.from
            && self.to() == next.to()
            && self
                .feet
                .iter()
                .zip(&next.tops)
                .all(|(foot, top)| foot <= top);
        above.then(|| Self::of(self.from, self.tops.clone(), next.feet.clone(), drawn))
    }
}

/// The two ends of the straight line that is above each of `tops`, which are one
/// column wide each, with the least room in between. Up is less.
fn line(tops: &[f32]) -> [f32; 2] {
    let corners = tops
        .iter()
        .enumerate()
        .flat_map(|(x, &top)| [[x as f32, top], [x as f32 + 1.0, top]]);
    let mut hull: Vec<[f32; 2]> = Vec::new();
    for next in corners {
        while let [.., a, b] = hull[..] {
            let turn = (b[0] - a[0]) * (next[1] - a[1]) - (b[1] - a[1]) * (next[0] - a[0]);
            if turn > 0.0 {
                break;
            }
            hull.pop();
        }
        hull.push(next);
    }
    let wide = tops.len() as f32;
    let after = hull.iter().position(|at| at[0] > wide / 2.0).unwrap_or(1);
    let ([x0, y0], [x1, y1]) = (hull[after - 1], hull[after]);
    let rise = (y1 - y0) / (x1 - x0);
    [y0 - rise * x0, y0 + rise * (wide - x0)]
}

/// The drawn columns of `mask` as few parts.
fn parts(mask: &Mask, cut: Cut) -> Vec<Part> {
    let mut parts: Vec<Option<Part>> = Vec::new();
    // The numbers of the parts that start at each column.
    let mut starts: Vec<Vec<usize>> = vec![Vec::new(); mask.width + 1];
    for (x, starts) in starts.iter_mut().enumerate().take(mask.width) {
        for [top, foot] in mask.rows(x) {
            starts.push(parts.len());
            let (top, foot) = (top as f32, foot as f32);
            parts.push(Some(Part::of(x, vec![top], vec![foot], foot - top)));
        }
    }
    let mut left = cut.clear * mask.drawn.iter().filter(|&&on| on).count() as f32;
    for cost in COSTS.into_iter().filter(|&cost| cost <= cut.joined) {
        for x in 0..mask.width {
            for n in 0..starts[x].len() {
                let at = starts[x][n];
                while let Some(part) = &parts[at] {
                    let joined = starts[part.to()]
                        .iter()
                        .chain(&starts[x])
                        .filter(|&&next| next != at)
                        .filter_map(|&next| {
                            let other = parts[next].as_ref()?;
                            let joined = part.with(other)?;
                            Some((joined.clear - part.clear - other.clear, next, joined))
                        })
                        .min_by(|a, b| a.0.total_cmp(&b.0));
                    let Some((more, next, joined)) = joined else {
                        break;
                    };
                    if more > cost || more > left {
                        break;
                    }
                    left -= more;
                    parts[next] = None;
                    parts[at] = Some(joined);
                }
            }
        }
        for starts in &mut starts {
            starts.retain(|&at| parts[at].is_some());
        }
    }
    parts.into_iter().flatten().collect()
}

/// `parts` without the smallest, down to `lost` drawn pixels fewer.
fn without_specks(mut parts: Vec<Part>, mut lost: f32) -> Vec<Part> {
    parts.sort_by(|a, b| a.drawn.total_cmp(&b.drawn));
    let specks = parts.iter().take_while(|part| {
        lost -= part.drawn;
        lost >= 0.0
    });
    let specks = specks.count();
    parts.split_off(specks)
}

/// Four sided faces that cover what is drawn of `mask` and little else, each from its
/// top left corner round by its foot.
fn faces(mask: &Mask, cut: Cut) -> Vec<[[f32; 2]; 4]> {
    let drawn = mask.drawn.iter().filter(|&&on| on).count() as f32;
    let whole = faces_of(mask, Cut { lost: 0.0, ..cut });
    let ragged = whole.len() > RAGGED.0 && whole.len() as f32 > RAGGED.1 * drawn;
    if ragged && cut.lost > 0.0 {
        faces_of(mask, cut)
    } else {
        whole
    }
}

fn faces_of(mask: &Mask, cut: Cut) -> Vec<[[f32; 2]; 4]> {
    // Thin things that stand up take fewer the other way round.
    let turned = Mask {
        width: mask.height,
        height: mask.width,
        drawn: (0..mask.drawn.len())
            .map(|at| mask.drawn[at % mask.height * mask.width + at / mask.height])
            .collect(),
    };
    let lost = cut.lost * mask.drawn.iter().filter(|&&on| on).count() as f32;
    let of = |mask| without_specks(parts(mask, cut), lost);
    let (upright, level) = (of(mask), of(&turned));
    let ends = |part: &Part| [part.from as f32, part.to() as f32];
    if upright.len() <= level.len() {
        return upright
            .iter()
            .map(|part| {
                let ([left, right], [[a, b], [c, d]]) = (ends(part), part.ends);
                [[left, a], [left, b], [right, d], [right, c]]
            })
            .collect();
    }
    level
        .iter()
        .map(|part| {
            let ([top, foot], [[a, b], [c, d]]) = (ends(part), part.ends);
            [[a, top], [c, foot], [d, foot], [b, top]]
        })
        .collect()
}

/// How far, in elmos, a plain rectangle can be from where the card is.
const BENT: f32 = 2.5;

impl Picture<'_> {
    /// Adds what `mask` has of the picture, cut to its outline as closely as `cut` says, or
    /// as plain rectangles. `place` says where each place on the picture is. It shows on
    /// the side that has the picture the right way round, or on the other if it is
    /// `turned`.
    pub(super) fn cut(
        &self,
        mesh: &mut Mesh,
        mask: &Mask,
        cut: Cut,
        turned: bool,
        place: &dyn Fn([f32; 2]) -> Corner,
    ) {
        let mut faces = faces(mask, cut);
        if self.plain {
            let plain = self.rectangles(mask, place);
            if plain.len() < faces.len() {
                faces = plain;
            }
        }
        for face in faces {
            let mut corners = face.map(place);
            if turned {
                corners.reverse();
            }
            mesh.face(&corners);
        }
    }

    /// Few rectangles that cover each drawn pixel of `mask` and no other pixel that the
    /// picture draws, as [`faces`] has them. A card that is bent gets more.
    fn rectangles(&self, mask: &Mask, place: &dyn Fn([f32; 2]) -> Corner) -> Vec<[[f32; 2]; 4]> {
        let mut found = Vec::new();
        let mut left = vec![[0, 0, mask.width, mask.height]];
        while let Some([x0, y0, x1, y1]) = left.pop() {
            let part = Mask {
                drawn: (0..mask.drawn.len())
                    .map(|at| {
                        let (x, y) = (at % mask.width, at / mask.width);
                        mask.drawn[at] && (x0..x1).contains(&x) && (y0..y1).contains(&y)
                    })
                    .collect(),
                ..*mask
            };
            if !part.drawn.contains(&true) {
                continue;
            }
            let [x0, y0, x1, y1] = part.edges().map(|at| at as usize);
            let is_other = |at: usize| self.mask.drawn[at] && !mask.drawn[at];
            let others = (y0..y1).any(|y| (x0..x1).any(|x| is_other(y * mask.width + x)));
            let face = [[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map(|on| on.map(|at| at as f32));
            // How far the middle of a line across the face is from where it would be.
            let bend = |a: usize, b: usize| {
                let middle = [0, 1].map(|n| (face[a][n] + face[b][n]) / 2.0);
                let (a, b, middle) = (place(face[a]).at, place(face[b]).at, place(middle).at);
                let off = (0..3).map(|n| (middle[n] - (a[n] + b[n]) / 2.0).powi(2));
                off.sum::<f32>().sqrt()
            };
            let across = bend(0, 3).max(bend(1, 2));
            let down = bend(0, 1).max(bend(3, 2)).max(bend(0, 2)).max(bend(1, 3));
            let (wide, high) = (x1 - x0, y1 - y0);
            let is_pixel = (wide, high) == (1, 1);
            if is_pixel || (!others && across.max(down) <= BENT) {
                found.push(face);
                continue;
            }
            let upright = if others { wide >= high } else { across > down };
            if (upright && wide > 1) || high < 2 {
                let middle = x0 + wide / 2;
                left.extend([[x0, y0, middle, y1], [middle, y0, x1, y1]]);
            } else {
                let middle = y0 + high / 2;
                left.extend([[x0, y0, x1, middle], [x0, middle, x1, y1]]);
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WHOLE: Cut = Cut {
        lost: 0.0,
        ..COARSE
    };

    fn mask(width: usize, height: usize, drawn: impl Fn(usize, usize) -> bool) -> Mask {
        Mask {
            width,
            height,
            drawn: (0..width * height)
                .map(|at| drawn(at % width, at / width))
                .collect(),
        }
    }

    fn area(faces: &[[[f32; 2]; 4]]) -> f32 {
        let of = |face: &[[f32; 2]; 4]| {
            let side = |n: usize| {
                let ([ax, ay], [bx, by]) = (face[n], face[(n + 1) % 4]);
                ax * by - bx * ay
            };
            ((0..4).map(side).sum::<f32>() / 2.0).abs()
        };
        faces.iter().map(of).sum()
    }

    #[test]
    fn only_a_ragged_picture_loses_specks() {
        // Twigs round a trunk, with no two alike.
        let burnt = mask(28, 60, |x, y| {
            (12..15).contains(&x) || (x * 7 + y * 13 + x * y) % 5 < 2
        });
        let drawn = burnt.drawn.iter().filter(|&&on| on).count() as f32;
        let (whole, cut) = (faces_of(&burnt, WHOLE), faces(&burnt, COARSE));
        assert!(
            3 * cut.len() < 2 * whole.len(),
            "{} {}",
            cut.len(),
            whole.len()
        );
        // It is as dense as it was.
        let dense = area(&cut) / drawn;
        assert!((0.9..1.1).contains(&dense), "{dense}");
        // The side that TA shows has every pixel.
        assert_eq!(faces(&burnt, CLOSE), faces_of(&burnt, CLOSE));

        // One that is whole keeps its lone pixels.
        let tree = mask(28, 60, |x, y| {
            x > 3 && x < 24 && y > 3 || (x + 2 * y) % 9 == 0
        });
        assert_eq!(faces(&tree, COARSE), faces_of(&tree, WHOLE));
    }
}
