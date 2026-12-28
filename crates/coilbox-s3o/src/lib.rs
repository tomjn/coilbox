//! Reader and writer for the Spring/Recoil `.s3o` model format.
//!
//! Field layout is taken from `rts/Rendering/Models/s3o.h` in RecoilEngine and
//! cross-checked against shipped models. `docs/internal/s3o-format.md` records the
//! conventions the engine relies on but does not state in the struct: vertex
//! positions are used verbatim with no axis negation, front faces wind
//! counter-clockwise, and a `Triangles` piece has a flat index list with no
//! end-of-primitive markers.
//!
//! Everything is little endian. The engine byte-swaps on big-endian hosts, so
//! files themselves are always little endian.

mod read;
mod write;

pub use read::{read, read_within, Error};
pub use write::{write, WriteError};

/// The bytes [`read`] lets one model hold. The most in the installed games is
/// 3,233,472 bytes, for Splinter Faction's `metalextractor_up3.s3o`.
pub const MAX_MODEL_BYTES: usize = 64 * 1024 * 1024;

/// Leading bytes of every `.s3o` file, including the terminating NUL.
pub const MAGIC: &[u8; 12] = b"Spring unit\0";

/// Only version the engine accepts.
pub const VERSION: i32 = 0;

pub const HEADER_SIZE: usize = 52;
pub const PIECE_SIZE: usize = 52;
pub const VERTEX_SIZE: usize = 32;

/// How a piece's index list is interpreted.
///
/// The engine converts strips and quads to triangles on load, so writing
/// `Triangles` is always safe and is what the builder emits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PrimitiveType {
    Triangles,
    TriangleStrip,
    Quads,
}

impl PrimitiveType {
    fn from_raw(raw: u32) -> Option<Self> {
        match raw {
            0 => Some(Self::Triangles),
            1 => Some(Self::TriangleStrip),
            2 => Some(Self::Quads),
            _ => None,
        }
    }

    fn to_raw(self) -> u32 {
        match self {
            Self::Triangles => 0,
            Self::TriangleStrip => 1,
            Self::Quads => 2,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Vertex {
    /// Position relative to the piece origin.
    pub pos: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
}

#[derive(Debug, Clone, PartialEq)]
pub struct Piece {
    /// Lower case by convention: unit scripts address pieces by this name.
    pub name: String,
    pub primitive_type: PrimitiveType,
    /// Translation from the parent piece. The format has no rotation or scale,
    /// so an exporter must bake those into `vertices`.
    pub offset: [f32; 3],
    /// Empty for a piece that only marks a point, such as a flare or aim point.
    pub vertices: Vec<Vertex>,
    /// Indices into this piece's own `vertices`.
    pub indices: Vec<u32>,
    pub children: Vec<Piece>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Model {
    /// Collision sphere radius. The engine computes its own when this is
    /// `<= 0.01`, which is a deliberate way to defer to it.
    pub radius: f32,
    /// Total height. Same `<= 0.01` rule as `radius`.
    pub height: f32,
    /// Offset from the origin, which sits on the ground plane, to the middle of
    /// the collision sphere.
    pub mid: [f32; 3],
    pub texture1: String,
    pub texture2: String,
    pub root: Piece,
}

impl Piece {
    /// Depth-first pre-order walk, the order pieces are written in.
    pub fn walk(&self) -> Vec<&Piece> {
        let mut out = Vec::new();
        let mut stack = vec![self];
        while let Some(piece) = stack.pop() {
            out.push(piece);
            for child in piece.children.iter().rev() {
                stack.push(child);
            }
        }
        out
    }

    /// This piece's index list as triangles, whichever primitive type it uses.
    ///
    /// The engine converts strips and quads on load, so anything that draws a
    /// shipped model has to do the same: 72 of the 124 third-party models
    /// checked are one or the other, and reading their index lists as triangles
    /// draws noise. An index past the end of `vertices` drops its whole
    /// primitive rather than the piece, which is what keeps one bad triangle in
    /// a shipped model from costing the piece it is in.
    pub fn triangles(&self) -> Vec<u32> {
        let valid = |i: &u32| (*i as usize) < self.vertices.len();
        match self.primitive_type {
            PrimitiveType::Triangles => self
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .filter(|t| t.iter().all(valid))
                .flatten()
                .copied()
                .collect(),
            PrimitiveType::Quads => self
                .indices
                .as_chunks::<4>()
                .0
                .iter()
                .filter(|q| q.iter().all(valid))
                .flat_map(|q| [q[0], q[1], q[2], q[0], q[2], q[3]])
                .collect(),
            PrimitiveType::TriangleStrip => {
                let mut out = Vec::new();
                for (i, w) in self.indices.windows(3).enumerate() {
                    // A strip turns a corner by repeating a vertex, which makes
                    // a triangle with no area. Dropping those is what stops the
                    // turn showing up as a spike.
                    if w[0] == w[1] || w[1] == w[2] || w[0] == w[2] {
                        continue;
                    }
                    if !w.iter().all(valid) {
                        continue;
                    }
                    // Every other triangle in a strip is wound the other way.
                    if i % 2 == 0 {
                        out.extend_from_slice(&[w[0], w[1], w[2]]);
                    } else {
                        out.extend_from_slice(&[w[0], w[2], w[1]]);
                    }
                }
                out
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn piece(primitive_type: PrimitiveType, vertices: usize, indices: &[u32]) -> Piece {
        Piece {
            name: "p".to_string(),
            primitive_type,
            offset: [0.0; 3],
            vertices: vec![
                Vertex {
                    pos: [0.0; 3],
                    normal: [0.0; 3],
                    uv: [0.0; 2],
                };
                vertices
            ],
            indices: indices.to_vec(),
            children: Vec::new(),
        }
    }

    #[test]
    fn triangles_pass_through_and_a_ragged_tail_is_dropped() {
        let p = piece(PrimitiveType::Triangles, 4, &[0, 1, 2, 3]);
        assert_eq!(p.triangles(), vec![0, 1, 2]);
    }

    #[test]
    fn a_quad_becomes_two_triangles_sharing_a_diagonal() {
        let p = piece(PrimitiveType::Quads, 4, &[0, 1, 2, 3]);
        assert_eq!(p.triangles(), vec![0, 1, 2, 0, 2, 3]);
    }

    #[test]
    fn a_strip_alternates_winding_and_drops_degenerate_turns() {
        let p = piece(PrimitiveType::TriangleStrip, 6, &[0, 1, 2, 3, 3, 4, 5]);
        assert_eq!(p.triangles(), vec![0, 1, 2, 1, 3, 2, 3, 4, 5]);
        // A strip that only ever turns a corner has no area anywhere in it.
        let flat = piece(PrimitiveType::TriangleStrip, 3, &[0, 1, 1, 2]);
        assert_eq!(flat.triangles(), Vec::<u32>::new());
    }

    /// The file is small, because the two pieces share their vertices.
    #[test]
    fn a_model_is_refused_when_its_pieces_hold_more_than_there_is_room_for() {
        let mut root = piece(PrimitiveType::Triangles, 3, &[0, 1, 2]);
        root.children = vec![piece(PrimitiveType::Triangles, 3, &[0, 1, 2])];
        let model = Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            texture1: String::new(),
            texture2: String::new(),
            root,
        };
        let mut bytes = write(&model).unwrap();
        let (vertices, second) = (HEADER_SIZE + 16, HEADER_SIZE + PIECE_SIZE + 16);
        bytes.copy_within(vertices..vertices + 4, second);
        // Each has a name of one letter.
        let held = 2 * (size_of::<Piece>() + 3 * VERTEX_SIZE + 3 * 4 + 1);
        let mut left = held + 5;
        assert_eq!(read_within(&bytes, &mut left).unwrap(), model);
        assert_eq!(left, 5);
        left = held - 1;
        assert_eq!(read_within(&bytes, &mut left), Err(Error::TooLarge));
    }

    /// The file of a model with this root.
    fn file_of(root: Piece) -> Vec<u8> {
        let model = Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            texture1: String::new(),
            texture2: String::new(),
            root,
        };
        write(&model).unwrap()
    }

    /// A file in which the root and its `children` have the one `name`.
    fn one_name(name: &[u8], children: usize) -> Vec<u8> {
        let mut root = piece(PrimitiveType::Triangles, 0, &[]);
        root.name = "x".repeat(name.len());
        root.children = vec![piece(PrimitiveType::Triangles, 0, &[]); children];
        let mut bytes = file_of(root);
        let first: [u8; 4] = bytes[HEADER_SIZE..HEADER_SIZE + 4].try_into().unwrap();
        for child in 1..=children {
            let at = HEADER_SIZE + child * PIECE_SIZE;
            bytes[at..at + 4].copy_from_slice(&first);
        }
        let at = u32::from_le_bytes(first) as usize;
        bytes[at..at + name.len()].copy_from_slice(name);
        bytes
    }

    #[test]
    fn a_long_name_that_many_pieces_share_is_counted_for_each() {
        let bytes = one_name(&[b'x'; 100_000], 10_000);
        assert!(bytes.len() < 1_000_000);
        let mut left = 64 * 1024 * 1024;
        assert_eq!(read_within(&bytes, &mut left), Err(Error::TooLarge));

        let few = one_name(&[b'x'; 1000], 3);
        let held = 4 * (size_of::<Piece>() + 1000);
        left = held;
        assert!(read_within(&few, &mut left).is_ok());
        left = held - 1;
        assert_eq!(read_within(&few, &mut left), Err(Error::TooLarge));
    }

    #[test]
    fn a_model_larger_than_a_unit_is_refused() {
        let grid = |vertices: usize| {
            let mut root = piece(PrimitiveType::Triangles, vertices, &[0, 1, 2]);
            root.name = String::new();
            file_of(root)
        };
        let most = (MAX_MODEL_BYTES - size_of::<Piece>() - 12) / VERTEX_SIZE;
        assert!(read(&grid(most)).is_ok());
        let error = read(&grid(most + 1)).unwrap_err();
        assert_eq!(error.to_string(), "the model is larger than a unit can be");
    }

    #[test]
    fn a_name_that_is_no_text_is_counted_as_long_as_it_becomes() {
        let bytes = one_name(&[b'a', 0xff, 0xfe, b'b'], 1);
        let mut left = 1000;
        let model = read_within(&bytes, &mut left).unwrap();
        assert_eq!(model.root.name.len(), 8);
        assert_eq!(left, 1000 - 2 * (size_of::<Piece>() + 8));
    }

    #[test]
    fn indices_are_counted_as_the_triangles_they_become() {
        for (kind, most) in [
            (PrimitiveType::Triangles, 12),
            (PrimitiveType::Quads, 18),
            (PrimitiveType::TriangleStrip, 36),
        ] {
            let root = piece(kind, 3, &[0, 1, 2, 0, 1, 2, 0, 1, 2, 0, 1, 2]);
            assert!(root.triangles().len() <= most);
            let mut left = 10_000;
            read_within(&file_of(root), &mut left).unwrap();
            let others = size_of::<Piece>() + 1 + 3 * VERTEX_SIZE;
            assert_eq!(10_000 - left, others + most * 4, "{kind:?}");
        }
    }

    /// Else one damaged model would leave nothing for the others.
    #[test]
    fn a_wrong_count_takes_no_more_than_the_file_has() {
        let mut bytes = file_of(piece(PrimitiveType::Triangles, 3, &[0, 1, 2]));
        let count = HEADER_SIZE + 12;
        bytes[count..count + 4].fill(255);
        let mut left = 10_000;
        let error = read_within(&bytes, &mut left).unwrap_err();
        assert!(matches!(error, Error::OutOfBounds { .. }), "{error}");
        assert!(left > 10_000 - size_of::<Piece>() - bytes.len());
    }

    #[test]
    fn an_index_past_the_end_drops_only_its_own_primitive() {
        let p = piece(PrimitiveType::Triangles, 3, &[0, 1, 2, 0, 1, 9]);
        assert_eq!(p.triangles(), vec![0, 1, 2]);
    }
}
