//! Reads a `.cob` file. The compiler in `coilbox-bos2lua` writes them.

/// The 11 `u32` header fields, in the order the file has them.
// `unknown2` and `off_names` are here for completeness.
#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct CobHeader {
    pub version: u32,
    pub num_scripts: u32,
    pub num_pieces: u32,
    pub total_script_len: u32,
    pub num_static_vars: u32,
    pub unknown2: u32,
    pub off_script_code_index: u32,
    pub off_script_name_offset: u32,
    pub off_piece_name_offset: u32,
    pub off_script_code: u32,
    pub off_names: u32,
}

pub const HEADER_WORDS: usize = 11;

fn read_u32(buf: &[u8], pos: usize) -> Result<u32, String> {
    buf.get(pos..pos + 4)
        .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .ok_or_else(|| format!("truncated COB: no u32 at offset {pos}"))
}

/// Read a NUL-terminated UTF-8 (lossy) string starting at `pos`.
fn read_cstr(buf: &[u8], pos: usize) -> String {
    let end = buf[pos.min(buf.len())..]
        .iter()
        .position(|&b| b == 0)
        .map(|n| pos + n)
        .unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[pos.min(buf.len())..end]).into_owned()
}

impl CobHeader {
    pub fn parse(buf: &[u8]) -> Result<CobHeader, String> {
        if buf.len() < HEADER_WORDS * 4 {
            return Err("not a COB file: shorter than the 44-byte header".into());
        }
        let w = |i: usize| read_u32(buf, i * 4);
        Ok(CobHeader {
            version: w(0)?,
            num_scripts: w(1)?,
            num_pieces: w(2)?,
            total_script_len: w(3)?,
            num_static_vars: w(4)?,
            unknown2: w(5)?,
            off_script_code_index: w(6)?,
            off_script_name_offset: w(7)?,
            off_piece_name_offset: w(8)?,
            off_script_code: w(9)?,
            off_names: w(10)?,
        })
    }
}

/// A COB decoded into its scripts (name + code words) and piece names — enough
/// for the disassembler.
pub struct DecodedCob {
    pub header: CobHeader,
    pub pieces: Vec<String>,
    /// `(script_name, code_words)` per script.
    pub scripts: Vec<(String, Vec<u32>)>,
    /// Every script's code, end to end, as the file stores it.
    ///
    /// Here as well as sliced up per script because a `JUMP` sets the program
    /// counter to an offset into this, not into the script it is jumping
    /// inside. Anything running the code needs the whole stream. The
    /// disassembler, which lists one script at a time, wants the slices.
    pub code: Vec<u32>,
    /// Where each script starts in `code`, in the same order as `scripts`. A
    /// `CALL` names a script by index and jumps to its start.
    pub offsets: Vec<usize>,
    /// The sounds a TA:K script plays by index, in its own order. Empty for a
    /// TA script, which has no table (`CobFile.cpp:37-38,174-190`).
    pub sounds: Vec<String>,
}

pub fn decode(buf: &[u8]) -> Result<DecodedCob, String> {
    let header = CobHeader::parse(buf)?;

    let names_at = |offset_array: u32, count: u32| -> Result<Vec<String>, String> {
        (0..count)
            .map(|i| {
                let name_off = read_u32(buf, offset_array as usize + 4 * i as usize)?;
                Ok(read_cstr(buf, name_off as usize))
            })
            .collect()
    };

    let pieces = names_at(header.off_piece_name_offset, header.num_pieces)?;
    let script_names = names_at(header.off_script_name_offset, header.num_scripts)?;

    // Whole script-code stream as words, starting at off_script_code (== 44).
    let code: Vec<u32> = (0..header.total_script_len as usize)
        .map(|i| read_u32(buf, header.off_script_code as usize + 4 * i))
        .collect::<Result<_, _>>()?;

    let starts: Vec<usize> = (0..header.num_scripts as usize)
        .map(|i| read_u32(buf, header.off_script_code_index as usize + 4 * i).map(|v| v as usize))
        .collect::<Result<_, _>>()?;

    let scripts = script_names
        .into_iter()
        .enumerate()
        .map(|(i, name)| {
            let start = starts[i];
            let end = starts.get(i + 1).copied().unwrap_or(code.len());
            (
                name,
                code[start.min(code.len())..end.min(code.len())].to_vec(),
            )
        })
        .collect();

    // Version 6 is TA:K, whose header runs two words past the eleven: where
    // the sound names are, then how many.
    let sounds = if header.version == 6 {
        let at = read_u32(buf, HEADER_WORDS * 4)?;
        let count = read_u32(buf, HEADER_WORDS * 4 + 4)?;
        names_at(at, count)?
    } else {
        Vec::new()
    };

    Ok(DecodedCob {
        header,
        pieces,
        scripts,
        code,
        offsets: starts,
        sounds,
    })
}

/// A `.cob` file holding `scripts`, each a name and its words, for tests.
#[cfg(test)]
pub(crate) fn file_of(scripts: &[(&str, Vec<u32>)], pieces: &[&str], statics: u32) -> Vec<u8> {
    let code: Vec<u32> = scripts
        .iter()
        .flat_map(|(_, words)| words.clone())
        .collect();
    let mut starts = Vec::new();
    let mut start = 0;
    for (_, words) in scripts {
        starts.push(start);
        start += words.len() as u32;
    }

    let code_at = HEADER_WORDS as u32 * 4;
    let starts_at = code_at + code.len() as u32 * 4;
    let script_names_at = starts_at + scripts.len() as u32 * 4;
    let piece_names_at = script_names_at + scripts.len() as u32 * 4;
    let names_at = piece_names_at + pieces.len() as u32 * 4;

    let mut name_offsets = Vec::new();
    let mut names = Vec::new();
    for name in scripts.iter().map(|(name, _)| name).chain(pieces) {
        name_offsets.push(names_at + names.len() as u32);
        names.extend_from_slice(name.as_bytes());
        names.push(0);
    }
    let header = [
        4,
        scripts.len() as u32,
        pieces.len() as u32,
        code.len() as u32,
        statics,
        0,
        starts_at,
        script_names_at,
        piece_names_at,
        code_at,
        names_at,
    ];
    let words = [&header[..], &code, &starts, &name_offsets].concat();
    let mut file: Vec<u8> = words.into_iter().flat_map(u32::to_le_bytes).collect();
    file.extend(names);
    file
}

/// A TA:K file made out of a TA one, for tests.
///
/// `file_of` writes TA's eleven-word header with the code straight after it.
/// TA:K's header is two words longer, so `bytes` must come from a `file_of`
/// whose first script is two words of padding. Those two words become the
/// sound table's offset and count, and the table goes on the end.
#[cfg(test)]
pub(crate) fn ta_kingdoms(mut bytes: Vec<u8>, sounds: &[&str]) -> Vec<u8> {
    let table = bytes.len() as u32;
    let mut name_at = table + 4 * sounds.len() as u32;
    let mut offsets = Vec::new();
    let mut names = Vec::new();
    for sound in sounds {
        offsets.extend_from_slice(&name_at.to_le_bytes());
        names.extend_from_slice(sound.as_bytes());
        names.push(0);
        name_at += sound.len() as u32 + 1;
    }
    bytes[0..4].copy_from_slice(&6u32.to_le_bytes());
    bytes[44..48].copy_from_slice(&table.to_le_bytes());
    bytes[48..52].copy_from_slice(&(sounds.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&offsets);
    bytes.extend_from_slice(&names);
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    fn padded() -> Vec<u8> {
        file_of(&[("Pad", vec![0, 0]), ("Create", vec![0])], &["base"], 0)
    }

    #[test]
    fn reads_a_file_back() {
        let file = file_of(
            &[("Create", vec![1, 2]), ("Killed", vec![3])],
            &["base", "turret"],
            5,
        );
        let decoded = decode(&file).unwrap();
        assert_eq!(decoded.pieces, ["base", "turret"]);
        assert_eq!(
            decoded.scripts,
            [
                ("Create".to_string(), vec![1, 2]),
                ("Killed".to_string(), vec![3])
            ]
        );
        assert_eq!(decoded.code, [1, 2, 3]);
        assert_eq!(decoded.offsets, [0, 2]);
        assert_eq!(decoded.header.version, 4);
        assert_eq!(decoded.header.num_static_vars, 5);
    }

    /// `CobFile.cpp:174-190`: a TA:K script names its sounds in a table.
    #[test]
    fn reads_a_ta_kingdoms_sound_table() {
        let decoded = decode(&ta_kingdoms(padded(), &["krogtaunt", "krogdeath"])).unwrap();
        assert_eq!(decoded.sounds, ["krogtaunt", "krogdeath"]);
        assert_eq!(decoded.pieces, ["base"]);
    }

    /// A TA script has no table, and the two words after its header are code.
    #[test]
    fn a_ta_script_has_no_sound_table() {
        assert!(decode(&padded()).unwrap().sounds.is_empty());
    }
}
