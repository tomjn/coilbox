// Ray tracing against the model's BVH, shared by every pass. `mesh.rs` lays
// the buffers out: two vec4s per node, three per triangle.

// Buffers that mix floats with indices are read as u32 and the floats bitcast
// out, so no GPU can flush a small index, a subnormal as a float, to zero.
@group(0) @binding(0) var<storage, read> nodes: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> tris: array<vec4<u32>>;

const PI: f32 = 3.14159265;
const NONE: u32 = 0xffffffffu;

struct Hit {
    t: f32,
    // The triangle's index in the model, or NONE.
    tri: u32,
    // Barycentric weights of the second and third corners.
    u: f32,
    v: f32,
}

fn safe_inv(d: vec3<f32>) -> vec3<f32> {
    let tiny = 1e-20;
    let s = select(vec3<f32>(1.0), vec3<f32>(-1.0), d < vec3<f32>(0.0));
    let a = max(abs(d), vec3<f32>(tiny));
    return s / a;
}

// The nearest triangle a ray meets before `tmax`, or with `any` the first
// found. Triangles are hit from either side.
fn trace(o: vec3<f32>, d: vec3<f32>, tmax: f32, any: bool) -> Hit {
    var hit = Hit(tmax, NONE, 0.0, 0.0);
    let inv = safe_inv(d);
    var stack: array<u32, 64>;
    var top = 1u;
    stack[0] = 0u;
    loop {
        if top == 0u {
            break;
        }
        top -= 1u;
        let node = stack[top];
        let lo = nodes[node * 2u];
        let hi = nodes[node * 2u + 1u];
        let t0 = (bitcast<vec3<f32>>(lo.xyz) - o) * inv;
        let t1 = (bitcast<vec3<f32>>(hi.xyz) - o) * inv;
        let near = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), max(min(t0.z, t1.z), 0.0));
        let far = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
        if far < near || near > hit.t {
            continue;
        }
        let start = lo.w;
        let count = hi.w;
        if count == 0u {
            if top + 2u <= 64u {
                stack[top] = start;
                stack[top + 1u] = start + 1u;
                top += 2u;
            }
            continue;
        }
        for (var i = start; i < start + count; i++) {
            // Möller-Trumbore.
            let a = bitcast<vec3<f32>>(tris[i * 3u].xyz);
            let e1 = bitcast<vec3<f32>>(tris[i * 3u + 1u].xyz) - a;
            let e2 = bitcast<vec3<f32>>(tris[i * 3u + 2u].xyz) - a;
            let p = cross(d, e2);
            let det = dot(e1, p);
            if abs(det) < 1e-12 {
                continue;
            }
            let k = 1.0 / det;
            let s = o - a;
            let bu = dot(s, p) * k;
            if bu < 0.0 || bu > 1.0 {
                continue;
            }
            let q = cross(s, e1);
            let bv = dot(d, q) * k;
            if bv < 0.0 || bu + bv > 1.0 {
                continue;
            }
            let t = dot(e2, q) * k;
            if t > 1e-6 && t < hit.t {
                hit = Hit(t, tris[i * 3u].w, bu, bv);
                if any {
                    return hit;
                }
            }
        }
    }
    return hit;
}

// A hash of a u32 to a u32.
fn pcg(v: u32) -> u32 {
    let state = v * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

fn rand(seed: ptr<function, u32>) -> f32 {
    *seed = pcg(*seed);
    return f32(*seed >> 8u) / 16777216.0;
}

// Two unit vectors square to `n` and to each other, as `bakeAo` picks them.
fn frame(n: vec3<f32>) -> mat3x3<f32> {
    let pick = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(n.x) > 0.9);
    let t1 = normalize(cross(pick, n));
    let t2 = cross(n, t1);
    return mat3x3<f32>(t1, t2, n);
}

// A cosine-weighted direction about the frame's third axis from two numbers in [0, 1).
fn cosine(f: mat3x3<f32>, x: f32, y: f32) -> vec3<f32> {
    let r = sqrt(x);
    let phi = 2.0 * PI * y;
    return f * vec3<f32>(r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - r * r)));
}
