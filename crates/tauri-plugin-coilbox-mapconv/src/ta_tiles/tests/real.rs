//! Tiles made from a real copy of the game.

use super::*;

/// Makes every set. They stay in `COILBOX_TA_TILES_OUT`, where one is set, with
/// tiles of each world joined into the ground of two 4 by 4 maps, to be looked at.
#[test]
#[ignore = "needs COILBOX_TA_INSTALL, a Total Annihilation folder"]
fn makes_tiles_of_a_real_install() {
    let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
    let out = std::env::var("COILBOX_TA_TILES_OUT").map(PathBuf::from);
    let kept = out.is_ok();
    let out = out.unwrap_or_else(|_| temp_dir());
    let sets = out.join("sets");
    let started = std::time::Instant::now();
    let made = run(&game, &sets, true).unwrap();
    println!("made in {:?}", started.elapsed());

    let mut left_out: Vec<_> = made.left_out.iter().map(|out| out.path.as_str()).collect();
    left_out.sort_unstable();
    println!("left out: {:?}", made.left_out);
    let lower: Vec<_> = left_out.iter().map(|path| path.to_lowercase()).collect();
    let island = |name: &str| format!("sections/archipelago/islands/{name}.sct");
    let mut want = ["a033", "a036", "a043", "a045", "a046"]
        .map(island)
        .to_vec();
    want.push("sections/mars/big/mars-01.sct".to_string());
    assert_eq!(lower, want);

    let mut counts = Vec::new();
    for named in &made.sets {
        let folder = sets.join(&named.id);
        let set = tile_set::read(&folder).unwrap();
        let files = fs::read_dir(&folder).unwrap();
        let bytes: u64 = files.map(|f| f.unwrap().metadata().unwrap().len()).sum();
        println!("{}: {} tiles, {bytes} bytes", named.id, set.tiles.len());
        report_edges(&sets, &set);
        if kept {
            join(&game, &out, &sets, &set);
        }
        counts.push((named.id.clone(), set.tiles.len()));
    }
    let want = [
        ("ta-archipelago", 164),
        ("ta-greenworld", 132),
        ("ta-lava", 81),
        ("ta-mars", 183),
        ("ta-metal", 55),
        ("ta-moon", 68),
    ];
    assert_eq!(counts, want.map(|(id, count)| (id.to_string(), count)));
}

/// Prints what is left at the edges, where the shore and the floor are held: samples
/// a little under water, which may be land, and floor steeper than an import has.
fn report_edges(sets: &Path, set: &TileSet) {
    let (mut samples, mut shallow, mut steps, mut steep) = (0, 0, 0, 0);
    for tile in &set.tiles {
        let got = Got::read(sets, &set.id, &tile.id);
        let (columns, rows) = got.tile.samples();
        let (east, south) = (columns as usize - 1, rows as usize - 1);
        let across = (0..=east).flat_map(|x| [((x, 0), (x, 1)), ((x, south), (x, south - 1))]);
        let down = (0..=south).flat_map(|z| [((0, z), (1, z)), ((east, z), (east - 1, z))]);
        for (edge, inside) in across.chain(down) {
            let [edge, inside] = [edge, inside].map(|(x, z)| got.at(x, z));
            samples += 1;
            shallow += usize::from((-24.0..0.0).contains(&edge));
            steps += 1;
            let drop = (edge.min(0.0) - inside.min(0.0)).abs();
            steep += usize::from(drop > 8.0 * 0.9 + 0.1);
        }
    }
    println!(
        "  {shallow} of {samples} edge samples are up to 24 under water. {steep} of {steps} steps \
         from the edge are floor steeper than the limit."
    );
}

/// The heights along the four edges of a tile: west, east, north and south.
fn edges(got: &Got) -> [Vec<f64>; 4] {
    let last = got.tile.samples().0 as usize - 1;
    let along = |at: &dyn Fn(usize) -> (usize, usize)| {
        let places = (0..=last).map(at);
        places.map(|(x, z)| got.at(x, z)).collect()
    };
    [
        along(&|n| (0, n)),
        along(&|n| (last, n)),
        along(&|n| (n, 0)),
        along(&|n| (n, last)),
    ]
}

/// Which tiles fit side by side, as the slope of the join of each pair that does.
struct Fits {
    side: usize,
    across: Vec<Vec<Option<f64>>>,
    down: Vec<Vec<Option<f64>>>,
}

impl Fits {
    /// The slope of the joins of `at` with those it is placed next to, or `None` where
    /// it does not fit them.
    fn joins(&self, chosen: &[usize], at: usize) -> Option<f64> {
        let place = chosen.len();
        let west = (!place.is_multiple_of(self.side)).then(|| self.across[chosen[place - 1]][at]);
        let north = place
            .checked_sub(self.side)
            .map(|above| self.down[chosen[above]][at]);
        let mut slope = 0.0;
        for side in [west, north].into_iter().flatten() {
            slope += side?;
        }
        Some(slope)
    }

    fn slope(&self, chosen: &[usize]) -> f64 {
        let each = (1..chosen.len()).filter_map(|n| self.joins(&chosen[..n], chosen[n]));
        each.sum()
    }

    /// Adds tiles to `chosen` until the map is full. With `steep` the joins that slope
    /// the most come first, because they show the most, and without it the tiles that
    /// the most others fit. A tile in `used` or `chosen`
    /// comes last.
    fn fill(
        &self,
        used: &HashSet<usize>,
        steep: bool,
        chosen: &mut Vec<usize>,
        tries: &mut usize,
    ) -> bool {
        if chosen.len() == self.side * self.side {
            return true;
        }
        let is_new = |at| !chosen.contains(&at) && !used.contains(&at);
        let mut next: Vec<(bool, f64, usize)> = (0..self.down.len())
            .filter_map(|at| Some((is_new(at), self.joins(chosen, at)?, at)))
            .collect();
        let first = |&(is_new, slope, at): &(bool, f64, usize)| {
            let after = [&self.across[at], &self.down[at]];
            let count = after.into_iter().flatten().flatten().count();
            (is_new, if steep { slope } else { count as f64 })
        };
        next.sort_by(|a, b| {
            let (a, b) = (first(a), first(b));
            b.0.cmp(&a.0).then(b.1.total_cmp(&a.1))
        });
        for (_, _, at) in next {
            if *tries == 0 {
                return false;
            }
            *tries -= 1;
            chosen.push(at);
            if self.fill(used, steep, chosen, tries) {
                return true;
            }
            chosen.pop();
        }
        false
    }
}

/// Joins tiles that fit into two maps of 4 by 4, and uses one twice only where
/// no other fits. Writes each one's ground picture and heights, the art of the raw
/// sections in the same places, and the tiles' names.
fn join(game: &Path, out: &Path, sets: &Path, set: &TileSet) {
    const SIDE: usize = 4;
    const TILE: usize = 512;
    // The moon's dark ground is as high as its pale ground, but does not go with it.
    let square = |tile: &&Tile| {
        (tile.size_x, tile.size_z) == (TILE as u32, TILE as u32) && !tile.id.starts_with("dark-")
    };
    let tiles: Vec<Got> = set
        .tiles
        .iter()
        .filter(square)
        .map(|tile| Got::read(sets, &set.id, &tile.id))
        .collect();
    let edges: Vec<_> = tiles.iter().map(edges).collect();
    // How much the join of two edges slopes, where they fit.
    let joint = |a: &[f64], b: &[f64]| {
        let fit = a.iter().zip(b).all(|(a, b)| (a - b).abs() <= 8.0);
        let most = a.iter().copied().fold(f64::MIN, f64::max);
        fit.then(|| most - a.iter().copied().fold(f64::MAX, f64::min))
    };
    let joints = |from: usize, to: usize| -> Vec<Vec<Option<f64>>> {
        let row = |a: &[Vec<f64>; 4]| edges.iter().map(|b| joint(&a[from], &b[to])).collect();
        edges.iter().map(row).collect()
    };
    let fits = Fits {
        side: SIDE,
        across: joints(1, 0),
        down: joints(3, 2),
    };
    let mut used: HashSet<usize> = HashSet::new();
    for number in 1..=2 {
        let starts = (0..tiles.len()).filter(|at| !used.contains(at));
        let filled = starts.filter_map(|start| {
            // Steep joins may lead to an edge that nothing fits.
            [true, false].into_iter().find_map(|steep| {
                let (mut chosen, mut tries) = (vec![start], 5000);
                fits.fill(&used, steep, &mut chosen, &mut tries)
                    .then(|| (fits.slope(&chosen), chosen))
            })
        });
        let best = filled.max_by(|a, b| a.0.total_cmp(&b.0));
        // Few of a world's tiles may be left for a second map.
        let Some((score, chosen)) = best else {
            println!("  map {number}: no tiles fill it");
            break;
        };
        let kinds: HashSet<usize> = chosen.iter().copied().collect();
        println!("  map {number}: {} tiles, slope {score:.0}", kinds.len());
        used.extend(&chosen);

        let folder = out.join(format!("{}-{number}", set.id));
        fs::create_dir_all(&folder).unwrap();
        let pixels = (SIDE * TILE) as u32;
        let samples = pixels / 8 + 1;
        let mut picture = image::RgbImage::new(pixels, pixels);
        let mut raw = picture.clone();
        let mut heights = image::ImageBuffer::<image::Luma<u16>, _>::new(samples, samples);
        let install = open(game).unwrap();
        let palette = install.read("palettes/palette.pal").unwrap().unwrap();
        let palette = coilbox_ta::Palette::read(&palette).unwrap();
        let mut names = String::new();
        for (place, &at) in chosen.iter().enumerate() {
            let (left, top) = (place % SIDE * TILE, place / SIDE * TILE);
            let got = &tiles[at];
            image::imageops::replace(&mut picture, &got.picture, left as i64, top as i64);
            let side = TILE / 8 + 1;
            for (n, &height) in got.heights.iter().enumerate() {
                let (x, z) = (left / 8 + n % side, top / 8 + n / side);
                heights.put_pixel(x as u32, z as u32, image::Luma([height]));
            }
            let path = got.tile.source.split_once(", ").unwrap().1;
            let section = Section::read(&install.read(path).unwrap().unwrap()).unwrap();
            for (n, &tile) in section.tiles.grid().iter().enumerate() {
                let (x, z) = (
                    n % section.tiles.width() * 32,
                    n / section.tiles.width() * 32,
                );
                for (n, &colour) in section.tiles.tile(tile).unwrap().iter().enumerate() {
                    let pixel = image::Rgb(palette.0[usize::from(colour)]);
                    let (x, z) = (left + x + n % 32, top + z + n / 32);
                    raw.put_pixel(x as u32, z as u32, pixel);
                }
            }
            names += &format!("{} {} {}\n", place % SIDE, place / SIDE, got.tile.id);
        }
        picture.save(folder.join("texture.png")).unwrap();
        raw.save(folder.join("raw.png")).unwrap();
        heights.save(folder.join("heightmap.png")).unwrap();
        fs::write(folder.join("tiles.txt"), names).unwrap();
    }
}
