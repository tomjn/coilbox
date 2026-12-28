//! Reading one of the engine's formats as a file the game maker made, which
//! keeps the texture its materials name.

#![allow(clippy::disallowed_methods)]

use coilbox_assimp::{read_own, read_with, Metafile, Model};

const CUBE: &str = include_str!("fixtures/cube.dae");
const PIECES: &str = include_str!("fixtures/pieces.dae");
const ROTATED: &str = include_str!("fixtures/rotated.dae");
const SCALED: &str = include_str!("fixtures/scaled.dae");

/// `cube.dae` with one material for each entry, naming the picture at that path
/// or a plain colour for none. Material `n` paints the cube's `n`th face pair.
fn cube_painted(pictures: &[Option<&str>]) -> String {
    let mut images = String::new();
    let mut effects = String::new();
    let mut materials = String::new();
    let mut bound = String::new();
    let mut triangles = String::new();
    let faces = ["0 2 1 0 3 2", "4 5 6 4 6 7", "0 4 7 0 7 3"];
    for (n, picture) in pictures.iter().enumerate() {
        let diffuse = match picture {
            Some(path) => {
                images += &format!(
                    r#"<image id="image{n}" name="image{n}"><init_from>{path}</init_from></image>"#
                );
                format!(
                    r#"<newparam sid="surface{n}"><surface type="2D"><init_from>image{n}</init_from></surface></newparam>
<newparam sid="sampler{n}"><sampler2D><source>surface{n}</source></sampler2D></newparam>
<technique sid="common"><lambert><diffuse><texture texture="sampler{n}" texcoord="UV"/></diffuse></lambert></technique>"#
                )
            }
            None => r#"<technique sid="common"><lambert><diffuse><color>1 0 0 1</color></diffuse></lambert></technique>"#
                .to_string(),
        };
        effects += &format!(
            r#"<effect id="effect{n}"><profile_COMMON>{diffuse}</profile_COMMON></effect>"#
        );
        materials += &format!(
            r##"<material id="material{n}" name="material{n}"><instance_effect url="#effect{n}"/></material>"##
        );
        bound += &format!(r##"<instance_material symbol="paint{n}" target="#material{n}"/>"##);
        triangles += &format!(
            r##"<triangles material="paint{n}" count="2"><input semantic="VERTEX" source="#box-vertices" offset="0"/><p>{}</p></triangles>"##,
            faces[n]
        );
    }
    let library = format!(
        "<library_images>{images}</library_images><library_effects>{effects}</library_effects><library_materials>{materials}</library_materials><library_geometries>"
    );
    let start = CUBE.find("<triangles").expect("triangles");
    let end = CUBE.find("</triangles>").expect("triangles end") + "</triangles>".len();
    let mut text = CUBE.to_string();
    text.replace_range(start..end, &triangles);
    text.replace("<library_geometries>", &library).replace(
        r##"<instance_geometry url="#box-mesh"/>"##,
        &format!(
            r##"<instance_geometry url="#box-mesh"><bind_material><technique_common>{bound}</technique_common></bind_material></instance_geometry>"##
        ),
    )
}

fn own(text: &str) -> Model {
    read_own(text.as_bytes(), "dae", &Metafile::default()).expect("the file should parse")
}

fn as_the_engine(text: &str) -> Model {
    read_with(text.as_bytes(), "dae", &Metafile::default()).expect("the file should parse")
}

#[test]
fn only_a_file_of_the_game_makers_own_names_its_materials_texture() {
    let text = cube_painted(&[Some("skin.png")]);
    assert_eq!(own(&text).material_texture.as_deref(), Some("skin.png"));
    let engine = as_the_engine(&text);
    assert_eq!(engine.material_texture, None);
    assert_eq!(engine.notes.textures, 0);
}

#[test]
fn the_texture_is_named_without_its_folder() {
    for path in [
        "../textures/skin.png",
        r"C:\art\skin.png",
        "file:///art/skin.png",
    ] {
        let model = own(&cube_painted(&[Some(path)]));
        assert_eq!(
            model.material_texture.as_deref(),
            Some("skin.png"),
            "{path}"
        );
    }
}

#[test]
fn different_pictures_are_counted_rather_than_materials() {
    let textures = |pictures: &[Option<&str>]| own(&cube_painted(pictures)).notes.textures;
    assert_eq!(textures(&[Some("a.png"), Some("b.png")]), 2);
    assert_eq!(textures(&[Some("a.png"), Some("a.png")]), 1);
    assert_eq!(textures(&[Some("a.png"), None]), 1);
}

#[test]
fn a_plain_first_material_does_not_hide_a_later_picture() {
    let model = own(&cube_painted(&[None, Some("skin.png")]));
    assert_eq!(model.material_texture.as_deref(), Some("skin.png"));
}

#[test]
fn keeping_the_materials_changes_nothing_about_the_shape() {
    for text in [CUBE, PIECES, ROTATED, SCALED] {
        let (kept, removed) = (own(text), as_the_engine(text));
        assert_eq!(kept.root, removed.root);
        assert_eq!(
            (
                kept.radius,
                kept.height,
                kept.mid,
                kept.mins,
                kept.maxs,
                kept.unit
            ),
            (
                removed.radius,
                removed.height,
                removed.mid,
                removed.mins,
                removed.maxs,
                removed.unit
            ),
        );
    }
}
