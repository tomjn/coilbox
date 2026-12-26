//! Lua 5.1's pattern matching, held to the same limits as the rest of a script.
//!
//! A port of the matcher in Lua 5.1.5's `lstrlib.c`, kept to its shape and its
//! names so the two can be read side by side. It answers the same, down to what
//! a zero byte in a pattern means, with three differences. It looks at the
//! [`Limits`] as it goes. It says a pattern is too complex where the C one would
//! go deeper than [`DEEPEST`]. And an error about an argument of `s:find()`
//! counts `s` as the first one, where Lua's own does not.
//!
//! [`install`] puts `find`, `match`, `gmatch` and `gsub` in a VM's `string`
//! table. The Lua half of them, in [`SHIM`], raises their errors with the
//! caller's line, and calls a replacement function itself, so that one is
//! called from Lua as any other function is.

// This file is a port of code from Lua 5.1.5, so Lua's copyright and permission
// notice stays with it. This is that notice, as it is in Lua's `lua.h`.
//
// Copyright (C) 1994-2012 Lua.org, PUC-Rio.  All rights reserved.
//
// Permission is hereby granted, free of charge, to any person obtaining
// a copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to
// permit persons to whom the Software is furnished to do so, subject to
// the following conditions:
//
// The above copyright notice and this permission notice shall be
// included in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
// EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
// IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
// CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
// TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
// SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

use std::rc::Rc;

use mlua::{Function, Lua, MultiValue, Value};

use crate::limits::Limits;

/// How many parts of a pattern may be waiting on the rest of it. Lua 5.4 has
/// this limit too, `MAXCCALLS` in its `lstrlib.c`, and there it is 200. This one
/// is what fits the stack, see `NESTED` in [`crate::limits`].
const DEEPEST: usize = 150;

/// `LUA_MAXCAPTURES`.
const CAPTURES: usize = 32;

/// How many characters are looked at between two looks at the limits.
const CHECK_EVERY: usize = 10_000;

/// Why a match stopped without an answer. Small, because every level of a match
/// hands one back.
#[derive(Clone, Copy, Debug)]
enum Stop {
    /// The pattern is wrong, in the words Lua has for it.
    Pattern(&'static str),
    /// A limit was reached, and [`Limits`] knows which.
    Limit,
}

impl From<&'static str> for Stop {
    fn from(said: &'static str) -> Self {
        Stop::Pattern(said)
    }
}

/// Why a call has no answer: words for the script, or an error to stop it.
enum Refused {
    Said(String),
    Error(mlua::Error),
}

impl From<mlua::Error> for Refused {
    fn from(error: mlua::Error) -> Self {
        Refused::Error(error)
    }
}

impl Refused {
    fn new(stop: Stop, limits: &Limits) -> Self {
        match stop {
            Stop::Pattern(said) => Refused::Said(said.to_string()),
            Stop::Limit => Refused::Error(limits.check().err().unwrap_or_else(|| {
                mlua::Error::RuntimeError("it was stopped because it reached a limit".into())
            })),
        }
    }
}

type Answer<T> = Result<T, Refused>;
type Found<T> = Result<T, Stop>;

#[derive(Clone, Copy, PartialEq)]
enum Len {
    Unfinished,
    Position,
    Of(usize),
}

/// What `MatchState` is in C. Places in the text and the pattern are indexes.
struct Match<'a> {
    text: &'a [u8],
    pattern: &'a [u8],
    captures: [(usize, Len); CAPTURES],
    level: usize,
    depth: usize,
    steps: usize,
    limits: &'a Limits,
}

fn class(c: u8, class: u8) -> bool {
    let is = match class.to_ascii_lowercase() {
        b'a' => c.is_ascii_alphabetic(),
        b'c' => c.is_ascii_control(),
        b'd' => c.is_ascii_digit(),
        b'l' => c.is_ascii_lowercase(),
        b'p' => c.is_ascii_punctuation(),
        // C's `isspace`, which takes a vertical tab.
        b's' => c.is_ascii_whitespace() || c == 0x0b,
        b'u' => c.is_ascii_uppercase(),
        b'w' => c.is_ascii_alphanumeric(),
        b'x' => c.is_ascii_hexdigit(),
        b'z' => c == 0,
        _ => return class == c,
    };
    is == class.is_ascii_lowercase()
}

impl<'a> Match<'a> {
    fn new(text: &'a [u8], pattern: &'a [u8], limits: &'a Limits) -> Self {
        // C reads a pattern up to its first zero byte.
        let end = pattern.iter().position(|&b| b == 0);
        Self {
            text,
            pattern: &pattern[..end.unwrap_or(pattern.len())],
            captures: [(0, Len::Unfinished); CAPTURES],
            level: 0,
            depth: 0,
            steps: 0,
            limits,
        }
    }

    /// The pattern's byte at `p`, or C's zero at the end of it.
    fn p(&self, p: usize) -> u8 {
        self.pattern.get(p).copied().unwrap_or(0)
    }

    fn step(&mut self, steps: usize) -> Found<()> {
        self.steps += steps;
        if self.steps >= CHECK_EVERY {
            self.steps = 0;
            self.limits.check().map_err(|_| Stop::Limit)?;
        }
        Ok(())
    }

    fn check_capture(&self, l: u8) -> Found<usize> {
        let l = usize::from(l).wrapping_sub(usize::from(b'1'));
        if l >= self.level || self.captures[l].1 == Len::Unfinished {
            return Err("invalid capture index".into());
        }
        Ok(l)
    }

    fn capture_to_close(&self) -> Found<usize> {
        (0..self.level)
            .rev()
            .find(|&l| self.captures[l].1 == Len::Unfinished)
            .ok_or_else(|| "invalid pattern capture".into())
    }

    fn class_end(&self, mut p: usize) -> Found<usize> {
        let first = self.p(p);
        p += 1;
        match first {
            b'%' => {
                if self.p(p) == 0 {
                    return Err("malformed pattern (ends with '%')".into());
                }
                Ok(p + 1)
            }
            b'[' => {
                if self.p(p) == b'^' {
                    p += 1;
                }
                loop {
                    if self.p(p) == 0 {
                        return Err("malformed pattern (missing ']')".into());
                    }
                    let c = self.p(p);
                    p += 1;
                    if c == b'%' && self.p(p) != 0 {
                        p += 1;
                    }
                    if self.p(p) == b']' {
                        return Ok(p + 1);
                    }
                }
            }
            _ => Ok(p),
        }
    }

    /// `ec` is where the `]` is.
    fn bracket_class(&self, c: u8, mut p: usize, ec: usize) -> bool {
        let mut sig = true;
        if self.p(p + 1) == b'^' {
            sig = false;
            p += 1;
        }
        loop {
            p += 1;
            if p >= ec {
                return !sig;
            }
            if self.p(p) == b'%' {
                p += 1;
                if class(c, self.p(p)) {
                    return sig;
                }
            } else if self.p(p + 1) == b'-' && p + 2 < ec {
                p += 2;
                if self.p(p - 2) <= c && c <= self.p(p) {
                    return sig;
                }
            } else if self.p(p) == c {
                return sig;
            }
        }
    }

    /// Whether the character at `s` is one of the item from `p` to `ep`.
    fn single(&mut self, s: usize, p: usize, ep: usize) -> Found<bool> {
        self.step(ep - p)?;
        let Some(&c) = self.text.get(s) else {
            return Ok(false);
        };
        Ok(match self.p(p) {
            b'.' => true,
            b'%' => class(c, self.p(p + 1)),
            b'[' => self.bracket_class(c, p, ep - 1),
            plain => plain == c,
        })
    }

    fn balance(&mut self, s: usize, p: usize) -> Found<Option<usize>> {
        let (open, close) = (self.p(p), self.p(p + 1));
        if open == 0 || close == 0 {
            return Err("unbalanced pattern".into());
        }
        if self.text.get(s) != Some(&open) {
            return Ok(None);
        }
        let mut depth = 1;
        for at in s + 1..self.text.len() {
            self.step(1)?;
            let c = self.text[at];
            if c == close {
                depth -= 1;
                if depth == 0 {
                    return Ok(Some(at + 1));
                }
            } else if c == open {
                depth += 1;
            }
        }
        Ok(None)
    }

    fn max_expand(&mut self, s: usize, p: usize, ep: usize) -> Found<Option<usize>> {
        let mut most = 0;
        while self.single(s + most, p, ep)? {
            most += 1;
        }
        for i in (0..=most).rev() {
            if let Some(end) = self.deeper(s + i, ep + 1)? {
                return Ok(Some(end));
            }
        }
        Ok(None)
    }

    fn min_expand(&mut self, mut s: usize, p: usize, ep: usize) -> Found<Option<usize>> {
        loop {
            if let Some(end) = self.deeper(s, ep + 1)? {
                return Ok(Some(end));
            }
            if !self.single(s, p, ep)? {
                return Ok(None);
            }
            s += 1;
        }
    }

    fn start_capture(&mut self, s: usize, p: usize, len: Len) -> Found<Option<usize>> {
        if self.level >= CAPTURES {
            return Err("too many captures".into());
        }
        self.captures[self.level] = (s, len);
        self.level += 1;
        let end = self.deeper(s, p)?;
        if end.is_none() {
            self.level -= 1;
        }
        Ok(end)
    }

    fn end_capture(&mut self, s: usize, p: usize) -> Found<Option<usize>> {
        let l = self.capture_to_close()?;
        self.captures[l].1 = Len::Of(s - self.captures[l].0);
        let end = self.deeper(s, p)?;
        if end.is_none() {
            self.captures[l].1 = Len::Unfinished;
        }
        Ok(end)
    }

    fn match_capture(&mut self, s: usize, l: u8) -> Found<Option<usize>> {
        let l = self.check_capture(l)?;
        let (from, len) = self.captures[l];
        // C has -2 for a position capture, and no text is that long.
        let Len::Of(len) = len else {
            return Ok(None);
        };
        self.step(len)?;
        let again = self.text.get(s..s + len) == Some(&self.text[from..from + len]);
        Ok(again.then_some(s + len))
    }

    /// [`Match::run`] for the rest of the pattern, one level deeper.
    fn deeper(&mut self, s: usize, p: usize) -> Found<Option<usize>> {
        if self.depth >= DEEPEST {
            return Err("pattern too complex".into());
        }
        self.depth += 1;
        let end = self.run(s, p);
        self.depth -= 1;
        end
    }

    /// `match` in C: where the match of the pattern from `p` on ends, for the
    /// text from `s` on.
    fn run(&mut self, mut s: usize, mut p: usize) -> Found<Option<usize>> {
        loop {
            self.step(1)?;
            match self.p(p) {
                b'(' if self.p(p + 1) == b')' => {
                    return self.start_capture(s, p + 2, Len::Position);
                }
                b'(' => return self.start_capture(s, p + 1, Len::Unfinished),
                b')' => return self.end_capture(s, p + 1),
                b'%' if self.p(p + 1) == b'b' => {
                    let Some(end) = self.balance(s, p + 2)? else {
                        return Ok(None);
                    };
                    s = end;
                    p += 4;
                    continue;
                }
                b'%' if self.p(p + 1) == b'f' => {
                    p += 2;
                    if self.p(p) != b'[' {
                        return Err("missing '[' after '%f' in pattern".into());
                    }
                    let ep = self.class_end(p)?;
                    self.step(ep - p)?;
                    let before = if s == 0 { 0 } else { self.text[s - 1] };
                    let here = self.text.get(s).copied().unwrap_or(0);
                    if self.bracket_class(before, p, ep - 1) || !self.bracket_class(here, p, ep - 1)
                    {
                        return Ok(None);
                    }
                    p = ep;
                    continue;
                }
                b'%' if self.p(p + 1).is_ascii_digit() => {
                    let Some(end) = self.match_capture(s, self.p(p + 1))? else {
                        return Ok(None);
                    };
                    s = end;
                    p += 2;
                    continue;
                }
                0 => return Ok(Some(s)),
                b'$' if self.p(p + 1) == 0 => return Ok((s == self.text.len()).then_some(s)),
                _ => {}
            }
            let ep = self.class_end(p)?;
            match self.p(ep) {
                b'?' => {
                    if self.single(s, p, ep)? {
                        if let Some(end) = self.deeper(s + 1, ep + 1)? {
                            return Ok(Some(end));
                        }
                    }
                    p = ep + 1;
                }
                b'*' => return self.max_expand(s, p, ep),
                b'+' => {
                    if !self.single(s, p, ep)? {
                        return Ok(None);
                    }
                    return self.max_expand(s + 1, p, ep);
                }
                b'-' => return self.min_expand(s, p, ep),
                _ => {
                    if !self.single(s, p, ep)? {
                        return Ok(None);
                    }
                    s += 1;
                    p = ep;
                }
            }
        }
    }

    /// The first match from `s` on, or only at `s` when `anchored`: where it
    /// starts and where it ends.
    fn first(&mut self, s: usize, anchored: bool) -> Found<Option<(usize, usize)>> {
        let last = if anchored { s } else { self.text.len() };
        for from in s..=last {
            self.level = 0;
            if let Some(end) = self.run(from, 0)? {
                return Ok(Some((from, end)));
            }
        }
        Ok(None)
    }

    /// Capture `l` of a match from `from` to `end`, which is the whole match
    /// when the pattern has no captures.
    fn capture(&self, l: usize, from: usize, end: usize) -> Found<Capture<'a>> {
        if l >= self.level {
            if l == 0 {
                return Ok(Capture::Text(&self.text[from..end]));
            }
            return Err("invalid capture index".into());
        }
        match self.captures[l] {
            (_, Len::Unfinished) => Err("unfinished capture".into()),
            (at, Len::Position) => Ok(Capture::Position(at + 1)),
            (at, Len::Of(len)) => Ok(Capture::Text(&self.text[at..at + len])),
        }
    }

    /// Put where every capture is in `out`, for `sub` to cut from the text: its
    /// first and last place, or its place and `false` for a position capture.
    fn places(&self, from: usize, end: usize, out: &mut Vec<Value>) -> Found<()> {
        for l in 0..self.level.max(1) {
            let (at, len) = match self.captures[l] {
                _ if self.level == 0 => (from, Len::Of(end - from)),
                (_, Len::Unfinished) => return Err("unfinished capture".into()),
                capture => capture,
            };
            out.push(Value::Number((at + 1) as f64));
            out.push(match len {
                Len::Of(len) => Value::Number((at + len) as f64),
                _ => Value::Boolean(false),
            });
        }
        Ok(())
    }
}

enum Capture<'a> {
    Text(&'a [u8]),
    Position(usize),
}

/// Where `find` is first in `text`, for text that is not a pattern.
fn plain(text: &[u8], find: &[u8], limits: &Limits) -> Found<Option<usize>> {
    let mut steps = 0;
    for from in 0..=text.len().saturating_sub(find.len()) {
        let same = text[from..].iter().zip(find).take_while(|(a, b)| a == b);
        let same = same.count();
        if same == find.len() {
            return Ok(Some(from));
        }
        steps += same + 1;
        if steps >= CHECK_EVERY {
            steps = 0;
            limits.check().map_err(|_| Stop::Limit)?;
        }
    }
    Ok(None)
}

/// The text `gsub` builds, which is counted for as long as it is held.
struct Built<'a> {
    text: Vec<u8>,
    limits: &'a Limits,
}

impl<'a> Built<'a> {
    fn new(limits: &'a Limits) -> Found<Self> {
        limits.keep(0).map_err(|_| Stop::Limit)?;
        let text = Vec::new();
        Ok(Self { text, limits })
    }

    fn add(&mut self, more: &[u8]) -> Found<()> {
        self.limits.keep_more(more.len()).map_err(|_| Stop::Limit)?;
        self.text.extend_from_slice(more);
        Ok(())
    }
}

impl Drop for Built<'_> {
    fn drop(&mut self) {
        self.limits.drop_kept(self.text.len());
    }
}

/// The arguments of a call from Lua, read as `lauxlib.c` reads them.
struct Args<'a> {
    lua: &'a Lua,
    name: &'static str,
    given: Vec<Value>,
}

impl Args<'_> {
    fn wrong(&self, at: usize, wanted: &str) -> Refused {
        Refused::Said(format!(
            "bad argument #{at} to '{}' ({wanted} expected, got {})",
            self.name,
            type_name(self.given.get(at - 1))
        ))
    }

    fn string(&self, at: usize) -> Answer<mlua::LuaString> {
        let value = self.given.get(at - 1).cloned().unwrap_or(Value::Nil);
        match value {
            Value::String(text) => Ok(text),
            Value::Integer(_) | Value::Number(_) => {
                let text = self.lua.coerce_string(value)?;
                text.ok_or_else(|| self.wrong(at, "string"))
            }
            _ => Err(self.wrong(at, "string")),
        }
    }

    fn integer(&self, at: usize) -> Answer<Option<i64>> {
        match self.given.get(at - 1) {
            None | Some(Value::Nil) => Ok(None),
            Some(value) => match self.lua.coerce_number(value.clone()) {
                Ok(Some(number)) => Ok(Some(number as i64)),
                _ => Err(self.wrong(at, "number")),
            },
        }
    }

    fn truthy(&self, at: usize) -> bool {
        !matches!(
            self.given.get(at - 1),
            None | Some(Value::Nil | Value::Boolean(false))
        )
    }
}

/// `luaL_typename`.
fn type_name(value: Option<&Value>) -> &'static str {
    match value {
        None => "no value",
        Some(Value::Integer(_)) => "number",
        Some(Value::LightUserData(_) | Value::Error(_)) => "userdata",
        Some(value) => value.type_name(),
    }
}

/// `str_find_aux`, for `string.find` and `string.match`.
fn find(args: &Args, find: bool, limits: &Limits) -> Answer<Vec<Value>> {
    let (text, pattern) = (args.string(1)?, args.string(2)?);
    let (text, pattern) = (&*text.as_bytes(), &*pattern.as_bytes());
    let init = args.integer(3)?.unwrap_or(1);
    let init = if init < 0 {
        (text.len() as i64).saturating_add(init).max(0) as usize
    } else {
        (init.saturating_sub(1).max(0) as usize).min(text.len())
    };
    let stop = |stop| Refused::new(stop, limits);
    let mut out = Vec::new();
    // C looks for the special characters up to the first zero byte.
    let special = |b: &&u8| b"^$*+?.([%-".contains(b);
    if find && (args.truthy(4) || !pattern.iter().take_while(|&&b| b != 0).any(|b| special(&b))) {
        if let Some(at) = plain(&text[init..], pattern, limits).map_err(stop)? {
            out.push(Value::Number((init + at + 1) as f64));
            out.push(Value::Number((init + at + pattern.len()) as f64));
            return Ok(out);
        }
    } else {
        let anchored = pattern.first() == Some(&b'^');
        let mut matching = Match::new(text, &pattern[usize::from(anchored)..], limits);
        if let Some((from, end)) = matching.first(init, anchored).map_err(stop)? {
            if find {
                out.push(Value::Number((from + 1) as f64));
                out.push(Value::Number(end as f64));
            }
            if !find || matching.level > 0 {
                matching.places(from, end, &mut out).map_err(stop)?;
            }
            return Ok(out);
        }
    }
    out.push(Value::Nil);
    Ok(out)
}

/// What `string.gmatch` and the Lua half of `string.gsub` ask for each match:
/// where the first one from `args` 3 on starts and ends, and its captures, or
/// only the first of them for `args` 5. The places count from 0, and there are
/// none when nothing matches.
fn next(args: &Args, limits: &Limits) -> Answer<Vec<Value>> {
    let (text, pattern) = (args.string(1)?, args.string(2)?);
    let (text, pattern) = (&*text.as_bytes(), &*pattern.as_bytes());
    let from = args.integer(3)?.unwrap_or(0).max(0) as usize;
    let stop = |stop| Refused::new(stop, limits);
    let mut out = Vec::new();
    if from > text.len() {
        return Ok(out);
    }
    let mut matching = Match::new(text, pattern, limits);
    if let Some((from, end)) = matching.first(from, args.truthy(4)).map_err(stop)? {
        out.push(Value::Number(from as f64));
        out.push(Value::Number(end as f64));
        if args.truthy(5) {
            matching.level = matching.level.min(1);
        }
        matching.places(from, end, &mut out).map_err(stop)?;
    }
    Ok(out)
}

/// What `string.gsub` makes of its arguments, but for the third: the text, the
/// pattern with no `^` in front, whether it had one, and how many to replace.
fn gsub_args(args: &Args) -> Answer<(mlua::LuaString, mlua::LuaString, bool, i64)> {
    let (text, mut pattern) = (args.string(1)?, args.string(2)?);
    // `luaL_optint` cuts the number to a C `int`.
    let most = args.integer(4)?.map(|most| i64::from(most as i32));
    let most = most.unwrap_or(text.as_bytes().len() as i64 + 1);
    let with = args.given.get(2);
    if !matches!(
        with,
        Some(
            Value::Integer(_)
                | Value::Number(_)
                | Value::String(_)
                | Value::Function(_)
                | Value::Table(_)
        )
    ) {
        return Err(Refused::Said(format!(
            "bad argument #3 to '{}' (string/function/table expected)",
            args.name
        )));
    }
    let anchored = pattern.as_bytes().first() == Some(&b'^');
    if anchored {
        let rest = args.lua.create_string(&pattern.as_bytes()[1..]);
        pattern = rest?;
    }
    Ok((text, pattern, anchored, most))
}

/// `string.gsub` with text to replace with.
fn gsub(args: &Args, limits: &Limits) -> Answer<Vec<Value>> {
    let (text, pattern, anchored, most) = gsub_args(args)?;
    let with = args.string(3)?;
    let (text, pattern, with) = (&*text.as_bytes(), &*pattern.as_bytes(), &*with.as_bytes());
    let built = replaced(text, pattern, anchored, most, with, limits);
    let (built, count) = built.map_err(|stop| Refused::new(stop, limits))?;
    let text = args.lua.create_string(&built.text)?;
    Ok(vec![Value::String(text), Value::Number(count as f64)])
}

/// The loop of `str_gsub`: the new text, and how many matches it replaced.
fn replaced<'a>(
    text: &[u8],
    pattern: &[u8],
    anchored: bool,
    most: i64,
    with: &[u8],
    limits: &'a Limits,
) -> Found<(Built<'a>, i64)> {
    let mut matching = Match::new(text, pattern, limits);
    let mut built = Built::new(limits)?;
    let (mut at, mut copied, mut count) = (0, 0, 0);
    while count < most {
        matching.level = 0;
        let end = matching.run(at, 0)?;
        if let Some(end) = end {
            count += 1;
            built.add(&text[copied..at])?;
            replace(&matching, with, at, end, &mut built)?;
            copied = end;
        }
        match end {
            Some(end) if end > at => at = end,
            _ if at < text.len() => at += 1,
            _ => break,
        }
        if anchored {
            break;
        }
    }
    built.add(&text[copied..])?;
    Ok((built, count))
}

/// `add_s`: put `with` in `built`, with the captures it names.
fn replace(matching: &Match, with: &[u8], s: usize, e: usize, built: &mut Built) -> Found<()> {
    let mut rest = with;
    while let Some(at) = rest.iter().position(|&b| b == b'%') {
        built.add(&rest[..at])?;
        // C reads the zero byte after the text when a `%` is the last of it.
        let named = rest.get(at + 1).copied().unwrap_or(0);
        rest = rest.get(at + 2..).unwrap_or(&[]);
        match named {
            b'0' => built.add(&matching.text[s..e])?,
            b'1'..=b'9' => match matching.capture(usize::from(named - b'1'), s, e)? {
                Capture::Text(text) => built.add(text)?,
                Capture::Position(at) => built.add(at.to_string().as_bytes())?,
            },
            other => built.add(&[other])?,
        }
    }
    built.add(rest)
}

/// The functions scripts call. Each Rust one answers an error's text or nil,
/// and then what it found.
const SHIM: &str = r#"
local find, match, next, gsub, gsub_args = ...
local string, error, select, type = string, error, select, type
local sub, concat = string.sub, table.concat

local function answered(said, ...)
  if said then error(said, 3) end
  return ...
end

-- The captures at the places given, each a first and a last one.
local function taken(text, from, to, ...)
  if not from then return end
  if to then from = sub(text, from, to) end
  if (...) then return from, taken(text, ...) end
  return from
end

local function found_at(text, said, from, to, ...)
  if said then error(said, 3) end
  if (...) then return from, to, taken(text, ...) end
  return from, to
end
function string.find(...) return found_at((...), find(...)) end

local function matched(text, said, ...)
  if said then error(said, 3) end
  if (...) then return taken(text, ...) end
  return nil
end
function string.match(...) return matched((...), match(...)) end

function string.gmatch(...)
  local said, text, pattern = gsub_args("gmatch", ...)
  if said then error(said, 2) end
  local at = 0
  local function found(said, from, to, ...)
    if said then error(said, 3) end
    if not from then return end
    at = to == from and to + 1 or to
    return taken(text, ...)
  end
  return function() return found(next(text, pattern, at)) end
end
string.gfind = string.gmatch

function string.gsub(...)
  local _, _, with, _ = ...
  local kind = type(with)
  if kind ~= "function" and kind ~= "table" then return answered(gsub(...)) end
  local said, text, pattern, anchored, most = gsub_args("gsub", ...)
  if said then error(said, 2) end

  local parts, size = {}, 0
  local at, copied, count = 0, 0, 0
  -- Replaces one match, and answers whether to look for another.
  local function replaced(said, from, to, ...)
    if said then error(said, 3) end
    if not from then return false end
    count = count + 1
    local value
    if kind == "table" then value = with[(taken(text, ...))] else value = with(taken(text, ...)) end
    if not value then
      value = sub(text, from + 1, to)
    elseif type(value) ~= "string" and type(value) ~= "number" then
      error("invalid replacement value (a " .. type(value) .. ")", 3)
    end
    parts[size + 1] = sub(text, copied + 1, from)
    parts[size + 2] = value
    size = size + 2
    copied = to
    at = to == from and to + 1 or to
    return not anchored
  end
  while count < most and replaced(next(text, pattern, at, anchored, kind == "table")) do end
  parts[size + 1] = sub(text, copied + 1)
  return concat(parts), count
end
"#;

/// Put the four functions in the `string` table of `lua`, held to `limits`.
pub(crate) fn install(lua: &Lua, limits: &Rc<Limits>) -> mlua::Result<()> {
    let add = |name: &'static str, run: fn(&Args, &Limits) -> Answer<Vec<Value>>| {
        let limits = Rc::clone(limits);
        lua.create_function(move |lua, given: MultiValue| {
            limits.check()?;
            let given = given.into_iter().collect();
            answer(lua, run(&Args { lua, name, given }, &limits))
        })
    };
    let held = Rc::clone(limits);
    let gsub_args = lua.create_function(move |lua, mut given: MultiValue| {
        held.check()?;
        let name = match given.pop_front() {
            Some(Value::String(name)) if name.as_bytes() == b"gmatch" => "gmatch",
            _ => "gsub",
        };
        let mut given: Vec<Value> = given.into_iter().collect();
        if name == "gmatch" {
            // It takes only two, and `^` means nothing to it.
            given.truncate(2);
            let args = Args { lua, name, given };
            let both = args.string(1).and_then(|text| Ok((text, args.string(2)?)));
            return answer(
                lua,
                both.map(|(text, pattern)| vec![Value::String(text), Value::String(pattern)]),
            );
        }
        let read = gsub_args(&Args { lua, name, given });
        answer(
            lua,
            read.map(|(text, pattern, anchored, most)| {
                vec![
                    Value::String(text),
                    Value::String(pattern),
                    Value::Boolean(anchored),
                    Value::Number(most as f64),
                ]
            }),
        )
    })?;
    let functions: (Function, Function, Function, Function, Function) = (
        add("find", |args, limits| find(args, true, limits))?,
        add("match", |args, limits| find(args, false, limits))?,
        add("gmatch", next)?,
        add("gsub", gsub)?,
        gsub_args,
    );
    lua.load(SHIM).set_name("springlua:pattern").call(functions)
}

fn answer(lua: &Lua, found: Answer<Vec<Value>>) -> mlua::Result<MultiValue> {
    let (said, found) = match found {
        Ok(found) => (Value::Nil, found),
        Err(Refused::Said(said)) => (Value::String(lua.create_string(said)?), Vec::new()),
        Err(Refused::Error(error)) => return Err(error),
    };
    Ok(std::iter::once(said).chain(found).collect())
}

#[cfg(test)]
mod tests {
    use mlua::{LuaOptions, StdLib};

    use super::*;
    use crate::SpringLua;

    /// One call, and everything it answers or the error it gives, as text.
    const CALL: &str = r##"
    local op, text, pattern, extra, more = ...
    local function show(...)
      local out = {}
      for i = 1, select("#", ...) do
        local value = select(i, ...)
        out[i] = type(value) .. " " .. tostring(value)
      end
      return table.concat(out, "\n")
    end
    return show(pcall(function()
      if op == "gmatch" then
        local all = {}
        for a, b, c in string.gmatch(text, pattern) do
          all[#all + 1] = show(a, b, c)
        end
        return table.concat(all, "\n--\n")
      elseif op == "gsub function" then
        local calls = {}
        local out, n = string.gsub(text, pattern, function(...)
          calls[#calls + 1] = show(...)
          if #calls % 3 == 0 then return end
          return #calls % 3 == 1 and #calls or "<" .. tostring((...)) .. ">"
        end, more)
        return out, n, table.concat(calls, "\n--\n")
      elseif op == "gsub table" then
        -- Not a tail call, which would leave an error no line to name.
        local out, n = string.gsub(text, pattern, { a = "x", b = false, ab = 12, [1] = "one" }, more)
        return out, n
      end
      local a, b, c, d, e = string[op](text, pattern, extra, more)
      return a, b, c, d, e
    end))
    "##;

    /// What a call is given after the pattern.
    #[derive(Clone, Copy, Debug)]
    enum More<'a> {
        Nothing,
        Text(&'a [u8]),
        Number(f64),
        True,
    }

    /// A VM with Lua's own functions, and one with these.
    struct Both([(Lua, Function); 2]);

    impl Both {
        fn new() -> Self {
            Both([false, true].map(|ours| {
                let lua = Lua::new_with(StdLib::STRING | StdLib::TABLE, LuaOptions::default());
                let lua = lua.unwrap();
                if ours {
                    install(&lua, &Rc::new(Limits::default())).unwrap();
                }
                let call = lua.load(CALL).set_name("call").into_function().unwrap();
                (lua, call)
            }))
        }

        /// What both answer to the same call, which has to be the same.
        fn call(&self, op: &str, text: &[u8], pattern: &[u8], more: [More; 2]) -> String {
            let [real, ours] = [0, 1].map(|which| {
                let (lua, call) = &self.0[which];
                let value = |more: More| match more {
                    More::Nothing => Value::Nil,
                    More::Text(text) => Value::String(lua.create_string(text).unwrap()),
                    More::Number(number) => Value::Number(number),
                    More::True => Value::Boolean(true),
                };
                let said: mlua::LuaString = call
                    .call((
                        op,
                        lua.create_string(text).unwrap(),
                        lua.create_string(pattern).unwrap(),
                        value(more[0]),
                        value(more[1]),
                    ))
                    .unwrap();
                said.to_string_lossy()
            });
            let shown = |bytes: &[u8]| String::from_utf8_lossy(bytes).into_owned();
            assert_eq!(
                real,
                ours,
                "{op} {:?} {:?} {more:?}",
                shown(text),
                shown(pattern)
            );
            ours
        }

        /// Every function on the same text and pattern.
        fn every(&self, text: &[u8], pattern: &[u8], with: &[u8], number: f64) {
            use More::{Nothing, Number, Text, True};
            self.call("find", text, pattern, [Nothing, Nothing]);
            self.call("find", text, pattern, [Number(number), Nothing]);
            self.call("find", text, pattern, [Number(number), True]);
            self.call("match", text, pattern, [Number(number), Nothing]);
            self.call("gmatch", text, pattern, [Nothing, Nothing]);
            self.call("gsub", text, pattern, [Text(with), Nothing]);
            self.call("gsub", text, pattern, [Text(with), Number(number)]);
            self.call("gsub function", text, pattern, [Nothing, Nothing]);
            self.call("gsub function", text, pattern, [Nothing, Number(number)]);
            self.call("gsub table", text, pattern, [Nothing, Nothing]);
        }
    }

    /// Numbers that look random and are the same on every run.
    struct Dice(u64);

    impl Dice {
        fn roll(&mut self, sides: usize) -> usize {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 16) as usize % sides
        }

        fn pick(&mut self, from: &[&'static [u8]], most: usize) -> Vec<u8> {
            (0..self.roll(most + 1))
                .flat_map(|_| from[self.roll(from.len())])
                .copied()
                .collect()
        }
    }

    const TEXTS: &[&[u8]] = &[
        b"a", b"a", b"b", b"ab", b" ", b"1", b"(", b")", b"[", b"]", b"%", b"-", b"\n", b"\0",
        b"\x0b", b"\xe9", b"X", b"_", b"^", b"$",
    ];
    const PATTERNS: &[&[u8]] = &[
        b"a", b"a", b"b", b".", b"(", b")", b"()", b"(a)", b"(.-)", b"*", b"+", b"-", b"?", b"^",
        b"$", b"%", b"%a", b"%A", b"%d", b"%s", b"%S", b"%w", b"%W", b"%p", b"%c", b"%u", b"%l",
        b"%x", b"%z", b"%1", b"%2", b"%0", b"%b()", b"%bab", b"%f[%w]", b"%f[^a]", b"%f", b"%b",
        b"[ab]", b"[^ab]", b"[a-c]", b"[%w_]", b"[^%s]", b"[]]", b"[^]]", b"[a-]", b"[%a-z]", b"[",
        b"]", b"\0", b"%%", b"%.", b"\xe9", b" ",
    ];
    const WITH: &[&[u8]] = &[b"x", b"%0", b"%1", b"%2", b"%%", b"%", b"%a", b"", b"\0"];

    fn compare_random(calls: usize, seed: u64) {
        let (both, mut dice) = (Both::new(), Dice(seed));
        for _ in 0..calls {
            let text = dice.pick(TEXTS, 12);
            let pattern = dice.pick(PATTERNS, 6);
            let with = dice.pick(WITH, 3);
            let number = dice.roll(20) as f64 - 8.0;
            both.every(&text, &pattern, &with, number);
        }
    }

    #[test]
    fn the_answers_are_those_of_luas_own_functions() {
        compare_random(5_000, 0x2545_F491_4F6C_DD1D);
    }

    #[test]
    fn wrong_arguments_give_luas_own_errors() {
        for src in [
            "string.find()",
            "string.find('a')",
            "string.find(nil, 'a')",
            "string.find('a', {})",
            "string.find('a', 'a', 'x')",
            "string.find(12, 2)",
            "string.find('a1', 1, '1')",
            "string.match(true, 'a')",
            "string.gmatch('a')",
            "string.gmatch(12, '%d')()",
            "string.gmatch('a', '[')()",
            "string.gsub('a')",
            "string.gsub('a', 'a')",
            "string.gsub('a', 'a', true)",
            "string.gsub('a', 'a', 'b', {})",
            "string.gsub('a', 'a', 'b', '1')",
            "string.gsub('a', 'a', 12)",
            "string.gsub('aa', 'a', 'b', 2^32 + 1)",
            "string.gsub('a', '[', print)",
            "string.gsub('a', 'a', function() return {} end)",
            "string.gsub('a', 'a', function() error('no', 0) end)",
            "string.gsub('a', '(a', print)",
            "string.gsub('ab', '(a)(b)', setmetatable({}, { __index = function(_, k) return k .. k end }))",
        ] {
            let src = format!(
                "local ok, a, b, c = pcall(function()\n local a, b, c = {src}\n return a, b, c\nend)
                 return tostring(ok) .. ' ' .. tostring(a) .. ' ' .. tostring(b) .. ' ' .. tostring(c)"
            );
            let [real, ours] = Both::new()
                .0
                .map(|(lua, _)| lua.load(&src).set_name("a").eval::<String>().unwrap());
            assert_eq!(real, ours, "{src}");
        }
    }

    #[test]
    fn an_error_a_replacement_function_throws_is_passed_on_as_it_is() {
        let (lua, _) = &Both::new().0[1];
        lua.load(
            "local thrown = {}
             local ok, said = pcall(string.gsub, 'a', 'a', function() error(thrown) end)
             assert(ok == false and said == thrown)",
        )
        .exec()
        .unwrap();
    }

    #[test]
    fn a_pattern_may_be_long_but_not_deep() {
        let both = Both::new();
        let long = "a".repeat(100_000);
        both.call(
            "find",
            long.as_bytes(),
            format!("{long}$").as_bytes(),
            [More::Nothing; 2],
        );
        let (lua, _) = &both.0[1];
        let run = |deep: usize| {
            lua.load(format!(
                "return (string.find('b', string.rep('a*', {deep})))"
            ))
            .eval::<Option<i64>>()
        };
        assert_eq!(run(DEEPEST).unwrap(), Some(1));
        let said = run(DEEPEST + 1).unwrap_err().to_string();
        assert!(said.contains("pattern too complex"), "{said}");
    }

    #[test]
    fn a_match_stops_at_a_limit() {
        let text = "a".repeat(CHECK_EVERY + 1);
        let limits = Limits::default();
        limits.keep(limits.memory()).unwrap_err();
        for (pattern, find) in [("a*b", true), ("%bab", false), ("ab", true)] {
            let stopped = if find && pattern == "ab" {
                plain(text.as_bytes(), pattern.as_bytes(), &limits).err()
            } else {
                Match::new(text.as_bytes(), pattern.as_bytes(), &limits)
                    .first(0, false)
                    .err()
            };
            assert!(matches!(stopped, Some(Stop::Limit)), "{pattern}");
        }
    }

    #[test]
    fn a_gsub_after_ones_that_were_stopped_still_runs() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        lua.set_memory_limit(1 << 20).unwrap();
        let src = "return { (string.gsub(('a'):rep(COUNT), 'a', ('x'):rep(100000))) }";
        for _ in 0..11 {
            lua.eval_value(&src.replace("COUNT", "20"), "a.lua")
                .unwrap_err();
        }
        lua.eval_value(&src.replace("COUNT", "2"), "a.lua").unwrap();
    }

    #[test]
    fn text_gsub_builds_counts_as_memory() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        lua.set_memory_limit(1 << 20).unwrap();
        let src = "local x = string.rep('x', 65536)
                   local all = {}
                   for i = 1, COUNT do all[i] = (string.gsub('aaaa', 'a', x)) end
                   return { #all }";
        lua.eval_value(&src.replace("COUNT", "2"), "a.lua").unwrap();
        let src = "return { (string.gsub(string.rep('a', 20), 'a', string.rep('x', 65536))) }";
        let said = lua.eval_value(src, "a.lua").unwrap_err().to_string();
        assert!(said.contains("needs more than 1 MB"), "{said}");
    }
}
