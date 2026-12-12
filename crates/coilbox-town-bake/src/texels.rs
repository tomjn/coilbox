//! The CPU half of a model's texture bake, in parallel across texels: which
//! triangle covers each texel, the pattern, wear, weather and corner light
//! of a shape, its normal map, and each colourway's texture. Ports of
//! `rasterise`, `bakeShape`, `bakeNormals`, `paint`, `windowEmission` and
//! the chart padding in `townkit.ts`, which compute in doubles and store
//! floats exactly where those do.

use crate::bakemath::{clamp01, jmax, jmin, mix, noise3, round, sign, smoothstep, V3};
use crate::pattern::{material, scuff, Patterns, WINDOW_GLOW, WINDOW_POWER};
use crate::v8math;
use crate::window::{WallAttributes, NO_WALL};
use rayon::prelude::*;
use std::collections::HashMap;

/// Empty texels grown into round each chart, as `PAD` in `townkit.ts`.
const PAD: usize = 2;
/// Faces meeting at more than this angle form a corner: 60 degrees, so an octagon's 45 degree facets do not.
fn corner_cos() -> f64 {
    v8math::cos(std::f64::consts::PI / 3.0)
}
/// How far grime climbs up a wall from the ground, in world units.
const WALL_FOOT: f64 = 0.04;
/// How far a rain streak runs below the ledge it falls from, in world units.
const STREAK_LENGTH: f64 = 0.12;
/// The colour grime multiplies a surface by, at full strength.
const GRIME: [f64; 3] = [0.52, 0.47, 0.41];
/// How far an outside corner's normal leans over its edge, 0 to 1, where 1 is halfway to the next face.
const BEVEL_STRENGTH: f64 = 0.7;

/// How hard weather marks a model, 0 for none.
#[derive(serde::Deserialize, Debug, Clone, Copy)]
pub struct WeatherLevels {
    pub grime: f64,
    pub streak: f64,
    pub bleach: f64,
    pub scuff: f64,
}

/// A model's atlas: its size, its texel coordinates per vertex and how many
/// texels a world unit takes.
pub struct Atlas<'a> {
    pub w: usize,
    pub h: usize,
    pub uv: &'a [f32],
    pub density: f64,
}

/// The per vertex attributes of a shape's lead colourway.
pub struct Geometry<'a> {
    pub pos: &'a [f32],
    pub nor: &'a [f32],
    pub kind: &'a [f32],
    pub walls: WallAttributes<'a>,
}

impl Geometry<'_> {
    /// Whether the model has open town walls with windows, the only models
    /// that run `window.rs`.
    pub fn has_windows(&self, outpost: bool) -> bool {
        !outpost
            && self
                .walls
                .openings
                .is_some_and(|o| o.iter().any(|&x| x as f64 >= 0.5))
    }
}

/// Which triangle holds each texel, as `rasterise` leaves it: the first
/// vertex of the last triangle to claim the texel or -1, and a coverage map
/// of 255 where a triangle holds the texel's centre and 254 where one only
/// reaches within half a texel of it.
pub struct Claims {
    pub tri: Vec<i32>,
    pub cover: Vec<u8>,
    /// The first vertex of the last triangle to claim the texel that takes
    /// weather, or -1. `bakeShape` leaves a texel's grime and bleach as that
    /// triangle's visit set them, even when a triangle that does not take
    /// weather claims the texel after it.
    pub weather: Vec<i32>,
}

/// Which triangle claims each texel, as `rasterise` decides it, given which
/// triangles are `shaded`.
pub fn claim(a: &Atlas, shaded: &[bool]) -> Claims {
    let mut cover = vec![0u8; a.w * a.h];
    let mut tri = vec![-1i32; a.w * a.h];
    let mut weather = vec![-1i32; a.w * a.h];
    let uv = a.uv;
    for (t, &takes_weather) in shaded.iter().enumerate().take(uv.len() / 6) {
        let i0 = t * 3;
        let (ax, ay) = (uv[i0 * 2] as f64, uv[i0 * 2 + 1] as f64);
        let (bx, by) = (uv[i0 * 2 + 2] as f64, uv[i0 * 2 + 3] as f64);
        let (cx, cy) = (uv[i0 * 2 + 4] as f64, uv[i0 * 2 + 5] as f64);
        let area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if area.abs() < 1e-9 {
            continue;
        }
        // Cover every texel the triangle touches, reaching half a texel past
        // its edges so no texel inside a chart is left empty.
        let x0 = jmax(0.0, (jmin(jmin(ax, bx), cx) - 1.0).floor()) as usize;
        let x1 = jmin((a.w - 1) as f64, (jmax(jmax(ax, bx), cx) + 1.0).ceil()) as usize;
        let y0 = jmax(0.0, (jmin(jmin(ay, by), cy) - 1.0).floor()) as usize;
        let y1 = jmin((a.h - 1) as f64, (jmax(jmax(ay, by), cy) + 1.0).ceil()) as usize;
        let tol = 0.75 / area.abs().sqrt();
        for y in y0..=y1 {
            for x in x0..=x1 {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let w1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
                let w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
                let w0 = 1.0 - w1 - w2;
                if w0 < -tol || w1 < -tol || w2 < -tol {
                    continue;
                }
                let at = y * a.w + x;
                let inside = w0 >= 0.0 && w1 >= 0.0 && w2 >= 0.0;
                if cover[at] == 255 || (!inside && cover[at] > 0) {
                    continue;
                }
                cover[at] = if inside { 255 } else { 254 };
                tri[at] = i0 as i32;
                if takes_weather {
                    weather[at] = i0 as i32;
                }
            }
        }
    }
    Claims {
        tri,
        cover,
        weather,
    }
}

/// Which triangles take light, AO and weather: everything but lamps, and glass
/// only where it is clad in metal rather than glazed. It depends on the
/// triangle's first vertex alone, not on the point.
pub fn shaded_triangles(g: &Geometry, pat: &Patterns, outpost: bool) -> Vec<bool> {
    let windows = g.has_windows(outpost);
    (0..g.pos.len() / 9)
        .map(|t| {
            let i0 = t * 3;
            let n = V3::at(g.nor, i0).normalize();
            let kind = g.kind[i0] as f64;
            let openings = if windows {
                g.walls.openings_at(i0)
            } else {
                0.0
            };
            let facade = pat.has_facade(kind, openings, n, outpost);
            let cladding = pat.clad(kind, n, outpost) && !facade;
            kind >= 0.0 && (round(kind) != 3.0 || cladding)
        })
        .collect()
}

/// A texel's place on its triangle: the barycentric weights, the point and
/// how the triangle's corners map into the atlas.
struct Place {
    uv: [f64; 6],
    area: f64,
    corners: [V3; 3],
}

impl Place {
    fn new(g: &Geometry, a: &Atlas, i0: usize) -> Place {
        let u = &a.uv[i0 * 2..i0 * 2 + 6];
        let uv = [u[0], u[1], u[2], u[3], u[4], u[5]].map(|x| x as f64);
        let area = (uv[2] - uv[0]) * (uv[5] - uv[1]) - (uv[4] - uv[0]) * (uv[3] - uv[1]);
        Place {
            uv,
            area,
            corners: [0, 1, 2].map(|k| V3::at(g.pos, i0 + k)),
        }
    }

    /// The weights of the texel at `(x, y)` on the plane of the triangle,
    /// not yet clamped: the second and third, then the first.
    fn raw(&self, x: f64, y: f64) -> (f64, f64) {
        let [ax, ay, bx, by, cx, cy] = self.uv;
        let w1 = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / self.area;
        let w2 = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / self.area;
        (w1, w2)
    }

    /// The weights and the point `rasterise` hands its visitor for the texel
    /// at column `x`, row `y`.
    fn texel(&self, x: usize, y: usize) -> ([f64; 3], V3) {
        let (w1, w2) = self.raw(x as f64 + 0.5, y as f64 + 0.5);
        let w0 = 1.0 - w1 - w2;
        let (w0, w1, w2) = (jmax(0.0, w0), jmax(0.0, w1), jmax(0.0, w2));
        let sum = w0 + w1 + w2;
        let w = [w0 / sum, w1 / sum, w2 / sum];
        let p = V3::default()
            .add_scaled(self.corners[0], w[0])
            .add_scaled(self.corners[1], w[1])
            .add_scaled(self.corners[2], w[2]);
        (w, p)
    }

    /// The point on the triangle's plane at atlas position `(x, y)`.
    fn point_at(&self, x: f64, y: f64) -> V3 {
        let (w1, w2) = self.raw(x, y);
        self.corners[0]
            .scale(1.0 - w1 - w2)
            .add_scaled(self.corners[1], w1)
            .add_scaled(self.corners[2], w2)
    }
}

fn dist_to_segment(p: V3, a: V3, b: V3) -> f64 {
    let (abx, aby, abz) = (b.x - a.x, b.y - a.y, b.z - a.z);
    let len = abx * abx + aby * aby + abz * abz;
    let t = if len > 0.0 {
        clamp01(((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len)
    } else {
        0.0
    };
    v8math::hypot(&[
        p.x - a.x - abx * t,
        p.y - a.y - aby * t,
        p.z - a.z - abz * t,
    ])
}

/// An edge's two ends, as positions rounded to 1e-5.
type EdgeKey = ([i64; 3], [i64; 3]);

/// Per triangle corner k, whether the edge from vertex k to vertex k + 1 is an
/// outside corner: shared with a triangle facing more than 60 degrees away
/// whose far vertex lies behind this triangle's plane.
pub fn convex_edges(pos: &[f32]) -> Vec<u8> {
    let n = pos.len() / 3;
    let tris = n / 3;
    let mut out = vec![0u8; n];
    let key =
        |i: usize| -> [i64; 3] { [0, 1, 2].map(|c| round(pos[i * 3 + c] as f64 * 1e5) as i64) };
    let normals: Vec<V3> = (0..tris)
        .map(|t| {
            let v0 = V3::at(pos, t * 3);
            V3::at(pos, t * 3 + 1)
                .sub(v0)
                .cross(V3::at(pos, t * 3 + 2).sub(v0))
                .normalize()
        })
        .collect();
    // The first two vertex indices each edge was met at, and how many met it.
    let mut edges: HashMap<EdgeKey, ([usize; 2], usize)> = HashMap::new();
    for t in 0..tris {
        for k in 0..3 {
            let a = key(t * 3 + k);
            let b = key(t * 3 + (k + 1) % 3);
            let ek = if a < b { (a, b) } else { (b, a) };
            let e = edges.entry(ek).or_insert(([0, 0], 0));
            if e.1 < 2 {
                e.0[e.1] = t * 3 + k;
            }
            e.1 += 1;
        }
    }
    let cos = corner_cos();
    for ([i, j], count) in edges.into_values() {
        if count != 2 {
            continue;
        }
        let (ti, tj) = (i / 3, j / 3);
        if normals[ti].dot(normals[tj]) > cos {
            continue;
        }
        // The far vertex of tj, against ti's plane.
        let far = V3::at(pos, tj * 3 + ((j % 3) + 2) % 3);
        let on = V3::at(pos, i);
        if far.sub(on).dot(normals[ti]) < 0.0 {
            out[i] = 1;
            out[j] = 1;
        }
    }
    out
}

/// What a shape's bake works out for each texel that does not depend on
/// colour. Colourways that differ only in colour share one.
#[derive(Clone, Copy)]
pub struct Texel {
    /// The covering triangle's first vertex, or -1 for none.
    pub tri: i32,
    /// The barycentric weights.
    pub w: [f32; 3],
    /// The pattern's shade, the wear toward primer, the AO light and the corner light.
    pub shade: f32,
    pub worn: f32,
    pub lit: f32,
    pub edge: f32,
    /// How lit a window is, 0 to 1.
    pub window: f32,
    /// The grime and the lightening weather leaves, 0 to 1.
    pub grime: f32,
    pub bleach: f32,
    /// Whether the texel's centre is inside the triangle.
    pub inside: bool,
    /// True on lamps and glass, which no light is baked onto.
    pub plain: bool,
}

const EMPTY: Texel = Texel {
    tri: -1,
    w: [0.0; 3],
    shade: 0.0,
    worn: 0.0,
    lit: 0.0,
    edge: 0.0,
    window: 0.0,
    grime: 0.0,
    bleach: 0.0,
    inside: false,
    plain: false,
};

pub struct ShapeBake {
    pub texels: Vec<Texel>,
    /// The second texture, RGBA, padded like the colour.
    pub pbr: Vec<[u8; 4]>,
}

/// What `bake_shape` reads besides the geometry.
pub struct ShapeSettings<'a> {
    pub outpost: bool,
    /// Pattern samples per texel along each side, averaged.
    pub samples: f64,
    pub edge_strength: f64,
    pub edge_width: f64,
    pub ao_strength: f64,
    pub ground: f64,
    pub levels: WeatherLevels,
    /// What the GPU traced: AO, the open sky above, and how far up the nearest
    /// thing over each texel is, or -1 for nothing.
    pub ao: &'a [f32],
    pub sky: &'a [f32],
    pub over: &'a [f32],
}

/// Grow each chart into its padding by copying the neighbours' RGB, choosing by alpha.
fn pad_alpha_image(w: usize, h: usize, img: &mut [[u8; 4]], pad_alpha: u8) {
    for _ in 0..PAD {
        let prev = img.to_vec();
        img.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            for (x, px) in row.iter_mut().enumerate() {
                if prev[y * w + x][3] > 0 {
                    continue;
                }
                if let Some(q) = neighbour(w, h, x, y, |q| prev[q][3] > 0) {
                    *px = [prev[q][0], prev[q][1], prev[q][2], pad_alpha];
                }
            }
        });
    }
}

/// The first of the four neighbours of `(x, y)`, right then left then below
/// then above, that `covered` accepts.
fn neighbour(
    w: usize,
    h: usize,
    x: usize,
    y: usize,
    covered: impl Fn(usize) -> bool,
) -> Option<usize> {
    [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)]
        .iter()
        .find_map(|&(dx, dy)| {
            let (nx, ny) = (x as i64 + dx, y as i64 + dy);
            if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                return None;
            }
            let q = ny as usize * w + nx as usize;
            covered(q).then_some(q)
        })
}

/// Grow each chart into its padding, copying the second texture's texels by
/// the coverage `cover` and marking what it fills as padding.
fn pad_by_cover(w: usize, h: usize, cover: &mut [u8], data: &mut [[u8; 4]]) {
    for _ in 0..PAD {
        let prev_cover = cover.to_vec();
        let prev = data.to_vec();
        cover
            .par_chunks_mut(w)
            .zip(data.par_chunks_mut(w))
            .enumerate()
            .for_each(|(y, (crow, drow))| {
                for x in 0..w {
                    if prev_cover[y * w + x] > 0 {
                        continue;
                    }
                    if let Some(q) = neighbour(w, h, x, y, |q| prev_cover[q] > 0) {
                        drow[x] = prev[q];
                        crow[x] = 253;
                    }
                }
            });
    }
}

/// The sky's exposure of a shaded texel, and the grime and bleaching weather
/// leaves on it, for the point `p` of a surface facing `n` with `open` AO.
fn weather_at(s: &ShapeSettings, t: usize, p: V3, n: V3, kind: f64, open: f64) -> (f64, f32, f32) {
    let lv = &s.levels;
    // A roof sees the whole sky above, a wall half of it, an underside none.
    let exposure = clamp01(s.sky[t] as f64 / jmax(0.05, 0.5 + 0.5 * n.y));
    let on_wall = n.y.abs() < 0.3;
    let corner = smoothstep(0.75, 0.35, open);
    let foot = if on_wall {
        1.0 - smoothstep(0.0, WALL_FOOT, p.y - s.ground)
    } else {
        0.0
    };
    let mut streak = 0.0;
    let over = s.over[t] as f64;
    if on_wall && over > 0.0 {
        let along = if n.x.abs() > n.z.abs() { p.z } else { p.x };
        let lines = smoothstep(0.45, 0.75, noise3(along * 60.0, p.y * 2.0, kind));
        streak = v8math::exp(-over / STREAK_LENGTH) * lines;
    }
    let grime = clamp01(
        lv.grime * jmax(jmax(corner * 0.8, (1.0 - exposure) * 0.6), foot) + lv.streak * streak,
    ) as f32;
    let bleach =
        (lv.bleach * smoothstep(0.55, 1.0, exposure) * (if n.y > 0.5 { 1.0 } else { 0.5 })) as f32;
    (exposure, grime, bleach)
}

/// The colour-free half of a texture bake: the pattern, wear, AO, weather,
/// window light and corner light at every texel the model's triangles
/// cover, and the second texture. Given the AO the GPU traced, colours are
/// darkened by it at `ao_strength`, except on lamps and glass.
pub fn bake_shape(
    g: &Geometry,
    a: &Atlas,
    claims: &Claims,
    convex: &[u8],
    pat: &Patterns,
    s: &ShapeSettings,
) -> ShapeBake {
    let (w, h) = (a.w, a.h);
    let step = 1.0 / a.density;
    let width = s.edge_width / a.density;
    let outpost = s.outpost;
    let windows = g.has_windows(outpost);
    let mut texels = vec![EMPTY; w * h];
    let mut pbr = vec![[0u8; 4]; w * h];
    texels
        .par_chunks_mut(w)
        .zip(pbr.par_chunks_mut(w))
        .enumerate()
        .for_each(|(y, (trow, prow))| {
            let mut place: Option<(usize, Place)> = None;
            for x in 0..w {
                let t = y * w + x;
                let tri = claims.tri[t];
                if tri < 0 {
                    continue;
                }
                let i0 = tri as usize;
                if place.as_ref().is_none_or(|(i, _)| *i != i0) {
                    place = Some((i0, Place::new(g, a, i0)));
                }
                let place = &place.as_ref().expect("set above").1;
                let (wt, p) = place.texel(x, y);
                let inside = claims.cover[t] == 255;
                let n = V3::at(g.nor, i0).normalize();
                let kind = g.kind[i0] as f64;
                let wall_at = |at: V3| {
                    if windows {
                        g.walls.wall(&pat.win, i0, at, n)
                    } else {
                        NO_WALL
                    }
                };
                let wall = wall_at(p);
                let mut sh = 0.0;
                if s.samples == 1.0 {
                    sh = pat.pattern(kind, &wall, p, n, step, outpost);
                } else {
                    // Average the pattern over a grid in the texel, each sample reading it at its own finer step.
                    let mut j = 0.0;
                    while j < s.samples {
                        let mut i = 0.0;
                        while i < s.samples {
                            let at = place.point_at(
                                x as f64 + (i + 0.5) / s.samples,
                                y as f64 + (j + 0.5) / s.samples,
                            );
                            sh += pat.pattern(kind, &wall_at(at), at, n, step / s.samples, outpost);
                            i += 1.0;
                        }
                        j += 1.0;
                    }
                    sh /= s.samples * s.samples;
                }
                // Sloped town glass is clad in metal, unless it keeps its panes as an atrium's slope does.
                let facade = pat.window_at(kind, &wall, p, n, step, outpost);
                let cladding = pat.clad(kind, n, outpost) && facade.is_none();
                let shaded = kind >= 0.0 && (round(kind) != 3.0 || cladding);
                let open = if shaded { s.ao[t] as f64 } else { 1.0 };
                let mut exposure = 0.0;
                let mut grime = 0.0f32;
                let mut bleach = 0.0f32;
                if shaded {
                    (exposure, grime, bleach) = weather_at(s, t, p, n, kind, open);
                } else if claims.weather[t] >= 0 {
                    // A texel keeps the weather an earlier triangle's visit gave it.
                    let earlier = claims.weather[t] as usize;
                    let (_, p) = Place::new(g, a, earlier).texel(x, y);
                    let n = V3::at(g.nor, earlier).normalize();
                    let kind = g.kind[earlier] as f64;
                    (_, grime, bleach) = weather_at(s, t, p, n, kind, s.ao[t] as f64);
                }
                let worn = scuff(kind, p, step, exposure, s.levels.scuff);
                // A catch-light along outside corners, fading over `edge_width` texels.
                let mut edge = 0.0;
                if shaded {
                    for k in 0..3 {
                        if convex[i0 + k] == 0 {
                            continue;
                        }
                        let ea = V3::at(g.pos, i0 + k);
                        let eb = V3::at(g.pos, i0 + (k + 1) % 3);
                        edge = jmax(
                            edge,
                            1.0 - smoothstep(0.0, width, dist_to_segment(p, ea, eb)),
                        );
                    }
                }
                // A box standing on a roof has an outside corner at its foot, but the roof hides it: AO tells the two apart.
                edge *= smoothstep(0.6, 0.85, open);
                let window = pat.window_lit(kind, &wall, p, n, step, outpost) as f32;
                trow[x] = Texel {
                    tri,
                    w: [wt[0] as f32, wt[1] as f32, wt[2] as f32],
                    shade: sh as f32,
                    worn: worn as f32,
                    lit: mix(1.0, open, s.ao_strength) as f32,
                    edge: (s.edge_strength * edge) as f32,
                    window,
                    grime,
                    bleach,
                    inside,
                    plain: !shaded,
                };
                let glazed = facade.is_some_and(|f| f.window > 0.5);
                let mut m = material(kind, worn, window as f64, cladding, glazed);
                if shaded {
                    // Occluded corners are rougher and less metallic, so they do not catch reflections the AO has darkened.
                    let hidden = (1.0 - open) * s.ao_strength;
                    m[1] = round(m[1] * (1.0 - hidden));
                    m[2] = round(mix(m[2], 255.0, hidden));
                }
                prow[x] = [m[0] as u8, m[1] as u8, m[2] as u8, m[3] as u8];
            }
        });
    // The padding grows by coverage alone, so it is chosen as `paint` will choose it.
    let mut cover = claims.cover.clone();
    pad_by_cover(w, h, &mut cover, &mut pbr);
    ShapeBake { texels, pbr }
}

/// The light lit windows give off, RGB per texel, for the GPU bake to spill
/// onto nearby surfaces, or none if no window is lit.
pub fn window_emission(shape: &ShapeBake) -> Option<Vec<f32>> {
    if !shape.texels.iter().any(|t| t.window > 0.0) {
        return None;
    }
    let mut out = vec![0.0f32; shape.texels.len() * 3];
    out.par_chunks_mut(3)
        .zip(shape.texels.par_iter())
        .for_each(|(o, t)| {
            for c in 0..3 {
                o[c] = (t.window as f64 * WINDOW_GLOW[c] * WINDOW_POWER) as f32;
            }
        });
    Some(out)
}

/// What a colourway's paint reads besides the shape.
pub struct Light<'a> {
    pub sky: &'a [f32],
    pub lamp: &'a [f32],
}

/// A colourway's texture, RGBA, from its shape's bake and its per vertex
/// colours. Its sky light with bounce stands in for the AO, and its lamp
/// light is added.
pub fn paint(
    w: usize,
    h: usize,
    shape: &ShapeBake,
    colours: &[f32],
    light: &Light,
    ao_strength: f64,
) -> Vec<[u8; 4]> {
    const PRIMER: [f64; 3] = [0.16, 0.11, 0.08];
    let mut img = vec![[0u8; 4]; w * h];
    img.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        for (x, px) in row.iter_mut().enumerate() {
            let t = y * w + x;
            let s = &shape.texels[t];
            if s.tri < 0 {
                continue;
            }
            let i0 = s.tri as usize;
            for c in 0..3 {
                let base = colours[i0 * 3 + c] as f64 * s.w[0] as f64
                    + colours[(i0 + 1) * 3 + c] as f64 * s.w[1] as f64
                    + colours[(i0 + 2) * 3 + c] as f64 * s.w[2] as f64;
                let albedo = mix(base * s.shade as f64, PRIMER[c], s.worn as f64);
                let mut tone = albedo * mix(1.0, GRIME[c], s.grime as f64);
                tone = mix(tone, jmin(1.0, tone * 0.85 + 0.12), s.bleach as f64);
                if s.plain {
                    tone *= s.lit as f64;
                } else {
                    tone = tone * mix(1.0, light.sky[t * 3 + c] as f64, ao_strength)
                        + albedo * light.lamp[t * 3 + c] as f64;
                }
                px[c] = to_srgb(mix(
                    mix(tone, jmin(1.0, tone * 1.6 + 0.08), s.edge as f64),
                    WINDOW_GLOW[c],
                    s.window as f64,
                ));
            }
            px[3] = if s.inside { 255 } else { 254 };
        }
    });
    pad_alpha_image(w, h, &mut img, 253);
    img
}

fn to_srgb(c: f64) -> u8 {
    let x = clamp01(c);
    round(
        255.0
            * (if x <= 0.0031308 {
                12.92 * x
            } else {
                1.055 * v8math::pow(x, 1.0 / 2.4) - 0.055
            }),
    ) as u8
}

/// A shape's normal map, RGBA, on the same unwrap as its colour: the relief
/// of its joints and grooves, and outside corners rounded over `edge_width`
/// texels. Tangent space as BAR and Splinter Faction read it: red along the
/// texture's u, green along the normal crossed with that, and blue out of the
/// face. A corner the model hides is not rounded, as the shape bake lights it.
#[allow(clippy::too_many_arguments)]
pub fn bake_normals(
    g: &Geometry,
    a: &Atlas,
    claims: &Claims,
    convex: &[u8],
    pat: &Patterns,
    outpost: bool,
    edge_width: f64,
    ao: &[f32],
) -> Vec<[u8; 4]> {
    let (w, h) = (a.w, a.h);
    let step = 1.0 / a.density;
    let width = edge_width / a.density;
    let windows = g.has_windows(outpost);
    // A flat face everywhere no chart reaches, the floors' patch among them.
    let mut img = vec![[128u8, 128, 255, 0]; w * h];
    img.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
        // The triangle's tangent and bitangent, as the engine finds them.
        let mut tangent: Option<(usize, V3, V3, V3)> = None;
        for (x, px) in row.iter_mut().enumerate() {
            let t = y * w + x;
            let tri = claims.tri[t];
            if tri < 0 {
                continue;
            }
            let i0 = tri as usize;
            let (_, p) = Place::new(g, a, i0).texel(x, y);
            if tangent.as_ref().is_none_or(|k| k.0 != i0) {
                let n = V3::at(g.nor, i0).normalize();
                let pa = V3::at(g.pos, i0);
                let e1 = V3::at(g.pos, i0 + 1).sub(pa);
                let e2 = V3::at(g.pos, i0 + 2).sub(pa);
                let uv = a.uv;
                let du1 = uv[i0 * 2 + 2] as f64 - uv[i0 * 2] as f64;
                let dv1 = uv[i0 * 2 + 3] as f64 - uv[i0 * 2 + 1] as f64;
                let du2 = uv[i0 * 2 + 4] as f64 - uv[i0 * 2] as f64;
                let dv2 = uv[i0 * 2 + 5] as f64 - uv[i0 * 2 + 1] as f64;
                let d = du1 * dv2 - du2 * dv1;
                let sg = sign(d);
                let mut tv = e1
                    .scale(dv2)
                    .add_scaled(e2, -dv1)
                    .scale(if sg == 0.0 || sg.is_nan() { 1.0 } else { sg });
                tv = tv.add_scaled(n, -n.dot(tv)).normalize();
                let bv = n.cross(tv);
                tangent = Some((i0, n, tv, bv));
            }
            let (_, n, tv, bv) = tangent.expect("set above");
            let kind = g.kind[i0] as f64;
            let wall_at = |at: V3| {
                if windows {
                    g.walls.wall(&pat.win, i0, at, n)
                } else {
                    NO_WALL
                }
            };
            // The slope of the relief along the tangent and the bitangent.
            let hgt = |dt: f64, db: f64| {
                let at = p.add_scaled(tv, dt).add_scaled(bv, db);
                pat.relief(kind, &wall_at(at), at, n, step, outpost)
            };
            let st = (hgt(step / 2.0, 0.0) - hgt(-step / 2.0, 0.0)) / step;
            let sb = (hgt(0.0, step / 2.0) - hgt(0.0, -step / 2.0)) / step;
            let (mut nx, mut ny, nz) = (-st, -sb, 1.0);
            // Lean towards each outside corner close by, as a rounded edge does.
            let open = smoothstep(0.6, 0.85, ao[t] as f64);
            if kind >= 0.0 && (round(kind) != 3.0 || pat.clad(kind, n, outpost)) && open > 0.0 {
                for k in 0..3 {
                    if convex[i0 + k] == 0 {
                        continue;
                    }
                    let ea = V3::at(g.pos, i0 + k);
                    let c = V3::at(g.pos, i0 + (k + 1) % 3).sub(ea);
                    // The way out over the edge, square to it in the face. It is taken
                    // from the edge, not the texel: a texel on the chart's border sits on
                    // the edge itself, where the way to it is lost in rounding.
                    let mut lean = c.cross(n).normalize();
                    // The triangle's third corner is on the inside of the edge.
                    if lean.dot(V3::at(g.pos, i0 + (k + 2) % 3).sub(ea)) > 0.0 {
                        lean = lean.neg();
                    }
                    let dist = lean.dot(p.sub(ea)).abs();
                    if dist >= width {
                        continue;
                    }
                    let sc = BEVEL_STRENGTH * open * (1.0 - smoothstep(0.0, width, dist));
                    nx += lean.dot(tv) * sc;
                    ny += lean.dot(bv) * sc;
                }
            }
            let len = v8math::hypot(&[nx, ny, nz]);
            nx /= len;
            ny /= len;
            let nz = nz / len;
            *px = [
                round((nx * 0.5 + 0.5) * 255.0) as u8,
                round((ny * 0.5 + 0.5) * 255.0) as u8,
                round((nz * 0.5 + 0.5) * 255.0) as u8,
                255,
            ];
        }
    });
    // Grow each chart into its padding, as the colour is.
    pad_alpha_image(w, h, &mut img, 254);
    // Alpha is a height to BAR's raptor option only: opaque everywhere.
    img.par_iter_mut().for_each(|px| px[3] = 255);
    img
}

/// An AO map as grey RGBA.
pub fn ao_image(ao: &[f32]) -> Vec<[u8; 4]> {
    ao.par_iter()
        .map(|&a| {
            let v = round(clamp01(a as f64) * 255.0) as u8;
            [v, v, v, 255]
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_atlas_is_claimed_by_the_last_triangle_to_hold_each_texel() {
        // Two triangles making a 4 by 4 square.
        let uv = [
            0.0f32, 0.0, 0.0, 4.0, 4.0, 4.0, 0.0, 0.0, 4.0, 4.0, 4.0, 0.0,
        ];
        let a = Atlas {
            w: 4,
            h: 4,
            uv: &uv,
            density: 4.0,
        };
        let c = claim(&a, &[true, false]);
        assert!(c.cover.iter().all(|&x| x == 255));
        assert!(c.tri.iter().all(|&t| t == 0 || t == 3));
        // A texel keeps the last triangle that takes weather, not the last to claim it.
        for (tri, weather) in c.tri.iter().zip(&c.weather) {
            assert!(*weather == 0 || (*weather == -1 && *tri == 3));
        }
    }

    #[test]
    fn padding_by_coverage_copies_the_neighbour_and_marks_it() {
        let mut cover = [255u8, 0, 0, 0];
        let mut data = [[7u8, 0, 0, 255], [0; 4], [0; 4], [0; 4]];
        pad_by_cover(4, 1, &mut cover, &mut data);
        assert_eq!(cover, [255, 253, 253, 0]);
        assert_eq!(data[2], [7, 0, 0, 255]);
        assert_eq!(data[3], [0; 4]);
    }

    #[test]
    fn two_triangles_sharing_an_edge_make_one_outside_corner() {
        // A floor and a wall dropping away from its edge: an outside corner.
        let pos = [
            0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, //
            0.0, 0.0, 0.0, 0.0, 0.0, -1.0, 1.0, 0.0, 0.0,
        ];
        let convex = convex_edges(&pos);
        assert_eq!(convex.iter().filter(|&&c| c == 1).count(), 2);
    }
}
