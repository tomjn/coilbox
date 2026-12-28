//! Compiling a `.bos` from disk. What the compiler does with the language is
//! tested in `coilbox-bos2lua`.

use std::path::Path;
use tauri_plugin_coilbox_anim::{compile_bos, compile_file};

/// A folder with `files` in it, each a path and its bytes.
fn folder(files: &[(&str, &[u8])]) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    for (rel, bytes) in files {
        let path = dir.path().join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }
    dir
}

#[test]
fn a_script_compiles_with_the_header_it_names() {
    let dir = folder(&[
        (
            "scripts/units/tank.bos",
            b"piece base;\n#include \"../wait.h\"\nCreate() { sleep WAIT; }\n",
        ),
        ("scripts/wait.h", b"#define WAIT 111\n"),
        ("scripts/units/wait.h", b"#define WAIT 222\n"),
    ]);
    let (bytes, warnings) = compile_file(&dir.path().join("scripts/units/tank.bos")).unwrap();
    let same = "piece base;\nCreate() { sleep 111; }\n";
    assert_eq!(bytes, compile_bos(same, Path::new(".")).unwrap());
    assert_eq!(warnings, Vec::<String>::new());
}

/// Four scripts in games have a comment in another encoding than UTF-8.
#[test]
fn a_script_and_a_header_that_are_not_utf_8_compile() {
    let dir = folder(&[
        (
            "scripts/tank.bos",
            b"// caf\xe9\n#include \"wait.h\"\nCreate() { sleep WAIT; }\n",
        ),
        ("scripts/wait.h", b"// na\xefve\n#define WAIT 5\n"),
    ]);
    compile_file(&dir.path().join("scripts/tank.bos")).unwrap();
}

#[test]
fn an_error_and_a_warning_name_the_file_and_the_line() {
    let dir = folder(&[
        (
            "scripts/bad.bos",
            b"#include \"broken.h\"\nCreate()\n{\n}\n",
        ),
        ("scripts/broken.h", b"F()\n{\n\ta = 1;\n}\n"),
        (
            "scripts/warned.bos",
            b"static-var a;\nCreate()\n{\n\ta = 3.5;\n}\n",
        ),
    ]);
    let error = compile_file(&dir.path().join("scripts/bad.bos")).unwrap_err();
    assert!(error.starts_with("scripts/broken.h line 3: "), "{error}");
    let (_, warnings) = compile_file(&dir.path().join("scripts/warned.bos")).unwrap();
    assert_eq!(warnings.len(), 1, "{warnings:?}");
    assert!(
        warnings[0].starts_with("scripts/warned.bos line 4: "),
        "{warnings:?}"
    );
}
