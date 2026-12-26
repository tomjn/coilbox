//! One picture for each operation on the Operations page (issue #6362): a
//! conquest, a warpath run or a hand-made map. Each is a JPEG in
//! `<data_dir>/operations/pictures/`, named from the operation's key.
//!
//! A key is `<kind>:<id>`, as `src/operations/operations.ts` makes them. Only
//! the kinds `conquest`, `warpath` and `map` have pictures, and the id must
//! pass [`valid_id`]. Anything else is refused rather than escaped, so no key
//! can name a file outside the folder. The file is `<kind>.<id>.jpg`, because
//! `:` is not allowed in a Windows file name and `.` is never in an id.

use coilbox_portable::valid_id;
use image::ImageDecoder;
use std::path::{Path, PathBuf};

/// The largest picture kept. Larger ones are scaled down to fit. The same
/// bound as a campaign background in the campaign plugin's `images.rs`.
const MAX_WIDTH: u32 = 2560;
const MAX_HEIGHT: u32 = 1440;
/// JPEG quality, as the campaign plugin uses for its photographic images.
const JPEG_QUALITY: u8 = 82;

/// The kinds of operation that have a picture.
const KINDS: &[&str] = &["conquest", "warpath", "map"];

/// The picture's file for `key` in `dir`, or an error when the key is not a
/// kind that has pictures followed by a valid id.
fn picture_path(dir: &Path, key: &str) -> Result<PathBuf, String> {
    let refused = || format!("Not an operation key: {key}");
    let (kind, id) = key.split_once(':').ok_or_else(refused)?;
    if !KINDS.contains(&kind) || !valid_id(id) {
        return Err(refused());
    }
    Ok(dir.join(format!("{kind}.{id}.jpg")))
}

/// Decode a picture, turn it upright as its EXIF orientation says, scale it down to fit [`MAX_WIDTH`] by [`MAX_HEIGHT`]
/// keeping its shape, and encode it as JPEG. `None` when the bytes are not a
/// picture. Copied from `reencode_image` in the campaign plugin's `images.rs`
/// for its JPEG kinds, as neither crate depends on the other.
fn reencode_jpeg(bytes: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    // `load_from_memory` keeps this memory bound but not the orientation.
    let mut limits = image::Limits::default();
    limits.reserve(decoder.total_bytes()).ok()?;
    decoder.set_limits(limits).ok()?;
    // A damaged note is no reason to refuse the picture.
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = image::DynamicImage::from_decoder(decoder).ok()?;
    img.apply_orientation(orientation);
    let img = if img.width() > MAX_WIDTH || img.height() > MAX_HEIGHT {
        img.thumbnail(MAX_WIDTH, MAX_HEIGHT)
    } else {
        img
    };
    let rgb = img.to_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .ok()?;
    Some(out)
}

/// The bytes of a base64 `data:` URI of any image type.
fn image_data_uri_bytes(uri: &str) -> Option<Vec<u8>> {
    let rest = uri.strip_prefix("data:image/")?;
    let (meta, payload) = rest.split_once(',')?;
    if !meta.ends_with(";base64") {
        return None;
    }
    crate::maps::base64_decode(payload)
}

/// Save `image`, a base64 `data:` URI of a picture, as the picture for `key`,
/// replacing any earlier one whole.
pub fn save(dir: &Path, key: &str, image: &str) -> Result<(), String> {
    let path = picture_path(dir, key)?;
    let bytes = image_data_uri_bytes(image).ok_or("The picture is not a base64 image data URI.")?;
    let jpeg = reencode_jpeg(&bytes).ok_or("The picture could not be read.")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    coilbox_portable::write_replacing(&path, &jpeg)
        .map_err(|e| format!("Could not write the picture: {e}"))
}

/// The picture for `key` as a `data:image/jpeg` URI, or `None` when it has
/// none.
pub fn read(dir: &Path, key: &str) -> Result<Option<String>, String> {
    let path = picture_path(dir, key)?;
    match std::fs::read(&path) {
        Ok(bytes) => Ok(Some(format!(
            "data:image/jpeg;base64,{}",
            crate::maps::base64_encode(&bytes)
        ))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read the picture: {e}")),
    }
}

/// Delete the picture for `key`. One that is not there is not an error.
pub fn delete(dir: &Path, key: &str) -> Result<(), String> {
    let path = picture_path(dir, key)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete the picture: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_uri(w: u32, h: u32) -> String {
        let img = image::RgbImage::from_pixel(w, h, image::Rgb([200, 40, 10]));
        let mut out = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        format!(
            "data:image/png;base64,{}",
            crate::maps::base64_encode(&out.into_inner())
        )
    }

    fn decode(uri: &str) -> image::DynamicImage {
        let bytes = image_data_uri_bytes(uri).unwrap();
        assert_eq!(
            image::guess_format(&bytes).unwrap(),
            image::ImageFormat::Jpeg
        );
        image::load_from_memory(&bytes).unwrap()
    }

    #[test]
    fn a_saved_picture_reads_back_as_a_jpeg() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("pictures");
        for key in ["conquest:generated-1", "warpath:run-1", "map:m-1"] {
            save(&dir, key, &png_uri(64, 32)).unwrap();
            let uri = read(&dir, key).unwrap().unwrap();
            assert!(uri.starts_with("data:image/jpeg;base64,"));
            let img = decode(&uri);
            assert_eq!((img.width(), img.height()), (64, 32));
        }
        let mut names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "conquest.generated-1.jpg",
                "map.m-1.jpg",
                "warpath.run-1.jpg"
            ]
        );
    }

    #[test]
    fn a_second_save_replaces_the_first() {
        let tmp = tempfile::tempdir().unwrap();
        save(tmp.path(), "map:a", &png_uri(10, 10)).unwrap();
        save(tmp.path(), "map:a", &png_uri(20, 30)).unwrap();
        let img = decode(&read(tmp.path(), "map:a").unwrap().unwrap());
        assert_eq!((img.width(), img.height()), (20, 30));
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_deleted_picture_reads_as_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        save(tmp.path(), "conquest:a", &png_uri(8, 8)).unwrap();
        delete(tmp.path(), "conquest:a").unwrap();
        assert_eq!(read(tmp.path(), "conquest:a").unwrap(), None);
        // Deleting again, or a picture that never was, is not an error.
        delete(tmp.path(), "conquest:a").unwrap();
        delete(&tmp.path().join("missing"), "warpath:b").unwrap();
    }

    #[test]
    fn a_key_with_no_picture_reads_as_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(read(tmp.path(), "warpath:run-x").unwrap(), None);
        assert_eq!(read(&tmp.path().join("missing"), "map:x").unwrap(), None);
    }

    #[test]
    fn an_oversized_picture_is_scaled_down_to_fit() {
        let tmp = tempfile::tempdir().unwrap();
        save(tmp.path(), "conquest:wide", &png_uri(5120, 1440)).unwrap();
        save(tmp.path(), "conquest:tall", &png_uri(1000, 2880)).unwrap();
        let wide = decode(&read(tmp.path(), "conquest:wide").unwrap().unwrap());
        assert_eq!((wide.width(), wide.height()), (2560, 720));
        let tall = decode(&read(tmp.path(), "conquest:tall").unwrap().unwrap());
        assert_eq!((tall.width(), tall.height()), (500, 1440));
    }

    /// A `w` by `h` JPEG, red on the left and blue on the right, with an EXIF
    /// note that says to turn it a quarter clockwise to see it upright.
    fn sideways_jpeg(w: u32, h: u32) -> Vec<u8> {
        use image::ImageEncoder;
        let img = image::RgbImage::from_fn(w, h, |x, _| {
            image::Rgb(if x < w / 2 { [255, 0, 0] } else { [0, 0, 255] })
        });
        // A TIFF header and one entry: tag 0x0112 (orientation), a short, 6.
        let exif = [
            b'I', b'I', 42, 0, 8, 0, 0, 0, // little endian, entries at byte 8
            1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, // the entry
            0, 0, 0, 0, // no more
        ];
        let mut out = Vec::new();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 95);
        encoder.set_exif_metadata(exif.to_vec()).unwrap();
        encoder
            .write_image(img.as_raw(), w, h, image::ExtendedColorType::Rgb8)
            .unwrap();
        out
    }

    #[test]
    fn a_sideways_photo_is_kept_upright() {
        let tmp = tempfile::tempdir().unwrap();
        // 2880 by 1000 as stored, 1000 by 2880 upright.
        let uri = format!(
            "data:image/jpeg;base64,{}",
            crate::maps::base64_encode(&sideways_jpeg(2880, 1000))
        );
        save(tmp.path(), "conquest:photo", &uri).unwrap();
        let out = decode(&read(tmp.path(), "conquest:photo").unwrap().unwrap()).to_rgb8();
        assert_eq!((out.width(), out.height()), (500, 1440));
        // What was on the left is now at the top.
        let (top, bottom) = (out.get_pixel(250, 100), out.get_pixel(250, 1340));
        assert!(top[0] > 200 && top[2] < 50, "{top:?}");
        assert!(bottom[2] > 200 && bottom[0] < 50, "{bottom:?}");
    }

    #[test]
    fn a_key_that_could_leave_the_folder_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("pictures");
        let image = png_uri(4, 4);
        for key in [
            "conquest:../x",
            "conquest:..",
            "conquest:a/b",
            "conquest:a\\b",
            "conquest:/etc/passwd",
            "conquest:C:x",
            "conquest:a.b",
            "conquest:",
            "../conquest:x",
            "lost:x",
            "x",
            "",
            "conquest:a:b",
            "Conquest:a",
        ] {
            assert!(save(&dir, key, &image).is_err(), "{key:?}");
            assert!(read(&dir, key).is_err(), "{key:?}");
            assert!(delete(&dir, key).is_err(), "{key:?}");
        }
        assert!(!dir.exists());
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }

    #[test]
    fn a_save_that_is_not_an_image_writes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        for image in [
            "not a uri",
            "data:text/plain;base64,aGk=",
            "data:image/png,raw",
            "data:image/png;base64,!!!!",
            "data:image/png;base64,aGVsbG8=",
        ] {
            assert!(save(tmp.path(), "map:a", image).is_err(), "{image:?}");
        }
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }
}
