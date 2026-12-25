//! A heightmap `mapcompile` cannot take as it is, written as one it can (issue
//! #6093): a `.raw` or `.r16` file, or an image larger than the texture's size
//! divided by 8, plus 1. The author's own file is never touched.

use std::path::{Path, PathBuf};

use image::{ImageBuffer, ImageDecoder, ImageReader, Luma};
use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::project_files;
use crate::sidecar::CompileOpts;

/// The converted heightmap, in the project's folder.
pub const WRITTEN_FILE: &str = "coilbox-height.png";

/// What [`WRITTEN_FILE`] was made from, beside it, so an unchanged source is not
/// converted again.
const RECORD_FILE: &str = "coilbox-height.json";

pub type Words = ImageBuffer<Luma<u16>, Vec<u16>>;

/// How a larger image is shrunk.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Filter {
    #[default]
    Nearest,
    Bilinear,
    Lanczos,
    Median,
    Flat,
}

/// What Compile is to convert with, when the heightmap needs converting.
#[derive(Debug, Clone, Deserialize)]
pub struct Convert {
    /// The project's folder, which the image is written to.
    pub folder: String,
    #[serde(default)]
    pub filter: Filter,
}

#[derive(Debug, PartialEq, Deserialize, Serialize)]
struct Record {
    source: String,
    stamp: String,
    filter: Filter,
    width: u32,
    height: u32,
    /// The written file's own stamp, so a file changed since is written again.
    written: String,
}

pub fn is_raw(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("raw") || e.eq_ignore_ascii_case("r16"))
}

/// The samples a heightmap has for a texture `texture` pixels across.
fn samples(texture: u32) -> u32 {
    texture / 8 + 1
}

/// Whether `source` has to be converted for a texture of `texture` pixels. An
/// image of the right size, or a smaller one, is left to `mapcompile`, as is one
/// that cannot be read, so it can say why.
pub fn needs_converting(source: &Path, texture: (u32, u32)) -> bool {
    if is_raw(source) {
        return true;
    }
    let (width, height) = (samples(texture.0), samples(texture.1));
    dimensions(source).is_ok_and(|(w, h)| w >= width && h >= height && (w, h) != (width, height))
}

pub(crate) fn dimensions(path: &Path) -> image::ImageResult<(u32, u32)> {
    let mut reader = ImageReader::open(path)?.with_guessed_format()?;
    reader.no_limits();
    Ok(reader.into_decoder()?.dimensions())
}

/// A raw file's words, low byte first, one channel and no header.
fn read_raw(source: &Path, texture: (u32, u32)) -> Result<Words, String> {
    let (width, height) = (samples(texture.0), samples(texture.1));
    let bytes =
        std::fs::read(source).map_err(|e| format!("could not read {}: {e}", source.display()))?;
    let expected = width as usize * height as usize * 2;
    if bytes.len() != expected {
        return Err(format!(
            "This raw heightmap is {} bytes. A {} by {} texture needs {width} by {height} 16 bit samples, which is exactly {expected} bytes.",
            bytes.len(),
            texture.0,
            texture.1,
        ));
    }
    let words = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|b| u16::from_le_bytes(*b))
        .collect();
    Ok(Words::from_raw(width, height, words).expect("the length was checked"))
}

/// The samples of the heightmap at `source`, for a texture of `texture` pixels.
pub fn read(source: &Path, texture: (u32, u32)) -> Result<Words, String> {
    if is_raw(source) {
        return read_raw(source, texture);
    }
    crate::open_image(source)
        .map(|image| image.into_luma16())
        .map_err(|e| format!("could not read {}: {e}", source.display()))
}

/// The samples that Compile is given of the heightmap at `source`: those of [`read`], or of
/// the file that [`convert`] writes for one that is too large.
pub(crate) fn read_as_compiled(
    source: &Path,
    texture: (u32, u32),
    filter: Filter,
) -> Result<Words, String> {
    let words = read(source, texture)?;
    if is_raw(source) || !needs_converting(source, texture) {
        return Ok(words);
    }
    Ok(shrink(
        &words,
        samples(texture.0),
        samples(texture.1),
        filter,
    ))
}

/// Along one axis, the source pixel at the centre of target sample `at` of
/// `count`. The samples sit on the corners of the heightmap's squares, so the
/// first and last are centred on the image's edges.
fn centre(at: u32, count: u32, length: u32) -> i64 {
    (u64::from(at) * u64::from(length) / u64::from(count - 1).max(1)) as i64
}

/// The `side` by `side` pixels around a sample's centre, sorted, the image's
/// edge pixels repeated past it.
fn window(source: &Words, x: i64, y: i64, side: i64, into: &mut Vec<u16>) {
    let (w, h) = (i64::from(source.width()), i64::from(source.height()));
    into.clear();
    for dy in -side / 2..side / 2 {
        for dx in -side / 2..side / 2 {
            let px = (x + dx).clamp(0, w - 1) as u32;
            let py = (y + dy).clamp(0, h - 1) as u32;
            into.push(source.get_pixel(px, py).0[0]);
        }
    }
    into.sort_unstable();
}

/// The value at least 16 of 64 sorted pixels hold, the higher of two that tie,
/// or else the middle one. PyMapConv's histogram filter.
fn flat_step(sorted: &[u16]) -> u16 {
    let mut best = (0, sorted[0]);
    for run in sorted.chunk_by(|a, b| a == b) {
        if run.len() >= best.0 {
            best = (run.len(), run[0]);
        }
    }
    if best.0 >= 16 {
        best.1
    } else {
        sorted[sorted.len() / 2]
    }
}

/// The source pixels and their weights for each of `count` samples along an
/// axis `length` pixels long, with a filter `support` samples wide.
fn weights(count: u32, length: u32, support: f64, kernel: fn(f64) -> f64) -> Vec<Vec<(u32, f32)>> {
    let scale = f64::from(length) / f64::from(count - 1).max(1.0);
    (0..count)
        .map(|at| {
            let middle = f64::from(at) * scale;
            let reach = support * scale;
            let from = (middle - reach).floor() as i64;
            let to = (middle + reach).ceil() as i64;
            let mut taken: Vec<(u32, f64)> = (from..to)
                .map(|x| {
                    let weight = kernel((x as f64 + 0.5 - middle) / scale);
                    (x.clamp(0, i64::from(length) - 1) as u32, weight)
                })
                .collect();
            let total: f64 = taken.iter().map(|t| t.1).sum();
            taken.retain(|t| t.1 != 0.0);
            taken
                .into_iter()
                .map(|(x, w)| (x, (w / total) as f32))
                .collect()
        })
        .collect()
}

fn triangle(x: f64) -> f64 {
    (1.0 - x.abs()).max(0.0)
}

fn lanczos3(x: f64) -> f64 {
    let sinc = |x: f64| {
        if x == 0.0 {
            1.0
        } else {
            let a = x * std::f64::consts::PI;
            a.sin() / a
        }
    };
    if x.abs() < 3.0 {
        sinc(x) * sinc(x / 3.0)
    } else {
        0.0
    }
}

fn smooth(source: &Words, width: u32, height: u32, support: f64, kernel: fn(f64) -> f64) -> Words {
    let across = weights(width, source.width(), support, kernel);
    let down = weights(height, source.height(), support, kernel);
    let mut rows = vec![0f32; width as usize * source.height() as usize];
    for (y, row) in rows.chunks_exact_mut(width as usize).enumerate() {
        for (out, taken) in row.iter_mut().zip(&across) {
            *out = taken
                .iter()
                .map(|&(x, w)| w * f32::from(source.get_pixel(x, y as u32).0[0]))
                .sum();
        }
    }
    Words::from_fn(width, height, |x, y| {
        let value: f32 = down[y as usize]
            .iter()
            .map(|&(row, w)| w * rows[row as usize * width as usize + x as usize])
            .sum();
        Luma([value.round().clamp(0.0, 65535.0) as u16])
    })
}

/// `source` shrunk to `width` by `height` samples, sample `i` centred where
/// PyMapConv centres it: on pixel `8i` of an image the texture's size.
fn shrink(source: &Words, width: u32, height: u32, filter: Filter) -> Words {
    let side = match filter {
        Filter::Bilinear => return smooth(source, width, height, 1.0, triangle),
        Filter::Lanczos => return smooth(source, width, height, 3.0, lanczos3),
        Filter::Nearest => 0,
        Filter::Median => 4,
        Filter::Flat => 8,
    };
    let mut taken = Vec::with_capacity((side * side) as usize);
    Words::from_fn(width, height, |x, y| {
        let cx = centre(x, width, source.width());
        let cy = centre(y, height, source.height());
        Luma([match filter {
            Filter::Median => {
                window(source, cx, cy, side, &mut taken);
                taken[taken.len() / 2]
            }
            Filter::Flat => {
                window(source, cx, cy, side, &mut taken);
                flat_step(&taken)
            }
            _ => {
                let px = cx.min(i64::from(source.width()) - 1) as u32;
                let py = cy.min(i64::from(source.height()) - 1) as u32;
                source.get_pixel(px, py).0[0]
            }
        }])
    })
}

pub(crate) fn same_file(a: &Path, b: &Path) -> bool {
    matches!(
        (std::fs::canonicalize(a), std::fs::canonicalize(b)),
        (Ok(a), Ok(b)) if a == b
    )
}

/// Make [`WRITTEN_FILE`] in `folder` from `source` for a texture of `texture`
/// pixels, unless the one there was made from the same file, unchanged, with the
/// same filter. Answers its path.
pub fn convert(
    source: &Path,
    texture: (u32, u32),
    filter: Filter,
    folder: &Path,
) -> Result<PathBuf, String> {
    let path = folder.join(WRITTEN_FILE);
    if same_file(source, &path) {
        return Err(format!(
            "{WRITTEN_FILE} is where the converted heightmap is written. Rename your heightmap."
        ));
    }
    let raw = is_raw(source);
    let stamp =
        crate::file_stamp(source).ok_or_else(|| format!("could not read {}", source.display()))?;
    let mut record = Record {
        source: source.to_string_lossy().into_owned(),
        stamp,
        // A raw file is not filtered, so changing the filter leaves it alone.
        filter: if raw { Filter::default() } else { filter },
        width: samples(texture.0),
        height: samples(texture.1),
        written: String::new(),
    };
    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    if let (Some(last), Some(written)) = (last, crate::file_stamp(&path)) {
        record.written = written;
        if last == record {
            return Ok(path);
        }
    }

    let words = if raw {
        read_raw(source, texture)?
    } else {
        shrink(
            &read(source, texture)?,
            record.width,
            record.height,
            record.filter,
        )
    };
    let mut png = std::io::Cursor::new(Vec::new());
    words
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| format!("could not encode the heightmap: {e}"))?;
    project_files::write(archive_root(folder), &path, png.into_inner())?;
    record.written = crate::file_stamp(&path).unwrap_or_default();
    let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
    project_files::write(archive_root(folder), &record_path, json)?;
    Ok(path)
}

/// The compile's options with the heightmap `mapcompile` is to read.
pub fn apply(
    mut opts: CompileOpts,
    with: Option<Convert>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
    let (Some(with), Some(source)) = (with, &opts.heightmap) else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(source);
    // A texture that cannot be read is left for `mapcompile` to report.
    let Ok(texture) = dimensions(&out_dir.join(&opts.maintexture)) else {
        return Ok(opts);
    };
    if !needs_converting(&source, texture) {
        return Ok(opts);
    }
    let folder = Path::new(&with.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let written = convert(&source, texture, with.filter, folder)?;
    opts.heightmap = Some(written.to_string_lossy().into_owned());
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-heightmap-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read(path: &Path) -> Words {
        image::open(path).unwrap().into_luma16()
    }

    /// A 16 by 16 texture's 3 by 3 heightmap.
    fn raw_bytes() -> Vec<u8> {
        (0u16..9)
            .flat_map(|i| (i * 7000 + 1).to_le_bytes())
            .collect()
    }

    #[test]
    fn a_raw_file_is_read_as_the_values_written() {
        let dir = folder("raw");
        let source = dir.join("h.R16");
        std::fs::write(&source, raw_bytes()).unwrap();
        let written = convert(&source, (16, 16), Filter::Nearest, &dir).unwrap();
        let want: Vec<u16> = (0..9).map(|i| i * 7000 + 1).collect();
        assert_eq!(read(&written).into_raw(), want);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_raw_file_one_byte_short_is_refused_with_the_size_expected() {
        let dir = folder("short");
        let source = dir.join("h.raw");
        std::fs::write(&source, &raw_bytes()[..17]).unwrap();
        let refused = convert(&source, (16, 16), Filter::Nearest, &dir).unwrap_err();
        assert!(refused.contains("exactly 18 bytes"), "{refused}");
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A 64 by 64 image, flat but for one tall pixel at the centre of the
    /// middle sample's block.
    fn spike(dir: &Path) -> PathBuf {
        let source = dir.join("big.png");
        Words::from_fn(64, 64, |x, y| {
            Luma([if (x, y) == (32, 32) { 60000 } else { 1000 }])
        })
        .save(&source)
        .unwrap();
        source
    }

    #[test]
    fn nearest_keeps_a_spike_at_a_blocks_centre_and_median_removes_it() {
        let dir = folder("spike");
        let source = spike(&dir);
        let written = convert(&source, (64, 64), Filter::Nearest, &dir).unwrap();
        let near = read(&written);
        assert_eq!(near.dimensions(), (9, 9));
        assert_eq!(near.get_pixel(4, 4).0[0], 60000);
        convert(&source, (64, 64), Filter::Median, &dir).unwrap();
        assert!(read(&written).pixels().all(|p| p.0[0] == 1000));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_written_file_has_16_bits_a_pixel() {
        let dir = folder("bits");
        let source = dir.join("big.png");
        image::GrayImage::from_pixel(64, 64, Luma([128]))
            .save(&source)
            .unwrap();
        for filter in [
            Filter::Nearest,
            Filter::Bilinear,
            Filter::Lanczos,
            Filter::Median,
            Filter::Flat,
        ] {
            let written = convert(&source, (64, 64), filter, &dir).unwrap();
            let image = image::open(&written).unwrap();
            assert_eq!(image.color(), image::ColorType::L16, "{filter:?}");
            let words = image.into_luma16();
            assert!(
                words.pixels().all(|p| p.0[0] == 128 * 257),
                "{filter:?} moved a flat image"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_smooth_filter_is_centred_where_nearest_is() {
        // A ramp of 100 a pixel, so a sample's value says where it was taken.
        let ramp = Words::from_fn(64, 64, |x, _| Luma([x as u16 * 100]));
        for filter in [Filter::Bilinear, Filter::Lanczos] {
            let out = shrink(&ramp, 9, 9, filter);
            // Sample 4 is centred on the corner before pixel 32, at 31.5.
            assert_eq!(out.get_pixel(4, 4).0[0], 3150, "{filter:?}");
        }
    }

    #[test]
    fn flat_steps_takes_the_common_value_and_otherwise_the_middle_one() {
        let mut step: Vec<u16> = (0..48).collect();
        step.extend([500; 16]);
        step.sort_unstable();
        assert_eq!(flat_step(&step), 500);
        let spread: Vec<u16> = (0..64).collect();
        assert_eq!(flat_step(&spread), 32);
    }

    #[test]
    fn an_unchanged_file_is_not_converted_again() {
        let dir = folder("again");
        let source = spike(&dir);
        let written = convert(&source, (64, 64), Filter::Nearest, &dir).unwrap();
        let first = crate::file_stamp(&written).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        convert(&source, (64, 64), Filter::Nearest, &dir).unwrap();
        assert_eq!(crate::file_stamp(&written).unwrap(), first);

        Words::from_pixel(64, 64, Luma([5])).save(&source).unwrap();
        convert(&source, (64, 64), Filter::Nearest, &dir).unwrap();
        assert!(read(&written).pixels().all(|p| p.0[0] == 5));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_a_raw_file_or_a_larger_image_needs_converting() {
        let dir = folder("needs");
        let save = |name: &str, side: u32| {
            let path = dir.join(name);
            image::GrayImage::new(side, side).save(&path).unwrap();
            path
        };
        assert!(!needs_converting(&save("right.png", 9), (64, 64)));
        assert!(!needs_converting(&save("small.png", 8), (64, 64)));
        assert!(needs_converting(&save("big.png", 10), (64, 64)));
        assert!(needs_converting(Path::new("h.raw"), (64, 64)));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_heightmap_named_as_the_written_file_is_not_written_over() {
        let dir = folder("own");
        let source = dir.join(WRITTEN_FILE);
        image::GrayImage::new(64, 64).save(&source).unwrap();
        assert!(convert(&source, (64, 64), Filter::Nearest, &dir).is_err());
        assert_eq!(image::open(&source).unwrap().width(), 64);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_heights_or_their_record_go_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = folder("links");
        let source = spike(&dir);
        let outside = Outside::new();
        outside.link(&dir, &[WRITTEN_FILE, RECORD_FILE]);
        convert(&source, (16, 16), Filter::Nearest, &dir).unwrap();
        outside.is_replaced(&dir, &[WRITTEN_FILE, RECORD_FILE]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
