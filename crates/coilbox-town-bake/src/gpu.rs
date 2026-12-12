//! The GPU half of a bake: the device, the three compute passes and the
//! buffers a loaded model keeps on the GPU between them.

use crate::mesh::{self, Mesh, Sample};
use bytemuck::{Pod, Zeroable};
use wgpu::util::DeviceExt;

const TRACE: &str = include_str!("trace.wgsl");

pub struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    shape: wgpu::ComputePipeline,
    /// `light`'s shader for 1 colourway, for 2 and so on, made when first needed.
    light: [std::sync::OnceLock<wgpu::ComputePipeline>; LIGHT_BATCH],
    preview: wgpu::ComputePipeline,
    /// The most samples one dispatch takes, from the device's limits.
    chunk: usize,
    /// The most colourways one `light` call takes, from the device's limits.
    max_batch: usize,
}

/// A model on the GPU, with its covered texels.
pub struct Loaded {
    pub mesh: Mesh,
    samples: Vec<Sample>,
    cover: Vec<u8>,
    nodes: wgpu::Buffer,
    tris: wgpu::Buffer,
    tri_info: wgpu::Buffer,
    uvs: wgpu::Buffer,
    lamps: wgpu::Buffer,
    lamp_count: u32,
    lamp_area: f32,
    /// The AO map, once `shape` has run.
    ao: Option<Vec<f32>>,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct ShapeParams {
    count: u32,
    ao_rays: u32,
    sky_rays: u32,
    seed: u32,
    ao_reach: f32,
    sky_reach: f32,
    over_reach: f32,
    ground: f32,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct LightParams {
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
    has_emission: u32,
    pad: [u32; 2],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct PreviewParams {
    right: [f32; 4],
    up: [f32; 4],
    toward: [f32; 4],
    sun: [f32; 4],
    dims: [u32; 4],
    space: [f32; 4],
    more: [u32; 4],
}

/// What `shape` traces, as `bake.test.ts` sets it.
pub struct ShapeSettings {
    pub ao_rays: u32,
    pub ao_reach: f32,
    pub sky_rays: u32,
    pub sky_reach: f32,
    pub over_reach: f32,
}

/// What `light` traces.
pub struct LightSettings {
    pub bounce_rays: u32,
    pub reach: f32,
    pub ground_albedo: f32,
    pub lamp_samples: u32,
    pub lamp_power: f32,
}

/// The picture `preview` draws.
pub struct PreviewSettings {
    pub size: u32,
    pub samples: u32,
    pub sun: [f32; 3],
    pub sun_radius: f32,
    pub contact_rays: u32,
    pub contact_reach: f32,
}

fn pipeline(device: &wgpu::Device, label: &str, body: &str) -> wgpu::ComputePipeline {
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(format!("{TRACE}\n{body}").into()),
    });
    device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: None,
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    })
}

fn storage(device: &wgpu::Device, label: &str, bytes: &[u8]) -> wgpu::Buffer {
    // A binding cannot be empty, so an empty list still gets one zeroed vec4.
    let zero = [0u8; 16];
    device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
        label: Some(label),
        contents: if bytes.is_empty() { &zero } else { bytes },
        usage: wgpu::BufferUsages::STORAGE,
    })
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: [f32; 3]) -> [f32; 3] {
    let l = dot(a, a).sqrt();
    [a[0] / l, a[1] / l, a[2] / l]
}

impl Gpu {
    pub fn new() -> Result<Gpu, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = futures_lite::future::block_on(instance.request_adapter(
            &wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                ..Default::default()
            },
        ))
        .map_err(|e| format!("no GPU adapter: {e}"))?;
        // Everything the adapter allows, so a big atlas's buffers fit and the
        // light pass can bind more storage buffers than WebGPU's default 8.
        let limits = adapter.limits();
        let (device, queue) =
            futures_lite::future::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
                label: Some("town bake"),
                required_limits: limits.clone(),
                ..Default::default()
            }))
            .map_err(|e| format!("no GPU device: {e}"))?;
        let per_sample = 32u64;
        let chunk = (limits.max_storage_buffer_binding_size as u64 / per_sample)
            .min(limits.max_compute_workgroups_per_dimension as u64 * 64)
            .min(CHUNK as u64) as usize;
        // One dispatch of `chunk` samples answers every colourway of a batch in one binding.
        let max_batch = (limits.max_storage_buffer_binding_size as u64 / (chunk as u64 * 32))
            .min(limits.max_buffer_size / (chunk as u64 * 32))
            .clamp(1, LIGHT_BATCH as u64) as usize;
        Ok(Gpu {
            max_batch,
            shape: pipeline(&device, "shape", include_str!("shape.wgsl")),
            light: Default::default(),
            preview: pipeline(&device, "preview", include_str!("preview.wgsl")),
            device,
            queue,
            chunk,
        })
    }

    pub fn load(&self, mesh: Mesh) -> Result<Loaded, String> {
        if mesh.tris() == 0 || mesh.w == 0 || mesh.h == 0 {
            return Err("the model has no triangles or no atlas".into());
        }
        let bvh = mesh::bvh(&mesh);
        if bvh.depth * 2 + 2 > TRACE_STACK {
            return Err(format!(
                "the BVH is {} levels deep, more than the shaders' stack holds",
                bvh.depth
            ));
        }
        let (samples, cover) = mesh::rasterise(&mesh);
        let tri_info: Vec<[f32; 4]> = (0..mesh.tris())
            .map(|t| {
                let n = mesh.normal(t);
                [n[0], n[1], n[2], mesh.kind[t * 3]]
            })
            .collect();
        let mut lamps: Vec<[f32; 4]> = Vec::new();
        let mut total = 0.0f32;
        for t in 0..mesh.tris() {
            if mesh.kind[t * 3] >= -0.5 {
                continue;
            }
            let a = mesh.area(t);
            if a <= 0.0 {
                continue;
            }
            total += a;
            lamps.push([total, f32::from_bits(t as u32), 0.0, 0.0]);
            for k in 0..3 {
                let p = &mesh.pos[(t * 3 + k) * 3..(t * 3 + k) * 3 + 3];
                lamps.push([p[0], p[1], p[2], 0.0]);
            }
        }
        let d = &self.device;
        Ok(Loaded {
            nodes: storage(d, "nodes", bytemuck::cast_slice(&bvh.nodes)),
            tris: storage(d, "tris", bytemuck::cast_slice(&bvh.tris)),
            tri_info: storage(d, "tri info", bytemuck::cast_slice(&tri_info)),
            uvs: storage(d, "uvs", bytemuck::cast_slice(&mesh.uv)),
            lamp_count: (lamps.len() / 4) as u32,
            lamps: storage(d, "lamps", bytemuck::cast_slice(&lamps)),
            lamp_area: total,
            samples,
            cover,
            mesh,
            ao: None,
        })
    }

    /// Run `pipeline` over `count` items in a dispatch of `groups` workgroups,
    /// with `bind` giving its bindings from 2 up, and read back `out_bytes` of
    /// its output, which is the binding `out_binding`.
    fn run(
        &self,
        pipeline: &wgpu::ComputePipeline,
        loaded: &Loaded,
        bind: &[(u32, &wgpu::Buffer)],
        out_binding: u32,
        out_bytes: u64,
        groups: (u32, u32),
    ) -> Result<Vec<u8>, String> {
        // Both start full of UNWRITTEN, so a dispatch or copy the GPU drops
        // without an error shows in what comes back.
        let unwritten = |label, usage| {
            let b = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some(label),
                size: out_bytes,
                usage,
                mapped_at_creation: true,
            });
            b.get_mapped_range_mut(..)
                .expect("a new buffer is mapped")
                .copy_from_slice(&UNWRITTEN.to_le_bytes().repeat(out_bytes as usize / 4));
            b.unmap();
            b
        };
        let out = unwritten(
            "out",
            wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
        );
        let read = unwritten(
            "read",
            wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST,
        );
        let mut entries = vec![
            wgpu::BindGroupEntry {
                binding: 0,
                resource: loaded.nodes.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: loaded.tris.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: out_binding,
                resource: out.as_entire_binding(),
            },
        ];
        for (b, buf) in bind {
            entries.push(wgpu::BindGroupEntry {
                binding: *b,
                resource: buf.as_entire_binding(),
            });
        }
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(0),
            entries: &entries,
        });
        let mut enc = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor::default());
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(groups.0, groups.1, 1);
        }
        enc.copy_buffer_to_buffer(&out, 0, &read, 0, out_bytes);
        self.queue.submit([enc.finish()]);
        read.map_async(wgpu::MapMode::Read, .., |r| {
            if let Err(e) = r {
                eprintln!("readback failed: {e}");
            }
        });
        self.device
            .poll(wgpu::PollType::wait_indefinitely())
            .expect("the GPU stopped while baking");
        let bytes = read
            .get_mapped_range(..)
            .expect("the readback buffer is mapped")
            .to_vec();
        read.unmap();
        if unfinished(&bytes) {
            return Err("the GPU returned part of a pass unwritten, which happens when other work holds it, so bake with fewer shards".into());
        }
        Ok(bytes)
    }

    fn uniform<T: Pod>(&self, value: &T) -> wgpu::Buffer {
        self.device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("params"),
                contents: bytemuck::bytes_of(value),
                usage: wgpu::BufferUsages::UNIFORM,
            })
    }

    /// Per sample in `samples`, as vec4s for the shaders.
    fn sample_buffer(&self, samples: &[Sample]) -> wgpu::Buffer {
        let data: Vec<[f32; 4]> = samples
            .iter()
            .map(|s| [s.origin[0], s.origin[1], s.origin[2], f32::from_bits(s.tri)])
            .collect();
        storage(&self.device, "samples", bytemuck::cast_slice(&data))
    }

    /// The AO, sky above and overhang maps, each a float per texel, padded.
    pub fn shape(&self, l: &mut Loaded, s: &ShapeSettings) -> Result<[Vec<f32>; 3], String> {
        let texels = l.mesh.w * l.mesh.h;
        let mut ao = vec![1.0f32; texels];
        let mut sky = vec![1.0f32; texels];
        let mut over = vec![-1.0f32; texels];
        for (c, chunk) in l.samples.chunks(self.chunk).enumerate() {
            let params = self.uniform(&ShapeParams {
                count: chunk.len() as u32,
                ao_rays: s.ao_rays,
                sky_rays: s.sky_rays,
                seed: c as u32,
                ao_reach: s.ao_reach,
                sky_reach: s.sky_reach,
                over_reach: s.over_reach,
                ground: l.mesh.ground,
            });
            let samples = self.sample_buffer(chunk);
            let bytes = self.run(
                &self.shape,
                l,
                &[(2, &samples), (3, &l.tri_info), (5, &params)],
                4,
                chunk.len() as u64 * 16,
                ((chunk.len() as u32).div_ceil(64), 1),
            )?;
            let got: &[[f32; 4]] = bytemuck::cast_slice(&bytes);
            for (s, v) in chunk.iter().zip(got) {
                let t = s.texel as usize;
                ao[t] = v[0];
                sky[t] = v[1];
                over[t] = v[2];
            }
        }
        let (w, h) = (l.mesh.w, l.mesh.h);
        for m in [&mut ao, &mut sky, &mut over] {
            mesh::pad(w, h, &l.cover, m, 1);
        }
        l.ao = Some(ao.clone());
        Ok([ao, sky, over])
    }

    /// The most colourways `light` takes in one call.
    pub fn max_batch(&self) -> usize {
        self.max_batch
    }

    /// The light on each of `colours`, which are colourways of one shape group,
    /// each from per vertex linear colours: the sky light with one bounce,
    /// then the lamp light, each RGB per texel, padded. Each ray is traced once
    /// for all of them, and each colourway sums what the rays hit in the order
    /// it would alone, so it gets the light it gets alone.
    /// `emission`, RGB per texel, is light surfaces give off, such as lit
    /// windows, which the bounce carries to what is near them.
    pub fn light(
        &self,
        l: &Loaded,
        colours: &[&[f32]],
        emission: Option<&[f32]>,
        s: &LightSettings,
    ) -> Result<Vec<[Vec<f32>; 2]>, String> {
        if colours.is_empty() || colours.len() > self.max_batch {
            return Err(format!(
                "light takes 1 to {} colourways at once, not {}",
                self.max_batch,
                colours.len()
            ));
        }
        if emission.is_some_and(|e| e.len() != l.mesh.w * l.mesh.h * 3) {
            return Err("the emission map does not match the atlas".into());
        }
        let emission_buf = storage(
            &self.device,
            "emission",
            bytemuck::cast_slice(emission.unwrap_or(&[])),
        );
        let Some(ao) = &l.ao else {
            return Err("light needs the shape pass first".into());
        };
        let verts = l.mesh.kind.len();
        if colours.iter().any(|c| c.len() != verts * 3) {
            return Err("the colour file does not match the model".into());
        }
        // A vertex's colours in every colourway together.
        let padded: Vec<[f32; 4]> = (0..verts)
            .flat_map(|v| {
                colours
                    .iter()
                    .map(move |c| [c[v * 3], c[v * 3 + 1], c[v * 3 + 2], 0.0])
            })
            .collect();
        let colour_buf = storage(&self.device, "colours", bytemuck::cast_slice(&padded));
        drop(padded);
        let ao_buf = storage(&self.device, "ao", bytemuck::cast_slice(ao));
        let texels = l.mesh.w * l.mesh.h;
        let batch = colours.len();
        let light = self.light[batch - 1].get_or_init(|| {
            pipeline(
                &self.device,
                "light",
                &format!("const NB: u32 = {batch}u;\n{}", include_str!("light.wgsl")),
            )
        });
        let mut sky = vec![vec![1.0f32; texels * 3]; batch];
        let mut lamp = vec![vec![0.0f32; texels * 3]; batch];
        let texel = 1.0 / l.mesh.density;
        for (c, chunk) in l.samples.chunks(self.chunk).enumerate() {
            let params = self.uniform(&LightParams {
                count: chunk.len() as u32,
                bounce_rays: s.bounce_rays,
                lamps: l.lamp_count,
                lamp_samples: s.lamp_samples,
                reach: s.reach,
                ground: l.mesh.ground,
                ground_albedo: s.ground_albedo,
                lamp_power: s.lamp_power,
                atlas_w: l.mesh.w as u32,
                atlas_h: l.mesh.h as u32,
                // A lamp sample closer than two texels lights as if two texels away, so it cannot flare.
                min_d2: 4.0 * texel * texel,
                lamp_area: l.lamp_area,
                // The chunk's number, whatever the batch, so a colourway gets the same rays alone.
                seed: c as u32,
                has_emission: emission.is_some() as u32,
                pad: [0; 2],
            });
            let samples = self.sample_buffer(chunk);
            let bytes = self.run(
                light,
                l,
                &[
                    (2, &samples),
                    (3, &l.tri_info),
                    (4, &l.uvs),
                    (5, &colour_buf),
                    (6, &ao_buf),
                    (7, &l.lamps),
                    (9, &params),
                    (10, &emission_buf),
                ],
                8,
                (batch * chunk.len()) as u64 * 32,
                ((chunk.len() as u32).div_ceil(64), 1),
            )?;
            let got: &[[f32; 4]] = bytemuck::cast_slice(&bytes);
            for b in 0..batch {
                let at = b * chunk.len() * 2;
                for (k, s) in chunk.iter().enumerate() {
                    let t = s.texel as usize;
                    let open = ao[t];
                    let mean = got[at + k * 2];
                    let blocked = mean[3] > 0.0;
                    for ch in 0..3 {
                        // The open share sees the sky, the rest sees what blocks it.
                        let seen = if blocked { mean[ch] } else { 0.0 };
                        sky[b][t * 3 + ch] = open + (1.0 - open) * seen;
                        lamp[b][t * 3 + ch] = got[at + k * 2 + 1][ch];
                    }
                }
            }
        }
        let (w, h) = (l.mesh.w, l.mesh.h);
        Ok(sky
            .into_iter()
            .zip(lamp)
            .map(|(mut sky, mut lamp)| {
                mesh::pad(w, h, &l.cover, &mut sky, 3);
                mesh::pad(w, h, &l.cover, &mut lamp, 3);
                [sky, lamp]
            })
            .collect())
    }

    /// A preview picture, RGBA8 straight alpha, `size` square, of the model
    /// wearing `texture`, its atlas as RGBA8.
    pub fn preview(
        &self,
        l: &Loaded,
        texture: &[u8],
        s: &PreviewSettings,
    ) -> Result<Vec<u8>, String> {
        let m = &l.mesh;
        if texture.len() != m.w * m.h * 4 {
            return Err("the texture does not match the atlas".into());
        }
        // The view `preview.ts` takes: from (1, 1, 1) towards the origin, Y up.
        let toward = unit([1.0, 1.0, 1.0]);
        let right = unit(cross([0.0, 1.0, 0.0], toward));
        let up = cross(toward, right);
        let (mut lo, mut hi) = ([f32::INFINITY; 2], [f32::NEG_INFINITY; 2]);
        let mut depth = 0.0f32;
        for &p in m.pos.as_chunks::<3>().0 {
            let (x, y) = (dot(p, right), dot(p, up));
            lo = [lo[0].min(x), lo[1].min(y)];
            hi = [hi[0].max(x), hi[1].max(y)];
            depth = depth.max(dot(p, p).sqrt());
        }
        let size = s.size;
        let scale = size as f32 * 0.92 / (hi[0] - lo[0]).max(hi[1] - lo[1]);
        let centre = [(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0];
        let sun = unit(s.sun);
        let params = self.uniform(&PreviewParams {
            right: [right[0], right[1], right[2], scale],
            up: [up[0], up[1], up[2], centre[0]],
            toward: [toward[0], toward[1], toward[2], centre[1]],
            sun: [sun[0], sun[1], sun[2], s.sun_radius],
            dims: [size, s.samples, m.w as u32, m.h as u32],
            space: [
                m.ground,
                depth * 2.0 + 1.0,
                s.contact_reach,
                0.5 / m.density,
            ],
            more: [7, s.contact_rays, 0, 0],
        });
        let tex = storage(&self.device, "texture", texture);
        let groups = size.div_ceil(8);
        self.run(
            &self.preview,
            l,
            &[(2, &l.tri_info), (3, &l.uvs), (4, &tex), (6, &params)],
            5,
            size as u64 * size as u64 * 4,
            (groups, groups),
        )
    }
}

/// The most samples in one dispatch, so no one dispatch holds the GPU for
/// long. On an M1 Pro, the shape pass at 256 AO rays took 0.64 to 1.40 s per
/// dispatch of this many over capsule-great-stack's 4096 by 4096 atlas.
const CHUNK: usize = 1 << 18;
/// The most colourways one light dispatch takes.
const LIGHT_BATCH: usize = 8;
/// What an output word holds until a shader writes it. As a float it is a NaN
/// whose payload no arithmetic makes. As a preview pixel it is one exact
/// half-transparent colour, which would fail a bake loudly, never silently.
const UNWRITTEN: u32 = 0x7fba_dbad;
/// Whether any word of a pass's output is still UNWRITTEN.
fn unfinished(bytes: &[u8]) -> bool {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .any(|w| u32::from_le_bytes(*w) == UNWRITTEN)
}
/// The traversal stack's length in `trace.wgsl`.
const TRACE_STACK: usize = 64;

#[cfg(test)]
mod tests {
    use super::*;

    /// A 1 by 1 floor, unwrapped onto 64 by 64 texels, with a roof over its
    /// left half at height 0.1 facing down, unwrapped beside it.
    fn floor_and_roof() -> Mesh {
        let mut pos = vec![
            0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 0.0, 1.0, //
            0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 0.0,
        ];
        pos.extend([
            0.0, 0.1, 0.0, 0.5, 0.1, 1.0, 0.0, 0.1, 1.0, //
            0.0, 0.1, 0.0, 0.5, 0.1, 0.0, 0.5, 0.1, 1.0,
        ]);
        let mut nor = [0.0, 1.0, 0.0].repeat(6);
        nor.extend([0.0, -1.0, 0.0].repeat(6));
        let mut uv = vec![0.0, 0.0, 0.0, 8.0, 8.0, 8.0, 0.0, 0.0, 8.0, 8.0, 8.0, 0.0];
        uv.extend([
            8.0, 0.0, 12.0, 8.0, 8.0, 8.0, 8.0, 0.0, 12.0, 0.0, 12.0, 8.0,
        ]);
        Mesh {
            pos,
            nor,
            uv: uv.iter().map(|x| x * 8.0).collect(),
            kind: vec![0.0; 12],
            w: 128,
            h: 64,
            density: 64.0,
            ground: -1.0,
        }
    }

    #[test]
    #[ignore = "needs a GPU"]
    fn the_floor_under_the_roof_is_darker_and_takes_its_colour() {
        let g = Gpu::new().unwrap();
        let mut l = g.load(floor_and_roof()).unwrap();
        let [ao, sky, over] = l_shape(&g, &mut l);
        // Texel (8, 32) is under the roof, texel (48, 32) is in the open.
        let under = 32 * 128 + 8;
        let open = 32 * 128 + 48;
        assert!(ao[under] < 0.5, "ao under the roof {}", ao[under]);
        assert!(ao[open] > 0.6, "ao in the open {}", ao[open]);
        assert!(sky[under] < sky[open]);
        assert!(over[under] > 0.0 && over[under] < 0.2);
        assert_eq!(over[open], -1.0);
        // A red roof tints the floor under it red.
        let mut colours = [0.9f32, 0.1, 0.1].repeat(12);
        colours[..18].copy_from_slice(&[0.5f32; 18]);
        let [light, lamp] = light_alone(
            &g,
            &l,
            &colours,
            None,
            &LightSettings {
                bounce_rays: 64,
                reach: 0.3,
                ground_albedo: 0.25,
                lamp_samples: 8,
                lamp_power: 1.0,
            },
        );
        assert!(light[under * 3] > light[under * 3 + 1] * 1.5);
        assert!(lamp.iter().all(|&x| x == 0.0));
        // The roof as a lamp lights the floor under it, and nothing in the open.
        let mut glowing = floor_and_roof();
        for k in &mut glowing.kind[6..] {
            *k = -1.0;
        }
        let mut lit = g.load(glowing).unwrap();
        l_shape(&g, &mut lit);
        let [_, lamp] = light_alone(
            &g,
            &lit,
            &colours,
            None,
            &LightSettings {
                bounce_rays: 16,
                reach: 0.3,
                ground_albedo: 0.25,
                lamp_samples: 64,
                lamp_power: 1.0,
            },
        );
        assert!(
            lamp[under * 3] > 0.1,
            "lamp light under the roof {}",
            lamp[under * 3]
        );
        assert!(lamp[under * 3] > lamp[under * 3 + 1] * 2.0);
        assert!(lamp[open * 3] < lamp[under * 3] / 2.0);
        // A glowing roof, given as emission, brightens the floor under it.
        let settings = LightSettings {
            bounce_rays: 16,
            reach: 0.3,
            ground_albedo: 0.25,
            lamp_samples: 8,
            lamp_power: 1.0,
        };
        let [dark, _] = light_alone(&g, &l, &colours, None, &settings);
        let glow = vec![2.0f32; 128 * 64 * 3];
        let [bright, _] = light_alone(&g, &l, &colours, Some(&glow), &settings);
        assert!(bright[under * 3] > dark[under * 3] + 0.2);
        assert!(g
            .light(&l, &[&colours], Some(&glow[3..]), &settings)
            .is_err());
        let img = g
            .preview(
                &l,
                &[200u8; 128 * 64 * 4],
                &PreviewSettings {
                    size: 32,
                    samples: 2,
                    sun: [-0.6, 0.55, 0.55],
                    sun_radius: 0.03,
                    contact_rays: 4,
                    contact_reach: 0.3,
                },
            )
            .unwrap();
        assert_eq!(img.len(), 32 * 32 * 4);
        assert!(img.chunks(4).any(|p| p[3] == 255));
        assert!(img.chunks(4).any(|p| p[3] == 0));
    }

    fn light_alone(
        g: &Gpu,
        l: &Loaded,
        colours: &[f32],
        emission: Option<&[f32]>,
        s: &LightSettings,
    ) -> [Vec<f32>; 2] {
        g.light(l, &[colours], emission, s).unwrap().remove(0)
    }

    /// Colourways lit together get the bits each gets lit alone, with lamps and
    /// emission in play and a chunk size that splits the samples in several.
    #[test]
    #[ignore = "needs a GPU"]
    fn colourways_lit_together_match_each_lit_alone() {
        let mut g = Gpu::new().unwrap();
        let mut glowing = floor_and_roof();
        for k in &mut glowing.kind[6..] {
            *k = -1.0;
        }
        let mut l = g.load(glowing).unwrap();
        l_shape(&g, &mut l);
        // Three chunks, whose seeds differ.
        g.chunk = l.samples.len().div_ceil(3);
        let sets: Vec<Vec<f32>> = (0..g.max_batch().min(5))
            .map(|n| {
                (0..12)
                    .flat_map(|v| {
                        let x = (n * 12 + v) as f32;
                        [(x * 0.37).fract(), (x * 0.61).fract(), (x * 0.83).fract()]
                    })
                    .collect()
            })
            .collect();
        assert!(sets.len() >= 2, "the GPU takes {} at once", g.max_batch());
        let emission: Vec<f32> = (0..128 * 64 * 3).map(|i| (i % 7) as f32 * 0.3).collect();
        let settings = LightSettings {
            bounce_rays: 16,
            reach: 0.3,
            ground_albedo: 0.25,
            lamp_samples: 16,
            lamp_power: 1.0,
        };
        for emission in [None, Some(emission.as_slice())] {
            let refs: Vec<&[f32]> = sets.iter().map(|s| s.as_slice()).collect();
            let together = g.light(&l, &refs, emission, &settings).unwrap();
            assert_eq!(together.len(), sets.len());
            for (set, got) in sets.iter().zip(&together) {
                let alone = light_alone(&g, &l, set, emission, &settings);
                for (a, b) in alone.iter().zip(got) {
                    let same = a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits());
                    assert!(same, "a colourway lit together differs from lit alone");
                }
            }
            // The sets differ, or the test proves nothing.
            assert_ne!(together[0][0], together[1][0]);
            assert_ne!(together[0][1], together[1][1]);
        }
        assert!(g.light(&l, &[], None, &settings).is_err());
    }

    fn l_shape(g: &Gpu, l: &mut Loaded) -> [Vec<f32>; 3] {
        g.shape(
            l,
            &ShapeSettings {
                ao_rays: 64,
                ao_reach: 0.3,
                sky_rays: 64,
                sky_reach: 2.0,
                over_reach: 1.0,
            },
        )
        .unwrap()
    }

    #[test]
    fn an_unwritten_word_marks_a_pass_unfinished() {
        let mut bytes = 1.0f32.to_le_bytes().repeat(8);
        assert!(!unfinished(&bytes));
        bytes[12..16].copy_from_slice(&UNWRITTEN.to_le_bytes());
        assert!(unfinished(&bytes));
    }
}
