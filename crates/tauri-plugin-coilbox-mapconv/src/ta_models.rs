//! Total Annihilation's own scenery in an imported map. Each `.3do` the author
//! keeps, such as a wreck (#6500) or one of TA: Kingdoms' walls and units turned
//! to stone (#6512), is made into an `.s3o` that the map carries, with its
//! textures and a feature definition, from the player's own copy of the game. So
//! is each of TA's pictures, such as a tree (#6496). The map then shows them in
//! any game.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque};
use std::path::Path;

use coilbox_3do::Texture;
use coilbox_3do_convert::{
    pack, palette_tiles, take_room, tile_names, to_s3o_with, too_many, Rect, Rects, Tile,
    MAX_PIXELS,
};
use coilbox_ta::{Files, Frame, Gaf, Game, Map, Palette};
use coilbox_tdf::Node;
use image::{Rgba, RgbaImage};

use crate::custom_features::{lua_file, most_bytes, Keys, Request, BY_GAME, CARD, CHOICE, SOLID};
use crate::features::MAX_NAME_BYTES;
use crate::placer;
use crate::ta_catalogue::{colours, describe};
use crate::ta_import::pcx_palette;
use crate::ta_marks::{Arts, Mark, HALF};
use crate::ta_place::FeatureDef;

mod camera;
mod fire;
mod form;
mod pictures;
mod shaded;
mod shape;

#[cfg(test)]
mod drawn;
#[cfg(test)]
mod shown;

use form::{form, is_decal, is_mark, kingdoms_form, Form};
use pictures::Drawing;
use shaded::Shades;

/// What the names of the features, models and textures start with, so that none
/// takes the place of one in the game. The floating features gadget looks for it.
pub(crate) const PREFIX: &str = "ta_";

/// The one texture that all of a map's models share.
const TEXTURE: &str = "ta_models.png";

/// The second texture, which says where the first has holes. One of TA: Kingdoms' maps
/// has it only if there is a hole.
const MASK: &str = "ta_models_mask.png";

/// The sheet's name, for [`pictures::textures`].
const MODELS: &str = "ta_models";

/// How many times larger each texture is drawn on the sheet, and the pixels of
/// its own edge around it, the best first. TA shows a texture's pixels as they
/// are. The engine blurs them together, which on a larger one is only at the
/// pixels' edges. It also halves the sheet for models far away, and without room
/// around each texture its neighbours would then show at the edges of faces.
const SIZES: [(u32, u32); 3] = [(4, 16), (2, 8), (1, 4)];

/// The pixels around a texture at the last of [`SIZES`], where it is as small as
/// it gets.
const LEAST_ROOM: u32 = SIZES[2].1;

/// How many parts each side of an uneven face is cut into, so that its texture
/// is stretched as TA does it.
const CUTS: u32 = 4;

/// How many times as much an uneven face takes once it is cut, against what the
/// reader counts for its four corners, rounded up. All the models of a map share
/// one limit, for the models as they are read and as they become. The most a map
/// of the game's own reads is 2,973,511 bytes, a twelfth of its part.
const CUT_GROWTH: usize = {
    let cuts = CUTS as usize;
    let cut = (cuts + 1).pow(2) * coilbox_s3o::VERTEX_SIZE + cuts.pow(2) * 6 * 4;
    let read = size_of::<coilbox_3do::Primitive>() + 4 * coilbox_3do::CORNER_BYTES;
    cut.div_ceil(read)
};

/// What lifts the floating features to the top of the water.
pub(crate) const FLOATING: &str = "LuaGaia/Gadgets/coilbox_ta_floating.lua";
pub(crate) const FLOATING_LUA: &str =
    include_str!("../../../lua/ta-floating/luagaia/gadgets/coilbox_ta_floating.lua");

/// What burns, reclaims and plays the features made of pictures.
pub(crate) const SCENERY: &str = "LuaGaia/Gadgets/coilbox_ta_scenery.lua";
pub(crate) const SCENERY_LUA: &str =
    include_str!("../../../lua/ta-scenery/luagaia/gadgets/coilbox_ta_scenery.lua");

/// What draws the flames of those that burn.
const FIRE: &str = "LuaGaia/Gadgets/coilbox_ta_fire.lua";
const FIRE_LUA: &str = include_str!("../../../lua/ta-fire/luagaia/gadgets/coilbox_ta_fire.lua");

/// What lays the pictures of plants and heaps on the ground from the start of a match.
pub(crate) const GROUND: &str = "LuaGaia/Gadgets/coilbox_ta_ground.lua";
pub(crate) const GROUND_LUA: &str =
    include_str!("../../../lua/ta-ground/luagaia/gadgets/coilbox_ta_ground.lua");

/// Which of a picture's models the game gets, and the folders in `objects3d/` of those
/// that are not for every game.
pub(crate) const CHOICE_LUA: &str =
    include_str!("../../../lua/ta-scenery/mapconfig/coilbox_ta_models.lua");
const PLAIN: &str = "ta_plain";
const LIT: &str = "ta_lit";
const BAR: &str = "ta_bar";

/// `name` as a feature's name or a file's, not yet in `taken`.
fn safe_name(name: &str, taken: &HashSet<String>) -> String {
    let clean: String = name
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    // Beyond All Reason gives what has these in its name the looks of its own wrecks.
    let clean = clean.replace("_dead", "dead").replace("_heap", "heap");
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

/// Whether coilbox makes `def` from TA's own files: its model, or its picture.
fn is_own(def: &FeatureDef) -> bool {
    let drawn = !def.seqname.is_empty() && !def.filename.is_empty();
    !def.is_resource() && (!def.object.is_empty() || drawn)
}

/// The name in the new map of each feature of `map` that TA has a model or a
/// picture of, and of each that one of those turns into, by its name in TA in
/// lower case.
pub fn names(map: &Map, defs: &HashMap<String, FeatureDef>) -> BTreeMap<String, String> {
    let own = |name: &String| defs.get(name).is_some_and(is_own);
    let placed: BTreeSet<String> = map
        .feature_names
        .iter()
        .map(|name| name.to_ascii_lowercase())
        .filter(own)
        .collect();
    let mut found = BTreeMap::new();
    let mut taken = HashSet::new();
    let mut left: VecDeque<String> = placed.into_iter().collect();
    while let Some(name) = left.pop_front() {
        if found.contains_key(&name) {
            continue;
        }
        left.extend(turns_into(&defs[&name]).filter(own));
        let safe = safe_name(&name, &taken);
        taken.insert(safe.clone());
        found.insert(name, safe);
    }
    found
}

/// What a feature becomes when it is destroyed, burnt or reclaimed.
fn turns_into(def: &FeatureDef) -> impl Iterator<Item = String> + use<> {
    [&def.dead, &def.burnt, &def.reclaimed]
        .map(|name| name.to_ascii_lowercase())
        .into_iter()
        .filter(|name| !name.is_empty())
}

/// The first frame of each texture in `wanted`, by name. A name the game does
/// not have is left out. An error when they hold more than [`most_bytes`].
fn textures(files: &Files, wanted: &BTreeSet<String>) -> Result<BTreeMap<String, Frame>, String> {
    let mut left = most_bytes();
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
                left = left
                    .checked_sub(size_of_val(&frame.pixels[..]))
                    .ok_or("the textures of the map's models are too large")?;
                found.insert(name.clone(), frame);
            }
        }
    }
    Ok(found)
}

/// The number of the colour that TA: Kingdoms does not draw where a model's
/// texture has it, so that what is behind shows. TA draws them all.
fn hole(files: &Files) -> Option<u8> {
    /// What the game takes where its file does not say.
    const USUAL: u8 = 5;
    if files.install.game() == Game::TotalAnnihilation {
        return None;
    }
    let bytes = files.read("gamedata/render.tdf").ok().flatten();
    let named = bytes
        .and_then(|bytes| coilbox_tdf::parse_ta(&coilbox_tdf::decode(&bytes).0).ok())
        .and_then(|document| {
            let pair = document
                .lookup(&["RENDERINFO", "transparentcolor"])
                .ok()??;
            pair.value.trim().parse().ok()
        });
    Some(named.unwrap_or(USUAL))
}

/// The picture of `frame`, with an alpha of 255 where there is nothing to draw:
/// where a TA: Kingdoms texture has the colour `hole`. The colour there is the
/// nearest drawn one, as the engine mixes it into the edge.
///
/// In TA nothing is a hole. Three pixels of all its scenery's textures are in the
/// colour that a `.gaf` keeps for clear, and they are drawn in the nearest one
/// too, since a hole there would show the ground.
fn picture(frame: &Frame, palette: &Palette, hole: Option<u8>) -> RgbaImage {
    let drawn = |x: usize, y: usize| {
        frame.pixels[y * frame.width + x].filter(|&colour| Some(colour) != hole)
    };
    let in_row = |x: u32, y: usize| {
        (0..frame.width)
            .filter_map(|at| Some((at.abs_diff(x as usize), drawn(at, y)?)))
            .min_by_key(|&(away, _)| away)
            .map(|(_, colour)| colour)
    };
    // The rows with something drawn.
    let rows: Vec<usize> = (0..frame.height)
        .filter(|&y| in_row(0, y).is_some())
        .collect();
    RgbaImage::from_fn(frame.width as u32, frame.height as u32, |x, y| {
        let row = rows.iter().min_by_key(|row| row.abs_diff(y as usize));
        let colour = row.and_then(|&row| in_row(x, row)).unwrap_or(0);
        let [r, g, b] = palette.0[usize::from(colour)];
        let open = hole.is_some() && drawn(x as usize, y as usize).is_none();
        Rgba([r, g, b, if open { 255 } else { 0 }])
    })
}

/// `tiles` on one sheet in the first of `sizes` that they fit in, which are of
/// [`SIZES`], and where on it a face finds each: its very edges.
fn sheet(tiles: &[Tile], sizes: &[(u32, u32)]) -> Result<(RgbaImage, Rects), String> {
    let mut problem = String::new();
    for &(scale, room) in sizes {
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

/// Adds to `arts` the picture of each feature in `wanted`, which are [`names`]
/// of `map`, that TA paints on the ground, such as a scar. Compile stamps it on
/// the ground's own texture, which shows the very pixels TA does. Answers the
/// mark each leaves at its place. `world` is the map's, as [`colours`] has it.
pub fn marks(
    files: &Files,
    map: &Map,
    world: &str,
    defs: &HashMap<String, FeatureDef>,
    wanted: &[String],
    arts: &mut Arts,
) -> BTreeMap<String, Mark> {
    let painted: Vec<(String, String)> = names(map, defs)
        .into_iter()
        .filter(|(name, own)| wanted.contains(own) && is_mark(&defs[name]))
        .collect();
    if painted.is_empty() {
        return BTreeMap::new();
    }
    let Some((palette, blend)) = colours(files, world) else {
        return BTreeMap::new();
    };
    let described = describe(files, defs, painted.iter().map(|(name, _)| name.as_str()));
    described
        .iter()
        .zip(&painted)
        .filter_map(|(one, (_, own))| {
            let half = one.def.animtrans;
            let mark = arts.add(own, one.picture()?, half, &palette, &blend)?;
            Some((own.clone(), mark))
        })
        .collect()
}

/// One of TA: Kingdoms' sides. The first three letters of a model's name say
/// which it belongs to, and it is in that side's colours on every map.
struct Side {
    /// In lower case.
    prefix: String,
    /// `None` where the game does not have the file.
    palette: Option<Palette>,
    /// What is on every face of a unit that is turned to stone, under a name that
    /// no texture has.
    stone: Option<(String, Frame)>,
}

/// The sides of the game in its own order. TA has none.
fn sides(files: &Files) -> Vec<Side> {
    let bytes = files.read("gamedata/sidedata.tdf").ok().flatten();
    let Some(document) = bytes
        .filter(|_| files.install.game() == Game::Kingdoms)
        .and_then(|bytes| coilbox_tdf::parse_ta(&coilbox_tdf::decode(&bytes).0).ok())
    else {
        return Vec::new();
    };
    let tree = document.tree();
    (0..)
        .map_while(|n| match tree.get(&format!("side{n}")) {
            Some(Node::Table(keys)) => Some(keys),
            _ => None,
        })
        .map(|keys| {
            let word = |key: &str| match keys.get(key) {
                Some(Node::Value(value)) => value.trim().to_ascii_lowercase(),
                _ => String::new(),
            };
            // It names a `.pal`, and the game reads the `.pcx`.
            let palette = word("palette");
            let palette = palette.rsplit_once('.').map_or(&*palette, |(name, _)| name);
            let (gaf, sequence) = (word("stonegaf"), word("stoneanim"));
            let stone = files
                .read(&format!("anims/{gaf}.gaf"))
                .ok()
                .flatten()
                .and_then(|bytes| Gaf::read(bytes).ok())
                .and_then(|gaf| gaf.frame(gaf.sequence(&sequence)?, 0).ok().flatten());
            Side {
                prefix: word("nameprefix"),
                palette: pcx_palette(files, palette),
                stone: stone.map(|frame| (format!("/stone/{gaf}/{sequence}"), frame)),
            }
        })
        .collect()
}

/// Puts the texture called `name` on every face of `piece` and those below it,
/// the plain coloured ones too.
fn cover(piece: &mut coilbox_3do::Piece, name: &str) {
    for face in &mut piece.primitives {
        face.texture = Texture::Name(name.to_string());
    }
    for child in &mut piece.children {
        cover(child, name);
    }
}

/// Turns `model` half way round, to face as the games show it on a map.
///
/// Both games negate x and z in the model of a feature after they read it
/// (`TotalA.exe` at 0x4cb590, `Kingdoms Demo.exe` at 0x556200) and draw it with no
/// other turn, at x across the screen and -z down it. So a corner is at -x east and
/// z south, where [`coilbox_3do`] and the engine have it at x and -z.
fn turn(model: &mut coilbox_3do::Model) {
    fn round(at: &mut [f32; 3]) {
        at[0] = -at[0];
        at[2] = -at[2];
    }
    fn turn_piece(piece: &mut coilbox_3do::Piece) {
        round(&mut piece.offset);
        piece.vertices.iter_mut().for_each(round);
        for face in &mut piece.primitives {
            round(&mut face.normal);
            face.vertex_normals.iter_mut().for_each(round);
        }
        piece.children.iter_mut().for_each(turn_piece);
    }
    round(&mut model.mid);
    turn_piece(&mut model.root);
}

/// How far above the ground the lowest face of a TA: Kingdoms model is put. It
/// moves the model half a pixel up the game's screen.
const CLEAR: f32 = 1.0;

/// Raises `model` until the ground hides none of the faces that the game's camera
/// sees. The game draws the ground first and all of a model over it, and much of
/// its rubble is level with the ground or a little under it.
fn lift(model: &mut coilbox_3do::Model) {
    let up = clear_by(model);
    model.root.offset[1] += up;
    model.mid[1] += up;
}

/// The most that a heap of wreckage is raised. Its picture on the ground shows what is
/// still hidden, and more would leave it in the air.
const HEAP: f32 = 3.0;

/// The same for one of TA's heaps, along the line of sight of its camera, which then
/// sees it where it was.
fn raise(model: &mut coilbox_3do::Model) {
    let up = clear_by(model).min(HEAP);
    for at in [&mut model.root.offset, &mut model.mid] {
        at[1] += up;
        at[2] += up / 2.0;
    }
}

fn is_heap(def: &FeatureDef) -> bool {
    def.category.eq_ignore_ascii_case("heaps")
}

/// How far `model` is from being clear of the ground.
fn clear_by(model: &coilbox_3do::Model) -> f32 {
    fn lowest(piece: &coilbox_3do::Piece, above: f32) -> f32 {
        let base = above + piece.offset[1];
        let faces = piece
            .primitives
            .iter()
            // The camera is to the south, twice as high up as it is far away.
            .filter(|face| 2.0 * face.normal[1] + face.normal[2] > 0.0)
            .map(|face| {
                let heights = face
                    .indices
                    .iter()
                    .map(|&at| piece.vertices[at as usize][1]);
                base + heights.fold(f32::MIN, f32::max)
            });
        faces
            .chain(piece.children.iter().map(|child| lowest(child, base)))
            .fold(f32::MAX, f32::min)
    }
    (CLEAR - lowest(&model.root, 0.0)).max(0.0)
}

/// A model that is wanted, by its name in TA in lower case and whether it is
/// turned to stone.
type Wanted = (String, bool);

fn wanted_model(def: &FeatureDef) -> Wanted {
    (def.object.to_ascii_lowercase(), def.stone)
}

/// What [`write`] could not do.
pub struct Missing {
    /// Those it could not make whole, such as one with a texture the game does not
    /// have. They are not written.
    pub models: Vec<String>,
    /// Whether what burns has no flames, as their pictures are too large.
    pub flames: bool,
}

/// Makes the features in `wanted`, which are [`names`] of `map`, in the project
/// `folder`, and those they turn into. Those in `marked` are already on the ground.
/// `world` is the map's, as [`colours`] has it.
pub fn write(
    folder: &Path,
    files: &Files,
    map: &Map,
    world: &str,
    defs: &HashMap<String, FeatureDef>,
    wanted: &[String],
    marked: &BTreeMap<String, Mark>,
) -> Result<Missing, String> {
    let owns = names(map, defs);
    let mut all: BTreeMap<&String, &FeatureDef> = BTreeMap::new();
    let mut left: Vec<&String> = owns
        .iter()
        .filter(|(_, own)| wanted.contains(own) && !marked.contains_key(*own))
        .map(|(name, _)| name)
        .collect();
    while let Some(name) = left.pop() {
        let def = &defs[name];
        if all.insert(name, def).is_none() {
            left.extend(turns_into(def).filter_map(|next| Some(owns.get_key_value(&next)?.0)));
        }
    }
    let mut taken = HashSet::new();
    let mut made = write_models(folder, files, world, &all, &mut taken)?;
    made.extend(write_pictures(
        folder, files, world, defs, &all, &mut taken,
    )?);

    let burning: Vec<fire::Burning> = all
        .iter()
        .filter(|(_, def)| def.flammable && !def.indestructible)
        .filter_map(|(name, def)| {
            Some(fire::Burning {
                flat: made.get(*name)?.leans,
                name: &owns[*name],
                def,
            })
        })
        .collect();
    let burns = match colours(files, world) {
        Some((palette, _)) => fire::write(folder, files, &palette, &burning)?,
        None => fire::Written::default(),
    };

    let mut unread = Vec::new();
    let mut brings = Brings::default();
    for (name, def) in all {
        let own = &owns[name];
        let Some(look) = made.get(name) else {
            // One that is a mark can also be what another turns into.
            if wanted.contains(own) && !marked.contains_key(own) {
                unread.push(own.clone());
            }
            continue;
        };
        // What could not be made is nothing to turn into.
        let turns = |into: &String| {
            let into = into.to_ascii_lowercase();
            made.get(&into).map(|_| owns[&into].clone())
        };
        let ticks = burns.ticks.get(own).copied();
        let lua = definition(own, def, look, ticks, turns, &mut brings);
        put(folder, &format!("features/{own}.lua"), lua.as_bytes())?;
    }
    if brings.floating {
        put(folder, FLOATING, FLOATING_LUA.as_bytes())?;
    }
    if brings.scenery {
        put(folder, SCENERY, SCENERY_LUA.as_bytes())?;
    }
    if brings.ground {
        put(folder, GROUND, GROUND_LUA.as_bytes())?;
    }
    if brings.choice {
        put(folder, CHOICE, CHOICE_LUA.as_bytes())?;
    }
    if brings.floating || brings.scenery || brings.ground {
        placer::write_handlers(folder)?;
    }
    Ok(Missing {
        models: unread,
        flames: burns.too_large,
    })
}

/// What each of `wanted`, which are [`names`] of `map`, looks like in the game,
/// by that name: its picture, the first of those it plays, or its model from the
/// game's own camera. One that [`write`] could not make is left out. `world` is
/// the map's, as [`colours`] has it.
pub fn seen(
    files: &Files,
    map: &Map,
    world: &str,
    defs: &HashMap<String, FeatureDef>,
    wanted: &HashSet<&str>,
) -> HashMap<String, RgbaImage> {
    let owns: BTreeMap<String, String> = names(map, defs)
        .into_iter()
        .filter(|(_, own)| wanted.contains(own.as_str()))
        .collect();
    let mut found = HashMap::new();
    if let Some((palette, _)) = colours(files, world) {
        let drawn = owns.keys().filter(|name| defs[*name].object.is_empty());
        for one in describe(files, defs, drawn.map(String::as_str)) {
            if let Some(frame) = one.picture() {
                found.insert(owns[&one.name].clone(), pictures::whole(frame, &palette));
            }
        }
    }
    let Ok(converted) = convert(files, world, owns.keys().map(|name| &defs[name])) else {
        return found;
    };
    for (name, own) in &owns {
        let model = converted.models.get(&wanted_model(&defs[name]));
        let picture = model.and_then(|model| camera::draw(model, &converted.sheet).cut());
        found.extend(picture.map(|picture| (own.clone(), picture)));
    }
    found
}

/// How a feature is drawn.
#[derive(Debug, Clone, Default)]
struct Look {
    /// Its model's file. Empty for one that is only a picture on the ground.
    file: String,
    /// It leans with the slope it is on.
    leans: bool,
    /// Its second texture says that parts of it are not drawn.
    cut_out: bool,
    /// The game chooses between its models: [`SOLID`] or [`CARD`].
    by_game: Option<&'static str>,
    /// How many pictures it plays, and for how many ticks of 1/30 of a second
    /// each shows.
    frames: usize,
    ticks: u32,
    decal: Option<(String, u32, u32)>,
}

/// Models with the sheet they share.
#[derive(Default)]
struct Converted {
    models: BTreeMap<Wanted, coilbox_s3o::Model>,
    /// Those of them with a hole.
    cut_out: BTreeSet<Wanted>,
    /// The colours, with an alpha of 255 for a hole, as [`picture`] has it.
    sheet: RgbaImage,
    /// TA's own light is painted on them.
    shaded: bool,
}

/// Converts the models of those of `defs` that have one. One that cannot be made
/// whole is left out.
fn convert<'a>(
    files: &Files,
    world: &str,
    defs: impl Iterator<Item = &'a FeatureDef> + Clone,
) -> Result<Converted, String> {
    let mut problem = String::new();
    for detail in shaded::DETAIL {
        match convert_at(files, world, defs.clone(), detail, MAX_PIXELS) {
            Ok(converted) => return Ok(converted),
            Err(e) => problem = e,
        }
    }
    Err(problem)
}

/// [`convert`] with this much [`shaded::DETAIL`]. An error when the textures need
/// more than the `room` pixels of a sheet.
fn convert_at<'a>(
    files: &Files,
    world: &str,
    defs: impl Iterator<Item = &'a FeatureDef> + Clone,
    detail: f32,
    mut room: u64,
) -> Result<Converted, String> {
    let kingdoms = files.install.game() == Game::Kingdoms;
    let sides = sides(files);
    let shades = Shades::of(files);
    // The game draws a model that is no side's in the colours of the map's trees.
    let own_colours = colours(files, world).map(|(palette, _)| palette);
    // The colours that the models are in, each once. A texture is on the sheet
    // for each of them that it is seen in.
    let mut palettes: Vec<&Palette> = Vec::new();
    let mut models: BTreeMap<Wanted, (usize, coilbox_3do::Model)> = BTreeMap::new();
    let mut frames: BTreeMap<String, Frame> = BTreeMap::new();
    let mut left = most_bytes() / (1 + CUT_GROWTH);
    // A model is read once, for the last feature that has it.
    let defs = defs.filter(|def| !def.object.is_empty());
    let mut last: HashMap<Wanted, &FeatureDef> =
        defs.clone().map(|def| (wanted_model(def), def)).collect();
    for def in defs {
        let Some(def) = last.remove(&wanted_model(def)) else {
            continue;
        };
        let (object, stone) = wanted_model(def);
        let side = sides
            .iter()
            .rfind(|side| object.get(..3).unwrap_or(&object) == side.prefix);
        let palette = side.map_or(own_colours.as_ref(), |side| side.palette.as_ref());
        let model = files
            .read(&format!("objects3d/{object}.3do"))
            .ok()
            .flatten()
            .and_then(|bytes| coilbox_3do::read_two_sided_within(&bytes, &mut left).ok());
        let (Some(palette), Some(mut model)) = (palette, model) else {
            continue;
        };
        let picture = side.and_then(|side| side.stone.as_ref());
        if let Some((name, frame)) = picture.filter(|_| stone) {
            cover(&mut model.root, name);
            frames.insert(name.clone(), frame.clone());
        }
        turn(&mut model);
        if kingdoms {
            lift(&mut model);
        } else if is_heap(def) {
            raise(&mut model);
        }
        if shades.is_some() {
            shaded::shade(&mut model, detail);
        }
        let number = palettes
            .iter()
            .position(|known| *known == palette)
            .unwrap_or_else(|| {
                palettes.push(palette);
                palettes.len() - 1
            });
        models.insert((object, stone), (number, model));
    }
    if models.is_empty() {
        return Ok(Converted::default());
    }
    let needed = models
        .values()
        .flat_map(|(_, model)| tile_names(model))
        .filter_map(|name| match shades {
            Some(_) => match shaded::parts(&name)?.2 {
                Texture::Name(name) => Some(name),
                Texture::Palette(_) => None,
            },
            None => Some(name),
        })
        .filter(|name| !frames.contains_key(name))
        .collect();
    frames.extend(textures(files, &needed)?);
    let hole = hole(files);
    let mut tiles: BTreeMap<String, RgbaImage> = BTreeMap::new();
    for (number, model) in models.values() {
        let palette = palettes[*number];
        for name in tile_names(model) {
            let key = format!("{number}/{name}");
            if tiles.contains_key(&key) {
                continue;
            }
            let plain = |frame: &Frame, palette: &Palette| picture(frame, palette, hole);
            let tile = match &shades {
                Some(shades) => shades.tile(&name, &frames, palette, plain),
                None => frames.get(&name).map(|frame| plain(frame, palette)),
            };
            let Some(tile) = tile else {
                continue;
            };
            if !take_room(&mut room, &tile, LEAST_ROOM) {
                return Err(too_many(tiles.len() + 1));
            }
            tiles.insert(key, tile);
        }
        for tile in palette_tiles(model, Some(&palette.0)) {
            tiles.insert(format!("{number}/{}", tile.name), tile.image);
        }
    }
    let has_hole = |tile: &RgbaImage| tile.pixels().any(|pixel| pixel[3] == 255);
    let cut_out: BTreeSet<Wanted> = models
        .iter()
        .filter(|(_, (number, model))| {
            let mut names = tile_names(model).into_iter();
            names.any(|name| tiles.get(&format!("{number}/{name}")).is_some_and(has_hole))
        })
        .map(|(wanted, _)| wanted.clone())
        .collect();
    let tiles: Vec<Tile> = tiles
        .into_iter()
        .map(|(name, image)| Tile { name, image })
        .collect();
    if tiles.is_empty() {
        return Ok(Converted::default());
    }

    // Shaded ones are finer than TA's pixels already.
    let sizes = if shades.is_some() {
        &SIZES[1..]
    } else {
        &SIZES
    };
    let (sheet, on_sheet) = sheet(&tiles, sizes)?;
    let mut rects = vec![Rects::new(); palettes.len()];
    for (name, rect) in on_sheet {
        let (number, name) = name.split_once('/').expect("each name has a number");
        let number: usize = number.parse().expect("each name has a number");
        rects[number].insert(name.to_string(), rect);
    }
    let mut made = BTreeMap::new();
    for (wanted, (number, model)) in models {
        let mut converted = to_s3o_with(&model, &rects[number], TEXTURE, CUTS)?;
        // Faces with no colour would be grey.
        if converted.palette_faces > 0 {
            continue;
        }
        if shades.is_some() || !cut_out.is_empty() {
            converted.model.texture2 = MASK.to_string();
        }
        if shades.is_some() {
            pictures::unlit(&mut converted.model.root);
        }
        made.insert(wanted, converted.model);
    }
    Ok(Converted {
        models: made,
        cut_out,
        sheet,
        shaded: shades.is_some(),
    })
}

/// Makes the features of `all` that are models in TA. Answers how each is drawn,
/// by its name.
fn write_models(
    folder: &Path,
    files: &Files,
    world: &str,
    all: &BTreeMap<&String, &FeatureDef>,
    taken: &mut HashSet<String>,
) -> Result<HashMap<String, Look>, String> {
    let kingdoms = files.install.game() == Game::Kingdoms;
    let Converted {
        models,
        cut_out,
        sheet: mut picture,
        shaded,
    } = convert(files, world, all.values().copied())?;
    let heaps: HashSet<Wanted> = all
        .values()
        .filter(|def| !kingdoms && is_heap(def))
        .map(|def| wanted_model(def))
        .collect();
    // The picture of each heap on the ground, for where that is not level.
    let mut grounds = HashMap::new();
    // The name of each model's file.
    let mut made: HashMap<Wanted, String> = HashMap::new();
    for (wanted, model) in &models {
        let (object, stone) = wanted;
        let name = match stone {
            true => format!("{object}_stone"),
            false => object.clone(),
        };
        let file = put_model(folder, &name, model, taken)?;
        let ground = heaps
            .contains(wanted)
            .then(|| camera::draw(model, &picture));
        if let Some((image, across, along)) = ground.and_then(|drawn| drawn.on_ground()) {
            let on_ground = file.replace(".s3o", "_ground.png");
            put_texture(folder, &on_ground, &image)?;
            grounds.insert(wanted.clone(), (on_ground, across, along));
        }
        if shaded {
            let [colours, _, lit, bar, _] = pictures::textures(MODELS);
            let lit = coilbox_s3o::Model {
                texture2: lit,
                ..model.clone()
            };
            for (place, model) in [(LIT, lit), (BAR, pictures::for_bar(model, colours, bar))] {
                let bytes = coilbox_s3o::write(&model).map_err(|e| e.to_string())?;
                put(folder, &format!("objects3d/{place}/{file}"), &bytes)?;
            }
        }
        made.insert(wanted.clone(), file);
    }
    if !made.is_empty() && shaded {
        picture.pixels_mut().for_each(|p| p[3] = 255 - p[3]);
        put_sheet(folder, MODELS, &pictures::Sheet::of_wrecks(&picture))?;
    } else if !made.is_empty() {
        // The engine takes the alpha of the first texture for the player's colour,
        // and that of the second for what to draw.
        let mut mask = picture.clone();
        for (colour, mask) in picture.pixels_mut().zip(mask.pixels_mut()) {
            *mask = Rgba([0, 0, 0, 255 - colour[3]]);
            colour[3] = 0;
        }
        put_texture(folder, TEXTURE, &picture)?;
        if !cut_out.is_empty() {
            put_texture(folder, MASK, &mask)?;
        }
    }
    Ok(all
        .iter()
        .filter_map(|(name, def)| {
            let wanted = wanted_model(def);
            let look = Look {
                file: made.get(&wanted)?.clone(),
                cut_out: cut_out.contains(&wanted),
                by_game: shaded.then_some(SOLID),
                // What units walk over in TA: Kingdoms is flat rubble and the
                // fallen, and an upright one on a slope would be half buried.
                leans: kingdoms && !def.blocking,
                decal: grounds.get(&wanted).cloned(),
                ..Look::default()
            };
            Some((name.to_string(), look))
        })
        .collect())
}

/// Makes the features of `all` that are pictures in TA. Answers how each is
/// drawn, by its name.
fn write_pictures(
    folder: &Path,
    files: &Files,
    world: &str,
    defs: &HashMap<String, FeatureDef>,
    all: &BTreeMap<&String, &FeatureDef>,
    taken: &mut HashSet<String>,
) -> Result<HashMap<String, Look>, String> {
    let mut drawn = all
        .iter()
        .filter(|(_, def)| def.object.is_empty())
        .map(|(name, _)| name.as_str())
        .peekable();
    let mut looks = HashMap::new();
    let (Some(_), Some((palette, _))) = (drawn.peek(), colours(files, world)) else {
        return Ok(looks);
    };
    let mut drawings: Vec<Drawing> = Vec::new();
    // Features with the same picture and shape share a model.
    let mut same: HashMap<String, usize> = HashMap::new();
    let mut of: Vec<(String, usize, Look)> = Vec::new();
    for one in describe(files, defs, drawn) {
        let Some(first) = one.picture() else {
            continue;
        };
        let def = &one.def;
        if is_decal(def) {
            let (image, across, along) = pictures::decal(first, &palette, HALF);
            let file = format!("{}.png", safe_name(&format!("{}_mark", one.name), taken));
            taken.insert(file.trim_end_matches(".png").to_string());
            put_texture(folder, &file, &image)?;
            let look = Look {
                decal: Some((file, across, along)),
                ..Look::default()
            };
            looks.insert(one.name, look);
            continue;
        }
        let form = match files.install.game() {
            Game::TotalAnnihilation => form(def, first),
            Game::Kingdoms => kingdoms_form(def, first),
        };
        let frames: Vec<Frame> = if def.animating {
            one.look.picture.iter().flatten().cloned().collect()
        } else {
            vec![first.clone()]
        };
        let look = Look {
            leans: form == Form::Hug,
            by_game: Some(if form.has_cards() { CARD } else { SOLID }),
            frames: frames.len(),
            ticks: one.look.ticks,
            ..Look::default()
        };
        let key = format!(
            "{} {} {} {form:?} {} {}",
            one.look.gaf,
            def.seqname.to_ascii_lowercase(),
            def.seqnameshad.to_ascii_lowercase(),
            def.height,
            def.animating,
        );
        let at = *same.entry(key).or_insert_with(|| {
            let name = safe_name(&one.name, taken);
            taken.insert(name.clone());
            drawings.push(Drawing {
                name,
                form,
                frames,
                shadow: one.shadow().cloned(),
                height: def.height as f32,
            });
            drawings.len() - 1
        });
        of.push((one.name, at, look));
    }
    if drawings.is_empty() {
        return Ok(looks);
    }
    let (models, sheets) = pictures::draw(&drawings, &palette)?;
    let mut wrote = vec![false; models.len()];
    for ((drawing, models), wrote) in drawings.iter().zip(&models).zip(&mut wrote) {
        let Some(models) = models else {
            continue;
        };
        let any = ("objects3d".to_string(), &models.any);
        let plain = models.plain.as_ref();
        let plain = plain.map(|model| (format!("objects3d/{PLAIN}"), model));
        let lit = (format!("objects3d/{LIT}"), &models.lit);
        let bar = (format!("objects3d/{BAR}"), &models.bar);
        for (place, model) in [any, lit, bar].into_iter().chain(plain) {
            let bytes = coilbox_s3o::write(model).map_err(|e| e.to_string())?;
            put(folder, &format!("{place}/{}.s3o", drawing.name), &bytes)?;
        }
        *wrote = true;
    }
    // The ground hides parts of a plant where it is not level, so a plant is on the
    // ground as well. The engine lays that over any slope.
    let mut grounds = Vec::new();
    for (drawing, &wrote) in drawings.iter().zip(&wrote) {
        let on_ground = wrote && drawing.form == Form::Hug && drawing.frames.len() == 1;
        grounds.push(if on_ground {
            let (image, across, along) = pictures::decal(&drawing.frames[0], &palette, 255);
            let file = format!("{}_ground.png", drawing.name);
            put_texture(folder, &file, &image)?;
            Some((file, across, along))
        } else {
            None
        });
    }
    for (number, sheet) in sheets.iter().enumerate() {
        put_sheet(folder, &pictures::sheet_name(number), sheet)?;
    }
    for (name, at, look) in of {
        if wrote[at] {
            let file = format!("{}.s3o", drawings[at].name);
            let decal = grounds[at].clone();
            looks.insert(
                name,
                Look {
                    file,
                    decal,
                    ..look
                },
            );
        }
    }
    Ok(looks)
}

/// Writes `model` under a name like `name`, and answers its file.
fn put_model(
    folder: &Path,
    name: &str,
    model: &coilbox_s3o::Model,
    taken: &mut HashSet<String>,
) -> Result<String, String> {
    let bytes = coilbox_s3o::write(model).map_err(|e| e.to_string())?;
    let name = safe_name(name, taken);
    let file = format!("{name}.s3o");
    put(folder, &format!("objects3d/{file}"), &bytes)?;
    taken.insert(name);
    Ok(file)
}

fn put_sheet(folder: &Path, name: &str, sheet: &pictures::Sheet) -> Result<(), String> {
    let [colours, mask, lit, bar, bar_colours] = pictures::textures(name);
    put_texture(folder, &colours, &sheet.colours)?;
    put_texture(folder, &mask, &sheet.mask)?;
    put_texture(folder, &lit, &sheet.lit)?;
    put_texture(folder, &bar, &sheet.bar)?;
    match &sheet.bar_colours {
        Some(own) => put_texture(folder, &bar_colours, own),
        None => Ok(()),
    }
}

/// Writes `image` as small as a `.png` gets. TA's pictures have few colours in no
/// smooth order, for which no filter is best.
fn put_texture(folder: &Path, file: &str, image: &RgbaImage) -> Result<(), String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    let mut bytes = Vec::new();
    let small =
        PngEncoder::new_with_quality(&mut bytes, CompressionType::Best, FilterType::NoFilter);
    image
        .write_with_encoder(small)
        .map_err(|e| format!("could not write the texture {file}: {e}"))?;
    put(folder, &format!("unittextures/{file}"), &bytes)
}

/// Which files the features need.
#[derive(Default)]
struct Brings {
    choice: bool,
    floating: bool,
    scenery: bool,
    ground: bool,
}

/// The definition of the feature `name`, drawn as `look`, with what TA's own
/// says. It burns for `burns` ticks, if it can. `turns` gives the name of a feature it
/// turns into.
fn definition(
    name: &str,
    def: &FeatureDef,
    look: &Look,
    burns: Option<u32>,
    turns: impl Fn(&String) -> Option<String>,
    brings: &mut Brings,
) -> String {
    // Marks on the ground turn into themselves, which is TA's way to say that
    // they stay.
    let stays = |into: &String| turns(into).as_deref() == Some(name);
    let request = Request {
        name: name.to_string(),
        description: def.description.clone(),
        footprint_x: def.footprint.0 as u32,
        footprint_z: def.footprint.1 as u32,
        height: f64::from(def.height),
        blocking: def.blocking,
        reclaimable: def.reclaimable && !stays(&def.reclaimed),
        metal: f64::from(def.metal),
        energy: f64::from(def.energy),
        damage: f64::from(def.damage),
        ..Request::default()
    };
    // The engine knows only what a destroyed feature becomes. The gadget does
    // the other two, plays the pictures, and starts the fires.
    let mut custom = BTreeMap::new();
    for (key, into) in [("ta_burnt", &def.burnt), ("ta_reclaimed", &def.reclaimed)] {
        if let Some(into) = turns(into).filter(|into| into != name) {
            custom.insert(key.to_string(), into);
        }
    }
    if look.frames > 1 {
        custom.insert("ta_frames".to_string(), look.frames.to_string());
        custom.insert("ta_ticks".to_string(), look.ticks.max(1).to_string());
    }
    if let Some(ticks) = burns {
        custom.insert("ta_burn".to_string(), ticks.to_string());
        for (key, value) in [("ta_spark", def.spark), ("ta_catches", def.catches)] {
            if value > 0 {
                custom.insert(key.to_string(), value.to_string());
            }
        }
    }
    brings.scenery |= !custom.is_empty();
    if let Some((picture, across, along)) = look.decal.as_ref().filter(|_| !look.file.is_empty()) {
        custom.insert(
            "ta_ground".to_string(),
            format!("{picture} {across} {along}"),
        );
        if look.leans {
            custom.insert("ta_flat".to_string(), "1".to_string());
        }
        brings.ground = true;
    }
    // Beyond All Reason takes what gives energy and no metal for a tree, unless this
    // says that it is something else. It fells every tree near a start, where TA's
    // spires fell over too, and any tree that is shot, which could then not burn.
    custom.insert("category".to_string(), "rocks".to_string());
    // Beyond All Reason and games with its shaders cut nothing out without this,
    // and the clear parts then hide what is behind them. It also tints the feature,
    // so what is made from a picture is cut to its outline instead (#6584).
    if look.cut_out {
        custom.insert("treeshader".to_string(), "yes".to_string());
    }
    if let Some(kind) = look.by_game {
        custom.insert(BY_GAME.to_string(), kind.to_string());
        brings.choice = true;
    }
    brings.floating |= def.floats;
    let keys = Keys {
        // The engine tips a feature to the slope it is on, and TA does not.
        // Only what lies on the ground has to follow it.
        upright: !look.leans,
        floating: def.floats,
        not_autoreclaimed: !def.autoreclaimable,
        // The gadget does that. The engine would light some of what is hit as well.
        flammable: false,
        indestructible: def.indestructible || stays(&def.dead),
        dead: turns(&def.dead)
            .filter(|into| into != name)
            .unwrap_or_default(),
        decal: look.decal.clone(),
        custom,
    };
    lua_file(&request, &look.file, &keys)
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
pub(crate) mod tests {
    use super::*;
    use crate::custom_features;
    use crate::ta_fit::Fit;
    use crate::ta_import::tests::{
        archive, gaf, jpg, put as put_game, tak_map_of, temp_dir, tnt, with_features,
    };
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
        made_in(temp_dir(tag), models)
    }

    fn made_in(dir: std::path::PathBuf, models: &[&str]) -> Imported {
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
        // The files of the others are not all there.
        assert_eq!(owns, ["ta_wreck_1", "", "", "ta_buoy", ""]);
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
            custom: custom(&[]),
            ..Keys::default()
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
        // TA draws every pixel, so there is nothing to say about holes.
        assert_eq!(model.texture2, "");
        assert!(!made.folder.join("unittextures").join(MASK).exists());
        // As large as in TA. The file's first corner is at -16, 16, and TA shows it
        // in the south east.
        assert_eq!(vertices[0].pos, [16.0, 0.0, 16.0]);
        assert!(!made.folder.join("LuaGaia").exists());
    }

    #[test]
    fn models_with_more_textures_than_a_sheet_holds_are_refused() {
        let dir = temp_dir("room");
        made_in(dir.clone(), &["ta_wreck_1"]);
        let install = crate::ta_import::open(&dir.join("game")).unwrap();
        let files = Files {
            install: &install,
            mission: None,
        };
        let defs = crate::ta_place::feature_defs(&files).unwrap();
        // Both features have the one model, with one texture of 4 by 2.
        let of_tank = defs
            .values()
            .filter(|def| def.object.eq_ignore_ascii_case("tank"));
        assert_eq!(of_tank.clone().count(), 2);
        let around = 2 * u64::from(LEAST_ROOM + coilbox_3do_convert::BORDER);
        let room = (4 + around) * (2 + around);
        let made = convert_at(&files, "", of_tank.clone(), 1.0, room).unwrap();
        assert_eq!(made.models.len(), 1);
        let error = convert_at(&files, "", of_tank, 1.0, room - 1).err();
        let said = "1 textures do not fit on a 2048 pixel sheet";
        assert_eq!(error.as_deref(), Some(said));
    }

    #[test]
    fn a_model_has_tas_light_painted_on_it_and_none_of_the_engines() {
        let dir = temp_dir("shaded");
        std::fs::create_dir_all(dir.join("game/palettes")).unwrap();
        // Each colour is as much darker as its shade is far from the last.
        let table: Vec<u8> = (0..32u8)
            .flat_map(|shade| (0..=255u8).map(move |colour| colour.saturating_sub(31 - shade)))
            .collect();
        put_game(&dir, "palettes/palette.shd", table);
        let made = made_in(dir, &["ta_wreck_1"]);
        let (found, _) = custom_features::definitions(&made.folder);
        assert_eq!(found[0].keys.custom, custom(&[(BY_GAME, SOLID)]));
        assert!(made.folder.join(CHOICE).exists());

        let read = |place: &str| {
            let bytes = std::fs::read(made.folder.join("objects3d").join(place)).unwrap();
            coilbox_s3o::read(&bytes).unwrap()
        };
        let names = pictures::textures(MODELS);
        assert_eq!(names[..2], [TEXTURE, MASK]);
        let models = [
            read("ta_tank.s3o"),
            read("ta_lit/ta_tank.s3o"),
            read("ta_bar/ta_tank.s3o"),
        ];
        for (model, mask) in models.iter().zip(&names[1..4]) {
            assert_eq!((&model.texture1, &model.texture2), (&names[0], mask));
            let mask = image::open(made.folder.join("unittextures").join(mask)).unwrap();
            // Nothing is a hole.
            assert!(mask.into_rgba8().pixels().all(|pixel| pixel[3] == 255));
        }
        for model in &models[..2] {
            let mut normals = model.root.vertices.iter().map(|corner| corner.normal);
            assert!(normals.all(|normal| normal == [0.0, -1.0, 0.0]));
        }
        // Both faces look up, which is shade 27.
        let sheet = image::open(made.folder.join("unittextures").join(TEXTURE));
        let sheet = sheet.unwrap().into_rgba8();
        let greys = models[0].root.vertices.chunks(4).map(|face| {
            let [x, y] = [0, 1].map(|n| face.iter().map(|v| v.uv[n]).sum::<f32>() / 4.0);
            let at = |part: f32| (part * sheet.width() as f32) as u32;
            sheet.get_pixel(at(x), at(y)).0
        });
        assert!(greys.eq([[196, 196, 196, 0], [73, 73, 73, 0]]));
    }

    #[test]
    fn no_name_has_what_beyond_all_reason_knows_its_wrecks_by() {
        let taken = HashSet::new();
        assert_eq!(safe_name("ARMBULL_dead", &taken), "ta_armbulldead");
        assert_eq!(safe_name("armbull_heap", &taken), "ta_armbullheap");
    }

    const KINGDOMS_DEFS: &str = "\
[AraWall]{category=Wall;object=ARAWALL;blocking=1;height=55;nodrawundergray=1;}
[Zon_dead]{object=zontroll_dead;}
[Ara_stone]{object=araarch;isstone=1;}
[Ara]{object=araarch;}
[Nobody]{object=wreck2x2;}
[Tar_stone]{object=tarzom;isstone=1;}
[Cre_dead]{object=creblob;}
[Glass]{object=araglass;}
[Plain]{object=araplain;}
";
    const SIDES: &str = "\
[SIDE0]{nameprefix=ARA;palette=ara_textures.pal;stonegaf=ara_stone;stoneanim=basiliskstone;}
[SIDE1]{nameprefix=ZON;palette=zon_textures.pal;}
[SIDE2]{nameprefix=TAR;palette=ara_textures.pal;stonegaf=lost;stoneanim=lost;}
[SIDE3]{nameprefix=CRE;palette=lost.pal;}
";

    #[test]
    fn a_kingdoms_model_is_in_the_colours_of_its_own_side() {
        let dir = temp_dir("kingdoms-models");
        // Red says whose colours they are, and green which one.
        let pcx = |red: u8| {
            let mut bytes = vec![12];
            bytes.extend((0..=255u8).flat_map(|n| [red, n, 0]));
            bytes
        };
        let faces = || model(&[Ok("metal3a"), Err(77)]);
        // The colour of holes, in a texture and as a plain colour.
        let glass = model(&[Ok("glass"), Err(60)]);
        let objects = [
            "arawall.3do",
            "araarch.3do",
            "zontroll_dead.3do",
            "wreck2x2.3do",
            "tarzom.3do",
            "creblob.3do",
        ];
        let mut inside = vec![
            ("terrain", "00000001.jpg", jpg(50)),
            ("terrain", "00000002.jpg", jpg(150)),
            ("features", "all.tdf", KINGDOMS_DEFS.into()),
            ("gamedata", "sidedata.tdf", SIDES.into()),
            (
                "gamedata",
                "render.tdf",
                b"[RENDERINFO]{transparentcolor=60;}".to_vec(),
            ),
            ("textures", "a.gaf", gaf(&[("METAL3A", 200), ("glass", 60)])),
            ("objects3d", "araglass.3do", glass),
            ("objects3d", "araplain.3do", model(&[Err(77)])),
            ("anims", "ara_stone.gaf", gaf(&[("basiliskstone", 50)])),
            ("palettes", "ara_textures.pcx", pcx(1)),
            ("palettes", "zon_textures.pcx", pcx(2)),
            ("palettes", "zhon_features.pcx", pcx(3)),
        ];
        inside.extend(objects.map(|name| ("objects3d", name, faces())));
        put_game(&dir, "data.hpi", archive(&inside));
        let names = [
            "arawall",
            "zon_dead",
            "ara_stone",
            "ara",
            "nobody",
            "tar_stone",
            "cre_dead",
            "glass",
            "plain",
        ];
        let at: Vec<_> = (0..names.len())
            .map(|n| (10 + 5 * n, 10, n as u16))
            .collect();
        put_game(&dir, "maps/a.tnt", tak_map_of(&names, &at));
        put_game(&dir, "maps/a.ota", "[GlobalHeader]{kingdom=zhon;}");
        let game = dir.join("game");
        let places = scenery(&game, "maps/a.tnt", None, Fit::Pad).unwrap().places;
        // The map is padded, so some have copies.
        let offered: BTreeSet<String> = places.into_iter().filter_map(|at| at.own).collect();
        // Beyond All Reason would take a name with `_dead` in it for a wreck of its own.
        let owns = names.map(|name| format!("ta_{}", name.replace("_dead", "dead")));
        let can_be_made = owns.iter().filter(|own| *own != "ta_credead");
        assert_eq!(offered, can_be_made.cloned().collect());
        let made = import(
            &dir,
            "Made",
            &game,
            "maps/a.tnt",
            None,
            Fit::Pad,
            &owns,
            &|_| {},
        )
        .unwrap();
        // Its side is known, and has no colours.
        assert_eq!(made.unread_models, ["ta_credead"]);

        let open = |name: &str| {
            let picture = image::open(made.folder.join("unittextures").join(name));
            picture.unwrap().into_rgba8()
        };
        let (sheet, mask) = (open(TEXTURE), open(MASK));
        let side = sheet.width() as f32;
        let (found, _) = custom_features::definitions(&made.folder);
        // The middle of each face, with whether the engine draws it for the alpha.
        let colours: BTreeMap<&str, Vec<[u8; 4]>> = found
            .iter()
            .map(|def| {
                let object = def.object.as_ref().unwrap();
                let bytes = std::fs::read(made.folder.join("objects3d").join(object)).unwrap();
                let model = coilbox_s3o::read(&bytes).unwrap();
                assert_eq!(model.texture2, MASK);
                // Its lowest face was level with the ground.
                assert_eq!(model.root.offset, [0.0, CLEAR, 0.0]);
                let faces = model.root.vertices.chunks(4).map(|face| {
                    let [x, y] =
                        [0, 1].map(|n| face.iter().map(|v| v.uv[n]).sum::<f32>() / 4.0 * side);
                    let [r, g, b, _] = sheet.get_pixel(x as u32, y as u32).0;
                    [r, g, b, mask.get_pixel(x as u32, y as u32)[3]]
                });
                (def.name.as_str(), faces.collect())
            })
            .collect();
        let ara = vec![[1, 200, 0, 255], [1, 77, 0, 255]];
        let expected = [
            ("ta_arawall", ara.clone()),
            ("ta_ara", ara.clone()),
            // The stone is on the plain coloured face too.
            ("ta_ara_stone", vec![[1, 50, 0, 255]; 2]),
            // The game has no such picture, and then shows the unit's own.
            ("ta_tar_stone", ara),
            ("ta_zondead", vec![[2, 200, 0, 255], [2, 77, 0, 255]]),
            // On no side, so in the colours of the map's own trees.
            ("ta_nobody", vec![[3, 200, 0, 255], [3, 77, 0, 255]]),
            // Only a texture has holes.
            ("ta_glass", vec![[1, 0, 0, 0], [1, 60, 0, 255]]),
            ("ta_plain", vec![[1, 77, 0, 255]]),
        ];
        assert_eq!(colours, BTreeMap::from(expected));
        // They share a mask, and each texture here has a clear pixel at a corner.
        for def in &found {
            let cut_out = def.keys.custom.contains_key("treeshader");
            assert_eq!(cut_out, def.name != "ta_plain", "{}", def.name);
        }

        // A wall has the key that makes a feature of TA float.
        let wall = found.iter().find(|def| def.name == "ta_arawall").unwrap();
        assert!(wall.blocking && !wall.keys.floating);
        // Units walk over the fallen, which lie on the slope they are on.
        let fallen = found.iter().find(|def| def.name == "ta_zondead").unwrap();
        assert!(wall.keys.upright && !fallen.keys.upright);
        assert!(!made.folder.join("LuaGaia").exists());
    }

    #[test]
    fn a_model_that_would_not_be_whole_is_left_out_and_named() {
        let wanted = ["ta_wreck_1", "ta_lost", "ta_bare", "ta_oak"];
        let made = made("not-whole", &wanted);
        assert_eq!(made.unread_models, ["ta_bare", "ta_lost", "ta_oak"]);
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

    /// `more` with what every feature has.
    fn custom(more: &[(&str, &str)]) -> BTreeMap<String, String> {
        let all = more.iter().chain(&[("category", "rocks")]);
        all.map(|(key, value)| (key.to_string(), value.to_string()))
            .collect()
    }

    const PLANTS: &str = "\
[Oak]{category=trees;filename=green;seqname=oak;height=40;blocking=1;reclaimable=1;seqnameburn=ablaze;
  flamable=1;sparktime=5;spreadchance=30;energy=250;featuredead=Smudge;featureburnt=OakDead;featurereclamate=lost;}
[OakDead]{category=trees;filename=green;seqname=stump;blocking=1;featuredead=smudge;}
[Smudge]{category=smudges;filename=green;seqname=dirt;animtrans=1;featuredead=smudge;
  featurereclamate=smudge;reclaimable=1;}
[Lost]{category=trees;filename=green;seqname=gone;}
[Barrier]{category=barriers;filename=green;seqname=oak;height=40;blocking=1;}
";

    /// A map with an oak, a smudge and a barrier.
    pub(crate) fn planted(tag: &str, models: &[&str]) -> Imported {
        let dir = temp_dir(tag);
        for folder in ["features", "anims", "palettes"] {
            std::fs::create_dir_all(dir.join("game").join(folder)).unwrap();
        }
        put_game(&dir, "features/all.tdf", PLANTS);
        let pictures = gaf(&[("oak", 200), ("stump", 70), ("dirt", 30), ("ablaze", 240)]);
        put_game(&dir, "anims/green.gaf", pictures);
        let names = ["oak", "smudge", "barrier"];
        let at = [(10, 10, 0), (20, 10, 1), (30, 10, 2)];
        let map = with_features(tnt(64, |_, _| 90), 128, &names, &at);
        put_game(&dir, "maps/a.tnt", map);
        let models: Vec<_> = models.iter().map(|name| name.to_string()).collect();
        import(
            &dir,
            "Made",
            &dir.join("game"),
            "maps/a.tnt",
            None,
            Fit::Pad,
            &models,
            &|_| {},
        )
        .unwrap()
    }

    #[test]
    fn a_picture_ships_as_a_model_with_what_it_turns_into() {
        let made = planted("pictures", &["ta_oak", "ta_smudge"]);
        assert_eq!(made.unread_models, Vec::<String>::new());
        // The smudge is on the ground's own texture where the map has it.
        let mark = &made.painted["ta_smudge"];
        assert_eq!(made.painted.len(), 1);
        assert!(made.mark_pictures.contains_key(&mark.picture));
        // Its picture is 4 by 2, with its anchor at 1 and 0.
        assert_eq!((mark.x, mark.z), (1.0, 1.0));

        let (found, errors) = custom_features::definitions(&made.folder);
        assert_eq!(errors, Vec::<String>::new());
        let names: Vec<_> = found.iter().map(|one| one.name.as_str()).collect();
        assert_eq!(names, ["ta_oak", "ta_oakdead", "ta_smudge"]);
        let [oak, burnt, smudge] = &found[..] else {
            unreachable!();
        };
        assert!(oak.blocking && oak.reclaimable && oak.keys.upright);
        assert!(!oak.keys.flammable, "the gadget lights it");
        assert_eq!((oak.height, oak.energy), (40.0, 250.0));
        assert_eq!(oak.keys.dead, "ta_smudge");
        // What the game has no picture of is nothing to turn into.
        // Beyond All Reason's own trees have a key that would tint it.
        // The fire has one picture, for a tick.
        let burns = [
            ("ta_burnt", "ta_oakdead"),
            ("ta_burn", "1"),
            ("ta_catches", "30"),
            ("ta_spark", "5"),
            (BY_GAME, CARD),
        ];
        assert_eq!(oak.keys.custom, custom(&burns));
        assert_eq!(smudge.keys.custom, custom(&[]));
        let fire = std::fs::read_to_string(made.folder.join("mapconfig/coilbox_ta_fire.lua"));
        assert!(fire.unwrap().contains("ta_oak = {"));
        assert!(made.folder.join("unittextures/ta_fire.png").exists());
        assert_eq!(burnt.keys.dead, "ta_smudge");
        // One that turns into itself stays.
        assert!(smudge.keys.indestructible && !smudge.reclaimable);
        assert_eq!((smudge.keys.dead.as_str(), &smudge.object), ("", &None));
        let (decal, ..) = smudge.keys.decal.as_ref().unwrap();
        assert!(made.folder.join("unittextures").join(decal).exists());
        for file in [SCENERY, FIRE, "LuaGaia/main.lua", "LuaGaia/draw.lua"] {
            let text = std::fs::read_to_string(made.folder.join(file)).unwrap();
            assert!(placer::is_ours(&text), "{file}");
        }

        let bytes = std::fs::read(made.folder.join("objects3d/ta_oak.s3o")).unwrap();
        let model = coilbox_s3o::read(&bytes).unwrap();
        let open = |name: &str| {
            let path = made.folder.join("unittextures").join(name);
            image::open(path).unwrap().into_rgba8()
        };
        let (colours, mask) = (open(&model.texture1), open(&model.texture2));
        assert!(colours.pixels().all(|pixel| pixel.0[3] == 0));
        // The picture is all of one grey but for the clear pixel at its top left.
        let ends = |n: usize| {
            let on = model.root.vertices.iter().map(|vertex| vertex.uv[n]);
            let on = on.map(|at| at * mask.width() as f32);
            (on.clone().fold(f32::MAX, f32::min), on.fold(0.0, f32::max))
        };
        let ((left, right), (top, _)) = (ends(0), ends(1));
        let pixel = (right - left) / 4.0;
        let at = |x: f32, y: f32| {
            let on = [left + (x + 0.5) * pixel, top + (y + 0.5) * pixel].map(|at| at as u32);
            let [r, g, b, _] = colours.get_pixel(on[0], on[1]).0;
            ([r, g, b], mask.get_pixel(on[0], on[1]).0[3])
        };
        assert_eq!(at(0.0, 0.0).1, 0);
        for (x, y) in [(1.0, 0.0), (3.0, 0.0), (0.0, 1.0), (3.0, 1.0)] {
            assert_eq!(at(x, y), ([200; 3], 255), "{x} {y}");
        }
    }

    /// The model that the game with only the gadget `text` in `file` gets, and whether it
    /// is told to light it by its second texture.
    pub(crate) fn in_a_game(folder: &Path, name: &str, file: &str, text: &str) -> (String, bool) {
        let gadgets = folder.join("luarules/gadgets");
        std::fs::create_dir_all(&gadgets).unwrap();
        std::fs::write(gadgets.join(file), text).unwrap();
        let (found, errors) = custom_features::definitions(folder);
        assert_eq!(errors, Vec::<String>::new());
        std::fs::remove_dir_all(folder.join("luarules")).unwrap();
        let one = found.into_iter().find(|one| one.name == name).unwrap();
        let object = one.object.unwrap();
        assert!(folder.join("objects3d").join(&object).is_file(), "{object}");
        (object, one.keys.custom.contains_key("cuspbr"))
    }

    #[test]
    fn each_game_gets_the_model_that_suits_its_light_and_its_shader() {
        let made = planted("by-game", &["ta_oak", "ta_barrier"]);
        const LIGHT: &str = "map_terrain_type_override.lua";
        let set = |light: &str| {
            format!("Spring.SetSunLighting({{unitAmbientColor = {{{light}, {light}, {light}}}}})")
        };
        for (file, text, card, solid) in [
            // Metal Factions, and the same if it stopped setting the light.
            (LIGHT, set("0.7"), "ta_lit/", "ta_lit/"),
            (LIGHT, set("0.4"), "ta_plain/", ""),
            // The engine draws its features, and then a gadget of its own does.
            ("a.lua", String::new(), "ta_plain/", ""),
            (
                "cus_gl4.lua",
                "include/cus_gl4_editor_features.lua".to_string(),
                "ta_bar/",
                "ta_bar/",
            ),
            // One with an older copy of that.
            (
                "cus_gl4.lua",
                "Spring.SetFeatureEngineDrawMask(id, 0)".to_string(),
                "",
                "",
            ),
        ] {
            let one = |name| in_a_game(&made.folder, name, file, &text);
            let (oak, barrier) = (one("ta_oak"), one("ta_barrier"));
            assert_eq!(oak.0, format!("{card}ta_oak.s3o"), "{text}");
            assert_eq!(barrier.0, format!("{solid}ta_barrier.s3o"));
            // Other games know the key too, and it would change how they light it.
            assert_eq!([oak.1, barrier.1], [card == "ta_bar/"; 2], "{text}");
        }
        // Coilbox reads the map with no game.
        let (found, _) = custom_features::definitions(&made.folder);
        let objects = found.iter().filter_map(|one| one.object.as_deref());
        let shared = |object: &str| !object.contains('/');
        assert!(objects.clone().count() > 1 && objects.clone().all(shared));
    }

    #[test]
    fn an_edit_in_the_form_keeps_the_choice_and_a_model_of_its_own_ends_it() {
        let made = planted("by-game-edit", &["ta_oak"]);
        let folder = &made.folder;
        let mut request = Request {
            name: "my_oak".to_string(),
            footprint_x: 2,
            footprint_z: 2,
            metal: 9.0,
            replaces: Some("ta_oak".to_string()),
            ..Request::default()
        };
        custom_features::save(folder, &request, &[]).unwrap();
        let model = || in_a_game(folder, "my_oak", "a.lua", "").0;
        assert_eq!(model(), "ta_plain/ta_oak.s3o");

        let own = folder.join("own.s3o");
        std::fs::copy(folder.join("objects3d/ta_oak.s3o"), &own).unwrap();
        request.model = own.to_string_lossy().into_owned();
        request.replaces = Some("my_oak".to_string());
        custom_features::save(folder, &request, &[]).unwrap();
        assert_eq!(model(), "own.s3o");
        let text = std::fs::read_to_string(folder.join("features/my_oak.lua")).unwrap();
        assert!(!text.contains("VFS.Include"), "{text}");
    }

    #[test]
    fn a_painted_feature_is_made_only_where_another_turns_into_it() {
        let made = planted("painted", &["ta_smudge"]);
        assert_eq!(made.painted.len(), 1);
        assert_eq!(made.unread_models, Vec::<String>::new());
        assert!(!made.folder.join("features").exists());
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
