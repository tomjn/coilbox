/// The trees of `lua/rewind-player/` that go into the playback game, relative to
/// it. The tests and the README beside them stay out.
const PLAYER_TREES: &[&str] = &["luarules", "luaui"];

/// Every `.lua` file under `dir`, as a path relative to `root` with forward
/// slashes, collected in `found`.
fn collect_lua(root: &std::path::Path, dir: &std::path::Path, found: &mut Vec<String>) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_lua(root, &path, found);
        } else if path.extension().is_some_and(|ext| ext == "lua") {
            let rel = path.strip_prefix(root).expect("under the root");
            found.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Write `$OUT_DIR/rewind_player_files.rs`, a list of every file the playback
/// game carries and its contents, read from `lua/rewind-player/` (issue #3793).
/// A gadget or widget added there is picked up by the next build, so the Rust
/// side never lists them.
fn embed_rewind_player() {
    let root = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("manifest dir"))
        .join("../../lua/rewind-player");
    let root = root.canonicalize().expect("lua/rewind-player is there");
    let mut found = Vec::new();
    for tree in PLAYER_TREES {
        collect_lua(&root, &root.join(tree), &mut found);
    }
    found.sort();
    let mut out = String::from("pub const REWIND_PLAYER_FILES: &[(&str, &str)] = &[\n");
    for rel in &found {
        out.push_str(&format!(
            "    ({rel:?}, include_str!({:?})),\n",
            root.join(rel).to_string_lossy()
        ));
    }
    out.push_str("];\n");
    let dest = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("out dir"))
        .join("rewind_player_files.rs");
    std::fs::write(&dest, out).expect("write the list of player files");
}

/// Write `$OUT_DIR/rewind_player_adapters.rs`, the adapters coilbox ships with the
/// app, read from `lua/rewind-player/adapters/` (issue #3799). Each is a file
/// name and its contents, in file name order. A game's adapter is added by adding
/// a file there.
fn embed_adapters() {
    let root = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("manifest dir"))
        .join("../../lua/rewind-player/adapters");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut found: Vec<(String, std::path::PathBuf)> = std::fs::read_dir(&root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_file() && path.extension().is_some_and(|ext| ext == "lua"))
        .map(|path| {
            let name = path.file_name().expect("a file name").to_string_lossy();
            (name.into_owned(), path.canonicalize().expect("a path"))
        })
        .collect();
    found.sort();
    let mut out = String::from("pub const REWIND_PLAYER_ADAPTERS: &[(&str, &str)] = &[\n");
    for (name, path) in &found {
        out.push_str(&format!(
            "    ({name:?}, include_str!({:?})),\n",
            path.to_string_lossy()
        ));
    }
    out.push_str("];\n");
    let dest = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("out dir"))
        .join("rewind_player_adapters.rs");
    std::fs::write(&dest, out).expect("write the list of adapters");
}

fn main() {
    embed_rewind_player();
    embed_adapters();
}
