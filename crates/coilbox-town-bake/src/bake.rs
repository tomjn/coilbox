//! One whole model, in this process: the GPU's trace, the CPU's texture bake
//! on every core, and the PNG files, which are written while the GPU works on
//! the next colourway. `bake.test.ts` writes the job and the model file.

use crate::gpu::{Gpu, LightSettings, PreviewSettings, ShapeSettings as TraceSettings};
use crate::mesh::Mesh;
use crate::pattern::{FacadeJob, Patterns};
use crate::pngout::{self, Mode};
use crate::texels::{self, Atlas, Geometry, Light, ShapeBake, WeatherLevels};
use crate::window::{WallAttributes, Windows};
use serde::Deserialize;
use std::sync::mpsc::{channel, Sender};
use std::time::Instant;
use std::{fs, io};

/// What the GPU traces for a shape.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TraceJob {
    ao_rays: u32,
    ao_reach: f32,
    sky_rays: u32,
    sky_reach: f32,
    over_reach: f32,
}

/// What the GPU traces for each colourway.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LightJob {
    bounce_rays: u32,
    reach: f32,
    ground_albedo: f32,
    lamp_samples: u32,
    lamp_power: f32,
}

/// The preview picture.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PictureJob {
    size: u32,
    samples: u32,
    sun: [f32; 3],
    sun_radius: f32,
    contact_rays: u32,
    contact_reach: f32,
}

/// Where a shape group's normal map goes: the same file in each place.
#[derive(Deserialize)]
struct GroupJob {
    normals: Vec<String>,
}

/// Where a colourway's files go.
#[derive(Deserialize)]
struct ColourwayJob {
    group: usize,
    /// The plain colour texture, left out when nothing reads it.
    texture: Option<String>,
    /// The preview picture, left out with the job's `picture`.
    preview: Option<String>,
    recoil: String,
    recoil2: String,
}

/// Everything `bake` is told, as `package-bake.ts` writes it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    /// The model file.
    mesh: String,
    outpost: bool,
    /// Texels per world unit, as the unwrap computed it, which the model file's single precision cannot hold.
    density: f64,
    /// The ground's height under the model.
    ground: f64,
    samples: f64,
    edge_strength: f64,
    edge_width: f64,
    ao_strength: f64,
    levels: WeatherLevels,
    trace: TraceJob,
    light: LightJob,
    /// The preview pictures. With none, no preview is drawn.
    picture: Option<PictureJob>,
    /// `facade.ts` and `material.ts`'s numbers.
    facade: serde_json::Value,
    /// The AO picture's path, left out when nothing reads it.
    ao: Option<String>,
    /// Write each colourway's `recoil` file as raw RGBA bytes, `w * h * 4` of
    /// them, not as a PNG, for a caller that changes the texture before it
    /// encodes it.
    #[serde(default)]
    raw_colour: bool,
    groups: Vec<GroupJob>,
    colourways: Vec<ColourwayJob>,
}

/// A shape group's lead colourway's attributes.
struct Group {
    pos: Vec<f32>,
    nor: Vec<f32>,
    kind: Vec<f32>,
    openings: Option<Vec<f32>>,
    face_u: Option<Vec<f32>>,
    face_w: Option<Vec<f32>>,
    face_rise: Option<Vec<f32>>,
}

/// A colourway's colours, three per vertex.
struct Colourway {
    group: usize,
    colours: Vec<f32>,
}

/// The model file: "CTB2", the vertex count, atlas width and height, density
/// and ground height as floats, the number of groups and of colourways. Then
/// the first colourway's positions, normals, texel coordinates and kinds. Then
/// each group, a word saying which of openings, faceU, faceW and faceRise
/// follow as bits 0 to 3, its positions, normals, kinds and those it has. Then
/// each colourway's group and colours. All little-endian.
struct Model {
    mesh: Mesh,
    groups: Vec<Group>,
    colourways: Vec<Colourway>,
}

struct Cursor<'a> {
    b: &'a [u8],
    at: usize,
}

impl Cursor<'_> {
    fn bytes(&mut self, n: usize) -> io::Result<&[u8]> {
        let end = self.at + n;
        if end > self.b.len() {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "model file is shorter than its header says",
            ));
        }
        let out = &self.b[self.at..end];
        self.at = end;
        Ok(out)
    }

    fn u32(&mut self) -> io::Result<u32> {
        let b = self.bytes(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f32s(&mut self, n: usize) -> io::Result<Vec<f32>> {
        Ok(self
            .bytes(n * 4)?
            .as_chunks::<4>()
            .0
            .iter()
            .map(|&c| f32::from_le_bytes(c))
            .collect())
    }
}

impl Model {
    fn read(b: &[u8]) -> io::Result<Model> {
        if b.len() < 32 || &b[0..4] != b"CTB2" {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "not a town bake model file",
            ));
        }
        let mut c = Cursor { b, at: 4 };
        let n = c.u32()? as usize;
        let w = c.u32()? as usize;
        let h = c.u32()? as usize;
        let density = f32::from_bits(c.u32()?);
        let ground = f32::from_bits(c.u32()?);
        let groups = c.u32()? as usize;
        let colourways = c.u32()? as usize;
        if !n.is_multiple_of(3) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "vertex count is not a whole number of triangles",
            ));
        }
        let mesh = Mesh {
            pos: c.f32s(n * 3)?,
            nor: c.f32s(n * 3)?,
            uv: c.f32s(n * 2)?,
            kind: c.f32s(n)?,
            w,
            h,
            density,
            ground,
        };
        let mut gs = Vec::with_capacity(groups);
        for _ in 0..groups {
            let flags = c.u32()?;
            let pos = c.f32s(n * 3)?;
            let nor = c.f32s(n * 3)?;
            let kind = c.f32s(n)?;
            let mut opt = |bit: u32| -> io::Result<Option<Vec<f32>>> {
                if flags & (1 << bit) != 0 {
                    c.f32s(n).map(Some)
                } else {
                    Ok(None)
                }
            };
            gs.push(Group {
                pos,
                nor,
                kind,
                openings: opt(0)?,
                face_u: opt(1)?,
                face_w: opt(2)?,
                face_rise: opt(3)?,
            });
        }
        let mut cs = Vec::with_capacity(colourways);
        for _ in 0..colourways {
            let group = c.u32()? as usize;
            cs.push(Colourway {
                group,
                colours: c.f32s(n * 3)?,
            });
        }
        Ok(Model {
            mesh,
            groups: gs,
            colourways: cs,
        })
    }
}

/// Seconds spent per phase, in the order `bake.test.ts` lists them.
#[derive(Default)]
struct Phases {
    ao: f64,
    shape: f64,
    normals: f64,
    light: f64,
    paint: f64,
    preview: f64,
    png: f64,
}

/// Run `f` and add the seconds it took to `slot`.
fn timed<T>(slot: &mut f64, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = f();
    *slot += start.elapsed().as_secs_f64();
    out
}

/// The bytes of light results to hold at once, which sets how many colourways
/// are lit together. Four of the biggest atlas's, which is 4096 by 4096, fit.
const LIGHT_MEMORY: usize = 3 << 29;

type Done = Sender<Result<(), String>>;

/// Encode a picture and write it to each of `paths` on the thread pool, so
/// the GPU can start on the next colourway while the CPU compresses.
fn write_png(
    done: &Done,
    paths: Vec<String>,
    w: usize,
    h: usize,
    px: impl AsRef<[[u8; 4]]> + Send + 'static,
    mode: Mode,
) {
    let done = done.clone();
    rayon::spawn(move || {
        let out = pngout::encode(w, h, px.as_ref(), mode).and_then(|bytes| {
            paths
                .iter()
                .try_for_each(|p| fs::write(p, &bytes).map_err(|e| format!("{p}: {e}")))
        });
        // The receiver outlives every task, so this cannot fail.
        let _ = done.send(out);
    });
}

/// Write the pixels as raw RGBA bytes to each of `paths` on the thread pool.
fn write_raw(done: &Done, paths: Vec<String>, px: impl AsRef<[[u8; 4]]> + Send + 'static) {
    let done = done.clone();
    rayon::spawn(move || {
        let bytes: &[u8] = bytemuck::cast_slice(px.as_ref());
        let out = paths
            .iter()
            .try_for_each(|p| fs::write(p, bytes).map_err(|e| format!("{p}: {e}")));
        let _ = done.send(out);
    });
}

/// Bake the model that the job at `path` describes, and write its PNG files.
/// Answers the seconds each phase took.
pub fn run(g: &Gpu, path: &str) -> Result<String, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let job: Job = serde_json::from_str(&text).map_err(|e| format!("{path}: {e}"))?;
    let bytes = fs::read(&job.mesh).map_err(|e| format!("{}: {e}", job.mesh))?;
    let model = Model::read(&bytes).map_err(|e| format!("{}: {e}", job.mesh))?;
    drop(bytes);
    if job.groups.len() != model.groups.len() || job.colourways.len() != model.colourways.len() {
        return Err("the job and the model file list different groups or colourways".into());
    }
    if job
        .colourways
        .iter()
        .zip(&model.colourways)
        .any(|(j, m)| j.group != m.group)
    {
        return Err("the job and the model file put a colourway in different groups".into());
    }
    let facade: FacadeJob =
        serde_json::from_value(job.facade.clone()).map_err(|e| e.to_string())?;
    let windows: Windows = serde_json::from_value(job.facade.clone()).map_err(|e| e.to_string())?;
    let pat = Patterns::new(&facade, windows);
    let (w, h) = (model.mesh.w, model.mesh.h);
    let mut t = Phases::default();
    let (done, results) = channel();
    let mut spawned = 0usize;

    // The trace.
    let (loaded, [ao, sky, over]) = timed(&mut t.ao, || -> Result<_, String> {
        let mut loaded = g.load(model.mesh)?;
        let maps = g.shape(
            &mut loaded,
            &TraceSettings {
                ao_rays: job.trace.ao_rays,
                ao_reach: job.trace.ao_reach,
                sky_rays: job.trace.sky_rays,
                sky_reach: job.trace.sky_reach,
                over_reach: job.trace.over_reach,
            },
        )?;
        Ok((loaded, maps))
    })?;
    if let Some(path) = &job.ao {
        let ao_png: Vec<[u8; 4]> = timed(&mut t.png, || texels::ao_image(&ao));
        write_png(&done, vec![path.clone()], w, h, ao_png, Mode::Rgb);
        spawned += 1;
    }

    let atlas = Atlas {
        w,
        h,
        uv: &loaded.mesh.uv,
        density: job.density,
    };
    let light = LightSettings {
        bounce_rays: job.light.bounce_rays,
        reach: job.light.reach,
        ground_albedo: job.light.ground_albedo,
        lamp_samples: job.light.lamp_samples,
        lamp_power: job.light.lamp_power,
    };
    let picture = job.picture.as_ref().map(|p| PreviewSettings {
        size: p.size,
        samples: p.samples,
        sun: p.sun,
        sun_radius: p.sun_radius,
        contact_rays: p.contact_rays,
        contact_reach: p.contact_reach,
    });

    for (gi, group) in model.groups.iter().enumerate() {
        let geometry = Geometry {
            pos: &group.pos,
            nor: &group.nor,
            kind: &group.kind,
            walls: WallAttributes {
                pos: &group.pos,
                openings: group.openings.as_deref(),
                face_u: group.face_u.as_deref(),
                face_w: group.face_w.as_deref(),
                face_rise: group.face_rise.as_deref(),
            },
        };
        let (convex, claims, mut shape, emission) = timed(&mut t.shape, || {
            let convex = texels::convex_edges(&group.pos);
            // Which triangle holds a texel does not depend on the group, but
            // which triangles take weather does, and a texel keeps the last one's.
            let claims = texels::claim(
                &atlas,
                &texels::shaded_triangles(&geometry, &pat, job.outpost),
            );
            let shape: ShapeBake = texels::bake_shape(
                &geometry,
                &atlas,
                &claims,
                &convex,
                &pat,
                &texels::ShapeSettings {
                    outpost: job.outpost,
                    samples: job.samples,
                    edge_strength: job.edge_strength,
                    edge_width: job.edge_width,
                    ao_strength: job.ao_strength,
                    ground: job.ground,
                    levels: job.levels,
                    ao: &ao,
                    sky: &sky,
                    over: &over,
                },
            );
            let emission = texels::window_emission(&shape);
            (convex, claims, shape, emission)
        });
        // The second texture's alpha is 255 so nothing is cut out.
        let mut pbr = std::mem::take(&mut shape.pbr);
        for px in &mut pbr {
            px[3] = 255;
        }
        let in_group: Vec<&ColourwayJob> =
            job.colourways.iter().filter(|c| c.group == gi).collect();
        write_png(
            &done,
            in_group.iter().map(|c| c.recoil2.clone()).collect(),
            w,
            h,
            pbr,
            Mode::Rgba,
        );
        spawned += 1;

        let normals = timed(&mut t.normals, || {
            texels::bake_normals(
                &geometry,
                &atlas,
                &claims,
                &convex,
                &pat,
                job.outpost,
                job.edge_width,
                &ao,
            )
        });
        write_png(
            &done,
            job.groups[gi].normals.clone(),
            w,
            h,
            normals,
            Mode::Rgb,
        );
        spawned += 1;

        // The colourways of a group share their rays, so the GPU lights several
        // at once. Each one's light is two floats of three per texel, so how
        // many go together is limited by the memory they take until painted.
        let together = (LIGHT_MEMORY / (w * h * 24)).clamp(1, g.max_batch());
        let members: Vec<usize> = (0..job.colourways.len())
            .filter(|&ci| job.colourways[ci].group == gi)
            .collect();
        for batch in members.chunks(together) {
            let sets: Vec<&[f32]> = batch
                .iter()
                .map(|&ci| model.colourways[ci].colours.as_slice())
                .collect();
            let lit = timed(&mut t.light, || {
                g.light(&loaded, &sets, emission.as_deref(), &light)
            })?;
            for (&ci, [sky_light, lamp]) in batch.iter().zip(lit) {
                let c = &job.colourways[ci];
                let colours = &model.colourways[ci].colours;
                let colour = timed(&mut t.paint, || {
                    texels::paint(
                        w,
                        h,
                        &shape,
                        colours,
                        &Light {
                            sky: &sky_light,
                            lamp: &lamp,
                        },
                        job.ao_strength,
                    )
                });
                let colour = std::sync::Arc::new(colour);
                if let (Some(settings), Some(path)) = (&picture, &c.preview) {
                    let image = timed(&mut t.preview, || {
                        g.preview(&loaded, bytemuck::cast_slice(&colour), settings)
                    })?;
                    let preview: Vec<[u8; 4]> = image.as_chunks::<4>().0.to_vec();
                    let size = settings.size as usize;
                    timed(&mut t.png, || {
                        write_png(&done, vec![path.clone()], size, size, preview, Mode::Rgba)
                    });
                    spawned += 1;
                }
                timed(&mut t.png, || {
                    if let Some(path) = &c.texture {
                        write_png(
                            &done,
                            vec![path.clone()],
                            w,
                            h,
                            ArcPixels(colour.clone()),
                            Mode::Rgb,
                        );
                        spawned += 1;
                    }
                    if job.raw_colour {
                        write_raw(&done, vec![c.recoil.clone()], ArcPixels(colour));
                    } else {
                        write_png(
                            &done,
                            vec![c.recoil.clone()],
                            w,
                            h,
                            ArcPixels(colour),
                            Mode::RgbaClear,
                        );
                    }
                    spawned += 1;
                });
            }
        }
    }

    // Wait for every picture to be written.
    drop(done);
    let mut failed = None;
    timed(&mut t.png, || {
        for result in results.iter().take(spawned) {
            if let Err(e) = result {
                failed.get_or_insert(e);
            }
        }
    });
    if let Some(e) = failed {
        return Err(e);
    }
    Ok(format!(
        "ao={:.2} shape={:.2} normals={:.2} light={:.2} paint={:.2} preview={:.2} png={:.2}",
        t.ao, t.shape, t.normals, t.light, t.paint, t.preview, t.png
    ))
}

/// A picture several files are written from.
struct ArcPixels(std::sync::Arc<Vec<[u8; 4]>>);

impl AsRef<[[u8; 4]]> for ArcPixels {
    fn as_ref(&self) -> &[[u8; 4]] {
        &self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A model file of one triangle, one group with no openings and one colourway.
    fn file() -> Vec<u8> {
        let mut b = b"CTB2".to_vec();
        for v in [3u32, 4, 4] {
            b.extend(v.to_le_bytes());
        }
        b.extend(4.0f32.to_le_bytes());
        b.extend((-1.0f32).to_le_bytes());
        b.extend(1u32.to_le_bytes());
        b.extend(1u32.to_le_bytes());
        let floats =
            |b: &mut Vec<u8>, n: usize, v: f32| (0..n).for_each(|_| b.extend(v.to_le_bytes()));
        // First: positions, normals, texel coordinates, kinds.
        floats(&mut b, 9, 1.0);
        floats(&mut b, 9, 0.0);
        floats(&mut b, 6, 2.0);
        floats(&mut b, 3, 0.0);
        // Group: flags, positions, normals, kinds, faceU.
        b.extend(0b10u32.to_le_bytes());
        floats(&mut b, 9, 1.0);
        floats(&mut b, 9, 0.0);
        floats(&mut b, 3, 0.0);
        floats(&mut b, 3, 7.0);
        // Colourway: group and colours.
        b.extend(0u32.to_le_bytes());
        floats(&mut b, 9, 0.5);
        b
    }

    #[test]
    fn reads_what_the_bake_script_writes() {
        let m = Model::read(&file()).unwrap();
        assert_eq!(
            (m.mesh.w, m.mesh.h, m.mesh.density, m.mesh.ground),
            (4, 4, 4.0, -1.0)
        );
        assert_eq!(m.mesh.uv, vec![2.0; 6]);
        assert_eq!(m.groups.len(), 1);
        assert!(m.groups[0].openings.is_none());
        assert_eq!(m.groups[0].face_u, Some(vec![7.0; 3]));
        assert!(m.groups[0].face_w.is_none());
        assert_eq!(m.colourways[0].colours, vec![0.5; 9]);
    }

    #[test]
    fn a_job_may_leave_out_the_picture_ao_and_plain_texture() {
        let job: Job = serde_json::from_str(
            r#"{"mesh":"m","outpost":false,"density":4,"ground":0,"samples":2,
            "edgeStrength":1,"edgeWidth":1,"aoStrength":1,
            "levels":{"grime":0,"streak":0,"bleach":0,"scuff":0},
            "trace":{"aoRays":1,"aoReach":1,"skyRays":1,"skyReach":1,"overReach":1},
            "light":{"bounceRays":1,"reach":1,"groundAlbedo":1,"lampSamples":1,"lampPower":1},
            "facade":{},"groups":[{"normals":["n"]}],
            "colourways":[{"group":0,"recoil":"a","recoil2":"b"}],
            "rawColour":true}"#,
        )
        .unwrap();
        assert!(job.picture.is_none() && job.ao.is_none() && job.raw_colour);
        assert!(job.colourways[0].texture.is_none() && job.colourways[0].preview.is_none());
    }

    #[test]
    fn refuses_a_short_file_or_the_old_format() {
        let b = file();
        assert!(Model::read(&b[..b.len() - 4]).is_err());
        let mut old = b;
        old[3] = b'1';
        assert!(Model::read(&old).is_err());
    }
}
