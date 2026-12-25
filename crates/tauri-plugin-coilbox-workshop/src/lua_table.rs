//! Reading a Lua table of plain data without a Lua VM.
//!
//! A `tweakunits` payload is one table of unit fields, and it comes from
//! whoever set up the battle. [`read`] turns such a table into JSON by reading
//! the text, so nothing in it can run. It knows nested tables, the three ways
//! to write a key, the three ways to write a string, numbers, `true`, `false`,
//! `nil` and comments. A name on its own reads as `nil`, which is what Lua
//! makes of a name nobody set. A widely used Beyond All Reason tweak has one,
//! `pulsespeed = q8`, and the game loads the rest of it. Any other Lua, such as
//! a call, a sum or a name that the game sets (see [`GLOBALS`]), makes the
//! whole table unreadable.
//!
//! The rules are Lua 5.1's own (`llex.c` and `lparser.c`), and the result has
//! the shape `SpringLua::eval_expr_value` gives the same table. The tests hold
//! the two side by side.

use crate::lua::is_lua_identifier;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::ops::RangeFrom;

/// How many tables may sit inside each other.
///
/// The deepest of 18 real payloads, from replays and public collections, is 6. The upper bound is `serde_json`, which reads a project back and stops
/// at 128.
const MAX_DEPTH: usize = 100;

/// Whole numbers past this print with an exponent in Lua 5.1 (`%.14g`), so
/// they would not cross as the key the author wrote.
const MAX_INDEX: f64 = 1e14;

/// How many listed values Lua 5.1 gathers before it stores them in the table
/// (`LFIELDS_PER_FLUSH` in `lopcodes.h`).
const LISTED_AT_ONCE: usize = 50;

/// The names that have a value where a game reads its tweaks, so none of them
/// reads as `nil`.
///
/// From the Recoil engine at a4fd58bb: the base, math, table and string
/// libraries that `LuaLibs::OpenSynced` opens, less what `LuaParser::SetupEnv`
/// takes away, and what `SetupEnv` adds. The last line is what the engine's own
/// `gamedata` files (`defs.lua`, `unitdefs.lua`, `VFSUtils.lua`) have set by
/// the time `unitdefs_post.lua` runs. A game can set more.
#[rustfmt::skip]
const GLOBALS: &[&str] = &[
    "_G", "_VERSION", "assert", "coroutine", "error", "getfenv", "getmetatable", "ipairs", "load",
    "loadstring", "math", "next", "pairs", "pcall", "print", "rawequal", "rawget", "rawset",
    "select", "setfenv", "setmetatable", "string", "table", "tonumber", "tostring", "type",
    "unpack", "xpcall",
    "DontMessWithMyCase", "Encoding", "Engine", "Game", "LOG", "Script", "Spring", "VFS",
    "DEFS", "RecursiveFileSearch", "Shared", "UnitDefs",
];

/// The text is not a table of plain data.
struct NotData;

type Read<T> = Result<T, NotData>;

/// A table key. Lua holds `1` and `"1"` as two keys.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
enum Key {
    Index(i64),
    Name(String),
}

/// A number, a string or a word, before it is known to be a key or a value.
enum Scalar {
    Nil,
    Bool(bool),
    Number(f64),
    Text(String),
}

/// Read `src` as one table of plain data, with nothing but blanks and comments
/// around it. `None` when it is anything else.
///
/// A list crosses as an array. Any other table, an empty one included, crosses
/// as an object with its number keys written as strings, because JSON has no
/// number keys.
pub fn read(src: &str) -> Option<Value> {
    let mut reader = Reader {
        src: src.as_bytes(),
        pos: 0,
    };
    let table = reader.whole_table().ok()?;
    Some(table)
}

struct Reader<'a> {
    src: &'a [u8],
    pos: usize,
}

impl Reader<'_> {
    fn whole_table(&mut self) -> Read<Value> {
        self.skip_blanks()?;
        self.expect(b'{')?;
        let table = self.table(1)?;
        self.skip_blanks()?;
        if self.pos == self.src.len() {
            Ok(table)
        } else {
            Err(NotData)
        }
    }

    fn peek(&self) -> Option<u8> {
        self.src.get(self.pos).copied()
    }

    /// Step over `byte` if it is next.
    fn take(&mut self, byte: u8) -> bool {
        let found = self.peek() == Some(byte);
        self.pos += usize::from(found);
        found
    }

    fn expect(&mut self, byte: u8) -> Read<()> {
        if self.take(byte) {
            Ok(())
        } else {
            Err(NotData)
        }
    }

    /// Step over every byte `wanted` accepts, and return them.
    fn take_while(&mut self, wanted: impl Fn(u8) -> bool) -> &[u8] {
        let start = self.pos;
        while self.peek().is_some_and(&wanted) {
            self.pos += 1;
        }
        &self.src[start..self.pos]
    }

    /// Step over white space and comments.
    fn skip_blanks(&mut self) -> Read<()> {
        loop {
            self.take_while(|b| matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c));
            if !self.src[self.pos..].starts_with(b"--") {
                return Ok(());
            }
            self.pos += 2;
            match self.long_bracket_level() {
                Some(level) => {
                    self.long_bracket(level)?;
                }
                None => {
                    self.take_while(|b| b != b'\n' && b != b'\r');
                }
            }
        }
    }

    /// The rest of a table whose `{` has been read.
    fn table(&mut self, depth: usize) -> Read<Value> {
        if depth > MAX_DEPTH {
            return Err(NotData);
        }
        let mut entries = BTreeMap::new();
        let mut listed = Vec::new();
        let mut indices = 1..;
        loop {
            self.skip_blanks()?;
            if self.take(b'}') {
                break;
            }
            if listed.len() == LISTED_AT_ONCE {
                store_listed(&mut entries, &mut indices, &mut listed);
            }
            match self.key()? {
                Some(key) => {
                    let value = self.value(depth)?;
                    set(&mut entries, key, value);
                }
                None => listed.push(self.value(depth)?),
            }
            self.skip_blanks()?;
            if !self.take(b',') && !self.take(b';') {
                self.expect(b'}')?;
                break;
            }
        }
        store_listed(&mut entries, &mut indices, &mut listed);
        to_json(entries)
    }

    /// The `name =` or `[key] =` in front of a value, or `None` for a value
    /// that is only listed.
    fn key(&mut self) -> Read<Option<Key>> {
        let start = self.pos;
        let key = if self.peek() == Some(b'[') && self.long_bracket_level().is_none() {
            self.pos += 1;
            self.skip_blanks()?;
            let key = match self.scalar()? {
                Scalar::Number(n) if n.fract() == 0.0 && n.abs() < MAX_INDEX => {
                    Key::Index(n as i64)
                }
                Scalar::Text(text) => Key::Name(text),
                _ => return Err(NotData),
            };
            self.skip_blanks()?;
            self.expect(b']')?;
            key
        } else {
            let name = String::from_utf8_lossy(self.word()).into_owned();
            self.skip_blanks()?;
            if !is_lua_identifier(&name) || self.peek() != Some(b'=') {
                self.pos = start;
                return Ok(None);
            }
            Key::Name(name)
        };
        self.skip_blanks()?;
        self.expect(b'=')?;
        self.skip_blanks()?;
        Ok(Some(key))
    }

    /// One value, or `None` for `nil`.
    fn value(&mut self, depth: usize) -> Read<Option<Value>> {
        if self.take(b'{') {
            return self.table(depth + 1).map(Some);
        }
        Ok(match self.scalar()? {
            Scalar::Nil => None,
            Scalar::Bool(b) => Some(Value::Bool(b)),
            Scalar::Number(n) => Some(number_to_json(n)),
            Scalar::Text(text) => Some(Value::String(text)),
        })
    }

    fn scalar(&mut self) -> Read<Scalar> {
        match self.peek().ok_or(NotData)? {
            quote @ (b'"' | b'\'') => {
                self.pos += 1;
                self.quoted(quote).map(Scalar::Text)
            }
            b'[' => {
                let level = self.long_bracket_level().ok_or(NotData)?;
                self.long_bracket(level).map(Scalar::Text)
            }
            b'-' => {
                self.pos += 1;
                self.skip_blanks()?;
                self.number().map(|n| Scalar::Number(-n))
            }
            b'.' | b'0'..=b'9' => self.number().map(Scalar::Number),
            _ => match std::str::from_utf8(self.word()) {
                Ok("nil") => Ok(Scalar::Nil),
                Ok("true") => Ok(Scalar::Bool(true)),
                Ok("false") => Ok(Scalar::Bool(false)),
                Ok(name) if is_lua_identifier(name) && !GLOBALS.contains(&name) => Ok(Scalar::Nil),
                _ => Err(NotData),
            },
        }
    }

    fn word(&mut self) -> &[u8] {
        self.take_while(|b| b.is_ascii_alphanumeric() || b == b'_')
    }

    /// A number as Lua splits one off: digits and dots, an exponent with its
    /// sign, then any letters and digits left, which make it malformed unless
    /// it is hexadecimal.
    fn number(&mut self) -> Read<f64> {
        let start = self.pos;
        self.take_while(|b| b.is_ascii_digit() || b == b'.');
        if self.take(b'e') || self.take(b'E') {
            let _ = self.take(b'+') || self.take(b'-');
        }
        self.word();
        let text = std::str::from_utf8(&self.src[start..self.pos]).map_err(|_| NotData)?;
        let hex = text.strip_prefix("0x").or_else(|| text.strip_prefix("0X"));
        match hex {
            // `from_str_radix` also takes a sign, which `word` never holds.
            Some(digits) => u64::from_str_radix(digits, 16)
                .map(|n| n as f64)
                .map_err(|_| NotData),
            // Without a digit first, Rust would read a bare `.` or a word.
            None if text.bytes().any(|b| b.is_ascii_digit()) => text.parse().map_err(|_| NotData),
            None => Err(NotData),
        }
    }

    /// The rest of a string whose opening `quote` has been read.
    fn quoted(&mut self, quote: u8) -> Read<String> {
        let mut out = Vec::new();
        loop {
            let byte = self.peek().ok_or(NotData)?;
            match byte {
                b'\n' | b'\r' => return Err(NotData),
                b'\\' => {
                    self.pos += 1;
                    out.push(self.escape()?);
                }
                _ => {
                    self.pos += 1;
                    if byte == quote {
                        return String::from_utf8(out).map_err(|_| NotData);
                    }
                    out.push(byte);
                }
            }
        }
    }

    /// The byte that an escape stands for, after its backslash.
    fn escape(&mut self) -> Read<u8> {
        let byte = self.peek().ok_or(NotData)?;
        if byte.is_ascii_digit() {
            let mut code = 0u32;
            for _ in 0..3 {
                let Some(digit @ b'0'..=b'9') = self.peek() else {
                    break;
                };
                code = code * 10 + u32::from(digit - b'0');
                self.pos += 1;
            }
            return u8::try_from(code).map_err(|_| NotData);
        }
        if self.take_newline() {
            return Ok(b'\n');
        }
        self.pos += 1;
        Ok(match byte {
            b'a' => 0x07,
            b'b' => 0x08,
            b'f' => 0x0c,
            b'n' => b'\n',
            b'r' => b'\r',
            b't' => b'\t',
            b'v' => 0x0b,
            other => other,
        })
    }

    /// Step over one line end, which may be two bytes long.
    fn take_newline(&mut self) -> bool {
        if self.take(b'\n') {
            self.take(b'\r');
            true
        } else if self.take(b'\r') {
            self.take(b'\n');
            true
        } else {
            false
        }
    }

    /// How many `=` the long bracket that opens here has (`[[` has 0), or
    /// `None` when none opens here.
    fn long_bracket_level(&self) -> Option<usize> {
        let rest = self.src[self.pos..].strip_prefix(b"[")?;
        let level = rest.iter().take_while(|b| **b == b'=').count();
        (rest.get(level) == Some(&b'[')).then_some(level)
    }

    /// The text of the long bracket that opens here.
    fn long_bracket(&mut self, level: usize) -> Read<String> {
        self.pos += level + 2;
        self.take_newline();
        let mut close = vec![b'='; level + 2];
        close[0] = b']';
        close[level + 1] = b']';
        let mut out = Vec::new();
        loop {
            let rest = &self.src[self.pos..];
            if rest.starts_with(&close) {
                self.pos += close.len();
                return String::from_utf8(out).map_err(|_| NotData);
            }
            // Lua 5.1 refuses `[[` inside `[[ ]]`.
            if level == 0 && rest.starts_with(b"[[") {
                return Err(NotData);
            }
            if self.take_newline() {
                out.push(b'\n');
            } else {
                out.push(self.peek().ok_or(NotData)?);
                self.pos += 1;
            }
        }
    }
}

/// Store a value under a key. A later value replaces an earlier one, and `nil`
/// takes the key away.
fn set(entries: &mut BTreeMap<Key, Value>, key: Key, value: Option<Value>) {
    match value {
        Some(value) => entries.insert(key, value),
        None => entries.remove(&key),
    };
}

/// Store the listed values that are waiting, under the next indices. One takes
/// the place of a value already stored under its index, so when Lua stores them
/// decides which of the two is kept.
fn store_listed(
    entries: &mut BTreeMap<Key, Value>,
    indices: &mut RangeFrom<i64>,
    listed: &mut Vec<Option<Value>>,
) {
    for (value, index) in listed.drain(..).zip(indices) {
        set(entries, Key::Index(index), value);
    }
}

/// A table that has both `1` and `"1"` as keys is not read, because JSON has
/// one name for the two.
fn to_json(entries: BTreeMap<Key, Value>) -> Read<Value> {
    let is_list = !entries.is_empty()
        && (1..)
            .zip(entries.keys())
            .all(|(index, key)| *key == Key::Index(index));
    if is_list {
        return Ok(Value::Array(entries.into_values().collect()));
    }
    let mut object = Map::new();
    for (key, value) in entries {
        let name = match key {
            Key::Index(index) => index.to_string(),
            Key::Name(name) => name,
        };
        if object.insert(name, value).is_some() {
            return Err(NotData);
        }
    }
    Ok(Value::Object(object))
}

/// A whole number crosses as one. A number too large for a double is infinite
/// in Lua, and JSON can only say `null` for that.
fn number_to_json(n: f64) -> Value {
    // 2^63, the first whole number an `i64` cannot hold.
    const LIMIT: f64 = 9_223_372_036_854_775_808.0;
    let whole = n as i64;
    if (-LIMIT..LIMIT).contains(&n) && (whole as f64).to_bits() == n.to_bits() {
        return Value::from(whole);
    }
    Value::from(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use coilbox_springlua::SpringLua;
    use serde_json::json;

    /// Every table here is one the reader takes, and Lua gives the same JSON.
    #[test]
    fn a_table_reads_as_lua_evaluates_it() {
        let lua = SpringLua::new(std::env::temp_dir()).expect("lua");
        for text in [
            "{}",
            "{ -- only a comment\n}",
            "{ armcom = { health = 9000, canmove = true, stealth = false } }",
            "{ a = 1; b = 2, }",
            "{ [\"a b\"] = 1, ['c'] = 2, [ [[d]] ] = 3, _e1 = 4 }",
            "{ list = { 'x', \"y\", [[z]], [==[w]]]==] } }",
            "{ keyed = { [1] = 'x', [2] = 'y' } }",
            "{ gap = { [1] = 'x', [3] = 'y' }, from_two = { [2] = 1 } }",
            "{ mixed = { 'x', name = 'y' }, zero = { [0] = 'x' }, below = { [-1] = 'x' } }",
            "{ listed_wins = { [1] = 'key', 'listed' } }",
            "{ hole = { 'x', nil, 'z' }, tail = { 'x', nil } }",
            "{ a = 1, a = 2, b = 1, b = nil, c = nil }",
            "{ typo = q8, kept = 1, list = { unset, 'x' } }",
            "{ hex = 0xFF, upper = 0Xff, big = 0xffffffff }",
            "{ 1., .5, 1e3, 1E+3, 1.5e-3, 0.363, 125.3, 007, 1e15, 1e300 }",
            "{ -1, - 2, -0.5, -- three\n -3, -0, - --[[ four ]] 4 }",
            "{ 9007199254740993, 9223372036854775807, 1e999, -1e999 }",
            r#"{ "\a\b\f\n\r\t\v\\\"\'\q", '\65\066\0671', "\0" }"#,
            "{ 'one\\\ntwo', 'one\\\r\ntwo' }",
            "{ [[\nfirst newline goes]], [[\r\nso\r\ndo\rpairs]], [=[ ]] [[ ]=] }",
            "{ 'Огонь', [[é]], \"\\208\\158\" }",
            "{ --[[ long\n } ]] a = 1, --[==[ ]] ]==] b = 2, --[=not long\n c = 3 }",
            "{\u{b}a\u{c}=\r\n1\t}",
            "{ a = 1 --[[x]] , --[[y]] b --[[z]] = --[[w]] 2 }",
        ] {
            let read = read(text).unwrap_or_else(|| panic!("not read: {text}"));
            let evaluated = lua.eval_expr_value(text, "table").expect(text);
            assert_eq!(read, evaluated, "{text}");
        }
    }

    /// Which of two values for one index is kept depends on how many listed
    /// values come before the key.
    #[test]
    fn a_long_list_with_a_key_in_it_reads_as_lua_evaluates_it() {
        let lua = SpringLua::new(std::env::temp_dir()).expect("lua");
        for before in [1, 49, 50, 51, 99, 100, 101, 120] {
            for key in [1, 50, 51, 100, 101] {
                for after in [0, 1, 60] {
                    for value in ["'key'", "nil"] {
                        let text = format!(
                            "{{ {}[{key}] = {value}, {} }}",
                            "'before', ".repeat(before),
                            "'after', ".repeat(after),
                        );
                        let evaluated = lua.eval_expr_value(&text, "list").expect("a list");
                        // Where `nil` leaves a gap, Lua may count the list to
                        // either side of it, so compare the values alone.
                        let read = read(&text).expect("read");
                        assert_eq!(by_index(&read), by_index(&evaluated), "{text}");
                    }
                }
            }
        }
    }

    /// A list as the values it has by index, however it crossed.
    fn by_index(table: &Value) -> BTreeMap<String, Value> {
        match table {
            Value::Array(items) => (1..)
                .map(|index: usize| index.to_string())
                .zip(items.iter().cloned())
                .filter(|(_, value)| !value.is_null())
                .collect(),
            Value::Object(entries) => entries.clone().into_iter().collect(),
            other => panic!("not a table: {other}"),
        }
    }

    #[test]
    fn a_name_the_game_sets_is_not_nil() {
        for name in GLOBALS {
            assert_eq!(read(&format!("{{ a = {name} }}")), None, "{name}");
            assert_eq!(read(&format!("{{ {name} }}")), None, "{name}");
        }
        // As a key it is only a name.
        assert_eq!(read("{ math = 1 }"), Some(json!({ "math": 1 })));
        assert_eq!(read("{ a = q8, b = 1 }"), Some(json!({ "b": 1 })));
    }

    /// The sandbox has the same Lua libraries, so what it sets is in the list.
    #[test]
    fn the_names_the_game_sets_include_luas_own() {
        let lua = SpringLua::new(std::env::temp_dir()).expect("lua");
        let found = lua
            .eval_value_raw(
                "local names = {} for name in pairs(_G) do names[#names + 1] = name end return names",
                "globals",
            )
            .expect("the globals");
        // `SetupEnv` takes these away.
        let not_there = ["collectgarbage", "gcinfo", "newproxy"];
        for name in found.as_array().expect("a list") {
            let name = name.as_str().expect("a name");
            if !name.starts_with("__") && !not_there.contains(&name) {
                assert!(GLOBALS.contains(&name), "{name}");
            }
        }
    }

    #[test]
    fn a_number_and_the_same_number_as_text_are_two_keys() {
        assert_eq!(read("{ [1] = 'a', ['1'] = 'b' }"), None);
        assert_eq!(read("{ 'a', ['1'] = 'b' }"), None);
        assert_eq!(
            read("{ [1] = 'a', ['01'] = 'b' }"),
            Some(json!({ "1": "a", "01": "b" }))
        );
    }

    #[test]
    fn blanks_and_comments_may_surround_the_table() {
        let text = "-- before\n{ a = 1 } --[[ after ]] -- and after";
        assert_eq!(read(text), Some(json!({ "a": 1 })));
    }

    #[test]
    fn lua_that_is_not_plain_data_is_not_read() {
        for text in [
            // Not one table.
            "",
            "1",
            "'text'",
            "return {}",
            "{} {}",
            "{}, {}",
            "{}.a",
            "{} .. ''",
            // Names, calls, functions and operators.
            "{ a.b }",
            "{ a = b.c }",
            "{ a = b == nil }",
            "{ a = -b }",
            "{ a = math.huge }",
            "{ a = f() }",
            "{ f{} }",
            "{ a = f{} }",
            "{ a = f'' }",
            "{ a = f[[x]] }",
            "{ a = ('x') }",
            "{ a = 'x':rep(2) }",
            "{ a = function() end }",
            "{ a == 1 }",
            "{ a = 1 + 1 }",
            "{ a = 'x' .. 'y' }",
            "{ a = #'x' }",
            "{ a = not true }",
            "{ a = - -1 }",
            "{ a = -'1' }",
            "{ a = -nil }",
            "{ a = {}.b }",
            "{ a = ... }",
            // Keys JSON has no name for.
            "{ [true] = 1 }",
            "{ [{}] = 1 }",
            "{ [nil] = 1 }",
            "{ [b] = 1 }",
            "{ [1.5] = 1 }",
            "{ [1e14] = 1 }",
            "{ [1e999] = 1 }",
        ] {
            assert_eq!(read(text), None, "{text}");
        }
    }

    /// Lua refuses these too.
    #[test]
    fn broken_lua_is_not_read() {
        let lua = SpringLua::new(std::env::temp_dir()).expect("lua");
        for text in [
            "{",
            "{ a = 1",
            "{ a = }",
            "{ a = 1 b = 2 }",
            "{,}",
            "{ a = 1,, }",
            "{ end = 1 }",
            "{ 1a = 1 }",
            "{ [1 = 1 }",
            "{ 1..2 }",
            "{ 1x }",
            "{ 1_0 }",
            "{ 0x }",
            "{ 0xg }",
            "{ 1e }",
            "{ . }",
            "{ +1 }",
            "{ 'open }",
            "{ 'two\nlines' }",
            "{ '\\300' }",
            "{ 'ends in a backslash\\",
            "{ [[open }",
            "{ [=x }",
            "{ [[ [[ ]] }",
            "{ --[[ open }",
            "{ é = 1 }",
            "{ a\0 = 1 }",
            "{\u{a0}a = 1 }",
        ] {
            assert_eq!(read(text), None, "{text}");
            assert!(lua.eval_expr_value(text, "table").is_err(), "{text}");
        }
    }

    /// A string can hold any bytes in Lua, and JSON holds only text.
    #[test]
    fn a_string_that_is_not_text_is_not_read() {
        assert_eq!(read(r#"{ "\255" }"#), None);
    }

    #[test]
    fn tables_nest_as_deep_as_the_limit_and_no_deeper() {
        let nested = |depth: usize| "{".repeat(depth) + &"}".repeat(depth);
        let deepest = read(&nested(MAX_DEPTH)).expect("at the limit");
        // The app reads a project back with `serde_json`, which has a limit of
        // its own, and a unit's fields sit a few levels down in a project.
        let project = json!({ "edits": { "clones": { "a": { "def": deepest } } } });
        serde_json::from_str::<Value>(&project.to_string()).expect("a project that holds it");

        assert_eq!(read(&nested(MAX_DEPTH + 1)), None);
        assert_eq!(read(&"{".repeat(16_000)), None);
    }
}
