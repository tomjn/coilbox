//! Finding the real relay agent, for the tests that start one.

use std::path::PathBuf;

/// The relay agent built alongside this test.
///
/// `CARGO_BIN_EXE_` only names binaries in the package being tested, and this
/// is the package holding coilbox's end of the channel rather than the one
/// holding the sidecar. Binaries are in `target/<profile>`, and test binaries
/// in a folder below it: `deps` up to cargo 1.99, and
/// `build/<package>/<hash>/out` from 1.100.
pub fn agent_binary() -> PathBuf {
    let exe = std::env::current_exe().expect("a test binary knows where it is");
    let name = format!("coilbox-relay-agent{}", std::env::consts::EXE_SUFFIX);
    exe.ancestors()
        .map(|dir| dir.join(&name))
        .find(|path| path.is_file())
        .unwrap_or_else(|| {
            panic!(
                "no relay agent in a folder above {}. Build it first with `cargo build -p coilbox-relay-agent`",
                exe.display()
            )
        })
}
