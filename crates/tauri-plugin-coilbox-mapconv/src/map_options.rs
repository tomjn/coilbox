//! A map's options in `mapoptions.lua` at its root, the settings a host can
//! change before a match: reading the file, and writing the options held in the
//! project. The rules are those of the engine's reader (`System/Option.cpp`),
//! which skips an entry it does not accept.
//!
//! A written file starts with `placer::MARKER`. One without it is the author's
//! and is only overwritten when they ask for it to be taken over.

use std::collections::HashSet;
use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::placer::{
    is_ours, on_disk, quoted, read_text, remove_ours, write_ours, Placement, MARKER,
};
use crate::project_files;

const FILE: &str = "mapoptions.lua";
const TYPES: [&str; 5] = ["bool", "number", "list", "string", "section"];
/// The characters the engine refuses in a key.
const BAD_KEY_CHARS: [char; 6] = [' ', '=', ';', '\r', '\n', '\t'];

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Item {
    pub key: String,
    pub name: String,
    pub desc: String,
}

/// One option. Values are the text of the form's fields, and empty text is a
/// field left out. A `bool` default is `"1"` or `"0"`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MapOption {
    pub key: String,
    pub name: String,
    pub desc: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub def: String,
    pub min: String,
    pub max: String,
    pub step: String,
    pub maxlen: String,
    pub items: Vec<Item>,
    pub section: String,
}

/// What the file under a map's root holds.
#[derive(Debug, PartialEq, Serialize)]
pub struct Found {
    /// Whether coilbox wrote it.
    pub own: bool,
    pub options: Vec<MapOption>,
    /// The entries the engine would not take, by their place in the list.
    pub skipped: Vec<String>,
}

/// The options in the file under `root`, or `None` when it has no file.
pub fn read(root: &Path) -> Result<Option<Found>, String> {
    let Some(text) = read_text(&on_disk(root, FILE))? else {
        return Ok(None);
    };
    let lua = SpringLua::new(root).map_err(|e| e.to_string())?;
    // The engine hands the file a `Map` table naming the map. All on one line,
    // so error line numbers stay true.
    let source = format!(
        "Map = {{ name = '', fileName = '', fullName = '', configFile = '' }}; {}",
        text.trim_start_matches('\u{feff}')
    );
    let value = lua
        .eval_value(&source, FILE)
        .map_err(|e| format!("{FILE} did not read: {e}"))?;
    let entries = match value {
        Value::Array(entries) => entries,
        Value::Object(table) if table.is_empty() => Vec::new(),
        _ => return Err(format!("{FILE} does not return a list of options")),
    };
    let mut options = Vec::new();
    let mut skipped = Vec::new();
    let mut taken = HashSet::new();
    for (index, entry) in entries.iter().enumerate() {
        let place = index + 1;
        match option(entry) {
            Ok(found) if taken.insert(found.key.clone()) => options.push(found),
            Ok(found) => skipped.push(format!("Option {place}: {} is used twice.", found.key)),
            Err(e) => skipped.push(format!("Option {place}: {e}.")),
        }
    }
    Ok(Some(Found {
        own: is_ours(&text),
        options,
        skipped,
    }))
}

/// A table's keys in lower case, as the engine reads them.
fn lowered(value: &Value) -> Option<Map<String, Value>> {
    value.as_object().map(|table| {
        table
            .iter()
            .map(|(k, v)| (k.to_lowercase(), v.clone()))
            .collect()
    })
}

fn text_of(table: &Map<String, Value>, key: &str) -> String {
    match table.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => number_text(n.as_f64().unwrap_or(0.0)),
        _ => String::new(),
    }
}

fn number_text(n: f64) -> String {
    // Adding 0 turns -0 into 0.
    format!("{}", n + 0.0)
}

fn good_key(key: &str) -> bool {
    !key.is_empty() && !key.contains(BAD_KEY_CHARS)
}

/// One entry of the list, read as the engine reads it.
fn option(value: &Value) -> Result<MapOption, String> {
    let table = lowered(value).ok_or("it is not a table")?;
    let key = text_of(&table, "key").to_lowercase();
    if !good_key(&key) {
        return Err("it has no usable key".into());
    }
    let kind = text_of(&table, "type").to_lowercase();
    if !TYPES.contains(&kind.as_str()) {
        return Err(format!("{key} has no type the engine knows"));
    }
    let mut out = MapOption {
        name: text_of(&table, "name"),
        desc: text_of(&table, "desc"),
        section: text_of(&table, "section"),
        key,
        kind,
        ..MapOption::default()
    };
    match out.kind.as_str() {
        "bool" => {
            let on = matches!(table.get("def"), Some(Value::Bool(true)))
                || matches!(text_of(&table, "def").as_str(), "1" | "true");
            out.def = if on { "1" } else { "0" }.into();
        }
        "number" => {
            out.def = text_of(&table, "def");
            out.min = text_of(&table, "min");
            out.max = text_of(&table, "max");
            out.step = text_of(&table, "step");
        }
        "string" => {
            out.def = text_of(&table, "def");
            out.maxlen = text_of(&table, "maxlen");
        }
        "list" => {
            out.items = items(table.get("items"))?;
            if out.items.is_empty() {
                return Err(format!("{} has no items", out.key));
            }
            out.def = text_of(&table, "def").to_lowercase();
        }
        _ => {}
    }
    Ok(out)
}

/// A list's items, each a key on its own or a table.
fn items(value: Option<&Value>) -> Result<Vec<Item>, String> {
    let Some(Value::Array(entries)) = value else {
        return Ok(Vec::new());
    };
    entries
        .iter()
        .map(|entry| {
            let item = match entry {
                Value::String(key) => Item {
                    key: key.clone(),
                    name: key.clone(),
                    desc: String::new(),
                },
                other => {
                    let table = lowered(other).ok_or("an item is not a table")?;
                    Item {
                        key: text_of(&table, "key"),
                        name: text_of(&table, "name"),
                        desc: text_of(&table, "desc"),
                    }
                }
            };
            if !good_key(&item.key) {
                return Err("an item has no usable key".to_string());
            }
            Ok(Item {
                key: item.key.to_lowercase(),
                ..item
            })
        })
        .collect()
}

/// A number field, or `None` when it is left empty.
fn number(key: &str, field: &str, text: &str) -> Result<Option<f64>, String> {
    if text.trim().is_empty() {
        return Ok(None);
    }
    match text.trim().parse::<f64>() {
        Ok(n) if n.is_finite() => Ok(Some(n)),
        _ => Err(format!("The {field} of {key} is not a number.")),
    }
}

/// `name` when it says something, else `key`, as the engine refuses no name.
fn or_key<'a>(name: &'a str, key: &'a str) -> &'a str {
    if name.trim().is_empty() {
        key
    } else {
        name
    }
}

/// The line of one option, refusing one the engine would skip.
fn row(option: &MapOption, sections: &HashSet<&str>) -> Result<String, String> {
    let MapOption { key, kind, def, .. } = option;
    if !TYPES.contains(&kind.as_str()) {
        return Err(format!("{key} has no type."));
    }
    let mut fields = vec![
        format!("key = {}", quoted(key)),
        format!("name = {}", quoted(or_key(&option.name, key))),
    ];
    if !option.desc.is_empty() {
        fields.push(format!("desc = {}", quoted(&option.desc)));
    }
    fields.push(format!("type = {}", quoted(kind)));
    match kind.as_str() {
        "bool" => fields.push(format!("def = {}", def == "1")),
        "number" => {
            let min = number(key, "minimum", &option.min)?;
            let max = number(key, "maximum", &option.max)?;
            if min.zip(max).is_some_and(|(min, max)| min > max) {
                return Err(format!("The minimum of {key} is above its maximum."));
            }
            for (name, value) in [
                ("def", number(key, "default", def)?),
                ("min", min),
                ("max", max),
                ("step", number(key, "step", &option.step)?),
            ] {
                if let Some(value) = value {
                    fields.push(format!("{name} = {}", number_text(value)));
                }
            }
        }
        "string" => {
            fields.push(format!("def = {}", quoted(def)));
            if let Some(length) = number(key, "longest length", &option.maxlen)? {
                if length < 0.0 || length.fract() != 0.0 {
                    return Err(format!(
                        "The longest length of {key} is not a whole number."
                    ));
                }
                fields.push(format!("maxlen = {}", number_text(length)));
            }
        }
        "list" => {
            let mut taken = HashSet::new();
            let mut items = Vec::new();
            for item in &option.items {
                if !good_key(&item.key) || item.key != item.key.to_lowercase() {
                    return Err(format!(
                        "An item of {key} needs a key in lower case with no spaces."
                    ));
                }
                if !taken.insert(item.key.as_str()) {
                    return Err(format!("{key} has two items with the key {}.", item.key));
                }
                let mut parts = vec![
                    format!("key = {}", quoted(&item.key)),
                    format!("name = {}", quoted(or_key(&item.name, &item.key))),
                ];
                if !item.desc.is_empty() {
                    parts.push(format!("desc = {}", quoted(&item.desc)));
                }
                items.push(format!("{{ {} }}", parts.join(", ")));
            }
            let Some(first) = option.items.first() else {
                return Err(format!("{key} needs at least one item."));
            };
            // The engine would take the first item's name, not its key.
            let def = if taken.contains(def.as_str()) {
                def
            } else {
                &first.key
            };
            fields.push(format!("def = {}", quoted(def)));
            fields.push(format!("items = {{ {} }}", items.join(", ")));
        }
        _ => {}
    }
    if kind != "section" && sections.contains(option.section.as_str()) {
        fields.push(format!("section = {}", quoted(&option.section)));
    }
    Ok(format!("\t{{ {} }},\n", fields.join(", ")))
}

/// The text of the file for `options`.
fn lua(options: &[MapOption]) -> Result<String, String> {
    let sections: HashSet<&str> = options
        .iter()
        .filter(|o| o.kind == "section")
        .map(|o| o.key.as_str())
        .collect();
    let mut taken = HashSet::new();
    let mut rows = String::new();
    for option in options {
        let key = option.key.as_str();
        let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_';
        if key.is_empty() || !key.chars().all(plain) {
            return Err(format!(
                "The key \"{key}\" must be lower case letters, numbers and underscores."
            ));
        }
        if !taken.insert(key) {
            return Err(format!("Two options have the key {key}."));
        }
        rows.push_str(&row(option, &sections)?);
    }
    Ok(format!("{MARKER}\nreturn {{\n{rows}}}\n"))
}

/// Write `options` under `root`. With no options the file coilbox wrote is
/// removed. An author's file is left as it is and [`Placement::kept`] says so,
/// unless `take_over`.
pub fn write(root: &Path, options: &[MapOption], take_over: bool) -> Result<Placement, String> {
    let mut out = Placement::default();
    if options.is_empty() && !take_over {
        if read_text(&on_disk(root, FILE))?.is_some_and(|text| is_ours(&text)) {
            coilbox_portable::refuse_read_only(root)?;
            remove_ours(root, FILE, &mut out)?;
        }
        return Ok(out);
    }
    let text = lua(options)?;
    coilbox_portable::refuse_read_only(root)?;
    if take_over {
        let path = on_disk(root, FILE);
        project_files::write(root, &path, text)?;
        out.written.push(FILE.into());
        return Ok(out);
    }
    write_ours(root, FILE, &text, &mut out)?;
    if out.written.is_empty() {
        out.kept = Some(format!(
            "The map options were not written. {FILE} was not written by coilbox, so it is left as it is. Take it over in Map options to write them."
        ));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn project(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-options-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn option(key: &str, kind: &str, def: &str) -> MapOption {
        MapOption {
            key: key.into(),
            name: key.to_uppercase(),
            desc: format!("About {key}"),
            kind: kind.into(),
            def: def.into(),
            ..MapOption::default()
        }
    }

    fn five() -> Vec<MapOption> {
        vec![
            option("sea", "section", ""),
            MapOption {
                section: "sea".into(),
                ..option("bridge", "bool", "1")
            },
            MapOption {
                min: "0".into(),
                max: "100".into(),
                step: "2.5".into(),
                section: "sea".into(),
                ..option("tide", "number", "20")
            },
            MapOption {
                items: vec![
                    Item {
                        key: "low".into(),
                        name: "Low".into(),
                        desc: "Little \"metal\"".into(),
                    },
                    Item {
                        key: "high".into(),
                        name: "High".into(),
                        desc: String::new(),
                    },
                ],
                ..option("metal", "list", "high")
            },
            MapOption {
                maxlen: "12".into(),
                ..option("motto", "string", "hold\nfast")
            },
        ]
    }

    #[test]
    fn the_five_types_read_back_as_written() {
        let dir = project("round-trip");
        let out = write(&dir, &five(), false).unwrap();
        assert_eq!(out.written, [FILE]);
        assert_eq!(
            read(&dir).unwrap().unwrap(),
            Found {
                own: true,
                options: five(),
                skipped: Vec::new(),
            }
        );
        let text = std::fs::read_to_string(dir.join(FILE)).unwrap();
        assert!(text.starts_with(&format!("{MARKER}\nreturn {{\n")));
        assert!(text.contains(
            "{ key = \"tide\", name = \"TIDE\", desc = \"About tide\", type = \"number\", def = 20, min = 0, max = 100, step = 2.5, section = \"sea\" },"
        ));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_duplicate_key_is_refused() {
        let dir = project("duplicate");
        let options = [option("tide", "bool", "1"), option("tide", "number", "1")];
        let error = write(&dir, &options, false).unwrap_err();
        assert!(error.contains("tide"), "{error}");
        assert!(!dir.join(FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_the_engine_would_skip_is_refused() {
        let dir = project("refused");
        for bad in [
            option("High Tide", "bool", "1"),
            option("metal", "list", ""),
            option("tide", "number", "deep"),
        ] {
            assert!(write(&dir, &[bad], false).is_err());
        }
        assert!(!dir.join(FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_author_s_file_is_left_alone_until_taken_over() {
        let dir = project("own");
        let own = "-- mine\nlocal n = 4 * 5\nreturn { { Key = 'Tide', type = 'number', def = n, name = Map.name }, { key = 'odd' } }\n";
        std::fs::write(dir.join(FILE), own).unwrap();

        let found = read(&dir).unwrap().unwrap();
        assert!(!found.own);
        assert_eq!(found.options[0].key, "tide");
        assert_eq!(found.options[0].def, "20");
        assert_eq!(found.skipped.len(), 1);

        let out = write(&dir, &five(), false).unwrap();
        assert!(out.written.is_empty());
        assert!(out.kept.unwrap().contains(FILE));
        assert_eq!(write(&dir, &[], false).unwrap(), Placement::default());
        assert_eq!(std::fs::read_to_string(dir.join(FILE)).unwrap(), own);

        write(&dir, &found.options, true).unwrap();
        assert!(read(&dir).unwrap().unwrap().own);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_options_takes_coilbox_s_file_away() {
        let dir = project("empty");
        write(&dir, &five(), false).unwrap();
        assert_eq!(write(&dir, &[], false).unwrap().removed, [FILE]);
        assert_eq!(read(&dir).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_options_go_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = project("links");
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        for take_over in [false, true] {
            outside.link(&dir, &[FILE]);
            write(&dir, &five(), take_over).unwrap();
            outside.is_replaced(&dir, &[FILE]);
        }
        outside.link(&dir, &[FILE]);
        write(&dir, &[], false).unwrap();
        assert!(!dir.join(FILE).exists());
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
