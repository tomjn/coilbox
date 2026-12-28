//! The preprocessor.
//!
//! It does `#include`, `#define`, `#undef` and the conditionals.
//!
//! [`preprocess`] is for the Lua. A name standing for a number, such as
//! `#define SIG_AIM 2`, is kept as a name so the Lua can declare it once and
//! read the same way the BOS did. Anything else, such as
//! `#define ANIM_VARIABLE Moving`, is pasted in where it is used, because that
//! is the only thing it can mean. So is a macro with arguments, such as THIS's
//! `#define TRAIL(p,width,ttl,rate)`, with each use's arguments put in place
//! of its parameters.
//!
//! A name defined twice with different values cannot be one Lua local, so every
//! use of it is pasted in instead. Knowing that takes a first pass over the
//! whole script before the real one.
//!
//! [`preprocess_strict`] is for the compiler. It expands every name the way C
//! does, leaves out comments and marks, and stops at the first fault where
//! `preprocess` warns and goes on.

use crate::expand::{expand, Macro, REST};
use crate::fault::{Fault, Place, MAX_DEPTH};
use crate::lex::{lex, Kind, Token};
use crate::{Precedence, Warning};
use std::collections::{HashMap, HashSet};

/// Finds an included file: `(name as written, the including file's name)` to
/// `(the found file's name, its text)`.
pub type Resolver<'a> = dyn Fn(&str, &str) -> Option<(String, String)> + 'a;

/// A `#define` the Lua declares by name.
#[derive(Clone, Debug)]
pub struct Constant {
    pub body: Vec<Token>,
    /// In the BOS's own units, which is what every use of it means.
    pub value: i64,
}

pub struct Output {
    pub tokens: Vec<Token>,
    /// Every `#define` that became a named constant, used or not.
    pub constants: HashMap<String, Constant>,
    /// The ones something actually used.
    pub used: HashSet<String>,
    pub warnings: Vec<Warning>,
    /// The name of each file a token's `file` index stands for.
    pub files: Vec<String>,
    /// The includes that could not be found, as the script names them.
    pub missing: Vec<String>,
}

const MAX_INCLUDE_DEPTH: usize = 16;
const MAX_EXPANSION_DEPTH: usize = 32;
/// How many tokens `preprocess` may paste in, all told. It stops names that
/// double in size each time.
const MAX_PASTED: usize = 1_000_000;

/// How deep includes may nest in a strict run.
const MAX_STRICT_INCLUDE_DEPTH: usize = 100;
/// How many files, and how many bytes of them, a strict run may include. They
/// stop files that include others twice over, which double at each level.
const MAX_INCLUDES: usize = 10_000;
const MAX_INCLUDED_BYTES: usize = 16 << 20;

/// What is defined before the script starts.
const BUILTINS: [(&str, &str); 3] = [("TRUE", "1"), ("FALSE", "0"), ("UNKNOWN_UNIT_VALUE", "")];

pub fn preprocess(
    source: &str,
    name: &str,
    resolve: &Resolver,
    linear: i64,
    precedence: Precedence,
) -> Output {
    // Neither run is strict, so neither can stop at a fault.
    let mut first = Pre::new(resolve, None, linear, precedence);
    let _ = first.run(source, name, 0);
    let stable = first
        .bodies
        .into_iter()
        .filter(|(_, bodies)| bodies.len() == 1)
        .map(|(name, _)| name)
        .collect();

    let mut second = Pre::new(resolve, Some(stable), linear, precedence);
    let _ = second.run(source, name, 0);
    Output {
        tokens: second.out,
        constants: second.constants,
        used: second.used,
        warnings: second.warnings,
        files: second.files,
        missing: second.missing,
    }
}

/// The script's code with nothing left to expand, or the first fault, and the
/// name of each file a token or a fault can be in.
pub fn preprocess_strict(
    source: &str,
    name: &str,
    resolve: &Resolver,
) -> (Vec<String>, Result<Vec<Token>, Fault>) {
    let mut pre = Pre::new(resolve, None, 65536, Precedence::Modern);
    pre.strict = true;
    let result = pre.run(source, name, 0);
    (pre.files, result.map(|()| pre.out))
}

struct Cond {
    /// Where the `#if` is.
    place: Place,
    /// Whether an `#else` has been read, after which only `#endif` may come.
    ended: bool,
    parent: bool,
    taking: bool,
    done: bool,
}

struct Pre<'r, 'a> {
    resolve: &'r Resolver<'a>,
    /// `None` on the first pass, which pastes everything in.
    stable: Option<HashSet<String>>,
    /// What `[1]` is in 65536ths of an elmo.
    linear: i64,
    precedence: Precedence,
    defs: HashMap<String, Macro>,
    bodies: HashMap<String, HashSet<String>>,
    conds: Vec<Cond>,
    out: Vec<Token>,
    files: Vec<String>,
    constants: HashMap<String, Constant>,
    used: HashSet<String>,
    warnings: Vec<Warning>,
    missing: Vec<String>,
    /// Stop at a fault rather than warn, and expand names as C does.
    strict: bool,
    /// How many tokens names have grown into.
    pasted: usize,
    /// How many of `conds` were open when the current file began.
    outer_conds: usize,
    included_bytes: usize,
}

impl<'r, 'a> Pre<'r, 'a> {
    fn new(
        resolve: &'r Resolver<'a>,
        stable: Option<HashSet<String>>,
        linear: i64,
        precedence: Precedence,
    ) -> Self {
        let defs = BUILTINS
            .iter()
            .map(|(name, body)| {
                (
                    name.to_string(),
                    Macro {
                        body: lex(body, 0),
                        params: None,
                        variadic: false,
                        builtin: true,
                    },
                )
            })
            .collect();
        Pre {
            resolve,
            stable,
            linear,
            precedence,
            defs,
            bodies: HashMap::new(),
            conds: Vec::new(),
            out: Vec::new(),
            files: Vec::new(),
            constants: HashMap::new(),
            used: HashSet::new(),
            warnings: Vec::new(),
            missing: Vec::new(),
            strict: false,
            pasted: 0,
            outer_conds: 0,
            included_bytes: 0,
        }
    }

    /// A fault, in a strict run. Otherwise a warning, and reading goes on.
    fn complain(
        &mut self,
        token: &Token,
        file_name: &str,
        fault: &str,
        warning: String,
    ) -> Result<(), Fault> {
        if self.strict {
            return Err(Fault::new(token.place(), fault));
        }
        self.warnings.push(Warning::at(
            file_name.to_string(),
            token.line,
            self.is_main(file_name),
            warning,
        ));
        Ok(())
    }

    /// A fault that only a strict run minds.
    fn strictly(&self, token: &Token, fault: &str) -> Result<(), Fault> {
        if self.strict {
            return Err(Fault::new(token.place(), fault));
        }
        Ok(())
    }

    fn is_defined(&self, name: &str) -> bool {
        self.defs.contains_key(name) || (self.strict && name == "__LINE__")
    }

    fn active(&self) -> bool {
        self.conds.last().is_none_or(|c| c.parent && c.taking)
    }

    /// Whether `file_name` is the script's own file: [`self.files`][0], set
    /// once at the top of [`run`][Self::run] before anything else is read.
    fn is_main(&self, file_name: &str) -> bool {
        self.files.first().is_some_and(|f| f == file_name)
    }

    fn run(&mut self, source: &str, name: &str, depth: usize) -> Result<(), Fault> {
        let file = self.files.len();
        self.files.push(name.to_string());
        let open = self.conds.len();
        let outer_conds = std::mem::replace(&mut self.outer_conds, open);
        let tokens = lex(source, file);
        let mut i = 0;
        while i < tokens.len() {
            let token = tokens[i].clone();
            i += 1;
            match token.kind {
                Kind::Directive => self.directive(&token, name, depth)?,
                _ if !self.active() => {}
                _ if self.strict => i += self.code(&tokens[i - 1..])? - 1,
                Kind::Ident => i += self.expand(token, &tokens[i..], &mut Vec::new()),
                _ => self.out.push(token),
            }
        }
        if self.conds.len() > open {
            if self.strict {
                let place = self.conds[open].place;
                return Err(Fault::new(place, "this #if has no #endif"));
            }
            self.warnings.push(Warning::unlocated(format!(
                "{name} leaves an #if open at its end."
            )));
            self.conds.truncate(open);
        }
        self.outer_conds = outer_conds;
        Ok(())
    }

    /// Expands the code before the next directive, in a strict run. Returns
    /// how many tokens that was.
    fn code(&mut self, tokens: &[Token]) -> Result<usize, Fault> {
        let length = tokens
            .iter()
            .position(|t| t.kind == Kind::Directive)
            .unwrap_or(tokens.len());
        let code = without_comments(&tokens[..length]);
        self.out.extend(expand(code, &self.defs, &mut self.pasted)?);
        Ok(length)
    }

    fn directive(&mut self, token: &Token, file_name: &str, depth: usize) -> Result<(), Fault> {
        let mut words = lex(&token.text, token.file);
        for word in &mut words {
            word.line = token.line;
        }
        let Some(head) = words.first() else {
            return Ok(());
        };
        let what = head.text.to_ascii_lowercase();
        let rest = &words[1..];
        if matches!(what.as_str(), "elif" | "else" | "endif") {
            self.check_open(token, &what)?;
        }
        match what.as_str() {
            "ifdef" | "ifndef" | "if" => {
                let parent = self.active();
                let taking = parent && self.opening(token, &what, rest, file_name)?;
                self.conds.push(Cond {
                    place: token.place(),
                    ended: false,
                    parent,
                    taking,
                    done: taking,
                });
            }
            "elif" => {
                let decided = match self.conds.last() {
                    Some(c) => c.parent && !c.done,
                    None => false,
                };
                let taking = decided && self.condition(token, rest, file_name)?;
                if let Some(c) = self.conds.last_mut() {
                    c.taking = taking;
                    c.done |= taking;
                }
            }
            "else" => {
                if let Some(c) = self.conds.last_mut() {
                    c.taking = c.parent && !c.done;
                    c.done = true;
                    c.ended = true;
                }
            }
            "endif" => {
                if self.conds.pop().is_none() {
                    self.warnings.push(Warning::at(
                        file_name.to_string(),
                        token.line,
                        self.is_main(file_name),
                        "#endif with no #if.".to_string(),
                    ));
                }
            }
            _ if !self.active() => {}
            "define" => self.define(token, rest, file_name)?,
            "undef" => match rest.first() {
                Some(t) if t.kind == Kind::Ident => {
                    self.defs.remove(&t.text);
                }
                _ => self.strictly(token, "#undef gives no name")?,
            },
            "include" => self.include(token, rest, file_name, depth)?,
            other => self.complain(
                token,
                file_name,
                &format!("there is no directive called #{other}"),
                format!("#{other} means nothing to the converter and was skipped."),
            )?,
        }
        Ok(())
    }

    /// Whether an `#elif`, `#else` or `#endif` has an `#if` of its own file to
    /// belong to.
    fn check_open(&self, token: &Token, what: &str) -> Result<(), Fault> {
        if self.conds.len() <= self.outer_conds {
            return self.strictly(token, &format!("#{what} with no #if"));
        }
        if what != "endif" && self.conds.last().is_some_and(|c| c.ended) {
            return self.strictly(token, &format!("#{what} after an #else"));
        }
        Ok(())
    }

    /// Whether an `#if`, `#ifdef` or `#ifndef` keeps what follows it.
    fn opening(
        &mut self,
        token: &Token,
        what: &str,
        rest: &[Token],
        file_name: &str,
    ) -> Result<bool, Fault> {
        if what == "if" {
            return self.condition(token, rest, file_name);
        }
        let name = rest.first();
        if !name.is_some_and(|t| t.kind == Kind::Ident) {
            self.strictly(token, &format!("#{what} gives no name"))?;
        }
        let defined = name.is_some_and(|t| self.is_defined(&t.text));
        Ok(defined == (what == "ifdef"))
    }

    fn define(&mut self, token: &Token, rest: &[Token], file_name: &str) -> Result<(), Fault> {
        let name = match rest.first() {
            Some(t) if t.kind == Kind::Ident => t,
            _ => return self.strictly(token, "#define gives no name"),
        };
        // Looked for after the word `define`, which a name such as `fine` is in.
        let from = token.text.find(char::is_whitespace).unwrap_or(0);
        let after_name = token.text[from..]
            .find(&name.text)
            .and_then(|at| token.text[from + at + name.text.len()..].chars().next());
        // As in C, a parenthesis straight after the name, with no space, starts
        // the parameters. With a space it is the start of the body.
        let (params, body_at) = if after_name == Some('(') {
            match parameters(&rest[1..], self.strict) {
                Some((params, read)) => (Some(params), 1 + read),
                None => {
                    return self.complain(
                        token,
                        file_name,
                        &format!("could not read the arguments {} takes", name.text),
                        format!(
                            "could not read the arguments {} takes, so it was skipped.",
                            name.text
                        ),
                    );
                }
            }
        } else {
            (None, 1)
        };
        let body = rest[body_at..].to_vec();
        if self.strict {
            let variadic = params
                .as_ref()
                .is_some_and(|p| p.last().is_some_and(|last| last == REST));
            self.defs.insert(
                name.text.clone(),
                Macro {
                    body,
                    params,
                    variadic,
                    builtin: false,
                },
            );
            return Ok(());
        }
        let mut text = body
            .iter()
            .map(|t| t.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        if let Some(params) = &params {
            text = format!("({}) {text}", params.join(","));
        }
        self.bodies
            .entry(name.text.clone())
            .or_default()
            .insert(text);
        self.defs.insert(
            name.text.clone(),
            Macro {
                body,
                params,
                variadic: false,
                builtin: false,
            },
        );
        if let Some(value) = self.constant(&name.text, &mut Vec::new(), 0) {
            let body = self.defs[&name.text].body.clone();
            self.constants
                .entry(name.text.clone())
                .or_insert(Constant { body, value });
        }
        self.out.push(Token {
            kind: Kind::Define,
            text: name.text.clone(),
            line: token.line,
            file: token.file,
        });
        Ok(())
    }

    fn include(
        &mut self,
        token: &Token,
        rest: &[Token],
        file_name: &str,
        depth: usize,
    ) -> Result<(), Fault> {
        let expanded;
        let rest = if self.strict && rest.first().is_some_and(|t| t.kind == Kind::Ident) {
            expanded = expand(rest.to_vec(), &self.defs, &mut self.pasted)?;
            &expanded[..]
        } else {
            rest
        };
        let wanted = match rest.first() {
            Some(t) if t.kind == Kind::Str => t.text.clone(),
            Some(t) if t.is_sym("<") => rest[1..]
                .iter()
                .take_while(|t| !t.is_sym(">"))
                .map(|t| t.text.as_str())
                .collect(),
            _ => {
                return self.complain(
                    token,
                    file_name,
                    "#include names no file",
                    "#include names no file.".to_string(),
                );
            }
        };
        let max_depth = if self.strict {
            MAX_STRICT_INCLUDE_DEPTH
        } else {
            MAX_INCLUDE_DEPTH
        };
        if depth >= max_depth {
            return self.complain(
                token,
                file_name,
                &format!("files include one another more than {max_depth} deep"),
                format!("includes nest deeper than {max_depth}, so {wanted} was not read."),
            );
        }
        let Some((found, text)) = (self.resolve)(&wanted, file_name) else {
            self.complain(
                token,
                file_name,
                &format!("could not find {wanted}"),
                format!("could not find {wanted}, so anything it defines is missing."),
            )?;
            self.missing.push(wanted);
            return Ok(());
        };
        if self.strict {
            self.included_bytes += text.len();
            if self.files.len() > MAX_INCLUDES || self.included_bytes > MAX_INCLUDED_BYTES {
                return self.strictly(token, "this script includes too much");
            }
            return self.run(&text, &found, depth + 1);
        }
        // The marks carry the included file's index rather than the
        // includer's, so whoever reads them knows which file they bracket.
        let target = self.files.len();
        let mark = |kind| Token {
            kind,
            text: wanted.clone(),
            line: token.line,
            file: target,
        };
        self.out.push(mark(Kind::IncludeStart));
        self.run(&text, &found, depth + 1)?;
        self.out.push(mark(Kind::IncludeEnd));
        Ok(())
    }

    /// Paste in a macro, or keep it as a name if it is a constant.
    ///
    /// `after` is what follows the name, which is where a macro with arguments
    /// finds them. Returns how many of those tokens it read.
    fn expand(&mut self, token: Token, after: &[Token], stack: &mut Vec<String>) -> usize {
        let Some(m) = self.defs.get(&token.text) else {
            self.out.push(token);
            return 0;
        };
        if stack.contains(&token.text)
            || stack.len() > MAX_EXPANSION_DEPTH
            || self.pasted > MAX_PASTED
        {
            self.out.push(token);
            return 0;
        }
        // A constant inside `[ ]` or `< >` is pasted, since only a number may
        // stand there, as it does in the script that is compiled.
        if !m.builtin
            && !self.in_brackets()
            && self.constant(&token.text, &mut Vec::new(), 0).is_some()
        {
            self.mark_used(&token.text);
            self.out.push(Token {
                kind: Kind::Const,
                ..token
            });
            return 0;
        }
        let (body, read) = match m.params.clone() {
            None => (m.body.clone(), 0),
            // As in C, the name alone, with no arguments after it, is just a name.
            Some(params) => {
                let Some((mut args, read)) = arguments(after) else {
                    self.out.push(token);
                    return 0;
                };
                // `F()` is one empty argument, or none for a macro taking none.
                if params.is_empty() && args.len() == 1 && args[0].is_empty() {
                    args.clear();
                }
                if args.len() != params.len() {
                    self.warnings.push(Warning::at(
                        self.files[token.file].clone(),
                        token.line,
                        token.file == 0,
                        format!(
                            "{} takes {} arguments and was given {}, so it was left as written.",
                            token.text,
                            params.len(),
                            args.len()
                        ),
                    ));
                    self.out.push(token);
                    return 0;
                }
                (substitute(&m.body, &params, &args), read)
            }
        };
        let body: Vec<Token> = body
            .into_iter()
            .map(|t| Token {
                line: token.line,
                file: token.file,
                ..t
            })
            .collect();
        self.pasted += body.len();
        if self.pasted > MAX_PASTED {
            self.warnings.push(Warning::at(
                self.files[token.file].clone(),
                token.line,
                token.file == 0,
                "the #define names grow into too much text, so the rest are left as written."
                    .to_string(),
            ));
        }
        stack.push(token.text.clone());
        let mut i = 0;
        while i < body.len() {
            let t = body[i].clone();
            i += 1;
            if t.kind == Kind::Ident {
                i += self.expand(t, &body[i..], stack);
            } else {
                self.out.push(t);
            }
        }
        stack.pop();
        read
    }

    /// Whether the next token lands inside a `[x]` or `<x>` constant, after
    /// its opening bracket and any minus sign.
    fn in_brackets(&self) -> bool {
        let mut code = self.out.iter().rev().filter(|t| !t.is_comment());
        match code.next() {
            Some(t) if t.is_sym("[") || t.is_sym("<") => true,
            Some(t) if t.is_sym("-") => code.next().is_some_and(|t| t.is_sym("[") || t.is_sym("<")),
            _ => false,
        }
    }

    fn mark_used(&mut self, name: &str) {
        let mut waiting = vec![name.to_string()];
        while let Some(name) = waiting.pop() {
            let Some(found) = self.defs.get(&name).filter(|m| !m.builtin) else {
                continue;
            };
            if !self.used.insert(name) {
                continue;
            }
            let names = found.body.iter().filter(|t| t.kind == Kind::Ident);
            waiting.extend(names.map(|t| t.text.clone()));
        }
    }

    /// The value of a macro the Lua can keep as a named constant, if it is one:
    /// defined once, one term, and made only of numbers and other such
    /// constants. A body of more than one term, such as `1+2`, is pasted,
    /// because pasted beside a `*` it is not the value it adds up to.
    ///
    /// `depth` is how many brackets and names it is being worked out inside.
    fn constant(&self, name: &str, seen: &mut Vec<String>, depth: usize) -> Option<i64> {
        let stable = self.stable.as_ref()?;
        if !stable.contains(name) || depth >= MAX_DEPTH || seen.iter().any(|s| s == name) {
            return None;
        }
        let m = self.defs.get(name)?;
        if m.builtin || m.params.is_some() || !one_term(&m.body) {
            return None;
        }
        seen.push(name.to_string());
        let value = Eval {
            tokens: &m.body,
            at: 0,
            ident: &mut |n: &str, depth: usize| {
                let builtin = self.defs.get(n).filter(|m| m.builtin);
                match builtin {
                    Some(m) => m.body.first().and_then(|t| t.text.parse().ok()),
                    None => self.constant(n, seen, depth),
                }
            },
            brackets: Some(self.linear),
            precedence: self.precedence,
            strict: false,
            depth: depth + 1,
            too_deep: false,
            idle: false,
        }
        .all();
        value
    }

    /// An `#if` condition. Names are pasted in fully, a name nothing defines is
    /// 0, and `defined(X)` asks whether X is defined, as in C.
    fn condition(
        &mut self,
        directive: &Token,
        tokens: &[Token],
        file_name: &str,
    ) -> Result<bool, Fault> {
        let mut flat = Vec::new();
        let mut room = MAX_PASTED;
        let mut i = 0;
        while i < tokens.len() {
            let t = &tokens[i];
            if t.is_word("defined") {
                let paren = tokens.get(i + 1).is_some_and(|t| t.is_sym("("));
                let name_at = if paren { i + 2 } else { i + 1 };
                let name = tokens.get(name_at).filter(|t| t.kind == Kind::Ident);
                let closed = !paren || tokens.get(name_at + 1).is_some_and(|t| t.is_sym(")"));
                if name.is_none() || !closed {
                    self.strictly(directive, "defined needs one name after it")?;
                }
                let defined = name.is_some_and(|t| self.is_defined(&t.text));
                flat.push(number(if defined { "1" } else { "0" }));
                i = name_at + if paren { 2 } else { 1 };
                continue;
            }
            if t.kind == Kind::Ident && !self.strict {
                self.paste(t, &mut flat, &mut Vec::new(), &mut room);
            } else {
                flat.push(t.clone());
            }
            i += 1;
        }
        if self.strict {
            flat = expand(without_comments(&flat), &self.defs, &mut self.pasted)?;
        }
        let mut eval = Eval {
            tokens: &flat,
            at: 0,
            ident: &mut |_, _| Some(0),
            brackets: None,
            // The preprocessor's own arithmetic, which is C's.
            precedence: Precedence::Modern,
            strict: self.strict,
            depth: 0,
            too_deep: false,
            idle: false,
        };
        if let Some(value) = eval.all() {
            return Ok(value != 0);
        }
        if self.strict && eval.too_deep {
            return Err(Fault::too_deep(directive.place()));
        }
        self.complain(
            directive,
            file_name,
            "this condition makes no sense",
            "could not work out an #if, so it counts as false.".to_string(),
        )?;
        Ok(false)
    }

    /// Adds what a name in a condition stands for, up to `room` tokens.
    fn paste(
        &self,
        token: &Token,
        out: &mut Vec<Token>,
        stack: &mut Vec<String>,
        room: &mut usize,
    ) {
        match self.defs.get(&token.text) {
            Some(m)
                if m.params.is_none()
                    && *room >= m.body.len()
                    && stack.len() <= MAX_EXPANSION_DEPTH
                    && !stack.contains(&token.text) =>
            {
                *room -= m.body.len();
                stack.push(token.text.clone());
                for t in &m.body {
                    if t.kind == Kind::Ident {
                        self.paste(t, out, stack, room);
                    } else {
                        out.push(t.clone());
                    }
                }
                stack.pop();
            }
            _ => out.push(token.clone()),
        }
    }
}

fn without_comments(tokens: &[Token]) -> Vec<Token> {
    let code = tokens.iter().filter(|t| !t.is_comment());
    code.cloned().collect()
}

/// The names between the parentheses of `#define NAME(a, b)`, starting at the
/// opening one, and how many tokens that took. With `rest_allowed`, a `...` at
/// the end is the name [`REST`].
fn parameters(tokens: &[Token], rest_allowed: bool) -> Option<(Vec<String>, usize)> {
    if !tokens.first()?.is_sym("(") {
        return None;
    }
    if tokens.get(1)?.is_sym(")") {
        return Some((Vec::new(), 2));
    }
    let mut params = Vec::new();
    let mut i = 1;
    loop {
        if rest_allowed
            && tokens[i.min(tokens.len())..]
                .iter()
                .take(3)
                .all(|t| t.is_sym("."))
        {
            params.push(REST.to_string());
            return tokens.get(i + 3)?.is_sym(")").then_some((params, i + 4));
        }
        let name = tokens.get(i).filter(|t| t.kind == Kind::Ident)?;
        params.push(name.text.clone());
        let next = tokens.get(i + 1)?;
        i += 2;
        if next.is_sym(")") {
            return Some((params, i));
        }
        if !next.is_sym(",") {
            return None;
        }
    }
}

/// The arguments of a use of a macro with arguments: the tokens between the
/// parentheses that follow its name, split at the commas outside any inner
/// parentheses, and how many tokens that took. `None` when no parenthesis
/// follows, or one is never closed. Comments among them are dropped.
fn arguments(tokens: &[Token]) -> Option<(Vec<Vec<Token>>, usize)> {
    let mut i = 0;
    while tokens.get(i)?.is_comment() {
        i += 1;
    }
    if !tokens[i].is_sym("(") {
        return None;
    }
    i += 1;
    let mut args = vec![Vec::new()];
    let mut depth = 0;
    loop {
        let t = tokens.get(i)?;
        i += 1;
        match t.kind {
            Kind::Directive => return None,
            Kind::Comment { .. } => continue,
            _ => {}
        }
        if t.is_sym(")") && depth == 0 {
            return Some((args, i));
        }
        if t.is_sym(",") && depth == 0 {
            args.push(Vec::new());
            continue;
        }
        if t.is_sym("(") {
            depth += 1;
        } else if t.is_sym(")") {
            depth -= 1;
        }
        args.last_mut()?.push(t.clone());
    }
}

/// A macro's body with each parameter replaced by its argument.
fn substitute(body: &[Token], params: &[String], args: &[Vec<Token>]) -> Vec<Token> {
    body.iter()
        .flat_map(|t| {
            let at = (t.kind == Kind::Ident)
                .then(|| params.iter().position(|p| *p == t.text))
                .flatten();
            match at {
                Some(at) => args[at].clone(),
                None => vec![t.clone()],
            }
        })
        .collect()
}

/// Whether a macro body is one term: a number, a name, a `[x]` or `<x>`
/// constant, or something in parentheses, any of them after a minus sign.
fn one_term(body: &[Token]) -> bool {
    let code: Vec<&Token> = body.iter().filter(|t| !t.is_comment()).collect();
    let code = match code.split_first() {
        Some((first, rest)) if first.is_sym("-") => rest,
        _ => &code[..],
    };
    match code {
        [t] => matches!(t.kind, Kind::Number | Kind::Ident),
        [open, .., close] if open.is_sym("[") => close.is_sym("]") && code.len() <= 4,
        [open, .., close] if open.is_sym("<") => close.is_sym(">") && code.len() <= 4,
        [open, inner @ .., close] if open.is_sym("(") && close.is_sym(")") => {
            let mut depth = 0i32;
            inner.iter().all(|t| {
                if t.is_sym("(") {
                    depth += 1;
                } else if t.is_sym(")") {
                    depth -= 1;
                }
                depth >= 0
            })
        }
        _ => false,
    }
}

fn number(text: &str) -> Token {
    Token {
        kind: Kind::Number,
        text: text.to_string(),
        line: 0,
        file: 0,
    }
}

/// Arithmetic over tokens, with BOS's precedence. Used for `#if` and
/// for deciding whether a `#define` is a number.
pub struct Eval<'t, 'f> {
    pub tokens: &'t [Token],
    pub at: usize,
    /// The value of a bare name, if it has one, given how deep it is used.
    pub ident: &'f mut dyn FnMut(&str, usize) -> Option<i64>,
    /// Whether `<x>` and `[x]` are the BOS angle and distance constants, and
    /// if so what `[1]` is.
    pub brackets: Option<i64>,
    pub precedence: Precedence,
    /// Take only whole numbers, and an operator's word only as an operator.
    pub strict: bool,
    /// How many brackets and signs the value being read is inside.
    pub depth: usize,
    /// Set when it gave up because of `depth`.
    pub too_deep: bool,
    /// Whether the value being read is the right of an `&&` or `||` that the
    /// left has settled, where C lets a division by 0 pass.
    pub idle: bool,
}

/// Binding power by operator. Higher binds tighter, and operators that bind
/// the same are read left to right.
///
/// [`Precedence::Modern`] is C's levels, which the compiler uses.
/// [`Precedence::Scriptor`] is the five levels of Scriptor's `Compiler.cfg`: `*` and `/`, then `+` and `-`, then every
/// comparison, then `&` and `|`, then `&&` and `||`. It has no `%`, `^` or
/// `^^`, which sit with their nearest neighbours.
pub fn binding(op: &str, precedence: Precedence) -> Option<u8> {
    let op = op.to_ascii_lowercase();
    if precedence == Precedence::Scriptor {
        return Some(match op.as_str() {
            "*" | "/" | "%" => 10,
            "+" | "-" => 9,
            "<" | ">" | "<=" | ">=" | "==" | "!=" => 8,
            "&" | "^" | "|" => 6,
            "&&" | "and" | "||" | "or" | "^^" | "xor" => 3,
            _ => return None,
        });
    }
    Some(match op.as_str() {
        "*" | "/" | "%" => 10,
        "+" | "-" => 9,
        "<" | ">" | "<=" | ">=" => 8,
        "==" | "!=" => 7,
        "&" => 6,
        "^" => 5,
        "|" => 4,
        "&&" | "and" => 3,
        "||" | "or" => 2,
        "^^" | "xor" => 1,
        _ => return None,
    })
}

impl Eval<'_, '_> {
    fn all(&mut self) -> Option<i64> {
        let v = self.expr(0)?;
        (self.at == self.tokens.len()).then_some(v)
    }

    fn peek(&self) -> Option<&Token> {
        self.tokens.get(self.at)
    }

    fn expr(&mut self, min: u8) -> Option<i64> {
        let mut left = self.term()?;
        while let Some(t) = self.peek() {
            let Some(power) = (matches!(t.kind, Kind::Sym | Kind::Ident))
                .then(|| binding(&t.text, self.precedence))
                .flatten()
            else {
                break;
            };
            if power <= min {
                break;
            }
            let op = t.text.to_ascii_lowercase();
            self.at += 1;
            let settled = match op.as_str() {
                "&&" | "and" => left == 0,
                "||" | "or" => left != 0,
                _ => false,
            };
            let idle = self.idle;
            self.idle |= self.strict && settled;
            let right = self.expr(power)?;
            self.idle = idle;
            left = match apply(&op, left, right) {
                None if self.idle => 0,
                value => value?,
            };
        }
        Some(left)
    }

    /// What a bracket or a sign holds, read by `read` one level deeper.
    fn deeper(&mut self, read: impl FnOnce(&mut Self) -> Option<i64>) -> Option<i64> {
        if self.depth >= MAX_DEPTH {
            self.too_deep = true;
            return None;
        }
        self.depth += 1;
        let value = read(self);
        self.depth -= 1;
        value
    }

    fn term(&mut self) -> Option<i64> {
        let t = self.peek()?.clone();
        self.at += 1;
        match t.kind {
            Kind::Number if self.strict => whole_number(&t.text),
            Kind::Number => parse_number(&t.text).map(round_constant),
            Kind::Ident | Kind::Const if t.is_word("not") => {
                Some((self.deeper(Self::term)? == 0) as i64)
            }
            Kind::Ident if self.strict && binding(&t.text, self.precedence).is_some() => None,
            Kind::Ident | Kind::Const => (self.ident)(&t.text, self.depth),
            Kind::Sym => match t.text.as_str() {
                "(" => {
                    let v = self.deeper(|inner| inner.expr(0))?;
                    self.peek()?.is_sym(")").then_some(())?;
                    self.at += 1;
                    Some(v)
                }
                "-" => Some(self.deeper(Self::term)?.wrapping_neg()),
                "!" => Some((self.deeper(Self::term)? == 0) as i64),
                "<" | "[" if self.brackets.is_some() => {
                    let close = if t.text == "<" { ">" } else { "]" };
                    let negative = self.peek()?.is_sym("-");
                    if negative {
                        self.at += 1;
                    }
                    let n = parse_number(&self.peek()?.text)?;
                    self.at += 1;
                    self.peek()?.is_sym(close).then_some(())?;
                    self.at += 1;
                    let n = if negative { -n } else { n };
                    Some(scale_constant(
                        close == ">",
                        n,
                        self.brackets.unwrap_or(65536),
                    ))
                }
                _ => None,
            },
            _ => None,
        }
    }
}

/// A plain number rounded to a whole one, ties to even, for the Lua. The
/// compiler drops the fraction instead.
pub fn round_constant(v: f64) -> i64 {
    v.round_ties_even() as i64
}

/// `<x>` and `[x]` in the BOS's own units, truncated.
/// `linear` is what `[1]` is, which depends on the compiler: see
/// [`crate::linear_scale`].
pub fn scale_constant(angle: bool, v: f64, linear: i64) -> i64 {
    let scale = if angle { 182.0 } else { linear as f64 };
    (v * scale) as i64
}

pub fn parse_number(text: &str) -> Option<f64> {
    if let Some(hex) = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        return i64::from_str_radix(hex, 16).ok().map(|v| v as f64);
    }
    text.parse().ok()
}

/// A number with no point in it, as `#if` takes them.
fn whole_number(text: &str) -> Option<i64> {
    match text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
        Some(hex) => i64::from_str_radix(hex, 16).ok(),
        None => text.parse().ok(),
    }
}

/// One BOS operator over whole numbers, as the engine's COB interpreter does
/// it: division and remainder truncate, and the logical operators give 0 or 1.
pub fn apply(op: &str, a: i64, b: i64) -> Option<i64> {
    let bool = |v: bool| v as i64;
    Some(match op {
        "+" => a.wrapping_add(b),
        "-" => a.wrapping_sub(b),
        "*" => a.wrapping_mul(b),
        "/" => a.checked_div(b)?,
        "%" => a.checked_rem(b)?,
        "&" => a & b,
        "|" => a | b,
        "^" => a ^ b,
        "<" => bool(a < b),
        ">" => bool(a > b),
        "<=" => bool(a <= b),
        ">=" => bool(a >= b),
        "==" => bool(a == b),
        "!=" => bool(a != b),
        "&&" | "and" => bool(a != 0 && b != 0),
        "||" | "or" => bool(a != 0 || b != 0),
        "^^" | "xor" => bool((a != 0) != (b != 0)),
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(src: &str, files: &[(&str, &str)]) -> Output {
        let files: HashMap<String, String> = files
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        preprocess(
            src,
            "main.bos",
            &|name, _| files.get(name).map(|text| (name.to_string(), text.clone())),
            65536,
            Precedence::Modern,
        )
    }

    fn code(out: &Output) -> Vec<String> {
        out.tokens
            .iter()
            .filter(|t| matches!(t.kind, Kind::Ident | Kind::Number | Kind::Sym | Kind::Const))
            .map(|t| t.text.clone())
            .collect()
    }

    #[test]
    fn keeps_number_defines_as_names_and_pastes_the_rest() {
        let out = run(
            "#define SIG_AIM 2\n#define ANIM_VARIABLE Moving\nsignal SIG_AIM; x = ANIM_VARIABLE;",
            &[],
        );
        assert_eq!(
            code(&out),
            ["signal", "SIG_AIM", ";", "x", "=", "Moving", ";"]
        );
        assert_eq!(out.constants["SIG_AIM"].value, 2);
        assert!(out.used.contains("SIG_AIM"));
        assert!(!out.constants.contains_key("ANIM_VARIABLE"));
    }

    #[test]
    fn a_name_defined_two_ways_is_pasted_every_time() {
        let out = run(
            "#define SPEED 1\na = SPEED;\n#undef SPEED\n#define SPEED 2\nb = SPEED;",
            &[],
        );
        assert_eq!(code(&out), ["a", "=", "1", ";", "b", "=", "2", ";"]);
    }

    #[test]
    fn reads_includes_and_marks_where_they_start_and_end() {
        let out = run(
            "#include \"exptype.h\"\nexplode base type SHATTER | BITMAP1;",
            &[(
                "exptype.h",
                "#define SHATTER 1 // flies apart\n#define BITMAP1 256\n",
            )],
        );
        assert_eq!(out.tokens[0].kind, Kind::IncludeStart);
        assert_eq!(out.constants["BITMAP1"].value, 256);
        assert_eq!(
            code(&out),
            ["explode", "base", "type", "SHATTER", "|", "BITMAP1", ";"]
        );
    }

    #[test]
    fn evaluates_if_and_elif_like_ta_s_headers() {
        let out = run(
            "#define NUM 3\n#if NUM > 1\na;\n#if NUM >= 4\nb;\n#elif defined(NUM)\nc;\n#endif\n#else\nd;\n#endif",
            &[],
        );
        assert_eq!(code(&out), ["a", ";", "c", ";"]);
    }

    #[test]
    fn angle_and_distance_defines_are_in_bos_units() {
        let out = run(
            "#define TURN <90>\n#define STEP [1.5]\nx = TURN + STEP;",
            &[],
        );
        assert_eq!(out.constants["TURN"].value, 16380);
        assert_eq!(out.constants["STEP"].value, 98304);
    }

    #[test]
    fn a_missing_include_is_a_warning_not_a_failure() {
        let out = run("#include \"nowhere.h\"\npiece p;", &[]);
        assert!(
            out.warnings[0].to_string().contains("nowhere.h"),
            "{:?}",
            out.warnings
        );
        assert_eq!(code(&out), ["piece", "p", ";"]);
    }

    #[test]
    fn a_macro_with_arguments_pastes_them_in() {
        let out = run(
            "#define TRAIL(p,rate) call-script add(p,rate);\nTRAIL(base, get PIECE_XZ(1, 2) + 3)",
            &[],
        );
        assert_eq!(
            code(&out),
            [
                "call", "-", "script", "add", "(", "base", ",", "get", "PIECE_XZ", "(", "1", ",",
                "2", ")", "+", "3", ")", ";"
            ]
        );
        assert!(out.warnings.is_empty(), "{:?}", out.warnings);
    }

    #[test]
    fn a_macro_with_arguments_named_without_them_is_left_alone() {
        let out = run("#define F(a) a\nx = F;", &[]);
        assert_eq!(code(&out), ["x", "=", "F", ";"]);
    }

    #[test]
    fn arguments_and_bodies_can_use_other_macros() {
        let out = run(
            "#define SIG 2\n#define A(x) x + 1\n#define B(y) signal A(y) * SIG;\nB(SIG)",
            &[],
        );
        assert_eq!(code(&out), ["signal", "SIG", "+", "1", "*", "SIG", ";"]);
        assert!(out.used.contains("SIG"));
    }

    #[test]
    fn neither_way_of_reading_overflows_the_stack() {
        let many = 100_000;
        let mut sources = Vec::new();
        for (open, close) in [("(", ")"), ("!", ""), ("- ", ""), ("not ", "")] {
            let deep = format!("{}1{}", open.repeat(many), close.repeat(many));
            sources.push(format!("#define DEEP {deep}\nx = DEEP;"));
            sources.push(format!("#if {deep}\n#endif"));
        }
        for source in sources {
            read_both_ways(&source);
        }
    }

    /// Each name uses the next, through brackets or not, and is defined before
    /// it or after it.
    #[test]
    fn neither_way_of_reading_follows_names_without_end() {
        let mut sources = Vec::new();
        for (many, brackets) in [(100_000, 0), (1_000, 100)] {
            let (open, close) = ("(".repeat(brackets), ")".repeat(brackets));
            let define = |i: usize| format!("#define N{i} {open}N{}{close}\n", i + 1);
            let up: String = (0..many).map(define).collect();
            sources.push(format!("{up}#define N{many} 1\nx = N0;\n#if N0\n#endif"));
        }
        let down = (0..1_000)
            .rev()
            .map(|i| format!("#define N{i} N{}\n", i + 1));
        let down: String = down.collect();
        sources.push(format!("#define N1000 1\n{down}x = N0;"));
        for joined in ["", "+"] {
            let doubling = (0..90).map(|i| format!("#define N{i} N{0} {joined} N{0}\n", i + 1));
            let doubling: String = doubling.collect();
            sources.push(format!("{doubling}#define N90 1\nx = N0;\n#if N0\n#endif"));
        }
        for source in sources {
            read_both_ways(&source);
        }
    }

    fn read_both_ways(source: &str) {
        run(source, &[]);
        let _ = strict(source);
    }

    fn strict(src: &str) -> Result<Vec<String>, Fault> {
        let (_, tokens) = preprocess_strict(src, "main.bos", &|_, _| None);
        Ok(tokens?.into_iter().map(|t| t.text).collect())
    }

    #[test]
    fn a_strict_run_pastes_every_name_and_leaves_no_marks() {
        let src = "#define SIG 2 // why\n#define F(...) f(__LINE__, ## __VA_ARGS__)\nF(SIG); F()";
        let code = strict(src).unwrap();
        assert_eq!(code.join(" "), "f ( 3 , 2 ) ; f ( 3 )");
    }

    #[test]
    fn a_strict_run_stops_where_the_other_warns() {
        for src in [
            "\n#endif",
            "\n#else",
            "\n#include \"no.h\"",
            "\n#if )\n#endif",
            "\n#what",
        ] {
            assert_eq!(strict(src).unwrap_err().place.line, 2, "{src}");
            run(src, &[]);
        }
    }

    #[test]
    fn a_macro_with_arguments_is_never_a_named_constant() {
        let out = run("#define TWICE(a) 2\nx = TWICE(1);", &[]);
        assert!(!out.constants.contains_key("TWICE"));
        assert_eq!(code(&out), ["x", "=", "2", ";"]);
    }
}
