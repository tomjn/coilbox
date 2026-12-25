//! Turn a texture file into an `image::RgbaImage`, and an `RgbaImage` back into
//! PNG bytes.
//!
//! `.dds` is the reason this is a crate rather than a module. Spring games ship
//! most of their art block-compressed, a webview decodes none of it, and two
//! parts of coilbox now have to: the unitsync worker's build pics, header art
//! and faction emblems, and the unit builder's Blender exports, which hand a
//! decoded image to three.js and to Blender's own importers. Neither can reach
//! the other, since the worker is a sidecar binary with no library target, so
//! the decode sits here where both can depend on it.

use base64::Engine;
use image::ImageEncoder;

/// Decode a texture by file extension into an `RgbaImage`, or `None` if the
/// format isn't supported or the bytes don't decode. `.dds` is unpacked here
/// (see [`decode_dds`]), everything else goes through the `image` crate
/// (extension-driven because TGA has no magic bytes).
///
/// `.pcx` is not here. Only build pics are ever one, the decoder is the worker's
/// own, and it has no other caller.
pub fn decode(ext: &str, bytes: &[u8]) -> Option<image::RgbaImage> {
    match ext.to_lowercase().as_str() {
        "dds" => decode_dds(bytes),
        "png" => load_rgba(bytes, image::ImageFormat::Png),
        "jpg" | "jpeg" => load_rgba(bytes, image::ImageFormat::Jpeg),
        "tga" => decode_tga(bytes),
        "bmp" => load_rgba(bytes, image::ImageFormat::Bmp),
        "gif" => load_rgba(bytes, image::ImageFormat::Gif),
        "tif" | "tiff" => decode_tiff(bytes),
        _ => None,
    }
}

/// `picture`, decoded from a map file with extension `ext`, turned the way the
/// engine holds it. `CBitmap::Load` flips every `.dds` outside `unitpics`
/// upside down, so a texture stretched over a whole map, such as a splat
/// distribution, is drawn the other way up from how the file looks, and maps
/// are made for that. Everything else the engine loads as it looks.
pub fn as_the_engine_holds_it(ext: &str, mut picture: image::RgbaImage) -> image::RgbaImage {
    if ext.eq_ignore_ascii_case("dds") {
        image::imageops::flip_vertical_in_place(&mut picture);
    }
    picture
}

/// The longest side a map texture is handed to the 3D map preview at: the
/// `TEXTURE_MAX` the preview already drapes the map's colour at, in
/// `MapPreview3D.tsx`. A map's `detailNormalTex` can be 6144 pixels square,
/// which as a PNG `data:` URL is over 130 MB, and Acidic Quarry 5.17's took the
/// webview down at full size.
pub const PREVIEW_TEXTURE_MAX: u32 = 2048;

/// `picture` shrunk to fit [`PREVIEW_TEXTURE_MAX`] on its longest side, keeping
/// its shape, or as it is when it already fits. Each pixel averages the ones it
/// covers, so a normal map keeps its mean direction.
pub fn fit_for_preview(picture: image::RgbaImage) -> image::RgbaImage {
    let (w, h) = picture.dimensions();
    let longest = w.max(h);
    if longest <= PREVIEW_TEXTURE_MAX {
        return picture;
    }
    let scale = |side: u32| {
        ((u64::from(side) * u64::from(PREVIEW_TEXTURE_MAX)) / u64::from(longest)).max(1) as u32
    };
    image::imageops::resize(
        &picture,
        scale(w),
        scale(h),
        image::imageops::FilterType::Triangle,
    )
}

/// Whether a webview can be relied on to decode this format, given that [`decode`]
/// can. A caller writing a file for the webview to fetch re-encodes these as PNG
/// and passes everything else through.
///
/// `.bmp` and `.tga` are most of what the legacy games ship, 358 and 192 files
/// respectively in Balanced Annihilation. `.tif` is rarer, four files in Basically
/// OTA, and the reason this is a list rather than a pair: macOS's webview decodes a
/// TIFF and Windows's and Linux's do not, so a unit painted with one drew
/// differently depending on the platform (issue #1915).
///
/// `.dds` is deliberately not here. No webview decodes one either, but three's
/// `DDSLoader` does, and decoding a shared 8192 square atlas would cost 256 MiB
/// for one texture where the webview can upload it still compressed.
pub fn needs_webview_transcode(ext: &str) -> bool {
    matches!(ext.to_lowercase().as_str(), "bmp" | "tga" | "tif" | "tiff")
}

fn load_rgba(bytes: &[u8], format: image::ImageFormat) -> Option<image::RgbaImage> {
    Some(
        image::load_from_memory_with_format(bytes, format)
            .ok()?
            .to_rgba8(),
    )
}

/// Decode a TGA, ignoring an attribute-bit count a colour-mapped file has no
/// business carrying.
///
/// Balanced Annihilation's `unittextures/tatex/camoc0200.tga` is 8-bit
/// colour-mapped with a 24-bit colour map, and its image descriptor claims 8
/// attribute bits. An indexed pixel has no channels to put them in and the
/// colour map has no alpha in it either, so the count describes nothing. The
/// `image` crate takes it at its word, works out a colour type of `Unknown(8)`
/// and refuses the file. Eleven `.3do` models in that game are painted with it,
/// and every one of them came out with a grey camouflage patch and a note
/// saying the texture was missing, when the texture was there all along.
///
/// So a file that failed and is colour-mapped is offered once more with the
/// attribute count cleared. Nothing that decodes today goes down this path: it
/// is only reached after the ordinary decode has already failed.
fn decode_tga(bytes: &[u8]) -> Option<image::RgbaImage> {
    if let Some(image) = load_rgba(bytes, image::ImageFormat::Tga) {
        return Some(image);
    }
    // Byte 1 is the colour map type and byte 17 the image descriptor, whose low
    // four bits are the attribute-bit count. Both are in the fixed 18-byte
    // header, so a file too short to hold one is not a TGA to begin with.
    if bytes.len() < 18 || bytes[1] != 1 || bytes[17] & 0x0f == 0 {
        return None;
    }
    let mut retry = bytes.to_vec();
    retry[17] &= 0xf0;
    load_rgba(&retry, image::ImageFormat::Tga)
}

/// Decode a TIFF, reading a fourth sample the file declines to name as alpha.
///
/// Photoshop wrote Basically OTA's four unit textures with an `ExtraSamples` tag
/// of "unspecified" rather than "alpha", and the `tiff` crate takes that at its
/// word: four samples, three of them RGB, the fourth thrown away. The engine does
/// not. DevIL hands Spring all four, and an `.s3o` needs that channel: the
/// team-colour mask on the first texture, the one-bit cut-out on the second. A
/// unit painted with one of these came out with neither (issue #1915).
fn decode_tiff(bytes: &[u8]) -> Option<image::RgbaImage> {
    match name_the_extra_sample_alpha(bytes) {
        Some(named) => load_rgba(&named, image::ImageFormat::Tiff),
        None => load_rgba(bytes, image::ImageFormat::Tiff),
    }
}

/// Rewrite an `ExtraSamples` tag of "unspecified" to "unassociated alpha", or
/// `None` when the file has nothing to rewrite and can be decoded as it is.
///
/// Unassociated rather than associated, because these pixels are not
/// premultiplied. A file that names its extra sample already, or has none at all,
/// is left alone: four samples with no tag decode as RGBA without any help.
///
/// Only the first IFD, and only a tag holding a single value inline, which is how
/// every file of this shape is written. A TIFF stores a one-value SHORT in the
/// first two bytes of the entry's four-byte value field, in both byte orders.
pub fn name_the_extra_sample_alpha(bytes: &[u8]) -> Option<Vec<u8>> {
    const EXTRA_SAMPLES: u16 = 338;
    const UNSPECIFIED: u16 = 0;
    const UNASSOCIATED_ALPHA: u16 = 2;

    let little = match bytes.get(..2)? {
        b"II" => true,
        b"MM" => false,
        _ => return None,
    };
    let short = |at: usize| -> Option<u16> {
        let raw = bytes.get(at..at + 2)?.try_into().ok()?;
        Some(if little {
            u16::from_le_bytes(raw)
        } else {
            u16::from_be_bytes(raw)
        })
    };
    let long = |at: usize| -> Option<u32> {
        let raw = bytes.get(at..at + 4)?.try_into().ok()?;
        Some(if little {
            u32::from_le_bytes(raw)
        } else {
            u32::from_be_bytes(raw)
        })
    };

    if short(2)? != 42 {
        return None;
    }
    let ifd = usize::try_from(long(4)?).ok()?;
    for i in 0..usize::from(short(ifd)?) {
        let entry = ifd + 2 + i * 12;
        if short(entry)? != EXTRA_SAMPLES || long(entry + 4)? != 1 {
            continue;
        }
        if short(entry + 8)? != UNSPECIFIED {
            return None;
        }
        let mut out = bytes.to_vec();
        let named = if little {
            UNASSOCIATED_ALPHA.to_le_bytes()
        } else {
            UNASSOCIATED_ALPHA.to_be_bytes()
        };
        out.get_mut(entry + 8..entry + 10)?.copy_from_slice(&named);
        return Some(out);
    }
    None
}

/// Encode an image as PNG bytes at its own size, alpha kept.
pub fn encode_png(img: &image::RgbaImage) -> Option<Vec<u8>> {
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgba8,
        )
        .ok()?;
    Some(png)
}

/// Encode an image as PNG bytes with no alpha channel at all.
///
/// Not the same as an opaque alpha channel. A reader that finds one samples it,
/// and a Spring unit texture's alpha is a mask rather than transparency, so a
/// reader honouring it draws most of the unit away.
pub fn encode_rgb_png(img: &image::RgbImage) -> Option<Vec<u8>> {
    let mut png = Vec::new();
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgb8,
        )
        .ok()?;
    Some(png)
}

/// Build an `.s3o`'s first texture from a colour picture and an optional
/// team-colour mask, matching the channel layout the engine reads: RGB colour,
/// alpha the team-colour mask. Confirmed against
/// `ModelFragProgGL4.glsl:101`, `mix(texColor1.rgb, teamCol.rgb,
/// texColor1.a)`: alpha is how much of the player's colour shows through, so
/// with no mask it is written 0 everywhere, "draw the colour, no team colour".
///
/// `mask`'s red channel becomes the alpha, on the assumption it is greyscale
/// (red, green and blue equal). A colour image passed here has only its red
/// channel read rather than being converted to luminance, so the result is
/// well defined but is not what a colour picture "looks like" in grey.
///
/// An error names both sizes when `mask` does not match `colour`. Neither side
/// is resampled: a caller composing textures by hand wants to know its layers
/// do not line up, not to have one silently squashed to fit the other.
pub fn compose_texture1(
    colour: &image::RgbaImage,
    mask: Option<&image::RgbaImage>,
) -> Result<image::RgbaImage, String> {
    if let Some(mask) = mask {
        if mask.dimensions() != colour.dimensions() {
            return Err(format!(
                "the team-colour mask is {}x{} and the colour picture is {}x{}; they have to be the same size",
                mask.width(),
                mask.height(),
                colour.width(),
                colour.height(),
            ));
        }
    }
    let mut out = colour.clone();
    match mask {
        Some(mask) => {
            for (px, m) in out.pixels_mut().zip(mask.pixels()) {
                px.0[3] = m.0[0];
            }
        }
        None => {
            for px in out.pixels_mut() {
                px.0[3] = 0;
            }
        }
    }
    Ok(out)
}

/// Build an `.s3o`'s second texture from greyscale glow and reflectivity maps,
/// matching the channel layout `S3OTextureHandler.cpp:38` documents and the
/// model shader reads: red self-illumination (`ModelFragProgGL4.glsl:129`,
/// `light += texColor2.rrr`), green reflectivity (lines 122 and 128). Blue is
/// not read by that shader and is written 0.
///
/// Alpha is the one-bit visibility cutout the same shader thresholds at 0.5
/// (`ModelFragProgGL4.glsl:97`), and neither `glow` nor `reflectivity` supplies
/// one. `existing` is how a cutout survives a rebuild instead: its alpha
/// channel is carried into the result pixel for pixel. `existing` is the
/// unit's current second texture, when it has one. With none, alpha is 255
/// everywhere, which is correct because there is no cutout to lose.
///
/// `existing` not matching the composed size is refused only when it would
/// actually lose something: if every one of its pixels is already fully
/// visible, there is no cutout to carry and the mismatch is silently fine, the
/// same result as if there were no `existing` at all. That keeps the common
/// case, a unit with no cutout, from ever seeing a message about one. A real
/// cutout at a mismatched size is refused rather than misapplied at the wrong
/// coordinates, which would silently cut away the wrong pixels.
///
/// Each of `glow` and `reflectivity`'s red channel is read, on the same
/// greyscale assumption as [`compose_texture1`]'s mask. At least one of the
/// two has to be given, and given both, they have to be the same size.
pub fn compose_texture2(
    glow: Option<&image::RgbaImage>,
    reflectivity: Option<&image::RgbaImage>,
    existing: Option<&image::RgbaImage>,
) -> Result<image::RgbaImage, String> {
    let (width, height) = match (glow, reflectivity) {
        (Some(g), Some(r)) if g.dimensions() != r.dimensions() => {
            return Err(format!(
                "glow is {}x{} and reflectivity is {}x{}; they have to be the same size",
                g.width(),
                g.height(),
                r.width(),
                r.height(),
            ));
        }
        (Some(g), _) => g.dimensions(),
        (None, Some(r)) => r.dimensions(),
        (None, None) => return Err("choose a glow map, a reflectivity map, or both".to_string()),
    };

    let is_fully_visible = |img: &image::RgbaImage| img.pixels().all(|p| p.0[3] == 255);
    let alpha_source = match existing {
        None => None,
        Some(existing) if existing.dimensions() == (width, height) => Some(existing),
        Some(existing) if is_fully_visible(existing) => None,
        Some(existing) => {
            return Err(format!(
                "the existing shading map is {}x{} and has a visibility cutout, but the new one would be {}x{}; make the glow and reflectivity layers this size to keep the cutout",
                existing.width(),
                existing.height(),
                width,
                height,
            ));
        }
    };

    let mut out = image::RgbaImage::new(width, height);
    for y in 0..height {
        for x in 0..width {
            let r = glow.map_or(0, |g| g.get_pixel(x, y).0[0]);
            let g = reflectivity.map_or(0, |m| m.get_pixel(x, y).0[0]);
            let a = alpha_source.map_or(255, |existing| existing.get_pixel(x, y).0[3]);
            out.put_pixel(x, y, image::Rgba([r, g, 0, a]));
        }
    }
    Ok(out)
}

/// Wrap PNG bytes in a base64 `data:` URL, for a caller with nowhere to put a
/// file.
pub fn png_data_url(png: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    )
}

/// Decode a `.dds` into RGBA8: block-compressed BC1/2/3, or the older
/// uncompressed bitmask pixel formats. BC4/5/6/7 and anything behind a DX10
/// header return `None` (treated as unreadable by the caller).
fn decode_dds(bytes: &[u8]) -> Option<image::RgbaImage> {
    let dds = ddsfile::Dds::read(bytes).ok()?;
    let (w, h) = (dds.get_width(), dds.get_height());
    // No format read here has less than half a byte for a pixel. A header that names more
    // of them than that would have the memory for them asked for below.
    let pixels = u64::from(w) * u64::from(h);
    if pixels == 0 || pixels / 2 > dds.data.len() as u64 {
        return None;
    }
    let data = dds.get_data(0).ok()?;
    if let Some(format) = bc_format(dds.get_d3d_format(), dds.get_dxgi_format()) {
        let mut rgba = vec![0u8; (w as usize) * (h as usize) * 4];
        format.decompress(data, w as usize, h as usize, &mut rgba);
        return image::RgbaImage::from_raw(w, h, rgba);
    }
    decode_uncompressed(&dds.header.spf, w, h, data)
}

/// Decode the mip-0 image of an uncompressed `.dds`: a fixed number of bits per
/// pixel, with one bitmask per channel saying where that channel sits inside
/// them. This is how DDS stored pixels before DXT, and how XTA still ships its
/// build pics.
///
/// Any channel the file gives no mask for reads as 0, except alpha, which reads
/// as opaque. That is what `X8R8G8B8` and `R8G8B8` mean.
fn decode_uncompressed(
    spf: &ddsfile::PixelFormat,
    w: u32,
    h: u32,
    data: &[u8],
) -> Option<image::RgbaImage> {
    use ddsfile::PixelFormatFlags;
    if !spf.flags.contains(PixelFormatFlags::RGB) {
        return None;
    }
    let stride = match spf.rgb_bit_count? {
        16 => 2,
        24 => 3,
        32 => 4,
        _ => return None,
    };
    // Mip 0 is first in the layer, so its rows run from the start. An
    // uncompressed row is exactly this wide, with no padding to skip.
    let pitch = (w as usize) * stride;
    if data.len() < pitch * (h as usize) {
        return None;
    }
    let (r, g, b) = (
        channel(spf.r_bit_mask),
        channel(spf.g_bit_mask),
        channel(spf.b_bit_mask),
    );
    let a = if spf.flags.contains(PixelFormatFlags::ALPHA_PIXELS) {
        channel(spf.a_bit_mask)
    } else {
        None
    };
    let mut out = Vec::with_capacity((w as usize) * (h as usize) * 4);
    for row in data[..pitch * (h as usize)].chunks_exact(pitch) {
        for px in row.chunks_exact(stride) {
            let bits = px
                .iter()
                .enumerate()
                .fold(0u32, |acc, (i, byte)| acc | (u32::from(*byte) << (8 * i)));
            out.push(sample(bits, r));
            out.push(sample(bits, g));
            out.push(sample(bits, b));
            out.push(a.map_or(255, |c| sample(bits, Some(c))));
        }
    }
    image::RgbaImage::from_raw(w, h, out)
}

/// A channel's shift and full-scale value, from its bitmask. `None` when the
/// file stores no such channel.
fn channel(mask: Option<u32>) -> Option<(u32, u32)> {
    let mask = mask.filter(|m| *m != 0)?;
    let shift = mask.trailing_zeros();
    Some((shift, mask >> shift))
}

/// Pull one channel out of a pixel and rescale it to 0..255, so a 5-bit channel
/// spans the full range instead of coming out dark.
fn sample(bits: u32, ch: Option<(u32, u32)>) -> u8 {
    match ch {
        Some((shift, full)) => (((bits >> shift) & full) * 255 / full) as u8,
        None => 0,
    }
}

/// Map a DDS fourcc (`D3DFormat`) or modern `DxgiFormat` to the texpresso block
/// format. Prefers the legacy fourcc (what most Spring build pics carry).
fn bc_format(
    d3d: Option<ddsfile::D3DFormat>,
    dxgi: Option<ddsfile::DxgiFormat>,
) -> Option<texpresso::Format> {
    use ddsfile::{D3DFormat, DxgiFormat};
    use texpresso::Format;
    if let Some(f) = d3d {
        return match f {
            D3DFormat::DXT1 => Some(Format::Bc1),
            D3DFormat::DXT2 | D3DFormat::DXT3 => Some(Format::Bc2),
            D3DFormat::DXT4 | D3DFormat::DXT5 => Some(Format::Bc3),
            _ => None,
        };
    }
    match dxgi? {
        DxgiFormat::BC1_UNorm | DxgiFormat::BC1_UNorm_sRGB => Some(Format::Bc1),
        DxgiFormat::BC2_UNorm | DxgiFormat::BC2_UNorm_sRGB => Some(Format::Bc2),
        DxgiFormat::BC3_UNorm | DxgiFormat::BC3_UNorm_sRGB => Some(Format::Bc3),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_large_map_texture_is_shrunk_to_the_preview_s_size_keeping_its_shape() {
        let wide = image::RgbaImage::from_pixel(6144, 3072, image::Rgba([127, 127, 255, 200]));
        let fitted = fit_for_preview(wide);
        assert_eq!(fitted.dimensions(), (2048, 1024));
        assert_eq!(
            fitted.get_pixel(700, 300),
            &image::Rgba([127, 127, 255, 200])
        );
        let small = image::RgbaImage::new(1024, 2048);
        assert_eq!(fit_for_preview(small).dimensions(), (1024, 2048));
    }

    #[test]
    fn the_engine_holds_a_dds_upside_down_and_anything_else_as_it_looks() {
        let mut picture = image::RgbaImage::new(1, 2);
        picture.put_pixel(0, 0, image::Rgba([255, 0, 0, 255]));
        let top = |p: &image::RgbaImage| p.get_pixel(0, 0).0;
        assert_eq!(top(&as_the_engine_holds_it("DDS", picture.clone())), [0; 4]);
        assert_eq!(
            top(&as_the_engine_holds_it("png", picture)),
            [255, 0, 0, 255]
        );
    }

    /// One 2 by 1 uncompressed 8-bit colour-mapped TGA with a 24-bit colour
    /// map: red then green. `attribute_bits` goes in the image descriptor's low
    /// four bits, which is where Balanced Annihilation's `camoc0200.tga` claims
    /// eight of them on pixels that have no channels to hold any.
    fn indexed_tga(attribute_bits: u8) -> Vec<u8> {
        let mut raw = vec![0u8; 18];
        raw[1] = 1; // there is a colour map
        raw[2] = 1; // uncompressed, colour-mapped
        raw[5] = 2; // two entries in it
        raw[7] = 24; // three bytes each
        raw[12] = 2; // width
        raw[14] = 1; // height
        raw[16] = 8; // one byte a pixel, an index
        raw[17] = attribute_bits;
        raw.extend_from_slice(&[0, 0, 0xff]); // BGR: red
        raw.extend_from_slice(&[0, 0xff, 0]); // BGR: green
        raw.extend_from_slice(&[0, 1]);
        raw
    }

    /// The specimen: eleven of Balanced Annihilation's `.3do` models are
    /// painted with a colour-mapped TGA whose descriptor claims eight attribute
    /// bits, and every one of them came out with a grey patch and a note saying
    /// the texture was missing.
    #[test]
    fn decodes_a_colour_mapped_tga_whose_descriptor_claims_attribute_bits() {
        let img = decode("tga", &indexed_tga(8)).expect("the retry decodes it");

        assert_eq!(img.dimensions(), (2, 1));
        assert_eq!(img.get_pixel(0, 0).0, [0xff, 0, 0, 255]);
        assert_eq!(img.get_pixel(1, 0).0, [0, 0xff, 0, 255]);
    }

    /// The ordinary file takes the ordinary path and comes out the same, so the
    /// retry above changes nothing that already worked.
    #[test]
    fn a_colour_mapped_tga_with_an_honest_descriptor_is_unaffected() {
        let img = decode("tga", &indexed_tga(0)).expect("decodes");

        assert_eq!(img.get_pixel(0, 0).0, [0xff, 0, 0, 255]);
    }

    /// Bytes that are not a TGA at all are still refused rather than retried
    /// into something.
    #[test]
    fn bytes_that_are_not_a_tga_are_still_refused() {
        assert!(decode("tga", b"nowhere near a tga").is_none());
        assert!(decode("tga", &[]).is_none());
    }

    /// A 2x2 RGBA PNG built in-memory decodes back to a 2x2 RgbaImage.
    #[test]
    fn decodes_png_bytes() {
        let img = image::RgbaImage::from_pixel(2, 2, image::Rgba([10, 20, 30, 255]));
        let png = encode_png(&img).expect("should encode");
        let out = decode("png", &png).expect("png should decode");
        assert_eq!((out.width(), out.height()), (2, 2));
    }

    #[test]
    fn unknown_extension_is_none() {
        assert!(decode("xyz", &[0, 1, 2]).is_none());
    }

    /// DXT fourcc + BCn DXGI formats map to the right texpresso format.
    #[test]
    fn bc_format_mapping() {
        use ddsfile::{D3DFormat, DxgiFormat};
        use texpresso::Format;
        assert_eq!(bc_format(Some(D3DFormat::DXT1), None), Some(Format::Bc1));
        assert_eq!(bc_format(Some(D3DFormat::DXT3), None), Some(Format::Bc2));
        assert_eq!(bc_format(Some(D3DFormat::DXT5), None), Some(Format::Bc3));
        assert_eq!(
            bc_format(None, Some(DxgiFormat::BC1_UNorm)),
            Some(Format::Bc1)
        );
        assert_eq!(
            bc_format(None, Some(DxgiFormat::BC3_UNorm)),
            Some(Format::Bc3)
        );
        assert_eq!(bc_format(None, None), None);
    }

    /// Build an uncompressed `.dds`: the 128-byte legacy header, then `pixels`.
    /// `masks` are (r, g, b, a). A zero alpha mask means the file stores none.
    fn uncompressed_dds(
        w: u32,
        h: u32,
        bit_count: u32,
        masks: (u32, u32, u32, u32),
        pixels: &[u8],
    ) -> Vec<u8> {
        let mut out = b"DDS ".to_vec();
        let mut put = |v: u32| out.extend_from_slice(&v.to_le_bytes());
        put(124); // header size
        put(0x1007); // caps | height | width | pixelformat
        put(h);
        put(w);
        put(w * bit_count / 8); // pitch
        put(0); // depth
        put(1); // mip count
        for _ in 0..11 {
            put(0); // reserved
        }
        put(32); // pixel format size
        put(if masks.3 == 0 { 0x40 } else { 0x41 }); // rgb (| alpha pixels)
        put(0); // no fourcc: the masks below describe the pixels
        put(bit_count);
        put(masks.0);
        put(masks.1);
        put(masks.2);
        put(masks.3);
        put(0x1000); // caps: texture
        for _ in 0..4 {
            put(0); // caps2..4, reserved2
        }
        out.extend_from_slice(pixels);
        out
    }

    /// A8R8G8B8, which is what XTA's two unreadable build pics turned out to be:
    /// no fourcc, 32 bits a pixel, BGRA in memory order.
    #[test]
    fn decodes_an_uncompressed_bitmask_dds() {
        let px = [
            0x30, 0x20, 0x10, 0xff, // b, g, r, a
            0x00, 0x00, 0xff, 0x80,
        ];
        let dds = uncompressed_dds(
            2,
            1,
            32,
            (0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000),
            &px,
        );
        let img = decode("dds", &dds).expect("uncompressed dds should decode");
        assert_eq!((img.width(), img.height()), (2, 1));
        assert_eq!(img.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 0xff]);
        assert_eq!(img.get_pixel(1, 0).0, [0xff, 0x00, 0x00, 0x80]);
    }

    /// A file with no alpha mask is opaque, not invisible.
    #[test]
    fn an_uncompressed_dds_without_alpha_is_opaque() {
        let px = [0x30, 0x20, 0x10, 0x00];
        let dds = uncompressed_dds(1, 1, 32, (0x00ff0000, 0x0000ff00, 0x000000ff, 0), &px);
        let img = decode("dds", &dds).expect("x8r8g8b8 should decode");
        assert_eq!(img.get_pixel(0, 0).0, [0x10, 0x20, 0x30, 0xff]);
    }

    /// A narrow channel is rescaled to the full byte range, so R5G6B5 white comes
    /// out white rather than nearly white.
    #[test]
    fn narrow_channels_scale_to_the_full_range() {
        let dds = uncompressed_dds(1, 1, 16, (0xf800, 0x07e0, 0x001f, 0), &[0xff, 0xff]);
        let img = decode("dds", &dds).expect("r5g6b5 should decode");
        assert_eq!(img.get_pixel(0, 0).0, [255, 255, 255, 255]);
    }

    /// Truncated pixel data is refused rather than read past the end.
    #[test]
    fn an_uncompressed_dds_short_of_pixels_is_none() {
        let dds = uncompressed_dds(4, 4, 32, (0x00ff0000, 0x0000ff00, 0x000000ff, 0), &[0; 16]);
        assert!(decode("dds", &dds).is_none());
    }

    /// A header that names more pixels than the file can hold is refused before the memory
    /// for them is asked for (issue #6679).
    #[test]
    fn a_dds_with_a_size_its_file_cannot_hold_is_none() {
        let masks = (0x00ff0000, 0x0000ff00, 0x000000ff, 0);
        // The last two are 0 once their product is cut to 32 bits.
        for (w, h) in [(1 << 14, 1 << 14), (1 << 17, 1 << 17), (1 << 31, 1 << 31)] {
            let mut dds = uncompressed_dds(1, 1, 32, masks, &[0; 64]);
            dds[12..16].copy_from_slice(&u32::to_le_bytes(h));
            dds[16..20].copy_from_slice(&u32::to_le_bytes(w));
            assert!(decode("dds", &dds).is_none(), "{w} by {h}, plain");
            // The same as DXT1.
            dds[80..84].copy_from_slice(&4u32.to_le_bytes());
            dds[84..88].copy_from_slice(b"DXT1");
            assert!(decode("dds", &dds).is_none(), "{w} by {h}, DXT1");
        }
    }

    /// A picture with no width or height is none, and not a panic.
    #[test]
    fn a_dds_with_no_pixels_is_none() {
        for (w, h) in [(0, 4), (4, 0), (0, 0)] {
            let mut dds = uncompressed_dds(w, h, 32, (0xff, 0, 0, 0), &[0; 64]);
            assert!(decode("dds", &dds).is_none(), "{w} by {h}, plain");
            dds[80..84].copy_from_slice(&4u32.to_le_bytes());
            dds[84..88].copy_from_slice(b"DXT1");
            assert!(decode("dds", &dds).is_none(), "{w} by {h}, DXT1");
        }
    }

    #[test]
    fn a_whole_dxt1_dds_still_decodes() {
        // 5 by 6 pixels are 2 by 2 blocks of 8 bytes.
        let mut dds = uncompressed_dds(5, 6, 4, (0, 0, 0, 0), &[0xff; 32]);
        dds[80..84].copy_from_slice(&4u32.to_le_bytes());
        dds[84..88].copy_from_slice(b"DXT1");
        let picture = decode("dds", &dds).expect("decodes");
        assert_eq!(picture.dimensions(), (5, 6));
    }

    /// Build an uncompressed four-sample RGB TIFF the way Basically OTA's are:
    /// one strip, 8 bits a sample, no compression. `extra` is the `ExtraSamples`
    /// tag, and `None` leaves it out altogether.
    ///
    /// Written out by hand rather than through an encoder, because the point of
    /// these tests is the tag a 2010 Photoshop wrote rather than whatever `image`
    /// writes this year.
    fn rgba_tiff(w: u32, h: u32, pixels: &[u8], extra: Option<u16>, little: bool) -> Vec<u8> {
        let entries = if extra.is_some() { 10u16 } else { 9 };
        // Header, then the IFD, then the one value too big to sit in an entry
        // (BitsPerSample's four shorts), then the strip.
        let ifd_at = 8u32;
        let bits_at = ifd_at + 2 + u32::from(entries) * 12 + 4;
        let strip_at = bits_at + 8;

        let short = |v: u16| {
            if little {
                v.to_le_bytes()
            } else {
                v.to_be_bytes()
            }
        };
        let long = |v: u32| {
            if little {
                v.to_le_bytes()
            } else {
                v.to_be_bytes()
            }
        };

        let mut out = if little {
            b"II".to_vec()
        } else {
            b"MM".to_vec()
        };
        out.extend_from_slice(&short(42));
        out.extend_from_slice(&long(ifd_at));
        out.extend_from_slice(&short(entries));

        // tag, type (3 = SHORT, 4 = LONG), count, then the value or where it is.
        // A single SHORT is left-justified in the four-byte field.
        let mut entry = |tag: u16, kind: u16, count: u32, value: u32| {
            out.extend_from_slice(&short(tag));
            out.extend_from_slice(&short(kind));
            out.extend_from_slice(&long(count));
            if kind == 3 && count == 1 {
                out.extend_from_slice(&short(value as u16));
                out.extend_from_slice(&[0, 0]);
            } else {
                out.extend_from_slice(&long(value));
            }
        };
        entry(256, 3, 1, w); // ImageWidth
        entry(257, 3, 1, h); // ImageLength
        entry(258, 3, 4, bits_at); // BitsPerSample
        entry(259, 3, 1, 1); // Compression: none
        entry(262, 3, 1, 2); // PhotometricInterpretation: RGB
        entry(273, 4, 1, strip_at); // StripOffsets
        entry(277, 3, 1, 4); // SamplesPerPixel
        entry(278, 3, 1, h); // RowsPerStrip: the whole image
        entry(279, 4, 1, w * h * 4); // StripByteCounts
        if let Some(extra) = extra {
            entry(338, 3, 1, u32::from(extra));
        }

        out.extend_from_slice(&long(0)); // no second IFD
        for _ in 0..4 {
            out.extend_from_slice(&short(8)); // bits a sample
        }
        out.extend_from_slice(pixels);
        out
    }

    /// Two pixels, one opaque and one masked out, which is what the second
    /// texture's one-bit cut-out looks like.
    const TIFF_PIXELS: [u8; 8] = [10, 20, 30, 255, 40, 50, 60, 0];

    /// The exact shape Basically OTA paints `CORE_T1_BOT_Crasher` with: four
    /// samples, `ExtraSamples` "unspecified". Both its textures are one of these,
    /// and the alpha the tag declines to name is the team-colour mask on the
    /// first and the cut-out mask on the second, so it has to survive.
    #[test]
    fn a_tiff_that_will_not_name_its_fourth_sample_keeps_it_as_alpha() {
        let tiff = rgba_tiff(2, 1, &TIFF_PIXELS, Some(0), true);

        let img = decode("tif", &tiff).expect("tif should decode");

        assert_eq!((img.width(), img.height()), (2, 1));
        assert_eq!(img.get_pixel(0, 0).0, [10, 20, 30, 255]);
        assert_eq!(img.get_pixel(1, 0).0, [40, 50, 60, 0]);
        // Games write both spellings, and the engine's loader takes either.
        assert!(decode("tiff", &tiff).is_some());
        assert!(decode("tif", b"II not really a tiff").is_none());
    }

    /// The same file big endian, because a TIFF may be either way round and the
    /// tag is rewritten in place.
    #[test]
    fn a_big_endian_tiff_keeps_its_alpha_too() {
        let tiff = rgba_tiff(2, 1, &TIFF_PIXELS, Some(0), false);

        let img = decode("tif", &tiff).expect("big endian tif should decode");

        assert_eq!(img.get_pixel(1, 0).0, [40, 50, 60, 0]);
    }

    /// A file that names its alpha, and one that carries no `ExtraSamples` at
    /// all, both decode without being touched.
    #[test]
    fn a_tiff_that_needs_no_help_is_decoded_as_it_arrived() {
        for extra in [None, Some(1), Some(2)] {
            let tiff = rgba_tiff(2, 1, &TIFF_PIXELS, extra, true);
            assert!(
                name_the_extra_sample_alpha(&tiff).is_none(),
                "{extra:?} should be left alone"
            );
            let img = decode("tif", &tiff).expect("should decode");
            assert_eq!(img.get_pixel(1, 0).0[3], 0, "alpha lost for {extra:?}");
        }
    }

    /// Nothing that is not a TIFF is rewritten, however short or odd it is.
    #[test]
    fn only_a_tiff_header_is_rewritten() {
        assert!(name_the_extra_sample_alpha(b"").is_none());
        assert!(name_the_extra_sample_alpha(b"II").is_none());
        assert!(name_the_extra_sample_alpha(b"\x89PNG\r\n\x1a\n").is_none());
        // A TIFF header pointing its IFD past the end of the file.
        assert!(name_the_extra_sample_alpha(b"II\x2a\x00\xff\xff\x00\x00").is_none());
    }

    /// The formats the webview cannot be trusted with, and the one that looks
    /// like it belongs on the list and does not.
    #[test]
    fn the_transcode_list_is_the_formats_a_webview_cannot_open() {
        for ext in ["bmp", "tga", "tif", "tiff", "TIF"] {
            assert!(needs_webview_transcode(ext), "{ext} should be re-encoded");
        }
        for ext in ["png", "jpg", "jpeg", "gif", "dds", ""] {
            assert!(!needs_webview_transcode(ext), "{ext} should pass through");
        }
    }

    /// Encoding yields real PNG bytes, and the data URL wraps them.
    #[test]
    fn encodes_png_bytes() {
        let img = image::RgbaImage::from_pixel(8, 8, image::Rgba([1, 2, 3, 128]));
        let png = encode_png(&img).expect("should encode");
        assert_eq!(&png[1..4], b"PNG");
        assert!(png_data_url(&png).starts_with("data:image/png;base64,"));
    }

    /// The RGB encoder writes a file with no alpha channel, and the colour it
    /// carries survives the round trip untouched by whatever alpha was dropped.
    #[test]
    fn the_rgb_encoder_leaves_no_alpha_channel_behind() {
        let img = image::RgbImage::from_pixel(4, 4, image::Rgb([200, 100, 50]));
        let png = encode_rgb_png(&img).expect("should encode");

        // Colour type 2 is truecolour without alpha: byte 25 of the IHDR.
        assert_eq!(png[25], 2);
        let back = decode("png", &png).expect("should decode");
        assert_eq!(back.get_pixel(0, 0).0, [200, 100, 50, 255]);
    }

    fn grey(w: u32, h: u32, value: u8) -> image::RgbaImage {
        image::RgbaImage::from_pixel(w, h, image::Rgba([value, value, value, 255]))
    }

    /// With no mask, the colour comes through untouched and alpha is 0: no
    /// team colour, matching the shader's `mix(rgb, teamCol, 0)`.
    #[test]
    fn compose_texture1_with_no_mask_is_the_colour_with_zero_alpha() {
        let colour = image::RgbaImage::from_pixel(2, 2, image::Rgba([10, 20, 30, 255]));
        let out = compose_texture1(&colour, None).expect("should compose");
        assert_eq!(out.get_pixel(0, 0).0, [10, 20, 30, 0]);
    }

    /// The mask's red channel becomes texture1's alpha, and its own colour is
    /// discarded.
    #[test]
    fn compose_texture1_writes_the_masks_red_channel_into_alpha() {
        let colour = image::RgbaImage::from_pixel(2, 2, image::Rgba([10, 20, 30, 255]));
        let mask = grey(2, 2, 200);
        let out = compose_texture1(&colour, Some(&mask)).expect("should compose");
        assert_eq!(out.get_pixel(0, 0).0, [10, 20, 30, 200]);
    }

    /// A mask the wrong size is refused rather than resampled, and the message
    /// names both sizes.
    #[test]
    fn compose_texture1_refuses_a_mismatched_mask() {
        let colour = image::RgbaImage::from_pixel(4, 4, image::Rgba([0, 0, 0, 255]));
        let mask = grey(2, 2, 128);
        let err = compose_texture1(&colour, Some(&mask)).expect_err("should refuse");
        assert!(err.contains("2x2"), "got: {err}");
        assert!(err.contains("4x4"), "got: {err}");
    }

    /// Glow becomes red, reflectivity becomes green, blue is 0 and alpha is
    /// fully opaque because there is no `existing` texture to carry a cutout
    /// from.
    #[test]
    fn compose_texture2_places_glow_and_reflectivity_in_red_and_green() {
        let glow = grey(2, 2, 100);
        let reflect = grey(2, 2, 50);
        let out = compose_texture2(Some(&glow), Some(&reflect), None).expect("should compose");
        assert_eq!(out.get_pixel(0, 0).0, [100, 50, 0, 255]);
    }

    /// A missing side defaults to a 0 channel rather than refusing outright, so
    /// a unit with only one of the two maps still gets a texture.
    #[test]
    fn compose_texture2_defaults_a_missing_side_to_zero() {
        let glow = grey(2, 2, 100);
        let out = compose_texture2(Some(&glow), None, None).expect("should compose");
        assert_eq!(out.get_pixel(0, 0).0, [100, 0, 0, 255]);

        let reflect = grey(2, 2, 50);
        let out = compose_texture2(None, Some(&reflect), None).expect("should compose");
        assert_eq!(out.get_pixel(0, 0).0, [0, 50, 0, 255]);
    }

    /// Neither input is an error, since there is nothing to build.
    #[test]
    fn compose_texture2_refuses_when_both_are_missing() {
        assert!(compose_texture2(None, None, None).is_err());
    }

    /// Mismatched glow and reflectivity are refused rather than resampled.
    #[test]
    fn compose_texture2_refuses_mismatched_inputs() {
        let glow = grey(2, 2, 100);
        let reflect = grey(3, 3, 50);
        let err = compose_texture2(Some(&glow), Some(&reflect), None).expect_err("should refuse");
        assert!(err.contains("2x2"), "got: {err}");
        assert!(err.contains("3x3"), "got: {err}");
    }

    /// The specimen this all exists for: a unit whose second texture cuts a
    /// hole in the model keeps that hole through a rebuild, because `existing`
    /// carries its alpha into the new pixels rather than the rebuild flattening
    /// it to fully visible.
    #[test]
    fn compose_texture2_carries_an_existing_cutout_over() {
        let glow = grey(2, 2, 100);
        let reflect = grey(2, 2, 50);
        let mut existing = image::RgbaImage::from_pixel(2, 2, image::Rgba([0, 0, 0, 255]));
        existing.put_pixel(1, 1, image::Rgba([0, 0, 0, 0]));

        let out =
            compose_texture2(Some(&glow), Some(&reflect), Some(&existing)).expect("should compose");

        assert_eq!(out.get_pixel(0, 0).0, [100, 50, 0, 255]);
        assert_eq!(out.get_pixel(1, 1).0, [100, 50, 0, 0]);
    }

    /// A unit with no cutout at all, the common case, is unaffected by
    /// `existing` even when it is a different size from the map being built:
    /// there is nothing in it to lose, so no error and no message.
    #[test]
    fn compose_texture2_ignores_a_mismatched_existing_texture_with_no_cutout() {
        let glow = grey(2, 2, 100);
        let existing = image::RgbaImage::from_pixel(8, 8, image::Rgba([9, 9, 9, 255]));

        let out =
            compose_texture2(Some(&glow), None, Some(&existing)).expect("should still compose");

        assert_eq!(out.get_pixel(0, 0).0, [100, 0, 0, 255]);
    }

    /// A real cutout at a mismatched size is refused rather than applied at
    /// the wrong coordinates, which would silently cut away the wrong pixels.
    #[test]
    fn compose_texture2_refuses_a_mismatched_existing_texture_with_a_real_cutout() {
        let glow = grey(2, 2, 100);
        let mut existing = image::RgbaImage::from_pixel(4, 4, image::Rgba([0, 0, 0, 255]));
        existing.put_pixel(0, 0, image::Rgba([0, 0, 0, 0]));

        let err = compose_texture2(Some(&glow), None, Some(&existing)).expect_err("should refuse");

        assert!(err.contains("4x4"), "got: {err}");
        assert!(err.contains("2x2"), "got: {err}");
    }
}
