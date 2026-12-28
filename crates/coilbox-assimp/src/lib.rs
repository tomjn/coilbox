//! Reader for the five model formats Spring/Recoil loads through Assimp:
//! `.dae`, `.obj`, `.3ds`, `.lwo` and `.blend`. [`read_from_disk`] reads two
//! more that the engine does not load, `.fbx` and `.stl`.
//!
//! Read only, like [`coilbox_3do`](https://docs.rs/coilbox-3do). The caller
//! passes bytes and an extension hint rather than a path, because a game's
//! models live inside a packed archive that only unitsync can open.
//!
//! The import flags mirror the engine's `ASS_POSTPROCESS_OPTIONS`
//! (`rts/Rendering/Models/AssParser.cpp`), so what comes back here is what the
//! engine draws. Where this deliberately differs from the engine, the reason is
//! written at the point it happens.
//!
//! # Transforms are baked
//!
//! A node in these formats carries a full transform, and a Spring piece carries
//! a position and nothing else. So each node's rotation and scale are applied to
//! its own vertices here, leaving every [`Piece::offset`] a plain translation.
//! Without that, a model whose pieces are rotated draws with every one of them
//! straight: 24 of flove's 27 models turned out to carry a rotation, so this is
//! the common case rather than an exotic one.

use asset_importer::material::Material;
use asset_importer::node::Node;
use asset_importer::postprocess::PostProcessSteps;
use asset_importer::{Importer, Matrix4x4, Scene, TextureType};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

mod disk;
mod metafile;
pub use disk::{check_fits_a_unit, read_from_disk, DISK_EXTENSIONS, MAX_UNIT_BYTES};
pub use metafile::Metafile;

/// The extensions the engine hands to Assimp, from `CheckAssimpWhitelist` in
/// `rts/Rendering/Models/IModelParser.cpp`. Assimp itself reads many more and
/// the engine refuses every one of them, so a game cannot ship an `.fbx` and
/// expect it to load. The two coilbox reads off disk are [`DISK_EXTENSIONS`].
pub const EXTENSIONS: [&str; 5] = ["3ds", "dae", "lwo", "obj", "blend"];

/// What `RemoveComponent` throws away, matching the engine's
/// `ASS_IMPORTER_OPTIONS`: animations, textures, lights, cameras and materials.
/// The values are `aiComponent_*` from Assimp's `config.h`, which are the same
/// in the 4.0.1 the engine vendors and the 6.0.5 we build against.
///
/// With the materials gone no texture name is left, in the engine or here, so
/// [`read_own`] keeps them.
const REMOVE_COMPONENTS: i32 = 0x40 | TEXTURES | 0x100 | 0x200 | MATERIALS;

/// The two of [`REMOVE_COMPONENTS`] that say what a model is painted with.
/// Textures are the pictures stored inside a file.
const TEXTURES: i32 = 0x80;
const MATERIALS: i32 = 0x800;

/// One drawable batch: an indexed triangle list sharing a single texture.
///
/// A node can carry several of these. Assimp splits a mesh per material, and
/// `SortByPrimitiveType` splits it again per primitive type, so a piece that
/// looks like one object in a modelling tool arrives here as several.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mesh {
    pub vertices: Vec<Vertex>,
    /// Indices into this mesh's own `vertices`, three per triangle.
    pub indices: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Vertex {
    /// Position relative to the piece origin.
    pub pos: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
}

/// One node of the model.
///
/// Every Assimp node becomes a piece, including the ones carrying no geometry,
/// because the engine does the same and unit scripts address pieces by name. A
/// piece with no meshes is a marker, such as an aim point.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Piece {
    pub name: String,
    /// Translation from the parent piece.
    ///
    /// Only a translation, because that is all a Spring piece can hold. The
    /// node's rotation and scale live in this piece's vertices instead, and the
    /// parent's are already applied to this offset.
    pub offset: [f32; 3],
    pub meshes: Vec<Mesh>,
    pub children: Vec<Piece>,
}

/// What reading had to change or leave behind.
///
/// Each of these is a difference between what these formats can hold and what a
/// Spring model can. They are counted rather than papered over, so whatever
/// opens the model can say what happened instead of the difference showing up
/// later as the reader having lost something.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct Notes {
    /// Nodes carrying a rotation or a scale, which a Spring piece cannot, so
    /// theirs was baked into their own vertices.
    pub transformed: usize,
    /// Faces dropped for not being triangles. After `Triangulate` and
    /// `SortByPrimitiveType` the only things left to drop are points and lines,
    /// which a Spring model has no way to hold.
    pub dropped_faces: usize,
    /// Distinct materials the file's meshes paint with. A Spring unit has one
    /// texture, so anything above one means only the first can be used.
    pub materials: usize,
    /// Different colour textures those materials name. Only [`read_own`] and
    /// [`read_from_disk`] count them.
    pub textures: usize,
    /// Pieces the metafile gave a parent that does not exist, or a chain of
    /// parents that never reaches the root. The engine logs these and leaves
    /// them out of the model, so they are left out here too.
    pub orphaned: usize,
    /// Pieces with geometry that says nothing about where a texture goes on it.
    pub unmapped: usize,
    /// Animations left behind. Only [`read_from_disk`] counts them.
    pub animations: usize,
    /// Pictures stored inside the file, which are not taken out. Only
    /// [`read_own`] and [`read_from_disk`] count them.
    pub embedded_textures: usize,
    /// Whether the file has several pieces at its top level, so its own scene
    /// node was kept as the root that holds them. Only [`read_from_disk`] says.
    pub invented_root: bool,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Model {
    /// Radius of the sphere around the whole model, measured from `mid`. None
    /// of these formats store one, so this is the engine's own figure: half the
    /// diagonal of the bounding box (`CalcDrawRadius` in `3DModel.hpp`).
    pub radius: f32,
    /// Height of the bounding box.
    pub height: f32,
    /// Middle of the bounding box, relative to the origin on the ground plane.
    pub mid: [f32; 3],
    /// The bounding box, as measured or as the metafile overrides it.
    pub mins: [f32; 3],
    pub maxs: [f32; 3],
    /// The file name of the colour texture the file's own materials name. Only
    /// [`read_own`] and [`read_from_disk`] give one, because the engine draws
    /// none of its formats with it.
    pub material_texture: Option<String>,
    /// Whether the engine inverts the alpha of `tex1` for this model, which is
    /// where the team colour mask is. From the metafile, true by default.
    pub invert_team_colour: bool,
    /// How many metres long the file says its unit is, if it is a `.dae` that
    /// says. The model is not scaled by it.
    pub unit: Option<f32>,
    pub notes: Notes,
    pub root: Piece,
}

/// Read a model from the bytes of an archive member, as the engine reads one
/// with no metafile beside it.
///
/// `hint` is the file extension without a dot, such as `dae`. Assimp uses it to
/// pick an importer when it cannot tell from the content alone.
#[expect(
    clippy::disallowed_methods,
    reason = "a caller of this is told the same"
)]
pub fn read(bytes: &[u8], hint: &str) -> Result<Model, String> {
    read_with(bytes, hint, &Metafile::default())
}

/// Read a model with the metafile beside it applied: its piece transforms and
/// parents, `s3ocompat`, `nodenamesfromids`, the bounds it overrides and
/// `fliptextures`. The texture names and `invertteamcolor` are left to the
/// caller, which is the one that loads textures.
pub fn read_with(bytes: &[u8], hint: &str, meta: &Metafile) -> Result<Model, String> {
    read_engine_format(bytes, hint, meta, false)
}

/// Read a model the game maker picked off disk as [`read_with`] does, and keep
/// what it says it is painted with. A game's own model is read without this,
/// because the engine drops the materials.
pub fn read_own(bytes: &[u8], hint: &str, meta: &Metafile) -> Result<Model, String> {
    read_engine_format(bytes, hint, meta, true)
}

fn read_engine_format(
    bytes: &[u8],
    hint: &str,
    meta: &Metafile,
    keep_materials: bool,
) -> Result<Model, String> {
    let removed = if keep_materials {
        REMOVE_COMPONENTS & !(MATERIALS | TEXTURES)
    } else {
        REMOVE_COMPONENTS
    };
    let mut owned;
    let bytes = if meta.node_names_from_ids {
        owned = bytes.to_vec();
        metafile::swap_node_ids_and_names(&mut owned);
        owned.as_slice()
    } else {
        bytes
    };
    let scene = Importer::new()
        .import_from_memory_with(bytes, Some(hint), |builder| {
            builder
                .with_post_process(import_flags())
                // The key is `AI_CONFIG_PP_RVC_FLAGS` from Assimp's `config.h`.
                .with_property_int("PP_RVC_FLAGS", removed)
                // A Collada file states the size of its own unit, and Assimp
                // multiplies the root node's transform by it. The engine keeps that
                // scale on the root piece alone: it never lets a parent's scale into
                // a child's offset, and it sizes a model from raw vertex bounds, so
                // the model stays in the units it was modelled in. This reader
                // composes transforms down the tree instead, so the same scale would
                // shrink every piece and every vertex. flove's models say
                // `meter="0.01875"`, which made a mushroom 1.7 elmos tall rather
                // than 90 and turned a walk cycle's four elmo bob into a leap over
                // its own head.
                .with_property_int("IMPORT_COLLADA_IGNORE_UNIT_SIZE", 1)
        })
        .map_err(|e| e.to_string())?;

    let root = scene
        .root_node()
        .ok_or_else(|| "the file parsed but holds no nodes".to_string())?;

    let mut notes = Notes {
        materials: distinct_materials(&scene),
        ..Notes::default()
    };
    let mut texture = None;
    if keep_materials {
        let textures = disk::colour_textures(&scene);
        notes.textures = disk::different(&textures);
        notes.embedded_textures = scene.num_textures();
        texture = textures.into_iter().next();
    }
    let mut flat = Vec::new();
    let mut done = HashSet::new();
    let mut by_name = HashMap::new();
    flatten(&root, None, meta, &mut flat, &mut done, &mut by_name);
    let children = hierarchy(&flat, &by_name, &mut notes);
    // Assimp's own root node carries the file's overall transform. The engine
    // treats that node as the model root rather than shifting the model by it,
    // so its offset stays where it is and every child stays relative to it.
    let draw = Draw {
        flat: &flat,
        children: &children,
        scene: &scene,
        flip_v: meta.flip_textures,
    };
    let piece = draw.piece(0, &IDENTITY, [0.0; 3], &mut notes);
    let unit = if hint.eq_ignore_ascii_case("dae") {
        metafile::collada_unit(bytes)
    } else {
        None
    };
    Ok(Model {
        unit,
        ..sized(piece, meta, notes, texture)
    })
}

/// The finished model, with the bounds the metafile gives or else measured.
fn sized(piece: Piece, meta: &Metafile, notes: Notes, material_texture: Option<String>) -> Model {
    // `CalculateModelProperties` in `ModelUtils.cpp`: `mins` and `maxs` replace
    // the measured box first, and the radius, height and middle are worked out
    // from whichever box won unless the file gives them too.
    let (measured_mins, measured_maxs) = bounds(&piece, [0.0; 3]);
    let mins = meta.mins.unwrap_or(measured_mins);
    let maxs = meta.maxs.unwrap_or(measured_maxs);
    let span = [maxs[0] - mins[0], maxs[1] - mins[1], maxs[2] - mins[2]];
    Model {
        radius: meta
            .radius
            .unwrap_or((span[0] * span[0] + span[1] * span[1] + span[2] * span[2]).sqrt() * 0.5),
        height: meta.height.unwrap_or(span[1]),
        mid: meta.midpos.unwrap_or([
            (maxs[0] + mins[0]) * 0.5,
            (maxs[1] + mins[1]) * 0.5,
            (maxs[2] + mins[2]) * 0.5,
        ]),
        mins,
        maxs,
        material_texture,
        invert_team_colour: meta.invert_team_colour,
        unit: None,
        notes,
        root: piece,
    }
}

/// How many materials the file's meshes paint with between them.
///
/// Counted off the meshes rather than off `scene.materials()`, because a file can
/// declare a material nothing uses and that is not a difference worth reporting.
fn distinct_materials(scene: &Scene) -> usize {
    let mut used: Vec<usize> = scene.meshes().map(|m| m.material_index()).collect();
    used.sort_unstable();
    used.dedup();
    used.len()
}

/// The engine's `ASS_POSTPROCESS_OPTIONS`, with two deliberate differences.
///
/// `ImproveCacheLocality` is left out because the engine leaves it out too,
/// where a comment records it tripping an assert in an older Assimp.
///
/// `SplitLargeMeshes` is left out because the engine bounds it with limits it
/// reads from the GPU at runtime (`GL_MAX_ELEMENTS_VERTICES`), and a headless
/// reader has no GPU to ask. Splitting exists to keep a single draw call within
/// what a driver accepts, which is a drawing concern rather than a reading one,
/// and picking a limit here would be inventing a number the engine never used.
fn import_flags() -> PostProcessSteps {
    PostProcessSteps::REMOVE_COMPONENT
        | PostProcessSteps::FIND_INVALID_DATA
        | PostProcessSteps::CALC_TANGENT_SPACE
        | PostProcessSteps::GEN_SMOOTH_NORMALS
        | PostProcessSteps::TRIANGULATE
        | PostProcessSteps::GEN_UV_COORDS
        | PostProcessSteps::SORT_BY_PTYPE
        | PostProcessSteps::JOIN_IDENTICAL_VERTICES
        | PostProcessSteps::LIMIT_BONE_WEIGHTS
}

/// A transform as Assimp stores it: row major, translation in the fourth column.
/// Kept in that layout rather than converted, so the field names in Assimp's own
/// documentation still describe it.
type Mat4 = [[f32; 4]; 4];

const IDENTITY: Mat4 = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
    [0.0, 0.0, 0.0, 1.0],
];

/// The 3x3 identity, row major, as [`linear_part`] returns one.
const IDENTITY_LINEAR: [f32; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// `asset-importer` hands a matrix over column major, so this transposes it.
fn mat4_of(m: &Matrix4x4) -> Mat4 {
    [
        [m.x_axis.x, m.y_axis.x, m.z_axis.x, m.w_axis.x],
        [m.x_axis.y, m.y_axis.y, m.z_axis.y, m.w_axis.y],
        [m.x_axis.z, m.y_axis.z, m.z_axis.z, m.w_axis.z],
        [m.x_axis.w, m.y_axis.w, m.z_axis.w, m.w_axis.w],
    ]
}

fn multiply(a: &Mat4, b: &Mat4) -> Mat4 {
    let mut out = [[0.0f32; 4]; 4];
    for (i, row) in out.iter_mut().enumerate() {
        for (j, cell) in row.iter_mut().enumerate() {
            *cell = (0..4).map(|k| a[i][k] * b[k][j]).sum();
        }
    }
    out
}

/// A transform's rotation and scale without its translation, row major.
fn linear_part(m: &Mat4) -> [f32; 9] {
    [
        m[0][0], m[0][1], m[0][2], m[1][0], m[1][1], m[1][2], m[2][0], m[2][1], m[2][2],
    ]
}

/// Row major, so the translation is the fourth column.
fn translation_part(m: &Mat4) -> [f32; 3] {
    [m[0][3], m[1][3], m[2][3]]
}

fn minus(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// Where a transform puts a point.
fn point(m: &Mat4, v: [f32; 3]) -> [f32; 3] {
    let turned = apply(&linear_part(m), v);
    let moved = translation_part(m);
    [0, 1, 2].map(|axis| turned[axis] + moved[axis])
}

fn apply(m: &[f32; 9], v: [f32; 3]) -> [f32; 3] {
    [
        m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
        m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
        m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
    ]
}

fn determinant(m: &[f32; 9]) -> f32 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6])
        + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// The matrix a normal goes through, up to its length: the inverse transpose of
/// the one a position goes through, because a non-uniform scale skews a normal
/// if the position's matrix is applied to it directly.
///
/// This is the cofactor matrix with the determinant's sign, which points a
/// normal the same way as the inverse transpose. Every caller normalises the
/// result, so nothing is divided by the determinant, which is tiny for an
/// ordinary small scale. Dividing by the largest number first keeps the products
/// in range at any scale. A node scaled flat to nothing has no inverse, and its
/// normals go through the matrix as they are rather than turning into infinities.
fn inverse_transpose(m: &[f32; 9]) -> [f32; 9] {
    let largest = m.iter().fold(0.0f32, |most, n| most.max(n.abs()));
    if largest == 0.0 {
        return *m;
    }
    let m = m.map(|n| n / largest);
    let det = determinant(&m);
    if det == 0.0 {
        return m;
    }
    let sign = det.signum();
    [
        (m[4] * m[8] - m[5] * m[7]) * sign,
        -(m[3] * m[8] - m[5] * m[6]) * sign,
        (m[3] * m[7] - m[4] * m[6]) * sign,
        -(m[1] * m[8] - m[2] * m[7]) * sign,
        (m[0] * m[8] - m[2] * m[6]) * sign,
        -(m[0] * m[7] - m[1] * m[6]) * sign,
        (m[1] * m[5] - m[2] * m[4]) * sign,
        -(m[0] * m[5] - m[2] * m[3]) * sign,
        (m[0] * m[4] - m[1] * m[3]) * sign,
    ]
}

fn normalise(v: [f32; 3]) -> [f32; 3] {
    let length = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if length > 0.0 {
        [v[0] / length, v[1] / length, v[2] / length]
    } else {
        v
    }
}

/// `flip_v` is the metafile's `fliptextures`. The engine turns the texture
/// itself upside down, and turning each coordinate over instead samples the
/// same pixel while leaving the texture shared with other models alone.
fn mesh_of(
    m: &asset_importer::mesh::Mesh,
    linear: &[f32; 9],
    flip_v: bool,
    notes: &mut Notes,
) -> Mesh {
    let uvs = m.texture_coords_raw(0);
    let normals = m.normals_raw();
    let normal_matrix = inverse_transpose(linear);
    // An untransformed node's vertices are copied rather than recomputed, so a
    // normal that is not quite unit length is left as the file wrote it instead
    // of being changed for no reason.
    let plain = *linear == IDENTITY_LINEAR;
    let vertices = m
        .vertices_raw()
        .iter()
        .enumerate()
        .map(|(i, v)| Vertex {
            pos: if plain {
                [v.x, v.y, v.z]
            } else {
                apply(linear, [v.x, v.y, v.z])
            },
            // `GenerateSmoothNormals` fills these in when the file has none, so
            // a missing normal here means the mesh had no vertex at all to
            // generate one from. Straight up matches the engine's own fallback.
            normal: {
                let n = normals
                    .get(i)
                    .map(|n| [n.x, n.y, n.z])
                    .unwrap_or([0.0, 1.0, 0.0]);
                if plain {
                    n
                } else {
                    normalise(apply(&normal_matrix, n))
                }
            },
            uv: {
                let [u, v] = uvs.get(i).map(|t| [t.x, t.y]).unwrap_or([0.0, 0.0]);
                [u, if flip_v { 1.0 - v } else { v }]
            },
        })
        .collect();
    // Faces that are not triangles are dropped rather than repaired, which is
    // what the engine does. `Triangulate` and `SortByPrimitiveType` mean the
    // only things left to drop are lines and points, and they are counted so
    // whatever opens the model can say that some of it was left out.
    notes.dropped_faces += m.faces().filter(|f| f.indices().len() != 3).count();
    // A mirroring transform turns every triangle inside out, so the winding is
    // reversed to match. Without it the piece draws back to front, and is lit
    // from inside.
    let mirrored = determinant(linear) < 0.0;
    let indices = m
        .faces()
        .filter(|f| f.indices().len() == 3)
        .flat_map(|f| {
            let i = f.indices();
            if mirrored {
                [i[0], i[2], i[1]]
            } else {
                [i[0], i[1], i[2]]
            }
        })
        .collect();
    Mesh { vertices, indices }
}

/// One node of the file, before the metafile has had its say on where it hangs.
struct Flat {
    /// The piece name, made unique the way the engine makes it.
    name: String,
    /// Where it sits relative to its parent, with the metafile applied.
    local: Mat4,
    meshes: Vec<usize>,
    /// The name of the piece it hangs from. `None` only for the root.
    parent: Option<String>,
    /// Set for an `.fbx` node, which can hold more than one transform.
    fbx: Option<disk::FbxNode>,
}

/// Where a node's parent is, for working out which piece it hangs from.
struct ParentNode<'a> {
    is_root: bool,
    /// The node's own name, not the piece name it was given, because that is
    /// what the engine looks up.
    raw_name: &'a str,
}

/// List every node in file order, each with its piece name, its transform and
/// the name of its parent, following `LoadPiece` in `AssParser.cpp`.
///
/// `done` and `by_name` are the engine's `pieceMap`, which a piece only joins
/// once everything under it has been read. That order decides which name a
/// duplicate gets, and which of two same-named pieces a parent name finds, so
/// it is kept rather than tidied.
fn flatten(
    node: &Node,
    parent: Option<ParentNode>,
    meta: &Metafile,
    flat: &mut Vec<Flat>,
    done: &mut HashSet<String>,
    by_name: &mut HashMap<String, usize>,
) {
    let index = flat.len();
    let raw_name = node.name();
    let name = piece_name(&raw_name, index == 0, done);

    let (table, nested) = meta.piece(&name);
    let table = table.unwrap_or(&Value::Null);
    // `SetPieceParentName`: a piece nested in another's table hangs from that
    // one, then a `parent` key decides, then the file's own tree.
    let parent_name = match &parent {
        None => None,
        Some(_) if nested.is_some() => nested,
        Some(_) if table.get("parent").is_some() => {
            Some(metafile::string_at(table, "parent").unwrap_or_default())
        }
        Some(p) if p.is_root => Some(flat[0].name.clone()),
        Some(p) => Some(p.raw_name.to_string()),
    };
    let s3o_turn = index == 0 && meta.s3o_compat;
    flat.push(Flat {
        name: name.clone(),
        local: piece_transform(&mat4_of(&node.transformation()), table, s3o_turn),
        meshes: node.mesh_indices().collect(),
        parent: parent_name,
        fbx: None,
    });

    for child in node.children() {
        let parent = ParentNode {
            is_root: index == 0,
            raw_name: &raw_name,
        };
        flatten(&child, Some(parent), meta, flat, done, by_name);
    }
    done.insert(name.clone());
    by_name.insert(name, index);
}

/// `SetPieceName`: a nameless root is `$$root$$` and any other nameless piece
/// `$$piece$$`, and a name already taken gets `00`, `01` and so on after it.
fn piece_name(raw: &str, is_root: bool, done: &HashSet<String>) -> String {
    if raw.is_empty() && is_root {
        return "$$root$$".to_string();
    }
    let base = if raw.is_empty() { "$$piece$$" } else { raw };
    if !done.contains(base) {
        return base.to_string();
    }
    (0..)
        .map(|i| format!("{base}{i:02}"))
        .find(|candidate| !done.contains(candidate))
        .expect("an unbounded range always finds a free name")
}

/// A node's transform with its piece table applied, as
/// `LoadPieceTransformations` builds it: the node's translation, rotation and
/// scale, each replaceable by the table.
///
/// The scale is uniform, taken from x, because an engine piece cannot hold any
/// other kind. The `rotate` angles turn the piece further rather than replacing
/// the node's own rotation, which is why they default to zero. `s3o_turn` is the
/// half turn about Y that `s3ocompat` puts on the root.
fn piece_transform(node: &Mat4, table: &Value, s3o_turn: bool) -> Mat4 {
    use metafile::{float3_at, float_at};
    let (translation, rotation, scale) = decompose(node);

    let scale = float3_at(table, "scale").unwrap_or(scale);
    let scale = float_at(table, "scalex").unwrap_or(scale[0]);

    let mut offset = float3_at(table, "offset").unwrap_or(translation);
    for (axis, key) in ["offsetx", "offsety", "offsetz"].iter().enumerate() {
        offset[axis] = float_at(table, key).unwrap_or(offset[axis]);
    }

    let mut angles = float3_at(table, "rotate").unwrap_or([0.0; 3]);
    for (axis, key) in ["rotatex", "rotatey", "rotatez"].iter().enumerate() {
        angles[axis] = float_at(table, key).unwrap_or(angles[axis]);
    }
    let angles = angles.map(f32::to_radians);

    let turn: [f32; 9] = if s3o_turn {
        // The quaternion (0, 1, 0, 0), a half turn about Y.
        [-1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, -1.0]
    } else {
        IDENTITY_LINEAR
    };
    let r = multiply3(&euler_rotation(angles), &multiply3(&turn, &rotation));
    [
        [r[0] * scale, r[1] * scale, r[2] * scale, offset[0]],
        [r[3] * scale, r[4] * scale, r[5] * scale, offset[1]],
        [r[6] * scale, r[7] * scale, r[8] * scale, offset[2]],
        [0.0, 0.0, 0.0, 1.0],
    ]
}

/// Assimp's `aiMatrix4x4::Decompose`: the translation, a rotation and a scale
/// per axis. A mirroring transform comes back with every scale negative and a
/// proper rotation, as Assimp hands it to the engine.
fn decompose(m: &Mat4) -> ([f32; 3], [f32; 9], [f32; 3]) {
    let translation = [m[0][3], m[1][3], m[2][3]];
    let columns = [0, 1, 2].map(|c| [m[0][c], m[1][c], m[2][c]]);
    let sign = if determinant(&linear_part(m)) < 0.0 {
        -1.0
    } else {
        1.0
    };
    let scale = columns.map(|c| sign * (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt());
    let mut rotation = [0.0f32; 9];
    for (c, column) in columns.iter().enumerate() {
        // A column scaled to nothing has no direction to keep.
        if scale[c] != 0.0 {
            for row in 0..3 {
                rotation[row * 3 + c] = column[row] / scale[c];
            }
        }
    }
    (translation, rotation, scale)
}

/// The rotation `CQuaternion::FromEulerYPR` makes from angles in radians, which
/// is what the engine's `FromEulerYPRNeg(-angles)` comes to. `x` is pitch, `y`
/// yaw and `z` roll, as `CMatrix44f::ANGLE_P`, `ANGLE_Y` and `ANGLE_R` index
/// them.
fn euler_rotation(angles: [f32; 3]) -> [f32; 9] {
    let (sp, cp) = (angles[0] * 0.5).sin_cos();
    let (sy, cy) = (angles[1] * 0.5).sin_cos();
    let (sr, cr) = (angles[2] * 0.5).sin_cos();
    let x = cr * cy * sp + cp * sr * sy;
    let y = cp * cr * sy - cy * sp * sr;
    let z = cp * cy * sr - cr * sp * sy;
    let w = cp * cr * cy + sp * sr * sy;
    [
        1.0 - 2.0 * (y * y + z * z),
        2.0 * (x * y - w * z),
        2.0 * (x * z + w * y),
        2.0 * (x * y + w * z),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z - w * x),
        2.0 * (x * z - w * y),
        2.0 * (y * z + w * x),
        1.0 - 2.0 * (x * x + y * y),
    ]
}

fn multiply3(a: &[f32; 9], b: &[f32; 9]) -> [f32; 9] {
    let mut out = [0.0f32; 9];
    for i in 0..3 {
        for j in 0..3 {
            out[i * 3 + j] = (0..3).map(|k| a[i * 3 + k] * b[k * 3 + j]).sum();
        }
    }
    out
}

/// Which pieces hang from which, after the metafile's parents, following
/// `BuildPieceHierarchy` in `AssParser.cpp`.
///
/// A piece whose parent name matches no piece is left out, as the engine leaves
/// it out, and so is anything hanging from it, or from a loop of parents that
/// never reaches the root. Children keep the order the file lists them in.
fn hierarchy(
    flat: &[Flat],
    by_name: &HashMap<String, usize>,
    notes: &mut Notes,
) -> Vec<Vec<usize>> {
    let mut children = vec![Vec::new(); flat.len()];
    let mut listed: Vec<usize> = by_name.values().copied().filter(|&i| i != 0).collect();
    listed.sort_unstable();
    for i in listed {
        let parent = match &flat[i].parent {
            Some(name) => by_name.get(name).copied(),
            None => Some(0),
        };
        if let Some(parent) = parent {
            children[parent].push(i);
        }
    }

    let mut reached = 0;
    let mut stack = vec![0];
    while let Some(i) = stack.pop() {
        reached += 1;
        stack.extend(&children[i]);
    }
    notes.orphaned = flat.len() - reached;
    children
}

/// What turning the flattened nodes into pieces needs to hand down the tree.
struct Draw<'a> {
    flat: &'a [Flat],
    children: &'a [Vec<usize>],
    scene: &'a Scene,
    flip_v: bool,
}

impl Draw<'_> {
    /// Build one piece and everything hanging from it.
    ///
    /// `parent_world` carries every transform above this piece, so the rotation
    /// and scale baked into a mesh here are the ones it is actually drawn with
    /// rather than only its own. A mesh named by two nodes is built twice for
    /// that reason, once per node, since each may sit under a different
    /// transform.
    fn piece(
        &self,
        index: usize,
        parent_world: &Mat4,
        parent_translation: [f32; 3],
        notes: &mut Notes,
    ) -> Piece {
        let flat = &self.flat[index];
        let world = multiply(parent_world, &flat.local);
        let mut translation = translation_part(&world);
        let mut linear = linear_part(&world);
        let mut shift = [0.0; 3];
        if let Some(fbx) = &flat.fbx {
            let drawn = multiply(&world, &fbx.geometry);
            translation = point(parent_world, fbx.origin);
            linear = linear_part(&drawn);
            shift = minus(translation_part(&drawn), translation);
        }
        if linear != IDENTITY_LINEAR {
            notes.transformed += 1;
        }

        // Built as statements rather than inside the struct below, so that the
        // meshes and then the children each take their turn with `notes`
        // instead of two closures reaching for it at once.
        let mut meshes = Vec::new();
        let mut unmapped = false;
        for &mesh in &flat.meshes {
            if let Some(mesh) = self.scene.mesh(mesh) {
                let mut built = mesh_of(&mesh, &linear, self.flip_v, notes);
                if shift != [0.0; 3] {
                    for v in &mut built.vertices {
                        v.pos = [0, 1, 2].map(|axis| v.pos[axis] + shift[axis]);
                    }
                }
                unmapped |= !built.indices.is_empty() && !mesh.has_texture_coords(0);
                meshes.push(built);
            }
        }
        notes.unmapped += usize::from(unmapped);
        let mut children = Vec::new();
        for &child in &self.children[index] {
            children.push(self.piece(child, &world, translation, notes));
        }

        Piece {
            name: flat.name.clone(),
            // Both translations are in model space, so their difference is
            // where this piece sits relative to its parent, with the parent's
            // own rotation already accounted for.
            offset: minus(translation, parent_translation),
            meshes,
            children,
        }
    }
}

/// Model space bounds, accumulating each piece's offset down the tree the way
/// `ModelUtils::CalculateModelDimensions` does.
fn bounds(piece: &Piece, parent: [f32; 3]) -> ([f32; 3], [f32; 3]) {
    let at = [
        parent[0] + piece.offset[0],
        parent[1] + piece.offset[1],
        parent[2] + piece.offset[2],
    ];
    let mut mins = [f32::MAX; 3];
    let mut maxs = [f32::MIN; 3];
    for mesh in &piece.meshes {
        for v in &mesh.vertices {
            for axis in 0..3 {
                mins[axis] = mins[axis].min(at[axis] + v.pos[axis]);
                maxs[axis] = maxs[axis].max(at[axis] + v.pos[axis]);
            }
        }
    }
    for child in &piece.children {
        let (cmin, cmax) = bounds(child, at);
        for axis in 0..3 {
            mins[axis] = mins[axis].min(cmin[axis]);
            maxs[axis] = maxs[axis].max(cmax[axis]);
        }
    }
    // A model with no geometry anywhere leaves the sentinels untouched, and
    // handing those out would make the radius a vast number.
    if mins[0] > maxs[0] {
        return ([0.0; 3], [0.0; 3]);
    }
    (mins, maxs)
}

/// The last texture a material names in one slot.
fn texture_in(material: &Material, slot: TextureType) -> Option<String> {
    let mut found = None;
    for p in material.properties() {
        if p.semantic() != Some(slot) || p.key_str() != "$tex.file" {
            continue;
        }
        if let Some(s) = p.string_ref() {
            let cleaned = clean_texture_path(&s.as_str());
            if !cleaned.is_empty() {
                found = Some(cleaned);
            }
        }
    }
    found
}

/// Blender writes a relative path as `//..`, which the engine strips before
/// looking the file up (`FindTexture` in `AssParser.cpp`).
fn clean_texture_path(raw: &str) -> String {
    raw.strip_prefix("//..").unwrap_or(raw).trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_relative_path_loses_blenders_marker() {
        assert_eq!(clean_texture_path("//../tex.png"), "/tex.png");
        assert_eq!(clean_texture_path("tex.png"), "tex.png");
    }

    /// The size of the scale says nothing about which way a normal leans
    /// (#6824).
    #[test]
    fn a_very_small_or_large_uneven_scale_turns_a_normal_as_an_ordinary_one_does() {
        let length: f32 = (0.25f32 + 1.0).sqrt();
        for size in [1e-12, 1e-6, 0.002, 1.0, 1e6, 1e12] {
            for x in [2.0f32, -2.0] {
                let scale = [x * size, 0.0, 0.0, 0.0, size, 0.0, 0.0, 0.0, x.abs() * size];
                let normal = normalise(apply(&inverse_transpose(&scale), [1.0, 1.0, 0.0]));
                let want = [x.signum() * 0.5 / length, 1.0 / length];
                assert!(
                    (normal[0] - want[0]).abs() < 1e-6 && (normal[1] - want[1]).abs() < 1e-6,
                    "at {size}, {x}: {normal:?}"
                );
            }
        }
    }

    /// The nine numbers sit in the matrix by row, so a turned one tells a
    /// normal's axes apart where a plain scale cannot.
    #[test]
    fn a_small_turned_scale_keeps_a_normal_square_to_its_face() {
        // A quarter turn about z after a stretch along x, at a thousandth.
        let m = [0.0, -0.001, 0.0, 0.004, 0.0, 0.0, 0.0, 0.0, 0.001];
        let along = apply(&m, [1.0, -1.0, 0.0]);
        let normal = normalise(apply(&inverse_transpose(&m), [1.0, 1.0, 0.0]));
        let dot: f32 = along.iter().zip(normal).map(|(a, b)| a * b).sum();
        assert!(dot.abs() < 1e-7, "{normal:?}");
    }

    #[test]
    fn a_flat_scale_leaves_a_normal_finite() {
        for flat in [[1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], [0.0; 9]] {
            let normal = normalise(apply(&inverse_transpose(&flat), [1.0, 1.0, 0.0]));
            assert!(normal.iter().all(|n| n.is_finite()));
        }
    }

    #[test]
    fn a_model_with_no_geometry_has_no_size_rather_than_a_vast_one() {
        let empty = Piece {
            name: "root".into(),
            offset: [0.0; 3],
            meshes: vec![],
            children: vec![],
        };
        assert_eq!(bounds(&empty, [0.0; 3]), ([0.0; 3], [0.0; 3]));
    }

    #[test]
    fn bounds_accumulate_a_childs_offset_onto_its_parents() {
        let child = Piece {
            name: "child".into(),
            offset: [10.0, 0.0, 0.0],
            meshes: vec![Mesh {
                vertices: vec![Vertex {
                    pos: [1.0, 2.0, 3.0],
                    normal: [0.0, 1.0, 0.0],
                    uv: [0.0, 0.0],
                }],
                indices: vec![],
            }],
            children: vec![],
        };
        let root = Piece {
            name: "root".into(),
            offset: [100.0, 0.0, 0.0],
            meshes: vec![],
            children: vec![child],
        };
        let (mins, maxs) = bounds(&root, [0.0; 3]);
        assert_eq!(mins, [111.0, 2.0, 3.0]);
        assert_eq!(maxs, [111.0, 2.0, 3.0]);
    }
}
