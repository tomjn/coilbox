//! Bakes a town model's textures: the GPU traces its light and the CPU turns
//! that into every texture of the model, on all cores. `bake.test.ts` starts
//! it once and sends it one command per line on stdin. It answers each with a
//! line, `ok` and what the command reports, or `error` and the reason:
//!
//! - `bake <job>` reads a job file and the model file it names, and bakes the
//!   whole model: its AO, sky light and bounce, lamp light and preview
//!   pictures from the GPU, and its textures, normal maps and second textures
//!   from the CPU. It writes every PNG to the paths the job gives, and answers
//!   `ok` with the seconds each phase took.

mod bake;
mod bakemath;
mod gpu;
mod mesh;
mod pattern;
mod pngout;
mod texels;
mod v8math;
mod window;

use std::io::{self, BufRead, Write};

fn run(g: &gpu::Gpu, line: &str) -> Result<String, String> {
    let f: Vec<&str> = line.split('\t').collect();
    match f[0] {
        "bake" => bake::run(g, f.get(1).ok_or("missing job path")?),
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
    let stdout = io::stdout();
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.is_empty() {
            continue;
        }
        let reply = match run(&g, &line) {
            Ok(done) => format!("ok {done}"),
            Err(e) => format!("error {e}"),
        };
        let mut out = stdout.lock();
        if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
            break;
        }
    }
}
