//! Reading the two formats the engine cannot load, which only a file picked
//! off disk can be in.
//!
//! Every fixture was made for these tests, so the repo may ship it. `tank.fbx`
//! is text, and the tests that need another file change a line of it.

#![allow(clippy::disallowed_methods)]

use coilbox_assimp::{read, read_from_disk, Model, Piece, DISK_EXTENSIONS, EXTENSIONS};

const TANK: &str = include_str!("fixtures/tank.fbx");
const TWO_SOLIDS: &str = include_str!("fixtures/two_solids.stl");
const BINARY_STL: &[u8] = include_bytes!("fixtures/binary.stl");

fn fbx(text: &str) -> Model {
    read_from_disk(text.as_bytes(), "fbx").expect("the file should parse")
}

/// The tank with one line changed, which has to be there to change.
fn tank_with(from: &str, to: &str) -> Model {
    assert!(TANK.contains(from), "{from}");
    fbx(&TANK.replace(from, to))
}

fn find<'a>(piece: &'a Piece, name: &str) -> &'a Piece {
    fn look<'a>(piece: &'a Piece, name: &str) -> Option<&'a Piece> {
        if piece.name == name {
            return Some(piece);
        }
        piece.children.iter().find_map(|c| look(c, name))
    }
    look(piece, name).unwrap_or_else(|| panic!("no piece called {name}"))
}

/// The names in the tree, each with what hangs from it.
fn tree(piece: &Piece) -> String {
    let children: Vec<String> = piece.children.iter().map(tree).collect();
    if children.is_empty() {
        piece.name.clone()
    } else {
        format!("{}({})", piece.name, children.join(" "))
    }
}

/// The box around a piece's own vertices, from its origin.
fn box_of(piece: &Piece) -> [[f32; 3]; 2] {
    let mut out = [[f32::MAX; 3], [f32::MIN; 3]];
    for v in piece.meshes.iter().flat_map(|m| &m.vertices) {
        for axis in 0..3 {
            out[0][axis] = out[0][axis].min(v.pos[axis]);
            out[1][axis] = out[1][axis].max(v.pos[axis]);
        }
    }
    out
}

#[track_caller]
fn near(got: &[f32], want: &[f32]) {
    assert!(
        got.len() == want.len() && got.iter().zip(want).all(|(a, b)| (a - b).abs() < 0.01),
        "got {got:?}, want {want:?}"
    );
}

fn triangles(piece: &Piece) -> usize {
    let own: usize = piece.meshes.iter().map(|m| m.indices.len() / 3).sum();
    own + piece.children.iter().map(triangles).sum::<usize>()
}

/// Whether every face points the way its corners are wound, and outwards from
/// the middle of its own box.
fn wound_outwards(piece: &Piece) -> bool {
    let [min, max] = box_of(piece);
    let middle = [0, 1, 2].map(|i| (min[i] + max[i]) / 2.0);
    piece.meshes.iter().all(|mesh| {
        mesh.indices.chunks(3).all(|face| {
            let [a, b, c] = [0, 1, 2].map(|i| mesh.vertices[face[i] as usize].pos);
            let (u, v) = (
                [0, 1, 2].map(|i| b[i] - a[i]),
                [0, 1, 2].map(|i| c[i] - a[i]),
            );
            let normal = [
                u[1] * v[2] - u[2] * v[1],
                u[2] * v[0] - u[0] * v[2],
                u[0] * v[1] - u[1] * v[0],
            ];
            (0..3).map(|i| normal[i] * (a[i] - middle[i])).sum::<f32>() > 0.0
        })
    })
}

#[test]
fn neither_format_is_one_the_engine_loads() {
    for ext in DISK_EXTENSIONS {
        assert!(!EXTENSIONS.contains(&ext));
    }
}

#[test]
fn an_fbx_keeps_its_names_and_what_hangs_from_what() {
    let model = fbx(TANK);
    assert_eq!(tree(&model.root), "base(turret(barrel(muzzle)))");
    assert_eq!(triangles(&model.root), 36);
    assert!(!model.notes.invented_root);
    near(&find(&model.root, "turret").offset, &[0.0, 100.0, 0.0]);
}

/// The names the engine's rules would look a parent up by are not unique in an
/// `.fbx`.
#[test]
fn a_piece_hangs_from_its_own_parent_when_two_share_a_name() {
    let model = tank_with("Model::barrel", "Model::base");
    assert_eq!(tree(&model.root), "base(turret(base00(muzzle)))");
}

#[test]
fn several_pieces_at_the_top_hang_from_the_files_own_scene_node() {
    let model = tank_with("\tC: \"OO\",202,201\n", "\tC: \"OO\",202,0\n");
    assert_eq!(tree(&model.root), "RootNode(base turret(barrel(muzzle)))");
    assert!(model.notes.invented_root);
}

/// The base's own geometry is drawn 50 higher than the node says, and nothing
/// hanging from it is.
#[test]
fn a_geometric_offset_moves_the_piece_and_not_its_children() {
    let model = fbx(TANK);
    near(&model.root.offset, &[0.0; 3]);
    near(
        &box_of(&model.root).concat(),
        &[-150.0, 0.0, -250.0, 150.0, 100.0, 250.0],
    );
    near(&find(&model.root, "turret").offset, &[0.0, 100.0, 0.0]);
}

#[test]
fn a_geometric_turn_and_scale_stay_with_the_piece_too() {
    let offset = r#"P: "GeometricTranslation", "Vector3D", "Vector", "",0,50,0"#;
    let turn = r#"P: "GeometricRotation", "Vector3D", "Vector", "",0,90,0"#;
    let scale = r#"P: "GeometricScaling", "Vector3D", "Vector", "",1,2,1"#;
    let model = tank_with(offset, &format!("{offset}\n{turn}\n{scale}"));
    near(
        &box_of(&model.root).concat(),
        &[-250.0, -50.0, -150.0, 250.0, 150.0, 150.0],
    );
    near(&find(&model.root, "turret").offset, &[0.0, 100.0, 0.0]);
    assert!(wound_outwards(&model.root));
}

/// The barrel is modelled where it sits, turns about its own breech and is
/// pitched straight up. Its origin has to be the breech, or the unit would turn
/// it about the middle of the turret.
#[test]
fn a_piece_turns_about_its_own_pivot() {
    let model = fbx(TANK);
    let barrel = find(&model.root, "barrel");
    near(&barrel.offset, &[0.0, 30.0, 90.0]);
    near(
        &box_of(barrel).concat(),
        &[-10.0, 0.0, -10.0, 10.0, 210.0, 10.0],
    );
    near(&find(&model.root, "muzzle").offset, &[0.0, 210.0, 0.0]);
    assert!(wound_outwards(barrel));
}

/// 3ds Max writes a turn before and after the piece's own, and the one after is
/// taken off.
#[test]
fn turns_before_and_after_a_pieces_own_are_worked_in() {
    let own = r#"P: "Lcl Rotation", "Lcl Rotation", "", "A",-90,0,0"#;
    let model = tank_with(
        own,
        r#"P: "PreRotation", "Vector3D", "Vector", "",-60,0,0
P: "PostRotation", "Vector3D", "Vector", "",30,0,0"#,
    );
    near(
        &box_of(find(&model.root, "barrel")).concat(),
        &[-10.0, 0.0, -10.0, 10.0, 210.0, 10.0],
    );
}

/// The engine holds one scale for all three axes. Nothing holds an `.fbx` to
/// that.
#[test]
fn a_scale_may_differ_on_each_axis() {
    let at = r#"P: "Lcl Translation", "Lcl Translation", "", "A",0,100,0"#;
    let scale = r#"P: "Lcl Scaling", "Lcl Scaling", "", "A",2,1,0.5"#;
    let model = tank_with(at, &format!("{at}\n{scale}"));
    near(
        &box_of(find(&model.root, "turret")).concat(),
        &[-160.0, 0.0, -50.0, 160.0, 60.0, 45.0],
    );
}

#[test]
fn an_fbx_comes_back_in_centimetres_whatever_its_unit() {
    near(&fbx(TANK).mins, &[-150.0, 0.0, -250.0]);
    let unit = r#""UnitScaleFactor", "double", "Number", "",1"#;
    let metres = tank_with(unit, &format!("{unit}00"));
    near(&metres.mins, &[-15000.0, 0.0, -25000.0]);
    near(&find(&metres.root, "turret").offset, &[0.0, 10000.0, 0.0]);
    near(&find(&metres.root, "barrel").offset, &[0.0, 3000.0, 9000.0]);
}

#[test]
fn an_fbx_comes_back_with_y_up_whatever_its_axes() {
    let text = TANK
        .replace(
            r#""UpAxis", "int", "Integer", "",1"#,
            r#""UpAxis", "int", "Integer", "",2"#,
        )
        .replace(
            r#""FrontAxis", "int", "Integer", "",2"#,
            r#""FrontAxis", "int", "Integer", "",1"#,
        )
        .replace(
            r#""FrontAxisSign", "int", "Integer", "",1"#,
            r#""FrontAxisSign", "int", "Integer", "",-1"#,
        );
    let model = fbx(&text);
    // What was 100 along the file's y is now along -z.
    near(&find(&model.root, "turret").offset, &[0.0, 0.0, -100.0]);
    assert!(wound_outwards(&model.root));
}

#[test]
fn an_animation_is_counted_and_left_out() {
    assert_eq!(fbx(TANK).notes.animations, 1);
    let still = tank_with("\tC: \"OO\",503,502\n", "");
    assert_eq!(still.notes.animations, 0);
    assert_eq!(tree(&still.root), "base(turret(barrel(muzzle)))");
}

/// The path is on the machine that made the file, so only the name is kept.
#[test]
fn a_texture_is_named_without_its_folder() {
    let model = fbx(TANK);
    assert_eq!(model.material_texture.as_deref(), Some("corners.png"));
    assert_eq!(model.notes.embedded_textures, 0);
    assert_eq!(model.notes.unmapped, 0);
}

#[test]
fn a_picture_inside_the_file_is_counted_and_still_named() {
    let video = "\tVideo: 402, \"Video::skin\", \"Clip\" {\n";
    let model = tank_with(
        video,
        &format!("{video}\t\tContent: ,\n\t\t\"iVBORw0KGgo=\"\n"),
    );
    assert_eq!(model.material_texture.as_deref(), Some("corners.png"));
    assert_eq!(model.notes.embedded_textures, 1);
}

/// A material that only the first of a file's materials lacks a texture for.
#[test]
fn the_texture_is_the_first_one_a_material_in_use_names() {
    let material = "\tMaterial: 301, ";
    let plain = "\tMaterial: 300, \"Material::plain\", \"\" {\n\t\tVersion: 102\n\t\tShadingModel: \"phong\"\n\t\tMultiLayer: 0\n\t}\n";
    let text = TANK
        .replace(material, &format!("{plain}{material}"))
        .replace("\tC: \"OO\",301,201\n", "\tC: \"OO\",300,201\n");
    let model = fbx(&text);
    assert_eq!(model.notes.materials, 2);
    assert_eq!(model.notes.textures, 1);
    assert_eq!(model.material_texture.as_deref(), Some("corners.png"));
}

#[test]
fn an_fbx_with_nothing_to_draw_has_no_triangles() {
    let mut text = TANK.to_string();
    for (geometry, model) in [(101, 201), (102, 202), (103, 203)] {
        text = text.replace(&format!("\tC: \"OO\",{geometry},{model}\n"), "");
    }
    let model = fbx(&text);
    assert_eq!(triangles(&model.root), 0);
    assert_eq!(tree(&model.root), "base(turret(barrel(muzzle)))");
}

#[test]
fn both_kinds_of_stl_open_as_one_piece() {
    for bytes in [TWO_SOLIDS.as_bytes(), BINARY_STL] {
        let model = read_from_disk(bytes, "stl").expect("the file should parse");
        assert_eq!(tree(&model.root), "base");
        assert_eq!(triangles(&model.root), 24);
        // As written, so z is still up.
        near(&model.mins, &[-10.0, -20.0, 0.0]);
        near(&model.maxs, &[10.0, 20.0, 30.0]);
        assert_eq!(model.notes.unmapped, 1);
        assert_eq!(model.material_texture, None);
        assert_eq!(model.notes.transformed, 0);
    }
}

#[test]
fn a_file_that_is_cut_off_is_refused() {
    let half = |bytes: &[u8]| bytes[..bytes.len() / 2].to_vec();
    // Between two triangles, where what is left is well formed.
    let whole_faces = TWO_SOLIDS.rfind("  facet").expect("the file has faces");
    for (bytes, ext) in [
        (half(TANK.as_bytes()), "fbx"),
        (half(BINARY_STL), "stl"),
        (TWO_SOLIDS.as_bytes()[..whole_faces].to_vec(), "stl"),
        (Vec::new(), "fbx"),
        (Vec::new(), "stl"),
    ] {
        let error = read_from_disk(&bytes, ext).expect_err(ext);
        assert!(!error.is_empty());
    }
}

/// The settings for the two new formats are not given to the ones a game
/// ships, whose reading follows the engine. These are the figures from before
/// either could be read.
#[test]
fn a_dae_reads_as_it_did() {
    let model = read(include_bytes!("fixtures/scaled.dae"), "dae").expect("should parse");
    assert_eq!(tree(&model.root), "Scene(trunk(branch))");
    near(&find(&model.root, "branch").offset, &[10.0, 0.0, 0.0]);
    near(&model.mins, &[9.0, -1.0, -1.0]);
    assert_eq!(triangles(&model.root), 12);
    assert_eq!(model.notes.materials, 1);
    assert_eq!(model.notes.animations, 0);
    // Stated, and not applied to anything above.
    assert_eq!(model.unit, Some(0.01875));
}
