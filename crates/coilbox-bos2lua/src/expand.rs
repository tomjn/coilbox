//! Puts the text of each `#define` where its name is used, the way C does.
//!
//! Only the compiler's side of the preprocessor uses this. The text being read
//! is a stack of frames, the source at the bottom and the text of each name
//! being expanded above it. A name is not expanded again inside its own text,
//! so one that comes round to itself ends.

use crate::fault::{Fault, Place, MAX_DEPTH};
use crate::lex::{Kind, Token};
use std::collections::HashMap;

/// How many tokens every `#define` in one script may grow into, all told. It
/// stops names that double in size each time.
const MAX_PASTED: usize = 1_000_000;

/// The name that stands for the arguments a `...` takes.
pub const REST: &str = "__VA_ARGS__";

pub struct Macro {
    pub body: Vec<Token>,
    /// The parameter names of a macro with arguments, `None` for one without.
    pub params: Option<Vec<String>>,
    /// Whether the last parameter takes every argument that is left.
    pub variadic: bool,
    pub builtin: bool,
}

/// `tokens` with every defined name in them expanded. `pasted` counts what
/// the whole script has grown by so far.
pub fn expand(
    tokens: Vec<Token>,
    defs: &HashMap<String, Macro>,
    pasted: &mut usize,
) -> Result<Vec<Token>, Fault> {
    let mut expander = Expander {
        defs,
        pasted,
        active: Vec::new(),
        depth: 0,
    };
    let done = expander.expand(tokens.into_iter().map(Part::from).collect())?;
    Ok(done.into_iter().map(|part| part.token).collect())
}

#[derive(Clone)]
struct Part {
    token: Token,
    /// A name met inside its own text, which stays a name from then on.
    barred: bool,
}

impl From<Token> for Part {
    fn from(token: Token) -> Self {
        Part {
            token,
            barred: false,
        }
    }
}

struct Frame {
    parts: std::vec::IntoIter<Part>,
    /// Whether this is the text of a name, rather than what `expand` was given.
    pasted: bool,
}

struct Expander<'a> {
    defs: &'a HashMap<String, Macro>,
    pasted: &'a mut usize,
    /// The names whose text is being read.
    active: Vec<String>,
    /// How many uses' arguments this is inside.
    depth: usize,
}

impl Expander<'_> {
    fn expand(&mut self, parts: Vec<Part>) -> Result<Vec<Part>, Fault> {
        let mut out = Vec::new();
        let mut frames = vec![Frame {
            parts: parts.into_iter(),
            pasted: false,
        }];
        while let Some(mut part) = self.take(&mut frames) {
            if part.token.kind != Kind::Ident || part.barred {
                out.push(part);
                continue;
            }
            let Some(found) = self.defs.get(&part.token.text) else {
                out.push(line_number(part));
                continue;
            };
            if self.active.contains(&part.token.text) {
                part.barred = true;
                out.push(part);
                continue;
            }
            let name = part.token;
            let args = match &found.params {
                None => HashMap::new(),
                // The name alone, with no arguments after it, is just a name.
                Some(_) if !self.bracket_follows(&mut frames) => {
                    out.push(name.into());
                    continue;
                }
                Some(params) => {
                    let args = self.arguments(&mut frames, &name, params, found.variadic)?;
                    self.expand_arguments(params, args, name.place())?
                }
            };
            let text = self.text(found, &args, name.place())?;
            if self.active.len() >= MAX_DEPTH {
                return Err(Fault::new(
                    name.place(),
                    format!("#define names use one another more than {MAX_DEPTH} deep"),
                ));
            }
            self.active.push(name.text);
            frames.push(Frame {
                parts: text.into_iter(),
                pasted: true,
            });
        }
        Ok(out)
    }

    /// The next part, leaving behind each frame that has run out.
    fn take(&mut self, frames: &mut Vec<Frame>) -> Option<Part> {
        self.settle(frames);
        frames.last_mut()?.parts.next()
    }

    fn bracket_follows(&mut self, frames: &mut Vec<Frame>) -> bool {
        self.settle(frames);
        let next = frames.last().and_then(|f| f.parts.as_slice().first());
        next.is_some_and(|part| part.token.is_sym("("))
    }

    fn settle(&mut self, frames: &mut Vec<Frame>) {
        while frames
            .pop_if(|frame| frame.pasted && frame.parts.len() == 0)
            .is_some()
        {
            self.active.pop();
        }
    }

    /// The arguments of a use of `name`, one for each parameter.
    fn arguments(
        &mut self,
        frames: &mut Vec<Frame>,
        name: &Token,
        params: &[String],
        variadic: bool,
    ) -> Result<Vec<Vec<Part>>, Fault> {
        // The opening bracket.
        self.take(frames);
        let mut args = Vec::new();
        let mut current = Vec::new();
        let mut depth = 0usize;
        loop {
            let Some(part) = self.take(frames) else {
                return Err(never_closed(name));
            };
            let token = &part.token;
            if token.is_sym(")") && depth == 0 {
                break;
            }
            let takes_the_rest = variadic && args.len() + 1 == params.len();
            if token.is_sym(",") && depth == 0 && !takes_the_rest {
                args.push(std::mem::take(&mut current));
                continue;
            }
            if token.is_sym("(") {
                depth += 1;
                // The parser would refuse these brackets, and reading them
                // again for each use inside this one takes a long time.
                if depth > MAX_DEPTH {
                    return Err(Fault::too_deep(name.place()));
                }
            } else if token.is_sym(")") {
                depth -= 1;
            }
            current.push(part);
        }
        // `F()` is one empty argument, or none for a macro taking none.
        if !(params.is_empty() && args.is_empty() && current.is_empty()) {
            args.push(current);
        }
        if variadic && args.len() + 1 == params.len() {
            args.push(Vec::new());
        }
        if args.len() != params.len() {
            return Err(wrong_count(name, params, variadic, args.len()));
        }
        Ok(args)
    }

    /// Each argument by its parameter's name, with the names in it expanded.
    fn expand_arguments<'p>(
        &mut self,
        params: &'p [String],
        args: Vec<Vec<Part>>,
        place: Place,
    ) -> Result<HashMap<&'p str, Vec<Part>>, Fault> {
        if self.depth >= MAX_DEPTH {
            return Err(Fault::too_deep(place));
        }
        self.depth += 1;
        let mut named = HashMap::new();
        for (param, arg) in params.iter().zip(args) {
            named.insert(param.as_str(), self.expand(arg)?);
        }
        self.depth -= 1;
        Ok(named)
    }

    /// The text of a macro with its arguments put in. What the macro wrote
    /// counts as written at `place`, where its name was used.
    fn text(
        &mut self,
        found: &Macro,
        args: &HashMap<&str, Vec<Part>>,
        place: Place,
    ) -> Result<Vec<Part>, Fault> {
        let body = &found.body;
        let mut out = Vec::new();
        let mut i = 0;
        while i < body.len() {
            if found.variadic && joins_rest(&body[i..]) {
                let rest = args.get(REST).map_or(&[][..], Vec::as_slice);
                if !rest.is_empty() {
                    self.count(1 + rest.len(), place)?;
                    out.push(written_at(&body[i], place));
                    out.extend_from_slice(rest);
                }
                i += 4;
                continue;
            }
            let token = &body[i];
            i += 1;
            match args.get(token.text.as_str()) {
                Some(arg) if token.kind == Kind::Ident => {
                    self.count(arg.len(), place)?;
                    out.extend_from_slice(arg);
                }
                _ => {
                    self.count(1, place)?;
                    out.push(written_at(token, place));
                }
            }
        }
        Ok(out)
    }

    fn count(&mut self, tokens: usize, place: Place) -> Result<(), Fault> {
        *self.pasted += tokens;
        if *self.pasted > MAX_PASTED {
            return Err(Fault::new(
                place,
                "the #define names in this script grow into too much text",
            ));
        }
        Ok(())
    }
}

/// Whether `body` begins with `, ## __VA_ARGS__`.
fn joins_rest(body: &[Token]) -> bool {
    matches!(body, [comma, hash, second, rest, ..]
        if comma.is_sym(",")
            && hash.is_sym("#")
            && second.is_sym("#")
            && rest.kind == Kind::Ident
            && rest.text == REST)
}

fn written_at(token: &Token, place: Place) -> Part {
    Part::from(Token {
        line: place.line,
        file: place.file,
        ..token.clone()
    })
}

/// `__LINE__` as the number of its line. Any other name is left alone.
fn line_number(mut part: Part) -> Part {
    if part.token.text == "__LINE__" {
        part.token.kind = Kind::Number;
        part.token.text = part.token.line.to_string();
    }
    part
}

fn never_closed(name: &Token) -> Fault {
    Fault::new(
        name.place(),
        format!(
            "the bracket after {} is not closed before the next # line or the end of the file",
            name.text
        ),
    )
}

fn wrong_count(name: &Token, params: &[String], variadic: bool, given: usize) -> Fault {
    let (least, wanted) = if variadic {
        ("at least ", params.len() - 1)
    } else {
        ("", params.len())
    };
    let s = if wanted == 1 { "" } else { "s" };
    Fault::new(
        name.place(),
        format!(
            "{} takes {least}{wanted} argument{s} and was given {given}",
            name.text
        ),
    )
}
