//! 8-bit PNG files. Every row is stored with filter type None, which
//! `compare.test.ts` requires so it can read the pixels back without
//! unfiltering.

use png::{BitDepth, ColorType, DeflateCompression, Encoder, Filter};
use rayon::prelude::*;

/// zlib level 3. On a 4096 by 4096 texture it took 0.37 s where level 6 took
/// 0.89 s, for a file 1.4% bigger.
const LEVEL: u8 = 3;

/// How a pixel's four bytes are written.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode {
    /// Red, green and blue only.
    Rgb,
    /// All four.
    Rgba,
    /// Red, green and blue with alpha 0, which Recoil reads as no team colour.
    RgbaClear,
}

/// A PNG file's bytes for `w` by `h` pixels.
pub fn encode(w: usize, h: usize, px: &[[u8; 4]], mode: Mode) -> Result<Vec<u8>, String> {
    if px.len() != w * h {
        return Err("the picture does not match its size".into());
    }
    let (channels, color) = match mode {
        Mode::Rgb => (3, ColorType::Rgb),
        _ => (4, ColorType::Rgba),
    };
    let mut raw = vec![0u8; w * h * channels];
    raw.par_chunks_mut(w * channels)
        .zip(px.par_chunks(w))
        .for_each(|(out, row)| {
            for (o, p) in out.chunks_exact_mut(channels).zip(row) {
                o[..3].copy_from_slice(&p[..3]);
                match mode {
                    Mode::Rgb => {}
                    Mode::Rgba => o[3] = p[3],
                    Mode::RgbaClear => o[3] = 0,
                }
            }
        });
    let mut out = Vec::new();
    let mut e = Encoder::new(&mut out, w as u32, h as u32);
    e.set_color(color);
    e.set_depth(BitDepth::Eight);
    e.set_filter(Filter::NoFilter);
    e.set_deflate_compression(DeflateCompression::Level(LEVEL));
    let fail = |e: png::EncodingError| e.to_string();
    let mut writer = e.write_header().map_err(fail)?;
    writer.write_image_data(&raw).map_err(fail)?;
    writer.finish().map_err(fail)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode(bytes: &[u8]) -> (png::OutputInfo, Vec<u8>) {
        let mut d = png::Decoder::new(std::io::Cursor::new(bytes));
        d.set_transformations(png::Transformations::IDENTITY);
        let mut r = d.read_info().unwrap();
        let mut buf = vec![0; r.output_buffer_size().unwrap()];
        let info = r.next_frame(&mut buf).unwrap();
        (info, buf)
    }

    #[test]
    fn writes_the_pixels_in_each_mode() {
        let px = [[1u8, 2, 3, 4], [5, 6, 7, 8]];
        let (info, rgb) = decode(&encode(2, 1, &px, Mode::Rgb).unwrap());
        assert_eq!(info.color_type, ColorType::Rgb);
        assert_eq!(rgb, [1, 2, 3, 5, 6, 7]);
        let (info, rgba) = decode(&encode(2, 1, &px, Mode::Rgba).unwrap());
        assert_eq!(info.color_type, ColorType::Rgba);
        assert_eq!(rgba, [1, 2, 3, 4, 5, 6, 7, 8]);
        let (_, clear) = decode(&encode(2, 1, &px, Mode::RgbaClear).unwrap());
        assert_eq!(clear, [1, 2, 3, 0, 5, 6, 7, 0]);
    }
}
