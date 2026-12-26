//! Every file in `examples/`, against what it says it should give.

use super::common::{compile_example, examples, Cob};
use std::path::Path;

/// The names of the `.bos` files in a folder, without their ending.
fn scripts(folder: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(folder)
        .unwrap()
        .filter_map(|entry| {
            let name = entry.unwrap().file_name().into_string().unwrap();
            name.strip_suffix(".bos").map(str::to_string)
        })
        .collect();
    names.sort();
    names
}

struct Expected {
    pieces: Vec<String>,
    statics: u32,
    warnings: usize,
    functions: Vec<String>,
    starts: Vec<u32>,
    code: Vec<u32>,
}

fn number(text: &str) -> u32 {
    match text.strip_prefix("0x") {
        Some(hex) => u32::from_str_radix(hex, 16).unwrap(),
        None => text.parse::<i64>().unwrap() as u32,
    }
}

fn expected(text: &str) -> Expected {
    let mut out = Expected {
        pieces: Vec::new(),
        statics: 0,
        warnings: 0,
        functions: Vec::new(),
        starts: Vec::new(),
        code: Vec::new(),
    };
    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words[..] {
            ["pieces", ref names @ ..] => {
                out.pieces = names.iter().map(|n| n.to_string()).collect();
            }
            ["statics", count] => out.statics = number(count),
            ["warnings", count] => out.warnings = number(count) as usize,
            ["function", name] => {
                out.functions.push(name.to_string());
                out.starts.push(out.code.len() as u32);
            }
            _ => out.code.extend(words.into_iter().map(number)),
        }
    }
    out
}

#[test]
fn each_script_compiles_to_what_it_expects() {
    let names = scripts(&examples());
    assert!(!names.is_empty());
    for name in names {
        let compiled = compile_example(&format!("examples/{name}.bos"))
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        let text = std::fs::read_to_string(examples().join(format!("{name}.expect"))).unwrap();
        let expected = expected(&text);
        let cob = Cob::read(&compiled.cob);
        cob.check();
        assert_eq!(cob.pieces, expected.pieces, "{name}");
        assert_eq!(cob.statics, expected.statics, "{name}");
        assert_eq!(cob.functions, expected.functions, "{name}");
        assert_eq!(cob.starts, expected.starts, "{name}");
        assert_eq!(cob.code, expected.code, "{name}");
        assert_eq!(
            compiled.warnings.len(),
            expected.warnings,
            "{name}: {:?}",
            compiled.warnings
        );
    }
}

#[test]
fn the_layout_example_is_right_to_the_byte() {
    let text = std::fs::read_to_string(examples().join("layout.hex")).unwrap();
    let digits: Vec<char> = text.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes: Vec<u8> = digits
        .chunks(2)
        .map(|pair| u8::from_str_radix(&pair.iter().collect::<String>(), 16).unwrap())
        .collect();
    assert_eq!(compile_example("examples/layout.bos").unwrap().cob, bytes);
}

/// Whether an error is where a line such as `line 3 of errors/shared/broken.h`
/// says it should be.
fn is_at(wanted: &str, script: &str, file: Option<&str>, line: Option<u32>) -> bool {
    let wanted = wanted.strip_prefix("line ").unwrap();
    if wanted == "any" {
        return true;
    }
    let (lines, wanted_file) = match wanted.split_once(" of ") {
        Some((lines, file)) => (lines, format!("examples/{file}")),
        None => (wanted, script.to_string()),
    };
    let on_line = lines.split(" or ").any(|n| n.parse().ok() == line);
    on_line && file == Some(&wanted_file)
}

#[test]
fn each_faulty_script_is_refused_at_the_right_line() {
    let folder = examples().join("errors");
    let names = scripts(&folder);
    assert!(!names.is_empty());
    for name in names {
        let script = format!("examples/errors/{name}.bos");
        let Err(error) = compile_example(&script) else {
            panic!("{name} compiled");
        };
        println!("{error}");
        let text = std::fs::read_to_string(folder.join(format!("{name}.error"))).unwrap();
        let wanted = text.lines().next().unwrap();
        assert!(
            is_at(wanted, &script, error.file.as_deref(), error.line),
            "{name} should fail at {wanted}: {error}"
        );
    }
}
