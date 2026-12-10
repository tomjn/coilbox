//! Bakes light into the town model package on the GPU. `bake.test.ts` starts
//! it once and sends it one command per line on stdin, fields split by tabs.
//! It answers each with a line, `ok` or `error` and the reason:
//!
//! - `load <model>` reads a model file and puts it on the GPU.
//! - `shape <out> <ao rays> <ao reach> <sky rays> <sky reach> <overhang reach>`
//!   writes the loaded model's AO, sky above and overhang maps.
//! - `light <colours> <out> <bounce rays> <reach> <ground albedo> <lamp samples> <lamp power> <emission>`
//!   writes one colourway's sky light with bounce and its lamp light. `emission`
//!   is a map of the light lit windows give off, or `-` for none.
//! - `preview <texture> <out> <size> <samples> <sun x> <sun y> <sun z> <sun radius> <contact rays> <contact reach>`
//!   writes one colourway's preview picture.
//!
//! Maps are little-endian f32 per texel, one map after the other, and the
//! picture is RGBA8.

mod gpu;
mod mesh;

use std::fs;
use std::io::{self, BufRead, Write};

fn num<T: std::str::FromStr>(f: &[&str], i: usize) -> Result<T, String> {
    f.get(i)
        .ok_or_else(|| format!("missing field {i}"))?
        .parse()
        .map_err(|_| format!("field {i} is not a number"))
}

/// A ray or sample count, which must be at least 1 or the shaders divide by zero.
fn count(f: &[&str], i: usize) -> Result<u32, String> {
    let n: u32 = num(f, i)?;
    if n == 0 {
        return Err(format!("field {i} must be at least 1"));
    }
    Ok(n)
}

fn floats(path: &str) -> Result<Vec<f32>, String> {
    let b = fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    if b.len() % 4 != 0 {
        return Err(format!("{path} is not a list of floats"));
    }
    Ok(b.as_chunks::<4>()
        .0
        .iter()
        .map(|&c| f32::from_le_bytes(c))
        .collect())
}

fn write_maps(path: &str, maps: &[Vec<f32>]) -> Result<(), String> {
    let fail = |e: io::Error| format!("{path}: {e}");
    let mut out = io::BufWriter::new(fs::File::create(path).map_err(fail)?);
    for m in maps {
        out.write_all(bytemuck::cast_slice(m)).map_err(fail)?;
    }
    out.flush().map_err(fail)
}

fn run(g: &gpu::Gpu, loaded: &mut Option<gpu::Loaded>, line: &str) -> Result<(), String> {
    let f: Vec<&str> = line.split('\t').collect();
    match f[0] {
        "load" => {
            // A failed load leaves no model, so nothing bakes the one before it.
            *loaded = None;
            let file =
                fs::File::open(f.get(1).ok_or("missing model path")?).map_err(|e| e.to_string())?;
            let m = mesh::Mesh::read(io::BufReader::new(file)).map_err(|e| e.to_string())?;
            *loaded = Some(g.load(m)?);
            Ok(())
        }
        "shape" => {
            let l = loaded.as_mut().ok_or("no model loaded")?;
            let maps = g.shape(
                l,
                &gpu::ShapeSettings {
                    ao_rays: count(&f, 2)?,
                    ao_reach: num(&f, 3)?,
                    sky_rays: count(&f, 4)?,
                    sky_reach: num(&f, 5)?,
                    over_reach: num(&f, 6)?,
                },
            )?;
            write_maps(f[1], &maps)
        }
        "light" => {
            let l = loaded.as_ref().ok_or("no model loaded")?;
            let colours = floats(f.get(1).ok_or("missing colours path")?)?;
            let emission = match f.get(8) {
                None | Some(&"-") => None,
                Some(p) => Some(floats(p)?),
            };
            let maps = g.light(
                l,
                &colours,
                emission.as_deref(),
                &gpu::LightSettings {
                    bounce_rays: count(&f, 3)?,
                    reach: num(&f, 4)?,
                    ground_albedo: num(&f, 5)?,
                    lamp_samples: count(&f, 6)?,
                    lamp_power: num(&f, 7)?,
                },
            )?;
            write_maps(f.get(2).ok_or("missing out path")?, &maps)
        }
        "preview" => {
            let l = loaded.as_ref().ok_or("no model loaded")?;
            let path = f.get(1).ok_or("missing texture path")?;
            let texture = fs::read(path).map_err(|e| format!("{path}: {e}"))?;
            let img = g.preview(
                l,
                &texture,
                &gpu::PreviewSettings {
                    size: count(&f, 3)?,
                    samples: count(&f, 4)?,
                    sun: [num(&f, 5)?, num(&f, 6)?, num(&f, 7)?],
                    sun_radius: num(&f, 8)?,
                    contact_rays: count(&f, 9)?,
                    contact_reach: num(&f, 10)?,
                },
            )?;
            let out = f.get(2).ok_or("missing out path")?;
            fs::write(out, img).map_err(|e| format!("{out}: {e}"))
        }
        other => Err(format!("unknown command {other:?}")),
    }
}

fn main() {
    let g = match gpu::Gpu::new() {
        Ok(g) => g,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    let mut loaded = None;
    let stdout = io::stdout();
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.is_empty() {
            continue;
        }
        let reply = match run(&g, &mut loaded, &line) {
            Ok(()) => "ok".to_string(),
            Err(e) => format!("error {e}"),
        };
        let mut out = stdout.lock();
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}
