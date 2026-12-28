//! Opening one of the model formats the engine loads through Assimp.
//!
//! `.dae`, `.obj`, `.3ds`, `.lwo` and `.blend`, read by the unitsync worker and
//! handed back as the `.s3o` the rest of the importer already works in. Past
//! that point nothing knows which format a unit came in through.
//!
//! The worker reads each file in a process of its own, so a damaged one can stop
//! that process and never coilbox (issue #7310).
//!
//! What makes these different from the other two is where the texture comes
//! from. An `.s3o` names one in its header and a `.3do` names a tile per face,
//! while a Collada file carries no Spring texture binding at all. The engine
//! reads a small Lua file sitting beside the model instead, and so does this.
//!
//! `.fbx` and `.stl` come through here too, for a model picked off disk. The
//! engine loads neither, so neither has a Lua file to read.

use coilbox_assimp::{Metafile, DISK_EXTENSIONS};
use coilbox_springlua::SpringLua;
use serde_json::Value;
use std::path::{Path, PathBuf};
use tauri_plugin_coilbox_unitsync::{read_model_blocking, ReadModel, ReadModelSummary};

/// A model file as it was read, before a texture is looked for.
#[derive(Debug)]
pub struct Opened {
    /// The Lua file beside the model.
    pub meta: Metafile,
    pub model: coilbox_s3o::Model,
    pub summary: ReadModelSummary,
}

/// The texture names a metafile gives that are worth putting beside the model
/// before an import goes looking, which is `tex1` and `tex2` without the blanks.
pub fn named_textures(meta: &Metafile) -> Vec<String> {
    [&meta.tex1, &meta.tex2]
        .into_iter()
        .map(|name| name.trim())
        .filter(|name| !name.is_empty())
        .map(str::to_string)
        .collect()
}

/// The metafile beside a model, by the engine's two spellings.
///
/// `<file>.lua` first, then the model's name with its extension replaced
/// (`AssParser.cpp:522-534`). A game may write either and flove writes one of
/// each, so neither can be dropped.
pub fn find_metafile(model: &Path) -> Option<PathBuf> {
    let mut appended = model.as_os_str().to_os_string();
    appended.push(".lua");
    let appended = PathBuf::from(appended);
    if appended.is_file() {
        return Some(appended);
    }
    let replaced = model.with_extension("lua");
    replaced.is_file().then_some(replaced)
}

/// Read a model's metafile, as the table it returns. Null for none.
///
/// Evaluated rather than scanned, because the file is Lua and a game is free to
/// work a value out rather than write it down. A model with no metafile gets the
/// engine's defaults, which is not an error: only Collada always needs one, and
/// the other four formats can carry a texture in their own materials.
pub fn read_metafile(model: &Path) -> Result<Value, String> {
    let Some(meta) = find_metafile(model) else {
        return Ok(Value::Null);
    };
    let dir = meta.parent().unwrap_or_else(|| Path::new("."));
    let name = meta
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| format!("{} has no file name", meta.display()))?;
    let lua = SpringLua::new(dir)
        .map_err(|e| format!("could not start Lua to read {}: {e}", meta.display()))?;
    lua.include_value(&name)
        .map_err(|e| format!("could not read {}: {e}", meta.display()))
}

/// Whether a model is in a format only a file picked off disk can be in.
pub fn is_disk_only(model: &Path) -> bool {
    DISK_EXTENSIONS.contains(&crate::model_extension(model).as_str())
}

/// Read a model in any of the formats Assimp reads for coilbox, with the
/// metafile beside it if the engine would look for one. Blocks for as long as
/// the worker takes.
///
/// `own` is for a file the game maker picked off disk that is not in a game's
/// folder, whose materials are kept. It changes nothing for a disk only format.
pub fn read_model(file: &Path, own: bool) -> Result<Opened, String> {
    let path = file.display();
    let could_not = |e: String| format!("could not read {path}: {e}");
    let size = std::fs::metadata(file)
        .map_err(|e| could_not(e.to_string()))?
        .len();
    if size > crate::MAX_MODEL_BYTES {
        return Err(format!(
            "{path} is {size} bytes, which is far larger than any unit model"
        ));
    }
    // Assimp has nothing to say about one, and repeats what it said last.
    if size == 0 {
        return Err(could_not("the file is empty".to_string()));
    }
    let metafile = if is_disk_only(file) {
        Value::Null
    } else {
        read_metafile(file)?
    };
    let meta = Metafile::from_value(&metafile);
    let request = ReadModel {
        path: file.to_path_buf(),
        format: crate::model_extension(file),
        own,
        metafile,
    };
    let (summary, s3o) = read_model_blocking(&request).map_err(could_not)?;
    let model = model_in(&s3o).map_err(could_not)?;
    Ok(Opened {
        meta,
        model,
        summary,
    })
}

/// The model in the worker's answer, held to the limits of any `.s3o`.
fn model_in(s3o: &[u8]) -> Result<coilbox_s3o::Model, String> {
    let mut left = crate::MAX_MODEL_BYTES as usize;
    let model = coilbox_s3o::read_within(s3o, &mut left).map_err(|e| e.to_string())?;
    let finite = |numbers: &[f32]| numbers.iter().all(|n| n.is_finite());
    let sound = |piece: &coilbox_s3o::Piece| {
        let mut vertices = piece.vertices.iter();
        let mut indices = piece.indices.iter();
        piece.primitive_type == coilbox_s3o::PrimitiveType::Triangles
            && piece.indices.len().is_multiple_of(3)
            && indices.all(|&i| (i as usize) < piece.vertices.len())
            && finite(&piece.offset)
            && vertices.all(|v| finite(&v.pos) && finite(&v.normal) && finite(&v.uv))
    };
    if finite(&[model.radius, model.height])
        && finite(&model.mid)
        && model.root.walk().into_iter().all(sound)
    {
        Ok(model)
    } else {
        Err("the model is damaged".to_string())
    }
}

/// Whether the texture a model names is a `.dds`, going by the file found for
/// it and by the name when there is none.
pub fn paints_with_dds(model: &Path, name: &str) -> bool {
    let found = crate::texture::find_beside_model(model, name);
    crate::model_extension(found.as_deref().unwrap_or(Path::new(name))) == "dds"
}

/// Count every v from the other end of the texture.
///
/// The engine reads a `.dds` from the bottom row and any other picture from the
/// top, and the reader hands back an `.fbx` ready for a picture read from the
/// top. The engine's own formats are left alone, because it flips those
/// whatever they are painted with.
pub fn flip_v(piece: &mut coilbox_s3o::Piece) {
    for vertex in &mut piece.vertices {
        vertex.uv[1] = 1.0 - vertex.uv[1];
    }
    piece.children.iter_mut().for_each(flip_v);
}

/// The model as it will be stored, and how many textures its materials name if
/// one of them is the one used.
///
/// The Lua file's `tex1` wins over the material's texture. The reader turned
/// each v over for a picture read from the top, so for a material's `.dds`,
/// which is read from the bottom, it is turned back. A `.dds` a Lua file names
/// is left as the engine draws it.
pub fn paint(file: &Path, opened: Opened) -> (coilbox_s3o::Model, usize) {
    let Opened {
        meta,
        mut model,
        summary,
    } = opened;
    let named = meta.tex1.trim();
    let material = summary.texture.as_deref().filter(|_| named.is_empty());
    let tex1 = material.unwrap_or(named);
    if material.is_some() && meta.flip_textures && paints_with_dds(file, tex1) {
        flip_v(&mut model.root);
    }
    model.texture1 = tex1.to_string();
    model.texture2 = meta.tex2.trim().to_string();
    let textures = material.map_or(0, |_| summary.notes.textures);
    (model, textures)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::sync::Once;

    /// [`super::read_model`] with the worker this workspace built, which is in a
    /// folder above the test binary's.
    fn read_model(file: &Path, own: bool) -> Result<Opened, String> {
        static FOUND: Once = Once::new();
        FOUND.call_once(|| {
            let exe = std::env::current_exe().expect("a test binary knows where it is");
            let name = format!("coilbox-unitsync-worker{}", std::env::consts::EXE_SUFFIX);
            let worker = exe
                .ancestors()
                .map(|dir| dir.join(&name))
                .find(|path| path.is_file())
                .expect("no worker. Build it first with `cargo build -p coilbox-unitsync-worker`");
            std::env::set_var("UNITSYNC_WORKER", worker);
        });
        super::read_model(file, own)
    }

    fn fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../coilbox-assimp/tests/fixtures")
            .join(name)
    }

    #[test]
    fn a_file_over_the_limit_is_refused_before_it_is_read() {
        let dir = tempfile::tempdir().expect("tempdir");
        for name in ["huge.fbx", "huge.stl", "huge.dae"] {
            let path = dir.path().join(name);
            let file = std::fs::File::create(&path).expect("create");
            file.set_len(crate::MAX_MODEL_BYTES + 1).expect("set_len");
            let error = read_model(&path, false).expect_err(name);
            assert!(error.contains("far larger than any unit model"), "{error}");
        }
    }

    #[test]
    fn an_empty_file_is_said_to_be_empty() {
        let dir = tempfile::tempdir().expect("tempdir");
        for name in ["empty.fbx", "empty.stl", "empty.dae"] {
            let path = dir.path().join(name);
            std::fs::write(&path, "").expect("write");
            let error = read_model(&path, false).expect_err(name);
            assert!(error.ends_with("the file is empty"), "{error}");
        }
    }

    #[test]
    fn a_model_with_nothing_to_draw_has_no_meshes_to_import() {
        let dir = tempfile::tempdir().expect("tempdir");
        let text = std::fs::read_to_string(fixture("tank.fbx")).expect("fixture");
        let bare: String = text
            .lines()
            .filter(|line| !line.starts_with("\tC: \"OO\",10"))
            .map(|line| format!("{line}\n"))
            .collect();
        let path = dir.path().join("bare.fbx");
        std::fs::write(&path, bare).expect("write");
        let opened = read_model(&path, false).expect("read");
        let imported = crate::import::import(&opened.model).expect("import");
        assert_eq!(imported.meshes, 0);
    }

    /// The Lua file beside a model is the engine's, and the engine loads
    /// neither format. One left there for a `.dae` of the same name would turn
    /// the pieces of the wrong file.
    #[test]
    fn a_lua_file_beside_an_fbx_is_not_read() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("tank.fbx");
        std::fs::copy(fixture("tank.fbx"), &path).expect("copy");
        std::fs::write(dir.path().join("tank.lua"), "error('read')").expect("write");
        let opened = read_model(&path, false).expect("read");
        assert_eq!(opened.meta, Metafile::default());
    }

    #[test]
    fn a_file_that_is_no_model_is_refused_in_the_readers_own_words() {
        let dir = tempfile::tempdir().expect("tempdir");
        for name in ["photo.dae", "photo.fbx"] {
            let path = dir.path().join(name);
            std::fs::copy(fixture("corners.png"), &path).expect("copy");
            let error = read_model(&path, true).expect_err(name);
            let start = format!("could not read {}: ", path.display());
            assert!(
                error.starts_with(&start) && error.len() > start.len(),
                "{error}"
            );
        }
    }

    #[test]
    fn a_read_that_fails_leaves_no_shapes_behind() {
        let dir = tempfile::tempdir().expect("tempdir");
        let base = dir.path().join("lego");
        // Finds the worker for the calls below.
        read_model(&fixture("cube.dae"), true).expect("read");
        let path = dir.path().join("photo.dae");
        std::fs::copy(fixture("corners.png"), &path).expect("copy");
        assert!(crate::import_dae(&base, &path, "unit", true).is_err());
        assert!(!base.exists());

        crate::import_dae(&base, &fixture("cube.dae"), "unit", true).expect("import");
        assert!(base.join("geometry/unit.bin.gz").is_file());
    }

    #[test]
    fn an_answer_that_is_no_sound_model_is_refused() {
        let cube = read_model(&fixture("cube.dae"), true).expect("read").model;
        let written = |change: fn(&mut coilbox_s3o::Piece)| {
            let mut model = cube.clone();
            let mut piece = &mut model.root;
            while piece.vertices.is_empty() {
                piece = &mut piece.children[0];
            }
            change(piece);
            coilbox_s3o::write(&model).expect("write")
        };
        assert_eq!(model_in(&written(|_| ())), Ok(cube.clone()));
        let changes: [fn(&mut coilbox_s3o::Piece); 3] = [
            |piece| piece.offset[0] = f32::NAN,
            |piece| piece.vertices[0].uv[1] = f32::INFINITY,
            |piece| piece.primitive_type = coilbox_s3o::PrimitiveType::TriangleStrip,
        ];
        for change in changes {
            assert!(model_in(&written(change)).is_err());
        }

        // `write` refuses an index past the end, so this one goes in the bytes.
        let mut bytes = written(|_| ());
        let mut pieces = cube.root.walk().into_iter();
        let drawn = pieces.find(|p| !p.indices.is_empty()).expect("a mesh");
        let list: Vec<u8> = drawn.indices.iter().flat_map(|i| i.to_le_bytes()).collect();
        let at = bytes
            .windows(list.len())
            .position(|w| w == list)
            .expect("the index list");
        bytes[at..at + 4].copy_from_slice(&9999u32.to_le_bytes());
        assert!(model_in(&bytes).is_err());
    }

    /// Where a corner is in the model, to the nearest hundredth, and the colour
    /// it takes from a picture whose first row is v = 0.
    type Corner = ([i32; 3], [u8; 4]);

    fn colour(picture: &image::RgbaImage, [u, v]: [f32; 2]) -> [u8; 4] {
        let at = |part: f32, size: u32| ((part * size as f32) as u32).min(size - 1);
        picture
            .get_pixel(at(u, picture.width()), at(v, picture.height()))
            .0
    }

    fn rounded(at: [f32; 3]) -> [i32; 3] {
        at.map(|n| (n * 100.0).round() as i32)
    }

    fn fbx_corners(
        piece: &coilbox_s3o::Piece,
        above: [f32; 3],
        picture: &image::RgbaImage,
        out: &mut BTreeSet<Corner>,
    ) {
        let at = [0, 1, 2].map(|i| above[i] + piece.offset[i]);
        for v in &piece.vertices {
            let place = rounded([0, 1, 2].map(|i| at[i] + v.pos[i]));
            out.insert((place, colour(picture, v.uv)));
        }
        for child in &piece.children {
            fbx_corners(child, at, picture, out);
        }
    }

    fn glb_corners(
        node: &crate::glb::Node,
        above: &[f32; 16],
        picture: &image::RgbaImage,
        out: &mut BTreeSet<Corner>,
    ) {
        // Column major, as glTF has it.
        let m = crate::glb::multiply(above, &node.matrix);
        if let Some(mesh) = &node.mesh {
            for (p, uv) in mesh.positions.iter().zip(&mesh.uvs) {
                let place = rounded(
                    [0, 1, 2].map(|i| m[i] * p[0] + m[i + 4] * p[1] + m[i + 8] * p[2] + m[i + 12]),
                );
                out.insert((place, colour(picture, *uv)));
            }
        }
        for child in &node.children {
            glb_corners(child, &m, picture, out);
        }
    }

    /// `tank.fbx` and `tank.glb` are one model painted with one picture, which
    /// is a different colour in each quarter.
    #[test]
    fn an_fbx_is_painted_as_the_same_model_in_a_glb_is() {
        let tank = read_model(&fixture("tank.fbx"), false).expect("fbx").model;
        let bytes = std::fs::read(fixture("tank.glb")).expect("fixture");
        let glb = crate::glb::read(&bytes, &fixture("tank.glb")).expect("glb");
        let embedded = &glb.image.as_ref().expect("a picture").bytes;
        let embedded = coilbox_texture::decode("png", embedded).expect("decode");
        let beside = std::fs::read(fixture("corners.png")).expect("fixture");
        let beside = coilbox_texture::decode("png", &beside).expect("decode");

        let mut from_fbx = BTreeSet::new();
        fbx_corners(&tank.root, [0.0; 3], &beside, &mut from_fbx);
        let mut from_glb = BTreeSet::new();
        let still = [
            1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
        ];
        glb_corners(&glb.root, &still, &embedded, &mut from_glb);
        assert_eq!(from_fbx, from_glb);
        let colours: BTreeSet<[u8; 4]> = from_fbx.iter().map(|(_, colour)| *colour).collect();
        assert_eq!(colours.len(), 4);
    }

    #[test]
    fn a_dds_is_read_from_its_other_end() {
        let dir = tempfile::tempdir().expect("tempdir");
        let model = dir.path().join("tank.fbx");
        assert!(paints_with_dds(&model, "skin.dds"));
        assert!(!paints_with_dds(&model, "skin.png"));
        // The file found wins, and it need not have the extension named.
        std::fs::write(dir.path().join("skin.dds"), b"").expect("write");
        assert!(paints_with_dds(&model, "skin.tga"));

        let mut tank = read_model(&fixture("tank.fbx"), false).expect("read").model;
        let before = tank.root.children[0].vertices[0].uv;
        flip_v(&mut tank.root);
        let after = tank.root.children[0].vertices[0].uv;
        assert_eq!(after, [before[0], 1.0 - before[1]]);
    }

    #[test]
    fn a_model_with_no_metafile_gets_the_engines_defaults() {
        let dir = std::env::temp_dir().join(format!("coilbox-meta-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let model = dir.join("lonely.dae");
        std::fs::write(&model, b"not read here").expect("write");
        assert_eq!(
            read_metafile(&model).expect("no metafile is not a failure"),
            Value::Null
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The real Lua path: a metafile beside the model, run through the same
    /// evaluator an import uses, reaches the reader with its keys intact.
    #[test]
    fn a_metafile_beside_the_model_is_read_through_lua() {
        let dir = std::env::temp_dir().join(format!("coilbox-meta-lua-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let model = dir.join("tank.dae");
        std::fs::write(&model, b"not read here").expect("write");
        std::fs::write(
            dir.join("tank.dae.lua"),
            br#"return { Tex1 = "tank.png", s3ocompat = true, pieces = { hull = { offset = { 0, 2 * 3, 0 } } } }"#,
        )
        .expect("write");
        let meta = Metafile::from_value(&read_metafile(&model).expect("the metafile should run"));
        assert_eq!(meta.tex1, "tank.png", "keys are read whatever their case");
        assert!(meta.s3o_compat);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `cube.dae` with a material that names `picture`, and every corner of it
    /// at v = 0.25 as the file writes it.
    fn painted_cube(dir: &Path, picture: &str) -> PathBuf {
        let library = format!(
            r##"<library_images><image id="image"><init_from>{picture}</init_from></image></library_images>
<library_effects><effect id="effect"><profile_COMMON>
<newparam sid="surface"><surface type="2D"><init_from>image</init_from></surface></newparam>
<newparam sid="sampler"><sampler2D><source>surface</source></sampler2D></newparam>
<technique sid="common"><lambert><diffuse><texture texture="sampler" texcoord="UV"/></diffuse></lambert></technique>
</profile_COMMON></effect></library_effects>
<library_materials><material id="material"><instance_effect url="#effect"/></material></library_materials>
<library_geometries>"##
        );
        let coordinates = r##"<source id="uvs"><float_array id="uvs-array" count="4">0.5 0.25 0.75 0.25</float_array>
<technique_common><accessor source="#uvs-array" count="2" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>
<vertices id="box-vertices">"##;
        let text = std::fs::read_to_string(fixture("cube.dae")).expect("fixture");
        let start = text.find("<p>").expect("corners") + 3;
        let end = text.find("</p>").expect("corners end");
        let corners: Vec<String> = text[start..end]
            .split(' ')
            .enumerate()
            // Assimp drops a channel whose coordinates are all the same.
            .map(|(i, v)| format!("{v} {}", i % 2))
            .collect();
        let mut text = text.clone();
        text.replace_range(start..end, &corners.join(" "));
        let text = text
            .replace("<library_geometries>", &library)
            .replace(r##"<vertices id="box-vertices">"##, coordinates)
            .replace(
                r##"<triangles count="12">"##,
                r##"<triangles material="paint" count="12"><input semantic="TEXCOORD" source="#uvs" offset="1"/>"##,
            )
            .replace(
                r##"<instance_geometry url="#box-mesh"/>"##,
                r##"<instance_geometry url="#box-mesh"><bind_material><technique_common><instance_material symbol="paint" target="#material"/></technique_common></bind_material></instance_geometry>"##,
            );
        let path = dir.join("tank.dae");
        std::fs::write(&path, text).expect("write");
        path
    }

    /// The texture named, the number of textures the drawer is told of and the
    /// v of one corner.
    fn painting(file: &Path, own: bool) -> (String, usize, f32) {
        let (converted, textures) = paint(file, read_model(file, own).expect("read"));
        let mut piece = &converted.root;
        while piece.vertices.is_empty() {
            piece = &piece.children[0];
        }
        let v = piece.vertices[0].uv[1];
        (converted.texture1, textures, v)
    }

    #[test]
    fn a_file_of_the_game_makers_own_is_painted_as_its_material_says() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = painted_cube(dir.path(), "skin.png");
        std::fs::copy(fixture("corners.png"), dir.path().join("skin.png")).expect("copy");
        assert_eq!(painting(&file, true), ("skin.png".to_string(), 1, 0.75));
        assert_eq!(painting(&file, false), (String::new(), 0, 0.75));
    }

    #[test]
    fn a_lua_files_texture_wins_over_the_materials() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = painted_cube(dir.path(), "skin.png");
        let lua = dir.path().join("tank.lua");
        std::fs::write(&lua, r#"return { tex1 = "other.png" }"#).expect("write");
        assert_eq!(painting(&file, true), ("other.png".to_string(), 0, 0.75));
        std::fs::write(&lua, "return { fliptextures = false }").expect("write");
        assert_eq!(painting(&file, true), ("skin.png".to_string(), 1, 0.25));
    }

    #[test]
    fn a_picture_that_is_not_there_is_still_named() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = painted_cube(dir.path(), "gone.png");
        let (converted, _) = paint(&file, read_model(&file, true).expect("read"));
        let texture = crate::import_colour_texture(
            &dir.path().join("store"),
            &file,
            &converted.texture1,
            &Metafile::default(),
        );
        assert_eq!(texture.name, "gone.png");
        assert_eq!(texture.key, None);
    }

    /// The reader turns v over for a picture read from the top, and a `.dds` is
    /// read from the bottom. A Lua file's texture follows the engine instead.
    #[test]
    fn a_dds_the_material_names_is_painted_the_right_way_up() {
        let dir = tempfile::tempdir().expect("tempdir");
        let file = painted_cube(dir.path(), "skin.dds");
        assert_eq!(painting(&file, true).2, 0.25);
        let lua = dir.path().join("tank.lua");
        std::fs::write(&lua, "return { fliptextures = false }").expect("write");
        assert_eq!(painting(&file, true).2, 0.25);
        std::fs::write(&lua, r#"return { tex1 = "skin.dds" }"#).expect("write");
        assert_eq!(painting(&file, true).2, 0.75);
    }

    #[test]
    fn only_the_names_that_are_filled_in_are_worth_staging() {
        let meta = Metafile::from_value(&serde_json::json!({ "tex1": "skin.png", "tex2": "  " }));
        assert_eq!(named_textures(&meta), vec!["skin.png".to_string()]);
    }
}
