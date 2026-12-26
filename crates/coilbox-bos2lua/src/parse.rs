//! BOS into a tree, with each comment attached to the statement it sat beside.
//!
//! A hand-written descent parser. It accepts keywords in any case, plus what
//! older scripts compiled with Scriptor rely on: a statement left unterminated
//! right before a closing brace or at the end of a line, a bare braced block,
//! `x++` alongside `++x`, `break` and `continue`, `sound` declarations,
//! `stop-sound`, `Mission-Command`, and a stray `)` after a condition.
//!
//! [`parse`] is for the Lua. [`parse_strict`] is for the compiler. It gives the
//! same tree, but refuses what a `.cob` cannot hold, checks that numbers fit in
//! 32 bits, and drops a fraction with a warning where `parse` rounds.

use crate::fault::{Fault, Place, Remark, MAX_DEPTH};
use crate::lex::{Kind, Token};
use crate::Precedence;

/// How many operators the values of one statement may hold. A long sum is a
/// deep tree, and whatever reads or frees that tree calls itself.
const MAX_OPERATORS: usize = 1000;

#[derive(Clone, Debug, PartialEq)]
pub struct Comment {
    pub text: String,
    pub block: bool,
    /// The file it came from, so a header's comments can be left behind.
    pub file: usize,
}

/// A name as the source spells it, and where.
#[derive(Clone, Debug)]
pub struct Word {
    pub text: String,
    pub place: Place,
}

#[derive(Debug)]
pub struct Item {
    pub kind: ItemKind,
    pub leading: Vec<Comment>,
    pub trailing: Option<Comment>,
    pub file: usize,
    /// The names the item declares, in order. A function's own name comes
    /// first, then its parameters.
    pub names: Vec<Word>,
}

#[derive(Debug)]
pub enum ItemKind {
    Pieces(Vec<String>),
    Statics(Vec<String>),
    /// `sound a, b;`, the names `play-sound` may play. The Lua plays a sound
    /// by its name, so the names are not kept.
    Sounds,
    Func(Func),
    /// A `#define` of this name.
    Define(String),
    IncludeStart(String),
    IncludeEnd,
    /// An assignment outside any function, as written. A `.cob` holds nothing
    /// but functions, so the compiler drops it and it never runs. THIS's header
    /// has two.
    Stray {
        text: String,
        line: u32,
    },
    /// Comments with nothing after them before the next item or the end.
    Comments,
}

#[derive(Debug)]
pub struct Func {
    pub name: String,
    pub params: Vec<String>,
    pub body: Vec<Stmt>,
    /// Comments after the last statement, before the closing brace.
    pub tail: Vec<Comment>,
    /// Where the function's name starts, for the linter.
    pub line: u32,
    pub file: usize,
}

#[derive(Debug)]
pub struct Stmt {
    pub kind: StmtKind,
    pub leading: Vec<Comment>,
    pub trailing: Option<Comment>,
    /// Where the statement starts, for the linter.
    pub line: u32,
    pub file: usize,
    /// Every name in the statement, in order, but not those in the statements
    /// inside it.
    pub names: Vec<Word>,
}

/// The statements that say how a piece is drawn, which the engine ignores.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hint {
    Cache,
    DontCache,
    DontShade,
    DontShadow,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Axis {
    X,
    Y,
    Z,
}

#[derive(Debug)]
pub enum StmtKind {
    Assign(String, Expr),
    Inc(String),
    Dec(String),
    If {
        cond: Expr,
        then: Vec<Stmt>,
        then_tail: Vec<Comment>,
        els: Option<(Vec<Stmt>, Vec<Comment>)>,
    },
    While {
        cond: Expr,
        body: Vec<Stmt>,
        tail: Vec<Comment>,
    },
    /// A `for` loop, any of whose three clauses may be left out. `step` is any
    /// statement, which Scriptor's own examples use to `sleep`.
    For {
        init: Option<Box<Stmt>>,
        cond: Option<Expr>,
        step: Option<Box<Stmt>>,
        body: Vec<Stmt>,
        tail: Vec<Comment>,
    },
    Block(Vec<Stmt>, Vec<Comment>),
    Call(String, Vec<Expr>),
    Start(String, Vec<Expr>),
    Spin {
        piece: String,
        axis: Axis,
        speed: Expr,
        accel: Option<Expr>,
    },
    StopSpin {
        piece: String,
        axis: Axis,
        decel: Option<Expr>,
    },
    Turn {
        piece: String,
        axis: Axis,
        dest: Expr,
        speed: Option<Expr>,
    },
    Move {
        piece: String,
        axis: Axis,
        dest: Expr,
        speed: Option<Expr>,
    },
    /// `scale`, which the engine applies to the whole piece whatever axis is
    /// written.
    Scale {
        piece: String,
        dest: Expr,
        speed: Option<Expr>,
    },
    WaitTurn(String, Axis),
    WaitMove(String, Axis),
    WaitScale(String),
    Break,
    Continue,
    EmitSfx(Expr, String),
    Sleep(Expr),
    Hide(String),
    Show(String),
    Explode(String, Expr),
    Signal(Expr),
    SetSignalMask(Expr),
    Set(Expr, Expr),
    Get(Expr),
    AttachUnit(Expr, Expr),
    DropUnit(Expr),
    Return(Option<Expr>),
    PlaySound(String, Expr),
    /// Total Annihilation: Kingdoms' `Mission-Command`, an opcode the engine
    /// does not run.
    MissionCommand(Vec<Expr>),
    Var(Vec<String>),
    /// `cache`, `dont-cache`, `dont-shade` and `dont-shadow`, which the engine
    /// ignores, and `stop-sound`, which Scriptor compiles to nothing.
    Ignored,
    /// What `parse_strict` gives for the first four of those.
    Hint(Hint, String),
    Define(String),
    Empty,
}

#[derive(Clone, Debug)]
pub enum Expr {
    /// A whole number. `parse` rounds a fraction and `parse_strict` drops it.
    Num(i64),
    /// `<x>`: the degrees as written, and the value in 65536ths of a turn.
    Angle(f64, i64),
    /// `[x]`: the elmos as written, and the value in 65536ths of an elmo.
    Linear(f64, i64),
    Name(String),
    /// A `#define` kept by name.
    Const(String),
    Get(Box<Expr>, Vec<Expr>),
    Rand(Box<Expr>, Box<Expr>),
    Not(Box<Expr>),
    Neg(Box<Expr>),
    Bin(String, Box<Expr>, Box<Expr>),
}

pub fn parse(tokens: &[Token], linear: i64, precedence: Precedence) -> Result<Vec<Item>, String> {
    let mut p = Parser::new(tokens, linear, precedence);
    p.file().map_err(|fault| fault.to_string())
}

/// What `parse_strict` read.
pub struct Strict {
    pub items: Vec<Item>,
    /// Each number that lost its fraction, as a warning.
    pub warnings: Vec<Remark>,
}

/// `tokens` should come from `preprocess_strict`.
pub fn parse_strict(tokens: &[Token]) -> Result<Strict, Fault> {
    let mut p = Parser::new(tokens, 65536, Precedence::Modern);
    p.strict = true;
    let items = p.file()?;
    Ok(Strict {
        items,
        warnings: p.warnings,
    })
}

struct Parser<'t> {
    tokens: &'t [Token],
    at: usize,
    pending: Vec<Comment>,
    last_line: u32,
    last_file: usize,
    depth: usize,
    /// Whether the statement being read is a `for` loop's last clause, which
    /// a `)` ends.
    in_step: bool,
    /// What `[1]` is in 65536ths of an elmo.
    linear: i64,
    precedence: Precedence,
    /// How many loops the statement being read is inside.
    loops: usize,
    /// The names read so far in the statement or item being read.
    names: Vec<Word>,
    /// How many operators the statement being read has so far.
    operators: usize,
    /// Whether this is `parse_strict`.
    strict: bool,
    warnings: Vec<Remark>,
}

fn comment_of(t: &Token) -> Comment {
    Comment {
        text: t.text.clone(),
        block: matches!(t.kind, Kind::Comment { block: true, .. }),
        file: t.file,
    }
}

/// One expression on its own, such as the body of a `#define`.
pub fn expression(tokens: &[Token], linear: i64, precedence: Precedence) -> Result<Expr, String> {
    let mut p = Parser::new(tokens, linear, precedence);
    let e = p.expr(0).map_err(|fault| fault.to_string())?;
    match p.peek() {
        None => Ok(e),
        Some(t) => Err(p.error(t, "the end of the expression").to_string()),
    }
}

impl<'t> Parser<'t> {
    fn new(tokens: &'t [Token], linear: i64, precedence: Precedence) -> Self {
        Parser {
            tokens,
            linear,
            precedence,
            loops: 0,
            at: 0,
            pending: Vec::new(),
            last_line: 0,
            last_file: 0,
            depth: 0,
            in_step: false,
            names: Vec::new(),
            operators: 0,
            strict: false,
            warnings: Vec::new(),
        }
    }

    /// Where the last token read was.
    fn last_place(&self) -> Place {
        Place {
            file: self.last_file,
            line: self.last_line,
        }
    }

    /// Skip comments, keeping them for the next thing that wants them.
    fn skip_comments(&mut self) {
        while let Some(t) = self.tokens.get(self.at) {
            if !t.is_comment() {
                break;
            }
            self.pending.push(comment_of(t));
            self.at += 1;
        }
    }

    fn peek(&mut self) -> Option<&'t Token> {
        self.skip_comments();
        self.tokens.get(self.at)
    }

    fn peek_at(&mut self, ahead: usize) -> Option<&'t Token> {
        self.skip_comments();
        self.tokens[self.at..]
            .iter()
            .filter(|t| !t.is_comment())
            .nth(ahead)
    }

    fn next(&mut self) -> Result<&'t Token, Fault> {
        self.skip_comments();
        let t = self.tokens.get(self.at).ok_or_else(|| {
            Fault::ran_out(
                self.last_place(),
                "the script ends in the middle of something",
            )
        })?;
        self.at += 1;
        self.last_line = t.line;
        self.last_file = t.file;
        Ok(t)
    }

    fn error(&self, t: &Token, wanted: &str) -> Fault {
        Fault::new(t.place(), format!("expected {wanted}, found `{}`", t.text))
    }

    fn deeper(&mut self) -> Result<(), Fault> {
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            return Err(Fault::too_deep(self.last_place()));
        }
        Ok(())
    }

    /// Whether the token after the next one is `s`.
    fn then_sym(&mut self, s: &str) -> bool {
        self.peek_at(1).is_some_and(|t| t.is_sym(s))
    }

    fn sym(&mut self, s: &str) -> Result<(), Fault> {
        let t = self.next()?;
        if t.is_sym(s) {
            Ok(())
        } else {
            Err(self.error(t, &format!("`{s}`")))
        }
    }

    fn eat_sym(&mut self, s: &str) -> bool {
        if self.peek().is_some_and(|t| t.is_sym(s)) {
            self.at += 1;
            true
        } else {
            false
        }
    }

    fn word(&mut self, w: &str) -> Result<(), Fault> {
        let t = self.next()?;
        if t.is_word(w) {
            Ok(())
        } else {
            Err(self.error(t, &format!("`{w}`")))
        }
    }

    fn eat_word(&mut self, w: &str) -> bool {
        if self.peek().is_some_and(|t| t.is_word(w)) {
            self.at += 1;
            true
        } else {
            false
        }
    }

    /// A hyphenated keyword such as `wait-for-turn`, given as its parts.
    fn hyphenated(&mut self, parts: &[&str]) -> Result<(), Fault> {
        for (i, part) in parts.iter().enumerate() {
            if i > 0 {
                self.sym("-")?;
            }
            self.word(part)?;
        }
        Ok(())
    }

    fn looks_like(&mut self, parts: &[&str]) -> bool {
        parts.iter().enumerate().all(|(i, part)| {
            let at = i * 2;
            self.peek_at(at).is_some_and(|t| t.is_word(part))
                && (i == 0 || self.peek_at(at - 1).is_some_and(|t| t.is_sym("-")))
        })
    }

    fn ident(&mut self) -> Result<String, Fault> {
        let t = self.next()?;
        if t.kind == Kind::Ident {
            self.note_name(t);
            Ok(t.text.clone())
        } else {
            Err(self.error(t, "a name"))
        }
    }

    fn note_name(&mut self, t: &Token) {
        self.names.push(Word {
            text: t.text.clone(),
            place: t.place(),
        });
    }

    fn leading(&mut self) -> Vec<Comment> {
        self.skip_comments();
        std::mem::take(&mut self.pending)
    }

    /// A comment on the same line as the code just read.
    fn trailing(&mut self) -> Option<Comment> {
        let t = self.tokens.get(self.at)?;
        match t.kind {
            Kind::Comment {
                own_line: false, ..
            } if t.line == self.last_line => {
                self.at += 1;
                Some(comment_of(t))
            }
            _ => None,
        }
    }

    fn file(&mut self) -> Result<Vec<Item>, Fault> {
        let mut items = Vec::new();
        loop {
            let leading = self.leading();
            let Some(t) = self.tokens.get(self.at) else {
                if !leading.is_empty() {
                    items.push(Item {
                        kind: ItemKind::Comments,
                        leading,
                        trailing: None,
                        file: self.last_file,
                        names: Vec::new(),
                    });
                }
                return Ok(items);
            };
            let file = t.file;
            self.last_file = file;
            self.operators = 0;
            // A keyword is a name when it is assigned to, or is a function.
            let keyword = !self.then_sym("=") && !self.then_sym("(");
            let kind = match t.kind {
                Kind::Define => {
                    self.at += 1;
                    self.last_line = t.line;
                    ItemKind::Define(t.text.clone())
                }
                Kind::IncludeStart => {
                    self.at += 1;
                    ItemKind::IncludeStart(t.text.clone())
                }
                Kind::IncludeEnd => {
                    self.at += 1;
                    ItemKind::IncludeEnd
                }
                _ if t.is_sym(";") => {
                    self.at += 1;
                    if !leading.is_empty() {
                        items.push(Item {
                            kind: ItemKind::Comments,
                            leading,
                            trailing: None,
                            file,
                            names: Vec::new(),
                        });
                    }
                    continue;
                }
                _ if keyword && t.is_word("piece") => {
                    self.at += 1;
                    ItemKind::Pieces(self.names(";")?)
                }
                _ if keyword && t.is_word("sound") => {
                    self.refuse(t, "sound")?;
                    self.at += 1;
                    self.names(";")?;
                    ItemKind::Sounds
                }
                _ if keyword && t.is_word("static") => {
                    self.at += 1;
                    self.sym("-")?;
                    self.word("var")?;
                    ItemKind::Statics(self.names(";")?)
                }
                Kind::Ident if self.strict && self.then_sym("=") => self.checked_stray()?,
                Kind::Ident if self.then_sym("=") => {
                    let line = t.line;
                    let mut words = Vec::new();
                    loop {
                        let t = self.next()?;
                        words.push(t.text.as_str());
                        if t.is_sym(";") {
                            break;
                        }
                    }
                    ItemKind::Stray {
                        text: words.join(" ").replace(" ;", ";"),
                        line,
                    }
                }
                Kind::Ident => ItemKind::Func(self.func()?),
                _ => return Err(self.error(t, "a piece, static-var or function")),
            };
            let trailing = self.trailing();
            items.push(Item {
                kind,
                leading,
                trailing,
                file,
                names: std::mem::take(&mut self.names),
            });
        }
    }

    /// An assignment outside any function, whose value has to make sense even
    /// though it is not kept.
    fn checked_stray(&mut self) -> Result<ItemKind, Fault> {
        let start = self.at;
        let warnings = self.warnings.len();
        let name = self.ident()?;
        let line = self.last_line;
        self.sym("=")?;
        self.expr(0)?;
        let words = self.tokens[start + 2..self.at].iter();
        let value: Vec<&str> = words.map(|t| t.text.as_str()).collect();
        self.end()?;
        // Nothing is lost by dropping a fraction from a value that is dropped.
        self.warnings.truncate(warnings);
        self.names.clear();
        Ok(ItemKind::Stray {
            text: format!("{name} = {};", value.join(" ")),
            line,
        })
    }

    /// The compiler's answer to a statement that names a sound or a mission.
    fn refuse(&self, t: &Token, what: &str) -> Result<(), Fault> {
        if !self.strict {
            return Ok(());
        }
        Err(Fault::new(
            t.place(),
            format!(
                "{what} cannot be compiled, because this kind of .cob file has no place for it"
            ),
        ))
    }

    /// Comma-separated names up to `end`, which is consumed.
    fn names(&mut self, end: &str) -> Result<Vec<String>, Fault> {
        let mut names = vec![self.ident()?];
        while self.eat_sym(",") {
            names.push(self.ident()?);
        }
        self.sym(end)?;
        Ok(names)
    }

    fn func(&mut self) -> Result<Func, Fault> {
        let name = self.ident()?;
        let line = self.last_line;
        let file = self.last_file;
        self.sym("(")?;
        let params = if self.eat_sym(")") {
            Vec::new()
        } else {
            self.names(")")?
        };
        let (body, tail) = self.braced()?;
        Ok(Func {
            name,
            params,
            body,
            tail,
            line,
            file,
        })
    }

    /// Statements between braces, with any comments before the closing one.
    fn braced(&mut self) -> Result<(Vec<Stmt>, Vec<Comment>), Fault> {
        self.sym("{")?;
        self.deeper()?;
        let mut body = Vec::new();
        loop {
            let leading = self.leading();
            match self.tokens.get(self.at) {
                Some(t) if t.is_sym("}") => {
                    self.at += 1;
                    self.last_line = t.line;
                    self.depth -= 1;
                    return Ok((body, leading));
                }
                None => return Err(Fault::ran_out(self.last_place(), "a brace is never closed")),
                _ => body.push(self.statement(leading)?),
            }
        }
    }

    /// The body of an `if`, `else` or `while`: a braced block or one statement.
    /// The `)` closing a condition, and any more after it, which Metal
    /// Factions' `.cob` files show its compiler skipped.
    fn close_condition(&mut self) -> Result<(), Fault> {
        self.sym(")")?;
        while self.eat_sym(")") {}
        Ok(())
    }

    /// A loop's body, inside which `break` and `continue` mean something.
    fn loop_body(&mut self) -> Result<(Vec<Stmt>, Vec<Comment>), Fault> {
        self.loops += 1;
        let body = self.block();
        self.loops -= 1;
        body
    }

    fn block(&mut self) -> Result<(Vec<Stmt>, Vec<Comment>), Fault> {
        if self.peek().is_some_and(|t| t.is_sym("{")) {
            self.braced()
        } else {
            self.lone_statement()
        }
    }

    fn lone_statement(&mut self) -> Result<(Vec<Stmt>, Vec<Comment>), Fault> {
        let leading = self.leading();
        self.deeper()?;
        let stmt = self.statement(leading)?;
        self.depth -= 1;
        Ok((vec![stmt], Vec::new()))
    }

    /// One clause of a `for`, or `None` for one left out.
    fn clause(&mut self) -> Result<Option<Box<Stmt>>, Fault> {
        self.deeper()?;
        let stmt = self.statement(Vec::new())?;
        self.depth -= 1;
        Ok(match stmt.kind {
            StmtKind::Empty => None,
            _ => Some(Box::new(stmt)),
        })
    }

    /// The end of a statement, which may be left out right before a closing
    /// brace, after a `for`'s last clause, whose `;` is optional, and at the
    /// end of a line, as Spring 1944's `Mine.cob` shows its compiler allowed.
    fn end(&mut self) -> Result<(), Fault> {
        let closing = if self.in_step { ")" } else { "}" };
        let line = self.last_line;
        if self.eat_sym(";")
            || self
                .peek()
                .is_some_and(|t| t.is_sym(closing) || (!self.in_step && t.line > line))
        {
            Ok(())
        } else {
            let t = self.next()?;
            Err(self.error(t, "the end of the statement"))
        }
    }

    fn statement(&mut self, leading: Vec<Comment>) -> Result<Stmt, Fault> {
        // The first token of the statement, before parsing it consumes it.
        let (line, file) = self
            .peek()
            .map(|t| (t.line, t.file))
            .unwrap_or((self.last_line, self.last_file));
        let outer_names = std::mem::take(&mut self.names);
        self.operators = 0;
        let kind = self.statement_kind()?;
        let names = std::mem::replace(&mut self.names, outer_names);
        let trailing = self.trailing();
        Ok(Stmt {
            kind,
            leading,
            trailing,
            line,
            file,
            names,
        })
    }

    fn axis(&mut self) -> Result<Axis, Fault> {
        let t = self.next()?;
        let axis = match t.text.to_ascii_lowercase().as_str() {
            "x" => Axis::X,
            "y" => Axis::Y,
            "z" => Axis::Z,
            _ => return Err(self.error(t, "an axis")),
        };
        self.sym("-")?;
        self.word("axis")?;
        Ok(axis)
    }

    fn args(&mut self) -> Result<Vec<Expr>, Fault> {
        self.sym("(")?;
        let mut args = Vec::new();
        if self.eat_sym(")") {
            return Ok(args);
        }
        loop {
            args.push(self.expr(0)?);
            if self.eat_sym(")") {
                return Ok(args);
            }
            self.sym(",")?;
        }
    }

    /// This and `term` are on the way down into whatever nests, so in a debug
    /// build every variable in them takes stack at each level. What does not
    /// nest is in functions of its own to keep them small.
    fn statement_kind(&mut self) -> Result<StmtKind, Fault> {
        let keyword = !self.then_sym("=");
        match self.peek() {
            Some(t) if t.is_sym("{") => self.bare_block(),
            Some(t) if keyword && t.is_word("if") => self.choice(),
            Some(t) if keyword && t.is_word("while") => self.while_loop(),
            Some(t) if keyword && t.is_word("for") => self.for_loop(),
            _ => self.simple(),
        }
    }

    fn bare_block(&mut self) -> Result<StmtKind, Fault> {
        let (body, tail) = self.braced()?;
        Ok(StmtKind::Block(body, tail))
    }

    /// A statement that holds no other, or one of the preprocessor's marks.
    fn simple(&mut self) -> Result<StmtKind, Fault> {
        let Some(t) = self.peek() else {
            return Err(Fault::ran_out(
                self.last_place(),
                "the script ends in the middle of a function",
            ));
        };
        if t.kind == Kind::Define {
            self.at += 1;
            return Ok(StmtKind::Define(t.text.clone()));
        }
        if matches!(t.kind, Kind::IncludeStart | Kind::IncludeEnd) {
            self.at += 1;
            return Ok(StmtKind::Empty);
        }
        if t.is_sym(";") {
            self.at += 1;
            return Ok(StmtKind::Empty);
        }
        if t.is_sym("++") || t.is_sym("--") {
            self.at += 1;
            let name = self.ident()?;
            self.end()?;
            return Ok(if t.text == "++" {
                StmtKind::Inc(name)
            } else {
                StmtKind::Dec(name)
            });
        }
        if t.kind != Kind::Ident {
            return Err(self.error(t, "a statement"));
        }

        // Any keyword can be the name of a variable.
        let kind = if self.then_sym("=") {
            self.assignment()?
        } else {
            self.by_keyword(t)?
        };
        self.end()?;
        Ok(kind)
    }

    fn choice(&mut self) -> Result<StmtKind, Fault> {
        self.at += 1;
        self.sym("(")?;
        let cond = self.expr(0)?;
        self.close_condition()?;
        let (then, then_tail) = self.block()?;
        let els = if !self.then_sym("=") && self.eat_word("else") {
            Some(self.block()?)
        } else {
            None
        };
        Ok(StmtKind::If {
            cond,
            then,
            then_tail,
            els,
        })
    }

    fn while_loop(&mut self) -> Result<StmtKind, Fault> {
        self.at += 1;
        self.sym("(")?;
        let cond = self.expr(0)?;
        self.close_condition()?;
        let (body, tail) = self.loop_body()?;
        Ok(StmtKind::While { cond, body, tail })
    }

    fn for_loop(&mut self) -> Result<StmtKind, Fault> {
        self.at += 1;
        self.sym("(")?;
        // A statement's own end reads the `;` after the first clause.
        let init = self.clause()?;
        let cond = if self.peek().is_some_and(|t| t.is_sym(";")) {
            None
        } else {
            Some(self.expr(0)?)
        };
        self.sym(";")?;
        let step = if self.peek().is_some_and(|t| t.is_sym(")")) {
            None
        } else {
            self.in_step = true;
            let step = self.clause();
            self.in_step = false;
            step?
        };
        self.sym(")")?;
        let (body, tail) = self.loop_body()?;
        Ok(StmtKind::For {
            init,
            cond,
            step,
            body,
            tail,
        })
    }

    /// What a statement's first word says it is, up to its `;`.
    fn by_keyword(&mut self, t: &'t Token) -> Result<StmtKind, Fault> {
        let word = t.text.to_ascii_lowercase();
        Ok(match word.as_str() {
            "break" | "continue" => {
                self.at += 1;
                if self.loops == 0 {
                    return Err(Fault::new(t.place(), format!("{word} outside a loop")));
                }
                if word == "break" {
                    StmtKind::Break
                } else {
                    StmtKind::Continue
                }
            }
            "return" => {
                self.at += 1;
                let value = if self.peek().is_some_and(|t| t.is_sym(";") || t.is_sym("}")) {
                    None
                } else {
                    Some(self.expr(0)?)
                };
                StmtKind::Return(value)
            }
            "call" | "start" if self.looks_like(&[&word, "script"]) => {
                self.hyphenated(&[&word, "script"])?;
                let name = self.ident()?;
                let args = self.args()?;
                if word == "call" {
                    StmtKind::Call(name, args)
                } else {
                    StmtKind::Start(name, args)
                }
            }
            "spin" => {
                self.at += 1;
                let piece = self.ident()?;
                self.word("around")?;
                let axis = self.axis()?;
                self.word("speed")?;
                let speed = self.expr(0)?;
                let accel = if self.eat_word("accelerate") {
                    Some(self.expr(0)?)
                } else {
                    None
                };
                StmtKind::Spin {
                    piece,
                    axis,
                    speed,
                    accel,
                }
            }
            "stop" if self.looks_like(&["stop", "spin"]) => {
                self.hyphenated(&["stop", "spin"])?;
                let piece = self.ident()?;
                self.word("around")?;
                let axis = self.axis()?;
                let decel = if self.eat_word("decelerate") {
                    Some(self.expr(0)?)
                } else {
                    None
                };
                StmtKind::StopSpin { piece, axis, decel }
            }
            "turn" | "move" => {
                self.at += 1;
                let piece = self.ident()?;
                self.word("to")?;
                let axis = self.axis()?;
                let dest = self.expr(0)?;
                let speed = if self.eat_word("now") {
                    None
                } else {
                    self.word("speed")?;
                    Some(self.expr(0)?)
                };
                if word == "turn" {
                    StmtKind::Turn {
                        piece,
                        axis,
                        dest,
                        speed,
                    }
                } else {
                    StmtKind::Move {
                        piece,
                        axis,
                        dest,
                        speed,
                    }
                }
            }
            "scale" => {
                self.at += 1;
                let piece = self.ident()?;
                self.word("to")?;
                self.axis()?;
                let dest = self.expr(0)?;
                let speed = if self.eat_word("now") {
                    None
                } else {
                    self.word("speed")?;
                    Some(self.expr(0)?)
                };
                StmtKind::Scale { piece, dest, speed }
            }
            "wait" if self.looks_like(&["wait", "for", "scale"]) => {
                self.hyphenated(&["wait", "for", "scale"])?;
                let piece = self.ident()?;
                self.word("along")?;
                self.axis()?;
                StmtKind::WaitScale(piece)
            }
            "stop" if self.looks_like(&["stop", "sound"]) => {
                self.refuse(t, "stop-sound")?;
                self.hyphenated(&["stop", "sound"])?;
                StmtKind::Ignored
            }
            "mission" if self.looks_like(&["mission", "command"]) => {
                self.refuse(t, "mission-command")?;
                self.hyphenated(&["mission", "command"])?;
                StmtKind::MissionCommand(self.args()?)
            }
            "wait" if self.looks_like(&["wait", "for", "turn"]) => {
                self.hyphenated(&["wait", "for", "turn"])?;
                let piece = self.ident()?;
                self.word("around")?;
                StmtKind::WaitTurn(piece, self.axis()?)
            }
            "wait" if self.looks_like(&["wait", "for", "move"]) => {
                self.hyphenated(&["wait", "for", "move"])?;
                let piece = self.ident()?;
                self.word("along")?;
                StmtKind::WaitMove(piece, self.axis()?)
            }
            "emit" if self.looks_like(&["emit", "sfx"]) => {
                self.hyphenated(&["emit", "sfx"])?;
                let kind = self.expr(0)?;
                self.word("from")?;
                StmtKind::EmitSfx(kind, self.ident()?)
            }
            "sleep" => {
                self.at += 1;
                StmtKind::Sleep(self.expr(0)?)
            }
            "hide" | "show" => {
                self.at += 1;
                let piece = self.ident()?;
                if word == "hide" {
                    StmtKind::Hide(piece)
                } else {
                    StmtKind::Show(piece)
                }
            }
            "explode" => {
                self.at += 1;
                let piece = self.ident()?;
                self.word("type")?;
                StmtKind::Explode(piece, self.expr(0)?)
            }
            "signal" => {
                self.at += 1;
                StmtKind::Signal(self.expr(0)?)
            }
            "set" if self.looks_like(&["set", "signal", "mask"]) => {
                self.hyphenated(&["set", "signal", "mask"])?;
                StmtKind::SetSignalMask(self.expr(0)?)
            }
            "set" => {
                self.at += 1;
                let id = self.expr(0)?;
                self.word("to")?;
                StmtKind::Set(id, self.expr(0)?)
            }
            "get" => StmtKind::Get(self.expr(0)?),
            "attach" if self.looks_like(&["attach", "unit"]) => {
                self.hyphenated(&["attach", "unit"])?;
                let unit = self.expr(0)?;
                self.word("to")?;
                StmtKind::AttachUnit(unit, self.expr(0)?)
            }
            "drop" if self.looks_like(&["drop", "unit"]) => {
                self.hyphenated(&["drop", "unit"])?;
                StmtKind::DropUnit(self.expr(0)?)
            }
            "play" if self.looks_like(&["play", "sound"]) => {
                self.refuse(t, "play-sound")?;
                self.hyphenated(&["play", "sound"])?;
                self.sym("(")?;
                // Quoted, or a name a `sound` declaration gave.
                let t = self.next()?;
                if !matches!(t.kind, Kind::Str | Kind::Ident) {
                    return Err(self.error(t, "a sound name"));
                }
                let name = t.text.clone();
                self.sym(",")?;
                let volume = self.expr(0)?;
                self.sym(")")?;
                StmtKind::PlaySound(name, volume)
            }
            "cache" => {
                self.at += 1;
                self.hint(Hint::Cache)?
            }
            "dont" if self.looks_like(&["dont", "cache"]) => {
                self.hyphenated(&["dont", "cache"])?;
                self.hint(Hint::DontCache)?
            }
            "dont" if self.looks_like(&["dont", "shade"]) => {
                self.hyphenated(&["dont", "shade"])?;
                self.hint(Hint::DontShade)?
            }
            "dont" if self.looks_like(&["dont", "shadow"]) => {
                self.hyphenated(&["dont", "shadow"])?;
                self.hint(Hint::DontShadow)?
            }
            "var" => {
                self.at += 1;
                let mut names = vec![self.ident()?];
                while self.eat_sym(",") {
                    names.push(self.ident()?);
                }
                StmtKind::Var(names)
            }
            _ if self.then_sym("++") => {
                let name = self.ident()?;
                self.eat_sym("++");
                StmtKind::Inc(name)
            }
            _ if self.then_sym("--") => {
                let name = self.ident()?;
                self.eat_sym("--");
                StmtKind::Dec(name)
            }
            _ => self.assignment()?,
        })
    }

    fn assignment(&mut self) -> Result<StmtKind, Fault> {
        let name = self.ident()?;
        self.sym("=")?;
        Ok(StmtKind::Assign(name, self.expr(0)?))
    }

    /// The piece after `cache` and the like.
    fn hint(&mut self, hint: Hint) -> Result<StmtKind, Fault> {
        let piece = self.ident()?;
        Ok(if self.strict {
            StmtKind::Hint(hint, piece)
        } else {
            StmtKind::Ignored
        })
    }

    fn binary_op(&mut self) -> Option<(String, u8)> {
        let t = self.peek()?;
        if !matches!(t.kind, Kind::Sym | Kind::Ident) {
            return None;
        }
        let power = crate::pp::binding(&t.text, self.precedence)?;
        let op = match t.text.to_ascii_lowercase().as_str() {
            "and" => "&&".to_string(),
            "or" => "||".to_string(),
            "xor" => "^^".to_string(),
            other => other.to_string(),
        };
        Some((op, power))
    }

    fn expr(&mut self, min: u8) -> Result<Expr, Fault> {
        self.deeper()?;
        let mut left = self.term()?;
        while let Some((op, power)) = self.binary_op() {
            if power <= min {
                break;
            }
            self.at += 1;
            self.operators += 1;
            if self.operators > MAX_OPERATORS {
                return Err(Fault::new(
                    self.last_place(),
                    format!("one statement has more than {MAX_OPERATORS} operators"),
                ));
            }
            let right = self.expr(power)?;
            left = Expr::Bin(op, Box::new(left), Box::new(right));
        }
        self.depth -= 1;
        Ok(left)
    }

    fn number(&mut self) -> Result<f64, Fault> {
        let negative = self.eat_sym("-");
        let t = self.next()?;
        let value = match t.kind {
            Kind::Number => crate::pp::parse_number(&t.text),
            _ => None,
        }
        .ok_or_else(|| self.error(t, "a number"))?;
        Ok(if negative { -value } else { value })
    }

    /// What a sign or a word such as `get` applies to.
    fn operand(&mut self) -> Result<Expr, Fault> {
        // What is in brackets is counted when it is read.
        if self.peek().is_some_and(|t| t.is_sym("(")) {
            return self.term();
        }
        self.deeper()?;
        let operand = self.term()?;
        self.depth -= 1;
        Ok(operand)
    }

    /// A number with no brackets, for the compiler.
    fn whole(&mut self, t: &Token, negative: bool) -> Result<Expr, Fault> {
        let sign = if negative { "-" } else { "" };
        let (size, exact) = whole_part(&t.text)
            .ok_or_else(|| Fault::new(t.place(), format!("`{}` is not a number", t.text)))?;
        // One that is too big for 64 bits is too big for 32.
        let value = size.map(|size| if negative { -size } else { size });
        let value = value.filter(|v| fits(*v)).ok_or_else(|| {
            Fault::new(
                t.place(),
                format!("{sign}{} does not fit in 32 bits", t.text),
            )
        })?;
        if !exact {
            self.warnings.push((
                t.place(),
                format!("{sign}{} loses its fraction and becomes {value}", t.text),
            ));
        }
        Ok(Expr::Num(value))
    }

    /// The number between `<` or `[` and the bracket that closes it, as written
    /// and multiplied up.
    fn scaled(&mut self, open: &Token) -> Result<(f64, i64), Fault> {
        let angle = open.is_sym("<");
        let v = self.number()?;
        self.sym(if angle { ">" } else { "]" })?;
        let value = crate::pp::scale_constant(angle, v, self.linear);
        if self.strict && !fits(value) {
            let what = if angle { "angle" } else { "distance" };
            return Err(Fault::new(
                open.place(),
                format!("the {what} {v} does not fit in 32 bits"),
            ));
        }
        Ok((v, value))
    }

    fn term(&mut self) -> Result<Expr, Fault> {
        let t = self.next()?;
        if t.is_sym("(") {
            self.bracketed()
        } else if t.is_word("get") {
            self.get(t)
        } else if t.is_word("rand") && self.peek().is_some_and(|t| t.is_sym("(")) {
            self.rand()
        } else if t.is_sym("!") || t.is_word("not") {
            self.operand().map(|inner| Expr::Not(Box::new(inner)))
        } else if t.is_sym("-") && !self.signed_number_follows() {
            self.operand().map(|inner| Expr::Neg(Box::new(inner)))
        } else {
            self.atom(t)
        }
    }

    /// Whether a `-` belongs to the number after it, as it does to a compiler.
    fn signed_number_follows(&mut self) -> bool {
        self.strict && self.peek().is_some_and(|t| t.kind == Kind::Number)
    }

    fn bracketed(&mut self) -> Result<Expr, Fault> {
        let inner = self.expr(0)?;
        self.sym(")")?;
        Ok(inner)
    }

    fn rand(&mut self) -> Result<Expr, Fault> {
        self.sym("(")?;
        let low = Box::new(self.expr(0)?);
        self.sym(",")?;
        let high = Box::new(self.expr(0)?);
        self.sym(")")?;
        Ok(Expr::Rand(low, high))
    }

    fn get(&mut self, t: &Token) -> Result<Expr, Fault> {
        let id = Box::new(self.operand()?);
        let args = if self.peek().is_some_and(|t| t.is_sym("(")) {
            self.args()?
        } else {
            Vec::new()
        };
        if self.strict && args.len() > 4 {
            return Err(Fault::new(
                t.place(),
                format!("get takes at most 4 values and was given {}", args.len()),
            ));
        }
        Ok(Expr::Get(id, args))
    }

    /// A value with no other value inside it.
    fn atom(&mut self, t: &'t Token) -> Result<Expr, Fault> {
        match t.kind {
            Kind::Number if self.strict => self.whole(t, false),
            Kind::Number => {
                let v =
                    crate::pp::parse_number(&t.text).ok_or_else(|| self.error(t, "a number"))?;
                Ok(Expr::Num(crate::pp::round_constant(v)))
            }
            Kind::Const => Ok(Expr::Const(t.text.clone())),
            Kind::Ident => {
                self.note_name(t);
                Ok(Expr::Name(t.text.clone()))
            }
            Kind::Sym => match t.text.as_str() {
                "-" => {
                    let number = self.next()?;
                    self.whole(number, true)
                }
                "<" => self.scaled(t).map(|(v, value)| Expr::Angle(v, value)),
                "[" => self.scaled(t).map(|(v, value)| Expr::Linear(v, value)),
                _ => Err(self.error(t, "a value")),
            },
            _ => Err(self.error(t, "a value")),
        }
    }
}

/// Whether a value is one of the numbers a word of a `.cob` can hold, taking
/// those above 2147483647 for their 32 bits.
fn fits(value: i64) -> bool {
    (i64::from(i32::MIN)..=i64::from(u32::MAX)).contains(&value)
}

/// A number's whole part, `None` when it is too big for 64 bits, and whether
/// that is all of it. `None` for something that is not a number.
fn whole_part(text: &str) -> Option<(Option<i64>, bool)> {
    if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        let value = i64::from_str_radix(hex, 16).ok();
        return (!hex.is_empty()).then_some((value, true));
    }
    let (whole, fraction) = text.split_once('.').unwrap_or((text, ""));
    if fraction.contains('.') {
        return None;
    }
    let value = if whole.is_empty() {
        Some(0)
    } else {
        whole.parse().ok()
    };
    Some((value, fraction.bytes().all(|digit| digit == b'0')))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lex::lex;

    fn items(src: &str) -> Vec<Item> {
        parse(&lex(src, 0), 65536, Precedence::Modern).unwrap()
    }

    fn body(src: &str) -> Vec<Stmt> {
        match items(src).pop().unwrap().kind {
            ItemKind::Func(f) => f.body,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn attaches_comments_to_the_statements_they_sit_by() {
        let b = body("F()\n{\n\t// before\n\tsleep 100; // after\n}");
        assert_eq!(b[0].leading[0].text, " before");
        assert_eq!(b[0].trailing.as_ref().unwrap().text, " after");
    }

    #[test]
    fn reads_keywords_in_any_case() {
        let b = body("F() { IF (a) { CALL-SCRIPT walk(); } else if (b) { Sleep 5; } }");
        let StmtKind::If {
            els: Some((els, _)),
            then,
            ..
        } = &b[0].kind
        else {
            panic!("{:?}", b[0].kind)
        };
        assert!(matches!(then[0].kind, StmtKind::Call(ref n, _) if n == "walk"));
        assert!(matches!(els[0].kind, StmtKind::If { .. }));
    }

    #[test]
    fn reads_every_motion_statement() {
        let b = body(
            "F() { turn a to z-axis <-25.0> speed <100>; move a to x-axis [1.5] now; spin a around y-axis speed <30> accelerate <5>; stop-spin a around y-axis; wait-for-turn a around x-axis; wait-for-move a along y-axis; }",
        );
        assert!(
            matches!(b[0].kind, StmtKind::Turn { axis: Axis::Z, dest: Expr::Angle(v, _), .. } if v == -25.0)
        );
        assert!(matches!(b[1].kind, StmtKind::Move { speed: None, .. }));
        assert!(matches!(b[2].kind, StmtKind::Spin { accel: Some(_), .. }));
        assert!(matches!(b[3].kind, StmtKind::StopSpin { decel: None, .. }));
        assert!(matches!(b[4].kind, StmtKind::WaitTurn(_, Axis::X)));
        assert!(matches!(b[5].kind, StmtKind::WaitMove(_, Axis::Y)));
    }

    #[test]
    fn binds_operators_as_the_compiler_does() {
        let b = body("F() { x = 1 + 2 * 3 == 7 && !y; }");
        let StmtKind::Assign(_, Expr::Bin(op, left, _)) = &b[0].kind else {
            panic!()
        };
        assert_eq!(op, "&&");
        assert!(matches!(**left, Expr::Bin(ref op, _, _) if op == "=="));
    }

    #[test]
    fn get_reads_its_arguments_only_when_they_follow_at_once() {
        let b = body("F() { x = get PIECE_XZ(base) - get HEALTH; }");
        let StmtKind::Assign(_, Expr::Bin(_, left, right)) = &b[0].kind else {
            panic!()
        };
        assert!(matches!(**left, Expr::Get(_, ref args) if args.len() == 1));
        assert!(matches!(**right, Expr::Get(_, ref args) if args.is_empty()));
    }

    #[test]
    fn an_unterminated_statement_before_a_brace_is_accepted() {
        assert_eq!(body("F() { sleep 1 }").len(), 1);
    }

    #[test]
    fn says_where_it_stopped_understanding() {
        let err = parse(&lex("F() {\n turn a;\n}", 0), 65536, Precedence::Modern).unwrap_err();
        assert!(err.contains("line 2"), "{err}");
    }

    #[test]
    fn reads_for_loops_with_any_clause_left_out() {
        let b = body(
            "F() { for (i=0;i<4;++i) { sleep 1; } for (;;) sleep 1; for (x = 0; x < 2; sleep 1000;) { } }",
        );
        let StmtKind::For {
            init: Some(init),
            cond: Some(_),
            step: Some(step),
            body,
            ..
        } = &b[0].kind
        else {
            panic!("{:?}", b[0].kind)
        };
        assert!(matches!(init.kind, StmtKind::Assign(ref n, _) if n == "i"));
        assert!(matches!(step.kind, StmtKind::Inc(ref n) if n == "i"));
        assert_eq!(body.len(), 1);
        assert!(matches!(
            b[1].kind,
            StmtKind::For {
                init: None,
                cond: None,
                step: None,
                ..
            }
        ));
        let StmtKind::For {
            step: Some(step), ..
        } = &b[2].kind
        else {
            panic!("{:?}", b[2].kind)
        };
        assert!(matches!(step.kind, StmtKind::Sleep(_)));
    }

    #[test]
    fn an_assignment_outside_any_function_is_kept_aside() {
        let items = items("static-var v;\nv = 1000;\nF() { }");
        assert!(matches!(items[0].kind, ItemKind::Statics(_)));
        assert!(
            matches!(&items[1].kind, ItemKind::Stray { text, line: 2 } if text == "v = 1000;"),
            "{:?}",
            items[1].kind
        );
        assert!(matches!(items[2].kind, ItemKind::Func(_)));
    }

    #[test]
    fn a_step_on_the_line_after_its_name_ends_at_once() {
        assert_eq!(body("F() { x\n++sleep 1; }").len(), 2);
    }

    #[test]
    fn rand_is_a_name_unless_a_bracket_follows() {
        let b = body("F() { x = rand * 2; x = Rand (1, rand); }");
        let StmtKind::Assign(_, Expr::Bin(_, left, _)) = &b[0].kind else {
            panic!("{:?}", b[0].kind)
        };
        assert!(matches!(&**left, Expr::Name(name) if name == "rand"));
        let StmtKind::Assign(_, Expr::Rand(_, high)) = &b[1].kind else {
            panic!("{:?}", b[1].kind)
        };
        assert!(matches!(&**high, Expr::Name(name) if name == "rand"));
    }

    #[test]
    fn a_keyword_can_be_assigned_to() {
        let b = body("F() { turn = 1; if = 2; }");
        assert!(matches!(&b[1].kind, StmtKind::Assign(name, Expr::Num(2)) if name == "if"));
    }

    #[test]
    fn strict_reading_tells_apart_what_the_engine_ignores() {
        let src = "F() { cache a; dont-cache a; dont-shade a; dont-shadow a; }";
        let tokens = lex(src, 0);
        let ItemKind::Func(f) = &parse_strict(&tokens).unwrap().items[0].kind else {
            panic!()
        };
        let hints = f.body.iter().map(|s| match &s.kind {
            StmtKind::Hint(hint, piece) if piece == "a" => *hint,
            other => panic!("{other:?}"),
        });
        let hints: Vec<Hint> = hints.collect();
        assert_eq!(
            hints,
            [
                Hint::Cache,
                Hint::DontCache,
                Hint::DontShade,
                Hint::DontShadow
            ]
        );
        assert!(matches!(body(src)[0].kind, StmtKind::Ignored));
    }

    #[test]
    fn only_strict_reading_drops_a_fraction() {
        let tokens = lex("F() { x = -2.7; }", 0);
        let strict = parse_strict(&tokens).unwrap();
        assert_eq!(strict.warnings.len(), 1);
        let ItemKind::Func(f) = &strict.items[0].kind else {
            panic!()
        };
        assert!(matches!(
            &f.body[0].kind,
            StmtKind::Assign(_, Expr::Num(-2))
        ));
        let StmtKind::Assign(_, Expr::Neg(inner)) = &body("F() { x = -2.7; }")[0].kind else {
            panic!()
        };
        assert!(matches!(**inner, Expr::Num(3)));
    }

    #[test]
    fn nothing_overflows_the_stack() {
        let many = 100_000;
        for open in [
            "(", "!", "- ", "not ", "get ", "get 1(", "rand(", "1 + (", "1 + ",
        ] {
            let src = format!("F() {{ x = {}1; }}", open.repeat(many));
            let tokens = lex(&src, 0);
            assert!(parse(&tokens, 65536, Precedence::Modern).is_err());
            assert!(parse(&tokens, 65536, Precedence::Scriptor).is_err());
            assert!(parse_strict(&tokens).is_err());
            assert!(expression(&tokens[5..], 65536, Precedence::Modern).is_err());
        }
        for open in [
            "{",
            "if (1) ",
            "if (1) ; else ",
            "while (1) ",
            "for (",
            "for (;;",
        ] {
            let tokens = lex(&format!("F() {{ {} }}", open.repeat(many)), 0);
            assert!(parse(&tokens, 65536, Precedence::Modern).is_err());
            assert!(parse_strict(&tokens).is_err());
        }
    }

    #[test]
    fn runaway_nesting_is_an_error_not_a_crash() {
        let src = format!("F() {{ x = {}1{}; }}", "(".repeat(5000), ")".repeat(5000));
        assert!(parse(&lex(&src, 0), 65536, Precedence::Modern)
            .unwrap_err()
            .contains("nested"));
    }
}
