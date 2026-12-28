//! `--read-model`: one model file, read with Assimp for the unit builder (issue
//! #7310).
//!
//! The file comes from the user's disk and may be damaged, and Assimp may not
//! come back from it. So it is read in a process of its own that limits its own
//! memory, and coilbox stops it when it takes too long. The worker that stays
//! running is not used, because it would take the reads of games and maps down
//! with it.

use coilbox_assimp::{Metafile, Model, DISK_EXTENSIONS};
use coilbox_unitsync_worker::protocol::{
    self, ReadModel, ReadModelSummary, ReplyHead, MAX_MODEL_BYTES,
};
use std::io::Read;

/// The memory a read may map on top of what the process starts with.
///
/// The most that was measured is 1,299 MiB, for a text `.fbx` of 64 MiB, the
/// largest file coilbox opens. A `.3ds` of that size took 921 MiB, a `.dae`
/// 860, a binary `.stl` 508 and an `.obj` 348. Each was a grid of triangles,
/// read three times by a release build on an arm64 Mac. This is twice the most.
/// No `.lwo` or `.blend` of that size was tried.
const MEMORY_ALLOWANCE: u64 = 2600 * 1024 * 1024;

pub fn run() -> i32 {
    coilbox_proc::die_with_own_parent();
    coilbox_proc::limit_own_memory(MEMORY_ALLOWANCE);
    let Ok(token) = std::env::var(protocol::TOKEN_ENV) else {
        eprintln!(
            "{} needs {} set",
            protocol::READ_MODEL_FLAG,
            protocol::TOKEN_ENV
        );
        return 2;
    };
    let mut request = Vec::new();
    if let Err(e) = std::io::stdin().lock().read_to_end(&mut request) {
        eprintln!("could not read the request: {e}");
        return 2;
    }
    let request: ReadModel = match serde_json::from_slice(&request) {
        Ok(request) => request,
        Err(e) => {
            eprintln!("the request does not parse: {e}");
            return 2;
        }
    };
    let (code, frames) = match answer(&request) {
        Ok((summary, model)) => (0, vec![summary, model]),
        Err(e) => (1, vec![e.into_bytes()]),
    };
    let head = ReplyHead {
        id: 0,
        code,
        init: None,
        mount_ms: Vec::new(),
        progress: false,
    };
    let mut out = std::io::stdout().lock();
    for frame in frames {
        if let Err(e) = protocol::write_reply(&mut out, &token, &head, &frame) {
            eprintln!("could not write the answer: {e}");
            return 2;
        }
    }
    code
}

/// The summary as JSON, and the model as an `.s3o`.
fn answer(request: &ReadModel) -> Result<(Vec<u8>, Vec<u8>), String> {
    let model = read(request)?;
    coilbox_assimp::check_fits_a_unit(&model)?;
    let s3o = coilbox_s3o::write(&to_s3o(&model)).map_err(|e| e.to_string())?;
    if s3o.len() > MAX_MODEL_BYTES {
        return Err("the model is larger than a unit can be".to_string());
    }
    let summary = ReadModelSummary {
        texture: model.material_texture,
        unit: model.unit,
        notes: model.notes,
    };
    let summary = serde_json::to_vec(&summary).map_err(|e| e.to_string())?;
    Ok((summary, s3o))
}

#[expect(clippy::disallowed_methods, reason = "this is the worker")]
fn read(request: &ReadModel) -> Result<Model, String> {
    let bytes = std::fs::read(&request.path).map_err(|e| e.to_string())?;
    let format = request.format.as_str();
    if DISK_EXTENSIONS.contains(&format) {
        return coilbox_assimp::read_from_disk(&bytes, format);
    }
    let meta = Metafile::from_value(&request.metafile);
    if request.own {
        coilbox_assimp::read_own(&bytes, format, &meta)
    } else {
        coilbox_assimp::read_with(&bytes, format, &meta)
    }
}

/// Turn a model the Assimp reader produced into the `.s3o` shape the unit
/// builder's importer works in, naming no textures.
///
/// Close to a copy, because the reader already hands back triangles with a
/// normal and a coordinate per vertex, and a piece tree carrying only
/// translations. The one real difference is that a node may hold several meshes
/// where an `.s3o` piece holds one vertex list, so a piece's meshes are
/// concatenated and each one's indices are moved along by the vertices before
/// it.
fn to_s3o(model: &Model) -> coilbox_s3o::Model {
    coilbox_s3o::Model {
        radius: model.radius,
        height: model.height,
        mid: model.mid,
        texture1: String::new(),
        texture2: String::new(),
        root: piece(&model.root),
    }
}

fn piece(from: &coilbox_assimp::Piece) -> coilbox_s3o::Piece {
    let mut vertices: Vec<coilbox_s3o::Vertex> = Vec::new();
    let mut indices: Vec<u32> = Vec::new();
    for mesh in &from.meshes {
        let base = vertices.len() as u32;
        vertices.extend(mesh.vertices.iter().map(|v| coilbox_s3o::Vertex {
            pos: v.pos,
            normal: v.normal,
            uv: v.uv,
        }));
        indices.extend(mesh.indices.iter().map(|i| i + base));
    }
    coilbox_s3o::Piece {
        name: from.name.clone(),
        primitive_type: coilbox_s3o::PrimitiveType::Triangles,
        offset: from.offset,
        vertices,
        indices,
        children: from.children.iter().map(piece).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mesh(count: u32) -> coilbox_assimp::Mesh {
        coilbox_assimp::Mesh {
            vertices: (0..count)
                .map(|i| coilbox_assimp::Vertex {
                    pos: [i as f32, 0.0, 0.0],
                    normal: [0.0, 1.0, 0.0],
                    uv: [0.0, 0.0],
                })
                .collect(),
            indices: (0..count).collect(),
        }
    }

    /// The part most likely to go wrong: a second mesh's indices point into its
    /// own vertices, and after concatenating they have to point past the first
    /// mesh's.
    #[test]
    fn a_pieces_meshes_are_joined_with_their_indices_moved_along() {
        let from = coilbox_assimp::Piece {
            name: "base".into(),
            offset: [0.0; 3],
            meshes: vec![mesh(3), mesh(3)],
            children: vec![],
        };
        let out = piece(&from);
        assert_eq!(out.vertices.len(), 6);
        assert_eq!(out.indices, vec![0, 1, 2, 3, 4, 5]);
    }

    #[test]
    fn a_piece_tree_keeps_its_shape_and_offsets() {
        let from = coilbox_assimp::Piece {
            name: "trunk".into(),
            offset: [1.0, 2.0, 3.0],
            meshes: vec![],
            children: vec![coilbox_assimp::Piece {
                name: "branch".into(),
                offset: [4.0, 5.0, 6.0],
                meshes: vec![mesh(3)],
                children: vec![],
            }],
        };
        let out = piece(&from);
        assert_eq!(out.name, "trunk");
        assert_eq!(out.offset, [1.0, 2.0, 3.0]);
        assert_eq!(out.children.len(), 1);
        assert_eq!(out.children[0].name, "branch");
        assert_eq!(out.children[0].offset, [4.0, 5.0, 6.0]);
        assert_eq!(out.children[0].vertices.len(), 3);
    }

    #[test]
    fn a_dae_with_more_levels_than_a_unit_can_have_is_refused() {
        let nested = |levels: usize| {
            let open: String = (0..levels)
                .map(|i| format!(r#"<node id="n{i}" name="n{i}">"#))
                .collect();
            let close = "</node>".repeat(levels);
            include_str!("../../coilbox-assimp/tests/fixtures/cube.dae").replace(
                r##"<instance_geometry url="#box-mesh"/>"##,
                &format!(r##"<instance_geometry url="#box-mesh"/>{open}{close}"##),
            )
        };
        let file = std::env::temp_dir().join(format!("read-model-{}.dae", std::process::id()));
        let ask = |levels: usize| {
            std::fs::write(&file, nested(levels)).expect("write");
            answer(&ReadModel {
                path: file.clone(),
                format: "dae".to_string(),
                own: true,
                metafile: serde_json::Value::Null,
            })
        };
        let levels_in = |s3o: &[u8]| depth(&coilbox_s3o::read(s3o).expect("read").root);
        // The cube is itself some levels down.
        let above = levels_in(&ask(1).expect("a shallow model").1) - 1;
        assert_eq!(levels_in(&ask(64 - above).expect("the most").1), 64);
        let error = ask(65 - above).expect_err("one more");
        let _ = std::fs::remove_file(&file);
        assert!(error.contains("more levels of pieces"), "{error}");
    }

    fn depth(piece: &coilbox_s3o::Piece) -> usize {
        1 + piece.children.iter().map(depth).max().unwrap_or(0)
    }
}
