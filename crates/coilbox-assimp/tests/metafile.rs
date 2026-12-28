//! One test per metafile key, each reading a small Collada file with a metafile
//! table that sets that key and nothing else.
//!
//! The tables are written here as JSON, which is what the callers turn the Lua
//! file's returned table into. What each test expects is worked out from the
//! engine's own code, cited in the test, rather than from what this reader does.

#![allow(clippy::disallowed_methods)]

use coilbox_assimp::{read_with, Metafile, Model, Piece};
use serde_json::{json, Value};

const PIECES: &[u8] = include_bytes!("fixtures/pieces.dae");
const ROTATED: &[u8] = include_bytes!("fixtures/rotated.dae");

fn read(bytes: &[u8], meta: Value) -> Model {
    read_with(bytes, "dae", &Metafile::from_value(&meta)).expect("the fixture should parse")
}

fn find<'a>(piece: &'a Piece, name: &str) -> Option<&'a Piece> {
    if piece.name == name {
        return Some(piece);
    }
    piece.children.iter().find_map(|c| find(c, name))
}

fn piece<'a>(model: &'a Model, name: &str) -> &'a Piece {
    find(&model.root, name).unwrap_or_else(|| panic!("no piece named {name}"))
}

fn close(a: [f32; 3], b: [f32; 3]) -> bool {
    (0..3).all(|i| (a[i] - b[i]).abs() < 0.001)
}

/// The x extent of a piece's own vertices.
fn width(piece: &Piece) -> f32 {
    let xs = piece
        .meshes
        .iter()
        .flat_map(|m| m.vertices.iter().map(|v| v.pos[0]));
    let (lo, hi) = xs.fold((f32::MAX, f32::MIN), |(lo, hi), x| (lo.min(x), hi.max(x)));
    hi - lo
}

/// `scale` sizes the piece, and only its x counts, because an engine piece can
/// only scale evenly (`LoadPieceTransformations` keeps `scales.x`).
#[test]
fn scale_sizes_a_piece_evenly_from_its_x() {
    let plain = read(PIECES, json!({}));
    assert!((width(piece(&plain, "branch-id")) - 2.0).abs() < 0.001);

    let scaled = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "scale": [2, 2, 2] } } }),
    );
    assert!((width(piece(&scaled, "branch-id")) - 4.0).abs() < 0.001);

    let by_x = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "scale": [2, 2, 2], "scalex": 3 } } }),
    );
    assert!((width(piece(&by_x, "branch-id")) - 6.0).abs() < 0.001);

    let by_y = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "scaley": 5 } } }),
    );
    assert!(
        (width(piece(&by_y, "branch-id")) - 2.0).abs() < 0.001,
        "a scale on y alone is read and then ignored"
    );
}

/// `offset` replaces the node's translation, and `offsetx` and the rest replace
/// one component of it.
#[test]
fn offset_moves_a_piece_from_its_parent() {
    let moved = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "offset": [0, 0, 7] } } }),
    );
    assert!(close(piece(&moved, "branch-id").offset, [0.0, 0.0, 7.0]));

    let one_axis = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "offsety": 3 } } }),
    );
    assert!(
        close(piece(&one_axis, "branch-id").offset, [10.0, 3.0, 0.0]),
        "got {:?}",
        piece(&one_axis, "branch-id").offset
    );
}

/// `rotate` turns a piece, and everything hanging from it, by angles in
/// degrees. Yaw is y, and `FromEulerYPR` turns +x towards -z for a positive yaw.
#[test]
fn rotate_turns_a_piece_and_its_children() {
    let turned = read(
        PIECES,
        json!({ "pieces": { "trunk-id": { "rotatey": 90 } } }),
    );
    let branch = piece(&turned, "branch-id");
    assert!(
        close(branch.offset, [0.0, 0.0, -10.0]),
        "got {:?}",
        branch.offset
    );
}

/// `rotate` adds to the rotation the file gives a node rather than replacing
/// it, which is why it defaults to zero. rotated.dae already turns the trunk a
/// quarter turn about y, so another quarter makes a half turn.
#[test]
fn rotate_adds_to_the_nodes_own_rotation() {
    let turned = read(ROTATED, json!({ "pieces": { "trunk": { "rotatey": 90 } } }));
    let branch = piece(&turned, "branch");
    assert!(
        close(branch.offset, [-10.0, 0.0, 0.0]),
        "got {:?}",
        branch.offset
    );
}

/// `parent` hangs a piece from another, keeping its own offset, so it moves
/// with its new parent.
#[test]
fn parent_moves_a_piece_under_another() {
    let model = read(
        PIECES,
        json!({ "pieces": { "arm-id": { "parent": "branch-id" } } }),
    );
    let branch = piece(&model, "branch-id");
    let arm = find(branch, "arm-id").expect("the arm should hang from the branch");
    assert!(close(arm.offset, [0.0, 5.0, 0.0]));
    assert!(
        close(model.maxs, [11.0, 6.0, 1.0]),
        "the arm should sit at 10, 5, got {:?}",
        model.maxs
    );
    assert!(
        piece(&model, "trunk-id")
            .children
            .iter()
            .all(|c| c.name != "arm-id"),
        "the arm should have left the trunk"
    );
}

/// A piece's table nested inside another piece's table makes that piece its
/// parent (`GetPieceTableRecursively`).
#[test]
fn a_nested_piece_table_hangs_the_piece_from_the_outer_one() {
    let model = read(
        PIECES,
        json!({ "pieces": { "branch-id": { "arm-id": {} } } }),
    );
    assert!(find(piece(&model, "branch-id"), "arm-id").is_some());
}

/// A parent that does not exist leaves the piece out of the model, which is
/// what `BuildPieceHierarchy` does after logging it.
#[test]
fn a_parent_that_does_not_exist_leaves_the_piece_out() {
    let model = read(
        PIECES,
        json!({ "pieces": { "arm-id": { "parent": "nothing" } } }),
    );
    assert!(find(&model.root, "arm-id").is_none());
    assert_eq!(model.notes.orphaned, 1);
}

/// `s3ocompat` gives the root a half turn about y, which takes everything with
/// it: x and z change sign and y stays.
#[test]
fn s3ocompat_turns_the_whole_model_about_y() {
    let model = read(PIECES, json!({ "s3ocompat": true }));
    assert!(close(piece(&model, "branch-id").offset, [-10.0, 0.0, 0.0]));
    assert!(close(piece(&model, "arm-id").offset, [0.0, 5.0, 0.0]));
    assert!(
        close(model.mins, [-11.0, -1.0, -1.0]),
        "got {:?}",
        model.mins
    );
}

/// `nodenamesfromids` swaps each Collada node's id and name before Assimp,
/// which takes the piece name from the id, reads the file. The metafile's own
/// piece tables are then looked up by the swapped names.
#[test]
fn nodenamesfromids_names_pieces_by_their_name_attribute() {
    let plain = read(PIECES, json!({}));
    assert!(find(&plain.root, "branch-id").is_some());
    assert!(find(&plain.root, "branch").is_none());

    let swapped = read(
        PIECES,
        json!({
            "nodenamesfromids": true,
            "pieces": { "branch": { "offset": [0, 0, 3] } },
        }),
    );
    for name in ["trunk", "branch", "arm"] {
        assert!(find(&swapped.root, name).is_some(), "no piece named {name}");
    }
    assert!(close(piece(&swapped, "branch").offset, [0.0, 0.0, 3.0]));
}

/// `mins` and `maxs` replace the measured box before the rest is worked out,
/// so on their own they change the radius, height and middle too
/// (`CalculateModelProperties` in `ModelUtils.cpp`).
#[test]
fn mins_and_maxs_alone_change_the_radius_height_and_middle() {
    let model = read(
        PIECES,
        json!({ "mins": [-10, 0, -10], "maxs": [10, 20, 10] }),
    );
    assert!(close(model.mins, [-10.0, 0.0, -10.0]));
    assert!(close(model.maxs, [10.0, 20.0, 10.0]));
    assert!((model.height - 20.0).abs() < 0.001);
    assert!(close(model.mid, [0.0, 10.0, 0.0]));
    assert!((model.radius - 1200f32.sqrt() * 0.5).abs() < 0.001);
}

/// `radius`, `height` and `midpos` win over whatever the box says.
#[test]
fn radius_height_and_midpos_override_the_box() {
    let model = read(
        PIECES,
        json!({
            "mins": [-10, 0, -10],
            "maxs": [10, 20, 10],
            "radius": 42,
            "height": 7.5,
            "midpos": [1, 2, 3],
        }),
    );
    assert!((model.radius - 42.0).abs() < 0.001);
    assert!((model.height - 7.5).abs() < 0.001);
    assert!(close(model.mid, [1.0, 2.0, 3.0]));
}

/// `fliptextures` is true unless the file says otherwise, and turns every
/// texture coordinate upside down.
#[test]
fn fliptextures_turns_the_texture_over_unless_turned_off() {
    let flipped = read(PIECES, json!({}));
    let straight = read(PIECES, json!({ "fliptextures": false }));
    let uvs = |m: &Model| -> Vec<[f32; 2]> {
        piece(m, "branch-id").meshes[0]
            .vertices
            .iter()
            .map(|v| v.uv)
            .collect()
    };
    let (flipped, straight) = (uvs(&flipped), uvs(&straight));
    assert_eq!(flipped.len(), straight.len());
    assert!(
        straight.iter().any(|uv| uv[1] == 0.25),
        "the fixture's own v"
    );
    for (f, s) in flipped.iter().zip(&straight) {
        assert_eq!(f[0], s[0]);
        assert!((f[1] - (1.0 - s[1])).abs() < 0.0001, "{f:?} against {s:?}");
    }
}

/// `invertteamcolor` is read for the caller, which loads the texture, and is
/// true unless the file says otherwise.
#[test]
fn invertteamcolor_is_true_unless_turned_off() {
    assert!(read(PIECES, json!({})).invert_team_colour);
    assert!(!read(PIECES, json!({ "invertteamcolor": false })).invert_team_colour);
}
