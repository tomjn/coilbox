// The light on each texel in NB colourways of one shape group: an even
// sky with one bounce off the model, and the light the model's own lamps throw.
// The rays, what they hit and the random numbers do not depend on the colours,
// so each texel is traced once and every colourway sums the same hits in the
// same order it would alone.

// NB, how many colourways one dispatch lights, is a constant put in front of
// this file, so each loop over them unrolls and the sums stay in registers.

struct Params {
    count: u32,
    bounce_rays: u32,
    lamps: u32,
    lamp_samples: u32,
    reach: f32,
    ground: f32,
    ground_albedo: f32,
    lamp_power: f32,
    atlas_w: u32,
    atlas_h: u32,
    min_d2: f32,
    lamp_area: f32,
    seed: u32,
    // 1 when `emission` holds lit windows' light.
    has_emission: u32,
    pad1: u32,
    pad2: u32,
}

@group(0) @binding(2) var<storage, read> samples: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read> tri_info: array<vec4<f32>>;
// Per vertex: texel coordinates.
@group(0) @binding(4) var<storage, read> uvs: array<vec2<f32>>;
// Per vertex: each colourway's linear colour, so the colourways of one vertex
// are next to each other.
@group(0) @binding(5) var<storage, read> colours: array<vec4<f32>>;
// Per texel: the AO the shape pass baked.
@group(0) @binding(6) var<storage, read> ao_map: array<f32>;
// Per lamp triangle, four vec4s: the running total of lamp area up to and
// including it with its index in the model, then its three corners.
@group(0) @binding(7) var<storage, read> lamps: array<vec4<u32>>;
// Per sample of each colourway in turn: sky light with bounce, then lamp light,
// each rgb and 0.
@group(0) @binding(8) var<storage, read_write> out: array<vec4<f32>>;
@group(0) @binding(9) var<uniform> P: Params;
// Per texel: the light the surface gives off, rgb, three floats to a texel.
@group(0) @binding(10) var<storage, read> emission: array<f32>;

fn ao_at(tri: u32, u: f32, v: f32) -> f32 {
    let uv = uvs[tri * 3u] * (1.0 - u - v) + uvs[tri * 3u + 1u] * u + uvs[tri * 3u + 2u] * v;
    let x = clamp(u32(max(uv.x, 0.0)), 0u, P.atlas_w - 1u);
    let y = clamp(u32(max(uv.y, 0.0)), 0u, P.atlas_h - 1u);
    return ao_map[y * P.atlas_w + x];
}

// The light a surface gives off where a ray met it.
fn emission_at(tri: u32, u: f32, v: f32) -> vec3<f32> {
    if P.has_emission == 0u {
        return vec3<f32>(0.0);
    }
    let uv = uvs[tri * 3u] * (1.0 - u - v) + uvs[tri * 3u + 1u] * u + uvs[tri * 3u + 2u] * v;
    let x = clamp(u32(max(uv.x, 0.0)), 0u, P.atlas_w - 1u);
    let y = clamp(u32(max(uv.y, 0.0)), 0u, P.atlas_h - 1u);
    let o = (y * P.atlas_w + x) * 3u;
    return vec3<f32>(emission[o], emission[o + 1u], emission[o + 2u]);
}

fn colour_at(c: u32, tri: u32, u: f32, v: f32) -> vec3<f32> {
    let b = tri * 3u * NB + c;
    return (colours[b] * (1.0 - u - v) + colours[b + NB] * u + colours[b + 2u * NB] * v).xyz;
}

// The first lamp whose running area passes `x`, as an index into `lamps`.
fn pick_lamp(x: f32) -> u32 {
    var lo = 0u;
    var hi = P.lamps - 1u;
    while lo < hi {
        let mid = (lo + hi) / 2u;
        if bitcast<f32>(lamps[mid * 4u].x) < x {
            lo = mid + 1u;
        } else {
            hi = mid;
        }
    }
    return lo;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x;
    if i >= P.count {
        return;
    }
    let s = samples[i];
    let o = bitcast<vec3<f32>>(s.xyz);
    let own = s.w;
    let n = tri_info[own].xyz;
    var seed = pcg(bitcast<u32>(o.x) ^ pcg(bitcast<u32>(o.y) ^ pcg(bitcast<u32>(o.z) ^ P.seed)));
    let f = frame(n);
    // What the blocked rays see, averaged. How many are blocked comes from the
    // AO map's many more rays, so few are needed here for the colour.
    var seen: array<vec3<f32>, NB>;
    for (var c = 0u; c < NB; c++) {
        seen[c] = vec3<f32>(0.0);
    }
    var blocked = 0u;
    let side = u32(ceil(sqrt(f32(P.bounce_rays))));
    let jx = rand(&seed);
    let jy = rand(&seed);
    for (var k = 0u; k < side * side; k++) {
        let d = cosine(f, fract((f32(k % side) + jx) / f32(side)), fract((f32(k / side) + jy) / f32(side)));
        var reach = P.reach;
        var ground = false;
        if d.y < 0.0 {
            let tg = (P.ground - o.y) / d.y;
            if tg < reach {
                reach = tg;
                ground = true;
            }
        }
        let h = trace(o, d, reach, false);
        if h.tri != NONE {
            // The surface met, lit by the open sky it sees, plus any light it gives off.
            // Written as one expression, as the compiler rounds a sum with the
            // AO and emission hoisted out of this loop differently.
            for (var c = 0u; c < NB; c++) {
                seen[c] += colour_at(c, h.tri, h.u, h.v) * ao_at(h.tri, h.u, h.v) + emission_at(h.tri, h.u, h.v);
            }
            blocked++;
        } else if ground {
            for (var c = 0u; c < NB; c++) {
                seen[c] += vec3<f32>(P.ground_albedo);
            }
            blocked++;
        }
    }
    var lamp: array<vec3<f32>, NB>;
    for (var c = 0u; c < NB; c++) {
        lamp[c] = vec3<f32>(0.0);
    }
    if P.lamps > 0u && tri_info[own].w >= -0.5 {
        for (var k = 0u; k < P.lamp_samples; k++) {
            let x = (f32(k) + rand(&seed)) / f32(P.lamp_samples) * P.lamp_area;
            let l = pick_lamp(x) * 4u;
            let t = lamps[l].y;
            var a = rand(&seed);
            var b = rand(&seed);
            if a + b > 1.0 {
                a = 1.0 - a;
                b = 1.0 - b;
            }
            let base = t * 3u;
            let q = bitcast<vec3<f32>>(lamps[l + 1u].xyz) * (1.0 - a - b) + bitcast<vec3<f32>>(lamps[l + 2u].xyz) * a + bitcast<vec3<f32>>(lamps[l + 3u].xyz) * b;
            let to = q - o;
            let d2 = max(dot(to, to), P.min_d2);
            let dist = sqrt(dot(to, to));
            let w = to / max(dist, 1e-6);
            let cs = dot(n, w);
            if cs <= 0.0 {
                continue;
            }
            let cl = abs(dot(tri_info[t].xyz, w));
            // Stop short of the lamp, so its own face does not shadow it.
            if trace(o, w, dist * 0.999 - 1e-4, true).tri != NONE {
                continue;
            }
            for (var c = 0u; c < NB; c++) {
                let b = base * NB + c;
                let glow = (colours[b].xyz + colours[b + NB].xyz + colours[b + 2u * NB].xyz) / 3.0;
                lamp[c] += glow * cs * cl / d2;
            }
        }
        for (var c = 0u; c < NB; c++) {
            lamp[c] *= P.lamp_power * P.lamp_area / (f32(P.lamp_samples) * PI);
        }
    }
    for (var c = 0u; c < NB; c++) {
        var mean = vec3<f32>(0.0);
        if blocked > 0u {
            mean = seen[c] / f32(blocked);
        }
        let at = (c * P.count + i) * 2u;
        out[at] = vec4<f32>(mean, f32(blocked));
        out[at + 1u] = vec4<f32>(lamp[c], 0.0);
    }
}
