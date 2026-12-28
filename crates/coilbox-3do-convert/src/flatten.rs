//! A `.3do` as the triangle batches the app's viewers draw, which unlike
//! [`crate::to_s3o`] needs no sheet: each batch keeps the tile name its faces
//! gave.

use std::collections::{BTreeMap, HashSet};

use crate::{corner_uv, palette_tile_name};

/// An indexed triangle list whose corners all sample one texture.
#[derive(Debug)]
pub struct Batch {
    /// The name the faces give, or `None` for a palette entry nothing resolved.
    pub texture: Option<String>,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub indices: Vec<u32>,
}

#[derive(Debug)]
pub struct FlatPiece {
    pub name: String,
    pub offset: [f32; 3],
    pub batches: Vec<Batch>,
    pub children: Vec<FlatPiece>,
}

#[derive(Debug)]
pub struct Flat {
    pub root: FlatPiece,
    /// Every texture the batches name, in the order first used, with its colour
    /// when it is a palette entry rather than a file.
    pub textures: Vec<(String, Option<[u8; 3]>)>,
    /// Faces whose palette entry `palette` did not resolve.
    pub palette_faces: u32,
}

/// Flatten `model`. A face names its own texture and has no UV, so a piece
/// becomes one batch per distinct texture, and each face's corners are expanded
/// rather than shared: two faces meeting at a corner have different normals for
/// it, and under different textures they cannot share a vertex at all.
pub fn flatten(model: &coilbox_3do::Model, palette: Option<&coilbox_3do::Palette>) -> Flat {
    let mut textures = Vec::new();
    let mut held = HashSet::new();
    let mut palette_faces = 0;
    let root = piece(
        &model.root,
        palette,
        &mut textures,
        &mut held,
        &mut palette_faces,
    );
    Flat {
        root,
        textures,
        palette_faces,
    }
}

fn piece(
    from: &coilbox_3do::Piece,
    palette: Option<&coilbox_3do::Palette>,
    textures: &mut Vec<(String, Option<[u8; 3]>)>,
    held: &mut HashSet<String>,
    palette_faces: &mut u32,
) -> FlatPiece {
    // Ordered so a piece's batches come out in a stable order, and so the
    // untextured batch (the `None` key) is always first.
    let mut batches: BTreeMap<Option<String>, Batch> = BTreeMap::new();

    for prim in &from.primitives {
        let named = match &prim.texture {
            // Any name, empty included, resolves against `unittextures/tatex/`
            // the same way: the engine's `S3DOPiece::GetTexture`
            // (`rts/Rendering/Models/3DOParser.cpp`) appends `00` to whatever
            // the file gives and an empty name is not in `teamtex.txt` either,
            // so it becomes `"00"` and looks up real artwork rather than
            // drawing plain (issue #2610).
            coilbox_3do::Texture::Name(name) => Some((name.clone(), None)),
            // A palette entry that resolves gets its own synthetic name, one
            // per entry the model actually uses, so it draws in its real
            // colour rather than the plain grey an unresolved face falls back
            // to.
            coilbox_3do::Texture::Palette(entry) => usize::try_from(*entry)
                .ok()
                .and_then(|i| palette?.get(i).copied())
                .map(|rgb| (palette_tile_name(*entry), Some(rgb))),
        };
        let key = match named {
            Some((name, colour)) => {
                if !held.contains(&name) {
                    held.insert(name.clone());
                    textures.push((name.clone(), colour));
                }
                Some(name)
            }
            None => {
                *palette_faces += 1;
                None
            }
        };
        let batch = batches.entry(key.clone()).or_insert_with(|| Batch {
            texture: key,
            positions: Vec::new(),
            normals: Vec::new(),
            uvs: Vec::new(),
            indices: Vec::new(),
        });
        let base = (batch.positions.len() / 3) as u32;
        for (corner, &vi) in prim.indices.iter().enumerate() {
            let pos = from.vertices[vi as usize];
            let normal = prim
                .vertex_normals
                .get(corner)
                .copied()
                .unwrap_or(prim.normal);
            batch.positions.extend_from_slice(&pos);
            batch.normals.extend_from_slice(&normal);
            // A `.3do` face is stretched over the whole of its texture, so its
            // corners take the corners of the texture rather than a stored UV.
            batch
                .uvs
                .extend_from_slice(&corner_uv(corner, prim.indices.len()));
        }
        // A face of any corner count is a fan around its first corner. The
        // reader has already dropped everything with fewer than three.
        //
        // Wound backwards, because the engine derives a `.3do` face normal as
        // the negative of the usual right-handed cross product. Winding the fan
        // forwards would make the side the normals point at the back face, and
        // every lit face would come out dark.
        for i in 1..prim.indices.len().saturating_sub(1) {
            batch
                .indices
                .extend_from_slice(&[base, base + i as u32 + 1, base + i as u32]);
        }
    }

    FlatPiece {
        name: from.name.clone(),
        offset: from.offset,
        batches: batches.into_values().collect(),
        children: from
            .children
            .iter()
            .map(|c| piece(c, palette, textures, held, palette_faces))
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_palette_entry_outside_the_table_or_with_no_table_is_counted() {
        let face = |entry| coilbox_3do::Primitive {
            indices: vec![0, 1, 2],
            texture: coilbox_3do::Texture::Palette(entry),
            normal: [0.0, 1.0, 0.0],
            vertex_normals: Vec::new(),
        };
        let model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: coilbox_3do::Piece {
                name: "body".into(),
                offset: [0.0; 3],
                vertices: vec![[0.0; 3]; 3],
                primitives: vec![face(-1), face(3), face(256)],
                children: Vec::new(),
            },
        };
        let mut palette = [[0u8; 3]; 256];
        palette[3] = [10, 20, 30];

        let flat = flatten(&model, Some(&palette));
        assert_eq!(flat.palette_faces, 2);
        assert_eq!(flat.textures, [(palette_tile_name(3), Some([10, 20, 30]))]);
        assert_eq!(flatten(&model, None).palette_faces, 3);
    }
}
