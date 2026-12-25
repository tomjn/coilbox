//! How much memory a damaged file can ask for (issue #6679).
//!
//! What is measured is the largest request, and not whether it is granted: some systems
//! grant one that they could never fill, and on others the same request ends the app.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use coilbox_s3o::{read, write, Model, Piece, PrimitiveType};

struct Measured;

thread_local! {
    static LARGEST: Cell<usize> = const { Cell::new(0) };
}

fn note(size: usize) {
    LARGEST.set(LARGEST.get().max(size));
}

// SAFETY: every call goes to the system's allocator as it came.
unsafe impl GlobalAlloc for Measured {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        note(layout.size());
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, at: *mut u8, layout: Layout) {
        unsafe { System.dealloc(at, layout) }
    }

    unsafe fn realloc(&self, at: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        note(size);
        unsafe { System.realloc(at, layout, size) }
    }
}

#[global_allocator]
static MEMORY: Measured = Measured;

/// Where the root piece has each count, with its offset in the four bytes after it.
const CHILDREN: usize = 4;
const VERTICES: usize = 12;
const INDICES: usize = 28;

/// A model of one empty piece, and where that piece is in the file.
fn empty() -> (Vec<u8>, usize) {
    let bytes = write(&Model {
        radius: 1.0,
        height: 1.0,
        mid: [0.0; 3],
        texture1: "a.png".into(),
        texture2: String::new(),
        root: Piece {
            name: "base".into(),
            primitive_type: PrimitiveType::Triangles,
            offset: [0.0; 3],
            vertices: Vec::new(),
            indices: Vec::new(),
            children: Vec::new(),
        },
    })
    .expect("writes");
    let root = u32::from_le_bytes(std::array::from_fn(|i| bytes[36 + i]));
    (bytes, root as usize)
}

fn put(bytes: &mut [u8], at: usize, value: u32) {
    bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

#[test]
fn a_count_that_the_file_has_no_room_for_is_refused_without_the_memory_for_it() {
    for field in [CHILDREN, VERTICES, INDICES] {
        let (mut bytes, root) = empty();
        // Zeros to read, so that the count is what is wrong and not where it starts.
        let end = bytes.len() as u32;
        bytes.extend([0; 256]);
        put(&mut bytes, root + field, u32::MAX);
        put(&mut bytes, root + field + 4, end);
        LARGEST.set(0);
        let error = read(&bytes).expect_err("there is no room for so many");
        let largest = LARGEST.get();
        assert!(
            largest <= bytes.len() * 8,
            "{field}: asked for {largest} bytes, then {error}"
        );
    }
}

/// A piece takes twice its bytes in the file, and pieces can be 64 deep.
#[test]
fn children_get_memory_as_they_are_read() {
    let (mut bytes, root) = empty();
    let end = bytes.len() as u32;
    bytes.resize(64 * 1024, 0);
    put(&mut bytes, root + CHILDREN, 1000);
    put(&mut bytes, root + CHILDREN + 4, end);
    LARGEST.set(0);
    read(&bytes).expect_err("they all start at 0, where no piece is");
    let largest = LARGEST.get();
    assert!(largest <= 4096, "asked for {largest} bytes");
}

/// Some tools leave wrong offsets behind on empty pieces.
#[test]
fn a_wrong_offset_with_a_count_of_0_is_not_looked_at() {
    let (mut bytes, root) = empty();
    let before = read(&bytes).expect("reads");
    for field in [CHILDREN, VERTICES, INDICES] {
        put(&mut bytes, root + field + 4, u32::MAX);
    }
    assert_eq!(read(&bytes), Ok(before));
}
