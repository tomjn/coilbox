//! How Total Annihilation mixes a half see-through picture with what is under
//! it. It does no sum: `palettes/palette.alp` names the palette colour to show
//! for any two. The table is the player's own, and a project keeps a copy beside
//! its mark pictures because Compile stamps those later, without the game.

use std::collections::HashMap;
use std::path::Path;

use coilbox_ta::Palette;

use crate::project::write_png;

const COLOURS: usize = 256;

/// The colour TA shows for each pair of its palette's colours.
#[derive(Debug, Clone, PartialEq)]
pub struct Blend {
    palette: Palette,
    /// The number of each palette colour. Of two the same, the first.
    numbers: HashMap<[u8; 3], usize>,
    /// A row of 256 for each palette colour.
    mixed: Vec<[u8; 3]>,
}

/// The number of the palette colour closest to `colour`, the first of any that
/// are equally close.
fn nearest(palette: &Palette, colour: [f32; 3]) -> usize {
    let distance = |entry: &[u8; 3]| -> f32 {
        let far = |(a, b): (&u8, f32)| (f32::from(*a) - b).powi(2);
        entry.iter().zip(colour).map(far).sum()
    };
    let mut best = (0, f32::MAX);
    for (number, entry) in palette.0.iter().enumerate() {
        let far = distance(entry);
        if far < best.1 {
            best = (number, far);
        }
    }
    best.0
}

impl Blend {
    fn new(palette: Palette, mixed: Vec<[u8; 3]>) -> Self {
        let mut numbers = HashMap::new();
        for (number, colour) in palette.0.iter().enumerate() {
            numbers.entry(*colour).or_insert(number);
        }
        Self {
            palette,
            numbers,
            mixed,
        }
    }

    /// Reads the game's `table`. Like the game, makes one from the palette where
    /// there is none or it is not the right size.
    pub fn from_game(palette: &Palette, table: Option<&[u8]>) -> Self {
        let mixed = match table.filter(|table| table.len() == COLOURS * COLOURS) {
            Some(table) => table
                .iter()
                .map(|&number| palette.0[usize::from(number)])
                .collect(),
            None => (0..COLOURS * COLOURS)
                .map(|at| {
                    let (a, b) = (palette.0[at / COLOURS], palette.0[at % COLOURS]);
                    let middle = std::array::from_fn(|n| (f32::from(a[n]) + f32::from(b[n])) / 2.0);
                    palette.0[nearest(palette, middle)]
                })
                .collect(),
        };
        Self::new(palette.clone(), mixed)
    }

    /// Writes it as a picture: the palette in the first row, and then the table.
    pub fn write(&self, path: &Path) -> Result<(), String> {
        write_png(
            path,
            (COLOURS as u32, COLOURS as u32 + 1),
            png::ColorType::Rgb,
            png::BitDepth::Eight,
            |y, row| {
                let from = match (y as usize).checked_sub(1) {
                    None => &self.palette.0[..],
                    Some(y) => &self.mixed[y * COLOURS..][..COLOURS],
                };
                row.copy_from_slice(from.as_flattened());
                Ok(())
            },
        )
    }

    /// Reads what [`Blend::write`] wrote.
    pub fn read(path: &Path) -> Result<Self, String> {
        let bad = |why: String| format!("could not read {}: {why}", path.display());
        let picture = crate::open_image(path)
            .map_err(|e| bad(e.to_string()))?
            .into_rgb8();
        if picture.dimensions() != (COLOURS as u32, COLOURS as u32 + 1) {
            return Err(bad("it is not a table of mixed colours".to_string()));
        }
        let (palette, mixed) = picture.as_raw().as_chunks::<3>().0.split_at(COLOURS);
        let mut colours = [[0; 3]; COLOURS];
        colours.copy_from_slice(palette);
        Ok(Self::new(Palette(colours), mixed.to_vec()))
    }

    /// What TA shows for `over` half see-through on `under`, taking `under` as
    /// the palette colour closest to it. Nothing where `over` is not one of the
    /// palette's colours, as in a picture the author drew.
    pub fn mix(&self, over: [u8; 3], under: [u8; 3]) -> Option<[u8; 3]> {
        let row = *self.numbers.get(&over)?;
        let column = match self.numbers.get(&under) {
            Some(&number) => number,
            None => nearest(&self.palette, under.map(f32::from)),
        };
        Some(self.mixed[row * COLOURS + column])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Greys, two apart, up to 254 and then again.
    fn palette() -> Palette {
        Palette(std::array::from_fn(|n| [(n as u8).wrapping_mul(2); 3]))
    }

    #[test]
    fn a_mix_is_what_the_table_says_and_not_the_average() {
        let mut table = vec![0; COLOURS * COLOURS];
        table[10 * COLOURS + 20] = 100;
        let blend = Blend::from_game(&palette(), Some(&table));
        assert_eq!(blend.mix([20; 3], [40; 3]), Some([200; 3]));
        // The ground is between two colours after the import moves it.
        assert_eq!(blend.mix([20; 3], [41, 40, 40]), Some([200; 3]));
        assert_eq!(blend.mix([21; 3], [40; 3]), None);
    }

    #[test]
    fn a_table_of_the_wrong_size_is_made_from_the_palette() {
        for table in [None, Some(&[7; 100][..])] {
            let blend = Blend::from_game(&palette(), table);
            assert_eq!(blend.mix([20; 3], [40; 3]), Some([30; 3]));
            assert_eq!(blend.mix([20; 3], [20; 3]), Some([20; 3]));
        }
    }

    #[test]
    fn a_written_table_reads_back() {
        let path = std::env::temp_dir().join(format!("mapconv_blend_{}.png", std::process::id()));
        let table: Vec<u8> = (0..COLOURS * COLOURS).map(|n| (n * 7) as u8).collect();
        let blend = Blend::from_game(&palette(), Some(&table));
        blend.write(&path).unwrap();
        assert!(Blend::read(&path).unwrap() == blend);
        image::RgbImage::new(4, 4).save(&path).unwrap();
        assert!(Blend::read(&path).unwrap_err().contains("not a table"));
        let _ = std::fs::remove_file(&path);
    }
}
