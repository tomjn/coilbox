//! Converting Total Annihilation's `.3do` models into Spring's `.s3o`.
//!
//! Opening a `.3do` is a conversion rather than a read, and this crate is the
//! conversion. An `.s3o` binds one texture and stores coordinates into it. A
//! `.3do` names a small tile per face out of `unittextures/tatex/`, stores no
//! coordinates at all, and stretches each face over the whole of its tile. So
//! the tiles go onto one sheet ([`pack`]) and every face gets real coordinates
//! onto it ([`to_s3o`]).
//!
//! One sheet can serve one model or a folder of them, which is the difference
//! between opening a unit in the builder and converting a whole game. A game
//! wants the folder: the engine then binds one texture for the faction rather
//! than one per unit. [`Sheet`] is what makes that survive a second run, by
//! writing down where every tile landed so a later conversion shares the sheet
//! instead of repacking it and moving every tile out from under the models
//! already written against it.
//!
//! Nothing here touches the filesystem or an archive. Tiles arrive decoded and
//! the finished sheet leaves as pixels, so the same code serves a model on disk
//! and a model inside a packed game.

use std::collections::HashSet;

mod atlas;
mod convert;
mod flatten;
mod sheet;

pub use atlas::{
    pack, palette_tile_name, take_room, too_many, Packed, Placement, Rect, Tile, BORDER,
    MAX_PIXELS, MAX_SIDE, PALETTE_GREY, PALETTE_TILE, PALETTE_TILE_SIDE,
};
pub use convert::{corner_uv, is_dead_duplicate, to_s3o, to_s3o_with, Converted, Rects};
pub use flatten::{flatten, Batch, Flat, FlatPiece};
pub use sheet::{Sheet, SheetTile, FIRST_TOP_ROWS_VERSION, SHEET_DIR, SHEET_KIND, SHEET_VERSION};

/// This converter's version, from `Cargo.toml`. A compat manifest records the
/// version it was made with, but a build does not check it (issue #4678), so
/// moving it leaves every manifest buildable. What decides a compat mutator's
/// bytes is the compat writer its manifest names, so a change to what a
/// conversion writes keeps the old output for the writers that had it and
/// goes behind a new one (see `coilbox_compat::WRITER`).
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Whether `path`, a model's path inside a game, would lead out of the folder
/// it is joined onto. A colon names a drive or a file's stream on Windows, and
/// Windows drops dots and spaces from the end of a name.
pub fn leads_out(path: &str) -> bool {
    path.split(['/', '\\']).any(|part| {
        part.contains(':')
            || (!matches!(part, "" | ".") && part.trim_matches(['.', ' ']).is_empty())
    })
}

/// A finished sheet as PNG bytes, or `None` if the encoder refuses it.
///
/// The compression and filter are named rather than left to the `image`
/// crate's defaults, so a release of it that changes them cannot change the
/// bytes two players build (issue #4557). The PNG writer adds no time chunk.
pub fn encode_sheet(sheet: &image::RgbaImage) -> Option<Vec<u8>> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::ImageEncoder;
    let mut png = Vec::new();
    PngEncoder::new_with_quality(&mut png, CompressionType::Fast, FilterType::Adaptive)
        .write_image(
            sheet.as_raw(),
            sheet.width(),
            sheet.height(),
            image::ExtendedColorType::Rgba8,
        )
        .ok()?;
    Some(png)
}

/// The tiles a model's flat-colour faces need: a fallback grey always, plus one
/// small tile per distinct palette entry the model names that `palette`
/// resolves.
///
/// The fallback is unconditional, matching [`to_s3o`]'s indexing into it: a
/// model with no palette faces at all still gets one, unused, which costs eight
/// by eight pixels of sheet space and is simpler than threading "does this
/// model even have any" through both.
///
/// Alpha zero on every tile here, resolved or not, the same as an ordinary
/// tile's team-colour mask gets: on an `.s3o` the first texture's alpha is that
/// mask, and a palette face is not a region the player's colour belongs on
/// (`C3DOTextureHandler::LoadTexFiles`,
/// `rts/Rendering/Textures/3DOTextureHandler.cpp`, forces the same channel to
/// zero for its own `ta_color<N>` dummy textures).
pub fn palette_tiles(
    model: &coilbox_3do::Model,
    palette: Option<&coilbox_3do::Palette>,
) -> Vec<Tile> {
    let side = PALETTE_TILE_SIDE;
    let mut tiles = vec![Tile {
        name: PALETTE_TILE.to_string(),
        image: image::RgbaImage::from_pixel(side, side, image::Rgba(PALETTE_GREY)),
    }];

    for entry in palette_entries(model) {
        let Some(rgb) = usize::try_from(entry)
            .ok()
            .and_then(|i| palette.and_then(|p| p.get(i)).copied())
        else {
            continue;
        };
        tiles.push(Tile {
            name: palette_tile_name(entry),
            image: image::RgbaImage::from_pixel(
                side,
                side,
                image::Rgba([rgb[0], rgb[1], rgb[2], 0]),
            ),
        });
    }
    tiles
}

/// Every distinct palette entry `model`'s faces name, in the order they first
/// appear.
pub fn palette_entries(model: &coilbox_3do::Model) -> Vec<i32> {
    let mut out: Vec<i32> = Vec::new();
    let mut held = HashSet::new();
    for piece in model.root.walk() {
        for prim in &piece.primitives {
            if let coilbox_3do::Texture::Palette(entry) = prim.texture {
                if held.insert(entry) {
                    out.push(entry);
                }
            }
        }
    }
    out
}

/// Every distinct tile name `model`'s faces ask for, in the order they first
/// appear. An empty name is still a name (issue #2610): the engine resolves it
/// exactly like any other, appending `00` and looking it up as real artwork, so
/// it is collected here the same way. The format's actual "no texture" case is
/// a `Texture::Palette` entry, a distinct field this function does not read at
/// all.
pub fn tile_names(model: &coilbox_3do::Model) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut held = HashSet::new();
    for piece in model.root.walk() {
        for prim in &piece.primitives {
            if let coilbox_3do::Texture::Name(name) = &prim.texture {
                if held.insert(name.as_str()) {
                    out.push(name.clone());
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_models_path_stays_in_the_folder_it_is_joined_onto() {
        for path in [
            "objects3d/a.3do",
            "objects3d/arm/a.b..3do",
            "objects3d//./a.3do",
        ] {
            assert!(!leads_out(path), "{path}");
        }
        for path in [
            "objects3d/../a.3do",
            r"objects3d/a\..\a.3do",
            "objects3d/.. /a.3do",
            "objects3d/D:/a.3do",
        ] {
            assert!(leads_out(path), "{path}");
        }
    }

    fn palette_face(entry: i32) -> coilbox_3do::Primitive {
        coilbox_3do::Primitive {
            indices: vec![0, 1, 2],
            texture: coilbox_3do::Texture::Palette(entry),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: vec![[0.0, 1.0, 0.0]; 3],
        }
    }

    fn named_face(name: &str) -> coilbox_3do::Primitive {
        coilbox_3do::Primitive {
            indices: vec![0, 1, 2],
            texture: coilbox_3do::Texture::Name(name.into()),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: vec![[0.0, 1.0, 0.0]; 3],
        }
    }

    fn model_with(primitives: Vec<coilbox_3do::Primitive>) -> coilbox_3do::Model {
        coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: coilbox_3do::Piece {
                name: "body".into(),
                offset: [0.0; 3],
                vertices: vec![[0.0; 3], [1.0, 0.0, 0.0], [1.0, 0.0, 1.0]],
                primitives,
                children: Vec::new(),
            },
        }
    }

    fn a_palette() -> coilbox_3do::Palette {
        let mut palette = [[0u8; 3]; 256];
        palette[3] = [10, 20, 30];
        palette
    }

    /// The fallback is there whatever the model names, matching [`to_s3o`]'s
    /// unconditional indexing into it.
    #[test]
    fn there_is_always_a_fallback_tile() {
        let tiles = palette_tiles(&model_with(vec![named_face("arm2")]), None);

        assert_eq!(tiles.len(), 1);
        assert_eq!(tiles[0].name, PALETTE_TILE);
    }

    #[test]
    fn a_resolved_entry_gets_its_own_tile_in_its_own_colour() {
        let palette = a_palette();
        let tiles = palette_tiles(&model_with(vec![palette_face(3)]), Some(&palette));
        let tile = tiles
            .iter()
            .find(|t| t.name == palette_tile_name(3))
            .expect("the resolved entry has a tile");

        assert_eq!(tile.image.get_pixel(0, 0).0, [10, 20, 30, 0]);
    }

    /// Two faces naming the same entry get one tile, not two.
    #[test]
    fn one_tile_per_distinct_entry_a_model_uses() {
        let palette = a_palette();
        let tiles = palette_tiles(
            &model_with(vec![palette_face(3), palette_face(3)]),
            Some(&palette),
        );

        assert_eq!(tiles.len(), 2);
    }

    #[test]
    fn an_entry_outside_the_table_gets_no_tile_of_its_own() {
        let palette = a_palette();
        let tiles = palette_tiles(&model_with(vec![palette_face(300)]), Some(&palette));

        assert!(!tiles.iter().any(|t| t.name == palette_tile_name(300)));
    }

    /// The whole road, end to end, because every step of it has a way of being
    /// quietly wrong. Tiles are packed, a model is converted against the
    /// rectangles, the result is written as an `.s3o`, and then the file and
    /// the sidecar are read back and checked against each other.
    ///
    /// The check that matters is the last one: every coordinate in the written
    /// file has to land inside a tile the sidecar names. A coordinate that
    /// lands in the dead space between tiles draws that face in transparent
    /// black, which is invisible in a viewport that never opened the file and
    /// glaring in the game.
    #[test]
    fn a_written_s3o_reads_back_with_every_corner_on_a_tile_the_sidecar_names() {
        let mut tiles = vec![
            Tile {
                name: "arm2".into(),
                image: image::RgbaImage::from_pixel(64, 64, image::Rgba([1, 2, 3, 0])),
            },
            Tile {
                name: "arm3".into(),
                image: image::RgbaImage::from_pixel(32, 32, image::Rgba([4, 5, 6, 0])),
            },
        ];
        let palette = a_palette();
        let model = model_with(vec![
            named_face("arm2"),
            named_face("arm3"),
            palette_face(3),
        ]);
        tiles.extend(palette_tiles(&model, Some(&palette)));

        let packed = pack(&tiles).expect("pack");
        let sheet = Sheet::of(&packed, "objects3d.png");
        let converted = to_s3o(&model, &packed.rects, "3do/objects3d.png").expect("convert");
        let bytes = coilbox_s3o::write(&converted.model).expect("write");

        // From here on, only what is on disk: the file's own bytes and the
        // sidecar's own JSON, read back through the record rather than through
        // the values the pack handed out.
        let back = coilbox_s3o::read(&bytes).expect("read");
        let record = Sheet::read(&sheet.write().expect("write the record")).expect("read it back");
        let rects = record.rects();
        assert_eq!(back.texture1, "3do/objects3d.png");
        assert_eq!(back.texture2, "");

        let mut landed = std::collections::BTreeSet::new();
        let mut corners = 0;
        for piece in back.root.walk() {
            for vertex in &piece.vertices {
                corners += 1;
                let [u, v] = vertex.uv;
                let on = rects.iter().find(|(_, r)| {
                    (r.u0 - 1e-6..=r.u1 + 1e-6).contains(&u)
                        && (r.v1.min(r.v0) - 1e-6..=r.v0.max(r.v1) + 1e-6).contains(&v)
                });
                let (name, _) = on.unwrap_or_else(|| panic!("{u},{v} is on no tile"));
                landed.insert(name.clone());
            }
        }

        assert_eq!(corners, 9, "three faces of three corners each");
        assert_eq!(
            landed.into_iter().collect::<Vec<_>>(),
            vec!["/palette/3", "arm2", "arm3"],
            "each face landed on the tile it named"
        );
    }

    /// The sheet's pixels, the `.s3o` and the sidecar of one fixed conversion,
    /// hashed together. If this fails, the converter writes different bytes,
    /// and a compat mutator built from a manifest players may already have
    /// would change. Keep the old output for the compat writers that had it,
    /// put the change behind a new `coilbox_compat::WRITER` and add a compat
    /// manifest that names it, and only then record the new hash here.
    #[test]
    fn a_fixed_conversion_writes_the_same_bytes() {
        use sha2::{Digest, Sha256};

        let mut tiles = vec![
            Tile {
                name: "arm2".into(),
                image: image::RgbaImage::from_fn(64, 64, |x, y| {
                    image::Rgba([x as u8, y as u8, (x ^ y) as u8, 0])
                }),
            },
            Tile {
                name: "arm3".into(),
                image: image::RgbaImage::from_pixel(32, 32, image::Rgba([4, 5, 6, 0])),
            },
        ];
        let palette = a_palette();
        let model = model_with(vec![
            named_face("arm2"),
            named_face("arm3"),
            palette_face(3),
        ]);
        tiles.extend(palette_tiles(&model, Some(&palette)));
        let packed = pack(&tiles).expect("pack");
        let converted = to_s3o(&model, &packed.rects, "3do/objects3d.png").expect("convert");

        let mut hash = Sha256::new();
        hash.update(packed.image.as_raw());
        hash.update(coilbox_s3o::write(&converted.model).expect("write"));
        hash.update(Sheet::of(&packed, "objects3d.png").write().expect("record"));
        let hex: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();

        assert_eq!(
            hex, "1bca172f51de4114d1d1ee6a5abbc00959f14409daa6cff874c503277dbbe685",
            "the converter's output changed, so it needs a new compat writer"
        );
    }

    #[test]
    fn names_every_tile_once_in_the_order_it_first_appears() {
        let model = model_with(vec![
            named_face("arm2"),
            named_face("arm1"),
            named_face("arm2"),
        ]);

        assert_eq!(tile_names(&model), vec!["arm2", "arm1"]);
    }

    #[test]
    fn names_every_palette_entry_once_in_the_order_it_first_appears() {
        let model = model_with([9, 3, 9, -1, 3].map(palette_face).to_vec());

        assert_eq!(palette_entries(&model), vec![9, 3, -1]);
    }

    /// An empty name is a name the engine resolves to `"00"`, not the format's
    /// "no texture" case, so it is collected the same as any other (issue
    /// #2610).
    #[test]
    fn an_empty_name_is_still_a_name() {
        let model = model_with(vec![named_face("arm2"), named_face("")]);

        assert_eq!(tile_names(&model), vec!["arm2".to_string(), String::new()]);
    }

    /// A `.3do` of one textured triangle, laid out by hand: the root piece,
    /// its three corners, the triangle's indices, then the names.
    fn a_small_3do() -> Vec<u8> {
        const OBJECT: i32 = 13 * 4;
        let vertices = OBJECT;
        let indices = vertices + 3 * 12;
        let primitive = indices + 3 * 2;
        let texture = primitive + 8 * 4;
        let name = texture + 5;
        let mut out = Vec::new();
        let mut put = |values: &[i32]| {
            for v in values {
                out.extend_from_slice(&v.to_le_bytes());
            }
        };
        // Version, vertex and primitive counts, no selection face, offset from
        // the parent, name, a zero, the vertex and primitive offsets, and no
        // sibling or child.
        put(&[1, 3, 1, -1, 0, 0, 0, name, 0, vertices, primitive, 0, 0]);
        put(&[0, 0, 0, 65536, 0, 0, 65536, 0, 65536]);
        let mut out_indices = Vec::new();
        for i in [0u16, 1, 2] {
            out_indices.extend_from_slice(&i.to_le_bytes());
        }
        out.extend_from_slice(&out_indices);
        let mut put = |values: &[i32]| {
            for v in values {
                out.extend_from_slice(&v.to_le_bytes());
            }
        };
        put(&[0, 3, 0, indices, texture, 0, 0, 0]);
        out.extend_from_slice(b"arm2\0base\0");
        out
    }

    /// Every file one conversion of [`a_small_3do`] writes: the `.s3o`, the
    /// sheet's PNG and its record.
    fn convert_the_small_3do() -> [Vec<u8>; 3] {
        let model = coilbox_3do::read(&a_small_3do()).expect("the fixture parses");
        let mut tiles: Vec<Tile> = tile_names(&model)
            .into_iter()
            .map(|name| Tile {
                name,
                image: image::RgbaImage::from_fn(16, 16, |x, y| {
                    image::Rgba([(x * 16) as u8, (y * 16) as u8, 7, 0])
                }),
            })
            .collect();
        tiles.extend(palette_tiles(&model, None));
        let packed = pack(&tiles).expect("pack");
        let converted = to_s3o(&model, &packed.rects, "3do/objects3d.png").expect("convert");
        [
            coilbox_s3o::write(&converted.model).expect("write the model"),
            encode_sheet(&packed.image).expect("encode the sheet"),
            Sheet::of(&packed, "objects3d.png")
                .write()
                .expect("write the record"),
        ]
    }

    /// Two players build a compat mutator separately, and a multiplayer game
    /// needs the two to be the same bytes (issue #4557).
    #[test]
    fn converting_one_3do_twice_writes_the_same_bytes() {
        let first = convert_the_small_3do();
        let second = convert_the_small_3do();
        assert!(first.iter().all(|bytes| !bytes.is_empty()));
        assert_eq!(first, second);
        assert!(!first[2].contains(&b'\r'), "the record has LF endings");
    }

    /// The sheet's PNG bytes, which [`a_fixed_conversion_writes_the_same_bytes`]
    /// does not cover because it hashes the pixels. If this fails, the PNG
    /// writer changed what it writes for the same pixels. That changes the
    /// mutator two players build, so it needs the same new compat writer and
    /// manifest that test asks for.
    #[test]
    fn the_sheet_png_is_the_same_bytes() {
        use sha2::{Digest, Sha256};

        let [_, png, _] = convert_the_small_3do();
        let hex: String = Sha256::digest(&png)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(
            hex, "a96f7118a61f79b7b8df3bfc781862f00e14217f858a1b40522bf1827994101d",
            "the sheet's PNG bytes changed"
        );
    }
}
