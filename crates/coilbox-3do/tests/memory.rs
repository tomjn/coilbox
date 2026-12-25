//! How much memory a damaged file can ask for (issue #6679).
//!
//! What is measured is the largest request, and not whether it is granted: some systems
//! grant one that they could never fill, and on others the same request ends the app.

use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

use coilbox_3do::{read, OBJECT_SIZE, PRIMITIVE_SIZE};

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

/// Where an object has each count, with its offset 32 bytes on.
const VERTICES: usize = 4;
const PRIMITIVES: usize = 8;

fn put(bytes: &mut [u8], at: usize, value: i32) {
    bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

/// One object with no faces and an empty name, and zeros after it.
fn empty() -> Vec<u8> {
    let mut bytes = vec![0; OBJECT_SIZE + 256];
    put(&mut bytes, 0, 1);
    put(&mut bytes, 12, -1);
    put(&mut bytes, 28, OBJECT_SIZE as i32);
    bytes
}

fn is_refused_for_little(bytes: &[u8], what: &str) {
    LARGEST.set(0);
    let error = read(bytes).expect_err("there is no room for so many");
    let largest = LARGEST.get();
    assert!(
        largest <= bytes.len() * 16,
        "{what}: asked for {largest} bytes, then {error}"
    );
}

#[test]
fn a_count_that_the_file_has_no_room_for_is_refused_without_the_memory_for_it() {
    for field in [VERTICES, PRIMITIVES] {
        let mut bytes = empty();
        put(&mut bytes, field, i32::MAX);
        put(&mut bytes, field + 32, OBJECT_SIZE as i32);
        is_refused_for_little(&bytes, &format!("count at {field}"));
    }
    // One face on one vertex, with as many corners as a count can name.
    let mut bytes = empty();
    let face = OBJECT_SIZE + 12;
    for (field, at) in [(VERTICES, OBJECT_SIZE), (PRIMITIVES, face)] {
        put(&mut bytes, field, 1);
        put(&mut bytes, field + 32, at as i32);
    }
    put(&mut bytes, face + 4, i32::MAX);
    put(&mut bytes, face + 12, (face + PRIMITIVE_SIZE) as i32);
    is_refused_for_little(&bytes, "corners");
}

/// Some tools leave wrong offsets behind on empty pieces.
#[test]
fn a_wrong_offset_with_a_count_of_0_is_not_looked_at() {
    let mut bytes = empty();
    let before = read(&bytes).expect("reads");
    put(&mut bytes, VERTICES + 32, i32::MAX);
    put(&mut bytes, PRIMITIVES + 32, i32::MAX);
    assert_eq!(read(&bytes), Ok(before));
}
