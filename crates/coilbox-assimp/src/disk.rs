//! The two formats a game maker can open off disk that the engine cannot load:
//! `.fbx` and `.stl`.
//!
//! Nothing here follows the engine, because the engine has no rule for either.
//! There is no metafile, a scale may differ on each axis, and the file's own
//! tree says what hangs from what rather than the names of its parents.

use asset_importer::node::Node;
use asset_importer::postprocess::PostProcessSteps;
use asset_importer::{Importer, Scene, TextureType};
use std::collections::HashSet;

use crate::{
    distinct_materials, import_flags, mat4_of, multiply, piece_name, sized, texture_in,
    translation_part, Draw, Flat, Mat4, Metafile, Model, Notes, Piece, IDENTITY,
};

/// The extensions [`read_from_disk`] takes. No game can ship either, so these
/// stay out of [`EXTENSIONS`](crate::EXTENSIONS).
pub const DISK_EXTENSIONS: [&str; 2] = ["fbx", "stl"];

/// What the one piece of an `.stl` is called, since the file has no names.
const STL_PIECE: &str = "base";

/// What Assimp puts in the name of a node it made up. An `.fbx` model holds a
/// chain of transforms where Assimp's node holds one, so it writes the chain as
/// nodes of their own, such as `turret_$AssimpFbx$_RotationPivot`.
///
/// `IMPORT_FBX_PRESERVE_PIVOTS` would turn that off, but it multiplies the
/// geometric offset into the piece and moves everything hanging from it.
const HELPER: &str = "_$AssimpFbx$_";

/// The two transforms of an `.fbx` node that its [`Flat::local`] does not hold.
pub(crate) struct FbxNode {
    /// Applied to the node's own geometry and to nothing hanging from it.
    pub geometry: Mat4,
    /// The point the node turns about, in its parent's space.
    pub origin: [f32; 3],
}

/// Read a `.fbx` or `.stl` picked off disk, `hint` being which.
///
/// An `.fbx` comes back in centimetres with y up, whatever the file is in,
/// because the unit and axes it states are applied. An `.stl` states
/// neither and comes back as it is written, in one piece.
pub fn read_from_disk(bytes: &[u8], hint: &str) -> Result<Model, String> {
    let scene = Importer::new()
        .import_from_memory_with(bytes, Some(hint), |builder| {
            // Everything is kept, so that what is left behind can be counted
            // and every material can be asked for its texture.
            builder.with_post_process(import_flags() - PostProcessSteps::REMOVE_COMPONENT)
        })
        .map_err(|e| e.to_string())?;
    let root = scene
        .root_node()
        .ok_or_else(|| "the file parsed but holds no nodes".to_string())?;

    let mut notes = Notes {
        materials: distinct_materials(&scene),
        animations: scene.num_animations(),
        embedded_textures: scene.num_textures(),
        ..Notes::default()
    };
    let mut tree = Tree::default();
    let piece = if hint.eq_ignore_ascii_case("stl") {
        if root.name() != "<STL_BINARY>" && !ends_its_solid(bytes) {
            return Err("the file stops before the end of the model".to_string());
        }
        // One child for each solid, and none of them moved.
        let meshes = (0..scene.num_meshes()).collect();
        tree.add(STL_PIECE, IDENTITY, meshes, None, None);
        tree.draw(&scene, &IDENTITY, &mut notes)
    } else {
        // The scene's own node holds the file's unit and axes. It is no piece
        // of the model unless several pieces need something to hang from.
        let scene_node = in_centimetres(&mat4_of(&root.transformation()), &scene);
        let top: Vec<Node> = root.children().collect();
        if let ([only], 0) = (top.as_slice(), root.num_meshes()) {
            tree.add_fbx(only.clone(), None);
            tree.draw(&scene, &scene_node, &mut notes)
        } else {
            notes.invented_root = top.len() > 1;
            let meshes = root.mesh_indices().collect();
            let index = tree.add(&root.name(), scene_node, meshes, None, None);
            for node in top {
                tree.add_fbx(node, Some(index));
            }
            tree.draw(&scene, &IDENTITY, &mut notes)
        }
    };
    let texture = colour_texture(&scene);
    Ok(sized(piece, &Metafile::default(), notes, texture))
}

/// Whether a text `.stl` has its last line. Assimp opens one cut short between
/// two triangles as if it were whole.
fn ends_its_solid(bytes: &[u8]) -> bool {
    let bytes = bytes.trim_ascii_end();
    let line = bytes.rsplit(|b| matches!(b, b'\n' | b'\r')).next();
    line.is_some_and(|line| line.trim_ascii_start().starts_with(b"endsolid"))
}

/// The scene's own node, scaled to the centimetres in one of the file's units.
///
/// `correctRootTransform` in `FBXConverter.cpp` means to do this and does not:
/// it asks for the factor as a double and it is stored as a float. The scale
/// the node has is taken off first, so an Assimp that does it is not doubled.
fn in_centimetres(node: &Mat4, scene: &Scene) -> Mat4 {
    let factor = scene
        .metadata()
        .ok()
        .and_then(|data| data.get_f32("UnitScaleFactor"))
        .unwrap_or(1.0);
    let length = (node[0][0].powi(2) + node[1][0].powi(2) + node[2][0].powi(2)).sqrt();
    let mut out = *node;
    if length > 0.0 {
        for cell in out
            .iter_mut()
            .take(3)
            .flat_map(|row| row.iter_mut().take(3))
        {
            *cell *= factor / length;
        }
    }
    out
}

/// The pieces in file order, and which hang from each.
#[derive(Default)]
struct Tree {
    flat: Vec<Flat>,
    children: Vec<Vec<usize>>,
    names: HashSet<String>,
}

impl Tree {
    fn add(
        &mut self,
        name: &str,
        local: Mat4,
        meshes: Vec<usize>,
        fbx: Option<FbxNode>,
        parent: Option<usize>,
    ) -> usize {
        let index = self.flat.len();
        let name = piece_name(name, parent.is_none(), &self.names);
        self.names.insert(name.clone());
        self.flat.push(Flat {
            name,
            local,
            meshes,
            parent: None,
            fbx,
        });
        self.children.push(Vec::new());
        if let Some(parent) = parent {
            self.children[parent].push(index);
        }
        index
    }

    /// Add a model and everything hanging from it, folding the helper nodes
    /// Assimp wrote for it back into the one piece.
    fn add_fbx(&mut self, node: Node, parent: Option<usize>) {
        let mut node = node;
        let mut local = IDENTITY;
        let mut geometry = IDENTITY;
        let mut origin = [0.0f32; 3];
        while let (Some(part), Some(next)) = (helper(&node), only_child(&node)) {
            let transform = mat4_of(&node.transformation());
            if part.starts_with("Geometric") {
                geometry = multiply(&geometry, &transform);
            } else {
                local = multiply(&local, &transform);
            }
            // These three come first in the chain and none of them turns, so
            // they add up to where the pivot is.
            if matches!(
                part.as_str(),
                "Translation" | "RotationOffset" | "RotationPivot"
            ) {
                let by = translation_part(&transform);
                origin = [0, 1, 2].map(|axis| origin[axis] + by[axis]);
            }
            node = next;
        }
        // The identity after a chain, and the whole transform without one.
        let own = mat4_of(&node.transformation());
        local = multiply(&local, &own);
        let own = translation_part(&own);
        origin = [0, 1, 2].map(|axis| origin[axis] + own[axis]);

        let index = self.add(
            &node.name(),
            local,
            node.mesh_indices().collect(),
            Some(FbxNode { geometry, origin }),
            parent,
        );
        // Children hang from nodes that undo the geometric offset, which was
        // kept out of `local` and so has nothing to undo.
        let undoes = |part: String| part.starts_with("Geometric") && part.ends_with("Inverse");
        while let Some(next) = only_child(&node).filter(|next| helper(next).is_some_and(undoes)) {
            node = next;
        }
        for child in node.children() {
            self.add_fbx(child, Some(index));
        }
    }

    fn draw(&self, scene: &Scene, above: &Mat4, notes: &mut Notes) -> Piece {
        let draw = Draw {
            flat: &self.flat,
            children: &self.children,
            scene,
            // An `.fbx` counts v from the bottom of the picture, and a unit
            // counts it from the top.
            flip_v: true,
        };
        draw.piece(0, above, [0.0; 3], notes)
    }
}

/// Which transform a node Assimp made up holds, or `None` for a node of the
/// file's own.
fn helper(node: &Node) -> Option<String> {
    let name = node.name();
    let (_, part) = name.rsplit_once(HELPER)?;
    (node.num_meshes() == 0).then(|| part.to_string())
}

fn only_child(node: &Node) -> Option<Node> {
    (node.num_children() == 1).then(|| node.child(0)).flatten()
}

/// The colour texture of the first material a mesh paints with that has one,
/// as a file name. The path before it is a folder on the machine that made the
/// file.
fn colour_texture(scene: &Scene) -> Option<String> {
    let mut used: Vec<usize> = scene.meshes().map(|m| m.material_index()).collect();
    used.sort_unstable();
    used.dedup();
    used.into_iter()
        .filter_map(|index| scene.material(index))
        .find_map(|material| {
            texture_in(&material, TextureType::Diffuse)
                .or_else(|| texture_in(&material, TextureType::BaseColor))
        })
        .and_then(|path| path.rsplit(['/', '\\']).next().map(str::to_string))
        .filter(|name| !name.is_empty())
}
