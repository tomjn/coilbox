//! Open town walls with windows: where each window is, how it is shaded and
//! how it stands out. A port of `window-facade.ts`. Only a model whose walls
//! carry windows runs this code, so the bake cache keys only those models on
//! this file. The pattern code the rest of the bake shares is in `pattern.rs`.

use crate::bakemath::{clamp01, hash2, hash3, jmax, jmin, mix, round, smoothstep, V3};
use crate::v8math;
use serde::Deserialize;

/// The sizes of a town's windows, in elmos, from `WINDOWS` in `facade.ts`.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WindowSizes {
    pub joint: f64,
    pub bars: Bars,
    pub punched: Punched,
    pub ribbon: Ribbon,
    pub flute: Flute,
    pub brick: Brick,
    pub glass: Glass,
    pub storefront: Storefront,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Bars {
    pub width: f64,
    pub transom: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Punched {
    pub panel: [f64; 2],
    pub w: f64,
    pub h: f64,
    pub sill: f64,
    pub margin: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Ribbon {
    pub sill: f64,
    pub h: f64,
    pub mullion: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Flute {
    pub period: f64,
    pub groove: f64,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Brick {
    pub bay: f64,
    pub w: f64,
    pub h: f64,
    pub sill: f64,
    pub lintel: f64,
    pub sill_band: f64,
    pub floor_course: f64,
    pub course: [f64; 2],
}

#[derive(Deserialize, Debug, Clone)]
pub struct Glass {
    pub pane: [f64; 2],
    pub rows: f64,
    pub spandrel: f64,
    pub phase: f64,
}

#[derive(Deserialize, Debug, Clone)]
pub struct Storefront {
    pub plinth: f64,
    pub head: f64,
    pub mullion: f64,
    pub pier: f64,
}

/// How much of each kind of wall is window, by area.
#[derive(Deserialize, Debug, Clone)]
pub struct Cover {
    pub punched: f64,
    pub ribbon: f64,
    pub brick: f64,
}

/// Everything `window-facade.ts` reads from `facade.ts` and `material.ts`.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Windows {
    pub elmo: f64,
    pub storey: f64,
    pub storey_elmos: f64,
    pub windows: WindowSizes,
    pub cover: Cover,
    pub window_lean: f64,
    pub glass_lean: f64,
    pub window_shade: f64,
    pub spandrel_shade: f64,
    pub blind_shade: f64,
    pub glass_lift: f64,
    pub seam_depth: f64,
    pub groove_depth: f64,
    pub recess_depth: f64,
}

/// What a town wall with windows shows at a point.
#[derive(Debug, Clone, Copy)]
pub struct FacadeHit {
    /// The shade it multiplies the wall's colour by.
    pub shade: f64,
    /// How far it stands proud, in world units.
    pub relief: f64,
    /// 0 to 1: how much of the point is window glass.
    pub window: f64,
    pub storefront: bool,
    /// The storey and the window's column along the face.
    pub storey: f64,
    pub col: f64,
    /// Which of eight ways the face looks.
    pub face: f64,
    /// How bright the window glows when lit, 0 to 1.
    pub glow: f64,
}

/// A point's wall: the windows it has, how far along its face it is and the
/// face's width there, in world units.
#[derive(Debug, Clone, Copy)]
pub struct Wall {
    pub openings: f64,
    pub u: f64,
    pub w: f64,
    /// How high its face's top is.
    pub top: f64,
}

/// A surface with no windows.
pub const NO_WALL: Wall = Wall {
    openings: 0.0,
    u: 0.0,
    w: 0.0,
    top: f64::INFINITY,
};

/// The per vertex attributes `walls` reads.
pub struct WallAttributes<'a> {
    pub pos: &'a [f32],
    pub openings: Option<&'a [f32]>,
    pub face_u: Option<&'a [f32]>,
    pub face_w: Option<&'a [f32]>,
    pub face_rise: Option<&'a [f32]>,
}

/// `THREE.Triangle.getBarycoord`: the weights of `q` on the triangle `abc`,
/// or zeros for a triangle with no area.
fn barycoord(q: V3, a: V3, b: V3, c: V3) -> V3 {
    let v0 = c.sub(a);
    let v1 = b.sub(a);
    let v2 = q.sub(a);
    let dot00 = v0.dot(v0);
    let dot01 = v0.dot(v1);
    let dot02 = v0.dot(v2);
    let dot11 = v1.dot(v1);
    let dot12 = v1.dot(v2);
    let denom = dot00 * dot11 - dot01 * dot01;
    if denom == 0.0 {
        return V3::new(0.0, 0.0, 0.0);
    }
    let inv = 1.0 / denom;
    let u = (dot11 * dot02 - dot01 * dot12) * inv;
    let v = (dot00 * dot12 - dot01 * dot02) * inv;
    V3::new(1.0 - u - v, v, u)
}

impl WallAttributes<'_> {
    /// How many windows the wall of triangle `i0` has, or 0 for a surface
    /// with none. It does not depend on where on the triangle a point is.
    pub fn openings_at(&self, i0: usize) -> f64 {
        let o = self.openings.map_or(0.0, |a| a[i0] as f64);
        if o < 0.5 || self.face_u.is_none() || self.face_w.is_none() {
            0.0
        } else {
            o
        }
    }

    /// The wall at a point of the triangle `i0`, the first of its three
    /// vertices: its windows, how far along its face the point is and the
    /// face's width there. Both change in a straight line across the face, a
    /// taper's width too, so they are read off the triangle's corners.
    pub fn wall(&self, w: &Windows, i0: usize, p: V3, n: V3) -> Wall {
        let o = self.openings_at(i0);
        let (Some(face_u), Some(face_w)) = (self.face_u, self.face_w) else {
            return NO_WALL;
        };
        if o == 0.0 {
            return NO_WALL;
        }
        let a = V3::at(self.pos, i0);
        let b = V3::at(self.pos, i0 + 1);
        let c = V3::at(self.pos, i0 + 2);
        // A point a little off the triangle, as a sample for a normal is,
        // reads the same straight-line values carried on past its edge.
        let at = |q: V3, attr: &[f32]| {
            let k = barycoord(q, a, b, c);
            attr[i0] as f64 * k.x + attr[i0 + 1] as f64 * k.y + attr[i0 + 2] as f64 * k.z
        };
        // A taper's width is read once a storey, at its head, straight up the
        // face from the point, so every window in a storey shares one layout.
        let up = V3::new(-n.x * n.y, 1.0 - n.y * n.y, -n.z * n.y);
        let storey_head = ((p.y / w.storey).floor() + 1.0) * w.storey;
        let head = p.add_scaled(
            up,
            if up.y > 0.0 {
                (storey_head - p.y) / up.y
            } else {
                0.0
            },
        );
        Wall {
            openings: o,
            u: at(head, face_u),
            w: at(head, face_w),
            top: match self.face_rise {
                Some(r) => p.y + at(p, r),
                None => f64::INFINITY,
            },
        }
    }
}

/// How far `x` is from the nearest multiple of `period`.
fn near(x: f64, period: f64) -> f64 {
    let f = x - period * (x / period).floor();
    jmin(f, period - f)
}

/// 1 between `lo` and `hi`, blended over a texel `px` wide at each edge.
fn band(x: f64, lo: f64, hi: f64, px: f64) -> f64 {
    smoothstep(lo - px / 2.0, lo + px / 2.0, x)
        * (1.0 - smoothstep(hi - px / 2.0, hi + px / 2.0, x))
}

/// How many whole bays of `module` fit across a face `width` wide, inside a
/// `margin` at each end, and where the first starts, so they are centred. A
/// face too narrow for one bay still takes one if it is at least `least` wide
/// inside its margins.
fn bays(width: f64, module: f64, margin: f64, least: f64) -> (f64, f64) {
    let room = width - 2.0 * margin;
    let mut count = jmax(0.0, (room / module).floor());
    if count == 0.0 && room >= least {
        count = 1.0;
    }
    (count, (width - count * module) / 2.0)
}

/// How much brighter a wall is drawn between its windows, so a wall with
/// windows is on average the colour it would be without them.
fn lift(w: &Windows, cover: f64) -> f64 {
    (1.0 - cover * w.window_shade) / (1.0 - cover)
}

/// 1 on a window's mullion or transom, from how far a point is across from
/// the one and up from the other, in elmos.
fn glazing_bars(w: &Windows, across: f64, up: f64, px: f64) -> f64 {
    let half = w.windows.bars.width / 2.0;
    1.0 - smoothstep(
        half - px / 2.0,
        half + px / 2.0,
        jmin(across.abs(), up.abs()),
    )
}

/// Whether a wall with `openings` windows, of material `kind` and facing
/// `n`, has windows at all: it must lean back less than a window may and be a
/// kind that takes them. Where it does, `facade_at` answers for every point.
pub fn applies(w: &Windows, kind: f64, openings: f64, n: V3) -> bool {
    let k = round(kind);
    let lean = if k == 3.0 {
        w.glass_lean
    } else {
        w.window_lean
    };
    let kinded = k == 1.0 || k == 3.0 || k == 5.0 || k == 6.0 || k == 8.0;
    !(openings < 0.5 || n.y.abs() >= lean || !kinded)
}

/// A town wall with windows at a point, measured in elmos along its face and
/// up from the ground, or `None` where a wall has none or is not upright.
/// Windows come in whole bays centred on the face, so none is cut at a
/// corner, and a face too narrow for a window has none. Every shade averages
/// to about 1 over a storey, so a wall reads its own colour from far off, and
/// fades to 1 where a texel is too coarse to draw it.
pub fn facade_at(
    w: &Windows,
    kind: f64,
    wall: &Wall,
    p: V3,
    n: V3,
    step: f64,
) -> Option<FacadeHit> {
    if !applies(w, kind, wall.openings, n) {
        return None;
    }
    let k = round(kind);
    let ws = &w.windows;
    let a = wall.u / w.elmo;
    let wd = wall.w / w.elmo;
    let e = p.y / w.elmo;
    let px = step / w.elmo;
    let se = w.storey_elmos;
    let storey = (e / se).floor();
    let y = e - storey * se;
    let face = round(v8math::atan2(n.z, n.x) / (std::f64::consts::PI / 4.0));
    let j = ws.joint;
    // 1 on a line `width` wide at each multiple of `period`.
    let line = |x: f64, period: f64, width: f64| {
        1.0 - smoothstep(
            width / 2.0 - px / 2.0,
            width / 2.0 + px / 2.0,
            near(x, period),
        )
    };
    // 1 where `x` is within a run of `count` bays from 0.
    let within = |x: f64, count: f64, module: f64| band(x, 0.0, count * module, px);
    let fade_over = |cell: f64| clamp01(1.0 - (1.6 * px) / cell);
    // A storey's floor line, drawn on any wall.
    let floor = line(e, se, j);
    // A storey whose window heads its face's top would cut takes none.
    let capped = storey * se + se - ws.storefront.head > wall.top / w.elmo + 0.01;
    // A wall with no windows, as on a fin or a bridge, still shows its
    // storeys, as does a face no window fits.
    let plain = wall.openings > 2.5 || capped || wd <= 0.0;
    let pn = &ws.punched;
    let punched = bays(wd, pn.panel[0], 0.0, pn.w + 2.0 * pn.margin);
    // Concrete too narrow for a punched window takes a ribbon instead.
    let ribbon =
        !plain && (k == 6.0 || wall.openings > 1.5 || ((k == 5.0 || k == 8.0) && punched.0 == 0.0));
    let mut shade: f64;
    let proud: f64;
    let mut win = 0.0;
    let col: f64;
    let fade: f64;
    // The foot and head of a window, in elmos up its storey.
    let lo: f64;
    let hi: f64;
    if storey == 0.0 && !plain {
        // Glazing between a solid pier at each corner, mullions on a grid.
        let s = &ws.storefront;
        let bay = bays(wd, s.mullion, s.pier, s.mullion);
        let x = a - bay.1;
        col = (x / s.mullion).floor();
        win = within(x, bay.0, s.mullion)
            * band(y, s.plinth, se - s.head, px)
            * (1.0 - line(x, s.mullion, j));
        let plinth = 1.0 - smoothstep(s.plinth - px / 2.0, s.plinth + px / 2.0, y);
        shade = mix(1.0 - 0.2 * plinth, w.window_shade, win);
        proud = -w.recess_depth * win;
        fade = fade_over(s.mullion);
        lo = s.plinth;
        hi = se - s.head;
    } else if k == 3.0 {
        let [pw, ph] = ws.glass.pane;
        let bay = bays(wd, pw, 0.0, pw);
        let x = a - bay.1;
        // Rows counted from the spandrel's foot, `phase` under the floor line.
        let phase = ws.glass.phase;
        let yr = (y + phase) % se;
        let row = (yr / ph).floor();
        col = (x / pw).floor();
        // The panes' frames, and the strip beyond the last whole pane at each end.
        let frame = jmax(
            1.0 - smoothstep(
                0.5 - px / 2.0,
                0.5 + px / 2.0,
                jmin(near(x, pw), near(yr, ph)),
            ),
            1.0 - within(x, bay.0, pw),
        );
        if row < ws.glass.spandrel || capped {
            shade = w.spandrel_shade * (1.0 - 0.4 * frame);
        } else {
            win = 1.0 - frame;
            shade = w.glass_lift
                * (0.78 + 0.44 * hash2(col, ((e + phase) / ph).floor()))
                * (1.0 - 0.4 * frame);
        }
        proud = w.seam_depth * frame;
        fade = fade_over(pw);
        lo = ws.glass.spandrel * ph - phase;
        hi = ws.glass.rows * ph - phase;
    } else if k == 1.0 {
        let b = &ws.brick;
        let bay = if plain {
            (0.0, 0.0)
        } else {
            bays(wd, b.bay, 0.0, b.bay)
        };
        let x = a - bay.1;
        col = (x / b.bay).floor();
        let at = x - col * b.bay;
        let x0 = (b.bay - b.w) / 2.0;
        let top = b.sill + b.h;
        let open = within(x, bay.0, b.bay);
        win = open
            * band(at, x0, x0 + b.w, px)
            * band(y, b.sill, top, px)
            * (1.0
                - glazing_bars(
                    w,
                    at - x0 - b.w / 2.0,
                    y - b.sill - b.h * ws.bars.transom,
                    px,
                ));
        let lintel =
            open * band(at, x0 - 2.0, x0 + b.w + 2.0, px) * band(y, top, top + b.lintel, px);
        let sill = open
            * band(at, x0 - 1.0, x0 + b.w + 1.0, px)
            * band(y, b.sill - b.sill_band, b.sill, px);
        let course = 1.0 - smoothstep(b.floor_course - px / 2.0, b.floor_course + px / 2.0, y);
        let [bw, bh] = b.course;
        let by = e / bh;
        let bx = a / bw + 0.5 * ((((by.floor()) % 2.0) + 2.0) % 2.0);
        let brick = mix(
            1.0,
            0.86 + 0.28 * hash2(bx.floor(), by.floor()),
            fade_over(bh),
        );
        let wall_shade = brick * (1.0 + 0.18 * lintel + 0.12 * sill - 0.15 * course);
        shade = mix(
            (if bay.0 > 0.0 {
                lift(w, w.cover.brick)
            } else {
                1.0
            }) * wall_shade,
            w.window_shade,
            win,
        );
        proud = -w.recess_depth * win + 0.5 * w.seam_depth * jmax(lintel, sill);
        fade = fade_over(b.w);
        lo = b.sill;
        hi = top;
    } else if ribbon || k == 6.0 {
        // A ribbon of glass over each spandrel, corner to corner, the spandrel fluted on ribs.
        let r = &ws.ribbon;
        let f = &ws.flute;
        let bay = bays(wd, r.mullion, 0.0, r.mullion);
        let x = a - bay.1;
        col = (x / r.mullion).floor();
        let glass = if plain {
            0.0
        } else {
            band(y, r.sill, r.sill + r.h, px)
        };
        // A frame at each end of the face too.
        let ends = 1.0 - smoothstep(j / 2.0 - px / 2.0, j / 2.0 + px / 2.0, jmin(a, wd - a));
        // Glass only across whole bays, so none is cut short at a face's end.
        win = glass * within(x, bay.0, r.mullion) * (1.0 - jmax(line(x, r.mullion, j), ends));
        let mut spandrel = 1.0;
        let mut groove = 0.0;
        if k == 6.0 {
            groove = line(x, f.period, f.groove) * fade_over(f.period);
            spandrel = (1.0 - 0.25 * groove) / (1.0 - (0.25 * f.groove) / f.period);
        }
        shade = mix(
            (if plain { 1.0 } else { lift(w, w.cover.ribbon) }) * spandrel,
            w.window_shade,
            win,
        );
        proud = -w.recess_depth * win - w.groove_depth * groove * (1.0 - glass);
        fade = fade_over(r.h);
        lo = r.sill;
        hi = r.sill + r.h;
    } else {
        let panel_w = pn.panel[0];
        // A plain wall keeps the panels and loses their windows.
        let bay = if plain {
            bays(wd, panel_w, 0.0, panel_w)
        } else {
            punched
        };
        let x = a - bay.1;
        col = (x / panel_w).floor();
        let at = x - col * panel_w;
        let x0 = (panel_w - pn.w) / 2.0;
        let open = within(x, bay.0, panel_w);
        win = if plain {
            0.0
        } else {
            open * band(at, x0, x0 + pn.w, px)
                * band(y, pn.sill, pn.sill + pn.h, px)
                * (1.0
                    - glazing_bars(
                        w,
                        at - x0 - pn.w / 2.0,
                        y - pn.sill - pn.h * ws.bars.transom,
                        px,
                    ))
        };
        // The head's shadow along the top of the window.
        let head = band(y, pn.sill + pn.h - j, pn.sill + pn.h, px);
        let joint = jmax(open * line(x, panel_w, j), floor);
        shade = mix(
            (if bay.0 > 0.0 && !plain {
                lift(w, w.cover.punched)
            } else {
                1.0
            }) * (1.0 - 0.16 * joint),
            w.window_shade * (1.0 - 0.35 * head),
            win,
        );
        proud = -w.recess_depth * win - w.seam_depth * joint * (1.0 - win);
        fade = fade_over(pn.w);
        lo = pn.sill;
        hi = pn.sill + pn.h;
    }
    // No two windows quite alike: each its own shade, lighter towards its
    // head where it shows more sky, and a quarter with a blind part drawn.
    let mut glow = 1.0;
    if win > 0.0 {
        let t = clamp01((y - lo) / (hi - lo));
        let own = hash3(col, storey, face + 2.3);
        shade *= mix(1.0, (0.8 + 0.4 * own) * (0.85 + 0.3 * t), win);
        let drawn = hash3(col, storey, face + 7.1);
        let reach = 0.25 + 2.0 * drawn;
        let d = px / (hi - lo) / 2.0;
        let blind = if drawn < 0.25 {
            smoothstep(1.0 - reach - d, 1.0 - reach + d, t)
        } else {
            0.0
        };
        shade = mix(shade, w.blind_shade, win * blind);
        glow =
            (0.65 + 0.35 * hash3(col, storey, face + 4.4)) * (0.8 + 0.2 * t) * (1.0 - 0.5 * blind);
    }
    Some(FacadeHit {
        glow,
        shade: mix(1.0, shade, fade),
        relief: proud * fade,
        window: win * fade,
        storefront: storey == 0.0 && !plain,
        storey,
        col,
        face,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bays_are_centred_and_a_narrow_face_takes_one_if_it_fits() {
        // 60 wide takes two 24 bays, 6 spare each side.
        assert_eq!(bays(60.0, 24.0, 0.0, 24.0), (2.0, 6.0));
        // 20 wide is too narrow for a bay of 24 but fits one if `least` is 16.
        assert_eq!(bays(20.0, 24.0, 0.0, 16.0), (1.0, -2.0));
        assert_eq!(bays(20.0, 24.0, 0.0, 24.0).0, 0.0);
        // Margins come off both ends.
        assert_eq!(bays(60.0, 24.0, 8.0, 24.0).0, 1.0);
    }

    #[test]
    fn barycoord_gives_the_corners_their_own_weight() {
        let (a, b, c) = (
            V3::new(0.0, 0.0, 0.0),
            V3::new(2.0, 0.0, 0.0),
            V3::new(0.0, 2.0, 0.0),
        );
        assert_eq!(barycoord(a, a, b, c), V3::new(1.0, 0.0, 0.0));
        assert_eq!(barycoord(b, a, b, c), V3::new(0.0, 1.0, 0.0));
        assert_eq!(barycoord(c, a, b, c), V3::new(0.0, 0.0, 1.0));
        // A triangle with no area has no weights.
        assert_eq!(barycoord(a, a, a, a), V3::new(0.0, 0.0, 0.0));
    }
}
