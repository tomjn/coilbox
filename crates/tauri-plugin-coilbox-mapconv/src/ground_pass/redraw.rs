//! Draws a part of the ground again, and copies the rest from the picture that is there.
//!
//! Reading the old picture takes longer than drawing one patch, so the steps run at the same
//! time: the old rows go to the new file as they are read, while the author's own ground is read
//! and drawn on. All of them share one picture in memory, because two of a large map do not fit.

use std::fs::File;
use std::io::BufReader;
use std::ops::Range;
use std::path::Path;
use std::sync::mpsc::{channel, sync_channel, Receiver, Sender, SyncSender};
use std::thread;

use super::Layer;
use crate::ground_picture::{write_rows, Ground, Pixels};
use crate::mip_levels::{self, Prints};
use crate::tile_ground::SQUARE;
use crate::Cancel;

type Reader = png::Reader<BufReader<File>>;

/// The rows that go to the new file at once.
type Rows<'a> = &'a [u8];

pub(super) struct Redraw<'a> {
    /// The author's ground picture.
    pub source: &'a Path,
    /// The picture that Compile wrote last. The new one takes its place.
    pub old: &'a Path,
    pub size: (u32, u32),
    /// The rows of squares to draw again.
    pub again: Range<usize>,
    /// Whether it is wanted what the author's ground was like.
    pub prints: bool,
    /// Whether a layer makes holes in the ground.
    pub alpha: bool,
}

/// Opens a PNG that can be read a row at a time as the ground has it, in 3 or 4 bytes a pixel.
/// One of another kind has to be turned into that as a whole.
fn open(path: &Path, size: (u32, u32)) -> Option<Reader> {
    let decoder = png::Decoder::new(BufReader::new(File::open(path).ok()?));
    let reader = decoder.read_info().ok()?;
    let info = reader.info();
    let colour = matches!(info.color_type, png::ColorType::Rgb | png::ColorType::Rgba);
    let plain = colour && info.trns.is_none() && !info.interlaced;
    let fits = (info.width, info.height) == size && info.bit_depth == png::BitDepth::Eight;
    (plain && fits).then_some(reader)
}

/// The next row, or `None` where there is none to be had.
fn next<'a>(reader: &'a mut Reader, cancel: &Cancel) -> Option<&'a [u8]> {
    cancel.check().ok()?;
    match reader.next_row() {
        Ok(Some(row)) => row.data().into(),
        _ => None,
    }
}

/// Reads the rows of `reader` into those of squares in `to`, and sends each on as it is full.
fn copy<'a>(
    reader: &mut Reader,
    to: &'a mut [u8],
    line: usize,
    done: &Sender<Rows<'a>>,
    cancel: &Cancel,
) -> Option<()> {
    for rows in to.chunks_mut(line * SQUARE) {
        for row in rows.chunks_exact_mut(line) {
            row.copy_from_slice(next(reader, cancel)?);
        }
        done.send(rows).ok()?;
    }
    Some(())
}

impl Redraw<'_> {
    /// Reads the author's rows that are drawn again into `band`, and sends it on. Where it is
    /// wanted what all of the author's ground is like, that goes to `seen`, a line of the smaller
    /// squares of `mip_levels.rs` at a time.
    fn read_author<'a>(
        &self,
        mut reader: Reader,
        band: &'a mut [u8],
        channels: usize,
        done: &Sender<&'a mut [u8]>,
        seen: &SyncSender<Vec<u8>>,
        cancel: &Cancel,
    ) -> Option<()> {
        let own = reader.info().color_type.samples();
        let line = self.size.0 as usize * channels;
        let first = self.again.start * SQUARE;
        let end = first + band.len() / line;
        let last = if self.prints {
            self.size.1 as usize
        } else {
            end
        };
        let squares = line * mip_levels::SQUARE;
        let mut band = Some(band);
        let mut held = Vec::new();
        for y in 0..last {
            let read = next(&mut reader, cancel)?;
            let from = held.len();
            // Where all of the author's picture is clear the ground has no alpha.
            if own == channels {
                held.extend_from_slice(read);
            } else if own < channels {
                let pixels = read.as_chunks::<3>().0.iter();
                held.extend(pixels.flat_map(|&[r, g, b]| [r, g, b, 255]));
            } else {
                held.extend(read.chunks_exact(own).flat_map(|pixel| &pixel[..channels]));
            }
            if let Some(band) = band.as_mut().filter(|_| y >= first) {
                band[(y - first) * line..][..line].copy_from_slice(&held[from..]);
            }
            if y + 1 == end {
                done.send(band.take()?).ok()?;
            }
            if !self.prints {
                held.clear();
            } else if held.len() == squares {
                seen.send(std::mem::replace(&mut held, Vec::with_capacity(squares)))
                    .ok()?;
            }
        }
        Some(())
    }

    /// Draws the `layers` on the rows, writes the picture and answers it, with what the author's
    /// ground was like where that is wanted. `None` is for a picture that cannot be read by the
    /// row, and the old one is then as it was.
    ///
    /// # Errors
    ///
    /// Says what cannot be drawn or written, and stops when the run is cancelled.
    pub fn run(
        &self,
        layers: &[Box<dyn Layer + '_>],
        cancel: &Cancel,
    ) -> Result<Option<(Ground<'static>, Option<Prints>)>, String> {
        let (Some(author), Some(mut old)) =
            (open(self.source, self.size), open(self.old, self.size))
        else {
            return Ok(None);
        };
        let channels = old.info().color_type.samples();
        let own = author.info().color_type.samples();
        let fits = if self.alpha {
            // An author's picture that is clear everywhere is read as solid, and by the row
            // it cannot be told that it is one.
            channels == 4 && own == 3
        } else {
            own >= channels
        };
        if !fits {
            return Ok(None);
        }
        let (width, height) = (self.size.0 as usize, self.size.1 as usize);
        let line = width * channels;
        let rows = self.again.start * SQUARE..(self.again.end * SQUARE).min(height);
        let mut pixels = vec![0; line * height];
        let (north, rest) = pixels.split_at_mut(rows.start * line);
        let (band, south) = rest.split_at_mut(rows.len() * line);

        // The old picture is read until the end, and Windows replaces no file that is open.
        let new = self.old.with_extension("new");
        let (north_done, north_rows) = channel();
        let (south_done, south_rows) = channel();
        let (band_read, to_draw) = channel::<&mut [u8]>();
        let (band_done, band_rows) = channel();
        let (written, drawn, copied, prints) = thread::scope(|scope| {
            let copying = scope.spawn(move || {
                copy(&mut old, north, line, &north_done, cancel)?;
                // The writer goes on to the drawn rows.
                drop(north_done);
                if south.is_empty() {
                    return Some(());
                }
                for _ in rows {
                    next(&mut old, cancel)?;
                }
                copy(&mut old, south, line, &south_done, cancel)
            });
            // A few at a time, or they could fill the memory.
            let (seen, to_print) = sync_channel::<Vec<u8>>(4);
            let printing = scope.spawn(move || {
                let prints = to_print.iter();
                let prints = prints.flat_map(|rows| mip_levels::prints_of(&rows, channels));
                prints.collect::<Prints>()
            });
            let reading = scope
                .spawn(move || self.read_author(author, band, channels, &band_read, &seen, cancel));
            let drawing = scope.spawn(move || {
                // Without it the author's ground could not be read, which `reading` answers.
                let Ok(band) = to_draw.recv() else {
                    return Ok(());
                };
                let mut ground = Ground {
                    size: (self.size.0, (band.len() / line) as u32),
                    map: self.size,
                    corner: (0, self.again.start),
                    channels,
                    pixels: Pixels::Lent(band),
                };
                for layer in layers {
                    layer.draw(&mut ground, cancel)?;
                    cancel.check()?;
                }
                if let Pixels::Lent(band) = ground.pixels {
                    let _ = band_done.send(&*band);
                }
                Ok::<_, String>(())
            });
            let written = self.write(&new, channels, [north_rows, band_rows, south_rows], cancel);
            let joined = "drawing the ground does not panic";
            (
                written,
                drawing.join().expect(joined),
                copying.join().expect(joined),
                reading
                    .join()
                    .expect(joined)
                    .and(printing.join().expect(joined).into()),
            )
        });
        let put = |prints| {
            cancel.check()?;
            drawn?;
            let (Some(()), Some(prints)) = (copied, prints) else {
                return Ok(None);
            };
            written?;
            std::fs::rename(&new, self.old)
                .map_err(|e| format!("could not write {}: {e}", self.old.display()))?;
            Ok::<_, String>(Some(prints))
        };
        let done = put(prints);
        if !matches!(done, Ok(Some(_))) {
            // It is there where the last row came before something else failed.
            let _ = std::fs::remove_file(&new);
        }
        let Some(prints) = done? else {
            return Ok(None);
        };
        let ground = Ground {
            size: self.size,
            map: self.size,
            corner: (0, 0),
            channels,
            pixels: pixels.into(),
        };
        Ok(Some((ground, self.prints.then_some(prints))))
    }

    /// Writes the rows to `new` as they come, first all of the first receiver.
    fn write(
        &self,
        new: &Path,
        channels: usize,
        parts: [Receiver<Rows>; 3],
        cancel: &Cancel,
    ) -> Result<(), String> {
        let mut parts = parts.into_iter();
        let mut part = parts.next();
        let mut rows: Rows = &[];
        write_rows(new, self.size, channels, |_, row| {
            cancel.check()?;
            while rows.is_empty() {
                let from = part.as_ref().ok_or("the ground ended early")?;
                match from.recv() {
                    Ok(more) => rows = more,
                    Err(_) => part = parts.next(),
                }
            }
            let (now, later) = rows.split_at(row.len());
            row.copy_from_slice(now);
            rows = later;
            Ok(())
        })
    }
}
