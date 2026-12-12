//! What a surface looks like at a point: the shade, relief and lit windows
//! of each kind of material, and its second texture. Ports of `pattern`,
//! `relief`, `windowLit`, `paneAt`, `scuff` and `material` in `townkit.ts`.
//! The open town windows they call are in `window.rs`.

use crate::bakemath::{
    clamp01, fract, hash2, hash3, jmax, jmin, mix, noise3, round, smoothstep, V3,
};
use crate::v8math;
use crate::window::{applies, facade_at, FacadeHit, Wall, Windows};
use serde::Deserialize;

/// The pattern sizes in `FACADE`, in elmos.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FacadeSizes {
    pub panel: [f64; 2],
    pub roof_panel: [f64; 2],
    pub rib_period: f64,
    pub rib_groove: f64,
    pub brick: [f64; 2],
    pub masonry: [f64; 2],
    pub plate: [f64; 2],
    pub pane: [f64; 2],
    pub seam_step: f64,
    pub stripe: f64,
}

/// Everything the patterns read from `facade.ts` and `material.ts`, taken
/// from the job so those files stay the one source of the numbers.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FacadeJob {
    pub elmo: f64,
    pub storey: f64,
    pub facade: FacadeSizes,
    pub seam_depth: f64,
    pub groove_depth: f64,
    pub recess_depth: f64,
}

/// A size from `FACADE` in world units, wide then tall.
fn size2(s: [f64; 2], elmo: f64) -> [f64; 2] {
    [s[0] * elmo, s[1] * elmo]
}

/// The sizes the patterns work in, in world units.
pub struct Patterns {
    pub win: Windows,
    town_pane: [f64; 2],
    outpost_pane: [f64; 2],
    masonry: [f64; 2],
    brick: [f64; 2],
    panel: [f64; 2],
    roof_panel: [f64; 2],
    plate: [f64; 2],
    rib_period: f64,
    rib_groove: f64,
    stripe: f64,
    seam_step: f64,
    seam_depth: f64,
    groove_depth: f64,
    recess_depth: f64,
}

/// Pane rows to a lit floor in an open town: the lower row stays dark, so floors read as bands.
const ROWS_PER_FLOOR: f64 = 2.0;
/// A lit window's colour, linear: warm interior light.
pub const WINDOW_GLOW: [f64; 3] = [1.0, 0.78, 0.5];
/// How bright a lit window's light is on what it falls on, where the open sky is 1.
pub const WINDOW_POWER: f64 = 2.0;

/// The glass pane a point on glass is in.
struct Pane {
    size: [f64; 2],
    col: f64,
    row: f64,
    fx: f64,
    face: f64,
    edge: f64,
    fade: f64,
    h: f64,
}

/// A cell of a pattern: how far a point is from its nearest joint, how much
/// the pattern fades at this texel size, and the cell's own random number.
struct Cell {
    edge: f64,
    fade: f64,
    h: f64,
}

impl Patterns {
    pub fn new(f: &FacadeJob, win: Windows) -> Patterns {
        let e = f.elmo;
        let s = &f.facade;
        Patterns {
            win,
            town_pane: size2(s.pane, e),
            outpost_pane: [f.storey / 3.0, f.storey / 2.0],
            masonry: size2(s.masonry, e),
            brick: size2(s.brick, e),
            panel: size2(s.panel, e),
            roof_panel: size2(s.roof_panel, e),
            plate: size2(s.plate, e),
            rib_period: s.rib_period * e,
            rib_groove: s.rib_groove,
            stripe: s.stripe * e,
            seam_step: s.seam_step * e,
            seam_depth: f.seam_depth,
            groove_depth: f.groove_depth,
            recess_depth: f.recess_depth,
        }
    }

    /// The glass pane a point on glass is in. Panes are measured along the
    /// face, so an octagon's angled faces get panes as wide as its square
    /// ones. An open town only has panes on upright faces, because its sloped
    /// glass is clad. An outpost keeps panes on gentle slopes.
    fn pane_at(&self, p: V3, n: V3, step: f64, outpost: bool) -> Option<Pane> {
        if n.y.abs() >= if outpost { 0.75 } else { 0.2 } {
            return None;
        }
        let size = if outpost {
            self.outpost_pane
        } else {
            self.town_pane
        };
        let len = v8math::hypot(&[n.x, n.z]);
        let u = (p.x * -n.z + p.z * n.x) / len;
        let bx = u / size[0];
        let by = p.y / size[1];
        let fx = fract(bx);
        let fy = fract(by);
        Some(Pane {
            size,
            col: bx.floor(),
            row: by.floor(),
            fx,
            face: round(v8math::atan2(n.z, n.x) / (std::f64::consts::PI / 4.0)),
            edge: jmin(jmin(fx, 1.0 - fx) * size[0], jmin(fy, 1.0 - fy) * size[1]),
            fade: clamp01(1.0 - jmax(step / size[0], step / size[1]) * 1.6),
            h: hash2(bx.floor(), by.floor()),
        })
    }

    /// The window at a point of an open town's wall that has windows.
    pub fn window_at(
        &self,
        kind: f64,
        wall: &Wall,
        p: V3,
        n: V3,
        step: f64,
        outpost: bool,
    ) -> Option<FacadeHit> {
        if outpost || wall.openings < 0.5 {
            None
        } else {
            facade_at(&self.win, kind, wall, p, n, step)
        }
    }

    /// Whether a wall with `openings` windows has them, as `window_at` does at
    /// every point of it.
    pub fn has_facade(&self, kind: f64, openings: f64, n: V3, outpost: bool) -> bool {
        !outpost && applies(&self.win, kind, openings, n)
    }

    /// How far a point is from the nearest standing seam, in world units.
    fn seam_distance(&self, p: V3, n: V3) -> f64 {
        let h = v8math::hypot(&[n.x, n.z]);
        let len = if h == 0.0 || h.is_nan() { 1.0 } else { h };
        let f = fract((p.x * -n.z + p.z * n.x) / len / self.seam_step);
        jmin(f, 1.0 - f) * self.seam_step
    }

    fn cell(&self, p: V3, n: V3, step: f64, size: [f64; 2], offset_rows: bool, flat: bool) -> Cell {
        let u = if n.x.abs() > n.z.abs() { p.z } else { p.x };
        let bx0 = (if flat { p.x } else { u }) / size[0];
        let by = (if flat { p.z } else { p.y }) / size[1];
        let bx = if offset_rows {
            bx0 + 0.5 * (((by.floor() % 2.0) + 2.0) % 2.0)
        } else {
            bx0
        };
        let fx = fract(bx);
        let fy = fract(by);
        Cell {
            edge: jmin(jmin(fx, 1.0 - fx) * size[0], jmin(fy, 1.0 - fy) * size[1]),
            fade: clamp01(1.0 - jmax(step / size[0], step / size[1]) * 1.6),
            h: hash2(bx.floor(), by.floor()),
        }
    }

    /// The shade the landmark material multiplies a surface's colour by at a
    /// point, before any lighting: a port of the pattern half of its fragment
    /// shader. `step` is one texel in world units, standing in for fwidth.
    pub fn pattern(&self, kind: f64, wall: &Wall, p: V3, n: V3, step: f64, outpost: bool) -> f64 {
        if let Some(hit) = self.window_at(kind, wall, p, n, step, outpost) {
            return hit.shade;
        }
        let side = n.y.abs() < 0.75;
        let u = if n.x.abs() > n.z.abs() { p.z } else { p.x };
        let mut s = 1.0;
        if kind < 0.0 {
            return 1.0;
        }
        if kind < 0.5 {
            if n.y.abs() < 0.6 {
                let c = self.cell(p, n, step, self.masonry, true, false);
                let mortar = 1.0 - smoothstep(0.004, 0.012, c.edge);
                let fade = clamp01(1.0 - (step / self.masonry[1]) * 0.9);
                s = mix(1.0, (0.76 + 0.48 * c.h) * (1.0 - 0.4 * mortar), fade);
            }
        } else if kind < 1.5 {
            if side {
                let c = self.cell(p, n, step, self.brick, true, false);
                s = mix(1.0, 0.86 + 0.28 * c.h, c.fade);
            }
        } else if self.clad(kind, n, outpost) {
            // Darker than the glass, with a dark line along each seam.
            let fade = clamp01(1.0 - (step / self.seam_step) * 1.6);
            let seam = 1.0 - smoothstep(0.0005, 0.0015, self.seam_distance(p, n));
            s = 0.62 * mix(1.0, 0.7, seam * fade);
        } else if kind > 2.5 && kind < 3.5 {
            if let Some(c) = self.pane_at(p, n, step, outpost) {
                let seam = 1.0 - smoothstep(0.001, 0.004, c.edge);
                s = mix(1.0, (0.78 + 0.44 * c.h) * (1.0 - 0.4 * seam), c.fade);
            }
        } else if (kind > 7.5 && kind < 8.5) || (kind > 4.5 && kind < 5.5) {
            let c = if side {
                self.cell(p, n, step, self.panel, false, false)
            } else {
                self.cell(p, n, step, self.roof_panel, false, true)
            };
            let seam = 1.0 - smoothstep(0.0015, 0.006, c.edge);
            let shade = if c.h > 0.9 { 0.85 } else { 0.95 + 0.09 * c.h };
            s = mix(1.0, shade * (1.0 - 0.16 * seam), c.fade);
        } else if kind > 5.5 && kind < 6.5 {
            if side {
                let duty = self.rib_groove;
                let b = p.y / self.rib_period;
                let w = step / self.rib_period;
                let f = fract(b);
                let groove = smoothstep(0.0, w, f) * (1.0 - smoothstep(duty, duty + w, f));
                let fade = clamp01(1.6 - w * 2.2);
                s = 1.0 - 0.42 * mix(duty, groove, fade);
            }
        } else if kind > 10.5 && kind < 11.5 {
            let c = if side {
                self.cell(p, n, step, self.plate, false, false)
            } else {
                self.cell(p, n, step, self.plate, false, true)
            };
            let seam = 1.0 - smoothstep(0.001, 0.004, c.edge);
            s = mix(1.0, (0.96 + 0.07 * c.h) * (1.0 - 0.3 * seam), c.fade);
        } else if kind > 13.5 {
            let uu = if side { u + p.y } else { p.x + p.z };
            let b = uu / self.stripe;
            let w = step / self.stripe;
            let f = fract(b);
            let band = smoothstep(0.5 - w, 0.5 + w, f) * (1.0 - smoothstep(1.0 - w, 1.0, f));
            let fade = clamp01(1.6 - w * 2.2);
            s = mix(1.0 - (1.0 - 0.12) / 2.0, mix(1.0, 0.12, band), fade);
        }
        s
    }

    /// How far a surface stands proud at a point, in world units, 0 at its
    /// face: the joints, grooves and frames `pattern` draws, as relief a
    /// normal map can light. It reads the same cells as `pattern`, so the two
    /// always line up.
    pub fn relief(&self, kind: f64, wall: &Wall, p: V3, n: V3, step: f64, outpost: bool) -> f64 {
        if let Some(hit) = self.window_at(kind, wall, p, n, step, outpost) {
            return hit.relief;
        }
        let side = n.y.abs() < 0.75;
        // A joint is at least a texel wide, so the bake can see it.
        let joint = |edge: f64, width: f64| 1.0 - smoothstep(0.0, jmax(width, step), edge);
        if kind < 0.0 {
            return 0.0;
        }
        if kind < 0.5 {
            if n.y.abs() >= 0.6 {
                return 0.0;
            }
            let c = self.cell(p, n, step, self.masonry, true, false);
            return -self.seam_depth
                * joint(c.edge, 0.008)
                * clamp01(1.0 - (step / self.masonry[1]) * 0.9);
        }
        if kind < 1.5 {
            if !side {
                return 0.0;
            }
            let c = self.cell(p, n, step, self.brick, true, false);
            return -self.seam_depth * 0.5 * joint(c.edge, 0.001) * c.fade;
        }
        if kind > 2.5 && kind < 3.5 {
            // A standing seam stands proud of the cladding.
            if self.clad(kind, n, outpost) {
                return self.seam_depth
                    * (1.0 - smoothstep(0.0, jmax(0.0015, step), self.seam_distance(p, n)))
                    * clamp01(1.0 - (step / self.seam_step) * 1.6);
            }
            // A pane sits back from the frame round it.
            let Some(c) = self.pane_at(p, n, step, outpost) else {
                return 0.0;
            };
            return self.seam_depth * joint(c.edge, 0.003) * c.fade;
        }
        if (kind > 7.5 && kind < 8.5) || (kind > 4.5 && kind < 5.5) {
            let c = if side {
                self.cell(p, n, step, self.panel, false, false)
            } else {
                self.cell(p, n, step, self.roof_panel, false, true)
            };
            // The panels `pattern` shades darker are the recessed ones.
            let recess = if c.h > 0.9 {
                -self.recess_depth * smoothstep(0.0, 0.012, c.edge)
            } else {
                0.0
            };
            return (recess - self.seam_depth * joint(c.edge, 0.004)) * c.fade;
        }
        if kind > 5.5 && kind < 6.5 {
            if !side {
                return 0.0;
            }
            let duty = self.rib_groove;
            let w = jmax(step, 0.006) / self.rib_period;
            let f = fract(p.y / self.rib_period);
            let groove = smoothstep(0.0, w, f) * (1.0 - smoothstep(duty, duty + w, f));
            return -self.groove_depth * groove * clamp01(1.6 - (step / self.rib_period) * 2.2);
        }
        if kind > 10.5 && kind < 11.5 {
            let c = if side {
                self.cell(p, n, step, self.plate, false, false)
            } else {
                self.cell(p, n, step, self.plate, false, true)
            };
            return -self.seam_depth * 0.6 * joint(c.edge, 0.003) * c.fade;
        }
        0.0
    }

    /// How lit a glass pane is at a point, 0 to 1. In an open town only the
    /// upper pane of each storey lights, in runs of three along a floor, with
    /// some floors all lit and some all dark, so floors read as bands. An
    /// outpost's glass is already window sized, so most of it lights. A lit
    /// pane keeps two dark texels of frame round it, so runs never merge into
    /// bars.
    pub fn window_lit(
        &self,
        kind: f64,
        wall: &Wall,
        p: V3,
        n: V3,
        step: f64,
        outpost: bool,
    ) -> f64 {
        if let Some(hit) = self.window_at(kind, wall, p, n, step, outpost) {
            if hit.window <= 0.0 {
                return 0.0;
            }
            let lit = hit.window * hit.glow;
            if hit.storefront {
                return if hash3((hit.col / 2.0).floor(), hit.face, 9.7) < 0.5 {
                    hit.window
                } else {
                    0.0
                };
            }
            // Some floors all lit and some all dark, the rest in runs of three windows.
            let whole = hash3(hit.storey, hit.face, 17.3);
            if whole < 0.15 {
                return 0.0;
            }
            if whole < 0.25 {
                return lit;
            }
            let run = (hit.col / 3.0).floor();
            return if hash3(hit.storey, run, hit.face + 5.1) < 0.3 {
                lit
            } else {
                0.0
            };
        }
        if !(kind > 2.5 && kind < 3.5) {
            return 0.0;
        }
        let Some(c) = self.pane_at(p, n, step, outpost) else {
            return 0.0;
        };
        // A texel of dark frame on each side of a lit pane, so runs never merge into bars.
        let across = smoothstep(0.5 * step, 1.5 * step, jmin(c.fx, 1.0 - c.fx) * c.size[0]);
        if outpost {
            // Split along the glass only, so a slit or band lights in whole lengths.
            return if hash3(c.col, c.face, 3.7) < 0.7 {
                across
            } else {
                0.0
            };
        }
        let floor = (c.row / ROWS_PER_FLOOR).floor();
        if c.row - floor * ROWS_PER_FLOOR != ROWS_PER_FLOOR - 1.0 {
            return 0.0;
        }
        let frame = smoothstep(0.5 * step, 1.5 * step, c.edge);
        let whole = hash3(floor, c.face, 17.3);
        if whole < 0.15 {
            return 0.0;
        }
        if whole < 0.25 {
            return frame;
        }
        if hash3(floor, (c.col / 3.0).floor(), c.face + 5.1) < 0.3 {
            frame
        } else {
            0.0
        }
    }

    /// Whether a point on an open town's glass is on a slope, such as a
    /// tower's crown, which is clad in metal with standing seams down the
    /// slope rather than glazed: one pane there would be a window several
    /// storeys tall.
    pub fn clad(&self, kind: f64, n: V3, outpost: bool) -> bool {
        !outpost && kind > 2.5 && kind < 3.5 && n.y.abs() >= 0.2 && n.y.abs() < 0.95
    }
}

/// Paint worn through to the primer on painted metal: how far, 0 to 1. At the
/// weather's level, more where the surface faces the open sky.
pub fn scuff(kind: f64, p: V3, step: f64, exposure: f64, level: f64) -> f64 {
    if !((kind > 10.5 && kind < 12.5) || kind > 13.5) {
        return 0.0;
    }
    let near = clamp01(1.0 - step * 30.0);
    let sc = noise3(p.x * 9.0, p.y * 9.0, p.z * 9.0) * 0.6
        + noise3(p.x * 31.0, p.y * 31.0, p.z * 31.0) * 0.4;
    let shift = 0.14 * exposure - 0.06;
    level * 0.75 * smoothstep(0.66 - shift, 0.74 - shift, sc) * near
}

/// A surface's second texture as Recoil's model shaders read it: red glow,
/// green metalness, blue roughness, and an alpha of 255 so nothing is cut out.
pub fn material(kind: f64, worn: f64, lit: f64, cladding: bool, glazed: bool) -> [f64; 4] {
    let k = if cladding {
        13.0
    } else if glazed {
        3.0
    } else {
        round(kind)
    };
    let [glow, metal, rough] = if k < 0.0 {
        [1.0, 0.0, 0.5] // a lamp
    } else if k == 3.0 {
        [0.0, 0.1, 0.12] // glass
    } else if k == 13.0 {
        [0.0, 0.9, 0.3] // bare metal
    } else if k >= 11.0 {
        [0.0, 0.5 * (1.0 - worn), 0.45 + 0.4 * worn] // painted metal, dull where worn through
    } else if k == 7.0 {
        [0.0, 0.6, 0.4] // bare trim
    } else {
        [0.0, 0.0, 0.85] // concrete, stone and brick
    };
    [
        round(jmax(glow, lit) * 255.0),
        round(metal * 255.0),
        round(rough * 255.0),
        255.0,
    ]
}
