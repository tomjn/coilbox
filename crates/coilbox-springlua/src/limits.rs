//! What stops Lua that never ends or never stops growing.
//!
//! Every VM in this crate comes from [`vm`], so a widget, a map, a game's
//! config, a mission and a unit script all have the same limits. Reaching one
//! is an error for the call that reached it, and its text says which.
//!
//! The numbers come from running 15,159 Lua files the way the app runs them:
//! every widget, map setting, unit, feature, start box, model and option file
//! in the games and maps installed on one machine in December 2026. The
//! heaviest was a map's 3.8 MB SpringBoard `model.lua`. It held 22 MB, ran
//! 3.4 million instructions, took 0.33 seconds and returned 20 MB as
//! [`Copied`] counts it. The heaviest of 254 unit scripts from three games held
//! 0.7 MB and ran 117,000 instructions in 300 frames.

use std::cell::Cell;
use std::rc::Rc;
use std::time::{Duration, Instant};

use mlua::{HookTriggers, Lua, LuaOptions, StdLib, Value};

/// The most memory one VM may hold, in bytes, and the most that may be kept
/// outside it for a script. Over ten times the heaviest file above.
const MEMORY: usize = 256 << 20;

/// The most Lua instructions one call into a VM may run, with its coroutines
/// and every `VFS.Include`. Over ten times the heaviest file above.
const INSTRUCTIONS: i64 = 50_000_000;

/// The longest one call into a VM may take. The instruction count does not
/// limit this on its own, because one instruction can copy a long string. Over
/// eighty times the slowest file above, to leave room for a slow or busy
/// machine.
const TIME: Duration = Duration::from_secs(30);

/// How often the VM stops to look at the limits, in instructions. Lua keeps a
/// count of its own for each coroutine, so one that ends sooner than this goes
/// uncounted.
const CHECK_EVERY: u32 = 1_000;

/// The longest pattern that the matcher takes, in bytes.
const PATTERN: usize = 1_000;

/// How deep a file may include another, or a function given to `string.gsub`
/// may call it again. Each level takes some of the thread's stack, and this
/// many took at most 656 KiB of it in a debug build, with C buffers as big as
/// on Linux. The deepest a file above went was 11, apart from two that include
/// themselves.
const NESTED: usize = 50;

/// The longest error message passed on, in bytes. The longest from the files
/// above was 1,123.
const MESSAGE: usize = 4_096;

/// What a value counts for on top of its text, once it is outside Lua.
const VALUE: usize = 64;

/// The deepest table [`Limits::answer`] looks into, which is the deepest one
/// `mlua` will convert.
const DEPTH: usize = 128;

/// Base-library functions that exist even without `io`/`os`/`package` and can
/// execute arbitrary strings/files or escape the environment. Removed so the
/// only way to pull another file is through our own `VFS`.
const EXEC_HATCHES: &[&str] = &[
    "dofile",
    "loadfile",
    "loadstring",
    "load",
    "getfenv",
    "setfenv",
];

/// Replaces some base functions, so that a limit ends the file and everything a
/// script runs is counted.
///
/// `pcall`, `xpcall` and `coroutine.resume` catch errors, so each asks `check`
/// whether the one it caught was a limit, and `check` raises it again if so.
/// `xpcall` calls its handler after the failed call has ended, and `newproxy`
/// hands out tables rather than userdata.
///
/// The string functions refuse a pattern longer than `longest`. An error from
/// the real one is raised again with the function's name and the caller's
/// line, which it loses by being called from here.
const GUARDS: &str = r#"
local check, enter, leave, longest = ...
local pcall, resume, gsub = pcall, coroutine.resume, string.gsub
local error, tostring, type = error, tostring, type
local setmetatable, getmetatable = setmetatable, getmetatable

local function caught(ok, ...)
  if not ok then check((...)) end
  return ok, ...
end

function _G.pcall(...) return caught(pcall(...)) end
function coroutine.resume(...) return caught(resume(...)) end

function _G.xpcall(run, handler, ...)
  local function handled(ok, ...)
    if ok then return true, ... end
    local _, said = caught(pcall(handler, (...)))
    return false, said
  end
  return handled(caught(pcall(run, ...)))
end

function _G.newproxy(like)
  if like == true then return setmetatable({}, {}) end
  return setmetatable({}, like and getmetatable(like) or nil)
end

local function left(ok, ...)
  leave()
  if ok then return ... end
  check((...))
  error((...), 0)
end
local function settled(name, ok, ...)
  if ok then return ... end
  check((...))
  error((gsub(tostring((...)), "'%?'", "'" .. name .. "'", 1)), 3)
end
for _, name in ipairs({ "find", "match", "gmatch", "gsub" }) do
  local real = string[name]
  string[name] = function(text, pattern, extra, ...)
    local plain = name == "find" and (...)
    if type(pattern) == "string" and #pattern > longest and not plain then
      error("string." .. name .. " takes a pattern of at most " .. longest .. " bytes, and this one is " .. #pattern, 2)
    end
    if type(extra) == "function" or type(extra) == "table" then
      enter()
      return left(pcall(real, text, pattern, extra, ...))
    end
    return settled(name, pcall(real, text, pattern, extra, ...))
  end
end
string.gfind = string.gmatch
"#;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Hit {
    Memory,
    Instructions,
    Time,
    Answer,
}

/// How much one VM has left, and which limit it reached.
#[derive(Debug)]
pub(crate) struct Limits {
    memory: Cell<usize>,
    /// How many instructions one call may run.
    each: Cell<i64>,
    /// How many of them are left.
    left: Cell<i64>,
    /// What to say when the instructions run out.
    too_many: &'static str,
    ends: Cell<Instant>,
    /// How much is kept outside the VM. See [`Limits::keep`].
    kept: Cell<usize>,
    /// How deep the script is in its own files and functions. See [`NESTED`].
    nested: Cell<usize>,
    hit: Cell<Option<Hit>>,
}

impl Default for Limits {
    fn default() -> Self {
        Self::new(
            INSTRUCTIONS,
            "it was stopped because it ran for too long. It may have a loop that never ends",
        )
    }
}

impl Limits {
    pub(crate) fn new(instructions: i64, too_many: &'static str) -> Self {
        Self {
            memory: Cell::new(MEMORY),
            each: Cell::new(instructions),
            left: Cell::new(instructions),
            too_many,
            ends: Cell::new(Instant::now() + TIME),
            kept: Cell::new(0),
            nested: Cell::new(0),
            hit: Cell::new(None),
        }
    }

    pub(crate) fn set_memory(&self, lua: &Lua, bytes: usize) -> mlua::Result<()> {
        self.memory.set(bytes);
        lua.set_memory_limit(bytes).map(|_| ())
    }

    /// The most a file read for this VM may hold, which is as much as the VM.
    pub(crate) fn memory(&self) -> usize {
        self.memory.get()
    }

    /// Start one call into the VM, with its own time and instructions. A limit
    /// that an earlier call reached does not count against this one.
    ///
    /// Lua 5.1 does not collect what nothing holds any more when it is short of
    /// memory. It only fails. So what earlier calls left behind goes first, if
    /// one reached a limit or they left half of what this VM may hold.
    pub(crate) fn begin(&self, lua: &Lua) -> mlua::Result<()> {
        if self.is_hit() || lua.used_memory() > self.memory() / 2 {
            lua.gc_collect()?;
        }
        self.ends.set(Instant::now() + TIME);
        self.left.set(self.each.get());
        self.nested.set(0);
        self.hit.set(None);
        Ok(())
    }

    /// Give the script its instructions again part way through a call, for one
    /// that has so many a frame.
    pub(crate) fn refill(&self) {
        self.left.set(self.each.get());
        if self.hit.get() == Some(Hit::Instructions) {
            self.hit.set(None);
        }
    }

    pub(crate) fn is_hit(&self) -> bool {
        self.hit.get().is_some()
    }

    /// The error for the limit that was reached, if one was.
    pub(crate) fn check(&self) -> mlua::Result<()> {
        if !self.is_hit() && Instant::now() > self.ends.get() {
            self.hit.set(Some(Hit::Time));
        }
        let Some(hit) = self.hit.get() else {
            return Ok(());
        };
        Err(mlua::Error::RuntimeError(match hit {
            Hit::Memory => format!(
                "it was stopped because it needs more than {} MB of memory",
                self.memory.get() >> 20
            ),
            Hit::Instructions => self.too_many.to_string(),
            Hit::Time => format!(
                "it was stopped because it ran for more than {} seconds",
                TIME.as_secs()
            ),
            Hit::Answer => format!(
                "it was stopped because it returns more than {} MB",
                self.memory.get() >> 20
            ),
        }))
    }

    /// Count [`CHECK_EVERY`] more instructions, and say whether to go on.
    pub(crate) fn ran(&self) -> mlua::Result<()> {
        let left = self.left.get() - i64::from(CHECK_EVERY);
        self.left.set(left);
        if left < 0 && !self.is_hit() {
            self.hit.set(Some(Hit::Instructions));
        }
        self.check()
    }

    /// Go one file or function deeper, for as long as the answer is held.
    pub(crate) fn enter(self: &Rc<Self>) -> mlua::Result<Nested> {
        self.deeper()?;
        Ok(Nested(Rc::clone(self)))
    }

    fn deeper(&self) -> mlua::Result<()> {
        self.check()?;
        if self.nested.get() >= NESTED {
            return Err(mlua::Error::RuntimeError(format!(
                "its files or functions call each other more than {NESTED} deep"
            )));
        }
        self.nested.set(self.nested.get() + 1);
        Ok(())
    }

    fn shallower(&self) {
        self.nested.set(self.nested.get().saturating_sub(1));
    }

    /// Count something kept outside the VM for a script, which the VM's own
    /// memory limit does not see. `text` is how long its text is.
    pub(crate) fn keep(&self, text: usize) -> mlua::Result<()> {
        self.kept.set(self.kept.get() + VALUE + text);
        if self.kept.get() > self.memory.get() {
            self.hit.set(Some(Hit::Memory));
        }
        self.check()
    }

    /// Stop counting something [`keep`](Self::keep) counted.
    pub(crate) fn drop_kept(&self, text: usize) {
        self.kept.set(self.kept.get().saturating_sub(VALUE + text));
    }

    /// Whether `error`, which the VM gave, is a limit it reached. The answer is
    /// the error to pass on in its place.
    pub(crate) fn caught(&self, error: &mlua::Error) -> mlua::Result<()> {
        if out_of_memory(error) {
            self.hit.set(Some(Hit::Memory));
        }
        self.check()
    }

    /// What a call into the VM came to, once it is over. An error says which
    /// limit was reached, whatever the VM made of it.
    pub(crate) fn result<T>(&self, result: mlua::Result<T>) -> mlua::Result<T> {
        result.map_err(|error| {
            if let Err(limit) = self.caught(&error) {
                return limit;
            }
            let text = error.to_string();
            if text.len() <= MESSAGE {
                return error;
            }
            mlua::Error::RuntimeError(shortened(text))
        })
    }

    /// Refuse a value too big to copy out of the VM. One table held in many
    /// places is one table in Lua and as many copies outside it, so the memory
    /// limit does not cover this.
    pub(crate) fn answer(&self, value: &Value) -> mlua::Result<()> {
        /// Goes into a table before the one after it, so that only as many are
        /// held at once as the value is deep. A VM can hold a few thousand.
        fn add(value: Value, depth: usize, copied: &mut Copied) -> mlua::Result<()> {
            let table = match value {
                Value::Table(table) if depth < DEPTH => table,
                Value::String(text) => return copied.add(text.as_bytes().len()),
                _ => return copied.add(0),
            };
            copied.add(0)?;
            for pair in table.pairs::<Value, Value>() {
                let (key, item) = pair?;
                add(key, DEPTH, copied)?;
                add(item, depth + 1, copied)?;
            }
            Ok(())
        }
        add(value.clone(), 0, &mut Copied::new(self))
    }
}

/// One level that a script is deep. See [`Limits::enter`].
pub(crate) struct Nested(Rc<Limits>);

impl Drop for Nested {
    fn drop(&mut self) {
        self.0.shallower();
    }
}

/// The size of one answer as it is copied out of the VM.
pub(crate) struct Copied<'a> {
    limits: &'a Limits,
    size: usize,
}

impl<'a> Copied<'a> {
    pub(crate) fn new(limits: &'a Limits) -> Self {
        Self { limits, size: 0 }
    }

    /// Count one value with `text` bytes of text.
    pub(crate) fn add(&mut self, text: usize) -> mlua::Result<()> {
        self.size += VALUE + text;
        if self.size > self.limits.memory() {
            self.limits.hit.set(Some(Hit::Answer));
            self.limits.check()?;
        }
        Ok(())
    }
}

/// `text`, cut to [`MESSAGE`] bytes.
pub(crate) fn shortened(mut text: String) -> String {
    if text.len() > MESSAGE {
        let mut end = MESSAGE;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
        text.push_str("...");
    }
    text
}

/// Whether an error's text is Lua's own for having no memory left.
/// `coroutine.wrap` puts the file and the line in front of it.
fn says_out_of_memory(text: &[u8]) -> bool {
    text.ends_with(b"not enough memory")
}

/// Whether this is Lua having no memory left, however deeply it is wrapped.
fn out_of_memory(error: &mlua::Error) -> bool {
    match error {
        mlua::Error::MemoryError(_) => true,
        mlua::Error::RuntimeError(text) => {
            let said = text.split("\nstack traceback:").next().unwrap_or(text);
            says_out_of_memory(said.as_bytes())
        }
        mlua::Error::CallbackError { cause, .. } | mlua::Error::WithContext { cause, .. } => {
            out_of_memory(cause)
        }
        _ => false,
    }
}

/// A VM held to `limits`, with only `table`, `string` and `math`, and nothing
/// that runs text as Lua. `os`/`io`/`package`/`debug` are never loaded, so
/// those globals do not exist.
///
/// It does not count instructions yet. The caller sets [`triggers`] as a
/// global hook and calls [`Limits::ran`] from it, before it makes a coroutine.
pub(crate) fn vm(limits: &Rc<Limits>) -> mlua::Result<Lua> {
    let lua = Lua::new_with(
        StdLib::TABLE | StdLib::STRING | StdLib::MATH,
        LuaOptions::default(),
    )?;
    limits.set_memory(&lua, MEMORY)?;
    let globals = lua.globals();
    for name in EXEC_HATCHES {
        globals.set(*name, Value::Nil)?;
    }

    let held = Rc::clone(limits);
    let enter = lua.create_function(move |_, ()| held.deeper())?;
    let held = Rc::clone(limits);
    let leave = lua.create_function(move |_, ()| {
        held.shallower();
        Ok(())
    })?;
    let limits = Rc::clone(limits);
    let check = lua.create_function(move |_, error: Value| {
        let memory = match &error {
            Value::Error(error) => out_of_memory(error),
            Value::String(text) => says_out_of_memory(&text.as_bytes()),
            _ => false,
        };
        if memory {
            limits.hit.set(Some(Hit::Memory));
        }
        limits.check()
    })?;
    lua.load(GUARDS)
        .set_name("springlua:limits")
        .call::<()>((check, enter, leave, PATTERN))?;
    Ok(lua)
}

/// When a VM's hook has to call [`Limits::ran`]. It has to be a global hook,
/// because Lua counts instructions for each coroutine.
pub(crate) fn triggers() -> HookTriggers {
    HookTriggers::new().every_nth_instruction(CHECK_EVERY)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SpringLua;

    /// A VM with much less to use than a real one, so a test reaches a limit
    /// at once.
    fn small() -> SpringLua {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        lua.set_memory_limit(1 << 20).unwrap();
        lua.limits.each.set(100_000);
        lua
    }

    fn error(src: &str) -> String {
        small().eval_value(src, "a.lua").unwrap_err().to_string()
    }

    /// Fills 1 MB in 20 steps.
    const FILLS: &str =
        "local kept = {} for i = 1, 20 do kept[i] = string.rep('x', 65536) .. i end";
    const LOOPS: &str = "for i = 1, 1000000 do end";

    #[test]
    fn a_file_over_the_memory_limit_says_so() {
        let said = error(&format!("{FILLS} return {{}}"));
        assert!(said.contains("needs more than 1 MB of memory"), "{said}");
    }

    #[test]
    fn a_file_that_runs_too_long_says_so() {
        let said = error(&format!("{LOOPS} return {{}}"));
        assert!(said.contains("ran for too long"), "{said}");
    }

    #[test]
    fn a_limit_ends_the_file_wherever_its_own_code_catches_errors() {
        for body in [FILLS, LOOPS] {
            for catch in [
                format!("pcall(function() {body} end)"),
                format!("xpcall(function() {body} end, function(e) return e end)"),
                format!("coroutine.resume(coroutine.create(function() {body} end))"),
                format!("pcall(coroutine.wrap(function() {body} end))"),
                format!("pcall(function() coroutine.wrap(function() {body} end)() end)"),
                format!("string.gsub('a', 'a', function() pcall(function() {body} end) end)"),
            ] {
                let said = error(&format!("{catch} return {{ wentOn = true }}"));
                assert!(said.contains("it was stopped because"), "{catch}: {said}");
            }
        }
    }

    #[test]
    fn instructions_in_every_coroutine_count() {
        let said = error(
            "for i = 1, 100 do
               coroutine.wrap(function() for i = 1, 10000 do end end)()
             end
             return {}",
        );
        assert!(said.contains("ran for too long"), "{said}");
    }

    #[test]
    fn a_call_after_one_that_reached_the_memory_limit_still_runs() {
        let lua = small();
        lua.eval_value(&format!("{FILLS} return {{}}"), "a.lua")
            .unwrap_err();
        assert_eq!(lua.eval_value("return { a = 1 }", "b.lua").unwrap()["a"], 1);
    }

    #[test]
    fn a_call_has_the_memory_that_earlier_ones_left_behind() {
        let lua = small();
        for count in 1..=20 {
            let src = format!(
                "local a = string.rep('x', 50000) .. {count}
                 local b = string.rep('y', 50000) .. {count}
                 return {{ #a + #b }}"
            );
            lua.eval_value(&src, "a.lua").unwrap();
            assert!(!lua.reached_limit());
            if count % 5 == 0 {
                lua.eval_value(&format!("{FILLS} return {{}}"), "b.lua")
                    .unwrap_err();
                assert!(lua.reached_limit());
            }
        }
    }

    #[test]
    fn each_call_has_its_own_instructions() {
        let lua = small();
        for _ in 0..10 {
            lua.eval_value("for i = 1, 20000 do end return {}", "a.lua")
                .unwrap();
        }
        lua.eval_value(LOOPS, "a.lua").unwrap_err();
        lua.check_syntax("return {}", "b.lua").unwrap();
        lua.eval_value("return {}", "b.lua").unwrap();
    }

    #[test]
    fn a_long_list_of_tables_is_returned_whole() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        let src = "local all = {} for i = 1, 20000 do all[i] = { i = i } end return all";
        let all = lua.eval_value(src, "a.lua").unwrap();
        assert_eq!(all.as_array().unwrap().len(), 20_000);
        assert_eq!(all[19_999]["i"], 20_000);
    }

    #[test]
    fn a_call_past_its_time_is_stopped() {
        let lua = Lua::new();
        let limits = Limits::default();
        limits.check().unwrap();
        limits.ends.set(Instant::now() - Duration::from_secs(1));
        let said = limits.check().unwrap_err().to_string();
        assert!(said.contains("more than 30 seconds"), "{said}");
        limits.begin(&lua).unwrap();
        limits.check().unwrap();
    }

    #[test]
    fn every_vm_starts_with_the_memory_limit() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        assert_eq!(lua.lua.set_memory_limit(0).unwrap(), MEMORY);
    }

    #[test]
    fn a_table_counts_once_for_each_place_it_is_returned_in() {
        let src = "local one = { string.rep('x', 1000) }
                   local all = {}
                   for i = 1, COUNT do all[i] = one end
                   return all";
        let some = small().eval_value(&src.replace("COUNT", "10"), "a.lua");
        assert_eq!(some.unwrap().as_array().unwrap().len(), 10);
        let said = error(&src.replace("COUNT", "2000"));
        assert!(said.contains("returns more than 1 MB"), "{said}");
    }

    #[test]
    fn a_table_that_holds_itself_is_still_named_as_one() {
        let said = error("local a = {} a.a = a return { a = 1, b = setmetatable({}, nil), c = a }");
        assert!(!said.contains("returns more than"), "{said}");
    }

    #[test]
    fn errors_are_caught_as_they_are_in_lua() {
        small()
            .eval_value(
                r##"
                local ok, a, b = pcall(function(x) return x, 2 end, 1)
                assert(ok == true and a == 1 and b == 2)
                local thrown = {}
                ok, a = pcall(error, thrown)
                assert(ok == false and a == thrown)
                assert(select("#", pcall(function() end)) == 1)

                ok, a, b = xpcall(function() return 1, 2 end, error)
                assert(ok == true and a == 1 and b == 2)
                ok, a = xpcall(function() error(thrown) end, function(e) return { e } end)
                assert(ok == false and a[1] == thrown)

                local co = coroutine.create(function(x) error(coroutine.yield(x)) end)
                ok, a = coroutine.resume(co, 5)
                assert(ok == true and a == 5)
                ok, a = coroutine.resume(co, thrown)
                assert(ok == false and a == thrown)

                local a, b = newproxy(true), newproxy()
                getmetatable(a).__index = function() return 7 end
                assert(a.x == 7 and newproxy(a).x == 7 and getmetatable(b) == nil)
                return {}
                "##,
                "a.lua",
            )
            .unwrap();
    }

    #[test]
    fn string_functions_answer_as_they_do_in_lua() {
        small()
            .eval_value(
                r##"
                local s = "key = value"
                assert(select("#", s:find("=")) == 2 and s:find("=") == 5)
                assert(select(3, s:find("(%w+)$")) == "value")
                assert(s:find("a", 7) == 8 and s:find("w+", 1, true) == nil)
                assert(s:match("^(%w+)") == "key" and s:match("%d") == nil)
                local out, n = s:gsub("%w+", string.upper)
                assert(out == "KEY = VALUE" and n == 2)
                assert(s:gsub("%w+", { key = "k" }) == "k = value")
                assert(s:gsub("%w", "x", 3) == "xxx = value")
                local words = {}
                for word in s:gmatch("%w+") do words[#words + 1] = word end
                assert(#words == 2 and string.gfind == string.gmatch)
                return {}
                "##,
                "a.lua",
            )
            .unwrap();
    }

    #[test]
    fn a_string_error_names_the_function_and_the_line() {
        let said = error("local a = 1\nlocal b = string.find(nil, 'a')\nreturn {}");
        assert!(
            said.contains("\"a.lua\"]:2: bad argument #1 to 'find'"),
            "{said}"
        );
        let said = error("local a = ('x'):match('[')\nreturn {}");
        assert!(said.contains("\"a.lua\"]:1: malformed pattern"), "{said}");
    }

    #[test]
    fn a_pattern_has_a_longest_length_and_plain_text_does_not() {
        let said = error("local a = ('x'):find(('x'):rep(1001))\nreturn {}");
        assert!(
            said.contains("takes a pattern of at most 1000 bytes"),
            "{said}"
        );
        small()
            .eval_value(
                "local long = ('x'):rep(5000)
                 assert(long:find(long, 1, true) == 1)
                 assert(('x'):find(('x'):rep(1000)) == nil)
                 return {}",
                "a.lua",
            )
            .unwrap();
    }

    #[test]
    fn a_file_bigger_than_the_memory_limit_is_not_read() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("big.lua"), " ".repeat((1 << 20) + 1)).unwrap();
        let lua = SpringLua::new(dir.path()).unwrap();
        lua.set_memory_limit(1 << 20).unwrap();
        let said = lua.include_value("big.lua").unwrap_err().to_string();
        assert!(said.contains("bigger than 1 MB"), "{said}");
    }

    #[test]
    fn files_and_functions_may_nest_so_deep() {
        let dir = tempfile::tempdir().unwrap();
        let file = "depth = (depth or 0) + 1
                    if depth < most then VFS.Include('a.lua') end
                    return { depth = depth }";
        std::fs::write(dir.path().join("a.lua"), file).unwrap();
        let nest = |most: usize| {
            let lua = SpringLua::new(dir.path()).unwrap();
            let src = format!(
                "local depth = 0
                 local function again()
                   depth = depth + 1
                   if depth < {most} then string.gsub('a', 'a', again) end
                 end
                 string.gsub('a', 'a', again)
                 most = {most}
                 return VFS.Include('a.lua')"
            );
            lua.eval_value(&src, "b.lua")
        };
        assert_eq!(nest(NESTED).unwrap()["depth"], NESTED);
        let said = nest(NESTED + 1).unwrap_err().to_string();
        assert!(said.contains("more than 50 deep"), "{said}");
    }

    #[test]
    fn a_long_error_is_cut() {
        let said = error("error(('x'):rep(10000), 0)");
        assert!(said.len() < MESSAGE + 100, "{}", said.len());
        assert_eq!(shortened("é".repeat(MESSAGE)).len(), MESSAGE + 3);
    }

    #[test]
    fn what_is_kept_outside_the_vm_counts_until_it_is_dropped() {
        let limits = Limits::default();
        for _ in 0..10 {
            limits.keep(MEMORY / 2).unwrap();
            limits.drop_kept(MEMORY / 2);
        }
        limits.keep(MEMORY / 2).unwrap();
        let said = limits.keep(MEMORY / 2).unwrap_err().to_string();
        assert!(said.contains("needs more than 256 MB"), "{said}");
    }
}
