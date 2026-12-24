//! Folders for tests, which go when the test does.

use std::cell::RefCell;
use std::path::PathBuf;

use tempfile::TempDir;

thread_local! {
    static MADE: RefCell<Vec<TempDir>> = const { RefCell::new(Vec::new()) };
}

/// An empty folder whose name starts with `prefix`. Each test has a thread of its
/// own, and the folder is deleted as that ends, also when the test fails.
pub fn temp_dir(prefix: &str) -> PathBuf {
    let dir = tempfile::Builder::new().prefix(prefix).tempdir().unwrap();
    let path = dir.path().to_path_buf();
    MADE.with_borrow_mut(|made| made.push(dir));
    path
}
