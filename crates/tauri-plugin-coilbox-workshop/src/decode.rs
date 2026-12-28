//! Decoding a base64 tweak payload back to Lua, and as far into the project
//! model as its own shape allows (issue #1280).
//!
//! This is the inverse of `tweak_pack.rs` (issue #1277): that module packs
//! compiled chunks into `!bset` lines, this one reads a line, or a whole set
//! of a battle's mod options, back out. What it hands back is honest about
//! what it found rather than forcing everything into one shape:
//!
//!  - A slot that decodes to a plain Lua table (`{ ... }` holding only data)
//!    is **data**. `lua_table.rs` reads its structure, and the frontend can
//!    offer it as new units in a project.
//!  - A slot that decodes to a sequence of Lua statements is a **program**.
//!    A `tweakdefs` block full of loops and conditionals is not read back
//!    into any editable store: it is shown as Lua and nothing here ever runs
//!    its body.
//!  - Anything else, valid Lua that is neither shape, or text that does not
//!    parse at all, is **unrecognised**: still shown, never executed, never
//!    offered as structured data.
//!
//! A payload comes from whoever set up the battle, so none of it ever runs:
//!
//!  1. **Size is checked first.** A payload longer than
//!     `tweak_pack::PAYLOAD_CAP` (the same ceiling the packer enforces on the
//!     way out) is refused outright: not decoded and not parsed.
//!  2. **A block is compiled, never executed.** [`SpringLua::check_syntax`]
//!     loads the text and drops the result.
//!  3. **A table is read, never evaluated.** [`lua_table::read`] works on the
//!     text alone, and takes nothing but data.

use crate::lua_table;
use crate::tweak_pack::PAYLOAD_CAP;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use coilbox_springlua::SpringLua;
use serde::Serialize;
use std::collections::BTreeMap;

/// How much memory the syntax check may use, in bytes.
///
/// A slot filled to `PAYLOAD_CAP` took at most 184 KiB to compile when it was
/// measured, and sixty of them compiled in one VM held to 1 MiB.
const MEMORY_LIMIT: usize = 8 << 20;

/// Which BAR mod option a slot's key names, read the same way
/// `deliveryRoutes.ts`'s `TWEAK_KEY` does: `tweak(defs|units)(\d+)?`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SlotKind {
    Tweakdefs,
    Tweakunits,
    /// Neither: a bare pasted payload with no recognisable key, or one that
    /// could not be matched to either kind.
    Unknown,
}

/// What decoding one payload found. Every field that can be answered is,
/// even when an earlier one carries an error, so the caller always has
/// something to show rather than nothing.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedSlot {
    /// The key this came from: a mod option name (`tweakdefs3`), or
    /// `"pasted"` for a single ad hoc paste with no key of its own.
    pub key: String,
    pub kind: SlotKind,
    /// The numbered slot, when the key or an embedded `!bset` prefix named
    /// one. `Some(0)` for the bare slot, matching `tweak_pack::bset_prefix`.
    pub slot: Option<usize>,
    /// The decoded Lua, verbatim, once decoding got that far. `None` only
    /// when the payload could not even be turned into text: see `error`.
    pub lua: Option<String>,
    /// A leading `--[[ ... ]]` or run of `--` lines, if the payload opens
    /// with one. NuttyB's packer leaves one naming its source files, and
    /// this is the fingerprint issue #1280 asks to surface.
    pub manifest: Option<String>,
    /// `"table"`, `"block"` or `"unrecognised"`. See this module's own doc
    /// comment for what each means. Only set once `lua` is.
    pub form: Option<String>,
    /// The decoded structure, only when `form` is `"table"`. Absent for a
    /// block, never guessed at.
    pub table: Option<serde_json::Value>,
    /// Why decoding stopped short, in the user's own terms. Absent on a
    /// clean decode, even one classified `"unrecognised"`: that form is not
    /// itself an error, only a shape nothing here can act on.
    pub error: Option<String>,
}

/// Every slot decode found, bucketed the way `tweak_pack::TweakSlotPack` buckets
/// the other direction, and ordered by slot number within each bucket so
/// the frontend can show `tweakdefs`, `tweakdefs1`, `tweakdefs2`... in the
/// order they were meant to run.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedTweakSet {
    pub tweakdefs: Vec<DecodedSlot>,
    pub tweakunits: Vec<DecodedSlot>,
    /// A key that named neither kind, or a payload that could not be
    /// classified once decoded.
    pub unrecognised: Vec<DecodedSlot>,
}

/// Whether a key is the frontend's sentinel for an ad hoc paste with no key
/// of its own: `pasted` for a single one, and `pasted-0`, `pasted-1`, ... for
/// the lines of a multi-line paste, which `decodeTweakSet.ts` numbers so two
/// of them never collide as the same entry.
fn is_pasted_key(key: &str) -> bool {
    match key.strip_prefix("pasted") {
        None => false,
        Some("") => true,
        Some(rest) => rest
            .strip_prefix('-')
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())),
    }
}

/// Which line of a multi-line paste a key stands for, `None` for any other key.
fn pasted_line(key: &str) -> Option<usize> {
    key.strip_prefix("pasted-")?.parse().ok()
}

/// Decode every recognised key in a mod-options-shaped map: `tweakdefs`,
/// `tweakdefs1`..`tweakdefs29`, `tweakunits`, `tweakunits1`..`tweakunits29`,
/// and `pasted` (or `pasted-<n>`) for an ad hoc paste. Anything else in the
/// map (a battle's other mod options) is ignored rather than reported on,
/// since a caller handing over a whole options set should not get back a
/// complaint about every key that was never a tweak slot.
pub fn decode_many(entries: &BTreeMap<String, String>) -> Result<DecodedTweakSet, String> {
    let lua = SpringLua::new(std::env::temp_dir())
        .and_then(|lua| lua.set_memory_limit(MEMORY_LIMIT).map(|()| lua))
        .map_err(|e| format!("Could not start the Lua syntax check: {e}"))?;

    // The map sorts by text, which puts the eleventh pasted line after the second.
    let mut entries: Vec<_> = entries.iter().collect();
    entries.sort_by_key(|(key, _)| pasted_line(key));

    let mut out = DecodedTweakSet::default();
    for (key, raw) in entries {
        if !is_pasted_key(key) && slot_kind_and_index(key).0 == SlotKind::Unknown {
            continue; // Not a tweak slot at all, and not this function's to report on.
        }
        let slot = decode_one(&lua, key, raw);
        match slot.kind {
            SlotKind::Tweakdefs => out.tweakdefs.push(slot),
            SlotKind::Tweakunits => out.tweakunits.push(slot),
            SlotKind::Unknown => out.unrecognised.push(slot),
        }
    }
    out.tweakdefs.sort_by_key(|s| s.slot.unwrap_or(usize::MAX));
    out.tweakunits.sort_by_key(|s| s.slot.unwrap_or(usize::MAX));
    Ok(out)
}

/// Decode one payload. `key_hint` is the map key it was read under. An
/// embedded `!bset <key> ` prefix on `raw` itself, if present, overrides it,
/// since that is the more specific fact when a whole line was pasted intact.
pub fn decode_one(lua: &SpringLua, key_hint: &str, raw: &str) -> DecodedSlot {
    let (prefixed_key, remainder) = strip_bset_prefix(raw);
    let key = prefixed_key.unwrap_or_else(|| key_hint.to_string());
    let (kind, slot) = slot_kind_and_index(&key);

    let normalized = normalize_base64(remainder);
    if normalized.is_empty() {
        return DecodedSlot {
            key,
            kind,
            slot,
            lua: None,
            manifest: None,
            form: None,
            table: None,
            error: Some("There is nothing to decode.".to_string()),
        };
    }
    if normalized.len() > PAYLOAD_CAP {
        return DecodedSlot {
            key,
            kind,
            slot,
            lua: None,
            manifest: None,
            form: None,
            table: None,
            error: Some(format!(
                "This payload is {} characters, over the {PAYLOAD_CAP} coilbox will decode. Left as text rather than run through anything.",
                normalized.len(),
            )),
        };
    }

    let bytes = match URL_SAFE_NO_PAD.decode(&normalized) {
        Ok(bytes) => bytes,
        Err(e) => {
            return DecodedSlot {
                key,
                kind,
                slot,
                lua: None,
                manifest: None,
                form: None,
                table: None,
                error: Some(format!("Not valid base64: {e}")),
            }
        }
    };
    let text = match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(e) => {
            return DecodedSlot {
                key,
                kind,
                slot,
                lua: None,
                manifest: None,
                form: None,
                table: None,
                error: Some(format!("The decoded bytes are not valid UTF-8 text: {e}")),
            }
        }
    };

    let manifest = leading_comment(&text);
    // The whole text, comments included, as the game reads it.
    let (form, table) = if lua.check_syntax(&text, &key).is_ok() {
        ("block", None)
    } else {
        match lua_table::read(&text) {
            Some(value) if value.is_object() => ("table", Some(value)),
            _ => ("unrecognised", None),
        }
    };

    DecodedSlot {
        key,
        kind,
        slot,
        lua: Some(text),
        manifest,
        form: Some(form.to_string()),
        table,
        error: None,
    }
}

/// Strip a `!bset tweak<defs|units><n> ` prefix if the pasted text still has
/// it (a real-world paste, issue #1280's own requirement), and read off the
/// key it names. `tweak_pack::bset_prefix` writes exactly this shape, and other
/// tools write `!bSet`, so the command itself is matched case-insensitively.
fn strip_bset_prefix(text: &str) -> (Option<String>, &str) {
    let trimmed = text.trim();
    let Some(head) = trimmed.get(..5) else {
        return (None, trimmed);
    };
    if !head.eq_ignore_ascii_case("!bset") {
        return (None, trimmed);
    }
    let after = trimmed[5..].trim_start();
    let mut parts = after.splitn(2, char::is_whitespace);
    let key = parts.next().unwrap_or("").trim();
    let rest = parts.next().unwrap_or("").trim_start();
    if key.is_empty() {
        return (None, trimmed);
    }
    (Some(key.to_string()), rest)
}

/// Base64 text as a real paste actually arrives: padding a paste tool added
/// back, whitespace from wrapped chat text, and either alphabet, normalised
/// to the URL-safe one every route in this project encodes with. Converting
/// rather than trying both alphabets keeps this to one decode attempt.
fn normalize_base64(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_whitespace() && *c != '=')
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            other => other,
        })
        .collect()
}

/// A key's kind and numbered slot, matching `deliveryRoutes.ts`'s own
/// `TWEAK_KEY` pattern: `tweak(defs|units)(\d+)?`. The bare key is slot 0,
/// numbered ones from 1, the same convention `tweak_pack::bset_prefix` writes.
/// Any case, as there, because the engine lowers every key in a start script.
fn slot_kind_and_index(key: &str) -> (SlotKind, Option<usize>) {
    let key = key.to_ascii_lowercase();
    for (prefix, kind) in [
        ("tweakdefs", SlotKind::Tweakdefs),
        ("tweakunits", SlotKind::Tweakunits),
    ] {
        let Some(rest) = key.strip_prefix(prefix) else {
            continue;
        };
        if rest.is_empty() {
            return (kind, Some(0));
        }
        if rest.bytes().all(|b| b.is_ascii_digit()) {
            if let Ok(n) = rest.parse::<usize>() {
                return (kind, Some(n));
            }
        }
    }
    (SlotKind::Unknown, None)
}

/// A leading `--[[ ... ]]` block comment, or a leading run of `--` line
/// comments, whichever the text opens with. This is where NuttyB's packer
/// leaves the manifest naming its source files.
///
/// Only a title for the slot. It does not follow every rule Lua has for
/// comments, so nothing else may go by where it says a comment ends.
fn leading_comment(lua: &str) -> Option<String> {
    let trimmed = lua.trim_start();
    if let Some(rest) = trimmed.strip_prefix("--[[") {
        let body = rest[..rest.find("]]")?].trim();
        return (!body.is_empty()).then(|| body.to_string());
    }
    let lines: Vec<&str> = trimmed
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map_while(|line| line.strip_prefix("--"))
        .map(str::trim)
        .collect();
    (!lines.is_empty()).then(|| lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compile::{Chunk, LuaForm};
    use crate::tweak_pack;

    fn lua() -> SpringLua {
        SpringLua::new(std::env::temp_dir()).expect("lua")
    }

    fn entries(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    // -- strip_bset_prefix / normalize_base64 -----------------------------

    #[test]
    fn a_bset_line_is_split_into_its_key_and_payload() {
        let (key, rest) = strip_bset_prefix("!bset tweakdefs3 abc123");
        assert_eq!(key.as_deref(), Some("tweakdefs3"));
        assert_eq!(rest, "abc123");
    }

    #[test]
    fn bare_base64_has_no_prefix_to_find() {
        let (key, rest) = strip_bset_prefix("abc123");
        assert_eq!(key, None);
        assert_eq!(rest, "abc123");
    }

    /// A real paste: padding a clipboard tool added back, and the line
    /// wrapped across two with a newline in the middle.
    #[test]
    fn padding_and_whitespace_survive_a_real_paste() {
        let clean = normalize_base64("abc123");
        let messy = normalize_base64("  abc\n123==  ");
        assert_eq!(clean, messy);
    }

    #[test]
    fn either_base64_alphabet_normalises_to_the_url_safe_one() {
        assert_eq!(normalize_base64("a+b/c"), "a-b_c");
        assert_eq!(normalize_base64("a-b_c"), "a-b_c");
    }

    // -- slot_kind_and_index ------------------------------------------------

    /// The engine lowers every key in a start script, so `TweakDefs` reaches a game
    /// as its `tweakdefs` slot. Left out here, it would run and not be shown.
    #[test]
    fn a_slot_key_in_another_case_is_the_same_slot() {
        assert_eq!(
            slot_kind_and_index("TweakDefs"),
            (SlotKind::Tweakdefs, Some(0))
        );
        assert_eq!(
            slot_kind_and_index("TWEAKUNITS12"),
            (SlotKind::Tweakunits, Some(12))
        );
    }

    #[test]
    fn the_bare_key_is_slot_zero_and_a_numbered_one_counts_from_one() {
        assert_eq!(
            slot_kind_and_index("tweakdefs"),
            (SlotKind::Tweakdefs, Some(0))
        );
        assert_eq!(
            slot_kind_and_index("tweakdefs3"),
            (SlotKind::Tweakdefs, Some(3))
        );
        assert_eq!(
            slot_kind_and_index("tweakunits12"),
            (SlotKind::Tweakunits, Some(12))
        );
        assert_eq!(
            slot_kind_and_index("startpostype"),
            (SlotKind::Unknown, None)
        );
        assert_eq!(slot_kind_and_index("pasted"), (SlotKind::Unknown, None));
    }

    // -- leading_comment ---------------------------------------------------

    #[test]
    fn a_block_comment_manifest_is_read_off_the_head() {
        let text = "--[[ Source: alpha.lua, beta.lua ]]\ndo x = 1 end";
        assert_eq!(
            leading_comment(text).as_deref(),
            Some("Source: alpha.lua, beta.lua")
        );
    }

    #[test]
    fn a_run_of_line_comments_is_joined() {
        let text = "-- Source: alpha.lua\n-- Source: beta.lua\ndo x = 1 end";
        assert_eq!(
            leading_comment(text).as_deref(),
            Some("Source: alpha.lua\nSource: beta.lua")
        );
    }

    #[test]
    fn no_leading_comment_is_none() {
        assert_eq!(leading_comment("do x = 1 end"), None);
    }

    /// Comments end where Lua ends them, and the table is the one Lua reads.
    #[test]
    fn a_table_after_any_kind_of_comment_is_the_one_lua_reads() {
        for text in [
            // A long comment that opens after a line comment.
            "-- a\n--[[ b\n{ x = 1 } --]] { x = 2 }",
            // A long comment with `=` in its brackets.
            "--[==[ a\n{ x = 1 } --]==] { x = 2 }",
            // A line comment that ends in a bare carriage return.
            "-- a\r{ x = 2 }",
            "-- a\r{ x = 2,\n--[[ b ]] y = 3 }",
        ] {
            let lua = lua();
            let slot = decode_one(&lua, "tweakunits", &URL_SAFE_NO_PAD.encode(text));
            let evaluated = lua.eval_expr_value(text, "table").expect("a table");
            assert_eq!(evaluated["x"], serde_json::json!(2), "{text}");
            assert_eq!(slot.form.as_deref(), Some("table"), "{text}");
            assert_eq!(slot.table, Some(evaluated), "{text}");
        }
        // Lua sees two tables here, which is not one table.
        assert_eq!(form_of("-- a\r{ x = 1 }\n{ x = 2 }"), "unrecognised");
    }

    /// NuttyB's own shape: a manifest comment, then the data table. The
    /// comment must not stop it being read as data, or a whole set of unit
    /// tweaks imports as read-only Lua with nothing editable in it.
    #[test]
    fn a_table_behind_a_manifest_comment_is_still_data() {
        let payload = URL_SAFE_NO_PAD.encode(
            "-- MainUnits\n-- Source: [\"lua/main-units.lua\"]\n{cortron={energycost=42000}}",
        );
        let slot = decode_one(&lua(), "tweakunits", &payload);
        assert_eq!(slot.form.as_deref(), Some("table"));
        assert_eq!(
            slot.table.expect("table")["cortron"]["energycost"],
            serde_json::json!(42000)
        );
        // The Lua shown back is still the payload verbatim, manifest included.
        assert!(slot.lua.expect("lua").starts_with("-- MainUnits"));
    }

    /// A commander's weapon list with a gap in it: ordinary unit-def data,
    /// and not a Lua sequence, so it only crosses into JSON once its keys are
    /// numbered as strings. `lua::table_key` writes those back out as `[1]`.
    #[test]
    fn a_numbered_table_with_a_gap_still_decodes_as_data() {
        let payload = URL_SAFE_NO_PAD
            .encode("{corcom={weapons={[1]={def='disintegrator'},[3]={def='shield'}}}}");
        let slot = decode_one(&lua(), "tweakunits", &payload);
        assert_eq!(slot.form.as_deref(), Some("table"));
        let table = slot.table.expect("table");
        assert_eq!(
            table["corcom"]["weapons"]["1"]["def"],
            serde_json::json!("disintegrator")
        );
        assert_eq!(
            table["corcom"]["weapons"]["3"]["def"],
            serde_json::json!("shield")
        );
    }

    /// A table that really is a sequence keeps its shape, so nothing that
    /// already read a decoded array has to change.
    #[test]
    fn a_real_sequence_still_crosses_as_an_array() {
        let payload = URL_SAFE_NO_PAD.encode("{armcom={buildoptions={'armsolar','armlab'}}}");
        let slot = decode_one(&lua(), "tweakunits", &payload);
        assert_eq!(
            slot.table.expect("table")["armcom"]["buildoptions"],
            serde_json::json!(["armsolar", "armlab"])
        );
    }

    /// The `(` guard has to run against the body, not the comment: a call
    /// hidden after a manifest must still be refused a real evaluation.
    #[test]
    fn a_manifest_cannot_smuggle_a_call_past_the_guard() {
        let payload = URL_SAFE_NO_PAD.encode("-- harmless\n{ x = string.rep(\"a\", 9) }");
        let slot = decode_one(&lua(), "tweakunits", &payload);
        assert_eq!(slot.form.as_deref(), Some("unrecognised"));
        assert!(slot.table.is_none());
    }

    // -- nothing in a payload runs -------------------------------------------

    /// The form a payload decodes to, after checking that decoding it did not
    /// set the global these tests write to.
    fn form_of(text: &str) -> String {
        let lua = lua();
        let slot = decode_one(&lua, "tweakdefs", &URL_SAFE_NO_PAD.encode(text));
        let after = lua
            .eval_value_raw("return { ran = ran ~= nil }", "after")
            .expect("the globals");
        assert_eq!(after["ran"], serde_json::json!(false), "{text} ran");
        assert!(slot.error.is_none());
        assert_eq!(slot.lua.as_deref(), Some(text), "the text is still shown");
        assert_eq!(slot.table.is_some(), slot.form.as_deref() == Some("table"));
        slot.form.expect("a form")
    }

    #[test]
    fn a_program_is_not_run() {
        assert_eq!(form_of("ran = true"), "block");
    }

    #[test]
    fn an_unmatched_end_is_not_a_program() {
        assert_eq!(
            form_of("end ran = true local _ = function()"),
            "unrecognised"
        );
    }

    #[test]
    fn a_table_with_a_call_in_it_is_not_read_as_data() {
        for text in [
            "{ x = (function() ran = true end)() }",
            "{ x = string.rep(\"a\", 9) }",
            "{ y = (\"a\"):upper() }",
        ] {
            assert_eq!(form_of(text), "unrecognised", "{text}");
        }
    }

    #[test]
    fn a_quote_inside_a_string_does_not_hide_a_call() {
        assert_eq!(
            form_of("{ x = '\"', y = string.rep(\"a\", 9) }"),
            "unrecognised"
        );
    }

    #[test]
    fn a_quote_inside_a_long_comment_does_not_hide_a_call() {
        assert_eq!(
            form_of("{ --[[ \" ]] y = string.rep(\"a\", 9) }"),
            "unrecognised"
        );
    }

    #[test]
    fn a_quote_inside_a_line_comment_does_not_hide_a_call() {
        assert_eq!(
            form_of("{ -- \"\n y = string.rep(\"a\", 9) }"),
            "unrecognised"
        );
    }

    #[test]
    fn a_call_with_a_string_and_no_paren_is_not_read_as_data() {
        assert_eq!(form_of("{ y = string.upper\"a\" }"), "unrecognised");
        assert_eq!(form_of("{ y = string.upper[[a]] }"), "unrecognised");
    }

    #[test]
    fn a_call_with_a_table_and_no_paren_is_not_read_as_data() {
        assert_eq!(form_of("{ y = f{1} }"), "unrecognised");
        assert_eq!(form_of("{ y = unpack{1} }"), "unrecognised");
    }

    #[test]
    fn a_paren_inside_a_string_is_not_mistaken_for_a_call() {
        assert_eq!(form_of("{ x = \"(not a call)\" }"), "table");
    }

    #[test]
    fn a_compiled_chunk_is_not_a_program() {
        assert_eq!(form_of("\u{1b}LuaQ"), "unrecognised");
    }

    // -- decode_one: classification -----------------------------------------

    #[test]
    fn a_data_table_decodes_and_evaluates() {
        let payload = URL_SAFE_NO_PAD.encode("{ [\"armcom\"] = { maxDamage = 9000 } }");
        let slot = decode_one(&lua(), "tweakunits", &payload);
        assert_eq!(slot.form.as_deref(), Some("table"));
        assert!(slot.error.is_none());
        let table = slot.table.expect("table");
        assert_eq!(table["armcom"]["maxDamage"], serde_json::json!(9000));
    }

    #[test]
    fn a_block_decodes_but_is_never_evaluated() {
        let payload = URL_SAFE_NO_PAD
            .encode("-- Units switched off.\ndo\n  local off = { [\"armflash\"] = true }\nend");
        let slot = decode_one(&lua(), "tweakdefs", &payload);
        assert_eq!(slot.form.as_deref(), Some("block"));
        assert!(slot.table.is_none());
        assert!(slot.lua.is_some());
    }

    #[test]
    fn text_that_is_not_lua_at_all_is_unrecognised_not_an_error() {
        let payload = URL_SAFE_NO_PAD.encode("not lua at all {{{");
        let slot = decode_one(&lua(), "pasted", &payload);
        assert_eq!(slot.form.as_deref(), Some("unrecognised"));
        assert!(slot.error.is_none());
        assert!(slot.table.is_none());
    }

    #[test]
    fn a_bset_prefix_still_attached_is_stripped_and_the_key_recovered() {
        let payload = URL_SAFE_NO_PAD.encode("{ x = 1 }");
        let slot = decode_one(&lua(), "pasted", &format!("!bset tweakunits3 {payload}"));
        assert_eq!(slot.key, "tweakunits3");
        assert_eq!(slot.kind, SlotKind::Tweakunits);
        assert_eq!(slot.slot, Some(3));
        assert_eq!(slot.form.as_deref(), Some("table"));
    }

    #[test]
    fn an_oversized_payload_is_refused_before_touching_the_lua_vm() {
        let huge = "a".repeat(PAYLOAD_CAP + 1);
        let slot = decode_one(&lua(), "tweakdefs", &huge);
        assert!(slot.error.is_some());
        assert!(slot.lua.is_none());
    }

    #[test]
    fn invalid_base64_is_reported_rather_than_panicking() {
        let slot = decode_one(&lua(), "tweakdefs", "not-valid-base64-!!!");
        assert!(slot.error.is_some());
    }

    #[test]
    fn bytes_that_are_not_utf8_are_reported() {
        let payload = URL_SAFE_NO_PAD.encode([0xff, 0xfe, 0xfd]);
        let slot = decode_one(&lua(), "tweakdefs", &payload);
        assert!(slot.error.is_some());
    }

    // -- decode_many ----------------------------------------------------

    /// Every slot a game has, `tweakdefs` and `tweakunits` with their 29
    /// numbers each, filled to the cap, still fits the memory limit.
    #[test]
    fn a_full_set_of_full_slots_decodes() {
        let text = "function a()end ".repeat(PAYLOAD_CAP * 3 / 4 / 16);
        let payload = URL_SAFE_NO_PAD.encode(text);
        assert_eq!(payload.len(), PAYLOAD_CAP);
        let all = (0..30)
            .flat_map(|n| [format!("tweakdefs{n}"), format!("tweakunits{n}")])
            .map(|key| (key, payload.clone()))
            .collect();
        let set = decode_many(&all).expect("decode");
        assert_eq!(set.tweakdefs.len() + set.tweakunits.len(), 60);
        for slot in set.tweakdefs.iter().chain(&set.tweakunits) {
            assert_eq!(slot.form.as_deref(), Some("block"), "{}", slot.key);
        }
    }

    #[test]
    fn decode_many_buckets_by_kind_and_orders_by_slot() {
        let unit_payload = URL_SAFE_NO_PAD.encode("{ x = 1 }");
        let defs_payload = URL_SAFE_NO_PAD.encode("do x = 1 end");
        let set = decode_many(&entries(&[
            ("tweakunits", &unit_payload),
            ("tweakdefs2", &defs_payload),
            ("tweakdefs", &defs_payload),
            ("startpostype", "2"), // Not a tweak key: ignored.
        ]))
        .expect("decode");
        assert_eq!(set.tweakunits.len(), 1);
        assert_eq!(set.tweakdefs.len(), 2);
        assert_eq!(set.tweakdefs[0].key, "tweakdefs");
        assert_eq!(set.tweakdefs[1].key, "tweakdefs2");
        assert!(set.unrecognised.is_empty());
    }

    /// A multi-line paste numbers its bare entries `pasted-0`, `pasted-1`,
    /// ... so two of them never collide. Those are still ad hoc pastes and
    /// must decode, rather than being read as somebody's other mod option.
    #[test]
    fn a_numbered_pasted_key_is_decoded_like_the_bare_one() {
        let payload = URL_SAFE_NO_PAD.encode("{ x = 1 }");
        let set = decode_many(&entries(&[
            ("pasted-0", &payload),
            ("pasted-1", &format!("!bset tweakdefs2 {payload}")),
        ]))
        .expect("decode");
        assert_eq!(set.unrecognised.len(), 1);
        assert_eq!(set.tweakdefs.len(), 1);
        assert_eq!(set.tweakdefs[0].key, "tweakdefs2");
    }

    /// The lines of a paste can be programs that build on each other, so they
    /// run in the order they were pasted (issue #7044).
    #[test]
    fn pasted_lines_keep_their_order_past_the_tenth() {
        let payload = URL_SAFE_NO_PAD.encode("do x = 1 end");
        let keys: Vec<String> = (0..12).map(|n| format!("pasted-{n}")).collect();
        let pasted: Vec<_> = keys.iter().map(|k| (k.as_str(), &*payload)).collect();
        let set = decode_many(&entries(&pasted)).expect("decode");
        let got: Vec<_> = set.unrecognised.iter().map(|s| s.key.as_str()).collect();
        assert_eq!(got, keys);
    }

    #[test]
    fn a_bset_prefix_is_stripped_however_it_is_capitalised() {
        let (key, rest) = strip_bset_prefix("!bSet tweakdefs3 abc123");
        assert_eq!(key.as_deref(), Some("tweakdefs3"));
        assert_eq!(rest, "abc123");
    }

    #[test]
    fn a_pasted_key_with_no_prefix_lands_in_unrecognised() {
        let payload = URL_SAFE_NO_PAD.encode("{ x = 1 }");
        let set = decode_many(&entries(&[("pasted", &payload)])).expect("decode");
        assert_eq!(set.unrecognised.len(), 1);
        assert_eq!(set.unrecognised[0].form.as_deref(), Some("table"));
    }

    /// The strongest test available: what `tweak_pack::pack` produces for a
    /// real compiled project decodes back to the same Lua. Both forms come
    /// back as one block, since a table is packed as the block that merges
    /// it (issue #3126).
    #[test]
    fn a_tweak_pack_line_decodes_back_to_the_same_lua() {
        let chunks = vec![
            Chunk {
                form: LuaForm::Table,
                title: "1 field change".to_string(),
                reason: "test".to_string(),
                lua: "{\n  [\"armcom\"] = { maxDamage = 9000 },\n}".to_string(),
                unit: Some("armcom".to_string()),
            },
            Chunk {
                form: LuaForm::Block,
                title: "1 unit switched off".to_string(),
                reason: "test".to_string(),
                lua: "-- Units switched off.\ndo\n  local off = { [\"armflash\"] = true }\nend"
                    .to_string(),
                unit: Some("armflash".to_string()),
            },
        ];
        let pack = tweak_pack::pack(&chunks);
        assert_eq!(pack.tweakdefs.len(), 1);

        let defs_slot = decode_one(&lua(), "pasted", &pack.tweakdefs[0]);
        assert_eq!(defs_slot.kind, SlotKind::Tweakdefs);
        assert_eq!(defs_slot.slot, Some(0));
        assert_eq!(defs_slot.form.as_deref(), Some("block"));
        assert!(defs_slot.table.is_none());
        let decoded = defs_slot.lua.expect("lua");
        assert!(decoded.contains("local changes = { [\"armcom\"] = { maxDamage = 9000 }, }"));
        assert!(decoded.contains("local off = { [\"armflash\"] = true }"));
    }
}
