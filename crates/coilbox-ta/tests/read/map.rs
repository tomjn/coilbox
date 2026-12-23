use crate::build::{kingdoms_map, put, section, ta_map, SECTION_GRID, TA_MAP_GRID};
use coilbox_ta::{
    Error, Feature, Game, Ground, Map, MapSummary, Palette, Picture, PictureCell, Section,
};

#[test]
fn ta_map_has_its_tiles_heights_and_features() {
    let map = Map::read(&ta_map()).unwrap();
    assert_eq!((map.width, map.height, map.sea_level), (4, 2, 75));
    assert_eq!(map.heights, [10, 11, 12, 13, 14, 15, 16, 17]);
    assert_eq!(map.feature_names, ["Tree1", "Rock2"]);
    // 0xfffe is in some of Cavedog's maps, and 2 is past the last name. The
    // game puts nothing on either.
    assert_eq!(
        map.features,
        [
            Feature::None,
            Feature::Named(1),
            Feature::Void,
            Feature::None,
            Feature::Named(0),
            Feature::None,
            Feature::None,
            Feature::None,
        ]
    );
    let Ground::Tiles(tiles) = &map.ground else {
        panic!("a TA map has tiles");
    };
    assert_eq!((tiles.width(), tiles.height(), tiles.count()), (2, 1, 2));
    assert_eq!(tiles.grid(), [1, 0]);
    assert_eq!(tiles.tile(1), Some(&[9; 1024]));
    assert_eq!(tiles.tile(2), None);
    let minimap = map.minimap.unwrap();
    assert_eq!((minimap.width, minimap.height), (2, 1));
    assert_eq!(minimap.pixels, [5, 0x64]);
}

#[test]
fn kingdoms_map_keeps_the_cells_units_cannot_cross() {
    let mut bytes = kingdoms_map();
    let features = u32::from_le_bytes(bytes[20..24].try_into().unwrap()) as usize;
    bytes[features..features + 4].copy_from_slice(&[0xfc, 0xff, 0xfb, 0xff]);
    let map = Map::read(&bytes).unwrap();
    assert_eq!(map.features[..2], [Feature::Void, Feature::None]);
}

#[test]
fn a_pcx_palette_is_its_last_bytes() {
    let mut pcx = vec![9, 9, 12];
    pcx.extend((0..768).map(|i| (i % 251) as u8));
    let palette = Palette::read_pcx(&pcx).unwrap();
    assert_eq!((palette.0[0], palette.0[1]), ([0, 1, 2], [3, 4, 5]));
    assert!(Palette::read_pcx(&pcx[4..]).is_err());
    pcx[2] = 0;
    assert!(Palette::read_pcx(&pcx).is_err());
}

#[test]
fn ta_map_that_turns_its_minimap_off_has_none() {
    let mut bytes = ta_map();
    put(&mut bytes, 0x28, u32::MAX);
    assert!(matches!(Map::read(&bytes), Err(Error::PastEnd { .. })));
    put(&mut bytes, 0x2c, 0);
    assert_eq!(Map::read(&bytes).unwrap().minimap, None);
}

#[test]
fn summary_agrees_with_the_whole_map() {
    for (bytes, game) in [
        (ta_map(), Game::TotalAnnihilation),
        (kingdoms_map(), Game::Kingdoms),
    ] {
        let map = Map::read(&bytes).unwrap();
        let summary = MapSummary::read(&bytes).unwrap();
        assert_eq!(summary.game, game);
        assert_eq!((summary.width, summary.height), (map.width, map.height));
        assert_eq!(summary.sea_level, map.sea_level);
        assert_eq!(summary.minimap, map.minimap);
    }
}

#[test]
fn summary_needs_neither_the_ground_nor_a_good_minimap() {
    let mut bytes = ta_map();
    put(&mut bytes, TA_MAP_GRID, 99);
    assert!(Map::read(&bytes).is_err());
    assert!(MapSummary::read(&bytes).unwrap().minimap.is_some());

    // The header word that points at the minimap.
    put(&mut bytes, 40, u32::MAX);
    assert_eq!(MapSummary::read(&bytes).unwrap().minimap, None);
}

#[test]
fn kingdoms_map_names_its_pictures() {
    let map = Map::read(&kingdoms_map()).unwrap();
    assert_eq!((map.width, map.height, map.sea_level), (4, 2, 60));
    assert_eq!(map.heights, [1, 2, 3, 4, 5, 6, 7, 8]);
    assert_eq!(map.feature_names, ["SacredStone"]);
    assert_eq!(map.features[1], Feature::Named(0));
    let others = map.features.iter().filter(|&&f| f != Feature::Named(0));
    assert!(others.clone().all(|&f| f == Feature::None));
    assert_eq!(others.count(), 7);
    let Ground::Pictures(ground) = &map.ground else {
        panic!("a TA:K map has pictures");
    };
    assert_eq!((ground.width, ground.height), (2, 1));
    let expected =
        [(0x1a2b, 3, 5), (0xdead_beef, 4, 6)].map(|(picture, column, row)| PictureCell {
            picture,
            column,
            row,
        });
    assert_eq!(ground.cells, expected);
    assert_eq!(ground.cells[0].path(), "terrain/00001a2b.jpg");
    assert_eq!(map.minimap.unwrap().pixels, [8, 9]);
}

#[test]
fn both_versions_of_section_read_the_same() {
    let sections = [2, 3].map(|version| Section::read(&section(version)).unwrap());
    assert_eq!(sections[0], sections[1]);
    let section = &sections[0];
    assert_eq!((section.tiles.width(), section.tiles.height()), (2, 1));
    assert_eq!(section.tiles.grid(), [0, 1]);
    assert_eq!(section.heights, [20, 21, 22, 23, 24, 25, 26, 27]);
}

#[test]
fn tile_past_the_last_is_an_error() {
    let mut map = ta_map();
    map[TA_MAP_GRID] = 2;
    let mut section = section(3);
    section[SECTION_GRID] = 2;
    for error in [Map::read(&map).err(), Section::read(&section).err()] {
        assert!(
            matches!(error, Some(Error::BadTile { tile: 2, tiles: 2 })),
            "{error:?}"
        );
    }
}

#[test]
fn unknown_versions_are_errors() {
    let mut map = ta_map();
    put(&mut map, 0, 0x1020);
    assert!(matches!(
        Map::read(&map),
        Err(Error::UnknownVersion {
            version: 0x1020,
            ..
        })
    ));
    let mut section = section(3);
    put(&mut section, 0, 4);
    assert!(matches!(
        Section::read(&section),
        Err(Error::UnknownVersion { version: 4, .. })
    ));
}

#[test]
fn map_or_section_with_no_size_is_an_error() {
    let mut map = ta_map();
    put(&mut map, 4, 1);
    assert!(matches!(Map::read(&map), Err(Error::Empty { .. })));
    let mut section = section(3);
    put(&mut section, 20, 0);
    assert!(matches!(Section::read(&section), Err(Error::Empty { .. })));
}

type Read = fn(&[u8]) -> Result<(), Error>;

fn every_kind() -> [(Vec<u8>, usize, Read); 4] {
    let map: Read = |bytes| Map::read(bytes).map(|_| ());
    let section_: Read = |bytes| Section::read(bytes).map(|_| ());
    // The last number is how much of the header holds offsets and counts.
    [
        (ta_map(), 48, map),
        (kingdoms_map(), 48, map),
        // The reader does not look at a section's minimap, so leave it off.
        (without_minimap(section(2)), 28, section_),
        (without_minimap(section(3)), 28, section_),
    ]
}

fn without_minimap(mut section: Vec<u8>) -> Vec<u8> {
    section.truncate(section.len() - 128 * 128);
    section
}

#[test]
fn file_cut_short_anywhere_is_an_error() {
    for (bytes, _, read) in every_kind() {
        read(&bytes).unwrap();
        for len in 0..bytes.len() {
            assert!(read(&bytes[..len]).is_err(), "cut at {len}");
        }
    }
}

#[test]
fn offset_past_the_end_is_an_error() {
    for (map, offsets) in [
        (ta_map(), vec![0xc, 0x10, 0x14, 0x20, 0x28]),
        (
            kingdoms_map(),
            vec![0x10, 0x14, 0x18, 0x20, 0x24, 0x28, 0x2c],
        ),
    ] {
        for at in offsets {
            for value in [map.len() as u32, u32::MAX] {
                let mut bytes = map.clone();
                put(&mut bytes, at, value);
                assert!(
                    matches!(Map::read(&bytes), Err(Error::PastEnd { .. })),
                    "offset at {at:#x} set to {value:#x}"
                );
            }
        }
    }
    for at in [12, 24] {
        let mut bytes = section(3);
        put(&mut bytes, at, u32::MAX);
        assert!(matches!(Section::read(&bytes), Err(Error::PastEnd { .. })));
    }
}

#[test]
fn damaged_header_does_not_panic() {
    for (bytes, header, read) in every_kind() {
        for at in 4..header - 3 {
            for value in [0, 1, 3, 0x7fff_ffff, 0x8000_0000, u32::MAX] {
                let mut damaged = bytes.clone();
                put(&mut damaged, at, value);
                let _ = read(&damaged);
            }
        }
    }
}

#[test]
fn palette_drops_the_unused_byte() {
    let mut bytes: Vec<u8> = (0..256u32).flat_map(|i| [i as u8, 1, 2, 99]).collect();
    bytes.extend(b"ignored");
    let palette = Palette::read(&bytes).unwrap();
    assert_eq!(palette.0[0], [0, 1, 2]);
    assert_eq!(palette.0[255], [255, 1, 2]);
    assert!(matches!(
        Palette::read(&bytes[..1023]),
        Err(Error::PastEnd { .. })
    ));
}

#[test]
fn picture_is_decoded_to_colours() {
    let red = image::RgbImage::from_pixel(32, 16, image::Rgb([200, 0, 0]));
    let mut jpg = std::io::Cursor::new(Vec::new());
    red.write_to(&mut jpg, image::ImageFormat::Jpeg).unwrap();
    let picture = Picture::read(jpg.get_ref()).unwrap();
    assert_eq!((picture.width, picture.height), (32, 16));
    assert_eq!(picture.pixels.len(), 32 * 16);
    let [r, g, b] = picture.pixels[100];
    // JPG does not keep colours exactly.
    assert!(r > 190 && g < 10 && b < 10, "{r} {g} {b}");
    assert!(matches!(
        Picture::read(b"not a jpg"),
        Err(Error::BadPicture(_))
    ));
}
