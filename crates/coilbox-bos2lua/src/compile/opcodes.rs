//! The number of each instruction the compiler writes.

pub const MOVE: u32 = 0x1000_1000;
pub const TURN: u32 = 0x1000_2000;
pub const SPIN: u32 = 0x1000_3000;
pub const STOP_SPIN: u32 = 0x1000_4000;
pub const SHOW: u32 = 0x1000_5000;
pub const HIDE: u32 = 0x1000_6000;
pub const CACHE: u32 = 0x1000_7000;
pub const DONT_CACHE: u32 = 0x1000_8000;
pub const MOVE_NOW: u32 = 0x1000_B000;
pub const TURN_NOW: u32 = 0x1000_C000;
pub const DONT_SHADE_OR_SHADOW: u32 = 0x1000_E000;
pub const EMIT_SFX: u32 = 0x1000_F000;
pub const WAIT_FOR_TURN: u32 = 0x1001_1000;
pub const WAIT_FOR_MOVE: u32 = 0x1001_2000;
pub const SLEEP: u32 = 0x1001_3000;

pub const PUSH_NUMBER: u32 = 0x1002_1001;
pub const PUSH_LOCAL: u32 = 0x1002_1002;
pub const PUSH_STATIC: u32 = 0x1002_1004;
pub const MAKE_LOCAL: u32 = 0x1002_2000;
pub const STORE_LOCAL: u32 = 0x1002_3002;
pub const STORE_STATIC: u32 = 0x1002_3004;
pub const DROP: u32 = 0x1002_4000;

pub const ADD: u32 = 0x1003_1000;
pub const SUBTRACT: u32 = 0x1003_2000;
pub const MULTIPLY: u32 = 0x1003_3000;
pub const DIVIDE: u32 = 0x1003_4000;
pub const REMAINDER: u32 = 0x1003_4001;
pub const BIT_AND: u32 = 0x1003_5000;
pub const BIT_OR: u32 = 0x1003_6000;
pub const BIT_XOR: u32 = 0x1003_7000;

pub const RAND: u32 = 0x1004_1000;
pub const GET: u32 = 0x1004_2000;
pub const GET_WITH_VALUES: u32 = 0x1004_3000;

pub const LESS: u32 = 0x1005_1000;
pub const LESS_OR_EQUAL: u32 = 0x1005_2000;
pub const GREATER: u32 = 0x1005_3000;
pub const GREATER_OR_EQUAL: u32 = 0x1005_4000;
pub const EQUAL: u32 = 0x1005_5000;
pub const NOT_EQUAL: u32 = 0x1005_6000;
pub const AND: u32 = 0x1005_7000;
pub const OR: u32 = 0x1005_8000;
pub const XOR: u32 = 0x1005_9000;
pub const NOT: u32 = 0x1005_A000;

pub const START_SCRIPT: u32 = 0x1006_1000;
pub const CALL_SCRIPT: u32 = 0x1006_2000;
pub const JUMP: u32 = 0x1006_4000;
pub const RETURN: u32 = 0x1006_5000;
pub const JUMP_IF_ZERO: u32 = 0x1006_6000;
pub const SIGNAL: u32 = 0x1006_7000;
pub const SET_SIGNAL_MASK: u32 = 0x1006_8000;
pub const EXPLODE: u32 = 0x1007_1000;

pub const SET: u32 = 0x1008_2000;
pub const ATTACH_UNIT: u32 = 0x1008_3000;
pub const DROP_UNIT: u32 = 0x1008_4000;

pub const SCALE: u32 = 0x100A_0000;
pub const SCALE_NOW: u32 = 0x100A_1000;
pub const WAIT_FOR_SCALE: u32 = 0x100A_2000;
