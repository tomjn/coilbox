// A preview picture of one colourway, path traced: its baked texture under a
// low sun and a soft sky, with shadows, on a transparent background that
// keeps only the shadow the model casts on the ground.

struct Params {
    // The view's axes, as `preview.ts` takes them, with pixels per world unit,
    // and the view's centre along right and up.
    right: vec4<f32>,
    up: vec4<f32>,
    toward: vec4<f32>,
    // Towards the sun, and the radius of its disc in radians.
    sun: vec4<f32>,
    // size, samples per pixel along a side, atlas width and height.
    dims: vec4<u32>,
    // ground height, how far behind the model rays start, contact shadow reach, lift off a surface.
    space: vec4<f32>,
    // seed, contact shadow rays, 0, 0.
    more: vec4<u32>,
}

@group(0) @binding(2) var<storage, read> tri_info: array<vec4<f32>>;
@group(0) @binding(3) var<storage, read> uvs: array<vec2<f32>>;
// The colourway's texture, RGBA8 packed, sRGB.
@group(0) @binding(4) var<storage, read> texture: array<u32>;
// The picture, RGBA8 packed, sRGB, straight alpha.
@group(0) @binding(5) var<storage, read_write> out: array<u32>;
@group(0) @binding(6) var<uniform> P: Params;

const SUN: vec3<f32> = vec3<f32>(1.3, 1.22, 1.08);
const SKY: vec3<f32> = vec3<f32>(0.4, 0.44, 0.52);
// How dark the ground goes in full shadow.
const SHADOW: f32 = 0.55;

fn linear(c: f32) -> f32 {
    if c <= 0.04045 {
        return c / 12.92;
    }
    return pow((c + 0.055) / 1.055, 2.4);
}

fn srgb(c: f32) -> u32 {
    let x = clamp(c, 0.0, 1.0);
    var s: f32;
    if x <= 0.0031308 {
        s = 12.92 * x;
    } else {
        s = 1.055 * pow(x, 1.0 / 2.4) - 0.055;
    }
    return u32(round(s * 255.0));
}

// Linear up to 0.8, then rolling off towards 1, so sunlit white keeps some detail.
fn shoulder(x: vec3<f32>) -> vec3<f32> {
    let over = max(x - vec3<f32>(0.8), vec3<f32>(0.0));
    return min(x, vec3<f32>(0.8)) + 0.2 * (vec3<f32>(1.0) - exp(-over / 0.2));
}

fn albedo(tri: u32, u: f32, v: f32) -> vec3<f32> {
    let uv = uvs[tri * 3u] * (1.0 - u - v) + uvs[tri * 3u + 1u] * u + uvs[tri * 3u + 2u] * v;
    let x = clamp(u32(max(uv.x, 0.0)), 0u, P.dims.z - 1u);
    let y = clamp(u32(max(uv.y, 0.0)), 0u, P.dims.w - 1u);
    let c = texture[y * P.dims.z + x];
    return vec3<f32>(
        linear(f32(c & 255u) / 255.0),
        linear(f32((c >> 8u) & 255u) / 255.0),
        linear(f32((c >> 16u) & 255u) / 255.0),
    );
}

// A direction inside the sun's disc.
fn sun_ray(seed: ptr<function, u32>) -> vec3<f32> {
    let f = frame(P.sun.xyz);
    let r = P.sun.w * sqrt(rand(seed));
    let phi = 2.0 * PI * rand(seed);
    return normalize(f * vec3<f32>(r * cos(phi), r * sin(phi), 1.0));
}

// Straight-alpha colour for one ray through the picture, premultiplied.
fn shade(o: vec3<f32>, d: vec3<f32>, seed: ptr<function, u32>) -> vec4<f32> {
    let far = P.space.y * 4.0;
    let h = trace(o, d, far, false);
    var tg = far;
    if d.y < 0.0 {
        tg = (P.space.x - o.y) / d.y;
    }
    if h.tri != NONE && h.t < tg {
        var n = tri_info[h.tri].xyz;
        if dot(n, d) > 0.0 {
            n = -n;
        }
        let c = albedo(h.tri, h.u, h.v);
        if tri_info[h.tri].w < -0.5 {
            return vec4<f32>(c * 1.4, 1.0);
        }
        let p = o + d * h.t + n * P.space.w;
        let l = sun_ray(seed);
        var direct = 0.0;
        let facing = dot(n, l);
        if facing > 0.0 && trace(p, l, far, true).tri == NONE {
            direct = facing;
        }
        let lit = c * (SUN * direct + SKY * (0.7 + 0.3 * n.y));
        return vec4<f32>(shoulder(lit), 1.0);
    }
    if tg < far {
        // The ground keeps only the shadow on it.
        let p = o + d * tg + vec3<f32>(0.0, P.space.w, 0.0);
        let l = sun_ray(seed);
        var direct = 1.0;
        if trace(p, l, far, true).tri != NONE {
            direct = 0.0;
        }
        var open = 0.0;
        let up = frame(vec3<f32>(0.0, 1.0, 0.0));
        for (var k = 0u; k < P.more.y; k++) {
            let r = cosine(up, rand(seed), rand(seed));
            if trace(p, r, P.space.z, true).tri == NONE {
                open += 1.0;
            }
        }
        open /= f32(max(P.more.y, 1u));
        let sun_w = SUN.y * l.y;
        let light = (sun_w * direct + SKY.y * open) / (sun_w + SKY.y);
        return vec4<f32>(0.0, 0.0, 0.0, (1.0 - light) * SHADOW);
    }
    return vec4<f32>(0.0);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let size = P.dims.x;
    if id.x >= size || id.y >= size {
        return;
    }
    var seed = pcg(id.y * size + id.x + P.more.x);
    let ss = P.dims.y;
    var sum = vec4<f32>(0.0);
    for (var j = 0u; j < ss; j++) {
        for (var i = 0u; i < ss; i++) {
            let px = f32(id.x) + (f32(i) + rand(&seed)) / f32(ss);
            let py = f32(id.y) + (f32(j) + rand(&seed)) / f32(ss);
            let a = (px - f32(size) / 2.0) / P.right.w + P.up.w;
            let b = -(py - f32(size) / 2.0) / P.right.w + P.toward.w;
            let o = P.right.xyz * a + P.up.xyz * b + P.toward.xyz * P.space.y;
            sum += shade(o, -P.toward.xyz, &seed);
        }
    }
    sum /= f32(ss * ss);
    var rgb = vec3<f32>(0.0);
    if sum.w > 0.0 {
        rgb = sum.xyz / sum.w;
    }
    out[id.y * size + id.x] = srgb(rgb.x) | (srgb(rgb.y) << 8u) | (srgb(rgb.z) << 16u) | (u32(round(clamp(sum.w, 0.0, 1.0) * 255.0)) << 24u);
}
