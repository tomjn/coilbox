use std::fs;
use std::path::PathBuf;

use super::*;
use crate::mapinfo_write::{self, MapinfoForm, WriteOpts};
use crate::smf::{read_smf_types, tests::with_types};
use crate::test_dir::temp_dir;

const SIDE: usize = 8;

/// The west half.
fn west(x: usize, _: usize) -> bool {
    x < SIDE / 2
}

fn nowhere(_: usize, _: usize) -> bool {
    false
}

struct Map {
    root: PathBuf,
    dir: PathBuf,
}

impl Map {
    fn new(tag: &str) -> Self {
        let root = temp_dir(&format!("mapconv-protected-{tag}"));
        let dir = root.join("maps");
        fs::create_dir_all(&dir).unwrap();
        Self { root, dir }
    }

    /// What `mapcompile` does.
    fn compile(&self, types: &[u8]) {
        fs::write(self.dir.join("m.smf"), with_types(SIDE as u8, types)).unwrap();
    }

    fn mapinfo(&self, types: &str) {
        let text = format!("-- mine\nreturn {{ name = \"M\", terrainTypes = {{ {types} }} }}\n");
        fs::write(self.dir.join("mapinfo.lua"), text).unwrap();
    }

    fn text(&self) -> String {
        fs::read_to_string(self.dir.join("mapinfo.lua")).unwrap()
    }

    fn rows(&self) -> Vec<TerrainTypeForm> {
        terrain_rows(&self.dir, &self.text()).unwrap()
    }

    fn row(&self, index: u8) -> TerrainTypeForm {
        let rows = self.rows();
        rows.into_iter().find(|row| row.index == index).unwrap()
    }

    fn types(&self) -> Vec<u8> {
        read_smf_types(&self.dir.join("m.smf")).unwrap().2
    }

    fn protect(&self, is_protected: impl Fn(usize, usize) -> bool) -> Option<String> {
        self.protect_with(is_protected, false)
    }

    fn protect_with(
        &self,
        is_protected: impl Fn(usize, usize) -> bool,
        has_doors: bool,
    ) -> Option<String> {
        write(&self.dir, "m", is_protected, has_doors).unwrap()
    }

    fn write_mapinfo(&self, seed_from: Option<&Path>) {
        let opts = WriteOpts {
            out_dir: self.dir.to_string_lossy().into(),
            out_suffix: "m".into(),
            min_height: Some(0.0),
            max_height: Some(100.0),
            info: MapinfoForm::default(),
            seed_from: seed_from.map(|from| from.to_string_lossy().into()),
            other: Vec::new(),
        };
        mapinfo_write::write(&opts).unwrap();
    }
}

/// Rock in the north half and mud in the south.
fn halves(north: u8, south: u8) -> Vec<u8> {
    let half = SIDE * SIDE / 2;
    [vec![north; half], vec![south; half]].concat()
}

const ROCK_AND_MUD: &str = "[0] = { name = \"Rock\", hardness = 2, receiveTracks = false }, \
     [7] = { name = \"Mud\", hardness = 0.5, moveSpeeds = { tank = 0.5, kbot = 0.75 } }";

#[test]
fn protected_squares_get_types_of_their_own_and_the_rest_stays() {
    let map = Map::new("types");
    map.compile(&halves(0, 7));
    map.mapinfo(ROCK_AND_MUD);
    assert_eq!(map.protect(west), None);
    let mut want = halves(0, 7);
    for (at, kind) in want.iter_mut().enumerate() {
        if west(at % SIDE, 0) {
            *kind = if *kind == 0 { 254 } else { 253 };
        }
    }
    assert_eq!(map.types(), want);
    assert!(fs::read(map.dir.join("m.smf")).unwrap().ends_with(b"after"));

    let hard = |index, of| TerrainTypeForm {
        index,
        hardness: Some(MARK),
        ..map.row(of)
    };
    assert_eq!(map.row(254), hard(254, 0));
    assert_eq!(map.row(253), hard(253, 7));
    assert_eq!(map.row(253).tank, Some(0.5));
    assert_eq!(map.row(0).hardness, Some(2.0));
    assert!(map.text().starts_with("-- mine\n"));
    assert_eq!(
        fs::read_to_string(map.root.join(GADGET)).unwrap(),
        GADGET_LUA
    );
}

/// What the page sends for a map with one painted square of strokes, whose amounts are `at`.
fn painted(folder: &Path, key: &str, at: impl Fn(usize, usize) -> u8) -> Painted {
    let amounts = (0..strokes::PLANE).map(|n| at(n % PAINT_SIDE, n / PAINT_SIDE));
    let engine = base64::engine::general_purpose::STANDARD;
    let square = base64::Engine::encode(&engine, amounts.collect::<Vec<u8>>());
    let groups = strokes::Groups {
        protected: Squares::from([(key.to_string(), square)]),
        ..strokes::Groups::default()
    };
    let written = strokes::write(folder, &groups).unwrap().protected;
    let name = written[key].clone().unwrap();
    Painted {
        folder: folder.to_path_buf(),
        squares: Squares::from([(key.to_string(), name)]),
    }
}

#[test]
fn painted_ground_is_protected_in_squares_of_16_elmos() {
    let map = Map::new("painted");
    map.compile(&halves(0, 7));
    map.mapinfo(ROCK_AND_MUD);
    // The columns 2 and 3 of the map, and less than half of an amount beside them.
    let sent = painted(&map.root, "0,0", |x, _| match x {
        8..16 => 255,
        16..20 => 127,
        _ => 0,
    });
    let cells = sent.read().unwrap();
    assert_eq!(map.protect(|x, z| cells.has(x, z)), None);
    let mut want = halves(0, 7);
    for (at, kind) in want.iter_mut().enumerate() {
        if matches!(at % SIDE, 2 | 3) {
            *kind = if *kind == 0 { 254 } else { 253 };
        }
    }
    assert_eq!(map.types(), want);
}

#[test]
fn one_amount_of_half_or_more_protects_its_square_and_no_other() {
    let folder = temp_dir("mapconv-protected-one-amount");
    let sent = painted(&folder, "2,1", |x, z| u8::from((x, z) == (127, 4)) * 128);
    let cells = sent.read().unwrap();
    // 32 of them along a side of a square of strokes.
    assert!(cells.has(2 * 32 + 31, 32 + 1));
    let all = (0..128).flat_map(|z| (0..128).map(move |x| (x, z)));
    assert_eq!(all.filter(|&(x, z)| cells.has(x, z)).count(), 1);
}

#[test]
fn a_painted_square_that_cannot_be_read_is_an_error_that_names_it() {
    let folder = temp_dir("mapconv-protected-lost");
    let lost = |name: &str| Painted {
        folder: folder.clone(),
        squares: Squares::from([("1,0".to_string(), name.to_string())]),
    };
    let error = lost(&"0".repeat(64)).read().unwrap_err();
    assert!(
        error.starts_with("Square 1,0 of the protected ground: "),
        "{error}"
    );
    assert!(lost("../a").read().is_err());
    // A map with none needs no folder.
    assert!(!Painted::default().read().unwrap().has(0, 0));
}

#[test]
fn a_second_compile_uses_the_same_rows_and_follows_a_change() {
    let map = Map::new("again");
    map.compile(&halves(0, 7));
    map.mapinfo(ROCK_AND_MUD);
    map.protect(west);
    let (types, text) = (map.types(), map.text());
    map.compile(&halves(0, 7));
    map.protect(west);
    assert_eq!((map.types(), map.text()), (types.clone(), text.clone()));

    // The author makes mud slower, and no longer protects the rock.
    fs::write(
        map.dir.join("mapinfo.lua"),
        text.replacen("tank = 0.5", "tank = 0.25", 1),
    )
    .unwrap();
    map.compile(&halves(0, 7));
    map.protect(|x, z| west(x, z) && z >= SIDE / 2);
    assert_eq!(map.row(253).tank, Some(0.25));
    assert!(map.rows().iter().all(|row| row.index != 254));
    assert_eq!(map.types()[..SIDE], [0; SIDE]);
}

#[test]
fn a_map_with_nothing_protected_is_as_it_was() {
    let map = Map::new("nothing");
    map.compile(&halves(0, 7));
    map.mapinfo(ROCK_AND_MUD);
    let before = (fs::read(map.dir.join("m.smf")).unwrap(), map.text());
    let now = || (fs::read(map.dir.join("m.smf")).unwrap(), map.text());
    map.protect(nowhere);
    assert_eq!(now(), before);
    assert!(!map.root.join("LuaRules").exists());

    map.protect(west);
    map.compile(&halves(0, 7));
    map.protect(nowhere);
    let text = |text: &str| text.split_whitespace().collect::<String>();
    assert_eq!((now().0, text(&now().1)), (before.0, text(&before.1)));
    assert!(!map.root.join("LuaRules").exists());
    assert!(!map.dir.join(RECORD_FILE).exists());
}

#[test]
fn types_that_games_use_are_never_taken() {
    let map = Map::new("free");
    // 91, 182 and 203 stay what they are where the ground is not protected.
    let mut types = halves(91, 182);
    types[SIDE - 1] = 203;
    // Leaves the lowest numbers and those that are never taken.
    let rows: Vec<String> = (138..=254)
        .map(|n| format!("[{n}] = {{ name = \"T{n}\" }}"))
        .collect();
    map.compile(&types);
    map.mapinfo(&rows.join(", "));
    map.protect(west);
    let found: BTreeSet<u8> = map.types().into_iter().collect();
    assert_eq!(found, BTreeSet::from([91, 135, 136, 182, 203]));

    let bases = (1..=200).collect();
    assert!(numbers(&bases, bases.clone(), false, &Record::default()).is_err());
}

#[test]
fn a_map_with_doors_has_a_type_that_no_unit_can_enter() {
    let map = Map::new("doors");
    map.compile(&halves(0, 7));
    map.mapinfo(ROCK_AND_MUD);
    map.protect_with(west, true);
    let barrier = map.row(252);
    assert_eq!(barrier.name.as_deref(), Some(BARRIER));
    assert_eq!(barrier.hardness, Some(MARK));
    let speeds = [barrier.tank, barrier.kbot, barrier.hover, barrier.ship];
    assert_eq!(speeds, [Some(0.0); 4]);
    // No square has it until a door shuts.
    assert!(!map.types().contains(&252));
    let shown = crate::mapinfo_read::read_form(&map.dir).unwrap().unwrap();
    assert_eq!(shown.terrain_types.unwrap().len(), 2);

    // It keeps its number when the ground needs fewer, and goes with the last door.
    let only_mud = |x, z| west(x, z) && z >= SIDE / 2;
    map.compile(&halves(0, 7));
    map.protect_with(only_mud, true);
    let numbers = || -> Vec<u8> { map.rows().iter().map(|row| row.index).collect() };
    assert_eq!(numbers(), [0, 7, 252, 253]);
    map.compile(&halves(0, 7));
    map.protect_with(only_mud, false);
    assert_eq!(numbers(), [0, 7, 253]);
}

#[test]
fn ground_that_is_that_hard_already_keeps_its_type() {
    let map = Map::new("hard");
    map.compile(&halves(0, 7));
    map.mapinfo("[7] = { name = \"Steel\", hardness = 2000000000 }");
    map.protect(west);
    assert_eq!(map.types()[SIDE * SIDE / 2..], [7; SIDE * SIDE / 2]);
    assert_eq!(map.types()[0], 254);
}

#[test]
fn a_mapinfo_that_is_written_later_gets_the_rows() {
    let map = Map::new("later");
    map.compile(&halves(0, 7));
    map.protect(west);
    assert!(!map.dir.join("mapinfo.lua").exists());
    let seed = Map::new("seed");
    seed.mapinfo(ROCK_AND_MUD);
    map.write_mapinfo(Some(&seed.dir));
    assert_eq!(map.row(253).kbot, Some(0.75));
    assert_eq!(map.row(254).hardness, Some(MARK));

    // The page is not shown them.
    let shown = crate::mapinfo_read::read_form(&map.dir).unwrap().unwrap();
    let shown: Vec<u8> = shown
        .terrain_types
        .unwrap()
        .iter()
        .map(|row| row.index)
        .collect();
    assert_eq!(shown, [0, 7]);

    let text = map.text();
    map.write_mapinfo(None);
    assert_eq!(map.text(), text);

    // A map that starts from this one does not take them along.
    let other = Map::new("other");
    other.compile(&halves(0, 7));
    other.write_mapinfo(Some(&map.dir));
    assert!(other.rows().iter().all(|row| row.index < 8));
}

#[test]
fn a_file_with_an_error_leaves_the_ground_as_it_was_and_says_so() {
    let map = Map::new("error");
    map.compile(&halves(0, 7));
    fs::write(map.dir.join("mapinfo.lua"), "return {").unwrap();
    assert!(write(&map.dir, "m", west, true)
        .unwrap_err()
        .contains("mapinfo.lua"));
    assert_eq!(map.types(), halves(0, 7));
    assert!(!map.root.join("LuaRules").exists());
    assert!(!map.dir.join(RECORD_FILE).exists());
}

#[test]
fn an_authors_own_gadget_stays() {
    let map = Map::new("own");
    map.compile(&halves(0, 7));
    let gadget = map.root.join(GADGET);
    fs::create_dir_all(gadget.parent().unwrap()).unwrap();
    fs::write(&gadget, "-- mine\n").unwrap();
    assert!(map.protect(west).unwrap().starts_with(GADGET));
    assert_eq!(map.types()[0], 254);
    map.compile(&halves(0, 7));
    assert_eq!(map.protect(nowhere), None);
    assert_eq!(fs::read_to_string(&gadget).unwrap(), "-- mine\n");
}
