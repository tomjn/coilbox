//! Find and read a unit's animation script inside a game archive.
//!
//! A unit definition names its script in the `script` key, defaulting to
//! `<unitname>.cob`, and the unit script framework then walks `scripts/` for it.
//! That walk is not a plain path lookup: `LuaGadgets/Gadgets/unit_script.lua`
//! tries an exact match, then a basename match, then both again with `.cob`
//! swapped for `.lua`, because the Lua rewrite of a game keeps the old `.cob`
//! name in its definitions. [`find_script`] is that walk.
//!
//! Two kinds of file come back. A `.lua` script is text coilbox can adopt as
//! the unit's own, edit and export. A `.cob` is compiled bytecode: readable
//! through the disassembler in `tauri-plugin-coilbox-anim`, but not Lua and not
//! something an export can write, so it comes back as bytes and is labelled.
//!
//! A `.cob` also brings back the `.bos` source beside it where the game ships
//! one, which most do. That source is text, and coilbox has a BOS to Lua
//! converter, so it is the way a compiled unit still opens with an animation.
//!
//! A Lua script also brings back the library files it `include`s, because a
//! game that keeps half its animation in a shared library has a script that
//! does nothing without it. They are read here, where the archive is already
//! open, so that nothing downstream needs to reach back into the game. The same
//! goes for the files a `.bos` pulls in with `#include`, which the converter
//! needs as the compiler did.

use std::collections::{HashSet, VecDeque};
use std::path::Path;

use serde::Serialize;

use crate::ffi::Unitsync;

/// Where the framework looks for a unit's script.
const SCRIPT_DIR: &str = "scripts";

/// How many levels of `include` are followed.
///
/// A library including a library is ordinary and a third level is rare, so this
/// is past anything the games to hand do. It is also what stops a pair of files
/// that include each other from never ending, along with the seen-set.
const INCLUDE_DEPTH: u32 = 4;

/// Most library files read for one script.
///
/// A ceiling rather than a size anybody has met: the most any installed game
/// asks for is two. It is here so a script naming files in a loop, or a scan
/// that read something it should not have, cannot pull an archive's worth of
/// Lua into a project.
const MAX_INCLUDES: usize = 32;

/// The biggest script worth reading, in bytes.
///
/// The largest hand-written unit scripts in the games to hand are tens of
/// kilobytes. A megabyte is far past anything real and stops a corrupt archive
/// handing back a member the size of the archive.
const SCRIPT_CAP: usize = 1024 * 1024;

/// One unit's script, as found in its game.
#[derive(Debug, Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitScriptOutput {
    /// The archive member it was found at, so the caller can say where from.
    pub member: Option<String>,
    /// `lua` or `cob`. Absent when nothing was found.
    pub kind: Option<String>,
    /// The source, for a Lua script. Absent for a `.cob`, which is not text.
    pub text: Option<String>,
    /// The bytes, for a `.cob`. Absent for Lua, which is in `text`.
    pub bytes: Option<Vec<u8>>,
    /// The `.bos` source beside a `.cob`, where the game ships it. Absent for
    /// Lua, which needs no conversion, and for a `.cob` shipped on its own.
    pub bos_member: Option<String>,
    /// That source. Text, because BOS is source rather than bytecode.
    pub bos_text: Option<String>,
    /// The unit's whole definition, as JSON. A script is allowed to read its
    /// own definition and BAR's do, so a preview that cannot answer is a script
    /// that throws at load rather than one that loses a branch.
    pub unit_def: Option<String>,
    /// What the unit definition asked for, whether or not it was found. Worth
    /// reporting either way: a name that resolved to nothing is the useful
    /// half of "this unit has no script here".
    pub declared: Option<String>,
    /// The library files the script `include`s, and the libraries those
    /// include. For a `.cob`, the files its `.bos` pulls in with `#include`.
    pub includes: Vec<ScriptInclude>,
    pub errors: Vec<String>,
}

/// One library file a script pulls in.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptInclude {
    /// The name the script asked for, exactly as written. That is the key the
    /// preview matches on, because it is all the script ever says. A file of
    /// the game's own library, which the script never names, is keyed by its
    /// archive path instead, which is what the preview's `VFS` asks for.
    pub name: String,
    /// The archive member it resolved to, so the caller can say where from.
    pub member: String,
    /// The source: Lua for a Lua script's `include`, BOS or a header for a
    /// `.bos` file's `#include`.
    pub text: String,
}

impl UnitScriptOutput {
    fn err(message: String) -> Self {
        Self {
            errors: vec![message],
            ..Default::default()
        }
    }
}

/// Print a `UnitScriptOutput` carrying only an error (used on panic/setup fail).
pub fn emit_error(msg: String) {
    println!(
        "{}",
        serde_json::to_string(&UnitScriptOutput::err(msg)).unwrap_or_default()
    );
}

/// Read `unit_name`'s script out of `game_archive`.
///
/// `unit_name` is the unit definition's own key, lower case as the engine
/// stores it. The `script` key is read from the mounted definitions, so a game
/// that computes its script names in Lua is followed rather than guessed at.
pub fn render(lib: &str, game_archive: &str, unit_name: &str) -> UnitScriptOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => return UnitScriptOutput::err(e),
    };
    us.init(false, 0);

    if !us.add_all_archives(game_archive) {
        us.uninit();
        return UnitScriptOutput::err(format!("could not mount {game_archive}"));
    }

    let declared = declared_script(&us, unit_name);
    let unit_def = unit_def_json(&us, unit_name);
    let want = declared
        .clone()
        .unwrap_or_else(|| format!("{unit_name}.cob"));

    // Through the shared resolver rather than joining the name onto the
    // archive directory. A game is named several ways (display name, file name,
    // full path) and only that one knows which is which, so a hand-rolled join
    // opens nothing for most of them.
    let handle = crate::archive::resolve_open_path(&us, game_archive)
        .as_deref()
        .and_then(|p| us.open_archive(p));
    let Some(handle) = handle else {
        us.remove_all_archives();
        us.uninit();
        return UnitScriptOutput {
            declared,
            errors: vec![format!("could not open archive {game_archive}")],
            ..Default::default()
        };
    };

    let list: Vec<(String, String)> = us
        .list_archive_files(handle)
        .into_iter()
        .map(|(path, _)| (path.to_lowercase(), path))
        .collect();

    let mut out = match find_script(&list, &want) {
        Some(member) => read_script(&us, handle, &member, declared.clone()),
        None => UnitScriptOutput {
            declared,
            ..Default::default()
        },
    };

    // Only for Lua, because `include` is a Lua call. A `.cob` was compiled with
    // whatever it needed already inside it.
    if let Some(text) = out.text.clone() {
        out.includes = read_includes(&us, handle, &list, &text, unit_def.as_deref());
        let uses_utilities = std::iter::once(text.as_str())
            .chain(out.includes.iter().map(|file| file.text.as_str()))
            .any(|source| source.contains("Spring.Utilities"));
        if uses_utilities {
            out.includes.extend(read_game_libraries(&us, handle, &list));
        }
    }

    // Only for a `.cob`. A game shipping Lua has nothing to convert, and the
    // `.bos` beside that Lua is the older source of a script already superseded.
    if out.kind.as_deref() == Some("cob") {
        if let Some(member) = find_bos(&list, &want) {
            if let Some((_, bytes)) = us.read_archive_member(handle, &member, SCRIPT_CAP) {
                let text = String::from_utf8_lossy(&bytes).into_owned();
                out.includes = read_bos_includes(&us, handle, &list, &member, &text);
                out.bos_text = Some(text);
                out.bos_member = Some(member);
            }
        }
    }

    out.unit_def = unit_def;

    us.close_archive(handle);
    us.remove_all_archives();
    us.uninit();
    out
}

/// Read the `script` key off one unit definition.
///
/// Through the game's own definitions rather than off a file, because the key
/// is often built in Lua: a game with one shared script for a family of units
/// writes it that way, and a path lookup would miss every one of them.
///
/// The table is `unitdefs` and the answer goes back through `__cb_chunk`, both
/// for the reasons [`unit_def_json`] gives. The unit's own key is matched
/// without regard to case for a third: this and the definition read have to
/// land on the same unit, and a game that files a key with capitals in it would
/// otherwise give a definition here and nothing there.
fn declared_script(us: &Unitsync, unit_name: &str) -> Option<String> {
    let raw = us
        .run_lua_source(&declared_script_lua(unit_name), "rmMbe")
        .ok()?;
    let trimmed = raw.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

/// The Lua [`declared_script`] runs. Built apart from it so a test can run the
/// same source under a stock interpreter, which is the only way to check the
/// result comes back at all without a live libunitsync.
fn declared_script_lua(unit_name: &str) -> String {
    format!(
        "{}{}\
         local ok, defs = pcall(function() return VFS.Include('gamedata/defs.lua') end)\n\
         local ud = (type(defs) == 'table') and (defs.unitdefs or defs.unitDefs) or nil\n\
         if type(ud) ~= 'table' then return __cb_chunk('') end\n\
         local want = '{unit_name}'\n\
         local d = ud[want]\n\
         if type(d) ~= 'table' then\n\
         \x20 for k, v in pairs(ud) do\n\
         \x20   if type(k) == 'string' and string.lower(k) == string.lower(want) then d = v break end\n\
         \x20 end\n\
         end\n\
         if type(d) ~= 'table' then return __cb_chunk('') end\n\
         local s = d.script or d.Script\n\
         return __cb_chunk((type(s) == 'string') and s or '')\n",
        crate::lua::CHUNKED_RESULT,
        crate::lua::DEFS_ENV_SHIM
    )
}

/// How deep the definition reader follows nested tables.
///
/// A unit definition is mostly flat. `customParams` is one level down and is
/// what a script reads most often, weapons are two. Past that is armour tables
/// and lists nothing reads at load, and a depth limit is also what stops a
/// definition that refers to itself running forever.
const DEF_DEPTH: u32 = 4;

/// Read one unit's whole definition, as JSON.
///
/// A unit script is allowed to read its own definition, and BAR's scripts do:
/// `coralab.lua` decides which of two animations it has from
/// `UnitDefs[unitDefID].customParams.litelab`. Without the definition the
/// script does not merely lose a branch, it throws at load and the unit does
/// not animate at all.
///
/// Through the game's own definitions for the same reason [`declared_script`]
/// is: a game builds its definitions in Lua, and a file read would get the
/// template rather than the unit.
///
/// The table is `unitdefs` rather than `unitDefs`, because the def scripts
/// lowercase their keys on the way out, which is also what the unit dataset
/// reader looks for. The unit's own key is matched without regard to case for
/// the same reason.
///
/// The encoder is here rather than borrowed because unitsync's Lua parser hands
/// back one string, so the table has to be a string before it leaves. Values
/// that are neither a scalar nor a table are dropped: a definition holding a
/// function is holding something no script reads for its value.
fn unit_def_json(us: &Unitsync, unit_name: &str) -> Option<String> {
    let lua = format!(
        "{}{}\
         local function esc(s)\n\
         \x20 s = string.gsub(s, '\\\\', '\\\\\\\\')\n\
         \x20 s = string.gsub(s, '\"', '\\\\\"')\n\
         \x20 s = string.gsub(s, '\\n', '\\\\n')\n\
         \x20 s = string.gsub(s, '\\r', '\\\\r')\n\
         \x20 s = string.gsub(s, '\\t', '\\\\t')\n\
         \x20 return '\"' .. s .. '\"'\n\
         end\n\
         local function enc(v, depth)\n\
         \x20 local t = type(v)\n\
         \x20 if t == 'string' then return esc(v) end\n\
         \x20 if t == 'number' then\n\
         \x20   if v ~= v or v == 1/0 or v == -1/0 then return 'null' end\n\
         \x20   return tostring(v)\n\
         \x20 end\n\
         \x20 if t == 'boolean' then return v and 'true' or 'false' end\n\
         \x20 if t ~= 'table' or depth <= 0 then return nil end\n\
         \x20 local parts = {{}}\n\
         \x20 for k, val in pairs(v) do\n\
         \x20   if type(k) == 'string' or type(k) == 'number' then\n\
         \x20     local e = enc(val, depth - 1)\n\
         \x20     if e then parts[#parts + 1] = esc(tostring(k)) .. ':' .. e end\n\
         \x20   end\n\
         \x20 end\n\
         \x20 return '{{' .. table.concat(parts, ',') .. '}}'\n\
         end\n\
         local ok, defs = pcall(VFS.Include, 'gamedata/defs.lua')\n\
         if not ok or type(defs) ~= 'table' then return __cb_chunk('') end\n\
         local ud = defs.unitdefs or defs.unitDefs\n\
         if type(ud) ~= 'table' then return __cb_chunk('') end\n\
         local want = '{unit_name}'\n\
         local key, d = want, ud[want]\n\
         if type(d) ~= 'table' then\n\
         \x20 for k, v in pairs(ud) do\n\
         \x20   if type(k) == 'string' and string.lower(k) == string.lower(want) then key, d = k, v break end\n\
         \x20 end\n\
         end\n\
         if type(d) ~= 'table' then return __cb_chunk('') end\n\
         if d.unitname == nil then d.unitname = string.lower(key) end\n\
         return __cb_chunk(enc(d, {DEF_DEPTH}) or '')\n",
        crate::lua::CHUNKED_RESULT,
        crate::lua::DEFS_ENV_SHIM
    );
    let raw = us.run_lua_source(&lua, "rmMbe").ok()?;
    let trimmed = raw.trim();
    // Only something that parses. A definition that came back half written is
    // worse than none: the script would read a field that is there and miss one
    // that should be, and nothing downstream could tell.
    (!trimmed.is_empty() && serde_json::from_str::<serde_json::Value>(trimmed).is_ok())
        .then(|| trimmed.to_string())
}

/// The member a declared script name resolves to: exact then basename as a
/// `.lua`, then both again as the `.cob` it was declared as.
///
/// Case is folded because a definition written on Windows says `ARMCOM.COB` for
/// a member stored as `scripts/armcom.cob`, and the engine does not care.
pub(crate) fn find_script(list: &[(String, String)], declared: &str) -> Option<String> {
    let want = declared.trim().replace('\\', "/").to_lowercase();
    if want.is_empty() {
        return None;
    }

    let swapped = want.strip_suffix(".cob").map(|stem| format!("{stem}.lua"));
    // The framework's own order. A `.lua` beside a `.cob` of the same name is
    // the Lua rewrite of that script, and it is the one that runs, so it is
    // tried before the exact `.cob` the definition still names.
    let candidates: Vec<String> = swapped.into_iter().chain([want]).collect();

    resolve(list, &candidates)
}

/// The `.bos` source sitting beside the script a definition names.
///
/// Many games ship the source they compiled the `.cob` from: SplinterFaction
/// has 83 `.bos` files beside its 84 `.cob` files. The engine never loads one,
/// so this is not part of [`find_script`]'s walk. It is a separate lookup, run
/// only once a `.cob` has already won, that finds source coilbox can convert.
///
/// The walk itself is the framework's, because the source sits where the script
/// does and a game filing one in a subfolder files the other there too.
pub(crate) fn find_bos(list: &[(String, String)], declared: &str) -> Option<String> {
    let want = declared.trim().replace('\\', "/").to_lowercase();
    let stem = want
        .strip_suffix(".cob")
        .or_else(|| want.strip_suffix(".lua"))
        .unwrap_or(&want);
    if stem.is_empty() {
        return None;
    }
    resolve(list, &[format!("{stem}.bos")])
}

/// For each candidate in turn, an exact match and then a basename match.
///
/// Both run over the whole list before the next candidate is tried, which is
/// the framework's order: a `.lua` two folders down still beats a
/// `.cob` sitting exactly where the definition said.
fn resolve(list: &[(String, String)], candidates: &[String]) -> Option<String> {
    for candidate in candidates {
        if let Some(hit) = exact(list, &format!("{SCRIPT_DIR}/{candidate}")) {
            return Some(hit);
        }
        let base = candidate.rsplit('/').next().unwrap_or(candidate);
        if let Some(hit) = list.iter().find(|(lower, _)| {
            lower.starts_with(SCRIPT_DIR) && lower.ends_with(&format!("/{base}"))
        }) {
            return Some(hit.1.clone());
        }
    }
    None
}

fn exact(list: &[(String, String)], target_lc: &str) -> Option<String> {
    list.iter()
        .find(|(lower, _)| lower == target_lc)
        .map(|(_, real)| real.clone())
}

/// Read the member, and decide from its name whether it is text or bytecode.
fn read_script(
    us: &Unitsync,
    handle: i32,
    member: &str,
    declared: Option<String>,
) -> UnitScriptOutput {
    let Some((_, bytes)) = us.read_archive_member(handle, member, SCRIPT_CAP) else {
        return UnitScriptOutput {
            declared,
            errors: vec![format!("could not read {member}")],
            ..Default::default()
        };
    };

    if member.to_lowercase().ends_with(".lua") {
        // Lossy rather than a failure: a script with one stray byte in a
        // comment is still worth reading, and refusing it over that byte helps
        // nobody. A `.cob` never reaches here, so this is never bytecode.
        return UnitScriptOutput {
            member: Some(member.to_string()),
            kind: Some("lua".into()),
            text: Some(String::from_utf8_lossy(&bytes).into_owned()),
            declared,
            ..Default::default()
        };
    }

    UnitScriptOutput {
        member: Some(member.to_string()),
        kind: Some("cob".into()),
        bytes: Some(bytes),
        declared,
        ..Default::default()
    }
}

/// Every file `text` pulls in with `include`, and everything those pull in.
///
/// Read here, at import, because the preview runs one script in memory and has
/// no archive to reach into later. The same shape the unit definition uses, and
/// for the same second reason: the game may not be installed the next time the
/// project is opened.
///
/// Breadth first, so the files a script names itself are read before the ones a
/// library names, and the cap falls on the far end rather than the near one.
///
/// A name that resolves to nothing is left out rather than reported. The
/// preview says so instead, at the point the script asks for it, which is where
/// it means something: a library that was never there and one that was not read
/// leave the script equally short of a function, and only the preview knows
/// whether it was ever asked for.
fn read_includes(
    us: &Unitsync,
    handle: i32,
    list: &[(String, String)],
    text: &str,
    unit_def: Option<&str>,
) -> Vec<ScriptInclude> {
    let mut found = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    // The names the script writes down, then the ones its definition holds. A
    // script that decides which library to load by reading its own unit
    // definition asks for a name that is nowhere in its text, and flove's do:
    // every mushroom shares one script and takes its movement, mount and death
    // animations out of `customparams`.
    let mut queue: VecDeque<(String, u32)> = include_names(text)
        .into_iter()
        .chain(unit_def_includes(unit_def))
        .map(|name| (name, 1))
        .collect();

    while let Some((name, depth)) = queue.pop_front() {
        if found.len() >= MAX_INCLUDES {
            break;
        }
        let want = name.trim().replace('\\', "/").to_lowercase();
        if want.is_empty() || !seen.insert(want.clone()) {
            continue;
        }
        // Exactly where the framework looks and nowhere else: `include` is
        // `VFS.LoadFile(UNITSCRIPT_DIR .. filename)`, a plain path join with
        // none of the basename walking a script name gets.
        let Some(member) = exact(list, &format!("{SCRIPT_DIR}/{want}")) else {
            continue;
        };
        let Some((_, bytes)) = us.read_archive_member(handle, &member, SCRIPT_CAP) else {
            continue;
        };
        let source = String::from_utf8_lossy(&bytes).into_owned();
        if depth < INCLUDE_DEPTH {
            queue.extend(include_names(&source).into_iter().map(|n| (n, depth + 1)));
        }
        found.push(ScriptInclude {
            name,
            member,
            text: source,
        });
    }
    found
}

/// The library a game following Zero-K's layout loads into its LuaRules state
/// before any unit script runs, for a script that reads `Spring.Utilities`
/// (issue #2791).
///
/// That is `LuaRules/Utilities.lua`, which includes every file in
/// `LuaRules/Utilities/`, and whatever those name with a literal `VFS.Include`
/// or `VFS.DirList`, such as Zero-K's command list. Each comes back under its
/// path in the archive, which is the name the preview's `VFS` answers to, and
/// none of it is the script's to export. A game without the file gets nothing.
fn read_game_libraries(
    us: &Unitsync,
    handle: i32,
    list: &[(String, String)],
) -> Vec<ScriptInclude> {
    let Some(root) = exact(list, "luarules/utilities.lua") else {
        return Vec::new();
    };
    let mut queue: VecDeque<(String, u32)> = std::iter::once(root)
        .chain(lua_files_in(list, "luarules/utilities"))
        .map(|member| (member, 1))
        .collect();
    let mut seen: HashSet<String> = HashSet::new();
    let mut found = Vec::new();
    while let Some((member, depth)) = queue.pop_front() {
        if !seen.insert(member.to_lowercase()) {
            continue;
        }
        let Some((_, bytes)) = us.read_archive_member(handle, &member, SCRIPT_CAP) else {
            continue;
        };
        let source = String::from_utf8_lossy(&bytes).into_owned();
        if depth < INCLUDE_DEPTH {
            let (files, dirs) = vfs_names(&source);
            let named = files
                .into_iter()
                .filter_map(|name| exact(list, &name.replace('\\', "/").to_lowercase()))
                .chain(dirs.iter().flat_map(|dir| lua_files_in(list, dir)));
            queue.extend(named.map(|member| (member, depth + 1)));
        }
        found.push(ScriptInclude {
            name: member.clone(),
            member,
            text: source,
        });
    }
    found
}

/// The `.lua` files directly inside `dir`, by their archive spelling.
fn lua_files_in(list: &[(String, String)], dir: &str) -> Vec<String> {
    let prefix = format!(
        "{}/",
        dir.replace('\\', "/").trim_end_matches('/').to_lowercase()
    );
    let mut files: Vec<String> = list
        .iter()
        .filter(|(lower, _)| {
            lower
                .strip_prefix(&prefix)
                .is_some_and(|rest| !rest.contains('/') && rest.ends_with(".lua"))
        })
        .map(|(_, real)| real.clone())
        .collect();
    files.sort();
    files
}

/// The files one library names with a literal `VFS.Include`, and the folders
/// it names with a literal `VFS.DirList`, in that order.
fn vfs_names(text: &str) -> (Vec<String>, Vec<String>) {
    let grab = |call: &str| -> Vec<String> {
        let Ok(pattern) = regex::Regex::new(&format!(
            r#"VFS\.{call}\s*\(\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)')"#
        )) else {
            return Vec::new();
        };
        pattern
            .captures_iter(text)
            .filter_map(|hit| hit.get(1).or_else(|| hit.get(2)))
            .map(|name| name.as_str().to_string())
            .collect()
    };
    (grab("Include"), grab("DirList"))
}

/// The files a `.bos` pulls in with `#include`, and the files those pull in.
///
/// Found by the converter's own `find_includes`, the same search the converter
/// page runs over a folder, so a script converts the same from either. Names
/// match regardless of case and of which way the slashes lean: Total
/// Annihilation's scripts write `animations\walk.bos`.
fn read_bos_includes(
    us: &Unitsync,
    handle: i32,
    list: &[(String, String)],
    member: &str,
    text: &str,
) -> Vec<ScriptInclude> {
    // A header found nowhere beside the script is also looked for in a Scriptor
    // `Include` folder shipped in the archive, which is where the compiler
    // searched for Splinter Faction's `sfxtype.h`.
    let compiler_dirs = coilbox_bos2lua::compiler_include_dirs(list.iter().map(|(lower, _)| lower));
    coilbox_bos2lua::find_includes_with(text, member, &compiler_dirs, |candidate| {
        let member = exact(list, candidate)?;
        let (_, bytes) = us.read_archive_member(handle, &member, SCRIPT_CAP)?;
        Some((member, String::from_utf8_lossy(&bytes).into_owned()))
    })
    .into_iter()
    .map(|found| ScriptInclude {
        name: found.name,
        member: found.path,
        text: found.text,
    })
    .collect()
}

/// The Lua files a unit definition names, for a script that loads a library by
/// asking its own definition rather than by writing the path down.
///
/// Any `customparams` value ending in `.lua` counts, which is broader than
/// reading the particular keys flove uses and deliberately so: those key names
/// are the game's own invention, and a value naming a Lua file is worth reading
/// whatever it is called. A name that resolves to no archive member is dropped
/// by the caller, so a wrong guess costs one lookup and nothing else.
fn unit_def_includes(unit_def: Option<&str>) -> Vec<String> {
    let Some(raw) = unit_def else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<serde_json::Value>(raw) else {
        return Vec::new();
    };
    let Some(params) = value
        .as_object()
        .and_then(|def| {
            def.iter()
                .find(|(key, _)| key.eq_ignore_ascii_case("customparams"))
        })
        .map(|(_, params)| params)
        .and_then(|params| params.as_object())
    else {
        return Vec::new();
    };
    params
        .values()
        .filter_map(|value| value.as_str())
        .map(str::trim)
        .filter(|name| name.to_lowercase().ends_with(".lua"))
        .map(str::to_string)
        .collect()
}

/// The names one file asks for, in the order it asks.
///
/// A literal string is all this looks for, because it is all that can be read
/// out of text: a name a script works out at run time is not in its source at
/// all. Those are picked up separately, by [`unit_def_includes`], from the unit
/// definition the script reads them from.
///
/// A commented-out `include` is matched too, which costs one file read and
/// nothing else. Telling the difference means lexing Lua, and reading a file
/// the script turns out not to want is a much smaller fault than missing one it
/// does.
fn include_names(text: &str) -> Vec<String> {
    // Both quote styles, since Lua has no preference and games use each. The
    // parentheses are optional too, because Lua lets a call with one string
    // argument drop them, and Zero-K writes `include "constants.lua"`.
    let Ok(pattern) = regex::Regex::new(r#"\binclude\s*(?:\(\s*)?(?:"([^"\r\n]*)"|'([^'\r\n]*)')"#)
    else {
        return Vec::new();
    };
    pattern
        .captures_iter(text)
        .filter_map(|hit| hit.get(1).or_else(|| hit.get(2)))
        .map(|name| name.as_str().to_string())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listing(paths: &[&str]) -> Vec<(String, String)> {
        paths
            .iter()
            .map(|p| (p.to_lowercase(), (*p).to_string()))
            .collect()
    }

    /// flove's mushrooms share one script and choose their animations out of
    /// the unit definition, so the file names appear nowhere in the script's
    /// own text and a scan of it finds nothing to read.
    #[test]
    fn reads_the_lua_files_a_definition_names_in_its_custom_params() {
        let def = r#"{"name":"Big Mushroom","customparams":{
            "moveanim":"headers/bipedal_heavymushroom_movement.lua",
            "basepiece":"Trunk",
            "turnaccel":500
        }}"#;
        assert_eq!(
            unit_def_includes(Some(def)),
            ["headers/bipedal_heavymushroom_movement.lua"]
        );
    }

    #[test]
    fn a_definition_naming_no_lua_asks_for_nothing() {
        assert!(unit_def_includes(None).is_empty());
        assert!(unit_def_includes(Some("not json at all")).is_empty());
        assert!(
            unit_def_includes(Some(r#"{"customparams":{"basepiece":"Trunk"}}"#)).is_empty(),
            "a custom param that is not a file is not a file"
        );
    }

    #[test]
    fn finds_the_script_a_definition_names() {
        let list = listing(&["scripts/armcom.lua"]);
        assert_eq!(
            find_script(&list, "armcom.lua"),
            Some("scripts/armcom.lua".into())
        );
    }

    /// A game that moved to Lua keeps the old `.cob` name in its definitions,
    /// and the framework swaps the extension rather than failing.
    #[test]
    fn takes_the_lua_rewrite_of_a_cob_a_definition_still_names() {
        let list = listing(&["scripts/armcom.lua"]);
        assert_eq!(
            find_script(&list, "armcom.cob"),
            Some("scripts/armcom.lua".into())
        );
    }

    /// Both present means the Lua one runs, because the framework only ever
    /// loads `.lua` files and finds it first.
    #[test]
    fn prefers_the_lua_when_both_are_there() {
        let list = listing(&["scripts/armcom.cob", "scripts/armcom.lua"]);
        assert_eq!(
            find_script(&list, "armcom.cob"),
            Some("scripts/armcom.lua".into())
        );
    }

    /// The framework collects every `.lua` under `scripts/` and never sees the
    /// `.cob`, so where the Lua one sits makes no difference (#6837).
    #[test]
    fn prefers_the_lua_in_a_subfolder_to_the_cob_where_the_def_said() {
        let list = listing(&["scripts/armcom.cob", "scripts/arm/armcom.lua"]);
        assert_eq!(
            find_script(&list, "armcom.cob"),
            Some("scripts/arm/armcom.lua".into())
        );
    }

    #[test]
    fn falls_back_to_the_cob_when_there_is_no_lua() {
        let list = listing(&["scripts/armcom.cob"]);
        assert_eq!(
            find_script(&list, "armcom.cob"),
            Some("scripts/armcom.cob".into())
        );
    }

    #[test]
    fn finds_a_script_in_a_subfolder_by_its_name_alone() {
        let list = listing(&["scripts/arm/armcom.lua"]);
        assert_eq!(
            find_script(&list, "armcom.lua"),
            Some("scripts/arm/armcom.lua".into())
        );
    }

    /// A definition written on Windows says `ARMCOM.COB` with backslashes, and
    /// the engine does not care about either.
    #[test]
    fn ignores_case_and_windows_separators() {
        let list = listing(&["scripts/units/armcom.lua"]);
        assert_eq!(
            find_script(&list, "units\\ARMCOM.COB"),
            Some("scripts/units/armcom.lua".into())
        );
    }

    /// A script is only ever loaded out of `scripts/`, so a namesake elsewhere
    /// in the archive is not this unit's script.
    #[test]
    fn does_not_reach_outside_the_scripts_folder() {
        let list = listing(&["luaui/widgets/armcom.lua"]);
        assert_eq!(find_script(&list, "armcom.lua"), None);
    }

    #[test]
    fn finds_nothing_for_a_unit_that_names_nothing() {
        let list = listing(&["scripts/armcom.lua"]);
        assert_eq!(find_script(&list, "   "), None);
    }

    /// The whole point: a compiled script with its source sitting beside it.
    #[test]
    fn finds_the_bos_source_beside_a_cob() {
        let list = listing(&["scripts/armcom.cob", "scripts/armcom.bos"]);
        assert_eq!(
            find_bos(&list, "armcom.cob"),
            Some("scripts/armcom.bos".into())
        );
    }

    /// SplinterFaction ships one more `.cob` than `.bos`, so a compiled script
    /// with no source is the ordinary case rather than a fault.
    #[test]
    fn finds_no_source_for_a_cob_shipped_without_one() {
        let list = listing(&["scripts/armcom.cob"]);
        assert_eq!(find_bos(&list, "armcom.cob"), None);
    }

    /// The same fold the framework's own walk does, because a definition
    /// written on Windows names the script that way.
    #[test]
    fn finds_the_source_ignoring_case_and_separators_and_subfolders() {
        let list = listing(&["scripts/arm/ARMCOM.BOS"]);
        assert_eq!(
            find_bos(&list, "units\\ARMCOM.COB"),
            Some("scripts/arm/ARMCOM.BOS".into())
        );
    }

    /// A game that moved to Lua names its script `.lua`, and the source beside
    /// it is still `.bos`.
    #[test]
    fn finds_the_source_for_a_script_named_as_lua() {
        let list = listing(&["scripts/armcom.bos"]);
        assert_eq!(
            find_bos(&list, "armcom.lua"),
            Some("scripts/armcom.bos".into())
        );
    }

    /// A script is only ever loaded out of `scripts/`, and its source is only
    /// ever found there for the same reason.
    #[test]
    fn does_not_take_source_from_outside_the_scripts_folder() {
        let list = listing(&["examples/armcom.bos"]);
        assert_eq!(find_bos(&list, "armcom.cob"), None);
    }

    /// Beyond All Reason's house style, and SplinterFaction's: one line at the
    /// top of the script naming the game's shared library.
    #[test]
    fn finds_the_library_a_script_asks_for() {
        assert_eq!(
            include_names(r#"include("include/util.lua")"#),
            vec!["include/util.lua"]
        );
    }

    #[test]
    fn finds_a_library_named_with_single_quotes_and_spacing() {
        assert_eq!(
            include_names("common = include ( 'headers/common_lus.lua' )"),
            vec!["headers/common_lus.lua"]
        );
    }

    /// Zero-K's house style. Lua lets a call whose one argument is a string
    /// leave out the parentheses, and most of Zero-K's scripts do.
    #[test]
    fn finds_a_library_named_without_parentheses() {
        assert_eq!(
            include_names("include \"constants.lua\"\ninclude 'pieceControl.lua'\n"),
            vec!["constants.lua", "pieceControl.lua"]
        );
    }

    #[test]
    fn finds_every_library_in_the_order_asked_for() {
        let script = "include(\"a.lua\")\nlocal x = 1\ninclude(\"b.lua\")\n";
        assert_eq!(include_names(script), vec!["a.lua", "b.lua"]);
    }

    /// A name built at run time is not a name yet, so there is nothing to read.
    /// The preview says so when the script asks.
    #[test]
    fn finds_nothing_for_a_name_the_script_builds() {
        assert_eq!(
            include_names("include(prefix .. '.lua')"),
            Vec::<String>::new()
        );
    }

    /// `include` is the whole word. A game with its own `reinclude` helper is
    /// not naming a file the framework would load.
    #[test]
    fn does_not_match_a_word_that_merely_ends_in_include() {
        assert_eq!(include_names(r#"reinclude("a.lua")"#), Vec::<String>::new());
    }

    /// Zero-K's utility library names its command list and that list's folder
    /// of extra commands this way (`globals.lua`, `customcmds.lua`).
    #[test]
    fn finds_the_files_and_folders_a_library_names_through_vfs() {
        let text = "Spring.Utilities.CMD = VFS.Include(\"LuaRules/Configs/customcmds.lua\", nil, VFS.GAME)\nlocal files = VFS.DirList('LuaRules/Configs/ModCommands')\nVFS.Include(name)";
        assert_eq!(
            vfs_names(text),
            (
                vec!["LuaRules/Configs/customcmds.lua".to_string()],
                vec!["LuaRules/Configs/ModCommands".to_string()]
            )
        );
    }

    /// Only the folder's own files, which is what `VFS.DirList` lists, in the
    /// archive's spelling.
    #[test]
    fn lists_the_lua_files_directly_in_a_folder() {
        let list = listing(&[
            "LuaRules/Utilities/vector.lua",
            "LuaRules/Utilities/json.lua",
            "LuaRules/Utilities/readme.txt",
            "LuaRules/Utilities/old/vector.lua",
            "LuaRules/Utilities.lua",
        ]);
        assert_eq!(
            lua_files_in(&list, "luarules/utilities"),
            vec![
                "LuaRules/Utilities/json.lua",
                "LuaRules/Utilities/vector.lua"
            ]
        );
    }

    /// Run [`declared_script_lua`] against a stand-in for a game's definitions
    /// and read the answer back the way the FFI reader does: out of numbered
    /// `result` pieces, with `resultChunks` saying how many there are.
    ///
    /// Stock Lua 5.1 rather than unitsync's parser, for the reason the injected
    /// serializer is tested that way: the real parser needs a live libunitsync
    /// and an installed game. What it does check is the half that was broken,
    /// which is whether the answer is written down at all.
    fn declared(defs_lua: &str, unit_name: &str) -> Option<String> {
        let lua = mlua::Lua::new();
        let table: mlua::Table = lua
            .load(format!(
                "VFS = {{ Include = function() return {defs_lua} end }}\n{}",
                declared_script_lua(unit_name)
            ))
            .eval()
            .expect("the reader should run");
        let count: usize = table
            .get::<String>("resultChunks")
            .expect("the reader must say how many result pieces it wrote")
            .parse()
            .unwrap();
        (count > 0).then(|| {
            (1..=count)
                .map(|i| table.get::<String>(format!("result{i}")).unwrap())
                .collect()
        })
    }

    /// The whole bug: the name a definition declares, written down where the
    /// parser reads it from. Before this it was returned bare, which wrote no
    /// pieces at all, and read out of `unitDefs`, which a game's def scripts
    /// lowercase on the way out.
    #[test]
    fn reads_the_script_a_definition_declares() {
        let defs = "{ unitdefs = { armcom = { script = 'armcom_lus.lua' } } }";
        assert_eq!(declared(defs, "armcom"), Some("armcom_lus.lua".into()));
    }

    /// Most games declare nothing and let the engine default to `<unit>.cob`,
    /// so an empty answer has to be an answer rather than a failure.
    #[test]
    fn reads_nothing_for_a_unit_that_declares_no_script() {
        let defs = "{ unitdefs = { armcom = { name = 'Armada Commander' } } }";
        assert_eq!(declared(defs, "armcom"), None);
    }

    #[test]
    fn reads_nothing_for_a_unit_the_game_does_not_have() {
        let defs = "{ unitdefs = { armcom = { script = 'armcom_lus.lua' } } }";
        assert_eq!(declared(defs, "corcom"), None);
    }

    /// A game that files its key with capitals in it still gets the same unit
    /// the definition read got, which is the point of matching loosely.
    #[test]
    fn finds_the_unit_whatever_case_its_key_is_filed_under() {
        let defs = "{ unitdefs = { ArmCom = { script = 'armcom_lus.lua' } } }";
        assert_eq!(declared(defs, "armcom"), Some("armcom_lus.lua".into()));
    }
}
