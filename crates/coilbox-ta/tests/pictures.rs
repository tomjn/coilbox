//! Writes a real map's corrected ground beside its art as painted, to look at.

use std::path::Path;
use std::time::Instant;

use coilbox_ta::{CorrectedGround, GroundOptions, Install, Map};

/// The Compile page takes pictures whose sides are multiples of this.
const SIDE: usize = 1024;

#[test]
#[ignore = "needs COILBOX_TA_INSTALL or COILBOX_TAK_INSTALL, COILBOX_TA_MAP and COILBOX_TA_PICTURES"]
fn writes_a_maps_ground() {
    let name = std::env::var("COILBOX_TA_MAP").expect("COILBOX_TA_MAP names a map");
    let folder = std::env::var("COILBOX_TA_PICTURES").expect("COILBOX_TA_PICTURES is a folder");
    let folder = Path::new(&folder);
    let path = format!("maps/{name}.tnt");
    let (install, bytes) = ["COILBOX_TA_INSTALL", "COILBOX_TAK_INSTALL"]
        .iter()
        .filter_map(std::env::var_os)
        .find_map(|root| {
            let install = Install::open(root).unwrap();
            let bytes = install.read(&path).unwrap()?;
            Some((install, bytes))
        })
        .unwrap_or_else(|| panic!("no install has {path}"));
    let map = Map::read(&bytes).unwrap();
    let read = |path: &str| install.read(path);
    std::fs::create_dir_all(folder).unwrap();
    let out = |suffix: &str| folder.join(format!("{name} {suffix}.png"));

    // Flat ground as painted is the art as it is.
    let mut flat = map.clone();
    flat.heights.fill(0);
    let as_painted = GroundOptions { smoothing: None };
    for (suffix, map, options) in [
        ("uncorrected", &flat, as_painted),
        ("corrected", &map, GroundOptions::default()),
    ] {
        let start = Instant::now();
        let mut ground = CorrectedGround::new(map, &read, options).unwrap();
        let (width, height) = ground.size();
        let mut pixels = vec![0; width * height * 3];
        ground.rows(0..height, &mut pixels).unwrap();
        eprintln!(
            "{name} {suffix}: {width} by {height} in {:?}, north strip {}",
            start.elapsed(),
            ground.north_strip()
        );
        let (cropped_width, cropped_height) = (width / SIDE * SIDE, height / SIDE * SIDE);
        let cropped: Vec<u8> = pixels
            .chunks_exact(width * 3)
            .take(cropped_height)
            .flat_map(|row| &row[..cropped_width * 3])
            .copied()
            .collect();
        image::RgbImage::from_raw(cropped_width as u32, cropped_height as u32, cropped)
            .unwrap()
            .save(out(suffix))
            .unwrap();
        if suffix == "corrected" {
            let (samples, _) = ground.samples();
            let (wide, high) = (cropped_width / 8 + 1, cropped_height / 8 + 1);
            let heights: Vec<u16> = ground
                .heights()
                .chunks_exact(samples)
                .take(high)
                .flat_map(|row| &row[..wide])
                .copied()
                .collect();
            image::ImageBuffer::<image::Luma<u16>, _>::from_raw(wide as u32, high as u32, heights)
                .unwrap()
                .save(out("heightmap"))
                .unwrap();
            eprintln!("sea level {}", map.sea_level);
        }
    }
}
