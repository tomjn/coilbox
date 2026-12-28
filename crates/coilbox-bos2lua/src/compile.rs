//! Compiles BOS, the C-like source of a unit's animation script, into the
//! `.cob` file the engine runs.
//!
//! Coilbox's own compiler, written from a description of the file format. It
//! shares [`crate::pp`] and [`crate::parse`] with the Lua converter.
//!
//! The decompiler reads the shapes written here back into source and checks
//! itself by compiling that again, so a change to how an `if`, a `while` or the
//! end of a function is written needs a change there too.

mod cob;
mod code;
mod names;
mod opcodes;
mod values;

use crate::fault::{Fault, Place, Remark};
use crate::lex::Token;
use crate::{parse, pp, Warning};
use std::collections::HashSet;

/// A script that compiled.
#[derive(Clone, Debug)]
pub struct Compiled {
    /// The whole .cob file.
    pub cob: Vec<u8>,
    /// Things the author should know, in the order they were found.
    pub warnings: Vec<Warning>,
}

/// Why a script did not compile.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CompileError {
    /// The file the fault is in, as `find` or `name` gave it.
    pub file: Option<String>,
    /// The line in that file, counted from 1.
    pub line: Option<u32>,
    /// One sentence.
    pub message: String,
}

impl std::fmt::Display for CompileError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match (&self.file, self.line) {
            (Some(file), Some(line)) => write!(f, "{file} line {line}: {}", self.message),
            (Some(file), None) => write!(f, "{file}: {}", self.message),
            (None, _) => write!(f, "{}", self.message),
        }
    }
}

impl std::error::Error for CompileError {}

/// Compiles `source`, the text of the script called `name`.
///
/// `find(wanted, from)` is asked for each `#include`. `wanted` is the file as
/// the source names it, and `from` is the file that includes it. It returns the
/// found file's name and text. [`crate::find_include`] looks where the Lua
/// converter does.
///
/// # Errors
///
/// Returns the first fault found in the script or in a file it includes.
#[allow(clippy::type_complexity)]
pub fn compile(
    source: &str,
    name: &str,
    find: &dyn Fn(&str, &str) -> Option<(String, String)>,
) -> Result<Compiled, CompileError> {
    let (files, tokens) = pp::preprocess_strict(source, name, find);
    match tokens.and_then(|tokens| build(&tokens)) {
        Ok((cob, warnings)) => Ok(Compiled {
            cob,
            warnings: published(warnings, &files),
        }),
        Err(fault) => Err(CompileError {
            file: files.get(fault.place.file).cloned(),
            line: Some(fault.place.line),
            message: fault.message,
        }),
    }
}

/// A `.cob` file and what to warn about, from code with nothing to expand.
fn build(tokens: &[Token]) -> Result<(Vec<u8>, Vec<Remark>), Fault> {
    let script = parse::parse_strict(tokens)?;
    let (names, name_warnings) = names::declare(&script.items)?;
    let (code, code_warnings) = code::write(&script.items, &names)?;
    let whole_script = Place { file: 0, line: 1 };
    if code.starts.is_empty() {
        return Err(Fault::new(whole_script, "this script has no functions"));
    }
    let cob = cob::layout(&code, &names)
        .ok_or_else(|| Fault::new(whole_script, "this script is too big for a .cob file"))?;
    let warnings = [script.warnings, name_warnings, code_warnings].concat();
    Ok((cob, warnings))
}

/// The warnings with their files named, each one once.
fn published(warnings: Vec<Remark>, files: &[String]) -> Vec<Warning> {
    let mut given = HashSet::new();
    let mut out = Vec::new();
    for (place, message) in warnings {
        let file = files.get(place.file).cloned().unwrap_or_default();
        if given.insert((file.clone(), place.line, message.clone())) {
            out.push(Warning::at(file, place.line, place.file == 0, message));
        }
    }
    out
}
