//! Reads back what [`crate::mapinfo_write`] writes: every field of the Compile
//! page's [`MapinfoForm`] that a map's `mapinfo.lua` sets.

use std::path::Path;

use coilbox_springlua::SpringLua;
use serde_json::Value;

use crate::mapinfo::{lua_bool, lua_string};
use crate::mapinfo_write::{seed_mapinfo, teams_in, MapinfoForm, TerrainTypeForm};
use crate::protected_ground;

/// The field `name` (lowercase) of a table.
fn field<'a>(table: Option<&'a Value>, name: &str) -> Option<&'a Value> {
    table?.as_object()?.get(name)
}

/// A number as `LuaTable::GetFloat` reads it: a number, or text holding one.
fn number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    .filter(|n: &f64| n.is_finite())
}

fn text(value: Option<&Value>) -> Option<String> {
    Some(lua_string(value?).trim().to_string()).filter(|s| !s.is_empty())
}

fn flag(value: Option<&Value>) -> Option<bool> {
    // What `lua_bool` cannot read as a boolean takes whichever default it is given.
    let read = lua_bool(value, false);
    (read == lua_bool(value, true)).then_some(read)
}

/// The first three numbers of a table or of a string, as `GetFloat3` reads them.
fn triple(value: Option<&Value>) -> Option<[f64; 3]> {
    let at = |i: usize| match value? {
        Value::Array(list) => number(list.get(i)),
        Value::Object(map) => number(map.get(&(i + 1).to_string())),
        Value::String(s) => s.split_whitespace().nth(i)?.parse().ok(),
        _ => None,
    };
    Some([at(0)?, at(1)?, at(2)?])
}

/// The `terrainTypes` entries by typemap value, in order, leaving out any that
/// sets nothing the page has a field for.
/// Coilbox's own for protected ground are in it too, which [`form_in`] leaves out.
fn terrain_types(table: Option<&Value>) -> Vec<TerrainTypeForm> {
    // A table written as a list has Lua keys from 1.
    let entries: Vec<(u8, &Value)> = match table {
        Some(Value::Object(map)) => map
            .iter()
            .filter_map(|(k, v)| Some((k.parse().ok()?, v)))
            .collect(),
        Some(Value::Array(list)) => list
            .iter()
            .enumerate()
            .filter_map(|(i, v)| Some((u8::try_from(i + 1).ok()?, v)))
            .collect(),
        _ => Vec::new(),
    };
    let mut rows: Vec<TerrainTypeForm> = entries
        .into_iter()
        .map(|(index, entry)| {
            let entry = Some(entry);
            let speeds = field(entry, "movespeeds");
            TerrainTypeForm {
                index,
                name: text(field(entry, "name")),
                hardness: number(field(entry, "hardness")),
                receive_tracks: flag(field(entry, "receivetracks")),
                tank: number(field(speeds, "tank")),
                kbot: number(field(speeds, "kbot")),
                hover: number(field(speeds, "hover")),
                ship: number(field(speeds, "ship")),
            }
        })
        .filter(|row| {
            *row != TerrainTypeForm {
                index: row.index,
                ..TerrainTypeForm::default()
            }
        })
        .collect();
    rows.sort_by_key(|row| row.index);
    rows
}

/// Every `terrainTypes` entry of `src`, a `mapinfo.lua` in `root`.
pub(crate) fn terrain_rows(root: &Path, src: &str) -> Result<Vec<TerrainTypeForm>, String> {
    let value = lowered(root, src)?;
    Ok(terrain_types(field(Some(&value), "terraintypes")))
}

/// What `src`, a `mapinfo.lua` in `root`, evaluates to, with its keys in lower case.
fn lowered(root: &Path, src: &str) -> Result<Value, String> {
    SpringLua::new(root)
        .and_then(|lua| {
            lua.eval_expr_value(
                &format!("__lowerkeys((function()\n{src}\nend)())"),
                "mapinfo.lua",
            )
        })
        .map_err(|e| format!("could not evaluate it: {e}"))
}

/// The values `src`, a `mapinfo.lua` in `root`, sets. Each is read from where
/// [`crate::mapinfo_write::edits`] writes it.
pub fn form_in(root: &Path, src: &str) -> Result<MapinfoForm, String> {
    let value = lowered(root, src)?;
    let top = |name: &str| field(Some(&value), name);
    let atmosphere = |name: &str| field(top("atmosphere"), name);
    let lighting = |name: &str| field(top("lighting"), name);
    let water = |name: &str| field(top("water"), name);
    let mut types = terrain_types(top("terraintypes"));
    let ours = protected_ground::Record::read(root);
    types.retain(|row| !ours.wrote(row));
    let teams = teams_in(root, src)?;
    Ok(MapinfoForm {
        name: text(top("name")),
        shortname: text(top("shortname")),
        description: text(top("description")),
        author: text(top("author")),
        version: text(top("version")),
        sky_color: triple(atmosphere("skycolor")),
        fog_color: triple(atmosphere("fogcolor")),
        sun_color: triple(atmosphere("suncolor")),
        sun_dir: triple(lighting("sundir")),
        ground_ambient_color: triple(lighting("groundambientcolor")),
        ground_diffuse_color: triple(lighting("grounddiffusecolor")),
        water_surface_color: triple(water("surfacecolor")),
        water_surface_alpha: number(water("surfacealpha")),
        terrain_hardness: types.iter().find(|t| t.index == 0).and_then(|t| t.hardness),
        start_positions: (!teams.is_empty()).then_some(teams),
        gravity: number(top("gravity")),
        tidal_strength: number(top("tidalstrength")),
        max_metal: number(top("maxmetal")),
        extractor_radius: number(top("extractorradius")),
        not_deformable: flag(top("notdeformable")),
        void_water: flag(top("voidwater")),
        auto_show_metal: flag(top("autoshowmetal")),
        min_wind: number(atmosphere("minwind")),
        max_wind: number(atmosphere("maxwind")),
        fog_start: number(atmosphere("fogstart")),
        fog_end: number(atmosphere("fogend")),
        cloud_color: triple(atmosphere("cloudcolor")),
        cloud_density: number(atmosphere("clouddensity")),
        water_absorb: triple(water("absorb")),
        water_base_color: triple(water("basecolor")),
        water_min_color: triple(water("mincolor")),
        water_plane_color: triple(water("planecolor")),
        water_damage: number(water("damage")),
        ground_specular_color: triple(lighting("groundspecularcolor")),
        ground_shadow_density: number(lighting("groundshadowdensity")),
        unit_ambient_color: triple(lighting("unitambientcolor")),
        unit_diffuse_color: triple(lighting("unitdiffusecolor")),
        unit_specular_color: triple(lighting("unitspecularcolor")),
        unit_shadow_density: number(lighting("unitshadowdensity")),
        terrain_types: (!types.is_empty()).then_some(types),
    })
}

/// The values of the `mapinfo.lua` a write into `dir` starts from: the one in
/// `dir`, else the one in its parent. `None` when neither folder has one.
pub fn read_form(dir: &Path) -> Result<Option<MapinfoForm>, String> {
    let Some((root, src)) = seed_mapinfo(&dir.to_string_lossy())? else {
        return Ok(None);
    };
    form_in(&root, &src)
        .map(Some)
        .map_err(|e| format!("{}: {e}", root.join("mapinfo.lua").display()))
}

fn same(a: f64, b: f64) -> bool {
    // Room for the last digit a number can lose on its way through the page.
    (a - b).abs() <= 1e-9 * a.abs().max(1.0)
}

/// The two colours are the same `#rrggbb`, which is how the page holds one.
fn same_colour(a: [f64; 3], b: [f64; 3]) -> bool {
    let channel = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round();
    a.iter().zip(b).all(|(&a, b)| channel(a) == channel(b))
}

fn clear<T>(sent: &mut Option<T>, now: &Option<T>, same: impl Fn(&T, &T) -> bool) {
    if let (Some(a), Some(b)) = (sent.as_ref(), now.as_ref()) {
        if same(a, b) {
            *sent = None;
        }
    }
}

/// Take out of `form` every value the file already has, so a write leaves its
/// text as it is: its own precision, and any value it computes. Start positions
/// are left for the writer, which compares them team by team.
pub fn drop_unchanged(form: &mut MapinfoForm, now: &MapinfoForm) {
    let trimmed = |a: &String, b: &String| a.trim() == b;
    clear(&mut form.name, &now.name, trimmed);
    clear(&mut form.shortname, &now.shortname, trimmed);
    clear(&mut form.description, &now.description, trimmed);
    clear(&mut form.author, &now.author, trimmed);
    clear(&mut form.version, &now.version, trimmed);
    for (sent, has) in [
        (&mut form.sky_color, &now.sky_color),
        (&mut form.fog_color, &now.fog_color),
        (&mut form.sun_color, &now.sun_color),
        (&mut form.ground_ambient_color, &now.ground_ambient_color),
        (&mut form.ground_diffuse_color, &now.ground_diffuse_color),
        (&mut form.water_surface_color, &now.water_surface_color),
        (&mut form.cloud_color, &now.cloud_color),
        (&mut form.water_base_color, &now.water_base_color),
        (&mut form.water_min_color, &now.water_min_color),
        (&mut form.water_plane_color, &now.water_plane_color),
        (&mut form.ground_specular_color, &now.ground_specular_color),
        (&mut form.unit_ambient_color, &now.unit_ambient_color),
        (&mut form.unit_diffuse_color, &now.unit_diffuse_color),
        (&mut form.unit_specular_color, &now.unit_specular_color),
    ] {
        clear(sent, has, |a, b| same_colour(*a, *b));
    }
    for (sent, has) in [
        (&mut form.sun_dir, &now.sun_dir),
        (&mut form.water_absorb, &now.water_absorb),
    ] {
        clear(sent, has, |a, b| a.iter().zip(b).all(|(&a, &b)| same(a, b)));
    }
    let number = |a: &f64, b: &f64| same(*a, *b);
    for (sent, has) in [
        (&mut form.water_surface_alpha, &now.water_surface_alpha),
        (&mut form.terrain_hardness, &now.terrain_hardness),
        (&mut form.gravity, &now.gravity),
        (&mut form.tidal_strength, &now.tidal_strength),
        (&mut form.max_metal, &now.max_metal),
        (&mut form.extractor_radius, &now.extractor_radius),
        (&mut form.min_wind, &now.min_wind),
        (&mut form.max_wind, &now.max_wind),
        (&mut form.fog_start, &now.fog_start),
        (&mut form.fog_end, &now.fog_end),
        (&mut form.cloud_density, &now.cloud_density),
        (&mut form.water_damage, &now.water_damage),
        (&mut form.ground_shadow_density, &now.ground_shadow_density),
        (&mut form.unit_shadow_density, &now.unit_shadow_density),
    ] {
        clear(sent, has, number);
    }
    for (sent, has) in [
        (&mut form.not_deformable, &now.not_deformable),
        (&mut form.void_water, &now.void_water),
        (&mut form.auto_show_metal, &now.auto_show_metal),
    ] {
        clear(sent, has, |a, b| a == b);
    }
    for row in form.terrain_types.iter_mut().flatten() {
        let Some(has) = now
            .terrain_types
            .iter()
            .flatten()
            .find(|t| t.index == row.index)
        else {
            continue;
        };
        clear(&mut row.name, &has.name, trimmed);
        clear(&mut row.receive_tracks, &has.receive_tracks, |a, b| a == b);
        for (sent, has) in [
            (&mut row.hardness, &has.hardness),
            (&mut row.tank, &has.tank),
            (&mut row.kbot, &has.kbot),
            (&mut row.hover, &has.hover),
            (&mut row.ship, &has.ship),
        ] {
            clear(sent, has, number);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::mapinfo_write::{write, StartPos, TerrainTypeForm, WriteOpts};

    /// At least one value in every Compile section, in the mixed case, number
    /// styles and computed forms map files use.
    const FIXTURE: &str = r#"-- a mapper's file
local wind = 4
local mapinfo = {
    Name = "Fixture",
    shortname = "FIX",
    description = "Every section",
    author = "Tester",
    version = "1.2",
    gravity = 65 * 2,
    TidalStrength = 12,
    maxMetal = 0.03,
    extractorRadius = 90,
    notDeformable = true,
    voidWater = false,
    autoShowMetal = 0,
    atmosphere = {
        minWind = wind,
        maxWind = wind * 5,
        fogStart = 0.2,
        fogEnd = 0.9,
        skyColor = {0.5, 0.5, 0.45},
        fogColor = {0.62, 0.7, 0.18},
        sunColor = {1.4, 0.9, 0.8},
        cloudColor = "0.1 0.2 0.3",
        cloudDensity = 0.42,
    },
    lighting = {
        sunDir = {-0.5, 0.53, -0.79, 1},
        groundAmbientColor = {0.4, 0.4, 0.4},
        groundDiffuseColor = {0.6, 0.6, 0.6},
        groundSpecularColor = {0.1, 0.1, 0.1},
        groundShadowDensity = 0.7,
        unitAmbientColor = {0.3, 0.3, 0.3},
        unitDiffuseColor = {0.8, 0.8, 0.8},
        unitSpecularColor = {0.9, 0.9, 0.9},
        unitShadowDensity = 0.6,
    },
    water = {
        surfaceColor = {0.75, 0.8, 0.85},
        surfaceAlpha = 0.55,
        planeColor = {0.0, 0.4, 0.0},
        baseColor = {0.1, 0.2, 0.3},
        minColor = {0.02, 0.03, 0.04},
        absorb = {0.003, 0.004, 0.005},
        damage = 4,
    },
    terrainTypes = {
        [0] = {
            name = "Ground",
            hardness = 1.5,
            receiveTracks = true,
            moveSpeeds = { tank = 1, kbot = 0.9, hover = 1.1, ship = 0 },
        },
        [7] = { name = "Mud", moveSpeeds = { tank = 0.5 } },
    },
    teams = {
        [0] = { startPos = { x = 100, z = 200 } },
        [1] = { startPos = { x = 300.5, z = 400 } },
    },
}
return mapinfo
"#;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-mapinfo-read-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn expected() -> MapinfoForm {
        MapinfoForm {
            name: Some("Fixture".into()),
            shortname: Some("FIX".into()),
            description: Some("Every section".into()),
            author: Some("Tester".into()),
            version: Some("1.2".into()),
            sky_color: Some([0.5, 0.5, 0.45]),
            fog_color: Some([0.62, 0.7, 0.18]),
            sun_color: Some([1.4, 0.9, 0.8]),
            sun_dir: Some([-0.5, 0.53, -0.79]),
            ground_ambient_color: Some([0.4, 0.4, 0.4]),
            ground_diffuse_color: Some([0.6, 0.6, 0.6]),
            water_surface_color: Some([0.75, 0.8, 0.85]),
            water_surface_alpha: Some(0.55),
            terrain_hardness: Some(1.5),
            start_positions: Some(vec![
                Some(StartPos { x: 100.0, z: 200.0 }),
                Some(StartPos { x: 300.5, z: 400.0 }),
            ]),
            gravity: Some(130.0),
            tidal_strength: Some(12.0),
            max_metal: Some(0.03),
            extractor_radius: Some(90.0),
            not_deformable: Some(true),
            void_water: Some(false),
            auto_show_metal: Some(false),
            min_wind: Some(4.0),
            max_wind: Some(20.0),
            fog_start: Some(0.2),
            fog_end: Some(0.9),
            cloud_color: Some([0.1, 0.2, 0.3]),
            cloud_density: Some(0.42),
            water_absorb: Some([0.003, 0.004, 0.005]),
            water_base_color: Some([0.1, 0.2, 0.3]),
            water_min_color: Some([0.02, 0.03, 0.04]),
            water_plane_color: Some([0.0, 0.4, 0.0]),
            water_damage: Some(4.0),
            ground_specular_color: Some([0.1, 0.1, 0.1]),
            ground_shadow_density: Some(0.7),
            unit_ambient_color: Some([0.3, 0.3, 0.3]),
            unit_diffuse_color: Some([0.8, 0.8, 0.8]),
            unit_specular_color: Some([0.9, 0.9, 0.9]),
            unit_shadow_density: Some(0.6),
            terrain_types: Some(vec![
                TerrainTypeForm {
                    index: 0,
                    name: Some("Ground".into()),
                    hardness: Some(1.5),
                    receive_tracks: Some(true),
                    tank: Some(1.0),
                    kbot: Some(0.9),
                    hover: Some(1.1),
                    ship: Some(0.0),
                },
                TerrainTypeForm {
                    index: 7,
                    name: Some("Mud".into()),
                    tank: Some(0.5),
                    ..TerrainTypeForm::default()
                },
            ]),
        }
    }

    fn opts(out: &Path, info: MapinfoForm) -> WriteOpts {
        std::fs::write(out.join("mymap.smf"), b"stand-in").unwrap();
        WriteOpts {
            out_dir: out.to_string_lossy().into(),
            out_suffix: "mymap".into(),
            min_height: Some(0.0),
            max_height: Some(100.0),
            info,
            seed_from: None,
            other: Vec::new(),
        }
    }

    #[test]
    fn every_value_the_writer_can_write_is_read() {
        let dir = temp_dir("every");
        std::fs::write(dir.join("mapinfo.lua"), FIXTURE).unwrap();
        assert_eq!(read_form(&dir).unwrap(), Some(expected()));
    }

    #[test]
    fn read_values_written_to_a_new_file_read_back_the_same() {
        let dir = temp_dir("round-trip");
        write(&opts(&dir, expected())).unwrap();
        assert_eq!(read_form(&dir).unwrap(), Some(expected()));
    }

    /// The page holds a colour as `#rrggbb` and sends it back rounded.
    fn as_the_page_sends(mut form: MapinfoForm) -> MapinfoForm {
        let round = |c: &mut Option<[f64; 3]>| {
            if let Some(c) = c {
                for v in c {
                    let channel = (v.clamp(0.0, 1.0) * 255.0).round();
                    *v = (channel / 255.0 * 1000.0).round() / 1000.0;
                }
            }
        };
        for colour in [
            &mut form.sky_color,
            &mut form.fog_color,
            &mut form.sun_color,
            &mut form.ground_ambient_color,
            &mut form.ground_diffuse_color,
            &mut form.water_surface_color,
            &mut form.cloud_color,
            &mut form.water_base_color,
            &mut form.water_min_color,
            &mut form.water_plane_color,
            &mut form.ground_specular_color,
            &mut form.unit_ambient_color,
            &mut form.unit_diffuse_color,
            &mut form.unit_specular_color,
        ] {
            round(colour);
        }
        form
    }

    /// The fixture, with the lines a write always rewrites already in it.
    fn compiled_fixture() -> String {
        FIXTURE.replace(
            "    Name = \"Fixture\",\n",
            "    Name = \"Fixture\",\n    mapfile = \"mymap.smf\",\n    smf = { minheight = 0, maxheight = 100, smtFileName0 = \"mymap.smt\" },\n",
        )
    }

    #[test]
    fn writing_the_page_s_copy_of_the_values_leaves_the_file_as_it_was() {
        let dir = temp_dir("unchanged");
        std::fs::write(dir.join("mapinfo.lua"), compiled_fixture()).unwrap();
        let w = write(&opts(&dir, as_the_page_sends(expected()))).unwrap();
        assert!(!w.changed);
        assert_eq!(
            std::fs::read_to_string(dir.join("mapinfo.lua")).unwrap(),
            compiled_fixture()
        );
    }

    #[test]
    fn a_value_changed_on_the_page_is_still_written() {
        let dir = temp_dir("changed");
        std::fs::write(dir.join("mapinfo.lua"), compiled_fixture()).unwrap();
        let mut form = as_the_page_sends(expected());
        form.gravity = Some(90.0);
        form.sky_color = Some([0.2, 0.3, 0.4]);
        // The Terrain section's field, while the type 0 row still has the old value.
        form.terrain_hardness = Some(3.0);
        form.terrain_types.as_mut().unwrap()[1].tank = Some(0.25);
        write(&opts(&dir, form)).unwrap();

        let mut want = expected();
        want.gravity = Some(90.0);
        want.sky_color = Some([0.2, 0.3, 0.4]);
        want.terrain_hardness = Some(3.0);
        let types = want.terrain_types.as_mut().unwrap();
        types[0].hardness = Some(3.0);
        types[1].tank = Some(0.25);
        assert_eq!(read_form(&dir).unwrap(), Some(want));
    }

    #[test]
    fn a_value_the_file_does_not_set_is_not_read() {
        let dir = temp_dir("sparse");
        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { gravity = 100, atmosphere = {}, teams = {}, terrainTypes = {} }",
        )
        .unwrap();
        assert_eq!(
            read_form(&dir).unwrap(),
            Some(MapinfoForm {
                gravity: Some(100.0),
                ..MapinfoForm::default()
            })
        );
    }

    #[test]
    fn the_file_is_found_a_folder_above_as_the_writer_finds_it() {
        let dir = temp_dir("parent");
        let maps = dir.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        assert_eq!(read_form(&maps).unwrap(), None);
        std::fs::write(dir.join("mapinfo.lua"), "return { author = \"Up\" }").unwrap();
        assert_eq!(
            read_form(&maps).unwrap().unwrap().author.as_deref(),
            Some("Up")
        );
    }

    #[test]
    fn a_file_that_will_not_evaluate_is_an_error_naming_it() {
        let dir = temp_dir("broken");
        std::fs::write(dir.join("mapinfo.lua"), "return {").unwrap();
        let err = read_form(&dir).unwrap_err();
        assert!(err.contains("mapinfo.lua"), "{err}");
    }

    /// The ending of the map template most BAR maps are made from: it shares the
    /// table through `getfenv` so files under `mapconfig/` can add to it.
    #[test]
    fn the_map_template_s_included_settings_are_read() {
        let dir = temp_dir("template");
        std::fs::create_dir_all(dir.join("mapconfig/mapinfo")).unwrap();
        std::fs::write(
            dir.join("mapconfig/mapinfo/extra.lua"),
            "return { Gravity = mapinfo.gravity + 1 }",
        )
        .unwrap();
        std::fs::write(
            dir.join("mapinfo.lua"),
            r#"local mapinfo = { gravity = 120 }
            getfenv()["mapinfo"] = mapinfo
            local files = VFS.DirList("mapconfig/mapinfo/", "*.lua")
            for i = 1, #files do
                for k, v in pairs(VFS.Include(files[i])) do mapinfo[k:lower()] = v end
            end
            getfenv()["mapinfo"] = nil
            return mapinfo"#,
        )
        .unwrap();
        assert_eq!(read_form(&dir).unwrap().unwrap().gravity, Some(121.0));
    }
}
