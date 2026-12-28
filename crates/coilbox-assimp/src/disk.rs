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

/// The most a model may hold.
#[derive(Clone, Copy)]
struct Most {
    /// Bytes its vertices and triangles take in an `.s3o`, counting a mesh once
    /// for each piece that draws it.
    bytes: usize,
    /// Pieces from the root to the deepest one, counting both.
    levels: usize,
}

/// The size of the largest `.s3o` coilbox opens.
pub const MAX_UNIT_BYTES: usize = 64 * 1024 * 1024;

/// An `.s3o` of the largest size coilbox opens, and as deep as
/// `coilbox_s3o::read` goes, so that a unit can be read back from its export.
const MOST: Most = Most {
    bytes: MAX_UNIT_BYTES,
    levels: 64,
};

const TOO_LARGE: &str = "the model is larger than a unit can be";
const TOO_DEEP: &str = "the model has more levels of pieces than a unit can have";
const NOT_FINITE: &str = "the model has a number in it that is not finite";

/// Bytes an `.s3o` takes for one vertex and for one triangle.
const VERTEX_BYTES: usize = 32;
const TRIANGLE_BYTES: usize = 12;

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
    read_within(bytes, hint, MOST)
}

fn read_within(bytes: &[u8], hint: &str, most: Most) -> Result<Model, String> {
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
    let textures = colour_textures(&scene);
    notes.textures = different(&textures);
    let mut tree = Tree::default();
    let above = if hint.eq_ignore_ascii_case("stl") {
        if root.name() != "<STL_BINARY>" && !ends_its_solid(bytes) {
            return Err("the file stops before the end of the model".to_string());
        }
        // One child for each solid, and none of them moved.
        let meshes = (0..scene.num_meshes()).collect();
        tree.add(STL_PIECE, IDENTITY, meshes, None, None);
        IDENTITY
    } else {
        // The scene's own node holds the file's unit and axes. It is no piece
        // of the model unless several pieces need something to hang from.
        let scene_node = in_centimetres(&mat4_of(&root.transformation()), &scene);
        let top: Vec<Node> = root.children().collect();
        if let ([only], 0) = (top.as_slice(), root.num_meshes()) {
            tree.add_fbx(only.clone(), None, most.levels)?;
            scene_node
        } else {
            notes.invented_root = top.len() > 1;
            let meshes = root.mesh_indices().collect();
            let index = tree.add(&root.name(), scene_node, meshes, None, None);
            for node in top {
                tree.add_fbx(node, Some(index), most.levels - 1)?;
            }
            IDENTITY
        }
    };
    if tree.bytes(&scene).is_none_or(|bytes| bytes > most.bytes) {
        return Err(TOO_LARGE.to_string());
    }
    let piece = tree.draw(&scene, &above, &mut notes);
    let model = sized(
        piece,
        &Metafile::default(),
        notes,
        textures.into_iter().next(),
    );
    if !is_finite(&model) {
        return Err(NOT_FINITE.to_string());
    }
    Ok(model)
}

/// Whether a model can be a unit: no larger than an `.s3o` coilbox opens, no
/// more levels of pieces, and every number an ordinary one.
///
/// # Errors
///
/// Which of the three it is.
pub fn check_fits_a_unit(model: &Model) -> Result<(), String> {
    check_within(model, MOST)
}

fn check_within(model: &Model, most: Most) -> Result<(), String> {
    let mut bytes = 0usize;
    let mut level = vec![&model.root];
    let mut levels = 0;
    while !level.is_empty() {
        levels += 1;
        if levels > most.levels {
            return Err(TOO_DEEP.to_string());
        }
        for mesh in level.iter().flat_map(|piece| &piece.meshes) {
            bytes += mesh.vertices.len() * VERTEX_BYTES;
            bytes += mesh.indices.len() / 3 * TRIANGLE_BYTES;
        }
        level = level.iter().flat_map(|piece| &piece.children).collect();
    }
    if bytes > most.bytes {
        return Err(TOO_LARGE.to_string());
    }
    if !is_finite(model) {
        return Err(NOT_FINITE.to_string());
    }
    Ok(())
}

/// Whether every number a unit is made from is an ordinary one. The size is
/// checked too, since it can overflow when nothing it is measured from does.
fn is_finite(model: &Model) -> bool {
    fn piece_is(piece: &Piece) -> bool {
        let ordinary = |numbers: &[f32]| numbers.iter().all(|n| n.is_finite());
        let mut vertices = piece.meshes.iter().flat_map(|mesh| &mesh.vertices);
        ordinary(&piece.offset)
            && vertices.all(|v| ordinary(&v.pos) && ordinary(&v.normal) && ordinary(&v.uv))
            && piece.children.iter().all(piece_is)
    }
    let mut size = [model.radius, model.height].into_iter().chain(model.mid);
    size.all(f32::is_finite) && piece_is(&model.root)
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
        .filter(|factor| factor.is_finite() && *factor > 0.0)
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
    /// Assimp wrote for it back into the one piece. `levels` is how many levels
    /// of pieces there is still room for.
    fn add_fbx(&mut self, node: Node, parent: Option<usize>, levels: usize) -> Result<(), String> {
        if levels == 0 {
            return Err(TOO_DEEP.to_string());
        }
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
            self.add_fbx(child, Some(index), levels - 1)?;
        }
        Ok(())
    }

    /// The bytes of the pieces' vertices and triangles in an `.s3o`, or `None`
    /// for more than can be counted.
    fn bytes(&self, scene: &Scene) -> Option<usize> {
        let meshes = self.flat.iter().flat_map(|piece| &piece.meshes);
        meshes
            .filter_map(|&index| scene.mesh(index))
            .try_fold(0usize, |total, mesh| {
                let vertices = mesh.num_vertices().checked_mul(VERTEX_BYTES)?;
                let triangles = mesh.num_faces().checked_mul(TRIANGLE_BYTES)?;
                total.checked_add(vertices)?.checked_add(triangles)
            })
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

/// The colour texture of each material a mesh paints with that has one, in
/// the materials' order, as file names. The first is the model's texture.
pub(crate) fn colour_textures(scene: &Scene) -> Vec<String> {
    let mut used: Vec<usize> = scene.meshes().map(|m| m.material_index()).collect();
    used.sort_unstable();
    used.dedup();
    used.into_iter()
        .filter_map(|index| scene.material(index))
        .filter_map(|material| {
            texture_in(&material, TextureType::Diffuse)
                .or_else(|| texture_in(&material, TextureType::BaseColor))
        })
        .filter_map(|path| file_name(&path))
        .collect()
}

/// How many different names a list holds.
pub(crate) fn different(names: &[String]) -> usize {
    names.iter().collect::<HashSet<_>>().len()
}

/// The file name of a texture's path, since what comes before it is a folder on
/// the machine that made the file. `None` for the names Assimp makes up in a
/// `.blend`: `*0` for a picture packed into the file, and `Procedural,num=0,...`
/// for a texture that is no picture.
fn file_name(path: &str) -> Option<String> {
    let packed = path
        .strip_prefix('*')
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if packed || path.starts_with("Procedural,num=") {
        return None;
    }
    let name = path.rsplit(['/', '\\']).next()?;
    (!name.is_empty()).then(|| name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const TANK: &str = include_str!("../tests/fixtures/tank.fbx");

    fn within(text: &str, most: Most) -> Result<Model, String> {
        read_within(text.as_bytes(), "fbx", most)
    }

    /// The tank with one line changed, which has to be there to change.
    fn tank_with(from: &str, to: &str) -> Result<Model, String> {
        assert!(TANK.contains(from), "{from}");
        within(&TANK.replace(from, to), MOST)
    }

    fn triangles(piece: &Piece) -> usize {
        let own: usize = piece.meshes.iter().map(|m| m.indices.len() / 3).sum();
        own + piece.children.iter().map(triangles).sum::<usize>()
    }

    fn vertices(piece: &Piece) -> usize {
        let own: usize = piece.meshes.iter().map(|m| m.vertices.len()).sum();
        own + piece.children.iter().map(vertices).sum::<usize>()
    }

    /// A `.blend` has Assimp make up a name for a picture packed into it, and
    /// for a texture that is worked out rather than painted.
    #[test]
    fn a_name_assimp_made_up_is_no_texture() {
        for made_up in ["*0", "*12", "Procedural,num=0,type=Clouds", "", "art/"] {
            assert_eq!(file_name(made_up), None, "{made_up}");
        }
        assert_eq!(file_name("a/*star.png").as_deref(), Some("*star.png"));
        assert_eq!(file_name(r"C:\art\skin.png").as_deref(), Some("skin.png"));
    }

    /// The turret draws the base's mesh as well as its own.
    #[test]
    fn a_mesh_two_pieces_draw_counts_twice_towards_the_size() {
        let base = "\tC: \"OO\",101,201\n";
        let own = "\tC: \"OO\",102,202\n";
        let text = TANK.replace(own, "\tC: \"OO\",101,202\n");
        assert!(text != TANK && text.contains(base));
        let model = within(&text, MOST).expect("both pieces draw it");
        assert_eq!(triangles(&model.root), 36);
        assert_eq!(triangles(&model.root.children[0]), 24);

        let bytes = vertices(&model.root) * 32 + 36 * 12;
        assert_eq!(within(&text, Most { bytes, ..MOST }), Ok(model));
        let bytes = bytes - 1;
        assert!(within(&text, Most { bytes, ..MOST }).is_err());
    }

    #[test]
    fn a_tree_deeper_than_a_unit_can_be_is_refused() {
        assert!(within(TANK, Most { levels: 4, ..MOST }).is_ok());
        assert!(within(TANK, Most { levels: 3, ..MOST }).is_err());

        // With two pieces at the top, the root that holds them is a level too.
        let text = TANK.replace("\tC: \"OO\",202,201\n", "\tC: \"OO\",202,0\n");
        assert!(within(&text, Most { levels: 4, ..MOST }).is_ok());
        assert!(within(&text, Most { levels: 3, ..MOST }).is_err());
    }

    #[test]
    fn a_number_that_is_not_finite_is_refused() {
        let turret_at = |x: &str| tank_with("\"A\",0,100,0", &format!("\"A\",{x},100,0"));
        // The second is finite, and the square of it is not.
        for x in ["1e39", "1e30"] {
            assert!(turret_at(x).is_err(), "{x}");
        }
        // Assimp passes over this one, and the turret keeps its parent's place.
        let model = turret_at("nan").expect("no such number is left");
        assert_eq!(model.root.children[0].offset, [0.0; 3]);
    }

    /// The tank has four levels of pieces and 36 triangles.
    #[test]
    fn a_model_already_read_is_held_to_the_same_limits() {
        let model = within(TANK, MOST).expect("read");
        let bytes = vertices(&model.root) * 32 + 36 * 12;
        let exactly = Most { bytes, levels: 4 };
        assert_eq!(check_within(&model, exactly), Ok(()));
        let smaller = Most {
            bytes: bytes - 1,
            ..exactly
        };
        assert_eq!(check_within(&model, smaller), Err(TOO_LARGE.to_string()));
        let shallower = Most {
            levels: 3,
            ..exactly
        };
        assert_eq!(check_within(&model, shallower), Err(TOO_DEEP.to_string()));

        let mut unfinished = model;
        unfinished.root.children[0].offset[1] = f32::NAN;
        assert_eq!(check_fits_a_unit(&unfinished), Err(NOT_FINITE.to_string()));
    }

    #[test]
    fn a_unit_that_is_no_length_counts_as_centimetres() {
        let line = r#""UnitScaleFactor", "double", "Number", "",1"#;
        for unit in ["-1", "nan", "inf"] {
            let to = line.replace(",1", &format!(",{unit}"));
            assert_eq!(tank_with(line, &to), within(TANK, MOST), "{unit}");
        }
    }

    /// A loose edge has no face to take a normal from.
    #[test]
    fn a_loose_edge_does_not_stop_a_model_from_opening() {
        let corners = "a: 1,5,7,-4,";
        let to = "a: 0,-2,1,5,7,-4,";
        let text = TANK
            .replacen(corners, to, 1)
            .replacen("PolygonVertexIndex: *24", "PolygonVertexIndex: *26", 1)
            .replacen(
                "UVIndex: *24 {\n\t\t\t\ta: ",
                "UVIndex: *26 {\n\t\t\t\ta: 0,1,",
                1,
            );
        let model = within(&text, MOST).expect("the faces are whole");
        assert_eq!(triangles(&model.root), 36);
        assert_eq!(model.notes.dropped_faces, 1);
    }
}
