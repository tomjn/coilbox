//! Reading what a LuaUI widget file says about itself (issue #1284).
//!
//! A widget declares its name, author and the rest in a `GetInfo()` function.
//! The only reliable way to get at that table is to run the file the way a
//! widget handler does: in an environment of its own whose `widget` global is
//! that environment, then call `GetInfo` from it.
//!
//! Top level code in a widget often reads engine globals, such as
//! `local vsx, vsy = Spring.GetViewGeometry()`. Here every engine global is a
//! stand-in that can be indexed, called and used in arithmetic, and a call
//! returns nothing. Lua's own libraries are the sandbox's real ones, and `os`
//! has the real functions that read the clock.
//!
//! When the file stops with an error after it has defined `GetInfo`, which is
//! where most widgets define it, the info is still read. The game has the real
//! engine behind those globals, so a stand-in failing is not the widget failing.

use mlua::chunk::ChunkMode;
use mlua::{Function, StdLib, Table, Value};
use serde::Serialize;

use crate::limits::Copied;
use crate::{Error, Result, SpringLua};

/// What a widget's `GetInfo()` returned, the fields every handler reads. A
/// field the widget left out, or gave a value of the wrong type, is `None`.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInfo {
    pub name: Option<String>,
    pub desc: Option<String>,
    pub author: Option<String>,
    pub date: Option<String>,
    /// A number is turned into text, because widgets write `version = 2` as
    /// often as `version = "2.1"`.
    pub version: Option<String>,
    pub license: Option<String>,
    pub layer: Option<f64>,
    pub enabled: Option<bool>,
    /// The names the widget had before, which a handler that reads them
    /// carries saved state across from (issue #1290). Only the text entries of
    /// the list are kept, in order. Empty when it declares none.
    pub previous_names: Vec<String>,
    /// Complete Annihilation saves an experimental widget under its name with
    /// " (experimental)" added, on its stable builds.
    pub experimental: Option<bool>,
    /// Beyond All Reason skips a user widget that declares `control = true`
    /// when its room turns user unit control widgets off (issue #1292).
    pub control: Option<bool>,
}

/// Whether widget source calls a function of `Spring` whose name starts with
/// `GiveOrder`, written `Spring.GiveOrder` or `Spring["GiveOrder"]`. Comments
/// and strings are skipped. Beyond All Reason replaces every `Spring` function
/// with that prefix by one that raises an error when its room turns user unit
/// control widgets off (issue #1292). Only this file is read, and only the
/// name `Spring` counts as the table, so a widget that gives its orders from a
/// file it includes, or through another name for `Spring`, is missed.
pub fn gives_orders(src: &str) -> bool {
    const PREFIX: &[u8] = b"GiveOrder";
    let b = src.as_bytes();
    let mut i = 0;
    // The last token that was not a space or comment: `a` for a name, else its
    // first byte. This is how `.` is seen through `Spring . GiveOrder`.
    let mut prev = 0u8;
    // The name, when the last token is one.
    let mut word: &[u8] = b"";
    // `.` or `[` when the last token reached into `Spring`.
    let mut into_spring: Option<u8> = None;
    while i < b.len() {
        let c = b[i];
        if c.is_ascii_whitespace() {
            i += 1;
        } else if b[i..].starts_with(b"--") {
            i = match long_bracket(b, i + 2) {
                Some(level) => skip_long(b, i + 2, level),
                None => b[i..]
                    .iter()
                    .position(|&x| x == b'\n')
                    .map_or(b.len(), |n| i + n),
            };
        } else if c == b'"' || c == b'\'' {
            if into_spring == Some(b'[') && b[i + 1..].starts_with(PREFIX) {
                return true;
            }
            i += 1;
            while i < b.len() && b[i] != c && b[i] != b'\n' {
                i += if b[i] == b'\\' { 2 } else { 1 };
            }
            i += 1;
            (prev, word, into_spring) = (c, b"", None);
        } else if let Some(level) = long_bracket(b, i) {
            i = skip_long(b, i, level);
            (prev, word, into_spring) = (b']', b"", None);
        } else if c.is_ascii_alphabetic() || c == b'_' {
            let end = b[i..]
                .iter()
                .position(|x| !(x.is_ascii_alphanumeric() || *x == b'_'))
                .map_or(b.len(), |n| i + n);
            if into_spring == Some(b'.') && b[i..end].starts_with(PREFIX) {
                return true;
            }
            (prev, word, into_spring) = (b'a', &b[i..end], None);
            i = end;
        } else {
            into_spring =
                ((c == b'.' || c == b'[') && prev == b'a' && word == b"Spring").then_some(c);
            (prev, word) = (c, b"");
            i += 1;
        }
    }
    false
}

/// The address widget source names for its latest version, in a comment line
/// such as `-- @updateURL https://example.com/widget.lua` (issue #5547). The
/// line is `--`, optional spaces, `@updateURL`, spaces, one address, and
/// nothing after it but spaces. Only the first such line counts, and its
/// address must be `https`. The address of a [`widget_page`] comes back as that
/// spells it. The hub reads the header by the same rule.
pub fn update_url(src: &str) -> Option<String> {
    let src = src.strip_prefix('\u{feff}').unwrap_or(src);
    let address = src.lines().find_map(|line| {
        let rest = line.strip_prefix("--")?.trim_start_matches(' ');
        let rest = rest.strip_prefix("@updateURL")?.strip_prefix(' ')?;
        let address = rest.trim_matches(' ');
        (!address.is_empty() && !address.contains(char::is_whitespace)).then_some(address)
    })?;
    address
        .strip_prefix("https://")
        .is_some_and(|rest| !rest.is_empty())
        .then(|| widget_page(address).map_or_else(|| address.to_string(), |p| p.address))
}

/// A web page that stands for a widget file (issue #5564).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WidgetPage {
    /// The address as it is kept and compared.
    pub address: String,
    /// Where its file is read from.
    pub raw: String,
    /// Whether the address ends in the file's name, which a gist's does not.
    pub names_file: bool,
}

/// `address` as a [`WidgetPage`], when it is a gist's own address,
/// `https://gist.github.com/{user}/{id}`, or a GitHub file page,
/// `https://github.com/{owner}/{repo}/blob/{ref}/{path}`. A query and an anchor
/// are dropped, and so is a gist's trailing slash. `None` for any other
/// address, raw file addresses included.
pub fn widget_page(address: &str) -> Option<WidgetPage> {
    let kept = address.split(['?', '#']).next()?;
    gist_page(kept).or_else(|| github_file_page(kept))
}

fn gist_page(address: &str) -> Option<WidgetPage> {
    let path = address.strip_prefix("https://gist.github.com/")?;
    let (user, id) = path.strip_suffix('/').unwrap_or(path).split_once('/')?;
    let user_ok = |b: u8| b.is_ascii_alphanumeric() || b == b'-';
    if user.is_empty()
        || !user.bytes().all(user_ok)
        || id.is_empty()
        || !id.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    let address = format!("https://gist.github.com/{user}/{id}");
    Some(WidgetPage {
        raw: format!("{address}/raw"),
        address,
        names_file: false,
    })
}

fn github_file_page(address: &str) -> Option<WidgetPage> {
    let path = address.strip_prefix("https://github.com/")?;
    let mut parts = path.splitn(4, '/');
    let (owner, repo) = (parts.next()?, parts.next()?);
    if parts.next()? != "blob" {
        return None;
    }
    // The ref and the path under it. A ref may hold slashes, so where one ends
    // and the other starts is left to GitHub.
    let file = parts.next()?;
    let segments: Vec<&str> = file.split('/').collect();
    if owner.is_empty() || repo.is_empty() || segments.len() < 2 || segments.contains(&"") {
        return None;
    }
    Some(WidgetPage {
        address: address.to_string(),
        raw: format!("https://github.com/{owner}/{repo}/raw/{file}"),
        names_file: true,
    })
}

/// The level of a long bracket opening at `i` (`[[` is 0, `[==[` is 2).
fn long_bracket(b: &[u8], i: usize) -> Option<usize> {
    if b.get(i) != Some(&b'[') {
        return None;
    }
    let level = b[i + 1..].iter().take_while(|&&x| x == b'=').count();
    (b.get(i + 1 + level) == Some(&b'[')).then_some(level)
}

/// The offset after the long bracket of `level` that opens at `i`, or the end
/// of the source when it never closes.
fn skip_long(b: &[u8], i: usize, level: usize) -> usize {
    let close = format!("]{}]", "=".repeat(level)).into_bytes();
    let from = i + level + 2;
    b.get(from..)
        .and_then(|rest| rest.windows(close.len()).position(|w| w == close))
        .map_or(b.len(), |n| from + n + close.len())
}

/// Builds the widget's environment. A function rather than one table, so each
/// read starts from an empty environment.
const WIDGET_ENV: &str = r#"
local G = _G
local rawget, setmetatable, ipairs = rawget, setmetatable, ipairs
local standin
local meta = {
  __index = function() return standin end,
  __newindex = function() end,
  __call = function() end,
}
for _, op in ipairs({ "__add", "__sub", "__mul", "__div", "__mod", "__pow", "__unm", "__concat" }) do
  meta[op] = function() return standin end
end
standin = setmetatable({}, meta)
-- Globals the sandbox defines for config files that a widget must not get:
-- an empty Spring table makes every Spring.X() call an error, and the VFS
-- would read the player's folder for files that live in the game archive.
local engine = { Spring = true, VFS = true, Game = true }
return function(real_os)
  local env = {}
  env.widget = env
  -- LuaUI has os, and widgets seed math.random from os.time() at the top of
  -- the file. Only the functions that read the clock are real. Lua 5.1 hands
  -- os.date's format to strftime, which aborts on Windows for a specifier C89
  -- does not define, so those are an error here as they are in Lua 5.2.
  local date = real_os.date
  env.os = setmetatable({
    time = real_os.time,
    clock = real_os.clock,
    difftime = real_os.difftime,
    date = function(format, ...)
      if type(format) == "string" then
        for c in format:gsub("%%%%", ""):gmatch("%%(.?)") do
          if not c:find("^[aAbBcdHIjmMpSUwWxXyYZ]$") then
            error("bad argument #1 to 'date' (invalid conversion specifier '%" .. c .. "')", 2)
          end
        end
      end
      return date(format, ...)
    end,
  }, meta)
  -- Placeholders for the engine's Platform constants, which widgets compare
  -- with numbers at the top of the file. Lua 5.1 cannot compare a number with
  -- a table, so a stand-in there is an error. The values describe a capable
  -- GL 4.6 machine, so a widget that checks hardware goes on to GetInfo.
  env.Platform = setmetatable({
    gpu = "", gpuVendor = "", gpuMemorySize = 8000000,
    glVersionShort = "4.6", glVersionNum = 460,
    glslVersionShort = "4.60", glslVersionNum = 460,
    glVersion = "4.6", glVendor = "", glRenderer = "", glslVersion = "4.60",
    gladVersion = "", glewVersion = "",
    sdlVersionCompiledMajor = 2, sdlVersionCompiledMinor = 0, sdlVersionCompiledPatch = 0,
    sdlVersionLinkedMajor = 2, sdlVersionLinkedMinor = 0, sdlVersionLinkedPatch = 0,
    numDisplays = 1,
    glSupportNonPowerOfTwoTex = true, glSupportTextureQueryLOD = true,
    glSupportMSAAFrameBuffer = true, glHaveAMD = false, glHaveNVidia = false,
    glHaveIntel = false, glHaveGLSL = true, glHaveGL4 = true,
    glSupportDepthBufferBitDepth = 24, glSupportRestartPrimitive = true,
    glSupportClipSpaceControl = true, glSupportFragDepthLayout = true,
    glSupportSeamlessCubeMaps = true,
    osName = "", osVersion = "", osFamily = "", architecture = "", hwConfig = "",
    cpuLogicalCores = 8, cpuPhysicalCores = 8, cpuBrand = "", totalRAM = 16000,
    sysInfoHash = "", macAddrHash = "", isHeadless = false, hasSyncChecksums = false,
  }, meta)
  -- Its own _G too, or `_G.VFS` would reach past the stand-ins.
  env._G = env
  setmetatable(env, {
    __index = function(_, key)
      if not engine[key] then
        local value = rawget(G, key)
        if value ~= nil then return value end
      end
      return standin
    end,
  })
  return env
end
"#;

/// The error's own message, without the stack traceback mlua appends.
fn message(error: &Error) -> String {
    let text = error.to_string();
    match text.find("\nstack traceback:") {
        Some(cut) => text[..cut].to_string(),
        None => text,
    }
    .trim()
    .to_string()
}

fn text(table: &Table, key: &str, copied: &mut Copied) -> Result<Option<String>> {
    Ok(match table.raw_get::<Value>(key)? {
        Value::String(s) => {
            copied.add(s.as_bytes().len())?;
            Some(s.to_string_lossy())
        }
        Value::Integer(n) => Some(n.to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    })
}

impl SpringLua {
    /// Run widget source `src` and return what its `GetInfo()` returned.
    /// `None` when the file ran without an error and defines no `GetInfo`,
    /// which is what a helper file a widget includes looks like. `name` labels
    /// the chunk in error messages. An error is the message to show beside the
    /// file, one line, with no traceback.
    pub fn widget_info(
        &self,
        src: &str,
        name: &str,
    ) -> std::result::Result<Option<WidgetInfo>, String> {
        self.limited(|| self.read_widget(src, name))
            .map_err(|e| message(&e))
    }

    fn read_widget(&self, src: &str, name: &str) -> Result<Option<WidgetInfo>> {
        let make_env: Function = self
            .lua
            .load(WIDGET_ENV)
            .set_name("springlua:widget")
            .eval()?;
        // Loaded for the widget's own `os` and taken out of the globals again,
        // so config files evaluated on this VM never see it.
        self.lua.load_std_libs(StdLib::OS)?;
        let globals = self.lua.globals();
        let real_os: Table = globals.get("os")?;
        globals.set("os", Value::Nil)?;
        let env: Table = make_env.call(real_os)?;
        let chunk = self
            .lua
            .load(src)
            .set_name(name)
            .set_mode(ChunkMode::Text)
            .set_environment(env.clone())
            .into_function()?;
        let ran = self.limits.result(chunk.call::<()>(()));
        if self.limits.is_hit() {
            return ran.map(|()| None);
        }
        let Value::Function(get_info) = env.raw_get::<Value>("GetInfo")? else {
            return ran.map(|()| None);
        };
        let info = match get_info.call::<Value>(env) {
            Ok(info) => info,
            Err(e) => return Err(ran.err().unwrap_or(e)),
        };
        let Value::Table(info) = info else {
            return Err(ran
                .err()
                .unwrap_or_else(|| Error::RuntimeError("GetInfo did not return a table".into())));
        };
        let mut copied = Copied::new(&self.limits);
        Ok(Some(WidgetInfo {
            name: text(&info, "name", &mut copied)?,
            desc: text(&info, "desc", &mut copied)?,
            author: text(&info, "author", &mut copied)?,
            date: text(&info, "date", &mut copied)?,
            version: text(&info, "version", &mut copied)?,
            license: text(&info, "license", &mut copied)?,
            layer: match info.raw_get::<Value>("layer")? {
                Value::Integer(n) => Some(n as f64),
                Value::Number(n) => Some(n),
                _ => None,
            },
            enabled: match info.raw_get::<Value>("enabled")? {
                Value::Boolean(b) => Some(b),
                _ => None,
            },
            previous_names: match info.raw_get::<Value>("previousNames")? {
                Value::Table(list) => {
                    let mut names = Vec::new();
                    for name in list.sequence_values::<Value>().map_while(|v| v.ok()) {
                        if let Value::String(name) = name {
                            copied.add(name.as_bytes().len())?;
                            names.push(name.to_string_lossy());
                        }
                    }
                    names
                }
                _ => Vec::new(),
            },
            experimental: match info.raw_get::<Value>("experimental")? {
                Value::Boolean(b) => Some(b),
                _ => None,
            },
            control: match info.raw_get::<Value>("control")? {
                Value::Boolean(b) => Some(b),
                _ => None,
            },
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_raw(src: &str) -> std::result::Result<Option<WidgetInfo>, String> {
        let dir = std::env::temp_dir();
        SpringLua::new(dir).unwrap().widget_info(src, "test.lua")
    }

    fn read(src: &str) -> std::result::Result<WidgetInfo, String> {
        read_raw(src)?.ok_or_else(|| "no GetInfo".to_string())
    }

    #[test]
    fn takes_only_source_text() {
        let error = read_raw("\u{1b}Lua").unwrap_err();
        assert!(error.contains("binary chunk"), "{error}");
    }

    #[test]
    fn a_widget_that_reaches_a_limit_says_which() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        lua.set_memory_limit(1 << 20).unwrap();
        let said = lua
            .widget_info(
                r#"
                function widget:GetInfo() return { name = "A" } end
                local kept = {}
                for i = 1, 20 do kept[i] = string.rep("x", 65536) .. i end
                "#,
                "a.lua",
            )
            .unwrap_err();
        assert!(said.contains("needs more than 1 MB of memory"), "{said}");
        let said = lua
            .widget_info(
                r#"
                function widget:GetInfo()
                  local names, name = {}, string.rep("x", 65536)
                  for i = 1, 20 do names[i] = name end
                  return { name = "A", previousNames = names }
                end
                "#,
                "a.lua",
            )
            .unwrap_err();
        assert!(said.contains("returns more than 1 MB"), "{said}");
    }

    #[test]
    fn reads_a_method_style_get_info() {
        let info = read(
            r#"
            function widget:GetInfo()
              return { name = "Build Watch", desc = "Watches builds", author = "someone",
                       version = 2, license = "GPLv2", layer = -5, enabled = true }
            end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("Build Watch"));
        assert_eq!(info.desc.as_deref(), Some("Watches builds"));
        assert_eq!(info.author.as_deref(), Some("someone"));
        assert_eq!(info.version.as_deref(), Some("2"));
        assert_eq!(info.license.as_deref(), Some("GPLv2"));
        assert_eq!(info.layer, Some(-5.0));
        assert_eq!(info.enabled, Some(true));
    }

    #[test]
    fn reads_the_previous_names_a_widget_declares() {
        let info = read(
            r#"
            function widget:GetInfo()
              return { name = "New", previousNames = { "Old", 7, "Older" }, experimental = true }
            end
            "#,
        )
        .unwrap();
        assert_eq!(info.previous_names, vec!["Old", "Older"]);
        assert_eq!(info.experimental, Some(true));
    }

    #[test]
    fn a_widget_that_declares_no_previous_names_has_none() {
        assert!(
            read(r#"function widget:GetInfo() return { name = "A" } end"#)
                .unwrap()
                .previous_names
                .is_empty()
        );
        let info =
            read(r#"function widget:GetInfo() return { name = "A", previousNames = "Old" } end"#)
                .unwrap();
        assert!(info.previous_names.is_empty());
    }

    #[test]
    fn reads_whether_a_widget_declares_unit_control() {
        let info =
            read(r#"function widget:GetInfo() return { name = "A", control = true } end"#).unwrap();
        assert_eq!(info.control, Some(true));
        let info = read(r#"function widget:GetInfo() return { name = "A" } end"#).unwrap();
        assert_eq!(info.control, None);
    }

    #[test]
    fn finds_the_order_functions_a_widget_calls() {
        for src in [
            "Spring.GiveOrder(CMD.STOP, {}, 0)",
            "local give = Spring.GiveOrderToUnit",
            "Spring . GiveOrderToUnitMap(map, cmd, {}, 0)",
            "Spring.GiveOrderArrayToUnitArray(units, orders)",
            "local x = 1\nSpring.GiveOrder(1, {}, 0)",
            "--[[ a comment ]] Spring.GiveOrder(1, {}, 0)",
            r#"Spring["GiveOrder"](1, {}, 0)"#,
            "local give = Spring['GiveOrderToUnit']",
            "Spring --[[ note ]] .GiveOrder(1)",
        ] {
            assert!(gives_orders(src), "{src}");
        }
    }

    #[test]
    fn ignores_order_functions_in_comments_and_strings() {
        for src in [
            "-- Spring.GiveOrder(1, {}, 0)",
            "--[[ Spring.GiveOrder(1, {}, 0) ]] local x = 1",
            "--[==[ Spring.GiveOrder(1) ]] still a comment ]==] local x = 1",
            r#"local s = "Spring.GiveOrder""#,
            "local s = 'say \\' Spring.GiveOrder'",
            "local s = [[ Spring.GiveOrder ]]",
            "local function GiveOrderLater() end GiveOrderLater()",
            "Spring.GetUnitCommands(1)",
            "planner.GiveOrder(1, {}, 0)",
            "Spring.Utilities.GiveOrder(1)",
            r#"Spring["GetUnitCommands"](1)"#,
            r#"local t = { "GiveOrder" } Spring[1]"#,
            "local sp = Spring sp.GiveOrder(1)",
            "local gave = Spring.GaveOrder",
        ] {
            assert!(!gives_orders(src), "{src}");
        }
    }

    #[test]
    fn a_call_after_a_comment_or_string_is_still_found() {
        assert!(gives_orders("local s = 'x' -- note\nSpring.GiveOrder(1)"));
        assert!(gives_orders("--[[ one ]]--[[ two ]]\nSpring.GiveOrder(1)"));
    }

    #[test]
    fn an_unfinished_comment_or_string_ends_the_scan() {
        assert!(!gives_orders("--[[ never closed Spring.GiveOrder(1)"));
        assert!(!gives_orders("local s = 'never closed Spring.GiveOrder"));
    }

    #[test]
    fn reads_the_update_address_after_other_lines() {
        for src in [
            "-- @updateURL https://example.com/a.lua",
            "--@updateURL https://example.com/a.lua  ",
            "--   @updateURL   https://example.com/a.lua\r\nlocal x = 1\r\n",
            "\u{feff}-- @updateURL https://example.com/a.lua",
            "-- A widget\nfunction widget:GetInfo() end\n-- @updateURL https://example.com/a.lua\n",
        ] {
            assert_eq!(
                update_url(src).as_deref(),
                Some("https://example.com/a.lua"),
                "{src:?}"
            );
        }
    }

    #[test]
    fn only_the_first_update_address_counts() {
        let src =
            "-- @updateURL https://example.com/one.lua\n-- @updateURL https://example.com/two.lua";
        assert_eq!(
            update_url(src).as_deref(),
            Some("https://example.com/one.lua")
        );
    }

    #[test]
    fn an_update_address_must_be_https() {
        for src in [
            "-- @updateURL http://example.com/a.lua",
            // The first line counts, so a later https one is not read.
            "-- @updateURL http://example.com/a.lua\n-- @updateURL https://example.com/a.lua",
            "-- @updateURL ftp://example.com/a.lua",
            "-- @updateURL example.com/a.lua",
            "-- @updateURL https://",
        ] {
            assert_eq!(update_url(src), None, "{src:?}");
        }
    }

    #[test]
    fn a_line_with_anything_else_on_it_is_not_a_header() {
        for src in [
            "-- @updateURL https://example.com/a.lua is the latest",
            "-- @updateURL https://example.com/a.lua\tx",
            "-- see @updateURL https://example.com/a.lua",
            "local x = 1 -- @updateURL https://example.com/a.lua",
            "  -- @updateURL https://example.com/a.lua",
            "-- @updateURLhttps://example.com/a.lua",
            "-- @updateurl https://example.com/a.lua",
            "--[[ @updateURL https://example.com/a.lua ]]",
            "-- @updateURL",
        ] {
            assert_eq!(update_url(src), None, "{src:?}");
        }
        let src = "-- @updateURL https://example.com/old.lua (old)\n-- @updateURL https://example.com/a.lua";
        assert_eq!(
            update_url(src).as_deref(),
            Some("https://example.com/a.lua")
        );
    }

    #[test]
    fn a_gist_address_loses_its_slash_query_and_anchor() {
        let gist = "https://gist.github.com/some-one/4275c7ddfeaa80accb6e327d86bfd1ad";
        for end in [
            "",
            "/",
            "#file-a-lua",
            "/#file-a-lua",
            "?permalink_comment_id=1",
            "/?x=1#file-a-lua",
        ] {
            let src = format!("-- @updateURL {gist}{end}");
            assert_eq!(update_url(&src).as_deref(), Some(gist), "{end:?}");
        }
    }

    #[test]
    fn a_github_file_page_loses_its_query_and_anchor() {
        // The owner is `blob`, which only the third part may be matched as.
        let page = "https://github.com/blob/widgets/blob/main/luaui/a.lua";
        for end in ["", "?plain=1", "#L10", "#L10-L20", "?plain=1#L10"] {
            let src = format!("-- @updateURL {page}{end}");
            assert_eq!(update_url(&src).as_deref(), Some(page), "{end:?}");
            assert_eq!(
                widget_page(&format!("{page}{end}")),
                Some(WidgetPage {
                    address: page.to_string(),
                    raw: "https://github.com/blob/widgets/raw/main/luaui/a.lua".to_string(),
                    names_file: true,
                }),
                "{end:?}"
            );
        }
    }

    #[test]
    fn other_addresses_are_not_widget_pages() {
        for address in [
            "https://gist.github.com/someone/abc123/raw",
            "https://gist.github.com/someone/abc123/raw/a.lua",
            "https://gist.githubusercontent.com/someone/abc123/raw/a.lua",
            "https://gist.githubusercontent.com/someone/abc123",
            "https://gist.github.com/abc123",
            "https://gist.github.com/someone/",
            "https://gist.github.com//abc123",
            "https://gist.github.com/someone/starred",
            "https://gist.github.com/someone/abc123//",
            "https://gist.github.com.example.com/someone/abc123",
            "https://example.com/someone/abc123/?x=1#top",
            "https://github.com/someone/widgets",
            "https://github.com/someone/widgets/raw/main/a.lua",
            "https://github.com/someone/widgets/tree/main/luaui",
            "https://github.com/someone/widgets/blob/main",
            "https://github.com/someone/widgets/blob/main/",
            "https://github.com/someone/widgets/blob/main/luaui/",
            "https://github.com//widgets/blob/main/a.lua",
            "https://raw.githubusercontent.com/someone/widgets/main/a.lua",
            "https://github.com.example.com/someone/widgets/blob/main/a.lua",
        ] {
            assert_eq!(widget_page(address), None, "{address}");
            let src = format!("-- @updateURL {address}");
            assert_eq!(update_url(&src).as_deref(), Some(address));
        }
    }

    #[test]
    fn reads_a_global_get_info() {
        let info = read(r#"function GetInfo() return { name = "Old" } end"#).unwrap();
        assert_eq!(info.name.as_deref(), Some("Old"));
        assert_eq!(info.desc, None);
    }

    #[test]
    fn engine_globals_are_stand_ins() {
        let info = read(
            r#"
            local spGetUnitPosition = Spring.GetUnitPosition
            local vsx, vsy = Spring.GetViewGeometry()
            local key = KEYSYMS.F11
            local n = GL.TRIANGLES + 1
            include("keysym.h.lua")
            WG.foo = 1
            local path = LUAUI_DIRNAME .. "Widgets/"
            function widget:GetInfo() return { name = "Uses engine", layer = n } end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("Uses engine"));
        assert_eq!(info.layer, None);
    }

    #[test]
    fn os_reads_the_clock() {
        // Splinter Faction's snd_ambientSoundPlayer.lua seeds this way before
        // it defines GetInfo.
        let info = read(
            r#"
            math.randomseed( os.time() - os.clock() * 1000 )
            local stamp = os.date("%Y-%m-%d %%") .. os.difftime(2, 1)
            os.remove("anything")
            function widget:GetInfo() return { name = "Ambient", desc = stamp } end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("Ambient"));
        assert!(info.desc.unwrap().ends_with(" %1"));
    }

    #[test]
    fn platform_numbers_can_be_compared() {
        // Splinter Faction's map_grass_gl4.lua and gfx_ssao.lua open this way.
        let info = read(
            r#"
            local gpuMem = (Platform.gpuMemorySize and Platform.gpuMemorySize or 1000) / 1000
            if gpuMem and gpuMem > 0 and gpuMem < 1800 then end
            local modes = Platform.availableVideoModes
            function widget:GetInfo() return { name = "Grass" } end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("Grass"));
    }

    #[test]
    fn os_date_refuses_a_specifier_strftime_does_not_know() {
        let error = read(r#"os.date("%Q")"#).unwrap_err();
        assert!(
            error.contains("invalid conversion specifier '%Q'"),
            "{error}"
        );
    }

    #[test]
    fn os_stays_out_of_the_vm_globals() {
        let lua = SpringLua::new(std::env::temp_dir()).unwrap();
        lua.widget_info("function widget:GetInfo() return {} end", "w.lua")
            .unwrap();
        let os: Value = lua.lua.globals().get("os").unwrap();
        assert!(os.is_nil());
    }

    #[test]
    fn get_info_defined_before_a_top_level_error_is_still_read() {
        let info = read(
            r#"
            function widget:GetInfo() return { name = "Early" } end
            local vsx = Spring.GetViewGeometry()
            local half = vsx / 2 + nil
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("Early"));
    }

    #[test]
    fn a_file_that_fails_before_get_info_reports_the_error() {
        let err = read(
            r#"
            local x = nil + 1
            function widget:GetInfo() return { name = "Late" } end
            "#,
        )
        .unwrap_err();
        assert!(err.contains("arithmetic"), "{err}");
        assert!(!err.contains("stack traceback"), "{err}");
    }

    #[test]
    fn a_syntax_error_is_reported() {
        let err = read("function widget:GetInfo( return {} end").unwrap_err();
        assert!(err.contains("test.lua"), "{err}");
    }

    #[test]
    fn a_file_that_runs_and_defines_no_get_info_is_not_a_widget() {
        assert_eq!(read_raw("local x = 1"), Ok(None));
    }

    #[test]
    fn a_file_that_fails_and_defines_no_get_info_reports_the_error() {
        let err = read_raw("local x = nil + 1").unwrap_err();
        assert!(err.contains("arithmetic"), "{err}");
    }

    #[test]
    fn underscore_g_is_the_widget_environment() {
        let info = read(
            r#"
            local loaded = _G.VFS.LoadFile("anything.lua")
            function widget:GetInfo() return { name = type(loaded), desc = tostring(_G == widget) } end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("nil"));
        assert_eq!(info.desc.as_deref(), Some("true"));
    }

    #[test]
    fn get_info_returning_nothing_says_so() {
        let err = read("function widget:GetInfo() end").unwrap_err();
        assert!(err.contains("did not return a table"), "{err}");
    }

    #[test]
    fn exec_hatches_stay_closed() {
        // `loadstring` is a stand-in here, so the call returns nothing rather
        // than compiling code outside the environment.
        let info = read(
            r#"
            local f = loadstring("return 1")
            function widget:GetInfo() return { name = tostring(f), desc = type(os) } end
            "#,
        )
        .unwrap();
        assert_eq!(info.name.as_deref(), Some("nil"));
        assert_eq!(info.desc.as_deref(), Some("table"));
    }
}
