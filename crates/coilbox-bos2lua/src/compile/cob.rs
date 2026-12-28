//! Lays the code and the names out as a `.cob` file.

use super::code::Code;
use super::names::Names;

const VERSION: u32 = 4;
const HEADER_WORDS: usize = 11;
const WORD: usize = 4;

/// The whole file, or `None` if an offset in it does not fit in 32 bits.
pub fn layout(code: &Code, names: &Names) -> Option<Vec<u8>> {
    let functions = &names.functions.spelled;
    let pieces = &names.pieces.spelled;

    let code_at = HEADER_WORDS * WORD;
    let starts_at = code_at + code.words.len() * WORD;
    let function_names_at = starts_at + functions.len() * WORD;
    let piece_names_at = function_names_at + functions.len() * WORD;
    let names_at = piece_names_at + pieces.len() * WORD;

    let mut name_offsets = Vec::new();
    let mut name_bytes = Vec::new();
    for name in functions.iter().chain(pieces) {
        name_offsets.push(offset(names_at + name_bytes.len())?);
        name_bytes.extend_from_slice(name.as_bytes());
        name_bytes.push(0);
    }

    let header = [
        VERSION,
        offset(functions.len())?,
        offset(pieces.len())?,
        offset(code.words.len())?,
        offset(names.statics.spelled.len())?,
        0,
        offset(starts_at)?,
        offset(function_names_at)?,
        offset(piece_names_at)?,
        offset(code_at)?,
        offset(names_at)?,
    ];
    let words = [&header[..], &code.words, &code.starts, &name_offsets].concat();
    let mut file: Vec<u8> = words.into_iter().flat_map(u32::to_le_bytes).collect();
    file.extend(name_bytes);
    Some(file)
}

fn offset(position: usize) -> Option<u32> {
    position.try_into().ok()
}
