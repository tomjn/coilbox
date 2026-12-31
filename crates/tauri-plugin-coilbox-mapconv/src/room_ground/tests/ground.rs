//! The heights with the rooms on them that the page asks for (issue #7612).

use std::fs::File;
use std::io::{Read, Write};
use std::path::PathBuf;

use serde::Deserialize;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

use super::*;

#[test]
fn the_page_gets_the_heights_that_compile_writes() {
    for (name, mut rooms, below) in [
        ("boxed", boxed(), Below::Haze),
        ("drops", random(3), Below::Decks),
        ("land", random(5), Below::Land),
    ] {
        rooms.below = below;
        rooms.raised = vec![[
            (300.0, 300.0),
            (380.0, 300.0),
            (380.0, 324.0),
            (300.0, 324.0),
        ]];
        // Deep enough for lower decks, which hang on the lowest land.
        rooms.height = 600.0;
        let folder = project(&format!("rooms-asked-{name}"));
        let given = opts(json!({ "minh": -40, "maxh": 500 }));
        let out = run(&folder, given, Some(rooms.clone())).unwrap();
        let words_of = |file: &str| {
            let picture = image::open(folder.join(file)).unwrap();
            picture.into_luma16().into_raw()
        };
        let made = heights_with(
            rooms,
            (SIDE, SIDE),
            words_of("heightmap.png"),
            (-40.0, 500.0),
            &Cancel::default(),
        )
        .unwrap();
        assert!(made.words == words_of(HEIGHT_FILE), "{name}");
        let range = (Some(made.range.0), Some(made.range.1));
        assert_eq!(range, (out.minh, out.maxh));
    }
}

#[test]
fn land_of_another_size_is_refused() {
    let of = |count| {
        let words = vec![0; count];
        let cancel = Cancel::default();
        heights_with(boxed(), (SIDE, SIDE), words, (0.0, 100.0), &cancel)
    };
    assert!(of(SAMPLES * SAMPLES).is_ok());
    assert!(of(SAMPLES * SAMPLES - 1).is_err());
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Asked {
    rooms: Rooms,
    width: u32,
    height: u32,
    min_height: f64,
    max_height: f64,
}

fn file_in(path: &Path, name: &str) -> Vec<u8> {
    let mut zip = ZipArchive::new(File::open(path).unwrap()).unwrap();
    let mut bytes = Vec::new();
    let mut file = zip.by_name(name).unwrap();
    file.read_to_end(&mut bytes).unwrap();
    bytes
}

fn words_in(path: &Path) -> Vec<u16> {
    let bytes = file_in(path, "heights.bin");
    let words = bytes.as_chunks::<2>().0.iter();
    words.map(|&word| u16::from_le_bytes(word)).collect()
}

/// The page's own tests of these maps, in `src/mapconv/samples/samples.test.ts`, go by the answers.
/// That file says how to write them again.
#[test]
fn the_page_gets_the_heights_of_these_maps() {
    let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/room_ground/tests/ground");
    for name in ["canyon", "flagship", "wall"] {
        let path = folder.join(format!("{name}-asked.zip"));
        let asked: Asked = serde_json::from_slice(&file_in(&path, "asked.json")).unwrap();
        let made = heights_with(
            asked.rooms,
            (asked.width, asked.height),
            words_in(&path),
            (asked.min_height, asked.max_height),
            &Cancel::default(),
        )
        .unwrap();
        let path = folder.join(format!("{name}-made.zip"));
        if std::env::var_os("COILBOX_WRITE_FIXTURES").is_some() {
            let mut zip = ZipWriter::new(File::create(&path).unwrap());
            let bytes: Vec<u8> = made.words.iter().flat_map(|w| w.to_le_bytes()).collect();
            let range = serde_json::to_vec(&made.range).unwrap();
            for (name, bytes) in [("range.json", range), ("heights.bin", bytes)] {
                zip.start_file(name, SimpleFileOptions::default()).unwrap();
                zip.write_all(&bytes).unwrap();
            }
            zip.finish().unwrap();
        }
        let range: (f64, f64) = serde_json::from_slice(&file_in(&path, "range.json")).unwrap();
        assert_eq!(made.range, range, "{name}");
        let known = words_in(&path);
        assert_eq!(made.words.len(), known.len());
        // Another computer may round a slope to the next step.
        let mut apart = made.words.iter().zip(&known).map(|(a, b)| a.abs_diff(*b));
        assert!(apart.all(|steps| steps <= 1), "{name}");
    }
}
