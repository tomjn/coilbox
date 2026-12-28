//! `--read-model` against the real binary (issue #7310): what comes back over
//! its pipe is the model Assimp reads, with no engine and no content folder.

// The direct reads the worker's answers are compared with.
#![allow(clippy::disallowed_methods)]

use coilbox_assimp::{Metafile, Model, Piece, DISK_EXTENSIONS};
use coilbox_unitsync_worker::protocol::{self, ReadModel, ReadModelSummary, MAX_MODEL_BYTES};
use serde_json::{json, Value};
use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const TOKEN: &str = "a-token-for-the-read-model-tests";

/// The frames the worker answers with, and its exit code.
fn ask(request: &ReadModel) -> (Vec<(i32, Vec<u8>)>, Option<i32>) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_coilbox-unitsync-worker"))
        .arg(protocol::READ_MODEL_FLAG)
        .env(protocol::TOKEN_ENV, TOKEN)
        .env_remove("SPRING_DATADIR")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("start the worker");
    let request = serde_json::to_vec(request).expect("json");
    let mut stdin = child.stdin.take().expect("stdin");
    stdin.write_all(&request).expect("send the request");
    drop(stdin);
    let output = child.wait_with_output().expect("the worker ends");
    let mut printed = Cursor::new(output.stdout);
    let mut frames = Vec::new();
    while let Some((head, payload)) =
        protocol::read_reply_within(&mut printed, TOKEN, MAX_MODEL_BYTES).expect("whole frames")
    {
        frames.push((head.code, payload));
    }
    (frames, output.status.code())
}

fn request(path: &Path, own: bool, metafile: Value) -> ReadModel {
    let format = path.extension().expect("an extension").to_string_lossy();
    ReadModel {
        path: path.to_path_buf(),
        format: format.into_owned(),
        own,
        metafile,
    }
}

fn answer(request: &ReadModel) -> (ReadModelSummary, coilbox_s3o::Model) {
    let (frames, code) = ask(request);
    let [(0, summary), (0, model)] = frames.as_slice() else {
        panic!("not a summary and a model: {frames:?}");
    };
    assert_eq!(code, Some(0));
    (
        serde_json::from_slice(summary).expect("a summary"),
        coilbox_s3o::read(model).expect("an .s3o"),
    )
}

/// The worker's answer to `request` is the model as `direct` has it.
fn assert_same(request: &ReadModel, direct: &Model) {
    let what = request.path.display();
    let (summary, model) = answer(request);
    let want = ReadModelSummary {
        texture: direct.material_texture.clone(),
        unit: direct.unit,
        notes: direct.notes,
    };
    assert_eq!(summary, want, "{what}");
    assert_eq!(
        (model.radius, model.height, model.mid),
        (direct.radius, direct.height, direct.mid),
        "{what}"
    );
    assert_piece(&model.root, &direct.root);
}

fn assert_piece(got: &coilbox_s3o::Piece, want: &Piece) {
    assert_eq!((&got.name, got.offset), (&want.name, want.offset));
    let vertices: Vec<_> = got
        .vertices
        .iter()
        .map(|v| (v.pos, v.normal, v.uv))
        .collect();
    let wanted = want.meshes.iter().flat_map(|mesh| &mesh.vertices);
    let wanted: Vec<_> = wanted.map(|v| (v.pos, v.normal, v.uv)).collect();
    assert_eq!(vertices, wanted, "{}", want.name);
    // Each mesh's indices, which start again at 0, follow the ones before it.
    let mut base = 0;
    let mut indices = Vec::new();
    for mesh in &want.meshes {
        indices.extend(mesh.indices.iter().map(|i| i + base));
        base += mesh.vertices.len() as u32;
    }
    assert_eq!(got.indices, indices, "{}", want.name);
    assert_eq!(got.children.len(), want.children.len(), "{}", want.name);
    for (got, want) in got.children.iter().zip(&want.children) {
        assert_piece(got, want);
    }
}

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../coilbox-assimp/tests/fixtures")
}

#[test]
fn every_model_is_the_one_a_direct_read_gives() {
    let mut read = 0;
    for entry in std::fs::read_dir(fixtures()).expect("the fixtures") {
        let path = entry.expect("a fixture").path();
        let bytes = std::fs::read(&path).expect("read");
        let format = path.extension().expect("an extension").to_string_lossy();
        let meta = Metafile::default();
        if DISK_EXTENSIONS.contains(&&*format) {
            let direct = coilbox_assimp::read_from_disk(&bytes, &format).expect("read");
            assert_same(&request(&path, false, Value::Null), &direct);
        } else if coilbox_assimp::EXTENSIONS.contains(&&*format) {
            let direct = coilbox_assimp::read_with(&bytes, &format, &meta).expect("read");
            assert_same(&request(&path, false, Value::Null), &direct);
            let direct = coilbox_assimp::read_own(&bytes, &format, &meta).expect("read");
            assert_same(&request(&path, true, Value::Null), &direct);
        } else {
            continue;
        }
        read += 1;
    }
    assert_eq!(read, 7, "the four .dae, the .fbx and the two .stl");
}

#[test]
fn the_lua_file_beside_a_model_is_applied() {
    let path = fixtures().join("pieces.dae");
    let bytes = std::fs::read(&path).expect("read");
    let plain = answer(&request(&path, false, Value::Null)).1;
    let name = plain.root.children[0].name.clone();
    let table = json!({
        "Radius": 12.5,
        "pieces": { name: { "offset": [1.0, 2.0, 3.0], "rotatey": 30.0 } },
    });
    let direct = coilbox_assimp::read_with(&bytes, "dae", &Metafile::from_value(&table));
    let request = request(&path, false, table);
    assert_same(&request, &direct.expect("read"));
    let moved = answer(&request).1;
    assert_eq!(moved.radius, 12.5);
    assert_ne!(moved.root.children[0], plain.root.children[0]);
}

#[test]
fn only_a_file_of_the_game_makers_own_keeps_what_its_material_names() {
    let text = std::fs::read_to_string(fixtures().join("cube.dae")).expect("read");
    let library = r##"<library_images><image id="image"><init_from>art/skin.png</init_from></image></library_images>
<library_effects><effect id="effect"><profile_COMMON>
<newparam sid="surface"><surface type="2D"><init_from>image</init_from></surface></newparam>
<newparam sid="sampler"><sampler2D><source>surface</source></sampler2D></newparam>
<technique sid="common"><lambert><diffuse><texture texture="sampler" texcoord="UV"/></diffuse></lambert></technique>
</profile_COMMON></effect></library_effects>
<library_materials><material id="material"><instance_effect url="#effect"/></material></library_materials>
<library_geometries>"##;
    let text = text
        .replace("<library_geometries>", library)
        .replace("<triangles ", r#"<triangles material="paint" "#)
        .replace(
            r##"<instance_geometry url="#box-mesh"/>"##,
            r##"<instance_geometry url="#box-mesh"><bind_material><technique_common><instance_material symbol="paint" target="#material"/></technique_common></bind_material></instance_geometry>"##,
        );
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join("painted.dae");
    std::fs::write(&path, text).expect("write");
    let own = answer(&request(&path, true, Value::Null)).0;
    assert_eq!(own.texture.as_deref(), Some("skin.png"));
    let games = answer(&request(&path, false, Value::Null)).0;
    assert_eq!(games.texture, None);
}

#[test]
fn a_file_that_cannot_be_read_is_answered_with_the_reason() {
    let photo = Path::new(env!("CARGO_TARGET_TMPDIR")).join("photo.dae");
    std::fs::copy(fixtures().join("corners.png"), &photo).expect("copy");
    for path in [photo, fixtures().join("gone.dae")] {
        let (frames, code) = ask(&request(&path, true, Value::Null));
        let [(1, reason)] = frames.as_slice() else {
            panic!("not one error: {frames:?}");
        };
        assert!(!reason.is_empty());
        assert_eq!(code, Some(1));
    }
}
