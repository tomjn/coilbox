// What a texel sees that depends only on the model's shape: its AO, how open
// it is to the sky above, and how far up the nearest thing over it is.

struct Params {
    count: u32,
    ao_rays: u32,
    sky_rays: u32,
    seed: u32,
    ao_reach: f32,
    sky_reach: f32,
    over_reach: f32,
    ground: f32,
}

// Per sample: the point rays leave from, and its triangle in w.
@group(0) @binding(2) var<storage, read> samples: array<vec4<u32>>;
// Per triangle: its normal, and its kind in w.
@group(0) @binding(3) var<storage, read> tri_info: array<vec4<f32>>;
// Per sample: AO, sky, overhang distance or -1, and 0.
@group(0) @binding(4) var<storage, read_write> out: array<vec4<f32>>;
@group(0) @binding(5) var<uniform> P: Params;

// Whether a ray is stopped within `reach` by the model or the ground.
fn stopped(o: vec3<f32>, d: vec3<f32>, reach: f32) -> bool {
    if d.y < 0.0 && (P.ground - o.y) / d.y < reach {
        return true;
    }
    return trace(o, d, reach, true).tri != NONE;
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let i = id.x;
    if i >= P.count {
        return;
    }
    let s = samples[i];
    let o = bitcast<vec3<f32>>(s.xyz);
    let n = tri_info[s.w].xyz;
    var seed = pcg(bitcast<u32>(o.x) ^ pcg(bitcast<u32>(o.y) ^ pcg(bitcast<u32>(o.z) ^ P.seed)));
    // A square grid of strata, shifted per texel so neighbours do not share a pattern.
    let jx = rand(&seed);
    let jy = rand(&seed);
    let f = frame(n);
    let side = u32(ceil(sqrt(f32(P.ao_rays))));
    var open = 0u;
    for (var k = 0u; k < side * side; k++) {
        let d = cosine(f, fract((f32(k % side) + jx) / f32(side)), fract((f32(k / side) + jy) / f32(side)));
        if !stopped(o, d, P.ao_reach) {
            open++;
        }
    }
    let ao = f32(open) / f32(side * side);
    // Open sky above: rays about straight up, those into the surface counting as stopped.
    let up = frame(vec3<f32>(0.0, 1.0, 0.0));
    let side2 = u32(ceil(sqrt(f32(P.sky_rays))));
    var sky = 0u;
    for (var k = 0u; k < side2 * side2; k++) {
        let d = cosine(up, fract((f32(k % side2) + jx) / f32(side2)), fract((f32(k / side2) + jy) / f32(side2)));
        if dot(d, n) > 0.0 && !stopped(o, d, P.sky_reach) {
            sky++;
        }
    }
    let over = trace(o, vec3<f32>(0.0, 1.0, 0.0), P.over_reach, false);
    out[i] = vec4<f32>(ao, f32(sky) / f32(side2 * side2), select(over.t, -1.0, over.tri == NONE), 0.0);
}
