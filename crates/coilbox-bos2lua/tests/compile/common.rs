//! Reading a `.cob` file back, and compiling from text or from a folder.

use coilbox_bos2lua::{compile, CompileError, Compiled};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The parts of a `.cob` file, found through its header as the engine does.
#[derive(Debug)]
pub struct Cob {
    pub functions: Vec<String>,
    pub pieces: Vec<String>,
    pub statics: u32,
    pub starts: Vec<u32>,
    pub code: Vec<u32>,
}

impl Cob {
    pub fn read(bytes: &[u8]) -> Self {
        let word = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
        let words = |at: u32, count: u32| -> Vec<u32> {
            (0..count).map(|i| word((at + i * 4) as usize)).collect()
        };
        let name = |at: &u32| -> String {
            let text = &bytes[*at as usize..];
            let end = text.iter().position(|b| *b == 0).unwrap();
            String::from_utf8(text[..end].to_vec()).unwrap()
        };
        let header = words(0, 11);
        assert_eq!(header[0], 4, "the version");
        assert_eq!(header[5], 0, "the number that is always 0");
        Cob {
            functions: words(header[7], header[1]).iter().map(name).collect(),
            pieces: words(header[8], header[2]).iter().map(name).collect(),
            statics: header[4],
            starts: words(header[6], header[1]),
            code: words(header[9], header[3]),
        }
    }

    /// The words of one function.
    pub fn function(&self, name: &str) -> &[u32] {
        let at = self.functions.iter().position(|f| f == name).unwrap();
        let end = self
            .starts
            .get(at + 1)
            .map_or(self.code.len(), |s| *s as usize);
        &self.code[self.starts[at] as usize..end]
    }
}

/// An instruction's operands, and how many values it takes and gives. `None`
/// for a number that is not an instruction. Calls also take their arguments.
fn shape(instruction: u32) -> Option<(usize, i64, i64)> {
    Some(match instruction & 0xF_FFFF {
        0x01000 | 0x02000 | 0x03000 => (2, 2, 0),
        0x04000 | 0x0B000 | 0x0C000 => (2, 1, 0),
        0x05000 | 0x06000 | 0x07000 | 0x08000 | 0x0E000 | 0xA2000 => (1, 0, 0),
        0x0F000 | 0x71000 | 0xA1000 => (1, 1, 0),
        0x11000 | 0x12000 => (2, 0, 0),
        0x13000 | 0x24000 | 0x65000 | 0x67000 | 0x68000 | 0x84000 => (0, 1, 0),
        0x21001 | 0x21002 | 0x21004 => (1, 0, 1),
        0x22000 => (0, 0, 0),
        0x23002 | 0x23004 | 0x66000 => (1, 1, 0),
        0x31000 | 0x32000 | 0x33000 | 0x34000 | 0x34001 | 0x35000 | 0x36000 | 0x37000 => (0, 2, 1),
        0x41000 | 0x51000 | 0x52000 | 0x53000 | 0x54000 | 0x55000 | 0x56000 => (0, 2, 1),
        0x57000 | 0x58000 | 0x59000 => (0, 2, 1),
        0x42000 | 0x5A000 => (0, 1, 1),
        0x43000 => (0, 5, 1),
        0x61000 | 0x62000 => (2, 0, 0),
        0x64000 => (1, 0, 0),
        0x82000 => (0, 2, 0),
        0x83000 => (0, 3, 0),
        0xA0000 => (1, 2, 0),
        _ => return None,
    })
}

impl Cob {
    /// Follows every way through every function. Each jump has to stay inside
    /// its function and land on an instruction. Each instruction has to be met
    /// with the same number of values on the stack and the same locals made
    /// whichever way it is reached, and every way has to end in a return.
    pub fn check(&self) {
        for (i, start) in self.starts.iter().enumerate() {
            let end = self.starts.get(i + 1).copied();
            self.check_function(*start as usize, end.map_or(self.code.len(), |e| e as usize));
        }
    }

    fn check_function(&self, start: usize, end: usize) {
        let mut begins = Vec::new();
        let mut at = start;
        while at < end {
            begins.push(at);
            at += 1 + shape(self.code[at]).expect("an instruction").0;
        }
        assert_eq!(at, end, "the last instruction ends with its function");

        let mut seen: HashMap<usize, (i64, u32)> = HashMap::new();
        let mut waiting = vec![(start, 0i64, 0u32)];
        while let Some((at, stack, locals)) = waiting.pop() {
            assert!(begins.contains(&at), "{at} is not an instruction here");
            if let Some(earlier) = seen.insert(at, (stack, locals)) {
                assert_eq!(earlier, (stack, locals), "two ways to {at} differ");
                continue;
            }
            let word = self.code[at];
            let (operands, takes, gives) = shape(word).unwrap();
            let operand = |n: usize| self.code[at + n];
            let takes = match word {
                0x1006_1000 | 0x1006_2000 => i64::from(operand(2)),
                _ => takes,
            };
            assert!(stack >= takes, "too little on the stack at {at}");
            let stack = stack - takes + gives;
            let next = at + 1 + operands;
            match word {
                0x1002_1002 | 0x1002_3002 => assert!(operand(1) < locals, "local not made at {at}"),
                0x1002_1004 | 0x1002_3004 => assert!(operand(1) < self.statics),
                _ => {}
            }
            let locals = locals + u32::from(word == 0x1002_2000);
            match word {
                0x1006_5000 => assert_eq!(stack, 0, "values left over at the return at {at}"),
                0x1006_4000 => waiting.push((operand(1) as usize, stack, locals)),
                0x1006_6000 => {
                    waiting.push((operand(1) as usize, stack, locals));
                    waiting.push((next, stack, locals));
                }
                _ => waiting.push((next, stack, locals)),
            }
        }
    }
}

/// Compiles `source` as `main.bos`, with `files` to include.
pub fn compile_with(source: &str, files: &[(&str, &str)]) -> Result<Compiled, CompileError> {
    let files: HashMap<&str, &str> = files.iter().copied().collect();
    compile(source, "main.bos", &|wanted, _| {
        files
            .get(wanted)
            .map(|text| (wanted.to_string(), text.to_string()))
    })
}

pub fn compile_text(source: &str) -> Result<Compiled, CompileError> {
    compile_with(source, &[])
}

/// The error `source` gives.
pub fn error(source: &str) -> CompileError {
    match compile_text(source) {
        Ok(_) => panic!("this compiled: {}", &source[..source.len().min(200)]),
        Err(error) => error,
    }
}

/// Two pieces, two statics and a function `F` that does `body`.
pub fn script(body: &str) -> String {
    format!("piece base, arm; static-var a, b;\nF() {{\n{body}\n}}")
}

/// The code of `body`, without the "push 0, return" at its end.
pub fn code(body: &str) -> Vec<u32> {
    let compiled = compile_text(&script(body)).unwrap_or_else(|e| panic!("{body}: {e}"));
    let cob = Cob::read(&compiled.cob);
    cob.check();
    let mut words = cob.code;
    let end = words.split_off(words.len() - 3);
    assert_eq!(end, [0x1002_1001, 0, 0x1006_5000], "the end of {body}");
    words
}

pub fn examples() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/compile/examples")
}

/// Compiles a file under `examples/`, named as `examples/...` and looking for
/// includes beside the file that asks.
pub fn compile_example(name: &str) -> Result<Compiled, CompileError> {
    let root = examples().join("..");
    let source = std::fs::read_to_string(root.join(name)).unwrap();
    compile(&source, name, &|wanted, from| {
        let found = Path::new(from).parent()?.join(wanted);
        let text = std::fs::read_to_string(root.join(&found)).ok()?;
        Some((found.to_str()?.to_string(), text))
    })
}
