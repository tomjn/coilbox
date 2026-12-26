//! The instructions of a `.cob`: the name coilbox shows for each, its number and
//! how many operand words follow it.

/// One instruction.
struct Opcode {
    name: &'static str,
    /// The 32-bit word that stands for it in the file.
    word: u32,
    /// Operand words after it. A scale can have one more, see [`operands_at`].
    operands: usize,
}

const fn op(word: u32, operands: usize, name: &'static str) -> Opcode {
    Opcode {
        name,
        word,
        operands,
    }
}

/// Every instruction, by number.
const OPCODES: &[Opcode] = &[
    op(0x1000_1000, 2, "MOVE"),
    op(0x1000_2000, 2, "TURN"),
    op(0x1000_3000, 2, "SPIN"),
    op(0x1000_4000, 2, "STOP_SPIN"),
    op(0x1000_5000, 1, "SHOW"),
    op(0x1000_6000, 1, "HIDE"),
    op(0x1000_7000, 1, "CACHE"),
    op(0x1000_8000, 1, "DONT_CACHE"),
    // Total Annihilation's own, see `ta_only`.
    op(0x1000_9000, 1, "PIECE_OP_09"),
    op(0x1000_A000, 1, "PIECE_OP_0A"),
    op(0x1000_B000, 2, "MOVE_NOW"),
    op(0x1000_C000, 2, "TURN_NOW"),
    op(0x1000_D000, 1, "SHADE"),
    // `dont-shade` too, which has the same number.
    op(0x1000_E000, 1, "DONT_SHADOW"),
    op(0x1000_F000, 1, "EMIT_SFX"),
    op(0x1001_1000, 2, "WAIT_FOR_TURN"),
    op(0x1001_2000, 2, "WAIT_FOR_MOVE"),
    op(0x1001_3000, 0, "SLEEP"),
    op(0x1002_1001, 1, "PUSH_CONSTANT"),
    op(0x1002_1002, 1, "PUSH_LOCAL_VAR"),
    op(0x1002_1004, 1, "PUSH_STATIC"),
    op(0x1002_2000, 0, "CREATE_LOCAL_VAR"),
    op(0x1002_3002, 1, "POP_LOCAL_VAR"),
    op(0x1002_3004, 1, "POP_STATIC"),
    op(0x1002_4000, 0, "POP_STACK"),
    op(0x1003_1000, 0, "ADD"),
    op(0x1003_2000, 0, "SUB"),
    op(0x1003_3000, 0, "MUL"),
    op(0x1003_4000, 0, "DIV"),
    op(0x1003_4001, 0, "MOD"),
    op(0x1003_5000, 0, "BITWISE_AND"),
    op(0x1003_6000, 0, "BITWISE_OR"),
    op(0x1003_7000, 0, "BITWISE_XOR"),
    op(0x1003_8000, 0, "BITWISE_NOT"),
    op(0x1004_1000, 0, "RAND"),
    op(0x1004_2000, 0, "GET_UNIT_VALUE"),
    op(0x1004_3000, 0, "GET"),
    op(0x1004_4000, 0, "IS_CARRYING_UNIT"),
    op(0x1004_5000, 0, "CARRIER_UNIT_ID"),
    op(0x1005_1000, 0, "SET_LESS"),
    op(0x1005_2000, 0, "SET_LESS_OR_EQUAL"),
    op(0x1005_3000, 0, "SET_GREATER"),
    op(0x1005_4000, 0, "SET_GREATER_OR_EQUAL"),
    op(0x1005_5000, 0, "SET_EQUAL"),
    op(0x1005_6000, 0, "SET_NOT_EQUAL"),
    op(0x1005_7000, 0, "LOGICAL_AND"),
    op(0x1005_8000, 0, "LOGICAL_OR"),
    op(0x1005_9000, 0, "LOGICAL_XOR"),
    op(0x1005_A000, 0, "LOGICAL_NOT"),
    op(0x1006_1000, 2, "START_SCRIPT"),
    op(0x1006_2000, 2, "CALL_SCRIPT"),
    op(0x1006_2001, 2, "REAL_CALL"),
    op(0x1006_2002, 2, "LUA_CALL"),
    op(0x1006_3000, 2, "DISCARD_CALL"),
    op(0x1006_4000, 1, "JUMP"),
    op(0x1006_5000, 0, "RETURN"),
    op(0x1006_6000, 1, "JUMP_NOT_EQUAL"),
    op(0x1006_7000, 0, "SIGNAL"),
    op(0x1006_8000, 0, "SET_SIGNAL_MASK"),
    op(0x1007_1000, 1, "EXPLODE"),
    op(0x1007_2000, 1, "PLAY_SOUND"),
    op(0x1008_2000, 0, "SET"),
    op(0x1008_3000, 0, "ATTACH_UNIT"),
    op(0x1008_4000, 0, "DROP_UNIT"),
    op(0x100A_0000, 1, "SCALE"),
    op(0x100A_1000, 1, "SCALE_NOW"),
    op(0x100A_2000, 1, "WAIT_FOR_SCALE"),
];

/// Whether an instruction is one only Total Annihilation's own engine runs.
/// Recoil stops the thread on any of them, and no BOS statement writes one.
///
/// They were read out of the decompiled `totala.exe` (`byte-tactics`,
/// `src/units/cob.cpp`).
pub fn ta_only(name: &str) -> bool {
    matches!(
        name,
        "PIECE_OP_09" | "PIECE_OP_0A" | "IS_CARRYING_UNIT" | "CARRIER_UNIT_ID" | "DISCARD_CALL"
    )
}

/// The number of the instruction called `name`.
pub fn opcode(name: &str) -> Option<u32> {
    OPCODES.iter().find(|op| op.name == name).map(|op| op.word)
}

/// The name of an instruction, or `None` for a word that is not one.
pub fn mnemonic(word: u32) -> Option<&'static str> {
    find(word).map(|op| op.name)
}

/// How many operand words the instruction at `at` has. 0 when the word there is
/// not an instruction.
///
/// A scale names a piece and nothing else, which is all the engine reads. Some
/// compilers write an axis after it too. That is counted when it is there, and
/// an axis is never the number of an instruction.
pub fn operands_at(code: &[u32], at: usize) -> usize {
    let Some(op) = code.get(at).and_then(|word| find(*word)) else {
        return 0;
    };
    let scale = matches!(op.name, "SCALE" | "SCALE_NOW" | "WAIT_FOR_SCALE");
    let axis = scale && code.get(at + 2).is_some_and(|word| find(*word).is_none());
    op.operands + usize::from(axis)
}

fn find(word: u32) -> Option<&'static Opcode> {
    OPCODES.iter().find(|op| op.word == word)
}
