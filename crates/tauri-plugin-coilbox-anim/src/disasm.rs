//! COB disassembler: each instruction with the operands that follow it.
//!
//! This is a listing, not recompilable BOS. It gives an operand as a number and
//! does not say whether that is a piece, a jump target or a count.

use crate::cob;
use crate::opcodes::{mnemonic, operands_at};
use std::fmt::Write;

/// A disassembly listing, plus which offset into the whole code stream each of
/// its lines is about.
///
/// The offset a line prints (`{:04}`) is local to the script it is inside.
/// `line_offsets` carries the offset a caller actually needs: one into the same
/// stream a `JUMP` targets and a run's coverage is reported against, so the two
/// can be matched up without reparsing the text.
pub struct Disassembly {
    pub text: String,
    /// One entry per line of `text`, in order. `None` for a line that is not
    /// one instruction: the header, a script's own name, or a blank line.
    pub line_offsets: Vec<Option<u32>>,
}

pub fn disassemble(buf: &[u8]) -> Result<Disassembly, String> {
    let decoded = cob::decode(buf)?;
    let h = &decoded.header;

    let mut out = String::new();
    let mut line_offsets: Vec<Option<u32>> = Vec::new();

    let _ = writeln!(
        out,
        "; COB v{}  ·  {} script(s)  ·  {} piece(s)  ·  {} static var(s)  ·  {} code words",
        h.version, h.num_scripts, h.num_pieces, h.num_static_vars, h.total_script_len
    );
    line_offsets.push(None);
    if !decoded.pieces.is_empty() {
        let _ = writeln!(out, "; pieces: {}", decoded.pieces.join(", "));
        line_offsets.push(None);
    }

    for (script_index, (name, code)) in decoded.scripts.iter().enumerate() {
        // A blank line then the header, as two lines so each gets its own entry.
        let _ = writeln!(out);
        line_offsets.push(None);
        let _ = writeln!(out, "=== {name} ===");
        line_offsets.push(None);

        let start = decoded.offsets[script_index] as u32;
        let mut i = 0usize;
        while i < code.len() {
            line_offsets.push(Some(start + i as u32));
            let Some(op) = mnemonic(code[i]) else {
                // Not an instruction, such as the name some compilers stamp
                // into the file.
                let _ = writeln!(out, "{i:04}  .word {}", code[i]);
                i += 1;
                continue;
            };
            let next = (i + 1 + operands_at(code, i)).min(code.len());
            let operands: Vec<String> = code[i + 1..next].iter().map(u32::to_string).collect();
            let gap = if operands.is_empty() { "" } else { " " };
            let _ = writeln!(out, "{i:04}  {op}{gap}{}", operands.join(", "));
            i = next;
        }
    }
    Ok(Disassembly {
        text: out,
        line_offsets,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The lines of the script called `name`, each with its offset.
    fn script<'a>(result: &'a Disassembly, name: &str) -> Vec<(&'a str, Option<u32>)> {
        result
            .text
            .lines()
            .zip(result.line_offsets.iter().copied())
            .skip_while(|(line, _)| *line != format!("=== {name} ==="))
            .skip(1)
            .take_while(|(line, _)| !line.is_empty())
            .collect()
    }

    #[test]
    fn lists_a_compiled_script() {
        let source = "piece base, arm;
            static-var a;
            Create() { a = 1 + 2; hide arm; }
            Killed(severity, corpse) { if (severity < 50) explode arm type 1; return (0); }";
        let bytes = crate::compile_bos(source, std::path::Path::new(".")).unwrap();
        let result = disassemble(&bytes).unwrap();

        let head: Vec<&str> = result.text.lines().take(2).collect();
        assert!(head[0].contains("COB v4"), "{head:?}");
        assert!(head[0].contains("2 script(s)"), "{head:?}");
        assert_eq!(head[1], "; pieces: base, arm");
        assert_eq!(result.line_offsets.len(), result.text.lines().count());
        assert_eq!(
            script(&result, "Create"),
            [
                ("0000  PUSH_CONSTANT 3", Some(0)),
                ("0002  POP_STATIC 0", Some(2)),
                ("0004  HIDE 1", Some(4)),
                ("0006  PUSH_CONSTANT 0", Some(6)),
                ("0008  RETURN", Some(8)),
            ]
        );
        // The offsets carry on from the script before, as a jump's target does.
        assert_eq!(
            script(&result, "Killed"),
            [
                ("0000  CREATE_LOCAL_VAR", Some(9)),
                ("0001  CREATE_LOCAL_VAR", Some(10)),
                ("0002  PUSH_LOCAL_VAR 0", Some(11)),
                ("0004  PUSH_CONSTANT 50", Some(13)),
                ("0006  SET_LESS", Some(15)),
                ("0007  JUMP_NOT_EQUAL 22", Some(16)),
                ("0009  PUSH_CONSTANT 1", Some(18)),
                ("0011  EXPLODE 1", Some(20)),
                ("0013  PUSH_CONSTANT 0", Some(22)),
                ("0015  RETURN", Some(24)),
            ]
        );
    }

    /// The number of an instruction can also be a number a script pushes.
    #[test]
    fn an_operand_that_looks_like_an_instruction_is_an_operand() {
        let (push, hide, sleep) = (0x1002_1001, 0x1000_6000, 0x1001_3000);
        let bytes = cob::file_of(&[("Create", vec![push, hide, sleep])], &["base"], 0);
        assert_eq!(
            script(&disassemble(&bytes).unwrap(), "Create"),
            [
                ("0000  PUSH_CONSTANT 268460032", Some(0)),
                ("0002  SLEEP", Some(2)),
            ]
        );
    }

    #[test]
    fn a_script_with_other_words_or_a_missing_operand_is_still_listed() {
        let turn = 0x1000_2000;
        let bytes = cob::file_of(&[("Create", vec![7, turn, 1])], &["base"], 0);
        assert_eq!(
            script(&disassemble(&bytes).unwrap(), "Create"),
            [("0000  .word 7", Some(0)), ("0001  TURN 1", Some(1))]
        );
    }
}
