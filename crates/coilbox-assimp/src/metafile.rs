//! The Lua file the engine reads beside an Assimp model.
//!
//! The caller runs the file, because only it can open the archive the model
//! sits in, and hands over whatever table the file returned as JSON. This reads
//! that table the way the engine's `LuaParser` and `LuaTable` read it
//! (`rts/Lua/LuaParser.cpp`): keys are lowercased throughout before anything
//! looks at them, and each value is coerced by the same rules the engine's
//! getters use.

use serde_json::{Map, Value};

/// What a model's metafile says, with the engine's defaults for anything it
/// leaves out.
#[derive(Debug, Clone, PartialEq)]
pub struct Metafile {
    pub tex1: String,
    pub tex2: String,
    /// Turn the root piece 180 degrees about Y, to match the axes of `.s3o`
    /// and `.3do` models (`AssParser.cpp`, the `s3ocompat` branch in `Load`).
    pub s3o_compat: bool,
    /// Swap the `id` and `name` of every Collada `<node>` before Assimp reads
    /// the file (`PreProcessFileBuffer` in `AssParser.cpp`).
    pub node_names_from_ids: bool,
    /// Draw the textures upside down. The engine defaults this to true for
    /// Assimp models, and its own source calls that default wrong but keeps it.
    pub flip_textures: bool,
    /// Invert the alpha of `tex1`, which is where the team colour mask rides.
    /// Also true unless the file says otherwise.
    pub invert_team_colour: bool,
    pub mins: Option<[f32; 3]>,
    pub maxs: Option<[f32; 3]>,
    pub midpos: Option<[f32; 3]>,
    pub radius: Option<f32>,
    pub height: Option<f32>,
    /// The `pieces` table, keys already lowercased.
    pub(crate) pieces: Value,
}

impl Default for Metafile {
    /// What the engine uses for a model with no metafile at all.
    fn default() -> Self {
        Metafile {
            tex1: String::new(),
            tex2: String::new(),
            s3o_compat: false,
            node_names_from_ids: false,
            flip_textures: true,
            invert_team_colour: true,
            mins: None,
            maxs: None,
            midpos: None,
            radius: None,
            height: None,
            pieces: Value::Null,
        }
    }
}

impl Metafile {
    /// Read the table a metafile returned.
    ///
    /// Anything that is not a table reads as no metafile, which is what the
    /// engine makes of a file that returns something else.
    pub fn from_value(value: &Value) -> Metafile {
        let root = lower_keys(value);
        if !root.is_object() {
            return Metafile::default();
        }
        let defaults = Metafile::default();
        Metafile {
            tex1: string_at(&root, "tex1").unwrap_or_default(),
            tex2: string_at(&root, "tex2").unwrap_or_default(),
            s3o_compat: bool_at(&root, "s3ocompat").unwrap_or(defaults.s3o_compat),
            node_names_from_ids: bool_at(&root, "nodenamesfromids")
                .unwrap_or(defaults.node_names_from_ids),
            flip_textures: bool_at(&root, "fliptextures").unwrap_or(defaults.flip_textures),
            invert_team_colour: bool_at(&root, "invertteamcolor")
                .unwrap_or(defaults.invert_team_colour),
            mins: float3_at(&root, "mins"),
            maxs: float3_at(&root, "maxs"),
            midpos: float3_at(&root, "midpos"),
            radius: float_at(&root, "radius"),
            height: float_at(&root, "height"),
            pieces: root.get("pieces").cloned().unwrap_or(Value::Null),
        }
    }

    /// The piece table for `name`, and the piece it is nested inside if it is
    /// nested in another piece's table.
    ///
    /// `GetPieceTableRecursively` in `AssParser.cpp`: the name is looked for
    /// directly under `pieces` first, then inside every table below it, depth
    /// first. A match below the top level records the key of the table it was
    /// found in as its parent, and that key is lowercased like every other key,
    /// so a nested piece whose parent's name has capitals names a parent that
    /// does not exist, in the engine as here.
    pub(crate) fn piece(&self, name: &str) -> (Option<&Value>, Option<String>) {
        let mut nested = None;
        let found = find_piece(&self.pieces, &name.to_lowercase(), "", &mut nested);
        (found, nested)
    }
}

fn find_piece<'a>(
    table: &'a Value,
    name: &str,
    parent: &str,
    nested: &mut Option<String>,
) -> Option<&'a Value> {
    let Value::Object(map) = table else {
        return None;
    };
    if let Some(hit) = map.get(name).filter(|v| is_table(v)) {
        if !parent.is_empty() {
            *nested = Some(parent.to_string());
        }
        return Some(hit);
    }
    map.iter()
        .find_map(|(key, sub)| find_piece(sub, name, key, nested))
}

/// A Lua table arrives as an object or, when its keys run 1 to n, an array.
fn is_table(v: &Value) -> bool {
    v.is_object() || v.is_array()
}

/// `LuaUtils::LowerKeys`, which the parser runs over the whole returned table.
fn lower_keys(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (k.to_lowercase(), lower_keys(v)))
                .collect::<Map<_, _>>(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(lower_keys).collect()),
        other => other.clone(),
    }
}

/// `LuaTable::Get` for a string: a string, or a number written as one.
pub(crate) fn string_at(table: &Value, key: &str) -> Option<String> {
    match table.get(key)? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// `ParseBoolean`: a boolean, a number other than zero, or the strings `1`,
/// `true`, `0` and `false` in any case. Anything else is the default.
pub(crate) fn bool_at(table: &Value, key: &str) -> Option<bool> {
    match table.get(key)? {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => n.as_f64().map(|n| n != 0.0),
        Value::String(s) => match s.to_lowercase().as_str() {
            "1" | "true" => Some(true),
            "0" | "false" => Some(false),
            _ => None,
        },
        _ => None,
    }
}

/// `LuaTable::Get` for a float: a number, or a string Lua can read as one. A
/// string it cannot read comes back as zero rather than the default, because
/// the engine only falls back when the value is neither a number nor a string.
pub(crate) fn float_at(table: &Value, key: &str) -> Option<f32> {
    match table.get(key)? {
        Value::Number(n) => n.as_f64().map(|n| n as f32),
        Value::String(s) => Some(s.trim().parse::<f32>().unwrap_or(0.0)),
        _ => None,
    }
}

/// `ParseFloat3`: a table holding numbers at 1, 2 and 3, or a string of three
/// numbers separated by spaces.
pub(crate) fn float3_at(table: &Value, key: &str) -> Option<[f32; 3]> {
    let number = |v: Option<&Value>| match v? {
        Value::Number(n) => n.as_f64().map(|n| n as f32),
        Value::String(s) => s.trim().parse::<f32>().ok(),
        _ => None,
    };
    match table.get(key)? {
        Value::Array(items) => Some([
            number(items.first())?,
            number(items.get(1))?,
            number(items.get(2))?,
        ]),
        Value::Object(map) => Some([
            number(map.get("1"))?,
            number(map.get("2"))?,
            number(map.get("3"))?,
        ]),
        Value::String(s) => {
            let mut parts = s.split_whitespace().map(|p| p.parse::<f32>().ok());
            Some([parts.next()??, parts.next()??, parts.next()??])
        }
        _ => None,
    }
}

/// Swap the `id` and `name` of every Collada `<node>` tag written exactly as the
/// engine's pattern expects, in place, the way `PreProcessFileBuffer` does.
///
/// The pattern is `<node id="X" name="Y" type="Z">` with `X` and `Y` made of
/// letters, digits, `_` and `-`, and `Z` of letters. A tag written any other way,
/// such as with its attributes in another order, is left alone in the engine, so
/// it is left alone here too. Swapping keeps the tag the same length.
pub(crate) fn swap_node_ids_and_names(bytes: &mut [u8]) {
    if !contains(bytes, b"COLLADA") {
        return;
    }
    const OPEN: &[u8] = b"<node id=\"";
    let mut at = 0;
    while let Some(found) = find(&bytes[at..], OPEN) {
        let start = at + found;
        match parse_node_tag(&bytes[start..]) {
            Some((len, id, name, kind)) => {
                let swapped = [
                    b"<node id=\"".as_slice(),
                    &name,
                    b"\" name=\"",
                    &id,
                    b"\" type=\"",
                    &kind,
                    b"\">",
                ]
                .concat();
                bytes[start..start + len].copy_from_slice(&swapped);
                at = start + len;
            }
            None => at = start + 1,
        }
    }
}

type NodeTag = (usize, Vec<u8>, Vec<u8>, Vec<u8>);

/// One `<node id="X" name="Y" type="Z">` at the start of `bytes`, as its length
/// and the three values.
fn parse_node_tag(bytes: &[u8]) -> Option<NodeTag> {
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'-';
    let mut at = b"<node id=\"".len();
    let mut take = |allowed: &dyn Fn(u8) -> bool, then: &[u8]| -> Option<Vec<u8>> {
        let begin = at;
        while at < bytes.len() && allowed(bytes[at]) {
            at += 1;
        }
        if at == begin || !bytes[at..].starts_with(then) {
            return None;
        }
        let value = bytes[begin..at].to_vec();
        at += then.len();
        Some(value)
    };
    let id = take(&word, b"\" name=\"")?;
    let name = take(&word, b"\" type=\"")?;
    let kind = take(&|c: u8| c.is_ascii_alphabetic(), b"\">")?;
    Some((at, id, name, kind))
}

/// How many metres long a Collada file says its unit is, from the
/// `<unit meter="...">` in its `<asset>`. Assimp keeps the figure to itself.
pub(crate) fn collada_unit(bytes: &[u8]) -> Option<f32> {
    let asset = &bytes[find(bytes, b"<asset")?..];
    let asset = &asset[..find(asset, b"</asset")?];
    let tag = &asset[find(asset, b"<unit")?..];
    let tag = std::str::from_utf8(&tag[..find(tag, b">")?]).ok()?;
    // Not the `meter` in `name="centimeter"`, which no space comes before.
    let (at, key) = tag
        .match_indices("meter")
        .find(|(at, _)| tag[..*at].ends_with(char::is_whitespace))?;
    let value = tag[at + key.len()..]
        .trim_start()
        .strip_prefix('=')?
        .trim_start();
    let quote = value.chars().next().filter(|c| matches!(c, '"' | '\''))?;
    let metres: f32 = value[1..].split(quote).next()?.trim().parse().ok()?;
    (metres.is_finite() && metres > 0.0).then_some(metres)
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    find(haystack, needle).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn no_metafile_flips_textures_and_inverts_team_colour() {
        let meta = Metafile::from_value(&Value::Null);
        assert!(meta.flip_textures);
        assert!(meta.invert_team_colour);
        assert!(!meta.s3o_compat);
    }

    #[test]
    fn keys_are_read_whatever_their_case() {
        let meta = Metafile::from_value(&json!({ "Tex1": "skin.png", "S3OCompat": true }));
        assert_eq!(meta.tex1, "skin.png");
        assert!(meta.s3o_compat);
    }

    #[test]
    fn booleans_follow_the_engines_coercion() {
        let meta = Metafile::from_value(&json!({
            "fliptextures": 0,
            "invertteamcolor": "FALSE",
            "nodenamesfromids": "yes",
        }));
        assert!(!meta.flip_textures);
        assert!(!meta.invert_team_colour);
        assert!(
            !meta.node_names_from_ids,
            "an unreadable string is the default"
        );
    }

    #[test]
    fn a_float3_is_a_table_of_three_or_a_string_of_three() {
        let meta = Metafile::from_value(&json!({
            "mins": [-1, -2, -3],
            "maxs": "4 5 6",
            "midpos": [1, 2],
        }));
        assert_eq!(meta.mins, Some([-1.0, -2.0, -3.0]));
        assert_eq!(meta.maxs, Some([4.0, 5.0, 6.0]));
        assert_eq!(meta.midpos, None, "two numbers are not a float3");
    }

    #[test]
    fn a_nested_piece_takes_the_table_it_sits_in_as_its_parent() {
        let meta = Metafile::from_value(&json!({
            "pieces": { "Turret": { "barrel": { "offset": [0, 0, 5] } } }
        }));
        let (table, parent) = meta.piece("Barrel");
        assert!(table.is_some());
        assert_eq!(parent.as_deref(), Some("turret"));
        let (table, parent) = meta.piece("turret");
        assert!(table.is_some());
        assert_eq!(
            parent, None,
            "a piece at the top level has no nested parent"
        );
    }

    #[test]
    fn node_ids_and_names_swap_only_in_the_engines_pattern() {
        let mut file = br#"<COLLADA><node id="a1" name="Turret" type="NODE"><node name="x" id="y" type="NODE"></COLLADA>"#.to_vec();
        swap_node_ids_and_names(&mut file);
        assert_eq!(
            String::from_utf8(file).unwrap(),
            r#"<COLLADA><node id="Turret" name="a1" type="NODE"><node name="x" id="y" type="NODE"></COLLADA>"#
        );
    }

    #[test]
    fn a_collada_unit_is_the_metres_its_asset_states() {
        let unit = |tag: &str| {
            collada_unit(format!("<COLLADA><asset><up_axis/>{tag}</asset></COLLADA>").as_bytes())
        };
        assert_eq!(
            unit(r#"<unit name="centimeter" meter="0.01"/>"#),
            Some(0.01)
        );
        assert_eq!(unit("<unit meter = '1' name='meter'/>"), Some(1.0));
        assert_eq!(unit(r#"<unit name="meter"/>"#), None);
        assert_eq!(unit(r#"<unit meter="0"/>"#), None);
        assert_eq!(unit(""), None);
        assert_eq!(
            collada_unit(b"<COLLADA><unit meter=\"1\"/></COLLADA>"),
            None
        );
    }

    #[test]
    fn a_file_that_is_not_collada_is_left_alone() {
        let original = br#"<node id="a" name="b" type="NODE">"#.to_vec();
        let mut file = original.clone();
        swap_node_ids_and_names(&mut file);
        assert_eq!(file, original);
    }
}
