//! The `mapinfo.lua` settings the Compile page's form has no field for, for its
//! Other settings section. The page names the keys to look up, from the list
//! `scripts/build-engine-mapinfo-keys.mjs` reads out of the engine, and the
//! author's own `custom` entries are listed whatever their names are.

use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::luapatch::{fields, Key, Val};
use crate::mapinfo_write::seed_mapinfo;

/// A plain value: one the file writes out, which the page can edit.
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum SettingValue {
    Bool(bool),
    Number(f64),
    Text(String),
    /// Three or four numbers.
    List(Vec<f64>),
}

impl SettingValue {
    pub fn to_val(&self) -> Val {
        match self {
            Self::Bool(b) => Val::Bool(*b),
            Self::Number(n) => Val::Num(*n),
            Self::Text(s) => Val::Str(s.clone()),
            Self::List(l) => Val::Array(l.clone()),
        }
    }
}

/// One change from the Other settings section.
#[derive(Deserialize, Serialize, Debug, Clone, PartialEq)]
pub struct SettingEdit {
    /// The key and the tables it is in, such as `["grass", "bladeWidth"]`.
    pub path: Vec<String>,
    /// The new value. `None` removes the key.
    pub value: Option<SettingValue>,
}

/// One setting the file has.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Setting {
    /// As asked for. A `custom` entry's name is spelled as the file spells it.
    pub path: Vec<String>,
    /// `None` when the file works the value out, so the page only shows it.
    pub value: Option<SettingValue>,
    /// What the value evaluates to, as text.
    pub shown: String,
}

/// All that `src`, a `mapinfo.lua` whose includes are found from `root`, evaluates to. Its keys are in
/// lower case, as the engine has them.
pub(crate) fn eval(root: &Path, src: &str) -> Result<Value, String> {
    let lua = SpringLua::new(root).and_then(|lua| {
        lua.eval_expr_value(
            &format!("__lowerkeys((function()\n{src}\nend)())"),
            "mapinfo.lua",
        )
    });
    lua.map_err(|e| {
        format!(
            "{}: could not evaluate it: {e}",
            root.join("mapinfo.lua").display()
        )
    })
}

/// The settings at `paths`, and every `custom` entry, that the `mapinfo.lua` a
/// write into `dir` would start from has: the one in `dir`, else the one found
/// from `seed_from`.
pub fn read(
    dir: &Path,
    seed_from: Option<&str>,
    paths: &[Vec<String>],
) -> Result<Vec<Setting>, String> {
    let own = dir.join("mapinfo.lua");
    let (root, src) = match std::fs::read_to_string(&own) {
        Ok(src) if !dir.as_os_str().is_empty() => (dir.to_path_buf(), src),
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("could not read {}: {e}", own.display()))
        }
        _ => match seed_from.map(seed_mapinfo).transpose()?.flatten() {
            Some(found) => found,
            None => return Ok(Vec::new()),
        },
    };
    let value = eval(&root, &src)?;

    let mut out = Vec::new();
    for path in paths {
        let Some(now) = path
            .iter()
            .try_fold(&value, |v, k| v.as_object()?.get(&k.to_lowercase()))
        else {
            continue;
        };
        out.push(setting(&src, path.clone(), now));
    }
    if let Some(custom) = value.get("custom").and_then(Value::as_object) {
        // A `custom` table the file does not write out has no spelling to copy.
        let written = fields(&src, &[Key::Name("custom".into())]).unwrap_or_default();
        for (lower, now) in custom {
            let name = written
                .iter()
                .find_map(|(k, _)| match k {
                    Key::Name(n) if n.eq_ignore_ascii_case(lower) => Some(n.clone()),
                    _ => None,
                })
                .unwrap_or_else(|| lower.clone());
            out.push(setting(&src, vec!["custom".into(), name], now));
        }
    }
    Ok(out)
}

/// The setting at `path`, which evaluates to `now`. It can be edited when the
/// file writes that same value out at `path`.
fn setting(src: &str, path: Vec<String>, now: &Value) -> Setting {
    let keys: Vec<Key> = path.iter().map(|k| Key::Name(k.clone())).collect();
    let (last, parents) = keys.split_last().expect("a path is never empty");
    let value = fields(src, parents)
        .ok()
        .and_then(|all| {
            all.into_iter()
                .rev()
                .find(|(k, _)| k.matches(last))
                .and_then(|(_, text)| literal(text))
        })
        .filter(|written| plain(now).is_some_and(|v| v == *written));
    let shown = match now {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    Setting { path, value, shown }
}

fn plain(v: &Value) -> Option<SettingValue> {
    let list = |items: Vec<&Value>| {
        let numbers: Option<Vec<f64>> = items.into_iter().map(Value::as_f64).collect();
        numbers
            .filter(|n| matches!(n.len(), 3 | 4))
            .map(SettingValue::List)
    };
    match v {
        Value::Bool(b) => Some(SettingValue::Bool(*b)),
        Value::Number(n) => n.as_f64().map(SettingValue::Number),
        Value::String(s) => Some(SettingValue::Text(s.clone())),
        Value::Array(a) => list(a.iter().collect()),
        Value::Object(o) => list(
            (1..=o.len())
                .map(|i| o.get(&i.to_string()))
                .collect::<Option<Vec<_>>>()?,
        ),
        Value::Null => None,
    }
}

/// The value `text` writes out, when it is a literal the page can write back.
fn literal(text: &str) -> Option<SettingValue> {
    let number = |s: &str| s.trim().parse::<f64>().ok().filter(|n| n.is_finite());
    match text {
        "true" => return Some(SettingValue::Bool(true)),
        "false" => return Some(SettingValue::Bool(false)),
        _ => {}
    }
    for quote in ['"', '\''] {
        if let Some(body) = text.strip_prefix(quote).and_then(|t| t.strip_suffix(quote)) {
            return (!body.contains([quote, '\\'])).then(|| SettingValue::Text(body.into()));
        }
    }
    if let Some(body) = text.strip_prefix('{').and_then(|t| t.strip_suffix('}')) {
        let body = body.trim();
        let body = body.strip_suffix(',').unwrap_or(body);
        let numbers: Option<Vec<f64>> = body.split(',').map(number).collect();
        return numbers
            .filter(|n| matches!(n.len(), 3 | 4))
            .map(SettingValue::List);
    }
    number(text).map(SettingValue::Number)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mapinfo_write::{write, WriteOpts};

    const FILE: &str = r#"local mapinfo = {
    name = "Test",
    shortname = "Test",
    mapfile = "test.smf",
    smf = { minheight = 0, maxheight = 100, smtFileName0 = "test.smt" },
    -- the grass
    grass = {
        bladeWaveScale = 2, -- how much it waves
        bladeColor = { 0.1, 0.4, 0.1 },
        bladeWidth = 1 + 1,
    },
    custom = {
        FogBank = 'low',
        fog = { height = 10 },
    },
}

return mapinfo
"#;

    fn map(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-settings-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("mapinfo.lua"), FILE).unwrap();
        std::fs::write(dir.join("test.smf"), b"").unwrap();
        dir
    }

    fn path(p: &str) -> Vec<String> {
        p.split('.').map(String::from).collect()
    }

    fn asked() -> Vec<Vec<String>> {
        [
            "grass.bladeWaveScale",
            "grass.bladeColor",
            "grass.bladeWidth",
            "grass.bladeHeight",
            "custom.Wind",
        ]
        .map(path)
        .to_vec()
    }

    fn find<'a>(all: &'a [Setting], p: &str) -> Option<&'a Setting> {
        all.iter().find(|s| s.path == path(p))
    }

    fn apply(dir: &Path, other: Vec<SettingEdit>) -> String {
        write(&WriteOpts {
            out_dir: dir.to_string_lossy().into_owned(),
            out_suffix: "test".into(),
            min_height: Some(0.0),
            max_height: Some(100.0),
            info: Default::default(),
            seed_from: None,
            other,
        })
        .unwrap();
        std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap()
    }

    fn edit(p: &str, value: SettingValue) -> SettingEdit {
        SettingEdit {
            path: path(p),
            value: Some(value),
        }
    }

    #[test]
    fn a_files_settings_are_read_and_a_computed_one_has_no_value() {
        let dir = map("read");
        let all = read(&dir, None, &asked()).unwrap();
        assert_eq!(
            find(&all, "grass.bladeWaveScale").unwrap().value,
            Some(SettingValue::Number(2.0))
        );
        assert_eq!(
            find(&all, "grass.bladeColor").unwrap().value,
            Some(SettingValue::List(vec![0.1, 0.4, 0.1]))
        );
        let computed = find(&all, "grass.bladeWidth").unwrap();
        assert_eq!(
            (computed.value.clone(), computed.shown.as_str()),
            (None, "2")
        );
        assert!(find(&all, "grass.bladeHeight").is_none());
        // The author's own names keep their spelling, and a table is read only.
        assert_eq!(
            find(&all, "custom.FogBank").unwrap().value,
            Some(SettingValue::Text("low".into()))
        );
        assert_eq!(find(&all, "custom.fog").unwrap().value, None);
    }

    #[test]
    fn a_number_a_colour_and_a_custom_value_are_written_and_read_back() {
        let dir = map("write");
        apply(
            &dir,
            vec![
                edit("grass.bladeWaveScale", SettingValue::Number(3.5)),
                edit("grass.bladeColor", SettingValue::List(vec![0.2, 0.5, 0.0])),
                edit("custom.Wind", SettingValue::Bool(true)),
            ],
        );
        let all = read(&dir, None, &asked()).unwrap();
        assert_eq!(
            find(&all, "grass.bladeWaveScale").unwrap().value,
            Some(SettingValue::Number(3.5))
        );
        assert_eq!(
            find(&all, "grass.bladeColor").unwrap().value,
            Some(SettingValue::List(vec![0.2, 0.5, 0.0]))
        );
        assert_eq!(
            find(&all, "custom.Wind").unwrap().value,
            Some(SettingValue::Bool(true))
        );
    }

    #[test]
    fn a_removal_leaves_the_rest_of_the_file_as_it_was() {
        let dir = map("remove");
        let after = apply(
            &dir,
            vec![SettingEdit {
                path: path("grass.bladeWaveScale"),
                value: None,
            }],
        );
        assert_eq!(
            after,
            FILE.replace("        bladeWaveScale = 2, -- how much it waves\n", "")
        );
    }

    #[test]
    fn a_folder_with_no_file_reads_the_seed() {
        let seed = map("seed");
        let empty = seed.join("out");
        std::fs::create_dir_all(&empty).unwrap();
        let all = read(&empty, Some(&seed.to_string_lossy()), &asked()).unwrap();
        assert!(find(&all, "grass.bladeWaveScale").is_some());
        assert_eq!(read(Path::new(""), None, &asked()).unwrap(), Vec::new());
    }
}
