//! Where something is in the source, and what is wrong there.

/// How deep anything may nest, wherever the code that reads it calls itself.
/// Scripts nest a few levels, and this keeps a runaway from overflowing the
/// stack. It counts calls, and an operator with a bracket after it makes two.
pub const MAX_DEPTH: usize = 220;

/// A line in one of the files the preprocessor read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Place {
    /// An index into the preprocessor's list of files. 0 is the script.
    pub file: usize,
    pub line: u32,
}

/// A warning, and what it is about.
pub type Remark = (Place, String);

/// Why reading stopped.
#[derive(Clone, Debug)]
pub struct Fault {
    pub place: Place,
    pub message: String,
    /// The source ran out after `place`, rather than being wrong at it.
    pub ran_out: bool,
}

impl Fault {
    pub fn new(place: Place, message: impl Into<String>) -> Self {
        Fault {
            place,
            message: message.into(),
            ran_out: false,
        }
    }

    pub fn ran_out(place: Place, message: impl Into<String>) -> Self {
        Fault {
            ran_out: true,
            ..Fault::new(place, message)
        }
    }

    pub fn too_deep(place: Place) -> Self {
        Fault::new(place, format!("nested more than {MAX_DEPTH} deep"))
    }
}

impl std::fmt::Display for Fault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let line = self.place.line;
        if self.ran_out {
            write!(f, "{}, after line {line}", self.message)
        } else {
            write!(f, "line {line}: {}", self.message)
        }
    }
}
