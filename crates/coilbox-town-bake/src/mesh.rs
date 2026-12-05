//! The CPU half of a bake: a model as `bake.test.ts` writes it, the texels its
//! triangles cover, the point each texel traces from, the BVH the shaders walk
//! and the padding grown round each chart. Ports of `rasterise`, `bakeAo`'s
//! sample points, `buildBvh` and the chart padding in `townkit.ts`.

use std::io::{self, Read};

/// Empty texels grown into round each chart, as `PAD` in `townkit.ts`.
pub const PAD: usize = 2;

/// A model's triangles, three vertices each, and the atlas they unwrap to.
pub struct Mesh {
    /// Corners, three floats each, three corners per triangle.
    pub pos: Vec<f32>,
    /// Per vertex normals, as the geometry holds them.
    pub nor: Vec<f32>,
    /// Texel coordinates per vertex, x then y, y down.
    pub uv: Vec<f32>,
    /// Per vertex kind, glow as -1.
    pub kind: Vec<f32>,
    pub w: usize,
    pub h: usize,
    pub density: f32,
    /// The ground's height under the model.
    pub ground: f32,
}

fn u32_at(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

fn f32s(b: &[u8], at: &mut usize, n: usize) -> io::Result<Vec<f32>> {
    let end = *at + n * 4;
    if end > b.len() {
        return Err(io::Error::new(
            io::ErrorKind::UnexpectedEof,
            "model file is shorter than its header says",
        ));
    }
    let out = b[*at..end]
        .as_chunks::<4>()
        .0
        .iter()
        .map(|&c| f32::from_le_bytes(c))
        .collect();
    *at = end;
    Ok(out)
}

impl Mesh {
    /// Read the file `bake.test.ts` writes: "CTB1", the vertex count, atlas
    /// width and height, density and ground height, then positions, normals,
    /// texel coordinates and kinds, all little-endian.
    pub fn read(mut r: impl Read) -> io::Result<Mesh> {
        let mut b = Vec::new();
        r.read_to_end(&mut b)?;
        if b.len() < 24 || &b[0..4] != b"CTB1" {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "not a town bake model file",
            ));
        }
        let n = u32_at(&b, 4) as usize;
        let w = u32_at(&b, 8) as usize;
        let h = u32_at(&b, 12) as usize;
        let density = f32::from_le_bytes([b[16], b[17], b[18], b[19]]);
        let ground = f32::from_le_bytes([b[20], b[21], b[22], b[23]]);
        if !n.is_multiple_of(3) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "vertex count is not a whole number of triangles",
            ));
        }
        let mut at = 24;
        let pos = f32s(&b, &mut at, n * 3)?;
        let nor = f32s(&b, &mut at, n * 3)?;
        let uv = f32s(&b, &mut at, n * 2)?;
        let kind = f32s(&b, &mut at, n)?;
        Ok(Mesh {
            pos,
            nor,
            uv,
            kind,
            w,
            h,
            density,
            ground,
        })
    }

    pub fn tris(&self) -> usize {
        self.pos.len() / 9
    }

    fn corner(&self, i: usize) -> [f64; 3] {
        [
            self.pos[i * 3] as f64,
            self.pos[i * 3 + 1] as f64,
            self.pos[i * 3 + 2] as f64,
        ]
    }

    /// Triangle `t`'s unit normal, from its first vertex as `bakeAo` takes it.
    pub fn normal(&self, t: usize) -> [f32; 3] {
        let i = t * 3;
        let n = [self.nor[i * 3], self.nor[i * 3 + 1], self.nor[i * 3 + 2]];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if l > 0.0 {
            [n[0] / l, n[1] / l, n[2] / l]
        } else {
            [0.0, 1.0, 0.0]
        }
    }

    /// Triangle `t`'s area in world units.
    pub fn area(&self, t: usize) -> f32 {
        let [a, b, c] = [0, 1, 2].map(|k| self.corner(t * 3 + k));
        let e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let x = e1[1] * e2[2] - e1[2] * e2[1];
        let y = e1[2] * e2[0] - e1[0] * e2[2];
        let z = e1[0] * e2[1] - e1[1] * e2[0];
        (0.5 * (x * x + y * y + z * z).sqrt()) as f32
    }
}

/// One covered texel: where it is in the atlas, the triangle that covers it
/// and the point rays leave from, lifted off the surface as `bakeAo` does.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sample {
    pub texel: u32,
    pub tri: u32,
    pub origin: [f32; 3],
}

/// Every covered texel once, as `rasterise` in `townkit.ts` visits them, and
/// the coverage map it leaves: 255 where a triangle holds the texel's centre,
/// 254 where one only reaches within half a texel of it.
pub fn rasterise(m: &Mesh) -> (Vec<Sample>, Vec<u8>) {
    let mut cover = vec![0u8; m.w * m.h];
    let mut out: Vec<Sample> = Vec::new();
    // `out` index per texel, so a texel a later triangle takes over is replaced in place.
    let mut slot = vec![u32::MAX; m.w * m.h];
    let lift = 0.5 / m.density as f64;
    for t in 0..m.tris() {
        let i0 = t * 3;
        let (ax, ay) = (m.uv[i0 * 2] as f64, m.uv[i0 * 2 + 1] as f64);
        let (bx, by) = (m.uv[i0 * 2 + 2] as f64, m.uv[i0 * 2 + 3] as f64);
        let (cx, cy) = (m.uv[i0 * 2 + 4] as f64, m.uv[i0 * 2 + 5] as f64);
        let area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if area.abs() < 1e-9 {
            continue;
        }
        let pts = [m.corner(i0), m.corner(i0 + 1), m.corner(i0 + 2)];
        let centre = [0, 1, 2].map(|a| (pts[0][a] + pts[1][a] + pts[2][a]) / 3.0);
        let n = m.normal(t).map(|x| x as f64);
        let x0 = (ax.min(bx).min(cx) - 1.0).floor().max(0.0) as usize;
        let x1 = ((ax.max(bx).max(cx) + 1.0).ceil() as usize).min(m.w - 1);
        let y0 = (ay.min(by).min(cy) - 1.0).floor().max(0.0) as usize;
        let y1 = ((ay.max(by).max(cy) + 1.0).ceil() as usize).min(m.h - 1);
        let tol = 0.75 / area.abs().sqrt();
        for y in y0..=y1 {
            for x in x0..=x1 {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let mut w1 = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
                let mut w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
                let mut w0 = 1.0 - w1 - w2;
                if w0 < -tol || w1 < -tol || w2 < -tol {
                    continue;
                }
                let at = y * m.w + x;
                let inside = w0 >= 0.0 && w1 >= 0.0 && w2 >= 0.0;
                if cover[at] == 255 || (!inside && cover[at] > 0) {
                    continue;
                }
                w0 = w0.max(0.0);
                w1 = w1.max(0.0);
                w2 = w2.max(0.0);
                let sum = w0 + w1 + w2;
                let mut p =
                    [0, 1, 2].map(|a| (pts[0][a] * w0 + pts[1][a] * w1 + pts[2][a] * w2) / sum);
                // Half a texel in from the triangle's edges: a point on an edge
                // where a wall meets a ledge can round into the ledge and see no sky.
                let to = [0, 1, 2].map(|a| centre[a] - p[a]);
                let gap = (to[0] * to[0] + to[1] * to[1] + to[2] * to[2]).sqrt();
                if gap > 0.0 {
                    let s = lift.min(gap / 2.0) / gap;
                    for a in 0..3 {
                        p[a] += to[a] * s;
                    }
                }
                let origin = [0, 1, 2].map(|a| (p[a] + n[a] * lift) as f32);
                cover[at] = if inside { 255 } else { 254 };
                let s = Sample {
                    texel: at as u32,
                    tri: t as u32,
                    origin,
                };
                if slot[at] == u32::MAX {
                    slot[at] = out.len() as u32;
                    out.push(s);
                } else {
                    out[slot[at] as usize] = s;
                }
            }
        }
    }
    (out, cover)
}

/// Grow each chart `PAD` texels into the empty texels round it, copying
/// `channels` floats per texel from the first covered neighbour, as the
/// padding in `townkit.ts` does.
pub fn pad(w: usize, h: usize, cover: &[u8], map: &mut [f32], channels: usize) {
    let mut cover = cover.to_vec();
    for _ in 0..PAD {
        let prev = cover.clone();
        for y in 0..h {
            for x in 0..w {
                if prev[y * w + x] > 0 {
                    continue;
                }
                for (dx, dy) in [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)] {
                    let nx = x as i64 + dx;
                    let ny = y as i64 + dy;
                    if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                        continue;
                    }
                    let q = ny as usize * w + nx as usize;
                    if prev[q] == 0 {
                        continue;
                    }
                    let o = y * w + x;
                    for c in 0..channels {
                        map[o * channels + c] = map[q * channels + c];
                    }
                    cover[o] = 253;
                    break;
                }
            }
        }
    }
}

/// A bounding volume hierarchy in the layout the shaders read. Each node is
/// two vec4s: its box's min with its first child or first triangle, and its
/// max with 0 for an inner node or a leaf's triangle count. Each triangle is
/// three vec4s, its corners, with its index in the model in the first.
pub struct Bvh {
    pub nodes: Vec<[f32; 4]>,
    pub tris: Vec<[f32; 4]>,
    /// Levels below the root.
    pub depth: usize,
}

/// Split each node at the median along its longest side until four or fewer
/// triangles are left, as `buildBvh` does.
pub fn bvh(m: &Mesh) -> Bvh {
    let n = m.tris();
    let centre: Vec<[f32; 3]> = (0..n)
        .map(|t| {
            let p = &m.pos[t * 9..t * 9 + 9];
            [0, 1, 2].map(|a| (p[a] + p[3 + a] + p[6 + a]) / 3.0)
        })
        .collect();
    let mut order: Vec<u32> = (0..n as u32).collect();
    let count = (2 * n).max(1);
    let mut lo_box = vec![[0f32; 3]; count];
    let mut hi_box = vec![[0f32; 3]; count];
    let mut start = vec![0u32; count];
    let mut size = vec![0u32; count];
    let mut used = 1usize;
    let mut stack = vec![(0usize, 0usize, n, 0usize)];
    let mut depth = 0;
    while let Some((node, lo, hi, level)) = stack.pop() {
        depth = depth.max(level);
        let mut bmin = [f32::INFINITY; 3];
        let mut bmax = [f32::NEG_INFINITY; 3];
        for &t in &order[lo..hi] {
            let p = &m.pos[t as usize * 9..t as usize * 9 + 9];
            for (v, &x) in p.iter().enumerate() {
                let a = v % 3;
                bmin[a] = bmin[a].min(x);
                bmax[a] = bmax[a].max(x);
            }
        }
        lo_box[node] = bmin;
        hi_box[node] = bmax;
        if hi - lo <= 4 {
            start[node] = lo as u32;
            size[node] = (hi - lo) as u32;
            continue;
        }
        let ext = [0, 1, 2].map(|a| bmax[a] - bmin[a]);
        let axis = if ext[0] >= ext[1] && ext[0] >= ext[2] {
            0
        } else if ext[1] >= ext[2] {
            1
        } else {
            2
        };
        order[lo..hi]
            .sort_by(|&p, &q| centre[p as usize][axis].total_cmp(&centre[q as usize][axis]));
        let mid = (lo + hi) / 2;
        start[node] = used as u32;
        size[node] = 0;
        stack.push((used, lo, mid, level + 1));
        stack.push((used + 1, mid, hi, level + 1));
        used += 2;
    }
    let mut nodes = Vec::with_capacity(used * 2);
    for i in 0..used {
        let a = lo_box[i];
        let b = hi_box[i];
        nodes.push([a[0], a[1], a[2], f32::from_bits(start[i])]);
        nodes.push([b[0], b[1], b[2], f32::from_bits(size[i])]);
    }
    let mut tris = Vec::with_capacity(n * 3);
    for &t in &order {
        let p = &m.pos[t as usize * 9..t as usize * 9 + 9];
        tris.push([p[0], p[1], p[2], f32::from_bits(t)]);
        tris.push([p[3], p[4], p[5], 0.0]);
        tris.push([p[6], p[7], p[8], 0.0]);
    }
    Bvh { nodes, tris, depth }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A unit square on the ground, facing up, unwrapped onto a 4 by 4 atlas.
    fn square() -> Mesh {
        let pos = vec![
            0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 0.0, 1.0, //
            0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 0.0,
        ];
        let nor = [0.0, 1.0, 0.0].repeat(6);
        let uv = vec![0.0, 0.0, 0.0, 4.0, 4.0, 4.0, 0.0, 0.0, 4.0, 4.0, 4.0, 0.0];
        Mesh {
            pos,
            nor,
            uv,
            kind: vec![0.0; 6],
            w: 4,
            h: 4,
            density: 4.0,
            ground: 0.0,
        }
    }

    fn file(m: &Mesh) -> Vec<u8> {
        let mut b = b"CTB1".to_vec();
        b.extend((m.pos.len() as u32 / 3).to_le_bytes());
        b.extend((m.w as u32).to_le_bytes());
        b.extend((m.h as u32).to_le_bytes());
        b.extend(m.density.to_le_bytes());
        b.extend(m.ground.to_le_bytes());
        for v in [&m.pos, &m.nor, &m.uv, &m.kind] {
            for x in v.iter() {
                b.extend(x.to_le_bytes());
            }
        }
        b
    }

    #[test]
    fn reads_what_the_bake_script_writes() {
        let m = square();
        let r = Mesh::read(&file(&m)[..]).unwrap();
        assert_eq!(r.pos, m.pos);
        assert_eq!(r.uv, m.uv);
        assert_eq!((r.w, r.h, r.density), (4, 4, 4.0));
    }

    #[test]
    fn refuses_a_short_file() {
        let m = square();
        let b = file(&m);
        assert!(Mesh::read(&b[..b.len() - 4]).is_err());
    }

    #[test]
    fn every_texel_of_a_full_atlas_is_covered_once() {
        let m = square();
        let (samples, cover) = rasterise(&m);
        assert_eq!(samples.len(), 16);
        assert!(cover.iter().all(|&c| c == 255));
        let mut texels: Vec<u32> = samples.iter().map(|s| s.texel).collect();
        texels.sort();
        texels.dedup();
        assert_eq!(texels.len(), 16);
    }

    #[test]
    fn samples_sit_just_above_the_surface() {
        let m = square();
        let (samples, _) = rasterise(&m);
        for s in samples {
            // Lifted half a texel, 1/8 of a unit at this density.
            assert!((s.origin[1] - 0.125).abs() < 1e-6);
        }
    }

    #[test]
    fn padding_copies_the_neighbour() {
        let cover = [255, 0, 0, 0];
        let mut map = [7.0, 0.0, 0.0, 0.0];
        pad(4, 1, &cover, &mut map, 1);
        assert_eq!(map, [7.0, 7.0, 7.0, 0.0]);
    }

    #[test]
    fn bvh_holds_every_triangle_once() {
        // A strip of 20 triangles along x, so the tree splits several times.
        let mut pos = Vec::new();
        for i in 0..20 {
            let x = i as f32;
            pos.extend([x, 0.0, 0.0, x + 1.0, 0.0, 0.0, x, 1.0, 0.0]);
        }
        let m = Mesh {
            nor: [0.0, 0.0, 1.0].repeat(60),
            uv: vec![0.0; 120],
            kind: vec![0.0; 60],
            pos,
            w: 1,
            h: 1,
            density: 1.0,
            ground: 0.0,
        };
        let b = bvh(&m);
        let mut ids: Vec<u32> = b.tris.chunks(3).map(|t| t[0][3].to_bits()).collect();
        ids.sort();
        assert_eq!(ids, (0..20).collect::<Vec<_>>());
        // The root's box spans the whole strip.
        assert_eq!(&b.nodes[0][..3], &[0.0, 0.0, 0.0]);
        assert_eq!(&b.nodes[1][..3], &[20.0, 1.0, 0.0]);
    }
}
