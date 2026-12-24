use super::*;
use crate::test_dir;

const GRASS: u8 = 0;
const DEEP: u8 = 1;
const SHALLOWS: u8 = 2;
const COLOURS: [[u8; 3]; 3] = [[48, 85, 25], [40, 76, 226], [82, 117, 241]];

fn temp_dir() -> PathBuf {
    test_dir::temp_dir("coilbox-mapconv-ta-tiles-")
}

/// A folder with the files that make it a game.
fn game_folder() -> PathBuf {
    let dir = temp_dir();
    put(&dir, "palettes/palette.pal", palette(COLOURS));
    put(&dir, "gamedata/sidedata.tdf", "");
    dir
}

fn palette(colours: [[u8; 3]; 3]) -> Vec<u8> {
    let mut palette: Vec<u8> = colours.iter().flat_map(|&[r, g, b]| [r, g, b, 0]).collect();
    palette.resize(1024, 0);
    palette
}

fn put(dir: &Path, path: &str, bytes: impl AsRef<[u8]>) {
    let path = dir.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

/// A section of `cells` by `cells` heights, with a tile of its own at every place.
fn sct(
    cells: usize,
    height: impl Fn(usize, usize) -> u8,
    paint: impl Fn(usize, usize) -> u8,
) -> Vec<u8> {
    let across = cells / 2;
    let mut out = vec![0; 28];
    let grid = out.len();
    out.extend((0..across * across).flat_map(|tile| (tile as u16).to_le_bytes()));
    for z in 0..cells {
        out.extend((0..cells).flat_map(|x| [height(x, z), 0xff, 0xff, 0]));
    }
    let tiles = out.len();
    for tile in 0..across * across {
        let (left, top) = (tile % across * 32, tile / across * 32);
        out.extend((0..1024).map(|at| paint(left + at % 32, top + at / 32)));
    }
    let count = across * across;
    head(&mut out, [count, tiles, across, across, grid]);
    out
}

fn head(out: &mut [u8], [count, tiles, width, height, grid]: [usize; 5]) {
    for (at, value) in [3, 0, count, tiles, width, height, grid]
        .into_iter()
        .enumerate()
    {
        out[at * 4..][..4].copy_from_slice(&(value as u32).to_le_bytes());
    }
}

/// An archive that is not packed or enciphered, with `bytes` in it at `path`.
fn hpi(path: &str, bytes: &[u8]) -> Vec<u8> {
    let mut out = vec![0; 20];
    let parts: Vec<&str> = path.split('/').collect();
    let word = |out: &mut Vec<u8>, value: usize| out.extend((value as u32).to_le_bytes());
    for (depth, part) in parts.iter().enumerate() {
        // A folder of one entry, then the entry, then its name.
        let entry = out.len() + 8;
        word(&mut out, 1);
        word(&mut out, entry);
        word(&mut out, entry + 9);
        word(&mut out, entry + 9 + part.len() + 1);
        out.push(u8::from(depth + 1 < parts.len()));
        out.extend(part.bytes().chain([0]));
    }
    let data = out.len() + 9;
    word(&mut out, data);
    word(&mut out, bytes.len());
    out.push(0);
    let end = out.len();
    out.extend(bytes);
    out[..4].copy_from_slice(b"HAPI");
    for (at, value) in [0x10000, end, 0, 20].into_iter().enumerate() {
        out[4 + at * 4..][..4].copy_from_slice(&(value as u32).to_le_bytes());
    }
    out.extend(b"Copyright 1997 Cavedog Entertainment");
    out
}

fn run(source: &Path, sets: &Path, replace: bool) -> Result<Made, String> {
    make(source, &[], sets, replace, &|_| {})
}

fn ids(sets: &[Named]) -> Vec<&str> {
    sets.iter().map(|set| set.id.as_str()).collect()
}

/// A tile as an author gets it.
struct Got {
    tile: Tile,
    heights: Vec<u16>,
    picture: image::RgbImage,
}

impl Got {
    fn read(sets: &Path, set: &str, id: &str) -> Self {
        let folder = sets.join(set);
        let tile = tile_set::read(&folder).unwrap().tile(id).unwrap().clone();
        let open = |path: &str| image::open(folder.join(path)).unwrap();
        Self {
            heights: open(&tile.heights).into_luma16().into_raw(),
            picture: open(&tile.picture).into_rgb8(),
            tile,
        }
    }

    /// The height above the water at a sample, in elmos.
    fn at(&self, x: usize, z: usize) -> f64 {
        let word = f64::from(self.heights[z * self.tile.samples().0 as usize + x]);
        let Tile {
            base_height,
            lowest,
            highest,
            ..
        } = self.tile;
        base_height + lowest + word / 65535.0 * (highest - lowest)
    }

    fn near(&self, x: usize, z: usize, wanted: f64) {
        let found = self.at(x, z);
        assert!((found - wanted).abs() < 0.01, "{found} at {x}, {z}");
    }
}

fn paint_by_depth(z: usize) -> u8 {
    if z < 200 {
        GRASS
    } else {
        DEEP + (z / 5 % 2) as u8
    }
}

/// Two coasts that fit, with more land in the first and more floor in the second.
fn coasts() -> [Vec<u8>; 2] {
    let shore = |z: usize| if z < 12 { 90 } else { 20 };
    let paint = |_, z| paint_by_depth(z);
    [
        sct(32, |x, z| if x < 26 { 90 } else { shore(z) }, paint),
        sct(32, |x, z| if x < 6 { shore(z) } else { 20 }, paint),
    ]
}

#[test]
fn two_coasts_that_fit_still_do_as_tiles() {
    let (game, sets) = (game_folder(), temp_dir());
    let [west, east] = coasts();
    put(&game, "sections/archipelago/coast/west.sct", west);
    put(&game, "sections/archipelago/coast/East.SCT", east);
    let made = run(&game, &sets, false).unwrap();
    assert_eq!(ids(&made.sets), ["ta-archipelago"]);
    assert_eq!((made.exists.len(), made.left_out.len()), (0, 0));

    let west = Got::read(&sets, "ta-archipelago", "coast-west");
    let east = Got::read(&sets, "ta-archipelago", "coast-east");
    // Both stand on the land, though the second has more floor along its edges.
    assert_eq!((west.tile.base_height, east.tile.base_height), (6.0, 6.0));
    for z in 0..65 {
        assert_eq!(west.at(64, z), east.at(0, z), "{z}");
    }
    let colours: HashSet<[u8; 3]> = (0..512)
        .map(|z| {
            // The shore just inside an edge is raised and the edge is not, which can
            // move the art there by a row.
            let pixel = west.picture.get_pixel(511, z).0;
            let near = z.saturating_sub(1)..=(z + 1).min(511);
            let mut other = near.map(|z| east.picture.get_pixel(0, z).0);
            assert!(other.any(|other| other == pixel), "{z}");
            pixel
        })
        .collect();
    assert_eq!(colours, HashSet::from(COLOURS));

    let tile = east.tile;
    assert_eq!(
        (tile.name.as_str(), tile.world.as_str()),
        ("East", "Archipelago")
    );
    assert_eq!((tile.size_x, tile.size_z), (512, 512));
    assert_eq!(tile.sea.as_deref(), Some("water"));
    assert!(tile.painted_light && tile.features.is_empty());
    let source = "Total Annihilation, sections/archipelago/coast/East.SCT";
    assert_eq!(tile.source, source);
}

#[test]
fn floor_is_as_deep_on_both_sides_of_a_join() {
    let (game, sets) = (game_folder(), temp_dir());
    let floor = |_, _| DEEP;
    put(
        &game,
        "sections/archipelago/a.sct",
        sct(32, |_, _| 4, floor),
    );
    // An island well away from the edges.
    let island = |x: usize, z: usize| {
        if (14..18).contains(&x) && (14..18).contains(&z) {
            90
        } else {
            4
        }
    };
    let paint = |x: usize, z: usize| u8::from(!(224..288).contains(&x) || !(224..288).contains(&z));
    put(&game, "sections/archipelago/b.sct", sct(32, island, paint));
    run(&game, &sets, false).unwrap();
    for id in ["a", "b"] {
        let got = Got::read(&sets, "ta-archipelago", id);
        assert_eq!(got.tile.base_height, -52.0, "{id}");
        for n in 0..65 {
            for (x, z) in [(n, 0), (n, 64), (0, n), (64, n)] {
                got.near(x, z, -52.0);
            }
        }
    }
    // The base rose with the floor, so the art of the floor is where it was.
    let island = Got::read(&sets, "ta-archipelago", "b").picture;
    let at = |z| island.get_pixel(40, z).0;
    assert!((0..512).all(|z| at(z) == COLOURS[1]));
}

#[test]
fn grass_under_water_is_raised_inside_a_tile_and_not_on_its_edge() {
    let (game, sets) = (game_folder(), temp_dir());
    let height = |x: usize, _| match x {
        0..16 => 90,
        16..18 => 80,
        _ => 40,
    };
    let paint = |x: usize, _| if x < 288 { GRASS } else { SHALLOWS };
    put(
        &game,
        "sections/archipelago/bank.sct",
        sct(32, height, paint),
    );
    run(&game, &sets, false).unwrap();
    let bank = Got::read(&sets, "ta-archipelago", "bank");
    for z in [0, 64] {
        bank.near(33, z, -4.0);
    }
    assert!(bank.at(33, 32) > 0.4, "{}", bank.at(33, 32));
    assert!(bank.at(50, 32) < -20.0);
}

#[test]
fn a_section_that_cannot_be_used_is_left_out_by_name() {
    let (game, sets) = (game_folder(), temp_dir());
    let flat = |cells| sct(cells, |_, _| 90, |_, _| GRASS);
    put(&game, "sections/moon/big.sct", flat(36));
    put(&game, "sections/moon/broken.sct", [3, 0, 0, 0, 1]);
    put(&game, "sections/moon/good.sct", flat(16));
    // One tile, over a grid of as many pixels as a picture may never have.
    let mut huge = vec![0; 28 + 1024];
    head(&mut huge, [1, 28, 1024, 1024, 28 + 1024]);
    huge.resize(huge.len() + 1024 * 1024 * (2 + 16), 0);
    put(&game, "sections/moon/huge.sct", huge);

    let sent = Mutex::new(Vec::new());
    let progress = |p: Progress| sent.lock().unwrap().push(p.done);
    let made = make(&game, &[], &sets, false, &progress).unwrap();
    assert_eq!(ids(&made.sets), ["ta-moon"]);
    let left_out: Vec<_> = made.left_out.iter().map(|out| out.path.as_str()).collect();
    let path = |name: &str| format!("sections/moon/{name}.sct");
    assert_eq!(left_out, [path("big"), path("broken"), path("huge")]);
    let reasons: Vec<_> = made.left_out.iter().map(|out| &out.reason).collect();
    assert!(reasons[0].contains("576 by 576"), "{}", reasons[0]);
    assert!(reasons[2].contains("too large"), "{}", reasons[2]);

    let good = Got::read(&sets, "ta-moon", "good").tile;
    // The moon has no sea.
    assert_eq!((good.base_height, good.sea), (90.0, None));
    let sent = sent.into_inner().unwrap();
    assert!(sent.is_sorted() && sent.last() == Some(&1.0), "{sent:?}");
}

#[test]
fn a_pack_uses_the_colours_of_the_game() {
    let flat = sct(16, |_, _| 90, |_, _| SHALLOWS);
    let (game, other) = (game_folder(), temp_dir());
    let folder = temp_dir().join("My Pack");
    put(&folder, "sections/Archipelago/a.sct", &flat);
    put(&folder, "sections/alien/a.sct", &flat);
    put(&folder, "sections/alien/sub/a.sct", &flat);
    put(&folder, "sections/alien/sub-a.sct", &flat);
    let archive = temp_dir().join("Other.hpi");
    fs::write(&archive, hpi("sections/alien/a.sct", &flat)).unwrap();
    // The archive again, inside a folder, beside one that is damaged.
    let archives = temp_dir().join("Both");
    fs::create_dir_all(&archives).unwrap();
    fs::copy(&archive, archives.join("good.ufo")).unwrap();
    fs::write(archives.join("bad.ufo"), "not an archive").unwrap();

    for (source, want) in [
        (
            &folder,
            vec!["pack-my-pack-alien", "pack-my-pack-archipelago"],
        ),
        (&archive, vec!["pack-other-alien"]),
        (&archives, vec!["pack-both-alien"]),
    ] {
        let sets = temp_dir();
        for games in [vec![], vec![other.clone()]] {
            let error = make(source, &games, &sets, false, &|_| {}).unwrap_err();
            assert!(
                error.contains("needs a copy of Total Annihilation"),
                "{error}"
            );
        }
        let games = [other.clone(), game.clone()];
        let made = make(source, &games, &sets, false, &|_| {}).unwrap();
        assert_eq!(ids(&made.sets), want);
        let id = want[0];
        let got = Got::read(&sets, id, "a");
        assert_eq!(got.picture.get_pixel(9, 9).0, COLOURS[2]);
        // Nothing says where the sea of this world is, or what it needs.
        assert_eq!((got.tile.base_height, got.tile.sea), (90.0, None));
        assert_eq!(got.tile.world, "alien");
        assert!(tile_set::read(&sets.join(id)).unwrap().rest.is_empty());
        if source == &folder {
            assert_eq!(made.sets[0].name, "My Pack alien");
            assert_eq!(made.sets[1].name, "My Pack Archipelago");
            let set = tile_set::read(&sets.join(id)).unwrap();
            let ids: Vec<_> = set.tiles.iter().map(|tile| tile.id.as_str()).collect();
            assert_eq!(ids, ["a", "sub-a", "sub-a-2"]);
        }
        if source == &archives {
            assert_eq!(made.left_out[0].path, "bad.ufo");
        }
    }
}

#[test]
fn a_pack_does_not_replace_the_sets_of_the_game() {
    let flat = sct(16, |_, _| 90, |_, _| GRASS);
    let (game, sets) = (game_folder(), temp_dir());
    put(&game, "sections/moon/a.sct", &flat);
    run(&game, &sets, false).unwrap();
    let pack = temp_dir().join("ta");
    put(&pack, "moon/a.sct", &flat);
    let made = make(&pack, &[game], &sets, false, &|_| {}).unwrap();
    assert_eq!(ids(&made.sets), ["pack-ta-moon"]);
    let set = tile_set::read(&sets.join("ta-moon")).unwrap();
    assert!(set.tiles[0].source.starts_with("Total Annihilation"));
}

#[test]
fn a_pack_with_colours_of_its_own_is_still_a_pack() {
    let flat = sct(16, |_, _| 90, |_, _| GRASS);
    let (game, sets) = (game_folder(), temp_dir());
    let pack = temp_dir().join("Red Mars");
    let red = [[200, 10, 10]; 3];
    put(&pack, "palettes/palette.pal", palette(red));
    put(&pack, "sections/mars/a.sct", &flat);
    let error = make(&pack, std::slice::from_ref(&pack), &sets, false, &|_| {}).unwrap_err();
    assert!(error.contains("needs a copy of Total Annihilation"));
    let games = [pack.clone(), game];
    let made = make(&pack, &games, &sets, true, &|_| {}).unwrap();
    assert_eq!(ids(&made.sets), ["pack-red-mars-mars"]);
    let got = Got::read(&sets, "pack-red-mars-mars", "a");
    assert_eq!(got.picture.get_pixel(9, 9).0, red[0]);
}

/// A section of one tile over a grid of `across` by `down` tiles.
fn claims(across: usize, down: usize) -> Vec<u8> {
    let mut out = vec![0; 28 + 1024];
    head(&mut out, [1, 28, across, down, 28 + 1024]);
    out.resize(out.len() + across * down * (2 + 16), 0);
    out
}

#[test]
fn a_very_long_section_is_left_out() {
    let (game, sets) = (game_folder(), temp_dir());
    put(&game, "sections/moon/long.sct", claims(516, 4));
    put(&game, "sections/moon/tall.sct", claims(4, 516));
    put(&game, "sections/moon/good.sct", claims(4, 4));
    let made = run(&game, &sets, false).unwrap();
    assert_eq!(made.left_out.len(), 2);
    for (out, size) in made.left_out.iter().zip(["16512 by 128", "128 by 16512"]) {
        assert!(out.reason.contains(size), "{}", out.reason);
        assert!(out.reason.contains("too large"), "{}", out.reason);
    }
}

#[test]
fn the_pixels_of_all_worlds_are_counted_together() {
    let (game, sets) = (game_folder(), temp_dir());
    // Room for one more section of 128 by 128, so one world of the two has none.
    put(&game, "sections/a/a.sct", claims(4, 4));
    put(&game, "sections/b/b.sct", claims(4, 4));
    let source = Source::open(&game, &[]).unwrap();
    let pixels = AtomicU64::new(TOO_MANY_PIXELS - 128 * 128);
    let left_out: Vec<_> = source
        .groups()
        .iter()
        .map(|group| make_set(&source, group, &sets.join(&group.id), &pixels, &|_| Ok(())))
        .collect::<Result<_, _>>()
        .unwrap();
    assert_eq!(left_out[0], []);
    assert!(left_out[1][0].reason.contains("too many sections"));
}

#[test]
fn a_name_the_disk_will_not_take_does_not_stop_the_others() {
    let flat = sct(16, |_, _| 90, |_, _| GRASS);
    let (game, sets) = (game_folder(), temp_dir());
    // As long as a name in a folder can be, twice, and alike for all but the end.
    let long = "x".repeat(250);
    for name in [
        &format!("{long}/{long}a"),
        &format!("{long}/{long}b"),
        "CON",
        "com1",
        "ok",
    ] {
        put(&game, &format!("sections/moon/{name}.sct"), &flat);
    }
    let world = "w".repeat(250);
    put(&game, &format!("sections/{world}/a.sct"), &flat);
    let made = run(&game, &sets, false).unwrap();
    assert_eq!((made.sets.len(), made.left_out.len()), (2, 0));
    let set = tile_set::read(&sets.join("ta-moon")).unwrap();
    let mut found: Vec<_> = set.tiles.iter().map(|tile| tile.id.as_str()).collect();
    found.sort_unstable();
    assert_eq!(found[..3], ["ok", "tile-com1", "tile-con"]);
    assert_eq!(found.len(), 5);
    assert!(found[3].len() == LONGEST_ID && found[4].len() == LONGEST_ID);
    let other = made.sets.iter().find(|set| set.id != "ta-moon").unwrap();
    assert_eq!(other.id.len(), "ta-".len() + LONGEST_ID);
}

#[test]
fn packs_with_names_that_look_alike_have_sets_of_their_own() {
    assert_eq!(id_part("My Pack"), "my-pack");
    assert_eq!(id_part("my-pack"), "my-pack");
    let alike = ["my_pack", "my.pack", "my+pack", "мoй", "мир"].map(id_part);
    let different: HashSet<_> = alike.iter().collect();
    assert_eq!(different.len(), alike.len(), "{alike:?}");
    assert!(alike.iter().all(|id| coilbox_portable::valid_id(id)));
    // It has to be the same each time, or a pack's sets could not be replaced.
    assert_eq!(alike[0], "my-pack-13db0865");
}

#[test]
fn what_a_stopped_run_left_goes_when_the_sets_are_listed() {
    let sets = temp_dir();
    let left = sets.join(MAKING_FOLDER).join("ta-moon/a.png");
    let list = || tile_set::list(&[("installed", &sets)]);
    // Another test can be making sets, which has the lock for a moment.
    for _ in 0..500 {
        put(&sets, ".making/ta-moon/a.png", "x");
        assert!(list().is_empty());
        if !left.exists() {
            break;
        }
        thread::sleep(std::time::Duration::from_millis(20));
    }
    assert!(!sets.join(MAKING_FOLDER).exists());
    let guard = MAKING.lock().unwrap_or_else(PoisonError::into_inner);
    put(&sets, ".making/ta-moon/a.png", "x");
    list();
    assert!(left.exists());
    drop(guard);
}

#[test]
fn a_folder_with_no_sections_says_so() {
    let sets = temp_dir();
    let mut errors = vec![run(&game_folder(), &sets, false).unwrap_err()];
    errors.push(make(&temp_dir(), &[game_folder()], &sets, false, &|_| {}).unwrap_err());
    for error in errors {
        assert!(error.contains("has no sections"), "{error}");
    }
    assert_eq!(fs::read_dir(&sets).unwrap().count(), 0);
}

#[test]
fn the_sets_are_replaced_only_when_asked_and_only_by_whole_ones() {
    let (game, sets) = (game_folder(), temp_dir());
    let one = "sections/moon/a.sct";
    let high = |height| sct(16, move |_, _| height, |_, _| GRASS);
    put(&game, one, high(90));
    put(&game, "sections/mars/a.sct", high(90));
    run(&game, &sets, false).unwrap();
    let base = || Got::read(&sets, "ta-moon", "a").tile.base_height;

    put(&game, one, high(70));
    put(&game, "sections/lava/a.sct", high(70));
    let made = run(&game, &sets, false).unwrap();
    assert_eq!(ids(&made.exists), ["ta-mars", "ta-moon"]);
    assert_eq!((made.sets.len(), base()), (0, 90.0));
    assert!(!sets.join("ta-lava").exists());

    // The world has nothing left to make a set of.
    put(&game, one, "broken");
    let made = run(&game, &sets, true).unwrap();
    assert_eq!(ids(&made.sets), ["ta-lava", "ta-mars"]);
    assert_eq!((made.left_out.len(), base()), (1, 90.0));

    put(&game, one, high(70));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let allow = |mode| fs::set_permissions(&sets, fs::Permissions::from_mode(mode)).unwrap();
        allow(0o555);
        let failed = run(&game, &sets, true);
        allow(0o755);
        assert!(failed.is_err());
        assert_eq!(base(), 90.0);
    }
    run(&game, &sets, true).unwrap();
    assert_eq!(base(), 70.0);
    // Nothing is left of making them.
    assert_eq!(fs::read_dir(&sets).unwrap().count(), 3);
}

#[test]
fn a_set_says_what_its_tiles_were_made_for() {
    let (game, sets) = (game_folder(), temp_dir());
    let [west, east] = coasts();
    put(&game, "sections/greenworld/west.sct", &west);
    put(&game, "sections/greenworld/east.sct", &east);
    put(
        &game,
        "sections/lava/flows.sct",
        sct(16, |_, _| 10, |_, _| DEEP),
    );
    put(
        &game,
        "sections/moon/flat.sct",
        sct(16, |_, _| 90, |_, _| GRASS),
    );
    run(&game, &sets, false).unwrap();
    let settings = |id: &str| {
        let folder = sets.join(id);
        let before = tile_set::read(&folder).unwrap();
        tile_set::write(&folder, &before).unwrap();
        let after = tile_set::read(&folder).unwrap();
        assert_eq!(after, before);
        after.rest["settings"].clone()
    };
    let green = settings("ta-greenworld");
    assert_eq!(green["planet"], "green planet");
    assert_eq!(green["water"]["lava"], false);
    let paint: Result<crate::ta_water::Paint, _> = serde_json::from_value(green["paint"].clone());
    assert!(paint.is_ok());
    let lava = settings("ta-lava");
    assert_eq!(
        (&lava["planet"], &lava["water"]["lava"]),
        (&json!("lava"), &json!(true))
    );
    let flows = Got::read(&sets, "ta-lava", "flows").tile;
    assert_eq!(flows.sea.as_deref(), Some("lava"));
    let moon = settings("ta-moon");
    assert_eq!(
        moon,
        json!({ "planet": "lunar", "paint": null, "water": null })
    );
}

#[test]
fn the_world_is_the_folder_after_sections() {
    for (path, want) in [
        ("sections/Mars/hills/a.sct", (Some("Mars"), "hills/a.sct")),
        ("pack/Sections/mars/a.sct", (Some("mars"), "a.sct")),
        ("mars/hills/a.sct", (Some("mars"), "hills/a.sct")),
        ("sections/a.sct", (None, "a.sct")),
        ("a.sct", (None, "a.sct")),
    ] {
        assert_eq!(split(path), want, "{path}");
    }
}

mod real;
