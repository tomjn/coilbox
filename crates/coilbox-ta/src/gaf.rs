//! Reads `.gaf` files, which hold TA's pictures: named sequences of frames,
//! such as a tree swaying or a metal deposit. Colours are numbers in the
//! game's [`Palette`](crate::Palette).

use crate::bytes::{block, records, text, words};
use crate::Error;

/// The most pixels one frame is drawn from, its layers' included: 2048 by
/// 2048. The largest scenery frame in a full install is under 400 a side.
const MAX_PIXELS: u64 = 2048 * 2048;

/// A `.gaf` file. Frames are decoded when they are asked for.
#[derive(Debug, Clone)]
pub struct Gaf {
    bytes: Vec<u8>,
    sequences: Vec<Sequence>,
}

/// A named run of frames in a [`Gaf`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sequence {
    pub name: String,
    /// How many frames it has. Some have none.
    pub frames: usize,
    /// Where its list of frames starts.
    list: u32,
}

/// One picture.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Frame {
    pub width: usize,
    pub height: usize,
    /// The pixel of the picture, from its top left corner, that the game puts
    /// at the place it draws the picture. It can be outside the picture.
    pub anchor: (i32, i32),
    /// The palette number of each pixel, row by row from the top left, or
    /// `None` where the picture is clear.
    pub pixels: Vec<Option<u8>>,
}

/// A frame's 24 byte header.
struct Header {
    width: usize,
    height: usize,
    anchor: (i32, i32),
    key: u8,
    compressed: bool,
    layers: u8,
    data: u32,
}

impl Header {
    fn pixels(&self) -> u64 {
        self.width as u64 * self.height as u64
    }
}

impl Gaf {
    /// Reads the file's list of sequences.
    ///
    /// # Errors
    ///
    /// Fails if the list or a sequence in it is past the end of the file. The
    /// version is not checked, because two of the game's own files have none.
    pub fn read(bytes: Vec<u8>) -> Result<Self, Error> {
        let [_, count, _] = words(&bytes, "animation file", 0)?;
        // The game reads the low half, as a signed number.
        let count = u64::try_from(count as u16 as i16).unwrap_or(0);
        let sequences = records::<4>(&bytes, "animation list", 12, count)?
            .iter()
            .map(|&at| {
                let at = u32::from_le_bytes(at);
                let header = block(&bytes, "animation", at, 1, 40)?;
                Ok(Sequence {
                    name: text(&header[8..]),
                    frames: usize::from(u16::from_le_bytes([header[0], header[1]])),
                    // `block` found 40 bytes from `at`, and a file is far
                    // shorter than 4 GiB.
                    list: at.saturating_add(40),
                })
            })
            .collect::<Result<_, Error>>()?;
        Ok(Self { bytes, sequences })
    }

    /// The sequences, in the file's order.
    pub fn sequences(&self) -> &[Sequence] {
        &self.sequences
    }

    /// The first sequence called `name`, in upper or lower case.
    pub fn sequence(&self, name: &str) -> Option<&Sequence> {
        self.sequences
            .iter()
            .find(|sequence| sequence.name.eq_ignore_ascii_case(name))
    }

    /// For how many ticks of 1/30 of a second the game shows frame `number` of
    /// `sequence`. `None` if the sequence has no such frame.
    ///
    /// # Errors
    ///
    /// Fails if the list of frames is past the end of the file.
    pub fn ticks(&self, sequence: &Sequence, number: usize) -> Result<Option<u32>, Error> {
        if number >= sequence.frames {
            return Ok(None);
        }
        let count = number as u64 + 1;
        let list = records::<8>(&self.bytes, "list of frames", sequence.list, count)?;
        let [.., a, b, c, d] = list[number];
        Ok(Some(u32::from_le_bytes([a, b, c, d])))
    }

    /// Frame `number` of `sequence`, counting from 0, with its layers drawn
    /// into it. `None` if the sequence has no such frame or the frame has no
    /// width or height.
    ///
    /// # Errors
    ///
    /// Fails if part of the frame is past the end of the file, if it has over
    /// four million pixels, or if a layer of it has layers of its own.
    pub fn frame(&self, sequence: &Sequence, number: usize) -> Result<Option<Frame>, Error> {
        if number >= sequence.frames {
            return Ok(None);
        }
        let [a, b, c, d, ..] = self.entry(sequence, number)?;
        let outer = self.header(u32::from_le_bytes([a, b, c, d]))?;
        if outer.layers == 0 {
            return self.draw(outer.width, outer.height, outer.anchor, &[outer]);
        }

        let layers = records::<4>(
            &self.bytes,
            "list of layers",
            outer.data,
            u64::from(outer.layers),
        )?
        .iter()
        .map(|&at| {
            let layer = self.header(u32::from_le_bytes(at))?;
            if layer.layers > 0 {
                return Err(Error::BadAnimation("a layer has layers of its own"));
            }
            Ok(layer)
        })
        .collect::<Result<Vec<_>, Error>>()?;
        // The game does not cut a layer off at the outer frame, so the picture
        // is as large as they all are together.
        let edges = |at: fn(&Header) -> (i32, i32)| {
            let all = layers.iter().chain([&outer]).map(at);
            all.fold((0, 0), |(before, after), (anchor, side)| {
                (anchor.max(before), (side - anchor).max(after))
            })
        };
        // Kept to 16 bits by the file, so neither sum can overflow.
        let (left, right) = edges(|frame| (frame.anchor.0, frame.width as i32));
        let (up, down) = edges(|frame| (frame.anchor.1, frame.height as i32));
        let (width, height) = ((left + right) as usize, (up + down) as usize);
        self.draw(width, height, (left, up), &layers)
    }

    /// How many of the game's ticks frame `number` of `sequence` shows for,
    /// counting from 0. `None` if the sequence has no such frame. The game reads
    /// the low half of the number.
    ///
    /// # Errors
    ///
    /// Fails if the sequence's list of frames is past the end of the file.
    pub fn ticks(&self, sequence: &Sequence, number: usize) -> Result<Option<u16>, Error> {
        if number >= sequence.frames {
            return Ok(None);
        }
        let [.., low, high, _, _] = self.entry(sequence, number)?;
        Ok(Some(u16::from_le_bytes([low, high])))
    }

    /// Where frame `number` of `sequence` is and how long it shows.
    fn entry(&self, sequence: &Sequence, number: usize) -> Result<[u8; 8], Error> {
        let list = records::<8>(
            &self.bytes,
            "list of frames",
            sequence.list,
            number as u64 + 1,
        )?;
        Ok(list[number])
    }

    fn header(&self, at: u32) -> Result<Header, Error> {
        let bytes = block(&self.bytes, "frame", at, 1, 24)?;
        let word = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
        Ok(Header {
            width: usize::from(word(0)),
            height: usize::from(word(2)),
            anchor: (i32::from(word(4) as i16), i32::from(word(6) as i16)),
            key: bytes[8],
            compressed: bytes[9] != 0,
            layers: bytes[10],
            data: u32::from_le_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]),
        })
    }

    /// Draws `parts` in order on a clear picture, each with its anchor on
    /// `anchor`.
    fn draw(
        &self,
        width: usize,
        height: usize,
        anchor: (i32, i32),
        parts: &[Header],
    ) -> Result<Option<Frame>, Error> {
        let own = width as u64 * height as u64;
        let size = parts.iter().map(Header::pixels).sum::<u64>().max(own);
        if size > MAX_PIXELS {
            return Err(Error::TooLarge {
                what: "frame",
                size,
                limit: MAX_PIXELS,
            });
        }
        if own == 0 {
            return Ok(None);
        }
        let mut pixels = vec![None; width * height];
        for part in parts {
            let (left, top) = (anchor.0 - part.anchor.0, anchor.1 - part.anchor.1);
            // Every part is inside the picture, because of how its size is made.
            let (left, top) = (left as usize, top as usize);
            let mut row = part.data;
            for y in 0..part.height {
                let start = (top + y) * width + left;
                let out = &mut pixels[start..start + part.width];
                if part.compressed {
                    row = self.unpack(row, out)?;
                } else {
                    let raw = block(&self.bytes, "frame's pixels", row, 1, part.width as u64)?;
                    for (out, &colour) in out.iter_mut().zip(raw) {
                        if colour != part.key {
                            *out = Some(colour);
                        }
                    }
                    row = row.saturating_add(part.width as u32);
                }
            }
        }
        Ok(Some(Frame {
            width,
            height,
            anchor,
            pixels,
        }))
    }

    /// Draws the compressed row at `at` over `out`, and answers where the next
    /// one starts. What a short row leaves out stays as it was, and what is
    /// past the end of `out` is dropped.
    fn unpack(&self, at: u32, out: &mut [Option<u8>]) -> Result<u32, Error> {
        let what = "row of a frame";
        let length = block(&self.bytes, what, at, 1, 2)?;
        let length = u16::from_le_bytes([length[0], length[1]]);
        let start = at.saturating_add(2);
        let mut row = block(&self.bytes, what, start, 1, u64::from(length))?;
        let short = Error::BadAnimation("a row of a frame is cut short");
        let mut x = 0;
        while x < out.len() {
            let Some((&command, rest)) = row.split_first() else {
                break;
            };
            row = rest;
            let packed = usize::from(command >> 2) + 1;
            if command & 1 != 0 {
                x += usize::from(command >> 1);
            } else if command & 2 != 0 {
                let Some((&colour, rest)) = row.split_first() else {
                    return Err(short);
                };
                row = rest;
                out.iter_mut()
                    .skip(x)
                    .take(packed)
                    .for_each(|out| *out = Some(colour));
                x += packed;
            } else {
                let Some((colours, rest)) = row.split_at_checked(packed) else {
                    return Err(short);
                };
                row = rest;
                for (out, &colour) in out.iter_mut().skip(x).zip(colours) {
                    *out = Some(colour);
                }
                x += packed;
            }
        }
        Ok(start.saturating_add(u32::from(length)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A frame's header, with its data at `data`.
    fn header(size: (u16, u16), anchor: (i16, i16), kind: [u8; 4], data: u32) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend(size.0.to_le_bytes());
        out.extend(size.1.to_le_bytes());
        out.extend(anchor.0.to_le_bytes());
        out.extend(anchor.1.to_le_bytes());
        out.extend(kind);
        out.extend([0; 4]);
        out.extend(data.to_le_bytes());
        out.extend([0; 4]);
        out
    }

    /// Where the first frame of [`gaf`] is.
    const FRAME: u32 = 12 + 4 + 40 + 8;
    /// Where what follows the first frame's header is.
    const DATA: u32 = FRAME + 24;

    /// A file of one sequence, `Rock`, of `frames` frames, all at [`FRAME`].
    fn gaf(frames: u16, rest: &[Vec<u8>]) -> Vec<u8> {
        let mut out: Vec<u8> = [0u32, 1, 0, 16]
            .into_iter()
            .flat_map(u32::to_le_bytes)
            .collect();
        out.extend(frames.to_le_bytes());
        out.extend([1, 0, 0, 0, 0, 0]);
        out.extend(b"Rock");
        out.extend([0; 28]);
        out.extend(FRAME.to_le_bytes());
        out.extend(10u32.to_le_bytes());
        out.extend(rest.concat());
        out
    }

    fn first(bytes: Vec<u8>) -> Result<Option<Frame>, Error> {
        let gaf = Gaf::read(bytes)?;
        gaf.frame(gaf.sequence("rOCK").expect("the sequence"), 0)
    }

    #[test]
    fn a_raw_frame_is_clear_where_it_is_the_key() {
        let frame = header((3, 2), (1, -4), [9, 0, 0, 0], DATA);
        let frame = first(gaf(1, &[frame, vec![0, 9, 2, 3, 4, 9]]));
        assert_eq!(
            frame.unwrap(),
            Some(Frame {
                width: 3,
                height: 2,
                anchor: (1, -4),
                pixels: vec![Some(0), None, Some(2), Some(3), Some(4), None],
            })
        );
    }

    #[test]
    fn a_compressed_frame_is_clear_only_where_it_skips() {
        // Skip 2, repeat colour 9 twice, then copy 9, 0 and 5. The next row is
        // short, and the last runs over.
        let rows = [
            vec![7, 0, 2 << 1 | 1, 1 << 2 | 2, 9, 2 << 2, 9, 0, 5],
            vec![2, 0, 2, 4],
            vec![2, 0, 63 << 2 | 2, 1],
        ]
        .concat();
        let frame = header((7, 3), (0, 0), [9, 1, 0, 0], DATA);
        let frame = first(gaf(1, &[frame, rows])).unwrap().unwrap();
        let nine = Some(9);
        assert_eq!(
            frame.pixels[..7],
            [None, None, nine, nine, nine, Some(0), Some(5)]
        );
        assert_eq!(frame.pixels[7..9], [Some(4), None]);
        assert_eq!(frame.pixels[14..], [Some(1); 7]);
    }

    #[test]
    fn layers_are_drawn_in_order_with_their_anchors_together() {
        let layers = [DATA + 8, DATA + 32].map(u32::to_le_bytes).concat();
        let at = DATA + 56;
        let file = gaf(
            1,
            &[
                header((2, 1), (1, 0), [0, 0, 2, 0], DATA),
                layers,
                header((2, 1), (1, 0), [0, 0, 0, 0], at),
                // One to the right, and past the outer frame's edge.
                header((2, 1), (0, 0), [0, 0, 0, 0], at + 2),
                vec![1, 2, 3, 4],
            ],
        );
        let frame = first(file).unwrap().unwrap();
        assert_eq!((frame.width, frame.height, frame.anchor), (3, 1, (1, 0)));
        assert_eq!(frame.pixels, [Some(1), Some(3), Some(4)]);
    }

    #[test]
    fn a_sequence_with_no_frames_has_no_picture() {
        assert_eq!(first(gaf(0, &[])).unwrap(), None);
        let flat = header((0, 5), (0, 0), [0; 4], DATA);
        assert_eq!(first(gaf(1, &[flat])).unwrap(), None);
        let gaf = Gaf::read(gaf(0, &[])).unwrap();
        assert_eq!(gaf.sequence("Tree"), None);
        let gaf = Gaf::read(super::tests::gaf(1, &[])).unwrap();
        assert_eq!(gaf.ticks(&gaf.sequences()[0], 0).unwrap(), Some(10));
        assert_eq!(gaf.ticks(&gaf.sequences()[0], 1).unwrap(), None);
    }

    #[test]
    fn a_frame_says_how_long_it_shows() {
        let frame = header((1, 1), (0, 0), [0; 4], DATA);
        let mut file = gaf(1, &[frame, vec![1]]);
        // The game does not read the high half.
        file[FRAME as usize - 1] = 0x7f;
        let gaf = Gaf::read(file).unwrap();
        let rock = gaf.sequence("rock").unwrap();
        assert_eq!(gaf.ticks(rock, 0).unwrap(), Some(10));
        assert_eq!(gaf.ticks(rock, 1).unwrap(), None);
    }

    #[test]
    fn a_count_the_game_reads_as_negative_is_none() {
        let mut file = gaf(0, &[]);
        file[4..8].copy_from_slice(&0xffff_u32.to_le_bytes());
        assert_eq!(Gaf::read(file).unwrap().sequences(), []);
    }

    #[test]
    fn a_file_cut_short_anywhere_is_an_error() {
        let frame = header((2, 2), (0, 0), [0, 1, 0, 0], DATA);
        let file = gaf(1, &[frame, vec![3, 0, 1 << 2, 1, 2, 2, 0, 1 << 2 | 2, 7]]);
        assert!(first(file.clone()).is_ok());
        for length in 0..file.len() {
            assert!(first(file[..length].to_vec()).is_err(), "{length}");
        }
    }

    #[test]
    fn a_run_cut_short_inside_its_row_is_an_error() {
        for row in [vec![1, 0, 2, 5], vec![2, 0, 1 << 2, 5, 5]] {
            let frame = header((4, 1), (0, 0), [0, 1, 0, 0], DATA);
            assert!(matches!(
                first(gaf(1, &[frame, row])),
                Err(Error::BadAnimation(_))
            ));
        }
    }

    #[test]
    fn a_huge_frame_is_refused() {
        let huge = header((u16::MAX, u16::MAX), (0, 0), [0; 4], DATA);
        assert!(matches!(
            first(gaf(1, &[huge])),
            Err(Error::TooLarge { .. })
        ));
        // Two small layers far apart make a huge picture.
        let file = gaf(
            1,
            &[
                header((1, 1), (0, 0), [0, 0, 1, 0], DATA),
                (DATA + 4).to_le_bytes().to_vec(),
                header((1, 1), (i16::MAX, i16::MIN), [0; 4], DATA),
            ],
        );
        assert!(matches!(first(file), Err(Error::TooLarge { .. })));
    }

    #[test]
    fn a_frame_that_lists_itself_is_refused() {
        let own = header((2, 2), (0, 0), [0, 0, 1, 0], DATA);
        let file = gaf(1, &[own, FRAME.to_le_bytes().to_vec()]);
        assert!(matches!(first(file), Err(Error::BadAnimation(_))));
    }
}
