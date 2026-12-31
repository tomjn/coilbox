use std::fs;

use image::{Rgba, RgbaImage};

use super::*;
use crate::custom_features;
use crate::test_dir::temp_dir;

/// The pieces that ship, with a small sheet of one shade for each level of its second picture. The
/// colours of the other styles are a little lighter.
pub(crate) fn shipped(packs: &Path) -> Shipped {
    let flat = |across: u32, down: u32, shade: u8, name: &str| {
        let picture = RgbaImage::from_pixel(across, down, Rgba([shade, shade, shade, 255]));
        picture.save(packs.join(name)).unwrap();
    };
    let small = RgbaImage::from_fn(6, 4, |x, y| {
        let shade = match (x, y) {
            (0..4, _) => 150,
            (_, 0..2) => 100,
            (4, 2) => 50,
            // No copy is here.
            _ => 0,
        };
        Rgba([shade, shade, shade, 255])
    });
    for (style, shade) in STYLES.into_iter().zip([90, 110, 130, 150]) {
        let [colour, other, normal] = sheets(style);
        let folder = packs.join(&colour.source);
        fs::create_dir_all(folder.parent().unwrap()).unwrap();
        flat(16, 16, shade, &colour.source);
        flat(8, 8, 200, &other.source);
        small.save(packs.join(other.small.unwrap())).unwrap();
        if style == Style::Military {
            flat(8, 8, 128, &normal.source);
        }
    }
    Shipped {
        packs: packs.to_path_buf(),
        ..Shipped::within(None, Some(&source_dir()), None, Style::Military)
    }
}

const STYLES: [Style; 4] = [
    Style::Military,
    Style::Flagship,
    Style::Research,
    Style::Dim,
];

fn sheet(name: &str) -> Sheet {
    let mut all = sheets(Style::Military).into_iter();
    all.find(|sheet| sheet.name == name).unwrap()
}

/// The first colour of each level of a square DDS.
fn levels(bytes: &[u8]) -> Vec<u8> {
    let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let (mut side, mut at) = (word(16) as usize, 128);
    let mut out = Vec::new();
    for _ in 0..word(28) {
        let mut pixels = [0; 64];
        let format = texpresso::Format::Bc3;
        format.decompress(&bytes[at..at + 16], 4, 4, &mut pixels);
        out.push(pixels[0]);
        at += format.compressed_size(side, side);
        side = (side / 2).max(1);
    }
    assert_eq!(at, bytes.len());
    out
}

#[test]
fn every_shipped_model_can_be_read() {
    let shipped = shipped(&temp_dir("pieces-library"));
    let [colour, other, _] = sheets(Style::Military);
    let mut count = 0;
    for entry in fs::read_dir(shipped.pieces.join(MODELS)).unwrap() {
        let path = entry.unwrap().path();
        let model = coilbox_s3o::read(&fs::read(&path).unwrap());
        let model = model.unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        assert!(!model.root.triangles().is_empty(), "{}", path.display());
        assert_eq!(model.texture1, colour.name);
        assert_eq!(model.texture2, other.name);
        count += 1;
    }
    assert!(count > 0);
    let bundle = shipped.bundle(|_| true).unwrap();
    // The three pictures too.
    assert_eq!(bundle.files.len(), count + 3);
    assert!(bundle.defs.keys().all(|name| name.starts_with(PREFIX)));
}

#[test]
fn the_second_picture_has_the_copies_that_come_with_it() {
    let shipped = shipped(&temp_dir("pieces-library"));
    let found = levels(&shipped.made(&sheet("cbi_other.dds")).unwrap());
    assert_eq!(found.len(), 4);
    for (got, want) in found.iter().zip([200u8, 150, 100, 50]) {
        assert!(got.abs_diff(want) <= 4, "{found:?}");
    }
    let colour = levels(&shipped.made(&sheet("cbi_color.dds")).unwrap());
    assert_eq!(colour.len(), 5);
}

#[test]
fn a_picture_is_made_once() {
    let folder = temp_dir("pieces-library");
    let mut shipped = shipped(&folder);
    let cache = temp_dir("pieces-cache");
    shipped.cache = Some(cache.clone());
    let sheet = &sheet("cbi_color.dds");
    let first = shipped.picture(sheet).unwrap();
    let kept: Vec<_> = fs::read_dir(&cache).unwrap().map(|e| e.unwrap()).collect();
    assert_eq!(kept.len(), 1);
    fs::write(kept[0].path(), "from the cache").unwrap();
    assert_eq!(shipped.picture(sheet).unwrap(), b"from the cache");
    // One for each style.
    let dim = Shipped {
        style: Style::Dim,
        ..shipped.clone()
    };
    let [colour, ..] = sheets(dim.style);
    assert_ne!(dim.picture(&colour).unwrap(), b"from the cache");
    assert_eq!(shipped.picture(sheet).unwrap(), b"from the cache");
    // Another sheet, as a new version of coilbox can have, gives another picture.
    let other = RgbaImage::from_pixel(16, 16, Rgba([9, 9, 9, 255]));
    other.save(folder.join(&sheet.source)).unwrap();
    let next = shipped.picture(sheet).unwrap();
    assert_ne!(next, first);
    assert_ne!(next, b"from the cache");
}

#[test]
fn the_folders_are_found_where_each_build_has_them() {
    let made = |folder: &str| {
        let root = temp_dir("pieces-resources");
        fs::create_dir_all(root.join(folder).join("indoorpieces")).unwrap();
        root
    };
    let (app, windows) = (made(""), made(".coilbox/resources"));
    let find = |root: &Path| Shipped::within(Some(root), None, None, Style::Dim).pieces;
    assert_eq!(find(&app), app.join("indoorpieces"));
    assert_eq!(
        find(&windows),
        windows.join(".coilbox/resources/indoorpieces")
    );
    // A debug build does not take the copy.
    let source = source_dir();
    let debug = Shipped::within(Some(&app), Some(&source), None, Style::Dim);
    assert_eq!(debug.pieces, source.join("indoorpieces"));
    assert!(debug.packs.join("indoor/pack.json").is_file());
}

#[test]
fn the_view_gets_every_piece_with_its_pictures() {
    let (project, cache) = (temp_dir("pieces-project"), temp_dir("pieces-cache"));
    let pieces = shipped(&temp_dir("pieces-library"));
    let seen = custom_features::read(&project, &cache, &cache, Some(&pieces));
    assert!(seen.errors.is_empty(), "{:?}", seen.errors);
    let wall = serde_json::to_value(&seen.models["cbi_wall_plain_a.s3o"]).unwrap();
    for (key, name) in [
        ("texture2", "cbi_other.dds"),
        ("normalTexture", "cbi_normal.dds"),
    ] {
        assert_eq!(wall[key]["name"], name);
        assert!(cache.join(wall[key]["file"].as_str().unwrap()).is_file());
    }
    let named = |name: &str| seen.features.iter().find(|one| one.name == name).unwrap();
    assert_eq!(named("cbi_block_1x3").object, None);
    assert!(named("cbi_metal_socket_vent").geo_thermal);

    // They are only there for a map that asks for them, and the author's own wins.
    let own = "return { cbi_console = { description = 'mine' } }";
    fs::create_dir_all(project.join("features")).unwrap();
    fs::write(project.join("features/mine.lua"), own).unwrap();
    let bare = custom_features::read(&project, &cache, &cache, None);
    assert_eq!(bare.features.len(), 1);
    let both = custom_features::read(&project, &cache, &cache, Some(&pieces));
    let mut consoles = both.features.iter().filter(|one| one.name == "cbi_console");
    assert_eq!(consoles.next().unwrap().description, "mine");
    assert!(consoles.next().is_none());
}

/// Every picture that `sheets` names ships, in the sizes that `made` takes.
#[test]
fn every_style_has_its_pictures() {
    let packs = Shipped::within(None, Some(&source_dir()), None, Style::Military).packs;
    for sheet in STYLES.into_iter().flat_map(sheets) {
        let size = |name: &str| {
            let path = packs.join(name);
            image::image_dimensions(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        };
        let (side, down) = size(&sheet.source);
        assert_eq!(side, down);
        if let Some(small) = &sheet.small {
            assert_eq!(size(small), (side / 4 * 3, side / 2));
        }
    }
}
