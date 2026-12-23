//! Total Annihilation's own 3D scenery in an imported map (#6500): its wrecks,
//! heaps and dragon's teeth. Each `.3do` the author keeps is made into an
//! `.s3o` that the map carries, with its textures and a feature definition, from
//! the player's own copy of the game. The map then shows them in any game.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::Path;

use coilbox_3do_convert::{pack, palette_tiles, tile_names, to_s3o_with, Rect, Rects, Tile};
use coilbox_ta::{Files, Frame, Gaf, Map, Palette};
use image::{Rgba, RgbaImage};

use crate::custom_features::{lua_file, Keys, Request};
use crate::features::MAX_NAME_BYTES;
use crate::placer;
use crate::ta_catalogue::colours;
use crate::ta_place::FeatureDef;

#[cfg(test)]
mod drawn;

/// What the names of the features, models and textures start with, so that none
/// takes the place of one in the game. The floating features gadget looks for it.
const PREFIX: &str = "ta_";

/// The one texture that all of a map's models share.
const TEXTURE: &str = "ta_models.png";

/// How many times larger each texture is drawn on the sheet, and the pixels of
/// its own edge around it, the best first. TA shows a texture's pixels as they
/// are. The engine blurs them together, which on a larger one is only at the
/// pixels' edges. It also halves the sheet for models far away, and without room
/// around each texture its neighbours would then show at the edges of faces.
const SIZES: [(u32, u32); 3] = [(4, 16), (2, 8), (1, 4)];

/// How many parts each side of an uneven face is cut into, so that its texture
/// is stretched as TA does it.
const CUTS: u32 = 4;

/// What lifts the floating features to the top of the water.
const FLOATING: &str = "LuaGaia/Gadgets/coilbox_ta_floating.lua";
const FLOATING_LUA: &str =
    include_str!("../../../lua/ta-floating/luagaia/gadgets/coilbox_ta_floating.lua");

/// `name` as a feature's name or a file's, not yet in `taken`.
fn safe_name(name: &str, taken: &HashSet<String>) -> String {
    let clean: String = name
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    (1..)
        .map(|n: u32| match n {
            1 => String::new(),
            n => format!("_{n}"),
        })
        .map(|end| {
            let room = MAX_NAME_BYTES - PREFIX.len() - end.len();
            format!("{PREFIX}{}{end}", &clean[..clean.len().min(room)])
        })
        .find(|name| !taken.contains(name))
        .expect("there are more numbers than features")
}

/// The name in the new map of each feature of `map` that TA draws as a model, by
/// its name in TA in lower case.
pub fn names(map: &Map, defs: &HashMap<String, FeatureDef>) -> BTreeMap<String, String> {
    let models: BTreeSet<String> = map
        .feature_names
        .iter()
        .map(|name| name.to_ascii_lowercase())
        .filter(|name| defs.get(name).is_some_and(|def| !def.object.is_empty()))
        .collect();
    let mut taken = HashSet::new();
    models
        .into_iter()
        .map(|name| {
            let own = safe_name(&name, &taken);
            taken.insert(own.clone());
            (name, own)
        })
        .collect()
}

/// The first frame of each texture in `wanted`, by name. A name the game does
/// not have is left out.
fn textures(files: &Files, wanted: &BTreeSet<String>) -> Result<BTreeMap<String, Frame>, String> {
    let mut found = BTreeMap::new();
    for path in files.list("textures").map_err(|e| e.to_string())? {
        if found.len() == wanted.len() {
            break;
        }
        // One file that will not read leaves out only its own textures.
        let Some(gaf) = files
            .read(&path)
            .ok()
            .flatten()
            .and_then(|bytes| Gaf::read(bytes).ok())
        else {
            continue;
        };
        for name in wanted {
            if found.contains_key(name) {
                continue;
            }
            let frame = gaf
                .sequence(name)
                .and_then(|sequence| gaf.frame(sequence, 0).ok().flatten());
            if let Some(frame) = frame {
                found.insert(name.clone(), frame);
            }
        }
    }
    Ok(found)
}

/// The picture of `frame`. The alpha of a model's texture is where the player's
/// colour goes, and scenery has none. Three pixels of all the scenery's textures
/// are in the colour that a `.gaf` keeps for clear, and each takes the colour
/// nearest to it in its row, since a hole there would show the ground.
fn picture(frame: &Frame, palette: &Palette) -> RgbaImage {
    RgbaImage::from_fn(frame.width as u32, frame.height as u32, |x, y| {
        let row = &frame.pixels[y as usize * frame.width..][..frame.width];
        let colour = (0..frame.width)
            .filter_map(|at| Some((at.abs_diff(x as usize), row[at]?)))
            .min_by_key(|&(away, _)| away)
            .map_or(0, |(_, colour)| colour);
        let [r, g, b] = palette.0[usize::from(colour)];
        Rgba([r, g, b, 0])
    })
}

/// `tiles` on one sheet, and where on it a face finds each: its very edges.
fn sheet(tiles: &[Tile]) -> Result<(RgbaImage, Rects), String> {
    let mut problem = String::new();
    for (scale, room) in SIZES {
        let large: Vec<Tile> = tiles
            .iter()
            .map(|Tile { name, image }| {
                let (width, height) = (image.width() * scale, image.height() * scale);
                let from = |at: u32, side: u32| at.saturating_sub(room).min(side - 1) / scale;
                Tile {
                    name: name.clone(),
                    image: RgbaImage::from_fn(width + 2 * room, height + 2 * room, |x, y| {
                        *image.get_pixel(from(x, width), from(y, height))
                    }),
                }
            })
            .collect();
        match pack(&large) {
            Ok(packed) => {
                let side = packed.image.width() as f32;
                let rects = packed.placements.into_iter().map(|(name, at)| {
                    let rect = Rect {
                        u0: (at.left + room) as f32 / side,
                        v0: (at.top + room) as f32 / side,
                        u1: (at.left + at.width - room) as f32 / side,
                        v1: (at.top + at.height - room) as f32 / side,
                    };
                    (name, rect)
                });
                return Ok((packed.image, rects.collect()));
            }
            Err(e) => problem = e,
        }
    }
    Err(problem)
}

/// Makes the features in `wanted`, which are [`names`] of `map`, in the project
/// `folder`. Answers those it could not make whole, such as one with a texture
/// the game does not have, and those are not written.
pub fn write(
    folder: &Path,
    files: &Files,
    map: &Map,
    defs: &HashMap<String, FeatureDef>,
    wanted: &[String],
) -> Result<Vec<String>, String> {
    let wanted: Vec<(String, &FeatureDef)> = names(map, defs)
        .into_iter()
        .filter(|(_, own)| wanted.contains(own))
        .filter_map(|(name, own)| Some((own, defs.get(&name)?)))
        .collect();
    if wanted.is_empty() {
        return Ok(Vec::new());
    }

    let mut models: BTreeMap<String, coilbox_3do::Model> = BTreeMap::new();
    for (_, def) in &wanted {
        let object = def.object.to_ascii_lowercase();
        let model = files
            .read(&format!("objects3d/{object}.3do"))
            .ok()
            .flatten()
            .and_then(|bytes| coilbox_3do::read_two_sided(&bytes).ok());
        if let Some(model) = model {
            models.insert(object, model);
        }
    }
    let needed = models.values().flat_map(tile_names).collect();
    let mut tiles: BTreeMap<String, RgbaImage> = BTreeMap::new();
    if let Some((palette, _)) = colours(files, "") {
        for (name, frame) in textures(files, &needed)? {
            tiles.insert(name, picture(&frame, &palette));
        }
        for model in models.values() {
            for tile in palette_tiles(model, Some(&palette.0)) {
                tiles.insert(tile.name, tile.image);
            }
        }
    }
    let tiles: Vec<Tile> = tiles
        .into_iter()
        .map(|(name, image)| Tile { name, image })
        .collect();

    // By object, the name of each model's file.
    let mut made: HashMap<String, String> = HashMap::new();
    if !tiles.is_empty() {
        let (picture, rects) = sheet(&tiles)?;
        let mut taken = HashSet::new();
        for (object, model) in &models {
            let converted = to_s3o_with(model, &rects, TEXTURE, CUTS)?;
            // Faces with no colour would be grey.
            if converted.palette_faces > 0 {
                continue;
            }
            let bytes = coilbox_s3o::write(&converted.model).map_err(|e| e.to_string())?;
            let name = safe_name(object, &taken);
            let file = format!("{name}.s3o");
            put(folder, &format!("objects3d/{file}"), &bytes)?;
            taken.insert(name);
            made.insert(object.clone(), file);
        }
        if !made.is_empty() {
            let bytes = coilbox_3do_convert::encode_sheet(&picture)
                .ok_or("could not write the models' texture")?;
            put(folder, &format!("unittextures/{TEXTURE}"), &bytes)?;
        }
    }

    let mut unread = Vec::new();
    let mut floats = false;
    for (own, def) in wanted {
        let Some(file) = made.get(&def.object.to_ascii_lowercase()) else {
            unread.push(own);
            continue;
        };
        floats |= def.floats;
        let lua = definition(&own, def, file);
        put(folder, &format!("features/{own}.lua"), lua.as_bytes())?;
    }
    if floats {
        put(folder, FLOATING, FLOATING_LUA.as_bytes())?;
        placer::write_handlers(folder)?;
    }
    Ok(unread)
}

/// The definition of the feature `name`, drawn as the model in `file`, with what
/// TA's own says.
fn definition(name: &str, def: &FeatureDef, file: &str) -> String {
    let request = Request {
        name: name.to_string(),
        description: def.description.clone(),
        footprint_x: def.footprint.0 as u32,
        footprint_z: def.footprint.1 as u32,
        height: f64::from(def.height),
        blocking: def.blocking,
        reclaimable: def.reclaimable,
        metal: f64::from(def.metal),
        energy: f64::from(def.energy),
        damage: f64::from(def.damage),
        ..Request::default()
    };
    let keys = Keys {
        // The engine tips a feature to the slope it is on, and TA does not.
        upright: true,
        floating: def.floats,
        not_autoreclaimed: !def.autoreclaimable,
    };
    lua_file(&request, file, keys)
}

fn put(folder: &Path, path: &str, bytes: &[u8]) -> Result<(), String> {
    let path = folder.join(path);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("could not make {}: {e}", parent.display()))?;
    }
    std::fs::write(&path, bytes).map_err(|e| format!("could not write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::custom_features;
    use crate::ta_fit::Fit;
    use crate::ta_import::tests::{gaf, put as put_game, temp_dir, tnt, with_features};
    use crate::ta_import::{import, scenery, Imported};

    /// A `.3do` of one piece that is a square, 32 by 32, for each of `faces`,
    /// each 16 above the last and facing up. A face names a texture, or has a
    /// palette colour.
    fn model(faces: &[Result<&str, i32>]) -> Vec<u8> {
        let ints =
            |values: &[i32]| -> Vec<u8> { values.iter().flat_map(|v| v.to_le_bytes()).collect() };
        let count = faces.len() as i32;
        let vertices = 52;
        let indices = vertices + count * 4 * 12;
        let primitives = indices + count * 4 * 2;
        let mut name_at = primitives + count * 32;
        let mut out = ints(&[
            1,
            count * 4,
            count,
            -1,
            0,
            0,
            0,
            name_at,
            0,
            vertices,
            primitives,
            0,
            0,
        ]);
        for n in 0..count {
            for (x, z) in [(-16, 16), (16, 16), (16, -16), (-16, -16)] {
                out.extend(ints(&[x << 16, (n * 16) << 16, z << 16]));
            }
        }
        out.extend((0..count as u16 * 4).flat_map(u16::to_le_bytes));
        let mut names = b"base\0".to_vec();
        name_at += names.len() as i32;
        for (n, face) in faces.iter().enumerate() {
            let at = indices + n as i32 * 8;
            match face {
                Ok(name) => {
                    out.extend(ints(&[0, 4, 0, at, name_at, 0, 0, 0]));
                    names.extend(name.as_bytes());
                    names.push(0);
                    name_at += name.len() as i32 + 1;
                }
                Err(colour) => out.extend(ints(&[*colour, 4, 0, at, 0, 0, 0, 1])),
            }
        }
        out.extend(names);
        out
    }

    const DEFS: &str = "\
[Wreck-1]{category=arm_corpses;description=Wreckage;object=Tank;footprintx=3;
  footprintz=2;height=20;blocking=1;reclaimable=1;autoreclaimable=0;metal=63;
  energy=7;damage=236;}
[Lost]{category=arm_corpses;object=lost;}
[Bare]{category=arm_corpses;object=bare;}
[Buoy]{category=dragonteeth;object=TANK;nodrawundergray=1;blocking=0;}
[Oak]{category=trees;filename=green;seqname=oak;}
";

    fn made(tag: &str, models: &[&str]) -> Imported {
        let dir = temp_dir(tag);
        for folder in ["features", "objects3d", "textures"] {
            std::fs::create_dir_all(dir.join("game").join(folder)).unwrap();
        }
        put_game(&dir, "features/all.tdf", DEFS);
        put_game(&dir, "textures/a.gaf", gaf(&[("other", 50)]));
        put_game(&dir, "textures/b.gaf", gaf(&[("METAL3A", 200)]));
        put_game(&dir, "objects3d/tank.3do", model(&[Ok("metal3a"), Err(77)]));
        put_game(
            &dir,
            "objects3d/bare.3do",
            model(&[Ok("metal3a"), Ok("gone")]),
        );
        let names = ["WRECK-1", "lost", "bare", "buoy", "oak"];
        let at: Vec<_> = (0..5u16)
            .map(|n| (10 + 5 * usize::from(n), 10, n))
            .collect();
        put_game(
            &dir,
            "maps/a.tnt",
            with_features(tnt(64, |_, _| 90), 128, &names, &at),
        );
        let game = dir.join("game");
        let owns: Vec<_> = scenery(&game, "maps/a.tnt", None, Fit::Pad)
            .unwrap()
            .places
            .into_iter()
            .map(|at| at.own.unwrap_or_default())
            .collect();
        assert_eq!(owns, ["ta_wreck_1", "ta_lost", "ta_bare", "ta_buoy", ""]);
        let models: Vec<_> = models.iter().map(|name| name.to_string()).collect();
        import(
            &dir,
            "Made",
            &game,
            "maps/a.tnt",
            None,
            Fit::Pad,
            &models,
            &|_| {},
        )
        .unwrap()
    }

    #[test]
    fn a_model_ships_with_its_texture_and_the_values_of_its_tdf() {
        let made = made("models", &["ta_wreck_1"]);
        assert_eq!(made.unread_models, Vec::<String>::new());
        let (found, errors) = custom_features::definitions(&made.folder);
        assert_eq!(errors, Vec::<String>::new());
        let [wreck] = &found[..] else {
            panic!("{found:?}");
        };
        assert_eq!(wreck.name, "ta_wreck_1");
        assert_eq!(wreck.description, "Wreckage");
        assert_eq!(wreck.object.as_deref(), Some("ta_tank.s3o"));
        assert_eq!((wreck.footprint_x, wreck.footprint_z), (3.0, 2.0));
        assert_eq!((wreck.height, wreck.damage), (20.0, 236.0));
        assert_eq!((wreck.metal, wreck.energy), (63.0, 7.0));
        assert!(wreck.blocking && wreck.reclaimable && wreck.owned);
        let keys = Keys {
            upright: true,
            floating: false,
            not_autoreclaimed: true,
        };
        assert_eq!(wreck.keys, keys);

        let bytes = std::fs::read(made.folder.join("objects3d/ta_tank.s3o")).unwrap();
        let model = coilbox_s3o::read(&bytes).unwrap();
        assert_eq!(model.texture1, TEXTURE);
        let sheet = image::open(made.folder.join("unittextures").join(TEXTURE))
            .unwrap()
            .into_rgba8();
        let side = sheet.width() as f32;
        // Just inside each corner: its texture's grey on the first face, the
        // clear pixel at its top left filled in, and the palette's on the second.
        let vertices = &model.root.vertices;
        assert_eq!((vertices.len(), model.root.indices.len()), (8, 12));
        for (face, grey) in vertices.chunks(4).zip([200, 77]) {
            let middle = [0, 1].map(|n| face.iter().map(|v| v.uv[n]).sum::<f32>() / 4.0);
            for vertex in face {
                let [x, y] = [0, 1]
                    .map(|n| (vertex.uv[n] * 0.99 + middle[n] * 0.01) * side)
                    .map(|at| at as u32);
                assert_eq!(sheet.get_pixel(x, y).0, [grey, grey, grey, 0]);
            }
        }
        // As large as in TA, and north still north.
        assert_eq!(vertices[0].pos, [-16.0, 0.0, -16.0]);
        assert!(!made.folder.join("LuaGaia").exists());
    }

    #[test]
    fn a_model_that_would_not_be_whole_is_left_out_and_named() {
        let wanted = ["ta_wreck_1", "ta_lost", "ta_bare", "ta_oak"];
        let made = made("not-whole", &wanted);
        assert_eq!(made.unread_models, ["ta_bare", "ta_lost"]);
        let (found, _) = custom_features::definitions(&made.folder);
        assert_eq!(found.len(), 1);
        assert!(!made.folder.join("objects3d/ta_bare.s3o").exists());
    }

    #[test]
    fn a_floating_feature_brings_what_lifts_it() {
        let made = made("floating", &["ta_buoy"]);
        let (found, _) = custom_features::definitions(&made.folder);
        assert!(found[0].keys.floating && !found[0].blocking);
        for file in [FLOATING, "LuaGaia/main.lua", "LuaGaia/draw.lua"] {
            let text = std::fs::read_to_string(made.folder.join(file)).unwrap();
            assert!(placer::is_ours(&text), "{file}");
        }
    }

    #[test]
    fn nothing_is_written_when_no_model_is_wanted() {
        let made = made("unwanted", &[]);
        for folder in ["features", "objects3d", "unittextures"] {
            assert!(!made.folder.join(folder).exists(), "{folder}");
        }
    }

    #[test]
    fn a_long_name_is_cut_and_kept_apart() {
        let long = "a".repeat(40);
        let first = safe_name(&long, &HashSet::new());
        assert_eq!(first.len(), MAX_NAME_BYTES);
        let second = safe_name(&long, &HashSet::from([first.clone()]));
        assert_eq!(second.len(), MAX_NAME_BYTES);
        assert!(second.ends_with("a_2") && second != first);
    }
}
