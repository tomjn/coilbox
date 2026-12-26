//! Sandbox construction: a VM from [`limits`], the `VFS` and `Spring` globals,
//! and the Lua-side bootstrap (`__lowerkeys`, missing-global recording).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::Arc;

use mlua::{Lua, VmState};

use crate::limits::{self, Limits};
use crate::vfs;

/// Build a fresh sandboxed VM rooted at `root`, reading `files` in place of
/// the disk where it has them, and held to `limits`.
pub fn sandbox(
    root: &Path,
    files: Arc<BTreeMap<PathBuf, String>>,
    limits: &Rc<Limits>,
) -> mlua::Result<Lua> {
    let lua = limits::vm(limits)?;
    let counted = Rc::clone(limits);
    lua.set_global_hook(limits::triggers(), move |_lua, _debug| {
        counted.ran().map(|()| VmState::Continue)
    })?;

    vfs::install(&lua, root, files, limits)?;
    install_spring_stub(&lua)?;
    bootstrap(&lua)?;
    Ok(lua)
}

/// Minimal `Spring` global. Real config occasionally reads engine constants;
/// stub the table so attribute access doesn't hard-error, and grow it as
/// fixtures reveal what files actually use. Unknown `Spring.*` keys read as nil.
fn install_spring_stub(lua: &Lua) -> mlua::Result<()> {
    let spring = lua.create_table()?;
    lua.globals().set("Spring", spring)?;
    Ok(())
}

/// Lua-side helpers installed into every VM:
/// - `__lowerkeys(t)`: recursively lowercases string keys, mirroring the
///   engine's normalization of `mapinfo.lua`/`modinfo.lua` so typed structs use
///   canonical lowercase field names. Integer keys (e.g. `{r,g,b}` colours) are
///   untouched, so colour arrays survive as sequences.
/// - a `_G` `__index` that records reads of undefined globals into
///   `__missing_globals` (diagnostics: shows what `Spring.*`/globals a file
///   wanted that we don't stub) while returning nil — graceful, not silent.
/// - a `getfenv` that only returns `_G`.
fn bootstrap(lua: &Lua) -> mlua::Result<()> {
    lua.load(
        r#"
        function __lowerkeys(t)
            if type(t) ~= 'table' then return t end
            local r = {}
            for k, v in pairs(t) do
                if type(k) == 'string' then k = string.lower(k) end
                r[k] = __lowerkeys(v)
            end
            return r
        end

        -- The standard map template shares its table with included files through
        -- `getfenv()`. The real one is removed above, and this one can only hand
        -- back the globals.
        local globals = _G
        function getfenv() return globals end

        local _missing = {}
        __missing_globals = _missing
        setmetatable(_G, {
            __index = function(_, k)
                _missing[k] = true
                return nil
            end,
        })
        "#,
    )
    .set_name("springlua:bootstrap")
    .exec()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn getfenv_only_ever_hands_back_the_globals_and_setfenv_is_gone() {
        let lua = sandbox(Path::new("."), Arc::default(), &Rc::default()).unwrap();
        lua.load(
            r#"
            local function inner()
                getfenv()["shared"] = 1
                assert(getfenv(0) == _G and getfenv(2) == _G and getfenv(print) == _G)
            end
            inner()
            assert(shared == 1)
            assert(setfenv == nil and loadstring == nil)
            "#,
        )
        .exec()
        .unwrap();
    }
}
