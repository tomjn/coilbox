//! The crate's tests. They are here and not in `src/` because a unit test
//! compiles the library a second time, and this one is mostly generated types.
//! `test = false` in Cargo.toml stops cargo building that second copy.

mod merge_patch;
mod parse;
